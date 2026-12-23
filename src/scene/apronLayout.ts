import type { ParkedStand } from './airportSite';

/**
 * 停機坪作業配置（第五輪第二批）：依機位、機型與作業方式，排出地勤設備的位置與朝向。
 *
 * 機位座標：s＝距機鼻往機尾（公尺）、t＝往右舷為正。艙門、貨門、輪位、發動機與翼尖位置取自
 * tools/blender/build_apron_fleet.py 的停放客機模型；設備相對位置依一般過站作業的通用做法推估（需驗證）：
 * 旅客由左舷上下機（空橋或登機梯），餐勤、貨艙與加油都在右舷。
 */

/** 每個機位的作業方式（場站 extras.service）：b＝空橋、s＝登機梯、r＝遠端機位（登機梯＋接駁車）、n＝只停放 */
export type StandService = 'b' | 's' | 'r' | 'n';

/** 地勤設備種類，對應 gse_kit.glb 的 GSE_<種類>_LOD0／LOD1 */
export const GSE_KINDS = [
  'tug',
  'towbar',
  'belt',
  'tractor',
  'cart',
  'dolly',
  'loader',
  'catering',
  'cateringW',
  'fuel',
  'hydrant',
  'gpu',
  'stairs',
  'stairsW',
  'bus',
  'van',
  'cone',
  'chock',
] as const;
export type GseKind = (typeof GSE_KINDS)[number];

/** 小型物件：只在很近的距離顯示 */
export const GSE_SMALL: ReadonlySet<GseKind> = new Set<GseKind>(['cone', 'chock', 'towbar']);

export interface GseItem {
  kind: GseKind;
  /** 機場座標（公尺）：cross＝航向右側、along＝航向 */
  cross: number;
  along: number;
  /** 車頭方位（相對跑道航向，度） */
  bearing: number;
}

/** 過站作業（全套設備）、準備後推（拖桿與推機車就位）、停放待命 */
export type StandPhase = 'turnaround' | 'pushback' | 'idle';

/** 機型的關鍵位置（公尺，s＝距機鼻、t＝距中心線）；數值由停放客機模型量出 */
const BODY = {
  N: { noseGear: 4.86, mainGear: [[19.73, 3.96]], engine: [14.85, 6.0], tip: [24.3, 18.6], tail: 36.6, half: 18 },
  W: {
    noseGear: 7.5,
    mainGear: [
      [34.8, 5.4],
      [36.3, 5.4],
    ],
    engine: [24.83, 10.65],
    tip: [46, 33.1],
    tail: 66.5,
    half: 32.5,
  },
} as const;

/** 由機位序號得到固定的亂數序列（0–1），每次載入結果相同 */
export function standRandom(seed: number): () => number {
  let a = Math.imul(seed + 101, 0x9e3779b1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export function standPhase(seed: number): StandPhase {
  const r = standRandom(seed)();
  return r < 0.5 ? 'turnaround' : r < 0.7 ? 'pushback' : 'idle';
}

/** 排出一個已停放客機機位的地勤設備 */
export function planTurnaround(stand: ParkedStand, service: StandService, seed: number): GseItem[] {
  const [noseX, noseY, bearing, type] = stand;
  const b = (bearing * Math.PI) / 180;
  const sin = Math.sin(b);
  const cos = Math.cos(b);
  const rnd = standRandom(seed);
  const phase = standPhase(seed);
  rnd(); // 第一個亂數已用於作業階段
  const out: GseItem[] = [];
  /** 朝向：0＝同機鼻、−90＝由右舷朝機身、90＝由左舷朝機身 */
  const put = (kind: GseKind, s: number, t: number, turn = 0, jitter = 0) => {
    const js = jitter ? (rnd() - 0.5) * jitter : 0;
    const jt = jitter ? (rnd() - 0.5) * jitter : 0;
    const jr = jitter ? (rnd() - 0.5) * jitter * 6 : 0;
    out.push({
      kind,
      cross: noseX - sin * (s + js) + cos * (t + jt),
      along: noseY - cos * (s + js) - sin * (t + jt),
      bearing: (((bearing + turn + jr) % 360) + 360) % 360,
    });
  };
  /** 拖車頭與後方拖車（車頭朝機鼻方向） */
  const train = (kind: 'cart' | 'dolly', s: number, t: number, count: number) => {
    const pitch = kind === 'cart' ? 3.9 : 4.1;
    put('tractor', s, t);
    for (let i = 0; i < count; i++) put(kind, s + 3.97 + i * pitch, t);
  };
  const body = BODY[type];
  const wide = type === 'W';

  if (phase !== 'pushback') {
    for (const side of [-1, 1]) {
      put('cone', body.tip[0], side * body.tip[1], 0, 0.5);
      put('cone', body.engine[0] - 1.3, side * body.engine[1], 0, 0.4);
    }
    put('cone', body.tail, 0, 0, 0.5);
    put('cone', -1.6, 0, 0, 0.5);
    put('chock', body.noseGear, 0);
    for (const [s, t] of body.mainGear) for (const side of [-1, 1]) put('chock', s, side * t);
  }
  if (service === 'n') return out;

  if (phase === 'pushback') {
    // 拖桿一端接鼻輪、另一端接推機車（車頭朝向機身）
    const bar = body.noseGear - 3.15;
    put('towbar', bar, 0, 0);
    put('tug', bar - 6.15, 0, 180);
    if (rnd() < 0.5) put('van', -3.4, wide ? 11 : 9, 160, 1.5);
    return out;
  }
  if (rnd() < (phase === 'idle' ? 0.45 : 0.8)) put('gpu', wide ? 3.2 : 1.5, wide ? 5.2 : 4.2, 0, 0.6);
  if (phase === 'idle') {
    if (rnd() < 0.4) train(wide ? 'dolly' : 'cart', wide ? 6 : 2.5, wide ? 16 : 13.6, 2 + Math.floor(rnd() * 2));
    return out;
  }

  // 旅客上下機
  const stairs = wide ? 'stairsW' : 'stairs';
  const doorsT = wide ? -7.7 : -6.55;
  if (service !== 'b') {
    put(stairs, wide ? 7.6 : 5.2, doorsT, 90);
    if (wide || rnd() < 0.7) put(stairs, wide ? 21.3 : 29.4, wide ? doorsT : -6.3, 90);
    if (service === 'r') put('bus', 3.5, wide ? -17.5 : -14.4, rnd() < 0.5 ? 180 : 0, 1);
  }
  // 餐勤（右舷）
  if (wide) {
    put('cateringW', 7.6, 7.45, -90);
    if (rnd() < 0.6) put('cateringW', 51.1, 7.35, -90);
  } else if (rnd() < 0.75) put('catering', rnd() < 0.5 ? 5.2 : 29.4, 6.3, -90);
  // 貨艙與行李
  if (wide) {
    put('loader', 13.2, 6.35, -90);
    train('dolly', 7, 13.4, 3);
    if (rnd() < 0.7) {
      put('loader', 42.6, 6.35, -90);
      train('dolly', 38.6, 13.4, 2);
    }
    if (rnd() < 0.6) put('belt', 47.6, 6.0, -90);
  } else {
    const fore = rnd() < 0.6;
    if (fore) {
      put('belt', 8.9, 5.85, -90);
      train('cart', 2.9, 12.3, 2 + Math.floor(rnd() * 2));
    }
    if (!fore || rnd() < 0.6) {
      put('belt', 25.4, 5.85, -90);
      if (!fore) train('cart', 22.4, 12.6, 2);
    }
  }
  // 加油：多數機場有地下加油栓，少數用罐車
  if (rnd() < 0.7) {
    if (wide || rnd() < 0.65) put('hydrant', wide ? 36.5 : 17.6, wide ? 17.4 : 9.5);
    else put('fuel', 11.6, 16, 0);
  }
  if (rnd() < 0.3) put('van', -3.4, wide ? 11 : 9, 160, 1.5);
  return out;
}
