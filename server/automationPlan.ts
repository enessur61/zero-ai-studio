import type { AutomationRun, AutomationStep } from '../src/types/zero.ts';

export interface AutomationPlanStepInput {
  title: unknown;
  module: unknown;
  outputSummary: unknown;
}

export interface CreateAutomationRunInput {
  id: string;
  goal: string;
  steps: AutomationPlanStepInput[];
  includeExternalPublishGate: boolean;
  createdAt: string;
}

const LOCAL_AUTOMATION_MODULES = new Set([
  'project.create', 'memory.search', 'image.local', 'video.preview', 'model.status', 'workflow.plan',
]);

function safePlanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, maxLength) : '';
}

export function createAutomationRun(input: CreateAutomationRunInput): AutomationRun {
  const goal = safePlanText(input.goal, 1000);
  if (!goal || !input.id || !input.createdAt) throw new Error('Automatisierungsziel oder Laufkennung fehlt.');
  const steps: AutomationStep[] = (Array.isArray(input.steps) ? input.steps : [])
    .slice(0, 4)
    .map((step, index) => ({
      id: `step-${index + 1}`,
      title: safePlanText(step?.title, 160),
      module: safePlanText(step?.module, 64),
      modelId: 'gemini-3.8-flash',
      status: 'wartend' as const,
      requiresConfirmation: false,
      outputSummary: `Geplanter Arbeitsschritt – noch nicht ausgeführt. Vorschlag: ${safePlanText(step?.outputSummary, 400)}`,
    }))
    .filter((step) => step.title.length > 0 && step.module.length > 0);
  if (steps.length === 0) throw new Error('Der Automatisierungsplan enthält keine gültigen Arbeitsschritte.');
  const requiresGate = input.includeExternalPublishGate || steps.some((step) =>
    !LOCAL_AUTOMATION_MODULES.has(step.module.toLowerCase()),
  );
  if (requiresGate) {
    steps.push({
      id: 'step-gate',
      title: 'Externe Veröffentlichung / Export-Freigabe',
      module: 'ZERO SAFETY GATE',
      modelId: 'policy-guard',
      status: 'bestätigung_erforderlich',
      requiresConfirmation: true,
      outputSummary: 'Wartet auf ausdrückliche Benutzerbestätigung (Regel 15: keine unautorisierte externe Aktion).',
    });
  }
  return {
    id: input.id,
    goal,
    status: requiresGate ? 'pausiert_bestätigung' : 'geplant',
    createdAt: input.createdAt,
    steps,
  };
}

export function confirmAutomationRun(run: AutomationRun): AutomationRun {
  const hasPendingGate = run.steps.some((step) =>
    step.status === 'bestätigung_erforderlich' && step.requiresConfirmation,
  );
  if (!hasPendingGate) throw new Error('Für diesen Automatisierungslauf liegt keine ausstehende Freigabe vor.');
  return {
    ...run,
    steps: run.steps.map((step) =>
      step.status === 'bestätigung_erforderlich' && step.requiresConfirmation
        ? {
            ...step,
            status: 'freigegeben',
            requiresConfirmation: false,
            outputSummary: 'Durch Benutzer freigegeben. Die eigentliche Aktion wurde noch nicht ausgeführt.',
          }
        : step
    ),
    status: 'geplant',
    finishedAt: undefined,
  };
}
