import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addGlassRooms, applyAirportGlass, prepareAirportGlass } from './airportGlass';

/** 朝 +Z 的玻璃帶：x0～x0+w、y0～y0+h，分成 n 段 */
function band(x0: number, y0: number, w: number, h: number, n = 1): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, n, 1);
  g.translate(x0 + w / 2, y0 + h / 2, 0);
  return g;
}

test('玻璃帶：相連的面共用同一組室內尺寸，分開的面各自獨立', () => {
  const g = mergeGeometries([band(0, 0.5, 12, 3, 4), band(12, 0.5, 6, 3), band(0, 5, 18, 2.5)])!;
  addGlassRooms(g);
  const a = g.getAttribute('aGlRoom');
  const pos = g.getAttribute('position');
  assert.equal(a.count, pos.count);
  for (let i = 0; i < a.count; i++) {
    const low = pos.getY(i) < 4;
    assert.ok(Math.abs(a.getX(i) - (low ? 0.5 : 5)) < 1e-5, '底高');
    assert.ok(Math.abs(a.getY(i) - (low ? 3.5 : 7.5)) < 1e-5, '頂高');
    assert.ok(Math.abs(a.getW(i) - 18) < 1e-5, `長度 ${a.getW(i)}`);
  }
});

test('沿牆起點與著色器同一公式：dot(xz, 切線) − 起點 介於 0 與長度之間', () => {
  for (const turn of [0, 0.7, Math.PI / 2, 2.6, -1.9]) {
    const g = band(5, 0, 20, 3, 3);
    g.rotateY(turn);
    g.translate(300, 0, -120);
    addGlassRooms(g);
    const [a, pos, nor] = [g.getAttribute('aGlRoom'), g.getAttribute('position'), g.getAttribute('normal')];
    const s = Array.from({ length: a.count }, (_, i) => pos.getX(i) * nor.getZ(i) - pos.getZ(i) * nor.getX(i) - a.getZ(i));
    assert.ok(Math.abs(Math.min(...s)) < 1e-3 && Math.abs(Math.max(...s) - 20) < 1e-3, `轉 ${turn}：${Math.min(...s)}～${Math.max(...s)}`);
  }
});

test('朝上的採光罩長度為 0；只處理航廈玻璃材質，重複呼叫不重算', () => {
  const roof = new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2);
  addGlassRooms(roof);
  const a = roof.getAttribute('aGlRoom');
  for (let i = 0; i < a.count; i++) assert.equal(a.getW(i), 0);
  addGlassRooms(roof);
  assert.equal(roof.getAttribute('aGlRoom'), a);

  const root = new THREE.Group();
  const glass = new THREE.Mesh(band(0, 0, 3, 3), new THREE.MeshStandardMaterial({ name: 'M_APT_Glass' }));
  const wall = new THREE.Mesh(band(0, 0, 3, 3), new THREE.MeshStandardMaterial({ name: 'M_APT_Concrete' }));
  root.add(glass, wall);
  prepareAirportGlass(root);
  assert.ok(glass.geometry.getAttribute('aGlRoom'));
  assert.equal(wall.geometry.getAttribute('aGlRoom'), undefined);
});

test('室內計算的輸入夾在玻璃帶範圍內，避免遠處多重取樣外插造成亮度溢位', () => {
  const mat = new THREE.MeshStandardMaterial();
  applyAirportGlass(mat);
  const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: 'void main() {\n#include <metalnessmap_fragment>\n}' };
  mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  assert.ok(shader.fragmentShader.includes('glRoom(v, n, vGlS, clamp(vGlP.y, vGlR.x, vGlR.y), dist, px, pane)'));
  assert.ok(!/pow\(1\.0 - facing/.test(shader.fragmentShader), '負數的次方在 GLSL 沒有定義');
});
