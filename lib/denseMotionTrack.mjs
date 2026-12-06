// Uniform-time signed hundredths, hex bytes for safe storage in scene text.
const maxCount=stride=>stride===14?240:stride===26?128:0;
const unit=v=>Math.max(0,Math.min(1,Number.isFinite(v)?v:0));
export function encodeDenseBodyCue(rows,stride){
  if(!Array.isArray(rows)||rows.length<2||rows.length>maxCount(stride))throw new Error('Ungültige HD-Bewegungsspur.');
  let hex='';
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==stride||row.some(v=>!Number.isInteger(v)||v < -100||v>100)||row[1]<0)throw new Error('Ungültiger HD-Bewegungskanal.');
    hex+=row.map(v=>(v+100).toString(16).padStart(2,'0')).join('');
  }
  return 'Körperspur HD: '+stride+':'+hex+'.';
}
export function denseBodyTrack(context){
  if(typeof context!=='string'||context.length>8192||/Körperspur:/iu.test(context))return undefined;
  if([...context.matchAll(/Körperspur HD:/giu)].length!==1)return undefined;
  const match=/(?:^|[.!?\n]\s*)Körperspur HD:\s*(14|26):([0-9a-f]{56,6720})(?=\s*[.!?\n]|\s*$)/iu.exec(context);
  if(!match)return undefined;
  const stride=Number(match[1]),hex=match[2],length=hex.length/2,count=length/stride;
  if(!Number.isInteger(count)||count<2||count>maxCount(stride))return undefined;
  const data=new Int8Array(length);
  for(let i=0;i<length;i++){
    const value=parseInt(hex.slice(i*2,i*2+2),16)-100;
    if(value < -100||value>100||(i%stride===1&&value<0))return undefined;
    data[i]=value;
  }
  return {data,stride,count};
}
export function sampleDenseBody(track,progress){
  if(!track)return undefined;
  const position=unit(progress)*(track.count-1),lo=Math.floor(position),hi=Math.min(track.count-1,lo+1),t=position-lo;
  const channel=i=>(track.data[lo*track.stride+i]*(1-t)+track.data[hi*track.stride+i]*t)/100;
  const vector=i=>[channel(i),channel(i+1),channel(i+2)];
  const result={lean:channel(0),crouch:channel(1),leftHand:vector(2),rightHand:vector(5),leftFoot:vector(8),rightFoot:vector(11)};
  if(track.stride===26)Object.assign(result,{leftElbow:vector(14),rightElbow:vector(17),leftKnee:vector(20),rightKnee:vector(23)});
  return result;
}
