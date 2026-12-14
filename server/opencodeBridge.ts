export const OPENCODE_PROVIDER_ID = 'opencode';
export const OPENCODE_FREE_MODEL_ID = 'mimo-v2.6-flash-free';
/** Explicit ZERO allowlist; every candidate must also pass live strict zero-price metadata. */
export const OPENCODE_FREE_MODEL_IDS = [
  'mimo-v2.6-flash-free',
  'deepseek-v4.1-flash-free',
  'nemotron-3.5-lightning-free',
  'nemotron-3.5-super-vl-free',
  'big-pickle',
  'tidepool-alpha-free',
  'seaglass-alpha-free',
  'iceman-free',
  'beam-free',
  'flint-40b-free',
  'hy4-flash-free',
] as const;
const APPROVED_FREE_MODEL_ID_SET: ReadonlySet<string> = new Set(OPENCODE_FREE_MODEL_IDS);
export const OPENCODE_BRAIN_MODEL_ID = 'opencode-mimo-v2.6-flash-free';

export interface OpenCodeBridgeEnvironment {
  ZERO_OPENCODE_ENABLED?: string;
  ZERO_OPENCODE_SERVER_URL?: string;
  ZERO_OPENCODE_SERVER_PASSWORD?: string;
}

export interface OpenCodeStatus {
  configured: boolean;
  reachable: boolean;
  modelReady: boolean;
  modelId: string;
  availableModels: string[];
  message: string;
}

export class OpenCodeBridgeError extends Error {
  constructor(message: string, readonly statusCode = 503) {
    super(message);
    this.name = 'OpenCodeBridgeError';
  }
}

interface OpenCodeConfig {
  baseUrl: URL;
  password: string;
}

interface OpenCodeModelInfo {
  id?: string;
  modelID?: string;
  providerID?: string;
  enabled?: boolean;
  status?: string;
  cost?: Array<{
    input?: number;
    output?: number;
    cache?: { read?: number; write?: number };
  }>;
}

function resolveConfig(env: OpenCodeBridgeEnvironment): OpenCodeConfig | null {
  if (env.ZERO_OPENCODE_ENABLED !== 'true') return null;
  const rawUrl = env.ZERO_OPENCODE_SERVER_URL?.trim();
  const password = env.ZERO_OPENCODE_SERVER_PASSWORD?.trim();
  if (!rawUrl || !password || password.length < 16) return null;
  try {
    const baseUrl = new URL(rawUrl);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(baseUrl.hostname);
    if (
      !['https:', 'http:'].includes(baseUrl.protocol) ||
      (baseUrl.protocol !== 'https:' && !loopback) ||
      baseUrl.username ||
      baseUrl.password ||
      baseUrl.search ||
      baseUrl.hash ||
      baseUrl.pathname !== '/'
    ) return null;
    return { baseUrl, password };
  } catch {
    return null;
  }
}

async function requestOpenCode<T>(
  path: string,
  init: RequestInit = {},
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const config = resolveConfig(env);
  if (!config) {
    throw new OpenCodeBridgeError('OpenCode ist nicht aktiviert oder Server-URL/Passwort fehlen. ZERO startet deshalb keinen Modellaufruf.');
  }
  if (!path.startsWith('/api/') || path.includes('..')) {
    throw new OpenCodeBridgeError('Ungültiger OpenCode-API-Pfad.', 400);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  const authorization = 'Basic ' + Buffer.from('opencode:' + config.password).toString('base64');
  try {
    const response = await fetchImpl(new URL(path, config.baseUrl), {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new OpenCodeBridgeError('OpenCode-Anmeldung fehlgeschlagen. Bitte die Serververbindung und OpenCode-Anmeldung prüfen.', 503);
      }
      throw new OpenCodeBridgeError(`OpenCode hat den Auftrag abgelehnt (HTTP ${response.status}). Es wird kein anderes oder kostenpflichtiges Modell gestartet.`, 502);
    }
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  } catch (error) {
    if (error instanceof OpenCodeBridgeError) throw error;
    throw new OpenCodeBridgeError('OpenCode Server ist nicht erreichbar. Es wird kein kostenpflichtiger Fallback gestartet.', 503);
  } finally {
    clearTimeout(timeout);
  }
}

function isSafeOpenCodeModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._:-]{0,159}$/i.test(value);
}

function isStrictlyFreeModel(model: OpenCodeModelInfo | undefined): boolean {
  if (!model || model.providerID !== OPENCODE_PROVIDER_ID || !isSafeOpenCodeModelId(model.modelID) || !APPROVED_FREE_MODEL_ID_SET.has(model.modelID)) return false;
  if (model.enabled !== true || model.status !== 'active' || !Array.isArray(model.cost) || model.cost.length === 0) return false;
  return model.cost.every((tier) =>
    tier.input === 0 &&
    tier.output === 0 &&
    // Missing cache rates mean that cache billing is not offered for this model.
    (tier.cache?.read === undefined || tier.cache.read === 0) &&
    (tier.cache?.write === undefined || tier.cache.write === 0)
  );
}

export async function getOpenCodeStatus(
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenCodeStatus> {
  if (!resolveConfig(env)) {
    return {
      configured: false,
      reachable: false,
      modelReady: false,
      modelId: OPENCODE_FREE_MODEL_ID,
      availableModels: [],
      message: 'OpenCode ist noch nicht mit ZERO verbunden. Server-URL und Serverpasswort fehlen oder die Verbindung ist deaktiviert.',
    };
  }
  try {
    await requestOpenCode<{ version?: string }>('/api/info', {}, env, fetchImpl);
    const response = await requestOpenCode<{ data?: OpenCodeModelInfo[] }>('/api/model?types=chat', {}, env, fetchImpl);
    // Discover the complete live OpenCode chat catalog instead of freezing ZERO
    // to the model IDs known at release time. Every candidate must still pass
    // the provider, enabled/active, and exact-zero input/output/cache price gate.
    const catalog = response.data ?? [];
    const counts = new Map<string, number>();
    // Resolve the exact provider/model identity before dropping paid or disabled
    // rows. A contradictory second price record cannot be hidden by filtering.
    for (const model of catalog) {
      if (model?.providerID === OPENCODE_PROVIDER_ID && typeof model.modelID === 'string') {
        counts.set(model.modelID, (counts.get(model.modelID) ?? 0) + 1);
      }
    }
    const freeCatalog = catalog.filter(model => model?.providerID === OPENCODE_PROVIDER_ID &&
      typeof model.modelID === 'string' && counts.get(model.modelID) === 1 && isStrictlyFreeModel(model));
    const preferredOrder = new Map<string, number>(OPENCODE_FREE_MODEL_IDS.map((id, index) => [id, index]));
    const availableModels = [...new Set(freeCatalog.map((model) => model.modelID!))]
      .sort((a, b) => (preferredOrder.get(a) ?? Number.MAX_SAFE_INTEGER) - (preferredOrder.get(b) ?? Number.MAX_SAFE_INTEGER) || a.localeCompare(b))
      .slice(0, 100);
    const modelReady = availableModels.length > 0;
    const selectedModelId = availableModels.includes(OPENCODE_FREE_MODEL_ID)
      ? OPENCODE_FREE_MODEL_ID
      : (availableModels[0] ?? OPENCODE_FREE_MODEL_ID);
    return {
      configured: true,
      reachable: true,
      modelReady,
      modelId: selectedModelId,
      availableModels,
      message: modelReady
        ? `OpenCode verbunden · ${availableModels.length} verifizierte Free-Modelle verfügbar · alle verfügbaren Preisstufen 0 USD.`
        : 'OpenCode ist erreichbar, aber keines der freigegebenen Free-Modelle ist aktiviert oder hat vollständig kostenlose Preis-Metadaten. ZERO blockiert den Aufruf.',
    };
  } catch (error) {
    return {
      configured: true,
      reachable: false,
      modelReady: false,
      modelId: OPENCODE_FREE_MODEL_ID,
      availableModels: [],
      message: error instanceof Error ? error.message : 'OpenCode-Verbindung fehlgeschlagen.',
    };
  }
}

export function parseOpenCodeModelId(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : OPENCODE_BRAIN_MODEL_ID;
  const modelId = raw.startsWith('opencode-') ? raw.slice('opencode-'.length) : raw;
  if (!isSafeOpenCodeModelId(modelId)) {
    throw new OpenCodeBridgeError('Die OpenCode-Modell-ID enthält ungültige Zeichen.', 400);
  }
  return modelId;
}

export async function generateOpenCodeText(
  prompt: string,
  requestedModelId?: string,
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ text: string; modelId: string; costUsd: number }> {
  if (!prompt.trim() || prompt.length > 32_000) {
    throw new OpenCodeBridgeError('OpenCode-Prompt ist leer oder überschreitet 32.000 Zeichen.', 400);
  }
  const status = await getOpenCodeStatus(env, fetchImpl);
  if (!status.modelReady) throw new OpenCodeBridgeError(status.message);
  const modelId = requestedModelId ? parseOpenCodeModelId(requestedModelId) : status.modelId;
  if (!status.availableModels.includes(modelId)) {
    throw new OpenCodeBridgeError(`Das ausgewählte OpenCode-Free-Modell ${modelId} ist aktuell nicht verfügbar oder nicht mit 0 USD verifiziert.`);
  }
  const response = await requestOpenCode<{
    data?: { text?: string };
  }>('/api/experimental/generate/text', {
    method: 'POST',
    body: JSON.stringify({
      prompt,
      model: { providerID: OPENCODE_PROVIDER_ID, id: modelId },
    }),
  }, env, fetchImpl);
  // OpenCode v2's stateless GenerateTextResponse exposes text only, not a
  // per-request cost field. The model metadata was preflighted at exact zero
  // input/output/cache price before this request.
  const text = response.data?.text?.trim();
  if (!text) throw new OpenCodeBridgeError('OpenCode hat keine Textantwort geliefert.', 502);
  return { text, modelId, costUsd: 0 };
}

export interface OpenCodeAuthOption {
  id: string;
  name: string;
  methods: Array<{ id: string; label: string; type: string }>;
  connected: boolean;
}

export interface OpenCodeOAuthAttempt {
  attemptID: string;
  url: string;
  instructions: string;
  mode: 'auto' | 'code';
  paste?: true;
}

function safeIntegrationId(value: string): boolean {
  return /^[A-Za-z0-9._:-]{1,160}$/.test(value);
}

export async function listOpenCodeAuthOptions(
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenCodeAuthOption[]> {
  const response = await requestOpenCode<{
    data?: Array<{
      id: string;
      name: string;
      methods: Array<{ id: string; type: string; label?: string }>;
      connections: unknown[];
    }>;
  }>('/api/integration', {}, env, fetchImpl);
  return (response.data ?? [])
    .filter((item) => /opencode/i.test(item.id + ' ' + item.name))
    .map((item) => ({
      id: item.id,
      name: item.name,
      methods: item.methods
        .filter((method) => method.type === 'oauth')
        .map((method) => ({ id: method.id, label: method.label || 'OAuth', type: method.type })),
      connected: item.connections.length > 0,
    }));
}

export async function startOpenCodeOAuth(
  integrationId: string,
  methodId: string,
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenCodeOAuthAttempt> {
  if (!safeIntegrationId(integrationId) || !safeIntegrationId(methodId)) {
    throw new OpenCodeBridgeError('Ungültige OpenCode-Integrationsauswahl.', 400);
  }
  const options = await listOpenCodeAuthOptions(env, fetchImpl);
  const integration = options.find((item) => item.id === integrationId);
  if (!integration || !integration.methods.some((method) => method.id === methodId)) {
    throw new OpenCodeBridgeError('Diese OpenCode-OAuth-Methode ist nicht verfügbar.', 400);
  }
  const response = await requestOpenCode<{ data?: OpenCodeOAuthAttempt }>(
    `/api/integration/${encodeURIComponent(integrationId)}/connect/oauth`,
    { method: 'POST', body: JSON.stringify({ methodID: methodId }) },
    env,
    fetchImpl,
  );
  const attempt = response.data;
  if (!attempt?.attemptID || !attempt.url || !attempt.instructions) {
    throw new OpenCodeBridgeError('OpenCode hat keine gültigen OAuth-Anmeldedaten zurückgegeben.', 502);
  }
  let authorizationUrl: URL;
  try { authorizationUrl = new URL(attempt.url); } catch {
    throw new OpenCodeBridgeError('OpenCode hat eine ungültige Autorisierungs-URL zurückgegeben.', 502);
  }
  if (authorizationUrl.protocol !== 'https:') {
    throw new OpenCodeBridgeError('OpenCode-OAuth muss eine HTTPS-Autorisierungs-URL verwenden.', 502);
  }
  return attempt;
}

export async function getOpenCodeOAuthStatus(
  integrationId: string,
  attemptId: string,
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  if (!safeIntegrationId(integrationId) || !safeIntegrationId(attemptId)) {
    throw new OpenCodeBridgeError('Ungültige OpenCode-OAuth-Anfrage.', 400);
  }
  return requestOpenCode(
    `/api/integration/${encodeURIComponent(integrationId)}/connect/oauth/${encodeURIComponent(attemptId)}`,
    {},
    env,
    fetchImpl,
  );
}

export async function completeOpenCodeOAuth(
  integrationId: string,
  attemptId: string,
  code: string,
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!safeIntegrationId(integrationId) || !safeIntegrationId(attemptId) || !code.trim() || code.length > 4000) {
    throw new OpenCodeBridgeError('Ungültiger OpenCode-OAuth-Code.', 400);
  }
  await requestOpenCode(
    `/api/integration/${encodeURIComponent(integrationId)}/connect/oauth/${encodeURIComponent(attemptId)}/complete`,
    { method: 'POST', body: JSON.stringify({ code: code.trim() }) },
    env,
    fetchImpl,
  );
}
