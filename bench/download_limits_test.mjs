// Checks the settings for the number of connections of one file and of all downloads together.
// Usage: node download_limits_test.mjs [outdir]
// Test servers on this PC send 0.3 MB/s per connection and count the connections that are open. CASES="total,resume" runs only those cases.
import {browser, sleep} from './cdp.mjs';
import {createHash} from 'node:crypto';
import http from 'node:http';
import {createReadStream, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const build = process.argv[2] ?? 'Baseline';
const SIZE = 64e6, RATE = 0.3e6;
const data = Buffer.alloc(SIZE); for (let i = 0, x = 1; i < SIZE; i += 4) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; data.writeUInt32LE(x, i); }
const dataHash = createHash('sha256').update(data).digest('hex');
const PER_FILE = 'quickweb_downloads.connections_per_file', TOTAL = 'quickweb_downloads.connections_total';
let failed = 0; const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}${detail === '' ? '' : `  (${detail})`}`); };

async function server() {
  const st = {open: new Set(), fast: false, rate: RATE};
  const s = http.createServer(async (q, r) => {
    const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''), from = m ? +m[1] : 0, to = m?.[2] ? +m[2] : SIZE - 1;
    r.writeHead(m ? 206 : 200, {'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${q.url.slice(1)}.bin"`, 'content-length': to - from + 1, 'accept-ranges': 'bytes', etag: '"v1"',
      'last-modified': 'Tue, 01 Dec 2026 00:00:00 GMT', ...(m ? {'content-range': `bytes ${from}-${to}/${SIZE}`} : {})});
    let gone = false, wake; st.open.add(r); r.on('close', () => { gone = true; st.open.delete(r); wake?.(); }); r.on('error', () => {}); r.on('drain', () => wake?.());
    let next = performance.now();
    for (let p = from; p <= to && !gone;) { const n = Math.min(32768, to - p + 1); next += st.fast ? 0 : n / st.rate * 1000; const wait = next - performance.now(); if (wait > 5) await sleep(wait); if (gone) break;
      if (!r.write(data.subarray(p, p + n)) && !gone) await new Promise(d => wake = d); p += n; }
    if (!gone) r.end();
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r)); st.url = n => `http://localhost:${s.address().port}/${n}${s.address().port}`; st.close = () => { s.closeAllConnections(); s.close(); }; return st;
}
// The most and fewest connections in a period. A finished request may overlap with its successor for a moment, so a number only counts if it holds for 0.2 s.
async function watch(ms, servers) {
  const seen = []; for (const end = performance.now() + ms; performance.now() < end;) { seen.push(servers.map(s => s.open.size)); await sleep(50); }
  const held = f => { const v = seen.map(f); let max = 0; for (let i = 3; i < v.length; i++) max = Math.max(max, Math.min(v[i], v[i - 1], v[i - 2], v[i - 3])); return max; };
  return {total: held(v => v.reduce((a, b) => a + b, 0)), each: servers.map((_, i) => held(v => v[i])), least: servers.map((_, i) => Math.min(...seen.map(v => v[i]))), last: seen.at(-1)};
}
async function run(name, prefs, count, fn) {
  if (process.env.CASES && !process.env.CASES.split(',').includes(name)) return;
  const servers = []; for (let i = 0; i < count; i++) servers.push(await server());
  const dl = mkdtempSync(join(tmpdir(), 'qwlim-')); const nested = {}; for (const [k, v] of Object.entries(prefs)) (nested.quickweb_downloads ??= {})[k.split('.')[1]] = v;
  try { await browser(build, {flags: ['--headless=new'], state: nested}, async b => {
    await b.send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: dl});
    const start = url => b.ev(`return chrome.downloads.download({url: ${JSON.stringify(url)}})`), item = id => b.ev(`return (await chrome.downloads.search({id: ${id}}))[0]`);
    const finish = async ids => { servers.forEach(s => s.fast = true); let ok = true, why = '';
      for (const id of ids) { let d; for (let i = 0; i < 300; i++) { d = await item(id); if (d.state !== 'in_progress') break; await sleep(100); }
        const h = createHash('sha256'); if (d.state === 'complete') for await (const c of createReadStream(d.filename)) h.update(c); if (h.digest('hex') !== dataHash) { ok = false; why += ` ${d.state} ${d.error ?? ''}`; } }
      check(`${name}: ${ids.length > 1 ? 'files are' : 'file is'} intact`, ok, why); };
    await fn({b, servers, start, item, finish});
  }); } catch (e) { check(name, false, e.message); }
  servers.forEach(s => s.close()); rmSync(dl, {recursive: true, force: true, maxRetries: 5, retryDelay: 300});
}
// Picks a number in the menu on the settings page, as a person would.
async function settings(b) {
  const page = await b.page('chrome://settings/downloads'); const find = id => `(function w(r){const x=r.querySelector('#${id}');if(x)return x;for(const e of r.querySelectorAll('*'))if(e.shadowRoot){const y=w(e.shadowRoot);if(y)return y}})(document)`;
  for (let i = 0; i < 50 && !await page(`return !!${find('connectionsInTotal')}?.pref`); i++) await sleep(100);
  const select = id => `${find(id)}.shadowRoot.querySelector('select')`;
  return {get: id => page(`const s=${select(id)}; return [Number(s.value), [...s.options].filter(o=>!o.disabled).map(o=>Number(o.value))]`), label: id => page(`return ${find(id)}.label+' / '+${find(id)}.subLabel`),
    set: (id, v) => page(`const s=${select(id)}; s.value='${v}'; s.dispatchEvent(new Event('change', {bubbles: true}))`)};
}

const cases = [
  ['default', {}, 1, async ({b, servers, start, finish}) => { const p = await settings(b);
    const [f, fo] = await p.get('connectionsPerFile'), [t, to] = await p.get('connectionsInTotal'); check('default: menus show 6 and 32', f === 6 && t === 32, `${f} of ${fo}; ${t} of ${to}`);
    console.log(`       ${await p.label('connectionsPerFile')}\n       ${await p.label('connectionsInTotal')}`);
    const id = await start(servers[0].url('a')); await sleep(2000); const w = await watch(2000, servers); check('default: 6 connections', w.total === 6, w.total); await finish([id]); }],
  ['one', {[PER_FILE]: 1}, 1, async ({servers, start, finish}) => { const id = await start(servers[0].url('a')); await sleep(2000); const w = await watch(2000, servers); check('one: 1 connection', w.total === 1, w.total); await finish([id]); }],
  ['many', {[PER_FILE]: 32}, 1, async ({servers, start, finish}) => { const id = await start(servers[0].url('a')); await sleep(2000); const w = await watch(1000, servers); check('many: 32 connections', w.total === 32, w.total); await finish([id]); }],
  ['total', {[PER_FILE]: 6, [TOTAL]: 8}, 3, async ({servers, start, finish}) => { const ids = []; servers[0].rate = 1.5e6; for (const s of servers) { ids.push(await start(s.url('a'))); await sleep(700); }
    await sleep(1000); const w = await watch(2000, servers); check('total: 2 files share 8 connections and the third gets its own one', `${w.last}` === '6,2,1', `${w.last}`); check('total: every file has one', w.least.every(n => n >= 1), w.least);
    for (let i = 0; i < 150 && servers[0].open.size; i++) await sleep(100); await sleep(1000); const later = await watch(1000, servers); check('total: the others get the connections of a finished file', `${later.last}` === '0,4,4', `${later.last}`); await finish(ids); }],
  ['all busy', {[PER_FILE]: 4, [TOTAL]: 4}, 6, async ({servers, start, finish}) => { const ids = []; for (const s of servers) ids.push(await start(s.url('a'))); await sleep(2500); const w = await watch(1500, servers);
    check('all busy: 6 files run with a limit of 4', w.least.every(n => n >= 1) && w.total <= 9, `${w.last}`); await finish(ids); }],
  ['same server', {[PER_FILE]: 6}, 1, async ({servers, start, finish}) => { const ids = [await start(servers[0].url('a')), await start(servers[0].url('b'))]; await sleep(2500); const w = await watch(2000, servers); check('same server: 2 files share the limit', w.total >= 6 && w.total <= 7, w.total); await finish(ids); }],
  ['change', {[PER_FILE]: 2}, 1, async ({b, servers, start, finish}) => { const p = await settings(b), id = await start(servers[0].url('a')); await sleep(2000); const w = await watch(1000, servers); check('change: starts with 2', w.total === 2, w.total);
    await p.set('connectionsPerFile', 12); await sleep(1500); const more = await watch(1000, servers); check('change: 12 soon after choosing 12', more.last[0] === 12, more.last);
    await p.set('connectionsInTotal', 4); await p.set('connectionsPerFile', 3); await sleep(500); check('change: menus keep the choice', (await p.get('connectionsPerFile'))[0] === 3 && (await p.get('connectionsInTotal'))[0] === 4);
    const less = await watch(1500, servers); check('change: running requests go on', less.last[0] >= 3, less.last); await finish([id]); }],
  ['pause', {[PER_FILE]: 6, [TOTAL]: 6}, 2, async ({b, servers, start, finish}) => { const a = await start(servers[0].url('a')); await sleep(2000); const c = await start(servers[1].url('a')); await sleep(1500); const before = await watch(500, servers);
    await b.ev(`await chrome.downloads.pause(${a})`); await sleep(1000); const w = await watch(1000, servers); check('pause: the other file gets the connections', before.last[1] === 1 && w.last[1] === 6, `${before.last} then ${w.last}`); await b.ev(`await chrome.downloads.resume(${a})`); await finish([a, c]); }],
  ['resume', {[PER_FILE]: 12}, 1, async ({b, servers, start, item, finish}) => { const p = await settings(b), id = await start(servers[0].url('a')); await sleep(3000); await p.set('connectionsPerFile', 1); for (const r of servers[0].open) r.destroy();
    let d; for (let i = 0; i < 50; i++) { d = await item(id); if (d.state === 'interrupted') break; await sleep(100); } if (d.state === 'interrupted') await b.ev(`await chrome.downloads.resume(${id})`);
    await sleep(1500); d = await item(id); check('resume: goes on after a cut with a lower limit', d.state === 'in_progress' && d.bytesReceived > 5e6, `${d.state} at ${(d.bytesReceived / 1e6).toFixed(1)} MB, ${servers[0].open.size} connections`); await finish([id]); }],
];
// Two at a time: more would slow each other down.
const queue = [...cases]; await Promise.all([0, 1].map(async () => { for (let c; c = queue.shift();) await run(...c); }));
console.log(failed ? `${failed} FAILED` : 'All passed.'); process.exit(failed ? 1 : 0);
