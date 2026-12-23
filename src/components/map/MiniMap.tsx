// 右下角常駐小地圖：圓形雷達式地圖 + 羅盤環，可切換「航向朝上／北方朝上」與顯示範圍。
// 以 requestAnimationFrame 直接繪製 Canvas（約 20 fps），文字資訊每 0.25 秒更新，不觸發 React 重新渲染。

import React, { useEffect, useRef, useState } from 'react';
import {
  bearingTo,
  cardinal8,
  distanceM,
  etaSeconds,
  formatBearing,
  formatDistanceShort,
  formatEta,
  nearestPoi,
  relativeBearingDeg,
  type MapView,
  type NavPoi,
} from '../../game/navMath';
import { getMapRaster } from './mapRaster';
import {
  drawAircraft,
  drawAirports,
  drawBoundary,
  drawLandmarks,
  drawMission,
  drawRaster,
  drawSkyIsles,
  drawTargetLine,
  drawTrack,
  fitCanvas,
  haloText,
  MAP_COLORS,
  type MapDataSource,
} from './mapDraw';

/** 可選的顯示半徑（公尺） */
export const MINIMAP_RANGES_M = [2500, 5000, 10000, 20000, 40000] as const;

interface MiniMapProps {
  source: MapDataSource;
  target: NavPoi | null;
  northUp: boolean;
  onToggleNorthUp: () => void;
  onOpenMap: () => void;
}

const FRAME_MS = 50;
const INFO_MS = 250;

export const MiniMap: React.FC<MiniMapProps> = ({ source, target, northUp, onToggleNorthUp, onOpenMap }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const [rangeIdx, setRangeIdx] = useState(2);
  // 繪圖迴圈讀取最新設定（避免每次切換都重建迴圈）
  const stateRef = useRef({ northUp, target, rangeM: MINIMAP_RANGES_M[rangeIdx] as number });
  stateRef.current = { northUp, target, rangeM: MINIMAP_RANGES_M[rangeIdx] };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let lastDraw = 0;
    let lastInfo = 0;
    const home = source.pois.find((p) => p.id === 'apt_main') ?? null;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - lastDraw < FRAME_MS) return;
      lastDraw = now;
      const pose = source.getPose();
      if (!pose) return;
      const { northUp: nUp, target: tgt, rangeM } = stateRef.current;
      const { w, h, dpr } = fitCanvas(canvas);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) / 2 - 1;
      const rMap = R - 2;
      const upDeg = nUp ? 0 : pose.headingDeg;
      const view: MapView = {
        centerX: pose.x,
        centerZ: pose.z,
        pxPerM: rMap / rangeM,
        upDeg,
        originPx: cx,
        originPy: cy,
      };

      // --- 地圖本體（裁切成圓形） ---
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#10293c';
      ctx.fillRect(0, 0, w, h);
      drawRaster(ctx, getMapRaster(), view, R * 1.5);
      if (getMapRaster().hasSkyIsles) drawSkyIsles(ctx, view);
      // 略為壓暗，讓疊加物件更醒目
      ctx.fillStyle = 'rgba(4, 16, 22, 0.18)';
      ctx.fillRect(0, 0, w, h);
      drawBoundary(ctx, view, source.boundaryRadiusM);
      drawTrack(ctx, view, source.track, pose);
      drawMission(ctx, view, source.getMissionOverlay(), 10);
      const labelClip = { cx, cy, r: rMap - 30 };
      drawLandmarks(ctx, view, source.pois, { cities: rangeM >= 20000, fontPx: 10, useShortName: true, highlightId: tgt?.id, labelClip });
      drawAirports(ctx, view, source.pois, { labels: true, fontPx: 10, highlightId: tgt?.id, labelClip });
      if (tgt) drawTargetLine(ctx, view, pose, tgt);
      drawAircraft(ctx, view, pose, 18, rMap * 0.35);
      ctx.restore();

      // --- 羅盤環：每 10° 一刻度，30° 長刻度，東南西北標字 ---
      ctx.save();
      ctx.translate(cx, cy);
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let d = 0; d < 360; d += 10) {
        const a = ((d - upDeg) * Math.PI) / 180;
        const len = d % 90 === 0 ? 0 : d % 30 === 0 ? 7 : 4;
        if (len === 0) continue;
        ctx.beginPath();
        ctx.moveTo(Math.sin(a) * R, -Math.cos(a) * R);
        ctx.lineTo(Math.sin(a) * (R - len), -Math.cos(a) * (R - len));
        ctx.strokeStyle = 'rgba(209, 250, 229, 0.8)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      const cardinals: Array<[string, number]> = [
        ['北', 0],
        ['東', 90],
        ['南', 180],
        ['西', 270],
      ];
      for (const [t, d] of cardinals) {
        const a = ((d - upDeg) * Math.PI) / 180;
        const rr = R - 9;
        haloText(
          ctx,
          t,
          Math.sin(a) * rr,
          -Math.cos(a) * rr,
          d === 0 ? MAP_COLORS.north : '#ecfdf5',
          `800 ${d === 0 ? 13 : 11}px "Noto Sans TC", sans-serif`,
        );
      }
      // 航向朝上時，在頂端畫航向基準標記
      if (!nUp) {
        ctx.beginPath();
        ctx.moveTo(0, -R + 1);
        ctx.lineTo(-5, -R - 6);
        ctx.lineTo(5, -R - 6);
        ctx.closePath();
        ctx.fillStyle = MAP_COLORS.aircraft;
        ctx.fill();
      }

      // --- 範圍外的機場與目的地：在圓周內側畫方向指示 ---
      const edgeTargets: NavPoi[] = source.pois.filter((p) => p.kind === 'airport');
      if (tgt && tgt.kind !== 'airport') edgeTargets.push(tgt);
      for (const p of edgeTargets) {
        const dist = distanceM(pose.x, pose.z, p.x, p.z);
        if (dist * view.pxPerM < rMap - 12) continue;
        const brg = bearingTo(pose.x, pose.z, p.x, p.z);
        const a = ((brg - upDeg) * Math.PI) / 180;
        const isTgt = p.id === tgt?.id;
        const color = isTgt ? MAP_COLORS.target : '#f8fafc';
        const rr = R - 20;
        const px = Math.sin(a) * rr;
        const py = -Math.cos(a) * rr;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.lineTo(4.5, 2);
        ctx.lineTo(-4.5, 2);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.strokeStyle = MAP_COLORS.textHalo;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fill();
        ctx.restore();
        const lx = Math.sin(a) * (rr - 15);
        const ly = -Math.cos(a) * (rr - 15);
        haloText(ctx, `${p.shortName} ${(dist / 1000).toFixed(0)}k`, lx, ly, color, `700 9px "Noto Sans TC", sans-serif`);
      }
      ctx.restore();

      // --- 文字資訊（降低更新頻率） ---
      if (now - lastInfo >= INFO_MS && infoRef.current) {
        lastInfo = now;
        const lines: string[] = [];
        lines.push(`航向 ${formatBearing(pose.headingDeg)}（${cardinal8(pose.headingDeg)}）`);
        if (home) {
          const dHome = distanceM(home.x, home.z, pose.x, pose.z);
          lines.push(
            dHome < 1500
              ? '位置：主機場範圍內'
              : `位置：主機場${cardinal8(bearingTo(home.x, home.z, pose.x, pose.z))}方 ${formatDistanceShort(dHome)}`,
          );
        }
        const near = nearestPoi(source.pois, pose.x, pose.z, 'airport');
        if (near) {
          lines.push(`最近機場：${near.poi.shortName} ${formatBearing(near.bearing)} ${formatDistanceShort(near.distance)}`);
        }
        const rows: Array<{ text: string; color?: string }> = lines.map((text) => ({ text }));
        if (tgt) {
          const d = distanceM(pose.x, pose.z, tgt.x, tgt.z);
          const b = bearingTo(pose.x, pose.z, tgt.x, tgt.z);
          const rel = relativeBearingDeg(b, pose.headingDeg);
          const turn = Math.abs(rel) < 5 ? '正前方' : rel > 0 ? `右轉 ${Math.round(rel)}°` : `左轉 ${Math.round(-rel)}°`;
          rows.push({ text: `目的地 ${tgt.shortName}：${formatBearing(b)} ${formatDistanceShort(d)}`, color: MAP_COLORS.target });
          rows.push({ text: `${turn}・預計 ${formatEta(etaSeconds(d, pose.groundSpeedKt))}`, color: MAP_COLORS.target });
        }
        // 以 textContent 寫入（不經 innerHTML）
        infoRef.current.replaceChildren(
          ...rows.map((r) => {
            const div = document.createElement('div');
            div.textContent = r.text;
            if (r.color) div.style.color = r.color;
            return div;
          }),
        );
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [source]);

  const rangeKm = MINIMAP_RANGES_M[rangeIdx] / 1000;

  return (
    <aside
      className="fixed bottom-3 right-3 z-20 flex items-start gap-3 pointer-events-none select-none"
      aria-label="小地圖"
      data-testid="minimap"
    >
      <div
        ref={infoRef}
        className="w-[196px] px-2 py-1 bg-[#051419]/80 border border-emerald-400/40 text-[10.5px] leading-[1.45] text-emerald-100 font-telemetry hud-text-shadow"
      />
      <div className="relative w-[150px] h-[150px] shrink-0">
        <canvas ref={canvasRef} className="w-full h-full rounded-full shadow-lg" />
        <button
          type="button"
          tabIndex={-1}
          title="切換小地圖顯示範圍（半徑）"
          onClick={(e) => {
            e.currentTarget.blur();
            setRangeIdx((i) => (i + 1) % MINIMAP_RANGES_M.length);
          }}
          className="pointer-events-auto absolute -top-2 -left-4 px-1.5 py-0.5 text-[10px] font-telemetry bg-[#06181e]/90 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-900/70 cursor-pointer"
        >
          {rangeKm} km
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="切換北方朝上／航向朝上（N 鍵）"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleNorthUp();
          }}
          className="pointer-events-auto absolute -top-2 -right-1 px-1.5 py-0.5 text-[10px] bg-[#06181e]/90 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-900/70 cursor-pointer"
        >
          {northUp ? '北朝上' : '航向朝上'}
        </button>
        <button
          type="button"
          tabIndex={-1}
          title="開啟全景地圖（M 鍵）"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenMap();
          }}
          className="pointer-events-auto absolute -bottom-1 -left-6 px-1.5 py-0.5 text-[10px] bg-[#06181e]/90 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-900/70 cursor-pointer"
        >
          全景地圖 M
        </button>
      </div>
    </aside>
  );
};
