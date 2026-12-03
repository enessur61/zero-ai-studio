import assert from 'node:assert/strict';
import { assertMp4TimelineMatches, inspectMp4Timeline } from '../lib/mp4Timeline.ts';
const concat=(...parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const x of parts){out.set(x,o);o+=x.length;}return out;};
const u32=(n:number)=>{const a=new Uint8Array(4);new DataView(a.buffer).setUint32(0,n);return a;};
const i32=(n:number)=>{const a=new Uint8Array(4);new DataView(a.buffer).setInt32(0,n);return a;};
const i16=(n:number)=>{const a=new Uint8Array(2);new DataView(a.buffer).setInt16(0,n);return a;};
const u64=(n:number)=>{const a=new Uint8Array(8);new DataView(a.buffer).setBigUint64(0,BigInt(n));return a;};
const box=(type:string,payload:Uint8Array)=>{const a=new Uint8Array(8+payload.length);new DataView(a.buffer).setUint32(0,a.length);a.set([...type].map(c=>c.charCodeAt(0)),4);a.set(payload,8);return a;};
const full=(type:string,payload:Uint8Array,version=0,flags=0)=>box(type,concat(new Uint8Array([version,(flags>>16)&255,(flags>>8)&255,flags&255]),payload));
const mvhd=(duration:number,scale=1000)=>full('mvhd',concat(u32(0),u32(0),u32(scale),u32(duration)));
const tkhd=(id:number,duration=0)=>full('tkhd',concat(u32(0),u32(0),u32(id),u32(0),u32(duration)));
const mdhd=(duration:number,scale=1000)=>full('mdhd',concat(u32(0),u32(0),u32(scale),u32(duration)));
const hdlr=(kind:'vide'|'soun')=>full('hdlr',concat(u32(0),new TextEncoder().encode(kind),new Uint8Array(4)));
const stsd=(kind:'vide'|'soun')=>full('stsd',concat(u32(1),box(kind==='vide'?'avc1':'mp4a',new Uint8Array())));
const stsz=(count:number)=>full('stsz',concat(u32(0),u32(count),...Array.from({length:count},()=>u32(4))));
const stts=(count:number,delta:number)=>full('stts',concat(u32(count?1:0),...(count?[u32(count),u32(delta)]:[])));
function classicTrack(kind:'vide'|'soun',id:number,duration:number,elst=false,cttsVersion:number|null=null){
 const ctts=cttsVersion===null?new Uint8Array():full('ctts',concat(u32(1),u32(1),cttsVersion===0?u32(10):i32(-10)),cttsVersion??0);
 const tables=concat(stsd(kind),stsz(1),stts(1,duration),ctts);
 const edit=elst?box('edts',full('elst',concat(u32(1),u32(duration),i32(0),i16(1),i16(0)))):new Uint8Array();
 return box('trak',concat(tkhd(id,duration),edit,box('mdia',concat(mdhd(duration),hdlr(kind),box('minf',box('stbl',tables))))));
}
function classic(duration=1000,audioDuration=1000,withEdit=false,cttsVersion:number|null=null){
 return new Blob([box('ftyp',new Uint8Array(8)),box('moov',concat(mvhd(duration),classicTrack('vide',1,duration,false,cttsVersion),classicTrack('soun',2,audioDuration,withEdit))),box('mdat',new Uint8Array(8))]);
}
function versionOneFixture(){
 const movie=full('mvhd',concat(u64(0),u64(0),u32(1000),u64(1000)),1);
 const video=box('trak',concat(full('tkhd',concat(u64(0),u64(0),u32(1),u32(0),u64(1000)),1),box('mdia',concat(full('mdhd',concat(u64(0),u64(0),u32(1000),u64(1000)),1),hdlr('vide'),box('minf',box('stbl',concat(stsd('vide'),stsz(1),stts(1,1000))))))));
 return new Blob([box('ftyp',new Uint8Array(8)),box('moov',concat(movie,video)),box('mdat',new Uint8Array(4))]);
}
const v1Report=await inspectMp4Timeline(versionOneFixture());
assert.equal(v1Report.video.durationSec,1,'version-1 64-bit mvhd/tkhd/mdhd timestamps are parsed safely');
const classicReport=await inspectMp4Timeline(classic());
assertMp4TimelineMatches(classicReport,1,true);
assert.equal(classicReport.video.durationSec,1);
assert.equal(classicReport.audio?.durationSec,1);
assert.equal(classicReport.avDurationDeltaSec,0);
assert.equal((await inspectMp4Timeline(classic(1000,1000,false,0))).video.durationSec,1,'version-0 unsigned ctts offsets are validated');
assert.equal((await inspectMp4Timeline(classic(1000,1000,false,1))).video.durationSec,1,'version-1 signed ctts offsets are validated');
assertMp4TimelineMatches(await inspectMp4Timeline(classic(1200000,1200000)),1200,true);
assert.equal((await inspectMp4Timeline(classic(1000,1000,true))).video.durationSec,1,'simple rate-1 edit list is interpreted');
assertMp4TimelineMatches(await inspectMp4Timeline(classic(900, 900)), 1, true);
await assert.rejects(async () => assertMp4TimelineMatches(await inspectMp4Timeline(classic(700, 700)), 1, true), /kürzer oder länger/);
await assert.rejects(async()=>assertMp4TimelineMatches(await inspectMp4Timeline(classic(1000,600)),1,true),/PTS-Anfangs-, End- und Dauermarken/);
await assert.rejects(inspectMp4Timeline(classic(1000,1000).slice(0,40)),/abgeschnitten|fehlt|ungültig/);

const fragmentTrack=(kind:'vide'|'soun',id:number)=>box('trak',concat(tkhd(id),box('mdia',concat(mdhd(0),hdlr(kind),box('minf',box('stbl',concat(stsd(kind),stsz(0),stts(0,0))))))));
const trex=(id:number)=>full('trex',concat(u32(id),u32(1),u32(1000),u32(4),u32(0)));
const tfhd=(id:number)=>full('tfhd',u32(id),0,0x020000);
const tfdt=(base:number,version=0)=>full('tfdt',version?u64(base):u32(base),version);
const trun=(count=1)=>full('trun',u32(count));
function fragment(id:number,base:number){return box('moof',box('traf',concat(tfhd(id),tfdt(base),trun())));}
function fragmented(gap=false,versionOneTfdt=false,initialBase=0){
 const init=box('moov',concat(mvhd(2000),fragmentTrack('vide',1),fragmentTrack('soun',2),box('mvex',concat(trex(1),trex(2)))));
 const m1=box('moof',concat(box('traf',concat(tfhd(1),tfdt(initialBase,versionOneTfdt?1:0),trun())),box('traf',concat(tfhd(2),tfdt(0),trun()))));
 const m2=box('moof',concat(box('traf',concat(tfhd(1),tfdt(initialBase+(gap?1100:1000),versionOneTfdt?1:0),trun())),box('traf',concat(tfhd(2),tfdt(initialBase+1000,versionOneTfdt?1:0),trun()))));
 return new Blob([box('ftyp',new Uint8Array(8)),init,m1,box('mdat',new Uint8Array(8)),m2,box('mdat',new Uint8Array(8))]);
}
function tfhdDurationOverrideFixture(){
 const init=box('moov',concat(mvhd(500),fragmentTrack('vide',1),box('mvex',trex(1))));
 const header=full('tfhd',concat(u32(1),u32(500)),0,0x020008);
 const traf=box('traf',concat(header,tfdt(0),trun()));
 return new Blob([box('ftyp',new Uint8Array(8)),init,box('moof',traf),box('mdat',new Uint8Array(4))]);
}
function trunDurationOverrideFixture(){
 const init=box('moov',concat(mvhd(750),fragmentTrack('vide',1),box('mvex',trex(1))));
 const traf=box('traf',concat(tfhd(1),tfdt(0),full('trun',concat(u32(1),u32(750)),0,0x100)));
 return new Blob([box('ftyp',new Uint8Array(8)),init,box('moof',traf),box('mdat',new Uint8Array(4))]);
}
assert.equal((await inspectMp4Timeline(trunDurationOverrideFixture())).video.durationSec,0.75,'per-sample trun duration overrides tfhd/trex defaults');
const tfhdOverride=await inspectMp4Timeline(tfhdDurationOverrideFixture());
assert.equal(tfhdOverride.video.durationSec,0.5,'tfhd default_sample_duration overrides trex');
const fragmentedReport=await inspectMp4Timeline(fragmented());
assert.equal((await inspectMp4Timeline(fragmented(false,true))).video.durationSec,2,'version-1 64-bit tfdt is supported');
assertMp4TimelineMatches(fragmentedReport,2,true);
assert.equal(fragmentedReport.video.sampleCount,2);
assert.equal(fragmentedReport.audio?.sampleCount,2);
await assert.rejects(inspectMp4Timeline(fragmented(true)),/Lücke oder Überlappung/);
await assert.rejects(inspectMp4Timeline(fragmented(false,false,250)),/beginnt nicht bei null/);


function classicBFrames(offsets: number[]) {
  const count = offsets.length;
  const ctts = full('ctts', concat(u32(count), ...offsets.flatMap(value => [u32(1), i32(value)])), 1);
  const duration = count * 1000;
  const track = box('trak', concat(
    tkhd(1, duration),
    box('mdia', concat(mdhd(duration), hdlr('vide'), box('minf', box('stbl', concat(stsd('vide'), stsz(count), stts(count, 1000), ctts)))))
  ));
  return new Blob([box('ftyp', new Uint8Array(8)), box('moov', concat(mvhd(duration), track)), box('mdat', new Uint8Array(count * 4))]);
}
const bFrames = await inspectMp4Timeline(classicBFrames([2000, -1000, -1000, 0]));
assert.equal(bFrames.video.presentationStartSec, 0, 'classic B-frame PTS is reconstructed from DTS plus signed ctts v1');
assert.equal(bFrames.video.presentationEndSec, 4, 'reordered classic PTS intervals still cover the complete timeline');
assert.equal(bFrames.video.minCompositionOffsetTicks, -1000);
await assert.rejects(inspectMp4Timeline(classicBFrames([0, 0, 2000, 0])), /PTS-Zeitachse enthält eine Lücke/);

function trunOffsets(offsets: number[], version = 1) {
  return full('trun', concat(u32(offsets.length), ...offsets.flatMap(value => [u32(1000), version === 0 ? u32(value) : i32(value)])), version, 0x900);
}
function fragmentedComposition(offsets: number[], split = true, version = 1, duration = offsets.length * 1000, audioOffsets: number[] | null = null, audioStart = 0) {
  const tracks = [fragmentTrack('vide', 1)];
  const defaults = [trex(1)];
  const trafs = [box('traf', concat(tfhd(1), tfdt(0), ...(split ? [trunOffsets(offsets.slice(0, 2), version), trunOffsets(offsets.slice(2), version)] : [trunOffsets(offsets, version)])))];
  if (audioOffsets) {
    tracks.push(fragmentTrack('soun', 2));
    defaults.push(trex(2));
    trafs.push(box('traf', concat(tfhd(2), tfdt(audioStart), trunOffsets(audioOffsets, version))));
  }
  const init = box('moov', concat(mvhd(duration), ...tracks, box('mvex', concat(...defaults))));
  return new Blob([box('ftyp', new Uint8Array(8)), init, box('moof', concat(...trafs)), box('mdat', new Uint8Array(32))]);
}
const fragmentedB = await inspectMp4Timeline(fragmentedComposition([2000, -1000, -1000, 0]));
assert.equal(fragmentedB.video.presentationStartSec, 0, 'fragmented trun version-1 signed composition offsets reconstruct B-frame PTS');
assert.equal(fragmentedB.video.presentationEndSec, 4);
assert.equal(fragmentedB.video.sampleCount, 4, 'multiple trun runs preserve all final samples');
const fragmentedUnsigned = await inspectMp4Timeline(fragmentedComposition([10], false, 0, 1000));
assert.equal(fragmentedUnsigned.video.maxCompositionOffsetTicks, 10, 'trun version-0 composition offsets are unsigned');
const audioLeadIn = fragmentedComposition([0, 0], false, 1, 2000, [0, 0], 59);
await assert.rejects(inspectMp4Timeline(audioLeadIn), /beginnt nicht bei null/);
const remuxedLeadIn = await inspectMp4Timeline(audioLeadIn, undefined, { allowRecorderLeadIn: true });
assert.equal(remuxedLeadIn.audio?.presentationStartSec, 0.059);
assertMp4TimelineMatches(remuxedLeadIn, 2, true);
await assert.rejects(inspectMp4Timeline(fragmentedComposition([0, 0], false, 1, 2000, [0, 0], 121), undefined, {
  allowRecorderLeadIn: true,
}), /beginnt nicht bei null/);
const drifted = await inspectMp4Timeline(fragmentedComposition([0, 0], false, 1, 2000, [300, 300]));
await assert.rejects(async () => assertMp4TimelineMatches(drifted, 2, true), /PTS-Anfangs-, End- und Dauermarken/);
function remuxedAvcBoundary(offset: number) {
  const init = box('moov', concat(mvhd(0), fragmentTrack('vide', 1), box('mvex', trex(1))));
  const finalFragment = box('moof', box('traf', concat(tfhd(1), tfdt(1000), trunOffsets([offset]))));
  const media = box('mdat', new Uint8Array(4));
  return new Blob([box('ftyp', new Uint8Array(8)), init, fragment(1, 0), media, finalFragment, media]);
}
const allowLocalRemux = { allowRemuxedAvcBoundary: true };
await assert.rejects(inspectMp4Timeline(remuxedAvcBoundary(-30)), /überlappende Sample/);
assert.equal((await inspectMp4Timeline(remuxedAvcBoundary(-30), undefined, allowLocalRemux)).video.presentationEndSec, 1.97);
assert.equal((await inspectMp4Timeline(remuxedAvcBoundary(11), undefined, allowLocalRemux)).video.presentationEndSec, 2.011);
await assert.rejects(inspectMp4Timeline(remuxedAvcBoundary(-42), undefined, allowLocalRemux), /überlappende Sample/);
await assert.rejects(inspectMp4Timeline(remuxedAvcBoundary(42), undefined, allowLocalRemux), /Zeitachse enthält eine Lücke/);
await assert.rejects(inspectMp4Timeline(fragmentedComposition([0, 0], false, 1, 0, [0, -2]), undefined, allowLocalRemux), /überlappende Sample/);
await assert.rejects(inspectMp4Timeline(fragmentedComposition([0, 2], false, 1, 0), undefined, allowLocalRemux), /Zeitachse enthält eine Lücke/);
await assert.rejects(inspectMp4Timeline(fragmentedComposition([0, 0, 0], false, 1, 4000)), /mvhd-Dauer/);
const truncatedSafariFragment = await inspectMp4Timeline(fragmentedComposition([0, 0, 0], false, 1, 0));
assert.equal(truncatedSafariFragment.movieDurationSec, null, 'Safari-style zero init-header durations are treated as unspecified');
await assert.rejects(async () => assertMp4TimelineMatches(truncatedSafariFragment, 4, false), /kürzer oder länger/);
const noFinalMdat = new Blob([box('ftyp', new Uint8Array(8)), box('moov', concat(mvhd(1000), fragmentTrack('vide', 1), box('mvex', trex(1)))), box('moof', box('traf', concat(tfhd(1), tfdt(0), trun())))]);
await assert.rejects(inspectMp4Timeline(noFinalMdat), /kein abschließendes mdat/);

function chromiumLiveVideoFixture(secondStart = 1250, headerDuration = 33) {
  const track = box('trak', concat(
    tkhd(1, headerDuration),
    box('mdia', concat(mdhd(headerDuration, 30_000), hdlr('vide'),
      box('minf', box('stbl', concat(stsd('vide'), stsz(0), stts(0, 0))))),
    ),
  ));
  const moov = box('moov', concat(mvhd(0), track, box('mvex', trex(1))));
  const fragment = (base: number, duration: number) => box('moof', box('traf', concat(
    tfhd(1), tfdt(base, true), full('trun', concat(u32(1), u32(duration)), 1, 0x100),
  )));
  const media = box('mdat', new Uint8Array(4));
  return new Blob([box('ftyp', new Uint8Array(8)), moov, fragment(0, 999), media, fragment(secondStart, 999), media]);
}
const chromiumLiveVideo = await inspectMp4Timeline(chromiumLiveVideoFixture());
assert.equal(chromiumLiveVideo.video.durationTicks, 2249);
assert.equal(chromiumLiveVideo.movieDurationSec, null);
assert.equal((await inspectMp4Timeline(chromiumLiveVideoFixture(2908))).video.durationTicks, 3907);
assert.equal((await inspectMp4Timeline(chromiumLiveVideoFixture(900))).video.durationTicks, 1899);
await assert.rejects(inspectMp4Timeline(chromiumLiveVideoFixture(9000)), /Lücke oder Überlappung/);
await assert.rejects(inspectMp4Timeline(chromiumLiveVideoFixture(1250, 900)), /tkhd-Dauer/);


function editList(entries: Array<{ duration: number; mediaTime: number }>) {
  return box('edts', full('elst', concat(u32(entries.length), ...entries.flatMap(entry => [u32(entry.duration), i32(entry.mediaTime), i16(1), i16(0)]))));
}
function aacPrimingFixture(withEmptyDelay = false, withEditList = true) {
  const movieDuration = 2000, audioSamples = 95, audioDecodeDuration = audioSamples * 1024;
  const video = box('trak', concat(tkhd(1, movieDuration), box('mdia', concat(mdhd(movieDuration), hdlr('vide'), box('minf', box('stbl', concat(stsd('vide'), stsz(2), stts(2, 1000))))))));
  const edits = !withEditList ? new Uint8Array() : withEmptyDelay
    ? editList([{ duration: 21, mediaTime: -1 }, { duration: movieDuration - 21, mediaTime: 1024 }])
    : editList([{ duration: movieDuration, mediaTime: 1024 }]);
  const audio = box('trak', concat(tkhd(2, movieDuration), edits, box('mdia', concat(mdhd(audioDecodeDuration, 48000), hdlr('soun'), box('minf', box('stbl', concat(stsd('soun'), stsz(audioSamples), stts(audioSamples, 1024))))))));
  return new Blob([box('ftyp', new Uint8Array(8)), box('moov', concat(mvhd(movieDuration), video, audio)), box('mdat', new Uint8Array(8))]);
}
const primed = await inspectMp4Timeline(aacPrimingFixture());
assert.equal(primed.audio?.primingMetadata, 'edit-list', 'AAC priming is only claimed when explicitly represented by elst');
assert.ok(Math.abs((primed.audio?.primingSec ?? 0) - 1024 / 48000) < 1e-9, 'AAC encoder delay is derived from media_time');
assert.ok(Math.abs((primed.audio?.paddingSec ?? 0) - 256 / 48000) < 1e-9, 'AAC tail padding is derived from the edited media end');
assertMp4TimelineMatches(primed, 2, true);
const delayedPriming = await inspectMp4Timeline(aacPrimingFixture(true));
assert.ok(Math.abs((delayedPriming.audio?.presentationStartSec ?? 0) - 0.021) < 0.001, 'leading empty edit is reflected in the audible presentation start');
assert.ok((delayedPriming.avStartDeltaSec ?? 1) < 0.25, 'AAC priming delay remains within the A/V sync tolerance');
const unsignalledAac = await inspectMp4Timeline(aacPrimingFixture(false, false));
assert.equal(unsignalledAac.audio?.primingMetadata, 'not-signalled', 'AAC without an edit list is not assigned guessed priming/padding values');
assert.equal(unsignalledAac.audio?.primingSec, null);
assert.equal(unsignalledAac.audio?.paddingSec, null);
assertMp4TimelineMatches(unsignalledAac, 2, true);

function longCfrFixture() {
  const frames = 35964, videoTicks = frames * 3003, audioSamples = 56250, audioTicks = audioSamples * 1024;
  const video = box('trak', concat(tkhd(1, 1200000), box('mdia', concat(mdhd(videoTicks, 90000), hdlr('vide'), box('minf', box('stbl', concat(stsd('vide'), stsz(frames), stts(frames, 3003))))))));
  const audio = box('trak', concat(tkhd(2, 1200000), box('mdia', concat(mdhd(audioTicks, 48000), hdlr('soun'), box('minf', box('stbl', concat(stsd('soun'), stsz(audioSamples), stts(audioSamples, 1024))))))));
  return new Blob([box('ftyp', new Uint8Array(8)), box('moov', concat(mvhd(1200000), video, audio)), box('mdat', new Uint8Array(8))]);
}
function unsupportedTimingMarker(marker: 'cslg' | 'iTunSMPB') {
  const sampleTableMarker = marker === 'cslg' ? box('cslg', new Uint8Array(20)) : new Uint8Array();
  const track = box('trak', concat(tkhd(1, 1000), box('mdia', concat(mdhd(1000), hdlr('vide'), box('minf', box('stbl', concat(stsd('vide'), stsz(1), stts(1, 1000), sampleTableMarker)))))));
  const extra = marker === 'iTunSMPB' ? box('udta', new TextEncoder().encode('iTunSMPB')) : new Uint8Array();
  return new Blob([box('ftyp', new Uint8Array(8)), box('moov', concat(mvhd(1000), track, extra)), box('mdat', new Uint8Array(8))]);
}
await assert.rejects(inspectMp4Timeline(unsupportedTimingMarker('cslg')), /cslg-Kompositionstime-Shift/);
await assert.rejects(inspectMp4Timeline(unsupportedTimingMarker('iTunSMPB')), /iTunSMPB-AAC-Priming/);

const exactTwentyMinute = await inspectMp4Timeline(longCfrFixture());
assert.ok(Math.abs(exactTwentyMinute.video.durationSec - (35964 * 3003 / 90000)) < 1e-9, '29.97-fps rational frame clock retains sub-millisecond precision at the 20-minute boundary');
assert.ok(Math.abs((exactTwentyMinute.audio?.durationSec ?? 0) - 1200) < 1e-9, 'AAC 1024-sample clock is exact at 20 minutes');
assertMp4TimelineMatches(exactTwentyMinute, 1200, true);
await assert.rejects(async () => assertMp4TimelineMatches(await inspectMp4Timeline(classic(1200002, 1200002)), 1200, true), /harte 20-Minuten-Grenze/);

console.log('mp4Timeline: classic/fragmented PTS, B-frame reordering, signed/unsigned CTO, edit-list AAC priming/padding, missing fragments, A/V drift and 20-minute rational clocks covered');

{
  const controller = new AbortController();
  const slow = classic();
  const nativeSlice = slow.slice.bind(slow);
  let finishRead!: () => void;
  Object.defineProperty(slow, 'slice', { configurable: true, value: (...args: Parameters<Blob['slice']>) => {
    const part = nativeSlice(...args);
    return { arrayBuffer: () => new Promise<ArrayBuffer>((resolve) => {
      finishRead = () => { void part.arrayBuffer().then(resolve); };
    }) } as unknown as Blob;
  }});
  const pending = inspectMp4Timeline(slow, controller.signal);
  controller.abort();
  await assert.rejects(pending, (error: Error) => error.name === 'AbortError');
  finishRead();
}
{
  const fragmentedSlow = fragmented();
  const ftypHeader = new Uint8Array(await fragmentedSlow.slice(0, 8).arrayBuffer());
  const ftypSize = new DataView(ftypHeader.buffer, ftypHeader.byteOffset).getUint32(0);
  const moovHeader = new Uint8Array(await fragmentedSlow.slice(ftypSize, ftypSize + 8).arrayBuffer());
  const moovSize = new DataView(moovHeader.buffer, moovHeader.byteOffset).getUint32(0);
  const moofOffset = ftypSize + moovSize;
  const moofHeader = new Uint8Array(await fragmentedSlow.slice(moofOffset, moofOffset + 8).arrayBuffer());
  const moofSize = new DataView(moofHeader.buffer, moofHeader.byteOffset).getUint32(0);
  const nativeFragmentSlice = fragmentedSlow.slice.bind(fragmentedSlow);
  let finishFragmentRead!: () => void;
  const { promise: fragmentReadStarted, resolve: markFragmentReadStarted } = Promise.withResolvers<void>();
  Object.defineProperty(fragmentedSlow, 'slice', { configurable: true, value: (...args: Parameters<Blob['slice']>) => {
    const part = nativeFragmentSlice(...args);
    if (args[0] === moofOffset && args[1] === moofOffset + moofSize) {
      return { arrayBuffer: () => new Promise<ArrayBuffer>((resolve) => {
        finishFragmentRead = () => { void part.arrayBuffer().then(resolve); };
        markFragmentReadStarted();
      }) } as unknown as Blob;
    }
    return part;
  }});
  const fragmentController = new AbortController();
  const fragmentPending = inspectMp4Timeline(fragmentedSlow, fragmentController.signal);
  await Promise.race([fragmentReadStarted, fragmentPending.then(() => {
    throw new Error('The parser did not read the deferred moof metadata.');
  })]);
  fragmentController.abort();
  await assert.rejects(fragmentPending, (error: Error) => error.name === 'AbortError',
    'abort while reading fragmented moof metadata rejects without waiting for the deferred snapshot');
  finishFragmentRead();

  const tooLarge = classic();
  Object.defineProperty(tooLarge, 'size', { configurable: true, value: 220 * 1024 * 1024 + 1 });
  await assert.rejects(inspectMp4Timeline(tooLarge), /220-MiB/);
}
