// 機上廣播用的地名與沿途景點（中英文）。
// 只收錄從空中容易辨認、且說明內容為一般常識的地點；座標一律取自世界資料，這裡不重複。
// 虛構主題島的說明取自 world_layout 的島嶼描述。

/** 機場英文名稱（中文名稱見 src/nav/core.ts 的 AIRPORT_INFO） */
const AIRPORT_EN: Readonly<Record<string, string>> = {
  main: 'Main Airport',
  songshan: 'Songshan Airport',
  hualien: 'Hualien Airport',
  kinmen: 'Kinmen Airport',
  kaohsiung: 'Kaohsiung Airport',
  penghu: 'Penghu Airport',
  windmill: 'Windmill Island Airport',
  bluebay: 'Blue Bay Island Airport',
};

export function airportNameEn(id: string): string {
  return AIRPORT_EN[id] ?? 'our destination airport';
}

export interface Sight {
  /** 世界資料的地標或島嶼代碼 */
  id: string;
  zh: string;
  en: string;
  noteZh: string;
  noteEn: string;
  /** 多遠以內才介紹（公里）；高山與大型島嶼看得較遠 */
  maxKm: number;
  /** 夜間仍看得到（有燈光） */
  night?: boolean;
}

export const SIGHTS: readonly Sight[] = [
  { id: 'taipei_101', zh: '台北 101', en: 'Taipei 101', noteZh: '高 508 公尺，曾經是世界最高的建築。', noteEn: 'At 508 metres, it was once the tallest building in the world.', maxKm: 9, night: true },
  { id: 'yangmingshan', zh: '陽明山', en: 'Yangmingshan', noteZh: '這裡是臺北近郊的火山群，以溫泉聞名。', noteEn: 'It is a group of volcanoes near Taipei, known for its hot springs.', maxKm: 10 },
  { id: 'keelung_harbor', zh: '基隆港', en: 'Keelung Harbour', noteZh: '這裡是臺灣北部的重要港口。', noteEn: 'It is one of the major ports of northern Taiwan.', maxKm: 9, night: true },
  { id: 'tamsui_estuary', zh: '淡水河口', en: 'the mouth of the Tamsui River', noteZh: '淡水的夕陽相當有名。', noteEn: 'The area is well known for its sunsets.', maxKm: 9 },
  { id: 'xueshan_range', zh: '雪山山脈', en: 'the Xueshan Range', noteZh: '主峰雪山是臺灣第二高峰。', noteEn: 'Its main peak is the second highest mountain in Taiwan.', maxKm: 14 },
  { id: 'nanhu_dashan', zh: '南湖大山', en: 'Mount Nanhu', noteZh: '標高 3,742 公尺，是登山者熟悉的名山。', noteEn: 'It rises to 3,742 metres and is a favourite of local hikers.', maxKm: 14 },
  { id: 'taroko_gorge', zh: '太魯閣峽谷', en: 'Taroko Gorge', noteZh: '這裡以大理岩峽谷聞名。', noteEn: 'It is famous for its marble canyon.', maxKm: 9 },
  { id: 'qingshui_cliff', zh: '清水斷崖', en: 'the Qingshui Cliffs', noteZh: '陡峭的山壁直接落入太平洋。', noteEn: 'The mountains here drop straight into the Pacific Ocean.', maxKm: 11 },
  { id: 'lanyang_plain', zh: '蘭陽平原', en: 'the Lanyang Plain', noteZh: '平原三面環山，東邊就是太平洋。', noteEn: 'It has mountains on three sides and the Pacific to the east.', maxKm: 11 },
  { id: 'guishan_island', zh: '龜山島', en: 'Guishan Island', noteZh: '這座火山島的外形像一隻浮在海上的烏龜。', noteEn: 'This volcanic island looks like a turtle floating on the sea.', maxKm: 13 },
  { id: 'taiwu_mountain', zh: '金門的太武山', en: 'Mount Taiwu', noteZh: '這裡是金門島的最高點。', noteEn: 'It is the highest point on Kinmen Island.', maxKm: 8 },
  { id: 'kinmen_bridge', zh: '金門大橋', en: 'the Kinmen Bridge', noteZh: '大橋連接大金門與小金門。', noteEn: 'It links the main island of Kinmen with Lieyu.', maxKm: 8, night: true },
  { id: 'yushan', zh: '玉山', en: 'Yushan', noteZh: '標高 3,952 公尺，是臺灣的最高峰。', noteEn: 'At 3,952 metres, it is the highest mountain in Taiwan.', maxKm: 18 },
  { id: 'sun_moon_lake', zh: '日月潭', en: 'Sun Moon Lake', noteZh: '這裡是臺灣最著名的湖泊。', noteEn: 'It is the best-known lake in Taiwan.', maxKm: 10 },
  { id: 'kaohsiung_port', zh: '高雄港', en: 'the Port of Kaohsiung', noteZh: '這裡是臺灣最大的商港。', noteEn: 'It is the largest commercial port in Taiwan.', maxKm: 9, night: true },
  { id: 'eluanbi_lighthouse', zh: '鵝鑾鼻燈塔', en: 'the Eluanbi Lighthouse', noteZh: '燈塔位於臺灣本島的南端。', noteEn: 'It stands at the southern end of the island of Taiwan.', maxKm: 8, night: true },
  { id: 'penghu_bridge', zh: '澎湖跨海大橋', en: 'the Penghu Great Bridge', noteZh: '大橋連接白沙島與西嶼。', noteEn: 'It links Baisha and Xiyu islands.', maxKm: 8, night: true },
  { id: 'isl_windmill', zh: '風車島', en: 'Windmill Island', noteZh: '島上有風車、運河與鬱金香田。', noteEn: 'It is home to windmills, canals and tulip fields.', maxKm: 11 },
  { id: 'isl_bluebay', zh: '藍灣島', en: 'Blue Bay Island', noteZh: '白牆藍頂的房屋沿著海灣排列。', noteEn: 'White houses with blue roofs line the bay.', maxKm: 11 },
  { id: 'isl_castle', zh: '古堡島', en: 'Castle Island', noteZh: '山丘上有一座古堡。', noteEn: 'An old castle stands on top of the hill.', maxKm: 11 },
  { id: 'isl_sakura', zh: '櫻嶼', en: 'Sakura Island', noteZh: '島上有櫻花、溫泉旅館與五重塔。', noteEn: 'It has cherry trees, hot spring inns and a five-storey pagoda.', maxKm: 11 },
  { id: 'isl_fjord', zh: '峽灣島', en: 'Fjord Island', noteZh: '陡峭的岩山之間是狹長的峽灣。', noteEn: 'Long, narrow inlets run between its steep, rocky mountains.', maxKm: 11 },
  { id: 'isl_atoll', zh: '椰影環礁', en: 'Palm Shade Atoll', noteZh: '環形的沙洲圍繞著潟湖。', noteEn: 'A ring of sandbanks surrounds the lagoon.', maxKm: 11 },
  { id: 'isl_spire', zh: '金塔島', en: 'Golden Spire Island', noteZh: '山頂是金色的尖塔群。', noteEn: 'A cluster of golden spires stands on the hilltop.', maxKm: 11 },
  { id: 'isl_dune', zh: '沙丘島', en: 'Dune Island', noteZh: '沙丘之間有一片綠洲。', noteEn: 'There is an oasis among the sand dunes.', maxKm: 11 },
];

export const SIGHT_BY_ID: ReadonlyMap<string, Sight> = new Map(SIGHTS.map((s) => [s.id, s]));
