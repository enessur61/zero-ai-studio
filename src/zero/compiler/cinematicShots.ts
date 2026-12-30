import { readNumberedFilmScenes, resolveAuthoredSceneTimings, maskAuthoredDialogueQuotes } from '../../../lib/authoredScenePlan.ts';
import { filmStyleDraftPolicy, leadingFilmStyleDirections, readFilmStyleChoices, type FilmStyleId } from '../../../lib/filmStyleIntent.ts';
import { requestsCinematicQuality, resolveProductionSpecification, type ProductionSpecification } from '../../../lib/productionSpecification.ts';
import { LTX_PROMPT_MAX_CHARS } from '../core/mediaContracts.ts';
import { detectLocalFilmIntent, hasPositiveFilmInstruction } from '../intelligence/goalRouter.ts';
import { readShotDesign } from './shotDesign.ts';
import { isDataFilmIdea } from '../../../lib/dataFilm.mjs';

export const filmStyleNames:Record<FilmStyleId,string>={
  'live-action':'Realfilm', 'photoreal-cgi':'Fotorealistisches CGI', anime:'Japanischer Anime',
  cartoon:'Zeichentrick', '3d-cgi':'3D-Animation', 'hybrid-2d-3d':'2D/3D-Hybrid',
  'stop-motion':'Stop-Motion', claymation:'Claymation', puppet:'Puppentrick',
  'live-action-animation':'Realfilm mit Animation',rotoscope:'Rotoskopie','motion-capture':'Motion Capture',
  documentary:'Dokumentarfilm',machinima:'Machinima',experimental:'Experimentalfilm',
};

const drawings={
  action:{
    name:'Action', notes:'Vor dem Antritt das Gewicht verlagern. Am entscheidenden Kontakt eine klare Silhouette zeichnen. Stoff und Haare folgen zeitversetzt.',
    motion:'Draw anticipation, acceleration and contact as distinct key poses. Keep weight over planted feet. Let hair and fabric settle after the body.',
  },
  speech:{
    name:'Dialog', notes:'Die Blickachse beibehalten. Eine kleine Reaktion der Augen führt die Bewegung an. Die Zuhörenden reagieren ohne mitzusprechen.',
    motion:'Keep the eyeline and screen side stable. Lead the response with the eyes. Separate listener reactions from the speaker’s mouth shapes.',
  },
  reaction:{
    name:'Reaktion', notes:'Die Änderung im Blick zuerst zeigen. Kurz auf dem Gesicht verweilen, dann Atmung und Haltung nachziehen lassen.',
    motion:'Let the eyes react first, hold the new expression briefly, then let the shoulders follow. Preserve the eye design in every drawing.',
  },
  detail:{
    name:'Detail', notes:'Kontaktflächen und Finger gut lesbar halten. Bewegung und Schatten am Berührungspunkt zusammenführen.',
    motion:'Resolve contact in silhouette. Anchor contact shadows to the moving surfaces. Hold the resulting detail long enough to read.',
  },
  place:{
    name:'Ort', notes:'Vordergrund, Handlungsebene und Ferne in klaren Helligkeitswerten staffeln. Horizont und Fluchtpunkte stabil halten.',
    motion:'Establish depth with distinct near, middle and distant planes. Hold the horizon and ground perspective coherent as the scene changes.',
  },
  acting:{
    name:'Bewegung', notes:'Die Ausgangspose von der Zielpose unterscheiden. Blickrichtung, Schwerpunkt und den Anschluss der Bewegung verfolgen.',
    motion:'Connect readable key poses with deliberate spacing. Keep the line of action and screen direction clear through the final pose.',
  },
  still:{
    name:'Ruhe', notes:'Die beabsichtigte Ruhe erhalten. Linien und Schatten beim Halten der Einstellung stabil zeichnen.',
    motion:'Respect the requested stillness. Hold contours and cel shadows steady without flicker or unmotivated camera movement.',
  },
} as const;
type Beat=keyof typeof drawings;
type Shot={action:string;dialogue?:boolean;cast?:boolean;time?:string};
function visualText(raw:string){
  return maskAuthoredDialogueQuotes(raw).replace(/(^|[;\n])[ \t]*(?:Erzähler|Dialog(?:[ \t]+\[[^\[\];\r\n]{1,100}\])?|Geräusch|Ton):[^;\r\n]*/giu,'$1').normalize('NFKC');
}

function actingBeat(shot:Shot):Beat{
  const action=visualText(leadingFilmStyleDirections(shot.action).rest);
  const wants=(pattern:RegExp)=>hasPositiveFilmInstruction(action,pattern);
  if(wants(/\b(?:regungslos|unbeweglich|standbild|freeze[- ]frame|absolutely still|motionless)\b/giu) && !shot.dialogue)return 'still';
  if(wants(/\b(?:rennt|rennen|springt|springe[nt]|sprint\p{L}*|stürz\p{L}*|kämpf\p{L}*|weicht|rast|schlägt|landet|runs?|running|leaps?|jumps?|dashes|dodges|lands|fights?)\b/giu))return 'action';
  if(shot.dialogue || wants(/\b(?:flüstert|spricht|antwortet|sagt|ruft|murmelt|speaks?|whispers?|replies|shouts?)\b/giu))return 'speech';
  if(wants(/\b(?:greift|finger|berührt|detail(?:aufnahme)?|übergibt|inserts?|touches|grasps?|fingers?)\b/giu))return 'detail';
  if(wants(/\b(?:blickt|schaut|atmet|schweigt|lächelt|zögert|zittert|weint|glances?|smiles?|hesitates|breathes|tears|blinks?)\b/giu))return 'reaction';
  return wants(/\b(?:totale|panorama|horizont|landschaft|stadtansicht|skyline|establishing|landscape|wide shot)\b/giu)?'place':'acting';
}

/** Keep art direction independent of dialogue language, consent and inference.
 * A new shot gets one coherent lighting setup, not an unrelated style per cut. */
export function animeTreatment(shot:Shot,aspect:ProductionSpecification['aspectRatio']){
  const beat=actingBeat(shot),pose=drawings[beat];
  const text=visualText((shot.time??'')+' '+shot.action);
  const frame=aspect==='16:9'?'Keep key action inside a horizontal 16:9 safe area.':'Stage depth vertically inside a 9:16 safe area.';
  const light=hasPositiveFilmInstruction(text,/\b(?:nachts?|nacht|night(?:time)?|mondlicht|moonlight|mitternacht)\b/giu)
    ? 'Keep night values legible with a narrow source-lit rim.'
    :hasPositiveFilmInstruction(text,/\b(?:sonnenuntergang|abendlicht|abend|dämmerung|sunset|dusk|dawn|morgenrot)\b/giu)
      ? 'Separate the low sun from cooler fill in the shadows.'
      : 'Carry the key-light direction through every pose.';
  const art='Original Japanese 2D anime. Tapered ink lines, grouped cel shadows and painted backgrounds. '+light;
  const design=shot.cast || ['reaction','speech','action'].includes(beat)
    ? ' Lock facial proportions, hair silhouette and costume colors to the same character design.':'';
  return {beat,name:pose.name,notes:pose.notes,light,art,frame,design,
    image:art+design+' '+frame, motion:art+' '+pose.motion+design+' '+frame};
}

/** Run once on newly authored prompts. Never rewrite a saved shot. Earlier
 * canonical style prefixes, reference ordering, edits and authored action stay
 * intact. An empty prompt cannot be made valid by appending art directions. */
export function directAnimeShot<T extends {imagePrompt:string;videoPrompt:string}>(
  raw:T, style:FilmStyleId|undefined, aspect:ProductionSpecification['aspectRatio'],
  facts:Omit<Shot,'action'>,
){
  if(style!=='anime')return {scene:raw,limited:false};
  const notes=animeTreatment({...facts,action:raw.videoPrompt},aspect);
  let limited=false;
  function extend(value:string,extra:string,maximum:number){
    const {styles,rest}=leadingFilmStyleDirections(value);
    if(styles.length!==1||styles[0]!=='anime'||!/[\p{L}\p{N}]/u.test(rest)||rest.includes('Original Japanese 2D anime.'))return value;
    if(value.length+extra.length+1>maximum){limited=true;return value;}
    return value+' '+extra;
  }
  const imagePrompt=extend(raw.imagePrompt,notes.image,2048);
  // Reserve space for the mandatory continuity frame instruction, cast
  // ordering and the existing audio performance pass. Never trim motion.
  const videoPrompt=extend(raw.videoPrompt,notes.motion,LTX_PROMPT_MAX_CHARS-430);
  return {scene:{...raw,imagePrompt,videoPrompt},limited};
}

export function directorClipRequirement(idea:string,spec:ProductionSpecification):string|undefined{
  if(isDataFilmIdea(idea))return;
  const instructions=visualText(idea);
  if(detectLocalFilmIntent(instructions)==='storyboard')return;
  const explicit=/\b(?:(?:kein\p{L}*|ohne|nicht\s+(?:nur|bloß|so ein\p{L}*)|no|without)\s+(?:(?:billig\p{L}*|animiert\p{L}*|cheap|einfach\p{L}*|lokal\p{L}*)\s+){0,3}(?:storyboards?|standbild\p{L}*|diashow\p{L}*|slideshows?|billig\p{L}*\s+animation\p{L}*|billig\p{L}*\s+animiert\p{L}*\s+videos?))\b/iu;
  if(spec.styles.includes('anime'))return 'Für japanische Anime braucht ZERO bewegte KI-Szenen. Die lokale Vorschau kann die Regie vorbereiten. Es wurde kein Ersatzfilm gestartet.';
  if(requestsCinematicQuality(instructions)||explicit.test(instructions))return 'Die gewünschte Produktion braucht bewegte Szenen. Das lokale Storyboard ist nur eine Planungshilfe. Es wurde kein Ersatzfilm gestartet.';
}

/** Local pre-production. It uses the Director's numbered scenes (when given)
 * and the same motion rules sent to the model. A single premise is not an
 * authored shot list and must not be repeated as if it were eight scenes. */
export function planFilmDirection(idea:string,seconds:number){
  const text=idea.trim();
  if(!text||isDataFilmIdea(text))return;
  if(text.length>30000)throw Error('Die Filmidee darf höchstens 30.000 Zeichen enthalten.');
  const spec=resolveProductionSpecification(text,seconds);
  const needsClips=Boolean(directorClipRequirement(text,spec));
  if(!spec.styles.length&&!needsClips)return;
  const headings=readNumberedFilmScenes(text);
  const times=resolveAuthoredSceneTimings(text,spec.durationSec,10);
  const design=readShotDesign(text,headings);
  const total=times?.length??Math.max(4,Math.ceil(spec.durationSec/10));
  const anime=spec.styles.length===1 && spec.styles[0]==='anime';
  let cursor=0;
  const shots=(times??[]).map((duration,i)=>{
    const start=cursor;
    cursor+=duration;
    const layout=design?.shots[i];
    const action=layout?.action??headings[i].body;
    const dialogue=Boolean(layout?.line)||/[„“"»«]/u.test(action)&&/\b(?:sagt|spricht|antwortet|flüstert|ruft|fragt|says|speaks|asks|replies|whispers)\b/iu.test(action);
    const explicit=readFilmStyleChoices(visualText(action)).styles;
    const shotStyle=spec.styles.length===1?spec.styles[0]:explicit.length===1&&spec.styles.includes(explicit[0])?explicit[0]:undefined;
    return {start,duration,action,design:layout,style:shotStyle,treatment:shotStyle==='anime'&&action?animeTreatment({action,dialogue,cast:Boolean(layout?.cast.length),time:layout?.time},spec.aspectRatio):undefined};
  });
  const styles=spec.styles.map(id=>({id,name:filmStyleNames[id],...filmStyleDraftPolicy(id)}));
  const example=anime&&!shots.length?animeTreatment({action:text},spec.aspectRatio):undefined;
  return {text,spec,styles,shots,design,example,total,needsClips,excluded:spec.excludedStyles.map(id=>filmStyleNames[id])};
}

export type FilmDirectionPlan=NonNullable<ReturnType<typeof planFilmDirection>>;
export function directionDocument(plan:FilmDirectionPlan){
  const {spec,styles,text,shots,example,total}=plan;
  const sections=[
    'ZERO AI STUDIO  /  REGIEENTWURF',
    (styles.map(s=>s.name).join(' · ')||'Zeichen- oder Filmstil offen')+' · '+spec.durationSec+' s · '+spec.aspectRatio,
    'Für die Planung. Es wurden keine Medien erzeugt.',
    'FILMIDEE',text,'GESTALTUNG',
    ...styles.map(s=>s.name+'\n'+s.blocking+'\n'+s.narration),
  ];
  if(plan.excluded.length)sections.push('AUSGESCHLOSSEN',plan.excluded.join(' · '));
  if(shots.length){
    sections.push('EINSTELLUNGEN');
    for(const [i,s] of shots.entries()){
      sections.push((i+1)+'   /   '+s.start+'–'+(s.start+s.duration)+' s\n'+(s.action||'Handlung noch offen'));
      if(s.design){
        const {designs,line,camera,time}=s.design;
        sections.push(time+' · Kamera · '+camera);
        if(designs)sections.push(designs);
        if(line)sections.push(line.speaker+' · „'+line.text+'“');
      }
      if(s.treatment)sections.push(s.treatment.name+' · '+s.treatment.notes,s.treatment.motion);
    }
  }else{
    sections.push('Der Director plant zunächst '+total+' Einstellungen. Das Drehbuch ist noch offen.');
    if(example)sections.push(example.name+' · '+example.notes,example.motion);
  }
  return sections.join('\n\n')+'\n';
}
