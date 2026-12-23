import * as THREE from 'three';

/** 內殼縮進量（公尺）：須大於陰影貼圖的偏移量，機身表面才不會被內殼自己遮住 */
export const SHADOW_HULL_INSET_M = 0.3;
const SEGMENTS = 24;

/**
 * 機身陰影內殼。客機外觀以背光面寫入陰影貼圖（見 useBackFaceShadow），陽光從另一側照來時，
 * 機身的背光面剛好貼著翼根，陰影偏移量會讓翼根漏出一條鋸齒狀亮邊。
 * 在機身等直徑段內放一個縮小的封閉筒，以受光面寫入陰影貼圖，翼根就會落在它的影子裡。
 * 只畫進陰影圖，畫面上不可見。座標沿用機身網格的本地座標（機鼻朝 −Z、上為 +Y）。
 */
export function createShadowHull(body: THREE.Mesh): THREE.Mesh | null {
  const pos = body.geometry.getAttribute('position');
  if (!pos || pos.count === 0) return null;
  let half = 0;
  let top = -Infinity;
  let bottom = Infinity;
  for (let i = 0; i < pos.count; i++) {
    half = Math.max(half, Math.abs(pos.getX(i)));
    top = Math.max(top, pos.getY(i));
    bottom = Math.min(bottom, pos.getY(i));
  }
  // 等直徑段：機頂與機腹都還在最大截面上的前後範圍
  const near = 0.02 * half;
  const range = (test: (y: number) => boolean): [number, number] => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (!test(pos.getY(i))) continue;
      lo = Math.min(lo, pos.getZ(i));
      hi = Math.max(hi, pos.getZ(i));
    }
    return [lo, hi];
  };
  const a = range((y) => y > top - near);
  const b = range((y) => y < bottom + near);
  const z0 = Math.max(a[0], b[0]);
  const z1 = Math.min(a[1], b[1]);
  const rx = half - SHADOW_HULL_INSET_M;
  const ry = (top - bottom) / 2 - SHADOW_HULL_INSET_M;
  if (!(z1 - z0 > half) || rx <= 0 || ry <= 0) return null;

  const geometry = new THREE.CylinderGeometry(1, 1, z1 - z0, SEGMENTS);
  geometry.rotateX(Math.PI / 2);
  geometry.scale(rx, ry, 1);
  geometry.translate(0, (top + bottom) / 2, (z0 + z1) / 2);
  const material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, shadowSide: THREE.FrontSide });
  const hull = new THREE.Mesh(geometry, material);
  hull.name = `${body.name}_ShadowHull`;
  hull.castShadow = true;
  hull.receiveShadow = false;
  hull.raycast = () => {};
  body.add(hull);
  return hull;
}
