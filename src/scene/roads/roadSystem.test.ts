import test from 'node:test';
import assert from 'node:assert/strict';
import { steadyFrameMs } from './roadSystem';

test('道路建置預算：隨持續的慢幀增加，單次停頓不影響，並有上限', () => {
  assert.equal(steadyFrameMs(16, 17), 16);
  assert.equal(steadyFrameMs(3000, 3200), 3000, '軟體繪製每幀 3 秒');
  assert.equal(steadyFrameMs(8000, 16), 16, '切換分頁回來的第一幀');
  assert.equal(steadyFrameMs(60000, 60000), 5000);
});
