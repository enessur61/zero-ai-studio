import { useState } from 'react';
import { insertKeyframe, KEYFRAME_CURVES, type KeyframeCurve, type Keyframes, type KeyframeRange } from '../lib/creativeKeyframes.mjs';

const btn='zero-action min-h-[44px] rounded-lg border border-white/10 bg-white/[0.06] px-3 text-xs text-white disabled:opacity-40';
/** Shared authoring surface: selects and edits exact keys, never redistributes them. */
export function TimedKeyframeEditor({keys,curve,channels,ranges,maxKeys,onChange,disabled=false}: {
  keys:Keyframes;curve:KeyframeCurve;channels:readonly string[];ranges:readonly KeyframeRange[];maxKeys:number;
  onChange:(keys:Keyframes,curve:KeyframeCurve)=>void;disabled?:boolean;
}) {
  const [selected,setSelected]=useState(0);
  const index=Math.min(selected,keys.length-1), row=keys[index];
  const first=index===0,last=index===keys.length-1;
  const insert=keys.length<maxKeys && keys.some((key,i)=>i>0&&key[0]-keys[i-1][0]>1);
  function update(channel:number,value:number) {
    if (!Number.isSafeInteger(value)) return;
    onChange(keys.map((key,i)=>i===index?key.map((v,j)=>j===channel?value:v):key),curve);
  }
  return <fieldset disabled={disabled} className="space-y-2 rounded-lg border border-white/10 p-2 disabled:opacity-50">
    <div className="flex flex-wrap gap-1" aria-label="Keyframe-Zeitpunkte">
      {keys.map((key,i)=><button type="button" className={btn} aria-pressed={i===index} key={key[0]} onClick={()=>setSelected(i)}>{i===index?'● ':''}{key[0]} %</button>)}
      <button type="button" className={btn} disabled={!insert} onClick={()=>{const next=insertKeyframe(keys,ranges,curve,maxKeys);if(next){const added=next.findIndex(row=>!keys.some(key=>key[0]===row[0]));setSelected(added);onChange(next,curve);}}}>+ Keyframe</button>
      <button type="button" className={btn} disabled={first||last} onClick={()=>{onChange(keys.filter((_,i)=>i!==index),curve);setSelected(Math.max(0,index-1));}}>Keyframe entfernen</button>
    </div>
    <label className="block text-xs text-slate-300">Interpolation
      <select className="zero-field min-h-[44px] w-full px-3" value={curve} onChange={event=>onChange(keys,event.target.value as KeyframeCurve)}>
        {KEYFRAME_CURVES.map(name=><option key={name}>{name}</option>)}
      </select>
    </label>
    <label className="block text-xs text-slate-300">Zeitpunkt: {row[0]} %
      <input type="range" className="w-full" min={first?0:keys[index-1][0]+1} max={last?100:keys[index+1][0]-1} step={1} value={row[0]} disabled={first||last} onChange={event=>update(0,event.target.valueAsNumber)} />
    </label>
    <div className="grid grid-cols-2 gap-2">
      {channels.map((name,i)=><label key={name} className="min-w-0 text-xs text-slate-300">{name}: {row[i+1]}
        <input type="range" className="w-full" min={ranges[i][0]} max={ranges[i][1]} step={1} value={row[i+1]} onChange={event=>update(i+1,event.target.valueAsNumber)} />
      </label>)}
    </div>
    <p className="text-[10px] text-slate-400">2–{maxKeys} Zeitpunkte. Start und Ende sind fest. Abprall ist eine stilisierte Bewegungskurve.</p>
  </fieldset>;
}
