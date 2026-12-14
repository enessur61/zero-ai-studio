import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { ZipBackupVersion } from '../src/types/zero.ts';
import { migrateProjectOwnership } from './projectIdentity.ts';
import { emptyContinuityState } from '../src/types/continuity.ts';
import { validateContinuityState } from './continuity.ts';
import type { ZeroDatabase } from './store.ts';
import {
  PersistentStateConflictError, type ProjectVideoBackupEntry, type ProjectVideoRestoreOptions, type RestoredProjectVideo,
} from './persistence.ts';
import { readAppZipState } from './appZipState.ts';
import { hasValidAppZipSignature } from './versionedZipBackup.ts';

type VerifiedZip = {
  result: { valid: boolean; errors: string[] };
  extractedFiles: Map<string, Buffer>;
};

type RestoreOptions = { expectedRevision?: number; projectVideoRestore?: ProjectVideoRestoreOptions };

export type VerifiedZipRestoreDependencies = {
  getZipBackupFilePath: (zipId: string) => Promise<{ record: ZipBackupVersion; buffer: Buffer }>;
  verifyZipBuffer: (buffer: Buffer) => VerifiedZip;
  assertRestorableDatabase: (value: unknown) => asserts value is ZeroDatabase;
  createSafetyBackup: (source: Pick<ZipBackupVersion, 'version'>, expectedRevision?: number) => Promise<ZipBackupVersion>;
  loadDb: () => Promise<ZeroDatabase>;
  getZipBackupRevision: (backup: ZipBackupVersion) => number;
  saveDb: (db: ZeroDatabase, options: RestoreOptions) => Promise<void>;
  enrichModelMetadata: (model: ZeroDatabase['models'][number]) => ZeroDatabase['models'][number];
  getRestorePrincipalHash?: () => string;
  external?: {
    getContext: () => { key: string; principalHash: string; mediaPrincipalHash?: string; ownerId: string; trustedArchiveSha256?: string };
    getDbRevision: (db: ZeroDatabase) => number;
  };
};

/** Validate the same media contract before publishing or restoring an archive. */
export function validateProjectVideoBackup(
  db: ZeroDatabase,
  files: ReadonlyMap<string, Buffer>,
): RestoredProjectVideo[] | undefined {
  const manifestBytes = files.get('data/project-video-manifest.json');
  const mediaEntries = [...files.keys()].filter((name) => name.startsWith('media/project-videos/'));
  if (!manifestBytes) {
    if (mediaEntries.length > 0) {
      throw new Error('Videodateien ohne Manifest sind nicht vertrauenswürdig.');
    }
    return undefined;
  }

  const parsed: unknown = JSON.parse(manifestBytes.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Unbekannte Manifest-Version oder ungültige Asset-Liste.');
  }
  const manifest = parsed as { version?: unknown; assets?: unknown };
  if (manifest.version !== 1 || !Array.isArray(manifest.assets) || manifest.assets.length > 10_000) {
    throw new Error('Unbekannte Manifest-Version oder ungültige Asset-Liste.');
  }
  const projects = new Map(db.projects.map((project) => [project.id, project]));
  const seenIds = new Set<string>();
  const seenJobs = new Set<string>();
  const seenPaths = new Set<string>();
  const projectUsage = new Map<string, { count: number; bytes: number }>();
  const assets: RestoredProjectVideo[] = [];
  let totalBytes = 0;
  for (const item of manifest.assets) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Ungültiger Manifest-Eintrag.');
    const asset = item as Record<string, unknown>;
    const id = asset.id;
    const projectId = asset.projectId;
    const sceneId = asset.sceneId;
    const jobId = asset.jobId;
    const contentType = asset.contentType;
    const sizeBytes = asset.sizeBytes;
    const sha256 = asset.sha256;
    const createdAt = asset.createdAt;
    const extension = contentType === 'video/mp4' ? 'mp4' : contentType === 'video/webm' ? 'webm' : null;
    const expectedPath = typeof id === 'string' && extension
      ? `media/project-videos/${id}.${extension}` : null;
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) || seenIds.has(id.toLowerCase()) ||
        typeof projectId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(projectId) || !projects.has(projectId) ||
        typeof sceneId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(sceneId) ||
        !projects.get(projectId)?.scenes?.some((scene) => scene?.id === sceneId) ||
        !(jobId === null || (typeof jobId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId))) ||
        (typeof jobId === 'string' && seenJobs.has(jobId.toLowerCase())) ||
        !extension || typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) ||
        sizeBytes < 1024 || sizeBytes > 32 * 1024 * 1024 ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
        typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
        asset.path !== expectedPath || !expectedPath || seenPaths.has(expectedPath)) {
      throw new Error('Manifest enthält ungültige IDs, Projektzuordnung, Pfade oder Metadaten.');
    }
    const payload = files.get(expectedPath);
    if (!Buffer.isBuffer(payload) || payload.length !== sizeBytes ||
        createHash('sha256').update(payload).digest('hex') !== sha256) {
      throw new Error(`Videodatei fehlt oder SHA-256/Größe stimmt nicht: ${expectedPath}`);
    }
    const validMagic = contentType === 'video/mp4'
      ? payload.toString('ascii', 4, 8) === 'ftyp'
      : payload.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    if (!validMagic) throw new Error(`Ungültiger Videodatei-Typ: ${expectedPath}`);
    totalBytes += payload.length;
    if (totalBytes > 128 * 1024 * 1024) throw new Error('Video-Backup überschreitet 128 MB.');
    const usage = projectUsage.get(projectId) ?? { count: 0, bytes: 0 };
    usage.count += 1;
    usage.bytes += payload.length;
    if (usage.count > 120 || usage.bytes > 500 * 1024 * 1024) {
      throw new Error('Projektvideo-Backup überschreitet die Wiederherstellungsgrenzen.');
    }
    projectUsage.set(projectId, usage);
    seenIds.add(id.toLowerCase());
    if (jobId !== null) seenJobs.add((jobId as string).toLowerCase());
    seenPaths.add(expectedPath);
    assets.push({
      id, projectId, sceneId, jobId: jobId as string | null,
      contentType: contentType as 'video/mp4' | 'video/webm',
      payload, sha256, createdAt,
    });
  }
  if (mediaEntries.length !== seenPaths.size || mediaEntries.some((name) => !seenPaths.has(name))) {
    throw new Error('ZIP enthält nicht referenzierte oder zusätzliche Projektvideodateien.');
  }
  return assets;
}

// A full external snapshot replaces all of these records, including those
// without a project link. Preserve legacy unowned library entries as unowned.
function hasForeignContent(db: ZeroDatabase, ownerId: string): boolean {
  const foreign = (value: { ownerId?: string }) => !value || typeof value !== 'object' ||
    Array.isArray(value) || (Object.hasOwn(value, 'ownerId') && value.ownerId !== ownerId);
  return db.projects.some(project => project.ownerId !== ownerId) ||
    db.characters.some(foreign) || db.memories.some(foreign) || db.chatHistory.some(foreign) ||
    db.automationRuns.some(run => !run || (run.execution !== undefined && run.execution?.ownerId !== ownerId)) ||
    Boolean(db.continuity?.series.some(foreign));
}

/**
 * The production ZIP restore orchestration with explicit persistence boundaries.
 * This keeps archive verification, safety-backup ordering and revision fencing
 * identical in production and in deterministic PostgreSQL integration tests.
 */
export function createVerifiedZipRestoreService(dependencies: VerifiedZipRestoreDependencies) {
  function verifyArchive(zipBuf: Buffer) {
    const verification = dependencies.verifyZipBuffer(zipBuf);

    if (!verification.result.valid) {
      throw new Error(
        `Wiederherstellung abgebrochen — ZIP beschädigt oder unvollständig: ${verification.result.errors.join('; ')}`
      );
    }

    let parsedRestoredDb: ZeroDatabase;
    try {
      const parsed = readAppZipState(verification.extractedFiles);
      dependencies.assertRestorableDatabase(parsed);
      migrateProjectOwnership(parsed.projects);
      parsed.continuity = validateContinuityState(parsed.continuity ?? emptyContinuityState());
      parsedRestoredDb = parsed;
    } catch (err) {
      throw new Error(
        `Wiederherstellung abgebrochen — JSON im Backup ungültig: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    // A missing manifest identifies a legacy ZIP: keep existing PostgreSQL clips untouched.
    // A present manifest is authoritative and is restored in the same PostgreSQL transaction as JSONB.
    let targetProjectVideoRestore: Omit<ProjectVideoRestoreOptions, 'expectedAssets'> | undefined;
    try {
      const assets = validateProjectVideoBackup(parsedRestoredDb, verification.extractedFiles);
      if (assets !== undefined) {
        if (!dependencies.getRestorePrincipalHash) {
          throw new Error('Authentifizierter Principal fehlt für die Video-Wiederherstellung.');
        }
        targetProjectVideoRestore = { principalHash: dependencies.getRestorePrincipalHash(), assets };
      }
    } catch (error) {
      throw new Error(`Wiederherstellung abgebrochen — Projektvideo-Backup ungültig: ${error instanceof Error ? error.message : String(error)}`);
    }

    return { parsedRestoredDb, targetProjectVideoRestore };
  }

  type Archive = ReturnType<typeof verifyArchive>;

  async function restoreArchive(
    record: Pick<ZipBackupVersion, 'version'>,
    { parsedRestoredDb, targetProjectVideoRestore }: Archive,
    approvedRevision?: number,
  ) {
    // Mandatory safety backup BEFORE restoring any imported state.
    const safetyBackup = await dependencies.createSafetyBackup(record, approvedRevision);

    let projectVideoRestore: ProjectVideoRestoreOptions | undefined;
    if (targetProjectVideoRestore) {
      try {
        // Bind the destructive replacement to the actual persisted recovery archive.
        const savedSafety = await dependencies.getZipBackupFilePath(safetyBackup.id);
        if (savedSafety.record.id !== safetyBackup.id ||
            savedSafety.record.filename !== safetyBackup.filename ||
            savedSafety.record.version !== safetyBackup.version ||
            !Number.isSafeInteger(safetyBackup.sizeBytes) ||
            savedSafety.record.sizeBytes !== safetyBackup.sizeBytes ||
            savedSafety.buffer.length !== safetyBackup.sizeBytes) {
          throw new Error('Identität oder Größe des gespeicherten Sicherheits-ZIP stimmt nicht überein.');
        }
        const safetyVerification = dependencies.verifyZipBuffer(savedSafety.buffer);
        if (!safetyVerification.result.valid) {
          throw new Error(`Sicherheits-ZIP beschädigt oder unvollständig: ${safetyVerification.result.errors.join('; ')}`);
        }
        const safetyDb = readAppZipState(safetyVerification.extractedFiles);
        dependencies.assertRestorableDatabase(safetyDb);
        migrateProjectOwnership(safetyDb.projects);
        safetyDb.continuity = validateContinuityState(safetyDb.continuity ?? emptyContinuityState());
        const safetyAssets = validateProjectVideoBackup(safetyDb, safetyVerification.extractedFiles);
        if (safetyAssets === undefined) {
          throw new Error('Projektvideo-Manifest fehlt im Sicherheits-ZIP; vorhandene Clips dürfen nicht ersetzt werden.');
        }
        const expectedAssets: ProjectVideoBackupEntry[] = safetyAssets.map(({ payload, ...asset }) => ({
          ...asset,
          sizeBytes: payload.length,
          createdAt: new Date(asset.createdAt).toISOString(),
        }));
        projectVideoRestore = { ...targetProjectVideoRestore, expectedAssets };
      } catch (error) {
        throw new Error(`Wiederherstellung abgebrochen — Sicherheitsbackup ungültig: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const currentDb = await dependencies.loadDb();
    const expectedRevision = dependencies.getZipBackupRevision(safetyBackup);
    const preservedBackupConfig = currentDb.backupConfig;
    const preservedJsonBackups = currentDb.backups;

    parsedRestoredDb.backupConfig = {
      ...preservedBackupConfig,
      changelogHistory: [
        {
          version: preservedBackupConfig.currentVersion,
          date: new Date().toISOString(),
          summary: `Projektzustand aus verifiziertem Backup v${record.version} wiederhergestellt (Sicherheitsbackup v${safetyBackup.version} erstellt).`,
        },
        ...preservedBackupConfig.changelogHistory,
      ].slice(0, 40),
    };
    parsedRestoredDb.backups = preservedJsonBackups;
    // A portable state snapshot carries content, not authority to restore quota counters or reset cost policy.
    // This also applies to previously registered backups. Never re-enable
    // revoked models or restore old successes, counters or cost configuration.
    parsedRestoredDb.budgetGuard = currentDb.budgetGuard;
    parsedRestoredDb.settings = { ...parsedRestoredDb.settings, maxVideoDurationSec: 1200 };
    parsedRestoredDb.models = currentDb.models.map(dependencies.enrichModelMetadata);

    // A normal write after the safety snapshot advances the revision; CAS rejects restore.
    await dependencies.saveDb(parsedRestoredDb, { expectedRevision, projectVideoRestore });
    return {
      restoredVersion: record.version,
      safetyBackup,
      db: parsedRestoredDb,
    };
  };

  async function restoreRegistered(zipId: string) {
    const { record, buffer } = await dependencies.getZipBackupFilePath(zipId);
    if (!Number.isSafeInteger(record.sizeBytes) || record.sizeBytes !== buffer.length) {
      throw new Error(
        `Wiederherstellung abgebrochen — ZIP beschädigt oder unvollständig: gespeicherte Größe ${record.sizeBytes} stimmt nicht mit der Blob-Größe ${buffer.length} überein.`
      );
    }
    return restoreArchive(record, verifyArchive(buffer));
  }

  function externalContext() {
    if (!dependencies.external) throw new Error('ZIP-Import ist hier nicht verfügbar.');
    return { ...dependencies.external.getContext(), getDbRevision: dependencies.external.getDbRevision };
  }

  function confirmSignature(context: ReturnType<typeof externalContext>, digest: string, claims: string) {
    return createHmac('sha256', context.key)
      .update(JSON.stringify(['zero-app-zip-confirm-v2', context.principalHash, context.mediaPrincipalHash ?? context.principalHash,
        context.ownerId, digest, claims]))
      .digest('hex');
  }

  function inspectExternal(buffer: Buffer, digest: string, context: ReturnType<typeof externalContext>) {
    if (digest !== context.trustedArchiveSha256 && !hasValidAppZipSignature(buffer, context.key, context.principalHash)) {
      throw new Error('Das ZIP stammt nicht nachweislich von diesem Benutzer oder ist nicht als Altarchiv freigegeben.');
    }
    const archive = verifyArchive(buffer);
    if (!archive.targetProjectVideoRestore || archive.targetProjectVideoRestore.principalHash !== (context.mediaPrincipalHash ?? context.principalHash)) {
      throw new Error('Für den ZIP-Import ist ein vollständiges Projektvideo-Manifest erforderlich.');
    }
    const version = archive.parsedRestoredDb.backupConfig.currentVersion;
    if (typeof version !== 'string' || !/^\d{1,16}\.\d{1,16}\.\d{1,16}$/.test(version)) {
      throw new Error('Das ZIP enthält keine gültige App-Version.');
    }
    const projects = archive.parsedRestoredDb.projects;
    if (hasForeignContent(archive.parsedRestoredDb, context.ownerId) ||
        new Set(projects.map(project => project.id)).size !== projects.length) {
      throw new Error('Das ZIP enthält fremde Inhalte oder doppelte Projekte.');
    }
    return { archive, version, projects: projects.length };
  }

  async function readExternalTarget(context: ReturnType<typeof externalContext>) {
    const db = await dependencies.loadDb();
    if (hasForeignContent(db, context.ownerId)) {
      throw new Error('Der Zielbestand enthält Inhalte anderer Benutzer. Ein vollständiger App-Import ist hier gesperrt.');
    }
    return context.getDbRevision(db);
  }

  return Object.assign(restoreRegistered, {
    async previewExternal(buffer: Buffer) {
      const context = externalContext();
      const digest = createHash('sha256').update(buffer).digest('hex');
      const { archive, version, projects } = inspectExternal(buffer, digest, context);
      const revision = await readExternalTarget(context);
      const expiresAt = Date.now() + 10 * 60_000;
      const claims = `${revision}.${expiresAt}`;
      return {
        version, projects, videos: archive.targetProjectVideoRestore!.assets.length, expiresAt,
        confirmation: `${claims}.${confirmSignature(context, digest, claims)}`,
      };
    },
    async restoreExternal(buffer: Buffer, confirmation: string) {
      const context = externalContext();
      const match = /^(\d{1,16}\.\d{13})\.([a-f0-9]{64})$/.exec(confirmation);
      const digest = createHash('sha256').update(buffer).digest('hex');
      if (!match || !timingSafeEqual(Buffer.from(confirmSignature(context, digest, match[1])), Buffer.from(match[2]))) {
        throw new Error('Die Bestätigung passt nicht zum geprüften ZIP.');
      }
      const [revision, expiresAt] = match[1].split('.').map(Number);
      if (!Number.isSafeInteger(revision) || expiresAt <= Date.now()) {
        throw new Error('Die ZIP-Vorprüfung ist abgelaufen. Bitte erneut prüfen.');
      }
      const { archive, version } = inspectExternal(buffer, digest, context);
      const actualRevision = await readExternalTarget(context);
      if (revision !== actualRevision) throw new PersistentStateConflictError(revision, actualRevision);
      return restoreArchive({ version }, archive, revision);
    },
  });
}
