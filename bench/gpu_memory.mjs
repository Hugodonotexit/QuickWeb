// Memory of the graphics process with a page full of pictures, before and after its window is minimized. Opens a window for about 70 seconds.
// Usage: node gpu_memory.mjs [outdir or path of a browser]...   One after the other.
import {browser, sleep} from './cdp.mjs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
const builds = process.argv.length > 2 ? process.argv.slice(2) : ['Baseline'];
const page = `<title>pictures</title><body style="margin:0"><script>(async()=>{for(let i=0;i<48;i++){const c=new OffscreenCanvas(1600,1000),x=c.getContext('2d'),d=x.createImageData(1600,1000);for(let j=0;j<d.data.length;j++)d.data[j]=(j*(i+3)*2654435761>>>13)&255|(j%4===3?255:0);x.putImageData(d,0,0);const m=new Image;m.src=URL.createObjectURL(await c.convertToBlob({type:'image/jpeg'}));m.width=800;await m.decode();document.body.append(m)}
for(let y=0;y<document.body.scrollHeight;y+=300){scrollTo(0,y);await new Promise(r=>setTimeout(r,60))}document.title='ready'})()</script>`;
const srv = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(page); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
const X = process.env.X ?? 60; // where the window goes, to run two at a time next to each other
const watch = (pid, secs) => execFileSync('powershell.exe', ['-NoProfile', '-Command', `1..${secs / 3} | % { $p = Get-Process -Id ${pid}; '{0:n0}{1}' -f ($p.PrivateMemorySize64/1MB), $(if ("$($p.PriorityClass)" -eq 'Idle') {'i'}); Start-Sleep 3 }`], {encoding: 'utf8'}).trim().split(/\s+/).join(' ');
for (const b of builds) try { await browser(b, {flags: ['--window-size=900,800', `--window-position=${X},60`]}, async ({ev, send}) => {
  await ev(`await chrome.tabs.create({url:'http://127.0.0.1:${srv.address().port}/'})`);
  for (let i = 0; i < 100 && !await ev(`return (await chrome.tabs.query({title:'ready'})).length`); i++) await sleep(250);
  const gpu = (await send('SystemInfo.getProcessInfo')).processInfo.find(p => p.type === 'GPU').id, win = await ev(`return (await chrome.windows.getLastFocused()).id`);
  const min = async state => { await ev(`await chrome.windows.update(${win},{state:'${state}'})`); };
  const a = watch(gpu, 24); await min('minimized'); const c = watch(gpu, 24); await min('normal'); const d = watch(gpu, 6);
  console.log(`${b.replace(/.*[\\/]/, '')}, private MB every 3 s:\n  visible   ${a}\n  minimized ${c}\n  back      ${d}`);
}); } catch (e) { console.log(b, e.message); }
srv.close(); srv.closeAllConnections(); process.exit(0);
