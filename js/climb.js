// GainPath: the Climb charts, PRs and PDF report
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
function allExNames(){const s=new Set();Object.values(EX).forEach(arr=>{if(Array.isArray(arr))arr.forEach(e=>s.add(e.name));});(CFG.customExercises||[]).concat(CFG.deletedCustom||[]).forEach(e=>s.add(e.name));ST.history.forEach(h=>(h.exercises||[]).forEach(e=>s.add(e.name)));return[...s].sort();}
const PR_KEY_LIFTS={chest:'Barbell bench press',back:'Barbell bent over row',quads:'Barbell squat',shoulders:'Barbell overhead press'};
// Lifts with at least one logged working set at a real weight — exactly what
// drawChart() can plot — most-logged first. Offering only fixed bellwether
// lifts left anyone who trains other movements staring at an empty chart.
function chLifts(){
  const n={};
  ST.history.forEach(h=>(h.exercises||[]).forEach(ex=>{if(!isMobility(exerciseMeta(ex.name))&&(ex.sets||[]).some(s=>s.done&&s.t!=='w'&&s.w>0))n[ex.name]=(n[ex.name]||0)+1;}));
  return Object.keys(n).sort((a,b)=>n[b]-n[a]||exDisplayName(a).localeCompare(exDisplayName(b),CFG.lang||'en'));
}
function initChart(){
  // Rebuilt on every visit: history changes between visits. Keeps the current
  // pick if it's still there, otherwise defaults to the most-logged lift.
  const sel=gid('ch-sel'),prev=sel.value,lifts=chLifts(),grp={};
  lifts.forEach(n=>{const mg=(exerciseMeta(n)&&exerciseMeta(n).mg)||'other';(grp[mg]=grp[mg]||[]).push(n);});
  const order=MG_LIST.filter(mg=>grp[mg]).concat(Object.keys(grp).filter(mg=>MG_LIST.indexOf(mg)<0).sort());
  sel.innerHTML=order.map(mg=>'<optgroup label="'+esc(humanizeMG(mg))+'">'+grp[mg].map(n=>'<option value="'+esc(n)+'">'+esc(exDisplayName(n))+'</option>').join('')+'</optgroup>').join('');
  if(lifts.length)sel.value=lifts.indexOf(prev)>=0?prev:lifts[0];
  if(!ST.mgWeek)ST.mgWeek=dkey(startOfWeek(new Date()));
  renderChSeg();
}
// The Progress tab is one segment at a time — three stacked panels ran about
// four phone screens deep. Only the visible segment renders: a Chart.js canvas
// sized inside a display:none parent comes out 0px wide, so each segment draws
// on the way in rather than all three up front.
function chSeg(n){ST.chSeg=n;renderChSeg();}
// Both charts open on the last month. The range chips only appear once the
// data reaches back further than that — before then there's nothing to pick.
const CH_RANGES=[['1m',30],['3m',91],['6m',182],['all',0]];
function chWindow(days){
  const to=dkDay(dkey(new Date())),long=days.length>0&&to-days[0]>30;
  const r=long?(CH_RANGES.find(x=>x[0]===ST.chRange)||CH_RANGES[0]):CH_RANGES[3];
  return{long,from:r[1]?to-r[1]:null,to};
}
function rngChips(id,long){
  const el=gid(id);el.style.display=long?'flex':'none';
  if(long)el.innerHTML=CH_RANGES.map(([k])=>'<button class="rng-b'+(k===ST.chRange?' on':'')+'" aria-pressed="'+(k===ST.chRange)+'" onclick="setChRange('+jsArg(k)+')">'+t('rng_'+k)+'</button>').join('');
}
function setChRange(k){ST.chRange=k;renderChSeg();}
function renderChSeg(){
  const n=ST.chSeg||'strength';
  ['strength','balance','body'].forEach(x=>{gid('ch-seg-'+x).style.display=x===n?'block':'none';gid('chseg-'+x).classList.toggle('on',x===n);});
  if(n==='strength')drawChart();else if(n==='balance')renderMGBalance();else{renderBWSection();renderPhotos();}
}
// Session history lives on the Days tab now — it browses logged sessions, which
// is what that tab is for, and it left the Progress tab carrying four screens.
function initExHistory(){
  const histSel=gid('ch-hist-sel');if(!histSel)return;
  const ch=chronologicalHistory(),seen=new Set();
  ch.forEach(({h})=>{(h.exercises||[]).forEach(e=>{if((e.sets||[]).some(s=>s.done&&s.t!=='w'))seen.add(e.name);});});
  const list=[...seen].sort((a,b)=>exDisplayName(a).localeCompare(exDisplayName(b),CFG.lang||'en')),prev=histSel.value;
  if(!list.length){
    histSel.innerHTML='';histSel.style.display='none';
    const el=gid('ch-hist');if(el)el.innerHTML='<div style="text-align:center;padding:1.4rem 1rem;font-size:13px;color:var(--txt2)">'+t('hs_none')+'</div>';
    return;
  }
  let lastEx='';
  for(let i=ch.length-1;i>=0&&!lastEx;i--){
    const exs=ch[i].h.exercises||[];
    for(let j=exs.length-1;j>=0;j--){if((exs[j].sets||[]).some(s=>s.done&&s.t!=='w')){lastEx=exs[j].name;break;}}
  }
  histSel.style.display='';
  histSel.innerHTML=list.map(n=>'<option value="'+esc(n)+'">'+esc(exDisplayName(n))+'</option>').join('');
  histSel.value=list.indexOf(prev)>=0?prev:(lastEx&&list.indexOf(lastEx)>=0?lastEx:list[0]);
  renderExHistory(histSel.value);
}
function pickExHistory(name){ST.histAll=false;renderExHistory(name);}
function toggleHistAll(){ST.histAll=!ST.histAll;renderExHistory(gid('ch-hist-sel').value);}
function toggleBwAll(){ST.bwAll=!ST.bwAll;renderBWSection();}
const MIRROR_PAIRS=[['chest','back'],['quads','hamstrings'],['biceps','triceps']];
function weeklyMGVolume(weekStartDk){
  const start=new Date(weekStartDk+'T00:00:00');const end=new Date(start);end.setDate(end.getDate()+7);
  const counts={};
  ST.history.forEach(h=>{
    const hd=new Date(h.dk+'T00:00:00');if(hd<start||hd>=end)return;
    (h.exercises||[]).forEach(ex=>{
      const meta=exerciseMeta(ex.name);if(!meta||isMobility(meta))return;
      const hard=(ex.sets||[]).filter(s=>s.done&&s.t!=='w').length;
      if(hard)counts[meta.mg]=(counts[meta.mg]||0)+hard;
    });
  });
  return counts;
}
function mgWeekNav(dir){
  const d=new Date(ST.mgWeek+'T00:00:00');d.setDate(d.getDate()+dir*7);
  const next=dkey(startOfWeek(d));
  if(next>dkey(startOfWeek(new Date())))return;
  ST.mgWeek=next;renderMGBalance();
}
function renderMGBalance(){
  const el=gid('mg-balance');if(!el)return;
  const curWk=dkey(startOfWeek(new Date()));
  gid('mg-week-next').disabled=ST.mgWeek>=curWk;
  const startD=new Date(ST.mgWeek+'T00:00:00');const endD=new Date(startD);endD.setDate(endD.getDate()+6);
  gid('mg-week-lbl').textContent=ST.mgWeek===curWk?t('cl_this_week'):startD.toLocaleDateString(locTag(),{month:'short',day:'numeric'})+' – '+endD.toLocaleDateString(locTag(),{month:'short',day:'numeric'});
  const counts=weeklyMGVolume(ST.mgWeek);
  const mgs=Object.keys(counts);
  if(!mgs.length){el.innerHTML='<div style="text-align:center;padding:1rem;font-size:13px;color:var(--txt2)">'+t('cl_no_hard_sets')+'</div>';return;}
  const max=Math.max(...mgs.map(mg=>counts[mg]));
  const sorted=mgs.sort((a,b)=>counts[b]-counts[a]);
  let html=sorted.map(mg=>{
    const pct=Math.round(counts[mg]/max*100);
    return '<div style="margin-bottom:8px"><div style="display:flex;justify-content:space-between;font-size:13px;color:var(--txt);margin-bottom:4px"><span>'+humanizeMG(mg)+'</span><span style="color:var(--txt2)">'+esc(t(counts[mg]===1?'cl_balance_set_1':'cl_balance_sets').replace('{n}',counts[mg]))+'</span></div><div style="height:7px;background:var(--bg2);border-radius:8px;overflow:hidden"><div style="height:100%;width:'+pct+'%;background:var(--accent);border-radius:8px"></div></div></div>';
  }).join('');
  const flags=MIRROR_PAIRS.filter(([a,b])=>(counts[a]||0)>0||(counts[b]||0)>0).filter(([a,b])=>{
    const ca=counts[a]||0,cb=counts[b]||0;const lo=Math.min(ca,cb),hi=Math.max(ca,cb);
    return hi>=4&&(lo===0||hi/lo>=2);
  });
  if(flags.length)html+='<div style="font-size:11px;color:var(--tint-amber-text);margin-top:8px;display:flex;gap:4px;align-items:flex-start"><i class="ti ti-alert-triangle" aria-hidden="true" style="flex-shrink:0;margin-top:1px"></i><span>'+esc(t('cl_imbalance').replace('{pairs}',flags.map(([a,b])=>t('cl_imbalance_pair').replace('{a}',humanizeMG(a)).replace('{b}',humanizeMG(b))).join(', ')))+'</span></div>';
  el.innerHTML=html;
}
function openLogBW(){
  const b=bwBounds(CFG.unit),inp=gid('bw-w-inp'),errEl=gid('bw-w-err');
  gid('bw-date').value=dkey(new Date());
  inp.min=String(b.min);inp.max=String(b.max);
  inp.value=curBW()||'';
  if(errEl){errEl.textContent='';errEl.style.display='none';}
  gid('bw-waist-inp').value='';gid('bw-arms-inp').value='';
  gid('bw-unit').textContent=CFG.unit;
  gid('bw-log-form').style.display='block';
}
// Body weight has one source of truth: the latest weigh-in by date, with the
// onboarding/profile value only standing in until the first weigh-in exists.
// Every write to ST.bw ends in syncBW(), so CFG.bw (what Settings shows) and
// the weigh-in log can never disagree.
function syncBW(quiet){
  ST.bw.sort((a,b)=>String(a.dk).localeCompare(String(b.dk)));
  if(ST.bw.length)CFG.bw=ST.bw[ST.bw.length-1].w;
  recomputeBadges();if(!quiet)saveCFG();
}
function setWeighIn(dk,w){
  const i=ST.bw.findIndex(e=>e.dk===dk);const prev=i>=0?ST.bw[i]:{};
  const entry={dk,date:new Date(dk+'T00:00:00').toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'}),w,waist:prev.waist||null,arms:prev.arms||null};
  if(i>=0)ST.bw[i]=entry;else ST.bw.push(entry);
  saveData();syncBW();
}
function closeLogBW(){gid('bw-log-form').style.display='none';}
function saveBWLog(){
  const dk=gid('bw-date').value||dkey(new Date());
  const inp=gid('bw-w-inp'),errEl=gid('bw-w-err'),b=bwBounds(CFG.unit);
  const w=parseFloat(inp.value);
  if(!isFinite(w)||w<b.min||w>b.max){
    const msg=t('err_bw_range').replace('{min}',b.min).replace('{max}',b.max).replace('{u}',CFG.unit);
    if(errEl){errEl.textContent=msg;errEl.style.display='block';}
    inp.focus();
    return;
  }
  if(errEl){errEl.textContent='';errEl.style.display='none';}
  const waist=parseFloat(gid('bw-waist-inp').value)||null;
  const arms=parseFloat(gid('bw-arms-inp').value)||null;
  const date=new Date(dk+'T00:00:00').toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});
  const idx=ST.bw.findIndex(e=>e.dk===dk);
  const entry={dk,date,w,waist,arms};
  if(idx>=0)ST.bw[idx]=entry;else ST.bw.push(entry);
  ST.bw.sort((a,b)=>a.dk.localeCompare(b.dk));
  saveData();syncBW();closeLogBW();renderBWSection();
}
// Chart.js is fetched on demand; when it can't load, the card says so, keeps the numbers as text and offers Retry.
let CH_DATA={strength:null,body:null};
function updateChartMeta(kind,rows,colLabel,title,summaryText){
  const sumEl=gid(kind==='body'?'bw-summary':'ch-summary'),btn=gid(kind==='body'?'bw-data-btn':'ch-data-btn');
  const ok=!!(rows&&rows.length>=2);
  CH_DATA[kind]=ok?{title,col:colLabel,rows}:null;
  if(sumEl){sumEl.textContent=ok?summaryText:'';sumEl.style.display=ok?'block':'none';}
  if(btn)btn.style.display=ok?'inline-flex':'none';
}
function openChartData(kind){
  const d=CH_DATA[kind];if(!d)return;
  gid('chdata-title').textContent=d.title;
  gid('chdata-col').textContent=d.col;
  gid('chdata-body').innerHTML=d.rows.map(([dt,val])=>'<tr><td>'+esc(dt)+'</td><td>'+esc(val)+'</td></tr>').join('');
  gid('chdata-overlay').style.display='block';gid('chdata-sheet').style.display='flex';
  const sc=gid('chdata-scroll');if(sc)sc.scrollTop=0;
  document.body.style.overflow='hidden';
  modalOpen('chdata-sheet',closeChartData,{keep:['chdata-overlay']});
}
function closeChartData(){
  gid('chdata-overlay').style.display='none';gid('chdata-sheet').style.display='none';
  modalClose('chdata-sheet');if(!MODAL_STACK.length)document.body.style.overflow='';
}
function chartLoadFailed(canvas,one,summary,retry){
  canvas.style.display='none';one.style.display='block';
  one.innerHTML='<div style="font-size:13px;color:var(--txt2)">'+t('chart_load_failed')+'</div>'+(summary?'<div style="font-size:15px;font-weight:600;color:var(--txt);margin-top:6px">'+esc(summary)+'</div>':'')+'<button class="bs" style="margin-top:10px" onclick="'+retry+'()">'+t('chart_retry')+'</button>';
}
function renderBWSection(){
  const latestEl=gid('bw-latest');if(!latestEl)return;
  const sorted=ST.bw;
  latestEl.textContent=sorted.length?sorted[sorted.length-1].w+CFG.unit:'—';
  const canvas=gid('bw-cv'),empty=gid('bw-empty'),one=gid('bw-one');
  if(ST.bwChart){ST.bwChart.destroy();ST.bwChart=null;}
  const win=chWindow(sorted.map(e=>dkDay(e.dk)));rngChips('bw-rng',win.long);
  const inWin=sorted.filter(e=>win.from===null||dkDay(e.dk)>=win.from);
  empty.style.display=sorted.length?'none':'block';
  // One weigh-in (or one in the chosen range) isn't a trend — say what's
  // needed instead of drawing a single dot.
  one.style.display=sorted.length&&inWin.length<2?'block':'none';
  one.textContent=sorted.length>1?t('rng_sparse'):t('bw_one_hint');
  canvas.style.display=inWin.length<2?'none':'block';
  if(inWin.length<2){
    updateChartMeta('body',null);
  }else{
  const fmtV=v=>(Math.round(v*10)/10)+CFG.unit,first=inWin[0],last=inWin[inWin.length-1];
  const diff=Math.round((last.w-first.w)*10)/10,chg=(diff>0?'+':diff<0?'−':'')+fmtV(Math.abs(diff));
  const mLbl=t('bodyweight_title');
  const sum=t('ch_summary_body').replace('{m}',mLbl).replace('{a}',fmtV(first.w)).replace('{da}',dayLabel(dkDay(first.dk),false)).replace('{b}',fmtV(last.w)).replace('{db}',dayLabel(dkDay(last.dk),false)).replace('{c}',chg);
  updateChartMeta('body',inWin.map(e=>[showDate(e.dk,e.date),fmtV(e.w)]),mLbl,mLbl,sum);
  const theme=chartTheme(canvas,140);
  const bwDays=inWin.map(e=>dkDay(e.dk));
  if(typeof Chart==='undefined'){loadLib('chart').then(renderBWSection).catch(()=>chartLoadFailed(canvas,one,inWin.length?t('chart_summary').replace('{a}',inWin[inWin.length-1].w+CFG.unit).replace('{b}',Math.max(...inWin.map(e=>e.w))+CFG.unit):'','renderBWSection'));return;}
  ST.bwChart=new Chart(canvas,{type:'line',data:{datasets:[{label:'Body weight ('+CFG.unit+')',data:inWin.map((e,i)=>({x:bwDays[i],y:e.w})),borderColor:theme.accent,backgroundColor:theme.fill,tension:.35,pointBackgroundColor:theme.accent,pointBorderColor:theme.bg,pointBorderWidth:2,pointRadius:5,pointHoverRadius:7,borderWidth:2.5,fill:true}]},options:{responsive:true,plugins:{legend:{display:false},tooltip:{callbacks:{title:c=>dayLabel(c[0].parsed.x,true),label:c=>c.parsed.y+' '+CFG.unit}}},scales:{y:{beginAtZero:false,grid:{color:theme.grid},ticks:{color:theme.tick,callback:v=>(Math.round(v*10)/10)+CFG.unit,font:{size:11}}},x:timeAxis(win.from===null?bwDays:[win.from,win.to],theme.tick)}}});
  }
  const BWCAP=8,bwOrdered=sorted.slice().reverse(),bwShown=ST.bwAll?bwOrdered:bwOrdered.slice(0,BWCAP);
  gid('bw-list').innerHTML=bwShown.map(e=>{
    const extras=[e.waist?'Waist '+e.waist+'cm':null,e.arms?'Arms '+e.arms+'cm':null].filter(Boolean).join(' · ');
    return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bdr)"><div><div style="font-size:13px;font-weight:600;color:var(--txt)">'+esc(e.w)+CFG.unit+'</div><div style="font-size:11px;color:var(--txt2);margin-top:2px">'+esc(showDate(e.dk,e.date))+(extras?' · '+esc(extras):'')+'</div></div><button class="bg" onclick="deleteBWLog('+jsArg(e.dk)+')" aria-label="'+esc(t('aria_delete_entry'))+'"><i class="ti ti-trash" aria-hidden="true"></i></button></div>';
  }).join('')+moreBtn(bwOrdered.length,BWCAP,ST.bwAll,'toggleBwAll()');
}
function deleteBWLog(dk){
  if(!confirm(t('cl_delete_bw')))return;
  ST.bw=ST.bw.filter(e=>e.dk!==dk);saveData();syncBW();renderBWSection();
}
function chartTheme(canvas,h){
  const cs=window.getComputedStyle(document.documentElement);
  const accent=cs.getPropertyValue('--accent').trim()||'#153F29';
  const accent2=cs.getPropertyValue('--accent-2').trim()||accent;
  const grid=cs.getPropertyValue('--bdr').trim()||'#e0e0e0';
  const tick=cs.getPropertyValue('--txt2').trim()||'#666';
  const forge=cs.getPropertyValue('--brand-forge').trim()||'#946F17';
  const bg=cs.getPropertyValue('--bg').trim()||'#fff';
  const fill=canvas.getContext('2d').createLinearGradient(0,0,0,h);
  fill.addColorStop(0,accent+'55');fill.addColorStop(1,accent+'00');
  return{accent,accent2,grid,tick,forge,bg,fill};
}
function drawChart(){
  const name=gid('ch-sel').value,metric=(gid('ch-metric')&&gid('ch-metric').value)||'w',one=gid('ch-one'),canvas=gid('ch-cv');
  if(ST.chart){ST.chart.destroy();ST.chart=null;}
  // Nothing logged yet: no pickers, no empty axes — one card pointing at Train.
  const has=!!name;
  gid('ch-start').style.display=has?'none':'block';gid('ch-has').style.display=has?'block':'none';
  if(!has){updateChartMeta('strength',null);return;}
  // Keyed by day, not pushed per session: ST.history is only ever appended, so
  // a back-dated/edited session would otherwise plot out of order, and two
  // sessions of this lift on one day would land on the same x. Volume sums
  // within a day; max weight / est. 1RM take the day's best.
  const noVol=metric==='v'&&!!(exerciseMeta(name)||{}).holdSecs; // a hold's r is seconds
  const byDay={};ST.history.forEach(h=>{
    const ex=(h.exercises||[]).find(e=>e.name===name);if(!ex||noVol)return;
    const ws=(ex.sets||[]).filter(s=>s.done&&s.t!=='w'&&s.w>0);if(!ws.length)return;
    const dk=h.dk||dkey(new Date(h.date));if(!dk)return;
    let y;
    if(metric==='v')y=ws.reduce((a,s)=>a+s.w*s.r,0);
    else if(metric==='e')y=Math.max(...ws.map(s=>e1rm(s.w,s.r)));
    else y=Math.max(...ws.map(s=>s.w));
    if(metric==='e'&&!y)return;
    byDay[dk]=byDay[dk]===undefined?y:(metric==='v'?byDay[dk]+y:Math.max(byDay[dk],y));
  });
  const all=Object.keys(byDay).sort().map(dk=>({day:dkDay(dk),w:byDay[dk]}));
  // Waypoints come from the full history, so a range that starts mid-climb
  // doesn't flag its first point as a new best.
  let runningMax=-Infinity;
  const wpAll=all.map(p=>{const wp=p.w>runningMax;if(wp)runningMax=p.w;return wp;});
  const win=chWindow(all.map(p=>p.day));rngChips('ch-rng',win.long);
  const pts=all.filter(p=>win.from===null||p.day>=win.from),isWaypoint=wpAll.slice(all.length-pts.length);
  if(pts.length<2){
    updateChartMeta('strength',null);
    canvas.style.display='none';one.style.display='block';
    // A single logged day is a starting point, not a line — a lone dot on
    // invented axes says nothing, so show the number and when it was set.
    const p=all[0],mEl=gid('ch-metric'),mLbl=mEl.options[mEl.selectedIndex].text;
    one.innerHTML=all.length!==1?'<div style="font-size:13px;color:var(--txt2)">'+t(all.length?'rng_sparse':'ch_no_pts')+'</div>':'<div style="font-size:12px;font-weight:600;color:var(--txt2)">'+t('ch_one_label')+'</div><div style="font-family:var(--font-display);font-size:34px;font-weight:800;letter-spacing:-.02em;color:var(--accent);margin-top:4px">'+(metric==='v'?fmtVol(p.w,CFG.unit):(Math.round(p.w*10)/10)+CFG.unit)+'</div><div style="font-size:12px;color:var(--txt2);margin-top:2px">'+esc(mLbl)+' · '+dayLabel(p.day,true)+'</div><div style="font-size:13px;color:var(--txt2);margin-top:12px">'+t('ch_one_hint')+'</div>';
    return;
  }
  const mEl=gid('ch-metric'),mLbl=mEl.options[mEl.selectedIndex].text;
  const fmtV=v=>metric==='v'?Math.round(v).toLocaleString('en-US')+' '+CFG.unit:(Math.round(v*10)/10)+CFG.unit;
  const firstPt=pts[0],lastPt=pts[pts.length-1];
  const diff=metric==='v'?Math.round(lastPt.w)-Math.round(firstPt.w):Math.round((lastPt.w-firstPt.w)*10)/10;
  const chg=(diff>0?'+':diff<0?'−':'')+fmtV(Math.abs(diff));
  const sum=t('ch_summary_line').replace('{m}',mLbl).replace('{a}',fmtV(firstPt.w)).replace('{da}',dayLabel(firstPt.day,false)).replace('{b}',fmtV(lastPt.w)).replace('{db}',dayLabel(lastPt.day,false)).replace('{c}',chg);
  updateChartMeta('strength',pts.map(p=>[dayLabel(p.day,true),fmtV(p.w)]),mLbl,exDisplayName(name)+' · '+mLbl,sum);
  canvas.style.display='block';one.style.display='none';
  const theme=chartTheme(canvas,180);
  const label=(metric==='v'?'Volume':metric==='e'?'Est. 1RM':'Max weight')+' ('+CFG.unit+')';
  // "Elevation profile" signature: waypoint-flag styling on every point that
  // set a new best at the time, like flags along a trail's ascent — a
  // running max over pts, not just today's PR list, so old peaks stay marked.
  const first=all.length-pts.length===0;
  const pointRadius=isWaypoint.map((wp,i)=>i===0&&first?5:wp?8:4);
  const pointColor=isWaypoint.map((wp,i)=>(i>0||!first)&&wp?theme.forge:theme.accent);
  if(typeof Chart==='undefined'){loadLib('chart').then(drawChart).catch(()=>chartLoadFailed(canvas,one,t('chart_summary').replace('{a}',pts[pts.length-1].w+CFG.unit).replace('{b}',Math.max(...pts.map(p=>p.w))+CFG.unit),'drawChart'));return;}
  ST.chart=new Chart(canvas,{type:'line',data:{datasets:[{label,data:pts.map(p=>({x:p.day,y:p.w})),borderColor:theme.accent,backgroundColor:theme.fill,tension:.35,pointBackgroundColor:pointColor,pointBorderColor:theme.bg,pointBorderWidth:2,pointRadius,pointHoverRadius:pointRadius.map(r=>r+2),borderWidth:2.5,fill:true}]},options:{responsive:true,plugins:{legend:{display:false},tooltip:{callbacks:{title:c=>dayLabel(c[0].parsed.x,true),label:c=>c.parsed.y+' '+CFG.unit+(isWaypoint[c.dataIndex]&&(c.dataIndex>0||!first)?' — '+t('chart_waypoint'):'')}}},scales:{y:{beginAtZero:false,grid:{color:theme.grid},ticks:{color:theme.tick,callback:v=>(Math.round(v*10)/10)+CFG.unit,font:{size:11}}},x:timeAxis(win.from===null?pts.map(p=>p.day):[win.from,win.to],theme.tick)}}});
}
function prCard(k){const pr=ST.prs[k];const ex=exerciseMeta(k);const isBW=ex&&ex.note==='bodyweight';const sub='×'+(ex&&ex.holdSecs?t('wk_held').replace('{t}',fmt(pr.r)):t('wk_reps').replace('{n}',pr.r))+(pr.w>0&&!(ex&&ex.holdSecs)&&e1rm(pr.w,pr.r)>0?' · ~'+e1rm(pr.w,pr.r)+CFG.unit+' 1RM':'');return'<div class="card" data-ex="'+esc(k)+'" role="button" tabindex="0" onclick="showPRHistory('+jsArg(k)+')" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:10px;padding:16px 16px;margin-bottom:8px;border-radius:16px"><div style="min-width:0"><div style="font-family:var(--font-display);font-size:15px;font-weight:800;text-transform:uppercase;letter-spacing:-.01em;color:var(--txt)">'+esc(exDisplayName(k))+'</div><div style="font-size:11px;color:var(--txt2);margin-top:4px">'+esc(showDate(null,pr.date))+'</div></div><div style="display:flex;align-items:center;gap:11px;flex-shrink:0"><div style="text-align:right"><div style="font-family:var(--font-display);font-size:20px;font-weight:800;letter-spacing:-.02em;color:var(--accent)">'+(isBW?bwWeightLabel(pr.w):pr.w+CFG.unit)+'</div><div style="font-size:11px;color:var(--txt2);font-family:var(--font-mono)">'+sub+'</div></div><i class="ti ti-flag" style="color:var(--accent);font-size:19px" aria-hidden="true"></i></div></div>';}
function showPRGroup(mg){
  const list=Object.keys(ST.prs).sort((a,b)=>exDisplayName(a).localeCompare(exDisplayName(b),CFG.lang||'en')).filter(k=>((exerciseMeta(k)&&exerciseMeta(k).mg)||'other')===mg);
  if(!list.length)return;
  ST.prGroupMg=mg;
  gid('prgrp-title').textContent=humanizeMG(mg);
  gid('prgrp-list').innerHTML=list.map(prCard).join('');
  gid('prgrp-overlay').style.display='block';gid('prgrp-sheet').style.display='flex';gid('prgrp-scroll').scrollTop=0;document.body.style.overflow='hidden';
  modalOpen('prgrp-sheet',closePRGroup,{keep:['prgrp-overlay']});
}
function closePRGroup(){ST.prGroupMg=null;gid('prgrp-overlay').style.display='none';gid('prgrp-sheet').style.display='none';modalClose('prgrp-sheet');if(!MODAL_STACK.length)document.body.style.overflow='';}
function renderPRs(){const el=gid('pr-list'),keys=Object.keys(ST.prs);el.classList.toggle('pr-grid',keys.length>0);if(!keys.length){el.innerHTML='<div style="text-align:center;padding:2.5rem 1rem;font-size:13px;color:var(--txt2)">'+t('cl_no_prs')+'</div>';return;}const grp={};keys.sort().forEach(k=>{const ex=exerciseMeta(k);const mg=(ex&&ex.mg)||'other';(grp[mg]=grp[mg]||[]).push(k);});const order=MG_LIST.filter(mg=>grp[mg]).concat(Object.keys(grp).filter(mg=>MG_LIST.indexOf(mg)<0).sort());el.innerHTML=order.map(mg=>{const list=grp[mg];const top=list.reduce((a,b)=>{const x=ST.prs[a],y=ST.prs[b];return(y.w>x.w||(y.w===x.w&&y.r>x.r))?b:a;});const tex=exerciseMeta(top),tw=(tex&&tex.note==='bodyweight')?bwWeightLabel(ST.prs[top].w):ST.prs[top].w+CFG.unit;const gName=humanizeMG(mg);const aria=t('aria_pr_tile').replace('{g}',gName).replace('{n}',list.length).replace('{w}',tw);return'<button class="pr-tile" onclick="showPRGroup('+jsArg(mg)+')" aria-label="'+esc(aria)+'"><div style="min-width:0;flex:1"><div class="pr-tile-t">'+esc(gName)+'</div><div class="pr-tile-w">'+esc(tw)+'</div></div><span class="pr-tile-n">'+list.length+'</span></button>';}).join('');}
function prHistoryFor(name){
  const events=[];let best=null;
  chronologicalHistory().forEach(({h})=>{
    (h.exercises||[]).filter(e=>e.name===name).forEach(ex=>{(ex.sets||[]).forEach(s=>{
      if(prBeats(name,s,best)){best={w:s.w,r:s.r};events.push({date:h.date,w:s.w,r:s.r});}
    });});
  });
  return events;
}
function showPRHistory(name){
  const meta=exerciseMeta(name);const isBW=!!(meta&&meta.note==='bodyweight');const isHold=!!(meta&&meta.holdSecs);
  const events=prHistoryFor(name);
  const fromGrp=(gid('prgrp-sheet')&&getComputedStyle(gid('prgrp-sheet')).display!=='none')?ST.prGroupMg:null;
  if(fromGrp){const scrollTop=gid('prgrp-scroll')?gid('prgrp-scroll').scrollTop:0;closePRGroup();ST.prHistFromGroup={mg:fromGrp,name,scrollTop};}else{ST.prHistFromGroup=null;}
  gid('exinfo-name').textContent=t('pr_history_of').replace('{name}',()=>exDisplayName(name));
  gid('exinfo-pic').innerHTML='';
  gid('exinfo-list').innerHTML=events.length?events.slice().reverse().map(e=>'<li style="font-size:15px;color:var(--txt);line-height:1.6;margin-bottom:2px">'+esc(showDate(null,e.date))+' \u2014 '+(isBW?bwWeightLabel(e.w):e.w+CFG.unit)+' \u00d7 '+(isHold?t('wk_held').replace('{t}',fmt(e.r)):e.r)+'</li>').join(''):'<li style="font-size:13px;color:var(--txt2)">'+t('cl_no_pr_hist')+'</li>';
  gid('exinfo-overlay').style.display='block';gid('exinfo-sheet').style.display='flex';gid('exinfo-scroll').scrollTop=0;document.body.style.overflow='hidden';
  modalOpen('exinfo-sheet',closeExInfoSheet,{keep:['exinfo-overlay']});
}
function closeExInfoSheet(){
  const from=ST.prHistFromGroup;ST.prHistFromGroup=null;
  closeExInfo();
  if(!from)return;
  // Back to the group sheet, on the card that was opened.
  showPRGroup(from.mg);
  const sc=gid('prgrp-scroll');if(sc&&from.scrollTop)sc.scrollTop=from.scrollTop;
  const card=Array.prototype.find.call(document.querySelectorAll('#prgrp-list [role="button"]'),c=>c.getAttribute('data-ex')===from.name);
  if(card)card.focus({preventScroll:true});
}
function openDataSettings(){initExport();renderBackupStatus();ss('setdata');}
// Month names for the report picker follow the app language (the PDF body stays English).
function monthLabel(i){return new Date(2000,i,1).toLocaleDateString(locTag(),{month:'long'});}
function initExport(){const ms=gid('ex-mo'),ys=gid('ex-yr');if(ms.options.length){[...ms.options].forEach((o,i)=>{o.textContent=monthLabel(i);});return;}MN.forEach((m,i)=>{const o=document.createElement('option');o.value=String(i+1).padStart(2,'0');o.textContent=monthLabel(i);ms.appendChild(o);});const now=new Date();ms.value=String(now.getMonth()+1).padStart(2,'0');for(let y=now.getFullYear();y>=now.getFullYear()-3;y--){const o=document.createElement('option');o.value=y;o.textContent=y;ys.appendChild(o);}}
function hRGB(h){return[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];}
async function genPDF(){
  const month=gid('ex-mo').value,year=gid('ex-yr').value,mk=year+'-'+month;
  const sessions=chronologicalHistory().map(x=>x.h).filter(h=>h.mk===mk),st=gid('ex-st');
  if(!sessions.length){st.textContent=t('cl_pdf_none').replace('{m}',new Date(+year,parseInt(month)-1,1).toLocaleDateString(locTag(),{year:'numeric',month:'long'}));return;}
  st.textContent=t('cl_generating');
  try{await loadLib('jspdf');}catch(e){st.textContent=t('lib_failed');return;}
  const{jsPDF}=window.jspdf;const doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
  const W=210,pd=16,cW=W-pd*2;let y=pd;const mName=MN[parseInt(month)-1];
  const acRGB=[47,107,79];
  doc.setFillColor(acRGB[0],acRGB[1],acRGB[2]);doc.rect(0,0,W,30,'F');
  doc.setTextColor(255,255,255);doc.setFontSize(20);doc.setFont('helvetica','bold');doc.text('GainPath - Workout Report',pd,14);
  doc.setFontSize(11);doc.setFont('helvetica','normal');doc.text(mName+' '+year+(CFG.name?'  '+CFG.name:''),pd,23);
  doc.setTextColor(205,225,215);doc.setFontSize(9);doc.text('Generated '+new Date().toLocaleDateString(),W-pd,23,{align:'right'});y=40;
  const setTotals=sessions.reduce((a,h)=>{const sc=sessionSetCounts(h);return{work:a.work+sc.work,wu:a.wu+sc.wu};},{work:0,wu:0});
  const prTM=Object.entries(ST.prs).filter(([,v])=>{if(!v.date)return false;try{const d=new Date(v.date);return d.getFullYear()==year&&String(d.getMonth()+1).padStart(2,'0')===month;}catch(e){return false;}});
  const stats=[{l:'Sessions',v:sessions.length,c:acRGB},{l:setTotals.wu?'Work sets (+'+setTotals.wu+' WU)':'Total sets',v:setTotals.work,c:[47,107,79]},{l:'New PRs',v:prTM.length,c:[148,111,23]},{l:'Wk streak',v:streak(),c:[148,111,23]}];
  const bW=(cW-9)/4;stats.forEach((s,i)=>{const bx=pd+i*(bW+3);doc.setFillColor(s.c[0],s.c[1],s.c[2]);doc.roundedRect(bx,y,bW,22,3,3,'F');doc.setTextColor(255,255,255);doc.setFontSize(20);doc.setFont('helvetica','bold');doc.text(String(s.v),bx+bW/2,y+13,{align:'center'});doc.setFontSize(8);doc.setFont('helvetica','normal');doc.text(s.l,bx+bW/2,y+19,{align:'center'});});y+=30;
  doc.setTextColor(30,30,50);doc.setFontSize(11);doc.setFont('helvetica','bold');doc.text('Training calendar',pd,y);y+=5;
  const dow=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],cW7=cW/7,cH=10;
  dow.forEach((d,i)=>{doc.setFillColor(220,228,245);doc.rect(pd+i*cW7,y,cW7,5,'F');doc.setTextColor(60,80,140);doc.setFontSize(7);doc.setFont('helvetica','bold');doc.text(d,pd+i*cW7+cW7/2,y+3.8,{align:'center'});});y+=5;
  const fd=new Date(parseInt(year),parseInt(month)-1,1),dim=new Date(parseInt(year),parseInt(month),0).getDate();
  const sbd={};sessions.forEach(h=>{sbd[h.dk]=(sbd[h.dk]||[]).concat(h);});
  let col=fd.getDay(),row=0;
  for(let d=1;d<=dim;d++){const dk=year+'-'+month+'-'+String(d).padStart(2,'0'),cx=pd+col*cW7,cy=y+row*cH,ds=sbd[dk]||[];
    if(ds.length){const rgb=hRGB(DC[ds[0].day]||'#4A6FA5');doc.setFillColor(rgb[0],rgb[1],rgb[2]);doc.roundedRect(cx+.5,cy+.5,cW7-1,cH-1,2,2,'F');doc.setTextColor(255,255,255);doc.setFontSize(8);doc.setFont('helvetica','bold');doc.text(String(d),cx+cW7/2,cy+4.5,{align:'center'});doc.setFontSize(6);doc.setFont('helvetica','normal');doc.text(getDayName(ds[0].day).slice(0,4),cx+cW7/2,cy+7.8,{align:'center'});}
    else{doc.setFillColor(245,246,250);doc.roundedRect(cx+.5,cy+.5,cW7-1,cH-1,2,2,'F');doc.setTextColor(160,160,175);doc.setFontSize(8);doc.setFont('helvetica','normal');doc.text(String(d),cx+cW7/2,cy+6.5,{align:'center'});}
    col++;if(col===7){col=0;row++;}
  }y+=(row+1)*cH+10;
  const dt={};sessions.forEach(h=>{dt[h.day]=(dt[h.day]||0)+1;});const dte=Object.entries(dt);
  if(dte.length){doc.setTextColor(30,30,50);doc.setFontSize(11);doc.setFont('helvetica','bold');doc.text('Sessions by type',pd,y);y+=6;const maxV=Math.max(...dte.map(([,v])=>v)),bmH=36,bW2=20,bG=8,totalW=dte.length*(bW2+bG)-bG;let bx=pd+(cW-totalW)/2;dte.forEach(([k,cnt])=>{const bh=Math.max(4,(cnt/maxV)*bmH),rgb=hRGB(DC[k]||'#4A6FA5');doc.setFillColor(rgb[0],rgb[1],rgb[2]);doc.roundedRect(bx,y+bmH-bh,bW2,bh,2,2,'F');doc.setTextColor(rgb[0],rgb[1],rgb[2]);doc.setFontSize(9);doc.setFont('helvetica','bold');doc.text(String(cnt),bx+bW2/2,y+bmH-bh-2,{align:'center'});doc.setTextColor(80,90,110);doc.setFontSize(7);doc.setFont('helvetica','normal');doc.text(getDayName(k).slice(0,5),bx+bW2/2,y+bmH+5,{align:'center'});bx+=bW2+bG;});y+=bmH+14;}
  const gains=[];allExNames().forEach(name=>{const ms2=sessions.filter(h=>(h.exercises||[]).find(e=>e.name===name&&(e.sets||[]).some(s=>s.done&&s.w>0)));if(ms2.length>=2){const f=(ms2[0].exercises||[]).find(e=>e.name===name),l=(ms2[ms2.length-1].exercises||[]).find(e=>e.name===name);if(f&&l){const fw=Math.max(...f.sets.filter(s=>s.done&&s.w>0).map(s=>s.w)),lw=Math.max(...l.sets.filter(s=>s.done&&s.w>0).map(s=>s.w));if(lw>fw)gains.push({name,from:fw,to:lw,diff:+(lw-fw).toFixed(1)});}}});
  if(gains.length){if(y>220){doc.addPage();y=pd;}doc.setTextColor(30,30,50);doc.setFontSize(11);doc.setFont('helvetica','bold');doc.text('Strength gains this month',pd,y);y+=6;gains.sort((a,b)=>b.diff-a.diff).slice(0,8).forEach(g=>{doc.setFillColor(234,243,222);doc.roundedRect(pd,y,cW,8,2,2,'F');doc.setTextColor(39,80,10);doc.setFontSize(8.5);doc.setFont('helvetica','bold');const lbl=g.name.length>32?g.name.slice(0,30)+'...':g.name;doc.text(lbl,pd+3,y+5.5);doc.setTextColor(15,110,86);doc.text('+'+g.diff+' '+CFG.unit+'  ('+g.from+'->'+g.to+' '+CFG.unit+')',W-pd-3,y+5.5,{align:'right'});y+=10;});y+=4;}
  if(prTM.length){if(y>235){doc.addPage();y=pd;}doc.setTextColor(30,30,50);doc.setFontSize(11);doc.setFont('helvetica','bold');doc.text('New personal records',pd,y);y+=6;prTM.forEach(([name,pr])=>{doc.setFillColor(250,238,218);doc.roundedRect(pd,y,cW,8,2,2,'F');doc.setTextColor(99,56,6);doc.setFontSize(8.5);doc.setFont('helvetica','bold');const lbl=name.length>34?name.slice(0,32)+'...':name;doc.text('* '+lbl,pd+3,y+5.5);doc.setFont('helvetica','normal');const prEx=exerciseMeta(name);const prIsBW=prEx&&prEx.note==='bodyweight';doc.text((prIsBW?bwWeightLabel(pr.w):pr.w+CFG.unit)+' x '+(prEx&&prEx.holdSecs?fmt(pr.r)+' held':pr.r+' reps'),W-pd-3,y+5.5,{align:'right'});y+=10;});}
  doc.setDrawColor(220,225,235);doc.setLineWidth(0.3);doc.line(pd,285,W-pd,285);doc.setFontSize(8);doc.setTextColor(160,165,180);doc.setFont('helvetica','normal');doc.text('GainPath Workout Tracker - '+mName+' '+year,W/2,289,{align:'center'});
  doc.save('gainpath-'+mName.toLowerCase()+'-'+year+'.pdf');st.textContent=t('cl_saved');setTimeout(()=>{st.textContent='';},5000);
  track('pdf_generated');
}
