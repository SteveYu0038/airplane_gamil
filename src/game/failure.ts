import type { CrashInfo } from '../sim/flightPhysics';
import type { AircraftConfig } from '../sim/aircraftConfig';
import type { AircraftGuideSpeeds } from '../sim/aircraftCatalog';
import { configSpeedKt } from '../guidance/flightTargets';
import type { MissionFailCode } from './missions/missionTypes';

// 失敗說明（純函式，可單元測試）：把撞擊當下的狀態或任務失敗原因，換成「發生什麼」與「下次怎麼做」。
// 文字以一般用語為主，數字取自該機型的物理設定與建議速度。

export interface FailureReport {
  title: string;
  /** 發生什麼，一到兩句 */
  cause: string;
  /** 下次怎麼做，依重要性排序 */
  advice: string[];
}

/** 失敗畫面需要的全部資訊 */
export interface FlightFailure extends FailureReport {
  /** false = 任務失敗但飛機完好 */
  crashed: boolean;
  missionTitle: string | null;
  /** 最近檢查點的說明；沒有檢查點時為 null */
  checkpointLabel: string | null;
}

export interface FailureContext {
  /** 墜毀時為撞擊當下的狀態；只有任務失敗時為 null */
  crash: CrashInfo | null;
  /** 任務失敗的種類；自由飛行為 null */
  failCode: MissionFailCode | null;
  /** 任務提供的失敗原因文字 */
  failReason: string | null;
  config: AircraftConfig;
  guide: AircraftGuideSpeeds;
}

const FT_PER_M = 3.28084;
/** 坡度超過此值視為傾斜接地（度） */
const BANKED_DEG = 6;
/** 下沉率超過此值視為撞擊，而非落地（呎／分） */
const IMPACT_FPM = 1800;

const fpm = (n: number) => `每分鐘 ${(Math.round(n / 10) * 10).toLocaleString('en-US')} 呎`;

const FLARE = (g: AircraftGuideSpeeds) => `離地約 ${g.flareStartFt} 呎時輕拉機頭並收油門，讓下沉慢下來再接地。`;
const GLIDE = '進場時看跑道旁的四個燈（PAPI）：兩白兩紅是正確高度，全紅表示太低。';
const STALL_RECOVERY = '速度過低會失速：先推機頭、把油門推到最大，速度恢復後再拉起。';

function explainCrash(c: CrashInfo, config: AircraftConfig, guide: AircraftGuideSpeeds): FailureReport {
  const advice: string[] = [];
  const banked = Math.abs(c.bankDeg) >= BANKED_DEG;
  const side = c.bankDeg > 0 ? '右' : '左';
  if (c.stalled) advice.push(STALL_RECOVERY);

  if (c.cause === 'obstacle') {
    return {
      title: `撞上${c.part ?? '障礙物'}`,
      cause: `飛機以 ${Math.round(c.indicatedKt)} 節的速度撞上空中的實體。`,
      advice: [...advice, '島嶼、石橋、尖塔與光環的環身都是實體；從光環中央通過，並與島嶼保持 300 公尺以上。', `轉彎前先減速到約 ${configSpeedKt(1, guide)} 節，轉彎半徑較小，比較容易對準。`].slice(0, 3),
    };
  }

  if (c.cause === 'water') {
    return {
      title: '飛機落入海面',
      cause: c.stalled ? '飛機失速後掉入海中。' : `飛機以${fpm(c.sinkRateFpm)}的速度下降，碰到海面。`,
      advice: [...advice, '海面上不容易判斷高度，請看右側高度表；低於 500 呎時推油門並拉起機頭。', GLIDE].slice(0, 3),
    };
  }

  if (!c.gearDown && c.cause === 'belly') {
    return {
      title: '沒有放下起落架',
      cause: `起落架仍在收起位置，機腹以${fpm(c.sinkRateFpm)}的速度撞上地面。`,
      advice: [...advice, '進場前按 G 放下起落架，並確認右側狀態列的起落架顯示「放下」。', FLARE(guide)].slice(0, 3),
    };
  }

  // 高下沉率一律視為撞擊地面：先觸地的部位對玩家沒有幫助
  if (c.sinkRateFpm >= IMPACT_FPM) {
    return {
      title: '撞上地面',
      cause: c.stalled ? `飛機失速，以${fpm(c.sinkRateFpm)}的速度墜落。` : `飛機以${fpm(c.sinkRateFpm)}的速度下降，來不及拉起。`,
      advice: [...advice, '下降時每分鐘不超過 1,000 呎，並提早把機頭拉回水平。', '在山區保持比前方地形高 1,000 呎以上。'].slice(0, 3),
    };
  }

  if (c.cause === 'gear') {
    const limit = config.ground.crashSinkRate * FT_PER_M * 60;
    return {
      title: '落地過重，起落架損毀',
      cause: `接地時的下沉速度為${fpm(c.sinkRateFpm)}，超過起落架能承受的約${fpm(limit)}。`,
      advice: [...advice, FLARE(guide), `最後進場保持約 ${guide.vapp} 節；速度太低時飛機會下沉得更快。`, GLIDE].slice(0, 3),
    };
  }

  if (banked && c.cause === 'structure') {
    const what = c.part?.startsWith('engine') ? '發動機' : '翼尖';
    return {
      title: `機翼傾斜接地，${what}碰到地面`,
      cause: `接地時機翼向${side}傾斜 ${Math.round(Math.abs(c.bankDeg))} 度，${side}側${what}先碰到地面。`,
      advice: [...advice, '離地 100 呎以下只做小幅修正，接地前先把機翼改平。', '來不及改平或偏離跑道時，推滿油門重飛再試一次。'].slice(0, 3),
    };
  }

  if (c.part?.startsWith('nose') || c.pitchDeg < -3) {
    return {
      title: '機頭先碰到地面',
      cause: `接地時機頭朝下 ${Math.round(Math.abs(Math.min(0, c.pitchDeg)))} 度，機頭先碰到地面。`,
      advice: [...advice, '接地前保持機頭略為朝上，讓主輪先著地。', FLARE(guide)].slice(0, 3),
    };
  }

  return {
    title: '機身碰到地面',
    cause: `${c.gearDown ? '' : '起落架仍在收起位置，'}機身以${fpm(c.sinkRateFpm)}的速度碰到地面。`,
    advice: [...advice, ...(c.gearDown ? [] : ['進場前按 G 放下起落架。']), '離開跑道後的地面並不平整，請在跑道上接地。', FLARE(guide)].slice(0, 3),
  };
}

export function explainFailure(ctx: FailureContext): FailureReport {
  if (ctx.crash) return explainCrash(ctx.crash, ctx.config, ctx.guide);
  const cause = ctx.failReason ?? '任務條件沒有達成。';
  switch (ctx.failCode) {
    case 'earlyLanding':
      return {
        title: '還沒飛完航線就落地',
        cause: '任務的航點尚未全部通過，飛機已經接地。',
        advice: ['依左上角的目標順序飛行，洋紅色光柱是下一個航點。', '高度過低時推油門，把機頭拉到約 8 度爬升。'],
      };
    case 'gearUp':
      return {
        title: '沒有放下起落架',
        cause: '接地時起落架尚未完全放下。',
        advice: ['進場前按 G 放下起落架，完全放下需要數秒，請提早操作。', '確認右側狀態列的起落架顯示「放下」再繼續下降。'],
      };
    case 'wrongAirport':
      return { title: '降落在其他機場', cause: `${cause}。`, advice: ['按 M 開啟全景地圖確認目的地位置，地圖開啟時飛行會暫停。', '進場前核對右下角小地圖的目的地方位與距離。'] };
    case 'offRunway':
      return {
        title: '沒有在跑道上接地',
        cause: '主輪接地的位置在跑道外。',
        advice: ['五邊提早對準跑道中心線，越接近跑道修正幅度越小。', GLIDE, '離地 200 呎仍未對準時，推滿油門重飛。'],
      };
    case 'excursion':
      return {
        title: '衝出跑道',
        cause: '落地後在減速完成前離開了跑道。',
        advice: ['接地後按住 B 煞車；進場前按 K 可預設自動煞車。', '以 A、D 鍵小幅修正方向，讓機頭保持在中心線。', '在跑道頭後方不遠處接地，留下足夠的減速距離。'],
      };
    default:
      return { title: '任務失敗', cause: `${cause}`, advice: ['可從檢查點再試一次，或回到起點重新開始。'] };
  }
}
