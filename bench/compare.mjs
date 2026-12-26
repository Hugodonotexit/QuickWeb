// Compares the speed of installed browsers. They take turns, one at a time, in a different order each round, with new profiles and default settings.
// Usage: node compare.mjs <startup|load|download|speedometer|jetstream> <rounds> name=path...     Example: QuickWeb=Baseline "Chrome=C:\Program Files\Google\Chrome\Application\chrome.exe"
// startup opens windows, which may be covered by others; the other tests run without one. Flags for one of them go after its path, each after an @. AFFINITY=hex keeps every browser on the same processor cores.
import {exe} from './browser.mjs';
import {spawn, execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const [mode, rounds, ...list] = process.argv.slice(2);
const browsers = list.map(a => { const i = a.indexOf('='); return {name: a.slice(0, i), path: exe(a.slice(i + 1).split('@')[0]), flags: a.split('@').slice(1), dir: mkdtempSync(join(tmpdir(), 'qwcmp-'))}; });
const SITES = ['https://en.wikipedia.org/wiki/Web_browser', 'https://www.theguardian.com/international', 'https://www.bbc.com/news', 'https://edition.cnn.com/',
  'https://github.com/chromium/chromium', 'https://developer.mozilla.org/en-US/docs/Web/CSS', 'https://www.theverge.com/', 'https://www.independent.co.uk/'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'; // sites treat all alike, and none as headless

async function launch(b, {headless = true, url = 'about:blank'} = {}) {
  const pf = join(b.dir, 'DevToolsActivePort'); rmSync(pf, {force: true});
  const args = [...(headless ? ['--headless=new', UA] : ['--window-position=60,60', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows']), '--window-size=1366,900', `--user-data-dir=${b.dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-component-update', ...b.flags, url];
  const started = performance.now(), proc = spawn(b.path, args, {stdio: 'ignore'}); let lines;
  if (process.env.AFFINITY) execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${proc.pid}).ProcessorAffinity=[IntPtr]${parseInt(process.env.AFFINITY, 16)}`]);
  for (let i = 0; i < 300 && lines?.length !== 2; i++) { await sleep(50); if (existsSync(pf)) lines = readFileSync(pf, 'utf8').trim().split('\n'); }
  if (lines?.length !== 2) { proc.kill(); throw new Error('did not start'); }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('no connection')); });
  let id = 0; const pend = new Map(), subs = new Set();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } else for (const s of subs) s(m); };
  ws.onclose = () => { for (const p of pend.values()) p.j(new Error('the browser closed')); pend.clear(); };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { pend.set(++id, {r, j}); ws.send(JSON.stringify({id, method, params, sessionId})); });
  const tab = async url => { const {targetId} = await send('Target.createTarget', {url}); return {targetId, s: (await send('Target.attachToTarget', {targetId, flatten: true})).sessionId}; };
  const close = async () => { const gone = new Promise(r => proc.exitCode !== null ? r() : proc.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, sleep(8000)]); if (proc.exitCode === null) try { execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {stdio: 'ignore'}); } catch {} await sleep(800); };
  return {send, tab, subs, close, started};
}
async function suite(b, url, ready, score, limit) { // a benchmark page that shows a score
  const {s} = await b.tab(url), end = Date.now() + limit * 1000; let v;
  const ev = async expression => (await b.send('Runtime.evaluate', {returnByValue: true, expression}, s)).result.value;
  while (Date.now() < end) { await sleep(2000); if (ready) await ev(ready).catch(() => {}); v = parseFloat(await ev(score).catch(() => '')); if (v > 0) return v; }
  throw new Error('no score in time');
}
const RUN = {
  async startup(br) { // from starting the program until a page has been drawn
    let painted; const seen = new Promise(r => painted = r);
    const srv = createServer((q, r) => { if (q.url === '/drawn') painted(performance.now()); r.setHeader('content-type', 'text/html'); r.end(q.url === '/' ? '<title>start</title><h1>Hello</h1><script>requestAnimationFrame(()=>requestAnimationFrame(()=>fetch("/drawn")))</script>' : ''); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const b = await launch(br, {headless: false, url: `http://127.0.0.1:${srv.address().port}/`});
    try { const t = await Promise.race([seen, sleep(15000)]); if (!t) throw new Error('nothing drawn'); await sleep(1500); return {ms: Math.round(t - b.started)}; } finally { await b.close(); srv.close(); srv.closeAllConnections(); }
  },
  async load(br) { // each site once with an empty cache
    const b = await launch(br), out = {};
    try { await sleep(2000); for (const url of SITES) {
      const {targetId, s} = await b.tab('about:blank'); let requests = 0, blocked = 0, loaded; const done = new Promise(r => loaded = r);
      const sub = m => { if (m.sessionId !== s) return; if (m.method === 'Network.requestWillBeSent') requests++; if (m.method === 'Network.loadingFailed' && m.params.blockedReason) blocked++; if (m.method === 'Page.loadEventFired') loaded(true); }; b.subs.add(sub);
      await b.send('Network.enable', {}, s); await b.send('Network.clearBrowserCache', {}, s); await b.send('Network.clearBrowserCookies', {}, s); await b.send('Page.enable', {}, s);
      const t0 = performance.now(); await b.send('Page.navigate', {url}, s); const ok = await Promise.race([done, sleep(20000)]), ms = Math.round(performance.now() - t0);
      await sleep(1000); const v = (await b.send('Runtime.evaluate', {returnByValue: true, expression: `({title:document.title.slice(0,40),fcp:Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime??0)})`}, s)).result.value;
      out[new URL(url).host] = {ms, ok: !!ok, requests, blocked, ...v}; b.subs.delete(sub); await b.send('Target.closeTarget', {targetId});
    } return out; } finally { await b.close(); }
  },
  async download(br) { // 48 MB from a server that allows 4 MB/s per connection
    const SIZE = 48e6, chunk = Buffer.alloc(200e3); let conns = 0;
    const srv = createServer((q, r) => { if (!q.url.startsWith('/file')) return r.end(); conns++; const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''), from = m ? +m[1] : 0, to = m?.[2] ? +m[2] : SIZE - 1; let left = to - from + 1;
      r.writeHead(m ? 206 : 200, {'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="a.bin"', 'accept-ranges': 'bytes', etag: '"1"', 'content-length': left, ...(m && {'content-range': `bytes ${from}-${to}/${SIZE}`})});
      const t0 = performance.now(); let sent = 0; const timer = setInterval(() => { const due = Math.min(left, (performance.now() - t0) * 4000); while (sent < due) { const n = Math.min(chunk.length, left - sent); r.write(chunk.subarray(0, n)); sent += n; } if (sent >= left) { clearInterval(timer); r.end(); } }, 10); r.on('close', () => clearInterval(timer)); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r)); const b = await launch(br), dir = join(b.dir ?? br.dir, 'dl'); mkdirSync(dir, {recursive: true});
    try { await sleep(1500); const done = new Promise((r, j) => b.subs.add(m => { if (m.method === 'Browser.downloadProgress') { if (m.params.state === 'completed') r(m.params.receivedBytes); if (m.params.state === 'canceled') j(new Error('canceled')); } }));
      await b.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: dir, eventsEnabled: true}); const {s} = await b.tab('about:blank'), t0 = performance.now();
      b.send('Page.navigate', {url: `http://127.0.0.1:${srv.address().port}/file`}, s).catch(() => {}); const n = await Promise.race([done, sleep(60000)]); if (n !== SIZE) throw new Error(`got ${n} bytes`);
      return {ms: Math.round(performance.now() - t0), connections: conns}; } finally { await b.close(); srv.close(); srv.closeAllConnections(); }
  },
  async speedometer(br) { const b = await launch(br); try { return {score: await suite(b, 'https://browserbench.org/Speedometer3.1/?startAutomatically=true', null, `document.querySelector('#result-number')?.textContent`, 200)}; } finally { await b.close(); } },
  async jetstream(br) { const b = await launch(br); try { return {score: await suite(b, 'https://browserbench.org/JetStream3.0/?startAutomatically=true', null, `document.querySelector('#result-summary .score')?.textContent`, 500)}; } finally { await b.close(); } },
};
const res = Object.fromEntries(browsers.map(b => [b.name, []]));
for (const b of browsers) { const w = await launch(b, {headless: mode !== 'startup'}); b.version = (await w.send('Browser.getVersion')).product; await sleep(mode === 'load' ? 12000 : 5000); await w.close(); } // creates the profile
for (let r = 0; r < +rounds; r++) for (let i = 0; i < browsers.length; i++) { const b = browsers[(i + r) % browsers.length];
  try { const v = await RUN[mode](b); res[b.name].push(v); console.log(r + 1, b.name, JSON.stringify(mode === 'load' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/^www\.|\.\w+$/g, ''), `${x.ms}${x.ok ? '' : '!'}/${x.fcp}/${x.requests}-${x.blocked}`])) : v)); } catch (e) { console.log(r + 1, b.name, 'FAILED', e.message); } }
writeFileSync(new URL(`./results/compare-${mode}-${Date.now()}.json`, import.meta.url), JSON.stringify({mode, affinity: process.env.AFFINITY, versions: Object.fromEntries(browsers.map(b => [b.name, b.version])), res}, null, 1));
console.log(Object.fromEntries(browsers.map(b => [b.name, b.version])));
const med = a => { const s = a.toSorted((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
if (mode === 'load') for (const u of SITES) { const h = new URL(u).host; console.log(h.padEnd(24), browsers.map(b => { const v = res[b.name].map(x => x[h]); return `${b.name} ${med(v.map(x => x.ms))} ms (${Math.min(...v.map(x => x.ms))}-${Math.max(...v.map(x => x.ms))}) fcp ${med(v.map(x => x.fcp))} requests ${med(v.map(x => x.requests))}, blocked ${med(v.map(x => x.blocked))}`; }).join('  |  ')); }
else for (const b of browsers) { const v = res[b.name].map(x => x.ms ?? x.score); console.log(b.name.padEnd(10), `median ${med(v)}  range ${Math.min(...v)}-${Math.max(...v)}  n ${v.length}`); }
for (const b of browsers) try { rmSync(b.dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
process.exit(0);
