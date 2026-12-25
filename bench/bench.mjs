// node bench.mjs <load|memory|speedometer> [outdir=Baseline] [reps=3]
// Arms: "plain" and "blocked" (common ad/tracker hosts fail DNS). Fresh throwaway profiles.
import {spawn, execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync} from 'node:fs';
import {tmpdir, freemem} from 'node:os';
import {join} from 'node:path';
const [mode, build = 'Baseline', repsArg = '3'] = process.argv.slice(2);
const EXE = `${join(import.meta.dirname, "..")}\\chromium\\src\\out\\${build}\\chrome.exe`;
const SITES = ['https://en.wikipedia.org/wiki/Web_browser', 'https://www.theguardian.com/international',
  'https://www.bbc.com/news', 'https://edition.cnn.com/', 'https://github.com/chromium/chromium',
  'https://developer.mozilla.org/en-US/docs/Web/CSS', 'https://www.theverge.com/', 'https://www.independent.co.uk/'];
const HOSTS = `doubleclick.net googlesyndication.com googleadservices.com google-analytics.com googletagmanager.com
googletagservices.com adnxs.com amazon-adsystem.com criteo.com criteo.net rubiconproject.com pubmatic.com openx.net
taboola.com outbrain.com scorecardresearch.com chartbeat.com chartbeat.net quantserve.com moatads.com casalemedia.com
adsrvr.org sharethrough.com teads.tv permutive.com permutive.app hotjar.com segment.io segment.com krxd.net demdex.net
omtrdc.net bluekai.com connect.facebook.net indexww.com 3lift.com media.net smartadserver.com id5-sync.com liveramp.com
rlcdn.com bounceexchange.com zetaglobal.net optimizely.com newrelic.com nr-data.net piano.io tinypass.com adsafeprotected.com
doubleverify.com yieldmo.com gumgum.com lijit.com sonobi.com bidswitch.net confiant-integrations.net`.split(/\s+/);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => { a = [...a].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m-1]+a[m])/2; };

async function launch(blocked) {
  const dir = mkdtempSync(join(tmpdir(), 'qwbench-'));
  const args = ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run',
    '--disable-component-update', ...(process.env.FLAGS ? process.env.FLAGS.split(' ') : []), '--window-size=1366,900', '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'];
  if (blocked && process.env.ALT_BUILD) ;
  else if (blocked && process.env.ALT_FLAGS) args.push(...process.env.ALT_FLAGS.split(' '));
  else if (blocked) args.push('--host-resolver-rules=' + HOSTS.flatMap(h => [`MAP ${h} ~NOTFOUND`, `MAP *.${h} ~NOTFOUND`]).join(','));
  const proc = spawn(blocked && process.env.ALT_BUILD ? EXE.replace(`\\out\\${build}\\`, `\\out\\${process.env.ALT_BUILD}\\`) : EXE, [...args, 'about:blank'], {stdio: 'ignore'});
  const pf = join(dir, 'DevToolsActivePort');
  let lines; for (let i = 0; i < 150; i++) { await sleep(100); if (existsSync(pf)) { lines = readFileSync(pf, 'utf8').trim().split('\n'); if (lines.length === 2) break; } }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(), subs = new Set();
  ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); }
    else for (const s of subs) s(m); };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { const i = ++id; pend.set(i, {r, j}); ws.send(JSON.stringify({id: i, method, params, sessionId})); });
  const close = async () => { const gone = new Promise(r => proc.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, sleep(8000)]); await sleep(500);
    try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} };
  return {send, subs, close};
}
const procs = async b => (await b.send('SystemInfo.getProcessInfo')).processInfo;
const cpu = async b => (await procs(b)).reduce((s, p) => s + p.cpuTime, 0);

async function loadOnce(b, url) {
  const {browserContextId} = await b.send('Target.createBrowserContext');
  const {targetId} = await b.send('Target.createTarget', {url: 'about:blank', browserContextId});
  const {sessionId: s} = await b.send('Target.attachToTarget', {targetId, flatten: true});
  let requests = 0, bytes = 0, loaded; const done = new Promise(r => loaded = r);
  const sub = m => { if (m.sessionId !== s) return;
    if (m.method === 'Network.requestWillBeSent') requests++;
    if (m.method === 'Network.loadingFinished') bytes += m.params.encodedDataLength;
    if (m.method === 'Page.loadEventFired') loaded(true); };
  b.subs.add(sub);
  await b.send('Page.enable', {}, s); await b.send('Network.enable', {}, s);
  const c0 = await cpu(b), t0 = performance.now();
  await b.send('Page.navigate', {url}, s);
  const ok = await Promise.race([done, sleep(15000).then(() => false)]);
  const loadMs = performance.now() - t0;
  await sleep(1500);
  const cpuS = await cpu(b) - c0;
  const ev = await b.send('Runtime.evaluate', {returnByValue: true, expression:
    `({title:document.title.slice(0,50),fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??null})`}, s);
  b.subs.delete(sub);
  await b.send('Target.disposeBrowserContext', {browserContextId});
  return {ok, loadMs, cpuS, requests, MB: bytes / 1e6, ...ev.result.value};
}

const out = {mode, build, date: new Date().toISOString()};
if (mode === 'load') {
  const b = {plain: await launch(false), blocked: await launch(true)};
  const raw = {};
  try {
    for (const a in b) await loadOnce(b[a], SITES[0]); // warm-up, discarded
    for (let r = 0; r < +repsArg; r++) for (const u of SITES)
      for (const a of r % 2 ? ['blocked', 'plain'] : ['plain', 'blocked'])
        ((raw[u] ??= {})[a] ??= []).push(await loadOnce(b[a], u).catch(e => ({ok: false, err: e.message})));
  } finally { for (const a in b) await b[a].close(); }
  out.raw = raw;
  console.log('site'.padEnd(26), 'arm     ok  load_ms (min-max)      fcp_ms  cpu_s  reqs   MB   title');
  for (const u in raw) for (const a of ['plain', 'blocked']) { const v = raw[u][a].filter(x => !x.err); if (!v.length) { console.log(u, a, raw[u][a][0].err); continue; }
    const g = k => median(v.map(x => x[k] ?? NaN)), l = v.map(x => x.loadMs);
    console.log(new URL(u).host.padEnd(26), a.padEnd(7), `${v.filter(x => x.ok).length}/${raw[u][a].length}`, `${g('loadMs').toFixed(0)} (${Math.min(...l).toFixed(0)}-${Math.max(...l).toFixed(0)})`.padEnd(21), g('fcp').toFixed(0).padStart(6), g('cpuS').toFixed(2).padStart(6), String(g('requests')).padStart(5), g('MB').toFixed(1).padStart(5), ' ', v[0].title); }
} else if (mode === 'memory') {
  out.rows = [];
  for (const arm of (process.env.ARM ?? 'plain,blocked').split(',')) { const b = await launch(arm === 'blocked');
    try { let n = 0;
      for (const goal of [1, 10, 30]) {
        while (n < goal) { if (freemem() < 4e9) throw new Error(`stopped at ${n} tabs: under 4 GB free`);
          const k = Math.min(5, goal - n); await Promise.all(Array.from({length: k}, (_, i) => b.send('Target.createTarget', {url: SITES[(n + i) % SITES.length]}))); n += k; await sleep(2500); }
        await sleep(+(process.env.SETTLE ?? 6) * 1000);
        const ids = (await procs(b)).map(p => p.id);
        const o = execFileSync('powershell.exe', ['-NoProfile', '-Command', `$i=${ids.join(',')};$p=Get-CimInstance Win32_PerfRawData_PerfProc_Process|?{$i -contains $_.IDProcess};"$(($p|measure WorkingSetPrivate -Sum).Sum) $(($p|measure PrivateBytes -Sum).Sum) $(@($p).Count)"`]).toString().trim().split(' ').map(Number);
        const c0 = await cpu(b); await sleep(4000); const idle = (await cpu(b) - c0) / 4;
        const row = {arm, tabs: goal, privateWS_MB: Math.round(o[0] / 2**20), commit_MB: Math.round(o[1] / 2**20), processes: o[2], idleCores: +idle.toFixed(2)}; out.rows.push(row); console.log(JSON.stringify(row)); }
    } catch (e) { console.log(arm, e.message); } finally { await b.close(); } }
} else if (mode === 'speedometer') {
  const b = await launch(false);
  try { const {targetId} = await b.send('Target.createTarget', {url: 'https://browserbench.org/Speedometer3.1/?startAutomatically=true'});
    const {sessionId: s} = await b.send('Target.attachToTarget', {targetId, flatten: true});
    const t0 = Date.now(); let v;
    while (Date.now() - t0 < 300000) { await sleep(2000);
      v = (await b.send('Runtime.evaluate', {returnByValue: true, expression: `({score:document.querySelector('#result-number')?.textContent,ci:document.querySelector('#confidence-number')?.textContent,hash:location.hash,title:document.title})`}, s)).result.value;
      if (v?.score) break; }
    out.result = v; console.log(JSON.stringify(v), `${((Date.now() - t0) / 1000).toFixed(0)}s`);
  } finally { await b.close(); }
}
writeFileSync(new URL(`./results/${build}-${mode}-${Date.now()}.json`, import.meta.url), JSON.stringify(out, null, 1));
