// Ink and cel paint. Foot and shin have separate coordinate systems so the
// sole can stay planted while the ankle flexes above a moving support.
import {seeds,pi} from './ink.mjs';
import {width,angle} from './motion.mjs';
const ink='#170f28',deep='#181831',amber='#ffbd48',pale='#fff5bd';
function strip(p,a,b,action){
  p.local(()=>{p.g.translate(...a);p.g.rotate(angle(a,b)-pi/2);action(width(a,b))})
}
function boot(p,leg){
  const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
  const {c,r,side}=leg;
  const rim=side?'#d88060':'#ffe99a';
  local(()=>{
    g.translate(...c);g.rotate(r);
    let s='M-81 17Q-81 9 -75 6 C-65 3 -55 5 -46 -3 Q-33 -12 -24 -34 L-15 -28 L18 -27 Q20 -15 24 -7 C28 -1 23 5 27 13 L28 26 L13 32 L-61 31 Q-80 29 -81 17Z';
    shape(s,lin(-54,-27,-49,36,side?'#733949':'#bd6553','#83383e','#572239','#2f192e'),ink,1.85);
    clip(s,()=>{
      shape('M-16 -32 Q-26 -13 -14 5 L-22 26 Q-54 19 -67 20 Q-65 5 -83 14 L-75 0 L-42 -15 L-35 -37Z',lin(-64,1,-29,25,'#ffc177','#dc6552','#812d41'));
      shape('M-25 -5 L-14 -6 L-36 11 L-45 19 L-34 -4 L-21 -23Z','#611f39');
      shape('M-49 -6 Q-55 0 -45 15 L-54 6 L-62 7 L-74 14 Q-61 4 -48 1Z','#ec8a55');
      shape('M-5 -26 L18 -30 L19 -17 L9 -12 L-3 11 L-10 14 L-7 -12Z','#6a3545');
      shape('M-6 7 Q4 -9 14 -11 L19 -13 L15 -5 Q9 -7 0 1Z','#d45746');
      shape('M28 -8 L17 -4 Q15 3 2 9 L-13 9 L-17 16 L-7 26 L34 24Z','#2e1d34',ink,.8);
      shape('M29 -4 L17 -2 Q14 3 7 6 L0 12 L13 7 L25 7 L23 5Z','#6e3850');
      line('M-66 16 Q-44 13 -25 13 Q-15 12 4 5','#783347',.9);
      line('M-51 -6 Q-47 4 -43 13 M12 -21 Q12 -6 21 5','#3d192f',1);
      line('M-49 -6 Q-45 4 -42 12 M11 -18 Q12 -12 14 -5','#f09255',.55);
      line('M-23 -29 C-26 -12 -28 -9 -41 5 L-33 10 Q-7 -7 -10 -27','#3f1a2c',1);
      for(let j=0;j<4;j++){
        const x=-35+6*j,y=3-j*6;
        oval(x,y,2.4,2.2,'#27172a',0,'#e28c57',.72);
        oval(x-.55,y-1.6,1.3,.5,'#ffec9e');
        line('M'+(x+.5)+' '+y+'q-5 -4 -13 -4.55','#4c2031',3);
        line('M'+x+' '+(y-.33)+'q-5 -4 -12 -4.35','#e0a476',1.72);
        line('M'+(x-1)+' '+(y-1)+'q-6 -4 -10 -4','#fff4ba',.68)
      }
      shape('M-84 6 Q-58 4 -54 8 L-51 16 L-27 21 L-8 22 L-11 34 L-86 27Z',lin(-78,5,-80,23,'#794356','#32192b','#241529'));
      line('M-80 10 Q-71 6 -60 8 L-55 9','#d5805c',1.8);
      line('M-79 13 Q-75 8 -67 9',rim,.88);
      shape('M-75 13 L-68 11 L-61 11 L-66 12Z','#ffc57e');
      shape('M-39 13 L-18 8 L-5 -5 L0 0 L-17 14 L-30 15Z','#fe943b');
      line('M-35 13L-19 9L-8 -2',rim,.91);
      line('M-19 16 Q-2 14 8 9 L16 4','#a05d55',.6);
      for(let i=0;i<17;i++)line('M'+(-17+i*2)+' '+(15-.14*i-.022*i*i)+'l.95 -.3','#ffbd7d',.56);
    });
    let outsole='M-81 15 Q-71 20 -47 20 L-17 19 L-10 16 L26 15 L29 17 L27 30 L25 33 H-4 L-7 31 L-17 31 L-19 33 L-58 33 Q-82 32 -82 23Z';
    shape(outsole,lin(-27,13,-29,33,'#f9b46b','#ca704a','#672c3d','#28182c'),ink,1.47);
    clip(outsole,()=>{
      shape('M-88 18 Q-56 26 -18 21 L-12 18 L28 18 L35 25 H-38 Q-76 26 -80 21Z','#f1b176');
      line('M-83 16 Q-62 25 -17 20 L-10 17 L15 17',rim,.84);
      shape('M-85 20 Q-61 31 -21 25 L-9 22 L30 22 L31 26 L-15 29 Q-69 33 -83 23Z','#4a2234');
      shape('M-87 23 Q-67 29 -51 28 L-38 27 L-20 27 L-9 24 L28 24 L28 35 H-88Z',deep);
      for(let i=0;i<13;i++){
        const x=-78+i*8;
        shape('M'+x+' 34l2 -6l2 -1l-1 7Z','#694057');line('M'+x+' 33l2 -5','#100e22',1.2);
        line('M'+(x+2)+' 28l1.2 -.5','#e88259',.5)
      }
    });
    // Folded ankle guard with the postal yellow tabs.
    shape('M-19 -15Q-23 -18 -21 -25L-20 -33 L14 -34 L21 -28 L22 -21 L19 -14 L4 -11 L-11 -12Z',lin(-22,-29,20,-16,'#fda645','#e3703f','#833447','#29203a'),ink,1.48);
    line('M-20 -25L-7 -21L13 -20L19 -23','#511f38',1.04);
    line('M-20 -19Q-10 -15 3 -15',rim,.78);
    shape('M-17 -32L-9 -31L-6 -13L-12 -14Z',amber,'#923c39',.5);
    line('M-80 9 Q-78 3 -62 4 L-52 2 L-46 -2 Q-34 -11 -28 -25',rim,1.35);
    line('M-62 4L-54 3 M-46 -2 L-39 -8',pale,.63);
    // Wet specular marks on the leather, fixed to this foot.
    const rng=seeds(side?45:33);
    for(let i=0;i<18;i++){
      const x=rng(-68,22),y=x< -24?rng(7,18):rng(-10,14),h=rng(.31,1.7);
      oval(x,y,h,h*.73,'#431a2f83');
      oval(x-h*.23,y-h*.33,h*.54,h*.42,i%4?'#ffcd98':'#f6dfed');
    }
    if(side)shape(s,'#27193b51')
  })
}
function shoeLeg(p,l){
  const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
  const {a,b,c,side}=l;
  const cold=side?'#25203c':'#30314e',shade=side?'#17152a':'#171a35';
  let rim=side?'#dc8068':'#ffce87';
  strip(p,a,b,k=>{
    const d='M-44 -9 C-50 37 -41 85 -38 112 L-32 121 L-37 124 L-27 158 L-28 175 Q-18 199 11 189 L28 173 L24 150 L35 115 L31 116 Q46 75 47 28 L38 -3Z';
    shape(d,lin(-40,62,47,84,'#744662','#493550',cold,shade),ink,2.44);
    clip(d,()=>{
      shape('M39 -6 L24 38 L-25 60 L17 55 L8 76 L32 70 L16 130 L2 144 L31 139 L37 175 H66 V-12Z',shade);
      shape('M-49 61 L-33 96 L-34 124 L-18 148 L-23 142 L-29 182 L-55 161Z',cold);
      shape('M-19 149 L15 131 L37 121 L7 142 L-1 154 L-21 165Z','#503e5b');
      line('M-14 3Q-7 51 -17 101L-12 124L-10 147','#271c37',2.4);
      line('M-15 6Q-9 54 -19 101L-15 118','#a2616d',.84);
      shape('M-40 41L-23 39L-25 73L-34 80Z','#262239');
      shape('M-37 49L-30 46L-32 74L-35 72Z','#da8050');
      line('M-43 50Q-40 94 -34 104',rim,3);
      shape('M-24 112L-12 118L-33 119L-28 129L-43 133L-52 112Z','#a2595e');
      line('M-26 168 L-15 158 M-23 170L-17 165','#ee9562',1.35)
    });
  });
  // Leave the cap of the knee unoutlined at the overlapping seam.
  strip(p,b,c,k=>{
    const d='M-25 -7 L-30 14 L-23 24 Q-24 67 -15 113 L-19 122 L-14 130 L-20 139 L-13 153 L16 153 L24 143 L20 134 L25 128 L20 119 Q36 84 32 52 L27 24 L21 12 L28 6 L25 -12Z';
    shape(d,lin(-29,45,34,40,'#70415c','#433653',cold,shade),ink,2.31);
    clip(d,()=>{
      shape('M21 7 L-8 23 L29 16 L14 43 L-3 58 L15 50 L6 92 L-11 120 L19 116 L-13 132 L32 140 L47 2Z',shade);
      shape('M-32 15L-15 24L-16 46L-6 108L-16 86Z','#b4616b');
      shape('M-27 19L-5 25L-23 29 L-20 73 L-28 52Z','#e18566');
      line('M-24 8L-26 17L-20 23 M-22 40L-16 97',rim,2.28);
      line('M-20 139L2 134L18 136 M-18 121L2 119L9 115 M12 128L22 123','#130f23',1.6);
      line('M-12 30Q-3 78 -8 104L-10 113','#272338',1.37);
      line('M-11 27Q-7 57 -8 75','#915666',.83)
    });
    shape('M-26 -4 C-20 -25 2 -25 21 -10 L26 -4 L16 5 L5 3 L-23 13Z',cold);
    line('M-26 3L-24 -9L-14 -17',rim,2.05);
    shape('M-17 -8L-4 -14L13 -12L-7 -8L-17 2Z','#75506a');
    shape('M-14 110L20 104L20 112L-13 118Z',lin(-14,117,20,105,'#ffbd68','#f58343','#723752'),ink,1.4);
    line('M-10 113L5 110',pale,.8)
  });
  boot(p,l)
}
export {strip,boot,shoeLeg};
