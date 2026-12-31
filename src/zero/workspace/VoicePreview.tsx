import {useEffect,useState} from 'react';

export function VoicePreview({file,label='Eigene Aufnahme'}:{file:File;label?:string}){
  const [url,setUrl]=useState('');
  useEffect(()=>{
    const next=URL.createObjectURL(file);
    setUrl(next);
    return ()=>URL.revokeObjectURL(next);
  },[file]);
  return url?<audio aria-label={label} controls preload="metadata" className="max-w-full w-full" src={url}/>:null;
}
