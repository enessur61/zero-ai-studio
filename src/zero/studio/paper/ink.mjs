// Original ZERO vector drawings. Coordinates use a 1600 by 900 stage.
// No DOM access until a shot is opened. Reuse the background only within
// the current shot, and release all backing surfaces on close or cancel.
const W=1600,H=900,pi=Math.PI,TAU=2*pi,{sin,cos,min,max,floor,pow}=Math;
function seeds(n){return (a=0,b=1)=>{ n|=0;n=n+0x6D2B79F5|0; let x=Math.imul(n^n>>>15,1|n);x=x+Math.imul(x^x>>>7,61|x)^x; return a+(b-a)*(((x^x>>>14)>>>0)/4294967296)}}
const cl=t=>min(1,max(0,t)),mix=(a,b,t)=>a+(b-a)*t,sm=(a,b,x)=>{const u=cl((x-a)/(b-a));return u*u*(3-2*u)};
const bell=(n,t,w)=>Math.exp(-((n-t)**2)/(w*w));
function timeline(frame,key){
 let i=key.findIndex(([f])=>f>=frame);
 if(i===-1)return key.at(-1)[1];
 if(!i)return key[0][1];
 let [t0,s0]=key[i-1],[t1,s1,kind]=key[i];
 return mix(s0,s1,kind==='linear'?(frame-t0)/(t1-t0):sm(t0,t1,frame))
}
function canvas(scale=1){
 if(typeof document==='undefined')return surface(new OffscreenCanvas(Math.round(W*scale),Math.round(H*scale)));
 const c=document.createElement('canvas');
 c.width=Math.round(W*scale);
 c.height=Math.round(H*scale);
 return surface(c);
}
function surface(c,colour=x=>x){
 const g=c.getContext('2d');
 if(!g)throw Error('Keine Zeichenfläche verfügbar.');
 g.setTransform(c.width/W,0,0,c.height/H,0,0);
 g.lineCap='round';g.lineJoin='round';
 return {g,c,...brush(g,colour)};
}
function brush(g,colour=x=>x){
 function shape(p,color,st,l=1){
  if(typeof p==='string')p=new Path2D(p);
  if(color){g.fillStyle=colour(color);g.fill(p)}
  if(st&&l>0){g.strokeStyle=colour(st);g.lineWidth=l;g.stroke(p)}
  return p
 }
 function line(d,st,l){shape(d,null,st,l)}
 function box(x,y,w,h,fill){g.fillStyle=colour(fill);g.fillRect(x,y,w,h)}
 function oval(x,y,rx,ry,fill,r=0,st,l=1){
  let p=new Path2D(); p.ellipse(x,y,rx,ry,r,0,TAU);return shape(p,fill,st,l)
 }
 function poly(coords,fill,s,l){
  return shape('M'+coords.map(a=>a.join(' ')).join('L')+'Z',fill,s,l)
 }
 function grad(a,cols){
  const n=cols.length;cols.forEach((v,i)=>Array.isArray(v)?a.addColorStop(v[0],colour(v[1])):a.addColorStop(i/(n-1),colour(v)));
  return a
 }
 const lin=(x,y,u,v,...cols)=>grad(g.createLinearGradient(x,y,u,v),cols);
 const rad=(x,y,r,...cols)=>grad(g.createRadialGradient(x,y,0,x,y,r),cols);
 function glow(x,y,r,color,sy=1,mode='screen'){
   g.save();g.globalCompositeOperation=mode;g.translate(x,y);g.scale(1,sy);
   box(-r,-r,2*r,2*r,rad(0,0,r,color,color.slice(0,7)+'00'));
   g.restore();
 }
 function clip(path,act){
  g.save();g.clip(typeof path==='string'?new Path2D(path):path);try{act()}finally{g.restore()}
 }
 function local(act){g.save();try{act()}finally{g.restore()}}
 return {shape,line,box,oval,poly,lin,rad,glow,clip,local}
}
export {W,H,pi,TAU,sin,cos,min,max,pow,floor,seeds,cl,mix,sm,bell,timeline,canvas,brush,surface};
