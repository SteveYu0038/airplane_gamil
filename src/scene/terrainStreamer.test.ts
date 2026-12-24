import test from 'node:test';
import assert from 'node:assert/strict';
import { LANDCOVER } from '../sim/terrainData';
import { isShore } from './terrainStreamer';

test('沙灘與海床依高度與分類決定：沿海低窪的農地、市街與樹林不是沙灘', () => {
  for (const cover of [LANDCOVER.farmland, LANDCOVER.urban, LANDCOVER.forest]) {
    assert.equal(isShore(0.6, cover), false, `分類 ${cover}`);
    assert.equal(isShore(0.1, cover), true, '貼近海平面仍是灘地');
  }
  for (const cover of [LANDCOVER.beach, LANDCOVER.sea, LANDCOVER.coastal]) assert.equal(isShore(0.6, cover), true, `分類 ${cover}`);
  assert.equal(isShore(1, LANDCOVER.beach), false);
});
