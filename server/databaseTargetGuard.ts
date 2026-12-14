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
  const expectedRole = env.ZERO_DB_EXPECTED_ROLE;
  const expectedSchema = env.ZERO_DB_EXPECTED_SCHEMA;
  const expectedHost = env.ZERO_DB_EXPECTED_HOST;
  if ((preview || role === 'production' || env.ZERO_DB_EXPECTED_NAME !== undefined ||
      expectedRole !== undefined || expectedSchema !== undefined || expectedHost !== undefined) && !expected) {
    throw new Error('ZERO-Datenbankziel: bestaetigter Datenbankname fehlt oder ist ungueltig.');
  }
  if ((expectedRole !== undefined && !configuredName(expectedRole)) ||
      (expectedSchema !== undefined && !configuredName(expectedSchema))) {
    throw new Error('ZERO-Datenbankziel: bestaetigte Rolle oder Schema ist ungueltig.');
  }
  if (expectedHost !== undefined && !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(expectedHost)) {
    throw new Error('ZERO-Datenbankziel: bestaetigter Host ist ungueltig.');
  }
  const restricted = env.ZERO_DB_RESTRICTED_RUNTIME;
  const boundRole = expectedRole === 'zero_preview_app' || expectedRole === 'zero_main_app';
  if ((restricted !== undefined && restricted !== 'true' && restricted !== 'false') ||
      ((boundRole || expected === 'zero_preview_recovery') && restricted !== 'true')) {
    throw new Error('ZERO-Datenbankziel: eingeschränkter Betrieb nicht bestätigt.');
  }
  if ((preview && expected === 'neondb') || (!preview && expected === 'zero_preview_recovery')) {
    throw new Error('ZERO-Datenbankziel: Preview und Hauptstudio dürfen nicht vertauscht werden.');
  }
  if (restricted === 'true' && (
    !expectedHost || expectedSchema !== 'public' || !role ||
    expected !== (preview ? 'zero_preview_recovery' : 'neondb') ||
    expectedRole !== (preview ? 'zero_preview_app' : 'zero_main_app') ||
    (preview && env.ZERO_PREVIEW_PRODUCTION_DB_NAME !== 'neondb')
  )) throw new Error('ZERO-Datenbankziel: ungültige Zuordnung für den eingeschränkten Betrieb.');
  if (preview) {
    const protectedName = configuredName(env.ZERO_PREVIEW_PRODUCTION_DB_NAME);
    if (!protectedName || protectedName === expected) {
      throw new Error('ZERO-Datenbankziel: getrennte Produktionsdatenbank nicht bestaetigt.');
    }
    if (!expectedRole || !expectedSchema) {
      throw new Error('ZERO-Datenbankziel: bestaetigte Preview-Rolle oder Schema fehlt.');
    }
  }
  return expected;
}

export async function assertStartupDatabaseTarget(
  env: DatabaseTargetEnvironment,
  readIdentity: () => Promise<{ database: unknown; role: unknown; schema: unknown } | undefined>,
): Promise<void> {
  const expected = databaseTargetPolicy(env);
  // Preserve legacy non-preview deployments until their operator opts in.
  if (!expected) return;
  if (!env.DATABASE_URL?.trim()) {
    throw new Error('ZERO-Datenbankziel: DATABASE_URL fehlt.');
  }
  if (env.ZERO_DB_EXPECTED_HOST !== undefined) {
    let url: URL;
    try {
      url = new URL(env.DATABASE_URL);
    } catch {
      throw new Error('ZERO-Datenbankziel: Verbindungsadresse ist ungueltig.');
    }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
        url.hostname !== env.ZERO_DB_EXPECTED_HOST ||
        ['host', 'hostaddr', 'service'].some(key => url.searchParams.has(key))) {
      throw new Error('ZERO-Datenbankziel: Verbindung zeigt nicht auf den bestaetigten Host.');
    }
    if (env.ZERO_DB_RESTRICTED_RUNTIME === 'true' && (
      url.username !== env.ZERO_DB_EXPECTED_ROLE || url.pathname !== '/' + expected ||
      [...url.searchParams.keys()].some(key => key !== 'sslmode' && key !== 'channel_binding') ||
      url.searchParams.getAll('channel_binding').some(value => value !== 'require')
    )) throw new Error('ZERO-Datenbankziel: Verbindungsoptionen widersprechen der bestätigten Zuordnung.');
    const tlsModes = url.searchParams.getAll('sslmode');
    if (tlsModes.length !== 1 || tlsModes[0] !== 'verify-full' || url.searchParams.has('ssl')) {
      throw new Error('ZERO-Datenbankziel: bestaetigter Host erfordert TLS verify-full.');
    }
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
  if ((env.ZERO_DB_EXPECTED_ROLE !== undefined && actual.role !== env.ZERO_DB_EXPECTED_ROLE) ||
      (env.ZERO_DB_EXPECTED_SCHEMA !== undefined && actual.schema !== env.ZERO_DB_EXPECTED_SCHEMA)) {
    throw new Error('ZERO-Datenbankziel: Rolle oder Schema stimmt nicht ueberein.');
  }
}
