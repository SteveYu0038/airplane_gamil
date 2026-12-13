# 金門區域與金門機場（region_kinmen_v01）

> 建立：2026-12-12。本文件說明金門島、尚義機場與周邊景物的資料來源、比例、介面與待驗證事項。

## 1. 重點摘要

- **位置**：v01（PR #22）依北台灣投影放在約 (−145,429, 37,312)，距主機場約 149 km。**world_v03 起**（世界地圖計畫 W1，使用者 2026-12-13 定案）整個區域平移到台灣正西方，尚義機場 ARP 約在 (−37,979, −2,988)，距主機場約 38 km（遊戲距離），A320neo 約 6～8 分鐘可飛抵；方位與距離刻意不同於真實地理。區域並裁掉機場以東 16 km 以外的海域（region_kinmen_v02）。
- **比例**：區域「內部」為 1:1（水平、垂直都不縮）。北台灣是「地理 0.5 倍＋跑道與建築 1:1」，金門則讓海岸線、3,000 m 跑道、金門大橋都維持真實比例；因此在全景地圖「全圖」中金門看起來相對較大，屬刻意取捨。
- **可飛抵**：可飛行範圍改為「北台灣＋金門」外接矩形（`getWorldBounds()`），兩者之間為海面；任務選單（J）新增 3 個金門任務。
- **資料可信度**：地形與跑道座標有公開資料來源；航廈、滑行道、停機坪、機堡等配置為推估值（雲端環境無法連線 OSM，使用者 2026-12-12 選擇「先依公開資料推估」），均需驗證。

## 2. 資料來源

| 項目 | 數值 | 來源 | 可信度 |
| --- | --- | --- | --- |
| 地形、海岸線 | 30 m DSM 重新取樣為 50 m 網格，平滑樹冠與建物 | Copernicus DEM GLO-30（N24 E118 圖塊，2026-12-12 由 AWS Open Data 下載） | 高（DSM 含樹冠，已平滑） |
| 跑道 06 跑道頭 | 24.421801N、118.346001E，標高 77 ft | OurAirports `runways.csv`（公眾領域） | 中（需與 AIP 核對） |
| 跑道 24 跑道頭 | 24.433901N、118.372002E，標高 50 ft | 同上 | 中 |
| 跑道尺寸 | 3,000 × 45 m（Wikipedia 內文另載 3,001 m） | OurAirports、Wikipedia | 中 |
| 跑道真航向 | 063.1°（由兩端座標計算） | 計算值 | 中 |
| 遊戲跑道標高 | 19.4 m（兩端跑道頭平均；AIP 機場標高 28 m／93 ft 為最高點） | 計算值 | 需驗證 |
| 06 跑道內移跑道頭 | OurAirports 記 1,575 ft（約 480 m），遊戲未建模 | OurAirports | 需驗證 |
| 金門大橋 | 中心 24.45083N、118.28306E；全長約 5.4 km、橋面寬 15 m、5 座橋塔；主跨 200 m（資料另載塔距 280 m，不一致） | Wikipedia | 需驗證 |
| 太武山 | DSM 最高點約 248 m（官方 253 m） | GLO-30 | 中 |
| 城鎮中心（金城、山外、金沙、金寧、烈嶼） | 概略座標 | 公開地理資料推估 | 需驗證 |
| 航廈、塔台、停機坪、遠端機位、空軍機堡 | 見 `tools/blender/data/airport_layout_kinmen_est.json` | 依「民航與空軍共用停機坪與航廈、位於跑道北側」之一般描述推估 | 需驗證 |

## 3. 檔案與產生方式

| 檔案 | 說明 |
| --- | --- |
| `tools/world/build_region_kinmen_v01.py` | 由 GLO-30 產生區域高度圖與地表分類，並把 `regions`、`kinmen` 機場、地標、城鎮、PAPI、`bridges` 寫進 `world_layout_v02.json`（重複執行會先移除舊的金門資料）。需要 `pip install numpy tifffile imagecodecs`，不需 Blender。 |
| `public/world/region_kinmen_height_v02.bin`／`region_kinmen_landcover_v02.bin` | 887 × 642 格、50 m 格距（v01 為 1,096 × 642，v02 裁掉東側海域），編碼與台灣本島相同。 |
| `tools/blender/build_airport_kit.py`（v04） | 新增 `APT_Site_kinmen`（只增不改，松山、花蓮場站逐面相同）。 |
| `src/scene/kinmenScenery.ts` | 金門大橋（橋面、護欄、墩柱、5 座矮塔與斜拉索、路燈）與防風林（獨立 InstancedMesh）。 |
| `src/sim/worldFixture.ts` | 測試用：讀取主網格與附加區域。 |

## 4. 程式介面變更

- `terrainData.ts`：`WorldLayout.regions`／`bridges`；`WorldAirport.region`／`taxiway_side`／`taxiway_offset_m`／`designators`；新增 `getWorldRegions()`、`getTerrainRects()`、`getWorldBounds()`、`decodeRegion()`；主網格外的高度與地表分類依序查詢附加區域，都不在範圍內時視為海（−45 m）。
- `flightPhysics.ts`：世界邊界改用 `getWorldBounds()`（原為 `WORLD_CONFIG` 北台灣矩形）。
- `terrainStreamer.ts`：主網格與各區域各自切 2 km 區塊，區域區塊命名 `Terrain_kinmen_<cx>_<cz>`。
- `secondaryAirports.ts`：平行滑行道、聯絡道、簡化航廈依 `taxiway_side`（金門 = −1，跑道北側）與 `taxiway_offset_m`（金門 182.5 m）擺放。
- `airportLights.ts`：跑道外的進場燈在地面或海面低於跑道時，燈座延伸為支架（所有機場適用）。
- `taiwanCities.ts`：金門城鎮（`region = kinmen`）改為 26 m 格距的緊密聚落，混合一層紅磚紅瓦合院（雙坡屋頂簡化燕尾脊）與 2–4 層街屋，不產生高樓。
- 地表配色：附加區域的田區改用旱作配色（高粱、花生、休耕），不出現水田與魚塭色塊。
- 地圖：底圖加入附加區域；全景地圖按鈕「北台灣／金門／全圖」。

## 5. 任務

| 編號 | 名稱 | 難度 | 內容 |
| --- | --- | --- | --- |
| `approach-kinmen` | 金門 06 跑道進場 | 初級 | 西南方海面 9 km 起點，直線進場落地 |
| `tour-kinmen` | 金門環島觀光 | 中級 | 06 起飛，經金門大橋、烈嶼、太武山北側，回 06 落地 |
| `route-songshan-kinmen` | 松山—金門跨海航線 | 高級 | 松山 28 起飛，經淡水河口、台灣海峽東段／西段，金門 24 落地（約 22 分鐘） |

## 6. 已知限制與待驗證

1. 航廈、塔台、停機坪、機位、機堡位置與尺寸為推估值；建議之後以 OSM 或民航局 AIP 機場圖修正（可沿用松山、花蓮的 OSM 流程，需使用者電腦瀏覽器查詢 Overpass）。
2. 是否有空橋：本版以遠端機位＋登機梯呈現，需驗證。
3. 06 跑道內移跑道頭、跑道坡度（兩端高差約 8 m）未建模，跑道為單一平面。
4. 對岸海岸僅作遠景地形（地表分類簡化為城市／農田），區域邊緣以不規則海岸收邊。
5. 起飛情境面板（U）仍只提供主機場起點；金門以任務（J）進入。
