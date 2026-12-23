import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { worldToScreen, type MapView, type NavPoi } from '../../game/navMath';
import { fitCanvas, drawRaster } from '../map/mapDraw';
import { getMapRaster } from '../map/mapRaster';
import { drawMapImages, loadMapImage, satelliteImagesIn, viewFrame } from '../map/satelliteTiles';
import { LABEL_GAP, placeLabels, type LabelSide } from './labelPlacement';

// 起飛地點總覽圖：所有機場標在台灣地圖上，點選即為出發機場或目的地。

/** 機場外圍保留的範圍（公尺），讓標籤與海岸線有空間 */
const PAD_X_M = 22_000;
const PAD_Z_M = 16_000;

/** 監看容器大小（CSS 像素） */
export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** 底圖範圍外的顏色，與底圖的深海色相同 */
const SEA = '#102a40';

/** 以地圖底圖填滿畫布；satellite 為 true 時，衛星影像載入後改用影像（載入失敗則維持底圖） */
export function useRasterCanvas(view: MapView | null, w: number, h: number, satellite = false) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !view || w === 0 || h === 0) return;
    const { dpr } = fitCanvas(canvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, w, h);
    drawRaster(ctx, getMapRaster(), view, Math.hypot(w, h) / 2 + 4);
    if (!satellite) return;

    let cancelled = false;
    const rect = viewFrame(view, w, h);
    const images = satelliteImagesIn(rect);
    void Promise.allSettled(images.map((i) => loadMapImage(i.url))).then((results) => {
      if (cancelled) return;
      const loaded = results.flatMap((r, i) => (r.status === 'fulfilled' ? [{ image: r.value, info: images[i] }] : []));
      if (loaded.length === 0) return;
      drawMapImages(ctx, loaded, rect, w, h);
      // 壓暗影像，讓跑道、航線與文字清楚
      ctx.fillStyle = 'rgba(4, 20, 26, 0.28)';
      ctx.fillRect(0, 0, w, h);
      canvas.dataset.satellite = String(loaded.length);
    });
    return () => {
      cancelled = true;
    };
  }, [view, w, h, satellite]);
  return canvasRef;
}

interface DepartureMapProps {
  airports: readonly NavPoi[];
  departureId: string;
  destinationId: string | null;
  /** 點選機場時設定出發地或目的地 */
  picking: 'departure' | 'destination';
  onPick: (airportId: string) => void;
}

const LABEL_POSITION: Record<LabelSide, React.CSSProperties> = {
  right: { left: `calc(50% + ${LABEL_GAP}px)`, top: '50%', transform: 'translateY(-50%)' },
  left: { right: `calc(50% + ${LABEL_GAP}px)`, top: '50%', transform: 'translateY(-50%)' },
  top: { left: '50%', bottom: `calc(50% + ${LABEL_GAP}px)`, transform: 'translateX(-50%)' },
  bottom: { left: '50%', top: `calc(50% + ${LABEL_GAP}px)`, transform: 'translateX(-50%)' },
};

const airportId = (p: NavPoi) => p.id.replace(/^apt_/, '');

export function DepartureMap({ airports, departureId, destinationId, picking, onPick }: DepartureMapProps) {
  const [boxRef, { w, h }] = useElementSize<HTMLDivElement>();

  const view = useMemo<MapView | null>(() => {
    if (w === 0 || h === 0 || airports.length === 0) return null;
    const xs = airports.map((a) => a.x);
    const zs = airports.map((a) => a.z);
    const x0 = Math.min(...xs) - PAD_X_M;
    const x1 = Math.max(...xs) + PAD_X_M;
    const z0 = Math.min(...zs) - PAD_Z_M;
    const z1 = Math.max(...zs) + PAD_Z_M;
    return { centerX: (x0 + x1) / 2, centerZ: (z0 + z1) / 2, pxPerM: Math.min(w / (x1 - x0), h / (z1 - z0)), upDeg: 0, originPx: w / 2, originPy: h / 2 };
  }, [airports, w, h]);
  const canvasRef = useRasterCanvas(view, w, h);

  const points = useMemo(() => {
    if (!view) return [];
    const pts = airports.map((poi) => {
      const [x, y] = worldToScreen(view, poi.x, poi.z);
      return { poi, id: airportId(poi), x, y };
    });
    const sides = placeLabels(pts.map((p) => ({ x: p.x, y: p.y, text: p.poi.shortName })), w);
    return pts.map((p, i) => ({ ...p, side: sides[i] }));
  }, [airports, view, w]);

  const from = points.find((p) => p.id === departureId);
  const to = points.find((p) => p.id === destinationId);

  return (
    <div ref={boxRef} className="relative h-full min-h-[300px] w-full overflow-hidden border border-emerald-500/35 bg-[#0b2232]" data-testid="departure-map">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {from && to && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
          <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#04141a" strokeWidth={5} strokeOpacity={0.6} />
          <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#f0abfc" strokeWidth={2} strokeDasharray="7 5" />
        </svg>
      )}
      {points.map(({ poi, id, x, y, side }) => {
        const isFrom = id === departureId;
        const isTo = id === destinationId;
        const disabled = picking === 'destination' && isFrom;
        const dot = isFrom
          ? 'h-4 w-4 border-[#04161b] bg-emerald-300 ring-2 ring-emerald-200'
          : isTo
            ? 'h-4 w-4 border-[#04161b] bg-fuchsia-300 ring-2 ring-fuchsia-200'
            : poi.fictional
              ? 'h-3 w-3 border-[#04161b] bg-amber-300 group-hover:ring-2 group-hover:ring-amber-200'
              : 'h-3 w-3 border-[#04161b] bg-white group-hover:ring-2 group-hover:ring-cyan-200';
        return (
          <button
            key={poi.id}
            type="button"
            disabled={disabled}
            data-departure-option={id}
            aria-pressed={picking === 'departure' ? isFrom : isTo}
            title={poi.fictional ? `${poi.name}（虛構）` : poi.name}
            onClick={() => onPick(id)}
            style={{ left: x, top: y }}
            className="group absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            <span className={`block rounded-full border-2 ${dot}`} />
            <span
              style={LABEL_POSITION[side]}
              className={`absolute whitespace-nowrap px-1 text-xs font-bold leading-5 ${
                isFrom ? 'bg-emerald-300 text-[#04161b]' : isTo ? 'bg-fuchsia-300 text-[#04161b]' : 'bg-[#04141a]/75 text-emerald-50 group-hover:bg-[#04141a]'
              }`}
            >
              {poi.shortName}
            </span>
          </button>
        );
      })}
    </div>
  );
}
