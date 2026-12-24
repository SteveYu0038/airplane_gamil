import type { YardItem } from '../harbor/yardData';
import { FacilitySystem } from '../facility/facilitySystem';
import { Species } from '../vegetation/vegetationRules';
import type { PlantedTree } from '../vegetation/vegetationSystem';
import { TempleKind, loadTempleManifest, loadTempleTile } from './templeData';
import { createTempleMaterial } from './templeMaterial';
import { emitTemple } from './templeMesh';

/**
 * 各地廟宇、佛寺、祠堂、教堂與清真寺（第六輪補修二十九）。
 * 下載、避讓與顯示距離沿用大型建物的系統；大型廟宇與寶塔、鐘塔顯示得較遠，其餘較近。
 */
const BIG_HEIGHT_M = 14;
const BIG_AREA_M2 = 320;

export const isBigTemple = (it: YardItem): boolean => it.kind !== TempleKind.plaza && (it.h > BIG_HEIGHT_M || it.w * it.d > BIG_AREA_M2);

/** 廟旁的大樹：交給植被系統繪製 */
export const templeTrees = (items: readonly YardItem[]): PlantedTree[] =>
  items.filter((it) => it.kind === TempleKind.tree).map((it) => ({ x: it.x, y: it.y, z: it.z, h: it.h, species: Species.Broadleaf, onGround: true, street: true }));

export function createTempleSystem(plant: (trees: readonly PlantedTree[]) => void): FacilitySystem {
  return new FacilitySystem(undefined, {
    label: '廟宇與教堂',
    name: 'Temples',
    manifest: loadTempleManifest,
    tile: async (ix, iz) => {
      const all = await loadTempleTile(ix, iz);
      plant(templeTrees(all));
      return { pads: [], items: all.filter((it) => it.kind !== TempleKind.tree) };
    },
    emit: emitTemple,
    isBig: isBigTemple,
    material: createTempleMaterial,
  });
}
