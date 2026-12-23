import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import type { BuildingField } from '../buildings/buildingField';
import { SuburbSystem } from './suburbSystem';

const tick = () => new Promise((r) => setTimeout(r, 20));

test('市郊房屋：套件載入後即可配置，不等立面圖集烘焙完；樹木因此不會一直等待', async () => {
  // 圖集分幀烘焙，慢速裝置可能要一分鐘；配置若等到烘焙完，樹木也會跟著延後
  const field = { failed: false, loaded: false, ready: false, setRange() {}, add: () => ({}), remove() {} };
  const sys = new SuburbSystem(field as unknown as BuildingField, () => null);
  sys.apply({ enabled: true, nearM: 100, farM: 400, shadowM: 200 });
  const cam = new THREE.Vector3(-300000, 50, -300000); // 外海：沒有道路
  const state = () => sys.state(cam.x - 10, cam.z - 10, cam.x + 10, cam.z + 10);
  sys.update(cam, 0.016);
  assert.equal(state(), 'wait', '套件未載入時樹木要等');
  field.loaded = true;
  for (let i = 0; i < 20 && state() === 'wait'; i++) {
    sys.update(cam, 0.016);
    await tick();
  }
  assert.equal(state(), 'none', '圖集還在烘焙時，配置就應完成');
  sys.dispose();
});
