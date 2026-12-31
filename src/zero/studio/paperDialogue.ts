import {MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {MAX_VIDEO_EXPORT_BYTES} from '../../../lib/videoValidation.ts';
import {MAX_SPOKEN_FRAME_SECONDS} from '../evolution/exportReadiness.ts';
import {frameLimit,fps} from './celAnimation.ts';
import {rate} from './celCutAudio.ts';
import {readableLine,type ClipLine} from './celLines.ts';
import {readSounds,type SoundCue} from './celFoley.ts';
import {animeSounds,initialAnime,coats,hairColours,expressions,lights,mouthGuide,correctedGuide,readTweaks,type Tweak} from './paperPerformance.ts';

export const locations={quay:'Hafen',train:'Im Küstenzug'};
export const framings={auto:'Automatisch',pair:'Beide im Bild',reverse:'Über die Schulter',close:'Nahaufnahme',
  reply:'Reaktion',tear:'Auge · Träne',harbour:'Hafen',lamp:'Signallampe',paper:'Papierkranich',letter:'Briefe in der Kiste',offer:'Umschlag überreichen',fold:'Faltbrief weitergeben',note:'Brief lesen',crossing:'Zug auf der Brücke',run:'Anlauf · 2,5 s',leap:'Sprung · 3,5 s'};
export const lengths={0:'Automatisch',15:'15 Sekunden',30:'30 Sekunden',60:'60 Sekunden',80:'80 Sekunden',120:'120 Sekunden'};
export const moods={auto:'Aus dem Text',...expressions};
export const drafts={m3:'M3',f3:'F3',m1:'M1',f1:'F1',m2:'M2',f2:'F2'};
export type Draft=keyof typeof drafts;
export const portraits={jacket:'Kurzes Haar · Mantel',hood:'Langes Haar · Kapuze'};
export const breaks={4:'Kurz',8:'Normal',18:'Nachdenklich'};
export const lead=4;
export const invalidDialogue='Das Dialogbuch ist unvollständig oder ungültig.';
export type Actor={name:string;voice?:Draft;look:keyof typeof portraits;coat:keyof typeof coats;hair:keyof typeof hairColours};
export type Track={file:File;clock?:Uint8Array;tweaks?:readonly Tweak[];draft?:{voice:Draft;mood:keyof typeof expressions};digest:string;samples:number;mouth:ReturnType<typeof mouthGuide>};
export type Line={actor:0|1;text:string;camera:keyof typeof framings;mood:keyof typeof moods;pause:keyof typeof breaks;track?:Track;alternatives?:Track[]};
export const lineRecordingLimit=3;
export const lineRecordings=(line:Line)=>[...(line.track?[line.track]:[]),...(line.alternatives??[])];

export function attachDialogueTrack(line:Line,track:Track|undefined,activate:boolean):Line{
  const recordings=lineRecordings(line);
  if(!activate&&track&&recordings.some(item=>item.digest===track.digest)){
    throw Error('Diese Aufnahme ist bereits an der Zeile gespeichert.');
  }
  const selected=activate&&track?recordings.find(item=>item.digest===track.digest)??track:
    activate?undefined:line.track;
  const retained=recordings.filter(item=>item.digest!==selected?.digest);
  if(!activate&&track)retained.push(track);
  if(retained.length+Number(Boolean(selected))>lineRecordingLimit){
    throw Error('Diese Zeile enthält bereits drei Aufnahmen. Entferne eine Alternative oder speichere eine neue Fassung.');
  }
  const next={...line};
  if(selected)next.track=selected;
  else delete next.track;
  if(retained.length)next.alternatives=retained;
  else delete next.alternatives;
  return next;
}
export type Credits={title:string;series:string;episode:number;season?:number};
export type Script={setting?:keyof typeof locations;credits?:Credits;target?:keyof typeof lengths;rain?:boolean;cast:[Actor,Actor];lines:Line[];light:keyof typeof lights;hd:boolean;captions:boolean;sound:boolean};
export const exampleText='Jaro: Bitte, lass das Licht noch an.\nIda: Wie lange denn?\nJaro: Eine Minute. Ich hab es gleich.';
const initial:[Actor,Actor]=[
  {name:'Jaro',look:'jacket',coat:'indigo',hair:'auburn'},
  {name:'Ida',look:'hood',coat:'amber',hair:'ink'},
];
const known=(o:object,v:unknown)=>typeof v==='string'&&Object.hasOwn(o,v);
const norm=(s:string)=>s.normalize('NFC').toLocaleLowerCase('de');
export function rehearsalVoice(a:Actor,i:number):Draft{
  return a.voice??(i===0?'m3':'f3');
}
export function draftFields(t:Track['draft']){
  if(t===undefined)return {};
  if(!t||!known(drafts,t.voice)||!known(expressions,t.mood))throw Error(invalidDialogue);
  return {draft:{voice:t.voice,mood:t.mood}};
}
export function actorFields(a:Actor){
  if(!a||a.voice!==undefined&&!known(drafts,a.voice)||!readableLine(a.name,36)||a.name.includes(':')||!known(portraits,a.look)||
    !known(coats,a.coat)||!known(hairColours,a.hair))throw Error('Prüfe Namen, Haare und Kleidung der beiden Rollen.');
  return {name:a.name,look:a.look,coat:a.coat,hair:a.hair,...(a.voice?{voice:a.voice}:{})};
}
export function lineSettings(l:Line){
  if(!l||l.actor!==0&&l.actor!==1||!readableLine(l.text,132)||!known(framings,l.camera)||!known(moods,l.mood)||
    !Number.isInteger(l.pause)||!Object.hasOwn(breaks,l.pause))throw Error('Jede Zeile braucht eine Rolle und 1 bis 132 Zeichen Text.');
  return {actor:l.actor,text:l.text,camera:l.camera,mood:l.mood,pause:l.pause};
}
export function lineText(book:Script){
  return book.lines.map(l=>book.cast[l.actor].name+': '+l.text).join('\n');
}

/** Keep an existing assignment only for the same speaker, exact words and
 * occurrence. Reordering two lines never swaps their actors or recordings. */
export function scriptFromText(raw:string,old?:Script):Script{
  if(typeof raw!=='string'||raw.length>24000)throw Error('Der Dialog ist zu lang.');
  const rows=raw.split(/\r\n?|\n/).map(x=>x.trim()).filter(Boolean);
  if(!rows.length||rows.length>MAX_VIDEO_SCENES)throw Error('Bitte 1 bis '+MAX_VIDEO_SCENES+' Dialogzeilen eingeben.');
  const cast=(old?.cast??initial).map(a=>({...a})) as Script['cast'];
  const names:string[]=[];
  const data=rows.map((row,i)=>{
    const at=row.indexOf(':'),name=row.slice(0,at).trim(),text=row.slice(at+1).trim();
    if(at<1||!readableLine(name,36)||!readableLine(text,132))throw Error('Zeile '+(i+1)+' · Schreibe den Namen, einen Doppelpunkt und bis zu 132 Zeichen Text.');
    if(!names.some(n=>norm(n)===norm(name)))names.push(name);
    if(names.length>2)throw Error('Pro Szene sind zwei Rollen möglich. Weitere Szenen kannst du im Schnitt verbinden.');
    return {name,text};
  });
  const slots=[0,1] as const;
  const taken=new Set<number>();
  const assignment=new Map<string,0|1>();
  for(const name of names){
    const same=slots.find(n=>norm(cast[n].name)===norm(name));
    if(same!==undefined){taken.add(same);assignment.set(norm(name),same);}
  }
  for(const name of names){
    const index=assignment.get(norm(name))??slots.find(n=>!taken.has(n))!;
    taken.add(index);assignment.set(norm(name),index);cast[index].name=name;
  }
  const remaining=old?.lines.slice()??[];
  const lines=data.map(({name,text}):Line=>{
    const actor=assignment.get(norm(name))!;
    const i=remaining.findIndex(l=>l.actor===actor&&old&&norm(old.cast[actor].name)===norm(name)&&l.text===text);
    if(i>=0)return remaining.splice(i,1)[0];
    return {actor,text,camera:'auto',mood:'auto',pause:8};
  });
  const book={light:'night' as const,hd:false,captions:true,sound:true,...old,cast,lines};
  directScript(book);
  return book;
}
export function moodFor(l:Line):keyof typeof expressions{
  if(l.mood!=='auto')return l.mood;
  const text=norm(l.text);
  if(/\?|^(warum|wer|wie|wo|was)\b/u.test(text))return 'question';
  if(/\b(angst|vorsicht|hilfe|lauf|stopp|nein|erschrocken)\b|!!/u.test(text))return 'startled';
  if(/\b(danke|endlich|geschafft|gut|gleich|daheim|sicher|zurück)\b/u.test(text))return 'relief';
  return 'resolve';
}
export function lineFrames(text:string,samples:number,pause:number){
  const per=rate/fps;
  if(!Number.isSafeInteger(samples)||samples<0||samples>frameLimit*per)throw Error('Die Aufnahme ist zu lang für einen einzelnen Satz.');
  const seconds=Array.from(text).length/(samples?21:15);
  const frames=lead+Math.max(samples?28:36,Math.ceil(seconds*fps),Math.ceil(samples/per))+pause;
  if(frames>frameLimit)throw Error('Ein Satz darf mit Vorlauf und Pause höchstens zehn Sekunden dauern. Bitte teilen oder Pause verkürzen.');
  return frames;
}
export function adjustTrack(track:Track,frame:number,pose:Tweak['pose']|'auto'):Track{
  const {tweaks=[],...rest}=track;
  if(!Number.isSafeInteger(frame)||frame<0||frame>=track.mouth.length)throw Error(invalidDialogue);
  const updated=tweaks.filter(t=>t.frame!==frame);
  if(pose!=='auto')updated.push({frame,pose});
  if(!updated.length)return rest;
  return {...rest,tweaks:readTweaks(updated.sort((a,b)=>a.frame-b.frame),track.mouth.length)};
}
export function voiceMouth(pcm:Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>,clock?:Uint8Array){
  const per=rate/fps,frames=Math.ceil(pcm.length/per);
  if(frames<1||frames>frameLimit||pcm.sampleRate!==rate||![1,2].includes(pcm.numberOfChannels))throw Error(invalidDialogue);
  const padded=Array.from({length:pcm.numberOfChannels},(_,c)=>{
    const a=pcm.getChannelData(c);
    if(a.length!==pcm.length)throw Error(invalidDialogue);
    const out=new Float32Array(frames*per);out.set(a);return out;
  });
  return mouthGuide({sampleRate:rate,length:frames*per,numberOfChannels:padded.length,getChannelData:i=>padded[i]},frames,clock);
}
export type Shot={
  index:number;start:number;frames:number;lead:number;pause:number;actor:0|1;camera:Exclude<Line['camera'],'auto'>;
  mood:keyof typeof expressions;line:ClipLine;sounds:SoundCue[];mouth:Track['mouth']|undefined;
};

export function readCredits(c:Credits):Credits{
  if(!c||!readableLine(c.title,48)||c.series!==''&&!readableLine(c.series,36)||
    !Number.isInteger(c.episode)||c.episode<1||c.episode>9999)throw Error('Titel und Folgennummer von 1 bis 9999 prüfen.');
  if(c.season!==undefined&&(!c.series||!Number.isInteger(c.season)||c.season<1||c.season>9999))throw Error('Prüfe die Staffelnummer von 1 bis 9999.');
  return {title:c.title,series:c.series,episode:c.episode,...(c.season!==undefined?{season:c.season}:{})};
}
export function timingOptions(s:Script){
  if(s.setting!==undefined&&!known(locations,s.setting)||s.target!==undefined&&(!Number.isInteger(s.target)||!Object.hasOwn(lengths,s.target))||
    s.rain!==undefined&&typeof s.rain!=='boolean')throw Error(invalidDialogue);
  return {...(s.setting?{setting:s.setting}:{}),...(s.target?{target:s.target}:{}),...(s.rain?{rain:true}:{}),
    ...(s.credits!==undefined?{credits:readCredits(s.credits)}:{})};
}

function sceneSounds(s:Script,shot:Shot){
  if(!s.sound)return [];
  const {mood,actor,index,frames,camera}=shot;
  const action=camera==='run'||camera==='leap';
  const train=camera==='crossing'||s.setting==='train'&&camera!=='lamp'&&camera!=='harbour';
  const effects:SoundCue[]=action?animeSounds({...initialAnime,shot:camera}):train?[
    {kind:'rail',frame:0,level:camera==='crossing'?32:15,pan:-12},
    {kind:'wind',frame:0,level:camera==='crossing'?18:7,pan:22},
  ]:[{kind:'water',frame:0,level:19,pan:-18},{kind:'wind',frame:0,level:13,pan:18}];
  if(s.rain)effects.push({kind:'rain',frame:0,level:22,pan:-4});
  if(action)return readSounds(effects,frames);
  if(camera==='offer'||camera==='fold'){
    for(const [t,pan] of [[.17,-40],[.49,0],[.73,37]]){
      effects.push({kind:'paper',frame:Math.round((frames-1)*t),level:pan?18:32,pan:actor&&pan?-pan:pan});
    }
  }else if(camera==='note'){
    effects.push({kind:'paper',frame:Math.round((frames-1)*.18),level:34,pan:17});
  }else if(camera==='paper'||camera==='letter'){
    effects.push({kind:'paper',frame:Math.round((frames-1)*(camera==='letter'?.23:.43)),level:41,pan:12});
  }else if(camera==='lamp'||camera==='harbour'){
    if(mood!=='relief')for(let cycle=0;cycle<frames;cycle+=64){
      for(const frame of [cycle+3,cycle+14,cycle+25])if(frame<frames)effects.push({kind:'switch',frame,level:camera==='lamp'?35:17,pan:38});
    }
  }else if(mood==='startled')effects.push({kind:'lift',frame:2,level:29,pan:actor?42:-42});
  else if(index%3===0)effects.push({kind:'drop',frame:frames-9,level:19,pan:actor?-52:52});
  return readSounds(effects,frames);
}

/** Fill a longer requested running time with pauses at shot boundaries.
 * No stretched speech, clipped words, time-warped jumps or fractional cuts. */
function fitShots(shots:Shot[],minimum:number,wanted:number){
  if(!wanted)return;
  if(wanted<minimum)throw Error('Für diese Laufzeit ist der Dialog zu lang. Wähle eine längere Folge oder „Automatisch“.');
  let extra=wanted-minimum;
  const free=shots.filter(s=>s.camera!=='run'&&s.camera!=='leap');
  while(extra>0){
    const before=extra;
    for(const shot of free){
      if(!extra)break;
      const take=Math.min(extra,frameLimit-shot.frames,shot.pause>=18?3:shot.pause>=8?2:1);
      shot.frames+=take;extra-=take;
    }
    if(extra===before)throw Error('Für diese Laufzeit fehlen Einstellungen. Ergänze weitere Zeilen oder wähle „Automatisch“.');
  }
}

export function directScript(s:Script){
  if(!s||!Array.isArray(s.cast)||s.cast.length!==2||!Array.isArray(s.lines)||s.lines.length<1||s.lines.length>MAX_VIDEO_SCENES||
    !known(lights,s.light)||![s.hd,s.captions,s.sound].every(v=>typeof v==='boolean'))throw Error(invalidDialogue);
  timingOptions(s);
  const [a,b]=[actorFields(s.cast[0]),actorFields(s.cast[1])];
  if(norm(a.name)===norm(b.name))throw Error('Gib beiden Rollen eigene Namen.');
  if(rehearsalVoice(a,0)===rehearsalVoice(b,1))throw Error('Wähle für jede Rolle eine andere Probestimme.');
  let at=0,bytes=0,recordings=0;
  const shots=Array.from(s.lines,(l,index):Shot=>{
    const {actor,text,camera,pause}=lineSettings(l);
    const mood=moodFor(l),track=l.track;
    if(l.alternatives!==undefined&&!Array.isArray(l.alternatives))throw Error(invalidDialogue);
    const takes=lineRecordings(l);
    if(takes.length>lineRecordingLimit||new Set(takes.map(take=>take?.digest)).size!==takes.length)throw Error(invalidDialogue);
    for(const take of takes){
      if(!(take?.file instanceof File)||take.file.size<44||take.file.size>=8_000_000||
        !Number.isSafeInteger(take.samples)||take.samples<1||take.samples>frameLimit*(rate/fps)||
        !/^[a-f0-9]{64}$/.test(take.digest)||!Array.isArray(take.mouth)||
        take.mouth.length!==Math.ceil(take.samples/(rate/fps)))throw Error(invalidDialogue);
      draftFields(take.draft);
      bytes+=take.file.size;
    }
    if(track)recordings++;
    const min=lineFrames(text,track?.samples??0,pause);
    const frames=camera==='run'?60:camera==='leap'?84:camera==='offer'||camera==='fold'||camera==='note'?Math.max(48,min):min;
    if(min>frames)throw Error('Zeile '+(index+1)+' ist zu lang für '+framings[camera]+'. Wähle einen kürzeren Satz oder eine andere Kamera.');
    if(['run','leap','paper'].includes(camera)&&!s.cast.some(a=>a.look==='hood')){
      throw Error('Für die Kurierszene braucht eine Figur die Kapuze.');
    }
    const line:ClipLine={role:s.cast[actor].name,text,offset:track?lead:0,...(track?{file:track.file}:{})};
    const start=at;
    at+=frames;
    const framing=camera!=='auto'?camera:index===0&&s.lines.length>1?'pair':
      index===s.lines.length-1||index%3===2||mood==='startled'?'close':'reverse';
    return {index,start,frames,lead,pause,actor,mood,line,camera:framing,
      sounds:[],mouth:track?correctedGuide(track.mouth,track.tweaks):undefined};
  });
  const minimum=at;
  fitShots(shots,minimum,(s.target??0)*fps);
  at=0;
  for(const shot of shots){
    shot.start=at;
    shot.pause+=shot.frames-lineFrames(shot.line.text,s.lines[shot.index].track?.samples??0,shot.pause);
    shot.sounds=sceneSounds(s,shot);
    at+=shot.frames;
  }
  if(at>fps*MAX_SPOKEN_FRAME_SECONDS)throw Error('Teile den Dialog in Abschnitte von höchstens '+MAX_SPOKEN_FRAME_SECONDS+' Sekunden.');
  if(bytes>MAX_VIDEO_EXPORT_BYTES)throw Error('Die Aufnahmen sind für den lokalen Schnitt zusammen zu groß.');
  return {minimum,frames:at,seconds:at/fps,recordings,shots};
}
export function dialoguePictureKey(book:Script,shot:Shot){
  // Only the moving view in the train follows the global picture clock.
  // Filenames and sound choices never affect the drawing.
  return JSON.stringify([book.cast.map(({name,look,coat,hair})=>[name,look,coat,hair]),book.light,book.hd,book.captions,Boolean(book.rain),
    shot.index===0?book.credits??null:null,Boolean(book.credits&&shot.index===book.lines.length-1),
    shot.actor,shot.camera,shot.mood,shot.frames,shot.lead,shot.pause,shot.line.text,shot.mouth??null,...(book.setting==='train'?[book.setting,shot.start]:shot.camera==='crossing'&&shot.mood==='relief'?[shot.index===0]:[])]);
}
