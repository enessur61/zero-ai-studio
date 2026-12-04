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
  'actor-quiet': {
    style: 'Behalte die individuelle Rollenstimme und ihre natürliche Tonlage. Sprich leise, vertraulich und verständlich. Kurze situativ passende Pausen, keine tonlosen Silben.',
    gain: 1,
  },
  'actor-urgent': {
    style: 'Behalte die individuelle Rollenstimme. Spiele die Dringlichkeit mit glaubwürdiger Spannung, wechselnder Betonung und natürlichem Tempo. Nicht schreien oder Silben verschlucken.',
    gain: 1,
  },
  'actor-sad': {
    style: 'Behalte die individuelle Rollenstimme. Spiele die Trauer zurückhaltend, mit natürlichen Pausen und gefühlvoller Betonung. Verständlich sprechen, nicht künstlich langsam.',
    gain: 1,
  },
  'actor-joyful': {
    style: 'Behalte die individuelle Rollenstimme. Spiele Freude mit lebendiger, warmer und natürlicher Betonung. Keine übertriebene oder karikierende Aussprache.',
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

/** Actor direction never changes the assigned voice or spoken dialogue. */
export function actorDirectionForLine(scene: Pick<NarratorScene, 'title'>, text: string): NarratorDirection | undefined {
  const cue = scene.title + ' ' + text;
  if (/\b(?:panik|alarm|dringend|gefahr|beeil dich|schnell weg|hilfe)\b/iu.test(cue)) return 'actor-urgent';
  if (/flüster|heimlich|leise|sei still|nicht gehört werden/iu.test(cue)) return 'actor-quiet';
  if (/traurig|trauer|abschied|verzweifel|es tut mir leid/iu.test(cue)) return 'actor-sad';
  if (/freude|freu mich|wunderbar|jubel|geschafft/iu.test(cue)) return 'actor-joyful';
  return undefined;
}
