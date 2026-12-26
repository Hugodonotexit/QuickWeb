// Tests that ads and trackers are blocked, everything else isn't, and that a site can be allowed. Usage: node ads_test.mjs [outdir]
// All sites are a server on this PC: no request leaves it.
import {browser, sleep} from './cdp.mjs';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const build = process.argv[2] ?? 'Baseline';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); failed += !ok; };
// None of these may be a site that browsers only open with HTTPS, because then nothing reaches the server and it looks blocked.
const ADS = ['pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'ad.doubleclick.net/frame'], TRACKERS = ['sb.scorecardresearch.com/beacon.js', 'static.hotjar.com/c/hotjar-1.js'], FINE = ['cdn.test/library.js', 'images.test/photo.png', 'video.test/player'];
let seen = new Set();
const srv = createServer((q, r) => { const u = q.headers.host + q.url; seen.add(u);
  if (!/^(news|shop)\.test\/$/.test(u)) { r.setHeader('content-type', u.endsWith('.js') ? 'text/javascript' : 'text/html'); r.end(''); return; }
  r.setHeader('content-type', 'text/html'); r.setHeader('cache-control', 'no-store');
  r.end(`<title>${u}</title><h1>News</h1><iframe id=ad src="http://${ADS[1]}" width=300 height=250></iframe><iframe src="http://${FINE[2]}"></iframe><img src="http://${FINE[1]}">` + [ADS[0], ...TRACKERS, FINE[0]].map(s => `<script src="http://${s}"></script>`).join('')); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const flags = ['--headless=new', `--host-resolver-rules=MAP * 127.0.0.1:${srv.address().port}`, '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable'], dir = mkdtempSync(join(tmpdir(), 'qwads-'));
const got = list => list.filter(u => seen.has(u));
try {
  await browser(build, {flags, dir, keep: true}, async ({page, ev}) => {
    const load = async site => { seen = new Set(); const js = await page(`http://${site}/`); await sleep(1500); return js; };
    let js, t = performance.now(); do js = await load('news.test'); while (got(ADS).length && performance.now() - t < 20000); // The lists are prepared once, at the first start, and pages keep loading during that.
    console.log(`      ready ${((performance.now() - t) / 1000).toFixed(1)} s after the first start`); check('blocking starts soon, also while pages keep loading', performance.now() - t < 8000);
    check('ads are blocked', !got(ADS).length, got(ADS).join(', ')); check('trackers are blocked', !got(TRACKERS).length, got(TRACKERS).join(', '));
    check('everything else loads', got(FINE).length === FINE.length, got(FINE).join(', '));
    check('a blocked frame leaves no gap', await js(`return document.getElementById('ad').getBoundingClientRect().height`) === 0);
    const settings = await page('chrome://settings/content/ads'); await sleep(1500);
    await settings(`chrome.send('setOriginPermissions', ['http://news.test', 'ads', 'allow'])`); await sleep(500);
    await load('news.test'); check('they load on a site where they are allowed', got([...ADS, ...TRACKERS]).length === 4, got([...ADS, ...TRACKERS]).join(', '));
    await load('shop.test'); check('and stay blocked on other sites', !got([...ADS, ...TRACKERS]).length && got(FINE).length === 3, [...seen].join(', '));
  });
  await browser(build, {flags, dir, keep: true}, async ({page}) => { seen = new Set(); await page('http://shop.test/'); await sleep(1500);
    check('they are blocked right after the next start', !got([...ADS, ...TRACKERS]).length && got(FINE).length === 3, [...seen].join(', ')); });
} catch (e) { check('no errors', false, e.message); }
srv.close(); srv.closeAllConnections(); try { rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}); } catch {}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
