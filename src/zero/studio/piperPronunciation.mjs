// German voice pins match the existing CC0 release in piper-worker/voice_assets.py.
// Model files stay outside the web root and source archives.
export const piperConfigDigest = 'd5909431612ff35daa899ed89c26fffa0de037a64559a9e4aecd80c7fddb9c41';
export const piperModelDigest = '3fb6d89734bba7b995e398955722a1aae8ccd237bf64ed67f5256f79300fb62f';

export function piperLine(text) {
  return typeof text === 'string' && text.trim().length > 0 && text.length <= 420 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\uD800-\uDFFF]|\[\[|\]\]/u.test(text) &&
    /[\p{L}\d]/u.test(text);
}

// The CC0 checkpoint learned decomposed Unicode code points. In particular,
// German ich ends with c + combining cedilla, and ei is two vowel symbols.
export function piperSymbols(text, ipa, map) {
  if (!piperLine(text) || typeof ipa !== 'string' || ipa.length > 4096) throw Error('Aussprache fehlt.');
  const phrases = ipa.trim().split(/\n+/u).map(part => part.replaceAll('_','')
    .trim().replace(/\s+/gu,' ').normalize('NFD')).filter(Boolean);
  if (!phrases.length || phrases.some(s => !/\p{L}/u.test(s))) throw Error('Aussprache enthält keine Laute.');
  const stops = Array.from(text.matchAll(/[.!?;:,…]+(?=\s|$|[„“”»«"’])/gu), m=>m[0][0]);
  const codes = [];
  for (const [index, phrase] of phrases.entries()) {
    const last = index === phrases.length-1;
    const mark = last ? /[.!?;:,…]+[„“”»«"’\s]*$/u.exec(text)?.[0][0] ?? '.'
      : stops[index] ?? ',';
    if (index) codes.push(' ');
    codes.push(...phrase, mark === '…' ? '.' : mark);
  }
  if (codes.length > 800 || !codes.some(c=>/\p{L}/u.test(c))) throw Error('Zu lange Lautfolge.');
  const ids = [1,0], labels = ['^','_'];
  for (const letter of codes) {
    const value = map[letter];
    if (!Array.isArray(value) || value.length!==1 || !Number.isInteger(value[0]) ||
        value[0]<3 || value[0]>=256) throw Error('Nicht unterstützter Laut.');
    ids.push(value[0],0);
    labels.push(letter,'_');
  }
  return { ids:[...ids,2], labels:[...labels,'$'] };
}

function shape(c) {
  if ('^$.,:;!?'.includes(c)) return 0;
  if ('mpbɱ'.includes(c)) return 1;
  if ('fvwszçcθð'.includes(c)) return 2;
  if ('iɪeje'.includes(c)) return 3;
  if ('aɑæɐɛ'.includes(c)) return 4;
  if ('oɔɒœ'.includes(c)) return 5;
  if ('uʊyʏø'.includes(c)) return 6;
  if ('ʃʒ'.includes(c)) return 7;
  if (/[\p{M}ːˑˈˌ_ ʰʲ]/u.test(c)) return null;
  return 8;
}

// These are predictions of the same VITS inference which emitted the PCM.
// Assign blanks and prosodic modifiers equally to adjacent shapes. The
// resulting sample boundaries use half of the 256-sample synthesis hop.
export function durationCues(labels, durations, samples) {
  if (!Array.isArray(labels) || !labels.length || labels.length>1603 ||
      labels[0]!=='^' || labels.at(-1)!=='$' || durations?.length!==labels.length ||
      !Number.isInteger(samples) || samples<512 || samples>22050*45) throw Error('Lautdauer fehlt.');
  let at=0, previousEnd=0;
  const cues=[];
  for (let i=0;i<labels.length;i++) {
    const steps=durations[i], kind=shape(labels[i]);
    if (!Number.isSafeInteger(steps) || steps<0 || steps>4096) throw Error('Ungültige Lautdauer.');
    const end=at+steps*256;
    if (steps && kind!==null) {
      const previous=cues.at(-1);
      if (previous && previous[1]===kind) previous[0]=end;
      else {
        if (previous) previous[0]=(previousEnd+at)/2;
        cues.push([end,kind]);
      }
      previousEnd=end;
    }
    at=end;
  }
  if (at!==samples || !cues.some(([,code])=>code!==0)) throw Error('Lautzeiten passen nicht zur Aufnahme.');
  cues.at(-1)[0]=samples;
  return cues;
}
