// Downloads the lists of ads and trackers that QuickWeb blocks (EasyList and EasyPrivacy, https://easylist.to/) into the Chromium source.
// Usage: node filterlist.mjs [new]     Without "new", lists that are already there are kept, because newer ones need another build.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {get} from 'node:https';
import {join} from 'node:path';
const DIR = join(import.meta.dirname, 'chromium', 'src', 'third_party', 'quickweb_filter_list'), VERSION = join(DIR, 'VERSION');
const LISTS = [['easylist', 'EasyList', 30000], ['easyprivacy', 'EasyPrivacy', 30000]]; // file, title, fewest rules to expect
if (!existsSync(join(DIR, 'BUILD.gn'))) { console.error('The Chromium source is missing or has no QuickWeb patches. Run setup.cmd first.'); process.exit(1); }
if (process.argv[2] !== 'new' && existsSync(VERSION) && LISTS.every(([f]) => existsSync(join(DIR, `${f}.txt`)))) { console.log(`Keeping the lists of ${readFileSync(VERSION, 'utf8').trim()}.`); process.exit(0); }
// Not fetch(), which crashes in some versions of Node.js when the server closes the connection early.
const download = url => new Promise((done, fail) => get(url, {timeout: 60000}, r => {
  if (r.statusCode !== 200) { r.resume(); fail(new Error(`${url}: the server answered ${r.statusCode}.`)); return; }
  r.setEncoding('utf8'); let text = ''; r.on('data', d => text += d); r.on('error', fail); r.on('end', () => done(text));
}).on('timeout', function() { this.destroy(new Error(`${url}: no answer.`)); }).on('error', fail));
const lists = await Promise.all(LISTS.map(async ([file, title, fewest]) => {
  const text = await download(`https://easylist.to/easylist/${file}.txt`), version = /^! Version: (\d{12})\r?$/m.exec(text)?.[1];
  if (!version || !text.includes(`! Title: ${title}`)) throw new Error(`${title}: this doesn't look like the list.`);
  // Element hiding rules (##, #@#, #?#...) are left out: the browser blocks requests, and doesn't hide parts of pages.
  const rules = text.split(/\r?\n/).filter(l => l && !/^[!\[]/.test(l) && !/#@?[?$]?#/.test(l));
  if (rules.length < fewest) throw new Error(`${title}: only ${rules.length} rules.`);
  return {file, title, version, rules};
}));
// All or nothing, with the version last, so a failed download never leaves a mixture.
for (const {file, rules} of lists) writeFileSync(join(DIR, `${file}.txt`), rules.join('\n') + '\n');
writeFileSync(VERSION, lists.map(l => l.version).join('.') + '\n');
for (const {title, version, rules} of lists) console.log(`${title} ${version}: ${rules.length} rules`);
