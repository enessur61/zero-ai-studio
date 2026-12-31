import {fps,frameLimit} from './celAnimation.ts';
import {rate} from './celCutAudio.ts';
import {readSounds,type SoundKind} from './celFoley.ts';
import {createSpectrumReader,articulateMouth} from './speechSpectrum.ts';

// The frame numbers in a take, on the sound track and in the painter
// are zero based. Only the controls present a one-based drawing number.
export const shots={face:'Nahaufnahme',run:'Anlauf',leap:'Sprung'};
export const lights={sunset:'Abendrot',dawn:'Morgenlicht',night:'Mondnacht'};
export const coats={amber:'Goldgelb',indigo:'Indigo',lagoon:'Türkis',crimson:'Karminrot'};
export const hairColours={ink:'Schwarz',auburn:'Kastanie',lilac:'Flieder',silver:'Silber'};
export const expressions={resolve:'Entschlossen',startled:'Erschrocken',question:'Fragend',relief:'Erleichtert'};
export const cameras={push:'Näher heran',locked:'Ruhig',follow:'Mitziehen',retreat:'Zurück'};
export const mouthNames={closed:'Geschlossen',open:'Offen',wide:'Breit',round:'Rund',narrow:'Schmal'};
type Shape={width:number;opening:number};
type Pose=keyof typeof mouthNames;
const mouth:Record<Pose,Shape>={
  closed:{width:1,opening:0},open:{width:1.04,opening:.96},wide:{width:1.32,opening:.43},
  round:{width:.6,opening:.68},narrow:{width:.94,opening:.18},
};
export type Tweak={frame:number;pose:Pose};
export type AnimeSettings={
  shot:keyof typeof shots; light:keyof typeof lights; coat:keyof typeof coats; hair:keyof typeof hairColours;
  expression:keyof typeof expressions; camera:keyof typeof cameras; wind:number; paper:boolean;
  seconds:number; hd:boolean; sound:boolean; tweaks:readonly Tweak[];
};
export const initialAnime:AnimeSettings={
  shot:'face',seconds:4,coat:'amber',hair:'ink',light:'sunset',expression:'resolve',camera:'push',
  wind:1,paper:true,hd:true,sound:true,tweaks:[],
};
export const moonAnime:AnimeSettings={
  ...initialAnime,seconds:3,coat:'crimson',hair:'silver',light:'night',wind:1.55,camera:'follow',
};
export function frameCount(s:AnimeSettings){
  return s.shot==='face'?s.seconds*fps:s.shot==='run'?60:84;
}

export const invalidTake='Dieser Anime-Entwurf ist unvollständig oder beschädigt.';
export function exactKeys(v:unknown,keys:readonly string[]){
  return Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)));
}
function known(v:unknown,choices:object){return typeof v==='string'&&Object.hasOwn(choices,v);}
export function readSettings(value:unknown):AnimeSettings{
  const s=value as AnimeSettings;
  if(!exactKeys(s,Object.keys(initialAnime))||!known(s.shot,shots)||!known(s.light,lights)||!known(s.coat,coats)||
    !known(s.hair,hairColours)||!known(s.expression,expressions)||!known(s.camera,cameras)||![.35,1,1.55].includes(s.wind)||
    !Number.isSafeInteger(s.seconds)||s.seconds<1||s.seconds>6||typeof s.sound!=='boolean'||typeof s.paper!=='boolean'||
    typeof s.hd!=='boolean'||!Array.isArray(s.tweaks)||s.tweaks.length>frameCount(s)||s.shot!=='face'&&s.tweaks.length)
    throw Error(invalidTake);
  const tweaks=readTweaks(s.tweaks,frameCount(s));
  const {shot,seconds,coat,hair,light,expression,camera,wind,paper,hd,sound}=s;
  return {shot,seconds,coat,hair,light,expression,camera,wind,paper,hd,sound,tweaks};
}

export function readTweaks(input:readonly Tweak[],count:number):Tweak[]{
  if(!Array.isArray(input)||!Number.isSafeInteger(count)||count<1||count>frameLimit||input.length>count)throw Error(invalidTake);
  let previous=-1;
  return Array.from(input,(t:Tweak)=>{
    if(!exactKeys(t,['frame','pose'])||!Number.isSafeInteger(t.frame)||t.frame<=previous||t.frame>=count||
      !known(t.pose,mouthNames))throw Error(invalidTake);
    previous=t.frame;
    return {frame:t.frame,pose:t.pose};
  });
}

export function correctedGuide(guide:Shape[],tweaks?:readonly Tweak[]){
  if(tweaks===undefined)return guide;
  const result=guide.slice();
  for(const t of readTweaks(tweaks,guide.length))result[t.frame]={...mouth[t.pose]};
  return result;
}

export function correctMouth(s:AnimeSettings,frame:number,pose:Pose|'auto'){
  if(s.shot!=='face'||!Number.isSafeInteger(frame)||frame<0||frame>=frameCount(s))throw Error(invalidTake);
  const tweaks=s.tweaks.filter(t=>t.frame!==frame);
  if(pose!=='auto')tweaks.push({frame,pose});
  return readSettings({...s,tweaks:tweaks.sort((a,b)=>a.frame-b.frame)});
}
export function lips(s:AnimeSettings,frame:number,guide?:readonly Shape[]){
  const tweak=s.tweaks.find(t=>t.frame===frame);
  return tweak?mouth[tweak.pose]:guide?.[frame];
}

// Only the unaccompanied recording enters the spectral estimator. Never
// let water or footsteps open the jaw. Choose the most energetic channel
// per frame so antiphase stereo and hard pans cannot cancel each other.
type Voice=Pick<AudioBuffer,'sampleRate'|'numberOfChannels'|'length'|'getChannelData'>;
export function mouthGuide(mix:Voice,frames:number,clock?:Uint8Array):Shape[]{
  if(clock!==undefined&&(!(clock instanceof Uint8Array)||clock.length!==frames||clock.some(c=>c>8)))throw Error(invalidTake);
  const stride=rate/fps;
  if(!Number.isInteger(frames)||frames<1||frames>frameLimit||mix.sampleRate!==rate||mix.length!==frames*stride||
    ![1,2].includes(mix.numberOfChannels))throw Error(invalidTake);
  const channels=Array.from({length:mix.numberOfChannels},(_,c)=>mix.getChannelData(c));
  if(channels.some(s=>!(s instanceof Float32Array)||s.length!==mix.length))throw Error(invalidTake);
  const levels=Array.from({length:frames},(_,frame)=>{
    const from=frame*stride,to=from+stride;
    let sample=channels[0],rms=0;
    for(const channel of channels){
      let sum=0,power=0;
      for(let j=from;j<to;j++){
        const v=channel[j];
        if(!Number.isFinite(v))throw Error(invalidTake);
        sum+=v;power+=v*v;
      }
      const value=Math.sqrt(Math.max(0,power/stride-(sum/stride)**2));
      if(value>rms){sample=channel;rms=value;}
    }
    return {sample,from,to,rms};
  });
  const bands=levels.map(l=>l.rms).sort((a,b)=>a-b);
  const peak=bands.at(-1)!;
  const gate=Math.max(.0003,peak/65,Math.min(.11*peak,bands[Math.floor(frames*.12)]*1.6));
  const top=Math.max(gate+.0001,peak*.35,bands[Math.floor(frames*.92)]);
  const reader=clock?undefined:createSpectrumReader();
  return levels.map(({sample,from,to,rms},frame)=>{
    if(rms<=gate)return mouth.closed;
    const amplitude=Math.min(1,(rms-gate)/(top-gate));
    const estimate={width:1,opening:.84*Math.sqrt(amplitude)};
    const cue=clock?{code:clock[frame],source:'synthesis' as const,confidence:1}:reader?.(sample,rate,from,to);
    return articulateMouth(cue,amplitude,estimate)??estimate;
  });
}

// Contacts are anchored to the running cycle and the moving deck. Only
// events in the close-up follow the user-selected duration.
type Point=[SoundKind,number,number,number];
const run:Point[]=[
  ['water',0,31,-32],['wind',0,19,39],['step',1,72,-46],['splash',2,27,-34],
  ['step',8,69,-37],['splash',9,34,-8],['step',15,79,-43],['splash',16,38,-21],['step',22,73,-36],
  ['strap',26,39,2],['step',29,54,23],['paper',30,49,-18],['lift',32,43,-22],['strap',35,78,-46],
  ['step',36,48,17],['step',43,57,38],['paper',46,52,-53],['step',50,47,37],['step',57,62,41],
];
const leap:Point[]=[
  ['water',0,29,-42],['wind',0,21,66],['step',4,76,15],['splash',4,39,14],['lift',7,77,34],
  ['paper',15,56,-46],['paper',28,34,-50],['lift',34,21,-24],['strap',39,93,-48],['strap',44,81,-11],
  ['lift',48,42,-20],['land',52,100,-13],['splash',52,65,-32],['strap',56,58,-41],['step',57,63,38],
  ['splash',57,43,35],['paper',60,34,-54],['drop',67,25,53],['paper',74,32,-32],
];
export function animeSounds(s:AnimeSettings){
  if(!s.sound)return [];
  const count=frameCount(s);
  const at=(f:number)=>Math.round(f*(count-1)/143);
  const face:Point[]=[['water',0,32,-27],['wind',0,Math.round(20*s.wind),39],
    ['lift',at(22),Math.round(17*s.wind),26],['lift',at(103),Math.round(38*s.wind),26],['strap',at(122),30,39]];
  if(s.paper){
    face.push(['paper',at(10),24,5]);
    for(let i=0;i<4;i++)face.push(['switch',at(45+10*i),40+4*i,-62-3*i]);
  }
  const plan=s.shot==='run'?run:s.shot==='leap'?leap:face;
  return readSounds(plan.map(([kind,frame,level,pan])=>({kind,frame,level,pan})),count);
}
