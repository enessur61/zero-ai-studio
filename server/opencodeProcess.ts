import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

let openCodeChild: ChildProcess | null = null;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const OPEN_CODE_CHILD_ENV_KEYS = ['PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'TERM', 'NO_COLOR'] as const;

/**
 * Do not pass ZERO application secrets or provider credentials to the local
 * OpenCode process. Give it a dedicated home/config area and only runtime
 * essentials plus its own loopback-server password.
 */
export function createOpenCodeChildEnvironment(
  env: NodeJS.ProcessEnv,
  password: string,
  dataHome: string,
): NodeJS.ProcessEnv {
  const childEnv: NodeJS.ProcessEnv = {};
  for (const key of OPEN_CODE_CHILD_ENV_KEYS) {
    const value = env[key];
    if (value) childEnv[key] = value;
  }
  childEnv.HOME = `${dataHome}/home`;
  childEnv.OPENCODE_PASSWORD = password;
  childEnv.OPENCODE_DISABLE_FREE_MODELS = 'false';
  childEnv.XDG_DATA_HOME = dataHome;
  childEnv.XDG_CONFIG_HOME = `${dataHome}/config`;
  return childEnv;
}

/**
 * Starts the OpenCode v2 HTTP server inside the ZERO application container.
 * It binds to loopback only; ZERO's authenticated API is the only public entry.
 * An explicitly configured external HTTPS server takes precedence.
 */
export async function startOpenCodeServer(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ started: boolean; external: boolean }> {
  if (env.ZERO_OPENCODE_ENABLED !== 'true') return { started: false, external: false };
  if (env.ZERO_OPENCODE_SERVER_URL?.trim()) return { started: false, external: true };

  const password = env.ZERO_OPENCODE_SERVER_PASSWORD?.trim();
  if (!password || password.length < 16) {
    console.warn('[ZERO OPENCODE] Disabled: ZERO_OPENCODE_SERVER_PASSWORD must contain at least 16 characters.');
    return { started: false, external: false };
  }

  const dataHome = env.ZERO_DATA_DIR?.trim() || '/app/data';
  await mkdir(dataHome, { recursive: true });
  await mkdir(`${dataHome}/home`, { recursive: true });
  await mkdir(`${dataHome}/config`, { recursive: true });

  let startupError = false;
  const child = spawn('opencode', ['serve', '--hostname', '127.0.0.1', '--port', '4096'], {
    env: createOpenCodeChildEnvironment(env, password, dataHome),
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  openCodeChild = child;
  child.once('error', (error) => {
    startupError = true;
    console.error('[ZERO OPENCODE] Server process failed:', error.message);
    if (openCodeChild === child) openCodeChild = null;
  });
  child.once('exit', (code, signal) => {
    console.warn(`[ZERO OPENCODE] Server exited (code=${code ?? 'null'}, signal=${signal ?? 'none'}).`);
    if (openCodeChild === child) openCodeChild = null;
  });
  process.once('SIGTERM', () => {
    if (!child.killed) child.kill('SIGTERM');
    process.exit(0);
  });
  process.once('SIGINT', () => {
    if (!child.killed) child.kill('SIGTERM');
    process.exit(0);
  });

  const authorization = 'Basic ' + Buffer.from('opencode:' + password).toString('base64');
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (startupError || child.exitCode !== null || child.signalCode !== null) break;
    try {
      const response = await fetch('http://127.0.0.1:4096/api/info', {
        headers: { Authorization: authorization, Accept: 'application/json' },
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        process.env.ZERO_OPENCODE_SERVER_URL = 'http://127.0.0.1:4096';
        console.log('[ZERO OPENCODE] Local OpenCode v2 server ready on loopback.');
        return { started: true, external: false };
      }
    } catch {
      // The service may need a few seconds to initialize its database.
    }
    await wait(1000);
  }

  if (!child.killed) child.kill('SIGTERM');
  console.error('[ZERO OPENCODE] Server did not become ready; ZERO continues without OpenCode and does not use a paid fallback.');
  return { started: false, external: false };
}
