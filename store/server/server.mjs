// The part of the store for developers: https://quickweb.zetalon.com/store/developers/. They sign in with their Zetalon
// account, and send the links to their extensions on GitHub. Nothing gets from here into the store by itself: store.mjs, on
// the maintainer's computer, asks for the links, reads GitHub again, and signs. So this service has no key and no passwords. New versions of what is in the store come from update.mjs, which runs as another user.
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {chmodSync, existsSync, rmSync} from 'node:fs';
import {createServer, request} from 'node:http';
import {join} from 'node:path';
import pg from 'pg';
import {Problem, readExtension, readLink, Trouble} from '../github.mjs';
import {slugOf, TAKEN} from '../site.mjs';
import * as pages from './pages.mjs';

const env = (name, otherwise) => process.env[name] || otherwise;
const SITE = env('SITE', 'https://quickweb.zetalon.com'), BASE = '/store/developers/', STORE = env('STORE', '/srv/quickweb-store/store'), MAX_EXTENSIONS = 20;

pg.types.setTypeParser(20, Number);  // BIGINT. GitHub's numbers are far below 2^53.
const pool = new pg.Pool({connectionString: env('DATABASE_URL', 'postgresql://quickweb-developers@/quickweb_developers?host=/var/run/postgresql'), max: 8, connectionTimeoutMillis: 5000, statement_timeout: 10000});
pool.on('error', error => console.error('The database has closed a connection:', error.message));
// PostgreSQL has no zeros in texts.
const on = connection => {
  const all = async (sql, ...values) => (await connection.query(sql, values.map(value => typeof value === 'string' ? value.replaceAll('\0', '\ufffd') : value))).rows;
  return {all, one: async (...ask) => (await all(...ask))[0]};
};
const {all, one} = on(pool);
// For what first looks and then writes: one at a time, and all of it or nothing. Others can read meanwhile.
async function change(work) {
  const connection = await pool.connect(); let broken;
  const lost = error => { broken = error; };
  connection.on('error', lost);  // it also tells whoever asks, but without this it would end the service
  try {
    await connection.query('BEGIN; LOCK TABLE extensions IN EXCLUSIVE MODE');
    const result = await work(on(connection));
    await connection.query('COMMIT');
    return result;
  } catch (error) {
    await connection.query('ROLLBACK').catch(lost);
    throw error;
  } finally {
    connection.off('error', lost);
    connection.release(broken);
  }
}
// repository: GitHub's number for it. account, developer: the number and the name of the Zetalon account.
// state: waiting for the maintainer, declined, live, or leaving (out of the store with its next update).
// version: the newest that was read here. live_version, address, note: what store.mjs says.
await pool.query(`
  CREATE TABLE IF NOT EXISTS extensions (repository BIGINT PRIMARY KEY, repository_name TEXT NOT NULL, account BIGINT NOT NULL, developer TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'declined', 'live', 'leaving')), reason TEXT, live_version TEXT, address TEXT, note TEXT);
  CREATE INDEX IF NOT EXISTS extensions_account ON extensions (account);`);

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
const limits = {check: new Limit(10, 20), checkAll: new Limit(...CHECKS)};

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
const reading = turns(2, 10);

// The Zetalon account (OAuth 2 with PKCE; see account/README.md of zetalon.com). Visitors go to ACCOUNTS, this service asks ACCOUNTS_HERE.
const ACCOUNTS = env('ACCOUNTS', 'https://zetalon.com'), ACCOUNTS_HERE = env('ACCOUNTS_HERE', 'http://127.0.0.1:3000'), CLIENT = 'quickweb-store', RETURN = `${SITE}${BASE}signed-in`;
class Unreachable extends Error { status = 503; }
const askAccounts = (path, {token, form} = {}) => new Promise((resolve, reject) => {
  const fail = error => reject(new Unreachable(`zetalon.com doesn't answer: ${error.message}`));
  const headers = {...token && {Authorization: `Bearer ${token}`}, ...form && {'Content-Type': 'application/x-www-form-urlencoded'}};
  request(`${ACCOUNTS_HERE}/account/${path}`, {method: form ? 'POST' : 'GET', headers, agent: false, signal: AbortSignal.timeout(5000)}, async res => {
    try {
      const text = await readBody(res, 1 << 16);
      if (res.statusCode >= 500 || res.statusCode === 429) throw new Error(`status ${res.statusCode}`);
      resolve({status: res.statusCode, body: (res.statusCode === 200 && text ? JSON.parse(text) : undefined) ?? {}});
    } catch (error) { fail(error); }
  }).on('error', fail).end(form && new URLSearchParams(form).toString());
});

const setCookie = (name, value, seconds) => `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
const readCookie = (req, name, value) => new RegExp(`(?:^|; )${name}=(${value})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
const SESSION = '__Host-developer', SIGNING_IN = '__Host-signing-in', TOKEN = '[\\w-]{20,200}';
const same = (a, b) => { const [x, y] = [a, b].map(text => createHash('sha256').update(text).digest()); return timingSafeEqual(x, y); };

// Whose token it is. zetalon.com is asked again after a minute, so signing out everywhere works here too.
const known = new Map();
async function accountOf(token) {
  if (!token) return;
  const before = known.get(token);
  if (before?.until > Date.now()) return before.account;
  known.delete(token);
  const {status, body} = await askAccounts('userinfo', {token}), id = Number(body.sub);
  // A token for another project doesn't count here.
  if (status !== 200 || body.aud !== CLIENT || !Number.isSafeInteger(id) || id < 1 || typeof body.name !== 'string') return;
  if (known.size >= 1000) known.delete(known.keys().next().value);
  const account = {id, name: body.name};
  known.set(token, {account, until: Date.now() + 60000});
  return account;
}
function startSigningIn() {
  const [state, verifier] = [randomBytes(32), randomBytes(32)].map(bytes => bytes.toString('base64url'));
  const ask = new URLSearchParams({response_type: 'code', client_id: CLIENT, redirect_uri: RETURN, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'});
  return {'Set-Cookie': setCookie(SIGNING_IN, `${state}.${verifier}`, 600), Location: `${ACCOUNTS}/account/authorize?${ask}`};
}
// Gives the headers for somebody who is signed in now, or nothing. The state shows that they began here, in this browser.
async function finishSigningIn(req, query) {
  const [state, verifier] = readCookie(req, SIGNING_IN, '[\\w-]{43}\\.[\\w-]{43}')?.split('.') ?? [], code = query.get('code');
  if (!state || !code || code.length > 200 || !same(state, query.get('state') ?? '')) return;
  const {status, body} = await askAccounts('token', {form: {grant_type: 'authorization_code', client_id: CLIENT, code, code_verifier: verifier}}), token = String(body.access_token);
  if (status !== 200 || !new RegExp(`^${TOKEN}$`).test(token) || !await accountOf(token)) return;
  return {'Set-Cookie': [setCookie(SESSION, token, Math.min(Number(body.expires_in) || 0, 30 * 86400)), setCookie(SIGNING_IN, '', 0)], Location: BASE};
}

const extensionsOf = (account, {all: read} = {all}) => read('SELECT * FROM extensions WHERE account = $1 ORDER BY lower(name), repository', account.id);

// Reads an extension on GitHub, and writes down what there is.
async function check(repository, account) {
  limits.check.use(account.id, 'You have asked GitHub about your extensions very often. Try again in a few minutes.');
  limits.checkAll.use('', 'Many developers are sending extensions at the moment. Try again in ten minutes.');
  const found = await reading(() => readExtension(repository, account.name));
  const slug = slugOf(found), {repository: {id, name}} = found;
  if (!slug || TAKEN.includes(slug)) throw new Refused(`An extension can't be called "${found.name}" here.`);
  await change(async db => {
    const old = await db.one('SELECT * FROM extensions WHERE repository = $1', id);
    if (old?.address !== slug && existsSync(join(STORE, `${slug}.html`))) throw new Refused(`The store already has an extension called "${found.name}".`);
    if (old?.account !== account.id && (await extensionsOf(account, db)).length >= MAX_EXTENSIONS) throw new Refused(`An account can have ${MAX_EXTENSIONS} extensions.`);
    // Whoever is named in the repository now is its developer, even if somebody else was before.
    await db.all(`INSERT INTO extensions (repository, repository_name, account, developer, name, version, state) VALUES ($1, $2, $3, $4, $5, $6, 'waiting')
      ON CONFLICT (repository) DO UPDATE SET repository_name = $2, account = $3, developer = $4, name = $5, version = $6, note = NULL, reason = NULL,
        state = CASE WHEN extensions.state IN ('live', 'leaving') THEN 'live' ELSE 'waiting' END`, id, name, account.id, account.name, found.name, found.version);
  });
}

const text = (form, name) => (form.get(name) ?? '').slice(0, 1000);

// The extension that a form is about, if it is theirs.
async function ownExtension(form, account, db) {
  const repository = Number(text(form, 'repository'));
  const found = Number.isSafeInteger(repository) && await db.one('SELECT * FROM extensions WHERE repository = $1 AND account = $2', repository, account.id);
  if (!found) throw new Refused('That extension isn\'t yours, or isn\'t here any more.', 404);
  return found;
}
// What the forms do. Each gets the form, the account and its token, and may give headers.
const ACTIONS = {
  async add(form, account) {
    const link = readLink(text(form, 'link'));
    if (!link) throw new Refused('That isn\'t a link to a repository on GitHub. It looks like this: https://github.com/you/your-extension');
    await check(link, account);
  },
  async check(form, account) {
    const {repository} = await ownExtension(form, account, {one});
    try {
      await check(repository, account);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      await all('UPDATE extensions SET note = $1 WHERE repository = $2 AND account = $3', error.message, repository, account.id);
    }
  },
  remove: (form, account) => change(async db => {
    const {repository, state} = await ownExtension(form, account, db);
    if (state === 'live' || state === 'leaving') await db.all('UPDATE extensions SET state = \'leaving\' WHERE repository = $1', repository);
    else await db.all('DELETE FROM extensions WHERE repository = $1', repository);
  }),
  async 'sign-out'(form, account, token) {
    known.delete(token);
    await askAccounts('revoke', {form: {token}}).catch(error => console.error(error.message));  // the cookie goes in any case
    return {'Set-Cookie': setCookie(SESSION, '', 0)};
  },
};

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
  const token = readCookie(req, SESSION, TOKEN);
  const send = (status, page, headers = {}) => { const body = pages.write(page, STORE); res.writeHead(status, {'Content-Type': 'text/html; charset=utf-8', ...headers}); res.end(req.method === 'HEAD' ? undefined : body); };
  const go = headers => { res.writeHead(303, {Location: BASE, ...headers}); res.end(); };
  const home = async (account, more = {}) => account ? pages.mine(account, await extensionsOf(account), more) : pages.welcome(more);
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (url.pathname === '/healthz') { await one('SELECT 1'); res.writeHead(200, {'Content-Type': 'text/plain'}); return res.end('ok\n'); }
    if (name === '') return send(200, await home(await accountOf(token)));
    if (name === 'sign-in') return go(startSigningIn());
    if (name === 'signed-in') {
      const done = await finishSigningIn(req, url.searchParams);
      // Somebody who opens the address a second time is signed in already.
      return done || await accountOf(token) ? go(done) : send(422, pages.notSignedIn());
    }
    return send(404, pages.notFound());
  }
  if (req.method !== 'POST') return send(405, pages.notFound(), {Allow: 'GET, HEAD, POST'});
  if (!Object.hasOwn(ACTIONS, name ?? '-')) return send(404, pages.notFound());
  // Other websites can't send our forms.
  if (req.headers.origin !== SITE) return send(403, pages.refused('That didn\'t come from this website.'));
  const form = new URLSearchParams(await readBody(req, 8192)), account = await accountOf(token);
  if (!account) return send(401, pages.welcome({problem: 'Sign in first.'}));
  try {
    go(await ACTIONS[name](form, account, token));
  } catch (error) {
    const status = error.status ?? (error instanceof Problem ? 422 : error instanceof Trouble ? 503 : undefined);
    if (!status) throw error;
    send(status, await home(account, {problem: error.message, link: text(form, 'link'), form: name}));
  }
}
// What went wrong before there was a page to say it on.
function apologise(error, req, res) {
  const refused = error instanceof Refused, away = error instanceof Unreachable;
  if (!refused) console.error(away ? error.message : error);
  if (res.headersSent) return res.destroy();
  const page = pages.refused(refused ? error.message : away ? 'We can\'t reach zetalon.com at the moment, which knows who you are. Try again in a few minutes.' : 'Something went wrong here. Try again later.');
  res.writeHead(refused || away ? error.status : 503, {'Content-Type': 'text/html; charset=utf-8'});
  res.end(req.method === 'HEAD' ? undefined : pages.write(page, STORE));
}

const server = createServer({requestTimeout: 20000, headersTimeout: 10000, maxHeaderSize: 16384}, (req, res) => {
  for (const [name, value] of Object.entries({
    'Content-Security-Policy': 'default-src \'none\'; img-src \'self\'; style-src \'self\'; font-src \'self\'; form-action \'self\'; frame-ancestors \'none\'; base-uri \'none\'',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  })) res.setHeader(name, value);
  answer(req, res).catch(error => apologise(error, req, res)).catch(error => { console.error(error); res.destroy(); });
});
server.maxConnections = 200;
server.listen(Number(env('PORT', 3210)), '127.0.0.1', () => console.log(`Listening on port ${server.address().port}`));

// The door for store.mjs: a file that only the maintainer's user can open. The website doesn't lead there.
const report = ({live, updated = [], notes = [], declined = []}) => change(async db => {
  // From update.mjs: newer versions of what is in the store.
  for (const {repository, version} of updated) await db.all('UPDATE extensions SET live_version = $1 WHERE repository = $2 AND state IN (\'live\', \'leaving\')', version, repository);
  for (const {repository, note} of notes) await db.all('UPDATE extensions SET note = $1 WHERE repository = $2', note, repository);
  for (const {repository, reason} of declined) await db.all('UPDATE extensions SET state = \'declined\', reason = $1, note = NULL, live_version = NULL, address = NULL WHERE repository = $2', reason, repository);
  if (!live) return;
  for (const {repository, version, address} of live) await db.all('UPDATE extensions SET state = CASE state WHEN \'leaving\' THEN state ELSE \'live\' END, reason = NULL, live_version = $1, address = $2 WHERE repository = $3', version, address, repository);
  const left = live.map(item => item.repository);
  await db.all('DELETE FROM extensions WHERE state = \'leaving\' AND repository <> ALL ($1::bigint[])', left);
  // Its developer changed their mind too late.
  await db.all('UPDATE extensions SET state = \'waiting\', live_version = NULL, address = NULL WHERE state = \'live\' AND repository <> ALL ($1::bigint[])', left);
});
const ADMIN = env('ADMIN', '/run/quickweb-developers/admin.sock');
const admin = createServer(async (req, res) => {
  try {
    let result = {};
    if (req.method === 'GET' && req.url === '/extensions') result = (await all('SELECT * FROM extensions ORDER BY repository')).map(e => ({repository: {id: e.repository, name: e.repository_name}, developer: e.developer, state: e.state}));
    else if (req.method === 'POST' && req.url === '/report') await report(JSON.parse(await readBody(req, 1 << 24)));
    else throw new Error('Unknown request');
    res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(result));
  } catch (error) { res.writeHead(400).end(error.message); }
});
if (process.platform !== 'win32') rmSync(ADMIN, {force: true});
admin.listen(ADMIN, () => { if (process.platform !== 'win32') chmodSync(ADMIN, 0o660); });

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { admin.close(); server.close(() => pool.end().finally(() => process.exit(0))); server.closeIdleConnections(); setTimeout(() => process.exit(0), 5000).unref(); });
