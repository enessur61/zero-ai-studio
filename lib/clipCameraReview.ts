/** Test how much of a sampled change can be explained by moving a single
 * flat drawing. A positive match is a cue to look closer, never a rejection
 * or a claim about a person's movement. Work only on our 48 x 48 thumbnails. */
const size=48, center=23.5;
type Pose={scale:number;x:number;y:number};

function luminance(pixels:Uint8ClampedArray){
  const values=new Float32Array(size*size);
  for(let i=0;i<values.length;i++)values[i]=pixels[4*i]*.299+pixels[4*i+1]*.587+pixels[4*i+2]*.114;
  return values;
}

function read(bytes:Float32Array|Uint8ClampedArray,x:number,y:number,step=1,channel=0){
  const a=Math.floor(x),b=Math.floor(y),fx=x-a,fy=y-b;
  const i=(b*size+a)*step+channel,j=i+size*step;
  return (bytes[i]*(1-fx)+bytes[i+step]*fx)*(1-fy)+(bytes[j]*(1-fx)+bytes[j+step]*fx)*fy;
}

/** A lone dot moving on a blank field is ambiguous. Require spatial
 * structure across the image before trying to explain the movement. */
function textured(frame:Float32Array){
  let rich=0;
  for(const y0 of [4,24])for(const x0 of [4,24]){
    let edges=0;
    for(let y=y0;y<y0+19;y++)for(let x=x0;x<x0+19;x++){
      const i=y*size+x;
      if(Math.abs(frame[i]-frame[i+1])+Math.abs(frame[i]-frame[i+size])>12)edges++;
    }
    if(edges>=22)rich++;
  }
  return rich>=3;
}

function register(first:Float32Array,second:Float32Array){
  let best:Pose={scale:1,x:0,y:0},score=Infinity,identity=Infinity;
  // Search on an inset grid to leave room for camera motion at the edges.
  function candidate(scale:number,dx:number,dy:number){
    let delta=0,squares=0,count=0;
    for(let y=10;y<=37;y+=3){
      const py=(y-center)*scale+center+dy;
      if(py<0||py>=size-1)continue;
      for(let x=10;x<=37;x+=3){
        const px=(x-center)*scale+center+dx;
        if(px<0||px>=size-1)continue;
        const d=second[y*size+x]-read(first,px,py);
        delta+=d;squares+=d*d;count++;
      }
    }
    if(count<84)return;
    const cost=(squares-delta*delta/count)/count;
    if(scale===1&&!dx&&!dy)identity=cost;
    if(cost<score){score=cost;best={scale,x:dx,y:dy};}
  }
  for(let k=-4;k<=4;k++)for(let y=-8;y<=8;y++)for(let x=-8;x<=8;x++)candidate(1+k*.05,x,y);
  for(const step of [.5,.25,.125,.0625]){
    const origin=best;
    for(let k=-1;k<=1;k++)for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
      candidate(origin.scale+k*.05*step,origin.x+x*step,origin.y+y*step);
    }
  }
  if(score>60||score>identity*.12||identity<25)return;
  if(Math.abs(best.scale-1)<.018&&Math.hypot(best.x,best.y)<.65)return;
  return best;
}

function consistent(first:Uint8ClampedArray,second:Uint8ClampedArray,pose:Pose){
  // Confirm the fitted camera transform on the entire overlap in all three
  // channels. Reject a local patch of independent movement even when the
  // much larger background follows the camera. Allow a global colour shift.
  const bias=[0,0,0],residuals=new Float32Array(size*size*3);
  let count=0;
  for(let y=0;y<size;y++){
    const py=(y-center)*pose.scale+center+pose.y;
    if(py<0||py>=size-1)continue;
    for(let x=0;x<size;x++){
      const px=(x-center)*pose.scale+center+pose.x;
      if(px<0||px>=size-1)continue;
      for(let channel=0;channel<3;channel++){
        const d=second[(y*size+x)*4+channel]-read(first,px,py,4,channel);
        residuals[count*3+channel]=d;
        bias[channel]+=d;
      }
      count++;
    }
  }
  if(count<size*size*.61)return false;
  let outliers=0,error=0;
  for(let i=0;i<count;i++){
    let largest=0;
    for(let c=0;c<3;c++){
      const d=Math.abs(residuals[i*3+c]-bias[c]/count);
      largest=Math.max(largest,d);
      error+=d;
    }
    if(largest>25&&++outliers>8)return false;
  }
  return error/(3*count)<3.8;
}

export function cameraAligned(first:Uint8ClampedArray,second:Uint8ClampedArray){
  if(first.length!==size*size*4||second.length!==first.length)return false;
  const a=luminance(first),b=luminance(second);
  if(!textured(a)||!textured(b))return false;
  const fit=register(a,b);
  return !!fit&&consistent(first,second,fit);
}
