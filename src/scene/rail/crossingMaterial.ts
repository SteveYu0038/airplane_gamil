import * as THREE from 'three';
import { FOG_EXTINCTION_GLSL, fogAP } from '../atmosphere/aerialFog';
import { applyFarShadow } from '../engine/farShadow';
import { nightUniforms } from '../night/nightLights';
import { EDGE_LINE_M } from './crossingMesh';
import { ROAD_LIFT_M, ROAD_LIFT_PER_M } from '../roads/trafficMaterials';

/** 平交道的材質：鋪面、設備與警報燈的光點。圖樣逐像素計算，細到看不清楚時收斂到平均色。 */

const BAND = /* glsl */ `
float crBand(float x, float a, float b, float fw) { return clamp((x - a) / fw + 0.5, 0.0, 1.0) * clamp((b - x) / fw + 0.5, 0.0, 1.0); }
// 週期 p、佔比一半的條紋；解析不到時為 0.5
float crStripe(float x, float p, float fw) {
  float f = abs(fract(x / p) - 0.5) * p;
  return mix(clamp((p * 0.25 - f) / fw + 0.5, 0.0, 1.0), 0.5, smoothstep(0.35, 0.8, fw / p));
}
`;

/** 鋪面：與路面、軌道相同的抬高量，疊在軌道之上 */
export function createDeckMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  mat.name = 'CrossingDeck';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = nightUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aDeck;\nvarying vec4 vDeck;\nvarying vec2 vDeckXZ;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vDeck = aDeck;
        vTDWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vTDNormal = normal;
        vDeckXZ = position.xz;
        transformed.y += ${ROAD_LIFT_M.toFixed(2)} + length(vTDWorld - cameraPosition) * ${ROAD_LIFT_PER_M};`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vDeck;\nvarying vec2 vDeckXZ;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\nuniform float uNight;\n${BAND}
      float crHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float crNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(crHash(i), crHash(i + vec2(1.0, 0.0)), f.x), mix(crHash(i + vec2(0.0, 1.0)), crHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float crShine = 0.0;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float part = floor(vDeck.x + 0.5), t = vDeck.y, a = vDeck.z, e = vDeck.w;
          float ft = max(fwidth(t), 1e-4), fa = max(fwidth(a), 1e-4), fe = max(fwidth(e), 1e-4);
          float n = crNoise(vDeckXZ * 0.8), g = crNoise(vDeckXZ * 7.0);
          vec3 c = vec3(0.052, 0.052, 0.054) * (0.8 + 0.28 * n + 0.14 * g);
          if (part > 1.5 && part < 2.5) {
            // 停止線：輪胎磨耗
            c = mix(c, vec3(0.50), 0.72 + 0.24 * n);
          } else {
            if (part > 0.5) {
              // 預鑄鋪面版：長 1.8 m，版間與鋼軌旁留縫
              float slab = crHash(vec2(floor(a / 1.8), 3.0));
              c = vec3(0.150, 0.147, 0.138) * (0.78 + 0.26 * n + 0.10 * g + 0.10 * slab);
              float joint = abs(fract(a / 1.8 + 0.5) - 0.5) * 1.8;
              c *= 1.0 - 0.55 * crBand(joint, -1.0, 0.02, fa) * (1.0 - smoothstep(0.2, 0.8, fa));
              float gauge = part > 2.5 ? 0.7175 : 0.5335;
              float at = abs(t);
              c = mix(c, vec3(0.018), crBand(at, gauge - 0.10, gauge - 0.035, ft) * min(1.0, 0.065 / ft));
              c = mix(c, vec3(0.018), crBand(at, gauge + 0.035, gauge + 0.06, ft) * min(1.0, 0.025 / ft));
              float rail = crBand(at, gauge - 0.035, gauge + 0.035, ft) * min(1.0, 0.07 / ft);
              c = mix(c, vec3(0.40, 0.39, 0.37), rail);
              crShine = rail;
            }
            // 路面邊線延續過平交道
            c = mix(c, vec3(0.46), crBand(e, ${(EDGE_LINE_M - 0.06).toFixed(2)}, ${(EDGE_LINE_M + 0.06).toFixed(2)}, fe) * min(1.0, 0.12 / fe) * 0.85);
          }
          diffuseColor.rgb = c;
        }`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.92, 0.35, crShine);')
      // 夜間：平交道旁的照明燈
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += min(diffuseColor.rgb, vec3(0.2)) * vec3(1.0, 0.9, 0.74) * 0.42 * uNight;');
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'crossing-deck-r6zb';
  return mat;
}

/** 警報機、遮斷機與橫桿。aOn：1＝左燈亮、2＝右燈亮、0＝熄滅 */
export function createGearMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.05 });
  mat.name = 'CrossingGear';
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = nightUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aGear;\nattribute float aOn;\nvarying vec3 vGear;\nvarying float vOn;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGear = aGear;
        // 橫桿的條紋依實際長度
        if (aGear.x > 6.5) vGear.y = position.x * length(instanceMatrix[0].xyz);
        vOn = aOn;
        vTDWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
        vTDNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);`
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vGear;\nvarying float vOn;\nvarying vec3 vTDWorld;\nvarying vec3 vTDNormal;\nuniform float uNight;\nvec3 crGlow = vec3(0.0);\n${BAND}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float part = floor(vGear.x + 0.5), u = vGear.y, v = vGear.z;
          float fu = max(fwidth(u), 1e-4), fv = max(fwidth(v), 1e-4);
          vec3 c = vec3(0.30, 0.31, 0.31);
          if (part < 0.5) c = mix(vec3(0.020), vec3(0.52, 0.17, 0.015), crStripe(v, 0.6, fv));
          else if (part < 1.5) c = vec3(0.016);
          else if (part < 2.5) {
            // 白底紅字黑邊：三個字以筆畫塊表示
            float y = fract((v - 0.06) / 0.26);
            float glyph = crBand(u, 0.12, 0.32, fu) * crBand(y, 0.14, 0.86, fv / 0.26) * (0.45 + 0.55 * crStripe(y * 0.26 + 0.03, 0.09, fv));
            c = mix(vec3(0.55), vec3(0.42, 0.018, 0.015), glyph);
            c = mix(vec3(0.02), c, crBand(u, 0.025, 0.415, fu) * crBand(v, 0.025, 0.875, fv));
          } else if (part < 4.5) {
            float on = part < 3.5 ? step(0.5, vOn) * step(vOn, 1.5) : step(1.5, vOn);
            c = vec3(0.10, 0.008, 0.006);
            crGlow = vec3(1.0, 0.045, 0.02) * on * mix(2.4, 3.4, uNight) * (1.0 - 0.35 * u);
          } else if (part < 5.5) c = mix(vec3(0.42, 0.018, 0.015), vec3(0.56), crBand(u, 0.03, 1.17, fu) * crBand(v, 0.03, 0.17, fv));
          else if (part > 6.5) c = mix(vec3(0.018), vec3(0.54, 0.36, 0.02), crStripe(u, 0.9, fu));
          diffuseColor.rgb = c;
        }`
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += crGlow + min(diffuseColor.rgb, vec3(0.3)) * vec3(1.0, 0.9, 0.74) * 0.3 * uNight;');
    applyFarShadow(s);
  };
  mat.customProgramCacheKey = () => 'crossing-gear-r6zb';
  return mat;
}

/** 警報燈的光點：遠處看得到閃爍；只有來車方向看得到 */
export function createAlarmMaterial(uniforms: { uPx: { value: number }; uReach: { value: number } }): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), fogAP: { value: fogAP }, uNight: nightUniforms.uNight, ...uniforms },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexShader: /* glsl */ `
      attribute vec2 aFace;
      uniform float uPx;
      uniform float uNight;
      uniform float uReach;
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${FOG_EXTINCTION_GLSL}
      void main() {
        vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec3 ray = world - cameraPosition;
        float dist = max(length(ray), 1.0);
        float reach = mix(1000.0, uReach, uNight);
        float front = dot(-ray.xz, aFace) / max(length(ray.xz), 0.1);
        float ideal = mix(0.6, 1.3, uNight) / (dist * uPx);
        float px = clamp(ideal, 2.6, 34.0);
        float power = pow(min(1.0, ideal / px), 0.8) * smoothstep(0.0, 0.5, front) * (1.0 - 0.8 * smoothstep(0.35, 0.8, -ray.y / dist));
        power *= mix(0.5 * smoothstep(80.0, 300.0, dist), 1.0, uNight) * (1.0 - smoothstep(reach * 0.7, reach, dist));
        vGlow = vec3(1.0, 0.05, 0.02) * power * fogExtinction(world, -mvPosition.z);
        gl_PointSize = power > 0.002 ? px : 0.0;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vGlow;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = 1.0 - smoothstep(0.0, 1.0, r);
        gl_FragColor = vec4(vGlow * (a * a * 0.5 + (1.0 - smoothstep(0.1, 0.5, r)) * 2.6), 1.0);
      }`,
  });
  mat.name = 'CrossingAlarm';
  return mat;
}
