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
  'narrator-soft': {
    style: 'Behalte die natürliche deutsche Erzählerstimme. Sprich etwas leiser und nahbar, mit ruhiger, verständlicher Artikulation. Vermeide tonloses Flüstern und unnatürliche Pausen.',
    gain: 0.86,
  },
  'narrator-urgent': {
    style: 'Behalte die natürliche deutsche Erzählerstimme. Erzähle mit wachsender Dringlichkeit, gezielten dynamischen Akzenten und verständlicher Aussprache. Nicht schreien oder hastig Silben verschlucken.',
    gain: 1,
  },
  'narrator-sad': {
    style: 'Behalte die natürliche deutsche Erzählerstimme. Erzähle nachdenklich mit zurückhaltender Trauer und kurzen Pausen. Verständlich und ohne künstliche Verlangsamung.',
    gain: 0.83,
  },
  'narrator-joyful': {
    style: 'Behalte die natürliche deutsche Erzählerstimme. Lass die Freude wach und warm klingen. Setze lebendige Akzente und lass den Gedanken natürlich ausklingen.',
    gain: 0.95,
  },
  'dark-escalating': {
    style: 'Tiefe, dunkle, klare deutsche Erzählerstimme. Beginne vertraulich und kontrolliert, steigere nach dem Wendepunkt hörbar die Dringlichkeit und Betonung. Verständlich bleiben, nicht schreien.',
    gain: 0.94,
  },
  'dark-release': {
    style: 'Tiefe, dunkle, klare deutsche Erzählerstimme. Beginne angespannt und deutlich; nimm nach dem Wendepunkt Tempo und Lautstärke zurück. Ende leise, aber verständlich.',
    gain: 0.9,
  },
  'narrator-escalating': {
    style: 'Behalte die natürliche deutsche Erzählerstimme. Beginne ruhig, steigere nach dem Wendepunkt hörbar Dringlichkeit und Betonung. Nicht schreien oder Silben verschlucken.',
    gain: 0.94,
  },
  'narrator-release': {
    style: 'Behalte die natürliche deutsche Erzählerstimme. Beginne angespannt und deutlich, nimm nach dem Wendepunkt Tempo und Lautstärke zurück und ende leise und verständlich.',
    gain: 0.9,
  },
  'actor-quiet': {
    style: 'Behalte die individuelle Rollenstimme und ihre natürliche Tonlage. Sprich leise, vertraulich und verständlich. Kurze situativ passende Pausen, keine tonlosen Silben.',
    gain: 1,
  },
  'actor-urgent': {
    style: 'Behalte die individuelle Rollenstimme. Spiele die Dringlichkeit mit glaubwürdiger Spannung, wechselnder Betonung und natürlichem Tempo. Nicht schreien oder Silben verschlucken.',
    gain: 1,
  },
  'actor-escalating': {
    style: 'Behalte die individuelle Rollenstimme. Beginne leise und kontrolliert, steigere nach dem Wendepunkt hörbar Dringlichkeit und Betonung. Verständlich bleiben, nicht schreien.',
    gain: 1,
  },
  'actor-release': {
    style: 'Behalte die individuelle Rollenstimme. Beginne angespannt und deutlich, nimm nach dem Wendepunkt Tempo und Lautstärke zurück. Ende leise und verständlich.',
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
  const narration = scene.speechTurns?.length
    ? scene.speechTurns.filter(turn => turn.speakerId === 'narrator').map(turn => turn.text).join(' ')
    : scene.narrationText ?? '';
  const action = `${scene.title} ${narration}`;
  const darkGenre = Boolean(genre && /thriller|mystery|noir|horror|düster|spannung/i.test(genre));
  // One narrated passage has one performance direction. In a multi-turn
  // scene keep the existing scene-level mix; individual takes have their own cues.
  if (!scene.speechTurns?.length || scene.speechTurns.filter(turn => turn.speakerId === 'narrator').length === 1) {
    const explicit = explicitNarratorDirection(darkGenre, narration);
    if (explicit) return explicit;
  }
  if (!darkGenre) {
    const emotion = detectPerformanceCue(narration) ?? detectPerformanceCue(scene.title);
    if (emotion === 'actor-sad') return 'narrator-sad';
    if (emotion === 'actor-joyful') return 'narrator-joyful';
    if (emotion === 'actor-quiet') return 'narrator-soft';
    if (emotion === 'actor-urgent') return 'narrator-urgent';
    return;
  }
  if (/plötzlich|panik|enthüllung|wendepunkt|überstürzt|letzte wendung|letzte chance|alarm/i.test(action)) return 'urgent';
  if (/flüster|schleich|heimlich|atem an|hält inne|leise|stille|klopfen|türklinke/i.test(`${action} ${scene.soundCue}`)) return 'quiet';
  return 'restrained';
}

function explicitNarratorDirection(darkGenre: boolean, text: string): NarratorDirection | undefined {
  // A single take can have a performance arc without splitting or changing its text.
  // Only an authored transition between opposed cues authorizes this direction.
  const arc = performanceArc(text);
  if (arc === 'actor-escalating') return darkGenre ? 'dark-escalating' : 'narrator-escalating';
  if (arc === 'actor-release') return darkGenre ? 'dark-release' : 'narrator-release';
  const cue = detectPerformanceCue(text);
  if (cue === 'actor-sad') return 'narrator-sad';
  if (cue === 'actor-joyful') return 'narrator-joyful';
  if (cue === 'actor-quiet') return darkGenre ? 'quiet' : 'narrator-soft';
  if (cue === 'actor-urgent') return darkGenre ? 'urgent' : 'narrator-urgent';
}

/** Direct individual narrator takes without changing the identity of archived
 * recordings. Explicit line cues win over the scene title. */
export function narratorDirectionForLine(genre: string | undefined, scene: NarratorScene, text: string): NarratorDirection | undefined {
  const darkGenre = Boolean(genre && /thriller|mystery|noir|horror|düster|spannung/i.test(genre));
  return explicitNarratorDirection(darkGenre, text) ?? narratorDirectionForScene(genre, { ...scene, narrationText: text, speechTurns: undefined });
}

export function narratorSceneGain(genre: string | undefined, scene: NarratorScene): number {
  const narratorOnly = scene.speechTurns?.length
    ? scene.speechTurns.every(turn => turn.speakerId === 'narrator')
    : Boolean(scene.narrationText?.trim()) && !scene.dialogueText?.trim();
  const direction = narratorOnly ? narratorDirectionForScene(genre, scene) : undefined;
  return direction ? NARRATOR_DIRECTIONS[direction].gain : 1;
}

function detectPerformanceCue(cue: string): NarratorDirection | undefined {
  if (/\b(?:panik|alarm|dringend|gefahr|beeil dich|schnell weg|hilfe|lauter|lautstark|aufgeregt)\b/iu.test(cue)) return 'actor-urgent';
  if (/\blaut(?=\s*(?:[.!?,;:]|$)|\s+(?:und|rufen|sprechen|schreien)\b)|\b(?:spricht|sprach|ruft|rief|schreit|schrie)\s+laut\b/iu.test(cue)) return 'actor-urgent';
  if (/flüster|heimlich|leise|sei still|nicht gehört werden/iu.test(cue)) return 'actor-quiet';
  if (/traurig|trauer|abschied|verzweifel|es tut mir leid/iu.test(cue)) return 'actor-sad';
  if (/freude|freu mich|wunderbar|jubel|geschafft/iu.test(cue)) return 'actor-joyful';
  return undefined;
}

function performanceArc(text: string): NarratorDirection | undefined {
  // Retain "plötzlich" as a cue in the following clause, not just a separator.
  const cues = text.split(/\b(?:aber|doch|dann|danach|anschließend)\b|(?=\bplötzlich\b)/iu)
    .map(part => detectPerformanceCue(part) ?? (/\bplötzlich\b/iu.test(part) ? 'actor-urgent' : undefined)).filter((cue): cue is NarratorDirection => cue !== undefined);
  if (cues.length < 2) return undefined;
  if (cues[0] === 'actor-quiet' && cues.at(-1) === 'actor-urgent') return 'actor-escalating';
  if (cues[0] === 'actor-urgent' && cues.at(-1) === 'actor-quiet') return 'actor-release';
  return undefined;
}

/** Actor direction never changes the assigned voice or spoken dialogue. */
export function actorDirectionForLine(scene: Pick<NarratorScene, 'title'>, text: string): NarratorDirection | undefined {
  // A line's own performance cue takes precedence over the scene title.
  return performanceArc(text) ?? detectPerformanceCue(text) ?? detectPerformanceCue(scene.title);
}

/** Send performance cues rather than dialogue text to the motion prompt. */
export function actorMotionDirection(direction?: NarratorDirection): string | undefined {
  switch (direction) {
    case 'actor-quiet': return 'Keep the speaker still and close, with restrained facial motion and a deliberate gaze.';
    case 'actor-urgent': return 'Show controlled urgency in the eyes and face without exaggerated head motion.';
    case 'actor-escalating': return 'Begin with restrained facial motion, then build controlled urgency in the eyes and expression without exaggeration.';
    case 'actor-release': return 'Begin with controlled tension, then relax the gaze and facial expression while keeping the mouth readable.';
    case 'actor-sad': return 'Use restrained facial acting, one brief lowered glance and minimal head movement.';
    case 'actor-joyful': return 'Use a natural brightening of the eyes and a gentle expression, keeping the mouth readable.';
    default: return undefined;
  }
}

/** Keep older provider reservation identities reproducible. Only a new draft
 * which opted into this contract may send its authored performance instead
 * of the historically inferred direction. No archived job is re-keyed. */
export function roleSynthesisDirection(version: unknown, authored: NarratorDirection | undefined, inferred: NarratorDirection | undefined): NarratorDirection | undefined {
  if (version !== 1) return inferred;
  if (authored !== undefined && !isNarratorDirection(authored)) throw new Error('Ungültige Rollenregie.');
  return authored ?? inferred;
}
