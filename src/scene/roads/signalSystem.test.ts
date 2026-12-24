import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { setNightFactor } from '../night/nightLights';
import { RoadKind, type RoadLine } from './roadTiles';
import { SignalPlanner } from './signalPlan';
import { SignalSystem, createPostGeometry } from './signalSystem';

const RECT = { minX: 30000, maxX: 40000, minZ: 30000, maxZ: 40000 };
/** 間距 250 m 的棋盤式道路，每個交叉點都有號誌 */
function town(count = 9) {
  const lines: RoadLine[] = [];
  const at: number[] = [];
  const o = 34000;
  const road = (pts: number[]) => lines.push({ kind: RoadKind.secondary, bridge: false, pts: new Float32Array(pts) });
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      const [x, z] = [o + i * 250, o + j * 250];
      at.push(x, z);
      if (i + 1 < count) road([x, z, x + 250, z]);
      if (j + 1 < count) road([x, z, x, z + 250]);
    }
  }
  const p = new SignalPlanner(lines, at);
  p.step(() => false);
  return { lines, junctions: p.junctions };
}
function system(skip?: (x: number, z: number) => boolean) {
  const { lines, junctions } = town();
  const s = new SignalSystem(() => 12, { value: new THREE.Vector2() });
  s.setDistance(6000);
  s.addTile('a', RECT, lines, junctions, skip);
  const run = (cam: THREE.Vector3) => {
    for (let i = 0; i < 60; i++) s.update(cam, 0.6, 50);
    assert.equal(s.getStats().pending, 0);
  };
  const glow = () => s.group.children.filter((c): c is THREE.Points => (c as THREE.Points).isPoints);
  const posts = (lod: number) => s.group.getObjectByName(`SignalPosts_${lod}`) as THREE.InstancedMesh;
  return { s, run, glow, posts, count: junctions.reduce((n, j) => n + j.posts.length, 0) };
}

test('號誌桿模型：近景與中景的面數精簡，沒有退化三角形；三色燈在兩面，由駕駛人看左起為紅、黃、綠', () => {
  for (const [fine, limit] of [[true, 900], [false, 160]] as const) {
    const g = createPostGeometry(fine);
    const tris = g.index!.count / 3;
    assert.ok(tris < limit, `${tris} 面`);
    const p = g.getAttribute('position');
    const part = g.getAttribute('aPart');
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    /** 燈面的中心與面積法線 */
    const lens = new Map<number, { x: number; n: THREE.Vector3; count: number }>();
    for (let i = 0; i < g.index!.count; i += 3) {
      const v = [0, 1, 2].map((k) => g.index!.getX(i + k));
      a.fromBufferAttribute(p, v[0]);
      b.fromBufferAttribute(p, v[1]).sub(a);
      c.fromBufferAttribute(p, v[2]).sub(a);
      const n = b.clone().cross(c);
      assert.ok(n.length() > 1e-8, `第 ${i / 3} 面退化`);
      const id = part.getX(v[0]);
      if (id % 10 < 2 || id % 10 > 4) continue;
      const l = lens.get(id) ?? { x: 0, n: new THREE.Vector3(), count: 0 };
      l.x += a.x;
      l.n.add(n);
      l.count++;
      lens.set(id, l);
    }
    assert.equal(lens.size, 6);
    const x = (id: number) => lens.get(id)!.x / lens.get(id)!.count;
    // 正面朝 −z：看的人面向 +z，左手邊為 +x
    assert.ok(lens.get(2)!.n.z < 0 && x(2) > x(3) && x(3) > x(4), '正面');
    // 背面朝 +z：左手邊為 −x
    assert.ok(lens.get(12)!.n.z > 0 && x(12) < x(13) && x(13) < x(14), '背面');
  }
});

test('近處顯示號誌桿，遠處只有燈光；離開後釋放', () => {
  setNightFactor(0);
  const { s, run, glow, posts, count } = system();
  try {
    run(new THREE.Vector3(35000, 40, 35000));
    assert.equal(s.getStats().signals, count);
    const [near, mid] = [posts(0).count, posts(1).count];
    assert.ok(near > 0 && mid > near && near + mid < count, `${near}／${mid}／${count}`);
    // 實例的位置加上網格原點為世界座標，桿底在路面高度
    const m = new THREE.Matrix4();
    posts(0).getMatrixAt(0, m);
    const at = new THREE.Vector3().setFromMatrixPosition(m).add(posts(0).position);
    assert.ok(Math.hypot(at.x - 35000, at.z - 35000) < 300 && at.y === 12);
    assert.ok(Math.abs(m.determinant() - 1) < 1e-5, '只有旋轉與平移，沒有鏡射');
    // 3.5 km 外：白天不需要，夜間仍有燈光
    run(new THREE.Vector3(41000, 40, 35000));
    assert.equal(posts(0).count + posts(1).count, 0);
    assert.equal(glow().length, 0);
    setNightFactor(1);
    run(new THREE.Vector3(41000, 40, 35000));
    assert.ok(glow().some((g) => g.visible));
    run(new THREE.Vector3(60000, 40, 60000));
    assert.equal(glow().length, 0);
    assert.equal(s.getStats().signals, 0);
  } finally {
    setNightFactor(0);
    s.dispose();
  }
});

test('機場與地標場地內不設號誌；關閉道路時不顯示；移除分塊後清空', () => {
  const { s, run, posts, glow } = system((x) => x < 35000);
  run(new THREE.Vector3(35000, 40, 35000));
  const m = new THREE.Matrix4();
  for (const lod of [0, 1]) {
    for (let i = 0; i < posts(lod).count; i++) {
      posts(lod).getMatrixAt(i, m);
      assert.ok(m.elements[12] + posts(lod).position.x >= 35000);
    }
  }
  s.setDistance(0);
  assert.ok(!s.group.visible);
  s.setDistance(6000);
  s.removeTile('a');
  s.update(new THREE.Vector3(35000, 40, 35000), 0.6, 50);
  assert.equal(glow().length, 0);
  assert.equal(posts(0).count + posts(1).count, 0);
  s.dispose();
});
