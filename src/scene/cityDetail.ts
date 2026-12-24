/**
 * 主要城市的建築選型。廟宇見 scene/temple/，校園見 scene/facility/。
 * 一般建築的近景細模、遠景立面與影子由 buildings/buildingField.ts 處理。
 */
export type CityStyle = 'north' | 'south' | 'island';

export interface CityBuildingSpec {
  kind: 'low' | 'tower';
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  floors: number;
  /** 地區風格：north＝北部與中部、south＝嘉義以南、island＝金門、澎湖等離島；未給時視為 north */
  style?: CityStyle;
}

const hash01 = (x: number, z: number, salt: number) => {
  // 以位置產生 0..1 的穩定雜湊（同一棟建築每次選到同一個元件）
  let h = Math.imul(Math.floor(x * 7.31) | 0, 73856093) ^ Math.imul(Math.floor(z * 3.17) | 0, 19349663) ^ Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

/**
 * 近景套件選型（純函式，供測試）。回傳元件名稱；has 用於判斷套件是否含某元件，
 * 套件缺少 v02 新元件時退回 v01 既有元件。
 */
export function pickKitName(b: CityBuildingSpec, has: (name: string) => boolean): string {
  const style = b.style ?? 'north';
  const r = hash01(b.x, b.z, 1);
  const first = (...names: string[]) => names.find(has) ?? names[names.length - 1];
  if (b.kind === 'tower') {
    if (b.h >= 95) return first(r < 0.4 ? 'TW_Office_Glass_24F' : r < 0.65 ? 'TW_Office_28F' : 'TW_Residential_30F', 'TW_Office_28F');
    if (b.h < 55) return first(r < 0.55 ? 'TW_Huasha_12F' : 'TW_Complex_15F', 'TW_Huasha_12F', 'TW_Residential_20F');
    return first(r < 0.35 ? 'TW_Office_Stone_16F' : r < 0.6 && b.h > 75 ? 'TW_Residential_30F' : 'TW_Residential_20F', 'TW_Residential_20F');
  }
  // 大基地的低矮建築：城郊鐵皮工廠、南部與離島的三合院
  const big = b.w >= 22 && b.d >= 20;
  if (big && b.floors <= 3 && r < 0.18) {
    if (style === 'north') return first('TW_Factory_Metal', 'TW_Apartment_4F_C');
    return r < 0.09 ? first('TW_Sanheyuan', 'TW_Apartment_4F_C') : first('TW_Factory_Metal', 'TW_Apartment_4F_C');
  }
  if (b.floors >= 7) return first('TW_Apartment_8F_D', 'TW_Apartment_6F_B');
  if (b.floors === 6) return 'TW_Apartment_6F_B';
  if (b.floors === 5) return style === 'north' || r < 0.5 ? 'TW_Apartment_5F_A' : first('TW_South_Townhouse_Row', 'TW_Apartment_5F_A');
  const r2 = hash01(b.x, b.z, 2);
  const lists: Record<CityStyle, string[]> = {
    north: ['TW_Apartment_4F_C', 'TW_Townhouse_Row', 'TW_Arcade_Row', 'TW_Townhouse_Row', 'TW_Apartment_4F_C', 'TW_Arcade_Row', 'TW_Baroque_Row'],
    south: ['TW_South_Townhouse_Row', 'TW_South_Arcade_Row', 'TW_South_Townhouse_Row', 'TW_Baroque_Row', 'TW_Apartment_4F_C', 'TW_South_Arcade_Row', 'TW_Townhouse_Row'],
    island: ['TW_South_Townhouse_Row', 'TW_Baroque_Row', 'TW_South_Arcade_Row', 'TW_South_Townhouse_Row', 'TW_Apartment_4F_C', 'TW_Baroque_Row', 'TW_Arcade_Row'],
  };
  const list = lists[style];
  const name = list[Math.min(list.length - 1, Math.floor(r2 * list.length))];
  return first(name, ['TW_Apartment_4F_C', 'TW_Townhouse_Row', 'TW_Arcade_Row'][Math.floor(r2 * 3) % 3]);
}
