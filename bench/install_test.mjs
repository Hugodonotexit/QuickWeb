// Installs QuickWeb for this Windows user, checks it, installs it again as an update, and uninstalls it.
// Usage: node install_test.mjs [path of QuickWebSetup.exe] [folder to install into]     Stops if QuickWeb is already installed or has a profile, so it never touches yours.
import {spawn, spawnSync, execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
const setup = resolve(process.argv[2] ?? join(import.meta.dirname, '..', 'QuickWebSetup.exe'));
const HOME = process.argv[3] ? resolve(process.argv[3]) : join(process.env.LOCALAPPDATA, 'QuickWeb'), APP = join(HOME, 'Application'), EXE = join(APP, 'quickweb.exe'), OUT = join(import.meta.dirname, '..', 'chromium', 'src', 'out', 'Baseline');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0; const check = (name, ok, info = '') => { failed += !ok; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${info}`); return ok; };
const ps = s => execFileSync('powershell.exe', ['-NoProfile', '-Command', `$ProgressPreference='SilentlyContinue'; ${s}`], {encoding: 'utf8'}).trim();
const UNINSTALL = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const entry = () => { const s = ps(`Get-ChildItem '${UNINSTALL}' | Get-ItemProperty | Where-Object DisplayName -eq 'QuickWeb' | Select-Object DisplayName,DisplayVersion,DisplayIcon,UninstallString,Publisher | ConvertTo-Json`); return s ? JSON.parse(s) : null; };
const shortcuts = () => ps(`Get-ChildItem ([Environment]::GetFolderPath('Programs')),([Environment]::GetFolderPath('Desktop')) -Recurse -Filter 'QuickWeb*.lnk' | ForEach-Object { $_.FullName + ' > ' + (New-Object -ComObject WScript.Shell).CreateShortcut($_.FullName).TargetPath }`).split(/\r?\n/).filter(Boolean);
const browsers = () => ps(`(Get-ChildItem HKCU:\\Software\\Clients\\StartMenuInternet -Name) -join ','`);
const standard = () => ps(`'http','https' | ForEach-Object { (Get-ItemProperty "HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\$_\\UserChoice").ProgId }`);
if (existsSync(HOME) || existsSync(join(process.env.LOCALAPPDATA, 'QuickWeb', 'Application')) || entry()) { console.error('QuickWeb is already installed for this user, or has a profile. Nothing was done.'); process.exit(2); }
const names = () => ps(`Get-ChildItem HKCU:\\Software\\QuickWeb,HKCU:\\Software\\Clients\\StartMenuInternet\\QuickWeb*,HKCU:\\Software\\Classes\\QuickWeb* -Recurse -ErrorAction SilentlyContinue | ForEach-Object { $k=$_; $k.GetValueNames() | ForEach-Object { $v=[string]$k.GetValue($_); if ($v -match "Chromium") { $k.Name + " " + $_ + " = " + $v } } }`);
const before = {standard: standard(), browsers: browsers()}, tmp = mkdtempSync(join(tmpdir(), 'qwinst-')), log = join(tmp, 'setup.log');
const install = () => { const t = Date.now(), r = spawnSync(setup, ['--silent', '--do-not-launch-chrome', ...(process.argv[3] ? [`--install-dir=${HOME}`] : []), '--verbose-logging', `--log-file=${log}`], {timeout: 300000}); return {code: r.status, s: ((Date.now() - t) / 1000).toFixed(1)}; };
const open = async () => { // Starts the installed browser with a throwaway profile and reads a page.
  const dir = mkdtempSync(join(tmp, 'p-')), p = spawn(EXE, [`--user-data-dir=${dir}`, '--headless=new', '--no-first-run', '--remote-debugging-port=0', 'data:text/html,<title>it works</title>'], {stdio: 'ignore'});
  try { for (let i = 0; i < 100; i++) { await sleep(200); try { const [port] = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n'); const t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.type === 'page'); if (t?.title === 'it works') return true; } catch {} } return false; }
  finally { spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']); await sleep(1000); } };
try {
  const a = install(); check('installs', a.code === 0 && existsSync(EXE), `exit code ${a.code}, ${a.s} s, ${(statSync(setup).size / 2 ** 20).toFixed(0)} MB`);
  if (!existsSync(EXE)) throw new Error('not installed\n' + (existsSync(log) ? readFileSync(log, 'utf8').slice(-3000) : ''));
  const version = readdirSync(APP).find(f => /^\d+(\.\d+){3}$/.test(f)), files = readdirSync(join(APP, version), {recursive: true}).map(f => f.toLowerCase());
  const programs = readdirSync(OUT).filter(f => /^(.*\.pak|icudtl\.dat|v8_context_snapshot\.bin|chrome.*\.dll|lib(egl|glesv2)\.dll|vk_swiftshader.*|vulkan-1\.dll|dx(il|compiler)\.dll|d3dcompiler_47\.dll|optimization_guide_internal\.dll)$/i.test(f) && !/\.(lib|pdb)$/.test(f));
  const missing = programs.filter(f => !files.includes(f.toLowerCase())); console.log(`      in the build folder but not installed: ${missing.join(', ') || 'none'}`);
  check('the needed files are there', ['chrome.dll', 'chrome_elf.dll', 'resources.pak', 'icudtl.dat', 'locales\\en-us.pak', 'quickwebfilterlist\\rules', 'quickwebfilterlist\\license'].every(f => files.includes(f)), `${files.length} files`);
  const e = entry(); check('Windows lists it as QuickWeb 0.0.2', e?.DisplayVersion === '0.0.2', JSON.stringify(e));
  const s = shortcuts(); check('its publisher is QuickWeb', e?.Publisher === 'QuickWeb', e?.Publisher); check('it is in the Start menu', s.some(x => /Programs\\/.test(x) && x.toLowerCase().endsWith('\\application\\quickweb.exe')), s.join(' | '));
  check('Windows can offer it as a browser', /QuickWeb/.test(browsers()), browsers());
  check("Windows never shows it as Chromium", !names(), names());
  check('the default browser is unchanged', standard() === before.standard);
  check('it opens a page', await open());
  if (process.env.DRM !== '0') { const d = spawnSync(process.execPath, [join(import.meta.dirname, 'drm_test.mjs'), EXE], {encoding: 'utf8', timeout: 120000}); check('protected video plays', d.status === 0 && !/^FAIL/m.test(d.stdout), d.stdout.split('\n').filter(l => /^(PASS|FAIL)/.test(l)).join('; ')); }
  const b = install(); check('installing it again works', b.code === 0, `exit code ${b.code}, ${b.s} s`); check('it still opens a page', await open());
} catch (e) { check('no errors', false, e.message); }
const e = entry();
if (e) {
  const [, prog, args] = e.UninstallString.match(/^"([^"]+)"\s*(.*)$/);
  const r = spawnSync(prog, [...args.split(/\s+/), '--force-uninstall', '--verbose-logging', `--log-file=${log}`], {timeout: 120000});
  for (let i = 0; i < 40 && existsSync(APP); i++) await sleep(500);
  check('uninstalls', !existsSync(EXE) && !entry(), `exit code ${r.status}`); // Chromium returns 19 for a successful uninstall.
  check('no program files are left', !existsSync(APP), existsSync(APP) ? readdirSync(APP, {recursive: true}).join(', ') : '');
  check('no file types are left', !ps(`Get-ChildItem HKCU:\\Software\\Classes -Name | Where-Object { $_ -match '^QuickWeb' }`));
  check('no shortcuts are left', !shortcuts().length, shortcuts().join(' | '));
  check('the list of browsers is as before', browsers() === before.browsers, browsers());
  check('the default browser is as before', standard() === before.standard);
  console.log(`      left in ${HOME}: ${existsSync(HOME) ? readdirSync(HOME, {recursive: true}).slice(0, 10).join(', ') || 'an empty folder' : 'nothing'}`);
  if (existsSync(HOME) && !existsSync(join(HOME, 'User Data', 'Default'))) rmSync(HOME, {recursive: true, force: true}); // It wasn't there before, and holds no profile.
}
if (failed) console.log(`Log: ${log}`); else try { rmSync(tmp, {recursive: true, force: true, maxRetries: 5}); } catch {}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
