import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Coordinates the existing dispatcher, proposal importer and budget ledger.
// Transport remains an explicit connector action; never automatically resend a ticket.
const root = fileURLToPath(new URL('../..', import.meta.url));
const fail = message => { throw new Error(message); };
const hash = text => createHash('sha256').update(text).digest('hex');
const read = (file, max = 256 * 1024) => {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > max) fail('Invalid execution input');
  return readFileSync(file, 'utf8');
};
const run = (tool, ...args) => JSON.parse(execFileSync(process.execPath, [join(root, 'tools/development', tool + '.mjs'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024 }));
const [mode, directory, attempt, ...args] = process.argv.slice(2);
if (!['launch', 'finish'].includes(mode) || !directory || !/^[a-zA-Z0-9_-]{1,80}$/.test(attempt ?? '') || args.length !== (mode === 'launch' ? 2 : 1)) fail('Use cloudExecution.mjs launch <ledger-dir> <attempt> <request> <sha256> or finish <ledger-dir> <attempt> <responses>');
const store = resolve(directory);
if (!lstatSync(store).isDirectory() || realpathSync(store) !== store) fail('Invalid execution directory');
const dir = join(store, 'cloud-attempt-' + attempt);
const requestFile = join(dir, 'request.json'), planFile = join(dir, 'plan.json');
const put = (file, value) => writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
if (mode === 'launch') {
  const [input, reviewedDigest] = args;
  const raw = read(input, 48 * 1024);
  if (hash(raw) !== reviewedDigest) fail('Reviewed disclosure digest mismatch');
  const request = JSON.parse(raw);
  const plan = run('cloudCoding', 'prepare', resolve(input), reviewedDigest);
  const owners = [...new Set(request.tasks.map(t => t.owner))];
  mkdirSync(dir, { mode: 0o700 }); // no second ticket for this attempt ID
  put(requestFile, raw); put(planFile, JSON.stringify(plan));
  // Check dependency readiness against the existing dispatcher before reserving.
  const dispatchFile = join(dir, 'dispatch.json');
  put(dispatchFile, JSON.stringify({ version: 1, base: plan.base, requested: owners, completed: request.completed ?? [], slots: owners.length, contextBytes: request.contextBytes ?? 8 * 1024 * 1024 }));
  const dispatch = run('workflow', 'dispatch', dispatchFile);
  if (dispatch.assignments.length !== owners.length || dispatch.assignments.some(a => !owners.includes(a.id))) fail('Coding owners are not all ready for this wave');
  const reservation = run('cloudBudget', 'reserve', store, attempt, planFile);
  const envelope = { version: 1, base: plan.base, reviewedDigest, attempt, planDigest: reservation.planDigest };
  // The generated function is for the existing authorized Cloudflare connector.
  // Only snippets already present in the reviewed plan cross the boundary.
  const connectorCode = `async () => { const batches=${JSON.stringify(plan.batches.map(({id, body}) => ({id, body})))}; const responses=new Array(batches.length); let next=0; const start=Date.now(); await Promise.all(Array.from({length:${plan.maxParallel}}, async()=>{ while(next<batches.length){const i=next++, b=batches[i], at=Date.now(); try {const r=await cloudflare.request({method:'POST',path:'/accounts/'+accountId+'/ai/run/@cf/qwen/qwen2.5-coder-32b-instruct',body:b.body}); const x=r.result; responses[i]={batchId:b.id,ms:Date.now()-at,response:{success:r.success,result:{id:x.id,model:x.model,choices:x.choices,usage:x.usage}}};}catch{responses[i]={batchId:b.id,ms:Date.now()-at,unknownConsumption:true};}}})); return {...${JSON.stringify(envelope)},elapsedMs:Date.now()-start,responses}; }`;
  console.log(JSON.stringify({ ...envelope, maxParallel: plan.maxParallel, batchCount: plan.batches.length, reservation, connectorCode, networkRequestsStarted: 0, reviewRequired: true }));
} else {
  if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) fail('Invalid attempt directory');
  const raw = read(requestFile, 48 * 1024), plan = JSON.parse(read(planFile, 64 * 1024));
  const planDigest = hash(JSON.stringify(plan));
  const ledger = JSON.parse(read(join(store, 'cloud-neurons.json'), 8 * 1024 * 1024));
  if (ledger.attempts?.find(a => a.id === attempt)?.digest !== planDigest || hash(raw) !== plan.reviewedDigest) fail('Attempt does not match reservation');
  const packet = JSON.parse(read(resolve(args[0])));
  if (packet?.version !== 1 || packet.attempt !== attempt || packet.planDigest !== planDigest || packet.base !== plan.base || packet.reviewedDigest !== plan.reviewedDigest || !Array.isArray(packet.responses)) fail('Response does not match reserved attempt');
  const ids = new Set();
  for (const item of packet.responses) {
    if (!plan.batches.some(b => b.id === item?.batchId) || ids.has(item.batchId)) fail('Duplicate or unknown response batch');
    ids.add(item.batchId);
  }
  // Settle all known usage first, including invalid or truncated code output.
  // Persist the receipts for idempotent finish/reconciliation across restarts.
  const unknown = [];
  for (const batch of plan.batches) {
    const item = packet.responses.find(r => r.batchId === batch.id);
    if (!item?.response) { unknown.push(batch.id); continue; }
    const file = join(dir, 'receipt-' + batch.id + '-' + hash(JSON.stringify(item.response)) + '.json');
    try { put(file, JSON.stringify(item.response)); } catch (error) { if (error.code !== 'EEXIST' || read(file) !== JSON.stringify(item.response)) throw error; }
    try { run('cloudBudget', 'settle', store, attempt, batch.id, file); } catch { unknown.push(batch.id); }
  }
  if (unknown.length) fail('Unknown consumption or conflicting settlement; no patch: ' + unknown.join(','));
  const result = run('cloudCoding', 'import', requestFile, plan.reviewedDigest, resolve(args[0]));
  console.log(JSON.stringify({ ...result, attempt, planDigest, budget: run('cloudBudget', 'status', store), automaticApply: false }));
}
