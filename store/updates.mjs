// What the store does with the extensions of developers before QuickWeb gets them.
import {createHash} from 'node:crypto';
import {writeZip} from './crx.mjs';
import {permissionsOf} from './github.mjs';

const HOST = 'https://quickweb.zetalon.com/store/';

// The files as QuickWeb gets them: as the developer wrote them, but updates come from here.
export function pack({files, manifest}) {
  const {key, ...rest} = manifest;
  return writeZip(new Map([...files, ['manifest.json', Buffer.from(JSON.stringify({...rest, update_url: `${HOST}updates.xml`}, null, 2))]]));
}

// The same for the same extension, whenever it is read: so nobody accepts anything but what they have looked at.
export function stampOf({files, name, summary, about, author, category, license, homepage, source, version}) {
  const hash = createHash('sha256').update(JSON.stringify([name, summary, about, author, category, license, homepage, source, version]));
  for (const [file, data] of [...files].sort(([a], [b]) => a < b ? -1 : 1)) hash.update(JSON.stringify([file, createHash('sha256').update(data).digest('hex')]));
  return hash.digest('hex');
}

// Why a new version has to wait for the store's owner. `live` and `manifest` are of the version that is in the store.
export function reasonsToLook(extension, live, manifest) {
  const before = permissionsOf(manifest), more = [...permissionsOf(extension.manifest)].filter(permission => !before.has(permission));
  return [...more.map(permission => `new permission: ${permission}`), ...extension.name === live.name ? [] : [`new name, was: ${live.name}`],
    ...extension.author === live.author ? [] : [`the repository belongs to somebody else now, was: ${live.author}`]];
}

// What the browser asks for when it looks for newer versions of our own extensions. Those from the Chrome Web Store get theirs from there.
export const updatesXml = entries => `<?xml version="1.0" encoding="UTF-8"?>\n<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">\n${entries.map(({id, file, version, sha256}) =>
    `  <app appid="${id}">\n    <updatecheck codebase="${HOST}files/${file}" version="${version}" hash_sha256="${sha256}"/>\n  </app>\n`).join('')}</gupdate>\n`;

// Things in the code that deserve a second look. They can all be harmless.
export function lookAt(files) {
  const code = [...files].filter(([name]) => /\.(m?js|cjs|html?)$/i.test(name)).map(([name, data]) => [name, data.toString('utf8')]);
  const those = test => code.filter(([, text]) => test(text)).map(([name]) => name).slice(0, 8).join(', ');
  const hosts = new Set(code.flatMap(([, text]) => [...text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map(([, host]) => host.toLowerCase())));
  return Object.entries({
    'Runs text as code': those(text => /\beval\s*\(|new\s+Function\s*\(/.test(text)),
    'Made hard to read': those(text => /\b_0x[0-9a-f]{4}/.test(text)),
    'Squeezed code': those(text => text.split('\n').some(line => line.length > 5000)),
    'WebAssembly': [...files.keys()].filter(name => name.endsWith('.wasm')).slice(0, 8).join(', '),
    'Websites in it': [...hosts].sort().slice(0, 25).join(', ') + (hosts.size > 25 ? ` and ${hosts.size - 25} more` : ''),
  }).filter(([, value]) => value);
}
