import { signalRoomForLocation, type SignalRoom } from '../../../lib/stageLocation.ts';
import { paintLandscape } from '../../../lib/stageLandscape.ts';

type Vec = [number, number, number];
type Project = (point:Vec)=>{x:number; y:number; depth:number}|null;

export function showingHarborResponse(seconds:number|undefined) {
  return seconds!==undefined && seconds>=-.12 && seconds<3.25;
}

/** Cue only the first explicitly visible speaking turn of the verified
 * fitted role track. An absent, inaudible or unverified cue lights nothing. */
export function harborCallFrame(scene:{location?:string;videoPrompt?:string;characterIds?:readonly string[];
  speechTurns?:readonly {speakerId:string}[]},track:{labels:Int16Array;frames:Float32Array},fps:number) {
  const prompt=scene.videoPrompt??'';
  if(signalRoomForLocation(scene.location??'')!=='harbor-window' ||
     !/gehen nach dem ersten (?:Ruf|Dialog) die Lichter am Kai an[.!]/iu.test(prompt) ||
     /\b(?:nicht|ohne|niemals|kein(?:e|en)?)\b/iu.test(prompt) ||
     scene.characterIds?.length!==2 || !scene.speechTurns?.length ||
     !Number.isInteger(fps) || fps<1 || fps>60 ||
     track.labels.length!==track.frames.length || track.labels.length>5401)return;
  const n=scene.speechTurns.findIndex(t=>t.speakerId!=='narrator' && scene.characterIds!.includes(t.speakerId));
  if(n<0)return;
  for(let i=track.labels.length-1;i>=0;i--) {
    if(track.labels[i]===n && track.frames[i]>0 && track.frames[i]<=1)return i+1+Math.ceil(.09*fps);
  }
}

// Shallow scenic flats share world units with the actors. The actual eye and
// lens project every point, including those on both sides of the window.
export function paintSignalRoom(ctx: CanvasRenderingContext2D, width:number, height:number, type:SignalRoom,
  time:string, seconds:number, project:Project, responseSec?:number) {
  const tau=Math.PI*2;
  const wallZ=2.35;
  const polygon=(fill:string,points:Vec[])=>{
    ctx.beginPath();
    for(const [i,p] of points.entries()){
      const q=project(p);
      if(!q)return;
      if(i)ctx.lineTo(q.x,q.y);
      else ctx.moveTo(q.x,q.y);
    }
    ctx.closePath();
    ctx.fillStyle=fill;
    ctx.fill();
  };
  const rect=(color:string,x:number,y:number,w:number,h:number,z=wallZ)=>
    polygon(color,[[x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z]]);
  const disk=(color:string,x:number,y:number,r:number,z=wallZ-.02,n=28)=>
    polygon(color,Array.from({length:n},(_,i):Vec=>[x+Math.cos(i*tau/n)*r,y+Math.sin(i*tau/n)*r,z]));
  const rod=(color:string,x:number,y:number,a:number,length:number,r:number,z=wallZ-.04)=>{
    const dx=Math.cos(a),dy=Math.sin(a);
    polygon(color,[[x-dy*r,y+dx*r,z],[x+dx*length-dy*r,y+dy*length+dx*r,z],
      [x+dx*length+dy*r,y+dy*length-dx*r,z],[x+dy*r,y-dx*r,z]]);
  };
  const window=type==='harbor-window';
  const booth=type==='radio';
  if(window){
    paintLandscape(ctx,width,height,'harbor',time,seconds,project);
    if(responseSec!==undefined && Number.isFinite(responseSec)){
      // The quay is across the water. Light spreads from the centre
      // towards both edges and is reflected below the same world point.
      rect('#142839',-15,.08,30,.32,16);
      for(let i=-9;i<=9;i++){
        const x=i*1.41,top=2.16+.25*Math.sin(i*3.86)+.14*Math.sin(i*2.7),z=16.5;
        rect(i%3?'#293f52':'#344456',x-.67,.38,1.34,top-.38,z);
        polygon('#142233',[[x-.76,top,z],[x,top+.53,z],[x+.76,top,z]]);
        const since=responseSec-Math.abs(i)*.27-(i<0?.14:0);
        const brightness=Math.max(0,Math.min(1,since/.34));
        for(const row of [0,1])for(const side of [-1,1]){
          const wx=x+side*.325,wy=.55+row*.68;
          rect('#112738',wx-.145,wy,.29,.45,z-.03);
          if(brightness>0){
            rect('rgba(255,209,111,'+brightness+')',wx-.133,wy+.012,.266,.42,z-.04);
            rect('#47352f9a',wx-.012,wy,.024,.44,z-.05);
          }
        }
        if(brightness>0) {
          for(let j=0;j<7;j++){
            const w=.43-j*.034;
            rect('rgba(251,187,86,'+(brightness*(.60-j*.075))+')',
              x-w/2+.11*Math.sin(j+seconds*2+i),.04,w,.024,15.92-j*.54);
          }
        }
      }
    }
    rect('#122334',-15,0,30,.76);
    rect('#0c1a28',-15,3.54,30,9);
    // Wide panes leave the sight line to the lighthouse and horizon open.
    for(const x of [-3.6,-1.2,1.2,3.6]){
      rect('#10212e',x-.065,.73,.13,2.9);
      rect('#93b0b994',x+.033,.76,.019,2.76);
      polygon('#b5eff411',[[x+.08,3.48,wallZ],[x+.54,3.48,wallZ],[x-.62,.76,wallZ],[x-1.08,.76,wallZ]]);
    }
    for(const y of [.77,3.47]){
      rect('#233d4f',-15,y-.06,30,.12);
      rect('#c18e5d',-15,y+.055,30,.025);
    }
    rect('#202f3b',-15,2.97,30,.055);
    // A small swinging brass pendant beside the window.
    const swing=Math.sin(seconds*.79)*.026;
    rod('#101a23',.78,4,-Math.PI/2+swing,1.34,.009,1.97);
    disk('#c58943',.78+1.34*swing,2.66,.102,1.97);
    disk('#ffdc94',.78+1.34*swing,2.62,.08,1.96);
  }else{
    ctx.fillStyle=booth?'#251d20':'#112532';
    ctx.fillRect(0,0,width,height);
    rect(booth?'#59372c':'#284554',-15,0,30,3.86);
    // Acoustic strips in the booth, broad enamel wall panels in the hall.
    const pitch=booth ? .145 : .65;
    for(let i=-Math.floor(7/pitch);i<=Math.floor(7/pitch);i++){
      rect(booth?'#271f22':'#18313e',i*pitch,0,booth ? .043 : .028,3.86);
      rect(booth?'#a16a49':'#58808a',i*pitch+.036,0,.012,3.86);
    }
    for(const y of [.17,3.62]){
      rect('#162328',-15,y,30,.18);
      rect('#ce8952',-15,y+.06,30,.028);
    }
    rect('#111920',-1.62,1.84,3.24,1.53);
    rect(booth?'#282d34':'#0e1e2a',-1.555,1.91,3.11,1.39);
    rect('#dea561',-1.54,3.28,3.08,.025);
    if(booth){
      // A pair of independently rotating tape spools, with a tensioner.
      for(const side of [-1,1]){
        const x=side*.79,y=2.68;
        disk('#101820',x,y,.491);
        disk('#bea88d',x,y,.453);
        disk('#353943',x,y,.414);
        const angle=seconds*(side>0?1.06:.84)+side*.6;
        for(let i=0;i<5;i++){
          rod('#b7a593',x,y,angle+i*tau/5,.427,.052);
        }
        disk('#b9aca0',x,y,.143);
        disk('#252933',x,y,.074);
        disk('#dfab6e',x,y,.027);
        disk('#c6955b',side*.43,2.095,.055);
        rod('#ad886c',side*.43,2.077,side>0 ? .265 : Math.PI-.265,.57,.009);
      }
      rect('#b38a62',-.43,2.067,.86,.018);
      rect('#0b2228',-.26,2.38,.52,.45);
      for(let i=0;i<10;i++){
        const level=.11+.23*(.5+.5*Math.sin(i*1.07+seconds*4));
        rect('#62dfc3',-.229+i*.047,2.42,.022,level);
      }
      for(let i=0;i<18;i++)rect(i%5?'#a87749':'#ffd388',-1.395+i*.158,1.97,.085,.037);
    }else{
      // Illuminated departure board. Names and destinations are never invented.
      const clockY=2.625;
      disk('#c88a50',-.961,clockY,.523);
      disk('#f5e1b5',-.961,clockY,.482);
      for(let i=0;i<12;i++){
        const a=i*tau/12;
        rod('#25323b',-.961+Math.cos(a)*.38,clockY+Math.sin(a)*.38,a,.068,.015);
      }
      rod('#243040',-.961,clockY,2.5-seconds*tau/43200,.25,.03);
      rod('#243040',-.961,clockY,.88-seconds*tau/3600,.357,.02);
      rod('#c75c37',-.961,clockY,Math.PI*.5-seconds*tau/60,.414,.008);
      disk('#243040',-.961,clockY,.04);
      for(let row=0;row<5;row++){
        const y=3.002-.221*row;
        rect('#203341',-.292,y-.04,1.722,.186);
        for(let i=0;i<12;i++){
          const x=-.242+i*.138;
          const value=Math.min(1,Math.max(0,(seconds-1.5-row*.35-i*.054)*2));
          rect('#0e1821',x,y,.109,.106);
          if(value>0 && (i+row*3)%7!==0)rect(row===0?'#ffcd72':'#87babe',x+.012,y+.042,.085,.036*value);
        }
      }
    }
  }
  for(let i=0;i<12;i++){
    const far=wallZ-i*.46,near=far-.452;
    const floor=booth?['#684335','#5d3c31']:window?['#1f3342','#263a49']:['#354450','#394955'];
    polygon(floor[i%2],[[-13,0,far],[13,0,far],[13,0,near],[-13,0,near]]);
    if(window && i<6)polygon('#aecfec18',[[-1.09,0,far],[1.09,0,far],[1.2,0,near],[-1.2,0,near]]);
  }
}
