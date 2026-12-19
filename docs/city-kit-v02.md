# 城市建築套件 city_kit v02（P7-Q3）

## 1. 要點

- 套件由 `tools/blender/build_city_kit_v02.py` 程序化產生（v01 腳本 `build_city_kit.py` 保留不動），輸出 `public/models/city_kit.glb`（壓縮後 0.99 MiB，原始 1.58 MiB）。
- 圖集由 1024²（每格 128 px）提高為 2048²（每格 256 px），8 × 8 格，單一材質（底色＋夜間窗光）。
- 立面從純貼圖改為**實體凹凸**：冷氣室外機、外凸鐵窗、陽台樓板與欄杆、一樓雨遮、直立招牌（夜間發光）、女兒牆、頂樓鐵皮加蓋與不鏽鋼水塔。
- v01 的 9 個元件名稱不變並同步提升細節；新增 7 個元件。每棟三角面 78～5,380，皆在資源預算 v2 C 級每棟 8,000 以內。
- 近景選型依**地區風格**分流：北部與中部（north）、嘉義以南（south，遊戲 z > 80 km）、金門與澎湖等離島（island）。
- 一併修正 P3 壓縮管線之後就存在的錯誤：近景合併時直接複製量化後的 UV（uint16）與法線（int8）原始整數，造成建築貼圖錯亂成黑白三角格；改用 `attrToFloat()` 還原。

## 2. 元件與三角面

| 元件 | 三角面 | 外框尺寸 m（X × Y × Z，含凸出物） |
|---|---:|---|
| `TW_Apartment_5F_A` | 1,346 | 18.4 × 15.4 × 21.4 |
| `TW_Apartment_6F_B` | 1,662 | 20.1 × 16.1 × 24.6 |
| `TW_Apartment_4F_C` | 520 | 17.4 × 14.4 × 18.2 |
| `TW_Townhouse_Row` | 1,402 | 24.0 × 16.4 × 18.8 |
| `TW_Arcade_Row` | 644 | 24.8 × 14.8 × 18.8 |
| `TW_Residential_20F` | 5,380 | 32.1 × 24.1 × 68.5 |
| `TW_Office_28F` | 1,864 | 32.0 × 32.0 × 111.4 |
| `TW_Apartment_8F_D` | 1,914 | 24.4 × 18.4 × 31.8 |
| `TW_Huasha_12F` | 2,354 | 28.4 × 20.4 × 43.0 |
| `TW_South_Townhouse_Row` | 1,274 | 24.0 × 16.4 × 18.8 |
| `TW_South_Arcade_Row` | 424 | 24.8 × 14.8 × 15.6 |
| `TW_Baroque_Row` | 360 | 24.6 × 16.6 × 12.8 |
| `TW_Factory_Metal` | 78 | 29.0 × 26.5 × 12.5 |
| `TW_Sanheyuan` | 160 | 27.2 × 27.6 × 5.9 |
| `TW_Temple` | 210 | 34.0 × 52.2 × 15.8 |
| `TW_School` | 1,200 | 120.0 × 142.3 × 14.1 |

新增元件：`TW_Apartment_8F_D`、`TW_Huasha_12F`（華廈）、`TW_South_Townhouse_Row`、`TW_South_Arcade_Row`、`TW_Baroque_Row`（洗石子山牆、拱窗；風格化呈現，不複製特定老街建築）、`TW_Factory_Metal`、`TW_Sanheyuan`。

## 3. 選型規則（`pickKitName`，`src/scene/cityDetail.ts`）

| 條件 | 元件 |
|---|---|
| 高樓 ≥ 95 m | 辦公大樓 28F |
| 高樓 < 55 m | 華廈 12F |
| 其餘高樓 | 住宅大樓 20F |
| 低樓、基地 ≥ 22 × 20 m、≤ 3 層，約 18% | 北部：鐵皮工廠；南部與離島：三合院或鐵皮工廠 |
| 7～8 層 | 華廈 8F |
| 6 層／5 層 | 公寓 6F／5F（南部與離島 5 層一半改南部透天） |
| 2～4 層 | 依地區風格的 7 項清單（北部以公寓、透天、騎樓為主；南部與離島以南部透天、南部騎樓、巴洛克街屋為主） |

- 以建築位置做穩定雜湊，同一棟每次選到同一元件。
- 套件缺少 v02 新元件時退回 v01 元件（測試 `src/scene/cityKit.test.ts` 驗證）。
- 地區風格的劃分（嘉義以南的建築以磚紅、土黃磁磚與鐵捲門較多等）依一般印象，**需驗證**。

## 4. 效能（容器軟體繪製，僅供參考）

| 視點（相機離地約 40～70 m） | v01 三角面 | v02 三角面 | 繪製呼叫 |
|---|---:|---:|---:|
| 台北盆地市區 | 1,156,095 | 2,023,651 | 282（不變） |
| 台南市區 | — | 1,850,890 | 644 |
| 高雄市區 | — | 2,073,067 | 521 |
| 金城 | — | 1,051,064 | 175 |

- 繪製呼叫不變（每 1 km 分格仍合併為一個網格）；三角面約增加 0.9 M，集中於相機 1.6 km 內的近景分格。
- 實機幀率待 G5 在使用者 Mac 上依畫質分級量測；如需降載，可由畫質設定縮小近景距離（`NEAR`／`FAR`），不需改動套件。

## 5. 重新產生

```
python3 -I tools/blender/build_city_kit_v02.py -- <輸出.blend> <未壓縮.glb> <貼圖資料夾> <報告.json>
node tools/assets/optimize/optimize.mjs <未壓縮.glb> public/models/city_kit.glb
```

需要 `bpy` 模組（Blender 5.x）與 `basisu`（環境變數 `BASISU`）。

## 6. 預覽

- `docs/previews/city_kit_v02/kit_a.jpg`、`kit_b.jpg`：套件預覽（Cycles）。
- `taipei.jpg`、`tainan.jpg`、`kaohsiung.jpg`、`kinmen.jpg`：遊戲內近景。
- `taipei_before_fix.jpg`：修正量化屬性前的錯誤畫面（對照用）。
