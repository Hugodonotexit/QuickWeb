"""Combines files saved by profile_main.py (OUT=...): python prof_report.py [-m min%] [-g regex] file...     -g lists only functions that match, -c regex shows who calls them."""
import argparse, collections, json, re
a = argparse.ArgumentParser(); a.add_argument('-m', type=float, default=.4); a.add_argument('-g', default=''); a.add_argument('-c'); a.add_argument('-n', type=int, default=80); a.add_argument('files', nargs='+'); o = a.parse_args()
st = [s for f in o.files for s in json.load(open(f))['stacks']]; t = len(st); own = collections.Counter(s[0] for s in st); inc = collections.Counter(f for s in st for f in set(s)); print(t, 'samples')
if o.c:
    c = collections.Counter()
    for s in st:
        i = next((i for i, f in enumerate(s) if re.search(o.c, f)), None)
        if i is not None: c[' < '.join(x[:70] for x in s[i:i + 6])] += 1
    [print(f'{v / t:6.2%}  {k}') for k, v in c.most_common(o.n)]
else: [print(f'{v / t:6.2%} own {own[f] / t:6.2%}  {f[:150]}') for f, v in inc.most_common() if v / t * 100 >= o.m and re.search(o.g, f, re.I)][:o.n]
