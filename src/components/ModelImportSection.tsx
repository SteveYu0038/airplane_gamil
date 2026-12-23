import { useRef, useState } from 'react';
import { RotateCcw, Upload } from 'lucide-react';
import { AIRCRAFT_CATALOG, type BuiltInAircraftId } from '../sim/aircraftCatalog';
import type { CustomGlbOptions } from '../scene/aircraftBuilder';

// 匯入自訂飛機模型（起飛前設定的進階選項）。

export type ImportGlbHandler = (file: File, options?: CustomGlbOptions & { physicsAircraftId?: BuiltInAircraftId }) => Promise<void>;

interface ModelImportSectionProps {
  /** 預設套用氣動設定的機型 */
  aircraftId: BuiltInAircraftId;
  customModelInfo: { name: string; triangleCount: number } | null;
  onImportGlb: ImportGlbHandler;
  onRestoreDefaultModel: () => void;
}

const YAW_OPTIONS: ReadonlyArray<number> = [0, 90, 180, -90];
const FIELD = 'border border-emerald-500/40 bg-[#051419] px-2 py-1 text-emerald-100';

export function ModelImportSection({ aircraftId, customModelInfo, onImportGlb, onRestoreDefaultModel }: ModelImportSectionProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [physicsId, setPhysicsId] = useState<BuiltInAircraftId>(aircraftId);
  const [originalScale, setOriginalScale] = useState(false);
  const [sizeM, setSizeM] = useState(37);
  const [yawDeg, setYawDeg] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.(glb|gltf)$/i.test(file.name)) {
      setError('請選擇 .glb 或 .gltf 模型檔案。');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await onImportGlb(file, { physicsAircraftId: physicsId, useOriginalScale: originalScale, targetSizeM: sizeM, yawOffsetDeg: yawDeg });
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法讀取這個模型檔案，請確認格式。');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-2 text-xs" data-testid="model-import">
      <p className="leading-relaxed text-emerald-200/85">匯入 .glb 或 .gltf 飛機模型。載入後會自動縮放，並對齊起落架高度。</p>
      <label className="flex items-center justify-between gap-2">
        <span>套用氣動設定</span>
        <select value={physicsId} onChange={(e) => setPhysicsId(e.currentTarget.value as BuiltInAircraftId)} className={FIELD}>
          {AIRCRAFT_CATALOG.map((a) => (
            <option key={a.id} value={a.id}>
              {a.shortName}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center justify-between gap-2">
        <span>機頭朝向修正</span>
        <select value={yawDeg} onChange={(e) => setYawDeg(Number(e.currentTarget.value))} className={FIELD}>
          {YAW_OPTIONS.map((deg) => (
            <option key={deg} value={deg}>
              {deg}°
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={originalScale} onChange={(e) => setOriginalScale(e.currentTarget.checked)} className="accent-emerald-400" />
        <span>保持原始尺寸</span>
      </label>
      {!originalScale && (
        <label className="grid grid-cols-[auto_1fr_40px] items-center gap-2">
          <span>縮放長度</span>
          <input type="range" min={10} max={60} value={sizeM} onChange={(e) => setSizeM(Number(e.currentTarget.value))} className="accent-emerald-400" />
          <span className="text-right font-telemetry">{sizeM} m</span>
        </label>
      )}
      <input ref={fileRef} type="file" accept=".glb,.gltf" onChange={handleFile} className="hidden" aria-label="選擇飛機模型檔案" />
      <div className="flex gap-1.5">
        <button
          type="button"
          disabled={loading}
          onClick={() => fileRef.current?.click()}
          className="flex flex-1 items-center justify-center gap-1.5 border border-cyan-400/60 bg-cyan-500/15 px-2 py-1.5 font-semibold text-cyan-100 hover:bg-cyan-500/25 cursor-pointer disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" />
          {loading ? '正在載入模型…' : '選擇模型檔案'}
        </button>
        {customModelInfo && (
          <button
            type="button"
            onClick={onRestoreDefaultModel}
            title="還原內建機型外觀"
            aria-label="還原內建機型外觀"
            className="border border-emerald-500/40 px-2 text-emerald-200 hover:bg-emerald-950 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {customModelInfo && (
        <p className="text-emerald-200">
          已載入：{customModelInfo.name}（{customModelInfo.triangleCount.toLocaleString()} 面）
        </p>
      )}
      {error && (
        <p className="text-amber-300" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
