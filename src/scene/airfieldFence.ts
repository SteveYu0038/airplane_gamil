import * as THREE from 'three';
import { airfieldPlan } from '../sim/airfield';
import { getAirports, type WorldAirport } from '../sim/terrainData';
import type { TerrainStreamer } from './terrainStreamer';

/**
 * 機場圍籬：沿圍界規劃（airfieldPlan.ts）的折線立一片 2.7 m 高的帶狀網格，
 * 立柱、橫桿、菱形網、頂端刺絲與混凝土基座都在著色器內依像素涵蓋範圍計算，
 * 遠處自然變成淡淡的一道，不會閃爍。每座機場一個繪製呼叫，沒有貼圖。
 * 尺寸為一般機場圍籬的推估值（需驗證）。
 */

const HEIGHT_M = 2.7;
/** 埋入地面的深度（m），地形起伏時底部不懸空 */
const SINK_M = 0.35;
const STEP_M = 12;
/** 地形換細節層級後，至少隔這麼久才重建（秒） */
const REBUILD_S = 3;
/** 顯示距離占機場近景細部距離（qualityProfiles.airportDetailM）的比例 */
const FAR_RATIO = 0.4;
/** 透明物件中排在道路之後 */
const RENDER_ORDER = 3;

interface Site {
  airport: WorldAirport;
  mesh: THREE.Mesh | null;
  dirty: boolean;
  builtAt: number;
}

export interface FenceSink {
  pos: number[];
  /** 沿線距離、離地高（m） */
  uv: number[];
  index: number[];
}

/** 沿一條折線立圍籬；轉角保留頂點，中間每 STEP_M 取一次地面高度 */
export function buildFence(sink: FenceSink, pts: ArrayLike<number>, groundAt: (x: number, z: number) => number): void {
  let s = 0;
  let prev = -1;
  const post = (x: number, z: number) => {
    const y = groundAt(x, z);
    const i = sink.pos.length / 3;
    sink.pos.push(x, y - SINK_M, z, x, y + HEIGHT_M, z);
    sink.uv.push(s, -SINK_M, s, HEIGHT_M);
    if (prev >= 0) sink.index.push(prev, i, prev + 1, prev + 1, i, i + 1);
    prev = i;
  };
  for (let i = 0; i < pts.length; i += 2) {
    if (i === 0) {
      post(pts[0], pts[1]);
      continue;
    }
    const [ax, az, bx, bz] = [pts[i - 2], pts[i - 1], pts[i], pts[i + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / STEP_M));
    for (let k = 1; k <= n; k++) {
      s += len / n;
      post(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
    }
  }
}

function createFenceMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.2, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFence;\nvarying vec2 vFence;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFence = aFence;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec2 vFence;
        // 寬 2w 的線條在寬 f 的像素內所占比例
        float fnBand(float d, float w, float f) { return clamp((min(d + 0.5 * f, w) - max(d - 0.5 * f, -w)) / f, 0.0, 1.0); }
        // 週期線條；看不清單一線條時收斂到平均值
        float fnRows(float x, float period, float w, float f) {
          float d = abs(fract(x / period + 0.5) - 0.5) * period;
          return mix(fnBand(d, w, f), 2.0 * w / period, smoothstep(0.25, 0.7, f / period));
        }`
      )
      // 細鐵絲沒有明確的朝向：兩面一律以朝上的法線受光，背面不會變黑
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);\nnonPerturbedNormal = normal;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          float s = vFence.x, h = vFence.y;
          float fs = max(fwidth(s), 1e-4), fh = max(fwidth(h), 1e-4);
          float fd = 0.7071 * (fs + fh);
          // 菱形網：兩個 45 度方向的鐵絲
          float wire = 1.0 - (1.0 - fnRows((s + h) * 0.7071, 0.05, 0.0028, fd)) * (1.0 - fnRows((s - h) * 0.7071, 0.05, 0.0028, fd));
          wire *= smoothstep(2.12 + fh, 2.12, h);
          float post = fnRows(s, 3.0, 0.035, fs) * smoothstep(2.62 + fh, 2.62, h);
          float rail = max(fnBand(abs(h - 2.10), 0.022, fh), fnBand(abs(h - 1.15), 0.016, fh));
          float barb = fnBand(abs(h - 2.30), 0.007, fh) + fnBand(abs(h - 2.45), 0.007, fh) + fnBand(abs(h - 2.60), 0.007, fh);
          float base = 1.0 - smoothstep(0.24 - 0.5 * fh, 0.24 + 0.5 * fh, h);
          float metal = 1.0 - (1.0 - wire) * (1.0 - post) * (1.0 - rail) * (1.0 - clamp(barb, 0.0, 1.0));
          diffuseColor.rgb = mix(mix(vec3(0.16, 0.20, 0.17), vec3(0.34, 0.36, 0.35), clamp(post + rail, 0.0, 1.0)), vec3(0.40, 0.385, 0.35), base);
          diffuseColor.a = max(metal, base);
          if (diffuseColor.a < 0.01) discard;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'airfield-fence-r6';
  return mat;
}

export class AirfieldFences {
  readonly group = new THREE.Group();
  private readonly mat = createFenceMaterial();
  private sites: Site[] | null = null;
  private farM = 0;
  private time = 0;

  constructor(private readonly terrain: TerrainStreamer) {
    this.group.name = 'AirfieldFences';
    terrain.onSurfaceChanged((r) => {
      for (const s of this.sites ?? []) {
        const { x, z } = s.airport;
        if (r.maxX > x - 2200 && r.minX < x + 2200 && r.maxZ > z - 2200 && r.minZ < z + 2200) s.dirty = true;
      }
    });
  }

  /** 機場近景細部距離（公尺，依畫質）；0 為不顯示 */
  setDetailDistance(m: number): void {
    this.farM = m * FAR_RATIO;
  }

  update(cam: THREE.Vector3, dt: number): void {
    this.time += dt;
    if (!this.sites) {
      const list = getAirports().filter((a) => airfieldPlan(a.id));
      // 世界資料載入前只有預設的主機場，沒有真實地形，不建圍籬
      if (list.length < 2) return;
      this.sites = list.map((airport) => ({ airport, mesh: null, dirty: false, builtAt: -1e9 }));
    }
    for (const s of this.sites) {
      const a = s.airport;
      const d = Math.hypot(Math.max(0, Math.hypot(cam.x - a.x, cam.z - a.z) - a.length_m * 0.5), cam.y - a.elevation_m);
      const show = this.farM > 0 && d < this.farM;
      if (s.mesh) s.mesh.visible = show;
      if (!show) continue;
      if (!s.mesh || (s.dirty && this.time - s.builtAt > REBUILD_S)) this.build(s);
    }
  }

  private build(s: Site): void {
    const a = s.airport;
    const plan = airfieldPlan(a.id)!;
    // 地形網格尚未建好時稍後再試
    if (this.terrain.surfaceHeight(a.x, a.z) === null) return;
    const t = (a.heading_deg * Math.PI) / 180;
    const [fx, fz] = [Math.sin(t), -Math.cos(t)];
    const sink: FenceSink = { pos: [], uv: [], index: [] };
    const ground = (x: number, z: number) => (this.terrain.surfaceHeight(a.x + x, a.z + z) ?? a.elevation_m) - a.elevation_m;
    for (const line of plan.fence) {
      const p: number[] = [];
      for (let i = 0; i < line.length; i += 2) p.push(-fz * line[i] + fx * line[i + 1], fx * line[i] + fz * line[i + 1]);
      buildFence(sink, p, ground);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(sink.pos, 3));
    g.setAttribute('aFence', new THREE.Float32BufferAttribute(sink.uv, 2));
    // 法線一律朝上（見材質）
    const nor = new Float32Array(sink.pos.length);
    for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(sink.index);
    g.computeBoundingSphere();
    if (s.mesh) {
      s.mesh.geometry.dispose();
      s.mesh.geometry = g;
    } else {
      s.mesh = new THREE.Mesh(g, this.mat);
      s.mesh.name = `AirfieldFence_${a.id}`;
      s.mesh.position.set(a.x, a.elevation_m, a.z);
      s.mesh.renderOrder = RENDER_ORDER;
      s.mesh.receiveShadow = true;
      s.mesh.userData.noFarShadow = true;
      this.group.add(s.mesh);
    }
    s.dirty = false;
    s.builtAt = this.time;
  }

  dispose(): void {
    for (const s of this.sites ?? []) s.mesh?.geometry.dispose();
    this.mat.dispose();
    this.group.removeFromParent();
  }
}
