// GainPath: Apple Watch companion bridge (iPhone app only, inert unless watchOn())
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
// Spec: docs/superpowers/specs/2026-12-29-watch-app-design.md
let WATCH_REV=0,WATCH_LAST_JSON='',WATCH_PUSH_TIMER=null;
let WATCH_DRAINING=false; // inside the batch loop: the batch posts one State itself, no timer
let WATCH_RUN=null,WATCH_AGAIN=false,WATCH_SUPPRESS_SAVE=false;
let WATCH_READY=false,WATCH_READY_WAIT=null,WATCH_READY_RESOLVE=null,WATCH_FINISH_WAIT=null;
let WATCH_STARTING_FROM_WATCH=false;
let WATCH_SUM_FROM_WATCH=false;
const WATCH_START_REQS=[];
const WATCH_ALLOWED_SETTINGS=new Set(['settings','setprefs','setequip','setmachines','setrestplan','setwatch','setprivacy','setabout','setdata','setlicences']);
const WATCH_FAILS={};
let WATCH_LAST_MEM=[];
const WATCH_DEFER_BACKOFF=[2000,5000,10000,30000];
let WATCH_DEFER_FAILS=0,WATCH_DEFER_TIMER=null;
let WATCH_RETRY_FAILS=0,WATCH_RETRY_TIMER=null,WATCH_BATCH_BLOCKED=false;
function watchCancelDeferRetry(){
  if(WATCH_DEFER_TIMER){clearTimeout(WATCH_DEFER_TIMER);WATCH_DEFER_TIMER=null;}
  WATCH_DEFER_FAILS=0;
}
function watchPullWithTimeout(ms){
  let timer=null;
  const timeout=new Promise(res=>{timer=setTimeout(()=>res(null),ms);});
  return Promise.race([watchPost({action:'pull'}),timeout]).finally(()=>{if(timer)clearTimeout(timer);});
}

function watchOn(){return isNative()&&!!CFG.watchOn;}
function watchBlockedByBoot(){return(typeof RESTORE_STUCK!=='undefined'&&!!RESTORE_STUCK)||(typeof WIP_BAD!=='undefined'&&!!WIP_BAD)||(typeof LOAD_BAD!=='undefined'&&Object.keys(LOAD_BAD).length>0);}
function watchMarkReady(){
  if(WATCH_READY)return;
  WATCH_READY=true;
  const res=WATCH_READY_RESOLVE;WATCH_READY_RESOLVE=null;WATCH_READY_WAIT=null;
  if(res){
    if(watchOn()&&!watchBlockedByBoot())watchWake().then(res,res);
    else res();
  }
}
function newWatchId(){return Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4);}
function assignStableSetIds(item){
  if(!item)return;
  if(!item.u)item.u=newWatchId();
  const counts={};
  (item.sets||[]).forEach(s=>{
    const t=s.t||'x';
    counts[t]=(counts[t]||0)+1;
    s.u=item.u+'-'+t+counts[t];
  });
}
function ensureWatchIds(){
  if(!ST.wid)ST.wid=newWatchId();
  const seen=new Set();
  (ST.sd||[]).forEach(item=>{
    if(!item.u||seen.has(item.u))item.u=newWatchId();
    seen.add(item.u);
    (item.sets||[]).forEach(s=>{
      if(!s.u||seen.has(s.u))s.u=newWatchId();
      seen.add(s.u);
    });
  });
}
function watchPost(payload){
  try{
    if(typeof window.gpWatchPost==='function')return Promise.resolve(window.gpWatchPost(payload)).catch(()=>null);
    const h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.gpWatch;
    if(!h||typeof h.postMessage!=='function')return Promise.resolve(null);
    return Promise.resolve(h.postMessage(payload)).catch(()=>null);
  }catch(e){return Promise.resolve(null);}
}
function watchActiveScreen(){
  const el=document.querySelector('.screen.active');
  return el?el.id.replace(/^s-/,''):(ST.day?'wo':'home');
}
function watchBlock(){
  const scr=watchActiveScreen();
  return (ST.editDay||scr==='dayedit'||scr==='swap')?'phone':null;
}
function watchAsk(){
  const out=[],seen=new Set();
  const push=k=>{
    if(!k)return;
    const mk=mwKey(k);
    if(seen.has(mk))return;
    seen.add(mk);
    out.push({k:mk,name:mwDisplayName(k)});
  };
  if(ST.mwCurrent)push(ST.mwCurrent);
  (ST.mwQueue||[]).forEach(push);
  return out;
}
function watchSetup(item){
  const ex=item.ex;
  return !!(item.firstTime&&!isMobility(ex)&&CFG.startingWeights==='manual'&&!item.wSet&&!enteredWorkoutItem(item)&&plannedWeight(ex)===undefined&&ex.note!=='bodyweight');
}
function watchFirstOpts(ex,def,cap){
  const limit=cap||60;
  const down=[],up=[];
  let cur=def;
  for(let k=0;k<limit;k++){
    const next=stepTarget(ex,cur,-stepIncrement(ex,cur));
    if(Math.abs(next-cur)<1e-6||down.includes(next))break;
    down.push(next);cur=next;
  }
  cur=def;
  for(let k=0;k<limit;k++){
    const next=stepTarget(ex,cur,stepIncrement(ex,cur));
    if(Math.abs(next-cur)<1e-6||up.includes(next))break;
    up.push(next);cur=next;
  }
  const maxSides=Math.max(0,limit-1);
  const half=Math.floor(maxSides/2);
  let dTake=Math.min(down.length,half);
  let uTake=Math.min(up.length,maxSides-dTake);
  if(dTake+uTake<maxSides)dTake=Math.min(down.length,maxSides-uTake);
  return[...new Set(down.slice(0,dTake).reverse().concat([def],up.slice(0,uTake)))].sort((a,b)=>a-b);
}
function watchFirst(item,ex){
  const normal=defaultW(ex);
  const def=(item.deload?deloadWeight(ex,normal):normal)||0;
  // Step the shown weight (without the machine's own weight), as the set screen does afterwards.
  const base=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  const opts=base>0&&def>=base?watchFirstOpts(ex,+(def-base).toFixed(1),60).map(w=>+(w+base).toFixed(1)):watchFirstOpts(ex,def,60);
  const sets={};
  opts.forEach(w=>{sets[String(w)]=buildSets(ex,w,item.deload,true).map(s=>[s.t,s.w,s.r]);});
  return{def,opts,sets};
}
function watchShrinkFirst(first,target){
  if(!first||first.opts.length<=target)return;
  const def=first.def;
  const opts=first.opts;
  if(target<=1){
    const keep=opts.includes(def)?def:opts[0];
    first.opts=[keep];
  }else{
    const di=opts.indexOf(def);
    const keep=new Set([di>=0?di:Math.floor(opts.length/2)]);
    const need=target-1;
    const left=di>0?di:0,right=di>=0?opts.length-1-di:0;
    const half=Math.floor(need/2);
    let lTake=Math.min(left,half);
    let rTake=Math.min(right,need-lTake);
    if(lTake+rTake<need)lTake=Math.min(left,need-rTake);
    for(let k=1;k<=lTake;k++)keep.add(di-Math.max(1,Math.round(k*left/lTake)));
    for(let k=1;k<=rTake;k++)keep.add(di+Math.max(1,Math.round(k*right/rTake)));
    // Fill any rounding gap closest to def so the trimmed list stays compact and deterministic.
    for(let d=1;keep.size<target&&d<opts.length;d++){
      if(di-d>=0)keep.add(di-d);
      if(keep.size<target&&di+d<opts.length)keep.add(di+d);
    }
    first.opts=[...keep].sort((a,b)=>a-b).map(i=>opts[i]);
  }
  const sets={};
  first.opts.forEach(w=>{const k=String(w);if(first.sets[k])sets[k]=first.sets[k];});
  first.sets=sets;
}
// Every weight the watch can show for a first weight: the choices and the work sets built from them.
function watchFirstWeights(first){
  const out=new Set(first.opts||[]);
  Object.values(first.sets||{}).forEach(l=>l.forEach(s=>{if(s[0]==='x')out.add(s[1]);}));
  return[...out];
}
function watchShrinkRamp(item){
  if(!item||!item.ramp||!item.first)return;
  const dispOf=w=>item.base>0?Math.max(0,+(w-item.base).toFixed(1)):Math.max(0,w);
  const keep=new Set(watchFirstWeights(item.first).map(w=>String(dispOf(w))));
  (item.opts||[]).forEach(w=>keep.add(String(w)));
  (item.sets||[]).forEach(s=>{if(s.t==='x')keep.add(String(dispOf(s.w)));});
  const next={};
  Object.keys(item.ramp).forEach(k=>{if(keep.has(k))next[k]=item.ramp[k];});
  item.ramp=next;
}
function watchOpts(item,ex,mwBase){
  if(ex.note==='bodyweight')return[];
  const out=new Set();
  const dispOf=w=>mwBase>0?Math.max(0,+(w-mwBase).toFixed(1)):Math.max(0,w);
  const seeds=[...new Set((item.sets||[]).map(s=>dispOf(s.w)))];
  seeds.forEach(seed=>{
    out.add(seed);
    let cur=seed;
    for(let k=0;k<12;k++){
      const next=stepTarget(ex,cur,-stepIncrement(ex,cur));
      if(Math.abs(next-cur)<1e-6)break;
      out.add(next);cur=next;
    }
    cur=seed;
    for(let k=0;k<12;k++){
      const next=stepTarget(ex,cur,stepIncrement(ex,cur));
      if(Math.abs(next-cur)<1e-6)break;
      out.add(next);cur=next;
    }
  });
  return[...out].sort((a,b)=>a-b);
}
function watchRamp(item,ex,mwBase,opts){
  const ramp={};
  const workCount=(item.sets||[]).filter(s=>s.t==='x').length;
  if(workCount<=1)return ramp;
  const cands=new Set(opts);
  (item.sets||[]).forEach(s=>{if(s.t==='x')cands.add(mwBase>0?Math.max(0,+(s.w-mwBase).toFixed(1)):Math.max(0,s.w));});
  cands.forEach(fwDisp=>{
    const fw=mwBase>0?+(fwDisp+mwBase).toFixed(1):fwDisp;
    const later=[];
    for(let pos=1;pos<workCount;pos++){
      const pw=pyramidWeight(ex,fw,pos);
      later.push(mwBase>0?Math.max(0,+(pw-mwBase).toFixed(1)):pw);
    }
    ramp[String(fwDisp)]=later;
  });
  return ramp;
}
function watchStrings(){
  return{
    log:t('btn_mark_done'),
    skip:t('btn_skip_rest'),
    plus15:'+15'+t('unit_s'),
    rest:t('rest_label'),
    next:t('next_set_label'),
    set_of:t('watch_set_of'),
    rate_q:t('ef_question'),
    rate_title:t('watch_rate_title'),
    reps_left:t('watch_reps_left'),
    skip_rest_a11y:t('btn_skip_rest'),
    r5:t('rir_5plus'),
    r34:t('rir_3_4'),
    r12:t('rir_1_2'),
    r0:t('rir_0'),
    overall_q:t('feel_overall_question'),
    overall_title:t('watch_overall_title'),
    o_easy:FEEL_META.easy.l,
    o_good:FEEL_META.good.l,
    o_hard:FEEL_META.hard.l,
    o_max:FEEL_META.max.l,
    on_phone:t('watch_on_phone'),
    done:t('btn_done_check'),
    saved:t('watch_saved'),
    not_saved:t('watch_not_saved'),
    saved_on_watch:t('watch_saved_on_watch'),
    waiting:t('watch_waiting'),
    reps:t('hs_unit_reps'),
    bpm:t('watch_bpm'),
    next_set:t('watch_next_set'),
    next_ex:t('watch_next_ex'),
    dec_w:t('aria_dec_w').replace('{u}',CFG.unit),
    inc_w:t('aria_inc_w').replace('{u}',CFG.unit),
    dec_r:t('watch_dec_r'),
    inc_r:t('watch_inc_r'),
    weight_a11y:t('watch_weight_a11y'),
    rest_timer_a11y:t('watch_rest_timer_a11y'),
    add15_a11y:t('watch_add15_a11y'),
    pending_a11y:t('watch_pending_a11y'),
    first_title:t('watch_first_title'),
    base_title:t('watch_base_title'),
    waiting_phone:t('watch_waiting_phone'),
    hold_start:t('watch_hold_start'),
    hold_stop:t('watch_hold_stop'),
    hold_pause:t('watch_hold_pause'),
    hold_continue:t('watch_hold_continue'),
    hold_log:t('watch_hold_log'),
    hold_log_hint:t('watch_hold_log_hint'),
    hold_reset:t('watch_hold_reset'),
    hold_again:t('watch_hold_again'),
    hold_timer_a11y:t('watch_hold_timer_a11y'),
    dec_s:t('watch_dec_s'),
    inc_s:t('watch_inc_s'),
    save:t('watch_save'),
    skip_btn:t('watch_skip'),
    skip_rating:t('btn_skip_rating'),
    dec_base:t('watch_dec_base'),
    inc_base:t('watch_inc_base'),
    paused:t('watch_paused'),
    pause:t('watch_pause'),
    resume:t('watch_resume'),
    finish:t('watch_finish'),
    cancel:t('watch_cancel'),
    cancel_title:t('watch_cancel_title'),
    cancel_lost_n:t('watch_cancel_lost_n'),
    cancel_lost_1:t('watch_cancel_lost_1'),
    cancel_confirm:t('watch_cancel_confirm'),
    keep_training:t('watch_keep_training'),
    sets_count:t('watch_sets_count'),
    back:t('watch_back')
  };
}
function watchState(){
  ensureWatchIds();
  const items=(ST.sd||[]).map((item,idx)=>{
    const ex=item.ex,isBW=ex.note==='bodyweight',isHold=!!ex.holdSecs;
    const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
    const grp=woGroup(idx),pyr=!!isPyramidEx(ex);
    const opts=watchOpts(item,ex,mwBase);
    const setup=watchSetup(item);
    const first=setup?watchFirst(item,ex):null;
    const pr=isHold&&ST.prs&&ST.prs[ex.name];
    const best=pr&&pr.r>0?pr.r:null;
    const wuCount=(item.sets||[]).filter(s=>s.t==='w').length;let wuSeen=0,wSeen=0;
    const sets=(item.sets||[]).map(s=>{
      const isW=s.t==='w',isD=s.t==='d';
      const label=isW?(wuCount>1?'W'+(++wuSeen):'W'):isD?'D':String(++wSeen);
      return{u:s.u,t:s.t,w:s.w,r:s.r,done:!!s.done,label,wl:isBW?bwWeightLabel(s.w):''};
    });
    return{
      u:item.u,
      name:exDisplayName(ex.name),
      note:ex.note||'',
      phoneOnly:false,
      hold:isHold,
      target:isHold?holdTarget(item):null,
      best,
      bw:isBW,
      pyr,
      ramp:pyr?watchRamp(item,ex,mwBase,first?opts.concat(watchFirstWeights(first).map(w=>mwBase>0?Math.max(0,+(w-mwBase).toFixed(1)):Math.max(0,w))):opts):{},
      setup,
      first,
      base:mwBase,
      feel:item.exFeel||null,
      asked:!!item.asked,
      noRate:isMobility(ex),
      g:grp?grp.start:idx,
      ge:grp?grp.end:idx,
      opts,
      sets
    };
  });
  const retIdx=(ST.restEnd&&ST.restInfo&&ST.restInfo.ssReturn!=null)?sdIndexById(ST.restInfo.ssReturn):-1;
  const pausedMs=(ST.pauses||[]).reduce((a,p)=>a+(p&&typeof p.ms==='number'&&isFinite(p.ms)?Math.max(0,p.ms):0),0);
  const state={
    v:2,
    wid:ST.wid,
    rev:WATCH_REV,
    startedAt:ST.t0||Date.now(),
    paused:!!ST.paused,
    pausedAt:ST.paused&&typeof ST.pausedAt==='number'?ST.pausedAt:null,
    pausedMs,
    unit:CFG.unit,
    // resting before the next superset round: the exercise that comes after the rest
    exi:retIdx>=0?retIdx:ST.exi,
    block:watchBlock(),
    holdSet:HOLD_SET_U||null,
    holdId:HOLD_SET_U&&HOLD_ID?HOLD_ID:null,
    holdStart:HOLD_SET_U&&!HOLD_PAUSED&&typeof HOLD_START==='number'&&isFinite(HOLD_START)?HOLD_START:null,
    holdTarget:HOLD_SET_U&&typeof HOLD_TARGET==='number'&&isFinite(HOLD_TARGET)&&HOLD_TARGET>0?HOLD_TARGET:null,
    holdPaused:!!(HOLD_SET_U&&HOLD_PAUSED),
    holdHeldMs:HOLD_SET_U&&typeof HOLD_HELD_MS==='number'&&isFinite(HOLD_HELD_MS)&&HOLD_HELD_MS>0?Math.round(HOLD_HELD_MS):null,
    restRef:(ST.restInfo&&ST.restInfo.setU)||null,
    restStart:(ST.restInfo&&ST.restInfo.startedAt)||null,
    restEnd:ST.restEnd||null,
    restTotal:ST.restTotal||0,
    pending:!!ST.pendingRec,
    health:!!CFG.healthSave,
    done:ST.watchDone?{src:ST.watchDone.src,n:ST.watchDone.n}:null,
    ask:watchAsk(),
    rest:{work:CFG.prefRest,warm:Math.round(CFG.prefRest*0.67)},
    str:watchStrings(),
    items
  };
  if(JSON.stringify(state).length>45000){
    const caps=[40,28,20,14,10,7,5,3,1];
    for(const cap of caps){
      state.items.forEach(it=>{
        if(it.first){
          watchShrinkFirst(it.first,cap);
          if(it.pyr&&it.ramp)watchShrinkRamp(it);
        }
      });
      if(JSON.stringify(state).length<=45000)break;
    }
  }
  return state;
}
function watchPushNow(){
  WATCH_PUSH_TIMER=null;
  if(!watchOn()||!ST.day||(typeof SAVE_FAILS!=='undefined'&&SAVE_FAILS.wip))return;
  const st=watchState();st.rev=0;
  const sig=JSON.stringify(st);
  if(sig===WATCH_LAST_JSON)return;
  WATCH_REV++;st.rev=WATCH_REV;WATCH_LAST_JSON=sig;
  watchPost({action:'state',state:st});
}
function watchPush(immediate){
  if(!watchOn()||!ST.day||WATCH_SUPPRESS_SAVE||WATCH_DRAINING)return;
  if(immediate||document.hidden){
    if(WATCH_PUSH_TIMER){clearTimeout(WATCH_PUSH_TIMER);WATCH_PUSH_TIMER=null;}
    watchPushNow();return;
  }
  if(WATCH_PUSH_TIMER)clearTimeout(WATCH_PUSH_TIMER);
  WATCH_PUSH_TIMER=setTimeout(watchPushNow,150);
}
function watchStarted(){
  if(!watchOn()||!ST.wid)return;
  WATCH_LAST_JSON='';
  if(WATCH_STARTING_FROM_WATCH){
    watchPush(true);
  }else{
    watchPost({action:'start',wid:ST.wid});
  }
}
function watchEnded(wid,how){
  if(!isNative())return;
  if(WATCH_PUSH_TIMER){clearTimeout(WATCH_PUSH_TIMER);WATCH_PUSH_TIMER=null;}
  WATCH_LAST_JSON='';
  watchPost({action:'ended',wid:wid||null,how:how||'saved'});
}
function watchBuildMap(){
  const map={},itemMap={};
  if(ST.sd&&ST.sd.length){
    ST.sd.forEach((it,ei)=>{
      if(it.u)itemMap[it.u]=it.wSet?[ei,it.ex.name,true]:[ei,it.ex.name];
      (it.sets||[]).forEach((s,si)=>{if(s.u)map[s.u]=[ei,si,it.ex.name];});
    });
  }
  return{map,itemMap};
}
function watchMergeLastList(disk,mem){
  const out=disk.slice();
  mem.forEach(m=>{
    if(!m||!m.wid)return;
    const i=out.findIndex(x=>x&&x.wid===m.wid);
    if(i>=0)out[i]=m;else out.push(m);
  });
  return out;
}
function watchReadLastList(){
  try{
    const v=JSON.parse(localStorage.getItem('gp_watch_last')||'null');
    if(!v)return[];
    return Array.isArray(v)?v.filter(x=>x&&typeof x==='object'):[v];
  }catch(e){return[];}
}
function watchReadLast(){
  const list=watchMergeLastList(watchReadLastList(),WATCH_LAST_MEM);
  return list.length?list[list.length-1]:null;
}
function watchFindLast(wid){
  if(!wid)return null;
  const list=watchMergeLastList(watchReadLastList(),WATCH_LAST_MEM);
  for(let i=list.length-1;i>=0;i--){
    if(list[i]&&list[i].wid===wid)return list[i];
  }
  return null;
}
function watchSaveLast(entry){
  if(!isNative())return true; // the website has no watch app
  if(!entry||!entry.wid)return false;
  const list=watchReadLastList().filter(x=>x.wid!==entry.wid);
  list.push(entry);
  while(list.length>3)list.shift();
  try{
    localStorage.setItem('gp_watch_last',JSON.stringify(list));
    WATCH_LAST_MEM=WATCH_LAST_MEM.filter(x=>x.wid!==entry.wid);
    return true;
  }catch(e){
    try{
      localStorage.setItem('gp_watch_last',JSON.stringify([entry]));
      WATCH_LAST_MEM=WATCH_LAST_MEM.filter(x=>x.wid!==entry.wid);
      return true;
    }catch(e2){
      WATCH_LAST_MEM=WATCH_LAST_MEM.filter(x=>x.wid!==entry.wid);
      WATCH_LAST_MEM.push(entry);
      while(WATCH_LAST_MEM.length>3)WATCH_LAST_MEM.shift();
      return false;
    }
  }
}
function watchIsParkedWid(wid){
  if(!wid)return false;
  if(typeof readDoneRecords==='function'){
    const res=readDoneRecords();
    if(!res.ok)return false;
    return res.list.some(r=>r&&r.wid===wid);
  }
  try{
    const v=JSON.parse(localStorage.getItem('gp_done')||'null');
    const list=Array.isArray(v)?v:(v?[v]:[]);
    return list.some(r=>r&&r.wid===wid);
  }catch(e){return false;}
}
function watchOnFinishSaved(rec){
  const wid=(rec&&rec.wid)||ST.wid;
  if(!wid)return;
  const map={},itemMap={},endedHoldIds=[];
  const pushEnded=arr=>{if(Array.isArray(arr))arr.forEach(x=>{if(typeof x==='string'&&x&&!endedHoldIds.includes(x))endedHoldIds.push(x);});};
  if(rec&&rec.watchMap){
    Object.assign(map,rec.watchMap);
    if(rec.watchItemMap)Object.assign(itemMap,rec.watchItemMap);
  }else if(ST.sd&&ST.sd.length&&ST.pendingRec&&ST.pendingRec.cid===rec.cid){
    const wm=watchBuildMap();
    Object.assign(map,wm.map);
    Object.assign(itemMap,wm.itemMap);
  }else{
    const prev=watchFindLast(wid);
    if(prev){if(prev.map)Object.assign(map,prev.map);if(prev.itemMap)Object.assign(itemMap,prev.itemMap);}
  }
  if(rec&&rec.endedHoldIds){
    pushEnded(rec.endedHoldIds);
  }else if(ST.pendingRec&&ST.pendingRec.cid===rec.cid&&Array.isArray(ST.endedHoldIds)){
    pushEnded(ST.endedHoldIds);
  }else{
    const prev=watchFindLast(wid);
    if(prev&&prev.endedHoldIds)pushEnded(prev.endedHoldIds);
  }
  watchSaveLast({wid,cid:rec.cid,ended:Date.now(),how:'saved',map,itemMap,endedHoldIds:endedHoldIds.slice(-20)});
  watchEnded(wid,'saved');
}
function watchOnCancelled(wid){
  if(!wid)return;
  watchSaveLast({wid,ended:Date.now(),how:'cancelled'});
  watchEnded(wid,'cancelled');
}
function watchSyncBoot(){
  if(!watchOn()||watchBlockedByBoot())return;
  if(!ST.day){
    const last=watchReadLast();
    watchEnded(last?last.wid:null,last&&last.how==='cancelled'?'cancelled':'saved');
  }else{
    WATCH_LAST_JSON='';watchPush(true);
  }
  watchWake();
}
function watchConvertWeight(w,fromUnit){
  if(typeof w!=='number'||!isFinite(w))return w;
  if(!fromUnit||fromUnit===CFG.unit)return w;
  const f=fromUnit==='kg'?2.20462:1/2.20462;
  return Math.round(w*f*10)/10;
}
function watchEndRestQuiet(skipNext){
  clearInterval(ST.rt);ST.rt=null;
  try{if(typeof psBeforeEndRest==='function')psBeforeEndRest();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}
  disarmRestAudioKick();
  const isLastSet=ST.restInfo&&ST.restInfo.isLastSet;
  const ssReturn=ST.restInfo?ST.restInfo.ssReturn:null;
  ST.restEnd=null;ST.restInfo=null;
  if(skipNext)return;
  if(ssReturn!=null){const ri=sdIndexById(ssReturn);if(ri>=0){goToExercise(ri);return;}}
  const pending=typeof pendingRatings==='function'?pendingRatings(ST.exi):[];
  if(pending.length){ST.restRated=false;showExFeelFor(pending[0],false);return;}
  if(isLastSet){ST.restRated=false;const grp=woGroup(ST.exi);goToExercise((grp?grp.end:ST.exi)+1);}
  else{ss('wo');renderEx();}
}
function watchAdvanceRest(atMs,skipNext){
  if(ST.paused||!ST.restEnd||typeof atMs!=='number')return false;
  if(ST.restEnd<=atMs){watchEndRestQuiet(skipNext);return true;}
  return false;
}
function watchRedateRec(rec,finAt){
  if(!rec||typeof finAt!=='number'||!isFinite(finAt))return;
  const d=new Date(finAt);
  const durSecs=woElapsed(finAt);
  rec.fin=d.getTime();
  rec.dk=dkey(d);
  rec.mk=mkey(d);
  rec.date=d.toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});
  rec.dur=fmt(durSecs);
}
function watchRebuildPending(){
  if(!ST.pendingRec)return;
  const old=ST.pendingRec;
  const done=ST.sd.reduce((a,item)=>a+item.sets.filter(s=>s.done).length,0);
  ST.pendingRec={
    ...old,
    sets:done,
    exercises:ST.sd.map(item=>({name:item.ex.name,exFeel:item.exFeel||null,note:item.userNote||null,deload:item.deload,sets:item.sets.map(s=>({w:s.w,r:s.r,done:s.done,t:s.t}))}))
  };
}
function watchApplySetValues(item,si,w,r){
  const ex=item.ex,sets=item.sets,s=sets[si],t=s.t,isBW=ex.note==='bodyweight';
  if(typeof w==='number'&&Math.abs(w-s.w)>1e-6){
    s.w=w;s.m=true;
    if(!isBW&&isPyramidEx(ex)&&t==='x'){
      const workIdxs=sets.map((x,j)=>j).filter(j=>sets[j].t==='x');
      if(si===workIdxs[0]){
        workIdxs.forEach((j,pos)=>{if(j!==si&&!sets[j].done){sets[j].w=pyramidWeight(ex,w,pos);sets[j].m=true;}});
      }
    }else{
      sets.forEach((x,j)=>{if(j!==si&&x.t===t&&!x.done){x.w=w;x.m=true;}});
    }
  }
  if(typeof r==='number'&&r!==s.r){
    s.r=r;s.m=true;
    if(!ex.holdSecs&&!(!isBW&&isPyramidEx(ex)&&t==='x')){
      sets.forEach((x,j)=>{if(j!==si&&x.t===t&&!x.done){x.r=r;x.m=true;}});
    }
  }
}
function watchParseWarmupOrd(itemU,setU){
  if(!itemU||!setU)return 0;
  const prefix=itemU+'-w';
  if(setU.indexOf(prefix)!==0)return 0;
  const tail=setU.slice(prefix.length);
  const n=parseInt(tail,10);
  return(n>=1&&String(n)===tail)?n:0;
}
function watchInsertWarmup(sets,itemU,setU,ord,w,r,setMap,ei){
  const rev={};
  if(setMap)Object.keys(setMap).forEach(u=>{const e=setMap[u];if(e&&(ei===undefined||e[0]===ei)&&sets[e[1]])rev[e[1]]=u;});
  let ins=0,seen=0;
  for(let j=0;j<sets.length;j++){
    if(sets[j].t!=='w')break;
    seen++;
    const u=sets[j].u||rev[j];
    const jOrd=watchParseWarmupOrd(itemU,u)||seen;
    if(jOrd>ord)break;
    ins=j+1;
  }
  const s=setMap?{w:typeof w==='number'?w:0,r:typeof r==='number'?r:1,done:true,t:'w'}:{t:'w',w:typeof w==='number'?w:0,r:typeof r==='number'?r:1,done:true,m:true,u:setU};
  sets.splice(ins,0,s);
  return ins;
}
function watchApplyLate(cmd){
  if(cmd.kind==='log'||cmd.kind==='rate'){
    if(watchIsParkedWid(cmd.wid))return'later';
  }
  const last=watchFindLast(cmd.wid);
  if(!last){
    if(typeof WIP_BAD!=='undefined'&&WIP_BAD)return'later';
    return'stale';
  }
  if(last.how==='cancelled')return'stale';
  if(cmd.kind!=='log'&&cmd.kind!=='rate')return'stale';
  const rec=ST.history.find(h=>h&&h.cid===last.cid);
  if(!rec||!Array.isArray(rec.exercises))return'stale';
  if(ST.editSession!=null&&ST.history[ST.editSession]===rec)return'later';
  if(cmd.kind==='log'){
    const cmdHoldId=(typeof cmd.holdId==='string'&&cmd.holdId)?cmd.holdId:null;
    if(cmdHoldId&&Array.isArray(last.endedHoldIds)&&last.endedHoldIds.includes(cmdHoldId))return'ok';
    const ent=last.map&&last.map[cmd.set];
    if(!ent){
      const iEnt=last.itemMap&&last.itemMap[cmd.item];
      const wOrd=iEnt&&iEnt[2]?watchParseWarmupOrd(cmd.item,cmd.set):0;
      if(!wOrd)return'gone';
      const[ei,name]=iEnt;
      const exRec=rec.exercises[ei];
      if(!exRec||exRec.name!==name||!Array.isArray(exRec.sets))return'gone';
      const meta=typeof exerciseMeta==='function'?exerciseMeta(name):null;
      const isHold=!!(meta&&meta.holdSecs);
      let logR=cmd.r;
      if(isHold){
        if(typeof logR!=='number'||!isFinite(logR)||Math.round(logR)<1)return'gone';
        logR=Math.round(logR);
      }
      const wasSets=exRec.sets.slice(),wasN=rec.sets;
      const w=typeof cmd.w==='number'?watchConvertWeight(cmd.w,cmd.unit):0;
      const ins=watchInsertWarmup(exRec.sets,cmd.item,cmd.set,wOrd,w,logR,last.map,ei);
      rec.sets=rec.exercises.reduce((a,e)=>a+(e.sets||[]).filter(s=>s.done).length,0);
      recomputePRs();recomputeBadges();
      if(saveData()){
        const nextMap={};
        Object.keys(last.map||{}).forEach(u=>{
          const m=last.map[u];
          nextMap[u]=(m&&m[0]===ei&&m[1]>=ins)?[m[0],m[1]+1,m[2]]:m;
        });
        nextMap[cmd.set]=[ei,ins,name];
        const prevMem=WATCH_LAST_MEM.slice();
        if(watchSaveLast({...last,map:nextMap}))return'ok';
        WATCH_LAST_MEM=prevMem;
        exRec.sets=wasSets;rec.sets=wasN;recomputePRs();recomputeBadges();saveData();
        return'later';
      }
      exRec.sets=wasSets;rec.sets=wasN;recomputePRs();recomputeBadges();
      return'later';
    }
    const[ei,si,name]=ent;
    const exRec=rec.exercises[ei];
    if(!exRec||exRec.name!==name||!Array.isArray(exRec.sets)||!exRec.sets[si])return'gone';
    if(exRec.sets[si].done)return'dup';
    const meta=typeof exerciseMeta==='function'?exerciseMeta(name):null;
    const isHold=!!(meta&&meta.holdSecs);
    let logR=cmd.r;
    if(isHold){
      if(typeof logR!=='number'||!isFinite(logR)||Math.round(logR)<1)return'gone';
      logR=Math.round(logR);
    }
    const was={...exRec.sets[si]},wasN=rec.sets;
    if(typeof cmd.w==='number')exRec.sets[si].w=watchConvertWeight(cmd.w,cmd.unit);
    if(typeof logR==='number')exRec.sets[si].r=logR;
    exRec.sets[si].done=true;
    rec.sets=rec.exercises.reduce((a,e)=>a+(e.sets||[]).filter(s=>s.done).length,0);
    recomputePRs();recomputeBadges();
    if(saveData())return'ok';
    exRec.sets[si]=was;rec.sets=wasN;recomputePRs();recomputeBadges();
    return'later';
  }
  const iEnt=last.itemMap&&last.itemMap[cmd.item];
  if(!iEnt)return'gone';
  const[ei,name]=iEnt;
  const exRec=rec.exercises[ei];
  if(!exRec||exRec.name!==name)return'gone';
  if(cmd.feel==null)return'ok';
  exRec.exFeel=cmd.feel;
  return saveData()?'ok':'later';
}
function watchAdvanceHold(atMs,skipSetU){
  if(ST.paused||HOLD_PAUSED||HOLD_START===null||HOLD_SET_U===null||!HOLD_TARGET)return false;
  if(skipSetU&&HOLD_SET_U===skipSetU)return false;
  const base=typeof HOLD_HELD_MS==='number'&&isFinite(HOLD_HELD_MS)&&HOLD_HELD_MS>0?HOLD_HELD_MS:0;
  const endAt=HOLD_START+Math.max(0,HOLD_TARGET*1000-base);
  if(atMs<endAt)return false;
  return typeof completeRunningHold==='function'?completeRunningHold(endAt,{silent:true,now:atMs}):false;
}
function watchApply(cmd){
  if(!cmd||typeof cmd!=='object'||!cmd.id||!cmd.kind)return'stale';
  // Stale is always decided before any blocker so old commands never wait forever.
  if(!ST.day||cmd.wid!==ST.wid){
    return watchApplyLate(cmd);
  }
  const holdingThisLog=cmd.kind==='log'&&HOLD_SET_U!=null&&cmd.set===HOLD_SET_U&&!(ST.editDay||watchActiveScreen()==='dayedit'||watchActiveScreen()==='swap');
  if(watchBlock()&&!holdingThisLog)return'later';
  if(ST.watchDone&&cmd.src&&typeof cmd.n==='number'&&ST.watchDone.src===cmd.src&&cmd.n<=ST.watchDone.n)return'dup';
  const markDone=()=>{if(cmd.src&&typeof cmd.n==='number')ST.watchDone={src:cmd.src,n:cmd.n};};
  const at=typeof cmd.at==='number'&&isFinite(cmd.at)?cmd.at:Date.now();
  const cmdHoldId=(typeof cmd.holdId==='string'&&cmd.holdId)?cmd.holdId:null;
  const isEndedHold=id=>!!(id&&Array.isArray(ST.endedHoldIds)&&ST.endedHoldIds.includes(id));
  const resumeForAction=(deferRest)=>{
    if(!ST.paused||typeof applyWoResume!=='function')return;
    const outOfDate=(ST.pauses||[]).some(p=>p&&typeof p.at==='number'&&typeof p.ms==='number'&&at<p.at+p.ms)||(typeof ST.pausedAt==='number'&&at<ST.pausedAt);
    if(!outOfDate)applyWoResume(at,deferRest?{deferRest:true}:undefined);
  };
  const showHoldOnPhone=()=>{
    const cur=watchActiveScreen();
    if(cur==='wo'||cur==='rest'||cur==='exfeel'||cur==='fsw'){
      ss('wo');renderEx();
    }else{
      ST.woScreen='wo';
    }
  };
  if(cmd.kind!=='pause'&&cmd.kind!=='resume'&&cmd.kind!=='cancel'&&cmd.kind!=='finish'){
    watchAdvanceHold(at,holdingThisLog?cmd.set:null);
  }
  if(cmd.kind==='holdStart'){
    if(cmdHoldId&&isEndedHold(cmdHoldId)){markDone();return'ok';}
    const pi=ST.sd.findIndex(it=>it.u===cmd.item);
    if(pi<0){markDone();return'gone';}
    const item=ST.sd[pi],ex=item.ex,isBW=ex.note==='bodyweight';
    const si=item.sets.findIndex(s=>s.u===cmd.set);
    if(si<0){markDone();return'gone';}
    const s=item.sets[si];
    if(s.done){markDone();return'dup';}
    resumeForAction();
    if(HOLD_SET_U===cmd.set&&!HOLD_PAUSED){markDone();return'dup';}
    if((HOLD_IDX!==null||HOLD_ITEM_U!==null)&&typeof finishRunningHold==='function')finishRunningHold();
    const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
    if(!isBW&&typeof cmd.w==='number'&&isFinite(cmd.w)){
      const w=watchConvertWeight(cmd.w,cmd.unit);
      if(Math.abs(w-s.w)>1e-6){
        const dispW=mwBase>0?Math.max(0,+(w-mwBase).toFixed(1)):Math.max(0,w);
        if(ST.pendingRec)watchApplySetValues(item,si,w,undefined);
        else{ST.exi=pi;updSet(si,dispW);}
      }
    }
    const target=typeof cmd.target==='number'&&isFinite(cmd.target)&&cmd.target>0?Math.max(10,Math.min(3600,Math.round(cmd.target))):holdTarget(item);
    item.holdTarget=target;
    if(ST.pendingRec){markDone();return'ok';}
    if(ST.restEnd||ST.rt)watchEndRestQuiet(true);
    HOLD_IDX=si;HOLD_ITEM_U=item.u;HOLD_SET_U=s.u;HOLD_ID=cmdHoldId||newWatchId();HOLD_START=at;HOLD_TARGET=target;HOLD_HELD_MS=0;HOLD_PAUSED=false;HOLD_ALERTED=false;
    if(typeof ensureAudio==='function')ensureAudio();
    if(typeof armRestAudioKick==='function')armRestAudioKick();
    ST.exi=pi;
    showHoldOnPhone();
    if(typeof startHoldTimerInterval==='function'&&!(typeof WATCH_DRAINING!=='undefined'&&WATCH_DRAINING))startHoldTimerInterval(si);
    markDone();return'ok';
  }
  if(cmd.kind==='holdPause'){
    if(cmdHoldId&&(isEndedHold(cmdHoldId)||HOLD_SET_U!==cmd.set||!HOLD_ID||cmdHoldId!==HOLD_ID)){markDone();return'ok';}
    if(HOLD_SET_U===cmd.set&&!HOLD_PAUSED&&HOLD_START!==null){
      if(typeof cancelHoldLogPress==='function')cancelHoldLogPress(false);
      if(at<HOLD_START){markDone();return'ok';}
      const pauseAt=(ST.paused&&typeof ST.pausedAt==='number')?Math.min(at,ST.pausedAt):at;
      const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:30;
      HOLD_HELD_MS=Math.min(target*1000,(HOLD_HELD_MS||0)+Math.max(0,pauseAt-HOLD_START));
      HOLD_START=null;
      HOLD_PAUSED=true;
      clearInterval(HOLD_TIMER);clearTimeout(HOLD_END_TIMER);HOLD_TIMER=null;HOLD_END_TIMER=null;HOLD_LAST_BEEP=null;
      if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();
      const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):ST.sd[ST.exi];
      const s=item&&item.sets?item.sets.find(x=>x&&x.u===cmd.set):null;
      if(s&&!s.done){const secs=Math.floor(HOLD_HELD_MS/1000);if(secs>=1){s.r=secs;s.m=true;}}
      if(!ST.pendingRec&&watchActiveScreen()==='wo')renderEx();
    }
    markDone();return'ok';
  }
  if(cmd.kind==='holdResume'){
    if(cmdHoldId&&(isEndedHold(cmdHoldId)||HOLD_SET_U!==cmd.set||!HOLD_ID||cmdHoldId!==HOLD_ID)){markDone();return'ok';}
    if(HOLD_SET_U===cmd.set&&HOLD_PAUSED){
      if(typeof cancelHoldLogPress==='function')cancelHoldLogPress(false);
      resumeForAction();
      const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:30;
      if((HOLD_HELD_MS||0)>=target*1000){
        HOLD_PAUSED=false;HOLD_START=at;
        if(typeof completeRunningHold==='function')completeRunningHold(at,{silent:true});
      }else{
        HOLD_PAUSED=false;
        HOLD_START=at;
        const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):ST.sd[ST.exi];
        const pi=item?ST.sd.indexOf(item):ST.exi;
        const si=item&&item.sets?item.sets.findIndex(x=>x&&x.u===cmd.set):-1;
        if(typeof ensureAudio==='function')ensureAudio();
        if(typeof armRestAudioKick==='function')armRestAudioKick();
        if(pi>=0)ST.exi=pi;
        if(!ST.pendingRec){
          showHoldOnPhone();
          if(typeof startHoldTimerInterval==='function'&&!(typeof WATCH_DRAINING!=='undefined'&&WATCH_DRAINING))startHoldTimerInterval(si);
        }
      }
    }
    markDone();return'ok';
  }
  if(cmd.kind==='holdReset'){
    if(cmdHoldId&&(isEndedHold(cmdHoldId)||HOLD_SET_U!==cmd.set||!HOLD_ID||cmdHoldId!==HOLD_ID)){markDone();return'ok';}
    if(HOLD_SET_U===cmd.set){
      if(typeof cancelHoldLogPress==='function')cancelHoldLogPress(false);
      const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):ST.sd[ST.exi];
      const s=item&&item.sets?item.sets.find(x=>x&&x.u===cmd.set):null;
      if(typeof recordEndedHoldId==='function')recordEndedHoldId(HOLD_ID);
      clearHoldTimer();
      if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();
      if(s&&!s.done){s.r=0;s.m=false;}
      if(!ST.pendingRec&&watchActiveScreen()==='wo')renderEx();
    }
    markDone();return'ok';
  }
  if(cmd.kind==='holdStop'){
    if(cmdHoldId&&(isEndedHold(cmdHoldId)||HOLD_SET_U!==cmd.set||!HOLD_ID||cmdHoldId!==HOLD_ID)){markDone();return'ok';}
    if(HOLD_SET_U===cmd.set){
      const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):ST.sd[ST.exi];
      const s=item&&item.sets?item.sets.find(x=>x&&x.u===cmd.set):null;
      const secs=(typeof cmd.secs==='number'&&isFinite(cmd.secs)&&cmd.secs>=1)?Math.round(cmd.secs):holdHeldSecs();
      if(typeof recordEndedHoldId==='function')recordEndedHoldId(HOLD_ID);
      clearHoldTimer();
      if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();
      if(s&&!s.done){s.r=secs;s.m=true;}
      if(!ST.pendingRec&&watchActiveScreen()==='wo')renderEx();
    }
    markDone();return'ok';
  }
  if(cmd.kind==='log'){
    if(cmdHoldId&&(isEndedHold(cmdHoldId)||(HOLD_SET_U===cmd.set&&HOLD_ID&&cmdHoldId!==HOLD_ID))){markDone();return'ok';}
    resumeForAction(true);
    const pi=ST.sd.findIndex(it=>it.u===cmd.item);
    if(pi<0){watchAdvanceRest(at,false);markDone();return'gone';}
    const item=ST.sd[pi],ex=item.ex,isBW=ex.note==='bodyweight',isHold=!!ex.holdSecs;
    const si=item.sets.findIndex(s=>s.u===cmd.set);
    if(si<0){
      const wOrd=item.wSet?watchParseWarmupOrd(item.u,cmd.set):0;
      if(!wOrd){watchAdvanceRest(at,false);markDone();return'gone';}
      let logR=cmd.r;
      if(isHold){
        if(typeof logR!=='number'||!isFinite(logR)||Math.round(logR)<1){watchAdvanceRest(at,false);markDone();return'gone';}
        logR=Math.round(logR);
      }
      const w=typeof cmd.w==='number'?watchConvertWeight(cmd.w,cmd.unit):0;
      watchInsertWarmup(item.sets,item.u,cmd.set,wOrd,w,logR,null);
      if(ST.pendingRec){
        watchRebuildPending();
      }else if(ST.exi===pi&&watchActiveScreen()==='wo'){
        renderEx();
      }
      markDone();return'ok';
    }
    if(item.sets[si].done){watchAdvanceRest(at,false);markDone();return'dup';}
    let logR=cmd.r;
    if(isHold){
      if(typeof logR!=='number'||!isFinite(logR)||Math.round(logR)<1){watchAdvanceRest(at,false);markDone();return'gone';}
      logR=Math.round(logR);
      if(typeof cmd.tgt==='number'&&isFinite(cmd.tgt)&&Math.floor(cmd.tgt)===cmd.tgt){
        item.holdTarget=Math.max(10,Math.min(3600,cmd.tgt));
      }
    }
    if(holdingThisLog&&typeof clearHoldTimer==='function'){if(typeof recordEndedHoldId==='function')recordEndedHoldId(HOLD_ID);clearHoldTimer();if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();}
    if(cmdHoldId&&typeof recordEndedHoldId==='function')recordEndedHoldId(cmdHoldId);
    // Suppress rest navigation only after confirming the target exists and is undone.
    watchAdvanceRest(at,true);
    const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
    const w=typeof cmd.w==='number'?watchConvertWeight(cmd.w,cmd.unit):undefined;
    if(ST.pendingRec){
      watchApplySetValues(ST.sd[pi],si,w,logR);
      ST.sd[pi].sets[si].done=true;
      watchRebuildPending();
      markDone();return'ok';
    }
    if(ST.restEnd||ST.rt)watchEndRestQuiet(true);
    if(ST.plateIdx!==null)ST.plateIdx=null;
    ST.exi=pi;
    const cur=ST.sd[pi].sets[si];
    if(typeof w==='number'&&Math.abs(w-cur.w)>1e-6){
      if(isBW){
        const wantMode=w>0?'add':w<0?'asst':'bw';
        const curMode=()=>ST.sd[pi].sets[si].w>0?'add':ST.sd[pi].sets[si].w<0?'asst':'bw';
        for(let k=0;k<3&&curMode()!==wantMode;k++)cycleBWMode(si);
        if(wantMode!=='bw')updBWMag(si,Math.abs(w));
      }else{
        const dispW=mwBase>0?Math.max(0,+(w-mwBase).toFixed(1)):Math.max(0,w);
        updSet(si,dispW);
      }
    }
    if(typeof logR==='number'&&logR!==ST.sd[pi].sets[si].r){
      updRep(si,logR);
    }
    if(!ST.sd[pi].sets[si].done)dset(si);
    if(ST.restEnd){
      if(ST.restInfo){ST.restInfo.setU=cmd.set;ST.restInfo.startedAt=at;}
      ST.restEnd=at+(ST.restTotal||ST.rs||0)*1000;
      ST.rs=Math.max(0,Math.round((ST.restEnd-Date.now())/1000));
      updT();
    }
    markDone();return'ok';
  }
  // Advance any rest that already ended before this command's tap time.
  watchAdvanceRest(at,false);
  if(cmd.kind==='rate'){
    const pi=ST.sd.findIndex(it=>it.u===cmd.item);
    if(pi<0){markDone();return'gone';}
    const feel=cmd.feel||null;
    const scr=watchActiveScreen();
    const shownPending=pendingRatings(ST.exi)[0]||null;
    ST.sd[pi].asked=true;
    if(feel!=null)ST.sd[pi].exFeel=feel;
    if(ST.pendingRec){
      watchRebuildPending();
      markDone();return'ok';
    }
    if(scr==='exfeel'){
      if(ST.manualFeelId!=null){
        if(ST.manualFeelId===cmd.item){
          ST.manualFeelId=null;ST.restExpired=null;
          nextEx();
        }
      }else if(shownPending&&shownPending.u===cmd.item){
        ST.restExpired=null;
        const nextPending=pendingRatings(ST.exi);
        if(nextPending.length)showExFeelFor(nextPending[0],false);
        else{const grp=woGroup(ST.exi);goToExercise((grp?grp.end:ST.exi)+1);}
      }
    }else if(scr==='rest'&&ST.restInfo&&ST.restInfo.isLastSet){
      if(shownPending&&shownPending.u===cmd.item){
        ST.restExpired=null;
        const nextPending=pendingRatings(ST.exi);
        if(nextPending.length>0){ST.restRated=false;renderRestFeel(nextPending[0].u);}
        else{ST.restRated=true;if(feel!=null)renderRestFeel(cmd.item);else gid('r-feel').style.display='none';}
        try{if(typeof psOnRestRated==='function')psOnRestRated();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}
      }
    }else if(scr==='wo'){
      renderEx();
    }
    markDone();return'ok';
  }
  if(cmd.kind==='skip'){
    resumeForAction(true);
    if(ST.restInfo&&ST.restInfo.setU===cmd.ref){
      if(typeof ST.restInfo.startedAt==='number'&&at<ST.restInfo.startedAt){markDone();return'ok';}
      ST.restExpired=null;watchEndRestQuiet(false);
    }else if(ST.restExpired&&ST.restExpired.setU===cmd.ref){
      if(typeof ST.restExpired.startedAt==='number'&&at<ST.restExpired.startedAt){markDone();return'ok';}
      ST.restExpired=null;
    }
    markDone();return'ok';
  }
  if(cmd.kind==='add'){
    resumeForAction(true);
    if(ST.pendingRec){markDone();return'ok';}
    const d=Number(cmd.secs)||15;
    if(ST.restInfo&&ST.restInfo.setU===cmd.ref){
      if(typeof ST.restInfo.startedAt==='number'&&at<ST.restInfo.startedAt){markDone();return'ok';}
      ST.restEnd=(ST.restEnd||at)+d*1000;
      ST.restTotal=Math.max(0,(ST.restTotal||0)+d);
      ST.rs=Math.max(0,Math.round((ST.restEnd-Date.now())/1000));
      updT();
    }else if(ST.restExpired&&ST.restExpired.setU===cmd.ref&&at<=ST.restExpired.end){
      const re=ST.restExpired;
      if(typeof re.startedAt==='number'&&at<re.startedAt){markDone();return'ok';}
      const newEnd=re.end+d*1000;
      const newTotal=Math.max(0,(re.total||0)+d);
      if(newEnd>Date.now()){
        const exIdx=sdIndexById(re.exi);
        const item=exIdx>=0?ST.sd[exIdx]:null;
        const ssReturn=re.ssReturn!=null?re.ssReturn:null;
        const retIdx=sdIndexById(ssReturn);
        const nextItem=ssReturn!=null?(retIdx>=0?ST.sd[retIdx]:null):item;
        const nextSet=nextItem?nextItem.sets.find(x=>!x.done):null;
        if(item&&(ssReturn==null||(nextItem&&nextSet))){
          // Only restore the rest; any pending rating questions follow from state.
          ST.manualFeelId=null;
          const info={si:0,done:{u:re.setU,t:'x'},next:nextSet||null,isLastSet:!!re.isLastSet,ssReturn,setU:re.setU,startedAt:re.startedAt!=null?re.startedAt:null};
          const prevExi=ST.exi;
          try{
            ST.exi=exIdx;
            const en=gid('r-en');
            if(en)en.textContent=exDisplayName(item.ex.name);
            renderRestNext(item.ex,info);
          }catch(e){
            ST.exi=prevExi;
            throw e;
          }
          ST.restEnd=newEnd;ST.restTotal=newTotal;
          ST.restInfo=info;
          ST.rs=Math.max(0,Math.round((newEnd-Date.now())/1000));
          ST.restExpired=null;
          updT();ss('rest',true);startRestCountdown();
        }
      }else{
        re.end=newEnd;re.total=newTotal;
      }
    }
    markDone();return'ok';
  }
  if(cmd.kind==='first'){
    const pi=ST.sd.findIndex(it=>it.u===cmd.item);
    if(pi<0){markDone();return'gone';}
    if(!watchSetup(ST.sd[pi])){markDone();return'dup';}
    const w=typeof cmd.w==='number'&&isFinite(cmd.w)?Math.max(0,watchConvertWeight(cmd.w,cmd.unit)):NaN;
    if(isNaN(w)){markDone();return'gone';}
    applyFirstWeight(pi,w);
    if(ST.pendingRec){watchRebuildPending();}
    else if(pi===ST.exi&&watchActiveScreen()==='fsw'){ss('wo');renderEx();}
    markDone();return'ok';
  }
  if(cmd.kind==='base'){
    const mk=mwKey(cmd.k||'');
    if(!mk){markDone();return'gone';}
    const isCurrent=!!(ST.mwCurrent&&mwKey(ST.mwCurrent)===mk);
    const isQueued=(ST.mwQueue||[]).some(q=>mwKey(q)===mk);
    const alreadyKnown=ST.mw[mk]!==undefined;
    if(alreadyKnown&&!isCurrent&&!isQueued){markDone();return'dup';}
    if(alreadyKnown){
      if(typeof rebuildMachineItems==='function')rebuildMachineItems(mk);
    }else{
      const val=typeof cmd.w==='number'&&isFinite(cmd.w)&&cmd.w>0?watchConvertWeight(cmd.w,cmd.unit):0;
      if(!applyMachineWeight(mk,val))return'later';
    }
    ST.mwQueue=(ST.mwQueue||[]).filter(q=>mwKey(q)!==mk);
    if(isCurrent){
      if(ST.mwQueue.length){
        ST.mwCurrent=ST.mwQueue.shift();
        if(watchActiveScreen()==='mw')renderMWScreen();
      }else{
        ST.mwCurrent=null;
        if(watchActiveScreen()==='mw'){ss('wo');renderEx();}
      }
    }
    if(ST.pendingRec)watchRebuildPending();
    markDone();return'ok';
  }
  if(cmd.kind==='pause'){
    const outOfDate=(ST.pauses||[]).some(p=>p&&typeof p.at==='number'&&typeof p.ms==='number'&&at<p.at+p.ms)||(ST.paused&&typeof ST.pausedAt==='number'&&at<ST.pausedAt);
    if(!ST.paused&&!outOfDate){
      watchAdvanceHold(at,null);
      watchAdvanceRest(at,false);
      if(typeof applyWoPause==='function')applyWoPause(at);
    }
    markDone();return'ok';
  }
  if(cmd.kind==='resume'){
    const outOfDate=(ST.pauses||[]).some(p=>p&&typeof p.at==='number'&&typeof p.ms==='number'&&at<p.at+p.ms)||(ST.paused&&typeof ST.pausedAt==='number'&&at<ST.pausedAt);
    if(ST.paused&&!outOfDate){
      if(typeof applyWoResume==='function')applyWoResume(at);
    }
    markDone();return'ok';
  }
  if(cmd.kind==='cancel'){
    doCancelWorkout();
    return'ok';
  }
  if(cmd.kind==='finish'){
    if(!ST.pendingRec){
      watchAdvanceHold(at,null);
      watchAdvanceRest(at,false);
      finishWo(at);
    }
    else watchRedateRec(ST.pendingRec,at);
    if(ST.wid)ST.pendingRec.wid=ST.wid;
    const saved=submitFeel(cmd.feel||'good',{fromWatch:true});
    if(!saved)return'later';
    markDone();return'ok';
  }
  return'stale';
}
function watchDrainBeforeFinish(){
  if(!watchOn())return null;
  if(WATCH_FINISH_WAIT)return WATCH_FINISH_WAIT;
  const p=Promise.race([watchWake(),new Promise(r=>setTimeout(r,1500))]);
  WATCH_FINISH_WAIT=p.finally(()=>{WATCH_FINISH_WAIT=null;});
  return WATCH_FINISH_WAIT;
}
// One run at a time; a wake during a run shares its promise, so the iPhone app
// keeps the page awake until the new command is applied too.
function watchWake(){
  if(!watchOn()||watchBlockedByBoot())return Promise.resolve();
  if(!WATCH_READY){
    if(!WATCH_READY_WAIT)WATCH_READY_WAIT=new Promise(r=>{WATCH_READY_RESOLVE=r;});
    return WATCH_READY_WAIT;
  }
  if(WATCH_RUN){WATCH_AGAIN=true;return WATCH_RUN;}
  WATCH_RUN=watchDrain().finally(()=>{WATCH_RUN=null;if(WATCH_AGAIN)return watchWake();});
  return WATCH_RUN;
}
// The watch is switched off while an overdue hold waited for it: end the hold here.
function watchReleaseDeferredHold(){
  if(!HOLD_DEFERRED_WATCH)return;
  watchCancelDeferRetry();HOLD_DEFERRED_WATCH=false;WATCH_BATCH_BLOCKED=false;
  startHoldTimerInterval(HOLD_IDX);
}
async function watchDrain(){
    do{
      WATCH_AGAIN=false;
      const deferring=typeof HOLD_DEFERRED_WATCH!=='undefined'&&!!HOLD_DEFERRED_WATCH;
      const resp=deferring?await watchPullWithTimeout(3000):await watchPost({action:'pull'});
      const validResp=!!(resp&&typeof resp==='object'&&Array.isArray(resp.cmds));
      const cmds=validResp?resp.cmds:[];
      const ack=[];
      let blocked=false;
      if(deferring){
        if(!validResp){
          WATCH_DEFER_FAILS++;
          // Known commands are waiting after a failed save: keep asking, never end the hold without them.
          if(WATCH_DEFER_FAILS>=4&&!WATCH_BATCH_BLOCKED){
            watchCancelDeferRetry();
            HOLD_DEFERRED_WATCH=false;
          }else{
            const delay=WATCH_DEFER_BACKOFF[Math.min(WATCH_DEFER_FAILS-1,WATCH_DEFER_BACKOFF.length-1)];
            if(WATCH_DEFER_TIMER)clearTimeout(WATCH_DEFER_TIMER);
            WATCH_DEFER_TIMER=setTimeout(()=>{WATCH_DEFER_TIMER=null;if(watchOn()&&typeof HOLD_DEFERRED_WATCH!=='undefined'&&HOLD_DEFERRED_WATCH)watchWake();},delay);
          }
        }else{
          watchCancelDeferRetry();
        }
      }
      const deferBlocked=deferring&&!validResp&&typeof HOLD_DEFERRED_WATCH!=='undefined'&&!!HOLD_DEFERRED_WATCH;
      WATCH_DRAINING=true;
      try{
        for(const cmd of cmds){
          let res,threw=false;
          const prevSuppress=WATCH_SUPPRESS_SAVE;
          WATCH_SUPPRESS_SAVE=true;
          try{res=watchApply(cmd);}
          catch(e){
            threw=true;
            const id=cmd&&cmd.id?String(cmd.id):'';
            if(id){
              const fails=(WATCH_FAILS[id]||0)+1;
              if(fails>=3){
                delete WATCH_FAILS[id];
                if(ST.day&&cmd.src&&typeof cmd.n==='number')ST.watchDone={src:cmd.src,n:cmd.n};
                res='gone';
              }else{
                WATCH_FAILS[id]=fails;
                res='later';
              }
            }else{res='gone';}
          }
          finally{WATCH_SUPPRESS_SAVE=prevSuppress;}
          if(res==='later'){blocked=true;break;}
          if(!threw&&cmd&&cmd.id&&WATCH_FAILS[cmd.id])delete WATCH_FAILS[cmd.id];
          if(ST.day){
            saveInProgress();
            if(SAVE_FAILS.wip){blocked=true;break;}
          }
          ack.push(cmd.id);
        }
      }finally{WATCH_DRAINING=false;}
      if(!blocked&&deferring&&validResp&&typeof HOLD_DEFERRED_WATCH!=='undefined'){
        HOLD_DEFERRED_WATCH=false;
      }
      let holdFinished=false;
      if(!blocked&&!deferBlocked&&ST.day&&!ST.paused&&!HOLD_PAUSED&&HOLD_START!==null&&HOLD_SET_U!==null&&HOLD_TARGET&&holdTotalHeldMs(Date.now())>=HOLD_TARGET*1000){
        const base=typeof HOLD_HELD_MS==='number'&&isFinite(HOLD_HELD_MS)&&HOLD_HELD_MS>0?HOLD_HELD_MS:0;
        const endAt=HOLD_START+Math.max(0,HOLD_TARGET*1000-base);
        holdFinished=typeof completeRunningHold==='function'?!!completeRunningHold(endAt,{silent:true}):false;
        saveInProgress();
        if(SAVE_FAILS.wip)blocked=true;
      }else if(!blocked&&!deferBlocked&&ST.day&&!ST.paused&&!HOLD_PAUSED&&HOLD_START!==null&&HOLD_SET_U!==null&&!HOLD_TIMER&&typeof startHoldTimerInterval==='function'){
        const hItem=ST.sd&&ST.sd.find(it=>it&&it.u===HOLD_ITEM_U);
        const hi=hItem&&hItem.sets?hItem.sets.findIndex(x=>x&&x.u===HOLD_SET_U):-1;
        startHoldTimerInterval(hi);
      }
      if(!blocked&&ST.day&&!watchBlock()&&watchAdvanceRest(Date.now(),false)){
        saveInProgress();
        if(SAVE_FAILS.wip)blocked=true;
      }
      if(!blocked&&ST.day&&ST.restEnd&&ST.restEnd>Date.now()&&!ST.rt&&!ST.paused&&!ST.pendingRec&&typeof startRestCountdown==='function'){
        startRestCountdown();
      }
      if(!blocked&&ST.day&&!ST.restEnd&&!ST.pendingRec&&!watchBlock()&&watchActiveScreen()==='wo'&&(cmds.length||holdFinished)){
        renderEx();
      }
      if(blocked){
        // Commands are still waiting after a failed save: the hold must not end by the clock before they ran.
        if(SAVE_FAILS.wip&&HOLD_START!==null&&HOLD_SET_U!==null){
          HOLD_DEFERRED_WATCH=true;WATCH_BATCH_BLOCKED=true;
          clearInterval(HOLD_TIMER);clearTimeout(HOLD_END_TIMER);HOLD_TIMER=null;HOLD_END_TIMER=null;
        }
        const delay=WATCH_DEFER_BACKOFF[Math.min(WATCH_RETRY_FAILS,WATCH_DEFER_BACKOFF.length-1)];
        WATCH_RETRY_FAILS++;
        if(WATCH_RETRY_TIMER)clearTimeout(WATCH_RETRY_TIMER);
        WATCH_RETRY_TIMER=setTimeout(()=>{WATCH_RETRY_TIMER=null;if(watchOn())watchWake();},delay);
      }else{
        if(WATCH_RETRY_TIMER){clearTimeout(WATCH_RETRY_TIMER);WATCH_RETRY_TIMER=null;}
        WATCH_RETRY_FAILS=0;
        if(validResp)WATCH_BATCH_BLOCKED=false;
      }
      if(ack.length)await watchPost({action:'done',ids:ack});
      if(!blocked&&ST.day&&(ack.length||holdFinished))watchPush(true);
    }while(WATCH_AGAIN);
}
function watchProfileDirty(){
  const orig=typeof SETTINGS_ORIG!=='undefined'?SETTINGS_ORIG:null;
  if(orig){
    const fn=gid('set-fname');if(fn&&fn.value!==orig.fname)return true;
    const ln=gid('set-lname');if(ln&&ln.value!==orig.lname)return true;
    const bw=gid('set-bw');if(bw&&bw.value!==orig.bw)return true;
    const ht=gid('set-ht');if(ht&&ht.value!==orig.ht)return true;
    const bf=gid('set-bf');if(bf&&bf.value!==orig.bf)return true;
    return false;
  }
  const fn=gid('set-fname');if(fn&&fn.value.trim()!==(CFG.firstName||''))return true;
  const ln=gid('set-lname');if(ln&&ln.value.trim()!==(CFG.lastName||''))return true;
  const bw=gid('set-bw');
  if(bw){
    const raw=bw.value.trim();
    if(raw===''||Math.abs(parseFloat(raw)-curBW())>1e-6)return true;
  }
  const ht=gid('set-ht');
  if(ht){
    const raw=ht.value.trim(),cur=CFG.ht==null?'':String(CFG.ht);
    if(raw!==cur)return true;
  }
  const bf=gid('set-bf');
  if(bf){
    const raw=bf.value.trim(),cur=CFG.bf==null?'':String(CFG.bf);
    if(raw!==cur)return true;
  }
  return false;
}
function watchStartRefusal(){
  if(!watchOn())return'off';
  if(watchBlockedByBoot())return'busy';
  if(typeof SAVE_FAILS!=='undefined'&&SAVE_FAILS.wip)return'busy';
  if(typeof curRev==='function'&&typeof MY_REV==='number'&&curRev()!==MY_REV)return'busy';
  if(ST.day||ST.pendingRec)return'running';
  if(typeof readDoneRecords==='function'){
    const dr=readDoneRecords();
    if(!dr.ok||dr.list.length>0)return'busy';
  }else{
    try{if(localStorage.getItem('gp_done'))return'busy';}catch(e){return'busy';}
  }
  if(!WATCH_READY)return'busy';
  // What's new holds no input: it may be open right after an update, and a start closes it.
  if(typeof MODAL_STACK!=='undefined'&&MODAL_STACK.some(m=>m.id!=='whatsnew-sheet'))return'busy';
  if(ST.editDay||ST.editProg||ST.progDraft||ST.editSession!=null||HOLD_IDX!==null||HOLD_ITEM_U!==null)return'busy';
  const scr=watchActiveScreen();
  if(scr==='home'||scr==='sum')return null;
  if(scr==='setprofile')return watchProfileDirty()?'busy':null;
  if(WATCH_ALLOWED_SETTINGS.has(scr))return null;
  return'busy';
}
function watchDayStrings(){
  return{
    suggested:t('day_suggested_badge'),
    exercises_suffix:t('exercises_count_suffix'),
    open_phone:t('watch_open_phone'),
    retry:t('watch_retry'),
    starting:t('watch_starting'),
    refused:t('watch_refused_busy'),
    done:t('btn_done_check'),
    start:t('watch_start'),
    back:t('watch_back')
  };
}
function gpWatchDays(){
  const why=watchStartRefusal();
  if(why){
    if(why==='running'&&ST.day){WATCH_LAST_JSON='';watchPush(true);}
    return{ok:false,why};
  }
  if(watchActiveScreen()==='sum'&&WATCH_SUM_FROM_WATCH){
    const sp=typeof gid==='function'?gid('share-preview-wrap'):null;
    const shareOpen=!!(sp&&sp.style.display!=='none'&&getComputedStyle(sp).display!=='none');
    if(!shareOpen){
      WATCH_SUM_FROM_WATCH=false;
      if(typeof clearSumMetricsTimers==='function')clearSumMetricsTimers();
      if(typeof ss==='function')ss('home');
    }
  }
  const splitDays=typeof getSplitDays==='function'?getSplitDays():[];
  const sug=typeof suggested==='function'?suggested():null;
  const days=[];
  splitDays.forEach(k=>{
    if(k==='rest')return;
    const exList=typeof getEffectiveDayExercises==='function'?getEffectiveDayExercises(k):[];
    if(!Array.isArray(exList)||!exList.length)return;
    days.push({id:String(k),name:getDayName(k),n:exList.length,sug:k===sug});
  });
  days.sort((a,b)=>(a.sug===b.sug)?0:(a.sug?-1:1));
  return{ok:true,days,str:watchDayStrings()};
}
function watchFindStartReq(reqId){
  if(typeof reqId!=='string'||!reqId)return null;
  for(let i=WATCH_START_REQS.length-1;i>=0;i--){
    if(WATCH_START_REQS[i].id===reqId)return WATCH_START_REQS[i].res;
  }
  return null;
}
function watchRememberStartReq(reqId,res){
  if(typeof reqId!=='string'||!reqId)return;
  WATCH_START_REQS.push({id:reqId,res});
  while(WATCH_START_REQS.length>20)WATCH_START_REQS.shift();
}
function gpWatchStartDay(id,reqId,atMs){
  const cached=watchFindStartReq(reqId);
  if(cached)return cached;
  if(typeof id!=='string'||!id){
    const res={ok:false,why:'invalid'};
    watchRememberStartReq(reqId,res);
    return res;
  }
  if(typeof atMs==='number'&&isFinite(atMs)&&(Date.now()-atMs>10000)){
    const res={ok:false,why:'stale'};
    watchRememberStartReq(reqId,res);
    return res;
  }
  const why=watchStartRefusal();
  if(why){
    if(why==='running'&&ST.day){WATCH_LAST_JSON='';watchPush(true);}
    const res={ok:false,why};
    watchRememberStartReq(reqId,res);
    return res;
  }
  const splitDays=typeof getSplitDays==='function'?getSplitDays():[];
  if(id==='rest'||!splitDays.includes(id)){
    const res={ok:false,why:'invalid'};
    watchRememberStartReq(reqId,res);
    return res;
  }
  const exList=typeof getEffectiveDayExercises==='function'?getEffectiveDayExercises(id):[];
  if(!Array.isArray(exList)||!exList.length){
    const res={ok:false,why:'invalid'};
    watchRememberStartReq(reqId,res);
    return res;
  }
  if(MODAL_STACK.length)closeWhatsNew();
  WATCH_STARTING_FROM_WATCH=true;
  try{startDay(id);}finally{WATCH_STARTING_FROM_WATCH=false;}
  let savedWip=false;
  try{
    const raw=localStorage.getItem('gp_wip');
    const wip=raw?JSON.parse(raw):null;
    savedWip=!!(wip&&wip.wid===ST.wid&&!(typeof SAVE_FAILS!=='undefined'&&SAVE_FAILS.wip));
  }catch(e){savedWip=false;}
  if(!savedWip){
    if(typeof clearHoldTimer==='function')clearHoldTimer();
    ST.day=null;ST.wid=null;ST.watchDone=null;ST.pendingRec=null;ST.restInfo=null;ST.restEnd=null;ST.restExpired=null;ST.pauses=[];ST.pausedAt=null;ST.woScreen=null;ST.manualFeelId=null;
    if(typeof clearEditState==='function')clearEditState();
    clearInProgress();releaseWakeLock();
    clearInterval(ST.rt);clearInterval(ST.et);ST.rt=null;ST.et=null;ST.paused=false;
    WATCH_LAST_JSON='';
    if(typeof refreshHome==='function')refreshHome();
    if(typeof ss==='function')ss('home');
    const res={ok:false,why:'not_saved'};
    watchRememberStartReq(reqId,res);
    return res;
  }
  const res={ok:true};
  watchRememberStartReq(reqId,res);
  return res;
}
window.gpWatchWake=watchWake;
window.gpWatchDays=gpWatchDays;
window.gpWatchStartDay=gpWatchStartDay;
