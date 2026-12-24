/**
 * 發電廠的配置資料（public/world/power_plants_v01.bin，由 tools/world/build_power_plants_v01.py 產生），格式與變電所相同。
 * 廠區範圍與建物輪廓取自公開圖資；各建物的用途為人工判讀，高度與煙囪尺寸部分有來源、其餘為推估（docs/power-plants-r6t.md）。
 */
export const PLANT_FILE = 'power_plants_v01.bin';

export const PlantKind = {
  /** 煙囪：w 為底部直徑、d 為頂部直徑 */
  stackBand: 30,
  stackColor: 31,
  stackPlain: 32,
  stackSteel: 33,
  stackGiraffe: 34,
  boiler: 40,
  turbine: 41,
  dome: 42,
  containment: 43,
  precipitator: 44,
  /** 廢熱回收鍋爐：+x 端接煙囪 */
  hrsg: 45,
  /** 輸煤廊道：belt 由 -x 端（low）升高到 +x 端（h）；gallery 為水平 */
  belt: 46,
  gallery: 47,
  duct: 48,
  reactor: 49,
  /** 廠區地面（由平台轉換而來） */
  pad: 60,
} as const;

export const isStack = (kind: number): boolean => kind >= PlantKind.stackBand && kind <= PlantKind.stackGiraffe;

/** 由遠處就看得到的高大構造：另以較遠的距離顯示 */
export const isSkyline = (kind: number): boolean => isStack(kind) || (kind >= PlantKind.boiler && kind <= PlantKind.containment) || kind === PlantKind.reactor;
