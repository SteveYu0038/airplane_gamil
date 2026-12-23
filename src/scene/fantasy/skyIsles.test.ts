import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { buildMissionCatalog } from '../../game/missions/missionCatalog';
import { flyWithCoach } from '../../guidance/coachPilot';
import { AIRCRAFT_CATALOG } from '../../sim/aircraftCatalog';
import { SKY_ISLES, SKY_ISLES_BOUNDS_M, SKY_ISLES_MISSION_ID, skyIslesDistance, skyRings } from '../../sim/skyIslesLayout';
import { getAirports, getWorldBounds, getWorldLayout, sampleTerrainHeight, setWorldDataForTesting } from '../../sim/terrainData';
import { loadWorldFixture } from '../../sim/worldFixture';
import { SkyCollision } from './skyIslesCollision';
import { WHALE_PATHS } from './skyIsles';
import { SKY_ISLES_LOAD_M, SKY_ISLES_QUALITY, SKY_ISLES_SHOW_M } from './skyIslesSettings';

// 浮光群島（虛構奇幻區域）：配置、模型節點與 LOD、碰撞、任務航線與天鯨航線的安全距離。

setWorldDataForTesting(loadWorldFixture());

interface Gltf {
  nodes: Array<{ name?: string; mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[]; extras?: Record<string, unknown> }>;
  meshes: Array<{ primitives: Array<{ indices?: number; attributes: Record<string, number> }> }>;
  accessors: Array<{ count: number; bufferView: number; byteOffset?: number; componentType: number; normalized?: boolean; type: string }>;
  bufferViews: Array<{ buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: Record<string, { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string }> }>;
}
const file = readFileSync(new URL('../../../public/models/sky_isles.glb', import.meta.url));
const jsonLen = file.readUInt32LE(12);
const gltf = JSON.parse(file.subarray(20, 20 + jsonLen).toString('utf8')) as Gltf;
const bin = file.subarray(20 + jsonLen + 8);
const node = (name: string) => {
  const n = gltf.nodes.find((x) => x.name === name);
  assert.ok(n, `缺少節點 ${name}`);
  return n;
};
const faces = (name: string) => gltf.meshes[node(name).mesh!].primitives.reduce((a, p) => a + gltf.accessors[p.indices!].count / 3, 0);

/** 解出 meshopt 壓縮的屬性（位置與索引），供碰撞測試使用真實模型 */
async function accessorArray(index: number): Promise<Float32Array | Uint32Array> {
  await MeshoptDecoder.ready;
  const a = gltf.accessors[index];
  const view = gltf.bufferViews[a.bufferView];
  const ext = view.extensions?.EXT_meshopt_compression ?? view.extensions?.KHR_meshopt_compression;
  let bytes: Uint8Array;
  let stride: number;
  if (ext) {
    bytes = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(bytes, ext.count, ext.byteStride, new Uint8Array(bin.subarray(ext.byteOffset ?? 0, (ext.byteOffset ?? 0) + ext.byteLength)), ext.mode, ext.filter);
    stride = ext.byteStride;
  } else {
    bytes = new Uint8Array(bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
    stride = view.byteStride ?? 0;
  }
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const comps = a.type === 'VEC3' ? 3 : 1;
  const size = a.componentType === 5126 || a.componentType === 5125 ? 4 : 2;
  const step = stride || comps * size;
  const base = a.byteOffset ?? 0;
  const read = (o: number) => {
    if (a.componentType === 5126) return data.getFloat32(o, true);
    if (a.componentType === 5125) return data.getUint32(o, true);
    if (a.componentType === 5123) return a.normalized ? data.getUint16(o, true) / 65535 : data.getUint16(o, true);
    if (a.componentType === 5122) return a.normalized ? Math.max(-1, data.getInt16(o, true) / 32767) : data.getInt16(o, true);
    throw new Error(`未支援的格式 ${a.componentType}`);
  };
  const out = comps === 3 ? new Float32Array(a.count * 3) : new Uint32Array(a.count);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < comps; k++) out[i * comps + k] = read(base + i * step + k * size);
  return out;
}

async function geometry(name: string): Promise<{ geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }> {
  const n = node(name);
  const p = gltf.meshes[n.mesh!].primitives[0];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(await accessorArray(p.attributes.POSITION), 3));
  geo.setIndex(new THREE.BufferAttribute(await accessorArray(p.indices!), 1));
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...(n.translation ?? [0, 0, 0])),
    new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])),
    new THREE.Vector3(...(n.scale ?? [1, 1, 1])),
  );
  return { geo, matrix };
}

/** 以遊戲相同的簡化層級（LOD1）建立島嶼、古樹與光環的碰撞體 */
async function buildCollision(): Promise<SkyCollision> {
  const c = new SkyCollision();
  const origin = new THREE.Matrix4().makeTranslation(SKY_ISLES.center.x, 0, SKY_ISLES.center.z);
  for (const name of [...SKY_ISLES.isles.map((i) => i.id), 'Tree', 'Sanctuary', 'BridgeA', 'BridgeB']) {
    const { geo, matrix } = await geometry(`SKY_${name}_LOD1`);
    c.add(name, geo, origin.clone().multiply(matrix));
  }
  const kinds = { ring: await geometry('SKY_Ring_LOD1'), gate: await geometry('SKY_Gate_LOD1') };
  for (const r of SKY_ISLES.rings) {
    const pivot = new THREE.Matrix4().makeRotationY((-r.heading_deg * Math.PI) / 180).setPosition(r.x, r.alt, r.z);
    c.add(r.name, kinds[r.kind].geo, origin.clone().multiply(pivot).multiply(kinds[r.kind].matrix));
  }
  return c;
}
const collisionReady = buildCollision();

test('位置：全部位於海上，離各機場 15 km 以上，並在可飛行範圍內', () => {
  const b = getWorldBounds();
  for (const i of SKY_ISLES.isles) {
    const x = SKY_ISLES.center.x + i.x;
    const z = SKY_ISLES.center.z + i.z;
    assert.ok(sampleTerrainHeight(x, z) <= 0.5, `${i.id} 下方應為海面`);
    assert.ok(i.alt - i.depth * 1.18 > 15, `${i.id} 底部應離開海面`);
    assert.ok(Math.hypot(i.x, i.z) + i.r < SKY_ISLES.radius_m, `${i.id} 超出群島範圍`);
    for (const a of getAirports()) assert.ok(Math.hypot(a.x - x, a.z - z) > 15000, `${i.id} 太靠近 ${a.name}`);
    assert.ok(x > b.minX && x < b.maxX && z > b.minZ + 5000 && z < b.maxZ, i.id);
  }
  assert.ok(b.minZ <= SKY_ISLES.center.z - SKY_ISLES_BOUNDS_M);
});

test('載入距離：停在主機場不會下載，且載入早於顯示', () => {
  assert.ok(skyIslesDistance(0, 0) > SKY_ISLES_LOAD_M, `主機場距離 ${skyIslesDistance(0, 0).toFixed(0)} m`);
  assert.ok(SKY_ISLES_LOAD_M > SKY_ISLES_SHOW_M);
  assert.ok(SKY_ISLES_SHOW_M > SKY_ISLES.radius_m * 2);
});

test('畫質分級：等級越高，粒子、霧氣與小樹距離只增不減', () => {
  const order = [SKY_ISLES_QUALITY.low, SKY_ISLES_QUALITY.medium, SKY_ISLES_QUALITY.high];
  for (let i = 1; i < order.length; i++) {
    for (const k of Object.keys(order[i]) as Array<keyof (typeof order)[number]>) {
      assert.ok(Number(order[i][k]) >= Number(order[i - 1][k]), `${k}：第 ${i} 級低於前一級`);
    }
  }
});

test('模型：每座島與每種建物都有三層 LOD，簡化比例符合預算規範', () => {
  const names = [...SKY_ISLES.isles.map((i) => i.id), 'Tree', 'TreeLeaf', 'Sanctuary', 'BridgeA', 'BridgeB', 'Gate', 'GateOrbit', 'Ring', 'Spire', 'Arch', 'CrystalA', 'CrystalB', 'RockA', 'RockB', 'Whale'];
  for (const n of names) {
    const [a, b, c] = [0, 1, 2].map((l) => faces(`SKY_${n}_LOD${l}`));
    assert.ok(b <= a * 0.5, `${n} LOD1 ${b}／${a}`);
    assert.ok(c <= a * 0.15 + 1, `${n} LOD2 ${c}／${a}`);
  }
  for (const n of ['TreeBlossom', 'TreeRound', 'TreeCypress']) for (const p of ['Wood', 'Leaf']) assert.ok(faces(`SKY_${n}${p}_LOD1`) <= faces(`SKY_${n}${p}_LOD0`) * 0.5, n + p);
  for (const n of ['TreeBlossom', 'TreeRound', 'TreeCypress', 'Spire', 'Arch', 'CrystalA', 'CrystalB', 'RockA', 'RockB']) node(`SKY_Place_${n}`);
});

test('模型與配置同步：島嶼節點位置等於 skyIslesLayout.json，有瀑布的島都有湖面資料', () => {
  for (const i of SKY_ISLES.isles) {
    const n = node(`SKY_${i.id}_LOD0`);
    const [x, y, z] = n.translation ?? [0, 0, 0];
    assert.ok(Math.abs(x - i.x) < 1 && Math.abs(z - i.z) < 1 && Math.abs(y - i.alt) < 1, `${i.id} 位置不同步（${x}, ${y}, ${z}），請重新執行 build.py`);
    if (i.falls) {
      assert.equal((n.extras?.lake as number[]).length, 4, i.id);
      assert.equal((n.extras?.falls as number[][]).length, i.falls.length, i.id);
    }
  }
});

test('碰撞：由上往下穿過島面會命中該島，光環中心可以通過、環身會命中', async () => {
  const c = await collisionReady;
  const { x: cx, z: cz } = SKY_ISLES.center;
  for (const i of SKY_ISLES.isles) {
    const at = (y: number) => new THREE.Vector3(cx + i.x, y, cz + i.z);
    assert.equal(c.segment(at(i.alt + 700), at(i.alt - 60)), i.id, i.id);
    // 島底的岩錐比配置的深度略長（約 5%～18%）
    const under = i.alt - i.depth * 1.2;
    assert.equal(c.segment(at(under), at(under - 10)), null, `${i.id} 下方應淨空`);
  }
  for (const r of skyRings()) {
    const h = (r.heading_deg * Math.PI) / 180;
    const fwd = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h));
    const right = new THREE.Vector3(Math.cos(h), 0, Math.sin(h));
    const mid = new THREE.Vector3(r.worldX, r.alt, r.worldZ);
    const through = (side: number, up: number) => {
      const p = mid.clone().addScaledVector(right, side).setY(r.alt + up);
      return c.segment(p.clone().addScaledVector(fwd, -80), p.clone().addScaledVector(fwd, 80));
    };
    // A350-1000 翼展約 65 m：中心與左右 32 m 都要能通過
    for (const s of [-32, 0, 32]) assert.equal(through(s, 0), null, `${r.name} 中心應可通過`);
    // 環身：沿半徑方向往外必定碰到
    assert.equal(c.segment(mid, mid.clone().addScaledVector(right, r.inner_r + 60)), r.name, `${r.name} 環身應有碰撞`);
  }
});

test('任務：四種機型跟著教練提示都能依序穿過光環，途中不會撞上任何實體', async () => {
  const c = await collisionReady;
  const rings = skyRings();
  for (const entry of AIRCRAFT_CATALOG) {
    const def = buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()?.landmarks ?? [], aircraft: entry }).find((m) => m.id === SKY_ISLES_MISSION_ID);
    assert.ok(def, '任務目錄應包含浮光群島');
    assert.equal(def.objectives.length, rings.length);
    const prev = new THREE.Vector3();
    const now = new THREE.Vector3();
    let started = false;
    let hit: string | null = null;
    const closest = rings.map(() => Infinity);
    const r = flyWithCoach(def, entry, {
      maxSec: 900,
      onFrame: (p) => {
        now.set(p.x, p.y, p.z);
        if (started) hit ??= c.segment(prev, now);
        prev.copy(now);
        started = true;
        rings.forEach((g, i) => (closest[i] = Math.min(closest[i], Math.hypot(p.x - g.worldX, p.y - g.alt, p.z - g.worldZ))));
      },
    });
    assert.equal(r.status, 'completed', `${entry.shortName} 停在「${r.activeObjective}」：${r.result?.failReason ?? '逾時'}`);
    assert.equal(hit, null, `${entry.shortName} 途中撞上 ${hit}`);
    assert.ok(def.parTimeSec && r.elapsedSec < def.parTimeSec, `${entry.shortName} 用時 ${r.elapsedSec.toFixed(0)} 秒，標準 ${def.parTimeSec} 秒`);
    // 最後一座在 350 m 外就結束任務，不列入「從環內通過」的檢查
    const span = entry.config.reference.span / 2;
    closest.slice(0, -1).forEach((d, i) => assert.ok(d + span < rings[i].inner_r + 5, `${entry.shortName} 距「${rings[i].name}」中心 ${d.toFixed(0)} m`));
  }
});

test('天鯨航線：不穿過島嶼、建物與光環', () => {
  WHALE_PATHS.forEach((path, k) => {
    const curve = new THREE.CatmullRomCurve3(path.map(([x, y, z]) => new THREE.Vector3(x, y, z)), true, 'centripetal');
    const sides = k === 0 ? [0, 150] : [0];
    for (let i = 0; i < 500; i++) {
      const p = curve.getPointAt(i / 500);
      const t = curve.getTangentAt(i / 500);
      for (const side of sides) {
        const x = p.x - t.z * side;
        const z = p.z + t.x * side;
        for (const isle of SKY_ISLES.isles) {
          const top = isle.alt + (isle.id === SKY_ISLES.tree.isle ? SKY_ISLES.tree.height + 40 : 130);
          if (p.y - 60 > top || p.y + 60 < isle.alt - isle.depth) continue;
          assert.ok(Math.hypot(x - isle.x, z - isle.z) > isle.r + 150, `航線 ${k} 太靠近 ${isle.id}`);
        }
        for (const r of SKY_ISLES.rings) assert.ok(Math.hypot(x - r.x, p.y - r.alt, z - r.z) > r.inner_r + 130, `航線 ${k} 太靠近 ${r.name}`);
      }
    }
  });
});
