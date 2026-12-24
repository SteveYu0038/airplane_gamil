import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { AutopilotStatus } from '../sim/autopilot';
import { useBackFaceShadow } from './airbusModel';
import { fcuTexts } from './cockpitDisplaysWide';
import { readGlbPoints, type Point } from './glbTestPoints';

// 第 5 次 Mac 檢核的修正（v34）。模型座標：機頭朝 −Z、上為 +Y，左翼在 −X
const model = readGlbPoints('public/models/airbus_a350_1000.glb');
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

test('機腹環向面板縫取樣夠密，兩點之間不會沉到弧面下', async () => {
  const seams = (await model)('SLX_A350_Belly_Seams');
  for (const station of [10.9, 7.0, 4.4, 1.6]) {
    const ring = seams.filter((p) => Math.abs(p[2] + station) < 0.012).sort((a, b) => a[0] - b[0]);
    assert.ok(ring.length > 60, `站位 ${station} 只有 ${ring.length} 點`);
    const bottom = ring.filter((p) => Math.abs(p[0]) < 2.2);
    let gap = 0;
    for (let i = 1; i < bottom.length; i++) gap = Math.max(gap, bottom[i][0] - bottom[i - 1][0]);
    assert.ok(gap < 0.08, `站位 ${station} 最大間距 ${gap.toFixed(3)} m`);
  }
});

test('右側尾翼標誌不是左側的鏡像：上半部的弧背偏向機尾', async () => {
  const points = await model;
  const upper = (list: Point[]) => mean(list.filter((p) => p[1] > 13 && p[1] < 14.5).map((p) => p[2]));
  const left = upper(points('SLX_A350_TailLogo_L'));
  const right = upper(points('SLX_A350_TailLogo_R'));
  assert.ok(right - left > 0.8, `左 ${left.toFixed(2)}、右 ${right.toFixed(2)}`);
});

test('遮光罩四個顯示窗各為一片，間隔 0.28 m', async () => {
  const quads = (await model)('SLX_A350_Cockpit_FCU_Display');
  assert.equal(quads.length, 24, '四個顯示窗加左右氣壓窗（v46）');
  const centres = [0, 1, 2, 3, 4, 5].map((k) => mean(quads.slice(k * 4, k * 4 + 4).map((p) => p[0]))).filter((x) => Math.abs(x) < 0.56).sort((a, b) => a - b);
  assert.equal(centres.length, 4);
  for (let k = 1; k < 4; k++) assert.ok(Math.abs(centres[k] - centres[k - 1] - 0.28) < 0.001);
});

test('遮光罩顯示自動駕駛目標值，未接通時顯示橫線', () => {
  const on = { enabled: true, targetSpeedKt: 247.6, targetHeadingDeg: 0, targetAltitudeFt: 3000 } as AutopilotStatus;
  assert.deepEqual(fcuTexts(on), ['248', '360', '03000', '-----']);
  assert.deepEqual(fcuTexts({ ...on, targetHeadingDeg: 45.2 }).slice(1, 2), ['045']);
  assert.deepEqual(fcuTexts({ ...on, enabled: false }), ['---', '---', '-----', '-----']);
  assert.deepEqual(fcuTexts(null), ['---', '---', '-----', '-----']);
});

test('機身與翼面的陰影圖只畫背光面，避免受光面自身陰影條紋', () => {
  const mats = [new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), new THREE.MeshStandardMaterial()];
  useBackFaceShadow(new THREE.Mesh(new THREE.BufferGeometry(), mats[0]));
  useBackFaceShadow(new THREE.Mesh(new THREE.BufferGeometry(), mats));
  for (const m of mats) {
    assert.equal(m.shadowSide, THREE.BackSide);
    assert.equal(m.clone().shadowSide, THREE.BackSide, '複製材質時會保留');
  }
});
