import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeSeriesForProject, ownsSeries, ownsSeriesProjectLinks } from '../server/continuityOwnership.ts';
import type { ContinuitySeries } from '../src/types/continuity.ts';
const series: ContinuitySeries = {id:'s',ownerId:'a',title:'',logline:'',genre:'',bible:'',projectIds:['p'],createdAt:'',updatedAt:''};
const projects=[{id:'p',ownerId:'a'},{id:'q',ownerId:'b'}];
test('owner with owned project',()=>assert.equal(ownsSeries(series,projects,'a',[series]),true));
test('foreign principal',()=>assert.equal(ownsSeries(series,projects,'b',[series]),false));
test('legacy series cannot be claimed by project link',()=>{const item={...series,ownerId:undefined};assert.equal(ownsSeries(item,projects,'a',[item]),false);});
test('mixed project ownership fails closed',()=>{const item={...series,projectIds:['p','q']};assert.equal(ownsSeries(item,projects,'a',[item]),false);});
test('missing project fails closed',()=>assert.equal(ownsSeries(series,[],'a',[series]),false));
test('empty principal denied',()=>{const item={...series,ownerId:''};assert.equal(ownsSeries(item,projects,'',[item]),false);});
test('new empty series belongs to creator',()=>{const item={...series,projectIds:[]};assert.equal(ownsSeries(item,projects,'a',[item]),true);});

test('ambiguous project identity never authorizes a series link', () => {
  assert.equal(ownsSeries(series, [...projects, {id:'p',ownerId:'b'}], 'a', [series]), false);
  assert.equal(ownsSeries(series, [...projects, {id:'p',ownerId:'a'}], 'a', [series]), false);
});
test('series identity cannot authorize another series with the same id', () => {
  assert.equal(ownsSeries(series, projects, 'a', [series, {...series,ownerId:'b',projectIds:['q']}]), false);
  assert.equal(ownsSeries(series, projects, 'a', [series, {...series}]), false);
});

test('linked invalid series is blocked rather than silently treated as a standalone film', () => {
  assert.deepEqual(activeSeriesForProject([],projects,'a','p'),{status:'standalone'});
  assert.deepEqual(activeSeriesForProject([series],projects,'a','p'),{status:'linked',series});
  assert.deepEqual(activeSeriesForProject([series,{...series,id:'s2'}],projects,'a','p'),{status:'blocked'});
  assert.deepEqual(activeSeriesForProject([series,{...series,archivedAt:'2026-01-01'}],projects,'a','p'),{status:'blocked'});
  assert.deepEqual(activeSeriesForProject([series],[...projects,{id:'p',ownerId:'b'}],'a','p'),{status:'blocked'});
  assert.equal(ownsSeriesProjectLinks(['p'],projects,'a'),true);
  assert.equal(ownsSeriesProjectLinks(['p'],[...projects,{id:'p',ownerId:'b'}],'a'),false);
});
