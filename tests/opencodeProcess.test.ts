import assert from 'node:assert/strict';
import { createOpenCodeChildEnvironment } from '../server/opencodeProcess.ts';

const childEnv = createOpenCodeChildEnvironment({
  PATH: '/usr/local/bin:/usr/bin',
  HOME: '/root',
  TMPDIR: '/tmp',
  LANG: 'C.UTF-8',
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://zero:secret@db/zero',
  ZERO_SESSION_SECRET: 'session-secret',
  ZERO_ADMIN_PASSWORD: 'admin-secret',
  GEMINI_API_KEY: 'gemini-secret',
  CLOUDFLARE_API_TOKEN: 'cloudflare-secret',
  OPENAI_API_KEY: 'openai-secret',
}, 'open-code-child-password-123456', '/app/data');

assert.equal(childEnv.PATH, '/usr/local/bin:/usr/bin');
assert.equal(childEnv.TMPDIR, '/tmp');
assert.equal(childEnv.LANG, 'C.UTF-8');
assert.equal(childEnv.HOME, '/app/data/home');
assert.equal(childEnv.XDG_DATA_HOME, '/app/data');
assert.equal(childEnv.XDG_CONFIG_HOME, '/app/data/config');
assert.equal(childEnv.OPENCODE_PASSWORD, 'open-code-child-password-123456');
assert.equal(childEnv.OPENCODE_DISABLE_FREE_MODELS, 'false');

for (const secretName of [
  'DATABASE_URL',
  'ZERO_SESSION_SECRET',
  'ZERO_ADMIN_PASSWORD',
  'GEMINI_API_KEY',
  'CLOUDFLARE_API_TOKEN',
  'OPENAI_API_KEY',
  'NODE_ENV',
]) {
  assert.equal(childEnv[secretName], undefined, `OpenCode child must not inherit ${secretName}`);
}

assert.deepEqual(
  Object.keys(childEnv).sort(),
  [
    'HOME',
    'LANG',
    'OPENCODE_DISABLE_FREE_MODELS',
    'OPENCODE_PASSWORD',
    'PATH',
    'TMPDIR',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
  ].sort(),
);

console.log('OpenCode child process environment isolation tests passed.');
