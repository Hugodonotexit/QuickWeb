// Tests protected video through PlayReady with Microsoft's public test film. Opens a small window for up to a minute.
// Usage: node drm_test.mjs [outdir, or path of another browser]
import {exe} from './browser.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync, readFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const FILM = process.env.FILM ?? 'https://test.playready.microsoft.com/media/profficialsite/tearsofsteel_4k.ism/manifest.mpd';
const KEYS = process.env.KEYS ?? 'https://test.playready.microsoft.com/service/rightsmanager.asmx?cfg=(persist:false,sl:3000)';
const PAGE = `<!doctype html><title>PlayReady test</title><video id="v" muted autoplay width="640"></video>
<script src="https://cdn.dashjs.org/v4.7.4/dash.all.min.js"></script><script>
const errors = [], v = document.getElementById('v');
const supports = async (system, robustness) => { try { await navigator.requestMediaKeySystemAccess(system, [{initDataTypes: ['cenc'],
  videoCapabilities: [{contentType: 'video/mp4; codecs="avc1.640028"', robustness}]}]); return true; } catch (e) { return false; } };
const support = (async () => ({'recommendation.3000': await supports('com.microsoft.playready.recommendation.3000', ''), 'recommendation, 3000': await supports('com.microsoft.playready.recommendation', '3000')}))();
const player = dashjs.MediaPlayer().create();
player.updateSettings({streaming: {protection: {keepProtectionMediaKeys: false}}});
player.on('error', e => errors.push(String(e.error?.message ?? e.error)));
player.initialize(v, null, true);
player.setProtectionData({'com.microsoft.playready': {serverURL: '${KEYS}', systemStringPriority: ['com.microsoft.playready.recommendation.3000']}});
player.attachSource('/film.mpd');
const status = async () => ({support: await support, time: v.currentTime, frames: v.getVideoPlaybackQuality().totalVideoFrames, size: v.videoWidth + 'x' + v.videoHeight, keys: v.mediaKeys !== null, mediaError: v.error?.message, errors});
</script>`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Hardware PlayReady needs a separate key for the sound. This film has one key for both, so it is played without sound.
const manifest = (await (await fetch(FILM)).text()).replace(/<AdaptationSet(?=[^>]*audio)[\s\S]*?<\/AdaptationSet>/g, '').replace(/<Period/, `<BaseURL>${new URL('.', FILM)}</BaseURL>$&`);
const server = createServer((q, r) => { const film = q.url === '/film.mpd'; r.setHeader('content-type', film ? 'application/dash+xml' : 'text/html'); r.end(film ? manifest : q.url === '/' ? PAGE : ''); }); await new Promise(r => server.listen(0, '127.0.0.1', r));
const dir = mkdtempSync(join(tmpdir(), 'qwdrm-')), build = process.argv[2] ?? 'Baseline';
const proc = spawn(exe(build), [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', '--window-size=760,560', '--window-position=40,40', `http://127.0.0.1:${server.address().port}/`], {stdio: 'ignore'});
let ok = false;
try {
  let port; for (let i = 0; i < 150 && !port; i++) { await sleep(100); const f = join(dir, 'DevToolsActivePort'); if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0]; }
  let page; for (let i = 0; i < 50 && !page; i++) { await sleep(200); page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page' && t.url.startsWith('http://127.0.0.1')); }
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const waiting = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); };
  const send = (method, params = {}) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({id, method, params})); });
  let s; for (let i = 0; i < 40; i++) { await sleep(1000); s = (await send('Runtime.evaluate', {expression: 'status()', awaitPromise: true, returnByValue: true})).result?.value; if (s?.time > 5 || s?.mediaError || (s?.errors.length && i > 10)) break; }
  console.log(JSON.stringify(s, null, 1));
  const supported = Object.values(s?.support ?? {}).some(Boolean); ok = supported && s.keys && s.time > 5;
  console.log(`${supported ? 'PASS' : 'FAIL'}  the browser offers PlayReady\n${ok ? 'PASS' : 'FAIL'}  the protected film plays`);
  send('Browser.close');
} finally { await Promise.race([new Promise(r => proc.once('exit', r)), sleep(5000)]); if (proc.exitCode === null) proc.kill(); await sleep(500); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} }
process.exit(ok ? 0 : 1);
