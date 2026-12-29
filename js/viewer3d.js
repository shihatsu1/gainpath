// GainPath: optional interactive 3D exercise viewer ("Turn and zoom")
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
// Loads vendor/ttf-viewer-2.2.4.min.js lazily via loadLib('viewer').
// Never touches workout state; errors stay inside the viewer dialog.
let V3D_PLAYER=null,V3D_SEQ=0,V3D_SLUG='',V3D_NAME='',V3D_OPEN=false;
// Asked once: every probe opens a WebGL context, and phones allow only a few.
let V3D_OK=null;
function v3dSupported(){
  if(V3D_OK!==null)return V3D_OK;
  try{
    const gl=typeof window.DecompressionStream==='function'&&document.createElement('canvas').getContext('webgl2');
    V3D_OK=!!gl;
    if(gl){const x=gl.getExtension('WEBGL_lose_context');if(x)x.loseContext();}
  }catch(e){V3D_OK=false;}
  return V3D_OK;
}
function v3dReducedMotion(){
  try{return !!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);}catch(e){return false;}
}
function v3dDispose(){
  const p=V3D_PLAYER;V3D_PLAYER=null;
  if(!p)return;
  try{p.pause&&p.pause();}catch(e){}
  try{
    const old=p.canvas||gid('v3d-canvas');
    const gl=p.renderer&&p.renderer.getContext?p.renderer.getContext():(old&&(old.getContext('webgl2')||old.getContext('webgl')));
    if(p.dispose)p.dispose();
    if(gl){const ext=gl.getExtension('WEBGL_lose_context');if(ext)ext.loseContext();}
    // A canvas whose WebGL context was force-lost cannot acquire a fresh context on reopen.
    if(old&&old.parentNode){
      const fresh=document.createElement('canvas');
      fresh.id=old.id;fresh.className=old.className;
      if(old.getAttribute('aria-label'))fresh.setAttribute('aria-label',old.getAttribute('aria-label'));
      fresh.setAttribute('role','img');fresh.tabIndex=0;fresh.onkeydown=v3dKey;
      old.parentNode.replaceChild(fresh,old);
    }
  }catch(e){}
}
function v3dSetStatus(msg,retry){
  const el=gid('v3d-status'),rb=gid('v3d-retry');
  if(el){el.textContent=msg||'';el.style.display=msg?'block':'none';}
  if(rb){rb.style.display=retry?'inline-flex':'none';}
}
function v3dSyncPlayBtn(){
  const b=gid('v3d-play');if(!b)return;
  const playing=!!(V3D_PLAYER&&V3D_PLAYER.playing);
  b.textContent=t(playing?'v3d_pause':'v3d_play');
  b.setAttribute('aria-pressed',playing?'true':'false');
}
function v3dMountButton(pic,ex){
  if(!pic||!ex||ex.custom||!ex.webp||!isBuiltInEx(ex.name)||!v3dSupported())return;
  const slug=exSlug(EX_OLD_NAME[ex.name]||ex.name);
  if(!EX_3D[slug])return;
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='bs v3d-open-btn';
  btn.onclick=function(){btn.focus();openViewer3D(slug,exDisplayName(ex.name));};
  btn.innerHTML='<i class="ti ti-rotate-clockwise" aria-hidden="true"></i> '+esc(t('v3d_open_btn'));
  pic.appendChild(btn);
}
function v3dRetry(){
  if(!V3D_OPEN||!V3D_SLUG)return;
  v3dLoad(V3D_SLUG,V3D_NAME);
}
async function v3dLoad(slug,name){
  const entry=EX_3D[slug];
  if(!entry)return;
  const my=++V3D_SEQ;
  const frame=gid('v3d-frame'),playBtn=gid('v3d-play'),halfBtn=gid('v3d-half'),resetBtn=gid('v3d-reset');
  if(frame){frame.value='0';frame.disabled=true;}
  if(playBtn)playBtn.disabled=true;
  if(halfBtn){halfBtn.disabled=true;halfBtn.setAttribute('aria-pressed','false');}
  if(resetBtn)resetBtn.disabled=true;
  v3dSetStatus(t('v3d_loading'),false);
  try{
    await loadLib('viewer');
    if(my!==V3D_SEQ||!V3D_OPEN)return;
    const EP=window.GPViewer&&window.GPViewer.ExercisePlayer;
    if(typeof EP!=='function')throw new Error('viewer missing');
    const cv=gid('v3d-canvas');
    if(!cv)throw new Error('canvas missing');
    if(!V3D_PLAYER){
      V3D_PLAYER=new EP(cv,{
        data:'models',
        background:'#eeeeee',
        onFrame:function(i){const f=gid('v3d-frame');if(f&&document.activeElement!==f)f.value=String(i);}
      });
    }
    const ok=await V3D_PLAYER.load(entry[0],'male',entry[2]||[]);
    if(!ok||my!==V3D_SEQ||!V3D_OPEN)return;
    const c=V3D_PLAYER.controls;
    if(c){
      const d=typeof c.getDistance==='function'?c.getDistance():0;
      c.autoRotate=false;
      c.enablePan=true;
      if(d>0){c.minDistance=d*0.18;c.maxDistance=d*1.8;}
    }
    V3D_PLAYER.speed=1;
    if(frame){
      frame.max=String(Math.max(0,(V3D_PLAYER.frames||1)-1));
      frame.value='0';
      frame.disabled=false;
    }
    if(playBtn)playBtn.disabled=false;
    if(halfBtn)halfBtn.disabled=false;
    if(resetBtn)resetBtn.disabled=false;
    if(v3dReducedMotion())V3D_PLAYER.pause();
    else V3D_PLAYER.play();
    v3dSyncPlayBtn();
    v3dSetStatus('',false);
  }catch(e){
    if(my!==V3D_SEQ||!V3D_OPEN)return;
    v3dDispose();
    v3dSetStatus(t('v3d_load_failed'),true);
  }
}
function openViewer3D(slug,name){
  try{
    if(!EX_3D[slug]||!v3dSupported())return;
    const dlg=gid('v3d-dialog');
    if(!dlg)return;
    V3D_SLUG=slug;V3D_NAME=name||'';V3D_OPEN=true;
    gid('v3d-title').textContent=V3D_NAME;
    const cv=gid('v3d-canvas');
    if(cv)cv.setAttribute('aria-label',t('v3d_canvas_aria').replace('{name}',V3D_NAME));
    dlg.style.display='flex';
    document.body.style.overflow='hidden';
    modalOpen('v3d-dialog',closeViewer3D);
    v3dLoad(slug,V3D_NAME);
  }catch(e){
    closeViewer3D();
  }
}
function closeViewer3D(){
  V3D_OPEN=false;
  V3D_SEQ++;
  v3dDispose();
  const dlg=gid('v3d-dialog');
  if(dlg)dlg.style.display='none';
  modalClose('v3d-dialog');
  if(!MODAL_STACK.length)document.body.style.overflow='';
}
function v3dTogglePlay(){
  if(!V3D_PLAYER)return;
  if(V3D_PLAYER.playing)V3D_PLAYER.pause();else V3D_PLAYER.play();
  v3dSyncPlayBtn();
}
function v3dToggleHalf(){
  if(!V3D_PLAYER)return;
  V3D_PLAYER.speed=V3D_PLAYER.speed===1?0.5:1;
  const b=gid('v3d-half');
  if(b)b.setAttribute('aria-pressed',V3D_PLAYER.speed!==1?'true':'false');
}
function v3dResetView(){
  if(!V3D_PLAYER)return;
  try{
    if(V3D_PLAYER.home&&V3D_PLAYER.look)V3D_PLAYER.look(V3D_PLAYER.home);
    if(V3D_PLAYER.wake)V3D_PLAYER.wake();
  }catch(e){}
}
// Arrow keys turn, + and - zoom, for anyone who can't drag or pinch.
function v3dKey(e){
  const p=V3D_PLAYER,d={ArrowLeft:[-.15,0,1],ArrowRight:[.15,0,1],ArrowUp:[0,-.12,1],ArrowDown:[0,.12,1],'+':[0,0,.88],'=':[0,0,.88],'-':[0,0,1.14]}[e.key];
  if(!p||!d||e.metaKey||e.ctrlKey||e.altKey)return;
  e.preventDefault();
  const c=p.controls,a=p.camera.position,o=c.target,x=a.x-o.x,y=a.y-o.y,z=a.z-o.z,len=Math.hypot(x,y,z)||1;
  const r=Math.min(c.maxDistance,Math.max(c.minDistance,len*d[2])),th=Math.atan2(x,z)+d[0],ph=Math.min(3,Math.max(.1,Math.acos(y/len)+d[1]));
  a.set(o.x+r*Math.sin(ph)*Math.sin(th),o.y+r*Math.cos(ph),o.z+r*Math.sin(ph)*Math.cos(th));
  c.update();p.wake();
}
function v3dSeek(val){
  if(!V3D_PLAYER)return;
  V3D_PLAYER.pause();
  V3D_PLAYER.seek(Number(val)||0);
  v3dSyncPlayBtn();
}
