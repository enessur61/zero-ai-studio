import {test,type TestContext} from 'node:test';
import {importEditions,newProduction,openEdition,readProjectFile,rememberEdition,verifiedEdition,type Opening} from '../src/zero/studio/paperProjects.ts';
import {asCatalog,bookLimit,checkEntry,readEdition,type Edition,type FilmBooks} from '../src/zero/memory/filmBooks.ts';
import assert from 'node:assert/strict';
import {adjustTrack,attachDialogueTrack,directScript,dialoguePictureKey,exampleText,lead,lineFrames,lineText,scriptFromText,voiceMouth,
  type Script,type Track} from '../src/zero/studio/paperDialogue.ts';
import {dialogueRecording,loadDialogue,saveDialogue} from '../src/zero/studio/paperDialogueProject.ts';
import {audioBufferToWavBytes} from '../lib/localAudioSynth.ts';
import {renderDialogue,trimDialogueCache,type DialogueCache} from '../src/zero/studio/paperDialogueMovie.ts';
import {framing,performance as pose,speakingMouth} from '../src/zero/studio/paper/conversation.mjs';
import {castChanges,continueSeries,loadSeries,matchCast,orderedEpisodes,openEpisode,saveSeries} from '../src/zero/studio/paperSeries.ts';
import {makePackage,openPackage} from '../src/zero/studio/celPackage.ts';
import {makeDrawnShot} from '../src/zero/studio/celMovie.ts';
import {checkLines,clipVoices,dialogueSrt,placeLine} from '../src/zero/studio/celLines.ts';
import {voiceLines,turnPlan} from '../src/zero/studio/paperDialogueVoice.ts';
import {handover} from '../src/zero/studio/paper/letter.mjs';
import {railMotion} from '../src/zero/studio/paper/rail.mjs';
import {lightPulse} from '../src/zero/studio/paper/harbour.mjs';
import {tearMotion} from '../src/zero/studio/paper/waterline.mjs';
import {fps,frameLimit} from '../src/zero/studio/celAnimation.ts';
import {rate} from '../src/zero/studio/celCutAudio.ts';
import {changeSlot,snapshot,type DialogueSlot,type Snapshot} from '../src/zero/memory/dialogueSlot.ts';
import {beginShoot,keepPicture,recoverShoot} from '../src/zero/studio/paperDialogueResume.ts';
import {memoLines,splitMemo,planMemo} from '../src/zero/studio/paperDialogueMemo.ts';

const signal=new AbortController().signal;
const stride=rate/fps;
const sample=(n:number,stereo=true)=>{
  const channels=[new Float32Array(n),new Float32Array(n)];
  return {length:n,numberOfChannels:stereo?2:1,channels,sampleRate:rate,getChannelData:(i:number)=>channels[i]};
};
const track=(samples:number):Track=>{
  const pcm=sample(samples);
  for(let i=0;i<samples;i++)pcm.channels[0][i]=.15*Math.sin(i/15);
  return {file:new File([new Uint8Array(64)],'a.wav'),digest:'a'.repeat(64),samples,mouth:voiceMouth(pcm)};
};
const voiced=()=>{
  const book=scriptFromText(exampleText);
  for(const [i,n] of [93066,61113,75233].entries())book.lines[i].track=track(n);
  return book;
};

test('names, visual assignments, camera edits and takes follow exact occurrences across rewrites',()=>{
  const book=voiced();
  book.lines[1].camera='close';
  const [a,b,c]=exampleText.split('\n');
  const reordered=scriptFromText([b,c,b,a].join('\r\n'),book);
  assert.deepEqual(reordered.lines.map(l=>l.actor),[1,0,1,0]);
  assert.deepEqual(reordered.cast,book.cast);
  assert.equal(reordered.lines[0].track,book.lines[1].track);
  assert.equal(reordered.lines[0].camera,'close');
  assert.equal(reordered.lines[2].track,undefined);
  assert.equal(reordered.lines[3].track,book.lines[0].track);
  assert.equal(lineText(reordered),[b,c,b,a].join('\n'));
  assert.equal(scriptFromText('Ida: Bitte, lass das Licht noch an.',book).lines[0].track,undefined);
  assert.equal(scriptFromText('Jaro: Bitte, lass das Licht aus.',book).lines[0].track,undefined);
  assert.equal(scriptFromText('Jaro: Bitte, lass das Licht noch an.',book).lines[0].track,book.lines[0].track);
  const own=scriptFromText('Hana: Sag mir: Warum?\nMio: Vorsicht!\nHANA: Endlich zurück.',book);
  assert.deepEqual(own.cast.map(a=>a.name),['Hana','Mio']);
  const plan=directScript(own);
  assert.equal(plan.recordings,0);
  assert.deepEqual(plan.shots.map(s=>s.mood),['question','startled','relief']);
  assert.deepEqual(plan.shots.map(s=>s.camera),['pair','close','close']);
  assert.equal(scriptFromText('Mio: Hallo.',own).lines[0].actor,1);
  assert.equal(scriptFromText('夜: 月が出た。\n海: 本当？').lines.length,2);
});

test('plan rejects unsafe, malformed and impossible input before a render can start',()=>{
  for(const raw of ['','Leer',': Text','Ida:  ','A: Hi\nB: Hi\nC: Hallo','R: a\u0000b',
    'A: \u202etext','R: '+'x'.repeat(133),'A: hi\n'.repeat(121),'R: '+'x'.repeat(24001)])assert.throws(()=>scriptFromText(raw));
  const book=scriptFromText(exampleText);
  for(const patch of [{sound:'no'},{captions:0},{hd:0},{cast:[book.cast[0],book.cast[0]]},{light:'constructor'},
      {lines:[]},{lines:new Array(1)},{lines:Array(90).fill(book.lines[0])}]){
    assert.throws(()=>directScript({...book,...patch} as Script));
  }
  for(const patch of [{camera:'cut'},{mood:'toString'},{pause:'4'},{actor:2},{text:' '},{pause:0}]){
    assert.throws(()=>directScript({...book,lines:[{...book.lines[0],...patch}]} as Script));
  }
  assert.equal(lineFrames('Ja.',(frameLimit-4-8)*stride,8),frameLimit);
  for(const n of [NaN,-1,34.67,(frameLimit-4-8)*stride+1])assert.throws(()=>lineFrames('Ja.',n,8));
  const broken=voiced();broken.lines[0].track!.samples=100;
  assert.throws(()=>directScript(broken));
});

test('all three speech entries use the integer film clock, hold the eye line and let only one actor speak',()=>{
  const book=voiced(),plan=directScript(book);
  assert.deepEqual(plan.shots.map(s=>s.frames),[59,43,50]);
  assert.deepEqual(plan.shots.map(s=>s.start+s.line.offset),[4,63,106]);
  assert.deepEqual(plan.shots.map(s=>s.camera),['pair','reverse','close']);
  assert.equal(plan.frames,152);
  assert.equal(plan.seconds,152/24);
  for(const shot of plan.shots){
    let openings=0;
    for(let n=0;n<shot.frames;n++){
      const left=framing(shot,0,n),right=framing(shot,1,n);
      assert.ok(left.x<right.x&&left.flip===-1&&right.flip===1);
      const actor=pose(shot,shot.actor,n);
      const side=pose(shot,1-shot.actor,n);
      assert.equal(side.mouth,0);
      assert.ok(Number.isFinite(actor.gaze+actor.blink+side.dx+actor.tilt+side.dy));
      if(n<lead||n>=shot.frames-shot.pause)assert.equal(actor.mouth,0);
      else if(actor.mouth>0)openings++;
    }
    assert.ok(openings>12);
  }
  const cue=dialogueSrt(plan.shots);
  assert.ok(cue.startsWith('1\r\n00:00:00,000 --> 00:00:02,458\r\nJaro · Bitte'));
  assert.ok(cue.includes('00:00:02,458 --> 00:00:04,250\r\nIda · Wie lange denn?'));
  assert.ok(cue.includes('00:00:04,250 --> 00:00:06,333'));
  assert.equal(cue.split('-->').length,4);
  const custom=scriptFromText('Lina: Alles da!\nMo: Ja.');
  custom.lines[0].pause=18;
  for(const s of directScript(custom).shots){
    assert.equal(s.line.offset,0);
    for(let n=s.frames-s.pause;n<s.frames;n++)assert.equal(speakingMouth(s,n).opening,0);
  }
});

test('the last partial speech frame is padded once, with exact silence on either side',()=>{
  const pcm=sample(2*stride+821);
  for(let i=stride*2;i<pcm.length;i++)pcm.channels[1][i]=.24*Math.sin(i/7);
  const mouth=voiceMouth(pcm);
  assert.equal(mouth.length,3);
  assert.deepEqual(mouth.slice(0,2).map(p=>p.opening),[0,0]);
  assert.ok(mouth[2].opening>0);
  assert.throws(()=>voiceMouth({...pcm,sampleRate:44100}));
  assert.throws(()=>voiceMouth({...pcm,numberOfChannels:3}));
  assert.throws(()=>voiceMouth({...pcm,length:0}));
  pcm.channels[0][0]=NaN;
  assert.throws(()=>voiceMouth(pcm));
});

test('source timing drives closures and vowels without opening silent audio or replacing its frames',()=>{
  const pcm=sample(6*stride-137,true);
  for(let i=stride;i<pcm.length;i++)pcm.channels[0][i]=.15*Math.sin(i/15);
  const shapes=voiceMouth(pcm,Uint8Array.of(4,1,5,3,4,0));
  assert.equal(shapes.length,6);
  assert.deepEqual(shapes.map(s=>s.width),[1,1,.69,1.32,1.07,1]);
  assert.deepEqual(shapes.map(s=>s.opening>0),[false,false,true,true,true,false]);
  assert.throws(()=>voiceMouth(pcm,Uint8Array.of(4,0)));
  assert.throws(()=>voiceMouth(pcm,Uint8Array.of(0,0,9,0,0,0)));
});
test('mouth corrections stay on the selected audio frame and invalidate only its drawing',()=>{
  const book=voiced();
  const original=book.lines[1].track!;
  const keys=(b:Script)=>directScript(b).shots.map(s=>dialoguePictureKey(b,s));
  const before=keys(book);
  const edited=adjustTrack(adjustTrack(original,8,'round'),3,'closed');
  assert.deepEqual(edited.tweaks,[{frame:3,pose:'closed'},{frame:8,pose:'round'}]);
  assert.equal(edited.file,original.file);
  assert.equal(original.tweaks,undefined);
  book.lines[1].track=edited;
  const shot=directScript(book).shots[1];
  assert.deepEqual(speakingMouth(shot,lead+3),{opening:0,width:1});
  assert.deepEqual(speakingMouth(shot,lead+8),{opening:.68,width:.6});
  assert.deepEqual(speakingMouth(shot,lead+7),original.mouth[7]);
  assert.deepEqual(keys(book).map((k,i)=>k===before[i]),[true,false,true]);
  assert.throws(()=>adjustTrack(edited,-1,'closed'));
  assert.throws(()=>adjustTrack(edited,edited.mouth.length,'wide'));
  assert.throws(()=>adjustTrack(edited,0,'broken' as never));
  const bad={...edited,tweaks:[...edited.tweaks!,...edited.tweaks!]};
  book.lines[1].track=bad;
  assert.throws(()=>directScript(book));
  book.lines[1].track=adjustTrack(adjustTrack(edited,8,'auto'),3,'auto');
  assert.deepEqual(keys(book),before);
  assert.equal(book.lines[1].track.tweaks,undefined);
});

test('per-line gain preserves anti-phase stereo, the exact last sample, lead, pauses and other clips',()=>{
  const pcm=sample(4*stride-1),out=sample(12*stride);
  for(const i of [0,1,145,pcm.length-1]){
    pcm.channels[0][i]=.48;pcm.channels[1][i]=-.48;
  }
  const line=placeLine(out,pcm,3,7,3);
  assert.equal(line.start,6*stride);assert.equal(line.end,10*stride-1);
  assert.ok(out.channels[0][line.end-1]>.11);
  assert.equal(out.channels[0][line.start],-out.channels[1][line.start]);
  for(const c of out.channels){
    assert.ok(c.slice(0,line.start).every(x=>x===0));
    assert.ok(c.slice(line.end).every(x=>x===0));
    assert.ok(c.slice(line.start+2,line.start+145).every(x=>x===0));
  }
  const mono=sample(stride,false);mono.channels[0][2]=.04;
  placeLine(out,mono,0,3,0);
  assert.equal(out.channels[0][2],out.channels[1][2]);
  assert.throws(()=>placeLine(out,pcm,0,4,1));
  assert.throws(()=>placeLine(out,pcm,8,7,0));
  assert.throws(()=>placeLine(out,sample(stride),0,1,0));
  pcm.channels[0][30]=NaN;
  assert.throws(()=>placeLine(out,pcm,0,4,0));
});

test('dialogue books round-trip without audio and reject damage, extra metadata and substituted bytes',async()=>{
  const book=scriptFromText('Mio: Am Hafen?\nAya: Genau.');book.lines[1].pause=18;
  book.cast[0].coat='crimson';book.sound=false;
  const saved=await saveDialogue(book,signal);
  const open=(blob:Blob)=>loadDialogue(new File([blob],saved.name),signal);
  const loaded=await open(saved.blob);
  assert.deepEqual(loaded,book);
  assert.equal((await saveDialogue(loaded,signal)).id,saved.id);
  const bytes=new Uint8Array(await saved.blob.arrayBuffer());
  bytes[bytes.length-5]^=1;
  for(const bad of [new Blob([bytes]),saved.blob.slice(0,-1),new Blob([saved.blob,'trailing']),new Blob(['{}'])])
    await assert.rejects(open(bad));
  const manifest=JSON.parse(await saved.blob.slice(74).text());
  for(const diff of [{extra:123},{hd:3},{light:'other'},{lines:[]},{version:'ZERO-Cut-1'}]){
    const forged=await makePackage('Dialog',{...manifest,...diff},[],300000,signal);
    await assert.rejects(open(forged.blob));
  }
  await assert.rejects(saveDialogue(voiced(),signal));
});

test('the letter always has a holder, opposite grips agree on the same paper and change sides only after contact',()=>{
  for(const length of [48,72,125,240]){
    for(let i=0;i<length;i++){
      const left=handover(i,length,0),right=handover(i,length,1);
      assert.ok(Math.abs(left.x+right.x-1600)<1e-8);
      assert.equal(left.y,right.y);assert.equal(left.angle,-right.angle);
      for(const [giver,point] of [left,right].entries()){
        assert.ok(point.hands.some(h=>h.grip===1&&h.detached===0));
        for(const h of point.hands){
          assert.ok(h.grip>=0&&h.grip<=1&&h.detached>=0&&h.detached<=1);
          if(h.grip===1){
            assert.equal(h.x,h.px);assert.equal(h.y,h.py);assert.equal(h.angle,point.angle);
          }
          if(i===0)assert.equal(h.grip,Number(giver===h.slot));
          if(i===length-1)assert.equal(h.grip,Number(giver!==h.slot));
          if(i===Math.floor(length/2))assert.equal(h.grip,1);
        }
        const [a,b]=point.hands;
        assert.ok(Math.abs(Math.hypot(a.px-b.px,a.py-b.py)-554)<1e-8);
      }
    }
  }
});

test('travelling shots follow one clock, with local hand sounds, exterior cutaways and reversible episode settings',async()=>{
  const text='Mina: Hier.\nJan: Für mich?\nMina: Der letzte Zug.\nJan: Ja.\nMina: Dort.\nJan: Schau.';
  const book=scriptFromText(text);
  book.credits={title:'Gleis fünf',series:'Fahrt',episode:2};
  book.setting='train';
  for(const [i,camera] of (['offer','fold','note','pair','harbour','crossing'] as const).entries()){
    book.lines[i].camera=camera;book.lines[i].pause=4;
  }
  const plan=directScript(book),{shots}=plan;
  assert.ok(shots.slice(0,3).every(s=>s.frames===48));
  assert.deepEqual(shots.map(s=>s.sounds.some(c=>c.kind==='rail')),[true,true,true,true,false,true]);
  assert.deepEqual(shots.map(s=>s.sounds.some(c=>c.kind==='water')),[false,false,false,false,true,false]);
  const paper=shots.map(s=>s.sounds.filter(c=>c.kind==='paper'));
  assert.deepEqual(paper.map(s=>s.length),[3,3,1,0,0,0]);
  assert.deepEqual(paper[0].map(c=>c.pan),[-40,0,37]);
  assert.deepEqual(paper[1].map(c=>c.pan),[40,0,-37]);
  assert.ok(paper[0].every(c=>c.frame>=0&&c.frame<48));
  assert.equal(paper[0][1].frame,23);
  assert.ok(directScript({...book,sound:false}).shots.every(s=>s.sounds.length===0));
  const port={...book,setting:undefined};
  const home=directScript(port);
  assert.deepEqual(home.shots.map(s=>s.sounds.some(c=>c.kind==='rail')),[false,false,false,false,false,true]);
  for(const shot of shots){
    const moving=railMotion(shot.start),before=railMotion(shot.start-1);
    assert.equal(moving.distance-before.distance,14.75);
    assert.ok(moving.mast>=-117&&moving.mast<1779&&Math.abs(moving.lift)<=2.57);
  }
  const pair=shots[3],later={...pair,start:pair.start+1};
  assert.notEqual(dialoguePictureKey(book,pair),dialoguePictureKey(book,later));
  assert.equal(dialoguePictureKey(port,pair),dialoguePictureKey(port,later));
  assert.notEqual(dialoguePictureKey(port,pair),dialoguePictureKey(book,pair));
  const exterior={...shots[5],mood:'relief' as const};
  const noTitle={...port,credits:undefined};
  assert.notEqual(dialoguePictureKey(noTitle,exterior),dialoguePictureKey(noTitle,{...exterior,index:0}));
  const known={...book,credits:{...book.credits,episode:1},setting:undefined};
  const saved=await saveSeries({book,others:[known]},signal);
  const loaded=await loadSeries(new File([saved.blob],saved.name),signal);
  assert.deepEqual(directScript(loaded.book),plan);
  assert.equal(loaded.book.setting,'train');
  assert.equal(loaded.others[0].setting,undefined);
  assert.deepEqual(directScript(loaded.others[0]),home);
  const again=await saveSeries(loaded,signal);
  assert.deepEqual(await saved.blob.arrayBuffer(),await again.blob.arrayBuffer());
  for(const setting of ['metro','',null,'toString',[]])assert.throws(()=>directScript({...book,setting} as Script));
});

test('an 80-second timeline preserves every syllable and action contact and fills only flexible holds',async()=>{
  const text=Array.from({length:22},(_,i)=>(i%2?'Hana':'Kai')+': Satz '+i+'.').join('\n');
  const book=scriptFromText(text);
  book.lines[7].camera='run';book.lines[8].camera='leap';book.lines[9].camera='lamp';
  book.lines[10].camera='paper';book.lines[11].camera='letter';book.lines[12].camera='reply';
  book.rain=true;book.credits={title:'Die letzte Fähre',series:'Nachtpost',episode:2};
  const normal=directScript(book);
  book.target=80;
  const full=directScript(book);
  assert.equal(full.frames,1920);
  assert.equal(full.minimum,normal.frames);
  assert.equal(full.shots[7].frames,60);
  assert.equal(full.shots[8].frames,84);
  assert.equal(full.shots[8].sounds.find(c=>c.kind==='land')?.frame,52);
  assert.equal(full.shots[10].sounds.some(c=>c.kind==='paper'),true);
  assert.ok(full.shots.every(s=>s.sounds.some(c=>c.kind==='rain')));
  for(const s of full.shots){
    const first=normal.shots[s.index];
    assert.ok(s.frames<=240);
    assert.equal(s.frames-s.pause,first.frames-first.pause);
    assert.equal(s.start,s.index===0?0:full.shots[s.index-1].start+full.shots[s.index-1].frames);
  }
  assert.ok(dialogueSrt(full.shots).includes('--> 00:01:20,000'));
  assert.ok(full.shots[9].sounds.filter(s=>s.kind==='switch').every(s=>lightPulse(s.frame+2)>.9));
  assert.equal(lightPulse(48),0);
  const save=await saveDialogue(book,signal);
  const restored=await loadDialogue(new File([save.blob],save.name),signal);
  assert.deepEqual(restored,book);
  assert.deepEqual(directScript(restored),full);
  for(const update of [{target:15},{target:81},{target:'80'},{rain:'no'},{credits:{...book.credits,episode:0}},
      {credits:{...book.credits,title:''}},{lines:book.lines.slice(0,5)}])assert.throws(()=>directScript({...book,...update} as Script));
  assert.throws(()=>directScript({...book,cast:[book.cast[0],{...book.cast[1],look:'jacket'}]}),/Kapuze/);
  const action=scriptFromText('Kai: Ein viel zu langer Satz für einen Sprung über das Wasser.');
  action.lines[0].camera='leap';
  assert.throws(()=>directScript(action),/zu lang/);
});

test('missing voices are synthesized for the right roles, never replacing an existing take or partially applying a failure',async()=>{
  const book=scriptFromText('Kai: Los!\nHana: Wirklich?\nKai: Los!\nHana: Alles gut.');
  const manual=track(25083);book.lines[3].track=manual;
  book.cast[0].voice='m1';book.cast[1].voice='f2';
  assert.deepEqual(turnPlan(book).map(t=>t.voice),['m1','f2','m1']);
  assert.throws(()=>turnPlan(book,3));
  assert.throws(()=>turnPlan(book,8));
  assert.throws(()=>turnPlan(scriptFromText('Ivo: ...')));
  assert.throws(()=>turnPlan({...book,cast:[book.cast[0],{...book.cast[1],voice:'m1'}]}),/andere/);
  let calls=0;
  const filled=await voiceLines(book,undefined,signal,()=>{},async()=>{calls++;return track(40032);});
  assert.equal(calls,2);
  assert.equal(filled.lines[3].track,manual);
  assert.equal(filled.lines[0].track?.file,filled.lines[2].track?.file);
  assert.equal(filled.lines[1].track?.draft?.voice,'f2');
  assert.equal(filled.lines[1].track?.draft?.mood,'question');
  assert.equal(turnPlan(filled,1)[0].direction,'actor-quiet');
  assert.throws(()=>turnPlan(filled));
  assert.throws(()=>turnPlan(filled,3));
  const perform=async({index}:{index:number})=>{
    if(index===1)throw Error('failure');
    return track(34567);
  };
  await assert.rejects(voiceLines(book,undefined,signal,()=>{},perform),/Zeile 2.*Hana/);
  assert.equal(directScript(book).recordings,1);
  const cancel=new AbortController();
  await assert.rejects(voiceLines(book,undefined,cancel.signal,()=>{},async()=>{
    cancel.abort();return track(80);
  }),{name:'AbortError'});
  assert.equal(directScript(book).recordings,1);
  const before=directScript(filled);
  const change={...filled,credits:{title:'Morgen',series:'',episode:1}};
  for(const i of [0,1,2,3]){
    const shot=before.shots[i];
    assert.equal(dialoguePictureKey(filled,shot)===dialoguePictureKey(change,shot),i===1||i===2);
  }
});

test('only identical pictures are reused and cancellation cannot enter the encoder or mix',async()=>{
  const book=voiced(),plan=directScript(book);
  const key=(s:Script,i=0)=>dialoguePictureKey(s,directScript(s).shots[i]);
  assert.equal(key({...book,sound:false}),key(book));
  for(const patch of [{hd:true},{captions:false},{light:'dawn' as const}])assert.notEqual(key({...book,...patch}),key(book));
  const cache:DialogueCache=new Map([[key(book),{file:new File(['verified'],'a.mp4'),frames:59,width:1280,height:720,setup:'a'}]]);
  assert.equal(trimDialogueCache({...book,sound:false},cache).ready,1);
  book.lines[1].mood='relief';
  assert.equal(trimDialogueCache(book,cache).ready,1);
  book.lines[0].mood='startled';
  assert.equal(trimDialogueCache(book,cache).ready,0);assert.equal(cache.size,0);
  assert.throws(()=>checkLines(plan.shots,true));
  assert.throws(()=>checkLines(Array(60).fill(plan.shots[0])));
  assert.equal(checkLines(plan.shots),3);
  assert.throws(()=>checkLines([{frames:12,line:{role:'A',text:'Hi',offset:1}}]));
  assert.throws(()=>checkLines([{frames:12,line:{role:'A',text:'',offset:0}}]));
  assert.throws(()=>checkLines([{frames:12,line:{role:'',text:'abc',offset:0}}]));
  const cancel=AbortSignal.abort();
  await assert.rejects(renderDialogue(book,cancel,()=>{},cache),{name:'AbortError'});
  await assert.rejects(clipVoices(plan.shots,cancel),{name:'AbortError'});
  await assert.rejects(makeDrawnShot(50,false,cancel,()=>{},()=>{throw Error('opened');}),{name:'AbortError'});
});

function localSlot(){
  let current:Snapshot|undefined;
  const bytes=new Map<number,ArrayBuffer>();
  const slot:DialogueSlot={
    async head(){return changeSlot(current,{op:'head'}).meta;},
    async read(state,index){
      const step=changeSlot(current,{op:'part',current:state,index});
      return bytes.get(step.read!)!;
    },
    async start(next,body){
      const step=changeSlot(current,{op:'start',next,body});
      bytes.set(step.write!,body);current=step.meta;return current!;
    },
    async append(state,part,body){
      const step=changeSlot(current,{op:'append',current:state,part,body});
      bytes.set(step.write!,body);current=step.meta;return current!;
    },
    async remove(state){
      const step=changeSlot(current,{op:'remove',current:state});
      if(step.remove){current=undefined;bytes.clear();}
    },
  };
  return {slot,bytes};
}

test('saving a shot cannot overwrite another book, accept stale windows or lose the previous checkpoint',async()=>{
  const {slot,bytes}=localSlot();
  const book=scriptFromText(exampleText);
  await assert.rejects(beginShoot(book,slot,AbortSignal.abort()),{name:'AbortError'});
  assert.equal(bytes.size,0);
  const a=await beginShoot(book,slot,signal);
  const opened=await recoverShoot(slot,a,signal,()=>{});
  assert.equal(lineText(opened.book),exampleText);
  assert.equal(opened.cache.size,0);
  assert.equal(opened.writable,true);
  await assert.rejects(beginShoot(book,slot,signal),/geändert/);
  await assert.rejects(beginShoot({...book,sound:!book.sound},slot,signal,a),/geändert/);
  const part={index:0,picture:'a'.repeat(64),size:50,digest:'c'.repeat(64)};
  await assert.rejects(slot.append(a,part,new ArrayBuffer(49)),/unvollständig/);
  assert.deepEqual(await slot.head(),a);
  const b=await slot.append(a,part,new ArrayBuffer(50));
  await assert.rejects(slot.remove(a),/geändert/);
  await assert.rejects(slot.append(a,{...part,index:1},new ArrayBuffer(50)),/geändert/);
  await assert.rejects(slot.append(b,part,new ArrayBuffer(50)),/unvollständig/);
  assert.deepEqual(await slot.head(),b);
  assert.equal(bytes.size,2);
  assert.deepEqual(await beginShoot(book,slot,signal,b),b);
  assert.throws(()=>snapshot({...b,pictures:[{...part,index:b.count}]}),/unvollständig/);
  assert.throws(()=>snapshot({...b,pictures:[{...part,size:220*1024*1024},{...part,index:1}]}),/unvollständig/);
  await slot.remove(b);
  assert.equal(await slot.head(),undefined);
  const again=await beginShoot(book,slot,signal);
  assert.notEqual(again.owner,a.owner);
  await assert.rejects(slot.remove(a),/geändert/);
});

test('recovery detects changed script bytes and drops damaged, stale or misassigned video without changing the saved copy',async()=>{
  const {slot,bytes}=localSlot();
  const book=scriptFromText(exampleText);
  const key=dialoguePictureKey(book,directScript(book).shots[0]);
  const start=await beginShoot(book,slot,signal);
  const movie=new File([new Uint8Array(100)],'test.mp4');
  await assert.rejects(keepPicture(slot,start,0,key,movie,AbortSignal.abort()),{name:'AbortError'});
  const next=await keepPicture(slot,start,0,key,movie,signal);
  assert.equal(await keepPicture(slot,next,1,key,movie,signal),next);
  assert.equal(bytes.size,2);
  new Uint8Array(bytes.get(0)!)[65]=5;
  const resumed=await recoverShoot(slot,next,signal,()=>{});
  assert.equal(resumed.missed,1);assert.equal(resumed.cache.size,0);
  assert.equal(resumed.writable,false);assert.equal(lineText(resumed.book),exampleText);
  assert.deepEqual(await slot.head(),next);
  const stale={...next,renderer:next.renderer+1};
  const replaced={...slot,head:async()=>stale,read:async(_:Snapshot,i:number)=>bytes.get(i)!};
  const old=await recoverShoot(replaced,stale,signal,()=>{});
  assert.equal(old.cache.size,0);assert.equal(old.writable,false);
  const raced={...slot,head:async()=>undefined};
  await assert.rejects(recoverShoot(raced,next,signal,()=>{}),/geändert/);
  new Uint8Array(bytes.get(-1)!)[0]^=1;
  await assert.rejects(recoverShoot(slot,next,signal,()=>{}),/unvollständig/);
  assert.deepEqual(await slot.head(),next);
});

test('one continuous stereo memo splits in the room tone without losing any samples or changing role order',async()=>{
  const pcm=sample(rate*5+23);
  for(let i=0;i<pcm.length;i++){
    const speaking=(i>=rate*.1&&i<rate*.9)||(i>=rate*2&&i<rate*27/10)||(i>=rate*3.8&&i<rate*4.85);
    const v=(speaking?.082:.00011)*Math.sin(i*.05);
    pcm.channels[0][i]=v+.002;pcm.channels[1][i]=-v+.001;
  }
  const spans=splitMemo(pcm,700);
  assert.deepEqual(spans,[{start:0,end:69600},{start:69600,end:156000},{start:156000,end:pcm.length}]);
  assert.equal(spans.reduce((sum,s)=>sum+s.end-s.start,0),pcm.length);
  assert.equal(splitMemo(pcm,1500).length,1);
  pcm.channels[0].fill(0);
  assert.deepEqual(splitMemo(pcm,700),spans);
  const book=scriptFromText(exampleText);
  assert.deepEqual(memoLines(book,'first'),[0,2]);
  assert.deepEqual(memoLines(book,'second'),[1]);
  assert.deepEqual(memoLines(book,'both'),[0,1,2]);
  assert.throws(()=>splitMemo(pcm,0 as 700),/nicht lesbar/);
  pcm.channels[1][5]=NaN;
  assert.throws(()=>splitMemo(pcm,700),/nicht lesbar/);
  assert.throws(()=>splitMemo(sample(48000),700),/Stimme/);
  await assert.rejects(planMemo(book,new File([],'empty.wav'),'first',700,AbortSignal.abort(),()=>{}),{name:'AbortError'});
  await assert.rejects(planMemo(book,new File([],'empty.wav'),'second',700,signal,()=>{}),/zwei Zeilen/);
  assert.equal(book.lines.some(l=>l.track),false);
});

test('a continuation keeps appearance and voice settings while a fresh script starts without old takes or timing',()=>{
  const first=voiced();
  first.credits={title:'Die zweite Seite',series:'Nachtpost',episode:7};
  first.cast[0].voice='m1';first.cast[1].hair='silver';
  first.lines[0].track=adjustTrack(first.lines[0].track!,1,'round');
  first.rain=true;first.target=15;
  const start={book:first,others:[]};
  const text='Ida: Wie lange denn?\nJaro: Bitte, lass das Licht noch an.';
  const series=continueSeries(start,'Die Lampe',text,false);
  const two=series.book;
  assert.deepEqual(two.credits,{title:'Die Lampe',series:'Nachtpost',season:1,episode:8});
  assert.equal(two.rain,true);assert.equal(two.target,undefined);
  assert.deepEqual(two.cast,first.cast);assert.notEqual(two.cast[0],first.cast[0]);
  assert.deepEqual(two.lines.map(l=>l.actor),[1,0]);
  assert.equal(directScript(two).recordings,0);
  assert.equal(directScript(first).recordings,3);
  assert.equal(first.lines[0].track?.tweaks?.[0].pose,'round');
  assert.equal(series.others[0],first);
  assert.deepEqual(castChanges(first,two),{matched:true,changes:[]});
  two.cast[0].coat='amber';two.cast[1].voice='f2';
  two.lines[0].track=track(12000);
  assert.deepEqual(castChanges(first,two).changes,['Jaro · Kleidung','Ida · Probestimme']);
  const matched=matchCast(first,two);
  assert.deepEqual(matched.cast,first.cast);assert.equal(matched.lines[0].track,two.lines[0].track);
  assert.deepEqual(openEpisode(series,first),{book:first,others:[two]});
  assert.throws(()=>openEpisode(series,matched));
  assert.throws(()=>continueSeries(series,'Die Flut','Kora: Da ist sie.',false),/Namen/);
  const foreign=scriptFromText('Kira: Gut.');
  assert.throws(()=>matchCast(foreign,first));
  assert.throws(()=>orderedEpisodes({book:first,others:[matched,two]}),/bereits/);
  assert.throws(()=>orderedEpisodes({book:first,others:[{...two,credits:{...two.credits!,series:'Anders'}}]}),/Serientitel/);
  const three=continueSeries(openEpisode(series,first),'Ankunft','Jaro: Du bist zurück.',true);
  assert.deepEqual(three.book.credits,{title:'Ankunft',series:'Nachtpost',season:2,episode:1});
  assert.deepEqual(orderedEpisodes(three).map(s=>[s.season,s.episode]),[[1,7],[1,8],[2,1]]);
  assert.throws(()=>continueSeries({...start,book:{...first,credits:{...first.credits!,episode:9999}}},'Noch eine',text,false));
  assert.throws(()=>directScript({...two,credits:{...two.credits!,season:0}}));
});

test('native series projects verify every book, reject reordering and restore the active episode without mutating its neighbours',async()=>{
  const a=scriptFromText('Jaro: Hallo.\nIda: Ja?');
  a.credits={series:'Post',episode:4,title:'Erste Begegnung'};
  const two=continueSeries({book:a,others:[]},'Anders','Ida: Hallo.',false);
  const three=continueSeries(two,'Wieder hier','Jaro: Endlich.',true);
  const active=openEpisode(three,two.book);
  const file=async(blob:Blob)=>new File([blob],'Serie.zero');
  const batch=await saveSeries(active,signal);
  const value=await loadSeries(await file(batch.blob),signal);
  assert.deepEqual(value.book.credits,two.book.credits);
  assert.deepEqual(value.others.map(b=>b.credits),[a.credits,three.book.credits]);
  assert.deepEqual(await (await saveSeries(value,signal)).blob.arrayBuffer(),await batch.blob.arrayBuffer());
  const original=await saveDialogue(a,signal);
  assert.deepEqual(await (await saveDialogue(value.others[0],signal)).blob.arrayBuffer(),await original.blob.arrayBuffer());
  await assert.rejects(loadSeries(await file(original.blob),signal));
  await assert.rejects(loadDialogue(await file(batch.blob),signal));
  const b=await saveDialogue(two.book,signal);
  const ea={id:original.id,size:original.blob.size},eb={id:b.id,size:b.blob.size};
  const bad=async(entries:unknown[],files:Blob[],active=0,more={})=>{
    const f=await makePackage('Serie',{version:'ZERO-Serie-1',active,entries,...more},files,65536,signal);
    await assert.rejects(loadSeries(await file(f.blob),signal));
  };
  await bad([eb,ea],[b.blob,original.blob]);
  await bad([ea,ea],[original.blob,original.blob]);
  await bad([ea,eb],[b.blob,original.blob]);
  await bad([ea],[original.blob],-1);
  await bad([ea],[original.blob],0,{url:'unexpected'});
  await bad([ea],[original.blob,new Blob(['X'])]);
  const broken=new Uint8Array(await batch.blob.arrayBuffer());broken[broken.length-1]^=1;
  await assert.rejects(loadSeries(new File([broken],'bad.zero'),signal));
  const stop=new AbortController();
  await assert.rejects(saveSeries(active,stop.signal,()=>stop.abort()),{name:'AbortError'});
  await assert.rejects(loadSeries(await file(batch.blob),AbortSignal.abort()),{name:'AbortError'});
});

test('the eye close-up follows either actor and detaches the drop on the blink without changing shot or voice times',async()=>{
  const book=scriptFromText(exampleText);
  const old=directScript(book);
  for(const line of book.lines)line.camera='tear';
  const next=directScript(book);
  assert.equal(next.frames,old.frames);
  assert.equal(dialogueSrt(next.shots),dialogueSrt(old.shots));
  assert.equal(tearMotion(.415).blink,0);
  assert.equal(tearMotion(.43).travel,0);
  assert.equal(tearMotion(0).film,0);
  assert.equal(tearMotion(1).travel,1);
  for(const shot of next.shots){
    let last=0;
    for(let i=0;i<shot.frames;i++){
      const values=tearMotion(i/(shot.frames-1));
      assert.ok(values.travel>=last&&values.travel<=1);
      assert.ok(values.height>0&&values.width>0);
      assert.ok(values.blink>=0&&values.blink<=1);
      last=values.travel;
      const frame=framing(shot,shot.actor,i);
      assert.equal(frame.flip,shot.actor?1:-1);
      assert.ok(frame.k>4&&frame.k<5);
    }
    assert.notEqual(dialoguePictureKey(book,shot),dialoguePictureKey(book,old.shots[shot.index]));
  }
  const saved=await saveDialogue(book,signal);
  assert.deepEqual(await loadDialogue(new File([saved.blob],saved.name),signal),book);
});

const starting:Opening={title:'  Der Schlüssel  ',series:'  Stadt aus Sand  ',raw:'Ari: Wo?\nTom: Hier!',setting:'train',light:'dawn'};
function shelfFixture(){
  const records=new Map<string,{entry:Edition;blob:Blob}>();
  const shelf:FilmBooks={
    async add(entry,blob,s){
      s?.throwIfAborted();
      const old=records.get(entry.id);
      if(old)return {entry:old.entry,created:false};
      const next=readEdition(entry);
      records.set(entry.id,{entry:next,blob});
      return {entry:next,created:true};
    },
    async read(entry){
      const record=records.get(entry.id);
      checkEntry(record?.entry,entry);
      return record!.blob;
    },
    async list(){return asCatalog([...records.values()].map(v=>v.entry));},
    async remove(entry){checkEntry(records.get(entry.id)?.entry,entry);records.delete(entry.id);}
  };
  return {shelf,records};
}

async function recordingFixture(samples:number,period:number){
  const pcm=sample(samples,false);
  for(let i=0;i<samples;i++)pcm.channels[0][i]=.18*Math.sin(i/period);
  const file=new File([audioBufferToWavBytes(pcm)],'Aufnahme.wav',{type:'audio/wav'});
  return dialogueRecording(file,signal);
}

// Node lacks Web Audio. MediaBunny still decodes the real 48 kHz PCM bytes.
// Provide the buffer methods used to copy those samples, with no resampling.
function pcmContext(t:TestContext){
  class PcmBuffer {
    readonly numberOfChannels:number;
    readonly length:number;
    readonly sampleRate:number;
    readonly data:Float32Array[];
    constructor({numberOfChannels,length,sampleRate}:AudioBufferOptions){
      this.numberOfChannels=numberOfChannels??1;
      this.length=length;
      this.sampleRate=sampleRate;
      this.data=Array.from({length:this.numberOfChannels},()=>new Float32Array(length));
    }
    getChannelData(index:number){return this.data[index];}
    copyToChannel(source:Float32Array,index:number){this.data[index].set(source);}
  }
  const overrides={
    AudioBuffer:PcmBuffer,
    OfflineAudioContext:class{
      createBuffer(numberOfChannels:number,length:number,sampleRate:number){
        return new PcmBuffer({numberOfChannels,length,sampleRate});
      }
    },
  };
  for(const [key,value] of Object.entries(overrides)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{
      if(previous)Object.defineProperty(globalThis,key,previous);
      else Reflect.deleteProperty(globalThis,key);
    });
  }
}

test('alternative takes retain their original audio and the active take controls only its own shot',async t=>{
  pcmContext(t);
  const a=await recordingFixture(rate/2,11),b=await recordingFixture(rate,19),c=await recordingFixture(rate*3,23);
  const book=scriptFromText('Ari: Wo?\nTom: Hier!');
  book.lines[0]={...book.lines[0],track:a};
  book.lines[1]={...book.lines[1],track:a};
  const baseline=book.lines[0];
  const cached=trimDialogueCache(book,new Map());
  const withSpare=attachDialogueTrack(baseline,b,false);
  assert.equal(withSpare.track,a);
  assert.throws(()=>attachDialogueTrack(withSpare,b,false),/bereits an der Zeile/);
  const compared={...book,lines:[withSpare,book.lines[1]]};
  assert.deepEqual(trimDialogueCache(compared,new Map()).keys,cached.keys);
  const selected=attachDialogueTrack(withSpare,b,true);
  assert.deepEqual(selected.alternatives,[a]);
  const changed={...book,lines:[selected,book.lines[1]]};
  const newPlan=directScript(changed);
  assert.equal(newPlan.shots[0].line.file,b.file);
  assert.equal(newPlan.shots[1].line.file,a.file);
  assert.notDeepEqual(newPlan.shots[0].mouth,directScript(book).shots[0].mouth);
  const cache:DialogueCache=new Map(cached.keys.map((key,i)=>[key,{file:new File(['test'],'shot.mp4'),
    frames:cached.shots[i].frames,width:1280,height:720,setup:'test'}]));
  const rechecked=trimDialogueCache(changed,cache);
  assert.equal(rechecked.ready,1);
  assert.ok(cache.has(cached.keys[1]));
  assert.deepEqual(attachDialogueTrack(attachDialogueTrack(selected,undefined,true),b,true),selected);
  const full=attachDialogueTrack(selected,c,false);
  assert.throws(()=>attachDialogueTrack(full,{...c,digest:'c'.repeat(64)},false),/drei Aufnahmen/);
  assert.equal(book.lines[0],baseline);
  const reordered=scriptFromText('Tom: Hier!\nAri: Wo?',changed);
  assert.equal(reordered.lines[1].alternatives?.[0],a);
  assert.equal(scriptFromText('Ari: Woanders?',changed).lines[0].alternatives,undefined);
  const timed={...changed,lines:[{...full,camera:'run' as const},changed.lines[1]]};
  timed.cast=[timed.cast[0],{...timed.cast[1],look:'hood'}];
  assert.doesNotThrow(()=>directScript(timed));
  assert.throws(()=>directScript({...timed,lines:[attachDialogueTrack(timed.lines[0],c,true),timed.lines[1]]}),/zu lang/);
});

test('dialogue books and series restore every take without altering prior saved editions',async t=>{
  pcmContext(t);
  const a=await recordingFixture(rate/2,11),b=await recordingFixture(rate,19);
  const first=newProduction(starting);
  first.lines[0].track=a;
  first.lines[1].track=a;
  const {shelf,records}=shelfFixture();
  const before=await rememberEdition(shelf,{book:first,others:[]},signal);
  const asFile=(blob:Blob)=>new File([blob],'Dialog.zero');
  const original=records.get(before.entry.id)!.blob;
  const old=await openPackage([asFile(original)],300000,10_000_000,signal,true);
  assert.equal(old?.manifest.version,'ZERO-Dialog-1');
  assert.equal(old?.media.size,a.file.size);
  const book={...first,lines:[attachDialogueTrack(first.lines[0],b,false),first.lines[1]]};
  const saved=await rememberEdition(shelf,{book,others:[]},signal);
  assert.notEqual(saved.entry.id,before.entry.id);
  assert.equal(records.size,2);
  assert.equal(records.get(before.entry.id)!.blob,original);
  const recovered=await openEdition(shelf,saved.entry,signal);
  const loaded=recovered.book.lines[0];
  assert.equal(loaded.track?.digest,a.digest);
  assert.equal(loaded.alternatives?.[0].digest,b.digest);
  assert.deepEqual(await loaded.alternatives?.[0].file.arrayBuffer(),await b.file.arrayBuffer());
  const newFile=asFile(records.get(saved.entry.id)!.blob);
  const parts=(await openPackage([newFile],300000,10_000_000,signal,true))!;
  assert.equal(parts.manifest.version,'ZERO-Dialog-2');
  assert.equal(parts.media.size,a.file.size+b.file.size);
  assert.equal((await saveDialogue(recovered.book,signal)).id,saved.entry.id);
  const invalid=new Uint8Array(await newFile.arrayBuffer());
  invalid[invalid.length-2]^=127;
  await assert.rejects(loadDialogue(asFile(new Blob([invalid])),signal));
  await assert.rejects(loadDialogue(asFile(newFile.slice(0,-10)),signal));
  for(const manifest of [
    {...parts.manifest,version:'ZERO-Dialog-1'},
    {...parts.manifest,lines:[{...parts.manifest.lines[0],alternatives:[parts.manifest.lines[0].audio]},parts.manifest.lines[1]]},
  ]){
    const forged=await makePackage('Dialog',manifest,[parts.media],300000,signal);
    await assert.rejects(loadDialogue(asFile(forged.blob),signal));
  }
  const episode=continueSeries({book,others:[]},'Der zweite Schlüssel','Ari: Komm.\nTom: Ja.',false);
  const series=await saveSeries(episode,signal);
  const loadedSeries=await readProjectFile(asFile(series.blob),signal);
  assert.equal(loadedSeries.others[0].lines[0].alternatives?.[0].digest,b.digest);
  assert.equal(loadedSeries.book.lines[0].track,undefined);
});

test('assigning a memo keeps each previous take, and a full line leaves the entire book untouched',async t=>{
  pcmContext(t);
  const first=newProduction(starting);
  const a=await recordingFixture(rate/2,11),b=await recordingFixture(rate,19);
  first.lines[0].track=a;
  first.lines[1].track=b;
  const pcm=sample(rate*3,false);
  for(let i=rate/4;i<rate*3/4;i++)pcm.channels[0][i]=.18*Math.sin(i/11);
  for(let i=rate*2;i<rate*5/2;i++)pcm.channels[0][i]=.18*Math.sin(i/23);
  const memo=new File([audioBufferToWavBytes(pcm)],'Sprachmemo.wav',{type:'audio/wav'});
  const result=await planMemo(first,memo,'both',700,signal,()=>{});
  assert.equal(result.replaced,2);
  for(const [index,original] of [a,b].entries()){
    assert.equal(first.lines[index].track,original);
    assert.notEqual(result.book.lines[index].track?.digest,original.digest);
    assert.deepEqual(result.book.lines[index].alternatives,[original]);
  }
  const c=await recordingFixture(rate*3,23);
  const full={...first,lines:[first.lines[0],{...first.lines[1],alternatives:[a,c]}]};
  await assert.rejects(planMemo(full,memo,'both',700,signal,()=>{}),/drei Aufnahmen/);
  assert.equal(full.lines[0].track,a);
  assert.equal(full.lines[1].track,b);
  assert.deepEqual(full.lines[1].alternatives,[a,c]);
});
test('new projects start with original roles, validated credits and a clean first episode',()=>{
  const book=newProduction(starting);
  assert.deepEqual(book.credits,{title:'Der Schlüssel',series:'Stadt aus Sand',season:1,episode:1});
  assert.equal(book.setting,'train');assert.equal(book.light,'dawn');
  assert.equal(lineText(book),starting.raw);
  assert.deepEqual(book.cast.map(c=>c.name),['Ari','Tom']);
  assert.ok(book.lines.every(l=>!l.track));
  book.lines[0].track=track(72000);
  book.cast[0].name='Changed';
  for(const name of ['Mika','Zweite Rolle','Ida']){
    const one=newProduction({...starting,raw:name+': Allein.',series:'   '});
    assert.deepEqual(one.credits,{title:'Der Schlüssel',series:'',episode:1});
    const role=one.lines[0].actor;
    assert.equal(one.cast[role].name,name);
    assert.ok(['Zweite Rolle','Weitere Rolle'].includes(one.cast[1-role].name));
    assert.ok(!one.lines[0].track);
    assert.equal(new Set(one.cast.map(c=>c.name)).size,2);
  }
  for(const change of [{title:' '},{title:'a'.repeat(49)},{series:'s'.repeat(37)},{raw:''},{raw:'Ohne Namen'},
    {raw:'Ari: X\nTom: Y\nIsa: Z'},{raw:'Tom: '+'a'.repeat(133)},{light:'dim'},{setting:'missing'}])
    assert.throws(()=>newProduction({...starting,...change} as Opening));
});
test('device saves are immutable, repeated saves are verified, and downloads preserve native bytes',async()=>{
  const {shelf,records}=shelfFixture();
  const book=newProduction(starting);
  const a=await rememberEdition(shelf,{book,others:[]},signal);
  const again=await rememberEdition(shelf,{book,others:[]},signal);
  assert.ok(a.created);assert.equal(again.created,false);
  assert.deepEqual(again.entry,a.entry);
  assert.equal(records.size,1);
  const changed=await rememberEdition(shelf,{book:{...book,light:'night'},others:[]},signal);
  assert.ok(changed.created);assert.notEqual(changed.entry.id,a.entry.id);
  assert.equal(changed.entry.light,'night');
  assert.equal(a.entry.setting,'train');
  const first=await verifiedEdition(shelf,a.entry,signal);
  assert.deepEqual(first.data,{book,others:[]});
  const native=await saveDialogue(book,signal);
  assert.equal(first.name,native.name);
  assert.deepEqual(await first.blob.arrayBuffer(),await native.blob.arrayBuffer());
  assert.deepEqual(await readProjectFile(new File([native.blob],'renamed'),signal),first.data);
  assert.equal(records.size,2);
  const bad=new Uint8Array(await first.blob.arrayBuffer());
  bad[bad.length-4]^=1;
  records.get(a.entry.id)!.blob=new Blob([bad]);
  await assert.rejects(rememberEdition(shelf,{book,others:[]},signal));
  await assert.rejects(verifiedEdition(shelf,a.entry,signal));
  assert.equal((await openEdition(shelf,changed.entry,signal)).book.light,'night');
  assert.equal(records.size,2);
});
test('the project shelf keeps a whole season and a single book distinct and checks catalogue claims against content',async()=>{
  const {shelf}=shelfFixture();
  const start={book:newProduction(starting),others:[]};
  const next=continueSeries(start,'Die Tür','Tom: Offen.\nAri: Danke.',false);
  const {entry}=await rememberEdition(shelf,next,signal);
  assert.deepEqual([entry.kind,entry.episodes,entry.lines,entry.voices,entry.title],['series',2,4,0,'Die Tür']);
  const native=await saveSeries(next,signal);
  const file=new File([native.blob],'unrelated.name');
  const copy=await verifiedEdition(shelf,entry,signal);
  assert.deepEqual(await copy.blob.arrayBuffer(),await file.arrayBuffer());
  assert.equal(copy.name,native.name);
  assert.deepEqual(await readProjectFile(file,signal),copy.data);
  assert.deepEqual(copy.data.book.credits,next.book.credits);
  assert.equal(copy.data.others.length,1);
  for(const diff of [{title:'Falscher Titel'},{light:'night'},{setting:'quay'},{lines:5},{voices:1},{id:'e'.repeat(64)},
    {size:entry.size+1},{kind:'dialog',episodes:1}])
    await assert.rejects(readProjectFile(file,signal,undefined,{...entry,...diff} as Edition));
  const other=await makePackage('Schnitt',{version:'ZERO-Schnitt-1'},[],300000,signal);
  await assert.rejects(readProjectFile(new File([other.blob],other.name),signal),/Dialogbuch/);
  await assert.rejects(readProjectFile({size:bookLimit+1} as File,signal),/500 MiB/);
});
test('catalogue corruption and stale deletes do not hide or remove a newer copy',async()=>{
  const {shelf}=shelfFixture();
  const data={book:newProduction(starting),others:[]};
  const {entry}=await rememberEdition(shelf,data,signal);
  const bad=[null,{},...[{title:' '},{title:'\u0000'},{time:NaN},{stamp:'old'},{size:bookLimit+1},{id:'x'.repeat(64)},
     {lines:0},{episodes:2},{voices:3},{setting:'invalid'},{light:'invalid'},{kind:'series',series:''}].map(v=>({...entry,...v}))];
  const later={...entry,id:'b'.repeat(64),time:entry.time+1};
  const result=asCatalog([entry,...bad,later]);
  assert.equal(result.invalid,bad.length);assert.deepEqual(result.items,[later,entry]);
  await shelf.remove(entry);
  const replacement=await rememberEdition(shelf,data,signal);
  assert.equal(replacement.entry.id,entry.id);
  assert.notEqual(replacement.entry.stamp,entry.stamp);
  await assert.rejects(shelf.remove(entry),/anderen Fenster/);
  await assert.rejects(openEdition(shelf,entry,signal),/anderen Fenster/);
  assert.deepEqual(await openEdition(shelf,replacement.entry,signal),data);
});
test('quota, cancellation and verification failures never report success or overwrite an earlier edition',async()=>{
  const {shelf,records}=shelfFixture();
  const data={book:newProduction(starting),others:[]};
  const {entry}=await rememberEdition(shelf,data,signal);
  const next={book:{...data.book,light:'night' as const},others:[]};
  const abort=new AbortController();
  await assert.rejects(rememberEdition(shelf,next,abort.signal,v=>{if(v===45)abort.abort();}),{name:'AbortError'});
  await assert.rejects(rememberEdition(shelf,next,AbortSignal.abort()),{name:'AbortError'});
  await assert.rejects(openEdition(shelf,entry,AbortSignal.abort()),{name:'AbortError'});
  await assert.rejects(readProjectFile(new File([],'empty'),AbortSignal.abort()),{name:'AbortError'});
  const full={...shelf,async add(){throw new DOMException('Full','QuotaExceededError');}};
  await assert.rejects(rememberEdition(full,next,signal),{name:'QuotaExceededError'});
  const blocked={...shelf,async read(){throw Error('offline');}};
  await assert.rejects(rememberEdition(blocked,data,signal),/offline/);
  assert.equal(records.size,1);
  assert.deepEqual(await openEdition(shelf,entry,signal),data);
});

test('moving addresses preserves native files, distinct edits and the selected episode',async()=>{
  const {shelf,records}=shelfFixture();
  const first={book:newProduction(starting),others:[]};
  const original=await saveDialogue(first.book,signal);
  const changed=await saveDialogue({...first.book,light:'night'},signal);
  const single=await saveSeries(first,signal);
  const next=continueSeries(first,'Die Tür','Tom: Offen.\nAri: Danke.',false);
  const series=await saveSeries(next,signal);
  const packages=[original,changed,single,series];
  const files=packages.map(item=>new File([item.blob],'Kopie.zero'));
  const damaged=new Uint8Array(await series.blob.arrayBuffer());
  damaged[damaged.length-4]^=1;
  const result=await importEditions(shelf,[files[0],new File(['{}'],'alt.zero'),files[1],files[2],
    new File([damaged],'kaputt.zero'),files[3],new File([original.blob],'anderer Name.zero')],signal);
  assert.deepEqual(result,{added:4,existing:1,failed:['alt.zero','kaputt.zero'],remaining:0});
  assert.equal(records.size,4);
  for(const item of packages){
    const stored=records.get(item.id)!;
    const checked=await verifiedEdition(shelf,stored.entry,signal);
    assert.deepEqual(await checked.blob.arrayBuffer(),await item.blob.arrayBuffer());
  }
  assert.equal(records.get(single.id)!.entry.kind,'series');
  assert.equal(records.get(single.id)!.entry.episodes,1);
  const restored=await openEdition(shelf,records.get(series.id)!.entry,signal);
  assert.deepEqual(restored,await loadSeries(files[3],signal));
  assert.deepEqual(restored.book.credits,next.book.credits);
  assert.deepEqual(restored.others[0].credits,first.book.credits);
  assert.equal((await openEdition(shelf,records.get(changed.id)!.entry,signal)).book.light,'night');
  assert.deepEqual(await importEditions(shelf,files,signal),{added:0,existing:4,failed:[],remaining:0});
});

test('transfer never replaces or reports success for an unreadable earlier copy',async()=>{
  const {shelf,records}=shelfFixture();
  const book=newProduction(starting);
  const {entry}=await rememberEdition(shelf,{book,others:[]},signal);
  const file=new File([records.get(entry.id)!.blob],'Original.zero');
  const broken=new Blob(['unlesbar']);
  records.get(entry.id)!.blob=broken;
  assert.deepEqual(await importEditions(shelf,[file],signal),
    {added:0,existing:0,failed:['Original.zero'],remaining:0});
  assert.equal(records.get(entry.id)!.blob,broken);
  assert.equal(records.get(entry.id)!.entry.stamp,entry.stamp);
});

test('transfer stops on quota or cancellation and can resume with the same files',async()=>{
  const {shelf,records}=shelfFixture();
  const files:File[]=[];
  for(const title of ['Eins','Zwei','Drei']){
    const copy=await saveDialogue(newProduction({...starting,title}),signal);
    files.push(new File([copy.blob],title+'.zero'));
  }
  let writes=0;
  const limited:FilmBooks={...shelf,async add(...args){
    if(++writes===2)throw new DOMException('Full','QuotaExceededError');
    return shelf.add(...args);
  }};
  assert.deepEqual(await importEditions(limited,files,signal),{added:1,existing:0,failed:[],remaining:2,stopped:'quota'});
  assert.equal(writes,2);
  assert.equal(records.size,1);
  const stop=new AbortController();
  await assert.rejects(importEditions(shelf,files,stop.signal,(_,label)=>{
    if(label.startsWith('3 von'))stop.abort();
  }),{name:'AbortError'});
  assert.equal(records.size,2);
  await assert.rejects(importEditions(shelf,files,AbortSignal.abort()),{name:'AbortError'});
  assert.deepEqual(await importEditions(shelf,files,signal),{added:1,existing:2,failed:[],remaining:0});
  assert.equal(records.size,3);
});

test('a browser refusing Blob storage stops a transfer without blaming valid files',async()=>{
  const {shelf,records}=shelfFixture();
  const item=await saveDialogue(newProduction(starting),signal);
  const file=new File([item.blob],'Kopie.zero');
  for(const name of ['UnknownError','SecurityError','NotAllowedError','DataCloneError','InvalidStateError']){
    let attempts=0;
    const refused={...shelf,async add(){attempts++;throw new DOMException('Cannot persist this Blob',name);}};
    const report=await importEditions(refused,[new File(['{}'],'alt.zero'),file,file],signal);
    assert.deepEqual(report,{added:0,existing:0,failed:['alt.zero'],remaining:2,stopped:'unavailable'});
    assert.equal(attempts,1);
    assert.equal(records.size,0);
  }
  assert.deepEqual(await importEditions(shelf,[file],signal),{added:1,existing:0,failed:[],remaining:0});
});
