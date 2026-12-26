const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rng,findLag,pickStart,remember,headsOf,planClips,mixGains,timerGain,timerFade,createPassMixer,soft,toInt16,wavHeader}=require('../audio-core.js');

// Deterministic noise so failures are reproducible.
function noise(n,seed=1){let s=seed>>>0;const out=new Float32Array(n);for(let i=0;i<n;i++){s=(s*1664525+1013904223)>>>0;out[i]=(s/4294967296-.5)*.4;}return out;}
const layout={chunkFrames:20000,padFrames:4000,joinFade:512,rate:1000},C=layout.chunkFrames,P=layout.padFrames;
const EDGE=256;        // a pass always starts from silence: at least one 256-frame step of fade

/* Cut a bed into padded chunks the way tools/build_sounds.py does, optionally
   simulating a decoder that keeps `offset` frames of priming at the start. */
function chunksOf(bed,count,{offset=0,jitter=0,extraOffsetFor={}}={}){
  return Array.from({length:count},(_,k)=>{
    const off=offset+(extraOffsetFor[k]||0),len=C+2*P+off+700;
    return bed.map(src=>{const d=new Float32Array(len),n=noise(len,k+7);
      for(let i=0;i<len;i++){const j=k*C+i-off;d[i]=i<off||j>=src.length?n[i]:src[j]+(jitter?n[i]*jitter:0);}
      return d;});
  });
}
function render(plan,sounds,clips=[]){
  const m=createPassMixer(layout,plan),parts=[];
  for(let j=0;j<plan.chunks;j++){m.begin(j);for(const s of sounds)m.bed(s.id,s.chunks[(s.start||0)+j],s.gain);for(const c of clips)m.clip(c.data,c.at,c.l,c.r);parts.push(m.finish());}
  const all=new Int16Array(parts.reduce((a,p)=>a+p.length,0));let at=0;for(const p of parts){all.set(p,at);at+=p.length;}
  return {pcm:all,stats:m.stats};
}
const at=(pcm,i,c=0)=>pcm[i*2+c]/32767;
const bed=(n,s)=>[noise(n*C+2*P,s),noise(n*C+2*P,s+1)];

test('findLag recovers a known shift and reports low confidence on silence',()=>{
  const a=noise(20000),b=new Float32Array(20000);b.set(a.subarray(0,19000),337);
  const r=findLag([a],5000,[b],5000,2048,2304);assert.equal(r.lag,337);assert.ok(r.corr>.999);
  assert.equal(findLag([new Float32Array(9000)],3000,[new Float32Array(9000)],3000).corr,0);
});

test('chunks go back together sample for sample',()=>{
  const b=bed(4,3),{pcm,stats}=render({chunks:4},[{id:'a',gain:1,chunks:chunksOf(b,4)}]);
  assert.equal(pcm.length,4*C*2);assert.deepEqual(stats.lags,[0,0,0]);assert.equal(stats.lowCorrelation,0);
  let worst=0;for(let i=EDGE;i<4*C;i++)for(let c=0;c<2;c++)worst=Math.max(worst,Math.abs(at(pcm,i,c)-b[c][P+i]));
  assert.ok(worst<1e-4,'max error '+worst);
});

test('a chunk that decodes with a different offset is realigned by correlation',()=>{
  const b=bed(4,8),{pcm,stats}=render({chunks:4},[{id:'a',gain:1,chunks:chunksOf(b,4,{extraOffsetFor:{2:300}})}]);
  assert.deepEqual(stats.lags,[0,300,-300]);
  let worst=0;for(let i=EDGE;i<4*C;i++)worst=Math.max(worst,Math.abs(at(pcm,i)-b[0][P+i]));
  assert.ok(worst<1e-4,'max error '+worst);
});

test('codec-like differences at chunk joins are crossfaded, not stepped',()=>{
  const b=bed(4,10),{pcm}=render({chunks:4},[{id:'a',gain:1,chunks:chunksOf(b,4,{jitter:.02})}]);
  let worst=0;for(let i=EDGE;i<4*C;i++)worst=Math.max(worst,Math.abs(at(pcm,i)-b[0][P+i]));
  assert.ok(worst<.02,'max error '+worst);
});

test('two sounds mix with their own gains; mono feeds both ears; a short decode is refused',()=>{
  const a=bed(3,12),b=bed(3,14),{pcm}=render({chunks:3},[{id:'a',gain:.5,chunks:chunksOf(a,3)},{id:'b',gain:.25,chunks:chunksOf(b,3)}]);
  let worst=0;for(let i=EDGE;i<3*C;i++)worst=Math.max(worst,Math.abs(at(pcm,i)-(a[0][P+i]*.5+b[0][P+i]*.25)));
  assert.ok(worst<1e-4,'max error '+worst);
  const mono=render({chunks:2},[{id:'m',gain:1,chunks:chunksOf([a[0]],2)}]).pcm;assert.equal(mono[1000],mono[1001]);
  const m=createPassMixer(layout,{chunks:1});m.begin(0);assert.throws(()=>m.bed('x',[new Float32Array(1000)],1),/decode/);
});

test('one pass fades out while the next fades in, and together they stay level',()=>{
  const X=8*layout.rate,flat=[new Float32Array(3*C+2*P).fill(.5),new Float32Array(3*C+2*P).fill(.5)];
  const pcm=render({chunks:3,fadeIn:X,fadeOut:X},[{id:'a',gain:1,chunks:chunksOf(flat,3)}]).pcm,n=3*C;
  assert.ok(Math.abs(at(pcm,0))<.001&&Math.abs(at(pcm,n-1))<.001,'starts and ends at silence');
  assert.ok(Math.abs(at(pcm,n>>1)-.5)<.001);
  let low=9,high=0;for(let i=0;i<X;i+=50){const p=(at(pcm,n-X+i)/.5)**2+(at(pcm,i)/.5)**2;low=Math.min(low,p);high=Math.max(high,p);}
  assert.ok(low>.985&&high<1.015,`power in the overlap ${low.toFixed(3)} to ${high.toFixed(3)}`);
});

test('a clip that crosses a chunk boundary arrives whole and on time',()=>{
  const quiet=chunksOf([new Float32Array(3*C+2*P).map((_,i)=>1e-4*Math.sin(i*.7)),new Float32Array(3*C+2*P).map((_,i)=>1e-4*Math.sin(i*.7))],3);
  const clip=[noise(9000,20),noise(9000,21)],{pcm}=render({chunks:3},[{id:'q',gain:1,chunks:quiet}],[{data:clip,at:C-4000,l:.8,r:.6}]);
  let worst=0;for(let i=0;i<9000;i++){worst=Math.max(worst,Math.abs(at(pcm,C-4000+i)-clip[0][i]*.8),Math.abs(at(pcm,C-4000+i,1)-clip[1][i]*.6));}
  assert.ok(worst<4e-4,'max error '+worst);assert.ok(Math.abs(at(pcm,C-4100))<2e-4);
});

test('the sleep timer holds level, then falls evenly to silence',()=>{
  assert.equal(timerFade(15),180);assert.equal(timerFade(25),300);assert.equal(timerFade(480),300);
  assert.equal(timerGain(0,900,180),1);assert.equal(timerGain(720,900,180),1);assert.equal(timerGain(900,900,180),0);assert.equal(timerGain(5000,0,0),1);
  let last=1;for(let t=720;t<=900;t+=5){const g=timerGain(t,900,180);assert.ok(g<=last);last=g;}
  const flat=[new Float32Array(2*C+2*P).fill(.5),new Float32Array(2*C+2*P).fill(.5)];      // 40 s pass, timer ends at 35 s
  const pcm=render({chunks:2,frames:35000,gain:t=>timerGain(t,35,20)},[{id:'a',gain:1,chunks:chunksOf(flat,2)}]).pcm;
  assert.equal(pcm.length,70000);assert.ok(Math.abs(at(pcm,14000)-.5)<.001);assert.ok(Math.abs(at(pcm,25000)-.25)<.01);assert.ok(Math.abs(at(pcm,34999))<.001);
});

test('a loud mix is scaled to stay clear of the limiter',()=>{
  const one=mixGains([{vol:.7,peak:.7}],.55);assert.equal(one.scale,1);assert.ok(Math.abs(one.gains[0]-.385)<1e-9);
  const all=mixGains(Array.from({length:6},()=>({vol:1,peak:.75,clipPeak:.4})),1);
  assert.ok(all.scale<1);assert.ok(all.gains.reduce((s,g)=>s+g*(.75+.2),0)<=.8901);
});

test('events keep their distance, never repeat right away and carry on across passes',()=>{
  const kinds={roll:{clips:Array.from({length:10},()=>({s:20})),gap:[50,120]}},carry={},rand=rng(4);let t=0;const all=[];
  for(let p=0;p<60;p++){for(const c of planClips({kinds,from:4,to:200,carry,rand})){assert.ok(c.at>=4&&c.at+20<=200);all.push({...c,t:t+c.at});}t+=196;}
  assert.ok(all.length>80,'only '+all.length);
  for(let i=1;i<all.length;i++){const gap=all[i].t-all[i-1].t-20;assert.ok(gap>=20,'events too close: '+gap);assert.ok(gap<260,'long silence: '+gap);}
  for(let i=6;i<all.length;i++)assert.ok(!all.slice(i-5,i).some(c=>c.index===all[i].index),'the same clip came back within five events');
  assert.deepEqual(planClips({kinds:{},from:0,to:100}),[]);
});

test('a pass starts where the sound matches, never in what is still playing, and only on files it has',()=>{
  const heads=Array.from({length:20},(_,k)=>[k<10?-20:-28,0]);
  for(let seed=0;seed<40;seed++){
    const s=pickStart({chunks:20,length:7,heads,tail:[-28,0],rand:rng(seed)});assert.ok(s>=10,'quiet tail, loud start '+s);
    let past=null;for(let i=0,start=3;i<6;i++){past=remember(past,{start,n:7,overlap:.27,edges:Array.from({length:21},()=>[0,0,0,0])});const next=pickStart({chunks:20,length:7,...past,rand:rng(seed+i)});assert.ok(next!==start+6&&next!==start,`from ${start} to ${next}`);start=next;}
  }
  assert.equal(pickStart({chunks:20,length:3,have:k=>k>=4&&k<7}),4);assert.equal(pickStart({chunks:20,length:3,have:k=>k===5}),null);
  assert.equal(pickStart({chunks:5,length:9}),0);
});

test('headers and samples are what a browser expects',()=>{
  const v=new DataView(wavHeader(1000,2,32000));
  assert.equal(v.getUint32(24,true),32000);assert.equal(v.getUint16(22,true),2);assert.equal(v.getUint32(40,true),4000);assert.equal(v.getUint32(4,true),4036);
  assert.equal(soft(.5),.5);assert.ok(soft(3)<=1&&soft(3)>.99);assert.ok(soft(-3)>=-1);
  assert.deepEqual([...toInt16([Float32Array.of(0,.5,2),Float32Array.of(0,-.5,-2)],0,3)].map(x=>Math.sign(x)),[0,0,1,-1,1,-1]);
});
