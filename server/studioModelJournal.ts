import { GEMINI_CAST_TTS_MODEL, isGeminiCastVoice } from '../lib/sceneSpeech.ts';
import { isNarratorDirection, NARRATOR_DIRECTIONS } from '../lib/narratorDirection.ts';
import { geminiSpeechRequest, geminiSpeechOperationScope } from './geminiSpeechRequest.ts';
import { createHash } from 'node:crypto';
import type { ModelJobInput, StudioJournalStatus } from '../src/zero/kernel/projectModelJob.ts';
import { STUDIO_MODEL_SYSTEM_PROMPT } from './studioModelAdapters.ts';
import { cloudflareTextBody, cloudflareImageBody, cloudflareVisionBody } from './cloudflareRequestBodies.ts';
import { cloudflareOperationKeys, createZeroIdempotencyKey, runWithZeroPrincipal } from './zeroPrincipalContext.ts';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
/** Only scoped, exact wire keys are eligible. Never use legacy unscoped keys,
 * arbitrary operation IDs, or provider lookup by prompt alone. */
export function studioCloudflareJournalIdentity(input: ModelJobInput, modelId: string, ownerId: string, runId: string, accountId: string | undefined) {
  const account = accountId?.trim();
  if (!account || !ownerId || runId !== `model-${input.planDigest}`) return;
  const { command } = input;
  let providerModel: string, action: string, body: string, resource: 'text' | 'image';
  if (modelId === 'flux-1-schnell-free' && command.mode === 'image') {
    providerModel = '@cf/black-forest-labs/flux-1-schnell'; action = 'CLOUDFLARE_IMAGE'; resource = 'image';
    body = cloudflareImageBody(command.prompt, 4);
  } else if (modelId === 'cloudflare-moondream-3.1-9b-a2b' && command.mode === 'vision' && input.imageDataUrl) {
    providerModel = '@cf/moondream/moondream3.1-9B-A2B'; action = 'CLOUDFLARE_VISION'; resource = 'image';
    body = cloudflareVisionBody(input.imageDataUrl, command.prompt);
  } else if (modelId === 'cloudflare-glm-4.7-flash' && (command.mode === 'chat' || command.mode === 'coding')) {
    providerModel = '@cf/zai-org/glm-4.7-flash'; action = 'CLOUDFLARE_TEXT'; resource = 'text';
    body = cloudflareTextBody({ systemPrompt: STUDIO_MODEL_SYSTEM_PROMPT, prompt: command.prompt, maxTokens: 1600, enableThinking: false });
  } else return;
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${providerModel}`;
  const key = runWithZeroPrincipal(ownerId, runId, () => cloudflareOperationKeys(providerModel, action, url, body).idempotencyKey);
  return { ownerHash: digest(ownerId.trim()), keyHash: digest(key), providerModel, resource };
}

/** Existing journal contains HTTP outcome, not response bytes. No reservation,
 * provider call, lease change, or schema mutation is permitted here. */
export async function readStudioCloudflareJournal(input: ModelJobInput, modelId: string, ownerId: string, runId: string,
  accountId: string | undefined, query: (sql: string, values: string[]) => Promise<{ rows: { status: unknown }[] }>): Promise<StudioJournalStatus> {
  const identity = studioCloudflareJournalIdentity(input, modelId, ownerId, runId, accountId);
  if (!identity) return 'NOT_FOUND';
  const result = await query(`SELECT status FROM zero_cost_operations
    WHERE principal_hash = $1 AND idempotency_hash = $2 AND provider = 'cloudflare-workers-ai'
      AND model_id = $3 AND resource_type = $4`, [identity.ownerHash, identity.keyHash, identity.providerModel, identity.resource]);
  if (result.rows.length !== 1) return 'NOT_FOUND';
  const status = result.rows[0].status;
  return status === 'FAILED' || status === 'SUCCEEDED' || status === 'UNKNOWN' || status === 'RESERVED' ? status : 'NOT_FOUND';
}

/** The Gemini adapter uses the same durable zero-cost operation journal.
 * Lookup is scoped to the exact consented text, voice and performance. */
export function studioGeminiSpeechJournalIdentity(input: ModelJobInput, modelId: string, ownerId: string, runId: string) {
  const command = input.command;
  if (!ownerId.trim() || runId !== `model-${input.planDigest}` || modelId !== GEMINI_CAST_TTS_MODEL || command.mode !== 'speech' ||
      !isGeminiCastVoice(command.voice) || !isNarratorDirection(command.direction)) return;
  const request = geminiSpeechRequest(modelId, command.prompt, command.voice, NARRATOR_DIRECTIONS[command.direction].style);
  const key = runWithZeroPrincipal(ownerId, runId, () => createZeroIdempotencyKey(geminiSpeechOperationScope(request)));
  return { ownerHash: digest(ownerId.trim()), keyHash: digest(key), providerModel: modelId, resource: 'audio' as const };
}
export async function readStudioGeminiSpeechJournal(input: ModelJobInput, modelId: string, ownerId: string, runId: string,
  query: (sql: string, values: string[]) => Promise<{ rows: { status: unknown }[] }>): Promise<StudioJournalStatus> {
  const identity = studioGeminiSpeechJournalIdentity(input, modelId, ownerId, runId);
  if (!identity) return 'NOT_FOUND';
  const result = await query(`SELECT status FROM zero_cost_operations
    WHERE principal_hash = $1 AND idempotency_hash = $2 AND provider = 'google-gemini-free'
      AND model_id = $3 AND resource_type = $4`, [identity.ownerHash, identity.keyHash, identity.providerModel, identity.resource]);
  if (result.rows.length !== 1) return 'NOT_FOUND';
  const status = result.rows[0].status;
  return status === 'FAILED' || status === 'SUCCEEDED' || status === 'UNKNOWN' || status === 'RESERVED' ? status : 'NOT_FOUND';
}
