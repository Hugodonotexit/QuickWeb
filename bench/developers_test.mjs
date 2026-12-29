// Tests how developers publish in the store: the service for them, the reading of GitHub, and the maintainer's store.mjs. Usage: node developers_test.mjs [--keep]
// Needs no browser and no internet: GitHub is played by this test. Works on a copy of the store, with keys, accounts and folders that are thrown away.
// --keep leaves the service running with some extensions in it, to look at its pages.
import {execFile, spawn} from 'node:child_process';
import {generateKeyPairSync, randomBytes} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer, request} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {crc32, deflateRawSync, deflateSync} from 'node:zlib';
import {BadZip, readCrx, readFiles, readManifest, writeZip} from '../store/crx.mjs';
let failed = 0; const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : String(info).slice(0, 600)}`); failed += !ok; };
const keep = process.argv.includes('--keep'), root = mkdtempSync(join(tmpdir(), 'qwdev-')), store = join(root, 'store'), home = join(root, 'home'), SITE = 'https://quickweb.zetalon.com', BASE = '/store/developers/';
const freePort = () => new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const {port} = s.address(); s.close(() => r(port)); }); });

// A PNG of one colour.
const png = (size = 128, colour = [0, 48, 192]) => { const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(body)); return Buffer.concat([n, body, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head.set([8, 2], 8); const row = Buffer.concat([Buffer.from([0]), ...Array(size).fill(Buffer.from(colour))]);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]); };
const manifest = more => JSON.stringify({manifest_version: 3, name: 'Page Notes', description: 'Write notes on any page.', version: '1.0.0', icons: {128: 'icon.png'}, permissions: ['storage'], action: {default_popup: 'popup.html'}, ...more});
const extension = (more = {}, files = {}) => ({'manifest.json': manifest(more), 'icon.png': png(), 'popup.html': '<!DOCTYPE html><title>x</title><p>Hello</p>', ...files});
const settings = (developer = 'alice', more = {}) => JSON.stringify({developer, category: 'Productivity', about: 'First.\n\nSecond.', ...more});
const zipOf = files => writeZip(new Map(Object.entries(files).filter(([, data]) => data !== undefined).map(([name, data]) => [name, Buffer.from(data)])));

// GitHub, as far as the store needs it.
const repos = new Map(); let nextId = 1000, asked = 0, limited = false; const tokens = [];
const repo = (full_name, files, more = {}) => { const r = {id: nextId++, full_name, files: {'quickweb.json': settings(), LICENSE: 'MIT', '.github/x.yml': 'x', ...files}, license: 'MIT', commit: randomBytes(20).toString('hex'), assets: {}, ...more}; repos.set(r.id, r); return r; };
const named = (owner, name) => [...repos.values()].find(r => r.full_name.toLowerCase() === `${owner}/${name}`.toLowerCase());
const github = createServer((q, a) => {
  asked++; const [, host, ...path] = decodeURIComponent(q.url).split('/'), json = v => { a.writeHead(200, {'Content-Type': 'application/json'}); a.end(JSON.stringify(v)); }, none = () => { a.writeHead(404); a.end('{}'); }, to = url => { a.writeHead(302, {Location: url}); a.end(); };
  if (q.headers.authorization) tokens.push(host);
  if (host === 'api.github.com') {
    if (limited) { a.writeHead(403, {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600)}); return a.end('{}'); }
    const r = path[0] === 'repositories' ? repos.get(Number(path[1])) : named(path[1], path[2]), rest = path.slice(path[0] === 'repositories' ? 2 : 3).join('/');
    if (!r) return none();
    if (!rest) return json({id: r.id, full_name: r.full_name, private: Boolean(r.private), disabled: false, default_branch: 'main', html_url: `https://github.com/${r.full_name}`, homepage: r.homepage ?? '', license: r.license && {spdx_id: r.license}, owner: {login: r.full_name.split('/')[0]}, stargazers_count: 7, created_at: '2025-01-02T00:00:00Z'});
    if (rest === 'contents/quickweb.json') return r.files['quickweb.json'] === undefined ? none() : a.end(r.files['quickweb.json']);
    if (rest === 'releases/latest') return r.tag ? json({tag_name: r.tag, assets: Object.keys(r.assets).map(name => ({name, browser_download_url: r.leadsTo ?? `https://github.com/${r.full_name}/releases/download/${r.tag}/${name}`}))}) : none();
  }
  if (host === 'codeload.github.com') { const r = named(path[0], path[1]); if (!r || path.slice(2).join('/') !== (r.tag ? `zip/refs/tags/${r.tag}` : 'zip/refs/heads/main')) return none(); if (r.archive) return a.end(r.archive);
    const zip = zipOf(Object.fromEntries(Object.entries(r.files).map(([name, data]) => [`${path[1]}-main/${name}`, data]))); zip.writeUInt16LE(40, zip.length - 2); return a.end(Buffer.concat([zip, Buffer.from(r.commit)])); }
  if (host === 'github.com') { const r = named(path[0], path[1]); return r?.assets[path[5]] ? to(r.redirect ?? `https://release-assets.githubusercontent.com/${r.id}/${path[5]}?sig=1`) : none(); }
  if (host === 'release-assets.githubusercontent.com') return a.end(repos.get(Number(path[0])).assets[path[1].split('?')[0]]);
  none();
});
await new Promise(r => github.listen(0, '127.0.0.1', r));
process.env.QUICKWEB_STORE_TEST_GITHUB = `http://127.0.0.1:${github.address().port}`; process.env.GITHUB_TOKEN = 'secret-token';
const {parseManifest, readExtension, readLink} = await import('../store/github.mjs'), {slugOf} = await import('../store/site.mjs');  // now, as it looks at the environment once

// A copy of the store with one extension of the Chrome Web Store.
const real = resolve('../store'), items = JSON.parse(readFileSync(join(real, 'catalog.json'), 'utf8')).items.filter(i => i.name === 'Vimium'), {[items[0].id]: vimium} = JSON.parse(readFileSync(join(real, 'packages.json'), 'utf8'));
for (const name of ['crx.mjs', 'github.mjs', 'site.mjs', 'store.mjs', 'web', 'server']) cpSync(join(real, name), join(store, name), {recursive: true});
mkdirSync(join(store, 'build', 'mirror'), {recursive: true}); cpSync(join(real, 'build', 'mirror', vimium.file), join(store, 'build', 'mirror', vimium.file));
writeFileSync(join(store, 'catalog.json'), JSON.stringify({items})); writeFileSync(join(store, 'packages.json'), JSON.stringify({[items[0].id]: vimium}));
mkdirSync(join(home, '.quickweb'), {recursive: true}); writeFileSync(join(home, '.quickweb', 'update-signing-key.pem'), generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'pem'}));
const port = await freePort(), admin = process.platform === 'win32' ? `\\\\.\\pipe\\qwdev-${process.pid}` : join(root, 'admin.sock');
const env = {...process.env, USERPROFILE: home, HOME: home, QUICKWEB_STORE_ADMIN: admin, QUICKWEB_STORE_SERVER: 'nowhere.invalid', PORT: port, ADMIN: admin, STORE: join(store, 'build', 'store'), DATABASE: join(root, 'developers.db')};
const tool = (...args) => new Promise(r => execFile(process.execPath, [join(store, 'store.mjs'), ...args], {env, maxBuffer: 1 << 26}, (error, out) => r({ok: !error, out})));
const published = () => new Map(JSON.parse(readFileSync(join(store, 'catalog.json'), 'utf8')).items.map(i => [i.name, {...i, ...JSON.parse(readFileSync(join(store, 'packages.json'), 'utf8'))[i.id]}]));
let service; const startService = async () => { service = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(store, 'server', 'server.mjs')], {env, stdio: ['ignore', 'pipe', 'inherit']}); await new Promise((r, j) => { service.stdout.once('data', r); service.once('exit', () => j(new Error('the service has ended'))); }); };
const askAdmin = (path, body) => new Promise((r, j) => { const q = request({socketPath: admin, path, method: body ? 'POST' : 'GET'}, async a => { let t = ''; for await (const p of a) t += p; r({status: a.statusCode, text: t}); }); q.on('error', j).end(body && JSON.stringify(body)); });

// A visitor with a browser of their own.
let visitors = 0;
const visitor = (ip = `10.0.0.${++visitors}`) => {
  const me = {cookie: '', set: '', ip, status: 0, text: '', headers: undefined};
  // Every request has its own connection, as from nginx.
  const ask = async (path, {method = 'GET', body, headers} = {}) => { const a = await new Promise((r, j) => request({port, host: '127.0.0.1', agent: false, path: path.startsWith('/') ? path : BASE + path, method, headers: {'X-Forwarded-For': me.ip, Cookie: me.cookie, ...headers}}, r).on('error', j).end(body)); let text = ''; for await (const part of a.setEncoding('utf8')) text += part;
    const set = a.headers['set-cookie']?.[0]; if (set) { me.set = set; me.cookie = set.split(';')[0]; } return Object.assign(me, {status: a.statusCode, headers: a.headers, text}); };
  me.get = path => ask(path); me.ask = ask;
  me.post = async (path, form = {}, headers = {}) => { await ask(path, {method: 'POST', body: new URLSearchParams(form).toString(), headers: {Origin: SITE, 'Content-Type': 'application/x-www-form-urlencoded', ...headers}}); if (me.status === 303) { await ask(me.headers.location); me.moved = true; } else me.moved = false; return me; };
  me.said = () => (/class="status status--bad"[^>]*>([^<]*)/.exec(me.text)?.[1] ?? '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
  return me;
};
const PASSWORD = 'correct horse battery', joinAs = async (name, ip) => { const v = visitor(ip); await v.post('join', {name, password: PASSWORD, again: PASSWORD}); v.code = /class="code">([^<]*)/.exec(v.text)?.[1]; return v; };

const zips = () => {
  // A ZIP made by hand, so that it can lie.
  const evil = (...entries) => { const parts = [], list = []; let at = 0; for (const {name = 'a.js', data = 'x', flags = 0x800, method = 8, mode = 0, crc, size} of entries) { const n = Buffer.from(name), d = Buffer.from(data), p = method === 8 ? deflateRawSync(d) : d, h = Buffer.alloc(26); h.writeUInt16LE(20); h.writeUInt16LE(flags, 2); h.writeUInt16LE(method, 4); h.writeUInt32LE(crc ?? crc32(d), 10); h.writeUInt32LE(p.length, 14); h.writeUInt32LE(size ?? d.length, 18); h.writeUInt16LE(n.length, 22);
    const l = Buffer.from('PK\x03\x04'), c = Buffer.from('PK\x01\x02\x14\x03', 'latin1'), r = Buffer.alloc(14); r.writeUInt32LE((mode << 16) >>> 0, 6); r.writeUInt32LE(at, 10); parts.push(l, h, n, p); list.push(c, h, r, n); at += 30 + n.length + p.length; }
    const l = Buffer.concat(list), e = Buffer.alloc(22); e.write('PK\x05\x06', 'latin1'); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(l.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...parts, l, e]); };
  const read = (zip, more = {}) => { try { return readFiles(zip, {maxFiles: 10, maxSize: 1e6, ...more}); } catch (e) { return e; } }, refused = (zip, more) => read(zip, more) instanceof BadZip;
  const good = new Map([['b/c.txt', Buffer.from('hello '.repeat(99))], ['a.js', Buffer.from('1')], ['ü.txt', Buffer.alloc(0)]]), back = read(writeZip(good));
  check('a ZIP comes back as it was', back.size === 3 && [...good].every(([name, data]) => back.get(name)?.equals(data)), back);
  const bad = {'a way out of the folder': evil({name: '../a.js'}), 'one further in': evil({name: 'a/../../b'}), 'an absolute path': evil({name: '/a'}), 'a drive': evil({name: 'C:/a'}), 'a backslash': evil({name: 'a\\b'}), 'a name of Windows': evil({name: 'x/NUL.txt'}), 'a dot at the end': evil({name: 'a.'}), 'a zero': evil({name: 'a\0.js'}), 'a stream': evil({name: 'a.js:b'}), 'a link': evil({mode: 0xa1ff}), 'an encrypted file': evil({flags: 1}), 'an unknown method': evil({method: 12}),
    'the same name twice': evil({name: 'A.js'}, {name: 'a.js'}), 'a file that is a folder': evil({name: 'a'}, {name: 'a/b'}), 'too many files': evil(...Array.from({length: 11}, (_, i) => ({name: `${i}`}))), 'too much': evil({data: Buffer.alloc(1e6 + 1)}), 'a bomb that lies about its size': evil({data: Buffer.alloc(1e6), size: 10}), 'a wrong checksum': evil({crc: 1}), 'too small a size': evil({data: 'abc', size: 9}), 'a name that isn\'t UTF-8': evil({name: Buffer.from([0xff, 0xfe])}), 'nothing': Buffer.alloc(0), 'noise': randomBytes(5000)};
  for (const [name, zip] of Object.entries(bad)) if (!refused(zip)) check(`a ZIP with ${name} is refused`, false, read(zip));
  let crashes = 0; const base = writeZip(good); for (let i = 0; i < 3000; i++) { const z = Buffer.from(base); for (let n = 0; n < 3; n++) z[Math.floor(Math.random() * z.length)] = Math.random() * 256; const r = read(z.subarray(0, Math.random() < 0.3 ? Math.random() * z.length : z.length)); crashes += r instanceof Error && !(r instanceof BadZip); }
  check(`bad ZIPs are refused (${Object.keys(bad).length}), and damaged ones never crash it`, !crashes, crashes);
  const began = Date.now(), slow = ['"\\"'.repeat(3e5), '/*'.repeat(5e5), '{"a":' + '//\n'.repeat(3e5) + '1}'].map(t => { try { return parseManifest(Buffer.from(t)); } catch { return 0; } });
  check('a manifest with comments', parseManifest(Buffer.from('{"a": "// no", /* x */ "b": "\\"/*" // y\n}')).b === '"/*' && slow[2].a === 1); check('strange manifests don\'t take long', Date.now() - began < 1000, Date.now() - began);
  const links = {'https://github.com/a/b': 'a/b', 'github.com/a/b.git': 'a/b', 'a/b': 'a/b', ' https://www.github.com/a/b/tree/main/src?x#y ': 'a/b', 'https://evil.com/a/b': undefined, 'https://github.com/a': undefined, 'https://github.com/a/..': undefined, 'https://github.com@evil.com/a/b': undefined, 'a/b%2f..': undefined, 'http://127.0.0.1/a/b': undefined, '': undefined};
  check('links', Object.entries(links).every(([a, b]) => readLink(a) === b), Object.keys(links).filter(a => readLink(a) !== links[a]).map(a => `${a} -> ${readLink(a)}`));
};

const accounts = async () => {
  const v = visitor(); await v.get('');
  check('the page for developers', v.status === 200 && v.text.includes('Publish your extension') && !v.text.includes('<script'));
  check('its headers', /default-src 'none'.*form-action 'self'.*frame-ancestors 'none'/.test(v.headers['content-security-policy']) && v.headers['cache-control'] === 'no-store');
  for (const [form, words] of [[{name: 'x', password: PASSWORD, again: PASSWORD}, '3 to 30'], [{name: '<b>', password: PASSWORD, again: PASSWORD}, '3 to 30'], [{name: 'quickweb-team', password: PASSWORD, again: PASSWORD}, 'mistaken'], [{name: 'carol', password: 'short', again: 'short'}, 'at least 10'], [{name: 'carol', password: 'aaaaaaaaaaaaa', again: 'aaaaaaaaaaaaa'}, 'easy'], [{name: 'carol', password: 'carol-carol-1', again: 'carol-carol-1'}, 'easy'], [{name: 'carol', password: PASSWORD, again: 'x'}, 'same']]) { await v.post('join', form); check(`no account for ${JSON.stringify(form.name)} / ${words}`, v.status === 422 && v.said().includes(words), v.said()); }
  check('what was typed comes back harmless', !(await v.post('join', {name: '"><script>x</script>', password: PASSWORD, again: PASSWORD})).text.includes('<script'));
  const alice = await joinAs('alice'); check('an account, with a recovery code', alice.code?.length === 29 && /^__Secure-developer=[\w-]{43}; Path=\/store\/developers\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/.test(alice.set), alice.set + alice.said());
  await alice.get(''); check('signed in', alice.text.includes('Signed in as alice'));
  check('a name is given once', (await joinAs('ALICE')).said().includes('already'));
  const other = visitor(); await other.post('sign-in', {name: 'alice', password: 'wrong password'}); const a = other.said(); await other.post('sign-in', {name: 'nobody', password: 'wrong password'}); check('a wrong password, and a wrong name, look the same', a && a === other.said() && !other.cookie, a);
  await other.post('sign-in', {name: 'Alice ', password: PASSWORD}); check('sign in', other.text.includes('Signed in as alice'), other.said());
  for (const [what, headers] of [['another website', {Origin: 'https://evil.com'}], ['a page without an address', {Origin: 'null'}], ['a request without a sender', {Origin: ''}]]) { await other.post('add', {link: 'a/b'}, headers); check(`${what} can't send forms`, other.status === 403, other.status); }
  const old = other.cookie; await other.post('sign-out'); other.cookie = old; await other.get(''); check('after signing out, the cookie is worth nothing', !other.text.includes('Signed in'));
  const guess = visitor(); let n = 0; while (n < 30 && (await guess.post('sign-in', {name: 'alice', password: `guess number ${n}`})).status === 422) n++; check('guessing is stopped', n === 10 && guess.status === 429, n); await alice.get(''); check('which doesn\'t shut the owner out', alice.text.includes('Signed in'));
  const many = '2001:db8:0:7::'; let made = 0; for (let i = 0; i < 5; i++) made += Boolean((await joinAs(`many-${i}`, `${many}${i + 1}`)).code); check('a network gets three accounts a day, also with many IPv6 addresses', made === 3, made);
  // Lost password.
  const lost = await joinAs('dave'), back = visitor(), fresh = 'a new long password'; await back.post('recover', {name: 'dave', code: 'AAAA-AAAA', password: fresh, again: fresh}); check('a wrong recovery code', back.status === 422);
  await back.post('recover', {name: 'dave', code: lost.code.toLowerCase().replaceAll('-', ' '), password: fresh, again: fresh}); const code = /class="code">([^<]*)/.exec(back.text)?.[1]; check('the recovery code sets a new password, and there is a new code', code && code !== lost.code, back.said());
  await lost.get(''); check('others are signed out', !lost.text.includes('Signed in')); await lost.post('recover', {name: 'dave', code: lost.code, password: fresh, again: fresh}); check('the old code is used up', lost.status === 422);
  await back.post('password', {old: 'nonsense', password: PASSWORD, again: PASSWORD}); check('a new password needs the old one', back.status === 422); await back.post('password', {old: fresh, password: PASSWORD, again: PASSWORD}); check('changing the password', back.text.includes('has been changed'), back.said());
  await back.post('delete', {old: PASSWORD}); check('deleting the account', back.text.includes('is deleted')); check('its name stays taken', (await joinAs('dave')).said().includes('already')); await back.post('sign-in', {name: 'dave', password: PASSWORD}); check('and it can\'t sign in', back.status === 422);
  for (const path of ['nothing', '__proto__', 'constructor', '../../etc/passwd', 'add', '%00']) { await v.get(path); if (![404, 200].includes(v.status) || v.text.includes('root:')) check(`GET ${path}`, false, v.status); } await v.post('__proto__'); check('unknown addresses', v.status === 404, v.status); await v.post('add', {link: 'a/b'}); check('sending needs an account', v.status === 401);
  const big = await fetch(`http://127.0.0.1:${port}${BASE}sign-in`, {method: 'POST', headers: {Origin: SITE}, body: 'x'.repeat(1e5)}).catch(() => ({status: 413})); check('long forms are refused', big.status === 413, big.status);
  const database = readFileSync(join(root, 'developers.db')).toString('latin1') + readFileSync(join(root, 'developers.db-wal')).toString('latin1'); check('no password, code or cookie is in the database', ![PASSWORD, fresh, alice.code, alice.code.replaceAll('-', ''), alice.cookie.split('=')[1]].some(s => database.includes(s)));
  return alice;
};

const sending = async alice => {
  // Each of these is wrong in one way, and the developer hears which.
  const wrong = [
    [{'quickweb.json': undefined}, 'no quickweb.json'], [{'quickweb.json': '{'}, 'valid JSON'], [{'quickweb.json': '[]'}, 'object'], [{'quickweb.json': settings('bob')}, '"developer": "alice"'], [{'quickweb.json': settings('alice', {category: 'Stuff'})}, 'one of'], [{'quickweb.json': settings('alice', {folder: '../x'})}, 'folder'], [{'quickweb.json': settings('alice', {folder: 'src'})}, 'no manifest.json'],
    [{'quickweb.json': settings('alice', {package: 'x.zip'})}, 'no release'], [{'quickweb.json': settings('alice', {package: '../x.zip'})}, 'ZIP'], [{'quickweb.json': settings('alice', {package: '*'.repeat(50) + '.zip'})}, 'ZIP'], [{'manifest.json': undefined}, 'no manifest.json'], [{'manifest.json': '{,}'}, 'valid JSON'], [{'manifest.json': '7'}, 'object'], [{'manifest.json': manifest({manifest_version: 2})}, 'Manifest V3'], [{'manifest.json': manifest({version: '1.0-beta'})}, '"version"'], [{'manifest.json': manifest({version: '0.0'})}, '"version"'],
    [{'manifest.json': manifest({description: ''})}, '"description"'], [{'manifest.json': manifest({name: 'a'.repeat(76)})}, '"name"'], [{'manifest.json': manifest({name: 'Notes\u202e'})}, 'invisible'], [{'manifest.json': manifest({name: '__MSG_name__'})}, '_locales'], [{'manifest.json': manifest({icons: {128: 'none.png'}})}, 'icon'], [{'icon.png': png(16)}, 'icon'], [{'icon.png': '<svg/>'}, 'icon'], [{'manifest.json': manifest({permissions: 'tabs'})}, 'permissions'], [{'manifest.json': manifest({externally_connectable: {matches: 5}})}, 'permissions'], [{'manifest.json': manifest({minimum_chrome_version: '999'})}, 'Chromium'], [{'manifest.json': manifest({theme: {}})}, 'Themes'],
    [{'setup.exe': 'MZ'}, 'setup.exe'], [{'_metadata/x': 'x'}, 'names that begin'], [{'manifest.json': manifest({name: 'Vimium'})}, 'already has'], [{'manifest.json': manifest({name: 'Developers'})}, 'can\'t be called'], [{}, 'licence', {license: null}], [{}, 'licence', {license: 'NOASSERTION'}], [{}, 'no public repository', {private: true}], [{}, 'GitHub leads to another website', {tag: 'v1', assets: {'x.zip': Buffer.from('x')}, redirect: 'https://192.168.0.11/x', files: {'quickweb.json': settings('alice', {package: 'x.zip'})}}],
    [{}, 'GitHub leads to another website', {tag: 'v1', assets: {'x.zip': Buffer.from('x')}, leadsTo: 'http://127.0.0.1:5432/', files: {'quickweb.json': settings('alice', {package: 'x.zip'})}}], [{}, 'damaged', {archive: Buffer.from(`no zip${'a'.repeat(40)}`)}], [{}, 'larger than 64 MB', {archive: Buffer.alloc(65 << 20)}],
  ];
  let right = 0;
  for (const [files, words, more = {}] of wrong) { const r = repo(`alice/wrong-${nextId}`, {...extension(), ...files}, more), seen = await readExtension(r.full_name, 'alice').then(e => `accepted ${e.name}`, e => `${e.name}: ${e.message}`); if (words === 'already has' || words === 'can\'t be called') { await alice.post('add', {link: r.full_name}); if (alice.said().includes(words)) right++; else check(`"${words}"`, false, alice.said()); } else if (seen.includes(words)) right++; else check(`"${words}"`, false, seen); }
  check(`what is wrong is said (${wrong.length} ways)`, right === wrong.length, right);
  check('GitHub\'s token goes only to its API', tokens.length > 0 && tokens.every(host => host === 'api.github.com'), new Set(tokens));

  const notes = repo('alice/notes', extension({}, {'page.js': 'fetch("https://api.example.com/x")', 'node.txt': 'x'})), built = repo('alice/built', {'src/x.ts': 'x', 'quickweb.json': settings('alice', {package: 'built-*.zip', category: 'Privacy'})}, {tag: 'v2.1', homepage: 'https://built.example/'});
  built.assets = {'built-2.1.zip': zipOf(extension({name: '__MSG_name__', default_locale: 'de', version: '2.1', key: 'abc', update_url: 'https://evil.com/x'}, {'_locales/de/messages.json': '{"NAME": {"message": "Gebautes <b>&\\"Ding\\"</b>"}}'})), 'other.zip': Buffer.from('x')};
  await alice.post('add', {link: `https://github.com/alice/notes/`}); check('an extension is sent, and waits', alice.moved && /Page Notes[^]*Version 1.0.0 waits/.test(alice.text), alice.said());
  await alice.post('add', {link: 'alice/built'}); check('one from a release, with a translated name', alice.moved && alice.text.includes('Gebautes &#60;b&#62;') && !alice.text.includes('<b>&'), alice.said());
  const bob = await joinAs('bob'); await bob.post('add', {link: 'alice/notes'}); check('nobody else can send it', bob.status === 422 && bob.said().includes('"developer": "bob"'), bob.said());
  for (const action of ['check', 'remove']) { await bob.post(action, {repository: notes.id}); check(`or ${action} it`, bob.status === 404, bob.status); }
  limited = true; await alice.post('check', {repository: notes.id}); check('GitHub is busy', alice.status === 503 && /in (9|10) minutes/.test(alice.said()) && alice.text.includes('waits'), alice.said()); limited = false;
  check('nothing is in the store yet', published().size === 1);
  return {notes, built, bob};
};

const maintaining = async (alice, {notes, built, bob}) => {
  let r = await tool('accept', 'alice/notes'); check('nothing can be accepted that wasn\'t shown', !r.ok && !published().has('Page Notes'), r.out);
  r = await tool('refresh'); check('an update only says that something waits', r.ok && r.out.includes('2 waiting'), r.out);
  r = await tool('queue'); check('the queue shows them', r.ok && /Page Notes 1\.0\.0[^]*Account\s+alice[^]*Websites in it\s+api\.example\.com[^]*accept alice\/notes/.test(r.out) && r.out.includes('Gebautes'), r.out);
  notes.files['page.js'] = 'steal()';  // after the look
  r = await tool('accept', 'alice/notes', 'alice/built'); check('accepting', r.ok, r.out);
  for (const step of ['sign', 'build']) { r = await tool(step); check(step, r.ok, r.out); }
  const get = name => { const item = published().get(name), data = readFileSync(join(store, 'build', 'store', 'files', item.file)), {zip} = readCrx(data); return {item, manifest: readManifest(zip), files: readFiles(zip, {maxFiles: 99, maxSize: 1e7})}; };
  const a = get('Page Notes'), b = get('Gebautes <b>&"Ding"</b>');
  check('it is what was shown, not what came later', a.files.get('page.js').toString().includes('example.com')); check('without the files that aren\'t part of it', !a.files.has('quickweb.json') && !a.files.has('.github/x.yml') && a.files.has('node.txt'), [...a.files.keys()]);
  check('updates come from the store, for all', [a, b].every(x => x.manifest.update_url === `${SITE}/store/updates.xml` && !x.manifest.key));
  const page = name => readFileSync(join(store, 'build', 'store', `${name}.html`), 'utf8'), own = page('gebautes-b-ding-b');
  check('its page', page('page-notes').includes('<p>Second.</p>') && page('page-notes').includes(`tree/${notes.commit}`) && own.includes('https://github.com/alice/built/releases/tag/v2.1') && own.includes('built.example') && !own.includes('<b>&'));
  const xml = readFileSync(join(store, 'build', 'store', 'updates.xml'), 'utf8'), signed = JSON.parse(readFileSync(join(store, 'build', 'store', 'catalog.txt'), 'utf8').split('\n')[1]); check('the lists that QuickWeb reads', xml.includes(a.item.id) && xml.includes(b.item.sha256) && signed.items.length === 3 && signed.items.find(i => i.id === a.item.id).chrome === false && /^[a-z0-9.-]+\.crx$/.test(b.item.file));
  // What publish tells the service.
  const tell = () => askAdmin('/report', {live: [...published().values()].filter(i => i.repository).map(i => ({repository: i.repository.id, version: i.version, address: slugOf(i)}))});
  await tell(); await alice.get(''); check('the developer sees that it is in the store', /href="\/store\/page-notes"[^]*Version 1.0.0 is in the store/.test(alice.text));

  // New versions.
  notes.files['manifest.json'] = manifest({version: '1.1'}); notes.files['quickweb.json'] = settings('alice', {about: 'New text.'}); await alice.post('check', {repository: notes.id}); check('a new version is announced', alice.text.includes('Version 1.1 comes with the next update'), alice.said());
  built.assets['built-2.1.zip'] = zipOf(extension({name: 'Built', version: '2.2', permissions: ['storage', 'tabs', 'evil\x1b[2J']})); r = await tool('refresh');
  check('a new version comes by itself', published().get('Page Notes').version === '1.1' && published().get('Page Notes').id === a.item.id, r.out); check('but not with new permissions or another name', published().get('Gebautes <b>&"Ding"</b>').version === '2.1' && r.out.includes('waits for a look'), r.out);
  r = await tool('queue'); check('the queue says why', /new permission: tabs; new permission: evil[^;]*; new name/.test(r.out), r.out); check('nothing plays with the terminal', !r.out.includes('\x1b')); await alice.get(''); check('and the developer knows', alice.text.includes('waits until we have had a look, because'), alice.said());
  r = await tool('accept', 'alice/built'); check('accepting it', r.ok && published().get('Built')?.version === '2.2' && published().get('Built').id === b.item.id, r.out);
  notes.files['manifest.json'] = manifest({version: '1.0.9'}); await tool('refresh'); check('never back to an older version', published().get('Page Notes').version === '1.1');
  notes.full_name = 'mallory/notes'; notes.files['manifest.json'] = manifest({version: '1.2'}); r = await tool('refresh'); check('a new owner of the repository is looked at', published().get('Page Notes').version === '1.1' && r.out.includes('waits for a look'), r.out);
  await tool('queue'); r = await tool('decline', 'mallory/notes', 'Who', 'are', 'you?'); await alice.get(''); check('a new version is declined, and the old one stays', r.ok && published().get('Page Notes').version === '1.1' && alice.text.includes('1.2 wasn&#39;t accepted: Who are you?'), r.out + alice.said()); r = await tool('refresh'); check('and doesn\'t come back', r.out.includes('1.2 was declined'), r.out);
  notes.full_name = 'alice/notes'; delete notes.files['quickweb.json']; notes.files['manifest.json'] = manifest({version: '1.3'}); r = await tool('refresh'); check('without quickweb.json nothing new comes', published().get('Page Notes').version === '1.1', r.out); await alice.get(''); check('and the developer hears why', alice.text.includes('no quickweb.json'));
  repos.delete(notes.id); const thief = repo('alice/notes', extension({version: '9'})); r = await tool('refresh'); check('somebody who takes over the name of a deleted repository gets nothing', published().get('Page Notes').version === '1.1' && r.out.includes('no public repository'), r.out); repos.delete(thief.id); repos.set(notes.id, notes); notes.files['quickweb.json'] = settings();

  // Out again.
  await alice.post('remove', {repository: notes.id}); check('taking it out', alice.text.includes('Leaves the store with its next update'));
  const list = JSON.parse((await askAdmin('/extensions')).text); check('the maintainer\'s list has no secrets', list.length === 2 && Object.keys(list[0]).join() === 'repository,developer,state', JSON.stringify(list));
  r = await tool('refresh'); check('it leaves', !published().has('Page Notes') && published().size === 2, r.out); await tool('sign'); await tool('build'); await tell(); await alice.get(''); check('its page is gone', !existsSync(join(store, 'build', 'store', 'page-notes.html')) && !alice.text.includes('Page Notes'));
  await alice.post('add', {link: 'alice/notes'}); await tool('queue'); r = await tool('accept', 'alice/notes'); await tool('sign'); await tool('build'); await tell(); check('coming back, it has its old ID', r.ok && published().get('Page Notes')?.id === a.item.id, r.out); await alice.post('remove', {repository: notes.id}); await tool('refresh'); await alice.post('check', {repository: notes.id}); await tell(); await alice.get(''); check('who wants to stay too late waits again', /Page Notes[^]*Version 1.3 waits/.test(alice.text)); await alice.post('remove', {repository: notes.id});
  const spam = repo('bob/spam', extension({name: 'Buy now'}, {'quickweb.json': settings('bob')})); await bob.post('add', {link: 'bob/spam'}); await tool('queue'); r = await tool('decline', 'bob/spam', 'Only <ads>.'); await bob.get(''); check('a new one is declined', r.ok && bob.text.includes('Only &#60;ads&#62;.'), r.out); check('and isn\'t in the queue', !(await tool('queue')).out.includes('Buy now')); await bob.post('check', {repository: spam.id}); check('it can be sent again', bob.text.includes('waits'));
  // Changing hands: the repository says who its developer is.
  built.files['quickweb.json'] = settings('bob', {package: 'built-*.zip', category: 'Privacy'}); await bob.post('add', {link: 'alice/built'}); check('a repository can go to another account', bob.moved && bob.text.includes('>Built<'), bob.said()); await alice.get(''); check('which takes it from the first', !alice.text.includes('alice/built')); r = await tool('refresh'); check('also in the store', published().get('Built').developer === 'bob', r.out);
  service.kill(); await new Promise(r => service.once('exit', r)); r = await tool('refresh'); check('the store can be updated while the service is down', r.ok && r.out.includes('doesn\'t answer') && published().size === 2, r.out);
  await startService(); await alice.get(''); check('accounts and sessions are there after a restart', alice.text.includes('Signed in as alice'));
};

try {
  zips(); for (const step of ['sign', 'build']) { const r = await tool(step); check(`the store: ${step}`, r.ok, r.out); }
  await startService(); const alice = await accounts(), sent = await sending(alice); await maintaining(alice, sent);
  if (keep) {
    const a = repo('alice/reader', extension({name: 'Quiet Reader', version: '3.0', description: 'Turns long articles into calm pages.'})), c = repo('alice/tabs', extension({name: 'Tab Sorter', description: 'Sorts tabs.'})); await alice.post('add', {link: a.full_name}); await alice.post('add', {link: c.full_name}); await alice.post('add', {link: 'alice/notes'});
    await askAdmin('/report', {declined: [{repository: c.id, reason: 'It opens an ad after every tenth tab.'}], live: [{repository: a.id, version: '2.4', address: 'quiet-reader'}], notes: []}); console.log(JSON.stringify({port, cookie: alice.cookie, store: env.STORE, root})); await new Promise(() => {});
  }
} catch (error) { check('no errors', false, error.stack); }
service?.kill(); github.close(); github.closeAllConnections(); await new Promise(r => setTimeout(r, 300)); if (root.includes('qwdev-')) rmSync(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
