"""Compares runs of compare.mjs round by round against the first browser: python paired.py results/compare-....json [more files with the same names]"""
import json, math, statistics as s, sys
runs = {}
for f in sys.argv[1:]:
    for n, v in json.load(open(f))['res'].items(): runs.setdefault(n, []).extend(x.get('score', x.get('ms')) for x in v)
base = next(iter(runs)); b = runs[base]
for n, v in runs.items():
    line = f'{n:<14} mean {s.mean(v):7.2f}  median {s.median(v):7.2f}  best {max(v):7.2f}  n {len(v)}'
    if n != base and len(v) == len(b) > 1:
        r = [math.log(x / y) for x, y in zip(v, b)]; e = 2 * s.stdev(r) / math.sqrt(len(r)); line += f'   vs {base}: {s.mean(r):+.1%} ± {e:.1%}'
    print(line)
