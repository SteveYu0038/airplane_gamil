# 主機場依桃園國際機場實際配置重建（機場套件 v06）

> v07（2026-12-23）起場站掛載程式移到 `src/scene/airportSite.ts`，空機位改為空橋收回、不放地勤車，合計 92,944 三角面；其他機場見 [airports-regional-v07.md](airports-regional-v07.md)。

第四輪世界資產優化的第一批（2026-12-23）。主機場是玩家每次起飛的地方，但航廈、塔台、棚廠仍是最早期的方塊模型。這一批依 OpenStreetMap 的實際配置，把跑道東側整個場站重建成桃園國際機場 05L/23R 側的樣子，並第一次在機場放上停放客機。

## 1. 前後對照

截圖在雲端容器以軟體繪製拍攝，沒有後處理。左圖是 main，右圖是這一批。

| 情境 | 圖 |
| --- | --- |
| 俯視 2,600 m | ![](previews/airport_main_v06/overhead_before_after.jpg) |
| 跑道 36 進場 | ![](previews/airport_main_v06/approach_before_after.jpg) |

| 新場站 | 圖 |
| --- | --- |
| 第三航廈主體與北登機廊廳 | ![](previews/airport_main_v06/terminal3.jpg) |
| 第一航廈（外傾斜柱與大屋頂） | ![](previews/airport_main_v06/terminal1.jpg) |
| 第二航廈（筒拱屋頂） | ![](previews/airport_main_v06/terminal2.jpg) |
| 登機門與停放客機 | ![](previews/airport_main_v06/gate.jpg) |
| 黃昏 | ![](previews/airport_main_v06/dusk.jpg) |

## 2. 資料與可信度

| 內容 | 來源 | 可信度 |
| --- | --- | --- |
| 航廈與場站建物輪廓、登機門、滑行道、停機坪、停車場、場內道路 | Overture Maps release 2026-12-16.0 中 `sources.dataset = OpenStreetMap` 的圖徵（ODbL 1.0） | 精度約數公尺，需驗證 |
| 新塔台高度 65 m | OSM `height` 標註 | 需驗證 |
| 第三航廈屋頂 414 × 242 m、長邊波峰波谷、短邊雙向斜弧面 | [聯合新聞網報導](https://udn.com/news/story/7266/9419425) | 公開報導 |
| 其餘樓高、立面分割、第一與第二航廈屋頂形式、空橋位置、地勤配置 | 依公開外觀印象推估 | 推估，需驗證 |
| 停放客機尺寸 | A320 級與 A350-900 級公開規格概略值；塗裝為虛構，不對應任何航空公司 | 概略值 |

資料由 `tools/blender/data/make_airport_layout_main.py` 換算成跑道座標（原點為 05L/23R 跑道中點，cross 為航向右側、along 為沿航向），輸出 `airport_layout_main_osm.json`。

## 3. 建模

`tools/blender/build_airport_kit.py`（v06）最後呼叫 `airport_main_site.py`，使用獨立亂數種子，既有五座場站的三角面數與 v05 完全相同。需要 `bpy` 與 `shapely`。

| 節點 | 內容 | 三角面 |
| --- | --- | ---: |
| `Collider_APT_main_Terminals` | 三座航廈、五條登機廊廳、連通廊、高架道路 | 12,614 |
| `Collider_APT_main_Pavement` | 停機坪與滑行道聯集、道肩、場內道路、停車場（無重疊面） | 3,461 |
| `Collider_APT_main_Buildings`、`_Hangars`、`_Tower` | 貨運站、海關、消防隊等建物、維修棚廠、塔台 | 13,231 |
| `APT_main_Near_*` | 42 座空橋、地勤車、停車場車輛 900 輛、標線、立面細部、照明桿與滑行道邊燈 | 66,998 |
| 合計 | | 96,304／120,000 |
| `APT_acft_N`、`APT_acft_W` | 停放客機：窄體、廣體 | 838、950 |

`APT_Site_main` 的 extras：`stands` 是 62 個停放位置，`exits` 是跑道連接道位置（滑行道標誌牌使用）。

## 4. 遊戲端

1. `src/scene/mainAirport.ts` 在機場套件載入後掛上場站，依材質合併。`terrainMesh.ts` 移除舊的方塊航廈、塔台、棚廠、平行滑行道與藍燈，跑道與風向袋不變。
2. 遠近分層：建物與鋪面 40 km 內顯示；`_Near_` 細部依畫質在 9／6.5／4／2.5 km 內顯示（極致／高／中／低，`qualityProfiles.airportDetailM`），停放客機為其 1.6 倍。
3. 停放客機使用 `InstancedMesh`，兩種機型共 4 次繪製呼叫；約七成五機位有飛機，尾翼與發動機罩以實例顏色區分 8 種虛構塗裝。
4. 地形：`AIRPORT_SITES` 新增 `main`（cross 24～1,290 m、along −1,520～1,500 m，壓平）。東南側台地原本最高約 43 m，壓平範圍外緣以 320 m 過渡。場站範圍的地表一律為機場草皮。

三角面與繪製呼叫（容器、軟體繪製、同一鏡位）：跑道 36 進場由 185 次／104 萬面變為 176 次／115 萬面；俯視由 129 次／92 萬面變為 112 次／67 萬面。實際幀率需以 Mac 檢核為準。

## 5. 已知限制

1. 遊戲主跑道長 3,000 m，實際約 3,660 m；兩端連接道為配合遊戲跑道補上。超出範圍的北側貨運區、南側維修棚廠與第二條跑道（05R/23L）沒有建。
2. 場站以 1:1 放在水平 0.5 倍的本島地形上，周圍城市與海岸比實際近，場站外圍的衛星影像可見縮小版的真實機場。
3. 第三航廈主體實際上仍在施工（報導預計 2027 年完工），遊戲中以完工樣貌呈現。
4. 停放客機與地勤車是靜態物件，沒有碰撞。
