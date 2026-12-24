// 畫質分級（效能預算 v2，2026-12-19）：每幀負擔由此控管，資產內容上限見 tools/perf/budget.json。
// 「極致」為世界地圖計畫 D14 新增的分級：給效能足夠的電腦，不犧牲真實感與細膩度。
// 數值依據與實機驗證方式見 docs/perf-budget.md。

import type { PostFxSettings } from './postFx';
import type { FarShadowSettings } from './farShadow';
import type { VegetationSettings } from '../vegetation/vegetationSystem';
import type { SuburbSettings } from '../suburb/suburbSystem';
import type { LandmarkRange } from '../landmarks/landmarkSystem';
import type { RoadSettings } from '../roads/roadSystem';
import type { GreatBridgeSettings } from '../bridges/greatBridgeSystem';
import type { CliffSettings } from '../cliffs/cliffSystem';
import type { StreetSettings } from '../street/streetSystem';
import type { HarborSettings } from '../harbor/harborSystem';
import type { DamSettings } from '../dams/damSystem';
import type { EnergySettings } from '../energy/energySystem';
import type { SiteSettings } from '../power/siteSystem';
import type { FacilitySettings } from '../facility/facilitySystem';
import type { ZoneSettings } from '../zones/zoneSystem';
import type { PowerSettings } from '../power/powerSystem';
import type { IsleSettings } from '../isles/isleSystem';
import type { SatelliteRange } from '../terrainSatellite';
import type { CloudSettings } from '../clouds/cloudField';

export type QualityPreset = 'ultra' | 'high' | 'medium' | 'low';

export const QUALITY_PRESETS: readonly QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

export interface QualityProfile {
  /** 設定面板顯示名稱 */
  label: string;
  /** 太陽光是否投射陰影 */
  shadows: boolean;
  /** 陰影貼圖邊長（像素）；涵蓋飛機周圍約 390 m 見方 */
  shadowMapSize: number;
  /** 繪製解析度 = devicePixelRatio × pixelRatioScale，再以 pixelRatioCap 夾住 */
  pixelRatioScale: number;
  pixelRatioCap: number;
  /** S3 動態解析度：倍率下限（上限為 pixelRatioScale；兩者相同＝不調整）與 P95 幀時間目標（ms） */
  dynamicScaleMin: number;
  dynamicTargetP95Ms: number;
  /** 貼圖各向異性過濾倍數（受 GPU 上限夾住） */
  anisotropy: number;
  /** V3 地表近景細節：強度 0～1 與完全淡出距離（公尺） */
  terrainDetail: number;
  terrainDetailFarM: number;
  /** V7 後處理：多重取樣（0＝SMAA）、環境光遮蔽、泛光強度；低畫質在硬體繪製時改用 SMAA 輕量合成器（見 FlightEngine.effectivePostFx） */
  postFx: PostFxSettings;
  /** V7b 遠距陰影：涵蓋範圍與陰影圖解析度（低畫質關閉） */
  farShadow: FarShadowSettings;
  /** V4 植被：3D 近景距離、遠景面片距離與密度（低畫質只用遠景面片） */
  vegetation: VegetationSettings;
  /** 市郊房屋：細模距離、最遠距離、地面影子距離（低畫質只用貼圖盒子） */
  suburbs: SuburbSettings;
  /** V5 道路、鐵路、河川：巷道與小溪距離、主要道路與河川距離 */
  roads: RoadSettings;
  /** 防波堤與突堤的顯示距離、消波塊實體距離 */
  harbors: HarborSettings;
  /** 高壩與長壩的顯示距離；較小的壩與低堰依比例縮短 */
  dams: DamSettings;
  /** 輸電鐵塔與電力線 */
  power: PowerSettings;
  /** 太陽光電場與陸上風機 */
  energy: EnergySettings;
  /** 變電所與發電廠：平台與建物的顯示距離（設備為其四成），以及煙囪與大型廠房的顯示距離 */
  powerSites: SiteSettings;
  /** 主題島聚落的層級切換與顯示距離倍率 */
  isles: IsleSettings;
  /** 大型建物（工業區、學校、醫院等）的顯示距離（m） */
  facilities: FacilitySettings;
  /** 用地地面圖：每層邊長（像素）與最近一層的像素大小 */
  zones: ZoneSettings;
  /** 崖面突岩、落石與巨礫：顯示距離倍率 */
  cliffs: CliffSettings;
  /** 大型橋梁：各級細節的距離倍率 */
  greatBridges: GreatBridgeSettings;
  /** 市街的行道樹、停放車輛與招牌 */
  streets: StreetSettings;
  /** 衛星分塊影像載入／釋放距離（公尺）與開關（資源預算 R6；低畫質只用總覽影像） */
  satellite: SatelliteRange;
  /** 主機場近景細部（空橋、地勤車、車輛、標線、立面細部）顯示距離（公尺）；停放客機為其 1.6 倍 */
  airportDetailM: number;
  /** 各地地標：LOD0 顯示距離與隱藏距離（公尺，80 m 高的地標；越高越遠） */
  landmarks: LandmarkRange;
  /** V2 積雲：產生半徑與雲團數上限 */
  clouds: CloudSettings;
}

export const QUALITY_PROFILES: Readonly<Record<QualityPreset, QualityProfile>> = Object.freeze({
  // 極致：陰影 4096²（約 9.5 cm／像素）、原生解析度（上限 2）、各向異性 16×
  // S5（2026-12-20 Mac M4 實測）：原 1.25 倍超取樣在 Retina 為 2.5 倍像素比，座艙 12 fps；已有 4×MSAA，改原生解析度
  ultra: { label: '極致', shadows: true, shadowMapSize: 4096, pixelRatioScale: 1, pixelRatioCap: 2, dynamicScaleMin: 0.75, dynamicTargetP95Ms: 25, anisotropy: 16, terrainDetail: 1, terrainDetailFarM: 3500,
    postFx: { enabled: true, multisampling: 4, ao: 'full', bloom: 0.7 },
    farShadow: { enabled: true, extentM: 8000, mapSize: 4096 },
    vegetation: { enabled: true, nearM: 260, farM: 4500, density: 1 },
    suburbs: { enabled: true, nearM: 420, farM: 4500, shadowM: 1400 },
    roads: { enabled: true, nearM: 5000, farM: 14000, bridgesM: 6000, lampsM: 8000, trafficM: 3500 },
    harbors: { farM: 16000, armorM: 1000 },
    dams: { farM: 14000 },
    power: { farM: 9000 },
    energy: { farM: 22000 },
    powerSites: { farM: 9000, skylineM: 28000 },
    isles: { lod: 1.6, far: 1.3 },
    facilities: { farM: 12000, smallM: 6500 },
    zones: { sizePx: 1280, texelM: 0.35 },
    cliffs: { enabled: true, scale: 1.4 },
    greatBridges: { enabled: true, scale: 1.4 },
    streets: { enabled: true, scale: 1.4 },
    clouds: { enabled: true, radiusM: 42000, maxPuffs: 9000 },
    airportDetailM: 9000,
    landmarks: { lod0M: 5200, farM: 32000 },
    satellite: { loadM: 16000, releaseM: 20000, tiles: true } },
  // 高：陰影 2048²（v1 為 1024²）、原生解析度（上限 2）、各向異性 8×
  high: { label: '高', shadows: true, shadowMapSize: 2048, pixelRatioScale: 1, pixelRatioCap: 2, dynamicScaleMin: 0.75, dynamicTargetP95Ms: 20, anisotropy: 8, terrainDetail: 1, terrainDetailFarM: 2500,
    postFx: { enabled: true, multisampling: 4, ao: 'half', bloom: 0.6 },
    farShadow: { enabled: true, extentM: 6000, mapSize: 2048 },
    vegetation: { enabled: true, nearM: 200, farM: 3200, density: 1 },
    suburbs: { enabled: true, nearM: 300, farM: 3400, shadowM: 1000 },
    roads: { enabled: true, nearM: 3500, farM: 11000, bridgesM: 4500, lampsM: 6000, trafficM: 2600 },
    harbors: { farM: 13000, armorM: 750 },
    dams: { farM: 11000 },
    power: { farM: 7000 },
    energy: { farM: 17000 },
    powerSites: { farM: 8000, skylineM: 24000 },
    isles: { lod: 1, far: 1 },
    facilities: { farM: 9500, smallM: 5000 },
    zones: { sizePx: 1024, texelM: 0.4 },
    cliffs: { enabled: true, scale: 1 },
    greatBridges: { enabled: true, scale: 1 },
    streets: { enabled: true, scale: 1 },
    clouds: { enabled: true, radiusM: 34000, maxPuffs: 7000 },
    airportDetailM: 6500,
    landmarks: { lod0M: 3600, farM: 26000 },
    satellite: { loadM: 12000, releaseM: 16000, tiles: true } },
  medium: { label: '中', shadows: true, shadowMapSize: 1024, pixelRatioScale: 1, pixelRatioCap: 1.5, dynamicScaleMin: 1, dynamicTargetP95Ms: 18, anisotropy: 4, terrainDetail: 0.85, terrainDetailFarM: 1600,
    postFx: { enabled: true, multisampling: 0, ao: 'off', bloom: 0.5 },
    farShadow: { enabled: true, extentM: 4000, mapSize: 1024 },
    vegetation: { enabled: true, nearM: 130, farM: 2200, density: 0.75 },
    suburbs: { enabled: true, nearM: 200, farM: 2400, shadowM: 700 },
    roads: { enabled: true, nearM: 2000, farM: 8000, bridgesM: 3000, lampsM: 4000, trafficM: 1700 },
    harbors: { farM: 9000, armorM: 450 },
    dams: { farM: 8000 },
    power: { farM: 5000 },
    energy: { farM: 12000 },
    powerSites: { farM: 6000, skylineM: 18000 },
    isles: { lod: 0.6, far: 0.75 },
    facilities: { farM: 6500, smallM: 3400 },
    zones: { sizePx: 768, texelM: 0.5 },
    cliffs: { enabled: true, scale: 0.65 },
    greatBridges: { enabled: true, scale: 0.65 },
    streets: { enabled: true, scale: 0.65 },
    clouds: { enabled: true, radiusM: 24000, maxPuffs: 4500 },
    airportDetailM: 4000,
    landmarks: { lod0M: 2400, farM: 18000 },
    satellite: { loadM: 8000, releaseM: 11000, tiles: true } },
  low: { label: '低', shadows: false, shadowMapSize: 1024, pixelRatioScale: 1, pixelRatioCap: 1, dynamicScaleMin: 1, dynamicTargetP95Ms: 18, anisotropy: 2, terrainDetail: 0, terrainDetailFarM: 1000,
    postFx: { enabled: false, multisampling: 0, ao: 'off', bloom: 0 },
    farShadow: { enabled: false, extentM: 4000, mapSize: 1024 },
    vegetation: { enabled: true, nearM: 0, farM: 1400, density: 0.5 },
    suburbs: { enabled: true, nearM: 0, farM: 1500, shadowM: 0 },
    roads: { enabled: true, nearM: 0, farM: 5000, bridgesM: 1500, lampsM: 0, trafficM: 0 },
    harbors: { farM: 6000, armorM: 220 },
    dams: { farM: 5500 },
    power: { farM: 3000 },
    energy: { farM: 8000 },
    powerSites: { farM: 4000, skylineM: 12000 },
    isles: { lod: 0.35, far: 0.5 },
    facilities: { farM: 4000, smallM: 2000 },
    zones: { sizePx: 512, texelM: 0.7 },
    cliffs: { enabled: true, scale: 0.4 },
    greatBridges: { enabled: true, scale: 0.4 },
    streets: { enabled: true, scale: 0.4 },
    clouds: { enabled: true, radiusM: 16000, maxPuffs: 2500 },
    airportDetailM: 2500,
    landmarks: { lod0M: 1200, farM: 12000 },
    satellite: { loadM: 8000, releaseM: 11000, tiles: false } },
});

/**
 * 依畫質與螢幕像素比計算繪製像素比；軟體繪製固定 1。
 * scale 為 S3 動態解析度目前的倍率（省略＝畫質上限 pixelRatioScale），以上限後的最大像素比等比例縮放。
 */
export function resolvePixelRatio(quality: QualityPreset, devicePixelRatio: number, isSoftwareGl: boolean, scale?: number): number {
  if (isSoftwareGl) return 1;
  const p = QUALITY_PROFILES[quality];
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const max = Math.min(dpr * p.pixelRatioScale, p.pixelRatioCap);
  // 動態倍率相對於「已套上限」的最大值縮放，高像素比螢幕（例如 3 倍）被上限夾住時仍能降低（Codex #54 P2）
  return scale === undefined ? max : max * (scale / p.pixelRatioScale);
}
