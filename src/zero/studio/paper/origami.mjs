// The last paper crane. One edge of the nearer wing hinges to reveal the ink.
import {sin,cos,cl,timeline} from './ink.mjs';
const border='#601e39',rouge='#d93430',ink='#30314c',gold='#ffd483';
function handPose(f){
 const t=(...p)=>timeline(f,p);
 const breath=sin(f*.119);
 const dy=t([0,105],[8,82],[18,10],[24,-9],[34,0],[47,11],[53,3],[62,-3],[72,4],[84,-3],[96,12]);
 const dx=t([0,26],[18,0],[24,-12],[35,-4],[52,11],[66,4],[84,0],[96,-4]);
 const tilt=t([0,-.076],[21,.034],[39,-.006],[50,-.06],[58,.003],[68,-.021],[94,.018]);
 const urge=t([0,.09],[15,.13],[25,.03],[31,.15],[35,.12],[40,.5],[44,.98],[49,1.08],[55,.982],[61,1.014],[69,.994],[91,1]);
 const tension=t([0,.5],[8,.38],[19,.05],[29,.13],[34,.4],[43,.95],[57,.56],[75,.37],[89,.28]);
 const wing=t([0,15],[9,0],[17,18],[21,12],[26,1],[33,12],[43,-24],[49,8],[54,-7],[61,-10],[69,6],[82,-4],[88,3],[94,-5]);
 return {f,breath,dy,dx,tilt,urge,tension,wing}
}
function hook(p,a){
 const {g,c,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 const {wing,breath,f,tension,urge}=a;
 let u=wing,v=wing*.37+sin(f*.22)*3.2;
 let back=[1038+u*1.6,78+.57*u],root=[759,344],elbow=[864,342];
 // Far wing
 poly([[576,381],back,[836,454]],lin(786,228,854,421,'#ffb341','#fc5a31','#cd1527','#751833'),border,3.8);
 poly([[576,381],back,root],'#f1482a');
 poly([back,[795,357],[863,423]],lin(948,213,864,374,'#ff973d','#f65434','#b91129'));
 poly([[576,381],[684,337],back],lin(655,336,976,93,'#ff8836','#ffce60'));
 poly([back,[708,339],[733,360]],'#ff6c24');
 line('M'+back+'L877 271','#ffb03d',2.52);
 line('M'+back+'L685 333','#ffca5a',2.22);
 line('M587 376L'+back,'#ffe276',3.31);
 line('M'+(back[0]-34)+' '+(back[1]+24)+' L'+(back[0]-3)+' '+(back[1]+3),'#fffdd1',3.7);
 // Tail folds sharply back towards the viewer.
 let tail=[1259+v*.83,192-v];
 poly([[748,403],tail,[932,436],[797,506]],lin(840,347,950,465,'#ff9e41','#ea3b23','#97203a'),border,3.52);
 poly([[750,403],tail,[891,361]],'#ff7644');
 poly([[831,403],tail,[914,400]],'#f33c33');
 poly([[855,437],tail,[884,445]],'#c12230');
 poly([[891,361],[975,353],[876,416]],'#9c1231');
 poly([[927,432],[1058,337],[965,371]],'#962039');
 line('M826 372L'+tail,'#ffcb5b',3.3);
 line('M916 381L'+tail,'#ff7444',1.8);
 line('M1198 '+(234-v)+'L'+tail,'#ff9e63',1.7);
 // The long neck has one deep violet crease on the side in shade.
 let n=[418+v,119+.56*v],b=[308+v*1.6,272+v],m=[498+v*.75,155+v],tip=[452+v,184+.5*v];
 let neck=[n,m,[754,383],[638,492],tip];
 poly(neck,lin(396,166,684,429,'#ffd250','#fc7a28','#e22d27','#ad172e'),border,3.85);
 poly([n,m,[707,344],[653,369]],'#fe4e29');
 poly([m,[696,363],[639,391]],lin(503,180,648,399,'#ffa02e','#ff552b'));
 poly([n,[613,371],[650,436],tip],'#a41d30');
 poly([tip,[654,388],[641,460]],'#d02327');
 poly([[608,356],[640,460],[703,377]],'#831431');
 poly([n,m,[541+v*.8,191+v]],'#ffb144');
 poly([n,[444+v,162+v*.4],tip,[621,412]],'#ffcf6e');
 line('M'+n+'L665 390','#d33a2b',2.1);
 line('M'+tip+'L589 386','#ffbd5b',3.15);
 // Head and beak.
 poly([n,b,tip,m],lin(367,200,459,175,'#c32430','#ff642c','#ffab36'),border,3.85);
 poly([tip,[366+v,222+v],b],'#8a1835');
 poly([tip,[384+v,198+v],n],'#fc7334');
 poly([b,[392+v,181+v],n],'#ffb241');
 poly([tip,m,n],'#f63927');
 line('M'+b+'L'+n+'L'+m,'#fff09a',3.52);
 line('M'+b+'L'+tip,'#912437',2.44);
 line('M'+n+'L'+tip,'#ff9428',1.93);
 line('M'+n+'L'+m,'#ffbd4e',3.43);
 glow(n[0],n[1],66,'#ff8b426b');
 // The folded body between the index finger and thumb.
 let A=[568,375],B=[905,412],C=[235+u*.44,681+u*1.24],anchor=[748,521];
 poly([A,[725,302],[878,355],B,anchor,[631,491]],lin(743,304,762,506,'#ffaf3a','#f52728','#981432'),border,4.7);
 poly([A,[725,302],[747,380]],'#ff7b32');
 poly([[725,302],[878,355],[747,380]],'#ed3723');
 poly([[747,380],[878,355],B,[830,456]],'#b8162c');
 poly([[631,491],anchor,[669,433]],'#fd5533');
 poly([anchor,[895,442],B,[753,446]],'#681437');
 poly([[631,491],A,anchor],'#9c1b31');
 line('M'+A+'L725 302 878 355','#ffbf58',3.67);
 line('M725 302L748 379','#ffd070',1.91);
 line('M878 355L747 380L568 375','#ff7254',2.02);
 line('M748 379L854 432','#701133',1.76);
 // Clipped shadow of the thumb on the body.
 poly([[784,447],[844,405],[923,418],[889,469],[791,483]],'#6b1638c5');
 // Front wing. Its tip is a separate hinge with a white underside.
 let extend=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
 let P=extend(A,C,.282),Q=extend(B,C,.282);
 let angle=(1-urge)*2.65;
 let F=[C[0]+63*(1-cos(angle))+74*sin(angle),Q[1]+(C[1]-Q[1])*cos(angle)-23*sin(angle)];
 let M=extend(P,Q,.45),D=extend(A,B,.45);
 poly([A,B,Q,P],lin(648,357,679,544,'#ff9a42','#f03228','#b61b2c'),border,3.95);
 poly([A,D,M,P],'#ff562b');
 poly([A,extend(A,D,.32),P],'#ffb642');
 poly([D,Q,extend(B,Q,.71)],'#aa1732');
 poly([D,M,[M[0]+26,M[1]+1]],'#c12339');
 line('M'+A+'L'+B,'#ffbc5f',4.4);
 line('M'+M+'L'+D,'#ff9c36',1.73);
 line('M'+A+'L'+P,'#ffd576',3.1);
 if(urge<.45){
  local(()=>{
   g.globalAlpha=cl(1-urge*2.35);
   poly([P,[Q[0]-174,Q[1]-49],Q], '#731536ac');
  })
 }
 let face=F[1]>P[1]+(F[0]-P[0])*(Q[1]-P[1])/(Q[0]-P[0]);
 if(face){
   let lit=lin(433,470,469,615,'#fff7cd','#ffebb9','#febd8a');
   poly([P,Q,F],lit,border,3.2);
   poly([M,Q,F],lin(574,487,307,682,'#f8bcad','#fff6c1','#ffdd98'));
   poly([P,M,F],lin(495,487,227,661,'#fffae2','#fff9bd','#ffc178'));
   poly([P,[P[0]+30,P[1]+5],F],'#ffffda');
   line('M'+F+' L'+M,'#e59673b0',3.13);
   line('M'+F+' L'+P,'#fff5b4',4.8);
   line('M'+F+' L'+Q,'#ee9664',2.44);
   line('M'+Q+' L'+P,'#ffb370',3.33);
   // All pen marks are in material coordinates on the folding flap.
   const N=(s,t)=>extend(extend(P,Q,s),F,t);
   poly([N(.195,.1),N(.528,.1),N(.594,.122),N(.59,.158),N(.465,.184),N(.207,.182),N(.18,.151)],ink);
   poly([N(.504,.124),N(.589,.14),N(.596,.211),N(.656,.347),N(.76,.469),N(.81,.51),N(.8,.546),N(.635,.546),N(.571,.407),N(.528,.318),N(.503,.228)],ink);
   line('M'+N(.197,.185)+'L'+N(.376,.187),'#3a1c39',1.14);
   line('M'+N(.536,.28)+'L'+N(.713,.536),'#3c223f',1.39)
 }else{
   poly([P,Q,F],lin(385,314,490,491,'#fe6033','#ea2326','#a41334'),border,3.7);
   poly([M,F,Q],'#d21d33');poly([P,F,extend(P,Q,.14)],'#ffb33c');
   line('M'+F+'L'+M,'#ff762c',2.1);
   line('M'+P+'L'+F+'L'+Q,'#ffd35d',3);
 }
 // Dusting of fibers, three specular rain beads.
 for(let [x,y,size] of [[636,409,4.4],[651,414,2.4],[785,361,6.1],[507+v*.7,201+v*.42,3.5],[568,292,2.8],[591,326,2.1]]){
   oval(x,y+size*.4,size*.89,size,'#921135');oval(x,y,size*.93,size*.95,'#ff7f46');oval(x-size*.32,y-size*.5,size*.41,size*.36,'#fff7b2');
 }
 glow(572,371,106,'#ff803832');
}
export {handPose,hook};
