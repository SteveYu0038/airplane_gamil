import * as THREE from 'three';

/**
 * 天空光與日光的比例（第五輪）。
 *
 * 晴天水平面照度以直射日光為主、天空散射光只占一小部分（太陽仰角約 30° 時大致為 4：1，需驗證）。
 * 先前環境貼圖同時負責「漫射照明」與「鏡面反射」，為了讓反射夠亮把整張圖提高 1.4 倍，
 * 漫射部分因此與日光相當：所有灰色表面偏藍、陰影很淡，像陰天。
 * 這裡把兩者拆開：反射維持天空原本的亮度，漫射另乘 SKY_DIFFUSE；日光強度則相應提高（environmentRig.ts）。
 *
 * 座艙內看不到大部分天空，主要靠日光照到內裝後的反光：座艙材質以 define 改用 COCKPIT_DIFFUSE，
 * 並去除六成藍色（內裝為中性灰，反光不帶天空的藍）。數值均為視覺調校值。
 */
export const SKY_DIFFUSE = 0.8;
export const COCKPIT_DIFFUSE = 2.8;
export const COCKPIT_DIFFUSE_DEFINE = 'SKY_DIFFUSE_COCKPIT';

const CALL = 'iblIrradiance += getIBLIrradiance( geometryNormal );';
let installed = false;

/** 改寫 three.js 的環境光片段；須在任何材質第一次編譯前呼叫（重複呼叫無作用） */
export function installSkyLight(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  if (!chunks.lights_fragment_maps.includes(CALL)) {
    console.warn('[skyLight] three.js 的環境光片段已變更，天空漫射比例未套用');
    return;
  }
  chunks.lights_fragment_maps = chunks.lights_fragment_maps.replace(
    CALL,
    `#ifdef ${COCKPIT_DIFFUSE_DEFINE}
				vec3 cabinIrradiance = getIBLIrradiance( geometryNormal );
				cabinIrradiance = mix( vec3( dot( cabinIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ) * vec3( 1.04, 1.0, 0.94 ), cabinIrradiance, 0.4 );
				iblIrradiance += cabinIrradiance * ${COCKPIT_DIFFUSE.toFixed(2)};
			#else
				iblIrradiance += getIBLIrradiance( geometryNormal ) * ${SKY_DIFFUSE.toFixed(2)};
			#endif`
  );
}

/** 座艙材質：環境漫射光維持內裝反光的亮度 */
export function useCockpitSkyLight(mats: Iterable<THREE.MeshStandardMaterial>): void {
  for (const m of mats) {
    m.defines = { ...m.defines, [COCKPIT_DIFFUSE_DEFINE]: '' };
    m.needsUpdate = true;
  }
}
