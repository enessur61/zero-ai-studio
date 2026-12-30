import fs from 'node:fs'
import {createSpectrumReader} from '../../../src/zero/studio/speechSpectrum.ts'
const folder=process.argv[2]
if(!folder)throw Error('Pass the folder produced by vowels.mjs')
const files=JSON.parse(fs.readFileSync(folder+'/index.json'))
const read=createSpectrumReader()
for(const hz of [22050,44100,48000]){
 const counts=Array.from({length:8},()=>[0,0,0,0])
 let total=0,correct=0,eligible=0,pass=0
 const t0=performance.now()
 for(const fi of files.filter(v=>v.test)){
  const b=fs.readFileSync(folder+'/'+fi.file)
  const data=Float32Array.from(new Int16Array(b.buffer,b.byteOffset+44,(b.length-44)/2),v=>v/32768)
  const samples=hz===22050?data:Float32Array.from({length:Math.floor(data.length*hz/22050)},(_,i)=>{
   const p=i*22050/hz,k=Math.floor(p);return data[k]+((data[k+1]??data[k])-data[k])*(p-k)
  })
  let windows=[]
  for(let f=370;f<data.length-370;f+=175){
   const q=[0,0,0,0]
   for(let i=0;i<400;i++){
    const p=f+(i-199.5)*(22050/16000),k=Math.floor(p)
    const v=data[k]+(data[k+1]-data[k])*(p-k)
    q[i/100|0]+=v*v
   }
   windows.push([f,Math.sqrt(q.reduce((x,y)=>x+y)/400),Math.sqrt(Math.min(...q)/100)])
  }
  const peak=Math.max(...windows.map(u=>u[1]))
  for(const [f,rms,sub]of windows){
   if(rms<=peak*.12||sub<=peak*.038)continue
   const c=Math.round(f*hz/22050)
   let p=read(samples,hz,c-Math.ceil(hz*.013),c+Math.ceil(hz*.013)+1)
   const hit=Number(p?.code===fi.group)
   total++;correct+=hit
   const stats=counts[fi.group-1]
   stats[0]++;stats[1]+=hit
   if(p?.confidence>=.7){eligible++;pass+=hit;stats[2]++;stats[3]+=hit}
  }
 }
 console.log(JSON.stringify({hz,total,correct,eligible,pass,counts,ms:Math.round(performance.now()-t0)}))
}
