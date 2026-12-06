import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function probeCpuMp4Toolchain(): Promise<boolean> {
  const [encoders] = await Promise.all([
    run('ffmpeg', ['-hide_banner', '-encoders'], { timeout: 5000, maxBuffer: 512 * 1024 }),
    run('ffprobe', ['-version'], { timeout: 5000, maxBuffer: 64 * 1024 }),
  ]);
  return /\blibx264\b/.test(encoders.stdout) && /\baac\s/.test(encoders.stdout);
}

/** Share only simultaneous checks; never persist stale readiness or run a
 * tool when the existing deployment opt-in is absent. */
export function createCpuMp4Availability(
  enabled: () => boolean,
  probe: () => Promise<boolean> = probeCpuMp4Toolchain,
): () => Promise<boolean> {
  let pending: Promise<boolean> | undefined;
  return async () => {
    if (!enabled()) return false;
    if (!pending) {
      pending = Promise.resolve().then(() => enabled() ? probe() : false)
        .then(result => result === true, () => false)
        .finally(() => { pending = undefined; });
    }
    const ready = await pending;
    return enabled() && ready;
  };
}

export const cpuMp4Available = createCpuMp4Availability(() => process.env.ZERO_CPU_MP4_EXPORT === '1');
