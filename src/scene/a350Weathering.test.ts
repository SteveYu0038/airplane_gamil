import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

type Gltf = {
  nodes: { name?: string; mesh?: number }[];
  meshes: { primitives: { attributes: Record<string, number>; material: number }[] }[];
  materials: { name: string; pbrMetallicRoughness?: { roughnessFactor?: number; metallicFactor?: number } }[];
  images: unknown[];
};

test('A350-1000 使用痕跡以頂點色呈現，起落架艙門與機腹同材質（v29）', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const prims = (name: string) => {
    const mesh = json.nodes.find((n) => n.name === name)?.mesh;
    assert.ok(mesh !== undefined, `缺少節點 ${name}`);
    return json.meshes[mesh].primitives;
  };
  const materials = (name: string) => prims(name).map((p) => json.materials[p.material].name);

  for (const side of ['L', 'R']) {
    for (const part of ['Engine6_Cowl', 'Engine6_Sleeve', 'Engine6_Core', 'Engine6_Pylon', 'MainDoor']) {
      for (const p of prims(`SLX_A350_${part}_${side}`)) assert.ok(p.attributes.COLOR_0 !== undefined, `${part}_${side} 有頂點色`);
    }
    for (const door of ['MainDoor', 'NoseDoor']) {
      const names = materials(`SLX_A350_${door}_${side}`);
      assert.ok(names.includes('M_SLX_EarthGold'), `${door}_${side} 外側與機腹同材質`);
      assert.ok(!names.includes('M_SLX_PearlWhite'), `${door}_${side} 不再是白色`);
    }
  }
  assert.ok(prims('SLX_A350_Belly_Fairing').every((p) => p.attributes.COLOR_0 !== undefined));
  // 貼圖顯示記憶體已達 89%，使用痕跡不得以新貼圖實作
  assert.equal(json.images.length, 16);
});

test('A350-1000 v65～v66：進氣道與外涵道內壁為霧面襯裡，尾噴口用排氣金屬，輪胎以頂點色分深淺', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const find = (node: string, material: string) => {
    const mesh = json.nodes.find((n) => n.name === node)?.mesh;
    assert.ok(mesh !== undefined, `缺少節點 ${node}`);
    const p = json.meshes[mesh].primitives.find((q) => json.materials[q.material].name === material);
    assert.ok(p, `${node} 使用 ${material}`);
    assert.ok(p.attributes.COLOR_0 !== undefined, `${node} 的 ${material} 有頂點色`);
  };
  for (const side of ['L', 'R']) {
    find(`SLX_A350_Engine6_Cowl_${side}`, 'M_SLX_InletLiner');
    // v66：外涵道內壁沿用襯裡，噴嘴與尾錐改用排氣金屬
    find(`SLX_A350_Engine6_Sleeve_${side}`, 'M_SLX_InletLiner');
    find(`SLX_A350_Engine6_Core_${side}`, 'M_SLX_ExhaustMetal');
    find(`SLX_A350_NoseWheel_${side}`, 'M_SLX_Tire');
    for (const axle of ['F', 'M', 'A']) {
      for (const pos of ['In', 'Out']) find(`SLX_A350_MainWheel_${axle}_${pos}_${side}`, 'M_SLX_Tire');
    }
  }
});

test('A350-1000 v68：風扇葉片為緞面金屬、整流罩為深色漆，葉根與後方導流葉片以頂點色壓暗', () => {
  const buf = readFileSync('public/models/airbus_a350_1000.glb');
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as Gltf;
  const prims = (name: string) => {
    const mesh = json.nodes.find((n) => n.name === name)?.mesh;
    assert.ok(mesh !== undefined, `缺少節點 ${name}`);
    return json.meshes[mesh].primitives;
  };
  const surface = (name: string) => {
    const m = json.materials.find((k) => k.name === name);
    assert.ok(m?.pbrMetallicRoughness, `缺少材質 ${name}`);
    return m.pbrMetallicRoughness;
  };
  // 粗糙度太低時葉片會像鏡子，上半映藍天、下半全黑
  assert.ok((surface('M_SLX_FanBlades').roughnessFactor ?? 1) > 0.4);
  assert.equal(surface('M_SLX_SpinnerPaint').metallicFactor, 0);
  for (const side of ['L', 'R']) {
    for (const [part, material] of [['Fan', 'M_SLX_FanBlades'], ['OGV', 'M_SLX_Titanium']]) {
      const [p, ...rest] = prims(`SLX_A350_Engine6_${part}_${side}`);
      assert.equal(rest.length, 0, `${part}_${side} 為單一 primitive`);
      assert.equal(json.materials[p.material].name, material);
      assert.ok(p.attributes.COLOR_0 !== undefined, `${part}_${side} 有頂點色`);
    }
    assert.equal(json.materials[prims(`SLX_A350_Engine6_Spinner_${side}`)[0].material].name, 'M_SLX_SpinnerPaint');
  }
});
