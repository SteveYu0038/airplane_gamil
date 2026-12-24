// 素材致謝清單：遊戲使用的外部素材與開源程式庫，依授權要求署名。
// 新增任何外部音檔、音樂、模型或貼圖時，必須在這裡登錄來源與授權（規範見 docs/audio.md）。

export interface CreditEntry {
  /** 類別，例如「音效」「背景音樂」「程式庫」 */
  category: string;
  title: string;
  author: string;
  license: string;
  url?: string;
  /** 補充說明（例如修改方式） */
  note?: string;
  /** 授權指定的完整署名文字；有值時取代預設的「© 作者」顯示 */
  notice?: string;
}

/**
 * 第三方授權聲明檔：建置時由 rollup-plugin-license 自動產生（設定見 vite.config.ts），
 * 收錄所有打包進遊戲的 npm 套件授權全文。
 */
export const THIRD_PARTY_NOTICES_URL = `${import.meta.env?.BASE_URL ?? '/'}THIRD_PARTY_NOTICES.txt`;

/** 本遊戲自製或程式生成、不需外部署名的內容說明 */
export const IN_HOUSE_NOTES: readonly string[] = [
  '引擎聲、機體與地面音效、座艙警示音、環境音與介面音效，全部以瀏覽器 Web Audio API 即時合成，未使用外部音檔。',
  '背景音樂「啟程」「雲海之上」「夜航」與「任務完成」「順利落地」短曲為本遊戲原創，以程式寫譜，並以開源音色庫演奏與混音（音色庫署名見下方）。',
  '座艙警示音為參考空中巴士座艙警示類型的近似合成，不是原廠錄音。',
  '奇幻區域「浮光群島」的浮空島、古樹、星環門與天鯨為本遊戲原創，模型與貼圖全部以程式產生；地點與內容皆為虛構。',
];

export const CREDITS: readonly CreditEntry[] = [
  // MIT 授權要求保留著作權聲明；聲明全文收錄於 THIRD_PARTY_NOTICES.txt
  {
    category: '背景音樂',
    title: 'MS Basic（MuseScore General）音色庫',
    author: 'Frank Wen、Michael Cowgill、S. Christian Collins、Ethan Winer、Michael Schorsch',
    license: 'MIT',
    url: 'https://www.npmjs.com/package/@jean-is/sounds',
    note: '用於演奏本遊戲原創背景音樂的樂器音色；音色檔不隨遊戲散布。',
  },
  // 開放資料庫授權（ODbL 1.0）要求以「© OpenStreetMap contributors」署名，並連到版權頁
  {
    category: '地圖資料',
    title: 'OpenStreetMap',
    author: 'OpenStreetMap contributors',
    license: 'ODbL 1.0',
    url: 'https://www.openstreetmap.org/copyright',
    note: '城市、道路與機場細節參考 OpenStreetMap 資料製作。V5 起台灣本島道路、鐵路、河川與水面取自 Overture Maps（Overture Maps Foundation）release 2026-12-16.0 所發布的 OpenStreetMap 衍生資料（transportation、base/water，逐筆授權 ODbL-1.0），經投影、裁切、簡化與三角化，屬衍生資料庫，依 ODbL 以相同授權提供（public/world/roads/v07/；橋面高度與橋墩為本專案推估）。鐵路依 transportation 的軌道與 base/infrastructure 的車站整理成雙線與站場股道，並推算列車路線（同一資料夾的 trains.json；股道展開、停靠位置、車型與班距為本專案推估）。車站的月台位置取自 base/infrastructure、站房輪廓取自 buildings 的 OpenStreetMap 來源圖徵（public/world/stations_v01.json；月台高度、雨棚、高架大廳與天橋為本專案推估）。金門縣與澎湖縣的道路、水系與聚落範圍亦同（transportation、base/water、buildings，只採 OpenStreetMap 來源；public/world/roads/islands_v02/、region_kinmen_landcover_v05.bin、region_penghu_landcover_v04.bin）。金門大橋、澎湖跨海大橋與高屏溪斜張橋的橋軸取自同一份道路資料（src/sim/greatBridgeData.json；橋面高程、墩位與造型依公開工程資料與本專案推估）。防波堤、突堤與岸壁取自 base/infrastructure 與 base/land，碼頭線與港區範圍由 base/land 與 base/land_use 推算（public/world/harbors_v03.bin；高度、消波塊、燈塔、護舷與路燈為本專案推估）。港區的倉庫、樓房與油槽輪廓部分取自 buildings 的 OpenStreetMap 來源圖徵（public/world/port_yard_v03.bin；堆場、高桿燈與防溢堤為本專案推估）。地形的岸線、河口與潟湖同樣取自 base/land 與 base/water（public/world/v09/、overview_v09.bin 與兩個離島區域的高度檔；近岸海床、新增低地、港區、峽谷河床、水庫湖底、壩址與發電廠廠區的高度為本專案推估）。水庫大壩與攔河堰的位置取自 base/infrastructure 的 OpenStreetMap 來源圖徵（public/world/dams_v01.json；壩頂高、坡比、溢洪道與閘門配置為本專案推估）。路口號誌的位置取自 base/infrastructure 的 OpenStreetMap 來源圖徵，對應到道路節點（public/world/signals_v01.bin；號誌桿、時相與標線配置為本專案推估）。輸電鐵塔、電桿與電力線的路線、電壓與回線數取自 base/infrastructure 的 OpenStreetMap 來源圖徵（public/world/power_v01.bin；塔型、塔高、弧垂、標示與障礙燈為本專案推估，部分塔位因水平比例而抽稀或移到路旁）。太陽光電場的範圍與陸上風機的位置、容量取自 base/infrastructure 的 OpenStreetMap 來源圖徵（public/world/energy_v01.bin；光電板排列、變流器位置與風機尺寸為本專案推估）。變電所的範圍、電壓與部分建物輪廓取自 base/infrastructure 與 buildings 的 OpenStreetMap 來源圖徵（public/world/power_sites_v02.bin；整地高度、設備種類與排列、建物高度為本專案推估）。發電廠與焚化廠的廠區與機組範圍、建物輪廓與場內道路取自 base/infrastructure、buildings 與 transportation 的 OpenStreetMap 來源圖徵（public/world/power_plants_v01.bin；設備配置、塗裝與未註明來源的高度為本專案推估）。各地大型建物（廠房、科技廠、校舍、醫院與辦公樓、賣場、體育館、溫室）的輪廓、名稱、高度與類別取自 buildings 與 base/land_use 的 OpenStreetMap 來源圖徵（public/world/facilities/v01/；沒有標示的高度與類別為本專案推估）。廟宇、佛寺、祠堂、教堂與清真寺的位置、輪廓、名稱與類別取自 buildings 的 OpenStreetMap 來源圖徵（public/world/temples/v01/；類型細分、朝向、樓層與高度、廟埕、金爐、牌樓、戲臺與大樹為本專案推估）。體育場與體育館的輪廓取自 buildings 的 OpenStreetMap 來源圖徵，球場、跑道、遊戲場與校地範圍取自 base/land_use（public/world/sports/v01/；看台、屋頂、照明燈塔、圍網、司令台、校園圍牆與校門為本專案推估）。通訊塔、水塔、筒倉、雷達、觀景塔、纜車路線與雲霄飛車軌道的位置取自 base/infrastructure 與 buildings 的 OpenStreetMap 來源圖徵（public/world/towers_v01.json；高度、纜車塔柱與軌道起伏為本專案推估）。校園、公園、墓園、球場、跑道與高爾夫球場等用地的範圍與種類取自 base/land_use 的 OpenStreetMap 來源圖徵（public/world/zones/v01/；地面圖樣、停車格與球場線條為本專案推估）。機場套件 v07 起松山、花蓮、金門、高雄、澎湖的場站配置（滑行道、停機坪、登機門、航廈與場站建物輪廓、停車場、場內道路）同樣取自 Overture Maps 的 OpenStreetMap 來源圖徵（base/infrastructure、buildings、transportation，只採 ODbL-1.0 來源），換算為跑道座標（tools/blender/data/airport_layout_regional_osm.json）。機場套件 v06 起主機場場站（桃園國際機場 05L/23R 側的航廈與建物輪廓、登機門、滑行道、停機坪、停車場、場內道路）亦同（tools/blender/data/airport_layout_main_osm.json）。機場圍界、圍籬與外環道路依上述場站配置推算（src/sim/airfieldPlan.ts）。各地特色建築的建物輪廓與部分高度同樣取自 Overture Maps 的 OpenStreetMap 來源圖徵（tools/blender/data/landmark_footprints_*_osm.json）。',
  },
  // 水壩型式與壩高（2026-12-24）：政府資料開放授權條款第 1 版要求標示提供機關與資料名稱
  {
    category: '地圖資料',
    title: '水庫基本資料、全國現有水庫壩堰統計（水壩型式與壩高）',
    author: '經濟部水利署',
    license: '政府資料開放授權條款－第 1 版',
    url: 'https://data.gov.tw/dataset/32726',
    note: '只採用壩型與壩高數值，換算為遊戲的垂直比例（0.8）；其餘尺寸為本專案推估，不代表實際設施，也不是即時水情。',
  },
  // 港區建物輪廓（2026-12-23）：經 Overture Maps 取得的 East Asian buildings，授權為 CC BY 4.0
  {
    category: '地圖資料',
    title: 'A first high-quality vector data of buildings in East Asian countries（港區、變電所、發電廠、各地大型建物、宗教建築與體育場館輪廓）',
    author: 'Shi, Q., Zhu, J., Liu, Z., Guo, H., Liu, M., Liu, Z., & Liu, X.（2023）',
    license: 'CC BY 4.0',
    url: 'https://doi.org/10.5281/zenodo.8174931',
    note: '經 Overture Maps Foundation release 2026-12-16.0（buildings）取得；港區內的倉庫、樓房與油槽輪廓經投影、縮製、裁切並改以矩形、圓柱或多邊形表示（屬修改後資料，public/world/port_yard_v03.bin）；變電所與發電廠內的建物輪廓改以外接矩形或簡化多邊形表示（public/world/power_sites_v02.bin、power_plants_v01.bin）；各地的廠房、校舍、醫院、賣場、體育館與溫室輪廓同樣改以矩形或簡化多邊形表示（public/world/facilities/v01/）；宗教建築的輪廓改以外接矩形表示（public/world/temples/v01/）；體育場館的輪廓改以看台斷面、矩形或簡化多邊形表示（public/world/sports/v01/）。高度大多為本專案推估。',
  },
  // Copernicus DEM 授權（COP-DEM-GLO-90-F）第 6 條：經修改的資料須使用「produced using Copernicus WorldDEM-90 …」署名
  {
    category: '地圖資料',
    title: 'Copernicus DEM GLO-90',
    author: 'DLR e.V.、Airbus Defence and Space GmbH',
    notice:
      'produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
    license: 'Copernicus DEM 授權（GLO-90，免費）',
    url: 'https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM',
    note: '地形高程經重新取樣、縮製與進場走廊修整；Copernicus Digital Elevation Model (DEM) was accessed on 2026-11-29 from https://registry.opendata.aws/copernicus-dem.',
  },
  // Q4 地表色彩（2026-12-19）：ESA WorldCover 2021 Sentinel-2 合成影像，GeoTIFF 中繼資料 license 欄位為 CC-BY 4.0
  {
    category: '地圖資料',
    title: 'ESA WorldCover 2021 Sentinel-2 合成影像（地表色彩）',
    author: 'ESA WorldCover consortium',
    notice: 'ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium',
    license: 'CC BY 4.0',
    url: 'https://esa-worldcover.org',
    note: '台灣本島、金門、澎湖地表色彩：Sentinel-2 中位數合成影像（RGB）經色調調整並依遊戲投影重新取樣（屬修改後資料）；資料取自 esa-worldcover-s2 公開 S3 桶，2026-12-19。',
  },
  // 地表分類（2026-12-24）：Overture Maps release 2026-12-16.0 base/land_cover，圖徵授權欄位為 CC-BY-4.0
  {
    category: '地圖資料',
    title: 'ESA WorldCover 10 m 2021 v200（台灣本島地表分類）',
    author: 'ESA WorldCover consortium（經 Overture Maps Foundation 向量化）',
    notice: '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium',
    license: 'CC BY 4.0',
    url: 'https://docs.overturemaps.org/attribution/',
    note: '農地、市街、森林與荒地的範圍：Overture Maps base/land_cover 圖徵經投影後取樣為 50 m 格點並清理孤立格點（屬修改後資料）；海面、海岸、機場、港區與高山沿用本專案原有分類（public/world/v09/、overview_v09.bin）。',
  },
  // 金門區域（2026-12-12）：GLO-30 修改版署名；跑道座標取自 OurAirports（公眾領域）
  {
    category: '地圖資料',
    title: 'Copernicus DEM GLO-30（金門區域）',
    author: 'DLR e.V.、Airbus Defence and Space GmbH',
    notice:
      'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
    license: 'Copernicus DEM 授權（GLO-30，免費）',
    url: 'https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM',
    note: '金門與周邊海岸地形經重新取樣、平滑與機場整地修整；Copernicus Digital Elevation Model (DEM) was accessed on 2026-12-12 from https://registry.opendata.aws/copernicus-dem.',
  },
  {
    category: '地圖資料',
    title: 'OurAirports',
    author: 'OurAirports contributors',
    license: '公眾領域（Public Domain）',
    url: 'https://ourairports.com/data/',
    note: '金門機場（RCBS）06/24 跑道兩端座標與長寬',
  },
  {
    category: '字型',
    title: 'Noto Sans TC（機場、街道招牌與橋名字形）',
    author: 'The Noto Project Authors',
    license: 'SIL Open Font License 1.1',
    url: 'https://fonts.google.com/noto/specimen/Noto+Sans+TC',
    note: '航廈招牌與橋名轉為 3D 網格、街屋招牌烘進貼圖使用，字型檔不隨遊戲發佈。',
  },
  { category: '程式庫', title: 'three.js', author: 'three.js authors', license: 'MIT', url: 'https://github.com/mrdoob/three.js' },
  { category: '程式庫', title: 'React', author: 'Meta Platforms, Inc. and affiliates', license: 'MIT', url: 'https://github.com/facebook/react' },
  { category: '程式庫', title: 'Lucide 圖示（lucide-react）', author: 'Lucide Contributors', license: 'ISC', url: 'https://github.com/lucide-icons/lucide' },
  { category: '程式庫', title: 'Tailwind CSS', author: 'Tailwind Labs, Inc.', license: 'MIT', url: 'https://github.com/tailwindlabs/tailwindcss' },
];
