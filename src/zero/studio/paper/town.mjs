// Background art. The silhouettes are ordered from the mountains to the banks.
import {W,pi,TAU,sin,cos,min,max,pow,seeds,sm,bell,canvas} from './ink.mjs';
const sun=518;
function sky(p){
 const {g,c,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 const rng=seeds(7042);
 box(0,0,W,640,lin(0,0,0,620,'#32355f','#735891','#ce7694','#ff9e7a','#ffd997','#f5ae81'));
 // Radiance behind the cloud deck.
 glow(536,418,460,'#ffb645c2',.83);
 glow(sun,420,290,'#ffd366ab',.61);
 for(let n=0;n<65;n++){
  let x=rng(-200,1600),y=rng(97,439),w=rng(10,265),h=rng(1,5);
  shape('M'+x+' '+y+'q'+w/2+' -'+h+' '+w+' -'+h+' t'+w*.7+' -'+h*.2+' q-'+w+' '+(h*1.6)+' -'+w*1.7+' '+h*1.2,'#ffd8b430')
 }
 function bank(x0,y0,len,height,n,top,face,rim){
  let cols=[];
  for(let i=0;i<n;i++){
   let x=x0+len*(i/n),y=y0-rng(-.25,.25)*height-.06*(x-x0);
   let w=len/n*rng(1,3.8),h=height*rng(.05,.58);
   cols.push([x,y,w,h]);
  }
  for(const [x,y,w,h] of cols){
   oval(x,y+height*.065,w,h,rim,-.051);
   for(let j=0;j<20;j++){
    let t=rng(.015,3.126),r=rng(.06,.31)*h,dx=x+cos(t)*w,dy=y+sin(t)*h-(dx-x)*.051;
    oval(dx,dy+height*.035,r*1.7,r,rim,-.08);
   }
  }
  for(const [x,y,w,h] of cols){
   oval(x,y+height*.006,w+.6,h+1,top,-.051);
   for(let j=0;j<25;j++){
    let t=rng(.015,3.126),r=rng(.07,.31)*h,dx=x+cos(t)*w,dy=y+sin(t)*h-(dx-x)*.051;
    oval(dx,dy-height*.02,r*1.85,r,top,-.075)
   }
  }
  for(const [x,y,w,h] of cols){
   for(let i=0;i<15;i++){
    let r=rng(.07,.56),dy=rng(-.33,.75),dx=rng(-1,1)*w;
    let xx=x+dx,yy=y+dy*h-dx*.051;
    shape('M'+xx+' '+yy+'q'+(w*r*.48)+' -'+(r*h*.45)+' '+(w*r*1.85)+' -'+(r*w*.11)+' q-'+(w*r*.98)+' '+(r*h*.18+r*w*.08)+' -'+(w*r*1.85)+' '+(r*w*.11),i%4?face+'a0':rim+'5b')
   }
  }
 }
 bank(40,361,1550,79,22,lin(0,256,0,382,'#bd678f','#f49989'),'#e68c89','#ffd7a1');
 bank(810,251,1100,148,19,lin(0,112,0,287,'#855787','#ce6c89'),'#ab6185','#ffbd97');
 bank(-390,215,744,100,18,lin(0,116,0,244,'#725787','#bb678d'),'#a3658b','#ffb89a');
 bank(-281,110,1104,175,21,lin(0,-12,0,152,'#383762','#80517d'),'#654773','#c16c91');
 // Long contrail in the clearing.
 shape('M300 358 Q605 271 1117 -52 Q647 248 300 358','#fff2c284');
 line('M405 324 Q739 207 1154 -76','#ffdfb65d',.87);
 for(let i=0;i<130;i++){
  const x=rng(0,1220),y=rng(78,432),w=rng(5,94);
  line('M'+x+' '+y+'l'+w+' -'+w*.056,'#ffe5bc66',rng(.5,2.1));
 }
 glow(sun,433,228,'#ffb04abd',.9);
 glow(sun,433,118,'#ffe26ac7');
 oval(sun,433,56,56,lin(sun,377,sun,489,'#fffed8','#fff5a8'));
 for(let i=0;i<14;i++){
   let y=rng(408,480),x=rng(345,485),w=rng(104,335);
   shape('M'+x+' '+y+'l'+w+' -2.5 l'+(-w*.54)+' 3 Z',i%3?'#ffc3838f':'#fff6b8bf')
 }
 for(let i=0;i<6;i++) {
   let x=224+rng(0,236),y=rng(287,344),w=rng(3.2,8);
   line('M'+(x-w)+' '+y+'q'+(.7*w)+' 0 '+w+' '+(.32*w)+'q'+(.09*w)+' -'+(.45*w)+' '+w+' -'+(.78*w),'#a35468',.9)
 }
}
function town(p){
 const {g,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 const rand=seeds(78133);
 for(let k=0;k<4;k++){
   let y0=413+k*36,steps=80-k*7,start=rand(0,pi*2),points=[];
   for(let i=0;i<=steps;i++){
    let x=1600*i/steps,y=y0-63*pow(sin(x/302+start),4)+rand(-15,15)+77*bell(x,520,170);
    points.push([x,y]);
   }
   poly([...points,[1600,640],[0,640]],['#c57589','#ab6b87','#925f82','#80577d'][k])
 }
 function towers(y0,minh,maxh,dx,color,lit,windows,width=1){
  for(let x=0;x<1600;x+=rand(dx,dx*2)){
   let h=rand(minh,maxh)*(1-.57*bell(x,522,126)),w=rand(dx,dx*2.5)*width,y=y0-h;
   box(x,y,w,h,color);
   box(x+(x<sun?w-3:0),y,3,h,lit);
   box(x,y,w,1.3,lit);
   if(rand()>.36){
    box(x+3,y-3,w*.57,3,color);
    if(rand()>.45)box(x+7,y-10,w*.21,11,color)
   }
   if(rand()>.56){
    let u=x+rand(4,w*.66),v=y-rand(8,38);
    line('M'+u+' '+y+'V'+v+'m-5 4h11',color,1.35);
    if(rand()>.63)oval(u,v,1.5,1.5,'#ff7665')
   }
   for(let yy=y+5;yy<y0-3;yy+=rand(6,10)){
    for(let xx=x+4;xx<x+w-4;xx+=rand(5,10)){
      if(rand()>.41)box(xx,yy,rand(1.7,4.4),rand(1.8,4.5),rand()>.58?windows:lit);
    }
   }
  }
 }
 towers(533,35,111,12,'#946185','#ee988893','#ffd879a2');
 towers(578,21,128,20,'#67547c','#e7848396','#ffc579');
 towers(596,16,82,32,'#443e68','#ad6574b5','#ffe49a');
 // Station platform on the embankment. Perspective is set by the bridge.
 shape('M-3 511 L830 568 L1600 556 V574 L804 577 L-3 532Z','#433359');
 line('M0 512L850 569L1600 556','#ffab79',1.8);
 line('M0 528L816 575L1600 562','#271f48',2.2);
 for(let i=0;i<15;i++){
   let x=i*102,w=max(7,28-x*.025),y=521+min(x,800)*.063;
   shape('M'+x+' '+y+'l'+w+' 2l-'+w*.27+' 18v69h-'+w*.6+'v-67Z','#423159');
   box(x+2,y+w,w*.12,72,'#e6816a')
 }
 for(let i=0;i<41;i++){
   let x=i*20,y=512+x*.068;
   box(x,y-8,1,8,'#412f50')
 }
 line('M0 503L818 560','#644366',1.9);
 // Closer bank, warehouses, gables and riverside path.
 towers(601,8,56,30,'#332c50','#885c72','#ffc172');
 for(let i=0;i<13;i++){
   let x=25+i*48,y=565+rand(-5,9),w=rand(25,61);
   if(x>404&&x<616)continue;
   box(x,y,w,603-y,'#383055');
   poly([[x-6,y],[x+w*.31,y-16],[x+w-15,y-16],[x+w+5,y]],'#423052');
   line('M'+(x+w-16)+' '+(y-16)+'l20 16','#ff9f70',2);
   for(let j=0;j<3;j++)box(x+j*w/3.3+4,y+9,w*.12,7,rand()<.42?'#ffc277':'#795466');
 }
 box(0,592,1600,22,'#221e40');
 line('M0 592 L1600 592','#bf7472',2);
 for(let i=0;i<76;i++){
  let x=i*21.35,y=586+rand(-2,3);
  if(i%4===0){
    box(x,569,1.6,22,'#241c3d');glow(x,569,17,'#ff9b43a2');oval(x,569,1.6,2.5,'#fff6c1')
  }
  if(rand()>.42){glow(x,y,13,'#ff725483',.6);box(x,y,rand(3,8),3,'#ffdc98')}
 }
 glow(sun,434,346,'#ff8962a0',.91);
 glow(sun,457,217,'#ffb65e86');
 glow(sun,428,131,'#ffd9617c');
}
function farWater(p){
 const {g,c,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 box(0,606,1600,294,lin(0,606,0,900,'#624574','#484672','#394773','#182d51'));
 let r=seeds(90221);
 for(let i=0;i<360;i++){
  let x=rngX(),w=r(1,16),h=r(6,233);function rngX(){return r(0,W)}
  box(x,607,w,h,lin(x,607,x,607+h,r()>.62?'#feb88558':'#19193b80','#27276300'))
 }
 glow(sun,646,120,'#fe8c6fe4',2.2);
 for(let i=0;i<1380;i++){
   let x=r(0,1610),y=r(608,900),u=(y-606)/270,w=r(5,24)*(1+u*2.35),h=r(1,2.6)*(1+u);
   let f=bell(x,sun,65+u*58);
   shape('M'+x+' '+y+'l'+w*.5+' -'+h*.5+' l'+w*.6+' '+h*.45+'l-'+w*.65+' '+h+' Z',r()<f*.55?'#ffcd9399':r()>.63?'#c279965d':'#172a5663');
 }
}
function building(p){
 const {g,c,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 // Four stories with exposed service pipes and a rooftop water tower.
 box(0,307,216,318,lin(0,308,0,630,'#514061','#26213f'));
 poly([[217,307],[295,346],[295,604],[217,624]],lin(202,304,285,624,'#ae596c','#572f50'));
 box(0,304,216,9,'#292442');
 box(9,280,86,24,'#312943');
 shape('M217 305L301 345 L299 352 L217 314Z','#663b58');
 line('M0 302H217L302 345V350','#ef9575',2);
 box(186,239,5,63,'#3b2d4d');
 line('M188 258 h-27m17 -9V265m-11 -15v17m-12 -10h47','#41304c',1.65);
 let ink='#312649';
 for(let i=0;i<4;i++){
  let y=322+i*67;
  for(let x=12;x<200;x+=52){
   box(x,y,39,49,ink);box(x+2,y+2,36,47,'#181f38');
   if(x>155)box(x+1,y+5,35,29,'#705169');
   box(x+16,y+2,2,47,ink);
  }
  box(0,y+51,222,10,'#201e37');
  box(0,y+49,222,3,'#66506b');box(218,y+49,4,10,'#ee8164');
  line('M0 '+(y+28)+'H221','#1b1933',2.8);
  for(let x=5;x<221;x+=7)box(x,y+28,1.6,22,'#2b223b');
  for(let j=0;j<2;j++){
    let x=226+j*32;
    box(x,y+18+j*10,20,23,'#442e4d');
    box(x,y+18+j*10,2,23,'#fb875f')
  }
 }
 for(let a of [202,210,282,289]){box(a,343,2.7,260,ink);box(a+3,343,1,260,'#ec9370')}
 line('M298 346V605','#ffbd82',3);
 for(let i=0;i<3;i++){
   box(49+i*26,260,5,45,'#322447');
 }
 line('M49 262l51 40m0 -40l-51 40',ink,3.4);
 box(37,194,81,75,lin(37,194,119,194,ink,'#553351','#9b5262'));
 oval(77.5,194,40.5,7,'#4e3251');
 oval(77.5,270,40.5,5,'#432942');
 for(let i=0;i<4;i++){let y=201+20*i;line('M36 '+y+' q40 10 82 0',ink,2)}
 line('M119 196V269','#fdab76',3);
 for(let i=0;i<18;i++)box(9+i*12,285,1.75,19,ink);
 line('M0 285 H213L282 329',ink,1.8);
 // Number plaque on the sunlit corner.
 shape('M244 366L275 378V425L244 417Z','#24203d','#fda06f',1.9);
 line('M252 381l15 5l-11 20','#ffdb93',4.4);
 glow(259,394,26,'#ff846e72',1.1);
 shape('M0 600H310L391 595V613L0 667Z','#1d1b32');
 line('M0 610L307 605L396 596','#61445f',3);
 // Track wires, power pole and ceramic insulators in silhouette.
 shape('M100 619 L123 87L133 87L124 615Z','#241e38');
 line('M132 90L123 613','#9a5062',1.2);
 for(let y of [131,156,214,224]){
    line('M82 '+y+'l94 3','#27203a',5.5);
    for(let x of [87,99,151,166,172]){
     box(x,y-9,3.4,11,'#211d37');
     box(x-1,y-8,6,2,'#62405b')
    }
 }
 for(let [a,b,x,y] of [[85,122,612,-10],[98,125,696,-20],[167,144,851,-57],[172,146,888,-42],[157,213,1018,-21],[171,215,1057,-15]]){
   line('M-12 '+(b-23)+' Q58 '+(b-8)+' '+a+' '+b+' Q'+(x*.55)+' '+(b+95)+' '+x+' '+y,'#241d37b8',1.7)
 }
 for(let [x,y] of [[121,145],[152,187],[121,295]])line('M'+x+' '+y+' Q214 '+(y+107)+' 338 '+(y+66)+' Q876 '+(y+157)+' 1680 '+(y-285),'#201d37',1.75);
 for(let i=0;i<8;i++)box(127+i%2*4,156+i*6,7,4,'#342b49');
 box(87,182,32,49,'#302842');box(88,182,30,4,'#63435b');
 line('M133 174Q164 186 147 207T145 238L126 245','#271e35',5);
 // Street light trailing the railing.
 line('M340 617V323Q340 299 357 294L389 294','#39263c',5);
 line('M342 501L342 323Q342 299 356 296','#eba470',1.9);
 shape('M371 294L373 289H400L408 295L403 300H371Z','#332343');
 box(374,299,28,4,'#ffe1a0');glow(387,302,47,'#ffb144a0',.87);
 line('M343 357L326 356','#422943',4);box(328,357,9,27,'#642f49');
 glow(341,368,181,'#ff77534b');
}
function windows(p,f){
 const {g,c,box,shape,poly,line,oval,lin,rad,glow,clip,local}=p;
 let r=seeds(3941);
 for(let i=0;i<4;i++){
  let y=322+i*67,bright=1-sm(44+10*i,46+10*i,f);
  for(let x=12;x<200;x+=52){
   let strength=r(.57,1);
   local(()=>{
    g.globalAlpha=bright*strength;
    if(g.globalAlpha<.002)return;
    for(let j=0;j<3;j++){
     let u=x+3+j*12;
     box(u,y+4,10,22,lin(u,y+4,u,y+24,'#ffc075','#ff9874'));
     box(u,y+4,10,4,'#fff0ad');
     if(j===0)box(u,y+9,4,17,'#b96467');
     if(j===1&&i===1){oval(u+4,y+20,4,5,'#80405c');box(u+1,y+22,8,4,'#5b3858')}
    }
    glow(x+19,y+15,42,'#ff90535c',1.1)
   })
  }
  local(()=>{
   g.globalAlpha=bright;
   for(let j=0;j<2;j++)box(230+j*32,y+21+j*10,11,18,'#ffb879');
   glow(249,y+33,65,'#fe794c75',.78);
  })
 }
}
function ripples(p,f){
 const {g,shape,line,box,glow,oval,local}=p;
 let r=seeds(35022);
 for(let i=0;i<329;i++){
   let x=r(60,886),y=r(605,901),u=(y-597)/280,t=r(0,TAU)+f*r(.035,.117),amp=sin(t),w=r(3,17)*(1.3+1.5*u)*(1.02+.72*amp);
   const hot=Math.abs(x-sun)<56+44*u,left=x<290;
   let a=left?.82-.65*sm(42+i%23,52+i%26,f):.93;
   g.globalAlpha=a*(.65+.35*cos(t*.62));
   x+=amp*4;y+=3*cos(t)*u;
   if(hot||left){
    oval(x,y,w*.72,r(.65,1.75),hot?(amp>.43?'#fff5b9':'#ffb984'):'#ff9769',-.04*amp);
    if(i%10===0&&amp>.28){glow(x,y,w*1.7,'#ff8b67a5',.5);oval(x,y,2,2,'#fffcd6')}
   }else oval(x,y,w,.73,'#ff9d9765');
 }
 g.globalAlpha=1
}
// The moon, cloud shadows and stars live in the matte. This keeps them
// behind buildings and allows the lens to move past them in the leap.
function nightfall(p){
 const {g,local,box,shape,oval,lin,glow}=p;
 local(()=>{
   g.globalCompositeOperation='multiply';
   box(0,0,W,640,lin(0,0,0,620,'#192872','#2453a8','#446cdc','#574cad'));
 });
 box(0,0,W,640,lin(0,0,0,590,'#0e13337b','#11265874','#743d7636'));
 const rng=seeds(28231);
 for(let i=0;i<178;i++){
   const x=rng(0,W),y=rng(0,351),w=rng(.4,2.1);
   oval(x,y,w,w,i%3?'#91dcff90':'#c3d4ffdf');
   if(i%11===0)glow(x,y,w*11,'#468aff93');
 }
 glow(510,253,228,'#2cbcf8a8');
 glow(510,253,78,'#b7d8ff80');
 shape('M527 207A49 49 0 1 0 553 276A52 52 0 0 1 527 207','#efffff');
 for(let i=0;i<25;i++){
   const x=rng(246,576),y=rng(256,316),w=rng(51,321);
   shape('M'+x+' '+y+'l'+w+' -8l-'+w*.56+' 6.5Z',i%3?'#3340798a':'#5392e38c')
 }
}
function landscape(scale=1.25,night=false){
 let p=canvas(scale);
 sky(p);
 if(night)nightfall(p);
 town(p);farWater(p);building(p);
 if(night) p.local(()=>{
   p.g.globalCompositeOperation='multiply';
   p.box(0,0,W,900,p.lin(0,340,0,644,'#ffffff','#5171c6','#628fed'));
 });
 return p.c
}
export {landscape,ripples,windows,sun,sky,nightfall,farWater};
