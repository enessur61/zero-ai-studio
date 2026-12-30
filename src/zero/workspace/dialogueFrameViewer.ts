import {StudioOperationLease} from '../kernel/studioOperationLease.ts';
import {awaitVideoRead} from '../../../lib/videoValidation.ts';
import {reviewCaption,type FrameReader,type ReviewFrame} from '../studio/dialogueFrames.ts';

const control='min-h-[44px] min-w-0 rounded-lg border border-sky-300/30 px-1 text-sm font-semibold text-sky-100 disabled:opacity-50';
function button(label:string,action:()=>void,stretch=false) {
  const b=document.createElement('button');
  b.type='button';
  b.className=control+(stretch?' w-full':'');
  b.textContent=label;
  b.addEventListener('click',action);
  return b;
}

/** Shared by the Studio and the read-only local ZIP viewer. The owner
 * disposes on selection, activity or project changes. Each request is
 * attached to this single measurement and never updates its verdict. */
export function mountDialogueFrames(node:HTMLElement,anchor:number,reader:FrameReader) {
  const lease=new StudioOperationLease();
  lease.mount();
  let active:AbortController|undefined;
  const panel=document.createElement('div');
  panel.className='frame-viewer min-w-0 space-y-2';
  node.replaceChildren(panel);
  const open=button('Bild für Bild ansehen',()=>void load(),true);
  const note=document.createElement('p');
  note.className='text-xs text-slate-200';
  note.setAttribute('role','status');
  function close(){
    active?.abort();
    active=undefined;
    note.textContent='';
    panel.replaceChildren(open);
  }
  function show(frames:ReviewFrame[]){
    const mid=frames.findIndex(f=>f.frame===anchor);
    if(mid<0)throw Error('Missing centre frame');
    let index=mid;
    const figure=document.createElement('figure');
    const strip=document.createElement('div');
    strip.className='frame-crop overflow-x-auto rounded-lg';
    const img=document.createElement('img');
    img.width=720;
    img.height=488;
    img.className='block h-auto w-full';
    strip.append(img);
    const caption=document.createElement('figcaption');
    caption.setAttribute('aria-live','polite');
    caption.className='pt-1 text-xs text-amber-100';
    figure.append(strip,caption);
    const nav=document.createElement('div');
    nav.className='frame-controls grid grid-cols-3 gap-1';
    const prev=button('Zurück',()=>display(index-1));
    const centre=button('Messbild',()=>display(mid));
    const next=button('Weiter',()=>display(index+1));
    nav.append(prev,centre,next);
    const zoom=button('Vergrößern',()=>{
      const large=zoom.getAttribute('aria-pressed')!=='true';
      zoom.setAttribute('aria-pressed',String(large));
      zoom.textContent=large?'Verkleinern':'Vergrößern';
      img.className=large?'wide block h-auto w-[200%] max-w-none':'block h-auto w-full';
      strip.scrollLeft=(strip.scrollWidth-strip.clientWidth)/2;
    });
    zoom.setAttribute('aria-pressed','false');
    const exit=button('Schließen',()=>{close();open.focus({preventScroll:true});});
    const options=document.createElement('div');
    options.className='frame-options grid grid-cols-2 gap-1';
    options.append(zoom,exit);
    const help=document.createElement('p');
    help.className='text-xs leading-relaxed text-slate-300';
    help.textContent='Ein Schritt entspricht 1/24 Sekunde. Die Bewertung gilt nur für das Messbild. Vergrößert kannst du seitlich wischen.';
    function display(i:number) {
      if(!frames[i])return;
      index=i;
      const {frame,picture}=frames[i];
      img.src=picture;
      img.alt='Einzelbild '+(frame+1);
      caption.textContent=reviewCaption(frame,anchor);
      prev.disabled=i===0;
      next.disabled=i===frames.length-1;
      centre.disabled=i===mid;
    }
    display(mid);
    panel.replaceChildren(figure,nav,options,help);
  }
  async function load(){
    if(active)return;
    const op=lease.beginForeground();
    if(!op)return;
    active=op;
    const stop=button('Laden abbrechen',()=>op.abort(),true);
    note.textContent='Einzelbilder aus der MP4 lesen …';
    panel.replaceChildren(note,stop);
    const timer=setTimeout(()=>op.abort(),25000);
    try{
      const frames=await awaitVideoRead(()=>reader(anchor,op.signal),op.signal);
      op.signal.throwIfAborted();
      if(lease.owns(op))show(frames);
    }catch{
      if(active===op){
        note.textContent=op.signal.aborted?'Laden beendet. Die Messung bleibt erhalten.':
          'Einzelbilder nicht verfügbar. Du kannst die Stelle im Film abspielen.';
        panel.replaceChildren(note,open);
      }
    }finally{
      clearTimeout(timer);
      if(active===op)active=undefined;
      lease.finish(op);
    }
  }
  close();
  return ()=>{
    active=undefined;
    lease.dispose();
    panel.replaceChildren();
    panel.remove();
  };
}
