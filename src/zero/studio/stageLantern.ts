// One world-space prop, held by at least one of the two actors throughout.
// A handoff is never inferred just because two people mention a lantern.
type Vec=[number,number,number];
type Cast=readonly {id:string;name:string}[];
type Side=-1|1;
const clamp=(p:number)=>Math.max(0,Math.min(1,p));
const ease=(t:number,a:number,b:number)=>{
  const p=clamp((t-a)/(b-a));
  return p*p*p*(10+p*(-15+6*p));
};
const prohibited=/(?:Körperspur(?: HD)?|Sprechgestik|Choreografie|Raumweg|Handspur|Bodenkontakt|Gangart):/iu;
const conflict=/\b(?:ohne|weder|nicht|kein(?:e|en)?|nie|niemals|statt|zurück|verweigert|versucht|darf|soll|falls|würde|tür|handy|telefon|smartphone|schubs\w*|küss\w*|umarm\w*)\b/iu;

export function lanternCue(text:string,ids:readonly string[],cast:Cast|undefined) {
  if(!cast || ids.length!==2 || ids[0]===ids[1] || !text || text.length>7800 ||
     prohibited.test(text) || conflict.test(text) || /Requisite:/iu.test(text) ||
     (text.match(/\bLaterne\b/giu)??[]).length!==1) return;
  const norm=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/gu,' ').toLocaleLowerCase('de-DE');
  const role=ids.map(id=>cast.filter(a=>a.id===id));
  if (role.some(items=>items.length!==1)) return;
  const names=role.map(items=>norm(items[0].name));
  if (names[0]===names[1] || names.some(name=>!/^\p{L}[\p{L}\p{M} ’-]{0,59}$/u.test(name) ||
      cast.filter(a=>norm(a.name)===name).length!==1)) return;
  const normalized=norm(text);
  // Whole names and a single present-tense, unquoted direction only.
  for(const [i,name] of names.entries()){
    if(new RegExp('(?:^|[.!] )'+name+' (?:reicht|übergibt|gibt) '+names[1-i]+' (?:eine|die|seine|ihre) Laterne(?:[.!]|$)','iu').test(normalized)) {
      return 'Requisite: Laterne '+(i+1)+' an '+(2-i)+'.';
    }
  }
}

export function lanternGiver(text:string,duration:number): Side|undefined {
  if (!(duration>=6 && duration<=1200) || text.length>8192 || prohibited.test(text) || conflict.test(text) ||
      (text.match(/Requisite:/giu)??[]).length!==1) return;
  const match=/(?:^|[.!?]\s+)Requisite: Laterne ([12]) an ([12])\.(?:\s|$)/u.exec(text);
  if (!match || match[1]===match[2]) return;
  return match[1]==='1' ? -1 : 1;
}

// Exact second derivative of the quintic reach. A damped small-angle
// pendulum responds to the support acceleration. It is solved on a fixed
// 120 Hz grid once, independent of the order in which video frames are read.
function acceleration(t:number,a:number,b:number) {
  const u=clamp((t-a)/(b-a));
  return 60*u*(1-u)*(1-2*u)/((b-a)**2);
}
const swing=(()=>{
  const values=new Float64Array(120*10+1);
  let speed=0;
  for(let i=1;i<values.length;i++) {
    const t=(i-.5)/120;
    const drive=-.326*(acceleration(t,.5,2.52)+acceleration(t,4.35,6));
    speed+=((-9.81*values[i-1]-drive)/.235-5*speed)/120;
    values[i]=values[i-1]+speed/120;
  }
  return values;
})();

export function lanternAt(seconds:number,giver:Side) {
  const t=Number.isFinite(seconds)?Math.max(0,seconds):0;
  const travel=ease(t,.5,2.52)+ease(t,4.35,6);
  const raise=ease(t,.36,2.36)-ease(t,4.35,6.1);
  const bar:Vec=[giver*.326*(1-travel),1.098+.17*raise,-.082-.055*raise];
  const i=Math.min(swing.length-1,Math.floor(t*120));
  const angle=i===swing.length-1?0:giver*(swing[i]+(swing[i+1]-swing[i])*(t*120-i));
  const sin=Math.sin(angle),cos=Math.cos(angle);
  const local=(x:number,y:number,z:number):Vec=>[bar[0]+x*cos-y*sin,bar[1]+x*sin+y*cos,bar[2]+z];
  const center=local(0,-.238,0);
  const intensity=.91+.047*Math.sin(t*4.8)+.02*Math.sin(t*7.7);
  function grip(side:Side) {
    const weight=side===giver?1-ease(t,3.54,4.35):ease(t,1.45,2.52);
    const anchor:Vec=[bar[0]+.087*side,bar[1],bar[2]];
    const wrist:Vec=[anchor[0]+.021*side,anchor[1]-.017,anchor[2]+.066];
    return {weight,anchor,wrist,side};
  }
  // Both actors briefly check the grip, then re-establish eye contact.
  // The head and eyes anticipate the weight transfer instead of following
  // the other speaker's syllables.
  const attention=.86*ease(t,.18,1.31)*(1-ease(t,2.7,3.54))+
    .64*ease(t,3.65,4.35)*(1-ease(t,5.25,6.4));
  return {bar,center,local,intensity,grip,angle,attention};
}

export type Lantern=ReturnType<typeof lanternAt>;
type Grip=ReturnType<Lantern['grip']>;
export function blendPosition(a:Vec,b:Vec,t:number):Vec {
  return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
}

/** Fade finger offsets relative to the solved wrist. Moving the fingertips
 * to world anchors before the arm arrives would stretch the hand. */
export function graspLantern(hand:{palm:Vec;digits:Vec[][]},wrist:Vec,grip:Grip) {
  if(!grip.weight)return hand;
  const point=(x:number,y:number,z:number):Vec=>[
    wrist[0]-.021*grip.side+x*grip.side,wrist[1]+.017+y,wrist[2]-.066+z,
  ];
  const palm=blendPosition(hand.palm,point(0,.021,.014),grip.weight);
  const digits=hand.digits.map((digit,i)=>{
    const x=(i-1.5)*.021;
    const closed=i===4?[point(.024,0,.045),point(.048,-.019,.008),point(.036,-.018,-.015)]
      :[point(x,.021,.014),point(x,.013,-.019),point(x,-.018,-.017)];
    return digit.map((v,k)=>blendPosition(v,closed[k],grip.weight));
  });
  return {palm,digits};
}
