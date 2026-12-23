# 部署換版與快取

說明正式版更新時，玩家的瀏覽器如何取得一致的程式檔，以及載入失敗時的自動復原。

## 1. 發生過的問題（2026-12-23，Mac 檢核 6）

新版部署當下重新整理，首頁已指向新的程式檔，但該檔的回應是首頁 HTML。瀏覽器把這份錯誤內容保存下來，之後每次開啟都停在「載入遊戲程式… 0%」。

原因是兩項設定相加：

1. `wrangler.jsonc` 的 `not_found_handling` 為 `single-page-application`，找不到的檔案一律回傳首頁，狀態碼 200。
2. `public/_headers` 對 `/assets/*` 設定一年期快取（`immutable`）。這條規則也套用到「找不到檔案」的回應。

本機以 wrangler 4.177.0 實測，不存在的 `/assets/missing.js`：

| `not_found_handling` | 狀態碼 | 內容 | Cache-Control |
| --- | --- | --- | --- |
| `single-page-application` | 200 | HTML | `max-age=31536000, immutable` |
| `none` | 404 | 無 | `max-age=31536000, immutable` |

只改成 404 並不夠，錯誤仍會被保存一年，所以快取標頭也要一起改。

## 2. 現行做法

| 項目 | 設定 | 效果 |
| --- | --- | --- |
| 找不到的檔案 | `not_found_handling: "none"` | 回 404，不再以首頁代替 |
| 程式檔快取 | `/assets/*` 不自訂，使用 Cloudflare 預設的 `max-age=0, must-revalidate` 與 ETag | 每次開啟都向伺服器確認；內容沒變只回 304，不重新下載 |
| 載入失敗 | `index.html` 的 `__recoverAssets` | 略過快取重新下載本頁的程式檔，再重新整理；1 分鐘內最多 3 次，之後顯示錯誤訊息 |
| 飛行途中換版 | `src/main.tsx` 在進入遊戲 20 秒後，背景取回地圖與致謝面板 | 舊版檔案下架後，面板仍可開啟 |

預設標頭與 `not_found_handling` 的行為見 Cloudflare 文件：[Static Assets](https://developers.cloudflare.com/workers/static-assets/)、[Headers](https://developers.cloudflare.com/workers/static-assets/headers/)、[Version skew](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/)。

## 3. 驗證

以真實瀏覽器快取測試，伺服器第一次回傳 HTML 加一年期快取，之後恢復正常：

| 第一次出錯的檔案 | 修正前 | 修正後 |
| --- | --- | --- |
| 入口程式 | 停在 0% | 重新整理一次後正常啟動 |
| 遊戲主程式分包 | 停在 25%，顯示錯誤 | 重新整理一次後正常啟動 |
| 樣式檔 | 遊戲啟動但沒有樣式 | 重新整理一次後正常啟動 |
| 入口程式（一直出錯） | 停在 0% | 重試 3 次後顯示「遊戲程式下載失敗，請稍候再重新整理頁面」 |

單元測試檢查部署設定不會改回長期快取；煙霧測試 13z 檢查入口程式出錯一次後能自動復原。
