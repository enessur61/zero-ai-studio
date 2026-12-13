import { PersistentStudioOrder } from '../src/zero/workspace/PersistentStudioOrder.tsx';
import { LocalAudioEditor } from './LocalAudioEditor.tsx';
import { useGoalHandoff, type GoalHandoff } from '../src/zero/workspace/useGoalHandoff.ts';
import { synthesizeLocalFirstThorsten } from '../lib/intelligentModelRouter.ts';
import { watchStudioBackground } from '../src/zero/kernel/studioOperationLease.ts';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { useEffect, useRef, useState } from 'react';
import { Check, Download, FolderPlus, Loader2, Mic, Square, Upload, Volume2 } from 'lucide-react';
import { apiRequest, requestPiperVoiceover } from '../lib/api.ts';
import { synthesizeLocalNarration } from '../lib/localNarration.ts';
import { synthesizeDevicePiper, synthesizeCachedDevicePiper, supportsCachedDevicePiper } from '../lib/devicePiper.ts';
import { spokenGermanText } from '../lib/sceneSpeech.ts';
import { resolveAudioModelId } from '../lib/audioModelMetadata.ts';
import {
  isNativeIOSCoreMLAvailable,
  pickNativeIOSAudio,
  runNativeIOSDiagnostics,
  runNativeIOSSynthesize,
  runNativeIOSTranscribe,
} from '../lib/iosCoreMLBridge.ts';
import type { ProjectAsset, StudioProject } from '../types/zero.ts';

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface AudioStudioViewProps {
  goalHandoff?: GoalHandoff;
  projects: StudioProject[];
  onProjectUpdated: (p: StudioProject) => void;
  assetToLoad?: ProjectAsset | null;
  onAudioAssetLoaded?: () => void;
}

export function AudioStudioView({ projects, onProjectUpdated, assetToLoad, onAudioAssetLoaded, goalHandoff }: AudioStudioViewProps) {
  const [text, setText] = useStudioDraft<string>('audio-text',
    'Nichts im Rauschen passiert ohne Grund. Bei exakt vierhundertdreißig Hertz löste sich die Verzerrung.'
  );
  const [voiceName, setVoiceName] = useState<'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'>(
    'Kore'
  );
  const [style, setStyle] = useStudioDraft<string>('audio-style', 'Ruhige, cinematische deutsche Thriller-Erzählstimme');
  const [expressive, setExpressive] = useStudioDraft<boolean>('audio-expressive', false);
  const [autoVoice, setAutoVoice] = useStudioDraft<boolean>('audio-auto-voice', true);
  const [ttsLoading, setTtsLoading] = useState(false);
  const [persistentBusy, setPersistentBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  // Keep the text belonging to the current recording, not the editable draft.
  const [audioSourceText, setAudioSourceText] = useState<string | undefined>();
  const [audioModelId, setAudioModelId] = useState('gemini-3.8-flash-lite-tts');
  const [audioVoiceLabel, setAudioVoiceLabel] = useState('Kore');
  const [voiceRouteNotice, setVoiceRouteNotice] = useState('');
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [targetProjectId, setTargetProjectId] = useState(projects[0]?.id ?? '');
  const [savingAudio, setSavingAudio] = useState(false);
  const [savedAudioMsg, setSavedAudioMsg] = useState<string | null>(null);

  // Local Transcription
  const [recording, setRecording] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [transcriptSrt, setTranscriptSrt] = useState<string | null>(null);
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const nativeIOSActive = isNativeIOSCoreMLAvailable();
  const autoVoiceOperation = useRef<AbortController | null>(null);

  useEffect(() => () => {
    autoVoiceOperation.current?.abort();
    autoVoiceOperation.current = null;
  }, []);

  useEffect(() => {
    if (!assetToLoad || assetToLoad.type !== 'audio') return;
    const match = /^Voiceover \(([^)]+)\):\s*(.*)$/.exec(assetToLoad.title);
    setAudioUrl(assetToLoad.url);
    setAudioSourceText(assetToLoad.sourceText);
    setAudioVoiceLabel(assetToLoad.voiceLabel || 'Unbekannte Stimme');
    setAudioModelId(assetToLoad.modelId);
    setTtsError(null);
    setSavedAudioMsg(null);
    if (typeof assetToLoad.sourceText === 'string' && assetToLoad.sourceText.length <= 5000) {
      setText(assetToLoad.sourceText);
    }
    if (typeof assetToLoad.voiceLabel === 'string') setAudioVoiceLabel(assetToLoad.voiceLabel);
    if (match) {
      const restoredVoice = match[1];
      if (['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(restoredVoice)) {
        setVoiceName(restoredVoice as typeof voiceName);
      }
      setAudioVoiceLabel(restoredVoice);
      if (!assetToLoad.sourceText && match[2]) setText(match[2]);
    }
    onAudioAssetLoaded?.();
  }, [assetToLoad, onAudioAssetLoaded]);

  useGoalHandoff(goalHandoff, setText, !assetToLoad && !ttsLoading && !recording && !dictating && !transcribing && !savingAudio);

  async function handleGenerateTts(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || persistentBusy || ttsLoading || autoVoiceOperation.current) return;
    const operation = autoVoice ? new AbortController() : null;
    if (operation) autoVoiceOperation.current = operation;
    const stopWatching = operation && watchStudioBackground(() => operation.abort());
    setTtsLoading(true);
    setTtsError(null);
    setVoiceRouteNotice('');
    try {
      if (operation) {
        const spoken = spokenGermanText(text);
        const { recording: data, engine, switched } = await synthesizeLocalFirstThorsten(spoken, {
          deviceAvailable: supportsCachedDevicePiper,
          device: synthesizeCachedDevicePiper,
          piper: requestPiperVoiceover,
          workerStatus: async signal => (await apiRequest<{ status: string }>('/api/audio/tts/piper/status', {
            signal: AbortSignal.any([signal ?? operation.signal, AbortSignal.timeout(8000)]),
          })).status,
        }, operation.signal);
        operation.signal.throwIfAborted();
        setVoiceRouteNotice(switched ? 'Lokale Vorbereitung fehlgeschlagen: dieselbe Thorsten-Stimme auf dem eigenen Piper-Worker.' : engine === 'device' ? 'ZERO AUTO: Thorsten lokal.' : 'ZERO AUTO: eigener Piper-Worker.');
        setAudioUrl(data.audioDataUrl);
        setAudioSourceText(text);
        setSavedAudioMsg(null);
        setAudioModelId(resolveAudioModelId(data.modelUsed, 'piper-tts-de-worker'));
        setAudioVoiceLabel('Thorsten CC0 · Deutsch');
        return;
      }
      const data = await apiRequest<{ audioDataUrl: string; modelUsed?: string }>('/api/audio/tts', {
        method: 'POST',
        body: JSON.stringify({ text, voiceName, style, expressive }),
      });
      setAudioUrl(data.audioDataUrl);
      setAudioSourceText(text);
      setSavedAudioMsg(null);
      setAudioModelId(resolveAudioModelId(data.modelUsed, expressive ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts'));
      setAudioVoiceLabel(voiceName);
    } catch (err) {
      if (!operation || autoVoiceOperation.current === operation) {
        setTtsError(operation?.signal.aborted ? 'Aufnahme unterbrochen. Der Text bleibt erhalten. Erneut starten, um den vorhandenen Auftrag abzurufen oder lokal neu zu beginnen.'
          : err instanceof Error ? err.message : 'TTS fehlgeschlagen');
      }
    } finally {
      stopWatching?.();
      if (!operation || autoVoiceOperation.current === operation) {
        autoVoiceOperation.current = null;
        setTtsLoading(false);
      }
    }
  }

  async function handleGenerateGermanWav(engine: 'device' | 'local' | 'piper') {
    if (!text.trim() || persistentBusy || ttsLoading) return;
    setTtsLoading(true);
    setTtsError(null);
    try {
      const synthesize = engine === 'device' ? synthesizeDevicePiper : engine === 'local' ? synthesizeLocalNarration : requestPiperVoiceover;
      const data = await synthesize(spokenGermanText(text));
      setAudioUrl(data.audioDataUrl);
      setAudioSourceText(text);
      setAudioModelId(resolveAudioModelId(data.modelUsed, engine === 'local' ? 'espeak-ng' : 'piper-tts-de-worker'));
      setAudioVoiceLabel(engine === 'local' ? 'eSpeak NG · Deutsch' : 'Thorsten CC0 · Deutsch');
      setSavedAudioMsg(null);
    } catch (err) {
      setTtsError(err instanceof Error
        ? err.message
        : 'Die WAV-Datei konnte nicht erstellt werden.');
    } finally {
      setTtsLoading(false);
    }
  }

  function handleAppleWebSpeech() {
    if (!('speechSynthesis' in window)) {
      setTtsError('Web Speech API wird von diesem Browser nicht unterstützt.');
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'de-DE';
    const voices = window.speechSynthesis.getVoices();
    const deVoice = voices.find((v) => v.lang.startsWith('de'));
    if (deVoice) utter.voice = deVoice;
    window.speechSynthesis.speak(utter);
  }

  async function handleNativeIOSAudio(modelId: 'piper-tts-de' | 'kokoro-82m') {
    if (modelId === 'piper-tts-de') {
      setTtsError('Piper auf iOS ist derzeit deaktiviert: ONNX Runtime und eSpeak-ng sind noch nicht in das App-Target integriert.');
      return;
    }
    if (!text.trim() || persistentBusy || ttsLoading) return;
    setTtsLoading(true);
    setTtsError(null);
    try {
      const res = await runNativeIOSSynthesize({ modelId, text, voiceName });
      if (res.audioDataUrl) {
        setAudioUrl(res.audioDataUrl);
        setAudioSourceText(text);
        setAudioModelId(modelId);
        setAudioVoiceLabel(voiceName);
        setSavedAudioMsg(null);
      }
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Nativer iOS TTS fehlgeschlagen');
    } finally {
      setTtsLoading(false);
    }
  }

  function handleToggleLocalDictation() {
    if (dictating && recognitionRef.current) {
      recognitionRef.current.stop();
      setDictating(false);
      return;
    }
    setTranscribeError(null);
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setTranscribeError(
        'Browser-Spracherkennung wird von diesem Browser nicht unterstützt. Nutze „Mikrofon aufnehmen“ mit dem verfügbaren ZERO-Transkriptionsmodell.'
      );
      return;
    }
    const rec = new Rec();
    rec.lang = 'de-DE';
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = (ev) => {
      let combined = '';
      for (let i = 0; i < ev.results.length; i += 1) {
        combined += ev.results[i][0].transcript + ' ';
      }
      setTranscript(combined.trim());
      setTranscriptSrt(null);
    };
    rec.onerror = (ev) => {
      setTranscribeError(`Browser-Diktat: ${ev.error}`);
      setDictating(false);
    };
    rec.onend = () => {
      setDictating(false);
    };
    recognitionRef.current = rec;
    rec.start();
    setDictating(true);
  }

  async function handleNativeIOSAudioImport() {
    if (!nativeIOSActive || transcribing) return;
    setTranscribing(true);
    setTranscribeError(null);
    setTranscriptSrt(null);
    try {
      // Diagnostics are local-only. Never fall back to a provider when Whisper is absent.
      const diagnostics = await runNativeIOSDiagnostics('whisper-cpp-small');
      if (diagnostics.available !== true) {
        const detail = diagnostics.availabilityReason || diagnostics.status || diagnostics.runtime;
        throw new Error(
          detail
            ? `Lokale Whisper-Transkription ist nicht verfügbar: ${detail}`
            : 'Lokale Whisper-Transkription ist nicht verfügbar. Runtime und Modellgewichte fehlen oder sind nicht vollständig.'
        );
      }

      const selection = await pickNativeIOSAudio();
      if (!selection.importId) {
        throw new Error('Der native Dateiauswahldialog hat keine gültige Audio-Import-ID geliefert.');
      }
      const result = await runNativeIOSTranscribe({
        importId: selection.importId,
        language: 'de',
      });
      if (typeof result.text !== 'string' || !result.text.trim()) {
        throw new Error('Die lokale Whisper-Runtime hat kein Transkript zurückgegeben.');
      }
      setTranscript(result.text);
      setTranscriptSrt(result.srt ?? null);
    } catch (err) {
      setTranscribeError(
        err instanceof Error ? err.message : 'Lokaler iOS-Audioimport oder Whisper-Transkription fehlgeschlagen.'
      );
    } finally {
      setTranscribing(false);
    }
  }

  async function sendAudioForTranscription(dataUrl: string) {
    setTranscribing(true);
    setTranscribeError(null);
    try {
      const data = await apiRequest<{ transcript: string; srt?: string | null }>('/api/audio/transcribe', {
        method: 'POST',
        body: JSON.stringify({ audioDataUrl: dataUrl }),
      });
      setTranscript(data.transcript);
      setTranscriptSrt(data.srt ?? null);
    } catch (err) {
      setTranscribeError(err instanceof Error ? err.message : 'Transkription fehlgeschlagen');
    } finally {
      setTranscribing(false);
    }
  }

  async function handleToggleRecording() {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    setTranscribeError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Mikrofonaufnahme wird von diesem Browser nicht unterstützt. Bitte eine Audiodatei auswählen.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        if (blob.size > 18 * 1024 * 1024) {
          setTranscribeError('Die Aufnahme ist größer als 18 MB. Bitte kürzer aufnehmen oder komprimieren.');
          return;
        }
        if (!blob.size) {
          setTranscribeError('Die Aufnahme enthält keine Audiodaten. Bitte erneut aufnehmen.');
          return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          void sendAudioForTranscription(String(reader.result));
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch (err) {
      setTranscribeError(
        err instanceof Error ? err.message : 'Mikrofonzugriff verweigert oder nicht verfügbar.'
      );
    }
  }

  function handleAudioUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 18 * 1024 * 1024) {
      setTranscribeError('Die Audiodatei ist größer als 18 MB. Bitte eine kleinere Datei auswählen.');
      e.target.value = '';
      return;
    }
    if (!file.type.startsWith('audio/')) {
      setTranscribeError('Bitte eine gültige Audiodatei auswählen.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string' || !reader.result.startsWith('data:audio/')) {
        setTranscribeError('Die Audiodatei konnte nicht gelesen werden. Bitte erneut auswählen.');
        return;
      }
      void sendAudioForTranscription(reader.result);
    };
    reader.onerror = () => {
      setTranscribeError('Die Audiodatei konnte nicht gelesen werden. Bitte erneut auswählen.');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">ZERO AUDIO STUDIO</h1>
        <p className="text-xs text-slate-400 mt-1">
          Lokale Apple-Sprachausgabe · Gemini-Free-Tier-TTS · Cloudflare Whisper oder Gemini-Free für Transkription
        </p>
      </div>

      <PersistentStudioOrder projects={projects} modes={['speech']} prompt={text} initialVoice={voiceName} onBusyChange={setPersistentBusy}
        disabled={ttsLoading || recording || dictating || transcribing || savingAudio} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-6">
        {/* TTS */}
        <form
          onSubmit={handleGenerateTts}
          className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-white">Text-to-Speech & Voiceover</h2>
          {autoVoice && <p className="text-xs text-slate-400">AUTO bevorzugt die vorhandene lokale Thorsten-Stimme. Falls deren Vorbereitung scheitert, kommt nur der bestätigte eigene Piper-Worker mit derselben Stimme infrage. Individuelle Gemini-Stimmen, mehrsprachige Texte und Regieanweisungen benötigen die ausdrückliche Gemini-Auswahl.</p>}

          <textarea
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Deutschen oder mehrsprachigen Sprechertext eingeben..."
            className="w-full bg-[#090B10] border border-white/[0.1] rounded-xl p-3.5 text-base sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-400 block mb-1">Stimmenprofil</label>
              <select
                value={voiceName}
                disabled={autoVoice || ttsLoading}
                onChange={(e) => setVoiceName(e.target.value as typeof voiceName)}
                className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-white"
              >
                <option value="Kore">Kore (Klar & Präzise)</option>
                <option value="Charon">Charon (Tief & Ruhig)</option>
                <option value="Fenrir">Fenrir (Markant)</option>
                <option value="Puck">Puck (Lebendig)</option>
                <option value="Zephyr">Zephyr (Warm)</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1">Modell</label>
              <select
                value={autoVoice ? 'auto' : expressive ? 'flash' : 'lite'}
                disabled={ttsLoading}
                onChange={(e) => { setAutoVoice(e.target.value === 'auto'); setExpressive(e.target.value === 'flash'); }}
                className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-white"
              >
                <option value="auto">ZERO AUTO · deutsche Thorsten-Stimme</option>
                <option value="lite">Gemini 3.8 Flash Lite TTS (Free Tier · API-Key)</option>
                <option value="flash">Gemini 3.8 Flash TTS Regie (Free Tier · API-Key)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">Regie-Anweisung</label>
            <input
              type="text"
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-white"
            />
          </div>

          {voiceRouteNotice && <p role="status" className="text-xs text-slate-300">{voiceRouteNotice}</p>}
          {ttsError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {ttsError}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5">
            <button
              type="submit"
              disabled={persistentBusy || ttsLoading || !text.trim()}
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              {ttsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4" />}
              {autoVoice ? 'ZERO AUTO · deutsche WAV' : 'Gemini WAV (Free Tier · eigener API-Key)'}
            </button>

            <button
              type="button"
              onClick={handleAppleWebSpeech}
              className="min-h-[44px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white whitespace-nowrap"
            >
              iPhone lokal vorlesen · kostenlos
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateGermanWav('local')}
              disabled={persistentBusy || ttsLoading || !text.trim()}
              className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] disabled:opacity-50 text-xs font-medium text-white"
            >
              Deutsch als WAV · offline (synthetisch)
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateGermanWav('device')}
              disabled={persistentBusy || ttsLoading || !text.trim()}
              className="min-h-[44px] px-3.5 rounded-xl bg-teal-500/15 border border-teal-500/30 disabled:opacity-50 text-xs font-medium text-teal-300"
            >
              Thorsten CC0 als WAV · auf diesem Gerät
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateGermanWav('piper')}
              disabled={persistentBusy || ttsLoading || !text.trim()}
              className="min-h-[44px] px-3.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 disabled:opacity-50 text-xs font-medium text-teal-300 whitespace-nowrap"
            >
              {ttsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4" />}
              Piper Deutsch WAV · eigener Worker
            </button>

            {nativeIOSActive && (
              <span className="min-h-[44px] px-3.5 rounded-xl border border-amber-500/20 text-xs text-amber-300 inline-flex items-center">
                Piper iOS: nicht verfügbar (Runtime fehlt)
              </span>
            )}
          </div>

          {audioUrl && (
            <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
              <audio src={audioUrl} controls className="w-full" />
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={audioUrl}
                  download={`zero-voice-${audioVoiceLabel.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}.wav`}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#090B10] border border-white/[0.1] text-xs text-slate-200 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  WAV herunterladen
                </a>
                {projects.length > 0 && (
                  <>
                    <select
                      value={(projects.some((p) => p.id === targetProjectId) ? targetProjectId : '') || ''}
                      onChange={(e) => {
                        setTargetProjectId(e.target.value);
                        setSavedAudioMsg(null);
                      }}
                      className="min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-2.5 text-xs text-slate-200"
                    >
                      <option value="">Projekt auswählen</option>
                    {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={savingAudio}
                      onClick={async () => {
                        const pid = (projects.some((p) => p.id === targetProjectId) ? targetProjectId : '');
                        if (!pid || !audioUrl) return;
                        setSavingAudio(true);
                        setSavedAudioMsg(null);
                        setTtsError(null);
                        try {
                          const res = await apiRequest<{ project: StudioProject }>(
                            `/api/projects/${pid}/assets`,
                            {
                              method: 'POST',
                              body: JSON.stringify({
                                type: 'audio',
                                title: `Voiceover (${audioVoiceLabel}): ${(audioSourceText || 'Aufnahme').slice(0, 36)}`,
                                url: audioUrl,
                                modelId: audioModelId,
                                sourceText: audioSourceText && audioSourceText.length <= 5000 ? audioSourceText : undefined,
                                voiceLabel: audioVoiceLabel.slice(0, 100),
                              }),
                            }
                          );
                          onProjectUpdated(res.project);
                          setSavedAudioMsg(`In "${res.project.title}" gespeichert.`);
                        } catch (err) {
                          setTtsError(err instanceof Error ? err.message : 'Audio konnte nicht im Projekt gespeichert werden.');
                        } finally {
                          setSavingAudio(false);
                        }
                      }}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-medium text-white inline-flex items-center gap-1.5"
                    >
                      {savingAudio ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : savedAudioMsg ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <FolderPlus className="w-3.5 h-3.5" />
                      )}
                      In Projekt speichern
                    </button>
                  </>
                )}
              </div>
              {savedAudioMsg && (
                <p className="text-xs text-emerald-400">{savedAudioMsg}</p>
              )}
            </div>
          )}
        </form>

        {/* STT & Subtitles */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4">
          <h2 className="text-base font-semibold text-white">
            Spracherkennung & Transkript
          </h2>
          <p className="text-xs text-slate-400">
            Mikrofonaufnahme direkt vom iPhone oder Audio-Datei hochladen — ZERO CORE nutzt bevorzugt das aktivierte Cloudflare-Whisper-Modell (gemeinsames Workers-AI-Free-Kontingent) oder ein aktiviertes Gemini-Free-Modell. Kein kostenpflichtiger Fallback. Browser-Diktat kann je nach Gerät eine Netzwerkverbindung benötigen.
          </p>

          <div className="flex flex-wrap gap-2.5">
            <button
              onClick={handleToggleRecording}
              className={`min-h-[44px] px-4 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                recording
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
              }`}
            >
              {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              {recording ? 'Aufnahme stoppen' : 'Mikrofon aufnehmen'}
            </button>

            {nativeIOSActive && (
              <button
                type="button"
                onClick={() => void handleNativeIOSAudioImport()}
                disabled={transcribing}
                className="min-h-[44px] px-3.5 rounded-xl border border-teal-500/30 bg-teal-500/10 text-xs font-medium text-teal-200 disabled:opacity-50 whitespace-nowrap"
              >
                Native iOS-Dateiimport · lokal
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleLocalDictation}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                dictating
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-white/[0.06] hover:bg-white/[0.1] border-white/[0.08] text-white'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              {dictating ? 'Diktat stoppen' : 'Browser-Diktat (0 €)'}
            </button>

            <label className="min-h-[44px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer whitespace-nowrap">
              <Upload className="w-4 h-4" />
              Audiodatei wählen
              <input type="file" accept="audio/*" onChange={handleAudioUpload} className="hidden" />
            </label>
          </div>

          {transcribing && (
            <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] text-xs text-slate-300 inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Audio wird transkribiert...
            </div>
          )}

          {transcribeError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {transcribeError}
            </div>
          )}

          <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] min-h-[180px] text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
            {transcript || 'Noch keine Transkription vorhanden.'}
          </div>
          {transcriptSrt && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3">
              <p className="text-xs text-emerald-300">Echte Wort-Zeitstempel erkannt · {transcriptSrt.split(/\n\n/).length} Untertitelblöcke</p>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([transcriptSrt], { type: 'application/x-subrip;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const anchor = document.createElement('a');
                  anchor.href = url;
                  anchor.download = 'zero-transkript.srt';
                  anchor.click();
                  URL.revokeObjectURL(url);
                }}
                className="min-h-[44px] rounded-xl bg-[#2563EB] px-3.5 text-xs font-medium text-white inline-flex items-center gap-2"
              >
                <Download className="h-3.5 w-3.5" />
                SRT herunterladen
              </button>
            </div>
          )}
          {transcript && !transcriptSrt && !dictating && !transcribing && (
            <p className="text-[11px] text-slate-500">Für dieses Transkript wurden keine verlässlichen Wort-Zeitstempel geliefert; daher wird keine SRT-Datei erfunden.</p>
          )}
        </div>
      </div>
      <LocalAudioEditor currentAudio={audioUrl} currentVoice={audioVoiceLabel} projects={projects} onProjectUpdated={onProjectUpdated} />
    </div>
  );
}
