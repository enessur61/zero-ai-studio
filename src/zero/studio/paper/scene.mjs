// The film and the frame scrubber call the same painter. No prerecorded
// pictures or network sources. Each shot owns its three optical layers.
import {W,H,canvas,surface,brush,cl,mix,sm,sin,cos,seeds} from './ink.mjs';
import {landscape,windows} from './town.mjs';
import {direct} from './acting.mjs';
import {render as closeup} from './cut.mjs';
import {render as action} from './flight.mjs';

// Ink and background light are kept separate from fabric and hair.
// Transform solid fills as well as stops inside cel gradients.
const coats={
  indigo:[[43,25,61],[60,47,114],[82,81,180],[122,140,242],[194,199,255]],
  lagoon:[[14,35,62],[19,70,94],[16,130,148],[69,188,183],[170,230,200]],
  crimson:[[55,15,51],[104,17,51],[177,24,51],[224,50,63],[255,136,102]]
};
const locks={
  auburn:[[38,13,35],[74,28,47],[135,46,54],[186,74,57],[245,146,101]],
  lilac:[[32,26,68],[61,58,118],[107,94,152],[170,155,205],[245,221,233]],
  silver:[[40,39,76],[80,85,125],[143,143,180],[194,195,224],[238,242,255]]
};
function dye(table,hair){
 const cache=new Map();
 return col=>{
   if(!table||typeof col!=='string'||!/^#[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?$/.test(col))return col;
   if(cache.has(col))return cache.get(col);
   const v=parseInt(col.slice(1,7),16),r=v>>16,g=(v>>8)&255,b=v&255;
   const fabric=r>98&&r>=g&&r>1.8*b&&g>b*.79&&g<231;
   const shadow=r>66&&r>g*1.7&&r>b*1.35&&b>20;
   const hairInk=b>26&&g<143&&b>=r*.79&&b>g*1.06;
   if(!(hair?hairInk:fabric||shadow))return col;
   const t=cl(hair?(.35*r+.45*g+.2*b-18)/121:(.58*r+.42*g-63)/172)*3.999;
   const i=Math.floor(t);
   const result='#'+table[i].map((x,k)=>Math.round(mix(x,table[i+1][k],t-i)).toString(16).padStart(2,'0')).join('')+col.slice(7);
   cache.set(col,result);
   return result;
 };
}
function material(p,coat,hair){
 return {...p,coat:{c:p.c,g:p.g,...brush(p.g,coat)},hair:{c:p.c,g:p.g,...brush(p.g,hair)}};
}
function finish(p,light,frame){
 const {g,local,box,lin,glow,oval}=p;
 if(light==='sunset')return;
 const night=light==='night';
 local(()=>{
  g.globalCompositeOperation='multiply';
  box(0,0,W,H,night?lin(0,0,0,910,'#798fd4','#acbced','#8c81b8'):
    lin(0,0,0,900,'#b1d6fb','#ffeedb','#bdadcb'));
 });
 local(()=>{
  g.globalCompositeOperation='screen';
  if(night)glow(210,160,745,'#568be626',1);
  else glow(420,420,596,'#ffc47173',.77);
  const seed=seeds(57361);
  for(let i=0;i<36;i++){
    const x=seed(0,1600)+sin(frame*.036+i)*34,y=seed(0,890)+cos(i+frame*.044)*26;
    const r=seed(.62,2.4),l=sm(-1,1,sin(frame*.086+i));
    g.globalAlpha=l*.86;
    oval(x,y,r,r*.75,night?'#ffe593':'#fff4d8');
    if(i%3===0)glow(x,y,r*5,night?'#ff8b38bd':'#ffeeb380');
  }
 });
}
export function wardrobe(p,actor){
 return material(p,dye(coats[actor.coat],false),dye(locks[actor.hair],true));
}
export {finish};
export function makeStage(target,settings,frames){
 const close=settings.shot==='face';
 const scale=target.width>=1600?1:target.width>=1200?.8:.45;
 const coat=dye(coats[settings.coat],false),hair=dye(locks[settings.hair],true);
 const p=material(surface(target),coat,hair);
 const held=[];
 const past=new Map();
 let closed=false;
 function hold(c){held.push(c);return c}
 function dispose(){
   for(const c of held)c.width=c.height=0;
   held.length=0;past.clear();closed=true;
 }
 try{
   const night=settings.light==='night';
   const backdrop=hold(landscape(scale,night));
   if(!close)windows(surface(backdrop),141);
   const plate=canvas(scale);hold(plate.c);
   const mid=material(canvas(scale),coat,hair);hold(mid.c);
   const layers={mid,plate,backdrop,past,night};
   return {
     dispose,
     draw(frame,viseme){
       if(closed||!Number.isInteger(frame)||frame<0||frame>=frames)throw Error('Das Bild liegt außerhalb dieser Einstellung.');
       p.box(0,0,W,H,'#392343');
       if(close)closeup(p,direct(frame,frames,settings,viseme),layers);
       else action(p,frame+(settings.shot==='run'?-68:-8),layers);
       finish(p,settings.light,frame+(settings.shot==='leap'?60:0));
     },
   };
 }catch(e){dispose();throw e}
}
