import * as THREE from 'three';
import { createGltfLoader } from './loaders/gltf';
import { mergeByMaterial } from './mergeByMaterial';
import { applyWindowLights } from './night/windowLights';
import { createAirportSite, REGIONAL_AIRPORTS, SITE_LOAD_M, type AirportSite } from './airportSite';
import { getAirports, type WorldAirport } from '../sim/terrainData';
import { applyPaintWear, applyPavementDetail, createDesignatorTexture } from './pavementDetail';
import { airportDesignators } from '../nav/core';

/**
 * 主機場以外的機場：跑道（標線貼圖依各機場長寬與編號產生）與場站。
 * - 松山、花蓮、金門、高雄、澎湖：依 OpenStreetMap 實際配置建模的場站（docs/airports-regional-v07.md），
 *   每座機場一個檔案，相機接近 SITE_LOAD_M 才下載；下載前先顯示程序化的簡化航廈、塔台與滑行道。
 * - 風車島、藍灣島：機場套件的通用航廈、空橋、塔台、棚廠。
 * 位置、航向、長寬取自 world_layout（getAirports）；主機場見 mainAirport.ts。
 */
export interface SecondaryAirportsBundle {
  group: THREE.Group;
  update: (camera: THREE.Vector3, elapsedTime: number, dt: number) => void;
  /** 近景細部顯示距離（公尺，依畫質） */
  setDetailDistance: (m: number) => void;
  /** 各機場場站的下載與顯示狀態（除錯與煙霧測試用） */
  getStats: () => Record<string, { state: SiteLoad['state']; parked: number; nearVisible: boolean }>;
  setTimeOfDay: (mode: 'day' | 'dusk') => void;
  dispose: () => void;
}

/** 場站檔案的下載狀態 */
interface SiteLoad {
  url: string;
  state: 'idle' | 'loading' | 'ready' | 'failed';
  tries: number;
  retryAt: number;
  site: AirportSite;
  /** 場站就緒後移除的簡化模型 */
  placeholder: THREE.Object3D[];
}
/** 下載失敗後再試的間隔（秒）與次數上限 */
const RETRY_S = 20;
const MAX_TRIES = 3;

export function buildSecondaryAirports(
  /** 機場套件載入後的回呼（主機場場站與停放客機由 mainAirport.ts 取用） */
  onKitLoaded?: (kit: THREE.Object3D) => void
): SecondaryAirportsBundle {
  const group = new THREE.Group();
  group.name = 'SecondaryAirports';
  const disposables: Array<{ dispose: () => void }> = [];

  // 停機坪與連接道鋪面（各機場共用）；跑道、道肩與滑行道依長寬各自建立
  const apronMat = new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  applyPavementDetail(apronMat, 'concrete');
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xd7d3cc, roughness: 0.85 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x6f8fa8,
    roughness: 0.12,
    metalness: 0.3,
    emissive: 0xffc27a,
    emissiveIntensity: 0.06,
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xb9c0c8, roughness: 0.5, metalness: 0.5 });
  const lightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.5,
  });
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.6 });
  disposables.push(apronMat, concreteMat, glassMat, roofMat, lightMat, beaconMat);

  const plane = (w: number, l: number) => {
    const g = new THREE.PlaneGeometry(w, l);
    g.rotateX(-Math.PI / 2);
    disposables.push(g);
    return g;
  };
  const box = (w: number, h: number, d: number) => {
    const g = new THREE.BoxGeometry(w, h, d);
    disposables.push(g);
    return g;
  };

  const lightGeo = new THREE.SphereGeometry(0.35, 6, 6);
  disposables.push(lightGeo);

  const sites = new Map<string, SiteLoad>();
  const build = (a: WorldAirport) => {
    const ap = new THREE.Group();
    ap.name = `Airport_${a.id}`;
    ap.position.set(a.x, a.elevation_m + 0.06, a.z);
    ap.rotation.y = -(a.heading_deg * Math.PI) / 180; // 本地 -Z = 跑道航向
    const L = a.length_m;
    const W = a.width_m;
    // 平行滑行道、停機坪、航廈所在側：1 = 航向右側（預設）、-1 = 左側（例如金門在跑道北側）
    const side = REGIONAL_AIRPORTS[a.id]?.side ?? a.taxiway_side ?? 1;
    const taxiOff = a.taxiway_offset_m ?? W / 2 + 95;

    const surface = (kind: 'runway' | 'shoulder' | 'taxiway', lengthM: number, widthM: number, offset: number, designatorMap?: THREE.Texture) => {
      const mat = new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
      applyPavementDetail(mat, kind, { lengthM, widthM, designatorMap });
      disposables.push(mat);
      return mat;
    };
    const shoulder = new THREE.Mesh(plane(W + 16, L + 120), surface('shoulder', L, W, -1));
    shoulder.position.y = -0.03;
    // 各機場依自身長寬與跑道編號計算標線
    const designatorMap = createDesignatorTexture(airportDesignators(a));
    disposables.push(designatorMap);
    const runway = new THREE.Mesh(plane(W, L), surface('runway', L, W, -2, designatorMap));
    const taxi = new THREE.Mesh(plane(23, L - 120), surface('taxiway', L - 120, 23, -2));
    taxi.position.set(side * taxiOff, -0.01, 0);
    const apron = new THREE.Mesh(plane(180, Math.min(700, L * 0.3)), apronMat);
    apron.position.set(side * (W / 2 + 205), -0.02, L * 0.12);
    [shoulder, runway, taxi, apron].forEach((m) => {
      m.receiveShadow = true;
      ap.add(m);
    });
    // 滑行道連接道（長邊為 cross 方向：幾何沿 −Z 建立後轉 90°）
    const linkLen = taxiOff - W / 2;
    const linkMat = surface('taxiway', linkLen, 22, -1);
    const links: THREE.Mesh[] = [];
    for (let d = -L / 2 + 150; d <= L / 2 - 150; d += 520) {
      const link = new THREE.Mesh(plane(22, linkLen), linkMat);
      link.rotation.y = Math.PI / 2;
      link.position.set(side * (W / 2 + (taxiOff - W / 2) / 2), -0.015, d);
      ap.add(link);
      links.push(link);
    }

    // 航廈與塔台
    const termLen = Math.min(420, L * 0.2);
    const terminal = new THREE.Group();
    terminal.name = `Collider_APT_${a.id}_Terminal`;
    const base = new THREE.Mesh(box(46, 14, termLen), concreteMat);
    base.position.y = 7;
    const glass = new THREE.Mesh(box(1.2, 10, termLen - 10), glassMat);
    glass.position.set(-23.4 * side, 7.5, 0);
    const roof = new THREE.Mesh(box(56, 2.2, termLen + 16), roofMat);
    roof.position.y = 15.2;
    terminal.add(base, glass, roof);
    terminal.position.set(side * (W / 2 + 325), 0, L * 0.12);
    terminal.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    ap.add(terminal);

    const tower = new THREE.Group();
    tower.name = `Collider_APT_${a.id}_Tower`;
    const shaftGeo = new THREE.CylinderGeometry(3.2, 4.2, 38, 12);
    const cabGeo = new THREE.CylinderGeometry(7.2, 6.0, 6, 12);
    const capGeo = new THREE.CylinderGeometry(7.6, 7.6, 1.2, 12);
    const beaconGeo = new THREE.SphereGeometry(0.8, 8, 8);
    disposables.push(shaftGeo, cabGeo, capGeo, beaconGeo);
    const shaft = new THREE.Mesh(shaftGeo, concreteMat);
    shaft.position.y = 19;
    const cab = new THREE.Mesh(cabGeo, glassMat);
    cab.position.y = 41;
    const cap = new THREE.Mesh(capGeo, roofMat);
    cap.position.y = 44.6;
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.y = 46;
    tower.add(shaft, cab, cap, beacon);
    tower.position.set(side * (W / 2 + 300), 0, -L * 0.08);
    ap.add(tower);

    // 跑道燈與 PAPI 由 airportLights.ts 統一建立
    group.add(ap);
    if (REGIONAL_AIRPORTS[a.id]) {
      sites.set(a.id, {
        url: `/models/airport_${a.id}.glb`,
        state: 'idle',
        tries: 0,
        retryAt: 0,
        site: createAirportSite({ id: a.id, parent: ap }),
        placeholder: [taxi, apron, ...links, terminal, tower],
      });
      return;
    }
    placeholders.push({ a, ap, terminal, tower, apron, side, termX: side * (W / 2 + 325), termZ: L * 0.12, termLen, towerX: side * (W / 2 + 300), towerZ: -L * 0.08 });
  };
  const placeholders: Array<{
    a: WorldAirport;
    ap: THREE.Group;
    terminal: THREE.Group;
    tower: THREE.Group;
    apron: THREE.Mesh;
    side: number;
    termX: number;
    termZ: number;
    termLen: number;
    towerX: number;
    towerZ: number;
  }> = [];

  getAirports()
    .filter((a) => a.id !== 'main')
    .forEach(build);

  // 共用機場套件 v09：載入後取代主題島的簡化航廈與塔台，並提供各場站的材質與停放客機
  const kitEmissive: THREE.MeshStandardMaterial[] = [];
  let timeOfDay: 'day' | 'dusk' = 'day';
  /** 共用套件（材質、停放客機）；載入後才下載各機場場站 */
  let kit: THREE.Object3D | null = null;
  const kitMaterials = new Map<string, THREE.Material>();
  let disposed = false;
  // 帷幕面積大，窗光亮度取照明燈具與招牌的一半，避免整面過曝看不出窗格
  const applyKitEmissive = () => kitEmissive.forEach((m) => (m.emissiveIntensity = timeOfDay === 'day' ? 0 : m.name === 'M_APT_Glass' ? 0.5 : 1.0));
  createGltfLoader()
    .loadAsync('/models/airport_kit.glb')
    .then((gltf) => {
      if (disposed) return;
      const get = (n: string) => gltf.scene.getObjectByName(n) as THREE.Object3D | undefined;
      const termS = get('APT_Terminal_S');
      const bridge = get('APT_JetBridge');
      const towerKit = get('APT_Tower');
      const hangar = get('APT_Hangar');
      if (!termS || !bridge || !towerKit || !hangar) return;
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = true;
        m.receiveShadow = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mm) => {
          const sm = mm as THREE.MeshStandardMaterial;
          if (kitMaterials.has(sm.name)) return;
          kitMaterials.set(sm.name, sm);
          if (sm.emissiveMap) kitEmissive.push(sm);
          // 夜間窗光逐格亮暗與色溫不同；航廈多數空間整夜開燈，點燈比例較辦公大樓高【遊戲設定】
          if (sm.name === 'M_APT_Apron') applyPavementDetail(sm, 'concrete');
          if (sm.name === 'M_APT_Asphalt') applyPavementDetail(sm, 'asphalt');
          if (sm.name.startsWith('M_APT_Paint')) applyPaintWear(sm, sm.name === 'M_APT_PaintBlack' ? 0.12 : 0.3);
          if (sm.name === 'M_APT_Glass') applyWindowLights(sm, { frame: false, litRatio: 0.8 });
          disposables.push(sm);
        });
        disposables.push(m.geometry);
      });
      const place = (src: THREE.Object3D, parent: THREE.Group, name: string, x: number, z: number, rotY = 0) => {
        const o = src.clone(true);
        o.name = name;
        o.position.set(x, 0, z);
        o.rotation.set(0, rotY, 0);
        parent.add(o);
        return o;
      };
      for (const p of placeholders) {
        // 套件零件先放進暫存群組，最後依材質合併（Q2：松山場站 79 → 16 次繪製呼叫）
        const kitGroup = new THREE.Group();
        kitGroup.name = `APT_${p.a.id}_Kit`;
        const tLen = 160;
        p.ap.remove(p.terminal);
        p.ap.remove(p.tower);
        // 套件空側朝本地 −X；航廈在左側（side = −1）時整組轉 180°
        const rot = p.side < 0 ? Math.PI : 0;
        const tx = p.termX + 10 * p.side;
        place(termS, kitGroup, `Collider_APT_${p.a.id}_Terminal`, tx, p.termZ, rot);
        // 空橋：沿航廈空側等距排列，伸向停機坪
        const gates = 3;
        for (let g = 0; g < gates; g++) {
          const zz = p.termZ - tLen / 2 + (tLen / (gates + 1)) * (g + 1);
          place(bridge, kitGroup, `APT_${p.a.id}_JetBridge_${g + 1}`, tx - 31 * p.side, zz, rot);
        }
        place(towerKit, kitGroup, `Collider_APT_${p.a.id}_Tower`, p.towerX, p.towerZ, rot);
        place(hangar, kitGroup, `Collider_APT_${p.a.id}_Hangar`, tx, p.termZ + tLen / 2 + 120, rot);
        p.ap.add(mergeByMaterial(kitGroup, disposables));
      }
      kit = gltf.scene;
      onKitLoaded?.(gltf.scene);
      applyKitEmissive();
    })
    .catch((err) => console.warn('[secondaryAirports] 機場套件載入失敗，保留簡化模型：', err));

  /** 下載一座機場的場站：場站檔不含貼圖，材質依名稱沿用共用套件 */
  const loadSite = (s: SiteLoad, now: number): void => {
    s.state = 'loading';
    s.tries++;
    createGltfLoader()
      .loadAsync(s.url)
      .then((gltf) => {
        if (disposed || !kit) return;
        const own = new Set<THREE.Material>();
        gltf.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const src = m.material as THREE.Material;
          const shared = kitMaterials.get(src.name);
          if (!shared) {
            console.warn(`[secondaryAirports] ${s.url} 的材質 ${src.name} 不在共用套件內`);
            disposables.push(src);
            return;
          }
          own.add(src);
          m.material = shared;
        });
        own.forEach((m) => m.dispose());
        if (!s.site.mount(gltf.scene, kit)) throw new Error('缺少場站節點');
        for (const o of s.placeholder) o.removeFromParent();
        s.state = 'ready';
      })
      .catch((err) => {
        if (disposed) return;
        console.warn(`[secondaryAirports] ${s.url} 載入失敗，保留簡化模型：`, err);
        s.state = s.tries < MAX_TRIES ? 'idle' : 'failed';
        s.retryAt = now + RETRY_S;
      });
  };

  return {
    group,
    update: (cam, t, dt) => {
      beaconMat.emissiveIntensity = 1.0 + Math.max(0, Math.sin(t * 3.0)) * 2.0;
      for (const s of sites.values()) {
        if (s.state === 'ready') s.site.update(cam, t, dt);
        else if (s.state === 'idle' && kit && t >= s.retryAt && s.site.distanceTo(cam) < SITE_LOAD_M) loadSite(s, t);
      }
    },
    setDetailDistance: (m) => sites.forEach((s) => s.site.setDetailDistance(m)),
    getStats: () => Object.fromEntries([...sites].map(([id, s]) => [id, { state: s.state, ...s.site.getStats() }])),
    setTimeOfDay: (mode) => {
      timeOfDay = mode;
      applyKitEmissive();
      lightMat.emissiveIntensity = mode === 'day' ? 1.5 : 3.6;
      glassMat.emissiveIntensity = mode === 'day' ? 0.06 : 1.1;
    },
    dispose: () => {
      disposed = true;
      sites.forEach((s) => s.site.dispose());
      disposables.forEach((d) => d.dispose());
    },
  };
}
