# 北部特色建築 12 處（地標套件 v01）

第四輪世界資產優化的第二批（2026-12-23）。北部原本只有台北101 是精細模型，其他地方都是通用建築。這一批新增 12 處可以從空中認出來的建築，並做好之後中南部與離島地標共用的載入、分層與場地機制。

## 1. 畫面

截圖在雲端容器以軟體繪製拍攝，沒有後處理。

| 地點 | 圖 |
| --- | --- |
| 台北101 與南山廣場（左 main，右本批） | ![](previews/landmarks_north_v01/xinyi_before_after.jpg) |
| 中正紀念堂、國家戲劇院與國家音樂廳 | ![](previews/landmarks_north_v01/cks_memorial.jpg) |
| 圓山大飯店（日／夜） | ![](previews/landmarks_north_v01/grand_hotel.jpg) |
| 總統府、臺北大巨蛋與國父紀念館 | ![](previews/landmarks_north_v01/president_dome.jpg) |
| 臺北車站與新光摩天大樓、美麗華摩天輪 | ![](previews/landmarks_north_v01/station_miramar.jpg) |
| 國立故宮博物院、臺北表演藝術中心 | ![](previews/landmarks_north_v01/npm_tpac.jpg) |
| 淡江大橋（日／夜） | ![](previews/landmarks_north_v01/danjiang_bridge.jpg) |

## 2. 內容與尺寸來源

建物輪廓取自 Overture Maps release 2026-12-16.0 中來源為 OpenStreetMap 的圖徵（ODbL 1.0），由 `tools/blender/data/make_landmark_footprints.py` 換算成公尺，存成 `landmark_footprints_north_osm.json`。樓高優先採公開資料，其次採 OSM `height`；下表沒有列出的立面分割、屋頂曲線、顏色都是依公開外觀印象推估，需驗證。

| 代號 | 內容 | 尺寸與來源 | LOD0／LOD1 三角面 |
| --- | --- | --- | ---: |
| `grand_hotel` | 圓山大飯店主樓、門樓、後棟 | 高 87 m（[Wikipedia](https://en.wikipedia.org/wiki/Taipei_Grand_Hotel)），14 層（OSM） | 15,564／3,448 |
| `cks_memorial` | 中正紀念堂、兩廳院、牌樓、迴廊、庭園 | 主體高 70 m（[交通部觀光署](https://www.taiwan.net.tw/m1.aspx?sNo=0001090&id=73)）；兩廳院 37 m（OSM）；牌樓約 30 × 80 m 為推估，需驗證 | 55,192／8,756 |
| `presidential_office` | 總統府 | 約 140 × 85 m、日字形平面（[總統府](https://www.president.gov.tw/qrcode/06e)）；中央塔約 60 m（[總統府](https://www.president.gov.tw/qrcode/03e)） | 4,291／1,657 |
| `taipei_dome` | 臺北大巨蛋、松山文創園區、國父紀念館 | 圓頂 64 m、國父紀念館 30 m（OSM） | 23,507／5,093 |
| `miramar` | 美麗華百樂園與摩天輪（會轉動） | 直徑 70 m、離地 100 m、48 個車廂、一圈約 17 分鐘（[2004 年報導](https://www.epochtimes.com/b5/4/12/30/n763849.htm)） | 12,463／1,289 |
| `taipei_arena` | 臺北小巨蛋 | 高 38 m 為推估，需驗證 | 2,956／1,090 |
| `nanshan_plaza` | 南山廣場與裙樓 | 高 273 m（OSM） | 5,266／316 |
| `taipei_station` | 臺北車站、新光摩天大樓、亞洲廣場 | 新光 244 m、車站 30 m、亞洲廣場 98 m（OSM） | 3,739／1,364 |
| `npm` | 國立故宮博物院正館、圖書文獻大樓、行政大樓、牌樓 | 高度為推估，需驗證 | 13,690／2,410 |
| `tpac` | 臺北表演藝術中心 | 高約 63 m 為推估，需驗證 | 2,790／562 |
| `danjiang_bridge` | 淡江大橋 | 主橋 920 m、主跨 450 m（[公視新聞](https://news.pts.org.tw/article/770691)）；橋塔 211.4 m（[TVBS](https://news.tvbs.com.tw/life/2989728)）；橋面標高與寬度為推估 | 7,592／1,280 |
| `lanyang_museum` | 蘭陽博物館 | 屋面傾角與高度為推估，需驗證 | 1,718／310 |

模型沒有使用任何商標、招牌文字或照片貼圖。建模依據為著作權法第 58 條（在街道、公園、建築物之外壁或其他向公眾開放之戶外場所長期展示之美術著作或建築著作，除該條所列情形外得以任何方法利用之，見[法務部法規資料庫](https://law.moj.gov.tw/LawClass/LawAll.aspx?Pcode=J0070017)）。本段是依條文的一般理解，不是法律意見。

## 3. 建模

1. `tools/blender/landmark_lib.py`：共用零件。包含歇山、廡殿、攢尖等中式屋頂（屋面下凹曲線、翼角起翹、正脊與垂脊）、列柱、欄杆、台階，以及 16 種共用材質與程序化貼圖（`T_LMK_*`）。同一張貼圖以頂點色調出不同建築的顏色。
2. `tools/blender/build_landmarks_north.py`：12 處地標，節點為 `LM_<代號>`，子節點 `_LOD0`、`_LOD1`；摩天輪轉盤是 `LM_miramar_Wheel`，原點在輪軸。
3. 每處地標有自己的基座與向下延伸的側裙，不會在坡地上露出空隙。

重建步驟（需要 `bpy`、`shapely`、`numpy`、`pillow` 的 Python，以及 `basisu`）：

```bash
python3 tools/blender/build_landmarks_north.py LandmarksNorth_v01.blend north_raw.glb <貼圖資料夾>
node tools/assets/optimize/split-lod.mjs --base north_raw.glb base.glb
node tools/assets/optimize/split-lod.mjs north_raw.glb north_far.glb north_near.glb
node tools/assets/optimize/optimize.mjs base.glb       public/models/landmarks_base.glb
node tools/assets/optimize/optimize.mjs north_far.glb  public/models/landmarks_north.glb
node tools/assets/optimize/optimize.mjs north_near.glb public/models/landmarks_north_near.glb
```

## 4. 遊戲端

1. **分兩檔延後下載**：整套放同一檔時首次載入為 25.64 MiB，超過 24 MiB 上限。因此拆成遠景檔（LOD1，相機 42 km 內下載）與近景檔（LOD0，3.87 MiB，接近到 LOD0 切換距離的 1.35 倍才下載）。貼圖原本放在遠景檔（合計 1.47 MiB）；第三批起移到所有套件共用的 `landmarks_base.glb`（0.57 MiB），遠景檔減為 0.91 MiB，見 [landmarks-south-v01.md](landmarks-south-v01.md)。細節沒有刪減，首次載入降為 21.91 MiB（91%）。
2. **分層距離**（`qualityProfiles.landmarks`，80 m 高的建築；越高越遠，倍率 0.6～2.2）：

   | 畫質 | LOD0 | 隱藏 |
   | --- | ---: | ---: |
   | 極致 | 5.2 km | 32 km |
   | 高 | 3.6 km | 26 km |
   | 中 | 2.4 km | 18 km |
   | 低 | 1.2 km | 12 km |

3. **繪製呼叫**：同材質的所有地標放進同一個 `BatchedMesh`，逐一剔除看不到的地標。每檔最多 16 次，不會隨地標數增加。
4. **場地**（`src/sim/landmarkSites.ts`）：世界資料（`world_layout_v09.json` 起）的 `landmarks[].model` 記錄場地圓與壓平高度。場地內不放城市建築、樹木與道路，地形壓平後以 140 m 過渡。
5. **夜間**：窗光沿用逐窗亮暗，外牆與屋頂加上泛光照明（材質發光項，不新增光源），航空障礙燈閃爍。
6. 12 處都會出現在大地圖的地標清單，可設為導航目標。

### 位置調整

地理位置水平縮為 0.5 倍、建築維持 1:1，所以相鄰的地標會比實際更擠。為了避免重疊或太靠近跑道，做了三處調整：

- 南山廣場依台北101 的相對位置放置，不用縮小後的經緯度。
- 圓山大飯店北移 220 m、臺北表演藝術中心北移 200 m，讓 87 m 高的主樓離松山機場 10 跑道中心線約 590 m。
- 總統府西移 110 m，與中正紀念堂園區拉開距離。

## 5. 已知限制

1. 城市街道仍是 0.5 倍地理縮放，地標周圍的道路會在場地邊緣中斷。
2. 地標沒有碰撞判定，與現有城市建築相同。
3. 淡江大橋兩端沒有接上實際的聯絡道。
4. 夜間泛光強度為設定值，實際亮度與幀率需以 Mac 檢核為準。
