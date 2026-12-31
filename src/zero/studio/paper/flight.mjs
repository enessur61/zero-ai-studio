// Original action layout for ZERO. Nao runs, loses the satchel and leaps
// from the railway pier onto a moving launch. No stock or generated stills.
import {W,H} from './ink.mjs';
import {stage} from './motion.mjs';
import {lens,harbor} from './canal.mjs';
import {actor} from './actor.mjs';
import {pier,vessel} from './launch.mjs';
import {spray,trail,air} from './spray.mjs';
function render(p,f,layers){
 const a=stage(f),c=lens(a);
 const {g,local,box,rad}=p;
 box(0,0,W,H,'#392343');
 const bg=harbor(p,a,c,layers);
 const world=fn=>local(()=>{
  g.translate(c.tx,c.ty);g.rotate(c.r);g.scale(c.k,c.k);g.translate(-a.x,-a.y);fn(p,a,c);
 });
 world(()=>{
   vessel(p,a,c);
   pier(p,a,c);
   spray(p,a,false);
   trail(p,a,c,layers.past);
   actor(p,a);
   spray(p,a,true);
 });
 air(p,a,c,bg);
 box(0,0,W,H,rad(821,401,962,'#1c113400',[.59,'#24092700'],'#100b314c'));
}
export {render};
