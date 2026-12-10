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

export function databaseTargetPolicy(env: DatabaseTargetEnvironment): string | undefined {
  const role = env.ZERO_DEPLOYMENT_ROLE;
  if (role !== undefined && role !== 'production' && role !== 'preview') {
    throw new Error('ZERO-Datenbankziel: ungueltige Deployment-Rolle.');
  }
  // A Render preview cannot opt out by declaring itself production. Explicit
  // role is also supported for environments without Render service metadata.
  const detectedPreview = isPreviewName(env.RENDER_SERVICE_NAME) ||
    isPreviewName(env.RENDER_EXTERNAL_HOSTNAME);
  if (detectedPreview && role === 'production') {
    throw new Error('ZERO-Datenbankziel: Preview darf nicht als Produktion konfiguriert sein.');
  }
  const preview = detectedPreview || role === 'preview';
  const expected = configuredName(env.ZERO_DB_EXPECTED_NAME);
  if ((preview || role === 'production' || env.ZERO_DB_EXPECTED_NAME !== undefined) && !expected) {
    throw new Error('ZERO-Datenbankziel: bestaetigter Datenbankname fehlt oder ist ungueltig.');
  }
  if (preview) {
    const protectedName = configuredName(env.ZERO_PREVIEW_PRODUCTION_DB_NAME);
    if (!protectedName || protectedName === expected) {
      throw new Error('ZERO-Datenbankziel: getrennte Produktionsdatenbank nicht bestaetigt.');
    }
  }
  return expected;
}

export async function assertStartupDatabaseTarget(
  env: DatabaseTargetEnvironment,
  readActualName: () => Promise<unknown>,
): Promise<void> {
  const expected = databaseTargetPolicy(env);
  // Preserve legacy non-preview deployments until their operator opts in.
  if (!expected) return;
  if (!env.DATABASE_URL?.trim()) {
    throw new Error('ZERO-Datenbankziel: DATABASE_URL fehlt.');
  }
  let actual: unknown;
  try {
    actual = await readActualName();
  } catch {
    // Never echo connection strings, user names or driver error details.
    throw new Error('ZERO-Datenbankziel: Identitaet konnte nicht geprueft werden.');
  }
  if (actual !== expected) {
    throw new Error('ZERO-Datenbankziel: Verbindung zeigt nicht auf die bestaetigte Datenbank.');
  }
}
