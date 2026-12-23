# 飛行指引與語音互動（src/guidance）

## 要點

- **下一步提示**：依飛行階段（停機 → 起飛滾行 → 爬升 → 巡航／下降 → 進場 → 最後進場 → 落地滾行）在畫面下方中央顯示目前建議操作與按鍵。
- **一次性提示**：抬輪、收起落架、收襟翼、進場偏高／偏低／偏左右、速度太快／太慢、未放起落架、不穩定進場建議重飛等，具去重冷卻，不會連珠炮。
- **自動報高**：起落架放下且下降時，於 1000、500、400、300、200、100、50、40、30、20、10 呎報高；20 呎油門未收改報「收油門」。
- **塔台對話**：按 T 開無線電選單，數字鍵選擇。選單依情境變化：地面為起飛許可、天氣、最近機場、無線電測試；空中為請求降落、天氣、最近機場、緊急狀況；已指定跑道後改為請求落地許可與重飛；落地後為脫離跑道與再次起飛。
- **複誦與主動通話**：航管給許可後出現 1 複誦、2 請再說一次、3 無法遵守；玩家忙著飛行時由副駕駛代答，不扣分。航管也會主動移交近場台、指示攔截五邊、發出落地許可、提醒起落架與低高度、確認重飛，落地後由地面台接手（見「無線電流程」）。
- **其他航機對話**：平靜階段約每 80～160 秒播放一段虛構航機的通話，可在設定關閉。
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
| `flightAdvisor.ts` | 下一步與提示規則 | ✓ |
| `callouts.ts` | 自動報高狀態機 | ✓ |
| `towerController.ts` | 玩家請求的對話文字、情境選單、複誦內容（純中文、數字一般念法） | ✓ |
| `atcDirector.ts` | 無線電流程：通話先後、複誦等待、航管主動通話、他機對話時機 | ✓ |
| `radioPhrases.ts` | 數字、航向、高度、距離的中文念法 | ✓ |
| `trafficChatter.ts` | 其他航機對話腳本（呼號皆為虛構） | ✓ |
| `voiceCommands.ts` | 語音句子 → 遊戲意圖（關鍵詞＋誤辨字正規化） | ✓ |
| `SpeechOutput.ts` | Web Speech 朗讀（SpeechSink 實作） | 聲音排序 ✓ |
| `SpeechInput.ts` | Web Speech 辨識（按住說話） | — |
| `GuidanceSystem.ts` | 總管：每幀更新、事件、按鍵、對外 API、落地評分 | ✓（整合測試跑真實物理起飛） |

畫面：`src/components/GuidanceOverlay.tsx`（字幕、下一步、進場偏差、無線電選單）、`GuidanceSettingsSection.tsx`（設定）。

## 無線電流程

| 時機 | 內容 | 玩家要做什麼 |
|---|---|---|
| 請求起飛（T、1） | 塔台給風向風速、跑道與起飛許可；側風 12 節或尾風 6 節以上另行提醒 | 按 1 複誦，或讓副駕駛代答 |
| 未請求就起飛滾行 | 塔台主動說明跑道淨空並補發許可 | 不需操作 |
| 起飛後通過 1,200 呎 | 塔台移交近場台，副駕駛報到，近場台給 5,000 呎 | 可選擇複誦 |
| 請求降落（空中） | 近場台給預計跑道、左轉或右轉航向（5 度倍數）、距離與高度 | 複誦或回答無法遵守 |
| 距五邊定位點 3.5 公里內 | 近場台指示攔截五邊、聯絡塔台 | 可選擇複誦 |
| 建立五邊、距跑道頭 8.5 公里內 | 塔台主動發出落地許可 | 可選擇複誦；無法遵守＝重飛 |
| 最後進場 | 6.5 公里內未放起落架、下滑道低 1.5 度以上時提醒 | 修正 |
| 許可後加滿油門爬升 2.5 秒 | 塔台確認重飛並取消原跑道 | 依指引爬升 |
| 接地、減速至 30 節以下 | 塔台致意，副駕駛聯絡地面台 | 不需操作 |
| 緊急狀況 | 近場台指定最近機場優先落地；期間不播放他機對話 | 飛往指定機場 |

- 通話順序由 `AtcDirector` 控管：一次只讓一方說話，依字數估計時間（約每秒 5 字）後才輪到下一方；節奏使用實際時間（`GuidanceFrame.realDt`），時間加速時不會連珠炮。
- 任務進行中只處理玩家主動發起的通話與其進場許可，避免和任務提示搶話。
- 上表門檻皆為遊戲設計值；用語參考「呼號＋單位＋指示」與複誦原則簡化，不是正式管制用語（需驗證）。
- 朗讀文字一律先轉成中文數字並由固定短句組成，日後可預先產生語音檔拼接播放。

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

- T：塔台無線電選單；開啟語音指令時按住說話。選單開啟時數字鍵選擇、Esc 關閉。
- 航管等待複誦時（選單未開）：1 複誦、2 請再說一次、3 無法遵守。
- H：重複目前的下一步提示。
- 畫面：下方中央（HUD 下緣資訊列上方）。左上（任務）、右下（小地圖）、右上（設定）不佔用。

## 數值依據與待驗證事項

| 項目 | 數值 | 依據 |
|---|---|---|
| 抬輪速度 | 140 kt | 本遊戲物理實測：滿推力、CONF 1，140 kt 開始抬頭約 151 kt 離地 |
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
