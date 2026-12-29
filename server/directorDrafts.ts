import type { RequestHandler } from 'express';
import { asyncRoute } from './asyncRoute.ts';
import { getZeroPrincipal } from './projectIdentity.ts';
import { isSameOriginRequest } from './zeroCostGuard.ts';
import { PersistentStateConflictError } from './persistenceErrors.ts';
import {
  changeDirectorDrafts, emptyDirectorDrafts, isDirectorDraftBook, isDirectorDraftInput, isExampleContinuation, parseDraftOperation,
  type ExampleContinuation,
  type DirectorDraftBook, type DirectorDraftInput, type DraftLocation,
} from '../src/zero/memory/directorDrafts.ts';
import type { ZeroDatabase } from './store.ts';

export interface DraftStore {
  readonly location: DraftLocation;
  // An optional read-only example exported from the isolated developer shelf.
  readonly neonExample?: DirectorDraftInput;
  readonly exampleVideoBytes?: number;
  readonly continuation?: ExampleContinuation;
  read(owner: string): Promise<{
    book: DirectorDraftBook;
    // The store must atomically match the version read above, including the first write.
    commit: (next: DirectorDraftBook) => Promise<boolean>;
  }>;
}

type StudioPorts = {
  load: () => Promise<ZeroDatabase>;
  save: (db:ZeroDatabase, opts?:{expectedRevision:number}) => Promise<void>;
  revision: (db:ZeroDatabase) => number;
};

// Keep the standard Studio deployment on its existing authenticated app state,
// including the original PostgreSQL transaction lock and optimistic revision check.
export function studioDraftStore(ports:StudioPorts): DraftStore {
  return {
    location:'studio',
    async read(owner) {
      const current = await ports.load();
      const saved = current.directorDrafts;
      if (saved !== undefined && (!saved || typeof saved !== 'object' || Array.isArray(saved))) {
        throw new Error('Invalid draft index');
      }
      const book = saved && Object.hasOwn(saved,owner) ? saved[owner] : emptyDirectorDrafts();
      const revision = ports.revision(current);
      return {
        book,
        async commit(next) {
          const db = {...current,directorDrafts:{...saved,[owner]:next}};
          try {
            await ports.save(db, {expectedRevision:revision});
            return true;
          } catch (error) {
            if (error instanceof PersistentStateConflictError) return false;
            throw error;
          }
        },
      };
    },
  };
}

export function createDirectorDraftHandler(
  store: DraftStore,
  // The personal preview uses a separate owner-only origin guard before reaching this route.
  externalOrigin?: string,
): RequestHandler {
  return asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control','private, no-store');
    const principal = getZeroPrincipal(res.locals);
    if (!principal) return res.status(401).json({error:'Bitte melde dich erneut an.'});
    const write = req.method === 'PUT';
    if (!write && req.method !== 'GET') return res.status(405).end();
    if (write && !(externalOrigin ? req.get('origin') === externalOrigin :
        isSameOriginRequest(req.get('origin'),req.get('host'),req.protocol))) {
      return res.status(403).json({error:'Öffne den Film Director über das Studio.'});
    }
    const operation = write && req.is('application/json') ? parseDraftOperation(req.body) : null;
    if (write && !operation) return res.status(400).json({error:'Bitte prüfe die Eingaben für den Entwurf.'});
    if (write && req.get('x-zero-drafts') !== store.location) {
      return res.status(409).json({error:'Der Speicher hat sich geändert. Aktualisiere die Liste.'});
    }
    const conflict = () => res.status(409).json({
      error:'Der Stand hat sich geändert. Aktualisiere die Liste und prüfe sie vor dem Speichern.',
    });
    try {
      const {book,commit} = await store.read(principal.id);
      if (!isDirectorDraftBook(book)) throw new Error('Unreadable draft shelf');
      const neonExample = isDirectorDraftInput(store.neonExample) ? store.neonExample : undefined;
      const size = store.exampleVideoBytes;
      const exampleVideoBytes = neonExample && typeof size==='number' && Number.isSafeInteger(size) &&
        size>0 && size<20_000_000 ? size : undefined;
      const continuation = store.location==='test' && exampleVideoBytes && isExampleContinuation(store.continuation)
        ? store.continuation : undefined;
      const details = { location:store.location,neonExample,exampleVideoBytes,continuation };
      if (!operation) return res.json({...details,book});
      const result = changeDirectorDrafts(book,operation,new Date().toISOString());
      if (result.status === 'conflict') return conflict();
      if (result.status === 'full') return res.status(422).json({
        error:'Alle Plätze sind belegt. Entferne zuerst einen nicht mehr benötigten Entwurf.',
      });
      if (result.status === 'changed' && !await commit(result.book)) return conflict();
      return res.json({...details,book:result.book});
    } catch {
      return res.status(503).json({
        error:'Der Speicher antwortet nicht eindeutig. Deine Eingabe bleibt im Formular. Prüfe die Liste erneut.',
      });
    }
  });
}
