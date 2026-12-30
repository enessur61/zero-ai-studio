import type {DialogueResult} from '../studio/inspectDialogueMovie.ts';
import type {ContrastResult} from '../studio/dialogueContrast.ts';

const expectations={
  peak:'Kräftige Stimme · sichtbare Öffnung in mindestens einem von drei Bildern erwartet',
  pause:'Sprechpause · ruhender, geschlossener Mund erwartet',
  round:'Gerundeter Vokal · schmale Lippenform erwartet',
  spread:'Laut wie I oder E · breite Lippenform erwartet',
};

/** Present the two kinds of evidence separately. A measured energy change
 * is not a transcript, and a width measurement says nothing about depth. */
export function contrastSummary(data:Pick<DialogueResult,'comparisons'|'partnerLines'|'contrastCount'>) {
  const lines:string[]=[];
  const describe=(title:string,rows:ContrastResult[])=>{
    if(!rows.length)return;
    const matched=rows.filter(t=>t.state==='match').length;
    const unknown=rows.filter(t=>t.state==='unclear').length;
    lines.push(title+' · '+matched+' von '+rows.length+' passend, '+unknown+' unklar, '+(rows.length-matched-unknown)+' abweichend.');
  };
  const peaks=data.comparisons.filter(t=>t.kind==='peak');
  const pauses=data.comparisons.filter(t=>t.kind==='pause');
  const widths=data.comparisons.filter(t=>t.kind==='round'||t.kind==='spread');
  if(data.partnerLines){
    lines.push('Weitere Figuren mit eSpeak · '+peaks.length+' von '+data.partnerLines+' Sprechzeilen mit prüfbarer Tonspur und geplanter Nahaufnahme.');
    describe('Kräftige Stimme',peaks);
    describe('Sprechpausen',pauses);
    if(peaks.length||pauses.length)lines.push('ZERO prüft die Mundöffnung während einer kräftigen Passage und den Lippenschluss in Sprechpausen. Einzellaute dieser Stimmen bleiben ungeprüft.');
  }
  if(widths.length){
    describe('Lippenbreite bei Thorsten',widths);
    lines.push('Bei Lauten wie I und E wird ein breiter Mund erwartet, bei gerundeten Vokalen wie O und U ein schmaler.');
  }
  if(data.comparisons.length<data.contrastCount)lines.push('Stichprobe aus '+data.comparisons.length+' von '+data.contrastCount+' zusätzlichen Messstellen.');
  return lines;
}
type ReviewPoint={scene:number;line:number;frame:number;review?:string;expected:string;reason:string};
export function openFindings(data:Pick<DialogueResult,'measurements'|'comparisons'>) {
  const open:ReviewPoint[]=[];
  for(const p of data.measurements)if(!p.matched)open.push({scene:p.scene,line:p.line,frame:p.frame,review:p.review,
    expected:p.vowel?'Offener Mund erwartet':'Lippenschluss erwartet',
    reason:!p.measurement||p.measurement.shape==='unclear'?'Unklar':'Abweichung'});
  for(const p of data.comparisons)if(p.state!=='match')open.push({scene:p.scene,line:p.line,frame:p.frame,review:p.review,
    expected:expectations[p.kind],reason:p.wide?'Weite Einstellung':p.state==='different'?'Abweichung':'Unklar'});
  return open.sort((a,b)=>a.frame-b.frame);
}
