// GainPath: the GAINPATH MATH section
// A plain script (not a module) sharing one global scope with the other
// js/ files; index.html sets the load order. Map: docs/index-section-map.md
// ═══ GAINPATH MATH — estimation, progression and unit conversion ═══
// Every formula that turns logged data into a proposed weight lives here:
// starting-weight estimates (getAIEstimatedWeight, LIFT_REL/liftEstimate),
// RIR progression (suggestWeight), body-weight scaling (bwScale, bwAt/curBW),
// rep re-targeting (carriedWeight), ease-back after a break (breakSuggest),
// gear snapping (roundToGymWeight) and kg↔lbs conversion (convertUnitData).
// Rules for this section: no DOM access, no storage writes, no UI strings.
// It reads ST/CFG and these helpers defined elsewhere: EXPOOL, EXPOOL_F, EX,
// equipRank, mwKey, dkey, dkDay. Covered by npm run test:units, which also
// fails if this section ever calls gid/document/innerHTML/save*/localStorage.
const WU_RAMPS={1:[0.5],2:[0.4,0.65],3:[0.4,0.6,0.8]};
// Typing-error guards (not training rules), in the given or active unit.
function maxWeight(unit){return(unit||CFG.unit)==='lbs'?2200:1000;}
function bwBounds(unit){return(unit||CFG.unit)==='lbs'?{min:66,max:880}:{min:30,max:400};}
// Shared comparison for derived PRs, badge events and live announcements.
function prBeats(name,s,cur){
  const meta=exerciseMeta(name);
  return !!s.done&&s.t!=='w'&&!(meta&&(meta.noPR||isMobility(meta)))&&(s.w!==0||!!(meta&&meta.holdSecs))&&(!cur||s.w>cur.w||(s.w===cur.w&&s.r>cur.r));
}
// Expiry only affects reads: retain the user's typed plan, including its weight.
function plannedWeight(ex){
  if(ex.plannedW===undefined||ex.plannedWAt===undefined)return ex.plannedW;
  const at=ex.plannedWAt,day=dkey(new Date(at));
  const expired=ST.history.some(h=>(h.fin!==undefined?h.fin>at:h.dk>day)&&(h.exercises||[]).some(e=>e.name===ex.name&&!e.deload&&(e.sets||[]).some(s=>s.done&&s.t!=='w')));
  return expired?undefined:ex.plannedW;
}
function sessionStartWeight(ex,deload){
  const saved=getSavedWeight(ex.name,ex.note==='bodyweight');
  const planW=plannedWeight(ex);
  const w=planW!==undefined?planW:(saved!==undefined?carriedWeight(ex):(ex.note==='bodyweight'?0:(CFG.startingWeights==='ai'?getAIEstimatedWeight(ex):defaultW(ex))));
  const start={w,deload:deload?true:undefined,firstTime:saved===undefined};
  if(!deload&&planW===undefined&&isBuiltInEx(ex.name)&&LIFT_REL[ex.name]&&ex.note!=='bodyweight'&&!ex.holdSecs&&!isMobility(ex)){
    const hist=exHistory(ex.name),last=hist[hist.length-1],normal=hist.filter(s=>!s.deload).slice(-1)[0];
    const dk=last&&ST.history[last.idx].dk,days=dk?dkDay(dkey(new Date()))-dkDay(dk):0;
    if(days>=28&&(!normal||normal.exFeel!=='hard'&&normal.exFeel!=='max')){
      // The reps buildSets() will show (carried from last session), not just the Settings target.
      const reps=isPyramidEx(ex)?12:(ex.plannedR||getSavedReps(ex.name)||CFG.prefReps);
      const own=liftStrength(ex.name),est=liftEstimate(ex,reps,28);
      if(own&&est&&est.src!==null&&own.e<est.e*.85){
        const next=snapEstimate(ex,est.w);
        if(next>w){start.w=next;start.prefill={from:w,src:est.src,weeks:Math.floor(days/7)};}
      }
    }
  }
  return start;
}
function deloadSets(n){return Math.max(1,Math.round(n*2/3));}
// What an empty bar or plate-loaded machine weighs; falsy when plates don't apply (cables, pin stacks).
function plateBase(ex){return equipRank(ex)===0?(CFG.unit==='lbs'?45:20):ex.machine&&ST.mw[mwKey(ex.name)];}
// The heaviest real weight at or under target, never above limit (deloads, their warm-ups, drop sets).
function snapLighter(ex,target,limit){
  const step=CFG.unit==='lbs'?5:2.5;
  let w=Math.floor(target/step+1e-9)*step;
  if(!ex.holdSecs&&ex.note!=='bodyweight'){
    if(isHandWeight(ex)){
      if(handOwned(ex,false).length)w=roundToGymWeight(ex,target,'down');
      else{
        const rack=equipRank(ex)===6?handOwned(ex):handRack(ex);
        w=0;for(const size of rack)if(size<=target+1e-9)w=size;
      }
    }else{
      const base=plateBase(ex);
      if(base>0){
        if(gymHasPlateInventory()&&target>=base)w=roundToGymWeight(ex,target,'down',base);
        if(limit>=base)w=Math.max(base,w);
      }
    }
  }
  return w>0?Math.min(limit,w):limit;
}
function deloadWeight(ex,w){return w>0?snapLighter(ex,w*.9,w):w;}
function dropWeight(ex,w){return w>0?snapLighter(ex,w*.7,w):0;}
// Pyramid set number i (0 = first): the nearest owned weight to the plain step, the lower one on a
// tie, never under the first set. Gear with wide gaps can repeat a weight; the reps still step down.
function pyramidWeight(ex,first,i){
  if(!i)return Math.max(0,first);
  const w=Math.max(0,Math.round((first+weightIncrement(ex)*i)*2)/2);
  if(!(isHandWeight(ex)||plateBase(ex)>0))return w;
  const lo=roundToGymWeight(ex,w,'down'),hi=roundToGymWeight(ex,w,'up');
  return Math.max(first,w-lo<=hi-w?lo:hi);
}
function buildSets(ex,savedW,deload,manualWeight){
  const sets=[];const baseW=savedW!==undefined?savedW:defaultW(ex);
  // plannedR first: it is an explicit choice the user just made on the day-edit
  // screen, so it must outrank the reps carried over from last session. With it
  // second, every exercise with any history ignored the reps you had just typed.
  const nSets=ex.plannedSets||CFG.prefSets;const reps=ex.plannedR||getSavedReps(ex.name)||CFG.prefReps;
  const workW=w=>deload?(manualWeight?baseW:deloadWeight(ex,w)):w;
  const count=deload?deloadSets(nSets):nSets;
  if(isPyramidEx(ex)){
    const pReps=pyramidReps(nSets);
    for(let i=0;i<count;i++)sets.push({t:'x',w:workW(pyramidWeight(ex,baseW,i)),r:pReps[i],done:false});
  }else{
    const w=workW(baseW);
    for(let i=0;i<count;i++){sets.push({t:'x',w,r:ex.holdSecs?0:reps,done:false});}
  }
  const wuBase=deload&&sets.length?sets[0].w:baseW;
  if(!CFG.warmup||!ex.doWU||!(wuBase>0))return sets;
  const ramp=WU_RAMPS[CFG.wuSteps]||WU_RAMPS[1];
  return ramp.map(pct=>{
    const target=wuBase*pct;
    let w=Math.round(target*2)/2;
    if(deload)w=snapLighter(ex,target,wuBase);
    else{const snapped=roundToGymWeight(ex,w,'up');if(snapped<wuBase)w=snapped;}
    return{t:'w',w,r:CFG.wuReps,done:false};
  }).concat(sets);
}
// Reps set during a workout carry over: the first completed work set of the
// last session becomes the default rep target next time (timed holds excluded —
// their r is seconds held, and pyramid style keeps its computed scheme).
// A Settings rep-target change (CFG.prefRepsChangedAt, stamped by
// setSettingReps/commitRepsCustom) immediately overrides that carry-over
// again — otherwise changing the preference had no visible effect on any
// exercise you'd already logged, only ones you'd never done. Once you log a
// session after that change, its actual reps resume carrying over as normal.
// Day-granularity only (dk, not a precise timestamp): changing the
// preference and logging a different rep count for the same exercise later
// the same calendar day is the one edge case this can't distinguish.
// Sessions that logged this exercise, minus deload ones (tagged deload:true
// per exercise): a planned light day is never carried
// forward, so the session after it resumes from the last normal one. If a
// deload is all there is, it is used.
function chronologicalHistory(){return ST.history.map((h,idx)=>({h,idx})).sort((a,b)=>{const day=h=>h.dk||((h.date&&!isNaN(new Date(h.date)))?dkey(new Date(h.date)):String(h.date||''));return day(a.h).localeCompare(day(b.h))||String(a.h.cid||'').localeCompare(String(b.h.cid||''),undefined,{numeric:true})||a.idx-b.idx;});}
function carrySessions(exName){
  const all=chronologicalHistory().map(x=>x.h).filter(h=>h.exercises&&h.exercises.some(e=>e.name===exName&&(e.sets||[]).some(s=>s.done&&s.t!=='w')));
  const live=all.filter(h=>!h.exercises.find(e=>e.name===exName).deload);
  return live.length?live:all;
}
function getSavedReps(exName){
  const meta=exerciseMeta(exName);if(meta&&meta.holdSecs)return undefined;
  const hist=carrySessions(exName);
  if(!hist.length)return undefined;
  const session=hist[hist.length-1];
  if(CFG.prefRepsChangedAt&&session.dk&&session.dk<=CFG.prefRepsChangedAt)return undefined;
  const last=session.exercises.find(e=>e.name===exName);
  const ws=(last.sets||[]).filter(s=>s.done&&s.t!=='w'&&s.r>0);
  return ws.length?ws[0].r:undefined;
}
function getSavedWeight(exName,isBW){
  const hist=carrySessions(exName);
  if(!hist.length)return undefined;
  const last=hist[hist.length-1].exercises.find(e=>e.name===exName);
  if(!last)return undefined;
  const ws=last.sets.filter(s=>s.done&&s.t!=='w'&&(isBW?s.w!==0:s.w>0));
  return ws.length?Math.max(...ws.map(s=>s.w)):undefined;
}
// Last session's weight, re-targeted when the rep target has since changed
// (Settings preference or a day-plan rep count): 60kg×10 → ~68.5kg×5, using the
// same Epley rep↔1RM relation as e1rm() (reps capped at 15, beyond which the
// formula overestimates). Bodyweight and timed holds are left as-is. Pyramid
// carries its base (lightest work set): carrying the top set raised the whole
// pyramid two increments every session with no Apply tap.
function carriedWeight(ex){
  const isBW=ex.note==='bodyweight',saved=getSavedWeight(ex.name,isBW);
  if(saved===undefined||isBW||ex.holdSecs)return saved;
  const last=lastSessionEx(ex.name);
  if(isPyramidEx(ex)){const xs=last?(last.sets||[]).filter(s=>s.done&&s.t==='x'&&s.w>0):[];return xs.length?Math.min(...xs.map(s=>s.w)):saved;}
  const top=last&&(last.sets||[]).find(s=>s.done&&s.t!=='w'&&s.w===saved);
  const r=ex.plannedR||getSavedReps(ex.name)||CFG.prefReps;
  if(!top||!(top.r>0)||top.r===r)return saved;
  const w=saved*(1+Math.min(top.r,15)/30)/(1+Math.min(r,15)/30);
  return roundToGymWeight(ex,Math.round(w*2)/2,'nearest');
}
// Back after 4+ weeks off: Bosquet et al. 2013 (meta-analysis, 103 studies)
// found maximal strength essentially unchanged up to ~4 weeks of cessation,
// with losses growing after that. No primary source pins the size precisely,
// so this is a conservative easing (−10% for 4–8 weeks, −15% beyond) offered as
// an Apply/Dismiss chip — the old weight stays unless the user taps Apply.
// The break is the body part's, not the lift's: rows skipped for 6 weeks
// while pulldowns were trained weekly is no break, so the weeks count from the
// last session with a logged work set for any exercise of the same mg.
function breakSuggest(ex,curW){
  if(ex.note==='bodyweight'||ex.holdSecs||isMobility(ex)||!(curW>0))return null;
  if(!exHistory(ex.name).length)return null;
  const mg=ex.mg||(exerciseMeta(ex.name)||{}).mg;let dk=null;
  ST.history.forEach(h=>{if(h.dk&&!(dk&&h.dk<=dk)&&(h.exercises||[]).some(e=>(e.name===ex.name||(mg&&(exerciseMeta(e.name)||{}).mg===mg))&&(e.sets||[]).some(s=>s.done&&s.t!=='w')))dk=h.dk;});
  if(!dk)return null;
  const weeks=Math.floor((dkDay(dkey(new Date()))-dkDay(dk))/7);
  if(weeks<4)return null;
  const newW=roundToGymWeight(ex,Math.round(curW*(weeks>=8?.85:.9)*2)/2,'down');
  return newW<curW?{newW,weeks}:null;
}
// ═══ RELATED-LIFT SYNC — see docs/superpowers/plans/2026-09-25-lift-sync.md ═══
// Free-weight lifts grouped by movement pattern: [family, ratio of this lift's
// e1RM to the family reference lift (ratio 1), 'b' bar | 'd' dumbbell (ratio
// is per hand) | 'c' cable stack, 1 = isolation]. Ratios are from comparison
// studies where they exist (DB bench ≈72–83% of barbell for both hands,
// incline ≈0.78–0.82 of flat, front ≈0.8 of back squat) and coaching norms
// otherwise. Cable stacks read differently per station (pulley ratio, stack
// increments), so cables are a lower-confidence ballpark: they can be
// estimated from free weights or other cables, but a cable number never feeds
// a free-weight estimate, and they never get a sync chip. Machines and
// bodyweight moves are absent: plate-loaded leverage and sled tare vary too
// much to convert at all.
const LIFT_REL={
  'Barbell bench press':['press_h',1,'b'],'Barbell decline bench press':['press_h',1,'b'],'Barbell incline bench press':['press_h',.8,'b'],
  'Barbell floor press':['press_h',.9,'b'],'Barbell close-grip bench press':['press_h',.88,'b'],
  'Dumbbell bench press':['press_h',.39,'d'],'Dumbbell decline bench press':['press_h',.39,'d'],'Dumbbell incline bench press':['press_h',.31,'d'],
  'Dumbbell neutral bench press':['press_h',.37,'d'],'Dumbbell floor press':['press_h',.36,'d'],'Dumbbell close-grip floor press':['press_h',.32,'d'],
  'Dumbbell chest fly':['press_h',.17,'d',1],'Dumbbell incline chest fly':['press_h',.15,'d',1],'Dumbbell decline chest fly':['press_h',.17,'d',1],
  'Barbell overhead press':['press_v',1,'b'],'Barbell seated shoulder press':['press_v',.95,'b'],'Barbell push press':['press_v',1.2,'b'],
  'Dumbbell seated overhead press':['press_v',.4,'d'],'Dumbbell Arnold press':['press_v',.35,'d'],
  'Barbell squat':['squat',1,'b'],'Box squat':['squat',.95,'b'],'Barbell front squat Olympic':['squat',.8,'b'],
  'Barbell walking lunge':['squat',.45,'b'],'Barbell step-up':['squat',.4,'b'],'Dumbbell goblet squat':['squat',.3,'d'],'Dumbbell sumo squat':['squat',.3,'d'],
  'Dumbbell front rack squat':['squat',.25,'d'],'Dumbbell heels-up goblet squat':['squat',.25,'d'],'Bulgarian split squat':['squat',.2,'d'],
  'Dumbbell forward lunge':['squat',.2,'d'],'Walking lunge':['squat',.2,'d'],'Dumbbell reverse lunge':['squat',.2,'d'],'Dumbbell step-up':['squat',.18,'d'],
  'Barbell deadlift':['hinge',1,'b'],'Barbell sumo deadlift':['hinge',1,'b'],'Barbell rack pull':['hinge',1.1,'b'],'Barbell Romanian deadlift':['hinge',.7,'b'],
  'Barbell stiff-leg deadlifts':['hinge',.65,'b'],'Barbell high-bar good morning':['hinge',.35,'b'],'Dumbbell Romanian deadlift':['hinge',.3,'d'],
  'Dumbbell sumo deadlift':['hinge',.35,'d'],'Dumbbell single-leg stiff-leg deadlift':['hinge',.15,'d'],
  'Barbell bent over row':['row',1,'b'],'Barbell pronated Pendlay row':['row',.9,'b'],'Yates row':['row',1.05,'b'],'Dumbbell single-arm row':['row',.5,'d'],
  'Kroc row':['row',.55,'d'],'Dumbbell laying incline row':['row',.4,'d'],'Incline dumbbell row':['row',.4,'d'],
  'Barbell curl':['curl',1,'b',1],'EZ bar curl':['curl',1,'b',1],'Wide-grip barbell curl':['curl',.95,'b',1],'Barbell drag curl':['curl',.8,'b',1],
  'EZ bar preacher curl':['curl',.85,'b',1],'Barbell reverse curl':['curl',.7,'b',1],'EZ bar reverse curl':['curl',.7,'b',1],
  'Dumbbell curl':['curl',.45,'d',1],'Dumbbell hammer curl':['curl',.5,'d',1],'Cross-body hammer curl':['curl',.48,'d',1],
  'Dumbbell incline curl':['curl',.38,'d',1],'Dumbbell concentration curl':['curl',.42,'d',1],'Dumbbell spider curl':['curl',.38,'d',1],'Dumbbell Zottman curl':['curl',.4,'d',1],
  'Barbell skull crusher':['tri_ext',1,'b',1],'EZ bar overhead tricep extension':['tri_ext',.9,'b',1],'Dumbbell skull crusher':['tri_ext',.4,'d',1],
  'Dumbbell single-arm overhead tricep extension':['tri_ext',.3,'d',1],
  'Barbell shrug':['shrug',1,'b'],'Dumbbell shrug':['shrug',.45,'d'],
  'Barbell upright row':['upright',1,'b'],'Barbell high pull':['upright',1.1,'b'],'Dumbbell high pull':['upright',.45,'d'],
  'Barbell hip thrust':['thrust',1,'b'],'Barbell glute bridge':['thrust',.9,'b'],'B-stance barbell hip thrust':['thrust',.6,'b'],
  'Dumbbell hip thrust':['thrust',.35,'d'],'Dumbbell single-leg hip thrust':['thrust',.2,'d'],
  'Dumbbell lateral raise':['raise',1,'d',1],'Dumbbell front raise':['raise',1.1,'d',1],'Dumbbell scaption raise':['raise',1,'d',1],
  'Dumbbell rear delt fly':['raise',.9,'d',1],'Dumbbell laying rear delt fly':['raise',.9,'d',1],
  'Dumbbell seated rear delt fly':['raise',.9,'d',1],'Prone dumbbell Y-raise':['raise',.5,'d',1],
  'Barbell calf raises':['calf',1,'b'],'Dumbbell calf raise':['calf',.35,'d'],'Dumbbell single-leg calf raise':['calf',.2,'d'],
  'Cable pec fly':['press_h',.15,'c',1],'Cable decline chest fly':['press_h',.15,'c',1],'Cable incline chest fly':['press_h',.12,'c',1],'Cable standing single-arm chest fly':['press_h',.12,'c',1],
  'Machine pulldown':['row',.9,'c'],'Underhand pulldown':['row',.9,'c'],'Machine seated cable row':['row',.9,'c'],'Wide-grip cable row':['row',.85,'c'],
  'Single-arm lat pulldown':['row',.45,'c'],'Straight arm cable pulldown':['row',.4,'c',1],'Cable rope pullover':['row',.35,'c',1],'Cable face pull':['row',.35,'c',1],
  'Cable low single-arm lateral raise':['raise',.8,'c',1],'Cable bar front raise':['raise',.9,'c',1],'Cable Y-raise':['raise',.5,'c',1],'Cable high reverse fly':['raise',.9,'c',1],'Cross-cable reverse fly':['raise',.9,'c',1],
  'Cable bar curl':['curl',.9,'c',1],'Cable rope hammer curl':['curl',.85,'c',1],'Cable spider curl':['curl',.7,'c',1],
  'Cable bar pushdown':['tri_ext',1.1,'c',1],'Cable rope pushdown':['tri_ext',.9,'c',1],'Cable rope overhead tricep extension':['tri_ext',.9,'c',1],'Cable tricep kickback':['tri_ext',.25,'c',1],
  'Cable shrug':['shrug',.8,'c'],'Cable pull-through':['hinge',.25,'c'],
  // 'k' = kettlebell (ratio per bell, or the one bell for two-hand holds):
  // the matching dumbbell lift's ratio, since no kettlebell comparison study
  // is graded yet. Two-way, treated as a dumbbell: it is estimated from and
  // feeds barbell, dumbbell and other kettlebell lifts, and gets a sync chip.
  // 'K' = a kettlebell lift that is a target only (never a source, no sync
  // chip): what limits it is grip or balance (bottoms-up, Z press, Larsen,
  // guillotine, long lever, single-leg, cossack, curtsy, step-up, half
  // kneeling, kickstand) or it is several lifts in one (thruster, clean and
  // press, jerk, push press), so its number says little about plain strength.
  // Swings, snatches, carries, core and wrist moves have no entry at all.
  // 'D' = the same target-only rule for the dumbbell lifts added with the
  // MuscleWiki catalogue; the dumbbell lifts above keep type 'd'.
  // 'B' = the same again for barbell lifts from that catalogue (Zercher,
  // single-leg, cossack, curtsy, step-up, Olympic lifts...), treated as 'b'.
  'Kettlebell goblet squat':['squat',.3,'k'],'Kettlebell Romanian deadlift':['hinge',.3,'k'],'Kettlebell sumo deadlift':['hinge',.35,'k'],'Kettlebell single-arm row':['row',.5,'k'],'Kettlebell floor press':['press_h',.36,'k'],'Kettlebell single-arm press':['press_h',.34,'k'],'Kettlebell upright row':['upright',.6,'k'],'Kettlebell curl':['curl',.75,'k',1],'Kettlebell overhead tricep extension':['tri_ext',.8,'k',1],
  'Kettlebell deadlift single':['hinge',.35,'k'],'Kettlebell suitcase deadlift':['hinge',.25,'k'],'Kettlebell single-leg deadlift':['hinge',.15,'K'],'Kettlebell box squat':['squat',.3,'k'],'Kettlebell front rack squat':['squat',.25,'k'],'Kettlebell cossack squat':['squat',.15,'K'],'Kettlebell reverse lunge':['squat',.25,'k'],'Kettlebell lateral lunge':['squat',.2,'k'],'Kettlebell step-up':['squat',.18,'K'],'Kettlebell calf raise':['calf',.35,'k'],
  'Kettlebell glute bridge':['thrust',.3,'k'],'Kettlebell hip thrust':['thrust',.35,'k'],'Kettlebell bench press':['press_h',.39,'k'],'Kettlebell incline bench press':['press_h',.31,'k'],'Kettlebell floor fly':['press_h',.17,'k',1],'Kettlebell seated overhead press':['press_v',.4,'k'],'Kettlebell push press':['press_v',.45,'K'],'Kettlebell Z press':['press_v',.33,'K'],'Kettlebell front raise':['raise',1.6,'k',1],
  'Kettlebell single-arm floor press':['press_h',.34,'k'],'Kettlebell single-arm chest press':['press_h',.37,'k'],'Kettlebell pec fly':['press_h',.17,'k',1],'Kettlebell single-arm lateral raise':['raise',.9,'k',1],'Kettlebell shrug':['shrug',.45,'k'],'Kettlebell row':['row',.4,'k'],'Kettlebell gorilla row':['row',.45,'k'],'Kettlebell rear delt row':['row',.35,'k'],'Kettlebell single-arm rear delt fly':['raise',.8,'k',1],'Kettlebell drag curl':['curl',.65,'k',1],
  'Kettlebell concentration curl':['curl',.4,'k',1],'Kettlebell preacher curl':['curl',.7,'k',1],'Kettlebell reverse curl':['curl',.5,'k',1],'Kettlebell goblet curl':['curl',.65,'k',1],'Kettlebell skull crusher':['tri_ext',.7,'k',1],'Kettlebell Tate press':['tri_ext',.3,'k',1],
  'Kettlebell thruster':['press_v',.38,'K'],'Kettlebell clean and press':['press_v',.38,'K'],'Kettlebell goblet good morning':['hinge',.2,'k'],'Kettlebell staggered deadlift':['hinge',.25,'k'],
  'Kettlebell bottoms-up overhead press':['press_v',.25,'K'],'Kettlebell bottoms-up single-arm overhead press':['press_v',.25,'K'],'Kettlebell kneeling bottoms-up overhead press':['press_v',.22,'K'],'Kettlebell single-arm Z press':['press_v',.3,'K'],'Kettlebell alternating Z press':['press_v',.33,'K'],'Kettlebell single-arm push press':['press_v',.42,'K'],'Kettlebell long-lever lateral raise':['raise',.6,'K',1],'Kettlebell incline shrug':['shrug',.35,'k'],'Kettlebell shrug single':['shrug',.7,'k'],'Kettlebell silverback shrug':['shrug',.35,'k'],
  'Kettlebell upright row single':['upright',.3,'k'],'Kettlebell single-arm Pendlay row':['row',.45,'k'],'Kettlebell single-arm row on bench':['row',.5,'k'],'Kettlebell alternating row':['row',.4,'k'],'Kettlebell row single':['row',.7,'k'],'Kettlebell rear delt row double':['row',.25,'k'],'Kettlebell single-arm rear delt row':['row',.28,'k'],'Kettlebell single-arm curl':['curl',.45,'k',1],'Kettlebell single-arm reverse curl':['curl',.3,'k',1],'Kettlebell decline skull crusher':['tri_ext',.7,'k',1],
  'Kettlebell Larsen press':['press_h',.33,'K'],'Kettlebell single-arm Larsen press':['press_h',.3,'K'],'Kettlebell guillotine bench press':['press_h',.28,'K'],'Kettlebell high incline bench press':['press_h',.27,'k'],'Kettlebell single-arm incline chest press':['press_h',.29,'k'],'Kettlebell single-arm floor fly':['press_h',.15,'k',1],'Kettlebell single-arm chest fly':['press_h',.15,'k',1],
  'Kettlebell alternating curtsy lunge':['squat',.2,'K'],'Kettlebell alternating forward lunge':['squat',.2,'k'],'Kettlebell alternating lateral lunge':['squat',.2,'k'],'Kettlebell alternating reverse lunge':['squat',.2,'k'],'Kettlebell alternating single-arm thruster':['press_v',.35,'K'],'Kettlebell assisted Bulgarian split squat':['squat',.2,'K'],'Kettlebell chest press single':['press_h',.6,'k'],'Kettlebell clean and jerk':['press_v',.45,'K'],'Kettlebell conventional deadlift double':['hinge',.35,'k'],
  'Kettlebell deficit reverse lunge':['squat',.22,'k'],'Kettlebell figure-four hip thrust':['thrust',.18,'K'],'Kettlebell forward lunge double':['squat',.2,'k'],'Kettlebell front rack cossack squat':['squat',.12,'K'],'Kettlebell front rack curtsy lunge double':['squat',.15,'K'],'Kettlebell front rack deficit reverse lunge':['squat',.17,'k'],'Kettlebell front rack forward lunge double':['squat',.17,'k'],'Kettlebell front rack lateral lunge double':['squat',.15,'k'],'Kettlebell front rack reverse lunge double':['squat',.17,'k'],
  'Kettlebell front rack single-arm lateral lunge':['squat',.15,'k'],'Kettlebell front rack step-up':['squat',.15,'K'],'Kettlebell front rack step-up knee drive':['squat',.13,'K'],'Kettlebell goblet calf raise':['calf',.5,'k'],'Kettlebell goblet cossack squat':['squat',.15,'K'],'Kettlebell half-kneeling goblet Romanian deadlift':['hinge',.15,'K'],'Kettlebell half-kneeling Romanian deadlift':['hinge',.15,'K'],'Kettlebell hang clean and jerk':['press_v',.45,'K'],'Kettlebell hang clean and press':['press_v',.38,'K'],
  'Kettlebell hang squat clean and jerk':['press_v',.4,'K'],'Kettlebell heels-up goblet squat':['squat',.25,'k'],'Kettlebell incline guillotine bench press':['press_h',.22,'K'],'Kettlebell lateral lunge single':['squat',.2,'k'],'Kettlebell silverback shrug single':['shrug',.6,'k'],'Kettlebell single-arm calf raise':['calf',.35,'k'],
  'Kettlebell single-arm clean and jerk':['press_v',.42,'K'],'Kettlebell single-arm clean and press':['press_v',.35,'K'],'Kettlebell single-arm curtsy lunge':['squat',.18,'K'],'Kettlebell single-arm forward lunge':['squat',.2,'k'],'Kettlebell single-arm front rack step-up':['squat',.15,'K'],'Kettlebell single-arm front rack step-up knee drive':['squat',.13,'K'],'Kettlebell single-arm hang clean and jerk':['press_v',.42,'K'],'Kettlebell single-arm hang clean and press':['press_v',.35,'K'],
  'Kettlebell single-arm high incline chest press':['press_h',.25,'k'],'Kettlebell single-arm reverse lunge':['squat',.2,'k'],'Kettlebell single-arm step-up balance':['squat',.15,'K'],'Kettlebell single-arm step-up knee drive':['squat',.15,'K'],'Kettlebell single-arm thruster':['press_v',.35,'K'],'Kettlebell single-leg calf raise':['calf',.2,'K'],'Kettlebell single-leg glute bridge':['thrust',.15,'K'],'Kettlebell single-leg hip thrust':['thrust',.2,'K'],'Kettlebell single-leg single-arm calf raise':['calf',.2,'K'],
  'Kettlebell squat clean and jerk':['press_v',.4,'K'],'Kettlebell staggered deadlift single':['hinge',.3,'k'],'Kettlebell standing tricep extension':['tri_ext',.8,'k',1],'Kettlebell step-up double':['squat',.18,'K'],
  'Kettlebell single-arm front rack forward lunge':['squat',.17,'k'],'Kettlebell single-arm front rack reverse lunge':['squat',.17,'k'],
  'Kettlebell kickstand squat':['squat',.22,'K'],
  'Dumbbell alternating Arnold press':['press_v',.35,'d'],'Dumbbell alternating forward lunge':['squat',.2,'d'],'Dumbbell alternating lateral lunge':['squat',.18,'d'],'Dumbbell alternating overhead press':['press_v',.38,'d'],'Dumbbell alternating Pendlay row':['row',.4,'d'],'Dumbbell alternating rear delt fly':['raise',.9,'d',1],'Dumbbell alternating reverse lunge':['squat',.2,'d'],'Dumbbell alternating single-arm thruster':['press_v',.35,'D'],'Dumbbell alternating Z press':['press_v',.33,'D'],'Dumbbell bent-arm lateral raise':['raise',1.3,'d',1],
  'Dumbbell box squat':['squat',.22,'d'],'Dumbbell clean and press':['press_v',.38,'D'],'Dumbbell cossack squat':['squat',.15,'D'],'Dumbbell curtsy deficit lunge':['squat',.18,'D'],'Dumbbell decline guillotine bench press':['press_h',.28,'D'],'Dumbbell decline neutral bench press':['press_h',.37,'d'],
  'Dumbbell decline single-arm bench press':['press_h',.37,'d'],'Dumbbell decline skull crusher':['tri_ext',.4,'d',1],'Dumbbell decline squeeze press':['press_h',.3,'d'],'Dumbbell deficit reverse lunge':['squat',.2,'d'],'Dumbbell drag curl':['curl',.38,'d',1],'Dumbbell feet-elevated glute bridge':['thrust',.25,'d'],'Dumbbell feet-elevated single-leg glute bridge':['thrust',.13,'D'],
  'Dumbbell feet-elevated figure-four glute bridge':['thrust',.13,'D'],'Dumbbell feet-elevated staggered glute bridge':['thrust',.18,'D'],'Dumbbell figure-four glute bridge':['thrust',.15,'D'],'Dumbbell figure-four hip thrust':['thrust',.18,'D'],'Dumbbell figure-four heels-elevated hip thrust':['thrust',.15,'D'],'Dumbbell heels-elevated hip thrust':['thrust',.3,'d'],'Dumbbell single-leg heels-elevated hip thrust':['thrust',.17,'D'],'Dumbbell staggered hip thrust':['thrust',.25,'D'],'Dumbbell glute bridge':['thrust',.3,'d'],'Dumbbell single-leg glute bridge':['thrust',.15,'D'],
  'Dumbbell staggered glute bridge':['thrust',.22,'D'],'Dumbbell flat preacher curl':['curl',.33,'d',1],'Dumbbell floor fly':['press_h',.17,'d',1],'Dumbbell front rack cossack squat':['squat',.12,'D'],'Dumbbell front rack curtsy deficit lunge':['squat',.15,'D'],'Dumbbell front rack deficit reverse lunge':['squat',.17,'d'],'Dumbbell front rack step-up':['squat',.15,'D'],'Dumbbell front rack step-up knee drive':['squat',.13,'D'],'Dumbbell full front raise':['raise',.8,'D',1],'Dumbbell full lateral raise':['raise',.8,'D',1],
  'Dumbbell goblet alternating curtsy lunge':['squat',.2,'D'],'Dumbbell goblet Bulgarian split squat':['squat',.25,'d'],'Dumbbell goblet cossack squat':['squat',.15,'D'],'Dumbbell goblet curtsy deficit lunge':['squat',.18,'D'],'Dumbbell goblet curtsy lunge':['squat',.2,'D'],'Dumbbell goblet deficit reverse lunge':['squat',.22,'d'],'Dumbbell goblet forward lunge':['squat',.25,'d'],'Dumbbell goblet good morning':['hinge',.2,'d'],'Dumbbell goblet lateral lunge':['squat',.2,'d'],'Dumbbell goblet reverse lunge':['squat',.25,'d'],
  'Dumbbell goblet side step-up':['squat',.18,'D'],'Dumbbell goblet split squat':['squat',.25,'d'],'Dumbbell goblet step-up':['squat',.2,'D'],'Dumbbell guillotine bench press':['press_h',.28,'D'],'Dumbbell guillotine incline bench press':['press_h',.22,'D'],'Dumbbell half-kneeling goblet Romanian deadlift':['hinge',.15,'D'],'Dumbbell half-kneeling Romanian deadlift':['hinge',.15,'D'],'Dumbbell half-kneeling overhead press':['press_v',.33,'D'],'Dumbbell half-kneeling single-arm overhead press':['press_v',.3,'D'],
  'Dumbbell bench-braced flat curl':['curl',.35,'d',1],'Dumbbell bench-braced hammer flat curl':['curl',.4,'d',1],'Dumbbell bench-braced reverse flat curl':['curl',.25,'d',1],'Dumbbell bench-braced incline curl':['curl',.33,'d',1],'Dumbbell bench-braced hammer incline curl':['curl',.38,'d',1],'Dumbbell bench-braced reverse incline curl':['curl',.23,'d',1],'Dumbbell single-arm bench-braced flat curl':['curl',.35,'d',1],'Dumbbell single-arm bench-braced hammer flat curl':['curl',.4,'d',1],'Dumbbell single-arm bench-braced reverse flat curl':['curl',.25,'d',1],'Dumbbell single-arm bench-braced incline curl':['curl',.33,'d',1],
  'Dumbbell single-arm bench-braced hammer incline curl':['curl',.38,'d',1],'Dumbbell single-arm bench-braced reverse incline curl':['curl',.23,'d',1],'Dumbbell bench-braced single-arm overhead tricep extension':['tri_ext',.28,'d',1],'Dumbbell Bayesian lateral raise':['raise',.8,'d',1],'Dumbbell standing Bayesian lateral raise':['raise',.95,'d',1],'Dumbbell cross-body Romanian deadlift':['hinge',.2,'D'],'Dumbbell incline skullover':['tri_ext',.35,'d',1],'Dumbbell high incline skullover':['tri_ext',.33,'d',1],
  'Dumbbell rolling tricep extension':['tri_ext',.35,'d',1],'Dumbbell knee lawnmower row':['row',.45,'d'],'Dumbbell single-arm row knee':['row',.45,'d'],'Dumbbell kneeling single-arm row':['row',.5,'d'],'Dumbbell row bilateral':['row',.42,'d'],'Dumbbell supinated row':['row',.42,'d'],'Dumbbell lateral lunge reach':['squat',.15,'D'],'Dumbbell laying curl':['curl',.33,'d',1],'Dumbbell offset squat':['squat',.2,'D'],
  'Dumbbell Y press':['press_v',.28,'D'],'Dumbbell seated Y press':['press_v',.28,'D'],'Dumbbell six-way lateral raise':['raise',.6,'D',1],'Dumbbell hang clean and press':['press_v',.38,'D'],'Dumbbell head-on-bench rear delt fly':['raise',.9,'d',1],'Dumbbell heels-up narrow goblet squat':['squat',.23,'d'],'Dumbbell high incline bench press':['press_h',.27,'d'],
  'Dumbbell incline front raise':['raise',.8,'d',1],'Dumbbell incline hammer curl':['curl',.42,'d',1],'Dumbbell incline reverse curl':['curl',.25,'d',1],'Dumbbell incline skull crusher':['tri_ext',.4,'d',1],'Dumbbell incline twisting curl':['curl',.38,'d',1],'Dumbbell incline Zottman curl':['curl',.33,'d',1],'Dumbbell internally rotated chest fly':['press_h',.15,'d',1],'Dumbbell internally rotated floor fly':['press_h',.15,'d',1],'Dumbbell internally rotated incline chest fly':['press_h',.13,'d',1],
  'Dumbbell internally rotated rear delt fly':['raise',.85,'d',1],'Dumbbell internally rotated single-arm floor fly':['press_h',.13,'d',1],'Dumbbell kickstand squat':['squat',.22,'D'],'Dumbbell Larsen press':['press_h',.33,'D'],'Dumbbell laying 30-degree shrug':['shrug',.3,'d'],'Dumbbell laying incline lateral raise':['raise',.7,'d',1],'Dumbbell laying reverse fly':['raise',.9,'d',1],'Dumbbell laying reverse fly internally rotated':['raise',.85,'d',1],'Dumbbell laying row':['row',.4,'d'],
  'Dumbbell laying silverback shrug':['shrug',.3,'d'],'Dumbbell neutral alternating overhead press':['press_v',.38,'d'],'Dumbbell neutral high incline bench press':['press_h',.26,'d'],'Dumbbell neutral incline bench press':['press_h',.3,'d'],'Dumbbell neutral overhead press':['press_v',.38,'d'],'Dumbbell neutral seated overhead press':['press_v',.4,'d'],'Dumbbell overhead press':['press_v',.38,'d'],
  'Dumbbell overhead squat':['squat',.12,'D'],'Dumbbell overhead tricep extension':['tri_ext',.6,'d',1],'Dumbbell Pendlay row':['row',.4,'d'],'Dumbbell preacher curl':['curl',.38,'d',1],'Dumbbell push press':['press_v',.45,'D'],'Dumbbell rear delt row':['row',.28,'d'],'Dumbbell renegade row':['row',.3,'D'],'Dumbbell reverse curl':['curl',.28,'d',1],'Dumbbell reverse-grip bench press':['press_h',.3,'d'],
  'Dumbbell seated Arnold press':['press_v',.35,'d'],'Dumbbell seated bent-arm lateral raise':['raise',1.3,'d',1],'Dumbbell seated curl':['curl',.43,'d',1],'Dumbbell seated full lateral raise':['raise',.8,'D',1],'Dumbbell seated hammer curl':['curl',.48,'d',1],'Dumbbell seated overhead tricep extension':['tri_ext',.6,'d',1],'Dumbbell seated rear delt row':['row',.28,'d'],'Dumbbell seated reverse curl':['curl',.27,'d',1],'Dumbbell seated shrug':['shrug',.43,'d'],
  'Dumbbell seated single-arm Arnold press':['press_v',.33,'d'],'Dumbbell seated single-arm curl':['curl',.43,'d',1],'Dumbbell seated single-arm full lateral raise':['raise',.8,'D',1],
  'Dumbbell seated single-arm hammer curl':['curl',.48,'d',1],'Dumbbell seated single-arm lateral raise':['raise',.95,'d',1],'Dumbbell seated single-arm reverse curl':['curl',.27,'d',1],'Dumbbell seated single-arm Zottman curl':['curl',.38,'d',1],'Dumbbell seated Zottman curl':['curl',.38,'d',1],
  'Dumbbell side step-up':['squat',.16,'D'],'Dumbbell silverback shrug':['shrug',.35,'d'],'Dumbbell single-arm Arnold press':['press_v',.33,'d'],'Dumbbell single-arm chest press':['press_h',.37,'d'],'Dumbbell single-arm press':['press_h',.33,'d'],'Dumbbell alternating single-arm press':['press_h',.33,'d'],'Dumbbell decline alternating single-arm press':['press_h',.33,'d'],
  'Dumbbell single-arm clean and press':['press_v',.35,'D'],'Dumbbell single-arm hang clean and press':['press_v',.35,'D'],'Dumbbell single-arm floor fly':['press_h',.15,'d',1],'Dumbbell single-arm front rack step-up':['squat',.15,'D'],'Dumbbell single-arm front rack step-up knee drive':['squat',.13,'D'],'Dumbbell single-arm full lateral raise':['raise',.8,'D',1],'Dumbbell single-arm hammer curl':['curl',.5,'d',1],'Dumbbell single-arm high incline chest press':['press_h',.25,'d'],'Dumbbell single-arm incline chest press':['press_h',.29,'d'],'Dumbbell single-arm incline curl':['curl',.38,'d',1],
  'Dumbbell single-arm incline hammer curl':['curl',.42,'d',1],'Dumbbell single-arm incline reverse curl':['curl',.25,'d',1],'Dumbbell single-arm incline skull crusher':['tri_ext',.38,'d',1],'Dumbbell single-arm incline twisting curl':['curl',.38,'d',1],'Dumbbell single-arm Larsen press':['press_h',.3,'D'],'Dumbbell single-arm lateral raise':['raise',1,'d',1],'Dumbbell single-arm neutral overhead press':['press_v',.36,'d'],'Dumbbell single-arm overhead press':['press_v',.36,'d'],'Dumbbell single-arm Pendlay row':['row',.45,'d'],'Dumbbell single-arm preacher curl':['curl',.38,'d',1],
  'Dumbbell single-arm pullover':['row',.22,'D'],'Dumbbell single-arm push press':['press_v',.42,'D'],'Dumbbell single-arm rear delt row':['row',.28,'d'],'Dumbbell single-arm seated overhead tricep extension':['tri_ext',.3,'d',1],'Dumbbell single-arm skull crusher':['tri_ext',.38,'d',1],'Dumbbell single-arm spider curl':['curl',.38,'d',1],'Dumbbell single-arm step-up':['squat',.2,'D'],'Dumbbell single-arm step-up knee drive':['squat',.17,'D'],'Dumbbell step-up knee drive':['squat',.16,'D'],
  'Dumbbell single-arm thruster':['press_v',.35,'D'],'Dumbbell single-arm upright row':['upright',.3,'d'],'Dumbbell single-arm Z press':['press_v',.3,'D'],'Dumbbell single-leg single-arm deadlift':['hinge',.15,'D'],'Dumbbell split squat':['squat',.2,'d'],'Dumbbell squeeze press':['press_h',.3,'d'],'Dumbbell staggered deadlift':['hinge',.25,'d'],'Dumbbell standing single-arm curl':['curl',.45,'d',1],
  'Dumbbell standing single-arm reverse curl':['curl',.28,'d',1],'Dumbbell standing single-arm twisting curl':['curl',.45,'d',1],'Dumbbell twisting curl':['curl',.45,'d',1],'Dumbbell Tate press':['tri_ext',.3,'d',1],'Dumbbell thruster':['press_v',.38,'D'],'Dumbbell upright row':['upright',.3,'d'],'Dumbbell Z press':['press_v',.33,'D'],'Dumbbell assisted Bulgarian split squat':['squat',.2,'D'],
  'Barbell low-bar squat':['squat',1,'b'],'Barbell front squat bodybuilding':['squat',.75,'b'],'Barbell heels-up back squat':['squat',.9,'b'],'Barbell heels-up front squat':['squat',.75,'b'],'Barbell Zercher squat':['squat',.65,'B'],'Barbell kickstand squat':['squat',.55,'B'],'Barbell cossack squat':['squat',.3,'B'],'Barbell split squat':['squat',.45,'b'],'Barbell Bulgarian split squat':['squat',.4,'b'],
  'Barbell forward lunge':['squat',.45,'b'],'Barbell reverse lunge':['squat',.45,'b'],'Barbell lateral lunge':['squat',.35,'b'],'Barbell curtsy lunge':['squat',.35,'B'],'Barbell deficit lunge':['squat',.4,'b'],'Barbell curtsy deficit lunge':['squat',.3,'B'],'Barbell front rack deficit lunge':['squat',.33,'B'],'Barbell Zercher deficit lunge':['squat',.3,'B'],'Barbell side step-up':['squat',.33,'B'],'Barbell step-up knee drive':['squat',.33,'B'],
  'Barbell front rack step-up':['squat',.33,'B'],'Barbell front rack step-up knee drive':['squat',.3,'B'],'Barbell feet-elevated glute bridge':['thrust',.7,'b'],'Barbell feet-elevated single-leg glute bridge':['thrust',.35,'B'],'Barbell feet-elevated figure-four glute bridge':['thrust',.35,'B'],'Barbell feet-elevated staggered glute bridge':['thrust',.5,'B'],'Barbell figure-four hip thrust':['thrust',.4,'B'],'Barbell figure-four heels-elevated hip thrust':['thrust',.35,'B'],'Barbell heels-elevated hip thrust':['thrust',.85,'b'],'Barbell single-leg hip thrust':['thrust',.45,'B'],
  'Barbell single-leg heels-elevated hip thrust':['thrust',.4,'B'],'Barbell block conventional deadlift':['hinge',1.05,'b'],'Barbell deficit conventional deadlift':['hinge',.85,'b'],'Barbell snatch-grip deadlift':['hinge',.8,'b'],'Barbell snatch-grip Romanian deadlift':['hinge',.6,'b'],'Barbell Jefferson deadlift':['hinge',.6,'B'],'Barbell reverse deadlift':['squat',.6,'B'],'Barbell staggered deadlift':['hinge',.45,'B'],'Barbell single-leg deadlift':['hinge',.3,'B'],
  'Barbell low-bar good morning':['hinge',.38,'b'],'Barbell Zercher good morning':['hinge',.3,'B'],'Barbell supinated Pendlay row':['row',.9,'b'],'Barbell 30-degree shrug':['shrug',.8,'b'],'Barbell behind-the-back shrug':['shrug',.8,'b'],'Barbell behind-the-back 30-degree shrug':['shrug',.65,'b'],'Barbell silverback shrug':['shrug',.7,'b'],
  'Barbell front raise':['raise',2,'B',1],'Barbell full front raise':['raise',1.5,'B',1],'Barbell seated full front raise':['raise',1.4,'B',1],'Barbell behind-the-neck press':['press_v',.8,'B'],'Barbell behind-the-neck seated overhead press':['press_v',.78,'B'],'Barbell Bradford press':['press_v',.6,'B'],'Barbell Z press':['press_v',.7,'B'],'Barbell high incline bench press':['press_h',.7,'b'],'Barbell guillotine incline bench press':['press_h',.55,'B'],
  'Barbell guillotine high incline bench press':['press_h',.48,'B'],'Barbell reverse-grip bench press':['press_h',.8,'b'],'Barbell decline close-grip bench press':['press_h',.88,'b'],'Barbell hooklying bench press':['press_h',.85,'B'],'Barbell Larsen bench press':['press_h',.85,'B'],'Barbell JM press':['tri_ext',1.3,'B',1],'Barbell overhead tricep extension':['tri_ext',.9,'b',1],
  'Barbell seated calf raise':['calf',.5,'b'],'Barbell toes-up calf raise':['calf',.9,'b'],'Barbell thruster':['press_v',.85,'B'],'Barbell clean and press':['press_v',.9,'B'],'Barbell hang clean and press':['press_v',.9,'B'],'Barbell clean and jerk':['press_v',1,'B'],'Barbell split jerk':['press_v',1.05,'B'],
  'Barbell snatch-grip high pull':['upright',1.1,'B'],
  'EZ bar close-grip curl':['curl',.95,'b',1],'EZ bar Cuban press':['press_v',.3,'B'],'EZ bar drag curl':['curl',.8,'b',1],'EZ bar overhead press':['press_v',.9,'b'],'EZ bar reverse preacher curl':['curl',.55,'b',1],'EZ bar reverse spider curl':['curl',.5,'b',1],'EZ bar Romanian deadlift':['hinge',.6,'b'],'EZ bar shrug':['shrug',.8,'b'],'EZ bar spider curl':['curl',.7,'b',1],'EZ bar upright row':['upright',.95,'b'],
  'EZ bar Zercher squat':['squat',.5,'B'],'Trap bar deficit deadlift':['hinge',.95,'b'],'Trap bar reverse lunge':['squat',.45,'b'],'Trap bar Romanian deadlift':['hinge',.75,'b'],'Trap bar shrug':['shrug',1,'b'],'Trap bar single-leg deadlift':['hinge',.3,'B'],'Trap bar split squat':['squat',.45,'b'],'Trap bar squat':['hinge',.95,'b'],'Trap bar staggered Romanian deadlift':['hinge',.5,'B'],'Smith machine close-grip bench press':['press_h',.78,'s'],
  'Smith machine drag curl':['curl',.8,'s',1],'Smith machine guillotine bench press':['press_h',.5,'s'],'Smith machine narrow-stance squat':['squat',.85,'s'],'Smith machine overhand row':['row',.9,'s'],'Smith machine underhand row':['row',.95,'s'],'Smith machine reverse lunge':['squat',.45,'s'],'Smith machine seated calf raise':['calf',.5,'s'],'Smith machine single-leg hip thrust':['thrust',.45,'s'],'Smith machine skull crusher':['tri_ext',.9,'s',1],'Smith machine split squat':['squat',.45,'s'],
  'Plate deficit push-up':['press_h',.88,'w',0,.64],
  'Smith machine push-up':['press_h',.8,'w',0,.5],'Smith machine staggered deadlift':['hinge',.45,'s'],'Smith machine sumo Romanian deadlift':['hinge',.7,'s'],'Smith machine upright row':['upright',.9,'s'],
  'Machine assisted chin-up':['row',1.1,'w',0,.9],'Machine assisted narrow pull-up':['row',1.05,'w',0,.9],'Machine assisted neutral chin-up':['row',1.1,'w',0,.9],'Machine cable V-bar pushdown':['tri_ext',1.1,'c',1],
  'Cable bar Romanian deadlift':['hinge',.3,'c'],
  'Cable elevated deadlift':['hinge',.3,'c'],
  'Cable bench chest fly':['press_h',.15,'c',1],'Cable bench press':['press_h',.22,'c'],'Cable decline bench chest fly':['press_h',.15,'c',1],'Cable decline bench press':['press_h',.22,'c'],'Cable incline bench press':['press_h',.18,'c'],'Cable single-arm bench chest fly':['press_h',.15,'c',1],'Cable single-arm bench press':['press_h',.22,'c'],'Cable single-arm decline bench chest fly':['press_h',.15,'c',1],'Cable decline single-arm bench press':['press_h',.22,'c'],'Cable single-arm incline bench press':['press_h',.18,'c'],
  'Cable single-arm incline chest fly':['press_h',.12,'c',1],'Cable chest press':['press_h',.22,'c'],'Cable standing decline chest press':['press_h',.22,'c'],'Cable standing incline chest press':['press_h',.18,'c'],'Cable standing single-arm chest press':['press_h',.22,'c'],'Cable standing single-arm incline chest fly':['press_h',.12,'c',1],'Cable standing single-arm incline chest press':['press_h',.18,'c'],'Cable braced single-arm chest fly':['press_h',.12,'c',1],'Cable braced single-arm chest press':['press_h',.22,'c'],
  'Cable incline fly around':['press_h',.12,'c',1],'Cable kayak row':['row',.4,'c',1],'Cable pull in':['row',.45,'c'],'Cable pull around':['row',.45,'c'],'Cable kneeling bilateral pull in':['row',.45,'c'],
  'Cable kneeling straight-arm pull in':['row',.3,'c',1],'Cable standing bilateral pull in':['row',.45,'c'],'Cable standing bilateral straight-arm pull in':['row',.3,'c',1],'Cable straight-arm pull in':['row',.3,'c',1],'Cable single-arm lat prayer':['row',.3,'c',1],'Cable bent-over bar pullover':['row',.4,'c',1],'Cable row bar standing row':['row',.8,'c'],'Cable single-arm neutral-grip row':['row',.45,'c'],'Cable single-arm underhand-grip row':['row',.45,'c'],'Cable supinating row':['row',.45,'c'],
  'Cable single-arm rear delt row':['row',.3,'c',1],'Cable standing single-arm cross rear delt row':['raise',.8,'c',1],'Cable silverback shrug':['shrug',.6,'c'],'Cable single-arm 30-degree shrug':['shrug',.35,'c'],'Cable leaning single-arm skullover':['tri_ext',.35,'c',1],'Cable behind-the-back lateral raise':['raise',.8,'c',1],'Cable low bilateral lateral raise':['raise',.8,'c',1],'Cable rope front raise':['raise',.9,'c',1],'Cable rope mid lateral raise':['raise',.8,'c',1],'Cable overhead press':['press_v',.2,'c'],
  'Cable upright row':['upright',.7,'c'],'Cable bilateral cross upright row':['upright',.3,'c'],'Cable high single-arm rear delt fly':['raise',.9,'c',1],'Cable rope kneeling face pull':['row',.35,'c',1],'Cable seated rope face pull':['row',.35,'c',1],'Cable single-arm face pull':['row',.2,'c',1],'Cable bar reverse-grip curl':['curl',.6,'c',1],'Cable bilateral Bayesian curl':['curl',.35,'c',1],'Cable single-arm Bayesian curl':['curl',.35,'c',1],'Cable high Bayesian curl':['curl',.35,'c',1],
  'Cable seated Bayesian curl':['curl',.35,'c',1],'Cable high single-arm rolling curl':['curl',.3,'c',1],'Cable bilateral cross curl':['curl',.3,'c',1],'Cable bilateral high curl':['curl',.3,'c',1],'Cable single-arm hammer curl':['curl',.4,'c',1],'Cable single-arm reverse curl':['curl',.3,'c',1],'Cable twisting curl':['curl',.4,'c',1],'Cable bar reverse-grip pushdown':['tri_ext',.8,'c',1],'Cable bar rolling pushdown':['tri_ext',1,'c',1],'Cable bar skull crusher':['tri_ext',.8,'c',1],
  'Cable bent-over single-arm overhead tricep extension':['tri_ext',.35,'c',1],'Cable bilateral cross skull crusher':['tri_ext',.3,'c',1],'Cable cross pushdown':['tri_ext',.35,'c',1],'Cable overhead tricep press':['tri_ext',.8,'c',1],'Cable single-arm cross pushdown':['tri_ext',.35,'c',1],'Cable single-arm overhead tricep extension':['tri_ext',.4,'c',1],'Cable single-arm pushdown':['tri_ext',.45,'c',1],'Cable single-arm skull crusher':['tri_ext',.35,'c',1],
  // 'w' = upper-body bodyweight move, a source only. 5th field = share of body
  // weight moved: push-up ≈64%, feet-elevated ≈70% (Ebben 2011, force plate);
  // pull-ups/dips ≈90% (body minus the arms, ExRx segment data); inverted row
  // 69–73% with the body parallel to the floor (TRX force-plate study, PMC10516423),
  // .65 here since most setups are less horizontal. The set's w adds (+) or
  // assists (−), and 'assist weight' exercises log the assistance as positive.
  // Lower-body bodyweight moves are absent: the body is moved in the barbell
  // version too, so bodyweight squat reps say nothing about external load.
  'Push-up':['press_h',1,'w',0,.64],'Wide-grip push-ups':['press_h',1,'w',0,.64],'Decline push-up':['press_h',1,'w',0,.7],
  'Diamond push-ups':['press_h',.88,'w',0,.64],'Close-grip push-ups':['press_h',.88,'w',0,.64],
  'Chest dips':['press_h',1.15,'w',0,.9],'Parallel bar dips':['press_h',1.1,'w',0,.9],'Machine assisted parallel bar dips':['press_h',1.15,'w',0,.9],
  'Bodyweight pike press':['press_v',1,'w',0,.7],
  'Pull-ups':['row',1.05,'w',0,.9],'Chin-ups':['row',1.1,'w',0,.9],'Machine assisted pull-up':['row',1.05,'w',0,.9],
  'Inverted row':['row',.9,'w',0,.65],'Smith machine inverted row':['row',.9,'w',0,.65],
  // 's' = Smith machine: one shared guided bar (same mwKey tare), so Smith↔Smith
  // converts with high confidence. Cotterman 2005: Smith bench 1RM ≈ 0.95×free
  // −6.8kg (≈.87–.89 at typical loads) → .88; Smith squat ≈ free for men
  // (higher for women) → 1. Other Smith ratios assume the free-weight ratio.
  'Smith machine bench press':['press_h',.88,'s'],'Smith machine incline bench press':['press_h',.7,'s'],'Smith machine squat':['squat',1,'s'],
  'Smith machine seated overhead press':['press_v',.9,'s'],'Smith machine Romanian deadlift':['hinge',.7,'s'],'Smith machine hip thrust':['thrust',1,'s'],
  'Smith machine shrug':['shrug',1,'s'],'Smith machine calf raise':['calf',1,'s'],
  // TalktoFit additions: the ratio of the closest lift above, or a little under it.
  // Lower guesses are target only (capital letter), so they never raise another lift.
  'Barbell pause squat':['squat',.9,'B'],'Dumbbell squat':['squat',.25,'d'],'Dumbbell tempo front squat':['squat',.22,'D'],'Dumbbell heels-up front rack squat':['squat',.23,'D'],
  'Smith machine front squat':['squat',.8,'s'],'Barbell alternating forward lunge':['squat',.45,'b'],'Kettlebell walking lunge':['squat',.2,'k'],'Dumbbell front-foot-elevated split squat':['squat',.2,'d'],
  'Smith machine Bulgarian split squat':['squat',.4,'s'],'Dumbbell low box step-up':['squat',.18,'D'],'Barbell single-leg box squat':['squat',.35,'B'],'Barbell speed Romanian deadlift':['hinge',.55,'B'],
  'Barbell deficit Romanian deadlift':['hinge',.65,'B'],'Dumbbell stiff-leg deadlift':['hinge',.28,'D'],'Dumbbell deficit Romanian deadlift':['hinge',.28,'D'],'Dumbbell deadlift':['hinge',.35,'d'],
  'Dumbbell deficit single-leg Romanian deadlift':['hinge',.14,'D'],'Trap bar deadlift':['hinge',1,'b'],'Barbell wide-grip bench press':['press_h',.95,'B'],'Smith machine decline bench press':['press_h',.88,'s'],
  'Dumbbell incline twisting chest fly':['press_h',.14,'D',1],'EZ bar skull crusher':['tri_ext',.95,'B',1],'Dumbbell close-grip push-up':['press_h',.88,'w',0,.64],'Kettlebell overhead press':['press_v',.38,'K'],
  'Kettlebell single-arm side overhead press':['press_v',.34,'K'],'Dumbbell seated lateral raise':['raise',.95,'d',1],'Dumbbell leaning single-arm lateral raise':['raise',.9,'D',1],'Cable leaning single-arm lateral raise':['raise',.8,'c',1],
  'Dumbbell side-lying single-arm lateral raise':['raise',.65,'D',1],'Dumbbell lying single-arm rear delt fly':['raise',.85,'D',1],'Dumbbell lateral-to-front raise':['raise',.6,'D',1],'Cable rope upright row':['upright',.65,'c'],
  'Cable 30-degree shrug':['shrug',.7,'c'],'Barbell close-grip curl':['curl',.95,'b',1],'Dumbbell alternating hammer curl':['curl',.48,'D',1],'Dumbbell hammer preacher curl':['curl',.42,'D',1],
  'Dumbbell single-arm incline preacher curl':['curl',.35,'D',1],'Cable single-arm rope pushdown':['tri_ext',.42,'c',1],'Cable bar overhead tricep extension':['tri_ext',.85,'c',1],'Barbell underhand bent over row':['row',1,'b'],
  'Barbell rear delt row':['row',.65,'B'],'Cambered bar seal row':['row',.85,'B'],'Kettlebell renegade row':['row',.3,'K'],'Cable straight-bar seated row':['row',.85,'c'],
  'Cable seated single-arm row':['row',.45,'c'],'Cable bench-supported single-arm high row':['row',.42,'c'],'Cable bar face pull':['row',.35,'c',1],'Wide-grip pull-up':['row',1.1,'w',0,.9],
  'Neutral-grip pull-up':['row',1.1,'w',0,.9],'Wide-grip lat pulldown':['row',.85,'c'],'Narrow-grip lat pulldown':['row',.9,'c'],'Neutral-grip lat pulldown':['row',.9,'c'],
  'Barbell push jerk':['press_v',1,'B'],'Barbell snatch pull':['hinge',.8,'B']
};
// Pattern-to-pattern norms (reference a ≈ k × reference b), used only when the
// target's own pattern has no evidence at all: OHP ≈ 0.55–0.75 of bench, row ≈
// 0.8–1.05 of bench, deadlift ≈ 1.1–1.4 of squat.
const LIFT_CROSS=[['press_v','press_h',.65],['row','press_h',.85],['hinge','squat',1.2]];
// Onboarding baseline → family reference. The "Chest press" and "Hack squat /
// Squat" fields may have been a machine, hence the extra discount; lat
// pulldown is a cable stack (ratio .9 of the row reference), so it seeds cable
// pulls only, like any other cable number.
const LIFT_SEED={chest:['press_h',.85],squat:['squat',.85],ohp:['press_v',.95],lat:['row',1,'c']};
const RIR_OF={easy:5,good:3.5,hard:1.5};
const LB_PER_KG=2.20462;
// Current strength on one lift: best Epley e1RM over its last 3 sessions, reps
// capped at 12 (the formulas overestimate beyond ~10), the last-set RIR rating
// added to the final work set's reps, decayed 1%/week past 4 weeks (floor .85).
// Body weight on a given day: the latest weigh-in on or before it.
function isSetupWeight(bw,e){
  if(!e||typeof e.w!=='number'||!isFinite(e.w)||!(e.w>0))return false;
  if(e.src&&e.src.w==='setup')return true;
  if((e.src&&e.src.w)||(e.at&&typeof e.at.w==='number'))return false;
  const nonHk=(bw||[]).filter(x=>x&&typeof x.w==='number'&&isFinite(x.w)&&x.w>0&&!(x.src&&x.src.w==='hk'));
  return nonHk.length===1&&(nonHk[0]===e||(!!e.dk&&nonHk[0].dk===e.dk));
}
function bwAt(dk){
  const list=ST.bw||[],hasReal=list.some(e=>e&&typeof e.w==='number'&&isFinite(e.w)&&e.w>0&&!isSetupWeight(list,e));
  let w=null;
  list.forEach(e=>{if((!dk||e.dk<=dk)&&typeof e.w==='number'&&isFinite(e.w)&&e.w>0&&!(hasReal&&isSetupWeight(list,e)))w=e.w;});
  return w!==null?w:curBW();
}
function liftStrength(name,maxDays){
  const today=dkDay(dkey(new Date()));
  const hist=exHistory(name).filter(s=>!s.deload&&(maxDays===undefined||(ST.history[s.idx].dk&&today-dkDay(ST.history[s.idx].dk)<maxDays))).slice(-3);let best=null;
  const rel=isBuiltInEx(name)?LIFT_REL[name]:null,meta=exerciseMeta(name);
  const bwFrac=rel&&rel[2]==='w'?rel[4]:0,assist=!!(meta&&meta.note==='assist weight');
  hist.forEach(s=>{
    const dk=ST.history[s.idx].dk;const days=dk?Math.max(0,dkDay(dkey(new Date()))-dkDay(dk)):0;
    const decay=Math.max(.85,1-Math.max(0,days/7-4)*.01);
    s.sets.forEach((st,i)=>{
      const load=bwFrac?bwFrac*(bwAt(dk)||0)+(assist?-st.w:st.w):st.w;
      if(!(load>0&&st.r>0))return;
      const rir=i===s.sets.length-1?(RIR_OF[s.exFeel]||0):0;
      const e=load*(1+(Math.min(st.r,12)+rir)/30)*decay;
      if(!best||e>best.e)best={e,src:name};
    });
  });
  return best;
}
// Barbell ↔ dumbbell: the dumbbell share shrinks as the lifter gets stronger
// (stabilising two heavy implements), so scale by (reference e1RM / 60kg)^∓0.1.
function stabCurve(refE,from,to){
  if(from===to||refE<=0||!/^[bd]$/.test(from)||!/^[bd]$/.test(to))return 1;
  const f=Math.pow(refE/(CFG.unit==='lbs'?132:60),.1);
  return to==='d'?1/f:f;
}
// Best estimate of ex's working weight at `reps` (3 reps in reserve) from every
// related lift except ex itself. The strongest candidate wins: a logged weight
// only proves a lower bound on strength, so an under-loaded lift never drags
// another down. Returns {w,e,src,cross} (w unsnapped) or null.
function liftEstimate(ex,reps,maxDays){
  const me=isBuiltInEx(ex.name)?LIFT_REL[ex.name]:null;if(!me||me[2]==='w'||ex.note==='bodyweight'||ex.holdSecs)return null;
  const [fam,ratio,eq,iso]=me;const eqS=eq==='B'?'b':/[kD]/i.test(eq)?'d':eq;
  const fromFam=(f,k,cross)=>{
    let best=null;
    Object.keys(LIFT_REL).forEach(n=>{
      const r=LIFT_REL[n];if(n===ex.name||!isBuiltInEx(n)||r[0]!==f||(r[2]==='c'&&eq!=='c')||/[KDB]/.test(r[2]))return;
      const s=liftStrength(n,maxDays);if(!s)return;
      const refE=s.e/r[1]*k;
      const conf=(eq==='c'?(r[2]==='c'?.85:.75):r[2]==='w'?.85:r[2]===eq?.95:(r[2]==='s'||eq==='s')?.85:.9)*((r[3]?1:0)!==(iso?1:0)?.85:1)*(cross?.85:1);
      const e=refE*ratio*stabCurve(refE,r[2]==='k'?'d':r[2],eqS)*conf;
      if(!best||e>best.e)best={e,src:n,cross};
    });
    if(!best&&!cross){
      const logged=Object.keys(LIFT_REL).some(n=>{const r=LIFT_REL[n];return isBuiltInEx(n)&&r[0]===f&&r[2]!=='w'&&!/[KDB]/.test(r[2])&&(r[2]!=='c'||eq==='c')&&(maxDays===undefined?exHistory(n).length:!!liftStrength(n,maxDays))&&exHistory(n).some(s=>!s.deload);});
      Object.keys(LIFT_SEED).forEach(key=>{
        const kl=(CFG.keyLifts||{})[key],sd=LIFT_SEED[key];
        const seq=sd[2]||'b';
        if(logged||sd[0]!==f||!kl||!(kl.w>0)||(seq==='c'&&eq!=='c'))return;
        const refE=kl.w*(1+Math.min(kl.r||1,12)/30)*sd[1];
        const e=refE*ratio*stabCurve(refE,seq,eqS)*(eq==='c'?(seq==='c'?.85:.75):eq==='b'?.95:.9);
        if(!best||e>best.e)best={e,src:null,cross:false};
      });
    }
    return best;
  };
  let best=fromFam(fam,1,false);
  if(!best)LIFT_CROSS.forEach(([a,b,k])=>{
    const c=a===fam?fromFam(b,k,true):b===fam?fromFam(a,1/k,true):null;
    if(c&&(!best||c.e>best.e))best=c;
  });
  if(!best)return null;
  best.w=best.e/(1+(Math.min(reps||CFG.prefReps,12)+3)/30);
  return best;
}
// Snap an estimate to real gear; with no inventory configured, at least land
// on a plausible increment (2.5kg/5lb) rather than e.g. a 26.5kg dumbbell.
function snapEstimate(ex,w){
  const step=CFG.unit==='lbs'?5:2.5;
  return roundToGymWeight(ex,Math.max(step,Math.round(w/step)*step),'nearest');
}
function estReps(ex){return isPyramidEx(ex)?12:(ex.plannedR||CFG.prefReps);}
// Simpson 1997: supine Universal stack bench only; target-only, never a source.
// The 3 reps in reserve are our cushion, not part of the study.
function benchStartEstimate(ex){
  if(!isBuiltInEx(ex.name)||ex.name!=='Machine chest press'||exHistory(ex.name).length)return null;
  const bench=liftStrength('Barbell bench press');if(!bench)return null;
  const unit=CFG.unit==='lbs'?LB_PER_KG:1,b=bench.e/unit,f=CFG.sex==='female';
  if(!(b>=(f?22.5:42.5)&&b<=(f?50:130)))return null;
  const e=f?.94*b-.10*(curBW()/unit)+9.48:.89*b+5.72;
  return snapEstimate(ex,e*unit/(1+(Math.min(estReps(ex),12)+3)/30));
}
function firstTimeSource(ex){
  if(exHistory(ex.name).length||plannedWeight(ex)!==undefined||ex.note==='bodyweight'||ex.holdSecs||isMobility(ex))return null;
  if(CFG.startingWeights!=='ai')return 'none';
  if(liftEstimate(ex,estReps(ex)))return null;
  return benchStartEstimate(ex)!==null?'bench':'none';
}
// Sync chip for a lift that already has history: shown only when its own
// e1RM is under 75% of what related lifts imply, the user didn't rate its last
// set 1–2 reps left or failure (then it's a genuine weak point), the proposal
// is a raise, and it wasn't dismissed (it returns once the estimate rises 10%+).
function syncSuggest(ex,curW,reps){
  if(!isBuiltInEx(ex.name)||!LIFT_REL[ex.name]||/[cwKDB]/.test(LIFT_REL[ex.name][2])||ex.note==='bodyweight'||ex.holdSecs)return null;
  const hist=exHistory(ex.name);if(!hist.length)return null;
  const last=hist.filter(s=>!s.deload).slice(-1)[0],f=last&&last.exFeel;if(f==='hard'||f==='max')return null;
  const own=liftStrength(ex.name),est=liftEstimate(ex,reps);
  // The chip shows when this lift's own strength is below 75% of what related
  // lifts imply; 85% once it hasn't been done for 4+ weeks, because its own
  // number is then old evidence and the related lifts are fresh. Not 90%: the
  // comparison itself is only good to about ±13% (rep-to-1RM ±5%, day-to-day
  // 1RM 4%, lift-to-lift ratios ~10%), so a 10% gap is mostly noise.
  let dk=null;hist.forEach(s=>{const d=ST.history[s.idx].dk;if(d&&!(dk&&d<=dk))dk=d;});
  const stale=dk&&dkDay(dkey(new Date()))-dkDay(dk)>=28;
  if(!own||!est||own.e>=est.e*(stale?.85:.75))return null;
  const newW=snapEstimate(ex,est.w);if(!(newW>curW))return null;
  const dis=(CFG.syncDismiss||{})[ex.name];if(dis&&newW<dis*1.1)return null;
  return{newW,src:est.src};
}
// Program defaults assume a ~75kg man / ~60kg woman. Strength scales with body
// mass^b: b=0.67 in theory (geometric similarity), but measured across the
// general lifting population b≈0.55 for men and ≈0.50 for women (Frontiers in
// Physiology 2026, large-scale allometric powerlifting analysis). Clamped to
// 0.75–1.25× so an outlier profile can't swing a default too far.
function bwScale(){
  const f=CFG.sex==='female',ref=(f?60:75)*(CFG.unit==='lbs'?LB_PER_KG:1),b=curBW();
  return b>0?Math.min(1.25,Math.max(.75,Math.pow(b/ref,f?.5:.55))):1;
}
// Built-in defaults (EX baseW, EXPOOL_F) are written in kg; custom exercises
// store baseW in the user's own unit. For lbs users a built-in default is
// converted and rounded to a 5 lb step, so a 60kg bench default reads 130 lb,
// not "60 lb".
function defaultW(ex){const b=ex.baseW||0;if(CFG.unit!=='lbs'||ex.custom||!b)return b;return Math.max(5,Math.round(b*LB_PER_KG/5)*5);}
// Fallback estimates land on something that exists: the nearest standard
// dumbbell for dumbbell lifts, else a 2.5kg / 5lb step (then snapped to owned gear).
function fallbackSnap(ex,w){
  const step=CFG.unit==='lbs'?5:2.5;
  if(isHandWeight(ex))return nearestIn(equipRank(ex)===6?handOwned(ex):handRack(ex),w);
  return Math.max(step,Math.round(w/step)*step);
}
function getAIEstimatedWeight(ex){
  const rel=liftEstimate(ex,estReps(ex));
  if(rel)return snapEstimate(ex,rel.w);
  const bench=benchStartEstimate(ex);if(bench!==null)return bench;
  // Lifts in LIFT_REL were already seeded from the baseline above; the per-
  // muscle-group mapping below is only for machines/cables (it used to turn a
  // 60kg lat pulldown into "48kg per hand" for dumbbell rows).
  const lifts=(isBuiltInEx(ex.name)&&LIFT_REL[ex.name])?{}:(CFG.keyLifts||{});
  const expMult={beginner:0.4,intermediate:0.6,advanced:0.8}[CFG.exp]||0.6;
  const mg=ex.mg;let est=defaultW(ex);
  if(mg==='chest'&&lifts.chest&&lifts.chest.w>0){est=Math.round(lifts.chest.w*0.7*2)/2;}
  else if((mg==='back'||mg==='rear_delts')&&lifts.lat&&lifts.lat.w>0){est=Math.round(lifts.lat.w*0.8*2)/2;}
  else if(mg==='shoulders'&&lifts.ohp&&lifts.ohp.w>0){est=Math.round(lifts.ohp.w*0.6*2)/2;}
  else if((mg==='quads'||mg==='hamstrings')&&lifts.squat&&lifts.squat.w>0){est=Math.round(lifts.squat.w*0.7*2)/2;}
  else{est=Math.round(defaultW(ex)*expMult*bwScale()*2)/2||defaultW(ex);}
  // Known lifts may lower this start, never raise it: the studies need a formula per exercise
  // (Ebben 2008 and 2010, Wong 2013), so one share of the squat or bench says nothing about a leg curl.
  if(!ex.custom)est=Math.min(est,defaultW(ex));
  // Snap the estimate up to a weight the user can actually load (no-op if no
  // gym inventory is configured); never propose e.g. a 2.5 kg dumbbell he
  // doesn't own.
  return roundToGymWeight(ex,fallbackSnap(ex,est),'up');
}

// ═══ ANALYTICS: volume, estimated 1RM, per-exercise history, RPE-based suggestions ═══
// Epley. A single is the weight itself (Epley would add 3.3%), and sets above 12 reps are not
// turned into a 1RM at all (0 = no estimate; charts and cards skip it): the formula is unreliable there.
function e1rm(w,r){if(w<=0||r<=0||r>12)return 0;if(r===1)return Math.round(w*2)/2;return Math.round(w*(1+r/30)*2)/2;}
// A timed hold's r is seconds, not reps, so holds add nothing.
function sessionVolume(rec){return(rec.exercises||[]).reduce((a,ex)=>{const m=exerciseMeta(ex.name);return m&&(m.holdSecs||isMobility(m))?a:a+(ex.sets||[]).filter(s=>s.done&&s.t!=='w'&&s.w>0).reduce((b,s)=>b+s.w*s.r,0);},0);}
function sessionSetCounts(rec){
  let work=0,wu=0;
  (rec&&rec.exercises||[]).forEach(ex=>(ex.sets||[]).forEach(s=>{if(!s||!s.done)return;if(s.t==='w')wu++;else work++;}));
  return{work,wu};
}
function fmtVol(v,unit){const u=unit||'';return v>=1000?(Math.round(v/100)/10)+'k'+(u?' '+u:''):String(Math.round(v))+u;}
function exHistory(name){const out=[];chronologicalHistory().forEach(({h,idx})=>{const ex=(h.exercises||[]).find(e=>e.name===name);if(!ex)return;const ws=(ex.sets||[]).filter(s=>s.done&&s.t!=='w');if(ws.length)out.push({idx,date:h.date,exFeel:ex.exFeel,note:ex.note||null,deload:!!ex.deload,sets:ws});});return out;}
function lastSessionEx(name){const hist=carrySessions(name);return hist.length?hist[hist.length-1].exercises.find(e=>e.name===name):null;}
function lastNoteForExercise(name){const hist=chronologicalHistory();for(let i=hist.length-1;i>=0;i--){const ex=(hist[i].h.exercises||[]).find(e=>e.name===name);if(ex&&ex.note)return ex.note;}return null;}
// The 5kg step is for barbell/machine lower-body and back lifts; a dumbbell is
// per hand, so +5kg a hand (a 25% jump on a 20kg lunge) is too much.
function weightIncrement(ex){const big=['quads','hamstrings','back'].includes(ex.mg)&&!isHandWeight(ex);return CFG.unit==='kg'?(big?5:2.5):(big?10:5);}
function stepIncrement(ex,curW){
  if(isHandWeight(ex)&&curW<20)return CFG.unit==='kg'?1:2;
  return CFG.unit==='kg'?2.5:5;
}
// Propose next-session weight from the last-set reps-left rating (RIR):
//   5+ left (easy) → +full increment · 3–4 left (good) → +small step ·
//   1–2 left (hard) → hold (ideal, no suggestion) ·
//   0/failure (max) → hold, unless failed two sessions running → deload.
// Always snapped to loadable equipment and surfaced as a one-tap Apply chip.
function suggestWeight(ex,curW){
  if(ex.note==='bodyweight'||ex.holdSecs||isMobility(ex))return null;
  const hist=exHistory(ex.name).filter(x=>!x.deload);if(!hist.length)return null;
  const f=hist[hist.length-1].exFeel;if(!f)return null;
  let delta=0,dir='up';
  if(f==='easy')delta=weightIncrement(ex);
  else if(f==='good')delta=stepIncrement(ex,curW);
  else if(f==='max'){
    const prev=hist.length>=2?hist[hist.length-2].exFeel:null;
    if(prev==='max'){delta=-weightIncrement(ex);dir='down';}
  }
  if(delta===0)return null;
  const newW=roundToGymWeight(ex,Math.max(0,Math.round((curW+delta)*2)/2),dir);
  // A loaded lift never gets a 0 deload: at the lightest weight, just hold.
  if(!(newW>0)||newW===curW)return null;
  return{feel:f,delta:Math.round((newW-curW)*2)/2,newW};
}
function pyramidReps(nSets){const reps=[];for(let i=0;i<nSets;i++)reps.push(Math.max(12-2*i,2));return reps;}
function isPyramidEx(ex){return CFG.setStyle==='pyramid'&&ex.note!=='bodyweight'&&!ex.holdSecs;}
// Countdown target for timed holds (seconds). 30 s is a convenience default for a
// first-time hold with no research basis behind the number.
function holdTarget(item){
  const clamp=v=>Math.max(10,Math.min(3600,Math.round(v)));
  if(item&&typeof item.holdTarget==='number'&&isFinite(item.holdTarget))return clamp(item.holdTarget);
  const name=item&&item.ex?item.ex.name:'';
  if(!name)return 30;
  const hist=exHistory(name);
  if(!hist.length)return 30;
  const live=hist.filter(s=>!s.deload);
  const last=live.length?live[live.length-1]:hist[hist.length-1];
  const secs=(last.sets||[]).map(s=>typeof s.r==='number'&&isFinite(s.r)&&s.r>0?s.r:0);
  const longest=secs.length?Math.max(...secs):0;
  if(!(longest>0))return 30;
  return clamp(Math.round(longest/10)*10);
}
function holdElapsedSecs(startMs,target,nowMs){
  const raw=Math.round(((nowMs===undefined?Date.now():nowMs)-startMs)/1000);
  const cap=typeof target==='number'&&isFinite(target)&&target>0?Math.round(target):Infinity;
  return Math.max(1,Math.min(cap,raw));
}
function poolEx(n){const e=EXPOOL[n];return e&&!e.custom&&CFG.sex==='female'&&EXPOOL_F[n]!==undefined&&EXPOOL_F[n]!==e.baseW?Object.assign({},e,{baseW:EXPOOL_F[n]}):e;}
function latestBWEntry(arr,field){
  const list=arr||[];
  const hasRealW=field==='w'&&list.some(e=>e&&e.dk&&typeof e.w==='number'&&isFinite(e.w)&&e.w>0&&!isSetupWeight(list,e));
  let best=null;
  list.forEach(e=>{
    const v=e&&e[field];
    if(!(e&&e.dk&&typeof v==='number'&&isFinite(v)&&v>0))return;
    if(hasRealW&&isSetupWeight(list,e))return;
    if(!best||String(e.dk)>=String(best.dk))best=e;
  });
  return best;
}
function latestBWField(arr,field){const e=latestBWEntry(arr,field);return e?e[field]:null;}
function curBW(){const v=latestBWField(ST.bw,'w');return v!==null?v:CFG.bw;}
function curBF(){const v=latestBWField(ST.bw,'fat');return v!==null?v:CFG.bf;}
function calcBMI(w,htCm,unit){
  if(typeof w!=='number'||!isFinite(w)||w<=0||typeof htCm!=='number'||!isFinite(htCm)||htCm<=0)return null;
  const kg=(unit||CFG.unit)==='lbs'?w/LB_PER_KG:w;
  const m=htCm/100;
  return Math.round(kg/(m*m)*10)/10;
}
const PLATES={kg:[25,20,15,10,5,2.5,1.25],lbs:[45,35,25,10,5,2.5]};
// Every stored weight is a plain number in CFG.unit, so switching units must
// convert all of them — it used to only relabel, turning an 80kg bench into
// "80 lbs". Logged weights keep 0.1 precision (an honest record); owned plates
// and dumbbells map to the nearest real size in the new unit; PRs and badges
// are re-derived rather than converted.
function nearestIn(list,v){return list.reduce((b,d)=>Math.abs(d-v)<Math.abs(b-v)?d:b,list[0]);}
// Unfinished/parked work carries its own unit; old snapshots without one stay as-is.
function convertUnfinishedWeights(items,from,to){
  if(!from||from===to||!PLATES[from]||!PLATES[to])return;
  const f=to==='lbs'?LB_PER_KG:1/LB_PER_KG,seen=new Set();
  const cv=(o,k)=>{if(typeof o[k]==='number')o[k]=Math.round(o[k]*f*10)/10;};
  (items||[]).forEach(it=>{
    (it.sets||[]).forEach(s=>{if(!seen.has(s)){seen.add(s);cv(s,'w');}});
    if(it.prefill&&!seen.has(it.prefill)){seen.add(it.prefill);cv(it.prefill,'from');}
    const ex=it.ex||it;if(!seen.has(ex)){seen.add(ex);cv(ex,'plannedW');}
  });
}
function convertUnitData(from,to){
  if(!from||from===to||!PLATES[to])return false;
  const f=to==='lbs'?LB_PER_KG:1/LB_PER_KG;
  // Rounding rule: a converted weight is rounded to 0.1 in the new unit, and
  // CFG.unitMemo remembers what each converted value (and each gear size) was
  // before the switch. Switching straight back restores those exact originals
  // (225 lb → 102.1 kg → 225 lb, 1.25 kg → 2.8 lb → 1.25 kg, a full rack stays
  // full), so repeated switching never drifts. Values logged or edited in
  // between convert fresh. A converted value that two different originals
  // share (e.g. 225 and 225.1 lb → 102.1 kg) isn't memoised, it just converts.
  const memo=CFG.unitMemo&&CFG.unitMemo.from===to&&CFG.unitMemo.to===from?CFG.unitMemo:null;
  const next={from,to,w:{},db:{},pl:{},kb:{}};
  const cv=w=>{
    if(typeof w!=='number'||!w)return w;
    const back=memo&&memo.w[w],out=typeof back==='number'?back:Math.round(w*f*10)/10,k=String(out);
    next.w[k]=next.w[k]===undefined||next.w[k]===w?w:null;
    return out;
  };
  const cvGear=(list,std,key)=>{
    const out=new Set();
    list.forEach(d=>{
      const back=memo&&memo[key]&&memo[key][d];
      (Array.isArray(back)?back:[nearestIn(std,d*f)]).forEach(c=>{out.add(c);const m=next[key][c]=next[key][c]||[];if(!m.includes(d))m.push(d);});
    });
    return[...out].sort((a,b)=>a-b);
  };
  const seen=new Set();
  const cvSets=sets=>(sets||[]).forEach(st=>{if(!seen.has(st)){seen.add(st);st.w=cv(st.w);}});
  const cvPlan=e=>{if(e&&!seen.has(e)){seen.add(e);if(e.plannedW!==undefined)e.plannedW=cv(e.plannedW);}};
  const cvExs=exs=>(exs||[]).forEach(e=>{cvSets(e.sets);cvPlan(e);});
  ST.history.forEach(h=>cvExs(h.exercises));
  (ST.bw||[]).forEach(e=>{if(typeof e.w==='number')e.w=cv(e.w);if(typeof e.lean==='number')e.lean=cv(e.lean);});
  Object.keys(ST.mw||{}).forEach(k=>{ST.mw[k]=cv(ST.mw[k]);});
  CFG.bw=cv(CFG.bw);
  if(typeof CFG.bwBase==='number')CFG.bwBase=cv(CFG.bwBase);
  Object.values(CFG.keyLifts||{}).forEach(l=>{if(l)l.w=cv(l.w);});
  Object.values(CFG.dayPlan||{}).forEach(p=>Object.values(p||{}).forEach(x=>{if(x&&x.w!==undefined)x.w=cv(x.w);}));
  (CFG.customExercises||[]).concat(CFG.deletedCustom||[]).forEach(ex=>{ex.baseW=cv(ex.baseW);});
  Object.keys(CFG.syncDismiss||{}).forEach(k=>{CFG.syncDismiss[k]=cv(CFG.syncDismiss[k]);});
  if(CFG.dumbbellMax)CFG.dumbbellMax=cv(CFG.dumbbellMax);
  const pl={};cvGear(Object.keys(CFG.gymPlates||{}).filter(d=>CFG.gymPlates[d]>0).map(Number),PLATES[to],'pl').forEach(d=>{pl[d]=1;});CFG.gymPlates=pl;
  CFG.gymDumbbells=cvGear(CFG.gymDumbbells||[],DUMBBELLS[to],'db');
  CFG.gymKettlebells=cvGear(CFG.gymKettlebells||[],KETTLEBELLS[to],'kb');
  if(ST.day){(ST.sd||[]).forEach(it=>{cvSets(it.sets);cvPlan(it.ex);if(it.prefill&&!seen.has(it.prefill)){seen.add(it.prefill);it.prefill.from=cv(it.prefill.from);}});if(ST.pendingRec){cvExs(ST.pendingRec.exercises);ST.pendingRec.unit=to;}}
  if(ST.editDay)(ST.editList||[]).forEach(cvPlan);
  CFG.unitMemo=next;CFG.unit=to;return true;
}
// Standard commercial-gym dumbbell rack denominations. Real racks aren't a
// uniform step (1kg jumps below 10kg, 2.5kg jumps above is a common shape),
// so this is presented as a flat tap-what-you-have list, same as plates,
// rather than an increment/max the user would have to fit their rack into.
const DUMBBELLS={
  kg:[1,2,3,4,5,6,7,8,9,10,12.5,15,17.5,20,22.5,25,27.5,30,32.5,35,37.5,40,45,50,55,60],
  lbs:[5,10,15,20,25,30,35,40,45,50,55,60,65,70,75,80,85,90,95,100,105,110,115,120,125,130,140,150]
};
// Kettlebell sets differ by gym: the classic cast sizes go in 2kg steps to
// 24kg then 4kg steps, but many racks carry every even kilo, and pound sets
// differ by brand (5-lb steps, or kg sizes relabelled 18, 26, 35, 44, 53...).
// So "My gym" offers every even kilo from 4 to 50, or every whole pound from
// 5 to 110, to tick; KETTLEBELLS_STD is what counts as owned when nothing is
// ticked.
const KETTLEBELLS={
  kg:Array.from({length:24},(_,i)=>i*2+4),
  lbs:Array.from({length:106},(_,i)=>i+5)
};
const KETTLEBELLS_STD={kg:[4,6,8,10,12,14,16,18,20,22,24,28,32,36,40,44,48],lbs:[5,10,15,20,25,30,35,40,45,50,53,60,62,70,80,88,97,106]};
// The standard sizes for this exercise's kind of hand weight, and the ones
// the user owns ("My gym"). Kettlebells only exist in the standard sizes, so
// with none ticked every standard size counts as owned; dumbbells with none
// ticked stay unrestricted (empty list).
function handRack(ex){const t=equipRank(ex)===6?KETTLEBELLS:DUMBBELLS;return t[CFG.unit]||t.kg;}
function handOwned(ex,standardKettlebells=true){
  const kb=equipRank(ex)===6,own=((kb?CFG.gymKettlebells:CFG.gymDumbbells)||[]).slice().sort((a,b)=>a-b);
  return kb&&standardKettlebells&&!own.length?(KETTLEBELLS_STD[CFG.unit]||KETTLEBELLS_STD.kg).slice():own;
}
function gymHasPlateInventory(){return Object.values(CFG.gymPlates||{}).some(n=>n>0);}
function calcPlates(perSide){
  const denoms=PLATES[CFG.unit]||PLATES.kg;
  const limited=gymHasPlateInventory();
  let remaining=Math.max(0,Math.round(perSide*4)/4);
  const counts=[];
  denoms.forEach(d=>{
    const owned=limited?(CFG.gymPlates[d]?Infinity:0):Infinity;
    const n=Math.min(Math.floor(remaining/d+1e-6),owned);
    if(n>0){counts.push({d,n});remaining=Math.round((remaining-n*d)*100)/100;}
  });
  return{counts,remaining};
}
// Snap a weight to what the user can actually load from their logged plates/
// dumbbells ("My gym"). dir='up' picks the next-higher available weight
// (progressive-overload / warm-up bias), 'down' the next-lower (for deloads),
// 'nearest' the closest (legacy default — keeps any older caller unchanged).
// With no inventory configured it's a no-op.
function roundToGymWeight(ex,w,dir,plateBase){
  if(w<=0||ex.note==='bodyweight'||ex.holdSecs)return w;
  dir=dir||'nearest';
  if(isHandWeight(ex)){
    const owned=handOwned(ex);
    if(!owned.length)return w;
    if(dir==='up'){const hit=owned.find(d=>d>=w-1e-6);return hit!==undefined?hit:owned[owned.length-1];}
    if(dir==='down'){for(let i=owned.length-1;i>=0;i--)if(owned[i]<=w+1e-6)return owned[i];return owned[0];}
    return owned.reduce((best,d)=>Math.abs(d-w)<Math.abs(best-w)?d:best,owned[0]);
  }
  if(!gymHasPlateInventory())return w;
  if(dir==='down'&&plateBase!==undefined){
    if(w<=plateBase)return w;
    const denoms=PLATES[CFG.unit]||PLATES.kg,step=denoms[denoms.length-1];
    // Start on a plate increment below the target and keep the exact base.
    for(let n=Math.floor((w-plateBase)/(2*step)+1e-9);n>0;n--)if(calcPlates(n*step).remaining<=0.01)return plateBase+n*step*2;
    return plateBase;
  }
  const base=ex.machine&&ST.mw[mwKey(ex.name)]!==undefined?ST.mw[mwKey(ex.name)]:(CFG.unit==='kg'?20:45);
  const targetPerSide=(w-base)/2;
  if(targetPerSide<=0)return w;
  const loadable=t=>calcPlates(t).remaining<=0.01; // calcPlates clamps neg→0
  const total=t=>Math.round((base+Math.round(t*4)/2)*10)/10; // plates in 0.25 steps on the exact base (10.2 stays 10.2)
  // Scan the real loadable per-side grid (0.25 = calcPlates' rounding step) so
  // the next-higher/lower loadable combo is found for any target, not just ones
  // that happen to land on a weight-increment boundary.
  if(dir==='up'){
    for(let t=targetPerSide;t<=targetPerSide+50.001;t=Math.round((t+0.25)*100)/100)if(loadable(t))return total(t);
    return w;
  }
  if(dir==='down'){
    for(let t=targetPerSide;t>=-0.001;t=Math.round((t-0.25)*100)/100)if(loadable(Math.max(0,t)))return total(Math.max(0,t));
    return w;
  }
  const inc=weightIncrement(ex)/2;
  for(let d=0;d<=4;d++){
    for(const sign of(d===0?[0]:[-1,1])){
      const trial=targetPerSide+sign*d*inc;
      if(trial<0)continue;
      if(loadable(trial))return total(trial);
    }
  }
  return w;
}
// ═══ END GAINPATH MATH ═══
