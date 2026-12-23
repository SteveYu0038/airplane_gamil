import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { MAIN_AIRPORT_EXITS } from './airfieldDetails';
import { PARKED_TINTS, parkedMatrix, planParkedAircraft, type ParkedStand } from './mainAirport';
import { AIRPORT_SITES } from '../sim/terrainData';

// 主機場場站（機場套件 v06 的 APT_Site_main）：GLB 與程式端約定的節點、extras、停放位置
interface GltfNode {
  name?: string;
  extras?: Record<string, unknown>;
  children?: number[];
}
function gltfNodes(): GltfNode[] {
  const buf = readFileSync(new URL('../../public/models/airport_kit.glb', import.meta.url));
  const len = buf.readUInt32LE(12);
  return (JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as { nodes: GltfNode[] }).nodes;
}

const nodes = gltfNodes();
const root = nodes.find((n) => n.name === 'APT_Site_main')!;
const stands = JSON.parse(root.extras!.stands as string) as ParkedStand[];

test('主機場場站：節點齊全，近景細部以 _Near_ 命名與遠景分開', () => {
  assert.equal(root.extras!.version, 'v06');
  const kids = (root.children ?? []).map((i) => nodes[i].name ?? '');
  for (const n of ['Pavement', 'Terminals', 'Tower', 'Buildings', 'Hangars']) assert.ok(kids.includes(`Collider_APT_main_${n}`), `缺少 ${n}`);
  for (const n of ['JetBridges', 'Markings', 'GSE', 'Facade', 'Cars', 'Lights']) assert.ok(kids.includes(`APT_main_Near_${n}`), `缺少近景 ${n}`);
  for (const k of ['N', 'W']) assert.ok(nodes.some((n) => n.name === `APT_acft_${k}`), `缺少停放客機 ${k}`);
});

test('主機場連接道標誌牌位置與 GLB extras.exits 相同', () => {
  assert.deepEqual([...MAIN_AIRPORT_EXITS], JSON.parse(root.extras!.exits as string));
});

test('停放客機：全部在場站壓平範圍內、離跑道中心線 200 m 以上，配置固定', () => {
  const site = AIRPORT_SITES.find((s) => s.airport === 'main')!;
  assert.ok(stands.length >= 40);
  for (const [cross, along, , kind] of stands) {
    assert.ok(cross > 200 && cross < site.cross[1], `機位 cross ${cross}`);
    assert.ok(along > site.along[0] && along < site.along[1], `機位 along ${along}`);
    assert.ok(kind === 'N' || kind === 'W');
  }
  const a = planParkedAircraft(stands);
  assert.deepEqual(a, planParkedAircraft(stands));
  assert.ok(a.length > stands.length * 0.5 && a.length < stands.length, `停放 ${a.length}／${stands.length}`);
  assert.ok(a.every((p) => PARKED_TINTS.includes(p.tint)));
});

test('停放客機朝向：方位 90° 時機鼻（模型 −Z）指向航向右側（+X）', () => {
  const nose = new THREE.Vector3(0, 0, -1).transformDirection(parkedMatrix([500, 100, 90, 'W']));
  assert.ok(nose.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-6);
  const p = new THREE.Vector3().setFromMatrixPosition(parkedMatrix([500, 100, 90, 'W']));
  assert.deepEqual([p.x, p.z], [500, -100]);
});
