// Stitched canvas satchel and folded bird. Handle contact is part of the rig.
import {sin,sm,cl,bell} from './ink.mjs';
import {shift,track} from './motion.mjs';
import {hook,handPose} from './origami.mjs';
const ink='#170f28',deep='#181831',amber='#ffbd48',pale='#fff5bd';
function bag(p,a){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {phase,f,handle:h,bag:b,pull,tilt,aim}=a;
 let r=-pull+.117*sin(phase*.33)+.15*bell(f,48,3);
 const left=shift(b,-77,-31,r),right=shift(b,80,-43,r);
 const ta=shift(h,-24,0,-.08),tb=shift(h,53,0,-.08);
 // Tension changes before the bag has caught up with the motion.
 const bow=track(f,[-68,-4],[-44,2],[-29,17],[-17,-18],[3,12],[13,17],[24,-2],[31,2],[41,17],[48,-14],[56,-16],[75,2]);
 const mid=(k,m,bias)=>[(k[0]+m[0])*.5+bias,(k[1]+m[1])*.5+bow];
 for(const [x,y,dir] of [[ta,left,-1],[tb,right,1]]){
   const path='M'+x+'Q'+mid(x,y,dir*16+bow)+' '+y;
   line(path,ink,12.5);
   line(path,dir===-1?'#735066':'#332743',9);
   line(path,dir===-1?'#e68d60':'#846079',3.3);
   line(path,dir===-1?'#ffcd79':'#cf7661',.84);
 }
 const grip='M'+ta+'Q'+shift(h,12,-7,.01)+' '+tb;
 line(grip,ink,15);line(grip,'#56435b',12);line(grip,'#e8723a',5);line(grip,'#ffbe57',2.4);
 local(()=>{
  g.translate(...b);g.rotate(r);
  shape('M-65 -49L80 -49Q97 -46 96 -29L95 45 L80 53 L-58 53 L-77 48Z','#12182e',ink,2.38);
  shape('M60 -50 Q82 -55 95 -42L92 -18 L89 29L96 44 L75 52L57 23Z',lin(70,-40,95,34,'#633649','#352035','#241931'),ink,2);
  line('M80 -16L83 13L88 26L86 41','#9f5552',1.68);
  shape('M65 6L94 -4L94 -34L80 -32Z','#4a3047');
  const boxPath='M-81 -50L62 -47Q76 -48 76 -27L74 43 Q74 53 63 55L-75 56 Q-88 55 -88 39 L-91 -36Q-90 -51 -81 -50Z';
  shape(boxPath,lin(-90,35,74,20,'#704260','#353458','#161c36','#11152f'),ink,2.7);
  clip(boxPath,()=>{
    shape('M-95 12L74 -6L70 17L-40 24L-48 21L-78 24L-89 16Z','#170f27');
    line('M-75 40L-58 29L-16 31 M4 28Q33 40 56 26 M35 48L65 38','#434568',1.8);
    shape('M-93 57L-84 30 Q-72 41 -65 41L-62 60Z','#ad4d3e',ink,1.8);
    shape('M-56 34L-45 33L-20 38L-9 36L-2 42L-31 45Z','#493854');
    shape('M78 26 L58 42 L54 56 H85Z','#783241',ink,1.55)
  });
  const flap='M-91 -44Q-83 -56 -64 -54L61 -55 Q81 -57 80 -42 L73 -26L68 6 L-68 17 L-91 8 L-94 -24Z';
  shape(flap,lin(-92,-48,42,19,'#9b615f','#4e4767','#263150','#1b1a39'),ink,2.63);
  line('M-92 -42Q-83 -53 -64 -52L59 -53',amber,4.6);
  line('M-91 -43Q-83 -54 -64 -53L44 -55',pale,1.4);
  line('M-89 -38L-88 5L-67 13L65 3L69 -22','#bc7356',1.72);
  for(let i=0;i<30;i++)line('M'+(-65+i*4.2)+' '+(9-i*.33)+'l1.42 -.1','#ffc27e',.81);
  for(let x of [-66,48]){
    shape('M'+x+' -53l18 1l-2 48l-2 27l-6 7l-7 -8l2 -38Z','#833340',ink,1.7);
    line('M'+(x+2)+' -53l3 40l-3 32','#df7550',1.61);
    shape('M'+x+' -7l17 -1l-2 18l-16 1Z','#ff9c4a',ink,1.75);
    box(x+3,-4,10,10,'#572037');line('M'+x+' -5l14 -1',pale,2);
    line('M'+(x+7)+' -5l-.1 10','#f8c46e',2);
    oval(x+7,16,2.55,2.55,amber,0,ink,.91)
  }
  // An original river post insignia, matched to the double stripe on her sleeve.
  shape('M-30 -37L16 -38 L16 -12L-30 -11Z','#ffd574',ink,1.91);
  shape('M-28 -35L-7 -20L14 -36L13 -13L-28 -12Z','#f29343');
  line('M-28 -36L-7 -20L14 -37 M-28 -14L-15 -25 M14 -15L1 -26','#662539',1.9);
  line('M-23 -35L-7 -24L10 -36','#fff6ae',2.18);
  line('M-94 -22L-91 8L-87 14L-87 43L-80 51','#ffce75',2.72);
  glow(-73,-24,68,'#ff603c32');
 })
}
function bird(p,a){
 const {g,local,box,line,oval,glow,poly,lin,shape}=p;
 const {crane,handle,f,phase,z}=a;
 const u=sm(-37,-28,f),free=sm(34,49,f);
 // Same red paper, white reverse and folded neck. Small angular flaps
 // hinge at the crease. A filament makes the departure readable wide.
 const yaw=.32*sin(phase*.27)-.26*bell(f,-26,5)+.26*bell(f,28,5);
 const size=.109+.048*u+.018*bell(f,41,7)+.043*free;
 const flap=sin(phase*.65+.31);
 const anchor=shift(crane,-6,9,yaw);
 if(f<50){
  local(()=>{
    g.globalAlpha=(.28+.67*u)*(1-sm(37,50,f));
    const d='M'+anchor+'Q'+shift(handle,7,-13)+' '+[handle[0]+2,handle[1]-2];
    line(d,'#f6403977',6);line(d,'#ff9935',3);line(d,pale,1.29);
    glow(handle[0]+2,handle[1]-4,38,'#ff7c2495')
  })
 }
 local(()=>{
   g.translate(...crane);g.rotate(yaw);
   glow(0,-6,119,'#ff562953',.76);
   let h=handPose(78);
   h.wing=5+flap*43;h.tension=.2;h.f=phase;h.breath=sin(phase*.241);h.urge=1;
   g.scale(size,size);g.translate(-751,-414);
   hook(p,h);
   glow(583,324,168,'#ffab3d58');
   line('M578 381L749 346L812 341','#fffdd1',5.81)
 })
 const flash=bell(f,-33,1.17)+bell(f,31,1.2)+bell(f,36,1.32);
 if(flash>.004)local(()=>{
    g.globalAlpha=cl(flash);
    glow(...handle,100,'#ff7737b9');glow(...handle,35,'#ffc752bf');
    glow(...handle,86,'#fff093',.051);glow(...handle,22,'#fff793',.086);
    poly([shift(handle,-4,0),shift(handle,4,-34),shift(handle,2,.8),shift(handle,-5,26)],'#fffcd0')
 })
}
export {bag,bird};
