import geoInterpolate from '../src/zero/vendor/d3-geo/interpolate.mjs';

export const DATA_FILM_HEADER = 'ZERO DATENFILM';
export const DATA_FILM_EXAMPLE = 'ZERO DATENFILM\nTitel: Reise und Beispieldaten\nKartenroute: Stuttgart@48.78,9.18 | Berlin@52.52,13.405\nBalkendiagramm: Januar=12 | Februar=18 | März=15';
const unit = p => Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
const labelPattern = /^[\p{L}\p{N}][\p{L}\p{N} ._()/%+-]{0,29}$/u;
const numberPattern = /^[+-]?\d{1,10}(?:\.\d{1,6})?$/;
const error = message => new Error('ZERO Datenfilm: ' + message);
export function isDataFilmIdea(idea) {
  return typeof idea === 'string' && idea.trim().split(/\r?\n/, 1)[0].trim() === DATA_FILM_HEADER;
}
function label(value) {
  if(typeof value !== 'string' || value !== value.trim() || !labelPattern.test(value)) throw error('Ungültige Beschriftung (1–30 Zeichen).');
  return value;
}
function numeric(value) {
  if(!numberPattern.test(value)) throw error('Dezimalpunkt verwenden, keine Tausendertrennzeichen.');
  const n = Number(value);
  if(!Number.isFinite(n) || Math.abs(n)>1e9) throw error('Zahl außerhalb des zulässigen Bereichs.');
  return n;
}
export function normalizeGraphic(graphic) {
  if(!graphic || !['route','bars'].includes(graphic.kind) || !Array.isArray(graphic.items) || graphic.items.length<2 || graphic.items.length>8) throw error('Je Grafik 2–8 Datenpunkte erforderlich.');
  const items = graphic.items.map(item => {
    const name=label(item?.label);
    if(graphic.kind==='bars'){
      if(typeof item.value!=='number'||!Number.isFinite(item.value)||Math.abs(item.value)>1e9||Number(item.value.toFixed(6))!==item.value)throw error('Ungültiger Diagrammwert.');
      return {label:name,value:item.value};
    }
    const {lat,lon}=item;
    if(typeof lat!=='number'||typeof lon!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180)throw error('Koordinate außerhalb des unterstützten Bereichs (±85° Breite, ±180° Länge).');
    return {label:name,lat,lon};
  });
  if(new Set(items.map(item=>item.label.toLocaleLowerCase('de-DE'))).size!==items.length)throw error('Doppelte Beschriftungen.');
  const result={kind:graphic.kind,items};
  if(result.kind==='route') routeGeometry(result);
  return result;
}
function parseGraphicLine(line) {
  const match=/^(Kartenroute|Balkendiagramm):\s*(.+)$/u.exec(line);
  if(!match)throw error('Kartenroute oder Balkendiagramm erwartet.');
  const kind=match[1]==='Kartenroute'?'route':'bars';
  return normalizeGraphic({kind,items:match[2].split('|').map(raw=>{
    const item=raw.trim();
    const parts=item.split(kind==='route'?'@':'=');
    if(parts.length!==2)throw error('Ungültiges Datenpunktformat.');
    const name=label(parts[0].trim()), value=parts[1].trim();
    if(kind==='bars')return {label:name,value:numeric(value)};
    const coord=value.split(',').map(p=>p.trim());
    if(coord.length!==2)throw error('Koordinaten als Breite,Länge mit Dezimalpunkt eingeben.');
    return {label:name,lat:numeric(coord[0]),lon:numeric(coord[1])};
  })});
}
/** Exact, authored source only. No inferred locations, values or factual claims. */
export function parseDataFilmIdea(idea, durationSec) {
  if(!isDataFilmIdea(idea))return undefined;
  if(idea.length>30000||!Number.isInteger(durationSec)||durationSec<20||durationSec>1200)throw error('Ungültiger Umfang.');
  let title='ZERO Datenfilm', titleSeen=false, format, resolution;
  const shots=[];
  for(const raw of idea.trim().split(/\r?\n/).slice(1)){
    const line=raw.trim(); if(!line)continue;
    if(line.startsWith('Titel:')){
      const text=line.slice(6).trim();
      if(titleSeen||shots.length||!text||text.length>100)throw error('Titel einmal vor den Grafiken angeben.');
      title=text;titleSeen=true;continue;
    }
    if(line.startsWith('Format:')){
      const value=line.slice(7).trim();
      if(format||shots.length||!['9:16','16:9'].includes(value))throw error('Format einmal vor den Grafiken als 9:16 oder 16:9 angeben.');
      format=value;continue;
    }
    if(line.startsWith('Auflösung:')){
      const value=line.slice(10).trim();
      if(resolution||shots.length||!['720p','1080p'].includes(value))throw error('Auflösung einmal vor den Grafiken als 720p oder 1080p angeben.');
      resolution=value;continue;
    }
    if(line.startsWith('Erzähler:')){
      const shot=shots.at(-1),text=line.slice(9).trim();
      if(!shot||shot.narration||!text||text.length>1500)throw error('Erzählertext einmal nach der jeweiligen Grafik angeben.');
      shot.narration=text;continue;
    }
    const graphic=parseGraphicLine(line);
    shots.push({graphic,narration:''});
    if(shots.length>30||shots.length*5>durationSec)throw error('Zu viele Grafiken für mindestens fünf Sekunden pro Szene.');
  }
  if(!shots.length)throw error('Mindestens eine Grafik erforderlich.');
  const base=Math.floor(durationSec/shots.length),extra=durationSec%shots.length;
  return {title,format:format??'9:16',resolution:resolution??null,shots:shots.map((shot,i)=>({...shot,durationSec:base+(i<extra?1:0)}))};
}
export function graphicCue(graphic) {
  return 'Grafische Datenszene.\nZERO-GRAFIK: '+JSON.stringify(normalizeGraphic(graphic));
}
export function readGraphicCue(context) {
  if(typeof context!=='string'||!context.includes('ZERO-GRAFIK:'))return undefined;
  const matches=[...context.matchAll(/(?:^|\n)ZERO-GRAFIK:\s*([^\r\n]+)(?=\r?\n|$)/gu)];
  if(matches.length!==1||matches[0][1].length>4096)throw error('Uneindeutige Grafikdaten.');
  return normalizeGraphic(JSON.parse(matches[0][1]));
}
const nearestLon=(lon,prior)=>lon+360*Math.round((prior-lon)/360);
/** Great-circle geometry, independently using upstream d3-geo interpolation.
 * Coordinates are unwrapped across the dateline. No road or air routing. */
export function routeGeometry(graphic) {
  const {items}=graphic, points=[], markers=[];
  let prior=items[0].lon, distance=0;
  for(let i=1;i<items.length;i++){
    const a=items[i-1],b=items[i],interpolate=geoInterpolate([a.lon,a.lat],[b.lon,b.lat]);
    const d=interpolate.distance;
    if(!Number.isFinite(d)||d<1e-8||Math.PI-d<1e-5)throw error('Identische oder antipodale benachbarte Orte sind nicht eindeutig.');
    if(i===1)markers.push({label:a.label,lon:prior,lat:a.lat,distance:0});
    const steps=Math.max(2,Math.ceil(d/Math.PI*96));
    for(let j=i===1?0:1;j<=steps;j++){
      const fraction=j/steps,[lon,lat]=interpolate(fraction);
      prior=nearestLon(lon,prior);
      if(!Number.isFinite(prior)||!Number.isFinite(lat))throw error('Ungültige Routenprojektion.');
      points.push({lon:prior,lat,distance:distance+d*fraction});
    }
    distance+=d;markers.push({label:b.label,lon:prior,lat:b.lat,distance});
  }
  const minLon=Math.min(...points.map(p=>p.lon)),maxLon=Math.max(...points.map(p=>p.lon));
  const minLat=Math.min(...points.map(p=>p.lat)),maxLat=Math.max(...points.map(p=>p.lat));
  if(maxLon-minLon>330)throw error('Route umfasst mehrere Weltumrundungen oder eine uneindeutige Polpassage.');
  return {points,markers,distance,minLon,maxLon,minLat,maxLat};
}
export function routeAt(geometry,progress) {
  const target=geometry.distance*unit(progress),points=geometry.points;
  let next=points.findIndex(p=>p.distance>=target);
  if(next<0)next=points.length-1;
  if(next===0)return {...points[0],index:0};
  const a=points[next-1],b=points[next],f=(target-a.distance)/(b.distance-a.distance);
  return {lon:a.lon+(b.lon-a.lon)*f,lat:a.lat+(b.lat-a.lat)*f,distance:target,index:next};
}
