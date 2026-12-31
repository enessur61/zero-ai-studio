// Nao's rain gear, hands and model-sheet face, inked anew at each exposure.
import {sin,cos,sm,cl,bell} from './ink.mjs';
import {angle,track} from './motion.mjs';
import {strip} from './stride.mjs';
import {skin} from './face.mjs';
import {hind,crown} from './hair.mjs';
const ink='#30152b',shade='#792837',trim='#e9652d',sun='#ffe78b',rim='#fff7c0';
function body(p,a){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {step,tilt,f,twist,root}=a;
 let w=1.2*sin(step-.5)+3.5*sin(f*.38)+4*bell(f,48,3);
 local(()=>{
  g.translate(...root);g.rotate(-tilt);
  const x=89+w+12*sin(f*.15),t=42-tilt*24+sin(f*.3)*4;
  // Back vent, lined on the inside. Hem trails the hips.
  shape('M-42 -82Q-9 -117 49 -89 Q60 -40 '+(x+10)+' '+(t-36)+'L'+x+' '+t+'Q27 '+(t+28)+' -32 29L-48 21Z','#662338',ink,2.4);
  const d='M-14 -204 Q25 -225 39 -196 C64 -170 41 -132 48 -104 L53 -97 L45 -89 Q60 -43 '+x+' '+(t-21)+'L'+(x-1)+' '+t+' C41 '+(t-11)+' 2 50 -62 35 L-73 26 L-61 7 L-73 9 L-62 -11 L-45 -65 L-51 -73 L-46 -86 L-64 -123 Q-69 -136 -58 -152 L-49 -175Z';
  shape(d,lin(-65,-50,60,-55,'#fff291','#ffbb33','#f38320','#c43c36','#491b3c'),ink,2.6);
  clip(d,()=>{
    shape('M-35 -181 L65 -200 L45 -98 L14 -110 L-25 -156 L-63 -145Z','#a13235');
    shape('M1 -172Q-3 -148 -1 -131L-19 -100 L-13 -87 L-24 -57 L-19 -45 L-28 -29 L-20 -33 L-31 -8 L-7 -22 Q-28 15 -18 50 L74 38 L87 -107 L90 -176Z',lin(-29,-61,63,-74,'#df542a','#a62f31','#571932'));
    shape('M-42 -98 L-26 -115 L-37 -85 L-23 -87 L-36 -72 L-7 -79 L-37 -67 L-25 -61 L-49 -66Z','#ce4828');
    shape('M-13 9 L35 -103 L31 -47 L42 -70 L37 -22 L57 -7 L55 38 L40 27 L19 7 L2 12 L25 -12 L-5 1Z','#f36d28');
    shape('M-19 -122L-48 -60L-35 -78L-38 -56L-26 -60L-9 -122Z','#ffb827');
    shape('M44 -63L75 -56 L89 19 L70 25 L87 32 L52 27 L36 -33 L44 -21Z','#ff9933');
    shape('M-48 -141 L-36 -152 L-47 -115 L-44 -99Z',sun);
    shape('M-69 -6L-34 -54L-42 -23L-31 -26L-47 -3L-58 24L-31 13L-64 39Z','#ff9524');
    line('M-57 -169L-44 -152L-54 -118L-33 -68Q-47 -28 -55 37','#862838',6.5);
    line('M-58 -168L-46 -152L-56 -118L-35 -68Q-49 -28 -57 37','#ffbe44',1.8);
    shape('M-20 -45 L20 -35 L23 -25 L-22 -35Z','#c74c34',ink,1.31);
    line('M-19 -43L21 -33',sun,1.37);
    line('M-22 -31Q-8 -15 15 -17L24 -26','#5b1934',1.11);
    line('M-70 20Q-10 48 '+x+' '+(t-16),'#9d2835',1.7);
    line('M-66 26Q-12 55 '+x+' '+(t-9),'#ffbc3d',1.18);
    for(let i=0;i<5;i++){
      const y=-135+i*31,dx=-49+10*sin(i*.88);
      oval(dx+1,y,2.6,2.9,'#592033');oval(dx,y-1,2.1,2.15,'#fe9a33');oval(dx-.4,y-2.1,1.2,.83,rim)
    }
  });
  line('M-42 -177Q-64 -151 -63 -134 L-50 -86 M-47 -60L-62 -8 M-67 23L-43 30','#fff7a4',3.3);
  // Lining and folded collar. The hood is a separate trailing mass.
  shape('M-19 -220Q-23 -249 26 -238L61 -221 Q76 -196 83 -176 L69 -188 L74 -161 Q51 -182 27 -180L-23 -188Z',lin(-2,-241,60,-170,'#ffb32c','#e95c2b','#8b243c','#511736'),ink,2.3);
  shape('M17 -237 L46 -227 Q74 -212 75 -197 L53 -206 L68 -190 L43 -205 L41 -188L-8 -212Z','#ffad25');
  line('M4 -235L26 -237Q61 -222 66 -206',rim,1.7);
  shape('M-34 -256 L8 -256 L17 -203 L-17 -186 L-30 -206Z',lin(-36,-240,8,-212,'#ffb275','#b75354','#7c2538'),ink,2.2);
  shape('M-48 -235L-10 -213 Q21 -234 44 -214 L26 -193 L-6 -171 L-32 -179 L-45 -196Z',lin(-43,-231,6,-169,'#fff17d','#ffac19','#ce4229'),ink,2.3);
  shape('M-8 -210L22 -221L13 -208 L29 -213 L-17 -180Z','#892137');
  line('M-46 -231L-32 -219 L-31 -211 L-2 -199',rim,2.8);
  line('M-46 -228L-42 -202L-32 -182','#ffe883',2.52);
  // Navy webbing of the fixed postal harness, with a bright edge.
  const path='M'+(21+twist)+' -212 Q-9 -173 -27 -121L-18 -93 Q7 -74 46 -63';
  line(path,ink,18.3);line(path,'#292947',14);line(path,'#545072',6.3);
  line('M-25 -108L-22 -100 L-3 -81','#fb8251',1.2);
  shape('M-31 -139 L-14 -133L-19 -118L-36 -125Z','#ed7330',ink,1.65);
  shape('M-30 -135L-19 -131L-22 -123L-32 -127Z','#2c223c');
  line('M-30 -138L-18 -133','#ffed98',1.43)
 })
}
function sleeve(p,l,a){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {side}=l,bk=side?'#80223a':'#a43232',mid=side?'#cd481f':'#fc8c17';
 const lit=side?'#f68c32':'#ffe05a',s=side?'#eea25f':rim;
 strip(p,l.a,l.b,k=>{
   const arm='M-32 6 Q-41 -27 -8 -33 C20 -38 34 -20 36 8 L36 23 L29 37 L32 60 L25 82 L28 101 L22 126 Q14 143 -12 141 L-29 122 L-25 115 L-33 100 L-30 94 L-36 71 L-33 62 L-35 45Z';
   shape(arm,lin(-37,60,37,48,lit,mid,mid,bk),ink,2.4);
   clip(arm,()=>{
     shape('M-22 -19 Q22 -36 38 11 L30 39 L21 36 L16 15 L14 27 L5 7 L1 19 L-5 -2 L-24 -9Z',lit);
     shape('M36 -6 L25 27 L29 44 L11 29 L19 60 L-8 93 L-23 89 L-8 110 L-27 122 L12 135 L38 94Z',bk);
     shape('M31 60L-17 99L1 95L-9 111L17 102L25 88Z','#751c38');
     shape('M-29 45L-4 64L-18 77L1 68L10 51L-10 67L-23 55Z',lit);
     shape('M2 91L21 79L10 98Z','#ee6226');
     line('M-25 7Q-12 -7 8 -4L22 4 M-16 76L7 71','#8e353b',1.18);
     line('M-31 -6 Q-22 -26 2 -30L19 -24 M-32 41L-30 56 L-34 75',s,3);
     // Two diagonal bars on her sleeve identify the river post.
     shape('M-25 19L-5 13L7 26L0 48L-18 49L-28 34Z','#27304a',ink,1.2);
     line('M-21 26L-10 23L-3 28M-18 33L-10 31L-8 35','#ffb448',3.3);
     line('M-21 23L-10 20','#ffed9d',1.2);
   });
 });
 strip(p,l.b,l.c,k=>{
   let d='M-25 -7 Q-23 -22 -12 -22 L16 -21 Q30 -12 28 -4 L34 11 L28 26 L33 36 L26 42 L26 68 L18 84 L19 97 L-18 100 L-23 83 L-30 68 L-28 53 L-34 40 L-31 29 L-36 18Z';
   shape(d,lin(-35,18,33,12,lit,mid,mid,bk),ink,2.2);
   clip(d,()=>{
     shape('M-32 10 L-22 20 L8 11 L-9 22 L13 16 L-7 32 L9 25 L23 4 L17 -10 L44 -8 L39 96 L12 89 L8 67 L20 58 L-7 61 L15 39 L-15 47Z',bk);
     shape('M-26 4 L4 -7L23 1L12 -7 L-22 -29Z',mid);
     shape('M-30 27 L-19 38L7 29L-21 50L-3 47 L-14 56L-25 53L-17 84L-39 56Z',lit);
     line('M-32 10L-30 19 M-29 28L-31 39 L-22 53 L-26 58 L-20 78',s,2.5);
     line('M-20 59L-13 76L-14 88 M24 44L9 52L10 57','#843139',1.2);
     line('M-12 -4Q-4 -1 9 -7','#f7a425',2.6)
   });
   shape('M-21 81L15 79L20 86L17 103 L-18 106 L-24 98Z','#24223e',ink,1.84);
   shape('M-23 88L12 87L18 90L12 96 L-24 98Z','#6e4a55');
   line('M-22 88L0 87',s,1.5);
   oval(9,92,3.8,3.6,'#ed862f',0,ink,1.1);oval(8,91,2,1.1,sun);
   shape('M-17 104 L15 102 L12 118 L-12 122Z',lin(-15,104,11,119,'#ffe092','#f88b66','#8e3645'),ink,1.63);
 })
}
function hand(p,l){
 const {g,local,shape,poly,line,oval,lin,clip}=p;
 const {side,open:o}=l;
 const base=side?'#de795e':'#ffb67a',dark=side?'#8a3545':'#b64646';
 local(()=>{
  g.translate(...l.c);g.rotate(l.angle);g.scale(1,-1);
  shape('M-7 -12Q-2 -12 8 -16L25 -21 Q33 -23 40 -16 L42 1 Q34 17 20 17L-8 12Z',lin(-2,-15,14,16,'#ffe3a3',base,'#c95350'),ink,1.65);
  shape('M2 11Q12 4 22 3 L33 -14 L43 1L31 16Z',dark);
  for(let i=3;i>=0;i--){
    const j=i*8-14,x=29+(i===1?4:i===3?-6:1);
    const length=[25,29,25,18][i]*o;
    let bend=[-7,-3,2,10][i]*o;
    const c=length+18-i*.6;
    local(()=>{
      g.translate(x,j);
      g.rotate((i-1)*.056*o);
      let h=8.1-1.6*o;
      const d='M-4 -4 Q3 -6 '+(c*.6)+' '+(bend*.34-4)+' L'+(c-4)+' '+(bend-3.6)+' Q'+(c+5)+' '+(bend-1)+' '+(c-1)+' '+(bend+3)+' L'+(c*.48)+' '+(bend*.27+h*.5)+' L-3 5';
      shape(d,lin(0,-4,0,6,'#ffecac',base,dark),ink,1.25);
      line('M'+(c*.57)+' '+(bend*.5-2)+'l-1 3','#af4a42',.91);
      if(!i)line('M-4 -4L'+(c*.52)+' '+(bend*.4-4),rim,1.39)
    });
  }
  shape('M5 -12 C7 -23 18 '+(-28-7*o)+' 30 '+(-24-5*o)+' Q39 '+(-20-4*o)+' '+(34+4*o)+' '+(-12-o*10)+' Q32 -8 26 -14 L21 -15 L13 -5',base,ink,1.54);
  line('M7 -15Q10 -23 23 '+(-24-7*o),rim,1.58);
  line('M10 8L24 0 M22 11L29 6',dark,1.16)
 })
}
function head(p,a,back){
 const {g,local,glow,oval}=p;
 const {f,aim}=a;
 const wind=x=>37+13*sin(.51*x+.5)+8*cos(.77*x)+49*bell(x,-27,4)+55*bell(x,7,10)+34*bell(x,49,6)-53*sm(58,74,x);
 const gaze=track(f,[-68,.71],[-44,.73],[-38,.57],[-30,1],[-19,.95],[-6,.37],[0,1],[32,.72],[40,.23],[47,.33],[59,.4],[66,.87],[75,1]);
 const blink=cl(1-1.55*bell(f,-41,1.3)-1.44*bell(f,47,2.9)-1.33*bell(f,65,1.43));
 let h={f,wind,blink,gaze,lean:1,breath:0,rise:.87,focus:.95-.65*bell(f,-30,4)-.54*sm(53,75,f),
   surprise:.92*bell(f,-31,5)+.28*bell(f,12,8),mouth:cl(.13+.22*bell(f,-36,3)+.85*bell(f,-29,5)+.67*bell(f,29,6)+.27*bell(f,53,4))};
 local(()=>{
   g.translate(...a.head);g.rotate(aim);g.scale(.163,.174);g.translate(-1070,-352);
   if(back){hind(p.hair,h);return}
   skin(p,h);crown(p.hair,h);
   glow(817,276,220,'#ff704232');
   for(let [x,z,r] of [[1212,154,6],[1354,321,7],[874,138,4],[939,89,5],[1091,302,4],[801,354,5]]){
     oval(x,z,r,r*1.35,'#c9756373');oval(x-3,z-3,r*.53,r*.85,rim)
   }
 })
}
export {body,sleeve,head,hand};
