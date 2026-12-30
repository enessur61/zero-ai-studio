import type { FilmScene } from '../../types/zero.ts';
import { drawNarrativeScene3d,usesNarrativeScene3d } from '../../../lib/narrativeScene3d.ts';
import { actorDirectionForLine } from '../../../lib/narratorDirection.ts';
import { cinematicCamera } from '../../../lib/cinematicMotion.ts';
import { paintLocalShot } from '../../../lib/localShotComposition.mjs';
import { VIDEO_EXPORT_FPS as fps } from '../../../lib/videoFramePlan.ts';
import { LIP_WIDTH as width,LIP_HEIGHT as height } from './dialoguePixels.ts';
import {showingHarborResponse} from './signalRoom.ts';

export type CastTarget={scene:number;line:number;frame:number;local:number;side:0|1;progress:number;response?:number;
  group?:boolean;strength?:number;turn?:number};
type Pixels=Uint8Array|Uint8ClampedArray;
type Vote='expected'|'partner'|'unclear';

/** For the two synthetic rigs only. Compare the same camera and light with
 * each assignment. Both the upper head and the costume must independently
 * favour the same reference. Exclude the speaking mouth, captions and cells
 * in which the references are indistinguishable. A weak margin, a big error
 * with respect to BOTH pictures, or missing pixels yields no decision. */
export function compareStagePictures(pixels:Pixels,first:Pixels,second:Pixels,paired=false) {
  function region(top:number,bottom:number,left=45,right=width-45,block=6) {
    const score={cells:0,expected:0,partner:0,separation:0};
    const unknown={...score,vote:'unclear' as Vote};
    if([pixels,first,second].some(p=>p.length!==width*height*4))return unknown;
    const area=block*block*3;
    for(let y=top;y+block<=bottom;y+=block)for(let x=left;x+block<=right;x+=block) {
      let a=0,b=0,d=0;
      // Average blocks for robustness to AA, H.264 and camera rounding.
      for(let c=0;c<3;c++){
        let f=0,r1=0,r2=0;
        for(let v=y;v<y+block;v++)for(let u=x;u<x+block;u++) {
          const i=4*(u+width*v);
          if(pixels[i+3]!==255 || first[i+3]!==255 || second[i+3]!==255)return unknown;
          f+=pixels[i+c];r1+=first[i+c];r2+=second[i+c];
        }
        a+=Math.abs(f-r1)/area;b+=Math.abs(f-r2)/area;d+=Math.abs(r1-r2)/area;
      }
      if(d<15)continue;
      score.cells++;
      score.expected+=a;score.partner+=b;score.separation+=d;
    }
    const {cells,expected,partner,separation}=score;
    if(!cells)return unknown;
    const vote:Vote=cells<32 || Math.min(expected,partner)>cells*19 ||
      Math.abs(expected-partner)<.38*separation ? 'unclear' : expected<partner?'expected':'partner';
    return {cells,expected:expected/cells,partner:partner/cells,separation:separation/cells,vote};
  }
  // Brief lines and the harbour response can stay wide. Require both characters
  // separately. Do not equate group placement with a lip or speaker check.
  const head=paired?region(209,275,14,174,3):region(106,244);
  const costume=paired?region(295,352,14,174,3):region(300,354);
  const other=paired?{head:region(209,275,186,346,3),costume:region(295,352,186,346,3)}:undefined;
  const verdict:Vote=head.vote===costume.vote &&
    (!other || (head.vote===other.head.vote && head.vote===other.costume.vote)) ? head.vote:'unclear';
  return {head,costume,other,paired,verdict};
}

export function sampleCastFrames(values:readonly CastTarget[]) {
  // At most two bounded reference draws per sample even on long dialogue.
  const limit=24;
  if(values.length<=limit)return values.slice();
  return Array.from({length:limit},(_,i)=>values[Math.floor((i+.5)*values.length/limit)]);
}

/** Only an in-memory pose for the current edit. This does not save media,
 * send user input to a provider, or consult an external photo library. */
export function checkStageAssignment(ctx:CanvasRenderingContext2D,pixels:Pixels,scene:FilmScene,target:CastTarget,
                                      oversample?:CanvasRenderingContext2D|null) {
  const {side,local,progress,line,response}=target;
  const ids=scene.characterIds,turn=scene.speechTurns?.[line-1],frames=scene.durationSec*fps;
  if(!turn || ids.length!==2 || ids[0]===ids[1] || !ids.includes(turn.speakerId) ||
      ids[side]!==turn.speakerId || ids.some(id=>!id || id==='narrator') ||
      !usesNarrativeScene3d(scene.videoPrompt) || !Number.isInteger(local) || local<0 || local>=frames ||
      !Number.isFinite(progress) || progress<0 || progress>1 || ctx.canvas.width!==width || ctx.canvas.height!==height) return;
  const t=local/(frames-1);
  const prompt=scene.videoPrompt+' spricht';
  const camera=cinematicCamera(scene.cameraMovement,t,prompt);
  const direction=turn.performance??actorDirectionForLine(scene,turn.text);
  const paired=!!target.group || showingHarborResponse(response);
  // Thin highlights and backlit edges are otherwise over-represented on
  // a distant head. Draw the two-shot at delivery resolution and reduce it
  // the same way as the decoded video before taking the difference.
  const stage=paired && oversample?.canvas.width===2*width && oversample.canvas.height===2*height?oversample:ctx;
  const w=stage.canvas.width,h=stage.canvas.height;
  const draw=(cast:string[])=>{
    const actorId=cast[side];
    let painted=false;
    stage.clearRect(0,0,w,h);
    paintLocalShot(stage,w,h,camera,()=>{
      painted=drawNarrativeScene3d(stage,w,h,t,prompt,scene.durationSec,scene.location,'',0,undefined,cast,
        {speakerId:actorId,amplitude:target.strength??.55,turnProgress:target.turn??.5,focus:1,direction,
          shot:target.group?undefined:{actorId,progress},harborResponseSec:response},scene.timeOfDay);
    },()=>{});
    if(ctx!==stage){
      ctx.clearRect(0,0,width,height);
      ctx.drawImage(stage.canvas,0,0,width,height);
    }
    if(painted)return ctx.getImageData(0,0,width,height).data;
  };
  const expected=draw(ids);
  const partner=draw([ids[1],ids[0]]);
  if(expected && partner)return compareStagePictures(pixels,expected,partner,paired);
}
