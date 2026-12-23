# 飛行指引與語音互動（src/guidance）

## 要點

- **下一步提示**：依飛行階段（停機 → 起飛滾行 → 爬升 → 巡航／下降 → 進場 → 最後進場 → 落地滾行）在畫面下方中央顯示目前建議操作與按鍵。
- **一次性提示**：抬輪、收起落架、收襟翼、進場偏高／偏低／偏左右、速度太快／太慢、未放起落架、不穩定進場建議重飛等，具去重冷卻，不會連珠炮。
- **自動報高**：起落架放下且下降時，於 1000、500、400、300、200、100、50、40、30、20、10 呎報高；20 呎油門未收改報「收油門」。
- **塔台對話**：按 T 開無線電選單，數字鍵 1～5 選擇（請求起飛、請求降落／進場引導、天氣報告、最近機場、報告重飛）；塔台依機場清單、風向與玩家目的地回覆。
- **語音朗讀**：瀏覽器內建 Web Speech API（speechSynthesis），免費、離線（依作業系統語音），優先台灣華語聲音；塔台、指引、報高使用不同語速與音高。
- **語音指令（選用，預設關閉）**：設定開啟後按住 T 說話，例如「請求起飛」「放下起落架」「下一步」。使用 SpeechRecognition，部分瀏覽器（如 Chrome）會將錄音送至雲端辨識（需驗證），不支援時自動退回數字鍵選單。
- **落地評分**：接地時依下沉率、中心線偏差、接地點距跑道頭給 0～100 分與評等（優秀／良好／普通／重落地／跑道外）。

## 模組

| 檔案 | 職責 | 可測試 |
|---|---|---|
| `guidanceTypes.ts` | 訊息、快照、設定型別與驗證 | ✓ |
| `GuidanceCenter.ts` | 訊息單一入口：去重冷卻、字幕存留、朗讀優先權 | ✓ |
| `navMath.ts` | 跑道兩端、3° 下滑道與航向道偏差、選跑道（方位、航向差、跑道編號、機場名稱來自共用核心 `src/nav/core.ts`） | ✓ |
| `flightPhase.ts` | 飛行階段判定（含遲滯） | ✓ |
| `flightTargets.ts` | **飛行目標**：該飛的航向、高度、速度、襟翼、起落架與下滑角，全部提示的共同依據 | ✓ |
| `powerModel.ts` | 配平油門與爬升角估算（取自同一份氣動參數） | ✓（經 `flightTargets.test.ts`） |
| `flightAssist.ts` | 教練提示：把飛行目標與目前狀態的差距換成按鍵 | ✓ |
| `flightAdvisor.ts` | 下一步與提示規則（空中的下一步由飛行目標推得） | ✓ |
| `coachPilot.ts` | 測試用的模擬玩家：只照教練的按鍵提示操作 | 測試工具 |
| `callouts.ts` | 自動報高狀態機 | ✓ |
| `towerController.ts` | 塔台對話文字（純中文、數字一般念法） | ✓ |
| `voiceCommands.ts` | 語音句子 → 遊戲意圖（關鍵詞＋誤辨字正規化） | ✓ |
| `SpeechOutput.ts` | Web Speech 朗讀（SpeechSink 實作） | 聲音排序 ✓ |
| `SpeechInput.ts` | Web Speech 辨識（按住說話） | — |
| `GuidanceSystem.ts` | 總管：每幀更新、事件、按鍵、對外 API、落地評分 | ✓（整合測試跑真實物理起飛） |

畫面：`src/components/GuidanceOverlay.tsx`（字幕、下一步、進場偏差、無線電選單）、`GuidanceSettingsSection.tsx`（設定）。

## 飛行目標：教練、「下一步」與階段名稱的共同依據

原本教練、「下一步」與底部按鍵列各自判斷，會出現互相矛盾的指示。現在三者都讀同一份 `computeFlightTargets()` 結果。

| 情況 | 目標來源 |
|---|---|
| 任務進行中 | 任務目標（航向、高度、速度、襟翼、環繞半徑），由 `GuidanceSystem.setFlightGoalSource()` 提供 |
| 已選目的地或航點 | 方位角加上側風修正；依速度與標準轉彎率估算半徑，提前轉彎 |
| 進場 | 依距離給速度與構型；五邊走廊外先拉開直線段再切入中心線 |
| 沒有目標 | **不指定航向**，也不導向最近的機場 |

- **機型差異**：速度取自各機型的 `guideSpeeds`，拉平起始高度取自 `aircraftCatalog.ts` 的 `flareStartFt`（A320neo 30 呎、A350-1000 40 呎；區間客機 28 呎與 DA-62 20 呎為估計值，需驗證）。
- **拉平**：以約 1.6 秒後的預測高度決定目標下沉率，先提示「準備拉平」，再提示拉起機頭與收油門，最後提示輕點拉桿。
- **地形餘裕**：沿目前航跡取樣前方 8～40 秒的地面高度，餘裕不足 700 呎時提高建議高度（遊戲設計值）。
- **減速**：速度過快且已收到慢車時，提示使用減速板（/ 鍵）。
- **起飛許可**改為可選：畫面提示推油門起飛，同時說明可先按 T 向塔台請求許可。

### 自動驗證：照教練操作可以完成教學

`coachPilot.test.ts` 以真實物理（120 Hz）模擬一位只照教練提示按鍵、每 0.2 秒查看一次、反應時間 0.5 秒的玩家，於 A320neo 與 DA-62 各完成教學 1～4，並檢查接地下沉率不超過 600 fpm、提示互相矛盾 0 次。這是「指示本身可行」的下限測試，不能取代真人試玩。

## 對外介面（任務、天候、地圖等工作串使用）

FlightEngine 公開成員 `engine.guidance`（`GuidanceSystem`）：

```ts
// 發出字幕（並朗讀）；channel: 'guide' | 'tower' | 'pilot' | 'callout' | 'mission'
engine.guidance.post({ text: '任務：飛越台北101', channel: 'mission', priority: 'advice' });
// 只顯示不朗讀
engine.guidance.post({ text: '…', speech: '' });
// 去重：同一 key 在 cooldownSec 內只出現一次
engine.guidance.post({ text: '偏高', key: 'myHint', cooldownSec: 10 });

engine.guidance.subscribe((msg) => { /* 所有訊息 */ });
engine.guidance.requestTower('landing');            // 以程式觸發塔台通話
engine.guidance.setDestination('songshan');          // 地圖選定目的地（null 清除）
engine.guidance.setWeatherReporter(() => '小雨，能見度 5 公里'); // 天候描述
```

`engine.events` 新增事件（`src/guidance/guidanceEvents.ts`）：

- `flightPhaseChanged { from, to }`
- `towerExchange { request, granted, airportId, runway }`
- `landingReport { sinkRateFpm, airspeedKnots, onRunway, airportId, runway, centerlineOffsetM, touchdownDistanceM, grade, score }`
- `radioTransmission`（聲音系統播放無線電雜訊音）

指引系統也會監聽其他工作串事件（不引入其型別，欄位不存在時略過）：`missionPrompt`（轉為任務字幕並朗讀；`missionObjective` 只用於判斷任務狀態，不重複朗讀）、`missionStarted`～`missionAborted`（任務中降低一般提示頻率）、`weatherChanged`（塔台提醒天氣轉變）。

## 按鍵與畫面位置

- T：塔台無線電選單；開啟語音指令時按住說話。選單開啟時 1～5 選擇、Esc 關閉。
- H：重複目前的下一步提示。
- 畫面：下方中央（HUD 下緣資訊列上方）。左上（任務）、右下（小地圖）、右上（設定）不佔用。

## 數值依據與待驗證事項

| 項目 | 數值 | 依據 |
|---|---|---|
| 抬輪速度（A320neo） | 140 kt | 本遊戲物理實測：滿推力、CONF 1，140 kt 開始抬頭約 151 kt 離地 |
| 進場速度 | 140 kt | 遊戲建議值，公開 A320 資料常見範圍（需以 FCOM 驗證） |
| 襟翼減速目標 | 220／195／170 kt | 低於 `aircraftConfig.ts` 的 VFE 230／200／177 kt（VFE 本身需驗證） |
| 下滑道 | 3°，瞄準點 300 m | ICAO 精密進場常見 3°；瞄準點依跑道長度而異（需驗證） |
| 報高門檻 | 1000～10 ft | 空中巴士常見選配項目（需以 FCOM 驗證） |
| 落地評分 | 240／400／600 fpm | 遊戲設計值 |

## 語音技術選擇

- 依 2026-11-29 使用者決定（一律免費、用開源或合成語音）：本批次採瀏覽器內建語音，不產生音檔、不呼叫付費 API。
- 之後若改用預先合成的開源語音檔（如 BreezyVoice），只需另寫一個 `SpeechSink` 實作，經 `GuidanceCenter.setSpeechSink()` 替換。
- 參考：MDN〈Using the Web Speech API〉、〈SpeechSynthesis〉、〈SpeechRecognition〉。

### 強化內建語音（P7-E，2026-12-19）

- 評估開源離線語音後，決定**繼續使用瀏覽器內建語音並強化**，不下載開源模型。理由：常見開源中文模型 Piper 只有中國大陸普通話（zh_CN）聲音，口音與用詞不符台灣習慣；模型檔約 20～60 MB（需驗證），超過 Cloudflare 單檔 25 MiB 上限者需拆檔。
- 設定面板「指引與語音」新增**指引聲音**、**塔台聲音**選單與**試聽**按鈕。預設「自動」：依 `rankChineseVoices` 排序（zh-TW 優先、本機聲音優先），塔台自動取同語系的另一個聲音，讓塔台與指引聽起來是不同人。
- 設定欄位 `guidance.voiceName`、`guidance.towerVoiceName`（`null`＝自動）。指定的聲音在另一台電腦找不到時，退回自動選擇並在面板提示。選擇邏輯為純函式 `resolveVoices()`（有單元測試）。
- 選單標示「線上」的聲音（例如 Chrome 的 Google 聲音）可能需要網路連線；本機聲音可離線使用（依瀏覽器實作，需驗證）。
- 找不到中文聲音時只顯示字幕，面板提示安裝方式：macOS 在「系統設定 > 輔助使用 > 朗讀內容」加入中文（台灣）聲音；Windows 安裝中文（台灣）語音套件（介面名稱依系統版本可能不同）。
