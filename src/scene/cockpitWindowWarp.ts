/**
 * 駕駛艙前窗開口修正（只影響座艙內裝，外觀機身不變）。
 *
 * 問題：方案 B v09 模型的座艙前擋風玻璃位置偏高、垂直開口偏小。以機長眼位 Ref_Pilot_Eye
 * (y 4.68 m) 量測，前窗下緣只在 y 4.58 m（水平線下約 3°）、上緣 y 4.90 m（水平線上約 11°），
 * 前窗可視範圍僅約 14° 高；進場時跑道（約在機頭方向下方 5～7°）會被窗框擋住。
 *
 * 作法：在模型載入時，對座艙外殼、窗框、擋風玻璃三個網格做「依高度的分段線性重映射」：
 *   y ≤ 3.90 m 不變；窗下緣 4.58 → 4.30 m；窗上緣 4.90 → 5.00 m；y ≥ 5.53 m（頂板）不變。
 * 前窗開口因此約放大 2.2 倍，擋風玻璃傾角由約 23° 變為約 42°（相對水平），
 * 遮光罩前緣成為向下視線的遮蔽邊界。座艙視角時外觀機身本來就隱藏，因此不影響外觀。
 *
 * 此為遊戲端暫行修正；長期應回寫到 Blender 資產（工作檔/B/Airbus_A320neo_B_*.blend）。
 * 所有數值為依模型量測推算的視覺調整，非 Airbus 官方尺寸（需驗證）。
 */
import * as THREE from 'three';

/** 需重映射的座艙網格（依名稱） */
export const COCKPIT_WINDOW_WARP_NODES = ['Airbus_Cockpit_Shell', 'Airbus_Cockpit_WindowFrames', 'Airbus_Cockpit_Windshield'] as const;

/** 高度重映射節點（根物件座標 y，m）：[原始, 修正後]，須單調遞增 */
export const COCKPIT_WINDOW_WARP_KNOTS: ReadonlyArray<readonly [number, number]> = [
  [3.9, 3.9],
  [4.58, 4.3],
  [4.9, 5.0],
  [5.53, 5.53],
];

/** 分段線性高度重映射（範圍外不變） */
export function warpCockpitHeight(y: number, knots: ReadonlyArray<readonly [number, number]> = COCKPIT_WINDOW_WARP_KNOTS): number {
  if (y <= knots[0][0] || y >= knots[knots.length - 1][0]) return y;
  for (let i = 1; i < knots.length; i++) {
    const [x1, y1] = knots[i];
    if (y <= x1) {
      const [x0, y0] = knots[i - 1];
      return y0 + ((y - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return y;
}

/**
 * 對座艙網格套用前窗開口修正。
 * @param root 模型根物件（Airbus_Airliner_Root，座標與 aircraftConfig 根物件座標一致）
 * @returns 實際修正的網格數
 */
export function applyCockpitWindowWarp(root: THREE.Object3D): number {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const toRoot = new THREE.Matrix4();
  const toLocal = new THREE.Matrix4();
  const v = new THREE.Vector3();
  let count = 0;

  for (const name of COCKPIT_WINDOW_WARP_NODES) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    node.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      // 共用幾何時先複製，避免影響其他物件
      const geo = mesh.geometry.clone();
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      toRoot.multiplyMatrices(rootInv, mesh.matrixWorld);
      toLocal.copy(toRoot).invert();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
        v.y = warpCockpitHeight(v.y);
        v.applyMatrix4(toLocal);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      mesh.geometry = geo;
      count++;
    });
  }
  return count;
}
