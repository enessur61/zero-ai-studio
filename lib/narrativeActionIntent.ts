/** Offline stylized actor animation. No model or external media required. */
export type NarrativeAction = 'phone' | 'door' | 'walk' | 'reaction' | 'speak';

export function resolveNarrativeAction(text: string): NarrativeAction | null {
  const value = text.toLocaleLowerCase('de-DE');
  // Explicit actions take priority over background props and room names.
  if (/(klinke|opens? (?:the |a )?door)/.test(value) || (/(tür|tuer|door)/.test(value) && /(öffnet|oeffnet)/.test(value))) return 'door';
  if (/(läuft|laeuft|\bgeht\b|rennt|schleicht|\bwalk\b|walking)/.test(value)) return 'walk';
  if (/(handy|smartphone|nachricht|display|telefon|anruf|phone)/.test(value)) return 'phone';
  if (/(blickt|schaut|starrt|erschrickt|reagiert|atmet|react|looking)/.test(value)) return 'reaction';
  if (/(spricht|flüstert|fluestert|sagt|antwortet|speaks|whispers|talking)/.test(value)) return 'speak';
  if (/(tür|tuer|door)/.test(value)) return 'door';
  if (/(flur|corridor)/.test(value)) return 'walk';
  return null;
}
