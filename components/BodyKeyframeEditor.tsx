import { CREATIVE_MOODS } from '../src/zero/intelligence/creativeCouncil.ts';
import { localMusicStyleLabel, type LocalMusicStyle } from '../lib/localMusicPlan.ts';
import { useEffect, useRef, useState } from 'react';
import type { FilmScene, StudioProject } from '../types/zero.ts';
import { authoredBodySource, BODY_CHANNELS, BODY_RANGES, compileAuthoredBodyPrompt, defaultBodyKeyframes, suggestBodyKeyframes, type BodyKeyframeDraft } from '../lib/authoredBodyKeyframes.ts';
import { drawProceduralScene } from '../lib/proceduralMotion.ts';
import { compileVisualEffects, drawVisualEffects } from '../lib/proceduralMedia.mjs';
import { TimedKeyframeEditor } from './TimedKeyframeEditor.tsx';

export function BodyKeyframeEditor({scene,project,disabled,onApply}: {
  scene:FilmScene;project:StudioProject;disabled:boolean;onApply:(draft:BodyKeyframeDraft)=>void;
}) {
  const [draft,setDraft]=useState(()=>authoredBodySource(scene.videoPrompt)?.draft??defaultBodyKeyframes());
  const [position,setPosition]=useState(50);
  const [opened,setOpened]=useState(false);
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const [previewError,setPreviewError]=useState('');
  const [mood,setMood]=useState<LocalMusicStyle>('calm');
  const [suggestionError,setSuggestionError]=useState('');
  let prompt='',problem='';
  try { prompt=compileAuthoredBodyPrompt(scene,project,draft); }
  catch(error) { problem=error instanceof Error?error.message:'Keyframe-Regie ungültig.'; }
  useEffect(()=>{
    const canvas=canvasRef.current;if(!opened||!canvas||!prompt)return;
    try {
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Lokale Canvas-Vorschau nicht verfügbar.');
      const width=canvas.width,height=canvas.height,progress=position/100;
      drawProceduralScene({ctx,width,height,progress,title:scene.title,location:scene.location,timeOfDay:scene.timeOfDay,
        sceneContext:[scene.imagePrompt,prompt].join(' '),sceneIndex:scene.index,durationSec:scene.durationSec,characterIds:scene.characterIds,
        characterKey:scene.characterIds[0],actionContext:prompt,sceneText:scene.subtitleText||scene.narrationText});
      drawVisualEffects(ctx,width,height,progress,scene.durationSec,compileVisualEffects(prompt,scene.index));
      setPreviewError('');
    } catch {setPreviewError('Vorschau konnte nicht gerendert werden.');}
  },[opened,prompt,position,scene]);
  return <details onToggle={event=>setOpened(event.currentTarget.open)} className="space-y-2 rounded-lg border border-white/10 p-2">
    <summary className="cursor-pointer text-xs font-semibold text-slate-200">Lokale Figuren-Keyframes bearbeiten</summary>
    {opened&&<>
      <p className="text-[10px] text-slate-400">Eigene Körper-Offsets für die vorhandene lokale Figur. X seitlich, Y aufwärts, Z Tiefe (3D). Keine neuronale Animation. Vorschau ohne Ton.</p>
      <div className="space-y-1 rounded-lg border border-white/10 p-2">
        <label className="block text-xs text-slate-300">Stimmungsregie<select className="zero-field min-h-[44px] w-full px-3 text-base" disabled={disabled} value={mood} onChange={event=>{setMood(event.target.value as LocalMusicStyle);setSuggestionError('');}}>{CREATIVE_MOODS.map(value=><option key={value} value={value}>{localMusicStyleLabel(value)}</option>)}</select></label>
        <button type="button" className="zero-action min-h-[44px] rounded-lg border border-white/10 px-3 text-xs text-slate-100 disabled:opacity-40" disabled={disabled} onClick={()=>{try{setDraft(suggestBodyKeyframes(scene,project,mood));setSuggestionError('');}catch(error){setSuggestionError(error instanceof Error?error.message:'Stimmungsregie nicht verfügbar.');}}}>Stimmungs-Keyframes als Entwurf</button>
        <p className="text-[10px] text-slate-400">Ersetzt nur den noch nicht übernommenen Editor-Entwurf. Stilisiert die bereits unterstützte Körperaktion; keine neue Stimme oder neuronale Bewegung.</p>
        {suggestionError&&<p role="alert" className="text-xs text-rose-300">{suggestionError}</p>}
      </div>
      <TimedKeyframeEditor keys={draft.keys} curve={draft.curve} channels={BODY_CHANNELS} ranges={BODY_RANGES} maxKeys={12} disabled={disabled} onChange={(keys,curve)=>setDraft({keys,curve})}/>
      <canvas ref={canvasRef} width={480} height={270} aria-label="Figuren-Keyframe-Vorschau" className="w-full rounded-lg bg-black" />
      <label className="block text-xs text-slate-300">Vorschau: {(position/100*scene.durationSec).toFixed(2)} s<input type="range" min={0} max={100} step={1} value={position} onChange={event=>setPosition(event.target.valueAsNumber)} className="w-full" /></label>
      {(problem||previewError)&&<p role="alert" className="text-xs text-rose-300">{problem||previewError}</p>}
      <button type="button" disabled={disabled||Boolean(problem||previewError)||!prompt||prompt===scene.videoPrompt} className="min-h-[44px] rounded-lg bg-emerald-700 px-3 text-xs text-white disabled:opacity-40" onClick={()=>onApply(draft)}>Geprüfte Körperregie übernehmen</button>
      <p className="text-[10px] text-slate-400">Erst bei Übernahme wird die vorhandene Timeline-Speicherung genutzt. Archivschutz und Projektversion werden erneut geprüft.</p>
    </>}
  </details>;
}
