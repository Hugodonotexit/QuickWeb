// Tests that the tabs of a minimized window become inactive, except the current one and those playing something. Usage: node minimize_test.mjs [outdir]
// Opens two small windows for about 45 seconds. The music is too quiet to hear.
// Run it alone, with nothing on top of its windows: Chromium counts a tab as visible until it has really been on the screen, so tabs opened
// in a covered window stay active.
import {browser, sleep} from './cdp.mjs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
const build = process.argv[2] ?? 'Baseline';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
const wav = (() => { const n = 44100, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(60 * Math.sin(i * 440 * 2 * Math.PI / 44100)), 44 + i * 2); return b; })();
const srv = createServer((q, r) => { if (q.url === '/a.wav') { r.setHeader('content-type', 'audio/wav'); r.end(wav); return; } r.setHeader('content-type', 'text/html'); r.end(`<title>${q.url}</title><h1>${q.url}</h1>${q.url === '/music' ? '<audio src=/a.wav autoplay loop></audio>' : ''}`); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
try {
  await browser(build, {flags: ['--window-size=900,600', '--window-position=60,60', '--autoplay-policy=no-user-gesture-required'], state: {performance_tuning: {active_tab_limit: 0}}}, async ({ev, send}) => {
    const open = async (u, win) => { await ev(`await chrome.tabs.create({url:'${base}${u}',active:true${win ? `,windowId:${win}` : ''}})`); await sleep(700); };
    const first = await ev(`return (await chrome.windows.getLastFocused()).id`);
    for (const u of ['/a', '/b', '/kept', '/music', '/current']) await open(u, first);
    await ev(`const t=(await chrome.tabs.query({})).find(t=>t.title==='/kept');await chrome.tabs.update(t.id,{autoDiscardable:false})`);
    const second = await ev(`return (await chrome.windows.create({url:'${base}/other1',width:700,height:500})).id`); await sleep(700); await open('/other2', second);
    const off = async () => Object.fromEntries((await ev(`return (await chrome.tabs.query({})).map(t=>[t.title,t.discarded])`)));
    const gpu = async () => { const p = (await send('SystemInfo.getProcessInfo')).processInfo.find(p => p.type === 'GPU'); return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${p.id}).PrivateMemorySize64`], {encoding: 'utf8'})) / 2 ** 20; };
    const use = async times => { for (let i = 0; i < times; i++) { await sleep(4850); await ev(`const t=(await chrome.tabs.query({windowId:${second},active:false}))[0];await chrome.tabs.update(t.id,{active:true})`); } };
    check('music is playing', await ev(`return (await chrome.tabs.query({audible:true})).length`) === 1);
    await ev(`await chrome.windows.update(${first},{state:'minimized'})`); await use(4);
    let t = await off(); check('nothing happens in the first 20 seconds', !Object.values(t).some(Boolean), JSON.stringify(t));
    await use(3); t = await off(); // Using another window must not put it off.
    check('unused tabs became inactive', t['/a'] && t['/b'], JSON.stringify(t));
    check('the current tab stayed active', t['/current'] === false); check('the music kept playing', t['/music'] === false && await ev(`return (await chrome.tabs.query({audible:true})).length`) === 1);
    check('the tab kept always active stayed active', t['/kept'] === false); check('the window that is still open is untouched', t['/other1'] === false && t['/other2'] === false);
    const before = await gpu(); await ev(`await chrome.windows.update(${second},{state:'minimized'})`); await sleep(12500);
    const after = await gpu(); console.log(`      graphics process: ${before.toFixed(0)} MB, with everything minimized ${after.toFixed(0)} MB`);
    await ev(`await chrome.windows.update(${first},{state:'normal'})`); await sleep(1500); t = await off(); check('the window comes back', t['/current'] === false && (await gpu()) > 0);
  });
} catch (e) { check('no errors', false, e.message); }
srv.close(); srv.closeAllConnections(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
