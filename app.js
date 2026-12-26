'use strict';
const $=id=>document.getElementById(id);
// extra: what the app drops into a recording at random moments, and how often (0, 1, 2).
const SOUNDS=[
 {id:'tentrain',name:'Rain on Tent',detail:'Soft patter on canvas',vol:.7},
 {id:'rain',name:'Summer Rain',detail:'Rain through the leaves of a forest',vol:.6},
 {id:'thunder',name:'Distant Thunder',detail:'Night rain with slow, far-off rolls',vol:.55,extra:{label:'Thunder',levels:['Rare','Some','Often']}},
 {id:'breeze',name:'Gentle Breeze',detail:'Light wind moving through trees',vol:.6,extra:{label:'Gusts',levels:['Off','Some','More']}},
 {id:'beach',name:'Beach Walk',detail:'Easy surf and steps in wet sand',vol:.65,extra:{label:'Footsteps',levels:['Off','Some','More']}},
 {id:'dock',name:'Dock of the Bay',detail:'Water under the boards, boats, a few gulls',vol:.7,extra:{label:'Creaks and gulls',levels:['Off','Some','More']}}
];
const SCENES=[
 {id:'tent',title:'Tent',subtitle:'Rain on tent',mix:{tentrain:.7}},
 {id:'storm',title:'Storm',subtitle:'Tent rain and thunder',mix:{tentrain:.6,thunder:.45}},
 {id:'rain',title:'Rain',subtitle:'Summer rain and thunder',mix:{rain:.6,thunder:.4}},
 {id:'shore',title:'Shore',subtitle:'Beach walk and breeze',mix:{beach:.65,breeze:.25}},
 {id:'harbor',title:'Harbor',subtitle:'Dock and breeze',mix:{dock:.75,breeze:.25}},
 {id:'drizzle',title:'Drizzle',subtitle:'Dock in light rain',mix:{dock:.65,rain:.3}}
];
const TIMERS=[0,15,30,45,60,120,240,480];
const KEY='nightsounds-sanctuary-v2',FAVORITE=KEY+'-favorite';
const state=Object.fromEntries(SOUNDS.map(s=>[s.id,{on:s.id==='tentrain',vol:s.vol,extra:1}]));
let master=.55,timer=0,scene='tent',phase='idle',updating=false;
function read(key){try{return JSON.parse(localStorage.getItem(key));}catch{return null;}}
function snapshot(){return{sounds:JSON.parse(JSON.stringify(state)),master,timer,scene};}
function store(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}}
// Older saves may name sounds that no longer exist: they are ignored, and an empty mix falls back to tent rain.
function restore(data){if(!data||typeof data.sounds!=='object'||!data.sounds)return;for(const s of SOUNDS){const d=data.sounds[s.id];state[s.id].on=!!d&&d.on===true;if(d){state[s.id].vol=Number.isFinite(d.vol)?Math.max(0,Math.min(1,d.vol)):s.vol;state[s.id].extra=[0,1,2].includes(d.extra)?d.extra:1;}}if(!SOUNDS.some(s=>state[s.id].on))state.tentrain.on=true;master=Number.isFinite(data.master)?Math.max(0,Math.min(1,data.master)):.55;timer=TIMERS.includes(data.timer)?data.timer:0;scene=SCENES.some(s=>s.id===data.scene)?data.scene:null;}
restore(read(KEY));

const player=NightPlayer.create([$('player'),$('player-b')]);
function status(message){$('status').textContent=message;}
const selected=()=>SOUNDS.filter(s=>state[s.id].on),audible=()=>selected().some(s=>state[s.id].vol>0);
const fadeText=m=>`The last ${Math.round(NightAudio.timerFade(m)/60)} minutes fade out slowly.`;
function updateUI(){
 for(const s of SOUNDS){const st=state[s.id],el=$('sound-'+s.id);el.classList.toggle('selected',st.on);el.querySelector('.sound-toggle').setAttribute('aria-pressed',String(st.on));el.querySelector('.sound-more').hidden=!st.on;el.querySelector('input[type=range]').value=Math.round(st.vol*100);el.querySelector('output').textContent=Math.round(st.vol*100)+'%';el.querySelectorAll('input[type=radio]').forEach(r=>{r.checked=Number(r.value)===st.extra;});}
 $('master').value=Math.round(master*100);$('master-value').textContent=Math.round(master*100)+'%';$('timer').value=timer;
 $('timer-hint').textContent=timer?fadeText(timer):'Play all night, or pick when it should fade out.';
 $('selected-count').textContent=selected().length===1?'1 on':selected().length+' on';
 document.querySelectorAll('.scene').forEach(el=>{const active=el.dataset.scene===scene;el.classList.toggle('active',active);el.setAttribute('aria-pressed',String(active));});
 const play=$('play');play.disabled=phase==='loading'||(phase==='idle'&&(!audible()||master===0));
 play.innerHTML=phase==='loading'?'Loading…':phase==='playing'?'Pause <span aria-hidden="true">Ⅱ</span>':phase==='paused'?'Resume <span aria-hidden="true">&#9654;&#xFE0E;</span>':'Play <span aria-hidden="true">&#9654;&#xFE0E;</span>';
 $('stop').disabled=phase==='idle';$('restore').hidden=!read(FAVORITE);
 document.body.classList.toggle('playing',phase==='playing');showTime();
}
function timeText(s){const m=Math.round(s/60),h=Math.floor(m/60);return m<100?m+' min':h+' h'+(m%60?' '+m%60+' min':'');}
function showTime(){const left=player.remaining();$('timer-info').textContent=phase==='idle'||!timer?(timer?'':'Off'):left>90?timeText(left)+' left':'Finishing';}

/* Changes reach the sound by themselves, shortly after the last touch. */
let applying=0,timerTouched=false;
function changed(delay=350){
 store(KEY,snapshot());updateUI();clearTimeout(applying);
 if(phase==='idle')return;
 if(!audible()){status('Pick at least one sound.');return;}
 applying=setTimeout(()=>{const touched=timerTouched;timerTouched=false;player.change(snapshot(),timer,touched);},delay);
}
for(const s of SOUNDS){
 const card=document.createElement('article');card.id='sound-'+s.id;card.className='sound-card';
 const extra=s.extra?`<div class="extra" role="radiogroup" aria-label="${s.extra.label}"><span class="extra-label" aria-hidden="true">${s.extra.label}</span><div class="extra-options">${s.extra.levels.map((l,i)=>`<label><input type="radio" name="extra-${s.id}" value="${i}"><span>${l}</span></label>`).join('')}</div></div>`:'';
 card.innerHTML=`<button class="sound-toggle" type="button" aria-label="${s.name}" aria-pressed="false"><span class="sound-top"><span class="selection-mark" aria-hidden="true"></span></span><span class="sound-name">${s.name}</span><span class="sound-detail">${s.detail}</span></button><div class="sound-more"><div class="level-row"><input type="range" min="0" max="100" value="${s.vol*100}" aria-label="${s.name} volume"><output>${s.vol*100}%</output></div>${extra}</div>`;
 card.querySelector('.sound-toggle').onclick=()=>{state[s.id].on=!state[s.id].on;scene=null;changed(600);};
 const slider=card.querySelector('input[type=range]');slider.oninput=()=>{state[s.id].vol=Number(slider.value)/100;scene=null;changed(500);};
 card.querySelectorAll('input[type=radio]').forEach(r=>{r.onchange=()=>{state[s.id].extra=Number(r.value);changed();};});
 $('sounds').append(card);
}
for(const s of SCENES){const el=document.createElement('button');el.type='button';el.className='scene';el.dataset.scene=s.id;el.setAttribute('aria-pressed','false');el.innerHTML=`<strong>${s.title}</strong><small>${s.subtitle}</small>`;el.onclick=()=>{for(const sound of SOUNDS){state[sound.id].on=sound.id in s.mix;if(state[sound.id].on)state[sound.id].vol=s.mix[sound.id];}scene=s.id;changed(150);if(phase==='idle')status('Ready. Press Play.');};$('scenes').append(el);}
$('timer').innerHTML=TIMERS.map(m=>`<option value="${m}">${!m?'Off, play all night':m<60?m+' minutes':m/60+(m===60?' hour':' hours')}</option>`).join('');
$('master').oninput=e=>{master=Number(e.target.value)/100;changed(500);};
$('timer').onchange=e=>{timer=Number(e.target.value);timerTouched=true;changed(0);};
$('save').onclick=()=>{status(store(FAVORITE,snapshot())?'Mix saved on this device.':'This browser couldn’t save your mix.');updateUI();};
$('restore').onclick=()=>{const before=timer;restore(read(FAVORITE));timerTouched=timer!==before;changed(0);if(phase==='idle')status('Saved mix loaded.');};

const playingText=()=>timer?`Playing. Fades out in ${timer<60?timer+' minutes':timer/60+(timer===60?' hour':' hours')}.`:'Playing all night. You can lock your phone.';
player.on.state=s=>{
 updating=s==='updating';if(!updating)phase=s;
 if(updating)status('Changing the sound…');
 else if(s==='loading')status('Loading…');
 else if(s==='playing'){status(playingText());media();}
 else if(s==='paused')status('Paused.');
 if('mediaSession'in navigator)navigator.mediaSession.playbackState=phase==='playing'?'playing':phase==='paused'?'paused':'none';
 updateUI();
};
player.on.done=()=>status('Good night. The timer finished.');
player.on.error=kind=>{status({blocked:'Tap Play again to allow audio.',empty:'Pick at least one sound.',decode:'This browser can’t prepare the sound. Please try another browser.',interrupted:'Playback was interrupted. Press Play to start again.'}[kind]||'The sounds couldn’t load. Check your connection and try again.');updateUI();};
$('play').onclick=()=>{
 if(phase==='playing')player.pause();else if(phase==='paused')player.resume();
 else if(audible()&&master>0){clearTimeout(applying);timerTouched=false;player.start(snapshot(),timer);}
};
$('stop').onclick=()=>{clearTimeout(applying);player.stop();status('Stopped.');};
setInterval(showTime,5000);
let mediaReady=false;
function media(){
 if(!('mediaSession'in navigator))return;
 navigator.mediaSession.metadata=new MediaMetadata({title:selected().map(s=>s.name).join(' + ')||'Night Sounds',artist:'Night Sounds',album:'Night Sounds',artwork:[{src:new URL('assets/night-sounds-icon-512.png',location.href).href,sizes:'512x512',type:'image/png'}]});
 if(mediaReady)return;mediaReady=true;
 for(const[action,handler]of Object.entries({play:()=>player.resume(),pause:()=>player.pause(),stop:()=>{player.stop();status('Stopped.');}})){try{navigator.mediaSession.setActionHandler(action,handler);}catch{}}
}
// Breathing guide lives in breathe.js.
$('about-open').onclick=()=>$('about-dialog').showModal();document.querySelectorAll('#about-dialog .dialog-close').forEach(b=>b.onclick=()=>b.closest('dialog').close());
updateUI();
// Keep the page itself on this device too, so it opens without a connection (sw.js: network first).
if('serviceWorker'in navigator&&location.protocol==='https:')addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
