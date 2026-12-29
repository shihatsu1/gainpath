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
// ═══ BODY MEASUREMENTS & APPLE HEALTH TWO-WAY SYNC ═══
const BODY_ENTRY_FIELDS=['w','fat','bmi','lean','waist','arms'];
const BODY_SYNC_FIELDS=['w','fat','bmi','lean','waist','ht'];
const BODY_TYPE_MAP={w:'bodyMass',fat:'bodyFatPercentage',bmi:'bodyMassIndex',lean:'leanBodyMass',waist:'waistCircumference',ht:'height'};
const BODY_FIELD_BY_TYPE={bodyMass:'w',bodyFatPercentage:'fat',bodyMassIndex:'bmi',leanBodyMass:'lean',waistCircumference:'waist',height:'ht'};
const HK_BODY_KEY='gp_hk_body';
let BW_FORM_ORIG=null,BW_BMI_AUTO=false,BW_W_TOUCHED=false,BODY_SYNC_ENABLE=false,BODY_SYNC_PROMISE=null,BODY_SYNC_RUNNING=false,BODY_SYNC_AGAIN=false;

function bodyRound1(v){return Math.round(v*10)/10;}
function bodyToKg(v,unit){return(unit||CFG.unit)==='lbs'?v/LB_PER_KG:v;}
function bodyFromKg(kg,unit){return bodyRound1((unit||CFG.unit)==='lbs'?kg*LB_PER_KG:kg);}
function bodyValueClose(field,a,b,unit){
  if(typeof a!=='number'||typeof b!=='number'||!isFinite(a)||!isFinite(b))return false;
  if(field==='w'||field==='lean')return Math.abs(bodyToKg(a,unit)-bodyToKg(b,unit))<=0.05;
  return Math.abs(a-b)<=0.05;
}
function bodyHasAnyValue(e){
  return !!e&&BODY_ENTRY_FIELDS.some(k=>typeof e[k]==='number'&&isFinite(e[k])&&e[k]>0);
}
function bodyDateLabel(dk){
  return new Date(dk+'T00:00:00').toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});
}
function bodySampleTime(dk,atMs,nowMs){
  const now=typeof nowMs==='number'&&isFinite(nowMs)?nowMs:Date.now();
  const todayDk=dkey(new Date(now));
  let t;
  if(dk===todayDk)t=(typeof atMs==='number'&&isFinite(atMs)&&atMs>0)?atMs:now;
  else{const d=new Date(dk+'T12:00:00');t=isNaN(d)?now:d.getTime();}
  return Math.min(t,now);
}
function loadHKBodyState(){
  let raw=null;try{raw=localStorage.getItem(HK_BODY_KEY);}catch(e){}
  const def={anchors:{},tombstones:{},deletedOwn:{},htMeta:null,emptyRead:false,writeDenied:false,rescan:false};
  if(!raw)return def;
  try{
    const p=JSON.parse(raw);if(!isPlainObj(p))return def;
    return{
      anchors:isPlainObj(p.anchors)?p.anchors:{},
      tombstones:isPlainObj(p.tombstones)?p.tombstones:{},
      deletedOwn:isPlainObj(p.deletedOwn)?p.deletedOwn:{},
      htMeta:isPlainObj(p.htMeta)?p.htMeta:null,
      emptyRead:!!p.emptyRead,
      writeDenied:!!p.writeDenied,
      rescan:!!p.rescan
    };
  }catch(e){return def;}
}
function saveHKBodyState(st){
  try{lsSave(HK_BODY_KEY,JSON.stringify(st));return true;}catch(e){return false;}
}
function ensureEntryMeta(e){
  if(!isPlainObj(e.src))e.src={};
  if(!isPlainObj(e.at))e.at={};
  if(!isPlainObj(e.uuid))e.uuid={};
}
function setEntryFieldMeta(e,field,val,src,at,uuid){
  ensureEntryMeta(e);
  e[field]=val;
  e.src[field]=src;
  if(typeof at==='number'&&isFinite(at))e.at[field]=at;else delete e.at[field];
  if(uuid)e.uuid[field]=uuid;else delete e.uuid[field];
}
function deleteEntryFieldValue(e,field){
  delete e[field];
  if(e.src)delete e.src[field];
  if(e.at)delete e.at[field];
  if(e.uuid)delete e.uuid[field];
}
const BODY_TOMBSTONE_CAP=50;
function addBodyTombstone(hkState,field,dk,uuids,nowMs){
  const key=field+':'+dk;
  const prev=hkState.tombstones[key];
  const list=prev&&Array.isArray(prev.uuids)?prev.uuids.filter(u=>typeof u==='string'&&u):[];
  (uuids||[]).forEach(u=>{
    if(typeof u!=='string'||!u)return;
    const idx=list.indexOf(u);if(idx>=0)list.splice(idx,1);
    list.push(u);
  });
  const capped=list.length>BODY_TOMBSTONE_CAP?list.slice(list.length-BODY_TOMBSTONE_CAP):list;
  hkState.tombstones[key]={uuids:capped,at:nowMs||Date.now()};
  delete hkState.deletedOwn[key];
}
function captureBodyBase(bw,cfg,field){
  const baseKey=field==='w'?'bwBase':(field==='fat'?'bfBase':null);
  if(!baseKey)return false;
  if(latestBWField(bw,field)!==null)return false;
  if(cfg[baseKey]!==undefined)return false;
  const cur=field==='w'?cfg.bw:cfg.bf;
  if(field==='w'){
    if(typeof cur==='number'&&isFinite(cur)&&cur>0){cfg.bwBase=cur;return true;}
  }else if(cur===null||(typeof cur==='number'&&isFinite(cur)&&cur>0)){
    cfg.bfBase=cur;return true;
  }
  return false;
}
function recomputeCalcBMI(e,htCm,unit,nowMs){
  if(!e||!e.src||e.src.bmi!=='calc')return false;
  const w=(typeof e.w==='number'&&isFinite(e.w)&&e.w>0)?e.w:null;
  const ht=(typeof htCm==='number'&&isFinite(htCm)&&htCm>0)?htCm:null;
  const next=calcBMI(w,ht,unit);
  if(next===null){deleteEntryFieldValue(e,'bmi');return true;}
  if(e.bmi!==next){setEntryFieldMeta(e,'bmi',next,'calc',nowMs,null);return true;}
  return false;
}
function affectedDeletedBodyDays(bw,hkState,deletedUuids){
  const delSet=new Set(Array.isArray(deletedUuids)?deletedUuids.filter(Boolean):[]);
  if(!delSet.size)return[];
  const seen=new Set(),out=[];
  const add=(field,dk)=>{if(!field||!dk)return;const k=field+':'+dk;if(!seen.has(k)){seen.add(k);out.push({field,dk});}};
  const hm=hkState&&hkState.htMeta;
  if(hm&&hm.uuid&&delSet.has(hm.uuid)){
    const hdk=hm.dk||(typeof hm.at==='number'&&isFinite(hm.at)?dkey(new Date(hm.at)):null);
    add('ht',hdk);
  }
  (bw||[]).forEach(e=>{
    if(!e||!e.dk||!e.src||!e.uuid)return;
    BODY_ENTRY_FIELDS.forEach(f=>{
      if(e.src[f]==='hk'&&e.uuid[f]&&delSet.has(e.uuid[f]))add(f,e.dk);
    });
  });
  return out;
}
function buildBodyPush(field,dk,val,atMs,unit,nowMs,isCalc){
  const type=BODY_TYPE_MAP[field];if(!type)return null;
  if(typeof val!=='number'||!isFinite(val)||val<=0)return null;
  const now=typeof nowMs==='number'&&isFinite(nowMs)?nowMs:Date.now();
  if(!dk||dk>dkey(new Date(now)))return null;
  const sendVal=(field==='w'||field==='lean')?Math.round(bodyToKg(val,unit)*1000)/1000:val;
  const ver=(typeof atMs==='number'&&isFinite(atMs)&&atMs>0)?Math.round(atMs):1;
  const out={
    type,
    field,
    dk,
    value:sendVal,
    at:Math.round(bodySampleTime(dk,atMs,now)),
    ver,
    syncId:'gp-body-'+type+'-'+dk
  };
  if(field==='bmi'&&isCalc)out.isCalc=true;
  return out;
}
// Pure: apply a HealthKit delta to cloned/passed bw, cfg, hkState.
// Returns { changed, cfgChanged, pushesNeeded } without touching DOM or storage.
function applyHealthBodyDelta(bw,cfg,hkState,delta,unit,nowMs){
  const now=typeof nowMs==='number'&&isFinite(nowMs)?nowMs:Date.now();
  const u=unit||cfg.unit||'kg';
  const nextBW=(bw||[]).map(e=>JSON.parse(JSON.stringify(e)));
  const nextCfg=Object.assign({},cfg);
  const nextHK=JSON.parse(JSON.stringify(hkState||{anchors:{},tombstones:{},deletedOwn:{},htMeta:null}));
  nextHK.anchors=nextHK.anchors||{};nextHK.tombstones=nextHK.tombstones||{};nextHK.deletedOwn=nextHK.deletedOwn||{};
  let changed=false,cfgChanged=false;

  const findOrCreate=dk=>{
    let e=nextBW.find(x=>x.dk===dk);
    if(!e){e={dk,date:bodyDateLabel(dk),w:null,waist:null,arms:null};nextBW.push(e);}
    return e;
  };
  const normIncoming=(field,val)=>{
    if(typeof val!=='number'||!isFinite(val)||val<=0)return null;
    if(field==='w'||field==='lean')return bodyFromKg(val,u);
    return bodyRound1(val);
  };
  const isTombstoned=(field,dk,uuid)=>{
    const tb=nextHK.tombstones[field+':'+dk];
    if(!tb||!Array.isArray(tb.uuids))return false;
    return !!uuid&&tb.uuids.includes(uuid);
  };

  // 1. Deletions in Health: remove value ONLY if that exact sample supplied it.
  const delSet=new Set((delta&&Array.isArray(delta.deletedUuids))?delta.deletedUuids.filter(Boolean):[]);
  if(delSet.size){
    if(nextHK.htMeta&&nextHK.htMeta.uuid&&delSet.has(nextHK.htMeta.uuid)){
      nextCfg.ht=null;nextHK.htMeta=null;changed=true;cfgChanged=true;
    }
    for(let i=nextBW.length-1;i>=0;i--){
      const e=nextBW[i];
      if(!e||!e.uuid||!e.src)continue;
      BODY_ENTRY_FIELDS.forEach(f=>{
        if(e.src[f]==='hk'&&e.uuid[f]&&delSet.has(e.uuid[f])){
          deleteEntryFieldValue(e,f);
          if(f==='w')recomputeCalcBMI(e,nextCfg.ht,u,now);
          changed=true;
        }
      });
      if(!bodyHasAnyValue(e)){nextBW.splice(i,1);changed=true;}
    }
  }

  // 2. Our own samples deleted in Health app: keep GainPath value, don't re-push until edited.
  ((delta&&delta.ownDeletedKeys)||[]).forEach(k=>{
    if(k&&k.field&&k.dk){nextHK.deletedOwn[k.field+':'+k.dk]=now;changed=true;}
  });

  // 3. Apply foreign updates (and next-newest replacements after a Health deletion).
  const applyForeign=item=>{
    if(!item||!item.field||!item.dk||!BODY_SYNC_FIELDS.includes(item.field))return;
    const f=item.field,dk=item.dk,uuid=item.uuid||null,at=typeof item.at==='number'&&isFinite(item.at)?item.at:now;
    const val=normIncoming(f,item.value);if(val===null)return;
    if(isTombstoned(f,dk,uuid))return;
    if(f==='ht'){
      const cur=nextCfg.ht,meta=nextHK.htMeta;
      const empty=!(typeof cur==='number'&&isFinite(cur)&&cur>0);
      if(empty){
        nextCfg.ht=val;nextHK.htMeta={src:'hk',at,uuid,dk};changed=true;cfgChanged=true;
      }else if(meta&&(typeof meta.at==='number'||meta.src==='hk')){
        const hkNoAt=meta.src==='hk'&&typeof meta.at!=='number';
        if(hkNoAt||(at>meta.at&&(!bodyValueClose('ht',cur,val,u)||meta.src==='hk'))){
          if(hkNoAt||!bodyValueClose('ht',cur,val,u)||meta.uuid!==uuid){
            nextCfg.ht=val;nextHK.htMeta={src:'hk',at,uuid,dk};changed=true;cfgChanged=true;
          }
        }
      }
      // Old CFG.ht without htMeta counts as user's own -> never overwritten.
      return;
    }
    const e=findOrCreate(dk);
    const cur=e[f],curSrc=e.src&&e.src[f],curAt=e.at&&e.at[f];
    const empty=!(typeof cur==='number'&&isFinite(cur)&&cur>0);
    if(empty){
      if(captureBodyBase(nextBW,nextCfg,f))cfgChanged=true;
      setEntryFieldMeta(e,f,val,'hk',at,uuid);
      if(f==='w')recomputeCalcBMI(e,nextCfg.ht,u,now);
      changed=true;
    }else if(typeof curAt==='number'||curSrc==='hk'||(f==='w'&&isSetupWeight(nextBW,e))){
      const isSetup=f==='w'&&isSetupWeight(nextBW,e);
      const hkNoAt=curSrc==='hk'&&typeof curAt!=='number';
      if(isSetup||hkNoAt||(at>curAt&&(!bodyValueClose(f,cur,val,u)||curSrc==='hk'))){
        if(isSetup||hkNoAt||!bodyValueClose(f,cur,val,u)||(e.uuid&&e.uuid[f]!==uuid)){
          setEntryFieldMeta(e,f,val,'hk',at,uuid);
          if(f==='w')recomputeCalcBMI(e,nextCfg.ht,u,now);
          changed=true;
        }
      }
    }
    // Old entry without at counts as user's own -> never overwritten.
  };
  ((delta&&delta.replacements)||[]).forEach(applyForeign);
  ((delta&&delta.updates)||[]).forEach(applyForeign);

  // After a full rescan, a restored 'hk' value without uuid is removed only if Health
  // returned at least one foreign sample of that type (so reading works) but none for that day.
  if(delta&&delta.rescan){
    const seenTypes=new Set(),seenKeys=new Set();
    const markSeen=item=>{if(item&&item.field&&item.dk){seenTypes.add(item.field);seenKeys.add(item.field+':'+item.dk);}};
    ((delta.replacements)||[]).forEach(markSeen);
    ((delta.updates)||[]).forEach(markSeen);
    for(let i=nextBW.length-1;i>=0;i--){
      const e=nextBW[i];
      if(!e||!e.src)continue;
      BODY_ENTRY_FIELDS.forEach(f=>{
        const hasUuid=!!(e.uuid&&e.uuid[f]);
        if(e.src[f]==='hk'&&!hasUuid&&seenTypes.has(f)&&!seenKeys.has(f+':'+e.dk)){
          deleteEntryFieldValue(e,f);
          if(f==='w')recomputeCalcBMI(e,nextCfg.ht,u,now);
          changed=true;
        }
      });
      if(!bodyHasAnyValue(e)){nextBW.splice(i,1);changed=true;}
    }
  }

  // 4. Own samples (post-Reset / reinstall recovery): take back as user's own when day/field is empty.
  // For height, when several of our own come back after a reset, the newest wins.
  const ownHtBest=(delta&&Array.isArray(delta.ownSamples))
    ?delta.ownSamples
      .filter(it=>it&&it.field==='ht'&&it.dk&&!nextHK.tombstones['ht:'+it.dk]&&normIncoming('ht',it.value)!==null)
      .sort((a,b)=>{
        const aa=typeof a.at==='number'&&isFinite(a.at)?a.at:0;
        const ba=typeof b.at==='number'&&isFinite(b.at)?b.at:0;
        return ba-aa||String(b.dk).localeCompare(String(a.dk));
      })[0]:null;
  if(ownHtBest&&!(typeof nextCfg.ht==='number'&&isFinite(nextCfg.ht)&&nextCfg.ht>0)){
    const at=typeof ownHtBest.at==='number'&&isFinite(ownHtBest.at)?ownHtBest.at:now;
    nextCfg.ht=normIncoming('ht',ownHtBest.value);
    nextHK.htMeta={src:'me',at};
    changed=true;cfgChanged=true;
  }
  ((delta&&delta.ownSamples)||[]).forEach(item=>{
    if(!item||!item.field||!item.dk||!BODY_SYNC_FIELDS.includes(item.field))return;
    const f=item.field,dk=item.dk,at=typeof item.at==='number'&&isFinite(item.at)?item.at:now;
    const val=normIncoming(f,item.value);if(val===null)return;
    if(nextHK.tombstones[f+':'+dk])return;
    if(f==='ht')return;
    const e=nextBW.find(x=>x.dk===dk);
    if(e&&typeof e[f]==='number'&&isFinite(e[f])&&e[f]>0)return;
    if(captureBodyBase(nextBW,nextCfg,f))cfgChanged=true;
    const target=findOrCreate(dk);
    setEntryFieldMeta(target,f,val,'me',at,null);
    changed=true;
  });

  // Sort and mirror CFG.bw & CFG.bf, falling back to remembered base when the last entry is removed.
  nextBW.sort((a,b)=>String(a.dk).localeCompare(String(b.dk)));
  const latestW=latestBWField(nextBW,'w');
  if(latestW!==null){if(latestW!==nextCfg.bw){nextCfg.bw=latestW;cfgChanged=true;}}
  else if(typeof nextCfg.bwBase==='number'&&isFinite(nextCfg.bwBase)&&nextCfg.bwBase>0&&nextCfg.bwBase!==nextCfg.bw){nextCfg.bw=nextCfg.bwBase;cfgChanged=true;}
  const latestBF=latestBWField(nextBW,'fat');
  if(latestBF!==null){if(latestBF!==nextCfg.bf){nextCfg.bf=latestBF;cfgChanged=true;}}
  else if((nextCfg.bfBase===null||(typeof nextCfg.bfBase==='number'&&isFinite(nextCfg.bfBase)&&nextCfg.bfBase>0))&&nextCfg.bfBase!==nextCfg.bf){nextCfg.bf=nextCfg.bfBase;cfgChanged=true;}

  return{bw:nextBW,cfg:nextCfg,hkState:nextHK,changed,cfgChanged};
}
// Pure: list all fields that should be sent from GainPath -> Health.
function collectBodyPushes(bw,cfg,hkState,unit,nowMs,foreignBmiDays){
  const u=unit||cfg.unit||'kg';
  const now=typeof nowMs==='number'&&isFinite(nowMs)?nowMs:Date.now();
  const todayDk=dkey(new Date(now));
  const hk=hkState||{deletedOwn:{},htMeta:null};
  const delOwn=hk.deletedOwn||{};
  const bmiForeign=foreignBmiDays instanceof Set?foreignBmiDays:new Set(Array.isArray(foreignBmiDays)?foreignBmiDays:[]);
  const out=[];
  (bw||[]).forEach(e=>{
    if(!e||!e.dk||e.dk>todayDk)return;
    ['w','fat','bmi','lean','waist'].forEach(f=>{
      const v=e[f];
      if(typeof v!=='number'||!isFinite(v)||v<=0)return;
      const src=(e.src&&e.src[f])||'me';
      if(src==='hk'||src==='setup')return;
      if(f==='w'&&isSetupWeight(bw,e))return;
      if(f==='bmi'&&src==='calc'&&(bmiForeign.has(e.dk)||isSetupWeight(bw,e)))return;
      if(delOwn[f+':'+e.dk])return;
      const at=(e.at&&typeof e.at[f]==='number')?e.at[f]:undefined;
      const p=buildBodyPush(f,e.dk,v,at,u,now,f==='bmi'&&src==='calc');
      if(p)out.push(p);
    });
  });
  if(typeof cfg.ht==='number'&&isFinite(cfg.ht)&&cfg.ht>0){
    const hm=hk.htMeta;
    const hSrc=(hm&&hm.src)||'me';
    const hDk=dkey(new Date((hm&&hm.at)||now));
    if(hSrc==='me'&&!delOwn['ht:'+hDk]){
      const p=buildBodyPush('ht',hDk,cfg.ht,hm&&hm.at,u,now);
      if(p)out.push(p);
    }
  }
  return out;
}
function bodySyncBlocked(){
  if(typeof RESTORE_STUCK!=='undefined'&&RESTORE_STUCK)return true;
  if(typeof LOAD_BAD!=='undefined'&&Object.keys(LOAD_BAD).length>0)return true;
  if(typeof curRev==='function'&&typeof MY_REV==='number'&&curRev()!==MY_REV)return true;
  return false;
}
function bodyFormOpen(){
  const f=gid('bw-log-form');
  return !!(f&&getComputedStyle(f).display!=='none');
}
function queueBodyPush(field,dk,val,atMs,isCalc){
  if(!isNative()||!CFG.healthBody)return;
  const p=buildBodyPush(field,dk,val,atMs,CFG.unit,Date.now(),isCalc);
  if(p)healthPost({action:'bodyPush',items:[p]});
}
function queueBodyDelete(field,dk){
  if(!isNative()||!CFG.healthBody)return;
  const type=BODY_TYPE_MAP[field];if(!type)return;
  healthPost({action:'bodyDelete',items:[{type,field,dk,syncId:'gp-body-'+type+'-'+dk}]});
}
async function healthBodySync(reason){
  if(!isNative()||!CFG.healthBody)return false;
  if(bodySyncBlocked())return false;
  // A caller that arrives during a run waits for the extra round it asked for; switching on must still send the user's own values.
  if(reason==='enable')BODY_SYNC_ENABLE=true;
  if(BODY_SYNC_RUNNING){BODY_SYNC_AGAIN=true;return BODY_SYNC_PROMISE;}
  BODY_SYNC_RUNNING=true;
  return BODY_SYNC_PROMISE=runHealthBodySync(reason);
}
async function runHealthBodySync(reason){
  try{
    do{
      BODY_SYNC_AGAIN=false;
      const enabling=BODY_SYNC_ENABLE;
      const pre=loadHKBodyState();
      const wasRescan=!!pre.rescan;
      const pull=await healthPost({action:'bodyPull',anchors:wasRescan?{}:pre.anchors,rescan:wasRescan,reason:reason||'auto'});
      if(!CFG.healthBody)return false;
      if(!pull||pull.ok===false)return false;
      if(bodySyncBlocked())return false;
      const delUuids=Array.isArray(pull.deletedUuids)?pull.deletedUuids:[];
      let replacements=Array.isArray(pull.replacements)?pull.replacements:[];
      const affected=affectedDeletedBodyDays(ST.bw,loadHKBodyState(),delUuids);
      if(affected.length){
        const dayRes=await healthPost({action:'bodyDay',items:affected});
        if(!CFG.healthBody)return false;
        if(!dayRes||dayRes.ok===false)return false;
        if(Array.isArray(dayRes.replacements))replacements=replacements.concat(dayRes.replacements);
      }
      if(!CFG.healthBody)return false;
      if(bodySyncBlocked())return false;
      // Load gp_hk_body AFTER awaits so tombstones/edits made meanwhile are preserved.
      const hk=loadHKBodyState();
      const ownDelKeys=Array.isArray(pull.ownDeletedKeys)?pull.ownDeletedKeys:[];
      const delta={
        updates:Array.isArray(pull.updates)?pull.updates:[],
        deletedUuids:delUuids,
        replacements,
        ownDeletedKeys:ownDelKeys,
        ownSamples:Array.isArray(pull.ownSamples)?pull.ownSamples:[],
        rescan:wasRescan
      };
      const res=applyHealthBodyDelta(ST.bw,CFG,hk,delta,CFG.unit,Date.now());
      let saved=true;
      if(res.changed||res.cfgChanged){
        if(!CFG.healthBody||bodySyncBlocked())return false;
        const prevBW=ST.bw;
        const prevCfg={
          ht:CFG.ht,bw:CFG.bw,bf:CFG.bf,
          bwBase:CFG.bwBase,bfBase:CFG.bfBase,
          hasBwBase:Object.prototype.hasOwnProperty.call(CFG,'bwBase'),
          hasBfBase:Object.prototype.hasOwnProperty.call(CFG,'bfBase')
        };
        ST.bw=res.bw;
        if(res.cfgChanged){
          CFG.ht=res.cfg.ht;CFG.bw=res.cfg.bw;CFG.bf=res.cfg.bf;
          if(res.cfg.bwBase!==undefined)CFG.bwBase=res.cfg.bwBase;
          if(res.cfg.bfBase!==undefined)CFG.bfBase=res.cfg.bfBase;
        }
        saved=saveData();
        if(saved){
          syncBW(!res.cfgChanged);
          if(res.cfgChanged)saved=saveCFG();
        }
        if(!saved){
          ST.bw=prevBW;
          CFG.ht=prevCfg.ht;CFG.bw=prevCfg.bw;CFG.bf=prevCfg.bf;
          if(prevCfg.hasBwBase)CFG.bwBase=prevCfg.bwBase;else delete CFG.bwBase;
          if(prevCfg.hasBfBase)CFG.bfBase=prevCfg.bfBase;else delete CFG.bfBase;
        }
      }
      if(!CFG.healthBody)return false;
      // Advance anchor ONLY after GainPath's save succeeded.
      if(saved&&pull.nextAnchors&&isPlainObj(pull.nextAnchors)){
        res.hkState.anchors=Object.assign({},wasRescan?{}:res.hkState.anchors,pull.nextAnchors);
        res.hkState.emptyRead=!!pull.emptyRead;
        res.hkState.writeDenied=!!pull.writeDenied;
        if(wasRescan)res.hkState.rescan=false;
        if(enabling&&typeof CFG.ht==='number'&&isFinite(CFG.ht)&&CFG.ht>0&&!res.hkState.htMeta){
          res.hkState.htMeta={src:'me',at:Date.now()};
        }
        saveHKBodyState(res.hkState);
        const removeOwnUuids=ownDelKeys.map(k=>k&&k.uuid).filter(Boolean);
        await healthPost({action:'bodyAckAnchors',anchors:pull.nextAnchors,removeOwnUuids});
        if(!CFG.healthBody)return false;
      }
      if(saved&&enabling){
        if(!CFG.healthBody)return false;
        BODY_SYNC_ENABLE=false;
        const pushes=collectBodyPushes(ST.bw,CFG,res.hkState,CFG.unit,Date.now());
        if(pushes.length)await healthPost({action:'bodyPush',items:pushes});
        if(!CFG.healthBody)return false;
      }
      // Never change a form the user is currently typing in.
      if((res.changed||res.cfgChanged)&&typeof refreshProfileFieldsFromSync==='function')refreshProfileFieldsFromSync();
      if(res.changed&&!bodyFormOpen()&&gid('p-ch')&&getComputedStyle(gid('p-ch')).display!=='none'&&ST.chSeg==='body'){
        renderBWSection();
      }
      if(typeof updateHealthBodyUI==='function'&&pull.status){
        updateHealthBodyUI({status:pull.status,emptyRead:!!pull.emptyRead,writeDenied:!!pull.writeDenied,pending:pull.pending||0});
      }
    }while(BODY_SYNC_AGAIN);
    return true;
  }catch(e){return false;}
  finally{BODY_SYNC_RUNNING=false;}
}
window.gpHealthBodySync=healthBodySync;

function setBodyHeight(htVal){
  const now=Date.now(),dk=dkey(new Date(now));
  const hk=loadHKBodyState();
  const prevUuid=hk.htMeta&&hk.htMeta.uuid?hk.htMeta.uuid:null;
  if(htVal===null||htVal===undefined){
    CFG.ht=null;
    addBodyTombstone(hk,'ht',dk,prevUuid?[prevUuid]:[],now);
    hk.htMeta=null;
    saveHKBodyState(hk);
    queueBodyDelete('ht',dk);
  }else{
    CFG.ht=htVal;
    hk.htMeta={src:'me',at:now};
    delete hk.deletedOwn['ht:'+dk];
    saveHKBodyState(hk);
    queueBodyPush('ht',dk,htVal,now);
  }
}
function setBodyFatProfile(dk,bfVal){
  const now=Date.now();
  const i=ST.bw.findIndex(e=>e.dk===dk);
  const hk=loadHKBodyState();
  if(bfVal===null||bfVal===undefined){
    if(i>=0){
      const e=ST.bw[i];
      const prevUuid=e.uuid&&e.uuid.fat?e.uuid.fat:null;
      addBodyTombstone(hk,'fat',dk,prevUuid?[prevUuid]:[],now);
      deleteEntryFieldValue(e,'fat');
      if(!bodyHasAnyValue(e))ST.bw.splice(i,1);
      if(saveData()){
        syncBW();
        saveHKBodyState(hk);
        queueBodyDelete('fat',dk);
      }
    }else{
      CFG.bf=null;
    }
    return;
  }
  captureBodyBase(ST.bw,CFG,'fat');
  const e=i>=0?ST.bw[i]:{dk,date:bodyDateLabel(dk),w:null,waist:null,arms:null};
  setEntryFieldMeta(e,'fat',bfVal,'me',now,null);
  delete hk.deletedOwn['fat:'+dk];
  if(i<0)ST.bw.push(e);
  if(saveData()){
    syncBW();
    saveHKBodyState(hk);
    queueBodyPush('fat',dk,bfVal,now);
  }
}

// Body weight & body fat each have one source of truth: the latest dated
// entry that has that field. Without a remembered base, an old CFG.bf without any entry stays untouched.
function syncBW(quiet){
  ST.bw.sort((a,b)=>String(a.dk).localeCompare(String(b.dk)));
  const lw=latestBWField(ST.bw,'w');
  if(lw!==null)CFG.bw=lw;
  else if(typeof CFG.bwBase==='number'&&isFinite(CFG.bwBase)&&CFG.bwBase>0)CFG.bw=CFG.bwBase;
  const lbf=latestBWField(ST.bw,'fat');
  if(lbf!==null)CFG.bf=lbf;
  else if(CFG.bfBase===null||(typeof CFG.bfBase==='number'&&isFinite(CFG.bfBase)&&CFG.bfBase>0))CFG.bf=CFG.bfBase;
  recomputeBadges();if(!quiet)saveCFG();
}
function healthBodyDaysCount(bw){
  return(bw||[]).filter(e=>e&&e.src&&BODY_ENTRY_FIELDS.some(f=>e.src[f]==='hk'&&typeof e[f]==='number'&&isFinite(e[f])&&e[f]>0)).length;
}
function setWeighIn(dk,w,opts){
  const isSetup=!!(opts&&opts.src==='setup');
  const now=Date.now();
  captureBodyBase(ST.bw,CFG,'w');
  const i=ST.bw.findIndex(e=>e.dk===dk);
  const entry=i>=0?ST.bw[i]:{dk,date:bodyDateLabel(dk),w:null,waist:null,arms:null};
  setEntryFieldMeta(entry,'w',w,isSetup?'setup':'me',now,null);
  const bmiChanged=isSetup?false:recomputeCalcBMI(entry,CFG.ht,CFG.unit,now);
  const hk=loadHKBodyState();
  if(!isSetup){delete hk.deletedOwn['w:'+dk];if(bmiChanged)delete hk.deletedOwn['bmi:'+dk];}
  if(i<0)ST.bw.push(entry);
  if(saveData()){
    syncBW();
    if(!isSetup){
      saveHKBodyState(hk);
      queueBodyPush('w',dk,w,now);
      if(bmiChanged){
        if(typeof entry.bmi==='number'&&entry.bmi>0)queueBodyPush('bmi',dk,entry.bmi,now,true);
        else queueBodyDelete('bmi',dk);
      }
    }
  }
}

function bwFormValues(e){
  const v=k=>(e&&typeof e[k]==='number'&&isFinite(e[k])&&e[k]>0)?String(e[k]):'';
  return{w:v('w'),fat:v('fat'),bmi:v('bmi'),lean:v('lean'),waist:v('waist'),arms:v('arms'),ht:(typeof CFG.ht==='number'&&isFinite(CFG.ht)&&CFG.ht>0)?String(CFG.ht):''};
}
function populateBWForm(dk){
  const e=ST.bw.find(x=>x.dk===dk)||null;
  const vals=bwFormValues(e);
  gid('bw-w-inp').value=vals.w;
  gid('bw-fat-inp').value=vals.fat;
  gid('bw-bmi-inp').value=vals.bmi;
  gid('bw-lean-inp').value=vals.lean;
  gid('bw-waist-inp').value=vals.waist;
  gid('bw-arms-inp').value=vals.arms;
  gid('bw-ht-inp').value=vals.ht;
  BW_FORM_ORIG=vals;
  BW_W_TOUCHED=false;
  BW_BMI_AUTO=!!(e&&e.src&&e.src.bmi==='calc');
  const note=gid('bw-bmi-note');if(note)note.style.display=BW_BMI_AUTO?'inline':'none';
  ['bw-date-err','bw-w-err','bw-fat-err','bw-bmi-err','bw-lean-err','bw-waist-err','bw-ht-err'].forEach(id=>{const el=gid(id);if(el){el.textContent='';el.style.display='none';}});
}
function onBWWInput(){
  BW_W_TOUCHED=true;
  maybeAutoBMI();
}
function maybeAutoBMI(){
  const dk=gid('bw-date').value||dkey(new Date());
  const e=ST.bw.find(x=>x.dk===dk)||null;
  const wVal=parseFloat(gid('bw-w-inp').value);
  const htVal=parseFloat(gid('bw-ht-inp').value);
  const bmiEl=gid('bw-bmi-inp'),note=gid('bw-bmi-note');
  if(!bmiEl)return;
  if(bmiEl.value!==''&&!BW_BMI_AUTO)return;
  if(!BW_W_TOUCHED&&e&&isSetupWeight(ST.bw,e)){
    if(BW_BMI_AUTO){bmiEl.value='';BW_BMI_AUTO=false;if(note)note.style.display='none';}
    return;
  }
  const calc=calcBMI(isFinite(wVal)&&wVal>0?wVal:null,isFinite(htVal)&&htVal>0?htVal:null,CFG.unit);
  if(calc!==null){
    bmiEl.value=String(calc);
    BW_BMI_AUTO=true;
    if(note)note.style.display='inline';
  }else if(BW_BMI_AUTO){
    bmiEl.value='';
    BW_BMI_AUTO=false;
    if(note)note.style.display='none';
  }
}
function onBWBMIInput(){
  BW_BMI_AUTO=false;
  const note=gid('bw-bmi-note');if(note)note.style.display='none';
}
function openLogBW(){
  const b=bwBounds(CFG.unit),inp=gid('bw-w-inp');
  const dk=dkey(new Date());
  const curW=curBW();
  gid('bw-date').value=dk;
  gid('bw-date').max=dk;
  inp.min=String(b.min);inp.max=String(b.max);
  inp.placeholder=(typeof curW==='number'&&isFinite(curW)&&curW>0)?String(curW):'';
  gid('bw-unit').textContent=CFG.unit;
  const lu=gid('bw-lean-unit');if(lu)lu.textContent=CFG.unit;
  populateBWForm(dk);
  gid('bw-arms-note').style.display=isNative()&&CFG.healthBody?'':'none';
  gid('bw-log-form').style.display='block';
}
function onBWDateChange(){
  const dk=gid('bw-date').value||dkey(new Date());
  populateBWForm(dk);
}
function closeLogBW(){gid('bw-log-form').style.display='none';BW_FORM_ORIG=null;BW_W_TOUCHED=false;}
function saveBWLog(){
  const dk=gid('bw-date').value||dkey(new Date());
  const todayDk=dkey(new Date());
  const b=bwBounds(CFG.unit);
  const showErr=(id,msg)=>{const el=gid(id);if(el){el.textContent=msg;el.style.display='block';}};
  ['bw-date-err','bw-w-err','bw-fat-err','bw-bmi-err','bw-lean-err','bw-waist-err','bw-ht-err'].forEach(id=>{const el=gid(id);if(el){el.textContent='';el.style.display='none';}});
  if(dk>todayDk){showErr('bw-date-err',t('err_bw_future'));gid('bw-date').focus();return;}

  const rawW=gid('bw-w-inp').value.trim();
  const rawFat=gid('bw-fat-inp').value.trim();
  const rawBmi=gid('bw-bmi-inp').value.trim();
  const rawLean=gid('bw-lean-inp').value.trim();
  const rawWaist=gid('bw-waist-inp').value.trim();
  const rawArms=gid('bw-arms-inp').value.trim();
  const rawHt=gid('bw-ht-inp').value.trim();

  const parseOpt=(raw)=>raw===''?null:parseFloat(raw);
  const w=parseOpt(rawW),fat=parseOpt(rawFat),bmi=parseOpt(rawBmi),lean=parseOpt(rawLean),waist=parseOpt(rawWaist),arms=parseOpt(rawArms),ht=parseOpt(rawHt);

  if(w!==null&&(!isFinite(w)||w<b.min||w>b.max)){showErr('bw-w-err',t('err_bw_range').replace('{min}',b.min).replace('{max}',b.max).replace('{u}',CFG.unit));gid('bw-w-inp').focus();return;}
  if(fat!==null&&(!isFinite(fat)||fat<3||fat>70)){showErr('bw-fat-err',t('err_bf_range').replace('{min}',3).replace('{max}',70));gid('bw-fat-inp').focus();return;}
  if(ht!==null&&(!isFinite(ht)||ht<100||ht>250)){showErr('bw-ht-err',t('err_ht_range').replace('{min}',100).replace('{max}',250));gid('bw-ht-inp').focus();return;}
  if(bmi!==null&&(!isFinite(bmi)||bmi<8||bmi>100)){showErr('bw-bmi-err',t('err_bmi_range').replace('{min}',8).replace('{max}',100));gid('bw-bmi-inp').focus();return;}
  if(waist!==null&&(!isFinite(waist)||waist<30||waist>250)){showErr('bw-waist-err',t('err_waist_range').replace('{min}',30).replace('{max}',250));gid('bw-waist-inp').focus();return;}
  if(lean!==null&&(!isFinite(lean)||lean<=0||(w!==null&&lean>w))){showErr('bw-lean-err',t('err_lean_range'));gid('bw-lean-inp').focus();return;}

  const orig=BW_FORM_ORIG||{w:'',fat:'',bmi:'',lean:'',waist:'',arms:'',ht:''};
  const idx=ST.bw.findIndex(e=>e.dk===dk);
  const entry=idx>=0?ST.bw[idx]:{dk,date:bodyDateLabel(dk),w:null,waist:null,arms:null};
  const hk=loadHKBodyState();
  const now=Date.now();
  const pushes=[],deletes=[];

  const rawMap={w:rawW,fat:rawFat,bmi:rawBmi,lean:rawLean,waist:rawWaist,arms:rawArms};
  const valMap={w,fat,bmi,lean,waist,arms};

  // Require at least one measurement (weight is optional if another value is given).
  const willHaveAny=BODY_ENTRY_FIELDS.some(f=>{
    if(rawMap[f]!==orig[f])return valMap[f]!==null&&isFinite(valMap[f])&&valMap[f]>0;
    return typeof entry[f]==='number'&&isFinite(entry[f])&&entry[f]>0;
  })||(rawHt!==orig.ht&&ht!==null);
  if(!willHaveAny){showErr('bw-w-err',t('err_bw_need_one'));gid('bw-w-inp').focus();return;}

  let hkChanged=false;
  const wTouched=BW_W_TOUCHED||rawMap.w!==orig.w;
  const setupUntouched=!wTouched&&isSetupWeight(ST.bw,entry);
  const bmiTouched=(rawMap.bmi!==orig.bmi||(BW_BMI_AUTO&&rawMap.bmi!==''))&&!(BW_BMI_AUTO&&setupUntouched);
  BODY_ENTRY_FIELDS.forEach(f=>{
    const touched=f==='w'?wTouched:(f==='bmi'?bmiTouched:(rawMap[f]!==orig[f]));
    if(!touched)return; // Never wipe or overwrite a field the user did not touch.
    const val=valMap[f];
    if(val===null){
      if(entry[f]!=null){
        const prevUuid=entry.uuid&&entry.uuid[f]?entry.uuid[f]:null;
        if(BODY_TYPE_MAP[f]){addBodyTombstone(hk,f,dk,prevUuid?[prevUuid]:[],now);hkChanged=true;deletes.push(f);}
        deleteEntryFieldValue(entry,f);
      }
    }else{
      if(f==='w'||f==='fat')captureBodyBase(ST.bw,CFG,f);
      const src=(f==='bmi'&&BW_BMI_AUTO)?'calc':'me';
      setEntryFieldMeta(entry,f,val,src,now,null);
      if(BODY_TYPE_MAP[f]){delete hk.deletedOwn[f+':'+dk];hkChanged=true;pushes.push({f,val,src});}
    }
  });

  if(wTouched&&!bmiTouched&&entry.src&&entry.src.bmi==='calc'){
    const htUse=rawHt!==orig.ht?ht:CFG.ht;
    if(recomputeCalcBMI(entry,htUse,CFG.unit,now)){
      if(typeof entry.bmi==='number'&&entry.bmi>0){delete hk.deletedOwn['bmi:'+dk];hkChanged=true;pushes.push({f:'bmi',val:entry.bmi,src:'calc'});}
      else deletes.push('bmi');
    }
  }

  if(bodyHasAnyValue(entry)){
    if(idx<0)ST.bw.push(entry);
  }else if(idx>=0){
    ST.bw.splice(idx,1);
  }
  ST.bw.sort((a,b)=>String(a.dk).localeCompare(String(b.dk)));
  if(saveData()){
    if(rawHt!==orig.ht)setBodyHeight(ht);
    if(hkChanged)saveHKBodyState(hk);
    syncBW();
    pushes.forEach(p=>queueBodyPush(p.f,dk,p.val,now,p.f==='bmi'&&p.src==='calc'));
    deletes.forEach(f=>queueBodyDelete(f,dk));
  }
  closeLogBW();renderBWSection();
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
const BW_METRIC_META={
  w:{lbl:'bodyweight_title',unit:()=>CFG.unit},
  fat:{lbl:'bw_fat_short',unit:()=>'%'},
  bmi:{lbl:'bw_bmi_label',unit:()=>''},
  lean:{lbl:'bw_lean_label',unit:()=>CFG.unit},
  waist:{lbl:'bw_waist_short',unit:()=>'cm'}
};
function pickBWMetric(m){ST.bwMetric=BW_METRIC_META[m]?m:'w';renderBWSection();}
function fmtBWVal(metric,v){
  if(typeof v!=='number'||!isFinite(v))return'—';
  const r=Math.round(v*10)/10,u=BW_METRIC_META[metric]?BW_METRIC_META[metric].unit():'';
  return r+(u?(u==='%'?'%':u):'');
}
function renderBWSection(){
  const latestEl=gid('bw-latest');if(!latestEl)return;
  const sorted=(ST.bw||[]).slice().sort((a,b)=>String(a.dk).localeCompare(String(b.dk)));
  const m=BW_METRIC_META[ST.bwMetric]?ST.bwMetric:'w';
  ST.bwMetric=m;
  const sel=gid('bw-metric');if(sel)sel.value=m;
  const lw=latestBWField(sorted,'w');
  latestEl.textContent=lw!==null?fmtBWVal('w',lw):'—';
  const tilesEl=gid('bw-tiles');
  if(tilesEl){
    const specs=[
      ['fat',t('bw_fat_short'),'%'],
      ['bmi',t('bw_bmi_label'),''],
      ['lean',t('bw_lean_label'),CFG.unit],
      ['waist',t('bw_waist_short'),'cm'],
      ['arms',t('bw_arms_short'),'cm']
    ];
    const items=specs.map(([k,lbl,u])=>{const val=latestBWField(sorted,k);return val!==null?'<div class="bw-tile"><div class="bw-tile-l">'+esc(lbl)+'</div><div class="bw-tile-v">'+esc((Math.round(val*10)/10)+(u||''))+'</div></div>':'';}).filter(Boolean);
    tilesEl.innerHTML=items.join('');
    tilesEl.style.display=items.length?'flex':'none';
  }
  const canvas=gid('bw-cv'),empty=gid('bw-empty'),one=gid('bw-one');
  if(ST.bwChart){ST.bwChart.destroy();ST.bwChart=null;}
  const hasRealW=sorted.some(e=>e&&typeof e.w==='number'&&isFinite(e.w)&&e.w>0&&!isSetupWeight(sorted,e));
  const ptsAll=sorted.filter(e=>typeof e[m]==='number'&&isFinite(e[m])&&e[m]>0&&!(m==='w'&&hasRealW&&isSetupWeight(sorted,e)));
  const win=chWindow(ptsAll.map(e=>dkDay(e.dk)));rngChips('bw-rng',win.long);
  const inWin=ptsAll.filter(e=>win.from===null||dkDay(e.dk)>=win.from);
  empty.style.display=ptsAll.length?'none':'block';
  one.style.display=ptsAll.length&&inWin.length<2?'block':'none';
  one.textContent=ptsAll.length>1?t('rng_sparse'):t('bw_one_hint');
  canvas.style.display=inWin.length<2?'none':'block';
  if(inWin.length<2){
    updateChartMeta('body',null);
  }else{
    const fmtV=v=>fmtBWVal(m,v),first=inWin[0],last=inWin[inWin.length-1];
    const diff=Math.round((last[m]-first[m])*10)/10,chg=(diff>0?'+':diff<0?'−':'')+fmtV(Math.abs(diff));
    const mLbl=t(BW_METRIC_META[m].lbl);
    const sum=t('ch_summary_body').replace('{m}',mLbl).replace('{a}',fmtV(first[m])).replace('{da}',dayLabel(dkDay(first.dk),false)).replace('{b}',fmtV(last[m])).replace('{db}',dayLabel(dkDay(last.dk),false)).replace('{c}',chg);
    updateChartMeta('body',inWin.map(e=>[showDate(e.dk,e.date),fmtV(e[m])]),mLbl,mLbl,sum);
    const theme=chartTheme(canvas,140);
    const bwDays=inWin.map(e=>dkDay(e.dk));
    const unit=BW_METRIC_META[m].unit();
    if(typeof Chart==='undefined'){loadLib('chart').then(renderBWSection).catch(()=>chartLoadFailed(canvas,one,inWin.length?t('chart_summary').replace('{a}',fmtV(inWin[inWin.length-1][m])).replace('{b}',fmtV(Math.max(...inWin.map(e=>e[m])))):'','renderBWSection'));return;}
    ST.bwChart=new Chart(canvas,{type:'line',data:{datasets:[{label:mLbl+(unit?' ('+unit+')':''),data:inWin.map((e,i)=>({x:bwDays[i],y:e[m]})),borderColor:theme.accent,backgroundColor:theme.fill,tension:.35,pointBackgroundColor:theme.accent,pointBorderColor:theme.bg,pointBorderWidth:2,pointRadius:5,pointHoverRadius:7,borderWidth:2.5,fill:true}]},options:{responsive:true,plugins:{legend:{display:false},tooltip:{callbacks:{title:c=>dayLabel(c[0].parsed.x,true),label:c=>fmtV(c.parsed.y)}}},scales:{y:{beginAtZero:false,grid:{color:theme.grid},ticks:{color:theme.tick,callback:v=>fmtV(v),font:{size:11}}},x:timeAxis(win.from===null?bwDays:[win.from,win.to],theme.tick)}}});
  }
  const BWCAP=8,bwOrdered=sorted.slice().reverse(),bwShown=ST.bwAll?bwOrdered:bwOrdered.slice(0,BWCAP);
  gid('bw-list').innerHTML=bwShown.map(e=>{
    const main=typeof e.w==='number'&&isFinite(e.w)&&e.w>0?fmtBWVal('w',e.w):'';
    const extras=[
      typeof e.fat==='number'&&e.fat>0?t('bw_fat_short')+' '+fmtBWVal('fat',e.fat):null,
      typeof e.bmi==='number'&&e.bmi>0?t('bw_bmi_label')+' '+fmtBWVal('bmi',e.bmi):null,
      typeof e.lean==='number'&&e.lean>0?t('bw_lean_label')+' '+fmtBWVal('lean',e.lean):null,
      typeof e.waist==='number'&&e.waist>0?t('bw_waist_short')+' '+e.waist+'cm':null,
      typeof e.arms==='number'&&e.arms>0?t('bw_arms_short')+' '+e.arms+'cm':null
    ].filter(Boolean);
    const title=main||(extras.shift()||'—');
    const sub=extras.join(' · ');
    return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bdr)"><div><div style="font-size:13px;font-weight:600;color:var(--txt)">'+esc(title)+'</div><div style="font-size:11px;color:var(--txt2);margin-top:2px">'+esc(showDate(e.dk,e.date))+(sub?' · '+esc(sub):'')+'</div></div><button class="bg" onclick="deleteBWLog('+jsArg(e.dk)+')" aria-label="'+esc(t('aria_delete_entry'))+'"><i class="ti ti-trash" aria-hidden="true"></i></button></div>';
  }).join('')+moreBtn(bwOrdered.length,BWCAP,ST.bwAll,'toggleBwAll()');
}
function deleteBWLog(dk){
  if(!confirm(t('cl_delete_bw')))return;
  const entry=ST.bw.find(e=>e.dk===dk);
  ST.bw=ST.bw.filter(e=>e.dk!==dk);
  if(saveData()){
    if(entry){
      const hk=loadHKBodyState(),now=Date.now();
      ['w','fat','bmi','lean','waist'].forEach(f=>{
        if(typeof entry[f]==='number'&&entry[f]>0){
          const prevUuid=entry.uuid&&entry.uuid[f]?entry.uuid[f]:null;
          addBodyTombstone(hk,f,dk,prevUuid?[prevUuid]:[],now);
          queueBodyDelete(f,dk);
        }
      });
      saveHKBodyState(hk);
    }
    syncBW();
  }
  renderBWSection();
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
