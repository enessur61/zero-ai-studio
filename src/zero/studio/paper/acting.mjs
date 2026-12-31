import {sin,sm,bell,timeline,cl,mix} from './ink.mjs';
function pose(f){
 const t=(...keys)=>timeline(f,keys),breath=sin(f*.096-.8);
 let gaze=t([0,0],[12,.11],[16,.86],[20,1],[37,1],[60,.86],[76,.72],[88,.59],[103,.6],[109,.84],[144,.91]);
 // The eyes anticipate the head lift. The final forward lean is the decision.
 let rise=t([0,.05],[15,0],[21,.04],[25,.27],[29,.76],[35,1.08],[43,.96],[56,.99],[76,.96],[82,1],[99,.91],[112,.86],[119,.82],[133,.91],[144,.865]);
 let lean=t([0,.08],[22,.22],[43,.04],[75,.05],[89,.36],[110,.35],[130,.97],[144,1]);
 let surprise=t([0,.03],[13,.06],[19,.22],[36,.08],[44,.11],[49,.72],[53,.55],[71,.49],[79,1],[88,.83],[101,.73],[111,.18],[127,0]);
 let focus=t([0,0],[86,0],[101,.22],[112,.8],[119,1],[130,.95],[144,1]);
 let blink=t([0,1],[20,1],[22,.27],[24,0],[26,.2],[28,.94],[31,1],[94,1],[96,.18],[98,0],[100,0],[102,.42],[106,1],[144,1]);
 let mouth=t([0,0],[28,0],[39,.12],[44,.18],[50,.63],[55,.43],[63,.48],[76,.59],[80,1],[92,.84],[101,.44],[105,.12],[110,0],[143,0]);
 let wind=f=>1.5+3*sin(f*.128-.2)+8*bell(f,21,6)+2*sin(f*.31)+18*bell(f,39,12)+9*bell(f,81,7)+42*bell(f,108,11)+12*bell(f,126,9)-7*bell(f,135,6);
 const tilt=-.171+.18*rise+.043*surprise-.025*focus+.009*breath;
 const dx=-18+12*rise-39*lean+2*sin(f*.18);
 const dy=14-17*rise+2.7*breath+6.6*lean;
 const shoulderX=-9+6*rise-31*lean;
 const shoulderY=-3.3*breath-9*surprise+3*lean+2*sin(f*.07);
 const dolly=sm(7,89,f)*.09+.033*(f/144)+sm(115,145,f)*.025;
 return {f,breath,gaze,rise,lean,surprise,focus,blink,mouth,wind,tilt,dx,dy,shoulderX,shoulderY,dolly};
}
function atHead(g,a){
 g.translate(1110+a.dx,528+a.dy);g.rotate(a.tilt);g.translate(-1110,-528)
}
function atBody(g,a){g.translate(a.shoulderX,a.shoulderY)}
// The eye leads the jaw, the head leads the shoulders. Use the actual
// dialogue clock for the lips. Never retime a recording to a gesture.
function direct(frame,count,settings,viseme){
 const t=frame/(count-1),base=pose(t*143);
 const pause=sm(.02,.38,t),finish=sm(.59,.9,t);
 const change=settings.expression;
 const tender=change==='relief'?finish:0;
 const fear=change==='startled'?sm(.12,.34,t)*(1-.6*finish):0;
 const determination=change==='resolve'?sm(.16,.66,t):0;
 const watch=change==='question'?sm(.17,.48,t):0;
 const gaze=cl(.07+.9*sm(.064,.17,t)-.15*sm(.49,.74,t)+.16*finish-.53*watch*finish);
 const surprise=cl(.06+fear*.91+.56*watch+.26*bell(t,.31,.06)-determination*.18);
 const focus=cl(.07+determination*.9+.35*sm(.19,.62,t)-.39*tender-.36*watch-.38*fear);
 const smile=tender*.93-.32*determination-.53*fear;
 const phase=frame,wind=x=>settings.wind*(8+5*sin(x*.13)+3*sin(x*.37)+29*bell(x,.72*count,8)+12*bell(x,.14*count,5));
 const breathe=sin(frame*.098-.8),jaw=viseme?.opening??cl(.04+fear*.85+watch*.33+.35*bell(t,.33,.06)+tender*.25);
 const shoulder=sm(.29,.64,t);
 return {...base,wind,phase,gaze,surprise,focus,smile,breath:breathe,
   blink:cl(1-1.6*bell(frame,count*.19,1.56)-1.5*bell(frame,count*.68,2.4)-.21*tender),
   lean:cl(.04+shoulder*.32+determination*.62+.25*tender),
   rise:cl(.05+pause*.93+.09*fear-.15*finish+.1*tender),
   tilt:-.147+.16*pause+.044*surprise-.07*focus+.036*tender+.018*breathe+.026*jaw,
   dx:base.dx-21*determination+22*fear+15*watch,
   dy:base.dy-19*surprise+12*focus-9*jaw+7*finish,
   shoulderY:base.shoulderY+12*finish-11*surprise-3.1*jaw,
   mouth:jaw,lipWidth:viseme?.width??(1+.15*tender-.2*surprise),
   dolly:settings.camera==='locked'?0:settings.camera==='retreat'?.13*(1-sm(0,1,t)):.115*sm(.03,.97,t),
   truck:settings.camera==='follow'?mix(82,-143,sm(0,1,t)):0,
   paper:settings.paper,windowClock:settings.paper?base.f:154
 };
}
export {direct,atHead,atBody};
