// 環境音區域產生（世界地圖計畫 D1）：以世界資料的 sound_zones 為主，
// 沒有對應音區的機場依跑道長度自動補一個，日後新增機場（例如 W2 高雄小港）不必手動加音區。

import type { SoundZone } from './audioMath';
import type { WorldAirport, WorldLayout } from '../sim/terrainData';

/** 自動補上的機場音區半徑下限（公尺），與既有資料一致 */
export const AIRPORT_ZONE_MIN_RADIUS_M = 1800;

export function buildSoundZones(
  layout: Pick<WorldLayout, 'sound_zones'> | null,
  airports: readonly Pick<WorldAirport, 'id' | 'x' | 'z' | 'length_m'>[],
): SoundZone[] {
  const zones: SoundZone[] = (layout?.sound_zones ?? [])
    .filter((z) => Number.isFinite(z.x) && Number.isFinite(z.z) && z.radius_m > 0)
    .map((z) => ({ id: z.id, type: z.type, x: z.x, z: z.z, radius_m: z.radius_m }));
  const covered = new Set(zones.filter((z) => z.type === 'airport').map((z) => z.id));
  for (const a of airports) {
    if (covered.has(`airport_${a.id}`)) continue;
    // 未依代碼命名的既有機場音區：中心落在跑道半長內也視為已涵蓋
    const near = zones.some((z) => z.type === 'airport' && Math.hypot(z.x - a.x, z.z - a.z) < a.length_m / 2);
    if (near) continue;
    zones.push({
      id: `airport_${a.id}`,
      type: 'airport',
      x: a.x,
      z: a.z,
      radius_m: Math.max(AIRPORT_ZONE_MIN_RADIUS_M, Math.round(a.length_m * 0.6)),
    });
  }
  return zones;
}
