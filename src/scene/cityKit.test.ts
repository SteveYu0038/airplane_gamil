import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { FACADE_TYPES, VIEWS, bakeFacadeAtlas } from './buildings/facadeAtlas';
import type { CityKit } from './buildings/kitStore';
import { pickKitName, type CityStyle } from './cityDetail';
import { FOOTPRINT } from './buildings/catalog';

// city_kit v03：套件節點名稱與選型
const glb = readFileSync(new URL('../../public/models/city_kit.glb', import.meta.url));
const jsonLen = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.toString('utf8', 20, 20 + jsonLen)) as { nodes: Array<{ name?: string }> };
const names = new Set(gltf.nodes.map((n) => n.name ?? ''));
const has = (n: string) => names.has(n);

const V01 = ['TW_Apartment_5F_A', 'TW_Apartment_6F_B', 'TW_Apartment_4F_C', 'TW_Townhouse_Row', 'TW_Arcade_Row', 'TW_Residential_20F', 'TW_Office_28F', 'TW_Temple', 'TW_School'];
const V02 = ['TW_Apartment_8F_D', 'TW_Huasha_12F', 'TW_South_Townhouse_Row', 'TW_South_Arcade_Row', 'TW_Baroque_Row', 'TW_Factory_Metal', 'TW_Sanheyuan'];

const V03 = ['TW_Office_Glass_24F', 'TW_Office_Stone_16F', 'TW_Residential_30F', 'TW_Complex_15F', 'TW_Mall_9F', 'TW_Minnan_House', 'TW_Coral_House', 'TW_Yanglou'];

test('套件含 v01、v02 全部元件（名稱不變）與 v03 新元件', () => {
  for (const n of [...V01, ...V02, ...V03]) assert.ok(has(n), `缺少 ${n}`);
});

test('立面圖集與底面尺寸表涵蓋相同的種類，且都在套件內', () => {
  for (const n of FACADE_TYPES) {
    assert.ok(has(n), `套件缺少 ${n}`);
    assert.ok(FOOTPRINT[n].w > 4.5 && FOOTPRINT[n].d > 10, `${n} 沒有底面尺寸`);
  }
  assert.equal(Object.keys(FOOTPRINT).length, FACADE_TYPES.length);
});

function sample(style: CityStyle, n = 4000) {
  const count = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const x = (i % 97) * 31.7 - 1500;
    const z = Math.floor(i / 97) * 29.3 + (style === 'south' ? 100000 : 0);
    const floors = 2 + (i % 7);
    const name = pickKitName({ kind: 'low', x, z, w: 14 + (i % 17), d: 12 + (i % 19), h: floors * 3.2, floors, style }, has);
    assert.ok(has(name), `選到不存在的元件 ${name}`);
    count.set(name, (count.get(name) ?? 0) + 1);
  }
  return count;
}

test('選型只回傳套件內元件，且各地區風格不同', () => {
  const north = sample('north');
  const south = sample('south');
  const island = sample('island');
  assert.ok((south.get('TW_South_Townhouse_Row') ?? 0) > 200, '南部應以南部透天為主');
  assert.ok((north.get('TW_South_Townhouse_Row') ?? 0) === 0, '北部不用南部透天');
  assert.ok((north.get('TW_Apartment_8F_D') ?? 0) > 0, '7–8 層用華廈 8F');
  assert.ok((island.get('TW_Baroque_Row') ?? 0) > 0);
  assert.equal(north.get('TW_Sanheyuan') ?? 0, 0, '北部都市不放三合院');
  assert.ok((south.get('TW_Sanheyuan') ?? 0) + (south.get('TW_Factory_Metal') ?? 0) > 0);
});

test('高樓依高度分級，同一級內有多種外形，且位置相同時結果固定', () => {
  const pick = (h: number, i: number) => pickKitName({ kind: 'tower', x: i * 37.3, z: i * 53.9, w: 30, d: 30, h, floors: Math.round(h / 3.3) }, has);
  const kinds = (h: number) => {
    const s = new Set<string>();
    for (let i = 0; i < 400; i++) {
      assert.equal(pick(h, i), pick(h, i));
      s.add(pick(h, i));
    }
    return [...s].sort();
  };
  assert.deepEqual(kinds(120), ['TW_Office_28F', 'TW_Office_Glass_24F', 'TW_Residential_30F']);
  assert.deepEqual(kinds(85), ['TW_Office_Stone_16F', 'TW_Residential_20F', 'TW_Residential_30F']);
  assert.deepEqual(kinds(60), ['TW_Office_Stone_16F', 'TW_Residential_20F']);
  assert.deepEqual(kinds(45), ['TW_Complex_15F', 'TW_Huasha_12F']);
});

test('套件缺 v02 元件時退回 v01 元件（相容舊套件）', () => {
  const v01 = (n: string) => V01.includes(n);
  for (const style of ['north', 'south', 'island'] as const) {
    for (let i = 0; i < 500; i++) {
      const floors = 2 + (i % 7);
      const n = pickKitName({ kind: i % 9 === 0 ? 'tower' : 'low', x: i * 13.1, z: i * 7.7, w: 25, d: 24, h: i % 9 === 0 ? 45 + (i % 80) : floors * 3.2, floors, style }, v01);
      assert.ok(v01(n), `${style} 退回失敗：${n}`);
    }
  }
});

test('量化頂點屬性（int8 法線、uint16 UV）會還原成浮點', async () => {
  const THREE = await import('three');
  const { attrToFloat } = await import('./buildings/kitStore');
  const uv = new THREE.BufferAttribute(new Uint16Array([0, 65535, 32768, 16384]), 2, true);
  const f = attrToFloat(uv);
  assert.ok(Math.abs(f[1] - 1) < 1e-6 && Math.abs(f[2] - 0.5) < 1e-3, `UV 未還原：${Array.from(f)}`);
  const nor = new THREE.BufferAttribute(new Int8Array([127, 0, -127]), 3, true);
  assert.deepEqual(Array.from(attrToFloat(nor)).map((v) => Math.round(v)), [1, 0, -1]);
});

test('立面圖集分多幀烘焙：每一步只畫一種建築，並還原繪製狀態', () => {
  const box = new THREE.BoxGeometry(10, 12, 8).translate(0, 6, 0);
  const geo = {
    pos: box.attributes.position.array as Float32Array,
    nor: box.attributes.normal.array as Float32Array,
    uv: box.attributes.uv.array as Float32Array,
    index: Uint32Array.from(box.index!.array),
    min: new THREE.Vector3(-5, 0, -4),
    max: new THREE.Vector3(5, 12, 4),
    size: new THREE.Vector3(10, 12, 8),
  };
  const kit = { geos: Object.fromEntries(FACADE_TYPES.map((t) => [t, geo])), material: new THREE.MeshStandardMaterial() } as unknown as CityKit;
  let renders = 0;
  let target: unknown = null;
  const renderer = {
    autoClear: true,
    shadowMap: { enabled: true },
    getRenderTarget: () => target,
    setRenderTarget: (t: unknown) => (target = t),
    getClearColor: (c: THREE.Color) => c.set(0x123456),
    getClearAlpha: () => 1,
    setClearColor: () => {},
    clear: () => {},
    render: () => renders++,
  };
  const bake = bakeFacadeAtlas(renderer as unknown as THREE.WebGLRenderer, kit);
  const perStep: number[] = [];
  let r = bake.next();
  for (; ; r = bake.next()) {
    perStep.push(renders);
    renders = 0;
    assert.equal(target, null, '每一步都要還原繪製目標');
    assert.ok(renderer.autoClear && renderer.shadowMap.enabled);
    if (r.done) break;
  }
  // 每個視角的底色與窗光各畫一次、再各縮小貼入圖集一次
  assert.deepEqual(perStep, FACADE_TYPES.map(() => VIEWS * 4));
  assert.equal(r.done && r.value.dims.length, FACADE_TYPES.length);
});
