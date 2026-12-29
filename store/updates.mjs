// What store.mjs, on the maintainer's computer, and server/update.mjs, on the server, both do with the extensions of developers.
import {request} from 'node:http';
import {writeZip} from './crx.mjs';
import {permissionsOf} from './github.mjs';

export const HOST = 'https://quickweb.zetalon.com/store/';

// The files as QuickWeb gets them: as the developer wrote them, but updates come from here.
export function pack({files, manifest}) {
  const {key, ...rest} = manifest;
  return writeZip(new Map([...files, ['manifest.json', Buffer.from(JSON.stringify({...rest, update_url: `${HOST}updates.xml`}, null, 2))]]));
}

// Why a new version has to wait for the maintainer. `item` and `manifest` are of the version that they have accepted.
export function reasonsToLook(extension, item, manifest) {
  const before = permissionsOf(manifest), more = [...permissionsOf(extension.manifest)].filter(permission => !before.has(permission));
  return [...more.map(permission => `new permission: ${permission}`), ...extension.name === item.name ? [] : [`new name, was: ${item.name}`],
    ...extension.author === item.author ? [] : [`the repository belongs to somebody else now, was: ${item.author}`]];
}
export const waitsNote = (version, reasons) => `Version ${version} waits until we have had a look, because it isn't just newer: ${reasons.join('; ')}.`;
export const declinedNote = ({version, reason}) => `Version ${version} wasn't accepted: ${reason}`;

// What the browser asks for when it looks for newer versions of our own extensions. Those from the Chrome Web Store get theirs from there.
export const updatesXml = entries => `<?xml version="1.0" encoding="UTF-8"?>\n<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">\n${entries.map(({id, file, version, sha256}) =>
    `  <app appid="${id}">\n    <updatecheck codebase="${HOST}files/${file}" version="${version}" hash_sha256="${sha256}"/>\n  </app>\n`).join('')}</gupdate>\n`;

// Talks to the service for developers through its door for the maintainer.
export const askSocket = (socketPath, path, body) => new Promise((resolve, reject) => {
  const ask = request({socketPath, path: `/${path}`, method: body ? 'POST' : 'GET', timeout: 30000}, async answer => {
    try {
      const parts = [];
      for await (const part of answer) parts.push(part);
      const text = Buffer.concat(parts).toString('utf8');
      if (answer.statusCode === 200) resolve(JSON.parse(text)); else reject(new Error(text));
    } catch (error) { reject(error); }
  });
  ask.on('timeout', () => ask.destroy(new Error('it takes too long'))).on('error', reject).end(body && JSON.stringify(body));
});
