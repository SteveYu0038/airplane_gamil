import { ZONE_LAYERS } from './zoneMap';

/**
 * 地形著色器取用用地地面圖的片段（第六輪補修二十四）：接在 terrainDetail.ts 的山區配色之後、機場草皮之前。
 * 斜看時沿視線方向取四點平均，近地面的線條才不會糊成一片。
 */
export const ZONE_PARS_GLSL = /* glsl */ `
uniform sampler2D uZoneMap;
uniform vec4 uZoneLayer[${ZONE_LAYERS}];
uniform vec2 uZoneInfo;
uniform float uZoneOn;
vec4 tdZoneAt(int i, vec2 p) {
  vec4 l = uZoneLayer[i];
  vec2 u = clamp((p - l.xy) * l.w + 0.5, uZoneInfo.y, 1.0 - uZoneInfo.y);
  return textureLod(uZoneMap, (vec2(float(i % 4), float(i / 4)) + u) * vec2(0.25, 0.5), 0.0);
}
float tdZoneReach(int i, vec2 p) {
  vec2 d = abs(p - uZoneLayer[i].xy);
  return max(d.x, d.y) / max(uZoneLayer[i].z, 0.001);
}
`;

export const ZONE_ALBEDO_GLSL = /* glsl */ `
float tdZone = 0.0;
if (uZoneOn > 0.5 && tdAir < 0.999) {
  vec2 p = vTDWorld.xz;
  // 像素在地面上的長軸與短軸；短軸決定取用的層，長軸方向取多點
  float lx = length(tdDx), ly = length(tdDy);
  vec2 axis = lx > ly ? tdDx : tdDy;
  float major = max(lx, ly), minor = abs(tdDx.x * tdDy.y - tdDx.y * tdDy.x) / max(major, 1e-4);
  float want = clamp(log2(max(max(minor, major * 0.22), 1e-3) / uZoneInfo.x), 0.0, ${(ZONE_LAYERS - 1).toFixed(1)});
  int i = int(floor(want));
  for (int k = 0; k < ${ZONE_LAYERS}; k++) {
    if (i >= ${ZONE_LAYERS} || tdZoneReach(i, p) < 1.0) break;
    i++;
  }
  // 大部分地面沒有用地：先看兩層以上的粗略圖，沒有內容就不必再取
  int far = i + 2;
  bool empty = far < ${ZONE_LAYERS} && tdZoneReach(min(far, ${ZONE_LAYERS - 1}), p) < 0.98 && tdZoneAt(min(far, ${ZONE_LAYERS - 1}), p).a < 0.002;
  if (i < ${ZONE_LAYERS} && !empty) {
    float w = max(want - float(i), smoothstep(0.86, 1.0, tdZoneReach(i, p)));
    int j = i + 1;
    bool more = j < ${ZONE_LAYERS} && tdZoneReach(min(j, ${ZONE_LAYERS - 1}), p) < 1.0;
    if (!more && j < ${ZONE_LAYERS}) w = 0.0;
    vec4 s = vec4(0.0);
    for (int k = 0; k < 4; k++) {
      vec2 q = p + axis * ((float(k) + 0.5) * 0.25 - 0.5);
      vec4 a = tdZoneAt(i, q);
      s += more ? mix(a, tdZoneAt(j, q), w) : a * (1.0 - w);
    }
    s *= 0.25;
    if (s.a > 0.004) {
      // 港區另有鋪面；海面與陡坡不畫
      tdZone = s.a * (1.0 - tdAir) * (1.0 - smoothstep(0.3, 0.9, min(vTDLand.x, vTDLand.y))) * smoothstep(0.25, 0.6, vTDWorld.y) * smoothstep(0.62, 0.80, vTDNormal.y);
      vec3 c = s.rgb / s.a;
      c *= c;
      // 比最近一層更細的質地：草地較明顯，鋪面只有輕微的斑駁
      float green = smoothstep(0.004, 0.03, c.g - max(c.r, c.b * 1.05));
      float n1 = tdNoise(p / 0.55 + 7.0) - 0.5, n2 = tdNoise(p / 1.9 + 3.0) - 0.5;
      float grain = n1 * tdLod(0.55, tdFwGrass) + n2 * 0.7 * tdLod(1.9, tdFwGrass);
      c *= 1.0 + grain * mix(0.10, 0.38, green);
      diffuseColor.rgb = mix(diffuseColor.rgb, c, tdZone);
      tdH = mix(tdH, grain * 0.10 * green * tdFade, tdZone);
      tdRough = mix(tdRough, 0.0, tdZone);
    }
  }
}
`;
