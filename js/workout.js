// GainPath: the workout screen, plate calculator and rest/RIR flow
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
let REPLACE_WO_ACTION=null;
function openReplaceWorkoutSheet(onConfirm){
  if(!ST.day){if(onConfirm)onConfirm();return;}
  REPLACE_WO_ACTION=onConfirm||null;
  const body=gid('replacewo-body');
  if(body)body.textContent=t('replacewo_body').replace('{day}',getDayName(ST.day));
  gid('replacewo-overlay').style.display='block';gid('replacewo-sheet').style.display='block';
  document.body.style.overflow='hidden';
  modalOpen('replacewo-sheet',closeReplaceWorkoutSheet,{keep:['replacewo-overlay']});
}
function closeReplaceWorkoutSheet(){
  REPLACE_WO_ACTION=null;
  gid('replacewo-overlay').style.display='none';gid('replacewo-sheet').style.display='none';
  document.body.style.overflow='';
  modalClose('replacewo-sheet');
}
function doReplaceWorkout(){
  const fn=REPLACE_WO_ACTION;
  const wid=ST.wid;
  closeReplaceWorkoutSheet();
  if(typeof clearHoldTimer==='function')clearHoldTimer();
  clearInterval(ST.rt);clearInterval(ST.et);ST.rt=null;ST.et=null;ST.paused=false;
  ST.day=null;ST.wid=null;ST.watchDone=null;ST.endedHoldIds=[];ST.pendingRec=null;ST.restInfo=null;ST.restEnd=null;ST.restExpired=null;
  ST.pauses=[];ST.pausedAt=null;ST.woScreen=null;ST.manualFeelId=null;
  clearEditState();clearInProgress();releaseWakeLock();
  try{if(typeof watchOnCancelled==='function')watchOnCancelled(wid);}catch(e){}
  if(fn)fn();
}
function ensureWorkoutItemIds(){
  const seen=new Set();
  (ST.sd||[]).forEach(it=>{
    if(!it)return;
    if(!it.u||seen.has(it.u))it.u=typeof newWatchId==='function'?newWatchId():('i'+Math.random().toString(36).slice(2,10));
    seen.add(it.u);
    (it.sets||[]).forEach(s=>{
      if(!s)return;
      if(!s.u||seen.has(s.u))s.u=typeof newWatchId==='function'?newWatchId():('s'+Math.random().toString(36).slice(2,10));
      seen.add(s.u);
    });
  });
}
function sdIndexById(ref){
  if(ref==null||!Array.isArray(ST.sd))return -1;
  if(typeof ref==='number')return(ref>=0&&ref<ST.sd.length)?ref:-1;
  return ST.sd.findIndex(it=>it&&it.u===ref);
}
function normalizeRestRefs(refSd){
  if(!Array.isArray(ST.sd))return;
  ensureWorkoutItemIds();
  const src=Array.isArray(refSd)?refSd:ST.sd;
  const toId=ref=>{
    if(ref==null)return null;
    if(typeof ref==='number')return(src[ref]&&src[ref].u)?src[ref].u:null;
    return ref;
  };
  const validId=id=>id!=null&&ST.sd.some(it=>it&&it.u===id)?id:null;
  const norm=ref=>validId(toId(ref));
  ST.sd.forEach(it=>{if(it&&it.exFeel!=null)it.asked=true;});
  ST.manualFeelId=norm(ST.manualFeelId);
  if(ST.restInfo){
    ST.restInfo.ssReturn=norm(ST.restInfo.ssReturn);
    delete ST.restInfo.ssGroupEnd;
  }
  if(ST.restExpired){
    ST.restExpired.exi=norm(ST.restExpired.exi);
    ST.restExpired.ssReturn=norm(ST.restExpired.ssReturn);
    delete ST.restExpired.ssGroupEnd;
  }
}
function ratingGroup(i){
  if(!Array.isArray(ST.sd)||i<0||i>=ST.sd.length)return[];
  const grp=woGroup(i);
  if(!grp)return[ST.sd[i]];
  return ST.sd.slice(grp.start,grp.end+1);
}
function itemHasDoneWork(item){return !!(item&&Array.isArray(item.sets)&&item.sets.some(s=>s.done&&s.t!=='w'));}
function clearItemAsked(item){if(item)delete item.asked;}
function pendingRatings(i){
  const grp=ratingGroup(i);
  if(!grp.length)return[];
  if(grp.some(hasWorkLeft))return[];
  return grp.filter(it=>!isMobility(it.ex)&&itemHasDoneWork(it)&&it.exFeel==null&&!it.asked);
}
function resumeWorkoutScreen(opts){
  const o=opts||{};
  if(!ST.day)return false;
  normalizeRestRefs(ST.sd);
  if(!ST.paused&&ST.restEnd&&ST.restEnd<=Date.now()&&ST.restInfo&&ST.sd[ST.exi]){
    if(typeof endRest==='function'){endRest(true);return true;}
  }
  const scr=o.screen||ST.woScreen||'wo';
  if(scr==='mw'&&ST.mwCurrent){renderMWScreen(!!o.preserveInputs);return true;}
  if(scr==='plate'&&ST.plateIdx!==null&&ST.sd[ST.exi]){
    if(!o.preserveInputs)gid('plate-bar-inp').value='';
    renderPlateCalc();ss('plate');return true;
  }
  if(scr==='fsw'&&ST.sd[ST.exi]){showFSW(ST.sd[ST.exi].ex,!!o.preserveInputs);return true;}
  if(scr==='exfeel'&&ST.sd.length){
    if(ST.manualFeelId!=null){
      const mi=sdIndexById(ST.manualFeelId);
      if(mi>=0&&ST.sd[mi]){showExFeelFor(ST.sd[mi],true);return true;}
      ST.manualFeelId=null;
    }
    const pending=pendingRatings(ST.exi);
    if(pending.length){showExFeelFor(pending[0],false);return true;}
    const grp=woGroup(ST.exi);
    goToExercise((grp?grp.end:ST.exi)+1);return true;
  }
  if(scr==='rest'&&ST.restInfo&&ST.sd[ST.exi]){
    const ex=ST.sd[ST.exi].ex;const{si,done,next,isLastSet,ssReturn}=ST.restInfo;
    const grp=woGroup(ST.exi);
    const isGroupEnd=isLastSet&&ssReturn==null&&grp&&grp.size>1&&!grpHasWorkLeft(grp);
    const grpSize=isGroupEnd?grp.size:0;
    const hasNext=((isGroupEnd?grp.end:ST.exi)+1)<ST.sd.length;
    gid('r-en').textContent=exDisplayName(ex.name);
    gid('r-sl').textContent=restStatusLine(si,done,next,isLastSet,ssReturn!=null,ST.sd[ST.exi].sets,hasNext,grpSize);
    const rsRef=ST.paused&&typeof ST.pausedAt==='number'?ST.pausedAt:Date.now();
    ST.rs=Math.max(0,Math.round(((ST.restEnd||rsRef)-rsRef)/1000));updT();
    gid('r-feel').style.display='none';renderRestNext(ex,ST.restInfo);
    ss('rest',!!o.startPS);
    if(!ST.paused&&ST.restEnd&&ST.restEnd>Date.now()&&!ST.rt)startRestCountdown();
    if(o.startPS){try{if(typeof psOnRestStart==='function')psOnRestStart();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}}
    return true;
  }
  if(scr==='feel'&&ST.pendingRec){
    const ni=gid('feel-note-inp');
    if(ni&&!o.preserveInputs)ni.value=(ST.pendingRec&&ST.pendingRec.note)||'';
    ss('feel');return true;
  }
  if(ST.restEnd&&ST.restEnd>Date.now()&&ST.restInfo&&ST.sd[ST.exi]){
    return resumeWorkoutScreen({...o,screen:'rest'});
  }
  ss('wo');renderEx();return true;
}
function resumeWorkout(){
  if(!ST.day)return;
  resumeWorkoutScreen({preserveInputs:true});
}
function repeatLastWorkout(){
  if(!ST.history.length)return;
  const lastDay=chronologicalHistory().slice(-1)[0].h.day;
  openReplaceWorkoutSheet(()=>startDay(lastDay));
}
function enteredWorkoutItem(item){return item.sets.some(s=>s.done||s.m);}
function newWorkoutItem(ex){
  const mob=isMobility(ex);
  const start=sessionStartWeight(ex,mob?false:ST.deload);
  const sets=buildSets(ex,start.w,mob?false:start.deload);
  const item={sets,ex,firstTime:start.firstTime,wSet:false,deload:mob?undefined:start.deload};
  if(typeof newWatchId==='function')item.u=newWatchId();
  if(typeof assignStableSetIds==='function')assignStableSetIds(item);
  if(start.prefill)item.prefill=start.prefill;
  return item;
}
function startDay(k,exList){
  if(typeof WIP_BAD!=='undefined')WIP_BAD=false;
  if(typeof clearHoldTimer==='function')clearHoldTimer();
  try{if(typeof psOnStartDay==='function')psOnStartDay();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}
  const rawEx=exList||getEffectiveDayExercises(k);const exWithWU=addWarmupFlags(rawEx);
  ST.day=k;ST.wid=typeof newWatchId==='function'?newWatchId():null;ST.watchDone=null;ST.endedHoldIds=[];ST.exi=0;
  ST.deload=deloadOn();
  ST.sd=exWithWU.map(ex=>newWorkoutItem(ex));
  ensureWorkoutItemIds();
  ST.mwQueue=[...new Set(exWithWU.filter(ex=>ex.machine&&ST.mw[mwKey(ex.name)]===undefined).map(ex=>mwKey(ex.name)))];
  clearInterval(ST.rt);ST.rt=null;
  ST.pendingRec=null;ST.restInfo=null;ST.restEnd=null;ST.restRated=false;ST.restExpired=null;
  ST.manualFeelId=null;ST.plateIdx=null;ST.noteEditIdx=null;ST.woScreen=null;ST.editKeepBoundaryLink=false;
  ST.es=0;ST.t0=Date.now();ST.paused=false;ST.pauses=[];ST.pausedAt=null;startEtInterval();updWoPauseBtn();
  if(!isNative()&&CFG.restSound&&'Notification' in window&&Notification.permission==='default'){try{Notification.requestPermission();}catch(e){}}
  gid('wo-tit').textContent=getDayName(k);
  woBanner();
  requestWakeLock();
  healthSyncTrigger('start');
  track('session_start');
  if(ST.mwQueue.length){processMWQueue();}else{ss('wo');renderEx();saveInProgress();}
  try{if(typeof watchStarted==='function')watchStarted();}catch(e){}
}
function woBanner(){
  const show=ST.deload&&(ST.sd||[]).some(it=>it&&!isMobility(it.ex));
  gid('prt-w').innerHTML=show?'<div class="prt" style="background:var(--tint-amber-1);border:1px solid var(--tint-amber-2);color:var(--tint-amber-text)"><i class="ti ti-battery-1" aria-hidden="true"></i> '+t('wk_deload_banner')+'</div>':'';
}
// Data-only conversion lives in the math section (convertUnitData); this
// wrapper re-derives PRs/badges and persists, exactly as before the split.
function convertUnits(from,to){
  if(!convertUnitData(from,to))return;
  recomputePRs();recomputeBadges();saveData();saveCFG();if(ST.day||ST.editDay)saveInProgress();
}
function openPlateCalc(i){
  ST.plateIdx=i;
  gid('plate-bar-inp').value='';
  ss('plate');renderPlateCalc();
  saveInProgress();
}
function closePlateCalc(){ST.plateIdx=null;ss('wo');saveInProgress();}
// Olympic plate colour-coding: [background, label colour]. kg and lbs racks
// use different standard colours, so key by unit.
const PLATE_PAL={
  kg:{25:['#c9403f','#fff'],20:['#3b6fb0','#fff'],15:['#e0b23a','#1a1a1a'],10:['#3e8e5a','#fff'],5:['#ececec','#1a1a1a'],2.5:['#3a3a3a','#fff'],1.25:['#b8bdc4','#1a1a1a']},
  lbs:{45:['#3b6fb0','#fff'],35:['#e0b23a','#1a1a1a'],25:['#3e8e5a','#fff'],10:['#ececec','#1a1a1a'],5:['#c9403f','#fff'],2.5:['#3a3a3a','#fff']}
};
function plateStyle(d){const p=PLATE_PAL[CFG.unit]||PLATE_PAL.kg;return p[d]||['#6b7160','#fff'];}
function plateHeight(d){const denoms=PLATES[CFG.unit]||PLATES.kg;const maxD=denoms[0]||25;return Math.round(46+(d/maxD)*74);}
function plateDiscHTML(d){const st=plateStyle(d);const big=d>=(CFG.unit==='kg'?20:35);const lab=''+d;return '<div class="pc-disc" style="height:'+plateHeight(d)+'px;width:'+(big?21:17)+'px;background:'+st[0]+';color:'+st[1]+';font-size:'+(lab.length>=4?8:10)+'px">'+lab+'</div>';}
function renderPlateCalc(){
  const item=ST.sd[ST.exi];const ex=item.ex;const s=item.sets[ST.plateIdx];if(!s)return;
  gid('plate-target').textContent=s.w+CFG.unit;
  gid('plate-unit').textContent=CFG.unit;
  const barInp=gid('plate-bar-inp');
  if(barInp.value===''){
    const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:null;
    barInp.value=mwBase!==null?mwBase:(CFG.unit==='kg'?20:45);
  }
  const barW=parseFloat(barInp.value)||0;
  const perSide=(s.w-barW)/2;
  const el=gid('plate-result');
  if(perSide<0){el.innerHTML='<div class="pc-msg">'+t('pc_below_bar')+'</div>';return;}
  const{counts,remaining}=calcPlates(perSide);
  if(!counts.length){el.innerHTML='<div class="pc-msg">'+t('pc_just_bar')+'</div>';return;}
  // counts come biggest→smallest; discs biggest first (loaded nearest the collar)
  const discs=[];counts.forEach(c=>{for(let k=0;k<c.n;k++)discs.push(c.d);});
  const right=discs.map(plateDiscHTML).join('');
  const left=discs.slice().reverse().map(plateDiscHTML).join('');
  const bar='<div class="pc-stage"><div class="pc-bar"><div class="pc-sleeve"></div>'+left+'<div class="pc-collar"></div><div class="pc-grip"></div><div class="pc-collar"></div>'+right+'<div class="pc-sleeve"></div></div></div>';
  const summary=counts.map(c=>c.d+(c.n>1?' ×'+c.n:'')).join(' + ');
  el.innerHTML=bar+
    '<div class="pc-sum"><div class="pc-sum-lbl">'+t('pc_per_side')+'</div><div class="pc-sum-val">'+summary+'</div><div class="pc-sum-sub">'+t('pc_bar_load').replace('{w}',barW+CFG.unit)+'</div></div>'+
    (remaining>0.01?'<div class="pc-msg">'+t('pc_cant_make').replace('{w}',(Math.round(remaining*100)/100)+CFG.unit)+'</div>':'');
}
function processMWQueue(){
  if(!ST.mwQueue.length){ST.mwCurrent=null;ss('wo');renderEx();saveInProgress();try{if(typeof watchWake==='function')watchWake();}catch(e){}return;}
  ST.mwCurrent=ST.mwQueue.shift();renderMWScreen();
}
function renderMWScreen(preserve){
  gid('mw-title').textContent=mwDisplayName(ST.mwCurrent);
  gid('mw-desc').innerHTML=t('mw_desc');
  gid('mw-unit').textContent=CFG.unit;
  if(!preserve)gid('mw-inp').value='';
  ss('mw');saveInProgress();
}
function rebuildMachineItems(mk){
  // Rebuilding the sets must not throw away a weight the user planned on the
  // day-edit screen — same precedence startDay() uses.
  ST.sd.forEach(it=>{
    if(mwKey(it.ex.name)!==mk||enteredWorkoutItem(it))return;
    const start=sessionStartWeight(it.ex,ST.deload);
    it.sets=buildSets(it.ex,start.w,start.deload);
    if(typeof assignStableSetIds==='function')assignStableSetIds(it);
    it.deload=start.deload;
    if(start.prefill)it.prefill=start.prefill;else delete it.prefill;
  });
}
function applyMachineWeight(key,val){
  const mk=mwKey(key);
  ST.mw[mk]=val;
  if(!saveData()){delete ST.mw[mk];return false;}
  rebuildMachineItems(mk);
  return true;
}
function saveMW(skip){
  if(!skip){
    const raw=parseFloat(gid('mw-inp').value);
    if(isFinite(raw)&&raw>maxWeight()){alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));return;}
  }
  const val=skip?0:Math.max(0,parseFloat(gid('mw-inp').value)||0);
  if(ST.mwCurrent){
    const mk=mwKey(ST.mwCurrent);ST.mwCurrent=mk;
    if(ST.mw[mk]===undefined){
      if(!applyMachineWeight(mk,val))return;
    }else{
      rebuildMachineItems(mk);
    }
  }
  processMWQueue();
}
function exSlug(name){return name.toLowerCase().replace(/\s+/g,'-');}
function exImgSrc(slug,webp){return webp&&EX_3D[slug]?'images/exercises/3d/'+slug+'.webp':'images/exercises/'+slug+(webp?'.webp':'.png')+(EX_IMG_REV[slug]?'?v='+EX_IMG_REV[slug]:'');}
function exLoopSeq(slug){return EX_LOOP_OFF[slug]?'':(EX_LOOP[slug]||'p');}
function loadExAnim(box){
  const loop=box.querySelector('.ex-loop[data-anim]');if(!loop)return;
  const src=loop.dataset.anim,img=new Image();delete loop.dataset.anim;
  // Keep the strip or its step loop until the sprite loads. Retry on the next expansion if it fails.
  img.onload=()=>{
    loop.style.backgroundImage='url("'+src+'")';
    if(loop.dataset.dur)loop.style.setProperty('--ex-dur',loop.dataset.dur);
    loop.dataset.seq=loop.dataset.seq3d||'n';
    loop.closest('.ex-imgbox').classList.add('ex-hasloop','ex-anim');
  };
  img.onerror=()=>{loop.dataset.anim=src;};img.src=src;
}
const EX_LOOP_ICONS='<svg class="ex-ico-strip" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="5" height="14" rx="1"/><rect x="9.5" y="5" width="5" height="14" rx="1"/><rect x="16" y="5" width="5" height="14" rx="1"/></svg><svg class="ex-ico-play" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
let EX_FLAT=false;// this visit: show the three-pose strip instead of the loop
function toggleExLoop(btn){const box=btn.closest('.ex-imgbox');EX_FLAT=box.classList.toggle('ex-flat');btn.setAttribute('aria-pressed',EX_FLAT?'true':'false');}
function exPictureHtml(ex){
  if(!ex)return '';
  const builtIn=!!(ex.webp&&!ex.custom&&isBuiltInEx(ex.name));
  const imgSlug=builtIn?exSlug(EX_OLD_NAME[ex.name]||ex.name):exSlug(ex.name);
  if(builtIn&&EX_3D[imgSlug]){
    const still=exImgSrc(imgSlug,true),anim='images/exercises/3d/'+imgSlug+'-24.webp',dur=EX_3D[imgSlug][1]+'s',dn=esc(exDisplayName(ex.name));
    return '<div class="ex-imgbox'+(EX_FLAT?' ex-flat':'')+'"><img src="'+esc(still)+'" data-old="images/exercises/'+esc(imgSlug)+'.webp'+(EX_IMG_REV[imgSlug]?'?v='+EX_IMG_REV[imgSlug]:'')+'" alt="'+dn+'" class="ex-img" onerror="exImgFallback(this,'+jsArg(ex.yt||'')+',0)"><div class="ex-loop" data-seq="" data-seq3d="m" data-dur="'+esc(dur)+'" data-anim="'+esc(anim)+'" role="img" aria-label="'+dn+'"></div><button type="button" class="ex-loop-toggle" aria-pressed="'+(EX_FLAT?'true':'false')+'" onclick="toggleExLoop(this)" aria-label="'+esc(t('aria_ex_loop_toggle'))+'">'+EX_LOOP_ICONS+'</button></div>';
  }
  const sq=builtIn?exLoopSeq(imgSlug):'',rev=builtIn?EX_ANIM[imgSlug]:undefined;
  const anim=Number.isInteger(rev)?'images/exercises/anim/'+imgSlug+'.webp'+(rev>0?'?v='+rev:''):'',dn=esc(exDisplayName(ex.name));
  return '<div class="ex-imgbox'+(sq?' ex-hasloop':'')+((sq||anim)&&EX_FLAT?' ex-flat':'')+'"><img src="'+esc(builtIn?exImgSrc(imgSlug,ex.webp):'')+'" alt="'+dn+'" class="ex-img" onerror="exImgFallback(this,'+jsArg(ex.yt||'')+','+(builtIn?0:1)+')">'+((sq||anim)?'<div class="ex-loop" data-seq="'+sq+'"'+(anim?' data-anim="'+esc(anim)+'"':'')+' style="background-image:url(\''+esc(exImgSrc(imgSlug,ex.webp))+'\')" role="img" aria-label="'+dn+'"></div><button type="button" class="ex-loop-toggle" aria-pressed="'+(EX_FLAT?'true':'false')+'" onclick="toggleExLoop(this)" aria-label="'+esc(t('aria_ex_loop_toggle'))+'">'+EX_LOOP_ICONS+'</button>':'')+'</div>';
}
function toggleSetMore(btn){
  const sr=btn.closest('.sr'),panel=sr?sr.nextElementSibling:null;if(!panel||!panel.classList.contains('sr-more'))return;
  const open=panel.style.display==='none';panel.style.display=open?'flex':'none';btn.setAttribute('aria-expanded',open?'true':'false');
  WO_FOLD.openMoreU=open?(sr.dataset.setu||sr.dataset.seti||null):null;
  fitWoSets();
}
function exImgFallback(img,yt,custom){
  // Custom exercises have no bundled image by design — link out to a YouTube
  // search. Built-in exercises DO have an image; if it failed to load (e.g.
  // offline before it was ever cached) show a neutral placeholder instead of
  // the YouTube link, which otherwise wrongly appears on built-in exercises.
  if(custom){
    const a=document.createElement('a');
    a.className='byt';a.href='https://www.youtube.com/results?search_query='+yt;a.target='_blank';
    a.innerHTML='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="4" fill="#fff" fill-opacity=".3"/><path d="M10 9l6 3-6 3V9z" fill="#fff"/></svg>'+t('wk_tutorial');
    img.replaceWith(a);
    return;
  }
  // A phone that viewed the drawn picture before it was replaced still has it offline.
  if(img.dataset.old){img.src=img.dataset.old;delete img.dataset.old;return;}
  const d=document.createElement('div');
  d.className='ex-img ex-img-fallback';
  d.innerHTML='<i class="ti ti-photo-off" style="font-size:30px" aria-hidden="true"></i><span style="font-size:12px;max-width:220px">'+t('img_unavailable_offline')+'</span>';
  const box=img.closest('.ex-imgbox');
  if(box&&!box.classList.contains('ex-anim'))box.classList.remove('ex-hasloop');
  img.replaceWith(d);
}
let WO_DEFER_RENDER=false,WO_RENDER_DEFERRED=false,WO_DEFER_RELEASE_TIMER=null,EX_NOTE_TIMER=null,FEEL_NOTE_TIMER=null;
function woFieldFocused(area,ae){return !!(area&&ae&&area.contains(ae)&&/^(INPUT|TEXTAREA)$/.test(ae.tagName));}
function syncUnloggedRowInputs(){
  const item=ST.sd&&ST.sd[ST.exi],area=gid('ex-area');
  if(!item||!area)return;
  const rows=area.querySelectorAll('.sr'),ex=item.ex,ae=document.activeElement;
  const isBW=ex.note==='bodyweight',mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  item.sets.forEach((s,i)=>{
    if(s.done)return;
    const row=rows[i];if(!row)return;
    const wi=row.querySelector('input.wi');
    if(wi&&wi!==ae){
      const val=isBW?String(Math.abs(s.w)):String(Math.max(0,ex.machine&&mwBase>0?+(s.w-mwBase).toFixed(1):s.w));
      if(wi.value!==val)wi.value=val;
    }
    const ri=row.querySelector('input.ri');
    if(ri&&ri!==ae){
      const val=String(s.r);
      if(ri.value!==val)ri.value=val;
    }
  });
}
function armWoDefer(e){
  const ae=document.activeElement,area=gid('ex-area');
  const holdBtn=e.target&&e.target.closest?e.target.closest('.hold-log-btn'):null;
  if(holdBtn&&area&&area.contains(holdBtn)){
    clearTimeout(WO_DEFER_RELEASE_TIMER);WO_DEFER_RELEASE_TIMER=null;
    WO_DEFER_RENDER=true;
    return;
  }
  if(!woFieldFocused(area,ae))return;
  const target=e.target&&e.target.closest?e.target.closest('button,input,textarea,select,a'):null;
  if(!target||!area.contains(target)||target===ae)return;
  clearTimeout(WO_DEFER_RELEASE_TIMER);WO_DEFER_RELEASE_TIMER=null;
  WO_DEFER_RENDER=true;
}
function finishWoDefer(){
  if(HOLD_LOG_PRESS)return;
  clearTimeout(WO_DEFER_RELEASE_TIMER);WO_DEFER_RELEASE_TIMER=null;
  WO_DEFER_RENDER=false;
  if(!WO_RENDER_DEFERRED)return;
  const area=gid('ex-area'),ae=document.activeElement;
  const woActive=ST.day&&gid('s-wo')&&gid('s-wo').classList.contains('active');
  if(!woActive){WO_RENDER_DEFERRED=false;return;}
  if(woFieldFocused(area,ae)){syncUnloggedRowInputs();return;}
  WO_RENDER_DEFERRED=false;
  renderEx();
}
function scheduleFinishWoDefer(){
  if(!WO_DEFER_RENDER&&!WO_RENDER_DEFERRED)return;
  clearTimeout(WO_DEFER_RELEASE_TIMER);
  WO_DEFER_RELEASE_TIMER=setTimeout(finishWoDefer,0);
}
document.addEventListener('pointerdown',armWoDefer,true);
document.addEventListener('touchstart',armWoDefer,true);
document.addEventListener('pointerup',scheduleFinishWoDefer,true);
document.addEventListener('pointercancel',finishWoDefer,true);
document.addEventListener('touchcancel',finishWoDefer,true);
document.addEventListener('click',scheduleFinishWoDefer,false);
document.addEventListener('focusout',()=>{
  if(!WO_RENDER_DEFERRED)return;
  setTimeout(()=>{
    if(WO_DEFER_RENDER||!WO_RENDER_DEFERRED)return;
    const area=gid('ex-area'),ae=document.activeElement;
    if(ST.day&&gid('s-wo')&&gid('s-wo').classList.contains('active')&&!woFieldFocused(area,ae)){
      WO_RENDER_DEFERRED=false;renderEx();
    }
  },0);
},false);
function deferOrRenderEx(){
  if(WO_DEFER_RENDER||HOLD_LOG_PRESS){WO_RENDER_DEFERRED=true;syncUnloggedRowInputs();saveInProgress();return;}
  renderEx();
}
let HOLD_LOG_PRESS_MS=3000,HOLD_LOG_HINT_MS=1500;
let HOLD_LOG_PRESS=null,HOLD_LOG_HINT_TIMER=null,HOLD_LOG_SUPPRESS_CLICK=false;
// After a full press the finger is still down over a new screen: swallow the click of that touch, however late it
// lifts. The next touch or a key press works normally.
document.addEventListener('pointerdown',()=>{HOLD_LOG_SUPPRESS_CLICK=false;},true);
document.addEventListener('click',e=>{
  if(!HOLD_LOG_SUPPRESS_CLICK)return;
  HOLD_LOG_SUPPRESS_CLICK=false;
  if(e.detail!==0){e.preventDefault();e.stopPropagation();}
},true);
// The finger can lift outside the button, or after the button was replaced.
document.addEventListener('pointerup',e=>holdLogUp(e),true);
document.addEventListener('pointercancel',e=>holdLogCancel(e),true);
function cancelHoldLogPress(showHint){
  const p=HOLD_LOG_PRESS;
  if(p){
    clearTimeout(p.timer);
    HOLD_LOG_PRESS=null;
    if(p.btn&&p.btn.classList)p.btn.classList.remove('is-pressing');
  }
  if(showHint&&p&&p.btn&&p.btn.isConnected){
    clearTimeout(HOLD_LOG_HINT_TIMER);
    p.btn.classList.add('show-hint');
    const b=p.btn;
    HOLD_LOG_HINT_TIMER=setTimeout(()=>{HOLD_LOG_HINT_TIMER=null;if(b&&b.classList)b.classList.remove('show-hint');},HOLD_LOG_HINT_MS);
  }else if(!showHint){
    clearTimeout(HOLD_LOG_HINT_TIMER);HOLD_LOG_HINT_TIMER=null;
    const hb=document.querySelector('.hold-log-btn.show-hint');
    if(hb)hb.classList.remove('show-hint');
  }
  if(!showHint&&WO_DEFER_RENDER)scheduleFinishWoDefer();
}
function holdLogDown(e,btn){
  if(e&&typeof e.button==='number'&&e.button!==0)return;
  cancelHoldLogPress(false);
  if(!HOLD_PAUSED||!HOLD_ID||(HOLD_SET_U===null&&HOLD_IDX===null))return;
  HOLD_LOG_SUPPRESS_CLICK=false;
  clearTimeout(HOLD_LOG_HINT_TIMER);HOLD_LOG_HINT_TIMER=null;
  btn.classList.remove('show-hint');
  btn.style.setProperty('--hold-log-ms',HOLD_LOG_PRESS_MS+'ms');
  void btn.offsetWidth;
  btn.classList.add('is-pressing');
  const holdId=HOLD_ID,pid=e?e.pointerId:null,x=e?e.clientX:0,y=e?e.clientY:0;
  const timer=setTimeout(()=>{
    const cur=HOLD_LOG_PRESS;
    if(!cur||cur.fired)return;
    cur.fired=true;
    HOLD_LOG_PRESS=null;
    if(cur.btn&&cur.btn.classList)cur.btn.classList.remove('is-pressing');
    if(!HOLD_PAUSED||!HOLD_ID||HOLD_ID!==cur.holdId)return;
    HOLD_LOG_SUPPRESS_CLICK=true;
    if(typeof vib==='function')vib(100);
    logPausedHold();
  },HOLD_LOG_PRESS_MS);
  HOLD_LOG_PRESS={timer,btn,pid,x,y,holdId,fired:false};
}
function holdLogMove(e){
  const p=HOLD_LOG_PRESS;
  if(!p||p.pid!==e.pointerId)return;
  if(Math.hypot(e.clientX-p.x,e.clientY-p.y)>24)cancelHoldLogPress(false);
}
function holdLogUp(e){
  const p=HOLD_LOG_PRESS;
  if(!p||p.pid!==e.pointerId)return;
  cancelHoldLogPress(true);
}
function holdLogCancel(e){
  const p=HOLD_LOG_PRESS;
  if(!p||(e&&p.pid!==e.pointerId))return;
  cancelHoldLogPress(false);
}
function holdLogClick(e){
  if(e&&e.detail===0&&!HOLD_LOG_PRESS){
    cancelHoldLogPress(false);
    if(HOLD_PAUSED&&HOLD_ID)logPausedHold();
    return;
  }
  if(e){e.preventDefault();e.stopPropagation();}
}
let WO_FOLD={exKey:'',unfold:null,donePage:0,laterPage:0,openMoreU:null},WO_FIT_RUNNING=false;
function resetWoFoldFor(item){
  const key=(ST.wid||'')+':'+(item&&(item.u||ST.exi));
  if(WO_FOLD.exKey!==key)WO_FOLD={exKey:key,unfold:null,donePage:0,laterPage:0,openMoreU:null};
}
function toggleWoFold(part){
  if(WO_FOLD.unfold===part){WO_FOLD.unfold=null;}
  else{WO_FOLD.unfold=part;if(part==='done')WO_FOLD.donePage=0;if(part==='later')WO_FOLD.laterPage=0;}
  fitWoSets();
}
function pageWoFold(part,delta){
  if(part==='done')WO_FOLD.donePage=Math.max(0,WO_FOLD.donePage+delta);
  else WO_FOLD.laterPage=Math.max(0,WO_FOLD.laterPage+delta);
  fitWoSets();
}
function woGroupBannerText(ssGrp){
  return ssGrp?t(ssGrp.size>2?'wk_circuit_banner':'wk_superset_banner').replace('{g}',String.fromCharCode(64+woGroupLetter(ST.exi))).replace('{p}',ssGrp.pos).replace('{n}',ssGrp.size):'';
}
function buildWoNotices(item,ex,sets,mwBase,isBW,mob){
  const out=[];
  if(!item.deload&&item.prefill){
    const acts=!enteredWorkoutItem(item)?'<button type="button" class="bg" data-act="undo-prefill" onclick="undoPrefill()">'+esc(t('btn_undo'))+'</button>':'';
    out.push({kind:'prefill',isSug:true,icon:'ti-link',html:t('prefill_note').replace('{src}',esc(exDisplayName(item.prefill.src))).replace('{n}',item.prefill.weeks),acts});
  }
  if(!item.deload&&!item.prefill&&!item.sugDone&&!sets.some(s=>s.done)&&!isBW&&!ex.holdSecs&&!mob&&plannedWeight(ex)===undefined){
    const fw=sets.find(s=>s.t!=='w');const brk=fw?breakSuggest(ex,fw.w):null;const sync=fw&&!brk?syncSuggest(ex,fw.w,fw.r):null;const sug=fw&&!brk&&!sync?suggestWeight(ex,fw.w):null;
    if(brk){const bd=ex.machine&&mwBase>0?(+(brk.newW-mwBase).toFixed(1)):brk.newW;out.push({kind:'break',isSug:true,icon:'ti-player-pause',html:t('break_chip').replace('{n}',brk.weeks).replace('{w}','<strong>'+bd+CFG.unit+'</strong>'),acts:'<button type="button" class="db ok" onclick="applySuggest('+brk.newW+')">'+esc(t('btn_apply'))+'</button><button type="button" class="bg" onclick="dismissSuggest()">'+esc(t('btn_dismiss'))+'</button>'});}
    if(sync){out.push({kind:'sync',isSug:true,icon:'ti-link',html:t('sync_chip').replace('{src}',esc(exDisplayName(sync.src))).replace('{w}','<strong>'+sync.newW+CFG.unit+'</strong>'),acts:'<button type="button" class="db ok" onclick="applySuggest('+sync.newW+')">'+esc(t('btn_apply'))+'</button><button type="button" class="bg" onclick="dismissSync('+sync.newW+')">'+esc(t('btn_dismiss'))+'</button>'});}
    if(sug){const disp=ex.machine&&mwBase>0?(+(sug.newW-mwBase).toFixed(1)):sug.newW;const verb=t({easy:'wk_v_easy',good:'wk_v_good',max:'wk_v_max'}[sug.feel]||'wk_v_adjust');out.push({kind:'sug',isSug:true,icon:'ti-bulb',html:t('wk_sug_chip').replace('{verb}',verb).replace('{w}',disp+CFG.unit).replace('{d}',(sug.delta>0?'+':'')+sug.delta),acts:'<button type="button" class="db ok" onclick="applySuggest('+sug.newW+')">'+esc(t('btn_apply'))+'</button><button type="button" class="bg" onclick="dismissSuggest()">'+esc(t('btn_dismiss'))+'</button>'});}
  }
  if(!item.deload&&!item.prefill&&!item.sugDone&&!enteredWorkoutItem(item)){
    const fw=sets.find(s=>s.t!=='w'),src=fw&&Math.max(0,ex.machine&&mwBase>0?+(fw.w-mwBase).toFixed(1):fw.w)>0?firstTimeSource(ex):null;
    if(src)out.push({kind:'first',isSug:true,icon:'ti-bulb',html:t(src==='bench'?'first_bench_note':'first_unlinked_note'),acts:''});
  }
  if(item.userNote)out.push({kind:'mynote',isSug:false,icon:'ti-notes',html:esc(item.userNote),acts:''});
  const lastNote=!item.userNote?lastNoteForExercise(ex.name):null;
  if(lastNote)out.push({kind:'lastnote',isSug:false,icon:'ti-notes',html:t('wk_last_note').replace('{note}',esc(lastNote)),acts:''});
  if(!item.tipText)item.tipText=tipFor(ex.name);
  if(item.tipText)out.push({kind:'tip',isSug:false,icon:'ti-bulb',html:item.tipText,acts:''});
  return out;
}
function woNoticeLineHtml(notices){
  const top=notices[0];if(!top)return '';
  const cnt=notices.length>1?'<span class="wo-notice-cnt" aria-label="'+esc(t('aria_notice_count').replace('{n}',notices.length))+'">'+notices.length+'</span>':'';
  return '<div class="wo-notice'+(top.isSug?' is-sug sug-chip':'')+'"><button type="button" class="wo-notice-open" onclick="openExNotesSheet()" aria-label="'+esc(t('aria_open_notes').replace('{n}',notices.length))+'"><i class="ti '+top.icon+' wo-notice-ico" aria-hidden="true"></i><span class="wo-notice-txt">'+top.html+'</span>'+cnt+'</button>'+(top.acts?'<div class="wo-notice-acts">'+top.acts+'</div>':'')+'</div>';
}
function renderExNotesSheetContent(){
  const item=ST.sd&&ST.sd[ST.exi];if(!item)return;
  const ex=item.ex,sets=item.sets,isBW=ex.note==='bodyweight',mob=isMobility(ex),mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  const ssGrp=woGroup(ST.exi),ssTxt=woGroupBannerText(ssGrp);
  const notices=buildWoNotices(item,ex,sets,mwBase,isBW,mob);
  const nEl=gid('exnotes-notices');
  if(nEl){
    nEl.innerHTML=(ssTxt?'<div class="en-ss"><i class="ti ti-link" aria-hidden="true"></i><span>'+esc(ssTxt)+'</span></div>':'')+
      notices.filter(n=>n.kind!=='mynote').map(n=>'<div class="en-item'+(n.isSug?' is-sug':'')+'"><div class="en-item-row"><i class="ti '+n.icon+'" aria-hidden="true"></i><span>'+n.html+'</span></div>'+(n.acts?'<div class="en-item-acts">'+n.acts+'</div>':'')+'</div>').join('');
  }
  const eEl=gid('exnotes-editor');
  if(eEl&&document.activeElement!==gid('ex-note-inp')){
    eEl.innerHTML=exNoteHtml(item,ex);
  }
}
function syncExNotesSheet(){
  const sh=gid('exnotes-sheet');
  if(!sh||getComputedStyle(sh).display==='none')return;
  if(!ST.day||!ST.sd||!ST.sd[ST.exi]){closeExNotesSheet();return;}
  // Someone typing keeps their exercise's sheet; it moves on when they leave the field.
  const inp=gid('ex-note-inp');
  if(inp&&document.activeElement===inp&&inp.dataset.itemu!==(ST.sd[ST.exi].u||''))return;
  renderExNotesSheetContent();
}
function openExNotesSheet(){
  if(!ST.day||!ST.sd||!ST.sd[ST.exi])return;
  renderExNotesSheetContent();
  gid('exnotes-overlay').style.display='block';
  gid('exnotes-sheet').style.display='flex';
  document.body.style.overflow='hidden';
  modalOpen('exnotes-sheet',closeExNotesSheet,{keep:['exnotes-overlay']});
}
function closeExNotesSheet(){
  ST.noteEditIdx=null;
  gid('exnotes-overlay').style.display='none';
  gid('exnotes-sheet').style.display='none';
  if(MODAL_STACK.length<=1)document.body.style.overflow='';
  modalClose('exnotes-sheet');
}
function woFoldBarHtml(part,label,page,pages,expanded){
  const ico=part==='done'?(expanded?'ti-chevron-up':'ti-chevron-down'):(expanded?'ti-chevron-down':'ti-chevron-up');
  const pager=expanded&&pages>1?'<button type="button" class="wo-fold-pg" onclick="pageWoFold(\''+part+'\',-1)"'+(page<=0?' disabled':'')+' aria-label="'+esc(t('aria_prev_page'))+'"><i class="ti ti-chevron-left" aria-hidden="true"></i></button><span class="wo-fold-lbl">'+esc(t('wo_page_of').replace('{p}',page+1).replace('{n}',pages))+'</span><button type="button" class="wo-fold-pg" onclick="pageWoFold(\''+part+'\',1)"'+(page>=pages-1?' disabled':'')+' aria-label="'+esc(t('aria_next_page'))+'"><i class="ti ti-chevron-right" aria-hidden="true"></i></button>':'';
  return '<button type="button" class="wo-fold-btn" aria-expanded="'+(expanded?'true':'false')+'" onclick="toggleWoFold(\''+part+'\')"><i class="ti '+ico+'" aria-hidden="true"></i><span>'+esc(label)+'</span></button>'+pager;
}
function paginateWoIdxs(idxs,rowH,budget){
  const pages=[];let cur=[],sum=0;
  for(const idx of idxs){
    const h=rowH[idx]||60;
    if(cur.length&&sum+h>budget){pages.push(cur);cur=[idx];sum=h;}
    else{cur.push(idx);sum+=h;}
  }
  if(cur.length)pages.push(cur);
  return pages;
}
function fitWoSets(){
  const scr=gid('s-wo'),area=gid('ex-area');
  if(!scr||!scr.classList.contains('active')||!area||!ST.day||!ST.sd||!ST.sd[ST.exi])return;
  if(WO_DEFER_RENDER||HOLD_LOG_PRESS||woFieldFocused(area,document.activeElement)||WO_FIT_RUNNING)return;
  const item=ST.sd[ST.exi],sets=item.sets;if(!sets||!sets.length)return;
  const rows=Array.prototype.slice.call(area.querySelectorAll('.sr'));
  if(rows.length!==sets.length)return;
  const topBar=gid('wo-fold-top'),botBar=gid('wo-fold-bot'),addBtn=gid('wo-addset-btn'),addAct=gid('wo-addset-act'),actions=area.querySelector('.wo-actions');
  if(!topBar||!botBar||!actions)return;
  WO_FIT_RUNNING=true;
  try{
    const nav=gid('bnav'),navShown=nav&&getComputedStyle(nav).display!=='none';
    const sab=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab'))||0;
    const limit=navShown?nav.getBoundingClientRect().top:(window.innerHeight-sab-14);
    const maxBottom=limit-6;
    const firstUndone=sets.findIndex(x=>!x.done);
    const activeIdx=firstUndone>=0?firstUndone:sets.length-1;
    const doneIdxs=[],laterIdxs=[];
    for(let i=0;i<sets.length;i++){
      if(i===activeIdx)continue;
      if(i<activeIdx)doneIdxs.push(i);else laterIdxs.push(i);
    }
    if(WO_FOLD.unfold==='done'&&!doneIdxs.length){WO_FOLD.unfold=null;WO_FOLD.donePage=0;}
    if(WO_FOLD.unfold==='later'&&!laterIdxs.length){WO_FOLD.unfold=null;WO_FOLD.laterPage=0;}
    let openMoreIdx=-1;
    if(WO_FOLD.openMoreU!=null){
      openMoreIdx=rows.findIndex(r=>(r.dataset.setu||r.dataset.seti)===String(WO_FOLD.openMoreU));
      if(openMoreIdx<0)WO_FOLD.openMoreU=null;
    }
    // Helper to apply visibility cleanly to rows and their sibling .sr-more panels
    const panelOf=r=>(r.nextElementSibling&&(r.nextElementSibling.classList.contains('sr-more')||r.nextElementSibling.classList.contains('sr-hold-bar')))?r.nextElementSibling:null;
    const setVisible=visSet=>{
      rows.forEach((r,i)=>{
        const show=visSet.has(i);
        r.classList.toggle('wo-fold-hid',!show);
        const p=panelOf(r);
        if(p){p.classList.toggle('wo-fold-hid',!show);if(show&&openMoreIdx===i)p.style.display='flex';}
      });
    };
    const showAll=()=>{
      rows.forEach(r=>{r.classList.remove('wo-fold-hid');const p=panelOf(r);if(p)p.classList.remove('wo-fold-hid');});
      topBar.classList.remove('show');topBar.innerHTML='';
      botBar.classList.remove('show');botBar.innerHTML='';
      if(addBtn)addBtn.style.display='';
      if(addAct)addAct.classList.remove('show');
    };
    // First check if everything fits with zero folding
    showAll();
    if(actions.getBoundingClientRect().bottom<=maxBottom){WO_FOLD.unfold=null;WO_FOLD.donePage=0;WO_FOLD.laterPage=0;return;}
    // Measure each row height (outer height including margin-bottom + open .sr-more if any)
    const rowH=rows.map(r=>{
      const cs=getComputedStyle(r);
      let h=r.getBoundingClientRect().height+(parseFloat(cs.marginBottom)||0);
      const p=panelOf(r);
      if(p&&getComputedStyle(p).display!=='none'){const pcs=getComputedStyle(p);h+=p.getBoundingClientRect().height+(parseFloat(pcs.marginBottom)||0);}
      return h;
    });
    const totalRowsH=rowH.reduce((a,b)=>a+b,0);
    // Overhead = current actions.bottom - totalRowsH (with addBtn shown)
    const addBtnH=addBtn?addBtn.getBoundingClientRect().height+(parseFloat(getComputedStyle(addBtn).marginTop)||0)+(parseFloat(getComputedStyle(addBtn).marginBottom)||0):0;
    const baseOverhead=actions.getBoundingClientRect().bottom-totalRowsH;
    // Try keeping in-card addBtn first; if space is tight (< 2 rows), move Add set to actions row
    const FOLD_H=50; // 44px bar + 6px margin
    let useAddAct=false;
    let avail=maxBottom-baseOverhead;
    const needBars=(doneIdxs.length?FOLD_H:0)+(laterIdxs.length?FOLD_H:0);
    if(addBtn&&addAct&&(avail-needBars)<(rowH[activeIdx]||60)*1.8){
      useAddAct=true;
      addBtn.style.display='none';
      addAct.classList.add('show');
      avail=maxBottom-(baseOverhead-addBtnH);
    }
    const vis=new Set([activeIdx]);
    if(openMoreIdx>=0)vis.add(openMoreIdx);
    const activeCost=rowH[activeIdx]||60;
    const renderBars=(showTop,topLabel,topPg,topPages,topExp,showBot,botLabel,botPg,botPages,botExp)=>{
      if(showTop){topBar.innerHTML=woFoldBarHtml('done',topLabel,topPg,topPages,topExp);topBar.classList.add('show');}
      else{topBar.classList.remove('show');topBar.innerHTML='';}
      if(showBot){botBar.innerHTML=woFoldBarHtml('later',botLabel,botPg,botPages,botExp);botBar.classList.add('show');}
      else{botBar.classList.remove('show');botBar.innerHTML='';}
    };
    if(WO_FOLD.unfold==='done'&&doneIdxs.length){
      const botReserve=laterIdxs.length?FOLD_H:0;
      const budget=Math.max(0,avail-FOLD_H-botReserve-activeCost);
      const pages=paginateWoIdxs(doneIdxs,rowH,budget);
      if(openMoreIdx>=0&&doneIdxs.includes(openMoreIdx)){
        const pi=pages.findIndex(pg=>pg.includes(openMoreIdx));
        if(pi>=0)WO_FOLD.donePage=pi;
      }
      WO_FOLD.donePage=Math.max(0,Math.min(WO_FOLD.donePage,pages.length-1));
      pages[WO_FOLD.donePage].forEach(i=>vis.add(i));
      const hiddenLater=laterIdxs.filter(i=>!vis.has(i)).length;
      renderBars(true,t('wo_hide_sets'),WO_FOLD.donePage,pages.length,true,hiddenLater>0,t('wo_more_sets').replace('{n}',hiddenLater),0,1,false);
    }else if(WO_FOLD.unfold==='later'&&laterIdxs.length){
      const topReserve=doneIdxs.length?FOLD_H:0;
      const budget=Math.max(0,avail-topReserve-FOLD_H-activeCost);
      const pages=paginateWoIdxs(laterIdxs,rowH,budget);
      if(openMoreIdx>=0&&laterIdxs.includes(openMoreIdx)){
        const pi=pages.findIndex(pg=>pg.includes(openMoreIdx));
        if(pi>=0)WO_FOLD.laterPage=pi;
      }
      WO_FOLD.laterPage=Math.max(0,Math.min(WO_FOLD.laterPage,pages.length-1));
      pages[WO_FOLD.laterPage].forEach(i=>vis.add(i));
      const hiddenDone=doneIdxs.filter(i=>!vis.has(i)).length;
      renderBars(hiddenDone>0,t('wo_done_sets').replace('{n}',hiddenDone),0,1,false,true,t('wo_hide_sets'),WO_FOLD.laterPage,pages.length,true);
    }else{
      const topReserve=doneIdxs.length?FOLD_H:0;
      const remNoBot=avail-topReserve-activeCost-(openMoreIdx>=0&&openMoreIdx!==activeIdx?rowH[openMoreIdx]:0);
      const allLaterH=laterIdxs.reduce((a,i)=>a+(vis.has(i)?0:rowH[i]),0);
      if(allLaterH<=remNoBot){
        laterIdxs.forEach(i=>vis.add(i));
      }else{
        let used=0;
        const budget=Math.max(0,remNoBot-FOLD_H);
        for(const i of laterIdxs){
          if(vis.has(i))continue;
          if(used+rowH[i]<=budget){vis.add(i);used+=rowH[i];}
          else break;
        }
      }
      const hiddenDone=doneIdxs.filter(i=>!vis.has(i)).length;
      const hiddenLater=laterIdxs.filter(i=>!vis.has(i)).length;
      renderBars(hiddenDone>0,t('wo_done_sets').replace('{n}',hiddenDone),0,1,false,hiddenLater>0,t('wo_more_sets').replace('{n}',hiddenLater),0,1,false);
    }
    setVisible(vis);
    // Final safety trim against real rendered bottom (protects against sub-pixel/font differences)
    let guard=0;
    while(actions.getBoundingClientRect().bottom>maxBottom&&guard++<20){
      const droppable=[...vis].filter(i=>i!==activeIdx&&i!==openMoreIdx);
      // An unfolded page keeps at least one of its own rows: make room around it instead.
      if(WO_FOLD.unfold&&droppable.length<=1){
        const other=WO_FOLD.unfold==='done'?botBar:topBar;
        if(!useAddAct&&addBtn&&addAct){useAddAct=true;addBtn.style.display='none';addAct.classList.add('show');continue;}
        if(other.classList.contains('show')){other.classList.remove('show');continue;}
        if(droppable.length&&vis.has(activeIdx)){vis.delete(activeIdx);setVisible(vis);continue;}
        break;
      }
      if(!droppable.length){
        if(!useAddAct&&addBtn&&addAct){useAddAct=true;addBtn.style.display='none';addAct.classList.add('show');continue;}
        break;
      }
      // Drop the farthest row from the active set (prefer later rows first)
      const dropLater=droppable.filter(i=>i>activeIdx);
      const victim=dropLater.length?dropLater[dropLater.length-1]:droppable[0];
      vis.delete(victim);
      setVisible(vis);
      const hd=doneIdxs.filter(i=>!vis.has(i)).length,hl=laterIdxs.filter(i=>!vis.has(i)).length;
      if(WO_FOLD.unfold!=='done'&&hd>0){topBar.innerHTML=woFoldBarHtml('done',t('wo_done_sets').replace('{n}',hd),0,1,false);topBar.classList.add('show');}
      if(WO_FOLD.unfold!=='later'&&hl>0){botBar.innerHTML=woFoldBarHtml('later',t('wo_more_sets').replace('{n}',hl),0,1,false);botBar.classList.add('show');}
    }
  }finally{WO_FIT_RUNNING=false;}
}
window.addEventListener('resize',()=>{if(gid('s-wo')&&gid('s-wo').classList.contains('active'))fitWoSets();});
if(typeof document!=='undefined'&&document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>{if(gid('s-wo')&&gid('s-wo').classList.contains('active'))fitWoSets();});
function renderEx(){
  if(HOLD_LOG_PRESS)cancelHoldLogPress(false); // its button is about to be replaced
  WO_RENDER_DEFERRED=false;clearTimeout(WO_DEFER_RELEASE_TIMER);WO_DEFER_RELEASE_TIMER=null;
  const item=ST.sd[ST.exi];const ex=item.ex;const sets=item.sets;
  resetWoFoldFor(item);
  gid('wo-pb').style.width=Math.round((ST.exi/ST.sd.length)*100)+'%';
  gid('wo-pl').textContent=t('exercise_progress_prefix')+(ST.exi+1)+t('exercise_progress_of')+ST.sd.length;
  const ssGrp=woGroup(ST.exi);
  const ssFullText=woGroupBannerText(ssGrp);
  const ssChip=ssGrp?'<button type="button" class="wo-ss-chip" onclick="openExNotesSheet()" aria-label="'+esc(ssFullText)+'"><i class="ti ti-link" aria-hidden="true"></i>'+esc(t('wk_ss_chip').replace('{g}',String.fromCharCode(64+woGroupLetter(ST.exi))).replace('{p}',ssGrp.pos).replace('{n}',ssGrp.size))+'</button>':'';
  const isBW=ex.note==='bodyweight';const mob=isMobility(ex);const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  // Plate calculator only makes sense when you load plates on a bar/frame:
  // barbell lifts and plate-loaded machines (base weight set). Dumbbells,
  // cables, selectorized (pin-stack) machines and bodyweight don't get it.
  const showPlate=equipRank(ex)===0||(ex.machine&&mwBase>0);
  const wuCount=sets.filter(s=>s.t==='w').length;let wuSeen=0,workSeen=0;
  const workCount=sets.length-wuCount;
  const firstUndone=sets.findIndex(x=>!x.done);
  const sh=sets.map((s,i)=>{
    const isW=s.t==='w';const isD=s.t==='d';const wuLabel=isW?(wuCount>1?'W'+(++wuSeen):'W'):null;if(!isW&&!isD)workSeen++;const dispW=ex.machine&&mwBase>0?+(s.w-mwBase).toFixed(1):s.w;
    const bwMode=s.w>0?'add':s.w<0?'asst':'bw';const bwLabel=bwMode==='add'?'+':bwMode==='asst'?'−':t('bw_short');
    // Every control names its set, so a screen reader can tell the rows apart.
    const nm=isW?t('aria_setname_w').replace('{n}',wuCount>1?wuSeen:'').trim():isD?t('aria_setname_d'):t('aria_setname_n').replace('{n}',workSeen);
    const A=k=>'aria-label="'+esc(nm+': '+t(k).replace('{u}',CFG.unit))+'"';
    const stepInc=stepIncrement(ex,Math.max(0,dispW));
    const active=!s.done&&i===firstUndone;
    const wctrl=mob?'':isBW?
      '<button type="button" class="bw-mode" onclick="cycleBWMode('+i+')" '+A('aria_bw_mode')+'>'+bwLabel+'</button>'+
      (bwMode!=='bw'?'<input class="wi" '+A(bwMode==='asst'?'aria_assist_w':'aria_added_w')+' style="text-align:center;width:40px" type="number" inputmode="decimal" value="'+Math.abs(s.w)+'" step="0.5" min="0" onfocus="this.select()" onchange="updBWMag('+i+',this.value)">':'')
      :'<button type="button" class="sst" onclick="stepWeight('+i+','+(-stepInc)+')" '+A('aria_dec_w')+'>−</button>'+
        '<input class="wi" '+A('aria_weight')+' type="number" inputmode="decimal" value="'+Math.max(0,dispW)+'" step="0.5" min="0" onfocus="this.select()" onchange="updSet('+i+',this.value)"><span class="sr-u">'+CFG.unit+'</span>'+
        '<button type="button" class="sst" onclick="stepWeight('+i+','+stepInc+')" '+A('aria_inc_w')+'>+</button>';
    const isHoldActive=ex.holdSecs&&(HOLD_SET_U?s.u===HOLD_SET_U:HOLD_IDX===i);
    const isHoldRunning=isHoldActive&&!HOLD_PAUSED;
    const isHoldPaused=isHoldActive&&HOLD_PAUSED;
    const anyHold=HOLD_SET_U!==null||HOLD_IDX!==null;
    const hTarget=ex.holdSecs?holdTarget(item):0;
    const holdShown=isHoldActive?holdRemainingSecs():(s.r>0?s.r:hTarget);
    const holdTimeSpan='<span id="hold-t-'+i+'" class="hold-time">'+fmt(holdShown)+'</span>';
    const rctrl=ex.holdSecs?
      (s.done?('<span class="sr-x">'+holdTimeSpan+'</span>')
        :isHoldActive?('<span class="sr-x">'+holdTimeSpan+'</span>')
        :('<button type="button" class="hold-btn" onclick="toggleHold('+i+')" aria-label="'+esc(nm+': '+t('aria_hold_start')+' '+fmt(holdShown))+'"'+(anyHold&&!isHoldActive?' disabled':'')+'><i class="ti ti-player-play" aria-hidden="true"></i>'+holdTimeSpan+'</button>'))
      :('<span class="sr-x" aria-hidden="true" onclick="const r=this.nextElementSibling;if(r&&r.focus)r.focus();">×</span><input class="ri" '+A('aria_reps')+' type="number" inputmode="numeric" value="'+s.r+'" min="1" onfocus="this.select()" onchange="updRep('+i+',this.value)">');
    const holdDecBtn=(ex.holdSecs&&!s.done&&!anyHold)?'<button type="button" class="bs sr-act hold-step" onclick="stepHoldTarget(-10)" '+A('aria_hold_dec')+'><span aria-hidden="true">−10'+esc(t('unit_s'))+'</span></button>':'';
    const holdIncBtn=(ex.holdSecs&&!s.done&&!anyHold)?'<button type="button" class="bs sr-act hold-step" onclick="stepHoldTarget(10)" '+A('aria_hold_inc')+'><span aria-hidden="true">+10'+esc(t('unit_s'))+'</span></button>':'';
    const plateBtn=(showPlate&&!isBW)?'<button type="button" class="bs sr-act plate" onclick="openPlateCalc('+i+')" '+A('aria_plate')+'><i class="ti ti-stack-2" aria-hidden="true"></i> '+esc(t('btn_plate_calc'))+'</button>':'';
    const doneDisabled=ex.holdSecs&&(isHoldActive||!s.r);
    const snCls=s.done?' d':(active?' on':(isW?' w':''));
    const logBtn=isHoldActive?'':'<button class="log'+(s.done?' done':'')+'"'+(doneDisabled?' disabled':'')+' onclick="dset('+i+')" '+A(s.done?'aria_set_logged':'aria_log_set')+'>'+(s.done?'<i class="ti ti-check" aria-hidden="true"></i>':t('btn_mark_done'))+'</button>';
    // Removable while un-logged; a lift must keep at least one work set, so the
    // last one loses its button. Rows that can't be removed still render the
    // button as a hidden placeholder, or the Log column would go ragged.
    const canDel=!s.done&&(isW||workCount>1)&&!anyHold;
    const delBtn=canDel?'<button type="button" class="bs sr-act sdel" onclick="delSet('+i+')" '+A('aria_remove_set')+'><i class="ti ti-trash" aria-hidden="true"></i> '+esc(t('btn_delete_set'))+'</button>':'';
    // Plate calculator and delete sit behind one 40px overflow button so the steppers and Log can be thumb-sized.
    // A row with neither keeps an invisible placeholder so the Log column stays aligned.
    const hasMore=!!(plateBtn||delBtn||holdDecBtn||holdIncBtn);
    const moreBtn=isHoldActive?'':'<button type="button" class="sst more'+(hasMore?'':' hide')+'"'+(hasMore?'':' tabindex="-1" aria-hidden="true"')+' aria-expanded="false" onclick="toggleSetMore(this)" '+A('aria_set_more')+'><span aria-hidden="true">…</span></button>';
    const morePanel=(hasMore&&!isHoldActive)?'<div class="sr-more" style="display:none" data-seti="'+i+'">'+holdDecBtn+holdIncBtn+plateBtn+delBtn+'</div>':'';
    let holdBar='';
    if(isHoldRunning){
      holdBar='<div class="sr-hold-bar" data-seti="'+i+'"><button type="button" class="bp hold-cont hold-btn is-running" onclick="pauseRunningHold()" aria-label="'+esc(nm+': '+t('aria_hold_pause')+' '+fmt(holdShown))+'"><i class="ti ti-player-pause" aria-hidden="true"></i><span>'+esc(t('hold_pause_btn'))+'</span></button></div>';
    }else if(isHoldPaused){
      const heldSecs=holdHeldSecs();
      const heldFmt=fmt(heldSecs);
      const logHeldBtn=heldSecs>=1?'<button type="button" class="bs hold-log-btn" onpointerdown="holdLogDown(event,this)" onpointermove="holdLogMove(event)" onpointerup="holdLogUp(event)" onpointercancel="holdLogCancel(event)" onpointerleave="holdLogCancel(event)" oncontextmenu="event.preventDefault()" onclick="holdLogClick(event)" aria-label="'+esc(nm+': '+t('aria_hold_log').replace('{t}',heldFmt))+'"><span class="hold-log-fill" aria-hidden="true"></span><span class="hold-log-label"><span class="hold-log-time">'+esc(t('hold_log_btn').replace('{t}',heldFmt))+'</span><span class="hold-log-hint" aria-hidden="true">'+esc(t('hold_log_hint'))+'</span></span></button>':'';
      holdBar='<div class="sr-hold-bar" data-seti="'+i+'"><button type="button" class="bp hold-cont" onclick="resumeRunningHold()" aria-label="'+esc(nm+': '+t('aria_hold_continue'))+'"><i class="ti ti-player-play" aria-hidden="true"></i><span>'+esc(t('hold_continue_btn'))+'</span></button>'+logHeldBtn+'<button type="button" class="bs" onclick="resetRunningHold()" aria-label="'+esc(nm+': '+t('aria_hold_reset'))+'"><span>'+esc(t('hold_reset_btn'))+'</span></button></div>';
    }
    return '<div class="sr'+(s.done?' done':(active?' active':''))+(isHoldActive?' hold-live':'')+'" data-seti="'+i+'"'+(s.u?' data-setu="'+esc(s.u)+'"':'')+'><div class="sn'+snCls+'">'+(isW?wuLabel:(isD?'D':workSeen))+'</div>'+wctrl+rctrl+logBtn+moreBtn+'</div>'+holdBar+morePanel;
  }).join('');
  const addSetHtml='<button type="button" class="addset" id="wo-addset-btn" onclick="addWorkSet()"><i class="ti ti-plus" aria-hidden="true"></i> '+t('btn_add_set')+'</button>';
  const addSetActHtml='<button type="button" class="bs wo-add-act" id="wo-addset-act" onclick="addWorkSet()" aria-label="'+esc(t('btn_add_set'))+'"><i class="ti ti-plus" aria-hidden="true"></i></button>';
  const dropTarget=(!isBW&&!ex.holdSecs)?sets.findIndex(x=>!x.done&&x.t==='x'):-1;
  const dropBtnBottom=dropTarget>=0?'<button class="bs wo-drop" style="flex-shrink:0" onclick="addDropSet('+dropTarget+')" aria-label="'+t('aria_add_drop_set')+'"><i class="ti ti-arrow-bar-down" aria-hidden="true"></i> '+t('btn_drop_set')+'</button>':'';
  const mwNote=ex.machine&&mwBase>0?'<span class="mw-inp"><i class="ti ti-settings-2" aria-hidden="true"></i> '+t('wk_machine_base').replace('{w}',mwBase+CFG.unit)+'</span>':'';
  const notices=buildWoNotices(item,ex,sets,mwBase,isBW,mob);
  const noticeHtml=woNoticeLineHtml(notices);
  const isLast=ST.exi>=ST.sd.length-1;
  const howtoBtn='<button type="button" class="bs wo-howto-btn" onclick="this.focus();showExInstructions('+jsArg(ex.name)+')"><i class="ti ti-player-play" aria-hidden="true"></i> '+esc(t('btn_ex_howto'))+'</button>';
  const hdrSets=workCount+t('unit_sets_suffix')+(wuCount?' + '+t(wuCount===1?'wu_suffix_1':'wu_suffix_n').replace('{n}',wuCount):'');
  const metaMid='<div class="wo-meta-mid">'+(ex.note&&ex.note!=='bodyweight'?'<span class="bdg bi">'+esc(exNoteLabel(ex.note))+'</span>':'')+(isBW?'<span class="bdg" style="background:var(--bg2);color:var(--txt2)">'+t('bodyweight_badge')+'</span>':'')+mwNote+'</div>';
  gid('ex-area').innerHTML='<div class="card"><div class="tt wo-ex-name">'+esc(exDisplayName(ex.name))+'</div><div class="wo-meta-row">'+howtoBtn+ssChip+metaMid+'<span class="wo-meta-sets">'+esc(hdrSets)+'</span></div>'+noticeHtml+'<div id="wo-fold-top" class="wo-fold-bar"></div>'+sh+'<div id="wo-fold-bot" class="wo-fold-bar"></div>'+addSetHtml+'</div><div class="wo-actions">'+(ST.exi>0?'<button class="bs wo-prev" onclick="prevEx()" aria-label="'+esc(t('aria_prev_ex'))+'"><i class="ti ti-arrow-left" aria-hidden="true"></i></button>':'')+addSetActHtml+dropBtnBottom+'<button class="bp wo-next" onclick="askExFeel()">'+(isLast?t('btn_finish_workout')+' <i class="ti ti-trophy" aria-hidden="true"></i>':t('btn_next_exercise')+' <i class="ti ti-arrow-right" aria-hidden="true"></i>')+'</button></div>';
  syncExNotesSheet();
  fitWoSets();
  // Never over entered sets: accepting the prompt rebuilds them.
  if(item.firstTime&&!mob&&CFG.startingWeights==='manual'&&!item.wSet&&!enteredWorkoutItem(item)&&plannedWeight(ex)===undefined)showFSW(ex);
  saveInProgress();
}
function updExNote(v,flush){
  // The field names its exercise: the watch can move the workout on while someone is typing here.
  const inp=gid('ex-note-inp'),own=inp&&inp.dataset.itemu?sdIndexById(inp.dataset.itemu):-1;
  const item=ST.sd[own>=0?own:ST.exi];if(item)item.userNote=v;
  clearTimeout(EX_NOTE_TIMER);EX_NOTE_TIMER=null;
  if(flush){saveInProgress();return;}
  EX_NOTE_TIMER=setTimeout(()=>{EX_NOTE_TIMER=null;saveInProgress();},250);
}
function updFeelNote(v,flush){
  if(ST.pendingRec)ST.pendingRec.note=v||null;
  clearTimeout(FEEL_NOTE_TIMER);FEEL_NOTE_TIMER=null;
  if(flush){saveInProgress();return;}
  FEEL_NOTE_TIMER=setTimeout(()=>{FEEL_NOTE_TIMER=null;saveInProgress();},250);
}
function flushPendingNotes(){
  let dirty=false;
  if(EX_NOTE_TIMER){clearTimeout(EX_NOTE_TIMER);EX_NOTE_TIMER=null;dirty=true;}
  if(FEEL_NOTE_TIMER){clearTimeout(FEEL_NOTE_TIMER);FEEL_NOTE_TIMER=null;dirty=true;}
  if(dirty&&ST.day)saveInProgress();
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){flushPendingNotes();cancelHoldLogPress(false);}});
window.addEventListener('pagehide',flushPendingNotes);
function exNoteHtml(item){
  const noteVal=item.userNote||'';
  return '<label style="margin:8px 0 6px;font-size:12px;font-weight:600;color:var(--txt2)">'+esc(t('wo_your_note'))+'</label>'+
    '<textarea class="inp" id="ex-note-inp" data-itemu="'+esc(item.u||'')+'" onblur="exNoteBlur(this)" aria-label="'+esc(t('hs_note'))+'" style="min-height:64px;margin-bottom:8px;font-size:13px" placeholder="'+esc(t('wk_note_ph'))+'" oninput="updExNote(this.value)" onchange="updExNote(this.value,true)">'+esc(noteVal)+'</textarea>'+
    '<button type="button" class="bp" style="width:100%;justify-content:center" onclick="closeExNote()">'+esc(t('btn_done'))+'</button>';
}
// Only when the workout moved on meanwhile: a redraw here would swallow the tap on Done that caused the blur.
function exNoteBlur(el){setTimeout(()=>{const it=ST.sd&&ST.sd[ST.exi];if(it&&el.isConnected&&el.dataset.itemu!==(it.u||''))syncExNotesSheet();},300);}
function openExNote(){ST.noteEditIdx=ST.exi;openExNotesSheet();const inp=gid('ex-note-inp');if(inp)inp.focus();}
function closeExNote(){clearTimeout(EX_NOTE_TIMER);EX_NOTE_TIMER=null;ST.noteEditIdx=null;saveInProgress();closeExNotesSheet();}
function showFSW(ex,preserve){
  if(ex.note==='bodyweight'||isMobility(ex)){ST.sd[ST.exi].wSet=true;return;}
  const deload=ST.sd[ST.exi].deload,normal=defaultW(ex);
  gid('fsw-exname').textContent=exDisplayName(ex.name);gid('fsw-unit').textContent=CFG.unit;
  if(!preserve)gid('fsw-inp').value=(deload?deloadWeight(ex,normal):normal)||'';
  const aiEl=gid('fsw-ai');
  if((CFG.keyLifts&&Object.values(CFG.keyLifts).some(v=>v.w>0))||benchStartEstimate(ex)!==null){const est=getAIEstimatedWeight(ex);aiEl.style.display='block';aiEl.innerHTML='<div class="ail"><i class="ti ti-bulb" aria-hidden="true"></i> '+t('wk_suggested').replace('{w}',(deload?deloadWeight(ex,est):est)+CFG.unit)+'</div>';}
  else aiEl.style.display='none';
  ss('fsw');saveInProgress();
}
function applyFirstWeight(idx,w){
  const item=ST.sd[idx];if(!item||!(w>=0))return false;
  item.sets=buildSets(item.ex,w,item.deload,true).map(s=>({...s,m:true}));
  if(typeof assignStableSetIds==='function')assignStableSetIds(item);
  item.wSet=true;delete item.prefill;
  return true;
}
function saveFSW(){const item=ST.sd[ST.exi],v=gid('fsw-inp').value,w=v===''&&!defaultW(item.ex)?0:parseFloat(v);if(isFinite(w)&&w>maxWeight()){alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));return;}if(w>=0)applyFirstWeight(ST.exi,w);ss('wo');renderEx();try{if(typeof watchWake==='function')watchWake();}catch(e){}}
function updSet(i,v){
  const item=ST.sd[ST.exi];const ex=item.ex;const sets=item.sets;
  const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  if(keptBlank(v,Math.max(0,+(sets[i].w-mwBase).toFixed(2))))return;
  const raw=parseFloat(v);
  if(isFinite(raw)&&(raw>maxWeight()||(mwBase>0?raw+mwBase:raw)>maxWeight())){
    alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));
    const prevDisp=ex.machine&&mwBase>0?+(sets[i].w-mwBase).toFixed(1):sets[i].w;
    const area=gid('ex-area'),rows=area?area.querySelectorAll('.sr'):null,wi=rows&&rows[i]?rows[i].querySelector('input.wi'):null;
    if(wi)wi.value=Math.max(0,prevDisp);
    return;
  }
  const w=mwBase>0?Math.max(0,raw||0)+mwBase:Math.max(0,raw||0);
  const setType=sets[i].t;sets[i].w=w;sets[i].m=true;
  if(isPyramidEx(ex)&&setType==='x'){
    const workIdxs=sets.map((s,j)=>j).filter(j=>sets[j].t==='x');
    if(i===workIdxs[0]){
      workIdxs.forEach((j,pos)=>{if(j!==i&&!sets[j].done){sets[j].w=pyramidWeight(ex,w,pos);sets[j].m=true;}});
    }
  }else{
    sets.forEach((s,j)=>{if(j!==i&&s.t===setType&&!s.done){s.w=w;s.m=true;}});
  }
  deferOrRenderEx();
}
function updRep(i,v){
  const item=ST.sd[ST.exi];const ex=item.ex;const sets=item.sets;if(keptBlank(v,sets[i].r))return;const r=Math.max(1,parseInt(v)||1);const setType=sets[i].t;
  sets[i].r=r;sets[i].m=true;
  if(!ex.holdSecs&&!(isPyramidEx(ex)&&setType==='x')){
    sets.forEach((s,j)=>{if(j!==i&&s.t===setType&&!s.done){s.r=r;s.m=true;}});
  }
  deferOrRenderEx();
}
function cycleBWMode(i){
  const sets=ST.sd[ST.exi].sets;const s=sets[i];const setType=s.t;
  const cur=s.w>0?'add':s.w<0?'asst':'bw';const mag=Math.abs(s.w)||2.5;
  const next=cur==='bw'?'add':cur==='add'?'asst':'bw';
  const w=next==='add'?mag:next==='asst'?-mag:0;
  s.w=w;s.m=true;sets.forEach((s2,j)=>{if(j!==i&&s2.t===setType&&!s2.done){s2.w=w;s2.m=true;}});
  renderEx();
}
function updBWMag(i,v){
  const sets=ST.sd[ST.exi].sets;const s=sets[i];const setType=s.t;
  if(keptBlank(v,Math.abs(s.w)))return;
  const raw=parseFloat(v);
  if(isFinite(raw)&&Math.abs(raw)>maxWeight()){
    alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));
    const area=gid('ex-area'),rows=area?area.querySelectorAll('.sr'):null,wi=rows&&rows[i]?rows[i].querySelector('input.wi'):null;
    if(wi)wi.value=Math.abs(s.w);
    return;
  }
  const mag=Math.abs(raw||0);const sign=s.w<0?-1:1;const w=sign*mag;
  s.w=w;s.m=true;sets.forEach((s2,j)=>{if(j!==i&&s2.t===setType&&!s2.done){s2.w=w;s2.m=true;}});
  deferOrRenderEx();
}
function stepHoldTarget(delta){
  const item=ST.sd&&ST.sd[ST.exi];if(!item||!item.ex||!item.ex.holdSecs)return;
  if(HOLD_IDX!==null||HOLD_SET_U!==null)return;
  item.holdTarget=Math.max(10,Math.min(3600,holdTarget(item)+delta));
  renderEx();
  saveInProgress();
}
function finishRunningHold(){
  if(HOLD_IDX===null&&HOLD_ITEM_U===null)return false;
  const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):(ST.sd&&ST.sd[ST.exi]);
  const s=item&&item.sets?(HOLD_SET_U!=null?item.sets.find(x=>x&&x.u===HOLD_SET_U):item.sets[HOLD_IDX]):null;
  if(s&&!s.done){
    const secs=holdHeldSecs();
    if(HOLD_PAUSED){if(secs>=1){s.r=secs;s.m=true;}}
    else{const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:(item?holdTarget(item):30);s.r=Math.max(1,Math.min(target,secs||1));s.m=true;}
  }
  clearHoldTimer(); // not an ended attempt: a late log from the watch may still fill this set
  return true;
}
function pauseRunningHold(atMs){
  if(HOLD_IDX===null&&HOLD_ITEM_U===null)return false;
  if(HOLD_PAUSED||HOLD_START===null)return false;
  const rawAt=(typeof atMs==='number'&&isFinite(atMs))?atMs:Date.now();
  const at=(ST.paused&&typeof ST.pausedAt==='number')?Math.min(rawAt,ST.pausedAt):rawAt;
  if(at<HOLD_START)return false;
  const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:30;
  HOLD_HELD_MS=Math.min(target*1000,(HOLD_HELD_MS||0)+Math.max(0,at-HOLD_START));
  HOLD_START=null;
  HOLD_PAUSED=true;
  clearInterval(HOLD_TIMER);clearTimeout(HOLD_END_TIMER);HOLD_TIMER=null;HOLD_END_TIMER=null;HOLD_LAST_BEEP=null;
  if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();
  const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):(ST.sd&&ST.sd[ST.exi]);
  const s=item&&item.sets?(HOLD_SET_U!=null?item.sets.find(x=>x&&x.u===HOLD_SET_U):item.sets[HOLD_IDX]):null;
  if(s&&!s.done){const secs=Math.floor(HOLD_HELD_MS/1000);if(secs>=1){s.r=secs;s.m=true;}}
  if(!ST.pendingRec&&gid('s-wo')&&gid('s-wo').classList.contains('active'))renderEx();
  else saveInProgress();
  try{if(typeof watchPush==='function')watchPush(true);}catch(e){}
  try{if(typeof watchWake==='function')watchWake();}catch(e){}
  return true;
}
function resumeRunningHold(atMs){
  if(HOLD_IDX===null&&HOLD_ITEM_U===null)return false;
  if(!HOLD_PAUSED)return false;
  cancelHoldLogPress(false);
  const at=(typeof atMs==='number'&&isFinite(atMs))?atMs:Date.now();
  if(ST.paused&&typeof resumeWoIfPaused==='function')resumeWoIfPaused(at);
  const target=typeof HOLD_TARGET==='number'&&HOLD_TARGET>0?HOLD_TARGET:30;
  if((HOLD_HELD_MS||0)>=target*1000){
    HOLD_PAUSED=false;HOLD_START=at;
    return completeRunningHold(at,{silent:false});
  }
  HOLD_START=at;
  HOLD_PAUSED=false;
  if(typeof ensureAudio==='function')ensureAudio();
  if(typeof armRestAudioKick==='function')armRestAudioKick();
  const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):(ST.sd&&ST.sd[ST.exi]);
  const hi=item&&item.sets?(HOLD_SET_U!=null?item.sets.findIndex(x=>x&&x.u===HOLD_SET_U):HOLD_IDX):-1;
  if(!ST.pendingRec&&gid('s-wo')&&gid('s-wo').classList.contains('active'))renderEx();
  else saveInProgress();
  startHoldTimerInterval(hi);
  try{if(typeof watchPush==='function')watchPush(true);}catch(e){}
  return true;
}
function resetRunningHold(){
  if(HOLD_IDX===null&&HOLD_ITEM_U===null)return false;
  const item=HOLD_ITEM_U!=null?ST.sd.find(it=>it&&it.u===HOLD_ITEM_U):(ST.sd&&ST.sd[ST.exi]);
  const s=item&&item.sets?(HOLD_SET_U!=null?item.sets.find(x=>x&&x.u===HOLD_SET_U):item.sets[HOLD_IDX]):null;
  if(typeof recordEndedHoldId==='function')recordEndedHoldId(HOLD_ID);
  clearHoldTimer();
  if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();
  if(s&&!s.done){s.r=0;s.m=false;}
  if(!ST.pendingRec&&gid('s-wo')&&gid('s-wo').classList.contains('active'))renderEx();
  else saveInProgress();
  try{if(typeof watchPush==='function')watchPush(true);}catch(e){}
  try{if(typeof watchWake==='function')watchWake();}catch(e){}
  return true;
}
function logPausedHold(){
  if(HOLD_IDX===null&&HOLD_ITEM_U===null)return false;
  const secs=holdHeldSecs();
  if(secs<1)return false;
  const hItemU=HOLD_ITEM_U,hSetU=HOLD_SET_U,hIdx=HOLD_IDX;
  const pi=hItemU!=null?ST.sd.findIndex(it=>it&&it.u===hItemU):ST.exi;
  const item=pi>=0?ST.sd[pi]:null;
  const si=item&&item.sets?(hSetU!=null?item.sets.findIndex(x=>x&&x.u===hSetU):hIdx):-1;
  const s=item&&si>=0?item.sets[si]:null;
  if(typeof recordEndedHoldId==='function')recordEndedHoldId(HOLD_ID);
  clearHoldTimer();
  if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();
  if(!item||!s||s.done)return false;
  s.r=secs;s.m=true;
  ST.exi=pi;
  dset(si);
  try{if(typeof watchPush==='function')watchPush(true);}catch(e){}
  return true;
}
function nextAfterSet(grp,pi,si){
  const item=ST.sd[pi];
  const s=item.sets[si];
  let nextSet=null,retId=null,goIdx=null,restSecs=0,isLastSet=false;
  if(grp&&grp.size>1){
    if(s&&s.t==='w'){
      let fwd=null;for(let k=pi+1;k<=grp.end;k++){if(hasWarmupLeft(ST.sd[k])){fwd=k;break;}}
      if(fwd!=null){goIdx=fwd;}
      else{
        let wuTarget=null;for(let k=grp.start;k<=grp.end;k++){if(hasWarmupLeft(ST.sd[k])){wuTarget=k;break;}}
        if(wuTarget!=null){nextSet=ST.sd[wuTarget].sets.find(x=>!x.done&&x.t==='w');retId=wuTarget===pi?null:ST.sd[wuTarget].u;restSecs=Math.round(CFG.prefRest*0.67);}
        else{
          let workTarget=null,minDone=Infinity;
          for(let k=grp.start;k<=grp.end;k++){if(!hasWorkLeft(ST.sd[k]))continue;const c=doneWorkCount(ST.sd[k]);if(c<minDone){minDone=c;workTarget=k;}}
          if(workTarget!=null){nextSet=ST.sd[workTarget].sets.find(x=>!x.done&&x.t!=='w');retId=workTarget===pi?null:ST.sd[workTarget].u;restSecs=Math.round(CFG.prefRest*0.67);}
          else{isLastSet=true;restSecs=Math.round(CFG.prefRest*0.67);}
        }
      }
    }else{
      let fwd=null;for(let k=pi+1;k<=grp.end;k++){if(hasWorkLeft(ST.sd[k])){fwd=k;break;}}
      if(fwd!=null){goIdx=fwd;}
      else{
        let restTarget=null;for(let k=grp.start;k<=grp.end;k++){if(hasWorkLeft(ST.sd[k])){restTarget=k;break;}}
        if(restTarget!=null){nextSet=ST.sd[restTarget].sets.find(x=>!x.done&&x.t!=='w');retId=ST.sd[restTarget].u;restSecs=CFG.prefRest;}
        else{isLastSet=true;restSecs=CFG.prefRest;}
      }
    }
  }else{
    const sets=item.sets;
    nextSet=s.t==='w'?(sets.find((x,j)=>j>si&&!x.done)||sets.find((x,j)=>j!==si&&!x.done&&x.t!=='w')||null):(sets.find((x,j)=>j!==si&&!x.done&&x.t!=='w')||null);
    if(!nextSet)isLastSet=true;
    restSecs=s.t==='w'?Math.round(CFG.prefRest*0.67):CFG.prefRest;
  }
  return{goIdx,nextSet,retId,restSecs,isLastSet};
}
function completeRunningHold(atMs,opts){
  if(HOLD_IDX===null&&HOLD_ITEM_U===null)return false;
  if(ST.paused||HOLD_PAUSED)return false;
  const hItemU=HOLD_ITEM_U,hSetU=HOLD_SET_U,hIdx=HOLD_IDX,hStart=HOLD_START,hTarget=HOLD_TARGET,hHeldMs=HOLD_HELD_MS||0,wasAlerted=HOLD_ALERTED;
  const pi=hItemU!=null?ST.sd.findIndex(it=>it&&it.u===hItemU):ST.exi;
  const item=pi>=0?ST.sd[pi]:null;
  const si=item&&item.sets?(hSetU!=null?item.sets.findIndex(x=>x&&x.u===hSetU):hIdx):-1;
  const s=item&&si>=0?item.sets[si]:null;
  const target=typeof hTarget==='number'&&hTarget>0?hTarget:(item?holdTarget(item):30);
  const remMs=Math.max(0,target*1000-hHeldMs);
  const endAt=(typeof atMs==='number'&&isFinite(atMs))?atMs:((typeof hStart==='number'&&isFinite(hStart)?hStart:Date.now()-remMs)+remMs);
  if(typeof recordEndedHoldId==='function')recordEndedHoldId(HOLD_ID);
  clearHoldTimer();
  if(!ST.restEnd&&typeof disarmRestAudioKick==='function')disarmRestAudioKick();
  if(!item||!s||s.done)return false;
  // A replayed watch command judges the rest at its own tap time, not at the time it arrived.
  const now=opts&&typeof opts.now==='number'&&isFinite(opts.now)?opts.now:Date.now();
  const silent=!!(opts&&opts.silent);
  s.r=Math.max(1,Math.round(target));s.m=true;
  const scrEl=document.querySelector('.screen.active');
  const scr=scrEl?scrEl.id.replace(/^s-/,''):'';
  const inSession=!!(gid('s-session')&&gid('s-session').classList.contains('active'));
  const isEditing=ST.editSession!=null||!!ST.editDay||scr==='dayedit'||scr==='swap'||inSession;
  if(isEditing){
    s.done=true;ST.restExpired=null;
    const grp=woGroup(pi);
    const {goIdx,nextSet,retId,restSecs,isLastSet}=nextAfterSet(grp,pi,si);
    if(goIdx!=null){
      ST.exi=goIdx;ST.noteEditIdx=null;ST.woScreen='wo';
    }else{
      ST.restTotal=restSecs;ST.restEnd=endAt+restSecs*1000;
      ST.restInfo={si,done:s,next:nextSet,isLastSet,ssReturn:retId,setU:s.u||null,startedAt:endAt};
      ST.exi=pi;
      ST.rs=Math.max(0,Math.round((ST.restEnd-now)/1000));
      if(ST.restEnd<=now){
        const endRes=ST.restInfo;ST.restExpired={setU:endRes.setU,startedAt:endAt,end:ST.restEnd,total:restSecs,isLastSet:!!isLastSet,ssReturn:retId,exi:item.u||null};
        ST.restEnd=null;ST.restInfo=null;
        if(retId!=null){const ri=sdIndexById(retId);if(ri>=0){ST.exi=ri;ST.noteEditIdx=null;ST.woScreen='wo';}}
        else{
          const pending=typeof pendingRatings==='function'?pendingRatings(ST.exi):[];
          if(pending.length){ST.restRated=false;ST.manualFeelId=null;ST.woScreen='exfeel';}
          else if(isLastSet){
            ST.restRated=false;const nextIdx=(grp?grp.end:ST.exi)+1;
            if(nextIdx<ST.sd.length){ST.exi=nextIdx;ST.noteEditIdx=null;ST.woScreen='wo';}
            else{ST.woScreen='feel';clearInterval(ST.et);clearInterval(ST.rt);ST.pendingRec=buildRec();releaseWakeLock();healthSyncTrigger('end');}
          }else{ST.woScreen='wo';}
        }
      }else{
        ST.woScreen='rest';
      }
    }
    saveInProgress();
    return true;
  }
  if(!wasAlerted&&!silent&&(now-endAt<3000)){beep(1320,.28);setTimeout(()=>beep(1760,.4),350);vib([200,100,300]);}
  ST.exi=pi;
  dset(si);
  if(ST.restEnd){
    if(ST.restInfo)ST.restInfo.startedAt=endAt;
    ST.restEnd=endAt+(ST.restTotal||ST.rs||0)*1000;
    ST.rs=Math.max(0,Math.round((ST.restEnd-now)/1000));
    updT();
    if(ST.restEnd<=now){
      clearInterval(ST.rt);ST.rt=null;
      endRest(true);
    }else{
      saveInProgress();
    }
  }else{
    saveInProgress();
  }
  return true;
}
function toggleHold(i){
  const item=ST.sd&&ST.sd[ST.exi];if(!item||!item.sets[i])return;
  const s=item.sets[i];
  const isThis=HOLD_SET_U?s.u===HOLD_SET_U:HOLD_IDX===i;
  if(isThis){
    if(HOLD_PAUSED)resumeRunningHold();
    else pauseRunningHold();
  }else{
    if(s.done||HOLD_IDX!==null||HOLD_SET_U!==null)return;
    const now=Date.now();
    if(ST.paused&&typeof resumeWoIfPaused==='function')resumeWoIfPaused(now);
    ensureWorkoutItemIds();
    if(typeof ensureAudio==='function')ensureAudio();
    if(typeof armRestAudioKick==='function')armRestAudioKick();
    HOLD_TARGET=holdTarget(item);HOLD_HELD_MS=0;HOLD_PAUSED=false;HOLD_ALERTED=false;
    HOLD_IDX=i;HOLD_ITEM_U=item.u;HOLD_SET_U=s.u;HOLD_ID=typeof newWatchId==='function'?newWatchId():null;HOLD_START=now;renderEx();
    startHoldTimerInterval(i);
    try{if(typeof watchPush==='function')watchPush(true);}catch(e){}
  }
}
function livePR(name,set){
  let best=historyPRs()[name];
  ST.sd.forEach(item=>{if(item.ex.name===name)item.sets.forEach(s=>{if(s!==set&&prBeats(name,s,best))best=s;});});
  return prBeats(name,set,best);
}
function prSetText(p){const m=exerciseMeta(p.name)||{};return(m.note==='bodyweight'?bwWeightLabel(p.w):p.w+CFG.unit)+' \u00d7 '+(m.holdSecs?t('wk_held').replace('{t}',fmt(p.r)):t('wk_reps').replace('{n}',p.r));}
function bwWeightLabel(w){return w>0?t('wk_bw_added').replace('{w}',w+CFG.unit):w<0?t('wk_bw_assisted').replace('{w}',Math.abs(w)+CFG.unit):t('bodyweight_badge');}
function showPR(name,w,r,isBW,holdSecs){track('pr_hit');const el=gid('prt-w');if(!el)return;el.innerHTML='<div class="pr-stamp"><i class="ti ti-star" aria-hidden="true" style="font-size:16px;color:var(--brand-gold)"></i> '+t('wk_new_pr')+' '+esc(exDisplayName(name))+' \u2014 '+(isBW?bwWeightLabel(w):w+CFG.unit)+' \u00d7 '+(holdSecs?t('wk_held').replace('{t}',fmt(r)):t('wk_reps').replace('{n}',r))+'</div>';setTimeout(woBanner,5000);}
function woGroup(P){
  const sd=ST.sd;if(P<0||P>=sd.length)return null;
  const linkedPrev=P>0&&!!sd[P-1].ex.linkNext;
  const linksNext=!!sd[P].ex.linkNext;
  if(!linkedPrev&&!linksNext)return null;
  let start=P;while(start>0&&sd[start-1].ex.linkNext)start--;
  let end=P;while(end<sd.length-1&&sd[end].ex.linkNext)end++;
  return{start,end,pos:P-start+1,size:end-start+1};
}
function woGroupLetter(P){
  const sd=ST.sd;let n=0;
  for(let k=0;k<=P;k++){const isStart=!!sd[k].ex.linkNext&&(k===0||!sd[k-1].ex.linkNext);if(isStart)n++;}
  return n;
}
function hasWorkLeft(item){return item.sets.some(s=>!s.done&&s.t!=='w');}
// Warm-ups left open after a work set was logged count as passed over.
function hasWarmupLeft(item){return !!(item&&Array.isArray(item.sets)&&item.sets.some(s=>!s.done&&s.t==='w')&&!itemHasDoneWork(item));}
function doneWorkCount(item){return(item&&Array.isArray(item.sets))?item.sets.filter(s=>s.done&&s.t!=='w').length:0;}
function grpHasWorkLeft(grp){if(!grp||!Array.isArray(ST.sd))return false;for(let k=grp.start;k<=grp.end;k++){if(hasWorkLeft(ST.sd[k]))return true;}return false;}
function goToExercise(P){if(P!==ST.exi)finishRunningHold();if(P>=ST.sd.length){finishWo();return;}ST.exi=P;ST.noteEditIdx=null;clearInterval(ST.rt);ss('wo');renderEx();saveInProgress();}
function dset(i){
  const item=ST.sd[ST.exi];const sets=item.sets;
  if(sets[i].done){sets[i].done=false;clearItemAsked(item);renderEx();saveInProgress();return;}
  if(ST.paused&&typeof resumeWoIfPaused==='function')resumeWoIfPaused(Date.now());
  if(typeof finishRunningHold==='function'){const curSet=sets[i];if(HOLD_SET_U?curSet.u!==HOLD_SET_U:HOLD_IDX!==i)finishRunningHold();else clearHoldTimer();}
  sets[i].done=true;ST.restExpired=null;const ex=item.ex;const s=sets[i];const isBW=ex.note==='bodyweight';
  if(s.t!=='w'&&livePR(ex.name,s))showPR(ex.name,s.w,s.r,isBW,ex.holdSecs);
  const grp=woGroup(ST.exi);
  if(grp&&grp.size>1){supersetAdvance(grp,i);return;}
  const nextSet=s.t==='w'?(sets.find((x,j)=>j>i&&!x.done)||sets.find((x,j)=>j!==i&&!x.done&&x.t!=='w')||null):(sets.find((x,j)=>j!==i&&!x.done&&x.t!=='w')||null);
  renderEx();startRest(ex,i,s,nextSet);
}
function supersetAdvance(grp,i){
  const P=ST.exi;
  ensureWorkoutItemIds();
  const s=ST.sd[P].sets[i];
  const {goIdx,nextSet,retId}=nextAfterSet(grp,P,i);
  if(goIdx!=null){ST.exi=goIdx;ss('wo');renderEx();saveInProgress();return;}
  startRest(ST.sd[P].ex,i,s,nextSet,retId);
}
function addDropSet(i){
  const item=ST.sd[ST.exi];const sets=item.sets;const s=sets[i];const ex=item.ex;
  sets[i].done=true;
  const isBW=ex.note==='bodyweight';
  if(s.t!=='w'&&livePR(ex.name,s))showPR(ex.name,s.w,s.r,isBW,ex.holdSecs);
  const ds={t:'d',w:dropWeight(ex,s.w),r:s.r,done:false};
  if(typeof newWatchId==='function')ds.u=newWatchId();
  sets.splice(i+1,0,ds);
  clearItemAsked(item);
  renderEx();saveInProgress();
}
// Mid-workout set count changes. A new set clones the last work set (pyramid
// exercises continue their ramp, snapped to loadable gym weight); removal is
// only offered on un-logged sets, so logged work — and the PRs derived from
// it — is never silently rewritten. At least one work set always remains.
function addWorkSet(){
  const item=ST.sd[ST.exi];const sets=item.sets;const ex=item.ex;
  const work=sets.filter(x=>x.t!=='w');const last=work[work.length-1];
  let w=last?last.w:(defaultW(ex)||0);
  const r=last?last.r:(ex.holdSecs?0:(CFG.prefReps||10));
  // The next step from the first work set (steps can repeat a weight), unless the last one was changed by hand.
  const xs=work.filter(x=>x.t==='x'),n=xs.length;
  if(isPyramidEx(ex)&&n)w=xs[n-1].w===pyramidWeight(ex,xs[0].w,n-1)?pyramidWeight(ex,xs[0].w,n):pyramidWeight(ex,xs[n-1].w,1);
  const ns={t:'x',w,r,done:false};
  if(typeof newWatchId==='function')ns.u=newWatchId();
  sets.push(ns);
  clearItemAsked(item);
  renderEx();saveInProgress();
}
function delSet(i){
  const sets=ST.sd[ST.exi].sets;const s=sets[i];
  if(!s||s.done)return;
  if(s.t!=='w'&&sets.filter(x=>x.t!=='w').length<=1)return;
  if(HOLD_IDX!==null)return;
  sets.splice(i,1);
  renderEx();saveInProgress();
}
// Labels are read through t() each time (getters), so a language change applies.
const FEEL_OPTS=[
  {k:'easy',icon:'<i class="feel-dot" style="background:#3C8464" aria-hidden="true"></i>',get label(){return t('rir_5plus');},color:'#6ED4A0',get sub(){return t('rir_5plus_sub');}},
  {k:'good',icon:'<i class="feel-dot" style="background:#4A6FA5" aria-hidden="true"></i>',get label(){return t('rir_3_4');},color:'#8CB4F0',get sub(){return t('rir_3_4_sub');}},
  {k:'hard',icon:'<i class="feel-dot" style="background:#A5822B" aria-hidden="true"></i>',get label(){return t('rir_1_2');},color:'#E8C15A',get sub(){return t('rir_1_2_sub');}},
  {k:'max',icon:'<i class="feel-dot" style="background:#C05A3E" aria-hidden="true"></i>',get label(){return t('rir_0');},color:'#FFD0C2',get sub(){return t('rir_0_sub');}}
];
function plateLabel(w,base){return t('wk_plates_machine').replace('{w}',w+CFG.unit).replace('{b}',base+CFG.unit);}
function repsLabel(ex,r){return ex.holdSecs?t('hold_start_btn'):t('wk_reps').replace('{n}',r);}
// The rest screen's status line and "next" heading. Shared with the restore path
// in storage.js, which redraws the same screen after a relaunch.
function restWorkNum(sets,idx){
  if(!Array.isArray(sets))return idx+1;
  let n=0;for(let k=0;k<=idx&&k<sets.length;k++)if(sets[k]&&sets[k].t!=='w'&&sets[k].t!=='d')n++;
  return n||1;
}
function restStatusLine(si,done,next,isLastSet,ssRound,sets,hasNext,ssGroupSize){
  if(ssRound){
    if(done&&done.t==='w')return t(next&&next.t==='w'?'wk_ss_wu_round_done':'wk_ss_wu_done_before_work');
    return t('wk_ss_round_done');
  }
  const arr=Array.isArray(sets)?sets:(ST.sd&&ST.sd[ST.exi]?ST.sd[ST.exi].sets:null);
  const moreEx=hasNext!==undefined?hasNext:(ST.sd?ST.exi<ST.sd.length-1:true);
  if(ssGroupSize>1){
    return t(ssGroupSize>2?(moreEx?'wk_circuit_done_before_ex':'wk_circuit_done'):(moreEx?'wk_ss_done_before_ex':'wk_ss_done'));
  }
  const nextIdx=(arr&&next)?arr.findIndex(x=>x&&(next.u?x.u===next.u:x===next)):-1;
  const targetIdx=nextIdx>=0?nextIdx:si+1;
  if(done.t==='w'){
    if(isLastSet)return t(moreEx?'wk_rest_wu_before_ex':'wk_rest_wu_last_done');
    if(next&&next.t==='w')return t('wk_rest_wu_before_wu');
    return t('wk_rest_wu_before_set').replace('{m}',restWorkNum(arr,targetIdx));
  }
  const n=restWorkNum(arr,si);
  if(isLastSet)return t(moreEx?'wk_rest_before_ex':'wk_rest_last_done').replace('{n}',n);
  if(next&&next.t==='w')return t('wk_rest_before_set').replace('{n}',n).replace('{m}',t('wk_warmup_set'));
  return t('wk_rest_before_set').replace('{n}',n).replace('{m}',restWorkNum(arr,targetIdx));
}
function restNextHeading(isLastSet,hasNext){return isLastSet?t(hasNext?'wk_up_next':'wk_almost_there'):t('next_set_label');}
function setPrepLabel(ex,s){
  const isBW=ex.note==='bodyweight';const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  const dispW=isBW?bwWeightLabel(s.w):mwBase>0?plateLabel((+(s.w-mwBase).toFixed(1)),mwBase):s.w+CFG.unit;
  return repsLabel(ex,s.r)+' @ '+dispW;
}
function renderRestFeel(ref){
  const P=sdIndexById(ref);const item=P>=0?ST.sd[P]:null;if(!item)return;const sel=item.exFeel;
  const pending=pendingRatings(ST.exi);
  const isPending=pending.some(it=>it.u===item.u);
  gid('r-feel-q').textContent=sel!=null&&!isPending?t('wk_rated'):t('wk_last_set_q').replace('{name}',exDisplayName(item.ex.name));
  const skipBtn=isPending?'<button type="button" class="bs" style="grid-column:1/-1;width:100%;margin-top:4px;font-size:13px" onclick="restRate(null)">'+esc(t('btn_skip_rating'))+'</button>':'';
  gid('r-feel-btns').innerHTML=FEEL_OPTS.map(o=>'<button class="feel-btn" style="margin-bottom:0'+(sel===o.k?';border-color:var(--accent);background:var(--tint-green-1)':'')+'" onclick="restRate(\''+o.k+'\')"><span class="feel-icon">'+o.icon+'</span><div><div style="font-size:13px;font-weight:600;color:'+o.color+'">'+o.label+'</div><div style="font-size:11px;color:var(--txt2);margin-top:2px">'+o.sub+'</div></div></button>').join('')+skipBtn;
}
function restRate(feel){
  const pending=pendingRatings(ST.exi);
  const target=pending.length?pending[0]:null;
  if(!target)return;
  target.asked=true;
  if(feel!=null)target.exFeel=feel;
  ST.restExpired=null;
  const nextPending=pendingRatings(ST.exi);
  if(nextPending.length>0){
    ST.restRated=false;
    renderRestFeel(nextPending[0].u);
  }else{
    ST.restRated=true;
    if(feel!=null)renderRestFeel(target.u);
    else gid('r-feel').style.display='none';
  }
  saveInProgress();
  try{if(typeof psOnRestRated==='function')psOnRestRated();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}
}
// The "next" card and tip on the rest screen, from the saved rest state. Also
// used when a workout is resumed, so gp_wip never has to hold ready-made HTML.
function renderRestNext(ex,info){
  const {next,isLastSet,ssReturn}=info,ssRound=ssReturn!=null;
  const isBW=ex.note==='bodyweight';const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  const srIdx=sdIndexById(ssReturn);
  const grp=woGroup(ST.exi);
  const afterIdx=(isLastSet&&!ssRound&&grp&&grp.size>1?grp.end:ST.exi)+1;
  const nextItem=ssRound&&srIdx>=0?ST.sd[srIdx]:(afterIdx<ST.sd.length?ST.sd[afterIdx]:null);
  if(ssRound&&nextItem){
    gid('r-nx-h').textContent=t('wk_next_round');
    const nx=nextItem.ex;const nxBW=nx.note==='bodyweight';const nxMw=nx.machine&&ST.mw[mwKey(nx.name)]!==undefined?ST.mw[mwKey(nx.name)]:0;
    const dispW=nxBW?bwWeightLabel(next.w):nxMw>0?plateLabel((+(next.w-nxMw).toFixed(1)),nxMw):next.w+CFG.unit;
    const repLbl=repsLabel(nx,next.r);
    gid('r-nx').innerHTML='<span style="color:var(--txt2)">'+t('wk_back_to')+'</span> <strong>'+esc(exDisplayName(nx.name))+'</strong> \u2014 '+repLbl+' @ '+dispW;
    gid('r-fb').innerHTML='<span style="font-size:11px;color:var(--txt2);display:block;margin-bottom:4px">'+t('wk_for_next')+' <strong>'+esc(exDisplayName(nx.name))+'</strong></span>'+tipFor(nx.name);
  }else if(isLastSet){
    gid('r-nx-h').textContent=restNextHeading(true,!!nextItem);
    if(nextItem){
      const nx=nextItem.ex;const fs=nextItem.sets[0];
      const fsLine=fs?'<div style="margin-top:6px;font-size:13px;color:var(--txt2)">'+t(fs.t==='w'?'wk_warmup_set':'wk_first_set')+': <strong style="color:var(--txt)">'+setPrepLabel(nx,fs)+'</strong></div>':'';
      gid('r-nx').innerHTML='<span style="color:var(--txt2)">'+t('wk_next')+'</span> <strong>'+esc(exDisplayName(nx.name))+'</strong>'+fsLine;
    }else gid('r-nx').innerHTML='<span style="color:var(--txt2)">'+t('wk_next')+'</span> '+t('wk_finish_workout');
    const pending=pendingRatings(ST.exi);
    if(pending.length>0){gid('r-feel').style.display='block';renderRestFeel(pending[0].u);ST.restRated=false;}
    else{gid('r-feel').style.display='none';ST.restRated=true;}
    const tipEx=nextItem?nextItem.ex:ex;
    gid('r-fb').innerHTML=(nextItem?'<span style="font-size:11px;color:var(--txt2);display:block;margin-bottom:4px">'+t('wk_for_next')+' <strong>'+esc(exDisplayName(nextItem.ex.name))+'</strong></span>':'')+tipFor(tipEx.name);
  }else{
    gid('r-nx-h').textContent=t('next_set_label');
    const dispW=isBW?bwWeightLabel(next.w):mwBase>0?(+(next.w-mwBase).toFixed(1))+CFG.unit+' plates (+'+mwBase+CFG.unit+' machine)':next.w+CFG.unit;
    const repLbl=repsLabel(ex,next.r);
    gid('r-nx').innerHTML='<span style="color:var(--txt2)">'+t('wk_next')+'</span> '+repLbl+' @ <strong>'+dispW+'</strong>'+(ex.note&&!isBW?' ('+esc(exNoteLabel(ex.note))+')':'');
    gid('r-fb').innerHTML=tipFor(ex.name);
  }
}
function startRest(ex,si,done,next,ssReturn){
  ensureWorkoutItemIds();
  let retId=ssReturn!=null?(typeof ssReturn==='number'&&ST.sd[ssReturn]?ST.sd[ssReturn].u:ssReturn):null;
  const grp=woGroup(ST.exi);
  if(!next){// logged out of order: the next set is the first one still open here, else in the rest of the group
    const open=ratingGroup(ST.exi).slice().sort((a,b)=>(b===ST.sd[ST.exi])-(a===ST.sd[ST.exi])).find(hasWorkLeft);
    if(open){next=open.sets.find(x=>!x.done&&x.t!=='w');if(open!==ST.sd[ST.exi])retId=open.u;}
  }
  const ssRound=retId!=null;
  const curHasWork=ST.sd[ST.exi]?hasWorkLeft(ST.sd[ST.exi]):false;
  const isLastSet=!next&&!(grp?grpHasWorkLeft(grp):curHasWork);
  const isGroupEnd=isLastSet&&!ssRound&&grp&&grp.size>1&&!grpHasWorkLeft(grp);
  const grpSize=isGroupEnd?grp.size:0;
  const hasNext=((isGroupEnd?grp.end:ST.exi)+1)<ST.sd.length;
  ST.restRated=isLastSet&&pendingRatings(ST.exi).length===0;ST.restExpired=null;gid('r-feel').style.display='none';
  gid('r-en').textContent=exDisplayName(ex.name);
  gid('r-sl').textContent=restStatusLine(si,done,next,isLastSet,ssRound,ST.sd[ST.exi]?ST.sd[ST.exi].sets:null,hasNext,grpSize);
  const startedAt=Date.now();
  ST.rs=done.t==='w'?Math.round(CFG.prefRest*0.67):CFG.prefRest;ST.restTotal=ST.rs;updT();
  ST.restEnd=startedAt+ST.rs*1000;ST.restInfo={si,done,next,isLastSet,ssReturn:retId,setU:done&&done.u||null,startedAt};
  renderRestNext(ex,ST.restInfo);
  ss('rest',true);ensureAudio();armRestAudioKick();startRestCountdown();
  saveInProgress();
  try{if(typeof psOnRestStart==='function')psOnRestStart();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}
}
function updT(){const el=gid('t-dsp');if(el)el.textContent=ST.rs;try{if(typeof psOnRestTick==='function')psOnRestTick();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}const c=gid('t-cir');if(!c)return;const pct=ST.restTotal>0?Math.max(0,Math.min(100,Math.round(ST.rs/ST.restTotal*100))):0;c.style.setProperty('--ring-pct',pct+'%');c.style.setProperty('--ring-color',ST.rs<=10?'var(--accent)':'var(--brand-amber)');}
function adj(d){const now=Date.now();if(ST.paused&&typeof resumeWoIfPaused==='function')resumeWoIfPaused(now);ST.restEnd=(ST.restEnd||now)+d*1000;ST.rs=Math.max(0,Math.round((ST.restEnd-now)/1000));ST.restTotal=Math.max(ST.rs,(ST.restTotal||ST.rs)+d);updT();saveInProgress();}
function skip(){if(ST.paused&&typeof resumeWoIfPaused==='function')resumeWoIfPaused(Date.now());clearInterval(ST.rt);endRest(false);}
function prevEx(){if(ST.exi>0){finishRunningHold();ST.exi--;ST.noteEditIdx=null;clearInterval(ST.rt);ss('wo');renderEx();}}
function nextEx(){finishRunningHold();if(ST.exi<ST.sd.length-1){ST.exi++;ST.noteEditIdx=null;clearInterval(ST.rt);ss('wo');renderEx();}else finishWo();}
function showExFeelFor(item,isManual){
  if(!item)return;
  ensureWorkoutItemIds();
  ST.manualFeelId=isManual?item.u:null;
  const ex=item.ex;
  const sets=item.sets.filter(s=>s.done&&s.t!=='w');
  const isBW=ex.note==='bodyweight';const isHold=!!ex.holdSecs;const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  const setsStr=sets.map((s,i)=>{const dispW=isBW?bwWeightLabel(s.w):mwBase>0?(+(s.w-mwBase).toFixed(1))+'+'+mwBase+'='+s.w+CFG.unit:s.w+CFG.unit;const amt=isHold?t('wk_held').replace('{t}',fmt(s.r)):s.r;return t('aria_setname_n').replace('{n}',i+1)+': '+dispW+' \u00d7 '+amt;}).join(' \u00b7 ')||t('wk_no_sets');
  gid('ef-name').textContent=exDisplayName(ex.name);gid('ef-sets').textContent=setsStr;ss('exfeel');saveInProgress();
}
function askExFeel(target,opts){
  const manual=(target===undefined||target===null);
  const resume=!!(opts&&opts.resume);
  if(manual){
    const item=ST.sd[ST.exi];if(!item)return;
    if(!resume&&item.sets.some(s=>!s.done)&&!confirm(t('wk_sets_left_confirm').replace('{name}',exDisplayName(item.ex.name)))){ST.manualFeelId=null;return;}
    if(!resume)finishRunningHold();
    if(isMobility(item.ex)||!itemHasDoneWork(item)){nextEx();return;}
    showExFeelFor(item,true);
    return;
  }
  const idx=typeof target==='object'?ST.sd.indexOf(target):sdIndexById(target);
  if(idx<0||!ST.sd[idx])return;
  if(!resume)finishRunningHold();
  showExFeelFor(ST.sd[idx],false);
}
function submitExFeel(feel){
  ST.restExpired=null;
  if(ST.manualFeelId!=null){
    const P=sdIndexById(ST.manualFeelId);
    if(P>=0&&ST.sd[P]){ST.sd[P].asked=true;if(feel!=null)ST.sd[P].exFeel=feel;}
    ST.manualFeelId=null;
    nextEx();return;
  }
  const pending=pendingRatings(ST.exi);
  if(pending.length){
    pending[0].asked=true;
    if(feel!=null)pending[0].exFeel=feel;
  }
  const nextPending=pendingRatings(ST.exi);
  if(nextPending.length){showExFeelFor(nextPending[0],false);return;}
  const grp=woGroup(ST.exi);
  goToExercise((grp?grp.end:ST.exi)+1);
}
let FINISH_BUSY=false;
function finishWo(atTime){
  if(atTime===undefined&&typeof watchOn==='function'&&watchOn()&&!(typeof WATCH_RUN!=='undefined'&&WATCH_RUN)){
    if(FINISH_BUSY)return;
    FINISH_BUSY=true;
    const day=ST.day,wid=ST.wid;
    const btns=Array.prototype.slice.call(document.querySelectorAll('#s-wo .bp, #s-exfeel .feel-btn, #s-exfeel .bs, #s-rest .bp'));
    btns.forEach(b=>{b.disabled=true;});
    const gate=typeof watchDrainBeforeFinish==='function'?watchDrainBeforeFinish():null;
    Promise.resolve(gate).finally(()=>{
      FINISH_BUSY=false;
      btns.forEach(b=>{b.disabled=false;});
      if(!ST.day||ST.day!==day||ST.wid!==wid||ST.pendingRec)return;
      finishWoCore();
    });
    return;
  }
  finishWoCore(atTime);
}
function finishWoCore(atTime){
  if(typeof clearHoldTimer==='function')clearHoldTimer();
  clearInterval(ST.et);clearInterval(ST.rt);ST.et=null;ST.rt=null;
  ST.restEnd=null;ST.restInfo=null;ST.restExpired=null;
  ST.pendingRec=buildRec(atTime);
  const ni=gid('feel-note-inp');if(ni)ni.value=(ST.pendingRec&&ST.pendingRec.note)||'';
  releaseWakeLock();healthSyncTrigger('end');ss('feel');saveInProgress();
}
function buildRec(atTime){
  const dayName=getDayName(ST.day);const done=ST.sd.reduce((a,item)=>a+item.sets.filter(s=>s.done).length,0);
  const hasAt=typeof atTime==='number'&&isFinite(atTime);
  const now=hasAt?new Date(atTime):new Date();
  const durSecs=hasAt?woElapsed(atTime):ST.es;
  return{unit:CFG.unit,deload:ST.deload||undefined,day:ST.day,cid:ST.t0||null,fin:now.getTime(),dayName,date:now.toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'}),dk:dkey(now),mk:mkey(now),dur:fmt(durSecs),sets:done,feel:null,note:null,exercises:ST.sd.map(item=>({name:item.ex.name,exFeel:item.exFeel||null,note:item.userNote||null,deload:item.deload,sets:item.sets.map(s=>({w:s.w,r:s.r,done:s.done,t:s.t}))}))};
}
function submitFeel(feel,opts){
  const fromWatch=!!(opts&&opts.fromWatch);
  const rec=ST.pendingRec;if(!rec)return false;
  clearTimeout(FEEL_NOTE_TIMER);FEEL_NOTE_TIMER=null;
  const noteEl=gid('feel-note-inp'),typed=noteEl?(noteEl.value||'').trim():'';
  rec.feel=feel;
  if(fromWatch){rec.note=typed||rec.note||null;}
  else{rec.note=typed||null;if(noteEl)noteEl.value='';}
  if(ST.wid){
    rec.wid=ST.wid;
    if(typeof watchBuildMap==='function'){
      const wm=watchBuildMap();
      rec.watchMap=wm.map;
      rec.watchItemMap=wm.itemMap;
    }
    if(Array.isArray(ST.endedHoldIds)&&ST.endedHoldIds.length){
      rec.endedHoldIds=ST.endedHoldIds.filter(x=>typeof x==='string'&&x).slice(-20);
    }
  }
  const hadBadges=Object.keys(ST.badges||{}),beforePRs=historyPRs();
  // cid (the workout's start time) makes a retry or relaunch idempotent. If the
  // history write fails, the finished record is parked in gp_done and gp_wip is
  // kept; settlePendingDone() saves it as soon as storage works again.
  const added=!hasCid(rec.cid);
  if(added)ST.history.push(historyRecord(rec));
  recomputePRs();recomputeBadges();
  let persisted=false;
  if(saveData()){persisted=true;completeDeload(rec);clearInProgress();try{if(typeof watchOnFinishSaved==='function')watchOnFinishSaved(rec);}catch(e){}healthSaveWorkout(rec);}
  else{try{if(parkDoneRecord(rec)){persisted=true;clearInProgress();}}catch(e){}}
  if(fromWatch&&!persisted){if(added)ST.history=ST.history.filter(h=>h.cid!==rec.cid);recomputePRs();recomputeBadges();return false;}
  ST.day=null;ST.wid=null;ST.watchDone=null;ST.endedHoldIds=[];ST.pendingRec=null;ST.pauses=[];ST.pausedAt=null;ST.restExpired=null;
  // Diff the derived badge set around the push — whatever appeared is what this
  // session earned. Backfill can't leak in here: that happens once, in load().
  const newBadges=BADGES.filter(b=>ST.badges[b.id]&&hadBadges.indexOf(b.id)===-1);
  const names=new Set(rec.exercises.map(e=>e.name));const newPRs=Object.keys(ST.prs).filter(name=>names.has(name)&&prBeats(name,{...ST.prs[name],done:true,t:'x'},beforePRs[name])).map(name=>({name,w:ST.prs[name].w,r:ST.prs[name].r}));
  const doneExCount=rec.exercises.filter(e=>(e.sets||[]).some(s=>s&&s.done)).length;
  const sc=sessionSetCounts(rec);
  gid('su-lb').textContent=rec.dayName+' \u00b7 '+showDate(rec.dk,rec.date);gid('su-du').textContent=rec.dur;gid('su-vol').textContent=fmtVol(sessionVolume(rec),CFG.unit);gid('su-ex').textContent=doneExCount;gid('su-se').textContent=sc.work+(sc.wu?' + '+t(sc.wu===1?'wu_suffix_1':'wu_suffix_n').replace('{n}',sc.wu):'');
  gid('su-pr').innerHTML=newPRs.length?newPRs.map(p=>'<div class="pr-stamp"><i class="ti ti-star" aria-hidden="true" style="color:var(--brand-gold)"></i> '+t('wk_new_pr_c')+' '+esc(exDisplayName(p.name))+' \u2014 '+prSetText(p)+'</div>').join(''):'';
  gid('su-badges').innerHTML=newBadges.map(b=>'<div class="bdg-unlock"><span class="bdg-wrap">'+badgeSvg(b.id,false)+'</span><span><span class="u-l" data-i18n="badge_unlocked">'+esc(t('badge_unlocked'))+'</span><span class="u-n" style="display:block">'+esc(t('bdg_'+b.id+'_name'))+'</span></span></div>').join('');
  const feelColors={easy:'#6ED4A0',good:'#8CB4F0',hard:'#E8C15A',max:'#FFD0C2'};const feelLabel=FEEL_META[feel].l+' '+FEEL_META[feel].e;
  gid('su-feel-tag').innerHTML='<div style="background:var(--bg2);border-radius:10px;padding:12px 16px;display:flex;align-items:center;gap:8px;font-size:13px;font-weight:500;color:'+feelColors[feel]+'"><i class="ti ti-mood-smile" aria-hidden="true"></i> '+t('wk_session_feel').replace('{l}',feelLabel)+'</div>';
  ST.lastSummary={rec,newPRs,newBadges:newBadges.map(b=>t('bdg_'+b.id+'_name'))};
  track('workout_complete');
  if(typeof WATCH_SUM_FROM_WATCH!=='undefined')WATCH_SUM_FROM_WATCH=fromWatch;
  clearSharePreview();
  ss('sum');
  loadSumMetrics(rec);
  return persisted;
}
let SHARE_PREVIEW_URL=null;
function clearSharePreview(){
  const wrap=gid('share-preview-wrap'),img=gid('share-preview-img');
  if(wrap)wrap.style.display='none';
  if(img)img.removeAttribute('src');
  if(SHARE_PREVIEW_URL){try{URL.revokeObjectURL(SHARE_PREVIEW_URL);}catch(e){}SHARE_PREVIEW_URL=null;}
}
let SUM_METRICS_TIMERS=[],SUM_METRICS_SEQ=0;
function clearSumMetricsTimers(){SUM_METRICS_TIMERS.forEach(clearTimeout);SUM_METRICS_TIMERS=[];}
function loadSumMetrics(rec){
  clearSumMetricsTimers();
  const seq=++SUM_METRICS_SEQ;
  const el=gid('su-metrics');if(el){el.textContent='';el.style.display='none';}
  if(!isNative()||(!CFG.healthSave&&!CFG.watchOn)||!rec)return;
  const run=async()=>{
    if(seq!==SUM_METRICS_SEQ)return;
    const sumEl=gid('s-sum');if(!sumEl||!sumEl.classList.contains('active'))return;
    const m=await healthMetrics(rec);
    if(seq!==SUM_METRICS_SEQ||!sumEl.classList.contains('active'))return;
    const text=formatHealthMetrics(m);
    const out=gid('su-metrics');
    if(out){out.textContent=text;out.style.display=text?'block':'none';}
  };
  run();
  [5000,20000,60000].forEach(ms=>{SUM_METRICS_TIMERS.push(setTimeout(run,ms));});
}
async function shareSessionCard(){
  const summary=ST.lastSummary;if(!summary)return;
  const{rec,newPRs}=summary;
  // The card uses the app's own faces; load them first (a canvas never waits for a font), and fall back to system fonts for ja/ko glyphs.
  try{await Promise.all(['800 40px Archivo','700 40px "Space Mono"','600 20px "Space Grotesk"'].map(f=>document.fonts.load(f)));}catch(e){}
  const SANS='"Space Grotesk",-apple-system,"Hiragino Sans","Apple SD Gothic Neo",sans-serif',DISP='Archivo,"Space Grotesk",-apple-system,"Hiragino Sans","Apple SD Gothic Neo",sans-serif',MONO='"Space Mono","SF Mono",monospace';
  const W=800,H=1000;
  const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#0C1512';ctx.fillRect(0,0,W,H);
  ctx.strokeStyle='#22332A';ctx.lineWidth=1;
  for(let y=40;y<H;y+=32){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke();}
  ctx.fillStyle='#C6F24E';ctx.font='800 28px '+DISP;ctx.fillText('GAINPATH',48,80);
  ctx.fillRect(48,96,64,4);
  ctx.fillStyle='#F0EFE8';ctx.font='800 44px '+DISP;ctx.fillText(rec.dayName,48,180);
  ctx.font='500 20px '+SANS;ctx.fillStyle='#8FA39A';ctx.fillText(showDate(rec.dk,rec.date),48,214);
  const doneExCount=rec.exercises.filter(e=>(e.sets||[]).some(s=>s&&s.done)).length;
  const sc=sessionSetCounts(rec);
  const stats=[[t('duration_label'),rec.dur],[t('sum_volume'),fmtVol(sessionVolume(rec),CFG.unit)],[t('sum_exercises'),String(doneExCount)],[t('sum_sets'),sc.work+(sc.wu?' + '+t(sc.wu===1?'wu_suffix_1':'wu_suffix_n').replace('{n}',sc.wu):'')]];
  const colW=(W-96)/2;
  stats.forEach((s,i)=>{
    const x=48+(i%2)*colW,y=280+Math.floor(i/2)*130;
    ctx.fillStyle='#8FA39A';ctx.font='600 15px '+SANS;ctx.fillText(s[0].toUpperCase(),x,y);
    ctx.fillStyle='#F0EFE8';ctx.font='700 40px '+MONO;ctx.fillText(s[1],x,y+44);
  });
  let py=580;
  if(newPRs.length){
    ctx.fillStyle='#C6F24E';ctx.font='700 18px '+SANS;ctx.fillText(t('wk_canvas_prs'),48,py);
    newPRs.slice(0,4).forEach(p=>{
      py+=38;
      ctx.fillStyle='#F0EFE8';ctx.font='600 20px '+SANS;
      ctx.fillText(exDisplayName(p.name)+' \u2014 '+prSetText(p),48,py);
    });
    py+=14;
  }
  // Badges earned in this session, as text — rasterising the SVG onto the
  // canvas isn't worth it for a line of names.
  const shareBadges=summary.newBadges||[];
  if(shareBadges.length){
    py+=38;
    ctx.fillStyle='#C6F24E';ctx.font='700 18px '+SANS;ctx.fillText(t('wk_canvas_badges'),48,py);
    shareBadges.slice(0,3).forEach(name=>{
      py+=38;
      ctx.fillStyle='#F0EFE8';ctx.font='600 20px '+SANS;
      ctx.fillText(name,48,py);
    });
  }
  ctx.fillStyle='#5C6F65';ctx.font='500 15px '+SANS;ctx.fillText('gainpath \u2014 shihatsu1.github.io/gainpath',48,H-32);
  canvas.toBlob(async blob=>{
    if(!blob)return;
    const file=new File([blob],'gainpath-session.png',{type:'image/png'});
    if(navigator.canShare&&navigator.canShare({files:[file]})){
      try{await navigator.share({files:[file],title:'GainPath session'});return;}catch(e){}
    }
    clearSharePreview();
    const url=URL.createObjectURL(blob);
    SHARE_PREVIEW_URL=url;
    gid('share-preview-img').src=url;gid('share-preview-img').alt=t('wk_share_alt');
    gid('share-preview-wrap').style.display='block';
  },'image/png');
}
