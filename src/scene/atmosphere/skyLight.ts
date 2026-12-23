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
export const SKY_DIFFUSE = 1.05;
/**
 * 天空漫射光保留的彩度（亮度不變）。
 * 解析天空為了畫面上的藍天把飽和度拉高，半球積分後的照度紅：藍約 1：6.2（白天、太陽仰角約 31°），
 * 建築與橋下的影子因此近乎深藍黑色。實際晴空散射光再加上周圍受光地面的反光，偏藍程度低得多；
 * 取 0.4 後約 1：2（視覺調校值，需驗證）。
 *
 * 粗糙表面（草地、泥土、混凝土）的環境反射涵蓋近半個天空，性質與漫射相同，所以依粗糙度套用同一比例；
 * 天空本身、水面與光滑表面（玻璃、機身）的反射不受影響。
 */
export const SKY_DIFFUSE_CHROMA = 0.4;
export const COCKPIT_DIFFUSE = 2.8;
export const COCKPIT_DIFFUSE_DEFINE = 'SKY_DIFFUSE_COCKPIT';
/** 水面：水色已依原本的藍天照度調校，維持原比例（不降彩度） */
export const WATER_DIFFUSE = 0.8;
export const WATER_DIFFUSE_DEFINE = 'SKY_DIFFUSE_WATER';

const CALL = 'iblIrradiance += getIBLIrradiance( geometryNormal );';
const SPECULAR_CALL = 'radiance += iblRadiance;';
let installed = false;

/** 改寫 three.js 的環境光片段；須在任何材質第一次編譯前呼叫（重複呼叫無作用） */
export function installSkyLight(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  if (!chunks.lights_fragment_maps.includes(CALL) || !chunks.lights_fragment_maps.includes(SPECULAR_CALL)) {
    console.warn('[skyLight] three.js 的環境光片段已變更，天空漫射比例未套用');
    return;
  }
  chunks.lights_fragment_maps = chunks.lights_fragment_maps.replace(
    CALL,
    `#ifdef ${COCKPIT_DIFFUSE_DEFINE}
				vec3 cabinIrradiance = getIBLIrradiance( geometryNormal );
				cabinIrradiance = mix( vec3( dot( cabinIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ) * vec3( 1.04, 1.0, 0.94 ), cabinIrradiance, 0.4 );
				iblIrradiance += cabinIrradiance * ${COCKPIT_DIFFUSE.toFixed(2)};
			#elif defined( ${WATER_DIFFUSE_DEFINE} )
				iblIrradiance += getIBLIrradiance( geometryNormal ) * ${WATER_DIFFUSE.toFixed(2)};
			#else
				vec3 skyIrradiance = getIBLIrradiance( geometryNormal );
				iblIrradiance += mix( vec3( dot( skyIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), skyIrradiance, ${SKY_DIFFUSE_CHROMA.toFixed(2)} ) * ${SKY_DIFFUSE.toFixed(2)};
			#endif`
  ).replace(
    SPECULAR_CALL,
    `#if ! defined( ${COCKPIT_DIFFUSE_DEFINE} ) && ! defined( ${WATER_DIFFUSE_DEFINE} )
		iblRadiance = mix( iblRadiance, mix( vec3( dot( iblRadiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), iblRadiance, ${SKY_DIFFUSE_CHROMA.toFixed(2)} ), smoothstep( 0.55, 0.95, material.roughness ) );
	#endif
	${SPECULAR_CALL}`
  );
}

/** 水面材質：環境漫射光維持原本的藍天照度 */
export function useWaterSkyLight(mat: THREE.MeshStandardMaterial): void {
  mat.defines = { ...mat.defines, [WATER_DIFFUSE_DEFINE]: '' };
  mat.needsUpdate = true;
}

/** 座艙材質：環境漫射光維持內裝反光的亮度 */
export function useCockpitSkyLight(mats: Iterable<THREE.MeshStandardMaterial>): void {
  for (const m of mats) {
    m.defines = { ...m.defines, [COCKPIT_DIFFUSE_DEFINE]: '' };
    m.needsUpdate = true;
  }
}
