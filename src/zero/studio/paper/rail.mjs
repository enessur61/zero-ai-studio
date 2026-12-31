import {W,H,seeds,cos,sin,sm,bell,canvas} from './ink.mjs';
import {sky,nightfall,farWater,ripples,sun} from './town.mjs';

const iron='#1d1834',gold='#ffd890',rim='#fff6cd';
const wrap=(n,len)=>n-Math.floor(n/len)*len;
export function coast(scale,night){
 const p=canvas(scale),r=seeds(92183);
 try{
   const {box,poly,shape,line,lin,oval,glow}=p;
   sky(p);
   if(night)nightfall(p);
   for(let j=0;j<3;j++){
     const points=[[-25,652]];
     for(let i=-1;i<252;i++){
       const x=6.5*i,high=bell(x,1366-j*138,247)+.6*bell(x,7-j*144,215);
       const y=542+j*27-(85-j*17)*high+17*sin(i*.112-3*j)+7*sin(i*.31)+r(-4,6);
       points.push([x,y]);
     }
     points.push([1636,652]);
     poly(points,night?['#34325d','#272b54','#1a2141'][j]:['#956689','#66557c','#39385d'][j]);
   }
   for(let i=0;i<234;i++){
     const x=r(0,W),y=r(571,609)-54*bell(x,1120,315);
     if(x>289&&x<772&&r()>.09)continue;
     const w=r(3,25);
     box(x,y,w,622-y,night?'#222041':'#3e3658');
     line('M'+x+' '+y+'h'+w,r()>.6?'#bc7a77':'#665677',1);
     if(r()>.3)box(x+1.5,y+4,r(1,6),2,r()>.24?'#ffd48c':'#94adcb');
   }
   farWater(p);
   // A flashing beacon on the far cape.
   shape('M955 552L972 536H994L1006 550L1046 558L1080 570L1200 568L1247 584L1335 590L1351 620H908Z',lin(0,535,0,608,'#503650','#272444'));
   shape('M978 548L983 454H1004L1011 549Z','#ffd29b',iron,2);
   shape('M998 455H1004L1011 549L997 545Z','#c7625b');
   box(982,479,24,17,'#c63c40');box(981,519,28,15,'#af353f');
   box(979,448,29,10,iron);box(984,431,18,17,rim);
   shape('M978 432L993 420L1008 432Z',iron);line('M993 429V398',iron,2);
   for(let i=0;i<38;i++){
     const x=r(916,1173),y=r(560,610);
     oval(x,y,r(6,24),r(2,8),i%4?'#27223b':'#403151',r(-.3,.3));
   }
   if(night)box(0,604,W,296,lin(0,604,0,H,'#2325443f','#09154691'));
   else glow(sun,465,361,'#ffb85473');
   return p.c;
 }catch(e){p.c.width=p.c.height=0;throw e}
}

// All longitudes are functions of the episode clock. Reopening a shot,
// scrubbing backwards or redrawing one frame preserves the outside view.
export function railMotion(frame){
 const d=frame*14.75;
 return {mast:wrap(1483-d,1896)-117,signal:wrap(713-d*.68,2349)-216,
   angle:.074*sin(frame*.089)+.037*cos(frame*.14)+.008*sin(frame*.43),
   lift:1.75*sin(frame*.37)+.82*cos(frame*.113),distance:d};
}
function coastalView(p,background,frame){
 const {g,local,glow,line,box,shape,oval}=p;
 g.drawImage(background,0,0,W,H);ripples(p,frame);
 const flash=sm(.8,.997,cos(frame*.072));
 glow(993,439,33+48*flash,'#ffb85b80');oval(993,439,7+2*flash,6,rim);
 if(flash>.08)local(()=>{
   g.globalAlpha=flash*.5;
   line('M747 438H1309',rim,1.8);
   shape('M992 436L1368 398V471L992 443Z','#ffd98741');
 });
 for(let i=0;i<8;i++){
   const x=wrap(1374+i*287-frame*1.65,1764)-82,y=237+59*sin(.043*frame+i*3.13)+43*cos(i*4.18);
   const v=6+10*sin(frame*.19+i*2);
   local(()=>{
     g.translate(x,y);
     const k=i%2?.58:.78;
     g.scale(k,k);
     shape('M-28 '+(-v)+'Q-12 '+(-v-3)+' 1 -1Q13 '+(-v-6)+' 27 '+(-v-4)+'Q12 '+(-v+3)+' 2 4H-3Q-11 '+(-v+7)+' -28 '+(-v)+'Z','#382744');
   });
 }
 box(0,852,W,48,'#29223a');
}

function mast(p,x,base,top){
 const {g,local,shape,box,line,lin,oval}=p;
 local(()=>{
   g.translate(x,base);
   const h=top-base;
   shape('M-9 0L-6 '+h+'H7L11 0Z',lin(-8,0,11,0,iron,'#43506a','#17162f'),iron,2);
   line('M-8 -8L-5 '+h,'#db9574',1.8);
   box(-47,h+15,197,7,iron);
   line('M3 '+(h+82)+'l121 -64M120 '+(h+18)+'l-35 47',iron,4);
   for(const pos of [-36,18,46,129]){
     box(pos,h+4,3,14,iron);
     for(const v of [3,6,9,12])oval(pos+1.5,h+v,6,1.6,'#32344d');
   }
   box(-12,-27,24,23,iron);
 });
}

export function carriage(p,background,frame){
 const {g,box,shape,local,lin,line,oval,glow,poly}=p;
 const a=railMotion(frame);
 local(()=>{
   g.translate(-34-9*sin(frame*.006),-58+a.lift);
   g.scale(1.055,1.075);
   coastalView(p,background,frame);
   for(let i=0;i<4;i++){
     const x=wrap(i*523-a.distance*.32,2092)-320;
     shape('M'+x+' 735q124 -141 392 0l82 164h-512Z','#292949af');
     box(x+114,605,8,105,'#312440');
   }
   line('M-12 314Q804 371 1681 315M-8 324Q800 381 1677 325','#482c477e',2.4);
   mast(p,a.signal,792,269);
   local(()=>{
     g.translate(a.mast,0);
     box(-23,42,37,805,lin(-23,0,14,0,'#1c203c','#67546b','#25253d'));
     box(-15,46,2,801,'#da8567');box(-74,170,213,13,iron);
     line('M90 180L0 296M-43 174L-3 249',iron,11);
   });
 });
 // Reflections of the opposite bench and ceiling lights in the glass.
 box(0,0,W,H,lin(0,0,0,794,'#13163096','#439fa708','#5ab8bd17','#221a37ac'));
 poly([[367,0],[781,0],[367,762],[27,762]],'#fff9dd15');
 poly([[876,0],[934,0],[557,762],[535,762]],'#fff9e516');
 for(const x of [85,1129])box(x,156,380,12,'#ffeabb35');
 box(0,0,W,91,lin(0,0,0,90,'#231830','#614159','#42364e','#19203b'));
 for(const x of [-18,1487,775]){
   const w=x===775?53:139;
   box(x,69,w,703,lin(x,0,x+w,0,'#251f35','#c88b6d','#905969','#403151','#251939'));
   box(x+3,84,6,645,'#ffd991');
   box(x+w-9,83,4,650,'#1f1732');
   box(x+6,434,w-11,49,'#272139');box(x+8,439,w-14,4,'#c28e7a');
   oval(x+26,464,8,8,'#a3786b');line('M'+(x+21)+' 469l10 -9',iron,2);
 }
 box(0,715,1600,185,lin(0,715,0,900,'#a5755b','#544155','#16142a','#2c1833'));
 box(0,724,W,6,gold);box(0,737,W,17,iron);
 for(const x of [-18,1102]){
   shape('M'+x+' 900v-86q0 -49 48 -54h422q51 0 59 59v81Z',lin(0,761,0,899,'#a24d5c','#7a354b','#442140'),iron,5);
   line('M'+(x+17)+' 848q-6 -71 38 -73h426','#cf785e',3);
 }
 box(0,74,W,18,lin(0,74,0,92,'#ffdf95','#947265','#2c2034'));
 for(const [i,x] of [180,647,1090,1451].entries())local(()=>{
   g.translate(x,84);g.rotate(a.angle+.022*sin(i+frame*.1));
   shape('M-12 -4H12L10 69L4 81H-5L-10 67Z',lin(-9,0,12,0,'#8e6255','#d8a26b','#97534b'),iron,3);
   oval(0,37,4,4,iron);
   const grip='M-6 69Q-2 61 6 69L40 121Q47 133 29 136H-29Q-47 133 -40 121Z';
   line(grip,iron,14);line(grip,'#ffc785',8);line('M5 70L37 121M-27 133H25',rim,2);
 });
 glow(519,435,379,'#ffc16067');
}

function carriageBody(p,x,y,front,frame){
 const {g,local,box,shape,lin,line,oval,glow,poly}=p;
 local(()=>{
  g.translate(x,y);
  g.translate(0,1.2*sin(frame*.26+x*.047));
  for(const cx of [68,494]){
    box(cx-49,-36,101,28,iron);
    for(const n of [-28,28]){
      oval(cx+n,-12,14,14,'#291d37',0,'#56415a',2);
      oval(cx+n,-12,6,6,'#55415a');
    }
    box(cx-43,-21,87,9,'#292133');
  }
  box(156,-33,223,19,iron);
  shape('M1 -37V-159Q2 -179 26 -180H505Q551 -178 559 -153L572 -46L559 -28L2 -28Z',
    lin(0,-176,0,-29,'#ddc680','#fff2c7','#fdd699','#a66a53'),iron,4);
  box(2,-79,550,30,'#147277');box(2,-50,549,8,'#873446');
  box(2,-80,549,4,'#ffb944');
  shape('M1 -157L23 -179H514Q548 -179 555 -154Z','#51455e',iron,2.4);
  line('M13 -161H537','#ffd69c',3);
  for(const d of [38,222,435]){
    box(d,-193,77,14,'#373042');box(d+8,-194,63,3,'#f1af72');
    for(let i=0;i<6;i++)box(d+11+9*i,-188,6,5,'#746078');
  }
  for(const d of [132,363])local(()=>{
    g.translate(d,-182);
    line('M0 0L27 -23L-1 -47L51 -47M-14 -47H62M46 -46L18 -22L45 -1',iron,3);
  });
  box(9,-145,515,65,'#30445b');
  for(let i=0;i<11;i++){
    const u=14+i*46;
    const door=i===1||i===5||i===9;
    if(door){
      box(u-2,-152,47,122,'#d7ad81');box(u,-147,43,113,iron);
      box(u+1,-72,40,36,'#2e7272');box(u+20,-144,2,105,iron);
    }
    box(u+2,-140,39,54,lin(u,-136,u+40,-81,'#615479','#af7770','#ffe6a1'));
    poly([[u+2,-140],[u+18,-140],[u+3,-106]],'#f6af8745');
    box(u+3,-138,36,4,rim);
    if(!door&&i%3!==0){
      const h=9+2*cos(i);
      oval(u+22,-108,h,h,'#442e49');
      shape('M'+(u+6)+' -86q1 -16 17 -16t15 16Z','#372740');
    }
    if(door)box(u+20,-145,3,69,iron);
    box(u+40,-144,3,65,iron);
  }
  if(front){
    shape('M519 -151L553 -151L567 -78L528 -81Z','#153556',iron,3);
    line('M541 -143L553 -86','#76aac0',3);box(530,-64,40,14,iron);
    for(const u of [539,562]){
      oval(u,-58,7,6,rim);glow(u,-58,55,'#ffb53ebc');
    }
    poly([[568,-63],[970,16],[955,52],[568,-54]],'#ffe09821');
  }
  line('M-8 -45V-126H-20V-48',iron,5);
 });
}
export function bridge(p,background,shot,frame){
 const {g,local,box,shape,lin,line,oval,glow}=p;
 const t=frame/(shot.frames-1),d=sm(0,1,t);
 const pan=Math.min(740,shot.frames*7.1)*t;
 const x=143+((shot.frames-1)*15.9)*t;
 coastalView(p,background,frame);
 local(()=>{
   const depart=shot.mood==='relief'&&shot.index>0?sm(.02,1,t):0;
   const k=1-.31*depart;
   g.translate(720*(1-k)-pan*k,622-22*depart);g.scale(k,k);
   g.transform(1,-.023,0,1,0,0);
   for(let i=-1;i<11;i++){
     const left=i*350;
     local(()=>{
       g.translate(left,0);
       shape('M-46 408L-26 80V22H345V71Q182 52 166 171Q70 93 26 132L52 424Z',lin(0,38,51,399,'#433556','#302745','#1e213d'),iron,4);
       shape('M7 302L17 91Q122 77 161 173L69 143L45 159L41 311Z','#6f4a5b');
       shape('M0 91Q175 69 175 269Q171 77 350 84V15H0Z','#3c3048');
       line('M35 88Q165 96 173 250M188 186Q212 92 317 90','#e79065',3.5);
       box(-47,51,97,48,iron);box(-49,55,96,7,'#c77152');box(-33,89,13,273,'#91605d');
       for(let j=0;j<4;j++)box(-19,130+j*58,46,3,'#201934');
       mast(p,34,-13,-351);
       line('M25 -348Q203 -324 380 -348M25 -336Q203 -312 380 -336M25 -243H380',iron,2.6);
     });
   }
   box(-396,0,4000,75,lin(0,0,0,71,'#201933','#5e3b4e','#36293d'));
   for(let i=-5;i<47;i++){
     const u=i*78;
     line('M'+u+' 6l77 60M'+u+' 66l77 -60',iron,5);
     oval(u+1,36,5,5,'#b07466');
   }
   box(-396,2,4000,4,'#ed9967');box(-396,61,4000,3,'#e49c76');
   for(let j=4;j>=0;j--){
     const u=x-j*588;
     if(u>-1020+pan&&u<2140+pan)carriageBody(p,u,0,j===0,frame);
   }
   for(let i=-2;i<17;i++){
     const start=i*220;
     box(start,-42,7,51,iron);box(start+4,-40,1.8,43,'#e49765');
     line('M'+start+' -40h220M'+start+' -19h220','#34203b',3);
   }
 });
 glow(sun-18*d,443,297,'#ff985e91');
 local(()=>{
   const x=-130+2150*t;
   g.translate(x,0);g.globalAlpha=.6*bell(t,.36,.226);
   glow(0,438,206,'#ffbc5f93',.22);
   glow(185,496,64,'#ffd4866a');
 });
}
