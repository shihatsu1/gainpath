// GainPath: Plate Stack rest-timer falling-block game
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md

// ═══ PURE ENGINE (no DOM, storage, Date or Math.random except via rng) ═══
const PS_COLS=8,PS_ROWS=16,PS_SAVE_VER=1;
const PS_BASE_MS=900,PS_STEP_MS=60,PS_FLOOR_MS=350;
const PS_KEEP_MS=4*3600*1000;
const PS_KEY='ps_game'; // deliberately not gp_* (like rev_gp), so mirror, backups and recovery ignore it

// Eight original pieces: bar of 3, corner of 3, bar of 4, square of 4,
// T of 4, S of 4 (one handedness only), P of 5, U of 5.
const PS_BASE_PIECES=[
  [[0,0],[1,0],[2,0]],               // 0: bar of 3 (red)
  [[0,0],[0,1],[1,1]],               // 1: corner of 3 (blue)
  [[0,0],[1,0],[2,0],[3,0]],         // 2: bar of 4 (yellow)
  [[0,0],[1,0],[0,1],[1,1]],         // 3: square of 4 (green)
  [[0,0],[1,0],[2,0],[1,1]],         // 4: T of 4 (near-white)
  [[1,0],[2,0],[0,1],[1,1]],         // 5: S of 4 (lime)
  [[0,0],[1,0],[0,1],[1,1],[0,2]],   // 6: P of 5 (orange)
  [[0,0],[2,0],[0,1],[1,1],[2,1]]    // 7: U of 5 (teal)
];
// Weight-plate colors tuned for legibility on #0C1512
const PS_COLORS=[
  null,
  '#E05252', // 1: red (25)
  '#4C82D6', // 2: blue (20)
  '#E3B341', // 3: yellow (15)
  '#49B675', // 4: green (10)
  '#E8EBE4', // 5: near-white (5)
  '#C6F24E', // 6: lime accent
  '#E37B3A', // 7: orange
  '#3FB5B5'  // 8: teal
];
function psNormCells(cells){
  let mx=Infinity,my=Infinity;
  for(let i=0;i<cells.length;i++){if(cells[i][0]<mx)mx=cells[i][0];if(cells[i][1]<my)my=cells[i][1];}
  return cells.map(c=>[c[0]-mx,c[1]-my]);
}
function psRotateCW(cells){
  let maxY=0;for(let i=0;i<cells.length;i++)if(cells[i][1]>maxY)maxY=cells[i][1];
  return psNormCells(cells.map(c=>[maxY-c[1],c[0]]));
}
const PS_ROTATIONS=PS_BASE_PIECES.map(base=>{
  const out=[psNormCells(base)];
  for(let i=1;i<4;i++)out.push(psRotateCW(out[i-1]));
  return out;
});
function psCells(p,r){return PS_ROTATIONS[p][r&3];}
function psWidth(p,r){
  const c=psCells(p,r);let m=0;
  for(let i=0;i<c.length;i++)if(c[i][0]>m)m=c[i][0];
  return m+1;
}
function psHeight(p,r){
  const c=psCells(p,r);let m=0;
  for(let i=0;i<c.length;i++)if(c[i][1]>m)m=c[i][1];
  return m+1;
}
function psEmptyBoard(){
  const b=[];for(let y=0;y<PS_ROWS;y++)b.push(new Array(PS_COLS).fill(0));
  return b;
}
function psShuffleBag(rng){
  const a=[0,1,2,3,4,5,6,7];
  for(let i=a.length-1;i>0;i--){
    const j=Math.floor(rng()*(i+1));
    const t=a[i];a[i]=a[j];a[j]=t;
  }
  return a;
}
function psSpeed(rows){
  const n=Math.max(0,Math.floor(rows||0));
  return Math.max(PS_FLOOR_MS,PS_BASE_MS-Math.floor(n/10)*PS_STEP_MS);
}
function psFits(board,p,r,x,y){
  const c=psCells(p,r);
  for(let i=0;i<c.length;i++){
    const cx=x+c[i][0],cy=y+c[i][1];
    if(cx<0||cx>=PS_COLS||cy<0||cy>=PS_ROWS)return false;
    if(board[cy][cx]!==0)return false;
  }
  return true;
}
function psSpawnX(p){return Math.floor((PS_COLS-psWidth(p,0))/2);}
function psDrawNext(g,rng){
  if(!g.bag.length)g.bag=psShuffleBag(rng);
  return g.bag.pop();
}
function psNew(rng){
  const bag=psShuffleBag(rng);
  const cur=bag.pop();
  const next=bag.pop();
  const g={board:psEmptyBoard(),cur,rot:0,x:psSpawnX(cur),y:0,next,bag,rows:0,over:false};
  return g;
}
function psMove(g,dx){
  if(!g||g.over)return false;
  const nx=g.x+dx;
  if(!psFits(g.board,g.cur,g.rot,nx,g.y))return false;
  g.x=nx;return true;
}
const PS_KICKS=[[0,0],[-1,0],[1,0],[-2,0],[2,0],[-3,0],[0,-1]]; // -3: a standing bar of 4 at the right wall
function psTurn(g){
  if(!g||g.over)return false;
  const nr=(g.rot+1)&3;
  for(let i=0;i<PS_KICKS.length;i++){
    const nx=g.x+PS_KICKS[i][0],ny=g.y+PS_KICKS[i][1];
    if(psFits(g.board,g.cur,nr,nx,ny)){g.rot=nr;g.x=nx;g.y=ny;return true;}
  }
  return false;
}
function psLock(g,rng){
  const cells=psCells(g.cur,g.rot),val=g.cur+1;
  for(let i=0;i<cells.length;i++){
    const cx=g.x+cells[i][0],cy=g.y+cells[i][1];
    if(cy>=0&&cy<PS_ROWS&&cx>=0&&cx<PS_COLS)g.board[cy][cx]=val;
  }
  const kept=[];
  for(let y=0;y<PS_ROWS;y++){
    let full=true;
    for(let x=0;x<PS_COLS;x++)if(g.board[y][x]===0){full=false;break;}
    if(!full)kept.push(g.board[y]);
  }
  const cleared=PS_ROWS-kept.length;
  for(let i=0;i<cleared;i++)kept.unshift(new Array(PS_COLS).fill(0));
  g.board=kept;
  g.rows+=cleared;
  g.cur=g.next;
  g.next=psDrawNext(g,rng);
  g.rot=0;g.x=psSpawnX(g.cur);g.y=0;
  if(!psFits(g.board,g.cur,0,g.x,0))g.over=true;
  return{locked:true,cleared,over:g.over};
}
function psStep(g,rng){
  if(!g||g.over)return{locked:false,cleared:0,over:true};
  if(psFits(g.board,g.cur,g.rot,g.x,g.y+1)){g.y+=1;return{locked:false,cleared:0,over:false};}
  return psLock(g,rng);
}
function psDrop(g,rng){
  if(!g||g.over)return{locked:false,cleared:0,over:true};
  while(psFits(g.board,g.cur,g.rot,g.x,g.y+1))g.y+=1;
  return psLock(g,rng);
}
function psKeepBoard(savedDk,savedTs,todayDk,nowMs){
  if(typeof savedDk==='string'&&savedDk===todayDk)return true;
  if(typeof savedTs==='number'&&Number.isFinite(savedTs)&&typeof nowMs==='number'&&Number.isFinite(nowMs)){
    const age=nowMs-savedTs;
    if(age>=0&&age<PS_KEEP_MS)return true;
  }
  return false;
}
function psHighestRow(g){
  if(!g||!g.board)return 0;
  for(let y=0;y<PS_ROWS;y++){
    for(let x=0;x<PS_COLS;x++)if(g.board[y][x]!==0)return PS_ROWS-y;
  }
  return 0;
}
function psPack(g){
  let b='';
  for(let y=0;y<PS_ROWS;y++)for(let x=0;x<PS_COLS;x++)b+=g.board[y][x];
  return{b,c:g.cur,r:g.rot,x:g.x,y:g.y,n:g.next,q:g.bag.slice(),rows:g.rows,o:g.over?1:0};
}
function psUnpack(obj){
  if(!obj||typeof obj!=='object'||Array.isArray(obj))return null;
  if(typeof obj.b!=='string'||obj.b.length!==PS_ROWS*PS_COLS||!/^[0-8]+$/.test(obj.b))return null;
  if(!Number.isInteger(obj.c)||obj.c<0||obj.c>=PS_BASE_PIECES.length)return null;
  if(!Number.isInteger(obj.n)||obj.n<0||obj.n>=PS_BASE_PIECES.length)return null;
  if(!Number.isInteger(obj.r)||obj.r<0||obj.r>3)return null;
  if(!Number.isInteger(obj.x)||!Number.isInteger(obj.y))return null;
  if(!Number.isInteger(obj.rows)||obj.rows<0)return null;
  if(obj.o!==0&&obj.o!==1)return null;
  if(!Array.isArray(obj.q)||obj.q.length>PS_BASE_PIECES.length)return null;
  const seen={};
  for(let i=0;i<obj.q.length;i++){
    const v=obj.q[i];
    if(!Number.isInteger(v)||v<0||v>=PS_BASE_PIECES.length||seen[v])return null;
    seen[v]=true;
  }
  const board=[];
  for(let y=0;y<PS_ROWS;y++){
    const row=[];
    for(let x=0;x<PS_COLS;x++)row.push(+obj.b[y*PS_COLS+x]);
    board.push(row);
  }
  const over=obj.o===1;
  if(!over&&!psFits(board,obj.c,obj.r,obj.x,obj.y))return null;
  return{board,cur:obj.c,rot:obj.r,x:obj.x,y:obj.y,next:obj.n,bag:obj.q.slice(),rows:obj.rows,over};
}

// ═══ RUNTIME: storage, drawing, input, lifecycle ═══
const PS={
  g:null,best:0,dayBase:0,dk:'',lastTs:0,auto:false,mode:'ready',open:false,loaded:false,disposed:false,
  timer:null,cell:20,
  repDelay:null,repInt:null,repDir:0,
  ptrId:null,ptrStartX:0,ptrStartY:0,ptrLastX:0,ptrTime:0,
  shieldEl:null,shieldTimer:null,shieldOn:false,lastAnnounced:''
};

function psResetPtr(){
  PS.ptrId=null;PS.ptrStartX=0;PS.ptrStartY=0;PS.ptrLastX=0;PS.ptrTime=0;
}
function psFailSafe(){
  try{psStopLoop();}catch(e){}
  try{psCancelRepeat();}catch(e){}
  try{psResetPtr();}catch(e){}
  try{psRemoveShield();}catch(e){}
  try{PS.open=false;if(PS.mode==='running')PS.mode='ready';}catch(e){}
  try{const r=gid('s-rest');if(r)r.classList.remove('playing');}catch(e){}
}
function psBlocked(){
  if(typeof ST!=='undefined'&&ST.paused)return true;
  if(typeof MODAL_STACK!=='undefined'&&MODAL_STACK.length>0)return true;
  const st=gid('stale-tab');if(st&&st.style.display==='block')return true;
  const sa=gid('save-alert');if(sa&&sa.style.display==='flex')return true;
  return false;
}
function psUpdateBest(){
  if(!PS.g)return;
  const todayRows=Math.max(0,PS.g.rows-PS.dayBase);
  if(todayRows>PS.best)PS.best=todayRows;
}
function psEnsureLoaded(){
  if(PS.loaded)return;
  PS.loaded=true;
  const todayDk=dkey(new Date()),now=Date.now();
  PS.dk=todayDk;PS.dayBase=0;PS.lastTs=now;
  let saved=null;
  try{
    const raw=localStorage.getItem(PS_KEY);
    if(raw){
      const parsed=JSON.parse(raw);
      if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)&&parsed.v===PS_SAVE_VER)saved=parsed;
    }
  }catch(e){saved=null;}
  if(saved){
    PS.auto=!!saved.auto;
    const bestOk=Number.isInteger(saved.best)&&saved.best>=0;
    if(psKeepBoard(saved.dk,saved.ts,todayDk,now)){
      const unpacked=psUnpack(saved.g);
      if(unpacked){
        PS.g=unpacked;
        PS.lastTs=(typeof saved.ts==='number'&&Number.isFinite(saved.ts))?saved.ts:now;
        PS.dk=todayDk;
        if(saved.dk===todayDk){
          PS.dayBase=(Number.isInteger(saved.dayBase)&&saved.dayBase>=0&&saved.dayBase<=unpacked.rows)?saved.dayBase:0;
          const todayRows=Math.max(0,unpacked.rows-PS.dayBase);
          PS.best=bestOk?Math.max(saved.best,todayRows):todayRows;
        }else{
          PS.dayBase=unpacked.rows;
          PS.best=0;
        }
        return;
      }
    }
  }
  PS.g=psNew(Math.random);
  PS.best=0;PS.dayBase=0;PS.dk=todayDk;PS.lastTs=now;
}
function psCheckDay(nowMs,todayDk){
  psEnsureLoaded();
  const now=typeof nowMs==='number'?nowMs:Date.now();
  const td=typeof todayDk==='string'?todayDk:dkey(new Date(now));
  if(PS.dk===td)return false;
  const keep=psKeepBoard(PS.dk,PS.lastTs,td,now);
  PS.dk=td;
  if(keep){
    PS.dayBase=PS.g?PS.g.rows:0;
    PS.best=0;
  }else{
    PS.g=psNew(Math.random);
    PS.dayBase=0;PS.best=0;PS.lastTs=now;
    psStopLoop();psCancelRepeat();psResetPtr();
    PS.mode='ready';
  }
  psWriteSave(false);
  if(psIsOpen())psDraw();
  return true;
}
function psWriteSave(touchTs){
  if(PS.disposed)return;
  psEnsureLoaded();
  if(touchTs!==false)PS.lastTs=Date.now();
  try{
    const payload={v:PS_SAVE_VER,dk:PS.dk||dkey(new Date()),ts:PS.lastTs||Date.now(),g:psPack(PS.g),rows:PS.g.rows,best:PS.best,dayBase:PS.dayBase,auto:PS.auto?1:0};
    localStorage.setItem(PS_KEY,JSON.stringify(payload));
  }catch(e){}
}
function psDisableSave(keepPlaying){
  PS.disposed=true;
  if(!keepPlaying){
    psStopLoop();
    psCancelRepeat();
    psResetPtr();
    psRemoveShield();
  }
}
function psIsOpen(){
  const r=gid('s-rest');
  return !!(PS.open&&r&&r.classList.contains('active')&&r.classList.contains('playing'));
}
function psRatingBlocking(){
  if(typeof pendingRatings==='function'&&ST.day&&ST.sd&&ST.sd[ST.exi]&&pendingRatings(ST.exi).length>0)return true;
  const rf=gid('r-feel');
  return !!(rf&&rf.style.display!=='none'&&!ST.restRated);
}
function psSyncPlayBtn(){
  const btn=gid('ps-play-btn');
  if(btn)btn.disabled=psRatingBlocking();
}
function psStopLoop(){
  if(PS.timer!==null){clearTimeout(PS.timer);PS.timer=null;}
}
function psScheduleTick(){
  psStopLoop();
  if(PS.mode!=='running'||!psIsOpen()||psBlocked())return;
  PS.timer=setTimeout(psTick,psSpeed(PS.g.rows));
}
function psTick(){
  PS.timer=null;
  if(PS.mode!=='running'||!psIsOpen())return;
  if(psBlocked()){psPause();return;}
  const res=psStep(PS.g,Math.random);
  if(res.locked){
    psUpdateBest();
    if(res.over){PS.mode='over';psStopLoop();psCancelRepeat();psAnnounce('ps_game_over');}
    psWriteSave();
  }
  psDraw();
  if(PS.mode==='running')psScheduleTick();
}
function psCancelRepeat(){
  if(PS.repDelay!==null){clearTimeout(PS.repDelay);PS.repDelay=null;}
  if(PS.repInt!==null){clearInterval(PS.repInt);PS.repInt=null;}
  PS.repDir=0;
}
function psAnnounce(key){
  const el=gid('ps-live');if(!el)return;
  const msg=key?t(key):'';
  if(msg===PS.lastAnnounced&&msg!=='')el.textContent='';
  PS.lastAnnounced=msg;
  el.textContent=msg;
}
function psUpdateCanvasLabel(){
  const cv=gid('ps-canvas');if(!cv||!PS.g)return;
  const cells=psCells(PS.g.cur,PS.g.rot);
  let minX=PS_COLS,maxX=0;
  for(let i=0;i<cells.length;i++){
    const cx=PS.g.x+cells[i][0];
    if(cx<minX)minX=cx;
    if(cx>maxX)maxX=cx;
  }
  const label=t('ps_canvas_state')
    .replace('{piece}',t('ps_p'+PS.g.cur))
    .replace('{c1}',minX+1)
    .replace('{c2}',maxX+1)
    .replace('{h}',psHighestRow(PS.g))
    .replace('{next}',t('ps_p'+PS.g.next));
  cv.setAttribute('aria-label',label);
}
function psPause(){
  psStopLoop();psCancelRepeat();psResetPtr();
  if(PS.mode==='running'){
    PS.mode='ready';
    psWriteSave();
    if(psIsOpen())psDraw();
  }
}
function psStartFromReady(){
  if(PS.mode!=='ready'||!psIsOpen()||psBlocked())return false;
  if(ST.rs<=3){psSetGetReady();return false;}
  PS.mode='running';
  psAnnounce('');
  psUpdateCanvasLabel();
  psDraw();
  psScheduleTick();
  return true;
}
function psSetGetReady(){
  const changed=PS.mode!=='getready';
  psStopLoop();psCancelRepeat();psResetPtr();
  PS.mode='getready';
  if(changed){psWriteSave();psAnnounce('ps_get_ready');}
  psDraw();
}
function psOpenPanel(){
  psEnsureLoaded();
  psCheckDay();
  const r=gid('s-rest');if(!r)return;
  psResetPtr();
  PS.open=true;
  r.classList.add('playing');
  if(PS.g.over)PS.mode='over';
  else if(ST.rs<=3)PS.mode='getready';
  else PS.mode='ready';
  PS.lastAnnounced='';
  psAnnounce(PS.mode==='getready'?'ps_get_ready':PS.mode==='over'?'ps_game_over':'');
  psBindInputs();
  psUpdateCanvasLabel();
  if(psResize()!==false)psDraw();
}
function psOpen(){
  if(psRatingBlocking())return;
  psEnsureLoaded();
  PS.auto=true;
  psWriteSave();
  psOpenPanel();
}
function psClose(){
  psEnsureLoaded();
  PS.auto=false;
  PS.open=false;
  psStopLoop();psCancelRepeat();psResetPtr();
  const r=gid('s-rest');if(r)r.classList.remove('playing');
  psAnnounce('');
  psWriteSave();
  const btn=gid('ps-play-btn');
  if(btn&&!btn.disabled&&btn.offsetParent!==null)btn.focus({preventScroll:true});
}
function psNewGame(){
  psEnsureLoaded();
  if(ST.rs<=3){psSetGetReady();return;}
  psStopLoop();psCancelRepeat();psResetPtr();
  PS.g=psNew(Math.random);
  PS.dayBase=0;
  PS.mode='ready';
  psAnnounce('');
  psUpdateCanvasLabel();
  psWriteSave();
  psDraw();
}
function psOnRestStart(){
  psEnsureLoaded();
  psCheckDay();
  psSyncPlayBtn();
  const r=gid('s-rest');
  if(PS.auto&&!psRatingBlocking()&&r&&r.classList.contains('active')){
    psOpenPanel();
  }else if(r){
    PS.open=false;
    psStopLoop();psCancelRepeat();psResetPtr();
    r.classList.remove('playing');
  }
}
function psOnRestRated(){
  psEnsureLoaded();
  psCheckDay();
  psSyncPlayBtn();
  const r=gid('s-rest');
  if(PS.auto&&!psRatingBlocking()&&r&&r.classList.contains('active')&&!psIsOpen()){
    psOpenPanel();
  }
}
function psOnRestTick(){
  const fill=gid('ps-tbar-fill');
  if(fill){
    const pct=ST.restTotal>0?Math.max(0,Math.min(100,Math.round(ST.rs/ST.restTotal*100))):0;
    fill.style.width=pct+'%';
    fill.style.background=ST.rs<=10?'var(--accent)':'var(--brand-amber)';
  }
  if(!psIsOpen())return;
  if(psBlocked()){psPause();return;}
  if(ST.rs<=3&&PS.mode!=='over'&&PS.mode!=='getready'){
    psSetGetReady();
  }else if(ST.rs>3&&PS.mode==='getready'){
    PS.mode=PS.g.over?'over':'ready';
    psAnnounce(PS.mode==='over'?'ps_game_over':'');
    psDraw();
  }
}
function psBeforeEndRest(){
  const r=gid('s-rest');
  const wasOpen=PS.open||!!(r&&r.classList.contains('playing'));
  if(!wasOpen)return;
  PS.open=false;
  psStopLoop();psCancelRepeat();psResetPtr();
  if(PS.mode==='running')PS.mode='ready';
  psWriteSave();
  if(r)r.classList.remove('playing');
  psRaiseShield();
}
function psOnNav(id){
  const r=gid('s-rest');
  if(id==='rest'){
    psEnsureLoaded();
    psCheckDay();
    psSyncPlayBtn();
    if(PS.auto&&!psRatingBlocking()&&r&&r.classList.contains('active')){
      if(!psIsOpen())psOpenPanel();
      else if(psResize()!==false)psDraw();
    }
    return;
  }
  const wasOpen=PS.open||!!(r&&r.classList.contains('playing'));
  PS.open=false;
  psStopLoop();psCancelRepeat();psResetPtr();
  if(r)r.classList.remove('playing');
  if(wasOpen){
    if(PS.mode==='running')PS.mode='ready';
    psWriteSave();
  }
}
function psOnStartDay(){
  psEnsureLoaded();
  psCheckDay();
  if(PS.auto){PS.auto=false;psWriteSave();}
  PS.open=false;
  psStopLoop();psCancelRepeat();psResetPtr();
  const r=gid('s-rest');if(r)r.classList.remove('playing');
}

// ═══ Accidental-tap shield (700 ms when game was open at rest end / Skip) ═══
const PS_SHIELD_MS=700;
const PS_SHIELD_EVENTS=['pointerdown','pointerup','pointermove','pointercancel','touchstart','touchend','touchmove','mousedown','mouseup','click','keydown','keyup','keypress'];
function psSwallowEvent(e){
  if(!PS.shieldOn)return;
  e.preventDefault();
  e.stopImmediatePropagation();
  e.stopPropagation();
}
function psRaiseShield(){
  psRemoveShield();
  psResetPtr();
  PS.shieldOn=true;
  let el=gid('ps-shield');
  if(!el){
    el=document.createElement('div');
    el.id='ps-shield';
    el.setAttribute('aria-hidden','true');
    el.style.cssText='position:fixed;inset:0;z-index:9999;background:transparent;touch-action:none;';
    document.body.appendChild(el);
  }
  el.style.display='block';
  PS.shieldEl=el;
  for(let i=0;i<PS_SHIELD_EVENTS.length;i++)window.addEventListener(PS_SHIELD_EVENTS[i],psSwallowEvent,true);
  PS.shieldTimer=setTimeout(psRemoveShield,PS_SHIELD_MS);
}
function psRemoveShield(){
  if(PS.shieldTimer!==null){clearTimeout(PS.shieldTimer);PS.shieldTimer=null;}
  if(PS.shieldOn){
    PS.shieldOn=false;
    for(let i=0;i<PS_SHIELD_EVENTS.length;i++)window.removeEventListener(PS_SHIELD_EVENTS[i],psSwallowEvent,true);
  }
  if(PS.shieldEl)PS.shieldEl.style.display='none';
}

// ═══ Actions ═══
function psDoMove(dx){
  if(psBlocked()){psPause();return;}
  if(PS.mode==='ready'){psStartFromReady();return;}
  if(PS.mode!=='running')return;
  if(psMove(PS.g,dx)){psUpdateCanvasLabel();psDraw();}
}
function psDoTurn(){
  if(psBlocked()){psPause();return;}
  if(PS.mode==='ready'){psStartFromReady();return;}
  if(PS.mode!=='running')return;
  if(psTurn(PS.g)){psUpdateCanvasLabel();psDraw();}
}
function psDoDown(){
  if(psBlocked()){psPause();return;}
  if(PS.mode==='ready'){psStartFromReady();return;}
  if(PS.mode!=='running')return;
  const res=psStep(PS.g,Math.random);
  if(res.locked){
    psUpdateBest();
    if(res.over){PS.mode='over';psStopLoop();psCancelRepeat();psAnnounce('ps_game_over');}
    psWriteSave();
  }
  psUpdateCanvasLabel();
  psDraw();
  if(PS.mode==='running')psScheduleTick();
}
function psDoDrop(){
  if(psBlocked()){psPause();return;}
  if(PS.mode==='ready'){psStartFromReady();return;}
  if(PS.mode!=='running')return;
  const res=psDrop(PS.g,Math.random);
  psUpdateBest();
  if(res.over){PS.mode='over';psStopLoop();psCancelRepeat();psAnnounce('ps_game_over');}
  psWriteSave();
  psUpdateCanvasLabel();
  psDraw();
  if(PS.mode==='running')psScheduleTick();
}

// ═══ Drawing (DPR-aware, integer cell size, round weight plates) ═══
function psResize(){
  const cv=gid('ps-canvas');if(!cv)return false;
  if(!cv.getContext('2d')){psFailSafe();return false;}
  const stage=cv.parentElement;
  const nav=gid('bnav');
  const vh=window.innerHeight||640;
  const navRect=(nav&&nav.style.display!=='none')?nav.getBoundingClientRect():null;
  const barTop=(navRect&&navRect.height>0)?navRect.top:vh;
  const panel=gid('ps-panel');
  const stageTop=stage?stage.getBoundingClientRect().top:0;
  const cvTop=cv.getBoundingClientRect().top||stageTop;
  const stats=gid('ps-stats');
  const ctl=gid('ps-controls');
  const statsH=stats?stats.getBoundingClientRect().height:48;
  const ctlH=ctl?ctl.getBoundingClientRect().height:48;
  const panelGap=panel?(parseFloat(window.getComputedStyle(panel).rowGap||window.getComputedStyle(panel).gap)||8):8;
  const stageBorder=stage?(parseFloat(window.getComputedStyle(stage).borderBottomWidth)||1):1;
  const spare=12;
  const availH=barTop-cvTop-statsH-ctlH-panelGap*2-stageBorder-spare;
  const scr=gid('s-rest');
  const scrStyle=scr?window.getComputedStyle(scr):null;
  const padX=scrStyle?((parseFloat(scrStyle.paddingLeft)||16)+(parseFloat(scrStyle.paddingRight)||16)):32;
  const availW=Math.min((window.innerWidth||390)-padX-2,448);
  const cell=Math.max(12,Math.min(Math.floor(availH/PS_ROWS),Math.floor(availW/PS_COLS)));
  PS.cell=cell;
  const w=cell*PS_COLS,h=cell*PS_ROWS;
  const dpr=Math.min(window.devicePixelRatio||1,3);
  cv.style.width=w+'px';cv.style.height=h+'px';
  cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);
  const nxt=gid('ps-next');
  if(nxt){
    const nc=Math.max(9,Math.min(14,Math.floor(cell*0.58)));
    const nw=nc*4,nh=nc*3;
    nxt.style.width=nw+'px';nxt.style.height=nh+'px';
    nxt.width=Math.round(nw*dpr);nxt.height=Math.round(nh*dpr);
  }
  return true;
}
function psDrawPlate(ctx,cx,cy,r,color){
  // Outer disc
  ctx.fillStyle=color;
  ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
  // Inner rim ring for weight-plate look
  ctx.strokeStyle='rgba(12,21,18,0.45)';
  ctx.lineWidth=Math.max(1,r*0.14);
  ctx.beginPath();ctx.arc(cx,cy,r*0.68,0,Math.PI*2);ctx.stroke();
  // Centre hole
  ctx.fillStyle='#0C1512';
  ctx.beginPath();ctx.arc(cx,cy,Math.max(1.5,r*0.24),0,Math.PI*2);ctx.fill();
}
function psDraw(){
  if(!PS.g)return false;
  const cv=gid('ps-canvas');if(!cv)return false;
  const dpr=Math.min(window.devicePixelRatio||1,3);
  const c=PS.cell;
  const ctx=cv.getContext('2d');
  if(!ctx){psFailSafe();return false;}
  ctx.setTransform(dpr,0,0,dpr,0,0);
  const W=PS_COLS*c,H=PS_ROWS*c;
  ctx.fillStyle='#0C1512';
  ctx.fillRect(0,0,W,H);
  // Subtle grid dots
  ctx.fillStyle='#1C2B24';
  for(let y=0;y<PS_ROWS;y++)for(let x=0;x<PS_COLS;x++){
    ctx.fillRect(x*c+c/2-1,y*c+c/2-1,2,2);
  }
  const r=Math.max(4,c*0.44);
  // Locked board cells
  for(let y=0;y<PS_ROWS;y++){
    for(let x=0;x<PS_COLS;x++){
      const v=PS.g.board[y][x];
      if(v)psDrawPlate(ctx,x*c+c/2,y*c+c/2,r,PS_COLORS[v]);
    }
  }
  // Active piece (no ghost)
  if(!PS.g.over){
    const cells=psCells(PS.g.cur,PS.g.rot),col=PS_COLORS[PS.g.cur+1];
    for(let i=0;i<cells.length;i++){
      const px=PS.g.x+cells[i][0],py=PS.g.y+cells[i][1];
      if(py>=0&&py<PS_ROWS&&px>=0&&px<PS_COLS)psDrawPlate(ctx,px*c+c/2,py*c+c/2,r,col);
    }
  }
  // Next preview
  const nxt=gid('ps-next');
  if(nxt){
    const nctx=nxt.getContext('2d');
    if(nctx){
      const nw=parseFloat(nxt.style.width)||48,nh=parseFloat(nxt.style.height)||36;
      nctx.setTransform(dpr,0,0,dpr,0,0);
      nctx.fillStyle='#0C1512';nctx.fillRect(0,0,nw,nh);
      const nc=Math.floor(Math.min(nw/4,nh/3));
      const pw=psWidth(PS.g.next,0),ph=psHeight(PS.g.next,0);
      const ox=(nw-pw*nc)/2,oy=(nh-ph*nc)/2;
      const cells=psCells(PS.g.next,0),col=PS_COLORS[PS.g.next+1];
      for(let i=0;i<cells.length;i++){
        psDrawPlate(nctx,ox+cells[i][0]*nc+nc/2,oy+cells[i][1]*nc+nc/2,Math.max(3,nc*0.44),col);
      }
    }
  }
  // Stats & overlays
  const re=gid('ps-rows-v');if(re)re.textContent=PS.g.rows;
  const be=gid('ps-best-v');if(be)be.textContent=PS.best;
  const ov=gid('ps-overlay'),ot=gid('ps-ov-title'),os=gid('ps-ov-sub'),ob=gid('ps-ov-btn');
  if(ov){
    if(PS.mode==='running'){ov.style.display='none';}
    else{
      ov.style.display='flex';
      if(PS.mode==='ready'){
        if(ot)ot.textContent=t('ps_tap_to_play');
        if(os)os.textContent='';
        if(ob)ob.style.display='none';
      }else if(PS.mode==='getready'){
        if(ot)ot.textContent=t('ps_get_ready');
        if(os)os.textContent='';
        if(ob)ob.style.display='none';
      }else if(PS.mode==='over'){
        if(ot)ot.textContent=t('ps_game_over');
        if(os)os.textContent=t('ps_rows')+': '+PS.g.rows+' · '+t('ps_best_today')+': '+PS.best;
        if(ob)ob.style.display='inline-flex';
      }
    }
  }
  return true;
}

// ═══ Input binding (bound once) ═══
let PS_BOUND=false;
function psBindInputs(){
  if(PS_BOUND)return;
  const cv=gid('ps-canvas');if(!cv)return;
  PS_BOUND=true;
  // Never call stopPropagation on pointerdown or touchstart (armRestAudioKick listens on document).
  cv.addEventListener('pointerdown',e=>{
    if(psBlocked()){psPause();return;}
    if(PS.ptrId!==null&&e.pointerId!==PS.ptrId)return;
    if(PS.mode==='ready'){psStartFromReady();return;}
    if(PS.mode!=='running')return;
    PS.ptrId=e.pointerId;
    PS.ptrStartX=PS.ptrLastX=e.clientX;
    PS.ptrStartY=e.clientY;
    PS.ptrTime=Date.now();
    try{cv.setPointerCapture(e.pointerId);}catch(err){}
  });
  cv.addEventListener('pointermove',e=>{
    if(e.pointerId!==PS.ptrId||PS.mode!=='running')return;
    while(e.clientX-PS.ptrLastX>=PS.cell){PS.ptrLastX+=PS.cell;psDoMove(1);}
    while(e.clientX-PS.ptrLastX<=-PS.cell){PS.ptrLastX-=PS.cell;psDoMove(-1);}
  });
  const endPtr=e=>{
    if(e.pointerId!==PS.ptrId)return;
    const dt=Date.now()-PS.ptrTime;
    const totalDx=e.clientX-PS.ptrStartX,totalDy=e.clientY-PS.ptrStartY;
    const dist=Math.hypot(totalDx,totalDy);
    psResetPtr();
    if(PS.mode!=='running')return;
    if(e.type==='pointercancel')return;
    if(dist<10){psDoTurn();}
    else if(totalDy>=PS.cell*1.5&&dt<300&&totalDy>Math.abs(totalDx)*1.5){psDoDrop();}
  };
  cv.addEventListener('pointerup',endPtr);
  cv.addEventListener('pointercancel',endPtr);
  cv.addEventListener('lostpointercapture',e=>{if(e.pointerId===PS.ptrId)psResetPtr();});
  // Tap overlay when ready starts the game (and does nothing else)
  const ov=gid('ps-overlay');
  if(ov)ov.addEventListener('pointerdown',()=>{if(PS.mode==='ready')psStartFromReady();});
  // Hold-to-repeat on Left / Right buttons (220 ms delay, 70 ms repeat)
  const bindHold=(id,dx)=>{
    const btn=gid(id);if(!btn)return;
    const start=()=>{
      psCancelRepeat();
      if(psBlocked()){psPause();return;}
      if(PS.mode==='ready'){psStartFromReady();return;}
      if(PS.mode!=='running')return;
      PS.repDir=dx;
      psDoMove(dx);
      PS.repDelay=setTimeout(()=>{
        if(PS.repDir!==dx||PS.mode!=='running')return;
        PS.repInt=setInterval(()=>{
          if(PS.mode!=='running'){psCancelRepeat();return;}
          psDoMove(dx);
        },70);
      },220);
    };
    btn.addEventListener('pointerdown',start);
    btn.addEventListener('pointerup',psCancelRepeat);
    btn.addEventListener('pointercancel',psCancelRepeat);
    btn.addEventListener('pointerleave',psCancelRepeat);
  };
  bindHold('ps-btn-left',-1);
  bindHold('ps-btn-right',1);
  // Suppress synthetic click firing a second move after pointerdown handled it; still allow keyboard Enter
  [['ps-btn-left',-1],['ps-btn-right',1]].forEach(([id,dx])=>{
    const b=gid(id);if(!b)return;
    b.addEventListener('click',e=>{if(e.detail>0)e.preventDefault();else psDoMove(dx);});
  });
  window.addEventListener('resize',()=>{if(psIsOpen()){if(psResize()!==false)psDraw();}});
  if(document.fonts&&document.fonts.ready){
    document.fonts.ready.then(()=>{if(psIsOpen()){if(psResize()!==false)psDraw();}}).catch(()=>{});
  }
}
function psKeyTargetOk(target){
  if(!target||target===document.body||target===document.documentElement)return true;
  const panel=gid('ps-panel');
  if(panel&&(target===panel||panel.contains(target)))return true;
  return false;
}
document.addEventListener('keydown',e=>{
  if(!psIsOpen())return;
  if(PS.mode!=='running'&&PS.mode!=='ready')return;
  if(psBlocked()){psPause();return;}
  if(!psKeyTargetOk(e.target))return;
  const k=e.key;
  if(k!=='ArrowLeft'&&k!=='ArrowRight'&&k!=='ArrowUp'&&k!=='ArrowDown'&&k!==' ')return;
  e.preventDefault();
  if(PS.mode==='ready'){psStartFromReady();return;}
  if(k==='ArrowLeft')psDoMove(-1);
  else if(k==='ArrowRight')psDoMove(1);
  else if(k==='ArrowUp')psDoTurn();
  else if(k==='ArrowDown')psDoDown();
  else if(k===' ')psDoDrop();
});
function psFreezeOnHide(){
  psRemoveShield();
  psResetPtr();
  const r=gid('s-rest');
  if(!PS.open&&!(r&&r.classList.contains('playing')))return;
  psStopLoop();psCancelRepeat();
  if(PS.mode==='running'){PS.mode='ready';psWriteSave();if(psIsOpen())psDraw();}
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){psFreezeOnHide();return;}
  try{psCheckDay();}catch(e){psFailSafe();}
});
window.addEventListener('pagehide',psFreezeOnHide);
