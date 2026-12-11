import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative as relativePath, sep } from 'node:path';

export function hashDevelopmentEnvironment(root, environment = process.env) {
  const hash = createHash('sha256');
  for (const name of Object.keys(environment).sort()) {
    if (name !== 'ZERO_DEV_REUSE') hash.update(JSON.stringify([name, environment[name]]));
  }
  // These files may be Git-ignored yet change the effective Vite or test configuration.
  const entries = readdirSync(root).filter(name => /^\.env(?:\.|$)|^\.npmrc$/.test(name)).sort();
  for (const name of entries) {
    const path = join(root, name);
    if (!lstatSync(path).isFile()) return null;
    hash.update(JSON.stringify(name)).update(createHash('sha256').update(readFileSync(path)).digest());
  }

  // Include installed dependency metadata as well as npm's installed lockfile.
  // Normal writes/replacements update ctime even when mtime is restored.
  const modules = join(root, 'node_modules');
  if (!lstatSync(modules).isDirectory()) return null;
  const installedRoot = realpathSync(modules);
  const excluded = new Set(['.cache', '.vite', '.vite-temp']);
  function addInstalledTree(directory, prefix = '') {
    for (const name of readdirSync(directory).sort()) {
      if (prefix === '' && excluded.has(name)) continue;
      const path = join(directory, name);
      const relative = prefix + name;
      const stat = lstatSync(path, { bigint: true });
      if (stat.isDirectory()) {
        if (!addInstalledTree(path, relative + '/')) return false;
      }
      else if (stat.isSymbolicLink()) {
        const target = readlinkSync(path);
        // npm binaries resolve inside node_modules; linked external sources need a fresh run.
        if (isAbsolute(target) || (prefix !== '.bin/' && target.startsWith('..'))) return false;
        let resolved;
        try { resolved = relativePath(installedRoot, realpathSync(path)); } catch { return false; }
        if (!resolved || isAbsolute(resolved) || resolved.split(sep)[0] === '..' || excluded.has(resolved.split(sep)[0])) return false;
        // Include the resolved destination: an intermediate symlink in an
        // excluded tree can change without touching this link or its targets.
        hash.update(JSON.stringify([relative, target, resolved, String(stat.ctimeNs)]));
      } else if (stat.isFile()) {
        hash.update(JSON.stringify([relative, String(stat.ino), String(stat.size), String(stat.ctimeNs), String(stat.mtimeNs)]));
      } else return false;
    }
    return true;
  }
  return addInstalledTree(modules) ? hash.digest() : null;
}
