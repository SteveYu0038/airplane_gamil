// 泛光前 HDR 取樣清理（G5 黑畫面修正），獨立成無相依模組以便單元測試；說明見 postFxComposer.ts。
const HDR_MAX = 64.0;
export const SANITIZE_GLSL = /* glsl */ `
bool hdrBad(float x) { return (floatBitsToUint(x) & 0x7f800000u) == 0x7f800000u; }
vec4 hdrSanitize(highp vec4 t) {
  vec3 c = t.rgb;
  float a = t.a;
  if (hdrBad(c.r) || hdrBad(c.g) || hdrBad(c.b)) c = vec3(0.0);
  if (hdrBad(a)) a = 1.0;
  return vec4(clamp(c, vec3(0.0), vec3(${HDR_MAX.toFixed(1)})), a);
}`;

// postprocessing 6.x LuminanceMaterial 片段著色器中讀取輸入的那一行（套件升級時由測試把關）
export const LUMINANCE_SAMPLE_LINE = 'vec4 texel=texture2D(inputBuffer,vUv);';

/** 把 NaN／Inf 清理插入泛光亮度擷取著色器；找不到預期程式碼時回傳 null（呼叫端改用獨立一道）。 */
export function patchLuminanceShader(source: string): string | null {
  if (!source.includes(LUMINANCE_SAMPLE_LINE) || !source.includes('void main(')) return null;
  return source
    .replace('void main(', `${SANITIZE_GLSL}\nvoid main(`)
    .replace(LUMINANCE_SAMPLE_LINE, 'vec4 texel=hdrSanitize(texture2D(inputBuffer,vUv));');
}


/** 修補時往外找正常像素的距離（像素）：先看 1 與 3，整圈都壞再逐步放大，涵蓋約 80 像素厚的壞像素帶 */
export const REPAIR_RINGS = [1, 3, 6, 11, 20, 40] as const;

/**
 * 輸出前的最後防線：NaN／Inf 像素經色調映射會變成黑點或黑線，改用周圍正常像素的平均補上。
 * 併入最後一道合成（與泛光、色調映射同一個著色器），正常像素只多一次位元比對，不改變其顏色。
 * 以 texelFetch 直接取像素：線性過濾遇到相鄰的 NaN，權重為 0 仍會得到 NaN，壞像素帶邊緣就補不回來。
 * 這只避免畫面出現黑線，材質本身算錯仍要從來源修正。
 */
export const REPAIR_GLSL = /* glsl */ `${SANITIZE_GLSL}
bool hdrBad3(vec3 c) { return hdrBad(c.r) || hdrBad(c.g) || hdrBad(c.b); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = inputColor;
  if (!hdrBad3(inputColor.rgb)) return;
  const int rings[${REPAIR_RINGS.length}] = int[${REPAIR_RINGS.length}](${REPAIR_RINGS.join(', ')});
  ivec2 size = textureSize(inputBuffer, 0);
  ivec2 at = ivec2(uv * vec2(size));
  vec3 sum = vec3(0.0);
  float n = 0.0;
  for (int k = 0; k < ${REPAIR_RINGS.length}; k++) {
    for (int i = 0; i < 4; i++) {
      ivec2 p = at + rings[k] * (i < 2 ? ivec2(0, i * 2 - 1) : ivec2(i * 2 - 5, 0));
      if (p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y) continue;
      vec3 c = texelFetch(inputBuffer, p, 0).rgb;
      if (hdrBad3(c)) continue;
      c = clamp(c, vec3(0.0), vec3(${HDR_MAX.toFixed(1)}));
      // 依亮度降低權重：相鄰像素若只有部分取樣算錯，亮度會異常高，直接平均會擴散成亮斑
      float w = 1.0 / (1.0 + max(c.r, max(c.g, c.b)));
      sum += c * w;
      n += w;
    }
    if (k > 0 && n > 0.0) break;
  }
  outputColor = vec4(n > 0.0 ? sum / n : vec3(0.0), 1.0);
}`;
