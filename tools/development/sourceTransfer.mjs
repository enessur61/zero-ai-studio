import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// A connector can provide pinned tree metadata and only the missing blobs.
// This creates a partial source snapshot, never a Git checkout or test evidence.
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const safePath = value => typeof value === 'string' && /^[\w./-]{1,240}$/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
const fail = message => { throw new Error(message); };
const limit = 32 * 1024 * 1024;
function json(path, max) {
  if (!lstatSync(path).isFile() || lstatSync(path).size > max) fail('Invalid transfer input');
  return JSON.parse(readFileSync(path, 'utf8'));
}
function manifest(path) {
  const value = json(path, 1024 * 1024);
  if (value?.version !== 1 || !sha(value.base) || !Array.isArray(value.files) || !value.files.length || value.files.length > 1000) fail('Invalid pinned manifest');
  const paths = new Set(), sizes = new Map();
  let total = 0;
  for (const f of value.files) {
    if (!safePath(f?.path) || !sha(f.sha) || !['100644', '100755'].includes(f.mode) || !Number.isSafeInteger(f.size) || f.size < 0 || f.size > 2 * 1024 * 1024 || paths.has(f.path) || (sizes.has(f.sha) && sizes.get(f.sha) !== f.size)) fail('Invalid manifest entry');
    paths.add(f.path); sizes.set(f.sha, f.size); total += f.size;
  }
  if (total > limit || [...paths].some(path => path.split('/').slice(0, -1).some((_, i, parts) => paths.has(parts.slice(0, i + 1).join('/'))))) fail('Manifest size or path conflict');
  return { ...value, sizes, total };
}
function matches(f, data) {
  return data.length === f.size && createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex') === f.sha;
}
function verifiedFile(path, f) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size !== f.size || realpathSync(path) !== path) return;
    const data = readFileSync(path);
    if (matches(f, data)) return data;
  } catch { /* Missing, stale or inaccessible source is not reusable. */ }
}
function cached(m, roots, blobCache) {
  const blobs = new Map();
  const directories = roots.map(root => realpathSync(root));
  for (const f of m.files) {
    if (blobs.has(f.sha)) continue;
    if (blobCache) {
      const data = verifiedFile(join(blobCache, f.sha), f);
      if (data) { blobs.set(f.sha, data); continue; }
    }
    for (const root of directories) {
      const data = verifiedFile(join(root, f.path), f);
      if (data) { blobs.set(f.sha, data); break; }
    }
  }
  return blobs;
}
function plan(m, blobs) {
  const seen = new Set();
  const missing = m.files.filter(f => !blobs.has(f.sha) && !seen.has(f.sha) && seen.add(f.sha));
  return { base: m.base, files: m.files.length, totalBytes: m.total, reusedFiles: m.files.filter(f => blobs.has(f.sha)).length, missing, missingBytes: missing.reduce((sum, f) => sum + f.size, 0), fullCheckout: false };
}
const [mode, manifestPath, ...args] = process.argv.slice(2);
if (!manifestPath || !['plan', 'hydrate'].includes(mode) || (mode === 'hydrate' && args.length < 2)) fail('Use sourceTransfer.mjs plan <manifest> [cache...] or hydrate <manifest> <packet> <new-directory> [cache...]');
const m = manifest(manifestPath);
const [packetPath, destination, ...cacheRoots] = mode === 'hydrate' ? args : [];
const roots = mode === 'plan' ? args : cacheRoots;
let blobCache;
const flag = roots.indexOf('--blob-cache');
if (flag !== -1) {
  const path = roots[flag + 1];
  if (!path || path.startsWith('--') || roots.lastIndexOf('--blob-cache') !== flag) fail('Invalid blob cache argument');
  blobCache = resolve(path);
  if (!lstatSync(blobCache).isDirectory() || realpathSync(blobCache) !== blobCache) fail('Invalid blob cache directory');
  roots.splice(flag, 2);
}
const blobs = cached(m, roots, blobCache);
const summary = plan(m, blobs);
if (mode === 'plan') console.log(JSON.stringify(summary));
else {
  const packet = json(packetPath, 48 * 1024 * 1024);
  if (packet?.version !== 1 || packet.base !== m.base || !packet.blobs || typeof packet.blobs !== 'object' || Array.isArray(packet.blobs)) fail('Packet does not match pinned base');
  for (const [key, encoded] of Object.entries(packet.blobs)) {
    if (!m.sizes.has(key) || typeof encoded !== 'string') fail('Unexpected packet blob');
    const data = Buffer.from(encoded, 'base64');
    if (data.toString('base64') !== encoded || !matches({ sha: key, size: m.sizes.get(key) }, data)) fail('Blob integrity mismatch');
    blobs.set(key, data);
  }
  if (m.files.some(f => !blobs.has(f.sha))) fail('Incomplete transfer; no snapshot created');
  const output = resolve(destination);
  // Refuse existing directories, even empty ones, and linked destination parents.
  if (realpathSync(dirname(output)) !== dirname(output)) fail('Linked destination parent');
  mkdirSync(output, { mode: 0o700 });
  for (const f of m.files) {
    const path = join(output, f.path);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, blobs.get(f.sha), { flag: 'wx', mode: f.mode === '100755' ? 0o700 : 0o600 });
  }
  // Populate only after the complete packet and snapshot have been verified.
  // An existing corrupt entry is reported, not overwritten or followed.
  let cachedBlobs = 0, cacheConflicts = 0;
  if (blobCache) for (const [key, data] of blobs) {
    const path = join(blobCache, key);
    try { writeFileSync(path, data, { flag: 'wx', mode: 0o600 }); cachedBlobs++; }
    catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      if (!verifiedFile(path, { sha: key, size: data.length })) cacheConflicts++;
    }
  }
  console.log(JSON.stringify({ ...summary, ...(blobCache && { cachedBlobs, cacheConflicts }), hydratedFiles: m.files.length, packetBlobs: Object.keys(packet.blobs).length, fullCheckout: false, testsVerified: false }));
}
