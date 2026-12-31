import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import worker from './worker.mjs';

// Offline fixtures only. No account data, provider calls, real tokens or jobs.
const site = 'https://app.test.workers.dev';
const issuer = 'https://fixture.cloudflareaccess.com';
const backend = 'https://br-test-zerostudio.compute.c-2.eu-central-1.aws.neon.tech';
const env = {
  STUDIO_ORIGIN:site, STUDIO_BACKEND:backend, ACCESS_ISSUER:issuer, OWNER_EMAIL:'owner@example.invalid',
  ACCESS_AUDIENCE:randomBytes(32).toString('hex'), ZERO_ORIGIN_KEY:randomBytes(40).toString('hex'),
};
const {publicKey, privateKey} = await generateKeyPair('RS256');
const kid = 'test-fixture';
const jwk = {...await exportJWK(publicKey),kid,alg:'RS256'};
function token(change={}) {
  const now = Math.floor(Date.now()/1000);
  return new SignJWT({
    type:'app',email:env.OWNER_EMAIL,sub:'one',iss:issuer,aud:[env.ACCESS_AUDIENCE],
    iat:now,exp:now+120,...change,
  }).setProtectedHeader({alg:'RS256',kid}).sign(privateKey);
}
function connect(t,respond) {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if (String(url)===issuer+'/cdn-cgi/access/certs') return Response.json({keys:[jwk]});
    calls.push({url,init});
    return respond?.() ?? Response.json({ok:true});
  });
  return calls;
}
async function request(path,auth,options={},settings=env) {
  const headers = new Headers(options.headers);
  if (auth) headers.set('cf-access-jwt-assertion',auth);
  return worker.fetch(new Request(site+path,{...options,headers}),settings);
}
test('Only Access application tokens for the signed-in owner can reach the private origin',async t=>{
  const calls = connect(t);
  const path = '/api/auth/status';
  for (const change of [{email:'other@example.invalid'},{aud:['other']},{iss:'https://example.invalid'},
    {type:'org'},{exp:1},{sub:undefined},{iat:undefined}]) {
    assert.equal((await request(path,await token(change))).status,401);
  }
  assert.equal((await request(path)).status,401);
  const good = await token();
  assert.equal((await request('/film/',good)).status,404);
  assert.equal((await request(path,good,{method:'POST'})).status,403);
  assert.equal((await request(path,good,{method:'POST',headers:{origin:'https://other.invalid'}})).status,403);
  assert.equal((await request(path,good,{headers:{upgrade:'websocket'}})).status,403);
  assert.equal((await request(path,good,{},{...env,ZERO_ORIGIN_KEY:undefined})).status,503);
  assert.equal((await request(path,good,{},{...env,STUDIO_BACKEND:'https://example.invalid'})).status,503);
  assert.equal(calls.length,0);
});
test('Worker passes studio headers, suppresses cookies and private identity, and disables caching',async t=>{
  const calls = connect(t,()=>new Response('ok',{headers:{
    'set-cookie':'none=unused','content-type':'text/plain','access-control-allow-origin':'*',
    'cache-control':'public','x-zero-origin':'unused',
  }}));
  const result = await request('/api/test?tab=1',await token(),{method:'POST',body:'{}',headers:{
    origin:site,'content-type':'application/json','idempotency-key':'test',cookie:'private=unused',
    authorization:'unused','x-zero-origin':'unused','x-user':'unused',
  }});
  assert.equal(await result.text(),'ok');
  assert.equal(result.headers.get('cache-control'),'private, no-store');
  for(const key of ['access-control-allow-origin','set-cookie','x-zero-origin']) assert.equal(result.headers.get(key),null);
  assert.equal(calls.length,1);
  const [{url,init}] = calls;
  assert.equal(url,backend+'/api/test?tab=1');
  assert.equal(init.redirect,'manual');
  assert.equal(init.cache,'no-store');
  assert.equal(init.headers.get('x-zero-origin'),env.ZERO_ORIGIN_KEY);
  assert.equal(init.headers.get('idempotency-key'),'test');
  for(const key of ['cookie','authorization','cf-access-jwt-assertion','x-user']) assert.equal(init.headers.get(key),null);
  assert.equal(await new Response(init.body).text(),'{}');
});
test('Origin redirects are never followed and private upload requests require a real upgrade',async t=>{
  const calls = connect(t,()=>Response.redirect('https://other.invalid/'));
  const good = await token();
  const first = await request('/api/ping',good);
  assert.equal(first.status,502);
  assert.equal(first.headers.get('location'),null);
  const second = await request('/api/projects/p/scenes/s/video',good,{headers:{origin:site,upgrade:'websocket'}});
  assert.equal(second.status,502);
  assert.equal(calls.length,2);
  assert.equal(calls[1].init.headers.get('upgrade'),'websocket');
});
