import { SKY_ISLES_MISSION_ID, skyRings } from '../../sim/skyIslesLayout';
import type { WorldAirport, WorldLandmark } from '../../sim/terrainData';
import { glideAltitudeFt, pointOnCenterline, runwayEnd } from './geo';
import type { SpawnSpec } from '../../sim/spawn';
import type { MissionDefinition, MissionObjective, MissionStart } from './missionTypes';
import { AIRCRAFT_CATALOG, type AircraftGuideSpeeds } from '../../sim/aircraftCatalog';
import type { AircraftConfig } from '../../sim/aircraftConfig';
import { configSpeedKt, patternSpeedKt, turnRadiusM } from '../../guidance/flightTargets';
import { trimThrottle } from '../../guidance/powerModel';

// 任務清單（資料驅動）：航點座標由世界資料的機場與地標推算，世界資料更新後任務跟著移動。
// 缺少所需機場或地標（例如地形資料載入失敗）的任務會自動略過。
// 各航段最低高度已以地形資料檢查（見 missions.test.ts「航段淨空」），保留至少 500 呎餘裕。

// 機場名稱統一由 src/nav/core.ts 提供（第二輪 B4）
import { airportName } from '../../nav/core';
export { airportName };

/** 任務依機型帶入的資料：建議速度、設定檔與顯示名稱 */
export interface MissionAircraft {
  shortName: string;
  guideSpeeds: AircraftGuideSpeeds;
  config: AircraftConfig;
}

interface CatalogInput {
  airports: readonly WorldAirport[];
  landmarks: readonly WorldLandmark[];
  /** 目前機型；省略時為 A320neo */
  aircraft?: MissionAircraft;
}

/** 廣體客機（翼展 60 公尺以上）落地建議的最短跑道長度（公尺）【遊戲建議值，需驗證】 */
const WIDEBODY_RUNWAY_M = 2700;
const WIDEBODY_SPAN_M = 60;
/** 標準時間以 A320neo 巡航速度為準，其他機型依巡航速度換算 */
const REFERENCE_CRUISE_KT = 260;
/** 預估飛行時間超過此值（分鐘）且慢於基準機型時，在選單標示 */
const LONG_FLIGHT_MIN = 14;

const fmt = (n: number) => n.toLocaleString('en-US');

function landObjective(airport: WorldAirport): MissionObjective {
  const name = airportName(airport.id);
  return { kind: 'land', text: `在${name}落地並減速到 30 kt 以下`, airportId: airport.id, airportName: name };
}

function waypoint(
  name: string,
  x: number,
  z: number,
  opts: Omit<Partial<Extract<MissionObjective, { kind: 'waypoint' }>>, 'kind' | 'text' | 'name' | 'x' | 'z'> = {},
): MissionObjective {
  const { radiusM = 1200, minFt, maxFt } = opts;
  let alt = '';
  if (minFt !== undefined && maxFt !== undefined) alt = `，高度 ${fmt(minFt)}～${fmt(maxFt)} 呎`;
  else if (minFt !== undefined) alt = `，高度 ${fmt(minFt)} 呎以上`;
  else if (maxFt !== undefined) alt = `，高度 ${fmt(maxFt)} 呎以下`;
  return { kind: 'waypoint', text: `通過航點「${name}」${alt}`, name, x, z, ...opts, radiusM };
}

export function buildMissionCatalog({ airports, landmarks, aircraft = AIRCRAFT_CATALOG[0] }: CatalogInput): MissionDefinition[] {
  const speeds = aircraft.guideSpeeds;
  const pattern = patternSpeedKt(speeds);
  const approachSpeed = configSpeedKt(2, speeds);
  const flareFt = speeds.flareStartFt;
  /** 五邊進場點：通過時應已減速並完成襟翼 2 與起落架 */
  const finalFixProfile = { speedKt: approachSpeed, flaps: 2, gearDown: true } as const;
  /** 五邊起點：速度、襟翼與油門依機型，出生後即可沿 3° 下滑道下降 */
  const approachStart = (p: { x: number; z: number }, altitudeFt: number, headingDeg: number, label: string): MissionStart => ({
    kind: 'air',
    x: p.x,
    z: p.z,
    altitudeFt,
    headingDeg,
    speedKt: approachSpeed,
    flaps: 2,
    gearDown: true,
    throttle: Math.max(
      0.1,
      trimThrottle(aircraft.config, { iasKt: approachSpeed, altitudeFt, flaps: 2, gearProgress: 1 }, -2),
    ),
    label,
  });
  const fullFlaps = `按 F 放到襟翼 FULL，保持約 ${speeds.vapp} kt`;
  const ap = (id: string) => airports.find((a) => a.id === id);
  const lm = (id: string) => landmarks.find((l) => l.id === id);
  const missions: MissionDefinition[] = [];

  const main = ap('main');
  const songshan = ap('songshan');
  const hualien = ap('hualien');
  const t101 = lm('taipei_101');
  const tamsui = lm('tamsui_estuary');
  const keelung = lm('keelung_harbor');
  const guishan = lm('guishan_island');

  // 1. 起飛與爬升（入門）
  if (main) {
    const rwy = runwayEnd(main, false);
    missions.push({
      id: 'takeoff-climb',
      title: '起飛與爬升',
      summary: `從${airportName('main')} ${rwy.designator} 跑道起飛，完成收輪、收襟翼並爬升到 3,000 呎。`,
      briefing: [
        '按住 W 把油門推到 100%（起飛推力），飛機會自動解除停留煞車開始滑跑。',
        `空速約 ${speeds.vr} kt 時輕拉桿（↓ 鍵）抬輪，抬頭約 8° 離地；抬頭過大會機尾觸地。`,
        `正爬升率建立後按 G 收起落架；離地 500 呎以上、空速約 ${pattern - 8} kt 時按 V 收襟翼。`,
        '持續爬升到 3,000 呎即完成任務。',
      ],
      difficulty: 'intro',
      estMinutes: 3,
      parTimeSec: 180,
      tutorialStep: 1,
      start: { kind: 'runway', airportId: 'main', reverse: false, label: `${airportName('main')} ${rwy.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛滑跑並抬輪離地' },
        { kind: 'configure', text: '收起落架（G）與襟翼（V）', gearUp: true, flapsUp: true, flapsUpKt: pattern - 8 },
        { kind: 'altitude', text: '爬升到 3,000 呎', minFt: 3000 },
      ],
    });
  }

  // 1b. 新手教學：基本操控（入門）。在主機場北方海面上空開始，練習平飛、左右轉與爬升下降
  if (main) {
    const rwy = runwayEnd(main, false);
    const p = pointOnCenterline(rwy, -(rwy.lengthM + 12000));
    // 起始航向取跑道左側（主機場為正西，台灣海峽方向）：北方 12 公里外就是世界邊界，不能朝北直飛
    const h = (((Math.round(rwy.headingDeg) - 90) % 360) + 360) % 360;
    const left = (h + 270) % 360;
    const hdg = (d: number) => String(d === 0 ? 360 : d).padStart(3, '0');
    const handling = speeds.cruiseKt - 10;
    missions.push({
      id: 'basic-handling',
      title: '基本操控練習',
      summary: '在海面上空練習平飛、左右轉彎、爬升與下降，熟悉方向鍵與油門的反應。',
      briefing: [
        '方向鍵 ↑／↓ 控制俯仰（↓ 拉桿抬頭），←／→ 控制滾轉；放開按鍵後，正常飛控律會保持當時的姿態。',
        '轉彎時壓桿到約 25° 坡度後放開，接近目標航向時反向壓桿改平。',
        `W／S 增減油門：爬升前先加油門，下降時收油門，空速保持 ${handling - 30}～${handling + 30} kt。`,
        '每個練習需連續維持數秒，左上角的進度條會顯示累積時間；條件中斷時重新計時。',
      ],
      difficulty: 'intro',
      estMinutes: 5,
      parTimeSec: 360,
      tutorialStep: 2,
      start: {
        kind: 'air',
        x: p.x,
        z: p.z,
        altitudeFt: 4000,
        headingDeg: h,
        speedKt: handling,
        flaps: 0,
        gearDown: false,
        throttle: trimThrottle(aircraft.config, { iasKt: handling, altitudeFt: 4000, flaps: 0, gearProgress: 0 }, 0),
        label: `${airportName('main')}北方海面 4,000 呎`,
      },
      objectives: [
        { kind: 'hold', text: '保持平飛：機翼水平、高度 3,700～4,300 呎，維持 8 秒', holdSec: 8, minFt: 3700, maxFt: 4300, maxBankDeg: 5, speedKt: handling },
        { kind: 'hold', text: `左轉到航向 ${hdg(left)}，改平後維持 5 秒`, holdSec: 5, headingDeg: left, minFt: 3500, maxFt: 4500, maxBankDeg: 8, speedKt: handling },
        { kind: 'hold', text: `右轉回航向 ${hdg(h)}，改平後維持 5 秒`, holdSec: 5, headingDeg: h, minFt: 3500, maxFt: 4500, maxBankDeg: 8, speedKt: handling },
        { kind: 'altitude', text: '加油門並帶桿爬升到 5,000 呎', minFt: 5000 },
        { kind: 'hold', text: '收油門下降，在 2,700～3,300 呎改平並維持 8 秒', holdSec: 8, minFt: 2700, maxFt: 3300, maxBankDeg: 5, speedKt: handling },
      ],
    });
  }

  // 2. 主機場起落航線（初級）：左航線（離場向北，左轉向西、向南的下風邊，再左轉對正 36 跑道）
  if (main) {
    const rwy = runwayEnd(main, false);
    // 航線尺寸依機型的 25° 坡度轉彎半徑推算：相鄰兩邊各留一個轉彎半徑，轉完彎仍有直線段；
    // 五邊長度讓飛機轉正後約有 5.5 公里（依進場速度縮放）可穩定進場。
    const turnR = turnRadiusM(pattern);
    const finalR = turnRadiusM(approachSpeed);
    const up = (v: number, step: number) => Math.ceil(v / step) * step;
    const scale = Math.min(1.2, Math.max(0.6, speeds.vapp / 140));
    const depEnd = pointOnCenterline(rwy, -(rwy.lengthM + up(Math.max(2400, 1.6 * turnR), 100)));
    const f = { x: Math.sin((rwy.headingDeg * Math.PI) / 180), z: -Math.cos((rwy.headingDeg * Math.PI) / 180) };
    const left = { x: f.z, z: -f.x }; // 航向左側
    const offset = up(Math.max(2000, 2.3 * turnR), 500);
    const crosswind = { x: depEnd.x + left.x * offset, z: depEnd.z + left.z * offset };
    const finalDist = up(finalR + 5500 * scale, 500);
    const finalFix = pointOnCenterline(rwy, finalDist);
    const downwindEnd = { x: finalFix.x + left.x * offset, z: finalFix.z + left.z * offset };
    const finalAlt = Math.round(glideAltitudeFt(rwy, finalDist) / 100) * 100;
    const patternAlt = Math.max(1500, finalAlt + 100);
    const cornerR = up(turnR, 100);
    const leg = { radiusM: cornerR, minFt: patternAlt - 300, maxFt: patternAlt + 1500, targetFt: patternAlt, speedKt: pattern, flaps: 1 } as const;
    missions.push({
      id: 'circuit-main',
      title: '主機場起落航線',
      summary: `從 ${rwy.designator} 跑道起飛，飛一圈左航線（離場、側風、下風、基線、五邊）後回到原跑道落地。`,
      briefing: [
        '起落航線是飛行員最基本的訓練：起飛後依序通過四個航點，最後對正跑道落地。',
        `全程保持襟翼 1、約 ${pattern} kt、${fmt(patternAlt)} 呎；每個航點前會提早提示下一個航向，轉彎坡度約 25°。`,
        `通過下風邊航點後減速到 ${approachSpeed} kt，放襟翼 2 與起落架。`,
        `五邊航點高度約 ${fmt(finalAlt)} 呎，之後放襟翼 FULL、保持 ${speeds.vapp} kt，沿 3° 下滑道（PAPI 兩紅兩白）進場。`,
      ],
      difficulty: 'easy',
      estMinutes: 8,
      parTimeSec: 540,
      tutorialStep: 3,
      start: { kind: 'runway', airportId: 'main', reverse: false, label: `${airportName('main')} ${rwy.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛離地' },
        waypoint('離場點', depEnd.x, depEnd.z, { ...leg, minFt: 600, maxFt: undefined }),
        waypoint('側風邊', crosswind.x, crosswind.z, leg),
        waypoint('下風邊', downwindEnd.x, downwindEnd.z, leg),
        waypoint('五邊進場點', finalFix.x, finalFix.z, {
          ...finalFixProfile,
          radiusM: up(finalR, 100),
          minFt: finalAlt - 300,
          maxFt: finalAlt + 900,
          targetFt: finalAlt + 50,
        }),
        landObjective(main),
      ],
    });
  }

  // 3. 花蓮 21 跑道海上進場（初級）：空中起點，從海上直線進場
  if (hualien) {
    const rwy = runwayEnd(hualien, true); // 21 跑道（航向 208°），進場側在東北方海上
    const dist = 9000;
    const p = pointOnCenterline(rwy, dist);
    const alt = Math.round(glideAltitudeFt(rwy, dist) / 100) * 100;
    missions.push({
      id: 'approach-hualien',
      title: `花蓮 ${rwy.designator} 跑道海上進場`,
      summary: `從花蓮外海 ${dist / 1000} 公里、${fmt(alt)} 呎開始，沿下滑道進場落地並接受落地評分。`,
      briefing: [
        `起點已在 ${rwy.designator} 跑道延長線上，起落架放下、襟翼 2。`,
        `${fullFlaps}；下降率約 ${Math.round((speeds.vapp * 5.3) / 50) * 50} fpm 可維持 3° 下滑道。`,
        '跑道左側的 PAPI 燈兩紅兩白代表在下滑道上，全白太高、全紅太低。',
        `離地 ${flareFt} 呎開始輕拉桿拉平，接著收油門並持續輕柔帶桿到接地；接地後按 Q 反推、B 煞車。`,
      ],
      difficulty: 'easy',
      estMinutes: 3,
      tutorialStep: 4,
      start: approachStart(p, alt, rwy.headingDeg, `花蓮外海 ${rwy.designator} 跑道五邊`),
      objectives: [landObjective(hualien)],
    });
  }

  // 4. 松山 28 跑道進場挑戰（中級）：東側山區夾道進場
  if (songshan) {
    const rwy = runwayEnd(songshan, true); // 28 跑道（航向 276°），進場側在東邊
    const dist = 6500;
    const p = pointOnCenterline(rwy, dist);
    const alt = Math.round(glideAltitudeFt(rwy, dist) / 100) * 100 + 100;
    missions.push({
      id: 'approach-songshan',
      title: `松山 ${rwy.designator} 跑道進場挑戰`,
      summary: `從南港山區上空 ${dist / 1000} 公里處開始，越過山脊後在台北市區中的松山機場落地。`,
      briefing: [
        `起點在 ${rwy.designator} 跑道延長線上 ${fmt(alt)} 呎，下方是丘陵與市區，不要提早下降。`,
        `松山跑道較短（約 2,600 m），請保持 ${speeds.vapp} kt 左右並在接地區接地。`,
        '進場距離短，請立即放襟翼 FULL，並用 PAPI 修正下滑道。',
        '接地後按 Q 反推、B 煞車，或預先按 K 設定自動煞車。',
      ],
      difficulty: 'medium',
      estMinutes: 2,
      start: approachStart(p, alt, rwy.headingDeg, `松山 ${rwy.designator} 跑道五邊`),
      objectives: [landObjective(songshan)],
    });
  }

  // 5. 台北 101 環繞觀光（中級）：主機場起飛，經淡水河口到台北 101 繞一圈，降落松山
  if (main && songshan && t101 && tamsui) {
    const dep = runwayEnd(main, false);
    const arr = runwayEnd(songshan, true);
    const finalDist = 6000;
    const finalFix = pointOnCenterline(arr, finalDist);
    const finalAlt = Math.round(glideAltitudeFt(arr, finalDist) / 100) * 100;
    missions.push({
      id: 'tour-taipei-101',
      title: '台北 101 環繞觀光',
      summary: `從${airportName('main')}起飛，經淡水河口飛抵台北 101 環繞一圈，再從東側進場降落松山機場。`,
      briefing: [
        '起飛後向東北飛往淡水河口，沿河道進入台北盆地。',
        '台北 101 高 508 m（約 1,670 呎），環繞時請保持 2,500～4,500 呎、距大樓 600～2,500 m。',
        '環繞方向不限，累積繞行 360° 即完成；離開環帶或高度範圍時暫停計算。',
        `最後飛到松山 ${arr.designator} 跑道東側的五邊進場點（約 ${fmt(finalAlt)} 呎）並落地。`,
      ],
      difficulty: 'medium',
      estMinutes: 13,
      parTimeSec: 900,
      start: { kind: 'runway', airportId: 'main', reverse: false, label: `${airportName('main')} ${dep.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛離地' },
        waypoint(tamsui.name, tamsui.x, tamsui.z, { radiusM: 1500, minFt: 1500 }),
        {
          kind: 'orbit',
          text: `環繞「${t101.name}」一圈（2,500～4,500 呎）`,
          name: t101.name,
          x: t101.x,
          z: t101.z,
          minRadiusM: 600,
          maxRadiusM: 2500,
          minFt: 2500,
          maxFt: 4500,
          degrees: 360,
          speedKt: pattern,
        },
        waypoint(`松山 ${arr.designator} 五邊進場點`, finalFix.x, finalFix.z, {
          ...finalFixProfile,
          radiusM: 900,
          minFt: finalAlt - 100,
          maxFt: finalAlt + 1200,
          targetFt: finalAlt + 100,
        }),
        landObjective(songshan),
      ],
    });
  }

  // 6. 松山—花蓮東海岸航線（高級）：松山 10 跑道起飛，沿北海岸、龜山島、蘇花海岸南下，花蓮 21 跑道落地
  if (songshan && hualien && keelung && guishan) {
    const dep = runwayEnd(songshan, false);
    const arr = runwayEnd(hualien, true);
    const finalDist = 9000;
    const finalFix = pointOnCenterline(arr, finalDist);
    const finalAlt = Math.round(glideAltitudeFt(arr, finalDist) / 100) * 100;
    // 蘇花海岸外海航點：以花蓮 21 跑道五邊與龜山島之間的海面為準（地形檢查見測試）
    const suao = { x: 33000, z: 30000 };
    const nanao = { x: 30500, z: 40000 };
    const qingshui = { x: 26000, z: 47000 };
    missions.push({
      id: 'route-songshan-hualien',
      title: '松山—花蓮東海岸航線',
      summary: '模擬國內線：松山起飛，經基隆港、龜山島，沿蘇花海岸外海南下，在花蓮機場落地。',
      briefing: [
        `由松山 ${dep.designator} 跑道向東起飛，前方是南港山區，起飛後請持續爬升到 3,000 呎以上。`,
        '經基隆港出海後轉向東南飛往龜山島，接著沿蘇澳、南澳外海南下。',
        '清水斷崖一帶山高超過 2,000 呎，請保持在海面上空並維持 2,500 呎以上。',
        `最後在花蓮 ${arr.designator} 跑道外海 ${finalDist / 1000} 公里的五邊進場點（約 ${fmt(finalAlt)} 呎）對正跑道落地。`,
      ],
      difficulty: 'hard',
      estMinutes: 15,
      parTimeSec: 1080,
      start: { kind: 'runway', airportId: 'songshan', reverse: false, label: `松山 ${dep.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛離地' },
        waypoint(keelung.name, keelung.x, keelung.z, { radiusM: 1500, minFt: 3000 }),
        waypoint(guishan.name, guishan.x, guishan.z, { radiusM: 1500, minFt: 2500 }),
        waypoint('蘇澳外海', suao.x, suao.z, { radiusM: 1500, minFt: 2500 }),
        waypoint('南澳外海', nanao.x, nanao.z, { radiusM: 1500, minFt: 2500 }),
        waypoint('清水斷崖外海', qingshui.x, qingshui.z, { radiusM: 1500, minFt: 2500, targetFt: 2600, speedKt: configSpeedKt(1, speeds) }),
        waypoint(`花蓮 ${arr.designator} 五邊進場點`, finalFix.x, finalFix.z, {
          ...finalFixProfile,
          radiusM: 900,
          minFt: finalAlt - 300,
          maxFt: finalAlt + 1200,
          targetFt: finalAlt + 100,
        }),
        landObjective(hualien),
      ],
    });
  }

  // 7. 金門 06 跑道進場（初級）：從西南方海面直線進場；尚義機場位在大金門南岸、料羅灣西側
  const kinmen = ap('kinmen');
  const taiwu = lm('taiwu_mountain');
  const kinmenBridge = lm('kinmen_bridge');
  const lieyu = lm('lieyu_island');
  if (kinmen) {
    const rwy = runwayEnd(kinmen, false); // 06 跑道（航向約 063°），進場側在西南方
    const dist = 9000;
    const p = pointOnCenterline(rwy, dist);
    const alt = Math.round(glideAltitudeFt(rwy, dist) / 100) * 100;
    missions.push({
      id: 'approach-kinmen',
      title: `金門 ${rwy.designator} 跑道進場`,
      summary: `從金門西南方海面 ${dist / 1000} 公里、${fmt(alt)} 呎開始，對正尚義機場 ${rwy.designator} 跑道進場落地。`,
      briefing: [
        `起點已在 ${rwy.designator} 跑道延長線上（航向約 ${String(Math.round(rwy.headingDeg)).padStart(3, '0')}°），起落架放下、襟翼 2。`,
        '左前方是大金門西半島與金城一帶，右前方遠處的高點是太武山；跑道沿南岸海邊延伸。',
        '金門春季常有海霧（平流霧），能見度可能快速下降，請注意 PAPI 與跑道燈。',
        `${fullFlaps}；接地後按 Q 反推、B 煞車。`,
      ],
      difficulty: 'easy',
      estMinutes: 3,
      start: approachStart(p, alt, rwy.headingDeg, `金門西南方 ${rwy.designator} 跑道五邊`),
      objectives: [landObjective(kinmen)],
    });
  }

  // 8. 金門環島觀光（中級）：06 跑道起飛，經金門大橋、烈嶼，繞太武山北側，回到 06 跑道落地
  if (kinmen && taiwu && kinmenBridge && lieyu) {
    const dep = runwayEnd(kinmen, false);
    const arr = runwayEnd(kinmen, false);
    const finalDist = 8000;
    const finalFix = pointOnCenterline(arr, finalDist);
    const finalAlt = Math.round(glideAltitudeFt(arr, finalDist) / 100) * 100;
    // 太武山北側航點：山頂往北 2.5 km（避開山頭，地形檢查見測試）
    const taiwuNorth = { x: taiwu.x, z: taiwu.z - 2500 };
    missions.push({
      id: 'tour-kinmen',
      title: '金門環島觀光',
      summary: '尚義機場起飛，低空飛越金門大橋與烈嶼，繞過太武山北側，再回到尚義機場落地。',
      briefing: [
        `由 ${dep.designator} 跑道起飛後左轉向西北，飛往連接大金門與烈嶼的金門大橋（高度 1,200 呎以上）。`,
        '經過烈嶼（小金門）後右轉向東，沿大金門北岸飛往太武山北側，保持 1,500 呎以上。',
        `繞到西南方海面，在 ${arr.designator} 跑道外 ${finalDist / 1000} 公里的五邊進場點（約 ${fmt(finalAlt)} 呎）對正跑道落地。`,
        '金門西側海面對岸即為廈門，請留在航點附近，不要往西深入。',
      ],
      difficulty: 'medium',
      estMinutes: 18,
      parTimeSec: 1140,
      start: { kind: 'runway', airportId: 'kinmen', reverse: false, label: `金門 ${dep.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛離地' },
        waypoint(kinmenBridge.name, kinmenBridge.x, kinmenBridge.z, { radiusM: 1200, minFt: 1200 }),
        waypoint(lieyu.name.replace(/（.*）/, ''), lieyu.x, lieyu.z, { radiusM: 1500, minFt: 1200 }),
        waypoint('太武山北側', taiwuNorth.x, taiwuNorth.z, { radiusM: 1500, minFt: 1500 }),
        waypoint(`金門 ${arr.designator} 五邊進場點`, finalFix.x, finalFix.z, {
          ...finalFixProfile,
          radiusM: 900,
          minFt: finalAlt - 300,
          maxFt: finalAlt + 1200,
          targetFt: finalAlt + 100,
        }),
        landObjective(kinmen),
      ],
    });
  }

  // 9. 松山—金門跨海航線（高級）：松山 28 跑道向西起飛、經淡水河口出海，向西飛越台灣海峽，金門 24 跑道落地
  //    world_v03 起金門在台灣正西方約 38 km（使用者 2026-12-13 定案），全程約 60 km
  if (songshan && kinmen && tamsui) {
    const dep = runwayEnd(songshan, true); // 28 跑道向西起飛，直接朝淡水河口
    const arr = runwayEnd(kinmen, true); // 24 跑道（航向約 243°），自東北方進場
    const finalDist = 11000;
    const finalFix = pointOnCenterline(arr, finalDist);
    const finalAlt = Math.round(glideAltitudeFt(arr, finalDist) / 100) * 100;
    // 海峽航點：淡水河口與五邊進場點的中點（台灣與金門之間的海面）
    const strait = { x: (tamsui.x + finalFix.x) / 2, z: (tamsui.z + finalFix.z) / 2 };
    missions.push({
      id: 'route-songshan-kinmen',
      title: '松山—金門跨海航線',
      summary: '模擬離島航線：松山起飛，經淡水河口出海，向西橫越台灣海峽，在金門尚義機場落地。',
      briefing: [
        `由松山 ${dep.designator} 跑道向西起飛，沿淡水河谷爬升，通過淡水河口時高度 3,000 呎以上。`,
        '出海後轉向西，爬升到 6,000 呎以上巡航；可按自動駕駛（AP）保持航向與高度。',
        '海峽航程約 40 公里（遊戲世界縮製距離，全程約 10 分鐘），可在全景地圖（M）按「全圖」查看航線。',
        `接近金門時下降，在 ${arr.designator} 跑道東北方 ${finalDist / 1000} 公里的五邊進場點（約 ${fmt(finalAlt)} 呎）對正跑道；太武山在進場航道右側。`,
      ],
      difficulty: 'hard',
      estMinutes: 12,
      parTimeSec: 900,
      start: { kind: 'runway', airportId: 'songshan', reverse: true, label: `松山 ${dep.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛離地' },
        waypoint(tamsui.name, tamsui.x, tamsui.z, { radiusM: 2000, minFt: 3000 }),
        waypoint('台灣海峽', strait.x, strait.z, { radiusM: 3000, minFt: 5000 }),
        waypoint(`金門 ${arr.designator} 五邊進場點`, finalFix.x, finalFix.z, {
          ...finalFixProfile,
          radiusM: 1000,
          minFt: finalAlt - 300,
          maxFt: finalAlt + 1500,
          targetFt: finalAlt + 100,
        }),
        landObjective(kinmen),
      ],
    });
  }

  // 10. 高雄小港 09 跑道進場（初級）：從西方海面直線進場，左前方是高雄港與 85 大樓
  const kaohsiung = ap('kaohsiung');
  if (kaohsiung) {
    const rwy = runwayEnd(kaohsiung, false); // 09 跑道（航向約 092°），進場側在西方海面
    const dist = 9000;
    const p = pointOnCenterline(rwy, dist);
    const alt = Math.round(glideAltitudeFt(rwy, dist) / 100) * 100;
    missions.push({
      id: 'approach-kaohsiung',
      title: `高雄小港 ${rwy.designator} 跑道進場`,
      summary: `從高雄外海 ${dist / 1000} 公里、${fmt(alt)} 呎開始，越過海岸線對正小港機場 ${rwy.designator} 跑道進場落地。`,
      briefing: [
        `起點已在 ${rwy.designator} 跑道延長線上（航向約 ${String(Math.round(rwy.headingDeg)).padStart(3, '0')}°），起落架放下、襟翼 2。`,
        '左前方是高雄港的貨櫃碼頭與 85 大樓，進場航道在港區南側越過海岸。',
        '小港機場跑道長 3,150 m、寬 60 m，比主機場寬，接地時容易覺得高度偏低，請以 PAPI 為準。',
        `${fullFlaps}；接地後按 Q 反推、B 煞車。`,
      ],
      difficulty: 'easy',
      estMinutes: 3,
      start: approachStart(p, alt, rwy.headingDeg, `高雄西方海面 ${rwy.designator} 跑道五邊`),
      objectives: [landObjective(kaohsiung)],
    });
  }

  // 11. 高雄—澎湖跨海航線（中級）：小港 27 跑道向西起飛，越過台灣海峽，在澎湖機場 20 跑道落地
  const penghu = ap('penghu');
  const penghuBridge = lm('penghu_bridge');
  if (kaohsiung && penghu) {
    const dep = runwayEnd(kaohsiung, true); // 27 跑道向西起飛，直接出海
    const arr = runwayEnd(penghu, true); // 20 跑道（航向約 198°），自北北東方進場
    const finalDist = 10000;
    const finalFix = pointOnCenterline(arr, finalDist);
    const finalAlt = Math.round(glideAltitudeFt(arr, finalDist) / 100) * 100;
    const coastOut = pointOnCenterline(dep, -6000);
    const strait = { x: (coastOut.x + finalFix.x) / 2, z: (coastOut.z + finalFix.z) / 2 };
    missions.push({
      id: 'route-kaohsiung-penghu',
      title: '高雄—澎湖跨海航線',
      summary: '南部離島航線：小港機場向西起飛出海，橫越台灣海峽，在澎湖機場（馬公）落地。',
      briefing: [
        `由小港 ${dep.designator} 跑道向西起飛，起飛後直接出海，爬升到 5,000 呎以上。`,
        '轉向西北巡航，可按自動駕駛（AP）保持航向與高度；海峽航程約 60 公里（遊戲世界距離，全程約 10 分鐘）。',
        `接近澎湖時下降，在 ${arr.designator} 跑道北北東方 ${finalDist / 1000} 公里的五邊進場點（約 ${fmt(finalAlt)} 呎）對正跑道。`,
        penghuBridge ? '進場時右前方可看到白沙與西嶼之間的澎湖跨海大橋；澎湖冬季東北季風強，注意側風。' : '澎湖冬季東北季風強，注意側風。',
      ],
      difficulty: 'medium',
      estMinutes: 13,
      parTimeSec: 960,
      start: { kind: 'runway', airportId: 'kaohsiung', reverse: true, label: `小港 ${dep.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛離地' },
        waypoint('台灣海峽', strait.x, strait.z, { radiusM: 3000, minFt: 4500 }),
        waypoint(`澎湖 ${arr.designator} 五邊進場點`, finalFix.x, finalFix.z, {
          ...finalFixProfile,
          radiusM: 1000,
          minFt: finalAlt - 300,
          maxFt: finalAlt + 1500,
          targetFt: finalAlt + 100,
        }),
        landObjective(penghu),
      ],
    });
  }

  // 12. 風車島 08 跑道進場（初級，虛構主題島）：從西南西海面直線進場，右側是運河小鎮與風車列
  const windmill = ap('windmill');
  if (windmill) {
    const rwy = runwayEnd(windmill, false); // 08 跑道（航向 075°），進場側在西南西海面
    const dist = 9000;
    const p = pointOnCenterline(rwy, dist);
    const alt = Math.round(glideAltitudeFt(rwy, dist) / 100) * 100;
    missions.push({
      id: 'approach-windmill',
      title: `風車島 ${rwy.designator} 跑道進場（虛構島）`,
      summary: `虛構主題島：從風車島西南西 ${dist / 1000} 公里、${fmt(alt)} 呎開始，對正 ${rwy.designator} 跑道進場落地。`,
      briefing: [
        `起點已在 ${rwy.designator} 跑道延長線上（航向約 ${String(Math.round(rwy.headingDeg)).padStart(3, '0')}°），起落架放下、襟翼 2。`,
        '風車島是虛構的低地風格小島：島面平坦、海堤環繞，跑道標高只有約 3 m。',
        '進場時左前方是海堤上的一排風車，右前方是運河小鎮與港口。',
        `${fullFlaps}；接地後按 Q 反推、B 煞車。`,
      ],
      difficulty: 'easy',
      estMinutes: 3,
      start: approachStart(p, alt, rwy.headingDeg, `風車島西南西海面 ${rwy.designator} 跑道五邊`),
      objectives: [landObjective(windmill)],
    });
  }

  // 13. 藍灣島—風車島跳島航線（中級，虛構主題島）：藍灣島 11 跑道起飛，向東北飛越海面，在風車島 26 跑道落地
  const bluebay = ap('bluebay');
  if (bluebay && windmill) {
    const dep = runwayEnd(bluebay, false); // 11 跑道（航向 110°）
    const arr = runwayEnd(windmill, true); // 26 跑道（航向 255°），自東北東方進場
    const finalDist = 9000;
    const finalFix = pointOnCenterline(arr, finalDist);
    const finalAlt = Math.round(glideAltitudeFt(arr, finalDist) / 100) * 100;
    const mid = { x: (bluebay.x + finalFix.x) / 2 + 2500, z: (bluebay.z + finalFix.z) / 2 };
    missions.push({
      id: 'route-bluebay-windmill',
      title: '藍灣島—風車島跳島航線（虛構島）',
      summary: '虛構主題島之間的短程航線：藍灣島起飛，向東北飛越海面，繞到風車島東側進場落地。',
      briefing: [
        `由藍灣島 ${dep.designator} 跑道起飛，跑道標高約 22 m，北側有兩座山丘，起飛後保持跑道航向爬升到 3,000 呎以上再轉向。`,
        '轉向東北，經過兩島間的海上航點後轉向東南，繞到風車島東側；兩島相距約 28 公里（遊戲世界距離）。',
        `在風車島 ${arr.designator} 跑道東北東方 ${finalDist / 1000} 公里的五邊進場點（約 ${fmt(finalAlt)} 呎）對正跑道。`,
        '風車島地勢低平，進場時以 PAPI 判斷下滑角，避免太早下降。',
      ],
      difficulty: 'medium',
      estMinutes: 12,
      parTimeSec: 780,
      start: { kind: 'runway', airportId: 'bluebay', reverse: false, label: `藍灣島 ${dep.designator} 跑道` },
      objectives: [
        { kind: 'takeoff', text: '起飛離地' },
        waypoint('兩島間海面', mid.x, mid.z, { radiusM: 2500, minFt: 2500 }),
        waypoint(`風車島 ${arr.designator} 五邊進場點`, finalFix.x, finalFix.z, {
          ...finalFixProfile,
          radiusM: 1000,
          minFt: finalAlt - 300,
          maxFt: finalAlt + 1500,
          targetFt: finalAlt + 100,
        }),
        landObjective(windmill),
      ],
    });
  }

  // 15. 浮光群島（虛構奇幻區域）：空中起點，依序穿越八座光環；只在載入世界資料時提供
  if (airports.length > 1) {
    const rings = skyRings();
    const toFt = (m: number) => Math.round((m * 3.28084) / 50) * 50;
    /** 星環航線以襟翼 1 的低速飛行：25° 坡度的轉彎半徑約 2 km，跟著指引即可依序穿環 */
    const ringKt = configSpeedKt(1, speeds);
    missions.push({
      id: SKY_ISLES_MISSION_ID,
      title: '浮光群島：穿越星環（虛構）',
      summary: '主機場西北方外海上空的奇幻浮空島群：依序穿越八座光環，飛越瀑布、星環門與天穹古樹。',
      briefing: [
        `起點在群島南方約 5 公里、4,300 呎，襟翼 1、保持 ${ringKt} kt 左右，前方第一座為晨星光環。`,
        '光環內徑約 240 公尺、中央的星環門約 330 公尺；從光環旁 350 公尺內、指定高度通過也算完成。',
        '島嶼、石橋、尖塔與光環都有實體，撞上即墜毀；天鯨、瀑布與雲霧可以穿過。',
        '全程轉彎坡度約 25°，可用 AR 飛行指引（Y）對準下一座光環。黃昏與夜間會出現極光。',
      ],
      difficulty: 'medium',
      estMinutes: 5,
      parTimeSec: 300,
      start: {
        kind: 'air',
        x: rings[0].worldX + 900,
        z: rings[0].worldZ + 5000,
        altitudeFt: 4300,
        headingDeg: 350,
        speedKt: ringKt,
        flaps: 1,
        gearDown: false,
        throttle: 0.5,
        label: '浮光群島南方海面上空',
      },
      objectives: rings.map((r) =>
        waypoint(r.name, r.worldX, r.worldZ, {
          radiusM: 350,
          minFt: toFt(r.alt) - 500,
          maxFt: toFt(r.alt) + 500,
          targetFt: toFt(r.alt),
          speedKt: ringKt,
          flaps: 1,
        }),
      ),
    });
  }

  return missions.map((m) => adaptToAircraft(m, aircraft, airports));
}

/** 依機型巡航速度換算標準時間與預估時間，並標示不適合的組合 */
function adaptToAircraft(m: MissionDefinition, aircraft: MissionAircraft, airports: readonly WorldAirport[]): MissionDefinition {
  const ratio = REFERENCE_CRUISE_KT / aircraft.guideSpeeds.cruiseKt;
  const estMinutes = Math.round(m.estMinutes * Math.max(1, ratio));
  const parTimeSec = m.parTimeSec === undefined ? undefined : Math.round((m.parTimeSec * Math.max(1, ratio)) / 10) * 10;
  const notes: string[] = [];
  if (aircraft.config.reference.span >= WIDEBODY_SPAN_M) {
    const used = m.objectives.flatMap((o) => (o.kind === 'land' ? [o.airportId] : []));
    if (m.start.kind === 'runway') used.push(m.start.airportId);
    const short = airports.filter((a) => used.includes(a.id) && a.length_m < WIDEBODY_RUNWAY_M);
    if (short.length > 0) {
      notes.push(`${aircraft.shortName} 不建議：${short.map((a) => `${airportName(a.id)}跑道僅 ${fmt(Math.round(a.length_m))} m`).join('、')}`);
    }
  }
  if (ratio > 1.2 && estMinutes > LONG_FLIGHT_MIN) notes.push(`${aircraft.shortName} 速度較慢，約需 ${estMinutes} 分鐘`);
  return { ...m, estMinutes, parTimeSec, aircraftNote: notes.length > 0 ? notes.join('；') : undefined };
}

/** 跑道起點：重心在跑道頭內 60 m（與預設起點相同） */
const RUNWAY_SPAWN_INSET_M = 60;

/** 任務起點 → 物理起點；找不到機場時回傳 null */
export function missionSpawnSpec(def: MissionDefinition, airports: readonly WorldAirport[]): SpawnSpec | null {
  const s = def.start;
  if (s.kind === 'air') {
    return {
      kind: 'air',
      x: s.x,
      z: s.z,
      altitudeFt: s.altitudeFt,
      headingDeg: s.headingDeg,
      speedKt: s.speedKt,
      flaps: s.flaps,
      gearDown: s.gearDown,
      throttle: s.throttle,
    };
  }
  const airport = airports.find((a) => a.id === s.airportId);
  if (!airport) return null;
  const end = runwayEnd(airport, s.reverse);
  const p = pointOnCenterline(end, -RUNWAY_SPAWN_INSET_M);
  return { kind: 'runway', x: p.x, z: p.z, headingDeg: end.headingDeg };
}

/** 任務選單排序：新手教學依 tutorialStep 排在最前，其餘維持原順序 */
export function orderMissionsForMenu(list: readonly MissionDefinition[]): MissionDefinition[] {
  const tutorial = list.filter((m) => m.tutorialStep !== undefined).sort((a, b) => a.tutorialStep! - b.tutorialStep!);
  return [...tutorial, ...list.filter((m) => m.tutorialStep === undefined)];
}

/** 新手教學的下一課：第一個尚未完成的教學任務；全部完成時回傳 null */
export function nextTutorialMission(
  list: readonly MissionDefinition[],
  completions: (id: string) => number
): MissionDefinition | null {
  return orderMissionsForMenu(list).find((m) => m.tutorialStep !== undefined && completions(m.id) <= 0) ?? null;
}
