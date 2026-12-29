// GainPath: suggestion chips, session history, calendar, streaks, badges and Home
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
function dismissSync(w){CFG.syncDismiss=CFG.syncDismiss||{};CFG.syncDismiss[ST.sd[ST.exi].ex.name]=w;saveCFG();dismissSuggest();}
// FEEL_META = the session-level "how did it feel overall" rating (unchanged).
// RIR_META  = the per-exercise last-set "reps left in the tank" rating. Same
// stored keys (easy/good/hard/max) and colors, different labels — kept as two
// maps so relabeling the per-exercise rating never touches the session one.
// Labels are getters over t(), so they follow the language without the stored keys changing.
const FEEL_META={easy:{get l(){return t('feel_too_easy');},c:'#6ED4A0',e:'<i class="feel-dot sm" style="background:#3C8464" aria-hidden="true"></i>'},good:{get l(){return t('feel_just_right');},c:'#8CB4F0',e:'<i class="feel-dot sm" style="background:#4A6FA5" aria-hidden="true"></i>'},hard:{get l(){return t('feel_hard');},c:'#E8C15A',e:'<i class="feel-dot sm" style="background:#A5822B" aria-hidden="true"></i>'},max:{get l(){return t('feel_too_much');},c:'#FFD0C2',e:'<i class="feel-dot sm" style="background:#C05A3E" aria-hidden="true"></i>'}};
const RIR_META={easy:{get l(){return t('rir_5plus');},c:'#6ED4A0',e:'<i class="feel-dot sm" style="background:#3C8464" aria-hidden="true"></i>'},good:{get l(){return t('rir_3_4');},c:'#8CB4F0',e:'<i class="feel-dot sm" style="background:#4A6FA5" aria-hidden="true"></i>'},hard:{get l(){return t('rir_1_2');},c:'#E8C15A',e:'<i class="feel-dot sm" style="background:#A5822B" aria-hidden="true"></i>'},max:{get l(){return t('rir_0');},c:'#FFD0C2',e:'<i class="feel-dot sm" style="background:#C05A3E" aria-hidden="true"></i>'}};
function feelChip(feel){const m=RIR_META[feel];return m?'<span class="bdg" style="background:var(--bg2);color:'+m.c+'">'+m.e+' '+m.l+'</span>':'';}
function stepTarget(ex,dispW,delta){
  // Dumbbells are a fixed rack, not a continuously-loadable bar/plate stack —
  // a flat +/- step can land between two owned weights, and pressing the
  // opposite arrow then jumps by the same flat step from that in-between
  // value instead of back to the dumbbell you started from. Step to the
  // actual next/previous owned weight instead, so up-then-down always
  // round-trips.
  const owned=isHandWeight(ex)?handOwned(ex):null;
  if(owned&&owned.length){
    const next=delta>0?owned.find(d=>d>dispW+1e-6):owned.slice().reverse().find(d=>d<dispW-1e-6);
    return next!==undefined?next:(delta>0?owned[owned.length-1]:owned[0]);
  }
  return Math.max(0,Math.round((dispW+delta)*2)/2);
}
function stepWeight(i,delta){
  const item=ST.sd[ST.exi];const ex=item.ex;const sets=item.sets;
  const mwBase=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:0;
  const dispW=ex.machine&&mwBase>0?+(sets[i].w-mwBase).toFixed(1):sets[i].w;
  updSet(i,stepTarget(ex,dispW,delta));
}
function historyPRs(){
  const prs={};
  chronologicalHistory().forEach(({h})=>{(h.exercises||[]).forEach(ex=>{(ex.sets||[]).forEach(s=>{if(prBeats(ex.name,s,prs[ex.name]))prs[ex.name]={w:s.w,r:s.r,date:h.date};});});});
  return prs;
}
function recomputePRs(){ST.prs=historyPRs();}
function clampHistoryCounters(){['exportedAtHistoryLen','backupNudgeDismissedAtLen','deloadDismissedAtLen'].forEach(k=>{if(CFG[k]>ST.history.length)CFG[k]=ST.history.length;});}
function applySuggest(w){
  const item=ST.sd[ST.exi];const ex=item.ex;const sets=item.sets;
  if(item.deload)return;
  const warm=buildSets(ex,w).filter(s=>s.t==='w');let wi=0;
  sets.forEach(s=>{if(s.t==='w'){const next=warm[wi++];if(next&&!s.done&&!s.m){s.w=next.w;s.r=next.r;}}});
  if(isPyramidEx(ex)){
    const workIdxs=sets.map((s,j)=>j).filter(j=>sets[j].t==='x');
    workIdxs.forEach((j,pos)=>{if(!sets[j].done){sets[j].w=pyramidWeight(ex,w,pos);sets[j].m=true;}});
  }else{
    sets.forEach(s=>{if(s.t!=='w'&&!s.done){s.w=w;s.m=true;}});
  }
  item.sugDone=true;renderEx();
}
function undoPrefill(){
  const item=ST.sd[ST.exi];if(item.deload||!item.prefill||enteredWorkoutItem(item))return;
  const w=item.prefill.from;delete item.prefill;applySuggest(w);
}
function dismissSuggest(){ST.sd[ST.exi].sugDone=true;renderEx();}
function renderExHistory(name){
  const el=gid('ch-hist');if(!el)return;
  const meta=exerciseMeta(name);const isBW=!!(meta&&meta.note==='bodyweight');const isHold=!!(meta&&meta.holdSecs);const mob=isMobility(meta);
  const hist=exHistory(name);
  if(!hist.length){el.innerHTML='<div style="text-align:center;padding:1.4rem 1rem;font-size:13px;color:var(--txt2)">'+t('hs_none')+'</div>';return;}
  const CAP=window.innerHeight<700?3:4,ordered=hist.slice().reverse(),shown=ST.histAll?ordered:ordered.slice(0,CAP);
  el.innerHTML=shown.map(s=>{
    const setStr=s.sets.map(st=>isHold?t('wk_held').replace('{t}',fmt(st.r)):mob?t('wk_reps').replace('{n}',st.r):isBW?bwWeightLabel(st.w)+(st.r?' × '+st.r:''):st.w+CFG.unit+'×'+st.r).join(' · ');
    const vol=isBW||isHold||mob?0:s.sets.reduce((a,st)=>a+(st.w>0?st.w*st.r:0),0);
    const best=isBW||isHold||mob?0:Math.max(0,...s.sets.map(st=>e1rm(st.w,st.r)));
    return '<div class="card" role="button" tabindex="0" onclick="openSession('+s.idx+')" style="cursor:pointer;padding:10px 12px;margin-bottom:6px">'+
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><div style="font-size:13px;font-weight:600;color:var(--txt)">'+esc(showDate(s.dk,s.date))+'</div>'+(s.exFeel?feelChip(s.exFeel):'')+'</div>'+
      '<div style="font-size:13px;color:var(--txt2);margin-top:4px">'+setStr+'</div>'+
      (vol>0?'<div style="font-size:11px;color:var(--txt3);margin-top:4px">'+t(best?'hs_vol_1rm':'hs_vol').replace('{v}',fmtVol(vol,CFG.unit)).replace('{e}',best+CFG.unit)+'</div>':'')+
      (s.note?'<div style="font-size:11px;color:var(--txt3);margin-top:4px;display:flex;gap:4px;align-items:flex-start"><i class="ti ti-notes" aria-hidden="true" style="flex-shrink:0;margin-top:1px"></i>'+esc(s.note)+'</div>':'')+
    '</div>';
  }).join('')+moreBtn(ordered.length,CAP,ST.histAll,'toggleHistAll()');
}
// Long-lived accounts make these lists unbounded — an exercise trained weekly
// for a year is 50+ cards. Show the most recent 8 and let the rest be asked
// for, rather than truncating silently (the weigh-in list used to just stop
// at 8 with no way to reach anything older).
function moreBtn(total,cap,open,fn){
  if(total<=cap)return'';
  return'<button class="bs" style="width:100%;font-size:13px;margin-top:4px" onclick="'+fn+'">'+(open?t('show_less'):t('show_all').replace('{n}',total))+'</button>';
}
function openSession(idx){
  const rec=ST.history[idx];if(!rec)return;
  ST.editSession=idx;ST.editSessionData=JSON.parse(JSON.stringify(rec));ST.editSessionOrig=sessionSnap(rec);_SE_DISCARD_THEN=null;
  gid('se-tit').textContent=(CFG.lang!=='en'&&rec.day&&!isCustomDay(rec.day))?getDayName(rec.day):rec.dayName;
  gid('se-sub').textContent=showDate(rec.dk,rec.date)+' · '+rec.dur;
  const me=gid('se-metrics');if(me){me.textContent='';me.style.display='none';}
  renderSessionEdit();ss('session');
  if(isNative()&&(CFG.healthSave||CFG.watchOn)&&typeof healthMetrics==='function'){
    healthMetrics(rec).then(m=>{
      if(ST.editSession!==idx)return;
      const el=gid('se-metrics');if(!el)return;
      const text=formatHealthMetrics(m);
      el.textContent=text;el.style.display=text?'block':'none';
    });
  }
}
function renderSessionEdit(){
  const rec=ST.editSessionData;
  gid('se-list').innerHTML='<div class="card"><label style="margin-bottom:4px">'+t('hs_session_note')+'</label><textarea class="inp" aria-label="'+esc(t('hs_session_note'))+'" style="min-height:50px;margin-bottom:0" oninput="ST.editSessionData.note=this.value" placeholder="'+esc(t('hs_optional'))+'">'+esc(rec.note||'')+'</textarea></div>'+
    rec.exercises.map((ex,ei)=>{
    const meta=exerciseMeta(ex.name);const isBW=!!(meta&&meta.note==='bodyweight');const isHold=!!(meta&&meta.holdSecs);const mob=isMobility(meta);let wc=0;
    const rows=ex.sets.map((s,si)=>{
      const isW=s.t==='w';const lbl=isW?'W':String(++wc);const repUnit=isHold?'s':t('hs_unit_reps');
      const dName=exDisplayName(ex.name);
      const nm=dName+', '+t(isW?'aria_setname_w':'aria_setname_n').replace('{n}',isW?si+1:wc)+(s.done?'':', '+t('hs_set_skipped'))+', ',L=k=>'aria-label="'+esc(nm+t(k).replace('{u}',CFG.unit))+'" ';
      const wHtml=mob?'':'<input class="wi" '+L('aria_weight')+'type="number" '+(isBW?'':'inputmode="decimal" min="0" ')+'step="0.5" value="'+s.w+'" onfocus="this.select()" onchange="updSessionSet('+ei+','+si+',\'w\',this.value)"><span style="font-size:11px;color:var(--txt2)">'+CFG.unit+'×</span>';
      return '<div class="sr'+(s.done?'':' not-done')+'"><div class="sn'+(s.done?' d':(isW?' w':''))+'">'+lbl+'</div>'+
        wHtml+
        '<input class="ri" '+(isHold?'aria-label="'+esc(nm+t('aria_secs'))+'" ':L('aria_reps'))+'type="number" inputmode="numeric" min="0" value="'+s.r+'" onfocus="this.select()" onchange="updSessionSet('+ei+','+si+',\'r\',this.value)"><span style="font-size:11px;color:var(--txt2)">'+repUnit+'</span>'+
        (s.done?'':'<span class="sr-skip-lbl" style="font-size:11px;color:var(--txt2);margin-left:auto;white-space:nowrap">'+esc(t('hs_set_skipped'))+'</span>')+'</div>';
    }).join('');
    return '<div class="card"><div style="font-size:15px;font-weight:600;color:var(--txt);margin-bottom:6px">'+esc(exDisplayName(ex.name))+'</div>'+rows+
      '<label style="margin:8px 0 4px">'+t('hs_note')+'</label><textarea class="inp" aria-label="'+esc(exDisplayName(ex.name)+': '+t('hs_note'))+'" style="min-height:44px;margin-bottom:0;font-size:13px" oninput="ST.editSessionData.exercises['+ei+'].note=this.value" placeholder="'+esc(t('hs_optional'))+'">'+esc(ex.note||'')+'</textarea></div>';
  }).join('');
}
function updSessionSet(ei,si,field,val){
  const ex=ST.editSessionData.exercises[ei],s=ex.sets[si];
  if(keptBlank(val,s[field]))return;
  const meta=exerciseMeta(ex.name),isBW=!!(meta&&meta.note==='bodyweight');
  if(field==='w'){
    const raw=parseFloat(val);
    if(isFinite(raw)&&Math.abs(raw)>maxWeight()){alert(t('err_weight_max').replace('{max}',maxWeight()+CFG.unit));renderSessionEdit();return;}
    s.w=isBW?(isFinite(raw)?raw:0):Math.max(0,isFinite(raw)?raw:0);
  }else s.r=Math.max(0,parseInt(val)||0);
}
function saveSessionEdit(){const d=ST.editSessionData;d.sets=d.exercises.reduce((a,ex)=>a+ex.sets.filter(s=>s.done).length,0);ST.history[ST.editSession]=d;recomputePRs();recomputeBadges();saveData();clearSessionEditState();refreshHome();ss('home');try{if(typeof watchWake==='function')watchWake();}catch(e){}}
function deleteSession(){
  if(!confirm(t('hs_delete_confirm')))return;
  ST.history.splice(ST.editSession,1);
  if(CFG.deloadDk===dkey(new Date())&&!ST.history.some(h=>h.dk===CFG.deloadDk&&(h.exercises||[]).some(e=>e.deload&&!isMobility(exerciseMeta(e.name))&&(e.sets||[]).some(s=>s&&s.done&&s.t!=='w'))))CFG.deloadDk=null;
  clampHistoryCounters();recomputePRs();recomputeBadges();saveCFG();saveData();clearSessionEditState();refreshHome();ss('home');
}
let _SE_DISCARD_THEN=null;
function normSessionNote(v){return v==null?'':String(v);}
function sessionSnap(rec){
  if(!rec)return '';
  const norm=Object.assign({},rec,{note:normSessionNote(rec.note)});
  if(Array.isArray(norm.exercises))norm.exercises=norm.exercises.map(ex=>Object.assign({},ex,{note:normSessionNote(ex.note)}));
  return JSON.stringify(norm);
}
function flushSessionEditFocus(){
  const ae=document.activeElement,scr=gid('s-session');
  if(ae&&scr&&scr.contains(ae)&&typeof ae.blur==='function')ae.blur();
}
function clearSessionEditState(){ST.editSession=null;ST.editSessionData=null;ST.editSessionOrig=null;_SE_DISCARD_THEN=null;}
function sessionDirty(){
  if(!ST.editSessionData||ST.editSessionOrig==null)return false;
  flushSessionEditFocus();
  return sessionSnap(ST.editSessionData)!==ST.editSessionOrig;
}
function guardSessionExit(thenFn){
  const active=gid('s-session')&&gid('s-session').classList.contains('active');
  if(!active||!ST.editSessionData){if(thenFn)thenFn();return true;}
  if(sessionDirty()){openDiscardSessionSheet(thenFn);return false;}
  clearSessionEditState();
  if(thenFn)thenFn();
  return true;
}
function openDiscardSessionSheet(thenFn){
  _SE_DISCARD_THEN=thenFn||null;
  gid('discardse-overlay').style.display='block';gid('discardse-sheet').style.display='block';
  document.body.style.overflow='hidden';
  modalOpen('discardse-sheet',closeDiscardSessionSheet,{keep:['discardse-overlay']});
}
function closeDiscardSessionSheet(){
  _SE_DISCARD_THEN=null;
  gid('discardse-overlay').style.display='none';gid('discardse-sheet').style.display='none';
  document.body.style.overflow='';
  modalClose('discardse-sheet');
}
function doDiscardSession(){
  const fn=_SE_DISCARD_THEN;
  closeDiscardSessionSheet();
  clearSessionEditState();
  if(fn)fn();
  else{refreshHome();ss('home');try{if(typeof watchWake==='function')watchWake();}catch(e){}}
}
function closeSession(){guardSessionExit(()=>{refreshHome();ss('home');try{if(typeof watchWake==='function')watchWake();}catch(e){}});}

// ═══ WORKOUT CALENDAR ═══
function calTypeLabel(id,sessions){
  if(isCustomDay(id)){
    const exists=CFG.customProgram&&Array.isArray(CFG.customProgram.days)&&CFG.customProgram.days.some(x=>x.id===id);
    if(!exists){
      let best=null;
      (sessions||[]).forEach(h=>{if(h&&h.day===id&&h.dayName&&(!best||(h.dk||'')>(best.dk||'')||((h.dk||'')===(best.dk||'')&&String(h.cid||'')>=String(best.cid||''))))best=h;});
      if(best)return best.dayName;
    }
  }
  return getDayName(id);
}
function buildCalMarks(types,labels){
  const marks={},used=new Set([t('cal_mk_multi')]);
  const pick=id=>{
    const key='cal_mk_'+id;
    let cand=STRINGS.en[key]?t(key):'';
    if(!cand){
      const nm=String((labels&&labels[id])||getDayName(id)||id).trim();
      const chars=[...nm.replace(/\s+/g,'')];
      cand=chars[0]||id[0]||'?';
      if(used.has(cand)&&chars.length>1)cand=chars[chars.length-1];
      if(used.has(cand)&&chars.length>1)cand=chars.slice(0,2).join('');
    }
    if(used.has(cand)){
      const nm=String((labels&&labels[id])||getDayName(id)||id).trim().replace(/\s+/g,'');
      for(const ch of [...nm]){if(!used.has(ch)){cand=ch;break;}}
    }
    if(used.has(cand)){
      for(let n=1;n<=99;n++){const s=String(n);if(!used.has(s)){cand=s;break;}}
    }
    marks[id]=cand;used.add(cand);
  };
  types.forEach(pick);
  return marks;
}
function calNav(dir){
  const cur=ST.calMonth||mkey(new Date());
  const[y,m]=cur.split('-').map(Number);
  ST.calMonth=mkey(new Date(y,m-1+dir,1));
  ST.calSel=null;
  renderCal();
}
function selCalDay(dk){ST.calSel=ST.calSel===dk?null:dk;renderCal();}
function renderCal(){
  const el=gid('h-cal');if(!el)return;
  const now=new Date(),curMk=mkey(now),todayK=dkey(now);
  const cur=ST.calMonth||curMk;
  const[Y,M]=cur.split('-').map(Number);
  const byDay={};
  ST.history.forEach((h,i)=>{if(h.mk===cur){if(!byDay[h.dk])byDay[h.dk]=[];byDay[h.dk].push(i);}});
  const monthSessions=Object.values(byDay).flat().map(i=>ST.history[i]);
  const types=[...new Set(monthSessions.map(h=>h.day))];
  const calLabels={};types.forEach(tp=>{calLabels[tp]=calTypeLabel(tp,monthSessions);});
  const marks=buildCalMarks(types,calLabels);
  const multiMk=t('cal_mk_multi');
  const hasMoreMulti=Object.values(byDay).some(arr=>arr.length>3);
  const minMk=ST.history.length?ST.history.reduce((a,h)=>h.mk&&h.mk<a?h.mk:a,curMk):curMk;
  const dim=new Date(Y,M,0).getDate();
  const lead=(new Date(Y,M-1,1).getDay()+6)%7;
  let grid=weekdayNames().map(d=>'<div class="cal-dow">'+d+'</div>').join('');
  for(let i=0;i<lead;i++)grid+='<div class="cal-d"></div>';
  for(let d=1;d<=dim;d++){
    const dk=dkey(new Date(Y,M-1,d));
    const idxs=byDay[dk];const tod=dk===todayK?' cal-tod':'';const sel=dk===ST.calSel?' cal-sel':'';
    if(idxs){
      const last=idxs[idxs.length-1],h=ST.history[last];
      const isMulti=idxs.length>1;
      const sep=CFG.lang==='ja'?'、':', ';
      const sessNames=idxs.map(idx=>{const x=ST.history[idx];return (CFG.lang!=='en'&&x.day&&!isCustomDay(x.day))?getDayName(x.day):(x.dayName||calLabels[x.day]||getDayName(x.day));}).join(sep);
      const aria=isMulti
        ?t('hs_view_many_named').replace('{n}',idxs.length).replace('{d}',showDate(h.dk,h.date)).replace('{names}',sessNames)
        :t('hs_view_one_named').replace('{d}',showDate(h.dk,h.date)).replace('{names}',sessNames);
      if(isMulti){
        const show=idxs.length>3?idxs.slice(0,2):idxs.slice(0,3);
        const chips=show.map(idx=>{const tp=ST.history[idx].day;return '<span class="cal-mm" style="background:'+esc(DC[tp]||'#4A6FA5')+'">'+esc(marks[tp]||'')+'</span>';}).join('')+(idxs.length>3?'<span class="cal-mm cal-mm-more">+'+(idxs.length-2)+'</span>':'');
        grid+='<button class="cal-d cal-on cal-multi'+tod+sel+'" aria-pressed="'+(dk===ST.calSel)+'" onclick="selCalDay('+jsArg(dk)+')" aria-label="'+esc(aria)+'"><span>'+d+'</span><span class="cal-mark cal-multi-marks" aria-hidden="true">'+chips+'</span></button>';
      }else{
        const mk=marks[h.day]||'';
        grid+='<button class="cal-d cal-on'+tod+sel+'" aria-pressed="'+(dk===ST.calSel)+'" style="background:'+esc(DC[h.day]||'#4A6FA5')+'" onclick="selCalDay('+jsArg(dk)+')" aria-label="'+esc(aria)+'"><span>'+d+'</span>'+(mk?'<span class="cal-mark" aria-hidden="true">'+esc(mk)+'</span>':'')+'</button>';
      }
    }
    else grid+='<div class="cal-d'+tod+'">'+d+'</div>';
  }
  let dayPanel='';
  if(ST.calSel&&byDay[ST.calSel]){
    const rows=byDay[ST.calSel].map(i=>{
      const h=ST.history[i];const vol=sessionVolume(h);const sc=sessionSetCounts(h);
      const setTxt=sc.work+t('unit_sets_suffix')+(sc.wu?' + '+t(sc.wu===1?'wu_suffix_1':'wu_suffix_n').replace('{n}',sc.wu):'');
      return '<button class="cal-sess" onclick="openSession('+i+')"><div style="text-align:left"><div style="font-size:13px;font-weight:600;color:var(--txt)">'+esc(h.dayName)+'</div><div style="font-size:11px;color:var(--txt2);margin-top:2px">'+esc(h.dur)+(vol>0?' · '+fmtVol(vol,CFG.unit):'')+' · '+esc(setTxt)+(h.feel&&FEEL_META[h.feel]?' · '+FEEL_META[h.feel].e+' '+FEEL_META[h.feel].l:'')+'</div></div><i class="ti ti-chevron-right" style="color:var(--txt3)" aria-hidden="true"></i></button>';
    }).join('');
    // The day stays highlighted in the grid and closes with a second tap, so the panel needs no header of its own.
    dayPanel='<div class="cal-day-panel">'+rows+'</div>';
  }
  const hasDay=!!dayPanel;
  const vol=monthSessions.reduce((a,h)=>a+sessionVolume(h),0);
  const nM=monthSessions.length,volTxt=vol>0?fmtVol(vol,CFG.unit):'';
  const stats='<div class="cal-stats">'+(nM?t('cal_stats_'+(nM>1?'n':'1')+(volTxt?'v':'')).replace('{n}',nM).replace('{v}',volTxt):t(cur===curMk?'cal_none_yet':'cal_none'))+'</div>';
  const legendItems=types.map(tp=>'<span class="cal-leg"><span class="cal-dot" style="background:'+esc(DC[tp]||'#4A6FA5')+'">'+esc(marks[tp]||'')+'</span>'+esc(calLabels[tp])+'</span>');
  if(hasMoreMulti)legendItems.push('<span class="cal-leg"><span class="cal-dot cal-dot-multi">'+esc(multiMk)+'</span>'+esc(t('cal_leg_multi'))+'</span>');
  const legend=types.length?'<div class="cal-foot">'+legendItems.join('')+'</div>':'';
  el.innerHTML='<div class="cal-wrap"><div class="cal-head">'+
    '<button class="cal-nav" onclick="calNav(-1)" aria-label="'+t('aria_prev_month')+'"'+(cur<=minMk?' disabled':'')+'><i class="ti ti-chevron-left" aria-hidden="true"></i></button>'+
    '<div class="cal-tit">'+new Date(Y,M-1,1).toLocaleDateString(locTag(),{year:'numeric',month:'long'})+'</div>'+
    '<button class="cal-nav" onclick="calNav(1)" aria-label="'+t('aria_next_month')+'"'+(cur>=curMk?' disabled':'')+'><i class="ti ti-chevron-right" aria-hidden="true"></i></button>'+
    '</div><div class="cal-grid">'+grid+'</div>'+(hasDay?dayPanel:stats+legend)+'</div>';
}

function startOfWeek(d){const dt=new Date(d);const day=(dt.getDay()+6)%7;dt.setDate(dt.getDate()-day);dt.setHours(0,0,0,0);return dt;}
function sessionsThisWeek(){
  const start=startOfWeek(new Date());
  const days=new Set(ST.history.filter(h=>new Date(h.dk+'T00:00:00')>=start).map(h=>h.dk));
  return days.size;
}
function weekStartDk(dk){return dkey(startOfWeek(new Date(dk+'T00:00:00')));}
function restDaysInWeek(wk){return(CFG.restDays||[]).filter(dk=>weekStartDk(dk)===wk).length;}
// Weeks a workout was logged in, keyed by Monday-week → Set of day keys.
function weekDayMap(history){
  const m={};(history||[]).forEach(h=>{if(!h||!h.dk)return;const w=weekStartDk(h.dk);if(!m[w])m[w]=new Set();m[w].add(h.dk);});
  return m;
}
// Newest session by dk (ST.history isn't kept in date order: edits, restores and
// back-dated sessions land anywhere), optionally of one day id.
function startSuggested(){if(ST.day){resumeWorkout();return;}openDayEdit(suggested());}
function lastSession(day){let best=null;ST.history.forEach(h=>{if(h&&(day===undefined||h.day===day)&&(!best||(h.dk||'')>(best.dk||'')))best=h;});return best;}
// The weekly target in effect for the week starting wk. CFG.freqLog holds
// {dk,freq} entries ("from the week starting dk, the target is freq"); a past
// week keeps the target it had when the user later changes it. No log = CFG.freq.
const FREQ_EPOCH='1970-01-01';
function freqFor(wk){
  let f=null,at='';
  (CFG.freqLog||[]).forEach(e=>{if(e&&typeof e.dk==='string'&&Number.isInteger(e.freq)&&e.dk<=wk&&e.dk>=at){f=e.freq;at=e.dk;}});
  return f===null?CFG.freq:f;
}
function weekTarget(wk){return Math.max(1,freqFor(wk)-restDaysInWeek(wk));}
// How many consecutive qualifying weeks end at `endWk`, walking backwards.
// Extracted from streak() so badge history can ask the same question about a
// PAST week — one definition of "a qualifying week" for both callers. `open`
// means endWk is still in progress (today's week), which is never counted or
// broken, only stepped over.
function streakEndingAt(weekDays,endWk,open){
  const restWeekSet=new Set(CFG.restWeeks||[]);
  let cursor=endWk;
  if(open&&!restWeekSet.has(cursor)){
    const curSet=weekDays[cursor];
    if(!curSet||curSet.size<weekTarget(cursor)){const d=new Date(cursor+'T00:00:00');d.setDate(d.getDate()-7);cursor=dkey(d);}
  }
  let n=0;
  for(let guard=0;guard<520;guard++){
    if(restWeekSet.has(cursor)){
      // planned rest week — bridges the gap without counting or breaking the streak
    }else{
      const has=weekDays[cursor];
      if(!has)break;
      if(has.size<weekTarget(cursor))break;
      n++;
    }
    const d=new Date(cursor+'T00:00:00');d.setDate(d.getDate()-7);cursor=dkey(d);
  }
  return n;
}
function streak(){
  if(!ST.history.length)return 0;
  return streakEndingAt(weekDayMap(ST.history),dkey(startOfWeek(new Date())),true);
}
function addRestDay(dk){if(!CFG.restDays.includes(dk)){CFG.restDays.push(dk);CFG.restDays.sort();recomputeBadges();saveCFG();}}
function removeRestDay(dk){CFG.restDays=CFG.restDays.filter(d=>d!==dk);recomputeBadges();saveCFG();}
function addRestWeek(wk){if(!CFG.restWeeks.includes(wk)){CFG.restWeeks.push(wk);CFG.restWeeks.sort();recomputeBadges();saveCFG();}}
function removeRestWeek(wk){CFG.restWeeks=CFG.restWeeks.filter(w=>w!==wk);recomputeBadges();saveCFG();}
function markTodayRestDay(){addRestDay(dkey(new Date()));renderRestSettings();refreshHome();}
function markThisWeekRest(){addRestWeek(dkey(startOfWeek(new Date())));renderRestSettings();refreshHome();}
function renderRestSettings(){
  const el=gid('set-rest-list');if(!el)return;
  const days=(CFG.restDays||[]).map(dk=>({type:'day',key:dk,label:fmtDk(dk)}));
  const weeks=(CFG.restWeeks||[]).map(wk=>({type:'week',key:wk,label:t('hs_week_of').replace('{d}',fmtDk(wk))}));
  const items=days.concat(weeks).sort((a,b)=>b.key.localeCompare(a.key));
  if(!items.length){el.innerHTML='<div style="font-size:13px;color:var(--txt2);text-align:center;padding:8px 0">'+t('hs_none_marked')+'</div>';return;}
  el.innerHTML=items.map(it=>'<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--bdr)"><span style="font-size:13px;color:var(--txt)">'+esc(it.label)+(it.type==='week'?t('hs_full_week'):'')+'</span><button class="bg" onclick="'+(it.type==='day'?'removeRestDay':'removeRestWeek')+'('+jsArg(it.key)+');renderRestSettings();refreshHome()" aria-label="'+esc(t('aria_remove'))+'"><i class="ti ti-trash" aria-hidden="true"></i></button></div>').join('');
}
function getSplitDays(){
  if(CFG.split==='custom'&&CFG.customProgram&&CFG.customProgram.days.length)return CFG.customProgram.days.map(d=>d.id);
  return(SPLITS.find(s=>s.id===CFG.split)||SPLITS[0]).days;
}
function suggested(){
  const days=getSplitDays();
  if(!ST.history.length)return days[0];
  const last=chronologicalHistory().slice(-1)[0].h.day;
  const idx=days.indexOf(last);
  if(idx===-1)return days[0];
  return days[(idx+1)%days.length];
}
function calSeg(n){ST.calSeg=n;renderCalSeg();}
function renderCalSeg(){
  const n=ST.calSeg||'cal';
  ['cal','ex'].forEach(x=>{const on=x===n;gid('cal-seg-'+x).style.display=on?'block':'none';const b=gid('calseg-'+x);b.classList.toggle('on',on);b.setAttribute('aria-pressed',on);});
  if(n==='cal')renderCal();else initExHistory();
}
function prSeg(n){ST.prSeg=n;renderPrSeg();}
function renderPrSeg(){
  const n=ST.prSeg||'rec';
  if(n!=='bdg')ST.bdgIntroMsg=null;
  ['rec','bdg'].forEach(x=>{const on=x===n;gid('pr-seg-'+x).style.display=on?'block':'none';const b=gid('prseg-'+x);b.classList.toggle('on',on);b.setAttribute('aria-pressed',on);});
  if(n==='rec')renderPRs();else renderBadges();
}
function stab(t){
  // The Workouts (Train) tab owns the streak card + install banner; the other
  // tabs are their own full screens (Days / Climb / PRs), so hide that
  // home chrome when they're active.
  const home=t==='wk';
  gid('h-gr').classList.toggle('one',!home); // a long greeting wraps on Train only: Days and PRs have no room for a second line
  if(t!=='pr')ST.bdgIntroMsg=null;
  const hs=gid('hm-streak');if(hs)hs.style.display=home?'flex':'none';
  const bn=gid('prt-h');if(bn)bn.style.display=home?'':'none';
  ['wk','cal','ch','pr'].forEach(x=>{gid('p-'+x).style.display=x===t?'block':'none';});navMark(t);
  if(t==='cal')renderCalSeg();if(t==='ch')initChart();if(t==='pr')renderPrSeg();
  if(typeof gpSyncBackGuard==='function')gpSyncBackGuard();
}
function bnav(t){
  guardSessionExit(()=>{
    const cur=document.querySelector('.screen.active'),sid=cur?cur.id.replace(/^s-/,''):'';
    if(typeof isSettingsFieldScreen==='function'&&isSettingsFieldScreen(sid)){collectSettingsFields();accentColor();}
    if(t==='wk'&&ST.day){resumeWorkout();return;}
    ss('home');stab(t);
  });
}
function goHome(){
  try{if(typeof clearSumMetricsTimers==='function')clearSumMetricsTimers();}catch(e){}
  clearInterval(ST.rt);clearInterval(ST.et);ST.rt=null;ST.et=null;ST.paused=false;refreshHome();ss('home');
}
function streakMsg(n){
  if(n===0)return{ic:'ti-flame',t:t('streak_msg_0')};
  if(n===1)return{ic:'ti-flame',t:t('streak_msg_1')};
  if(n<=3)return{ic:'ti-trending-up',t:t('streak_msg_2_3')};
  if(n<=7)return{ic:'ti-shield-check',t:t('streak_msg_4_7')};
  return{ic:'ti-crown',t:n+t('streak_msg_8plus_suffix')};
}

// ═══ ACHIEVEMENT BADGES ═══
// Badges are DERIVED, not authoritative — the same rule as ST.prs. ST.badges is
// a cache of {id:{dk}} rebuilt from ST.history/ST.bw/CFG by recomputeBadges(),
// so it is never persisted: anything that mutates a logged session must call
// recomputeBadges() right after recomputePRs(), or an edited-away session can
// leave a badge standing that was never earned.
//
// Art: one hexagon per badge, glyph knocked out in --ink. The locked state is
// the `lock` class on the same SVG (see .bdg in the stylesheet) — there is no
// second set of artwork, and no PNGs in images/ to keep in sync with sw.js.
const BDG_HEX='<polygon class="hex" points="32,2 58,17 58,47 32,62 6,47 6,17"/>';
function bdgTxt(s,size,y){return'<text x="32" y="'+y+'" text-anchor="middle" font-size="'+size+'">'+s+'</text>';}
function bdgBar(){return'<rect class="gf" x="15" y="21" width="4.4" height="12" rx="1.5"/><rect class="gf" x="44.6" y="21" width="4.4" height="12" rx="1.5"/><rect class="gf" x="20.5" y="24.6" width="23" height="4.8" rx="1.6"/>';}
function bdgFlag(x,y,h,pw){return'<rect class="gf" x="'+x+'" y="'+y+'" width="2.8" height="'+h+'" rx="1.3"/><polygon class="gf" points="'+(x+3)+','+(y+.5)+' '+(x+3+pw)+','+(y+5)+' '+(x+3)+','+(y+9.5)+'"/>';}
const BDG_GLYPH={
  first_rep:'<rect class="gf" x="14" y="25" width="5" height="18" rx="1.6"/><path class="gf" d="M21.6 20h4.8a1.6 1.6 0 0 1 1.6 1.6V46.4a1.6 1.6 0 0 1-1.6 1.6h-4.8a1.6 1.6 0 0 1-1.6-1.6V21.6A1.6 1.6 0 0 1 21.6 20z"/><rect class="gf" x="28" y="29.5" width="14" height="5" rx="1.6"/><rect class="gf" x="44" y="24" width="6" height="20" rx="1.6"/>',
  ten_deep:bdgTxt('10',21,40),
  quarter_century:bdgTxt('25',21,40),
  half_century:bdgTxt('50',21,40),
  century:bdgTxt('100',17,39),
  session_250:bdgTxt('250',16,39),
  session_500:bdgTxt('500',16,39),
  perfect_week:'<polyline class="gs" points="21,33 29,41 44,24" stroke-width="4.6"/>',
  chain_four:'<rect class="gf" x="19" y="37" width="5" height="8" rx="1.6"/><rect class="gf" x="26" y="32" width="5" height="13" rx="1.6"/><rect class="gf" x="33" y="27" width="5" height="18" rx="1.6"/><rect class="gf" x="40" y="22" width="5" height="23" rx="1.6"/>',
  eight_weeks:bdgTxt('8',22,40),
  twelve_weeks:bdgTxt('12',21,40),
  half_year_streak:bdgTxt('26',21,40),
  full_year_streak:bdgTxt('52',21,40),
  six_months_in:bdgTxt('6M',20,40),
  one_year_in:bdgTxt('1Y',20,40),
  back_on_track:'<path class="gs" d="M45 32a13 13 0 1 1-4.2-9.6" stroke-width="4.4"/><polygon class="gf" points="47.5,13 48.5,25.5 36.5,22"/>',
  first_flag:'<rect class="gf" x="20" y="16" width="4" height="34" rx="1.4"/><rect class="gf" x="27" y="17" width="21" height="21" rx="2"/><path class="cut" d="M30 33l7-6 5 2 6-6v6l-6 6-5-2-7 6z"/>',
  ten_flags:bdgFlag(15,28,17,9)+bdgFlag(29,20,25,9)+bdgFlag(43,25,20,9),
  flags_100:bdgFlag(24,14,17,12)+bdgTxt('100',15,47),
  bodyweight_club:bdgBar()+bdgTxt('1×',15,48),
  one_half_bodyweight:bdgBar()+bdgTxt('1.5×',12,48),
  double_bodyweight:bdgBar()+bdgTxt('2×',15,48),
  big_three:'<rect class="gf" x="17" y="18" width="3.6" height="8" rx="1.2"/><rect class="gf" x="43.4" y="18" width="3.6" height="8" rx="1.2"/><rect class="gf" x="21.5" y="20.4" width="21" height="3.2" rx="1.1"/><rect class="gf" x="15" y="28" width="4" height="8" rx="1.2"/><rect class="gf" x="45" y="28" width="4" height="8" rx="1.2"/><rect class="gf" x="20" y="30.4" width="24" height="3.2" rx="1.1"/><rect class="gf" x="17" y="38" width="3.6" height="8" rx="1.2"/><rect class="gf" x="43.4" y="38" width="3.6" height="8" rx="1.2"/><rect class="gf" x="21.5" y="40.4" width="21" height="3.2" rx="1.1"/>',
  three_in_one:'<polyline class="gs" points="21,26 32,17 43,26" stroke-width="3.8"/><polyline class="gs" points="21,36 32,27 43,36" stroke-width="3.8"/><polyline class="gs" points="21,46 32,37 43,46" stroke-width="3.8"/>',
  five_tonne:bdgTxt('5T',20,40),
  ten_tonne:'<rect class="gf" x="19" y="39" width="26" height="6" rx="2"/><rect class="gf" x="22" y="30.5" width="20" height="6" rx="2"/><rect class="gf" x="25" y="22" width="14" height="6" rx="2"/>',
  hundred_thousand:bdgTxt('100K',13,38),
  quarter_million:bdgTxt('250K',13,38),
  million_club:bdgTxt('1M',21,40),
  sets_1000:'<rect class="gf" x="20" y="18" width="24" height="3.4" rx="1.3"/><rect class="gf" x="20" y="24" width="24" height="3.4" rx="1.3"/><rect class="gf" x="20" y="30" width="24" height="3.4" rx="1.3"/>'+bdgTxt('1K',16,49),
  sets_5000:'<rect class="gf" x="20" y="18" width="24" height="3.4" rx="1.3"/><rect class="gf" x="20" y="24" width="24" height="3.4" rx="1.3"/><rect class="gf" x="20" y="30" width="24" height="3.4" rx="1.3"/>'+bdgTxt('5K',16,49),
  reps_10000:'<path class="gs" d="M23 26a9 9 0 0 1 16-5" stroke-width="3.2"/><polygon class="gf" points="42.5,16.5 41.5,25 34.5,21.5"/>'+bdgTxt('10K',15,46),
  all_rounder:'<polygon class="gs" points="32,19 43.3,25.5 43.3,38.5 32,45 20.7,38.5 20.7,25.5" stroke-width="2.8"/><g class="gs" stroke-width="2" opacity=".6"><line x1="32" y1="32" x2="32" y2="19"/><line x1="32" y1="32" x2="43.3" y2="25.5"/><line x1="32" y1="32" x2="43.3" y2="38.5"/><line x1="32" y1="32" x2="32" y2="45"/><line x1="32" y1="32" x2="20.7" y2="38.5"/><line x1="32" y1="32" x2="20.7" y2="25.5"/></g><circle class="gf" cx="32" cy="32" r="3"/>',
  explorer_10:'<g class="gs" stroke-width="2.4"><line x1="32" y1="14" x2="32" y2="19"/><line x1="32" y1="45" x2="32" y2="50"/><line x1="14" y1="32" x2="18" y2="32"/><line x1="46" y1="32" x2="50" y2="32"/></g>'+bdgTxt('10',16,38),
  explorer_25:'<g class="gs" stroke-width="3"><line x1="32" y1="26" x2="32" y2="15"/><line x1="38" y1="32" x2="49" y2="32"/><line x1="32" y1="38" x2="32" y2="49"/><line x1="26" y1="32" x2="15" y2="32"/></g><g class="gs" stroke-width="2.2"><line x1="36.2" y1="27.8" x2="40.8" y2="23.2"/><line x1="36.2" y1="36.2" x2="40.8" y2="40.8"/><line x1="27.8" y1="36.2" x2="23.2" y2="40.8"/><line x1="27.8" y1="27.8" x2="23.2" y2="23.2"/></g><circle class="gf" cx="32" cy="32" r="3.4"/>',
  explorer_50:'<g class="gs" stroke-width="2.4"><line x1="32" y1="14" x2="32" y2="19"/><line x1="32" y1="45" x2="32" y2="50"/><line x1="14" y1="32" x2="18" y2="32"/><line x1="46" y1="32" x2="50" y2="32"/></g>'+bdgTxt('50',16,38),
  explorer_100:'<g class="gs" stroke-width="2.4"><line x1="32" y1="14" x2="32" y2="19"/><line x1="32" y1="45" x2="32" y2="50"/><line x1="13" y1="32" x2="16.5" y2="32"/><line x1="47.5" y1="32" x2="51" y2="32"/></g>'+bdgTxt('100',13,37),
  every_muscle:'<circle class="gf" cx="32" cy="17.5" r="4.5"/><path class="gf" d="M24 25h16a2 2 0 0 1 2 2l-2 10h-3l1 12h-4l-2-10-2 10h-4l1-12h-3l-2-10a2 2 0 0 1 2-2z"/><path class="gs" d="M22.5 27.5l-4.5 9M41.5 27.5l4.5 9" stroke-width="3.6"/>',
  toolbox:'<path class="gs" d="M25 25v-4a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v4" stroke-width="3.4"/><rect class="gf" x="15" y="25" width="34" height="21" rx="3"/><line class="cut" x1="15" y1="33" x2="49" y2="33" stroke-width="2.4"/><rect class="cut" x="29" y="30" width="6" height="6" rx="1"/>',
  own_program:'<rect class="gf" x="17" y="18" width="22" height="3.6" rx="1.4"/><rect class="gf" x="17" y="26" width="16" height="3.6" rx="1.4"/><rect class="gf" x="17" y="34" width="14" height="3.6" rx="1.4"/><rect class="gf" x="17" y="42" width="18" height="3.6" rx="1.4"/><path class="gs" d="M35 39l11-11" stroke-width="5"/><polygon class="gf" points="31.5,42.5 34.5,35.5 38.5,39.5"/>'
};
function badgeSvg(id,locked){return'<svg viewBox="0 0 64 64" class="bdg'+(locked?' lock':'')+'" aria-hidden="true">'+BDG_HEX+(BDG_GLYPH[id]||'')+'</svg>';}

// Volume thresholds are stated in kg; a lbs user gets the equivalent in their
// own unit, since logged weights are already in whatever unit they set.
function bdgVolT(kg){return CFG.unit==='lbs'?Math.round(kg*2.2):kg;}
const BDG_BW_LIFTS=['Barbell squat','Barbell bench press','Barbell deadlift'];
const BDG_DBL_LIFTS=['Barbell squat','Barbell deadlift'];
const BDG_ALLROUND=['chest','back','shoulders','quads','hamstrings'];
const NEW_BADGES_40=['quarter_century','session_250','session_500','eight_weeks','half_year_streak','full_year_streak','six_months_in','one_year_in','flags_100','one_half_bodyweight','big_three','three_in_one','five_tonne','hundred_thousand','quarter_million','sets_1000','sets_5000','reps_10000','explorer_10','explorer_50','explorer_100','every_muscle','toolbox','own_program'];
// `a` is the accumulator recomputeBadges() carries forward through history.
// Ordered easiest to hardest inside each group, mixing original and new badges.
const BADGES=[
  // showing_up (8)
  {id:'first_rep',grp:'showing_up',cond:a=>a.n>=1},
  {id:'perfect_week',grp:'showing_up',cond:a=>a.weekDays[a.wk].size>=weekTarget(a.wk)},
  {id:'ten_deep',grp:'showing_up',cond:a=>a.n>=10},
  {id:'quarter_century',grp:'showing_up',cond:a=>a.n>=25},
  {id:'half_century',grp:'showing_up',cond:a=>a.n>=50},
  {id:'century',grp:'showing_up',cond:a=>a.n>=100},
  {id:'session_250',grp:'showing_up',cond:a=>a.n>=250},
  {id:'session_500',grp:'showing_up',cond:a=>a.n>=500},
  // staying (8)
  {id:'back_on_track',grp:'staying',cond:a=>a.n>=2&&a.gapDays>=14},
  {id:'chain_four',grp:'staying',cond:a=>a.streak>=4},
  {id:'eight_weeks',grp:'staying',cond:a=>a.streak>=8},
  {id:'twelve_weeks',grp:'staying',cond:a=>a.streak>=12},
  {id:'six_months_in',grp:'staying',cond:a=>a.months>=6},
  {id:'half_year_streak',grp:'staying',cond:a=>a.streak>=26},
  {id:'one_year_in',grp:'staying',cond:a=>a.months>=12},
  {id:'full_year_streak',grp:'staying',cond:a=>a.streak>=52},
  // stronger (8)
  {id:'first_flag',grp:'stronger',cond:a=>a.prCount>=1},
  {id:'ten_flags',grp:'stronger',cond:a=>a.prCount>=10},
  {id:'three_in_one',grp:'stronger',cond:a=>a.sessPRs>=3},
  {id:'bodyweight_club',grp:'stronger',needsBW:true,cond:a=>!!a.bw&&BDG_BW_LIFTS.some(n=>a.prs[n]&&a.prs[n].w>=a.bw)},
  {id:'flags_100',grp:'stronger',cond:a=>a.prCount>=100},
  {id:'big_three',grp:'stronger',needsBW:true,cond:a=>!!a.bw&&BDG_BW_LIFTS.every(n=>a.prs[n]&&a.prs[n].w>=a.bw)},
  {id:'one_half_bodyweight',grp:'stronger',needsBW:true,cond:a=>!!a.bw&&BDG_DBL_LIFTS.some(n=>a.prs[n]&&a.prs[n].w>=a.bw*1.5-1e-6)},
  {id:'double_bodyweight',grp:'stronger',needsBW:true,cond:a=>!!a.bw&&BDG_DBL_LIFTS.some(n=>a.prs[n]&&a.prs[n].w>=a.bw*2)},
  // work (8)
  {id:'five_tonne',grp:'work',vol:5000,cond:a=>a.sessVol>=bdgVolT(5000)},
  {id:'ten_tonne',grp:'work',vol:10000,cond:a=>a.sessVol>=bdgVolT(10000)},
  {id:'hundred_thousand',grp:'work',vol:100000,cond:a=>a.vol>=bdgVolT(100000)},
  {id:'sets_1000',grp:'work',cond:a=>a.workSets>=1000},
  {id:'quarter_million',grp:'work',vol:250000,cond:a=>a.vol>=bdgVolT(250000)},
  {id:'reps_10000',grp:'work',cond:a=>a.workReps>=10000},
  {id:'sets_5000',grp:'work',cond:a=>a.workSets>=5000},
  {id:'million_club',grp:'work',vol:1000000,cond:a=>a.vol>=bdgVolT(1000000)},
  // ground (8)
  {id:'own_program',grp:'ground',cond:a=>a.hasCustomDay},
  {id:'toolbox',grp:'ground',cond:a=>a.equips.size>=5},
  {id:'all_rounder',grp:'ground',cond:a=>{const s=a.mgWeek[a.wk];return!!s&&BDG_ALLROUND.every(m=>s.has(m))&&(s.has('biceps')||s.has('triceps'));}},
  {id:'explorer_10',grp:'ground',cond:a=>a.exNames.size>=10},
  {id:'every_muscle',grp:'ground',cond:a=>MG_LIST.filter(m=>m!=='mobility').every(m=>a.mgs.has(m))},
  {id:'explorer_25',grp:'ground',cond:a=>a.exNames.size>=25},
  {id:'explorer_50',grp:'ground',cond:a=>a.exNames.size>=50},
  {id:'explorer_100',grp:'ground',cond:a=>a.exNames.size>=100}
];
// One chronological pass. Each badge is stamped with the dk of the session that
// FIRST met its condition, so backfilled badges carry their real historical
// date instead of all reading as today.
// Whole calendar months from one date to a later one (Jul 1 to Dec 30 is 5, to Jan 1 is 6).
function monthsBetween(a,b){const[y,m,d]=a.split('-').map(Number),[y2,m2,d2]=b.split('-').map(Number);return(y2-y)*12+m2-m-(d2<d?1:0);}
function recomputeBadges(){
  const hist=chronologicalHistory().map(x=>x.h).filter(h=>h&&h.dk);
  const bw=(ST.bw||[]).slice().sort((a,b)=>a.dk.localeCompare(b.dk));
  const hasRealBW=bw.some(e=>e&&typeof e.w==='number'&&isFinite(e.w)&&e.w>0&&!isSetupWeight(bw,e));
  const earned={};
  const a={n:0,exNames:new Set(),mgs:new Set(),equips:new Set(),vol:0,workSets:0,workReps:0,weekDays:{},mgWeek:{},prs:{},prCount:0,sessPRs:0,bw:null,sessVol:0,wk:null,gapDays:0,months:0,streak:0,hasCustomDay:false};
  let prevDk=null,firstDk=null;
  hist.forEach(h=>{
    a.n++;
    if(!firstDk)firstDk=h.dk;
    a.wk=weekStartDk(h.dk);
    a.gapDays=prevDk?dkDay(h.dk)-dkDay(prevDk):0;
    a.months=monthsBetween(firstDk,h.dk);
    prevDk=h.dk;
    if(isCustomDay(h.day))a.hasCustomDay=true;
    if(!a.weekDays[a.wk])a.weekDays[a.wk]=new Set();
    a.weekDays[a.wk].add(h.dk);
    if(!a.mgWeek[a.wk])a.mgWeek[a.wk]=new Set();
    a.sessVol=sessionVolume(h);
    a.vol+=a.sessVol;
    const sessBeat=new Set(),sessFirst=new Set();
    (h.exercises||[]).forEach(ex=>{
      const meta=exerciseMeta(ex.name);
      const isHold=!!(meta&&meta.holdSecs);
      const work=(ex.sets||[]).filter(s=>s.done&&s.t!=='w');
      if(work.length){
        a.exNames.add(ex.name);
        a.workSets+=work.length;
        if(meta){
          if(meta.mg&&!isMobility(meta)){a.mgWeek[a.wk].add(meta.mg);a.mgs.add(meta.mg);
            // The barbell deadlift moved from Hamstrings to Back in 2.17.0; it still counts for both here, so no earned badge is lost.
            if(ex.name==='Barbell deadlift'&&!meta.custom){a.mgWeek[a.wk].add('hamstrings');a.mgs.add('hamstrings');}}
          const eq=equipRank(meta);
          if(eq!==4)a.equips.add(eq);
        }
      }
      work.forEach(s=>{
        if(!isHold&&s.r>0)a.workReps+=s.r;
        if(prBeats(ex.name,s,a.prs[ex.name])){
          if(!a.prs[ex.name])sessFirst.add(ex.name);
          else if(!sessFirst.has(ex.name))sessBeat.add(ex.name);
          a.prs[ex.name]={w:s.w,r:s.r};a.prCount++;
        }
      });
    });
    a.sessPRs=sessBeat.size;
    const bwe=bw.filter(e=>e.dk<=h.dk&&typeof e.w==='number'&&isFinite(e.w)&&e.w>0&&!(hasRealBW&&isSetupWeight(bw,e))).pop();
    a.bw=bwe?bwe.w:null;
    a.streak=streakEndingAt(a.weekDays,a.wk,false);
    BADGES.forEach(b=>{if(!earned[b.id]&&b.cond(a))earned[b.id]={dk:h.dk};});
  });
  ST.badges=earned;
}
function badgeCount(){return Object.keys(ST.badges||{}).length;}
function badgeDate(dk){return fmtDk(dk);}
const BDG_GRP_ORDER=['showing_up','staying','stronger','work','ground'];
function openBadgeGrp(g){ST.bdgGrp=g;renderBadges();const b=document.querySelector('.bdg-grp.on');if(b)b.focus({preventScroll:true});}
function renderBadges(){
  const list=gid('bdg-list');if(!list)return;
  const earned=ST.badges||{};
  const groups=BDG_GRP_ORDER.map(g=>{
    const items=BADGES.filter(b=>b.grp===g);
    const got=items.filter(b=>!!earned[b.id]).length;
    return{g,items,got};
  }).filter(x=>x.items.length);
  if(!ST.bdgGrp||!groups.some(x=>x.g===ST.bdgGrp)){
    const inc=groups.find(x=>x.got<x.items.length);
    ST.bdgGrp=(inc||groups[0]).g;
  }
  list.innerHTML=groups.map(({g,items,got})=>{
    const open=ST.bdgGrp===g;
    // Earned first, locked after — but the roster order is otherwise fixed, so
    // the case looks the same every time you open it.
    const order=open?items.slice().sort((x,y)=>(earned[y.id]?1:0)-(earned[x.id]?1:0)):[];
    const cells=open?'<div id="bdg-panel-'+g+'" class="bdg-grid" role="region" aria-label="'+esc(t('bdg_grp_'+g))+'">'+order.map(b=>{
      const has=!!earned[b.id];
      return'<button class="bdg-cell'+(has?'':' locked')+'" onclick="showBadge('+jsArg(b.id)+')"><span class="bdg-wrap">'+badgeSvg(b.id,!has)+'</span><span class="bdg-nm">'+esc(t('bdg_'+b.id+'_name'))+'</span></button>';
    }).join('')+'</div>':'';
    return'<div class="bdg-grp-item"><button class="bdg-grp'+(open?' on':'')+'" onclick="openBadgeGrp('+jsArg(g)+')" aria-expanded="'+open+'"'+(open?' aria-controls="bdg-panel-'+g+'"':'')+'><span class="bdg-grp-t">'+esc(t('bdg_grp_'+g))+'</span><span class="bdg-grp-c">'+got+'/'+items.length+'</span><i class="ti ti-chevron-'+(open?'up':'down')+'" aria-hidden="true"></i></button>'+cells+'</div>';
  }).join('');
  gid('bdg-count').textContent=badgeCount()+' / '+BADGES.length;
  // Backfilled badges arrive as a batch on first open (or after a roster expansion),
  // not as workout unlocks — say so once and keep the line visible until the tab closes.
  const intro=gid('bdg-intro');
  if(!CFG.badgesIntroSeen&&badgeCount()>0){
    ST.bdgIntroMsg=t('badges_intro').replace('{n}',badgeCount());
    CFG.badgesIntroSeen=true;CFG.badgeRoster=BADGES.length;saveCFG();
  }else if(CFG.badgesIntroSeen&&(CFG.badgeRoster||0)<BADGES.length){
    const newEarned=NEW_BADGES_40.filter(id=>!!earned[id]).length;
    if(newEarned>0)ST.bdgIntroMsg=newEarned===1?t('badges_new_1'):t('badges_new').replace('{n}',newEarned);
    CFG.badgeRoster=BADGES.length;saveCFG();
  }
  intro.style.display=ST.bdgIntroMsg?'block':'none';
  if(ST.bdgIntroMsg)intro.textContent=ST.bdgIntroMsg;
}
function showBadge(id){
  const b=BADGES.find(x=>x.id===id);if(!b)return;
  const got=(ST.badges||{})[id],meta=gid('bdg-sheet-meta');
  gid('bdg-sheet-art').innerHTML=badgeSvg(id,!got);
  gid('bdg-sheet-name').textContent=t('bdg_'+id+'_name');
  // Volume thresholds are stated in the user's own unit, not always in kg.
  gid('bdg-sheet-cond').textContent=b.vol?t('bdg_'+id+'_cond').replace('{v}',bdgVolT(b.vol).toLocaleString()+' '+CFG.unit):t('bdg_'+id+'_cond');
  if(got){meta.style.color='var(--accent)';meta.textContent=t('badge_earned_on')+' '+badgeDate(got.dk);}
  else{meta.style.color='var(--txt3)';meta.textContent=(b.needsBW&&latestBWField(ST.bw,'w')===null)?t('badge_locked_hint_bw'):t('badge_locked');}
  gid('bdg-overlay').style.display='block';gid('bdg-sheet').style.display='block';document.body.style.overflow='hidden';
  modalOpen('bdg-sheet',closeBadge,{keep:['bdg-overlay']});
}
function closeBadge(){gid('bdg-overlay').style.display='none';gid('bdg-sheet').style.display='none';document.body.style.overflow='';modalClose('bdg-sheet');}
function refreshHome(){
  accentColor();renderHomeBanners();
  tickNum(gid('h-str'),streak());
  const sm=streakMsg(streak());
  gid('h-str-ic').className='ti '+sm.ic;gid('h-str-cta').textContent=sm.t;
  gid('h-week').textContent=sessionsThisWeek()+'/'+CFG.freq;
  // The big streak hero waits for the first full week; until then the card is a quiet one-liner.
  gid('hm-streak').classList.toggle('compact',!(ST.badges&&ST.badges.perfect_week));
  const sug=suggested();
  gid('h-start-btn').innerHTML='<i class="ti ti-player-play" aria-hidden="true"></i> '+esc(ST.day?t('continue_workout'):t('start_day_prefix').replace('{day}',getDayName(sug)));const hr=new Date().getHours();
  const tod=hr<12?'morning':hr<17?'afternoon':'evening';
  if(ST.history.length){
    const lastDay=lastSession().day,last=getDayName(lastDay);
    gid('h-gr').textContent=(CFG.firstName?t('greet_returning_'+tod).split('{name}').join(CFG.firstName):t('greet_returning_noname_'+tod)).split('{day}').join(last);gid('h-sg').innerHTML=t('suggested_next_prefix')+' <strong style="color:var(--tint-amber-text)">'+esc(getDayName(sug))+'</strong>';
    const rbtn=gid('h-repeat-btn');rbtn.style.display='flex';rbtn.innerHTML='<i class="ti ti-rotate-clockwise" aria-hidden="true"></i> '+t('repeat_last_workout_prefix')+esc(last);
  }
  else{gid('h-gr').textContent=CFG.firstName?t('greet_new_'+tod).split('{name}').join(CFG.firstName):t('greet_new_noname_'+tod);gid('h-sg').textContent=t('pick_first_session');gid('h-repeat-btn').style.display='none';}
  gid('h-tour').style.display=!ST.history.length&&!CFG.tutorialSeen?'inline-flex':'none';
  const con=gid('dbtn-list');con.innerHTML='';
  getSplitDays().forEach(k=>{
    const isSug=k===sug;const last=lastSession(k);
    const exList=getEffectiveDayExercises(k);
    const btn=document.createElement('button');btn.className='day-btn'+(isSug?' sug':'');
    btn.innerHTML='<div><div class="tt" style="font-size:15px;font-weight:800;text-transform:uppercase;letter-spacing:-.01em;color:var(--txt)"><i class="ti '+esc(DI[k]||'ti-player-play')+'" style="margin-right:8px;color:'+esc(DC[k]||'var(--accent)')+';font-size:16px" aria-hidden="true"></i>'+esc(getDayName(k))+(isSug?'<span class="bdg" style="margin-left:8px;background:var(--tint-amber-1);color:var(--tint-amber-text)">'+t('day_suggested_badge')+'</span>':'')+'</div><div style="font-size:13px;color:var(--txt2);margin-top:4px">'+exList.length+t('exercises_count_suffix')+' \u00b7 '+(last?t('last_colon_prefix')+esc(last.dk?fmtDk(last.dk):last.date):t('not_done_yet'))+'</div></div><i class="ti ti-chevron-right" style="color:var(--txt3);font-size:16px" aria-hidden="true"></i>';
    btn.onclick=()=>openDayEdit(k);con.appendChild(btn);
  });
  renderCal();
  // An edit, a delete or a restore can land back on any of these views: redraw the one that is showing.
  if(gid('p-cal').style.display!=='none'&&ST.calSeg==='ex')initExHistory();
  if(gid('p-pr').style.display!=='none')renderPrSeg();
}
