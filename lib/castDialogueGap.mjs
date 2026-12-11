const directedPause = (direction) => {
  switch (direction) {
    case 'restrained':
    case 'quiet':
    case 'narrator-soft':
    case 'narrator-sad':
    case 'dark-release':
    case 'narrator-release':
    case 'actor-quiet':
    case 'actor-sad':
    case 'actor-release': return 0.03;
    case 'urgent':
    case 'narrator-urgent':
    case 'actor-urgent': return -0.02;
    default: return 0;
  }
};

/** Emotion remains authored performance direction; punctuation sets the base
 * pause. The cap preserves the cast timeline's verified 250 ms boundary. */
export function directedCastGapSeconds(previous, next, direction, compact = false) {
  const sameSpeaker = previous.speakerId === next.speakerId;
  const base = compact ? (sameSpeaker ? 0.06 : 0.10) : (sameSpeaker ? 0.10 : 0.16);
  const ending = previous.text.trim().replace(/[\s"'’”»«„“)\]}]+$/u, '');
  let gap = base;
  if (/(?:…|\.{2,})$/u.test(ending)) {
    gap = compact ? (sameSpeaker ? 0.12 : 0.18) : (sameSpeaker ? 0.18 : 0.25);
  } else if (/[?!]+$/u.test(ending)) {
    gap = compact ? (sameSpeaker ? 0.08 : 0.14) : (sameSpeaker ? 0.12 : 0.22);
  } else if (/[,;:—–]$/u.test(ending)) {
    gap = compact ? (sameSpeaker ? 0.08 : 0.12) : (sameSpeaker ? 0.12 : 0.20);
  }
  const bounded = Math.max(compact ? 0.04 : 0.06, Math.min(0.25, gap + directedPause(direction)));
  return Math.round(bounded * 1000) / 1000;
}

export function compactCastGapSeconds(previous, next, direction) {
  return directedCastGapSeconds(previous, next, direction, true);
}
