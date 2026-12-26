// CPU time and memory that starting the browser with a blank page takes, measured from outside, without tracing.
// Usage: node startup_cpu.mjs [rounds] [outdir...]   Builds alternate, one at a time, each with a new profile that has been started once.
// Flags for one of them go after an @, for example: Baseline "Baseline@--disable-features=A,B". HEADED=1 shows the windows, WAIT is the time in ms before measuring.
import {exe} from './browser.mjs';
import {spawn, execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
const rounds = +(process.argv[2] ?? 6), builds = process.argv.length > 3 ? process.argv.slice(3) : ['BaselineApp', 'Baseline'], WAIT = +(process.env.WAIT ?? 4000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// One PowerShell process answers every query, because starting it is slow.
const ps = spawn('powershell.exe', ['-NoProfile', '-Command', '-'], {stdio: ['pipe', 'pipe', 'ignore']});
const lines = createInterface({input: ps.stdout})[Symbol.asyncIterator]();
const sample = async pid => { // the browser process, then all its processes: CPU ms and private MB
  ps.stdin.write(`$l = Get-CimInstance Win32_Process -Filter "ProcessId=${pid} or ParentProcessId=${pid}"; $b = $l | ? ProcessId -eq ${pid}; $f = { param($x) ($x | % { ($_.KernelModeTime + $_.UserModeTime) / 10000 } | measure -Sum).Sum; ($x | % { $_.PrivatePageCount / 1MB } | measure -Sum).Sum }; ConvertTo-Json -Compress @((& $f $b) + (& $f $l))\n`);
  return JSON.parse((await lines.next()).value);
};
const kill = p => { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], {stdio: 'ignore'}); } catch {} };
const start = (b, dir) => spawn(exe(b.split('@')[0]), [...(process.env.HEADED ? [] : ['--headless=new']), `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', ...b.split('@').slice(1).flatMap(f => f.split(' ')), 'about:blank'], {stdio: 'ignore'});
const dirs = Object.fromEntries(builds.map(b => [b, mkdtempSync(join(tmpdir(), 'qwstart-'))])), res = Object.fromEntries(builds.map(b => [b, []]));
for (let i = -1; i < rounds; i++) for (const b of i % 2 ? builds : builds.toReversed()) {
  const p = start(b, dirs[b]); await sleep(WAIT); const s = await sample(p.pid); kill(p); await sleep(400);
  if (i >= 0) res[b].push(s); // round -1 creates the profile
}
const med = a => { const s = a.toSorted((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
for (const b of builds) console.log(b.replace(/.*[\\/]/, '').padEnd(14) + ['browser CPU ms', 'browser MB', 'all CPU ms', 'all MB'].map((n, j) => { const v = res[b].map(r => r[j]); return `  ${n} ${med(v).toFixed(j % 2 ? 1 : 0)} (${Math.min(...v).toFixed(0)}-${Math.max(...v).toFixed(0)})`; }).join(''));
ps.kill(); await sleep(500); for (const d of Object.values(dirs)) try { rmSync(d, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
process.exit(0);
