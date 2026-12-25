// Checks H.264 video and AAC sound, which come from Windows and the graphics card, with Chromium's own test files.
// Usage: node codec_test.mjs [outdir [reference outdir]]   With a reference, pictures and sound must match it in every mode.
import {exe} from './browser.mjs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DATA = join(import.meta.dirname, '..', 'chromium', 'src', 'media', 'test', 'data');
const [build = 'Baseline', reference] = process.argv.slice(2);
const MODES = {'graphics card': [], 'no video hardware': ['--disable-accelerated-video-decode'], 'no graphics card': ['--disable-gpu']};
const VIDEOS = ['bear-1280x720.mp4', 'bear-640x360-non_square_pixel-with_pasp.mp4', 'bear_rotate_90.mp4', 'four-colors.mp4', 'blackwhite_yuv420p.mp4', 'blackwhite_yuvj420p.mp4', 'blackwhite_yuv420p_rec709.mp4',
  'testsrc-no-durations-h264.mkv', 'tos-h264-opus.mp4', 'tiny-clip.mp4', 'bear-320x240-v-2fragments-open-gop_frag.mp4', 'bear_h264_aac.3gp', 'mid-file-start-time.mp4'];
const RARE = ['bear-320x180-hi10p.mp4', 'blackwhite_yuv420p_hi10p.mp4', 'blackwhite_yuv422p.mp4', 'blackwhite_yuv444p.mp4', 'gbrp-h264.mp4', '48_aac_infinite_loop.m4a']; // not supported by Windows' decoders, or damaged: only reported
const SOUNDS = ['bear-audio-lc-aac.aac', 'bear-audio-main-aac.aac', 'bear-audio-implicit-he-aac-v1.aac', 'bear-audio-implicit-he-aac-v2.aac', 'sfx.m4a', 'bear-1280x720.mp4', '48_aac_infinite_loop.m4a',
  'obs_remux_variable_aac_durations.mp4', 'sync2-trimmed.mp4', 'front-discard.mp4', 'bear-mpeg2-aac-only_frag.mp4', 'sfx.mp3', 'sfx.ogg', 'sfx.flac'];
const HLS = '#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-VERSION:3\n#EXTINF:2.7,\nbear-1280x720-aac_he.ts\n#EXT-X-ENDLIST\n';
const type = f => ({mp4: 'video/mp4', m4a: 'audio/mp4', aac: 'audio/aac', mkv: 'video/x-matroska', '3gp': 'video/3gpp', ts: 'video/mp2t', m3u8: 'application/vnd.apple.mpegurl', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac'})[f.split('.').pop()] ?? 'application/octet-stream';
const PAGE = `<!doctype html><title>codecs</title><body><script>
const until = (e, ok, ms = 8000) => new Promise((r, j) => { const t = setTimeout(() => j(new Error('timeout waiting for ' + ok)), ms); e.addEventListener(ok, () => { clearTimeout(t); r(); }, {once: true}); e.addEventListener('error', () => { clearTimeout(t); j(new Error(e.error?.message ?? 'error')); }, {once: true}); });
const get = async f => (await fetch(f)).arrayBuffer();
const picture = v => { const c = new OffscreenCanvas(16, 9), x = c.getContext('2d', {willReadFrequently: true}); x.imageSmoothingQuality = 'high'; x.drawImage(v, 0, 0, 16, 9); return [...x.getImageData(0, 0, 16, 9).data].filter((_, i) => i % 4 < 3); };
async function watch(v) { // plays it, then looks at a picture in the middle
  await until(v, 'loadeddata'); const duration = Math.round(v.duration * 20) / 20; const t0 = v.currentTime; v.playbackRate = 2; await v.play(); const end = performance.now() + 6000;
  const goal = Math.min(1.4, (isFinite(v.duration) ? v.duration - t0 : 9) * .9); while (!v.ended && v.currentTime < t0 + goal && performance.now() < end) await new Promise(r => setTimeout(r, 30));
  const played = v.currentTime - t0, frames = v.getVideoPlaybackQuality().totalVideoFrames; v.pause(); const at = Math.min(isFinite(v.duration) ? v.duration / 2 : 1, 1); v.currentTime = at; await until(v, 'seeked'); await new Promise(r => setTimeout(r, 150));
  return {size: v.videoWidth + 'x' + v.videoHeight, duration, played: v.ended || played >= goal, frames: frames > 0, picture: v.videoWidth ? picture(v) : undefined}; }
const player = src => { const v = document.createElement('video'); v.muted = true; v.src = src; document.body.append(v); return v; };
const video = f => { const v = player(f); return watch(v).finally(() => { v.src = ''; v.remove(); }); };
async function stream(f, mime) { if (!MediaSource.isTypeSupported(mime)) throw new Error('not supported'); const m = new MediaSource(), v = player(URL.createObjectURL(m)); await until(m, 'sourceopen'); const b = m.addSourceBuffer(mime); b.mode = 'sequence'; /* start at 0 */ b.appendBuffer(await get(f)); await until(b, 'updateend'); m.endOfStream();
  try { return await watch(v); } finally { v.remove(); } }
const plain = b => { const n = b.length, c = b.getChannelData(0), e = []; for (let i = 0; i < 200; i++) { let s = 0; const from = Math.floor(i * n / 200), to = Math.floor((i + 1) * n / 200); for (let k = from; k < to; k++) s += c[k] * c[k]; e.push(Math.sqrt(s / Math.max(1, to - from))); }
  return {channels: b.numberOfChannels, rate: b.sampleRate, length: n, energy: e, wave: [...c.slice(Math.floor(n / 3), Math.floor(n / 3) + 4000)]}; };
const decode = async (f, rate = 44100) => plain(await new OfflineAudioContext(1, 1, rate).decodeAudioData(await get(f)));
async function listen(f) { const a = new Audio(f); a.crossOrigin = 'anonymous'; const c = new AudioContext(), n = c.createAnalyser(); c.createMediaElementSource(a).connect(n); n.connect(c.destination); await a.play(); let loud = 0; const d = new Float32Array(2048);
  for (let i = 0; i < 80 && !a.ended && a.currentTime < 1.2; i++) { await new Promise(r => setTimeout(r, 50)); n.getFloatTimeDomainData(d); loud = Math.max(loud, ...d.map(Math.abs)); } const r = {played: a.ended || a.currentTime >= 1.2, loud: loud > .01}; a.pause(); a.src = ''; await c.close(); return r; }
async function webcodecs() { const out = {}, frames = [], sounds = []; const err = []; const v = new VideoDecoder({output: f => { frames.push(f.displayWidth + 'x' + f.displayHeight); f.close(); }, error: e => err.push(e.message)}); v.configure({codec: 'avc1.64000d'});
  for (let i = 0; i < 4; i++) v.decode(new EncodedVideoChunk({type: i ? 'delta' : 'key', timestamp: i * 33333, data: await get('h264-320x180-frame-' + i)})); await v.flush();
  const file = new Uint8Array(await get('bear-audio-lc-aac.aac')), a = new AudioDecoder({output: f => { sounds.push(f.numberOfFrames); f.close(); }, error: e => err.push(e.message)}); a.configure({codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2});
  let n = 0; for (let p = 0; p + 7 < file.length && n < 50; n++) { const size = (file[p + 3] & 3) << 11 | file[p + 4] << 3 | file[p + 5] >> 5; a.decode(new EncodedAudioChunk({type: 'key', timestamp: n * 23220, data: file.slice(p, p + size)})); p += size; } await a.flush();
  return {frames, sound: Math.abs(sounds.reduce((s, x) => s + x, 0) - n * 1024) <= 2048, err}; }
async function speed() { const one = new Uint8Array(await get('bear-audio-lc-aac.aac')), long = new Uint8Array(one.length * 60); for (let i = 0; i < 60; i++) long.set(one, i * one.length); const c = new OfflineAudioContext(1, 1, 44100);
  let t = performance.now(); const b = await c.decodeAudioData(long.buffer); const song = performance.now() - t; const small = await get('sfx.m4a'); t = performance.now(); await Promise.all(Array.from({length: 100}, () => c.decodeAudioData(small.slice(0)))); return {seconds: b.duration, song, effects: performance.now() - t}; }
const support = () => Object.fromEntries(['video/mp4; codecs="avc1.42E01E"', 'video/mp4; codecs="avc1.4D401F"', 'video/mp4; codecs="avc1.640028"', 'video/mp4; codecs="avc1.6E0028"', 'audio/mp4; codecs="mp4a.40.2"', 'audio/mp4; codecs="mp4a.40.5"', 'audio/mp4; codecs="mp4a.40.29"', 'audio/aac', 'video/mp2t; codecs="avc1.64001f,mp4a.40.2"'].map(t => [t, document.createElement('video').canPlayType(t) + '/' + MediaSource.isTypeSupported(t)]));
</script>`;
const server = createServer((q, r) => {
  const f = basename(decodeURIComponent(q.url.split('?')[0])); if (!f) { r.setHeader('content-type', 'text/html'); return r.end(PAGE); }
  if (f === 'radio.aac') { // never ends and has no length, as with internet radio
    const d = readFileSync(join(DATA, 'bear-audio-implicit-he-aac-v2.aac')); r.setHeader('content-type', 'audio/aacp'); const t = setInterval(() => r.write(d), 500); r.write(d); r.write(d); return r.on('close', () => clearInterval(t)); }
  const p = join(DATA, f); if (f !== 'hls.m3u8' && !existsSync(p)) { r.statusCode = 404; return r.end(); }
  const d = f === 'hls.m3u8' ? Buffer.from(HLS) : readFileSync(p), m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''); r.setHeader('content-type', type(f)); r.setHeader('accept-ranges', 'bytes');
  if (m) { const from = +m[1], to = m[2] ? Math.min(+m[2], d.length - 1) : d.length - 1; r.statusCode = 206; r.setHeader('content-range', `bytes ${from}-${to}/${d.length}`); return r.end(d.subarray(from, to + 1)); } r.end(d);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
async function run(name, flags, all) {
  const dir = mkdtempSync(join(tmpdir(), 'qwcodec-')), res = {}, decoders = new Set();
  const proc = spawn(exe(name), ['--headless=new', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-component-update', '--mute-audio', '--autoplay-policy=no-user-gesture-required', ...flags, 'about:blank'], {stdio: 'ignore'});
  try {
    const pf = join(dir, 'DevToolsActivePort'); let l; for (let i = 0; i < 300 && l?.length !== 2; i++) { await sleep(100); if (existsSync(pf)) l = readFileSync(pf, 'utf8').trim().split('\n'); }
    const ws = new WebSocket(`ws://127.0.0.1:${l[0].trim()}${l[1].trim()}`); await new Promise(r => ws.onopen = r); let id = 0; const pend = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { pend.get(m.id)(m.result ?? m.error); pend.delete(m.id); } else if (m.method === 'Media.playerPropertiesChanged') for (const p of m.params.properties) if (/k(Video|Audio)DecoderName/.test(p.name)) decoders.add(p.value.replace(/"/g, '')); };
    const send = (method, params = {}, sessionId) => new Promise(r => { pend.set(++id, r); ws.send(JSON.stringify({id, method, params, sessionId})); });
    const {targetId} = await send('Target.createTarget', {url: `http://127.0.0.1:${server.address().port}/`}), {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true}); await send('Media.enable', {}, sessionId); await sleep(500); // one page, because the others would be in the background
    const work = async queue => { for (let k; (k = queue.shift());) { const r = await Promise.race([send('Runtime.evaluate', {expression: `(async()=>(${k}))().catch(e=>({error:String(e.message??e)}))`, awaitPromise: true, returnByValue: true}, sessionId), sleep(40000)]); res[k] = r?.result?.value ?? {error: r?.exceptionDetails?.exception?.description ?? r?.message ?? 'TIMEOUT'}; } };
    const q = [...VIDEOS, ...(all ? RARE : [])].map(f => `video('${f}')`);
    q.push(`stream('bear-1280x720-av_frag.mp4', 'video/mp4; codecs="avc1.64001f,mp4a.40.2"')`, `stream('bear-1280x720-aac_he.ts', 'video/mp2t; codecs="avc1.64001f,mp4a.40.5"')`, `video('hls.m3u8')`);
    if (all) q.push(...SOUNDS.map(f => `decode('${f}')`), `decode('bear-audio-lc-aac.aac', 48000)`, 'webcodecs()', 'support()', ...['bear-audio-lc-aac.aac', 'bear-audio-implicit-he-aac-v2.aac', 'sfx.m4a', 'radio.aac'].map(f => `listen('${f}')`));
    await Promise.all(Array.from({length: 6}, () => work(q))); if (all) await work(['speed()']);
    const gone = new Promise(r => proc.once('exit', r)); send('Browser.close'); await Promise.race([gone, sleep(5000)]);
  } finally { if (proc.exitCode === null) proc.kill(); await sleep(300); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {} }
  return {res, decoders};
}
// Largest correlation of two waves for shifts of up to 3000 samples, and that shift.
function match(a, b) { let best = [-1, 0]; for (let s = -3000; s <= 3000; s++) { let ab = 0, aa = 0, bb = 0; for (let i = Math.max(0, -s); i < Math.min(a.length, b.length - s); i += 2) { ab += a[i] * b[i + s]; aa += a[i] ** 2; bb += b[i + s] ** 2; } const c = ab / Math.sqrt(aa * bb || 1); if (c > best[0]) best = [c, s]; } return best; }
const SHORT = ['testsrc-no-durations-h264.mkv', 'tiny-clip.mp4', 'mid-file-start-time.mp4']; // too short to play for a while: only the picture counts
function compare(k, a, b) { // returns what is wrong
  if (!b && SHORT.some(f => k.includes(f))) b = {played: false, frames: false, size: a.size, duration: a.duration};
  if (a.error) return a.error + (b?.error ? ' (the reference fails too)' : ''); if (a.played === false && b?.played !== false) return 'does not play'; if (a.frames === false && b?.frames !== false) return 'no pictures'; if (a.loud === false) return 'silent'; if (a.err && (a.err.length || a.frames.length !== 4 || !a.sound)) return JSON.stringify(a);
  if (!b || b.error || k === 'speed()') return; if (k === 'support()') { const d = Object.keys(a).filter(t => a[t] !== b[t] && !t.includes('avc1.6E')); return d.length ? d.map(t => `${t}: ${b[t]} -> ${a[t]}`).join(', ') : undefined; }
  if (a.size !== b.size || Math.abs(a.duration - b.duration) > .11) return `${a.size} ${a.duration} s instead of ${b.size} ${b.duration} s`;
  if (a.picture && b.picture) { const d = a.picture.reduce((s, x, i) => s + Math.abs(x - b.picture[i]), 0) / a.picture.length; if (d > 4) return `picture differs by ${d.toFixed(1)}`; }
  if (a.wave) { const quiet = [a, b].every(x => x.energy.every(e => e < 1e-4)), [c, s] = quiet ? [1, 0] : match(a.wave, b.wave); if (a.channels !== b.channels || ![0, 1024].includes(a.length - b.length) || c < .99 || (a.length === b.length && Math.abs(s) > 2)) // FFmpeg dropped the first 1024 samples of some files
     return `${a.channels} channels, ${a.length} samples instead of ${b.channels}, ${b.length}; match ${c.toFixed(3)}, shifted ${s}`; } }
let failed = 0; const t0 = performance.now(), both = async name => { const out = []; for (const [i, flags] of Object.values(MODES).entries()) out.push(await run(name, flags, !i)); return out; };
const [now, before] = await Promise.all([both(build), reference ? both(reference) : []]);
for (const [i, mode] of Object.keys(MODES).entries()) { const r = now[i], ref = before[i]; let good = 0; console.log(`${mode}: ${[...r.decoders].join(', ')}${ref ? `   (${reference}: ${[...ref.decoders].join(', ')})` : ''}`);
  for (const [k, v] of Object.entries(r.res)) { const bad = compare(k, v, ref?.res[k]), rare = RARE.some(f => k.includes(f)); if (!bad) good++; else { const known = rare || /reference fails too/.test(bad); failed += !known; console.log(`${known ? 'NOTE' : 'FAIL'}  ${k}: ${bad}`); } }
  console.log(`      ${good} of ${Object.keys(r.res).length} good${r.res['speed()'] ? '   ' + JSON.stringify(r.res['speed()']) + (ref ? `   (${reference}: ${JSON.stringify(ref.res['speed()'])})` : '') : ''}\n`); }
console.log(`${failed ? 'FAIL' : 'PASS'}  ${((performance.now() - t0) / 1000).toFixed(0)} s`); process.exit(failed ? 1 : 0);
