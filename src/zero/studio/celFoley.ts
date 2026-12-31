import {renderSceneSoundBed,SCENE_SOUND_SAMPLE_RATE} from '../../../lib/sceneSound.ts';
import {MAX_SPOKEN_FRAME_SECONDS} from '../evolution/exportReadiness.ts';
import {fps,frameLimit} from './celAnimation.ts';
import {rate} from './celCutAudio.ts';

// Effect presets and their deterministic rendering are part of ZERO-Cut-2.
// Offsets are relative to one shot. No microphone, external samples, model
// jobs, looping across edits or encoded audio in the shot itself.
export const sounds={
  paper:'Papier raschelt',drop:'Wassertropfen',step:'Schritt auf nassem Boden',
  lift:'Luftzug',strap:'Riemen schnappt',land:'Landung auf Metall',
  splash:'Wasser spritzt',switch:'Schalter',water:'Wasser am Ufer',
  wind:'Wind',rain:'Regen',rail:'Räder auf Schienen',
} as const;
export type SoundKind=keyof typeof sounds;
export type SoundCue={kind:SoundKind;frame:number;level:number;pan:number};
export const maxCues=24;
const invalid='Bitte Geräusch, Bild, Lautstärke und Richtung prüfen.';
const lens:Record<SoundKind,number>={paper:.58,drop:.44,step:.48,lift:.88,strap:.38,land:1.04,splash:1.33,switch:.18,water:10,wind:10,rain:10,rail:10};
const stride=rate/fps;
const whole=(v:number,lo:number,hi:number)=>Number.isSafeInteger(v)&&v>=lo&&v<=hi;

export function readSounds(value:unknown,frames:number){
  if(!whole(frames,1,frameLimit)||!Array.isArray(value)||value.length>maxCues)throw Error(invalid);
  const known=new Set<string>();
  return Array.from(value,(c:SoundCue)=>{
    if(!c||typeof c.kind!=='string'||!Object.hasOwn(sounds,c.kind)||!whole(c.frame,0,frames-1)||
       !whole(c.level,1,100)||!whole(c.pan,-100,100))throw Error(invalid);
    const {kind,frame,level,pan}=c;
    const k=kind+'-'+frame;
    if(known.has(k))throw Error('Dieses Geräusch liegt schon auf diesem Bild.');
    known.add(k);
    return {kind,frame,level,pan};
  });
}
type Shot={frames:number;sounds?:readonly SoundCue[];line?:{file?:File}};
function length(c:SoundCue,frames:number){
  return Math.min((frames-c.frame)*stride,Math.round(lens[c.kind]*rate));
}
export function soundTimeline(shots:readonly Shot[]){
  const events:{cue:SoundCue;offset:number;frames:number}[]=[];
  let start=0,work=0;
  for(const {frames,sounds} of shots){
    if(!whole(frames,1,frameLimit))throw Error(invalid);
    if(sounds!==undefined)for(const cue of readSounds(sounds,frames)){
      events.push({cue,offset:(start+cue.frame)*stride,frames});
      work+=length(cue,frames);
      if(events.length>384||work>6*MAX_SPOKEN_FRAME_SECONDS*rate)throw Error('Zu viele Geräusche. Teile die Folge oder entferne einzelne Geräusche.');
    }
    start+=frames;
  }
  if(events.length&&start>MAX_SPOKEN_FRAME_SECONDS*fps)throw Error('Mit Geräuschen sind höchstens '+MAX_SPOKEN_FRAME_SECONDS+' Sekunden möglich.');
  return events;
}

/** Mono effects at the mix rate. Short resonances are excited by impulses,
 * droplets, paper folds and friction use separately enveloped noise bands.
 * Changing level, pan or shot order never changes the source signal. */
export function renderSound(input:SoundCue,frames:number){
  const [cue]=readSounds([input],frames);
  const {kind,frame}=cue;
  const samples=new Float32Array(length(cue,frames));
  const n=samples.length, turn=2*Math.PI;
  let seed=Math.imul(frame+23,15190939)^Math.imul(kind.charCodeAt(0),89777)^kind.charCodeAt(1);
  function r(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
  const noise=()=>2*r()-1;
  const variation=.94+.13*r();
  // Difference of two leaky integrators. The second pole removes low rumble.
  function rustle(start:number,time:number,low:number,high:number,power:number,attack=.002){
    const from=Math.round(start*rate);
    const count=Math.min(n-from,Math.round(time*rate));
    const a=1-Math.exp(-turn*low/rate),b=1-Math.exp(-turn*high/rate);
    let dark=0,bright=0;
    for(let i=0;i<count;i++){
      const v=noise(),t=i/rate;
      dark+=(v-dark)*a;bright+=(v-bright)*b;
      samples[from+i]+=(bright-dark)*power*Math.min(1,t/attack)*Math.exp(-5*t/time);
    }
  }
  function strike(start:number,hz:number,decay:number,power:number,bend=0){
    const from=Math.round(start*rate);
    const count=Math.min(n-from,Math.round(decay*rate*7));
    const f=turn*hz*variation;
    for(let j=0;j<count;j++){
      const t=j/rate;
      samples[from+j]+=power*Math.sin(f*t*(1+bend*t/decay))*Math.exp(-t/decay)*Math.min(1,t*2800);
    }
  }
  function drops(at:number,count:number,spread:number,weight:number){
    for(let k=0;k<count;k++){
      const time=at+spread*r()**1.5;
      strike(time,380+3900*r()**2,.003+.011*r(),weight*(.12+.88*r()),.047);
    }
  }
  switch(kind){
    case 'paper':
      for(let j=0;j<39;j++){
        const at=j===0?0:.012+.43*r()**1.5;
        rustle(at,.009+.088*r(),790+r()*1730,5000+r()*6200,.13+.52*r(),.0007);
      }
      rustle(.03,.29,230,920,.71);rustle(.15,.16,980,6400,.49);
      break;
    case 'drop':
      strike(0,690,.022,.7,.095);strike(.013,1180,.021,.42,.14);
      rustle(0,.1,640,5200,.42);drops(.015,11,.16,.13);
      break;
    case 'step':
      strike(0,71,.046,.68,.056);strike(.037,133,.023,.24);
      rustle(0,.18,50,1230,2.4);rustle(.014,.22,1270,9300,.43);
      rustle(.069,.27,130,1480,.73);drops(.028,28,.147,.072);
      break;
    case 'lift':{
      let lo=0,hi=0;
      for(let i=0;i<n;i++){
        const t=i/rate,k=Math.exp(-((t-.186)**2)/(t<.186?.017:.062));
        const v=noise();
        lo+=(v-lo)*.005;hi+=(v-hi)*(.018+.15*k);
        samples[i]=(hi-lo)*(.028+k)*(.72+.16*Math.sin(53*t)+.06*Math.sin(108*t));
      }
      rustle(.026,.49,340,3300,.23,.112);
      break;
    }
    case 'strap':
      rustle(0,.24,260,4800,.61,.009);rustle(.037,.175,410,8500,.85);
      strike(.034,123,.019,.34);strike(.041,2940,.017,.19);strike(.05,1708,.024,.12);
      break;
    case 'land':
      strike(0,51,.105,.76,.018);strike(0,103,.043,.44);strike(.039,69,.064,.35);
      for(const f of [171,292,524,874,1398])strike(.002+r()*.004,f,.066+.14*r(),.048+.073*r());
      rustle(0,.25,60,1300,2.2);rustle(.006,.21,615,7700,.39);rustle(.064,.68,42,270,1.3);
      break;
    case 'splash':
      rustle(0,.49,40,370,2.6,.01);rustle(.003,.71,104,3110,.8,.024);
      rustle(.04,1.15,1430,8100,.38,.032);drops(.011,205,1.12,.1);
      break;
    case 'switch':
      rustle(0,.074,500,7100,.55);strike(0,318,.013,.43);
      strike(.028,1030,.01,.23);rustle(.029,.049,345,6900,.4);
      break;
    case 'rail':{
      // Two wheelsets cross each joint. A short steel ring follows the
      // lower body resonance. The continuous rolling bed needs no samples.
      let low=0,mid=0,high=0;
      for(let i=0;i<n;i++){
        const s=noise(),t=i/rate;
        low+=(s-low)*.004;mid+=(s-mid)*.023;high+=(s-high)*.094;
        samples[i]=((mid-low)*1.78+(high-mid)*.21)*(.82+.13*Math.cos(t*9.5)+.1*Math.sin(t*5));
      }
      for(let t=0;t<n/rate;t+=.704){
        for(const offset of [0,.121]){
          const at=t+offset;
          strike(at,72,.084,.48,.015);
          strike(at+.004,438,.023,.12,-.009);
          rustle(at,.13,135,2380,.65,.002);
        }
      }
      break;
    }
    case 'water':
      for(let i=0;i<n;i+=Math.round((.09+.34*r())*rate)){
        const start=i/rate;
        rustle(start,.79+.49*r(),70,800,.3+.47*r(),.14+.09*r());
        rustle(start,1.2,740,4900,.048+.092*r(),.17);
        drops(start,21,.57,.042);
      }
      break;
    case 'rain':
    case 'wind':{
      const bed=renderSceneSoundBed(kind);
      const ratio=SCENE_SOUND_SAMPLE_RATE/rate;
      for(let i=0;i<n;i++){
        const pos=i*ratio,j=Math.floor(pos),f=pos-j,t=i/rate;
        const wave=.62+.13*Math.cos(t*2.7+frame)+.17*Math.sin(t*1.41-.8);
        samples[i]=wave*((1-f)*bed[j%bed.length]+f*bed[(j+1)%bed.length]);
      }
      if(kind==='rain')drops(0,Math.ceil(n*17/rate),n/rate,.084);
      else rustle(0,n/rate,48,294,.27,.39);
      break;
    }
  }
  const fadeIn=Math.min(kind==='rain'||kind==='wind'||kind==='water'||kind==='rail'?rate*.09:20,n*.21);
  const fadeOut=Math.min(n*.24,rate*.057);
  let peak=0;
  for(let i=0;i<n;i++){
    samples[i]*=Math.min(1,i/fadeIn,(n-1-i)/fadeOut);
    peak=Math.max(peak,Math.abs(samples[i]));
  }
  if(!Number.isFinite(peak)||peak===0)throw Error(invalid);
  const amp=cue.level*.0075/peak;
  const angle=(cue.pan+100)*Math.PI/400;
  return {samples,left:amp*Math.cos(angle),right:amp*Math.sin(angle)};
}

// Film-wide 10 ms control envelope. Compute it from the original voice
// once, before summing effects. A short dialogue line needs an earlier
// attack and a longer release through consonants and brief breaths. Keep
// the original continuous-narration curve on older cuts.
export function voicePriority(left:Float32Array,right:Float32Array,dialogue=false){
  const attack=dialogue?.125:.25,release=dialogue?.023:.045;
  const step=rate/100;
  const bins=new Float32Array(Math.ceil(left.length/step)+1);
  for(let i=0;i<left.length;i++){
    const a=left[i],b=right[i];
    bins[Math.floor(i/step)]+=a*a+b*b;
  }
  for(let i=0;i<bins.length-1;i++){
    const length=Math.min(step,left.length-i*step);
    bins[i]=Math.min(1,Math.sqrt(bins[i]/(2*length))*(dialogue?36:24));
  }
  for(let i=bins.length-2;i>=0;i--)bins[i]=Math.max(bins[i],bins[i+1]-attack);
  for(let i=1;i<bins.length;i++)bins[i]=Math.max(bins[i],bins[i-1]-release);
  // The interpolation guard is not a silent frame after the last sample.
  bins[bins.length-1]=bins[bins.length-2];
  return bins;
}

type Stereo=Pick<AudioBuffer,'getChannelData'|'length'|'sampleRate'|'numberOfChannels'>;
export async function overlaySounds(mix:Stereo,shots:readonly Shot[],voice:boolean,signal:AbortSignal){
  signal.throwIfAborted();
  const events=soundTimeline(shots);
  if(!events.length)return;
  if(mix.numberOfChannels!==2||mix.sampleRate!==rate||mix.length!==shots.reduce((n,s)=>n+s.frames*stride,0))throw Error(invalid);
  const a=mix.getChannelData(0),b=mix.getChannelData(1);
  const dialogue=voice&&shots.some(shot=>shot.line?.file);
  const reduction=dialogue?.84:.68;
  const curve=voice?voicePriority(a,b,dialogue):undefined;
  const step=rate/100;
  let work=0;
  for(const {cue,frames,offset} of events){
    signal.throwIfAborted();
    const {samples,left,right}=renderSound(cue,frames);
    for(let i=0;i<samples.length;i++){
      const n=offset+i;
      let v=samples[i];
      if(curve){
        const index=Math.floor(n/step),f=n%step/step;
        v*=1-reduction*((1-f)*curve[index]+f*curve[index+1]);
      }
      a[n]+=v*left;b[n]+=v*right;
    }
    work+=samples.length;
    if(work>=rate){
      work=0;
      await new Promise<void>(ok=>setTimeout(ok,0));
    }
  }
  signal.throwIfAborted();
  let peak=0;
  for(let i=0;i<a.length;i++)peak=Math.max(peak,Math.abs(a[i]),Math.abs(b[i]));
  if(!Number.isFinite(peak)||peak<.0005)throw Error(invalid);
  if(peak>.88){
    const factor=.88/peak;
    for(let i=0;i<a.length;i++){a[i]*=factor;b[i]*=factor;}
  }
}
