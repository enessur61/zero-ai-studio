import { useEffect, useRef } from 'react';
export interface GoalHandoff {
  id: number;
  text: string;
  isCurrent: (id: number) => boolean;
  complete: (id: number, accepted: boolean) => void;
}
/** Only the addressed studio receives the request. Never submit to a provider. */
export function useGoalHandoff(goal: GoalHandoff | undefined, setDraft: (value: string) => void, available = true) {
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!goal || last.current === goal.id || !goal.isCurrent(goal.id)) return;
    last.current = goal.id;
    if (available) setDraft(goal.text);
    goal.complete(goal.id, available);
  }, [goal, setDraft, available]);
}
