import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAIN_AIRPORT_EXITS } from './airfieldDetails';
import { planParkedAircraft, REGIONAL_AIRPORTS, type ParkedStand } from './airportSite';
import { AIRPORT_SITES, getAirports, sampleTerrainHeight, setWorldDataForTesting } from '../sim/terrainData';
import { loadWorldFixture } from '../sim/worldFixture';

// 機場套件 v08：共用套件（通用元件、主機場、停放客機、全部材質）與五座機場的場站檔
interface Gltf {
  nodes: Array<{ name?: string; extras?: Record<string, unknown>; children?: number[]; mesh?: number }>;
  meshes: Array<{ primitives: Array<{ indices: number; attributes: Record<string, number> }> }>;
  accessors: Array<{ count: number }>;
  materials: Array<{ name: string }>;
  images?: unknown[];
}
function gltfJson(name: string): Gltf {
  const buf = readFileSync(new URL(`../../public/models/${name}.glb`, import.meta.url));
  assert.equal(buf.readUInt32LE(0), 0x46546c67, '不是 GLB 檔');
  const len = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, '第一個區塊應為 JSON');
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}
const siteOf = (g: Gltf, id: string) => {
  const root = g.nodes.find((n) => n.name === `APT_Site_${id}`);
  assert.ok(root, `缺少 APT_Site_${id}`);
  return { root: root!, kids: (root!.children ?? []).map((i) => g.nodes[i].name ?? '') };
};
const kit = gltfJson('airport_kit');
const regional = Object.keys(REGIONAL_AIRPORTS);

test('共用套件：主題島使用的通用元件、停放客機與材質樣板齊全；其他機場的場站不在共用套件內', () => {
  const names = new Set(kit.nodes.map((n) => n.name));
  for (const n of ['APT_Terminal_S', 'APT_JetBridge', 'APT_Tower', 'APT_Hangar', 'APT_Materials', 'APT_acft_N', 'APT_acft_W', 'APT_Site_main']) assert.ok(names.has(n), `缺少 ${n}`);
  for (const id of regional) assert.ok(!names.has(`APT_Site_${id}`), `${id} 應在自己的檔案`);
});

test('五座機場的場站檔：節點齊全、不含貼圖，材質全部由共用套件提供', () => {
  assert.deepEqual([...regional].sort(), ['hualien', 'kaohsiung', 'kinmen', 'penghu', 'songshan']);
  const shared = new Set(kit.materials.map((m) => m.name));
  for (const id of regional) {
    const g = gltfJson(`airport_${id}`);
    const { root, kids } = siteOf(g, id);
    assert.equal(root.extras?.version, 'v08');
    for (const n of ['Pavement', 'Terminals', 'Tower', 'Buildings']) assert.ok(kids.includes(`Collider_APT_${id}_${n}`), `${id} 缺少 ${n}`);
    for (const n of ['JetBridges', 'Markings', 'GSE', 'Facade', 'Cars', 'Lights']) assert.ok(kids.includes(`APT_${id}_Near_${n}`), `${id} 缺少近景 ${n}`);
    assert.equal(g.images?.length ?? 0, 0, `${id} 不應內嵌貼圖`);
    for (const m of g.materials) assert.ok(shared.has(m.name), `${id} 的材質 ${m.name} 不在共用套件`);
    // 場站沿用有貼圖的材質，因此每個網格都要保留 UV
    for (const mesh of g.meshes) for (const p of mesh.primitives) assert.ok('TEXCOORD_0' in p.attributes, `${id} 有網格缺 UV`);
  }
});

test('連接道標誌牌位置與場站檔 extras.exits 相同', () => {
  assert.deepEqual([...MAIN_AIRPORT_EXITS], JSON.parse(siteOf(kit, 'main').root.extras!.exits as string));
  for (const id of regional) assert.deepEqual([...REGIONAL_AIRPORTS[id].exits], JSON.parse(siteOf(gltfJson(`airport_${id}`), id).root.extras!.exits as string), id);
});

test('空機位：模型端（地勤車、收回的空橋）與遊戲端（停放客機）判定一致', () => {
  for (const id of ['main', ...regional]) {
    const x = siteOf(id === 'main' ? kit : gltfJson(`airport_${id}`), id).root.extras!;
    const stands = JSON.parse(x.stands as string) as ParkedStand[];
    const parked = new Set(planParkedAircraft(stands).map((p) => p.stand));
    assert.deepEqual(stands.flatMap((s, i) => (parked.has(s) ? [] : [i])), JSON.parse(x.vacant as string), id);
  }
});

test('場站範圍：機位都在航廈側且在場站矩形內，矩形內地形已壓平到機場標高', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    for (const a of getAirports()) {
      const reg = REGIONAL_AIRPORTS[a.id];
      if (!reg) continue;
      const { root } = siteOf(gltfJson(`airport_${a.id}`), a.id);
      const rect = JSON.parse(root.extras!.rect as string) as [number, number, number, number];
      const stands = JSON.parse(root.extras!.stands as string) as ParkedStand[];
      assert.ok(stands.length >= 6, `${a.id} 機位 ${stands.length}`);
      const layout = AIRPORT_SITES.filter((s) => s.airport === a.id);
      const boxes = layout.length ? layout : [a.site!];
      const inside = (c: number, l: number) => boxes.some((s) => s.flatten && c >= s.cross[0] && c <= s.cross[1] && l >= s.along[0] && l <= s.along[1]);
      const t = (a.heading_deg * Math.PI) / 180;
      const height = (c: number, l: number) => sampleTerrainHeight(a.x + Math.sin(t) * l + Math.cos(t) * c, a.z - Math.cos(t) * l + Math.sin(t) * c);
      for (const [cross, along] of stands) {
        assert.equal(Math.sign(cross), reg.side, `${a.id} 機位在錯誤的一側`);
        assert.ok(cross >= rect[0] && cross <= rect[2] && along >= rect[1] && along <= rect[3]);
        assert.ok(inside(cross, along), `${a.id} 機位 (${cross}, ${along}) 不在壓平範圍`);
        assert.ok(Math.abs(height(cross, along) - a.elevation_m) < 0.05, `${a.id} 機位地面未壓平`);
      }
      // 連接道（跑道旁 75 m）也要平整，否則鋪面會被地形穿出
      for (const e of reg.exits) assert.ok(Math.abs(height(reg.side * 75, e) - a.elevation_m) < 0.05, `${a.id} 連接道 ${e} 地面未壓平`);
    }
  } finally {
    setWorldDataForTesting(null);
  }
});
