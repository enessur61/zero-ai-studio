/** Composite a complete procedural shot once; alpha on individual primitives is not a dissolve. */
export function createSceneLayerRenderer(width: number, height: number, createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')) {
  let canvas: HTMLCanvasElement | undefined;
  let layer: CanvasRenderingContext2D | undefined;
  const release = () => {
    const old = canvas;
    canvas = undefined;
    layer = undefined;
    if (old) { old.width = 0; old.height = 0; }
  };
  function draw(target: CanvasRenderingContext2D, alpha: number, paint: (ctx: CanvasRenderingContext2D) => void): void {
    const opacity = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0));
    if (opacity === 0) return;
    if (opacity === 1) {
      target.save();
      try { target.globalAlpha = 1; paint(target); }
      finally { target.restore(); }
      return;
    }
    if (!layer) {
      canvas = createCanvas();
      try {
        canvas.width = width;
        canvas.height = height;
        layer = canvas.getContext('2d') ?? undefined;
        if (!layer) throw new Error('Canvas für Szenenüberblendung nicht verfügbar.');
      } catch (error) { release(); throw error; }
    }
    layer.save();
    try {
      layer.globalAlpha = 1;
      layer.clearRect(0, 0, width, height);
      paint(layer);
    } finally { layer.restore(); }
    target.save();
    try { target.globalAlpha = opacity; target.drawImage(canvas!, 0, 0); }
    finally { target.restore(); }
  }
  return { draw, release };
}
