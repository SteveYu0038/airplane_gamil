import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KAOPING, KINMEN, PENGHU, greatBridge } from '../../sim/greatBridges';
import { HARBOR_FILE, HarborKind, nearSolid, parseHarbors } from '../harbor/harborData';
import type { BridgeModel, Lod } from './bridgeParts';
import { kaopingModel } from './kaopingBridge';
import { kinmenModel } from './kinmenBridge';
import { penghuModel } from './penghuBridge';
import { Solid } from './solid';

const models = [kinmenModel(), penghuModel(), kaopingModel()];
function build(m: BridgeModel, i: number, lod: Lod): Solid {
  const mid = m.bridge.at((m.cuts[i] + m.cuts[i + 1]) / 2);
  const solid = new Solid([mid.x, 0, mid.z]);
  const ground = () => (m.bridge.id === 'kaoping_bridge' ? KAOPING.bedM : -5);
  for (const task of m.build({ bridge: m.bridge, lod, solid, level: m.bridge.level, ground }, m.cuts[i], m.cuts[i + 1])) task();
  return solid;
}

test('三座橋的網格：沒有反面、無效座標；LOD1 不超過 50%、LOD2 不超過 15%', () => {
  for (const m of models) {
    const total = [0, 0, 0];
    for (let i = 0; i + 1 < m.cuts.length; i++) {
      for (const lod of [0, 1, 2] as const) {
        const { pos, nor, index, triangles } = build(m, i, lod);
        total[lod] += triangles;
        assert.ok(pos.every(Number.isFinite), `${m.bridge.id} 有無效座標`);
        let flat = 0;
        for (let k = 0; k < index.length; k += 3) {
          const [a, b, c] = [index[k] * 3, index[k + 1] * 3, index[k + 2] * 3];
          const [u, w] = [[0, 1, 2].map((q) => pos[b + q] - pos[a + q]), [0, 1, 2].map((q) => pos[c + q] - pos[a + q])];
          const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
          const l = Math.hypot(...n);
          if (l < 1e-6) {
            flat++;
            continue;
          }
          const facing = [0, 1, 2].reduce((s, q) => s + n[q] * (nor[a + q] + nor[b + q] + nor[c + q]), 0) / (3 * l);
          assert.ok(facing > 0.2, `${m.bridge.id} 第 ${i} 段 LOD${lod} 有反面三角形`);
        }
        assert.ok(flat < 5, `退化三角形 ${flat}`);
      }
    }
    assert.ok(total[1] / total[0] <= 0.5 && total[2] / total[0] <= 0.15, `${m.bridge.id} ${total.join('／')}`);
    assert.ok(total[0] < 130_000, `${m.bridge.id} 三角面 ${total[0]}`);
  }
});

test('鋼索：金門五塔每塔 22 條、高屏溪每側 15 條，澎湖沒有鋼索；兩端都在橋上', () => {
  const [kinmen, penghu, kaoping] = models.map((m) => m.strands(m.bridge.level));
  assert.deepEqual([kinmen.length, penghu.length, kaoping.length], [KINMEN.towers.length * 22, 0, KAOPING.stays * 2]);
  for (const s of [...kinmen, ...kaoping]) assert.ok(s.top[1] > s.foot[1] + 5);
});

test('橋端左右高差：右側抬高、左側降低，中央漸變，路面範圍內保持平整', () => {
  const s = new Solid([0, 0, 0]);
  assert.equal(s.lift(10, 5), 0);
  s.split = () => 0.1;
  assert.deepEqual([s.lift(0, 6), s.lift(0, 1), s.lift(0, 0), s.lift(0, -1), s.lift(0, -6)], [0.1, 0.1, 0, -0.1, -0.1]);
});

test('澎湖海堤：設定的碼頭面高程與人工岸線資料一致，護坡塊石與人行道才不會和碼頭面交錯', () => {
  const buf = readFileSync(new URL(`../../../public/world/${HARBOR_FILE}`, import.meta.url));
  const { solids } = parseHarbors(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const b = greatBridge('penghu_bridge');
  const crowns = new Set<number>();
  for (let s = 0; s <= b.length; s += 10) {
    const p = b.at(s);
    for (const q of solids) if (q.kind === HarborKind.quay && nearSolid(q, p.x, p.z, PENGHU.half + 2)) crowns.add(q.crown);
  }
  assert.deepEqual([...crowns], [PENGHU.quayM]);
});
