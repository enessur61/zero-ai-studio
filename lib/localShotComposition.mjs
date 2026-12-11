/** Compose the geometry in camera space and the finishing layer in screen
 * space, inside the caller's existing reusable scene layer. */
export function paintLocalShot(ctx, width, height, camera, paint, finish) {
  ctx.save();
  try {
    if (camera.zoom !== 1) {
      ctx.translate(width * (0.5 + camera.x), height * (0.5 + camera.y));
      ctx.scale(camera.zoom, camera.zoom);
      ctx.translate(-width / 2, -height / 2);
    }
    paint(ctx);
  } finally { ctx.restore(); }
  finish(ctx);
}

/** A local single-character rig must not choose an arbitrary cast member. */
export function singleSceneCharacterKey(ids) {
  return Array.isArray(ids) && ids.length === 1 && typeof ids[0] === 'string' &&
    ids[0].trim() && ids[0] === ids[0].trim() ? ids[0] : undefined;
}
