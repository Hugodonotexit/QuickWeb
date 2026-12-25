// node jit.mjs [outdir=Baseline] [rounds=3] [setting...]
// Speedometer 3.1 with different V8 settings, one setting at a time. Every round runs all of them,
// starting from a different one, so a slow spell on the PC doesn't count against a single setting.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const SETTINGS = {
  default: '',
  turbolev: '--turbolev',
  baseline_first: '--always-sparkplug',
  early_maglev: '--invocation-count-for-maglev=200',
  early_turbofan: '--invocation-count-for-turbofan=1500',
  more_threads: '--concurrent-maglev-max-threads=4,--concurrent-turbofan-max-threads=6',
  young_heap: '--min-semi-space-size=16',
};
const [build = 'Baseline', rounds = '3', ...picked] = process.argv.slice(2);
const names = ['default', ...(picked.length ? picked : Object.keys(SETTINGS)).filter(n => n !== 'default')];
for (const n of names) if (!(n in SETTINGS)) { console.error(`Unknown setting ${n}. Known: ${Object.keys(SETTINGS).join(', ')}`); process.exit(2); }
const scores = Object.fromEntries(names.map(n => [n, []]));
for (let r = 0; r < +rounds; r++) for (let i = 0; i < names.length; i++) {
  const n = names[(i + r) % names.length];
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./bench.mjs', import.meta.url)), 'speedometer', build],
    {encoding: 'utf8', env: {...process.env, FLAGS: SETTINGS[n] && `--js-flags=${SETTINGS[n]}`}});
  const score = parseFloat(run.stdout.match(/"score":"([\d.]+)"/)?.[1]);
  if (!Number.isFinite(score)) { console.error(`${n}: no score\n${run.stdout}${run.stderr}`); continue; }
  scores[n].push(score); console.log(`round ${r + 1} ${n}: ${score}`);
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const base = mean(scores.default);
console.log(`\nsetting          mean   vs default  range`);
for (const n of names) { const s = scores[n]; if (!s.length) { console.log(`${n.padEnd(16)} failed`); continue; }
  console.log(`${n.padEnd(16)} ${mean(s).toFixed(1).padStart(5)}  ${((mean(s) / base - 1) * 100).toFixed(1).padStart(8)}%  ${Math.min(...s)}-${Math.max(...s)}`); }
