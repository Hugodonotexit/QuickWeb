// Draws every logo file of the browser from logo.svg and glyph.svg. Run after changing them: node make_logos.mjs
// Needs a built browser to draw with, and Python with Pillow to pack the .ico files.
import {execFileSync, spawn} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const HERE = import.meta.dirname, SRC = join(HERE, '..', 'chromium', 'src'), OUT = join(SRC, 'out');
const THEME = join(SRC, 'chrome', 'app', 'theme'), WIN = join(THEME, 'chromium', 'win'), COMP = join(SRC, 'components', 'resources');
const EXE = ['Baseline/quickweb.exe', 'Previous/quickweb.exe', 'Previous/chrome.exe', 'BaselineApp/chrome.exe'].map(f => join(OUT, f)).find(existsSync);
const logo = readFileSync(join(HERE, 'logo.svg'), 'utf8').trim(), glyph = c => readFileSync(join(HERE, 'glyph.svg'), 'utf8').replaceAll('COLOR', c);
const tmp = mkdtempSync(join(tmpdir(), 'qwlogo-')), sleep = ms => new Promise(r => setTimeout(r, ms));
const box = (svg, w, h = w, size = Math.min(w, h)) => `<div style="width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center"><div style="width:${size}px;height:${size}px">${svg}</div></div>`;
const name = (h, color) => `<div style="height:${h}px;display:flex;align-items:center;gap:${h * .22}px;font:600 ${h * .66}px 'Segoe UI';color:${color};white-space:nowrap"><div style="width:${h * .9}px;height:${h * .9}px">${logo}</div>QuickWeb</div>`;
const page = (s, label) => { const t = label ? `<text x="128" y="226" font-family="Segoe UI" font-weight="700" font-size="52" text-anchor="middle" fill="#0A2268">${label}</text>` : ''; const z = label ? 104 : 124;
  return box(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path fill="#fff" stroke="#9AA1B2" stroke-width="8" stroke-linejoin="round" d="M44 12h116l52 52v180H44z"/><path fill="#DCE1EE" stroke="#9AA1B2" stroke-width="8" stroke-linejoin="round" d="M160 12v52h52"/><svg x="${128 - z / 2}" y="${label ? 72 : 88}" width="${z}" height="${z}" viewBox="0 0 256 256">${logo.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>${t}</svg>`, s); };
const jobs = [], add = (out, html, w, h = w) => jobs.push({out, html, w, h});
for (const s of [16, 24, 48, 64, 128, 256]) add(join(THEME, 'chromium', `product_logo_${s}.png`), box(logo, s), s);
for (const s of [24, 48, 64, 128, 256]) add(join(THEME, 'chromium', 'linux', `product_logo_${s}.png`), box(logo, s), s);
add(join(THEME, 'chromium', 'product_logo_22_mono.png'), box(glyph('#fff'), 22), 22);
add(join(WIN, 'tiles', 'Logo.png'), box(logo, 600, 600, 300), 600); add(join(WIN, 'tiles', 'SmallLogo.png'), box(logo, 176, 176, 120), 176);
for (const [d, k] of [['default_100_percent', 1], ['default_200_percent', 2]]) {
  for (const s of [16, 32]) add(join(THEME, d, 'chromium', `product_logo_${s}.png`), box(logo, s * k), s * k);
  add(join(THEME, d, 'chromium', 'product_logo_name_22.png'), name(22 * k, '#363D50'), 97 * k, 22 * k); add(join(THEME, d, 'chromium', 'product_logo_name_22_white.png'), name(22 * k, '#fff'), 97 * k, 22 * k);
  add(join(THEME, d, 'common', 'favicon_ntp.png'), box(glyph('#3C4043'), 16 * k), 16 * k); // The tab icon of the new tab page.
  add(join(COMP, d, 'chromium', 'favicon_product.png'), box(logo, 16 * k), 16 * k);
  add(join(COMP, d, 'chromium', 'product_logo.png'), name(32 * k, '#363D50'), 171 * k, 32 * k); add(join(COMP, d, 'chromium', 'product_logo_white.png'), name(32 * k, '#fff'), 171 * k, 32 * k);
}
const icons = {'chromium.ico': s => box(logo, s), 'app_list.ico': s => box(logo, s), 'omnibox_everywhere.ico': s => box(logo, s), 'chromium_doc.ico': s => page(s), 'chromium_pdf.ico': s => page(s, 'PDF')}, SIZES = [16, 24, 32, 48, 64, 256];
for (const f in icons) for (const s of SIZES) add(join(tmp, `${f}.${s}.png`), icons[f](s), s);

const profile = join(tmp, 'profile'); mkdirSync(profile);
const proc = spawn(EXE, ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', 'about:blank'], {stdio: 'ignore'});
let port; for (let i = 0; i < 150 && !port; i++) { await sleep(100); const f = join(profile, 'DevToolsActivePort'); if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0]; }
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const waiting = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); };
const send = (method, params = {}) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({id, method, params})); });
await send('Emulation.setDefaultBackgroundColorOverride', {color: {r: 0, g: 0, b: 0, a: 0}});
const {frameTree} = await send('Page.getFrameTree');
for (const j of jobs) {
  await send('Emulation.setDeviceMetricsOverride', {width: j.w, height: j.h, deviceScaleFactor: 1, mobile: false});
  await send('Page.setDocumentContent', {frameId: frameTree.frame.id, html: `<!doctype html><style>body{margin:0;overflow:hidden}svg{display:block}</style>${j.html}`});
  await send('Runtime.evaluate', {expression: 'document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))', awaitPromise: true});
  writeFileSync(j.out, Buffer.from((await send('Page.captureScreenshot', {format: 'png', clip: {x: 0, y: 0, width: j.w, height: j.h, scale: 1}})).data, 'base64'));
}
send('Browser.close'); await Promise.race([new Promise(r => proc.once('exit', r)), sleep(5000)]);
execFileSync('python', ['-c', 'import sys\nfrom PIL import Image\nd,o,sizes=sys.argv[1],sys.argv[2],[int(x) for x in sys.argv[3].split(",")]\nfor f in sys.argv[4:]:\n  i=[Image.open(f"{d}/{f}.{s}.png").convert("RGBA") for s in sizes]\n  i[-1].save(f"{o}/{f}",sizes=[(s,s) for s in sizes],append_images=i[:-1])', tmp, WIN, SIZES.join(','), ...Object.keys(icons)], {stdio: 'inherit'});
// One-colour versions of the logo, in Chromium's own icon format and as SVG.
const icon = join(SRC, 'components', 'vector_icons', 'chromium', 'product.icon'), WEB = join(SRC, 'ui', 'webui', 'resources');
for (const f of ['chrome/app/vector_icons/chrome_product.icon', ...['chrome_product', 'product_old', 'product_chrome_refresh_old'].map(n => `components/omnibox/browser/vector_icons/${n}.icon`), ...['chrome_product', 'product_old'].map(n => `ui/message_center/vector_icons/${n}.icon`)]) copyFileSync(icon, join(SRC, f));
const sized = (color, s) => glyph(color).trim().replace('<svg ', `<svg width="${s}" height="${s}" `) + '\n';
writeFileSync(join(WEB, 'images', 'chrome_logo_dark.svg'), sized('#fff', 24));
for (const f of ['chrome_product_cr23.svg', 'chrome_product_cr23_old.svg']) writeFileSync(join(WEB, 'cr_components', 'searchbox', 'icons', f), sized('#000', 16));
for (const f of ['product_logo.svg', 'product_logo_animation.svg']) copyFileSync(join(HERE, 'logo.svg'), join(THEME, 'chromium', f));
await sleep(300); try { rmSync(tmp, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(`${jobs.length} images drawn.`); process.exit(0);
