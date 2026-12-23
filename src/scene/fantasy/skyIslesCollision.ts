import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

/**
 * 浮光群島碰撞：以簡化模型建立 BVH，檢查機身兩個時刻之間的線段與機翼、機身軸線是否穿過表面。
 * 飛行物理只認得地面高度，浮空島上下都能飛行，因此另以線段測試處理；天鯨與水霧不參與碰撞。
 */
interface Collider {
  name: string;
  bvh: MeshBVH;
  inverse: THREE.Matrix4;
  center: THREE.Vector3;
  radius: number;
}

export class SkyCollision {
  private readonly items: Collider[] = [];
  private readonly shared = new Map<THREE.BufferGeometry, MeshBVH>();
  private readonly ray = new THREE.Ray();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();

  /** 同一個幾何（尖塔、石拱）只建立一次 BVH，各份以矩陣換算 */
  add(name: string, geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
    let bvh = this.shared.get(geometry);
    if (!bvh) {
      // 以獨立的位置與索引建立，不更動繪製用的索引順序
      const src = geometry.getAttribute('position');
      const pos = new Float32Array(src.count * 3);
      for (let i = 0; i < src.count; i++) pos.set([src.getX(i), src.getY(i), src.getZ(i)], i * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const index = geometry.getIndex();
      if (index) g.setIndex(new THREE.BufferAttribute(new Uint32Array(index.array), 1));
      bvh = new MeshBVH(g);
      this.shared.set(geometry, bvh);
    }
    const box = bvh.getBoundingBox(new THREE.Box3());
    const s = box.getBoundingSphere(new THREE.Sphere()).applyMatrix4(matrix);
    this.items.push({ name, bvh, inverse: matrix.clone().invert(), center: s.center, radius: s.radius });
  }

  get count(): number {
    return this.items.length;
  }

  /** 線段 from→to 是否穿過任何表面；回傳物件名稱 */
  segment(from: THREE.Vector3, to: THREE.Vector3): string | null {
    const half = from.distanceTo(to) / 2;
    if (!(half > 1e-4)) return null;
    for (const c of this.items) {
      const mx = (from.x + to.x) / 2 - c.center.x;
      const my = (from.y + to.y) / 2 - c.center.y;
      const mz = (from.z + to.z) / 2 - c.center.z;
      const reach = c.radius + half;
      if (mx * mx + my * my + mz * mz > reach * reach) continue;
      this.a.copy(from).applyMatrix4(c.inverse);
      this.b.copy(to).applyMatrix4(c.inverse);
      const len = this.a.distanceTo(this.b);
      this.ray.origin.copy(this.a);
      this.ray.direction.copy(this.b).sub(this.a).divideScalar(len);
      const hit = c.bvh.raycastFirst(this.ray, THREE.DoubleSide, 0, len);
      if (hit) return c.name;
    }
    return null;
  }
}
