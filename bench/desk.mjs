// Presses buttons in the windows of a browser and reads them, with desk.ps1. The real mouse and keyboard are not touched.
import {spawn, spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {sleep} from './cdp.mjs';
// Runs the test again without a screen and with a clipboard of its own.
export const ownStation = () => { if (process.env.QUICKWEB_STATION) return; process.exit(spawnSync('python', ['-X', 'utf8', join(import.meta.dirname, 'station.py'), process.execPath, ...process.argv.slice(1)], {stdio: 'inherit', env: {...process.env, QUICKWEB_STATION: '1'}}).status ?? 1); };
// The crash reports in a profile. Failed checks that don't end the browser leave one too.
export const crashes = dir => { try { return readdirSync(join(dir, 'Crashpad', 'reports')).filter(f => f.endsWith('.dmp')); } catch { return []; } };
export const until = async (test, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const r = await test(); if (r) return r; } return false; };
export const desk = pid => {
  const p = spawn('powershell.exe', ['-NoProfile', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'desk.ps1'), '-BrowserPid', pid], {stdio: ['pipe', 'pipe', 'inherit']}), waiting = []; let lines = [];
  createInterface({input: p.stdout}).on('line', l => { if (l === 'OK') { waiting.shift().r(lines); lines = []; } else if (l.startsWith('ERROR ')) { waiting.shift().j(new Error(l)); lines = []; } else lines.push(l); });
  const run = (...parts) => new Promise((r, j) => { waiting.push({r, j}); p.stdin.write(parts.join('\t') + '\n'); });
  return {run, press: (kind, name) => run('press', kind, name), tryPress: (kind, name, ms) => until(() => run('press', kind, name).then(() => true, () => false), ms), list: () => run('list'), end: () => p.stdin.end()};
};
