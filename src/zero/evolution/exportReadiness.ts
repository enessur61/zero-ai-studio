/** Hard prerequisites shared by native MP4 and the explicitly approved CPU path.
 * This is a local preflight, not a recorder, codec, decoder or playback proof. */
export interface ExportPrerequisites {
  foreground: boolean;
  recorderAvailable: boolean;
  captureAvailable: boolean;
  canvas2dAvailable: boolean;
  frameCallbackAvailable: boolean;
  audioContextAvailable: boolean;
}
export function assertExportPrerequisites(state: ExportPrerequisites, requireVoice: boolean): void {
  if (!state.foreground) throw new Error('ZERO muss für die Filmproduktion im Vordergrund geöffnet sein.');
  if (!state.recorderAvailable || !state.captureAvailable || !state.canvas2dAvailable) {
    throw new Error('Lokaler Videoexport in diesem Browser nicht verfügbar. Kein neuer KI-Medienauftrag gestartet.');
  }
  if (!state.frameCallbackAvailable) throw new Error('Die erforderliche Frameprüfung für den Filmexport ist in diesem Browser nicht verfügbar. Kein neuer KI-Medienauftrag gestartet.');
  if (requireVoice && !state.audioContextAvailable) throw new Error('Sprachprüfung und Tonmischung in diesem Browser nicht verfügbar. Kein neuer KI-Medienauftrag gestartet.');
}

/** No capture, recording, download or network call. Do not reject a browser
 * merely because isTypeSupported is absent/false: the renderer tries defaults. */
export function hasDataFrameEncoder(): boolean {
  return typeof VideoEncoder === 'function' && typeof VideoEncoder.isConfigSupported === 'function' &&
    typeof VideoFrame === 'function' && typeof WritableStream === 'function';
}

// Limit the stereo 48 kHz float mix to 44 MiB. Longer productions retain
// the streaming recorder, including its interruption and drift checks.
export const MAX_SPOKEN_FRAME_SECONDS = 120;

export function hasSpokenFrameEncoder(): boolean {
  return hasDataFrameEncoder() && typeof OfflineAudioContext === 'function';
}

export function assertBrowserExportPrerequisites(requireVoice: boolean, silentDataFilm = false, spokenStoryboard = false): void {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  try {
    const direct = (silentDataFilm && !requireVoice && hasDataFrameEncoder()) ||
      (spokenStoryboard && requireVoice && hasSpokenFrameEncoder());
    assertExportPrerequisites({
      foreground: document.visibilityState !== 'hidden',
      recorderAvailable: direct || typeof MediaRecorder === 'function',
      captureAvailable: direct || typeof canvas.captureStream === 'function',
      canvas2dAvailable: Boolean(canvas.getContext('2d')),
      frameCallbackAvailable: typeof document.createElement('video').requestVideoFrameCallback === 'function',
      audioContextAvailable: typeof (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) === 'function',
    }, requireVoice);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** A verified existing MP4 needs a decoder, not a recorder or audio mixer.
 * Retain the original render failure so a recovery miss cannot authorize any
 * new media generation. The caller must enforce it before normal production. */
export function checkDirectorRenderPrerequisites(requireVoice: boolean, mayRecoverCompleted: boolean, silentDataFilm = false, spokenStoryboard = false): Error | undefined {
  try { assertBrowserExportPrerequisites(requireVoice, silentDataFilm, spokenStoryboard); }
  catch (error) {
    const failure = error instanceof Error ? error : new Error('Lokaler Videoexport nicht verfügbar.');
    if (!mayRecoverCompleted || document.visibilityState === 'hidden') throw failure;
    return failure;
  }
  return undefined;
}
