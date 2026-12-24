# 遊戲資產管理規範

> 版本：1.3（2026-11-29 建立；2026-12-13 依專案實況修訂，修訂內容見第 12 節）
> 適用範圍：本專案所有 3D 物件（客機、機場、地標、城市建築）由 Blender 原始檔到遊戲內 GLB 的完整流程，以及世界地形資料檔（`public/world/`）。
> 相關文件：[資產清單](asset-inventory.md)、資產批次 PR 範本（`.github/pull_request_template.md`）、統計工具 `tools/assets/glb-stats.mjs`

---

## 要點

1. **原始檔與遊戲資產分離**：Blender 原始檔（`.blend`、未壓縮貼圖）存放在不公開的本機「原始檔庫」；儲存庫只收匯出後的 GLB、世界資料與匯出／綁定程式。
2. **公開與本機分離**：本文件與資產清單只記錄與儲存庫相關的規則、檔名與版本；原始檔庫的資料夾配置、檔案位置與整理紀錄只寫在原始檔庫內部的說明文件，不推上儲存庫。
3. **命名固定、版本只增不覆蓋**：原始檔 `<檔名前綴>_v<NN>.blend`；遊戲內 GLB 檔名固定為 `<資產代碼>.glb`，版本記錄在資產清單與 PR。世界資料檔例外：檔名帶版本號，內容變更必須升版，不得原地修改（第 3.2、4 節）。
4. **每批次一個 PR**：一個物件（或一組相關物件）的一次迭代＝一個 PR，可含讓資產可驗收所需的載入與綁定程式；PR 內附前後數據與截圖，合併 `main` 後 Cloudflare 自動部署。
5. **資產清單是進度唯一依據**：每個 PR 必須同步更新 [資產清單](asset-inventory.md) 的版本、狀態、面數與檔案大小（以 `npm run assets:stats` 實測）。

---

## 1. 基本原則

| 原則 | 說明 |
| --- | --- |
| 單一事實來源 | 命名、版本、技術規格與資產狀態以儲存庫 `docs/` 為準；原始檔庫的內部說明只記錄本機配置，並引用本文件，避免兩邊規則分歧。產生資產的腳本與配置資料以儲存庫 `tools/` 為準。 |
| 公開範圍 | 儲存庫為公開狀態，文件不寫本機路徑、本機資料夾結構、本機檔案清單或整理紀錄；只用檔名與版本號對應原始檔（例：`Airbus_A320neo_v10.blend`）。 |
| 原始檔不進儲存庫 | `.blend` 與 PNG 原始貼圖體積大、無法比對差異，留在原始檔庫以版本號管理；儲存庫只保留遊戲實際載入的 GLB 與世界資料。 |
| 可回溯 | 每個整合到遊戲的 GLB，都能從資產清單追溯到對應的 `.blend` 版本與 Git commit。 |
| 不破壞既有綁定 | 遊戲程式依「物件名稱」綁定可動件與參考點，改名等同改介面，必須在 PR 中明列。 |

---

## 2. 資料夾結構

### 2.1 原始檔庫（本機，不公開）

| 規則 | 說明 |
| --- | --- |
| 一物件一資料夾 | 每個物件分為工作檔（`.blend`）、原始貼圖、版本化匯出、參考資料四類存放；實際資料夾配置記在原始檔庫內部說明。 |
| 相對路徑 | Blender 內使用相對路徑（「檔案 › 外部資料 › 將路徑設為相對」），搬移資料夾後貼圖不會遺失。 |
| 貼圖版本 | 某版本更動貼圖時，新貼圖另存於 `textures/v<NN>/`；`textures/` 根目錄視為 v01，不搬移（避免舊版 `.blend` 路徑失效）。客機匯出腳本的限制見第 6 節。 |
| 腳本單一來源 | 產生資產的腳本與配置資料以儲存庫為準（`tools/blender/`、`tools/blender/data/`、`tools/world/`）；原始檔庫不再新增腳本副本，`.blend` 對應的腳本版本記在資產清單（PR 編號）。 |
| 版本化匯出 | 每次整合的 GLB 或世界資料，以帶版本號的檔名另存於原始檔庫，作為回溯依據。 |
| 不刪除 | 整理一律搬移或封存，不刪除檔案。 |

### 2.2 儲存庫（遊戲資產與工具）

```
airplane_gamil/
├── public/models/<資產代碼>.glb     ← 遊戲執行時載入（Vite 原樣複製到 dist/）
├── public/world/<資料名>_v<NN>.*   ← 世界資料（高度圖、地表分類、world_layout），檔名帶版本
├── src/scene/<資產>Model.ts        ← 綁定程式（例：airbusModel.ts）
├── tools/blender/                  ← headless 匯出／建模腳本（export_<資產>_glb.py、build_<資產>.py）與 data/ 配置資料
├── tools/world/                    ← 世界資料產生腳本（build_world_vNN.py、build_region_<區域>_vNN.py）
├── tools/assets/glb-stats.mjs      ← GLB 面數／大小／貼圖統計
└── docs/
    ├── asset-pipeline.md           ← 本規範
    └── asset-inventory.md          ← 資產清單
```

- GLB 放在 `public/models/` 而非 `src/`：Vite 會將 `public/` 內容原樣輸出，程式以 `${import.meta.env.BASE_URL}models/…` 取用（現行 `src/scene/airbusModel.ts` 即採此方式）。

---

## 3. 資產代碼與命名規則

### 3.1 資產代碼對照

| 物件 | 資產代碼（GLB／資料檔名） | `.blend` 檔名前綴 | Blender 物件前綴 |
| --- | --- | --- | --- |
| A320neo | `airbus_a320neo` | `Airbus_A320neo` | `Airbus_` |
| A350-1000 | `airbus_a350_1000` | `Airbus_A350_1000` | `SLX_` |
| 機場套件 | `airport_kit` | `AirportKit` | `APT_`；場站根節點 `APT_Site_<機場代碼>` |
| 停放客機 | `parked_aircraft` | `ApronFleet` | `ACFT_N_LOD<n>`、`ACFT_W_LOD<n>`；材質 `M_ACFT_*`、貼圖 `T_ACFT_*` |
| 地勤設備 | `gse_kit` | `GseKit` | `GSE_<種類>_LOD<n>`；材質 `M_GSE_*`、貼圖 `T_GSE_*` |
| 台北101 | `landmark_taipei_101` | `Taipei101` | `LM_101_`、`Landmark_` |
| 各地特色建築（分區套件） | `landmarks_base`（共用材質與貼圖）、`landmarks_<分區>`（遠景檔）、`landmarks_<分區>_near`（近景檔）；分區：`north`、`central`、`south`、`kaohsiung`、`island` | `Landmarks<分區>`（`LandmarksNorth`；其餘四區合併為 `LandmarksSouth`） | `LM_<代號>`、`LM_<代號>_LOD0`／`_LOD1`；轉動零件 `_Wheel`；材質 `M_LMK_*`、貼圖 `T_LMK_*` |
| 主題島建築套件 | `island_kit` | `IslandKit` | `ISL_<主題>_`（主題代碼見 `docs/island-kit.md`） |
| 城市建築 | `city_kit` | `CityKit` | `TW_` |
| 浮光群島（虛構奇幻區域） | `sky_isles` | `SkyIsles` | `SKY_<名稱>_LOD<n>`；擺放資料 `SKY_Place_<名稱>`；材質 `SKY_*` |
| 岸肩起重機 | `port_crane` | `PortCrane` | `PORT_Crane_LOD<n>`、可動件 `PORT_CraneTrolley_LOD<n>`、`PORT_CraneSpreader_LOD<n>`；材質 `M_PORT_Crane` |
| 港口小件 | `port_props` | `PortProps` | `PORT_<名稱>_LOD<n>`、貨櫃 `PORT_Container<0-3>`；材質 `M_PORT_Props` |
| 貨櫃輪 | `container_ship` | `ContainerShip` | `SEA_ContainerShip_LOD<n>`；材質 `M_SEA_ContainerShip` |
| 海上套件（渡輪、漁船、燈塔、風機） | `sea_props` | `SeaProps` | `SEA_<名稱>_LOD<n>`；材質 `M_SEA_Props` |
| 山區與海崖岩石 | `cliff_kit` | `CliffKit` | `NAT_<名稱>_LOD<n>`；材質 `M_NAT_Rock`（遊戲以地形的岩壁著色取代） |
| 世界地形 | `world`（北台灣：`world_<類型>_v<NN>`）、`region_<區域>`（例：`region_kinmen_<類型>_v<NN>`） | 無（Python 產生） | — |
| （封存）機場跑道、機場航廈 | `airport_runway`、`airport_terminal` | `APT_Runway`、`APT_Terminal` | 由 `airport_kit` 取代，代碼保留不再使用 |

- `.blend` 前綴**首次使用即固定**，不回頭改名（改名會破壞 Git 歷史對照與原始檔的相對路徑）。新物件建議採 `<類別>_<名稱>` 或既有的 PascalCase 形式，擇一後登錄本表。
- 資產清單中的 `airport_main`／`airport_songshan`／`airport_hualien`／`airport_kinmen`／`airport_kaohsiung`／`airport_penghu` 為 `airport_kit` 內的場站子資產，共用同一 GLB。
- 原代碼 `city_buildings` 自 v1.1 起改為實際檔名 `city_kit`。

新增物件時，先在本表與資產清單新增一列，再於原始檔庫建立物件資料夾。

### 3.2 檔案命名

| 類型 | 格式 | 範例 |
| --- | --- | --- |
| Blender 原始檔 | `<前綴>_v<NN>[_<後綴>].blend` | `Airbus_A320neo_v10.blend`、`APT_Terminal_v03_high.blend` |
| 原始貼圖 | `T_<簡稱>_<部位>_<貼圖類型>.png` | `T_Airbus_Ext_BaseColor.png` |
| 版本化匯出 | `<資產代碼>_v<NN>.glb`（存於原始檔庫） | `airbus_a320neo_v10.glb` |
| 遊戲內 GLB | `<資產代碼>.glb`（存於 `public/models/`） | `airbus_a320neo.glb` |
| 世界資料 | `<資料名>_v<NN>.<bin|json>`（存於 `public/world/`；版本化存檔另存原始檔庫） | `world_layout_v02.json`、`region_kinmen_height_v01.bin` |
| 原始貼圖版本 | `textures/v<NN>/T_…png` | `textures/v03/T_APT_Apron_BaseColor.png` |

- 版本號固定兩位數（`v01`–`v99`）；檔名只用英數字與底線，避免中文造成網址與跨平台問題（資料夾名稱可用中文）。
- 允許的後綴：`_high`（烘焙用高模）、`_low`（減面版）。比較方案時可暫用 `_A`／`_B` 分支（例：`Airbus_A320neo_B_v09`），**選定後回歸主線並接續下一個版本號**。
- 貼圖類型固定為 `BaseColor`、`Normal`、`ORM`（R＝AO、G＝Roughness、B＝Metallic，符合 glTF 2.0 規格）、`Emission`。

### 3.3 Blender 物件命名（綁定介面）

| 前綴／後綴 | 用途 | 匯出時處理 |
| --- | --- | --- |
| `<物件前綴>*` | 可見網格 | 匯出 |
| `*_Hinge` | 操縱面、桿件旋轉軸（原點在鉸鏈線、本地 X 為轉軸） | 匯出，程式設定 `rotation.x` |
| `*_Axle`、`*_Pivot` | 輪軸自轉、轉向與收放樞軸 | 匯出 |
| `Ref_*` | 參考點（Empty），提供物理與鏡頭幾何 | 匯出，程式讀取位置 |
| `FX_*` | 燈光、特效掛點（Empty） | 匯出，程式掛載光源 |
| `Collider_<類別>_<代碼>_<物件>` | **可見網格，同時作為碰撞體**（與 `world_layout` 的 `collider_naming` 一致，例：`Collider_APT_songshan_T1`、`Collider_LM_101`） | 匯出 |
| `Hull_*` | 純碰撞凸包（不繪製，extras `collider = true`） | 匯出時移除 |
| `*_LOD0/1/2` | 細節層級（大型場景物件適用） | 匯出 |

- **客機現行綁定規格維持不變**：操縱面 `Airbus_Aileron/Elevator/Rudder/Flap/Spoiler/Slat_*`、輪子 `Airbus_*Wheel_*` 與 `_Axle`、座艙可動件與螢幕平面等命名，以專案既有綁定規格與 `src/scene/airbusModel.ts` 為準；任何改名需在 PR 標示「綁定介面變更」。
- 材質命名：`M_<簡稱>_<名稱>`（例：`M_Airbus_Exterior`、`M_Cockpit_Glass`）。
- 自訂屬性（extras）用小寫蛇形命名並帶單位，例：`radius_m`、`travel_min_deg`、`deploy_translate_local_m`。

---

## 4. 版本管理

| 項目 | 規則 |
| --- | --- |
| 何時升版 | 每次「交付整合」或「重大結構變更」（改拓樸、改命名、重新烘焙）就另存新版本；日常存檔可沿用同一版。 |
| 不覆蓋 | 已整合進遊戲的版本視為凍結，後續修改一律另存新號。 |
| 版本對應 | 資產清單記錄「`.blend` 版本 ↔ GLB 版本 ↔ Git commit／PR」三者對應。 |
| GLB 檔名固定 | 遊戲內 GLB 不帶版本號，程式不需隨版本修改；歷史由 Git 保留。Cloudflare 靜態資源預設回應 `Cache-Control: public, max-age=0, must-revalidate` 並附 `ETag`，瀏覽器每次都會向伺服器確認，固定檔名不會讀到舊檔。 |
| 世界資料升版 | `public/world/` 檔案內容變更（含 `world_layout`）一律另存新版本號並同步更新程式中的檔名常數，不得原地修改。已發生的原地修改（PR #22 修改 `world_layout_v02.json`）不追溯，下一次變更改用 `world_layout_v03.json`。 |
| 封存 | 不再使用的舊版本在原始檔庫內移入封存區，不刪除。 |

---

## 5. 建模與技術規格

### 5.1 座標與單位

| 項目 | Blender | 遊戲（Three.js） |
| --- | --- | --- |
| 單位 | 1 單位＝1 m | 1 單位＝1 m |
| 上方 | +Z | +Y（匯出時 `export_yup=True` 轉換） |
| 客機機頭 | +Y | −Z |
| 原點 | 客機：地面接觸面；場景物件：見下表 | — |

| 物件 | 原點與方位約定（建議） |
| --- | --- |
| 機場跑道 | 原點＝跑道中心點、跑道面高度；跑道長軸沿 Blender ±Y。遊戲內對應 `RUNWAY_CONFIG`（中心 x 0、z 1,380，標高 8.0 m，長 3,000 m、寬 45 m）。 |
| 機場航廈 | 原點＝航廈地面中心；空橋停機位以 `Ref_Gate_<NN>` 標示。 |
| 城市建築 | 每棟建築原點＝地面中心，方便程式以實例化（InstancedMesh）大量擺放。 |
| 地標套件 | `LM_<代號>` 原點＝世界資料 `landmarks[].x/z`，地面高度 0（橋梁為海平面）；模型已含實際方位，北＝Blender +Y。 |
| 機場套件場站 | `APT_Site_<機場代碼>` 原點＝該機場在遊戲中的群組原點（`Airport_<機場代碼>`，放在 (0,0,0)）。v07 起主機場以外的場站各自輸出 `airport_<機場代碼>.glb`，不含貼圖，材質名稱須存在於 `airport_kit.glb` 的 `APT_Materials`；近景細部以 `_Near_` 命名。 |

### 5.2 效能預算（2026-12-19 預算 v2 提高；CI 自動檢查）

預算數值以 `tools/perf/budget.json` 為準，建置後由 `npm run perf:budget`（`tools/perf/check-budget.mjs`）檢查，CI 超標即失敗；修改預算須在 PR 說明理由。完整評估、畫質分級與下一步見 [`docs/perf-budget.md`](perf-budget.md)。

| 分級 | 資產 | 三角面上限 | 貼圖 |
| --- | --- | --- | --- |
| A | 客機（A320neo、A350-1000） | 外觀 300,000；座艙 200,000（以物件名稱含 `_Cockpit_` 區分）；單檔 ≤ 16 MiB | 最大 4096²（KTX2）；需要更高密度時分件多組 4096² |
| B | 機場套件（每座機場場站，依 `APT_<機場代碼>_` 分組；共用套件另計）、地標 LOD0、主題島（每主題；單件 ≤ 16,000） | 每組 120,000；單檔 ≤ 8 MiB | 512²–4096² |
| C | 城市建築（每棟） | 8,000（LOD0）；單檔 ≤ 4 MiB | 共用圖集 |

- 另檢查：部署單檔、首包 JS、首次載入資源總量（附加區域另列小計）、貼圖顯示記憶體估算（每模型 192 MiB、全部 512 MiB）；使用率 ≥ 85% 標示「注意」。
- **硬性上限**：單一檔案不得超過 25 MiB（Cloudflare Workers 靜態資源單檔上限）。
- 現況參考：`airbus_a320neo.glb` 為 57,318 三角面、4.60 MiB（2026-12-19 `npm run perf:budget` 實測）。
- 顯示記憶體：KTX2 進入 GPU 後維持壓縮格式，一張 4096² 以 8 bpp 計含 mipmap 約 21 MiB（未壓縮 RGBA 約 85 MiB）；CI 依此估算每模型與全部貼圖的顯示記憶體。

### 5.3 材質

- 一律使用 Principled BSDF 並可對應 glTF PBR（金屬度／粗糙度工作流程）。
- 程序化節點（雜訊、AO 節點等）無法匯出，必須**烘焙成貼圖**；未烘焙者匯出腳本會改設為代表色。
- 色彩空間：`BaseColor`、`Emission` 為 sRGB；`Normal`、`ORM` 為 Non-Color。

---

## 6. 匯出規範

| 項目 | 設定 |
| --- | --- |
| 格式 | GLB（單一二進位檔） |
| 軸向 | Y 軸朝上（`export_yup=True`） |
| 修改器 | 套用（`export_apply=True`） |
| 自訂屬性 | 保留（`export_extras=True`） |
| 貼圖格式 | Blender 匯出時 WebP，品質 85（`EXT_texture_webp`）；放進遊戲前再經第 6.1 節壓縮為 KTX2 |
| 不匯出 | 攝影機、燈光、動畫、`Hull_*`（`Collider_*` 為可見網格，須匯出） |

> 相容性：客機匯出腳本 `tools/blender/export_airbus_glb.py` 沿用 v1.0 規則，仍會移除 `Collider_*`，且只在兩個 `textures/` 根目錄依檔名比對貼圖。A320neo 原始檔內的碰撞凸包沿用舊名、貼圖全在根目錄，現階段結果正確；A320neo 改用 `Hull_*` 或 `textures/v<NN>/` 之前，須先更新該腳本（改為只移除 `Hull_*`、優先解析貼圖的相對路徑）。機場、地標、城市由 `build_*.py` 直接建模匯出，不經此腳本。

**執行方式**：匯出由 Claude 在雲端容器以 headless `bpy`（版本需與模型檔相同）執行：

1. 從原始檔庫讀取指定版本的 `.blend` 與 `textures/`。
2. 執行 `tools/blender/export_<資產>_glb.py <輸入.blend> <輸出.glb>`（只讀取，不回存 `.blend`）。
3. 依第 6.1 節壓縮為遊戲用 GLB，放到 `public/models/<資產代碼>.glb`。
4. 以 `npm run assets:stats -- public/models/<資產代碼>.glb` 產生數據。
5. 將帶版本號的**未壓縮** GLB（或世界資料檔、預覽圖）與新版 `.blend` 回存到原始檔庫；壓縮版只放儲存庫。

### 6.1 遊戲用壓縮（P3 起，2026-12-13）

| 項目 | 設定 |
| --- | --- |
| 工具 | `tools/assets/optimize/optimize.mjs`（獨立 `package.json`，不進遊戲相依）；貼圖編碼需 Basis Universal `basisu` 執行檔（環境變數 `BASISU`） |
| 幾何 | `EXT_meshopt_compression`；只量化 NORMAL／TANGENT／TEXCOORD／COLOR，**不量化 POSITION**（量化位置會改寫節點 TRS，使程式驅動的舵面、起落架樞軸偏移） |
| 貼圖 | `KHR_texture_basisu`（KTX2，ETC1S，品質 160，含 mipmap）；BaseColor／Emission 為 sRGB，ORM 為線性，Normal 加 `-normal_map`；解析度不縮（上限 4096²） |
| 輸入 | 只接受 Blender 匯出的未壓縮 GLB；已壓縮檔會被拒絕，避免重複壓縮累積失真 |
| 遊戲端 | `src/scene/loaders/gltf.ts` 的 `createGltfLoader()` 掛好 MeshoptDecoder 與 KTX2Loader；新增載入點一律使用此函式 |

用法：`node tools/assets/optimize/optimize.mjs <未壓縮.glb> public/models/<資產代碼>.glb`。塗裝這類大塊異色斜向交界的貼圖，可用 `--fine <名稱規則>` 改為 UASTC、`--half <名稱規則>` 縮為一半邊長（見 `docs/a350-f71.md`）。

> 取捨：ETC1S 下載量與 WebP 相近（A320neo 4 張 4096² 由 2.9 MiB 增為 3.5 MiB），但在 GPU 上維持壓縮格式，視訊記憶體約由 360 MB 降到約 45–90 MB（依 GPU 支援的轉碼格式，估算值需於 G2 檢核點在實機驗證）。

---

## 7. 綁定規範

1. 每個需要程式控制的資產，對應一支綁定程式 `src/scene/<資產>Model.ts`，**只依物件名稱查找**，不依索引或順序。
2. 綁定程式找不到必要物件時應記錄警告並退回預設行為，不得讓遊戲當掉。
3. 可動件角度定義（正負方向、行程）寫在 extras，並與綁定程式的註解一致；改定義需同步更新測試。
4. 物理用幾何（重心、輪位、推力點、機尾觸地點）一律讀取 `Ref_*`，不在程式內寫死數值。
5. 場景物件（跑道、航廈、城市）初期以靜態網格匯入，取代目前程式生成的對應部分（`src/scene/terrainMesh.ts`、`src/scene/urbanCity.ts`）；跑道燈、號誌等大量重複物件以 `FX_*` 或程式實例化產生。

---

## 8. 批次與 PR 流程

### 8.1 批次定義

- 一個批次＝一個物件的一次版本迭代，或一組必須一起驗收的相關物件（例：航廈＋空橋）。
- 資產或世界 PR **可以包含**讓該資產在遊戲中可驗收所需的載入、綁定程式與測試。
- 不混入無關的程式重構；物理調整與新玩法（例：任務）建議另開 PR。若必須合併送審，標題以主體前綴命名，內文分段列出資產與程式變更。

### 8.2 流程

| 步驟 | 負責 | 產出 |
| --- | --- | --- |
| 1. 建模／修改 | 老魚（Blender） | `<前綴>_v<NN>.blend`（存於原始檔庫） |
| 2. 通知 | 老魚 | 在專案中告知檔名與本次重點 |
| 3. 匯出與統計 | Claude | GLB、面數／大小數據、版本化匯出回存原始檔庫 |
| 4. 綁定與測試 | Claude | 綁定程式更新、`npm run lint`、物理測試、`npm run build` |
| 5. 開 PR | Claude | 依 PR 範本附數據表與截圖，資產清單同步更新（狀態直接標「已整合」並註明 PR 編號，隨合併生效） |
| 5a. 同步原始檔庫 | Claude | `.blend`、版本化匯出、預覽圖存回原始檔庫並核對雜湊值 |
| 6. 預覽驗收 | 老魚 | 於 Cloudflare 預覽網址實際試飛 |
| 7. 合併 | 老魚 | 合併 `main` 後自動部署至 https://airplane-gamil.steveyu1127.workers.dev/ |

### 8.3 PR 命名與內容

- 標題前綴：`[資產]`、`[世界]`、`[文件]`、`[功能]`、`[修正]`。資產批次格式為 `[資產] <物件> v<NN>：<一句摘要>`，例：`[資產] A320neo v10：新增客艙窗戶貼圖`；世界資料為 `[世界] <區域或資料> v<NN>：<一句摘要>`。
- 內容依 `.github/pull_request_template.md`：變更摘要、來源 `.blend` 版本、前後數據（三角面、GLB 大小、貼圖）、綁定介面是否變更、截圖、測試結果。

### 8.4 大型檔案策略

- 現階段**不使用 Git LFS**：目前 GLB 為 4.68 MiB，遠低於 GitHub 單檔 50 MiB 警告值與 100 MiB 拒收值；且 Cloudflare Workers Builds 文件未說明支援 Git LFS（需驗證），使用 LFS 可能導致部署時取得的是指標檔而非模型。
- 若單一 GLB 接近 25 MiB，優先拆檔（例：城市分區、LOD 分檔）或壓縮貼圖；確有需要再評估 Cloudflare R2 存放大型資產。

---

## 8.5 跨工作串協作規範（開發重點，2026-11-29 使用者要求）

> 使用者原則：「任何修正請跟遊戲城市工作串互相配合，避免衝突或設計不一致」。本節適用所有工作串。

| 規則 | 說明 |
| --- | --- |
| 檔案負責人 | 地形、視距、雲層、城市、機場場景（`src/sim/terrainData.ts`、`src/scene/terrainMesh.ts`、`terrainStreamer.ts`、`secondaryAirports.ts`、`urbanCity.ts`、`taiwanCities.ts`、`environmentRig.ts`、`public/world/`）由「世界／資產」工作串負責；`FlightEngine.ts`、`cameraRig.ts`、`src/audio/`、`src/game/`、`App.tsx`、`docs/audio.md`（音訊規範）由「遊戲全面優化」工作串負責。 |
| 改動前先告知 | 要修改對方負責的檔案，先經協調者通知並取得同意；同意後在 PR 中註明。 |
| 介面只增不改 | 對外匯出（`sampleTerrainHeight`、`sampleTerrainSlope`、`isOnRunway`、`WORLD_CONFIG`、`RUNWAY_CONFIG`、`getAirports`、`getWorldLayout`、`VIEW_CONFIG`）只新增欄位與函式；改名或改行為等同改介面，必須先協調。 |
| 單一事實來源 | 機場、地標、環境音區域、碰撞體命名只在 `public/world/world_layout_vNN.json` 定義；遊戲端讀取，不另行定義。 |
| PR 必列影響範圍 | 每個 PR 列出改動的檔案、新增或變更的介面、需要對方配合的事項。 |
| 合併順序 | 有重疊檔案時，後合併的一方在最新 `main` 上 rebase 並解衝突，不得覆蓋對方已合併的改動。 |
| 設計一致 | 座標慣例（+X 東、−Z 北、+Y 上、公尺）、命名規則（第 3.3 節與 world_layout 的 `collider_naming`）、效能預算（第 5.2 節）全體共用。 |

## 9. 驗收檢查表

- [ ] `.blend` 已另存新版本，貼圖使用相對路徑
- [ ] 物件、材質、貼圖命名符合第 3 章
- [ ] 程序化材質已烘焙
- [ ] 三角面、GLB 大小在第 5.2 節預算內（超出需於 PR 說明）
- [ ] 必要的 `Ref_*`、`_Hinge`、`FX_*` 齊全，綁定程式無警告
- [ ] `npm run lint`、物理測試、`npm run build` 通過
- [ ] 資產清單已更新版本、狀態、面數、大小；「最後整合」欄寫 `日期（PR #編號）`
- [ ] 原始檔庫已存版本化 GLB 或世界資料檔與對應 `.blend`
- [ ] 儲存庫文件未寫入本機路徑或本機檔案清單
- [ ] 預覽網址實際檢視（外觀、座艙、操縱面動作、夜間燈光）

---

## 10. 依據與參考

| 項目 | 來源 |
| --- | --- |
| glTF 2.0 PBR、ORM 通道配置 | Khronos Group，glTF 2.0 Specification（metallicRoughnessTexture：B＝金屬度、G＝粗糙度；occlusionTexture：R） |
| Cloudflare 靜態資源單檔 25 MiB、免費方案每版本 20,000 檔 | Cloudflare Docs，Workers › Platform › Limits（Static Assets） |
| Cloudflare 靜態資源預設快取標頭與 ETag | Cloudflare Docs，Workers › Static Assets › Headers |
| GitHub 單檔 50 MiB 警告、100 MiB 拒收 | GitHub Docs，About large files on GitHub |
| 專案現行綁定規格、匯出腳本 | `src/scene/airbusModel.ts`、`tools/blender/export_airbus_glb.py` |

---

## 11. 待確認事項

1. 第 5.2 節效能預算為初始建議值，需在 MacBook Pro 實機量測畫面更新率後定案。
2. ~~既有工作檔搬移~~：2026-11-29 老魚選定「複製 B_v09 為 v10 起點」，已完成。
3. 城市建築採「模組化套件＋程式擺放」或「整區建模」，待城市建模開始前決定。

---

## 12. 修訂紀錄

| 版本 | 日期 | 修訂內容 |
| --- | --- | --- |
| 1.0 | 2026-11-29 | 建立（PR #3） |
| 1.1 | 2026-12-13 | 依 2026-12-13 稽核與老魚核准的提案 P1–P10 修訂：資產代碼表補齊機場套件、台北101、世界地形，城市代碼改為 `city_kit`，機場跑道／航廈改為封存；`.blend` 前綴首次使用即固定；貼圖版本子資料夾；腳本以儲存庫為單一來源；世界資料檔帶版本且不得原地修改；`Collider_*` 改為「可見＋碰撞」、純碰撞改用 `Hull_*`；PR 前綴與批次範圍；清單「最後整合」欄格式；**公開文件與原始檔庫說明分離**，儲存庫不再記錄本機路徑與檔案清單 |
| 1.2 | 2026-12-13 | 5.2 效能預算改為世界地圖計畫 D14 分級（A 客機外觀 200k／座艙 120k、B 每座場站 60k、C 每棟 4k），數值移到 `tools/perf/budget.json` 並由 CI 檢查 |
| 1.3 | 2026-12-13 | 新增 6.1 遊戲用壓縮（Meshopt＋KTX2 ETC1S）；匯出流程加入壓縮步驟，原始檔庫保存未壓縮 GLB |
| 1.4 | 2026-12-19 | 5.2 改為預算 v2（A 300k／200k、B 120k、C 8k、單檔與顯示記憶體上限），詳見 `docs/perf-budget.md` |
