import type { WorldAirport } from '../sim/terrainData';
import {
  airportName,
  airportsByDistance,
  approachGeometry,
  bearingTo,
  chooseLandingEnd,
  formatHeading,
  formatKm,
  headingDiff,
  runwayEnds,
  windComponents,
  type RunwayEnd,
} from './navMath';
import { assignedHeading, speakFeet, speakHeading, speakKm, speakKnots, speakNumbers, speakRunway, zhInteger } from './radioPhrases';

// 塔台對話（純函式）：依玩家請求與飛機狀態產生雙方對話文字。
// 用語依使用者決定採純中文、數字一般念法；結構參考民航無線電通話「呼號＋單位＋指示」順序與複誦原則簡化
// （遊戲用，非正式管制用語）。自動發生的通話（移交、落地許可、他機對話）見 atcDirector.ts。
// speech 欄位由固定短句組成，數字一律用 radioPhrases.ts 轉成中文，念法一致且分段清楚。

/** 遊戲中本機呼號（虛構）；依機型由 setCallsign() 更換，匯入端讀到的是目前值 */
export let CALLSIGN = '藍天 320';
export let CALLSIGN_SPEECH = '藍天三二零';

/** 更換機型時設定呼號（機型目錄的 callsign），與機長廣播的航空公司一致 */
export function setCallsign(callsign: { text: string; speech: string }): void {
  CALLSIGN = callsign.text;
  CALLSIGN_SPEECH = callsign.speech;
}

export type TowerRequest =
  | 'takeoff'
  | 'landing'
  | 'weather'
  | 'nearest'
  | 'goAround'
  | 'radioCheck'
  | 'vacated'
  | 'emergency';

export interface TowerMenuItem {
  request: TowerRequest;
  label: string;
}

export interface TowerMenuContext {
  onGround: boolean;
  /** 本次飛行是否曾離地 */
  hasFlown: boolean;
  /** 塔台已指定落地跑道 */
  approachAssigned: boolean;
  /** 已宣告緊急狀況 */
  emergency: boolean;
}

/** 無線電選單：只列出目前用得到的項目，數字鍵依序選擇 */
export function towerMenuFor(ctx: TowerMenuContext): readonly TowerMenuItem[] {
  const weather: TowerMenuItem = { request: 'weather', label: '請求天氣報告' };
  const nearest: TowerMenuItem = { request: 'nearest', label: '詢問最近機場' };
  if (ctx.onGround) {
    return ctx.hasFlown
      ? [{ request: 'vacated', label: '報告脫離跑道' }, { request: 'takeoff', label: '請求再次起飛' }, weather, nearest]
      : [{ request: 'takeoff', label: '請求起飛許可' }, weather, nearest, { request: 'radioCheck', label: '無線電測試' }];
  }
  const items: TowerMenuItem[] = ctx.approachAssigned
    ? [{ request: 'landing', label: '報告位置、請求落地許可' }, { request: 'goAround', label: '報告重飛' }, weather, nearest]
    : [{ request: 'landing', label: '請求降落／進場引導' }, weather, nearest];
  if (!ctx.emergency) items.push({ request: 'emergency', label: '宣告緊急狀況' });
  return items;
}

export interface TowerContext {
  airports: readonly WorldAirport[];
  x: number;
  z: number;
  altitudeM: number;
  headingDeg: number;
  onGround: boolean;
  onRunway: boolean;
  groundSpeedKt: number;
  aglFeet: number;
  windFromDeg: number;
  windSpeedKt: number;
  /** 天候系統提供的額外描述（能見度、雲、降水等） */
  weatherExtra: string | null;
  /** 玩家在地圖選定的目的地機場 id */
  destinationId: string | null;
}

export interface TowerLine {
  text: string;
  speech: string;
}

/** 無線電發話者 */
export type RadioStation = 'tower' | 'approach' | 'ground' | 'pilot' | 'copilot' | 'traffic';

/** 許可取消或變更時對指引系統的影響 */
export type AtcEffect = 'takeoffCleared' | 'takeoffCancelled' | 'approachCancelled' | 'goAround';

/** 需要複誦的指示 */
export interface ReadbackSpec {
  /** 複誦內容（選單按鈕與本機發話） */
  readback: TowerLine;
  /** 玩家要求「請再說一次」時重複的內容 */
  repeat: TowerLine;
  station: RadioStation;
  /** 無法遵守時的回覆 */
  unable: { reply: TowerLine; effect: AtcEffect } | null;
}

export interface TowerReply {
  request: TowerRequest;
  pilot: TowerLine;
  tower: TowerLine;
  station: RadioStation;
  /** 許可是否核准（天氣、最近機場等資訊類請求為 true） */
  granted: boolean;
  /** 核准降落時指定的跑道端（指引系統據此給進場提示） */
  landingEnd: RunwayEnd | null;
  /** 是否為落地許可（尚在引導階段為 false） */
  clearedToLand: boolean;
  readback: ReadbackSpec | null;
}

export function towerName(airportId: string): string {
  if (airportId === 'main') return '主機場塔台';
  const n = airportName(airportId);
  return (n.endsWith('機場') ? n.slice(0, -2) : n) + '塔台';
}

/** 高度顯示（千分位） */
export function formatFeet(ft: number): string {
  return Math.round(ft).toLocaleString('en-US');
}

/** 風的描述；風速 < 3 kt 為靜風 */
export function windPhrase(fromDeg: number, speedKt: number): TowerLine {
  const kt = Math.round(speedKt);
  if (kt < 3) return { text: '風向不定、靜風', speech: '靜風' };
  const dir = Math.round(fromDeg / 10) * 10 || 360;
  return { text: `風 ${formatHeading(dir)} 度 ${kt} 節`, speech: `風${zhInteger(dir)}度，${speakKnots(kt)}` };
}

/** 側風、尾風提醒（側風 12 節或尾風 6 節以上；門檻為遊戲設計值） */
export function runwayWindAdvice(end: RunwayEnd, windFromDeg: number, windSpeedKt: number): TowerLine | null {
  const wc = windComponents(end.headingDeg, windFromDeg, windSpeedKt);
  const cross = Math.round(Math.abs(wc.cross));
  const tail = Math.round(-wc.head);
  if (tail >= 6) return line(`尾風約 ${tail} 節，注意滾行距離`, `尾風約${speakKnots(tail)}，注意滾行距離`);
  if (cross >= 12) return line(`側風約 ${cross} 節，注意修正`, `側風約${speakKnots(cross)}，注意修正`);
  return null;
}

export function line(text: string, speech?: string): TowerLine {
  return { text, speech: speech ?? text };
}

/** 以逗號串接多段用語（略過空段） */
export function joinLines(...parts: readonly (TowerLine | null)[]): TowerLine {
  const list = parts.filter((p): p is TowerLine => p !== null);
  return { text: list.map((p) => p.text).join('，'), speech: list.map((p) => p.speech).join('，') };
}

/** 句尾加句號 */
function end(l: TowerLine): TowerLine {
  return { text: `${l.text}。`, speech: l.speech };
}

/** 航管叫本機：「藍天 320，近場台」 */
export function callOwnship(unit: string): TowerLine {
  return line(`${CALLSIGN}，${unit}`, `${CALLSIGN_SPEECH}，${unit}`);
}

/** 複誦句：內容在前、呼號在後 */
export function readbackLine(content: TowerLine): TowerLine {
  return line(`${content.text}，${CALLSIGN}。`, `${content.speech}，${CALLSIGN_SPEECH}`);
}

export const APPROACH_UNIT = '近場台';
export const GROUND_UNIT = '地面台';

/** 落地許可（玩家請求與航管主動發出共用） */
export function landingClearance(
  rw: RunwayEnd,
  windFromDeg: number,
  windSpeedKt: number,
): { tower: TowerLine; readback: ReadbackSpec } {
  const cleared = line(`跑道 ${rw.runway} 可以落地`, `${speakRunway(rw.runway)}，可以落地`);
  const tower = end(
    joinLines(callOwnship(towerName(rw.airportId)), windPhrase(windFromDeg, windSpeedKt), cleared, runwayWindAdvice(rw, windFromDeg, windSpeedKt)),
  );
  return {
    tower,
    readback: {
      readback: readbackLine(cleared),
      repeat: end(joinLines(line(CALLSIGN, CALLSIGN_SPEECH), cleared)),
      station: 'tower',
      unable: {
        reply: line(
          `${CALLSIGN}，收到，重飛，保持跑道航向，爬升至 3,000 呎。`,
          `${CALLSIGN_SPEECH}，收到，重飛，保持跑道航向，爬升至三千呎`,
        ),
        effect: 'goAround',
      },
    },
  };
}

/** 最接近目前航向的跑道端（起飛用） */
export function departureEnd(
  ctx: Pick<TowerContext, 'airports' | 'x' | 'z' | 'headingDeg'>,
): RunwayEnd | null {
  const nearest = airportsByDistance(ctx.airports, ctx.x, ctx.z)[0];
  if (!nearest) return null;
  const ends = runwayEnds(nearest.airport);
  return ends.reduce((best, e) =>
    Math.abs(headingDiff(ctx.headingDeg, e.headingDeg)) < Math.abs(headingDiff(ctx.headingDeg, best.headingDeg)) ? e : best,
  );
}

function targetAirport(ctx: TowerContext): WorldAirport | null {
  if (ctx.destinationId) {
    const dest = ctx.airports.find((a) => a.id === ctx.destinationId);
    if (dest) return dest;
  }
  return airportsByDistance(ctx.airports, ctx.x, ctx.z)[0]?.airport ?? null;
}

/** 五邊進場定位點距跑道頭距離（公尺；約 5.4 浬，遊戲用） */
export const FINAL_FIX_M = 10_000;

/** 五邊定位點座標 */
export function finalFix(rw: RunwayEnd): { x: number; z: number } {
  const h = (rw.headingDeg * Math.PI) / 180;
  return { x: rw.thresholdX - Math.sin(h) * FINAL_FIX_M, z: rw.thresholdZ + Math.cos(h) * FINAL_FIX_M };
}

export function handleTowerRequest(request: TowerRequest, ctx: TowerContext): TowerReply {
  const base = {
    request,
    landingEnd: null as RunwayEnd | null,
    clearedToLand: false,
    readback: null as ReadbackSpec | null,
    station: 'tower' as RadioStation,
  };
  const own = line(CALLSIGN, CALLSIGN_SPEECH);
  const nearestAirport = airportsByDistance(ctx.airports, ctx.x, ctx.z)[0] ?? null;
  const nearestUnit = nearestAirport ? towerName(nearestAirport.airport.id) : '塔台';
  /** 不核准：說明原因 */
  const refuse = (unit: string, pilot: TowerLine, reason: string): TowerReply => ({
    ...base,
    pilot,
    granted: false,
    tower: end(joinLines(callOwnship(unit), line(reason))),
  });

  switch (request) {
    case 'takeoff': {
      const rw = departureEnd(ctx);
      const unit = rw ? towerName(rw.airportId) : '塔台';
      const pilot = end(joinLines(line(unit), own, line('跑道頭就位'), line('請求起飛')));
      if (!ctx.onGround) return refuse(unit, pilot, '你已在空中，維持目前高度，注意其他航空器');
      if (!ctx.onRunway || !rw) return refuse(unit, pilot, '請先滑行進入跑道，對正中心線，再請求起飛');
      if (ctx.groundSpeedKt > 40) return refuse(unit, pilot, '你正在高速滾行，請專心操作');
      const cleared = line(`跑道 ${rw.runway} 可以起飛`, `${speakRunway(rw.runway)}，可以起飛`);
      const climb = line('起飛後維持跑道航向，爬升至 3,000 呎', '起飛後維持跑道航向，爬升至三千呎');
      return {
        ...base,
        pilot,
        granted: true,
        tower: end(
          joinLines(
            callOwnship(unit),
            windPhrase(ctx.windFromDeg, ctx.windSpeedKt),
            cleared,
            climb,
            runwayWindAdvice(rw, ctx.windFromDeg, ctx.windSpeedKt),
          ),
        ),
        readback: {
          readback: readbackLine(joinLines(cleared, line('爬升至 3,000 呎', '爬升至三千呎'))),
          repeat: end(joinLines(own, cleared, climb)),
          station: 'tower',
          unable: { reply: end(joinLines(own, line('收到'), line('取消起飛許可'), line('在原位等待'))), effect: 'takeoffCancelled' },
        },
      };
    }

    case 'landing': {
      const ap = targetAirport(ctx);
      if (!ap) return { ...base, pilot: line('塔台，請求降落。'), granted: false, tower: line('目前沒有可用的機場。') };
      const unit = towerName(ap.id);
      const ask = line(`請求降落${airportName(ap.id)}`);
      if (ctx.onGround) return refuse(unit, end(joinLines(line(unit), own, ask)), '你目前在地面上，起飛後再請求進場');
      const rw = chooseLandingEnd(ap, ctx.headingDeg, ctx.windFromDeg, ctx.windSpeedKt);
      const g = approachGeometry(rw, ctx.x, ctx.z, ctx.altitudeM);
      const established =
        g.along < 0 && -g.along < 20_000 && Math.abs(g.locDevDeg) < 8 && Math.abs(headingDiff(ctx.headingDeg, rw.headingDeg)) < 30;
      if (established) {
        const clearance = landingClearance(rw, ctx.windFromDeg, ctx.windSpeedKt);
        const position = line(`五邊 ${formatKm(g.distanceM)} 公里`, `五邊${speakKm(g.distanceM)}`);
        return {
          ...base,
          pilot: end(joinLines(line(unit), own, position, line('請求落地'))),
          granted: true,
          tower: clearance.tower,
          landingEnd: rw,
          clearedToLand: true,
          readback: clearance.readback,
        };
      }
      // 尚未建立進場：由近場台引導至五邊定位點
      const fix = finalFix(rw);
      const heading = assignedHeading(bearingTo(ctx.x, ctx.z, fix.x, fix.z));
      const distFix = Math.hypot(fix.x - ctx.x, fix.z - ctx.z);
      const turn = turnPhrase(ctx.headingDeg, heading);
      // 五邊定位點高度：3° 下滑道約 2,000 呎；距離遠時先維持 4,000 呎
      const altFt = distFix > 25_000 ? 4000 : 2000;
      const vertical = verticalPhrase(ctx.altitudeM * 3.28084, altFt);
      const expect = line(`預計跑道 ${rw.runway} 進場`, `預計${speakRunway(rw.runway)}進場`);
      return {
        ...base,
        station: 'approach',
        pilot: end(joinLines(line(APPROACH_UNIT), own, ask)),
        granted: true,
        tower: end(
          joinLines(
            callOwnship(APPROACH_UNIT),
            line('雷達已識別'),
            expect,
            turn,
            line(`距五邊定位點 ${formatKm(distFix)} 公里`, `距五邊定位點${speakKm(distFix)}`),
            vertical,
          ),
        ),
        landingEnd: rw,
        readback: {
          readback: readbackLine(joinLines(turn, vertical)),
          repeat: end(joinLines(own, turn, vertical, expect)),
          station: 'approach',
          unable: {
            reply: end(joinLines(own, line('收到'), line('保持目前航向與高度'), line('準備好再呼叫'))),
            effect: 'approachCancelled',
          },
        },
      };
    }

    case 'weather': {
      const pilot = end(joinLines(line(nearestUnit), own, line('請求天氣報告')));
      const parts: (TowerLine | null)[] = [callOwnship(nearestUnit), windPhrase(ctx.windFromDeg, ctx.windSpeedKt)];
      if (ctx.weatherExtra) parts.push(line(ctx.weatherExtra, speakNumbers(ctx.weatherExtra).replace(/\s+/g, '')));
      // 側風提醒：以最近機場、與航向較一致的跑道端計算
      if (nearestAirport && ctx.windSpeedKt >= 3) {
        const rw = chooseLandingEnd(nearestAirport.airport, ctx.headingDeg, ctx.windFromDeg, ctx.windSpeedKt);
        const cross = Math.round(Math.abs(windComponents(rw.headingDeg, ctx.windFromDeg, ctx.windSpeedKt).cross));
        if (cross >= 10) {
          parts.push(line(`跑道 ${rw.runway} 側風約 ${cross} 節，注意修正`, `${speakRunway(rw.runway)}，側風約${speakKnots(cross)}，注意修正`));
        }
      }
      return { ...base, pilot, granted: true, tower: end(joinLines(...parts)) };
    }

    case 'nearest': {
      const unit = ctx.onGround ? nearestUnit : APPROACH_UNIT;
      const pilot = end(joinLines(line(unit), own, line('詢問最近機場')));
      if (!nearestAirport) return { ...base, pilot, granted: false, tower: line('目前沒有可用的機場。') };
      const describe = (prefix: string, b: { name: string; bearingDeg: number; distanceM: number }) =>
        line(
          `${prefix}${b.name}，方位 ${formatHeading(assignedHeading(b.bearingDeg))}，距離 ${formatKm(b.distanceM)} 公里`,
          `${prefix}${b.name}，方位${zhInteger(assignedHeading(b.bearingDeg))}度，距離${speakKm(b.distanceM)}`,
        );
      const dest = ctx.destinationId
        ? airportsByDistance(ctx.airports, ctx.x, ctx.z).find((b) => b.airport.id === ctx.destinationId)
        : undefined;
      return {
        ...base,
        station: ctx.onGround ? 'tower' : 'approach',
        pilot,
        granted: true,
        tower: end(
          joinLines(
            callOwnship(unit),
            // 就在機場上時報方位距離沒有意義
            nearestAirport.distanceM < 3000 ? line(`你目前位於${nearestAirport.name}`) : describe('最近機場為', nearestAirport),
            dest && dest.airport !== nearestAirport.airport ? describe('目的地', dest) : null,
          ),
        ),
      };
    }

    case 'goAround': {
      const pilot = end(joinLines(line(nearestUnit), own, line('重飛')));
      if (ctx.onGround) return refuse(nearestUnit, pilot, '你目前在地面上');
      return {
        ...base,
        pilot,
        granted: true,
        tower: end(
          joinLines(callOwnship(nearestUnit), line('收到'), line('保持跑道航向'), line('爬升至 3,000 呎', '爬升至三千呎'), line('準備好再請求進場')),
        ),
      };
    }

    case 'radioCheck':
      return {
        ...base,
        pilot: end(joinLines(line(nearestUnit), own, line('無線電測試'), line('聽到請回答'))),
        granted: true,
        tower: end(joinLines(callOwnship(nearestUnit), line('聽到'), line('信號清晰'))),
      };

    case 'vacated': {
      const pilot = end(joinLines(line(GROUND_UNIT), own, line('已脫離跑道')));
      if (ctx.onRunway || !ctx.onGround) {
        return { ...refuse(GROUND_UNIT, pilot, ctx.onGround ? '你仍在跑道上，請繼續滑行脫離' : '你仍在空中，落地後再報告'), station: 'ground' };
      }
      return {
        ...base,
        station: 'ground',
        pilot,
        granted: true,
        tower: end(joinLines(callOwnship(GROUND_UNIT), line('收到'), line('滑行到停機位'), line('本次飛行辛苦了'))),
      };
    }

    case 'emergency': {
      const pilot = end(joinLines(line('緊急狀況'), line('緊急狀況'), own, line('請求優先落地')));
      if (ctx.onGround || !nearestAirport) {
        return refuse(nearestUnit, pilot, '收到，請停在原地，收油門到慢車，消防救護已出動');
      }
      const rw = chooseLandingEnd(nearestAirport.airport, ctx.headingDeg, ctx.windFromDeg, ctx.windSpeedKt);
      const heading = assignedHeading(nearestAirport.bearingDeg);
      return {
        ...base,
        station: 'approach',
        pilot,
        granted: true,
        landingEnd: rw,
        tower: end(
          joinLines(
            callOwnship(APPROACH_UNIT),
            line('收到緊急狀況'),
            line(`${nearestAirport.name}優先落地`),
            line(`航向 ${formatHeading(heading)}`, speakHeading(heading)),
            line(`距離 ${formatKm(nearestAirport.distanceM)} 公里`, `距離${speakKm(nearestAirport.distanceM)}`),
            line(`跑道 ${rw.runway}`, speakRunway(rw.runway)),
            line('消防救護已待命'),
          ),
        ),
      };
    }
  }
}

/** 轉向指示：差 10 度以內為「保持航向」 */
export function turnPhrase(currentHeadingDeg: number, assigned: number): TowerLine {
  const off = headingDiff(currentHeadingDeg, assigned);
  const verb = Math.abs(off) <= 10 ? '保持' : off > 0 ? '右轉' : '左轉';
  return line(`${verb}航向 ${formatHeading(assigned)}`, `${verb}${speakHeading(assigned)}`);
}

/** 高度指示：與指定高度差 300 呎以內為「保持」 */
export function verticalPhrase(currentFt: number, assignedFt: number): TowerLine {
  const d = assignedFt - currentFt;
  const verb = Math.abs(d) <= 300 ? '保持' : d > 0 ? '爬升至' : '下降至';
  return line(`${verb} ${formatFeet(assignedFt)} 呎`, `${verb}${speakFeet(assignedFt)}`);
}
