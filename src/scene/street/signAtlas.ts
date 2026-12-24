import * as THREE from 'three';

/**
 * 直立招牌的圖樣（執行期以 canvas 畫成一張 1024×1024 貼圖，沒有圖檔）。
 * 內容只有行業的通用名稱，不使用任何商號或商標；每格寬高比 1:4。
 */

interface Art {
  text: string;
  bg: string;
  fg: string;
  /** 外框或上下色帶的顏色 */
  trim: string;
  band?: boolean;
}

export const SIGN_ARTS: readonly Art[] = [
  { text: '牙醫診所', bg: '#f2f2ee', fg: '#1769a8', trim: '#1769a8' },
  { text: '中醫', bg: '#1f6b3a', fg: '#f6efc8', trim: '#f6efc8' },
  { text: '藥局', bg: '#f4f4ef', fg: '#c62020', trim: '#1c8a45', band: true },
  { text: '眼鏡', bg: '#12427c', fg: '#ffffff', trim: '#f0c22c' },
  { text: '早餐店', bg: '#f3b81f', fg: '#a81414', trim: '#a81414' },
  { text: '便當', bg: '#c4231b', fg: '#fff3c4', trim: '#fff3c4' },
  { text: '牛肉麵', bg: '#a01512', fg: '#ffe36b', trim: '#ffe36b', band: true },
  { text: '茶飲', bg: '#2c7d5b', fg: '#ffffff', trim: '#cfe8d8' },
  { text: '髮廊', bg: '#26242a', fg: '#f1d9e2', trim: '#d24a7c' },
  { text: '機車行', bg: '#f3f2ec', fg: '#17408f', trim: '#d8231f', band: true },
  { text: '五金行', bg: '#f6d532', fg: '#1b1b1b', trim: '#1b1b1b' },
  { text: '補習班', bg: '#f5f4ee', fg: '#c21d1d', trim: '#c21d1d' },
  { text: '洗衣店', bg: '#2f86c4', fg: '#ffffff', trim: '#ffffff' },
  { text: '書局', bg: '#f1eee2', fg: '#20563f', trim: '#20563f', band: true },
  { text: '銀樓', bg: '#8f0f12', fg: '#f4cf57', trim: '#f4cf57' },
  { text: '通訊行', bg: '#e8571c', fg: '#ffffff', trim: '#ffffff', band: true },
];
export const SIGN_COLS = 8;
export const SIGN_ROWS = 2;
const SIZE = 1024;

export function createSignAtlas(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d');
  const [w, h] = [SIZE / SIGN_COLS, SIZE / SIGN_ROWS];
  if (g) {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    SIGN_ARTS.forEach((a, i) => {
      const x = (i % SIGN_COLS) * w;
      const y = Math.floor(i / SIGN_COLS) * h;
      g.fillStyle = a.bg;
      g.fillRect(x, y, w, h);
      if (a.band) {
        g.fillStyle = a.trim;
        g.fillRect(x, y, w, 44);
        g.fillRect(x, y + h - 44, w, 44);
      } else {
        g.strokeStyle = a.trim;
        g.lineWidth = 7;
        g.strokeRect(x + 9, y + 9, w - 18, h - 18);
      }
      g.fillStyle = a.fg;
      const n = a.text.length;
      const top = a.band ? 58 : 30;
      const step = (h - top * 2) / n;
      const px = Math.min(96, step * 0.92);
      g.font = `900 ${px}px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", "Heiti TC", sans-serif`;
      for (let k = 0; k < n; k++) g.fillText(a.text[k], x + w / 2, y + top + step * (k + 0.5), w - 26);
    });
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.name = 'StreetSigns';
  return t;
}
