// The last span of the pier, steel trestles and the courier launch.
// Light travels in from the left. Wet surfaces mirror each boot in place.
import {seeds,sin,cos,min,max,cl,pi,floor} from './ink.mjs';
import {edge,Y} from './motion.mjs';
import {shoeLeg} from './stride.mjs';
const night='#1a1832',dark='#29213d',rust='#c2684d',lit='#ffde8a',spark='#fffadc';
function rivet(p,x,y,r){
 p.oval(x+1.6*r,y+.57*r,1.95*r,r,'#170f2b66');
 p.oval(x,y,r,r,'#664158',0,night,r*.2);
 p.oval(x-r*.33,y-r*.33,r*.68,r*.55,'#db8762',-.39);
 p.oval(x-r*.5,y-r*.47,r*.48,r*.28,lit,-.5);
}
function wet(p,a,x0,x1,y0,base,boat){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const q=boat?a.boat:0,back=boat?-27:-20,front=boat?37:52;
 const lo=max(x0,a.x-q-1380),hi=min(x1,a.x-q+1380);
 if(lo>=hi)return;
 box(x0,back,x1-x0,front-back,base);
 const left=floor((lo-x0)/142),right=floor((hi-x0)/142);
 clip('M'+x0+' '+back+'H'+x1+'V'+front+'H'+x0+'Z',()=>{
  for(let i=left;i<=right+1;i++){
   const rand=seeds(i+441),x=x0+i*142;
   const d=(x+q-a.x)*.036-7;
   poly([[x+d,back],[x+145+d,back],[x+142-d,front],[x-d,front]],
      i%3===0?'#281d3a31':i%3===1?'#1716361d':'#fff3bd14');
   const seam='M'+(x+d)+' '+back+'L'+(x-d)+' '+front;
   line(seam,'#2d1735a5',1.8);
   line('M'+(x+d-1)+' '+back+'L'+(x-d-1)+' '+front,'#ffb769bb',.86);
   for(let j=0;j<21;j++){
     const a=x+rand(0,142),b=rand(back,front);
     oval(a,b,rand(1,21),rand(.12,.79),rand()<.48?'#3f274c63':'#fff19e66',.012)
   }
   for(let dy of [back+8,front-5]){
    const xx=x+d*(dy<0?1:-1)+11;
    oval(xx,dy,4.2,1.75,night);oval(xx-1,dy-.7,3.8,1,lit);
   }
   if(rand()<.74){
    const u=x+rand(0,100),v=rand(-6,13),w=rand(45,133);
    oval(u,v,w,rand(6,23),'#51315978');
    oval(u-w*.37,v+8,w*.31,rand(2,7),'#64426891');
    oval(u+w*.41,v-4,w*.8,rand(3,8),'#6b556ea4');
    oval(u-w*.7,v,w*.38,.86,'#fff2bdaa');
   }
  }
  // The boots are reflected only in the puddle beyond the contact line.
  clip('M'+x0+' 0H'+x1+'V'+front+'H'+x0+'Z',()=>{
    local(()=>{
     g.globalAlpha=.32;g.translate(-q,0);g.scale(1,-.59);g.translate(0,-y0);
     for(const l of a.legs)shoeLeg(p,l)
    })
  });
  const bounce=cl(1-(y0-a.y-320)/340);
  oval(a.x-q+69,3,259,16,'rgba(28,16,48,'+bounce*.32+')',.019);
  for(const l of a.legs){
    const [x,y]=l.sole;
    const opacity=cl(1-(y0-y)/210);
    oval(x-q+61,4,43+opacity*47,8,'rgba(29,15,37,'+opacity*.67+')',.021);
    oval(x-q+24,0,31+22*opacity,3.6,'rgba(30,18,42,'+opacity**4*.82+')',.013);
  }
  for(let i=left;i<=right+1;i++){
    const seed=seeds(8041+i),x=x0+142*i;
    for(let n=0;n<11;n++){
      const l=x+seed(-82,105),t=seed(-12,front),w=seed(4,73);
      poly([[l,t],[l+w*.41,t+seed(.1,1.28)],[l+w,t]],seed()>.44?'#ffe38bcb':'#fffbc486')
    }
    const a=seed(3,20);
    box(x+seed(0,74),a,seed(11,60),.96,'#fff9e0');
  }
  box(x0,back,x1-x0,2.4,spark);box(x0,front-3,x1-x0,2.16,'#f3a965')
 });
}
function pier(p,a,c){
 if(a.x<edge-1470)return;
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const L=edge,R=7630;
 const lo=max(0,floor((a.x-L-1460)/384)),hi=min(19,floor((a.x-L+1550)/384));
 for(let k=lo;k<=hi;k++){
  const u=L+k*384;
  local(()=>{
    g.translate(u,0);
    // Handrail visible on the far edge while the crane clears the open end.
    box(6,-206,9,194,'#453250');box(6,-206,2,188,'#ed8958');
    box(5,-198,11,45,'#2d2446');
    box(7,-196,3,42,rust);box(5,-181,11,5,lit);
    box(0,-35,27,19,dark);box(0,-34,3,19,lit);
    box(8,-208,386,10,night);box(7,-208,386,3,'#ec915f');
    box(7,-208,386,.89,spark);
    for(let v of [-154,-66]){
      line('M10 '+v+'q176 24 384 0',dark,2.7);line('M10 '+(v-1)+'q176 24 384 0','#ffe68a',.74)
    }
    if(!k){
     line('M1 -34V-200Q1 -212 11 -212H52',night,13);
     line('M-3 -34V-200Q-3 -217 12 -217H46',lit,3);
     box(-10,-126,17,26,'#d8503d');box(-10,-114,17,6,'#ffeaa6');
     oval(-2,-218,7,5,'#fff6b8');glow(-2,-218,65,'#ffe793aa',.68)
    }
    if(k%2===1){
     const n='M3 -208V-431Q3 -460 -24 -466L-78 -478';
     line(n,night,11);line(n,'#9b6167',6);
     line('M-2 -210V-431Q-2 -458 -27 -461L-68 -470','#ffad62',1.55);
     shape('M-114 -468Q-95 -504 -39 -469L-47 -458L-115 -463Z',dark,night,1.65);
     oval(-81,-462,30,4,'#ffdf84',.055);glow(-83,-456,66,'#ffb948aa',.74);
    }
    shape('M0 53H384V104L362 120H22L0 110Z',lin(0,44,0,119,'#694054','#382741','#1b1835'),night,2);
    box(5,64,379,11,'#211635');box(2,100,382,3,'#ae5c4c');box(4,104,380,3,night);
    box(2,53,383,5,'#f3ac6f');
    shape('M20 110L194 270L214 267L56 110Z',dark,night,3);
    shape('M366 110L204 279L186 253L325 106Z',dark,night,3);
    box(0,67,48,543,night);box(0,70,10,538,rust);box(0,69,2,543,lit);
    box(-6,70,58,51,'#68405a');box(-4,70,8,50,'#c4674e');
    line('M7 72H51 M5 120H51',night,2.8);
    for(let x of [6,41,95,215,342])for(let y of [83,97])rivet(p,x,y,3.1)
  })
 }
 wet(p,a,L,R,0,lin(0,-20,0,52,'#ffbc63','#cd7e66','#754864','#553855','#322646'),false);
 box(L,51,R-L,3,night);box(L,49,R-L,2,'#ffd179');
 box(L,-21,6,78,'#ffc471');box(L,-20,1.9,74,spark);
}
function vessel(p,a,c){
 if(a.x-a.boat>1970||a.f<0)return;
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const L=-736,R=724;
 local(()=>{
  g.translate(a.boat,Y);
  // Upper radio mast, navigation bulb and aerials behind the stack.
  for(let x of [-643,614]){
   box(x-11,-64,21,38,night);box(x-12,-36,25,11,'#534360');
   shape('M'+(x-12)+' -56v-19q13 -18 25 0v19Z',x<0?'#d94728':'#3abaa9',night,2.3);
   oval(x-2,-72,6,7,'#fff5b0');box(x-14,-61,27,4,'#ffc06e');glow(x-3,-70,55,x<0?'#ff8b3c99':'#96ffdeaa',1)
  }
  box(507,-357,10,335,night);box(507,-357,2,332,lit);
  shape('M430 -22L443 -151L518 -151L579 -29Z','#284967',night,3.7);
  shape('M440 -153L476 -153L459 -31L430 -28Z','#455c78',night,2);
  shape('M444 -147L519 -147L533 -116L433 -118Z','#b7473d',night,2);
  shape('M434 -116H535L542 -99L433 -101Z','#ffc978');
  box(423,-162,111,12,night);box(424,-161,108,3,'#ffad64');
  for(let i=0;i<5;i++){
   box(480,-85+9*i,32,5,night);box(480,-85+9*i,4,4,'#f2a060')
  }
  line('M541 -57V-200 M561 -37V-233 M517 -322L693 -28 M505 -335L236 -29',dark,2.6);
  line('M500 -230Q545 -209 574 -231',night,1.8);
  shape('M481 -256H543V-245H481Z',dark,night,2);box(480,-257,63,2,lit);
  local(()=>{
   g.translate(512,-351);g.rotate(-.08*sin(.83*a.phase));
   const b=13*sin(a.phase*.73),h=8*cos(.53*a.phase);
   shape('M0 0 Q38 '+(-16+b)+' 71 -8 T165 '+h+' L109 '+(14+h)+' L169 '+(36+h)+'Q95 16 70 33T0 38Z','#ce3832',night,2.04);
   shape('M1 1Q36 '+(-15+b)+' 71 -6T161 '+h+'Q118 7 62 4L32 32L27 8L0 17Z','#ff8a36');
   line('M14 20l22 -2M20 26l15 -2','#ffe799',3);
  });
  oval(511,-357,7,7,lit);glow(511,-355,46,'#ff8d51cc');
  shape('M-718 34H687L723 320H-643Z',lin(-708,64,123,136,'#fead64','#986164','#395570','#172740'),night,4);
  for(let i=0;i<8;i++){
   const x=-671+165*i;
   local(()=>{
    g.translate(x,0);g.transform(1,0,.135,1,0,0);
    const pane='M8 83H123Q135 83 135 97V260H4V91Z';
    shape(pane,lin(5,80,74,237,'#17243c','#356884','#725170','#2d2749'),night,7);
    clip(pane,()=>{
      shape('M-28 173L48 66H97L-16 239Z','#ffbc778c');
      shape('M-28 258L99 72H116L51 177Z','#ffe79a75');
      box(14,167,34,8,'#ffdb85ab');box(41,143,12,55,'#2522319c');
    });
    line('M-4 231V91Q-4 80 7 77L74 76','#ab7971',4);
    rivet(p,143,102,3.2)
   })
  }
  shape('M-736 29H725V62L704 70H-719L-736 55Z',lin(-736,39,468,40,'#b76757','#5b4863','#293a58','#192840'),night,3);
  box(L,38,R-L,8,'#e27744');box(L,36,R-L,4,'#ffe385');box(L,61,R-L,4,night);
  for(let i=0;i<17;i++)rivet(p,L+21+86*i,55,3.5);
  oval(371,161,80,80,'#00000000',0,night,32);oval(371,161,80,80,'#00000000',0,'#e95935',25);
  for(let i=0;i<4;i++)local(()=>{
    g.translate(371,161);g.rotate(pi/2*i+.44);
    poly([[-13,-96],[13,-96],[11,-66],[-10,-66]],'#ffeca1',night,1.25)
  });
  wet(p,a,L,R,Y,lin(0,-27,0,47,'#ffe398','#e5996d','#88617b','#3a4968','#1b2b48'),true);
  box(L,-25,2.6,64,spark);box(L+2,-25,4,65,lit);
  for(let x of [-722,632]){
    box(x,-7,68,15,night);box(x,-7,58,3,lit);box(x+14,-25,34,22,dark);
    box(x+13,-25,3,18,rust);box(x+3,-29,55,8,night);box(x+4,-28,24,2,spark)
  }
 })
}
export {pier,vessel};
