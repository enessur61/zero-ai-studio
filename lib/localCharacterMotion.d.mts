interface MotionScene { id: string; characterIds?: readonly string[]; videoPrompt: string; durationSec: number; imageUrl?: string; videoUrl?: string }
export type LocalCharacterMotionPlan = { tool: 'reuse'; sourceSceneId: string; videoPrompt: string } | { tool: 'procedural'; videoPrompt: string };
export function selectLocalCharacterMotion(scenes: readonly MotionScene[], targetId: string, resolveAction: (prompt: string) => string | null): LocalCharacterMotionPlan | undefined;
export function applyLocalCharacterMotion<T extends MotionScene>(current: T[], snapshot: readonly T[], targetId: string, plan: LocalCharacterMotionPlan | undefined): T[];
export function assertMotionArchiveClear(projectId: string, sceneId: string, signal: AbortSignal | undefined, fetcher: typeof fetch, hasLocal: (projectId: string, sceneId: string) => Promise<boolean>): Promise<void>;
export function canSelectLocalCharacterMotion(scene: MotionScene, resolveAction: (prompt: string) => string | null): boolean;
