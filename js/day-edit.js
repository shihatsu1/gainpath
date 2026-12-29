// GainPath: day edit, swap and custom exercises
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
// ═══ DAY EDIT (reorder / delete / swap / tap-to-edit sets-reps-weight) ═══
// Mid-workout mode (ST.editMid) is a restricted variant of this same screen:
// no drag-reorder, no inline sets/reps/weight editor — a tap opens the
// do-now/go-back popup instead (see openExNowSheet), since jumping an
// exercise to the front of the queue makes manual reordering unnecessary.
// The top-left button swaps from back-arrow to a destructive cancel-workout
// X. applyDeEditModeUI() drives that swap; call it whenever ST.editMid changes.
function applyDeEditModeUI(){
  const btn=gid('de-back-btn'),icon=gid('de-back-icon'),hint=gid('de-hint');
  if(ST.editMid){
    icon.className='ti ti-x';btn.style.color='#E24B4A';btn.setAttribute('aria-label',t('wo_cancel_confirm_btn'));
    hint.textContent=t('de_hint_mid');
  }else{
    icon.className='ti ti-arrow-left';btn.style.color='';btn.setAttribute('aria-label',t('aria_back'));
    hint.textContent=t('de_hint');
  }
}
function deBack(){if(ST.editMid){openCancelWorkoutSheet();return;}closeDayEdit();}
function openDayEdit(k){
  if(ST.day){openReplaceWorkoutSheet(()=>openDayEdit(k));return;}
  ST.editDay=k;ST.editMid=false;ST.editProg=false;ST.editKeepBoundaryLink=false;ST.editList=getEffectiveDayExercises(k).slice();
  DE_EXPANDED=null;DE_UNDO=null;gid('de-tit').textContent=getDayName(k);
  gid('de-reset-btn').style.display=isCustomDay(k)?'none':'';
  gid('de-commit-btn').innerHTML=t('btn_start_workout')+' <i class="ti ti-arrow-right" aria-hidden="true"></i>';
  applyDeEditModeUI();
  ss('dayedit');renderDayEdit();
}
function openMidWorkoutEdit(){
  ST.editDay=ST.day;ST.editMid=true;ST.editProg=false;DE_EXPANDED=null;DE_UNDO=null;
  gid('de-reset-btn').style.display='';
  ST.editIncludeCurrent=!!(ST.sd[ST.exi]&&!ST.sd[ST.exi].sets[0].done);
  // Copy the identity with the plan, so spreading/reordering an editor entry
  // still finds that occurrence, including two copies of the same exercise.
  ST.sd.forEach((item,i)=>{item.ex={...item.ex,sessionId:i};});
  const keptLen=ST.editIncludeCurrent?ST.exi:ST.exi+1;
  ST.editKeepBoundaryLink=!!(keptLen>0&&ST.sd[keptLen-1]&&ST.sd[keptLen-1].ex.linkNext);
  ST.editList=ST.sd.slice(keptLen).map(item=>({...item.ex}));
  gid('de-tit').textContent=t('de_remaining').replace('{name}',getDayName(ST.day));
  gid('de-commit-btn').innerHTML=t('btn_save_continue')+' <i class="ti ti-check" aria-hidden="true"></i>';
  applyDeEditModeUI();
  ss('dayedit');renderDayEdit();
}
function openCancelWorkoutSheet(){
  gid('cancelwo-overlay').style.display='block';gid('cancelwo-sheet').style.display='block';
  document.body.style.overflow='hidden';
  modalOpen('cancelwo-sheet',closeCancelWorkoutSheet,{keep:['cancelwo-overlay']});
}
function closeCancelWorkoutSheet(){
  gid('cancelwo-overlay').style.display='none';gid('cancelwo-sheet').style.display='none';
  document.body.style.overflow='';
  modalClose('cancelwo-sheet');
}
function doCancelWorkout(){
  const wid=ST.wid;
  closeCancelWorkoutSheet();
  if(typeof clearHoldTimer==='function')clearHoldTimer();
  ST.day=null;ST.wid=null;ST.watchDone=null;ST.pendingRec=null;ST.restInfo=null;ST.restEnd=null;ST.restExpired=null;ST.pauses=[];ST.pausedAt=null;ST.woScreen=null;ST.manualFeelId=null;clearEditState();clearInProgress();releaseWakeLock();healthSyncTrigger('end');
  clearInterval(ST.rt);clearInterval(ST.et);ST.rt=null;ST.et=null;ST.paused=false;
  try{if(typeof watchOnCancelled==='function')watchOnCancelled(wid);}catch(e){}
  refreshHome();ss('home');
}
function openExNowSheet(i){
  ST.exNowIdx=i;
  gid('exnow-name').textContent=exDisplayName(ST.editList[i].name);
  gid('exnow-overlay').style.display='block';gid('exnow-sheet').style.display='block';
  document.body.style.overflow='hidden';
  modalOpen('exnow-sheet',closeExNowSheet,{keep:['exnow-overlay']});
}
function closeExNowSheet(){
  ST.exNowIdx=null;
  gid('exnow-overlay').style.display='none';gid('exnow-sheet').style.display='none';
  document.body.style.overflow='';
  modalClose('exnow-sheet');
}
function midEditOrderChanged(){
  const keptLen=ST.editIncludeCurrent?ST.exi:ST.exi+1;
  const orig=ST.sd.slice(keptLen);
  if(orig.length!==ST.editList.length)return true;
  return orig.some((it,i)=>{const e=ST.editList[i];return !e||it.ex.name!==e.name||(it.ex.sessionId!==undefined&&it.ex.sessionId!==e.sessionId);});
}
function doExNow(){
  const i=ST.exNowIdx;closeExNowSheet();
  if(i==null||!ST.editList[i])return;
  finishRunningHold();
  if(ST.restEnd||ST.rt){
    clearInterval(ST.rt);ST.rt=null;
    ST.restEnd=null;ST.restInfo=null;ST.restExpired=null;ST.restRated=false;
    disarmRestAudioKick();
    try{if(typeof psBeforeEndRest==='function')psBeforeEndRest();}catch(e){try{if(typeof psFailSafe==='function')psFailSafe();}catch(_){}}
  }else if(ST.restInfo){
    ST.restInfo=null;ST.restExpired=null;ST.restRated=false;
  }
  if(!ST.editMid){
    const item=ST.editList.splice(i,1)[0];
    ST.editList.unshift(item);
    commitDayEdit();return;
  }
  ST.manualFeelId=null;
  const listLen=ST.editList.length;
  rebuildMidWorkout();
  const targetIdx=ST.sd.length-listLen+i;
  if(targetIdx>=0&&targetIdx<ST.sd.length){
    const curIdx=ST.exi;
    const curGrp=woGroup(curIdx)||{start:curIdx,end:curIdx};
    const tgtGrp=woGroup(targetIdx)||{start:targetIdx,end:targetIdx};
    if(curGrp.start===tgtGrp.start&&curGrp.end===tgtGrp.end){
      ST.exi=targetIdx;
    }else{
      const oldSd=ST.sd.slice();
      const curGroupItems=oldSd.slice(curGrp.start,curGrp.end+1);
      if(!curGroupItems.some(hasWorkLeft)){
        curGroupItems.forEach(it=>{if(itemHasDoneWork(it)&&it.exFeel==null)it.asked=true;});
      }
      const targetItem=oldSd[targetIdx];
      const block=oldSd.slice(tgtGrp.start,tgtGrp.end+1);
      const curHasLeft=oldSd.slice(curGrp.start,curGrp.end+1).some(it=>it.sets.some(s=>!s.done));
      const insertBefore=curHasLeft?curGrp.start:curGrp.end+1;
      const without=oldSd.slice(0,tgtGrp.start).concat(oldSd.slice(tgtGrp.end+1));
      const adjInsert=tgtGrp.start<insertBefore?insertBefore-block.length:insertBefore;
      ST.sd=without.slice(0,adjInsert).concat(block,without.slice(adjInsert));
      ST.exi=ST.sd.indexOf(targetItem);
      normalizeRestRefs(oldSd);
    }
  }
  ST.noteEditIdx=null;clearEditState();ss('wo');renderEx();
  try{if(typeof watchWake==='function')watchWake();}catch(e){}
}
let DE_UNDO=null;
function renderDeUndo(){
  const el=gid('de-undo');if(!el)return;
  if(!DE_UNDO){el.style.display='none';el.innerHTML='';return;}
  el.style.display='flex';
  el.innerHTML='<span>'+esc(t('de_removed_undo'))+'</span><button type="button" class="db ok" onclick="undoDeleteExFromEdit()">'+esc(t('btn_undo'))+'</button>';
}
function undoDeleteExFromEdit(){
  if(!DE_UNDO)return;
  const u=DE_UNDO;DE_UNDO=null;
  const idx=Math.max(0,Math.min(u.idx,ST.editList.length));
  ST.editList.splice(idx,0,u.ex);
  if(idx>0&&u.prevLinkNext!==undefined)ST.editList[idx-1]={...ST.editList[idx-1],linkNext:u.prevLinkNext};
  if(idx<ST.editList.length-1&&u.nextLinkNext!==undefined)ST.editList[idx+1]={...ST.editList[idx+1],linkNext:u.nextLinkNext};
  if(u.keepBoundaryLink!==undefined&&idx===0&&ST.editMid)ST.editKeepBoundaryLink=u.keepBoundaryLink;
  DE_EXPANDED=null;renderDayEdit();
}
function clearEditState(){ST.editDay=null;ST.editList=[];ST.editMid=false;ST.editIncludeCurrent=false;ST.editKeepBoundaryLink=false;ST.swapIdx=null;ST.swapPart=null;ST.swapSearch='';ST.exNowIdx=null;DE_EXPANDED=null;DE_UNDO=null;}
function rebuildMidWorkout(){
  const old=ST.sd,keptLen=ST.editIncludeCurrent?ST.exi:ST.exi+1,kept=old.slice(0,keptLen);
  const curItem=old[ST.exi]||null;
  // Convert any legacy index-based rest/manual-rating refs using the original array BEFORE reordering.
  normalizeRestRefs(old);
  // Older saved editors have no occurrence IDs. Pair their entries once in
  // occurrence order before using the same identity-based path as new editors.
  if(old.every(it=>it.ex.sessionId===undefined)){
    old.forEach((it,i)=>{it.ex={...it.ex,sessionId:i};});
    const unused=old.slice(kept.length);
    ST.editList=ST.editList.map(ex=>{const i=unused.findIndex(it=>it.ex.name===ex.name);return i<0?ex:{...ex,sessionId:unused.splice(i,1)[0].ex.sessionId};});
  }
  const fullWithWU=addWarmupFlags(kept.map(item=>item.ex).concat(ST.editList));
  const remaining=fullWithWU.slice(kept.length).map(ex=>{
    const item=ex.sessionId!==undefined?old.find(it=>it.ex.sessionId===ex.sessionId&&it.ex.name===ex.name):null;
    if(item&&(enteredWorkoutItem(item)||(plannedWeight(ex)!==undefined||ex.plannedW===undefined)&&['plannedW','plannedWAt','plannedR','plannedSets','doWU'].every(k=>item.ex[k]===ex[k]))){item.ex=ex;return item;}
    const fresh=newWorkoutItem(ex);
    // Same exercise with new warm-ups: keep its note and ids, so a set logged on the watch still finds it.
    if(item){if(item.userNote)fresh.userNote=item.userNote;if(item.u){fresh.u=item.u;assignStableSetIds(fresh);}}
    return fresh;
  });
  // Apply the same boundary link rule used inside the editor (delete middle keeps link, delete tail breaks it, swap keeps link).
  const last=kept[kept.length-1],first=ST.editList[0];
  if(last)last.ex={...last.ex,linkNext:!!(ST.editKeepBoundaryLink&&first)};
  // Logged sets are never deleted with their exercise: it stays, finished, in front.
  const lost=old.slice(kept.length).filter(it=>it.sets.some(s=>s.done)&&!remaining.includes(it));
  lost.forEach(it=>{it.sets=it.sets.filter(s=>s.done);it.ex={...it.ex,linkNext:false};});
  ST.sd=lost.concat(kept,remaining);
  ensureWorkoutItemIds();
  if(curItem){const ni=ST.sd.indexOf(curItem);if(ni>=0)ST.exi=ni;}
  normalizeRestRefs(old);
}
function closeDayEdit(){
  if(ST.editProg){ST.editProg=false;ST.editDay=null;ST.editList=[];DE_EXPANDED=null;DE_UNDO=null;gid('de-reset-btn').style.display='';renderProgramBuilder();ss('prog');return;}
  const wasMid=ST.editMid;
  if(wasMid&&ST.editDay&&ST.editList.length){
    if(midEditOrderChanged())finishRunningHold();
    rebuildMidWorkout();
    // Session-only: a mid-workout reorder/swap/delete must not touch the day the
    // user organized before Start (customDays/dayLinks/dayPlan stay as they were).
  }else if(!wasMid&&ST.editDay&&ST.editList.length){
    const def=getDayExercises(ST.editDay,CFG.sex).map(e=>e.name);
    const cur=ST.editList.map(e=>e.name);
    const changed=def.length!==cur.length||def.some((n,i)=>n!==cur[i]);
    if(changed)CFG.customDays[ST.editDay]=cur;else delete CFG.customDays[ST.editDay];
    saveDayLinks(ST.editDay,ST.editList);saveDayPlan(ST.editDay,ST.editList);saveCFG();
  }
  clearEditState();
  if(wasMid){ss('wo');saveInProgress();try{if(typeof watchWake==='function')watchWake();}catch(e){}}else{ss('home');if(!ST.day)clearInProgress();}
}
function plannedFor(ex){
  const isBW=ex.note==='bodyweight';
  const {w}=sessionStartWeight(ex,dayEditDeload());
  // Same precedence as buildSets(), or the day-edit screen shows a rep target
  // the workout is not going to use.
  const r=ex.plannedR||getSavedReps(ex.name)||CFG.prefReps;
  const sets=ex.plannedSets||CFG.prefSets;
  return{w,r,sets,isBW};
}
function dayEditDeload(){return !ST.editProg&&(ST.editMid?ST.deload:deloadOn());}
function toggleDEExpand(i,fromBtn){
  DE_EXPANDED=DE_EXPANDED===i?null:i;
  renderDayEdit();
  if(fromBtn){const b=gid('de-title-'+i);if(b)b.focus({preventScroll:true});}
}
function moveEditRow(list,i,dir){
  if(!Array.isArray(list)||i<0||i>=list.length||(dir!==-1&&dir!==1))return{list:Array.isArray(list)?list.slice():[],index:i};
  const groups=[];
  for(let k=0;k<list.length;){
    const start=k;
    while(k<list.length-1&&list[k].linkNext)k++;
    groups.push(list.slice(start,k+1));
    k++;
  }
  let gIdx=0,pos=0,off=0;
  for(let g=0;g<groups.length;g++){
    if(i<off+groups[g].length){gIdx=g;pos=i-off;break;}
    off+=groups[g].length;
  }
  const grp=groups[gIdx];
  let targetG=gIdx,targetP=pos;
  if(pos+dir>=0&&pos+dir<grp.length){
    const item=grp.splice(pos,1)[0];
    targetP=pos+dir;
    grp.splice(targetP,0,item);
  }else{
    const ng=gIdx+dir;
    if(ng<0||ng>=groups.length)return{list:list.slice(),index:i};
    const moved=groups.splice(gIdx,1)[0];
    targetG=ng;
    groups.splice(targetG,0,moved);
  }
  const next=[];
  let index=i;
  for(let g=0;g<groups.length;g++){
    const items=groups[g];
    for(let p=0;p<items.length;p++){
      if(g===targetG&&p===targetP)index=next.length;
      next.push({...items[p],linkNext:p<items.length-1});
    }
  }
  return{list:next,index};
}
function moveDEEx(i,dir){
  const canUp=moveEditRow(ST.editList,i,-1).index!==i,canDn=moveEditRow(ST.editList,i,1).index!==i;
  if((dir<0&&!canUp)||(dir>0&&!canDn))return;
  const res=moveEditRow(ST.editList,i,dir);
  ST.editList=res.list;
  const j=res.index;
  DE_EXPANDED=ST.editMid?null:j;DE_UNDO=null;renderDayEdit();
  const wrap=gid('de-list')&&gid('de-list').querySelector('[data-de-row="'+j+'"]');
  const pref=dir<0?'[data-mv="up"]':'[data-mv="dn"]',alt=dir<0?'[data-mv="dn"]':'[data-mv="up"]';
  const target=(wrap&&wrap.querySelector(pref+':not(:disabled)'))||(wrap&&wrap.querySelector(alt+':not(:disabled)'))||gid('de-title-'+j);
  if(target)target.focus({preventScroll:true});
  const live=gid('de-live');
  if(live)live.textContent=t('de_moved_pos').replace('{name}',exDisplayName(ST.editList[j].name)).replace('{p}',j+1).replace('{n}',ST.editList.length);
}
function editGroupInfo(i){
  const list=ST.editList;
  const linkedWithPrev=i>0&&!!list[i-1].linkNext;
  const linksNext=!!list[i].linkNext;
  if(!linkedWithPrev&&!linksNext)return null;
  let start=i;while(start>0&&list[start-1].linkNext)start--;
  let end=i;while(end<list.length-1&&list[end].linkNext)end++;
  return{pos:i-start+1,size:end-start+1,isFirst:i===start,isLast:i===end};
}
function groupLetter(i){
  // 1-based ordinal of the group this index belongs to (counts group-starts up to i)
  const list=ST.editList;let n=0;
  for(let k=0;k<=i;k++){const isStart=(!!list[k].linkNext)&&(k===0||!list[k-1].linkNext);if(isStart)n++;}
  return n;
}
function toggleLinkNext(i){
  DE_UNDO=null;
  ST.editList[i]={...ST.editList[i],linkNext:!ST.editList[i].linkNext};
  renderDayEdit();
}
function renderDayEdit(){
  if(!gid('de-deload-note'))gid('de-list').insertAdjacentHTML('beforebegin','<div id="de-deload-note" style="font-size:13px;color:var(--txt2);margin-bottom:12px" hidden></div>');
  const note=gid('de-deload-note');note.hidden=!(dayEditDeload()&&ST.editList.some(ex=>!isMobility(ex)));note.textContent=t('de_deload_note');
  renderDeUndo();
  gid('de-list').innerHTML=ST.editList.map((ex,i)=>{
    const p=plannedFor(ex);const expanded=DE_EXPANDED===i;
    const grp=editGroupInfo(i);
    const grpLabel=grp&&grp.isFirst?'<div style="font-size:11px;font-weight:600;color:var(--accent);margin:6px 0 -2px 4px">'+esc(t(grp.size>2?'de_circuit_hdr':'de_superset_hdr').replace('{n}',grp.size))+'</div>':'';
    const linksNext=!!ex.linkNext;
    const linkBtn=i<ST.editList.length-1?'<button class="bg" style="'+(linksNext?'background:var(--accent);color:var(--accent-ink)':'')+'" onclick="toggleLinkNext('+i+')" aria-label="'+esc(t('aria_link_next'))+'" title="'+esc(t('aria_link_next_t'))+'"><i class="ti ti-link" aria-hidden="true"></i></button>':'';
    const mob=isMobility(ex),dName=exDisplayName(ex.name);
    const bwMode=p.w>0?'add':p.w<0?'asst':'bw';const bwLabel=bwMode==='add'?'+':bwMode==='asst'?'−':t('bw_short');
    const wAria=esc(t('aria_de_weight').replace('{name}',dName).replace('{u}',CFG.unit));
    const weightField=mob?'':p.isBW?
      '<div class="de-detail-field"><label>'+t('de_weight')+'</label><div style="display:flex;gap:4px"><button type="button" class="bw-mode" aria-label="'+esc(t('aria_bw_mode'))+'" onclick="cycleDEBWMode('+i+')">'+bwLabel+'</button>'+(bwMode!=='bw'?'<input type="number" inputmode="decimal" min="0" step="0.5" aria-label="'+wAria+'" value="'+Math.abs(p.w)+'" onfocus="this.select()" onchange="updDEBWMag('+i+',this.value)">':'')+'</div></div>'
      :'<div class="de-detail-field"><label>'+t('de_weight')+' ('+CFG.unit+')</label><input type="number" inputmode="decimal" min="0" step="0.5" aria-label="'+wAria+'" value="'+p.w+'" onfocus="this.select()" onchange="updPlannedEx('+i+',\'w\',this.value)"></div>';
    const canUp=moveEditRow(ST.editList,i,-1).index!==i,canDn=moveEditRow(ST.editList,i,1).index!==i;
    const moveRow='<div class="de-move-row'+(ST.editMid?' de-move-mid':'')+'">'+
        '<button type="button" class="bs de-mv-up" data-mv="up" onclick="moveDEEx('+i+',-1)" aria-label="'+esc(t('aria_move_ex_up').replace('{name}',dName))+'"'+(!canUp?' disabled':'')+'><i class="ti ti-chevron-up" aria-hidden="true"></i> '+esc(t('aria_move_up'))+'</button>'+
        '<button type="button" class="bs de-mv-dn" data-mv="dn" onclick="moveDEEx('+i+',1)" aria-label="'+esc(t('aria_move_ex_down').replace('{name}',dName))+'"'+(!canDn?' disabled':'')+'><i class="ti ti-chevron-down" aria-hidden="true"></i> '+esc(t('aria_move_down'))+'</button>'+
      '</div>';
    const detail=!ST.editMid&&expanded?
      '<div class="de-detail">'+
        '<div class="de-detail-field"><label>'+t('sum_sets')+'</label><input type="number" inputmode="numeric" min="1" max="8" aria-label="'+esc(t('aria_de_sets').replace('{name}',dName))+'" value="'+p.sets+'" onfocus="this.select()" onchange="updPlannedEx('+i+',\'sets\',this.value)"></div>'+
        (ex.holdSecs?'':isPyramidEx(ex)?'<div class="de-detail-field"><label>'+t('de_reps_pyr')+'</label><div id="de-pyr-'+i+'" style="padding:8px 0;font-size:13px;color:var(--txt2)">'+pyramidReps(p.sets).join(' → ')+'</div></div>':'<div class="de-detail-field"><label>'+t('de_reps')+'</label><input type="number" inputmode="numeric" min="1" aria-label="'+esc(t('aria_de_reps').replace('{name}',dName))+'" value="'+p.r+'" onfocus="this.select()" onchange="updPlannedEx('+i+',\'r\',this.value)"></div>')+
        weightField+
        moveRow+
      '</div>':(ST.editMid?moveRow:'');
    const grpTag=grp?'<span class="bdg" style="background:var(--accent);color:var(--accent-ink);margin-right:6px">'+String.fromCharCode(64+groupLetter(i))+(grp.pos)+'</span>':'';
    return grpLabel+'<div class="de-row-wrap'+(grp?' de-grp'+(grp.isFirst?' de-grp-first':'')+(grp.isLast?' de-grp-last':''):'')+'" data-de-row="'+i+'">'+
      '<div class="de-row-actions"><span class="de-act-swap"><i class="ti ti-replace" aria-hidden="true"></i> '+t('de_swap')+'</span><span class="de-act-del"><i class="ti ti-trash" aria-hidden="true"></i> '+t('de_delete')+'</span></div>'+
      '<div class="de-row" onpointerdown="rowSwipeStart(event,'+i+')">'+
        (ST.editMid?'':'<i class="ti ti-grip-vertical de-handle" aria-hidden="true" onpointerdown="rowDragStart(event,'+i+')"></i>')+
        '<button type="button" id="de-title-'+i+'" class="de-title-btn"'+(ST.editMid?'':' aria-expanded="'+(expanded?'true':'false')+'"')+' aria-label="'+esc(t('aria_open_ex').replace('{name}',dName))+'" onclick="if(ST.editMid)openExNowSheet('+i+');else toggleDEExpand('+i+',true);"><span style="font-size:15px;font-weight:600;color:var(--txt)">'+grpTag+esc(dName)+'</span><span id="de-sub-'+i+'" style="font-size:11px;color:var(--txt2)">'+t('de_sub').replace('{mg}',esc(humanizeMG(ex.mg))).replace('{n}',p.sets)+'</span></button>'+
        linkBtn+
        '<button class="bg" onclick="openSwap('+i+')" aria-label="'+esc(t('aria_swap_ex'))+'"><i class="ti ti-replace" aria-hidden="true"></i></button>'+
        '<button class="bg" onclick="deleteExFromEdit('+i+')" aria-label="'+esc(t('aria_delete_ex'))+'"'+(ST.editList.length===1?' disabled style="opacity:.3"':'')+'><i class="ti ti-trash" aria-hidden="true"></i></button>'+
      '</div>'+detail+
    '</div>';
  }).join('');
  saveInProgress();
}
// These fields commit on change — i.e. on blur, which is the very tap that
// moves the user into the NEXT field. Re-rendering the whole list here tore
// that input out of the DOM mid-tap, so the second value typed in a row was
// silently dropped (and the keyboard lost its field). Patch only the derived
// text and leave the inputs standing.
function refreshDERow(i){
  const ex=ST.editList[i];const p=plannedFor(ex);
  const sub=gid('de-sub-'+i);if(sub)sub.textContent=t('de_sub').replace('{mg}',humanizeMG(ex.mg)).replace('{n}',p.sets);
  const pyr=gid('de-pyr-'+i);if(pyr)pyr.textContent=pyramidReps(p.sets).join(' → ');
}
function updPlannedEx(i,field,value){
  const cur={...ST.editList[i]},prev=plannedFor(cur);
  let clamped=null;
  if(field==='w'){
    const raw=parseFloat(value);
    if(value===''||!isFinite(raw)){clamped=prev.w;}
    else if(raw>maxWeight()){alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));clamped=prev.w;}
    else{const w=Math.max(0,raw);clamped=w;if(w!==prev.w){cur.plannedW=w;cur.plannedWAt=Date.now();}}
  }
  if(field==='r'){
    const raw=parseInt(value,10);
    if(value===''||!isFinite(raw))clamped=prev.r;
    else{clamped=Math.max(1,raw);cur.plannedR=clamped;}
  }
  if(field==='sets'){
    const raw=parseInt(value,10);
    if(value===''||!isFinite(raw))clamped=prev.sets;
    else{clamped=Math.max(1,Math.min(8,raw));cur.plannedSets=clamped;}
  }
  ST.editList[i]=cur;
  if(DE_UNDO&&(i===DE_UNDO.idx-1||i===DE_UNDO.idx)){DE_UNDO=null;renderDeUndo();}
  const inp=gid('de-list')&&gid('de-list').querySelector('input[onchange*="updPlannedEx('+i+',\''+field+'\'"]');
  if(inp&&clamped!==null)inp.value=clamped;
  refreshDERow(i);saveInProgress();
}
function cycleDEBWMode(i){
  const ex=ST.editList[i];const curW=plannedFor(ex).w;
  const cur=curW>0?'add':curW<0?'asst':'bw';const mag=Math.abs(curW)||2.5;
  const next=cur==='bw'?'add':cur==='add'?'asst':'bw';
  ST.editList[i]={...ex,plannedW:next==='add'?mag:next==='asst'?-mag:0,plannedWAt:Date.now()};
  if(DE_UNDO&&(i===DE_UNDO.idx-1||i===DE_UNDO.idx))DE_UNDO=null;
  renderDayEdit();
}
function updDEBWMag(i,v){
  const ex=ST.editList[i];const curW=plannedFor(ex).w;
  const raw=parseFloat(v);
  if(v===''||!isFinite(raw)){const inp=gid('de-list')&&gid('de-list').querySelector('input[onchange*="updDEBWMag('+i+',"]');if(inp)inp.value=Math.abs(curW);return;}
  if(Math.abs(raw)>maxWeight()){alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));const inp=gid('de-list')&&gid('de-list').querySelector('input[onchange*="updDEBWMag('+i+',"]');if(inp)inp.value=Math.abs(curW);return;}
  const mag=Math.abs(raw);const sign=curW<0?-1:1;
  if(sign*mag!==curW){ST.editList[i]={...ex,plannedW:sign*mag,plannedWAt:Date.now()};if(DE_UNDO&&(i===DE_UNDO.idx-1||i===DE_UNDO.idx)){DE_UNDO=null;renderDeUndo();}}
  // Same blur race as updPlannedEx — only a drop to 0 changes the row's shape
  // (mode flips to BW and the input goes away), so only that redraws.
  if(mag===0)renderDayEdit();else saveInProgress();
}
function deleteExFromEdit(i){
  if(ST.editList.length<=1){alert(t('de_need_one'));return;}
  const prev=i>0?ST.editList[i-1]:null;
  const next=i<ST.editList.length-1?ST.editList[i+1]:null;
  DE_UNDO={idx:i,ex:{...ST.editList[i]},prevLinkNext:prev?!!prev.linkNext:undefined,nextLinkNext:next?!!next.linkNext:undefined,keepBoundaryLink:ST.editKeepBoundaryLink};
  if(i===0&&ST.editMid){
    if(ST.editKeepBoundaryLink&&!ST.editList[i].linkNext)ST.editKeepBoundaryLink=false;
  }else if(i>0){
    if(prev&&prev.linkNext&&!ST.editList[i].linkNext)ST.editList[i-1]={...prev,linkNext:false};
  }
  ST.editList.splice(i,1);DE_EXPANDED=null;renderDayEdit();
}
function resetDayEdit(){
  DE_UNDO=null;
  if(ST.editMid){
    const def=getDayExercises(ST.editDay,CFG.sex);
    const lockedCount=ST.editIncludeCurrent?ST.exi:ST.exi+1;
    const doneNames=new Set(ST.sd.slice(0,lockedCount).map(item=>item.ex.name));
    ST.editKeepBoundaryLink=false;
    // An exercise with logged sets keeps its own entry, so its sets are neither lost nor asked again.
    const logged=ST.sd.slice(lockedCount).filter(it=>it.sets.some(s=>s.done));
    ST.editList=def.filter(ex=>!doneNames.has(ex.name)).map(ex=>{const i=logged.findIndex(it=>it.ex.name===ex.name);return i<0?ex:{...logged.splice(i,1)[0].ex,linkNext:!!ex.linkNext};});
  }else{
    ST.editList=getDayExercises(ST.editDay,CFG.sex).slice();
  }
  DE_EXPANDED=null;renderDayEdit();
}
function saveDayLinks(dayId,exObjs){
  const links=exObjs.map((ex,i)=>i<exObjs.length-1&&!!ex.linkNext);
  if(links.some(Boolean))CFG.dayLinks[dayId]=links;else delete CFG.dayLinks[dayId];
}
// Reps/sets stay in the plan; weight lasts until the next logged work set.
// Save the raw weight and edit time even when its read-time override expired.
function saveDayPlan(dayId,exObjs){
  const plan={};
  exObjs.forEach(ex=>{
    if(ex.plannedW===undefined&&ex.plannedR===undefined&&ex.plannedSets===undefined)return;
    // The async launch upgrade may have stamped the plan after this editor opened.
    const old=(CFG.dayPlan[dayId]||{})[ex.name];
    if(ex.plannedWAt===undefined&&old&&old.w===ex.plannedW)ex.plannedWAt=old.wAt;
    plan[ex.name]={w:ex.plannedW,wAt:ex.plannedWAt,r:ex.plannedR,sets:ex.plannedSets};
  });
  if(Object.keys(plan).length)CFG.dayPlan[dayId]=plan;else delete CFG.dayPlan[dayId];
}
function commitDayEdit(){
  if(ST.editProg){
    const id=ST.editDay,names=ST.editList.map(e=>e.name);
    if(names.length)CFG.customDays[id]=names;else delete CFG.customDays[id];
    saveDayLinks(id,ST.editList);saveDayPlan(id,ST.editList);saveCFG();
    ST.editProg=false;ST.editDay=null;ST.editList=[];DE_EXPANDED=null;DE_UNDO=null;
    gid('de-reset-btn').style.display='';
    renderProgramBuilder();ss('prog');return;
  }
  if(ST.editMid){
    if(midEditOrderChanged())finishRunningHold();
    rebuildMidWorkout();
    // Session-only — see closeDayEdit(); renderEx() persists the session via saveInProgress().
    clearEditState();ss('wo');renderEx();try{if(typeof watchWake==='function')watchWake();}catch(e){}return;
  }
  const def=getDayExercises(ST.editDay,CFG.sex).map(e=>e.name);
  const cur=ST.editList.map(e=>e.name);
  const changed=def.length!==cur.length||def.some((n,i)=>n!==cur[i]);
  if(changed)CFG.customDays[ST.editDay]=cur;else delete CFG.customDays[ST.editDay];
  saveDayLinks(ST.editDay,ST.editList);saveDayPlan(ST.editDay,ST.editList);
  const day=ST.editDay,list=ST.editList;
  const doStart=()=>{saveCFG();clearEditState();startDay(day,list);};
  if(ST.day){openReplaceWorkoutSheet(doStart);return;}
  doStart();
}
function rowDragStart(e,i){
  e.preventDefault();e.stopPropagation();
  const list=gid('de-list');const wrap=e.target.closest('.de-row-wrap');
  const rect=wrap.getBoundingClientRect();
  const ghost=wrap.cloneNode(true);
  ghost.style.position='fixed';ghost.style.left=rect.left+'px';ghost.style.top=rect.top+'px';ghost.style.width=rect.width+'px';ghost.style.zIndex='1000';ghost.style.opacity='.95';ghost.style.pointerEvents='none';ghost.style.boxShadow='0 4px 14px rgba(0,0,0,.2)';
  document.body.appendChild(ghost);wrap.style.opacity='.25';
  let curIdx=i;const offsetY=e.clientY-rect.top;DE_EXPANDED=null;
  const move=ev=>{
    ghost.style.top=(ev.clientY-offsetY)+'px';
    const rows=[...list.children];
    for(let j=0;j<rows.length;j++){
      if(j===curIdx)continue;
      const r=rows[j].getBoundingClientRect();const mid=r.top+r.height/2;
      if((j<curIdx&&ev.clientY<mid)||(j>curIdx&&ev.clientY>mid)){
        const tmp=ST.editList[curIdx];ST.editList.splice(curIdx,1);ST.editList.splice(j,0,tmp);
        curIdx=j;DE_UNDO=null;renderDayEdit();
        const newWrap=gid('de-list').children[curIdx];if(newWrap)newWrap.style.opacity='.25';
        break;
      }
    }
  };
  const up=()=>{
    document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);
    ghost.remove();renderDayEdit();
  };
  document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);
}
function rowSwipeStart(e,i){
  if(e.target.closest('.de-handle')||e.target.closest('button'))return;
  const wrap=e.currentTarget.closest('.de-row-wrap');const row=e.currentTarget;
  const startX=e.clientX,startY=e.clientY;let dx=0,moved=false;
  const move=ev=>{
    const ndx=ev.clientX-startX,ndy=ev.clientY-startY;
    if(!moved&&Math.abs(ndx)<8&&Math.abs(ndy)<8)return;
    if(Math.abs(ndy)>Math.abs(ndx)*1.5)return;
    moved=true;dx=Math.max(-120,Math.min(120,ndx));
    row.style.transform='translateX('+dx+'px)';
    wrap.querySelector('.de-act-swap').style.opacity=dx>20?Math.min(1,dx/80):0;
    wrap.querySelector('.de-act-del').style.opacity=dx<-20?Math.min(1,-dx/80):0;
  };
  const up=()=>{
    document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);
    if(!moved){if(ST.editMid)openExNowSheet(i);else toggleDEExpand(i);return;}
    row.style.transition='transform .2s';row.style.transform='translateX(0)';
    if(dx>80)openSwap(i);else if(dx<-80)deleteExFromEdit(i);
    setTimeout(()=>{row.style.transition='';},220);
  };
  document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);
}
// The built-in being swapped opens its own group and ranks the list; a custom or unknown one gets the plain picker.
function swapTarget(){
  const ex=ST.swapIdx===null?null:EXPOOL[ST.editList[ST.swapIdx]?.name];
  return ex&&!ex.custom&&EXPOOL_BY_MG[ex.mg]?ex:null;
}
// Mobility swaps with mobility only; the row counts, so custom exercises follow the rule too.
function swapMobility(){const row=ST.swapIdx===null?null:ST.editList[ST.swapIdx];return row?isMobility(row):null;}
function openSwap(i){
  ST.swapIdx=i;const tgt=swapTarget();ST.swapPart=(tgt&&EXPOOL_BY_MG[tgt.mg])?tgt.mg:null;ST.swapSearch='';
  gid('sw-tit').textContent=t('de_swap_title').replace('{name}',exDisplayName(ST.editList[i].name));
  ss('swap');renderSwapParts();
  saveInProgress();
}
function openAddEx(){
  ST.swapIdx=null;ST.swapPart=null;ST.swapSearch='';
  gid('sw-tit').textContent=t('btn_add_exercise');
  ss('swap');renderSwapParts();
  saveInProgress();
}
function closeSwap(){ss('dayedit');saveInProgress();}
function swapExBtn(ex,logged=false){
  return '<button class="day-btn" onclick="pickSwapEx('+jsArg(ex.name)+')"><span>'+esc(exDisplayName(ex.name))+(logged?'<small style="display:block;font-size:11px;color:var(--txt2)">'+esc(t('de_done_before'))+'</small>':'')+'</span><span style="font-size:11px;color:var(--txt3);flex-shrink:0;margin-left:8px">'+esc(equipLabel(equipRank(ex)))+'</span></button>';
}
function renderSwapMatches(target,list){
  const words=name=>Array.from(name.toLowerCase().matchAll(/\b(press|fly|row|curl|raise|extension|pushdown|pulldown|pull-up|push-up|squat|lunge|deadlift|crunch|thrust|shrug|dip)(?:es|s)?\b/g),m=>m[1]);
  const movement=words(target.name),same=ex=>words(ex.name).some(word=>movement.includes(word));
  const logged=new Set();
  ST.history.forEach(h=>(h.exercises||[]).forEach(ex=>{if((ex.sets||[]).some(s=>s.done))logged.add(ex.name);}));
  const alternatives=list.filter(ex=>ex.name!==target.name);
  const ranked=alternatives.filter(ex=>!ex.custom)
    .sort((a,b)=>same(b)-same(a)||logged.has(b.name)-logged.has(a.name)||equipSort(a,b));
  let i=0;
  return alternatives.map(ex=>{
    if(ex.custom)return swapExBtn(ex);
    const match=ranked[i++];
    return swapExBtn(match,logged.has(match.name));
  }).join('');
}
const _SW_SEARCH_IDX={};
function normExSearch(s){return String(s||'').normalize('NFKC').toLowerCase().replace(/[-‐‑‒–—―−]/g,' ');}
function exSearchKey(ex,lang){
  const canCache=typeof exTextReady==='function'?exTextReady(lang):true;
  if(canCache){const map=_SW_SEARCH_IDX[lang]||(_SW_SEARCH_IDX[lang]=new Map());const cached=map.get(ex.name);if(cached!==undefined)return cached;}
  const parts=[ex.name];
  const disp=typeof exDisplayName==='function'?exDisplayName(ex.name):ex.name;
  if(disp&&disp!==ex.name)parts.push(disp);
  const old=typeof EX_OLD_NAME==='object'&&EX_OLD_NAME[ex.name];
  if(old)parts.push(old);
  const norm=parts.map(normExSearch).join(' ');
  const k=norm+' '+norm.replace(/\s+/g,'');
  if(canCache&&!ex.custom)_SW_SEARCH_IDX[lang].set(ex.name,k);
  return k;
}
function renderSwapParts(){
  const sEl=gid('sw-search');if(sEl&&sEl.value!==(ST.swapSearch||''))sEl.value=ST.swapSearch||'';
  const q=(ST.swapSearch||'').trim();
  const addCexBtn='<button class="bg" style="width:100%;justify-content:center;border:1px dashed var(--bdr);border-radius:var(--radius);padding:11px" onclick="openCustomEx()"><i class="ti ti-plus" aria-hidden="true"></i> '+esc(t('de_add_custom'))+'</button>';
  if(q){
    const tokens=normExSearch(q).split(/\s+/).filter(Boolean),lang=CFG.lang||'en',mob=swapMobility();
    const matches=Object.values(EXPOOL).filter(ex=>{
      if(mob!==null&&mob!==isMobility(ex))return false;
      const hay=exSearchKey(ex,lang);return tokens.every(tok=>hay.includes(tok));
    }).sort(equipSort);
    gid('sw-parts').innerHTML=(matches.length?matches.map(ex=>swapExBtn(ex)).join(''):'<div style="font-size:13px;color:var(--txt2);text-align:center;padding:16px 0">'+t('de_no_match')+'</div>')+addCexBtn;
    return;
  }
  const target=swapTarget(),mob=swapMobility();
  let groups=Object.keys(EXPOOL_BY_MG).sort((a,b)=>(a==='mobility')-(b==='mobility')||a.localeCompare(b));
  if(mob!==null)groups=groups.filter(mg=>(mg==='mobility')===mob);
  if(target){const ti=groups.indexOf(target.mg);if(ti>=0)groups.unshift(...groups.splice(ti,1));}
  gid('sw-parts').innerHTML='<div style="font-size:13px;color:var(--txt2);margin-bottom:8px">'+t('de_choose_part')+'</div>'+
    groups.map(mg=>{
      const open=ST.swapPart===mg;
      const exList=open?'<div style="margin:8px 0 16px">'+
        (mg===target?.mg?renderSwapMatches(target,EXPOOL_BY_MG[mg]):EXPOOL_BY_MG[mg].slice().sort(equipSort).map(ex=>swapExBtn(ex)).join(''))+
      '</div>':'';
      return '<button class="opt-btn'+(open?' on':'')+'" style="margin-bottom:8px" onclick="pickSwapPart('+jsArg(mg)+')">'+esc(humanizeMG(mg))+'</button>'+exList;
    }).join('')+addCexBtn;
}
function pickSwapPart(mg){
  ST.swapPart=ST.swapPart===mg&&swapTarget()?.mg===mg?null:mg;
  renderSwapParts();
  saveInProgress();
}
function pickSwapEx(name){
  if(ST.swapIdx===null)ST.editList.push(poolEx(name));
  else{const prev=ST.editList[ST.swapIdx];ST.editList[ST.swapIdx]=prev&&prev.linkNext?{...poolEx(name),linkNext:true}:poolEx(name);}
  DE_EXPANDED=null;DE_UNDO=null;
  ss('dayedit');renderDayEdit();
}

// ═══ CUSTOM EXERCISES ═══
const EQUIP_OPTS=[['barbell','Barbell'],['dumbbell','Dumbbell'],['kettlebell','Kettlebell'],['machine','Machine'],['cable','Cable'],['bodyweight','Bodyweight'],['other','Other']];
function openCustomEx(){
  ST.cexEquip='barbell';ST.cexHold=false;
  gid('cex-name').value='';gid('cex-basew').value='';gid('cex-unit').textContent=CFG.unit;
  const mgSel=gid('cex-mg');mgSel.innerHTML=MG_LIST.map(mg=>'<option value="'+esc(mg)+'">'+esc(humanizeMG(mg))+'</option>').join('');
  renderCexEquip();
  gid('cex-tog-hold').classList.remove('on');
  renderCustomExList();
  ss('customex');
}
function closeCustomEx(){ss('swap');renderSwapParts();}
function renderCexEquip(){
  gid('cex-equip').innerHTML=EQUIP_OPTS.map(([k])=>'<button type="button" class="opt-btn'+(ST.cexEquip===k?' on':'')+'" onclick="setCexEquip(\''+k+'\')">'+esc(t('equip_'+k))+'</button>').join('');
  gid('cex-weight-wrap').style.display=ST.cexEquip==='bodyweight'?'none':'block';
}
function setCexEquip(k){ST.cexEquip=k;renderCexEquip();}
function saveCustomEx(){
  const name=gid('cex-name').value.trim();
  if(!name){alert(t('cx_enter_name'));return;}
  if(EXPOOL[name]){alert(t('cx_exists').replace('{name}',exDisplayName(name)));return;}
  const mg=gid('cex-mg').value;
  const mob=mg==='mobility';
  const isBW=mob||ST.cexEquip==='bodyweight';
  const baseW=isBW?0:(parseFloat(gid('cex-basew').value)||0);
  const ex={name,mg,yt:name.toLowerCase().replace(/[^a-z0-9]+/g,'+')+'+form',wu:false,baseW,custom:true,equip:mob?'bodyweight':ST.cexEquip};
  if(mob){ex.note='bodyweight';ex.noPR=true;}
  else if(isBW)ex.note='bodyweight';else if(ST.cexEquip==='dumbbell')ex.note='each hand';
  if(!mob&&ST.cexEquip==='machine')ex.machine=true;
  if(ST.cexHold)ex.holdSecs=true;
  CFG.deletedCustom=(CFG.deletedCustom||[]).filter(e=>e.name!==name);
  CFG.customExercises.push(ex);
  mergeCustomExercises();
  recomputePRs();recomputeBadges();saveCFG();saveData();
  gid('cex-name').value='';gid('cex-basew').value='';
  renderCustomExList();
}
function deleteCustomExercise(name){
  if(!confirm(t('cx_delete_confirm').replace('{name}',name)))return;
  const ex=CFG.customExercises.find(e=>e.name===name);
  if(ex)CFG.deletedCustom=(CFG.deletedCustom||[]).filter(e=>e.name!==name).concat({...ex});
  CFG.customExercises=CFG.customExercises.filter(e=>e.name!==name);
  mergeCustomExercises();
  saveCFG();
  renderCustomExList();
}
function renderCustomExList(){
  const el=gid('cex-list');if(!el)return;
  const list=CFG.customExercises||[];
  if(!list.length){el.innerHTML='<div style="font-size:13px;color:var(--txt2);text-align:center;padding:10px 0">'+t('cx_none')+'</div>';return;}
  el.innerHTML=list.map(ex=>'<div class="card" style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;margin-bottom:8px"><div><div style="font-size:13px;font-weight:600;color:var(--txt)">'+esc(ex.name)+'</div><div style="font-size:11px;color:var(--txt2);margin-top:2px">'+humanizeMG(ex.mg)+' · '+esc(equipLabel(equipRank(ex)))+(ex.holdSecs?t('cx_timed_hold'):'')+'</div></div><button class="bg" onclick="deleteCustomExercise('+jsArg(ex.name)+')" aria-label="'+esc(t('aria_delete_cex'))+'"><i class="ti ti-trash" aria-hidden="true"></i></button></div>').join('');
}
