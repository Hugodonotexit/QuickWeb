// Checks that video encoding, recording and call setup work, and how long the first use takes.
// Usage: node encode_test.mjs [outdir...]   With two builds, their answers must match.
import {exe} from './browser.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const builds = process.argv.length > 2 ? process.argv.slice(2) : ['Baseline'];
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>encode</title><canvas width=640 height=360></canvas>'); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const steps = {
  webcodecs: `const out={};for(const codec of ['avc1.42001f','hev1.1.6.L93.B0','vp09.00.10.08','av01.0.04M.08'])for(const hardwareAcceleration of ['prefer-hardware','prefer-software'])
    out[codec+' '+hardwareAcceleration]=(await VideoEncoder.isConfigSupported({codec,hardwareAcceleration,width:640,height:360,bitrate:1e6,framerate:30})).supported;return out;`,
  webrtc: `const pc=new RTCPeerConnection();pc.addTransceiver('video');const o=await pc.createOffer();pc.close();return [...o.sdp.matchAll(/a=rtpmap:\\d+ (.*)/g)].map(m=>m[1]).concat([...o.sdp.matchAll(/a=fmtp:\\d+ (.*profile.*)/g)].map(m=>m[1])).sort();`,
  // The first recording has to wait for the encoder lookup. Nothing may be missing from the recording because of that.
  recorder: `const c=document.querySelector('canvas'),x=c.getContext('2d');const rec=new MediaRecorder(c.captureStream(30),{mimeType:'video/webm;codecs=vp9'});const parts=[];rec.ondataavailable=e=>parts.push(e.data);
    rec.start(100);const t0=performance.now();for(let i=0;performance.now()-t0<2500;i++){x.fillStyle='hsl('+i*12+',90%,50%)';x.fillRect(0,0,640,360);await new Promise(r=>setTimeout(r,33));}rec.stop();await new Promise(r=>rec.onstop=r);
    const v=document.createElement('video');v.muted=true;v.src=URL.createObjectURL(new Blob(parts));await new Promise((r,j)=>{v.onloadeddata=r;v.onerror=()=>j(new Error('cannot play'))});v.currentTime=1e6;await new Promise(r=>v.onseeked=r);return v.duration>2.2`,
};
async function run(build, step) { // A new browser each time, so that every step is the first to need the encoders.
  const dir = mkdtempSync(join(tmpdir(), 'qwenc-'));
  const proc = spawn(exe(build), ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', 'about:blank'], {stdio: 'ignore'});
  const pf = join(dir, 'DevToolsActivePort'); let l;
  for (let i = 0; i < 150; i++) { await sleep(100); if (existsSync(pf)) { l = readFileSync(pf, 'utf8').trim().split('\n'); if (l.length === 2) break; } }
  const ws = new WebSocket(`ws://127.0.0.1:${l[0].trim()}${l[1].trim()}`); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { pend.get(m.id)(m.result ?? m.error); pend.delete(m.id); } };
  const send = (method, params = {}, sessionId) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({id, method, params, sessionId})); });
  const {targetId} = await send('Target.createTarget', {url: `http://127.0.0.1:${srv.address().port}/`}); await sleep(3000);
  const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true}); const t0 = performance.now();
  const r = await Promise.race([send('Runtime.evaluate', {expression: `(async()=>{${steps[step]}})()`, awaitPromise: true, returnByValue: true}, sessionId), sleep(20000)]);
  const ms = performance.now() - t0, gone = new Promise(d => proc.once('exit', d)); send('Browser.close'); await Promise.race([gone, sleep(5000)]); await sleep(300);
  try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
  return {ms, value: JSON.stringify(r?.result?.value ?? r?.exceptionDetails?.exception?.description ?? 'TIMEOUT')};
}
let failed = 0;
for (const step of Object.keys(steps)) {
  const res = []; for (const b of builds) res.push(await run(b, step));
  const ok = res.every(r => r.value === res[0].value && !/TIMEOUT|Error|^false/.test(r.value)); failed += !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}  ` + builds.map((b, i) => `${b} ${res[i].ms.toFixed(0)} ms`).join(', ') + (ok ? `\n      ${res[0].value.slice(0, 420)}` : '\n' + res.map(r => '      ' + r.value).join('\n')));
}
process.exit(failed ? 1 : 0);
