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

