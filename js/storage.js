// GainPath: migrations, saving, the IndexedDB mirror and in-progress workouts
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
// One-time migration: old uniform dumbbellInc/dumbbellMax settings become an
// explicit list of owned weights, since real racks aren't a uniform step
// (e.g. 1kg jumps below 10kg, 2.5kg jumps above) and a single increment can't
// represent that.
function migrateDumbbellInc(){
  if(CFG.gymDumbbells!==undefined)return;
  CFG.gymDumbbells=[];
  if(CFG.dumbbellInc>0){
    const max=CFG.dumbbellMax>0?CFG.dumbbellMax:(CFG.unit==='kg'?50:120);
    for(let w=CFG.dumbbellInc;w<=max+1e-6;w+=CFG.dumbbellInc)CFG.gymDumbbells.push(Math.round(w*100)/100);
  }
}
function mergeCustomExercises(){
  EXPOOL={};EXPOOL_BY_MG={};
  buildExercisePool();
  (CFG.customExercises||[]).forEach(ex=>{EXPOOL[ex.name]=Object.assign(ex,{custom:true});});
  EXPOOL_BY_MG={};Object.values(EXPOOL).forEach(ex=>{(EXPOOL_BY_MG[ex.mg]=EXPOOL_BY_MG[ex.mg]||[]).push(ex);});
  Object.values(EXPOOL_BY_MG).forEach(list=>list.sort(equipSort));
}
// One-time repair: dk/mk used to be derived via toISOString() (UTC), so sessions
// logged before 08:00 in UTC+ timezones were stamped with the previous day's key.
// The human-readable `date` field was always local — recompute dk/mk from it.
function migrateDkTz(){
  let chg=false;
  ST.history.forEach(h=>{
    if(!h||!h.date)return;
    const d=new Date(h.date);
    if(isNaN(d))return;
    const k=dkey(d);
    if(h.dk!==k||h.mk!==mkey(d)){h.dk=k;h.mk=mkey(d);chg=true;}
  });
  if(chg)saveData();
}
// A failed save used to be swallowed silently (catch(e){}), so a full or
// blocked storage lost workouts without a word. Now any failure raises a
// fixed alert on every screen until a later save succeeds; Back up works from
// memory, so the data can still be rescued.
// Each store (cfg / data / wip / lock) fails and recovers on its own, so a
// successful settings save can't hide an unsaved workout: the alert stays up
// until every group is clean. SAVE_FAILED is the derived "any group failed".
let SAVE_FAILED=false,STORAGE_PERSISTED=null;const SAVE_FAILS={};
function saveAlertText(){return SAVE_FAILS.lock?t('lr_alert'):t('save_alert');}
function saveFailed(g){
  SAVE_FAILS[g||'data']=true;SAVE_FAILED=true;const el=gid('save-alert');if(!el)return;
  el.innerHTML='<i class="ti ti-alert-triangle" aria-hidden="true" style="font-size:18px;flex-shrink:0"></i><div style="flex:1">'+saveAlertText()+'</div><button class="bp" style="padding:8px 12px;font-size:13px;flex-shrink:0" onclick="exportData()">'+t('save_alert_btn')+'</button>';
  el.style.display='flex';
  try{if(typeof psPause==='function')psPause();}catch(e){}
}
function saveOK(g){
  delete SAVE_FAILS[g||'data'];SAVE_FAILED=Object.keys(SAVE_FAILS).length>0;
  if(SAVE_FAILED){retryFailed(g);return;}const el=gid('save-alert');if(el)el.style.display='none';
}
// Storage that works for one write usually works for all: when a save succeeds,
// the other stores that failed earlier are written again from memory. A store
// that still can't be written keeps the alert up.
let RETRYING=false;
function retryFailed(except){
  if(RETRYING)return;RETRYING=true;
  try{if(except!=='cfg'&&SAVE_FAILS.cfg)saveCFG();if(except!=='data'&&SAVE_FAILS.data)saveData();if(except!=='wip'&&SAVE_FAILS.wip)saveInProgress();}
  finally{RETRYING=false;}
}
// A key whose stored value couldn't be read (see load()) is never written: the
// unreadable original stays on disk until the user recovers or starts fresh.
// Several tabs share one localStorage. rev_gp counts saves of the five user-data keys; a tab
// that last saw an older number is stale and must not write over what another tab saved.
// (Not a gp_* key: the IndexedDB mirror, backups and recovery copy only gp_* keys.)
const REV_KEYS={gp_cfg:1,gp_h:1,gp_p:1,gp_mw:1,gp_bw:1};
function curRev(){try{return+localStorage.getItem('rev_gp')||0;}catch(e){return 0;}}
let MY_REV=curRev();
function gpSetItem(k,v){
  try{localStorage.setItem(k,v);return;}
  catch(e){
    let hasPs=false;
    try{hasPs=localStorage.getItem('ps_game')!==null;}catch(_){}
    if(!hasPs)throw e;
    try{localStorage.removeItem('ps_game');}catch(_){}
    try{if(typeof psDisableSave==='function')psDisableSave(true);}catch(_){}
    localStorage.setItem(k,v);
  }
}
function showStale(){try{if(typeof psDisableSave==='function')psDisableSave();}catch(e){}const el=gid('stale-tab');if(!el||el.style.display==='block')return;el.style.display='block';modalOpen('stale-tab',null,{escape:false});}
window.addEventListener('storage',e=>{if(e.storageArea!==localStorage)return;if(e.key===null||(e.key==='rev_gp'&&(+e.newValue||0)!==MY_REV)||(e.key==='gp_cfg'&&e.newValue===null))showStale();});
function lsSave(k,v){
  if(LOAD_BAD[k]!==undefined)throw new Error('locked: '+k+' is unreadable');
  if(RESTORE_STUCK&&REV_KEYS[k])throw new Error('locked: an unfinished restore could not be undone');
  if(REV_KEYS[k]&&curRev()!==MY_REV){showStale();throw new Error('stale: another tab saved newer data');}
  // The revision goes first: if it can't be recorded nothing is written, and if the data write then fails
  // the only effect is that other tabs reload once. Never the reverse (data saved, no revision, silent overwrite).
  if(REV_KEYS[k]){const n=curRev()+1;gpSetItem('rev_gp',String(n));MY_REV=n;}
  gpSetItem(k,v);
  idbMirror(k,v);
}
function saveCFG(){try{lsSave('gp_cfg',JSON.stringify(CFG));saveOK('cfg');return true;}catch(e){saveFailed(LOAD_BAD.gp_cfg!==undefined?'lock':'cfg');return false;}}
function saveData(){
  try{lsSave('gp_h',JSON.stringify(ST.history));lsSave('gp_p',JSON.stringify(ST.prs));lsSave('gp_mw',JSON.stringify(ST.mw));lsSave('gp_bw',JSON.stringify(ST.bw));saveOK('data');}
  catch(e){saveFailed(Object.keys(LOAD_BAD).length?'lock':'data');return false;}
  settlePendingDone();return true;
}
// A finished workout whose history write failed is parked in gp_done (and stays
// in gp_wip) until history is saved; the cid (workout start time) makes every
// retry idempotent. Runs at boot and after any later successful saveData().
function hasCid(cid){return cid!=null&&ST.history.some(h=>h&&h.cid===cid);}
// Transport metadata stays on pending work, never on history records.
function historyRecord(rec){const out={...rec};delete out.unit;delete out.deload;delete out.wid;delete out.kcal;delete out.watchMap;delete out.watchItemMap;delete out.endedHoldIds;return out;}
function readDoneRecords(){
  let raw=null;try{raw=localStorage.getItem('gp_done');}catch(e){return{ok:true,list:[]};}
  if(!raw)return{ok:true,list:[]};
  let parsed=null;try{parsed=JSON.parse(raw);}catch(e){return{ok:false,list:[]};}
  const list=Array.isArray(parsed)?parsed:[parsed];
  if(!list.length||!list.every(validSession))return{ok:false,list:[]};
  return{ok:true,list};
}
function parkDoneRecord(rec){
  const cur=readDoneRecords();
  if(!cur.ok)return false;
  const list=cur.list.slice();
  const idx=rec.cid!=null?list.findIndex(r=>r&&r.cid===rec.cid):-1;
  if(idx>=0)list[idx]=rec;else list.push(rec);
  gpSetItem('gp_done',list.length===1?JSON.stringify(list[0]):JSON.stringify(list));
  return true;
}
function completeDeload(rec){
  let chg=false,deload=false;
  (rec.exercises||[]).forEach(e=>{
    if(!(e.sets||[]).some(s=>s.done&&s.t!=='w'))return;
    if(!isMobility(exerciseMeta(e.name))&&(e.deload||rec.deload))deload=true;
    if(CFG.syncDismiss&&CFG.syncDismiss[e.name]!==undefined){delete CFG.syncDismiss[e.name];chg=true;}
  });
  if(deload){CFG.deloadDk=rec.dk;CFG.deloadDismissedAtLen=ST.history.length;chg=true;}
  if(chg)saveCFG();
}
let SETTLING=false;
function settlePendingDone(){
  if(SETTLING)return;SETTLING=true;
  try{
    let wip=null;
    const doneRes=readDoneRecords();
    // A parked record that isn't a whole session is left where it is, untouched.
    if(!doneRes.ok)return false;
    const doneList=doneRes.list;
    try{wip=JSON.parse(localStorage.getItem('gp_wip')||'null');}catch(e){}
    if(doneList.length){
      const addedRecs=[];
      doneList.forEach(done=>{
        convertUnfinishedWeights(done.exercises,done.unit,CFG.unit);done.unit=CFG.unit;
        if(!hasCid(done.cid)){
          const rec=historyRecord(done);
          ST.history.push(rec);
          addedRecs.push(rec);
        }
      });
      recomputePRs();recomputeBadges();
      // An in-memory cid may be from a failed write: re-save even on a retry.
      if(!saveData()){
        if(addedRecs.length)ST.history=ST.history.filter(h=>addedRecs.indexOf(h)===-1);
        recomputePRs();recomputeBadges();return false;
      }
      doneList.forEach(done=>completeDeload(done));
      try{localStorage.removeItem('gp_done');}catch(e){}
      doneList.forEach(done=>{
        try{if(typeof watchOnFinishSaved==='function')watchOnFinishSaved(done);}catch(e){}
        healthSaveWorkout(done);
      });
      if(wip){
        const match=doneList.some(done=>(done.wid&&wip.wid)?done.wid===wip.wid:(done.cid!=null&&wip.pendingRec&&wip.pendingRec.cid===done.cid));
        if(match){clearInProgress();wip=null;}
      }
    }
    const pid=wip&&wip.pendingRec?wip.pendingRec.cid:null;
    if(pid!=null&&hasCid(pid))clearInProgress();
    return true;
  }finally{SETTLING=false;}
}
// ═══ INDEXEDDB MIRROR — every save also lands in IndexedDB ('gainpath' db) ═══
// localStorage stays the copy the app reads (synchronously, at boot). IndexedDB
// is a verified second copy with far more room:
//  1. First run: a full snapshot of every gp_* key goes to the `backups` store
//     (key IDB_BACKUP_KEY; kept at least two releases, nothing deletes it yet).
//  2. All gp_* keys are copied into `kv` in ONE transaction (all or nothing),
//     read back and compared value by value, and gp_h session by session.
//     Only a full match writes meta.migration={state:'verified'}; until then
//     nothing is mirrored and it simply re-runs next launch (safe to repeat,
//     safe if interrupted). A mismatch records state:'failed' + the reason,
//     logs it, and leaves localStorage exactly as it was.
//  3. After that, every localStorage save is mirrored (lsSave → idbMirror).
//  4. IndexedDB is only ever *read* if localStorage has lost the profile
//     (no gp_cfg) while a verified mirror still has a set-up one: the mirror
//     is written back and the app reloads once. resetApp() clears both, so a
//     deliberate erase stays erased.
const IDB_NAME='gainpath',IDB_BACKUP_KEY='pre-idb-2.9.0';
let IDB=null,IDB_READY=false;const IDB_PENDING={};
function idbReq(r){return new Promise((res,rej)=>{r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
function idbTx(stores,mode,fn){return new Promise((res,rej)=>{const tx=IDB.transaction(stores,mode);let out;Promise.resolve(fn(tx)).then(v=>{out=v;});tx.oncomplete=()=>res(out);tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('aborted'));});}
function idbOpen(){return new Promise((res,rej)=>{const r=window.indexedDB.open(IDB_NAME,1);r.onupgradeneeded=()=>{const d=r.result;['kv','meta','backups'].forEach(n=>{if(!d.objectStoreNames.contains(n))d.createObjectStore(n);});};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);r.onblocked=()=>rej(new Error('blocked'));});}
function lsSnapshot(){const o={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.indexOf('gp_')===0)o[k]=localStorage.getItem(k);}return o;}
// The mirror is a second copy, so a failed mirror write is reported as a
// degraded mirror (Reports & backup), never as a failed save: localStorage,
// the copy the app reads, did save.
let MIRROR_DEGRADED=false;
function mirrorBad(e){if(!MIRROR_DEGRADED){MIRROR_DEGRADED=true;console.warn('[GainPath] IndexedDB mirror write failed; the second copy is not up to date:',e&&e.message);if(typeof renderBackupStatus==='function')renderBackupStatus();}}
function mirrorTx(fn){try{const tx=IDB.transaction('kv','readwrite');fn(tx.objectStore('kv'));tx.onabort=tx.onerror=()=>mirrorBad(tx.error);}catch(e){mirrorBad(e);}}
function idbMirror(k,v){if(!IDB_READY){IDB_PENDING[k]=v;return;}mirrorTx(st=>st.put(v,k));}
function idbMirrorDelete(k){if(!IDB_READY){IDB_PENDING[k]=null;return;}mirrorTx(st=>st.delete(k));}
// Pure comparison, so the rules are testable: every snapshot key must be in
// the mirror with the identical string, and gp_h must match session by session.
function idbVerify(snap,kv){
  for(const k of Object.keys(snap)){
    if(kv[k]!==snap[k]){
      if(k==='gp_h'){let a,b;try{a=JSON.parse(snap[k]);b=JSON.parse(kv[k]);}catch(e){return 'gp_h unreadable in mirror';}
        if(!Array.isArray(b)||a.length!==b.length)return 'gp_h has '+(Array.isArray(b)?b.length:'no')+' sessions, expected '+a.length;
        for(let i=0;i<a.length;i++)if(JSON.stringify(a[i])!==JSON.stringify(b[i]))return 'gp_h session '+i+' differs';}
      return k+' differs';
    }
  }
  return null;
}
async function idbInit(){
  if(!window.indexedDB)return;
  try{
    IDB=await idbOpen();
    let mig=await idbTx('meta','readonly',tx=>idbReq(tx.objectStore('meta').get('migration')));
    if(!mig||mig.state!=='verified'){
      const snap=lsSnapshot();
      const hasBackup=await idbTx('backups','readonly',tx=>idbReq(tx.objectStore('backups').getKey(IDB_BACKUP_KEY)));
      if(hasBackup===undefined)await idbTx('backups','readwrite',tx=>{tx.objectStore('backups').put({at:new Date().toISOString(),version:APP_VERSION,data:snap},IDB_BACKUP_KEY);});
      await idbTx('kv','readwrite',tx=>{const st=tx.objectStore('kv');Object.keys(snap).forEach(k=>st.put(snap[k],k));});
      const kv={};await idbTx('kv','readonly',tx=>Promise.all(Object.keys(snap).map(k=>idbReq(tx.objectStore('kv').get(k)).then(v=>{kv[k]=v;}))));
      const why=idbVerify(snap,kv);
      mig=why?{state:'failed',reason:why,at:new Date().toISOString(),version:APP_VERSION}:{state:'verified',at:new Date().toISOString(),version:APP_VERSION,keys:Object.keys(snap).length};
      await idbTx('meta','readwrite',tx=>{tx.objectStore('meta').put(mig,'migration');});
      if(why){console.warn('[GainPath] IndexedDB mirror not enabled, verification failed: '+why+'. Still using localStorage only.');IDB_ACTIVE_STATE=mig;return;}
    }
    IDB_ACTIVE_STATE=mig;
    if(await idbRecover())return;
    IDB_READY=true;
    Object.keys(IDB_PENDING).forEach(k=>{const v=IDB_PENDING[k];delete IDB_PENDING[k];if(v===null)idbMirrorDelete(k);else idbMirror(k,v);});
  }catch(e){console.warn('[GainPath] IndexedDB unavailable, using localStorage only:',e&&e.message);}
}
// A plan weight without a time (old app, old backup) applies once more from now.
function stampPlans(){
  let changed=false;const now=Date.now();
  Object.values(CFG.dayPlan||{}).forEach(plan=>Object.values(plan||{}).forEach(p=>{if(p&&p.w!==undefined&&p.wAt===undefined){p.wAt=now;changed=true;}}));
  return changed;
}
// Preserve the pre-load strings once, verify the durable copy, then change only
// additive plan timing and derived caches. No await separates verification from saves.
async function upgrade216(){
  const blocked=()=>curRev()!==MY_REV||RESTORE_STUCK||Object.keys(LOAD_BAD).length>0;
  // No saved profile (new user, or one still being recovered from the mirror):
  // snapshot nothing, so the real data can be on a later launch.
  if(blocked()||!UPGRADE216_RAW||!UPGRADE216_RAW.gp_cfg||!window.indexedDB)return false;
  let db=null;
  try{
    db=await idbOpen();if(blocked())return false;
    // Use this connection throughout: mirror recovery may also open the database.
    const txRun=(mode,fn)=>new Promise((res,rej)=>{
      const tx=db.transaction('backups',mode);let out;
      tx.oncomplete=()=>res(out);tx.onerror=tx.onabort=()=>rej(tx.error||new Error('aborted'));
      fn(tx.objectStore('backups'),v=>{out=v;});
    });
    const snap=await txRun('readwrite',(store,done)=>{
      const r=store.get('pre-2.16.0');r.onsuccess=()=>{
        const value=r.result;
        if(value!==undefined){done(value);return;}
        const entry={at:new Date().toISOString(),version:APP_VERSION,data:UPGRADE216_RAW};
        store.add(entry,'pre-2.16.0');done(entry);
      };
    });
    if(blocked())return false;
    const read=await txRun('readonly',(store,done)=>{const r=store.get('pre-2.16.0');r.onsuccess=()=>done(r.result);});
    if(blocked())return false;
    if(!snap||!snap.data||!read||JSON.stringify(snap)!==JSON.stringify(read))return false;
    const cfgChanged=stampPlans();
    const before=ST.prs;recomputePRs();recomputeBadges();
    const dataChanged=Object.keys(before).length!==Object.keys(ST.prs).length||Object.keys(ST.prs).some(n=>!before[n]||['w','r','date'].some(k=>before[n][k]!==ST.prs[n][k]));
    const cfgOK=!cfgChanged||saveCFG(),dataOK=!dataChanged||saveData();
    return cfgOK&&dataOK;
  }catch(e){return false;}
  finally{if(db)db.close();}
}
let IDB_ACTIVE_STATE=null;
async function idbRecover(){
  if(localStorage.getItem('gp_cfg'))return false;
  let flag=null;try{flag=window.sessionStorage.getItem('gp_idb_recovered');}catch(e){}
  if(flag)return false;
  const all={};await idbTx('kv','readonly',tx=>new Promise(res=>{const r=tx.objectStore('kv').openCursor();r.onsuccess=()=>{const c=r.result;if(!c)return res();all[c.key]=c.value;c.continue();};}));
  let cfg=null;try{cfg=JSON.parse(all.gp_cfg||'null');}catch(e){}
  if(!cfg||!cfg.setup)return false;
  // Write everything but gp_cfg first, then gp_cfg last: a partly written
  // profile must never look set up. If any write fails or doesn't read back,
  // undo what was written and stay on the current screen (no reload, no flag).
  const keys=Object.keys(all).filter(k=>k!=='gp_cfg').concat('gp_cfg'),before={};
  try{keys.forEach(k=>{before[k]=localStorage.getItem(k);});}catch(e){console.warn('[GainPath] could not snapshot localStorage before recovery:',e&&e.message);return false;}
  try{for(const k of keys){localStorage.setItem(k,all[k]);if(localStorage.getItem(k)!==all[k])throw new Error('read-back mismatch: '+k);}}
  catch(e){keys.forEach(k=>{try{if(before[k]===null)localStorage.removeItem(k);else if(localStorage.getItem(k)!==before[k])localStorage.setItem(k,before[k]);}catch(x){console.warn('[GainPath] could not roll back recovery for '+k,x);}});console.warn('[GainPath] could not restore from the IndexedDB mirror:',e&&e.message);return false;}
  try{window.sessionStorage.setItem('gp_idb_recovered','1');}catch(e){}
  console.warn('[GainPath] localStorage had lost your data; restored it from the IndexedDB mirror.');
  location.reload();return true;
}
// Offered by the recovery sheet when load() couldn't read a key: the verified
// mirror's copy of just those keys, if every one of them parses and has the
// right shape. Read-only; nothing is written until the user picks it.
async function idbMirrorCopies(){
  const bad=Object.keys(LOAD_BAD);if(!bad.length||!window.indexedDB)return null;
  try{
    if(!IDB)IDB=await idbOpen();
    const mig=await idbTx('meta','readonly',tx=>idbReq(tx.objectStore('meta').get('migration')));
    if(!mig||mig.state!=='verified')return null;
    const out={};
    await idbTx('kv','readonly',tx=>Promise.all(bad.map(k=>idbReq(tx.objectStore('kv').get(k)).then(v=>{out[k]=v;}))));
    for(const k of bad){let v;try{v=JSON.parse(out[k]);}catch(e){return null;}if(!(LOAD_SHAPE[k]&&LOAD_SHAPE[k](v)))return null;}
    return out;
  }catch(e){return null;}
}
// Reset only: also drops the pre-migration `backups` snapshot. A deliberate,
// confirmed erase must leave nothing behind; routine upgrades never call this.
// Resolves true only when the transaction completed.
async function idbErase(){
  if(!window.indexedDB)return true;
  try{if(!IDB)IDB=await idbOpen();await idbTx(['kv','meta','backups'],'readwrite',tx=>{['kv','meta','backups'].forEach(n=>tx.objectStore(n).clear());});return true;}
  catch(e){return false;}
}
async function idbClear(){try{if(!IDB)IDB=await idbOpen();await idbTx(['kv','meta'],'readwrite',tx=>{tx.objectStore('kv').clear();tx.objectStore('meta').clear();});}catch(e){}}
// The raw text of a gp_wip that isn't even an object: nothing is written at launch, it is
// copied aside only when something is about to replace or remove it.
let WIP_RAW=null;
function keepBadWip(){if(WIP_RAW===null)return;try{localStorage.setItem('gp_corrupt_gp_wip',WIP_RAW);}catch(e){}WIP_RAW=null;}
function saveInProgress(){
  if(typeof WATCH_SUPPRESS_SAVE!=='undefined'&&WATCH_SUPPRESS_SAVE)return;
  if(!ST.day&&!ST.editDay){saveOK('wip');return;}
  if(ST.day){if(typeof watchOn==='function'&&watchOn()&&typeof ensureWatchIds==='function')ensureWatchIds();else if(typeof ensureWorkoutItemIds==='function')ensureWorkoutItemIds();}
  const activeEl=document.querySelector('.screen.active');
  const screen=activeEl?activeEl.id.replace('s-',''):(ST.day?'wo':'dayedit');
  const wip={unit:CFG.unit,deload:ST.deload||false,day:ST.day,wid:ST.wid||null,watchDone:ST.watchDone||null,endedHoldIds:Array.isArray(ST.endedHoldIds)?ST.endedHoldIds.slice(-20):[],exi:ST.exi,sd:ST.sd,t0:ST.t0,paused:ST.paused||false,pauses:ST.pauses||[],pausedAt:ST.pausedAt!=null?ST.pausedAt:null,restExpired:ST.restExpired||null,es:ST.es,pendingRec:ST.pendingRec,mwQueue:ST.mwQueue,mwCurrent:ST.mwCurrent,restEnd:ST.restEnd||null,restTotal:ST.restTotal||null,restInfo:ST.restInfo||null,plateIdx:ST.plateIdx,manualFeelId:ST.manualFeelId||null,restRated:ST.restRated||false,woScreen:ST.woScreen||null,screen,ts:Date.now()};
  if(ST.editDay){wip.editDay=ST.editDay;wip.editList=ST.editList;wip.editMid=ST.editMid;wip.editIncludeCurrent=ST.editIncludeCurrent;wip.editKeepBoundaryLink=!!ST.editKeepBoundaryLink;wip.swapIdx=ST.swapIdx;wip.swapPart=ST.swapPart;wip.swapSearch=ST.swapSearch;wip.deExpanded=DE_EXPANDED;}
  if(HOLD_IDX!==null||HOLD_ITEM_U!==null){wip.holdIdx=HOLD_IDX;wip.holdItemU=HOLD_ITEM_U;wip.holdSetU=HOLD_SET_U;wip.holdId=HOLD_ID||null;wip.holdStart=HOLD_START;wip.holdTarget=HOLD_TARGET;wip.holdHeldMs=HOLD_HELD_MS||0;wip.holdPaused=!!HOLD_PAUSED;wip.holdAlerted=HOLD_ALERTED;}
  keepBadWip();
  try{lsSave('gp_wip',JSON.stringify(wip));saveOK('wip');}catch(e){saveFailed('wip');}
  try{if(ST.day&&typeof watchPush==='function')watchPush();}catch(e){}
}
function clearInProgress(){keepBadWip();try{localStorage.removeItem('gp_wip');}catch(e){}idbMirrorDelete('gp_wip');}
function restoreInProgress(){
  let wip=null;
  let raw=null;
  try{raw=localStorage.getItem('gp_wip');}catch(e){return false;}
  if(raw===null||raw==='')return false;
  let parseErr=false;
  try{wip=JSON.parse(raw);}catch(e){parseErr=true;wip=null;}
  if(parseErr||!isPlainObj(wip)){
    if(wip!==null||parseErr){WIP_BAD=true;WIP_RAW=raw;} // the text "null" is just no workout
    return false;
  }
  if(!wip.day&&!wip.editDay)return false;
  // A workout that can't be resumed is kept as raw text and the app starts
  // without one; gp_wip itself is left alone until the next workout replaces it.
  if(!validWip(wip)){
    WIP_BAD=true;
    try{localStorage.setItem('gp_corrupt_gp_wip',raw);}catch(e){}
    alert(t('wip_unreadable'));
    return false;
  }
  convertUnfinishedWeights((wip.sd||[]).concat(wip.editList||[]),wip.unit,CFG.unit);
  if(wip.pendingRec){convertUnfinishedWeights(wip.pendingRec.exercises,wip.pendingRec.unit||wip.unit,CFG.unit);wip.pendingRec.unit=CFG.unit;}
  // An in-progress workout saved before the v2.10 renames still carries old names.
  {const rn=exRenamer();renameExList(wip.sd,rn);renameExList(wip.editList,rn);if(wip.pendingRec)renameExList(wip.pendingRec.exercises,rn);if(Array.isArray(wip.mwQueue))wip.mwQueue=wip.mwQueue.map(rn);if(wip.mwCurrent)wip.mwCurrent=rn(wip.mwCurrent);}
  if(wip.day){
    requestWakeLock();
    ST.deload=wip.deload!==undefined?!!wip.deload:wip.sd.some(it=>it.deload);
    ST.day=wip.day;ST.wid=wip.wid||(typeof newWatchId==='function'?newWatchId():null);ST.watchDone=wip.watchDone||null;ST.endedHoldIds=Array.isArray(wip.endedHoldIds)?wip.endedHoldIds.filter(x=>typeof x==='string'&&x).slice(-20):[];ST.sd=wip.sd;ST.exi=wip.exi;ST.t0=wip.t0;ST.pendingRec=wip.pendingRec;
    ST.mwQueue=wip.mwQueue||[];ST.mwCurrent=wip.mwCurrent||null;
    // Finish any machine-weight prompt whose value was already saved before an interruption.
    {
      const pendingMW=[];
      if(ST.mwCurrent)pendingMW.push(ST.mwCurrent);
      (ST.mwQueue||[]).forEach(q=>{if(q)pendingMW.push(q);});
      const knownKeys=[...new Set(pendingMW.map(mwKey).filter(mk=>mk&&ST.mw[mk]!==undefined))];
      if(knownKeys.length){
        knownKeys.forEach(mk=>{if(typeof rebuildMachineItems==='function')rebuildMachineItems(mk);});
        ST.mwQueue=(ST.mwQueue||[]).filter(q=>!q||ST.mw[mwKey(q)]===undefined);
        if(ST.mwCurrent&&ST.mw[mwKey(ST.mwCurrent)]!==undefined){
          ST.mwCurrent=ST.mwQueue.length?ST.mwQueue.shift():null;
        }
      }
    }
    ST.restEnd=wip.restEnd||null;ST.restTotal=wip.restTotal||ST.rs||90;ST.restInfo=wip.restInfo||null;
    ST.plateIdx=wip.plateIdx!==undefined?wip.plateIdx:null;
    ST.manualFeelId=wip.manualFeelId!==undefined?wip.manualFeelId:null;
    if(ST.manualFeelId==null&&wip.feelTarget!=null&&(wip.screen==='exfeel'||wip.woScreen==='exfeel')){
      ensureWorkoutItemIds();
      const fi=sdIndexById(wip.feelTarget);
      if(fi>=0&&ST.sd[fi]&&ratingGroup(fi).some(hasWorkLeft))ST.manualFeelId=ST.sd[fi].u;
    }
    ST.restRated=wip.restRated||false;
    ST.woScreen=wip.woScreen||null;
    normalizeRestRefs(ST.sd);
    ST.paused=wip.paused||false;ST.pauses=Array.isArray(wip.pauses)?wip.pauses:[];ST.pausedAt=wip.pausedAt!=null?wip.pausedAt:null;ST.restExpired=wip.restExpired||null;
    if(ST.paused){ST.es=wip.es||0;clearInterval(ST.et);ST.et=null;const el=gid('wo-el');if(el)el.textContent=fmt(ST.es);}
    else{ST.es=Math.floor((Date.now()-ST.t0)/1000);startEtInterval();}
    updWoPauseBtn();
    gid('wo-tit').textContent=getDayName(ST.day);woBanner();
  }
  if(wip.editDay){
    ST.editDay=wip.editDay;ST.editList=wip.editList||[];ST.editMid=wip.editMid||false;ST.editIncludeCurrent=wip.editIncludeCurrent||false;
    const keptLen=ST.editIncludeCurrent?ST.exi:ST.exi+1;
    const origPartner=ST.sd&&ST.sd[keptLen]?ST.sd[keptLen].ex:null;
    const firstRem=ST.editList&&ST.editList[0]?ST.editList[0]:null;
    const samePartner=!!(origPartner&&firstRem&&(firstRem.sessionId!==undefined?origPartner.sessionId===firstRem.sessionId:origPartner.name===firstRem.name));
    ST.editKeepBoundaryLink=wip.editKeepBoundaryLink!==undefined?!!wip.editKeepBoundaryLink:!!(ST.editMid&&keptLen>0&&ST.sd[keptLen-1]&&ST.sd[keptLen-1].ex.linkNext&&samePartner);
    ST.swapIdx=wip.swapIdx!==undefined?wip.swapIdx:null;ST.swapPart=wip.swapPart||null;ST.swapSearch=wip.swapSearch||'';
    DE_EXPANDED=wip.deExpanded!==undefined?wip.deExpanded:null;
    gid('de-tit').textContent=ST.editMid?t('de_remaining').replace('{name}',getDayName(ST.editDay)):getDayName(ST.editDay);
    gid('de-commit-btn').innerHTML=ST.editMid?t('btn_save_continue')+' <i class="ti ti-check" aria-hidden="true"></i>':t('btn_start_workout')+' <i class="ti ti-arrow-right" aria-hidden="true"></i>';
    applyDeEditModeUI();
  }
  let holdCompletedOnRestore=false;
  if(wip.holdItemU&&wip.holdSetU&&(wip.holdStart||wip.holdPaused)){
    const hItem=ST.sd&&ST.sd.find(it=>it&&it.u===wip.holdItemU);
    const hTarget=typeof wip.holdTarget==='number'&&isFinite(wip.holdTarget)&&wip.holdTarget>0?Math.round(wip.holdTarget):(hItem?holdTarget(hItem):30);
    const hHeldMs=typeof wip.holdHeldMs==='number'&&isFinite(wip.holdHeldMs)&&wip.holdHeldMs>=0?Math.min(hTarget*1000,wip.holdHeldMs):0;
    const hPaused=!!wip.holdPaused||!wip.holdStart;
    HOLD_IDX=wip.holdIdx!=null?wip.holdIdx:null;HOLD_ITEM_U=wip.holdItemU;HOLD_SET_U=wip.holdSetU;HOLD_ID=typeof wip.holdId==='string'&&wip.holdId?wip.holdId:newWatchId();HOLD_START=hPaused?null:wip.holdStart;HOLD_TARGET=hTarget;HOLD_HELD_MS=hHeldMs;HOLD_PAUSED=hPaused;HOLD_ALERTED=wip.holdAlerted||false;
    if(!ST.paused&&!HOLD_PAUSED){
      if(holdTotalHeldMs(Date.now())>=HOLD_TARGET*1000){
        const deferForWatch=typeof watchOn==='function'&&watchOn()&&typeof WATCH_READY!=='undefined'&&!WATCH_READY;
        if(deferForWatch){
          HOLD_DEFERRED_WATCH=true;
        }else{
          const endAt=HOLD_START+Math.max(0,HOLD_TARGET*1000-HOLD_HELD_MS);
          if(typeof completeRunningHold==='function')holdCompletedOnRestore=!!completeRunningHold(endAt,{silent:true});
        }
      }else{
        startHoldTimerInterval(HOLD_IDX);
      }
    }
  }
  const scr=wip.screen;
  if(scr==='dayedit'&&ST.editDay){ss('dayedit');renderDayEdit();}
  else if(scr==='swap'&&ST.editDay&&(ST.swapIdx===null||ST.editList[ST.swapIdx])){
    gid('sw-tit').textContent=ST.swapIdx===null?t('btn_add_exercise'):t('de_swap_title').replace('{name}',exDisplayName(ST.editList[ST.swapIdx].name));
    renderSwapParts();
    ss('swap');
  }
  else if(ST.day){
    if(holdCompletedOnRestore){
      const curEl=document.querySelector('.screen.active');
      const curScr=curEl?curEl.id.replace(/^s-/,''):'';
      if(curScr&&curScr!=='home'&&curScr!=='ob')ST.woScreen=curScr;
    }else{
      ST.woScreen=scr&&scr!=='home'?scr:(ST.woScreen||'wo');
      resumeWorkoutScreen({screen:ST.woScreen,startPS:true});
    }
  }
  else{ss('home');refreshHome();}
  return true;
}
