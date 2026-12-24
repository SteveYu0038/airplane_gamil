import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { AircraftPhysicsState, FlightControlInput } from '../sim/flightPhysics';
import { createCockpitControls } from './cockpitControls';

const LEVERS = ['ThrustLever_L', 'ThrustLever_R', 'FlapLever', 'SpeedbrakeLever', 'GearLever'];

/** 讀 GLB 的節點（名稱、旋轉、extras、子節點） */
interface GltfNode {
  name?: string;
  rotation?: [number, number, number, number];
  extras?: Record<string, unknown>;
  children?: number[];
  mesh?: number;
}
function glbNodes(path: string): GltfNode[] {
  const buf = readFileSync(path);
  const len = buf.readUInt32LE(12);
  return (JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as { nodes: GltfNode[] }).nodes;
}

/** 建立與 GLB 相同結構的桿件：`<名稱>_Hinge`（extras 行程）下掛同名網格，網格下放一個桿頭標記 */
function lever(root: THREE.Object3D, name: string, tip: THREE.Vector3, min: number, max: number): THREE.Object3D {
  const hinge = new THREE.Group();
  hinge.name = `${name}_Hinge`;
  hinge.userData = { travel_min_deg: min, travel_max_deg: max };
  const mesh = new THREE.Group();
  mesh.name = name;
  const marker = new THREE.Object3D();
  marker.position.copy(tip);
  mesh.add(marker);
  hinge.add(mesh);
  root.add(hinge);
  return marker;
}

function physicsState(over: Partial<AircraftPhysicsState> = {}): AircraftPhysicsState {
  return {
    throttle: 0,
    flaps: 0,
    gearDeployed: true,
    controls: { elevatorDeg: 0, aileronDeg: 0, rudderDeg: 0, spoiler: 0, flapDeg: 0, noseSteerDeg: 0 },
    ...over,
  } as AircraftPhysicsState;
}

const tipWorld = (o: THREE.Object3D) => {
  o.updateWorldMatrix(true, false);
  return new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
};

test('共用座艙桿件：推力桿往前（−Z）、起落架桿收起時上抬、側桿拉桿往後與右壓往右', () => {
  const root = new THREE.Group();
  const P = 'T_Cockpit_';
  const thrust = lever(root, `${P}ThrustLever_L`, new THREE.Vector3(0, 0.17, 0), -50, 25);
  lever(root, `${P}ThrustLever_R`, new THREE.Vector3(0, 0.17, 0), -50, 25);
  lever(root, `${P}FlapLever`, new THREE.Vector3(0, 0.1, 0), 0, 45);
  const sb = lever(root, `${P}SpeedbrakeLever`, new THREE.Vector3(0, 0.1, 0), 0, 45);
  // 起落架桿由面板朝駕駛（+Z）伸出
  const gear = lever(root, `${P}GearLever`, new THREE.Vector3(0, 0, 0.12), -60, 0);
  // 側桿：Pitch（X 朝右）→ Roll（本地 X 朝前＝three −Z，本地 Z 朝上）
  const stickTips: THREE.Object3D[] = [];
  for (const side of ['L', 'R']) {
    const pitch = new THREE.Group();
    pitch.name = `${P}Sidestick_${side}_Hinge_Pitch`;
    const roll = new THREE.Group();
    roll.name = `${P}Sidestick_${side}_Hinge_Roll`;
    roll.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0))
    );
    const tip = new THREE.Object3D();
    tip.position.set(0, 0, 0.17); // 本地 Z＝向上
    roll.add(tip);
    pitch.add(roll);
    root.add(pitch);
    stickTips.push(tip);
  }
  const missing: string[] = [];
  const ctl = createCockpitControls(root, P, missing);
  assert.deepEqual(missing, []);

  const input = { pitch: 1, roll: 1, speedbrake: 1 } as FlightControlInput;
  ctl.update(physicsState({ throttle: 1, gearDeployed: false }), input, 10);
  const t = tipWorld(thrust);
  assert.ok(t.z < -0.1, `推力桿頭 z=${t.z}`);
  assert.ok(tipWorld(gear).y > 0.08, `起落架桿頭 y=${tipWorld(gear).y}`);
  assert.ok(tipWorld(sb).z > 0.05, `減速板桿頭應往後 z=${tipWorld(sb).z}`);
  for (const tip of stickTips) {
    const p = tipWorld(tip);
    assert.ok(p.z > 0.03, `拉桿：桿頭往後 z=${p.z}`);
    assert.ok(p.x > 0.03, `右壓：桿頭往右 x=${p.x}`);
  }
});

test('踏板與轉向手輪：右舵時右踏板往前、左踏板往後，手輪順時針；離地後手輪回中', () => {
  const root = new THREE.Group();
  const P = 'T_Cockpit_';
  // 踏板在轉軸後上方（與 A350 模型相同），手輪標記在前緣（−Z）
  const left = lever(root, `${P}RudderPedal_L`, new THREE.Vector3(0, 0.155, 0.16), -13, 13);
  const right = lever(root, `${P}RudderPedal_R`, new THREE.Vector3(0, 0.155, 0.16), -13, 13);
  const wheel = lever(root, `${P}Tiller_L`, new THREE.Vector3(0, 0, -0.07), -75, 75);
  const ctl = createCockpitControls(root, P, []);
  const input = { pitch: 0, roll: 0, yaw: 1, speedbrake: 0 } as FlightControlInput;
  const controls = { elevatorDeg: 0, aileronDeg: 0, rudderDeg: -20, spoiler: 0, flapDeg: 0, noseSteerDeg: 40 };
  ctl.update(physicsState({ onGround: true, controls }), input, 10);
  assert.ok(tipWorld(right).z < 0.13, `右踏板 z=${tipWorld(right).z}`);
  assert.ok(tipWorld(left).z > 0.185, `左踏板 z=${tipWorld(left).z}`);
  assert.ok(tipWorld(wheel).x > 0.04, `手輪前緣應往右 x=${tipWorld(wheel).x}`);
  ctl.update(physicsState({ onGround: false, controls }), null, 10);
  assert.ok(Math.abs(tipWorld(wheel).x) < 1e-6 && Math.abs(tipWorld(left).z - 0.16) < 1e-6, '離地且無輸入時回中');
});

test('反推展開時推力桿由慢車往後移；停留煞車手柄順時針轉到 ON、解除後轉回', () => {
  const root = new THREE.Group();
  const P = 'T_Cockpit_';
  const thrust = lever(root, `${P}ThrustLever_L`, new THREE.Vector3(0, 0.17, 0), -50, 25);
  const park = lever(root, `${P}ParkBrake`, new THREE.Vector3(0, 0, -0.02), -90, 0);
  const ctl = createCockpitControls(root, P, []);
  ctl.update(physicsState({ reverserPosition: 1, parkingBrake: true }), null, 10);
  const z = tipWorld(thrust).z;
  assert.ok(Math.abs(z - 0.17 * Math.sin((20 * Math.PI) / 180)) < 1e-6, `推力桿 z=${z}`);
  assert.ok(tipWorld(park).x > 0.0199, `手柄前端應轉到右側 x=${tipWorld(park).x}`);
  ctl.update(physicsState({ throttle: 1, reverserPosition: 0, parkingBrake: false }), null, 10);
  assert.ok(tipWorld(thrust).z < -0.11, '全推力時推力桿往前');
  assert.ok(Math.abs(tipWorld(park).x) < 1e-6, '解除後回到 OFF');
});

test('A320 座艙沒有踏板、手輪與停留煞車手柄節點時不列為缺件', () => {
  const missing: string[] = [];
  createCockpitControls(new THREE.Group(), 'T_Cockpit_', missing);
  assert.ok(missing.length > 0 && !missing.some((n) => /RudderPedal|Tiller|ParkBrake/.test(n)), missing.join('、'));
});

test('A350-1000 v41：踏板與轉向手輪各自成件，鉸鏈有行程', () => {
  const nodes = glbNodes('public/models/airbus_a350_1000.glb');
  const byName = new Map(nodes.map((n) => [n.name ?? '', n]));
  for (const n of ['RudderPedal_L', 'RudderPedal_R', 'Tiller_L', 'Tiller_R']) {
    const hinge = byName.get(`SLX_A350_Cockpit_${n}_Hinge`);
    const part = byName.get(`SLX_A350_Cockpit_${n}`);
    assert.ok(hinge && part?.mesh !== undefined, `缺少 ${n}`);
    assert.ok(hinge.children?.some((i) => nodes[i] === part), `${n} 應掛在自己的鉸鏈下`);
    assert.equal(typeof hinge.extras?.travel_max_deg, 'number', `${n} 缺行程`);
  }
});

for (const [label, file, prefix] of [
  ['A320neo', 'public/models/airbus_a320neo.glb', 'Airbus_Cockpit_'],
  ['A350-1000', 'public/models/airbus_a350_1000.glb', 'SLX_A350_Cockpit_'],
] as const) {
  test(`${label} 模型含全部座艙桿件、鉸鏈行程與側桿兩層鉸鏈`, () => {
    const nodes = glbNodes(file);
    const byName = new Map(nodes.map((n) => [n.name ?? '', n]));
    for (const n of LEVERS) {
      assert.ok(byName.has(prefix + n), `缺少 ${prefix + n}`);
      const ex = byName.get(`${prefix}${n}_Hinge`)?.extras ?? {};
      assert.equal(typeof ex.travel_min_deg, 'number', `${n}_Hinge 缺行程`);
    }
    for (const side of ['L', 'R']) {
      const pitch = byName.get(`${prefix}Sidestick_${side}_Hinge_Pitch`);
      const roll = byName.get(`${prefix}Sidestick_${side}_Hinge_Roll`);
      assert.ok(pitch && roll, `缺少 ${side} 側桿鉸鏈`);
      assert.ok(pitch.children?.some((i) => nodes[i] === roll), 'Roll 鉸鏈須為 Pitch 的子節點');
    }
  });
}

test('A350-1000 v03：6 面螢幕網格、側桿 Roll 鉸鏈本地 X 朝機頭', () => {
  const nodes = glbNodes('public/models/airbus_a350_1000.glb');
  const byName = new Map(nodes.map((n) => [n.name ?? '', n]));
  for (const s of ['PFD_L', 'ND_L', 'EWD', 'ND_R', 'PFD_R', 'SD']) {
    assert.ok(byName.get(`SLX_A350_Cockpit_${s}`)?.mesh !== undefined, `缺少螢幕 ${s}`);
  }
  assert.ok(byName.has('SLX_A350_Cockpit_Root'));
  assert.ok(!byName.has('SLX_A350_Cockpit_Interior'), 'v01 遮擋片應已移除');
  const r = byName.get('SLX_A350_Cockpit_Sidestick_L_Hinge_Roll')!.rotation ?? [0, 0, 0, 1];
  const x = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(...r));
  assert.ok(x.z < -0.99, `Roll 鉸鏈 X 軸 ${x.toArray()}`);
});
