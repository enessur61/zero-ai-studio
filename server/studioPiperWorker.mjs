// Optional, explicitly registered private preview CPU voice. No public model
// source or worker URL, no disk writes. Only one inference at a time.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import speech from 'espeak-ng';
import { InferenceSession, Tensor, env } from 'onnxruntime-web';
import { piperLine, piperSymbols, durationCues, piperModelDigest, piperConfigDigest } from '../src/zero/studio/piperPronunciation.mjs';
import { encodePiperTake } from '../src/zero/studio/piperTake.mjs';

globalThis.fetch = async () => { throw Error('Offline voice'); };
env.wasm.numThreads = 1;
env.wasm.proxy = false;
env.logLevel = 'error';
const require = createRequire(import.meta.url);

// Reuse the protobuf schema shipped with the pinned runtime. The original
// file remains untouched. Expose the exact duration prediction consumed by
// this one synthesis, avoiding a second (stochastic) inference for alignment.
async function open() {
  const verify = async (path, length, digest) => {
    const data = await readFile(path);
    if (data.length !== length || createHash('sha256').update(data).digest('hex') !== digest) throw Error('Unbekanntes Modell.');
    return data;
  };
  const config = JSON.parse((await verify(workerData.path+'.json',5033,piperConfigDigest)).toString('utf8'));
  const { onnx } = require('../node_modules/onnxruntime-web/lib/onnxjs/ort-schema/protobuf/onnx.js');
  const model = onnx.ModelProto.decode(await verify(workerData.path,63516051,piperModelDigest));
  const durations = '/Ceil_output_0';
  if (config.num_speakers !== 1 || config.hop_length !== 256 || config.audio.sample_rate !== 22050 ||
      !model.graph.node.some(n=>n.opType==='Ceil' && n.output[0]===durations) ||
      !model.graph.node.some(n=>n.opType==='CumSum' && n.input[0]===durations)) throw Error('Unbekannte Zeitachse.');
  model.graph.output.push(onnx.ValueInfoProto.create({name:durations,
    type:{tensorType:{elemType:1,shape:{dim:[{dimValue:1},{dimValue:1},{dimParam:'phonemes'}]}}}}));
  const data = onnx.ModelProto.encode(model).finish();
  const session = await InferenceSession.create(data, {executionProviders:['wasm']});
  return { session, config, durations };
}

let backend;
async function render({ text, lengthScale, noise }) {
  if (!piperLine(text) || !Number.isFinite(lengthScale) || lengthScale<.94 || lengthScale>1.07 ||
      !Number.isFinite(noise) || noise<.42 || noise>.8) throw Error('Unzulässige Sprechparameter.');
  const { session, config, durations } = await (backend ??= open());
  const engine = await speech({ print:()=>{}, printErr:()=>{},
    arguments:['-b','1','-v','de','-q','--ipa=1','--phonout','speech.txt','--',text] });
  const ipa = engine.FS.readFile('speech.txt',{encoding:'utf8'});
  const { ids, labels } = piperSymbols(text,ipa,config.phoneme_id_map);
  const output = await session.run({
    input:new Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]),
    input_lengths:new Tensor('int64',BigInt64Array.of(BigInt(ids.length)),[1]),
    scales:new Tensor('float32',Float32Array.of(config.inference.noise_scale,lengthScale,noise),[3]),
  });
  const pcm = output.output.data;
  const cues = durationCues(labels,output[durations].data,pcm.length);
  return encodePiperTake(pcm,cues);
}
parentPort.on('message', async request => {
  try {
    const bytes=await render(request);
    parentPort.postMessage({bytes},[bytes.buffer]);
  } catch {
    // No text, audio, configuration details or system paths in errors.
    parentPort.postMessage({error:true});
  }
});
