import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import type { Pool } from 'pg';

// The function's process directory belongs to the provider. Package the reviewed
// studio sources next to index.mjs and never traverse the runtime or its config.
export function studioSourceRoot(normalRoot: string): string {
  return process.env.ZERO_NEON_FUNCTION === '1'
    ? fileURLToPath(new URL('./studio/', import.meta.url))
    : normalRoot;
}

type Index = Record<string,{digest:string;size:number}>;
type Row = { digest: string; packed: Buffer };

// Only names and lengths from the immutable deployment control the archive.
// The database holds compressed, content-addressed source bytes. Never execute
// these files, and never cache project data alongside the source cache.
export async function readReleaseFiles(index: Index, pool: Pick<Pool,'query'>) {
  const targets = Object.entries(index);
  const digests = new Set<string>();
  let total = 0;
  for (const [name, entry] of targets) {
    if (!/^[\w.\/-]+$/.test(name) || name.split('/').some(s=>!s || s === '..' || s === '.') ||
        /^(data|media|exports|node_modules)\//i.test(name) || !/^[0-9a-f]{64}$/.test(entry.digest) ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > 2 * 1024 ** 2 ||
        (total += entry.size) > 40 * 1024 ** 2) throw new Error('Ungültiger Studio-Dateikatalog.');
    digests.add(entry.digest);
  }
  for (const name of ['App.tsx','server.ts','package.json','index.html']) {
    if (!Object.hasOwn(index,name)) throw new Error('Unvollständiger Studio-Dateikatalog.');
  }
  const {rows} = await pool.query<Row>(
    'SELECT digest,packed FROM zero_owner_security.release_files WHERE digest=ANY($1::text[])', [[...digests]]);
  const blobs = new Map(rows.map(row=>[row.digest,row.packed]));
  const result:Record<string,Buffer> = Object.create(null);
  for (const [name,{digest,size}] of targets) {
    const stored = blobs.get(digest);
    if (!stored || createHash('sha256').update(stored).digest('hex') !== digest) {
      throw new Error('Studio-Datei fehlt oder wurde verändert.');
    }
    const content = inflateRawSync(stored,{maxOutputLength:Math.max(size,1)});
    if (content.length !== size) throw new Error('Unerwartete Größe einer Studio-Datei.');
    result[name] = content;
  }
  return result;
}

let source: Promise<Record<string,Buffer>> | undefined;
export function studioReleaseFiles(pool: Pool): Promise<Record<string,Buffer>> {
  source ??= readFile(new URL('./release.json',import.meta.url),'utf8')
    .then(text=>readReleaseFiles(JSON.parse(text),pool))
    .catch(error=>{ source=undefined; throw error; });
  return source;
}
