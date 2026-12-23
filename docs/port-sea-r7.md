# 第七輪第一批：高雄港貨櫃碼頭與海上船隊

這一批（2026-12-23）把港口與海上景物由程式拼出的方塊，換成以 Blender 製作、有貼圖與距離層級的模型。

- 高雄港改為三段連續碼頭（840、703、441 公尺），有起重機、門式機、堆場、拖車與停靠的貨櫃輪。
- 貨櫃輪、渡輪、漁船、離岸風機與燈塔全部換新，船隻加上水線白沫、船艏波與航跡。
- 四個模型檔合計約 9.3 MiB，靠近才下載，不增加首次載入。
- 港口鏡位的繪製呼叫與前一版相同，三角面由約 103 萬增為 134 萬。

圖為雲端容器軟體繪製，無後處理與多重取樣。上為前一版，下為這一批。起重機與船隻的位置隨配置改變，只比較外觀。

| 項目 | 圖 |
| --- | --- |
| 主航道東岸碼頭 | ![](previews/port_sea_r7/east_quay_before_after.jpg) |
| 第二港口內側碼頭 | ![](previews/port_sea_r7/south_quay_before_after.jpg) |
| 岸肩起重機 | ![](previews/port_sea_r7/crane_before_after.jpg) |
| 貨櫃輪 | ![](previews/port_sea_r7/container_ship_before_after.jpg) |
| 渡輪 | ![](previews/port_sea_r7/ferry_before_after.jpg) |
| 漁船 | ![](previews/port_sea_r7/fishing_boat_before_after.jpg) |
| 彰化風場 | ![](previews/port_sea_r7/wind_farm_before_after.jpg) |
| 堆場（上為白天、下為夜間） | ![](previews/port_sea_r7/yard_day_night.jpg) |

## 1. 模型

| 檔案 | 內容（LOD0／LOD1／LOD2 三角面） | 大小 |
| --- | --- | ---: |
| `port_crane.glb` | 岸肩起重機 21,252／9,144／3,047、小車 1,322／653／84、吊具 1,330／614／68 | 3.10 MiB |
| `port_props.glb` | 門式機 4,506／2,230／548、拖車 1,792／887／48、照明桿、繫船柱、防舷材、消波塊、貨櫃 4 款 | 1.06 MiB |
| `container_ship.glb` | 貨櫃輪 18,736／8,999／2,772（不含貨櫃） | 2.59 MiB |
| `sea_props.glb` | 渡輪 6,564、漁船 7,646、燈塔 1,972、風機塔架 888、轉子 1,160、三腳基座 1,434、單樁基座 1,246（LOD0） | 2.49 MiB |

- 每個檔案只有一種材質、一套圖集（底色、法線、ORM）。底色 4096²（港口小件 2048²），其餘 2048²。
- 消波塊 `PORT_Tetrapod` 已在檔案內，防波堤尚未擺放，留待後續批次。
- 貨櫃品牌（MERIDORA、ORCAVIA、BRISKEL、TAVORA）、船名與漁船編號皆為虛構；是否與現有商標重複需驗證。

### 1.1 製作與驗收方式

模型以「寫程式、產出、看圖、修正」的方式反覆製作。每一輪先訂出可以判定的目標，產出後由不知道新舊版本的獨立評審比較同一鏡位，再決定是否採用。

| 模型 | 輪數 | 盲測結果 | 採用版本 |
| --- | --- | --- | --- |
| 岸肩起重機 | 2 | 兩輪皆 4 勝 0 敗 | v003 |
| 貨櫃輪 | 1 | 4 勝 0 敗 | v002 |
| 海上套件 | 1 | 4 勝 0 敗 | v003（v002 的修正版） |
| 港口小件 | 第一版，未進行比較 | — | v001 |

海上套件 v003 修正兩個程式錯誤：漁船船艏截面前後對調造成破面，以及隱藏面移除誤刪前甲板。修正後以背面著色從十個角度檢查，漁船看到背面的像素最多由 3.14% 降為 0.26%。造型不變，因此沒有重做盲測。

### 1.2 尺寸依據

| 項目 | 採用值 | 依據 |
| --- | --- | --- |
| 起重機軌距、外伸、後伸 | 30、65、25 m | Konecranes 單箱梁型技術文件 |
| 起重機緩衝器間寬 | 27 m | Konecranes、Liebherr 技術文件 |
| 起重機總高 | 88.6 m | 兩家文件都沒有總高，依比例推算，需驗證 |
| 門式機跨距、吊高 | 23.6、18.2 m | Liebherr 門式起重機技術文件 |
| 40 呎高櫃 | 12.192×2.438×2.896 m | ISO 668 |
| 貨櫃輪 | 長 220 m、寬 32.2 m | 巴拿馬級船舶樣本 |
| 渡輪 | 長 120 m、寬 21 m | 高雄至澎湖客貨輪的公開尺度；外形與塗裝為原創 |
| 彰化風機 | 轉子 167 m、三腳套管式基座 | 大彰化風場公開資料 |
| 苗栗風機 | 轉子 154 m、單樁基座 | Formosa 1 二期機型名稱推得，需驗證 |
| 輪轂高 | 110 m | 查不到公開值，需驗證 |

來源：[Konecranes](https://www.konecranes.com/system/files/2024-04/7593_sts_monobox_technical_doc_v2.pdf)、[Liebherr 岸肩起重機](https://www-assets.liebherr.com/media/bu-media/lhbu-mcc/downloads-and-brochures/brochures/lcc/liebherr-sts-cranes-technical-description.pdf)、[Liebherr 門式起重機](https://www-assets.liebherr.com/media/bu-media/lhbu-mcc/downloads-and-brochures/brochures/lcc/liebherr-rtg-cranes-technical-description.pdf)、[ISO 668](https://en.wikipedia.org/wiki/ISO_668)、[貨櫃輪樣本](https://www.ports.org/files/PDFs/CONTAINER%20SHIP%20SAMPLING.pdf)、[大彰化風場](https://www.power-technology.com/projects/greater-changhua-offshore-wind-farms/)、[Formosa 1](https://www.power-technology.com/projects/formosa-1-offshore-wind-farm/)。

## 2. 高雄港碼頭

`src/scene/portLayout.ts` 決定碼頭線與場地範圍，房屋、樹木、道路都依它避讓。`src/scene/port/terminalPlan.ts` 決定場內配置。

- **碼頭線**：依遊戲地形的岸線擬合三段直線。本島水平為 0.5 倍，因此位置與長度是推估，不是實際船席。
- **淨空**：起重機比前一版高 14.6 m，距跑道延伸線的淨距由 650 m 增為 750 m（以 1:7 的轉接面坡度換算，需驗證）。
- **船席**：每 262 m 一席，停靠船只堆到 4 層，起重機吊具才不會撞到貨櫃。
- **堆場**：每區 6 列、最高 5 層，中間留車道與門式機跑道。貨櫃堆只產生露在外面的面，數千個貨櫃共用 8 種塗裝。
- **場地**：混凝土與瀝青、標線、起重機軌道、胎痕與夜間光斑都由著色器計算，沒有新增貼圖。
- **動態**：起重機小車約 100 秒往返一次。

## 3. 海上船隊

`src/scene/seaScenery.ts` 沿用原本的 88 艘船隻池。靠近時顯示精細模型，超出顯示距離或尚未下載時顯示簡化模型。

- **換色**：貨櫃輪船身 5 色、漁船 5 色、起重機 2 色，以實例顏色乘在原漆上，不增加貼圖。
- **水線白沫與航跡**（`port/shipWake.ts`）：依模型水線的實際輪廓畫出白沫、船艏波、兩側散波與船尾航跡，散波半角取克耳文尾跡的 19.5°。全部船隻一次繪製，黃昏與夜間會跟著變暗。停泊的漁船只有細水線。
- **航行避讓**（`port/shipCourse.ts`）：沿航向逐段檢查水深與人工岸線（防波堤、突堤、岸壁），受阻時改往最近的暢通航向，船艏以固定速率轉過去，轉向的圓弧也一併檢查；邊走邊轉不通時停船原地轉向。貨櫃輪距人工岸線至少 200 公尺，漁船 40 公尺，轉向速率為遊戲設定。
- **燈塔**（`lighthouseSites.ts`）：位置以細部地形離線挑選臨海、平緩的高處後固定，由單元測試檢查，院落外 20 m 內不蓋房屋。旗後原址的山丘不在地形資料內，改放在港口北側的岬角。靠近後改用細部地形的高度，塔基不浮空、不陷入地面。

## 4. 繪製與下載

- `port/kitBatch.ts`：每套圖集合併成一次繪製，依距離切換 LOD，逐實例剔除。批次原點跟著相機移動，避免世界座標過大造成抖動。
- `port/portKits.ts`：進入世界 6 秒後，相機接近時才下載各檔；下載失敗會重試 3 次。
- 夜間窗戶與燈面沒有獨立材質，由圖集的底色與粗糙度辨識後發光。

| 鏡位（1280×720、高畫質） | 前一版：呼叫／三角面 | 這一批：呼叫／三角面 |
| --- | ---: | ---: |
| 主航道東岸碼頭 | 368／1,026,472 | 367／1,335,097 |
| 85 大樓望向港口 | 119／895,726 | 119／996,614 |
| 第二港口空拍 | 128／866,709 | 129／1,087,797 |

設計書原訂港口鏡位在 120 萬面以下，東岸碼頭超出 11%。實際影響以 Mac 量測為準。

**顯示記憶體**：全部模型貼圖同時載入時估算為 490.5 MiB，占 512 MiB 上限的 96%。下一批大型模型要先提出延後載入或釋放方案。

## 5. 重新產生模型檔

原始檔存於原始檔庫，不在本 repo。匯出三個 LOD 後，依序執行：

```bash
# 設定檔中的 LOD 檔名相對於設定檔所在資料夾，先把匯出檔複製到同一處
node tools/assets/optimize/pack-lods.mjs tools/assets/port/port_crane.json port_crane_raw.glb
node tools/assets/optimize/optimize.mjs port_crane_raw.glb public/models/port_crane.glb
```

`pack-lods.mjs` 合併三級 LOD、共用一套圖集、換回實際尺寸，並讓 LOD1 不超過 50%、LOD2 不超過 15%。

## 6. 已知限制

- 防波堤與消波塊尚未擺放。
- 貨櫃輪船艏的導纜孔方盒略為突出，引水門顏色偏暗，煙囪護籠偏細。
- 起重機只有小車移動，吊具不升降，也不會真的裝卸貨櫃。
- Mac 上的 fps 與 P95 尚未量測。
