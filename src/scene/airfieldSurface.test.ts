import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { AIRFIELD_GRASS, setMowDirection, terrainDetailUniforms } from './terrainDetail';
import { applyPavementDetail, applyPaintWear, pavementWet, designatorGlyphsAvailable, thresholdStripes } from './pavementDetail';
import { centrelineColor, papiWhiteness, PAPI_OFFSETS_DEG } from './airportLights';
import { createLampField, setLampLevel } from './lampField';
import { REGIONAL_AIRPORTS, taxiLamps } from './airportSite';
import { COCKPIT_DIFFUSE, SKY_DIFFUSE, WATER_DIFFUSE_DEFINE, installSkyLight, useCockpitSkyLight, useWaterSkyLight } from './atmosphere/skyLight';
import { sunGlint } from './atmosphere/sunState';
import { sunShadowNormalBias } from './environmentRig';

// 第五輪：機場地面（鋪面、草皮、標線）、燈具與日照
function compile(mat: THREE.Material, lib: 'standard' | 'basic' = 'standard') {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib[lib].vertexShader,
    fragmentShader: THREE.ShaderLib[lib].fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  return shader;
}

test('機場草皮：標記值為負，與衛星影像（0）內插時不經過程序化配色（1）；割草方向取跑道右側', () => {
  assert.equal(AIRFIELD_GRASS, -1);
  setMowDirection(0);
  assert.ok(Math.abs(terrainDetailUniforms.uTDMow.value.x - 1) < 1e-6 && Math.abs(terrainDetailUniforms.uTDMow.value.y) < 1e-6);
  setMowDirection(90);
  assert.ok(Math.abs(terrainDetailUniforms.uTDMow.value.x) < 1e-6 && Math.abs(terrainDetailUniforms.uTDMow.value.y - 1) < 1e-6);
});

test('鋪面材質：每一種都注入機場座標與底色片段，且不再使用貼圖', () => {
  for (const kind of ['concrete', 'asphalt', 'taxiway'] as const) {
    const mat = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), normalMap: new THREE.Texture() });
    applyPavementDetail(mat, kind, { lengthM: 3000, widthM: 45 });
    assert.equal(mat.map, null);
    assert.equal(mat.normalMap, null);
    const s = compile(mat);
    assert.ok(s.vertexShader.includes('vPv = '), kind);
    assert.ok(s.fragmentShader.includes('pvRough'), kind);
  }
  const keys = (['runway', 'shoulder', 'concrete', 'asphalt', 'taxiway'] as const).map((kind) => {
    const mat = new THREE.MeshStandardMaterial();
    applyPavementDetail(mat, kind, { lengthM: 3000, widthM: 45, designatorMap: new THREE.Texture() });
    return mat.customProgramCacheKey();
  });
  assert.equal(new Set(keys).size, 5, '不同鋪面不可共用同一個著色器程式');
});

test('跑道標線：斑馬線條數依寬度（45 m 為每側 6 條、60 m 為 8 條），編號字元都有筆畫', () => {
  assert.equal(thresholdStripes(45).perSide, 6);
  assert.equal(thresholdStripes(60).perSide, 8);
  for (let n = 1; n <= 36; n++) for (const suffix of ['', 'L', 'R', 'C']) assert.ok(designatorGlyphsAvailable(String(n).padStart(2, '0') + suffix), `${n}${suffix}`);
});

test('標線漆面：線寬寫入 uniform，遠距改向鋪面色靠近', () => {
  const mat = new THREE.MeshStandardMaterial();
  applyPaintWear(mat, 0.12);
  const s = compile(mat);
  assert.equal(s.uniforms.uPvThin.value, 0.12);
  assert.ok(s.fragmentShader.includes('fwLine'));
});

test('PAPI：在 3° 下滑道上為兩白兩紅；過低全紅、過高全白；中間依序變化', () => {
  const whites = (elev: number) => [1, 2, 3, 4].reduce((n, u) => n + Math.round(papiWhiteness(u, 3, elev)), 0);
  assert.equal(whites(3), 2);
  assert.equal(whites(2.3), 0);
  assert.equal(whites(3.7), 4);
  assert.equal(whites(2.7), 1);
  assert.equal(whites(3.3), 3);
  // 靠跑道的燈（4）設定角最高：略低時先由它轉紅
  assert.equal(papiWhiteness(4, 3, 3), 0);
  assert.equal(papiWhiteness(1, 3, 3), 1);
  assert.ok(PAPI_OFFSETS_DEG.every((v, i) => i === 0 || v > PAPI_OFFSETS_DEG[i - 1]));
});

test('中心線燈：剩餘 900 m 起紅白相間、300 m 起全紅', () => {
  assert.equal(centrelineColor(1200, 1), 'white');
  assert.deepEqual([centrelineColor(600, 0), centrelineColor(600, 1)], ['white', 'red']);
  assert.deepEqual([centrelineColor(200, 0), centrelineColor(200, 1)], ['red', 'red']);
});

test('燈具群：逐盞寫入位置、尺寸與反向顏色；著色器注入點有命中', () => {
  const red = new THREE.Color(1, 0, 0);
  const white = new THREE.Color(1, 1, 1);
  const { mesh, material } = createLampField('T', [{ x: 1, y: 2, z: 3, radius: 0.1, flat: 0.2, forward: white, backward: red }], 0, new THREE.IcosahedronGeometry(1, 0));
  assert.deepEqual([...mesh.geometry.getAttribute('aBackward').array], [1, 0, 0]);
  assert.ok(Math.abs(mesh.geometry.getAttribute('aLamp').getY(0) - 0.2) < 1e-6);
  const s = compile(material, 'basic');
  assert.ok(s.vertexShader.includes('lampMin') && s.vertexShader.includes('aBackward'));
  setLampLevel(material, 0);
  assert.equal(material.color.r, 0);
  setLampLevel(material, 1);
  assert.ok(material.color.r > 1, '最亮時超過 1，由泛光產生光暈');
});

test('滑行道燈：六座機場的場站檔都有邊燈與中心線燈座標，且不在跑道道面上', () => {
  for (const id of ['main', ...Object.keys(REGIONAL_AIRPORTS)]) {
    const url = new URL(`../../public/models/${id === 'main' ? 'airport_kit' : `airport_${id}`}.glb`, import.meta.url);
    assert.ok(existsSync(url));
    const buf = readFileSync(url);
    const { nodes } = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8')) as { nodes: Array<{ name?: string; extras?: Record<string, string> }> };
    const extras = nodes.find((n) => n.name === `APT_Site_${id}`)!.extras!;
    const edge = JSON.parse(extras.taxi_edge) as number[];
    const centre = JSON.parse(extras.taxi_centre) as number[];
    assert.ok(edge.length >= 200 && edge.length % 2 === 0, `${id} 邊燈 ${edge.length / 2}`);
    assert.ok(centre.length >= 200 && centre.length % 2 === 0, `${id} 中心線燈 ${centre.length / 2}`);
    const lamps = taxiLamps(edge, centre);
    assert.equal(lamps.length, (edge.length + centre.length) / 2);
    assert.ok(lamps.every((l) => Math.abs(l.x) > 27), `${id} 有燈落在跑道上`);
  }
});

test('天空漫射光比例：著色器片段已改寫，座艙材質以 define 切換', () => {
  installSkyLight();
  const chunk = THREE.ShaderChunk.lights_fragment_maps;
  assert.ok(chunk.includes('SKY_DIFFUSE_COCKPIT'));
  assert.ok(chunk.includes(SKY_DIFFUSE.toFixed(2)) && chunk.includes(COCKPIT_DIFFUSE.toFixed(2)));
  installSkyLight();
  assert.equal(THREE.ShaderChunk.lights_fragment_maps, chunk, '重複呼叫不可再改寫一次');
  const mat = new THREE.MeshStandardMaterial();
  useCockpitSkyLight([mat]);
  assert.ok(mat.defines && 'SKY_DIFFUSE_COCKPIT' in mat.defines);
  // 陰影不偏深藍：一般材質的漫射與粗糙反射降低彩度，水面維持原本比例
  assert.ok(chunk.includes('skyIrradiance') && chunk.includes('smoothstep( 0.55, 0.95, material.roughness )'));
  const water = new THREE.MeshStandardMaterial();
  useWaterSkyLight(water);
  assert.ok(water.defines && WATER_DIFFUSE_DEFINE in water.defines && chunk.includes(`defined( ${WATER_DIFFUSE_DEFINE} )`));
});

test('太陽陰影偏移：仰角愈低、陰影解析度愈低，偏移愈大，並限制在 0.04～0.3 m', () => {
  const day = sunShadowNormalBias(2048, 0.52);
  const dusk = sunShadowNormalBias(2048, 0.16);
  assert.ok(day >= 0.04 && dusk > day && dusk < 0.3);
  assert.ok(sunShadowNormalBias(1024, 0.16) > dusk);
  assert.equal(sunShadowNormalBias(256, 0.1), 0.3);
});

test('濕跑道：所有鋪面共用濕潤度，濕潤時才依日照減弱反光帶', () => {
  for (const kind of ['concrete', 'asphalt', 'taxiway'] as const) {
    const mat = new THREE.MeshStandardMaterial();
    applyPavementDetail(mat, kind, { lengthM: 3000, widthM: 45 });
    const s = compile(mat);
    assert.equal(s.uniforms.uPvWet, pavementWet);
    assert.equal(s.uniforms.uPvGlint, sunGlint);
    const fs = s.fragmentShader;
    assert.ok(fs.indexOf('float puddle') < fs.indexOf('roughnessFactor = pvRough;'), '濕潤要在寫入粗糙度之前');
    assert.ok(fs.includes('reflectedLight.directSpecular *= mix(1.0, uPvGlint'));
  }
});
