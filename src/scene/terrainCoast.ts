/**
 * 第五輪第六批：沙灘地面（地形片段著色器的一部分，由 terrainDetail.ts 併入）。
 *
 * 沙灘原本是一片均勻的米黃色。這裡依頂點屬性 aLand.z（沙灘與海床）與海拔即時畫出，不新增貼圖：
 * - 濕沙：海面附近顏色較深、較平滑；邊界隨雜訊進退
 * - 高潮線：漂流物、碎貝殼與海草的深色斑點帶
 * - 乾沙：顆粒、風吹沙紋、腳印般的凹凸
 * - 灘後：濱海植物（馬鞍藤、濱刺麥等）成片蔓延，並打散與後方草地之間的直線邊界
 *
 * 高度門檻配合 50 m 地形格的岸線坡度，濃淡為視覺調校值，需驗證。
 * 接在農地、市街之後、機場草皮之前；使用 terrainDetail.ts 已算好的 tdFw、tdDist、tdH、tdRough。
 */
export const COAST_ALBEDO_GLSL = /* glsl */ `
{
  // 花蓮海岸是礫灘：大理岩與片岩磨圓的灰白卵石，崖腳較陡處也是（mountainRules.ts 的 MARBLE_ZONE）
  float tdShingle = uMtnReady * mtnMarble(vTDWorld.xz);
  // 環礁的珊瑚沙：粒徑粗、濕沙仍偏暖而不發灰，濕沙帶也窄（沙洲只高出海面一兩公尺，否則整片都是灰褐色）
  float tdCoral = step(abs(vTDLand.w * 42.5 - 6.0), 0.5);
  vec3 tdWetK = mix(vec3(0.50, 0.49, 0.50), vec3(0.62, 0.575, 0.50), tdCoral);
  float tdSandN = tdNoise(vTDWorld.xz / 17.0 + 131.0) - 0.5;
  float tdSandW = smoothstep(0.30, 0.70, tdLand.z + tdSandN * 0.55) * (1.0 - tdAir) * smoothstep(0.80, 0.94, vTDNormal.y + 0.30 * tdShingle);
  if (tdSandW > 0.003 && vTDWorld.y <= -3.0) {
    // 海床：與濕沙同樣深一階；否則 −3 m 等深線會透過淺水露出一條明顯的色階
    diffuseColor.rgb *= mix(vec3(1.0), tdWetK, tdSandW);
  } else if (tdSandW > 0.003) {
    // 雜訊座標轉向，避免與地形格線平行
    vec2 q = mat2(0.829, 0.559, -0.559, 0.829) * vTDWorld.xz;
    float fw = tdFw;
    float y = vTDWorld.y;
    float n1 = tdNoise(q / 9.0 + 3.0), n2 = tdNoise(q / 1.9 + 21.0), n3 = tdNoise(q / 0.32 + 7.0), n4 = tdNoise(q / 0.07 + 13.0);
    float l2 = tdLod(1.9, fw), l3 = tdLod(0.32, fw), l4 = tdLod(0.07, fw);
    float lv = y + (n1 - 0.5) * 0.55 + (n2 - 0.5) * 0.16 * l2;
    vec3 dry = diffuseColor.rgb;
    if (tdShingle > 0.003) {
      // 兩種比例的岩石圖磚由上往下投影：近處是巨礫，遠處是成片的色差
      vec2 qx = mat2(0.829, 0.559, -0.559, 0.829) * tdDx, qy = mat2(0.829, 0.559, -0.559, 0.829) * tdDy;
      vec4 g1 = textureGrad(uMtnRock, q / 11.0, qx / 11.0, qy / 11.0), g2 = textureGrad(uMtnRock, q.yx / 74.0, qx.yx / 74.0, qy.yx / 74.0);
      dry = mix(dry, mix(vec3(0.150, 0.150, 0.142), vec3(0.236, 0.232, 0.218), g2.a) * mix(1.0, g1.b * 2.0, 0.85) * mix(1.0, g2.b * 2.0, 0.4), tdShingle);
    }
    // 地形細節已把沙灘乘上一般裸土的明暗；這裡以大小斑塊與顆粒加強
    dry *= 1.0 + ((n1 - 0.5) * 0.22 + (n2 - 0.5) * 0.16 * l2 + (n3 - 0.5) * 0.20 * l3 + (n4 - 0.5) * 0.30 * l4) * smoothstep(-3.0, -1.5, y);
    // 風吹沙紋：波長約 0.35 m，走向隨位置彎曲
    float rp = (1.0 - tdShingle) * sin((q.x + (n1 - 0.5) * 6.0 + (n2 - 0.5) * 0.9) / 0.35 * 6.2831853) * tdLod(0.55, fw) * smoothstep(1.2, 1.9, lv);
    dry *= 1.0 + rp * 0.05;
    // 濕沙：反照率約為乾沙一半
    float wet = 1.0 - smoothstep(mix(0.35, 0.16, tdCoral), mix(0.95, 0.64, tdCoral), lv);
    vec3 c = mix(dry, dry * tdWetK, wet);
    // 高潮線：約 1.1～1.5 m 處的漂流物
    float wrack = smoothstep(0.95, 1.15, lv) * (1.0 - smoothstep(1.25, 1.60, lv));
    float bits = smoothstep(0.62, 0.86, n2 * 0.45 * l2 + 0.225 * (1.0 - l2) + n3 * 0.55 * l3 + 0.275 * (1.0 - l3));
    c = mix(c, vec3(0.070, 0.058, 0.040), wrack * mix(0.16, bits, l3) * mix(0.8, 0.4, tdCoral));
    // 灘後植物：離海越高越密，與後方草地自然相接
    float back = smoothstep(1.7, 3.4, lv + tdSandN * 1.6);
    float vine = 1.0 - smoothstep(0.40, 0.62, tdNoise(q / 5.3 + 55.0) * 0.6 + n2 * 0.4 + 0.42 - back * 0.55);
    vec3 plant = mix(vec3(0.070, 0.112, 0.034), vec3(0.128, 0.146, 0.060), n1) * (0.80 + 0.4 * mix(0.5, n3, l3));
    c = mix(c, plant, vine * 0.82 * (1.0 - 0.75 * tdShingle));
    diffuseColor.rgb = mix(diffuseColor.rgb, c, tdSandW);
    tdH = mix(tdH, ((n2 - 0.5) * 0.10 * l2 + (n3 - 0.5) * 0.045 * l3 + rp * 0.012) * (1.0 - wet * 0.85) + vine * (0.10 + (n3 - 0.5) * 0.12 * l3), tdSandW * uTDStrength);
    // 濕沙有薄水膜：低角度看會反射天空
    tdRough = mix(tdRough, mix(0.02, -0.62, wet * (1.0 - smoothstep(0.25, 0.75, lv))), tdSandW);
  }
}
`;
