// V4 全島植被：四種程序化樹木模型（近景 3D）與遠景 impostor 圖集烘焙。
//
// - 模型以公尺為單位、樹根在原點；頂點顏色含樹種基色與環境光遮蔽（樹冠內側、下方較暗）。
// - 樹冠法線改為「由樹冠中心向外」：低面數的樹冠受光時呈現柔和的體積感，而不是一片片硬面。
// - 每棵約 60～160 個三角面；近景以實例化繪製，每個樹種一次繪製呼叫。
// - 遠景圖集：同一批模型在初始化時以正交相機烘焙成側視與俯視兩列（每樹種一欄），
//   遠景面片依視角在兩者之間混合，近、遠景外觀一致。

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SPECIES_COUNT, Species } from './vegetationRules';

export interface TreeModel {
  geometry: THREE.BufferGeometry;
  /** 樹高、樹冠最大寬度（公尺）與樹冠中心高度（遠景俯視面片中心） */
  height: number;
  width: number;
  crownY: number;
  /** 樹冠基色（sRGB），圖集背景用來避免邊緣暗邊 */
  foliage: THREE.Color;
  doubleSided: boolean;
}

const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();

/** 平滑、可重現的位移雜訊：同一位置（含非索引網格中重複的頂點）結果相同 */
function lumpNoise(x: number, y: number, z: number, seed: number): number {
  return (
    Math.sin(x * 1.9 + seed) * Math.cos(z * 1.7 - seed * 0.7) * 0.55 +
    Math.sin(y * 2.3 + x * 0.8 + seed * 1.3) * 0.45
  );
}

interface PartOpts {
  color: THREE.ColorRepresentation;
  /** 樹冠：法線由 center 向外，並依高度與外側程度加上遮蔽 */
  crown?: { center: THREE.Vector3; radius: number; lump?: number; seed?: number; aoBottom?: number };
  /** 樹幹：越低越暗 */
  trunkAo?: number;
}

function part(geo: THREE.BufferGeometry, m: THREE.Matrix4, opts: PartOpts): THREE.BufferGeometry {
  let g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.applyMatrix4(m);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  // vegLeaf：樹冠頂點存遮蔽值（0～1），樹幹為 0；著色器據此只把衛星色調套在樹冠
  const leaf = new Float32Array(pos.count);
  const base = new THREE.Color(opts.color);
  const cr = opts.crown;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    minY = Math.min(minY, pos.getY(i));
    maxY = Math.max(maxY, pos.getY(i));
  }
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i);
    let ao = 1;
    if (cr) {
      _n.copy(_v).sub(cr.center);
      const r0 = _n.length() || 1;
      if (cr.lump) {
        const k = 1 + cr.lump * lumpNoise(_v.x, _v.y, _v.z, cr.seed ?? 0);
        _v.copy(cr.center).addScaledVector(_n, k);
        pos.setXYZ(i, _v.x, _v.y, _v.z);
      }
      _n.normalize();
      // 稍微偏向上方：天空光主要從上方來
      _n.y += 0.25;
      _n.normalize();
      nor.setXYZ(i, _n.x, _n.y, _n.z);
      const h = (_v.y - (cr.center.y - cr.radius)) / (2 * cr.radius);
      const outward = Math.min(1, r0 / cr.radius);
      ao = (cr.aoBottom ?? 0.55) + (1 - (cr.aoBottom ?? 0.55)) * Math.min(1, Math.max(0, h)) ;
      ao *= 0.72 + 0.28 * outward;
    } else if (opts.trunkAo !== undefined) {
      const h = (maxY - minY) > 0 ? (_v.y - minY) / (maxY - minY) : 1;
      ao = opts.trunkAo + (1 - opts.trunkAo) * h;
    }
    _c.copy(base).multiplyScalar(ao);
    if (cr) leaf[i] = Math.max(0.01, ao);
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('vegLeaf', new THREE.BufferAttribute(leaf, 1));
  if (g !== geo) geo.dispose();
  g = g as THREE.BufferGeometry;
  return g;
}

const M = (x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );

/** 色彩以 sRGB 指定，轉成線性存入頂點顏色 */
const srgb = (hex: number) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);

/** 闊葉樹（樟樹、榕樹、殼斗科等低海拔闊葉林的概括外形）：高約 14 m */
function broadleaf(): TreeModel {
  const bark = srgb(0x5a4a3a);
  const leaf = srgb(0x35602a);
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.CylinderGeometry(0.32, 0.5, 6.5, 6, 1, true), M(0, 3.25), { color: bark, trunkAo: 0.55 }));
  parts.push(part(new THREE.CylinderGeometry(0.12, 0.2, 3.2, 4, 1, true), M(0.9, 6.4, 0, 1, 1, 1, 0, 0, -0.75), { color: bark }));
  parts.push(part(new THREE.CylinderGeometry(0.12, 0.2, 3.0, 4, 1, true), M(-0.7, 6.6, 0.5, 1, 1, 1, 0.5, 0, 0.7), { color: bark }));
  const center = new THREE.Vector3(0, 9.4, 0);
  const blobs: Array<[number, number, number, number]> = [
    [0, 9.8, 0, 3.6],
    [2.3, 8.6, 0.6, 2.6],
    [-2.0, 8.9, -0.8, 2.7],
    [0.5, 8.4, 2.2, 2.5],
    [-0.6, 8.2, -2.3, 2.4],
    [0.2, 11.8, 0.1, 2.4],
  ];
  blobs.forEach(([x, y, z, r], i) =>
    parts.push(
      part(new THREE.IcosahedronGeometry(r, 0), M(x, y, z, 1, 0.82, 1, 0, i * 1.1, 0), {
        color: leaf,
        crown: { center, radius: 4.6, lump: 0.16, seed: i * 2.1 },
      })
    )
  );
  return { geometry: mergeGeometries(parts)!, height: 14.2, width: 10.2, crownY: 9.4, foliage: leaf, doubleSided: false };
}

/** 針葉樹（台灣冷杉、鐵杉、扁柏的概括外形）：高約 24 m、層層錐狀樹冠 */
function conifer(): TreeModel {
  const bark = srgb(0x4b3b30);
  const leaf = srgb(0x26422e);
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.CylinderGeometry(0.22, 0.55, 9, 5, 1, true), M(0, 4.5), { color: bark, trunkAo: 0.5 }));
  const tiers: Array<[number, number, number]> = [
    // [底部高度, 半徑, 高度]
    [5.0, 3.6, 7.5],
    [9.0, 3.0, 6.8],
    [13.0, 2.3, 6.2],
    [17.0, 1.5, 6.8],
  ];
  tiers.forEach(([y, r, h], i) =>
    parts.push(
      part(new THREE.ConeGeometry(r, h, 8, 1, false), M(0, y + h / 2, 0, 1, 1, 1, 0, i * 0.4, 0), {
        color: leaf,
        crown: { center: new THREE.Vector3(0, y + h * 0.3, 0), radius: Math.max(r, h * 0.5), lump: 0.08, seed: i * 1.7, aoBottom: 0.45 },
      })
    )
  );
  return { geometry: mergeGeometries(parts)!, height: 23.8, width: 7.4, crownY: 13, foliage: leaf, doubleSided: false };
}

/** 檳榔（南部低海拔農地常見）：細直樹幹約 11 m、頂端一小叢羽狀葉 */
function palm(): TreeModel {
  const bark = srgb(0x8a8170);
  const shaft = srgb(0x6f8a3c);
  const leaf = srgb(0x5a7d33);
  const parts: THREE.BufferGeometry[] = [];
  parts.push(part(new THREE.CylinderGeometry(0.11, 0.16, 10, 5, 1, true), M(0, 5), { color: bark, trunkAo: 0.7 }));
  parts.push(part(new THREE.CylinderGeometry(0.17, 0.13, 1.4, 5, 1, true), M(0, 10.7), { color: shaft }));
  const crownC = new THREE.Vector3(0, 11.6, 0);
  // 7 片下垂的羽狀葉：每片 3 節的彎曲長條
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + 0.3;
    const pts: number[] = [];
    const segs = 3;
    const len = 2.8;
    const w = 0.55;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * len;
      const y = 11.5 + Math.sin(t * 2.2) * 0.9 - t * t * 1.6;
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const px = -Math.sin(a) * w * (1 - t * 0.6);
      const pz = Math.cos(a) * w * (1 - t * 0.6);
      pts.push(cx - px, y, cz - pz, cx + px, y, cz + pz);
    }
    const idx: number[] = [];
    for (let s = 0; s < segs; s++) {
      const b = s * 2;
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pts.length / 3) * 2), 2));
    parts.push(part(g, M(), { color: leaf, crown: { center: crownC, radius: 2.2, aoBottom: 0.6 } }));
  }
  return { geometry: mergeGeometries(parts)!, height: 12.6, width: 5.6, crownY: 11.2, foliage: leaf, doubleSided: true };
}

/** 竹叢（孟宗竹、桂竹、刺竹等的概括外形）：多枝細竿向外傾、頂端下垂葉叢，高約 11 m */
function bamboo(): TreeModel {
  const culm = srgb(0x7d8a45);
  const leaf = srgb(0x587f2f);
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const lean = 0.14 + (k % 2) * 0.08;
    parts.push(
      part(new THREE.CylinderGeometry(0.06, 0.09, 9.5, 4, 1, true), M(Math.cos(a) * 0.9, 4.6, Math.sin(a) * 0.9, 1, 1, 1, Math.sin(a) * lean, 0, -Math.cos(a) * lean), {
        color: culm,
        trunkAo: 0.6,
      })
    );
  }
  const center = new THREE.Vector3(0, 8.2, 0);
  const blobs: Array<[number, number, number, number]> = [
    [0, 9.0, 0, 2.6],
    [1.9, 7.6, 0.4, 2.0],
    [-1.7, 7.8, -0.5, 2.0],
    [0.2, 7.4, 1.9, 1.9],
    [-0.3, 7.2, -1.9, 1.9],
  ];
  blobs.forEach(([x, y, z, r], i) =>
    parts.push(
      part(new THREE.IcosahedronGeometry(r, 0), M(x, y, z, 0.85, 1.35, 0.85, 0, i * 0.9, 0), {
        color: leaf,
        crown: { center, radius: 3.6, lump: 0.2, seed: 5 + i },
      })
    )
  );
  return { geometry: mergeGeometries(parts)!, height: 11.4, width: 7.6, crownY: 8.2, foliage: leaf, doubleSided: false };
}

export function buildTreeModels(): TreeModel[] {
  const models: TreeModel[] = [];
  models[Species.Broadleaf] = broadleaf();
  models[Species.Conifer] = conifer();
  models[Species.Palm] = palm();
  models[Species.Bamboo] = bamboo();
  for (const m of models) m.geometry.computeBoundingSphere();
  return models;
}

/** 圖集：每樹種一欄、上列側視、下列俯視（v 0～0.5 側視、0.5～1 俯視） */
export const ATLAS_CELL_PX = 512;

/**
 * 以正交相機把模型烘焙成 impostor 圖集（直接作為繪製目標的貼圖，不讀回 CPU）。
 * 只畫反照率與頂點顏色中的遮蔽；光照在遠景面片的著色器中依太陽方向計算。
 * WebGL 環境遺失後須重新呼叫。
 */
export function bakeImpostorAtlas(renderer: THREE.WebGLRenderer, models: TreeModel[], target?: THREE.WebGLRenderTarget): THREE.WebGLRenderTarget {
  const W = ATLAS_CELL_PX * SPECIES_COUNT;
  const H = ATLAS_CELL_PX * 2;
  const rt =
    target ??
    new THREE.WebGLRenderTarget(W, H, {
      depthBuffer: true,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
  const scene = new THREE.Scene();
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);

  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const prevShadow = renderer.shadowMap.enabled;

  renderer.autoClear = false;
  renderer.shadowMap.enabled = false;

  models.forEach((m, s) => {
    const mesh = new THREE.Mesh(m.geometry, mat);
    scene.add(mesh);
    for (let row = 0; row < 2; row++) {
      const x = s * ATLAS_CELL_PX;
      const y = row * ATLAS_CELL_PX;
      // 繪製目標的視口與裁切以目標自身的設定為準（renderer.setViewport 會乘上螢幕像素比）
      rt.viewport.set(x, y, ATLAS_CELL_PX, ATLAS_CELL_PX);
      rt.scissor.set(x, y, ATLAS_CELL_PX, ATLAS_CELL_PX);
      rt.scissorTest = true;
      renderer.setRenderTarget(rt);
      // 背景填樹冠色、透明度 0：mipmap 混到邊緣時不會出現黑邊
      renderer.setClearColor(m.foliage, 0);
      renderer.clear(true, true, true);
      const half = m.width / 2;
      if (row === 0) {
        // 側視：寬 width、高 height（面片在著色器中以同樣比例還原）
        cam.left = -half;
        cam.right = half;
        cam.top = m.height;
        cam.bottom = 0;
        cam.position.set(0, 0, 100);
        cam.up.set(0, 1, 0);
        cam.lookAt(0, 0, 0);
      } else {
        cam.left = -half;
        cam.right = half;
        cam.top = half;
        cam.bottom = -half;
        cam.position.set(0, 100, 0);
        cam.up.set(0, 0, -1);
        cam.lookAt(0, 0, 0);
      }
      cam.updateProjectionMatrix();
      renderer.render(scene, cam);
    }
    scene.remove(mesh);
  });

  rt.viewport.set(0, 0, W, H);
  rt.scissor.set(0, 0, W, H);
  rt.scissorTest = false;
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClear, prevAlpha);
  renderer.autoClear = prevAutoClear;
  renderer.shadowMap.enabled = prevShadow;
  mat.dispose();
  return rt;
}
