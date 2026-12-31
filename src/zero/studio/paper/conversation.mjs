// An original shot/reverse-shot scene. The camera stays on the quay side
// of the actors' line. Each face has an independent gaze, jaw and clock.
import {W,H,canvas,surface,cl,mix,sm,bell,sin,cos} from './ink.mjs';
import {landscape,ripples,windows} from './town.mjs';
import {drawLayers,ground} from './cut.mjs';
import {direct} from './acting.mjs';
import {lookout} from './lookout.mjs';
import {finish,wardrobe,makeStage} from './scene.mjs';
import {passEnvelope,readLetter} from './letter.mjs';
import {coast,carriage,bridge} from './rail.mjs';
import {tearMotion} from './waterline.mjs';
import {harbour,letters,unfolded,fallingRain,lightPulse} from './harbour.mjs';

const rest={width:1,opening:0};
// With text alone the lips are rehearsal poses. With a recording, every
// shape comes only from the isolated signal, including its silent frames.
export function speakingMouth(shot,n){
 const f=n-shot.line.offset;
 if(shot.mouth)return shot.mouth[f]??rest;
 const count=shot.frames-shot.lead-shot.pause;
 if(n<shot.lead||n>=shot.frames-shot.pause)return rest;
 const letters=Array.from(shot.line.text.toLowerCase());
 const c=letters[Math.floor((n-shot.lead)*letters.length/count)];
 if(!c||/[\s.,!?…bmp]/u.test(c))return rest;
 const pulse=.51+.44*Math.sin(.53*(n-shot.lead))**2;
 const round=/[ouöü]/u.test(c);
 return {width:round?.63:/[eäi]/u.test(c)?1.21:.96,
   opening:(/[aoueäiöü]/u.test(c)?.68:.22)*pulse};
}

export function performance(shot,slot,f){
 const talks=slot===shot.actor,t=f/(shot.frames-1);
 const lip=talks?speakingMouth(shot,f):rest;
 const expression=talks?shot.mood:shot.mood==='startled'?'question':'resolve';
 const a=direct(f,shot.frames,{expression,wind:.69,camera:'locked',paper:false},lip);
 const react=bell(t,talks?.22:.78,.165),offset=slot?2.36:0;
 const blink=cl(1-1.42*bell(f,shot.frames*(talks?.73:.32),1.81)-.13*(expression==='relief'?1:0)*react);
 const nod=(talks?4:8)*bell(t,talks?.69:.79,.094);
 const listen=talks?0:1,stress=shot.mood==='startled'?1:0;
 const breath=sin(f*.088+offset);
 return {...a,blink,breath,f,lipWidth:lip.width,mouth:lip.opening,
   gaze:cl(.79+.14*sm(.08,.27,t)-.21*react*listen+.035*sin(f*.14+offset)),
   focus:talks?a.focus:.19+.32*react,
   smile:talks?a.smile:(shot.mood==='relief'?.8:-.17)*sm(.55,.88,t),
   surprise:talks?a.surprise:.09+.19*react+stress*.49*sm(.33,.56,t),
   tilt:.014*breath+.055*(1-2*slot)+.53*a.tilt+.036*react-nod*.004,
   dx:a.dx*.48-8*react+6*listen,dy:.5*a.dy+nod,
   shoulderX:a.shoulderX*.6-6*react,shoulderY:.51*a.shoulderY+2.7*breath,
   wind:x=>4+7*sin(x*.172+offset)+9*bell(x,shot.frames*.62,8)+sin(x*.48)*1.6};
}

export function framing(shot,slot,f){
 const left=!slot,active=slot===shot.actor;
 const t=f/(shot.frames-1);
 const progress=sm(.01,.98,t);
 const ease=shot.mood==='relief'?1-progress:progress;
 const jolt=shot.mood==='startled'?bell(t,.23,.09):0;
 const anchor=(x,y,k)=>({x:left?x:W-x,y,k,flip:left?-1:1});
 if(shot.camera==='pair'){
   return anchor(497-24*progress,left?341:383,.899+.047*progress);
 }
 if(shot.camera==='reverse'&&!active)return anchor(74-46*progress,left?214:298,1.66+.11*progress);
 if(shot.camera==='tear')return anchor(711-37*progress,358-111*sm(.48,1,t),4.13+.61*progress);
 if(shot.camera==='reply')return anchor(721+26*ease,392+19*progress,1.97+.19*ease);
 const close=shot.camera==='close';
 return anchor((close?615:547)+39*progress+12*jolt,350+21*ease-7*jolt,
    (close?1.25:1.021)+(close?.16:.079)*ease+.039*jolt);
}

function cast(p,actor,shot,slot,n){
 const {g,local}=p;
 const {x,y,k,flip}=framing(shot,slot,n);
 const a=performance(shot,slot,n);
 let cx=892,cy=376;
 if(shot.camera==='tear'){
   const t=n/(shot.frames-1);
   const detail=tearMotion(t);
   a.detail={...detail,time:t,flash:lightPulse(n)};
   a.blink=detail.blink;
   a.gaze=cl(.14+.53*sm(.17,.28,t)+.21*sm(.52,.63,t)-.025*sin(t*12));
   a.surprise=.06+.34*sm(.22,.38,t)-.34*sm(.55,.78,t);
   // Track the orbital bone through the change of head angle. The pupil
   // remains free to dart across the screen independently of this camera.
   cx=1110+a.dx-218*cos(a.tilt)+152*sin(a.tilt)+3*sin(t*7);
   cy=528+a.dy-218*sin(a.tilt)-152*cos(a.tilt)+2*cos(t*5);
 }
 local(()=>{
   g.translate(x,y);
   g.scale(k*flip,k);
   g.translate(-cx,-cy);
   if(actor.look==='jacket')lookout(p,a,actor);
   else drawLayers(p,a);
 });
}

function subtitle(g,words){
 const rows=[];
 let size=49;
 for(;size>=25;size-=2){
   g.font='600 '+size+'px system-ui, sans-serif';
   rows.length=0;
   let line='';
   for(const word of words.split(/\s+/)){
     let temp=line?line+' '+word:word;
     if(g.measureText(temp).width>1372&&line){rows.push(line);temp=word;}
     if(g.measureText(temp).width>1372){
       let part='';
       for(const ch of temp){
         if(part&&g.measureText(part+ch).width>1372){rows.push(part);part=''}
         part+=ch;
       }
       temp=part;
     }
     line=temp;
   }
   if(line)rows.push(line);
   if(rows.length<=2)break;
 }
 // Balance the two lines at a word boundary. Avoid leaving the last
 // word alone underneath an almost full line.
 if(rows.length===2){
   const parts=words.split(/\s+/);
   let best=Infinity;
   for(let i=1;i<parts.length;i++){
     const a=parts.slice(0,i).join(' '),b=parts.slice(i).join(' ');
     const x=g.measureText(a).width,y=g.measureText(b).width;
     if(Math.max(x,y)>1372)continue;
     const cost=Math.abs(x-y)+(/[.,!?…]$/u.test(a)?0:85)+(i===1||i===parts.length-1?180:0);
     if(cost<best){best=cost;rows[0]=a;rows[1]=b;}
   }
 }
 return {rows,size:Math.max(size,25)};
}

function caption(p,layout,name,side){
 const {g,local,box,lin}=p;
 const {rows,size}=layout;
 local(()=>{
   const bottom=838,h=size*1.22;
   const top=bottom-(rows.length-1)*h;
   box(0,top-160,W,H-top+160,lin(0,top-160,0,H,'#080b1b00','#080b1bc9','#030613ed'));
   g.textAlign='center';
   g.font='700 29px system-ui, sans-serif';g.lineWidth=5;g.strokeStyle='#090d1fcf';
   g.strokeText(name,W/2,top-size-14,1260);
   g.fillStyle=side?'#ffcd94':'#9ae8fa';g.fillText(name,W/2,top-size-14,1260);
   g.font='600 '+size+'px system-ui, sans-serif';g.fillStyle='#fffcf2';g.lineWidth=6;
   for(const [i,t] of rows.entries()){
     g.strokeText(t,W/2,top+i*h,1380);g.fillText(t,W/2,top+i*h,1380)
   }
 });
}

// Titles are drawn in the same frame clock as the episode. A short
// closing fade is limited to the trailing pause, after the last word.
function titles(p,book,shot,f){
 const credit=book.credits;
 if(!credit)return;
 const {g,local,box,lin,line}=p;
 if(shot.index===0){
   const t=f/Math.min(shot.frames-1,114);
   const v=sm(0,.15,t)*(1-sm(.73,.97,t));
   if(v>0)local(()=>{
     g.globalAlpha=v;
     const a=sm(0,.74,t);
     box(0,0,W,431,lin(0,0,0,431,'#05071ecf','#0909237a','#15172e00'));
     g.translate(104+32*a,0);
     g.textAlign='left';
     const width=credit.series?Math.min(467,254+.9*credit.series.length*11):178;
     line('M1 154h'+width*sm(0,.34,t),'#ffd38d',3);
     g.fillStyle='#ffdb9c';g.font='600 32px system-ui, sans-serif';
     g.fillText(credit.series?credit.series.toUpperCase()+'   /   '+(credit.season?'S'+String(credit.season).padStart(2,'0')+' E':'')+String(credit.episode).padStart(2,'0'):'ZERO',0,129,978);
     g.font='600 95px serif';g.fillStyle='#fff9e6';g.shadowColor='#080319a6';g.shadowBlur=14;
     g.fillText(credit.title,-3,254-9*a,1234);
   });
 }
 if(shot.index===book.lines.length-1&&shot.pause>=4){
   const d=sm(shot.frames-Math.min(shot.pause,18),shot.frames-1,f);
   if(d>0)local(()=>{g.globalAlpha=d;box(0,0,W,H,'#050515')});
 }
}
function prepareAction(target,book,shot,courier){
 const p=surface(target);
 const layout=book.captions?subtitle(p.g,shot.line.text):null;
 const action=makeStage(target,{...courier,light:book.light,shot:shot.camera},shot.frames);
 return {dispose:action.dispose,draw(f){
   action.draw(f);
   if(book.rain)fallingRain(p,f);
   if(layout)caption(p,layout,shot.line.role,shot.actor);
   titles(p,book,shot,f);
 }};
}

export function dialogueStage(target,book,shot){
 const courier=book.cast[shot.actor].look==='hood'?shot.actor:1-shot.actor;
 if(shot.camera==='run'||shot.camera==='leap')return prepareAction(target,book,shot,book.cast[courier]);
 const scale=target.width>=1600?1:target.width>=1200?.8:.45;
 const p=surface(target),night=book.light==='night';
 const held=[];
 let released=false;
 const keep=c=>{held.push(c);return c};
 function dispose(){for(const c of held)c.width=c.height=0;held.length=0;released=true}
 try{
   const crossing=shot.camera==='crossing';
   const inside=book.setting==='train'&&shot.camera!=='lamp'&&shot.camera!=='harbour'&&!crossing;
   const sky=shot.camera==='letter'?null:keep(inside||crossing?coast(scale,night):landscape(scale,night));
   const water=sky&&!crossing?canvas(scale):null,near=shot.camera==='reverse'?canvas(scale):null;
   if(water)keep(water.c);
   if(near)keep(near.c);
   const actors=book.cast.map(a=>wardrobe(p,a));
   const shoulder=shot.actor?0:1;
   const listener=near?wardrobe(near,book.cast[shoulder]):null;
   const layout=book.captions?subtitle(p.g,shot.line.text):null;
   const {box,lin,g,glow,local,rad}=p;
   function draw(f){
     if(released||!Number.isInteger(f)||f<0||f>=shot.frames)throw Error('Das Dialogbild liegt außerhalb der Einstellung.');
     const t=f/(shot.frames-1),d=sm(0,1,t),angle=shot.actor?1:-1;
     const clock=f+(shot.actor?39:0);
     const wide=shot.camera==='harbour'||shot.camera==='lamp';
     const close=shot.camera==='paper'||shot.camera==='offer'||shot.camera==='fold'||shot.camera==='note';
     if(water){
       if(inside){
         carriage(water,sky,shot.start+f);
         if(book.rain)fallingRain(water,shot.start+f);
       }
       else{
         water.g.drawImage(sky,0,0,W,H);
         windows(water,155);ripples(water,clock);
         if(!wide)ground(water,{wind:()=>0,f:clock,dolly:.1+d*.1});
       }
       box(0,0,W,H,'#392343');
       local(()=>{
         const pair=shot.camera==='pair';
         const k=inside?1.018+.016*d:wide?1.014+.046*d:pair?1.035+.025*d:1.15+.04*d;
         g.translate(W/2,H/2);g.scale(k,k);
         g.translate(-W/2+(wide||pair||inside?0:angle*(85-19*d)),-H/2);
         if(shot.camera!=='harbour')g.filter='blur('+(close?8.2:pair?1.55:4.15)*scale+'px)';
         g.drawImage(water.c,-4,-4,W+8,H+8);
       });
       box(0,0,W,H,lin(0,0,0,H,'#38134515','#a7565909','#0d0f36a1'));
     }
     if(crossing)bridge(p,sky,shot,f);
     else if(wide)harbour(p,shot,f,t);
     else if(shot.camera==='offer'||shot.camera==='fold')passEnvelope(p,actors,book,shot,f);
     else if(shot.camera==='note')readLetter(p,actors[shot.actor],shot,f);
     else if(shot.camera==='paper')unfolded(actors[courier],f,t);
     else if(shot.camera==='letter')letters(p,f,t,book.cast[courier].name);
     else if(shot.camera==='reply')cast(actors[shoulder],book.cast[shoulder],shot,shoulder,f);
     else{
       if(shot.camera==='pair')cast(actors[shoulder],book.cast[shoulder],shot,shoulder,f);
       cast(actors[shot.actor],book.cast[shot.actor],shot,shot.actor,f);
     }
     if(shot.camera==='reverse'){
       near.g.clearRect(0,0,W,H);
       cast(listener,book.cast[shoulder],shot,shoulder,f);
       near.local(()=>{near.g.globalCompositeOperation='source-atop';near.box(0,0,W,H,'#19152b6f')});
       local(()=>{g.filter='blur('+(6.5*scale)+'px)';g.drawImage(near.c,-5,-5,W+10,H+10)});
     }
     glow(518,260,545,night?'#557ef435':'#ffb25f34');
     box(0,0,W,H,rad(828,389,950,'#20072800',[.68,'#16143209'],'#0b092a7a'));
     finish(p,book.light,clock);
     if(book.rain&&!inside)fallingRain(p,f);
     if(layout)caption(p,layout,shot.line.role,shot.actor);
     titles(p,book,shot,f);
   }
   return {draw,dispose};
 }catch(e){dispose();throw e}
}
