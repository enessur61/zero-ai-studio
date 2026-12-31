// An original paper-exposure study for ZERO. Stage in 1600 × 900 layout units.
import {W,H,TAU,sin,cos,seeds,sm} from './ink.mjs';
import {atHead} from './acting.mjs';
import {ripples,windows} from './town.mjs';
import {skin} from './face.mjs';
import {base,hood} from './coat.mjs';
import {hind,crown} from './hair.mjs';
import {handPose,hook} from './origami.mjs';
import {palm,thumb,sleeve} from './grip.mjs';
function ground(p,a){
 const {g,c,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 const {wind,f,dolly}=a;
 // Near rail out of focus. Short, wet stripes of reflected light on top.
 let y=744+196*dolly;
 local(()=>{
   g.translate(-24*dolly,y);g.rotate(-.083);
   box(-50,0,1960,69,lin(0,0,0,69,'#ffc075','#ab546c','#533251','#211c3a','#1a1930'));
   box(-20,17,1970,52,'#1c1c37');
   box(-22,16,1970,2,'#633957');
   box(-20,6,1970,5,'#c45b64');
   box(-20,4,1970,2,'#fb875b');
   for(let i=0;i<5;i++){
    box(i*428+156,65,41,300,'#18182d');box(i*428+150,40,52,30,'#201934');
    box(i*428+164,39,33,1,'#915063');
    box(i*428+183,72,5,280,'#3f2a4b')
   }
   for(let i=0;i<25;i++){
    box(i*90-12,65,9,306,'#201c3a');box(i*90-5,71,3,300,'#3e2e4a')
   }
   let r=seeds(674);
   for(let i=0;i<120;i++){
    let x=r(-10,1600),y=r(-2,8);
    oval(x,y,r(2,7),r(1,3),'#6b414e');
    oval(x-.35,y-1.6,r(1.7,5),r(.51,1.3),'#fff4bc')
   }
   glow(480,4,244,'#ffc26e99',.175);
 });
 // Small wet points catching the sun, on a separate plane from the water.
 const rand=seeds(5279);
 for(let i=0;i<31;i++){
  const t=rand(0,TAU),x=rand(270,837)-49*dolly,y=rand(606,905)+28*dolly+6*sin(f*.028+t),w=rand(1.05,9);
  local(()=>{
   g.globalAlpha=.6*(.5+.5*cos(t+f*rand(.046,.1)));
   oval(x,y,w,w*.96,'#ffb56e7d');
   if(w>5)glow(x,y,w*3.4,'#ff905058')
  })
 }
}
function drawLayers(p,a){
 const {g,local,box,lin,rad,glow,oval,shape,line}=p;
 function h(fn){local(()=>{atHead(g,a);fn(p,a)})}
 h(()=>hind(p.hair,a));base(p.coat,a);hood(p.coat,a);h(skin);h(()=>crown(p.hair,a));
 // Orange rim light and picked wet highlights.
 h(()=>{
  let rng=seeds(71976);
  for(let [x,y,t] of [[1151,164,1.3],[1219,185,.46],[1211,190,.23],[969,120,.72],[1049,308,.6],[1095,219,.4],[1288,195,.57],[1324,240,.48],[1254,406,.76],[1274,416,.32],[1361,370,.6],[1337,314,.31],[1011,380,.45],[814,226,.82],[874,150,.22],[1167,313,.38],[1270,275,.8]]){
    oval(x,y+3*t,5*t,7.4*t,'#251637',-.42);
    oval(x,y+2*t,4.2*t,6.8*t,'#756382',-.42);
    oval(x-2*t,y-1*t,2.4*t,3.8*t,'#ffe8b5',-.11);
    if(t>.78)glow(x,y,11,'#ff906c45')
  }
  glow(790,253,237,'#ff875a47',1.25);
  glow(880,638,189,'#fd7d4237')
 });
}
function render(p,a,{backdrop:bg,plate:plates,mid:temp,night}){
 const {f}=a;
 const {g,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 const {dolly,wind,rise}=a;
 plates.g.drawImage(bg,0,0,W,H);windows(plates,a.windowClock);ripples(plates,f);
 local(()=>{
  g.translate(739,371);g.scale(1.006+.23*dolly,1.006+.23*dolly);g.translate(-739+99*dolly,-371);
  g.filter='blur('+(2.6+7*dolly)+'px)';
  g.drawImage(plates.c,-2,-2,W+4,H+4)
 });
 box(0,0,W,H,lin(0,0,0,H,'#43358005','#f9844f0a','#14133146'));
 temp.g.clearRect(0,0,W,H);ground(temp,a);
 local(()=>{g.filter='blur(3px)';g.drawImage(temp.c,-5,0,W+10,H)});
 // Her lean and the modest push keep the same axis through the reaction.
 local(()=>{
  g.translate(924+a.truck,393);g.scale(1+dolly,1+dolly);g.translate(-924,-393);
  drawLayers(p,a);
 });
 // She lowers the same envelope below the frame as her attention shifts away from it.
 if(a.paper&&f<43) {
   const b=handPose(89),d=sm(11,43,f);
   b.wing=-4+6*sin(f*.22);b.urge=1;
   temp.g.clearRect(0,0,W,H);
   temp.local(()=>{
    temp.g.translate(412+19*d,923+306*d+3*sin(f*.154));
    temp.g.rotate(-.061+sin(f*.075)*.035);temp.g.scale(.565,.565);temp.g.translate(-742,-450);
    palm(temp,b);hook(temp,b);thumb(temp,b);sleeve(temp.coat,b)
   });
   local(()=>{g.filter='blur(3px)';g.drawImage(temp.c,0,0,W,H)});
 }
 // Atmospheric scatter, optically displaced secondary glints and a slight vignette.
 if(night){
   glow(510,258,403,'#358efa2b',.89);
   glow(777,421,164,'#4e8dff21');
 }else{
 glow(518,442,413,'#ff814534',.89);
 glow(534,442,215,'#ffa74427');
 glow(788,463,143,'#ff714224');
 for(let i=0;i<5;i++){
  let t=[.42,1.17,1.41,1.54,2.06][i],x=518+(282+18*dolly)*t,y=442+22*t;
  oval(x,y,[41,25,11,7,17][i],[41,25,11,7,17][i],i%2?'#ff8b480e':'#ffb5770d')
 }
 }
 box(0,0,W,H,lin(0,0,0,H,'#27172e26',[.23,'#41283a00'],[.7,'#15183400'],'#15123559'));
 box(0,0,W,H,rad(828,389,950,'#20072800',[.66,'#150c2c00'],'#0b092a41'));
}
export {render,drawLayers,ground};
