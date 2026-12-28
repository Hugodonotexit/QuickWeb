// Reads extension packages (CRX files, version 3).
import {inflateRawSync} from 'node:zlib';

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
