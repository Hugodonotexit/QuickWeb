// Reads and writes extension packages (CRX files, version 3) and the ZIP files in them.
import {createHash, createPublicKey, sign} from 'node:crypto';
import {crc32, deflateRawSync, inflateRawSync} from 'node:zlib';

// The version of Chromium that QuickWeb is made from.
export const CHROMIUM = 159;

// A CRX file is a header in protobuf with the keys and signatures, and a ZIP.
export function readCrx(data) {
  if (data.toString('latin1', 0, 4) !== 'Cr24' || data.readUInt32LE(4) !== 3) throw new Error('is not a CRX3 file');
  const size = data.readUInt32LE(8);
  return {header: data.subarray(12, 12 + size), zip: data.subarray(12 + size)};
}

// Reads one file of a ZIP. The files wanted here are small, so there is no need for more than this.
export function readZip(zip, name) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const size = zip.readUInt32LE(at + 20), [nameLength, extra, comment] = [28, 30, 32].map(o => zip.readUInt16LE(at + o));
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42), start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return zip.readUInt16LE(at + 10) ? inflateRawSync(data, {maxOutputLength: 8 << 20}) : data;
    }
    at += 46 + nameLength + extra + comment;
  }
  throw new Error(`has no ${name}`);
}

export const readManifest = zip => JSON.parse(readZip(zip, 'manifest.json').toString('utf8').replace(/^\uFEFF/, ''));

// The day a package was made, or undefined: some tools write a fixed date from long ago instead.
export function readDay(zip) {
  const date = zip.readUInt16LE(zip.readUInt32LE(zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16) + 14);
  const [year, month, day] = [1980 + (date >> 9), date >> 5 & 15, date & 31];
  return year > 2020 ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : undefined;
}

export class BadZip extends Error {}
const END = Buffer.from('PK\x05\x06', 'latin1'), DIRECTORY = 0x02014b50, LOCAL = 0x04034b50;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|clock\$)(\.|$)/i;

// Why a name can't be the name of a file in a package, or undefined. Windows has the strictest rules.
export function problemOfName(name) {
  if (name.length > 200) return 'is too long';
  for (const part of name.split('/')) {
    if (!part || part === '.' || part === '..' || /[. ]$/.test(part) || /[\\:*?"<>|\0-\x1f\x7f]/.test(part) || RESERVED.test(part)) return 'isn\'t allowed on Windows';
  }
}

// Reads every file of a ZIP that comes from someone else, so nothing in it is taken on trust. `rename` gives the new
// name of a file, or nothing to leave it out. Gives a Map of names and contents.
export function readFiles(zip, {rename = name => name, maxFiles, maxSize}) {
  const bad = message => { throw new BadZip(message); }, damaged = () => bad('The ZIP file is damaged.');
  const files = new Map(), seen = new Set(), end = zip.lastIndexOf(END);
  if (end < 0 || end + 22 > zip.length) damaged();
  const count = zip.readUInt16LE(end + 10); let at = zip.readUInt32LE(end + 16), left = maxSize;
  if (count === 0xffff || at === 0xffffffff) bad('The ZIP file uses the ZIP64 format, which isn\'t supported.');
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || zip.readUInt32LE(at) !== DIRECTORY) damaged();
    const [madeBy, flags, method] = [4, 8, 10].map(o => zip.readUInt16LE(at + o)), [crc, packed, size] = [16, 20, 24].map(o => zip.readUInt32LE(at + o));
    const [nameLength, extra, comment] = [28, 30, 32].map(o => zip.readUInt16LE(at + o)), mode = zip.readUInt32LE(at + 38) >>> 16, local = zip.readUInt32LE(at + 42);
    if (at + 46 + nameLength > end) damaged();
    let name;
    try { name = new TextDecoder('utf-8', {fatal: true}).decode(zip.subarray(at + 46, at + 46 + nameLength)); } catch { bad('The ZIP file has a name in it that isn\'t UTF-8.'); }
    at += 46 + nameLength + extra + comment;
    if (name.endsWith('/')) continue;
    name = rename(name);
    if (!name) continue;
    const problem = problemOfName(name);
    if (problem) bad(`The name "${name.slice(0, 200)}" ${problem}.`);
    if ((madeBy >> 8) === 3 && (mode & 0xf000) === 0xa000) bad(`"${name}" is a link to another file.`);
    if (flags & 1) bad(`"${name}" is encrypted.`);
    if (method !== 0 && method !== 8) bad(`"${name}" is packed in a way that isn't supported.`);
    if (seen.has(name.toLowerCase())) bad(`"${name}" is there twice. Windows doesn't tell capital letters apart.`);
    if (files.size === maxFiles) bad(`There are more than ${maxFiles} files.`);
    if ((left -= size) < 0) bad(`Unpacked, it is larger than ${Math.floor(maxSize / 1048576)} MB.`);
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== LOCAL) damaged();
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), stored = zip.subarray(start, start + packed);
    if (stored.length !== packed) damaged();
    let data = stored;
    // Never unpacks more than the size that was counted above.
    if (method) try { data = size ? inflateRawSync(stored, {maxOutputLength: size}) : Buffer.alloc(0); } catch { damaged(); }
    if (data.length !== size || crc32(data) !== crc) damaged();
    seen.add(name.toLowerCase());
    files.set(name, data);
  }
  // A file can't be a folder at the same time.
  for (const name of seen) for (let i = name.indexOf('/'); i > 0; i = name.indexOf('/', i + 1)) if (seen.has(name.slice(0, i))) bad(`"${name.slice(0, i)}" is a file and a folder.`);
  return files;
}

export function writeZip(files, date = new Date()) {
  const day = (date.getUTCFullYear() - 1980) << 9 | (date.getUTCMonth() + 1) << 5 | date.getUTCDate();
  const parts = [], directory = []; let at = 0;
  for (const [name, data] of [...files].sort(([a], [b]) => a < b ? -1 : 1)) {
    const nameBytes = Buffer.from(name), small = deflateRawSync(data, {level: 9}), method = small.length < data.length ? 8 : 0, body = method ? small : data;
    const head = Buffer.alloc(26);
    for (const [value, o] of [[20, 0], [0x800, 2], [method, 4], [0, 6], [day, 8], [nameBytes.length, 22]]) head.writeUInt16LE(value, o);
    for (const [value, o] of [[crc32(data), 10], [body.length, 14], [data.length, 18]]) head.writeUInt32LE(value, o);
    const [local, central, rest] = [4, 6, 14].map(size => Buffer.alloc(size));
    local.writeUInt32LE(LOCAL); central.writeUInt32LE(DIRECTORY); central.writeUInt16LE(20, 4); rest.writeUInt32LE(at, 10);
    parts.push(local, head, nameBytes, body);
    directory.push(central, head, rest, nameBytes);
    at += 30 + nameBytes.length + body.length;
  }
  const list = Buffer.concat(directory), end = Buffer.alloc(22);
  END.copy(end);
  end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

// A field of protobuf that holds bytes.
function field(number, data) {
  const varint = value => { const bytes = []; do { bytes.push(value % 128 | (value > 127 ? 128 : 0)); value = Math.floor(value / 128); } while (value); return Buffer.from(bytes); };
  return Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
}

// Makes a package with a private RSA key. The key decides the ID, so an extension keeps its own for ever.
export function writeCrx(zip, key) {
  const publicKey = createPublicKey(key).export({type: 'spki', format: 'der'}), rawId = createHash('sha256').update(publicKey).digest().subarray(0, 16);
  const signedData = field(1, rawId), size = Buffer.alloc(4);
  size.writeUInt32LE(signedData.length);
  const signature = sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), size, signedData, zip]), key);
  const header = Buffer.concat([field(2, Buffer.concat([field(1, publicKey), field(2, signature)])), field(10000, signedData)]);
  const start = Buffer.alloc(12);
  start.write('Cr24'); start.writeUInt32LE(3, 4); start.writeUInt32LE(header.length, 8);
  return {id: [...rawId.toString('hex')].map(digit => String.fromCharCode(97 + parseInt(digit, 16))).join(''), crx: Buffer.concat([start, header, zip])};
}
