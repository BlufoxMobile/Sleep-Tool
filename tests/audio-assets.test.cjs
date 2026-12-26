/* Checks what ships in audio/v4, and how the app would play it through a night.
   The test that decodes real chunk files needs ffmpeg (skipped if absent). */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const A=require('../audio-core.js');

const root=path.join(__dirname,'..'),dir=path.join(root,'audio','v4'),text=f=>fs.readFileSync(path.join(root,f),'utf8');
const manifest=JSON.parse(text('audio/v4/manifest.json')),report=JSON.parse(text('audio/v4/processing-report.json'));
const IDS=['tentrain','rain','thunder','breeze','beach','dock'],CROSS=8,rate=manifest.sampleRate,C=manifest.chunkFrames;

test('the app, the manifest and the files agree',()=>{
  const app=text('app.js'),player=text('player.js');
  assert.match(player,/DIR='audio\/v4\/'/);assert.match(player,/STORE='night-sounds-audio-v4'/);
  assert.deepEqual([...app.matchAll(/^ \{id:'(\w+)',name:/gm)].map(m=>m[1]),IDS);
  assert.deepEqual(Object.keys(manifest.sounds),IDS);
  assert.ok(manifest.padFrames>=1024+2304,'padding must cover encoder priming plus the lag search');
  const gaps=player.match(/const GAPS=\{[\s\S]*?\n\};/)[0],listed=new Set(['manifest.json','processing-report.json']);let bytes=0;
  for(const id of IDS){
    const s=manifest.sounds[id];assert.equal(s.edges.length,s.files.length+1);assert.ok(s.edges.every(e=>e.length===4&&e.every(Number.isFinite)));
    for(const f of s.files)listed.add(f);
    for(const [kind,clips] of Object.entries(s.clips||{})){assert.match(gaps,new RegExp(`\\b${kind}:\\[`),'no timing for '+kind);for(const c of clips){listed.add(c.file);assert.ok(c.s>.5&&c.s<60);}}
  }
  for(const f of listed)bytes+=fs.statSync(path.join(dir,f)).size;
  assert.deepEqual(fs.readdirSync(dir).filter(f=>!listed.has(f)),[],'files nobody plays');
  assert.deepEqual(fs.readdirSync(path.join(root,'audio')),['v4']);
  assert.ok(bytes<110e6,'audio is '+(bytes/1e6).toFixed(0)+' MB');
});

test('beds are long, events are many, and nothing is near the ceiling',()=>{
  for(const id of IDS){
    const s=manifest.sounds[id],r=report.sounds[id];
    assert.ok(s.files.length*C/rate>=480,`${id} is shorter than 8 minutes`);
    assert.ok(s.peak<.85&&s.lufs<-20&&s.lufs>-24.5,`${id} level`);assert.ok(r.codec_snr_db>=18,`${id} codec noise`);
    for(const [kind,clips] of Object.entries(s.clips||{})){assert.ok(clips.length>=9,`${id} ${kind}: only ${clips.length}`);assert.ok(clips.every(c=>c.peak<.8));}
  }
});

// The same choices player.js makes, without the audio.
function night(id,hours,seed){
  const s=manifest.sounds[id],rand=A.rng(seed),passes=[];let past,t=0;
  while(t<hours*3600){
    const n=passes.length<2?[1,3][passes.length]:5+Math.floor(rand()*4),start=A.pickStart({chunks:s.files.length,length:n,heads:A.headsOf(s.edges),...past,rand});
    passes.push({t,start,n,step:past?Math.abs(s.edges[start][1]-past.tail[0]):0});past=A.remember(past,{start,n,overlap:CROSS*rate/C,edges:s.edges});t+=n*30-CROSS;
  }
  return passes;
}
test('eight hours never settle into a loop',()=>{
  for(const id of IDS)for(const seed of [1,2,3]){
    const p=night(id,8,seed),last={},gaps={},joins=new Set();let total=0;
    for(const [i,q] of p.entries()){
      if(i){const before=p[i-1];assert.notEqual(q.start,before.start+before.n-1,'fading into the audio that is still playing');joins.add(before.start+before.n+'>'+q.start);}
      for(let k=0;k<q.n;k++){const now=q.t+k*30,key=q.start+k;if(key in last){const g=Math.round((now-last[key])/30);gaps[g]=(gaps[g]||0)+1;total++;}last[key]=now;}
    }
    assert.ok(joins.size>=35,`${id}: only ${joins.size} different joins`);
    assert.ok(Math.max(...Object.values(gaps))/total<.25,`${id}: a stretch keeps coming back after the same time`);
    const steps=p.slice(1).map(q=>q.step).sort((a,b)=>a-b);assert.ok(steps[Math.floor(steps.length*.9)]<=2,`${id}: joins differ by ${steps[Math.floor(steps.length*.9)]} dB`);
  }
});

function hasFfmpeg(){try{execFileSync('ffmpeg',['-version'],{stdio:'ignore'});return true;}catch{return false;}}
function decode(file){
  const raw=execFileSync('ffmpeg',['-v','error','-i',path.join(dir,file),'-f','f32le','-ac','2','-ar',String(rate),'-'],{maxBuffer:64<<20});
  const all=new Float32Array(raw.buffer,raw.byteOffset,raw.length/4),n=all.length/2,l=new Float32Array(n),r=new Float32Array(n);
  for(let i=0;i<n;i++){l[i]=all[2*i];r[i]=all[2*i+1];}
  return [l,r];
}
test('real files line up to the sample, and a handoff is no bigger than what the recording does anyway',{skip:!hasFfmpeg()&&'ffmpeg not installed',timeout:300000},()=>{
  const X=CROSS*rate;
  for(const id of IDS){
    const s=manifest.sounds[id],rand=A.rng(5),pass=(start,n)=>{
      const m=A.createPassMixer({...manifest,rate},{chunks:n,fadeIn:X,fadeOut:X}),parts=[];
      for(let j=0;j<n;j++){m.begin(j);m.bed(id,decode(s.files[start+j]),1);parts.push(m.finish());}
      assert.deepEqual(m.stats.lags,new Array(n-1).fill(0),id);assert.equal(m.stats.lowCorrelation,0);
      const all=new Int16Array(n*C*2);parts.forEach((p,j)=>all.set(p,j*C*2));return all;};
    const first=A.pickStart({chunks:s.files.length,length:2,rand}),past=A.remember(undefined,{start:first,n:2,overlap:CROSS*rate/C,edges:s.edges});
    const a=pass(first,2),b=pass(A.pickStart({chunks:s.files.length,length:2,heads:A.headsOf(s.edges),...past,rand}),2);
    const join=2*C-X,mix=new Float64Array((2*C-X)*2+2*C*2);for(let i=0;i<a.length;i++)mix[i]+=a[i];for(let i=0;i<b.length;i++)mix[join*2+i]+=b[i];
    const lev=(from,sec)=>{let p=0;for(let i=from*2;i<(from+sec*rate)*2;i++)p+=mix[i]*mix[i];return 10*Math.log10(p/(sec*rate*2)/32767**2+1e-12);};
    const steps=[];for(let t=9;t+4<=2*(60-CROSS);t+=1)steps.push([t,Math.abs(lev((t+2)*rate,2)-lev(t*rate,2))]);
    const inJoin=steps.filter(q=>q[0]+4>join/rate&&q[0]<join/rate+CROSS).map(q=>q[1]),other=steps.filter(q=>q[0]+4<=join/rate||q[0]>=join/rate+CROSS).map(q=>q[1]);
    assert.ok(Math.max(...inJoin)<=Math.max(2.5,1.35*Math.max(...other)),`${id}: ${Math.max(...inJoin).toFixed(1)} dB in the join, ${Math.max(...other).toFixed(1)} dB elsewhere`);
  }
});

test('every recording used is credited, and every credit is used',()=>{
  const used=[...text('tools/build_sounds.py').match(/SOURCES = \{([\s\S]*?)\n\}/)[1].matchAll(/"(aporee_\d+_\d+)"/g)].map(m=>m[1]).sort();
  const credited=[...new Set([...text('CREDITS.md').matchAll(/archive\.org\/details\/(aporee_\d+_\d+)/g)].map(m=>m[1]))].sort();
  assert.deepEqual(credited,used);
});

test('the page, its version and its offline copy agree',()=>{
  const html=text('index.html'),sw=text('sw.js'),refs=[...html.matchAll(/(?:src|href)="([\w-]+\.(?:js|css))\?v=(\d+)"/g)];
  assert.ok(refs.length>=8);assert.equal(new Set(refs.map(r=>r[2])).size,1,'one version for every file');
  assert.match(sw,new RegExp(`night-sounds-page-v${refs[0][2]}'`));
  for(const [,f] of refs){assert.ok(fs.existsSync(path.join(root,f)),f);assert.ok(sw.includes(`'${f}'`),f+' is missing from sw.js');}
  for(const [,f] of sw.match(/PAGE=\[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g))assert.ok(fs.existsSync(path.join(root,f)),f);
  for(const [,id] of text('app.js').matchAll(/\$\('([\w-]+)'\)/g))assert.ok(html.includes(`id="${id}"`)||id.startsWith('sound-'),`#${id} is not on the page`);
});
