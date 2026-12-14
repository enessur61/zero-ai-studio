import { createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ZipBackupVersion } from '../src/types/zero.ts';
import type { ZeroDatabase, SaveDbOptions } from './store.ts';
import { MAX_ZIP_ARCHIVE_BYTES, type ZipExportResult } from './zipExporter.ts';
import { appZipStateFiles, checkAppZipReadback } from './appZipState.ts';
import { PersistentStateConflictError } from './persistence.ts';

const ZIP_SIGNATURE_PREFIX = 'ZERO-APP-ZIP-V1:';
const ZIP_SIGNATURE_LENGTH = ZIP_SIGNATURE_PREFIX.length + 64;

function archiveSignature(body: Buffer, key: string, principal: string): string {
  return createHmac('sha256', key)
    .update(ZIP_SIGNATURE_PREFIX).update(principal).update('\0').update(body)
    .digest('hex');
}

/** Use the ZIP comment to bind the complete exported archive to its installation and principal. */
export function signAppZip(archive: ZipExportResult, key: string, principal: string): ZipExportResult {
  const end = archive.buffer.length;
  if (end + ZIP_SIGNATURE_LENGTH > MAX_ZIP_ARCHIVE_BYTES ||
      end < 22 || archive.buffer.readUInt32LE(end - 22) !== 0x06054b50 ||
      archive.buffer.readUInt16LE(end - 2) !== 0) {
    throw new Error('Das ZIP kann innerhalb der Archivgrenzen nicht signiert werden.');
  }
  const body = archive.buffer.subarray(0, end - 2);
  const comment = Buffer.from(ZIP_SIGNATURE_PREFIX + archiveSignature(body, key, principal), 'ascii');
  const length = Buffer.alloc(2);
  length.writeUInt16LE(comment.length);
  return { ...archive, buffer: Buffer.concat([body, length, comment]) };
}

export function hasValidAppZipSignature(zip: Buffer, key: string, principal: string): boolean {
  const start = zip.length - ZIP_SIGNATURE_LENGTH;
  if (start < 22 || zip.readUInt16LE(start - 2) !== ZIP_SIGNATURE_LENGTH ||
      zip.readUInt32LE(start - 22) !== 0x06054b50) return false;
  const expected = Buffer.from(ZIP_SIGNATURE_PREFIX + archiveSignature(zip.subarray(0, start - 2), key, principal), 'ascii');
  return timingSafeEqual(expected, zip.subarray(start));
}

export class BackupCleanupError extends Error {
  readonly cleanupErrors: unknown[];

  constructor(
    readonly backup: ZipBackupVersion,
    readonly orphanedBlobIds: string[],
    cleanupErrors: unknown[]
  ) {
    super(
      `ZIP-Backup ${backup.id} wurde erfolgreich veröffentlicht; ${orphanedBlobIds.length} alte Backup-Datei(en) konnten nicht bereinigt werden.`
    );
    this.name = 'BackupCleanupError';
    this.cleanupErrors = cleanupErrors;
  }
}

export interface VersionedZipBackupDependencies {
  loadDb: () => Promise<ZeroDatabase>;
  getDbRevision: (db: ZeroDatabase) => number;
  saveDb: (db: ZeroDatabase, options?: SaveDbOptions) => Promise<void>;
  deleteBackupFile: (id: string) => Promise<void>;
  getProjectVideoBackupFiles: (snapshot: ZeroDatabase) => Promise<Record<string, Buffer>>;
  buildFullProjectZip: (rootDir: string, extraFiles: Record<string, Buffer>) => Promise<ZipExportResult>;
  verifyZipBuffer: (buffer: Buffer) => {
    result: { valid: boolean; errors: string[]; missingCoreFiles: string[] };
    extractedFiles: ReadonlyMap<string, Buffer>;
  };
  excludedSecrets: string[];
  isPersistent: () => boolean;
  rootDir: () => string;
  zipBackupDir: string;
  rememberBackupRevision?: (record: ZipBackupVersion, revision: number) => void;
}

function bumpPatchVersion(version: string): string {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match) {
    throw new Error(`Ungültige ZIP-Backup-Version "${version}"; erwartet wird MAJOR.MINOR.PATCH.`);
  }
  const [major, minor, patch] = match.slice(1).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger) || patch === Number.MAX_SAFE_INTEGER) {
    throw new Error(`ZIP-Backup-Version "${version}" liegt außerhalb des sicher unterstützten Zahlenbereichs.`);
  }
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * The shared production ZIP backup implementation. Persistence, ZIP generation
 * and verification are injected so integration tests can exercise the same
 * orchestration against isolated PostgreSQL pools and deterministic failures.
 */
export function createVersionedZipBackupService(dependencies: VersionedZipBackupDependencies) {
  return async function createVersionedZipBackup(params: {
    changelog: string;
    trigger: 'manual' | 'auto' | 'pre_restore';
    bumpVersion?: boolean;
    recordAutoBackupSuccess?: boolean;
    expectedRevision?: number;
  }): Promise<ZipBackupVersion> {
    const current = await dependencies.loadDb();
    const persistent = dependencies.isPersistent();
    const expectedRevision = persistent ? dependencies.getDbRevision(current) : undefined;
    if (params.expectedRevision !== undefined && params.expectedRevision !== expectedRevision) {
      throw new PersistentStateConflictError(params.expectedRevision, expectedRevision ?? null);
    }
    const db = JSON.parse(JSON.stringify(current)) as ZeroDatabase;
    const backupSnapshot = db;
    const nextVersion =
      params.bumpVersion === false
        ? backupSnapshot.backupConfig.currentVersion
        : bumpPatchVersion(backupSnapshot.backupConfig.currentVersion);

    const now = new Date().toISOString();
    const datePart = now.slice(0, 19).replace(/[:T]/g, '-');
    const filename = `ZERO_AI_STUDIO_v${nextVersion}_${datePart}.zip`;
    const targetPath = path.join(dependencies.zipBackupDir, filename);

    // Build from a detached snapshot; do not publish a version until the archive is verified.
    backupSnapshot.backupConfig.currentVersion = nextVersion;
    backupSnapshot.backupConfig.changelogHistory.unshift({
      version: nextVersion,
      date: now,
      summary: params.changelog,
    });
    if (backupSnapshot.backupConfig.changelogHistory.length > 40) {
      backupSnapshot.backupConfig.changelogHistory = backupSnapshot.backupConfig.changelogHistory.slice(0, 40);
    }

    // Include the same principal-owned media snapshot as the direct export.
    // A media read/size/revision failure must prevent publication, including
    // the mandatory safety backup before a destructive restore.
    const mediaFiles = await dependencies.getProjectVideoBackupFiles(current);
    const stateFiles = appZipStateFiles(backupSnapshot);
    const zipRes = await dependencies.buildFullProjectZip(dependencies.rootDir(), { ...mediaFiles, ...stateFiles });
    const verification = dependencies.verifyZipBuffer(zipRes.buffer);
    if (!verification.result.valid) {
      throw new Error(
        `ZIP-Integritätsprüfung fehlgeschlagen: ${[
          ...verification.result.errors,
          ...verification.result.missingCoreFiles.map((file) => `Fehlende Datei: ${file}`),
        ].join('; ')}`
      );
    }

    checkAppZipReadback(stateFiles, verification.extractedFiles);

    const record: ZipBackupVersion = {
      id: `zip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      version: nextVersion,
      filename,
      createdAt: now,
      changelog: params.changelog,
      trigger: params.trigger,
      fileCount: zipRes.fileCount,
      sizeBytes: zipRes.buffer.length,
      verified: true,
      protected: params.trigger !== 'auto',
      excludedSecrets: dependencies.excludedSecrets,
    };

    db.backupConfig.currentVersion = nextVersion;
    db.backupConfig.changelogHistory = backupSnapshot.backupConfig.changelogHistory;
    db.backupConfig.lastVerifiedAt = now;
    db.backupConfig.zipBackups.unshift(record);
    // Keep every explicitly protected backup, but cap automatic/unprotected history
    // at 10 entries so repeated project edits cannot grow storage without bound.
    const beforePrune = db.backupConfig.zipBackups;
    const protectedItems = beforePrune.filter((backup) => backup.protected);
    const unprotectedItems = beforePrune.filter((backup) => !backup.protected).slice(0, 10);
    db.backupConfig.zipBackups = [...protectedItems, ...unprotectedItems].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    const retainedIds = new Set(db.backupConfig.zipBackups.map((backup) => backup.id));
    const removedZipBackups = beforePrune.filter((backup) => !retainedIds.has(backup.id));

    if (persistent) {
      await dependencies.saveDb(db, {
        expectedRevision,
        backupFile: { id: record.id, filename, contentType: 'application/zip', payload: zipRes.buffer },
        recordAutoBackupSuccess: params.recordAutoBackupSuccess ?? false,
      });
      dependencies.rememberBackupRevision?.(record, dependencies.getDbRevision(db));
    } else {
      await fs.mkdir(dependencies.zipBackupDir, { recursive: true });
      await fs.writeFile(targetPath, zipRes.buffer);
      try {
        await dependencies.saveDb(db);
      } catch (error) {
        await fs.rm(targetPath, { force: true });
        throw error;
      }
    }

    // Publication is already committed at this point. Wait for every cleanup
    // attempt and report precisely which old blobs remain, rather than letting
    // Promise.all reject early while other deletions continue in the background.
    const cleanupResults = await Promise.allSettled(removedZipBackups.map(async (backup) => {
      if (persistent) {
        await dependencies.deleteBackupFile(backup.id);
      } else {
        await fs.rm(path.join(dependencies.zipBackupDir, backup.filename), { force: true });
      }
    }));
    const failedCleanupIds = cleanupResults.flatMap((result, index) =>
      result.status === 'rejected' ? [removedZipBackups[index].id] : []
    );
    if (failedCleanupIds.length > 0) {
      const cleanupErrors = cleanupResults.flatMap((result) =>
        result.status === 'rejected' ? [result.reason] : []
      );
      throw new BackupCleanupError(record, failedCleanupIds, cleanupErrors);
    }
    return record;
  };
}
