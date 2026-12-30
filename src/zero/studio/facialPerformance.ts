import type { EnsembleVoice } from '../../../lib/ensembleStage.mjs';

type Vec=[number,number,number];
type RGB=[number,number,number];
type Surface=(points:Vec[], color:RGB, relief?:number)=>void;
const limited=(v:number,lo:number,hi:number)=>Number.isFinite(v)?Math.max(lo,Math.min(hi,v)):lo;
const unit=(v:number)=>limited(v,0,1);
const smooth=(t:number)=>unit(t)**2*(3-2*unit(t));
const bell=(t:number,center:number,width:number)=>Math.exp(-((t-center)**2)/(width*width));

/** A turn-local performance. No integration from the preceding frame, so
 * seeking and resuming cannot change the gaze or jaw. The other actor reacts
 * to timing and intention, never to the speaker's amplitude or mouth shape. */
export function dialogueExpression(seconds:number, side:number, actor:string, active?:EnsembleVoice) {
  const listener=active?.speakerId!==actor;
  const timed=active && active.speakerId!=='narrator' && active.speakerId && Number.isFinite(active.turnProgress);
  const p=timed?unit(active.turnProgress!):0;
  const gate=timed?smooth(active.focus??1)*smooth(p/.14)*smooth((1-p)/.13):0;
  const style=active?.direction??'';
  const sad=/sad|quiet|soft/.test(style);
  const urgent=/urgent/.test(style);
  const joy=/joyful/.test(style);
  const emphasis=urgent?1:style.endsWith('escalating')?p:style.endsWith('release')?1-p:0;
  const intensity=gate*(listener?.56:1);
  const down=listener?bell(p,.66,.095)-.34*bell(p,.80,.092):bell(p,.36,.13)-.58*bell(p,.57,.15);
  const pitch=gate*(down*(listener?.095:.051)-(joy?.038:0)+(sad?.058:0)-emphasis*.034);
  const beat=bell(p,listener?.57:.25,.091);
  const blinkCycle=side<0?3.81:4.29;
  const elapsed=Number.isFinite(seconds)&&seconds>=0?seconds:0;
  const time=(elapsed+(side<0 ? .53 : 1.04))%blinkCycle;
  const blink=smooth(Math.abs(time-blinkCycle/2)/.108);
  if (!gate) return {pitch:0,yaw:0,squint:blink,glance:0,lookY:0,brow:0,lift:0,smile:0};
  return {
    pitch,
    yaw: -Math.sign(side)*intensity*(.052*beat+.02*Math.sin(2*Math.PI*p)),
    squint: blink*(1-intensity*((sad?.18:0)+(joy?.16:0)+.10*emphasis)),
    glance:-Math.sign(side)*intensity*(beat*(sad ? -.007 : .0028)-.0026*bell(p,.73,.11)),
    lookY:intensity*((joy?.002:0)-(sad?.004:0)+.002*emphasis-.0024*beat),
    brow:intensity*((sad?.006:0)-(emphasis*.008)+(joy?.003:0)),
    lift:intensity*(.004*beat+(joy?.004:0)+emphasis*.003),
    smile:intensity*((joy?.011:sad?-.0065:-.001)-emphasis*.0024),
  };
}
export type Expression=ReturnType<typeof dialogueExpression>;

/** One thought-sized hand beat, including preparation and recovery. No
 * syllable-by-syllable arm jitter. Call only in freely staged dialogue.
 * The existing articulated limb solver remains authoritative. */
export function dialogueReach(start:Vec, armIndex:number, side:number, actor:string, active?:EnsembleVoice) {
  const sign=armIndex===0?-1:1;
  const leading=sign===-Math.sign(side);
  const p=unit(active?.turnProgress??0),direction=active?.direction??'';
  const speaking=actor===active?.speakerId && Number.isFinite(active.turnProgress);
  const strength=/quiet|sad/.test(direction) ? .34 : /urgent|joyful/.test(direction) ? 1 :
    /escalating/.test(direction) ? .48+.52*p : /release/.test(direction) ? 1-.64*p : .71;
  const begin=leading ? .08 : .26;
  const beat=smooth((p-begin)/.31)*(1-smooth((p-.58)/.36));
  const lift=speaking ? beat*strength*(leading ? 1 : .35)*smooth(active.focus??1) : 0;
  const wrist:Vec=[start[0]+sign*(.063+.047*lift),start[1]-.505+.34*lift,start[2]-.088-.28*lift];
  const pole:Vec=[start[0]+sign*.126,start[1]-.298,start[2]+.025];
  return {wrist,pole,lift};
}

/** Four fingers and an opposed thumb, oriented in an orthonormal wrist frame.
 * Wrist and finger tips move in world space with the solved forearm. */
export function articulateHand(wrist:Vec,elbow:Vec,armIndex:number,amount:number) {
  const s=armIndex===0?-1:1,open=unit(amount);
  function normal(x:number,y:number,z:number):Vec {
    const r=Math.hypot(x,y,z);
    return r<1e-8 ? [0,-1,0] : [x/r,y/r,z/r];
  }
  const f=normal(wrist[0]-elbow[0],wrist[1]-elbow[1]+.045*open,wrist[2]-elbow[2]);
  // Keep the thumb on the radial side as the palm turns upwards.
  const x:Vec=Math.abs(f[0])<.98?normal(1-f[0]*f[0],-f[0]*f[1],-f[0]*f[2])
    :normal(-f[1]*f[0],1-f[1]*f[1],-f[1]*f[2]);
  const y:Vec=[f[1]*x[2]-f[2]*x[1],f[2]*x[0]-f[0]*x[2],f[0]*x[1]-f[1]*x[0]];
  const place=(advance:number,spread:number,curl:number):Vec=>
    [0,1,2].map(i=>wrist[i]+f[i]*advance+x[i]*spread*s-y[i]*curl) as Vec;
  const digits=Array.from({length:4},(_,i)=>{
    const v=(i-1.5)*.021, reach=[.054,.068,.074,.064][i];
    return [place(.062,v,0),place(.062+reach*.57,v*(1.07+.10*open),.004),
      place(.062+reach*(.71+.28*open),v*(1.12+.32*open),.009+.024*(1-open))];
  });
  digits.push([place(.017,.022,0),place(.043,.047,.013),place(.079,.050+.014*open,.019)]);
  return {palm:place(.059,0,0),digits};
}

/** Lower lip descends farther than the upper lip rises. A bilabial seal is
 * a geometry constraint even for an expressive or loud performance. */
export function mouthSection(position:number,width:number,opening:number,smile:number) {
  const w=limited(width,.5,1.4), open=unit(opening);
  const u=limited(position,-1,1), side=Math.abs(u), fall=1-u*u;
  const arc=Math.sqrt(fall);
  const purse=unit((1-w)/.46);
  const y=-.074+limited(smile,-.012,.012)*u*u+.0017*side;
  const half=.00068*arc;
  const gap=.041*open*arc*(1-.22*u*u);
  const crest=.0021*bell(side,.30,.21);
  const upper=y+gap*.29+half;
  const lower=y-gap*.71-half;
  return {x:.042*w*u,upper,lower,outerTop:upper+(.0043+crest)*arc,
    outerBottom:lower-.0068*arc, gap, depth:.008+.011*purse*fall, jaw:.018*open};
}

export type FacialPose={
  opening:number;width:number;expression:Expression;eyes:number;brow:number;
  gaze:number;skin:RGB;hair:RGB;iris:RGB;
};

/** Curved face, eyelids, eyebrows, nose and lips all use the same local
 * skull coordinates. Colour bands are individually lit 3D surfaces. */
export function sculptFace(draw:Surface,pose:FacialPose) {
  const {expression:e,skin,hair}=pose;
  const opening=unit(pose.opening),w=limited(pose.width,.5,1.4);
  const jaw=mouthSection(0,w,opening,0).jaw;
  // y, half width, z centre, depth. The chin recedes as it pivots down.
  const profile=[
    [.158,.010,-.086,.014],[.146,.058,-.094,.056],[.119,.101,-.102,.088],
    [.09,.119,-.107,.098],[.062,.127,-.109,.106],[.035,.13,-.11,.102],
    [.01,.132,-.111,.105],[-.016,.13,-.112,.108],[-.042,.124,-.114,.105],
    [-.065,.118,-.115,.102],[-.083-jaw*.16,.111,-.114,.102],
    [-.111-jaw*.58,.096,-.113+jaw*.2,.094],[-.137-jaw*.92,.074,-.117+jaw*.28,.084],
    [-.154-jaw,.046,-.12+jaw*.32,.066],[-.162-jaw,.022,-.122+jaw*.32,.037],
  ];
  const rings:Vec[][]=[];
  const slices=24;
  for (const [y,rx,z,rz] of profile) {
    const ring:Vec[]=[];
    for (let i=0;i<slices;i++) {
      const t=2*Math.PI*i/slices;
      ring.push([rx*Math.sin(t),y,z-rz*Math.cos(t)]);
    }
    const last=rings.at(-1);
    if (last) for(let i=0;i<slices;i++) {
      const j=(i+1)%slices;
      draw([last[i],ring[i],ring[j],last[j]],skin);
    }
    rings.push(ring);
  }
  draw(rings.at(-1)!,skin);
  // Anchor shallow relief to the actual tapered jaw and forehead. The
  // painter receives a small local depth bias for coplanar details.
  function point(x:number,y:number,out:number):Vec {
    let n=1;
    while(n<profile.length-1 && y<profile[n][0]) n++;
    const a=profile[n-1],b=profile[n],p=unit((a[0]-y)/(a[0]-b[0]));
    const rx=a[1]+(b[1]-a[1])*p,cz=a[2]+(b[2]-a[2])*p,rz=a[3]+(b[3]-a[3])*p;
    return [x,y,cz-rz*Math.sqrt(Math.max(0,1-(x/rx)**2))-out];
  }
  function strip(count:number, geometry:(u:number)=>Vec[], swatches:RGB[],bias:number) {
    let prev=geometry(-1);
    for(let i=1;i<=count;i++) {
      const row=geometry(i*2/count-1);
      for (let j=0;j<swatches.length;j++) draw([prev[j],prev[j+1],row[j+1],row[j]],swatches[j],bias);
      prev=row;
    }
  }
  function disc(x:number,y:number,rx:number,ry:number,z:number,color:RGB,bias:number) {
    const poly:Vec[]=[];
    for(let i=0;i<12;i++){
      const angle=Math.PI*i/6;
      poly.push(point(x+rx*Math.cos(angle),y+ry*Math.sin(angle),z));
    }
    draw(poly,color,bias);
  }
  const eyes=unit(pose.eyes),ink:RGB=[42,29,30];
  for(const sign of [-1,1]){
    const x0=sign*.0525;
    const gaze=limited(pose.gaze+e.glance,-.012,.012);
    const eyelid=(u:number)=>{
      const x=x0+.030*u,shape=Math.sqrt(1-u*u),cy=.029+sign*.002*u;
      return {x,top:cy+.0158*eyes*shape,bottom:cy-.0116*eyes*shape-.0004,z:.006+.006*shape};
    };
    if (eyes>.10) {
      strip(12,u=>{
        const {x,top,bottom,z}=eyelid(u);
        return [point(x,top,z),point(x,bottom,z)];
      },[[238,228,208]],.005);
      const ix=x0+gaze,iy=.030+e.lookY*eyes;
      disc(ix,iy,.0118,.0119*eyes,.015,ink,.013);
      disc(ix,iy,.0098,.0102*eyes,.016,pose.iris,.014);
      disc(ix,iy+.0006*eyes,.0062,.0071*eyes,.017,[24,23,29],.015);
      if (eyes>.5) disc(ix-.004,iy+.0045*eyes,.0028,.0028,.018,[255,255,255],.018);
    }
    strip(12,u=>{
      const {x,top,z}=eyelid(u);
      return [point(x,top+.0018,z+.006),point(x,top-.0018,z+.006)];
    },[ink],.017);
    strip(10,u=>{
      const x=x0+.034*u;
      const cy=.061+limited(pose.brow,-1,1)*.0085+e.lift-sign*u*e.brow+.005*(1-u*u)-.002*sign*u;
      const thick=.0015+.003*(1-u*u)+.001*(1-sign*u);
      return [point(x,cy+thick,.009),point(x,cy-thick,.009)];
    },[hair],.008);
  }
  const nose:Vec[][]=[
    [point(-.012,.048,.002),point(0,.048,.006),point(.012,.048,.002)],
    [point(-.012,.004,.003),point(0,.004,.021),point(.012,.004,.003)],
    [point(-.022,-.022,.003),point(0,-.021,.031),point(.022,-.022,.003)],
    [point(-.02,-.033,.003),point(0,-.034,.024),point(.02,-.033,.003)],
    [point(-.016,-.038,.001),point(0,-.041,.005),point(.016,-.038,.001)],
  ];
  for (let k=1;k<nose.length;k++) for (let i=0;i<2;i++){
    draw([nose[k-1][i],nose[k][i],nose[k][i+1],nose[k-1][i+1]],skin,.008);
  }
  for(const s of [-1,1])disc(.011*s,-.033,.0044,.0019,.014,[107,66,54],.017);
  const rim:RGB=[163,78,68],lowerLip:RGB=[202,107,94],cavity:RGB=[63,32,39];
  const teeth:RGB=[233,220,192],tongue:RGB=[171,70,78];
  const visibleTeeth=opening>.095 && w>.73;
  const visibleTongue=opening>.36;
  const colors:RGB[]=[rim,...(visibleTeeth?[teeth]:[]),cavity,...(visibleTongue?[tongue]:[]),lowerLip];
  strip(16,u=>{
    const {x,outerTop,upper,lower,outerBottom,gap,depth}=mouthSection(u,w,opening,e.smile);
    const arch=1-u*u, ridge=depth+.004*arch;
    const row=[point(x,outerTop,depth),point(x,upper,ridge)];
    if (visibleTeeth) row.push(point(x,upper-Math.min(.0056,gap*.31)*arch,depth));
    if (visibleTongue) row.push(point(x,lower+gap*.23*arch,depth));
    row.push(point(x,lower,ridge),point(x,outerBottom,depth));
    return row;
  },colors,.012);
}
