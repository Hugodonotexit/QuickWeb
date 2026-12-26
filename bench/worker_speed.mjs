// Work done per second by a page's workers, to check that heavy pages can use all cores. Usage: node worker_speed.mjs [workers...]
// The page runs with and without QuickWeb's preference for the cores with the larger cache.
import {browser} from './cdp.mjs';
const counts = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1, 4, 32];
for (const n of counts) for (const [name, flags] of [['on', []], ['off', ['--disable-features=LargeCacheCores']]]) await browser('Baseline', {flags: ['--headless=new', ...flags]}, async ({page}) => {
  const ev = await page('data:text/html,<title>workers</title>');
  const total = await ev(`const url=URL.createObjectURL(new Blob(['onmessage=()=>{const end=performance.now()+3000;let n=0,x=1;while(performance.now()<end){for(let i=0;i<1e5;i++)x=Math.imul(x,1103515245)+12345|0;n++}postMessage(n)}']));
    const ws=Array.from({length:${n}},()=>new Worker(url));await new Promise(r=>setTimeout(r,1000));
    return (await Promise.all(ws.map(w=>new Promise(r=>{w.onmessage=e=>r(e.data);w.postMessage(0)})))).reduce((a,b)=>a+b,0)`);
  console.log(`${String(n).padStart(2)} workers, preference ${name.padEnd(3)}: ${(total / 3000).toFixed(1)}`);
});
process.exit(0);
