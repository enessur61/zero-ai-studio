import { isDeepStrictEqual } from 'node:util';
import type { DraftStore } from './directorDrafts.ts';
import { ZERO_ADMIN_PRINCIPAL_ID } from './projectIdentity.ts';
import { isDirectorDraftBook, type DirectorDraftBook } from '../src/zero/memory/directorDrafts.ts';

type Destination = Readonly<{ project:string; branch:string; endpoint:string }>;
type Query = (sql:string, values:string[]) => Promise<unknown[]>;

// A separate, owner-only test studio. This port cannot be used for the Studio
// application pool, its schema or production data. Credentials stay in the host.
// Keep the target and session checks on every statement, including writes.
const limitedSession = `
  current_user = session_user AND session_user = 'zero_iphone_drafts' AND current_database() = 'zero_preview'
  AND current_setting('neon.project_id',true) = $1 AND current_setting('neon.branch_id',true) = $2
  AND current_setting('neon.endpoint_id',true) = $3
  AND EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname=session_user AND rolcanlogin AND NOT rolsuper
    AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolinherit)
  AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=session_user::regrole)
  AND NOT EXISTS (SELECT FROM pg_catalog.pg_database WHERE datallowconn
    AND datname NOT IN ('postgres','template1','zero_preview'))
  AND NOT has_database_privilege(current_database(),'CREATE,TEMPORARY')
  AND NOT has_schema_privilege('public','CREATE')
  AND NOT has_schema_privilege('zero_restore_probe','USAGE,CREATE')
  AND NOT has_schema_privilege('zero_director','CREATE')
  AND NOT has_table_privilege('zero_director.draft_shelf','INSERT,DELETE,TRUNCATE,TRIGGER,REFERENCES')
  AND NOT has_column_privilege('zero_director.draft_shelf','shelf','UPDATE')
  AND row_security_active('zero_director.draft_shelf')
  AND EXISTS (SELECT FROM pg_catalog.pg_class WHERE oid='zero_director.draft_shelf'::regclass
    AND relowner='zero_preview_owner'::regrole AND relrowsecurity AND relforcerowsecurity)`;

const fields = "revision::text AS revision, entries::text AS entries";
const read = `SELECT ${fields} FROM zero_director.draft_shelf
  WHERE shelf='iphone' AND ${limitedSession}`;
const write = `UPDATE zero_director.draft_shelf SET revision=revision+1, entries=$5::jsonb
  WHERE shelf='iphone' AND revision=$4::bigint AND ${limitedSession} RETURNING ${fields}`;

function parse(rows:unknown[]):DirectorDraftBook {
  const row = rows[0] as {revision?:unknown;entries?:unknown} | null;
  if (rows.length!==1 || typeof row?.revision !== 'string' || typeof row.entries !== 'string' ||
      !/^(0|[1-9][0-9]{0,15})$/.test(row.revision)) throw Error('Unconfirmed draft session');
  const book={revision:Number(row.revision),entries:JSON.parse(row.entries)};
  if (!isDirectorDraftBook(book)) throw Error('Invalid draft data');
  return book;
}

export function previewDirectorDrafts(db:Destination, query:Query):DraftStore {
  if (![db.project, db.branch, db.endpoint].every(id => typeof id==='string' && /^[a-z0-9-]{4,90}$/.test(id)) ||
      !db.branch.startsWith('br-') || !db.endpoint.startsWith('ep-')) throw Error('Unconfirmed draft target');
  const target = [db.project, db.branch, db.endpoint];
  return {
    location:'neon',
    async read(owner) {
      if (owner !== ZERO_ADMIN_PRINCIPAL_ID) throw Error('Unknown preview principal');
      const book = parse(await query(read, [...target]));
      const revision = book.revision;
      return {book, async commit(next) {
        if (!isDirectorDraftBook(next) || next.revision!==revision+1) throw Error('Invalid draft change');
        const rows=await query(write,[...target,String(revision),JSON.stringify(next.entries)]);
        if (rows.length===0) return false;
        const saved=parse(rows);
        if (saved.revision!==next.revision) throw Error('Unconfirmed draft revision');
        // JSONB rewrites key order. Compare semantic content.
        if (!isDeepStrictEqual(saved.entries,next.entries)) throw Error('Unconfirmed draft content');
        return true;
      }};
    },
  };
}
