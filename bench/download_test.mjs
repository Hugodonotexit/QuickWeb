// Measures download speed and checks that files arrive intact.
// Usage: node download_test.mjs [outdir] [local|web]
//   local: test servers on this PC that limit each connection to 4 MB/s, so only extra connections help.
//   web:   real downloads, one at a time. Set URLS='{"name":"https://..."}'.
// The HTTP/3 cases need Python with aioquic: PYTHON=path\to\python.exe, or they are left out.
// FLAGS="..." adds browser flags, NAME labels the output, CASES="HTTP/2,pause" runs only those cases.
import {exe} from './browser.mjs';
import {spawn} from 'node:child_process';
import {createHash, X509Certificate} from 'node:crypto';
import http from 'node:http';
import http2 from 'node:http2';
import {createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
const build = process.argv[2] ?? 'Baseline', where = process.argv[3] ?? 'local';
const EXE = exe(build);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SIZE = 48e6, RATE = 4e6;
const data = Buffer.alloc(SIZE); for (let i = 0, x = 1; i < SIZE; i += 4) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; data.writeUInt32LE(x, i); }
const dataHash = createHash('sha256').update(data).digest('hex');
let failed = 0; const stats = {}; // per server: connections and range requests seen

function serve(kind, opts = {}) {
  const st = stats[kind] = {conns: new Set(), ranges: 0, requests: 0};
  const slow = new Set(), counted = new Set(); let active = 0;
  const handler = async (q, r) => {
    if (opts.altSvc) r.setHeader('alt-svc', `h3=":${s.address().port}"; ma=3600`); // the same port, but UDP
    if (!q.url.includes('file')) { r.statusCode = 404; r.end(); if (opts.altSvc) setTimeout(() => q.stream?.session?.close(), 200); return; }
    const sock = q.httpVersionMajor === 2 ? q.stream.session.socket : q.socket; const key = q.httpVersionMajor === 2 ? q.stream.session : sock;
    if (!st.conns.has(key)) { st.conns.add(key); if (opts.slowSecond && st.conns.size === 2) slow.add(key); }
    st.requests++;
    if (opts.maxRequests && active >= opts.maxRequests) { st.refused = (st.refused ?? 0) + 1; r.writeHead(503); return r.end(); }
    active++; r.on('close', () => active--);
    if (process.env.TRACE) console.log(`  ${kind} ${(performance.now() / 1000).toFixed(2)} range ${q.headers.range ?? '-'}`);
    const rate = slow.has(key) ? RATE / 10 : RATE;
    const m = opts.noRange ? null : /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''); const from = m ? +m[1] : 0, to = m && m[2] ? +m[2] : SIZE - 1;
    if (m) st.ranges++;
    const h = {'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="file.bin"', 'content-length': to - from + 1, etag: opts.changes && m ? '"v2"' : '"v1"', 'last-modified': 'Tue, 01 Dec 2026 00:00:00 GMT'};
    if (!opts.noRange) h['accept-ranges'] = 'bytes'; if (m) h['content-range'] = `bytes ${from}-${to}/${SIZE}`;
    r.writeHead(m ? 206 : 200, h);
    // Another version of the file, from a server that ignores If-Match.
    const body = opts.changes && m ? Buffer.alloc(SIZE, 7) : data;
    let gone = false, wake; r.on('close', () => { gone = true; wake?.(); }); r.on('error', () => gone = true); r.on('drain', () => wake?.());
    for (let p = from; p <= to && !gone;) { // token bucket shared by all requests on this connection
      const n = Math.min(65536, to - p + 1); key.next = Math.max(key.next ?? 0, performance.now() - 50); /* catches up after a late timer */ key.next += n / rate * 1000;
      const wait = key.next - performance.now(); if (wait > 5) await sleep(wait); if (gone) break;
      if (!r.write(body.subarray(p, p + n)) && !gone) await new Promise(d => wake = d); p += n; }
    if (!gone) r.end();
  };
  const s = opts.h2 ? http2.createSecureServer({...tls, allowHTTP1: true}, handler) : http.createServer(handler);
  st.server = s; s.on('error', () => {}); s.on('sessionError', () => {});
  return new Promise(r => s.listen(0, '127.0.0.1', () => r(`${opts.h2 ? 'https' : 'http'}://localhost:${s.address().port}/file.bin`)));
}
const work = mkdtempSync(join(tmpdir(), 'qwdl-')); let tls, targets, spki;
if (where === 'local') {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(work, 'k.pem'), '-out', join(work, 'c.pem'), '-days', '2', '-subj', '/CN=localhost'], {stdio: 'ignore', env: {...process.env, MSYS_NO_PATHCONV: '1'}});
  tls = {key: readFileSync(join(work, 'k.pem')), cert: readFileSync(join(work, 'c.pem'))};
  targets = {'HTTP/1.1': await serve('HTTP/1.1'), 'HTTP/2': await serve('HTTP/2', {h2: true}), 'no range support': await serve('no range support', {noRange: true}),
    'one slow link': await serve('one slow link', {slowSecond: true}), 'max 3 requests': await serve('max 3 requests', {maxRequests: 3}),
    'file changes': await serve('file changes', {changes: true}), 'pause': await serve('pause', {h2: true}), 'interrupt': await serve('interrupt', {h2: true})};
  const python = process.env.PYTHON ?? 'python';
  if (spawnSync(python, ['-c', 'import aioquic'], {stdio: 'ignore'}).status === 0) {
    writeFileSync(join(work, 'file'), data); spki = createHash('sha256').update(new X509Certificate(tls.cert).publicKey.export({type: 'spki', format: 'der'})).digest('base64');
    targets['HTTP/3'] = await serve('HTTP/3', {h2: true, altSvc: true}); // also reachable over HTTP/1.1 and HTTP/2, as most servers are
    targets['HTTP/3 only'] = await serve('HTTP/3 only', {h2: true}); // with nothing but HTTP/3
    for (const c of ['HTTP/3', 'HTTP/3 only']) { const port = Number(new URL(targets[c]).port), st = stats[c]; st.quic = '';
      if (c === 'HTTP/3 only') await new Promise(r => st.server.close(r));
      const p = spawn(python, [join(import.meta.dirname, 'h3_server.py'), join(work, 'c.pem'), join(work, 'k.pem'), join(work, 'file'), String(port), String(RATE)], {stdio: ['ignore', 'pipe', 'inherit']}); process.on('exit', () => p.kill());
      await new Promise((r, j) => { p.on('exit', j); p.stdout.on('data', d => { st.quic = String(d).trim().split('\n').at(-1); r(); }); }); }
  } else console.log('Without HTTP/3: Python with aioquic was not found.');
  if (process.env.CASES) targets = Object.fromEntries(process.env.CASES.split(',').filter(c => targets[c]).map(c => [c, targets[c]]));
} else targets = JSON.parse(process.env.URLS);

async function download(name, url) {
  const dir = mkdtempSync(join(work, 'p-')), dl = mkdtempSync(join(work, 'd-'));
  const proc = spawn(EXE, ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', `--load-extension=${resolve(import.meta.dirname, 'ext')}`,
    ...(where === 'local' ? ['--ignore-certificate-errors'] : []), ...(name.startsWith('HTTP/3') ? [`--ignore-certificate-errors-spki-list=${spki}`] : []), // Naming a host here also lets HTTP/3 accept the test certificate. Port 1 forces nothing.
    ...(name.startsWith('HTTP/3') ? [`--origin-to-force-quic-on=${name === 'HTTP/3 only' ? new URL(url).host : 'localhost:1'}`] : []), ...(process.env.FLAGS ? process.env.FLAGS.split(' ') : []), 'about:blank'], {stdio: 'ignore'});
  const pf = join(dir, 'DevToolsActivePort'); let l;
  for (let i = 0; i < 150; i++) { await sleep(100); if (existsSync(pf)) { l = readFileSync(pf, 'utf8').trim().split('\n'); if (l.length === 2) break; } }
  const ws = new WebSocket(`ws://127.0.0.1:${l[0].trim()}${l[1].trim()}`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0, finish; const pend = new Map(), done = new Promise(r => finish = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { pend.get(m.id)?.(m); pend.delete(m.id); }
    if (m.method === 'Browser.downloadProgress' && m.params.state !== 'inProgress' && !(m.params.state === 'canceled' && name === 'interrupt')) finish(m.params); };
  const send = (method, params = {}, sessionId) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({id, method, params, sessionId})); });
  await send('Browser.setDownloadBehavior', {behavior: 'allowAndName', downloadPath: dl, eventsEnabled: true}); await sleep(1000);
  if (name === 'HTTP/3') { await send('Target.createTarget', {url: new URL('/visit', url).href}); await sleep(1500); } // the first reply says that there is HTTP/3
  const t0 = performance.now(); await send('Target.createTarget', {url});
  let note = '';
  if (name === 'pause' || name === 'interrupt') {
    const sw = (await send('Target.getTargets')).result.targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/sw.js'));
    const {sessionId} = (await send('Target.attachToTarget', {targetId: sw.targetId, flatten: true})).result;
    const ev = async js => { const m = await send('Runtime.evaluate', {expression: `(async()=>{const [d]=await chrome.downloads.search({});${js}})()`, awaitPromise: true, returnByValue: true}, sessionId);
      if (m.result?.exceptionDetails) note += ' ' + m.result.exceptionDetails.exception?.description; return m.result?.result?.value; };
    await sleep(1200);
    if (name === 'pause') {
      await ev('await chrome.downloads.pause(d.id)'); await sleep(700); const a = await ev('return d.bytesReceived'); await sleep(1500); const b = await ev('return d.bytesReceived');
      note = ` paused at ${(a / 1e6).toFixed(1)} MB, later ${(b / 1e6).toFixed(1)} MB`; await ev('await chrome.downloads.resume(d.id)');
    } else {
      const before = await ev('return d.bytesReceived'); for (const k of stats[name].conns) k.destroy(); await sleep(1500);
      const state = await ev('return d.state+(d.canResume?" (can resume)":"")'); if (state?.startsWith('interrupted')) await ev('await chrome.downloads.resume(d.id)');
      // Browser.downloadProgress stops after an interruption, so ask the extension instead.
      (async () => { for (;;) { const d = await ev('return {state: d.state, error: d.error, file: d.filename}'); if (d?.state === 'complete') return finish({state: 'completed', file: d.file}); await sleep(100); } })();
      note = ` cut at ${(before / 1e6).toFixed(1)} MB, state 1.5 s later: ${state}`;
    }
  }
  const p = await Promise.race([done, sleep(+(process.env.LIMIT ?? 50) * 1000).then(() => ({state: 'TIMEOUT'}))]); const s = (performance.now() - t0) / 1000;
  let hash = '', size = 0; const f = p.file ?? (p.guid && join(dl, p.guid));
  if (p.state === 'completed') { size = statSync(f).size; const h = createHash('sha256'); for await (const c of createReadStream(f)) h.update(c); hash = h.digest('hex'); }
  const gone = new Promise(r => proc.once('exit', r)); send('Browser.close'); await Promise.race([gone, sleep(5000)]);
  const st = stats[name];
  if (st && hash !== dataHash) { failed++;
    if (size) { const got = readFileSync(f), bad = []; // Show which parts are wrong.
      for (let i = 0; i < Math.max(size, SIZE); i += 4096) if (!got.subarray(i, i + 4096).equals(data.subarray(i, i + 4096))) { const l = bad.at(-1); if (l?.[1] === i) l[1] = i + 4096; else bad.push([i, i + 4096, got.subarray(i, i + 4096).every(b => !b) ? 'zeros' : 'other data']); }
      if (process.env.TRACE) for (const [from] of bad) for (const at of [from + 4096, from + 262144]) console.log(`  bytes at ${at} belong at ${data.indexOf(got.subarray(at, at + 64))}`);
      note += ` size ${size}, wrong: ${bad.slice(0, 8).map(b => b.join('-')).join(', ')}`; } }
  console.log(`${(process.env.NAME ?? build).padEnd(14)} ${name.padEnd(17)} ${p.state.padEnd(10)} ${s.toFixed(1).padStart(5)} s  ${(size / 1e6 / s).toFixed(1).padStart(6)} MB/s  ` + (st ? `connections ${st.conns.size}, requests ${st.requests}  ${st.quic ? `(HTTP/3: ${st.quic})  ` : ''}${hash === dataHash ? 'file OK' : 'FILE DAMAGED'}${st.refused ? `, refused ${st.refused}` : ''}${note}` : `sha256 ${hash.slice(0, 12)}`));
}
if (where === 'local') await Promise.all(Object.entries(targets).map(([n, u]) => download(n, u)));
else for (const [n, u] of Object.entries(targets)) await download(n, u);
for (const st of Object.values(stats)) st.server.close();
await sleep(300); try { rmSync(work, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
process.exit(failed ? 1 : 0);
