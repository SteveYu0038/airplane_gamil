# 金門區域與金門機場（region_kinmen_v01）

> 建立：2026-12-12。本文件說明金門島、尚義機場與周邊景物的資料來源、比例、介面與待驗證事項。

## 1. 重點摘要

- **位置**：v01（PR #22）依北台灣投影放在約 (−145,429, 37,312)，距主機場約 149 km。**world_v03 起**（世界地圖計畫 W1，使用者 2026-12-13 定案）整個區域平移到台灣正西方，尚義機場 ARP 約在 (−37,979, −2,988)，距主機場約 38 km（遊戲距離），A320neo 約 6～8 分鐘可飛抵；方位與距離刻意不同於真實地理。區域並裁掉機場以東 16 km 以外的海域（region_kinmen_v02）。
- **比例**：區域「內部」為 1:1（水平、垂直都不縮）。北台灣是「地理 0.5 倍＋跑道與建築 1:1」，金門則讓海岸線、3,000 m 跑道、金門大橋都維持真實比例；因此在全景地圖「全圖」中金門看起來相對較大，屬刻意取捨。
- **可飛抵**：可飛行範圍改為「北台灣＋金門」外接矩形（`getWorldBounds()`），兩者之間為海面；任務選單（J）新增 3 個金門任務。
- **資料可信度**：地形與跑道座標有公開資料來源；航廈、滑行道、停機坪原為推估值，2026-12-23 起改為 OpenStreetMap 實際配置（見 [airports-regional-v07.md](airports-regional-v07.md)）；立面、塔台外形與高度仍為推估，需驗證。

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
| 金門大橋 | 橋梁 4.77 km、五塔、主跨 200 m、橋寬 15 m（主橋 18.8 m）；第七輪第五批起依實際線形與工程資料，見 `docs/bridges-r7.md` | 高速公路局設計篇、OpenStreetMap | 中 |
| 太武山 | DSM 最高點約 248 m（官方 253 m） | GLO-30 | 中 |
| 城鎮中心（金城、山外、金沙、金寧、烈嶼） | 概略座標 | 公開地理資料推估 | 需驗證 |
| 航廈、停機坪、滑行道、登機門、停車場 | 見 `tools/blender/data/airport_layout_regional_osm.json`（v07 起） | OpenStreetMap（ODbL 1.0，經 Overture Maps 取得） | 精度約數公尺，需驗證 |

## 3. 檔案與產生方式

| 檔案 | 說明 |
| --- | --- |
| `tools/world/build_region_kinmen_v01.py` | 由 GLO-30 產生區域高度圖與地表分類，並把 `regions`、`kinmen` 機場、地標、城鎮、PAPI、`bridges` 寫進 `world_layout_v02.json`（重複執行會先移除舊的金門資料）。需要 `pip install numpy tifffile imagecodecs`，不需 Blender。 |
| `public/world/region_kinmen_height_v02.bin`／`region_kinmen_landcover_v03.bin` | 887 × 642 格、50 m 格距（v01 為 1,096 × 642，v02 裁掉東側海域），編碼與台灣本島相同。地表分類 v03 的聚落範圍改用實際位置，見 `docs/islands-r6e.md`。 |
| `tools/blender/build_airport_kit.py`（v04） | 新增 `APT_Site_kinmen`（只增不改，松山、花蓮場站逐面相同）。 |
| `src/scene/bridges/kinmenBridge.ts` | 金門大橋（第七輪第五批起，取代 `kinmenScenery.ts`；見 `docs/bridges-r7.md`）。防風林自第六輪補修五起由 `src/scene/vegetation/windbreaks.ts` 產生（見 `docs/coastal-trees-r6f.md`）。 |
| `src/sim/worldFixture.ts` | 測試用：讀取主網格與附加區域。 |

## 4. 程式介面變更

- `terrainData.ts`：`WorldLayout.regions`／`bridges`；`WorldAirport.region`／`taxiway_side`／`taxiway_offset_m`／`designators`；新增 `getWorldRegions()`、`getTerrainRects()`、`getWorldBounds()`、`decodeRegion()`；主網格外的高度與地表分類依序查詢附加區域，都不在範圍內時視為海（−45 m）。
- `flightPhysics.ts`：世界邊界改用 `getWorldBounds()`（原為 `WORLD_CONFIG` 北台灣矩形）。
- `terrainStreamer.ts`：主網格與各區域各自切 2 km 區塊，區域區塊命名 `Terrain_kinmen_<cx>_<cz>`。
- `secondaryAirports.ts`：平行滑行道、聯絡道、簡化航廈依 `taxiway_side`（金門 = −1，跑道北側）與 `taxiway_offset_m`（金門 182.5 m）擺放。
- `airportLights.ts`：跑道外的進場燈在地面或海面低於跑道時，燈座延伸為支架（所有機場適用）。
- `taiwanCities.ts`：金門城鎮（`region = kinmen`）沿道路配置（`docs/islands-r6e.md`）；讀不到道路資料時退回 26 m 格距的緊密聚落，混合一層紅磚紅瓦合院（雙坡屋頂簡化燕尾脊）與 2–4 層街屋，不產生高樓。
- 地表配色：附加區域的田區改用旱作配色（高粱、花生、休耕），不出現水田與魚塭色塊。
- 地圖：底圖加入附加區域；全景地圖按鈕「北台灣／金門／全圖」。

## 5. 任務

| 編號 | 名稱 | 難度 | 內容 |
| --- | --- | --- | --- |
| `approach-kinmen` | 金門 06 跑道進場 | 初級 | 西南方海面 9 km 起點，直線進場落地 |
| `tour-kinmen` | 金門環島觀光 | 中級 | 06 起飛，經金門大橋、烈嶼、太武山北側，回 06 落地 |
| `route-songshan-kinmen` | 松山—金門跨海航線 | 高級 | 松山 28 起飛，經淡水河口、台灣海峽東段／西段，金門 24 落地（約 22 分鐘） |

## 6. 已知限制與待驗證

1. v07 起航廈、停機坪與滑行道依 OSM 配置；立面、塔台外形與高度、停放位置為推估值，建議以民航局 AIP 機場圖核對。空軍機堡不再建模。
2. 空橋：v07 起依維基百科記載設 2 座，位置為推估，需驗證。
3. 06 跑道內移跑道頭、跑道坡度（兩端高差約 8 m）未建模，跑道為單一平面。
4. 對岸海岸僅作遠景地形（地表分類簡化為城市／農田），區域邊緣以不規則海岸收邊。
5. 起飛前設定（U）可直接選金門機場與跑道方向，也可由任務（J）進入。
