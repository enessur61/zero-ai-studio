/** Keep an already-requested audio track active through narration gaps and the final frame. */
export function createContinuousAudioCarrier(context: AudioContext, destination: AudioNode): { dispose: () => void } {
  const oscillator = context.createOscillator();
  let gain: GainNode | undefined;
  let started = false;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (started) { try { oscillator.stop(); } catch { /* context closed */ } }
    try { oscillator.disconnect(); } catch { /* already disconnected */ }
    try { gain?.disconnect(); } catch { /* already disconnected */ }
  };
  try {
    gain = context.createGain();
    gain.gain.value = 0;
    oscillator.connect(gain).connect(destination);
    oscillator.start();
    started = true;
    return { dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
