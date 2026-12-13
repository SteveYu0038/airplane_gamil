// 程序化客機／教練機模型的共用型別與工具（第二輪 B2：由 aircraftBuilder 抽出）。
// Blender 模型載入失敗或選用無 GLB 的機型時，以程式碼建模的備援外觀。

import * as THREE from 'three';

export interface ProceduralVisualBundle {
  airlinerGroup: THREE.Group;
  fanDiscs: THREE.Object3D[];
  flapPivots: THREE.Object3D[];
  noseGearPivot: THREE.Group;
  leftMainGearPivot: THREE.Group;
  rightMainGearPivot: THREE.Group;
  noseOleoGroup: THREE.Group;
  leftMainOleoGroup: THREE.Group;
  rightMainOleoGroup: THREE.Group;
  beaconMat: THREE.MeshStandardMaterial;
  strobeMat: THREE.MeshStandardMaterial;
  landingLampMat: THREE.MeshStandardMaterial;
  landingBeamMesh: THREE.Mesh;
  landingBeamMat: THREE.MeshBasicMaterial;
  propSpinMultiplier?: number;
  dispose: () => void;
}

export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else if (mesh.material) {
        mesh.material.dispose();
      }
    }
  });
}

/**
 * 程序化備援模型以機身中心線為原點、輪底在 y = −3.15 m；物理根物件座標（Blender 模型）
 * 原點在地面、主輪在 z = +2.0 m，因此以下列偏移對齊主輪接地點。
 */
export const PROCEDURAL_GEAR_HEIGHT = 3.15;
export const PROCEDURAL_MODEL_OFFSET = new THREE.Vector3(0, PROCEDURAL_GEAR_HEIGHT, 0.6);

