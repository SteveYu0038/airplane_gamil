// 地圖標籤擺放：依序嘗試右、左、上、下，取第一個不蓋到其他標籤與圓點的位置。

export type LabelSide = 'right' | 'left' | 'top' | 'bottom';

export interface LabelPoint {
  x: number;
  y: number;
  text: string;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const CHAR_W = 12;
const PAD_W = 8;
const LABEL_H = 20;
/** 圓點中心到標籤的距離 */
export const LABEL_GAP = 12;
const DOT_R = 9;
const SIDES: readonly LabelSide[] = ['right', 'left', 'top', 'bottom'];

function labelBox(p: LabelPoint, side: LabelSide): Box {
  const w = p.text.length * CHAR_W + PAD_W;
  if (side === 'right') return { x0: p.x + LABEL_GAP, x1: p.x + LABEL_GAP + w, y0: p.y - LABEL_H / 2, y1: p.y + LABEL_H / 2 };
  if (side === 'left') return { x0: p.x - LABEL_GAP - w, x1: p.x - LABEL_GAP, y0: p.y - LABEL_H / 2, y1: p.y + LABEL_H / 2 };
  const y0 = side === 'top' ? p.y - LABEL_GAP - LABEL_H : p.y + LABEL_GAP;
  return { x0: p.x - w / 2, x1: p.x + w / 2, y0, y1: y0 + LABEL_H };
}

const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** 每個點的標籤方向；全部位置都會重疊時取重疊面積最小者 */
export function placeLabels(points: readonly LabelPoint[], width: number): LabelSide[] {
  const dots: Box[] = points.map((p) => ({ x0: p.x - DOT_R, x1: p.x + DOT_R, y0: p.y - DOT_R, y1: p.y + DOT_R }));
  const placed: Box[] = [];
  return points.map((p, i) => {
    let best: { side: LabelSide; box: Box; cost: number } | null = null;
    for (const side of SIDES) {
      const box = labelBox(p, side);
      const outside = Math.max(0, -box.x0) + Math.max(0, box.x1 - width);
      const cost =
        outside * LABEL_H + placed.reduce((s, b) => s + area(box, b), 0) + dots.reduce((s, b, j) => (j === i ? s : s + area(box, b)), 0);
      if (!best || cost < best.cost) best = { side, box, cost };
      if (cost === 0) break;
    }
    placed.push(best!.box);
    return best!.side;
  });
}
