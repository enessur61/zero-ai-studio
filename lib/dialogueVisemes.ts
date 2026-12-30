/** German orthographic mouth-shape estimate on the verified role-turn clock.
 * NOT phoneme recognition, forced alignment or neural lip synchronization.
 * Actual PCM amplitude gates the opening. No model or extra media is needed. */
export interface DialogueMouthShape { width: number; opening: number }
type Unit = readonly [width: number, opening: number, weight: number];
export interface DialogueVisemeTrack {
  readonly units: readonly Unit[];
  readonly ends: readonly number[];
  readonly total: number;
  readonly breaks: readonly number[];
}
const closed: Unit = [1, 0, .65];
const relaxed: Unit = [1, .32, .75];
const open: Unit = [1.05, 1, 1.35];
const spread: Unit = [1.35, .48, 1.2];
const rounded: Unit = [.65, .82, 1.25];
const narrow: Unit = [.52, .45, 1.15];
const teeth: Unit = [1.15, .16, .75];
const sh: Unit = [.72, .38, 1];
const pause: Unit = [1, 0, .22];
const units: Record<string, Unit> = {
  a:open, ä:[1.2,.72,1.3], e:spread, i:[1.4,.28,1.1], o:rounded, ö:[.73,.54,1.15], u:narrow, ü:[.55,.29,1.15], y:spread,
  m:closed,p:closed,b:closed,f:teeth,v:teeth,w:teeth,s:teeth,ß:teeth,z:teeth,
  sch:sh,tsch:sh,ch:[1.1,.35,1],ie:[1.4,.28,1.6],ph:teeth,pf:teeth,ng:relaxed,ck:relaxed,
};
const pairs: Record<string, readonly Unit[]> = { ei:[open,spread],ai:[open,spread],au:[open,narrow],eu:[rounded,spread],äu:[rounded,spread],qu:[relaxed,narrow] };
const tokens = /tsch|sch|ch|ie|ph|pf|ng|ck|ei|ai|au|eu|äu|qu|[a-zäöüß]|[\s\p{P}]+/gu;
export function compileDialogueVisemes(text: string): DialogueVisemeTrack | undefined {
  if (typeof text !== 'string' || text.length > 420 || !text.trim()) return undefined;
  const normalized = text.normalize('NFC').toLocaleLowerCase('de-DE');
  // Do not guess pronunciation of numbers, emoji, other alphabets or symbols.
  if (!/^[a-zäöüß\s\p{P}]+$/u.test(normalized) || !/[a-zäöüß]/u.test(normalized)) return undefined;
  const result: Unit[] = [];
  const boundaries: number[] = [];
  for (const token of normalized.match(tokens) ?? []) {
    if (/^[\s\p{P}]+$/u.test(token)) {
      if (result.length) {
        if (/[.,;:!?…]/u.test(token)) boundaries.push(result.length);
        result.push(pause);
      }
      continue;
    }
    if (pairs[token]) result.push(...pairs[token]);
    else result.push(units[token] ?? relaxed);
  }
  if (result.at(-1) === pause) result.pop();
  if (!result.length || result.length > 420) return undefined;
  let total = 0;
  const ends = result.map(unit => total += unit[2]);
  const breaks=boundaries.filter(i=>i<result.length).map(i=>(ends[i]-.5*pause[2])/total);
  return { units: result, ends, total, breaks };
}

/** Project estimated mouth forms onto audible frames of the same verified
 * turn. Only matching internal pauses can anchor a punctuation boundary.
 * The body, captions and camera retain their original presentation clock. */
export function dialogueArticulation(tracks:readonly (DialogueVisemeTrack|undefined)[],
  frames:Float32Array, labels:Int16Array, fps:number):Float32Array|undefined {
  if (!tracks.length || tracks.length>12 || !tracks.some(Boolean) || !Number.isInteger(fps) ||
      fps<1 || fps>60 || frames.length!==labels.length || !frames.length || frames.length>5401) return;
  const voiced=tracks.map(()=>[] as number[]);
  let prior=-1;
  for(let f=0;f<frames.length;f++){
    const turn=labels[f];
    if(!Number.isFinite(frames[f]) || frames[f]<0 || frames[f]>1) return;
    if(turn===-1 && frames[f]===0)continue;
    if(turn<0 || turn>=tracks.length || turn<prior)return;
    prior=turn;
    if(frames[f]>0 && tracks[turn])voiced[turn].push(f);
  }
  const progress=new Float32Array(frames.length);
  const silence=Math.max(2,Math.ceil(fps*.125));
  for(const [turn,active] of voiced.entries()){
    const track=tracks[turn];
    if(!track || !active.length)continue;
    const cuts:number[]=[];
    for(let i=1;i<active.length;i++){
      const start=active[i-1]+1,end=active[i];
      // An unknown WSOLA overlap is not positive evidence of silence.
      if(end-start>=silence && labels.subarray(start,end).every(label=>label===turn))cuts.push(i);
    }
    const useCuts=cuts.length===track.breaks.length &&
      cuts.every((n,i)=>Math.abs(n/active.length-track.breaks[i])<=.20);
    // Disagreement means there is no reliable phrase pairing. Quiet frames
    // still consume no text, including padding before or after a take.
    const positions=useCuts?[...track.breaks,1]:[1];
    const indices=useCuts?[...cuts,active.length]:[active.length];
    let from=0,begin=0;
    for(const [i,to] of indices.entries()){
      const end=positions[i];
      for(let j=from;j<to;j++)progress[active[j]]=begin+(end-begin)*(j-from+.5)/(to-from);
      from=to;begin=end;
    }
  }
  return progress;
}
const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** Interpolate near the next grapheme shape; keep PCM silence exactly closed. */
export function dialogueVisemeAt(track: DialogueVisemeTrack | undefined, progress: number, amplitude: number): DialogueMouthShape | undefined {
  if (!track || !Number.isFinite(progress) || !Number.isFinite(amplitude)) return undefined;
  const gain = clamp(amplitude);
  if (gain === 0) return {width:1,opening:0};
  const time = clamp(progress) * track.total;
  let lo=0, hi=track.ends.length-1;
  while (lo<hi) { const mid=(lo+hi)>>1; if (time<track.ends[mid]) hi=mid; else lo=mid+1; }
  const from = track.units[lo], to = track.units[lo+1] ?? from;
  const phase = clamp((time-(track.ends[lo]-from[2]))/from[2]);
  const x = clamp((phase-.72)/.28), blend=x*x*(3-2*x);
  return {width:from[0]+(to[0]-from[0])*blend,opening:gain*(from[1]+(to[1]-from[1])*blend)};
}
/** Authored phoneme tracks retain precedence, even if malformed. Only the
 * actual speaking actor may receive the automatic local mouth estimate. */
export function automaticDialogueMouth(actorId: string | undefined, action: string | null, context: string, voice?: {speakerId:string;mouthShape?:DialogueMouthShape}): DialogueMouthShape | undefined {
  if (!actorId || action!=='speak' || voice?.speakerId!==actorId || /Phonemspur:/iu.test(context)) return undefined;
  const shape=voice.mouthShape;
  return shape && Number.isFinite(shape.width) && shape.width>=.5 && shape.width<=1.4 && Number.isFinite(shape.opening) && shape.opening>=0 && shape.opening<=1 ? shape : undefined;
}
