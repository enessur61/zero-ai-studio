import type { Exterior } from './stageLocation.ts';
import { COASTAL_SUN_X, paintCoastalLight, type CoastalLens } from '../src/zero/studio/coastalLight.ts';

type Vec = [number, number, number];
type Project = (point: Vec) => { x: number; y: number; depth: number } | null;

// Distances are in the same world units as the actors. Distant scenery is
// drawn back-to-front, without a second full-resolution canvas or texture.
export function paintLandscape(ctx: CanvasRenderingContext2D, width: number, height: number,
  exterior: Exterior, timeOfDay: string, seconds: number, project: Project, fieldLens?:CoastalLens) {
  const night = /nacht|mond|night/i.test(timeOfDay);
  const twilight = /dämmer|abend|dusk|sunset/i.test(timeOfDay);
  const sunrise = !night && !twilight && /morgen|dawn|sunrise/i.test(timeOfDay);
  const sea = exterior === 'harbor' || exterior === 'coast';
  const horizon = project([0, 0, 900])?.y ?? height * .38;
  const field=sea && fieldLens && paintCoastalLight(ctx,width,height,fieldLens,seconds,night?3:twilight?2:sunrise?1:0);
  const solarX = field ? COASTAL_SUN_X : 7;
  const sun = project([solarX, sunrise ? 4.8 + .024*Math.min(45,seconds) : twilight ? 8 : 13, 74]) ?? { x: width * .74, y: height * .26 };
  const radius = Math.min(width, height) * (night ? .042 : .055);
  if (!field) {
    const sky = ctx.createLinearGradient(0, 0, 0, Math.max(horizon, 1));
    sky.addColorStop(0, night ? '#0f1734' : twilight ? '#253257' : sunrise ? '#365675' : '#216292');
    sky.addColorStop(.58, night ? '#254366' : twilight ? '#a0708a' : sunrise ? '#e99a7c' : '#88bbcf');
    sky.addColorStop(1, night ? '#588798' : twilight ? '#ffb474' : sunrise ? '#ffe095' : '#ffe4b9');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
  }
  if (night) {
    for (let i = 1; i < 62; i++) {
      const star = project([((i * 43) % 97) - 48, 3 + i * 19 % 41, 81]);
      if (!star) continue;
      ctx.fillStyle = i % 4 ? '#b5cce289' : '#ffebc8';
      const size = Math.max(1, radius * (i % 4 === 0 ? .045 : .022));
      ctx.fillRect(star.x, star.y, size, size);
    }
  }
  const halo = ctx.createRadialGradient(sun.x, sun.y, radius * .7, sun.x, sun.y, radius * 4.8);
  halo.addColorStop(0, night ? '#e5f4ff85' : '#ffda93a0');
  halo.addColorStop(1, '#fff0c800');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = night ? '#f0f7ff' : '#fff3cb';
  ctx.beginPath();
  ctx.ellipse(sun.x, sun.y, radius, radius, 0, 0, Math.PI * 2);
  ctx.fill();

  function polygon(fill: string, points: Vec[]) {
    const screen = points.map(project);
    if (screen.some(point => !point)) return;
    ctx.beginPath();
    for (const [i, point] of screen.entries()) {
      if (i === 0) ctx.moveTo(point!.x, point!.y);
      else ctx.lineTo(point!.x, point!.y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  function plane(fill: string, x: number, y: number, z: number, w: number, h: number) {
    polygon(fill, [[x, y, z], [x + w, y, z], [x + w, y + h, z], [x, y + h, z]]);
  }
  const dark = night ? '#1b3148' : twilight ? '#444565' : '#486b7d';
  const distant = night ? '#36546d' : twilight ? '#935e70' : '#7b99a1';
  const peaks = exterior === 'mountains';
  for (const layer of [0, 1]) {
    const z = layer ? 32 : 53;
    const lip = sea ? .1 : -2;
    const ridge: Vec[] = [[-84, lip, z]];
    for (let i = -10; i <= 10; i++) {
      const x = i * 8 + layer * 3;
      const y = (.55 + .22 * Math.sin(i * 3.65 + layer) + .21 * Math.cos(i * 1.22)) *
        (peaks ? 17 : sea ? 2.8 : 6) * (layer ? .5 : 1);
      ridge.push([x, y, z]);
    }
    ridge.push([86, lip, z]);
    polygon(layer ? dark : distant, ridge);
    if (peaks) for (let i = 2; i < ridge.length - 2; i++) {
      const [x,y] = ridge[i];
      if (y < 7 || ridge[i - 1][1] > y || ridge[i + 1][1] > y) continue;
      polygon(night ? '#91a5bd' : '#dce8df', [[x-2, y + (ridge[i-1][1]-y)/4, z],
        [x,y,z],[x+2,y+(ridge[i+1][1]-y)/4,z],[x+.55, y-1.6,z],[x-.2,y-.8,z]]);
    }
  }
  if (sea) {
    if (!field) {
      const water = ctx.createLinearGradient(0, horizon, 0, height);
      water.addColorStop(0, night ? '#47758a' : twilight ? '#b18481' : sunrise ? '#ffb774' : '#8dbec3');
      water.addColorStop(.33, night ? '#1a374e' : sunrise ? '#656c82' : '#286379');
      water.addColorStop(1, '#0f2a40');
      ctx.fillStyle = water;
      ctx.fillRect(0, horizon, width, height - horizon);
    }
    for (let i = 0; i < 115; i++) {
      const z = 2 + (i % 29) ** 2 * .05;
      const x = (z + 4) * (((i * .618034) % 1) - .5) * 1.8;
      const wave = project([x, -.14 + Math.sin(seconds*1.6 + i) * .026, z]);
      if (!wave || wave.x < -width*.2 || wave.x > width*1.2) continue;
      const nearSun = Math.abs(wave.x - sun.x) < radius * 1.45;
      ctx.fillStyle = nearSun ? '#fff1beac' : i % 3 ? '#bfdee547' : '#173e5552';
      ctx.fillRect(wave.x, wave.y, width * (.021 + .012 * Math.sin(i + seconds * 1.8)), Math.max(1, width * .002));
    }
    if (exterior === 'coast') {
      // A broken path of reflected light on the open sea. Project each
      // wavelet separately to keep the highlights aligned with the sun.
      for (let i = 0; i < 50; i++) {
        const z=4.4+i*.22+i*i*.018;
        const center=(z+4)*solarX/78+.15*Math.sin(i*5.2+seconds*1.72);
        const y=-.13+.021*Math.sin(i+seconds*1.59);
        const w=(z+4)*(.017+.009*Math.sin(i*2.4+seconds*1.45));
        polygon(night ? '#bdebf39c' : '#fff3b6b0', [[center-w,y,z],[center+w,y,z],[center+w*.15,y+.019,z+.12]]);
      }
    }
    if (exterior === 'harbor') {
      // A sailboat beside the pier rocks about its waterline.
      const boat = -.7 + Math.sin(seconds * .19) * .12, y = -.07 + Math.sin(seconds * 1.5) * .04;
      polygon('#18384a', [[boat-1,y+.27,11],[boat+1,y+.27,11],[boat+.73,y,11],[boat-.72,y,11]]);
      plane('#67483b', boat, y+.22,11,.035,1.96);
      polygon(night ? '#849ca9' : '#ffe1a0', [[boat-.74,y+.38,11],[boat-.04,y+.38,11],[boat-.04,y+2.18,11]]);
      polygon(night ? '#567c92' : '#e16e46', [[boat+.06,y+.38,11],[boat+.75,y+.38,11],[boat+.06,y+1.66,11]]);
      const x = -4.5, z = 18;
      polygon(dark, [[x-4,-.23,z],[x-1,.54,z],[x+.72,.52,z],[x+2,-.23,z]]);
      polygon('#e6d5b9', [[x-.52,.4,z],[x-.31,3.8,z],[x+.31,3.8,z],[x+.52,.4,z]]);
      for (const h of [1.12,2.4]) plane('#af503d',x-.39,h,z,.78,.52);
      plane('#263345', x-.46,3.68,z,.92,.16);
      plane('#ffdf8d',x-.27,3.84,z,.54,.42);
      polygon('#862e2d', [[x-.53,4.27,z],[x,4.86,z],[x+.53,4.27,z]]);
      const beacon = project([x,4.04,z]);
      if (beacon) {
        const glow = ctx.createRadialGradient(beacon.x,beacon.y,0,beacon.x,beacon.y,radius*1.5);
        glow.addColorStop(0, '#fff4bd'); glow.addColorStop(1, '#ffb00000');
        ctx.fillStyle=glow;
        ctx.fillRect(beacon.x-radius*2,beacon.y-radius*2,4*radius,4*radius);
      }
    }
  } else if (exterior === 'city') {
    for (let i=-12;i<=12;i++) {
      const x=i*1.53, h=2.1+(i*i*17+3)%11*.34;
      plane(i%3 ? '#293d57' : '#365c70',x,-.1,12,1.51,h);
      for(let j=0;j<4;j++) if((i+j)%3) plane(night ? '#ffc47a' : '#93bcce',x+.19,.46+j*.38,12,.91,.16);
    }
  } else {
    for (const z of [11,5]) for(let i=-9;i<=9;i++) {
      const x=i*1.34+.42*Math.sin(i+z);
      if (Math.abs(x)<(peaks ? 3 : 1)) continue;
      const h= (peaks ? 2 : 4.3) + Math.cos(i*6.79+z) * 1.1;
      plane('#503e3a',x-.075,-.09,z,.15,h*.66);
      for (let layer=0;layer<3;layer++) {
        const w=(.19-.03*layer)*h, y=h*(.16+.2*layer);
        polygon(night ? '#112f3a' : z===5 ? '#184a44' : '#377365', [[x-w,y,z],[x,y+h*.45,z],[x+w,y,z]]);
        polygon(night ? '#1f464a' : '#44896a', [[x,y+h*.45,z],[x+w,y,z],[x+.10,y+.05,z]]);
      }
    }
  }
}
