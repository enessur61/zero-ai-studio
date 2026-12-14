/** Read-only startup fence. It must run before any schema or persistence writes. */
export type DatabaseTargetEnvironment = Readonly<Record<string, string | undefined>>;

function configuredName(value: string | undefined): string | undefined {
  // PostgreSQL identifiers are limited to 63 bytes by default. Deliberately
  // require explicit, simple names for this operator-configured safety fence.
  return value && /^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$/.test(value) ? value : undefined;
}

function isPreviewName(value: string | undefined): boolean {
  return !!value && /(?:^|[-.])preview(?:[-.]|$)/i.test(value);
}

function isPreview(env: DatabaseTargetEnvironment): boolean {
  return env.ZERO_DEPLOYMENT_ROLE === 'preview' || isPreviewName(env.RENDER_SERVICE_NAME) ||
    isPreviewName(env.RENDER_EXTERNAL_HOSTNAME) || env.IS_PULL_REQUEST === 'true';
}

export function requiresRestrictedRuntime(env: DatabaseTargetEnvironment): boolean {
  return isPreview(env) || env.ZERO_DEPLOYMENT_ROLE === 'production' ||
    [env.ZERO_DB_EXPECTED_HOST, env.ZERO_DB_EXPECTED_ROLE, env.ZERO_DB_EXPECTED_SCHEMA,
      env.ZERO_PREVIEW_PRODUCTION_DB_NAME].some(value => value !== undefined);
}

function checkEndpoint(env: DatabaseTargetEnvironment): void {
  if (!env.DATABASE_URL?.trim()) throw new Error('ZERO-Datenbankziel: DATABASE_URL fehlt.');
  try {
    const url = new URL(env.DATABASE_URL);
    const expected = env.ZERO_DB_EXPECTED_HOST;
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!expected || !url.hostname || expected !== url.hostname || !['postgres:', 'postgresql:'].includes(url.protocol) ||
        decodeURIComponent(url.username) !== env.ZERO_DB_EXPECTED_ROLE ||
        decodeURIComponent(url.pathname) !== '/' + env.ZERO_DB_EXPECTED_NAME ||
        url.hash || (!local && url.searchParams.get('sslmode') !== 'verify-full')) throw new Error();
    // pg-connection-string also accepts connection settings in the query.
    // Do not let a second host, role, database or TLS option override the URL.
    const seen = new Set<string>();
    for (const [key, value] of url.searchParams) {
      if (seen.has(key) || !['sslmode', 'channel_binding', 'options'].includes(key) ||
          (key === 'options' && value !== '-c search_path=' + env.ZERO_DB_EXPECTED_SCHEMA) ||
          (key === 'channel_binding' && value !== 'require') ||
          (key === 'sslmode' && value !== 'verify-full' && !(local && value === 'disable'))) throw new Error();
      seen.add(key);
    }
  } catch {
    throw new Error('ZERO-Datenbankziel: Endpunkt, TLS oder Anmeldebindung ist ungueltig.');
  }
}

export function databaseTargetPolicy(env: DatabaseTargetEnvironment): string | undefined {
  const role = env.ZERO_DEPLOYMENT_ROLE;
  if (role !== undefined && role !== 'production' && role !== 'preview') {
    throw new Error('ZERO-Datenbankziel: ungueltige Deployment-Rolle.');
  }
  // A Render preview cannot opt out by declaring itself production. Explicit
  // role is also supported for environments without Render service metadata.
  const preview = isPreview(env);
  if (preview && role === 'production') {
    throw new Error('ZERO-Datenbankziel: Preview darf nicht als Produktion konfiguriert sein.');
  }
  const expected = configuredName(env.ZERO_DB_EXPECTED_NAME);
  if ((requiresRestrictedRuntime(env) || env.ZERO_DB_EXPECTED_NAME !== undefined) && !expected) {
    throw new Error('ZERO-Datenbankziel: bestaetigter Datenbankname fehlt oder ist ungueltig.');
  }
  if (preview || env.ZERO_PREVIEW_PRODUCTION_DB_NAME !== undefined) {
    const protectedName = configuredName(env.ZERO_PREVIEW_PRODUCTION_DB_NAME);
    if (!protectedName || protectedName === expected) {
      throw new Error('ZERO-Datenbankziel: getrennte Produktionsdatenbank nicht bestaetigt.');
    }
  }
  if (requiresRestrictedRuntime(env)) {
    if (!configuredName(env.ZERO_DB_EXPECTED_ROLE) || !configuredName(env.ZERO_DB_EXPECTED_SCHEMA)) {
      throw new Error('ZERO-Datenbankziel: bestaetigte Rolle oder Schema fehlt.');
    }
    checkEndpoint(env);
  }
  return expected;
}

export async function assertStartupDatabaseTarget(
  env: DatabaseTargetEnvironment,
  readIdentity: () => Promise<{ database: unknown; role: unknown; login: unknown; schema: unknown } | undefined>,
): Promise<void> {
  const expected = databaseTargetPolicy(env);
  // Preserve legacy non-preview deployments until their operator opts in.
  if (!expected) return;
  if (!env.DATABASE_URL?.trim()) {
    throw new Error('ZERO-Datenbankziel: DATABASE_URL fehlt.');
  }
  let actual: Awaited<ReturnType<typeof readIdentity>>;
  try {
    actual = await readIdentity();
  } catch {
    // Never echo connection strings, user names or driver error details.
    throw new Error('ZERO-Datenbankziel: Identitaet konnte nicht geprueft werden.');
  }
  if (actual?.database !== expected) {
    throw new Error('ZERO-Datenbankziel: Verbindung zeigt nicht auf die bestaetigte Datenbank.');
  }
  if (requiresRestrictedRuntime(env) &&
      (actual.login !== env.ZERO_DB_EXPECTED_ROLE || actual.role !== env.ZERO_DB_EXPECTED_ROLE || actual.schema !== env.ZERO_DB_EXPECTED_SCHEMA)) {
    throw new Error('ZERO-Datenbankziel: Login, Rolle oder Schema stimmt nicht ueberein.');
  }
}
