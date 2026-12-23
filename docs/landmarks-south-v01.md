# 中南部與離島特色建築 16 處（地標套件 v01）

第四輪世界資產優化的第三批（2026-12-23）。沿用[北部地標](landmarks-north-v01.md)的載入、分層與場地機制，新增臺中、彰化、南投、臺南、高雄、屏東與金門共 16 處建築，並把所有地標的貼圖集中成一個共用檔。高雄 85 大樓與鵝鑾鼻燈塔原本是方塊組成的簡化模型，本批改為精細模型；高雄港起重機同時重做。

## 1. 畫面

截圖在雲端容器以軟體繪製拍攝，沒有後處理。

| 地點 | 圖 |
| --- | --- |
| 高雄 85 大樓與高雄展覽館（日／夜） | ![](previews/landmarks_south_v01/kaohsiung_85.jpg) |
| 高雄流行音樂中心、衛武營國家藝術文化中心 | ![](previews/landmarks_south_v01/music_weiwuying.jpg) |
| 國家體育場（世運主場館）、蓮池潭龍虎塔 | ![](previews/landmarks_south_v01/stadium_dragon.jpg) |
| 佛陀紀念館（日／夜） | ![](previews/landmarks_south_v01/buddha_museum.jpg) |
| 奇美博物館、赤崁樓 | ![](previews/landmarks_south_v01/chimei_chihkan.jpg) |
| 安平古堡、鵝鑾鼻燈塔 | ![](previews/landmarks_south_v01/anping_eluanbi.jpg) |
| 臺中國家歌劇院、八卦山大佛 | ![](previews/landmarks_south_v01/theater_buddha.jpg) |
| 中台禪寺、慈恩塔 | ![](previews/landmarks_south_v01/chungtai_cien.jpg) |
| 莒光樓、高雄港起重機 | ![](previews/landmarks_south_v01/juguang_port.jpg) |

## 2. 內容與尺寸來源

建物輪廓取自 Overture Maps release 2026-12-16.0 中來源為 OpenStreetMap 的圖徵（ODbL 1.0），由 `tools/blender/data/make_landmark_footprints.py south` 換算成公尺，存成 `landmark_footprints_south_osm.json`。表中沒有註明來源的高度、立面分割、屋面曲線與顏色，都是依公開外觀印象推估，需驗證。

| 套件 | 代號 | 內容 | 尺寸與來源 | LOD0／LOD1 三角面 |
| --- | --- | --- | --- | ---: |
| `central` | `taichung_theater` | 臺中國家歌劇院 | 地上 6 層（[Arup](https://www.arup.com/zh-Hant/projects/the-national-taichung-theater)）；建模高度 38 m 為推估 | 10,338／1,492 |
| `central` | `changhua_buddha` | 八卦山大佛、大佛寺、九龍池廣場 | 像高七丈二尺（約 22 m）、底座六層（[交通部觀光署](https://www.taiwan.net.tw/m1.aspx?id=2154&sNo=0001113)） | 22,339／4,883 |
| `central` | `chungtai_monastery` | 中台禪寺 | 高 136 m（[Wikipedia](https://en.wikipedia.org/wiki/Chung_Tai_Chan_Monastery)） | 13,144／2,598 |
| `central` | `cien_pagoda` | 慈恩塔（日月潭） | 塔高 46 m（[交通部觀光署](https://www.taiwan.net.tw/m1.aspx?id=2505&sNo=0001016)） | 22,354／3,286 |
| `south` | `chimei_museum` | 奇美博物館、阿波羅噴泉廣場、水池與橋 | 高度為推估 | 19,228／4,637 |
| `south` | `chihkan_tower` | 赤崁樓（海神廟、文昌閣、御碑） | 高度為推估 | 9,690／1,810 |
| `south` | `anping_fort` | 安平古堡（紅磚台座、展示館、瞭望塔） | 高度為推估 | 7,893／1,681 |
| `south` | `eluanbi_lighthouse` | 鵝鑾鼻燈塔、槍眼圍牆、壕溝與附屬建物 | 塔高 21.4 m（[中央社](https://www.cna.com.tw/news/acul/202207160150.aspx)） | 6,466／1,443 |
| `kaohsiung` | `kaohsiung_85` | 高雄 85 大樓 | 屋頂 347.5 m、尖頂 378 m、裙樓 50 m（OSM `height`） | 4,462／1,851 |
| `kaohsiung` | `kaohsiung_exhibition` | 高雄展覽館 | 高 27 m（OSM `height`）；屋面波數為推估 | 3,936／636 |
| `kaohsiung` | `kaohsiung_music` | 高雄流行音樂中心（高低塔、展演廳、六角形屋頂展演設施） | 高度為推估 | 14,034／3,070 |
| `kaohsiung` | `weiwuying` | 衛武營國家藝術文化中心 | 屋面約 35,000 m²（[Wikipedia](https://en.wikipedia.org/wiki/National_Kaohsiung_Center_for_the_Arts)）；高度 35 m 為推估 | 15,954／2,362 |
| `kaohsiung` | `kaohsiung_stadium` | 國家體育場（太陽能板屋面、跑道與草皮） | 太陽能板 8,844 片、約 14,150 m²（[DETAIL](https://www.detail.de/de_en/solar-reptile-14497)）；高度為推估 | 22,834／2,642 |
| `kaohsiung` | `dragon_tiger` | 蓮池潭龍虎塔、九曲橋、春秋閣 | 塔七層、九曲橋（[交通部觀光署](https://www.taiwan.net.tw/m1.aspx?id=2149&sNo=0001016)）；高度為推估 | 45,236／9,144 |
| `kaohsiung` | `buddha_museum` | 佛陀紀念館（禮敬大廳、八塔、本館、佛光大佛） | 大佛總高 108 m、像高 40 m（[遠見](https://www.gvm.com.tw/article/18819)） | 77,354／14,026 |
| `island` | `juguang_tower` | 莒光樓（金門） | 3 層（[Wikipedia](https://en.wikipedia.org/wiki/Juguang_Tower)）；高度為推估 | 8,546／1,418 |

模型沒有使用商標、招牌文字或照片貼圖；建模的法律依據說明見 [landmarks-north-v01.md](landmarks-north-v01.md) 第 2 節。

## 3. 建模與重建步驟

`tools/blender/build_landmarks_south.py` 一次輸出四個分區套件，材質與零件沿用 `landmark_lib.py`。需要 `bpy`、`shapely`、`numpy`、`pillow` 的 Python，以及 `basisu`：

```bash
python3 tools/blender/build_landmarks_north.py LandmarksNorth_v01.blend raw_north.glb <貼圖資料夾>
python3 tools/blender/build_landmarks_south.py LandmarksSouth_v01.blend raw_ <貼圖資料夾>
# 共用材質檔：由含全部 16 種材質的北部套件產生
node tools/assets/optimize/split-lod.mjs --base raw_north.glb base.glb
node tools/assets/optimize/optimize.mjs base.glb public/models/landmarks_base.glb
# 各套件：north、central、south、kaohsiung、island
node tools/assets/optimize/split-lod.mjs raw_<套件>.glb far.glb near.glb
node tools/assets/optimize/optimize.mjs far.glb  public/models/landmarks_<套件>.glb
node tools/assets/optimize/optimize.mjs near.glb public/models/landmarks_<套件>_near.glb
python3 -I tools/world/build_world_v10.py public/world
```

## 4. 遊戲端

1. **共用貼圖檔**：原本每個套件的遠景檔都帶一份相同的貼圖（約 0.57 MiB）。現在貼圖只放在 `landmarks_base.glb`，套件只有幾何並依材質名稱共用；少下載四份重複貼圖，顯示記憶體也只占一份。北部兩檔合計 1.48 MiB，與拆分前相同，所以首次載入沒有增加。
2. **檔案大小**（遠景檔在 42 km 內下載，近景檔在接近 LOD0 切換距離時下載）：

   | 套件 | 遠景檔 | 近景檔 |
   | --- | ---: | ---: |
   | `north` | 0.91 MiB | 3.87 MiB |
   | `central` | 0.42 MiB | 1.84 MiB |
   | `south` | 0.30 MiB | 1.12 MiB |
   | `kaohsiung` | 1.07 MiB | 4.89 MiB |
   | `island` | 0.06 MiB | 0.24 MiB |

3. **世界資料** `world_layout_v10.json`：由 `build_world_v10.py` 從 v09 複製後新增 16 處地標；莒光樓用金門區域的 1:1 投影。單元測試會檢查所有場地互不重疊、也不壓到跑道。
4. **鵝鑾鼻燈塔**：塔身改用套件模型，旋轉光束仍由 `southLandmarks.ts` 在夜間產生。
5. **高雄港起重機**：由方塊組合改為有桁架門架、塔架、拉桿、機房、駕駛室與吊具的岸肩起重機，夜間有投光燈。尺寸取大型貨櫃起重機的一般規格，需驗證。每座起重機有混凝土碼頭面與後線貨櫃場。位置沿港區南側岸線自動找船席，並避開高雄機場跑道延伸線兩側 650 m（起重機高 74 m），舊版則是散布在愛河口與 85 大樓附近。

### 位置調整

高雄展覽館實際在 85 大樓西南方約 460 m。地理位置縮為 0.5 倍後兩棟會重疊，維持實際距離則會落在港區水面，所以改放在 85 大樓正南方 270 m 的陸地上。

## 5. 已知限制

1. 地標沒有碰撞判定，與現有城市建築相同。
2. 蓮池潭只做龍虎塔周邊水域，岸線為示意；春秋閣與龍虎塔的距離縮短。
3. 佛陀紀念館、中台禪寺位在坡地，場地壓平後周圍會有較陡的人工坡面。
4. 高雄港只有起重機與貨櫃，沒有停靠中的貨櫃輪。
5. 高雄流行音樂中心與展覽館靠近岸線，場地壓平會填平一小段水面。
6. 夜間泛光強度與幀率需以 Mac 檢核為準。
