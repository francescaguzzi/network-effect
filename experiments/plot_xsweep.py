# Plot the x-sweep summary: python3 experiments/plot_xsweep.py [output.png]

import csv
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

SUMMARY = Path(__file__).resolve().with_name("xsweep_summary.csv")
NO_FLOOD = "#0072B2"
FLOOD = "#D55E00"
SATURATION = (0.45, 0.95)

# Parse the sweep summary CSV into rows keyed by flood flag
def load_summary(path):
    rows = {0: [], 1: []}
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            rows[int(row["flood"])].append(row)
    return rows

# Convert a summary cell to a float or None for n/d
def number(row, key):
    value = row.get(key, "n/d")
    if value in ("n/d", "n/a", "", None):
        return None
    return float(value)

# Extract one metric series from summary rows
def series(rows, metric):
    xs, means, stds, counts = [], [], [], []
    for row in rows:
        xs.append(float(row["x"]))
        means.append(number(row, f"{metric}_mean"))
        std = number(row, f"{metric}_std")
        stds.append(std if std is not None else 0.0)
        count = number(row, f"{metric}_n")
        counts.append(int(count) if count is not None else 10)
    return xs, means, stds, counts

# Draw one metric panel with lines, ±1 std bands and low-n hollow markers
def plot_metric(ax, rows, metric, ylabel, low_n_label=None):
    for flood, color, label in [(0, NO_FLOOD, "No flood"), (1, FLOOD, "Flood")]:
        xs, means, stds, counts = series(rows[flood], metric)
        valid = [(x, m, s, n) for x, m, s, n in zip(xs, means, stds, counts) if m is not None]
        if not valid:
            continue
        vx = [v[0] for v in valid]
        vm = [v[1] for v in valid]
        vs = [v[2] for v in valid]
        vn = [v[3] for v in valid]
        ax.plot(vx, vm, color=color, linewidth=1.1, label=label)
        lower = [m - s for m, s in zip(vm, vs)]
        upper = [m + s for m, s in zip(vm, vs)]
        ax.fill_between(vx, lower, upper, color=color, alpha=0.16, linewidth=0)
        for x, m, n in zip(vx, vm, vn):
            if n < 5:
                ax.scatter([x], [m], s=26, facecolors="white", edgecolors=color, linewidths=1.2, zorder=3)
                if low_n_label and flood == 1:
                    print(f"{low_n_label} (flood): x={x:.2f}, valid runs={n}")
            else:
                ax.scatter([x], [m], s=12, color=color, linewidths=0, zorder=3)
    ax.axvspan(SATURATION[0], SATURATION[1], color="0.88", linewidth=0, zorder=0)
    ax.set_xlim(-0.02, 1.02)
    ax.set_xticks([0, 0.2, 0.4, 0.6, 0.8, 1.0])
    ax.set_xlabel("Parameter x (dimensionless)")
    ax.set_ylabel(ylabel)
    ax.grid(axis="y", color="0.88", linewidth=0.5)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)

# Build the four-panel figure and save it
def main():
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().with_name("fig_xsweep.png")
    plt.rcParams.update({
        "font.family": "sans-serif",
        "font.size": 10,
        "axes.edgecolor": "0.3",
        "axes.linewidth": 0.6,
        "xtick.major.width": 0.6,
        "ytick.major.width": 0.6,
        "figure.facecolor": "white",
        "axes.facecolor": "white",
    })
    rows = load_summary(SUMMARY)
    fig, axes = plt.subplots(1, 4, figsize=(14, 4.5), dpi=150)
    plot_metric(axes[0], rows, "Q", "Modularity Q (dimensionless)", "Q")
    plot_metric(axes[1], rows, "exposure", "Cross-cluster exposure (share)", "Exposure")
    plot_metric(axes[2], rows, "extreme", "Extreme profiles (share)")
    plot_metric(axes[3], rows, "assortativity", "Profile assortativity (r)")
    handles, labels = axes[0].get_legend_handles_labels()
    fig.legend(handles, labels, loc="upper center", ncol=2, frameon=False, bbox_to_anchor=(0.5, 1.02))
    fig.tight_layout(rect=(0, 0, 1, 0.97))
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=150, facecolor="white")
    print(f"wrote {out}")

if __name__ == "__main__":
    main()
