/** 座艙顯示器共用的繪製工具與色彩（A320 256² 與 A350 4:3 畫面共用） */

export const GREEN = '#3cf06a';
export const CYAN = '#3fd7ff';
export const AMBER = '#ffb020';
export const WHITE = '#f2f5f7';
export const RED = '#ff3b30';
export const YELLOW = '#ffd60a';
export const GREY = '#55606a';
export const SKY = '#2a7fd4';
export const GROUND = '#7a4a22';
export const TAPE_BG = '#1a2229';
export const SCREEN_BG = '#05080b';

export function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  color: string,
  size = 16,
  align: CanvasTextAlign = 'center'
): void {
  ctx.fillStyle = color;
  ctx.font = `bold ${size}px "Menlo", "Consolas", monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(s, x, y);
}

/** 航向三位數字串（000～359） */
export function hdg3(deg: number): string {
  return String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0');
}

/** −180～180 的相對角度 */
export function relAngle(deg: number, ref: number): number {
  return ((deg - ref + 540) % 360) - 180;
}
