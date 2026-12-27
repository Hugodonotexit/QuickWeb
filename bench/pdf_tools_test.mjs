// Checks the PDF tools: marking text, comments, shapes, signatures, undo, saving, putting pages in order and exporting. No window.
// Usage: node pdf_tools_test.mjs [outdir] [folder for screenshots and the files it makes]
import {browser, sleep} from './cdp.mjs';
import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {join} from 'node:path';
const [build = 'Baseline', out] = process.argv.slice(2);
// A PDF with a line of text on each page, a comment and a reply to it that others left on the second one, and a bookmark for each page.
const makePdf = lines => {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${lines.length}/Kids[${lines.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'], n = lines.length, first = 5 + 2 * n;
  lines.forEach((l, i) => { const c = `BT /F1 24 Tf 72 700 Td (${l}) Tj ET`;
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + 2 * i} 0 R${i === 1 ? `/Annots[${first + n} 0 R ${first + n + 1} 0 R]` : ''}>>`, `<</Length ${c.length}>>stream\n${c}\nendstream`); });
  objs[0] = `<</Type/Catalog/Pages 2 0 R/Outlines ${first - 1} 0 R>>`; objs.push(`<</Type/Outlines/First ${first} 0 R/Last ${first + n - 1} 0 R/Count ${n}>>`);
  lines.forEach((_, i) => objs.push(`<</Title(Bookmark ${i + 1})/Parent ${first - 1} 0 R/Dest[${4 + 2 * i} 0 R/Fit]${i ? `/Prev ${first + i - 1} 0 R` : ''}${i < n - 1 ? `/Next ${first + i + 1} 0 R` : ''}>>`));
  objs.push('<</Type/Annot/Subtype/Text/Rect[300 600 320 620]/Contents(OldRemark)/T(Someone)/C[1 1 0]>>', `<</Type/Annot/Subtype/Text/Rect[300 500 320 520]/Contents(Reply)/T(Another)/IRT ${first + n} 0 R>>`);
  let s = '%PDF-1.7\n'; const at = objs.map((o, i) => { const p = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), x = s.length;
  return Buffer.from(s + `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`, 'latin1');
};
const files = {'/test.pdf': makePdf(['Alpha one', 'Bravo two', 'Charlie three', 'Delta four']), '/other.pdf': makePdf(['Extra page', 'Extra second'])};
const srv = createServer((q, r) => { const d = files[q.url]; if (!d) { r.statusCode = 404; return r.end(); } r.setHeader('content-type', 'application/pdf'); r.setHeader('content-length', d.length); r.end(d); });
await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
// Whether a text is anywhere in a PDF, also in the parts that are compressed.
const has = (pdf, text) => { if (pdf.includes(text)) return true; for (let i = 0; (i = pdf.indexOf('stream', i)) >= 0; i += 6) { const at = i + (pdf[i + 6] === 13 ? 8 : 7); try { if (inflateSync(pdf.subarray(at, pdf.indexOf('endstream', at)), {finishFlush: 2}).includes(text)) return true; } catch {} } return false; };
let bad = 0; const check = (name, ok, more = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(more)}`); if (!ok) bad++; };
await browser(build, {flags: ['--headless=new', '--window-size=1366,900']}, async ({send}) => {
  // Opens a PDF and returns the ways to control its viewer.
  const open = async path => {
    const {targetId} = await send('Target.createTarget', {url: base + path}); let s;
    const top = (await send('Target.attachToTarget', {targetId, flatten: true})).sessionId;
    for (let i = 0; i < 100 && !s; i++) { const t = (await send('Target.getTargets', {filter: [{}]})).targetInfos.filter(t => t.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index')).find(t => !open.seen.has(t.targetId)); if (t) { open.seen.add(t.targetId); s = (await send('Target.attachToTarget', {targetId: t.targetId, flatten: true})).sessionId; } else await sleep(100); }
    if (!s) throw new Error('no viewer');
    const ev = async js => { const r = await send('Runtime.evaluate', {expression: `(async () => {${js}})()`, awaitPromise: true, returnByValue: true, userGesture: true}, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
    for (let i = 0; i < 100 && !await ev(`return document.querySelector('pdf-viewer')?.loadState_ === 'success'`); i++) await sleep(100);
    await ev(`const m = await import('./pdf_viewer_wrapper.js'); window.T = m.PdfTools.getInstance(); window.V = document.querySelector('pdf-viewer'); window.nav = V.shadowRoot.querySelector('#sidenav'); window.errs = []; addEventListener('error', e => errs.push(e.message)); addEventListener('unhandledrejection', e => errs.push(String(e.reason?.stack ?? e.reason)));
      // Instead of the window for choosing a file. Keeps what is written.
      window.saved = []; chrome.fileSystem.chooseEntry = (o, cb) => cb({createWriter: f => f({write(b) { b.arrayBuffer().then(a => { const u = new Uint8Array(a); let t = ''; for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192)); saved.push({name: o.suggestedName, data: btoa(t)}); this.onwriteend?.(); }); }, truncate(n) { saved.at(-1).size = n; this.onwriteend?.(); }})});
      window.bar = () => nav.shadowRoot.querySelector('viewer-tools-bar'); window.comments = () => nav.shadowRoot.querySelector('viewer-comments-bar'); window.wait = ms => new Promise(r => setTimeout(r, ms));
      window.tab = async name => { [...nav.shadowRoot.querySelectorAll('#icons cr-icon-button')].find(b => b.title === name).click(); await wait(300); }; window.tool = async id => { bar().shadowRoot.getElementById(id).click(); await wait(300); };
      window.marks = async () => { const r = []; for (let p = 0; p < V.docLength_; p++) r.push(...await T.getMarkup(p)); return r; };`);
    await sleep(300);
    const mouse = async (points, {steps = 6} = {}) => { const m = (type, p, buttons) => send('Input.dispatchMouseEvent', {type, x: p.x, y: p.y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1}, top);
      await m('mouseMoved', points[0], 0); await m('mousePressed', points[0], 1); for (let i = 1; i < points.length; i++) for (let k = 1; k <= steps; k++) await m('mouseMoved', {x: points[i - 1].x + (points[i].x - points[i - 1].x) * k / steps, y: points[i - 1].y + (points[i].y - points[i - 1].y) * k / steps}, 1); await m('mouseReleased', points.at(-1), 0); await sleep(400); };
    // Where a place on a page, in points from its top left, is in the window.
    const at = (page, x, y) => ev(`const r = V.viewport.getPageScreenRect(${page}), m = V.shadowRoot.querySelector('#main').getBoundingClientRect(), z = V.viewport.getZoom() * 96 / 72; return {x: m.x + r.x + ${x} * z, y: m.y + r.y + ${y} * z};`);
    const shot = async name => { if (out) writeFileSync(join(out, name + '.png'), Buffer.from((await send('Page.captureScreenshot', {}, top)).data, 'base64')); };
    const key = async (key, code, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {type, key, windowsVirtualKeyCode: code, modifiers}, top); await sleep(300); };
    const lastSaved = async () => { for (let i = 0; i < 50; i++) { const f = await ev(`return saved[0]?.size === undefined ? null : saved.shift()`); if (f) { const d = Buffer.from(f.data, 'base64'); if (f.size !== d.length) throw new Error(`${f.name} was cut to ${f.size} instead of ${d.length}`); if (out) writeFileSync(join(out, f.name), d); return {name: f.name, data: d}; } await sleep(100); } throw new Error('nothing was saved'); };
    const type = text => send('Input.insertText', {text}, top);
    return {ev, mouse, at, shot, key, lastSaved, type};
  };
  open.seen = new Set();
  const a = await open('/test.pdf'), {ev, mouse, at, shot, key, lastSaved, type} = a;
  check('tabs in the sidebar', await ev(`return [...nav.shadowRoot.querySelectorAll('#icons cr-icon-button')].map(b => b.title).join()`) === 'Thumbnails,Document outline,Tools,Comments', await ev(`return [...nav.shadowRoot.querySelectorAll('#icons cr-icon-button')].map(b => b.title).join()`));
  await ev(`await tab('Tools')`); await shot('1-tools');

  // Marking text while the tool is on, and text that was selected before.
  await ev(`await tool('highlight')`); await mouse([await at(0, 70, 85), await at(0, 190, 85)]);
  let m = await ev(`return marks()`); check('highlight', m.some(x => x.type === 'Highlight' && x.page === 0 && x.quote.startsWith('Alpha')), m);
  check('highlight stays on', await ev(`return T.tool`) === 'highlight'); await shot('2-highlight');
  await key('Escape', 27); check('escape turns the tool off', await ev(`return T.tool`) === 'none');
  await mouse([await at(0, 70, 85), await at(0, 190, 85)]); await ev(`await tool('underline')`);
  m = await ev(`return marks()`); check('underline what is selected', m.some(x => x.type === 'Underline') && await ev(`return T.tool`) === 'none', m);

  check('colors', await ev(`await tool('highlight'); const n = bar().shadowRoot.querySelectorAll('.color').length; await tool('comment'); return n === 7 && !bar().shadowRoot.querySelector('.color')`)); await mouse([await at(0, 200, 150)]); await type('Please check this'); await shot('3-comment');
  await ev(`V.shadowRoot.querySelector('viewer-tool-overlay').shadowRoot.querySelector('#commentSave').click(); await wait(400)`);
  m = await ev(`return marks()`); const c = m.find(x => x.text === 'Please check this'); check('comment', c && Math.abs(c.x - 200 * 96 / 72) < 3 && Math.abs(c.y - 150 * 96 / 72) < 3, m);

  await ev(`await tool('rectangle')`); await mouse([await at(0, 100, 200), await at(0, 250, 260)]);
  await ev(`await tool('arrow')`); await mouse([await at(0, 400, 300), await at(0, 260, 240)]); await ev(`await tool('arrow')`);
  m = await ev(`return marks()`); check('rectangle and arrow', m.filter(x => x.type === 'Ink').length === 2, m);

  await ev(`await tool('signature')`); const box = await ev(`const r = V.shadowRoot.querySelector('viewer-signature-dialog').shadowRoot.querySelector('canvas').getBoundingClientRect(); return {x: r.x, y: r.y}`);
  await mouse([[60, 180], [120, 60], [180, 200], [240, 90], [330, 190], [520, 120]].map(([x, y]) => ({x: box.x + x, y: box.y + y})), {steps: 10}); await shot('4-signature-window');
  await ev(`V.shadowRoot.querySelector('viewer-signature-dialog').shadowRoot.querySelector('#create').click(); await wait(400)`);
  check('signature tool is on', await ev(`return T.tool`) === 'signature'); const place = await at(0, 320, 420); await mouse([place]);
  m = await ev(`return marks()`); check('signature', m.filter(x => x.type === 'Ink').length === 3 && await ev(`return T.tool`) === 'none', m); await shot('5-page');

  // Undo and redo.
  const count = async () => (await ev(`return marks()`)).length, n = await count(); check('all marks are there', n === 8, n);
  await ev(`bar().shadowRoot.querySelector('#undo').click(); await wait(300)`); check('undo with the button', await count() === n - 1);
  await key('z', 90, 2); check('undo with Ctrl+Z', await count() === n - 2);
  await ev(`const r = bar().shadowRoot.querySelector('#redo'); r.click(); await wait(300); r.click(); await wait(300)`); check('redo', await count() === n);

  // The list of comments.
  await ev(`await tab('Comments'); await wait(500)`); const list = () => ev(`return [...comments().shadowRoot.querySelectorAll('.entry')].map(e => e.innerText.replace(/\\s+/g, ' '))`);
  let l = await list(); check('list of comments', l.length === n && l.some(x => x.includes('OldRemark') && x.includes('Someone') && x.includes('Page 2')), l); for (const name of ['Rectangle', 'Arrow', 'Signature']) check(`${name} in the list`, l.filter(x => x.startsWith(name)).length === 1, l); await shot('6-comments');
  await ev(`const e = [...comments().shadowRoot.querySelectorAll('.entry')].find(e => e.innerText.includes('Alpha')); e.querySelector('.edit').click(); await wait(200); comments().shadowRoot.querySelector('textarea').value = 'My remark'; comments().shadowRoot.querySelector('#saveEdit').click(); await wait(400)`);
  l = await list(); check('comment on marked text', l.some(x => x.includes('Alpha') && x.includes('My remark')), l);
  await ev(`[...comments().shadowRoot.querySelectorAll('.entry')].find(e => e.innerText.includes('OldRemark')).querySelector('.delete').click(); await wait(400)`);
  l = await list(); check('delete an old comment', l.length === n - 1 && !l.some(x => x.includes('OldRemark')), l);
  await ev(`[...comments().shadowRoot.querySelectorAll('.entry')].at(-1).querySelector('.open').click()`);

  // Saving. The deleted comment must be gone from the file.
  check('asks before closing', await ev(`return V.showBeforeUnloadDialog_`));
  await ev(`V.save_('ANNOTATION')`); const s1 = await lastSaved(); files['/saved.pdf'] = s1.data;
  check('deleted comment is not in the file', !has(s1.data, 'OldRemark') && has(s1.data, 'Reply') && has(s1.data, 'Please check this')); check('nothing left to save', !await ev(`return V.showBeforeUnloadDialog_`));

  // Exporting.
  await ev(`await tab('Tools'); await tool('export-text')`); const t = (await lastSaved()); check('text file', t.name === 'test.txt' && /^\ufeffAlpha one\f\r\nBravo two\f/.test(t.data.toString('utf8')), t.data.toString('utf8'));
  await ev(`V.viewport.goToPage(0); await wait(200); await tool('export-picture')`); const p = await lastSaved(); check('picture', p.name === 'test - 1.png' && p.data.readUInt32BE(16) === 1700 && p.data.readUInt32BE(20) === 2200, [p.name, p.data.readUInt32BE(16)]);
  await ev(`await tool('export-pictures')`); const z = await lastSaved(); check('pictures in a ZIP file', z.name === 'test.zip' && z.data.readUInt16LE(z.data.length - 12) === 4 && z.data.includes('page-4.png'), z.name);
  await sleep(300); check('message', await ev(`return V.$.toolToast.innerText.trim()`) === 'Saved', await ev(`return V.$.toolToast.innerText`));

  // Organizing pages.
  await ev(`await tool('organize'); await wait(600); window.D = V.shadowRoot.querySelector('viewer-organize-dialog'); window.P = () => [...D.shadowRoot.querySelectorAll('.page')]; window.b = async id => { D.shadowRoot.getElementById(id).click(); await wait(300); }`);
  await shot('7-organize'); check('pages in the window', await ev(`return P().length`) === 4);
  check('pictures of pages', await ev(`return P().every(p => p.querySelector('canvas').width > 50)`), await ev(`return P().map(p => p.querySelector('canvas').width)`));
  await ev(`P()[2].click(); await wait(100); await b('delete'); P()[0].click(); await wait(100); await b('rotateRight');
    const drag = (el, type, x, dt) => el.dispatchEvent(new DragEvent(type, {bubbles: true, composed: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: el.getBoundingClientRect().y + 20})), dt = new DataTransfer();
    drag(P()[0], 'dragstart', 0, dt); drag(P()[1], 'dragover', P()[1].getBoundingClientRect().right - 5, dt); await wait(100); drag(P()[1], 'drop', 0, dt); await wait(200);
    const f = await fetch('data:application/pdf;base64,${files['/other.pdf'].toString('base64')}').then(r => r.blob()), c = new OffscreenCanvas(300, 200); c.getContext('2d').fillRect(0, 0, 300, 200); const pic = await c.convertToBlob();
    await D.addFiles_([new File([f], 'other.pdf', {type: 'application/pdf'}), new File([pic], 'p.png', {type: 'image/png'})]); await wait(600)`);
  await shot('8-organized'); const order = await ev(`return D.pages_.map(p => [p.file, p.page, p.rotation].join(':')).join(' ')`); check('order in the window', order === '0:1:0 0:0:1 1:0:0 1:1:0 2:0:0 0:3:0', order);
  await ev(`await D.addFiles_([new File(['nonsense'], 'bad.pdf', {type: 'application/pdf'})])`); check('message for a bad file', await ev(`return D.status_`) === "Can't open bad.pdf", await ev(`return D.status_`));
  await ev(`D.onSaveClick_()`); const s2 = await lastSaved(); files['/organized.pdf'] = s2.data; check('deleted page is not in the file', has(s2.data, 'Delta four') && !has(s2.data, 'Charlie')); check('name of the new PDF', s2.name === 'test (edited).pdf', s2.name);
  await ev(`await wait(200); await b('selectAll'); P()[1].click(); await wait(100); await b('extract')`); const s3 = await lastSaved(); files['/extracted.pdf'] = s3.data; check('name of the PDF with selected pages', s3.name === 'test (pages).pdf', s3.name);
  check('no text of other pages in it', ['Bravo', 'Charlie', 'Delta', 'Extra', 'Reply'].every(t => !has(s3.data, t)) && has(s3.data, 'Alpha one') && has(s3.data, 'Please check this'));
  const errors = await ev(`return errs`); check('no errors in the viewer', errors.length === 0, errors);

  // Open what was saved.
  const texts = v => v.ev(`const r = []; for (let p = 0; p < V.docLength_; p++) r.push((await V.pluginController_.runTool('getPageText', {page: p})).text.trim()); return r.join('|')`);
  const b = await open('/saved.pdf'); const bm = await b.ev(`return marks()`); check('saved marks', bm.length === n - 1 && bm.some(x => x.text === 'My remark' && x.quote.startsWith('Alpha')), bm); await b.shot('9-saved');
  const d = await open('/organized.pdf'); const dt = await texts(d); check('new PDF', dt === 'Bravo two|Alpha one|Extra page|Extra second||Delta four', dt);
  check('turned page', await d.ev(`const r = V.viewport.getPageScreenRect(1); return r.width > r.height`)); await d.ev(`V.viewport.goToPage(1); await wait(500)`); await d.shot('10-organized');
  const x = await open('/extracted.pdf'); const xt = await texts(x); check('PDF with selected pages', xt === 'Alpha one', xt);
}).catch(e => { console.log('FAIL', e.stack); bad++; });
console.log(bad ? `${bad} failed` : 'all ok'); process.exit(bad ? 1 : 0);
