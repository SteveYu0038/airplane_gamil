import type { LandingScore, LandingScoreItem, MissionGrade } from './missionTypes';

// 落地評分（純函式）。配分與門檻為遊戲設計值，參考民航常見的接地目標：
// - 下沉率：一般客機平順接地約 100～300 fpm；本遊戲物理以 600 fpm 以上判定重落地（flightPhysics）。
// - 接地點：ICAO 附件 14 的瞄準點標線距跑道頭約 300～400 m，接地區（TDZ）為前 900 m。
// - 中心線偏差與接地姿態（坡度、俯仰、偏航）。
// 以上門檻屬遊戲平衡用的近似值，非航空公司標準作業程序（需驗證）。

export interface LandingSample {
  /** 接地下沉率（fpm，正值） */
  sinkRateFpm: number;
  /** 接地點距跑道頭（公尺） */
  touchdownDistanceM: number;
  /** 偏離中心線（公尺，絕對值） */
  centerlineOffsetM: number;
  /** 跑道半寬（公尺） */
  halfWidthM: number;
  pitchDeg: number;
  rollDeg: number;
  /** 機頭與跑道方向夾角（度，絕對值） */
  headingErrorDeg: number;
  tailStrike: boolean;
  /** 彈跳次數（接地後再次離地） */
  bounces: number;
}

/** 線性內插並限制在 [a, b] 端點值之間 */
function lerpClamp(x: number, x0: number, x1: number, y0: number, y1: number): number {
  if (x1 === x0) return y1;
  const t = Math.max(0, Math.min(1, (x - x0) / (x1 - x0)));
  return y0 + (y1 - y0) * t;
}

export function gradeFor(score: number): MissionGrade {
  if (score >= 90) return 'S';
  if (score >= 80) return 'A';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  return 'D';
}

export function scoreSinkRate(fpm: number): number {
  if (fpm <= 240) return 40;
  if (fpm <= 360) return lerpClamp(fpm, 240, 360, 40, 28);
  if (fpm <= 600) return lerpClamp(fpm, 360, 600, 28, 5);
  return 0;
}

export function scoreTouchdownPoint(d: number): number {
  if (d < 0) return 0;
  if (d < 150) return 5;
  if (d < 250) return lerpClamp(d, 150, 250, 15, 25);
  if (d <= 600) return 25;
  if (d <= 900) return lerpClamp(d, 600, 900, 25, 12);
  return lerpClamp(d, 900, 1500, 12, 0);
}

export function scoreCenterline(offset: number, halfWidth: number): number {
  if (offset <= 3) return 20;
  if (offset <= 10) return lerpClamp(offset, 3, 10, 20, 8);
  return lerpClamp(offset, 10, Math.max(halfWidth, 11), 8, 0);
}

export function scoreAttitude(s: Pick<LandingSample, 'pitchDeg' | 'rollDeg' | 'headingErrorDeg' | 'tailStrike'>): number {
  if (s.tailStrike) return 0;
  const roll = Math.abs(s.rollDeg);
  const rollPts = roll <= 2 ? 6 : roll <= 5 ? lerpClamp(roll, 2, 5, 6, 2) : 0;
  const pitchPts = s.pitchDeg >= 1.5 && s.pitchDeg <= 7.5 ? 5 : s.pitchDeg >= 0 && s.pitchDeg <= 10 ? 2 : 0;
  const hdg = Math.abs(s.headingErrorDeg);
  const hdgPts = hdg <= 3 ? 4 : hdg <= 8 ? lerpClamp(hdg, 3, 8, 4, 1) : 0;
  return rollPts + pitchPts + hdgPts;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function scoreLanding(s: LandingSample): LandingScore {
  const items: LandingScoreItem[] = [
    { label: '接地下沉率', value: `${Math.round(s.sinkRateFpm)} fpm`, points: scoreSinkRate(s.sinkRateFpm), max: 40 },
    { label: '接地點（距跑道頭）', value: `${Math.round(s.touchdownDistanceM)} m`, points: scoreTouchdownPoint(s.touchdownDistanceM), max: 25 },
    { label: '中心線偏差', value: `${round1(s.centerlineOffsetM)} m`, points: scoreCenterline(s.centerlineOffsetM, s.halfWidthM), max: 20 },
    {
      label: '接地姿態',
      value: s.tailStrike
        ? '機尾觸地'
        : `俯仰 ${round1(s.pitchDeg)}°／坡度 ${round1(Math.abs(s.rollDeg))}°／偏航 ${round1(Math.abs(s.headingErrorDeg))}°`,
      points: scoreAttitude(s),
      max: 15,
    },
  ];
  if (s.bounces > 0) {
    items.push({ label: '彈跳', value: `${s.bounces} 次`, points: -8 * s.bounces, max: 0 });
  }
  for (const it of items) it.points = Math.round(it.points);
  const total = Math.max(0, Math.min(100, items.reduce((sum, it) => sum + it.points, 0)));
  return { total, grade: gradeFor(total), items, remark: landingRemark(s) };
}

/** 依最需要改進的項目給一句講評 */
function landingRemark(s: LandingSample): string {
  if (s.tailStrike) return '接地時抬頭過大造成機尾觸地，拉平時俯仰角請控制在 7° 以內。';
  if (s.sinkRateFpm > 600) return '重落地！進場最後 50 呎請稍微帶桿拉平（flare），並把油門收到慢車。';
  if (s.bounces > 0) return '接地後彈跳，拉平後請保持姿態讓主輪自然接地，接地後放下機頭並使用減速板與反推。';
  if (s.touchdownDistanceM > 900) return '接地點太遠，跑道剩餘長度不足的風險高，請沿 3° 下滑道並以 PAPI 兩紅兩白進場。';
  if (s.touchdownDistanceM < 150) return '接地點太接近跑道頭，請以跑道頭後約 300 m 的瞄準點為目標。';
  if (s.centerlineOffsetM > 10) return '偏離中心線較多，五邊請提早對正跑道，以方向舵修正側風偏流。';
  if (s.sinkRateFpm > 360) return '接地略重，拉平時機可再提早一點。';
  if (Math.abs(s.rollDeg) > 3) return '接地時仍有坡度，請在拉平前把機翼改平。';
  return '漂亮的落地！下沉率、接地點與中心線都控制得很好。';
}
