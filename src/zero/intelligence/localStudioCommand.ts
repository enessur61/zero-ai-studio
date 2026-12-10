import type { ImageExportMime, ImageExportRatio, ImageAnchor, ImageExportLook } from '../../../lib/localImageExport.ts';
import type { StudioAudioExportRate } from '../../../lib/localAudioEditor.ts';

// Closed grammar for explicit local commands. Neither imported text, model output
// nor an unrecognized natural-language request is an executable instruction.
export const LOCAL_COMMAND_LIMIT = 8192;
export type LocalStudioCommand =
  | { kind: 'research'; query: string }
  | { kind: 'json'; source: number }
  | { kind: 'replace'; source: number; find: string; replacement: string }
  | { kind: 'music'; durationSec: number; description: string }
  | { kind: 'audio'; mono: boolean; exportRate?: StudioAudioExportRate }
  | { kind: 'image'; ratios: readonly ImageExportRatio[]; mime: ImageExportMime; horizontal: ImageAnchor; look?: ImageExportLook };

export const LOCAL_COMMAND_EXAMPLES = [
  'Suche: ZERO Engine', 'JSON: 1', 'Ersetzen: 1\n["alter Text", "neuer Text"]',
  'Musik: 8 s düstere Spannung', 'Audio: normalisieren mono 48000', 'Bild: alle png kontrast',
] as const;

export function localCommandHandoff(prompt: string): string | undefined {
  const match = /^\/(?:lokal|local)(?:\s+|$)/iu.exec(prompt.trim());
  return match ? prompt.trim().slice(match[0].length).trim() : undefined;
}

export function parseLocalStudioCommand(input: string): LocalStudioCommand {
  const fail = () => new Error('Lokaler Befehl nicht unterstützt. Nutze eines der Beispiele. Es wird keine KI-Anfrage gestartet.');
  if (typeof input !== 'string' || input.length > LOCAL_COMMAND_LIMIT || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(input)) throw fail();
  const text = input.trim();
  const header = /^(suche|search|json|ersetzen|replace|musik|music|audio|bild|image)\s*:[ \t]*/iu.exec(text);
  if (!header) throw fail();
  const args = text.slice(header[0].length);
  switch (header[1].toLowerCase()) {
    case 'suche': case 'search':
      if (!args || args.length > 512 || /[\r\n]/u.test(args)) throw fail();
      return { kind: 'research', query: args };
    case 'json':
      if (!/^[1-8]$/u.test(args)) throw fail();
      return { kind: 'json', source: Number(args) - 1 };
    case 'ersetzen': case 'replace': {
      const match = /^([1-8])\r?\n([\s\S]+)$/u.exec(args);
      if (!match) throw fail();
      let pair: unknown;
      try { pair = JSON.parse(match[2]); } catch { throw fail(); }
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string' || !pair[0]) throw fail();
      return { kind: 'replace', source: Number(match[1]) - 1, find: pair[0], replacement: pair[1] };
    }
    case 'musik': case 'music': {
      const match = /^(\d{1,2})\s*(?:sekunden|seconds|sek\.?|s)\s+([^\r\n]{1,1200})$/iu.exec(args);
      if (!match || Number(match[1]) < 4 || Number(match[1]) > 60 || !match[2].trim()) throw fail();
      return { kind: 'music', durationSec: Number(match[1]), description: match[2].trim() };
    }
    case 'audio': {
      const match = /^(?:normalisieren|normalize)(?:\s+(mono))?(?:\s+(16000|24000|44100|48000))?$/iu.exec(args);
      if (!match) throw fail();
      return { kind: 'audio', mono: Boolean(match[1]), ...(match[2] ? { exportRate: Number(match[2]) as StudioAudioExportRate } : {}) };
    }
    case 'bild': case 'image': {
      const match = /^(16:9|9:16|1:1|4:3|alle|all)(?:\s+(png|jpeg|jpg))?(?:\s+(links|mitte|rechts|left|center|right))?(?:\s+(weich|soft|kontrast|contrast))?$/iu.exec(args);
      if (!match) throw fail();
      const ratio = match[1].toLowerCase();
      const ratios: readonly ImageExportRatio[] = ratio === 'alle' || ratio === 'all' ? ['16:9', '9:16', '1:1'] : [ratio as ImageExportRatio];
      const anchor = match[3]?.toLowerCase();
      return { kind: 'image', ratios, mime: !match[2] || match[2].toLowerCase() === 'png' ? 'image/png' : 'image/jpeg',
        horizontal: anchor === 'links' || anchor === 'left' ? 0 : anchor === 'rechts' || anchor === 'right' ? 1 : .5,
        ...(match[4] ? { look: (['weich', 'soft'].includes(match[4].toLowerCase()) ? 'soft' : 'contrast') as ImageExportLook } : {}) };
    }
    default: throw fail();
  }
}
