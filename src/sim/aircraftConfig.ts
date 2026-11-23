/**
 * 機型設定檔：所有機型數字集中於此，物理程式不寫死任何機型參數。
 *
 * 座標系：「根物件座標」= 畫面上飛機根節點的本地座標（公尺）。
 *   x 向右、y 向上、z 向後（機頭朝 −Z），與 Three.js 及 Blender glTF 匯出結果一致。
 *
 * 數值來源分三類，於各欄位註解標示：
 *   【公開規格】Airbus A320 公開資料，需以 Airbus 官方文件驗證；
 *   【幾何量測】由目前遊戲內程序化模型的幾何量出；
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
  /** 起落架收放時間（s） */
  gearCycleTime: number;
  /** 渲染用：機身中心線到放下起落架輪底的高度（m）【幾何量測】 */
  gearHeight: number;
  /** 渲染用：收起起落架時機腹高度（m）【幾何量測】 */
  bellyHeight: number;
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
const A320_SPAN = 35.8; // 【公開規格，需驗證】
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

/** 由翼尖與根部幾何推得各段位置：見 aircraftBuilder.ts 的翼面形狀【幾何量測】 */
export const A320_CONFIG: AircraftConfig = {
  name: 'Airbus A320（半擬真）',
  mass: A320_MASS,
  cg: [0, -0.3, -0.66], // 約主翼平均氣動弦 30% 處【幾何量測 + 調校】
  inertia: estimateInertia(A320_MASS, A320_SPAN, A320_LENGTH),
  reference: {
    wingArea: 122.6, // 【公開規格，需驗證】
    span: A320_SPAN,
    mac: 4.47, // 由程序化模型梯形翼計算【幾何量測】
  },
  fuselageCd0: 0.009,
  fuselageCmAlpha: 1.0,
  fuselageCnBeta: -0.08,
  gearCd0: 0.022,
  surfaces: [
    {
      ...WING_BASE,
      id: 'wing_inner_L',
      position: [-3.85, -0.6, -2.24],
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
      position: [3.85, -0.6, -2.24],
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
      position: [-10.43, -0.02, -0.03],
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
      position: [10.43, -0.02, -0.03],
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
      position: [-3.42, 1.62, 15.75],
      area: 15.5, // 左右合計約 31 m²【公開規格，需驗證】
      chord: 2.5,
      incidenceDeg: -1.5,
      dihedralDeg: 6,
    },
    {
      ...TAIL_BASE,
      id: 'htail_R',
      position: [3.42, 1.62, 15.75],
      area: 15.5,
      chord: 2.5,
      incidenceDeg: -1.5,
      dihedralDeg: 6,
    },
    {
      id: 'vtail',
      position: [0, 4.84, 14.97],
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
    // 起落架輪底位置與 aircraftBuilder.ts 一致【幾何量測】；剛度依靜態壓縮約 0.25 m 估算【調校】
    { id: 'gear_nose', kind: 'nose', position: [0, -3.15, -11.2], stiffness: 4.2e5, damping: 6.5e4, travel: 0.45, braked: false, steerable: true },
    { id: 'gear_main_L', kind: 'main', position: [-3.85, -3.15, 1.4], stiffness: 1.1e6, damping: 1.9e5, travel: 0.55, braked: true, steerable: false },
    { id: 'gear_main_R', kind: 'main', position: [3.85, -3.15, 1.4], stiffness: 1.1e6, damping: 1.9e5, travel: 0.55, braked: true, steerable: false },
    // 起落架收起或結構觸地用的接觸點
    // 機身底部 y = 0.25 − 2.02 = −1.77（程序化機身半徑 2.02 m）【幾何量測】
    { id: 'belly_front', kind: 'belly', position: [0, -1.77, -8], stiffness: 2.0e6, damping: 4.0e5, travel: 0.3, braked: false, steerable: false },
    { id: 'belly_rear', kind: 'belly', position: [0, -1.77, 6], stiffness: 2.0e6, damping: 4.0e5, travel: 0.3, braked: false, steerable: false },
    // 機尾觸地點：後機身末端與尾錐下緣。程序化模型以主輪為支點約抬頭 8.6° 觸地；
    // Blender 模型（v05）為 15.3°，綁定新模型時改用 Ref_Tail_Strike【幾何量測】
    { id: 'tail_aft_fuselage', kind: 'tail', position: [0, -1.77, 10.5], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'tail_cone', kind: 'tail', position: [0, -1.41, 12.7], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    // 引擎短艙下緣（坡度過大落地會擦撞）
    { id: 'engine_pod_L', kind: 'structure', position: [-5.85, -2.66, -1.45], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'engine_pod_R', kind: 'structure', position: [5.85, -2.66, -1.45], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'wingtip_L', kind: 'structure', position: [-16.8, 0.6, 3.0], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'wingtip_R', kind: 'structure', position: [16.8, 0.6, 3.0], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'nose_cone', kind: 'structure', position: [0, -0.4, -17.4], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
    { id: 'roof', kind: 'structure', position: [0, 2.1, 0], stiffness: 2.0e6, damping: 4.0e5, travel: 0.2, braked: false, steerable: false },
  ],
  engines: [
    { id: 'engine_L', position: [-5.85, -1.48, -1.45], maxStaticThrust: 120000 }, // CFM56-5B 級約 120 kN【公開規格，需驗證】
    { id: 'engine_R', position: [5.85, -1.48, -1.45], maxStaticThrust: 120000 },
  ],
  engine: {
    idleFraction: 0.035,
    spoolUpTau: 1.95,
    spoolDownTau: 2.25,
    densityExponent: 0.8,
    machLapse: 0.45,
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
  gearCycleTime: 3.2,
  gearHeight: 3.15,
  bellyHeight: 1.55,
};

export { deg as degToRadConfig };
