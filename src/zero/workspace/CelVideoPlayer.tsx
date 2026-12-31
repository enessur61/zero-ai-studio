import {useEffect,useRef,useState,type RefObject} from 'react';
import {cutLimit} from '../studio/celCut.ts';
import {awaitVideoRead} from '../../../lib/videoValidation.ts';

type Source={file:Blob;url:string};
type Props={file:Blob;name:string;muted:boolean;compact?:boolean;playerRef?:RefObject<HTMLVideoElement|null>};

/** Native playback can fail after an independent decode of the same MP4.
 * A retry only renews a disposable preview. Never alter the exported file,
 * rerun the encoder or submit a job in response to a media element event. */
export function CelVideoPlayer({file,name,muted,compact=false,playerRef}:Props){
  const [source,setSource]=useState<Source>();
  const [attempt,setAttempt]=useState(0);
  const [problem,setProblem]=useState<'stalled'|'failed'>();
  const ownPlayer=useRef<HTMLVideoElement>(null);
  const player=playerRef??ownPlayer;
  const url=source?.file===file?source.url:undefined;
  const last=useRef(file);

  useEffect(()=>{
    const abort=new AbortController();
    const {signal}=abort;
    let activeUrl:string|undefined;
    let readTimer:number|undefined;
    const retry=last.current===file&&attempt>0;
    last.current=file;
    setSource(undefined);
    setProblem(undefined);
    void (async()=>{
      try{
        let asset=file;
        if(retry){
          // Make a single contiguous MP4 on request only. Drawing and cut
          // outputs are separately limited before they reach this player.
          if(!file.size||file.size>=cutLimit)throw Error('size');
          readTimer=window.setTimeout(()=>{setProblem('failed');abort.abort();},15000);
          const data=await awaitVideoRead(()=>file.arrayBuffer(),signal);
          if(signal.aborted)return;
          if(data.byteLength!==file.size)throw Error('truncated');
          asset=new Blob([data],{type:'video/mp4'});
        }
        activeUrl=URL.createObjectURL(asset);
        setSource({file,url:activeUrl});
      }catch{
        if(!signal.aborted)setProblem('failed');
      }finally{
        if(readTimer!==undefined)window.clearTimeout(readTimer);
      }
    })();
    return ()=>{
      if(readTimer!==undefined)window.clearTimeout(readTimer);
      abort.abort();
      if(activeUrl)URL.revokeObjectURL(activeUrl);
    };
  },[file,attempt]);

  useEffect(()=>{
    if(!url)return;
    const element=player.current;
    if(!element)return;
    let timer:number|undefined;
    function clear(){
      if(timer!==undefined)window.clearTimeout(timer);
      timer=undefined;
    }
    const waiting=()=>{
      if(timer!==undefined)return;
      timer=window.setTimeout(()=>{
        timer=undefined;
        if(!element.readyState||(!element.paused&&element.readyState<3)){
          setProblem(state=>state??'stalled');
        }
      },12000);
    };
    const ready=()=>{clear();setProblem(undefined);};
    const failed=()=>{clear();setProblem('failed');};
    element.addEventListener('waiting',waiting);
    element.addEventListener('stalled',waiting);
    element.addEventListener('playing',ready);
    element.addEventListener('loadedmetadata',ready);
    element.addEventListener('canplay',ready);
    element.addEventListener('error',failed);
    if(element.error)failed();
    else if(!element.readyState)waiting();
    return ()=>{
      clear();
      element.removeEventListener('waiting',waiting);
      element.removeEventListener('stalled',waiting);
      element.removeEventListener('playing',ready);
      element.removeEventListener('loadedmetadata',ready);
      element.removeEventListener('canplay',ready);
      element.removeEventListener('error',failed);
    };
  },[url,player]);

  return <>
    {url&&<video key={url} ref={player} aria-label={name} controls playsInline muted={muted} preload="metadata"
      className={(compact?'max-h-60':'max-h-80')+' w-full rounded-lg bg-black'} src={url}/>}
    {problem?<div className="space-y-2 rounded-xl border border-amber-200/20 bg-amber-200/5 p-3">
      <p className="text-xs leading-5 text-amber-100" role="status">{problem==='failed'?'Die Vorschau lässt sich gerade nicht abspielen.':'Die Vorschau lädt ungewöhnlich lange.'}
        {compact?' Der Clip bleibt im Schnitt.':' Du kannst die MP4 weiterhin speichern.'}</p>
      <button type="button" className="min-h-11 w-full rounded-lg border border-amber-100/35 px-3 text-xs font-medium text-amber-100"
        onClick={()=>{setProblem(undefined);setAttempt(n=>n+1);}}>Vorschau erneut laden</button>
    </div>:!url?<p role="status" className="text-xs text-slate-300">Vorschau wird geladen …</p>:null}
  </>;
}
