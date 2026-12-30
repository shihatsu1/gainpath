// GainPath: date/DOM helpers, screen navigation, audio and rest timers
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
function dkey(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function mkey(d){return dkey(d).slice(0,7);}
// ═══ Chart time axis — charts plot time PROPORTIONALLY, not one slot per
// entry: a 6-week gap between sessions renders six times wider than a 1-week
// gap. x is a whole-day index since the epoch (day numbers, not ms, so
// Chart.js's linear ticks land on whole-day boundaries), and Date.UTC keeps
// the arithmetic free of DST drift — the dk is already a local-date key, so
// it's only ever used as a calendar date here, never as an instant.
// Any new chart over dated data should use these rather than passing date
// strings as Chart.js `labels` (that's the category scale, which spaces
// points evenly by index and is what this replaced). ═══
function dkDay(dk){const p=String(dk||'').split('-');return Date.UTC(+p[0],+p[1]-1,+p[2])/864e5;}
// Display dates follow the app language; STORED dates (dk, mk, record.date, PR and
// weigh-in dates, CSV) stay as they are, because migrateDkTz() and old backups
// read the English text. fmtDk()/showDate() are for what the person sees.
function locTag(){return CFG.lang==='ja'?'ja-JP':CFG.lang==='ko'?'ko-KR':'en-PH';}
function fmtDk(dk,opts){return new Date(dk+'T00:00:00').toLocaleDateString(locTag(),opts||{month:'short',day:'numeric',year:'numeric'});}
function showDate(dk,date){
  const k=dk||(date&&!isNaN(new Date(date))?dkey(new Date(date)):null);
  return k?fmtDk(k):(date||'');
}
function weekdayNames(){return [0,1,2,3,4,5,6].map(i=>new Date(Date.UTC(2024,0,1+i)).toLocaleDateString(locTag(),{weekday:'short',timeZone:'UTC'}).slice(0,2));}
function dayLabel(n,full){return new Date(n*864e5).toLocaleDateString(locTag(),full?{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}:{month:'short',day:'numeric',timeZone:'UTC'});}
// Shared x-scale config — ~6 evenly spaced date ticks across the data's span.
function timeAxis(days,tick){
  let min=days[0],max=days[days.length-1];
  if(max===min){min-=1;max+=1;}
  const step=Math.max(1,Math.ceil((max-min)/5));
  return{type:'linear',offset:true,min,max,grid:{display:false},ticks:{color:tick,maxRotation:35,font:{size:10},stepSize:step,autoSkip:false,callback:v=>dayLabel(v)}};
}
function fmt(s){return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
// Odometer-style tick for the streak number (Trail motion spec)
function tickNum(el,to){if(!el)return;const from=parseInt(el.textContent,10);if(isNaN(from)||from===to||window.matchMedia('(prefers-reduced-motion: reduce)').matches){el.textContent=to;return;}const t0=performance.now(),dur=600;function step(t){const p=Math.min((t-t0)/dur,1);el.textContent=Math.round(from+(to-from)*p);if(p<1)requestAnimationFrame(step);}requestAnimationFrame(step);}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
// For string args inside inline handlers, e.g. onclick="fn('+jsArg(v)+')":
// JS-escape backslash/quote, then HTML-escape so quotes can't end the attribute.
function jsArg(s){return esc("'"+String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'");}
function gid(id){return document.getElementById(id);}
// ═══ On-demand libraries ═══
// Chart.js, jsPDF and EmailJS are not needed to start, so they are not loaded at
// startup: loadLib(name) injects the script from vendor/ the first time a chart,
// the PDF report or the feedback form needs it, and returns a promise. Call sites
// guard with typeof Chart / window.jspdf, so a slow or failed load never blocks the app.
const LIBS={chart:'vendor/chart-4.4.1.min.js',jspdf:'vendor/jspdf-4.2.1.min.js',emailjs:'vendor/emailjs-browser-4.4.1.min.js',viewer:'vendor/ttf-viewer-2.2.4.min.js'};
const LIB_LOADED={};
function loadLib(name){
  if(LIB_LOADED[name])return LIB_LOADED[name];
  return LIB_LOADED[name]=new Promise((res,rej)=>{
    const s=document.createElement('script');s.src=LIBS[name];
    s.onload=()=>{if(name==='emailjs'&&window.emailjs)window.emailjs.init(EMAILJS_PUBLIC_KEY);res();};
    s.onerror=()=>{delete LIB_LOADED[name];s.remove();rej(new Error('could not load '+name));};
    document.head.appendChild(s);
  });
}
// Japanese and Korean exercise names, tips and instructions are ~1 MB each, so only
// the current language is loaded (English is always present, and is the fallback
// while a file loads or if it fails). The same plain-script globals, filled in place.
const EXTEXT_LOADED={en:true};
function exTextReady(lang){return !!EXTEXT_LOADED[lang||'en'];}
function loadExText(lang){
  lang=lang||'en';
  if(EXTEXT_LOADED[lang]===true)return Promise.resolve();
  if(EXTEXT_LOADED[lang])return EXTEXT_LOADED[lang];
  if(lang!=='ja'&&lang!=='ko')return Promise.resolve();
  return EXTEXT_LOADED[lang]=new Promise(res=>{
    const s=document.createElement('script');s.src='js/exercise-text-'+lang+'.js?v='+APP_VERSION;
    s.onload=()=>{EXTEXT_LOADED[lang]=true;res();};
    s.onerror=()=>{delete EXTEXT_LOADED[lang];s.remove();res();};
    document.head.appendChild(s);
  });
}
// ═══ MODALS: focus, Escape and the background for sheets ═══
// A sheet's own open function shows it, then calls modalOpen(id,closeFn,opts):
// the page behind it becomes inert, focus moves in (data-autofocus wins), Tab
// stays inside, Escape calls closeFn (escape:false for the recovery sheet,
// which must be answered). Its close function calls modalClose(id), which
// releases the page and returns focus to the control that opened it.
const MODAL_STACK=[];
const FOCUSABLE='a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])';
function modalFocusables(el){return Array.prototype.filter.call(el.querySelectorAll(FOCUSABLE),n=>!n.disabled&&n.getClientRects().length>0);}
function modalInert(m){
  // Over another sheet, this one and its backdrop were made inert with the rest of the page: free them while it is open.
  m.freed=[m.el].concat(m.keep.map(gid)).filter(c=>c&&c.hasAttribute('inert'));m.freed.forEach(c=>c.removeAttribute('inert'));
  let n=m.el;
  while(n&&n.parentElement&&n!==document.body){
    Array.prototype.forEach.call(n.parentElement.children,c=>{
      if(c===n||c.id==='save-alert'||m.keep.indexOf(c.id)>=0||/^(SCRIPT|STYLE|LINK)$/.test(c.tagName)||c.hasAttribute('inert'))return;
      c.setAttribute('inert','');m.inerted.push(c);
    });
    n=n.parentElement;
  }
}
function sheetBindDrag(id){
  const el=gid(id);if(!el||el._gpDragWired||id==='v3d-dialog'||id==='ph-view')return;
  if(!el.querySelector('[data-sheet-head],button[onclick*="close"],button[data-i18n-aria*="close"]'))return;
  el._gpDragWired=true;
  el.addEventListener('pointerdown',e=>{
    const m=MODAL_STACK[MODAL_STACK.length-1];
    if(!m||m.el!==el||!m.escape||!m.onClose)return;
    if(el._gpDragCleanup)return;
    if(e.button>0||e.target.closest('button,input,select,textarea,a'))return;
    const head=el.querySelector('[data-sheet-head]');
    const rect=el.getBoundingClientRect();
    const inHead=head?head.contains(e.target):(e.clientY-rect.top<=60);
    if(!inHead)return;
    if(el.scrollTop>0||Array.prototype.some.call(el.querySelectorAll('*'),n=>n.scrollTop>0))return;
    const pid=e.pointerId;
    const startY=e.clientY,startX=e.clientX,startT=Date.now();
    let dy=0,active=false,bailed=false;
    const reduced=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const resetStyle=()=>{
      if(reduced){el.style.transition='';el.style.transform='';}
      else{
        el.style.transition='transform .2s ease-out';
        el.style.transform='translateY(0)';
        setTimeout(()=>{if(!el._gpDragCleanup&&(!el.style.transform||el.style.transform==='translateY(0px)'||el.style.transform==='translateY(0)')){el.style.transition='';el.style.transform='';}},220);
      }
    };
    const cleanup=reset=>{
      document.removeEventListener('pointermove',move);
      document.removeEventListener('pointerup',end);
      document.removeEventListener('pointercancel',end);
      el.removeEventListener('lostpointercapture',onLost);
      if(el._gpDragCleanup===cleanup)el._gpDragCleanup=null;
      try{if(el.hasPointerCapture&&el.hasPointerCapture(pid))el.releasePointerCapture(pid);}catch(_){}
      if(reset){el.style.transition='';el.style.transform='';}
    };
    const move=ev=>{
      if(ev.pointerId!==pid||bailed)return;
      const ndx=ev.clientX-startX,ndy=ev.clientY-startY;
      if(!active){
        if(Math.abs(ndy)<6&&Math.abs(ndx)<6)return;
        if(ndy<=0||Math.abs(ndx)>Math.abs(ndy)){bailed=true;return;}
        active=true;
      }
      dy=Math.max(0,ndy);
      el.style.transition='none';
      el.style.transform='translateY('+dy+'px)';
    };
    const end=ev=>{
      if(ev.pointerId!==pid)return;
      const canceled=ev.type==='pointercancel';
      const wasActive=active;
      cleanup(false);
      if(!wasActive)return;
      const vel=dy/Math.max(1,Date.now()-startT);
      // A touch the system interrupts never closes a sheet; a flick needs 40 px, so a twitch doesn't either.
      if(!canceled&&(dy>=64||(dy>=40&&vel>=0.6))){
        el.style.transition='';el.style.transform='';
        const top=MODAL_STACK[MODAL_STACK.length-1];
        if(top&&top.el===el&&top.onClose)top.onClose();
      }else{
        resetStyle();
      }
    };
    const onLost=ev=>{
      if(ev.pointerId!==pid)return;
      const wasActive=active;
      cleanup(false);
      if(wasActive)resetStyle();
    };
    el._gpDragCleanup=cleanup;
    try{if(el.setPointerCapture)el.setPointerCapture(pid);}catch(_){}
    document.addEventListener('pointermove',move);
    document.addEventListener('pointerup',end);
    document.addEventListener('pointercancel',end);
    el.addEventListener('lostpointercapture',onLost);
  });
}
// An emptied number field gets its number back in place: a redraw here would take away the field tapped next.
function keptBlank(v,cur){
  if(String(v).trim()!=='')return false;
  const el=window.event&&window.event.target;if(el&&el.tagName==='INPUT')el.value=cur;
  return true;
}
function modalOpen(id,onClose,opts){
  opts=opts||{};const el=gid(id);if(!el)return;
  modalClose(id,true);
  const m={id,el,onClose,escape:opts.escape!==false,keep:opts.keep||[],trigger:opts.trigger||document.activeElement,inerted:[]};
  if(!el.getAttribute('role'))el.setAttribute('role','dialog');
  el.setAttribute('aria-modal','true');
  el.style.transform='';el.style.transition='';
  if(m.escape&&m.onClose)sheetBindDrag(id);
  modalInert(m);MODAL_STACK.push(m);
  try{if(typeof psPause==='function')psPause();}catch(e){}
  const first=el.querySelector('[data-autofocus]')||modalFocusables(el)[0];
  if(!first)el.setAttribute('tabindex','-1');
  (first||el).focus({preventScroll:true});
  gpSyncBackGuard();
}
function modalClose(id,quiet){
  const i=MODAL_STACK.findIndex(m=>m.id===id);if(i<0)return;
  const m=MODAL_STACK.splice(i,1)[0];
  if(m.el._gpDragCleanup)m.el._gpDragCleanup(true);
  m.el.style.transform='';m.el.style.transition='';
  m.inerted.forEach(c=>c.removeAttribute('inert'));
  m.freed.forEach(c=>{if(MODAL_STACK.some(x=>x.inerted.indexOf(c)>=0))c.setAttribute('inert','');});
  if(!quiet&&m.trigger&&m.trigger.isConnected&&m.trigger.focus)m.trigger.focus({preventScroll:true});
}
document.addEventListener('keydown',e=>{
  const m=MODAL_STACK[MODAL_STACK.length-1];
  if(m){
    if(e.key==='Escape'&&m.escape&&m.onClose){e.preventDefault();m.onClose();return;}
    if(e.key==='Tab'){
      // The failed-save alert sits above every sheet and stays usable (see modalInert), so its Back up
      // button is part of the cycle while it is showing.
      const sa=gid('save-alert'),f=modalFocusables(m.el).concat(sa&&sa.style.display!=='none'?modalFocusables(sa):[]);if(!f.length){e.preventDefault();return;}
      // Moved by hand so every engine behaves alike (WebKit's own Tab order skips
      // buttons unless Full Keyboard Access is on); DOM order is the tab order here.
      const i=f.indexOf(document.activeElement);
      e.preventDefault();
      (i<0?(e.shiftKey?f[f.length-1]:f[0]):f[(i+(e.shiftKey?f.length-1:1))%f.length]).focus();
    }
  }
  // Radio groups support arrow keys, Home and End.
  const t0=e.target;
  if(t0&&t0.getAttribute&&t0.getAttribute('role')==='radio'){
    const grp=t0.closest('[role="radiogroup"]');
    if(grp&&/^(ArrowRight|ArrowDown|ArrowLeft|ArrowUp|Home|End)$/.test(e.key)){
      const radios=Array.prototype.filter.call(grp.querySelectorAll('[role="radio"]'),r=>!r.disabled);
      const idx=radios.indexOf(t0);
      if(idx>=0&&radios.length){
        e.preventDefault();
        const nextIdx=e.key==='Home'?0:e.key==='End'?radios.length-1:(idx+(e.key==='ArrowRight'||e.key==='ArrowDown'?1:radios.length-1))%radios.length;
        const target=radios[nextIdx];
        if(target===t0||target.getAttribute('aria-checked')==='true')return;
        const val=target.getAttribute('data-value');
        radios.forEach(r=>r.setAttribute('tabindex',r===target?'0':'-1'));
        target.focus();target.click();
        if(!target.isConnected&&val!=null){
          const rebuilt=Array.prototype.find.call(grp.querySelectorAll('[role="radio"]'),r=>r.getAttribute('data-value')===val);
          if(rebuilt)rebuilt.focus({preventScroll:true});
        }
        return;
      }
    }
  }
  // Clickable cards and group headers marked role="button" answer Enter/Space.
  if((e.key==='Enter'||e.key===' ')&&t0&&t0.getAttribute&&t0.getAttribute('role')==='button'&&t0.tagName!=='BUTTON'){e.preventDefault();t0.click();}
});
// The tab bar's height without the safe-area inset, for the space kept under each screen.
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{const n=gid('bnav'),h=n.offsetHeight;if(h)document.documentElement.style.setProperty('--nav-h',Math.ceil(h-parseFloat(getComputedStyle(n).paddingBottom))+'px');}).observe(gid('bnav'));
const NO_NAV_SCREENS=new Set(['ob','mw','plate','fsw','exfeel','feel','sum']);
// Marks tab t as the current one, for the eye and for screen readers; null marks none.
function navMark(t){['wk','cal','ch','pr'].forEach(x=>{const b=gid('bn-'+x);b.classList.toggle('on',x===t);if(x===t)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});}
function ss(id,noPs){
  if(id==='setnotify'&&isNative())id='settings';
  const cur=document.querySelector('.screen.active'),next=gid('s-'+id),changing=!cur||cur!==next;
  if(cur&&cur.id==='s-wo'&&id!=='wo'&&typeof cancelHoldLogPress==='function')cancelHoldLogPress(false);
  if(cur&&cur.id==='s-sum'&&id!=='sum'){
    if(typeof clearSumMetricsTimers==='function')clearSumMetricsTimers();
    if(typeof clearSharePreview==='function')clearSharePreview();
    if(typeof WATCH_SUM_FROM_WATCH!=='undefined')WATCH_SUM_FROM_WATCH=false;
  }
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));next.classList.add('active');
  if(changing)window.scrollTo(0,0);
  const showNav=!NO_NAV_SCREENS.has(id);
  gid('bnav').style.display=showNav?'flex':'none';
  document.querySelector('.app').classList.toggle('has-nav',showNav);
  // wo/rest are the Train tab's own screens (reachable while navigating away
  // mid-workout via bnav('wk'), or pulled back into automatically when a rest
  // timer ends), so the nav highlight must track them the same way stab('wk')
  // would — every other tab is its own home panel and goes through stab().
  if(id==='wo'||id==='rest')navMark('wk');
  // Settings (and its pages) isn't a tab: none looks selected there, and Home
  // brings back the tab whose panel is showing.
  if(id==='settings'||id==='feedback'||/^set[a-z]/.test(id))navMark(null);
  else if(id==='home'){const cur=['cal','ch','pr'].find(x=>gid('p-'+x).style.display==='block')||'wk';navMark(cur);}
  // Showing home IS rendering it — the invariant lives here rather than in each
  // caller. Boot only calls refreshHome() when restoreInProgress() returns
  // false, so a user who relaunched into a restored workout or day-edit had a
  // home screen nothing had ever filled in; bnav()/closeDayEdit()/
  // cancelProgram() then switched to it without rendering, showing an empty
  // Train tab that survived relaunches because gp_wip kept sending boot back
  // down the restore path. refreshHome() never calls ss(), so this can't recurse.
  if(id==='home')refreshHome();
  if(ST.day&&(id==='wo'||id==='rest'||id==='exfeel'||id==='feel'||id==='mw'||id==='fsw'||id==='plate'))ST.woScreen=id;
  if(id==='wo'&&typeof fitWoSets==='function')fitWoSets();
  if(id==='setprofile'){
    if(typeof renderProfileView==='function')renderProfileView();
    if(isNative()&&CFG.healthBody&&typeof healthBodySync==='function')healthBodySync('open');
  }
  if(id==='setwatch'&&isNative()){
    if(typeof renderHealthSettings==='function')renderHealthSettings();
    if(CFG.healthBody&&typeof healthBodySync==='function')healthBodySync('open');
  }
  if(!noPs){try{if(typeof psOnNav==='function')psOnNav(id);}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}}
  gpSyncBackGuard();
}
// Browser and Android Back button (web only): one guard history entry renewed
// only after a user gesture when there is a sheet, screen or tab to go back from.
let _gpGestureSeen=false,_gpBackArmed=!!(typeof history!=='undefined'&&history.state&&history.state.gpBack);
function gpBackScreen(){const el=document.querySelector('.screen.active');return el?el.id.replace(/^s-/,''):'';}
function gpHasBackTarget(){
  if(MODAL_STACK.length)return true;
  const s=gpBackScreen();
  if(!s)return false;
  if(s==='ob')return OB.step>1;
  if(s==='home')return['cal','ch','pr'].some(x=>gid('p-'+x)&&gid('p-'+x).style.display==='block');
  return true;
}
function gpSyncBackGuard(){
  if(isNative()||!_gpGestureSeen||typeof history==='undefined'||!history.pushState)return;
  if(gpHasBackTarget()&&!_gpBackArmed){
    try{history.pushState({gpBack:1},'');_gpBackArmed=true;}catch(e){}
  }
}
function gpHandleBack(){
  if(MODAL_STACK.length){
    const m=MODAL_STACK[MODAL_STACK.length-1];
    if(m.escape&&m.onClose)m.onClose();
    return true;
  }
  const s=gpBackScreen();
  if(s==='setlicences'){ss('setabout');return true;}
  if(s==='setprofile'||s==='setprefs'||s==='setequip'||s==='setmachines'||s==='setrestplan'||s==='setwatch'||s==='setprivacy'||s==='setnotify'){closeSettingsSection();return true;}
  if(s==='setabout'||s==='setdata'||s==='feedback'){ss('settings');return true;}
  if(s==='settings'){ss('home');return true;}
  if(s==='session'){closeSession();return true;}
  if(s==='dayedit'){deBack();return true;}
  if(s==='swap'){closeSwap();return true;}
  if(s==='customex'){closeCustomEx();return true;}
  if(s==='plate'){closePlateCalc();return true;}
  if(s==='prog'){cancelProgram();return true;}
  if(s==='tutorial'){if(TUT.step>1)tutBack();else tutSkip();return true;}
  if(s==='sum'){goHome();return true;}
  if(s==='ob'){if(OB.step>1){obBack(OB.step);return true;}return false;}
  if(s==='wo'||s==='rest'||s==='exfeel'||s==='feel'||s==='mw'||s==='fsw'||s==='plate'){if(ST.day)ST.woScreen=s;ss('home');return true;}
  if(s==='home'&&['cal','ch','pr'].some(x=>gid('p-'+x)&&gid('p-'+x).style.display==='block')){stab('wk');return true;}
  return false;
}
if(!isNative()&&typeof window!=='undefined'&&window.history&&history.pushState){
  const markGesture=()=>{_gpGestureSeen=true;gpSyncBackGuard();};
  document.addEventListener('pointerdown',markGesture,true);
  document.addEventListener('click',()=>setTimeout(markGesture,0),true);
  document.addEventListener('keydown',()=>{_gpGestureSeen=true;setTimeout(gpSyncBackGuard,0);},true);
  window.addEventListener('popstate',()=>{
    if(!_gpBackArmed)return;
    _gpBackArmed=false;
    if(gpHandleBack()){
      gpSyncBackGuard();
    }else{
      try{history.back();}catch(e){}
    }
  });
}
let _actx=null;
function ensureAudio(){try{if(!_actx)_actx=new (window.AudioContext||window.webkitAudioContext)();if(_actx.state==='suspended')_actx.resume();}catch(e){}}
// Some browsers only honor AudioContext.resume() inside a direct user
// gesture, not a visibilitychange event — armed while a rest is active so
// the very next tap also resumes audio, in case the visibilitychange
// catch-up beep in the handler below was itself blocked.
function _restAudioKick(){ensureAudio();disarmRestAudioKick();}
function armRestAudioKick(){document.addEventListener('pointerdown',_restAudioKick);document.addEventListener('touchstart',_restAudioKick);}
function disarmRestAudioKick(){document.removeEventListener('pointerdown',_restAudioKick);document.removeEventListener('touchstart',_restAudioKick);}
function beep(freq,dur){if(!CFG.restSound||!_actx)return;try{const osc=_actx.createOscillator();const gain=_actx.createGain();osc.type='sine';osc.frequency.value=freq;gain.gain.setValueAtTime(0.0001,_actx.currentTime);gain.gain.exponentialRampToValueAtTime(0.85,_actx.currentTime+0.01);gain.gain.exponentialRampToValueAtTime(0.0001,_actx.currentTime+dur);osc.connect(gain);gain.connect(_actx.destination);osc.start();osc.stop(_actx.currentTime+dur);}catch(e){}}
function vib(pattern){if(CFG.restSound&&navigator.vibrate){try{navigator.vibrate(pattern);}catch(e){}}}
function startEtInterval(){clearInterval(ST.et);ST.et=setInterval(()=>{ST.es=Math.floor((Date.now()-ST.t0)/1000);const el=gid('wo-el');if(el)el.textContent=fmt(ST.es);},1000);}
function updWoPauseBtn(){const ic=gid('wo-pause-icon');if(ic)ic.className='ti '+(ST.paused?'ti-player-play':'ti-player-pause');const btn=gid('wo-pause-btn');if(btn)btn.setAttribute('aria-label',t(ST.paused?'aria_resume_timer':'aria_pause_timer'));}
function applyWoPause(atMs){
  const at=typeof atMs==='number'&&isFinite(atMs)?atMs:Date.now();
  if(ST.paused)return false;
  ST.pausedAt=at;ST.es=woElapsed(at);
  clearInterval(ST.et);ST.et=null;
  clearInterval(ST.rt);ST.rt=null;
  clearInterval(HOLD_TIMER);clearTimeout(HOLD_END_TIMER);HOLD_TIMER=null;HOLD_END_TIMER=null;HOLD_LAST_BEEP=null;
  if(ST.restEnd)ST.rs=Math.max(0,Math.round((ST.restEnd-at)/1000));
  ST.paused=true;
  const el=gid('wo-el');if(el)el.textContent=fmt(ST.es);
  if(ST.restEnd&&typeof updT==='function')updT();
  if(HOLD_ITEM_U!==null&&typeof renderEx==='function'&&gid('s-wo')&&gid('s-wo').classList.contains('active'))renderEx();
  try{if(typeof psPause==='function')psPause();}catch(e){}
  updWoPauseBtn();
  return true;
}
function applyWoResume(atMs,opts){
  const at=typeof atMs==='number'&&isFinite(atMs)?atMs:Date.now();
  const deferRest=!!(opts&&opts.deferRest);
  if(!ST.paused)return false;
  const dur=typeof ST.pausedAt==='number'?Math.max(0,at-ST.pausedAt):Math.max(0,at-ST.t0-(ST.es||0)*1000);
  if(!Array.isArray(ST.pauses))ST.pauses=[];
  if(typeof ST.pausedAt==='number')ST.pauses.push({at:ST.pausedAt,ms:dur});
  ST.t0=typeof ST.pausedAt==='number'?ST.t0+dur:at-(ST.es||0)*1000;
  if(!HOLD_PAUSED&&HOLD_START!==null)HOLD_START+=dur;
  if(ST.restEnd!==null)ST.restEnd+=dur;
  if(ST.restInfo&&typeof ST.restInfo.startedAt==='number')ST.restInfo.startedAt+=dur;
  ST.pausedAt=null;ST.paused=false;
  ST.es=Math.max(0,Math.floor((Date.now()-ST.t0)/1000));
  const el=gid('wo-el');if(el)el.textContent=fmt(ST.es);
  if(!ST.pendingRec)startEtInterval();
  if(!HOLD_PAUSED&&HOLD_START!==null&&typeof startHoldTimerInterval==='function'&&!(typeof WATCH_DRAINING!=='undefined'&&WATCH_DRAINING)){
    const hi=HOLD_ITEM_U?(ST.sd&&ST.sd[ST.exi]&&ST.sd[ST.exi].u===HOLD_ITEM_U?ST.sd[ST.exi].sets.findIndex(s=>s.u===HOLD_SET_U):-1):HOLD_IDX;
    startHoldTimerInterval(hi);
  }
  if(HOLD_ITEM_U!==null&&typeof renderEx==='function'&&gid('s-wo')&&gid('s-wo').classList.contains('active'))renderEx();
  if(ST.restEnd!==null){
    ST.rs=Math.max(0,Math.round((ST.restEnd-(deferRest?at:Date.now()))/1000));
    if(typeof updT==='function')updT();
    if(!deferRest){
      if(ST.rs<=0){endRest(true);}else{startRestCountdown();}
    }
  }
  updWoPauseBtn();
  return true;
}
function resumeWoIfPaused(atMs){
  if(!ST.paused)return false;
  return applyWoResume(atMs);
}
function toggleWoPause(){
  const now=Date.now();
  if(ST.paused)applyWoResume(now);
  else applyWoPause(now);
  saveInProgress();
}
function woElapsed(at){
  if(!ST.t0||typeof at!=='number'||!isFinite(at))return Math.max(0,ST.es||0);
  let ms=at-ST.t0;
  (ST.pauses||[]).forEach(p=>{
    if(!p||typeof p.at!=='number'||typeof p.ms!=='number')return;
    if(at<=p.at)ms+=p.ms;
    else if(at<p.at+p.ms)ms+=(p.at+p.ms-at);
  });
  if(ST.paused&&typeof ST.pausedAt==='number'&&at>ST.pausedAt)ms-=(at-ST.pausedAt);
  return Math.max(0,Math.floor(ms/1000));
}
// Last 5 seconds: a beep + vibration every second; at zero a triple-beep
// alarm with a long vibration pattern, plus a notification if backgrounded.
function startRestCountdown(){clearInterval(ST.rt);if(ST.paused||!ST.restEnd)return;ST.rt=setInterval(()=>{if(ST.paused||!ST.restEnd)return;ST.rs=Math.max(0,Math.round((ST.restEnd-Date.now())/1000));updT();if(ST.rs>=1&&ST.rs<=5){beep(880,.15);vib(100);}if(ST.rs<=0){clearInterval(ST.rt);finalRestAlert();endRest(true);}},1000);}
function finalRestAlert(missed){beep(1320,.28);setTimeout(()=>beep(1320,.28),350);setTimeout(()=>beep(1760,.4),700);vib([300,120,300,120,600]);notifyRestDone(missed);}
// Background rest notification (best effort): fires via the service worker
// when the timer ends while the tab/app is hidden. Android PWAs get a real
// notification while still backgrounded; iOS suspends PWA timers entirely, so
// there the alert lands the moment the app is reopened — the visibilitychange
// reconcile below passes missed=true so the notification still fires even
// though document.hidden has already flipped back to false by then.
function notifyRestDone(missed){
  if(isNative())return;
  if(!missed&&!document.hidden)return;
  if(!('Notification' in window)||Notification.permission!=='granted')return;
  if(!navigator.serviceWorker)return;
  navigator.serviceWorker.ready.then(reg=>reg.showNotification(t('rest_notification_title'),{body:t('rest_notification_body'),tag:'gp-rest',icon:'images/branding/apple-touch-icon.png',badge:'images/branding/favicon-32.png',vibrate:[300,120,300,120,600]})).catch(()=>{});
}
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&!ST.paused&&ST.restEnd&&ST.rt){
    ST.rs=Math.max(0,Math.round((ST.restEnd-Date.now())/1000));updT();
    if(ST.rs<=0){clearInterval(ST.rt);ensureAudio();finalRestAlert(true);endRest(true);}
  }
});
function endRest(natural){try{if(typeof psBeforeEndRest==='function')psBeforeEndRest();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}disarmRestAudioKick();const isLastSet=ST.restInfo&&ST.restInfo.isLastSet;const ssReturn=ST.restInfo?ST.restInfo.ssReturn:null;if(natural&&ST.restInfo&&ST.restEnd){ST.restExpired={setU:ST.restInfo.setU||null,startedAt:ST.restInfo.startedAt!=null?ST.restInfo.startedAt:null,end:ST.restEnd,total:ST.restTotal||0,isLastSet:!!isLastSet,ssReturn:ssReturn!=null?ssReturn:null,exi:ST.sd&&ST.sd[ST.exi]?ST.sd[ST.exi].u:null};}else{ST.restExpired=null;}ST.restEnd=null;ST.restInfo=null;const inSession=!!(gid('s-session')&&gid('s-session').classList.contains('active'));if(inSession){if(ssReturn!=null){const ri=sdIndexById(ssReturn);if(ri>=0){if(ri!==ST.exi)finishRunningHold();ST.exi=ri;ST.noteEditIdx=null;ST.woScreen='wo';saveInProgress();return;}}const pending=typeof pendingRatings==='function'?pendingRatings(ST.exi):[];if(pending.length){ST.restRated=false;ST.manualFeelId=null;ST.woScreen='exfeel';saveInProgress();return;}const curHasWork=ST.sd&&ST.sd[ST.exi]&&typeof hasWorkLeft==='function'?hasWorkLeft(ST.sd[ST.exi]):false;const grp=woGroup(ST.exi);const grpHasWork=grp&&typeof grpHasWorkLeft==='function'?grpHasWorkLeft(grp):curHasWork;if(isLastSet&&!grpHasWork){ST.restRated=false;const nextIdx=(grp?grp.end:ST.exi)+1;if(nextIdx!==ST.exi)finishRunningHold();if(nextIdx<ST.sd.length){ST.exi=nextIdx;ST.noteEditIdx=null;ST.woScreen='wo';}else{ST.woScreen='feel';if(typeof clearHoldTimer==='function')clearHoldTimer();clearInterval(ST.et);clearInterval(ST.rt);ST.pendingRec=buildRec();releaseWakeLock();healthSyncTrigger('end');}}else{ST.woScreen='wo';}saveInProgress();return;}saveInProgress();if(ssReturn!=null){const ri=sdIndexById(ssReturn);if(ri>=0){goToExercise(ri);return;}}const pending=typeof pendingRatings==='function'?pendingRatings(ST.exi):[];if(pending.length){ST.restRated=false;showExFeelFor(pending[0],false);return;}const curHasWork=ST.sd&&ST.sd[ST.exi]&&typeof hasWorkLeft==='function'?hasWorkLeft(ST.sd[ST.exi]):false;const grp=woGroup(ST.exi);const grpHasWork=grp&&typeof grpHasWorkLeft==='function'?grpHasWorkLeft(grp):curHasWork;if(isLastSet&&!grpHasWork){ST.restRated=false;goToExercise((grp?grp.end:ST.exi)+1);}else{ss('wo');renderEx();}}
function accentColor(){document.documentElement.style.setProperty('--accent','#C6F24E');document.documentElement.style.setProperty('--accent-ink','#0C1512');const tc=document.querySelector('meta[name="theme-color"]');if(tc)tc.content='#0C1512';}

// ═══ Accessible names that static markup can't carry on its own ═══
// A <label> sitting directly before its field is tied to it, and each on/off
// toggle becomes a switch named by its row's title and kept in step with its
// "on" class (the settings code only flips the class).
function syncRadioGroups(){
  document.querySelectorAll('[role="radiogroup"]').forEach(grp=>{
    const radios=Array.prototype.slice.call(grp.querySelectorAll('[role="radio"]'));
    const hasOn=radios.some(r=>r.classList.contains('on'));
    radios.forEach((r,i)=>{
      const on=r.classList.contains('on');
      r.setAttribute('aria-checked',String(on));
      r.setAttribute('tabindex',(on||(!hasOn&&i===0))?'0':'-1');
    });
  });
}
function linkA11y(){
  document.querySelectorAll('label:not([for])').forEach(l=>{const c=l.nextElementSibling;if(c&&/^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName)&&c.id)l.setAttribute('for',c.id);});
  document.querySelectorAll('.toggle').forEach(b=>{
    const row=b.closest('.toggle-row'),lab=row&&row.querySelector('[data-i18n]');
    if(lab&&b.id){lab.id=lab.id||'tl-'+b.id;b.setAttribute('aria-labelledby',lab.id);}
    b.setAttribute('role','switch');b.setAttribute('aria-checked',String(b.classList.contains('on')));
  });
  syncRadioGroups();
}
linkA11y();
new MutationObserver(ms=>ms.forEach(m=>{
  const n=m.target;
  if(!n.classList)return;
  if(n.classList.contains('toggle'))n.setAttribute('aria-checked',String(n.classList.contains('on')));
  if(n.getAttribute&&n.getAttribute('role')==='radio'){
    const on=n.classList.contains('on');
    n.setAttribute('aria-checked',String(on));
    if(on){const grp=n.closest('[role="radiogroup"]');if(grp)grp.querySelectorAll('[role="radio"]').forEach(r=>r.setAttribute('tabindex',r===n?'0':'-1'));}
  }
  if(n.classList.contains('chip-tog'))n.setAttribute('aria-pressed',String(n.classList.contains('on')));
})).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class']});
