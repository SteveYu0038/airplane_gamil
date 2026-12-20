import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import license from 'rollup-plugin-license';
import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';

/** 建置版本（git 短雜湊），效能基準報告用；無 git 時為 dev */
function buildId(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev';
  } catch {
    return 'dev';
  }
}

/**
 * 打包進遊戲的第三方套件允許授權（SPDX）。
 * 出現清單以外的授權（例如 GPL 等著作傳染性授權）或無授權資訊時，建置直接失敗，避免誤用。
 */
const ALLOWED_LICENSES =
  '(MIT OR ISC OR BSD-2-Clause OR BSD-3-Clause OR Apache-2.0 OR 0BSD OR Zlib OR CC0-1.0)';

export default defineConfig({
  define: {
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(buildId()),
  },
  plugins: [
    react(),
    tailwindcss(),
    // 建置時彙整所有打包進遊戲的 npm 套件授權全文，輸出 dist/THIRD_PARTY_NOTICES.txt（線上網址 /THIRD_PARTY_NOTICES.txt）
    {
      ...license({
        thirdParty: {
          includePrivate: false,
          multipleVersions: true,
          allow: {
            test: ALLOWED_LICENSES,
            failOnUnlicensed: true,
            failOnViolation: true,
          },
          output: {
            file: 'dist/THIRD_PARTY_NOTICES.txt',
            encoding: 'utf-8',
            template(dependencies) {
              const header = [
                'THIRD_PARTY_NOTICES — 第三方授權聲明',
                '',
                '本檔於建置時由 rollup-plugin-license 自動產生，列出打包進遊戲的 npm 套件與其授權全文。',
                '地圖資料、模型素材與其他外部資料的署名，見遊戲內「素材致謝」頁與 docs/asset-inventory.md。',
                '',
              ].join('\n');
              const body = dependencies
                .map((d) =>
                  [
                    '='.repeat(72),
                    `${d.name}@${d.version}`,
                    `授權：${d.license ?? '未標示'}`,
                    d.repository && typeof d.repository === 'object' && d.repository.url ? `來源：${d.repository.url}` : '',
                    '',
                    (d.licenseText ?? '（套件未附授權全文，請依上列授權識別碼查閱標準條文）').trim(),
                    d.noticeText ? `\n--- NOTICE ---\n${d.noticeText.trim()}` : '',
                  ]
                    .filter((line) => line !== '')
                    .join('\n'),
                )
                .join('\n\n');
              return `${header}\n${body}\n`;
            },
          },
        },
      }),
      apply: 'build',
    },
  ],
});
