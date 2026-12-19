# 主題島建築套件 island_kit v01（P6-Q5）

> 建立：2026-12-18｜對應計畫：世界地圖重排計畫「計畫三：虛構主題島」與「計畫四：Q5 主題島套件」
> 遊戲檔：`public/models/island_kit.glb`｜產生腳本：`tools/blender/build_island_kit.py`｜原始檔：`IslandKit_v01.blend`

## 要點

- 8 種主題、共 40 個元件，全部共用一張 2048² 圖集（底色＋夜間窗光）與單一材質 `M_Island_Atlas`，同一座島的建物可合併成少數幾次繪製呼叫。
- 壓縮後 0.49 MiB（Meshopt＋KTX2 ETC1S），遠低於驗收上限 10 MiB；最大單件為古堡 1,924 三角面。
- W4 試作島依預估配置計算：風車島約 8,700 面、藍灣島約 4,600 面，皆遠低於 B 級每座島 60,000 面的上限，W4 審閱後仍有空間再加細節。
- 設計原則：以建築風格呈現各地特色，不複製任何特定、可辨識的現代建築或地標；不放宗教符號；宗教風格建築不作為撞擊或任務目標（計畫三「設計與權利注意事項」）。
- 本批只產生套件，遊戲尚未載入；W4 放置風車島、藍灣島時才接上。

## 1. 元件清單

主題代碼即節點名稱中的 `<主題>`（`ISL_<主題>_<元件>`），每個節點的 extras 帶 `theme`。

| 主題 | 對應島嶼 | 元件 |
| --- | --- | --- |
| `NL` 荷蘭風 | 風車島 | `Windmill`（八角磚基塔身、環形平台、茅草帽頂）＋`Windmill_Sails`、`Canal_Row`（5 戶階梯山牆運河屋）、`Fort`（紅磚稜堡，泛用十七世紀造型）、`Farmhouse`（茅草四坡頂農舍）、`TulipField`（120 × 58 m 花田） |
| `GR` 地中海風 | 藍灣島 | `House_Cluster`（9 棟白牆平頂屋，2 棟藍色筒拱）、`Chapel`（藍色圓頂小禮拜堂，無十字架）、`Windmill`（白色圓塔）＋`Windmill_Sails`（8 片三角布帆）、`Harbor`（石砌碼頭、繫纜樁、有棚架的餐館） |
| `EU` 英倫歐陸風 | 古堡島 | `Castle`（主堡、4 座圓塔、城垛、門樓）、`ClockTower`（四面鐘、尖頂）、`StoneBridge`（三孔石拱橋）、`Cottage_Row`（木構架農舍） |
| `SEA` 東南亞風 | 金塔島 | `Spire_Group`（三層台基上的金色層疊尖塔＋4 座白色小塔）、`StiltHouse_Row`（高腳屋與棧道）、`Terraces`（6 階弧形梯田） |
| `ME` 中東風 | 沙丘島 | `DomeHall`（穹頂大廳與入口拱門）、`Tower`（雙陽台細高塔）、`Courtyard_Houses`（平頂土屋與捕風塔）、`Oasis`（綠洲水池） |
| `SP` 南太平洋風 | 椰影環礁 | `Overwater_Bungalows`（6 棟水上屋與 T 形棧道）、`Beach_Pavilion`（茅草涼亭）、`Outrigger`（舷外浮桿獨木舟） |
| `NO` 北歐風 | 峽灣島 | `Cabin_Row`（5 棟紅色木屋，黑瓦與草皮屋頂）、`Boathouse`（臨水船屋）、`Lighthouse`（岩基燈塔） |
| `JP` 日式風 | 櫻嶼 | `SeaGate`（海上鳥居風格門，簡潔的兩柱造型）、`Pagoda`（五重塔造型）、`Ryokan`（兩層木造旅館與露天溫泉池） |
| `Common` 共用 | 各島 | `Pier`（40 m 木棧橋）、`Boat_Sail`、`Boat_Fishing`、`Lighthouse`（紅白塔身＋守燈人小屋）、`Canal`（200 m 運河段） |
| `Tree` 植栽 | 各島 | `Palm`、`Cherry`、`Broadleaf`、`Conifer` |

- 座標：元件原點在地面中心，正面朝 Blender −Y（glTF +Z）；1 單位 = 1 m。
- 碼頭、高腳屋、水上屋的柱子向下延伸到 −3 m，放置時以海平面為 0 即可。

## 2. 可動件與 extras 介面

| 節點 | extras | 用途 |
| --- | --- | --- |
| `ISL_NL_Windmill`、`ISL_GR_Windmill` | `sails`（葉片節點名稱）、`hub`（輪轂位置，Blender 座標） | 放置塔身時一併放葉片 |
| `ISL_NL_Windmill_Sails`、`ISL_GR_Windmill_Sails` | `pivot: "hub"`、`spin_axis_blender: "+Y"` | 節點位置＝輪轂中心；在 three.js 中繞節點本地 Z 軸（glTF −Z＝Blender +Y）旋轉即為葉片轉動 |
| `ISL_Common_Lighthouse`、`ISL_NO_Lighthouse` | `lamp_z`（燈室頂高度，m） | W4 可沿用 W3 海面夜燈的閃光點 |
| 全部 `ISL_*` | `theme` | 依主題篩選 |

## 3. 圖集與夜間燈光

- `T_Island_Atlas_BaseColor`、`T_Island_Atlas_Emission`：16 × 16 格、每格 128 px，目前使用 84 格（剩 172 格供 W4 之後擴充）。
- 窗戶、燈室、鐘面與日式紙窗的發光寫在 Emission；隨機約 45%～65% 的窗戶亮燈。遊戲端依時段調整 `emissiveIntensity`（與 `city_kit` 相同做法：白天 0、黃昏與夜間 1）。
- 圖集格之間保留 3 px 內縮，避免 mipmap 取樣時混到相鄰格。

## 4. 重新產生

```bash
# 需要 Blender 5.3 Python 模組（bpy）；最後一個參數為預覽圖資料夾，可省略
python3 -I tools/blender/build_island_kit.py IslandKit_v01.blend island_kit_raw.glb <貼圖資料夾> report.json [預覽資料夾]
# 壓縮（需要 basisu）
node tools/assets/optimize/optimize.mjs island_kit_raw.glb public/models/island_kit.glb --max-size 2048
```

- 腳本以固定亂數種子產生，重複執行結果相同。`report.json` 列出每個元件的三角面、尺寸，以及 8 座島的示範配置面數。
- 預覽圖：`docs/previews/island_kit/`（Cycles 算圖，地面為示意色）。

## 5. 檢核

| 項目 | 檢核方式 |
| --- | --- |
| 套件 ≤ 10 MiB、8 種主題各 ≥ 3 件、單一材質、單件 ≤ 8,000 面、風車葉片樞軸 | `src/sim/islandKit.test.ts` |
| 每個主題全部元件 ≤ 120,000 面（B 級，預算 v2）、單件 ≤ 16,000 面、貼圖 ≤ 4096 px | `tools/perf/budget.json` → `npm run perf:budget` |

## 6. 已知限制與後續

- 細節程度以「飛機低空通過（150～500 m）」為目標，近距離（地面滑行）看會偏簡化；W4 審閱風格後可依 B 級預算增加細節，例如窗框凹凸、屋簷厚度、更多植栽變化。
- 元件沒有 LOD1；W4 依計畫只對最近 1～2 座島載入建物，其餘以地形剪影顯示。
- 色彩與比例為依一般理解的風格詮釋，非依特定實景測量。
