import * as THREE from 'three';

/**
 * 太陽（夜間為月亮）方向與直射強度，供不受場景燈光影響的著色器使用（樹影貼花）。
 * xyz＝指向太陽的單位向量（世界座標），w＝直射光相對晴天白晝的強度 0～1（陰天、夜間趨近 0）。
 */
export const sunState = { value: new THREE.Vector4(0, 1, 0, 1) };
