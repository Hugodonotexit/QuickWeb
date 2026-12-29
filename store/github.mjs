// Reads an extension from its repository on GitHub. Used by store.mjs on the maintainer's computer, and by the server,
// so that developers learn at once what is wrong.
import {BadZip, CHROMIUM, problemOfName, readFiles} from './crx.mjs';
import {CATEGORIES} from './site.mjs';

// Something that the developer has to change. The message is for them.
export class Problem extends Error {}
// GitHub doesn't answer. Nobody's fault, and over after a while.
export class Trouble extends Error {}

const MB = 1048576, MAX_DOWNLOAD = 64 * MB, MAX_PACKAGE = 32 * MB, MAX_SIZE = 100 * MB, MAX_FILES = 5000;
const SETTINGS = 'quickweb.json';
// Everything comes from GitHub: a redirect must not lead us to a computer of our own network.
const HOSTS = /^(api\.github\.com|github\.com|codeload\.github\.com|[a-z0-9-]+\.githubusercontent\.com)$/;
// The tests bring a GitHub of their own.
const TEST = process.env.QUICKWEB_STORE_TEST_GITHUB;

async function get(address, {accept = '*/*', limit = MB} = {}) {
  let url = new URL(address);
  const signal = AbortSignal.timeout(45000), headers = {'User-Agent': 'extension-store', Accept: accept};
  try {
    for (let hop = 0; hop < 5; hop++) {
      if (url.protocol !== 'https:' || url.port || url.username || !HOSTS.test(url.hostname)) throw new Problem('GitHub leads to another website there.');
      const token = process.env.GITHUB_TOKEN;
      const answer = await fetch(TEST ? `${TEST}/${url.host}${url.pathname}${url.search}` : url,
          {redirect: 'manual', signal, headers: token && url.hostname === 'api.github.com' ? {...headers, Authorization: `Bearer ${token}`} : headers});
      if (answer.status >= 300 && answer.status < 400 && answer.headers.get('location')) {
        await answer.body?.cancel();
        url = new URL(answer.headers.get('location'), url);
        continue;
      }
      if (!answer.ok) await answer.body?.cancel();
      if (answer.status === 404 || answer.status === 451) return undefined;
      if (answer.status === 429 || answer.status === 403 && answer.headers.get('x-ratelimit-remaining') === '0') {
        const minutes = Math.max(1, Math.ceil((Number(answer.headers.get('x-ratelimit-reset')) * 1000 - Date.now()) / 60000)) || 60;
        throw new Trouble(`GitHub has had enough questions from us. Try again in ${minutes === 1 ? 'a minute' : `${Math.min(minutes, 60)} minutes`}.`);
      }
      if (!answer.ok) throw new Trouble(`GitHub had a problem (${answer.status}). Try again later.`);
      const parts = []; let size = 0;
      for await (const part of answer.body) {
        if ((size += part.length) > limit) throw new Problem(`${url.pathname.split('/').pop()} is larger than ${limit / MB} MB.`);
        parts.push(part);
      }
      return Buffer.concat(parts);
    }
    throw new Trouble('GitHub sends us from one address to the next.');
  } catch (error) {
    if (error instanceof Problem || error instanceof Trouble) throw error;
    throw new Trouble('GitHub doesn\'t answer. Try again later.');
  }
}

const api = async path => {
  const data = await get(`https://api.github.com${path}`, {accept: 'application/vnd.github+json', limit: 8 * MB});
  return data && JSON.parse(data.toString('utf8'));
};

const REPOSITORY = /^[a-z\d](?:[a-z\d-]{0,38})\/(?!\.{1,2}$)[\w.-]{1,100}$/i;
// The owner and name in a link to a repository, or undefined.
export function readLink(text) {
  const [, owner, name] = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([^/\s?#]+)\/([^/\s?#]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(String(text).trim()) ?? [];
  return owner && REPOSITORY.test(`${owner}/${name}`) ? `${owner}/${name}` : undefined;
}

export const exampleSettings = developer => JSON.stringify({developer, category: 'Productivity', about: 'A few sentences about what it does and for whom.'}, null, 2);

function readSettings(data, developer) {
  if (!data) throw new Problem(`There's no ${SETTINGS} at the top of the repository. It shows us that the repository is yours.`);
  let settings;
  try { settings = JSON.parse(data.toString('utf8').replace(/^\uFEFF/, '')); } catch (error) { throw new Problem(`${SETTINGS} isn't valid JSON: ${error.message}.`); }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Problem(`${SETTINGS} has to be an object: { … }.`);
  const {developer: named, category, about = '', folder = '', package: file = ''} = settings;
  if (typeof named !== 'string' || named.toLowerCase() !== developer.toLowerCase()) throw new Problem(`${SETTINGS} has to say "developer": "${developer}". That is the name of your account.`);
  if (!CATEGORIES.includes(category)) throw new Problem(`The "category" in ${SETTINGS} has to be one of: ${CATEGORIES.join(', ')}.`);
  if (typeof about !== 'string' || about.length > 3000) throw new Problem(`The "about" in ${SETTINGS} has to be text of up to 3000 characters.`);
  if (typeof file !== 'string' || /[/\\]/.test(file) || file && !/^[^*]*(\*[^*]*){0,2}\.zip$/i.test(file) || file.length > 200) throw new Problem(`The "package" in ${SETTINGS} has to be the name of a ZIP file of your releases, such as "name-*.zip".`);
  const path = typeof folder === 'string' ? folder.replace(/^\.?\/+|^\.$|\/+$/g, '') : ':';
  if (path && problemOfName(path)) throw new Problem(`The "folder" in ${SETTINGS} has to be a folder of the repository, such as "src".`);
  return {category, about: about.trim().replaceAll('\r\n', '\n'), folder: path, file};
}

const matches = (name, pattern) => new RegExp(`^${pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i').test(name);
const encodePath = path => path.split('/').map(encodeURIComponent).join('/');

// Manifests may have comments, as in Chromium. Goes through the text once, however strange it is.
export function parseManifest(data) {
  if (data.length > MB) throw new Error('it is larger than 1 MB');
  const text = data.toString('utf8').replace(/^\uFEFF/, '');
  let json = '', from = 0, inText = false;
  for (let i = 0; i < text.length; i++) {
    if (inText) {
      if (text[i] === '\\') i++;
      else if (text[i] === '"') inText = false;
    } else if (text[i] === '"') {
      inText = true;
    } else if (text[i] === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const end = text[i + 1] === '/' ? text.indexOf('\n', i) : text.indexOf('*/', i + 2) + 1;
      json += text.slice(from, i) + ' ';
      i = end > 0 ? end : text.length;
      from = i + 1;
    }
  }
  return JSON.parse(json + text.slice(from));
}

// The text behind __MSG_name__, in English if there is any.
function translate(text, manifest, files) {
  if (typeof text !== 'string' || text.length > 1000) return '';
  return text.replace(/__MSG_([\w@]+)__/g, (all, key) => {
    for (const locale of ['en', 'en_US', 'en_GB', manifest.default_locale]) {
      const file = files.get(`_locales/${locale}/messages.json`);
      if (!file) continue;
      let messages;
      try { messages = parseManifest(file); } catch (error) { throw new Problem(`_locales/${locale}/messages.json isn't valid JSON: ${error.message}.`); }
      const found = Object.entries(messages ?? {}).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1]?.message;
      if (typeof found === 'string') return found;
    }
    throw new Problem(`${all} in manifest.json isn't in _locales.`);
  }).replace(/\s+/g, ' ').trim();
}

const PROGRAMS = /\.(exe|dll|com|scr|msi|msix|bat|cmd|ps1|vbs|jar|app|dmg|pkg|deb|rpm|lnk|so|dylib|crx|pem)$/i;
export const versionParts = version => { const parts = version.split('.').map(Number); return [0, 1, 2, 3].map(i => parts[i] ?? 0); };
export const isNewer = (a, b) => { const [x, y] = [a, b].map(versionParts), i = x.findIndex((n, i) => n !== y[i]); return i >= 0 && x[i] > y[i]; };

// Looks at the files of an extension, and gives what the store shows about it.
export function checkExtension(files) {
  const data = files.get('manifest.json');
  if (!data) return undefined;
  let manifest;
  try { manifest = parseManifest(data); } catch (error) { throw new Problem(`manifest.json isn't valid JSON: ${error.message}.`); }
  const need = (ok, message) => { if (!ok) throw new Problem(message); };
  need(manifest && typeof manifest === 'object' && !Array.isArray(manifest), 'manifest.json has to be an object: { … }.');
  need(manifest.manifest_version === 3, 'The extension has to use Manifest V3: "manifest_version": 3.');
  need(typeof manifest.version === 'string' && /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(manifest.version) && manifest.version.split('.').every(n => n <= 65535) && /[1-9]/.test(manifest.version),
      'The "version" in manifest.json has to be one to four numbers with dots, such as "1.2.0".');
  need(!manifest.minimum_chrome_version || parseInt(manifest.minimum_chrome_version) <= CHROMIUM, `The extension needs Chromium ${manifest.minimum_chrome_version}. QuickWeb is made from Chromium ${CHROMIUM}.`);
  need(!manifest.theme && !manifest.app, 'Themes and apps can\'t be in the store, only extensions.');
  const strings = list => list === undefined || Array.isArray(list) && list.every(item => typeof item === 'string');
  need(['permissions', 'optional_permissions', 'host_permissions', 'optional_host_permissions'].every(name => strings(manifest[name])), 'The permissions in manifest.json have to be lists of text.');
  need(manifest.content_scripts === undefined || Array.isArray(manifest.content_scripts) && manifest.content_scripts.every(script => script && strings(script.matches)), 'The "content_scripts" in manifest.json aren\'t right.');
  const name = translate(manifest.name, manifest, files), summary = translate(manifest.description, manifest, files);
  need(name && name.length <= 75, 'The "name" in manifest.json has to have 1 to 75 characters.');
  need(summary && summary.length <= 200, 'The "description" in manifest.json has to have 1 to 200 characters. The store shows it below the name.');
  try { permissionsOf(manifest); } catch { throw new Problem('The permissions in manifest.json aren\'t right.'); }
  need(!/\p{Cc}|\p{Cf}/u.test(name + summary), 'The name or the description has invisible characters in it.');

  const icon = typeof manifest.icons?.[128] === 'string' && files.get(manifest.icons[128].replace(/^\.?\//, ''));
  need(icon && icon.length <= MB && icon.toString('latin1', 1, 8) === 'PNG\r\n\x1a\n' && icon.length > 24 && [16, 20].every(o => icon.readUInt32BE(o) >= 96 && icon.readUInt32BE(o) <= 1024),
      'The extension needs an icon for the store: a PNG picture of 128 by 128 pixels, as "128" in the "icons" of manifest.json.');
  for (const file of files.keys()) {
    need(!/^_(?!locales\/)/.test(file), `"${file}" can't be in an extension: names that begin with _ belong to the browser.`);
    need(!PROGRAMS.test(file), `"${file}" can't be in an extension.`);
  }
  return {manifest, name, summary, version: manifest.version};
}

// What an extension asks for, as in its manifest.
export const permissionsOf = manifest => new Set([...manifest.permissions ?? [], ...manifest.optional_permissions ?? [], ...manifest.host_permissions ?? [], ...manifest.optional_host_permissions ?? [],
  ...(manifest.content_scripts ?? []).flatMap(script => script.matches ?? []), ...manifest.externally_connectable?.matches ?? [], ...Object.keys(manifest.chrome_url_overrides ?? {}), ...manifest.chrome_settings_overrides ? ['chrome_settings_overrides'] : []]);

// Reads the newest version. `repository` is "owner/name", or the number that GitHub gives a repository: the number stays
// when it is renamed, and doesn't go to somebody else who takes the old name.
export async function readExtension(repository, developer) {
  const repo = await api(typeof repository === 'number' ? `/repositories/${repository}` : `/repos/${repository}`);
  if (!repo || repo.private || repo.disabled || !Number.isSafeInteger(repo.id) || !REPOSITORY.test(repo.full_name)) throw new Problem('There\'s no public repository there.');
  const settings = readSettings(await get(`https://api.github.com/repos/${repo.full_name}/contents/${SETTINGS}`, {accept: 'application/vnd.github.raw+json', limit: MB / 16}), developer);
  const license = repo.license?.spdx_id;
  if (!license || license === 'NOASSERTION') throw new Problem('GitHub doesn\'t find an open-source licence in the repository. Add one as LICENSE, with its usual text.');

  const release = await api(`/repos/${repo.full_name}/releases/latest`);
  let zip, inZip = '', from, fromUrl;
  if (settings.file) {
    if (!release) throw new Problem(`${SETTINGS} names a "package", but the repository has no release.`);
    const found = (release.assets ?? []).filter(asset => matches(asset.name, settings.file));
    if (found.length !== 1) throw new Problem(`${found.length ? 'More than one file' : 'No file'} of the release ${release.tag_name} is called "${settings.file}".`);
    zip = await get(found[0].browser_download_url, {limit: MAX_PACKAGE});
  } else {
    // Without a package, it is the code itself: of the newest release, or if there is none, of now.
    zip = await get(`https://codeload.github.com/${repo.full_name}/zip/refs/${release ? 'tags' : 'heads'}/${encodePath(release?.tag_name ?? repo.default_branch)}`, {limit: MAX_DOWNLOAD});
  }
  if (!zip) throw new Problem('GitHub doesn\'t have the files of the extension.');
  if (release) {
    from = release.tag_name;
    fromUrl = `https://github.com/${repo.full_name}/releases/tag/${encodePath(release.tag_name)}`;
  } else {
    const commit = zip.toString('latin1', zip.length - 40);  // GitHub writes it at the end
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Trouble('GitHub doesn\'t say which commit this is.');
    from = commit.slice(0, 7);
    fromUrl = `https://github.com/${repo.full_name}/tree/${commit}`;
  }
  const folder = settings.folder ? `${settings.folder}/` : '';
  let files;
  try {
    files = readFiles(zip, {maxFiles: MAX_FILES, maxSize: MAX_SIZE, rename: name => {
      if (!settings.file) name = name.slice(name.indexOf('/') + 1);  // the folder around everything
      if (!name.startsWith(folder)) return;
      name = name.slice(folder.length);
      return name === SETTINGS || /(^|\/)(\.|__MACOSX\/)/.test(name) ? undefined : name;
    }});
  } catch (error) {
    if (error instanceof BadZip) throw new Problem(error.message);
    throw error;
  }
  const extension = checkExtension(files);
  if (!extension) {
    const where = `${settings.folder ? `the folder "${settings.folder}"` : 'the top'} of ${settings.file ? `"${settings.file}"` : `the ${release ? `release ${from}` : 'repository'}`}`;
    throw new Problem(`There's no manifest.json at ${where}. Say where it is in ${SETTINGS}: "folder": "src" for a folder, or "package": "name-*.zip" for a ZIP file of your releases.`);
  }
  let homepage = repo.html_url;
  try { if (new URL(repo.homepage).protocol === 'https:') homepage = new URL(repo.homepage).href; } catch {}
  return {...extension, files, from, fromUrl, license, homepage, source: `https://github.com/${repo.full_name}`, author: repo.owner.login, developer: developer.toLowerCase(),
    category: settings.category, about: settings.about, repository: {id: repo.id, name: repo.full_name}, stars: repo.stargazers_count, created: repo.created_at?.slice(0, 10)};
}
