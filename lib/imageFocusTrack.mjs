import interpolateBasis from '../src/zero/vendor/d3-interpolate/basis.mjs';

const unit = value => Math.max(0, Math.min(1, value));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** Compile explicit, evenly spaced spline control points (x:y:zoom percent).
 * Intermediate points guide the spline, not exact tracking measurements.
 * Static focus and duplicate/conflicting tracks retain the old framing. */
export function compileImageFocusTrack(context) {
  if (typeof context !== 'string' || context.length > 8192 || /(?:^|[.!?\n]\s*)Motivfokus:/iu.test(context)) return undefined;
  const markers = [...context.matchAll(/(?:^|[.!?\n]\s*)Motivspur:/giu)];
  if (markers.length !== 1) return undefined;
  const body = context.slice(markers[0].index + markers[0][0].length).match(/^[ \t]*([^.!?\r\n]*)(?=[.!?](?:\s|$)|\r?\n|$)/u)?.[1];
  if (body === undefined || body.length > 160) return undefined;
  const points = body.trim().split('|').map(part => part.trim());
  if (points.length < 2 || points.length > 8) return undefined;
  const values = [];
  for (const point of points) {
    if (!/^\d{1,3}:\d{1,3}:\d{1,3}$/u.test(point)) return undefined;
    const [x,y,z] = point.split(':').map(Number);
    if (x > 100 || y > 100 || z < 100 || z > 150) return undefined;
    values.push([x/100,y/100,z/100]);
  }
  return {
    x: interpolateBasis(values.map(p => p[0])),
    y: interpolateBasis(values.map(p => p[1])),
    zoom: interpolateBasis(values.map(p => p[2])),
  };
}

/** A strict or declared video scene cannot change framing even on image fallback. */
export function compileSceneImageFocusTrack(scene, strict = false) {
  return !strict && scene.imageUrl && !scene.videoUrl ? compileImageFocusTrack(scene.videoPrompt) : undefined;
}

/** The authored track owns still-image framing, never an existing video.
 * Clamp the cover rectangle so no canvas edges can be exposed. */
export function trackedImageCover(track, progress, width, height, sourceWidth, sourceHeight, isVideo = false) {
  if (!track || isVideo || !Number.isFinite(progress) || ![width,height,sourceWidth,sourceHeight].every(v => Number.isFinite(v) && v > 0)) return undefined;
  const p = unit(progress);
  const fx = track.x(p), fy = track.y(p), zoom = track.zoom(p);
  if (![fx,fy,zoom].every(Number.isFinite)) return undefined;
  const scale = Math.max(width/sourceWidth, height/sourceHeight) * clamp(zoom,1,1.5);
  const drawW = Math.max(width,sourceWidth*scale), drawH = Math.max(height,sourceHeight*scale);
  if (![drawW,drawH].every(Number.isFinite)) return undefined;
  return {x:clamp(width/2-drawW*unit(fx),width-drawW,0), y:clamp(height/2-drawH*unit(fy),height-drawH,0), drawW,drawH};
}
