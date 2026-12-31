import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkLayers,distributeExposures,drawingHeader,exposurePlan,openDrawing,paintLayer} from '../src/zero/studio/celAnimation.ts';
import {drawingMatches} from '../src/zero/studio/celMovie.ts';
import {writeGraphicFrames} from '../src/zero/studio/dataFilmFrames.ts';
import {createHash} from 'node:crypto';
import {planCelArchive,readCelArchive} from '../src/zero/studio/celProject.ts';

test('reviewing the timing of a shot uses bounded thumbnails at normal, half and quarter speed',async()=>{
  const {previewFrame,reviewSize,makePencilTest}=await import('../src/zero/studio/pencilTest.ts');
  for(let n=2;n<=240;n++){
    const {width:w,height:h}=reviewSize(n,true);
    assert.equal(w*9,h*16);assert.ok(w<=640&&h<=360&&w*h*4*n<=20*1024*1024);
    assert.deepEqual(reviewSize(n,false),{height:w,width:h});
    for(const factor of [1,.5,.25])for(const i of [0,1,n-1]){
      const clock=i*1000/(24*factor);
      assert.equal(previewFrame(0,clock,factor,n),i);
      assert.equal(previewFrame(0,clock+.1,factor,n),i);
      if(i)assert.equal(previewFrame(0,clock-.1,factor,n),i-1);
    }
    assert.equal(previewFrame(n-1,3000,1,n),n-1);
    assert.equal(previewFrame(1,0,1,n),1);
  }
  for(const n of [0,1,1.3,NaN,241])assert.throws(()=>reviewSize(n,true));
  for(const x of [0,2,.1,NaN])assert.throws(()=>previewFrame(0,1000,x,24));
  for(const n of [-1,24,1.2,NaN])assert.throws(()=>previewFrame(n,1000,1,24));
  await assert.rejects(makePencilTest({drawings:[],wide:true,hd:true,repetitions:1},AbortSignal.abort(),assert.fail),{name:'AbortError'});
});

test('a traditional exposure sheet works on ones, twos, threes and longer holds with no rounded-away poses',()=>{
  const arc=exposurePlan([3,1,1,2,5],2);
  assert.deepEqual(arc.frames,[0,0,0,1,2,3,3,4,4,4,4,4,0,0,0,1,2,3,3,4,4,4,4,4]);
  assert.equal(arc.count,24);assert.equal(arc.seconds,1);
  for(const n of [2,3,7,23,67,119,120,239,240]){
    const holds=distributeExposures(n,240);
    const plan=exposurePlan(holds);
    assert.equal(plan.count,240);
    assert.equal(new Set(plan.frames).size,n);
    assert.ok(Math.max(...holds)-Math.min(...holds)<=1);
  }
  for(const holds of [[0,2],[1,1.2],[1,NaN],[1,-1],[1,240],[],[2]])assert.throws(()=>exposurePlan(holds));
  for(const repetitions of [0,2.1,Infinity,121])assert.throws(()=>exposurePlan([1,1],repetitions));
  assert.throws(()=>distributeExposures(11,10));
  assert.throws(()=>distributeExposures(11,241));
});

test('decode precedes the exact output time and cancellation cannot submit the next cell',async()=>{
  const controller=new AbortController();
  const events:string[]=[];
  const job=writeGraphicFrames({plan:[{startSec:0,durationSec:4/24,frameCount:4}],signal:controller.signal,
    async prepare(_,n){events.push('load'+n);await Promise.resolve();if(n===2)controller.abort();},
    paint(_,n){events.push('paint'+n);}},async(time,duration,key)=>{
      assert.equal(duration,1/24);
      assert.equal(key,time===0);
      events.push('encode'+(time*24));
    });
  await assert.rejects(job,{name:'AbortError'});
  assert.deepEqual(events,['load0','paint0','encode0','load1','paint1','encode1','load2']);
});

test('a corrupt layer, animation pretending to be a drawing, or unsafe bitmap never enters the browser decoder',async()=>{
  const bytes=new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
  assert.deepEqual(drawingHeader(bytes,'image/png'),{width:1,height:1});
  assert.throws(()=>drawingHeader(bytes,'image/jpeg'));
  assert.throws(()=>drawingHeader(bytes.slice(0,42),'image/png'));
  const animation=bytes.slice();animation.set([97,99,84,76],37);
  assert.throws(()=>drawingHeader(animation,'image/png'),/Animiertes/);
  const giant=bytes.slice();giant[16]=1;
  assert.throws(()=>drawingHeader(giant,'image/png'),/Pixel/);
  const fake=new File(['<svg>no raster data in this file</svg>'],'invalid.png',{type:'image/png'});
  await assert.rejects(openDrawing(fake,new AbortController().signal),/PNG/);
  const cancelled=AbortSignal.abort();
  await assert.rejects(openDrawing(fake,cancelled),{name:'AbortError'});
  assert.throws(()=>checkLayers(Array(241).fill(fake)));
  const large={type:'image/png',size:8*1024*1024} as File;
  assert.throws(()=>checkLayers(Array(27).fill(large),large),/220/);
  assert.throws(()=>checkLayers([{type:'image/heic',size:200} as File]));
});

test('complete drawings are centered without stretching and the encoded picture check catches a substituted frame',()=>{
  const calls:unknown[][]=[];
  const context={canvas:{width:1280,height:720},drawImage:(...args:unknown[])=>calls.push(args)} as unknown as CanvasRenderingContext2D;
  paintLayer(context,{width:480,height:480} as ImageBitmap);
  assert.deepEqual(calls[0].slice(1),[280,0,720,720]);
  const a=Uint8ClampedArray.of(226,34,11,255,255,255,255,255);
  assert.equal(drawingMatches(a,Uint8ClampedArray.of(226,38,12,255,253,254,255,255)),true);
  assert.equal(drawingMatches(a,new Uint8ClampedArray(a.length)),false);
  assert.equal(drawingMatches(a,a.slice(1)),false);
});

test('a project reopens the same files after a reload and rejects altered content, timing and mixed sets',async()=>{
  const tiny=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  const art=new File([tiny],'Z10.png',{type:'image/png'});
  const paint=new File([tiny],'Schnee.png',{type:'image/png'});
  const layer=new File([tiny],'A-2.png',{type:'image/png'});
  const sheet={drawings:[{file:layer,frames:1},{file:art,frames:3}],background:paint,wide:true,hd:false,repetitions:6};
  const live=new AbortController().signal;
  const archive=await planCelArchive(sheet,live);
  const file=new File([archive.blob],archive.name);
  assert.match(file.name,/\.zero$/);
  const next=await readCelArchive([file],live);
  assert.equal((await planCelArchive(next,live)).id,archive.id);
  assert.deepEqual(next.drawings.map(d=>[d.file.name,d.frames]),[['A-2.png',1],['Z10.png',3]]);
  assert.equal(next.background?.name,'Schnee.png');
  assert.deepEqual(Buffer.from(await next.drawings[0].file.arrayBuffer()),tiny);
  const raw=Buffer.from(await file.arrayBuffer());
  const offset='ZERO1\n'.length+64;
  assert.equal(raw.subarray(0,offset).toString(),'ZERO1\n'+archive.id);
  const {version,meta,parts}=JSON.parse(raw.subarray(offset+4,offset+4+raw.readUInt32BE(offset)).toString());
  for(const at of [0,20,offset,offset+20,raw.length-1]){
    const broken=Buffer.from(raw);broken[at]^=1;
    await assert.rejects(readCelArchive([new File([broken],archive.name)],live));
  }
  for(const data of [[raw,'extra'],[raw.subarray(0,raw.length-1)]]){
    await assert.rejects(readCelArchive([new File(data,archive.name)],live));
  }
  // Old JSON projects bind the ordering of all parts to their digest.
  const entries=(rows:object[])=>rows.map(row=>({...row,data:tiny.toString('base64')}));
  const single={version,meta,index:0,count:1,id:archive.id,entries:entries(parts[0])};
  assert.equal((await readCelArchive([new File([JSON.stringify(single)],'old.json')],live)).background?.name,'Schnee.png');
  const split=[parts[0].slice(0,2),parts[0].slice(2)];
  const id=createHash('sha256').update(JSON.stringify({version,meta,parts:split})).digest('hex');
  const old=split.map((group,index)=>new File([JSON.stringify({version,meta,index,count:2,id,entries:entries(group)})],index+'.json'));
  assert.deepEqual((await readCelArchive([old[1],old[0]],live)).drawings.map(d=>d.frames),[1,3]);
  await assert.rejects(readCelArchive([old[0]],live));
  await assert.rejects(readCelArchive([old[0],old[0]],live));
  await assert.rejects(readCelArchive([old[0],file],live));
  const changed=async(change:(x:ReturnType<typeof JSON.parse>)=>void)=>{
    const obj=structuredClone(single);
    change(obj);
    await assert.rejects(readCelArchive([new File([JSON.stringify(obj)],'x.json')],live));
  };
  await changed(x=>{x.meta.repetitions=5;});
  await changed(x=>{x.entries[1].frames=3;});
  await changed(x=>{x.entries[2].name='Ersatz.png';});
  await changed(x=>{x.entries.reverse();});
  await changed(x=>{x.entries[0].data=x.entries[1].data.slice(0,39)+'D'+x.entries[1].data.slice(40);});
  await changed(x=>{x.entries[1].digest='f'.repeat(64);});
  await changed(x=>{x.index=1;});
  await assert.rejects(readCelArchive([file,file],live));
  await assert.rejects(readCelArchive([file],AbortSignal.abort()),{name:'AbortError'});
  await assert.rejects(planCelArchive(sheet,AbortSignal.abort()),{name:'AbortError'});
});

test('large layers retain their original bytes in a single native project over 20 MB',async()=>{
  // Metadata-size fixture. The real browser import also decodes every layer
  // before making the restored project available.
  const tiny=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  const bytes=new Uint8Array(7_500_012);
  new DataView(bytes.buffer).setUint32(0,bytes.length-12);
  bytes.set([116,69,88,116],4);
  const big=(name:string)=>new File([tiny.subarray(0,33),bytes,tiny.subarray(33)],name,{type:'image/png'});
  const live=new AbortController().signal;
  const sheet={drawings:[{file:big('a.png'),frames:3},{file:big('b.png'),frames:2},{file:big('c.png'),frames:1}],wide:false,hd:true,repetitions:1};
  const set=await planCelArchive(sheet,live);
  assert.ok(set.blob.size>20_000_000&&set.blob.size<23_000_000);
  const file=new File([set.blob],set.name);
  const restored=await readCelArchive([file],live);
  assert.deepEqual(restored.drawings.map(d=>d.file.name),['a.png','b.png','c.png']);
  assert.equal((await planCelArchive(restored,live)).id,set.id);
  await assert.rejects(readCelArchive([new File([file.slice(0,-1)],file.name)],live));
});
