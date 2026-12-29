// GainPath: the startup sequence
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
// Capture before restore reconciliation or any load-time migration can write.
let UPGRADE216_RAW=null;
try{UPGRADE216_RAW=lsSnapshot();}catch(e){}
restoreReconcile();load();
// First-run language from the phone's preferred list (not saved until setup ends).
function detectPhoneLang(){
  const list=Array.isArray(navigator.languages)&&navigator.languages.length?navigator.languages:(navigator.language?[navigator.language]:[]);
  for(const raw of list){
    const s=String(raw||'').toLowerCase();
    if(s.startsWith('ja'))return'ja';
    if(s.startsWith('ko'))return'ko';
    if(s.startsWith('en'))return'en';
  }
  return'en';
}
{
  let hasSavedLang=false;
  try{const rc=JSON.parse(localStorage.getItem('gp_cfg')||'null');hasSavedLang=!!(rc&&typeof rc.lang==='string'&&rc.lang);}catch(e){}
  if(!CFG.setup&&!hasSavedLang)CFG.lang=detectPhoneLang();
}
// Anything after load() that throws on a set-up profile must end on the recovery
// sheet (Download keeps the raw data), never on onboarding, which would invite
// the user to overwrite gp_cfg.
function startApp(){
try{
  if(!analyticsOn())dropAnonId();
  requestPersist();window.UPGRADE216=idbInit().then(upgrade216);applyTheme();applyLang();OB.step=1;obDots();
  settlePendingDone();healthResend();try{if(typeof healthBodySync==='function')healthBodySync('launch');}catch(e){}
  if(CFG.setup){
    accentColor();
    if(!restoreInProgress()){
      refreshHome();ss('home');
      if(cmpVer(CFG.lastSeenVersion,WHATS_NEW_VERSION)<0)showWhatsNew();
    }
  }else{ss('ob');}
}catch(e){
  if(!CFG.setup)throw e;
  console.error('[GainPath] startup stopped:',e);
  gid('s-ob').classList.remove('active');
  LOAD_BAD.boot_crash=JSON.stringify({error:String(e&&e.message||e),keys:lsSnapshot()});
}
if(RESTORE_UNDONE||RESTORE_PARTIAL){const m=t(RESTORE_UNDONE?'ds_restore_undone':'ds_restore_partial');RESTORE_UNDONE=RESTORE_PARTIAL=false;setTimeout(()=>alert(m),300);}
if(RESTORE_STUCK)saveFailed('data');
if(Object.keys(LOAD_BAD).length){saveFailed('lock');showLoadRecovery();}
try{if(typeof watchMarkReady==='function')watchMarkReady();if(CFG.setup&&typeof watchSyncBoot==='function')watchSyncBoot();}catch(e){}
}
// The current language's exercise text first (a cached file; English is already loaded), then start.
// A hung network must not hold the app back: after 3 s it starts with the English text.
Promise.race([loadExText(CFG.lang),new Promise(r=>setTimeout(r,3000))]).then(startApp);

if(!isNative()&&'serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('sw.js').catch(()=>{});});}
