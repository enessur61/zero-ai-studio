export interface DirectorSavedInput {
  idea: string;
  characterId: string;
  offlineOnly: boolean;
  generateImages: boolean;
  /** New strict productions save their draft before requesting scene images. */
  deferredSceneImages?: true;
  /** Stable role-scoped admission keys for new projects only. */
  mediaAdmissionVersion?: 1;
  /** New strict drafts may scope explicit numbered scene animation controls. */
  lipSyncScopeVersion?: 1;
  /** Opt-in on new drafts only: authored role performance is part of the synthesis identity. */
  rolePerformanceVersion?: 1;
  qwenRoleVoices?: import('../src/zero/memory/directorCastVoices.ts').QwenRoleVoiceAssignment[];
  roleDialogue: boolean;
  /** Explicit local synthesis contract. Its presence never authorizes Qwen. */
  localCast?: import('../src/zero/memory/localCast.ts').LocalCast;
  mixProjectMusic: boolean;
  localScore?: 1;
  sendClipReferences?: boolean;
  sendAudioReferences?: boolean;
  allowOwnServerCpuMp4?: boolean;
}
type Voice = 'device' | 'local' | 'piper' | 'gemini' | 'qwen' | 'none';
interface DirectorProjectFormSource {
  id: string;
  title: string;
  logline: string;
  genre: string;
  targetDurationSec: number;
  characterIds: string[];
  directorMode?: 'storyboard' | 'ltx-full';
  directorVoice?: Voice;
  directorInput?: DirectorSavedInput;
  scenes: readonly { speechTurns?: readonly { speakerId: string }[] }[];
}
export function restoreDirectorProjectForm(project: DirectorProjectFormSource) {
  const saved = project.directorInput;
  const exact = Boolean(saved && typeof saved.idea === 'string' && saved.idea.trim());
  const voice = project.directorVoice;
  return {
    idea: exact ? saved!.idea : project.logline.trim() || project.title,
    exactPrompt: exact,
    genre: project.genre,
    targetDurationSec: Math.min(1200, Math.max(20, Number.isFinite(project.targetDurationSec) ? Math.round(project.targetDurationSec) : 80)),
    characterId: typeof saved?.characterId === 'string' ? saved.characterId : project.characterIds[0] ?? '',
    offlineOnly: saved?.offlineOnly ?? true,
    generateImages: saved?.generateImages ?? false,
    fullClipMode: project.directorMode === 'ltx-full',
    voiceMode: voice ?? 'device',
    autoVoice: !voice,
    // Legacy speech turns alone are not authorization for a new public Qwen call.
    roleDialogue: saved?.roleDialogue ?? (voice === 'gemini' || voice === 'qwen'),
    mixProjectMusic: saved?.mixProjectMusic ?? false,
    previousClipReferences: saved?.sendClipReferences === true,
    previousAudioReferences: saved?.sendClipReferences === true && saved?.sendAudioReferences === true,
    previousCpuMp4: saved?.allowOwnServerCpuMp4 === true,
  };
}
export function findDirectorSeries(projectId: string, series: readonly { id: string; projectIds: readonly string[]; archivedAt?: string | null }[]): string {
  return series.find(item => !item.archivedAt && item.projectIds.includes(projectId))?.id ?? '';
}

export type PilotReference = { id: string; version: number; updatedAt: string };
/** The selection is pinned to the edition the person saw. The server
 * independently checks ownership, active links and the current edition. */
export function directorPilotReference(project: PilotReference & {status: string; scenes: readonly unknown[]}): PilotReference | undefined {
  const { id, version, updatedAt, status, scenes } = project;
  if ((status !== 'Schnittbereit' && status !== 'Exportiert') || !Array.isArray(scenes) || !scenes.length ||
    typeof id !== 'string' || !id.trim() || !Number.isSafeInteger(version) || version < 1 ||
    typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) return;
  return {id,version,updatedAt};
}
