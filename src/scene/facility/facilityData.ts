import { getWorldBaseUrl } from '../../sim/terrainData';
import type { YardItem } from '../harbor/yardData';
import { PlantKind } from '../power/plantData';
import { parseSites } from '../power/siteData';

/**
 * 各地大型建物的資料（第六輪補修二十三）：廠房、科技廠、校舍、醫院與辦公樓、賣場、體育館、溫室，以及廠區平台。
 * 由 tools/world/build_facilities_v01.py 產生，每 20 km 一塊，靠近才下載。
 * 位置與輪廓為 OpenStreetMap 與 CC BY 4.0 建物資料的衍生；類別依標示與土地使用判斷，高度多為推估。
 */
export const FACILITY_DIR = 'facilities/v01/';

/** 建物種類，與建置腳本一致；0（廠房、倉庫）沿用 YardKind */
export const FacilityKind = { shed: 0, fab: 40, school: 41, office: 42, retail: 43, hall: 44, greenhouse: 45 } as const;
/** 多邊形廠房在檔案中的代碼（0 保留給舊格式） */
const SHED_RING = 63;

export interface FacilityTile {
  pads: YardItem[];
  items: YardItem[];
}

export interface FacilityManifest {
  tileM: number;
  tiles: Array<[number, number]>;
}

export function parseFacilities(buf: ArrayBuffer): FacilityTile {
  const { pads, items } = parseSites(buf);
  return {
    pads: pads.map((p) => ({ ...p, kind: PlantKind.pad })),
    items: items.map((it) => (it.kind === SHED_RING ? { ...it, kind: FacilityKind.shed } : it)),
  };
}

async function get(path: string): Promise<Response> {
  const base = getWorldBaseUrl();
  if (base === null) throw new Error('世界資料尚未載入');
  const r = await fetch(`${base}${FACILITY_DIR}${path}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

export const loadFacilityManifest = (): Promise<FacilityManifest> => get('manifest.json').then((r) => r.json());
export const loadFacilityTile = (ix: number, iz: number): Promise<FacilityTile> => get(`f_${ix}_${iz}.bin`).then(async (r) => parseFacilities(await r.arrayBuffer()));
