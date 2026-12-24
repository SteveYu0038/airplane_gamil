import { FacilitySystem } from '../facility/facilitySystem';
import type { YardItem } from '../harbor/yardData';
import { LineStyle, SportFlag, SportKind, loadSportsManifest, loadSportsTile, type SportItem } from './sportsData';
import { createSportPoolMaterial, sportLamps, sportPools } from './sportsLights';
import { createSportsDepthMaterial, createSportsMaterial } from './sportsMaterial';
import { emitSport } from './sportsMesh';

/**
 * 運動場館與校園設施（第六輪補修三十）：看台、體育館、球場器材、圍網、燈塔、司令台、校園圍牆與校門。
 * 下載、避讓與顯示距離沿用大型建物的系統；場館、有頂球場與燈塔顯示得較遠，球場器材與圍牆較近。
 */
const FAR = new Set<number>([SportKind.stand, SportKind.shell, SportKind.vault, SportKind.roofed, SportKind.score, SportKind.tee, SportKind.mast]);

/** 夜間點亮的大型球場也顯示得較遠：照亮的地面要與燈塔同時出現（器材本身屬於近處細件） */
const LIT_FIELD = new Set<number>([SportKind.track, SportKind.soccer, SportKind.baseball]);

export const isFarSport = (it: YardItem): boolean => {
  const { kind, style, flags } = it as SportItem;
  return FAR.has(kind) || (kind === SportKind.line && style === LineStyle.highnet) || (LIT_FIELD.has(kind) && (flags & SportFlag.lit) > 0);
};

/** 佔地的建物與燈塔：房屋與樹木要避讓；其餘都在用地範圍內，由用地系統處理 */
const SOLID = new Set<number>([SportKind.stand, SportKind.shell, SportKind.vault, SportKind.roofed, SportKind.podium, SportKind.steps, SportKind.tee, SportKind.gate, SportKind.mast]);

export const createSportsSystem = (): FacilitySystem =>
  new FacilitySystem(undefined, {
    label: '運動場館與校園設施',
    name: 'Sports',
    manifest: loadSportsManifest,
    tile: async (ix, iz) => {
      const all = await loadSportsTile(ix, iz);
      return { pads: [], items: all.filter((it) => SOLID.has(it.kind)), loose: all.filter((it) => !SOLID.has(it.kind)) };
    },
    emit: emitSport,
    isBig: isFarSport,
    material: createSportsMaterial,
    depthMaterial: createSportsDepthMaterial,
    night: { lamps: sportLamps, pools: sportPools, poolMaterial: createSportPoolMaterial },
  });
