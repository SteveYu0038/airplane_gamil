import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 複製成獨立的一般屬性。Meshopt 壓縮後的屬性為交錯格式，要先拆開才能合併；three 內建的 clone()
 * 會逐次在主控台輸出提示，並先放進一般陣列，載入機場時會執行數千次，因此直接以型別陣列複製。
 */
export function separateAttribute(at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  if (!(at as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return (at as THREE.BufferAttribute).clone();
  const il = at as THREE.InterleavedBufferAttribute;
  const src = il.data.array;
  const { stride } = il.data;
  const out = new (src.constructor as Float32ArrayConstructor)(il.count * il.itemSize);
  for (let i = 0, k = 0; i < il.count; i++) {
    const o = i * stride + il.offset;
    for (let j = 0; j < il.itemSize; j++) out[k++] = src[o + j];
  }
  return new THREE.BufferAttribute(out, il.itemSize, il.normalized);
}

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
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
      const at = m.geometry.attributes[name];
      if (at) g.setAttribute(name, separateAttribute(at));
    }
    if (m.geometry.index) g.setIndex(m.geometry.index.clone());
    g.applyMatrix4(m.matrixWorld);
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
