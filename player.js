/* Night Sounds player: plays all night without ever looping a file.
 *
 * Why it works this way. iPhone Safari cannot loop an audio file cleanly: at the
 * end it stops, seeks back to zero and starts again, which is heard as the sound
 * dropping out and coming back. It also pauses Web Audio when the phone locks and
 * ignores volume set from a page. So:
 *   - Two <audio> elements take turns. Each plays a rendered pass of a few minutes
 *     whose first and last 8 seconds are faded in the samples themselves. The next
 *     one starts while the current one is fading, so there is never a gap and
 *     neither ever reaches a loop point.
 *   - While one plays, the next pass is rendered with new starting points and new
 *     random events (audio-core.js). Everything it needs is already in memory.
 *   - If a new pass is not ready in time, the last one is played again through the
 *     same crossfade. If even that is refused, the current element still has
 *     `loop` set as a last resort, so it can dip but not go silent.
 *
 * Volumes, the crossfades and the sleep timer's fade are all baked into the PCM.
 */
(function(root){
'use strict';
const A=root.NightAudio;
const CROSS=8;                      // seconds two passes overlap
const PASSES=[1,3,5,6,7,8];         // 30 s chunks per pass: a quick start, then 90 s, then 2.5 to 4 minutes at random
const DIR='audio/v4/',STORE='night-sounds-audio-v4';
// Seconds between events (after one ends, before the next begins) at each setting.
const GAPS={
 roll:[[150,300],[50,120],[14,45]],
 walk:[null,[14,60],[3,14]],
 gust:[null,[25,70],[4,22]],
 creak:[null,[10,34],[3,12]],gull:[null,[50,150],[18,60]]
};

/* ---------- Files: network once, then this device ---------- */
const memory=new Map(),pending=new Map(),stored=new Set();let manifest=null,shelf=null;
const shelfReady=(async()=>{
 if(!('caches'in root)||!root.isSecureContext)return;
 try{
  shelf=await root.caches.open(STORE);
  for(const r of await shelf.keys())stored.add(r.url.split('/').pop());
  for(const k of await root.caches.keys())if(k.startsWith('night-sounds-audio-')&&k!==STORE)root.caches.delete(k);
 }catch{shelf=null;}
})();
const onHand=name=>memory.has(name)||stored.has(name);
function file(name){
 if(memory.has(name))return Promise.resolve(memory.get(name));
 if(pending.has(name))return pending.get(name);
 const work=(async()=>{
  await shelfReady;const url=DIR+name;let data=null;
  if(shelf&&stored.has(name))try{const hit=await shelf.match(url);if(hit)data=await hit.arrayBuffer();}catch{}
  if(!data){
   const response=await fetch(url);if(!response.ok)throw Error('load');
   data=await response.arrayBuffer();
   if(shelf)shelf.put(url,new Response(data.slice(0),{headers:{'Content-Type':'audio/mp4'}})).then(()=>stored.add(name)).catch(()=>{});
  }
  memory.set(name,data);return data;
 })();
 pending.set(name,work);const clear=()=>pending.delete(name);work.then(clear,clear);return work;
}
async function loadManifest(){
 if(manifest)return manifest;await shelfReady;const url=DIR+'manifest.json';
 try{const r=await fetch(url,{cache:'no-cache'});if(!r.ok)throw 0;const copy=r.clone();manifest=await r.json();if(shelf)shelf.put(url,copy).catch(()=>{});}
 catch{const hit=shelf&&await shelf.match(url).catch(()=>null);if(!hit)throw Error('load');manifest=await hit.json();}
 return manifest;
}
let decoder=null;
function decode(data,rate){
 const Offline=root.OfflineAudioContext||root.webkitOfflineAudioContext;decoder=decoder||new Offline(2,rate,rate);
 return new Promise((ok,no)=>{const p=decoder.decodeAudioData(data.slice(0),ok,no);if(p&&p.then)p.then(ok,no);}).then(b=>{
  if(b.sampleRate!==rate)throw Error('decode');
  return Array.from({length:Math.min(2,b.numberOfChannels)},(_,c)=>b.getChannelData(c));});
}

/* ---------- Rendering one pass ---------- */
const active=mix=>Object.keys(mix.sounds).filter(id=>mix.sounds[id].on&&mix.sounds[id].vol>0&&manifest.sounds[id]);
const kindsFor=(id,mix)=>{const out={},clips=manifest.sounds[id].clips||{},level=mix.sounds[id].extra;
 for(const kind of Object.keys(clips)){const gap=(GAPS[kind]||[])[Number.isInteger(level)?level:1];if(gap)out[kind]={clips:clips[kind],gap};}return out;};

/* history[id] = how the pass before ended and what was heard when (audio-core remember).
   carry[id]   = when the next clip of each kind is due. */
async function render(ask){
 try{return await compose(ask,root.navigator.onLine===false);}
 catch(e){if(e.message!=='load'&&e.name!=='TypeError')throw e;return compose(ask,true);}      // no network after all: use what this device has
}
async function compose({mix,chunks,startAt,end,fade,quick,history,carry,seed,signal,progress,calm},offline){
 const m=await loadManifest(),rate=m.sampleRate,ids=active(mix),rand=A.rng(seed),C=m.chunkFrames;
 if(!ids.length)throw Error('empty');
 const {gains}=A.mixGains(ids.map(id=>{const s=m.sounds[id];return{vol:mix.sounds[id].vol,peak:s.peak,clipPeak:Math.max(0,...Object.values(s.clips||{}).flat().map(c=>c.peak))};}),mix.master);
 // The timer ends inside this pass, or so soon after it that one more pass would be a stub: finish here.
 let n=chunks,frames=chunks*C,last=false;
 if(end){const left=end-startAt,most=9*C/rate;if(left<=frames/rate+20&&left<=most){frames=Math.max(rate,Math.round(left*rate));n=Math.ceil(frames/C);last=true;}}
 const seconds=frames/rate,plan={};
 for(const id of ids){
  const s=m.sounds[id],h=history[id],have=k=>onHand(s.files[k]);
  const ask={chunks:s.files.length,length:n,heads:A.headsOf(s.edges),...h,rand};
  const picked=offline?A.pickStart({...ask,have}):A.pickStart(ask);if(picked===null)throw Error('load');
  plan[id]={start:picked};
  plan[id].clips=A.planClips({kinds:kindsFor(id,mix),from:quick?1.5:CROSS*.6,to:seconds-(last?0:CROSS*.6),carry:carry[id]||(carry[id]={}),rand});
 }
 const mixer=A.createPassMixer({chunkFrames:C,padFrames:m.padFrames,joinFade:m.joinFade,rate},{chunks:n,frames,
  fadeIn:Math.round((quick||CROSS)*rate),fadeOut:last?0:CROSS*rate,gain:end&&startAt+seconds>end-fade?t=>A.timerGain(startAt+t,end,fade):null});
 const parts=[],sounding=new Map();
 const need=j=>ids.map(id=>{const p=file(m.sounds[id].files[plan[id].start+j]);p.catch(()=>{});return p;});
 let next=need(0);
 for(let j=0;j<n;j++){
  const now=next;next=j+1<n?need(j+1):[];
  mixer.begin(j);
  for(let i=0;i<ids.length;i++){
   const id=ids[i];mixer.bed(id,await decode(await now[i],rate),gains[i]);if(signal.aborted)throw Error('cancelled');
   for(const c of plan[id].clips){
    if(offline&&!onHand(m.sounds[id].clips[c.kind][c.index].file))continue;
    const clip=m.sounds[id].clips[c.kind][c.index],at=c.at*rate;
    if(at>=(j+1)*C||at+clip.s*rate+rate<=j*C)continue;
    const key=id+c.at;let data=sounding.get(key);
    if(!data){try{data=await decode(await file(clip.file),rate);}catch(e){if(signal.aborted)throw Error('cancelled');data=[new Float32Array(1)];}sounding.set(key,data);}
    const l=gains[i]*c.gain*Math.pow(10,c.side/40),r=gains[i]*c.gain*Math.pow(10,-c.side/40);
    mixer.clip(c.flip&&data[1]?[data[1],data[0]]:data,at,l,r);
    if(at+data[0].length<=(j+1)*C)sounding.delete(key);
   }
  }
  parts.push(new Blob([mixer.finish()]));if(progress)progress((j+1)/n);
  if(calm&&j<n-1)await new Promise(r=>setTimeout(r,250));          // minutes to spare: spread the work out
  if(signal.aborted)throw Error('cancelled');
 }
 const after={};for(const id of ids)after[id]=A.remember(history[id],{start:plan[id].start,n,overlap:CROSS*rate/C,edges:m.sounds[id].edges});
 return{blob:new Blob([A.wavHeader(frames,2,rate),...parts],{type:'audio/wav'}),seconds,last,after,plan,stats:mixer.stats};
}

/* ---------- Two elements taking turns ---------- */
function create(elements,{renderPass=render}={}){             // renderPass: replaced in tests/player.test.cjs only
 const decks=elements.map(el=>({el,url:null,pass:null}));
 const silence=URL.createObjectURL(new Blob([A.wavHeader(16000,2,32000),new Int16Array(32000)],{type:'audio/wav'}));
 // iPhone ignores element.volume; everywhere else a quick swap can be faded.
 const canFade=(()=>{try{const a=document.createElement('audio');a.volume=.5;return a.volume===.5;}catch{return false;}})();
 let state='idle',mix=null,cur=null,nxt=null,job=null,ticker=0,armed=0,step=0,handing=false,startedAt=0;
 let history={},carry={},end=0,fade=0,queued=null,seed=(Date.now()^(Math.random()*2**31))>>>0;
 const on={state(){},error(){},progress(){},done(){}};
 const other=d=>decks[d===decks[0]?1:0];
 const listened=()=>cur&&cur.pass?cur.pass.startAt+Math.min(cur.el.currentTime,cur.pass.seconds):startedAt;
 function set(s){if(state!==s){state=s;}on.state(s);}
 function drop(d){if(d.url&&!decks.some(q=>q!==d&&q.url===d.url))URL.revokeObjectURL(d.url);d.url=null;d.pass=null;}
 function mount(d){d.el.src=d.url;d.el.load();}
 function load(d,pass){const old=d.url;d.url=pass.url||URL.createObjectURL(pass.blob);d.pass=pass;d.at=0;d.fails=0;d.busy=false;d.el.loop=!pass.last;try{d.el.volume=1;}catch{}mount(d);if(old&&old!==d.url&&!decks.some(q=>q!==d&&q.url===old))URL.revokeObjectURL(old);}
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 /* Start an element. A browser can refuse a file it plays fine a moment later
    (WebKit does), so a refusal is met with a few quiet retries before anything else. */
 async function go(d,from=0){
  const pass=d.pass;d.busy=true;
  try{
   for(let n=0;;n++){
    try{
     if(from&&Math.abs(d.el.currentTime-from)>.4)try{d.el.currentTime=from;}catch{}
     await d.el.play();if(d.pass!==pass)throw Error('cancelled');
     if(from&&d.el.currentTime<from-.4)try{d.el.currentTime=from;}catch{}
     return;
    }catch(e){
     if(d.pass!==pass||state==='paused'&&e.name==='AbortError')throw Error('cancelled');
     if(e.name==='NotAllowedError'||n>=7)throw e;
     await wait(50*(n+1));if(d.pass!==pass)throw Error('cancelled');
     if(d.el.error||n>1)mount(d);
    }
   }
  }finally{if(d.pass===pass)d.busy=false;}
 }
 // An element broke on its own: load the same pass again, at the same place if it was the one being heard.
 function broken(d){
  if(!d.pass||!d.url||d.busy||state==='idle'||d.leaving)return;
  const pass=d.pass;
  if(d===cur){
   if(d.fails++>3){stop();on.error('interrupted');return;}
   const at=d.at;mount(d);if(state==='playing')go(d,at).catch(e=>{if(e.message!=='cancelled'&&d===cur){stop();on.error('interrupted');}});
  }else if(d===nxt){
   if(d.fails++>7){nxt=null;drop(d);return;}                       // tick() falls back to the pass that is playing
   setTimeout(()=>{if(d.pass===pass&&d.el.error&&!d.busy)mount(d);},60*d.fails);
  }
 }

 // Call inside the tap: a silent clip on both elements lets either one start later on its own.
 function unlock(){for(const d of decks){d.el.loop=true;d.el.src=silence;const p=d.el.play();if(p)p.catch(()=>{});}}
 // One render at a time: asking for a new one calls off the last.
 const renderNext=opts=>{if(job)job.abort();job=new AbortController();const signal=job.signal;return renderPass({...opts,signal}).then(p=>{if(signal.aborted)throw Error('cancelled');return p;});};

 async function start(m,minutes){
  if(state==='loading')return;
  mix=m;history={};carry={};step=0;startedAt=0;queued=null;end=minutes?minutes*60:0;fade=A.timerFade(minutes||0);nxt=null;handing=false;
  set('loading');unlock();
  try{
   const pass=await renderNext({mix,chunks:PASSES[0],startAt:0,end,fade,quick:.8,history,carry,seed:seed++,progress:on.progress});
   pass.startAt=0;history=pass.after;cur=decks[0];other(cur).el.pause();load(cur,pass);
   await go(cur);set('playing');beat();
   if(queued){const q=queued;queued=null;change(...q);}else prepare();
  }catch(e){if(e.message==='cancelled')return;const blocked=e.name==='NotAllowedError';if(blocked&&cur&&cur.url){set('paused');on.error('blocked');return;}stop();on.error(e.message==='empty'?'empty':e.message==='decode'?'decode':'load');}
 }

 // Render what comes after `cur`, once the other element has finished its tail.
 async function prepare(){
  if(!cur||cur.pass.last||nxt)return;
  const target=other(cur),startAt=cur.pass.startAt+cur.pass.seconds-CROSS;const length=++step<2?PASSES[step]:PASSES[2+Math.floor(Math.random()*(PASSES.length-2))];
  try{
   const pass=await renderNext({mix,chunks:length,startAt,end,fade,history,carry,seed:seed++,calm:true});
   pass.startAt=startAt;await quiet(target);if(!cur||other(cur)!==target||nxt)return;
   load(target,pass);nxt=target;fetchRest();tick();
  }catch(e){if(e.message!=='cancelled'&&root.console)console.warn('Night Sounds: next pass not rendered, the last one will be reused.',e);}
 }
 // Part-way through its last 8 seconds, fading under `cur`. After a pause it has to go on together with `cur`.
 const fading=d=>d!==cur&&d!==nxt&&d.pass&&!d.el.ended&&!d.el.error&&d.el.currentTime>d.pass.seconds-CROSS&&d.el.currentTime<d.pass.seconds-.2;
 function wakeTail(){const o=other(cur);if(o.el.paused&&fading(o))o.el.play().catch(()=>{});}
 // Resolves once the other element is free: its tail has played out, not just been paused.
 function quiet(d){return new Promise(ok=>{let stuck=0;const look=()=>{const held=d.el.paused&&fading(d)&&(state==='paused'||stuck++<10);if(!cur||d===cur||!held&&(d.el.paused||d.el.ended||d.el.error))ok();else setTimeout(look,200);};look();});}
 // After the sound is going, bring in the rest of the files so the night needs no network.
 let filling=0;
 async function fetchRest(){
  const turn=++filling,names=[];
  for(const id of active(mix)){const m=manifest.sounds[id];for(const k of Object.values(m.clips||{}))for(const c of k)names.push(c.file);names.push(...m.files);}
  for(const n of names){if(turn!==filling||state==='idle')return;if(!memory.has(n))await file(n).catch(()=>new Promise(r=>setTimeout(r,2000)));}
 }
 function forget(){const keep=new Set();if(mix)for(const id of active(mix)){const s=manifest.sounds[id];s.files.forEach(f=>keep.add(f));Object.values(s.clips||{}).flat().forEach(c=>keep.add(c.file));}for(const n of memory.keys())if(!keep.has(n))memory.delete(n);}

 function handoff(){
  if(handing||!nxt||!cur)return;
  handing=true;const from=cur,to=nxt,late=()=>{const l=from.el.currentTime-(from.pass.seconds-CROSS);return l>.4&&l<CROSS?l:0;};
  go(to,late()).then(()=>{
   if(cur!==from||nxt!==to){handing=false;return;}
   const l=late();if(l&&l-to.el.currentTime>.6)try{to.el.currentTime=l;}catch{}      // it took a few tries: join where it should be by now
   from.el.loop=false;history=to.pass.after||history;cur=to;nxt=null;handing=false;
   on.state(state);if(!to.pass.last)prepare();
  },()=>{handing=false;if(nxt===to&&to.el.error){nxt=null;drop(to);}});   // refused for good: `from` keeps going meanwhile
 }
 function tick(){
  if(state!=='playing'||!cur||!cur.pass)return;
  const o=other(cur);if(!cur.el.error&&cur.el.currentTime>0)cur.at=cur.el.currentTime;
  if(o!==nxt&&o.pass&&!o.leaving&&!handing&&!o.el.paused&&o.el.currentTime<o.pass.seconds-CROSS-1.5)o.el.pause();
  if(end&&listened()>end+1.5){stop();on.done();return;}
  if(cur.pass.last)return;
  const left=cur.pass.seconds-cur.el.currentTime;
  if(!nxt&&left<CROSS+3){             // nothing new in time: same pass again, through the same crossfade
   const target=other(cur);if(target.el.paused||target.el.ended||target.el.error){load(target,{...cur.pass,url:cur.url,startAt:cur.pass.startAt+cur.pass.seconds-CROSS,after:history});nxt=target;step=0;}
  }
  clearTimeout(armed);
  if(left<=CROSS+.03)handoff();else if(left<CROSS+4)armed=setTimeout(tick,Math.max(20,(left-CROSS)*1000-40));
 }
 function beat(){clearInterval(ticker);ticker=setInterval(tick,500);}
 for(const d of decks){
  d.el.addEventListener('timeupdate',()=>{if(d===cur)tick();});
  d.el.addEventListener('ended',()=>{if(d===cur&&d.pass&&d.pass.last){stop();on.done();}});
  d.el.addEventListener('pause',()=>{if(d===cur&&state==='playing'&&!d.el.ended&&!handing){set('paused');for(const q of decks)if(q!==d)q.el.pause();}});
  d.el.addEventListener('play',()=>{if(d===cur&&state==='paused'){wakeTail();set('playing');}});
  d.el.addEventListener('error',()=>broken(d));
 }

 /* A new mix, volume or timer while playing: one short pass comes in over the old
    sound right away, then the normal rhythm carries on. */
 let changing=0;
 async function change(m,minutes,timerChanged){
  mix=m;if(state==='idle')return;
  if(state==='loading'){queued=[m,minutes,timerChanged||!!(queued&&queued[2])];return;}
  const turn=++changing,startAt=listened();if(timerChanged){end=minutes?startAt+minutes*60:0;fade=A.timerFade(minutes||0);}
  const wasPaused=state==='paused';on.state('updating');
  try{
   const swap=canFade?1.2:.25;
   const past={};for(const id in history)past[id]={...history[id],tail:null};      // still avoid what was just heard
   const pass=await renderNext({mix,chunks:PASSES[0],startAt,end,fade,quick:swap,history:past,carry,seed:seed++});
   if(turn!==changing||!cur)return;
   const from=cur,to=other(cur);nxt=null;handing=true;to.el.pause();pass.startAt=listened();load(to,pass);
   if(!wasPaused)await go(to);
   if(turn!==changing){handing=false;return;}
   cur=to;history=pass.after;step=0;handing=false;
   if(!wasPaused)letGo(from,swap);else from.el.pause();
   set(wasPaused?'paused':'playing');forget();prepare();
  }catch(e){handing=false;if(e.message==='cancelled')return;on.state(state);on.error(e.message==='empty'?'empty':'load');}
 }
 function letGo(d,seconds){
  const pass=d.pass,t0=performance.now();d.leaving=true;
  const fade=()=>{
   if(d.pass!==pass||d===cur){d.leaving=false;return;}            // already reused for the next change: hands off
   const x=(performance.now()-t0)/1000/(canFade?seconds:.18);
   if(x>=1){d.leaving=false;d.el.pause();try{d.el.volume=1;}catch{}return;}
   if(canFade)d.el.volume=Math.cos(x*Math.PI/2);
   setTimeout(fade,30);
  };
  fade();
 }

 function pause(){if(state!=='playing')return;set('paused');for(const d of decks)d.el.pause();}
 async function resume(){
  if(state!=='paused'||!cur)return;
  try{wakeTail();await go(cur,cur.el.currentTime<cur.at-1?cur.at:0);set('playing');if(!nxt)prepare();}
  catch(e){if(e.message!=='cancelled')on.error('blocked');}
 }
 function stop(){
  changing++;if(job)job.abort();job=null;clearInterval(ticker);clearTimeout(armed);
  startedAt=0;cur=null;nxt=null;handing=false;end=0;
  for(const d of decks){d.el.pause();d.el.loop=false;d.el.removeAttribute('src');d.el.load();drop(d);}
  set('idle');
 }
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
 return{start,change,pause,resume,stop,on,get state(){return state;},
  remaining(){return end&&cur?Math.max(0,end-listened()):0;},listened,
  _debug(){return{cur,nxt,decks,step,history,carry,end,fade,memory,canFade,CROSS};}};
}
root.NightPlayer={create,render,loadManifest,file,CROSS,PASSES,GAPS,stored};
})(window);
