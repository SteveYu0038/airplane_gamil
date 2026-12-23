// 全景地圖（M 鍵開關）：北方朝上的台灣全島地圖，顯示本機位置、航向、飛行航跡、機場、地標、城市與任務航線。
// 滾輪縮放、拖曳平移、點選機場或地標設為「目的地」（小地圖與指引會顯示直飛方位）。
// 地圖開啟時飛行自動暫停，關閉後從原處繼續（見 src/game/shell.ts）。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  bearingTo,
  cardinal8,
  distanceM,
  etaSeconds,
  formatBearing,
  formatDistance,
  formatEta,
  nearestPoi,
  niceScaleBar,
  screenToWorld,
  worldToScreen,
  type MapView,
  type NavPoi,
  type NavPose,
} from '../../game/navMath';
import { SKY_ISLES } from '../../sim/skyIslesLayout';
import { getMapRaster, SKY_ISLES_AREA } from './mapRaster';
import {
  drawAircraft,
  drawAirports,
  drawBoundary,
  drawCompassRose,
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

interface WorldMapPanelProps {
  source: MapDataSource;
  target: NavPoi | null;
  onSelectTarget: (poi: NavPoi | null) => void;
  onClose: () => void;
}

/** 最大放大倍率：每公尺 0.4 像素（約 1 像素 = 2.5 m） */
const MAX_PX_PER_M = 0.4;
/** 點選判定半徑（CSS 像素） */
const HIT_RADIUS_PX = 16;

interface ViewState {
  centerX: number;
  centerZ: number;
  pxPerM: number;
  follow: boolean;
  fitPxPerM: number;
}

export const WorldMapPanel: React.FC<WorldMapPanelProps> = ({ source, target, onSelectTarget, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<ViewState | null>(null);
  const dragRef = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null);
  const targetRef = useRef(target);
  targetRef.current = target;
  const [pose, setPose] = useState<NavPose | null>(() => source.getPose());
  const [follow, setFollow] = useState(false);

  /**
   * 讓指定範圍剛好放進畫布：'main' = 台灣全島（預設）、'all' = 台灣＋所有區域、浮光群島 id = 奇幻區域、其他 = 附加區域 id。
   * 縮小下限以「全圖」為準，任何視圖都能再縮小看到金門。
   */
  const fitTo = useCallback((which: string) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const r = getMapRaster();
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    const area = which === 'all' ? r.bounds : which === 'main' ? r : which === SKY_ISLES.id ? SKY_ISLES_AREA : (r.extras.find((e) => e.label === which) ?? r);
    const fit = Math.min(w / area.widthM, h / area.heightM) * 0.96;
    const fitAllPx = Math.min(w / r.bounds.widthM, h / r.bounds.heightM) * 0.96;
    viewRef.current = {
      centerX: area.originX + area.widthM / 2,
      centerZ: area.originZ + area.heightM / 2,
      pxPerM: fit,
      follow: false,
      fitPxPerM: Math.min(fit, fitAllPx),
    };
    setFollow(false);
  }, []);
  const fitAll = useCallback(() => fitTo('main'), [fitTo]);
  const regionLabels = getMapRaster().extras.map((e) => e.label);

  const setFollowMode = useCallback((on: boolean) => {
    const v = viewRef.current;
    if (!v) return;
    v.follow = on;
    if (on) v.pxPerM = Math.max(v.pxPerM, 0.03); // 跟隨時至少放大到約 30 km 寬
    setFollow(on);
  }, []);

  const currentView = useCallback((): MapView | null => {
    const canvas = canvasRef.current;
    const v = viewRef.current;
    if (!canvas || !v) return null;
    return {
      centerX: v.centerX,
      centerZ: v.centerZ,
      pxPerM: v.pxPerM,
      upDeg: 0,
      originPx: canvas.clientWidth / 2,
      originPy: canvas.clientHeight / 2,
    };
  }, []);

  // 繪圖迴圈（約 30 fps）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    fitAll();
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 33) return;
      last = now;
      const v = viewRef.current;
      if (!v) return;
      const p = source.getPose();
      if (v.follow && p) {
        v.centerX = p.x;
        v.centerZ = p.z;
      }
      const { w, h, dpr } = fitCanvas(canvas);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0b2232';
      ctx.fillRect(0, 0, w, h);
      const view: MapView = { centerX: v.centerX, centerZ: v.centerZ, pxPerM: v.pxPerM, upDeg: 0, originPx: w / 2, originPy: h / 2 };
      drawRaster(ctx, getMapRaster(), view, Math.hypot(w, h) / 2 + 4);
      if (getMapRaster().hasSkyIsles) drawSkyIsles(ctx, view);
      drawBoundary(ctx, view, source.boundaryRadiusM);
      if (source.boundaryRadiusM > 0) {
        const [bx, by] = worldToScreen(view, 0, -source.boundaryRadiusM);
        haloText(ctx, '可飛行範圍', bx, by - 9, MAP_COLORS.boundary, '600 11px "Noto Sans TC", sans-serif');
      }
      drawTrack(ctx, view, source.track, p);
      drawMission(ctx, view, source.getMissionOverlay(), 12);
      const tgt = targetRef.current;
      drawLandmarks(ctx, view, source.pois, { cities: v.pxPerM > 0.011, fontPx: 12, useShortName: v.pxPerM < 0.02, highlightId: tgt?.id });
      drawAirports(ctx, view, source.pois, { labels: true, fontPx: 13, highlightId: tgt?.id });
      if (p && tgt) drawTargetLine(ctx, view, p, tgt);
      if (p) drawAircraft(ctx, view, p, 24, 60);

      drawCompassRose(ctx, 44, 44, 30, 0);
      // 比例尺（左下）
      const bar = niceScaleBar(v.pxPerM, Math.min(180, w * 0.3));
      const bx = 16;
      const by = h - 18;
      ctx.fillStyle = 'rgba(5, 20, 25, 0.8)';
      ctx.fillRect(bx - 6, by - 20, bar.px + 12, 28);
      ctx.strokeStyle = '#ecfdf5';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bx, by - 5);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + bar.px, by);
      ctx.lineTo(bx + bar.px, by - 5);
      ctx.stroke();
      haloText(ctx, bar.label, bx + bar.px / 2, by - 11, '#ecfdf5', '600 11px "JetBrains Mono", monospace');
    };
    raf = requestAnimationFrame(frame);
    const onResize = () => {
      const v = viewRef.current;
      if (!v) return;
      const keepZoom = v.pxPerM / v.fitPxPerM;
      const { centerX, centerZ, follow: f } = v;
      fitAll();
      const nv = viewRef.current!;
      nv.pxPerM = nv.fitPxPerM * keepZoom;
      nv.centerX = centerX;
      nv.centerZ = centerZ;
      nv.follow = f;
      setFollow(f);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [source, fitAll]);

  // 側欄資訊每 0.25 秒更新
  useEffect(() => {
    const id = window.setInterval(() => setPose(source.getPose()), 250);
    return () => window.clearInterval(id);
  }, [source]);

  const zoomAt = useCallback((factor: number, px?: number, py?: number) => {
    const canvas = canvasRef.current;
    const v = viewRef.current;
    const view = currentView();
    if (!canvas || !v || !view) return;
    const ax = px ?? canvas.clientWidth / 2;
    const ay = py ?? canvas.clientHeight / 2;
    const [wx, wz] = screenToWorld(view, ax, ay);
    const next = Math.min(MAX_PX_PER_M, Math.max(v.fitPxPerM * 0.8, v.pxPerM * factor));
    v.pxPerM = next;
    if (!v.follow) {
      // 保持游標下的地點不動
      const nv: MapView = { ...view, pxPerM: next };
      const [wx2, wz2] = screenToWorld(nv, ax, ay);
      v.centerX += wx - wx2;
      v.centerZ += wz - wz2;
    }
  }, [currentView]);

  const hitTest = useCallback((px: number, py: number): NavPoi | null => {
    const view = currentView();
    if (!view) return null;
    let best: NavPoi | null = null;
    let bestD = HIT_RADIUS_PX;
    for (const p of source.pois) {
      if (p.kind === 'city') continue;
      const [sx, sy] = worldToScreen(view, p.x, p.z);
      const d = Math.hypot(sx - px, sy - py);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }, [currentView, source]);

  const localXY = (e: React.PointerEvent | React.WheelEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top] as const;
  };

  const updateCursorInfo = (px: number, py: number) => {
    const el = cursorRef.current;
    const view = currentView();
    const p = source.getPose();
    if (!el || !view || !p) return;
    const [wx, wz] = screenToWorld(view, px, py);
    const hit = hitTest(px, py);
    const b = bearingTo(p.x, p.z, wx, wz);
    const d = distanceM(p.x, p.z, wx, wz);
    el.textContent = `${hit ? `${hit.name}・` : ''}自本機 ${formatBearing(b)}（${cardinal8(b)}）${formatDistance(d)}`;
    (el.parentElement as HTMLElement).style.cursor = hit ? 'pointer' : dragRef.current?.moved ? 'grabbing' : 'grab';
  };

  const home = source.pois.find((p) => p.id === 'apt_main') ?? null;
  const airports = source.pois.filter((p) => p.kind === 'airport');
  const landmarks = source.pois.filter((p) => p.kind === 'landmark');
  const nearLm = pose ? nearestPoi(source.pois, pose.x, pose.z, 'landmark') : null;

  const poiRow = (p: NavPoi) => {
    if (!pose) return null;
    const d = distanceM(pose.x, pose.z, p.x, p.z);
    const b = bearingTo(pose.x, pose.z, p.x, p.z);
    const selected = target?.id === p.id;
    return (
      <li key={p.id}>
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onSelectTarget(selected ? null : p);
          }}
          className={`w-full text-left px-2 py-1 border cursor-pointer transition-colors ${
            selected
              ? 'border-fuchsia-300/80 bg-fuchsia-900/40 text-fuchsia-100'
              : 'border-emerald-400/20 bg-[#06181e]/60 text-emerald-100 hover:bg-emerald-900/50'
          }`}
        >
          <div className="flex justify-between gap-2">
            <span className="font-semibold">{p.name}</span>
            <span className="font-telemetry">{formatBearing(b)}</span>
          </div>
          <div className="flex justify-between gap-2 text-[11px] text-emerald-200/80 font-telemetry">
            <span>{formatDistance(d)}</span>
            {p.kind === 'airport' && <span>預計 {formatEta(etaSeconds(d, pose.groundSpeedKt))}</span>}
          </div>
        </button>
      </li>
    );
  };

  return (
    <div
      className="fixed inset-0 z-30 flex items-stretch justify-center bg-[#030b0f]/55 p-2 sm:p-5 pointer-events-auto"
      data-testid="world-map"
      role="dialog"
      aria-label="全景地圖"
    >
      <div className="flex flex-col w-full max-w-[1500px] bg-[#061016]/92 border border-emerald-400/50 shadow-2xl overflow-hidden">
        {/* 標題列 */}
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-emerald-400/30 text-emerald-100">
          <h2 className="text-sm font-bold tracking-wide text-emerald-200 mr-2">全景地圖・台灣{regionLabels.length ? `與${regionLabels.join('、')}` : ''}</h2>
          <span className="text-[11px] text-emerald-200/70 hidden md:inline">
            滾輪縮放・拖曳平移・點選機場或地標設為目的地・M／Esc 關閉
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            {[
              { label: '＋', title: '放大', act: () => zoomAt(1.6) },
              { label: '－', title: '縮小', act: () => zoomAt(1 / 1.6) },
              { label: '台灣', title: '顯示台灣全島', act: fitAll },
              ...regionLabels.map((l) => ({ label: l, title: `顯示${l}`, act: () => fitTo(l) })),
              ...(getMapRaster().hasSkyIsles ? [{ label: SKY_ISLES.name, title: `顯示${SKY_ISLES.name}（虛構奇幻區域）`, act: () => fitTo(SKY_ISLES.id) }] : []),
              ...(regionLabels.length ? [{ label: '全圖', title: '顯示台灣全島與所有附加區域', act: () => fitTo('all') }] : []),
            ].map((b) => (
              <button
                key={b.label}
                type="button"
                tabIndex={-1}
                title={b.title}
                onClick={(e) => {
                  e.currentTarget.blur();
                  b.act();
                }}
                className="px-2 py-0.5 text-xs border border-emerald-400/50 bg-[#06181e] hover:bg-emerald-900/60 cursor-pointer"
              >
                {b.label}
              </button>
            ))}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                setFollowMode(!follow);
              }}
              className={`px-2 py-0.5 text-xs border cursor-pointer ${
                follow ? 'border-yellow-300/80 bg-yellow-900/40 text-yellow-100' : 'border-emerald-400/50 bg-[#06181e] hover:bg-emerald-900/60'
              }`}
            >
              跟隨飛機
            </button>
            {target && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSelectTarget(null);
                }}
                className="px-2 py-0.5 text-xs border border-fuchsia-300/60 bg-fuchsia-950/50 text-fuchsia-100 hover:bg-fuchsia-900/60 cursor-pointer"
              >
                清除目的地
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onClose();
              }}
              className="px-2.5 py-0.5 text-xs border border-emerald-400/50 bg-emerald-600/80 text-slate-950 font-semibold hover:bg-emerald-500 cursor-pointer"
            >
              關閉
            </button>
          </div>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* 地圖 */}
          <div
            className="relative flex-1 min-w-0 touch-none"
            style={{ cursor: 'grab' }}
            onWheel={(e) => {
              const [x, y] = localXY(e);
              zoomAt(Math.exp(-e.deltaY * 0.0015), x, y);
            }}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              dragRef.current = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
            }}
            onPointerMove={(e) => {
              const [x, y] = localXY(e);
              const drag = dragRef.current;
              const v = viewRef.current;
              if (drag && v) {
                const dx = e.clientX - drag.x;
                const dy = e.clientY - drag.y;
                if (drag.moved || Math.hypot(dx, dy) > 4) {
                  if (!drag.moved && v.follow) setFollowMode(false);
                  drag.moved = true;
                  v.centerX -= dx / v.pxPerM;
                  v.centerZ -= dy / v.pxPerM;
                  drag.x = e.clientX;
                  drag.y = e.clientY;
                }
              }
              updateCursorInfo(x, y);
            }}
            onPointerUp={(e) => {
              const drag = dragRef.current;
              dragRef.current = null;
              if (drag && !drag.moved) {
                const [x, y] = localXY(e);
                const hit = hitTest(x, y);
                if (hit) onSelectTarget(target?.id === hit.id ? null : hit);
              }
            }}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
          >
            <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
            <div
              ref={cursorRef}
              className="absolute bottom-2 right-2 px-2 py-0.5 bg-[#051419]/85 border border-emerald-400/30 text-[11px] font-telemetry text-emerald-100 pointer-events-none"
            >
              移動游標查看方位與距離
            </div>
          </div>

          {/* 側欄 */}
          <aside className="w-[270px] shrink-0 hidden sm:flex flex-col gap-3 p-3 border-l border-emerald-400/25 overflow-y-auto text-xs text-emerald-100">
            <section>
              <h3 className="text-[11px] font-bold tracking-wider text-emerald-300 mb-1">目前位置</h3>
              {pose ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-telemetry">
                  <dt className="text-emerald-300/80">航向</dt>
                  <dd>
                    {formatBearing(pose.headingDeg)}（{cardinal8(pose.headingDeg)}）
                  </dd>
                  <dt className="text-emerald-300/80">航跡</dt>
                  <dd>{pose.groundSpeedKt > 30 ? `${formatBearing(pose.trackDeg)}（${cardinal8(pose.trackDeg)}）` : '—'}</dd>
                  <dt className="text-emerald-300/80">高度</dt>
                  <dd>{Math.round(pose.altitudeFt).toLocaleString()} ft</dd>
                  <dt className="text-emerald-300/80">地速</dt>
                  <dd>{Math.round(pose.groundSpeedKt)} kt</dd>
                  {home && (
                    <>
                      <dt className="text-emerald-300/80">主機場</dt>
                      <dd>
                        {distanceM(home.x, home.z, pose.x, pose.z) < 1500
                          ? '位於主機場範圍內'
                          : `本機在其${cardinal8(bearingTo(home.x, home.z, pose.x, pose.z))}方 ${formatDistance(distanceM(home.x, home.z, pose.x, pose.z))}`}
                      </dd>
                    </>
                  )}
                  {nearLm && (
                    <>
                      <dt className="text-emerald-300/80">最近地標</dt>
                      <dd>
                        {nearLm.poi.shortName}（{formatBearing(nearLm.bearing)}，{formatDistance(nearLm.distance)}）
                      </dd>
                    </>
                  )}
                </dl>
              ) : (
                <p>尚無飛機資料</p>
              )}
            </section>

            <section>
              <h3 className="text-[11px] font-bold tracking-wider text-emerald-300 mb-1">機場（點選設為目的地）</h3>
              <ul className="flex flex-col gap-1">{airports.map(poiRow)}</ul>
            </section>

            <section>
              <h3 className="text-[11px] font-bold tracking-wider text-emerald-300 mb-1">地標</h3>
              <ul className="flex flex-col gap-1">{landmarks.map(poiRow)}</ul>
            </section>

            <section>
              <h3 className="text-[11px] font-bold tracking-wider text-emerald-300 mb-1">圖例</h3>
              <ul className="flex flex-col gap-0.5 text-[11px]">
                <li><span style={{ color: MAP_COLORS.aircraft }}>✈</span> 本機（黃線為航跡方向）</li>
                <li><span style={{ color: MAP_COLORS.track }}>━</span> 飛行航跡</li>
                <li><span style={{ color: MAP_COLORS.target }}>┅</span> 直飛目的地</li>
                <li><span className="text-white">▮</span> 機場跑道（依實際長寬）</li>
                <li><span style={{ color: MAP_COLORS.landmark }}>◆</span> 地標</li>
                <li><span style={{ color: MAP_COLORS.missionActive }}>✦</span> 任務航點（進行中）</li>
                {source.boundaryRadiusM > 0 && (
                  <li><span style={{ color: MAP_COLORS.boundary }}>┅</span> 可飛行範圍邊界</li>
                )}
              </ul>
              <p className="mt-2 text-[10.5px] leading-snug text-emerald-200/60">
                距離為遊戲世界距離。台灣本島地理位置在遊戲中水平縮為 0.5 倍（跑道與建築維持 1:1），實際地理距離約為顯示值的 2 倍；金門為縮短航程移到台灣正西方，與真實方位、距離不同。
              </p>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
};
