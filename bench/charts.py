# Draws the graphs in README.md from the tables in README.md, so the two can't disagree.
# Usage: python charts.py    (needs matplotlib)
import re
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import PathPatch, Rectangle
from matplotlib.path import Path as Shape

ROOT = Path(__file__).resolve().parent.parent
INK, MUTED, GRID = "#191919", "#666666", "#e6e6e6"
COLORS = {"Chromium": "#b4b4b4", "Chrome": "#c98500", "Opera": "#c23a6b", "QuickWeb": "#257de0"}
plt.rcParams.update({"font.family": ["Segoe UI", "DejaVu Sans"], "font.size": 10, "text.color": INK})


def table(first_heading):
    """Returns the rows of the README table whose first column has this heading."""
    lines = (ROOT / "README.md").read_text(encoding="utf-8").splitlines()
    start = next(i for i, l in enumerate(lines) if l.startswith(f"| {first_heading} |"))
    rows = []
    for line in lines[start + 2:]:
        if not line.startswith("|"):
            break
        name, *cells = [c.strip() for c in line.strip("|").split("|")]
        rows.append((name, [float(re.sub(r"[^\d.]", "", c)) for c in cells]))
    names = [c.strip() for c in lines[start].strip("|").split("|")][1:]
    return names, rows


def bar(v, y, thick, rx, ry):
    """A bar from 0 to v: rounded at the end, square at the baseline."""
    rx = min(rx, v)
    points = [(0, y), (v - rx, y), (v, y), (v, y + ry), (v, y + thick - ry), (v, y + thick), (v - rx, y + thick), (0, y + thick), (0, y)]
    M, L, C = Shape.MOVETO, Shape.LINETO, Shape.CURVE3
    return Shape(points, [M, L, C, C, L, C, C, L, Shape.CLOSEPOLY])


def draw(file, heading, title, subtitle, label, value):
    names, rows = table(heading)
    top = max(max(v) for _, v in rows)
    thick, gap = (0.3, 0.035) if len(names) < 3 else (0.24, 0.03)
    height = 1.35 + (0.62 if len(names) < 3 else 0.72) * len(rows)
    fig, ax = plt.subplots(figsize=(7.6, height), dpi=200)
    fig.subplots_adjust(left=0.31, right=0.95, top=1 - 0.95 / height, bottom=0.12 / height)
    ax.set_xlim(0, top * 1.12)
    ax.set_ylim(len(rows) - 0.45, -0.55)
    ax.axis("off")
    box = ax.get_window_extent()  # for corners that are round on the page: 4 px at 100 dpi
    rx, ry = 8 / box.width * top * 1.12, 8 / box.height * (len(rows) + 0.1)
    for y, (name, values) in enumerate(rows):
        ax.text(-top * 0.015, y, label(name), ha="right", va="center")
        for k, (series, v) in enumerate(zip(names, values)):
            y0 = y + (k - len(names) / 2) * (thick + gap) + gap / 2
            ax.add_patch(PathPatch(bar(v, y0, thick, rx, ry), linewidth=0, facecolor=COLORS[series]))
            ax.text(v + top * 0.012, y0 + thick / 2, value(v), va="center", fontsize=9, color=INK)
    ax.plot([0, 0], [-0.45, len(rows) - 0.55], color=GRID, linewidth=1)
    fig.text(0.02, 1 - 0.18 / height, title, fontsize=13, fontweight="bold", va="top")
    fig.text(0.02, 1 - 0.47 / height, subtitle, fontsize=9.5, color=MUTED, va="top")
    keys = [Rectangle((0, 0), 1, 1, facecolor=COLORS[n], linewidth=0) for n in names]
    fig.legend(keys, names, loc="upper right", bbox_to_anchor=(0.97, 1 - 0.12 / height), ncols=len(names), frameon=False,
               handlelength=0.9, handleheight=0.9, columnspacing=1.2, handletextpad=0.5, fontsize=9.5)
    out = ROOT / "docs" / file
    out.parent.mkdir(exist_ok=True)
    fig.savefig(out, facecolor="white", metadata={"Software": None})
    print(out.relative_to(ROOT))


def panels(file, heading, title, subtitle):
    """One small graph per row of the table, because each row has its own unit. The browsers are the bars."""
    names, rows = table(heading)
    fig, axes = plt.subplots(2, 2, figsize=(7.6, 4.3), dpi=200)
    fig.subplots_adjust(left=0.105, right=0.97, top=0.76, bottom=0.07, wspace=0.34, hspace=0.62)
    for ax, (name, values) in zip(axes.flat, rows):
        top, (what, unit) = max(values), re.match(r"(.*?) \((.*)\)$", name).groups()
        what, _, limit = what.partition(" at ")
        ax.set_xlim(0, top * 1.2)
        ax.set_ylim(len(names) - 0.55, -0.45)
        ax.axis("off")
        box = ax.get_window_extent()
        rx, ry = 8 / box.width * top * 1.2, 8 / box.height * (len(names) - 0.1)
        for y, (series, v) in enumerate(zip(names, values)):
            ax.add_patch(PathPatch(bar(v, y - 0.35, 0.7, rx, ry), linewidth=0, facecolor=COLORS[series]))
            ax.text(-top * 0.03, y, series, ha="right", va="center", fontsize=9.5)
            ax.text(v + top * 0.02, y, f"{v:g}", va="center", fontsize=9)
        ax.plot([0, 0], [-0.45, len(names) - 0.55], color=GRID, linewidth=1)
        ax.text(-top * 0.3, -1.05, what, fontsize=10.5, fontweight="bold", va="center")
        if limit:
            ax.text(-top * 0.3, len(names) - 0.3, f"Server allows {limit}", fontsize=8.5, color=MUTED, va="center")
        ax.text(top * 1.2, -1.05, unit, fontsize=8.5, color=MUTED, ha="right", va="center")
    fig.text(0.02, 0.965, title, fontsize=13, fontweight="bold", va="top")
    fig.text(0.02, 0.9, subtitle, fontsize=9.5, color=MUTED, va="top")
    fig.savefig(ROOT / "docs" / file, facecolor="white", metadata={"Software": None})
    print(f"docs/{file}")


panels("speed.png", "Test", "Speed compared with Chrome and Opera", "QuickWeb 0.1.0, Chrome 159 and Opera 142 on a PC with a Ryzen 9 9950X3D, default settings")
draw("pages.png", "Website", "Time to load a page", "Seconds, less is better. Median of 10 loads with the cache cleared",
     lambda n: n, lambda v: f"{v:.2f}")
draw("memory.png", "Tabs open", "Memory with many tabs", "MB, less is better",
     lambda n: f"{n} tab" + ("" if n == "1" else "s"), lambda v: f"{v:,.0f}")
draw("downloads.png", "Server", "Time to download 48 MB", "Seconds, less is better. Server allows 4 MB/s per connection",
     lambda n: n.replace(", ", ",\n"), lambda v: f"{v:.1f}")
