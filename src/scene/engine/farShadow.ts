// V7b 遠距陰影（第三輪世界寫實化）：讓數公里內的山與建築在地表投下陰影。
//
// 原本的太陽陰影只涵蓋飛機周圍約 390 m（細節給機身與機場），遠處山谷、市區建築都沒有陰影。
// three.js 內建的串接陰影（examples/jsm/csm）須改寫場景中每一個受光材質，且會依串接層數增加
// 方向光，對本專案動態載入的大量材質侵入性太高。這裡改用一張「遠距陰影圖」：
//   1. 以正交相機從太陽方向，只繪製世界群組（地形、城市、地標）的深度，涵蓋相機周圍數公里；
//   2. 只在地形材質中取樣，乘到太陽直射光上（與原本近距陰影相乘，近處兩者取較暗）；
//   3. 相機移動超過涵蓋範圍 8%、太陽方向改變或每 2 秒才重繪一次，中心對齊陰影圖像素避免閃爍。
// 「低」畫質與軟體繪製關閉。

import * as THREE from 'three';

export interface FarShadowSettings {
  enabled: boolean;
  /** 涵蓋範圍邊長（公尺） */
  extentM: number;
  /** 陰影圖邊長（像素） */
  mapSize: number;
}

export const FAR_SHADOW_OFF: Readonly<FarShadowSettings> = { enabled: false, extentM: 6000, mapSize: 2048 };

/** 只有這一層的物件會畫進遠距陰影圖（世界群組在每次重繪前補上） */
export const FAR_SHADOW_LAYER = 5;

/** 不投遠距陰影的物件（海面等）：userData.noFarShadow = true */
export const NO_FAR_SHADOW = 'noFarShadow';

const LIGHT_DISTANCE_M = 20000;
const NEAR_M = 100;
const FAR_M = 40000;
const REFRESH_SEC = 2;
/** 遠距陰影內保留的天空光比例 */
const SKY_OCCLUSION_IN_SHADOW = 0.72;

export const farShadowUniforms = {
  uFSMap: { value: null as THREE.Texture | null },
  uFSMatrix: { value: new THREE.Matrix4() },
  uFSOn: { value: 0 },
  /** x＝一個像素的世界尺寸（公尺），y＝深度偏移（0～1 深度單位） */
  uFSTexel: { value: new THREE.Vector2(3, 1e-4) },
  /** 1＝陰影圖以反向深度繪製（近 1、遠 0） */
  uFSReversed: { value: 0 },
  /** 山影裡地面與樹林接收的天空光倍率（setNaturalShade） */
  uFSShade: { value: new THREE.Color(SKY_OCCLUSION_IN_SHADOW, SKY_OCCLUSION_IN_SHADOW, SKY_OCCLUSION_IN_SHADOW) },
};

/**
 * 黃昏時太陽直射減弱、天空仍亮，整片山坡落在影子裡時以藍色的天空光為主。環境貼圖以夕陽的暖色為主，
 * 照不出這一層，背光山坡會變成死黑，因此另給倍率（視覺調校值，需驗證）。
 */
const DUSK_SHADE = new THREE.Color(1.45, 1.3, 1.55);

/** dusk：0 白天與夜間、1 黃昏；overcast：0～1，陰天沒有明顯影子 */
export function setNaturalShade(dusk: number, overcast: number): void {
  farShadowUniforms.uFSShade.value.setScalar(SKY_OCCLUSION_IN_SHADOW).lerp(DUSK_SHADE, dusk * (1 - overcast));
}

export const FAR_SHADOW_FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uFSMap;
uniform mat4 uFSMatrix;
uniform float uFSOn;
uniform vec2 uFSTexel;
uniform float uFSReversed;

float farShadowFactor() {
  if (uFSOn < 0.5) return 1.0;
  // 沿法線外推約 1.5 個像素，避免太陽低角度時地表自我遮蔽（陰影痘）
  vec3 p = vTDWorld + normalize(vTDNormal) * uFSTexel.x * 1.5;
  vec4 sc = uFSMatrix * vec4(p, 1.0);
  vec3 c = sc.xyz * 0.5 + 0.5;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  // 陰影圖一個像素約 3 m：各取樣依像素內的小數位置加權，亮度才會連續變化；
  // 等權重平均每跨一格就跳 1/9，近看地面會留下一塊塊硬邊的淡影
  vec2 size = vec2(textureSize(uFSMap, 0));
  vec2 f = fract(c.xy * size);
  vec2 at = (floor(c.xy * size) + 0.5) / size;
  float lit = 0.0;
  for (int y = -1; y <= 1; y++) {
    float wy = y < 0 ? 1.0 - f.y : y > 0 ? f.y : 1.0;
    for (int x = -1; x <= 1; x++) {
      float wx = x < 0 ? 1.0 - f.x : x > 0 ? f.x : 1.0;
      float d = texture2D(uFSMap, at + vec2(float(x), float(y)) / size).r;
      d = uFSReversed > 0.5 ? 1.0 - d : d;
      lit += (c.z - uFSTexel.y > d) ? 0.0 : wx * wy;
    }
  }
  lit /= 4.0;
  // 涵蓋範圍邊緣 10% 淡出，避免看到陰影圖的方框
  vec2 e = abs(c.xy - 0.5) * 2.0;
  float edge = smoothstep(0.8, 1.0, max(e.x, e.y));
  return mix(lit, 1.0, edge);
}
`;

/** 把遠距陰影乘到方向光（太陽）上：只改 lights_fragment_begin 中方向光迴圈的那一段 */
export function farShadowLightsChunk(): string {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const start = chunk.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const end = chunk.indexOf('#pragma unroll_loop_end', start);
  if (start < 0 || end < 0) return chunk;
  const dirBlock = chunk.slice(start, end);
  const call = 'RE_Direct( directLight, geometryPosition';
  if (!dirBlock.includes(call)) return chunk;
  const patched = dirBlock.replace(call, `directLight.color *= tdFarShadow;\n\t\t${call}`);
  return chunk.slice(0, start) + patched + chunk.slice(end);
}

const OCCLUDED = `vec3(${SKY_OCCLUSION_IN_SHADOW.toFixed(2)})`;
/** 深色的林地與岩壁才補天空光；沙地、鋪面等淺色地面原本就看得清楚，補了反而看不出影子 */
const NATURAL_SHADE = `mix(uFSShade, ${OCCLUDED}, smoothstep(0.14, 0.32, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))))`;

/**
 * 接到地形材質的 onBeforeCompile（須在 V3 細節之後：用到 vTDWorld／vTDNormal）。
 * natural：地面、樹林與岩石，影子裡的天空光隨時段與地表明度改變；建物等維持固定比例，與沒有接遠距陰影的近景模型一致。
 */
export function applyFarShadow(shader: THREE.WebGLProgramParametersWithUniforms, natural = false): void {
  shader.uniforms.uFSMap = farShadowUniforms.uFSMap;
  shader.uniforms.uFSMatrix = farShadowUniforms.uFSMatrix;
  shader.uniforms.uFSOn = farShadowUniforms.uFSOn;
  shader.uniforms.uFSTexel = farShadowUniforms.uFSTexel;
  shader.uniforms.uFSReversed = farShadowUniforms.uFSReversed;
  if (natural) shader.uniforms.uFSShade = farShadowUniforms.uFSShade;
  shader.fragmentShader = shader.fragmentShader
    .replace('varying vec3 vTDNormal;', `varying vec3 vTDNormal;\n${natural ? 'uniform vec3 uFSShade;\n' : ''}${FAR_SHADOW_FRAGMENT_PARS}`)
    .replace('#include <lights_fragment_begin>', `float tdFarShadow = farShadowFactor();\n${farShadowLightsChunk()}`)
    // 陰影區也被建築或山遮去部分天空光；只扣約 28% 間接漫射，陰影才讀得出來，又不會變成死黑
    .replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= mix(${natural ? NATURAL_SHADE : OCCLUDED}, vec3(1.0), tdFarShadow);`
    );
}

export class FarShadow {
  private rt: THREE.WebGLRenderTarget | null = null;
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, NEAR_M, FAR_M);
  private readonly depthMat = new THREE.MeshDepthMaterial();
  private settings: FarShadowSettings = { ...FAR_SHADOW_OFF };
  private readonly lastCenter = new THREE.Vector3(Infinity, 0, Infinity);
  private readonly lastSun = new THREE.Vector3();
  private age = Infinity;
  private dirty = true;
  private readonly _v = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly casterRoot: THREE.Object3D,
  ) {
    this.cam.layers.set(FAR_SHADOW_LAYER);
  }

  apply(next: FarShadowSettings): void {
    this.settings = { ...next };
    if (!next.enabled) {
      this.release();
      return;
    }
    if (!this.rt || this.rt.width !== next.mapSize) {
      this.release();
      const depthTexture = new THREE.DepthTexture(next.mapSize, next.mapSize, THREE.UnsignedIntType);
      depthTexture.minFilter = THREE.NearestFilter;
      depthTexture.magFilter = THREE.NearestFilter;
      this.rt = new THREE.WebGLRenderTarget(next.mapSize, next.mapSize, {
        depthBuffer: true,
        depthTexture,
        format: THREE.RedFormat,
        type: THREE.UnsignedByteType,
      });
      farShadowUniforms.uFSMap.value = depthTexture;
    }
    const half = next.extentM / 2;
    this.cam.left = -half;
    this.cam.right = half;
    this.cam.top = half;
    this.cam.bottom = -half;
    this.cam.updateProjectionMatrix();
    farShadowUniforms.uFSTexel.value.set(next.extentM / next.mapSize, 4 / (FAR_M - NEAR_M));
    this.dirty = true;
  }

  /** WebGL 內容恢復後須重繪 */
  invalidate(): void {
    this.dirty = true;
  }

  /**
   * @param focus 相機（或飛機）世界座標
   * @param sunDir 指向太陽的單位向量；太陽在地平線下時關閉
   */
  update(dt: number, focus: THREE.Vector3, sunDir: THREE.Vector3): void {
    if (!this.rt || !this.settings.enabled) return;
    if (sunDir.y < 0.02) {
      farShadowUniforms.uFSOn.value = 0;
      return;
    }
    this.age += dt;
    const moved = Math.hypot(focus.x - this.lastCenter.x, focus.z - this.lastCenter.z);
    const turned = 1 - this.lastSun.dot(sunDir);
    if (!this.dirty && moved < this.settings.extentM * 0.08 && turned < 2e-4 && this.age < REFRESH_SEC) return;
    this.renderMap(focus, sunDir);
  }

  dispose(): void {
    this.release();
    this.depthMat.dispose();
  }

  private renderMap(focus: THREE.Vector3, sunDir: THREE.Vector3): void {
    const rt = this.rt!;
    // 中心對齊陰影圖像素（沿光源的右、上方向取整），相機平移時陰影邊緣才不會閃爍
    const texel = this.settings.extentM / this.settings.mapSize;
    const center = this._v.set(focus.x, 0, focus.z);
    this.cam.position.copy(center).addScaledVector(sunDir, LIGHT_DISTANCE_M);
    this.cam.up.set(0, 1, 0);
    if (Math.abs(sunDir.y) > 0.999) this.cam.up.set(0, 0, -1);
    this.cam.lookAt(center);
    this.cam.updateMatrixWorld();
    this._right.setFromMatrixColumn(this.cam.matrixWorld, 0);
    this._up.setFromMatrixColumn(this.cam.matrixWorld, 1);
    const r = center.dot(this._right);
    const u = center.dot(this._up);
    const dr = Math.round(r / texel) * texel - r;
    const du = Math.round(u / texel) * texel - u;
    this.cam.position.addScaledVector(this._right, dr).addScaledVector(this._up, du);
    this.cam.updateMatrixWorld();

    this.casterRoot.traverse((o) => {
      if (o.userData[NO_FAR_SHADOW]) o.layers.disable(FAR_SHADOW_LAYER);
      else o.layers.enable(FAR_SHADOW_LAYER);
    });

    const prevTarget = this.renderer.getRenderTarget();
    const prevOverride = this.scene.overrideMaterial;
    const prevShadow = this.renderer.shadowMap.enabled;
    const prevAutoClear = this.renderer.autoClear;
    this.scene.overrideMaterial = this.depthMat;
    this.renderer.shadowMap.enabled = false;
    this.renderer.autoClear = true;
    this.renderer.setRenderTarget(rt);
    this.renderer.clear(true, true, false);
    this.renderer.render(this.scene, this.cam);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.autoClear = prevAutoClear;
    this.renderer.shadowMap.enabled = prevShadow;
    this.scene.overrideMaterial = prevOverride;

    // 取樣矩陣一律用一般深度（反向深度時 three 會改寫相機的投影矩陣，陰影圖的值在著色器換算回來）
    const { left, right, top, bottom, near, far } = this.cam;
    farShadowUniforms.uFSMatrix.value.makeOrthographic(left, right, top, bottom, near, far).multiply(this.cam.matrixWorldInverse);
    farShadowUniforms.uFSReversed.value = this.renderer.capabilities.reversedDepthBuffer ? 1 : 0;
    farShadowUniforms.uFSOn.value = 1;
    this.lastCenter.copy(focus);
    this.lastSun.copy(sunDir);
    this.age = 0;
    this.dirty = false;
  }

  private release(): void {
    farShadowUniforms.uFSOn.value = 0;
    farShadowUniforms.uFSMap.value = null;
    if (this.rt) {
      this.rt.depthTexture?.dispose();
      this.rt.dispose();
      this.rt = null;
    }
  }
}
