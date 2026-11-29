export interface ProceduralSceneInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  progress: number;
  title: string;
  location?: string;
  timeOfDay?: string;
  sceneIndex: number;
}

const PALETTES = [
  { a: '#07111F', b: '#123B4A', c: '#5B315B', accent: '#8DE7D5' },
  { a: '#10101D', b: '#35254E', c: '#6A352E', accent: '#F0B98A' },
  { a: '#071522', b: '#19385B', c: '#254E50', accent: '#A8C7FF' },
  { a: '#17101A', b: '#512B3B', c: '#202B48', accent: '#F2A7C6' },
] as const;

export function getProceduralPalette(sceneIndex: number) {
  const safeIndex = Number.isFinite(sceneIndex) ? Math.abs(Math.trunc(sceneIndex)) : 0;
  return PALETTES[safeIndex % PALETTES.length];
}

export function getProceduralParticle(
  particleIndex: number,
  progress: number,
  width: number,
  height: number,
) {
  const index = Math.max(0, Math.trunc(particleIndex));
  const phase = ((Number.isFinite(progress) ? progress : 0) % 1) * Math.PI * 2;
  const seed = index * 2.399963229728653;
  const orbit = 0.08 + ((index * 37) % 100) / 180;
  return {
    x: width * (0.5 + Math.cos(seed + phase * (index % 2 ? 0.16 : -0.12)) * orbit),
    y: height * (0.42 + Math.sin(seed * 1.31 + phase * 0.2) * orbit * 0.72),
    radius: Math.max(1.5, width * (0.0007 + (index % 4) * 0.00025)),
    alpha: 0.16 + ((index * 13) % 30) / 100,
  };
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
      if (lines.length >= maxLines) break;
    } else {
      line = next;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

/** Deterministic, offline motion graphics: no remote assets, API keys or GPU. */
export function drawProceduralScene(input: ProceduralSceneInput): void {
  const { ctx, width, height, progress, title, location, timeOfDay, sceneIndex } = input;
  ctx.save();
  const palette = getProceduralPalette(sceneIndex);
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const t = p * Math.PI * 2;

  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, palette.a);
  background.addColorStop(0.52, palette.b);
  background.addColorStop(1, palette.c);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const glowX = width * (0.72 + Math.sin(t) * 0.07);
  const glowY = height * (0.34 + Math.cos(t * 0.7) * 0.05);
  const glow = ctx.createRadialGradient(glowX, glowY, width * 0.015, glowX, glowY, width * 0.58);
  glow.addColorStop(0, palette.accent + '38');
  glow.addColorStop(1, palette.accent + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.globalAlpha = 0.075;
  ctx.strokeStyle = '#E5F0FF';
  ctx.lineWidth = Math.max(1, width * 0.0007);
  const gridStep = Math.max(32, Math.round(width / 18));
  for (let x = (p * gridStep * 0.35) % gridStep; x < width; x += gridStep) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
  }
  for (let y = 0; y < height; y += gridStep) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
  }
  ctx.restore();

  const centerX = width * (0.73 - p * 0.08);
  const centerY = height * 0.39;
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(p * 0.22);
  ctx.strokeStyle = palette.accent;
  for (let ring = 0; ring < 5; ring += 1) {
    ctx.globalAlpha = 0.09 + ring * 0.025;
    ctx.lineWidth = Math.max(1, width * 0.0012);
    ctx.beginPath();
    ctx.ellipse(0, 0, width * (0.11 + ring * 0.055), height * (0.075 + ring * 0.036), ring * 0.12, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  for (let i = 0; i < 22; i += 1) {
    const particle = getProceduralParticle(i + sceneIndex * 3, p, width, height);
    ctx.globalAlpha = particle.alpha;
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const shade = ctx.createLinearGradient(0, height * 0.32, 0, height);
  shade.addColorStop(0, 'rgba(2,5,12,0.02)');
  shade.addColorStop(1, 'rgba(2,5,12,0.9)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  const margin = width * 0.075;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(margin, height * 0.16, width * 0.008, height * 0.11);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(235,243,255,0.78)';
  ctx.font = `600 ${Math.round(width * 0.017)}px Arial, sans-serif`;
  const meta = [location, timeOfDay].filter((value) => typeof value === 'string' && value.trim()).join('  /  ');
  ctx.fillText(`ZERO  /  SCENE ${String(sceneIndex + 1).padStart(2, '0')}`, margin + width * 0.025, height * 0.19);
  if (meta) {
    ctx.fillStyle = 'rgba(235,243,255,0.56)';
    ctx.font = `500 ${Math.round(width * 0.013)}px Arial, sans-serif`;
    ctx.fillText(meta.slice(0, 70), margin + width * 0.025, height * 0.225);
  }

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${Math.round(width * 0.052)}px Arial, sans-serif`;
  const lines = wrapCanvasText(ctx, title || 'Neue Szene', width * 0.82, 3);
  lines.forEach((line, index) => ctx.fillText(line, margin, height * (0.66 + index * 0.065)));

  ctx.fillStyle = 'rgba(235,243,255,0.7)';
  ctx.font = `500 ${Math.round(width * 0.015)}px Arial, sans-serif`;
  ctx.fillText('OFFLINE MOTION GRAPHICS  •  ZERO AI STUDIO', margin, height * 0.92);
  ctx.restore();
}
