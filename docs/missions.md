# 飛行任務系統

## 要點

- 由主選單「教學」「任務」或飛行中按 **J** 開啟任務選單；可選使用機型（教學預設 A320neo），按下開始後飛機移到任務起點；任務中按 **R** 重新開始。
- 共 15 個任務，其中 4 個為教學 1～4（見 [tutorial-difficulty.md](tutorial-difficulty.md)），1 個為虛構奇幻區域「浮光群島」（見 [fantasy-realm.md](fantasy-realm.md)）；清單以 `missionCatalog.ts` 為準。
- 選單開啟時飛行暫停，任務計時同時停止。
- 評分：飛行品質（100 分扣除超速、失速、機尾觸地、超過標準時間）＋落地評分（下沉率、接地點、中心線、姿態、彈跳），等級 S／A／B／C／D，最佳紀錄存在瀏覽器 localStorage。
- 失敗時可由最近完成的目標重試（見 [game-shell.md](game-shell.md)「失敗說明與檢查點重試」）；重試後完成的成績標示重試次數，不列入最佳紀錄。
- 任務事件（`missionPrompt` 等）經 `engine.events` 發送，指引／語音系統可直接朗讀。

## 檔案

| 檔案 | 內容 |
| --- | --- |
| `src/game/missions/missionTypes.ts` | 任務定義、目標、結果、HUD 快照、任務事件型別 |
| `src/game/missions/missionCatalog.ts` | 任務清單（由世界資料的機場與地標推算航點）、任務起點 |
| `src/game/missions/missionRunner.ts` | 進度判定、導引、提示、結算（純邏輯） |
| `src/game/missions/landingScore.ts` | 落地評分（純函式） |
| `src/game/missions/missionRecords.ts` | 最佳紀錄讀寫（`airplane-gamil.missionRecords`） |
| `src/game/missions/geo.ts` | 方位、跑道頭、跑道編號、下滑道高度 |
| `src/sim/spawn.ts` | 跑道或空中起點的物理狀態 |
| `src/scene/missionMarker.ts` | 3D 航點標記（洋紅色光柱＋光環） |
| `src/components/MissionLayer.tsx` | 任務選單、左上角任務面板、完成結算畫面（失敗畫面為 `FailureLayer.tsx`） |

## 目標種類

| 種類 | 完成條件 |
| --- | --- |
| `takeoff` | 離地且離地高度 > 50 呎 |
| `configure` | 起落架收妥、襟翼 0 |
| `altitude` | 高度（MSL）≥ 指定值 |
| `waypoint` | 水平距離 ≤ 半徑，且高度在範圍內（範圍外會提示爬升或下降） |
| `orbit` | 在環帶（最小～最大半徑）與高度範圍內累積繞行 360°，離開範圍暫停計算 |
| `hold` | 航向（容許 ±8°，可調）、高度範圍、坡度上限同時成立並連續維持指定秒數；任一條件中斷即重新計時並提示。轉彎途中（航向未到）不檢查坡度 |
| `land` | 在指定機場任一跑道接地，地速降到 30 kt 以下；跑道外接地、錯誤機場、未放起落架、衝出跑道判定失敗 |

任務進行中，在航線完成前接地、墜毀也判定失敗。

## 依機型調整與飛行目標

- `buildMissionCatalog({ …, aircraft })` 依機型產生任務：起始速度、襟翼、航點速度與簡報文字取自該機型的建議速度；標準時間以 A320neo 為準，較慢的機型依巡航速度比例延長。
- 不適合的組合（例如 DA-62 飛長程航線）在任務選單以「機型提醒」說明原因，仍可遊玩。
- `missionRunner` 對每個目標提供 `MissionFlightGoal`（航向、建議高度、速度、襟翼、起落架、環繞半徑），教練與「下一步」都以此為準；沒有指定航向的目標沿用上一個目標的航向，不會導向最近的機場。
- 清水斷崖外海、金門環島等航線的標準時間依實際航程重新估算（以自動測試的模擬操作實測後加餘裕）。

## 評分

### 落地評分（100 分）

| 項目 | 滿分 | 標準 |
| --- | --- | --- |
| 接地下沉率 | 40 | ≤ 240 fpm 滿分；360 fpm 約 28 分；600 fpm 以上 0 分 |
| 接地點 | 25 | 距跑道頭 250～600 m 滿分；900 m 以後遞減，1,500 m 為 0 |
| 中心線偏差 | 20 | ≤ 3 m 滿分；10 m 約 8 分 |
| 接地姿態 | 15 | 坡度 ≤ 2°、俯仰 1.5～7.5°、偏航 ≤ 3°；機尾觸地 0 分 |
| 彈跳 | — | 每次 −8 |

門檻為遊戲平衡用的近似值：瞄準點與接地區參考 ICAO 附件 14 的標線位置（瞄準點約距跑道頭 300～400 m、接地區為前 900 m），重落地門檻沿用物理模組的 600 fpm，**非航空公司標準作業程序（需驗證）**。

### 任務總分

- 飛行品質：100 分扣除超速 −5（15 秒內不重複）、失速 −10、機尾觸地 −15、超過標準時間每 5 秒 −1（最多 −20）。
- 有落地的任務：總分 = 40% 飛行品質 + 60% 落地評分；只有落地目標的進場任務為 20% + 80%。
- 等級：S ≥ 90、A ≥ 80、B ≥ 65、C ≥ 50、其餘 D。

## 航線安全檢查

`missions.test.ts` 以世界地形資料檢查：

- 每段航線的地形最高點比下一個航點的最低高度至少低 300 呎。
- 進場任務起點在跑道延長線上，3° 下滑道全程高於地形 100 呎以上。
- 空中起點在中立操縱下 10 秒內不失速、不觸地，高度變化 < 500 呎。

世界資料（機場、地標）更新後，任務航點會跟著移動；請重新執行 `npm test` 確認上述檢查仍通過。蘇花海岸外海三個航點為固定座標，若海岸線資料改變需重新檢查。

## 與其他系統的介面

### 任務事件（`engine.events`）

| 事件 | 欄位 | 用途 |
| --- | --- | --- |
| `missionStarted` | `missionId`、`title` | 指引系統降低一般提示頻率 |
| `missionObjective` | `index`、`total`、`text` | 新目標開始（狀態判斷用，**不要再朗讀**，朗讀內容已在 `missionPrompt`） |
| `missionObjectiveComplete` | 同上 | 提示音 |
| `missionPrompt` | `text`、`priority`（`info`／`warning`） | 字幕與語音朗讀 |
| `missionCompleted` | `score`、`grade` | 結算 |
| `missionFailed` | `reason` | 失敗畫面 |
| `missionAborted` | — | 放棄任務 |

### 引擎方法

- `engine.getMissionCatalog()`、`engine.startMission(id)`、`engine.abortMission()`、`engine.clearMission()`
- `engine.missions.getHudState()`：HUD 快照（每 100 ms 輪詢）
- `engine.missions.getGuidance()`：目前目標的距離、方位、相對方位、高度要求
- `engine.missions.getMapOverlay()`：全景地圖用的任務航線 `{ route: [{ x, z, label, kind, radiusM, done, active }] }`
- `engine.resetAircraft()`：任務中、失敗或結算畫面時改為回到任務起點並重新開始
- `engine.describeFailure()`、`engine.retryFromCheckpoint()`：失敗原因與檢查點重試

### 物理世界邊界

原本 `flightPhysics.ts` 以主機場為圓心、半徑 7,500 m 限制飛機位置，松山（約 16 km）與花蓮（約 60 km）實際飛不到。已改為 `WORLD_CONFIG` 的北台灣地形範圍內縮 200 m（`PHYSICS_CONSTANTS.worldBoundaryInset`）。

## 新增任務

在 `buildMissionCatalog()` 加入一筆 `MissionDefinition`：航點優先由 `airports`、`landmarks` 推算，跑道方向用 `runwayEnd(airport, reverse)`、五邊航點用 `pointOnCenterline()`、高度用 `glideAltitudeFt()`。加入後執行 `npm test`，航線安全檢查會自動涵蓋新任務。
