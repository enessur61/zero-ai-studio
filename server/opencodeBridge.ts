export const OPENCODE_PROVIDER_ID = 'opencode';
export const OPENCODE_FREE_MODEL_ID = 'mimo-v2.6-flash-free';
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
    return await response.json() as T;
  } catch (error) {
    if (error instanceof OpenCodeBridgeError) throw error;
    throw new OpenCodeBridgeError('OpenCode Server ist nicht erreichbar. Es wird kein kostenpflichtiger Fallback gestartet.', 503);
  } finally {
    clearTimeout(timeout);
  }
}

function isStrictlyFreeModel(model: OpenCodeModelInfo | undefined): boolean {
  if (!model || model.providerID !== OPENCODE_PROVIDER_ID || model.modelID !== OPENCODE_FREE_MODEL_ID) return false;
  if (model.enabled !== true || model.status !== 'active' || !Array.isArray(model.cost) || model.cost.length === 0) return false;
  return model.cost.every((tier) =>
    tier.input === 0 &&
    tier.output === 0 &&
    tier.cache?.read === 0 &&
    tier.cache?.write === 0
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
      message: 'OpenCode ist noch nicht mit ZERO verbunden. Server-URL und Serverpasswort fehlen oder die Verbindung ist deaktiviert.',
    };
  }
  try {
    await requestOpenCode<{ version?: string }>('/api/info', {}, env, fetchImpl);
    const response = await requestOpenCode<{ data?: OpenCodeModelInfo[] }>('/api/model?types=chat', {}, env, fetchImpl);
    const model = response.data?.find((item) =>
      item.providerID === OPENCODE_PROVIDER_ID && item.modelID === OPENCODE_FREE_MODEL_ID
    );
    const modelReady = isStrictlyFreeModel(model);
    return {
      configured: true,
      reachable: true,
      modelReady,
      modelId: OPENCODE_FREE_MODEL_ID,
      message: modelReady
        ? 'OpenCode verbunden · MiMo-V2.6-Flash Free aktiv · Preis-Metadaten bestätigen 0 USD.'
        : 'OpenCode ist erreichbar, aber das freigegebene MiMo-Free-Modell fehlt, ist nicht aktiviert oder hat keine nachweislich kostenlosen Preis-Metadaten. ZERO blockiert den Aufruf.',
    };
  } catch (error) {
    return {
      configured: true,
      reachable: false,
      modelReady: false,
      modelId: OPENCODE_FREE_MODEL_ID,
      message: error instanceof Error ? error.message : 'OpenCode-Verbindung fehlgeschlagen.',
    };
  }
}

export async function generateOpenCodeText(
  prompt: string,
  env: OpenCodeBridgeEnvironment = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ text: string; modelId: string; costUsd: number }> {
  if (!prompt.trim() || prompt.length > 32_000) {
    throw new OpenCodeBridgeError('OpenCode-Prompt ist leer oder überschreitet 32.000 Zeichen.', 400);
  }
  const status = await getOpenCodeStatus(env, fetchImpl);
  if (!status.modelReady) throw new OpenCodeBridgeError(status.message);
  const response = await requestOpenCode<{
    data?: { text?: string; cost?: number };
  }>('/api/experimental/generate/text', {
    method: 'POST',
    body: JSON.stringify({
      prompt,
      model: { providerID: OPENCODE_PROVIDER_ID, id: OPENCODE_FREE_MODEL_ID },
    }),
  }, env, fetchImpl);
  if (response.data?.cost !== 0) {
    throw new OpenCodeBridgeError('OpenCode meldet keine bestätigten Kosten von exakt 0 USD. ZERO verwirft die Antwort und startet keinen Fallback.', 402);
  }
  const text = response.data.text?.trim();
  if (!text) throw new OpenCodeBridgeError('OpenCode hat keine Textantwort geliefert.', 502);
  return { text, modelId: OPENCODE_FREE_MODEL_ID, costUsd: 0 };
}
