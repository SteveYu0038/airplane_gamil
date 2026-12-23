import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 機場套件 GLB（v06）：讀取 glTF JSON 區塊，檢查各機場場站節點與遊戲端約定的名稱
function gltfJson(path: string): { nodes: Array<{ name?: string; extras?: Record<string, unknown>; children?: number[] }> } {
  const buf = readFileSync(path);
  assert.equal(buf.readUInt32LE(0), 0x46546c67, '不是 GLB 檔');
  const len = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, '第一個區塊應為 JSON');
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

test('機場套件：六座機場都有場站節點，高雄與澎湖為 v05', () => {
  const g = gltfJson(new URL('../../public/models/airport_kit.glb', import.meta.url).pathname);
  const byName = new Map(g.nodes.map((n) => [n.name, n]));
  for (const id of ['main', 'songshan', 'hualien', 'kinmen', 'kaohsiung', 'penghu']) {
    assert.ok(byName.has(`APT_Site_${id}`), `缺少 APT_Site_${id}`);
  }
  for (const id of ['kaohsiung', 'penghu']) {
    const root = byName.get(`APT_Site_${id}`)!;
    assert.equal(root.extras?.version, 'v05');
    const kids = (root.children ?? []).map((i) => g.nodes[i].name ?? '');
    assert.ok(kids.includes(`Collider_APT_${id}_Terminals`), `${id} 缺少航廈`);
    assert.ok(kids.includes(`Collider_APT_${id}_Tower`), `${id} 缺少塔台`);
    assert.ok(kids.some((n) => n.startsWith(`APT_${id}_JetBridge_`)), `${id} 缺少空橋`);
  }
  // v02 通用元件（其他程式仍依名稱取用）
  for (const n of ['APT_Terminal_L', 'APT_Terminal_S', 'APT_JetBridge', 'APT_Tower', 'APT_Hangar']) assert.ok(byName.has(n), `缺少 ${n}`);
});
