export function isCurrentVideoStudioProjectOperation(operationProjectId: string, currentProjectId: string, operationGeneration: number, currentGeneration: number, active = true): boolean {
  return active && operationProjectId === currentProjectId && operationGeneration === currentGeneration;
}
