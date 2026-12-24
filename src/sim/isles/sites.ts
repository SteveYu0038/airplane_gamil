// 主題島聚落的關鍵位置：地形產生工具（tools/world/build_isles_v02.ts）與聚落配置（plans/）共用。
// 座標相對於各島中心（x 向東、z 向南，公尺）；兩邊使用同一份常數，水道、碼頭與街道才會對得上。

export type IsleTheme = 'NL' | 'GR' | 'EU' | 'JP' | 'NO' | 'SP' | 'SEA' | 'ME';
export type P2 = readonly [number, number];

/** 運河城：圓形港池中的環狀街區（半徑，公尺）；開口朝南 */
export const NL_TOWN = {
  c: [264, 1480] as P2,
  /** 中央廣場、兩圈街區與外岸的內外半徑 */
  rings: [[0, 62], [76, 130], [144, 198]] as readonly P2[],
  /** 外岸內緣（港池半徑） */
  basin: 214,
  /** 外岸街區的外緣 */
  shore: 262,
  /** 港口開口：以正南為中心的半角（度） */
  mouth: 38,
  /** 出海水道的終點 */
  sea: [264, 2700] as P2,
  /** 風車列所在的長運河 */
  canal: [[90, 1330], [-240, 900], [-900, 760], [-1260, 1180]] as readonly P2[],
  canal2: [[470, 1360], [1000, 1080], [1560, 1330], [1900, 1650]] as readonly P2[],
};

/** 白色山城：海灣北緣的坡面；rim 為崖頂街道、port 為坡底舊港 */
export const GR_TOWN = {
  bay: [-1650, 1850] as P2,
  bayR: 760,
  isle: [-1560, 1960] as P2,
  /** 坡面的方位範圍（度，0＝北、順時針，自海灣中心） */
  arc: [-46, 34] as P2,
  /** 坡腳與坡頂離海灣中心的距離，以及坡頂高度 */
  foot: 772,
  crest: 1010,
  top: 104,
  port: [-1700, 1090] as P2,
};

/** 古堡鎮：岩山上的城堡、河邊的木桁架老街與港口 */
export const EU_TOWN = {
  castle: [-190, 300] as P2,
  castleY: 92,
  square: [130, 780] as P2,
  townY: 7,
  harbour: [90, 1150] as P2,
  river: [[-30, 1130], [-260, 960], [-400, 700], [-440, 380], [-560, 80], [-840, -120], [-1000, -420]] as readonly P2[],
  /** 石橋中心與方位（度） */
  bridge: [-335, 832, 55] as readonly [number, number, number],
};

/** 溫泉港町 */
export const JP_TOWN = {
  harbour: [-560, 1080] as P2,
  square: [-540, 830] as P2,
  townY: 5,
  /** 流入港內的感潮溪 */
  river: [[-450, 1010], [-390, 810], [-300, 640]] as readonly P2[],
  pagoda: [-860, 560] as P2,
  pagodaY: 46,
  onsen: [-180, 520] as P2,
};

/** 峽灣漁村：峽灣北岸的沖積階地 */
export const NO_TOWN = {
  /** 峽灣中線（x, z, 半寬） */
  fjord: [[3100, -1950, 520], [2350, -1420, 330], [1700, -900, 260], [1050, -430, 210], [350, -60, 190], [-350, 210, 170], [-900, 640, 120]] as readonly (readonly [number, number, number])[],
  arm: [[620, -200, 150], [860, 260, 130], [930, 700, 90]] as readonly (readonly [number, number, number])[],
  /** 村落的水岸線（由東北往西南）與階地寬 */
  shore: [[1560, -1130], [1360, -930], [1120, -770], [860, -610]] as readonly P2[],
  shelf: 190,
  townY: 5,
};

/** 環礁：村落所在的西側沙洲與潟湖中的水上屋 */
export const SP_TOWN = {
  a: 1560,
  b: 1820,
  village: [-1390, 60] as P2,
  piers: [-1230, 40] as P2,
};

/** 石林與金頂宮殿 */
export const SEA_TOWN = {
  palace: [-650, -650] as P2,
  palaceY: 5,
  /** 護城河中心線離宮殿中心的距離與半寬 */
  moat: 100,
  moatHalf: 25,
  /** 高腳屋沿著的水道 */
  river: [[-1150, 120], [-900, -120], [-760, -330], [-520, -380], [-250, -300], [60, -420], [330, -340]] as readonly P2[],
  market: [-420, -330] as P2,
};

/** 沙海城：海灣旁的城牆老城、圓頂大廳與綠洲 */
export const ME_TOWN = {
  c: [376, 660] as P2,
  townY: 5,
  /** 城牆範圍（矩形半寬） */
  half: [250, 170] as P2,
  hall: [376, 720] as P2,
  harbour: [376, 1010] as P2,
  oasis: [-330, 330] as P2,
  oasisR: 210,
};
