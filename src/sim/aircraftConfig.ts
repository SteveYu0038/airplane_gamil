/**
 * 機型設定檔：所有機型數字集中於此，物理程式不寫死任何機型參數。
 *
 * 座標系：「根物件座標」= Blender 模型 Airbus_Airliner_Root 的本地座標（公尺），
 *   原點在地面（未壓縮主輪接地高度 y = 0）。x 向右、y 向上、z 向後（機頭朝 −Z），
 *   即 Blender (x, y, z) 經 glTF 匯出後的 (x, z, −y)。
 *
 * 數值來源分四類，於各欄位註解標示：
 *   【公開規格】Airbus A320 公開資料，需以 Airbus 官方文件驗證；
 *   【模型參考點】直接取自 Blender 模型 v07 的 Ref_* 參考點或物件位置；
 *   【幾何量測】由 Blender 模型（方案 B v09）網格量出（2026-11-24）；
 *   【調校】為手感與穩定性設定的工程估計值，非實測數據。
 */

export type Vec3Tuple = readonly [number, number, number];

export type ControlChannel = 'aileron' | 'elevator' | 'rudder' | null;

export interface AeroSurfaceConfig {
  id: string;
  /** 氣動中心（約 1/4 弦）在根物件座標的位置（m） */
  position: Vec3Tuple;
  /** 面積（m²） */
  area: number;
  /** 平均弦長（m），用於俯仰力矩 */
  chord: number;
  /** 用於升力斜率與誘導阻力的有效展弦比 */
  aspectRatio: number;
  /** 奧斯瓦爾效率 e */
  oswald: number;
  /** 1/4 弦後掠角（度） */
  sweepDeg: number;
  /** 安裝角（度，正值前緣向上） */
  incidenceDeg: number;
  /** 上反角（度，正值翼尖向上）；左翼與右翼各自設定 */
  dihedralDeg: number;
  /** 垂直翼面（法向量朝 +x） */
  vertical: boolean;
  /** 零升力攻角（度，彎度翼型為負值） */
  zeroLiftAlphaDeg: number;
  /** 正向失速有效攻角（度，以零升力線起算） */
  stallAlphaDeg: number;
  /** 負向失速有效攻角（度，以零升力線起算，負值） */
  negStallAlphaDeg: number;
  /** 翼型零升力俯仰力矩係數 Cm0（以本翼面面積與弦長為基準） */
  cm0: number;
  /** 翼型型阻係數 */
  cd0: number;
  /** 操縱面通道 */
  control: ControlChannel;
  /** 操縱面弦長比例（用於薄翼理論的操縱面效率 τ） */
  controlChordFraction: number;
  /** 操縱面佔本翼面翼展比例 */
  controlSpanFraction: number;
  /** 本翼面的操縱面偏角正負號（副翼左右相反） */
  controlSign: 1 | -1;
  /** 襟翼佔本翼面翼展比例（0 = 無襟翼） */
  flapSpanFraction: number;
  /** 是否受地面效應影響 */
  groundEffect: boolean;
  /** 是否受主翼下洗影響（水平尾翼） */
  inDownwash: boolean;
  /** 是否為主翼（失速判定、擾流板、下洗計算） */
  isWing: boolean;
}

export interface ContactPointConfig {
  id: string;
  kind: 'nose' | 'main' | 'belly' | 'structure' | 'tail';
  /** 輪胎底部（未壓縮）或結構接觸點，根物件座標（m） */
  position: Vec3Tuple;
  /** 彈簧剛度（N/m） */
  stiffness: number;
  /** 阻尼（N·s/m） */
  damping: number;
  /** 最大行程（m） */
  travel: number;
  /** 是否有煞車 */
  braked: boolean;
  /** 是否可轉向 */
  steerable: boolean;
}

export interface EngineConfig {
  id: string;
  /** 推力作用點，根物件座標（m） */
  position: Vec3Tuple;
  /** 海平面靜推力（N）【公開規格，需驗證】 */
  maxStaticThrust: number;
}

export interface FlapSettingConfig {
  label: string;
  /** 襟翼偏角（度），同時用於動畫 */
  flapDeg: number;
  /** 前緣縫翼帶來的失速攻角增量（度）【調校】 */
  slatStallBonusDeg: number;
  /** 額外型阻（以參考翼面積為基準）【調校】 */
  cd0Penalty: number;
  /** 最大正負載因數（g） */
  maxLoadFactor: number;
  /** 此組態限速（kt，IAS）：襟翼收起為 VMO，其餘為 VFE */
  maxSpeedKt: number;
}

export interface AircraftConfig {
  name: string;
  /** 質量（kg） */
  mass: number;
  /** 重心位置，根物件座標（m） */
  cg: Vec3Tuple;
  /** 機體主慣性矩（kg·m²），依根物件座標軸：x = 俯仰、y = 偏航、z = 滾轉 */
  inertia: Vec3Tuple;
  reference: {
    /** 參考翼面積（m²） */
    wingArea: number;
    /** 參考翼展（m） */
    span: number;
    /** 平均氣動弦（m） */
    mac: number;
  };
  /** 機身型阻係數（以參考翼面積為基準，作用於重心） */
  fuselageCd0: number;
  /** 機身俯仰不穩定導數 Cmα（每弧度，以 S·MAC 為基準）【調校】 */
  fuselageCmAlpha: number;
  /** 機身偏航不穩定導數 Cnβ（每弧度，以 S·b 為基準，負值為不穩定）【調校】 */
  fuselageCnBeta: number;
  /** 起落架放下時的額外型阻 */
  gearCd0: number;
  surfaces: AeroSurfaceConfig[];
  contacts: ContactPointConfig[];
  engines: EngineConfig[];
  engine: {
    /** 慢車推力占最大推力比例【調校】 */
    idleFraction: number;
    /** 加速一階延遲時間常數（s）【調校】 */
    spoolUpTau: number;
    /** 減速一階延遲時間常數（s）【調校】 */
    spoolDownTau: number;
    /** 推力隨密度比的冪次 T ∝ σ^n【調校】 */
    densityExponent: number;
    /** 推力隨馬赫數線性下降係數 T ∝ (1 − k·M)【調校】 */
    machLapse: number;
    /** 反推力裝置展開或收回時間（s）【調校，需驗證】 */
    reverserDeployTime: number;
    /** 最大反推時的引擎輸出（0..1，相當於油門比例）【調校】 */
    reverseMaxOutput: number;
    /** 反推效率：最大反推時向後淨推力占同輸出正推力的比例【調校，需驗證】 */
    reverseEfficiency: number;
  };
  flapSettings: FlapSettingConfig[];
  controls: {
    /** 最大偏角（度）：[正向, 負向絕對值]【公開規格或調校，需驗證】 */
    elevatorMaxDeg: readonly [number, number];
    aileronMaxDeg: number;
    rudderMaxDeg: number;
    /** 致動器最大角速度（度/秒）【調校】 */
    actuatorRateDegPerSec: number;
    /** 鼻輪轉向：低速最大角（度）與高速最大角（度）【需驗證】 */
    noseSteerLowSpeedDeg: number;
    noseSteerHighSpeedDeg: number;
  };
  ground: {
    /** 滾動阻力係數：鋪面、草地【調校】 */
    rollingPaved: number;
    rollingGrass: number;
    /** 最大煞車摩擦係數【調校】 */
    brakeFriction: number;
    /** 側向抓地摩擦係數【調校】 */
    lateralFriction: number;
    /** 主輪觸地導致起落架損毀的下沉率（m/s）【調校】 */
    crashSinkRate: number;
    /** 視為重落地的下沉率（m/s）：600 fpm ≈ 3.05 m/s【需驗證】 */
    hardLandingSinkRate: number;
  };
  autobrake: {
    /** LO、MED 目標減速度（m/s²）【公開資料常見值，需驗證】 */
    decelLo: number;
    decelMed: number;
    /** 地面擾流板展開後到開始煞車的延遲（s）【公開資料常見值，需驗證】 */
    delayLo: number;
    delayMed: number;
  };
  /** 起落架收放時間（s） */
  gearCycleTime: number;
  /** 渲染用：根節點到放下起落架輪底的高度（m，輪底在根節點下方為正）【模型參考點】 */
  gearHeight: number;
  /** 渲染用：根節點到收起起落架時最低機身點的高度（m，在根節點上方為負）【幾何量測】 */
  bellyHeight: number;
  /** 駕駛眼位（根物件座標，m）：左座機長 Ref_Pilot_Eye【模型參考點】 */
  pilotEye: Vec3Tuple;
}

const deg = (d: number) => (d * Math.PI) / 180;

/**
 * 以 Roskam 無因次迴轉半徑法估算主慣性矩（雙發噴射運輸機典型值，需驗證）。
 * Ixx（滾轉）= m (b·Rx/2)²、Iyy（俯仰）= m (L·Ry/2)²、Izz（偏航）= m (((b+L)/2)·Rz/2)²
 */
function estimateInertia(mass: number, span: number, length: number): Vec3Tuple {
  const rx = 0.25;
  const ry = 0.38;
  const rz = 0.46;
  const roll = mass * Math.pow((span * rx) / 2, 2);
  const pitch = mass * Math.pow((length * ry) / 2, 2);
  const yaw = mass * Math.pow((((span + length) / 2) * rz) / 2, 2);
  // 根物件座標：x = 俯仰軸、y = 偏航軸、z = 滾轉軸
  return [pitch, yaw, roll];
}

const A320_MASS = 64000; // 【調校】中等起飛重量；A320 最大起飛重量約 78,000 kg【公開規格，需驗證】
const A320_SPAN = 35.8; // 【公開規格，需驗證】；方案 B 模型翼展 35.80 m【模型參考點】
const A320_LENGTH = 37.57; // 【公開規格，需驗證】

/** 主翼共通參數（左右各分內段與外段） */
const WING_BASE = {
  aspectRatio: 10.45, // 35.8² / 122.6【由公開規格計算】
  oswald: 0.8,
  sweepDeg: 25,
  incidenceDeg: 2.5,
  vertical: false,
  zeroLiftAlphaDeg: -3,
  stallAlphaDeg: 18, // 以零升力線起算，約等於幾何攻角 15°【調校】
  negStallAlphaDeg: -14,
  cm0: -0.05,
  cd0: 0.008,
  controlChordFraction: 0.25,
  groundEffect: true,
  inDownwash: false,
  isWing: true,
} as const;

const TAIL_BASE = {
  aspectRatio: 5.0,
  oswald: 0.8,
  sweepDeg: 29,
  vertical: false,
  zeroLiftAlphaDeg: 0,
  stallAlphaDeg: 16,
  negStallAlphaDeg: -16,
  cm0: 0,
  cd0: 0.008,
  control: 'elevator' as const,
  controlChordFraction: 0.3,
  controlSpanFraction: 1,
  controlSign: 1 as const,
  flapSpanFraction: 0,
  groundEffect: false,
  inDownwash: true,
  isWing: false,
};

/**
 * 幾何依 Blender 模型方案 B v09（Airbus_A320neo_B_v09.blend）參考點換算。
 * 主翼各段氣動中心：展向位置取自模型（內段約翼根至轉折處中點、外段約轉折至翼尖中點），
 * 前後位置保留階段 1 調校後相對重心的關係（主翼平均氣動中心在重心前約 0.34 m），
 * 以維持已驗證的俯仰穩定性；尾翼位置直接取自模型。
 */
export const A320_CONFIG: AircraftConfig = {
  name: 'Airbus A320（半擬真）',
  mass: A320_MASS,
  cg: [0, 3.71, 1.031], // Ref_CG：25% MAC（模型 MAC 3.83 m）【模型參考點】
  inertia: estimateInertia(A320_MASS, A320_SPAN, A320_LENGTH),
  reference: {
    wingArea: 122.6, // 【公開規格，需驗證】
    span: A320_SPAN,
    mac: 4.29, // 改用公開資料常見值約 4.29 m（模型量測 MAC 3.83 m，差異可能來自定義方式，需驗證）
  },
  fuselageCd0: 0.009,
  fuselageCmAlpha: 1.0,
  fuselageCnBeta: -0.08,
  gearCd0: 0.022,
  surfaces: [
    {
      ...WING_BASE,
      id: 'wing_inner_L',
      position: [-3.9, 2.9, -0.55],
      area: 27.0,
      chord: 5.5,
      dihedralDeg: 5,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...WING_BASE,
      id: 'wing_inner_R',
      position: [3.9, 2.9, -0.55],
      area: 27.0,
      chord: 5.5,
      dihedralDeg: 5,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...WING_BASE,
      id: 'wing_outer_L',
      position: [-11.6, 3.55, 1.66],
      area: 34.3,
      chord: 3.3,
      dihedralDeg: 5,
      control: 'aileron',
      controlSpanFraction: 0.45,
      controlSign: 1,
      flapSpanFraction: 0.55,
    },
    {
      ...WING_BASE,
      id: 'wing_outer_R',
      position: [11.6, 3.55, 1.66],
      area: 34.3,
      chord: 3.3,
      dihedralDeg: 5,
      control: 'aileron',
      controlSpanFraction: 0.45,
      controlSign: -1,
      flapSpanFraction: 0.55,
    },
    {
      ...TAIL_BASE,
      id: 'htail_L',
      position: [-3.0, 4.8, 15.2], // 由 Airbus_Stabilizer_L 外形與升降舵鉸鏈估算【幾何量測】
      area: 15.5, // 左右合計約 31 m²【公開規格，需驗證】
      chord: 2.5,
      incidenceDeg: 0, // 依模型尾力臂重新配平（階段 1 為 −1.5°）【調校】
      dihedralDeg: 6,
    },
    {
      ...TAIL_BASE,
      id: 'htail_R',
      position: [3.0, 4.8, 15.2],
      area: 15.5,
      chord: 2.5,
      incidenceDeg: 0,
      dihedralDeg: 6,
    },
    {
      id: 'vtail',
      position: [0, 8.3, 13.55], // 由 Airbus_Vertical_Tail 外形與方向舵鉸鏈估算【幾何量測】
      area: 21.5, // 【公開規格，需驗證】
      chord: 4.2,
      aspectRatio: 2.7, // 含機身與水平尾翼的端板效應【調校】
      oswald: 0.8,
      sweepDeg: 34,
      incidenceDeg: 0,
      dihedralDeg: 0,
      vertical: true,
      zeroLiftAlphaDeg: 0,
      stallAlphaDeg: 20,
      negStallAlphaDeg: -20,
      cm0: 0,
      cd0: 0.008,
      control: 'rudder',
      controlChordFraction: 0.3,
      controlSpanFraction: 1,
      controlSign: 1,
      flapSpanFraction: 0,
      groundEffect: false,
      inDownwash: false,
      isWing: false,
    },
  ],
  contacts: [
    // 輪胎接地點：Ref_Wheel_Nose / Ref_Wheel_Main_L / Ref_Wheel_Main_R（未壓縮）【模型參考點】
    // 剛度：主輪靜態壓縮約 0.11 m、鼻輪約 0.08 m（鼻輪承重 8%，取自 Ref_CG 註記）；
    // 因模型引擎短艙離地僅 0.31 m，避震取較硬設定以保留擦地裕度【調校】
    { id: 'gear_nose', kind: 'nose', position: [0, 0, -12.6], stiffness: 6.0e5, damping: 8.0e4, travel: 0.4, braked: false, steerable: true },
    { id: 'gear_main_L', kind: 'main', position: [-4.056, 0.019, 2.216], stiffness: 2.6e6, damping: 3.0e5, travel: 0.4, braked: true, steerable: false },
    { id: 'gear_main_R', kind: 'main', position: [4.056, 0.019, 2.216], stiffness: 2.6e6, damping: 3.0e5, travel: 0.4, braked: true, steerable: false },
    // 機腹：前機身下緣與機腹整流罩最低點【幾何量測】
    { id: 'belly_front', kind: 'belly', position: [0, 1.71, -12], stiffness: 2.0e6, damping: 4.0e5, travel: 0.3, braked: false, steerable: false },
    { id: 'belly_rear', kind: 'belly', position: [0, 1.45, 3.0], stiffness: 2.0e6, damping: 4.0e5, travel: 0.3, braked: false, steerable: false },
    // 機尾觸地點：Ref_Tail_Strike（以主輪為支點抬頭 15.7° 觸地）與尾錐下緣【模型參考點 + 幾何量測】
    { id: 'tail_aft_fuselage', kind: 'tail', position: [0, 2.844, 12.364], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'tail_cone', kind: 'tail', position: [0, 3.86, 16.0], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    // 引擎短艙下緣：模型量得離地 0.31 m（起落架未壓縮）【幾何量測，實機離地高度需驗證】
    { id: 'engine_pod_L', kind: 'structure', position: [-6.06, 0.31, -1.93], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'engine_pod_R', kind: 'structure', position: [6.06, 0.31, -1.93], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    // 翼尖下緣、機鼻與機頂【幾何量測】
    { id: 'wingtip_L', kind: 'structure', position: [-16.8, 4.18, 6.1], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'wingtip_R', kind: 'structure', position: [16.8, 4.18, 6.1], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'nose_cone', kind: 'structure', position: [0, 3.2, -17.45], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'roof', kind: 'structure', position: [0, 5.7, -8], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
  ],
  engines: [
    // 推力作用點：Ref_Thrust_L / Ref_Thrust_R【模型參考點】；推力約 120 kN 級【公開規格，需驗證】
    { id: 'engine_L', position: [-6.011, 1.662, 2.442], maxStaticThrust: 120000 },
    { id: 'engine_R', position: [6.011, 1.662, 2.442], maxStaticThrust: 120000 },
  ],
  engine: {
    idleFraction: 0.035,
    spoolUpTau: 1.95,
    spoolDownTau: 2.25,
    densityExponent: 0.8,
    machLapse: 0.45,
    reverserDeployTime: 2.0,
    reverseMaxOutput: 0.7,
    reverseEfficiency: 0.35,
  },
  flapSettings: [
    // 限速：VMO 350 kt、VFE CONF1 230 / CONF2 200 / FULL 177 kt【公開資料常見數值，需以 FCOM 驗證】
    { label: '0', flapDeg: 0, slatStallBonusDeg: 0, cd0Penalty: 0, maxLoadFactor: 2.5, maxSpeedKt: 350 },
    { label: '1', flapDeg: 12, slatStallBonusDeg: 4, cd0Penalty: 0.012, maxLoadFactor: 2.0, maxSpeedKt: 230 },
    { label: '2', flapDeg: 24, slatStallBonusDeg: 4, cd0Penalty: 0.03, maxLoadFactor: 2.0, maxSpeedKt: 200 },
    { label: 'FULL', flapDeg: 38, slatStallBonusDeg: 4, cd0Penalty: 0.06, maxLoadFactor: 2.0, maxSpeedKt: 177 },
  ],
  controls: {
    elevatorMaxDeg: [17, 30], // 下偏 17°、上偏 30°【需驗證】
    aileronMaxDeg: 25, // 【需驗證】
    rudderMaxDeg: 25, // 【需驗證】
    actuatorRateDegPerSec: 45,
    noseSteerLowSpeedDeg: 60,
    noseSteerHighSpeedDeg: 6,
  },
  ground: {
    rollingPaved: 0.015,
    rollingGrass: 0.085,
    brakeFriction: 0.45,
    lateralFriction: 0.7,
    crashSinkRate: 5.0,
    hardLandingSinkRate: 3.05,
  },
  // 自動煞車：LO 約 1.7 m/s²、MED 約 3 m/s²，延遲 4 s／2 s；MAX 為中止起飛用的全力煞車【需以 FCOM 驗證】
  autobrake: {
    decelLo: 1.7,
    decelMed: 3.0,
    delayLo: 4,
    delayMed: 2,
  },
  gearCycleTime: 3.2,
  gearHeight: 0,
  bellyHeight: -1.45,
  pilotEye: [-0.55, 4.68, -13.83],
};

const RJ90_MASS = 38000;
const RJ90_SPAN = 28.7;
const RJ90_LENGTH = 33.0;

const RJ90_WING_BASE = {
  aspectRatio: 8.9,
  oswald: 0.81,
  sweepDeg: 24,
  incidenceDeg: 2.5,
  vertical: false,
  zeroLiftAlphaDeg: -3,
  stallAlphaDeg: 18,
  negStallAlphaDeg: -14,
  cm0: -0.048,
  cd0: 0.008,
  controlChordFraction: 0.25,
  groundEffect: true,
  inDownwash: false,
  isWing: true,
} as const;

const RJ90_TAIL_BASE = {
  aspectRatio: 4.8,
  oswald: 0.8,
  sweepDeg: 28,
  vertical: false,
  zeroLiftAlphaDeg: 0,
  stallAlphaDeg: 16,
  negStallAlphaDeg: -16,
  cm0: 0,
  cd0: 0.008,
  control: 'elevator' as const,
  controlChordFraction: 0.3,
  controlSpanFraction: 1,
  controlSign: 1 as const,
  flapSpanFraction: 0,
  groundEffect: false,
  inDownwash: true,
  isWing: false,
};

/** 區域支線噴射機 RJ-90：較輕盈靈敏的中小型雙發噴射客機 */
export const REGIONAL_JET_CONFIG: AircraftConfig = {
  name: '區域支線噴射機 RJ-90',
  mass: RJ90_MASS,
  cg: [0, 3.1, 0.85],
  inertia: estimateInertia(RJ90_MASS, RJ90_SPAN, RJ90_LENGTH),
  reference: {
    wingArea: 92.5,
    span: RJ90_SPAN,
    mac: 3.5,
  },
  fuselageCd0: 0.009,
  fuselageCmAlpha: 0.95,
  fuselageCnBeta: -0.075,
  gearCd0: 0.021,
  surfaces: [
    {
      ...RJ90_WING_BASE,
      id: 'wing_inner_L',
      position: [-3.12, 2.45, -0.415],
      area: 20.4,
      chord: 4.4,
      dihedralDeg: 5,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...RJ90_WING_BASE,
      id: 'wing_inner_R',
      position: [3.12, 2.45, -0.415],
      area: 20.4,
      chord: 4.4,
      dihedralDeg: 5,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...RJ90_WING_BASE,
      id: 'wing_outer_L',
      position: [-9.28, 2.97, 1.353],
      area: 25.9,
      chord: 2.65,
      dihedralDeg: 5,
      control: 'aileron',
      controlSpanFraction: 0.45,
      controlSign: 1,
      flapSpanFraction: 0.55,
    },
    {
      ...RJ90_WING_BASE,
      id: 'wing_outer_R',
      position: [9.28, 2.97, 1.353],
      area: 25.9,
      chord: 2.65,
      dihedralDeg: 5,
      control: 'aileron',
      controlSpanFraction: 0.45,
      controlSign: -1,
      flapSpanFraction: 0.55,
    },
    {
      ...RJ90_TAIL_BASE,
      id: 'htail_L',
      position: [-2.4, 4.2, 12.18],
      area: 11.6,
      chord: 2.0,
      incidenceDeg: 0,
      dihedralDeg: 5,
    },
    {
      ...RJ90_TAIL_BASE,
      id: 'htail_R',
      position: [2.4, 4.2, 12.18],
      area: 11.6,
      chord: 2.0,
      incidenceDeg: 0,
      dihedralDeg: 5,
    },
    {
      id: 'vtail',
      position: [0, 6.77, 10.86],
      area: 16.1,
      chord: 3.4,
      aspectRatio: 2.6,
      oswald: 0.8,
      sweepDeg: 33,
      incidenceDeg: 0,
      dihedralDeg: 0,
      vertical: true,
      zeroLiftAlphaDeg: 0,
      stallAlphaDeg: 20,
      negStallAlphaDeg: -20,
      cm0: 0,
      cd0: 0.008,
      control: 'rudder',
      controlChordFraction: 0.3,
      controlSpanFraction: 1,
      controlSign: 1,
      flapSpanFraction: 0,
      groundEffect: false,
      inDownwash: false,
      isWing: false,
    },
  ],
  contacts: [
    { id: 'gear_nose', kind: 'nose', position: [0, 0, -10.2], stiffness: 3.8e5, damping: 5.0e4, travel: 0.35, braked: false, steerable: true },
    { id: 'gear_main_L', kind: 'main', position: [-3.25, 0.015, 1.8], stiffness: 1.6e6, damping: 1.9e5, travel: 0.35, braked: true, steerable: false },
    { id: 'gear_main_R', kind: 'main', position: [3.25, 0.015, 1.8], stiffness: 1.6e6, damping: 1.9e5, travel: 0.35, braked: true, steerable: false },
    { id: 'belly_front', kind: 'belly', position: [0, 1.4, -9.6], stiffness: 1.4e6, damping: 2.8e5, travel: 0.25, braked: false, steerable: false },
    { id: 'belly_rear', kind: 'belly', position: [0, 1.2, 2.4], stiffness: 1.4e6, damping: 2.8e5, travel: 0.25, braked: false, steerable: false },
    { id: 'tail_aft_fuselage', kind: 'tail', position: [0, 2.35, 10.0], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
    { id: 'tail_cone', kind: 'tail', position: [0, 3.2, 13.0], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
    { id: 'engine_pod_L', kind: 'structure', position: [-4.6, 0.35, -1.5], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
    { id: 'engine_pod_R', kind: 'structure', position: [4.6, 0.35, -1.5], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
    { id: 'wingtip_L', kind: 'structure', position: [-13.5, 3.4, 4.9], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
    { id: 'wingtip_R', kind: 'structure', position: [13.5, 3.4, 4.9], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
    { id: 'nose_cone', kind: 'structure', position: [0, 2.6, -14.2], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
    { id: 'roof', kind: 'structure', position: [0, 4.6, -6.4], stiffness: 1.4e6, damping: 2.8e5, travel: 0.2, braked: false, steerable: false },
  ],
  engines: [
    { id: 'engine_L', position: [-4.6, 1.4, 1.8], maxStaticThrust: 78000 },
    { id: 'engine_R', position: [4.6, 1.4, 1.8], maxStaticThrust: 78000 },
  ],
  engine: {
    idleFraction: 0.035,
    spoolUpTau: 1.55,
    spoolDownTau: 1.8,
    densityExponent: 0.8,
    machLapse: 0.45,
    reverserDeployTime: 1.8,
    reverseMaxOutput: 0.7,
    reverseEfficiency: 0.35,
  },
  flapSettings: [
    { label: '0', flapDeg: 0, slatStallBonusDeg: 0, cd0Penalty: 0, maxLoadFactor: 2.5, maxSpeedKt: 320 },
    { label: '1', flapDeg: 12, slatStallBonusDeg: 4, cd0Penalty: 0.012, maxLoadFactor: 2.0, maxSpeedKt: 220 },
    { label: '2', flapDeg: 24, slatStallBonusDeg: 4, cd0Penalty: 0.03, maxLoadFactor: 2.0, maxSpeedKt: 190 },
    { label: 'FULL', flapDeg: 38, slatStallBonusDeg: 4, cd0Penalty: 0.06, maxLoadFactor: 2.0, maxSpeedKt: 165 },
  ],
  controls: {
    elevatorMaxDeg: [18, 30],
    aileronMaxDeg: 26,
    rudderMaxDeg: 25,
    actuatorRateDegPerSec: 48,
    noseSteerLowSpeedDeg: 60,
    noseSteerHighSpeedDeg: 6,
  },
  ground: {
    rollingPaved: 0.015,
    rollingGrass: 0.085,
    brakeFriction: 0.46,
    lateralFriction: 0.72,
    crashSinkRate: 5.0,
    hardLandingSinkRate: 3.05,
  },
  autobrake: {
    decelLo: 1.7,
    decelMed: 3.0,
    delayLo: 3.5,
    delayMed: 1.8,
  },
  gearCycleTime: 2.8,
  gearHeight: 0,
  bellyHeight: -1.2,
  pilotEye: [-0.45, 3.9, -11.4],
};

const DA62_MASS = 5200;
const DA62_SPAN = 16.2;
const DA62_LENGTH = 13.4;

const DA62_WING_BASE = {
  aspectRatio: 9.2,
  oswald: 0.82,
  sweepDeg: 4,
  incidenceDeg: 2.5,
  vertical: false,
  zeroLiftAlphaDeg: -3,
  stallAlphaDeg: 18,
  negStallAlphaDeg: -14,
  cm0: -0.04,
  cd0: 0.008,
  controlChordFraction: 0.25,
  groundEffect: true,
  inDownwash: false,
  isWing: true,
} as const;

/** 雙發螺旋槳教練機 DA-62：低速進場、適合起落訓練與入門降落 */
export const LIGHT_TRAINER_CONFIG: AircraftConfig = {
  name: '雙發螺旋槳教練機 DA-62',
  mass: DA62_MASS,
  cg: [0, 1.48, 0.25],
  inertia: estimateInertia(DA62_MASS, DA62_SPAN, DA62_LENGTH),
  reference: {
    wingArea: 28.5,
    span: DA62_SPAN,
    mac: 1.85,
  },
  fuselageCd0: 0.011,
  fuselageCmAlpha: 0.7,
  fuselageCnBeta: -0.05,
  gearCd0: 0.018,
  surfaces: [
    {
      ...DA62_WING_BASE,
      id: 'wing_inner_L',
      position: [-2.2, 1.2, -0.1],
      area: 7.25,
      chord: 2.05,
      dihedralDeg: 4,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...DA62_WING_BASE,
      id: 'wing_inner_R',
      position: [2.2, 1.2, -0.1],
      area: 7.25,
      chord: 2.05,
      dihedralDeg: 4,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...DA62_WING_BASE,
      id: 'wing_outer_L',
      position: [-5.6, 1.45, 0.2],
      area: 7.0,
      chord: 1.55,
      dihedralDeg: 4,
      control: 'aileron',
      controlSpanFraction: 0.55,
      controlSign: 1,
      flapSpanFraction: 0.45,
    },
    {
      ...DA62_WING_BASE,
      id: 'wing_outer_R',
      position: [5.6, 1.45, 0.2],
      area: 7.0,
      chord: 1.55,
      dihedralDeg: 4,
      control: 'aileron',
      controlSpanFraction: 0.55,
      controlSign: -1,
      flapSpanFraction: 0.45,
    },
    {
      aspectRatio: 4.8,
      oswald: 0.8,
      sweepDeg: 8,
      incidenceDeg: 0,
      dihedralDeg: 2,
      vertical: false,
      zeroLiftAlphaDeg: 0,
      stallAlphaDeg: 16,
      negStallAlphaDeg: -16,
      cm0: 0,
      cd0: 0.008,
      control: 'elevator',
      controlChordFraction: 0.3,
      controlSpanFraction: 1,
      controlSign: 1,
      flapSpanFraction: 0,
      groundEffect: false,
      inDownwash: true,
      isWing: false,
      id: 'htail_L',
      position: [-1.5, 1.8, 6.2],
      area: 3.6,
      chord: 1.2,
    },
    {
      aspectRatio: 4.8,
      oswald: 0.8,
      sweepDeg: 8,
      incidenceDeg: 0,
      dihedralDeg: 2,
      vertical: false,
      zeroLiftAlphaDeg: 0,
      stallAlphaDeg: 16,
      negStallAlphaDeg: -16,
      cm0: 0,
      cd0: 0.008,
      control: 'elevator',
      controlChordFraction: 0.3,
      controlSpanFraction: 1,
      controlSign: 1,
      flapSpanFraction: 0,
      groundEffect: false,
      inDownwash: true,
      isWing: false,
      id: 'htail_R',
      position: [1.5, 1.8, 6.2],
      area: 3.6,
      chord: 1.2,
    },
    {
      id: 'vtail',
      position: [0, 2.7, 5.9],
      area: 4.5,
      chord: 1.5,
      aspectRatio: 2.4,
      oswald: 0.8,
      sweepDeg: 22,
      incidenceDeg: 0,
      dihedralDeg: 0,
      vertical: true,
      zeroLiftAlphaDeg: 0,
      stallAlphaDeg: 20,
      negStallAlphaDeg: -20,
      cm0: 0,
      cd0: 0.008,
      control: 'rudder',
      controlChordFraction: 0.3,
      controlSpanFraction: 1,
      controlSign: 1,
      flapSpanFraction: 0,
      groundEffect: false,
      inDownwash: false,
      isWing: false,
    },
  ],
  contacts: [
    { id: 'gear_nose', kind: 'nose', position: [0, 0, -4.4], stiffness: 5.0e4, damping: 7.0e3, travel: 0.25, braked: false, steerable: true },
    { id: 'gear_main_L', kind: 'main', position: [-2.1, 0.01, 0.85], stiffness: 2.2e5, damping: 2.8e4, travel: 0.25, braked: true, steerable: false },
    { id: 'gear_main_R', kind: 'main', position: [2.1, 0.01, 0.85], stiffness: 2.2e5, damping: 2.8e4, travel: 0.25, braked: true, steerable: false },
    { id: 'belly_front', kind: 'belly', position: [0, 0.78, -4.2], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'belly_rear', kind: 'belly', position: [0, 0.74, 1.2], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'tail_aft_fuselage', kind: 'tail', position: [0, 1.15, 4.8], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'tail_cone', kind: 'tail', position: [0, 1.35, 6.4], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'engine_pod_L', kind: 'structure', position: [-2.2, 0.68, -1.6], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'engine_pod_R', kind: 'structure', position: [2.2, 0.68, -1.6], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'wingtip_L', kind: 'structure', position: [-8.1, 1.65, 0.35], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'wingtip_R', kind: 'structure', position: [8.1, 1.65, 0.35], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'nose_cone', kind: 'structure', position: [0, 1.35, -6.5], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
    { id: 'roof', kind: 'structure', position: [0, 2.35, -1.5], stiffness: 4.0e5, damping: 6.0e4, travel: 0.15, braked: false, steerable: false },
  ],
  engines: [
    { id: 'engine_L', position: [-2.2, 1.35, -1.6], maxStaticThrust: 9800 },
    { id: 'engine_R', position: [2.2, 1.35, -1.6], maxStaticThrust: 9800 },
  ],
  engine: {
    idleFraction: 0.04,
    spoolUpTau: 0.65,
    spoolDownTau: 0.8,
    densityExponent: 0.9,
    machLapse: 0.35,
    reverserDeployTime: 1.0,
    reverseMaxOutput: 0.35,
    reverseEfficiency: 0.25,
  },
  flapSettings: [
    { label: '0', flapDeg: 0, slatStallBonusDeg: 0, cd0Penalty: 0, maxLoadFactor: 3.2, maxSpeedKt: 210 },
    { label: '1', flapDeg: 12, slatStallBonusDeg: 3, cd0Penalty: 0.012, maxLoadFactor: 2.4, maxSpeedKt: 150 },
    { label: '2', flapDeg: 24, slatStallBonusDeg: 3, cd0Penalty: 0.028, maxLoadFactor: 2.2, maxSpeedKt: 130 },
    { label: 'FULL', flapDeg: 36, slatStallBonusDeg: 3, cd0Penalty: 0.055, maxLoadFactor: 2.0, maxSpeedKt: 115 },
  ],
  controls: {
    elevatorMaxDeg: [18, 28],
    aileronMaxDeg: 25,
    rudderMaxDeg: 26,
    actuatorRateDegPerSec: 55,
    noseSteerLowSpeedDeg: 48,
    noseSteerHighSpeedDeg: 8,
  },
  ground: {
    rollingPaved: 0.018,
    rollingGrass: 0.08,
    brakeFriction: 0.5,
    lateralFriction: 0.75,
    crashSinkRate: 5.5,
    hardLandingSinkRate: 3.2,
  },
  autobrake: {
    decelLo: 1.5,
    decelMed: 2.7,
    delayLo: 3,
    delayMed: 1.5,
  },
  gearCycleTime: 2.4,
  gearHeight: 0,
  bellyHeight: -0.75,
  pilotEye: [-0.35, 2.05, -2.4],
};

const A350_MASS = 240000;
const A350_SPAN = 64.75;
const A350_LENGTH = 73.79;

/**
 * 晨星航空（虛構）Airbus A350-1000（public/models/airbus_a350_1000.glb）：
 * 起落架／推力／重心／視點依 GLB Ref_* 參考點量測；aft fuselage 接觸點適度調高以確保
 * 起飛抬輪與進場平飄保有約 9.6° 安全仰角裕度。
 */
export const A350_1000_CONFIG: AircraftConfig = {
  name: 'Airbus A350-1000（晨星航空）',
  mass: A350_MASS,
  cg: [0, 4.9, -1.5], // Ref_CG
  // 雙發翼吊長程廣體機主要質量集中於中央翼盒與翼下引擎，俯仰迴轉半徑較一般估算略小（ry ≈ 0.31）
  inertia: [
    A350_MASS * Math.pow((A350_LENGTH * 0.31) / 2, 2),
    A350_MASS * Math.pow((((A350_SPAN + A350_LENGTH) / 2) * 0.4) / 2, 2),
    A350_MASS * Math.pow((A350_SPAN * 0.24) / 2, 2),
  ],
  reference: {
    wingArea: 464.3,
    span: A350_SPAN,
    mac: 7.5,
  },
  fuselageCd0: 0.0085,
  fuselageCmAlpha: 1.0,
  fuselageCnBeta: -0.08,
  gearCd0: 0.022,
  surfaces: [
    {
      ...WING_BASE,
      aspectRatio: 9.6,
      oswald: 0.84,
      id: 'wing_inner_L',
      position: [-7.2, 3.6, -4.5],
      area: 102,
      chord: 9.8,
      dihedralDeg: 5.5,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...WING_BASE,
      aspectRatio: 9.6,
      oswald: 0.84,
      id: 'wing_inner_R',
      position: [7.2, 3.6, -4.5],
      area: 102,
      chord: 9.8,
      dihedralDeg: 5.5,
      control: null,
      controlSpanFraction: 0,
      controlSign: 1,
      flapSpanFraction: 1,
    },
    {
      ...WING_BASE,
      aspectRatio: 9.6,
      oswald: 0.84,
      id: 'wing_outer_L',
      position: [-20.5, 4.9, -0.22],
      area: 130.15,
      chord: 5.8,
      dihedralDeg: 5.5,
      control: 'aileron',
      controlSpanFraction: 0.45,
      controlSign: 1,
      flapSpanFraction: 0.55,
    },
    {
      ...WING_BASE,
      aspectRatio: 9.6,
      oswald: 0.84,
      id: 'wing_outer_R',
      position: [20.5, 4.9, -0.22],
      area: 130.15,
      chord: 5.8,
      dihedralDeg: 5.5,
      control: 'aileron',
      controlSpanFraction: 0.45,
      controlSign: -1,
      flapSpanFraction: 0.55,
    },
    {
      ...TAIL_BASE,
      id: 'htail_L',
      position: [-5.3, 6.9, 31.8],
      area: 54,
      chord: 5.0,
      controlChordFraction: 0.35,
      incidenceDeg: 0,
      dihedralDeg: 6,
    },
    {
      ...TAIL_BASE,
      id: 'htail_R',
      position: [5.3, 6.9, 31.8],
      area: 54,
      chord: 5.0,
      controlChordFraction: 0.35,
      incidenceDeg: 0,
      dihedralDeg: 6,
    },
    {
      id: 'vtail',
      position: [0, 12.1, 29.0],
      area: 64,
      chord: 7.4,
      aspectRatio: 2.7,
      oswald: 0.8,
      sweepDeg: 34,
      incidenceDeg: 0,
      dihedralDeg: 0,
      vertical: true,
      zeroLiftAlphaDeg: 0,
      stallAlphaDeg: 20,
      negStallAlphaDeg: -20,
      cm0: 0,
      cd0: 0.008,
      control: 'rudder',
      controlChordFraction: 0.3,
      controlSpanFraction: 1,
      controlSign: 1,
      flapSpanFraction: 0,
      groundEffect: false,
      inDownwash: false,
      isWing: false,
    },
  ],
  contacts: [
    // Ref_Wheel_Nose / Ref_Wheel_Main_L / Ref_Wheel_Main_R（靜態壓縮約 0.11 m）
    { id: 'gear_nose', kind: 'nose', position: [0, 0, -29.4], stiffness: 3.0e6, damping: 3.5e5, travel: 0.45, braked: false, steerable: true },
    { id: 'gear_main_L', kind: 'main', position: [-5.36, 0, 3.08], stiffness: 9.0e6, damping: 1.15e6, travel: 0.45, braked: true, steerable: false },
    { id: 'gear_main_R', kind: 'main', position: [5.36, 0, 3.08], stiffness: 9.0e6, damping: 1.15e6, travel: 0.45, braked: true, steerable: false },
    { id: 'belly_front', kind: 'belly', position: [0, 2.25, -24], stiffness: 6.0e6, damping: 1.2e6, travel: 0.3, braked: false, steerable: false },
    { id: 'belly_rear', kind: 'belly', position: [0, 1.81, 3.0], stiffness: 6.0e6, damping: 1.2e6, travel: 0.3, braked: false, steerable: false },
    // GLB Ref_Tail_Strike 為 [0, 3.25, 26.8]（僅 7.7° 會把起飛保護仰角壓到 5.2°）；此處調高保留約 12.1° 幾何／9.6° 抬輪空間
    { id: 'tail_aft_fuselage', kind: 'tail', position: [0, 5.1, 26.8], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
    { id: 'tail_cone', kind: 'tail', position: [0, 7.0, 34.5], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
    { id: 'engine_pod_L', kind: 'structure', position: [-10.65, 0.86, -4.7], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
    { id: 'engine_pod_R', kind: 'structure', position: [10.65, 0.86, -4.7], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
    { id: 'wingtip_L', kind: 'structure', position: [-31.5, 6.2, 12.5], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
    { id: 'wingtip_R', kind: 'structure', position: [31.5, 6.2, 12.5], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
    { id: 'nose_cone', kind: 'structure', position: [0, 4.8, -36.9], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
    { id: 'roof', kind: 'structure', position: [0, 8.26, -10], stiffness: 6.0e6, damping: 1.2e6, travel: 0.2, braked: false, steerable: false },
  ],
  engines: [
    // Trent XWB-97（每具 431.5 kN 級），推力點取自 Ref_Thrust_L/R
    { id: 'engine_L', position: [-10.65, 2.62, -4.55], maxStaticThrust: 431500 },
    { id: 'engine_R', position: [10.65, 2.62, -4.55], maxStaticThrust: 431500 },
  ],
  engine: {
    idleFraction: 0.035,
    spoolUpTau: 2.3,
    spoolDownTau: 2.6,
    densityExponent: 0.8,
    machLapse: 0.45,
    reverserDeployTime: 2.2,
    reverseMaxOutput: 0.7,
    reverseEfficiency: 0.35,
  },
  flapSettings: [
    { label: '0', flapDeg: 0, slatStallBonusDeg: 0, cd0Penalty: 0, maxLoadFactor: 2.5, maxSpeedKt: 350 },
    { label: '1', flapDeg: 12, slatStallBonusDeg: 4, cd0Penalty: 0.012, maxLoadFactor: 2.0, maxSpeedKt: 240 },
    { label: '2', flapDeg: 24, slatStallBonusDeg: 4, cd0Penalty: 0.03, maxLoadFactor: 2.0, maxSpeedKt: 210 },
    { label: 'FULL', flapDeg: 38, slatStallBonusDeg: 4, cd0Penalty: 0.06, maxLoadFactor: 2.0, maxSpeedKt: 185 },
  ],
  controls: {
    elevatorMaxDeg: [17, 30],
    aileronMaxDeg: 25,
    rudderMaxDeg: 25,
    actuatorRateDegPerSec: 50,
    noseSteerLowSpeedDeg: 60,
    noseSteerHighSpeedDeg: 6,
  },
  ground: {
    rollingPaved: 0.015,
    rollingGrass: 0.085,
    brakeFriction: 0.45,
    lateralFriction: 0.7,
    crashSinkRate: 5.0,
    hardLandingSinkRate: 3.05,
  },
  autobrake: {
    decelLo: 1.7,
    decelMed: 3.0,
    delayLo: 4,
    delayMed: 2,
  },
  gearCycleTime: 4.0,
  gearHeight: 0,
  bellyHeight: -1.81,
  // 模型參考點 Ref_Pilot_Eye 在 z −32.10，離椅背 0.33 m、像前傾坐姿；後移 0.15 m 到背靠椅背的位置（F45，視覺設計值）
  pilotEye: [-0.52, 5.65, -31.95],
};

export { deg as degToRadConfig };
