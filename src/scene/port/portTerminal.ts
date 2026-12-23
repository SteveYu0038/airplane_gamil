import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PortTerminal } from '../portLayout';
import { CONTAINER, lcg, randomLook, StackBuilder, type ContainerLook } from './containerStacks';
import { createGlowPoints, type GlowPoint, type GlowPoints } from './glowPoints';
import type { KitItem } from './kitBatch';
import type { PortKits } from './portKits';
import { createQuayMaterial, QUAY } from './quaySurface';
import { BAY_PITCH_M, BERTH_OFFSET_M, CRANE_Z, planTerminal, SHIP, shipTiers, yardTiers, type YardBlock } from './terminalPlan';

/**
 * 高雄港貨櫃碼頭（第七輪第一批）：岸壁與場地由程式產生，設備與船隻取自模型套件（portKits.ts）。
 * 起重機的小車與吊具在船與岸之間往返，回程空吊、去程吊掛一個貨櫃。
 */
export interface PortTerminalBundle {
  group: THREE.Group;
  update: (cam: THREE.Vector3, elapsed: number) => void;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

/** 塗裝（線性色）：起重機兩組、船殼五種；null＝模型原色 */
const CRANE_PAINT = [null, new THREE.Color(0.028, 0.11, 0.3)];
export const HULL_PAINT = [null, new THREE.Color(0.2, 0.022, 0.018), new THREE.Color(0.022, 0.024, 0.028), new THREE.Color(0.018, 0.13, 0.07), new THREE.Color(0.3, 0.075, 0.012)];

/** 小車與吊具在起重機本地座標的樞軸位置（port_crane.glb 節點原點）與往返範圍 */
const TROLLEY_Y = 53.3;
const SPREADER_Y = 24;
const TROLLEY_LAND_Z = -4;
const TROLLEY_SEA_Z = -CRANE_Z - BERTH_OFFSET_M;
/** 吊具轉鎖下緣到樞軸 */
const SPREADER_BOTTOM = 0.96;
/** 一次往返的秒數（遊戲設定；實際約 2 分鐘一櫃） */
const CYCLE_S = 100;

/** 船上貨櫃堆的種類數：停靠中（層數較少、部分艙位已清空）與航行中 */
export const DOCK_LOADS = 4;
export const SEA_LOADS = 4;
export const loadKey = (docked: boolean, i: number) => `load_${docked ? 'dock' : 'sea'}_${i}`;

/** 登記船上貨櫃堆：與貨櫃輪共用原點與方向，可直接套用船的矩陣 */
export function defineShipLoads(kits: PortKits): void {
  for (const docked of [true, false]) {
    for (let i = 0; i < (docked ? DOCK_LOADS : SEA_LOADS); i++) {
      const tiers = shipTiers((docked ? 9100 : 9700) + i * 37, docked);
      kits.defineStacks(loadKey(docked, i), { lods: [700], farM: docked ? 24000 : 9000 }, (faces) => {
        const make = (shell: boolean) => {
          const look = looks(7300 + i * 53);
          return new StackBuilder(faces)
            .add(
              {
                bays: SHIP.bays.length,
                rows: SHIP.rows,
                bayAt: (b) => SHIP.bays[b],
                rowAt: (r) => (r - (SHIP.rows - 1) / 2) * SHIP.rowPitch,
                baseY: SHIP.hatchTop,
                tiers: (b, r) => tiers[b][r],
                look,
                axis: 'z',
                packedBays: false,
              },
              shell
            )
            .build();
        };
        return [make(false), make(true)];
      });
    }
  }
}

/** 每個櫃位固定的外觀；近景與遠景各產生一次時結果相同 */
function looks(seed: number): (bay: number, row: number, tier: number) => ContainerLook {
  const cache = new Map<number, ContainerLook>();
  const at = (b: number, r: number, t: number): ContainerLook => {
    const k = b * 1000 + r * 10 + t;
    let v = cache.get(k);
    if (!v) {
      v = randomLook(lcg(seed + k * 7919), t > 0 ? at(b, r, t - 1) : undefined);
      cache.set(k, v);
    }
    return v;
  };
  return at;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);

interface Trolley {
  base: THREE.Matrix4;
  phase: number;
  working: boolean;
  trolley: KitItem;
  spreader: KitItem;
  box: KitItem;
}

export function buildPortTerminals(terminals: readonly PortTerminal[], kits: PortKits): PortTerminalBundle {
  const group = new THREE.Group();
  group.name = 'Landmark_kaohsiung_port';
  const disposables: Array<{ dispose: () => void }> = [];
  const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  wallMat.name = 'PORT_QuayWall';
  disposables.push(wallMat);
  const trolleys: Trolley[] = [];
  const glows: GlowPoint[] = [];
  let craneIndex = 0;

  terminals.forEach((t, ti) => {
    const plan = planTerminal(t);
    const base = new THREE.Matrix4().compose(new THREE.Vector3(t.x, t.top, t.z), new THREE.Quaternion().setFromAxisAngle(_up, t.yaw), _one);
    /** 碼頭本地位置與方向 → 世界矩陣 */
    const at = (x: number, y: number, z: number, yaw = 0) => new THREE.Matrix4().multiplyMatrices(base, new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromAxisAngle(_up, yaw), _one));
    const glow = (x: number, y: number, z: number, color: number, size: number, mode = 0, phase = 0) => {
      _v.set(x, y, z).applyMatrix4(base);
      glows.push({ x: _v.x, y: _v.y, z: _v.z, color, size, mode, phase, nightOnly: 1 });
    };

    // ---- 場地與岸壁 ----
    const ground = new THREE.Group();
    ground.name = `Port_${t.id}`;
    ground.position.set(t.x, t.top, t.z);
    ground.rotation.y = t.yaw;
    const deckGeo = new THREE.PlaneGeometry(t.length, t.depth, Math.ceil(t.length / 60), 3);
    deckGeo.rotateX(-Math.PI / 2);
    deckGeo.translate(0, 0, t.depth / 2);
    const deckMat = createQuayMaterial({ lengthM: t.length, depthM: t.depth, mastPitchM: plan.masts.pitch, mastFirstX: plan.masts.firstX });
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.name = `Port_${t.id}_Deck`;
    deck.receiveShadow = true;
    const wallGeo = quayWallGeometry(t);
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.name = `Port_${t.id}_Wall`;
    wall.receiveShadow = true;
    wall.castShadow = true;
    ground.add(deck, wall);
    group.add(ground);
    disposables.push(deckGeo, deckMat, wallGeo);

    // ---- 岸緣 ----
    for (const x of plan.bollards) kits.props.add('PORT_Bollard', at(x, 0.02, 0.85));
    // 防舷材模型的橡膠面朝 +z，轉 180° 朝海
    for (const x of plan.fenders) kits.props.add('PORT_Fender', at(x, -1.75, -0.14, Math.PI));

    // ---- 起重機 ----
    for (const c of plan.cranes) {
      const paint = CRANE_PAINT[Math.floor(craneIndex++ / 3) % CRANE_PAINT.length];
      const m = at(c.x, 0, CRANE_Z);
      kits.crane.add('PORT_Crane', m, paint);
      const z = c.working ? TROLLEY_SEA_Z : TROLLEY_LAND_Z;
      const off = (y: number) => new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeTranslation(0, y, z));
      const box = kits.props.add(`PORT_Container${craneIndex % 4}`, off(SPREADER_Y - SPREADER_BOTTOM - CONTAINER.height));
      box.hidden = true;
      trolleys.push({ base: m, phase: c.phase, working: c.working, trolley: kits.crane.add('PORT_CraneTrolley', off(TROLLEY_Y), paint), spreader: kits.crane.add('PORT_CraneSpreader', off(SPREADER_Y), paint), box });
      // 大梁下緣投光燈、塔頂航空障礙燈
      for (const gz of [-52, -30, -8, 14]) glow(c.x, 52, CRANE_Z + gz, 0xffe6bd, 9);
      glow(c.x, 89, CRANE_Z - 12, 0xff2a1a, 12, 1, ti * 0.37);
    }

    // ---- 停靠的貨櫃輪 ----
    for (const s of plan.ships) {
      const m = at(s.x, -t.top, -BERTH_OFFSET_M, s.bow > 0 ? -Math.PI / 2 : Math.PI / 2);
      kits.ship.add('SEA_ContainerShip', m, HULL_PAINT[(s.paint + ti * 2) % HULL_PAINT.length]);
      kits.props.add(loadKey(true, s.load % DOCK_LOADS), m);
      for (const bz of [-100, -52, 4, 60, 74, 104]) glow(s.x - s.bow * bz, (bz === 74 ? 40 : 18) - t.top, -BERTH_OFFSET_M, 0xfff0d2, 8);
    }

    // ---- 堆場：每個作業帶一組貨櫃堆 ----
    plan.blocks.forEach((b, bi) => {
      const key = `yard_${t.id}_${bi}`;
      kits.defineStacks(key, { lods: [700], farM: 22000 }, yardStacks(b, 5000 + ti * 700 + bi * 31));
      kits.props.add(key, at(b.x, 0.02, b.z));
      for (const bay of b.rtgBays) if (bay < b.bays) kits.props.add('PORT_Rtg', at(b.x + (bay - (b.bays - 1) / 2) * BAY_PITCH_M, 0, b.z));
    });

    // ---- 高桿燈與拖車 ----
    for (let i = 0; i < plan.masts.count; i++) {
      for (const z of plan.masts.z) {
        const x = plan.masts.firstX + i * plan.masts.pitch;
        kits.props.add('PORT_LightMast', at(x, 0, z));
        glow(x, 32.4, z, 0xffdca6, 15);
      }
    }
    const rand = lcg(4100 + ti * 17);
    for (const k of plan.tractors) {
      const yaw = k.dir > 0 ? -Math.PI / 2 : Math.PI / 2; // 車頭朝 −z
      const m = at(k.x, 0, k.z, yaw);
      kits.props.add('PORT_Tractor', m);
      // 骨架底盤上緣離地 1.5 m，貨櫃中心在車後半段
      if (k.loaded) kits.props.add(`PORT_Container${Math.floor(rand() * 4)}`, new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 1.5, 2)));
    }
  });

  let glow: GlowPoints | null = null;
  if (glows.length) {
    glow = createGlowPoints('Port_Lights', glows, new THREE.Vector3(Math.round(terminals[0].x), 0, Math.round(terminals[0].z)));
    glow.points.visible = false;
    group.add(glow.points);
    disposables.push(glow);
  }

  const m4 = new THREE.Matrix4();
  const off = new THREE.Matrix4();
  const place = (item: KitItem, base: THREE.Matrix4, y: number, z: number, batch: 'crane' | 'props') => kits[batch].move(item, m4.multiplyMatrices(base, off.makeTranslation(0, y, z)));
  return {
    group,
    update: (_cam, elapsed) => {
      if (glow) glow.uniforms.uTime.value = elapsed;
      for (const c of trolleys) {
        if (!c.working || !c.trolley.shown) continue;
        const u = (elapsed / CYCLE_S + c.phase) % 1;
        const { z, loaded } = trolleyAt(u);
        place(c.trolley, c.base, TROLLEY_Y, z, 'crane');
        place(c.spreader, c.base, SPREADER_Y, z, 'crane');
        c.box.hidden = !loaded;
        if (loaded) place(c.box, c.base, SPREADER_Y - SPREADER_BOTTOM - CONTAINER.height, z, 'props');
      }
    },
    setTimeOfDay: (mode) => {
      if (!glow) return;
      glow.uniforms.uNight.value = mode === 'day' ? 0 : 1;
      glow.points.visible = mode !== 'day';
    },
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/** 小車位置（起重機本地 z）：在船上停留、吊櫃回岸、岸側停留、空吊回船 */
export function trolleyAt(u: number): { z: number; loaded: boolean } {
  const ease = (k: number) => k * k * (3 - 2 * k);
  const lerp = (k: number) => TROLLEY_SEA_Z + (TROLLEY_LAND_Z - TROLLEY_SEA_Z) * ease(k);
  if (u < 0.22) return { z: TROLLEY_SEA_Z, loaded: u > 0.12 };
  if (u < 0.5) return { z: lerp((u - 0.22) / 0.28), loaded: true };
  if (u < 0.72) return { z: TROLLEY_LAND_Z, loaded: u < 0.6 };
  return { z: lerp(1 - (u - 0.72) / 0.28), loaded: false };
}

function yardStacks(b: YardBlock, seed: number) {
  const tiers = yardTiers(b, seed);
  return (faces: ConstructorParameters<typeof StackBuilder>[0]) => {
    const look = looks(seed * 3);
    const make = (shell: boolean) =>
      new StackBuilder(faces)
        .add(
          {
            bays: b.bays,
            rows: QUAY.slots,
            bayAt: (i) => (i - (b.bays - 1) / 2) * BAY_PITCH_M,
            rowAt: (r) => QUAY.slotFirst + r * QUAY.slotPitch,
            baseY: 0,
            tiers: (i, r) => tiers[i][r],
            look,
            axis: 'x',
            packedBays: true,
          },
          shell
        )
        .build();
    return [make(false), make(true)];
  };
}

/** 岸壁、擋土牆、岸緣緣石與圍牆（碼頭本地座標，y＝0 為碼頭面）；顏色以頂點色表現水線以下的藻類與潮痕 */
function quayWallGeometry(t: PortTerminal): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const hl = t.length / 2;
  // 由上而下：碼頭面、潮差帶上緣、平均水位、水線下、海床
  const rows: Array<[number, [number, number, number]]> = [
    [0, [0.4, 0.39, 0.36]],
    [-t.top + 1.4, [0.33, 0.32, 0.29]],
    [-t.top + 0.5, [0.16, 0.15, 0.12]],
    [-t.top - 0.3, [0.05, 0.065, 0.045]],
    [-t.top - 14, [0.03, 0.045, 0.045]],
  ];
  const corners: Array<[number, number]> = [
    [-hl, 0],
    [hl, 0],
    [hl, t.depth],
    [-hl, t.depth],
  ];
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s < 4; s++) {
    const a = corners[s];
    const b = corners[(s + 1) % 4];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 14);
    const start = pos.length / 3;
    for (let i = 0; i <= n; i++) {
      // 沿岸線的明暗變化，避免整面同色
      const tone = 0.88 + 0.24 * (((i * 7919 + s * 131) % 97) / 97);
      for (const [y, c] of rows) {
        pos.push(a[0] + ((b[0] - a[0]) * i) / n, y, a[1] + ((b[1] - a[1]) * i) / n);
        col.push(c[0] * tone, c[1] * tone, c[2] * tone);
      }
    }
    const m = rows.length;
    for (let i = 0; i < n; i++)
      for (let k = 0; k < m - 1; k++) {
        const p = start + i * m + k;
        idx.push(p, p + m, p + m + 1, p, p + m + 1, p + 1);
      }
  }
  const wall = new THREE.BufferGeometry();
  wall.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wall.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  wall.setIndex(idx);
  wall.computeVertexNormals();
  parts.push(wall);
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, c: [number, number, number]) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y + h / 2, z);
    g.deleteAttribute('uv');
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => c[i % 3]), 3));
    parts.push(g);
  };
  // 岸緣緣石：每 14 m 一段，繫船柱處留口
  for (let x = -hl + 7; x < hl - 6; x += 14) box(x, 0, 0.2, 11.6, 0.28, 0.36, [0.5, 0.36, 0.06]);
  // 圍牆：兩側由起重機作業區後方開始；後線留兩處 24 m 寬的出入口
  const fence: [number, number, number] = [0.46, 0.45, 0.42];
  for (const s of [-1, 1]) box(s * (hl - 0.3), 0, (42 + t.depth) / 2, 0.25, 2.4, t.depth - 42, fence);
  const gates = [-hl / 2, hl / 2];
  let from = -hl;
  for (const g of [...gates, Infinity]) {
    const to = Math.min(hl, g - 12);
    box((from + to) / 2, 0, t.depth - 0.3, to - from, 2.4, 0.25, fence);
    from = g + 12;
  }
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}
