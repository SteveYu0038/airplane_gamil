import * as THREE from 'three';

/** 虛構主題島的聚落、地標與水岸景物 */
export class IsleSystem {
  readonly group = new THREE.Group();

  constructor() {
    this.group.name = 'ThemeIsles';
  }

  update(_cam: THREE.Vector3, _t: number): void {}

  dispose(): void {}
}
