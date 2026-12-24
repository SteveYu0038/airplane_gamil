import * as THREE from 'three';
import { applyFarShadow } from '../engine/farShadow';
import { LEAF } from '../mountainRules';
import { DETAIL_NOISE_GLSL } from '../terrainDetail';
import { mountainUniforms, ROCK_PARS_GLSL } from '../terrainMountain';

const rgb = (c: readonly number[]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`;

/**
 * 岩塊材質：與地形岩壁相同的岩面著色（世界座標三面投影），不需要自己的貼圖。
 * 頂點色 R＝縫隙遮蔽、G＝紋理密度（突岩 0、巨礫與落石 1）。
 * 接近最遠距離時，突岩縮回崖面、巨礫縮小，換成純地形時不會突然消失。
 */
export function createCliffMaterial(far: THREE.IUniform<number>): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uMtnRock: mountainUniforms.uMtnRock, uCliffFar: far });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uCliffFar;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
#ifdef USE_BATCHING
{
  float cliffD = distance((modelMatrix * batchingMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, cameraPosition);
  // 突岩（G＝0）只縮外凸方向；巨礫的最遠距離隨大小而異，縮小由 CPU 端的層級切換處理
  float cliffK = 1.0 - smoothstep(uCliffFar * 0.78, uCliffFar * 0.98, cliffD);
  if (color.g < 0.5) transformed.z = transformed.z * cliffK + (1.0 - cliffK) * 2.0;
}
#endif`
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
{
  vec4 cliffP = vec4(transformed, 1.0);
#ifdef USE_BATCHING
  cliffP = batchingMatrix * cliffP;
#endif
  vTDWorld = (modelMatrix * cliffP).xyz;
  vTDNormal = inverseTransformDirection(transformedNormal, viewMatrix);
}`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\n${DETAIL_NOISE_GLSL}\n${ROCK_PARS_GLSL}\nvec3 cliffN;`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
{
  vec3 p = vTDWorld, dx = dFdx(vTDWorld), dy = dFdy(vTDWorld);
  vec3 ng = normalize(vTDNormal);
  float marble = mtnMarble(p.xz), dense = mix(1.0, 3.1, vColor.g), cav;
  vec3 nr = ng;
  vec3 c = mtnRock(p * dense, nr, dx * dense, dy * dense, marble, cav);
  // 頂面：由上往下投影
  float top = smoothstep(0.50, 0.80, ng.y);
  if (top > 0.003) {
    float k = dense / 40.0;
    vec4 g = textureGrad(uMtnRock, p.xz * k, dx.xz * k, dy.xz * k);
    vec3 ct = mix(vec3(0.125, 0.117, 0.102), vec3(0.219, 0.211, 0.185), marble) * (0.35 + g.b * 1.35);
    c = mix(c, ct, top);
    nr = normalize(mix(nr, normalize(ng + vec3(g.x - 0.5, 0.0, 0.5 - g.y) * 1.2), top));
  }
  // 突岩的岩階積土長草木，與周圍岩壁一致；巨礫只有少量
  float n2 = tdNoise(p.xz / 7.0 + 19.0), n3 = tdNoise(p.xz / 1.7 + 3.0);
  float moss = smoothstep(0.52, 0.74, nr.y * 0.75 + (n2 - 0.5) * 0.55 + (n3 - 0.5) * 0.25) * mix(0.92, 0.25, vColor.g) * smoothstep(3.0, 9.0, p.y);
  c = mix(c, ${rgb(LEAF.low)} * mix(0.62, 1.05, n3), moss);
  nr = normalize(mix(nr, vec3(ng.x * 0.5, 1.0, ng.z * 0.5), moss * 0.6));
  // 浪花打濕的部分較深，約 2 m 以下帶藻色
  float wet = 1.0 - smoothstep(1.2, 3.4, p.y + (n2 - 0.5) * 1.6);
  c *= mix(vec3(1.0), vec3(0.40, 0.42, 0.38), wet);
  diffuseColor.rgb = c * mix(0.48, 1.0, vColor.r);
  cliffN = nr;
}`
      )
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(cliffN, 0.0)).xyz);');
    applyFarShadow(shader, true);
  };
  mat.customProgramCacheKey = () => 'cliff-rock-v1';
  return mat;
}
