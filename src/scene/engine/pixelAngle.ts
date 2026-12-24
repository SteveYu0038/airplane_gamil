import * as THREE from 'three';

const _size = new THREE.Vector2();

/** 一個像素對應的張角（弧度）；細長物件依此維持最小的繪製寬度 */
export function pixelAngle(renderer: THREE.WebGLRenderer, camera: THREE.Camera): number {
  const target = renderer.getRenderTarget();
  const h = target ? target.height : renderer.getDrawingBufferSize(_size).y;
  return 2 / ((camera as THREE.PerspectiveCamera).projectionMatrix.elements[5] * Math.max(1, h));
}
