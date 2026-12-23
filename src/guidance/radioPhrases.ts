import { normalizeHeading } from './navMath';

// 無線電用語的數字與單位念法（純函式）。
// 朗讀文字一律先轉成中文數字，並以逗號分成固定的短句（「風三百四十度」「八節」「跑道三六」），原因：
// 1. 各家語音引擎念阿拉伯數字的方式不一（例如「36」可能念成「三十六」或「三六」），先轉中文結果才一致。
// 2. 逗號處會自然停頓，航向、高度、跑道分段念出，比一長串容易聽清楚。
// 依使用者決定（2026-11）數字採一般念法，不用「洞、么、拐」。

const DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

/** 逐位念（跑道編號、呼號）：'36' → 三六 */
export function zhDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => DIGITS[Number(d)]);
}

/** 0～9999 的一段；兩百、兩千用「兩」 */
function section(n: number): string {
  const units = ['千', '百', '十', ''];
  const divs = [1000, 100, 10, 1];
  let out = '';
  let pendingZero = false;
  for (let i = 0; i < 4; i++) {
    const d = Math.floor(n / divs[i]) % 10;
    if (d === 0) {
      if (out) pendingZero = true;
      continue;
    }
    if (pendingZero) out += '零';
    pendingZero = false;
    // 十幾：開頭的「一十」省略為「十」
    if (divs[i] === 10 && d === 1 && !out) out += '十';
    else out += (d === 2 && divs[i] >= 100 ? '兩' : DIGITS[d]) + units[i];
  }
  return out;
}

/** 整數一般念法：3000 → 三千、250 → 兩百五十、12 → 十二（支援到 99,999,999） */
export function zhInteger(value: number): string {
  const n = Math.round(value);
  if (n < 0) return `負${zhInteger(-n)}`;
  if (n === 0) return '零';
  if (n >= 10_000) {
    const hi = Math.floor(n / 10_000);
    const lo = n % 10_000;
    return `${hi === 2 ? '兩' : section(hi)}萬${lo === 0 ? '' : (lo < 1000 ? '零' : '') + section(lo)}`;
  }
  return section(n);
}

/** 後面接單位的數量：2 → 兩（兩節、兩公里），其餘同 zhInteger；小數念「點」 */
export function zhQuantity(value: number, fractionDigits = 0): string {
  const fixed = value.toFixed(fractionDigits);
  const [whole, frac] = fixed.split('.');
  const n = Number(whole);
  if (frac && Number(frac) > 0) return `${zhInteger(n)}點${zhDigits(frac.replace(/0+$/, ''))}`;
  return n === 2 ? '兩' : zhInteger(n);
}

/** 把一般文字中的阿拉伯數字換成中文念法（天候描述、任務提示等自由文字） */
export function speakNumbers(text: string): string {
  return text
    .replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/\d+(?:\.\d+)?/g, (m) => {
      const [, frac = ''] = m.split('.');
      return zhQuantity(Number(m), Math.min(frac.length, 2));
    });
}

/** 航管給的航向取 5 度倍數（實務上航向指示多為 5 的倍數，遊戲簡化），範圍 5～360 */
export function assignedHeading(deg: number): number {
  const h = Math.round(normalizeHeading(deg) / 5) * 5;
  return h === 0 ? 360 : h;
}

export const speakHeading = (deg: number): string => `航向${zhInteger(assignedHeading(deg))}度`;
export const speakRunway = (designator: string): string => `跑道${zhDigits(designator)}`;
export const speakFeet = (ft: number): string => `${zhInteger(ft)}呎`;
export const speakKnots = (kt: number): string => `${zhQuantity(Math.round(kt))}節`;

/** 距離：10 公里以上取整數、100 公里以上取 10 的倍數，以下取一位小數（不足 0.1 視為 0.1） */
export function speakKm(meters: number): string {
  const km = meters / 1000;
  if (km >= 100) return `${zhInteger(Math.round(km / 10) * 10)}公里`;
  if (km >= 9.95) return `${zhInteger(Math.round(km))}公里`;
  return `${zhQuantity(Math.max(0.1, km), 1)}公里`;
}
