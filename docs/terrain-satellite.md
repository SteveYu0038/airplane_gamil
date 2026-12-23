# 地表寫實色彩（Q4，world_v07）

整合開發序列 P7 的 Q4：以 Sentinel-2 衛星合成影像取代台灣本島、金門、澎湖地形原本依地表分類的程序化配色。使用者於 2026-12-19 選定資料來源為 ESA WorldCover 2021 Sentinel-2 合成影像。

## 資料來源與授權

| 項目 | 內容 |
|---|---|
| 產品 | ESA WorldCover 2021 Sentinel-2 median L2A (RGBNIR) composite V2.0.0，10 m，取 RGB 波段（B04／B03／B02） |
| 取得方式 | 公開 S3 桶 `esa-worldcover-s2`（`rgbnir/2021/N<緯度>/…_S2RGBNIR.tif`，1°×1° COG），以 HTTP 範圍讀取金字塔層，2026-12-19 |
| 授權 | CC BY 4.0（GeoTIFF 中繼資料 `license` 欄位；ESA 網站條款需驗證） |
| 署名 | ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium |
| 修改 | 色調調整（黑點、白點、伽瑪、飽和度）並依遊戲投影重新取樣，屬修改後資料；署名已加入遊戲內「素材致謝」頁 |

## 產生

```
python3 -I tools/world/build_satellite_v01.py public/world [預覽資料夾]
```

需要 rasterio（GDAL）與 Pillow（WebP）。腳本讀 `world_layout_v06.json`，輸出 `world_layout_v07.json`（只加 `terrain.satellite` 與 `source.q4`，地形資料沿用）與 `public/world/sat/v01/`：

| 檔案 | 範圍 | 解析度（遊戲距離） | 大小 |
|---|---|---|---|
| `overview.webp` | 台灣本島分塊網格外框（120 × 200 km） | 100 m／像素（1200 × 2000） | 0.27 MiB，啟動時載入 |
| `t_<ix>_<iz>.webp` × 126 | 每個 10 km 分塊 | 約 9.8 m／像素（1024²） | 每張約 145 KB，合計約 17.4 MiB，相機 12 km 內才載入 |
| `region_kinmen.webp` | 金門區域網格 | 25 m／像素 | 0.27 MiB |
| `region_penghu.webp` | 澎湖區域網格 | 25 m／像素 | 0.11 MiB |

色調以中央山脈森林反射率中位數（R 295、G 468、B 267）對到遊戲原本森林配色（約 sRGB 0.17／0.33／0.17）推得黑點，白點 3000 避免城市與裸地過曝。無資料處（外海）填近海色。

## 顯示方式（`src/scene/terrainSatellite.ts`、`terrainStreamer.ts`）

- **混合權重**：地形頂點顏色改為 RGBA，A 為「程序化權重」。海面、沙灘為 1（用原本程序化配色），其餘為 0（用衛星影像）；機場用地（土地覆蓋的機場分類、場站 150 m 內、跑道地帶）為 −1，負的部分由著色器畫機場草皮（第五輪，見 [airfield-surface-r5.md](airfield-surface-r5.md)）。遊戲跑道與場站為 1:1，影像中的機場為地理 0.5 倍，因此場站一律不疊影像。
- **貼圖座標**：網格另寫 `uv1`（涵蓋範圍內的相對位置），貼圖 `channel = 1`；第一組 UV 仍給凹凸貼圖。
- **兩層影像**：遠景網格與尚無分塊影像的近景共用總覽影像；相機與分塊外框距離 12 km 內載入 1024² 分塊影像（以 `offset`／`repeat` 把總覽座標換成分塊座標，網格不必重建），16 km 外換回總覽並釋放貼圖。同時約 6～9 張，顯示記憶體約 35～50 MB（每張含 mipmap 約 5.6 MB）。
- **解碼**：支援 `createImageBitmap` 時以 `ImageBitmapLoader` 在背景執行緒解碼。
- **畫質分級介面**：`IslandWorldBundle.setSatelliteRange({ loadM, releaseM, tiles })`（轉呼叫 `TerrainStreamer.setSatelliteRange`）調整分塊影像的載入／釋放距離與開關，預設 12／16 km（高畫質）。資源預算串暫定：極致 16／20 km、高 12／16、中 8／11、低 `tiles: false`（只用總覽），之後由 `FlightEngine.setQuality` 依畫質呼叫。釋放距離至少比載入距離大 1 km，避免來回載入。
- **各向異性過濾與 mipmap**：影像建立後以 `loaders/gltf.ts` 的 `trackTexture()` 登記，依畫質套用各向異性過濾（高 8×、極致 16×），釋放時 `dispose()` 自動取消登記；mipmap 保留。
- **備援**：影像載入失敗或資料版本沒有 `terrain.satellite` 時，材質沒有貼圖，畫面與 Q4 之前相同。虛構主題島沒有影像，維持程序化配色。

## 驗證

- 單元測試 `src/sim/terrainSatellite.test.ts`：總覽範圍等於分塊網格外框、分塊影像都對應有地形的分塊且為 1024²、單張平均小於 256 KiB、金門與澎湖影像範圍與區域網格一致、署名字串。
- 煙霧測試：致謝頁出現 Sentinel 署名（第 7 項）；總覽影像與出發機場附近的分塊影像已載入（13d）。
- 截圖：`docs/previews/world_v07/`（台北盆地、中央山脈、金門；`mountain_nomap.jpg` 為同視角程序化配色對照；`overview.jpg` 為總覽影像）。雲端容器為軟體繪製，色調與亮度以實機為準（G5／H3 調校）。

## 已知限制

- 影像為 2021 年中位數合成，山區陰影與向陽面已含在影像中，與遊戲光照疊加後部分山脊偏亮。
- 低空（約 500 m 以下）近看仍可見像素模糊；後續可加細節紋理或提高近景解析度（需另評估檔案大小）。
- 影像的城市為地理 0.5 倍，與 1:1 的城市建物並非逐棟對齊。
