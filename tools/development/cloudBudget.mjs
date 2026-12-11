import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Local shared ledger; Workers Free remains the provider-side hard cost limit.
// A reservation is an estimated allowance, not proof of remaining account quota.
const MODEL = '@cf/qwen/qwen2.5-coder-32b-instruct';
const fail = message => { throw new Error(message); };
const int = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const read = (file, max) => {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > max) fail('Invalid ledger input');
  return JSON.parse(readFileSync(file, 'utf8'));
};
const [mode, directory, ...args] = process.argv.slice(2);
if (!directory || !['init', 'reserve', 'settle', 'status'].includes(mode)) fail('Use cloudBudget.mjs init|reserve|settle|status <shared-directory> ...');
const root = resolve(directory);
if (!lstatSync(root).isDirectory() || realpathSync(root) !== root) fail('Invalid ledger directory');
const path = join(root, 'cloud-neurons.json'), lock = join(root, 'cloud-neurons.lock');
const day = new Date().toISOString().slice(0, 10);
const attemptOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
const responseOK = id => typeof id === 'string' && /^[\w.-]{1,160}$/.test(id);
const units = neurons => Math.ceil(neurons * 1000);
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
mkdirSync(lock, { mode: 0o700 });
try {
  let ledger;
  if (mode === 'init') {
    const cap = Number(args[0]);
    if (args.length !== 1 || !int(cap, 1, 10000) || existsSync(path)) fail('Invalid daily limit or ledger already exists');
    ledger = { version: 1, cap: units(cap), lastDay: day, attempts: [] };
  } else {
    ledger = read(path, 8 * 1024 * 1024);
    if (ledger?.version !== 1 || !int(ledger.cap, 1000, 10000000) || !Array.isArray(ledger.attempts) || ledger.attempts.length > 20000 || !/^\d{4}-\d{2}-\d{2}$/.test(ledger.lastDay) || day < ledger.lastDay) fail('Invalid ledger or clock rollback');
    const attempts = new Set(), responses = new Set();
    for (const a of ledger.attempts) {
      if (!attemptOK(a?.id) || attempts.has(a.id) || !hex(a.digest) || !/^\d{4}-\d{2}-\d{2}$/.test(a.day) || a.day > ledger.lastDay || !Array.isArray(a.batches) || !int(a.batches.length, 1, 8)) fail('Invalid ledger attempt');
      attempts.add(a.id);
      const ids = new Set();
      for (const b of a.batches) {
        if (!/^b[1-8]$/.test(b?.id) || ids.has(b.id) || !int(b.reserve, 1000, 1000000) || (b.actual !== null && (!int(b.actual, 0, 10000000) || !responseOK(b.responseId) || responses.has(b.responseId) || !/^\d{4}-\d{2}-\d{2}$/.test(b.settledDay) || b.settledDay < a.day || b.settledDay > ledger.lastDay)) || (b.actual === null && (b.responseId !== null || b.settledDay !== null))) fail('Invalid ledger batch');
        ids.add(b.id); if (b.responseId !== null) responses.add(b.responseId);
      }
    }
  }
  const totals = () => {
    let used = 0, pending = 0;
    for (const a of ledger.attempts) for (const b of a.batches) {
      if (b.actual === null) pending += b.reserve; // unresolved attempts survive midnight
      else if (a.day === day || b.settledDay === day) used += b.actual;
    }
    return { day, dailyLimit: ledger.cap / 1000, reported: used / 1000, reserved: pending / 1000, remaining: Math.max(0, ledger.cap - used - pending) / 1000, overBudget: used + pending > ledger.cap, accountQuotaVerified: false };
  };
  let result;
  if (mode === 'reserve') {
    const [id, file] = args;
    if (args.length !== 2 || !attemptOK(id) || ledger.attempts.some(a => a.id === id) || ledger.attempts.length >= 20000) fail('Duplicate or invalid attempt');
    const p = read(file, 64 * 1024);
    if (p?.version !== 1 || p.model !== MODEL || !hex(p.reviewedDigest) || !/^[a-f0-9]{40,64}$/.test(p.base) || !Array.isArray(p.batches) || !int(p.batches.length, 1, 8) || !int(p.reserved, 1, 1000) || !int(p.budget, p.reserved, 1000) || !int(p.maxParallel, 1, Math.min(4, p.batches.length)) || p.networkRequestsStarted !== 0 || p.accountQuotaVerified !== false) fail('Invalid prepared plan');
    const ids = new Set();
    const batches = p.batches.map(b => {
      if (!/^b[1-8]$/.test(b?.id) || ids.has(b.id) || !int(b.reserve, 1, 1000)) fail('Invalid prepared batch');
      ids.add(b.id); return { id: b.id, reserve: units(b.reserve), actual: null, responseId: null, settledDay: null };
    });
    if (batches.reduce((n, b) => n + b.reserve, 0) !== units(p.reserved) || p.reserved > totals().remaining) fail('Daily local Neuron allowance exhausted');
    ledger.attempts.push({ id, day, digest: sha(p), batches });
    result = { attempt: id, planDigest: sha(p), maxParallel: p.maxParallel, dispatchAuthorizedByLedger: true };
  } else if (mode === 'settle') {
    const [id, batchId, file] = args;
    const batch = ledger.attempts.find(a => a.id === id)?.batches.find(b => b.id === batchId);
    if (args.length !== 3 || !batch) fail('Unknown reserved batch');
    const response = read(file, 64 * 1024);
    const r = response?.result, usage = r?.usage;
    // Account for billed usage even if output is incomplete or fails patch import.
    if (response.success !== true || r?.model !== MODEL || !responseOK(r.id) || !Number.isFinite(usage?.neurons) || usage.neurons < 0 || usage.neurons > 10000) fail('Unknown consumption; reservation retained');
    const actual = units(usage.neurons);
    if (batch.actual !== null) {
      if (batch.actual !== actual || batch.responseId !== r.id) fail('Conflicting settlement');
      result = { attempt: id, batchId, alreadySettled: true };
    } else {
      if (ledger.attempts.some(a => a.batches.some(b => b.responseId === r.id))) fail('Duplicate provider response');
      batch.actual = actual; batch.responseId = r.id; batch.settledDay = day;
      result = { attempt: id, batchId, alreadySettled: false, exceededReservation: actual > batch.reserve };
    }
  } else if (mode === 'status') {
    if (args.length) fail('Unexpected status arguments');
  }
  if (mode !== 'status') {
    ledger.lastDay = day;
    const temp = join(root, `.cloud-neurons.${process.pid}.json`);
    writeFileSync(temp, JSON.stringify(ledger) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  }
  console.log(JSON.stringify({ ...result, ...totals() }));
} finally { rmdirSync(lock); }
