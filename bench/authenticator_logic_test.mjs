// Tests the code of chrome://authenticator that needs no browser: codes, links, exports, encryption, and how several PCs sync.
// Usage: node authenticator_logic_test.mjs. Node runs the TypeScript as it is.
import assert from 'node:assert/strict';
import {createDecipheriv, createHmac, pbkdf2Sync, randomBytes} from 'node:crypto';
import {registerHooks} from 'node:module';
registerHooks({resolve: (name, context, next) => { try { return next(name, context); } catch (e) { if (!name.endsWith('.js')) throw e; return next(name.slice(0, -3) + '.ts', context); } }});
const D = new URL('../chromium/src/chrome/browser/resources/quickweb_authenticator/', import.meta.url).href;
const o = await import(D + 'otp.ts'), a = await import(D + 'account.ts'), v = await import(D + 'vault.ts'), {Model, NeedPasswordError} = await import(D + 'model.ts');
let failed = 0; const t = async (name, f) => { try { await f(); console.log('PASS ', name); } catch (e) { console.log('FAIL ', name, e.stack.split('\n').slice(0, 5).join('\n')); failed++; } };
const b32=s=>o.base32Encode(Buffer.from(s));
await t('base32 RFC 4648',()=>{for(const [x,y] of [['f','MY'],['fo','MZXQ'],['foo','MZXW6'],['foob','MZXW6YQ'],['fooba','MZXW6YTB'],['foobar','MZXW6YTBOI']]){assert.equal(b32(x),y);assert.equal(Buffer.from(o.base32Decode(y)).toString(),x)}
 assert.equal(Buffer.from(o.base32Decode('mzxw 6ytb-oi======')).toString(),'foobar');for(const bad of ['','A','ABC','MZXW1','M!'])assert.equal(o.base32Decode(bad),null)});
await t('HOTP RFC 4226',async()=>{const s=b32('12345678901234567890');const w=['755224','287082','359152','969429','338314','254676','287922','162583','399871','520489'];for(let i=0;i<10;i++)assert.equal(await o.hotp(s,i,6,'SHA1'),w[i])});
await t('TOTP RFC 6238',async()=>{const seed='1234567890'.repeat(7);const L={SHA1:20,SHA256:32,SHA512:64};
 const W={59:['94287082','46119246','90693936'],1111111109:['07081804','68084774','25091201'],1111111111:['14050471','67062674','99943326'],1234567890:['89005924','91819424','93441116'],2000000000:['69279037','90698825','38618901'],20000000000:['65353130','77737706','47863826']};
 for(const [s,r] of Object.entries(W))for(const [i,g] of ['SHA1','SHA256','SHA512'].entries())assert.equal(await o.totp(b32(seed.slice(0,L[g])),s*1000,30,8,g),r[i])});
await t('all algorithms against node',async()=>{for(let i=0;i<400;i++){const g=o.ALGORITHMS[i%4],k=randomBytes(1+i%150),c=i*7919*(i%3?1:4e6);const m=Buffer.alloc(8);m.writeBigUInt64BE(BigInt(c));
 const h=createHmac(g.toLowerCase(),k).update(m).digest();const p=Buffer.concat([h,Buffer.alloc(8)]);const f=h.at(-1)&15;const e=String((p.readUInt32BE(f)&0x7fffffff)%1e6).padStart(6,'0');assert.equal(await o.hotp(o.base32Encode(k),c,6,g),e)}});
await t('otpauth',()=>{const x=a.parseOtpauth('otpauth://totp/ACME%20Co:john@example.com?secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ&issuer=ACME%20Co&algorithm=SHA256&digits=8&period=60');
 assert.deepEqual(x,{issuer:'ACME Co',name:'john@example.com',secret:'HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ',algorithm:'SHA256',digits:8,type:'totp',period:60,counter:0});assert.deepEqual(a.parseOtpauth(a.toOtpauth(x)),x);
 const y=a.parseOtpauth('otpauth://hotp/me?secret=mzxw6ytb&counter=5');assert.equal(y.counter,5);assert.equal(y.name,'me');assert.deepEqual(a.parseOtpauth(a.toOtpauth(y)),y);
 const z={...x,issuer:'A:b & c?#%',name:'ü 100% 日本'};assert.deepEqual(a.parseOtpauth(a.toOtpauth(z)),z);
 for(const bad of ['otpauth://totp/x','otpauth://totp/x?secret=1','otpauth://steam/x?secret=MZXW6','https://x','otpauth://totp/x?secret=MZXW6&algorithm=FOO'])assert.equal(a.parseOtpauth(bad),null);
 assert.equal(a.parseOtpauth('otpauth://totp/%E0%A4%A?secret=MZXW6').name,'%E0%A4%A');assert.equal(a.parseOtpauth('otpauth://totp/x?secret=MZXW6&digits=99&period=0').digits,6)});
const vi=x=>{const r=[];let b=BigInt.asUintN(64,BigInt(x));do{let c=Number(b&127n);b>>=7n;r.push(b?c|128:c)}while(b);return Buffer.from(r)};
const F=(n,x)=>typeof x==='number'?Buffer.concat([vi(n<<3),vi(x)]):Buffer.concat([vi(n<<3|2),vi(Buffer.from(x).length),Buffer.from(x)]);
const mig=(accs,tail=[])=>'otpauth-migration://offline?data='+encodeURIComponent(Buffer.concat([...accs.map(p=>F(1,Buffer.concat(p))),...tail]).toString('base64'));
await t('Google Authenticator export',()=>{
 const known=a.parseMigration('otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZTAC');
 assert.equal(known.accounts[0].secret,'JBSWY3DPEHPK3PXP');assert.equal(known.accounts[0].name,'alice@google.com');assert.equal(known.accounts[0].issuer,'Example');
 const m=a.parseMigration(mig([[F(1,'k1'),F(2,'GitHub:me'),F(3,'GitHub'),F(4,1),F(5,1),F(6,2)],[F(1,'k2'),F(2,'you'),F(4,3),F(5,2),F(6,1),F(7,300)],[F(1,'k3'),F(2,'q'),F(6,9)]],[F(2,1),F(3,3),F(4,1),F(5,-12345)]));
 assert.equal(m.accounts.length,2);assert.equal(m.skipped,1);assert.equal(m.batchSize,3);assert.equal(m.batchIndex,1);assert.equal(m.accounts[0].name,'me');
 assert.deepEqual([m.accounts[1].algorithm,m.accounts[1].digits,m.accounts[1].type,m.accounts[1].counter],['SHA512',8,'hotp',300]);
 for(const bad of ['otpauth-migration://offline?data=%%%','otpauth-migration://offline?data=CjE=','otpauth-migration://offline'])assert.equal(a.parseMigration(bad),null)});
const acc=(name,sec='MZXW6')=>({issuer:'I',name,secret:sec,algorithm:'SHA1',digits:6,type:'totp',period:30,counter:0});
await t('lists',()=>{let {entries:e,added}=a.addAccounts([],[acc('a'),acc('a'),acc('b')],5);assert.equal(added,2);assert.equal(a.addAccounts(e,[acc('A')],6).added,0);
 const gone=e.map((x,i)=>i?x:{id:x.id,modified:9,deleted:true});assert.deepEqual(a.mergeEntries(e,gone),gone);assert.ok(a.sameEntries(a.mergeEntries(gone,e),gone));
 // Random edits on three PCs: any order of merging ends the same, and settles.
 for(let r=0;r<500;r++){const pick=k=>Math.floor(Math.random()*k);const mk=()=>Array.from({length:6},()=>pick(4)?{...acc('n'+pick(3)),id:'i'+pick(6),modified:pick(4),place:pick(3),placed:pick(3)}:{id:'i'+pick(6),modified:pick(4),deleted:true});
  const u=l=>[...new Map(l.map(x=>[x.id,x])).values()];const [p,q]=[u(mk()),u(mk())];const pq=a.mergeEntries(p,q),qp=a.mergeEntries(q,p);assert.ok(a.sameEntries(pq,qp));assert.ok(a.sameEntries(a.mergeEntries(pq,q),pq));assert.ok(a.sameEntries(a.mergeEntries(pq,p),pq))}
 assert.deepEqual(a.parseEntries(JSON.parse(JSON.stringify(gone))),gone);assert.throws(()=>a.parseEntries({}));assert.equal(a.parseEntries([null,{id:'x'},{id:3,secret:'MZXW6'}]).length,0);
 assert.ok(a.matchesSearch(acc('Bob'),'i bo'));assert.ok(a.matchesSearch(acc('Bob'),''));assert.ok(!a.matchesSearch(acc('Bob'),'x'))});
const named=(...l)=>l.map((name,i)=>({...acc(name),id:'i'+i,modified:5,place:0,placed:0})),order=e=>a.sortAccounts(e.filter(a.isAccount)).map(x=>x.name).join('');
await t('order',()=>{const e=named('c','a','b');assert.equal(order(e),'abc');assert.deepEqual(a.arrange(e,['i1','i2','i0'],9),e);const m=a.arrange(e,['i0','i1','i2'],9);assert.equal(order(m),'cab');assert.ok(m.every(x=>x.modified===5&&x.placed===9));assert.ok(!a.sameEntries(e,m));
 assert.deepEqual(a.parseEntries(JSON.parse(JSON.stringify(m))),m);assert.equal(a.parseEntries([{...m[0],placed:0}])[0].place,0);assert.equal(a.parseEntries([{...m[0],place:-1,placed:'x'}])[0].placed,0);
 // Only what moved changes, a new one goes last, and one that isn't known or not mentioned does no harm.
 const n=a.arrange(m,['i1','i0','i2'],1);assert.equal(order(n),'acb');assert.equal(n[2],m[2]);assert.ok(n[0].placed===10);const w=a.addAccounts(n,[acc('0')],7).entries;assert.equal(order(w),'acb0');assert.equal(order(a.arrange(w,['i2','gone'],20)),'bac0');
 // An older QuickWeb forgets the order, and mustn't win with that. An edit on one PC and a move on another both stay.
 const old=n.map(x=>({...x,place:0,placed:0}));for(const z of [a.mergeEntries(old,n),a.mergeEntries(n,old)])assert.ok(a.sameEntries(z,n));
 const edited=e.map(x=>x.id==='i0'?{...x,name:'z',modified:6}:x);for(const z of [a.mergeEntries(edited,m),a.mergeEntries(m,edited)])assert.equal(order(z),'zab');
 const gone=m.map(x=>x.id==='i1'?{id:x.id,modified:6,deleted:true}:x);assert.equal(order(a.arrange(gone,['i2','i1','i0'],30)),'bc')});
await t('vault',async()=>{const k=await v.createKey('pä55');const s=await v.seal([1,'ü'],k);assert.ok(v.isSealed(JSON.parse(JSON.stringify(s))));assert.deepEqual((await v.openWithPassword(s,'pa\u030855'.replace('a\u0308','a\u0308'))).value,[1,'ü']);
 await assert.rejects(v.openWithPassword(s,'no'),v.WrongPasswordError);await assert.rejects(v.openWithKey({...s,data:s.data.replace(/^./,c=>c==='A'?'B':'A')},k),v.WrongPasswordError);
 const kk=pbkdf2Sync('pä55'.normalize('NFKC'),Buffer.from(s.salt,'base64'),600000,32,'sha256');const d=Buffer.from(s.data,'base64');const c=createDecipheriv('aes-256-gcm',kk,Buffer.from(s.iv,'base64'));c.setAuthTag(d.subarray(-16));assert.equal(c.update(d.subarray(0,-16),null,'utf8')+c.final('utf8'),'[1,"ü"]');
 assert.notEqual((await v.seal(1,k)).iv,(await v.seal(1,k)).iv);assert.ok(!v.isSealed({...s,iterations:1e9}))});
const make=(name,secret='JBSWY3DPEHPK3PXP')=>({issuer:'I',name,secret,algorithm:'SHA1',digits:6,type:'totp',period:30,counter:0});
const cloud=()=>({text:'',pcs:[]});
class PC{constructor(c){this.c=c;this.local='';this.rev='0';this.on=false;this.readable=true;this.pages=[];this.writes=0;this.ready=true;c.pcs.push(this)}
 page(){const m=new Model({getState:async()=>({local:this.local,revision:this.rev,readable:this.readable,synced:this.c.text,syncOn:this.on,syncReady:this.ready,places:{},menu:'',language:'en'}),
  setLocal:async(x,r)=>{if(r!==this.rev)return'';this.local=x;this.rev=String(+r+1);this.tell(m);return this.rev},setSynced:async x=>{assert(JSON.parse(x).accounts===undefined);if(++this.writes>50)throw Error('loop');this.c.text=x;for(const p of this.c.pcs)p.tell(m);return true},setSyncOn:async on=>{this.on=on;this.tell(m);return true}},()=>{});
  this.pages.push(m);return m}
 tell(but){for(const p of this.pages)if(p!==but)p.refresh().catch(e=>{this.err=e})}}
const names=m=>m.accounts.map(a=>a.name).sort().join();
const settle=()=>new Promise(r=>setTimeout(r,2500));
await t('add, two pages, password, lock',async()=>{const p=new PC(cloud()),a=p.page(),b=p.page();await a.refresh();await b.refresh();
 assert.equal(await a.add([make('x'),make('y')]),2);assert.equal(await a.add([make('x')]),0);await settle();assert.equal(names(b),'x,y');
 await a.setPassword('pw');await settle();assert.equal(b.status,'locked');assert(!p.local.includes('JBSW'));
 await assert.rejects(b.unlock('no'));assert.equal(b.status,'locked');await b.unlock('pw');assert.equal(names(b),'x,y');
 await a.lock();assert.equal(a.accounts.length,0);await assert.rejects(a.add([make('z')]));await a.unlock('pw');await a.setPassword(null);await settle();assert.equal(names(b),'x,y');assert(!b.hasPassword)});
await t('sync, join, delete, change password',async()=>{const c=cloud(),p=new PC(c),q=new PC(c),a=p.page(),b=q.page();await a.refresh();await b.refresh();
 await a.add([make('x')]);await b.add([make('y')]);await assert.rejects(a.setSync(true),NeedPasswordError);await a.setPassword('one');await a.setSync(true);assert(c.text);assert(!c.text.includes('JBSW'));await settle();
 assert(b.mustJoinSync);await assert.rejects(b.joinSync('bad'));assert.equal(names(b),'y');await b.joinSync('one');await settle();assert.equal(names(a),'x,y');assert.equal(names(b),'x,y');
 await b.change(e=>e.map(x=>x.name==='x'?{id:x.id,modified:x.modified+1,deleted:true}:x));await settle();assert.equal(names(a),'y');
 await a.setPassword('two');await settle();assert(b.needsSyncPassword);await b.add([make('z')]);await settle();assert.equal(names(a),'y');await b.joinSync('two');await settle();assert.equal(names(a),'y,z');assert.equal(names(b),'y,z');
 await a.setPassword(null);assert(!p.on);assert(c.text);assert(p.writes<12&&q.writes<12);assert(!p.err&&!q.err)});
await t('the order syncs, and is in the backup',async()=>{const c=cloud(),p=new PC(c),q=new PC(c),m=p.page(),n=q.page(),shown=x=>a.sortAccounts(x.accounts).map(y=>y.name).join('');await m.refresh();await n.refresh();await m.add([make('x'),make('y'),make('z')]);await m.setPassword('one');await m.setSync(true);await settle();await n.joinSync('one');
 const ids=Object.fromEntries(m.accounts.map(x=>[x.name,x.id]));await m.change(e=>a.arrange(e,[ids.z,ids.x,ids.y],Date.now()));await settle();assert.equal(shown(m),'zxy');assert.equal(shown(n),'zxy');const copy=await n.makeBackup();const r=new PC(cloud()).page();await r.refresh();await r.add(await r.readBackup(copy,'one'));assert.equal(shown(r),'zxy');assert(p.writes<12&&q.writes<12)});
await t('not ready: nothing is sent',async()=>{const c=cloud(),p=new PC(c),a=p.page();p.ready=false;await a.refresh();await a.setPassword('k');await a.setSync(true);await a.add([make('x')]);assert.equal(c.text,'');p.ready=true;await a.refresh();assert(c.text)});
await t('reset, unreadable, backup',async()=>{const c=cloud(),p=new PC(c),a=p.page();await a.refresh();await a.add([make('x')]);const plain=await a.makeBackup();await a.setPassword('k');const sealed=await a.makeBackup();assert(!sealed.includes('JBSW'));await a.setSync(true);await a.lock();
 await a.reset();assert.equal(a.status,'open');assert.equal(names(a),'');assert(c.text);assert(!p.on);
 assert.equal((await a.readBackup(plain))[0].name,'x');await assert.rejects(a.readBackup(sealed),NeedPasswordError);assert.equal((await a.readBackup(sealed,'k'))[0].name,'x');await assert.rejects(a.readBackup(sealed,'z'));
 assert.equal((await a.readBackup('otpauth://totp/q?secret=MZXW6\r\n\r\nfoo')).length,1);assert.equal(await a.readBackup('hello'),null);assert.equal(await a.readBackup('{"a":1}'),null);
 assert.equal(await a.add(await a.readBackup(plain)),1);p.readable=false;await a.refresh();assert.equal(a.status,'unreadable');p.readable=true;await a.reset();assert.equal(a.status,'open')});
await t('forgotten sync password',async()=>{const c=cloud(),p=new PC(c),q=new PC(c),a=p.page(),b=q.page();await a.refresh();await b.refresh();await a.add([make('x')]);await a.setPassword('one');await a.setSync(true);await b.add([make('y')]);await settle();
 await assert.rejects(b.replaceSynced(),NeedPasswordError);await b.setPassword('new');assert(b.mustJoinSync);await b.replaceSynced();await settle();assert(q.on&&!b.mustJoinSync&&!b.needsSyncPassword);assert(a.needsSyncPassword);await a.joinSync('new');await settle();assert.equal(names(a),'x,y');assert.equal(names(b),'x,y')});
// Attacks.
await t('attack: a copy with a weak key is refused',async()=>{const s=await v.seal([],await v.createKey('x'));for(const iterations of [1,1000,599999,1e9,NaN,'600000'])assert.ok(!v.isSealed({...s,iterations}))});
await t('attack: files made to hang the page',async()=>{const m=new Model({},()=>{});m.status='open';for(const s of [' '.repeat(2e5)+'x','\n'.repeat(2e5)+'x',' \n'.repeat(1e5),'otpauth://totp/'.repeat(2e4),'otpauth-migration://offline?'+'&data'.repeat(1e5)]){const b=performance.now();await m.readBackup(s);a.parseOtpauth(s);a.parseMigration(s);assert.ok(performance.now()-b<300,`${performance.now()-b} ms`)}});
await t('attack: names that look like others',()=>{const x=a.parseOtpauth('otpauth://totp/a%0Ab%00?secret=MZXW6&issuer='+encodeURIComponent('\u202eelgooG\u2066\u200b'));assert.equal(x.issuer,'elgooG');assert.equal(x.name,'a b');assert.equal(a.parseOtpauth('otpauth://totp/'+'y'.repeat(1e5)+'?secret=MZXW6').name.length,256)});
await t('attack: a changed or swapped synced copy',async()=>{const c=cloud(),p=new PC(c),m=p.page();await m.refresh();await m.add([make('x')]);await m.setPassword('one');await m.setSync(true);const good=c.text,evil=JSON.stringify(await v.seal([],await v.createKey('evil')));
 for(const s of [evil,'{}','[]','[{"id":"z","secret":"MZXW6"}]','x',JSON.stringify({...JSON.parse(good),data:'AAAA'})]){c.text=s;await m.refresh().catch(()=>{});assert.equal(names(m),'x');assert(m.hasPassword)}});
await t('attack: a slow tab can\'t undo a new password',async()=>{const p=new PC(cloud()),m=p.page(),q=p.page();await m.refresh();await q.refresh();await m.add([make('x')]);await settle();p.tell=()=>{};await m.setPassword('one');await assert.rejects(q.add([make('y')]));assert(!p.local.includes('JBSW'));await q.refresh();assert.equal(q.status,'locked')});
await t('the current password is checked',async()=>{const p=new PC(cloud()),m=p.page();await m.refresh();await m.add([make('x')]);await m.setPassword('one');await assert.rejects(m.checkPassword('two'),v.WrongPasswordError);await m.checkPassword('one')});
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
