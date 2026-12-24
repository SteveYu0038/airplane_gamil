import * as THREE from 'three';
import type { CityKit, KitGeo } from './kitStore';

/**
 * 遠景建築的立面圖集：把城市套件的每種建築由前、右、後、左、上五個方向以正交相機畫下來，
 * 遠景只用兩個盒子（主體＋屋頂加蓋）貼上這些畫面，每棟 6～12 個三角面，外觀與近景細模一致。
 * 執行期產生，不新增下載；WebGL 環境遺失後須重新呼叫。
 */

/** 收進圖集的建築；索引即實例的類型編號 */
export const FACADE_TYPES = [
  'TW_Apartment_5F_A',
  'TW_Apartment_6F_B',
  'TW_Apartment_4F_C',
  'TW_Townhouse_Row',
  'TW_Arcade_Row',
  'TW_Apartment_8F_D',
  'TW_Huasha_12F',
  'TW_South_Townhouse_Row',
  'TW_South_Arcade_Row',
  'TW_Baroque_Row',
  'TW_Residential_20F',
  'TW_Office_28F',
  'TW_Factory_Metal',
  'TW_Sanheyuan',
  'TW_Office_Glass_24F',
  'TW_Office_Stone_16F',
  'TW_Residential_30F',
  'TW_Complex_15F',
  'TW_Mall_9F',
  'TW_Minnan_House',
  'TW_Coral_House',
  'TW_Yanglou',
  'TW_Shop_Narrow_4F',
  'TW_Shop_Narrow_5F',
  'TW_Shop_Duo_3F',
  'TW_Walkup_5F_E',
  'TW_Corner_7F',
  'TW_Office_Small_10F',
  'TW_Elevator_9F',
  'TW_Hotel_14F',
  'TW_Residential_26F_B',
  'TW_Office_Slab_18F',
] as const;
export type FacadeType = (typeof FACADE_TYPES)[number];

export const VIEWS = 5;
/** 每格大小（像素）；窗光圖集為一半 */
export const CELL_W = 128;
export const CELL_H = 256;
/** 每列放兩種建築 */
const COLS = VIEWS * 2;
const ROWS = Math.ceil(FACADE_TYPES.length / 2);

/** 一種建築的兩個盒子（公尺，建築本地座標，y 由地面起算） */
export interface BoxDims {
  /** 主體：牆面位置 x0、x1、z0、z1 */
  body: THREE.Vector4;
  /** 屋頂加蓋：x0、x1、z0、z1；沒有加蓋時寬度為 0 */
  cap: THREE.Vector4;
  /** 主體頂面高度、加蓋頂面高度 */
  top: THREE.Vector2;
  /** 完整外框：x0、x1、z0、z1（圖集取景範圍）與高度 */
  frame: THREE.Vector4;
  height: number;
}

export interface FacadeAtlas {
  color: THREE.WebGLRenderTarget;
  /** 夜間窗光（rgb）與玻璃程度（a），解析度為一半 */
  emissive: THREE.WebGLRenderTarget;
  dims: BoxDims[];
}

export const FACADE_GRID = { cols: COLS, rows: ROWS } as const;

/** 由套件幾何量出牆面、主屋頂與加蓋的位置：各方向取面積最大的平面 */
export function measureKit(g: KitGeo): BoxDims {
  const bins = [new Map<number, number>(), new Map<number, number>(), new Map<number, number>(), new Map<number, number>(), new Map<number, number>()];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();
  const Q = 0.1;
  const add = (m: Map<number, number>, v: number, area: number) => {
    const k = Math.round(v / Q);
    m.set(k, (m.get(k) ?? 0) + area);
  };
  for (let i = 0; i < g.index.length; i += 3) {
    a.fromArray(g.pos, g.index[i] * 3);
    b.fromArray(g.pos, g.index[i + 1] * 3);
    c.fromArray(g.pos, g.index[i + 2] * 3);
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    const area = n.length() / 2;
    if (area < 1e-6) continue;
    n.divideScalar(area * 2);
    if (n.x < -0.9) add(bins[0], a.x, area);
    else if (n.x > 0.9) add(bins[1], a.x, area);
    else if (n.z < -0.9) add(bins[2], a.z, area);
    else if (n.z > 0.9) add(bins[3], a.z, area);
    else if (n.y > 0.9 && a.y > g.max.y * 0.35) add(bins[4], a.y, area);
  }
  const peak = (m: Map<number, number>, fallback: number) => {
    let best = -1;
    let at = fallback;
    for (const [k, v] of m) {
      if (v > best) {
        best = v;
        at = k * Q;
      }
    }
    return at;
  };
  const body = new THREE.Vector4(peak(bins[0], g.min.x), peak(bins[1], g.max.x), peak(bins[2], g.min.z), peak(bins[3], g.max.z));
  // 保險：牆面不可超出外框或左右顛倒
  if (body.y - body.x < g.size.x * 0.5) body.set(g.min.x, g.max.x, body.z, body.w);
  if (body.w - body.z < g.size.z * 0.5) body.set(body.x, body.y, g.min.z, g.max.z);
  const roof = peak(bins[4], g.max.y);
  // 女兒牆：主體牆面往上包到屋頂以上約 1.1 m
  const top = Math.min(g.max.y, roof + 1.1);
  const cap = new THREE.Vector4(Infinity, -Infinity, Infinity, -Infinity);
  let capTop = top;
  for (let i = 0; i < g.pos.length; i += 3) {
    if (g.pos[i + 1] < top + 0.5) continue;
    cap.x = Math.min(cap.x, g.pos[i]);
    cap.y = Math.max(cap.y, g.pos[i]);
    cap.z = Math.min(cap.z, g.pos[i + 2]);
    cap.w = Math.max(cap.w, g.pos[i + 2]);
    capTop = Math.max(capTop, g.pos[i + 1]);
  }
  if (capTop - top < 0.8) {
    cap.set(0, 0, 0, 0);
    capTop = top;
  }
  return { body, cap, top: new THREE.Vector2(top, capTop), frame: new THREE.Vector4(g.min.x, g.max.x, g.min.z, g.max.z), height: g.max.y };
}

const BAKE_VERTEX = /* glsl */ `
  attribute vec3 position;
  attribute vec2 uv;
  uniform mat4 projectionMatrix;
  uniform mat4 modelViewMatrix;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 p = modelViewMatrix * vec4(position, 1.0);
    vDepth = -p.z;
    gl_Position = projectionMatrix * p;
  }
`;
const BAKE_FRAGMENT = /* glsl */ `
  precision highp float;
  uniform sampler2D uMap;
  uniform sampler2D uEmissive;
  uniform sampler2D uOrm;
  uniform vec3 uEmissiveColor;
  uniform float uMode;
  uniform float uWall;
  uniform float uTop;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vec3 c = uMode < 0.5 ? texture2D(uMap, vUv).rgb : texture2D(uEmissive, vUv).rgb;
    // 退縮的牆面（陽台、騎樓）較暗：以離牆面的深度近似環境遮蔽
    if (uMode < 0.5) c *= 1.0 - 0.55 * smoothstep(0.15, 2.6, vDepth - uWall);
    else c *= uEmissiveColor;
    // 不透明度：俯視圖以 0.5 標示主屋頂、1 標示加蓋，讓加蓋的頂面能剪出輪廓
    float a = uTop > 0.5 && vDepth > uWall + 0.3 ? 0.5 : 1.0;
    // 窗光圖集的不透明度改存玻璃程度（粗糙度越低越接近 1）
    if (uMode > 0.5) a = clamp((0.62 - texture2D(uOrm, vUv).g) / 0.45, 0.0, 1.0);
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), a);
  }
`;
const COPY_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const COPY_FRAGMENT = /* glsl */ `
  uniform sampler2D uSrc;
  varying vec2 vUv;
  void main() { gl_FragColor = texture2D(uSrc, vUv); }
`;

/** 視角 v 的觀看方向（由建築往外）：0 前（+z）、1 右（+x）、2 後（−z）、3 左（−x）、4 上 */
const DIRS = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)];

/**
 * 烘焙立面圖集：每次 next() 畫完一種建築就交還控制權（共 FACADE_TYPES.length 步），由呼叫端分散到多幀執行。
 * 全部種類一次畫完時，會在單一幀內繪製 440 次（軟體繪製環境實測約停頓 5 秒）。
 */
export function* bakeFacadeAtlas(renderer: THREE.WebGLRenderer, kit: CityKit, prev?: FacadeAtlas): Generator<void, FacadeAtlas> {
  const make = (k: number) =>
    new THREE.WebGLRenderTarget(CELL_W * COLS * k, CELL_H * ROWS * k, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      anisotropy: 4,
      // sRGB 格式：縮小層級以線性亮度平均，遠看時窗戶與牆面混色才不會偏暗
      colorSpace: THREE.SRGBColorSpace,
    });
  const atlas: FacadeAtlas = { color: prev?.color ?? make(1), emissive: prev?.emissive ?? make(0.5), dims: [] };
  // 每格先畫到兩倍大小、多重取樣的暫存目標，再縮小貼進圖集；用完即釋放
  const cell = new THREE.WebGLRenderTarget(CELL_W * 2, CELL_H * 2, { samples: 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.SRGBColorSpace });
  const src = kit.material;
  const mat = new THREE.RawShaderMaterial({
    vertexShader: BAKE_VERTEX,
    fragmentShader: BAKE_FRAGMENT,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: src.map },
      uEmissive: { value: src.emissiveMap ?? src.map },
      uOrm: { value: src.roughnessMap },
      uEmissiveColor: { value: new THREE.Vector3(src.emissive.r, src.emissive.g, src.emissive.b) },
      uMode: { value: 0 },
      uWall: { value: 0 },
      uTop: { value: 0 },
    },
  });
  const copyMat = new THREE.ShaderMaterial({ vertexShader: COPY_VERTEX, fragmentShader: COPY_FRAGMENT, depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: { uSrc: { value: cell.texture } } });
  const copyMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copyMat);
  copyMesh.frustumCulled = false;
  const copyScene = new THREE.Scene().add(copyMesh);
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 600);

  const bakeType = (name: FacadeType, t: number): void => {
    const g = kit.geos[name];
    const dims = measureKit(g);
    atlas.dims.push(dims);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
    geo.setIndex(new THREE.BufferAttribute(g.index, 1));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const mx = (g.min.x + g.max.x) / 2;
    const mz = (g.min.z + g.max.z) / 2;
    const hx = g.size.x / 2;
    const hz = g.size.z / 2;
    const D = 300;
    DIRS.forEach((d, v) => {
      mat.uniforms.uTop.value = v === 4 ? 1 : 0;
      if (v === 4) {
        cam.position.set(mx, D, mz);
        cam.up.set(0, 0, -1);
        cam.lookAt(mx, 0, mz);
        cam.left = -hx;
        cam.right = hx;
        cam.top = hz;
        cam.bottom = -hz;
        mat.uniforms.uWall.value = D - dims.top.x;
      } else {
        const hy = dims.height / 2;
        cam.position.set(mx + d.x * D, hy, mz + d.z * D);
        cam.up.set(0, 1, 0);
        cam.lookAt(mx, hy, mz);
        const hw = v % 2 === 0 ? hx : hz;
        cam.left = -hw;
        cam.right = hw;
        cam.top = hy;
        cam.bottom = -hy;
        const wall = [dims.body.w - mz, dims.body.y - mx, mz - dims.body.z, mx - dims.body.x][v];
        mat.uniforms.uWall.value = D - wall;
      }
      cam.updateProjectionMatrix();
      for (const [mode, rt, k] of [[0, atlas.color, 1], [1, atlas.emissive, 0.5]] as const) {
        const [x, y, w, h] = [((t % 2) * VIEWS + v) * CELL_W * k, Math.floor(t / 2) * CELL_H * k, CELL_W * k, CELL_H * k];
        mat.uniforms.uMode.value = mode;
        renderer.setRenderTarget(cell);
        renderer.clear(true, true, true);
        renderer.render(scene, cam);
        rt.viewport.set(x, y, w, h);
        rt.scissor.set(x, y, w, h);
        rt.scissorTest = true;
        rt.texture.generateMipmaps = t === FACADE_TYPES.length - 1 && v === VIEWS - 1;
        renderer.setRenderTarget(rt);
        renderer.render(copyScene, cam);
      }
    });
    scene.remove(mesh);
    geo.dispose();
  };

  let done = false;
  try {
    for (let t = 0; t < FACADE_TYPES.length; t++) {
      if (t > 0) yield;
      // 每一步都各自保存並還原繪製狀態，兩步之間會穿插正常畫面
      const prevTarget = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevAlpha = renderer.getClearAlpha();
      const prevShadow = renderer.shadowMap.enabled;
      renderer.autoClear = false;
      renderer.shadowMap.enabled = false;
      renderer.setClearColor(0x000000, 0);
      bakeType(FACADE_TYPES[t], t);
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(prevClear, prevAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.enabled = prevShadow;
    }
    done = true;
  } finally {
    // 中途取消（重新烘焙或離開遊戲）時，釋放尚未交給呼叫端的圖集
    if (!done && !prev) {
      atlas.color.dispose();
      atlas.emissive.dispose();
    }
    for (const rt of [atlas.color, atlas.emissive]) {
      rt.viewport.set(0, 0, rt.width, rt.height);
      rt.scissor.set(0, 0, rt.width, rt.height);
      rt.scissorTest = false;
    }
    mat.dispose();
    copyMat.dispose();
    copyMesh.geometry.dispose();
    cell.dispose();
  }
  return atlas;
}
