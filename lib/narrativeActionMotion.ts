import { actorBodyAt, motionLimb2d, actorPhonemeAt, groundContactMode, groundedLimb2d } from './actorMotionTrack.mjs';
import { actorFaceAt } from './actorFaceTrack.mjs';
import { ensembleExpression, type EnsembleVoice } from './ensembleStage.mjs';
import { speechGesture } from './cinematicPerformance.mjs';
import { jointOrLegacy, usesJointRig } from './proceduralMedia.mjs';
import { actorWalkTrack, resolveWalkProfile } from './animationTracks.ts';
import { actorReachProgress, actorContactProgress, actorDoorProgress, actorRecoilProgress, actorRecoveryProgress } from './animationTiming.ts';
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

export function narrativePose(action: NarrativeAction, progress: number, durationSec = 4, context = '') {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const ease = p * p * (3 - 2 * p);
  const duration = Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec, 1200) : 4;
  const elapsed = p * duration;
  const profile = action === 'walk' ? resolveWalkProfile(context) : undefined;
  const track = profile ? actorWalkTrack(p, profile) : undefined;
  const travel = track?.travel ?? ease;
  const gait = action === 'walk' ? Math.sin(elapsed * Math.PI * 2 * (track?.cadence ?? 1)) * (track?.stride ?? 1) : 0;
  const reachProgress = Math.min(1, elapsed / Math.min(1.6, duration));
  const reach = actorReachProgress(reachProgress);
  const blinkPhase = elapsed % 3.2;
  return {
    x: action === 'walk' ? 0.32 + travel * 0.33 : action === 'door' ? 0.37 + ease * 0.11 : 0.5,
    size: action === 'walk' ? 0.34 + travel * 0.22 : action === 'reaction' ? 0.78 : 0.54,
    bob: action === 'walk' ? Math.abs(gait) * 0.012 : Math.sin(elapsed * Math.PI) * 0.003 - (action === 'reaction' ? ease * 0.014 : 0),
    stride: gait * 0.11,
    reach: action === 'phone' || action === 'door' ? reach : 0,
    blink: blinkPhase > 1.24 && blinkPhase < 1.4,
  };
}

/** Stable stylized costume accents follow the stored character ID, not scene order. */
export function narrativeCostumeAccent(characterKey?: string): string {
  if (!characterKey) return '#26354a';
  let hash = 2166136261;
  for (const char of characterKey) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return ['#26354a', '#35303e', '#233b39', '#343947'][(hash >>> 0) % 4];
}

/** Door motion is staged: reach the handle, then open the panel. */
export function narrativeDoorStage(progress: number, durationSec: number) {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const duration = Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec, 1200) : 4;
  const elapsed = p * duration;
  const contactTime = Math.min(0.9, duration * 0.4);
  const openTime = Math.min(1.3, duration - contactTime);
  return { contact: actorContactProgress(elapsed / contactTime), opening: actorDoorProgress((elapsed - contactTime) / openTime) };
}

/** Explicit visual continuity cue, not an inference from narration about a door. */
export function narrativeDoorOpening(action: NarrativeAction, opening: number, context: string): number {
  if (action === 'door') return opening;
  return /(?:^|[.!?]\s+)(?:tür|tuer) bleibt offen(?=[.!?]|$)/iu.test(context.trim()) ? 1 : 0;
}

/** Distinct reaction beats in elapsed time: recoil, scanning, or held tension. */
export function narrativeReaction(context: string, progress: number, durationSec: number) {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const duration = Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec, 1200) : 4;
  const time = p * duration;
  const shock = /erschrickt/i.test(context);
  const held = /erschrocken/i.test(context);
  const search = /angespannt|sucht|scan/i.test(context);
  const recoil = shock ? actorRecoilProgress(time / 0.22) * (1 - 0.82 * actorRecoveryProgress((time - 0.35) / 1.15)) : held ? 0.36 * actorRecoveryProgress(time / 0.65) : 0;
  const gaze = search ? Math.sin(time * 1.8) * 0.032 : -0.035 * recoil;
  return { lean: -0.065 * recoil + gaze, lift: recoil * 0.18, gaze, alert: recoil };
}

/** Draw a distinct, moving 2D shot instead of a text card for explicit narrative actions. */
export function drawNarrativeAction(ctx: CanvasRenderingContext2D, width: number, height: number, progress: number, context: string, durationSec = 4, characterKey?: string, mouthOpen = 0, location = '', sceneText = '', paintBackdrop = true, speakerPerformance?: EnsembleVoice): boolean {
  const action = resolveNarrativeAction(context);
  if (!action || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
  const pose = narrativePose(action, progress, durationSec, context);
  const jointRig = usesJointRig(context);
  const gesture = speechGesture(context, action, mouthOpen);
  const costumeAccent = narrativeCostumeAccent(characterKey);
  const doorStage = narrativeDoorStage(progress, durationSec);
  const x = width * (action === 'door' ? 0.53 + 0.03 * doorStage.contact : pose.x), foot = height * (0.86 - pose.bob);
  const s = Math.min(height * pose.size, width * 1.15);
  const reaction = action === 'reaction' ? narrativeReaction(context, progress, durationSec) : { lean: 0, lift: 0, gaze: 0, alert: 0 };
  const expression=action==='speak'?ensembleExpression(speakerPerformance,characterKey):1;
  const authoredBody=/(?:Körperspur(?: HD)?|Sprechgestik):/iu.test(context);
  const authoredFace=/Mimikspur:/iu.test(context);
  const amplitude=Number.isFinite(mouthOpen)?Math.max(0,Math.min(1,mouthOpen*expression)):0;
  const faceTrack = actorFaceAt(context, progress, characterKey && action === 'speak' ? (authoredFace?mouthOpen:amplitude) : 0);
  const body = characterKey ? actorBodyAt(context, progress, action, authoredBody?mouthOpen:amplitude,durationSec) : undefined;
  const ground = body ? groundContactMode(context, action) : undefined;
  const upperX = x + s * (reaction.lean + (body?.lean ?? 0) * 0.10), headX = upperX + s * (reaction.gaze + (faceTrack?.head ?? 0) * 0.035);
  const crouch = s * (body?.crouch ?? 0) * 0.10;
  const hip = foot - s * 0.44 + crouch, shoulder = foot - s * (0.76 + reaction.alert * 0.018) + crouch, head = foot - s * (0.89 + reaction.alert * 0.025) + crouch;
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
    const apartment = /wohnung|apartment|wohnzimmer|living room|küche|kitchen/i.test(location) && action !== 'door';
    if (paintBackdrop) {
      const light = ctx.createLinearGradient(0, 0, width, height);
      light.addColorStop(0, '#131b2b'); light.addColorStop(0.55, '#26344c'); light.addColorStop(1, '#080d18');
      ctx.fillStyle = light; ctx.fillRect(0, 0, width, height);
      const vx = width * 0.52, vy = height * 0.43;
      if (apartment) {
        // A room is visually different from a corridor, while sharing the night palette.
        ctx.fillStyle = '#202b3c'; ctx.fillRect(0, 0, width, height * 0.72);
        ctx.fillStyle = '#0a101c'; ctx.fillRect(0, height * 0.72, width, height * 0.28);
        const wx = width * 0.08, wy = height * 0.12, ww = width * 0.37, wh = height * 0.31;
        ctx.fillStyle = '#080f20'; ctx.fillRect(wx, wy, ww, wh);
        ctx.strokeStyle = '#4d6176'; ctx.lineWidth = Math.max(1, width * 0.006); ctx.strokeRect(wx, wy, ww, wh);
        for (let i = 0; i < 6; i++) {
          const bx = wx + ww * (0.03 + i * 0.16), bh = wh * (0.19 + ((i * 13) % 7) * 0.055);
          ctx.fillStyle = '#142138'; ctx.fillRect(bx, wy + wh - bh, ww * 0.13, bh);
          ctx.fillStyle = '#a4a37c'; ctx.fillRect(bx + ww * 0.035, wy + wh - bh * 0.65, ww * 0.025, wh * 0.025);
        }
        line(wx + ww / 2, wy, wx + ww / 2, wy + wh, '#4d6176', width * 0.006);
        line(wx, wy + wh / 2, wx + ww, wy + wh / 2, '#4d6176', width * 0.006);
        ctx.fillStyle = '#182131'; ctx.fillRect(width * 0.07, height * 0.61, width * 0.35, height * 0.17);
        ctx.fillStyle = '#2c3748'; ctx.fillRect(width * 0.09, height * 0.6, width * 0.31, height * 0.07);
        ctx.fillStyle = '#111a28'; ctx.fillRect(width * 0.09, height * 0.75, width * 0.025, height * 0.07);
        ctx.fillRect(width * 0.375, height * 0.75, width * 0.025, height * 0.07);
      } else {
        path([[0, 0], [vx, vy], [0, height]], '#121827');
        path([[width, 0], [vx, vy], [width, height]], '#192438');
        path([[0, height], [vx, vy], [width, height]], '#0a101c');
        for (const edge of [0.12, 0.32, 0.68, 0.88]) line(vx, vy, width * edge, height, '#253348', Math.max(1, width * 0.002));
      }
    }
    const doorX = width * 0.68, doorY = height * 0.22, doorW = width * 0.22, doorH = height * 0.49;
    const panelWidth = doorW * (0.96 - narrativeDoorOpening(action, doorStage.opening, context) * 0.72);
    const handleX = doorX + panelWidth * 0.83 + width * 0.008;
    const handleY = doorY + doorH * 0.55 + height * 0.004;
    if ((paintBackdrop && !apartment) || action === 'door') {
      ctx.fillStyle = '#080d16'; ctx.fillRect(doorX, doorY, doorW, doorH);
      ctx.strokeStyle = '#53667b'; ctx.lineWidth = Math.max(1, width * 0.004); ctx.strokeRect(doorX, doorY, doorW, doorH);
      ctx.fillStyle = '#273347'; ctx.fillRect(doorX, doorY, panelWidth, doorH);
      ctx.fillStyle = '#a1aabc'; ctx.fillRect(handleX - width * 0.008, handleY - height * 0.004, width * 0.016, height * 0.008);
    }
    // Articulated limbs: one shared actor palette and opposing gait phases.
    const stride = pose.stride * s;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      let ankleX = x + side * s * 0.09 + side * stride;
      let ankleY = foot - s * 0.025 - Math.max(0, side * stride) * 0.45;
      const legacyKnee: [number, number] = [x + side * s * 0.078 + side * stride * 0.35, hip + (foot - hip) * 0.52];
      const leg = body && groundedLimb2d([x + side * s * 0.065, hip], [ankleX, ankleY], legacyKnee, side < 0 ? body.leftFoot : body.rightFoot, s * 0.10, s * 0.24, s * 0.23, height * 0.86 - s * 0.025, ground, side < 0 ? body.leftKnee : body.rightKnee);
      if (leg) [ankleX, ankleY] = leg.end;
      const [kneeX, kneeY] = leg?.joint ?? (jointRig ? jointOrLegacy([x + side * s * 0.065, hip], [ankleX, ankleY], legacyKnee, s * 0.24, s * 0.23) : legacyKnee);
      const shade = side < 0 ? '#121824' : '#202936';
      line(x + side * s * 0.065, hip, kneeX, kneeY, shade, s * 0.093);
      line(kneeX, kneeY, ankleX, ankleY, shade, s * 0.071);
      line(ankleX, ankleY, ankleX + s * 0.045, ankleY, '#0b111c', s * 0.048);
    }
    path([[upperX - s * 0.14, shoulder], [upperX + s * 0.14, shoulder], [x + s * 0.105, hip], [x - s * 0.105, hip]], '#111a28');
    // Hoodie seams and a kangaroo pocket keep the actor readable in low light.
    path([[upperX - s * 0.082, hip - s * 0.12], [upperX + s * 0.082, hip - s * 0.12], [x + s * 0.066, hip - s * 0.035], [x - s * 0.066, hip - s * 0.035]], '#1c2635');
    line(upperX - s * 0.025, shoulder + s * 0.025, upperX - s * 0.043, shoulder + s * 0.115, '#6d7785', s * 0.004);
    line(upperX + s * 0.025, shoulder + s * 0.025, upperX + s * 0.043, shoulder + s * 0.115, '#6d7785', s * 0.004);
    let leftHandX = x - s * (0.18 + gesture * 0.07) + stride;
    let leftHandY = hip - s * (0.03 + reaction.lift + gesture * 0.20);
    const legacyLeft: [number, number] = [upperX - s * (0.17 + gesture * 0.025) + stride * 0.5, shoulder + s * (0.15 - reaction.lift * 0.45 - gesture * 0.035)];
    const leftArm = body && motionLimb2d([upperX - s * 0.13, shoulder], [leftHandX, leftHandY], legacyLeft, body.leftHand, s * 0.20, s * 0.18, s * 0.18, body.leftElbow);
    if (leftArm) [leftHandX, leftHandY] = leftArm.end;
    const [leftElbowX, leftElbowY] = leftArm?.joint ?? (jointRig ? jointOrLegacy([upperX - s * 0.13, shoulder], [leftHandX, leftHandY], legacyLeft, s * 0.18, s * 0.18) : legacyLeft);
    line(upperX - s * 0.13, shoulder, leftElbowX, leftElbowY, '#243247', s * 0.075);
    line(leftElbowX, leftElbowY, leftHandX, leftHandY, costumeAccent, s * 0.058);
    const restHandX = x + s * (0.17 + reaction.lift * 0.25), restHandY = hip - s * (0.03 + reaction.lift);
    let handX = action === 'door' ? restHandX + (handleX - restHandX) * doorStage.contact : restHandX - s * pose.reach * 0.08;
    let handY = action === 'door' ? restHandY + (handleY - restHandY) * doorStage.contact : restHandY - s * pose.reach * 0.31;
    const legacyRight: [number, number] = [upperX + s * (0.18 + pose.reach * 0.05), shoulder + s * (0.15 - pose.reach * 0.035 - reaction.lift * 0.4)];
    const rightArm = body && motionLimb2d([upperX + s * 0.13, shoulder], [handX, handY], legacyRight, body.rightHand, s * 0.20, s * 0.18, s * 0.18, body.rightElbow);
    if (rightArm) [handX, handY] = rightArm.end;
    const [elbowX, elbowY] = rightArm?.joint ?? (jointRig ? jointOrLegacy([upperX + s * 0.13, shoulder], [handX, handY], legacyRight, s * 0.18, s * 0.18) : legacyRight);
    line(upperX + s * 0.13, shoulder, elbowX, elbowY, '#26354a', s * 0.075);
    line(elbowX, elbowY, handX, handY, costumeAccent, s * 0.058);
    ctx.fillStyle = '#c79b80'; ctx.beginPath(); ctx.arc(handX, handY, s * 0.027, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b88e79'; ctx.beginPath(); ctx.arc(leftHandX, leftHandY, s * 0.024, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#202a38'; ctx.beginPath(); ctx.ellipse(headX, head, s * 0.111, s * 0.146, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#101722'; ctx.beginPath(); ctx.ellipse(headX, head, s * 0.105, s * 0.14, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b88e79'; ctx.beginPath(); ctx.ellipse(headX + s * 0.013, head + s * 0.012, s * 0.065, s * 0.09, 0, 0, Math.PI * 2); ctx.fill();
    // Distinct eyes, timed blinks and gaze changes instead of a static visor.
    const faceX = headX + s * 0.013;
    const eyeY = head + s * 0.002;
    const gazeX = faceTrack?.gaze ?? Math.max(-1, Math.min(1, action === 'phone' ? pose.reach * 0.9 : reaction.gaze * 25));
    const eyeOpen = faceTrack?.eyes ?? 1;
    const gazeY = action === 'phone' ? pose.reach * 0.0015 : 0;
    for (const side of [-1, 1]) {
      const eyeX = faceX + side * s * 0.029;
      const browY = eyeY - s * (0.022 + reaction.alert * 0.012 + (faceTrack?.brow ?? 0) * 0.008);
      line(eyeX - s * 0.016, browY, eyeX + s * 0.016, browY + side * reaction.alert * s * 0.004, '#46332d', s * 0.004);
      if (pose.blink || eyeOpen < 0.12) {
        line(eyeX - s * 0.016, eyeY, eyeX + s * 0.016, eyeY, '#29232a', s * 0.004);
      } else {
        ctx.fillStyle = '#dfd1c5'; ctx.beginPath(); ctx.ellipse(eyeX, eyeY, s * 0.016, s * (0.007 + reaction.alert * 0.005) * eyeOpen, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#292b34'; ctx.beginPath(); ctx.ellipse(eyeX + s * 0.005 * gazeX, eyeY + s * gazeY, s * 0.006, s * 0.006 * eyeOpen, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    line(faceX, eyeY + s * 0.012, faceX - s * 0.006, eyeY + s * 0.034, '#99715f', s * 0.003);
    line(faceX - s * 0.006, eyeY + s * 0.034, faceX + s * 0.006, eyeY + s * 0.035, '#99715f', s * 0.003);
    const opening = Math.max(0, Math.min(1, Number.isFinite(mouthOpen) ? mouthOpen : 0));
    const phoneme = characterKey ? actorPhonemeAt(context, progress, opening) : undefined;
    ctx.fillStyle = '#422c2d'; ctx.beginPath();
    ctx.ellipse(headX + s * 0.019, head + s * 0.059, s * 0.022 * (phoneme?.width ?? 1), s * (0.003 + Math.max(phoneme?.opening ?? opening, reaction.alert * 0.55) * 0.022), 0, 0, Math.PI * 2); ctx.fill();
    if (action === 'phone') {
      const phoneW = s * 0.07, phoneH = s * 0.115;
      ctx.fillStyle = '#070b13'; ctx.fillRect(handX - phoneW / 2, handY - phoneH, phoneW, phoneH);
      ctx.fillStyle = '#80bbd5'; ctx.fillRect(handX - phoneW * 0.36, handY - phoneH * 0.9, phoneW * 0.72, phoneH * 0.76);
      ctx.fillStyle = '#e0f4ff'; ctx.fillRect(handX - phoneW * 0.25, handY - phoneH * 0.73, phoneW * 0.5, phoneH * 0.08);
      // Display only message content actually authored in the scene, not invented dialogue.
      const message = /Nachricht:\s*([^.!?\n]{1,100}[.!?]?)/iu.exec(sceneText)?.[1]?.trim();
      if (message && pose.reach >= 0.95 && typeof ctx.fillText === 'function') {
        const px = width * 0.14, py = height * 0.12, pw = width * 0.72;
        const unit = Math.min(width, height), pad = unit * 0.038, rowHeight = unit * 0.061;
        const max = pw - 2 * pad, rows: string[] = [];
        ctx.font = `600 ${Math.round(unit * 0.047)}px sans-serif`;
        let row = '';
        for (const word of message.split(/\s+/u)) {
          const next = row ? row + ' ' + word : word;
          if (row && ctx.measureText(next).width > max) { rows.push(row); row = word; }
          else row = next;
        }
        if (row) rows.push(row);
        const ph = Math.max(height * 0.13, pad * 2 + unit * 0.044 + rows.length * rowHeight);
        ctx.fillStyle = '#080f1c'; ctx.fillRect(px, py, pw, ph);
        ctx.strokeStyle = '#65849e'; ctx.lineWidth = width * 0.003; ctx.strokeRect(px, py, pw, ph);
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillStyle = '#9db7cb'; ctx.font = `600 ${Math.round(unit * 0.032)}px sans-serif`;
        ctx.fillText('NEUE NACHRICHT', px + pad, py + pad);
        ctx.fillStyle = '#e8eef5'; ctx.font = `600 ${Math.round(unit * 0.047)}px sans-serif`;
        rows.forEach((value, i) => ctx.fillText(value, px + pad, py + pad + unit * 0.044 + i * rowHeight, max));
      }
    }
    return true;
  } finally { ctx.restore(); }
}
