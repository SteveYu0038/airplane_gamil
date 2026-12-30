import type { WeatherPreset } from '../../sim/weather';
import { airportName } from '../navMath';
import { speakNumbers, zhDigits } from '../radioPhrases';
import { airportNameEn, type Sight } from './cabinPlaces';

// 機長對乘客廣播的內容（純函式）：每則先中文、再英文，兩種語言說同一件事。
// - 內容順序參考實際航班：問候與航班、目的地與時間、天氣、請乘客配合的事項、致謝。
// - 每句獨立朗讀並顯示成一行字幕，長度控制在約 6 秒內，讓塔台與報高可以在句子之間插話。
// - 用語不含管制或技術術語，語氣平穩；數字、機場、天氣都取自遊戲當下的狀態。

export type CabinLang = 'zh' | 'en';

export interface CabinLine {
  lang: CabinLang;
  /** 字幕 */
  text: string;
  /** 朗讀文字 */
  speech: string;
}

export type AnnouncementId =
  | 'welcome'
  | 'takeoff'
  | 'departed'
  | 'cruise'
  | 'sight'
  | 'turbulence'
  | 'emergency'
  | 'goAround'
  | 'descent'
  | 'landing'
  | 'arrival';

/** 航班資料：航空公司皆為虛構 */
export interface CabinFlight {
  airline: { zh: string; en: string };
  /** 班機號碼（數字） */
  number: string;
}

export interface CabinWeather {
  preset: WeatherPreset;
  /** 預期會明顯晃動（雷雨或中度亂流） */
  bumpy: boolean;
}

const EN_DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'] as const;

/** 英文逐位念班機號碼：'350' → three five zero */
export function enDigits(value: string): string {
  return [...value].map((c) => EN_DIGITS[Number(c)] ?? c).join(' ');
}

/** 中文句：朗讀文字把阿拉伯數字換成中文念法 */
function zh(text: string, speech?: string): CabinLine {
  return { lang: 'zh', text, speech: speech ?? speakNumbers(text).replace(/\s+/g, '') };
}

function en(text: string, speech?: string): CabinLine {
  return { lang: 'en', text, speech: speech ?? text };
}

const minutesEn = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;

/** 朗讀時間估計（秒）：中文約每秒 5 字、英文約每秒 2.5 字；用於沒有語音時的字幕節奏 */
export function cabinLineSec(l: CabinLine): number {
  return l.lang === 'zh' ? 0.5 + l.speech.length * 0.2 : 0.5 + l.speech.split(/\s+/).length * 0.4;
}

export interface WelcomeContext {
  flight: CabinFlight;
  evening: boolean;
  destinationId: string | null;
  /** 預估飛行時間（分鐘）；沒有目的地時為 null */
  minutes: number | null;
  weather: CabinWeather;
}

function greeting(evening: boolean): { zh: string; en: string } {
  return evening ? { zh: '各位貴賓晚安', en: 'Good evening' } : { zh: '各位貴賓您好', en: 'Good day' };
}

const ROUTE_WEATHER: Readonly<Record<WeatherPreset, { zh: string; en: string }>> = {
  clear: { zh: '航路上天氣晴朗，預期飛行平穩。', en: 'The weather along our route is clear, and we expect a smooth flight.' },
  cloudy: { zh: '航路上雲量較多，可能會有輕微晃動。', en: 'There is some cloud along the way, so we may feel a few light bumps.' },
  overcast: { zh: '航路上是陰天，可能會有輕微晃動。', en: 'It is overcast along our route, so we may feel a few light bumps.' },
  rain: { zh: '航路上有雨，途中可能會有些晃動。', en: 'We expect some rain along the way, and it may be a little bumpy.' },
  thunderstorm: { zh: '附近有雷雨，途中可能會有明顯的晃動。', en: 'There are thunderstorms in the area, so please expect some bumps along the way.' },
  fog: { zh: '機場附近有霧，我們會依儀器飛行，請放心。', en: 'There is fog around the airport, and we will be flying on instruments today.' },
};

function routeWeather(w: CabinWeather): readonly [CabinLine, CabinLine] {
  if (w.bumpy && w.preset !== 'thunderstorm') {
    return [zh('今天氣流不太穩定，途中可能會有些晃動。'), en('The air is a little unsettled today, so please expect some bumps.')];
  }
  const t = ROUTE_WEATHER[w.preset];
  return [zh(t.zh), en(t.en)];
}

const DESTINATION_WEATHER: Readonly<Record<WeatherPreset, { zh: string; en: string }>> = {
  clear: { zh: '目的地目前天氣晴朗。', en: 'The weather at our destination is clear.' },
  cloudy: { zh: '目的地目前多雲。', en: 'The weather at our destination is partly cloudy.' },
  overcast: { zh: '目的地目前是陰天。', en: 'It is overcast at our destination.' },
  rain: { zh: '目的地目前有雨，請準備好雨具。', en: 'It is raining at our destination, so please have your umbrella ready.' },
  thunderstorm: { zh: '目的地附近目前有雷雨。', en: 'There are thunderstorms near our destination.' },
  fog: { zh: '目的地目前有霧。', en: 'It is foggy at our destination.' },
};

function destinationWeather(w: CabinWeather): readonly [CabinLine, CabinLine] {
  const t = DESTINATION_WEATHER[w.preset];
  return [zh(t.zh), en(t.en)];
}

/** 航班問候：歡迎詞與巡航廣播（起飛前沒聽到歡迎詞時）共用 */
function welcomeLines(flight: CabinFlight, evening: boolean, destinationId: string | null): { zh: CabinLine; en: CabinLine[] } {
  const g = greeting(evening);
  const { airline, number } = flight;
  const to = destinationId ? ` to ${airportNameEn(destinationId)}` : '';
  return {
    zh: zh(
      `${g.zh}，我是機長，歡迎搭乘${airline.zh} ${number} 班機。`,
      `${g.zh}，我是機長，歡迎搭乘${airline.zh}${zhDigits(number)}班機`,
    ),
    en: [
      en(`${g.en}, ladies and gentlemen, this is your captain speaking.`),
      en(`Welcome aboard ${airline.en} flight ${number}${to}.`, `Welcome aboard ${airline.en} flight ${enDigits(number)}${to}.`),
    ],
  };
}

/** 起飛前：歡迎、航程與天氣 */
export function welcomeScript(c: WelcomeContext): CabinLine[] {
  const hello = welcomeLines(c.flight, c.evening, c.destinationId);
  const [wZh, wEn] = routeWeather(c.weather);
  const timed = c.destinationId !== null && c.minutes !== null;
  return [
    hello.zh,
    timed
      ? zh(`今天我們將飛往${airportName(c.destinationId!)}，飛行時間大約 ${c.minutes} 分鐘。`)
      : zh('今天是一趟觀光飛行，希望您喜歡窗外的風景。'),
    wZh,
    zh('我們即將起飛，請繫好安全帶，豎直椅背，並收好桌板。'),
    ...hello.en,
    timed
      ? en(`Our flying time today will be about ${minutesEn(c.minutes!)}.`)
      : en('Today is a scenic flight, and we hope you enjoy the view.'),
    wEn,
    en('Before take-off, please fasten your seat belt, and stow your tray table.'),
  ];
}

/** 起飛：請客艙組員就座（乘客也會從客艙喇叭聽到） */
export function takeoffScript(): CabinLine[] {
  return [zh('客艙組員請就座，準備起飛。'), en('Cabin crew, please take your seats for take-off.')];
}

/** 起飛後爬升 */
export function departedScript(): CabinLine[] {
  return [
    zh('各位貴賓，我們已經順利起飛，目前正在爬升。'),
    zh('安全帶指示燈熄滅前，請留在座位上，並繫好安全帶。'),
    en('Ladies and gentlemen, we have taken off and are now climbing.'),
    en('Please stay in your seat with your seat belt fastened until the sign is switched off.'),
  ];
}

export interface CruiseContext {
  flight: CabinFlight;
  evening: boolean;
  /** 起飛前沒有播完歡迎詞：在此補上航班問候 */
  introduce: boolean;
  destinationId: string | null;
  minutes: number | null;
  altitudeFt: number;
  groundSpeedKt: number;
  weather: CabinWeather;
}

/** 巡航：高度、速度、抵達時間、目的地天氣、安全帶 */
export function cruiseScript(c: CruiseContext): CabinLine[] {
  const ft = Math.round(c.altitudeFt / 100) * 100;
  const m = Math.round((ft * 0.3048) / 50) * 50;
  const kmh = Math.round((c.groundSpeedKt * 1.852) / 10) * 10;
  const n = (v: number) => v.toLocaleString('en-US');
  const g = greeting(c.evening);
  const hello = welcomeLines(c.flight, c.evening, c.destinationId);
  const [wZh, wEn] = destinationWeather(c.weather);
  const timed = c.destinationId !== null && c.minutes !== null;
  return [
    c.introduce ? hello.zh : zh(`${g.zh}，這是機長廣播。`),
    zh(`目前的飛行高度是 ${n(ft)} 呎，大約 ${n(m)} 公尺。`),
    zh(`地面速度是每小時 ${kmh} 公里。`),
    ...(timed ? [zh(`預計大約 ${c.minutes} 分鐘後，抵達${airportName(c.destinationId!)}。`), wZh] : []),
    c.weather.bumpy
      ? zh('安全帶指示燈仍然亮著，請留在座位上，並繫好安全帶。')
      : zh('安全帶指示燈已經熄滅，就座時仍請您繫好安全帶。'),
    ...(c.introduce ? hello.en : [en(`${g.en}, ladies and gentlemen, this is your captain speaking.`)]),
    en(`We are now flying at ${n(ft)} feet, or about ${n(m)} metres.`),
    en(`Our ground speed is ${kmh} kilometres per hour.`),
    ...(timed ? [en(`We expect to arrive at ${airportNameEn(c.destinationId!)} in about ${minutesEn(c.minutes!)}.`), wEn] : []),
    c.weather.bumpy
      ? en('The seat belt sign is still on, so please stay in your seat.')
      : en('The seat belt sign is now off, but please keep your belt fastened while seated.'),
  ];
}

/** 沿途景點 */
export function sightScript(s: Sight, side: 'left' | 'right'): CabinLine[] {
  return [
    zh(`各位貴賓，飛機${side === 'left' ? '左' : '右'}側可以看到${s.zh}。`),
    zh(s.noteZh),
    en(`Ladies and gentlemen, on the ${side} side, you can see ${s.en}.`),
    en(s.noteEn),
  ];
}

/** 前方氣流不穩定 */
export function turbulenceScript(): CabinLine[] {
  return [
    zh('各位貴賓，前方氣流不太穩定，安全帶指示燈已經亮起。'),
    zh('請回到座位，繫好安全帶，並暫停使用洗手間。'),
    en('Ladies and gentlemen, we are expecting some turbulence, and the seat belt sign is on.'),
    en('Please return to your seat, fasten your seat belt, and do not use the lavatories.'),
  ];
}

/** 宣告緊急狀況後 */
export function emergencyScript(airportId: string): CabinLine[] {
  return [
    zh('各位貴賓，這是機長廣播，飛機有狀況需要檢查。'),
    zh(`為了安全起見，我們將優先降落在${airportName(airportId)}。`),
    zh('請保持冷靜，繫好安全帶，並依照客艙組員的指示行動。'),
    en('Ladies and gentlemen, this is the captain. We have a technical matter to check.'),
    en(`As a precaution, we will be landing at ${airportNameEn(airportId)} as soon as possible.`),
    en('Please stay calm, keep your seat belt fastened, and follow the cabin crew’s instructions.'),
  ];
}

/** 重飛後 */
export function goAroundScript(): CabinLine[] {
  return [
    zh('各位貴賓，這是機長廣播，我們剛才中止了降落。'),
    zh('這是正常的安全程序，飛機一切正常，請放心。'),
    zh('我們會重新進場，請繼續繫好安全帶。'),
    en('Ladies and gentlemen, this is the captain. We have just discontinued our landing.'),
    en('This is a normal safety procedure, and there is no cause for concern.'),
    en('We will make another approach shortly. Please keep your seat belt fastened.'),
  ];
}

export interface DescentContext {
  airportId: string;
  minutes: number;
  /** 飛機已經在下降（否則說「即將開始下降」） */
  started: boolean;
  weather: CabinWeather;
  /** 巡航廣播沒有說過目的地天氣 */
  tellWeather: boolean;
}

/** 開始下降 */
export function descentScript(c: DescentContext): CabinLine[] {
  const [wZh, wEn] = destinationWeather(c.weather);
  return [
    zh(c.started ? '各位貴賓，我們已經開始下降。' : '各位貴賓，我們即將開始下降。'),
    zh(`大約 ${c.minutes} 分鐘後，將降落在${airportName(c.airportId)}。`),
    ...(c.tellWeather ? [wZh] : []),
    zh('請回到座位，繫好安全帶，豎直椅背，並收好桌板。'),
    zh('客艙組員，請準備降落。'),
    en(c.started ? 'Ladies and gentlemen, we have started our descent.' : 'Ladies and gentlemen, we will shortly begin our descent.'),
    en(`We will be landing at ${airportNameEn(c.airportId)} in about ${minutesEn(c.minutes)}.`),
    ...(c.tellWeather ? [wEn] : []),
    en('Please return to your seat, fasten your seat belt, and stow your tray table.'),
    en('Cabin crew, please prepare for landing.'),
  ];
}

/** 最後進場；沒播過下降廣播時（例如由五邊進場開始）補上乘客提醒 */
export function landingScript(remindPassengers: boolean): CabinLine[] {
  return [
    ...(remindPassengers ? [zh('各位貴賓，我們即將降落，請確認安全帶已經繫好。')] : []),
    zh('客艙組員請就座，準備降落。'),
    ...(remindPassengers ? [en('Ladies and gentlemen, we will be landing shortly. Please check your seat belt.')] : []),
    en('Cabin crew, please take your seats for landing.'),
  ];
}

export interface ArrivalContext {
  flight: CabinFlight;
  airportId: string;
  evening: boolean;
  /** 重落地：向乘客致歉 */
  hard: boolean;
  weather: CabinWeather;
}

/** 落地後滑行 */
export function arrivalScript(c: ArrivalContext): CabinLine[] {
  const wet = c.weather.preset === 'rain' || c.weather.preset === 'thunderstorm';
  return [
    zh(`各位貴賓，歡迎來到${airportName(c.airportId)}。`),
    ...(c.hard ? [zh('剛才落地時震動比較大，如果讓您受到驚嚇，我們深感抱歉。')] : []),
    zh('飛機完全停妥、安全帶指示燈熄滅前，請留在座位上。'),
    ...(wet ? [zh('外面正在下雨，下機時請留意腳步。')] : []),
    zh(`感謝您搭乘${c.flight.airline.zh}，${c.evening ? '祝您有個愉快的夜晚' : '祝您有美好的一天'}。`),
    en(`Ladies and gentlemen, welcome to ${airportNameEn(c.airportId)}.`),
    ...(c.hard ? [en('We apologise for the firm landing just now.')] : []),
    en('Please remain seated until we have stopped and the seat belt sign is off.'),
    ...(wet ? [en('It is raining outside, so please watch your step as you leave.')] : []),
    en(`Thank you for flying with ${c.flight.airline.en}, and have a pleasant ${c.evening ? 'evening' : 'day'}.`),
  ];
}
