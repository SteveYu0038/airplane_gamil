# 遊戲資產清單

> 最後更新：2026-12-24
> 數據來源：GLB 以 `npm run assets:stats` 實測；自 P3（2026-12-13）起遊戲內 GLB 皆經 `tools/assets/optimize` 壓縮（Meshopt 幾何＋KTX2 貼圖），三角面數不變；原始檔欄只記檔名與版本；原始檔庫為本機不公開，存放位置與整理紀錄不記於本清單。
> 規範：見 [遊戲資產管理規範](asset-pipeline.md)。每個資產 PR 必須同步更新本清單。

**狀態定義**：`規劃中` → `建模中` → `待整合` → `已整合` →（`需修正`）→ `封存`

---

## 1. 資產總表

| 資產代碼 | 物件 | 類別 | 現行版本 | 狀態 | 三角面 | GLB 大小 | 貼圖 | 原始檔（版本） | 遊戲內檔案 | 最後整合 |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- | --- | --- |
| `airbus_a320neo` | 空中巴士 A320neo（外觀＋駕駛艙） | 載具 | v12（外觀面板線法線、風扇葉片重建、煞車與管路、放電刷、天線；座艙同 v11） | 已整合 | 80,982 | 8.01 MiB（壓縮後） | 4 張 4096² ＋ 1 張 2048² KTX2（法線 UASTC，其餘 ETC1S） | `Airbus_A320neo_v12.blend` | `public/models/airbus_a320neo.glb` | 2026-12-20（第三輪 V8） |
| `airbus_a350_1000` | 空中巴士 A350-1000（晨星航空塗裝，虛構航空公司；沿用 v01 塗裝設計，註冊號 B-35010 為虛構）：重建機身與機鼻、六片風擋、主翼與尾翼翼型、操縱面分件（`_Hinge`），文字改烘焙貼圖；v03 新增完整駕駛艙（6 面螢幕、遮光罩與 FCU、中央台、頂板、座椅、可動桿件）與夜間燈光掛點（尾翼標誌燈、機翼檢查燈、翼根著陸燈）；v04 重建起落架（前輪轉向、14 輪轉動、主輪轉向架傾斜、輪艙門與輪艙）；v05 座艙標字依實際尺寸重排並加夜間座艙泛光；v06 重建發動機（22 片風扇、反推套筒與葉柵、核心排氣、貼合主翼的吊架）；v07 尾翼標誌平貼、「1000」移到窗下、夜間座艙補光；v08 頂板獨立高解析貼圖（字頂朝機尾）；v09 減速板標字移到看得到的位置、頂板外殼嵌入天花板；v10 頂板按鍵凸起與旋鈕重建（含指標）；v11 推力桿、減速板桿、襟翼桿、起落架桿、側桿與方向舵踏板重建；v12 推力桿扇形檔位板、立體引擎主開關、遮光罩軟墊前緣；v13 FCU、EFIS 按鍵與主儀表板小面板立體化；v14 側邊控制台立體化（側桿底座、前輪轉向手輪、杯架、氧氣面罩盒）；v15 駕駛座椅重建（軟墊、五點式安全帶、滑軌底座）；v16 內壁窗框與飾板、駕駛艙門、置物櫃、觀察員座椅；v17 機翼與尾翼法線修正、開槽側壁壓暗；v18 機身附件（天線、機腹進排氣口與面板縫、排水桿、整流罩、雨刷）；v19 遮光罩前緣前移讓螢幕完整露出、左右外側資訊螢幕與出風口；v20 客艙門與貨艙門配件、發動機短艙接縫、卡扣與渦流片，機身中段精簡；v21 機身貼圖接縫對齊艙門、淡水痕，門縫遠距淡出；v22 垂尾與翼尖小翼碳纖斜紋、機翼面板色差與走道；v23 起落架支柱、轉向架與艙門細節；v24 精簡多餘頂點、後緣放電刷；v25 座艙環境遮蔽、EFIS 與 FCU 標字按鍵重排；v26 襟翼、縫翼、擾流板與滑軌整流罩重建；v27 操縱面圓弧前緣、機腹細縫遠距淡出；v28 機鼻改為圓鈍外形、小翼根部與機翼接平、翼尖燈改為貼合燈罩；v29 發動機與機腹使用痕跡、排氣管受熱變色、艙門與機腹同色；v30 風扇螺旋標記與翼尖星標貼回表面、機鼻探針重建；v31 機輪重建；v32 機身接縫調淡；v33 APU 排氣口重建；v34 陰影條紋、機腹面板縫與座艙標字修正，遮光罩顯示窗改即時數值；v35 機身文字改為網格、塗裝交界平滑；v36 客艙窗圓滑化並貼合機身、機身中段精簡；v37 尾翼前緣、發動機吊架與轉向架曲面加密；v38 機身文字加遠距貼片、垂直尾翼對稱；v39 襟翼內側端貼合機身；v40 中央台按鍵與旋鈕立體化、方向舵踏板重建、側台物件；v41 踏板與轉向手輪可動；v42 主警示燈、主警戒燈與自動駕駛按鍵指示燈；v43 頂板依系統重新排版（按鍵、旋鈕、撥動開關、護蓋）、遮陽板重建；v44 主儀表板下半部（起落架面板與輪形手柄、備用儀表、時鐘、出風口、收納桌板）；v45 推力桿區（弧面基座、刻度片、推力／襟翼／減速板桿、停留煞車手柄）；v46 遮光罩控制面板（FCU 與左右 EFIS 立體按鍵、旋鈕、氣壓顯示窗）；v47 無線電管理面板與引擎主開關面板；v48 後艙壁封縫、安全帶與側桿護套重建、地毯紋理、刪除看不到的面；v49 內壁飾板接縫、雙色內襯紋理與文件袋；v50 駕駛座椅皮革紋、車縫線與安全帶織紋；v51 中央台 KCCU 重排、檯面分割縫；v52 顯示器圓角框、遮光罩防眩光面材、主儀表板與側台烤漆；v53 後艙壁雙色內襯與壓條、座艙門踢板、標示牌；v54 座椅皮革紋改細，皮革與烤漆加立體細紋（遊戲端）；v55 內襯接縫改灰色凹縫、內襯底色均勻；v56 烤漆與皮革色調改青灰；v57 無線電顯示窗改光滑表面、設備面板與頂板底色改青灰；v58 螢幕框、旋鈕與按鍵改中性灰；v59 機翼與水平尾翼改淺灰漆；v60 擾流板四周密封條與薄後緣；v61 前緣金屬蒙皮改為獨立零件；v62 金色零件與起落架支柱門漆色與機身、機翼一致；v63 輪艙改為有深度的艙室；v64 前輪艙後段艙門掛在機身；v65 進氣道霧面襯裡與輪胎深淺；v66 尾噴口排氣金屬與外涵道襯裡；v67 駕駛艙窗面罩邊線；v68 風扇葉片與整流罩表面；v69 客艙窗遮光板 | 載具 | v69 | 已整合 | 471,393（外觀 290,989、座艙群組 180,404） | 9.43 MiB（壓縮後） | 6 張 4096² ＋ 2 張 2048×4096（頂板）＋ 3 張 2048²（座艙貼圖集含夜間發光）＋ 1 張 2048×512 ＋ 2 張 1024² ＋ 2 張 512² KTX2（法線、機身與翼尖小翼 UASTC，其餘 ETC1S；機身表面貼圖縮為 2048²） | `Airbus_A350_1000_v69.blend`（腳本 `tools/blender/a350_v02/`～`a350_v69/`） | `public/models/airbus_a350_1000.glb` | 2026-12-24（精細化 F79） |
| `airport_runway` | 機場跑道 3,000 × 45 m（由 `airport_kit` 取代，代碼保留不用） | 機場 | — | 封存 | — | — | — | — | 跑道面由程式生成（`src/scene/terrainMesh.ts`） | — |
| `airport_terminal` | 機場航廈（含空橋、塔台；由 `airport_kit` 取代，代碼保留不用） | 機場 | — | 封存 | — | — | — | — | 2026-12-23 起由 `airport_main` 取代程式生成的航廈 | — |
| `city_kit` | 台灣城市建築套件（北部公寓 4/5/6F、華廈 8F／12F、透天厝、騎樓街屋、南部透天與騎樓、巴洛克立面街屋、鐵皮工廠、三合院、住宅大樓 20F／30F、集合住宅 15F、辦公大樓（玻璃帷幕、石材、28F）、百貨商場、閩南古厝、硓𥑮石古厝、洋樓、廟宇、校園、單開間與雙併街屋 3F～5F、步登公寓、轉角樓 7F、電梯大樓 9F、小型商辦 10F、旅館 14F、板式辦公大樓 18F、退縮式住宅大樓 26F；立面有冷氣機、外凸鐵窗、陽台、雨遮、直立招牌、女兒牆、頂樓鐵皮與水塔） | 城市 | v04 | 已整合 | 每棟 78～5,380 | 1.97 MiB（壓縮後） | 1 張 2048×4096 底色圖集＋2 張 1024×2048（夜間窗光、ORM）KTX2（ETC1S） | `CityKit_v04.blend`（腳本 `tools/blender/build_city_kit_v04.py`，沿用 v03 腳本；v01、v02 腳本保留） | `public/models/city_kit.glb`；近景細模與遠景立面圖集 `src/scene/buildings/`，配置 `src/scene/city/`、`src/scene/suburb/suburbLayout.ts` | 2026-12-24（第七輪第三批） |
| `island_kit` | 虛構主題島建築套件：8 種主題（荷蘭風、地中海風、英倫歐陸風、東南亞風、中東風、南太平洋風、北歐風、日式風）共 40 個元件（含風車葉片可動件、樹木、碼頭、小船、燈塔、運河），以建築風格呈現，不複製特定建築 | 世界 | v01 | 已停用（2026-12-24 起由 `src/scene/isles/` 程式產生的建築取代；原始檔保留，腳本與說明文件可由版本紀錄取回） | 每件 6～1,924；全套 10,917 | 0.49 MiB（壓縮後；原 0.86） | 1 張 2048² 圖集（底色＋夜間窗光）KTX2（ETC1S） | `IslandKit_v01.blend`（腳本 `tools/blender/build_island_kit.py`） | —（`island_kit.glb` 已自 `public/models/` 移除） | 2026-12-18（P6-Q5 PR） |
| `sky_isles` | 浮光群島（虛構奇幻區域）：16 座浮空島、天穹古樹、星環門與光環、聖殿、尖塔、石拱、石橋、三種小樹、水晶、碎岩、天鯨、光羽，皆有距離 LOD；頂點烘焙環境遮蔽與日間、黃昏、月光的受光 | 世界 | v01 | 已整合 | 全檔 488,574（含各層 LOD；單組最高為主島，三層合計 93,760） | 7.51 MiB（壓縮後，相機 27 km 內才下載） | 1024² 岩石細節（UASTC）＋ 2048×1024 枝葉圖集 KTX2 各 1 張 | `SkyIsles_v01.blend`（由未壓縮 GLB 匯入；腳本 `tools/blender/sky_isles/`，配置 `src/sim/skyIslesLayout.json`） | `public/models/sky_isles.glb`（`src/scene/fantasy/`） | 2026-12-23 |
| `world_north_taiwan` | 台灣世界地形（v03 起為全島：10 km 分塊高度與地表分類、500 m 總覽網格、配置、PAPI；代碼沿用） | 世界 | world_v17（分塊 v09） | 已整合 | 串流（約 30 萬～75 萬，依視點） | 分塊合計約 15 MB（129 塊、每塊約 121 KB，依位置延遲載入）＋總覽 0.28 MB | — | 腳本 `tools/world/build_landcover_v01.py`（分塊 v09：依 ESA WorldCover 重建地表分類，高度不變）、`build_plant_ground_v01.py`（分塊 v08：整平發電廠廠區）、`build_dams_v01.py`（分塊 v07：壩址地形）、`build_rivers_v01.py`（分塊 v06：整理河谷與水庫）、`build_coast_v02.py`（分塊 v05：依實際岸線重建海岸、港區填平）、`build_world_v03.py`（v03）、`build_world_v02.py`、`add_papi_v02.py`；v02 = v01 + 松山 28 進場走廊壓低；來源資料 Copernicus DEM GLO-90；`world_layout_v02.json` 於 PR #22 原地加入金門（規範 v1.1 起不再原地修改，下次變更升為 v03） | `public/world/world_*_v02.*` | 2026-12-03（PR #6、#12） |
| `landmark_taipei_101` | 台北101（基座、8 節外傾塔身與每層窗台帶、雙階梯轉角、古錢幣、轉角如意、91 樓觀景平台、頂部收分與尖塔、航空障礙燈、弧頂裙樓） | 地標 | v02 | 已整合 | LOD0 20,652／LOD1 1,386 | 0.60 MiB（P3 壓縮後；原 1.27） | 4 張 1024² KTX2（帷幕玻璃 BaseColor／ORM／Normal／夜間窗光）＋2 張 512² KTX2（裙樓），ETC1S | `Taipei101_v02.blend`（貼圖 `textures/v02/`；腳本 `tools/blender/build_landmark_taipei_101.py`；v01 保留） | `public/models/landmark_taipei_101.glb` | 2026-12-03（PR #8 v01、PR #13 v02） |
| `landmarks_north` | 北部特色建築 12 處：圓山大飯店、中正紀念堂與兩廳院、總統府、臺北大巨蛋與國父紀念館、美麗華摩天輪（轉動）、臺北小巨蛋、南山廣場、臺北車站與新光摩天大樓、國立故宮博物院、臺北表演藝術中心、淡江大橋、蘭陽博物館；輪廓依 OSM，立面與部分高度為推估，需驗證 | 地標 | v02（場地設施與近景材質細節；樹木改由植被系統種植） | 已整合 | LOD0 每處 3,924～50,996（合計 217,056）／LOD1 86～5,780（合計 22,239） | 遠景檔 0.81 MiB＋近景檔 5.93 MiB（壓縮後） | 不含貼圖，共用 `landmarks_base` | `LandmarksNorth_v02.blend`（貼圖 `textures/v01/`；腳本 `tools/blender/build_landmarks_north.py`、`landmark_lib.py`、`landmark_site.py`；輪廓資料 `tools/blender/data/landmark_footprints_north_osm.json`） | `public/models/landmarks_north.glb`、`landmarks_north_near.glb`；`src/scene/landmarks/landmarkSystem.ts`；位置在 `world_layout_v10.json` | 2026-12-23（第五輪第五批之二） |
| `landmarks_base` | 地標套件共用材質與貼圖：16 種材質，每種一個不顯示的小三角形 | 地標 | v01 | 已整合 | 16（不顯示） | 0.57 MiB（壓縮後） | 24 張 KTX2（1024² 15 張、1024×512 2 張、512² 7 張，ETC1S） | 由 `LandmarksNorth_v01.blend` 匯出後以 `split-lod.mjs --base` 產生 | `public/models/landmarks_base.glb`；`src/scene/landmarks/landmarkSystem.ts` 最先載入 | 2026-12-23（第四輪第三批） |
| `landmarks_central`、`landmarks_south`、`landmarks_kaohsiung`、`landmarks_island` | 中南部與離島特色建築 16 處：臺中國家歌劇院、八卦山大佛、中台禪寺、慈恩塔；奇美博物館、赤崁樓、安平古堡、鵝鑾鼻燈塔；高雄 85 大樓、高雄展覽館、高雄流行音樂中心、衛武營國家藝術文化中心、國家體育場、蓮池潭龍虎塔、佛陀紀念館；莒光樓。輪廓依 OSM，立面與部分高度為推估，需驗證 | 地標 | v02（場地設施與近景材質細節；樹木改由植被系統種植） | 已整合 | LOD0 每處 4,724～83,884（合計 375,159）／LOD1 636～13,066（合計 48,371） | 遠景檔 0.38／0.26／0.99／0.05 MiB＋近景檔 2.02／1.41／6.86／0.21 MiB（壓縮後） | 不含貼圖，共用 `landmarks_base` | `LandmarksSouth_v02.blend`（貼圖 `textures/v01/`；腳本 `tools/blender/build_landmarks_south.py`、`landmark_lib.py`、`landmark_site.py`；輪廓資料 `tools/blender/data/landmark_footprints_south_osm.json`） | `public/models/landmarks_<分區>.glb`、`landmarks_<分區>_near.glb`；位置在 `world_layout_v10.json`（`tools/world/build_world_v10.py`） | 2026-12-23（第五輪第五批之二） |
| `airport_main` | 主機場（起始機場）：依桃園國際機場 05L/23R 側 OSM 實際配置的場站 `APT_Site_main`（三座航廈、五條登機廊廳、42 座空橋、65 m 塔台、貨運站與場站建物、維修棚廠、停機坪與滑行道聯集鋪面、停車場 5,322 格、高架道路、機位標線、滑行道邊燈、照明桿）與停放客機遠景模型 `APT_acft_N`／`APT_acft_W`；樓高、立面與屋頂形式為推估，需驗證 | 機場 | v10（機場套件；航廈前方道路、人行鋪面、停車場與第三航廈前廣場） | 已整合 | 場站合計 111,389（航廈 16,650、鋪面 4,401、建物 9,845、棚廠 2,224、塔台 832、近景細部 77,437）；停放客機 838／950 | 共用 `airport_kit.glb` 2.81 MiB（v10，壓縮後） | 新增 3 張 KTX2（瀝青 BaseColor／Normal 512²、停放客機 BaseColor 2048×1024） | `AirportKit_v10.blend`（腳本 `tools/blender/build_airport_kit.py`＋`airport_main_site.py`、`airport_landside.py`；配置資料 `tools/blender/data/airport_layout_main_osm.json`，由 `make_airport_layout_main.py` 產生，© OpenStreetMap contributors，ODbL 1.0） | `src/scene/mainAirport.ts`（`airportSite.ts`）掛載 `APT_Site_main`；近景細部依畫質距離顯示 | 2026-12-24（第七輪第四批） |
| `airport_songshan` | 台北松山機場（第三機場）：依 OSM 實際配置的場站 `APT_Site_songshan`（第一、第二航廈、8 座空橋、塔台、棚廠、停機坪與滑行道聯集鋪面、停車場、場內道路、17 個停放位置）；立面、屋頂、塔台外形與停放位置為推估，需驗證 | 機場 | v10（機場套件） | 已整合 | 場站合計 73,124 | `airport_songshan.glb` 1.85 MiB（壓縮後，30 km 內才下載） | 不含貼圖，沿用 `airport_kit` 材質 | `AirportKit_v10.blend`（腳本 `tools/blender/build_airport_kit.py`＋`airport_regional_site.py`、`airport_landside.py`；配置資料 `tools/blender/data/airport_layout_regional_osm.json`，由 `make_airport_layout_regional.py` 產生，© OpenStreetMap contributors，ODbL 1.0）；航廈分界沿用 `airport_layout_osm.json` | `src/scene/secondaryAirports.ts` 載入 `APT_Site_songshan`，由 `src/scene/airportSite.ts` 掛載 | 2026-12-24（第七輪第四批） |
| `airport_hualien` | 花蓮機場（第二機場）：依 OSM 實際配置的場站 `APT_Site_hualien`（航廈與圓形附屬棟、3 座空橋（推估）、塔台、場站建物、棚廠、鋪面、停車場、6 個停放位置）；立面、屋頂、塔台外形與停放位置為推估，需驗證 | 機場 | v10（機場套件） | 已整合 | 場站合計 54,726 | `airport_hualien.glb` 1.40 MiB（壓縮後，30 km 內才下載） | 不含貼圖，沿用 `airport_kit` 材質 | `AirportKit_v10.blend`（腳本 `tools/blender/build_airport_kit.py`＋`airport_regional_site.py`、`airport_landside.py`；配置資料 `tools/blender/data/airport_layout_regional_osm.json`，由 `make_airport_layout_regional.py` 產生，© OpenStreetMap contributors，ODbL 1.0）；航廈輪廓沿用 `airport_layout_osm.json` | `src/scene/secondaryAirports.ts` 載入 `APT_Site_hualien`，由 `src/scene/airportSite.ts` 掛載 | 2026-12-24（第七輪第四批） |
| `airport_kinmen` | 金門尚義機場：依 OSM 實際配置的場站 `APT_Site_kinmen`（航廈、2 座空橋、塔台、場站建物、鋪面、高架引道、停車場、6 個停放位置）；取代 v04 推估配置；立面、屋頂、塔台外形與停放位置為推估，需驗證 | 機場 | v10（機場套件） | 已整合 | 場站合計 29,343 | `airport_kinmen.glb` 0.70 MiB（壓縮後，30 km 內才下載） | 不含貼圖，沿用 `airport_kit` 材質 | `AirportKit_v10.blend`（腳本 `tools/blender/build_airport_kit.py`＋`airport_regional_site.py`、`airport_landside.py`；配置資料 `tools/blender/data/airport_layout_regional_osm.json`，由 `make_airport_layout_regional.py` 產生，© OpenStreetMap contributors，ODbL 1.0） | `src/scene/secondaryAirports.ts` 載入 `APT_Site_kinmen`，由 `src/scene/airportSite.ts` 掛載 | 2026-12-24（第七輪第四批） |
| `airport_kaohsiung` | 高雄小港機場：依 OSM 實際配置的場站 `APT_Site_kaohsiung`（國際航廈與兩條指廊、12 座空橋、國內航廈、人行天橋、塔台、棚廠、貨運站與場站建物、鋪面、停車場、29 個停放位置）；立面、屋頂、塔台外形與停放位置為推估，需驗證 | 機場 | v10（機場套件） | 已整合 | 場站合計 83,671 | `airport_kaohsiung.glb` 1.92 MiB（壓縮後，30 km 內才下載） | 不含貼圖，沿用 `airport_kit` 材質 | `AirportKit_v10.blend`（腳本 `tools/blender/build_airport_kit.py`＋`airport_regional_site.py`、`airport_landside.py`；配置資料 `tools/blender/data/airport_layout_regional_osm.json`，由 `make_airport_layout_regional.py` 產生，© OpenStreetMap contributors，ODbL 1.0） | `src/scene/secondaryAirports.ts` 載入 `APT_Site_kaohsiung`，由 `src/scene/airportSite.ts` 掛載 | 2026-12-24（第七輪第四批） |
| `airport_penghu` | 澎湖馬公機場：依 OSM 實際配置的場站 `APT_Site_penghu`（航廈、3 座空橋、塔台、場站建物、鋪面、停車場、9 個停放位置）；立面、屋頂、塔台外形與停放位置為推估，需驗證 | 機場 | v10（機場套件） | 已整合 | 場站合計 28,388 | `airport_penghu.glb` 0.67 MiB（壓縮後，30 km 內才下載） | 不含貼圖，沿用 `airport_kit` 材質 | `AirportKit_v10.blend`（腳本 `tools/blender/build_airport_kit.py`＋`airport_regional_site.py`、`airport_landside.py`；配置資料 `tools/blender/data/airport_layout_regional_osm.json`，由 `make_airport_layout_regional.py` 產生，© OpenStreetMap contributors，ODbL 1.0） | `src/scene/secondaryAirports.ts` 載入 `APT_Site_penghu`，由 `src/scene/airportSite.ts` 掛載 | 2026-12-24（第七輪第四批） |
| `parked_aircraft` | 停放客機：窄體 `ACFT_N`、廣體 `ACFT_W` 各兩層（分別由 `airbus_a320neo` v12、`airbus_a350_1000` v39 外觀簡化；廣體縮短機身為 A350-900 級，長度為推估，需驗證），八種虛構塗裝由著色器繪製；六座機場共用 | 載具 | v02 | 已整合 | 窄體 24,901／4,613、廣體 40,182／5,493（LOD0／LOD1） | 2.11 MiB（壓縮後，接近機場時才下載） | 4 張 4096×2048（底色、法線）＋ 2 張 2048×1024（ORM）KTX2 | `ApronFleet_v02.blend`（腳本 `tools/blender/build_apron_fleet.py`＋`apron_fleet_atlas.py`） | `public/models/parked_aircraft.glb`（`src/scene/apronFleet.ts`） | 2026-12-23（A350 F43） |
| `gse_kit` | 地勤設備 18 種各兩層：推機車、拖桿、輸送帶車、拖車頭、行李車、貨盤車、升降平台、餐勤車、加油車、電源車、登機梯、接駁車、勤務車、交通錐、輪檔；六座機場共用 | 載具 | v01 | 已整合 | 每種 LOD0 ≤ 1,700、LOD1 ≤ 320（合計 20,528） | 0.63 MiB（壓縮後，接近機場時才下載） | 2 張 1024² KTX2（底色、ORM） | `GseKit_v01.blend`（腳本 `tools/blender/build_gse_kit.py`） | `public/models/gse_kit.glb`（`src/scene/apronFleet.ts`、`apronLayout.ts`） | 2026-12-23（第五輪第二批） |
| `port_crane` | 岸肩貨櫃起重機：箱型梁、欄杆、梯子、機房、行走機構，小車與吊具可動；兩種塗裝由著色器換色 | 地標 | v03 | 已整合 | 21,252／9,144／3,047（另小車、吊具） | 3.10 MiB（壓縮後，接近港口時才下載） | 底色 4096²、法線與 ORM 2048² KTX2 | `PortCrane_v03` | `public/models/port_crane.glb`；`src/scene/port/` | 2026-12-23（第七輪第一批） |
| `port_props` | 港口小件：門式起重機、拖車、照明桿、繫船柱、防舷材、消波塊、40 呎高櫃 4 款（虛構品牌） | 地標 | v01 | 已整合 | 門式機 4,506、拖車 1,792、其餘 ≤ 306（LOD0） | 1.06 MiB（同上） | 3 張 2048² KTX2 | `PortProps_v01` | `public/models/port_props.glb`；`src/scene/port/` | 2026-12-23（第七輪第一批） |
| `container_ship` | 貨櫃輪（長 220 m，虛構船名與船公司）；船上貨櫃由程式堆疊，船身 5 色由著色器換色 | 載具 | v02 | 已整合 | 18,736／8,999／2,772 | 2.59 MiB（同上） | 底色 4096²、法線與 ORM 2048² KTX2 | `ContainerShip_v02` | `public/models/container_ship.glb`；`src/scene/port/`、`src/scene/seaScenery.ts` | 2026-12-23（第七輪第一批） |
| `sea_props` | 海上套件：渡輪、漁船、燈塔、離岸風機塔架與轉子、三腳基座、單樁基座，各三級 | 載具 | v03 | 已整合 | 渡輪 6,564、漁船 7,646、其餘 ≤ 1,972（LOD0） | 2.49 MiB（同上） | 底色 4096²、法線與 ORM 2048² KTX2 | `SeaProps_v03` | `public/models/sea_props.glb`；`src/scene/seaScenery.ts` | 2026-12-23（第七輪第一批） |
| `cliff_kit` | 山區與海崖岩石：崖面突岩 3 款、巨礫 3 款、落石堆，各三級；岩面由 `terrainMountain.ts` 的岩壁著色即時產生 | 世界 | v01 | 已整合 | 突岩 2,985／1,194／348、巨礫 894／298／98、落石堆 2,388／894／278 | 0.46 MiB（壓縮後，接近岩壁時才下載） | 無（共用 `mtn_rock_v01.ktx2`） | `CliffKit_v01` | `public/models/cliff_kit.glb`；`src/scene/cliffs/` | 2026-12-24（第七輪第二批） |
| `mtn_canopy`、`mtn_rock` | 山區地表圖磚：林冠（涵蓋 128 m）與岩壁（48 m），法線、明暗與色相／高低合成一張 | 世界 | v01 | 已整合 | — | 1.26＋1.16 MiB（進入遊戲後背景下載） | 各 1024² KTX2（UASTC） | 無（`tools/terrain/bake_mountain_tiles.py` 產生） | `public/textures/`；`src/scene/terrainMountain.ts` | 2026-12-24（第七輪第二批） |
| `world_region_kinmen` | 金門區域地形（大金門、烈嶼與周邊海域，1:1 比例）與防風林、閩南聚落；金門大橋見 `great_bridges` | 世界 | region_kinmen 高度 v03、分類 v04（依實際岸線重建；v02 為平移至台灣正西方並裁切東側海域） | 已整合 | 串流（區域 448 塊，遠離時被視距裁切） | 1.6 MB（未壓縮：高度 1.09 MiB＋分類 0.54 MiB） | — | `tools/world/build_region_kinmen_v01.py`（來源：Copernicus DEM GLO-30 N24 E118 圖塊；跑道：OurAirports） | `public/world/region_kinmen_*_v01.bin`；`world_layout_v02.json` 的 `regions`／`bridges` | 2026-12-13（PR #22） |
| `world_region_penghu` | 澎湖區域地形（澎湖本島、白沙、西嶼與周邊海域，1:1 比例）與馬公等 4 個鄉鎮聚落；澎湖跨海大橋見 `great_bridges` | 世界 | region_penghu 高度 v02、分類 v03（依實際岸線重建） | 已整合 | 串流（遠離時被視距裁切） | 1.2 MB（高度 0.81 MB＋分類 0.41 MB） | — | `tools/world/build_world_v04.py`（來源：Copernicus DEM GLO-30 N23 E119 圖塊；跑道：OurAirports） | `public/world/region_penghu_*_v01.bin`；`world_layout_v04.json` 的 `regions`／`bridges` | 2026-12-18（P5 PR） |
| `world_region_isl` | 虛構主題島地形區域 8 座：風車島、藍灣島（有跑道）與古堡島、櫻嶼、峽灣島、椰影環礁、金塔島、沙丘島；手繪岸線加程序化地形，非真實地理；聚落配置由程式產生（`src/scene/isles/plan/`） | 世界 | region_isl_*_v02 | 已整合 | 串流（靠近時用 25 m 格） | 0.54 MB（16 檔合計） | — | `tools/world/build_isles_v02.ts`、`tools/world/isles/shapes.ts`（程序化，無外部資料） | `public/world/region_isl_*_v02.bin`；`world_layout_v18.json` 的 `regions`／`islands` | 2026-12-24（第七輪第六批） |
| `world_satellite` | 地表寫實色彩（Q4）：台灣本島總覽影像、126 張 10 km 分塊影像（1024²，約 9.8 m／像素）、金門與澎湖區域影像（25 m／像素） | 世界 | sat_v01 | 已整合 | — | 分塊合計約 17.4 MiB（每張約 145 KB，相機 12 km 內才載入）＋總覽 0.27 MiB＋金門 0.27 MiB＋澎湖 0.11 MiB | WebP（sRGB）；顯示記憶體每張分塊約 5.6 MB（含 mipmap） | `tools/world/build_satellite_v01.py`（來源：ESA WorldCover 2021 Sentinel-2 合成影像，CC BY 4.0，需驗證） | `public/world/sat/v01/`；`world_layout_v07.json` 的 `terrain.satellite`；`src/scene/terrainSatellite.ts` | 2026-12-19（P7-Q4 PR） |
| `world_roads` | 台灣本島道路、鐵路、河川與水面向量資料：10 km 分塊，執行期沿地形鋪成網格，並供城市沿街配置使用；v02 起含橋面高度與橋墩，v03 切除海面上的道路，v04 依新岸線重建並加入魚塭、鹽田與埤塘，v05 依整理過的河谷重算橋面高度並附上水庫水位，v06 配合水壩調整水面，v07 整理鐵路（雙線併成一條、站場股道展開、刪除規劃中路線）並附列車路線 `trains.json`；軌道表面、電車線桿與七種列車由程式產生；離島為 islands_v02 | 世界 | roads_v07、islands_v02（舊版封存於 git 歷史） | 已整合 | 串流（依畫質 1.5–14 km 內建置） | 分塊合計 13.5 MiB（127 塊）＋離島 0.27 MiB（19 塊），依相機距離延後載入 | — | `tools/world/build_roads_v06.py`、`build_railway_v01.py`、`build_islands_v02.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0） | `public/world/roads/v07/`、`roads/islands_v02/`；`src/scene/roads/`、`src/scene/rail/` | 2026-12-24（第六輪補修二十五） |
| `great_bridges` | 大型橋梁：金門大橋、澎湖跨海大橋、高屏溪斜張橋；橋體、鋼索、橋名與夜間投光由程式沿實際橋軸產生，三級 | 世界 | r7 | 已整合 | 金門 111,530／19,182／6,446、澎湖 92,704／9,934／2,846、高屏溪 20,590／3,182／1,208（分段載入） | 隨程式碼（橋軸 1.8 KiB、字形 25 KiB，未壓縮） | 無（程式產生） | `tools/world/build_great_bridges_v01.py`、`build_bridge_glyphs_v01.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0；Noto Sans TC，OFL） | `src/sim/greatBridges.ts`、`greatBridgeData.json`；`src/scene/bridges/` | 2026-12-24（第七輪第五批） |
| `world_dams` | 水庫大壩、溢洪道與攔河堰：39 座主要水壩（土石壩、拱壩、重力壩、攔河堰、橡皮壩）與 212 處低堰，造型、材質與白水由程式產生 | 世界 | dams_v01 | 已整合 | 主要量體每座約 180～3,140；1.5 km 內加上欄杆、階梯與閘門細件，每座最多約 5,700 | 41 KiB（延後載入） | 無（程式產生） | `tools/world/build_dams_v01.py`、`data/dam_sites_v01.json` | `public/world/dams_v01.json`；`src/scene/dams/` | 2026-12-24（第六輪補修十四） |
| `world_signals` | 設有號誌的道路節點（台灣本島、金門、澎湖），執行期併成路口並決定時相、標線與號誌桿；號誌桿、燈面與燈光由程式產生 | 世界 | signals_v01 | 已整合 | 號誌桿每支 442（200 m 內）／92（900 m 內） | 168 KiB（延後載入） | 無（程式產生） | `tools/world/build_signals_v01.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0） | `public/world/signals_v01.bin`；`src/scene/roads/signal*.ts` | 2026-12-24（第六輪補修十五） |
| `world_power` | 輸電鐵塔、電桿與電力線（台灣本島、金門、澎湖）：28,100 座、線路 2,168 條；七種塔型、礙子連、電線、標示球與障礙燈由程式產生 | 世界 | power_v01 | 已整合 | 每座 1,568～3,606（240 m 內）／52～492（900 m 內）／16～228（更遠）；電桿 108／8 | 287 KiB（延後載入） | 無（程式產生） | `tools/world/build_power_v01.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0） | `public/world/power_v01.bin`；`src/scene/power/` | 2026-12-24（第六輪補修十六） |
| `world_energy` | 太陽光電場（808 個區塊，其中水上 298）與陸上風機（392 座）：光電板陣列、變流器、風機與障礙燈由程式產生 | 世界 | energy_v01 | 已整合 | 風機每座 1,506（900 m 內）／116（更遠）；光電場全部合計約 10 萬 | 48 KiB（延後載入） | 無（程式產生） | `tools/world/build_energy_v01.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0） | `public/world/energy_v01.bin`；`src/scene/energy/` | 2026-12-24（第六輪補修十七） |
| `world_power_sites` | 變電所 339 處（台灣本島、金門、澎湖）：整地平台、圍牆、場內道路、開關場間隔 530 組、變壓器 468 台、設備大樓與高桿燈由程式產生 | 世界 | power_sites_v02 | 已整合 | 345 kV 間隔 2,792（320 m 內）／188、161 kV 間隔 1,812／112、變壓器 418／94；平台與建物全部合計約 5.3 萬 | 92 KiB（延後載入） | 無（程式產生） | `tools/world/build_power_sites_v02.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0；建物輪廓另有 Shi 等人〔2023〕，CC BY 4.0） | `public/world/power_sites_v02.bin`；`src/scene/power/site*.ts` | 2026-12-24（第六輪補修十八） |
| `world_power_plants` | 發電廠 24 處、垃圾焚化廠 9 處、汽電共生廠 5 處（台灣本島、金門、澎湖）：煙囪 103 支、鍋爐房、汽機房、集塵設備、廢熱回收鍋爐、圓頂煤倉、圍阻體、輸煤廊道、油槽、廠房、整地平台與場內道路由程式產生 | 世界 | power_plants_v01 | 已整合 | 全部合計約 8.2 萬，另有近處細部 13.6 萬 | 110 KiB（延後載入） | 無（程式產生） | `tools/world/build_power_plants_v01.py`、設定 `tools/world/data/power_plants_v01.json`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0；建物輪廓另有 Shi 等人〔2023〕，CC BY 4.0） | `public/world/power_plants_v01.bin`；`src/scene/power/plant*.ts` | 2026-12-24（第六輪補修十九） |
| `world_facilities` | 各地大型建物 81,510 個量體（台灣本島、金門、澎湖；坡地上的建物分為數階）：廠房與倉庫 60,304、科技廠 291、校舍 10,136、醫院與辦公樓 4,889、賣場 1,087、體育館與禮堂 4,321、溫室 482，以及廠區與坡地平台 22,240 處由程式產生 | 世界 | facilities_v01 | 已整合 | 每棟約 39（大型量體，不含近處細部）；依畫質分距離顯示 | 5,011 KiB，42 塊（延後載入） | 無（程式產生） | `tools/world/build_facilities_v01.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0；建物輪廓另有 Shi 等人〔2023〕，CC BY 4.0） | `public/world/facilities/v01/`；`src/scene/facility/` | 2026-12-24（第六輪補修二十三） |
| `world_stations` | 車站 432 座（台灣本島：高鐵、台鐵、支線、捷運、中運量、輕軌）：月台 686 座、站房 228 棟、跨軌天橋 104 座、高架車站大廳 144 座；雨棚、設備與候車旅客由程式產生 | 世界 | stations_v01 | 已整合 | 每站約 700（量體），另有近處細部約 2,000；依畫質 1.5～5.6 km 內建立 | 214 KiB（延後載入） | 無（程式產生） | `tools/world/build_stations_v01.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0） | `public/world/stations_v01.json`；`src/scene/rail/station*.ts` | 2026-12-24（第六輪補修二十六） |
| `world_zones` | 用地地面 44,182 處（台灣本島、金門、澎湖）：校園、醫院、工業區、公園、墓園、高爾夫球場、駕訓場、跑道與各式球場；草坪、步道、停車格與線條由著色器即時繪製 | 世界 | zones_v01 | 已整合 | 不增加場景面數（畫成地面圖） | 3,189 KiB，45 塊（延後載入） | 無（程式產生；地面圖顯示記憶體 17～106 MiB，依畫質） | `tools/world/build_zones_v01.py`（來源：Overture Maps release 2026-12-16.0 的 OpenStreetMap 衍生資料，ODbL-1.0） | `public/world/zones/v01/`；`src/scene/zones/` | 2026-12-24（第六輪補修二十四） |
| `cloud_textures` | 雲貼圖：積雲雲體 6 種 × 4 個仰角，六方向受光（`cloud_heaps_a`、`cloud_heaps_b`）；卷雲與高積雲（`cirrus`） | 環境 | v01 | 已整合 | — | 5.54 MiB（貼圖檔，進入遊戲後背景下載） | 2 張 2304×1536 KTX2 ＋ 1 張 1024² WebP | 無 `.blend`（腳本 `tools/clouds/bake_cloud_heaps.py`、`bake_cirrus.py`） | `public/textures/`（`src/scene/clouds/`） | 2026-12-23（第五輪第三批） |
| `foliage_textures` | 枝葉貼圖：闊葉、針葉、松針、羽狀葉、竹葉、灌木、樹皮、木麻黃、相思樹、林投、椰子共 12 格（`foliage` 顏色與透明度、`foliage_n` 法線與厚度）；樹木模型 12 種由程式產生 | 環境 | v02 | 已整合 | 每棵 156～504 | 0.66 MiB（貼圖檔，進入遊戲後背景下載） | 2048×1536、1024×768 WebP 各 1 張 | 無 `.blend`（腳本 `tools/vegetation/bake_foliage_atlas.py`） | `public/textures/`（`src/scene/vegetation/`） | 2026-12-23（第五輪第四批） |

### 1.1 預算對照

| 資產代碼 | 三角面（現況／上限） | GLB（現況／上限） | 判定 |
| --- | --- | --- | --- |
| `airbus_a320neo` | 80,982 ／ 外觀 300,000＋座艙 200,000（預算 v2） | 8.01 ／ 16 MiB | 符合 |
| `airbus_a350_1000` | 外觀 290,989 ／ 300,000（97%）；座艙群組 180,404 ／ 200,000（預算 v2.1） | 9.43 ／ 16 MiB | 符合（貼圖顯示記憶體 154.00 ／ 192 MiB，80%） |
| `landmark_taipei_101` | LOD0 20,652 ／ 40,000（建議，依精修目標 2–4 萬面調整） | 1.27 ／ 5 MiB | 符合 |
| `landmarks_north` | 每處 LOD0 ≤ 50,996 ／ 120,000；LOD1 ≤ LOD0 的 19.2% ／ 50% | 0.81、5.93 ／ 每檔 8 MiB | 符合（首次載入 22.02 ／ 24 MiB，92%，下一批前需先評估） |
| `landmarks_central`、`_south`、`_kaohsiung`、`_island` | 每處 LOD0 ≤ 83,884 ／ 120,000；LOD1 ≤ LOD0 的 22.1% ／ 50% | 每檔 ≤ 6.86 ／ 8 MiB | 符合（都不在首次載入範圍；高雄近景檔 86%，再加內容前先拆檔） |
| `airport_kit`（主機場場站、停放客機、通用元件與全部機場材質） | 主機場 111,389；停放客機遠景 838／950 ／ 每組 120,000 | 2.81 ／ 8 MiB | 符合（主機場 93%，再加內容前先拆出近景細部） |
| `airport_songshan`、`airport_hualien`、`airport_kinmen`、`airport_kaohsiung`、`airport_penghu` | 73,124、54,726、29,343、83,671、28,388 ／ 每組 120,000 | 1.85、1.40、0.70、1.92、0.67 ／ 8 MiB | 符合（高雄 70% 最高）；不含貼圖，相機 30 km 內才下載 |
| `parked_aircraft` | 每型每層 ≤ 40,182 ／ 60,000 | 2.11 ／ 8 MiB | 符合；接近機場時才下載 |
| `gse_kit` | 每種兩層合計 ≤ 2,000 ／ 8,000 | 0.63 ／ 4 MiB | 符合；接近機場時才下載 |
| `city_kit` | 每棟 ≤ 5,380 ／ 每棟 8,000 | 1.97 ／ 4 MiB | 符合 |
| `sky_isles` | 單組三層合計 ≤ 93,760 ／ 每組 120,000（78%） | 7.51 ／ 8 MiB（94%） | 符合；接近時才下載，再加內容前先拆成近景與遠景兩檔 |
| `port_crane`、`container_ship` | 三級合計 33,443、30,507 ／ 每組 40,000 | 3.10、2.59 ／ 8 MiB | 符合；接近時才下載 |
| `port_props`、`sea_props` | 每件三級合計 ≤ 7,284、10,825 ／ 每組 12,000、16,000 | 1.06、2.49 ／ 8 MiB | 符合；接近時才下載。全部模型貼圖顯示記憶體 490.5 ／ 512 MiB（96%），下一批大型模型前需先提出釋放方案 |
| `island_kit` | 已停用，不下載 | — | 顯示記憶體釋出 10.67 MiB；改由 `src/scene/isles/` 產生，整座聚落的 LOD1 ≤ 50%、LOD2 ≤ 15%（單元測試） |

> 上限為初始建議值，需於 MacBook Pro 實機驗證（見規範第 5.2 節）。

### 1.2 來源與授權

> 本節自 2026-12-19 起建立：每筆資產登錄「來源網址、授權、取得日期」。自製資產的授權依本專案 [LICENSE](../LICENSE)（保留所有權利）；外部資料依其原授權，並須同步登錄遊戲內致謝頁（`src/game/credits.ts`）。未知者標「待補」。打包進遊戲的 npm 套件授權全文由建置自動產生 `THIRD_PARTY_NOTICES.txt`，不在本表列出。

| 資產代碼 | 來源 | 來源網址 | 授權 | 取得日期 |
| --- | --- | --- | --- | --- |
| `airbus_a320neo` | 自製（Blender） | — | 本專案保留所有權利 | 自製（不適用） |
| `airbus_a350_1000` | 自製（Blender 腳本，依 Airbus 公開尺寸推估）；塗裝文字以 Cormorant Garamond、Noto Serif TC、座艙標字以 Inter 字型繪入貼圖（字型檔不隨遊戲發佈） | https://fontsource.org/fonts/cormorant-garamond 、https://fontsource.org/fonts/noto-serif-tc 、https://rsms.me/inter/ | 模型與貼圖本專案保留所有權利；字型 SIL Open Font License 1.1 | 2026-12-20 |
| `city_kit` | 自製（Blender 腳本程序化產生） | — | 本專案保留所有權利 | 自製（不適用） |
| `sky_isles` | 自製（Python 腳本程序化產生模型、貼圖與烘焙，無外部素材） | — | 本專案保留所有權利 | 自製（不適用） |
| `island_kit` | 自製（Blender 腳本程序化產生） | — | 本專案保留所有權利 | 自製（不適用） |
| `landmark_taipei_101` | 自製（Blender，依公開外觀建模） | — | 本專案保留所有權利 | 自製（不適用） |
| `airport_kit`、`airport_songshan`、`airport_hualien`、`airport_kinmen`、`airport_kaohsiung`、`airport_penghu` | OpenStreetMap（場站配置，經 Overture Maps release 2026-12-16.0 取得）＋自製模型與程序化貼圖；招牌字以 Noto Sans TC 轉成網格（字型檔不隨遊戲發佈） | https://www.openstreetmap.org/copyright 、https://fonts.google.com/noto/specimen/Noto+Sans+TC | 配置資料 ODbL 1.0；字型 SIL Open Font License 1.1；模型與貼圖本專案保留所有權利 | 2026-12-23 |
| `cloud_textures` | 自製（程序化密度場離線積分） | — | 本專案保留所有權利 | 自製（不適用） |
| `foliage_textures` | 自製（程序化繪製） | — | 本專案保留所有權利 | 自製（不適用） |
| `parked_aircraft`、`gse_kit` | 自製（客機由本專案 A320neo、A350-1000 模型簡化，地勤設備以 Blender 腳本產生）；塗裝與航空公司名稱皆虛構 | — | 本專案保留所有權利 | 自製（不適用） |
| `port_crane`、`port_props`、`container_ship`、`sea_props` | 自製（Blender 腳本程序化產生；尺寸依製造商公開技術文件，見 `docs/port-sea-r7.md` 第 1.2 節）；品牌、船名與編號皆虛構 | — | 本專案保留所有權利 | 自製（不適用） |
| `landmarks_north` | OpenStreetMap（建物輪廓與部分高度，經 Overture Maps release 2026-12-16.0 取得）＋自製模型與程序化貼圖 | https://www.openstreetmap.org/copyright | 輪廓資料 ODbL 1.0；模型與貼圖本專案保留所有權利 | 2026-12-23 |
| `landmarks_central`、`landmarks_south`、`landmarks_kaohsiung`、`landmarks_island` | OpenStreetMap（建物輪廓與部分高度，經 Overture Maps release 2026-12-16.0 取得）＋自製模型 | https://www.openstreetmap.org/copyright | 輪廓資料 ODbL 1.0；模型本專案保留所有權利 | 2026-12-23 |
| `world_north_taiwan` | Copernicus DEM GLO-90（高程） | https://registry.opendata.aws/copernicus-dem | Copernicus DEM 授權（GLO-90，免費，需署名） | 2026-11-29 |
| `airport_main` | OpenStreetMap（場站配置、停車場與場內道路，經 Overture Maps 2026-12-16.0 取得，只採 OSM 來源圖徵）＋自製模型 | https://www.openstreetmap.org/copyright | 配置資料 ODbL 1.0；模型本專案保留所有權利 | 2026-12-23 |
| `airport_kaohsiung`、`airport_penghu` | OpenStreetMap（場站配置，經 Overture Maps 2026-12-16.0 取得，只採 OSM 來源圖徵）＋自製模型 | https://www.openstreetmap.org/copyright | 配置資料 ODbL 1.0；模型本專案保留所有權利 | 2026-12-20 |
| `world_region_kinmen` | Copernicus DEM GLO-30（高程）＋OurAirports（跑道） | https://registry.opendata.aws/copernicus-dem | Copernicus DEM 授權（GLO-30，免費，需署名）；跑道公眾領域 | 2026-12-12 |
| `world_region_penghu` | Copernicus DEM GLO-30（高程）＋OurAirports（跑道） | https://registry.opendata.aws/copernicus-dem | Copernicus DEM 授權（GLO-30，免費，需署名）；跑道公眾領域 | 待補 |
| `world_region_isl` | 自製（程序化產生，無外部資料） | — | 本專案保留所有權利 | 自製（不適用） |
| `world_satellite` | ESA WorldCover 2021 Sentinel-2 合成影像 | https://esa-worldcover.org | CC BY 4.0（需驗證） | 2026-12-19 |
| `world_roads` | OpenStreetMap（經 Overture Maps 取得：transportation/segment、base/water） | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」） | 2026-12-19 |
| `world_dams` | OpenStreetMap（經 Overture Maps 取得：base/infrastructure 的 dam、weir）；經濟部水利署「水庫基本資料」（壩型與壩高） | https://www.openstreetmap.org/copyright 、https://data.gov.tw/dataset/32726 | ODbL 1.0；政府資料開放授權條款－第 1 版（需標示提供機關） | 2026-12-24 |
| `world_signals` | OpenStreetMap（經 Overture Maps 取得：base/infrastructure 的 traffic_signals） | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」） | 2026-12-24 |
| `world_power` | OpenStreetMap（經 Overture Maps 取得：base/infrastructure 的 power_line、minor_line、power_tower、power_pole） | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」） | 2026-12-24 |
| `world_energy` | OpenStreetMap（經 Overture Maps 取得：base/infrastructure 的 plant、generator，能源別為 solar、wind） | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」） | 2026-12-24 |
| `world_power_sites` | OpenStreetMap（經 Overture Maps 取得：base/infrastructure 的 substation、buildings/building）；Shi 等人（2023）東亞建物輪廓 | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org 、https://doi.org/10.5281/zenodo.8174931 | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」）；CC BY 4.0 | 2026-12-24 |
| `world_power_plants` | OpenStreetMap（經 Overture Maps 取得：base/infrastructure 的 plant 與 generator、buildings/building、transportation/segment 的 service）；Shi 等人（2023）東亞建物輪廓；煙囪尺寸見 `docs/power-plants-r6t.md` | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org 、https://doi.org/10.5281/zenodo.8174931 | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」）；CC BY 4.0 | 2026-12-24 |
| `world_facilities` | OpenStreetMap（經 Overture Maps 取得：buildings/building、base/land_use、transportation/segment）；Shi 等人（2023）東亞建物輪廓 | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org 、https://doi.org/10.5281/zenodo.8174931 | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」）；CC BY 4.0 | 2026-12-24 |
| `world_stations` | OpenStreetMap（經 Overture Maps 取得：base/infrastructure 的月台與車站、buildings/building 的 train_station） | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」） | 2026-12-24 |
| `world_zones` | OpenStreetMap（經 Overture Maps 取得：base/land_use） | https://www.openstreetmap.org/copyright 、https://docs.overturemaps.org | ODbL 1.0（衍生資料庫依相同授權提供；署名「© OpenStreetMap contributors」） | 2026-12-24 |

---

## 2. A320neo 詳細資料

### 2.1 現行 GLB 組成（`airbus_a320neo.glb`）

| 項目 | 數值 |
| --- | --- |
| 檔案大小 | 8,396,004 bytes（8.01 MiB，Meshopt＋KTX2 壓縮後；v11 為 4.60 MiB） |
| 三角面／頂點 | 80,982 ／ 64,134（v11：57,318 ／ 52,836） |
| 節點 | 152（網格 98、帶 extras 80） |
| 材質 | 22（`M_Airbus_Exterior` 外觀共用；v12 新增無貼圖的 `M_Airbus_FanBlade`、`_Spinner`、`_GearMetal`、`_DarkDetail`、`_DetailPaint`；座艙 `M_Cockpit_*` 16 種，含 v11 新增面板貼圖、遮光罩、螢幕框、按鍵、主警告／主注意燈） |
| 貼圖 | `T_Airbus_Ext_BaseColor_v12`、`_ORM_v12`、`_Normal_v12`（v12 加面板線，法線為 UASTC）、`T_Airbus_Ext_Emission`（皆 4096²）；`T_Cockpit_Panels_v11`（2048²，座艙面板，程序化繪製） |
| 可動件 | 副翼、升降舵、方向舵、襟翼、擾流板 1–3、前緣縫翼 1（左右）、起落架、座艙桿件與側桿 |
| 座艙（v11） | 主儀表板（6 具螢幕框、備用儀表、時鐘、膝部面板）、遮光罩（自動飛行控制面板與兩側顯示選擇面板、旋鈕）、主警告 `Airbus_Cockpit_MasterWarning_L/R`、主注意 `Airbus_Cockpit_MasterCaution_L/R`（extras `annunciator`）、中央台（雙鍵盤、按鍵立體化、旋鈕）、頂板（延長至 y 14.95、撥動開關）；面板配置為原創的泛用客機風格，非照搬實機面板 |
| 參考點 | `Ref_CG`、`Ref_Wheel_Nose/Main_L/Main_R`、`Ref_Thrust_L/R`、`Ref_Pilot_Eye(_R)`、`Ref_Tail_Strike` |
| 燈光掛點 | `FX_Airbus_Nav_L/R`、`FX_Airbus_Beacon_0/1`、`FX_Airbus_TaxiLight` |
| 匯出工具 | Khronos glTF Blender I/O v5.3.43、`tools/blender/export_airbus_glb.py` |

### 2.2 原始檔版本歷程

| 版本 | 檔案 | 大小 | 日期 | 說明 | 遊戲使用 |
| --- | --- | ---: | --- | --- | --- |
| v01 | `Airbus_A320neo_v01.blend` | 1.08 MB | 2026-11-23 | 初版客機獨立資產 | — |
| v02 | `Airbus_A320neo_v02.blend` | 1.10 MB | 2026-11-23 | 操縱面拆分與鉸鏈 | — |
| v03 | `Airbus_A320neo_v03.blend` | 1.11 MB | 2026-11-23 | 鉸鏈修正 | — |
| v04 | `Airbus_A320neo_v04.blend` | 1.17 MB | 2026-11-23 | 輪軸、參考點 | — |
| v05 | `Airbus_A320neo_v05.blend` | 1.17 MB | 2026-11-23 | 重心與起落架位置校正；保留為烘焙用高模 | — |
| v06_low | `Airbus_A320neo_v06_low.blend` | 1.06 MB | 2026-11-23 | 減面版 | — |
| v07 | `Airbus_A320neo_v07.blend` | 1.15 MB | 2026-11-23 | 加入駕駛艙 | commit `87b121a` |
| v08 | `Airbus_A320neo_v08.blend` | 1.14 MB | 2026-11-24 | 座艙桿件角度定義修正 | commit `a5ef329` |
| B_v01–B_v08 | `Airbus_A320neo_B_v0N.blend` | 1.05–1.17 MB | 2026-11-24 | 方案 B：重建主翼後依序重跑各階段 | — |
| B_v09 | `Airbus_A320neo_B_v09.blend` | 1.26 MB | 2026-11-24 | 方案 B 定版：4096 烘焙、單一外觀材質 | commit `759f5e3` |
| v10 | `Airbus_A320neo_v10.blend` | 1.26 MB | 2026-11-29 | 由 B_v09 複製回歸主線，內容相同；貼圖改為相對路徑 `//../textures/` | 2026-11-29～2026-12-18 |
| v11 | `Airbus_A320neo_v11.blend` | 1.30 MB | 2026-12-18 | 由 v10 以 `tools/blender/build_a320_cockpit_v11.py` 產生：前窗開口回寫模型（取代遊戲端載入時重映射）、儀表板往機尾移 0.57 m 並升高 0.09 m、座艙寫實化；外觀不變 | 2026-12-18～2026-12-20 |
| **v12** | `Airbus_A320neo_v12.blend` | 1.53 MB | 2026-12-20 | 由 v11 以 `tools/blender/build_a320_exterior_v12.py` 產生：外觀貼圖改 v12（面板線、鉚釘、檢修口，`tools/blender/a320_v12/`）、風扇葉片重建、出口導流葉片、主輪煞車與液壓管、放電刷、天線；座艙不變（見 `docs/a320-v12.md`） | **現行**（第三輪 V8） |

> v01–v06 說明係依專案紀錄與同時間產生的建模腳本（`stage1_2`、`stage5a`、`stage5a_fix_hinges`、`stage5b`、`stage3_decimate`）推定，未逐檔開啟核對（需驗證）。
> 下一版為 `Airbus_A320neo_v13.blend`；v01–v11 與 B 方案為封存版本，不再修改。

### 2.3 原始貼圖

4 張 4096² PNG（`T_Airbus_Ext_BaseColor`、`_ORM`、`_Normal`、`_Emission`），匯出後以 `tools/assets/optimize` 轉為 KTX2（見 2.1）。v11 新增 `T_Cockpit_Panels_v11.png`（2048²），由 v11 建置腳本產生，放在同一貼圖資料夾。v12 新增 `T_Airbus_Ext_BaseColor_v12`、`_ORM_v12`、`_Normal_v12`（4096² PNG，由 `tools/blender/a320_v12/` 產生），`_Emission` 沿用。

> v11 遊戲 GLB 在雲端容器匯出，外觀貼圖取自 v10 遊戲檔內嵌的 WebP 版本（原 PNG 未在容器中）。外觀畫質與 v10 遊戲版相同；之後若以原 PNG 重新匯出，畫質可再略為提升。

### 2.4 待處理事項

| 項目 | 說明 | 狀態 |
| --- | --- | --- |
| 尺寸調校基準 | 物理調校 MAC 4.47 m 與模型 3.83 m 不一致（公開資料約 4.29 m，需驗證） | 待老魚決定 |
| 顯示記憶體 | 4 張 4096² 貼圖進 GPU 約 340 MiB，加入機場與城市後需評估 KTX2 壓縮 | 待實機量測 |
| 原始檔遷移 | B_v09 複製為 `Airbus_A320neo_v10.blend` 回歸主線；匯出結果驗證與 `759f5e3` 相同 | 完成（2026-11-29） |

---

## 3. 更新紀錄

| 日期 | 變更 | PR |
| --- | --- | --- |
| 2026-11-29 | 建立資產清單，盤點 A320neo 現況與規劃中的機場、城市資產 | #3 |
| 2026-11-29 | A320neo 原始檔回歸主線（B_v09 → v10） | #3 |
| 2026-11-29 | 台北101 v02 與機場套件 v02 精修（介面不變，遊戲端程式未改） | 精修 PR |
| 2026-11-30 | 機場套件 v03：新增 `APT_Site_songshan`／`APT_Site_hualien`，依 OpenStreetMap 實際配置（© OpenStreetMap contributors，ODbL 1.0；遊戲內需標示，致謝頁由優化串處理）；`secondaryAirports.ts` 載入段改為優先使用場站物件；樓高、空橋數、塔台位置等推估值需驗證 | 精修 PR 第二輪 |
| 2026-12-06 | 新增星宇航空 Airbus A350-1000 v01（`airbus_a350_1000.glb`，6.71 MiB、123,694 三角面），整合至統一機型目錄 `AIRCRAFT_CATALOG`／`LaunchSetupPanel` 與專屬氣動組態 `A350_1000_CONFIG`（支援 `FX_SLX_*` 燈光與座艙視角內裝保留） | #21 |
| 2026-12-12 | 新增金門區域：`region_kinmen_v01` 地形（GLO-30，區域內 1:1）、機場套件 v04 `APT_Site_kinmen`（推估配置，需驗證）、金門大橋與防風林（`kinmenScenery.ts`）；松山、花蓮場站三角面未變（30,851／8,192） | #22 |
| 2026-12-13 | 清單稽核：PR #6、#8、#11、#12、#13（2026-12-03 合併）與 #22（2026-12-13 合併）相關資產狀態由「待整合」更正為「已整合」並補上 PR 編號；松山、花蓮列更新共用 GLB 為 v04（3.96 MiB）；北台灣地形腳本位置更正為儲存庫 `tools/world/` | #23 |
| 2026-12-13 | 依規範 v1.1：城市代碼改為 `city_kit`；`airport_runway`／`airport_terminal` 改為封存；清單移除本機路徑與本機檔案清單（改記於原始檔庫內部說明） | #23 |
| 2026-12-13 | 世界地形 world_v03（W1）：台灣全島 126 個 10 km 分塊＋500 m 總覽網格（GLO-90），北台灣沿用 v02；金門區域 v02 平移到台灣正西方約 38 km 並裁掉東側海域；說明見 `docs/world-v03.md` | P4 PR |
| 2026-12-13 | P3 載入管線：5 個遊戲 GLB 以 `tools/assets/optimize` 壓縮（`EXT_meshopt_compression`＋`KHR_texture_basisu` ETC1S，保留 4096² 解析度，不量化頂點位置以免改動節點樞軸），合計 17.0 → 9.4 MiB；資產版本與三角面不變 | P3 PR |
| 2026-12-18 | 世界資料 world_v04（W2）：新增高雄小港、澎湖機場與澎湖區域 `region_penghu_v01`（GLO-30，區域內 1:1）、中南部 12 城市與澎湖 4 鄉鎮音區、南部地標；機場細節 Q2（滑行標誌、進場燈支架、ILS 天線、跑道磨耗）；機場套件 GLB 版本不變，遊戲端依材質合併；說明見 `docs/world-v04.md` | P5 PR |
| 2026-12-18 | A320neo v11（Q1）：座艙寫實化（儀表板螢幕框、遮光罩控制面板、中央台、頂板、主警告／主注意燈）、前窗開口回寫模型並移除遊戲端 `cockpitWindowWarp.ts`、儀表板前移升高（眼睛到 PFD 約 1.46 → 0.89 m）；三角面 54,482 → 57,318、GLB 4.31 → 4.60 MiB | P5-Q1 PR |
| 2026-12-18 | 新增主題島建築套件 `island_kit` v01（Q5）：8 種主題 40 個元件、共用 2048² 圖集、單一材質；風車葉片為獨立節點（樞軸＝輪轂）；說明見 `docs/island-kit.md` | P6-Q5 PR |
| 2026-12-18 | 世界資料 world_v05（W4）：新增虛構主題島風車島、藍灣島（地形區域 `region_isl_*_v01`、跑道機場、建物配置）；`island_kit` 改為已整合；說明見 `docs/world-v05.md` | P6-W4 PR |
| 2026-12-19 | 世界資料 world_v06（W4 續）：新增其餘 6 座虛構主題島（古堡島、櫻嶼、峽灣島、椰影環礁、金塔島、沙丘島，無跑道）與地形區域 `region_isl_*_v01`；說明見 `docs/world-v06.md` | P6-W4 續 PR |
| 2026-12-19 | 世界資料 world_v07（Q4）：新增地表寫實色彩 `world_satellite`（ESA WorldCover 2021 Sentinel-2 合成影像），版面僅加 `terrain.satellite`，地形資料沿用；說明見 `docs/terrain-satellite.md` | P7-Q4 PR |
| 2026-12-19 | 城市建築套件 `city_kit` v02（Q3）：圖集 1024² → 2048²、立面實體細節、新增 7 個元件（華廈 8F／12F、南部透天、南部騎樓、巴洛克立面街屋、鐵皮工廠、三合院）、v01 元件名稱不變；近景選型依地區風格；修正壓縮後量化 UV／法線未還原造成近景建築貼圖錯亂（P3 起）；說明見 `docs/city-kit-v02.md` | P7-Q3 PR |
| 2026-12-19 | 新增 1.2「來源與授權」欄位（來源網址、授權、取得日期），未知者標待補；新增 LICENSE 與建置自動產生的 THIRD_PARTY_NOTICES | 授權聲明 PR |
| 2026-12-19 | 新增世界道路資料 `world_roads`（roads_v01，V5）：台灣本島道路、鐵路、河川與水面 124 個 10 km 分塊；城市建築改沿街配置；說明見 `docs/roads-v5.md` | V5 PR |
| 2026-12-20 | 空中巴士 A320neo v12（第三輪 V8）：外觀面板線／鉚釘／檢修口法線（程序化，法線改 UASTC）、風扇葉片重建、出口導流葉片、主輪煞車與液壓管、放電刷、天線；57,318 → 80,982 三角面、4.60 → 8.01 MiB；說明見 `docs/a320-v12.md` | 第三輪 V8 PR |
| 2026-12-20 | 空中巴士 A350-1000 v02（精細化 F1＋F2）：塗裝改虛構「晨星航空」（沿用 v01 塗裝設計，註冊號 B-35010 虛構）；重建機身與機鼻、六片風擋、主翼／尾翼翼型與操縱面分件，立體文字改烘焙 4096² 貼圖、新增面板線法線（UASTC）；123,694 → 164,284 三角面、2.67 → 2.38 MiB；說明見 `docs/a350-v02.md` | 精細化 F1＋F2 PR |
| 2026-12-20 | A350-1000 v02 可動件（精細化 F3）：前緣縫翼／下垂前緣行程改為負角（前緣向下）並加放出旋轉與平移、襟翼加向後滑出距離（`_Hinge` extras）；遊戲端以共用操縱面綁定驅動（見 `docs/control-surfaces.md`）；幾何與面數不變 | 精細化 F3 PR |
| 2026-12-20 | A350-1000 v03 駕駛艙結構（精細化 F4a）：移除 36 面遮擋片，新增內殼（窗開口）、主儀表板與 6 面 15 吋螢幕、遮光罩／FCU、中央台、頂板、座椅與側桿；推力桿、襟翼桿、減速板桿、起落架桿與側桿改由 A320／A350 共用的座艙桿件綁定驅動；座艙群組 7,658 → 27,310 三角面、2.38 → 2.98 MiB；說明見 `docs/a350-v03.md` | 精細化 F4a PR |
| 2026-12-20 | A350-1000 v03 螢幕畫面（精細化 F4b）：座艙顯示器改依機型版面，A350 六面螢幕接上 4:3 寬版即時畫面（主飛行、導航、EWD、SD 機輪頁）；A320neo PFD 坡度方向修正；模型不變；說明見 `docs/a350-v03.md` 第 4 節 | 精細化 F4b PR |
| 2026-12-20 | A350-1000 v03 夜間燈光（精細化 F5）：新增 `FX_SLX_Logo_L/R`、`FX_SLX_WingInsp_L/R`、`FX_SLX_Landing_L/R` 掛點與座艙夜間發光貼圖；尾翼標誌照明、客艙窗光（起降調暗）、座艙面板背光；機外燈光夜間亮度修正；2.98 → 3.08 MiB；說明見 `docs/a350-v03.md` 第 5 節 | 精細化 F5 PR |
| 2026-12-20 | A350-1000 v04 起落架（精細化 F6）：重建前後起落架（輪胎溝槽、輪框、煞車）、前輪轉向樞軸、14 個機輪轉動、主輪轉向架空中傾斜、前／主輪艙門與輪艙，收放順序為開門→收放→關門；機輪邏輯抽成 A320／A350 共用的 `gearRig.ts`；外觀 156,626 → 174,738 三角面、3.08 → 3.38 MiB；說明見 `docs/a350-v04.md` | 精細化 F6 PR |
| 2026-12-20 | A350-1000 v05 座艙標字與夜間照明（精細化 F7，Mac 檢核 2 回饋）：面板圖集改以實際尺寸排版（中央台、KCCU 改旋轉 UV），修正標字拉長；夜間座艙泛光（材質發光項，不新增光源）；尾翼標誌斜視淡出；面數不變、3.38 → 3.40 MiB；說明見 `docs/a350-v05.md` | 精細化 F7 PR |
| 2026-12-20 | A350-1000 v06 發動機重建（精細化 F8）：短艙平滑重建（96 等分）、22 片寬弦風扇、出口導流葉片、核心排氣與尾錐、吊架貼合主翼下表面；反推平移套筒與葉柵，遊戲端依反推位置驅動；外觀 174,738 → 247,242 三角面、3.40 → 3.98 MiB；說明見 `docs/a350-v06.md` | 精細化 F8 PR |
| 2026-12-20 | A350-1000 機翼彎曲（精細化 F9，僅視覺）：依升力比彎曲機翼（1 g 翼尖上彎 1.8 m，推估值需驗證），頂點著色器位移、發動機與翼尖燈剛體跟隨、彈簧阻尼；模型不變；說明見 `docs/a350-wing-flex.md` | 精細化 F9 PR |
| 2026-12-20 | A350-1000 v07（精細化 F10，Mac 檢核 3 回饋）：尾翼「S」標誌移除實心化並平貼尾翼外 6 mm（修正破碎與夜間側壁亮線）；機身「1000」移到客艙窗下方（`T_SLX_Fuselage_v07_*`）；中央台減速板標字移位（`T_SLX_Cockpit_v07_*`）；夜間座艙泛光擴及全座艙並限制底色範圍；外觀 247,242 → 248,754 三角面；說明見 `docs/a350-v07.md` | 精細化 F10 PR |
| 2026-12-20 | A350-1000 v08（精細化 F11）：頂板改用獨立貼圖 `T_SLX_Cockpit_Ovhd_v08_{BaseColor,Emissive}`（2048 × 4096，約 2,438 px/m）與新材質 `M_SLX_Cockpit_Ovhd_v08`，字頂改朝機尾並加按鍵功能小字；駕駛艙環視可越過頭頂看頂板；遊戲檔 3.98 → 4.39 MiB、貼圖顯示記憶體 146.67 → 168.00 MiB；說明見 `docs/a350-v08.md` | 精細化 F11 PR |
| 2026-12-22 | A350-1000 v09（精細化 F12，Mac 檢核 4 回饋）：減速板標字移到桿槽前端（原位置被左座椅擋住，建置時做視線檢查），座艙圖集改 `T_SLX_Cockpit_v09_*`；頂板外殼往上延伸嵌入天花板、法線改朝外；座艙群組 27,310 → 27,340 三角面；說明見 `docs/a350-v09.md` | 精細化 F12 PR |
| 2026-12-22 | A350-1000 v10（精細化 F13）：頂板 144 顆按鍵改為凸出 2.5 mm 的立體按鍵（頂面沿用頂板貼圖，夜間背光不變）；16 顆旋鈕重建為底座＋24 邊形本體＋白色指標；不加貼圖；座艙群組 27,340 → 31,660 三角面、4.39 → 4.47 MiB；說明見 `docs/a350-v10.md` | 精細化 F13 PR |
| 2026-12-23 | A350-1000 v11（精細化 F14）：推力桿（握把、反推鎖桿、紅色自動推力解除鈕）、減速板桿、襟翼桿（翼形握把）、起落架桿（輪胎形握把）、側桿（波紋護套、人體工學握把、紅色優先權按鈕）與方向舵踏板（防滑條、連桿）重建，名稱與樞軸不變；座艙圖集改 `T_SLX_Cockpit_v11_*`（只多一格深紅色塊）；座艙群組 31,660 → 36,160 三角面、4.47 → 4.53 MiB；說明見 `docs/a350-v11.md` | 精細化 F14 PR |
| 2026-12-23 | A350-1000 v12（精細化 F15）：推力桿兩側護板改為扇形檔位板（弧頂凸起刻度 TOGA／FLX／CL／IDLE／REV）、引擎主開關改為立體紅色旋鈕與護片、遮光罩加軟墊前緣；不加貼圖；座艙群組 36,160 → 36,940 三角面、4.53 → 4.54 MiB；說明見 `docs/a350-v12.md` | 精細化 F15 PR |
| 2026-12-23 | A350-1000 v13（精細化 F16）：遮光罩 FCU 6 顆與左右 EFIS 10 顆按鍵改為凸出 2 mm 的立體按鍵，主儀表板螢幕下方 6 個小面板外框與按鍵凸起（頂面沿用座艙圖集，夜間背光不變）；不加貼圖；座艙群組 36,940 → 37,220 三角面、4.54 MiB；說明見 `docs/a350-v13.md` | 精細化 F16 PR |
| 2026-12-23 | A350-1000 v14（精細化 F17）：左右側邊控制台加扶手邊、側桿底座飾板與護套底環、前輪轉向手輪（靜態）、杯架、氧氣面罩收納盒、分割條與文件袋；不加貼圖、不新增物件；座艙群組 37,220 → 39,716 三角面、4.54 → 4.57 MiB；說明見 `docs/a350-v14.md` | 精細化 F17 PR |
| 2026-12-23 | A350-1000 v15（精細化 F18）：左右駕駛座椅重建（軟墊外形、頭枕立柱、五點式安全帶、椅背硬殼）與底座（滑軌、立柱罩、座盤）；修正內側扶手與襟翼桿／減速板桿重疊、坐墊與中央台重疊、座墊懸空；移除側桿旁懸空桌板；不加貼圖；座艙群組 39,716 → 60,172 三角面、4.57 → 4.75 MiB；說明見 `docs/a350-v15.md` | 精細化 F18 PR |
| 2026-12-23 | A350-1000 v16（精細化 F19）：駕駛艙六片窗加圓角窗框與膠條，內壁加飾板分割縫、把手、遮陽簾軌與遮陽板、出風口、閱讀燈、喇叭格柵；後隔艙壁加立體駕駛艙門、置物櫃、收合觀察員座椅、滅火器；不加貼圖、不新增物件；座艙群組 60,172 → 80,452 三角面、4.75 → 5.10 MiB；說明見 `docs/a350-v16.md` | 精細化 F19 PR |
| 2026-12-23 | 主機場 v06（第四輪第一批）：機場套件新增 `APT_Site_main`，依桃園國際機場 05L/23R 側 OSM 實際配置重建，取代程式生成的方塊航廈、塔台、棚廠與平行滑行道；新增停放客機（窄體、廣體，虛構塗裝，實例化繪製）；近景細部依畫質距離顯示；既有五座場站面數不變；`airport_kit.glb` 2.82 → 5.45 MiB；說明見 `docs/airport-main-v06.md` | 第四輪第一批 PR |
| 2026-12-23 | 北部特色建築 `landmarks_north` v01（第四輪第二批）：新增 12 處地標與夜間照明；遠景檔與近景檔分開延後載入、同材質批次繪製；世界資料升 `world_layout_v09`（地標加入模型、場地圓與壓平高度，城市建築、樹木與道路避開場地）；說明見 `docs/landmarks-north-v01.md` | 第四輪第二批 PR |
| 2026-12-23 | A350-1000 v17（精細化 F20）：44 個翼面零件標記銳邊，消除機翼與尾翼的假明暗起伏；開槽側壁壓暗，垂直尾翼與方向舵側壁拆成 `_Slot` 零件並改用消光材質 `M_SLX_SlotShade`；不加貼圖、三角面數不變；5.10 → 5.20 MiB；說明見 `docs/a350-v17.md` | 精細化 F20 PR |
| 2026-12-23 | 中南部與離島特色建築 v01（第四輪第三批）：新增 `landmarks_central`、`landmarks_south`、`landmarks_kaohsiung`、`landmarks_island` 四個套件共 16 處；貼圖集中到 `landmarks_base`，所有地標套件共用；高雄 85 大樓與鵝鑾鼻燈塔由程序化簡化模型改為精細模型；高雄港起重機重做並加碼頭面；世界資料升 `world_layout_v10`；說明見 `docs/landmarks-south-v01.md` | 第四輪第三批 PR |
| 2026-12-23 | 機場套件 v07（第四輪第四批）：松山、花蓮、金門、高雄、澎湖場站依 OSM 實際配置重建，加入陸側道路、停車場、停放客機與招牌；金門由推估配置改為 OSM 配置；場站拆為五個獨立檔、30 km 內才下載，`airport_kit.glb` 5.45 → 2.96 MiB；航廈夜間窗光逐格亮暗；面狀水體避開機場場站；說明見 `docs/airports-regional-v07.md` | 第四輪第四批 PR |
| 2026-12-23 | A350-1000 v18（精細化 F21）：機腹與襟翼滑軌整流罩重新取樣，天線改為刀形截面並補上機腹天線與 GPS 罩；新增機腹面板縫、進排氣口、排水桿、外流閥與雨刷；修正座艙零件從風擋下方穿出機身；不加貼圖；外觀 248,754 → 273,122 三角面、5.20 → 5.39 MiB；說明見 `docs/a350-v18.md` | 精細化 F21 PR |
| 2026-12-23 | A350-1000 v19（精細化 F22）：遮光罩前緣往前移 11 cm，上排螢幕從機長眼位的可見比例由約 60% 提高到 94～100%；主儀表板兩側新增資訊螢幕 `SLX_A350_Cockpit_OIS_L/R`（風分量、3° 下降剖面、最近一次落地）、出風口與旋鈕；不加貼圖；座艙群組 80,452 → 83,976 三角面、5.39 → 5.44 MiB；說明見 `docs/a350-v19.md` | 精細化 F22 PR |
| 2026-12-23 | A350-1000 v20（精細化 F23）：機身中段刪去 36 圈多餘頂點（81,792 → 67,968 三角面，外形差距不到 1 mm）；新增客艙門與貨艙門的門縫、把手、鉸鏈與門檻飾板，發動機短艙接縫、卡扣、檢修蓋與渦流片；不加貼圖；外觀 273,122 → 272,628 三角面、5.44 → 5.56 MiB；說明見 `docs/a350-v20.md` | 精細化 F23 PR |
| 2026-12-23 | A350-1000 v21（精細化 F24）：重做機身貼圖（`T_SLX_Fuselage_v21_*`），面板接縫避開艙門、客艙窗與文字，移除錯位的貨艙門方框，加淡水痕與粗糙度變化；門縫與短艙接縫遠距淡出（`src/scene/seamFade.ts`）；三角面、貼圖張數與尺寸不變，5.56 → 5.95 MiB；說明見 `docs/a350-v21.md` | 精細化 F24 PR |
| 2026-12-23 | A350-1000 v22（精細化 F25）：垂尾、方向舵、翼尖小翼的碳纖紋由棋盤格改為 2/2 斜紋並統一比例（`T_SLX_Carbon_v22_*`、`T_SLX_Winglet_v22_*`）；機翼加面板色差、氣流污痕與翼根止滑走道（`T_SLX_Wing_v22_*`）；三角面與貼圖張數不變，5.95 → 6.42 MiB；說明見 `docs/a350-v22.md` | 精細化 F25 PR |
| 2026-12-23 | 機場地面與日照（第五輪第一批）：跑道、道肩、滑行道、停機坪改由著色器依公尺座標即時計算，機場草皮加割草條紋與草束；機場套件 v08 重畫滑行道標線（弧線、黑邊、雙邊線、等待位置）並改以座標輸出滑行道燈；跑道燈改為實際尺寸並依方向變色；修正 PAPI 永遠為紅燈、道路與河道橫越跑道、日光與天空光比例、低太陽角陰影斜紋；說明見 `docs/airfield-surface-r5.md` | 第五輪第一批 PR |
| 2026-12-23 | A350-1000 v23（精細化 F26）：重建前後起落架支柱、撐桿、扭力臂、轉向架、液壓管與支柱艙門，節點與動作不變；機腹輪艙暗面與艙門重新取樣（修正邊緣鋸齒）；輪框改淺灰烤漆；外觀 272,628 → 286,452 三角面、6.42 → 6.59 MiB；說明見 `docs/a350-v23.md` | 精細化 F26 PR |
| 2026-12-23 | A350-1000 v24（精細化 F27）：機身、發動機短艙、反推套筒、核心、襟翼滑軌整流罩刪去多餘頂點（外形偏差 1 mm 內）；副翼、升降舵、方向舵、翼尖小翼加 29 支放電刷；外觀 286,452 → 253,393 三角面、6.59 → 6.48 MiB；說明見 `docs/a350-v24.md` | 精細化 F27 PR |
| 2026-12-23 | A350-1000 v25（精細化 F28）：座艙環境遮蔽烘焙到頂點色（日間後隔艙壁不再過曝）、大面細分；EFIS 的 MODE／RANGE 改印旋鈕左側，FCU 6 顆按鍵移到旋鈕之間並放大；座艙圖集改為 `T_SLX_Cockpit_v25_*`（同尺寸）；座艙 83,976 → 116,784 三角面、6.48 → 7.06 MiB；說明見 `docs/a350-v25.md` | 精細化 F28 PR |
| 2026-12-23 | 停放客機與地勤車（第五輪第二批）：新增 `parked_aircraft`（窄體、廣體各兩層，八種虛構塗裝）與 `gse_kit`（地勤設備 18 種），依機位作業方式配置，接近機場時才下載；機場套件 v09 移除烘焙的地勤車，六場站三角面與檔案皆下降，首次載入 21.72 → 21.07 MiB；說明見 `docs/apron-fleet-r5.md` | 第五輪第二批 PR |
| 2026-12-23 | A350-1000 v26（精細化 F29）：重建襟翼、縫翼、擾流板、固定翼前後緣與滑軌整流罩，襟翼改為下垂鉸鏈，擾流板隨襟翼下垂，翼根新增 `DroopPanel`；放下襟翼時機翼與襟翼間不再有大縫隙；外觀 253,393 → 259,313 三角面、7.06 → 7.07 MiB，貼圖不變；說明見 `docs/a350-v26.md` | 精細化 F29 PR |
| 2026-12-23 | A350-1000 v27（精細化 F30）：副翼、升降舵、方向舵的平面側壁改為圓弧前緣，縫翼、襟翼、擾流板切口縮小，鉸鏈線遠看不再呈黑色虛線；機腹面板細縫拆成 `Belly_Seams` 並依距離淡出；外觀 259,313 → 260,713 三角面、7.07 → 7.09 MiB，貼圖不變；說明見 `docs/a350-v27.md` | 精細化 F30 PR |
| 2026-12-23 | A350-1000 v28（精細化 F31）：機鼻由尖錐改為圓鈍外形（鼻尖降低 0.30 m，輪廓為推估，需驗證），小翼根部截面與機翼翼尖對齊，航行燈與閃光燈改為貼合小翼的燈罩；面數與貼圖不變，7.09 → 7.12 MiB；說明見 `docs/a350-v28.md` | 精細化 F31 PR |
| 2026-12-23 | A350-1000 v29（精細化 F32）：短艙、反推套筒、排氣管、吊架與機腹整流罩以頂點色加入污痕、煙燻與受熱變色（濃淡為美術設定），起落架艙門外側由白色改為與機腹同材質；面數與貼圖不變，7.12 → 7.15 MiB；說明見 `docs/a350-v29.md` | 精細化 F32 PR |
| 2026-12-23 | A350-1000 v30（精細化 F33）：修正 v01 遺留零件，風扇螺旋標記原本埋在整流罩內、翼尖星標懸空，改為貼在表面；皮托管與攻角感測器重建（位置與尺寸為推估，需驗證）；外觀 260,713 → 264,009 三角面、7.15 → 7.18 MiB，貼圖不變；說明見 `docs/a350-v30.md` | 精細化 F33 PR |
| 2026-12-23 | A350-1000 v31（精細化 F34）：14 個機輪重建，輪圈有翻邊、9 個通風孔與螺栓圈，胎面四道排水溝，胎壁有層次；外徑與轉軸不變（孔數與造型為推估，需驗證）；外觀 264,009 → 274,985 三角面、7.18 → 7.06 MiB，貼圖不變；說明見 `docs/a350-v31.md` | 精細化 F34 PR |
| 2026-12-23 | A350-1000 v32（精細化 F35）：機身法線強度 1.0 → 0.4，接縫近看不再是亮白粗線（強度為目視調整）；網格與貼圖不變；說明見 `docs/a350-v32.md` | 精細化 F35 PR |
| 2026-12-23 | A350-1000 v33（精細化 F36）：APU 排氣口改為與機尾順接的尾錐，排氣管不再被機身封住（管口直徑、深度與變色為推估，需驗證）；刪除被固定零件完全包住的 2,196 個三角面，外觀以射線驗證不變；外觀 274,985 → 273,053 三角面、7.06 → 6.99 MiB，貼圖不變；說明見 `docs/a350-v33.md` | 精細化 F36 PR |
| 2026-12-23 | A350-1000 v34（精細化 F37）：修正第 5 次 Mac 檢核的問題：機腹面板縫貼合表面、右側尾翼標誌改正向、方向舵底縫縮小、遮光罩顯示窗改為即時數值、頂板故障燈不亮；座艙標字改用 Inter 字型並重畫夜間背光，碳纖與機翼污痕對比降低；外觀 273,053 → 276,435 三角面、6.99 → 6.69 MiB，貼圖張數與尺寸不變；說明見 `docs/a350-v34.md` | 精細化 F37 PR |
| 2026-12-23 | A350-1000 v35（精細化 F38）：機身文字（航空公司名稱、星標、編號、註冊號、機型）由貼圖改為貼合機身的網格，邊緣不再呈鋸齒；塗裝交界平滑化，後機身斜紋移除；位置、大小與顏色不變；外觀 276,435 → 281,491 三角面、6.69 → 6.61 MiB，貼圖張數與尺寸不變；說明見 `docs/a350-v35.md` | 精細化 F38 PR |
| 2026-12-23 | A350-1000 v36（精細化 F39）：客艙窗與窗框由 14 邊（艙門窗 10 邊）改為 24 邊並貼合機身弧面，窗片離面約 15 mm → 3 mm；機身中段移除 7 圈多餘站位（外形偏差 0.5 mm 以內）；外觀 281,491 → 282,095 三角面、6.61 → 6.63 MiB，貼圖不變；說明見 `docs/a350-v36.md` | 精細化 F39 PR |
| 2026-12-23 | A350-1000 v37（精細化 F40）：垂直與水平尾翼弦向加密、展向移除位在直線上的站位，發動機吊架與主起落架轉向架曲面加密；左側尾翼標誌在方向舵縫旁沉入的部分改為平貼；外觀 282,095 → 285,835 三角面、6.63 → 6.66 MiB，貼圖不變；說明見 `docs/a350-v37.md` | 精細化 F40 PR |
| 2026-12-23 | A350-1000 v38（精細化 F41）：修正 v35 起機身文字遠看斷裂，近看用網格、遠看用透明貼片（畫在既有短艙字樣貼圖的空白處）；垂直尾翼與方向舵改為左右對稱；外觀 285,835 → 286,823 三角面、6.66 → 6.67 MiB，貼圖張數與尺寸不變；說明見 `docs/a350-v38.md` | 精細化 F41 PR |
| 2026-12-23 | A350-1000 v39（精細化 F42）：襟翼與下垂面板內側端延伸到機身，移除放襟翼後懸空的翼根後緣，補回機腹整流罩 22 個四邊面；外觀 286,823 → 286,635 三角面、6.67 → 6.69 MiB，貼圖不變；說明見 `docs/a350-v39.md` | 精細化 F42 PR |
| 2026-12-24 | A350-1000 v40（精細化 F46）：中央台 108 顆按鍵、游標球與無線電旋鈕立體化，方向舵踏板重建，左右側台加文件盤、手持麥克風與耳機；座艙 116,792 → 138,780 三角面、6.69 → 7.03 MiB，貼圖與外觀不變；說明見 `docs/a350-v40.md` | 精細化 F46 PR |
| 2026-12-24 | A350-1000 v41（精細化 F47）：方向舵踏板與前輪轉向手輪分成可動零件，隨方向舵與前輪轉向動作；面數、貼圖與外觀不變，見 `docs/a350-v41.md` | 精細化 F47 PR |
| 2026-12-24 | A350-1000 v42（精細化 F48）：遮光罩左右加主警示燈與主警戒燈，AP1、AP2、A/THR、APPR 加指示燈，隨飛行狀態亮滅；座艙 138,780 → 140,088 三角面、7.03 → 7.06 MiB，貼圖與外觀不變；說明見 `docs/a350-v42.md` | 精細化 F48 PR |
| 2026-12-24 | A350-1000 v43（精細化 F49）：頂板改為左中右三欄、28 個系統分區，重建 92 顆按鍵、15 個旋鈕、16 個撥動開關與 14 個護蓋；遮陽板加圓角、包邊、滑軌與吊臂；座艙 140,088 → 150,440 三角面、7.06 → 7.16 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v43.md` | 精細化 F49 PR |
| 2026-12-24 | A350-1000 v44（精細化 F50）：主儀表板下半部重建，加起落架面板與輪形手柄、備用儀表、時鐘、自動煞車燈、出風口與收納桌板，起落架燈與備用儀表隨飛行狀態更新；座艙 150,440 → 153,750 三角面、7.16 → 7.26 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v44.md` | PR #153 |
| 2026-12-24 | A350-1000 v45（精細化 F51）：中央台推力桿區重建為三座弧面基座，推力、襟翼、減速板桿重建，加停留煞車手柄與方向舵配平面板；推力桿隨反推後移、停留煞車手柄隨狀態轉動；座艙 153,750 → 161,023 三角面、7.26 → 7.35 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v45.md` | PR #154 |
| 2026-12-24 | A350-1000 v46（精細化 F52）：遮光罩控制面板重建，FCU 與左右 EFIS 改為立體按鍵、旋鈕與窗框，加左右氣壓顯示窗；標字改畫在座艙圖集未使用的區塊，每公尺 914～1,219 → 1,800 像素；座艙 161,023 → 167,477 三角面、7.35 → 7.40 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v46.md` | PR #155 |
| 2026-12-24 | A350-1000 v47（精細化 F53）：中央台兩塊無線電管理面板重建（三列頻率螢幕、數字鍵盤、六顆音量旋鈕），引擎主開關改為滑槽撥桿並加 ENG START 旋鈕；標字每公尺 819 → 1,800 像素；座艙 167,477 → 170,217 三角面、7.40 → 7.49 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v47.md` | #157 |
| 2026-12-24 | A350-1000 v48（精細化 F54）：補後艙壁與地板間的縫隙，安全帶、側桿護套與側台分割條重建，地板加地毯紋理，刪除看不到的面；座艙 170,217 → 162,733 三角面、7.49 → 7.34 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v48.md` | #159 |
| 2026-12-24 | A350-1000 v49（精細化 F55）：座艙內壁分割縫改為立體接縫並補齊斷掉的線，窗下飾條以下改深灰布紋、以上為淺灰皮革紋，兩側加文件袋；座艙 162,733 → 166,649 三角面、7.34 → 7.53 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v49.md` | #163 |
| 2026-12-24 | A350-1000 v50（精細化 F56）：駕駛座椅改用皮革顆粒紋與打孔嵌片，加立體車縫線；安全帶改用織紋，腰帶接到錨點、胯帶繞過坐墊前緣，扣具加金屬舌片；座艙 166,649 → 169,579 三角面、7.53 → 7.71 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v50.md` | #165 |
| 2026-12-24 | A350-1000 v51（精細化 F57）：中央台兩塊 KCCU 重排（功能鍵兩列、完整字母鍵、數字鍵、軌跡球、皮革腕墊），檯面加分割縫、快拆螺絲與細顆粒烤漆；補回 v48 誤刪的 KCCU 頂面；座艙 169,579 → 172,878 三角面、7.71 → 7.80 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v51.md` | #167 |
| 2026-12-24 | A350-1000 v52（精細化 F58）：六面顯示器各自改為圓角斜邊框，遮光罩、儀表板上緣與窗台改用深色防眩光面材並加車縫線，主儀表板與側台改用細顆粒烤漆，兩翼接縫重做；座艙 172,878 → 177,434 三角面、7.80 → 8.17 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v52.md` | #170 |
| 2026-12-24 | A350-1000 v53（精細化 F59）：後艙壁改雙色內襯並加壓條，側牆飾條接續到後艙壁，座艙門加踢板，櫃子與設備加標示牌，設備面板底色改與烤漆一致；座艙 177,434 → 180,404 三角面、8.17 → 8.39 MiB，貼圖記憶體與外觀不變；說明見 `docs/a350-v53.md` | #171 |
| 2026-12-24 | A350-1000 v54（精細化 F60）：座椅皮革改均勻底色，皮革與烤漆改用遊戲端法線細紋（`src/scene/cockpitDetail.ts`，載入時產生，不增加下載）；三角面不變，8.39 → 8.34 MiB；說明見 `docs/a350-v54.md` | #173 |
| 2026-12-24 | A350-1000 夜間座艙燈（精細化 F61）：均勻底光改為遮光罩、頂板與兩側台的有方向燈光，只改程式，模型與檔案維持 v54；說明見 `docs/a350-f61.md` | #176 |
| 2026-12-24 | A350-1000 座艙烤漆紋理改細（精細化 F62）：中央台、側台與主儀表板的橘皮紋間距與強度調降，只改程式，模型與檔案維持 v54；說明見 `docs/a350-f62.md` | #177 |
| 2026-12-24 | A350-1000 v55（精細化 F63）：座艙內襯接縫的凹縫由霧黑改為灰色，內襯底色改為均勻、去除壓縮造成的斑塊；三角面不變，8.34 → 8.32 MiB；說明見 `docs/a350-v55.md` | #179 |
| 2026-12-24 | A350-1000 v56（精細化 F64）：座艙烤漆、皮革、標示牌與純色面的底色由偏紫改為青灰，與設備面板同色系；三角面不變，8.32 → 8.29 MiB；說明見 `docs/a350-v56.md` | #180 |
| 2026-12-24 | A350-1000 v57（精細化 F65）：無線電面板顯示窗與軌跡球改光滑表面，陽光斜射時不再整片泛白；設備面板與頂板底色改青灰；三角面不變，8.29 → 8.30 MiB；說明見 `docs/a350-v57.md` | #181 |
| 2026-12-24 | A350-1000 v58（精細化 F67）：螢幕框、側桿底板、旋鈕、按鍵與頂板按鈕的深色由偏紫改為中性灰；三角面不變，8.30 → 8.29 MiB；說明見 `docs/a350-v58.md` | #186 |
| 2026-12-24 | A350-1000 v59（精細化 F68）：機翼與水平尾翼由近白色改為淺灰半光澤漆，面板與操縱面在日照下有層次；三角面不變，8.29 → 8.34 MiB；說明見 `docs/a350-v59.md` | #187 |
| 2026-12-24 | A350-1000 v60（精細化 F69）：擾流板四周補灰色斜面密封條、後緣改為薄後緣，遠看不再呈黑點虛線；外觀 286,635 → 287,667 三角面，8.34 → 8.36 MiB；說明見 `docs/a350-v60.md` | #188 |
| 2026-12-24 | A350-1000 v61（精細化 F70）：機翼與水平尾翼前緣金屬蒙皮由貼圖改為獨立零件，交界不再呈鋸齒、不再偏紫；外觀 287,667 → 288,475 三角面，8.36 → 8.23 MiB；說明見 `docs/a350-v61.md` | #190 |
| 2026-12-24 | A350-1000 v61 遊戲檔重新壓縮（精細化 F71）：機身與翼尖小翼貼圖改用 UASTC，塗裝交界不再呈鋸齒、金色回到設計色；8.23 → 9.34 MiB；說明見 `docs/a350-f71.md` | #191 |
| 2026-12-24 | A350-1000 v62（精細化 F72）：機腹整流罩、輪艙門與反推套筒的金色改為與機身相同，主起落架支柱門改為機翼淺灰漆；面數與檔案大小不變；說明見 `docs/a350-v62.md` | #192 |
| 2026-12-24 | A350-1000 v63（精細化 F73）：前後輪艙由黑色面板改為有隔框、管線與設備盒的艙室，開口處蒙皮拆成收輪時顯示的蓋板；外觀 288,475 → 290,169 三角面，9.34 → 9.39 MiB；說明見 `docs/a350-v63.md` | #194 |
| 2026-12-24 | A350-1000 v64（精細化 F74）：收輪後機輪留在艙內直到艙門關上；前輪艙後段艙門改掛在機身，不再跟著支柱劃過蒙皮；外觀 290,169 → 289,733 三角面，檔案 9.39 MiB 不變；說明見 `docs/a350-v64.md` | #195 |
| 2026-12-24 | A350-1000 v65（精細化 F75）：發動機進氣道內壁由光亮白漆改為霧面吸音襯裡並往內漸暗，輪胎以頂點色區分胎面、溝槽與胎側；面數、貼圖與檔案大小不變；說明見 `docs/a350-v65.md` | #196 |
| 2026-12-24 | A350-1000 v66（精細化 F76）：發動機噴嘴與尾錐改用較粗糙的排氣金屬、減淡藍紫色，外涵道內壁改為灰色襯裡並往內漸暗；面數、貼圖與檔案大小不變；說明見 `docs/a350-v66.md` | #198 |
| 2026-12-24 | A350-1000 v67（精細化 F77）：駕駛艙窗周圍黑色面罩加貼合蒙皮的邊線細帶，近看不再呈波浪狀，前緣轉折修順；外觀 289,733 → 290,989 三角面，9.39 → 9.41 MiB，貼圖不變；說明見 `docs/a350-v67.md` | #200 |
| 2026-12-24 | A350-1000 v68（精細化 F78）：發動機風扇葉片由近似鏡面改為緞面鈦合金，整流罩改深灰漆，葉根與風扇後方深處壓暗；面數與貼圖不變，9.41 → 9.43 MiB；說明見 `docs/a350-v68.md` | #202 |
| 2026-12-24 | A350-1000 v69（精細化 F79）：106 扇客艙窗中 34 扇的遮光板拉下一部分、17 扇全部拉下，夜間不透光；面數、貼圖與檔案大小不變；說明見 `docs/a350-v69.md` | 精細化 F79 PR |
| 2026-12-23 | 停放客機 v02（A350 精細化 F43）：廣體改由 `airbus_a350_1000` v39 簡化，換上圓鈍機鼻、修正垂直尾翼黑縫與機尾排氣口，塗裝連續到尾端；窄體不變；說明見 `docs/apron-fleet-r5.md` 2.1 | A350 F43 PR |
| 2026-12-23 | 雲（第五輪第三批）：積雲改用離線體積積分的雲體貼圖（六方向受光、四個仰角），新增地面雲影、穿雲白霧與雲海，重做卷雲與陰天層雲；新增 `cloud_textures`（5.54 MiB，背景下載，首次載入不變）；說明見 `docs/clouds-r5.md` | 第五輪第三批 PR |
| 2026-12-23 | 樹木（第五輪第四批之一）：近景改為樹幹＋枝葉卡片（7 種造型），遠景改為可受光的多角度圖集，新增樹下陰影；新增 `foliage_textures`（0.43 MiB，背景下載，首次載入不變）；說明見 `docs/vegetation-r5.md` | 第五輪第四批 PR |
| 2026-12-23 | 市郊地表與房屋（第五輪第四批之二）：農田田塊、田埂與農路，市街沿道路配置街屋、公寓、農舍與廠房（沿用 `city_kit`，執行期烘焙立面圖集），新增市街樹木與房屋影子；沒有新增下載檔，首次載入不變；說明見 `docs/suburb-r5.md` | 第五輪第四批之二 PR |
| 2026-12-23 | 城市建築（第五輪第五批之一）：`city_kit` v03 新增玻璃帷幕與石材辦公大樓、30 層住宅、集合住宅、百貨商場、閩南古厝、硓𥑮石古厝與洋樓，圖集 2048² → 2048×4096 並新增 ORM，0.99 → 1.75 MiB；主要城市改用與市郊相同的立面圖集與地面影子，街屋正面朝路，金門、澎湖聚落換裝；首次載入 21.07 → 21.83 MiB；說明見 `docs/city-r5.md` | 第五輪第五批之一 PR |
| 2026-12-23 | 特色建築近景細節（第五輪第五批之二）：五個地標套件升 v02，28 處加入場地設施、屋頂設備與球場標線，體育場改為階梯看台，故宮前庭抬到地形上方；材質改以著色器計算雨痕、窗簾、鋪石接縫、草皮與水波；約 1,700 棵場地樹木改由植被系統種植；貼圖不變，首次載入 21.83 → 21.73 MiB；說明見 `docs/landmarks-r5.md` | 第五輪第五批之二 PR |
| 2026-12-23 | 河川與海岸（第五輪第六批）：平坦海岸的沙灘縮到海面旁約 90 m，往內改為防風林與農地；重做岸邊白沫、近岸混濁度、河面、湖面、山溪與岸坡；樹木與房屋避開湖泊與寬河道；沒有新增模型、貼圖或下載檔，首次載入不變；說明見 `docs/water-r5.md` | 第五輪第六批 PR |
| 2026-12-23 | 世界場景修正（第六輪第一批）：依第 5 次 Mac 檢核修正夜間光點與路燈、離島旱地與樹木、海岸外移處的海水色地面、高雄港民房、進場面內的高樓、自動降落選場、雲的明暗、陰天反光帶、碎浪線、濕跑道；沒有新增模型、貼圖或下載檔，首次載入不變；說明見 `docs/world-fixes-r6.md` | 第六輪第一批 PR |
| 2026-12-23 | 繪製成本（第六輪第二批）：後處理移除重複的多重取樣複製與深度複製；遠景樹改為分塊剔除、分幀上傳；新增 `?bench=ablate-runway`；沒有新增或修改資產，畫質設定不變；說明見 `docs/render-cost-r6.md` | 第六輪第二批 PR |
| 2026-12-23 | 道路資料 v02（第六輪第三批）：讀取鐵路橋梁與隧道標記，切除施工中與廢棄路線，加入捷運高架段、橋面高度與橋墩；橋梁與高架改為立體結構；橋面高度與橋墩為推估；說明見 `docs/bridges-r6.md` | 第六輪第三批 PR |
| 2026-12-23 | 高雄港碼頭與海上船隊（第七輪第一批）：新增 `port_crane`、`port_props`、`container_ship`、`sea_props`，高雄港改為三段連續碼頭，船隻加上水線白沫與航跡，燈塔重新選址；四檔皆靠近才下載，首次載入不變；說明見 `docs/port-sea-r7.md` | 第七輪第一批 PR |
| 2026-12-23 | 機場圍界（第六輪補修三）：六座實際機場依場站配置推算圍界，新增圍籬、巡場道路、外環道路、聯外道路、過河橋與箱涵端牆；全部執行期產生，沒有新增模型或貼圖；說明見 `docs/airfield-perimeter-r6d.md` | PR #135 |
| 2026-12-23 | 金門與澎湖的道路與聚落（第六輪補修四）：新增 `world/roads/islands_v01/`（18 個分塊，0.23 MiB，靠近才下載）、`region_kinmen_landcover_v03.bin`、`region_penghu_landcover_v02.bin`、`world_layout_v11.json`；離島房屋沿道路配置，兩座大橋補引道；沒有新增模型或貼圖；說明見 `docs/islands-r6e.md` | PR #136 |
| 2026-12-23 | 海岸與離島的樹（第六輪補修五）：`foliage_textures` v02（加木麻黃、相思樹、林投、椰子四格，0.66 MiB，背景下載），樹木造型由 7 種增為 12 種；金門錐形樹改為成排的木麻黃防風林；修正高畫質下樹冠邊緣的黑邊；首次載入不變；說明見 `docs/coastal-trees-r6f.md` | PR #137 |
| 2026-12-23 | 海岸線重建（第六輪補修六）：依 OpenStreetMap 岸線重建本島、金門與澎湖的近岸高度與地表分類（`world/v04/tiles/` 129 塊、`overview_v04.bin`、離島區域檔、`world_layout_v12.json`），道路與水系升為 `roads/v04/`、`roads/islands_v02/` 並加入約 3.1 萬座魚塭、鹽田與埤塘；移除舊版 v03 檔案；沒有新增模型或貼圖，首次載入不變；說明見 `docs/coastline-r6g.md` | #138 |
| 2026-12-23 | 人工岸線（第六輪補修七）：新增 `world/harbors_v01.bin`（144 KiB，延後載入；防波堤 96.5 km、突堤 44.6 km、岸壁 5.6 km、堤頭燈塔 135 座），結構、消波塊與碎浪由程式產生，沒有新增模型或貼圖，首次載入不變；說明見 `docs/harbor-works-r6h.md` | PR #140 |
| 2026-12-23 | 港區地面與碼頭岸線（第六輪補修八）：地形升為 `world/v05/tiles/`、`overview_v05.bin`、`region_kinmen_*`、`region_penghu_*` 與 `world_layout_v13.json`（新增「港區」地表分類，共 19.3 km²）；`world/harbors_v02.bin`（237 KiB，延後載入；碼頭面 644 片、靠船側 205 km）取代 v01；護舷、車擋與路燈由程式產生，沒有新增模型或貼圖，首次載入不變；說明見 `docs/port-ground-r6i.md` | PR #142 |
| 2026-12-23 | 港區倉庫、油槽與堆場（第六輪補修九）：新增 `world/port_yard_v01.bin`（133 KiB，延後載入；建物 4,547 棟、油槽與筒倉 548 座、堆場 456 區、高桿燈 79 盞），立面與貨櫃由程式產生，沒有新增模型或貼圖，首次載入不變；新增資料來源 East Asian buildings（CC BY 4.0，已列入致謝頁）；說明見 `docs/port-yard-r6j.md` | PR #143 |
| 2026-12-24 | 全台道路夜景（第六輪補修十）：路燈燈桿、光點與路面光斑由程式產生，依地表分類決定設燈範圍；沒有新增模型、貼圖或資料檔，首次載入不變；說明見 `docs/road-night-r6k.md` | PR #144 |
| 2026-12-24 | 山坡道路（第六輪補修十一）：水平路基、擋土牆、護欄與隧道口由程式產生，山區道路依規範收窄；沒有新增模型、貼圖或資料檔，首次載入不變；說明見 `docs/mountain-roads-r6l.md` | PR #147 |
| 2026-12-24 | 道路車流與分隔道路（第六輪補修十二）：七種車輛、行車路線、車底陰影與夜間車燈由程式產生，分隔道路在中央切齊並改畫車道線；沒有新增模型、貼圖或資料檔，首次載入不變；說明見 `docs/road-traffic-r6m.md` | PR #149 |
| 2026-12-24 | 河谷與水庫水位（第六輪補修十三）：地形升為 `world/v06/tiles/`、`overview_v06.bin` 與 `world_layout_v14.json`，道路與水系升為 `world/roads/v05/`（155 處湖泊與水庫附水位），人工岸線與港區設施依新地形重建為 `harbors_v03.bin`、`port_yard_v02.bin`；檔案大小不變，沒有新增模型或貼圖；說明見 `docs/rivers-r6n.md` | PR #150 |
| 2026-12-24 | 水庫大壩與攔河堰（第六輪補修十四）：新增 `world/dams_v01.json`（39 座主要水壩與 212 處低堰，延後載入）；壩址地形升為 `world/v07/tiles/`、`overview_v07.bin` 與 `world_layout_v15.json`，道路與水系升為 `world/roads/v06/`；湖山水庫改用官方滿水位；造型、材質與白水由程式產生，沒有新增模型或貼圖，首次載入不變；新增資料來源經濟部水利署（政府資料開放授權，已列入致謝頁）；說明見 `docs/dams-r6o.md` | PR #156 |
| 2026-12-24 | 城市（第七輪第三批）：`city_kit` v04 新增 10 款街屋、公寓與商辦（圖集解析度不變，1.75 → 1.97 MiB），招牌字塊改為通用行業名稱（Noto Sans TC，SIL OFL 1.1，只烘進貼圖）；街廓連續排列、行道樹、停放車輛、直式招牌、市區鋪面與台北 101 材質由程式產生；首次載入增加 0.22 MiB；說明見 `docs/city-r7.md` | PR #161 |
| 2026-12-24 | 路口號誌、停止線與車輛停等（第六輪補修十五）：新增 `world/signals_v01.bin`（57,463 處號誌對應到 42,868 個道路節點，168 KiB，延後載入）；號誌桿、燈光、停止線、行人穿越道、機慢車停等區與車輛停等由程式產生，沒有新增模型或貼圖，首次載入不變；說明見 `docs/traffic-signals-r6p.md` | PR #158 |
| 2026-12-24 | 輸電鐵塔與電力線（第六輪補修十六）：新增 `world/power_v01.bin`（鐵塔與電桿 28,083 座、線路 2,166 條，287 KiB，延後載入）；塔型、電線、標示球與障礙燈由程式產生，房屋與樹木讓出塔腳與線下空間；沒有新增模型或貼圖，首次載入不變；說明見 `docs/power-lines-r6q.md` | PR #160 |
| 2026-12-24 | 太陽光電場與陸上風機（第六輪補修十七）：新增 `world/energy_v01.bin`（光電場 808 個區塊、陸上風機 392 座，48 KiB，延後載入）；光電板陣列、變流器、風機與障礙燈由程式產生，房屋與樹木讓出場地；沒有新增模型或貼圖，首次載入不變；說明見 `docs/energy-r6r.md` | PR #162 |
| 2026-12-24 | 變電所（第六輪補修十八）：新增 `world/power_sites_v01.bin`（337 處，92 KiB，延後載入）；整地平台、圍牆、場內道路、開關場、變壓器與設備大樓由程式產生，房屋與樹木讓出場地；沒有新增模型或貼圖，首次載入不變；說明見 `docs/substations-r6s.md` | PR #164 |
| 2026-12-24 | 發電廠與焚化廠（第六輪補修十九）：新增 `world/power_plants_v01.bin`（38 處，110 KiB，延後載入）；地形升為 `world/v08/tiles/`、`overview_v08.bin` 與 `world_layout_v16.json`（整平廠區），變電所升為 `world/power_sites_v02.bin`、港區設施升為 `world/port_yard_v03.bin`（排除發電廠範圍）；沒有新增模型或貼圖，首次載入不變；說明見 `docs/power-plants-r6t.md` | PR #166 |
| 2026-12-24 | 低地荒地、海岸草地與灌草叢（第六輪補修二十）：平坦低地不再畫成巨礫坡，改為裸土與成片雜草；海岸草地加上疏密變化；植被系統新增雜木叢與高草叢兩種造型（程式產生，90 與 72 三角面，沿用 `foliage_v02.webp`），遠景樹圖集增為 14 種造型；沒有新增下載，首次載入不變；說明見 `docs/lowland-scrub-r6u.md` | PR #168 |
| 2026-12-24 | 真實地表分類（第六輪補修二十一）：台灣本島的農地、市街、森林與荒地改依 ESA WorldCover 10 m 2021（Overture Maps base/land_cover，CC BY 4.0）；地形升 world_v17（分塊 v09、`overview_v09.bin`、`world_layout_v17.json`），地面高度與檔案大小不變；修正沿海低窪農地被畫成沙灘、低窪樹林沒有樹木；說明見 `docs/landcover-r6v.md` | PR #169 |
| 2026-12-24 | 田區邊界與河口水色（第六輪補修二十二）：田區交界加上農路、內面工渠道、路肩與沿路樹列（木麻黃、闊葉樹、南部棕櫚），著色器與種樹共用 `src/scene/fieldGrid.ts`；河口、港灣的海面改為與河面一致的灰綠色並減少白沫；修正遠處市街的黑白方格。沒有新增模型、貼圖或下載；說明見 `docs/field-grid-r6w.md` | PR #172 |
| 2026-12-24 | 航廈（第七輪第四批）：機場套件 v10，六座機場航廈前方改為相連的道路、人行鋪面、畫滿車格的停車場、行道樹與路燈，主機場加高架引道、入口雨遮、航廈名稱與第三航廈前廣場；航廈玻璃由著色器計算室內深度；高雄、松山、花蓮場站移出場外街區的道路，圍界資料隨之重算；沒有新增貼圖，首次載入 21.95 → 22.02 MiB；說明見 `docs/terminal-r7.md` | PR #174 |
| 2026-12-24 | 各地大型建物（第六輪補修二十三）：新增 `world/facilities/v01/`（70,137 棟、廠區平台 11,159 處，3,764 KiB、42 塊，靠近才下載）；工業區、科學園區、學校、醫院、賣場、體育館與溫室依實際輪廓由程式產生，街屋、市郊房屋與樹木讓出這些建物；沒有新增模型或貼圖，首次載入不變；說明見 `docs/facilities-r6x.md`；航廈 PR #174 調整高雄、松山、花蓮圍界後，電力線、光電場與變電所資料一併重算 | PR #175 |
| 2026-12-24 | 用地地面（第六輪補修二十四）：新增 `world/zones/v01/`（44,182 處、3,189 KiB、45 塊，靠近才下載）；校園、公園、墓園、球場、跑道、高爾夫球場與廠區的地面依實際範圍繪製，用地內不放街屋、依種類種樹，停車格停放車輛；大型建物外圍加鋪面。沒有新增模型或貼圖；說明見 `docs/zones-r6y.md` | PR #178 |
| 2026-12-24 | 鐵路（第六輪補修二十五）：道路資料升為 `world/roads/v07/`，雙線併成同一路基、站場股道展開、刪除規劃中尚未興建的路線，另附列車路線 `trains.json`（45 條，47 KiB）；新增 `src/scene/rail/`：道碴與版式軌道表面、電車線桿與電車線、七種行駛中的列車（高鐵、城際、區間、柴油車、捷運、中運量、輕軌）；電力線、光電場、變電所、港區設施與大型建物依新軌道重算避讓。沒有新增模型或貼圖，首次載入不變；說明見 `docs/railway-r6z.md` | PR #182 |
| 2026-12-24 | 大型橋梁（第七輪第五批）：金門大橋與澎湖跨海大橋依實際線形與工程資料重做，高屏溪斜張橋新增倒 Y 塔與鋼索；橋面加上標線、護欄、人行道或慢車道、路燈與車流，並接上兩端路網；離島道路 `islands_v02` 移除舊引道（3 個分塊）；移除 `kinmenScenery.ts`；沒有新增模型或貼圖；說明見 `docs/bridges-r7.md` | PR #184 |
| 2026-12-24 | 車站（第六輪補修二十六）：新增 `world/stations_v01.json`（432 座車站、686 座月台、228 棟站房、104 座天橋，214 KiB）與 `src/scene/rail/station*.ts`：月台、雨棚、高架大廳、站房、月台設備與候車旅客，夜間有照明；列車停靠位置對準月台（`roads/v07/trains.json`），電車線桿、房屋、樹木與大型建物避開車站（大型建物 70,126 → 70,096 棟）。沒有新增模型或貼圖，首次載入不變；說明見 `docs/station-r6za.md` | PR #185 |
| 2026-12-24 | 平交道（第六輪補修二十七）：由道路資料 v07 推得 619 處，新增 `src/scene/rail/crossing*.ts` 與 `src/scene/roads/crossingFlow.ts`：鋪面、停止線、警報機、遮斷桿、限高門與夜間照明，依列車時刻關閉，車輛依序停等；坡地上路面漸升到軌面、擋土牆在平交道處斷開；緊鄰路口的號誌桿移到軌道外側；全部由程式產生，沒有新增資產檔；說明見 `docs/crossings-r6zb.md` | PR #189 |
| 2026-12-24 | 相疊道路的路基（第六輪補修二十八）：新增 `src/scene/roads/roadMerge.ts`：坡地上並行或相疊的道路取同一高度，擋土牆不再落在其他道路上；路口範圍內維持同高、窄縫鋪平成分隔島；平交道引道延續到路口之後、鋪面範圍內逐點對齊軌面；沒有新增資產檔；說明見 `docs/road-merge-r6zc.md` | PR #193 |
| 2026-12-24 | 廟宇、佛寺與教堂（第六輪補修二十九）：新增 `world/temples/v01/`（宗教建築 7,525 座，另有廟埕、金爐、牌樓、戲臺與大樹；44 塊，403 KiB）與 `src/scene/temple/`：硬山、歇山、重簷與攢尖屋頂、三川脊、護龍、鐘鼓樓、樓閣、寶塔、祠堂、教堂、清真寺，琉璃瓦、剪黏、門神、彩繪與夜間燈光由著色器計算；取代城市內隨機擺放的廟宇與校園（`city_kit` 的 `TW_Temple`、`TW_School` 不再使用，仍留在檔內）。沒有新增模型或貼圖，首次載入不變；說明見 `docs/temples-r6zd.md` | PR #197 |
| 2026-12-24 | 主題島（第七輪第六批）：8 座虛構主題島的地形、海岸、聚落與建築重做；地形區域改為 `region_isl_*_v02`、世界配置改為 `world_layout_v18`；建築、街道、碼頭、船隻、夜間燈光與地表由 `src/scene/isles/`、`src/scene/terrainIsle.ts` 程式產生；移除 `island_kit.glb` 與 `themeIslands.ts`，釋出 10.67 MiB 模型貼圖顯示記憶體；近景樹改為逐棵挑選（`src/scene/vegetation/nearList.ts`）；沒有新增模型、貼圖或外部資料；說明見 `docs/theme-isles-r7.md` | PR #199 |
| 2026-12-24 | 運動場館與校園設施（第六輪補修三十）：新增 `world/sports/v01/`（看台 72、體育館 64、有頂球場 589、燈塔 912、司令台 2,136、校門 4,640、校園圍牆 1,404 公里，以及球場器材與圍網；44 塊，1.7 MiB）與 `src/scene/sports/`：看台座席與懸臂屋頂、拱形與曲面屋頂體育館、球門、籃球架、球網、光電球場、遊戲器材、校園圍牆與校門、夜間照明的燈塔與草皮，由著色器計算圖樣。沒有新增模型或貼圖，首次載入不變；說明見 `docs/sports-r6ze.md` | PR #201 |
| 2026-12-24 | 高塔、纜車、摩天輪與雲霄飛車（第六輪補修三十一）：新增 `world/towers_v01.json`（通訊鐵塔 221、拉索塔 36、單管塔 75、雷達 9、水塔 204、筒倉 125、觀景塔 76、煙囪 1、纜車 5 條、雲霄飛車 3 座、摩天輪 4 座；59 KiB）與 `src/scene/towers/`：桁架、警示漆、天線罩、鋼索、會運轉的車廂與轉盤、夜間燈光，由程式產生並以著色器計算圖樣；新增共用材質樣板 `src/scene/harbor/bandMaterial.ts`。沒有新增模型或貼圖，首次載入不變；說明見 `docs/towers-r6zf.md` | PR #203 |
| 2026-12-24 | 坡地上的大型建物（第六輪補修三十二）：原本因地面高差或機場限高沒有放置的 4,707 棟，依坡度分階、以擋土牆撐起平台後放置 11,408 個量體（`tools/world/hillside.py`），`world/facilities/v01/` 由 3,762 增為 5,011 KiB；廟宇、用地、運動場館與高塔資料依序重建。沒有新增模型或貼圖，首次載入不變；說明見 `docs/hillside-r6zg.md` | PR #205 |
| 2026-12-24 | 收尾（第七輪第七批）：黃昏窗燈分戶亮燈、背光山坡補天空光、遠距陰影取樣改為連續過渡；離岸風機隨風向轉向（`src/scene/energy/turbineMotion.ts`）、花蓮南端進場燈縮為 6 排（`src/sim/approachLights.ts`）、市區街廓避開電塔與線下；主題島新增 10 種零件、塗裝色實際套用、環礁礁盤、古堡島街廓園地；跑道燈依光束方向減弱側面亮度；遠處林冠去除固定重複。沒有新增模型、貼圖或外部資料；說明見 `docs/finishing-r7.md` | 本次 PR |
