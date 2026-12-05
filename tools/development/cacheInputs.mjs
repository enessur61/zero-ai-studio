import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';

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
  function addInstalledTree(directory, prefix = '') {
    for (const name of readdirSync(directory).sort()) {
      if (prefix === '' && ['.cache', '.vite', '.vite-temp'].includes(name)) continue;
      const path = join(directory, name);
      const relative = prefix + name;
      const stat = lstatSync(path, { bigint: true });
      if (stat.isDirectory()) addInstalledTree(path, relative + '/');
      else if (stat.isSymbolicLink()) {
        const target = readlinkSync(path);
        // npm binaries resolve inside node_modules; linked external sources need a fresh run.
        if (target.startsWith('/') || (prefix !== '.bin/' && target.startsWith('..'))) return false;
        hash.update(JSON.stringify([relative, target, String(stat.ctimeNs)]));
      } else if (stat.isFile()) {
        hash.update(JSON.stringify([relative, String(stat.ino), String(stat.size), String(stat.ctimeNs), String(stat.mtimeNs)]));
      } else return false;
    }
    return true;
  }
  return addInstalledTree(modules) ? hash.digest() : null;
}
