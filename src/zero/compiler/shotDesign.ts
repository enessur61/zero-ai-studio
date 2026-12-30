import type { FilmScene } from '../../types/zero.ts';
import { authoredSpeakerKey, maskAuthoredDialogueQuotes, readAuthoredDialogue, type AuthoredSceneHeading } from '../../../lib/authoredScenePlan.ts';
import { authoredTimeOfDay } from '../../../lib/stageLocation.ts';

type Design = {kind:'Figur'|'Requisite'; name:string; description:string; key:string};
const fold=authoredSpeakerKey;
function mentions(action:string,key:string){
  const words=fold(maskAuthoredDialogueQuotes(action));
  let from=0;
  while (from<words.length) {
    const i=words.indexOf(key,from);
    if(i<0)break;
    const before=words.slice(0,i),after=words.slice(i+key.length);
    if(!/[\p{L}\p{N}\p{M}’-]$/u.test(before)&&!/^[\p{L}\p{N}\p{M}’-]/u.test(after))return true;
    from=i+1;
  }
  return false;
}
function cameraFor(action:string):FilmScene['cameraMovement']{
  if(/\b(?:feststehend|statisch|regungslos|fixiert|unbeweglich|standbild|locked off|motionless)\b/iu.test(action))return 'Statisch';
  if(/\b(?:schwenk\p{L}* (?:nach )?rechts|pan right)\b/iu.test(action))return 'Schwenk Rechts';
  if(/\b(?:schwenk\p{L}* (?:nach )?links|pan left)\b/iu.test(action))return 'Schwenk Links';
  if(/\b(?:vertikaler tilt|tilt|neigt sich (?:nach )?(?:oben|unten))\b/iu.test(action))return 'Vertikaler Tilt';
  if(/\bzoom[ -]?out\b/iu.test(action))return 'Sanfter Zoom-Out';
  if(/\bzoom[ -]?in\b/iu.test(action))return 'Langsamer Zoom-In';
  // A fixed camera leaves movement to the drawings. It must not turn a held
  // shot into an automatic pan or contradict an explicitly authored camera.
  return 'Statisch';
}

/** Optional sheet shared by the device preview and the production compiler.
 * Only deliberately named characters or props are attached to a shot. Quotes,
 * substrings and similar spellings never bring an extra speaker into frame. */
export function readShotDesign(text:string,headings:readonly AuthoredSceneHeading[]){
  const header=text.slice(0,headings[0]?.start??text.length);
  if(!/^\s*(?:Figur|Requisite)\s*\[/imu.test(header))return;
  const entries:Design[]=[];
  const general:string[]=[];
  let location='';
  for(const raw of header.split(/\r?\n/u)){
    const line=raw.trim();
    if(!line)continue;
    const tag=/^(Figur|Requisite)\s*\[([^\[\]]+)\]\s*:\s*(.+)$/iu.exec(line);
    if(tag){
      const name=tag[2].normalize('NFKC').trim().replace(/\s+/gu,' '),key=fold(name);
      const kind=fold(tag[1])==='figur'?'Figur':'Requisite';
      if(!/^[\p{L}][\p{L}\p{M} .’-]{0,59}$/u.test(name)||['erzähler','narrator'].includes(key)||
          entries.some(old=>old.key===key)||tag[3].length>300||entries.length>=32)throw Error('Figuren und Requisiten brauchen eigene Namen und bis zu 300 Zeichen Beschreibung. Höchstens 32 Einträge.');
      entries.push({name,key,kind,description:tag[3]});
    }else if(/^(?:Figur|Requisite)\s*\[/iu.test(line)){
      throw Error('Nach dem Namen in eckigen Klammern fehlen der Doppelpunkt oder die Beschreibung.');
    }else if(/^Schauplatz\s*:/iu.test(line)){
      const place=line.slice(line.indexOf(':')+1).trim();
      if(location||!place||place.length>180)throw Error('Bitte einen gemeinsamen Schauplatz mit bis zu 180 Zeichen angeben.');
      location=place;
    }else general.push(line);
  }
  if(entries.filter(e=>e.kind==='Figur').length>16)throw Error('Pro Szenenplan sind höchstens 16 Figuren möglich.');
  const context=general.join(' ');
  const titleMatch=/\b(?:titel|title)\s*[:=]?\s*(?:„([^“]+)“|"([^"\n]+)"|“([^”]+)”)/iu.exec(context);
  const title=(titleMatch?.slice(1).find(Boolean)??'Film nach Szenenvorgabe').slice(0,200);
  let time=authoredTimeOfDay(location)??'Wie vorgegeben';
  const shots=headings.map((h,i)=>{
    const line=readAuthoredDialogue(h);
    const action=line?.action??h.body;
    if(!action||text.slice(h.end,headings[i+1]?.start??text.length).trim()!==h.body)throw Error('Einstellung '+h.number+' braucht eine vollständige Handlungszeile. Mehrere Angaben bitte in dieselbe Zeile schreiben.');
    if(!line && /[„“”"»«]/u.test(h.body))throw Error('Einstellung '+h.number+' enthält ein uneindeutiges Zitat. Pro Einstellung ist eine wörtliche Rede mit vorangestelltem Namen möglich.');
    const items=entries.filter(item=>mentions(action,item.key));
    const cast=items.filter(item=>item.kind==='Figur');
    const speaker=line?cast.find(item=>item.key===fold(line.speaker)):undefined;
    if(line&&!speaker)throw Error('Für '+line.speaker+' fehlt die Figurenbeschreibung vor der ersten Einstellung.');
    time=authoredTimeOfDay(action)??time;
    const designs=items.map(d=>d.name+' — '+d.description).join(' ');
    return {action,line,items,cast,speaker,time,camera:cameraFor(action),designs};
  });
  return {title,context,location,entries,shots};
}
export type ShotDesign = NonNullable<ReturnType<typeof readShotDesign>>;
