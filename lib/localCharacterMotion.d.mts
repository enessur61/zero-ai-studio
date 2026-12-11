interface MotionScene { id: string; characterIds?: readonly string[]; videoPrompt: string; durationSec: number; imageUrl?: string; videoUrl?: string }
export type LocalCharacterMotionPlan = { tool: 'reuse'; sourceSceneId: string; videoPrompt: string } | { tool: 'procedural'; videoPrompt: string };
export function selectLocalCharacterMotion(scenes: readonly MotionScene[], targetId: string, resolveAction: (prompt: string) => string | null): LocalCharacterMotionPlan | undefined;
export function applyLocalCharacterMotion<T extends MotionScene>(current: T[], snapshot: readonly T[], targetId: string, plan: LocalCharacterMotionPlan | undefined): T[];
export function assertMotionArchiveClear(projectId: string, sceneId: string, signal: AbortSignal | undefined, fetcher: typeof fetch, hasLocal: (projectId: string, sceneId: string) => Promise<boolean>): Promise<void>;
export function canSelectLocalCharacterMotion(scene: MotionScene, resolveAction: (prompt: string) => string | null): boolean;
export interface LocalMotionBatch<T extends MotionScene> {
  readonly snapshot: readonly T[];
  readonly edits: ReadonlyMap<string, string>;
  readonly skipped: number;
  readonly reused: number;
  readonly procedural: number;
}
export function prepareLocalMotionBatch<T extends MotionScene>(scenes: readonly T[], options: {
  projectId: string;
  resolveAction: (prompt: string) => string | null;
  eligible: (scene: T) => boolean;
  signal?: AbortSignal;
  fetcher: typeof fetch;
  hasLocal: (projectId: string, sceneId: string) => Promise<boolean>;
  isCurrent: () => boolean;
}): Promise<LocalMotionBatch<T>>;
export function applyLocalMotionBatch<T extends MotionScene>(current: T[], batch: LocalMotionBatch<T>): T[];
