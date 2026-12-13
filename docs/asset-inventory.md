# 遊戲資產清單

> 最後更新：2026-12-13
> 數據來源：GLB 以 `npm run assets:stats` 實測；`.blend` 檔案大小與日期取自 Mac「飛機遊戲開發」資料夾。
> 規範：見 [遊戲資產管理規範](asset-pipeline.md)。每個資產 PR 必須同步更新本清單。

**狀態定義**：`規劃中` → `建模中` → `待整合` → `已整合` →（`需修正`）→ `封存`

---

## 1. 資產總表

| 資產代碼 | 物件 | 類別 | 現行版本 | 狀態 | 三角面 | GLB 大小 | 貼圖 | 原始檔（Mac） | 遊戲內檔案 | 最後整合 |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- | --- | --- |
| `airbus_a320neo` | 空中巴士 A320neo（外觀＋駕駛艙） | 載具 | v10（＝B_v09） | 已整合 | 54,482 | 4.68 MiB | 4 張 4096² WebP | `物件/A320neo/工作檔/Airbus_A320neo_v10.blend` | `public/models/airbus_a320neo.glb` | 2026-11-24（commit `759f5e3`，PR #1） |
| `airbus_a350_1000` | 星宇航空 Airbus A350-1000（高精度外觀、碳纖維塗裝、22 葉片 Trent XWB-97、6 輪主起落架） | 載具 | v01 | 已整合 | 123,694 | 6.71 MiB | 6 張 WebP（機身 2048×1024 BaseColor／ORM、碳纖維尾翼與翼梢 512² BaseColor／ORM） | `物件/A350-1000/工作檔/Airbus_A350_1000_v01.blend` | `public/models/airbus_a350_1000.glb` | 2026-12-06（PR #21） |
| `airport_runway` | 機場跑道 3,000 × 45 m（由 `airport_kit` 取代，代碼保留不用） | 機場 | — | 封存 | — | — | — | `_封存/規劃未用/機場跑道/`（空） | 現由程式生成（`src/scene/terrainMesh.ts`） | — |
| `airport_terminal` | 機場航廈（含空橋、塔台；由 `airport_kit` 取代，代碼保留不用） | 機場 | — | 封存 | — | — | — | `_封存/規劃未用/機場航廈/`（空） | 現由程式生成（`src/scene/terrainMesh.ts`） | — |
| `city_kit` | 台灣城市建築套件（公寓 4/5/6F、透天厝、騎樓街屋、住宅大樓、辦公大樓、廟宇、校園） | 城市 | v01 | 已整合 | 每棟 130～1,804（公寓約 150～240） | 0.38 MiB | 1 張 1024² 圖集（底色＋夜間窗光）WebP | `物件/城市建築/工作檔/CityKit_v01.blend`（腳本 `tools/blender/build_city_kit.py`） | `public/models/city_kit.glb`；`src/scene/cityDetail.ts` 近景 1 km 分格合併、遠景方塊 | 2026-12-03（PR #11） |
| `world_north_taiwan` | 北台灣世界地形（高度圖、地表分類、配置、PAPI） | 世界 | world_v02 | 已整合 | 串流（約 30 萬～75 萬，依視點） | 4.5 MB（未壓縮） | — | 腳本 `tools/world/build_world_v02.py`、`add_papi_v02.py`（儲存庫；Mac `物件/世界地形/工作檔/` 留有逐位元組相同的副本）；v02 = v01 + 松山 28 進場走廊壓低；來源資料 Copernicus DEM GLO-90，圖塊存於 Mac `物件/世界地形/參考資料/copernicus_glo90/`；版本化匯出存於 Mac `物件/世界地形/匯出/`（`world_layout_v02.json` 為 PR #12 版；PR #22 原地加入金門後的版本另存為 `world_layout_v02_r2.json`） | `public/world/world_*_v02.*` | 2026-12-03（PR #6、#12） |
| `landmark_taipei_101` | 台北101（基座、8 節外傾塔身與每層窗台帶、雙階梯轉角、古錢幣、轉角如意、91 樓觀景平台、頂部收分與尖塔、航空障礙燈、弧頂裙樓） | 地標 | v02 | 已整合 | LOD0 20,652／LOD1 1,386 | 1.27 MiB | 4 張 1024² WebP（帷幕玻璃 BaseColor／ORM／Normal／夜間窗光）＋2 張 512² WebP（裙樓） | `物件/台北101/工作檔/Taipei101_v02.blend`（貼圖 `textures/v02/`；腳本 `tools/blender/build_landmark_taipei_101.py`；v01 保留） | `public/models/landmark_taipei_101.glb` | 2026-12-03（PR #8 v01、PR #13 v02） |
| `airport_songshan` | 台北松山機場（第三機場）：依 OSM 實際配置的場站 `APT_Site_songshan`（國際線第一航廈＋觀景台、國內線第二航廈、6 座空橋與固定連通道、塔台、10 座棚廠、1／3 號停機坪與直升機坪、機位標線、照明桿、地勤車輛） | 機場 | v03（機場套件；v04 未變更） | 已整合 | 場站合計 30,851（第一航廈 4,323、第二航廈 1,032、空橋 456×6、塔台 832、棚廠 12,448、標線 496、地勤 8,368、照明 616） | 共用 `airport_kit.glb` 3.96 MiB（v04） | 13 張 WebP（v02 的 10 張＋停機坪 BaseColor／Normal 512²、照明 4²） | `物件/機場套件/工作檔/AirportKit_v03.blend`（新增貼圖 `textures/v03/`；腳本 `tools/blender/build_airport_kit.py`；配置資料 `tools/blender/data/airport_layout_osm.json`，© OpenStreetMap contributors，ODbL 1.0） | `src/scene/secondaryAirports.ts` 載入 `APT_Site_songshan`，放在 `Airport_songshan` 群組 (0,0,0) | 2026-12-03（PR #13） |
| `airport_hualien` | 花蓮機場（第二機場）：依 OSM 實際配置的場站 `APT_Site_hualien`（跑道西側航廈與圓形大廳、3 座空橋、貨運站、塔台、民航停機坪與聯絡道、機位標線、照明桿、地勤車輛；東側與北側軍用區未建模） | 機場 | v03（機場套件；v04 未變更） | 已整合 | 場站合計 8,192（航廈 1,974、貨運站 314、空橋 456×3、塔台 832、標線 236、地勤 3,028、照明 440） | 共用 `airport_kit.glb` 3.96 MiB（v04） | 同上 | 同上 | `src/scene/secondaryAirports.ts` 載入 `APT_Site_hualien` | 2026-12-03（PR #13） |
| `airport_kinmen` | 金門尚義機場：推估配置的場站 `APT_Site_kinmen`（跑道北側航廈與附屬棟、空側出口雨遮、30 m 塔台、消防站、民航與空軍停機坪、7 個遠端機位與登機梯、5 座空軍機堡、1 座棚廠、照明桿、地勤車輛）；配置非 OSM 實測，需驗證 | 機場 | v04（機場套件） | 已整合 | 場站合計 12,834（航廈 2,268、塔台 832、消防站 106、棚廠與機堡 4,896、標線 316、地勤 3,888、照明 528） | 共用 `airport_kit.glb` 3.96 MiB | 同上（未新增貼圖） | `物件/機場套件/工作檔/AirportKit_v04.blend`（腳本 `tools/blender/build_airport_kit.py`；配置資料 `tools/blender/data/airport_layout_kinmen_est.json`，推估值） | `src/scene/secondaryAirports.ts` 載入 `APT_Site_kinmen`；平行滑行道依 `taxiway_side`／`taxiway_offset_m` 畫在跑道北側 | 2026-12-13（PR #22） |
| `world_region_kinmen` | 金門區域地形（大金門、烈嶼與周邊海域，1:1 比例）與金門大橋、防風林、閩南聚落 | 世界 | region_kinmen_v01 | 已整合 | 串流（區域 448 塊，遠離時被視距裁切） | 2.0 MB（未壓縮：高度 1.34 MiB＋分類 0.67 MiB） | — | `tools/world/build_region_kinmen_v01.py`（來源：Copernicus DEM GLO-30 N24 E118 圖塊，未存於 Mac；跑道：OurAirports；版本化匯出與預覽圖存於 Mac `物件/世界地形/匯出/`） | `public/world/region_kinmen_*_v01.bin`；`world_layout_v02.json` 的 `regions`／`bridges`；`src/scene/kinmenScenery.ts` | 2026-12-13（PR #22） |

### 1.1 預算對照

| 資產代碼 | 三角面（現況／上限） | GLB（現況／上限） | 判定 |
| --- | --- | --- | --- |
| `airbus_a320neo` | 54,482 ／ 100,000 | 4.68 ／ 10 MiB | 符合 |
| `airbus_a350_1000` | 123,694 ／ 100,000 | 6.71 ／ 10 MiB | GLB 符合；三角面略超初始建議（高精度 3D 貼合文字＋22 葉片＋12 輪主起落架，於 PR 說明） |
| `landmark_taipei_101` | LOD0 20,652 ／ 40,000（建議，依精修目標 2–4 萬面調整） | 1.27 ／ 5 MiB | 符合 |
| `airport_kit`（松山、花蓮、金門共用） | 松山場站 30,851（約 79 次繪製呼叫）；花蓮場站 8,192（約 51 次）；金門場站 12,834（約 34 次）；v02 通用元件保留作後備 ／ 60,000 | 3.96 ／ 10 MiB | GLB 符合；整檔 60,417 三角面（含 v02 通用元件後備），略超 60,000 建議值約 0.7%；繪製呼叫偏多，需 MacBook 實機確認 |
| `city_kit` | 每棟 ≤ 1,804 ／ 每棟 2,000 | 0.38 ／ 15 MiB | 符合 |

> 上限為初始建議值，需於 MacBook Pro 實機驗證（見規範第 5.2 節）。

---

## 2. A320neo 詳細資料

### 2.1 現行 GLB 組成（`airbus_a320neo.glb`）

| 項目 | 數值 |
| --- | --- |
| 檔案大小 | 4,910,588 bytes（4.68 MiB） |
| 三角面／頂點 | 54,482 ／ 47,492 |
| 節點 | 136（網格 82、帶 extras 72） |
| 材質 | 9（`M_Airbus_Exterior` 外觀共用；座艙 8 種 `M_Cockpit_*`） |
| 貼圖 | `T_Airbus_Ext_BaseColor` 880.5 KiB、`_ORM` 1.75 MiB、`_Normal` 213.9 KiB、`_Emission` 49.5 KiB（皆 4096²） |
| 可動件 | 副翼、升降舵、方向舵、襟翼、擾流板 1–3、前緣縫翼 1（左右）、起落架、座艙桿件與側桿 |
| 參考點 | `Ref_CG`、`Ref_Wheel_Nose/Main_L/Main_R`、`Ref_Thrust_L/R`、`Ref_Pilot_Eye(_R)`、`Ref_Tail_Strike` |
| 燈光掛點 | `FX_Airbus_Nav_L/R`、`FX_Airbus_Beacon_0/1`、`FX_Airbus_TaxiLight` |
| 匯出工具 | Khronos glTF Blender I/O v5.3.43、`tools/blender/export_airbus_glb.py` |

### 2.2 原始檔版本歷程（Mac「工作檔/」）

| 版本 | 檔案 | 大小 | 日期 | 說明 | 遊戲使用 |
| --- | --- | ---: | --- | --- | --- |
| v01 | `Airbus_A320neo_v01.blend` | 1.08 MB | 2026-11-23 | 初版客機獨立資產 | — |
| v02 | `Airbus_A320neo_v02.blend` | 1.10 MB | 2026-11-23 | 操縱面拆分與鉸鏈 | — |
| v03 | `Airbus_A320neo_v03.blend` | 1.11 MB | 2026-11-23 | 鉸鏈修正 | — |
| v04 | `Airbus_A320neo_v04.blend` | 1.17 MB | 2026-11-23 | 輪軸、參考點 | — |
| v05 | `Airbus_A320neo_v05.blend` | 1.17 MB | 2026-11-23 | 重心與起落架位置校正；保留為烘焙用高模 | — |
| v06_low | `Airbus_A320neo_v06_low.blend` | 1.06 MB | 2026-11-23 | 減面版 | — |
| v07 | `Airbus_A320neo_v07.blend` | 1.15 MB | 2026-11-23 | 加入駕駛艙 | commit `87b121a` |
| v08 | `Airbus_A320neo_v08.blend` | 1.14 MB | 2026-11-24 | 座艙桿件角度定義修正 | commit `a5ef329` |
| B_v01–B_v08 | `B/Airbus_A320neo_B_v0N.blend` | 1.05–1.17 MB | 2026-11-24 | 方案 B：重建主翼後依序重跑各階段 | — |
| B_v09 | `B/Airbus_A320neo_B_v09.blend` | 1.26 MB | 2026-11-24 | 方案 B 定版：4096 烘焙、單一外觀材質 | commit `759f5e3` |
| **v10** | `物件/A320neo/工作檔/Airbus_A320neo_v10.blend` | 1.26 MB | 2026-11-29 | 由 B_v09 複製回歸主線，內容相同；貼圖改為相對路徑 `//../textures/` | **現行**（匯出結果與 `759f5e3` 的 GLB 逐位元組相同） |

> v01–v06 說明係依專案紀錄與同時間產生的建模腳本（`stage1_2`、`stage5a`、`stage5a_fix_hinges`、`stage5b`、`stage3_decimate`）推定，未逐檔開啟核對（需驗證）。
> 自 v10 起，客機原始檔改在 `物件/A320neo/工作檔/` 迭代，下一版為 `Airbus_A320neo_v11.blend`。舊「工作檔/」（v01–v08、B/）原封保留作為封存，不再修改。

### 2.3 原始貼圖（Mac「物件/A320neo/textures/」，與舊「工作檔/B/textures/」相同）

| 檔案 | 大小 |
| --- | ---: |
| `T_Airbus_Ext_BaseColor.png` | 9.90 MB |
| `T_Airbus_Ext_ORM.png` | 15.96 MB |
| `T_Airbus_Ext_Normal.png` | 3.93 MB |
| `T_Airbus_Ext_Emission.png` | 0.25 MB |

### 2.4 待處理事項

| 項目 | 說明 | 狀態 |
| --- | --- | --- |
| 尺寸調校基準 | 物理調校 MAC 4.47 m 與模型 3.83 m 不一致（公開資料約 4.29 m，需驗證） | 待老魚決定 |
| 顯示記憶體 | 4 張 4096² 貼圖進 GPU 約 340 MiB，加入機場與城市後需評估 KTX2 壓縮 | 待實機量測 |
| 匯出檔名 | `物件/A320neo/匯出/` 已補 `airbus_a320neo_v10.glb`（由 `airbus_a320neo_B_v09.glb` 複製，內容相同，原檔保留） | 完成（2026-12-13） |
| 原始檔遷移 | B_v09 已複製為 `物件/A320neo/工作檔/Airbus_A320neo_v10.blend`，貼圖複製到 `物件/A320neo/textures/`；新位置匯出已驗證 | 完成（2026-11-29） |

---

## 3. 其他既有檔案（未納入資產）

| 檔案 | 大小 | 日期 | 建議處置 |
| --- | ---: | --- | --- |
| `_封存/早期全場景_2026-11-21/飛機遊戲模型.blend` | 0.59 MB | 2026-11-21 | 早期全場景模型，已有備份；2026-12-13 由根目錄移入封存 |
| `_封存/早期全場景_2026-11-21/飛機遊戲模型_寫實升級版.blend` | 2.41 MB | 2026-11-21 | 同上 |
| `_封存/早期全場景_2026-11-21/飛機遊戲模型_升級前後對照.png` | 2.83 MB | 2026-11-21 | 同上 |
| `工作檔/飛機遊戲模型_精修版_v00.blend` | 2.41 MB | 2026-11-21 | 全場景快照；建議移入封存 |
| `工作檔/scripts/stage*.py`（10 支） | 共約 59 KB | 2026-11-23～24 | 建模腳本，舊結構封存不動；如需重用再收進儲存庫 `tools/blender/` |
| `備份_原始檔_2026-11-23/` | 5.6 MB | 2026-11-23 | 既有備份，維持不動 |
| `物件/A350-1000/參考資料/檢視紀錄/建模中_2026-12-05/`（4 張 PNG＋`audit.json`） | 2.2 MB | 2026-12-05 | A350-1000 建模中途檢視圖；2026-12-13 由根目錄 `_tmp_a350_inspect/` 移入 |
| `_封存/_tmp_a350_v3_verify/`（6 張 PNG＋`audit_v3.json`） | 6.7 MB | 2026-12-06 | 與 `物件/A350-1000/參考資料/` 內檔案逐位元組相同（MD5 核對）；2026-12-13 由根目錄移入封存 |
| `airplane_gamil/`（根目錄） | — | 2026-11-29 | 儲存庫本機複本，停在分支 `feat/asset-a350-1000-v01`（PR #21 已合併），含 `node_modules/`、`dist/`；非資產，暫不移動（不屬本規範範圍，由老魚自行處理） |

---

## 4. 更新紀錄

| 日期 | 變更 | PR |
| --- | --- | --- |
| 2026-11-29 | 建立資產清單，盤點 A320neo 現況與規劃中的機場、城市資產 | #3 |
| 2026-11-29 | A320neo 原始檔遷入新結構（B_v09 → v10），舊工作檔封存保留 | #3 |
| 2026-11-29 | 台北101 v02 與機場套件 v02 精修（介面不變，遊戲端程式未改） | 精修 PR |
| 2026-11-30 | 機場套件 v03：新增 `APT_Site_songshan`／`APT_Site_hualien`，依 OpenStreetMap 實際配置（© OpenStreetMap contributors，ODbL 1.0；遊戲內需標示，致謝頁由優化串處理）；`secondaryAirports.ts` 載入段改為優先使用場站物件；樓高、空橋數、塔台位置等推估值需驗證 | 精修 PR 第二輪 |
| 2026-12-06 | 新增星宇航空 Airbus A350-1000 v01（`airbus_a350_1000.glb`，6.71 MiB、123,694 三角面），整合至統一機型目錄 `AIRCRAFT_CATALOG`／`LaunchSetupPanel` 與專屬氣動組態 `A350_1000_CONFIG`（支援 `FX_SLX_*` 燈光與座艙視角內裝保留） | #21 |
| 2026-12-12 | 新增金門區域：`region_kinmen_v01` 地形（GLO-30，區域內 1:1）、機場套件 v04 `APT_Site_kinmen`（推估配置，需驗證）、金門大橋與防風林（`kinmenScenery.ts`）；松山、花蓮場站三角面未變（30,851／8,192） | #22 |
| 2026-12-13 | 清單稽核：PR #6、#8、#11、#12、#13（2026-12-03 合併）與 #22（2026-12-13 合併）相關資產狀態由「待整合」更正為「已整合」並補上 PR 編號；松山、花蓮列更新共用 GLB 為 v04（3.96 MiB）；北台灣地形腳本位置更正為儲存庫 `tools/world/`；金門相關檔案（`AirportKit_v04.blend`、`airport_kit_v04.glb`、`region_kinmen_*_v01.bin`、預覽圖、配置資料）已補進 Mac 物件資料夾（MD5 核對一致）；第 3 節新增根目錄暫存資料夾的建議處置 | 本 PR |
| 2026-12-13 | 依規範 v1.1：城市代碼改為 `city_kit`；`airport_runway`／`airport_terminal` 改為封存；Mac 根目錄暫存與早期檔案移入 `_封存/`、A350 檢視圖移入 `參考資料/檢視紀錄/`；A320neo 補 `airbus_a320neo_v10.glb`；Mac 新增 `world_layout_v02_r2.json`（皆以 MD5 核對） | 本 PR |
