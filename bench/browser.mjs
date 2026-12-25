// The browser of a build folder such as Baseline, or any Chromium-based browser given by its path.
import {existsSync} from 'node:fs';
import {join} from 'node:path';
export const exe = build => {
  if (build.endsWith('.exe')) return build;
  const dir = join(import.meta.dirname, '..', 'chromium', 'src', 'out', build), own = join(dir, 'quickweb.exe');
  return existsSync(own) ? own : join(dir, 'chrome.exe'); // unmodified Chromium and older builds
};
