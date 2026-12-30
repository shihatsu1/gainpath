// GainPath: the CFG/ST state and load()
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
// ═══ STATE ═══
let CFG={name:'',firstName:'',lastName:'',lang:'en',sex:'male',bw:75,ht:175,bf:null,unit:'kg',exp:'intermediate',goal:'definition',split:'pplul',freq:5,lastWorkout:'',warmup:true,wuReps:12,prefReps:10,prefRepsChangedAt:null,prefRest:90,prefSets:3,startingWeights:'ai',keyLifts:{},setup:false,customDays:{},dayLinks:{},dayPlan:{},customProgram:null,restSound:true,darkMode:false,wuSteps:1,setStyle:'straight',
  customExercises:[],deletedCustom:[],gymPlates:{},dumbbellInc:null,dumbbellMax:null,gymNudgeDismissed:false,
  restDays:[],restWeeks:[],
  wakeLock:false,
  healthSync:false,healthSyncStartShortcut:'GainPath Start Workout',healthSyncEndShortcut:'GainPath End Workout',
  healthSave:false,healthSince:0,healthMetricsAsked:false,healthBody:false,watchOn:false,
  leadEmail:'',leadSubmitted:false,
  lastSeenVersion:'0',tutorialSeen:false,badgesIntroSeen:false,badgeRoster:0,
  exportedAtHistoryLen:0,backupNudgeDismissedAtLen:0,
  syncDismiss:{},deloadActive:false,deloadDk:null,
  deloadDismissedAtLen:-99};
let _ST_EXI=0;
let ST={day:null,wid:null,watchDone:null,endedHoldIds:[],get exi(){return _ST_EXI;},set exi(v){if(v!==_ST_EXI&&typeof finishRunningHold==='function'){const next=Array.isArray(ST.sd)?ST.sd[v]:null;if(!(HOLD_ITEM_U&&next&&next.u===HOLD_ITEM_U))finishRunningHold();}_ST_EXI=v;},sd:[],rt:null,rs:90,restTotal:90,et:null,es:0,t0:null,paused:false,pauses:[],pausedAt:null,restExpired:null,history:[],prs:{},badges:{},mw:{},chart:null,pendingRec:null,mwQueue:[],mwCurrent:null,fswPending:false,restEnd:null,restInfo:null,editDay:null,editList:[],swapIdx:null,swapPart:null,swapSearch:'',calSeg:'cal',prSeg:'rec',bdgGrp:null,bdgIntroMsg:null,chSeg:'strength',chRange:'1m',bwMetric:'w',histAll:false,bwAll:false,editMid:false,editIncludeCurrent:false,editKeepBoundaryLink:false,plateIdx:null,bw:[],bwChart:null,manualFeelId:null,editProg:false,progDraft:null,restRated:false,calMonth:null,woScreen:null};
let HOLD_TIMER=null,HOLD_END_TIMER=null,HOLD_LAST_BEEP=null,HOLD_START=null,HOLD_IDX=null,HOLD_ITEM_U=null,HOLD_SET_U=null,HOLD_ID=null,HOLD_TARGET=null,HOLD_HELD_MS=0,HOLD_PAUSED=false,HOLD_ALERTED=false,HOLD_DEFERRED_WATCH=false,DE_EXPANDED=null;
function recordEndedHoldId(id){
  if(!id||typeof id!=='string')return;
  if(!Array.isArray(ST.endedHoldIds))ST.endedHoldIds=[];
  ST.endedHoldIds=ST.endedHoldIds.filter(x=>x!==id);
  ST.endedHoldIds.push(id);
  while(ST.endedHoldIds.length>20)ST.endedHoldIds.shift();
}
function holdTotalHeldMs(nowMs){
  const base=typeof HOLD_HELD_MS==='number'&&isFinite(HOLD_HELD_MS)&&HOLD_HELD_MS>0?HOLD_HELD_MS:0;
  const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:null;
  let total=base;
  if(!HOLD_PAUSED&&HOLD_START!==null){
    const paused=typeof ST!=='undefined'&&ST&&ST.paused&&typeof ST.pausedAt==='number';
    const now=paused?ST.pausedAt:(typeof nowMs==='number'&&isFinite(nowMs)?nowMs:Date.now());
    total+=Math.max(0,now-HOLD_START);
  }
  return target?Math.min(target*1000,total):total;
}
function holdHeldSecs(nowMs){
  return Math.max(0,Math.floor(holdTotalHeldMs(nowMs)/1000));
}
function holdRemainingSecs(nowMs){
  if(HOLD_START===null&&!HOLD_PAUSED)return 0;
  const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:null;
  const elapsedMs=holdTotalHeldMs(nowMs);
  if(target)return Math.max(0,Math.ceil((target*1000-elapsedMs)/1000));
  return Math.floor(elapsedMs/1000);
}
function clearHoldTimer(){
  if(typeof cancelHoldLogPress==='function')cancelHoldLogPress(false);
  clearInterval(HOLD_TIMER);clearTimeout(HOLD_END_TIMER);HOLD_TIMER=null;HOLD_END_TIMER=null;HOLD_LAST_BEEP=null;HOLD_IDX=null;HOLD_ITEM_U=null;HOLD_SET_U=null;HOLD_ID=null;HOLD_START=null;HOLD_TARGET=null;HOLD_HELD_MS=0;HOLD_PAUSED=false;HOLD_ALERTED=false;HOLD_DEFERRED_WATCH=false;
  if(typeof watchCancelDeferRetry==='function')watchCancelDeferRetry();
}
function startHoldTimerInterval(i){
  clearInterval(HOLD_TIMER);clearTimeout(HOLD_END_TIMER);HOLD_LAST_BEEP=null;
  if(ST.paused||HOLD_PAUSED||HOLD_START===null)return;
  const tick=()=>{
    if(HOLD_START===null||HOLD_PAUSED||ST.paused)return;
    const now=Date.now();
    const elapsedMs=holdTotalHeldMs(now);
    const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:null;
    const remain=holdRemainingSecs(now);
    const cur=ST.sd&&ST.sd[ST.exi];
    const idx=HOLD_ITEM_U?(cur&&cur.u===HOLD_ITEM_U?cur.sets.findIndex(s=>s.u===HOLD_SET_U):-1):i;
    const el=idx>=0?gid('hold-t-'+idx):null;if(el)el.textContent=fmt(remain);
    if(target){
      if(elapsedMs>=target*1000){
        if(HOLD_DEFERRED_WATCH)return;
        const base=typeof HOLD_HELD_MS==='number'&&isFinite(HOLD_HELD_MS)&&HOLD_HELD_MS>0?HOLD_HELD_MS:0;
        const endAt=HOLD_START+Math.max(0,target*1000-base);
        if(typeof completeRunningHold==='function')completeRunningHold(endAt);
        try{if(typeof watchWake==='function')watchWake();}catch(e){}
      }else if(remain>=1&&remain<=5&&HOLD_LAST_BEEP!==remain){
        HOLD_LAST_BEEP=remain;beep(880,.15);vib(100);
      }
    }
  };
  HOLD_TIMER=setInterval(tick,1000);
  const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:null;
  if(target){
    const base=typeof HOLD_HELD_MS==='number'&&isFinite(HOLD_HELD_MS)&&HOLD_HELD_MS>0?HOLD_HELD_MS:0;
    const leftMs=Math.max(0,HOLD_START+Math.max(0,target*1000-base)-Date.now());
    HOLD_END_TIMER=setTimeout(tick,leftMs);
  }
}
let wakeLockSentinel=null;
async function requestWakeLock(){
  if(!CFG.wakeLock||!('wakeLock' in navigator))return;
  try{wakeLockSentinel=await navigator.wakeLock.request('screen');}catch(e){}
}
function releaseWakeLock(){
  if(wakeLockSentinel){wakeLockSentinel.release().catch(()=>{});wakeLockSentinel=null;}
}
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible'&&ST.day&&CFG.wakeLock&&!wakeLockSentinel)requestWakeLock();
  // Left open overnight, Home would still say yesterday's deload is on.
  if(document.visibilityState==='visible'&&!deloadOn()&&document.querySelector('#prt-h [onclick="endDeload()"]'))renderHomeBanners();
  if(document.visibilityState==='visible'&&!ST.paused&&!HOLD_PAUSED&&!HOLD_DEFERRED_WATCH&&(HOLD_IDX!==null||HOLD_ITEM_U!==null)&&HOLD_TARGET&&HOLD_START!==null&&holdTotalHeldMs(Date.now())>=HOLD_TARGET*1000){
    const base=typeof HOLD_HELD_MS==='number'&&isFinite(HOLD_HELD_MS)&&HOLD_HELD_MS>0?HOLD_HELD_MS:0;
    const endAt=HOLD_START+Math.max(0,HOLD_TARGET*1000-base);
    if(typeof completeRunningHold==='function')completeRunningHold(endAt);
    try{if(typeof watchWake==='function')watchWake();}catch(e){}
  }
  if(document.visibilityState==='visible'){try{if(typeof watchWake==='function')watchWake();}catch(e){}try{if(typeof healthBodySync==='function')healthBodySync('active');}catch(e){}}
});

// ═══ APPLE WATCH SYNC (via Shortcuts — GainPath has no direct HealthKit access) ═══
function healthSyncTrigger(phase){
  if(isNative()||!CFG.healthSync)return;
  const name=phase==='start'?CFG.healthSyncStartShortcut:CFG.healthSyncEndShortcut;
  if(!name)return;
  openShortcut('shortcuts://run-shortcut?name='+encodeURIComponent(name));
}
function openShortcut(u){try{location.href=u;}catch(e){}}
// ═══ APPLE HEALTH (iPhone app only, write-only, optional) ═══
function healthPost(payload){
  try{
    if(typeof window.gpHealthPost==='function'){
      return Promise.resolve(window.gpHealthPost(payload)).catch(()=>null);
    }
    const h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.gpHealth;
    if(!h||typeof h.postMessage!=='function')return Promise.resolve(null);
    const r=h.postMessage(payload);
    return Promise.resolve(r).catch(()=>null);
  }catch(e){return Promise.resolve(null);}
}
// The app can be closed between saving a workout and handing it to Health. Offer the last few again at
// launch: native code ignores those it already has. Only workouts finished since the switch was turned on.
function healthResend(){
  if(!isNative())return;
  return healthPost({action:'status',enabled:!!CFG.healthSave}).then(()=>{
    if(!CFG.healthSave)return;
    ST.history.filter(h=>h&&h.fin>=(CFG.healthSince||Infinity)&&h.fin-h.cid<=432e5&&Date.now()-h.fin<7*864e5).slice(-5).forEach(healthSaveWorkout);
  });
}
function healthSaveWorkout(rec){
  try{
    if(!isNative()||!CFG.healthSave||!rec)return;
    const hasDone=(rec.exercises||[]).some(e=>(e.sets||[]).some(s=>s&&s.done));
    if(!hasDone)return;
    const cid=rec.cid,start=rec.cid,end=rec.fin;
    if(typeof cid!=='number'||typeof end!=='number'||!isFinite(cid)||!isFinite(end))return;
    healthPost({action:'save',cid,start,end});
  }catch(e){}
}
// Live read from Apple Health for a workout's start..end period; never stored by GainPath.
async function healthMetrics(rec){
  try{
    if(!isNative()||(!CFG.healthSave&&!CFG.watchOn)||!rec)return null;
    const start=rec.cid,end=rec.fin;
    if(typeof start!=='number'||typeof end!=='number'||!isFinite(start)||!isFinite(end)||end<=start)return null;
    const m=await healthPost({action:'metrics',start,end});
    if(!m||typeof m!=='object')return null;
    const norm=v=>(typeof v==='number'&&isFinite(v)&&v>0)?v:null;
    return{kcal:norm(m.kcal),hrAvg:norm(m.hrAvg),hrMax:norm(m.hrMax)};
  }catch(e){return null;}
}
function formatHealthMetrics(m){
  if(!m)return '';
  const parts=[];
  if(typeof m.hrAvg==='number'&&isFinite(m.hrAvg)&&m.hrAvg>0)parts.push(t('health_metric_hr_avg').replace('{n}',String(Math.round(m.hrAvg))));
  if(typeof m.hrMax==='number'&&isFinite(m.hrMax)&&m.hrMax>0)parts.push(t('health_metric_hr_max').replace('{n}',String(Math.round(m.hrMax))));
  if(typeof m.kcal==='number'&&isFinite(m.kcal)&&m.kcal>0)parts.push(t('health_metric_kcal').replace('{n}',String(Math.round(m.kcal))));
  return parts.join(', ');
}
let OB={firstName:'',lang:'en',sex:'',unit:'kg',exp:'',freq:0,split:'',keyLifts:{},step:1};
const OB_STEPS=3;

// A key that can't be parsed (or has the wrong shape) is recorded in LOAD_BAD
// with its raw text, the app runs on defaults for that key only, and lsSave()
// refuses to write it — so a damaged original is never replaced by defaults.
// Boot shows the recovery sheet (showLoadRecovery) for any key listed here.
const LOAD_BAD={};
let WIP_BAD=false;
const isPlainObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
// A finished session the rest of the app can iterate without throwing. One bad
// record sends the whole gp_h to the recovery sheet; nothing is dropped silently.
const validSession=h=>isPlainObj(h)&&Array.isArray(h.exercises)&&h.exercises.every(e=>isPlainObj(e)&&typeof e.name==='string'&&(e.sets===undefined||(Array.isArray(e.sets)&&e.sets.every(isPlainObj))));
// An in-progress workout restoreInProgress() can resume: sd has the exercise
// exi points at, and the pending record (if any) is a whole session.
const validWip=w=>isPlainObj(w)&&(!w.day||(Array.isArray(w.sd)&&Number.isInteger(w.exi)&&w.exi>=0&&w.exi<w.sd.length&&w.sd.every(x=>isPlainObj(x)&&isPlainObj(x.ex)&&typeof x.ex.name==='string'&&Array.isArray(x.sets))))&&(!w.editDay||w.editList===undefined||Array.isArray(w.editList))&&(w.pendingRec==null||validSession(w.pendingRec));
const LOAD_SHAPE={gp_cfg:isPlainObj,gp_h:a=>Array.isArray(a)&&a.every(validSession),gp_p:isPlainObj,gp_mw:isPlainObj,gp_bw:Array.isArray};
function loadKey(k,def,ok){
  let raw=null;try{raw=localStorage.getItem(k);}catch(e){return def;}
  if(raw===null||raw==='')return def;
  try{const v=JSON.parse(raw);if(ok(v))return v;}catch(e){}
  LOAD_BAD[k]=raw;return def;
}
// Stored or restored settings are data from outside the code: values that are
// later written into markup or looked up as keys are held to their known form
// here, once, for load() and applyBackup() alike (audit 2026-11-10, G2–G4).
function tidyCFG(){
  if(CFG.unit!=='lbs')CFG.unit='kg';
  const p=CFG.customProgram;
  if(p&&Array.isArray(p.days))p.days.forEach(d=>{if(!/^#[0-9a-f]{6}$/i.test(d.color))delete d.color;if(!/^ti-[a-z0-9-]+$/.test(d.icon))delete d.icon;});
  ['customExercises','deletedCustom'].forEach(k=>{if(!Array.isArray(CFG[k]))CFG[k]=[];CFG[k].forEach(e=>{if(!MG_LIST.includes(e.mg))e.mg='core';if(!EQUIP_OPTS.some(o=>o[0]===e.equip))e.equip='other';});});
}
function load(){
  const c=loadKey('gp_cfg',null,LOAD_SHAPE.gp_cfg);if(c)CFG=Object.assign(CFG,c);
  ST.history=loadKey('gp_h',[],LOAD_SHAPE.gp_h);ST.prs=loadKey('gp_p',{},LOAD_SHAPE.gp_p);ST.mw=loadKey('gp_mw',{},LOAD_SHAPE.gp_mw);ST.bw=loadKey('gp_bw',[],LOAD_SHAPE.gp_bw);
  try{tidyCFG();syncProgramMeta();migrateDkTz();migrateDumbbellInc();migrateName(c);migrateMW();if(migrateExNames()){recomputePRs();saveCFG();saveData();}mergeCustomExercises();syncBW(true);}
  catch(e){console.warn('[GainPath] startup migration stopped:',e&&e.message);}
}
// One-time migration: CFG.name used to be a single field; split it into
// firstName/lastName on first load so the greeting can address just the first name.
function migrateName(raw){
  const src=raw||CFG;
  const name=typeof src.name==='string'?src.name.trim():'';
  const first=typeof src.firstName==='string'?src.firstName.trim():'';
  const last=typeof src.lastName==='string'?src.lastName.trim():'';
  if(name&&!first&&!last){
    const parts=name.split(/\s+/);CFG.firstName=parts[0]||'';CFG.lastName=parts.slice(1).join(' ');
  }
}
function updateFullName(){CFG.name=(CFG.firstName+' '+CFG.lastName).trim();}
