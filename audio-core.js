/* Pure audio operations shared by the player and the tests (no DOM, no audio output).
 *
 * How the night is put together:
 *   A sound is a BED (8 to 11 minutes of field recording in 30 second chunks)
 *   plus, for some sounds, CLIPS (one thunder roll, a stretch of footsteps, a gull).
 *   The player renders the mix as a series of PASSES of a few minutes each. Every
 *   pass starts each bed at a different chunk and drops clips in at fresh random
 *   times. It fades in at its start and out at its end, and the next pass starts
 *   while this one is fading, so no file ever has to jump from its end back to
 *   its beginning.
 */
(function(root) {
  'use strict';

  /* Small seeded generator (mulberry32) so a pass can be reproduced in tests. */
  function rng(seed) {
    let s=seed>>>0;
    return ()=>{s=(s+0x6D2B79F5)>>>0;let t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
  }

  /* Normalised cross-correlation of the mid channel. Finds `lag` such that
     next[nextStart+lag+t] ~= prev[prevStart+t] for t in [0, size). */
  function findLag(prev, prevStart, next, nextStart, size=2048, maxLag=2304) {
    const mid=(ch,i)=>ch.length>1?(ch[0][i]+ch[1][i])*.5:ch[0][i];
    const a=new Float64Array(size);let ea=0;
    for(let t=0;t<size;t++){a[t]=mid(prev,prevStart+t);ea+=a[t]*a[t];}
    const lo=Math.max(-maxLag,-nextStart),hi=Math.min(maxLag,next[0].length-size-nextStart);
    if(hi<lo||ea===0)return {lag:0,corr:0};
    const span=hi-lo+size,b=new Float64Array(span);
    for(let i=0;i<span;i++)b[i]=mid(next,nextStart+lo+i);
    let eb=0;for(let t=0;t<size;t++)eb+=b[t]*b[t];
    let best=-Infinity,bestLag=0;
    for(let k=0;k<=hi-lo;k++){
      if(k>0){const o=b[k-1],n=b[k+size-1];eb+=n*n-o*o;}
      let dot=0;for(let t=0;t<size;t++)dot+=a[t]*b[k+t];
      const c=dot/Math.sqrt(ea*Math.max(eb,1e-30));
      if(c>best){best=c;bestLag=lo+k;}
    }
    return {lag:bestLag,corr:best};
  }

  /* Where a bed starts for the next pass.
     heads[k] = [loudness, brightness] in dB of the seconds after the start of chunk k;
     tail = the same for the end of the old pass. The new pass fades in over that end,
     so the two should sound alike.
     heard[k] = when chunk k last started playing, now = when this pass starts, both
     counted in chunks; starts = the last few starting points. What was heard lately is
     held back, above all the chunk that is still fading out, and so is starting from the
     same place again: the same stretch in the same order is a loop by another name. */
  function pickStart({chunks, length, heads=null, tail=null, heard=[], now=0, starts=[], have=null, rand=Math.random}) {
    const n=Math.min(length,chunks);let best=null,low=Infinity;
    for(let s=0;s+n<=chunks;s++){
      let ok=true,sum=0,worst=0;
      for(let k=s;k<s+n&&ok;k++){
        if(have&&!have(k))ok=false;
        else if(Number.isFinite(heard[k])){const w=Math.max(0,1-(now+k-s-heard[k])/chunks);sum+=w*w;worst=Math.max(worst,w*w);}
      }
      if(!ok)continue;
      let cost=1.2*rand()+3*sum/n+2.5*worst;
      if(Number.isFinite(heard[s])&&now-heard[s]<1.5)cost+=100;
      starts.forEach((q,i)=>{const d=Math.abs(q-s),age=starts.length-i;if(d<2)cost+=(d?.8:2)*Math.max(0,1-(age-1)/6);});
      if(heads&&tail)cost+=2*Math.max(0,Math.abs(heads[s][0]-tail[0])-.7)+.8*Math.max(0,Math.abs(heads[s][1]-tail[1])-1);
      if(cost<low){low=cost;best=s;}
    }
    return best;
  }

  /* What pickStart needs to know next time, after a pass of n chunks from `start`.
     edges[k] = [loudness before, after, brightness before, after] boundary k. */
  function remember(past, {start, n, overlap, edges}) {
    const p=past||{heard:[],starts:[],now:0},e=edges[Math.min(start+n,edges.length-1)],heard=p.heard.slice();
    for(let k=0;k<n;k++)heard[start+k]=p.now+k;
    return {heard,starts:[...p.starts,start].slice(-6),now:p.now+n-overlap,tail:[e[0],e[2]]};
  }
  const headsOf=edges=>edges.map(e=>[e[1],e[3]]);

  /* Random moments for clips inside [from, to] seconds of a pass.
     kinds: {name:{clips:[{s}], gap:[min,max]}}; carry: {name:{wait,last}} is kept
     between passes so the rhythm of events does not restart with every pass. */
  function planClips({kinds, from, to, carry={}, rand=Math.random}) {
    const out=[];
    for(const name of Object.keys(kinds)){
      const {clips,gap}=kinds[name],[lo,hi]=gap,c=carry[name]||(carry[name]={wait:lo*.3+rand()*(hi*.6-lo*.3),last:-1,recent:[]});
      if(!clips.length)continue;
      let t=from+c.wait;
      for(;;){
        // never the same clip twice while others are waiting
        const pool=clips.map((_,i)=>i).filter(i=>!c.recent.includes(i)),i=pool[Math.floor(rand()*pool.length)],len=clips[i].s;
        if(t+len>to){c.wait=Math.max(0,Math.min(t-to,hi))+rand()*lo*.5;break;}
        out.push({kind:name,index:i,at:t,gain:Math.pow(10,-3*rand()/20),side:(rand()*2-1)*3,flip:rand()<.5});
        c.last=i;c.recent.push(i);if(c.recent.length>Math.floor(clips.length*.6))c.recent.shift();
        t+=len+lo+rand()*(hi-lo);
      }
    }
    return out.sort((a,b)=>a.at-b.at);
  }

  /* Per-sound gains. The files' peaks are known, so one conservative scale keeps
     a loud mix out of the limiter without a second pass over the audio. */
  function mixGains(sounds, master, ceiling=.89) {
    const gains=sounds.map(s=>Math.max(0,Math.min(1,s.vol))*Math.max(0,Math.min(1,master)));
    const bound=sounds.reduce((sum,s,i)=>sum+gains[i]*((s.peak||1)+.5*(s.clipPeak||0)),0);
    const scale=bound>ceiling?ceiling/bound:1;
    return {gains:gains.map(g=>g*scale),scale,bound};
  }

  /* The sleep timer: full level until `fade` seconds before `end`, then a long
     even-sounding fall to silence. t, end and fade are seconds of listening. */
  function timerGain(t, end, fade) {
    if(!(end>0)||t<=end-fade)return 1;
    if(t>=end)return 0;
    const c=Math.cos((t-(end-fade))/fade*Math.PI/2);return c*c;
  }
  const timerFade=minutes=>Math.min(300,minutes*12);              // 15 min: 3 min, 25 min and up: 5 min

  /* Assembles one pass, chunk by chunk.
     layout {chunkFrames, padFrames, joinFade, rate}; plan {chunks, fadeIn, fadeOut, frames, gain(t)}
     Use: begin(j); bed(id, channels, gain) per sound; clip(channels, at, left, right); finish() -> Int16Array.
     Chunk files carry a little of their neighbours on both sides, so encoder
     priming never lands in what we keep. The alignment of each chunk is checked
     against the one before it, and the two encodings of the shared audio are crossfaded. */
  function createPassMixer(layout, plan) {
    const C=layout.chunkFrames,P=layout.padFrames,F=layout.joinFade||2048,rate=layout.rate||32000;
    const total=plan.frames||plan.chunks*C,fadeIn=Math.max(1,plan.fadeIn|0),fadeOut=plan.fadeOut|0;
    const WIN=2048,MAX_LAG=2304,BACK=WIN/2,AFTER=Math.max(F,WIN-BACK);
    const acc=[new Float32Array(C),new Float32Array(C)],beds=new Map(),stats={lags:[],lowCorrelation:0};
    let j=-1;
    return {
      stats,
      begin(index){j=index;acc[0].fill(0);acc[1].fill(0);},
      bed(id,channels,gain){
        const ch=channels.length>1?channels:[channels[0],channels[0]];
        let st=beds.get(id);
        if(!st){st={read:P,tail:null};beds.set(id,st);}
        if(st.tail){
          const r=findLag(st.tail,0,ch,st.read-BACK,WIN,MAX_LAG);
          if(r.corr>=.5)st.read+=r.lag;else stats.lowCorrelation++;
          stats.lags.push(r.corr>=.5?r.lag:0);
        }
        const read=st.read;
        if(read<BACK||read+C+AFTER>ch[0].length)throw new Error('This sound did not decode as expected.');
        for(let c=0;c<2;c++){
          const src=ch[c],dst=acc[c];let i=0;
          if(st.tail){const prev=st.tail[c];for(;i<F;i++){const w=(i+.5)/F;dst[i]+=gain*(prev[BACK+i]*(1-w)+src[read+i]*w);}}
          for(;i<C;i++)dst[i]+=gain*src[read+i];
        }
        st.tail=ch.map(c=>c.slice(read+C-BACK,read+C+AFTER));
      },
      clip(channels,at,left,right){
        const l=channels[0],r=channels[1]||channels[0],start=Math.round(at)-j*C;
        const a=Math.max(0,start),b=Math.min(C,start+l.length);
        for(let i=a;i<b;i++){acc[0][i]+=left*l[i-start];acc[1][i]+=right*r[i-start];}
      },
      finish(){
        const from=j*C,n=Math.max(0,Math.min(C,total-from));
        if(from<fadeIn||from+n>total-fadeOut||plan.gain){
          const step=256;                                          // gain curve every 8 ms, straight lines between
          const g=f=>{let v=1;if(f<fadeIn)v*=Math.sin(f/fadeIn*Math.PI/2);if(fadeOut&&f>total-fadeOut)v*=Math.cos((f-(total-fadeOut))/fadeOut*Math.PI/2);if(plan.gain)v*=plan.gain(f/rate);return v;};
          let g0=g(from);
          for(let i=0;i<n;i+=step){
            const m=Math.min(step,n-i),g1=g(Math.min(from+i+m,total));
            if(g0!==1||g1!==1)for(let k=0;k<m;k++){const v=g0+(g1-g0)*k/m;acc[0][i+k]*=v;acc[1][i+k]*=v;}
            g0=g1;
          }
        }
        return toInt16(acc,0,n);
      }
    };
  }

  /* Straight up to 0.85, then a soft shoulder that never passes 1. */
  function soft(x){const a=Math.abs(x);if(a<=.85)return x;return Math.sign(x)*(.85+.15*Math.tanh((a-.85)/.15));}

  /* Interleaved 16-bit PCM from two Float32 channels. */
  function toInt16(channels, from, to) {
    const n=to-from,out=new Int16Array(n*2),L=channels[0],R=channels[1]||channels[0];
    for(let i=0,o=0;i<n;i++,o+=2){out[o]=Math.round(soft(L[from+i])*32767);out[o+1]=Math.round(soft(R[from+i])*32767);}
    return out;
  }

  function wavHeader(frames, channels, rate) {
    const bytes=frames*channels*2,buffer=new ArrayBuffer(44),v=new DataView(buffer);
    const str=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
    str(0,'RIFF');v.setUint32(4,36+bytes,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,rate,true);v.setUint32(28,rate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,bytes,true);
    return buffer;
  }

  const api={rng,findLag,pickStart,remember,headsOf,planClips,mixGains,timerGain,timerFade,createPassMixer,soft,toInt16,wavHeader};
  root.NightAudio=api;if(typeof module!=='undefined')module.exports=api;
})(typeof window==='undefined'?globalThis:window);
