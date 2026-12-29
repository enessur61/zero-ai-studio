import land from '../src/zero/vendor/natural-earth/land-110m.json' with { type: 'json' };
import ticks from '../src/zero/vendor/d3-array/ticks.mjs';
import { readGraphicCue, routeGeometry, routeAt } from './dataFilm.mjs';

const unit = p => Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
const number = new Intl.NumberFormat('de-DE',{maximumFractionDigits:6});
const cache = new Map();
const polygons=land.features.map(f=>{
  const rings=f.geometry.coordinates;
  const lon=rings[0].map(p=>p[0]),lat=rings[0].map(p=>p[1]);
  return {rings,minLon:Math.min(...lon),maxLon:Math.max(...lon),minLat:Math.min(...lat),maxLat:Math.max(...lat)};
});
function traceRings(path,rings) {
  for(const ring of rings){
    for(let i=0;i<ring.length;i++)i===0?path.moveTo(...ring[i]):path.lineTo(...ring[i]);
    path.closePath();
  }
}
function compileRoute(graphic,w,h) {
  const geometry=routeGeometry(graphic);
  const spanLon=Math.max(10,(geometry.maxLon-geometry.minLon)*1.24);
  const spanLat=Math.max(7,(geometry.maxLat-geometry.minLat)*1.24);
  const scale=Math.min(w*.86/spanLon,h*.49/spanLat);
  const mapW=Math.min(w*.86,360*scale),mapH=Math.min(h*.49,180*scale);
  const lonMid=(geometry.minLon+geometry.maxLon)/2, halfLat=mapH/(2*scale);
  const latMid=Math.max(-90+halfLat,Math.min(90-halfLat,(geometry.minLat+geometry.maxLat)/2));
  const left=(w-mapW)/2,top=h*.22+(h*.49-mapH)/2;
  const project=(lon,lat)=>[left+mapW/2+(lon-lonMid)*scale,top+mapH/2-(lat-latMid)*scale];
  const minLon=lonMid-mapW/(2*scale),maxLon=lonMid+mapW/(2*scale),minLat=latMid-halfLat,maxLat=latMid+halfLat;
  const rings=[];
  for(const polygon of polygons){
    if(polygon.maxLat<minLat||polygon.minLat>maxLat)continue;
    const first=Math.ceil((minLon-polygon.maxLon)/360),last=Math.floor((maxLon-polygon.minLon)/360);
    for(let k=first;k<=last;k++)for(const ring of polygon.rings)rings.push(ring.map(([lon,lat])=>project(lon+360*k,lat)));
  }
  let landPath;
  if(typeof Path2D==='function'){
    landPath=new Path2D();traceRings(landPath,rings);
  }
  return {geometry,project,left,top,mapW,mapH,rings,landPath};
}
function compile(context,w,h) {
  const key=JSON.stringify([context,w,h]);
  if(cache.has(key)){
    const value=cache.get(key);cache.delete(key);cache.set(key,value);return value;
  }
  const graphic=readGraphicCue(context);
  const value=graphic?{graphic,route:graphic.kind==='route'?compileRoute(graphic,w,h):undefined}:undefined;
  cache.set(key,value);
  if(cache.size>6)cache.delete(cache.keys().next().value);
  return value;
}
function text(ctx,value,x,y,size,color,weight=500,maxWidth) {
  ctx.fillStyle=color;ctx.font=weight+' '+Math.round(size)+'px Arial, sans-serif';
  if(maxWidth===undefined)ctx.fillText(value,x,y);else ctx.fillText(value,x,y,maxWidth);
}
function marker(ctx,x,y,r,color) {
  ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
}
function renderRoute(ctx,route,w,h,p,font) {
  const {geometry,project,left,top,mapW,mapH,rings,landPath}=route;
  const active=routeAt(geometry,p);
  ctx.save();
  try{
    ctx.beginPath();ctx.rect(left,top,mapW,mapH);ctx.clip();
    ctx.fillStyle='#15364b';ctx.fillRect(left,top,mapW,mapH);
    ctx.fillStyle='#718a83';ctx.strokeStyle='#9bb3a6';ctx.lineWidth=Math.max(.6,w*.001);
    if(landPath){ctx.fill(landPath,'evenodd');ctx.stroke(landPath);}
    else{ctx.beginPath();traceRings(ctx,rings);ctx.fill('evenodd');ctx.stroke();}
    const line=(end,color,lineWidth)=>{ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.lineJoin='round';ctx.lineCap='round';
      ctx.moveTo(...project(geometry.points[0].lon,geometry.points[0].lat));
      for(let i=1;i<end.index;i++)ctx.lineTo(...project(geometry.points[i].lon,geometry.points[i].lat));
      ctx.lineTo(...project(end.lon,end.lat));ctx.stroke();
    };
    line(routeAt(geometry,1),'#b8c5c6',Math.max(1,w*.003));
    line(active,'#ffb25b',Math.max(2,w*.007));
    for(const point of geometry.markers){
      const [x,y]=project(point.lon,point.lat);
      marker(ctx,x,y,Math.max(2,w*.006),point.distance<=active.distance+1e-9?'#ffb25b':'#e2edf0');
    }
    marker(ctx,...project(active.lon,active.lat),Math.max(3,w*.010),'#fff4d8');
  }finally{ctx.restore();}
  ctx.textAlign='center';
  // A fixed strip keeps long labels separate from geographically close pins.
  text(ctx,geometry.markers.map(m=>m.label).join(' → '),w/2,h*.77,font*.9,'#eff5f5',600,w*.86);
  text(ctx,'Geografische Verbindung · keine Navigationsroute',w/2,h*.815,font*.65,'#aabdc6',500,w*.86);
  text(ctx,'Kartendaten: Natural Earth',w/2,h*.855,font*.60,'#aabdc6',500,w*.86);
}
function renderBars(ctx,graphic,w,h,p,font) {
  const items=graphic.items,lo=Math.min(0,...items.map(i=>i.value)),hi=Math.max(0,...items.map(i=>i.value))|| (lo===0?1:0);
  const x0=w*.34,x1=w*.80,y0=h*.22,y1=h*.73;
  const x=v=>x0+(v-lo)/(hi-lo)*(x1-x0);
  const baseline=x(0),row=(y1-y0)/items.length;
  const grid=ticks(lo,hi,4);
  ctx.textAlign='center';
  for(const tick of grid){
    const tx=x(tick);ctx.strokeStyle='#304655';ctx.lineWidth=Math.max(1,w*.001);
    ctx.beginPath();ctx.moveTo(tx,y0);ctx.lineTo(tx,y1);ctx.stroke();
    text(ctx,number.format(tick),tx,y1+font*1.25,font*.60,'#aabdc6',500,(x1-x0)/Math.max(3,grid.length));
  }
  ctx.strokeStyle='#d3e2e8';ctx.beginPath();ctx.moveTo(baseline,y0);ctx.lineTo(baseline,y1);ctx.stroke();
  for(let i=0;i<items.length;i++){
    const item=items[i],cy=y0+row*(i+.5),end=x(item.value*p);
    ctx.textAlign='left';text(ctx,item.label,w*.055,cy+font*.32,Math.min(font,row*.38),'#f4f7f8',600,w*.26);
    ctx.fillStyle=item.value<0?'#e98a7a':'#63d5c1';
    ctx.fillRect(Math.min(end,baseline),cy-row*.28,Math.abs(end-baseline),row*.56);
    // Exact supplied values remain visible during animation; never fabricated.
    ctx.textAlign='right';text(ctx,number.format(item.value),w*.95,cy-font*.15,Math.min(font*.74,row*.30),'#f4f7f8',600,w*.14);
  }
  ctx.textAlign='center';text(ctx,'Vorgegebene Daten · keine automatisch geschätzten Werte',w/2,h*.84,font*.67,'#aabdc6',500,w*.88);
}
/** Actual browser Canvas rendering. Uses only local assets and numeric input. */
export function drawDataFilmGraphic(ctx,w,h,progress,title,context) {
  if(typeof context!=='string'||!context.includes('ZERO-GRAFIK:'))return false;
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)throw new Error('Ungültige Grafikfläche.');
  const compiled=compile(context,w,h);
  if(!compiled)return false;
  // Keep the landscape title and attribution on separate baselines. On a
  // short frame the width alone otherwise makes the footer lines overlap.
  const font=Math.min(w*.048,h*.048),p=unit(progress/0.8);
  ctx.save();
  try{
    ctx.fillStyle='#101e2b';ctx.fillRect(0,0,w,h);
    ctx.textAlign='center';ctx.textBaseline='alphabetic';
    text(ctx,compiled.graphic.kind==='route'?'KARTENROUTE':'DATENDIAGRAMM',w/2,h*.09,font*.75,'#63d5c1',700,w*.86);
    text(ctx,title||'ZERO Datenfilm',w/2,h*.15,font*1.15,'#f4f7f8',700,w*.88);
    if(compiled.route)renderRoute(ctx,compiled.route,w,h,p,font);
    else renderBars(ctx,compiled.graphic,w,h,p,font);
    text(ctx,'ZERO AI STUDIO',w/2,h*.91,font*.65,'#aabdc6',500,w*.88);
    return true;
  }finally{ctx.restore();}
}
