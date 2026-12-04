export const NARRATOR_DIRECTIONS = {
  restrained: {
    style: 'Tiefe, dunkle, klare deutsche Erzählerstimme. Ruhig und nah am Mikrofon, mit unterschwelliger Spannung. Keine künstlich verlangsamte Aussprache.',
    gain: 0.9,
  },
  quiet: {
    style: 'Tiefe, dunkle, klare deutsche Erzählerstimme. Sprich leiser und vertraulich, als dürfe dich niemand hören. Gezielte kurze Pausen, Konsonanten bleiben verständlich, kein tonloses Flüstern.',
    gain: 0.76,
  },
  urgent: {
    style: 'Tiefe, dunkle, klare deutsche Erzählerstimme. Beginne kontrolliert, steigere Dringlichkeit und Lautstärke zum entscheidenden Satz und setze bewusste Akzente. Nicht schreien und Silben nicht verschlucken.',
    gain: 1,
  },
} as const;

export type NarratorDirection = keyof typeof NARRATOR_DIRECTIONS;

export function isNarratorDirection(value: unknown): value is NarratorDirection {
  return typeof value === 'string' && Object.hasOwn(NARRATOR_DIRECTIONS, value);
}

interface NarratorScene { title: string; soundCue: string; narrationText?: string; dialogueText?: string; speechTurns?: readonly { speakerId: string; text?: string }[]; }

export function narratorDirectionForScene(genre: string | undefined, scene: NarratorScene): NarratorDirection | undefined {
  if (!genre || !/thriller|mystery|noir|horror|düster|spannung/i.test(genre)) return;
  const narration = scene.speechTurns?.length
    ? scene.speechTurns.filter(turn => turn.speakerId === 'narrator').map(turn => turn.text).join(' ')
    : scene.narrationText ?? '';
  const action = `${scene.title} ${narration}`;
  if (/plötzlich|panik|enthüllung|wendepunkt|überstürzt|letzte wendung|letzte chance|alarm/i.test(action)) return 'urgent';
  if (/flüster|schleich|heimlich|atem an|hält inne|leise|stille|klopfen|türklinke/i.test(`${action} ${scene.soundCue}`)) return 'quiet';
  return 'restrained';
}

export function narratorSceneGain(genre: string | undefined, scene: NarratorScene): number {
  const narratorOnly = scene.speechTurns?.length
    ? scene.speechTurns.every(turn => turn.speakerId === 'narrator')
    : Boolean(scene.narrationText?.trim()) && !scene.dialogueText?.trim();
  const direction = narratorOnly ? narratorDirectionForScene(genre, scene) : undefined;
  return direction ? NARRATOR_DIRECTIONS[direction].gain : 1;
}
