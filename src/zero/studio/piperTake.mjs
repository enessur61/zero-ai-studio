// An optional private RIFF chunk follows ordinary PCM in *new* Piper role
// takes only. The existing archive digest covers the entire recording, hence
// also its duration map. The final mix remains canonical mono PCM.
export const PIPER_ROLE_MODEL = 'Piper · Thorsten CC0 · deutsche Rolle v1';
const prefix='data:audio/wav;base64,';
const rate=22050;
function valid(cues, length) {
  if (!Array.isArray(cues) || cues.length<1 || cues.length>804 ||
      !Number.isInteger(length) || length<512 || length>rate*45 || length%256) return false;
  let previous=0, last=-1, audible=false;
  for (const cue of cues) {
    if (!Array.isArray(cue) || cue.length!==2) return false;
    const [end,code]=cue;
    if (!Number.isInteger(end) || end<=previous || end>length || end%128 ||
        !Number.isInteger(code) || code<0 || code>8 || code===last) return false;
    previous=end; last=code; audible ||= code>0;
  }
  return audible && previous===length;
}
export function encodePiperTake(samples, cues) {
  if (!(samples instanceof Float32Array) || !valid(cues,samples.length)) throw Error('Ungültige Lautspur.');
  let peak=0;
  for (const value of samples) {
    if (!Number.isFinite(value)) throw Error('Ungültiger Sprachpegel.');
    peak=Math.max(peak,Math.abs(value));
  }
  if (peak<.015) throw Error('Keine hörbare Stimme.');
  const extra=44+samples.length*2;
  const bytes=new Uint8Array(extra+8+cues.length*4);
  const view=new DataView(bytes.buffer);
  const text=(at,s)=>bytes.set(Array.from(s,c=>c.charCodeAt(0)),at);
  const word=(at,n)=>view.setUint16(at,n,true);
  const number=(at,n)=>view.setUint32(at,n,true);
  text(0,'RIFF'); number(4,bytes.length-8); text(8,'WAVEfmt '); number(16,16);
  word(20,1);word(22,1);number(24,rate);number(28,rate*2);word(32,2);word(34,16);
  text(36,'data');number(40,samples.length*2);
  for (let i=0;i<samples.length;i++) view.setInt16(44+2*i,Math.round(samples[i]*.72*32767/peak),true);
  text(extra,'zph1');number(extra+4,cues.length*4);
  for (const [i,[end,code]] of cues.entries()) {
    word(extra+8+i*4,end/128);
    word(extra+10+i*4,code);
  }
  return bytes;
}

export function readPiperTake(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length<56 || bytes.length>2*1024*1024) return;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u32=i=>view.getUint32(i,true), u16=i=>view.getUint16(i,true);
  const stamp=(at,text)=>[...text].every((c,i)=>bytes[at+i]===c.charCodeAt(0));
  const size=u32(40),extra=44+size;
  if (!stamp(0,'RIFF') || u32(4)!==bytes.length-8 || !stamp(8,'WAVEfmt ') || u32(16)!==16 ||
      u16(20)!==1 || u16(22)!==1 || u32(24)!==rate || u32(28)!==rate*2 || u16(32)!==2 || u16(34)!==16 ||
      !stamp(36,'data') || size%512 || extra+12>bytes.length || !stamp(extra,'zph1')) return;
  const n=u32(extra+4);
  if (n>804*4 || n%4 || extra+8+n!==bytes.length) return;
  const cues=[];
  for (let i=extra+8;i<bytes.length;i+=4) cues.push([u16(i)*128,u16(i+2)]);
  if (!valid(cues,size/2)) return;
  return { cues, length:size/2, sampleRate:rate, sample:i=>view.getInt16(44+2*i,true)/32768 };
}
export function piperTakeFromUrl(url) {
  if (typeof url!=='string' || !url.startsWith(prefix) || url.length>3*1024*1024 || typeof atob!=='function') return;
  try {
    const data=atob(url.slice(prefix.length));
    const bytes=new Uint8Array(data.length);
    for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
    return readPiperTake(bytes);
  } catch { return; }
}
