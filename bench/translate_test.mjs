// Tests "Translate to ..." in the menu of a page. Usage: node translate_test.mjs [outdir]
// Opens a small window. The pages are loaded without HTTPS, because the server here has none. example.com and Google's addresses lead to a server on this computer, so nothing is sent outside.
import {exe} from './browser.mjs';
import {execFile, spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep = ms => new Promise(r => setTimeout(r, ms)), dir = mkdtempSync(join(tmpdir(), 'qwtrn-')), pf = join(dir, 'DevToolsActivePort');
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<!doctype html><html lang="de"><title>Seite</title><body style="font:20px sans-serif"><p id="p">Guten Tag & schöne Grüße</p><div style="height:300px"></div>'); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
let failed = 0, lines; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const proc = spawn(exe(process.argv[2] ?? 'Baseline'), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-component-update', '--lang=en-US', '--force-renderer-accessibility', '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstBalancedModeAutoEnable',
  '--window-size=900,650', '--window-position=40,40', `--host-resolver-rules=MAP * 127.0.0.1:${port}`, 'about:blank'], {stdio: 'ignore'});
const menu = click => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'menu.ps1', '-BrowserPid', proc.pid, ...(click ? ['-Click', click] : [])], (e, out) => r(out.trim().split(/\r?\n/))));
try {
  for (let i = 0; i < 200 && lines?.length !== 2; i++) { await sleep(50); if (existsSync(pf)) lines = readFileSync(pf, 'utf8').trim().split('\n'); }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); } };
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { pend.set(++id, {r, j}); ws.send(JSON.stringify({id, method, params, sessionId})); });
  // Opens a page, right-clicks it, and picks the item that starts with `item`. Returns the menu and the address of the tab that opens.
  const pick = async (url, x, y, item, before) => {
    const {targetId} = await send('Target.createTarget', {url}), {sessionId: s} = await send('Target.attachToTarget', {targetId, flatten: true}); await sleep(1500);
    if (before) await send('Runtime.evaluate', {expression: before}, s);
    const old = new Set((await send('Target.getTargets')).targetInfos.map(t => t.targetId)), at = {x, y, button: 'right', clickCount: 1};
    send('Input.dispatchMouseEvent', {type: 'mousePressed', ...at}, s).catch(() => {}); send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...at}, s).catch(() => {}); await sleep(700);
    const m = await menu(), found = m.find(l => l.startsWith(`ITEM ${item}`)); let to;
    if (found) { const r = await menu(found.slice(5).split('|')[0]); if (!r.at(-1).startsWith('CLICKED')) console.log(r.at(-1));
      for (let i = 0; i < 30 && !to; i++) { await sleep(200); to = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && !old.has(t.targetId))?.url; } }
    else await send('Target.closeTarget', {targetId}).catch(() => {});
    return {m, found, to: to && /^https?:/.test(to) ? new URL(to) : undefined, raw: to};
  };
  const page = await pick('http://example.com/a?b=1&c=2#part', 300, 300, 'Translate to ');
  check('a page has the item', page.found === 'ITEM Translate to English|True', page.found ?? page.m.join(', '));
  check('it opens the page on Google Translate', page.to?.host === 'translate.google.com' && page.to.pathname === '/translate' && page.to.searchParams.get('u') === 'http://example.com/a?b=1&c=2' && page.to.searchParams.get('tl') === 'en', page.raw);
  const text = await pick('http://example.com/', 60, 32, 'Translate selection', 'getSelection().selectAllChildren(p)');
  check('selected text has its own item', !!text.found, text.found ?? text.m.join(', '));
  check('it opens the text on Google Translate', text.to?.host === 'translate.google.com' && text.to.searchParams.get('text')?.trim() === 'Guten Tag & schöne Grüße' && !text.to.searchParams.has('u'), text.raw);
  const local = await pick('http://192.168.7.7/', 300, 300, 'Translate to ');
  check('pages of the local network don\'t have it', local.m.length > 4 && !local.found, local.found ?? `${local.m.length} items`);
  const gone = new Promise(r => proc.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, sleep(6000)]);
} finally { if (proc.exitCode === null) proc.kill(); srv.close(); srv.closeAllConnections(); await sleep(400); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
