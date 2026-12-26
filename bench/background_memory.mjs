// What a browser does by itself in the background: memory of the pages behind the back button once their tab is hidden, and extra processes minutes after the start.
// Usage: node background_memory.mjs [outdir or path of a browser]...   All at the same time, without windows. Takes 2.5 minutes, because Chromium starts one of them after 2.
import {browser, sleep} from './cdp.mjs';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
const builds = process.argv.length > 2 ? process.argv.slice(2) : ['Baseline'], T0 = Date.now();
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>${q.headers.host}</title><script>keep=new Uint8Array(4e7);for(let i=0;i<keep.length;i+=64)keep[i]=i*7</script>`); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
const mb = pids => +execFileSync('powershell.exe', ['-NoProfile', '-Command', `((Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue).PrivateMemorySize64 | measure -Sum).Sum/1MB`], {encoding: 'utf8'});
await Promise.all(builds.map(b => browser(b, {flags: ['--headless=new', `--host-resolver-rules=MAP * 127.0.0.1:${srv.address().port}`, '--disable-features=HttpsUpgrades']}, async ({ev, send, attach}) => {
  const pages = async () => mb((await send('SystemInfo.getProcessInfo')).processInfo.filter(p => p.type === 'renderer').map(p => p.id)), seen = new Map(), at = [];
  const watch = setInterval(async () => { try { for (const p of (await send('SystemInfo.getProcessInfo')).processInfo) if (!seen.has(p.id)) { seen.set(p.id, p.type); if (Date.now() - T0 > 100000) at.push(`${p.type} after ${((Date.now() - T0) / 1000).toFixed(0)} s`); } } catch {} }, 250);
  const id = await ev(`return (await chrome.tabs.create({url:'http://s0.test/'})).id`); await sleep(1500);
  for (let i = 1; i < 6; i++) { await ev(`await chrome.tabs.update(${id},{url:'http://s${i}.test/'})`); await sleep(1500); }
  const before = await pages(); await ev(`await chrome.tabs.create({url:'about:blank'})`); await sleep(68000); const after = await pages();
  await ev(`await chrome.tabs.update(${id},{active:true})`); await sleep(500); await (await attach((await send('Target.getTargets')).targetInfos.find(t => t.title === 's5.test').targetId))(`history.back()`); await sleep(1500); const title = await ev(`return (await chrome.tabs.get(${id})).title`);
  await sleep(Math.max(0, 145000 - (Date.now() - T0))); clearInterval(watch);
  console.log(`${b.replace(/.*[\\/]/, '')}: pages ${before.toFixed(0)} MB, hidden for a minute ${after.toFixed(0)} MB, back goes to ${title}; new processes after 100 s: ${at.join(', ') || 'none'}`);
}).catch(e => console.log(b, e.message)))); srv.close(); srv.closeAllConnections(); process.exit(0);
