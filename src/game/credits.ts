// 素材致謝清單：遊戲使用的外部素材與開源程式庫，依授權要求署名。
// 新增任何外部音檔、音樂、模型或貼圖時，必須在這裡登錄來源與授權（規範見 docs/audio.md）。

export interface CreditEntry {
  /** 類別，例如「音效」「背景音樂」「程式庫」 */
  category: string;
  title: string;
  author: string;
  license: string;
  url?: string;
  /** 補充說明（例如修改方式） */
  note?: string;
}

/** 本遊戲自製或程式生成、不需外部署名的內容說明 */
export const IN_HOUSE_NOTES: readonly string[] = [
  '引擎聲、機體與地面音效、座艙警示音、環境音與背景音樂，全部以瀏覽器 Web Audio API 即時合成，未使用外部音檔。',
  '座艙警示音為參考空中巴士座艙警示類型的近似合成，不是原廠錄音。',
];

export const CREDITS: readonly CreditEntry[] = [
  // 開放資料庫授權（ODbL 1.0）要求以「© OpenStreetMap contributors」署名，並連到版權頁
  {
    category: '地圖資料',
    title: 'OpenStreetMap',
    author: 'OpenStreetMap contributors',
    license: 'ODbL 1.0',
    url: 'https://www.openstreetmap.org/copyright',
    note: '城市、道路與機場細節參考 OpenStreetMap 資料製作',
  },
  { category: '程式庫', title: 'three.js', author: 'three.js authors', license: 'MIT', url: 'https://github.com/mrdoob/three.js' },
  { category: '程式庫', title: 'React', author: 'Meta Platforms, Inc. and affiliates', license: 'MIT', url: 'https://github.com/facebook/react' },
  { category: '程式庫', title: 'Lucide 圖示（lucide-react）', author: 'Lucide Contributors', license: 'ISC', url: 'https://github.com/lucide-icons/lucide' },
  { category: '程式庫', title: 'Tailwind CSS', author: 'Tailwind Labs, Inc.', license: 'MIT', url: 'https://github.com/tailwindlabs/tailwindcss' },
];
