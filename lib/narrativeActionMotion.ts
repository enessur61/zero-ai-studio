/** Offline stylized actor animation. No model or external media required. */
export type NarrativeAction = 'phone' | 'door' | 'walk' | 'reaction' | 'speak';

export function resolveNarrativeAction(text: string): NarrativeAction | null {
  const value = text.toLocaleLowerCase('de-DE');
  // Explicit actions take priority over background props and room names.
  if (/(klinke|opens? (?:the |a )?door)/.test(value) || (/(tür|tuer|door)/.test(value) && /(öffnet|oeffnet)/.test(value))) return 'door';
  if (/(läuft|laeuft|\bgeht\b|rennt|schleicht|\bwalk\b|walking)/.test(value)) return 'walk';
  if (/(handy|smartphone|nachricht|display|telefon|anruf|phone)/.test(value)) return 'phone';
  if (/(blickt|schaut|starrt|erschrickt|reagiert|atmet|react|looking)/.test(value)) return 'reaction';
  if (/(spricht|flüstert|fluestert|sagt|antwortet|speaks|whispers|talking)/.test(value)) return 'speak';
  if (/(tür|tuer|door)/.test(value)) return 'door';
  if (/(flur|corridor)/.test(value)) return 'walk';
  return null;
}

export function narrativePose(action: NarrativeAction, progress: number, durationSec = 4) {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const ease = p * p * (3 - 2 * p);
  const duration = Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec, 1200) : 4;
  const elapsed = p * duration;
  const gait = action === 'walk' ? Math.sin(elapsed * Math.PI * 2) : 0;
  const reachProgress = Math.min(1, elapsed / Math.min(1.6, duration));
  const reach = reachProgress * reachProgress * (3 - 2 * reachProgress);
  const blinkPhase = elapsed % 3.2;
  return {
    x: action === 'walk' ? 0.32 + ease * 0.33 : action === 'door' ? 0.37 + ease * 0.11 : 0.5,
    size: action === 'walk' ? 0.34 + ease * 0.22 : action === 'reaction' ? 0.78 : 0.54,
    bob: action === 'walk' ? Math.abs(gait) * 0.012 : Math.sin(elapsed * Math.PI) * 0.003 - (action === 'reaction' ? ease * 0.014 : 0),
    stride: gait * 0.11,
    reach: action === 'phone' || action === 'door' ? reach : 0,
    blink: action === 'reaction' && (blinkPhase > 1.24 && blinkPhase < 1.4),
  };
}

/** Stable stylized costume accents follow the stored character ID, not scene order. */
export function narrativeCostumeAccent(characterKey?: string): string {
  if (!characterKey) return '#26354a';
  let hash = 2166136261;
  for (const char of characterKey) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return ['#26354a', '#35303e', '#233b39', '#343947'][(hash >>> 0) % 4];
}

/** Draw a distinct, moving 2D shot instead of a text card for explicit narrative actions. */
export function drawNarrativeAction(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number, context: string, durationSec = 4, characterKey?: string, mouthOpen = 0): boolean {
  const action = resolveNarrativeAction(context);
  if (!action || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
  const pose = narrativePose(action, progress, durationSec);
  const costumeAccent = narrativeCostumeAccent(characterKey);
  const x = width * pose.x, foot = height * (0.86 - pose.bob);
  const s = Math.min(height * pose.size, width * 1.15);
  const hip = foot - s * 0.44, shoulder = foot - s * 0.76, head = foot - s * 0.89;
  const path = (points: Array<[number, number]>, color: string) => {
    ctx.fillStyle = color; ctx.beginPath();
    points.forEach(([px, py], i) => { if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
    ctx.closePath(); ctx.fill();
  };
  const line = (ax: number, ay: number, bx: number, by: number, color: string, thickness: number) => {
    ctx.strokeStyle = color; ctx.lineWidth = thickness; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  };
  ctx.save();
  try {
    const light = ctx.createLinearGradient(0, 0, width, height);
    light.addColorStop(0, '#131b2b'); light.addColorStop(0.55, '#26344c'); light.addColorStop(1, '#080d18');
    ctx.fillStyle = light; ctx.fillRect(0, 0, width, height);
    const vx = width * 0.52, vy = height * 0.43;
    path([[0, 0], [vx, vy], [0, height]], '#121827');
    path([[width, 0], [vx, vy], [width, height]], '#192438');
    path([[0, height], [vx, vy], [width, height]], '#0a101c');
    for (const edge of [0.12, 0.32, 0.68, 0.88]) line(vx, vy, width * edge, height, '#253348', Math.max(1, width * 0.002));
    const doorX = width * 0.68, doorY = height * 0.22, doorW = width * 0.22, doorH = height * 0.49;
    ctx.fillStyle = '#080d16'; ctx.fillRect(doorX, doorY, doorW, doorH);
    ctx.strokeStyle = '#53667b'; ctx.lineWidth = Math.max(1, width * 0.004); ctx.strokeRect(doorX, doorY, doorW, doorH);
    const panelWidth = doorW * (action === 'door' ? 1 - pose.reach * 0.76 : 0.96);
    ctx.fillStyle = '#273347'; ctx.fillRect(doorX, doorY, panelWidth, doorH);
    ctx.fillStyle = '#a1aabc'; ctx.fillRect(doorX + panelWidth * 0.83, doorY + doorH * 0.55, width * 0.016, height * 0.008);
    // Articulated limbs: one shared actor palette and opposing gait phases.
    const stride = pose.stride * s;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      const kneeX = x + side * s * 0.078 + side * stride * 0.35;
      const kneeY = hip + (foot - hip) * 0.52;
      const ankleX = x + side * s * 0.09 + side * stride;
      const ankleY = foot - s * 0.025 - Math.max(0, side * stride) * 0.45;
      const shade = side < 0 ? '#121824' : '#202936';
      line(x + side * s * 0.065, hip, kneeX, kneeY, shade, s * 0.093);
      line(kneeX, kneeY, ankleX, ankleY, shade, s * 0.071);
      line(ankleX, ankleY, ankleX + s * 0.045, ankleY, '#0b111c', s * 0.048);
    }
    path([[x - s * 0.14, shoulder], [x + s * 0.14, shoulder], [x + s * 0.105, hip], [x - s * 0.105, hip]], '#111a28');
    const leftElbowX = x - s * 0.17 + stride * 0.5;
    const leftElbowY = shoulder + s * 0.15;
    line(x - s * 0.13, shoulder, leftElbowX, leftElbowY, '#243247', s * 0.075);
    line(leftElbowX, leftElbowY, x - s * 0.18 + stride, hip - s * 0.03, costumeAccent, s * 0.058);
    const handX = x + s * (0.17 + (action === 'door' ? pose.reach * 0.24 : -pose.reach * 0.08));
    const handY = hip - s * (0.03 + pose.reach * 0.31);
    const elbowX = x + s * (0.18 + pose.reach * 0.05);
    const elbowY = shoulder + s * (0.15 - pose.reach * 0.035);
    line(x + s * 0.13, shoulder, elbowX, elbowY, '#26354a', s * 0.075);
    line(elbowX, elbowY, handX, handY, costumeAccent, s * 0.058);
    ctx.fillStyle = '#c79b80'; ctx.beginPath(); ctx.arc(handX, handY, s * 0.027, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#101722'; ctx.beginPath(); ctx.ellipse(x, head, s * 0.105, s * 0.14, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b88e79'; ctx.beginPath(); ctx.ellipse(x + s * 0.013, head + s * 0.012, s * 0.065, s * 0.09, 0, 0, Math.PI * 2); ctx.fill();
    line(x - s * 0.018, head, x + s * 0.039, head + (pose.blink ? 0 : s * 0.004), '#171e29', s * (pose.blink ? 0.005 : 0.012));
    const opening = Math.max(0, Math.min(1, Number.isFinite(mouthOpen) ? mouthOpen : 0));
    ctx.fillStyle = '#422c2d'; ctx.beginPath();
    ctx.ellipse(x + s * 0.019, head + s * 0.059, s * 0.022, s * (0.003 + opening * 0.022), 0, 0, Math.PI * 2); ctx.fill();
    if (action === 'phone') {
      const phoneW = s * 0.07, phoneH = s * 0.115;
      ctx.fillStyle = '#070b13'; ctx.fillRect(handX - phoneW / 2, handY - phoneH, phoneW, phoneH);
      ctx.fillStyle = '#80bbd5'; ctx.fillRect(handX - phoneW * 0.36, handY - phoneH * 0.9, phoneW * 0.72, phoneH * 0.76);
      ctx.fillStyle = '#e0f4ff'; ctx.fillRect(handX - phoneW * 0.25, handY - phoneH * 0.73, phoneW * 0.5, phoneH * 0.08);
    }
    return true;
  } finally { ctx.restore(); }
}
