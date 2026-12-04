export interface DirectorSavedInput {
  idea: string;
  characterId: string;
  offlineOnly: boolean;
  generateImages: boolean;
  roleDialogue: boolean;
  mixProjectMusic: boolean;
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
    roleDialogue: saved?.roleDialogue ?? project.scenes.some(scene => scene.speechTurns?.some(turn => turn.speakerId !== 'narrator')),
    mixProjectMusic: saved?.mixProjectMusic ?? false,
  };
}
export function findDirectorSeries(projectId: string, series: readonly { id: string; projectIds: readonly string[]; archivedAt?: string | null }[]): string {
  return series.find(item => !item.archivedAt && item.projectIds.includes(projectId))?.id ?? '';
}
