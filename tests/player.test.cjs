/* Runs player.js through whole nights in seconds: a pretend clock, two pretend
   <audio> elements that behave like a phone's (including the bad days), and the
   real hand-over logic. What is checked is what would be heard: at every moment,
   how much of the sound is coming out of the two elements together. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
const manifest=JSON.parse(read('audio/v4/manifest.json')),CROSS=8;

function world({refuse=()=>false,renderFails=()=>false,renderTakes=2,playTakes=.06,timerStep=0}={}){
  let now=0,ids=0;const timers=new Map(),urls=new Map(),heard=[],log=[];
  class Audio extends EventTarget{
    constructor(name){super();Object.assign(this,{name,loop:false,paused:true,ended:false,error:null,wraps:0,_t:0,_src:'',_vol:1,_tick:0,_starting:null});}
    get src(){return this._src;}set src(v){this._src=v;this._reset();}
    get volume(){return this._vol;}set volume(v){this._vol=v;}
    get pass(){return urls.get(this._src)||null;}
    get duration(){return this.pass?this.pass.seconds:NaN;}
    get currentTime(){return this._t;}set currentTime(v){this._t=Math.max(0,Math.min(v,this.duration||0));}
    removeAttribute(){this._src='';this._reset();}
    _giveUp(){const s=this._starting;this._starting=null;if(s)s.no(Object.assign(new Error('interrupted'),{name:'AbortError'}));}
    _reset(){this._giveUp();this._t=0;this.ended=false;this.error=null;this.wraps=0;this._bad=this.pass&&refuse(now,this);if(this._bad)later(.05,()=>{if(this._bad){this.error={code:4};this.dispatchEvent(new Event('error'));}});}
    load(){this._reset();}
    play(){
      if(!this.pass||this._bad)return Promise.reject(Object.assign(new Error('refused'),{name:'NotSupportedError'}));
      const wasPlaying=!this.paused&&!this._starting;this.paused=false;this.ended=false;this.dispatchEvent(new Event('play'));if(wasPlaying)return Promise.resolve();
      return new Promise((ok,no)=>{const s=this._starting={ok,no};later(playTakes,()=>{if(this._starting===s){this._starting=null;ok();}});});    // sound starts a moment later
    }
    pause(){if(!this.paused){this.paused=true;this._giveUp();this.dispatchEvent(new Event('pause'));}}
    run(dt){
      if(this.paused||this._starting||this.error||!this.pass)return;
      this._t+=dt;
      if(this._t>=this.duration){if(this.loop){this._t-=this.duration;this.wraps++;}else{this._t=this.duration;this.ended=true;this.paused=true;this.dispatchEvent(new Event('pause'));this.dispatchEvent(new Event('ended'));}}
      if((this._tick+=dt)>=(timerStep||.25)){this._tick=0;this.dispatchEvent(new Event('timeupdate'));}
    }
    // loudness (as power) coming out now, from the fades that are baked into the samples
    power(){
      const p=this.pass;if(this.paused||this._starting||this.error||!p||p.silent)return 0;
      const i=p.fadeIn&&this._t<p.fadeIn?Math.sin(this._t/p.fadeIn*Math.PI/2):1,left=p.seconds-this._t,o=!p.last&&left<CROSS?Math.sin(left/CROSS*Math.PI/2):1;
      return (i*o*p.gain(this._t)*this._vol)**2;
    }
  }
  const at=s=>timerStep?Math.ceil((now+s)/timerStep)*timerStep:now+s;              // a hidden page gets its timers in coarse steps
  function later(s,f,every=0){const id=++ids;timers.set(id,{when:every?at(every):at(s),f,every});return id;}
  const els=[new Audio('A'),new Audio('B')];
  const sandbox={console:{warn:(...a)=>log.push(a.join(' '))},AbortController,Event,EventTarget,Response,Math,Date,Promise,
    Blob:class{constructor(parts){this.parts=parts;}},performance:{now:()=>now*1000},navigator:{onLine:true},
    document:{hidden:false,addEventListener(){},createElement:()=>new Audio('probe')},
    URL:{createObjectURL(b){const u='blob:'+(++ids);urls.set(u,b.pass||{seconds:.5,silent:true,gain:()=>1});return u;},revokeObjectURL(u){urls.delete(u);}},
    fetch:async u=>u.endsWith('manifest.json')?{ok:true,json:async()=>manifest,clone(){return this;}}:{ok:true,arrayBuffer:async()=>new ArrayBuffer(8)},
    setTimeout:(f,ms=0)=>later(ms/1000,f),clearTimeout:id=>timers.delete(id),setInterval:(f,ms)=>later(0,f,ms/1000),clearInterval:id=>timers.delete(id)};
  sandbox.window=sandbox;sandbox.globalThis=sandbox;vm.createContext(sandbox);
  vm.runInContext(read('audio-core.js'),sandbox);vm.runInContext(read('player.js'),sandbox);
  const A=sandbox.NightAudio,passes=[];
  const renderPass=o=>new Promise((ok,no)=>later(renderTakes,()=>{
    if(renderFails(now))return no(new Error('decode'));
    let seconds=o.chunks*30,last=false;if(o.end){const left=o.end-o.startAt;if(left<=seconds+20&&left<=270){seconds=left;last=true;}}
    const pass={seconds,last,fadeIn:o.quick||CROSS,gain:t=>o.end?A.timerGain(o.startAt+t,o.end,o.fade):1,master:o.mix.master};
    passes.push(pass);ok({blob:{pass},seconds,last,after:{}});}));
  const player=sandbox.NightPlayer.create(els,{renderPass});
  const settle=async()=>{for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));};
  async function run(seconds,{step=.1}={}){
    for(let n=Math.round(seconds/step);n>0;n--){
      now+=step;for(const e of els)e.run(step);
      let ran=false;for(const [id,t] of [...timers])if(t.when<=now+1e-9&&timers.has(id)){if(t.every)t.when=at(t.every);else timers.delete(id);t.f();ran=true;}
      if(ran||n%5===0)await settle();
      heard.push([now,els[0].power()+els[1].power()]);
    }
  }
  return{player,els,run,settle,heard,log,passes,sandbox,time:()=>now,ready:()=>sandbox.NightPlayer.loadManifest()};
}
const MIX={sounds:{tentrain:{on:true,vol:.7,extra:1}},master:.55};
const range=(heard,from,to=Infinity)=>{const v=heard.filter(h=>h[0]>=from&&h[0]<=to).map(h=>h[1]);return[Math.min(...v),Math.max(...v)];};
async function night(opts,hours=3){const w=world(opts);await w.ready();w.player.start(MIX,0);await w.run(hours*3600);return w;}

test('three hours: the sound never dips, and no element ever wraps round',async()=>{
  const w=await night({}),[low,high]=range(w.heard,4);
  assert.ok(low>.93&&high<1.07,`power between ${low.toFixed(2)} and ${high.toFixed(2)}`);
  assert.ok(w.passes.length>45);assert.equal(w.player.state,'playing');assert.ok(w.els.every(e=>e.wraps===0));
});

test('a locked phone that runs timers once a second still joins cleanly',async()=>{
  const [low,high]=range((await night({timerStep:1})).heard,5);assert.ok(low>.75&&high<1.3,`power between ${low.toFixed(2)} and ${high.toFixed(2)}`);
});

test('a browser that refuses a file now and then is asked again',async()=>{
  let n=0;const w=await night({refuse:(t,e)=>e.pass&&!e.pass.silent&&(++n%3!==0)}),[low]=range(w.heard,6);
  assert.ok(n>150&&low>.8,`refused ${n} loads, power fell to ${low.toFixed(2)}`);assert.equal(w.player.state,'playing');
});

test('when new passes stop coming, the last one is carried on through its own crossfade',async()=>{
  const w=await night({renderFails:t=>t>600&&t<4200}),[low,high]=range(w.heard,4);
  assert.ok(low>.93&&high<1.07,`power between ${low.toFixed(2)} and ${high.toFixed(2)}`);
  assert.ok(w.log.length>0&&w.passes.length>25,'and it recovers afterwards');
});

test('the sleep timer ends the night on time, in silence',async()=>{
  const w=world();await w.ready();let done=0;w.player.on.done=()=>done++;
  w.player.start(MIX,15);await w.run(800);assert.equal(w.player.state,'playing');
  const [low]=range(w.heard,4,700);assert.ok(low>.93);
  await w.run(120);assert.equal(done,1);assert.equal(w.player.state,'idle');assert.ok(w.els.every(e=>e.paused));
  const end=w.heard.filter(h=>h[1]>1e-7).pop()[0];assert.ok(Math.abs(end-900)<12,`last sound at ${end.toFixed(0)} s`);
});

test('pause, resume and phone calls pick up where they left off, even in the middle of a join',async()=>{
  const w=world();await w.ready();w.player.start(MIX,0);await w.run(28);              // the first join is under way (22 to 30 s)
  assert.equal(w.els.filter(e=>!e.paused).length,2);
  w.player.pause();await w.run(20);assert.ok(range(w.heard,w.time()-19)[1]===0);assert.equal(w.player.state,'paused');
  w.player.resume();await w.run(300);assert.ok(range(w.heard,w.time()-298)[0]>.93);
  w.els.find(e=>!e.paused).pause();await w.settle();assert.equal(w.player.state,'paused','the system paused it (a call)');
  await w.run(30);w.player.resume();await w.run(600);assert.ok(range(w.heard,w.time()-598)[0]>.9);assert.equal(w.player.state,'playing');
});

test('a change of mix or volume comes in without a gap, and the timer keeps counting',async()=>{
  const w=world();await w.ready();w.player.start(MIX,30);await w.run(400);const left=w.player.remaining();
  w.player.change({...MIX,master:.8},30,false);await w.run(10);
  assert.ok(range(w.heard,w.time()-10)[0]>.6);assert.equal(w.passes.at(-2).master,.8);assert.ok(Math.abs(left-10-w.player.remaining())<1.5);
  for(let i=0;i<5;i++){w.player.change({...MIX,master:.5+i/10},30,false);await w.run(.4);}       // a dragged slider
  await w.run(200);assert.ok(range(w.heard,w.time()-195)[0]>.93);assert.equal(w.passes.at(-1).master,.9);
  w.player.stop();await w.settle();assert.equal(w.player.state,'idle');await w.run(30);assert.equal(range(w.heard,w.time()-29)[1],0);
  // two changes in quick succession: the second one lands on the element that is still fading out from the first
  const q=world({renderTakes:.3});await q.ready();q.player.start(MIX,0);await q.run(60);
  for(let i=0;i<4;i++){q.player.change({...MIX,master:.4+i/10},0,false);await q.run(.7,{step:.02});}
  await q.run(3);const [low,high]=range(q.heard,q.time()-1);assert.ok(low>.99&&high<1.01,`stuck at ${low.toFixed(2)}`);await q.run(120);assert.ok(range(q.heard,q.time()-119)[0]>.93);
});
