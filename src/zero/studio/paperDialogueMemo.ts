import {audioBufferToWavBytes} from '../../../lib/localAudioSynth.ts';
import {MAX_SPOKEN_FRAME_SECONDS} from '../evolution/exportReadiness.ts';
import {decodeCutVoice,rate} from './celCutAudio.ts';
import {attachDialogueTrack,directScript,lineFrames,type Script} from './paperDialogue.ts';
import {dialogueRecording} from './paperDialogueProject.ts';

export const pauses={450:'0,45 Sekunden',700:'0,7 Sekunden',1000:'1 Sekunde',1500:'1,5 Sekunden'};
export type Separation=keyof typeof pauses;
export type Selection='both'|'first'|'second';
type Pcm=Pick<AudioBuffer,'sampleRate'|'numberOfChannels'|'length'|'getChannelData'>;
const bad='Die Sprachmemo ist nicht lesbar.';
const step=rate/100;

export function memoLines(book:Script,selection:Selection){
  if(!['both','first','second'].includes(selection))throw Error(bad);
  return book.lines.flatMap((l,i)=>selection==='both'||l.actor===(selection==='first'?0:1)?[i]:[]);
}

// Detect quiet runs at 10 ms resolution. Use the strongest channel, not a
// mono sum that could cancel opposite-polarity voices. Pauses are divided
// at their centre. Even lead-in, room noise and tail are kept exactly once.
export function splitMemo(pcm:Pcm,separation:Separation){
  if(!Number.isInteger(separation)||!Object.hasOwn(pauses,separation)||pcm.sampleRate!==rate||
    !Number.isInteger(pcm.length)||pcm.length<1||pcm.length>MAX_SPOKEN_FRAME_SECONDS*rate||
    ![1,2].includes(pcm.numberOfChannels))throw Error(bad);
  const energy=new Float64Array(Math.ceil(pcm.length/step));
  for(let c=0;c<pcm.numberOfChannels;c++){
    const channel=pcm.getChannelData(c);
    if(channel.length!==pcm.length)throw Error(bad);
    for(let i=0;i<energy.length;i++){
      const a=i*step,b=Math.min(pcm.length,a+step);
      let sum=0,square=0;
      for(let j=a;j<b;j++){
        const v=channel[j];
        sum+=v;square+=v*v;
      }
      const rms=Math.sqrt(Math.max(0,square/(b-a)-(sum/(b-a))**2));
      if(!Number.isFinite(rms))throw Error(bad);
      energy[i]=Math.max(energy[i],rms);
    }
  }
  const sorted=energy.slice().sort(),peak=sorted[sorted.length-1];
  if(peak<.0005)throw Error('Keine deutliche Stimme in der Sprachmemo gefunden.');
  const floor=sorted[Math.floor(.12*sorted.length)];
  const threshold=Math.max(.00025,Math.min(.008,peak*.05,Math.max(floor*2.7,peak*.012)));
  const cuts=[0];
  let previous=-1,active=0;
  for(let i=0;i<energy.length;i++){
    if(energy[i]<=threshold)continue;
    if(previous>=0&&(i-previous-1)*10>=separation){
      if(active<7)throw Error('Sehr kurzer Laut zwischen den Pausen. Prüfe die Aufnahme oder wähle eine längere Pause.');
      cuts.push(Math.floor((i+previous+1)*step/2));
      active=0;
    }
    active++;
    previous=i;
  }
  if(active<7)throw Error('Am Ende der Sprachmemo fehlt ein deutlicher Satz.');
  cuts.push(pcm.length);
  return cuts.slice(1).map((end,i)=>({start:cuts[i],end}));
}

export type MemoPart={index:number;start:number;end:number};
export async function planMemo(book:Script,file:File,selection:Selection,separation:Separation,
  signal:AbortSignal,progress:(value:number,label:string)=>void){
  signal.throwIfAborted();
  directScript(book);
  const order=memoLines(book,selection);
  if(order.length<2)throw Error('Wähle mindestens zwei Zeilen oder füge die Aufnahme direkt an der Zeile ein.');
  progress(1,'Sprachmemo lesen');
  const pcm=await decodeCutVoice(file,signal);
  signal.throwIfAborted();
  const spans=splitMemo(pcm,separation);
  if(spans.length!==order.length){
    const proposal=spans.length>order.length?'eine längere':'eine kürzere';
    throw Error(spans.length+' Abschnitte für '+order.length+' Zeilen erkannt. Prüfe die Reihenfolge oder wähle '+proposal+' Pause.');
  }
  const lines=book.lines.slice();
  const parts:MemoPart[]=[];
  let replaced=0;
  for(const [i,index] of order.entries()){
    signal.throwIfAborted();
    const line=lines[index],{start,end}=spans[i];
    try{lineFrames(line.text,end-start,line.pause);}
    catch{throw Error('Satz für Zeile '+(index+1)+' ist zu lang. Bitte kürzer einsprechen.');}
    progress(Math.round(5+90*i/order.length),'Stimmabschnitt '+(i+1)+' von '+order.length+' prüfen');
    const data=audioBufferToWavBytes({numberOfChannels:pcm.numberOfChannels,sampleRate:rate,
      length:end-start,getChannelData:c=>pcm.getChannelData(c).subarray(start,end)});
    const track=await dialogueRecording(new File([data],'Satz.wav',{type:'audio/wav'}),signal);
    if(track.samples!==end-start)throw Error(bad);
    if(line.track)replaced++;
    lines[index]=attachDialogueTrack(line,track,true);
    parts.push({index,start,end});
  }
  signal.throwIfAborted();
  const next={...book,lines};
  directScript(next);
  return {book:next,parts,replaced};
}
