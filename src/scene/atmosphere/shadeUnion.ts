import * as THREE from 'three';

/**
 * 地面影子貼花（樹影、房屋影子）的合併：重疊處只取最深的一層，不會越疊越黑。
 *
 * 做法：場景繪進有 alpha 頻道的離屏緩衝時（後處理啟用），影子只以 MIN 混合寫進 alpha（1＝無影），
 * 全部畫完後以一個全螢幕三角形把顏色乘上 alpha，並把 alpha 還原為 1。
 * 直接繪製到畫面時（低畫質、軟體繪製）畫布沒有 alpha 頻道，退回一般的半透明混合。
 */

/** 影子貼花與合併的繪製順序：在其他透明物件之前 */
export const SHADE_ORDER = -2;
const RESOLVE_ORDER = -1;

const uShadeUnion = { value: 0 };
const materials = new Set<THREE.ShaderMaterial>();
let union = false;

/** 片段著色器結尾：a 為影子濃度 */
export const SHADE_OUTPUT = /* glsl */ `
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
  // 一般混合：黑色先混入霧色，結果與「先變暗、再起霧」相同
  #include <fog_fragment>
  #ifdef USE_FOG
    a *= 1.0 - fogFactor * uShadeUnion;
  #endif
  if (uShadeUnion > 0.5) gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - a);
`;

function configure(mat: THREE.ShaderMaterial): void {
  mat.blending = union ? THREE.CustomBlending : THREE.NormalBlending;
  mat.blendEquation = THREE.AddEquation;
  mat.blendSrc = THREE.ZeroFactor;
  mat.blendDst = THREE.OneFactor;
  mat.blendEquationAlpha = THREE.MinEquation;
  mat.blendSrcAlpha = THREE.OneFactor;
  mat.blendDstAlpha = THREE.OneFactor;
}

/** 登記影子貼花材質；片段著色器須宣告 `uniform float uShadeUnion;` 並以 SHADE_OUTPUT 結尾 */
export function registerShade(mat: THREE.ShaderMaterial): void {
  mat.uniforms.uShadeUnion = uShadeUnion;
  configure(mat);
  materials.add(mat);
  mat.addEventListener('dispose', () => materials.delete(mat));
}

/** 切換合併模式；繪製目標有 alpha 頻道時才可開啟 */
export function setShadeUnion(on: boolean): void {
  union = on;
  uShadeUnion.value = on ? 1 : 0;
  materials.forEach(configure);
}

/**
 * 使用 alphaToCoverage 的不透明材質（樹葉）：著色器輸出的 alpha 只用來決定覆蓋率，不可寫進緩衝。
 * 否則葉緣留下小於 1 的 alpha，合併時會被當成影子，樹冠邊緣就多一圈黑邊。
 */
export function keepShadeAlpha(mat: THREE.Material): void {
  mat.blending = THREE.CustomBlending;
  mat.blendEquation = THREE.AddEquation;
  mat.blendSrc = THREE.OneFactor;
  mat.blendDst = THREE.ZeroFactor;
  mat.blendSrcAlpha = THREE.ZeroFactor;
  mat.blendDstAlpha = THREE.OneFactor;
}

/** 合併用的全螢幕三角形，放進場景一次 */
export function createShadeResolve(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const mat = new THREE.ShaderMaterial({
    name: 'ShadeResolve',
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.DstAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.ZeroFactor,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }',
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ShadeResolve';
  mesh.frustumCulled = false;
  mesh.renderOrder = RESOLVE_ORDER;
  mesh.userData.noFarShadow = true;
  mesh.onBeforeRender = () => {
    // 未合併時改為不影響畫面的混合
    mat.blendDst = union ? THREE.DstAlphaFactor : THREE.OneFactor;
  };
  return mesh;
}
