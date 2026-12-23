# 世界地形 world_v03（台灣全島分塊）

> 世界地圖重排計畫 W1（2026-12-13）。產生腳本：`tools/world/build_world_v03.py`。

## 要點

1. **範圍**：台灣本島全島（東經約 119.85～122.2、北緯約 21.8～25.5），遊戲座標 x −70 km～+50 km、z −20 km～+180 km。
2. **格式**：
   - 10 km × 10 km 分塊，50 m 格距。
   - 只存有陸地或近岸的分塊，共 126 塊，合計約 15 MB，單塊約 121 KB。
   - 另有 500 m 總覽網格（約 284 KB）。
3. **載入方式**：
   - 啟動時載入版面、總覽網格、金門區域，以及各機場周邊 8 km 內的分塊。
   - 飛行中依相機位置預載周邊 32 km 內的分塊。
   - 分塊尚未載入時改用總覽網格。
4. **北台灣不變**：v02 範圍原樣沿用 v02 的高度與地表分類，邊界向內 2 km 與新資料平滑過渡。v02 西緣（新竹苗栗山區）的斷崖因此消除。
5. **金門移位**：金門區域整體平移到台灣正西方，尚義機場距主機場約 38 km（見 [kinmen.md](kinmen.md)）。

## 檔案

| 檔案 | 內容 |
| --- | --- |
| `public/world/world_layout_v03.json` | 機場、地標、音區、PAPI、橋梁、附加區域，以及 `terrain`（分塊與總覽網格的規格、可用分塊清單） |
| `public/world/overview_v03.bin` | 總覽網格：uint16 LE 高度（value / 10 − 100 m）rows × cols，後接 uint8 地表分類 rows × cols |
| `public/world/v03/tiles/t_<ix>_<iz>.bin` | 分塊：201 × 201 個樣本（相鄰分塊共用邊界），編碼同上 |
| `public/world/region_kinmen_*_v02.bin` | 金門區域（1:1），v01 裁掉東側海域 |

**預留色彩層**：`terrain.tiles.color` 保留 `t_<ix>_<iz>_color.bin`（RGB565）。這一層供 Q4 衛星影像或程序化色彩使用，本版不產生。

## 程式介面（`src/sim/terrainData.ts`）

| 介面 | 說明 |
| --- | --- |
| `loadWorldData()` | 讀取 v03 版面、總覽網格、區域與機場周邊分塊 |
| `requestTilesAround(x, z, r)` | 每幀可呼叫，只對尚未載入的分塊發出請求 |
| `loadTilesAround(x, z, r)` | 回傳 Promise，用於出生點切換等需要等待的情況 |
| `onTerrainTileLoaded(cb)` | 分塊到達時通知，地形網格據此重建該範圍 |
| `getWorldGrid()` | 回傳總覽網格（地圖底圖） |

取樣順序依序為：附加區域 → 已載入分塊 → 總覽網格。

## 地形網格（`src/scene/terrainStreamer.ts`）

- **遠景**：每個分塊一個 500 m 粗網格。
- **近景**：相機 22 km 內的分塊拆成 25 個 2 km 區塊，依距離選細節層級；全部建好後才隱藏遠景。
- **原點**：每個網格以區塊角落為物件原點、頂點用相對座標。Three.js 在 CPU 以 64 位元計算模型視圖矩陣，因此離主機場 150 km 以上仍不會有浮點抖動。這取代原計畫的「浮動原點」，不需要搬移整個場景。

## 出發機場、跑道標線、音區與 WebGL 恢復（P4 其餘項目）

- **出發機場選擇（D15）**：起飛前設定（U）在地圖上選出發機場、跑道方向與目的地，按「開始飛行」後移到該跑道的情境起點（跑道頭、五邊 7.5 km、巡航 12 km），畫面說明見 [game-shell.md](game-shell.md)。重置（R）回到出發跑道頭。程式：`src/sim/scenarioSpawn.ts`（`DepartureChoice`、`resolveDepartureEnd`）、`src/scene/engine/FlightSession.ts`（出生前以 `loadTilesAround` 載入周邊 6 km 地形分塊）。
- **跑道標線（D3）**：依各機場資料產生（第五輪起由 `src/scene/pavementDetail.ts` 在著色器內計算，取代 `createRunwayColorMap` 貼圖），編號取 `designators`，未指定時由航向推算（松山 10/28、花蓮 03/21、金門 06/24）；跑道頭斑馬線條數依寬度（30 m＝8、45 m＝12、60 m＝16，參考 ICAO Annex 14，需驗證）。
- **環境音區（D1）**：`src/audio/soundZones.ts` 的 `buildSoundZones` 以世界資料 `sound_zones` 為主，缺音區的機場依跑道長度自動補上（半徑至少 1,800 m）。中南部城市的音區與建築群留待 W2（需配合分塊串流建置城市）。
- **WebGL 內容恢復（D2）**：監聽 `webglcontextrestored`，重建環境反射（PMREM）並要求重繪陰影；其餘幾何與貼圖（含 KTX2）仍在記憶體，由 three 於下一幀重新上傳。煙霧測試以 `WEBGL_lose_context` 驗證。

## 資料來源與待驗證

- **地形**：Copernicus DEM GLO-90，北緯 21～25、東經 119～121 共 12 個圖塊，處理規則與 v02 相同（水平 0.5 倍、垂直 0.8 倍）。
- **中南部城市**：新竹、台中、嘉義、台南、高雄、屏東、台東等城市的座標、半徑與最高地面高度皆為公開資料概略值（需驗證）。這些值只影響地表分類與城市平滑，建築與機場由 W2 處理。
