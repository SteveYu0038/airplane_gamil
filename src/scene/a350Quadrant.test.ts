import test from 'node:test';
import assert from 'node:assert/strict';
import { FLAP_LEVER_DETENTS, SPEEDBRAKE_LEVER_FULL_DEG, THRUST_LEVER_FULL_DEG, THRUST_LEVER_REVERSE_DEG } from './cockpitControls';
import { readGlbPoints } from './glbTestPoints';

const load = readGlbPoints('public/models/airbus_a350_1000.glb');
const part = async (name: string) => (await load)(`SLX_A350_Cockpit_${name}`);

/** 弧面基座：軸心（世界座標 y、z）與半徑（公尺），與 quadrant_layout_v45.py 相同 */
const ARCS = {
  thrust: { x: [-0.125, 0.125], y: 4.886, z: -32.02, r: 0.16 },
  flaps: { x: [0.166, 0.256], y: 4.9, z: -31.92, r: 0.12 },
  speedbrake: { x: [-0.256, -0.166], y: 4.9, z: -31.96, r: 0.12 },
} as const;

test('A350-1000 v45：推力、襟翼、減速板三座弧面基座高於中央台表面', async () => {
  const points = await part('Pedestal');
  for (const [name, a] of Object.entries(ARCS)) {
    const top = Math.max(...points.filter((p) => p[0] > a.x[0] && p[0] < a.x[1] && Math.abs(p[2] - a.z) < 0.03).map((p) => p[1]));
    assert.ok(Math.abs(top - (a.y + a.r)) < 0.002, `${name} 弧面頂 ${top.toFixed(4)}`);
  }
});

test('A350-1000 v45：桿件在各檔位時，桿身留在滑槽內、握把高於弧面', async () => {
  // 桿件網格的原點就是弧面軸心，繞本地 X 旋轉不改變離軸距離，因此直接檢查半徑
  const cases = [['ThrustLever_L', ARCS.thrust, [THRUST_LEVER_FULL_DEG, 0, THRUST_LEVER_REVERSE_DEG]],
    ['ThrustLever_R', ARCS.thrust, [THRUST_LEVER_FULL_DEG, 0, THRUST_LEVER_REVERSE_DEG]],
    ['FlapLever', ARCS.flaps, FLAP_LEVER_DETENTS], ['SpeedbrakeLever', ARCS.speedbrake, [0, SPEEDBRAKE_LEVER_FULL_DEG]]] as const;
  for (const [name, arc, degs] of cases) {
    const points = await part(name);
    const radius = points.map((p) => Math.hypot(p[1], p[2]));
    assert.ok(Math.min(...radius) > arc.r - 0.01, `${name} 桿身低於滑槽底`);
    assert.ok(Math.max(...radius) > arc.r + 0.05, `${name} 握把沒有高出弧面`);
    // 滑槽半寬：推力 8.5 mm、其餘 7.5 mm；弧面以下的桿身不可碰到槽壁
    const inSlot = points.filter((_, i) => radius[i] < arc.r + 0.002);
    assert.ok(inSlot.length > 0 && inSlot.every((p) => Math.abs(p[0]) < 0.0045), `${name} 桿身超出滑槽`);
    for (const deg of degs) {
      const a = (deg * Math.PI) / 180;
      const low = Math.min(...points.map((p) => arc.y + p[1] * Math.cos(a) - p[2] * Math.sin(a)));
      assert.ok(low > 4.98, `${name} ${deg}° 最低點 ${low.toFixed(4)} 低於中央台表面`);
    }
  }
});

test('A350-1000 v45：停留煞車手柄在自己的鉸鏈上，刻度片節點存在', async () => {
  const handle = await part('ParkBrake');
  assert.ok(Math.max(...handle.map((p) => p[1])) > 0.018, '手柄高度不足');
  // 0＝OFF 時指向左前方（−X、−Z）
  const tip = handle.filter((p) => p[1] > 0.0196);
  assert.ok(tip.length > 0 && tip.every((p) => p[0] < 0 && p[2] < 0), '指標方向不是左前');
  assert.ok((await part('PedestalPlates')).length > 100, '缺少刻度片');
});
