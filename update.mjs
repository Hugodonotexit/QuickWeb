// Run through update.cmd, which sets up the environment.
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {constants, freemem, setPriority, tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';

const ROOT = import.meta.dirname, SRC = join(ROOT, 'chromium', 'src'), OUT = join(SRC, 'out', 'Baseline'), PREV = join(SRC, 'out', 'Previous');
const PATCHES = join(ROOT, 'patches'), TEMPLATE = join(ROOT, 'gclient.template'), GCLIENT = join(ROOT, 'chromium', '.gclient');
const TESTED = join(OUT, 'quickweb_tested'); // exists while out\Baseline holds a browser that passed the tests
const VERSION = /\d+\.\d+\.\d+\.\d+/;
const SYNCED = join(ROOT, 'chromium', 'synced_version');
class Stop extends Error {}
const LOCK = join(ROOT, 'chromium', 'update.lock');
function lock() { // two updates in one folder would mix up their files
  const pid = existsSync(LOCK) ? Number(readFileSync(LOCK, 'utf8')) : 0;
  if (pid) { let alive = true; try { process.kill(pid, 0); } catch (e) { alive = e.code === 'EPERM'; } if (alive) throw new Stop(`Another update is running (process ${pid}).`); }
  writeFileSync(LOCK, String(process.pid)); process.on('exit', () => rmSync(LOCK, {force: true}));
}
const say = s => console.log(`\n== ${s}`);
const git = (args, env = {}) => execFileSync('git', ['-C', SRC, ...args], {encoding: 'utf8', maxBuffer: 1e9, env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']}).trim();
const gitTry = (args, env = {}) => spawnSync('git', ['-C', SRC, ...args], {encoding: 'utf8', maxBuffer: 1e9, env: {...process.env, ...env}});
const run = (what, cmd, args, cwd = ROOT) => { say(what); const r = spawnSync(cmd, args, {cwd, stdio: 'inherit'}); if (r.status !== 0) throw new Stop(`"${what}" failed (exit code ${r.status}).`); };
const bat = (what, file, ...args) => run(what, 'cmd.exe', ['/c', join(ROOT, file), ...args]);
const compare = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
// Patches prepared for a later major version, such as in patches-160, replace the current ones when updating to it.
const prepared = v => v.split('.')[0] !== released().split('.')[0] && existsSync(`${PATCHES}-${v.split('.')[0]}`) ? `${PATCHES}-${v.split('.')[0]}` : null;
const list = dir => readdirSync(dir).filter(f => f.endsWith('.patch')).sort().map(f => join(dir, f));
const patches = v => list(prepared(v) ?? PATCHES);
const setVersion = (file, v) => writeFileSync(file, readFileSync(file, 'utf8').replace(/(refs\/tags\/|Based on Chromium )\d+\.\d+\.\d+\.\d+/, `$1${v}`));
const released = () => VERSION.exec(readFileSync(TEMPLATE, 'utf8'))[0]; // the last version that passed the tests
const checkedOut = () => [...readFileSync(join(SRC, 'chrome', 'VERSION'), 'utf8').matchAll(/=(\d+)/g)].map(m => m[1]).join('.');

// QuickWeb doesn't follow new major versions of Chromium, only the security fixes for the one it is based on.
// Google gives a version to a few users first, so take the newest one that reached at least half of the users in a group.
async function latest() {
  const major = Number(released().split('.')[0]);
  const r = await fetch(`https://versionhistory.googleapis.com/v1/chrome/platforms/win64/channels/stable/versions/all/releases?filter=version>=${major},version<${major + 1}&page_size=1000`, {signal: AbortSignal.timeout(30000)});
  if (!r.ok) throw new Stop(`Google's version list answered ${r.status}.`);
  const found = (await r.json()).releases.filter(x => x.fraction >= 0.5).map(x => x.version).sort(compare).at(-1);
  if (!VERSION.test(found ?? '')) throw new Stop(`Google's version list has no version of Chromium ${major}.`);
  return found;
}
function fetchTag(v) {
  if (gitTry(['rev-parse', '-q', '--verify', `refs/tags/${v}^{commit}`]).status === 0) return;
  run(`Downloading the source of ${v}`, 'git', ['-C', SRC, 'fetch', '--depth', '1', '--no-tags', 'origin', `refs/tags/${v}:refs/tags/${v}`]);
}
// Applies the patches to a version in a separate index: no file is touched. Returns the resulting tree, or what went wrong.
function tryPatches(v, use = patches(v)) {
  const dir = mkdtempSync(join(tmpdir(), 'qwidx-')), env = {GIT_INDEX_FILE: join(dir, 'index')};
  try {
    git(['read-tree', `refs/tags/${v}`], env);
    for (const p of use) {
      const r = gitTry(['apply', '--cached', '--3way', p], env);
      if (r.status !== 0) return {failed: basename(p), why: r.stderr.split('\n').filter(l => /^(error|U )|conflicts/.test(l)).join('\n')};
    }
    return {tree: git(['write-tree'], env)};
  } finally { rmSync(dir, {recursive: true, force: true}); }
}
function requireSafeToSwitch() {
  if (checkedOut() !== released()) throw new Stop(`An update to ${checkedOut()} isn't finished. Use "update.cmd finish" or "update.cmd back".`);
  if (git(['status', '--porcelain', '--untracked-files=no'])) throw new Stop('chromium\\src has uncommitted changes. Commit them first.');
  if (tryPatches(released()).tree !== git(['rev-parse', 'HEAD^{tree}'])) throw new Stop('chromium\\src has commits that are not in the patches folder. Export them first.');
}
function requireBrowserClosed() {
  const open = execFileSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-Process chrome,quickweb -ErrorAction SilentlyContinue | Where-Object Path -like '${OUT}\\*').Count`], {encoding: 'utf8'}).trim();
  if (open !== '0') throw new Stop('QuickWeb is running, so it cannot be replaced. Close it and try again.');
}
function checkPatches(v) {
  say(`Checking the patches against ${v}`);
  const r = tryPatches(v);
  if (r.failed) throw new Stop(`${r.failed} doesn't apply to ${v}, so it has to be adapted by hand. Nothing was changed.\n${r.why}`);
  console.log(`All ${patches(v).length} patches apply${prepared(v) ? ` (from ${basename(prepared(v))})` : ''}.`);
  return r.tree;
}
function keepBrowser() { // a runnable copy of the current browser
  if (!existsSync(join(OUT, 'quickweb.exe'))) return;
  if (!existsSync(TESTED) && existsSync(PREV)) { say('Keeping the older copy in out\\Previous, because the last build did not pass'); return; }
  say('Keeping a copy of the current browser in out\\Previous');
  const files = execFileSync('cmd.exe', ['/c', 'gn', 'desc', 'out\\Baseline', '//chrome:chrome', 'runtime_deps'], {cwd: SRC, encoding: 'utf8', maxBuffer: 1e9}).split(/\r?\n/).filter(f => f && !f.startsWith('../') && !/^(\.\/)?(gen|pyproto)\/|\.pdb$/.test(f));
  rmSync(PREV, {recursive: true, force: true});
  for (const f of ['quickweb.exe', ...files]) {
    const from = join(OUT, f); if (!existsSync(from) || statSync(from).isDirectory()) continue;
    const to = join(PREV, f); mkdirSync(dirname(to), {recursive: true}); copyFileSync(from, to);
  }
}
function prepare(v) {
  requireSafeToSwitch(); requireBrowserClosed(); fetchTag(v);
  const tree = checkPatches(v), old = released();
  keepBrowser();
  say(`Switching the source from ${old} to ${v}`);
  git(['branch', '-f', `quickweb-${old}`, 'HEAD']);
  run('Checking out', 'git', ['-C', SRC, 'checkout', '-q', '-B', 'quickweb', `refs/tags/${v}`]);
  try { run('Applying the patches', 'git', ['-C', SRC, 'am', '-q', '--3way', ...patches(v)]); } catch (e) { gitTry(['am', '--abort']); throw e; }
  if (git(['rev-parse', 'HEAD^{tree}']) !== tree) throw new Stop('The patched source differs from the check. Use "update.cmd back".');
  setVersion(GCLIENT, v);
}
async function finish() {
  requireBrowserClosed();
  const v = checkedOut();
  rmSync(TESTED, {force: true});
  // Only once for each version: the hooks change the build date, which recompiles nearly everything.
  if (!existsSync(SYNCED) || readFileSync(SYNCED, 'utf8') !== v) {
    bat('Downloading the libraries of this version', 'sync.cmd');
    bat('Running the hooks', 'hooks.cmd');
    writeFileSync(SYNCED, v);
  }
  copyFileSync(join(ROOT, 'args.gn'), join(OUT, 'args.gn'));
  run('Checking the lists of ads and trackers', process.execPath, [join(ROOT, 'filterlist.mjs')]);
  bat('Generating the build files', 'gen.cmd');
  const jobs = String(Math.max(2, Math.min(20, Math.floor(freemem() / 0.7e9)))); // a compiler uses about 0.4 GB
  const unit = ['system_cpu_unittests', 'download_common_unittests', 'performance_manager_unittests', 'media_mojo_unittests'];
  for (const t of ['chrome', ...unit]) bat(`Building ${t} with ${jobs} jobs`, 'build.cmd', 'Baseline', jobs, t);
  const built = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Item '${join(OUT, 'chrome.dll')}').VersionInfo.FileVersion`], {encoding: 'utf8'}).trim();
  if (built !== v) throw new Stop(`The browser says it is ${built}, not ${v}.`);
  say('Testing');
  setPriority(constants.priority.PRIORITY_NORMAL); // Chromium's tests refuse to run at a low priority.
  const test = (name, cmd, args, cwd) => new Promise(r => { let out = ''; const p = spawn(cmd, args, {cwd}), t = setTimeout(() => { out += '\nTimed out.'; spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']); }, 300000);
    for (const s of [p.stdout, p.stderr]) s.on('data', d => out += d);
    p.on('close', code => { clearTimeout(t); const ok = code === 0 && !/^FAIL/m.test(out) && !/file DAMAGED/.test(out); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) console.log(out.split('\n').slice(-25).join('\n')); r(ok); }); });
  const bench = (f, ...a) => test(f, process.execPath, [f, ...a], join(ROOT, 'bench')), results = [];
  results.push(...await Promise.all([...unit.map(u => test(u, join(OUT, `${u}.exe`), ['--test-launcher-jobs=4'], SRC)), bench('download_test.mjs', 'Baseline', 'local')]));
  results.push(...await Promise.all([bench('tabs_test.mjs'), bench('ui_test.mjs'), bench('encode_test.mjs'), bench('import_test.mjs'), bench('ads_test.mjs'), bench('islands_test.mjs'), bench('hover_test.mjs')]));
  results.push(await bench('minimize_test.mjs'));
  results.push(await bench('codec_test.mjs')); // alone, because it plays videos in real time
  if (results.includes(false)) throw new Stop('A test failed. The version before the update is in chromium\\src\\out\\Previous.');
  writeFileSync(TESTED, v);
  if (v === released()) { say(`QuickWeb ${v} passed all tests.`); return; }
  const used = prepared(v);
  for (const p of list(PATCHES)) rmSync(p);
  git(['format-patch', '-q', '--no-signature', '--zero-commit', '-N', '-o', PATCHES, `refs/tags/${v}`]);
  if (tryPatches(v, list(PATCHES)).tree !== git(['rev-parse', 'HEAD^{tree}'])) throw new Stop('The exported patches do not reproduce the source.');
  setVersion(TEMPLATE, v); setVersion(join(ROOT, 'README.md'), v);
  if (used) rmSync(used, {recursive: true});
  say(`QuickWeb is now based on Chromium ${v} and passed all tests. Commit the changes in ${ROOT} to publish them.`);
}
function back() {
  const old = released(), v = checkedOut();
  if (v === old) throw new Stop(`The source is already at ${old}.`);
  if (git(['status', '--porcelain', '--untracked-files=no'])) throw new Stop('chromium\\src has uncommitted changes. Commit them first.');
  git(['branch', '-f', `quickweb-${v}`, 'HEAD']);
  run(`Returning to ${old}`, 'git', ['-C', SRC, 'checkout', '-q', '-B', 'quickweb', `quickweb-${old}`]);
  setVersion(GCLIENT, old); rmSync(SYNCED, {force: true});
  bat('Downloading the libraries of this version', 'sync.cmd'); bat('Running the hooks', 'hooks.cmd'); bat('Generating the build files', 'gen.cmd');
  say(`The source is at ${old} again, and your work on ${v} is in the branch quickweb-${v}. Until you rebuild, use out\\Previous\\quickweb.exe.`);
}

const [mode = 'update', arg] = process.argv.slice(2);
try {
  if (mode !== 'check') lock();
  if (mode === 'finish') await finish();
  else if (mode === 'back') back();
  else if (['update', 'check', 'to'].includes(mode)) {
    if (mode === 'to' && !new RegExp(`^${VERSION.source}$`).test(arg ?? '')) throw new Stop('Give a version, such as: update.cmd to 159.0.8154.113');
    const target = mode === 'to' ? arg : arg ?? await latest(), now = released();
    console.log(`QuickWeb is based on ${now}. ${mode === 'to' || arg ? 'Requested' : 'Most Chrome users have'} ${target}.`);
    if (mode !== 'to' && !arg && compare(target, now) <= 0) console.log('Up to date.');
    else if (mode === 'check') { fetchTag(target); checkPatches(target); process.exitCode = 10; console.log('An update is available. Run update.cmd to install it.'); }
    else { prepare(target); await finish(); }
  } else throw new Stop('Usage: update.cmd [check | to VERSION | finish | back]');
} catch (e) {
  if (!(e instanceof Stop)) throw e;
  console.error(`\nStopped: ${e.message}`); process.exitCode = 1;
}
