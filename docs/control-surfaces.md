# 客機操縱面共用綁定（A350-1000 精細化 F3）

自 2026-12-20 起，A320neo 與 A350-1000 的操縱面由同一套程式驅動：`src/scene/controlSurfaceRig.ts`（鉸鏈工具在 `src/scene/hingeParts.ts`）。各機型只需提供節點名稱表（`airbusModel.ts` 的 `A320_CONTROL_SURFACES`、`A350_CONTROL_SURFACES`）。

## 1. 模型規格

- 每個操縱面是 `<名稱>_Hinge` 空節點下的同名網格，網格相對鉸鏈為單位變換。
- 繞本地 X（沿鉸鏈線）旋轉：正轉＝後緣向下；方向舵本地 X 朝上，正轉＝後緣朝 +X；前緣裝置負轉＝前緣向下。
- 參數依序讀網格本身、再讀父節點 `_Hinge` 的 extras（A320neo 放在網格上，A350-1000 放在 `_Hinge` 上）：

| extras | 用途 | 預設 |
| --- | --- | --- |
| `deflect_min_deg`／`deflect_max_deg` 或 `travel_min_deg`／`travel_max_deg` | 行程（度） | 主操縱面 ±30；擾流板 −60～0；襟翼 −10～45；縫翼 ±40 |
| `slide_aft_m` | 襟翼全放（40°）時向後滑出距離 | 0.4 m |
| `deploy_rot_deg` | 前緣裝置全放旋轉角 | −22° |
| `deploy_translate_local_m` | 前緣裝置全放平移（Blender 本地軸 [x, y, z]，+Y 向前） | [0, 0.22, −0.10] |

## 2. 動作

| 操縱面 | 輸入（`physics.controls`） | 說明 |
| --- | --- | --- |
| 副翼 | `aileronDeg` | 右滾指令：左副翼下偏、右副翼上偏 |
| 升降舵 | `elevatorDeg` | 兩側同向 |
| 方向舵 | `rudderDeg` | 物理正值＝尾翼受力朝 +x，後緣朝 −x |
| 擾流板 | `spoiler`（0～1）＋ `aileronDeg` | 減速板最多上偏 50°；列入 `rollSpoilers` 的擾流板在副翼上偏那一側協助滾轉，取兩者較大值 |
| 襟翼 | `flapDeg` | 旋轉並依比例向後滑出（近似 Fowler 襟翼） |
| 前緣縫翼／下垂前緣 | `physics.flaps`（手柄檔位） | 離開 0 檔即放出，約 6 秒放完 |

A350-1000：外側擾流板 3～7 協助滾轉，每度副翼指令上偏 1.2°、最多 35°；內／外側襟翼向後滑出 0.85／0.75 m；下垂前緣轉 −18°；縫翼轉 −22° 並前移 0.22 m、下移 0.10 m。以上皆為依公開資料推估的視覺參數（需驗證），不影響飛行物理。

## 3. 測試

`src/scene/controlSurfaceRig.test.ts`：副翼反向與行程夾限、滾轉輔助只在副翼上偏側、減速板優先、襟翼滑出方向、縫翼依 extras 旋轉與平移、兩個機型 GLB 都含名稱表內全部節點與 `_Hinge`、A350 前緣裝置行程為負角。

## 4. 已知限制

- A350-1000 尾翼圖樣貼在垂直尾翼與方向舵合併後的表面，方向舵偏轉時跨在方向舵上的圖樣不會跟著轉。
- 沒有模擬 A350 的副翼隨襟翼下垂、擾流板隨襟翼下垂（Adaptive Dropped Hinge Flap）等功能（需驗證後再加）。
- 襟翼滑軌整流罩沿用 v01，不會隨襟翼移動。
