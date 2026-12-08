import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directorCastAnchors } from '../src/zero/memory/directorCastAnchors.mjs';
const shot = (ids, imagePrompt) => ({ characterIds: ids, imagePrompt });
const clean = value => value.replace(/^STYLE\.\s*/u, '');
test('latest solo history excludes ensemble, narrator, immediate previous solo and obsolete outfit', () => {
  const shots = [shot(['a'], 'STYLE. Old coat'), shot(['b'], 'STYLE. Red scarf'), shot(['a'], 'STYLE. New jacket'), shot(['a','b'], 'Ensemble'), shot(['narrator'],'Narrator'), shot(['c'],'Previous')];
  assert.deepEqual(directorCastAnchors(shots,900,clean),[{characterId:'a',scene:3,imageDescription:'New jacket'},{characterId:'b',scene:2,imageDescription:'Red scarf'}]);
});
test('no asset addresses, ambiguous casts, or empty descriptions enter context', () => {
  const shots = [shot(['a'],'Black coat'),shot(['a'],'STYLE.'),shot(['b'],'data:image/png;base64,AAA'),shot(['b'],'blob:foo'),shot(['c'],'/api/projects/p/images/x'),shot(['c'],'/assets/images/x.png'),shot(['d'],'https://example.invalid/x'),shot(['a','a'],'Duplicate cast'),shot(['e','f'],'Ensemble')];
  assert.deepEqual(directorCastAnchors(shots,900,clean),[{characterId:'a',scene:1,imageDescription:'Black coat'}]);
});
test('escaped budget, scene count, maximum anchors and deterministic output', () => {
  const shots=Array.from({length:120},(_,i)=>shot(['a'+i], '"\\\u0001😀'.repeat(100)));
  for(const budget of [2,80,120,350,900,4000]) {
    const result=directorCastAnchors(shots,budget,clean);
    assert.ok(JSON.stringify(result).length<=Math.min(budget,900));assert.ok(result.length<=8);
    assert.deepEqual(directorCastAnchors(shots,budget,clean),result);
    for(const entry of result) assert.ok(!/[\uD800-\uDBFF]$/u.test(entry.imageDescription));
  }
  assert.deepEqual(directorCastAnchors([...shots,shots[0]],900,clean),[]);
  assert.deepEqual(directorCastAnchors(shots,NaN,clean),[]);
});
test('do not replace a newer description with an older one on a narrow budget', () => {
  const shots=[shot(['a'],'Old'),shot(['a'],'"\\\u0001'.repeat(80)),shot(['b'],'Previous')];
  assert.deepEqual(directorCastAnchors(shots,62,clean),[]);
});
