// The way in for the dashboard, https://dev.zetalon.com: a socket that only the dashboard's user can open. The stores of
// QuickWeb and WinCpp both have this file; change them together.
//
// The dashboard says who is asking by passing on the token of their Zetalon account. Nothing else that it says about them
// counts: this asks zetalon.com itself, and ADMINS decides who may do what the store's owner does.
import {createServer, request} from 'node:http';

// Something the person can put right. The message is for them.
export class Refused extends Error { constructor(message, status = 422) { super(message); this.status = status; } }

// At most `burst` at once, and `perHour` on average, for each key.
export class Limit {
  #buckets = new Map();
  constructor(burst, perHour) { this.burst = burst; this.rate = perHour / 3600000; }
  use(key, message = 'That was too often. Try again later.') {
    const now = Date.now(), old = this.#buckets.get(key), left = old ? Math.min(this.burst, old.left + (now - old.at) * this.rate) : this.burst;
    if (this.#buckets.size > 10000) for (const [name, {at}] of this.#buckets) if ((now - at) * this.rate > this.burst) this.#buckets.delete(name);
    this.#buckets.set(key, {left: left < 1 ? left : left - 1, at: now});
    if (left < 1) throw new Refused(message, 429);
  }
}

const parse = text => { try { return JSON.parse(text); } catch { throw new Refused('That isn\'t right.', 400); } };
async function readBody(stream, limit) {
  const parts = []; let size = 0;
  for await (const part of stream) {
    if ((size += part.length) > limit) throw new Refused('That is too long.', 413);
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

// Gives a function that says whose token it is, or nothing.
function accountsAt(server, client) {
  const known = new Map();
  const userinfo = token => new Promise((resolve, reject) => {
    const fail = error => { console.error(`zetalon.com doesn't answer: ${error.message}`); reject(new Refused('We can\'t reach zetalon.com at the moment, which knows who you are. Try again in a few minutes.', 503)); };
    request(`${server}/account/userinfo`, {headers: {Authorization: `Bearer ${token}`}, agent: false, signal: AbortSignal.timeout(5000)}, async answer => {
      try {
        const text = await readBody(answer, 1 << 16);
        if (answer.statusCode >= 500 || answer.statusCode === 429) throw new Error(`status ${answer.statusCode}`);
        resolve(answer.statusCode === 200 ? JSON.parse(text) : {});
      } catch (error) { fail(error); }
    }).on('error', fail).end();
  });
  // `now`: don't rely on what zetalon.com said within the last minute.
  return async (token, now) => {
    const before = known.get(token);
    if (!now && before?.until > Date.now()) return before.account;
    known.delete(token);
    const {sub, name, aud} = await userinfo(token) ?? {}, id = Number(sub);
    // A token for another project doesn't count here.
    if (aud !== client || !Number.isSafeInteger(id) || id < 1 || typeof name !== 'string') return;
    if (known.size >= 1000) known.delete(known.keys().next().value);
    const account = {id, name};
    known.set(token, {account, until: Date.now() + 60000});
    return account;
  };
}

// mine(account), waiting() and all() give lists of what the dashboard shows. files(form) gives {name, data}. developer and
// owner have what they can do, by name: it gets the form, which has only texts, and the account.
export function openDoor({mine, waiting, all, files, developer, owner}) {
  const accountOf = accountsAt(process.env.ACCOUNTS || 'http://127.0.0.1:3000', process.env.ACCOUNTS_CLIENT || 'zetalon-dev');
  const admins = new Set((process.env.ADMINS || '').split(/[\s,]+/).filter(Boolean).map(Number));

  async function answer(req) {
    const url = new URL(req.url, 'http://door'), token = /^Bearer ([\w-]{20,200})$/.exec(req.headers.authorization ?? '')?.[1];
    const form = url.pathname === '/do' && req.method === 'POST' ? parse(await readBody(req, 16384)) : Object.fromEntries(url.searchParams);
    if (!form || Object.values(form).some(value => typeof value !== 'string' || value.length > 2000)) throw new Refused('That isn\'t right.', 400);
    const what = form.do ?? '', forOwner = url.pathname === '/do' ? Object.hasOwn(owner, what) : ['/waiting', '/all', '/files'].includes(url.pathname);
    const account = token && await accountOf(token, forOwner), admin = Boolean(account) && admins.has(account.id);
    if (!account) throw new Refused('Sign in first.', 401);
    if (forOwner && !admin) throw new Refused('Only the store\'s owner can do that.', 403);
    if (req.method === 'POST' && url.pathname === '/do') {
      const work = forOwner ? owner[what] : Object.hasOwn(developer, what) && developer[what];
      if (!work) throw new Refused('That isn\'t possible.', 404);
      const said = await work(form, account);
      // Who did what. The names come from strangers.
      console.log(`${account.name} (${account.id}): ${what} ${JSON.stringify([form.id || form.link, form.stamp, form.reason].filter(Boolean))}`);
      return {said};
    }
    if (req.method !== 'GET') throw new Refused('That isn\'t possible.', 405);
    if (url.pathname === '/mine') return {items: await mine(account), ...admin && {admin, waiting: (await waiting()).length}};
    if (url.pathname === '/waiting') return {items: await waiting()};
    if (url.pathname === '/all') return {items: await all()};
    if (url.pathname === '/files' && files) return files(form);
    throw new Refused('That isn\'t here.', 404);
  }

  const server = createServer({requestTimeout: 20000}, async (req, res) => {
    let status = 200, out;
    try {
      out = await answer(req);
    } catch (error) {
      status = error.status ?? 500;
      if (!error.status) console.error(error);
      out = {error: error.status ? error.message : 'Something went wrong in the store. Try again later.'};
    }
    const file = Buffer.isBuffer(out.data);
    res.writeHead(status, file ? {'Content-Type': 'application/zip', 'X-Name': encodeURIComponent(out.name)} : {'Content-Type': 'application/json'}).end(file ? out.data : JSON.stringify(out));
  });
  // systemd makes the socket, so it decides who can open it.
  server.listen(process.env.LISTEN_FDS === '1' ? {fd: 3} : process.env.DOOR);
  return server;
}
