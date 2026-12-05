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
export function assertBrowserExportPrerequisites(requireVoice: boolean): void {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  try {
    assertExportPrerequisites({
      foreground: document.visibilityState !== 'hidden',
      recorderAvailable: typeof MediaRecorder === 'function',
      captureAvailable: typeof canvas.captureStream === 'function',
      canvas2dAvailable: Boolean(canvas.getContext('2d')),
      frameCallbackAvailable: typeof document.createElement('video').requestVideoFrameCallback === 'function',
      audioContextAvailable: typeof (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) === 'function',
    }, requireVoice);
  } finally {
    canvas.width = canvas.height = 0;
  }
}
