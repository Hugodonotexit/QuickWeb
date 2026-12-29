// The extensions in the store: those that developers have sent, and the copies in catalog.json. Keeps them in PostgreSQL,
// decides what gets into the store and what waits for its owner, and tells the dashboard about it.
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import pg from 'pg';
import {isNewer, permissionsOf, Problem, readExtension, readLink, Trouble} from '../github.mjs';
import {abilitiesOf, slugOf, TAKEN} from '../site.mjs';
import {lookAt, pack, reasonsToLook, stampOf} from '../updates.mjs';
import {newestCopy} from './copies.mjs';
import {Limit, Refused} from './door.mjs';

const DAY = 86400000, MAX_EXTENSIONS = 20, MAX_WAITING = 40, SITE = 'https://quickweb.zetalon.com/store/';
// GitHub answers 60 questions an hour for each address, or 5000 with a token. Reading an extension takes three. Half is
// for what developers ask for, half for the daily look at everything.
const CHECKS = process.env.GITHUB_TOKEN ? [40, 600] : [6, 10];
export const PAUSE = process.env.GITHUB_TOKEN ? 10000 : 360000;

pg.types.setTypeParser(20, Number);  // BIGINT. GitHub's numbers are far below 2^53.
// Names and the like come from strangers.
const say = text => console.log(String(text).replace(/[^\P{C}]/gu, '?'));

// Lets `atOnce` in at a time, and some more wait.
function turns(atOnce, waiting) {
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
}

export class Extensions {
  #reading = turns(2, 10);
  #alone = turns(1, Infinity);  // whatever changes something
  #limits = {account: new Limit(10, 20), all: new Limit(...CHECKS)};

  // `copies`: the list in catalog.json.
  constructor({database, shelf, state, copies}) {
    this.shelf = shelf; this.copies = copies;
    this.review = join(state, 'review');
    mkdirSync(this.review, {recursive: true, mode: 0o700});
    this.pool = new pg.Pool({connectionString: database, max: 8, connectionTimeoutMillis: 5000, statement_timeout: 10000});
    this.pool.on('error', error => console.error('The database has closed a connection:', error.message));
  }
  // PostgreSQL has no zeros in texts. The columns of type JSON keep them as they are written there.
  #ask = async (sql, ...values) => (await this.pool.query(sql, values.map(value => typeof value === 'string' ? value.replaceAll('\0', '\ufffd') : value))).rows;

  // repository: GitHub's number for it. account, developer: the number and the name of the Zetalon account.
  // live: what was let in last, with its package. next: a newer version that waits, `for` the owner or the developer.
  // It is in the store if there is a live version, its developer hasn't taken it out, and the owner hasn't removed it.
  async open() {
    await this.#ask(`CREATE TABLE IF NOT EXISTS extensions (repository BIGINT PRIMARY KEY, repository_name TEXT NOT NULL, account BIGINT NOT NULL, developer TEXT NOT NULL,
      automatic BOOLEAN NOT NULL DEFAULT TRUE, live JSON, next JSON, declined JSON, note TEXT, taken_out BOOLEAN NOT NULL DEFAULT FALSE, removed TEXT, checked_at TIMESTAMPTZ NOT NULL DEFAULT now(), added_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await this.#ask('CREATE TABLE IF NOT EXISTS copies (id TEXT PRIMARY KEY, package JSON NOT NULL, checked_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    // What waits is a file too.
    const waiting = new Set((await this.#rows()).filter(row => row.next).map(row => `${row.repository}.zip`));
    for (const name of readdirSync(this.review)) if (!waiting.has(name)) rmSync(join(this.review, name));
  }
  #rows = () => this.#ask('SELECT * FROM extensions ORDER BY added_at, repository');
  #row = async id => (await this.#ask('SELECT * FROM extensions WHERE repository = $1', id))[0];
  async #set(row, changes) {
    const names = Object.keys(changes);
    await this.#ask(`UPDATE extensions SET ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')} WHERE repository = $1`, row.repository,
        ...names.map(name => changes[name] && typeof changes[name] === 'object' && !(changes[name] instanceof Date) ? JSON.stringify(changes[name]) : changes[name]));
    if ('next' in changes && !changes.next) rmSync(this.#zipOf(row), {force: true});
    Object.assign(row, changes);
  }
  #zipOf = row => join(this.review, `${row.repository}.zip`);
  #inStore = row => Boolean(row.live) && !row.taken_out && row.removed === null;

  // ---- the website ----

  async #publish() {
    const rows = await this.#rows(), copies = new Map((await this.#ask('SELECT id, package FROM copies')).map(row => [row.id, row.package]));
    const items = [...this.copies.filter(item => copies.has(item.id)).map(item => ({...item, ...copies.get(item.id)})), ...rows.filter(this.#inStore).map(row => row.live)];
    this.shelf.publish(items, rows.filter(row => row.live).map(row => row.live));
  }
  publish = () => this.#alone(() => this.#publish());

  // Gets the copies that nobody has looked at for a day from the Chrome Web Store. Gives whether all is well.
  async refreshCopies(older = DAY) {
    const known = new Map((await this.#ask('SELECT * FROM copies')).map(row => [row.id, row])); let changed = false, bad = 0;
    for (const item of this.copies) {
      const old = known.get(item.id);
      if (old && Date.now() - old.checked_at < older) continue;
      try {
        const found = await newestCopy(item.id, old?.package.url);
        if (found) {
          await this.#alone(async () => {  // publishing throws away what isn't in the database
            const entry = {...this.shelf.put(item, found.version, found.data), chrome: true, url: found.url};
            await this.#ask('INSERT INTO copies (id, package) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET package = $2', item.id, JSON.stringify(entry));
          });
          changed = true;
          if (old?.package.version !== found.version) say(`${item.name}: ${old ? `${old.package.version} -> ` : ''}${found.version}`);
        }
        await this.#ask('UPDATE copies SET checked_at = now() WHERE id = $1', item.id);
      } catch (error) { bad++; say(`${item.name}: ${error.message}`); }
    }
    if (changed) await this.publish();
    return !bad;
  }

  // ---- versions ----

  // Whether the store can have it under this name.
  async #checkName(extension) {
    const slug = slugOf(extension), id = extension.repository.id;
    if (!slug || TAKEN.includes(slug)) throw new Problem(`An extension can't be called "${extension.name}" here.`);
    const others = [...this.copies, ...(await this.#rows()).filter(row => row.repository !== id).flatMap(row => [row.live, row.next]).filter(Boolean)];
    if (others.some(other => slugOf(other) === slug)) throw new Problem(`The store already has an extension called "${extension.name}".`);
  }

  async #letIn(row, extension, zip) {
    await this.#checkName(extension);
    const {files, manifest, look, count, can, permissions, reasons, stars, created, for: who, stamp, at, ...about} = extension;
    const live = {...about, ...this.shelf.putZip(extension, extension.version, zip, row.repository, !row.live)};
    if (row.live && row.live.id !== live.id) throw new Error(`The key of ${live.name} is the wrong one.`);
    say(`${live.name}: ${row.live ? `${row.live.version} -> ` : ''}${live.version}`);
    await this.#set(row, {live, next: null, declined: null, note: null});
    await this.#publish();
  }

  // What was read on GitHub gets into the store, or waits.
  async #settle(row, extension) {
    const {files, manifest, ...about} = extension, {live} = row, stamp = stampOf(extension);
    let note = null;
    try { await this.#checkName(extension); } catch (error) { note = error.message; }
    await this.#set(row, {note, repository_name: extension.repository.name, checked_at: new Date()});
    if (note) return;
    if (live && !isNewer(about.version, live.version)) {
      // These don't change what the extension does, so they don't need a new version.
      const {about: text, category, homepage, license, developer} = about, changed = {...live, about: text, category, homepage, license, developer};
      const same = JSON.stringify(changed) === JSON.stringify(live);
      if (row.next || !same) await this.#set(row, {next: null, live: changed});
      if (!same) await this.#publish();
      return;
    }
    if (row.declined?.stamp === stamp) return;
    const reasons = live ? reasonsToLook(extension, live, this.shelf.factsOf(live).manifest) : ['new in the store'];
    if (!reasons.length && row.automatic) return this.#letIn(row, extension, pack(extension));
    if (row.next?.stamp === stamp) return;
    // Keeps what was read: that is then what gets into the store, whatever happens on GitHub meanwhile.
    writeFileSync(this.#zipOf(row), pack(extension), {mode: 0o600});
    await this.#set(row, {next: {...about, stamp, reasons, for: reasons.length ? 'owner' : 'developer', look: lookAt(files), count: files.size, can: abilitiesOf(manifest), permissions: [...permissionsOf(manifest)], at: Date.now()}, declined: null});
  }

  // Reads GitHub for somebody who waits for the answer.
  #read(repository, account) {
    this.#limits.account.use(account.id, 'You have asked GitHub about your extensions very often. Try again in a few minutes.');
    this.#limits.all.use('', 'Many developers are sending extensions at the moment. Try again in ten minutes.');
    return this.#reading(() => readExtension(repository, account.name));
  }

  // Looks for a new version of the one that nobody has looked at for the longest time, if that is a day.
  async refreshOne(older = DAY) {
    const [next] = await this.#ask('SELECT * FROM extensions WHERE live IS NOT NULL AND NOT taken_out AND removed IS NULL AND checked_at <= $1 ORDER BY checked_at LIMIT 1', new Date(Date.now() - older));
    if (!next) return false;
    let extension, note = null;
    try {
      extension = await this.#reading(() => readExtension(next.repository, next.developer));
    } catch (error) {
      if (error instanceof Problem) note = error.message; else if (!(error instanceof Trouble) && !(error instanceof Refused)) console.error(error);
      say(`${next.live.name}: ${error.message}`);
    }
    await this.#alone(async () => {
      const row = await this.#row(next.repository);
      if (!row || !this.#inStore(row) || row.account !== next.account) return;  // changed meanwhile
      if (extension) {
        try { return await this.#settle(row, extension); } catch (error) { console.error(error); }
      }
      await this.#set(row, {checked_at: new Date(), ...note && {note}});
    });
    return true;
  }

  // ---- for the dashboard ----

  // The extension that a form is about.
  async #find({id}, account) {
    const row = /^\d{1,15}$/.test(id ?? '') && await this.#row(Number(id));
    if (!row || account && row.account !== account.id) throw new Refused('That extension isn\'t yours, or isn\'t here any more.', 404);
    return row;
  }
  // What waits, if it is still what the person has looked at.
  #waiting(row, stamp, who) {
    if (!row.next || row.next.stamp !== stamp || row.next.for !== who) throw new Refused('That version doesn\'t wait any more, or there is a newer one. Look at it again.', 409);
    return row.next;
  }
  #change = work => (form, account) => this.#alone(() => work(form, account));

  developer = {
    add: async ({link}, account) => {
      const repository = readLink(link ?? '');
      if (!repository) throw new Refused('That isn\'t a link to a repository on GitHub. It looks like this: https://github.com/you/your-extension');
      const extension = await this.#read(repository, account), {repository: {id, name}} = extension;
      await this.#alone(async () => {
        let row = await this.#row(id);
        if (row && row.removed !== null) throw new Refused(`We took ${extension.name} out of the store: ${row.removed}`);
        await this.#checkName(extension);
        const rows = await this.#rows();
        if (row?.account !== account.id && rows.filter(other => other.account === account.id).length >= MAX_EXTENSIONS) throw new Refused(`An account can have ${MAX_EXTENSIONS} extensions.`);
        if (!row && rows.filter(other => !other.live && other.next).length >= MAX_WAITING) throw new Refused('Very many extensions wait for a look at the moment. Try again in a few days.', 503);
        // Whoever is named in the repository now is its developer, even if somebody else was before.
        await this.#ask(`INSERT INTO extensions (repository, repository_name, account, developer) VALUES ($1, $2, $3, $4)
          ON CONFLICT (repository) DO UPDATE SET account = $3, developer = $4`, id, name, account.id, account.name);
        row = await this.#row(id);
        const back = row.taken_out;
        if (back) await this.#set(row, {taken_out: false});
        await this.#settle(row, extension);
        if (back) await this.#publish();
      });
    },
    check: async (form, account) => {
      const {repository, taken_out, removed} = await this.#find(form, account);
      if (taken_out || removed !== null) throw new Refused('It isn\'t in the store.');
      let extension;
      try { extension = await this.#read(repository, account); } catch (error) {
        if (!(error instanceof Problem)) throw error;
        await this.#ask('UPDATE extensions SET note = $1 WHERE repository = $2 AND account = $3', error.message, repository, account.id);
        return;
      }
      await this.#alone(async () => {
        const row = await this.#find(form, account);
        if (!row.taken_out && row.removed === null) await this.#settle(row, extension);
      });
    },
    publish: this.#change(async (form, account) => {
      const row = await this.#find(form, account);
      await this.#letIn(row, this.#waiting(row, form.stamp, 'developer'), readFileSync(this.#zipOf(row)));
    }),
    manual: this.#change(async (form, account) => this.#set(await this.#find(form, account), {automatic: false})),
    automatic: this.#change(async (form, account) => {
      const row = await this.#find(form, account);
      await this.#set(row, {automatic: true});
      if (row.next?.for === 'developer') await this.#letIn(row, row.next, readFileSync(this.#zipOf(row)));
    }),
    'take-out': this.#change(async (form, account) => {
      const row = await this.#find(form, account);
      if (!row.live && row.removed === null) {
        await this.#ask('DELETE FROM extensions WHERE repository = $1', row.repository);
        return rmSync(this.#zipOf(row), {force: true});
      }
      await this.#set(row, {taken_out: true, next: null, note: null});
      await this.#publish();
    }),
    'put-back': this.#change(async (form, account) => {
      await this.#set(await this.#find(form, account), {taken_out: false});
      await this.#publish();
    }),
  };

  owner = {
    accept: this.#change(async form => {
      const row = await this.#find(form);
      await this.#letIn(row, this.#waiting(row, form.stamp, 'owner'), readFileSync(this.#zipOf(row)));
    }),
    decline: this.#change(async form => {
      const row = await this.#find(form), {version, stamp} = this.#waiting(row, form.stamp, 'owner');
      if (!form.reason?.trim()) throw new Refused('Say why, for its developer.');
      await this.#set(row, {next: null, declined: {version, stamp, name: row.next.name, reason: form.reason.trim()}});
    }),
    remove: this.#change(async form => {
      if (!form.reason?.trim()) throw new Refused('Say why, for its developer.');
      await this.#set(await this.#find(form), {removed: form.reason.trim(), next: null, note: null});
      await this.#publish();
    }),
    allow: this.#change(async form => {
      await this.#set(await this.#find(form), {removed: null});
      await this.#publish();
    }),
  };

  // Everything about one, for both. `actions` differ.
  #show(row, actions, who = 'You') {
    const {live, next, declined} = row, {name = row.repository_name} = live ?? next ?? declined ?? {}, inStore = this.#inStore(row), lines = [];
    const [state, tone] = row.removed !== null ? [`We took it out of the store: ${row.removed}`, 'bad'] : row.taken_out ? [`${who} took it out of the store.`, 'off'] :
      live ? [`Version ${live.version} is in the store.`, 'good'] : next ? [`Version ${next.version} waits until we have had a look.`, 'wait'] : declined ? [`We didn't take it: ${declined.reason}`, 'bad'] : ['It isn\'t in the store.', 'off'];
    if (inStore && next) lines.push({text: next.for === 'developer' ? `Version ${next.version} is ready. Publish it when you like.` : `Version ${next.version} waits until we have had a look, because it isn't just newer: ${next.reasons.join('; ')}.`});
    if (inStore && declined) lines.push({text: `Version ${declined.version} wasn't accepted: ${declined.reason}`, bad: true});
    if (inStore && !row.automatic) lines.push({text: 'New versions wait until you publish them.'});
    if (row.note) lines.push({text: row.note, bad: true});
    return {id: String(row.repository), name, ...inStore && {page: `${SITE}${slugOf(live)}`}, source: `https://github.com/${row.repository_name}`, sourceName: row.repository_name, state, tone, lines, actions};
  }

  mine = async account => (await this.#ask('SELECT * FROM extensions WHERE account = $1 ORDER BY added_at, repository', account.id)).map(row => {
    const actions = [], {live, next} = row;
    if (row.removed === null && row.taken_out) actions.push({do: 'put-back', label: 'Put it back', main: true});
    if (row.removed === null && !row.taken_out) {
      if (next?.for === 'developer') actions.push({do: 'publish', stamp: next.stamp, label: `Publish version ${next.version}`, main: true});
      actions.push({do: 'check', label: 'Check GitHub now'});
      if (live) actions.push(row.automatic ? {do: 'manual', label: 'Hold new versions', hint: 'New versions then wait until you publish them.'} : {do: 'automatic', label: 'Publish new versions by themselves', hint: next?.for === 'developer' ? `Version ${next.version} goes out at once.` : 'As soon as they are on GitHub.'});
      actions.push({do: 'take-out', label: live ? 'Take it out' : 'Withdraw it', hint: live ? 'It leaves the store. Those who have added it keep it, without updates. You can put it back later.' : 'You can send it again later.', danger: true});
    }
    return this.#show(row, actions);
  });

  waiting = async () => (await this.#rows()).filter(row => row.next?.for === 'owner').sort((a, b) => a.next.at - b.next.at).map(({repository, developer, live, next}) => ({
    id: String(repository), name: next.name, by: developer, source: next.source, sourceName: next.repository.name, state: `Version ${next.version}: ${next.reasons.join('; ')}`, tone: 'wait', lines: [{text: next.summary}],
    facts: [...live ? [['In the store', `Version ${live.version}`]] : [], ['Read from', {text: next.from, href: next.fromUrl}], ['Files', {text: `${next.count} files, exactly as QuickWeb would get them`, file: true}],
      ['Can', next.can.join('; ') || 'Nothing special'], ['Permissions', next.permissions.join(', ') || 'None'], ...next.look, ['Repository', `${next.stars} stars, since ${next.created}`], ['Category', next.category], ['Licence', next.license], ...next.about ? [['Description', next.about]] : []],
    stamp: next.stamp,
    actions: [{do: 'accept', stamp: next.stamp, label: 'Accept', main: true}, {do: 'decline', stamp: next.stamp, label: 'Decline', reason: true, danger: true}],
  }));

  all = async () => (await this.#rows()).map(row => ({...this.#show(row, row.removed !== null ? [{do: 'allow', label: 'Let it in again'}] : row.live ? [{do: 'remove', label: 'Remove', hint: 'It leaves the store. Those who have added it keep it, without updates. Its developer sees the reason.', reason: true, danger: true}] : [], 'Its developer'), by: row.developer}));

  files = async form => {
    const row = await this.#find(form), {name, version} = this.#waiting(row, form.stamp, 'owner');
    if (!existsSync(this.#zipOf(row))) throw new Refused('Its files aren\'t here any more.', 404);
    return {name: `${slugOf({name, repository: row.next.repository})}-${version}.zip`, data: readFileSync(this.#zipOf(row))};
  };

  close = () => this.pool.end();
}
