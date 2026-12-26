// Starts a browser with a throwaway profile and the test extension, and gives a test its controls.
import {exe} from './browser.mjs';
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function browser(build, {flags = [], state, dir = mkdtempSync(join(tmpdir(), 'qwcdp-')), keep = false}, fn) {
  if (state) writeFileSync(join(dir, 'Local State'), JSON.stringify(state));
  const pf = join(dir, 'DevToolsActivePort'); rmSync(pf, {force: true});
  const proc = spawn(exe(build), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--lang=en-US', '--disable-component-update', `--load-extension=${resolve(import.meta.dirname, 'ext')}`, ...flags, 'about:blank'], {stdio: 'ignore'});
  let ws;
  try {
    let lines; for (let i = 0; i < 200 && lines?.length !== 2; i++) { await sleep(100); if (existsSync(pf)) lines = readFileSync(pf, 'utf8').trim().split('\n'); }
    if (lines?.length !== 2) throw new Error('the browser did not start');
    ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('no connection to the browser')); });
    let id = 0; const pend = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data), p = pend.get(m.id); if (m.method === 'Inspector.targetCrashed' || m.method === 'Target.targetCrashed') { for (const q of pend.values()) q.j(new Error('a page or worker crashed')); pend.clear(); return; } if (p) { pend.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } };
    ws.onclose = () => { for (const p of pend.values()) p.j(new Error('the browser closed')); pend.clear(); };
    const send = (method, params = {}, sessionId) => new Promise((r, j) => { pend.set(++id, {r, j}); ws.send(JSON.stringify({id, method, params, sessionId})); });
    // Runs JavaScript in a page or worker. A tab that this is used on can't become inactive.
    const attach = async targetId => { const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
      return async js => { const r = await send('Runtime.evaluate', {expression: `(async()=>{${js}})()`, awaitPromise: true, returnByValue: true}, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; }; };
    let sw; for (let i = 0; i < 50 && !sw; i++) { sw = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/sw.js')); if (!sw) await sleep(200); }
    if (!sw) throw new Error('the test extension did not load');
    // The worker is listed before its script runs. An error in it that early crashes it, so ask for something that can't fail until it is ready.
    const {sessionId: early} = await send('Target.attachToTarget', {targetId: sw.targetId, flatten: true});
    let ready; for (let i = 0; i < 50 && !ready; i++) { ready = (await send('Runtime.evaluate', {expression: `typeof chrome === 'object' && !!chrome.tabs && typeof registration === 'object' && registration.active?.state === 'activated'`, returnByValue: true}, early)).result.value === true; if (!ready) await sleep(100); }
    if (!ready) throw new Error('the test extension did not start');
    return await fn({send, attach, ev: await attach(sw.targetId), page: async url => attach((await send('Target.createTarget', {url})).targetId), pid: proc.pid, dir});
  } finally {
    const gone = new Promise(r => proc.exitCode !== null ? r() : proc.once('exit', r));
    if (ws?.readyState === 1) ws.send(JSON.stringify({id: 1e9, method: 'Browser.close'})); else proc.kill();
    await Promise.race([gone, sleep(8000)]); await sleep(300);
    if (!keep) try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
  }
}
