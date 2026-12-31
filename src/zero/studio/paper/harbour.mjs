// The same launch, numbered origami fold and city skyline are shared
// with the crossing. These inserts can be directed independently of speech.
import {W,H,seeds,sin,cos,sm,bell,cl,mix} from './ink.mjs';
import {hook,handPose} from './origami.mjs';
import {palm,thumb,sleeve} from './grip.mjs';
import {vessel} from './launch.mjs';
import {Y} from './motion.mjs';

export function lightPulse(f){
  // The switch contact clicks precede each lamp flare by one frame.
  const t=f%64;
  return Math.max(...[3,14,25].map(start=>sm(start,start+1.6,t)*(1-sm(start+5,start+8,t))));
}

const iron='#1b1b32',edge='#6e5362',glint='#ec9c68';
function beacon(p,f,last){
  const {oval,box,shape,clip,line,lin,local,glow,g}=p;
  const lit=last?1:lightPulse(f);
  const lens='M-81 85L-96 -49C-104 -184 101 -184 96 -49L81 85Z';
  // Bolted bracket, rust around the rings, brass cap and handle.
  box(-34,122,68,677,lin(-34,0,34,0,iron,'#80636a','#443850','#151830'));
  line('M-28 122L-28 779',glint,2.4);
  for(let i=0;i<5;i++){
    box(-39,167+111*i,78,11,iron);
    box(-39,167+111*i,78,2,edge);
  }
  shape('M-56 -119Q-73 -258 0 -255Q73 -258 56 -119',null,iron,14);
  line('M-61 -147Q-73 -261 4 -260','#de9271',3);
  shape(lens,lin(-105,0,96,0,'#651d31','#da4d32','#a93940','#53213d'),iron,6);
  clip(lens,()=>{
    local(()=>{
      g.globalAlpha=.23+.77*lit;
      box(-110,-140,220,260,lin(0,-140,0,66,'#e1422b','#fa9536','#ffe466','#e94623'));
      oval(0,-19,53,102,'#ffd44e');
      oval(0,-15,21,66,'#ffffe8');
      glow(2,-13,109,'#ffe686fa');
    });
    for(let i=0;i<15;i++){
      const y=-111+i*13;
      line('M-107 '+y+'Q0 '+(y+19)+' 107 '+y,'#ffc07587',3);
      line('M-107 '+(y+4)+'Q0 '+(y+23)+' 107 '+(y+4),'#aa17323e',5);
    }
    shape('M-72 -63Q-77 -125 -35 -130L-55 -91L-57 36L-66 16Z','#fff2c2d6');
    oval(56,29,8,24,'#ffb7628f',.09);
  });
  for(const s of [-1,1])local(()=>{
    g.scale(s,1);
    line('M93 89Q121 -47 86 -112',iron,16);
    line('M92 76Q119 -41 85 -107',edge,4);
    line('M59 83Q68 7 61 -110',iron,6);
    line('M69 68Q78 8 68 -94',edge,2);
  });
  shape('M-133 -97L-93 -118Q-59 -149 -49 -173L-29 -185H27L49 -173Q58 -149 93 -118L133 -97Z',
    lin(-132,0,132,0,'#3b2b4a','#b46a54','#73434e','#272238',iron),iron,6);
  shape('M-117 -107L-90 -120Q-58 -150 -47 -172L-21 -178L-42 -140Z','#f3935a');
  box(-134,-104,268,16,iron);box(-134,-104,256,2,glint);
  shape('M-111 63L111 63L116 104L79 125H-79L-116 104Z',lin(-103,0,103,0,iron,'#9b6157','#584052',iron),iron,5);
  box(-118,59,236,14,iron);box(-118,59,235,3,glint);
  for(const x of [-80,-53,47,79]){
    oval(x,89,6,6,iron);oval(x-1,87,4,3,'#ec9862');
  }
  // Condensation clings to the frame. Only the free drops slide.
  for(let i=0;i<16;i++){
    const x=-76+(i*31)%142;
    const y=-69+(i*41)%114;
    oval(x,y+1,2.8,4.2,'#763040a8',.24);
    oval(x-1,y,1.9,1.6,'#ffeaa0');
  }
  local(()=>{
    g.globalAlpha=lit;
    glow(0,-15,283,'#ff5b21d3');
    glow(0,-15,468,'#eb282482');
    glow(0,-10,499,'#ff9b4893',.046);
    glow(-11,-15,114,'#ffd360b2');
  });
}
function ferry(p,f,t,far){
  const {local,g,oval,glow,shape,line,lin}=p;
  const x=mix(1260,550,t),y=(far?650:617)+4*sin(.126*f);
  const k=far?.21:.365;
  local(()=>{
    g.translate(x,y);
    g.rotate(.011*sin(.1*f));
    g.scale(k,k);
    shape('M-732 131L-653 174H721L743 294Q712 347 617 363H-499Q-690 362 -732 131Z',
      lin(0,119,0,361,'#242334','#304468','#711f38','#1c1729'),iron,7);
    line('M-679 315Q-483 352 711 332','#e88851',7);
    g.translate(0,-Y);
    vessel(p,{boat:0,x:0,y:-680,legs:[],f,phase:f*.34},{});
  });
  const seed=seeds(71523);
  glow(x+k*341,y+k*302,277*k,'#ec76384f',.33);
  for(let i=0;i<94;i++){
    const d=seed(-650,1250);
    const u=x+d*k+sin(f*.24+i)*11,v=y+(349+seed(0,45))*k+sin(.22*f+i)*3;
    oval(u,v,seed(5,63)*k,seed(.5,2.6),i%4?'#90b7efa3':'#fff5b4aa',-.026);
  }
}
function numberPlate(p){
  const {shape,line,oval}=p;
  shape('M-75 0L71 -2L72 130L-75 133Z','#252b4a',iron,5);
  shape('M-67 8L62 7L63 121L-67 123Z',null,'#ceb680',3);
  shape('M-38 26H34L36 42L-5 107L-28 108L14 44L-37 47Z','#ffdf9a');
  for(const x of [-56,51])for(const y of [17,112]){
    oval(x,y,5,5,iron);line('M'+(x-2)+' '+(y-2)+'l5 2',glint,1.25);
  }
}

export function harbour(p,shot,f,t){
  const {local,g,box,shape,line,oval,glow,lin}=p;
  const far=shot.camera==='lamp';
  const last=shot.mood==='relief';
  const d=sm(0,1,t);
  if(!far&&shot.mood!=='resolve')ferry(p,f,d,last);
  const x=far?949-228*d:1274-55*d,y=far?348+24*d:419;
  const k=far?1.34+.44*d:.415+.045*d;
  // Cable sag and the far steel piling are on the quay side of the water.
  shape('M'+x+' '+(y-70)+'Q'+(x+230)+' '+(y+37)+' 1686 178',null,iron,9*k);
  shape('M'+x+' '+(y-70)+'Q'+(x+234)+' '+(y+106)+' 1686 178',null,'#311e3c',3*k);
  local(()=>{
    g.translate(x,y);g.scale(k,k);
    beacon(p,f,last);
    g.translate(0,197);
    numberPlate(p);
  });
  if(!far){
    local(()=>{
      g.globalAlpha=.31+.58*(last?1:lightPulse(f));
      glow(x,713,88,'#ff6c38bc',2.4);
      const rng=seeds(859);
      for(let i=0;i<42;i++){
        const dy=rng(0,234),dx=rng(-29,21)+sin(.116*f+i)*7;
        oval(x+dx,634+dy,rng(3,34),rng(.94,2.3),i%3?'#ffc169b0':'#fff9a6ac',.04);
      }
    });
    shape('M-40 854L1660 779L1660 943H-40Z',lin(0,804,0,932,'#392647',iron));
    for(let i=-1;i<15;i++)line('M'+i*129+' '+(851-i*5.7)+'l56 71','#161a30',3);
    box(80,650,119,216,lin(80,0,199,0,'#100e21','#30233e','#131127'));
    oval(139,650,60,24,'#553c59',0,iron,4);
    oval(139,645,49,17,'#251d36');
    line('M-53 610 Q69 742 212 691C109 736 71 657 144 705Q250 745 405 963',iron,23);
    line('M-53 601 Q69 733 212 682C109 727 71 648 144 696Q250 736 405 954',edge,3);
  }
}
export function unfolded(p,f,t){
 const {g,local,glow}=p;
 const a=handPose(95*t);
 const d=sm(.28,.92,t);
 local(()=>{
   g.translate(821+d*162+a.dx,352+a.dy+18*d);
   g.rotate(a.tilt+.019*sin(f*.085));
   const k=.95+.21*d;
   g.scale(k,k);g.translate(-776,-387);
   palm(p,a);hook(p,a);thumb(p,a);sleeve(p.coat,a);
 });
 glow(613,461,388,'#ffae6440');
}

// A stack of envelopes in the deck box. The loose cover lifts from one
// hinge, while the tied letters and brass fittings stay on the deck.
export function letters(p,f,t,recipient){
 const {g,local,box,shape,poly,line,oval,lin,glow}=p;
 const ease=sm(0,1,t),r=seeds(17593);
 const lift=sm(.03,.52,t);
 local(()=>{
   g.translate(797+64*ease,387-12*ease);
   g.rotate(-.166+.104*ease);
   g.scale(1.05+.19*ease,.89+.18*ease);
   box(-990,-782,1980,1564,lin(0,-612,0,500,'#2c2142','#73474b','#342938'));
   for(let i=0;i<13;i++){
     const y=i*131-730;
     box(-980,y,1970,10,'#19152a');box(-980,y+10,1970,2,'#b97155');
     for(let j=0;j<20;j++){
       const x=r(-933,926),v=y+r(15,129);
       oval(x,v,r(30,232),r(.3,3),j%3?'#3e213c53':'#cd80571f');
     }
   }
   box(-550,-372,1100,759,lin(-200,-400,166,400,'#6a4350','#c88652','#703639'));
   box(-518,-335,1036,685,lin(-421,-290,414,329,'#180f2d','#4b2f3c'));
   for(let k=0;k<12;k++)local(()=>{
     g.translate(-14+r(-34,29),81-k*9);
     g.rotate(r(-.094,.088));
     shape('M-399 -206H418V222H-399Z',lin(-337,-197,347,225,'#e68449','#fed693','#a35f48'),iron,3);
     line('M-395 218L393 216','#ffdca4',4);
   });
   box(-432,-217,860,430,'#381c289e');
   local(()=>{
     const flutter=Math.sin(f*.135)*.013;
     g.translate(-27+87*lift,-51-39*lift);
     g.rotate(.034-.087*lift+flutter);
     shape('M-373 -180L394 -180L395 210L-374 209Z',lin(-314,-156,384,146,'#ffe7ac','#ffedc3','#f9b273'),iron,3);
     const upper=-153;
     for(let j=0;j<21;j++){
       const x=-362+j*36;
       poly([[x,upper],[x+21,upper],[x+31,upper-17],[x+9,upper-17]],j%2?'#2f5577':'#c0443b');
     }
     box(237,-139,122,103,'#b0463b');box(244,-132,108,89,'#80343a');
     local(()=>{g.translate(298,-129);g.scale(.55,.65);numberPlate(p)});
     for(let j=0;j<4;j++)line('M154 '+(-105+j*15)+'q69 -16 143 1t99 -9','#491c37c4',2.2);
     for(const y of [81,131])line('M-146 '+y+'H286','#8c49478c',2.8);
     g.fillStyle='#42233d';g.font='italic 600 82px serif';g.textAlign='center';
     g.fillText(recipient,52,54,377);
     for(let j=0;j<120;j++){
       const x=r(-372,391),y=r(-154,199);
       oval(x,y,r(1,7),r(.5,1.3),'#9d532432',-.09);
     }
   });
   // The smaller parcel underneath remains tied with red cotton.
   box(-284,-237,21,511,'#70263d');box(-282,-237,9,511,'#df4d38');box(-276,-234,3,501,'#ffb471');
   shape('M-273 6C-437 -65 -395 80 -273 6C-183 -55 -137 85 -273 6L-198 198M-273 6L-321 134',null,'#63243f',12);
   shape('M-273 5C-437 -66 -395 79 -273 5C-183 -56 -137 84 -273 5L-198 197M-273 5L-321 133',null,'#f87244',5);
   oval(-271,6,16,19,'#bf3733',.48);
   for(const x of [-532,532])for(const y of [-351,367]){
     oval(x,y,10,10,iron);oval(x-2,y-2,7,6,'#ed9159');
   }
   const lid=-335+641*(1-lift);
   box(-544,-359,1088,lid+359,lin(0,-351,0,309,'#663640','#b36c4c','#5d2f3b'));
   box(-548,lid-32,1096,33,lin(0,lid-32,0,lid,'#eca469','#ac5742','#421d33'));
   for(const x of [-320,330])box(x,-371,102,40,'#bc8952');
   box(-91,lid-48,182,72,lin(-1,lid-48,1,lid+23,'#ffe384','#cb7954','#512333'));
   box(-39,lid-36,78,42,iron);oval(-6,lid-16,13,16,'#e99e5e');
 });
 glow(487,216,562,'#ffb15665');
}

export function fallingRain(p,f){
 const {g,local,line,oval}=p;
 local(()=>{
   const seed=seeds(250050);
   g.globalCompositeOperation='screen';
   for(let i=0;i<194;i++){
     const depth=seed(.52,1.79),v=depth*24;
     const x=((seed(0,1950)-v*.24*f)%1950+1950)%1950-99;
     const y=(seed(0,1270)+v*f)%1270-137;
     line('M'+x+' '+y+'l'+(-v*.29)+' '+(v*1.22),i%4?'#a1beff37':'#cce8ff70',depth*.95);
     if(i%7===0)oval(x,y,depth*.8,depth*.95,'#bcd7ff65');
   }
 });
}
