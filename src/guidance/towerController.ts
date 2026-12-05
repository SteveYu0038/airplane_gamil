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

// 塔台對話（純函式）：依玩家請求與飛機狀態產生雙方對話文字。
// 用語依使用者決定採純中文、數字一般念法；結構參考民航無線電通話「呼號＋單位＋指示」順序簡化（遊戲用，非正式管制用語）。

/** 遊戲中本機呼號（虛構） */
export const CALLSIGN = '藍天 320';
const CALLSIGN_SPEECH = '藍天三二零';

export type TowerRequest = 'takeoff' | 'landing' | 'weather' | 'nearest' | 'goAround';

export const TOWER_REQUEST_LABELS: Readonly<Record<TowerRequest, string>> = {
  takeoff: '請求起飛許可',
  landing: '請求降落／進場引導',
  weather: '請求天氣報告',
  nearest: '詢問最近機場',
  goAround: '報告重飛',
};

/** 無線電選單順序（數字鍵 1～5） */
export const TOWER_MENU: readonly TowerRequest[] = ['takeoff', 'landing', 'weather', 'nearest', 'goAround'];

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

export interface TowerReply {
  request: TowerRequest;
  pilot: TowerLine;
  tower: TowerLine;
  /** 許可是否核准（天氣、最近機場等資訊類請求為 true） */
  granted: boolean;
  /** 核准降落時指定的跑道端（指引系統據此給進場提示） */
  landingEnd: RunwayEnd | null;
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
  return { text: `風 ${formatHeading(dir)} 度 ${kt} 節`, speech: `風 ${dir} 度 ${kt} 節` };
}

function line(text: string, speech?: string): TowerLine {
  return { text, speech: speech ?? text };
}

function join(a: TowerLine, b: TowerLine, sep = '，'): TowerLine {
  return { text: a.text + sep + b.text, speech: a.speech + sep + b.speech };
}

/** 最接近目前航向的跑道端（起飛用） */
function departureEnd(ctx: TowerContext): RunwayEnd | null {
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

export function handleTowerRequest(request: TowerRequest, ctx: TowerContext): TowerReply {
  const call = (unit: string) => ({ text: `${CALLSIGN}，${unit}`, speech: `${CALLSIGN_SPEECH}，${unit}` });
  const base = { request, landingEnd: null as RunwayEnd | null };

  switch (request) {
    case 'takeoff': {
      const end = departureEnd(ctx);
      const unit = end ? towerName(end.airportId) : '塔台';
      const pilot = line(`${unit}，${CALLSIGN}，跑道頭就位，請求起飛。`, `${unit}，${CALLSIGN_SPEECH}，請求起飛`);
      if (!ctx.onGround) {
        return { ...base, pilot, granted: false, tower: join(call(unit), line('你已在空中，維持目前高度並注意其他航空器。')) };
      }
      if (!ctx.onRunway || !end) {
        return { ...base, pilot, granted: false, tower: join(call(unit), line('請先滑行進入跑道並對正中心線，再請求起飛。')) };
      }
      if (ctx.groundSpeedKt > 40) {
        return { ...base, pilot, granted: false, tower: join(call(unit), line('你正在高速滾行，請專心操作。')) };
      }
      const wind = windPhrase(ctx.windFromDeg, ctx.windSpeedKt);
      const tower = join(
        join(call(unit), wind),
        line(`跑道 ${end.runway} 可以起飛，起飛後維持跑道航向爬升至 3,000 呎。`, `跑道 ${end.runway} 可以起飛，起飛後維持跑道航向，爬升至 3000 呎`),
      );
      return { ...base, pilot, granted: true, tower };
    }

    case 'landing': {
      const ap = targetAirport(ctx);
      if (!ap) {
        return { ...base, pilot: line('塔台，請求降落。'), granted: false, tower: line('目前沒有可用的機場。') };
      }
      const unit = towerName(ap.id);
      const pilot = line(`${unit}，${CALLSIGN}，請求降落${airportName(ap.id)}。`, `${unit}，${CALLSIGN_SPEECH}，請求降落`);
      if (ctx.onGround) {
        return { ...base, pilot, granted: false, tower: join(call(unit), line('你目前在地面上，起飛後再請求進場。')) };
      }
      const end = chooseLandingEnd(ap, ctx.headingDeg, ctx.windFromDeg, ctx.windSpeedKt);
      const g = approachGeometry(end, ctx.x, ctx.z, ctx.altitudeM);
      const wind = windPhrase(ctx.windFromDeg, ctx.windSpeedKt);
      const established =
        g.along < 0 && -g.along < 20_000 && Math.abs(g.locDevDeg) < 8 && Math.abs(headingDiff(ctx.headingDeg, end.headingDeg)) < 30;
      if (established) {
        const tower = join(
          join(call(unit), line(`跑道 ${end.runway} 可以落地`)),
          join(wind, line(`距離 ${formatKm(g.distanceM)} 公里。`, `距離 ${formatKm(g.distanceM)} 公里`)),
        );
        return { ...base, pilot, granted: true, tower, landingEnd: end };
      }
      // 尚未建立進場：引導至五邊定位點
      const h = (end.headingDeg * Math.PI) / 180;
      const fixX = end.thresholdX - Math.sin(h) * FINAL_FIX_M;
      const fixZ = end.thresholdZ + Math.cos(h) * FINAL_FIX_M;
      const brg = bearingTo(ctx.x, ctx.z, fixX, fixZ);
      const distFix = Math.hypot(fixX - ctx.x, fixZ - ctx.z);
      // 五邊定位點高度：3° 下滑道約 2,000 呎；距離遠時先維持 4,000 呎
      const altFt = distFix > 25_000 ? 4000 : 2000;
      const tower = join(
        join(call(unit), line(`預計跑道 ${end.runway} 進場`)),
        line(
          `請飛航向 ${formatHeading(brg)}，前往五邊定位點，距離 ${formatKm(distFix)} 公里，下降並維持 ${formatFeet(altFt)} 呎，${wind.text}。`,
          `請飛航向 ${Math.round(brg)} 度，前往五邊定位點，距離 ${formatKm(distFix)} 公里，下降並維持 ${altFt} 呎，${wind.speech}`,
        ),
      );
      return { ...base, pilot, granted: true, tower, landingEnd: end };
    }

    case 'weather': {
      const nearest = airportsByDistance(ctx.airports, ctx.x, ctx.z)[0];
      const unit = nearest ? towerName(nearest.airport.id) : '塔台';
      const pilot = line(`${unit}，${CALLSIGN}，請求天氣報告。`, `${unit}，${CALLSIGN_SPEECH}，請求天氣`);
      let report = join(call(unit), windPhrase(ctx.windFromDeg, ctx.windSpeedKt));
      if (ctx.weatherExtra) report = join(report, line(ctx.weatherExtra));
      // 側風提醒：以最近機場、與航向較一致的跑道端計算
      if (nearest && ctx.windSpeedKt >= 3) {
        const end = chooseLandingEnd(nearest.airport, ctx.headingDeg, ctx.windFromDeg, ctx.windSpeedKt);
        const wc = windComponents(end.headingDeg, ctx.windFromDeg, ctx.windSpeedKt);
        if (Math.abs(wc.cross) >= 10) {
          report = join(report, line(`跑道 ${end.runway} 側風約 ${Math.round(Math.abs(wc.cross))} 節，注意修正`));
        }
      }
      report = { text: report.text + '。', speech: report.speech };
      return { ...base, pilot, granted: true, tower: report };
    }

    case 'nearest': {
      const list = airportsByDistance(ctx.airports, ctx.x, ctx.z);
      const pilot = line(`塔台，${CALLSIGN}，詢問最近機場。`, `塔台，${CALLSIGN_SPEECH}，詢問最近機場`);
      if (list.length === 0) return { ...base, pilot, granted: false, tower: line('目前沒有可用的機場。') };
      const n = list[0];
      let tower = join(
        call(towerName(n.airport.id)),
        line(
          `最近機場為${n.name}，方位 ${formatHeading(n.bearingDeg)}，距離 ${formatKm(n.distanceM)} 公里`,
          `最近機場為${n.name}，方位 ${Math.round(n.bearingDeg)} 度，距離 ${formatKm(n.distanceM)} 公里`,
        ),
      );
      const dest = ctx.destinationId ? list.find((b) => b.airport.id === ctx.destinationId) : undefined;
      if (dest && dest !== n) {
        tower = join(
          tower,
          line(
            `目的地${dest.name}方位 ${formatHeading(dest.bearingDeg)}，距離 ${formatKm(dest.distanceM)} 公里`,
            `目的地${dest.name}方位 ${Math.round(dest.bearingDeg)} 度，距離 ${formatKm(dest.distanceM)} 公里`,
          ),
        );
      }
      return { ...base, pilot, granted: true, tower: { text: tower.text + '。', speech: tower.speech } };
    }

    case 'goAround': {
      const nearest = airportsByDistance(ctx.airports, ctx.x, ctx.z)[0];
      const unit = nearest ? towerName(nearest.airport.id) : '塔台';
      const pilot = line(`${unit}，${CALLSIGN}，重飛。`, `${unit}，${CALLSIGN_SPEECH}，重飛`);
      if (ctx.onGround) {
        return { ...base, pilot, granted: false, tower: join(call(unit), line('你目前在地面上。')) };
      }
      const tower = join(
        call(unit),
        line(
          '收到重飛，推油門到起飛推力、抬頭約 15 度，正爬升後收起落架，爬升至 3,000 呎後再次請求進場。',
          '收到重飛，推油門到起飛推力，抬頭約十五度，正爬升後收起落架，爬升至 3000 呎後再次請求進場',
        ),
      );
      return { ...base, pilot, granted: true, tower };
    }
  }
}
