// CPU time that an idle browser uses, measured from outside, without tracing. Builds run at the same time.
// Usage: node idle_cpu.mjs [seconds] [outdir...]   FLAGS="..." adds a run of the last build with those flags.
import {execFileSync, spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const secs = +(process.argv[2] ?? 40), builds = process.argv.length > 3 ? process.argv.slice(3) : ['Baseline'];
const arms = builds.map(b => ({name: b, build: b, flags: []}));
if (process.env.FLAGS) arms.push({name: builds.at(-1) + ' +flags', build: builds.at(-1), flags: process.env.FLAGS.split(' ')});
for (const a of arms) {
  a.dir = mkdtempSync(join(tmpdir(), 'qwidle-'));
  a.proc = spawn(`${join(import.meta.dirname, '..')}\\chromium\\src\\out\\${a.build}\\chrome.exe`, ['--headless=new', `--user-data-dir=${a.dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', ...a.flags, 'about:blank'], {stdio: 'ignore'});
}
const sample = () => { // CPU ms by process type for each arm; the profile folder is in every child's command line or its parent's
  const out = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | select ProcessId,ParentProcessId,CommandLine,@{n='ms';e={($_.KernelModeTime+$_.UserModeTime)/10000}} | ConvertTo-Json -Compress"], {maxBuffer: 1e8}));
  const list = Array.isArray(out) ? out : [out];
  return arms.map(a => { const r = {}; for (const p of list) if (p.ProcessId === a.proc.pid || p.ParentProcessId === a.proc.pid) { const t = p.ProcessId === a.proc.pid ? 'browser' : /--utility-sub-type=([\w.]+)/.exec(p.CommandLine)?.[1].split('.')[0] ?? /--type=([\w-]+)/.exec(p.CommandLine)?.[1] ?? '?'; r[t] = (r[t] ?? 0) + p.ms; } return r; });
};
await sleep(10000); const a = sample(); await sleep(secs * 1000); const b = sample();
arms.forEach((arm, i) => { const sum = o => Object.values(o).reduce((x, y) => x + y, 0);
  console.log(`${arm.name.padEnd(18)} startup ${sum(a[i]).toFixed(0).padStart(5)} ms, then idle ${((sum(b[i]) - sum(a[i])) / secs * 60).toFixed(0).padStart(5)} ms per minute  (` + Object.keys(b[i]).map(k => `${k} ${((b[i][k] - (a[i][k] ?? 0)) / secs * 60).toFixed(0)}`).join(', ') + ')'); });
for (const x of arms) try { execFileSync('taskkill', ['/PID', String(x.proc.pid), '/T', '/F'], {stdio: 'ignore'}); } catch {}
await sleep(800); for (const x of arms) try { rmSync(x.dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
process.exit(0);
