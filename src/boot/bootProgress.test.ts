import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFraction, finishBoot, isChunkLoadError, reportBoot, resetBootForTesting } from './bootProgress';

test('進度依權重累加且不會倒退', () => {
  resetBootForTesting();
  assert.equal(bootFraction(), 0);
  reportBoot('code', 1);
  assert.ok(Math.abs(bootFraction() - 0.15) < 1e-9);
  reportBoot('models', 0.5);
  reportBoot('models', 0.2);
  assert.ok(Math.abs(bootFraction() - 0.45) < 1e-9);
});

test('完成後為 100%，之後的回報不再改變', () => {
  resetBootForTesting();
  finishBoot();
  assert.equal(bootFraction(), 1);
  reportBoot('world', 0);
  assert.equal(bootFraction(), 1);
});

test('只有分包下載失敗才觸發自動復原，遊戲本身的錯誤不觸發', () => {
  // Chrome／Edge、Firefox、Safari 的訊息
  assert.ok(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/App-a.js')));
  assert.ok(isChunkLoadError(new TypeError('error loading dynamically imported module: https://x/assets/App-a.js')));
  assert.ok(isChunkLoadError(new TypeError('Importing a module script failed.')));
  assert.ok(isChunkLoadError(new TypeError("'text/html' is not a valid JavaScript MIME type.")));
  assert.equal(isChunkLoadError(new Error('Error creating WebGL context.')), false);
  assert.equal(isChunkLoadError(undefined), false);
});

test('部署設定：程式檔不可長期快取，缺少的檔案不可回傳首頁', () => {
  const headers = readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8');
  const rules = headers.split('\n').filter((line) => !line.startsWith('#')).join('\n');
  assert.doesNotMatch(rules, /immutable/);
  assert.doesNotMatch(rules, /^\/assets\//m);
  const wrangler = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(wrangler, /"not_found_handling": "none"/);
});
