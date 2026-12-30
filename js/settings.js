// GainPath: Settings and the custom program builder
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
let SETTINGS_ORIG=null,SETTINGS_TOUCHED={bw:false,bf:false},BODY_SYNC_READING=false,LAST_BODY_STATUS=null;
function bindSettingsTouch(id,key){
  const el=gid(id);if(!el||el._gpTouchBound)return;el._gpTouchBound=true;
  // Setting .value in code never fires 'input', so this is always the user typing.
  el.addEventListener('input',()=>{SETTINGS_TOUCHED[key]=true;});
}
function isSettingsFieldScreen(id){
  return id==='setprofile'||id==='setprefs'||id==='setequip'||id==='setmachines'||id==='setrestplan'||id==='setwatch'||id==='setprivacy'||id==='setnotify';
}
function snapshotSettingsOrig(){
  const fn=gid('set-fname'),ln=gid('set-lname'),bw=gid('set-bw'),ht=gid('set-ht'),bf=gid('set-bf');
  SETTINGS_ORIG={fname:fn?fn.value:'',lname:ln?ln.value:'',bw:bw?bw.value:'',ht:ht?ht.value:'',bf:bf?bf.value:''};
  SETTINGS_TOUCHED={bw:false,bf:false};
}
function profileOriginText(src,dk){
  if(src==='setup')return t('body_src_setup');
  if(!src||!dk)return '';
  if(src==='hk')return isNative()?t('body_src_hk').replace('{d}',fmtDk(dk)):'';
  if(src==='me')return t('body_src_me').replace('{d}',fmtDk(dk));
  if(src==='calc')return t('body_src_calc').replace('{d}',fmtDk(dk));
  return '';
}
function renderProfileView(){
  bindSettingsTouch('set-bw','bw');bindSettingsTouch('set-bf','bf');
  const bwb=bwBounds(CFG.unit),bwInp=gid('set-bw');
  if(bwInp){bwInp.min=String(bwb.min);bwInp.max=String(bwb.max);}
  const ul=gid('set-unit-lbl');if(ul)ul.textContent=CFG.unit;
  if(!SETTINGS_ORIG){
    const fn=gid('set-fname'),ln=gid('set-lname'),ht=gid('set-ht'),bf=gid('set-bf');
    if(fn)fn.value=CFG.firstName||'';
    if(ln)ln.value=CFG.lastName||'';
    if(bwInp)bwInp.value=curBW();
    if(ht)ht.value=CFG.ht||'';
    if(bf)bf.value=CFG.bf!=null?CFG.bf:'';
    ['set-bw-err','set-ht-err','set-bf-err'].forEach(id=>{const el=gid(id);if(el){el.textContent='';el.style.display='none';}});
    snapshotSettingsOrig();
  }else{
    const upd=(id,key,val)=>{
      const el=gid(id);if(!el||document.activeElement===el)return;
      if(el.value===SETTINGS_ORIG[key]){const s=val==null?'':String(val);el.value=s;SETTINGS_ORIG[key]=s;}
    };
    upd('set-bw','bw',curBW());
    upd('set-ht','ht',CFG.ht||'');
    upd('set-bf','bf',CFG.bf!=null?CFG.bf:'');
  }
  const setSrc=(id,txt)=>{const el=gid(id);if(el)el.textContent=txt||'';};
  const bwE=latestBWEntry(ST.bw,'w');
  const bwSrc=bwE?(isSetupWeight(ST.bw,bwE)?'setup':(bwE.src&&bwE.src.w)||''):(typeof CFG.bw==='number'&&CFG.bw>0?'':'');
  setSrc('set-bw-src',bwE?profileOriginText(bwSrc,bwE.dk):'');
  const hk=(typeof loadHKBodyState==='function')?loadHKBodyState():{htMeta:null};
  const hm=hk&&hk.htMeta;
  const htDk=hm?(hm.dk||(typeof hm.at==='number'&&isFinite(hm.at)?dkey(new Date(hm.at)):null)):null;
  setSrc('set-ht-src',(typeof CFG.ht==='number'&&isFinite(CFG.ht)&&CFG.ht>0&&hm&&hm.src)?profileOriginText(hm.src,htDk):'');
  const bfE=latestBWEntry(ST.bw,'fat');
  setSrc('set-bf-src',bfE?profileOriginText(bfE.src&&bfE.src.fat,bfE.dk):'');
  const roWrap=gid('prof-ro-wrap');
  if(roWrap){
    const specs=[
      ['lean','bw_lean_label',()=>CFG.unit],
      ['bmi','bw_bmi_label',()=>''],
      ['waist','bw_waist_short',()=>'cm']
    ];
    const rows=specs.map(([k,lblKey,unitFn])=>{
      const e=latestBWEntry(ST.bw,k);
      if(!e)return '';
      const val=Math.round(e[k]*10)/10,u=unitFn();
      const valStr=u?(val+' '+u):String(val);
      const srcStr=profileOriginText(e.src&&e.src[k],e.dk);
      const lblId='prof-ro-'+k+'-l',valId='prof-ro-'+k+'-v',srcId='prof-ro-'+k+'-s';
      return '<div class="prof-ro-row" role="group" aria-labelledby="'+lblId+'" aria-describedby="'+valId+(srcStr?' '+srcId:'')+'">'+
        '<div class="prof-ro-top"><span class="prof-ro-l" id="'+lblId+'">'+esc(t(lblKey))+'</span><span class="prof-ro-v" id="'+valId+'">'+esc(valStr)+'</span></div>'+
        (srcStr?'<div class="prof-src" id="'+srcId+'">'+esc(srcStr)+'</div>':'')+
      '</div>';
    }).filter(Boolean);
    roWrap.innerHTML=rows.join('');
    roWrap.style.display=rows.length?'flex':'none';
  }
}
function refreshProfileFieldsFromSync(){
  if(!SETTINGS_ORIG)return;
  renderProfileView();
}
function openClimbBodyFromProfile(){
  collectSettingsFields();
  ss('home');
  stab('ch');
  chSeg('body');
}
function openSettings(){
  bindSettingsTouch('set-bw','bw');bindSettingsTouch('set-bf','bf');
  const bwb=bwBounds(CFG.unit),bwInp=gid('set-bw'),bwErr=gid('set-bw-err');
  gid('set-fname').value=CFG.firstName;gid('set-lname').value=CFG.lastName;bwInp.min=String(bwb.min);bwInp.max=String(bwb.max);bwInp.value=curBW();if(bwErr){bwErr.textContent='';bwErr.style.display='none';}
  ['set-ht-err','set-bf-err'].forEach(id=>{const el=gid(id);if(el){el.textContent='';el.style.display='none';}});
  gid('set-ht').value=CFG.ht||'';gid('set-bf').value=CFG.bf!=null?CFG.bf:'';
  snapshotSettingsOrig();
  gid('set-unit-lbl').textContent=CFG.unit;
  const _sr=(id,on)=>{const b=gid(id);if(b){b.classList.toggle('on',on);if(b.getAttribute('role')==='radio'){b.setAttribute('aria-checked',String(on));b.setAttribute('tabindex',on?'0':'-1');}}};
  ['kg','lbs'].forEach(v=>_sr('sunit-'+v,CFG.unit===v));
  REPS_CUSTOM_OPEN.sreps=false;renderRepOpts('sreps');
  [60,90,120].forEach(v=>_sr('srest-'+v,CFG.prefRest===v));
  [2,3,4].forEach(v=>_sr('ssets-'+v,CFG.prefSets===v));
  [2,3,4,5,6,7].forEach(v=>_sr('sfreq-'+v,CFG.freq===v));
  ['straight','pyramid'].forEach(v=>_sr('sstyle-'+v,CFG.setStyle===v));
  gid('sstyle-desc').textContent=t(CFG.setStyle==='pyramid'?'st_style_pyramid':'st_style_straight');
  gid('stog-wu').classList.toggle('on',CFG.warmup);
  [1,2,3].forEach(v=>_sr('swu-'+v,CFG.wuSteps===v));
  gid('wu-steps-wrap').style.display=CFG.warmup?'block':'none';
  gid('stog-rs').classList.toggle('on',CFG.restSound);
  gid('stog-wl').classList.toggle('on',CFG.wakeLock);
  gid('stog-hs').classList.toggle('on',CFG.healthSync);
  gid('hs-fields').style.display=CFG.healthSync?'block':'none';
  gid('set-hs-start').value=CFG.healthSyncStartShortcut;
  gid('set-hs-end').value=CFG.healthSyncEndShortcut;
  if(isNative())renderHealthSettings();
  gid('set-notify-email').value=CFG.leadEmail||'';
  gid('notify-form').style.display=CFG.leadSubmitted?'none':'block';
  gid('notify-done').style.display=CFG.leadSubmitted?'block':'none';
  gid('notify-status').textContent='';
  gid('about-version').textContent='v'+(isNative()&&window.GP_APP_VERSION||APP_VERSION);
  const mn=gid('set-menu-notify');if(mn)mn.style.display=isNative()?'none':'';
  renderSplitOpts('set-split-opts',CFG.split,(id)=>{CFG.split=id;});
  const spbtn=gid('set-prog-btn');
  spbtn.innerHTML=CFG.customProgram?'<i class="ti ti-pencil" aria-hidden="true"></i> '+esc(t('st_edit_program').replace('{name}',CFG.customProgram.name)):'<i class="ti ti-layout-grid-add" aria-hidden="true"></i> '+t('st_build_program');
  renderMWSettings();
  renderGymSettings();
  renderRestSettings();
  ss('settings');
}
function dbId(w){return String(w).replace('.','_');}
function renderGymSettings(){
  ['set-gym-unit1','set-gym-unit2','set-gym-unit3'].forEach(id=>{const el=gid(id);if(el)el.textContent=CFG.unit;});
  const denoms=PLATES[CFG.unit]||PLATES.kg;
  gid('set-plate-inv').innerHTML=denoms.map(d=>{const on=!!CFG.gymPlates[d];return'<button type="button" class="chip-tog'+(on?' on':'')+'" aria-pressed="'+on+'" id="set-plate-'+d+'" onclick="toggleSettingPlate('+d+')">'+d+CFG.unit+'</button>';}).join('');
  const dbList=DUMBBELLS[CFG.unit]||DUMBBELLS.kg;
  const owned=new Set(CFG.gymDumbbells||[]);
  gid('set-db-inv').innerHTML=dbList.map(w=>{const on=owned.has(w);return'<button type="button" class="chip-tog'+(on?' on':'')+'" aria-pressed="'+on+'" id="set-db-'+dbId(w)+'" onclick="toggleSettingDB('+w+')">'+w+'</button>';}).join('');
  const kbOwned=new Set(CFG.gymKettlebells||[]);
  gid('set-kb-inv').innerHTML=(KETTLEBELLS[CFG.unit]||KETTLEBELLS.kg).map(w=>{const on=kbOwned.has(w);return'<button type="button" class="chip-tog'+(on?' on':'')+'" aria-pressed="'+on+'" id="set-kb-'+w+'" onclick="toggleSettingKB('+w+')">'+w+'</button>';}).join('');
}
// My-gym chips write straight to CFG.gymPlates/gymDumbbells and save
// immediately, same reasoning as the setSetting* handlers above — these are
// exactly what roundToGymWeight() reads to decide what a workout can propose,
// so of everything in Settings this is the one most directly "doesn't apply
// to the workouts" if lost to backgrounding before the back-arrow is tapped.
function toggleSettingPlate(d){
  const el=gid('set-plate-'+d),on=el.classList.toggle('on');
  el.setAttribute('aria-pressed',String(on));
  if(on)CFG.gymPlates[d]=1;else delete CFG.gymPlates[d];
  saveCFG();
}
function toggleSettingDB(w){
  const el=gid('set-db-'+dbId(w)),on=el.classList.toggle('on');
  el.setAttribute('aria-pressed',String(on));
  const owned=new Set(CFG.gymDumbbells||[]);
  if(on)owned.add(w);else owned.delete(w);
  CFG.gymDumbbells=(DUMBBELLS[CFG.unit]||DUMBBELLS.kg).filter(x=>owned.has(x));
  saveCFG();
}
function toggleSettingKB(w){
  const el=gid('set-kb-'+w),on=el.classList.toggle('on');
  el.setAttribute('aria-pressed',String(on));
  const owned=new Set(CFG.gymKettlebells||[]);
  if(on)owned.add(w);else owned.delete(w);
  CFG.gymKettlebells=(KETTLEBELLS[CFG.unit]||KETTLEBELLS.kg).filter(x=>owned.has(x));
  saveCFG();
}
function renderMWSettings(){
  const el=gid('set-mw-list');if(!el)return;
  const keys=Object.keys(ST.mw).sort((a,b)=>mwDisplayName(a).localeCompare(mwDisplayName(b),CFG.lang||'en'));
  if(!keys.length){el.innerHTML='<div style="font-size:13px;color:var(--txt2);text-align:center;padding:8px 0">'+t('st_no_machines')+'</div>';return;}
  el.innerHTML=keys.map(name=>'<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><div style="flex:1;font-size:13px;color:var(--txt)">'+esc(mwDisplayName(name))+'</div><input class="inp" style="margin:0;width:70px" type="number" inputmode="decimal" min="0" step="0.5" value="'+ST.mw[name]+'" onfocus="this.select()" onchange="updMWSetting('+jsArg(name)+',this.value)"><span style="font-size:13px;color:var(--txt2)">'+CFG.unit+'</span><button class="bg" onclick="removeMWSetting('+jsArg(name)+')" aria-label="'+esc(t('aria_forget_mw'))+'"><i class="ti ti-trash" aria-hidden="true"></i></button></div>').join('');
}
function updMWSetting(name,val){
  const raw=parseFloat(val);
  if(isFinite(raw)&&raw>maxWeight()){alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));renderMWSettings();return;}
  ST.mw[name]=Math.max(0,isFinite(raw)?raw:0);saveData();
}
function removeMWSetting(name){delete ST.mw[name];saveData();renderMWSettings();}
// Every setSetting* handler below saves immediately (not just on the settings
// screen's back-arrow via collectSettingsFields) because a Settings change is
// otherwise only in-memory until that explicit tap: an iOS PWA backgrounded
// or killed before the user taps back (swipe home, phone call, app switch —
// all normal mid-edit) silently reverts the change on relaunch. Same failure
// mode as the workout-state loss fixed in v2.4.1, just never applied here.
// renderGymSettings() must re-run here: its plate/dumbbell chip ids are keyed
// by the unit's own denominations (kg vs lbs sets are different numbers, not
// just re-labeled), so switching units without it left "My gym" showing the
// old unit's chips — found by scripts/simulate.mjs toggling unit and My-gym
// in the same run, which crashed on a plate id that no longer existed.
function _setRadio(id,on){const b=gid(id);if(b){b.classList.toggle('on',on);if(b.getAttribute('role')==='radio'){b.setAttribute('aria-checked',String(on));b.setAttribute('tabindex',on?'0':'-1');}}}
function setSettingUnit(v){convertUnits(CFG.unit,v);const bwb=bwBounds(v),bwInp=gid('set-bw'),bwErr=gid('set-bw-err');bwInp.min=String(bwb.min);bwInp.max=String(bwb.max);bwInp.value=curBW();if(SETTINGS_ORIG)SETTINGS_ORIG.bw=bwInp.value;if(bwErr){bwErr.textContent='';bwErr.style.display='none';}['kg','lbs'].forEach(x=>_setRadio('sunit-'+x,x===v));gid('set-unit-lbl').textContent=v;renderGymSettings();saveCFG();}
function setSettingReps(v){setRepsPreset('sreps',v);CFG.prefRepsChangedAt=dkey(new Date());saveCFG();}
function setSettingRest(v){CFG.prefRest=v;[60,90,120].forEach(x=>_setRadio('srest-'+x,x===v));saveCFG();}
function setSettingSets(v){CFG.prefSets=v;[2,3,4].forEach(x=>_setRadio('ssets-'+x,x===v));saveCFG();}
// Weekly target. Past weeks keep the target they had: the old one is logged as
// the earliest entry, and the new one starts with the current week (changing
// again the same week replaces that entry).
function setSettingFreq(n){
  if(n===CFG.freq)return;
  const log=(CFG.freqLog||[]).slice();
  if(!log.length)log.push({dk:FREQ_EPOCH,freq:CFG.freq});
  const wk=weekStartDk(dkey(new Date())),i=log.findIndex(e=>e.dk===wk);
  if(i>=0)log[i]={dk:wk,freq:n};else log.push({dk:wk,freq:n});
  CFG.freqLog=log;CFG.freq=n;
  [2,3,4,5,6,7].forEach(v=>_setRadio('sfreq-'+v,v===n));
  saveCFG();recomputeBadges();refreshHome();
}
function setSettingSetStyle(v){CFG.setStyle=v;['straight','pyramid'].forEach(x=>_setRadio('sstyle-'+x,x===v));gid('sstyle-desc').textContent=t(v==='pyramid'?'st_style_pyramid':'st_style_straight');saveCFG();}
function setSettingWU(){CFG.warmup=!CFG.warmup;gid('stog-wu').classList.toggle('on',CFG.warmup);gid('wu-steps-wrap').style.display=CFG.warmup?'block':'none';saveCFG();}
function setSettingWUSteps(v){CFG.wuSteps=v;[1,2,3].forEach(x=>_setRadio('swu-'+x,x===v));saveCFG();}
function setSettingRestSound(){CFG.restSound=!CFG.restSound;gid('stog-rs').classList.toggle('on',CFG.restSound);saveCFG();}
function applyTheme(){document.documentElement.dataset.theme='dark';accentColor();}
function setSettingDarkMode(){/* dark-only: toggle removed */}
function setSettingWakeLock(){CFG.wakeLock=!CFG.wakeLock;gid('stog-wl').classList.toggle('on',CFG.wakeLock);if(!CFG.wakeLock)releaseWakeLock();saveCFG();}
function setSettingHealthSync(){CFG.healthSync=!CFG.healthSync;gid('stog-hs').classList.toggle('on',CFG.healthSync);gid('hs-fields').style.display=CFG.healthSync?'block':'none';saveCFG();}
function updateHealthUI(st){
  const b=gid('stog-health');
  if(b){b.classList.toggle('on',!!CFG.healthSave);b.setAttribute('aria-checked',String(!!CFG.healthSave));}
  const el=gid('hs-native-status');if(!el)return;
  const msgs=[];
  if(st){
    if(st.status==='unavailable')msgs.push(t('health_status_unavailable'));
    else if(st.status==='denied')msgs.push(t('health_status_denied'));
    if(st.pending>0)msgs.push(t('health_status_pending').replace('{n}',String(st.pending)));
    if(st.lastError==='tooLong')msgs.push(t('health_status_too_long'));
  }
  el.textContent=msgs.join(' ');
  el.style.display=msgs.length?'block':'none';
  const mr=gid('hs-metrics-row');
  if(mr)mr.style.display=((CFG.healthSave||CFG.watchOn)&&!CFG.healthMetricsAsked)?'flex':'none';
}
function updateHealthBodyUI(st){
  if(st)LAST_BODY_STATUS=st;
  const cur=st||LAST_BODY_STATUS;
  const b=gid('stog-health-body');
  if(b){b.classList.toggle('on',!!CFG.healthBody);b.setAttribute('aria-checked',String(!!CFG.healthBody));}
  const el=gid('hs-body-status');if(!el)return;
  const msgs=[];
  if(CFG.healthBody){
    if(BODY_SYNC_READING){
      msgs.push(t('health_body_reading'));
    }else{
      const days=typeof healthBodyDaysCount==='function'?healthBodyDaysCount(ST.bw):0;
      if(cur&&cur.status==='unavailable')msgs.push(t('health_status_unavailable'));
      else if(cur&&cur.writeDenied)msgs.push(t('health_body_write_denied'));
      else if(days>0)msgs.push(t(days===1?'health_body_days_read_1':'health_body_days_read').replace('{n}',String(days)));
      else if(cur&&cur.emptyRead)msgs.push(t('health_body_read_hint'));
      if(cur&&cur.pending>0)msgs.push(t('health_body_pending').replace('{n}',String(cur.pending)));
    }
  }
  el.textContent=msgs.join(' ');
  el.style.display=msgs.length?'block':'none';
}
async function setSettingHealthBody(){
  if(!isNative())return;
  const b=gid('stog-health-body');if(b)b.disabled=true;
  try{
    if(!CFG.healthBody){
      const st=await healthPost({action:'bodyRequest'});
      if(st&&st.status==='unavailable'){
        CFG.healthBody=false;saveCFG();updateHealthBodyUI(st);return;
      }
      CFG.healthBody=true;saveCFG();
      await healthPost({action:'bodySetEnabled',enabled:true});
      BODY_SYNC_READING=true;
      updateHealthBodyUI(st);
      try{
        if(typeof healthBodySync==='function')await healthBodySync('enable');
      }finally{
        BODY_SYNC_READING=false;
        updateHealthBodyUI(LAST_BODY_STATUS);
      }
    }else{
      CFG.healthBody=false;saveCFG();
      BODY_SYNC_ENABLE=false;
      BODY_SYNC_READING=false;
      const st=await healthPost({action:'bodySetEnabled',enabled:false});
      updateHealthBodyUI(st);
    }
  }finally{
    if(b)b.disabled=false;
  }
}
async function allowHealthMetrics(){
  if(!isNative())return;
  const btn=gid('hs-metrics-btn');if(btn)btn.disabled=true;
  try{
    const st=await healthPost({action:'request'});
    CFG.healthMetricsAsked=true;
    saveCFG();
    updateHealthUI(st);
  }finally{
    if(btn)btn.disabled=false;
  }
}
async function renderHealthSettings(){
  if(!isNative())return;
  updateHealthUI(null);
  updateHealthBodyUI(null);
  updateWatchUI(null);
  const st=await healthPost({action:'status'});
  if(st&&st.status==='unavailable'&&CFG.healthSave){CFG.healthSave=false;saveCFG();}
  updateHealthUI(st);
  const bst=await healthPost({action:'bodyStatus'});
  if(bst&&bst.status==='unavailable'&&CFG.healthBody){CFG.healthBody=false;saveCFG();}
  updateHealthBodyUI(bst);
  renderWatchSettings();
}
function updateWatchUI(st){
  const b=gid('stog-watch');
  if(b){b.classList.toggle('on',!!CFG.watchOn);b.setAttribute('aria-checked',String(!!CFG.watchOn));}
  const el=gid('watch-native-status');if(!el)return;
  if(!CFG.watchOn||!st){el.textContent='';el.style.display='none';return;}
  let msg='';
  if(!st.supported||!st.paired)msg=t('watch_status_not_paired');
  else if(!st.installed)msg=t('watch_status_not_installed');
  else msg=t('watch_status_ready');
  el.textContent=msg;el.style.display=msg?'block':'none';
}
async function renderWatchSettings(){
  if(!isNative())return;
  updateWatchUI(null);
  if(!CFG.watchOn)return;
  const st=typeof watchPost==='function'?await watchPost({action:'status'}):null;
  updateWatchUI(st);
}
async function setSettingWatchOn(){
  if(!isNative())return;
  const turningOff=!!CFG.watchOn;
  if(turningOff){
    try{if(typeof watchWake==='function')await Promise.race([watchWake(),new Promise(r=>setTimeout(r,1500))]);}catch(e){}
    CFG.watchOn=false;
    saveCFG();
    watchReleaseDeferredHold();
    if(ST.day&&typeof watchPost==='function'){
      try{
        const st=watchState();
        let savedDone=null;
        try{
          const wip=JSON.parse(localStorage.getItem('gp_wip')||'null');
          if(wip&&wip.wid===ST.wid&&wip.watchDone)savedDone={src:wip.watchDone.src,n:wip.watchDone.n};
        }catch(e){}
        st.done=savedDone;
        st.block='phone';WATCH_REV++;st.rev=WATCH_REV;WATCH_LAST_JSON='';
        watchPost({action:'state',state:st});
      }catch(e){}
    }
    await renderWatchSettings();
    return;
  }
  CFG.watchOn=true;
  saveCFG();
  if(!CFG.healthMetricsAsked){
    const st=await healthPost({action:'request'});
    CFG.healthMetricsAsked=true;
    saveCFG();
    updateHealthUI(st);
  }
  await renderWatchSettings();
  try{if(ST.day&&typeof watchPush==='function'){WATCH_LAST_JSON='';watchPush(true);}if(typeof watchWake==='function')watchWake();}catch(e){}
}
async function setSettingHealthSave(){
  if(!isNative())return;
  const b=gid('stog-health');if(b)b.disabled=true;
  try{
    if(!CFG.healthSave){
      const st=await healthPost({action:'request',enableSaving:true});
      const granted=!!(st&&st.status==='authorized');
      CFG.healthSave=granted;CFG.healthMetricsAsked=true;if(granted)CFG.healthSince=Date.now();
      saveCFG();
      updateHealthUI(st);
    }else{
      CFG.healthSave=false;
      saveCFG();
      const st=await healthPost({action:'disable'});
      updateHealthUI(st);
    }
  }finally{
    if(b)b.disabled=false;
  }
}
function toggleHSSteps(){const s=gid('hs-steps');if(s)s.style.display=s.style.display==='none'?'block':'none';}
function isValidLeadEmail(v){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);}
async function submitLeadEmail(){
  const email=(gid('set-notify-email').value||'').trim();
  const status=gid('notify-status');
  if(!isValidLeadEmail(email)){status.textContent=t('st_email_invalid');status.style.color='var(--alert-txt)';return;}
  if(!ANALYTICS_ENDPOINT||ANALYTICS_ENDPOINT.includes('YOUR-SUBDOMAIN')){status.textContent=t('st_not_available');status.style.color='var(--txt2)';return;}
  const btn=gid('notify-send-btn');btn.disabled=true;status.textContent=t('fb_sending');status.style.color='var(--txt2)';
  try{
    const res=await fetch(ANALYTICS_ENDPOINT+'/lead',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({email})});
    if(!res.ok)throw new Error('failed');
    CFG.leadEmail=email;CFG.leadSubmitted=true;saveCFG();
    gid('notify-form').style.display='none';gid('notify-done').style.display='block';
  }catch(e){
    status.textContent=t('st_net_error');status.style.color='var(--alert-txt)';
  }finally{
    btn.disabled=false;
  }
}
function undoLeadEmail(){CFG.leadSubmitted=false;saveCFG();gid('notify-form').style.display='block';gid('notify-done').style.display='none';gid('notify-status').textContent='';}
// Every settings field lives in the DOM regardless of which sub-screen is
// active, so one pass reading them all is enough — called whenever any
// settings sub-screen's back button is tapped (autosave-on-exit, no
// separate global "Save" button).
function validateProfileBW(el){
  const raw=(el||gid('set-bw')).value,n=parseFloat(raw),b=bwBounds(CFG.unit),errEl=gid('set-bw-err');
  if(raw!==''&&(!isFinite(n)||n<b.min||n>b.max)){
    if(errEl){errEl.textContent=t('err_bw_range').replace('{min}',b.min).replace('{max}',b.max).replace('{u}',CFG.unit);errEl.style.display='block';}
    return false;
  }
  if(errEl){errEl.textContent='';errEl.style.display='none';}
  return true;
}
function validateProfileHT(el){
  const inp=el||gid('set-ht'),raw=inp.value,n=parseFloat(raw),errEl=gid('set-ht-err');
  if(raw!==''&&(!isFinite(n)||n<100||n>250)){
    if(errEl){errEl.textContent=t('err_ht_range').replace('{min}',100).replace('{max}',250);errEl.style.display='block';}
    return false;
  }
  if(errEl){errEl.textContent='';errEl.style.display='none';}
  return true;
}
function validateProfileBF(el){
  const inp=el||gid('set-bf'),raw=inp.value,n=parseFloat(raw),errEl=gid('set-bf-err');
  if(raw!==''&&(!isFinite(n)||n<3||n>70)){
    if(errEl){errEl.textContent=t('err_bf_range').replace('{min}',3).replace('{max}',70);errEl.style.display='block';}
    return false;
  }
  if(errEl){errEl.textContent='';errEl.style.display='none';}
  return true;
}
function collectSettingsFields(){
  const orig=SETTINGS_ORIG,todayDk=dkey(new Date());
  if(!orig||gid('set-fname').value!==orig.fname||gid('set-lname').value!==orig.lname){
    const nextFirst=gid('set-fname').value.trim(),nextLast=gid('set-lname').value.trim();
    if(nextFirst!==CFG.firstName||nextLast!==CFG.lastName){
      CFG.firstName=nextFirst;CFG.lastName=nextLast;updateFullName();
    }
  }
  const bwInp=gid('set-bw'),nbw=parseFloat(bwInp.value);
  if(validateProfileBW(bwInp)){
    const bwChanged=orig?bwInp.value!==orig.bw:nbw!==curBW();
    const latestW=latestBWEntry(ST.bw,'w');
    const bwReplaceable=SETTINGS_TOUCHED.bw&&latestW&&(isSetupWeight(ST.bw,latestW)||(latestW.src&&latestW.src.w==='hk'&&latestW.dk!==todayDk));
    if(nbw>0&&((bwChanged&&nbw!==curBW())||bwReplaceable))setWeighIn(todayDk,nbw);
  }else{bwInp.value=curBW();}
  const htInp=gid('set-ht');
  if(validateProfileHT(htInp)){
    if(!orig||htInp.value!==orig.ht){
      const nextHt=htInp.value===''?null:(parseFloat(htInp.value)||null);
      if(nextHt!==(CFG.ht!=null?CFG.ht:null)){
        if(typeof setBodyHeight==='function')setBodyHeight(nextHt);
        else CFG.ht=nextHt;
      }
    }
  }else{htInp.value=CFG.ht||'';}
  const bfInp=gid('set-bf');
  if(validateProfileBF(bfInp)){
    const bfChanged=!orig||bfInp.value!==orig.bf;
    const nextBf=bfInp.value===''?null:(parseFloat(bfInp.value)||null);
    const curBfVal=CFG.bf!=null?CFG.bf:null;
    const latestBF=latestBWEntry(ST.bw,'fat');
    const bfReplaceable=SETTINGS_TOUCHED.bf&&nextBf!==null&&latestBF&&latestBF.src&&latestBF.src.fat==='hk'&&latestBF.dk!==todayDk;
    if((bfChanged&&nextBf!==curBfVal)||bfReplaceable){
      if(typeof setBodyFatProfile==='function')setBodyFatProfile(todayDk,nextBf);
      else CFG.bf=nextBf;
    }
  }else{bfInp.value=CFG.bf!=null?CFG.bf:'';}
  snapshotSettingsOrig();
  const denoms=PLATES[CFG.unit]||PLATES.kg;const gymPlates={};
  denoms.forEach(d=>{if(gid('set-plate-'+d).classList.contains('on'))gymPlates[d]=1;});
  const oldPlates=Object.keys(CFG.gymPlates||{}).filter(k=>CFG.gymPlates[k]).sort().join(',');
  const newPlates=Object.keys(gymPlates).sort().join(',');
  if(oldPlates!==newPlates)CFG.gymPlates=gymPlates;
  const dbList=DUMBBELLS[CFG.unit]||DUMBBELLS.kg;
  const nextDB=dbList.filter(w=>gid('set-db-'+dbId(w)).classList.contains('on'));
  if((CFG.gymDumbbells||[]).join(',')!==nextDB.join(',')){CFG.gymDumbbells=nextDB;}
  const nextKB=(KETTLEBELLS[CFG.unit]||KETTLEBELLS.kg).filter(w=>gid('set-kb-'+w).classList.contains('on'));
  if((CFG.gymKettlebells||[]).join(',')!==nextKB.join(',')){CFG.gymKettlebells=nextKB;}
  const nextStart=gid('set-hs-start').value.trim()||CFG.healthSyncStartShortcut;
  const nextEnd=gid('set-hs-end').value.trim()||CFG.healthSyncEndShortcut;
  if(nextStart!==CFG.healthSyncStartShortcut){CFG.healthSyncStartShortcut=nextStart;}
  if(nextEnd!==CFG.healthSyncEndShortcut){CFG.healthSyncEndShortcut=nextEnd;}
  saveCFG();
}
// Shows the ID without creating one: nothing has been sent if there's none yet.
function renderPrivacySettings(){
  const pc=gid('priv-counts-controls');if(pc)pc.style.display=isNative()?'none':'';
  let id=null;try{id=localStorage.getItem('gp_anon_id');}catch(e){}
  gid('privacy-anon-id').textContent=id||'—';
  const gpc=navigator.globalPrivacyControl===true,on=analyticsOn(),b=gid('stog-analytics');
  b.classList.toggle('on',on);b.setAttribute('aria-checked',on?'true':'false');b.disabled=gpc;
  gid('priv-gpc').style.display=!isNative()&&gpc?'block':'none';
}
function openPrivacySettings(){renderPrivacySettings();ss('setprivacy');}
function hideEmbeddedPrivacyLinks(fr){
  try{const d=fr.contentDocument;if(d)d.querySelectorAll('a[href="index.html"],a.btn').forEach(a=>{a.style.display='none';});}catch(e){}
}
function openFullPrivacy(){
  if(!isNative()){window.open('privacy.html','_blank','noopener');return;}
  const ov=gid('privacy-overlay'),sh=gid('privacy-sheet'),fr=gid('privacy-frame');
  if(!ov||!sh||!fr)return;
  if(!fr.dataset.gpHideWired){fr.dataset.gpHideWired='1';fr.addEventListener('load',()=>hideEmbeddedPrivacyLinks(fr));}
  if(!fr.getAttribute('src'))fr.setAttribute('src','privacy.html');
  else hideEmbeddedPrivacyLinks(fr);
  ov.style.display='block';sh.style.display='flex';document.body.style.overflow='hidden';
  modalOpen('privacy-sheet',closeFullPrivacy,{keep:['privacy-overlay']});
}
function closeFullPrivacy(){
  const ov=gid('privacy-overlay'),sh=gid('privacy-sheet');
  if(ov)ov.style.display='none';if(sh)sh.style.display='none';
  document.body.style.overflow='';modalClose('privacy-sheet');
}
// Off = no counts sent and the random ID erased from this device; on again = a fresh ID.
function setSettingAnalytics(){if(isNative())return;CFG.analyticsOff=analyticsOn();saveCFG();if(!analyticsOn())dropAnonId();renderPrivacySettings();}
function closeSettingsSection(){collectSettingsFields();accentColor();refreshHome();ss('settings');}
// Erase must clear the IndexedDB mirror too, or idbRecover() would bring the data back.
// Reset erases everything, including the pre-migration IndexedDB snapshot that
// upgrades keep. localStorage is cleared LAST and only once the other stores
// are really gone, so the IndexedDB mirror can't bring the data back after a
// half-finished reset. Order: mirror, photos, localStorage. If the photos can't be
// deleted (another tab holds them open, and the browser still completes a blocked
// delete once that tab closes) the training data is left, and the message says so.
async function resetApp(){
  if(!confirm(t('st_reset_confirm')))return;
  const say=m=>{const el=gid('reset-st');if(el)el.textContent=m;};say('');
  // A launch upgrade still running would write the data back after the erase.
  if(window.UPGRADE216)await window.UPGRADE216.catch(()=>{});
  // Stages, safest first: the IndexedDB mirror (one transaction, all or nothing, and rebuilt from
  // localStorage at the next launch), then the photos (irreversible, outside every backup), then
  // localStorage. So "nothing was changed" is only ever said when it is true.
  if(!await idbErase()){say(t('reset_failed'));return;}
  const ph=await photoClear();
  if(!ph.ok){say(t(ph.reason==='blocked'?'reset_blocked':'reset_partial'));return;}
  try{if(typeof psDisableSave==='function')psDisableSave();}catch(e){}
  localStorage.clear();location.reload();
}

// ═══ CUSTOM PROGRAM BUILDER ═══
const PROG_COLORS=['#29506D','#2F6B4F','#946F17','#6B4A87','#8C3A5E','#A24A2E'];
const PROG_ICONS=['ti-barbell','ti-run','ti-flame','ti-bolt','ti-heart','ti-star'];
function syncProgramMeta(){if(!CFG.customProgram)return;CFG.customProgram.days.forEach((d,i)=>{DC[d.id]=d.color||PROG_COLORS[i%PROG_COLORS.length];DI[d.id]=d.icon||PROG_ICONS[i%PROG_ICONS.length];});}
function newCustomDayId(){let max=0;const scan=arr=>{if(arr)arr.forEach(d=>{const m=/^cd_(\d+)$/.exec(d.id);if(m)max=Math.max(max,+m[1]);});};scan(CFG.customProgram&&CFG.customProgram.days);scan(ST.progDraft&&ST.progDraft.days);return'cd_'+(max+1);}
function openProgramBuilder(){
  ST.progDraft=CFG.customProgram?JSON.parse(JSON.stringify(CFG.customProgram)):{name:t('st_my_program'),days:[]};
  renderProgramBuilder();ss('prog');
}
function renderProgramBuilder(){
  const d=ST.progDraft;if(!d)return;
  gid('prog-name').value=d.name;
  const list=gid('prog-days');
  if(!d.days.length)list.innerHTML='<div style="font-size:13px;color:var(--txt2);text-align:center;padding:16px 0">'+t('st_no_days')+'</div>';
  else list.innerHTML=d.days.map((day,i)=>{
    const cnt=(CFG.customDays[day.id]||[]).length;
    return '<div class="de-row" style="margin-bottom:8px">'+
      '<div style="display:flex;flex-direction:column;gap:4px">'+
        '<button class="bg" style="padding:4px 4px"'+(i===0?' disabled style="opacity:.3;padding:4px 4px"':'')+' onclick="moveProgDay('+i+',-1)" aria-label="'+esc(t('aria_move_up'))+'"><i class="ti ti-chevron-up" aria-hidden="true"></i></button>'+
        '<button class="bg" style="padding:4px 4px"'+(i===d.days.length-1?' disabled style="opacity:.3;padding:4px 4px"':'')+' onclick="moveProgDay('+i+',1)" aria-label="'+esc(t('aria_move_down'))+'"><i class="ti ti-chevron-down" aria-hidden="true"></i></button>'+
      '</div>'+
      '<div style="flex:1;min-width:0"><input class="inp" style="margin:0 0 4px 0" value="'+esc(day.name)+'" onchange="renameProgDay('+i+',this.value)"><div style="font-size:11px;color:var(--txt2)">'+cnt+' exercise'+(cnt===1?'':'s')+'</div></div>'+
      '<button class="bg" onclick="openProgDayEdit('+i+')" aria-label="'+esc(t('aria_edit_ex'))+'"><i class="ti ti-list-details" aria-hidden="true"></i></button>'+
      '<button class="bg" onclick="deleteProgDay('+i+')" aria-label="'+esc(t('aria_delete_day'))+'"><i class="ti ti-trash" aria-hidden="true"></i></button>'+
    '</div>';
  }).join('');
  gid('prog-delete-btn').style.display=CFG.customProgram?'flex':'none';
}
function addProgDay(){const d=ST.progDraft;const i=d.days.length;d.days.push({id:newCustomDayId(),name:'Day '+String.fromCharCode(65+(i%26)),color:PROG_COLORS[i%PROG_COLORS.length],icon:PROG_ICONS[i%PROG_ICONS.length]});renderProgramBuilder();}
function renameProgDay(i,v){const n=v.trim();if(n)ST.progDraft.days[i].name=n;}
function moveProgDay(i,dir){const a=ST.progDraft.days,j=i+dir;if(j<0||j>=a.length)return;const t=a[i];a[i]=a[j];a[j]=t;renderProgramBuilder();}
function deleteProgDay(i){const day=ST.progDraft.days[i];if((CFG.customDays[day.id]||[]).length&&!confirm(t('st_delete_day_confirm').replace('{name}',day.name)))return;delete CFG.customDays[day.id];delete CFG.dayLinks[day.id];ST.progDraft.days.splice(i,1);saveCFG();renderProgramBuilder();}
function openProgDayEdit(i){
  ST.progDraft.name=gid('prog-name').value.trim()||ST.progDraft.name;
  const day=ST.progDraft.days[i];
  ST.editDay=day.id;ST.editMid=false;ST.editProg=true;
  ST.editList=getEffectiveDayExercises(day.id).slice();
  DE_EXPANDED=null;DE_UNDO=null;gid('de-tit').textContent=day.name;
  gid('de-reset-btn').style.display='none';
  gid('de-commit-btn').innerHTML=t('btn_save_day')+' <i class="ti ti-check" aria-hidden="true"></i>';
  applyDeEditModeUI();
  ss('dayedit');renderDayEdit();
}
function saveProgram(){
  const d=ST.progDraft;d.name=gid('prog-name').value.trim()||t('st_my_program');
  d.days=d.days.filter(day=>(CFG.customDays[day.id]||[]).length);
  if(!d.days.length){alert(t('st_prog_need_day'));return;}
  CFG.customProgram=d;CFG.split='custom';syncProgramMeta();saveCFG();ST.progDraft=null;refreshHome();ss('home');
  track('program_saved');
}
function cancelProgram(){ST.progDraft=null;ss('home');}
function deleteProgram(){
  if(!confirm(t('st_delete_prog_confirm')))return;
  if(CFG.customProgram)CFG.customProgram.days.forEach(day=>{delete CFG.customDays[day.id];delete CFG.dayLinks[day.id];});
  CFG.customProgram=null;if(CFG.split==='custom')CFG.split=SPLIT_FREQ[CFG.freq]||'pplul';
  saveCFG();ST.progDraft=null;refreshHome();ss('home');
}
