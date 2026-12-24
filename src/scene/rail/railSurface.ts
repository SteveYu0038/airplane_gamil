import { KIND_STYLE, RAIL_BED } from '../roads/roadTiles';

/**
 * 鐵路路面的著色器片段：道碴或混凝土版式軌道、枕木、鋼軌、排水溝與電纜槽。
 * 以公尺為單位計算（橫向＝離中心線的距離），雙線時兩條軌道各自繪製；解析不到時改為平均色。
 */

const f = (v: number): string => v.toFixed(4);
const kinds = Object.keys(RAIL_BED).map(Number);

/** 需要 rdNoise、rdBand、rdDash（roadSystem.ts） */
export const RAIL_PARS_GLSL = /* glsl */ `
        // 路基半寬、軌道離中心線的距離、軌距的一半、是否為版式軌道
        vec4 rdRailBed(float kind) {
          ${kinds.map((k, i) => `${i + 1 < kinds.length ? `if (kind < ${(k + 0.5).toFixed(1)}) ` : ''}return vec4(${f(KIND_STYLE[k].widthM / 2)}, ${f(RAIL_BED[k].offset)}, ${f(RAIL_BED[k].gauge)}, ${RAIL_BED[k].slab ? '1.0' : '0.0'});`).join('\n          ')}
        }
        vec3 rdRailway(float kind, float u, float v) {
          vec4 bed = rdRailBed(kind);
          float x = u * bed.x;
          float fx = fwidth(x) + 1e-4;
          float fv = fwidth(v) + 1e-4;
          float side = bed.y > 0.0 ? sign(x) : 1.0;
          // t：離自己那條軌道中心的距離
          float t = bed.y > 0.0 ? abs(x) - bed.y : x;
          float at = abs(t);
          float near = 1.0 - smoothstep(0.05, 0.35, max(fx, fv * 0.5));
          float stain = rdNoise(vec2(v * 0.11 + kind, x * 0.9));
          vec3 col;
          float slab = 0.0;
          if (bed.w > 0.5) {
            // 混凝土道床：較淺，中央排水溝與兩側電纜槽
            col = vec3(0.215, 0.212, 0.202) * (0.86 + 0.2 * stain);
            slab = rdBand(at, -1.0, 1.18, fx);
            float joint = 1.0 - rdDash(v + side * 1.3, 5.0, 0.985);
            col = mix(col, vec3(0.275, 0.27, 0.255) * (0.88 + 0.2 * rdNoise(vec2(floor(v / 5.0), side * 7.0 + kind))), slab);
            col *= 1.0 - 0.55 * joint * slab * near;
            col *= 1.0 - 0.45 * rdBand(at, 1.18, 1.30, fx);
            if (bed.y > 0.0) col *= 1.0 - 0.4 * rdBand(abs(x), -1.0, 0.16, fx);
            col *= 1.0 - 0.35 * rdBand(abs(x), bed.x - 0.95, bed.x - 0.88, fx);
            // 輪軌磨耗的鐵鏽色
            col = mix(col, vec3(0.13, 0.105, 0.085), 0.34 * rdBand(abs(at - bed.z), -1.0, 0.24, fx));
          } else {
            // 道碴：碎石顆粒、路肩較細且帶泥土色
            float grit = mix(0.5, rdNoise(vec2(v * 9.0, x * 9.0)), near);
            col = vec3(0.120, 0.108, 0.094) * (0.62 + 0.52 * grit + 0.22 * stain);
            float shoulder = smoothstep(1.55, 2.15, at) * step(bed.y - 0.01, abs(x));
            col = mix(col, vec3(0.098, 0.096, 0.072) * (0.75 + 0.5 * stain), shoulder * 0.8);
            // 預力混凝土枕：長 2.0 m、間距 0.6 m
            float tie = rdDash(v, 0.6, 0.36) * rdBand(at, -1.0, ${f(1.0)}, fx);
            col = mix(col, vec3(0.255, 0.245, 0.225) * (0.8 + 0.3 * rdNoise(vec2(floor(v / 0.6), side * 3.0))), tie * 0.82);
            col = mix(col, vec3(0.085, 0.060, 0.045), 0.42 * rdBand(abs(at - bed.z), -1.0, 0.2, fx));
          }
          // 鋼軌：軌頭磨亮、軌腰鏽褐；細於一個像素時保留最小寬度並降低強度
          float d = abs(at - bed.z);
          float web = max(0.075, fx * 0.7);
          float head = max(0.036, fx * 0.5);
          col = mix(col, vec3(0.060, 0.042, 0.032), (1.0 - smoothstep(web - fx * 0.5, web + fx * 0.5, d)) * 0.075 / web);
          col = mix(col, vec3(0.42, 0.42, 0.41), (1.0 - smoothstep(head - fx * 0.5, head + fx * 0.5, d)) * 0.036 / head * 0.9);
          return col;
        }`;

