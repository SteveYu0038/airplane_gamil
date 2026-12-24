import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyCockpitFlood, applyGrazingEmissiveFade, COCKPIT_LAMP_AMBIENT, type CockpitLamp } from './aircraftNightShading';

const compile = (mat: THREE.Material) => {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  return shader;
};

test('座艙泛光：所有材質共用同一強度 uniform，注入在發光貼圖之後', () => {
  const a = new THREE.MeshStandardMaterial();
  const b = new THREE.MeshStandardMaterial();
  const flood = applyCockpitFlood([a, b]);
  const sa = compile(a);
  const sb = compile(b);
  assert.equal(sa.uniforms.uCockpitFlood, flood);
  assert.equal(sb.uniforms.uCockpitFlood, flood);
  assert.match(sa.fragmentShader, /uniform float uCockpitFlood;/);
  const at = sa.fragmentShader.indexOf('floodBase * uCockpitFlood * floodLight');
  assert.ok(at > sa.fragmentShader.indexOf('#include <emissivemap_fragment>'), '泛光須在發光貼圖之後');
  assert.match(sa.fragmentShader, /clamp\(diffuseColor\.rgb, vec3\(0\.10\), vec3\(0\.30\)\)/, '底色有上下限');
  assert.equal(flood.value, 0, '預設關閉');
  assert.match(a.customProgramCacheKey(), /flood/);
});

test('座艙燈：位置隨鏡頭換算，遠離原點仍精確，關閉時不更新', () => {
  const lamps: CockpitLamp[] = [
    { a: [-1, 5, -32], b: [1, 5, -32], power: 2, range: 0.3 },
    { a: [0, 6, -32], b: [0, 6, -32], power: 1, range: 1, aim: { dir: [0, -1, 0], inner: 10, outer: 25 } },
  ];
  const root = new THREE.Group();
  root.position.set(180_000, 900, -240_000);
  root.rotation.set(0.1, 2.2, -0.3);
  root.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(root.localToWorld(new THREE.Vector3(-0.5, 5.8, -32)));
  camera.quaternion.copy(root.quaternion);
  camera.updateMatrixWorld(true);
  const mat = new THREE.MeshStandardMaterial();
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  const flood = applyCockpitFlood([mat], lamps, root, [mesh]);
  const shader = compile(mat);
  const a = shader.uniforms.uLampA.value as THREE.Vector3[];
  const dir = shader.uniforms.uLampDir.value as THREE.Vector3[];
  const render = () => mesh.onBeforeRender(undefined as never, undefined as never, camera, undefined as never, undefined as never, undefined as never);
  render();
  assert.equal(a[0].length(), 0, '白天不更新');
  flood.value = 0.3;
  render();
  assert.ok(a[0].distanceTo(new THREE.Vector3(-0.5, -0.8, 0)) < 1e-6, `燈位置 ${a[0].toArray()}`);
  assert.ok(dir[1].distanceTo(new THREE.Vector3(0, -1, 0)) < 1e-6, `方向 ${dir[1].toArray()}`);
  assert.match(shader.fragmentShader, /uniform vec3 uLampA\[2\];/);
  assert.ok(shader.fragmentShader.includes(`floodFacing * ${COCKPIT_LAMP_AMBIENT.toFixed(2)}`), '保留底亮');
  assert.equal(shader.fragmentShader.match(/floodLight \+=/g)?.length, 2);
  assert.equal(shader.fragmentShader.match(/uLampDir\[\d\]\)/g)?.length, 1, '只有聚光燈使用方向');
});

test('斜視淡出：保留既有 onBeforeCompile，並乘在發光項上', () => {
  const mat = new THREE.MeshStandardMaterial();
  let prevCalled = false;
  mat.onBeforeCompile = () => {
    prevCalled = true;
  };
  applyGrazingEmissiveFade([mat], 0.1, 0.5);
  const s = compile(mat);
  assert.ok(prevCalled);
  assert.match(s.fragmentShader, /totalEmissiveRadiance \*= smoothstep\(0\.10, 0\.50, grazeCos\)/);
  assert.match(mat.customProgramCacheKey(), /graze0\.1-0\.5/);
});
