import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { ControlSurfaceState } from '../sim/flightPhysics';
import { createControlSurfaceRig } from './controlSurfaceRig';
import { A320_CONTROL_SURFACES, A350_CONTROL_SURFACES } from './airbusModel';

/** 建一個 `<名稱>_Hinge` 空節點，下掛同名網格（相對鉸鏈為單位變換） */
function hinged(root: THREE.Object3D, name: string, hingeExtras: Record<string, unknown> = {}): THREE.Object3D {
  const hinge = new THREE.Group();
  hinge.name = `${name}_Hinge`;
  hinge.userData = { ...hingeExtras };
  const mesh = new THREE.Object3D();
  mesh.name = name;
  hinge.add(mesh);
  root.add(hinge);
  return mesh;
}

function controls(over: Partial<ControlSurfaceState> = {}): ControlSurfaceState {
  return { elevatorDeg: 0, aileronDeg: 0, rudderDeg: 0, spoiler: 0, flapDeg: 0, noseSteerDeg: 0, ...over };
}

/** 繞本地 X 的旋轉角（度），由網格本地 +Y 軸的去向推得 */
function angleX(node: THREE.Object3D): number {
  const y = new THREE.Vector3(0, 1, 0).applyQuaternion(node.quaternion);
  return Math.atan2(y.z, y.y) / (Math.PI / 180);
}

test('共用操縱面綁定：副翼反向、行程讀自 _Hinge extras、擾流板滾轉輔助只在副翼上偏側', () => {
  const root = new THREE.Group();
  const ailL = hinged(root, 'A_Aileron_L', { travel_min_deg: -25, travel_max_deg: 25 });
  const ailR = hinged(root, 'A_Aileron_R', { travel_min_deg: -25, travel_max_deg: 25 });
  const spL = hinged(root, 'A_Spoiler_L', { travel_min_deg: -50, travel_max_deg: 0 });
  const spR = hinged(root, 'A_Spoiler_R', { travel_min_deg: -50, travel_max_deg: 0 });
  const missing: string[] = [];
  const rig = createControlSurfaceRig(
    root,
    {
      aileronsL: ['A_Aileron_L'],
      aileronsR: ['A_Aileron_R'],
      elevators: [],
      rudders: [],
      spoilersL: ['A_Spoiler_L'],
      spoilersR: ['A_Spoiler_R'],
      flaps: [],
      slats: [],
      rollSpoilers: { names: ['A_Spoiler_L', 'A_Spoiler_R'], gainDegPerDeg: 1.2, maxDeg: 35 },
    },
    missing
  );
  assert.deepEqual(missing, []);

  // 右滾 40°：副翼被行程夾在 ±25°；右側擾流板抬起 min(35, 40×1.2)＝35°，左側不動
  rig.update(controls({ aileronDeg: 40 }), 0, 0.016);
  assert.ok(Math.abs(angleX(ailL) - 25) < 1e-6, `左副翼 ${angleX(ailL)}`);
  assert.ok(Math.abs(angleX(ailR) + 25) < 1e-6, `右副翼 ${angleX(ailR)}`);
  assert.ok(Math.abs(angleX(spR) + 35) < 1e-6, `右擾流板 ${angleX(spR)}`);
  assert.ok(Math.abs(angleX(spL)) < 1e-6, `左擾流板 ${angleX(spL)}`);

  // 減速板全開時兩側都抬到 50°（取滾轉與減速板較大者）
  rig.update(controls({ aileronDeg: 10, spoiler: 1 }), 0, 0.016);
  assert.ok(Math.abs(angleX(spL) + 50) < 1e-6);
  assert.ok(Math.abs(angleX(spR) + 50) < 1e-6);
});

test('共用操縱面綁定：襟翼向後滑出、前緣縫翼依 _Hinge extras 旋轉與平移且約 6 秒放完', () => {
  const root = new THREE.Group();
  const flap = hinged(root, 'A_Flap_L', { travel_min_deg: 0, travel_max_deg: 40, slide_aft_m: 0.8 });
  const slat = hinged(root, 'A_Slat_L', {
    travel_min_deg: -26,
    travel_max_deg: 0,
    deploy_rot_deg: -22,
    deploy_translate_local_m: [0, 0.22, -0.1],
  });
  const rig = createControlSurfaceRig(
    root,
    { aileronsL: [], aileronsR: [], elevators: [], rudders: [], spoilersL: [], spoilersR: [], flaps: ['A_Flap_L'], slats: ['A_Slat_L'] },
    []
  );
  rig.update(controls({ flapDeg: 40 }), 3, 3);
  assert.ok(Math.abs(angleX(flap) - 40) < 1e-6);
  assert.ok(Math.abs(flap.position.z - 0.8) < 1e-9, 'Blender 本地 −Y（向後）＝ glTF 本地 +Z');
  assert.ok(Math.abs(rig.slatFraction() - 0.5) < 1e-9);
  rig.update(controls({ flapDeg: 40 }), 3, 3);
  assert.equal(rig.slatFraction(), 1);
  assert.ok(Math.abs(angleX(slat) + 22) < 1e-6, `縫翼 ${angleX(slat)}（負＝前緣向下）`);
  // Blender [0, 0.22, −0.10]（向前、向下）→ glTF (0, −0.10, −0.22)
  assert.ok(slat.position.distanceTo(new THREE.Vector3(0, -0.1, -0.22)) < 1e-9);
  rig.update(controls(), 0, 10);
  assert.equal(rig.slatFraction(), 0);
});

/** 讀 GLB 的 JSON 區塊 */
function glbNodes(path: string): Map<string, Record<string, unknown>> {
  const buf = readFileSync(path);
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as { nodes: { name?: string; extras?: Record<string, unknown> }[] };
  return new Map(json.nodes.map((n) => [n.name ?? '', n.extras ?? {}]));
}

for (const [label, file, names] of [
  ['A320neo', 'public/models/airbus_a320neo.glb', A320_CONTROL_SURFACES],
  ['A350-1000', 'public/models/airbus_a350_1000.glb', A350_CONTROL_SURFACES],
] as const) {
  test(`${label} 模型含全部操縱面節點與 _Hinge`, () => {
    const nodes = glbNodes(file);
    const all = [
      ...names.aileronsL,
      ...names.aileronsR,
      ...names.elevators,
      ...names.rudders,
      ...names.spoilersL,
      ...names.spoilersR,
      ...names.flaps,
      ...names.slats,
    ];
    for (const n of all) {
      assert.ok(nodes.has(n), `缺少 ${n}`);
      assert.ok(nodes.has(`${n}_Hinge`), `缺少 ${n}_Hinge`);
    }
    for (const n of names.rollSpoilers?.names ?? []) assert.ok([...names.spoilersL, ...names.spoilersR].includes(n));
  });
}

test('共用操縱面綁定：下垂鉸鏈襟翼沿軸補償，擾流板隨襟翼下垂、抬起時取消下垂', () => {
  const root = new THREE.Group();
  const flap = hinged(root, 'A_Flap_L', { travel_min_deg: 0, travel_max_deg: 40, slide_aft_m: 0, slide_axis_m: 0.2 });
  const sp = hinged(root, 'A_Spoiler_L', { travel_min_deg: -50, travel_max_deg: 12, flap_droop_deg: 9 });
  const panel = hinged(root, 'A_DroopPanel_L', { travel_min_deg: 0, travel_max_deg: 12, flap_droop_deg: 9 });
  const rig = createControlSurfaceRig(
    root,
    { aileronsL: [], aileronsR: [], elevators: [], rudders: [], spoilersL: ['A_Spoiler_L', 'A_DroopPanel_L'], spoilersR: [], flaps: ['A_Flap_L'], slats: [] },
    []
  );
  rig.update(controls({ flapDeg: 40 }), 4, 0.016);
  assert.ok(Math.abs(flap.position.x - 0.2) < 1e-9 && flap.position.z === 0, '只沿鉸鏈軸平移');
  assert.ok(Math.abs(angleX(sp) - 9) < 1e-6, `全放時下垂 ${angleX(sp)}`);
  rig.update(controls({ flapDeg: 20 }), 2, 0.016);
  assert.ok(Math.abs(angleX(sp) - 4.5) < 1e-6);
  // 減速板全開：下垂取消，抬到 50°
  rig.update(controls({ flapDeg: 40, spoiler: 1 }), 4, 0.016);
  assert.ok(Math.abs(angleX(sp) + 50) < 1e-6);
  assert.ok(Math.abs(angleX(panel) - 9) < 1e-6, '最小角 0 的下垂面板不隨減速板收回');
  rig.update(controls(), 0, 0.016);
  assert.ok(Math.abs(angleX(sp)) < 1e-6 && Math.abs(flap.position.x) < 1e-9, '收上時回到原位');
});

test('A350-1000 前緣裝置行程為負角（前緣向下），襟翼為下垂鉸鏈、擾流板隨襟翼下垂（v26）', () => {
  const nodes = glbNodes('public/models/airbus_a350_1000.glb');
  for (const n of A350_CONTROL_SURFACES.slats) {
    const ex = nodes.get(`${n}_Hinge`)!;
    assert.ok((ex.deploy_rot_deg as number) < 0 && (ex.travel_max_deg as number) <= 0, `${n} ${JSON.stringify(ex)}`);
    assert.ok((ex.deploy_rot_deg as number) >= (ex.travel_min_deg as number));
  }
  for (const n of A350_CONTROL_SURFACES.flaps) {
    const ex = nodes.get(`${n}_Hinge`)!;
    assert.equal(ex.slide_aft_m, 0, `${n} 不再另外向後平移`);
    // 軸向補償左右對稱：右翼為正、左翼為負
    assert.ok((ex.slide_axis_m as number) * (n.endsWith('_R') ? 1 : -1) > 0, `${n} ${ex.slide_axis_m}`);
  }
  for (const n of [...A350_CONTROL_SURFACES.spoilersL, ...A350_CONTROL_SURFACES.spoilersR]) {
    const ex = nodes.get(`${n}_Hinge`)!;
    assert.ok((ex.flap_droop_deg as number) > 0 && (ex.flap_droop_deg as number) <= (ex.travel_max_deg as number), n);
  }
});
