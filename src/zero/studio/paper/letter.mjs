// The same sheet is carried through a reach, a shared grip and a release.
// Fingers behind the paper and the thumb in front are independently posed.
import {mix,sin,cos,sm,bell,seeds,pi} from './ink.mjs';

const outline='#49253d',deep='#792f49',shine='#fff3c9';
export function handover(frame,count,giver){
  const t=frame/(count-1),dir=giver?-1:1;
  const reach=sm(.035,.46,t),pull=sm(.595,.965,t);
  const x=800+dir*(-421*(1-reach)+393*pull+11*sin(8*t));
  const y=390+127*(1-reach)+67*pull-29*bell(t,.29,.097)+14*bell(t,.56,.05)+6*sin(13*t);
  const angle=dir*(-.176+.196*reach+.112*pull+.026*sin(14*t));
  const hands=[0,1].map(slot=>{
    const outgoing=slot===giver;
    const grip=outgoing?1-sm(.565,.68,t):sm(.365,.474,t);
    // Keep both pads fixed to the same corners through the contact.
    const detached=outgoing?sm(.593,.955,t):1-sm(.16,.444,t);
    const side=slot?1:-1,u=side*277,v=48;
    const px=x+u*cos(angle)-v*sin(angle),py=y+u*sin(angle)+v*cos(angle);
    const ax=mix(px,800+side*969,detached);
    const ay=mix(py,655,detached)+detached*(1-detached)*168;
    return {slot,x:ax,y:ay,angle:angle+side*detached*.32,grip,detached,px,py};
  });
  return {x,y,angle,hands};
}

// Coordinates at a left thumb pad. The right hand reflects around the
// envelope centre without mirroring the address or the postmark.
function handLayer(p,pose,act){
  p.local(()=>{
    p.g.translate(pose.x,pose.y);p.g.rotate(pose.angle);
    if(pose.slot)p.g.scale(-1,1);
    act(p,pose.grip);
  });
}
function sleeve(p){
  const {shape,line,lin,oval,clip}=p.coat;
  const fabric='M-880 189L-308 16Q-259 4 -253 50L-191 255L-695 623L-903 697Z';
  shape(fabric,lin(-455,27,-360,369,'#f8cb67','#f59c28','#b25326','#5d2235'),outline,5);
  clip(fabric,()=>{
    shape('M-645 525Q-390 326 -319 181Q-315 234 -310 280L-222 164L-155 351L-447 568Z','#782c32');
    shape('M-706 126L-361 30L-462 121L-311 50L-452 187L-432 127L-694 301Z','#ffd863');
    line('M-645 165L-328 42','#fff2ab',8);
    line('M-591 167Q-480 124 -399 105M-381 74Q-435 121 -429 213','#9d482b',3);
  });
  shape('M-378 35Q-346 160 -267 323L-152 245L-233 -1Q-291 0 -378 35Z',
    lin(-310,12,-197,285,'#ffc347','#e47724','#822137'),outline,5);
  line('M-355 39Q-307 209 -252 296M-368 43Q-328 197 -268 306','#692335',3);
  shape('M-282 80L-217 52L-187 117L-260 151Q-281 146 -289 127L-302 105Z','#e68030',outline,4);
  oval(-263,109,17,20,'#57243a',-.47,'#ffa459',2);
  oval(-265,106,13,16,'#302038',-.47,'#daa564',3);
  oval(-268,99,7,4,shine,-.41);
  shape('M-236 0Q-197 16 -164 119Q-124 237 -152 245Q-216 198 -258 39Z','#29172f',outline,5);
}
function behind(p,grip){
  sleeve(p);
  const {shape,line,lin,clip,local,g}=p;
  const tone=lin(-27,-65,-43,171,'#ffe0a4','#ffb381','#ed876d','#c35b60','#8c374d');
  // Folded fingers fan out briefly before contact. Their joints are drawn
  // separately so their foreshortening and creases track the grasp.
  for(let i=3;i>=0;i--)local(()=>{
    const bend=(1-grip)*(.2+.103*i);
    g.translate(-57-i*7,6+i*30);g.rotate(-.27+.143*i+.17*grip-bend);
    const length=[167,172,140,106][i]-i*5;
    const angle=(.21+.047*i)*grip;
    g.scale(length/160,1);
    shape('M-36 -27Q4 -33 42 -26L89 -21L88 18L41 21Q8 25 -31 28Z',
      lin(0,-29,0,24,'#ffe5ae','#fda276','#ba4d57'),outline,3);
    g.translate(79,0);g.rotate(angle);
    shape('M-8 -21Q11 -24 25 -19L62 -13Q81 -12 87 2Q91 19 69 21Q52 21 32 17L-8 18',
      lin(14,-21,14,22,'#ffcb94','#ffac76','#cd575b'),outline,3);
    line('M27 -12Q32 0 29 10M32 -8L34 4','#b64e53',1.8);
    line('M-4 -19Q19 -21 29 -15M44 -12L66 -8',shine,3.8);
  });
  const skin='M-237 44Q-161 19 -110 -26Q-78 -50 -37 -27L25 -3L8 116Q-8 145 -69 163L-167 216Q-213 165 -237 44Z';
  shape(skin,tone,outline,3.7);
  clip(skin,()=>{
    shape('M-241 27L-91 5L-28 54L-192 149L-148 107L-232 138Z','#c5504f');
    shape('M-241 56L-178 39L-132 5L-75 -6Q-133 51 -217 91Z','#ffdc91');
    shape('M-272 11Q-230 149 -144 204L-198 269L-283 202Z','#903449');
    line('M-130 144Q-88 111 -70 109M-78 147Q-50 120 -37 115','#a54250',2.4);
  });
  line('M-248 43Q-220 159 -166 217','#52233d',5);
  line('M-247 46Q-235 81 -228 93',shine,3.6);
}

function front(p,grip){
  const {g,local,shape,line,lin,oval,clip}=p;
  local(()=>{
    g.translate(-174,69);g.rotate(.15*(1-grip));g.translate(174,-69);
    const d='M-232 45Q-154 5 -93 -19Q-67 -29 -41 -36L18 -65Q59 -87 81 -70Q101 -56 80 -32Q66 -15 32 3L-2 36Q-33 86 -93 99Q-159 127 -194 186';
    if(grip>.01)local(()=>{
      g.translate(7,10);g.globalAlpha*=grip*.52;
      shape('M-97 -10Q-38 -45 49 -65Q85 -82 91 -43Q78 -21 44 2L-30 65Z','#7f3b4b');
    });
    shape(d,lin(-73,-61,-20,143,'#ffe0a1','#ffbc89','#ed876e','#c8595b'),outline,3.9);
    shape('M-230 48L-202 57L-175 116L-193 183Q-218 115 -230 48Z','#ad4a533e');
    line('M-234 44Q-220 121 -194 185','#672f46',5);
    clip(d,()=>{
      shape('M-141 114Q-34 46 -20 11L23 -9L79 -31L37 40L-39 97Z','#be505b');
      shape('M-186 60L-80 -3L-26 -20L-61 8L-19 0Q-60 45 -123 47Z','#ffd496');
    });
    shape('M30 -59Q63 -77 76 -63Q83 -54 70 -40Q59 -31 43 -28Q23 -32 23 -43Q23 -53 30 -59Z',
      lin(29,-62,61,-28,'#fff2ca','#ffd7ae','#eb8f82'),'#bd5e65',2.1);
    line('M32 -57Q56 -71 70 -64M-161 20Q-96 -17 -41 -33L15 -61',shine,4.2);
    line('M-28 -29Q-17 -23 -12 -7M-19 -31Q-8 -25 -5 -17M-123 76Q-96 78 -77 66','#b75052',2.2);
    oval(56,-55,9,3,'#fffbe6',-.32);
  });
}

function envelope(p,name,t){
 const {g,shape,clip,line,lin,oval,poly,box,local}=p;
 const paper='M-304 -163Q-154 -170 157 -162L305 -158L307 160L-306 164Z';
 shape('M-306 108H309L307 168L-303 170Z','#ad6352',outline,3.2);
 shape(paper,lin(-277,-152,256,183,'#ffe7b0','#fff3d4','#ffdb95','#c28c6b'),outline,4.2);
 clip(paper,()=>{
   const r=seeds(8454);
   for(const y of [-156,136])for(let i=0;i<21;i++){
     const x=-323+i*32;
     poly([[x,y],[x+18,y],[x+27,y+19],[x+10,y+19]],i%2?'#307281':'#ad4345');
   }
   for(let j=0;j<191;j++){
     const x=r(-310,310),y=r(-160,160);
     oval(x,y,r(.8,6),r(.28,1.3),'#92584939',-.3);
   }
   shape('M-312 -85L-271 -148L-303 20L-228 160H-312Z','#94564536');
   line('M-167 57H156M-167 92H77','#964e41a6',2);
   local(()=>{
     g.translate(199,-78);g.rotate(-.066);
     box(-54,-50,108,100,'#fff7d9');box(-48,-44,96,88,'#b54744');
     box(-41,-38,82,73,lin(0,-38,0,35,'#253552','#468694'));
     oval(15,-13,15,15,'#ffc469');
     shape('M-39 18L-21 1L0 22L17 4L43 24V37H-38Z','#132b46');
     line('M-33 -23Q-19 -28 -15 -15Q-11 -24 1 -21',shine,3);
     oval(-61,-6,36,36,null,0,'#512942a6',3);
     oval(-61,-6,29,29,null,0,'#512942b0',1.4);
     for(const y of [-11,0,12])line('M-94 '+y+'q31 -12 67 0t56 -1','#481e3abb',2.1);
   });
   g.textAlign='center';g.fillStyle='#4b3546';g.font='italic 600 78px serif';
   g.fillText(name,-22,35,327);
   local(()=>{
     g.translate(-458+940*t,0);g.rotate(.32);
     box(-85,-366,170,700,lin(-85,0,85,0,'#fff6d500','#fff6da57','#fff6d500'));
   });
 });
 line('M-302 -163Q-154 -170 158 -162L300 -158',shine,3);
}

export function passEnvelope(p,actors,book,shot,f){
 const {g,local,glow}=p;
 const a=handover(f,shot.frames,shot.actor),t=f/(shot.frames-1);
 for(const hand of a.hands)handLayer(actors[hand.slot],hand,behind);
 local(()=>{
   g.translate(a.x,a.y);g.rotate(a.angle);
   if(shot.camera==='fold'){
     const {shape,line,lin,oval}=p;
     shape('M-306 -123L311 -131L309 146L-305 151Z','#b56953',outline,3.2);
     shape('M-310 -128L307 -129L306 142L-306 147Z',lin(-260,-173,143,156,'#ffe8ae','#fff0cd','#f0c489'),outline,3.2);
     line('M-307 -128L304 -129M-304 146L303 140',shine,3.2);
     for(const y of [-81,-25,26,81])line('M-235 '+y+'H230','#ae6b552e',1.8);
     line('M-212 112Q-128 100 -72 110T80 111L177 107','#70374480',2);
     oval(236,-71,31,31,null,0,'#9b3c426b',3);
     line('M209 -69Q221 -76 233 -59Q242 -75 261 -77','#983b4480',4);
   }else envelope(p,book.cast[1-shot.actor].name,t);
 });
 for(const hand of a.hands)handLayer(actors[hand.slot],hand,front);
 glow(a.x-156,a.y-121,310,'#ffdb9136');
}

function noteLines(g,text){
  let size=49,rows=[];
  for(;size>=25;size-=2){
    g.font='italic 600 '+size+'px serif';
    rows=[''];
    for(const word of text.split(/\s+/u)){
      let n=rows.length-1;
      const next=rows[n]?rows[n]+' '+word:word;
      if(rows[n]&&g.measureText(next).width>604)rows.push(word);
      else rows[n]=next;
    }
    if(rows.length<=5||size===25)break;
  }
  return {size,rows};
}
export function readLetter(p,actor,shot,f){
 const {g,local,line,shape,lin,box,oval,glow}=p;
 const t=f/(shot.frames-1),open=sm(.045,.375,t);
 const angle=pi*(1-open);
 const h=241,k=cos(angle),fold=sin(angle);
 const rise=sm(.19,.62,t);
 const dx=800+42*sin(4*t),dy=448+111*(1-rise)+7*sin(f*.134);
 let title;
 local(()=>{title=noteLines(g,shot.line.text)});
 local(()=>{
   g.translate(dx,dy);g.rotate(.084-.136*rise+.008*sin(.115*f));
   const scale=1+.09*sm(.38,.93,t);g.scale(scale,scale);
   const hands=[0,1].map(slot=>({slot,x:slot?377:-377,y:151,angle:slot?.09:-.075,grip:1}));
   for(const hand of hands)handLayer(actor,hand,behind);
   shape('M-410 -2H410L405 236L-403 232Z',lin(0,-6,0,238,'#daa879','#fff0be','#ffe7b6','#f3be8c'),outline,4);
   line('M-401 1H405','#b1775e',3.3);
   // The upper flap rotates about the long crease. Hide its inscription
   // while the unsigned back of the sheet faces the lens.
   local(()=>{
     g.transform(1,0,.114*fold,k,0,0);
     shape('M-410 0L-405 -241L414 -238L410 0Z',
       lin(0,-h,0,0,'#fff0c7','#ffefc2','#f4c38f'),outline,3);
     line('M-401 -239L409 -236',shine,4.5);
     if(k<0){
       box(-407,-239,813,h,lin(0,-h,0,0,'#e1aa75','#ffdca5','#d0926b'));
       return;
     }
     for(const y of [-162,-106,-50])line('M-341 '+y+'H340','#8a514432',1.7);
     oval(305,-167,34,34,null,0,'#9b3c426b',3);
     line('M277 -166Q292 -170 304 -152Q310 -171 335 -172','#983b4480',4);
   });
   for(const y of [62,118,174])line('M-341 '+y+'H340','#8a514432',1.7);
   local(()=>{
     if(k<=0)return;
     g.globalAlpha=sm(.15,.83,k);
     g.font='italic 600 '+title.size+'px serif';g.fillStyle='#473042';g.textAlign='center';g.textBaseline='middle';
     for(const [i,s] of title.rows.entries()){
       const v=(i-(title.rows.length-1)/2)*(title.size+10);
       local(()=>{
         if(v<0)g.transform(1,0,.114*fold,k,0,0);
         g.fillText(s,0,v,587);
       });
     }
   });
   for(const hand of hands)handLayer(actor,hand,front);
 });
 glow(dx+293,dy-166,317,'#ffcb7649');
}
