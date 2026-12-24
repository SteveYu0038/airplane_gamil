import * as THREE from 'three';

/**
 * 客機夜間材質修補（A350 精細化 F7）。
 *
 * - 座艙泛光燈：夜間面板只靠發光貼圖的字樣，底板與桿件幾乎全黑（Mac 檢核 2）。
 *   以材質自身底色乘上泛光強度加到發光項（相當於均勻的微弱泛光），面向視線的面略亮，
 *   讓面板、中央台與桿件保有輪廓。不新增即時光源，不影響其他材質的著色器。
 *   v55（F61）起可再加長條燈與聚光燈，讓儀表板、中央台與側台有明暗層次。
 * - 斜視淡出：尾翼標誌等貼花在接近側視（視線與表面平行）時只剩鋸齒狀細線，
 *   依視線與法線夾角淡出發光。
 */

export interface FloodUniform {
  value: number;
}

/** 泛光色（暖白，約 3,500 K 的近似值，需驗證） */
export const COCKPIT_FLOOD_COLOR: readonly [number, number, number] = [1.0, 0.9, 0.78];

/** 泛光的底色下限與上限（線性色彩空間） */
export const COCKPIT_FLOOD_FLOOR = 0.1;
export const COCKPIT_FLOOD_CEIL = 0.3;

/** 有座艙燈時，沒有被燈照到的面保留的底亮（相對於原本的均勻泛光） */
export const COCKPIT_LAMP_AMBIENT = 0.6;

/**
 * 座艙虛擬燈：線段 a～b 上的長條燈（a、b 相同即為點光源），座標為飛機模型座標（公尺）。
 * 不新增即時光源，也不計算遮擋，靠距離衰減與入射角限制範圍。
 */
export interface CockpitLamp {
  a: readonly [number, number, number];
  b: readonly [number, number, number];
  /** 亮度（相對於均勻泛光）與衰減到一半的距離（公尺） */
  power: number;
  range: number;
  /** 投射方向與內外半角（度）；省略為全向 */
  aim?: { dir: readonly [number, number, number]; inner: number; outer: number };
}

export interface CockpitLampUniforms {
  a: { value: THREE.Vector3[] };
  b: { value: THREE.Vector3[] };
  dir: { value: THREE.Vector3[] };
}

export function createLampUniforms(lamps: readonly CockpitLamp[]): CockpitLampUniforms {
  const list = () => ({ value: lamps.map(() => new THREE.Vector3()) });
  return { a: list(), b: list(), dir: list() };
}

const lampView = new THREE.Matrix4();

/** 把燈的位置換到鏡頭座標；以雙精度在 CPU 相乘，遠離原點飛行時不會抖動。 */
export function updateLampUniforms(uniforms: CockpitLampUniforms, lamps: readonly CockpitLamp[], root: THREE.Object3D, camera: THREE.Camera): void {
  lampView.multiplyMatrices(camera.matrixWorldInverse, root.matrixWorld);
  lamps.forEach((lamp, i) => {
    uniforms.a.value[i].fromArray(lamp.a).applyMatrix4(lampView);
    uniforms.b.value[i].fromArray(lamp.b).applyMatrix4(lampView);
    uniforms.dir.value[i].fromArray(lamp.aim?.dir ?? [0, -1, 0]).transformDirection(lampView);
  });
}

function lampChunk(lamps: readonly CockpitLamp[]): string {
  const cos = (deg: number) => Math.cos((deg * Math.PI) / 180).toFixed(4);
  return lamps
    .map(({ power, range, aim }, i) => `
    {
      vec3 lampAB = uLampB[${i}] - uLampA[${i}];
      float lampT = clamp(dot(floodPos - uLampA[${i}], lampAB) / max(dot(lampAB, lampAB), 1e-6), 0.0, 1.0);
      vec3 lampL = uLampA[${i}] + lampAB * lampT - floodPos;
      float lampD2 = dot(lampL, lampL);
      lampL *= inversesqrt(max(lampD2, 1e-6));
      float lampFall = 1.0 / (1.0 + lampD2 * ${(1 / (range * range)).toFixed(4)});
      floodLight += ${power.toFixed(3)} * max(dot(normal, lampL), 0.0) * lampFall${
        aim ? ` * smoothstep(${cos(aim.outer)}, ${cos(aim.inner)}, dot(-lampL, uLampDir[${i}]))` : ''
      };
    }`)
    .join('');
}

export function cockpitFloodChunk(lamps: readonly CockpitLamp[] = []): string {
  return `
  if (uCockpitFlood > 0.0) {
    float floodFacing = 0.55 + 0.45 * abs(normal.z);
    float floodLight = floodFacing${lamps.length > 0 ? ` * ${COCKPIT_LAMP_AMBIENT.toFixed(2)};\n    vec3 floodPos = -vViewPosition` : ''};${lampChunk(lamps)}
    // 底色上下限：深色儀表板與座椅也保有可辨識的明暗，淺色天花板不會比儀表板亮太多（Mac 檢核 3）
    vec3 floodBase = clamp(diffuseColor.rgb, vec3(${COCKPIT_FLOOD_FLOOR.toFixed(2)}), vec3(${COCKPIT_FLOOD_CEIL.toFixed(2)}));
    totalEmissiveRadiance += floodBase * uCockpitFlood * floodLight * vec3(${COCKPIT_FLOOD_COLOR.map((v) => v.toFixed(2)).join(', ')});
  }`;
}

/**
 * 安裝座艙泛光到材質；回傳共用的強度 uniform（0＝關閉）。
 * 傳入 lamps 時加上有方向與衰減的燈光，root 為燈座標所屬的節點；位置在每個座艙網格繪製前更新。
 */
export function applyCockpitFlood(
  mats: Iterable<THREE.MeshStandardMaterial>,
  lamps: readonly CockpitLamp[] = [],
  root?: THREE.Object3D,
  meshes: Iterable<THREE.Mesh> = []
): FloodUniform {
  const uniform: FloodUniform = { value: 0 };
  const lit = root ? lamps : [];
  const lampUniforms = createLampUniforms(lit);
  for (const mat of mats) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      shader.uniforms.uCockpitFlood = uniform;
      let head = 'uniform float uCockpitFlood;';
      if (lit.length > 0) {
        shader.uniforms.uLampA = lampUniforms.a;
        shader.uniforms.uLampB = lampUniforms.b;
        shader.uniforms.uLampDir = lampUniforms.dir;
        head += `\nuniform vec3 uLampA[${lit.length}];\nuniform vec3 uLampB[${lit.length}];\nuniform vec3 uLampDir[${lit.length}];`;
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${head}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${cockpitFloodChunk(lit)}`);
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|flood${lit.length}`;
    mat.needsUpdate = true;
  }
  if (root && lit.length > 0) {
    for (const mesh of meshes) {
      const prev = mesh.onBeforeRender;
      mesh.onBeforeRender = function (...args) {
        prev.apply(this, args);
        if (uniform.value > 0) updateLampUniforms(lampUniforms, lit, root, args[2]);
      };
    }
  }
  return uniform;
}

/** 發光依斜視角淡出：|cos| 低於 lo 完全不發光，高於 hi 全亮。 */
export function grazingFadeChunk(lo: number, hi: number): string {
  return `
  {
    float grazeCos = abs(dot(normalize(normal), normalize(vViewPosition)));
    totalEmissiveRadiance *= smoothstep(${lo.toFixed(2)}, ${hi.toFixed(2)}, grazeCos);
  }`;
}

export function applyGrazingEmissiveFade(mats: Iterable<THREE.MeshStandardMaterial>, lo = 0.12, hi = 0.4): void {
  for (const mat of mats) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n${grazingFadeChunk(lo, hi)}`
      );
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|graze${lo}-${hi}`;
    mat.needsUpdate = true;
  }
}
