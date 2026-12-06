# 新增或匯入飛機機型說明

本模擬器支援兩種方式加入新的飛機外觀與飛行物理：

1. **遊戲內即時匯入 `.glb` / `.gltf` 資產**（不需改程式、立即可飛）
2. **將新機型永久加入開局選單**（適合長期保留的機型與專屬飛控參數）

---

## 一、在遊戲內即時匯入外部機型（`.glb` / `.gltf`）

1. 開局左上角會自動開啟 **「機庫與起飛配置 (U)」** 面板；飛行途中也可隨時按 `U` 或從右上角 **「環境與畫質設定」** 抽屜最下方打開匯入工具。
2. **選擇套用物理檔**：從 `A320neo`（大型客機）、`RJ-90`（支線噴射機）或 `DA-62`（輕型雙發螺旋槳）中挑出最接近您模型的體型與動力特性。
3. **縮放與對齊選項**：
   - **自動縮放長度（預設）**：把模型最大軸長自動縮放為設定公尺數（預設 `37 m`），並將模型最低點對齊跑道接觸面、重心自動對齊起落架。
   - **保持 1:1 原比例**：如果您的模型在 Blender 已嚴格依照「`1 公尺 = 1 單位`」建置，勾選此項即可直接採用原始尺寸。
   - **對齊朝向（0° / 90° / 180° / -90°）**：模擬器標準機頭朝向為 `-Z`；若匯入後發現機頭朝向不對，可在匯入前先選旋轉角度（例如朝 `+Z` 時改選 `180°`）。
4. 點選 **「上傳 .glb / .gltf 資產」** 即可完成替換，切換其他內建機型或點擊「還原」可隨時恢復。

---

## 二、將新機型永久加入「開局機型目錄」

若想讓匯入的模型出現在每次啟動遊戲時的 **機庫選單** 中，請依下列步驟註冊：

### 1. 放置模型檔案
將 `.glb` 檔案放入 `public/models/` 目錄，例如：`public/models/my_airliner.glb`（建議機頭朝 `-Z`、上方朝 `+Y`）。

### 2. 設定物理氣動參數（`src/sim/aircraftConfig.ts`）
可複製既有設定 `A320_CONFIG`、`REGIONAL_JET_CONFIG` 或 `LIGHT_TRAINER_CONFIG` 作為範本調整：
- `mass`、`inertia`、`reference`（參考翼面積、翼展、平均氣動弦長）
- `engines`：每個引擎的作用位置（根物件座標，公尺）與海平面靜推力（N）
- `contacts`：前輪、主輪、機腹與結構擦地接觸點（`[x, y, z]`，其中接地輪胎底端 `y = 0`）
- `gearHeight` / `bellyHeight` / `pilotEye`：起落架高度、機腹高度與駕駛艙視角眼位
- `flapSettings`：四段襟翼角度、升力／阻力參數與限速

### 3. 註冊到機型目錄（`src/sim/aircraftCatalog.ts`）
1. 在 `BuiltInAircraftId` 聯合型別加入新 ID，例如 `'my_airliner'`。
2. 在 `AIRCRAFT_CATALOG` 新增一筆條目，填入顯示名稱、`guideSpeeds`（Vr、Vapp、各段襟翼目標速、巡航速）、`camera`（追蹤與繞機距離）與 `model` 規格：

```ts
model: {
  kind: 'glb',
  url: `${BASE_URL}models/my_airliner.glb`,
  binding: 'generic', // 若模型沿用 Blender 的 Airbus_Airliner 命名可動件可改為 'airbus'
  targetSizeM: 36,    // 若為 1:1 比例可省略或依需求微調
  yawOffsetDeg: 0,
}
```

### 4. （選用）可動件綁定命名慣例（`src/scene/airbusModel.ts`）
若希望副翼、升降舵、方向舵、起落架收放、艙門與駕駛艙 PFD/ND 自動連動，可讓 Blender 模型沿用 `Ref_Pilot_Eye`、`Ref_Gear_*`、`Ctrl_Flaps_*`、`Eng_*_Fan`、`Ctrl_Wheel_*` 等節點命名並設定 `binding: 'airbus'`；否則設為 `'generic'` 即可，系統會自動完成起飛滑行、起落架貼地與縮放對齊。

### 5. 驗證
執行以下指令確認所有機型物理與自動駕駛測試通過：
```bash
npm run check
```
