// The process that looks for cameras must go away again after a page asked which devices there are, and come back when a page asks again.
// Usage: node camera_service_test.mjs [outdir or path of a browser]...   No window. Takes about 75 seconds, because the process stays for a minute. All builds run at the same time.
import {browser, sleep} from './cdp.mjs';
import {createServer} from 'node:http';
const builds = process.argv.length > 2 ? process.argv.slice(2) : ['Baseline']; let bad = 0;
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>devices</title>'); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
await Promise.all(builds.map(b => browser(b, {flags: ['--headless=new']}, async ({send, page}) => {
  const run = await page(`http://localhost:${srv.address().port}/`);
  const ask = () => run(`return (await navigator.mediaDevices.enumerateDevices()).length`), {execFileSync} = await import('node:child_process');
  const count = root => +execFileSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${root}' | ? CommandLine -match 'video_capture').Count`], {encoding: 'utf8'});
  const root = (await send('SystemInfo.getProcessInfo')).processInfo.find(p => p.type === 'browser').id, first = await ask(); await sleep(2000);
  const during = count(root); await sleep(68000); const after = count(root), again = await ask(); await sleep(1000); const back = count(root);
  const ok = during === 1 && after === 0 && back === 1 && again === first; if (!ok) bad++;
  console.log(`${b.replace(/.*[\\/]/, '')}: ${ok ? 'OK' : 'FAILED'} — ${first} devices; processes: ${during} after asking, ${after} after 70 s, ${back} after asking again (${again} devices)`);
}).catch(e => { bad++; console.log(b, e.message); }))); srv.close(); srv.closeAllConnections(); process.exit(bad ? 1 : 0);
