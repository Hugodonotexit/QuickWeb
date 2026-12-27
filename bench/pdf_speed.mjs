// Compares how fast builds open and draw PDF files. No window; the builds take turns, one at a time, each in a new browser.
// Usage: node pdf_speed.mjs <rounds> <folder with PDF files> Name=outdir[@--flag]...
// open: from asking for the file until the viewer has it. thumbs: drawing small pictures of up to 60 pages. scroll: going through up to 30 pages at 150%.
// cpu: processor time of all processes of the browser for all of that. memory: what the process that draws the file holds at the end.
import {browser, sleep} from './cdp.mjs';
import {createServer} from 'node:http';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const [rounds, dir, ...list] = process.argv.slice(2), files = readdirSync(dir).filter(f => f.endsWith('.pdf')), data = Object.fromEntries(files.map(f => ['/' + f, readFileSync(join(dir, f))]));
const srv = createServer((q, r) => { const d = data[q.url]; if (!d) { r.statusCode = 404; return r.end(); } r.setHeader('content-type', 'application/pdf'); r.setHeader('content-length', d.length); r.end(d); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}/`;
const B = list.map(a => { const i = a.indexOf('='), [path, ...flags] = a.slice(i + 1).split('@'); return {name: a.slice(0, i), path, flags, runs: {}}; });
const once = (b, f) => browser(b.path, {flags: ['--headless=new', '--window-size=1366,900', ...b.flags]}, async ({send}) => {
  await sleep(1500);
  const cpu = async () => (await send('SystemInfo.getProcessInfo')).processInfo.reduce((a, p) => a + p.cpuTime, 0) * 1000, c0 = await cpu();
  const t0 = performance.now(); await send('Target.createTarget', {url: base + f}); let s, open;
  const ev = async e => { const r = await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true}, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  while (!s) { const t = (await send('Target.getTargets', {filter: [{}]})).targetInfos.find(t => t.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index')); if (t) s = (await send('Target.attachToTarget', {targetId: t.targetId, flatten: true})).sessionId; else await sleep(5); if (performance.now() - t0 > 20000) throw new Error('no viewer'); }
  while (!open) { if (await ev(`document.querySelector('pdf-viewer')?.loadState_ === 'success'`).catch(() => false)) open = performance.now() - t0; else await sleep(5); if (performance.now() - t0 > 30000) throw new Error('not loaded: ' + await ev(`document.querySelector('pdf-viewer')?.loadState_`)); }
  await sleep(300);
  const v = await ev(`(async () => { const {PluginController} = await import('./pdf_viewer_wrapper.js'), v = document.querySelector('pdf-viewer'), c = PluginController.getInstance(), n = v.docLength_, frame = () => new Promise(r => requestAnimationFrame(r));
    const pages = k => Array.from({length: Math.min(n, k)}, (_, i) => Math.floor(i * n / Math.min(n, k)));
    let t = performance.now(); for (const p of pages(60)) await c.requestThumbnail(p); const thumbs = performance.now() - t;
    v.viewport.setZoom(1.5); t = performance.now(); for (const p of pages(30)) { v.viewport.goToPage(p); await frame(); await c.getSelectedText(); await frame(); } return {n, thumbs, scroll: performance.now() - t}; })()`);
  await sleep(500); const used = await cpu() - c0, pids = (await send('SystemInfo.getProcessInfo')).processInfo.filter(p => p.type === 'renderer').map(p => p.id);
  const mem = Math.max(...execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | % { $_.PrivateMemorySize64 }`], {encoding: 'utf8'}).trim().split(/\s+/).map(Number)) / 1048576;
  (b.runs[f] ??= []).push({open, thumbs: v.thumbs, scroll: v.scroll, cpu: used, memory: mem, pages: v.n});
});
for (let r = 0; r < +rounds; r++) for (const f of files) for (let i = 0; i < B.length; i++) { const b = B[(i + r) % B.length]; await once(b, f).catch(e => console.log('FAILED', b.name, f, e.message)); }
const med = a => a.toSorted((x, y) => x - y)[a.length >> 1];
for (const f of files) { console.log(`\n${f}, ${B[0].runs[f]?.[0]?.pages} pages`.padEnd(30), B.map(b => b.name.padStart(18)).join('')); for (const k of ['open', 'thumbs', 'scroll', 'cpu', 'memory']) { const m = B.map(b => med((b.runs[f] ?? []).map(x => x[k])));
  console.log(k.padEnd(29), m.map((x, i) => `${x?.toFixed(0)}${i ? ` (${((x / m[0] - 1) * 100).toFixed(0).padStart(3)}%)` : '       '}`.padStart(18)).join('')); } }
srv.close(); srv.closeAllConnections(); process.exit();
