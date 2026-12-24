# 發電廠與焚化廠（第六輪補修十九）

日期：2026-12-24　承接 `docs/substations-r6s.md`

## 1. 結論

- 依實際位置與配置製作 38 處：台電與民營發電廠 24 處、垃圾焚化廠 9 處、汽電共生廠 5 處，分布於台灣本島、金門與澎湖。
- 煙囪 103 支，包含臺中電廠的彩色煙囪、興達與協和等的紅白相間煙囪、木柵焚化廠的長頸鹿煙囪；高煙囪是低空飛行的地標，極致畫質 28 km 內可見，附航空障礙燈。
- 鍋爐房 47 座、汽機房 48 座、廢熱回收鍋爐 62 座、集塵與脫硫設備 21 座、圓頂煤倉 9 座、核能反應器廠房 8 座與圍阻體 2 座、輸煤廊道 11 段、油槽 115 座，其餘廠房與辦公樓依實際建物輪廓設置。
- 廠區地形重新整平：來源高程包含建物高度，大型廠房原本在地面上形成 10～20 m 的突起。
- 沒有新增模型或貼圖；資料 110 KiB，延後載入，首次載入不變。

![臺中發電廠](previews/power_plants_r6t/taichung_before_after.jpg)

![協和發電廠](previews/power_plants_r6t/xiehe_before_after.jpg)

![核能三廠](previews/power_plants_r6t/npp3_before_after.jpg)

（左：補修前；右：補修後）

![興達、和平、大林、林口](previews/power_plants_r6t/coal_plants.jpg)

![大潭、木柵、臺中近景、臺中黃昏](previews/power_plants_r6t/others.jpg)

## 2. 資料來源與推估

| 項目 | 來源 | 說明 |
| --- | --- | --- |
| 廠區範圍與機組範圍 | Overture Maps release 2026-12-16.0 的 base/infrastructure（plant、generator；只採 OpenStreetMap 來源，ODbL-1.0） | 建物屬於鍋爐房、汽機房或煙囪等，由本專案依圖資與公開資料判讀，記錄在 `tools/world/data/power_plants_v01.json` |
| 建物輪廓 | Overture Maps buildings/building：OpenStreetMap（ODbL-1.0）與 Shi 等人（2023）[doi:10.5281/zenodo.8174931](https://doi.org/10.5281/zenodo.8174931)（CC BY 4.0） | 煙囪、油槽、圓頂煤倉與廠房都取自建物輪廓；接近矩形的以矩形表示，其餘保留簡化後的多邊形 |
| 場內道路 | Overture Maps transportation/segment（OpenStreetMap 來源，ODbL-1.0） | 圖資沒有場內道路的電廠，沿主要廠房外圍補環狀道路（推估） |

### 煙囪尺寸

| 電廠 | 採用值（實際尺寸） | 依據 |
| --- | --- | --- |
| 臺中 | 5 支、高 250 m、底徑 25 m、頂徑 17 m | [壹蘋新聞網（2026-09-30）](https://news.nextapple.com/politics/20260930/C8847B10B1B55FB1A98222C4E7F704AD)：5 支、250 m、彩色煙囪；[鼎台營造工程實績](https://www.tingtai.com.tw/h/albumDetail?key=268395889312&cont=324304)：9、10 號機煙囪尺寸。另有報導記載 245 m（[大紀元，2002](https://www.epochtimes.com/b5/2/12/17/n256846.htm)） |
| 協和 | 3 支、高 200 m、底徑 19 m、頂徑 11 m | [大紀元（2002）](https://www.epochtimes.com/b5/2/12/17/n256846.htm) |
| 興達 | 2 支、高 250 m | [Wikipedia：List of chimneys](https://en.wikipedia.org/wiki/List_of_chimneys)；直徑為推估 |
| 和平 | 高 250 m、底徑 25.1 m、頂徑 17.3 m | [Wikipedia：Hoping Power Plant](https://en.wikipedia.org/wiki/Hoping_Power_Plant) |
| 林口 | 高 158 m | [維基百科：林口發電廠](https://zh.wikipedia.org/wiki/%E6%9E%97%E5%8F%A3%E7%99%BC%E9%9B%BB%E5%BB%A0)；直徑為推估 |
| 八里、木柵焚化廠 | 高 150 m、147 m | [Wikipedia：List of chimneys](https://en.wikipedia.org/wiki/List_of_chimneys) |
| 其他 | 推估 | 大林、麥寮、核一、核二、各燃氣機組與其餘焚化廠；**需驗證** |

維基百科為二手資料，仍建議以台電或業者公開資料核對。

### 需驗證的項目

- 臺中電廠煙囪的彩繪圖案：只查到「彩色煙囪」的敘述，配色與圖案為推估。
- 臺中電廠 1、2 號機已於 2026-09-30 起拆除（[壹蘋新聞網](https://news.nextapple.com/politics/20260930/C8847B10B1B55FB1A98222C4E7F704AD)），遊戲仍保留拆除前的配置。
- 木柵焚化廠煙囪：2018 年的投票約 72% 支持維持長頸鹿原圖並預定重繪（[TVBS 新聞網](https://news.tvbs.com.tw/life/1015948)），重繪後的現況未確認。
- 各廠房高度、外牆配色，以及圖資沒有標示的鍋爐房、集塵設備等部位判讀。

## 3. 做法

### 離線

| 腳本 | 內容 |
| --- | --- |
| `tools/world/build_plant_ground_v01.py` | 將廠區內的 50 m 地形格點整平，輸出 `world/v08/tiles/`、`overview_v08.bin` 與 `world_layout_v16.json`。橋梁兩側 72 m 內、海面、沙灘、機場與港區不變；墊高上限 4 m、挖低上限 18 m，避免削掉山坡 |
| `tools/world/build_power_plants_v01.py` | 依設定檔將建物、機組與煙囪轉為各種設施，避開道路並排除重疊，輸出 `world/power_plants_v01.bin` |
| `tools/world/build_power_sites_v02.py` | 變電所依新地形重建（內容與 v01 相同） |
| `tools/world/build_port_yard_v03.py` | 港區設施排除發電廠範圍，避免重複 |

比例：煙囪高度乘以 0.8（世界垂直比例）、建物高度乘以 0.7；煙囪直徑乘以 0.7、圍阻體直徑乘以 0.65，其餘平面尺寸乘以 0.5（世界水平比例）；金門與澎湖的平面為 1:1、建物高度乘以 0.85。

### 執行期（`src/scene/power/`）

| 檔案 | 內容 |
| --- | --- |
| `plantData.ts` | 設施種類 |
| `plantMesh.ts` | 煙囪（筒身、內管、平台、爬梯）、鍋爐房（外露鋼構、樓梯塔、管道）、汽機房、集塵設備、廢熱回收鍋爐、圓頂煤倉、圍阻體、反應器廠房、輸煤廊道與煙道的造型 |
| `siteSystem.ts` | 與變電所共用下載、分格合併與避讓；煙囪、鍋爐房等高大設施另成一組，以較遠的距離顯示；航空障礙燈 |

材質沿用港區設施的著色器（`src/scene/harbor/yardMaterial.ts`），增加浪板外牆、鋼構、煙囪塗裝、混凝土圓頂等部位；圖案逐像素計算，沒有貼圖。

| 畫質 | 一般設施 | 煙囪等高大設施 |
| --- | --- | --- |
| 極致 | 9 km | 28 km |
| 高 | 8 km | 24 km |
| 中 | 6 km | 18 km |
| 低 | 4 km | 12 km |

全部設施合計約 8.2 萬三角面，近處另加細部 13.6 萬；分散在 38 處，畫面內同時最多約 1～2 處。

## 4. 重建

依序執行（`<infra>`、`<buildings>`、`<segments>` 為 Overture Maps 的 parquet）：

1. `python3 -I tools/world/build_power_plants_v01.py <infra> <buildings> <segments> public/world ground`：輸出廠區整平範圍 `tools/world/data/plant_ground_v01.json`。
2. `python3 -I tools/world/build_plant_ground_v01.py <v07 世界資料> public/world`：來源為 `build_dams_v01.py` 的輸出（git a9fe9f6）。
3. `python3 -I tools/world/build_power_sites_v02.py <infra> <buildings> public/world`
4. `python3 -I tools/world/build_power_plants_v01.py <infra> <buildings> <segments> public/world`
5. `python3 -I tools/world/build_port_yard_v03.py …`（參數見腳本開頭）

道路、水系或電力線改版時，第 3～5 步要重做。

第 2 步之後另有地表分類（`build_landcover_v01.py`，輸出 v09 分塊與 `world_layout_v17.json`，見 [landcover-r6v.md](landcover-r6v.md)），第 3 步起讀取的是 v17。地面高度與 v16 相同，只改分類時不必重做第 3～5 步。

從水壩步驟（`build_dams_v01.py`，輸出 `world_layout_v15.json` 與 v07 分塊）重新建置時，先移走 `public/world/world_layout_v17.json`：道路、離島道路與第 1 步會依序尋找 v17、v16、v15，第 2 步再產生 v16。

## 5. 檢查

- 單元測試新增 8 項（`src/scene/power/plants.test.ts`）：資料完整性、主要電廠的煙囪數量與高度、設施落在平台上、道路不穿過設施、設施不重疊、網格面向與尺寸。
- `bun run check`、`bun run perf:budget` 通過；煙霧測試由 PR 的 CI 執行。

## 6. 已知限制

- 沒有煙囪的水氣煙羽，也沒有煤場的堆取料機。
- 興達新燃氣機組的圖資只有一座廠房，其餘機組未製作。
- 主要城市市區內的焚化廠與麥寮工業區的製程設備沒有製作。
- 麥寮電廠的煙囪位置與數量為推估，需驗證。
- 尚未在 Mac 上檢視與量測。
