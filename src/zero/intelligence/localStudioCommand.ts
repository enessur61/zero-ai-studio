import type { ImageExportMime, ImageExportRatio, ImageAnchor, ImageExportLook } from '../../../lib/localImageExport.ts';
import type { StudioAudioExportRate } from '../../../lib/localAudioEditor.ts';

// Closed grammar for explicit local commands. Neither imported text, model output
// nor an unrecognized natural-language request is an executable instruction.
export const LOCAL_COMMAND_LIMIT = 8192;
export type LocalResearchCommand =
  | { kind: 'research'; query: string }
  | { kind: 'research-set'; queries: readonly string[] };
export type LocalTextCommand = LocalResearchCommand
  | { kind: 'json'; source: number }
  | { kind: 'replace'; source: number; find: string; replacement: string };

export type LocalStudioOperation = LocalTextCommand
  | { kind: 'workflow'; steps: readonly LocalTextCommand[] }
  | { kind: 'music'; durationSec: number; description: string }
  | { kind: 'audio'; mono: boolean; exportRate?: StudioAudioExportRate; fromMusic?: true; repair?: true }
  | { kind: 'image'; ratios: readonly ImageExportRatio[]; mime: ImageExportMime; horizontal: ImageAnchor; look?: ImageExportLook };

export type LocalStudioCommand = LocalStudioOperation | {
  kind: 'package'; steps: readonly Readonly<{ input: string; command: LocalStudioOperation }>[];
};
export const LOCAL_RESEARCH_MAX_QUERIES = 4;
export const LOCAL_PACKAGE_MAX_STEPS = 4;
export function isLocalResearch(command: LocalStudioOperation): command is LocalResearchCommand {
  return command.kind === 'research' || command.kind === 'research-set';
}

export const LOCAL_COMMAND_EXAMPLES = [
  'Suche: ZERO Engine', 'JSON: 1', 'Ersetzen: 1\n["alter Text", "neuer Text"]',
  'Musik: 8 s düstere Spannung', 'Audio: normalisieren mono 48000', 'Audio: reparieren', 'Bild: alle png kontrast',
] as const;

export function localCommandHandoff(prompt: string): string | undefined {
  const match = /^\/(?:lokal|local)(?:\s+|$)/iu.exec(prompt.trim());
  return match ? prompt.trim().slice(match[0].length).trim() : undefined;
}

export const LOCAL_TEXT_WORKFLOW_MAX_STEPS = 8;
export const LOCAL_TEXT_WORKFLOW_EXAMPLE = 'Workflow: ["JSON: 1","Suche: ZERO"]';
export const LOCAL_RESEARCH_SET_EXAMPLE = 'Recherche: ["ZERO","Engine"]';
export const LOCAL_PACKAGE_EXAMPLE = 'Paket: ["Musik: 4 s Spannung","Audio: Ergebnis normalisieren mono 48000"]';

export function parseLocalStudioCommand(input: string): LocalStudioCommand {
  return parseCommand(input, true, true, false);
}

function parseCommand(input: string, allowWorkflow: boolean, allowPackage: boolean, allowMusicResult: boolean): LocalStudioCommand {
  const fail = () => new Error('Lokaler Befehl nicht unterstützt. Nutze eines der Beispiele. Es wird keine KI-Anfrage gestartet.');
  if (typeof input !== 'string' || input.length > LOCAL_COMMAND_LIMIT || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(input)) throw fail();
  const text = input.trim();
  const header = /^(suche|search|recherche|research|json|ersetzen|replace|musik|music|audio|bild|image|workflow|paket|package)\s*:[ \t]*/iu.exec(text);
  if (!header) throw fail();
  const args = text.slice(header[0].length);
  switch (header[1].toLowerCase()) {
    case 'suche': case 'search':
      if (!args || args.length > 512 || /[\r\n]/u.test(args)) throw fail();
      return { kind: 'research', query: args };
    case 'recherche': case 'research': {
      let value: unknown;
      try { value = JSON.parse(args); } catch { throw fail(); }
      if (!Array.isArray(value) || value.length < 2 || value.length > LOCAL_RESEARCH_MAX_QUERIES || value.some(query =>
        typeof query !== 'string' || !query.trim() || query.length > 512 || /[\u0000-\u001f\u007f]/u.test(query))) throw fail();
      const queries = (value as string[]).map(query => query.trim());
      if (new Set(queries.map(query => query.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' '))).size !== queries.length) throw fail();
      return { kind: 'research-set', queries: Object.freeze(queries) };
    }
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
    case 'workflow': {
      if (!allowWorkflow) throw fail();
      let value: unknown;
      try { value = JSON.parse(args); } catch { throw fail(); }
      if (!Array.isArray(value) || value.length < 2 || value.length > LOCAL_TEXT_WORKFLOW_MAX_STEPS ||
          value.some(step => typeof step !== 'string')) throw fail();
      const steps: LocalTextCommand[] = [];
      for (let i = 0; i < value.length; i++) {
        const step = parseCommand(value[i], false, false, false);
        if (step.kind === 'package' || (step.kind !== 'json' && step.kind !== 'replace' && !isLocalResearch(step))) throw fail();
        // A report always refers to the final working copies, never stale earlier line numbers.
        if (isLocalResearch(step) && i !== value.length - 1) throw fail();
        steps.push(Object.freeze(step));
      }
      return { kind: 'workflow', steps: Object.freeze(steps) };
    }
    case 'paket': case 'package': {
      if (!allowPackage) throw fail();
      let value: unknown;
      try { value = JSON.parse(args); } catch { throw fail(); }
      if (!Array.isArray(value) || value.length < 2 || value.length > LOCAL_PACKAGE_MAX_STEPS ||
          value.some(step => typeof step !== 'string')) throw fail();
      const steps: { input: string; command: LocalStudioOperation }[] = [];
      const seen = new Set<string>();
      for (const raw of value as string[]) {
        const command = parseCommand(raw, true, false, true);
        if (command.kind === 'package') throw fail();
        const category = command.kind === 'music' || command.kind === 'audio' || command.kind === 'image' ? command.kind : 'text';
        if (seen.has(category)) throw fail();
        // A generated soundtrack is never silently replaced by an imported WAV.
        if (command.kind === 'audio' && command.fromMusic && steps.at(-1)?.command.kind !== 'music') throw fail();
        seen.add(category);
        steps.push(Object.freeze({ input: raw, command: Object.freeze(command) }));
      }
      if (seen.has('music') && seen.has('audio') && !steps.some(step => step.command.kind === 'audio' && step.command.fromMusic)) throw fail();
      return { kind: 'package', steps: Object.freeze(steps) };
    }
    case 'musik': case 'music': {
      const match = /^(\d{1,2})\s*(?:sekunden|seconds|sek\.?|s)\s+([^\r\n]{1,1200})$/iu.exec(args);
      if (!match || Number(match[1]) < 4 || Number(match[1]) > 60 || !match[2].trim()) throw fail();
      return { kind: 'music', durationSec: Number(match[1]), description: match[2].trim() };
    }
    case 'audio': {
      const match = /^(?:(ergebnis|result)\s+)?(normalisieren|normalize|reparieren|repair)(?:\s+(mono))?(?:\s+(16000|24000|44100|48000))?$/iu.exec(args);
      if (!match || (match[1] && !allowMusicResult)) throw fail();
      return { kind: 'audio', mono: Boolean(match[3]), ...(match[4] ? { exportRate: Number(match[4]) as StudioAudioExportRate } : {}),
        ...(match[1] ? { fromMusic: true as const } : {}), ...(/^(reparieren|repair)$/iu.test(match[2]) ? { repair: true as const } : {}) };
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
