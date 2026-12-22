# Attention, Algorithms and Echo Chambers

Agent-based simulation for the Computational Ethics project *“Attention,
Algorithms and Echo Chambers: a two-level ethical analysis of engagement-driven
network polarization”*.

Two networks start from the same seed, content pool and initial graph. The left
panel ranks content by `engagement × similarity`; the right panel uses
`(1−x)·engagement·similarity + x·crossClusterBonus` and periodically reinforces
distinct weak cross-cluster ties and adds cross-cluster ties. A uniform-random
ranker runs alongside them as a control and is reported in the metrics table.

Consuming content moves the user's profile toward the content (level 1: filter
bubble) and strengthens the tie to its author (level 2: echo chamber). Unused
ties decay and are pruned.

## Run

```bash
cd network-effect
python3 -m http.server 8000
```

A static server is required for ES modules. D3.js is loaded from a CDN, so an
internet connection is required. The graphs support mouse-wheel zoom, drag pan,
double-click reset and the `Fit` button to refit.

## Controls

- **Pause / Play**, **Reset**: simulation control.
- **Parameter x**: live trade-off between engagement and the cross-cluster bonus.
- **Inject LLM content**: adds a batch of 90 authorless, high-engagement items
  to all three feeds (no social ties are created by them).
- **Seed**: reseeds the three engines and resets the run.
- **Fit**: refits each graph to show all nodes.

URL parameters:

- `?seed=7&warm=346&flood=150`: seed, extra synchronous steps after the initial
  reset step, and the tick at which the LLM flood is injected.
- `?pause=1`: pause after the warm-up (used for screenshots).
- `?inject=0`: turn connection injection off for the ethical ranker (default on).
- `?bonus=graded`: optional graded cross-cluster bonus proportional to
  `|p_i − q_c| / 2`; the default is the binary bonus.

## Metrics

The table reports, for standard, ethical and random rankers:

- **Modularity Q** against the median-split profile partition.
- **Bridges**: inter-cluster ties with weight at least `theta = 0.12`.
- **Cross-cluster exposure**: share of all consumed human-authored content
  (including self-authored items) coming from the other side of the partition,
  over the last tick; self-authored items never count in the numerator.
- **Edges**: current number of ties.
- **Extreme profiles**: share of users with `|profile| > TAU_EXT`, where
  `TAU_EXT = 0.5`.
- **Profile assortativity**: weighted Pearson correlation of the profiles at
  the two ends of each tie.
- **Profile variance**: variance of the individual profiles.
- **Synthetic items consumed**: authorless flood items consumed so far.

When the network has fewer than `MIN_EDGES = 30` ties, Q and cross-cluster
exposure are shown as `n/d` (not defined) in both the page and the exports.

## Experiments

```bash
node experiments/run.js baseline   # compare against experiments/baseline.json
node experiments/run.js table      # write experiments/results.json, print the table
node experiments/run.js sweep      # write experiments/xsweep.csv and the summary
node experiments/run.js ablation   # ethical ranker with injection off
node experiments/run.js check      # seed 7 metrics at t=347 and t=476
node experiments/run.js all
python3 experiments/plot_xsweep.py [output.png]
```

Seed rule: the network and content pool come from `seed`; the dynamics streams
are `seed+1` (standard), `seed+2` (ethical), `seed+3` (random).
This single rule lives in `sim.js` (`dynamicsRng`) and is used by the browser,
table, sweep, ablation and figures. Add `--no-inject` to disable connection
injection on the command line.

- Table protocol: seeds `{1,7,42,123,2024}`, 450 ticks, flood at t = 150,
  injection on. `experiments/results.json` and `xsweep_summary.csv` include
  mean, min, max and standard deviation; Q and exposure use only runs with at
  least 30 edges and record the valid-run count (`Q_n`, `exposure_n`).
- Sweep protocol: x from 0 to 1 in steps of 0.05, 10 seeds, with and without
  flood, 450 ticks.
- `experiments/baseline.json` is the regression baseline under the unified
  seed rule. The current model reproduces all 190 stored values exactly.

## Structure

```
├── index.html              page, inline CSS, D3 graph view, UI
├── sim.js                  parameters, PRNG, network, engine, metrics
├── package.json            {"type":"module"} for Node experiments
└── experiments/
    ├── run.js              baseline check, table, sweep, ablation, check
    ├── plot_xsweep.py      report figure from xsweep_summary.csv
    ├── baseline.json       regression values 
    ├── results.json        generated table data
    ├── ablation.json       generated injection-off ablation
    ├── xsweep.csv          generated sweep rows
    ├── xsweep_summary.csv  generated sweep aggregates
```
