// Shows where CPU time goes while loading a page. Usage: node trace_cpu.mjs [outdir] url...
// STARTS=2 loads each page again after restarting the browser with the same profile, when its caches are warm.
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const [build = 'Baseline', ...urls] = process.argv.slice(2);
const EXE = `${join(import.meta.dirname, '..')}\\chromium\\src\\out\\${build}\\chrome.exe`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (const url of urls) { const dir = mkdtempSync(join(tmpdir(), 'qwtr-'));
for (let start = 1; start <= +(process.env.STARTS ?? 1); start++) {
  rmSync(join(dir, 'DevToolsActivePort'), {force: true});
  const proc = spawn(EXE, ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', '--window-size=1280,900', 'about:blank'], {stdio: 'ignore'});
  const pf = join(dir, 'DevToolsActivePort'); let l;
  for (let i = 0; i < 150; i++) { await sleep(100); if (existsSync(pf)) { l = readFileSync(pf, 'utf8').trim().split('\n'); if (l.length === 2) break; } }
  const ws = new WebSocket(`ws://127.0.0.1:${l[0].trim()}${l[1].trim()}`); await new Promise(r => ws.onopen = r);
  let id = 0, done; const pend = new Map(), events = [], finished = new Promise(r => done = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { pend.get(m.id)?.(m.result); pend.delete(m.id); } else if (m.method === 'Tracing.dataCollected') for (const ev of m.params.value) events.push(ev); else if (m.method === 'Tracing.tracingComplete') done(); };
  const send = (method, params = {}) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({id, method, params})); });
  await sleep(1500);
  await send('Tracing.start', {traceConfig: {recordMode: 'recordAsMuchAsPossible', includedCategories: ['toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'v8.compile', 'disabled-by-default-v8.gc', 'disabled-by-default-v8.compile', 'blink', 'cc', 'viz', 'gpu', 'net', 'loading'], excludedCategories: ['*']}});
  await send('Target.createTarget', {url}); await sleep(14000); await send('Tracing.end'); await finished;
  const procs = {}, threads = {}, byName = new Map(), byThread = new Map();
  for (const e of events) if (e.ph === 'M') { if (e.name === 'process_name') procs[e.pid] = e.args.name; if (e.name === 'thread_name') threads[`${e.pid}:${e.tid}`] = e.args.name; }
  const groups = new Map(); for (const e of events) if (e.ph === 'X' && e.tdur >= 0 && e.tts !== undefined) { const k = `${e.pid}:${e.tid}`; (groups.get(k) ?? groups.set(k, []).get(k)).push(e); }
  let total = 0; const detail = new Map(); // DETAIL="Browser / ThreadPool" lists the tasks of matching threads.
  for (const [k, list] of groups) { // self time = thread CPU time minus nested events
    list.sort((a, b) => a.tts - b.tts || b.tdur - a.tdur); const stack = []; const pop = () => { const s = stack.pop(); const self = Math.max(0, s.tdur - s.kids); total += self; const from = s.args?.src_func ?? s.args?.src?.func ?? s.args?.task?.posted_from?.function_name, file = s.args?.src_file ?? s.args?.src?.file ?? s.args?.task?.posted_from?.file_name;
      const n = from ? `task from ${from} (${file})` : s.name.replace(/^V8\.GC.*|^(Major|Minor)GC.*|^(CppGC|BlinkGC).*/, 'Garbage collection'); byName.set(n, (byName.get(n) ?? 0) + self);
      const t = `${procs[k.split(':')[0]] ?? '?'} / ${(threads[k] ?? '?').replace(/\d+$/, '')}`; byThread.set(t, (byThread.get(t) ?? 0) + self); if (process.env.DETAIL && t.includes(process.env.DETAIL)) detail.set(n, (detail.get(n) ?? 0) + self); };
    for (const e of list) { while (stack.length && e.tts >= stack.at(-1).tts + stack.at(-1).tdur) pop(); if (stack.length) stack.at(-1).kids += e.tdur; stack.push({...e, kids: 0}); }
    while (stack.length) pop(); }
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `    ${(v / 1000).toFixed(0).padStart(6)} ms ${(v / total * 100).toFixed(0).padStart(3)}%  ${k}`).join('\n');
  console.log(`\n${url} (start ${start}): ${(total / 1e6).toFixed(1)} s traced CPU\n  by thread\n${top(byThread, 7)}\n  by task\n${top(byName, 16)}${detail.size ? `\n  on ${process.env.DETAIL}\n${top(detail, 14)}` : ''}`);
  const gone = new Promise(r => proc.once('exit', r)); send('Browser.close'); await Promise.race([gone, sleep(5000)]); await sleep(500);
}
try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
}
process.exit(0);
