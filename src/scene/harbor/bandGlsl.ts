import { DETAIL_NOISE_GLSL } from '../terrainDetail';

/**
 * 立面圖樣共用的著色器函式（需先有 DETAIL_NOISE_GLSL，已一併包含）：廟宇與運動場館的材質使用。
 * tmLine 與 tmBox 以像素寬度柔化邊緣，細到看不清楚時收斂到平均濃度。
 */
export const BAND_GLSL = /* glsl */ `
${DETAIL_NOISE_GLSL}
float tmHash(float a, float b) { return fract(sin(a * 91.73 + b * 47.31 + 0.7) * 43758.5453); }
// 週期 p、線寬 w 的細線；細到看不清楚時改為平均濃度
float tmLine(float x, float p, float w, float fw) {
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  return (1.0 - smoothstep(w * 0.5, w * 0.5 + fw, d)) * min(1.0, w / fw) * tdLod(p, fw) + (1.0 - tdLod(p, fw)) * w / p;
}
float tmBox(float x, float a, float b, float fw) { return clamp((x - a) / fw + 0.5, 0.0, 1.0) * clamp((b - x) / fw + 0.5, 0.0, 1.0); }
`;
