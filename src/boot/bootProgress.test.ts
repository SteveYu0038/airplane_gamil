import test from 'node:test';
import assert from 'node:assert/strict';
import { bootFraction, finishBoot, reportBoot, resetBootForTesting } from './bootProgress';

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
