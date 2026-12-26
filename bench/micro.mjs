// Times single kinds of page work (micro.html). Usage: node micro.mjs <rounds> Name=outdir[@--flag]...   CASES=a,b picks some. Lower is better; every browser takes its turn in each round.
import {exe} from './browser.mjs';
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
const [rounds, ...list] = process.argv.slice(2), sleep = ms => new Promise(r => setTimeout(r, ms)), page = pathToFileURL(fileURLToPath(new URL('./micro.html', import.meta.url))).href;
const B = list.map(a => { const i = a.indexOf('='), [p, ...flags] = a.slice(i + 1).split('@'); return {name: a.slice(0, i), path: exe(p), flags, runs: []}; });
async function once(b) {
  const dir = mkdtempSync(join(tmpdir(), 'qwmic-')), pf = join(dir, 'DevToolsActivePort'); let l;
  const p = spawn(b.path, ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', '--window-size=1366,900', ...b.flags, page], {stdio: 'ignore'});
  try { for (let i = 0; i < 200 && l?.length !== 2; i++) { await sleep(50); if (existsSync(pf)) l = readFileSync(pf, 'utf8').trim().split('\n'); }
    await sleep(2500); const t = (await (await fetch(`http://127.0.0.1:${l[0].trim()}/json`)).json()).find(t => t.type === 'page' && t.url === page), ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
    const v = await new Promise((r, j) => { ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id === 1) m.result?.exceptionDetails ? j(new Error(m.result.exceptionDetails.exception.description)) : r(m.result.result.value); }; ws.onclose = () => j(new Error('the browser closed')); ws.send(JSON.stringify({id: 1, method: 'Runtime.evaluate', params: {awaitPromise: true, returnByValue: true, expression: `run(3,${JSON.stringify((process.env.CASES ?? '').split(',').filter(Boolean))})`}})); });
    b.runs.push(v); ws.send(JSON.stringify({id: 2, method: 'Browser.close'})); await Promise.race([new Promise(r => p.once('exit', r)), sleep(5000)]); }
  finally { if (p.exitCode === null) p.kill(); await sleep(400); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} }
}
for (let r = 0; r < +rounds; r++) for (let i = 0; i < B.length; i++) await once(B[(i + r) % B.length]).catch(e => console.log('FAILED', B[(i + r) % B.length].name, e.message));
const med = a => a.toSorted((x, y) => x - y)[a.length >> 1];
console.log('case'.padEnd(14), B.map(b => b.name.padStart(22)).join(''));
for (const c of Object.keys(B[0].runs[0])) { const m = B.map(b => med(b.runs.map(r => r[c]))); console.log(c.padEnd(14), m.map((x, i) => `${x.toFixed(1)} ms${i ? ` (${((x / m[0] - 1) * 100).toFixed(0).padStart(3)}%)` : '       '}`.padStart(22)).join('')); }
