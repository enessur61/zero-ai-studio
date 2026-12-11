import type { RequestHandler } from 'express';
import { getZeroPrincipal } from './projectIdentity.ts';
import { runWithZeroPrincipal } from './zeroPrincipalContext.ts';
import { isSameOriginRequest } from './zeroCostGuard.ts';
import { asyncRoute } from './asyncRoute.ts';
import { PersistentStateConflictError, ProjectVideoSnapshotConflictError } from './persistence.ts';

type ZipRestoreResult = {
  restoredVersion: string;
  safetyBackup: unknown;
  db: { backupConfig: unknown };
};

type RestoreServices = {
  restoreSystemBackup: (backupId: string) => Promise<{ projects: unknown[]; memories: unknown[] }>;
  restoreZipBackup: (backupId: string) => Promise<ZipRestoreResult>;
};

function restoreError(res: Parameters<RequestHandler>[1], error: unknown): void {
  if (error instanceof ProjectVideoSnapshotConflictError) {
    res.status(409).json({ error: error.message, code: 'PROJECT_VIDEO_SNAPSHOT_CONFLICT' });
    return;
  }
  if (error instanceof PersistentStateConflictError) {
    res.status(409).json({
      error: error.message,
      code: 'PERSISTENCE_REVISION_CONFLICT',
      expectedRevision: error.expectedRevision,
      actualRevision: error.actualRevision,
    });
    return;
  }
  res.status(400).json({
    error: error instanceof Error ? error.message : 'Wiederherstellung fehlgeschlagen',
  });
}

/** Build restore endpoints with explicit services so HTTP behavior is testable without global mutation. */
export function createRestoreHandlers(services: RestoreServices): {
  json: RequestHandler;
  zip: RequestHandler;
} {
  return {
    json: asyncRoute(async (req, res) => {
      try {
        const restored = await services.restoreSystemBackup(String(req.body?.backupId ?? ''));
        res.json({
          ok: true,
          restoredProjects: restored.projects.length,
          restoredMemories: restored.memories.length,
        });
      } catch (error) {
        restoreError(res, error);
      }
    }),
    zip: asyncRoute(async (req, res) => {
      try {
        const restored = await services.restoreZipBackup(req.params.id);
        res.json({
          ok: true,
          restoredVersion: restored.restoredVersion,
          safetyBackup: restored.safetyBackup,
          backupConfig: restored.db.backupConfig,
        });
      } catch (error) {
        restoreError(res, error);
      }
    }),
  };
}


/** The ZIP body is parsed after authentication and admission to the shared ZIP gate. */
export function createExternalZipHandlers(services: {
  previewExternal: (buffer: Buffer) => Promise<unknown>;
  restoreExternal: (buffer: Buffer, confirmation: string) => Promise<ZipRestoreResult>;
}) {
  const authorize: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (getZeroPrincipal(res.locals)?.role !== 'admin' || typeof res.locals.zeroPrincipal !== 'string') {
      res.status(403).json({ error: 'ZIP-Import erfordert eine berechtigte Anmeldung.' });
      return;
    }
    if (!isSameOriginRequest(req.get('origin'), req.get('host'), req.protocol)) {
      res.status(403).json({ error: 'ZIP-Import muss von diesem Ursprung stammen.' });
      return;
    }
    if (!req.is('application/zip')) {
      res.status(415).json({ error: 'Eine ZIP-Datei mit Content-Type application/zip ist erforderlich.' });
      return;
    }
    next();
  };

  function handle(apply: boolean): RequestHandler {
    return asyncRoute(async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'ZIP-Datei fehlt.' });
        return;
      }
      try {
        await runWithZeroPrincipal(res.locals.zeroPrincipal, res.locals.zeroRequestIdempotencyKey, async () => {
          if (!apply) {
            res.json(await services.previewExternal(req.body));
            return;
          }
          const restored = await services.restoreExternal(req.body, req.get('x-zero-zip-confirmation') ?? '');
          res.json({
            ok: true,
            restoredVersion: restored.restoredVersion,
            safetyBackup: restored.safetyBackup,
            backupConfig: restored.db.backupConfig,
          });
        });
      } catch (error) {
        restoreError(res, error);
      }
    });
  }

  return { authorize, preview: handle(false), restore: handle(true) };
}
