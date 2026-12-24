import * as THREE from 'three';
import type { CoastField } from './coastField';
import type { SeaLook } from './seaState';
import { sunGlint } from '../atmosphere/sunState';
import { useWaterSkyLight } from '../atmosphere/skyLight';

/**
 * V6 海面材質（取代 W3 寫在 terrainMesh 的海浪著色器，W3 的湧浪與白浪做法保留並擴充）：
 * - 湧浪 4 組（方向固定）＋風浪 2 組（方向跟著地面風），振幅依海況。
 * - 外海白浪依蒲福風級換算的覆蓋率，沿風向拉長成條紋。
 * - 水色依水深由岸邊淺綠漸變到外海深藍（水深來自 CoastField，海床為推估值）。
 * - 岸邊沖刷帶與碎浪（第五輪第六批重做）：沖刷帶為前緣較實、後方鏤空的白沫，外側碎浪線前緣銳利、尾端漸散；
 *   河道、港區等水面狹窄處沒有外海湧浪，依遠場離岸距離判斷後不畫碎浪。
 * - 混濁度：西部沿岸與河口泥沙多，近岸水色偏灰綠；東岸、澎湖與主題島較清（uTurbid）。
 * 遠距離時細部淡出，避免閃爍。
 * - 波浪只改法線，海面網格保持在海平面：網格頂點間距 2.5 km，位移會讓整片海面上下起伏約 1 m，
 *   近岸海床平緩時水邊線會來回移動數十公尺。
 */

export interface OceanMaterialBundle {
  material: THREE.MeshStandardMaterial;
  uniforms: {
    uTime: { value: number };
    uSeaState: { value: number };
    uWhitecap: { value: number };
    uWindDir: { value: THREE.Vector2 };
    uTurbid: { value: number };
    uEstuary: { value: number };
    uReef: { value: THREE.Vector4 };
  };
  setSeaLook: (look: SeaLook) => void;
}

export const OCEAN_DAY_COLOR = 0x0b5b7a;
export const OCEAN_DUSK_COLOR = 0x1b3656;

export function createOceanMaterial(near: CoastField, far: CoastField): OceanMaterialBundle {
  const uniforms = {
    uTime: { value: 0 },
    /** 海況 0（平靜）～1（大浪）：湧浪振幅、碎浪帶寬度 */
    uSeaState: { value: 0.35 },
    /** 外海白浪覆蓋 0..1 */
    uWhitecap: { value: 0.1 },
    /** 風浪前進方向（世界 XZ） */
    uWindDir: { value: new THREE.Vector2(0.7, 0.71).normalize() },
    /** 近岸混濁度 0（清澈）～1（泥沙多） */
    uTurbid: { value: 0 },
    /** 河口、港灣等封閉水域偏河水的程度 0～1（本島 1，離島與主題島 0） */
    uEstuary: { value: 0 },
    /** 珊瑚環礁：中心 x、z 與兩軸半徑的倒數；倒數為 0 表示沒有 */
    uReef: { value: new THREE.Vector4() },
  };

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(OCEAN_DAY_COLOR),
    roughness: 0.3,
    metalness: 0.05,
    transparent: true,
    opacity: 0.92,
  });
  useWaterSkyLight(material);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSeaState = uniforms.uSeaState;
    shader.uniforms.uWhitecap = uniforms.uWhitecap;
    shader.uniforms.uWindDir = uniforms.uWindDir;
    shader.uniforms.uTurbid = uniforms.uTurbid;
    shader.uniforms.uEstuary = uniforms.uEstuary;
    shader.uniforms.uReef = uniforms.uReef;
    shader.uniforms.uSunGlint = sunGlint;
    shader.uniforms.uCoastNear = near.uniform;
    shader.uniforms.uCoastNearInfo = { value: near.info };
    shader.uniforms.uCoastFar = far.uniform;
    shader.uniforms.uCoastFarInfo = { value: far.info };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vOceanWorld;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vOceanWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uSeaState;
        uniform float uWhitecap;
        uniform vec2 uWindDir;
        uniform float uTurbid;
        uniform float uEstuary;
        uniform vec4 uReef;
        uniform float uSunGlint;
        uniform sampler2D uCoastNear;
        uniform vec4 uCoastNearInfo;
        uniform sampler2D uCoastFar;
        uniform vec4 uCoastFarInfo;
        varying vec3 vOceanWorld;
        // 方向波的斜率（解析微分）：d = 方向、k = 波數、w = 角頻率、a = 振幅
        vec2 waveSlope(vec2 p, vec2 d, float k, float w, float a, inout float h) {
          float ph = dot(p, d) * k - uTime * w;
          // 每像素相位變化過大時淡出，避免中遠距離的波紋取樣不足而出現網紋
          a *= 1.0 - smoothstep(0.8, 2.4, fwidth(ph));
          h += sin(ph) * a;
          return d * cos(ph) * a * k;
        }
        // 不含 sin 的雜湊（同 terrainDetail.ts）：世界座標達數十公里時不會出現格狀紋
        float oceanHash(vec2 i) {
          vec3 p3 = fract(vec3(mod(i, 4096.0).xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }
        float oceanNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(oceanHash(i), oceanHash(i + vec2(1.0, 0.0)), f.x), mix(oceanHash(i + vec2(0.0, 1.0)), oceanHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        // 海岸場取樣：w = 是否在覆蓋範圍內（邊緣 8% 淡出）
        vec4 coastSample(sampler2D t, vec4 info, vec2 p, out float w) {
          vec2 uv = (p - info.xy) * info.z;
          vec2 e = min(uv, 1.0 - uv);
          w = info.w * smoothstep(0.0, 0.08, min(e.x, e.y));
          return texture2D(t, clamp(uv, 0.0, 1.0));
        }
        // 這個方向 250 m 處離岸夠遠才算水路相通；窄水道與隔著陸地的外海不算
        float seaReach(vec2 q) {
          float w; float b = coastSample(uCoastNear, uCoastNearInfo, q, w).b;
          return mix(1.0, smoothstep(0.08, 0.22, b), w);
        }
        vec2 rot2(vec2 v, float a) { float c = cos(a); float s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }`
      )
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= uSunGlint;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vOceanWorld.xz;
          float dist = length(cameraPosition - vOceanWorld);
          // 遠處淡出細部（避免閃爍），近處 4 組湧浪＋2 組風浪
          float detail = 1.0 - smoothstep(1500.0, 9000.0, dist);
          // 湧浪在 6～20 km 間淡出成平滑海面，避免遠處出現條紋
          float swellFade = 1.0 - smoothstep(6000.0, 20000.0, dist);
          float sea = 0.55 + uSeaState;

          // --- 水深與離岸距離（近場 24 m/px、遠場 400 m/px） ---
          float wN; float wF;
          vec4 cN = coastSample(uCoastNear, uCoastNearInfo, p, wN);
          vec4 cF = coastSample(uCoastFar, uCoastFarInfo, p, wF);
          float depth = mix(mix(30.0, cF.g * 48.0, wF), cN.g * 48.0, wN);
          float hNear = mix(-6.0, cN.r * 8.0 - 6.0, wN);
          float shore = cN.b * 600.0;
          // 淺水處波浪被海床削弱（岸邊 2 m 以內明顯變平）
          float shoal = mix(0.45, 1.0, smoothstep(0.5, 6.0, depth));

          float h = 0.0;
          vec2 g = vec2(0.0);
          g += waveSlope(p, normalize(vec2(0.82, 0.57)), 0.021, 0.62, 0.55 * sea, h);
          g += waveSlope(p, normalize(vec2(0.35, 0.94)), 0.034, 0.80, 0.32 * sea, h);
          g += waveSlope(p, normalize(vec2(-0.62, 0.78)), 0.058, 1.05, 0.16 * sea, h);
          g += waveSlope(p, normalize(vec2(0.97, -0.24)), 0.091, 1.32, 0.09 * sea, h);
          g *= (0.35 + 0.65 * detail) * swellFade;
          float wind = 0.0;
          vec2 gw = waveSlope(p, rot2(uWindDir, 0.18), 0.42, 2.9, 0.012 * sea, wind)
                  + waveSlope(p, rot2(uWindDir, -0.32), 0.67, 3.6, 0.008 * sea, wind);
          g += gw * detail;
          g *= shoal;
          vec3 nW = normalize(vec3(-g.x, 1.0, -g.y));

          // 開闊程度：四周 800 m 處至少一側離岸夠遠才算面向外海；河道、港區與潟湖沒有湧浪進來
          float open = 1.0;
          float calm = 0.0;
          if (wN > 0.0 && shore < 420.0) {
            float o1 = 1.0 - wF; float o2 = o1; float w0;
            vec4 e1 = coastSample(uCoastFar, uCoastFarInfo, p + vec2(800.0, 0.0), w0); o1 = max(o1, e1.b * seaReach(p + vec2(250.0, 0.0)));
            vec4 e2 = coastSample(uCoastFar, uCoastFarInfo, p - vec2(800.0, 0.0), w0); o1 = max(o1, e2.b * seaReach(p - vec2(250.0, 0.0)));
            vec4 e3 = coastSample(uCoastFar, uCoastFarInfo, p + vec2(0.0, 800.0), w0); o2 = max(o2, e3.b * seaReach(p + vec2(0.0, 250.0)));
            vec4 e4 = coastSample(uCoastFar, uCoastFarInfo, p - vec2(0.0, 800.0), w0); o2 = max(o2, e4.b * seaReach(p - vec2(0.0, 250.0)));
            open = smoothstep(0.35, 0.95, max(o1, o2));
            calm = (1.0 - open) * wN * (1.0 - smoothstep(260.0, 420.0, shore));
          }
          float estuary = calm * uEstuary;

          // --- 水色：淺灘偏綠、近岸大陸棚藍綠、外海深藍（基色＝材質顏色，隨時段改變） ---
          vec3 deepCol = diffuseColor.rgb;
          vec3 shelfCol = deepCol * vec3(0.85, 1.25, 0.95) + vec3(0.014, 0.045, 0.030);
          vec3 shallowCol = deepCol * vec3(1.15, 1.65, 1.20) + vec3(0.045, 0.060, 0.038);
          float tShelf = 1.0 - exp(-depth / 18.0);
          float tShallow = 1.0 - exp(-depth / 2.6);
          // 泥沙：以大尺度雜訊形成不規則的濁水帶，離岸越遠越淡
          float silt = uTurbid * (1.0 - smoothstep(12.0, 44.0, depth + (oceanNoise(p * 0.0011) - 0.5) * 20.0 + (oceanNoise(p * 0.0046 + 7.0) - 0.5) * 9.0));
          vec3 siltCol = mix(vec3(0.050, 0.110, 0.094), vec3(0.118, 0.132, 0.096), exp(-depth / 9.0)) * (0.35 + 0.65 * smoothstep(0.02, 0.12, deepCol.b));
          vec3 water = mix(shallowCol, mix(shelfCol, deepCol, tShelf), tShallow);
          // 環礁潟湖：白色珊瑚沙把光反射回來，淺處碧綠、深處轉為藍綠
          float px = length(fwidth(p)); // 導數須在分支外計算
          float coral = uReef.z > 0.0 ? 1.0 - smoothstep(1.10, 1.42, length((p - uReef.xy) * uReef.zw)) : 0.0;
          if (coral > 0.0) {
            vec3 lagoon = mix(vec3(0.150, 0.420, 0.370), vec3(0.018, 0.200, 0.250), 1.0 - exp(-depth / 6.5)) * (0.30 + 0.70 * smoothstep(0.02, 0.12, deepCol.b));
            // 塊礁：每 46 m 一格、位置與大小不一，密集處連成大片礁盤；中央珊瑚密而深，往外漸疏成一叢一叢，周圍一圈是魚群啃光海草的白沙
            vec2 rc = p / 46.0, ri = floor(rc);
            float rd = 1e3;
            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
              vec2 cell = ri + vec2(float(i), float(j));
              float r0 = oceanHash(cell + 7.0);
              float flock = smoothstep(0.42, 0.66, oceanNoise(cell / 5.0 + 3.0));
              if (r0 > 0.16 + 0.62 * flock) continue;
              vec2 at = (cell + 0.5 + (vec2(oceanHash(cell + 19.0), oceanHash(cell + 41.0)) - 0.5) * 0.8 - rc) * 46.0;
              float r1 = oceanHash(cell + 63.0);
              float e = length(at) - (3.0 + 13.0 * r1 * r1 + 15.0 * flock * r1);
              rd = min(rd, e);
            }
            rd += (oceanNoise(p / 8.3 + 5.0) - 0.5) * 11.0 + (oceanNoise(p / 2.7) - 0.5) * 4.5;
            float fine = 1.0 - smoothstep(0.6, 2.4, px);
            float clump = mix(0.5, oceanNoise(p / 2.3 + 13.0) * 0.55 + oceanNoise(p / 5.7) * 0.45, fine);
            // 珊瑚的疏密：由外緣往內 9 m 漸密；外緣只剩零星幾叢
            float dense = 1.0 - smoothstep(-9.0, 1.5 + px, rd);
            float edge = 0.05 + px * 0.05; // 叢緣約 1 m；遠處隨像素放寬
            float head = smoothstep(0.40 - edge, 0.40 + edge, dense + (clump - 0.5) * 1.1 * (1.0 - dense * 0.55)) * smoothstep(0.0, 0.12, dense);
            float halo = (1.0 - smoothstep(2.0, 11.0 + px, rd)) * (1.0 - head);
            float seen = detail * exp(-depth / 10.0);
            lagoon *= 1.0 + 0.13 * halo * seen;
            // 叢與叢之間露出沙底；頂部較淺處偏褐黃
            vec3 reefTone = mix(vec3(0.30, 0.44, 0.52), vec3(0.88, 0.80, 0.66), smoothstep(0.36, 0.66, clump));
            lagoon = mix(lagoon, lagoon * reefTone, head * (0.55 + 0.45 * dense) * seen);
            water = mix(water, lagoon, coral * (1.0 - smoothstep(9.0, 22.0, depth)));
          }
          water = mix(water, siltCol, silt * 0.88);
          // 河口與港灣：與河面同一組灰綠色（roadSystem.ts 的河水），出海口才逐漸轉為海水色
          vec3 riverCol = mix(vec3(0.030, 0.064, 0.050), vec3(0.078, 0.098, 0.062), oceanNoise(p / 64.0 + 11.0) * 0.7 + 0.15) * (0.35 + 0.65 * smoothstep(0.02, 0.12, deepCol.b));
          water = mix(water, riverCol, estuary * 0.92);
          // 只有淺水透得出海床；深水完全不透明，否則海床網格的範圍邊界會透出直線色差
          diffuseColor.a = mix(diffuseColor.a, 1.0, smoothstep(5.0, 18.0, depth));
          // 浪谷略深、浪峰略亮（次表面散射的簡化）
          water *= 0.9 + 0.2 * smoothstep(-1.0, 1.0, h / max(0.4, sea));

          // --- 外海白浪：浪峰且雜訊高處；沿風向拉長；覆蓋率依蒲福風級 ---
          vec2 wp = vec2(dot(p, uWindDir), dot(p, vec2(-uWindDir.y, uWindDir.x)));
          float crest = smoothstep(0.55, 1.05, h / max(0.4, sea));
          // 大尺度斑塊（哪一帶在碎浪）× 沿風向拉長的細條紋 × 細碎邊緣；解析不到時改為平均覆蓋（遠處海面略亮）
          float wcPatch = oceanNoise(wp * vec2(0.010, 0.022) - vec2(uTime * 0.12, 0.0));
          float streak = oceanNoise(wp * vec2(0.06, 0.22) - vec2(uTime * 0.55, 0.0));
          float fine = oceanNoise(p * 0.9 + vec2(uTime * 0.3, -uTime * 0.2));
          float fv = wcPatch * 0.35 + streak * 0.40 + crest * 0.30 + fine * 0.20;
          float thr = mix(0.95, 0.50, uWhitecap);
          float wcAlias = smoothstep(0.35, 1.2, fwidth(wp.y * 0.22));
          float wcSharp = smoothstep(thr, thr + 0.10, fv) * 0.9;
          float whitecaps = mix(wcSharp, uWhitecap * 0.10, wcAlias) * step(0.001, uWhitecap) * detail * smoothstep(3.0, 12.0, depth);

          // --- 岸邊：沖刷帶隨拍岸節奏進退，外側碎浪線向岸推進 ---
          float shoreFoam = 0.0;
          if (wN > 0.0 && shore < 420.0) {
            // 白沫的鏤空紋理：兩層雜訊的山脊（泡沫網），解析不到時改用平均覆蓋
            float r1 = 1.0 - abs(oceanNoise(p * 0.42 + vec2(uTime * 0.10, -uTime * 0.07)) * 2.0 - 1.0);
            float r2 = 1.0 - abs(oceanNoise(p * 1.35 + vec2(-uTime * 0.13, uTime * 0.09) + 31.0) * 2.0 - 1.0);
            float laceLod = 1.0 - smoothstep(0.35, 1.3, px);
            float lace = mix(0.46, smoothstep(0.55, 0.95, r1 * 0.58 + r2 * 0.42), laceLod);

            // 沖刷帶：以精確高度為準（海床坡度約 1:10，0.5 m 高差約 5 m 寬）；水舌前緣參差，節奏沿岸不同步
            float along = oceanNoise(p * 0.021);
            float surge = 0.5 + 0.5 * sin(uTime * 0.62 + oceanNoise(p * 0.0045) * 12.566);
            float edgeH = -(0.35 + 0.75 * surge * (0.5 + uSeaState)) * mix(0.35, 1.0, open) + (along - 0.5) * 0.35;
            float run = smoothstep(edgeH - 0.12, edgeH + 0.22, hNear);
            float rim = run * (1.0 - smoothstep(edgeH + 0.25, edgeH + 0.75, hNear));
            // 遠看解析不到沖刷帶時（像素大於帶寬）補一條窄白線
            float thin = smoothstep(2.0, 9.0, px) * (1.0 - smoothstep(px * 0.8, px * 1.8 + 8.0, shore)) * 0.55;
            float swash = max(run * mix(lace * 0.85, 1.0, rim * 0.55), thin) * mix(0.35, 1.0, open) * (1.0 - 0.85 * estuary);

            // 碎浪線：每道間距隨位置不同；前緣（向岸側）較實，向海側漸散成鏤空的泡沫
            // 波浪在水深接近波高時才破碎，碎浪帶以水深限制，不會在離岸的深水出現白線
            float surfW = (30.0 + 110.0 * uSeaState) * (0.7 + 0.6 * oceanNoise(p * 0.0035 + 9.0));
            float breakD = 1.6 + 5.5 * uSeaState;
            float ph = (shore + (oceanNoise(p * 0.013) - 0.5) * 16.0) / 33.0 + uTime * 0.13;
            float aa = px / 33.0;
            float f = fract(ph);
            float front = smoothstep(0.0, 0.10, f) * (1.0 - smoothstep(0.10, 0.30, f)) * mix(0.75, 1.0, lace);
            float trail = smoothstep(0.02, 0.10, f) * (1.0 - smoothstep(0.12, 0.62, f)) * lace;
            float brkN = oceanNoise(p * 0.012 + vec2(floor(ph) * 3.7, uTime * 0.015));
            float brk = smoothstep(0.42, 0.72, brkN);
            float line = mix(max(front, trail * 0.75) * brk, 0.16, smoothstep(0.12, 0.45, aa));
            float surf = line * (1.0 - smoothstep(surfW * 0.35, surfW, shore)) * (1.0 - smoothstep(breakD * 0.55, breakD, depth)) * (0.40 + 0.60 * uSeaState) * open;
            shoreFoam = max(swash, surf) * wN * (1.0 - smoothstep(5000.0, 9000.0, dist));
          }

          float foam = clamp(max(whitecaps, shoreFoam), 0.0, 1.0);
          diffuseColor.rgb = mix(water, vec3(0.92, 0.95, 0.96), foam * 0.82);
          // 白沫粗糙、不反光；岸線附近略透明以柔化 50 m 網格的岸線鋸齒
          roughnessFactor = mix(roughnessFactor, 0.85, foam);
          float shoreAlpha = smoothstep(-2.5, 0.3, hNear) * wN;
          diffuseColor.a = max(mix(mix(diffuseColor.a, 0.96, estuary), mix(0.72, 0.90, estuary), shoreAlpha), foam * 0.95);
          nW = normalize(mix(nW, vec3(0.0, 1.0, 0.0), foam * 0.6));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`
      );
  };

  return {
    material,
    uniforms,
    setSeaLook: (look) => {
      uniforms.uSeaState.value = look.seaState;
      uniforms.uWhitecap.value = look.whitecap;
      uniforms.uWindDir.value.set(look.dirX, look.dirZ);
    },
  };
}
