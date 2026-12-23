import * as THREE from 'three';
import { createGltfLoader } from '../loaders/gltf';
import { SKY_ISLES } from '../../sim/skyIslesLayout';
import { SKY_ISLES_SHOW_M, type SkyIslesQuality } from './skyIslesSettings';
import { crystalMaterial, leafMaterial, rockMaterial, skyUniforms, stoneMaterial, whaleMaterial, woodMaterial } from './skyIslesMaterials';
import { auroraMesh, beamMesh, fallGeometry, fallMaterial, lakeGeometry, lakeMaterial, membraneMaterial, moteMesh, puffMesh, wingMesh, type Puff, type SkyFall, type SkyLake } from './skyIslesFx';
import { SkyCollision } from './skyIslesCollision';

/**
 * 浮光群島場景（虛構奇幻區域）。由 fantasyRealm.ts 在相機接近時動態載入，離開後整組隱藏。
 *
 * 模型 sky_isles.glb 由 tools/blender/sky_isles 產生：16 座浮空島、天穹古樹、星環門、光環、尖塔、聖殿、石橋、
 * 水晶、碎岩、小樹與天鯨，各有三層（小樹兩層）LOD；SKY_Place_* 為擺放資料（位置、旋轉、縮放、烘焙受光）。
 */
const MODEL_URL = 'models/sky_isles.glb';

interface LodSet {
  meshes: THREE.Object3D[];
  center: THREE.Vector3;
  radius: number;
}

/** 擺放多份的物件：依距離分配到近景或遠景 InstancedMesh */
interface Field {
  pos: Float32Array;
  matrix: Float32Array;
  bake: Float32Array;
  rnd: Float32Array;
  scale: Float32Array;
  /** 各層的網格（同一層可有多個網格，例如樹幹與枝葉） */
  levels: THREE.InstancedMesh[][];
  kind: 'tree' | 'debris' | 'building';
  /** 換層距離係數：距離 ÷ 縮放後尺寸 */
  size: number;
}

export interface SkyIslesStats {
  visible: boolean;
  colliders: number;
}

export class SkyIsles {
  readonly group = new THREE.Group();
  private readonly lods: LodSet[] = [];
  private readonly fields: Field[] = [];
  private readonly spinners: Array<{ obj: THREE.Object3D; speed: number }> = [];
  private readonly whales: Array<{ obj: THREE.Group; lod: LodSet; phase: { value: number }; curve: THREE.CatmullRomCurve3; length: number; offset: number; side: number; speed: number; scale: number }> = [];
  private readonly rings: Array<{ center: THREE.Vector3; normal: THREE.Vector3; radius: number; pulse: { value: number } }> = [];
  private readonly collision = new SkyCollision();
  private readonly disposables = new Set<{ dispose: () => void }>();
  private readonly cam = new THREE.Vector3();
  private readonly lastFieldCam = new THREE.Vector3(1e9, 0, 0);
  private readonly prevCraft = new THREE.Vector3();
  private hasPrevCraft = false;
  private motes: ReturnType<typeof moteMesh> | null = null;
  private aurora: THREE.Mesh | null = null;
  private altarCrystal: THREE.Object3D | null = null;
  private visibleNow = false;

  private constructor(private q: SkyIslesQuality) {
    this.group.name = 'SkyIsles';
    this.group.userData.fictional = true;
    this.group.position.set(SKY_ISLES.center.x, 0, SKY_ISLES.center.z);
    this.group.visible = false;
  }

  static async load(q: SkyIslesQuality): Promise<SkyIsles> {
    const gltf = await createGltfLoader().loadAsync(MODEL_URL);
    const s = new SkyIsles(q);
    s.build(gltf.scene);
    return s;
  }

  setQuality(q: SkyIslesQuality): void {
    if (q === this.q) return;
    this.q = q;
    this.lastFieldCam.set(1e9, 0, 0);
  }

  getStats(): SkyIslesStats {
    return { visible: this.visibleNow, colliders: this.collision.count };
  }

  // ── 建立 ──────────────────────────────────────────────────────────────────

  private own<T extends { dispose: () => void }>(d: T): T {
    this.disposables.add(d);
    return d;
  }

  private build(root: THREE.Object3D): void {
    const geo = new Map<string, THREE.BufferGeometry>();
    const at = new Map<string, THREE.Vector3>();
    const extra = new Map<string, Record<string, unknown>>();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.geometry) return;
      const g = m.geometry;
      for (const [from, to] of [['color', 'skBake'], ['color_1', 'skMask']] as const) {
        const a = g.getAttribute(from);
        if (a) {
          g.setAttribute(to, a);
          g.deleteAttribute(from);
        }
      }
      geo.set(o.name, this.own(g));
      at.set(o.name, o.position.clone());
      extra.set(o.name, o.userData);
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat.name === 'SKY_Detail' && mat.metalnessMap) skyUniforms.uSkyDetail.value = this.own(mat.metalnessMap);
      if (mat.name === 'SKY_Leaf' && mat.map) skyUniforms.uSkyLeaves.value = this.own(mat.map);
      mat.dispose();
    });
    const detail = skyUniforms.uSkyDetail.value;
    if (detail) detail.wrapS = detail.wrapT = THREE.RepeatWrapping;

    const rock = this.own(rockMaterial());
    const wood = this.own(woodMaterial());
    const stone = this.own(stoneMaterial());
    const leafWorld = this.own(leafMaterial('world'));
    const leafSmall = this.own(leafMaterial('small'));
    const crystalA = this.own(crystalMaterial(new THREE.Color(0.10, 0.85, 1.0), new THREE.Color(0.35, 0.45, 1.0), 'a'));
    const crystalB = this.own(crystalMaterial(new THREE.Color(0.72, 0.30, 1.0), new THREE.Color(1.0, 0.45, 0.75), 'b'));
    // 兩種水晶共用同一份著色器
    crystalB.customProgramCacheKey = crystalA.customProgramCacheKey;

    const lod = (name: string, mat: THREE.Material, solid: boolean, parent: THREE.Object3D = this.group): LodSet | null => {
      const meshes: THREE.Object3D[] = [];
      for (let i = 0; i < 3; i++) {
        const g = geo.get(`SKY_${name}_LOD${i}`);
        if (!g) break;
        const mesh = new THREE.Mesh(g, mat);
        mesh.name = `SkyIsles_${name}_LOD${i}`;
        mesh.position.copy(at.get(`SKY_${name}_LOD${i}`)!);
        mesh.visible = false;
        mesh.updateMatrix();
        parent.add(mesh);
        meshes.push(mesh);
      }
      if (!meshes.length) return null;
      const g0 = (meshes[0] as THREE.Mesh).geometry;
      g0.computeBoundingSphere();
      const set = { meshes, center: g0.boundingSphere!.center.clone().add(meshes[0].position), radius: g0.boundingSphere!.radius };
      this.lods.push(set);
      if (solid) this.solid(name, (meshes[Math.min(1, meshes.length - 1)] as THREE.Mesh).geometry, new THREE.Matrix4().makeTranslation(meshes[0].position));
      return set;
    };

    const lakes: THREE.BufferGeometry[] = [];
    const lakeMat = this.own(lakeMaterial());
    const fallMat = this.own(fallMaterial());
    const puffs: Puff[] = [];
    const rnd = mulberry(77);
    for (const isle of SKY_ISLES.isles) {
      lod(isle.id, rock, true);
      const o = at.get(`SKY_${isle.id}_LOD0`);
      const ex = extra.get(`SKY_${isle.id}_LOD0`);
      if (!o) continue;
      const l = ex?.lake as number[] | undefined;
      if (l) {
        const lake: SkyLake = { x: l[0], y: l[1], z: l[2], r: l[3] };
        const falls: SkyFall[] = ((ex?.falls ?? []) as number[][]).map((f) => ({ x: f[0], y: f[1], z: f[2], dx: f[3], dz: f[4], width: f[5], run: f[6] }));
        const g = this.own(lakeGeometry(lake, falls));
        lakes.push(g);
        const water = new THREE.Mesh(g, lakeMat);
        water.name = `SkyIsles_Lake_${isle.id}`;
        water.position.copy(o);
        water.renderOrder = 1;
        this.group.add(water);
        for (const f of falls) {
          const drop = isle.depth * 0.95 + f.width * 2;
          const fg = this.own(fallGeometry(f, drop));
          const mesh = new THREE.Mesh(fg, fallMat);
          mesh.name = `SkyIsles_Fall_${isle.id}`;
          mesh.position.copy(o);
          mesh.renderOrder = 2;
          this.group.add(mesh);
          for (let i = 0; i < 12; i++) {
            const t = 0.35 + 0.65 * (i / 11);
            const out = f.width * (0.3 + 0.55 * Math.sqrt(t));
            puffs.push({
              x: o.x + f.x + f.dx * out + (rnd() - 0.5) * f.width * 1.6 * t,
              y: o.y + f.y - drop * t ** 1.55 * 0.98,
              z: o.z + f.z + f.dz * out + (rnd() - 0.5) * f.width * 1.6 * t,
              size: f.width * (2.0 + 4.2 * t),
              // 末端漸淡，水霧散入雲中
              alpha: 0.34 * Math.sin(Math.PI * Math.min(1, 0.15 + 0.80 * t)) + 0.05,
              drift: f.width * 0.2,
            });
          }
          for (let i = 0; i < 3; i++) puffs.push({ x: o.x + f.x + f.dx * f.width * 0.5, y: o.y + f.y - f.width * 0.3 * i, z: o.z + f.z + f.dz * f.width * 0.5, size: f.width * 1.5, alpha: 0.12, drift: 4 });
        }
      }
      // 島底雲氣
      const n = isle.r > 500 ? 14 : isle.r > 200 ? 6 : 3;
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2;
        const d = isle.r * (0.5 + 0.8 * rnd());
        puffs.push({ x: isle.x + Math.cos(a) * d, y: isle.alt - isle.depth * (0.35 + 0.5 * rnd()), z: isle.z + Math.sin(a) * d, size: Math.max(480, isle.r * (0.7 + 0.7 * rnd())), alpha: isle.r > 200 ? 0.16 + 0.14 * rnd() : 0.06 + 0.08 * rnd(), drift: 40 });
      }
    }
    // 雲海：群島下方的低雲，環帶較密、中心較疏
    const sea: Puff[] = [];
    for (let i = 0; i < 90; i++) {
      const a = rnd() * Math.PI * 2;
      const d = 7600 * Math.sqrt(rnd());
      sea.push({ x: Math.cos(a) * d + 1200, y: 210 + rnd() * 190, z: Math.sin(a) * d - 1200, size: 900 + rnd() * 1100, alpha: 0.17 + 0.20 * rnd(), drift: 120 });
    }
    // 依畫質只畫前段：交錯排列，減量時各島仍都有
    const mixed = shuffle(puffs, rnd);
    const all: Puff[] = [];
    for (let i = 0; i < Math.max(mixed.length, sea.length); i++) {
      if (mixed[i]) all.push(mixed[i]);
      if (sea[i]) all.push(sea[i]);
    }
    this.puffs = puffMesh(all, 5);
    this.puffs.name = 'SkyIsles_Puffs';
    this.puffs.renderOrder = 3;
    this.own(this.puffs.geometry);
    this.own(this.puffs.material as THREE.Material);
    this.group.add(this.puffs);

    // 天穹古樹
    lod('Tree', wood, true);
    lod('TreeLeaf', leafWorld, false);
    const vine = geo.get('SKY_TreeVine_LOD0');
    if (vine) {
      const mesh = new THREE.Mesh(vine, leafWorld);
      mesh.position.copy(at.get('SKY_TreeVine_LOD0')!);
      mesh.name = 'SkyIsles_TreeVine';
      this.group.add(mesh);
      vine.computeBoundingSphere();
      this.lods.push({ meshes: [mesh, new THREE.Object3D()], center: mesh.position.clone(), radius: 260 });
    }
    lod('Sanctuary', stone, true);
    lod('BridgeA', stone, true);
    lod('BridgeB', stone, true);

    // 祭壇：懸浮水晶與光柱
    const altar = at.get('SKY_Sanctuary_LOD0');
    const cry = geo.get('SKY_CrystalB_LOD0');
    if (altar && cry) {
      const c = new THREE.Mesh(cry, crystalA);
      c.name = 'SkyIsles_AltarCrystal';
      c.scale.setScalar(30);
      c.position.copy(altar).add(new THREE.Vector3(0, 40, 0));
      this.group.add(c);
      this.altarCrystal = c;
      this.spinners.push({ obj: c, speed: 0.25 });
      const beam = beamMesh(13, 1500);
      beam.name = 'SkyIsles_Beam';
      beam.position.copy(altar).add(new THREE.Vector3(0, 26, 0));
      beam.renderOrder = 4;
      this.own(beam.geometry);
      this.own(beam.material as THREE.Material);
      this.group.add(beam);
    }

    this.buildRings(lod, stone);
    this.buildFields(geo, { rock, wood, stone, leaf: leafSmall, crystalA, crystalB });
    this.buildWhales(geo);

    const wing = geo.get('SKY_Wing');
    const hero = SKY_ISLES.isles.find((i) => i.id === SKY_ISLES.tree.isle)!;
    if (wing) {
      this.wings = wingMesh(wing, 260, [
        { x: hero.x + SKY_ISLES.tree.x, y: hero.alt + 330, z: hero.z + SKY_ISLES.tree.z, r: 260 },
        { x: -1300, y: 1420, z: -900, r: 330 },
        { x: 420, y: 1180, z: 2650, r: 300 },
      ]);
      this.wings.name = 'SkyIsles_Wings';
      this.own(this.wings.geometry);
      this.own(this.wings.material as THREE.Material);
      this.group.add(this.wings);
    }

    this.motes = moteMesh(1800, 620);
    this.motes.mesh.name = 'SkyIsles_Motes';
    this.motes.mesh.renderOrder = 5;
    this.own(this.motes.mesh.geometry);
    this.own(this.motes.mesh.material as THREE.Material);
    this.group.add(this.motes.mesh);

    this.aurora = auroraMesh();
    this.aurora.name = 'SkyIsles_Aurora';
    this.own(this.aurora.geometry);
    this.own(this.aurora.material as THREE.Material);
    this.group.add(this.aurora);

    // 靜態物件不需每幀重算矩陣
    this.group.updateMatrixWorld(true);
  }

  private puffs: THREE.InstancedMesh | null = null;
  private wings: THREE.InstancedMesh | null = null;

  /** 碰撞使用世界座標：加上群島中心的位移 */
  private solid(name: string, g: THREE.BufferGeometry, m: THREE.Matrix4): void {
    this.collision.add(name, g, new THREE.Matrix4().makeTranslation(this.group.position).multiply(m));
  }

  private buildRings(lod: (n: string, m: THREE.Material, solid: boolean, p?: THREE.Object3D) => LodSet | null, stone: THREE.Material): void {
    const disc = this.own(new THREE.PlaneGeometry(2, 2));
    for (const r of SKY_ISLES.rings) {
      const pivot = new THREE.Group();
      pivot.name = `SkyIsles_${r.kind === 'gate' ? 'Gate' : 'Ring'}_${r.name}`;
      pivot.position.set(r.x, r.alt, r.z);
      const h = (r.heading_deg * Math.PI) / 180;
      pivot.rotation.y = -h;
      this.group.add(pivot);
      pivot.updateMatrix();
      const parts = r.kind === 'gate' ? ['Gate', 'GateOrbit'] : ['Ring'];
      for (const p of parts) {
        const holder = p === 'GateOrbit' ? new THREE.Group() : pivot;
        if (holder !== pivot) {
          pivot.add(holder);
          this.spinnersZ.push({ obj: holder, speed: 0.045 });
        }
        const set = lod(p, stone, false, holder);
        if (!set) continue;
        set.center.applyMatrix4(pivot.matrix);
        // 外圍浮石會轉動，不納入碰撞
        if (p !== 'GateOrbit') this.solid(r.name, (set.meshes[1] as THREE.Mesh).geometry, pivot.matrix);
      }
      const pulse = { value: 0 };
      const mem = new THREE.Mesh(disc, this.own(membraneMaterial(pulse, r.kind === 'gate' ? 1 : 0.42)));
      mem.name = `SkyIsles_Membrane_${r.name}`;
      mem.scale.setScalar(r.inner_r + 1);
      mem.renderOrder = 4;
      pivot.add(mem);
      this.rings.push({
        center: new THREE.Vector3(SKY_ISLES.center.x + r.x, r.alt, SKY_ISLES.center.z + r.z),
        normal: new THREE.Vector3(Math.sin(h), 0, -Math.cos(h)),
        radius: r.inner_r,
        pulse,
      });
    }
  }

  private readonly spinnersZ: Array<{ obj: THREE.Object3D; speed: number }> = [];

  private buildFields(geo: Map<string, THREE.BufferGeometry>, m: { rock: THREE.Material; wood: THREE.Material; stone: THREE.Material; leaf: THREE.Material; crystalA: THREE.Material; crystalB: THREE.Material }): void {
    const field = (place: string, levels: Array<Array<[string, THREE.Material]>>, kind: Field['kind'], size: number, solidLevel = -1) => {
      const p = geo.get(`SKY_Place_${place}`);
      if (!p) return;
      const pos = p.getAttribute('position');
      const rot = p.getAttribute('_rot');
      const scl = p.getAttribute('_scale');
      const bake = p.getAttribute('skBake');
      const n = pos.count;
      const f: Field = { pos: new Float32Array(n * 3), matrix: new Float32Array(n * 16), bake: new Float32Array(n * 4), rnd: new Float32Array(n), scale: new Float32Array(n), levels: [], kind, size };
      const mat = new THREE.Matrix4();
      const v = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(pos, i);
        q.set(rot.getX(i), rot.getY(i), rot.getZ(i), rot.getW(i)).normalize();
        s.setScalar(scl.getX(i));
        mat.compose(v, q, s);
        v.toArray(f.pos, i * 3);
        mat.toArray(f.matrix, i * 16);
        f.bake.set([bake.getX(i), bake.getY(i), bake.getZ(i), bake.getW(i)], i * 4);
        f.rnd[i] = scl.getY(i);
        f.scale[i] = scl.getX(i);
        if (solidLevel >= 0) {
          const g = geo.get(`SKY_${levels[solidLevel][0][0]}`);
          if (g) this.solid(place, g, mat);
        }
      }
      for (const level of levels) {
        const list: THREE.InstancedMesh[] = [];
        for (const [name, material] of level) {
          const src = geo.get(`SKY_${name}`);
          if (!src) continue;
          const g = this.own(src.clone());
          g.setAttribute('skIBake', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
          g.setAttribute('skIRand', new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
          const mesh = new THREE.InstancedMesh(g, material, n);
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.name = `SkyIsles_${name}`;
          mesh.frustumCulled = false;
          mesh.count = 0;
          this.group.add(mesh);
          list.push(mesh);
        }
        f.levels.push(list);
      }
      this.fields.push(f);
    };
    for (const t of ['TreeBlossom', 'TreeRound', 'TreeCypress']) {
      field(t, [0, 1].map((l) => [[`${t}Wood_LOD${l}`, m.wood], [`${t}Leaf_LOD${l}`, m.leaf]] as Array<[string, THREE.Material]>), 'tree', 1);
    }
    field('Spire', [0, 1, 2].map((l) => [[`Spire_LOD${l}`, m.stone]]), 'building', 150, 1);
    field('Arch', [0, 1, 2].map((l) => [[`Arch_LOD${l}`, m.stone]]), 'building', 60, 1);
    field('CrystalA', [0, 1, 2].map((l) => [[`CrystalA_LOD${l}`, m.crystalA]]), 'debris', 2.2);
    field('CrystalB', [0, 1, 2].map((l) => [[`CrystalB_LOD${l}`, m.crystalB]]), 'debris', 2.2);
    field('RockA', [0, 1, 2].map((l) => [[`RockA_LOD${l}`, m.rock]]), 'debris', 2);
    field('RockB', [0, 1, 2].map((l) => [[`RockB_LOD${l}`, m.rock]]), 'debris', 2);
  }

  private buildWhales(geo: Map<string, THREE.BufferGeometry>): void {
    // 兩條閉合航線：外圈繞行群島、內圈在星環門西側；皆避開島嶼（skyIsles.test.ts 檢查）
    const curves = WHALE_PATHS.map((p) => new THREE.CatmullRomCurve3(p.map(([x, y, z]) => new THREE.Vector3(x, y, z)), true, 'centripetal'));
    const plan = [
      { c: 0, offset: 0.02, side: 0, speed: 26, scale: 1.25 },
      { c: 0, offset: -0.004, side: 150, speed: 26, scale: 0.55 },
      { c: 1, offset: 0.35, side: 0, speed: 21, scale: 1.0 },
      { c: 0, offset: 0.52, side: 0, speed: 26, scale: 1.1 },
    ];
    for (const p of plan) {
      const phase = { value: p.offset * 60 };
      const mat = this.own(whaleMaterial(phase));
      const obj = new THREE.Group();
      obj.name = 'SkyIsles_Whale';
      obj.scale.setScalar(p.scale);
      const meshes: THREE.Object3D[] = [];
      for (let i = 0; i < 3; i++) {
        const g = geo.get(`SKY_Whale_LOD${i}`);
        if (!g) return;
        if (!g.boundingSphere) {
          g.computeBoundingSphere();
          g.boundingSphere!.radius += 40; // 擺動幅度
        }
        const mesh = new THREE.Mesh(g, mat);
        mesh.visible = false;
        obj.add(mesh);
        meshes.push(mesh);
      }
      this.group.add(obj);
      const curve = curves[p.c];
      const lod: LodSet = { meshes, center: new THREE.Vector3(), radius: 110 * p.scale };
      this.whales.push({ obj, lod, phase, curve, length: curve.getLength(), offset: p.offset, side: p.side, speed: p.speed, scale: p.scale });
    }
  }

  // ── 每幀更新 ──────────────────────────────────────────────────────────────

  /** camPos 為世界座標；craft 為玩家飛機位置（世界座標），用於光環通過的閃光 */
  update(camPos: THREE.Vector3, elapsed: number, dt: number, craft: THREE.Vector3 | null): void {
    const dist = Math.hypot(camPos.x - this.group.position.x, camPos.z - this.group.position.z);
    const show = dist < SKY_ISLES_SHOW_M;
    this.visibleNow = show;
    this.group.visible = show;
    if (!show) {
      this.hasPrevCraft = false;
      return;
    }
    skyUniforms.uSkyTime.value = elapsed % 7200;
    skyUniforms.uSkyFade.value = THREE.MathUtils.clamp((SKY_ISLES_SHOW_M - dist) / 3000, 0, 1);
    const cam = this.cam.copy(camPos).sub(this.group.position);
    const q = this.q;

    for (const s of this.lods) this.pick(s, cam);
    for (const s of this.spinners) s.obj.rotation.y = elapsed * s.speed;
    for (const s of this.spinnersZ) s.obj.rotation.z = elapsed * s.speed;
    if (this.altarCrystal) this.altarCrystal.position.y += Math.cos(elapsed * 0.6) * dt * 1.6;
    this.updateFields(cam);
    this.updateWhales(cam, elapsed);
    this.updateRings(dt, craft);

    if (this.puffs) {
      this.puffs.count = Math.min(q.puffs, this.puffs.instanceMatrix.count);
      this.puffs.visible = this.puffs.count > 0;
    }
    if (this.wings) {
      this.wings.count = Math.min(q.wings, this.wings.instanceMatrix.count);
      this.wings.visible = this.wings.count > 0;
    }
    if (this.motes) {
      const near = THREE.MathUtils.clamp((9500 - dist) / 2500, 0, 1);
      this.motes.mesh.visible = q.motes > 0 && near > 0;
      this.motes.mesh.geometry.setDrawRange(0, q.motes);
      this.motes.setCamera(cam, near);
    }
    if (this.aurora) this.aurora.visible = skyUniforms.uNight.value > 0.26 && q.motes > 0;
  }

  private pick(s: LodSet, cam: THREE.Vector3): void {
    const d = Math.max(0, cam.distanceTo(s.center) - s.radius) / (s.radius * this.q.lodScale);
    const level = Math.min(s.meshes.length - 1, d < 3.2 ? 0 : d < 11 ? 1 : 2);
    for (let i = 0; i < s.meshes.length; i++) s.meshes[i].visible = i === level;
  }

  /** 相機移動超過 25 m 才重新分配層級 */
  private updateFields(cam: THREE.Vector3): void {
    if (this.lastFieldCam.distanceToSquared(cam) < 625) return;
    this.lastFieldCam.copy(cam);
    const q = this.q;
    for (const f of this.fields) {
      const counts = f.levels.map(() => 0);
      const n = f.rnd.length;
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(f.pos[i * 3] - cam.x, f.pos[i * 3 + 1] - cam.y, f.pos[i * 3 + 2] - cam.z);
        let level: number;
        if (f.kind === 'tree') {
          if (d > q.treeFarM * (0.6 + 0.4 * f.rnd[i])) continue;
          level = d < q.treeNearM ? 0 : 1;
        } else {
          const size = f.scale[i] * f.size;
          if (f.kind === 'debris' && (d > q.debrisFarM || d > size * 420)) continue;
          const r = d / (size * q.lodScale);
          level = r < 9 ? 0 : r < 30 ? 1 : 2;
        }
        const k = counts[level]++;
        for (const mesh of f.levels[level]) {
          (mesh.instanceMatrix.array as Float32Array).set(f.matrix.subarray(i * 16, i * 16 + 16), k * 16);
          (mesh.geometry.getAttribute('skIBake').array as Float32Array).set(f.bake.subarray(i * 4, i * 4 + 4), k * 4);
          (mesh.geometry.getAttribute('skIRand').array as Float32Array)[k] = f.rnd[i];
        }
      }
      f.levels.forEach((list, l) => {
        for (const mesh of list) {
          mesh.count = counts[l];
          mesh.visible = counts[l] > 0;
          for (const a of [mesh.instanceMatrix, mesh.geometry.getAttribute('skIBake') as THREE.InstancedBufferAttribute, mesh.geometry.getAttribute('skIRand') as THREE.InstancedBufferAttribute]) {
            a.clearUpdateRanges();
            a.addUpdateRange(0, counts[l] * a.itemSize);
            a.needsUpdate = true;
          }
        }
      });
    }
  }

  private readonly wp = new THREE.Vector3();
  private readonly wt = new THREE.Vector3();
  private readonly look = new THREE.Vector3();

  private updateWhales(cam: THREE.Vector3, elapsed: number): void {
    this.whales.forEach((w, i) => {
      w.obj.visible = i < this.q.whales;
      if (!w.obj.visible) return;
      const u = (((w.offset + (elapsed * w.speed) / w.length) % 1) + 1) % 1;
      w.curve.getPointAt(u, this.wp);
      w.curve.getTangentAt(u, this.wt);
      this.wp.x += -this.wt.z * w.side;
      this.wp.z += this.wt.x * w.side;
      this.wp.y += Math.sin(elapsed * 0.09 + i) * 25;
      w.obj.position.copy(this.wp);
      // 模型頭朝 −z；lookAt 讓 +z 朝目標，因此看向後方
      this.look.copy(this.wp).sub(this.wt).add(this.group.position);
      w.obj.lookAt(this.look);
      w.phase.value = elapsed * (0.85 / Math.sqrt(w.scale)) + i * 2.1;
      w.lod.center.copy(this.wp);
      this.pick(w.lod, cam);
    });
  }

  private updateRings(dt: number, craft: THREE.Vector3 | null): void {
    for (const r of this.rings) {
      r.pulse.value = Math.max(0, r.pulse.value - dt / 1.6);
      if (!craft || !this.hasPrevCraft) continue;
      const a = (this.prevCraft.x - r.center.x) * r.normal.x + (this.prevCraft.z - r.center.z) * r.normal.z;
      const b = (craft.x - r.center.x) * r.normal.x + (craft.z - r.center.z) * r.normal.z;
      if (a * b < 0 && craft.distanceTo(r.center) < r.radius + 20) r.pulse.value = 1;
    }
    if (craft) this.prevCraft.copy(craft);
    this.hasPrevCraft = craft !== null;
  }

  /** 機身是否撞上島嶼或建物；回傳名稱 */
  hit(from: THREE.Vector3, to: THREE.Vector3): string | null {
    return this.visibleNow ? this.collision.segment(from, to) : null;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const f of this.fields) for (const l of f.levels) for (const m of l) m.dispose();
    this.puffs?.dispose();
    this.wings?.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.disposables.clear();
    skyUniforms.uSkyDetail.value = null;
    skyUniforms.uSkyLeaves.value = null;
  }
}

/** 天鯨航線（群島座標：x、海拔、z） */
export const WHALE_PATHS: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [
    [-300, 1050, 4600],
    [1650, 1150, 3900],
    [2100, 1250, 1700],
    [3700, 1300, 300],
    [3750, 1450, -2200],
    [3300, 1600, -4300],
    [1300, 1550, -5100],
    [-250, 1250, -4500],
    [-500, 1100, -2700],
    [-600, 1000, -300],
    [-520, 1000, 1500],
    [-560, 1000, 3000],
  ],
  [
    [-3600, 1250, 1300],
    [-1900, 1150, 900],
    [-1900, 1050, -1500],
    [-3400, 1000, -2700],
    [-4600, 1100, -800],
  ],
];

function mulberry(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], rnd: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
