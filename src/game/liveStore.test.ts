import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveValue } from './liveStore';

test('LiveValue：值改變才通知訂閱者，取消訂閱後不再通知', () => {
  const v = new LiveValue({ a: 1 });
  let calls = 0;
  const off = v.subscribe(() => calls++);
  const same = v.get();
  v.set(same);
  assert.equal(calls, 0, '同一參照不通知');
  v.set({ a: 2 });
  assert.equal(calls, 1);
  assert.equal(v.get().a, 2);
  off();
  assert.equal(v.listenerCount, 0);
  v.set({ a: 3 });
  assert.equal(calls, 1);
});
