// Independent V13 recovery: only the inserted silence between takes changes.
// This is punctuation-based pacing, not emotion recognition or forced alignment.
export function compactCastGapSeconds(previous, next) {
  if (previous.speakerId === next.speakerId) return 0.06;
  return /[?!…][»«“”’"']?$/u.test(previous.text.trim()) ? 0.14 : 0.10;
}
