# 松山、花蓮、金門、高雄、澎湖場站重建（機場套件 v07）

第四輪世界資產優化的第四批（2026-12-23）。主機場在第一批（[airport-main-v06.md](airport-main-v06.md)）已依實際配置重建，其他五座機場仍是 v03～v05 的簡化場站：鋪面零碎、滑行道與停機坪沒有接上、沒有陸側道路與停車場，也沒有停放客機。這一批讓五座機場都達到主機場的做法與精細度。

## 1. 前後對照

截圖在雲端容器以軟體繪製拍攝，沒有後處理。左圖是 main，右圖是這一批，鏡位相同。

| 機場 | 圖 |
| --- | --- |
| 松山 | ![](previews/airports_regional_v07/songshan_before_after.jpg) |
| 花蓮 | ![](previews/airports_regional_v07/hualien_before_after.jpg) |
| 金門（舊版為推估位置，畫面內看不到航廈） | ![](previews/airports_regional_v07/kinmen_before_after.jpg) |
| 高雄 | ![](previews/airports_regional_v07/kaohsiung_before_after.jpg) |
| 澎湖 | ![](previews/airports_regional_v07/penghu_before_after.jpg) |

| 近景 | 圖 |
| --- | --- |
| 松山登機門 | ![](previews/airports_regional_v07/songshan_gates.jpg) |
| 花蓮航廈陸側 | ![](previews/airports_regional_v07/hualien_landside.jpg) |
| 金門登機門與紅磚柱列 | ![](previews/airports_regional_v07/kinmen_gates.jpg) |
| 澎湖航廈陸側 | ![](previews/airports_regional_v07/penghu_landside.jpg) |
| 高雄國際航廈陸側 | ![](previews/airports_regional_v07/kaohsiung_landside.jpg) |
| 高雄黃昏 | ![](previews/airports_regional_v07/kaohsiung_dusk.jpg) |
| 金門黃昏 | ![](previews/airports_regional_v07/kinmen_dusk.jpg) |

## 2. 資料與可信度

| 內容 | 來源 | 可信度 |
| --- | --- | --- |
| 建物輪廓、停機坪、滑行道、登機門、場內道路、停車場 | Overture Maps release 2026-12-16.0 中 `sources.dataset = OpenStreetMap` 的圖徵（ODbL 1.0） | 精度約數公尺，需驗證 |
| 松山：第一航廈 6 座、第二航廈 2 座空橋 | [維基百科：台北松山機場](https://zh.wikipedia.org/wiki/台北松山機場) | 公開資料，需與民航局資料核對 |
| 高雄：國際線航廈 4 樓、12 座空橋、玻璃帷幕大廳；國內線航廈 3 樓、無空橋 | [維基百科：高雄國際機場](https://zh.wikipedia.org/wiki/高雄國際機場) | 同上 |
| 金門：空橋 2 座、停機坪可停 9 架 | [維基百科：金門機場](https://zh.wikipedia.org/wiki/金門機場) | 同上 |
| 澎湖：地上 3 層、高 18.45 m、空橋 3 座、停機坪 9 個機位 | [維基百科：澎湖機場](https://zh.wikipedia.org/wiki/澎湖機場) | 同上 |
| 花蓮空橋數（3 座）；五座機場的立面分割、屋頂形式、塔台外形與高度、停放位置、地勤配置 | 依公開外觀描述推估，沒有取得可核對的照片 | **推估，需驗證** |

`tools/blender/data/make_airport_layout_regional.py` 把上述圖徵換算為跑道座標（cross 為航向右側、along 為沿航向），輸出 `airport_layout_regional_osm.json`。只取民航場站與跑道之間的範圍；軍用設施不建。

## 3. 建模

`tools/blender/build_airport_kit.py`（v07）呼叫 `airport_main_site.py` 與新的 `airport_regional_site.py`，共用零件與材質放在 `airport_common.py`。需要 `bpy` 與 `shapely`。

```
python tools/blender/build_airport_kit.py <輸出.blend> <GLB 輸出資料夾> <貼圖資料夾> [NotoSansTC-Bold.ttf]
node tools/assets/optimize/optimize.mjs <GLB 輸出資料夾>/airport_<代碼>_raw.glb public/models/airport_<代碼>.glb
```

招牌字以 Noto Sans TC（SIL OFL 1.1）轉成網格，字型檔不隨遊戲發佈。

| 場站 | 三角面（上限 120,000） | v05 | 空橋 | 停放位置 | 檔案 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 松山 | 81,546 | 30,851 | 8 | 17 | 2.26 MiB |
| 花蓮 | 58,271 | 8,192 | 3 | 6 | 1.62 MiB |
| 金門 | 32,275 | 12,834 | 2 | 6 | 0.90 MiB |
| 高雄 | 93,844 | 39,422 | 12 | 29 | 2.40 MiB |
| 澎湖 | 35,210 | 11,798 | 3 | 9 | 0.96 MiB |
| 主機場（重新輸出） | 92,944 | 96,304 | 42 | 62 | 在共用套件內 |

主機場外觀沿用 v06，只把沒有停放客機的機位改為空橋收回、不放地勤車，因此面數略少。

各機場的識別特徵：松山兩航廈連成一長棟並有觀景臺；花蓮為斜屋頂大廳與圓形附屬棟；金門為紅磚柱列與淺色拱頂；高雄為傾斜玻璃帷幕大廳與兩條指廊；澎湖為弧面端部與連續弧頂。

## 4. 分檔與延後載入

v06 把所有場站放在 `airport_kit.glb`，再加入這一批會超過單檔與首次載入的餘裕，因此拆檔：

1. `airport_kit.glb` 只留主機場、停放客機、主題島用的通用元件，以及帶齊全部材質的樣板網格 `APT_Materials`。檔案由 5.45 降為 2.96 MiB。
2. 五座機場各自一檔 `airport_<代碼>.glb`，不含貼圖，載入後依材質名稱沿用共用套件的材質。
3. 相機距機場 30 km 內才下載；下載失敗每 20 秒重試，最多 3 次。未載入前維持程式生成的簡化場站，載入後替換。
4. 松山距主機場約 16 km，開局就會下載，已計入首次載入預算。

## 5. 遊戲端

1. `src/scene/airportSite.ts` 為六座機場共用：掛載場站、依材質合併、遠近分層、停放客機實例化、塔台障礙燈。`mainAirport.ts` 改為它的薄包裝。
2. 細部顯示距離沿用 `qualityProfiles.airportDetailM`（極致 9／高 6.5／中 4／低 2.5 km）；停放客機為其 1.6 倍；建物與鋪面 40 km。
3. 模型端與遊戲端以同一雜湊判定哪些機位有客機，測試確認兩端一致，不會出現空機位停著空橋與地勤車。
4. 地形：`AIRPORT_SITES` 的松山、花蓮、金門、澎湖改為新場站範圍並壓平。花蓮場站原地形最多低 8.3 m、澎湖北段約 ±10 m。
5. 滑行道標誌牌改依各場站實際連接道位置放置。
6. 夜間航廈帷幕改為逐格亮暗與色溫（`applyWindowLights`），不再整面同亮度；主機場同時適用。
7. 修正：河川、水道的面狀水體原本沒有避開機場場站，會蓋在高雄的停車場與道路上；改為沿場站邊界裁切（`roadTiles.ts` 的 `cutArea`）。

繪製負擔（容器、軟體繪製、同一鏡位，main → 這一批）：

| 鏡位 | 繪製呼叫 | 三角面 |
| --- | --- | --- |
| 松山 | 270 → 282 | 233 萬 → 235 萬 |
| 花蓮 | 104 → 118 | 64 萬 → 68 萬 |
| 金門 | 103 → 126 | 37 萬 → 39 萬 |
| 高雄 | 117 → 130 | 75 萬 → 83 萬 |
| 澎湖 | 118 → 127 | 21 萬 → 23 萬 |

實際幀率以 Mac 檢核為準。

## 6. 已知限制

1. 第 2 節標為推估的項目需以照片或民航局資料修正，優先項目是花蓮空橋數與五座塔台的外形、高度。
2. 遊戲跑道一律 3,000 m（或世界資料設定值），與實際長度不同的機場，兩端連接道為配合遊戲跑道補上。
3. 松山、花蓮、高雄以 1:1 放在水平 0.5 倍的本島地形上，場站與周圍城市、海岸的距離比實際近。
4. 停放客機與地勤車是靜態物件，沒有碰撞；塗裝為虛構，不對應任何航空公司。
5. 軍用設施不建模；金門舊版推估的空軍機堡已移除。
