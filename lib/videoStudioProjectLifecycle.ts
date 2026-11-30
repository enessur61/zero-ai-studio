export function isCurrentVideoStudioProjectOperation(operationProjectId: string, currentProjectId: string, operationGeneration: number, currentGeneration: number, active = true): boolean {
  return active && operationProjectId === currentProjectId && operationGeneration === currentGeneration;
}

/** A Video Studio render may publish only while its exact controller and project generation remain current. */
export function isCurrentVideoStudioExportOperation(
  operationProjectId: string,
  currentProjectId: string,
  operationGeneration: number,
  currentGeneration: number,
  controller: AbortController,
  activeController: AbortController | null,
  mounted: boolean,
): boolean {
  return mounted &&
    !controller.signal.aborted &&
    activeController === controller &&
    operationProjectId === currentProjectId &&
    operationGeneration === currentGeneration;
}
