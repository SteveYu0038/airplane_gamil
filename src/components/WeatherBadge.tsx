import React from 'react';
import { CloudFog, CloudLightning, CloudRain, Cloud, Cloudy, Sun, type LucideIcon } from 'lucide-react';
import { formatVisibility, WEATHER_LABELS, type WeatherPreset, type WeatherStatus } from '../sim/weather';

// 天候狀態小標（畫面左上角，飛行狀態框下方）：型態、過渡、能見度、雲幕、跑道濕滑。

const ICONS: Record<WeatherPreset, LucideIcon> = {
  clear: Sun,
  cloudy: Cloud,
  overcast: Cloudy,
  rain: CloudRain,
  thunderstorm: CloudLightning,
  fog: CloudFog,
};

export const WeatherBadge: React.FC<{ status: WeatherStatus | null }> = React.memo(({ status }) => {
  if (!status) return null;
  const Icon = ICONS[status.preset];
  const transitioning = status.transition < 1 && status.previous !== status.preset;
  return (
    <div
      className="pointer-events-none fixed top-[66px] left-3 z-10 flex items-center gap-1.5 px-2 py-0.5 bg-[#051419]/80 border border-emerald-400/35 text-[10.5px] font-telemetry text-emerald-100 whitespace-nowrap"
      data-testid="weather-badge"
      data-weather-preset={status.preset}
      data-weather-mode={status.mode}
    >
      <Icon className="w-3.5 h-3.5 text-cyan-300 shrink-0" aria-hidden="true" />
      <span>
        {transitioning
          ? `${WEATHER_LABELS[status.previous]}→${WEATHER_LABELS[status.preset]} ${Math.round(status.transition * 100)}%`
          : WEATHER_LABELS[status.preset]}
      </span>
      {status.mode === 'dynamic' && <span className="text-cyan-300/70">動態</span>}
      <span className="text-emerald-500/70" aria-hidden="true">/</span>
      <span>能見度 {formatVisibility(status.visibilityM)}</span>
      {status.ceilingFt !== null && <span className="text-emerald-200/80">雲幕 {status.ceilingFt.toLocaleString('en-US')} FT</span>}
      {status.runwayWetness >= 0.3 && <span className="text-amber-300">跑道濕滑</span>}
    </div>
  );
});
