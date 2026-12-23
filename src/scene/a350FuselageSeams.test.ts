import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Gltf = { materials: { name: string; normalTexture?: { index: number; scale?: number } }[] };

test('A350-1000 機身法線強度調低，接縫近看不會變成亮白粗線（v32）', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const fuselage = json.materials.find((m) => m.name === 'M_SLX_Fuselage_v02');
  assert.ok(fuselage?.normalTexture, '機身仍有法線貼圖');
  const scale = fuselage.normalTexture.scale ?? 1;
  assert.ok(scale > 0.2 && scale < 0.6, `機身法線強度 ${scale}`);
});
