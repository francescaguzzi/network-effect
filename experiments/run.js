// Experiment driver: baseline check, results table, sensitivity sweep, ablation.
//
//   node experiments/run.js baseline   # compare with experiments/baseline.json
//   node experiments/run.js table      # write experiments/results.json and print the table
//   node experiments/run.js sweep      # write experiments/xsweep.csv + summary
//   node experiments/run.js ablation   # ethical ranker with connection injection off
//   node experiments/run.js check      # seed 7 metrics at t=347 and t=476 for the UI check
//   node experiments/run.js all
//   add --no-inject to disable connection injection

import { readFileSync, writeFileSync } from 'node:fs';
import {
  PARAMS, TAU_EXT, MIN_EDGES, createWorld, Engine, dynamicsRng, sampleMetrics,
} from '../sim.js';

const SEEDS = [1, 7, 42, 123, 2024];
const SWEEP_SEEDS = [1, 7, 42, 123, 2024, 31337, 555, 808, 909, 1111];
const XS = Array.from({ length: 21 }, (_, i) => Math.round(i * 5) / 100);
const TICKS = 450;
const FLOOD_AT = 150;
const URL_BASE = import.meta.url;
const NO_INJECT = process.argv.includes('--no-inject');

const SCENARIOS = [
  ['Standard', 'standard', 0.25, false],
  ['Ethical x=0.25', 'ethical', 0.25, false],
  ['Random', 'random', 0.25, false],
  ['Standard + flood', 'standard', 0.25, true],
  ['Ethical x=0.25 + flood', 'ethical', 0.25, true],
  ['Ethical x=0.5 + flood', 'ethical', 0.5, true],
  ['Random + flood', 'random', 0.25, true],
];

// Run one scenario for a seed and return its final metrics
function run(seed, mode, x, flood, inject = !NO_INJECT, ticks = TICKS, floodAt = FLOOD_AT) {
  const world = createWorld(seed);
  const engine = new Engine({
    network: world.network.clone(),
    pool: [...world.pool],
    mode,
    x,
    inject,
    rng: dynamicsRng(seed, mode),
  });
  for (let t = 0; t < ticks; t++) {
    if (flood && t === floodAt) engine.addContent(world.flood);
    engine.tick();
  }
  return sampleMetrics(engine);
}

// Mean, min, max, sample std and count for a list of values
function summarize(values) {
  if (!values.length) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(values.length - 1, 1);
  return {
    mean,
    min: Math.min(...values),
    max: Math.max(...values),
    std: Math.sqrt(variance),
    n: values.length,
  };
}

// Aggregate runs into report summaries; Q and exposure require >= MIN_EDGES
function aggregate(runs) {
  const reportable = runs.filter((r) => r.edges >= MIN_EDGES);
  return {
    Q: summarize(reportable.map((r) => r.Q)),
    bridges: summarize(runs.map((r) => r.bridges)),
    exposure: summarize(reportable.map((r) => r.exposure)),
    edges: summarize(runs.map((r) => r.edges)),
    extreme: summarize(runs.map((r) => r.extreme)),
    assortativity: summarize(runs.map((r) => r.assortativity)),
    variance: summarize(runs.map((r) => r.variance)),
    synthetic: summarize(runs.map((r) => r.synthetic)),
  };
}

// Run all seeds of one scenario and flag reportable Q/exposure
function scenarioRuns(mode, x, flood, inject = !NO_INJECT) {
  return SEEDS.map((seed) => {
    const m = run(seed, mode, x, flood, inject);
    const reportable = m.edges >= MIN_EDGES;
    return {
      seed,
      Q: m.modularity,
      Q_reported: reportable ? m.modularity : null,
      bridges: m.bridges,
      exposure: m.exposure,
      exposure_reported: reportable ? m.exposure : null,
      edges: m.edges,
      extreme: m.extreme,
      assortativity: m.assortativity,
      variance: m.variance,
      synthetic: m.synthetic,
    };
  });
}

// Check model behaviour against the stored regression baseline
function compareBaseline() {
  const baseline = JSON.parse(readFileSync(new URL('./baseline.json', URL_BASE)));
  const diffs = [];
  let checked = 0;
  let maxDiff = 0;

  const check = (label, old, now) => {
    for (const key of ['Q', 'bridges', 'exposure', 'edges', 'extreme']) {
      checked++;
      const value = key === 'Q' ? now.modularity : now[key];
      const d = Math.abs(value - old[key]);
      maxDiff = Math.max(maxDiff, d);
      if (d > 1e-12) diffs.push(`${label} seed ${old.seed} ${key}: ${old[key]} -> ${value}`);
    }
  };

  for (const [name, sc] of Object.entries(baseline.scenarios)) {
    for (const old of sc.runs) {
      check(name, old, run(old.seed, sc.mode, sc.x, sc.flood));
    }
  }
  for (const old of baseline.ui_reference) {
    const mode = old.name === 'standard' ? 'standard' : old.name === 'random' ? 'random' : 'ethical';
    check(`ui:${old.name}`, old, run(old.seed, mode, 0.25, false));
  }

  console.log('\nBaseline comparison');
  console.log(`  values checked: ${checked}`);
  console.log(`  max |difference|: ${maxDiff}`);
  if (diffs.length) {
    console.log(`  DIFFERENCES: ${diffs.length}`);
    for (const d of diffs) console.log(`   - ${d}`);
    process.exitCode = 1;
  } else {
    console.log('  result: identical');
  }
}

// Format a summary as mean [min – max]
function fmt(summary, kind) {
  if (!summary) return 'n/d';
  if (kind === 'count') return `${summary.mean.toFixed(1)} [${summary.min} – ${summary.max}]`;
  if (kind === 'percent') {
    return `${(100 * summary.mean).toFixed(1)}% [${(100 * summary.min).toFixed(1)}% – ${(100 * summary.max).toFixed(1)}%]`;
  }
  return `${summary.mean.toFixed(3)} [${summary.min.toFixed(3)} – ${summary.max.toFixed(3)}]`;
}

// Build and print the results table, writing experiments/results.json
function runTable() {
  const out = {
    generatedBy: 'experiments/run.js table',
    protocol: {
      seedRule: 'network/pool seed; dynamics seed+1 standard, seed+2 ethical, seed+3 random',
      ticks: TICKS,
      floodAt: FLOOD_AT,
      injection: !NO_INJECT,
    },
    tauExt: TAU_EXT,
    minEdges: MIN_EDGES,
    params: PARAMS,
    scenarios: {},
  };
  const lines = [
    '| Scenario | Q | Bridges | Exposure | Edges | Extreme | Assortativity | Variance |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const [name, mode, x, flood] of SCENARIOS) {
    const runs = scenarioRuns(mode, x, flood);
    const summary = aggregate(runs);
    out.scenarios[name] = { mode, x, flood, runs, summary };
    lines.push(
      `| ${name} | ${fmt(summary.Q)} | ${fmt(summary.bridges, 'count')} | ` +
      `${fmt(summary.exposure, 'percent')} | ${fmt(summary.edges, 'count')} | ` +
      `${fmt(summary.extreme, 'percent')} | ${fmt(summary.assortativity)} | ${fmt(summary.variance)} |`
    );
  }

  writeFileSync(new URL('./results.json', URL_BASE), JSON.stringify(out, null, 2) + '\n');
  console.log('\nResults at t = 450 (mean [min–max], 5 seeds)');
  console.log(lines.join('\n'));
  console.log('\nwrote experiments/results.json');
}

// Represent a CSV cell, using n/d for missing values
function csvCell(v) {
  if (v === null || v === undefined) return 'n/d';
  return typeof v === 'number' ? String(v) : v;
}

// Run the x-sweep and write raw rows plus the summary CSV
function runSweep() {
  const rows = [];
  for (const flood of [false, true]) {
    for (const x of XS) {
      for (const seed of SWEEP_SEEDS) {
        const m = run(seed, 'ethical', x, flood);
        const reportable = m.edges >= MIN_EDGES;
        rows.push({
          flood: flood ? 1 : 0,
          x,
          seed,
          Q: reportable ? m.modularity : null,
          bridges: m.bridges,
          exposure: reportable ? m.exposure : null,
          extreme: m.extreme,
          edges: m.edges,
          assortativity: m.assortativity,
          variance: m.variance,
        });
      }
      process.stdout.write('.');
    }
  }
  process.stdout.write('\n');

  const header = 'flood,x,seed,Q,bridges,exposure,extreme,edges,assortativity,variance';
  const csv = [header, ...rows.map((r) =>
    [r.flood, r.x, r.seed, csvCell(r.Q), r.bridges, csvCell(r.exposure), r.extreme, r.edges, r.assortativity, r.variance].join(',')
  )].join('\n');
  writeFileSync(new URL('./xsweep.csv', URL_BASE), csv + '\n');

  const summaryHeader =
    'flood,x,Q_mean,Q_min,Q_max,Q_n,bridges_mean,exposure_mean,exposure_min,exposure_max,exposure_n,' +
    'extreme_mean,edges_mean,assortativity_mean,variance_mean,' +
    'Q_std,bridges_min,bridges_max,bridges_std,exposure_std,extreme_min,extreme_max,extreme_std,' +
    'edges_min,edges_max,edges_std,assortativity_min,assortativity_max,assortativity_std,' +
    'variance_min,variance_max,variance_std';
  const num = (s, key, digits) => (s ? s[key].toFixed(digits) : 'n/d');
  const summaryLines = [summaryHeader];
  for (const flood of [0, 1]) {
    for (const x of XS) {
      const rs = rows.filter((r) => r.flood === flood && r.x === x);
      const q = summarize(rs.filter((r) => r.Q !== null).map((r) => r.Q));
      const exposure = summarize(rs.filter((r) => r.exposure !== null).map((r) => r.exposure));
      const bridges = summarize(rs.map((r) => r.bridges));
      const extreme = summarize(rs.map((r) => r.extreme));
      const edges = summarize(rs.map((r) => r.edges));
      const assortativity = summarize(rs.map((r) => r.assortativity));
      const variance = summarize(rs.map((r) => r.variance));
      summaryLines.push([
        flood, x,
        num(q, 'mean', 4), num(q, 'min', 4), num(q, 'max', 4), q ? q.n : 0,
        bridges.mean.toFixed(2),
        num(exposure, 'mean', 4), num(exposure, 'min', 4), num(exposure, 'max', 4), exposure ? exposure.n : 0,
        extreme.mean.toFixed(4),
        edges.mean.toFixed(2),
        assortativity.mean.toFixed(4),
        variance.mean.toFixed(4),
        num(q, 'std', 4),
        bridges.min.toFixed(2), bridges.max.toFixed(2), bridges.std.toFixed(2), num(exposure, 'std', 4),
        extreme.min.toFixed(4), extreme.max.toFixed(4), extreme.std.toFixed(4),
        edges.min.toFixed(2), edges.max.toFixed(2), edges.std.toFixed(2),
        assortativity.min.toFixed(4), assortativity.max.toFixed(4), assortativity.std.toFixed(4),
        variance.min.toFixed(4), variance.max.toFixed(4), variance.std.toFixed(4),
      ].join(','));
    }
  }
  writeFileSync(new URL('./xsweep_summary.csv', URL_BASE), summaryLines.join('\n') + '\n');

  console.log(`wrote ${rows.length} rows to experiments/xsweep.csv`);
  console.log('wrote experiments/xsweep_summary.csv');
}

// Run the ethical ranker with injection off for the ablation table
function runAblation() {
  const out = {
    generatedBy: 'experiments/run.js ablation',
    protocol: { seedRule: 'unified', ticks: TICKS, floodAt: FLOOD_AT, injection: false },
    scenarios: {},
  };
  const lines = [
    '| Scenario | Q | Bridges | Exposure | Edges | Extreme | Assortativity | Variance | Synthetic |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const x of [0, 0.25, 0.5]) {
    const name = `Ethical x=${x} no injection`;
    const runs = scenarioRuns('ethical', x, false, false);
    const summary = aggregate(runs);
    out.scenarios[name] = { mode: 'ethical', x, flood: false, inject: false, runs, summary };
    lines.push(
      `| ${name} | ${fmt(summary.Q)} | ${fmt(summary.bridges, 'count')} | ` +
      `${fmt(summary.exposure, 'percent')} | ${fmt(summary.edges, 'count')} | ` +
      `${fmt(summary.extreme, 'percent')} | ${fmt(summary.assortativity)} | ` +
      `${fmt(summary.variance)} | ${fmt(summary.synthetic, 'count')} |`
    );
  }
  writeFileSync(new URL('./ablation.json', URL_BASE), JSON.stringify(out, null, 2) + '\n');
  console.log('\nAblation: ethical ranker without injection, no flood, t = 450');
  console.log(lines.join('\n'));
  console.log('\nwrote experiments/ablation.json');
}

// Print seed 7 metrics at the two reference ticks for the browser check
function runCheck() {
  const out = {};
  for (const [label, ticks, flood] of [['t347', 347, false], ['t476', 476, true]]) {
    out[label] = {};
    for (const mode of ['standard', 'ethical', 'random']) {
      out[label][mode] = run(7, mode, 0.25, flood, true, ticks, FLOOD_AT);
    }
  }
  console.log(JSON.stringify(out, null, 2));
}

const command = process.argv.find((a, i) => i >= 2 && !a.startsWith('--')) ?? 'all';
if (command === 'params') {
  console.log(JSON.stringify({ ...PARAMS, tauExt: TAU_EXT, minEdges: MIN_EDGES }, null, 2));
} else if (command === 'baseline') {
  compareBaseline();
} else if (command === 'table') {
  runTable();
} else if (command === 'sweep') {
  runSweep();
} else if (command === 'ablation') {
  runAblation();
} else if (command === 'check') {
  runCheck();
} else if (command === 'all') {
  compareBaseline();
  runTable();
  runSweep();
} else {
  console.error(`Unknown command: ${command}`);
  console.error('Use: baseline | table | sweep | ablation | check | all | params');
  process.exitCode = 1;
}
