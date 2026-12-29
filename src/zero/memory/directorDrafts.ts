// Only authoring fields. A draft can never be executed or restore consent, jobs or assets.
export const MAX_DIRECTOR_DRAFTS = 12;
export type DirectorDraftInput = {
  idea: string;
  genre: string;
  durationSec: number;
  characterId: string;
  seriesId: string;
  narration: 'local-cast' | 'local' | 'none' | 'choose';
};
export type DirectorDraft = { id: number; savedAt: string; draft: DirectorDraftInput };
export type DirectorDraftBook = { revision: number; entries: DirectorDraft[] };
export type DraftOperation =
  | { action:'save'; revision:number; draft:DirectorDraftInput }
  | { action:'remove'; revision:number; id:number };
export type DraftLocation = 'neon' | 'studio' | 'test';
export type ExampleContinuation = {draft:DirectorDraftInput; videoBytes:number};
export type DraftReply = {
  location: DraftLocation;
  book: DirectorDraftBook;
  neonExample?: DirectorDraftInput;
  exampleVideoBytes?: number;
  continuation?: ExampleContinuation;
};

export function emptyDirectorDrafts(): DirectorDraftBook { return {revision:0, entries:[]}; }

function record(value: unknown): value is Record<string,unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function exact(v: Record<string,unknown>, fields: readonly string[]) {
  return Object.keys(v).length === fields.length && fields.every(key => Object.hasOwn(v,key));
}
function text(value: unknown, length: number): value is string {
  // PostgreSQL JSONB rejects NUL and unpaired surrogates. Preserving Unicode pairs is essential.
  return typeof value === 'string' && value.length <= length && !/[\u0000\uD800-\uDFFF]/u.test(value);
}
const inputKeys = ['idea','genre','durationSec','characterId','seriesId','narration'] as const;
export function isDirectorDraftInput(value: unknown): value is DirectorDraftInput {
  return record(value) && exact(value,inputKeys) &&
    text(value.idea,30000) && value.idea.trim().length > 0 && text(value.genre,240) &&
    typeof value.durationSec === 'number' && Number.isInteger(value.durationSec) &&
    value.durationSec >= 20 && value.durationSec <= 1200 &&
    text(value.characterId,128) && text(value.seriesId,128) &&
    (value.narration === 'none' || value.narration === 'local' ||
      value.narration === 'local-cast' || value.narration === 'choose');
}

// Only the two fixed preview routes serve media. A template cannot supply
// a URL, a saved episode link, an asset reference or a provider selection.
export function isExampleContinuation(value:unknown):value is ExampleContinuation {
  return record(value) && exact(value,['draft','videoBytes']) &&
    isDirectorDraftInput(value.draft) && value.draft.narration==='local-cast' &&
    !value.draft.seriesId && !value.draft.characterId &&
    typeof value.videoBytes==='number' && Number.isSafeInteger(value.videoBytes) &&
    value.videoBytes>0 && value.videoBytes<20_000_000;
}

// A portable brief is not a storage operation. Never carry the owner, a
// revision, archive media, provider consent or any job into another studio.
const fileFormat = 'zero-director-draft-v1';
export const MAX_DIRECTOR_FILE_BYTES = 192 * 1024;
export function directorDraftFile(draft: DirectorDraftInput): Blob {
  if (!isDirectorDraftInput(draft)) throw Error('Ungültiger Filmentwurf.');
  const file = new Blob([JSON.stringify({format:fileFormat, draft}, null, 2)], {type:'application/json'});
  if (file.size > MAX_DIRECTOR_FILE_BYTES) throw Error('Der Filmentwurf ist zu groß.');
  return file;
}

export async function readDirectorDraftFile(file: Blob): Promise<DirectorDraftInput> {
  if (!file.size || file.size > MAX_DIRECTOR_FILE_BYTES) throw Error('Ungültige Dateigröße.');
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== file.size) throw Error('Unvollständige Datei.');
  const value:unknown = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
  if (!record(value) || !exact(value,['format','draft']) || value.format !== fileFormat ||
      !isDirectorDraftInput(value.draft)) throw Error('Kein gültiger ZERO-Filmentwurf.');
  return value.draft;
}

function version(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
}

export function parseDraftOperation(value: unknown): DraftOperation | null {
  if (!record(value) || !version(value.revision)) return null;
  if (value.action === 'save' && exact(value,['action','revision','draft']) && isDirectorDraftInput(value.draft)) {
    return {action:'save',revision:value.revision,draft:value.draft};
  }
  if (value.action === 'remove' && exact(value,['action','revision','id']) && version(value.id) && value.id > 0) {
    return {action:'remove',revision:value.revision,id:value.id};
  }
  return null;
}

export function isDirectorDraftBook(value: unknown): value is DirectorDraftBook {
  if (!record(value) || !exact(value,['revision','entries']) || !version(value.revision) ||
      !Array.isArray(value.entries) || value.entries.length > MAX_DIRECTOR_DRAFTS) return false;
  let previous = value.revision + 1;
  for (const entry of value.entries) {
    if (!record(entry) || !exact(entry,['id','savedAt','draft']) || !version(entry.id) ||
        entry.id < 1 || entry.id >= previous || !isDirectorDraftInput(entry.draft) ||
        !text(entry.savedAt,24) || !Number.isFinite(Date.parse(entry.savedAt)) ||
        new Date(entry.savedAt).toISOString() !== entry.savedAt) return false;
    previous = entry.id;
  }
  return true;
}

export function sameDirectorDraft(a:DirectorDraftInput,b:DirectorDraftInput) {
  return inputKeys.every(key => a[key] === b[key]);
}

export function changeDirectorDrafts(book:DirectorDraftBook, operation:DraftOperation, savedAt:string):
  { status:'changed'|'same'|'full'|'conflict'; book:DirectorDraftBook } {
  if (operation.action === 'save' && book.entries.some(item => sameDirectorDraft(item.draft, operation.draft))) {
    return {status:'same',book};
  }
  if (book.revision !== operation.revision || !version(book.revision + 1)) return {status:'conflict',book};
  const revision = book.revision + 1;
  if (operation.action === 'remove') {
    const entries = book.entries.filter(entry => entry.id !== operation.id);
    return entries.length === book.entries.length ? {status:'conflict',book} : {status:'changed',book:{revision,entries}};
  }
  if (book.entries.length >= MAX_DIRECTOR_DRAFTS) return {status:'full',book};
  const entry = {id:revision,savedAt,draft:operation.draft};
  return {status:'changed',book:{revision,entries:[entry,...book.entries]}};
}

export function safeDraftForm(draft: DirectorDraftInput, characters: string[], series: string[]) {
  const characterId = characters.includes(draft.characterId) ? draft.characterId : '';
  const seriesId = series.includes(draft.seriesId) ? draft.seriesId : '';
  return {
    idea:draft.idea, genre:draft.genre, durationSec:draft.durationSec, characterId, seriesId,
    missingReference: draft.characterId !== characterId || draft.seriesId !== seriesId,
    voiceMode: draft.narration === 'local' || draft.narration === 'local-cast' ? 'local' as const : 'none' as const,
    localCast: draft.narration === 'local-cast',
    reselectVoice: draft.narration === 'choose',
  };
}
