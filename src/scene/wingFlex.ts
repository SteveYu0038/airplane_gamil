import * as THREE from 'three';
import { AXIS_Z, DEG, HingePart } from './hingeParts';

/**
 * 機翼彎曲（僅視覺，A350 精細化 F9）。
 *
 * 模型的機翼外形視為「機翼不受升力」時（停在地面）的形狀。依升力佔重量的比例，
 * 翼尖往上彎 tipPerG × 升力比；沿翼展的位移採懸臂梁形狀 s²(3 − s)/2（s＝翼根到翼尖的 0～1）。
 * - 機翼網格：頂點著色器在根節點座標中依 |x| 位移（不改法線與陰影）。
 * - 發動機、翼尖燈掛點：以節點平移（發動機另加翼面斜率的滾轉），維持剛體。
 * - 彈簧阻尼讓亂流與拉桿時有自然的延遲與回彈，不影響飛行物理。
 * 翼尖位移量與振動頻率為推估值（需驗證）。
 */

export interface WingFlexOptions {
  /** 翼根（機身側緣）的 |x|，m */
  rootX: number;
  /** 翼尖 |x|，m */
  tipX: number;
  /** 根節點 z 超過 maskZ0 起漸弱、maskZ1 以後不彎（排除水平尾翼） */
  maskZ0: number;
  maskZ1: number;
  /** 升力等於重量（1 g 平飛）時的翼尖上彎量，m */
  tipPerG: number;
  /** 升力比限制 */
  minLoad: number;
  maxLoad: number;
  /** 彈簧自然頻率（Hz）與阻尼比 */
  frequencyHz: number;
  damping: number;
}

export const A350_WING_FLEX: WingFlexOptions = {
  rootX: 3.0,
  tipX: 32.4,
  maskZ0: 20,
  maskZ1: 24,
  tipPerG: 1.8, // 推估值（需驗證）
  minLoad: -0.5,
  maxLoad: 2.5,
  frequencyHz: 1.0, // 推估值（需驗證）
  damping: 0.3,
};

const SEA_LEVEL_DENSITY = 1.225;
const GRAVITY = 9.81;

/** 沿翼展的位移比例（翼根 0、翼尖 1），懸臂梁均布載重形狀的近似 */
export function wingFlexShape(absX: number, opts: Pick<WingFlexOptions, 'rootX' | 'tipX'>): number {
  const s = THREE.MathUtils.clamp((absX - opts.rootX) / (opts.tipX - opts.rootX), 0, 1);
  return (s * s * (3 - s)) / 2;
}

/** 位移比例對 |x| 的斜率（1/m） */
export function wingFlexSlope(absX: number, opts: Pick<WingFlexOptions, 'rootX' | 'tipX'>): number {
  const span = opts.tipX - opts.rootX;
  const s = (absX - opts.rootX) / span;
  if (s <= 0 || s >= 1) return s >= 1 ? 1.5 / span : 0;
  return (3 * s - 1.5 * s * s) / span;
}

/** 水平尾翼遮罩：z 小於 z0 為 1，大於 z1 為 0 */
export function wingFlexMask(z: number, opts: Pick<WingFlexOptions, 'maskZ0' | 'maskZ1'>): number {
  const t = THREE.MathUtils.clamp((z - opts.maskZ0) / (opts.maskZ1 - opts.maskZ0), 0, 1);
  return 1 - t * t * (3 - 2 * t);
}

/** 升力佔重量的比例：以指示空速換算動壓（海平面密度）× 參考翼面積 × 主翼升力係數 ÷ 重量 */
export function wingLoadRatio(indicatedAirspeed: number, liftCoefficient: number, wingArea: number, mass: number): number {
  if (!(mass > 0) || !(wingArea > 0)) return 0;
  const q = 0.5 * SEA_LEVEL_DENSITY * indicatedAirspeed * indicatedAirspeed;
  const ratio = (q * wingArea * liftCoefficient) / (mass * GRAVITY);
  return Number.isFinite(ratio) ? ratio : 0;
}

export interface FlexSpring {
  /** 翼尖位移（m） */
  x: number;
  v: number;
}

/** 彈簧阻尼一步（半隱式歐拉，必要時細分），回傳新的翼尖位移 */
export function stepFlexSpring(state: FlexSpring, target: number, dt: number, frequencyHz: number, damping: number): number {
  const w = 2 * Math.PI * frequencyHz;
  const total = THREE.MathUtils.clamp(dt, 0, 0.25);
  const steps = Math.max(1, Math.ceil(total / 0.01));
  const h = total / steps;
  for (let i = 0; i < steps; i++) {
    const a = w * w * (target - state.x) - 2 * damping * w * state.v;
    state.v += a * h;
    state.x += state.v * h;
  }
  return state.x;
}

export function wingFlexVertexChunk(opts: WingFlexOptions): string {
  const f = (v: number) => v.toFixed(3);
  return `
  vec4 flexWorld = modelMatrix * vec4( transformed, 1.0 );
  vec3 flexRoot = ( uFlexRootInv * flexWorld ).xyz;
  float flexS = clamp( ( abs( flexRoot.x ) - ${f(opts.rootX)} ) / ${f(opts.tipX - opts.rootX)}, 0.0, 1.0 );
  float flexMask = 1.0 - smoothstep( ${f(opts.maskZ0)}, ${f(opts.maskZ1)}, flexRoot.z );
  flexWorld.xyz += uFlexUpWorld * ( uFlexTip * flexS * flexS * ( 3.0 - flexS ) * 0.5 * flexMask );
  vec4 mvPosition = viewMatrix * flexWorld;
  gl_Position = projectionMatrix * mvPosition;`;
}

export interface WingFlexUniforms {
  uFlexRootInv: { value: THREE.Matrix4 };
  uFlexUpWorld: { value: THREE.Vector3 };
  uFlexTip: { value: number };
}

/** 安裝機翼彎曲頂點位移到材質（共用 uniform） */
export function applyWingFlexShader(
  mats: Iterable<THREE.Material>,
  uniforms: WingFlexUniforms,
  opts: WingFlexOptions
): void {
  const chunk = wingFlexVertexChunk(opts);
  for (const mat of mats) {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev?.call(mat, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uFlexRootInv;\nuniform vec3 uFlexUpWorld;\nuniform float uFlexTip;')
        .replace('#include <project_vertex>', chunk);
    };
    const prevKey = mat.customProgramCacheKey?.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|wingflex`;
    mat.needsUpdate = true;
  }
}

interface RigidNode {
  node: THREE.Object3D;
  restPos: THREE.Vector3;
  /** 根節點 +Y 在父節點座標的方向（含縮放換算） */
  upInParent: THREE.Vector3;
  shape: number;
  /** 發動機：滾轉鉸鏈與每公尺翼尖位移對應的角度（度） */
  roll: HingePart | null;
  rollDegPerM: number;
}

export interface WingFlexRig {
  /** 依升力比更新；回傳目前翼尖位移（m） */
  update(load: number, dt: number): number;
  readonly tip: number;
  readonly meshCount: number;
  /** 為了不與其他網格共用而複製的材質（模型卸載時一併釋放） */
  readonly clonedMaterials: THREE.Material[];
}

/**
 * 綁定機翼彎曲。
 * @param root      glTF 場景根節點（根節點座標＝Blender 世界座標換算）
 * @param wingMesh  判斷網格是否屬於機翼（含操縱面與翼尖燈罩）
 * @param rigidNames 隨機翼剛體移動的節點（發動機樞軸、翼尖燈掛點）
 * @param rollNames 其中需加滾轉的節點（發動機）
 */
export function createWingFlexRig(
  root: THREE.Object3D,
  wingMesh: (name: string) => boolean,
  rigidNames: string[],
  rollNames: string[],
  opts: WingFlexOptions = A350_WING_FLEX
): WingFlexRig {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

  // 機翼網格的材質：若與非機翼網格共用就複製，避免發動機、機身跟著位移
  const wingMeshes: THREE.Mesh[] = [];
  const otherMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    // 多材質網格在 three 中會拆成群組下的子網格，名稱看自身或父節點
    if (wingMesh(mesh.name) || (mesh.parent !== null && mesh.parent !== root && wingMesh(mesh.parent.name))) wingMeshes.push(mesh);
    else for (const m of mats) otherMats.add(m);
  });
  const clones = new Map<THREE.Material, THREE.Material>();
  const patched = new Set<THREE.Material>();
  const own = (m: THREE.Material): THREE.Material => {
    if (!otherMats.has(m)) return m;
    let c = clones.get(m);
    if (!c) {
      c = m.clone();
      clones.set(m, c);
    }
    return c;
  };
  for (const mesh of wingMeshes) {
    if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(own);
    else mesh.material = own(mesh.material);
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) patched.add(m);
  }

  const uniforms: WingFlexUniforms = {
    uFlexRootInv: { value: rootInv.clone() },
    uFlexUpWorld: { value: new THREE.Vector3() },
    uFlexTip: { value: 0 },
  };
  applyWingFlexShader(patched, uniforms, opts);
  // 繪製當下才更新根節點矩陣（update 時世界矩陣可能還是上一幀）
  const syncRoot = () => {
    uniforms.uFlexRootInv.value.copy(root.matrixWorld).invert();
    uniforms.uFlexUpWorld.value.setFromMatrixColumn(root.matrixWorld, 1);
  };
  syncRoot();
  // 位移後的頂點可能超出原本的包圍球，放大半徑避免視野邊緣被提早剔除
  const maxFlex = opts.tipPerG * Math.max(Math.abs(opts.minLoad), Math.abs(opts.maxLoad));
  for (const mesh of wingMeshes) {
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    if (mesh.geometry.boundingSphere) mesh.geometry.boundingSphere.radius += maxFlex;
    const prev = mesh.onBeforeRender;
    mesh.onBeforeRender = function (...args) {
      syncRoot();
      prev.apply(this, args);
    };
  }

  const tmpM = new THREE.Matrix4();
  const tmpM3 = new THREE.Matrix3();
  const rigid: RigidNode[] = [];
  const rigidNodes = new Set(
    rigidNames.map((n) => root.getObjectByName(n)).filter((n): n is THREE.Object3D => n !== undefined)
  );
  /** 祖先已在清單內的節點（例如掛點下的燈光精靈）跟著父節點移動即可，不能再平移一次 */
  const hasRigidAncestor = (node: THREE.Object3D): boolean => {
    for (let p = node.parent; p && p !== root; p = p.parent) if (rigidNodes.has(p)) return true;
    return false;
  };
  for (const name of rigidNames) {
    const node = root.getObjectByName(name);
    if (!node?.parent || hasRigidAncestor(node)) continue;
    const rootPos = node.getWorldPosition(new THREE.Vector3()).applyMatrix4(rootInv);
    const shape = wingFlexShape(Math.abs(rootPos.x), opts) * wingFlexMask(rootPos.z, opts);
    if (shape <= 0) continue;
    // 根節點 +Y（1 m）換到父節點座標
    tmpM.multiplyMatrices(rootInv, node.parent.matrixWorld).invert();
    const upInParent = new THREE.Vector3(0, 1, 0).applyMatrix3(tmpM3.setFromMatrix4(tmpM));
    let roll: HingePart | null = null;
    let rollDegPerM = 0;
    if (rollNames.includes(name)) {
      // 根節點前後軸（z）換到節點本地座標
      tmpM.multiplyMatrices(rootInv, node.matrixWorld).invert();
      const axis = AXIS_Z.clone().transformDirection(tmpM);
      roll = new HingePart(node, axis, -15, 15);
      rollDegPerM = (Math.sign(rootPos.x) * wingFlexSlope(Math.abs(rootPos.x), opts)) / DEG;
    }
    rigid.push({ node, restPos: node.position.clone(), upInParent, shape, roll, rollDegPerM });
  }

  const spring: FlexSpring = { x: 0, v: 0 };
  return {
    get tip() {
      return spring.x;
    },
    meshCount: wingMeshes.length,
    clonedMaterials: [...clones.values()],
    update(load: number, dt: number) {
      const target = opts.tipPerG * THREE.MathUtils.clamp(load, opts.minLoad, opts.maxLoad);
      const tip = stepFlexSpring(spring, target, dt, opts.frequencyHz, opts.damping);
      uniforms.uFlexTip.value = tip;
      for (const r of rigid) {
        r.node.position.copy(r.restPos).addScaledVector(r.upInParent, tip * r.shape);
        r.roll?.setAngle(r.rollDegPerM * tip);
      }
      return tip;
    },
  };
}
