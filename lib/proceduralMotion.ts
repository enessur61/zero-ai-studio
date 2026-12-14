import { compileEnsemble, type EnsembleVoice } from './ensembleStage.mjs';
import { drawDataFilmGraphic } from './dataFilmGraphics.mjs';
import { drawNarrativeAction, resolveNarrativeAction } from './narrativeActionMotion.ts';
import { drawNarrativeScene3d, usesNarrativeScene3d } from './narrativeScene3d.ts';

export interface ProceduralSceneInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  progress: number;
  title: string;
  location?: string;
  timeOfDay?: string;
  sceneContext?: string;
  sceneIndex: number;
  durationSec?: number;
  characterKey?: string;
  characterIds?: readonly string[];
  ensembleVoice?: EnsembleVoice;
  actionContext?: string;
  mouthOpen?: number;
  sceneText?: string;
}

export type ProceduralSceneTheme = 'space' | 'nature' | 'city' | 'technology' | 'science' | 'finance' | 'mystery' | 'cinematic';

interface Palette {
  a: string;
  b: string;
  c: string;
  accent: string;
  secondary: string;
}

const PALETTES: Palette[] = [
  { a: '#07111F', b: '#123B4A', c: '#5B315B', accent: '#8DE7D5', secondary: '#A8C7FF' },
  { a: '#10101D', b: '#35254E', c: '#6A352E', accent: '#F0B98A', secondary: '#F2A7C6' },
  { a: '#071522', b: '#19385B', c: '#254E50', accent: '#A8C7FF', secondary: '#8DE7D5' },
  { a: '#17101A', b: '#512B3B', c: '#202B48', accent: '#F2A7C6', secondary: '#F0B98A' },
];

const THEME_PALETTES: Record<ProceduralSceneTheme, Palette> = {
  space: { a: '#050816', b: '#172554', c: '#090D1D', accent: '#7DD3FC', secondary: '#C4B5FD' },
  nature: { a: '#0B2830', b: '#245B51', c: '#101F25', accent: '#F6C66A', secondary: '#A7D7B5' },
  city: { a: '#10132D', b: '#34315A', c: '#090D18', accent: '#F59ECA', secondary: '#7DD3FC' },
  technology: { a: '#061B27', b: '#12394B', c: '#06131D', accent: '#43E6D0', secondary: '#86BDFB' },
  science: { a: '#101A34', b: '#233D63', c: '#0A1020', accent: '#A5F3FC', secondary: '#C4B5FD' },
  finance: { a: '#0A1D22', b: '#17433F', c: '#071417', accent: '#F5D17A', secondary: '#75D6B0' },
  mystery: { a: '#190F27', b: '#34213F', c: '#080A15', accent: '#E8A6D8', secondary: '#8FB4D9' },
  cinematic: { a: '#111827', b: '#26354B', c: '#080B12', accent: '#E9C58B', secondary: '#A9C6E8' },
};

export function resolveProceduralTheme(context: string): ProceduralSceneTheme {
  const value = context.toLocaleLowerCase('de-DE');
  if (/\b(space|weltraum|planet|galax|stern|mond|mars|orbit|kosmos|universum)\b/.test(value)) return 'space';
  if (/\b(wald|forest|meer|ocean|strand|berg|natur|jungle|baum|fluss|wüste|tier)\b/.test(value)) return 'nature';
  if (/\b(stadt|city|urban|straße|strasse|street|neon|skyline|metropole|hochhaus)\b/.test(value)) return 'city';
  if (/\b(wirtschaft\w*|finanz\w*|markt\w*|börs\w*|boers\w*|geld\w*|business|startup|unternehmen\w*|investment\w*|aktie\w*)\b/.test(value)) return 'finance';
  if (/\b(wissenschaft|physik|chemie|mathe|formel|molekül|molekuel|atom|science|labor)\b/.test(value)) return 'science';
  if (/\b(ki|künstliche intelligenz|kuenstliche intelligenz|ai|computer|robot|code|technologie|digital|chip|netzwerk|data|cyber)\b/.test(value)) return 'technology';
  if (/\b(mystery|thriller|geheimnis|dunkel|ermittlung|krimi|schatten|horror|rätsel|raetsel)\b/.test(value)) return 'mystery';
  return 'cinematic';
}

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
  const { ctx, width, height, progress, title, location, timeOfDay, sceneContext, sceneIndex, durationSec, characterKey, characterIds, ensembleVoice, actionContext, mouthOpen, sceneText } = input;
  // Authored data graphics take priority over generic illustrative motifs.
  // The caller only invokes this path for local scenes without a media image/clip.
  if (drawDataFilmGraphic(ctx, width, height, progress, title, actionContext)) return;
  // Preserve the compositor's crossfade alpha and all caller canvas state.
  ctx.save();
  const baseAlpha = ctx.globalAlpha;
  const context = [title, location, timeOfDay, sceneContext].filter(Boolean).join(' ');
  const theme = resolveProceduralTheme(context);
  const palette = THEME_PALETTES[theme];
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const phase = p * Math.PI * 2;
  const scale = width / 1080;
  const seed = Math.abs(Math.trunc(Number.isFinite(sceneIndex) ? sceneIndex : 0));

  const background = ctx.createLinearGradient(0, 0, width * 0.15, height);
  background.addColorStop(0, palette.a);
  background.addColorStop(0.52, palette.b);
  background.addColorStop(1, palette.c);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const glowX = width * (0.72 + Math.sin(phase) * 0.07);
  const glowY = height * (0.34 + Math.cos(phase * 0.7) * 0.05);
  const glow = ctx.createRadialGradient(glowX, glowY, width * 0.015, glowX, glowY, width * 0.58);
  glow.addColorStop(0, palette.accent + '38');
  glow.addColorStop(1, palette.accent + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Only use the indoor actor rig for an explicitly indoor narrative shot; retain other themed fallbacks.
  const actionText = actionContext && (resolveNarrativeAction(actionContext) || compileEnsemble(actionContext,characterIds,null)) ? actionContext : context;
  if (usesNarrativeScene3d(actionText) && drawNarrativeScene3d(ctx, width, height, p, actionText, durationSec, location, sceneText, mouthOpen, characterKey, characterIds, ensembleVoice, timeOfDay)) {
    ctx.restore();
    return;
  }
  const actor2d = /Renderstil:\s*Figur 2D\./i.test(actionText);
  const indoor = /(flur|corridor|hallway|wohnung|apartment|tür|tuer|door|zimmer|room|küche|kitchen)/i.test(context);
  if (indoor && (actor2d || theme === 'mystery' || theme === 'cinematic' || Boolean(characterKey)) &&
      drawNarrativeAction(ctx, width, height, p, actionText, durationSec, characterKey, mouthOpen, location, sceneText, true, ensembleVoice)) {
    ctx.restore();
    return;
  }

  // The scene motif is selected from actual scene text, not a random color cycle.
  if (theme === 'space') {
    for (let i = 0; i < 6; i += 1) {
      ctx.strokeStyle = palette.secondary;
      ctx.globalAlpha = baseAlpha * (0.08 + i * 0.018);
      ctx.lineWidth = Math.max(1, 1.4 * scale);
      ctx.beginPath();
      ctx.ellipse(width * 0.68, height * 0.39, width * (0.15 + i * 0.05), height * (0.06 + i * 0.02), -0.25, 0, Math.PI * 2);
      ctx.stroke();
    }
    const px = width * (0.68 + Math.sin(phase) * 0.025), py = height * 0.38;
    const planet = ctx.createRadialGradient(px - width * 0.07, py - height * 0.08, width * 0.01, px, py, width * 0.17);
    planet.addColorStop(0, '#E0F2FE'); planet.addColorStop(0.35, palette.secondary); planet.addColorStop(1, '#10152C');
    ctx.globalAlpha = baseAlpha * 0.94; ctx.fillStyle = planet; ctx.beginPath(); ctx.arc(px, py, width * 0.15, 0, Math.PI * 2); ctx.fill();
  } else if (theme === 'nature') {
    const sun = ctx.createRadialGradient(width * 0.73, height * 0.34, 0, width * 0.73, height * 0.34, width * 0.29);
    sun.addColorStop(0, palette.accent + 'DD'); sun.addColorStop(0.2, palette.accent + '60'); sun.addColorStop(1, palette.accent + '00');
    ctx.fillStyle = sun; ctx.fillRect(0, 0, width, height * 0.78);
    ctx.globalAlpha = baseAlpha * 0.96; ctx.fillStyle = '#122E32'; ctx.beginPath();
    ctx.moveTo(0, height * 0.71); ctx.lineTo(width * 0.22, height * 0.4); ctx.lineTo(width * 0.43, height * 0.7);
    ctx.lineTo(width * 0.65, height * 0.43); ctx.lineTo(width * 0.91, height * 0.73); ctx.lineTo(width, height * 0.61);
    ctx.lineTo(width, height); ctx.lineTo(0, height); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#091E22'; ctx.beginPath(); ctx.moveTo(0, height * 0.84);
    ctx.quadraticCurveTo(width * 0.48, height * 0.68, width, height * 0.86); ctx.lineTo(width, height); ctx.lineTo(0, height); ctx.closePath(); ctx.fill();
  } else if (theme === 'city') {
    for (let i = 0; i < 13; i += 1) {
      const x = i * width / 12 - width * 0.03 + Math.sin(phase) * width * 0.012;
      const buildingW = width * (0.055 + ((i * 17 + seed * 11) % 35) / 1000);
      const buildingH = height * (0.2 + ((i * 23 + seed * 7) % 36) / 100);
      const top = height * 0.8 - buildingH;
      ctx.fillStyle = i % 2 ? '#111A32' : '#171B3A'; ctx.fillRect(x, top, buildingW, buildingH);
      ctx.strokeStyle = palette.secondary + '66'; ctx.lineWidth = Math.max(1, scale); ctx.strokeRect(x, top, buildingW, buildingH);
      for (let row = 0; row < 7; row += 1) for (let col = 0; col < 3; col += 1) {
        if ((i * 13 + row * 7 + col * 3 + seed) % 5 !== 0) {
          ctx.globalAlpha = baseAlpha * (0.25 + 0.25 * Math.sin(phase + row + col));
          ctx.fillStyle = col % 2 ? palette.accent : palette.secondary;
          ctx.fillRect(x + buildingW * (0.16 + col * 0.27), top + height * (0.025 + row * 0.045), buildingW * 0.09, height * 0.018);
        }
      }
    }
  } else if (theme === 'finance') {
    ctx.strokeStyle = palette.secondary + '35'; ctx.lineWidth = Math.max(1, scale);
    for (let i = 0; i < 7; i += 1) {
      const y = height * (0.2 + i * 0.105); ctx.beginPath(); ctx.moveTo(width * 0.08, y); ctx.lineTo(width * 0.94, y); ctx.stroke();
    }
    ctx.globalAlpha = baseAlpha * 0.6;
    const points: Array<[number, number]> = [];
    for (let i = 0; i < 18; i += 1) {
      const x = width * (0.09 + i * 0.048), barH = height * (0.08 + ((i * 29 + seed * 3) % 30) / 100), y = height * 0.72 - barH;
      ctx.fillStyle = i % 4 === 0 ? palette.accent : palette.secondary; ctx.fillRect(x, y, width * 0.022, barH);
      points.push([x + width * 0.011, y - height * 0.025]);
    }
    ctx.globalAlpha = baseAlpha * 0.95; ctx.strokeStyle = palette.accent; ctx.lineWidth = 4 * scale; ctx.beginPath();
    points.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }); ctx.stroke();
  } else if (theme === 'technology' || theme === 'science') {
    const cx = width * 0.69, cy = height * 0.4;
    ctx.strokeStyle = palette.secondary + '44'; ctx.lineWidth = Math.max(1, scale);
    for (let i = 0; i < 10; i += 1) {
      const y = height * (0.16 + i * 0.07); ctx.beginPath(); ctx.moveTo(width * 0.06, y); ctx.lineTo(width * 0.94, y); ctx.stroke();
    }
    for (let i = 0; i < 3; i += 1) {
      ctx.strokeStyle = i % 2 ? palette.secondary : palette.accent; ctx.globalAlpha = baseAlpha * 0.58;
      ctx.beginPath();
      ctx.ellipse(cx, cy, width * (theme === 'science' ? 0.2 : 0.16), height * (0.07 + i * 0.025), i * Math.PI / 3 + phase * 0.025, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = palette.accent; ctx.globalAlpha = baseAlpha * 0.95; ctx.shadowColor = palette.accent; ctx.shadowBlur = 20 * scale;
    ctx.beginPath(); ctx.arc(cx, cy, width * 0.026, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  } else if (theme === 'mystery') {
    const cx = width * (0.72 - p * 0.08), cy = height * 0.42;
    for (let i = 0; i < 7; i += 1) {
      ctx.strokeStyle = palette.accent; ctx.globalAlpha = baseAlpha * (0.08 + i * 0.018); ctx.lineWidth = 2 * scale;
      ctx.beginPath(); ctx.arc(cx, cy, width * (0.06 + i * 0.055 + Math.sin(phase) * 0.004), 0, Math.PI * 2); ctx.stroke();
    }
    const ray = ctx.createLinearGradient(cx, cy, width * 0.12, height);
    ray.addColorStop(0, palette.accent + '32'); ray.addColorStop(1, palette.accent + '00');
    ctx.fillStyle = ray; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(width * 0.1, height); ctx.lineTo(width * 0.95, height); ctx.closePath(); ctx.fill();
  } else {
    ctx.strokeStyle = palette.accent;
    for (let i = 0; i < 6; i += 1) {
      ctx.globalAlpha = baseAlpha * (0.08 + i * 0.018); ctx.lineWidth = 2 * scale;
      ctx.beginPath(); ctx.arc(width * 0.73, height * 0.39, width * (0.1 + i * 0.07 + p * 0.012), 0, Math.PI * 2); ctx.stroke();
    }
  }

  for (let i = 0; i < 24; i += 1) {
    const angle = i * 2.399963 + phase * (i % 2 ? 0.035 : -0.025);
    const orbit = 0.08 + ((i * 37) % 100) / 180;
    const x = width * (0.5 + Math.cos(angle) * orbit);
    const y = height * (0.42 + Math.sin(angle * 1.31) * orbit * 0.72);
    ctx.globalAlpha = baseAlpha * (0.16 + ((i * 13) % 30) / 100);
    ctx.fillStyle = i % 3 ? palette.accent : palette.secondary;
    ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, width * (0.0007 + (i % 4) * 0.00025)), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = baseAlpha;

  const shade = ctx.createLinearGradient(0, height * 0.38, 0, height);
  shade.addColorStop(0, 'rgba(2,5,12,0.02)'); shade.addColorStop(1, 'rgba(2,5,12,0.91)');
  ctx.fillStyle = shade; ctx.fillRect(0, height * 0.38, width, height * 0.62);

  if (actor2d && drawNarrativeAction(ctx, width, height, p, actionText, durationSec, characterKey, mouthOpen, location, sceneText, false, ensembleVoice)) {
    ctx.restore();
    return;
  }

  const margin = width * 0.075;
  ctx.fillStyle = palette.accent; ctx.fillRect(margin, height * 0.16, width * 0.008, height * 0.11);
  ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(235,243,255,0.78)';
  ctx.font = '600 ' + Math.round(width * 0.017) + 'px Arial, sans-serif';
  const meta = [location, timeOfDay].filter((value) => typeof value === 'string' && value.trim()).join('  /  ');
  ctx.fillText('ZERO  /  ' + theme.toUpperCase() + '  /  SCENE ' + String(seed + 1).padStart(2, '0'), margin + width * 0.025, height * 0.19);
  if (meta) {
    ctx.fillStyle = 'rgba(235,243,255,0.56)'; ctx.font = '500 ' + Math.round(width * 0.013) + 'px Arial, sans-serif';
    ctx.fillText(meta.slice(0, 70), margin + width * 0.025, height * 0.225);
  }

  ctx.fillStyle = '#F8FAFC'; ctx.font = '700 ' + Math.round(width * 0.052) + 'px Arial, sans-serif';
  const lines = wrapCanvasText(ctx, title || 'Neue Szene', width * 0.82, 3);
  lines.forEach((line, index) => ctx.fillText(line, margin, height * (0.66 + index * 0.065)));
  ctx.fillStyle = 'rgba(235,243,255,0.7)'; ctx.font = '500 ' + Math.round(width * 0.015) + 'px Arial, sans-serif';
  ctx.fillText('OFFLINE MOTION GRAPHICS  •  ZERO AI STUDIO', margin, height * 0.92);
  ctx.restore();
}
