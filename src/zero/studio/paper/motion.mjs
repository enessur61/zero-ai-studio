// Nao's crossing. Layout scale 400 units/m. +Y is down. f=0 final contact.
// Time remapping is applied to the camera, boat, air and actor together.
import {pi,TAU,sin,cos,min,max,cl,mix,sm,timeline} from './ink.mjs';
const pt=(x,y)=>[x,y],add=(a,b)=>[a[0]+b[0],a[1]+b[1]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const blend=(a,b,k)=>[mix(a[0],b[0],k),mix(a[1],b[1],k)];
const rot=([x,y],r)=>[cos(r)*x-sin(r)*y,sin(r)*x+cos(r)*y];
const width=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const angle=(a,b)=>Math.atan2(b[1]-a[1],b[0]-a[0]);
const shift=(a,x,y,r=0)=>add(a,rot([x,y],r)),mod=(i,k)=>(i%k+k)%k;
const speed=81,g=3924,up=1380,Y=494,h0=-360,h1=Y-333;
const time=(up+Math.sqrt(up*up+2*g*(h1-h0)))/g;
const land=44,travel=-speed*24*time,boatSpeed=-33;
const toe=[-72,33],edge=96;
const takeX=4*speed-174;
const clock=f=>f<0?f:f>land?24*time+f-land:time*24*(f/land+.78/TAU*sin(TAU*f/land));
function solve(a,target,l1,l2,sign){
  const reach=width(a,target),d=min(l1+l2-.27,max(Math.abs(l1-l2)+.32,reach));
  const dx=(target[0]-a[0])/(reach||1),dy=(target[1]-a[1])/(reach||1);
  const x=(d*d+l1*l1-l2*l2)/(2*d),y=sign*Math.sqrt(max(0,l1*l1-x*x));
  return {a,b:[a[0]+x*dx-y*dy,a[1]+x*dy+y*dx],c:[a[0]+dx*d,a[1]+dy*d],reach,miss:max(reach-d,0)};
}
function track(f,...seq){return timeline(f,seq)}
function runY(f){
  const p=mod(f+4,7);
  return p<=4?-334+39*sin(pi*p/4)-26*sm(2,4,p):-360-11*sin((p-4)*pi/3)+26*sm(4,7,p);
}
function runFoot(f,side){
  const p=mod(f+4+side*7,14);
  const r=track(p,[0,0],[1.2,0],[2,-.18],[4,-1.02],[6.4,-1.54],[9,-1.26],[11,-.69],[13,.13],[14,0]);
  const support=sub([p*speed-174,0],rot(toe,r));
  if(p<=4)return [...support,r];
  const initial=sub([takeX,0],rot(toe,-1.02));
  const x=track(p,[4,initial[0]],[5.3,207],[6.31,232],[8,145,'linear'],[9.6,12,'linear'],[11,-108,'linear'],[12.35,-185],[13,-171],[14,-102]);
  const y=track(p,[4,initial[1]],[5.3,-156],[6.7,-224],[8,-188],[9.6,-135],[11.3,-145],[12.5,-94],[13.2,-82],[14,-33]);
  return [x,y,r];
}
function leg(f,side,hip,parent){
  let x,y,r;
  if(f<=0)[x,y,r]=runFoot(f,side);
  else if(f<land){
    const t=(...p)=>track(f,...p),q=runFoot(0,side);
    if(!side){
      x=t([0,q[0]],[5,247],[12,274],[25,257],[32,222],[41,176],[44,181]);
      y=t([0,q[1]-h0],[5,192],[13,91],[21,47],[30,100],[37,188],[44,186])+parent[1];
      r=t([0,q[2]],[11,-1.45],[24,-1.18],[36,-1.07],[44,-.78]);
    }else{
      x=t([0,q[0]],[7,-168],[14,-157],[22,-118],[28,-122],[33,-136],[38,-205],[41,-192],[44,-134]);
      y=t([0,q[1]-h0],[6,112],[13,123],[19,102],[27,103],[32,130],[39,226],[44,300])+parent[1];
      r=t([0,q[2]],[10,-.78],[22,-1.2],[32,-.61],[40,.32],[44,0]);
    }
  }else{
    const j=f-land,b=boatSpeed*j+travel;
    if(side){
      r=0;x=-134+b-parent[0];y=Y-33;
    }else{
      r=track(j,[0,-.78],[2,-1.01],[5,-.51],[7,-.32],[15,-.18],[21,0]);
      const heel=sub([b+173-72,Y],rot(toe,r));
      const settle=sm(0,5,j);
      x=mix(181+b-parent[0],heel[0]-parent[0],settle);
      y=mix(h1+186,heel[1],settle);
    }
  }
  const ik=solve(hip,[parent[0]+x,y],171,173,1);
  return {...ik,r,side,sole:add(ik.c,rot(toe,r))};
}
function stage(f){
  const phase=clock(f),sec=phase/24,u=cl(sec/time),j=f-land;
  const boat=travel+(phase-time*24)*boatSpeed;
  const step=mod(f+4,14)/14*TAU;
  const t=(...seq)=>track(f,...seq),air=f>0&&f<land;
  const x=f<=0?-speed*f:air?-speed*phase:boat-122*(1-Math.exp(-j*.365))+42*sm(6,21,j);
  const y=f<=0?runY(f):air?h0-up*sec+.5*g*sec*sec:
     Y+track(j,[0,-333],[1,-254],[3.8,-175],[5,-173],[9,-206],[14,-229],[20,-223],[31,-248]);
  const root=pt(x,y);
  const drop=sm(-16,-1,f);
  const tilt=t([-69,.32],[-42,.36],[-36,.49],[-26,.32],[-14,.54],[-5,.73],[-3,.77],[0,.58],[7,.48],[18,.86],[26,1.016],[32,.85],[38,.61],[43,.43],[45,.69],[48,1.16],[50,1.11],[56,.81],[59,.79],[66,.83],[75,.57])+sin(step*2-1.3)*.07*(1-drop);
  const twist=sin(step+.93)*18*(1-drop)+t([-44,0],[-37,-17],[-28,-11],[-20,18],[-13,21],[-3,12],[0,14],[9,-15],[19,10],[34,0],[48,-14],[56,-5],[75,14]);
  const torso=(x,y)=>shift(root,x,y,-tilt);
  const neck=torso(-8,-219);
  const aim=t([-68,-.23],[-44,-.24],[-37,-.36],[-32,-.096],[-24,.06],[-18,-.045],[-11,-.22],[-4,-.49],[0,-.3],[6,-.13],[19,-.37],[28,-.48],[40,-.42],[44,-.22],[48,-.77],[50,-.64],[56,-.27],[65,-.23],[68,-.16],[75,.06])+sin(step*2-.42)*.045*(1-drop);
  const head=shift(neck,-19,-54,aim-.08);
  const shoulders=[torso(twist,-183),torso(-twist,-179)];
  const hips=[torso(-twist*.31,-3),torso(twist*.31,2)];
  const legs=hips.map((point,i)=>leg(f,i,point,root));
  // The crane yanks the loose strap. The hand in the foreground
  // makes the first catch, then the second hand closes on the webbing.
  const approach=sm(19,31,f);
  const swing=sin(step-.63);
  const guide=shift(torso(0,-181),t([-68,-157],[-41,-148],[-36,-164],[-31,-234],[-23,-391],[-15,-433],[-8,-483],[0,-515],[8,-435],[15,-366],[23,-317],[31,-226],[36,-209],[43,-154],[48,-188],[56,-130],[65,-121],[75,-123])+swing*11*(1-sm(-41,-31,f)),t([-69,42],[-41,21],[-35,-43],[-31,-113],[-25,-170],[-19,-87],[-10,-31],[-6,-52],[0,-91],[9,-82],[20,-55],[30,-36],[35,-26],[41,41],[45,60],[49,59],[55,52],[64,39],[75,44]));
  const anchor=f=>[guide[0]+(f?31:-10),guide[1]+(f?0:3)];
  function arm(side){
    const a=shoulders[side];
    const handoff=side?sm(25,36,f):approach;
    const grab=side?f>=36:f<=-34||f>=31;
    const h=anchor(side);
    let aligned;
    if(!side){
      const chasing=shift(a,t([-70,-130],[-30,-233],[-22,-245],[-19,-185],[-16,-84],[-12,88],[-7,90],[-3,-126],[0,-205],[9,-234],[18,-237],[31,-217]),
         t([-70,-99],[-31,-94],[-26,-130],[-19,-48],[-15,142],[-10,139],[-6,118],[-4,109],[-2,56],[1,-49],[8,-51],[19,-25],[31,-12]));
      aligned=blend(h,chasing,sm(-34,-29,f)*(1-handoff));
    }else{
      const swingP=shift(a,23+158*sin(step-.56),119+42*sin(step-.8));
      const run=blend(swingP,shift(a,t([-15,0],[-10,-134],[-6,-166],[-4,-108],[0,101],[5,225],[13,214],[19,201],[27,-63],[34,-172]),
        t([-15,0],[-12,156],[-9,79],[-6,21],[-3,166],[0,137],[6,88],[18,18],[25,169],[32,114],[36,31])),sm(-16,-8,f));
      aligned=blend(run,h,handoff);
    }
    const direction=Math.atan2(aligned[1]-a[1],aligned[0]-a[0]);
    const turn=direction<0?direction+TAU:direction;
    const forward=f<=-31||f>=-3;
    const handAngle=grab?-3.24:((turn>pi*1.52?turn-TAU:turn)+(forward?-.1:.02));
    const follow=shift(aligned,-32,0,handAngle);
    const ik=solve(a,follow,126,116,-1);
    const open=side?(1-sm(33,38,f))*sm(-10,6,f):sm(-37,-31,f)*(1-sm(27,33,f));
    return {...ik,side,angle:handAngle,palm:shift(ik.c,32,0,handAngle),grab,open};
  }
  const arms=[arm(0),arm(1)];
  const handle=f<=-34||f>=31?shift(arms[0].palm,10,-3):guide;
  const pull=t([-68,-.02],[-40,.05],[-33,.18],[-25,.46],[-20,.73],[-11,.25],[0,.64],[13,.76],[22,.45],[31,-.03],[37,.21],[41,.67],[46,.81],[51,-.26],[58,.04],[66,-.13],[75,.07]);
  const scope=t([-68,172],[-36,192],[-30,209],[-26,213],[23,196],[32,179],[39,158],[44,147],[47,115],[50,125],[51,131],[59,169],[75,158]);
  const bag=shift(handle,0,scope,-pull);
  const crane=shift(handle,-14,-32-4*sin(.61*f)-sm(37,49,f)*46-sm(51,75,f)*72);
  if(f>37){crane[0]-=122*sm(37,50,f)-43*sm(52,68,f);}
  return {f,phase,sec,u,boat,step,root,x,y,j,tilt,aim,head,neck,shoulders,legs,arms,guide,handle,bag,crane,pull,twist,torso};
}
export {pt,add,sub,rot,blend,width,angle,shift,mod,solve,speed,g,up,Y,h0,h1,time,land,travel,boatSpeed,toe,edge,takeX,clock,track,stage};
