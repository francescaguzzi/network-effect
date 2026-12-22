// Simulation model shared by the page and the experiments
export const PARAMS = {
  N: 80,                 // nodes
  M: 140,                // content items
  floodSize: 90,         // LLM flood batch
  beta: 0.12,            // initial tie probability scale
  sigma: 0.45,           // homophily width
  K: 40,                 // feed candidates per node per tick
  mu: 0.005,             // profile pull
  delta: 0.12,           // tie reinforcement
  lambda: 0.005,         // tie decay per tick
  wMin: 0.05,            // prune threshold
  wNew: 0.12,            // new tie weight
  pi: 0.08,              // tie creation probability
  piC: 0.02,             // cross-cluster tie creation probability
  thetaR: 1.0,           // reactance distance threshold
  piR: 0.3,              // reactance probability
  theta: 0.12,           // bridge weight threshold
  x: 0.25,               // ethical trade-off
  communityEvery: 3,     // partition refresh cadence
  injectionEvery: 12,    // bridge injection cadence
  injectionCount: 2,     // bridges injected per event
  injectionWeight: 0.15, // injected bridge weight
};

export const TAU_EXT = 0.5;  // |p| above this = extreme profile
export const MIN_EDGES = 30; // below this, Q and exposure are not reported

// Small deterministic PRNG returning floats in [0, 1)
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ENGINE_OFFSET = { standard: 1, ethical: 2, random: 3 };

// Seed rule: network/pool use seed; dynamics use seed+1 standard, +2 ethical, +3 random
export function dynamicsRng(seed, mode) {
  return mulberry32(seed + ENGINE_OFFSET[mode]);
}

// Clamp a value to [0, 1]
const clamp01 = (v) => Math.min(1, Math.max(0, v));

class Network {
  constructor() {
    this.nodes = [];
    this.edges = [];
    this._adj = new Map();
  }

  // Build the initial profile-homophilic graph
  static init(rng) {
    const net = new Network();
    for (let i = 0; i < PARAMS.N; i++) {
      net.nodes.push({ id: i, profile: rng() * 2 - 1 });
      net._adj.set(i, new Map());
    }
    for (let i = 0; i < PARAMS.N; i++) {
      for (let j = i + 1; j < PARAMS.N; j++) {
        const d = Math.abs(net.nodes[i].profile - net.nodes[j].profile);
        // Tie probability beta * exp(-d^2 / (2 sigma^2))
        const p = PARAMS.beta * Math.exp(-(d * d) / (2 * PARAMS.sigma * PARAMS.sigma));
        if (rng() < p) net.addEdge(i, j, 0.3 + 0.4 * rng());
      }
    }
    return net;
  }

  // Return the edge between i and j, or null
  getEdge(i, j) {
    return this._adj.get(i)?.get(j) ?? null;
  }

  // Add or reinforce an undirected tie
  addEdge(i, j, weight) {
    if (i === j) return;
    const existing = this.getEdge(i, j);
    if (existing) {
      existing.weight = Math.min(1, existing.weight + weight);
      return;
    }
    const edge = {
      source: Math.min(i, j),
      target: Math.max(i, j),
      weight,
    };
    this.edges.push(edge);
    this._adj.get(i).set(j, edge);
    this._adj.get(j).set(i, edge);
  }

  // Increase an existing tie's weight by delta, capped at 1
  strengthen(i, j, delta) {
    const edge = this.getEdge(i, j);
    if (edge) edge.weight = Math.min(1, edge.weight + delta);
  }

  // Subtract lambda from every tie and prune those below wMin
  decayAndPrune(lambda, wMin) {
    const edges = this.edges;
    for (let k = edges.length - 1; k >= 0; k--) {
      const e = edges[k];
      e.weight -= lambda;
      if (e.weight < wMin) {
        this._adj.get(e.source).delete(e.target);
        this._adj.get(e.target).delete(e.source);
        edges[k] = edges[edges.length - 1];
        edges.pop();
      }
    }
  }

  // Deep-copy nodes, edges and adjacency lists
  clone() {
    const net = new Network();
    net.nodes = this.nodes.map((n) => ({ ...n }));
    for (const n of net.nodes) net._adj.set(n.id, new Map());
    net.edges = this.edges.map((e) => {
      const copy = { ...e };
      net._adj.get(copy.source).set(copy.target, copy);
      net._adj.get(copy.target).set(copy.source, copy);
      return copy;
    });
    return net;
  }
}

// Generate authored items with positions, engagement and nearest-profile authors
function generateContentPool(rng, count, nodes) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const position = rng() * 2 - 1;
    const engagement = clamp01(0.25 + 0.6 * Math.abs(position) + (rng() - 0.5) * 0.2);
    let author = null;
    let bestDist = Infinity;
    for (let k = 0; k < 5; k++) {
      const candidate = nodes[Math.floor(rng() * nodes.length)];
      const d = Math.abs(candidate.profile - position);
      if (d < bestDist) {
        bestDist = d;
        author = candidate;
      }
    }
    items.push({ position, engagement, authorId: author.id });
  }
  return items;
}

// Generate authorless high-engagement items near the two poles
function generateFloodBatch(rng, count) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const side = rng() < 0.5 ? -1 : 1;
    const position = side * (0.45 + 0.55 * rng());
    const engagement = clamp01(0.7 + 0.35 * rng());
    items.push({ position, engagement, authorId: null });
  }
  return items;
}

// Build the shared network, content pool and flood batch for a seed
export function createWorld(seed) {
  const rng = mulberry32(seed);
  const network = Network.init(rng);
  const pool = generateContentPool(rng, PARAMS.M, network.nodes);
  const flood = generateFloodBatch(mulberry32(seed ^ 0x9e3779b9), PARAMS.floodSize);
  return { network, pool, flood };
}

// Split nodes into two groups by the median profile
function opinionSplit(network) {
  const sorted = [...network.nodes].sort((a, b) => a.profile - b.profile);
  const median = sorted[Math.floor(sorted.length / 2)].profile;
  const out = new Map();
  for (const n of network.nodes) out.set(n.id, n.profile < median ? 0 : 1);
  return out;
}

// Weighted modularity Q = sum_c (internal_c / W - (S_c / 2W)^2)
function modularity(network, communities) {
  const W = network.edges.reduce((s, e) => s + e.weight, 0);
  if (W === 0) return 0;
  const strength = new Map(network.nodes.map((n) => [n.id, 0]));
  let internal = 0;
  for (const e of network.edges) {
    strength.set(e.source, strength.get(e.source) + e.weight);
    strength.set(e.target, strength.get(e.target) + e.weight);
    if (communities.get(e.source) === communities.get(e.target)) internal += e.weight;
  }
  const commStrength = new Map();
  for (const n of network.nodes) {
    const c = communities.get(n.id);
    commStrength.set(c, (commStrength.get(c) ?? 0) + strength.get(n.id));
  }
  let q = internal / W;
  for (const S of commStrength.values()) q -= (S / (2 * W)) ** 2;
  return q;
}

// Count cross-cluster ties with weight at least theta
function countBridges(network, communities, theta) {
  let n = 0;
  for (const e of network.edges) {
    if (e.weight >= theta && communities.get(e.source) !== communities.get(e.target)) n++;
  }
  return n;
}

// Weighted Pearson correlation of the profiles at the two ends of each tie
function profileAssortativity(network) {
  let W = 0;
  let sx = 0;
  let sxx = 0;
  let sxy = 0;
  for (const e of network.edges) {
    const a = network.nodes[e.source].profile;
    const b = network.nodes[e.target].profile;
    W += e.weight;
    sx += e.weight * (a + b);
    sxx += e.weight * (a * a + b * b);
    sxy += e.weight * a * b;
  }
  if (W === 0) return 0;
  const mean = sx / (2 * W);
  const variance = sxx / (2 * W) - mean * mean;
  if (variance <= 0) return 0;
  return (sxy / W - mean * mean) / variance;
}

// Compute the report metrics for an engine's current state
export function sampleMetrics(engine) {
  const { network, communities, lastExposure } = engine;
  const profiles = network.nodes.map((n) => n.profile);
  const mean = profiles.reduce((s, p) => s + p, 0) / profiles.length;
  const variance = profiles.reduce((s, p) => s + (p - mean) ** 2, 0) / profiles.length;
  return {
    modularity: modularity(network, communities),
    bridges: countBridges(network, communities, PARAMS.theta),
    exposure: lastExposure.total > 0 ? lastExposure.cross / lastExposure.total : 0,
    edges: network.edges.length,
    extreme: profiles.filter((p) => Math.abs(p) > TAU_EXT).length / profiles.length,
    assortativity: profileAssortativity(network),
    variance,
    synthetic: engine.syntheticConsumed,
  };
}

export class Engine {
  constructor({ network, pool, mode, rng, x = PARAMS.x, inject = true, bonus = 'binary' }) {
    this.network = network;
    this.pool = pool;
    this.mode = mode;
    this.x = x;
    this.rng = rng;
    this.inject = inject;
    this.bonus = bonus;
    this.tickCount = 0;
    this.syntheticConsumed = 0;
    this.communities = opinionSplit(network);
    this.lastExposure = { cross: 0, total: 0 };
  }

  // Append externally injected items to the feed pool
  addContent(items) {
    this.pool.push(...items);
  }

  // Score one candidate item for one node
  score(node, item) {
    if (this.mode === 'random') return this.rng();
    const sim = 1 - Math.abs(node.profile - item.position) / 2;
    const base = item.engagement * sim;
    if (this.mode !== 'ethical') return base;
    const cross =
      item.authorId != null &&
      this.communities.get(item.authorId) !== this.communities.get(node.id);
    if (!cross) return (1 - this.x) * base;
    // Ethical score: (1 - x) * base + x * crossClusterBonus
    const crossBonus = this.bonus === 'graded' ? Math.abs(node.profile - item.position) / 2 : 1;
    return (1 - this.x) * base + this.x * crossBonus;
  }

  // Sample K candidates and return the highest-scoring item
  recommend(node) {
    let best = null;
    let bestScore = -Infinity;
    const n = Math.min(PARAMS.K, this.pool.length);
    for (let k = 0; k < n; k++) {
      const item = this.pool[Math.floor(this.rng() * this.pool.length)];
      const s = this.score(node, item) + 1e-9 * this.rng();
      if (s > bestScore) {
        bestScore = s;
        best = item;
      }
    }
    return best;
  }

  // Update a node's profile and ties after consuming an item
  consume(node, item) {
    const dist = item.position - node.profile;
    let direction = 1;
    if (Math.abs(dist) > PARAMS.thetaR && this.rng() < PARAMS.piR) direction = -1;
    // Profile pull: p_i <- p_i + direction * mu * engagement * (q_c - p_i), clipped to [-1, 1]
    node.profile = Math.min(
      1,
      Math.max(-1, node.profile + direction * PARAMS.mu * item.engagement * dist)
    );

    if (item.authorId == null) {
      this.syntheticConsumed++;
      return;
    }
    const isCross =
      this.communities.get(item.authorId) !== this.communities.get(node.id);
    this.lastExposure.total++;
    if (isCross) this.lastExposure.cross++;
    if (item.authorId === node.id) return;
    if (this.network.getEdge(node.id, item.authorId)) {
      this.network.strengthen(node.id, item.authorId, PARAMS.delta);
    } else if (this.rng() < (isCross ? PARAMS.piC : PARAMS.pi)) {
      this.network.addEdge(node.id, item.authorId, PARAMS.wNew);
    }
  }

  // Advance the simulation by one tick
  tick() {
    if (this.tickCount % PARAMS.communityEvery === 0) {
      this.communities = opinionSplit(this.network);
    }
    this.lastExposure = { cross: 0, total: 0 };
    for (const node of this.network.nodes) {
      const item = this.recommend(node);
      if (item) this.consume(node, item);
    }
    this.network.decayAndPrune(PARAMS.lambda, PARAMS.wMin);
    if (
      this.mode === 'ethical' &&
      this.inject &&
      this.tickCount % PARAMS.injectionEvery === 0
    ) {
      this.injectBridges();
    }
    this.tickCount++;
  }

  // Reinforce weak bridges and add a few new cross-cluster ties
  injectBridges() {
    const net = this.network;
    const weakBridges = net.edges.filter(
      (e) =>
        e.weight < PARAMS.theta &&
        this.communities.get(e.source) !== this.communities.get(e.target)
    );
    const count = Math.min(PARAMS.injectionCount, weakBridges.length);
    for (let k = 0; k < count; k++) {
      const pick = k + Math.floor(this.rng() * (weakBridges.length - k));
      [weakBridges[k], weakBridges[pick]] = [weakBridges[pick], weakBridges[k]];
      const e = weakBridges[k];
      e.weight = Math.min(1, e.weight + PARAMS.delta);
    }
    let added = 0;
    let attempts = 0;
    while (added < PARAMS.injectionCount && attempts < 40) {
      attempts++;
      const a = net.nodes[Math.floor(this.rng() * net.nodes.length)];
      const b = net.nodes[Math.floor(this.rng() * net.nodes.length)];
      if (a.id === b.id) continue;
      if (this.communities.get(a.id) === this.communities.get(b.id)) continue;
      if (net.getEdge(a.id, b.id)) continue;
      net.addEdge(a.id, b.id, PARAMS.injectionWeight);
      added++;
    }
  }
}
