import { randomUUID } from 'node:crypto';
import type { ContinuityEvent, ContinuityState, SceneVersion } from '../src/types/continuity.ts';
export function validateContinuityState(value: unknown): ContinuityState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Continuity-Daten sind ungültig.');
  const v=value as Partial<ContinuityState>;
  for (const key of ['series','knowledge','relationships','locations','events','sceneVersions','dramaturgyAnalyses','dramaturgyDecisions','dramaturgyApplications'] as const) {
    if (v[key] !== undefined && !Array.isArray(v[key])) throw new Error(`Continuity-Feld ${key} muss eine Liste sein.`);
  }
  return { series:v.series??[], knowledge:v.knowledge??[], relationships:v.relationships??[], locations:v.locations??[], events:v.events??[], sceneVersions:v.sceneVersions??[], dramaturgyAnalyses:v.dramaturgyAnalyses??[], dramaturgyDecisions:v.dramaturgyDecisions??[], dramaturgyApplications:v.dramaturgyApplications??[] };
}
/** References are scoped to a series; duplicate sources must not be resolved by list order. */
export function findSeriesSourceEvent(events: readonly ContinuityEvent[], seriesId: string, eventId: string): ContinuityEvent | undefined {
  const matches = events.filter(event => event.seriesId === seriesId && event.id === eventId);
  return matches.length === 1 ? matches[0] : undefined;
}
export function eventKnowledgeConflicts(events: ContinuityEvent[], knowledge: ContinuityState['knowledge']): Array<{knowledgeId:string; eventId:string; message:string}> {
  const bySeries = new Map<string, Map<string, ContinuityEvent | null>>();
  for (const event of events) {
    let index = bySeries.get(event.seriesId);
    if (!index) { index = new Map(); bySeries.set(event.seriesId, index); }
    index.set(event.id, index.has(event.id) ? null : event);
  }
  return knowledge.flatMap(k => {
    if (!k.sourceEventId) return [];
    const source = bySeries.get(k.seriesId)?.get(k.sourceEventId);
    const conflict = (message: string) => [{knowledgeId:k.id,eventId:k.sourceEventId!,message}];
    if (source === null) return conflict('Wissenseintrag verweist auf ein mehrdeutiges Quellereignis.');
    if (!source) return conflict('Wissenseintrag verweist auf ein nicht vorhandenes Ereignis dieser Serie.');
    const learnedAt = Date.parse(k.learnedAt), occurredAt = Date.parse(source.occurredAt);
    if (!Number.isFinite(learnedAt) || !Number.isFinite(occurredAt)) return conflict('Zeitstempel des Wissenseintrags oder Quellereignisses ist ungültig.');
    if (learnedAt < occurredAt) return conflict('Figur erfährt die Information vor dem zugehörigen Ereignis.');
    return [];
  });
}
export function createSceneVersion(input: Omit<SceneVersion,'id'|'version'|'createdAt'>, versions: SceneVersion[]): SceneVersion {
  const prior=versions.filter(v=>v.seriesId===input.seriesId&&v.projectId===input.projectId&&v.sceneId===input.sceneId);
  return { ...input, id: randomUUID(), version: prior.reduce((m,v)=>Math.max(m,v.version),0)+1, createdAt:new Date().toISOString() };
}
export function assertNoFutureKnowledge(event: {occurredAt:string}, learnedAt:string): void {
  const eventTime=Date.parse(event.occurredAt), knowledgeTime=Date.parse(learnedAt);
  if(!Number.isFinite(eventTime)||!Number.isFinite(knowledgeTime)) throw new Error('Zeitstempel müssen gültige ISO-Daten sein.');
  if(knowledgeTime<eventTime) throw new Error('Figurenwissen darf nicht vor dem auslösenden Ereignis beginnen.');
}
