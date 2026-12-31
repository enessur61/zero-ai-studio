// Rain water kicked from the pier. Ballistics and shutter length run on
// the same clock as the leap. The crane's golden thread hangs in the air.
import {seeds,sin,cos,cl,sm,bell,pi,floor,mix} from './ink.mjs';
import {Y,speed,stage,clock,mod,land,g as gravity,shift} from './motion.mjs';
const white='#fffde6',ice='#afc7f7',lit='#ffcc7b',peach='#ffc984';
const footprints=[];
for(let i=-74;i<0;i+=7){
 footprints.push({f:i,x:-speed*i-171,y:0,power:.78,tag:1});
 footprints.push({f:i+4,x:-speed*i-171,y:0,power:i===-4?1.07:.54,tag:0});
}
footprints.push({f:land,x:-197,y:Y,power:1.54,tag:2},{f:land+5,x:101,y:Y,power:.84,tag:3},{f:land+4,x:-406,y:Y,power:.38,tag:4});
function dot(p,x,y,vx,vy,r,near,motion=1){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const angle=Math.atan2(vy,vx);
 const d=r+.071*Math.hypot(vx,vy)*motion;
 oval(x,y,d+.38,r+.34,near?'#805475dc':'#6d5782bf',angle);
 oval(x,y-.22,d,r,near?'#b8d7f0':'#b4accc',angle);
 oval(x-.41,y-.5,d*.79,r*.67,near?white:'#fff1bc',angle);
 if(r>2.65){
   oval(x+.28*r,y+.26*r,r*.43,r*.34,'#674d7cba',angle);
   oval(x-.4*r,y-.5*r,r*.32,r*.24,white);
   glow(x-1,y-.33,r*3.86,'#fff78c59')
 }
}
function spray(p,a,near){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {phase,f}=a;
 if(f>=-44&&f< -8)return;
 for(const {f:birth,x,y,power:k,tag} of footprints){
  const t=phase-clock(birth);
  if(t<0||t>22||Math.abs(x+(y?a.boat:0)-a.x)>1340)continue;
  const seed=seeds(birth+40405);
  local(()=>{
    g.translate(x+(y?a.boat:0),y+(near?3:-3));
    if(!near&&t<12){
      const size=20+27*Math.sqrt(t)*k;
      for(let j=0;j<2;j++){
        const w=size+19*j;
        g.globalAlpha=(1-sm(1,12,t))*.81;
        oval(30,0,w,3+.068*w,'#24153228',0,'#ffd7a3d8',1.33-j*.5);
        oval(30,-.85,w+4,2+.068*w,null,0,'#8e739e98',.64);
        oval(46-w*.28,3+.067*w,w*.25,.89,white);
        g.globalAlpha=1;
      }
    }
    const sign=tag===0?1:-1;
    // Curved walls of a crown splash, broken into separate lobes.
    if(t<6.24)for(let k0=0;k0<14;k0++){
       let s=(k0%2?1:-1),u=seed(.06,.38),bias=tag===0?12:44;
       let start=seed(.2,1.08),age=t-start+.73;
       const length=k*seed(19,66)*(.62+.23*(s===sign?1:.42)),side=s*seed(3,34)*k,width=seed(4,23);
       if(near!==(k0%3===0)||age<0)continue;
       const life=cl(age/(3.2+u*5));
       const e=1-(1-life)**2;
       const h=length*sin(pi*life)**.74;
       const dx=side*e,w=width*(1-life)**.86;
       if(h<.1)continue;
       local(()=>{
         g.translate((s>0?bias:2)+6*side/31+(s>0?5:1)+dx*.52,near?k0%3-2:1);
         g.scale(s,1);
         const d=Math.abs(dx),tip=d*1.22+w;
         const path='M'+(-w*.8)+' 0 Q'+w+' '+(-h*.33)+' '+w*.82+' '+(-h*.65)+' Q'+(d*.4)+' '+(-h*.98)+' '+tip+' '+(-h)+' Q'+(w+d*.2)+' '+(-h*.5)+' '+(d+w)+' 0Z';
         shape(path,lin(0,-h,0,2,white,ice,'#84557e7d'),'#694b7d88',.55);
         line('M'+(-w*.7)+' 0 Q'+w+' '+(-h*.33)+' '+w*.82+' '+(-h*.65)+' Q'+(d*.4)+' '+(-h*.98)+' '+tip+' '+(-h),white,1.42);
         poly([[0,0],[w+1,-h*.23],[d+w,-.35]],'#fffac28a');
       })
    }
    const spraySeed=seeds(921+birth);
    for(let i=0;i<83*k;i++){
      const s=i%5<2?-1:1;
      const wind=tag===0?7:-5;
      const vx=(s*spraySeed(2,27)+wind)*k,vy=-spraySeed(6,35)*Math.sqrt(k),r=spraySeed(.57,2.39)*(i%13===0?1.7:1)*Math.sqrt(k);
      const delay=spraySeed(-.34,1.53),age=t-delay,q=spraySeed(-9,s>0&&tag!==0?76:11);
      if(near!==(i%3===1)||age<0)continue;
      const y1=vy*age+(gravity/1152)*age*age;
      const x1=vx*age+q;
      if(y1>=0)continue;
      dot(p,x1,y1,vx,vy+gravity/576*age,r,near,a.f<0?1:.66)
    }
  })
 }
}
// Flight path uses the same scene positions, not a screen space afterimage.

function trail(p,a,c,past){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {f,phase,crane}=a;
 if(f< -44)return;
 const intensity=cl(.72*sm(-42,-33,f)*(1-sm(35,52,f))+.27+.42*bell(f,48,3));
 const cloud=seeds(46);
 let curve=[],end=crane;
 for(let i=0;i<=26;i++){
  const t=i*.46,u=i/26,origin=f-t;
  if(!past.has(origin))past.set(origin,stage(origin));
  const q=past.get(origin);
  const twist=sin(.28*phase+2*u*pi)+.31*cos(phase*.48-u*8);
  const v=shift(q.crane,t*(12+u*3),-4+u*twist*24-u*u*38);
  curve.push(v);end=v;
 }
 const guide='M'+curve.join('L');
 const slow=bell(f,22,10);
 local(()=>{
  g.globalAlpha=intensity;
  let [x,y]=crane,[u,v]=end;
  const tint=(a,b)=>lin(x,y,u,v,a,[.5,b],b.slice(0,7)+'00');
  line(guide,tint('#fa2a34b5','#ff542949'),18);
  line(guide,tint('#ffac46e6','#ff5127b3'),6);
  line(guide,tint('#fffcbb','#ffa459e9'),1.8);
  const b=curve.map(([x,y],i)=>[x,y+(6+18*slow)*sin(i*.28+phase*.47)*i/22]);
  line('M'+b.join('L'),tint('#ffb845dc','#ffe882b1'),1.44);
  for(let i=0;i<48;i++){
    const u=mod(cloud(0,1)+phase*.055,1),point=curve[floor(25*u)+1];
    let x=point[0]+cloud(-30,20),y=point[1]+(2+u*66)*cloud(-1,1);
    const r=cloud(.48,2.64);
    g.globalAlpha=cl(intensity*(1-u)*1.3*(.76+.24*sin(i+phase*.36)));
    if(i%4){
     oval(x,y,r*1.78,r*.67,i%3?'#fff9b7':'#ffa240',cloud(-.44,.41));glow(x,y,r*4.4,'#ffb43f9e')
    }else{
     local(()=>{
       g.translate(x,y);g.rotate(phase*.157+i*41);g.scale(r,r);
       poly([[0,0],[2.5,-1],[1.3,1.6],[-2.2,1.3]],i%8?'#ef5945':'#ffd655');
       poly([[0,0],[2.5,-1],[1.3,1.6]],white)
     })
    }
  }
 })
}
function air(p,a,c,sun){
 const {g,local,box,shape,poly,line,oval,lin,rad,clip,glow}=p;
 const {f,phase}=a;
 const drift=seeds(5861);
 const amount=cl(.18+.6*(1-sm(1,16,f))+.81*bell(f,42,6)+.51*bell(f,32,1.39));
 const gust=cl(sm(-36,-31,f)*(1-sm(8,21,f))+.88*bell(f,43,4)+.74*bell(f,30.75,2));
 const travel=-a.x*1.13;
 for(let i=0;i<64;i++){
  let t=drift(.43,1.49);
  let x=mod(drift(0,1870)+travel*t,1870)-120,y=drift(43,907)-22*cos(phase*.2+i)+t*19*sin(phase*.071+i*41);
  const r=drift(.48,1.83),streak=(6+gust*25)*t;
  local(()=>{
    g.globalAlpha=cl(amount*.46+.14+gust*.23);
    oval(x,y,r+streak*.32,r*.51,i%4?'#fff2bd':'#ffe072',c.r-.11);
    if(!(i%5))glow(x,y,r*4,'#fff0af8c');
  });
 }
 // Hairline glints in fast air and a soft specular kick as the ridge passes.
 for(let i=0;i<29;i++){
   let x=mod(drift(0,2500)+travel*drift(.65,1.33),2500)-560;
   const y=drift(-67,990),w=drift(86,502);
   const v=sm(270,500,Math.abs(y-430))+.26;
   local(()=>{
     g.globalAlpha=cl(gust*v*.43);g.translate(x,y);g.rotate(c.r-.09+drift(-.14,.11));
     poly([[0,0],[w*.73,-drift(.81,3.54)],[w,0]],'#fff0c4');
   })
 }
 const pulse=bell(f,6,6)+.7*bell(f,31,2.1)+.46*bell(f,46,2);
 const {sunx:x,suny:y}=sun;
 if(sun.night){
   glow(x,y,422,'#59abff2c',.85);
   local(()=>{g.globalAlpha=cl(pulse);glow(x,y,512,'#a8dcff42',.056)});
   return
 }
 glow(x,y,482,'#ff995433',.9);
 if(pulse>.001)local(()=>{
   g.globalAlpha=cl(pulse);
   glow(x,y,435,'#ffbb5967');glow(x,y,528,'#ffdb913a',.074);
   for(const [k,r,colour] of [[.42,46,'#ffde8329'],[.76,13,'#fff38828'],[1.23,71,'#9b69f521'],[1.49,28,'#87dfff17']]){
     glow(mix(x,800,k),mix(y,450,k),r,colour)
   }
 })
}
export {footprints,dot,spray,trail,air};
