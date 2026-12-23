import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 依材質合併靜態網格（Q2）：同一材質、同一組頂點屬性的網格合併成一個，降低繪製呼叫。
 * 座標以 root 為基準（root 本身不可有父物件變換）；回傳新群組，原網格不再使用。
 */
export function mergeByMaterial(root: THREE.Object3D, disposables: Array<{ dispose: () => void }>): THREE.Group {
  const out = new THREE.Group();
  out.name = root.name;
  root.updateMatrixWorld(true);
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  const keep: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (Array.isArray(m.material) || (m as THREE.Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh) {
      keep.push(m);
      return;
    }
    const g = m.geometry.clone();
    // Meshopt 壓縮後的法向量為交錯屬性：先拆成一般屬性才能合併
    for (const [name, at] of Object.entries(g.attributes)) {
      const il = at as THREE.InterleavedBufferAttribute;
      if (il.isInterleavedBufferAttribute) g.setAttribute(name, il.clone());
    }
    g.applyMatrix4(m.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    const attrs = Object.keys(g.attributes)
      .sort()
      .map((n) => {
        const at = g.attributes[n] as THREE.BufferAttribute;
        return `${n}:${at.array.constructor.name}:${at.normalized ? 1 : 0}:${at.itemSize}`;
      })
      .join(',');
    const key = `${m.material.uuid}|${g.index ? 'i' : 'n'}|${attrs}`;
    let b = buckets.get(key);
    if (!b) {
      b = { mat: m.material, geos: [] };
      buckets.set(key, b);
    }
    b.geos.push(g);
  });
  for (const { mat, geos } of buckets.values()) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    merged.computeBoundingSphere();
    disposables.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `${root.name}_${mat.name || 'mat'}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  for (const k of keep) {
    const c = k.clone();
    k.matrixWorld.decompose(c.position, c.quaternion, c.scale);
    out.add(c);
  }
  return out;
}
