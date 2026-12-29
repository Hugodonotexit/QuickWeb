// The part of the store for developers: https://quickweb.zetalon.com/store/developers/. They have an account here, and
// send the links to their extensions on GitHub. Nothing gets from here into the store by itself: store.mjs, on the
// maintainer's computer, asks for the links, reads GitHub again, and signs. So this service has no key.
import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {chmodSync, existsSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {isIPv6} from 'node:net';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {promisify} from 'node:util';
import {Problem, readExtension, readLink, Trouble} from '../github.mjs';
import {slugOf, TAKEN} from '../site.mjs';
import * as pages from './pages.mjs';

const env = (name, otherwise) => process.env[name] || otherwise;
const SITE = env('SITE', 'https://quickweb.zetalon.com'), BASE = '/store/developers/', STORE = env('STORE', '/srv/quickweb-store/store');
const MAX_ACCOUNTS = Number(env('MAX_ACCOUNTS', 2000)), MAX_EXTENSIONS = 20, SESSION_DAYS = 30, DAY = 86400000;

const db = new DatabaseSync(env('DATABASE', '/var/lib/quickweb-developers/developers.db'));
db.exec(`
  PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
  -- An account without a password has been deleted. Its name is never given to anybody else, as repositories may still have it.
  CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, password TEXT, recovery TEXT, created INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account INTEGER NOT NULL REFERENCES accounts, expires INTEGER NOT NULL) STRICT;
  -- repository: GitHub's number for it. state: waiting for the maintainer, declined, live, or leaving (out of the store with its next update).
  -- version: the newest that was read here. live_version, address, note: what store.mjs says.
  CREATE TABLE IF NOT EXISTS extensions (repository INTEGER PRIMARY KEY, repository_name TEXT NOT NULL, account INTEGER NOT NULL REFERENCES accounts, name TEXT NOT NULL, version TEXT NOT NULL,
    state TEXT NOT NULL, reason TEXT, live_version TEXT, address TEXT, note TEXT, checked INTEGER NOT NULL) STRICT;`);
const statements = new Map();
const query = sql => statements.get(sql) ?? statements.set(sql, db.prepare(sql)).get(sql);
const all = (sql, ...values) => query(sql).all(...values), one = (sql, ...values) => query(sql).get(...values), run = (sql, ...values) => query(sql).run(...values);

// Something the visitor can put right. The message is for them.
class Refused extends Error { constructor(message, status = 422) { super(message); this.status = status; } }

// At most `burst` at once, and `perHour` on average, for each key.
class Limit {
  #buckets = new Map();
  constructor(burst, perHour) { this.burst = burst; this.rate = perHour / 3600000; }
  use(key, message = 'That was too often. Try again later.') {
    const now = Date.now(), old = this.#buckets.get(key), left = old ? Math.min(this.burst, old.left + (now - old.at) * this.rate) : this.burst;
    if (this.#buckets.size > 10000) for (const [name, {at}] of this.#buckets) if ((now - at) * this.rate > this.burst) this.#buckets.delete(name);
    this.#buckets.set(key, {left: left < 1 ? left : left - 1, at: now});
    if (left < 1) throw new Refused(message, 429);
  }
}
// GitHub answers 60 questions an hour for each address, or 5000 with a token. A check takes three, and store.mjs may ask from the same address.
const CHECKS = process.env.GITHUB_TOKEN ? [40, 600] : [6, 10];
const limits = {join: new Limit(3, 1 / 8), signIn: new Limit(10, 40), signInFrom: new Limit(30, 120), check: new Limit(10, 20), checkAll: new Limit(...CHECKS)};

// Lets a few in at a time, and some more wait.
const turns = (atOnce, waiting) => {
  let busy = 0; const queue = [];
  return async work => {
    if (busy >= atOnce) {
      if (queue.length >= waiting) throw new Refused('Many others are here at the moment. Try again in a minute.', 503);
      await new Promise(resolve => queue.push(resolve));  // its turn is handed over
    } else {
      busy++;
    }
    try { return await work(); } finally { if (queue.length) queue.shift()(); else busy--; }
  };
};
const hashing = turns(2, 20), reading = turns(2, 10);

const derive = (password, salt) => hashing(() => promisify(scrypt)(password.normalize('NFKC'), salt, 32, {N: 32768, r: 8, p: 3, maxmem: 64 << 20}));
const hashPassword = async password => { const salt = randomBytes(16); return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`; };
async function isPassword(password, stored) {
  // Takes as long for an account that doesn't exist.
  const [salt, hash] = (stored ?? `${'A'.repeat(22)}==:${'A'.repeat(43)}=`).split(':').map(part => Buffer.from(part, 'base64'));
  return timingSafeEqual(await derive(password, salt), hash) && Boolean(stored);
}
const digest = text => createHash('sha256').update(text).digest('base64');
const readRecovery = text => text.toUpperCase().replace(/[^A-Z2-7]/g, '');
const newRecovery = () => [...randomBytes(24)].map(byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[byte & 31]).join('').match(/.{4}/g).join('-');

const NAME = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
function checkNewPassword(password, again, name) {
  if (password.length < 10 || password.length > 200) throw new Refused('The password has to have at least 10 characters.');
  if (new Set(password).size < 5 || password.toLowerCase().includes(name)) throw new Refused('That password is too easy to guess.');
  if (password !== again) throw new Refused('The two passwords aren\'t the same.');
}

const COOKIE = '__Secure-developer';
const cookie = (value, days) => `${COOKIE}=${value}; Path=${BASE}; Max-Age=${days * 86400}; Secure; HttpOnly; SameSite=Lax`;
function startSession(account) {
  const token = randomBytes(32).toString('base64url');
  run('DELETE FROM sessions WHERE expires < ?', Date.now());
  run('INSERT INTO sessions VALUES (?, ?, ?)', digest(token), account, Date.now() + SESSION_DAYS * DAY);
  return cookie(token, SESSION_DAYS);
}
const readSession = req => new RegExp(`(?:^|; )${COOKIE}=([\\w-]{43})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
const accountOf = token => token && one('SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account WHERE s.token = ? AND s.expires > ? AND a.password IS NOT NULL', digest(token), Date.now());

const extensionsOf = account => all('SELECT * FROM extensions WHERE account = ? ORDER BY name COLLATE NOCASE', account.id);

// Reads an extension on GitHub, and writes down what there is.
async function check(repository, account) {
  limits.check.use(account.id, 'You have asked GitHub about your extensions very often. Try again in a few minutes.');
  limits.checkAll.use('', 'Many developers are sending extensions at the moment. Try again in ten minutes.');
  const found = await reading(() => readExtension(repository, account.name));
  const old = one('SELECT * FROM extensions WHERE repository = ?', found.repository.id), slug = slugOf(found);
  if (!slug || TAKEN.includes(slug)) throw new Refused(`An extension can't be called "${found.name}" here.`);
  if (old?.address !== slug && existsSync(join(STORE, `${slug}.html`))) throw new Refused(`The store already has an extension called "${found.name}".`);
  if (old?.account !== account.id && extensionsOf(account).length >= MAX_EXTENSIONS) throw new Refused(`An account can have ${MAX_EXTENSIONS} extensions.`);
  // Whoever is named in the repository now is its developer, even if somebody else was before.
  run(`INSERT INTO extensions VALUES (?1, ?2, ?3, ?4, ?5, 'waiting', NULL, NULL, NULL, NULL, ?6) ON CONFLICT (repository) DO UPDATE SET repository_name = ?2, account = ?3, name = ?4, version = ?5, note = NULL, reason = NULL, checked = ?6,
    state = CASE WHEN state IN ('live', 'leaving') THEN 'live' ELSE 'waiting' END`, found.repository.id, found.repository.name, account.id, found.name, found.version, Date.now());
}

// A customer has all the IPv6 addresses of a /64.
function network(ip) {
  if (!isIPv6(ip) || ip.includes('.')) return ip;
  const [start, end] = ip.split('::').map(part => part.split(':').filter(Boolean));
  return (end ? [...start, ...Array(8 - start.length - end.length).fill('0'), ...end] : start).slice(0, 4).map(part => part.replace(/^0+(?=.)/, '')).join(':');
}
const text = (form, name) => (form.get(name) ?? '').slice(0, 1000);

// Each gets the form, the account and the address of the visitor, and gives where to go next, or a page.
const OPEN = {
  async join(form, _, ip) {
    const name = text(form, 'name').trim().toLowerCase(), password = text(form, 'password');
    if (!NAME.test(name) || name.includes('--')) throw new Refused('The name has to have 3 to 30 characters: letters from a to z, digits and hyphens.');
    if (name.includes('quickweb')) throw new Refused('That name could be mistaken for us. Choose another one.');
    checkNewPassword(password, text(form, 'again'), name);
    if (one('SELECT 1 FROM accounts WHERE name = ?', name)) throw new Refused('Somebody has this name already. Choose another one.');
    if (one('SELECT count(*) AS n FROM accounts').n >= MAX_ACCOUNTS) throw new Refused('We can\'t take new accounts at the moment.', 503);
    limits.join.use(ip, 'There were several new accounts from your network today. Try again tomorrow.');
    const recovery = newRecovery(), hash = await hashPassword(password);
    const {changes, lastInsertRowid} = run('INSERT INTO accounts (name, password, recovery, created) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', name, hash, digest(readRecovery(recovery)), Date.now());
    if (!changes) throw new Refused('Somebody has this name already. Choose another one.');
    return {page: pages.recovery({name}, recovery), cookie: startSession(lastInsertRowid)};
  },
  async 'sign-in'(form, _, ip) {
    const name = text(form, 'name').trim().toLowerCase();
    limits.signInFrom.use(ip); limits.signIn.use(`${name} ${ip}`);
    const account = one('SELECT * FROM accounts WHERE name = ?', name);
    if (!await isPassword(text(form, 'password'), account?.password)) throw new Refused('The name or the password isn\'t right.');
    return {to: '', cookie: startSession(account.id)};
  },
  async recover(form, _, ip) {
    const name = text(form, 'name').trim().toLowerCase(), password = text(form, 'password');
    limits.signInFrom.use(ip); limits.signIn.use(`${name} ${ip}`);
    const account = one('SELECT * FROM accounts WHERE name = ? AND password IS NOT NULL', name), given = Buffer.from(digest(readRecovery(text(form, 'code'))));
    if (!account || !timingSafeEqual(given, Buffer.from(account.recovery))) throw new Refused('The name or the recovery code isn\'t right.');
    checkNewPassword(password, text(form, 'again'), name);
    const recovery = newRecovery(), hash = await hashPassword(password);
    // Only once with each code, even if two come at the same time.
    if (!run('UPDATE accounts SET password = ?, recovery = ? WHERE id = ? AND recovery = ?', hash, digest(readRecovery(recovery)), account.id, account.recovery).changes) throw new Refused('The name or the recovery code isn\'t right.');
    run('DELETE FROM sessions WHERE account = ?', account.id);
    return {page: pages.recovery(account, recovery), cookie: startSession(account.id)};
  },
};
const ownExtension = (form, account) => one('SELECT * FROM extensions WHERE repository = ? AND account = ?', Number(text(form, 'repository')) || 0, account.id) ?? (() => { throw new Refused('That extension isn\'t yours, or isn\'t here any more.', 404); })();
const SIGNED_IN = {
  async add(form, account) {
    const link = readLink(text(form, 'link'));
    if (!link) throw new Refused('That isn\'t a link to a repository on GitHub. It looks like this: https://github.com/you/your-extension');
    await check(link, account);
    return {to: ''};
  },
  async check(form, account) {
    const {repository} = ownExtension(form, account);
    try {
      await check(repository, account);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      run('UPDATE extensions SET note = ?, checked = ? WHERE repository = ?', error.message, Date.now(), repository);
    }
    return {to: ''};
  },
  async remove(form, account) {
    const {repository, state} = ownExtension(form, account);
    if (state === 'live' || state === 'leaving') run('UPDATE extensions SET state = \'leaving\' WHERE repository = ?', repository);
    else run('DELETE FROM extensions WHERE repository = ?', repository);
    return {to: ''};
  },
  async password(form, account, ip) {
    limits.signIn.use(`${account.name} ${ip}`);
    if (!await isPassword(text(form, 'old'), account.password)) throw new Refused('Your password isn\'t right.');
    checkNewPassword(text(form, 'password'), text(form, 'again'), account.name);
    run('UPDATE accounts SET password = ? WHERE id = ?', await hashPassword(text(form, 'password')), account.id);
    run('DELETE FROM sessions WHERE account = ?', account.id);
    return {to: 'account?changed', cookie: startSession(account.id)};
  },
  async delete(form, account, ip) {
    limits.signIn.use(`${account.name} ${ip}`);
    if (!await isPassword(text(form, 'old'), account.password)) throw new Refused('Your password isn\'t right.');
    run('DELETE FROM sessions WHERE account = ?', account.id);
    run('UPDATE extensions SET state = \'leaving\' WHERE account = ? AND state = \'live\'', account.id);
    run('DELETE FROM extensions WHERE account = ? AND state NOT IN (\'live\', \'leaving\')', account.id);
    run('UPDATE accounts SET password = NULL, recovery = NULL WHERE id = ?', account.id);
    return {page: pages.deleted(), cookie: cookie('', 0)};
  },
  async 'sign-out'(form, account, ip, token) {
    run('DELETE FROM sessions WHERE token = ?', digest(token));
    return {to: '', cookie: cookie('', 0)};
  },
};
// The page that a form is on, to show it again with what went wrong.
const pageOf = {
  '': (account, more) => account ? pages.mine(account, extensionsOf(account), more) : pages.welcome(more),
  join: (account, more) => pages.join(more), 'sign-in': (account, more) => pages.signIn(more), recover: (account, more) => pages.recover(more),
  account: (account, more) => account ? pages.account(account, more) : pages.signIn(more),
};
const formOn = {add: '', check: '', remove: '', password: 'account', delete: 'account'};

async function readBody(req, limit) {
  const parts = []; let size = 0;
  for await (const part of req) {
    if ((size += part.length) > limit) throw new Refused('That is too long.', 413);
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

async function answer(req, res) {
  if (!URL.canParse(req.url, SITE)) return res.writeHead(400).end();
  const url = new URL(req.url, SITE), name = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) : undefined;
  const token = readSession(req), send = (status, page, headers = {}) => { res.writeHead(status, {'Content-Type': 'text/html; charset=utf-8', ...headers}); res.end(req.method === 'HEAD' ? undefined : pages.write(page, STORE)); };
  let account = accountOf(token);
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (url.pathname === '/healthz') { res.writeHead(200, {'Content-Type': 'text/plain'}); return res.end('ok\n'); }
    return Object.hasOwn(pageOf, name ?? '-') ? send(200, pageOf[name](account, {changed: url.searchParams.has('changed')})) : send(404, pages.notFound());
  }
  if (req.method !== 'POST') return send(405, pages.notFound(), {Allow: 'GET, HEAD, POST'});
  const action = Object.hasOwn(OPEN, name ?? '-') ? OPEN[name] : Object.hasOwn(SIGNED_IN, name ?? '-') ? SIGNED_IN[name] : undefined;
  if (!action) return send(404, pages.notFound());
  // Other websites can't send our forms.
  if (req.headers.origin !== SITE) return send(403, pages.refused('That didn\'t come from this website.'));
  let form = new URLSearchParams();
  try {
    form = new URLSearchParams(await readBody(req, 8192));
    if (action === SIGNED_IN[name] && !account) return send(401, pages.signIn({problem: 'Sign in first.'}));
    const result = await action(form, account, network(String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress)), token);
    const headers = result.cookie ? {'Set-Cookie': result.cookie} : {};
    if (result.page) return send(200, result.page, headers);
    res.writeHead(303, {...headers, Location: BASE + result.to});
    res.end();
  } catch (error) {
    const known = error instanceof Refused || error instanceof Problem || error instanceof Trouble;
    if (!known) console.error(error);
    const more = {problem: known ? error.message : 'Something went wrong here. Try again later.', name: text(form, 'name'), link: text(form, 'link'), form: name};
    send(error.status ?? (error instanceof Problem ? 422 : error instanceof Trouble ? 503 : 500), pageOf[formOn[name] ?? name]?.(account, more) ?? pages.refused(more.problem));
  }
}

const server = createServer({requestTimeout: 20000, headersTimeout: 10000, maxHeaderSize: 16384}, (req, res) => {
  for (const [name, value] of Object.entries({
    'Content-Security-Policy': 'default-src \'none\'; img-src \'self\'; style-src \'self\'; font-src \'self\'; form-action \'self\'; frame-ancestors \'none\'; base-uri \'none\'',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  })) res.setHeader(name, value);
  answer(req, res).catch(error => { console.error(error); if (!res.headersSent) res.writeHead(500); res.end(); });
});
server.maxConnections = 200;
server.listen(Number(env('PORT', 3210)), '127.0.0.1', () => console.log(`Listening on port ${server.address().port}`));

// The door for store.mjs: a file that only the maintainer's user can open. The website doesn't lead there.
function report({live, notes = [], declined = []}) {
  for (const {repository, note} of notes) run('UPDATE extensions SET note = ? WHERE repository = ?', note, repository);
  for (const {repository, reason} of declined) run('UPDATE extensions SET state = \'declined\', reason = ?, note = NULL, live_version = NULL, address = NULL WHERE repository = ?', reason, repository);
  if (!live) return;
  for (const {repository, version, address} of live) run('UPDATE extensions SET state = CASE state WHEN \'leaving\' THEN state ELSE \'live\' END, reason = NULL, live_version = ?, address = ? WHERE repository = ?', version, address, repository);
  const gone = all('SELECT repository, state FROM extensions WHERE state IN (\'leaving\', \'live\')').filter(({repository}) => !live.some(item => item.repository === repository));
  for (const {repository, state} of gone) {
    if (state === 'leaving') run('DELETE FROM extensions WHERE repository = ?', repository);
    // Its developer changed their mind too late.
    else run('UPDATE extensions SET state = \'waiting\', live_version = NULL, address = NULL WHERE repository = ?', repository);
  }
}
const ADMIN = env('ADMIN', '/run/quickweb-developers/admin.sock');
const admin = createServer(async (req, res) => {
  try {
    let result = {};
    if (req.method === 'GET' && req.url === '/extensions') result = all('SELECT e.*, a.name AS developer FROM extensions e JOIN accounts a ON a.id = e.account').map(e => ({repository: {id: e.repository, name: e.repository_name}, developer: e.developer, state: e.state}));
    else if (req.method === 'POST' && req.url === '/report') report(JSON.parse(await readBody(req, 1 << 24)));
    else throw new Error('Unknown request');
    res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(result));
  } catch (error) { res.writeHead(400).end(error.message); }
});
if (process.platform !== 'win32') rmSync(ADMIN, {force: true});
admin.listen(ADMIN, () => { if (process.platform !== 'win32') chmodSync(ADMIN, 0o660); });

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { admin.close(); server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 5000).unref(); });
