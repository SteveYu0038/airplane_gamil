/** 雜訊與逐層淡出函式（地形與機場鋪面共用） */
export const DETAIL_NOISE_GLSL = /* glsl */ `
float tdHash(vec2 i) {
  vec3 p3 = fract(vec3(mod(i, 4096.0).xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float tdNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tdHash(i), tdHash(i + vec2(1.0, 0.0)), u.x),
             mix(tdHash(i + vec2(0.0, 1.0)), tdHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// 依像素涵蓋的地面大小 fw 淡出：特徵尺寸 scale 小於約 2 個像素就不畫
float tdLod(float scale, float fw) {
  return 1.0 - smoothstep(0.25 * scale, 0.6 * scale, fw);
}
`;
