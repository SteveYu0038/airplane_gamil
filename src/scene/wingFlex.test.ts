import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  A350_WING_FLEX,
  createWingFlexRig,
  stepFlexSpring,
  wingFlexMask,
  wingFlexShape,
  wingFlexSlope,
  wingLoadRatio,
} from './wingFlex';

const o = A350_WING_FLEX;

test('翼展位移形狀：翼根 0、翼尖 1、單調遞增，斜率與數值微分一致', () => {
  assert.equal(wingFlexShape(0, o), 0);
  assert.equal(wingFlexShape(o.rootX, o), 0);
  assert.equal(wingFlexShape(o.tipX, o), 1);
  assert.equal(wingFlexShape(o.tipX + 5, o), 1);
  let prev = -1;
  for (let x = 0; x <= o.tipX; x += 0.5) {
    const v = wingFlexShape(x, o);
    assert.ok(v >= prev);
    prev = v;
  }
  for (const x of [6, 10.6, 20, 30]) {
    const h = 1e-4;
    const num = (wingFlexShape(x + h, o) - wingFlexShape(x - h, o)) / (2 * h);
    assert.ok(Math.abs(num - wingFlexSlope(x, o)) < 1e-6, `x=${x}`);
  }
  // 發動機位置（|x| 10.6 m）位移約為翼尖的 1/10
  const eng = wingFlexShape(10.6, o);
  assert.ok(eng > 0.05 && eng < 0.15, `發動機位移比例 ${eng}`);
});

test('水平尾翼遮罩：機翼範圍 1、尾翼範圍 0', () => {
  assert.equal(wingFlexMask(13, o), 1);
  assert.equal(wingFlexMask(-8, o), 1);
  assert.equal(wingFlexMask(28, o), 0);
  const mid = wingFlexMask((o.maskZ0 + o.maskZ1) / 2, o);
  assert.ok(mid > 0.4 && mid < 0.6);
});

test('升力比：靜止為 0；A350 巡航 1 g 約為 1；參數異常回 0', () => {
  assert.equal(wingLoadRatio(0, 0.5, 465, 240000), 0);
  // 240 t、翼面積 465 m²、指示空速 140 m/s：1 g 所需升力係數
  const cl = (240000 * 9.81) / (0.5 * 1.225 * 140 * 140 * 465);
  assert.ok(Math.abs(wingLoadRatio(140, cl, 465, 240000) - 1) < 1e-9);
  assert.equal(wingLoadRatio(140, 0.5, 0, 240000), 0);
  assert.equal(wingLoadRatio(140, Number.NaN, 465, 240000), 0);
});

test('彈簧阻尼：收斂到目標，欠阻尼時有限度過衝，大 dt 不發散', () => {
  const s = { x: 0, v: 0 };
  let peak = 0;
  for (let i = 0; i < 600; i++) peak = Math.max(peak, stepFlexSpring(s, 1.8, 1 / 60, o.frequencyHz, o.damping));
  assert.ok(Math.abs(s.x - 1.8) < 0.01, `收斂 ${s.x}`);
  assert.ok(peak > 1.8 && peak < 1.8 * 1.5, `過衝 ${peak}`);
  const big = { x: 0, v: 0 };
  for (let i = 0; i < 20; i++) stepFlexSpring(big, 1, 0.5, o.frequencyHz, o.damping);
  assert.ok(Number.isFinite(big.x) && Math.abs(big.x) < 3);
});

test('機翼彎曲綁定：共用材質複製、著色器替換、發動機剛體平移與滾轉方向', () => {
  const root = new THREE.Group();
  const shared = new THREE.MeshStandardMaterial();
  const wing = new THREE.Mesh(new THREE.BoxGeometry(28, 0.5, 6), shared);
  wing.name = 'SLX_A350_Wing_R';
  wing.position.set(17, 4, 0);
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 60), shared);
  fuselage.name = 'SLX_A350_Fuselage';
  const engine = new THREE.Group();
  engine.name = 'SLX_Engine_R_Pivot';
  engine.position.set(10.6, 2.6, -4.6);
  const outboard = new THREE.Object3D();
  outboard.position.set(1, 0, 0);
  engine.add(outboard);
  const tipLight = new THREE.Object3D();
  tipLight.name = 'FX_SLX_Nav_R';
  tipLight.position.set(30.7, 6.6, 11.3);
  const glow = new THREE.Object3D();
  glow.name = 'FX_SLX_Nav_R_Glow_nav';
  tipLight.add(glow);
  const tailLight = new THREE.Object3D();
  tailLight.name = 'FX_SLX_Logo_R';
  tailLight.position.set(5, 8, 32);
  root.add(wing, fuselage, engine, tipLight, tailLight);

  const rig = createWingFlexRig(
    root,
    (n) => n === 'SLX_A350_Wing_R',
    ['SLX_Engine_R_Pivot', 'FX_SLX_Nav_R', 'FX_SLX_Nav_R_Glow_nav', 'FX_SLX_Logo_R'],
    ['SLX_Engine_R_Pivot'],
    o
  );
  assert.equal(rig.meshCount, 1);
  assert.notEqual(wing.material, shared, '與機身共用的材質要複製');
  assert.equal(fuselage.material, shared);
  assert.equal(rig.clonedMaterials.length, 1);

  const mat = wing.material as THREE.MeshStandardMaterial;
  assert.match(mat.customProgramCacheKey(), /wingflex/);
  const shader = {
    uniforms: {} as Record<string, unknown>,
    vertexShader: '#include <common>\nvoid main(){\n#include <project_vertex>\n}',
    fragmentShader: '',
  };
  mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  assert.ok(!shader.vertexShader.includes('#include <project_vertex>'));
  assert.match(shader.vertexShader, /uniform float uFlexTip/);
  assert.ok('uFlexTip' in shader.uniforms && 'uFlexRootInv' in shader.uniforms);

  for (let i = 0; i < 900; i++) rig.update(1, 1 / 60);
  const tip = rig.tip;
  assert.ok(Math.abs(tip - o.tipPerG) < 0.01, `1 g 翼尖 ${tip}`);
  const engDy = engine.position.y - 2.6;
  assert.ok(Math.abs(engDy - tip * wingFlexShape(10.6, o)) < 1e-6, `發動機上移 ${engDy}`);
  assert.ok(Math.abs(engine.position.x - 10.6) < 1e-9 && Math.abs(engine.position.z + 4.6) < 1e-9);
  root.updateMatrixWorld(true);
  const ob = outboard.getWorldPosition(new THREE.Vector3());
  assert.ok(ob.y > engine.position.y, '右發動機外側隨翼面斜率上抬');
  assert.ok(Math.abs(tipLight.position.y - 6.6 - tip * wingFlexShape(30.7, o)) < 1e-6, '翼尖燈隨翼尖上移');
  assert.equal(glow.position.y, 0, '掛點下的燈光精靈不重複平移');
  assert.equal(tailLight.position.y, 8, '尾翼燈不動');
  // 回到地面（升力 0）
  for (let i = 0; i < 900; i++) rig.update(0, 1 / 60);
  assert.ok(Math.abs(rig.tip) < 0.01);
  assert.ok(Math.abs(engine.position.y - 2.6) < 0.01);
});
