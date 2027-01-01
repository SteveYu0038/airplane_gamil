import test from 'node:test';
import assert from 'node:assert/strict';
import { LuminanceMaterial } from 'postprocessing';
import { readFileSync } from 'node:fs';
import { LUMINANCE_SAMPLE_LINE, patchLuminanceShader, REPAIR_GLSL, REPAIR_RINGS } from './postFxSanitize';

test('postprocessing 的亮度擷取著色器仍含預期的取樣程式碼（套件升級把關）', () => {
  const mat = new LuminanceMaterial(true);
  assert.ok(mat.fragmentShader.includes(LUMINANCE_SAMPLE_LINE));
});

test('插入後取樣經過 hdrSanitize，且函式宣告在 main 之前', () => {
  const src = new LuminanceMaterial(true).fragmentShader;
  const out = patchLuminanceShader(src);
  assert.ok(out);
  assert.ok(out.includes('vec4 texel=hdrSanitize(texture2D(inputBuffer,vUv));'));
  assert.ok(out.indexOf('vec4 hdrSanitize(') < out.indexOf('void main('));
  assert.equal(out.match(/void main\(/g)?.length, 1);
});

test('找不到預期程式碼時回傳 null（改用獨立一道）', () => {
  assert.equal(patchLuminanceShader('void main(){gl_FragColor=vec4(1.0);}'), null);
});

test('輸出前的異常像素修補：只改壞像素，直接取像素，並涵蓋較厚的壞像素帶', () => {
  assert.ok(REPAIR_GLSL.includes('if (!hdrBad3(inputColor.rgb)) return;'), '正常像素原樣輸出');
  assert.ok(REPAIR_GLSL.includes('texelFetch(inputBuffer, p, 0)'), '線性過濾會把相鄰的 NaN 帶進來');
  // Mac 複測的壞像素帶最厚約 66 像素（y 480～546），中央離邊緣 33 像素
  assert.ok(Math.max(...REPAIR_RINGS) > 33);
  for (let i = 1; i < REPAIR_RINGS.length; i++) assert.ok(REPAIR_RINGS[i] > REPAIR_RINGS[i - 1]);
  // 套件升級把關：合併著色器仍宣告這個變數
  const lib = readFileSync(new URL('../../../node_modules/postprocessing/build/index.js', import.meta.url), 'utf8');
  assert.match(lib, /uniform mediump sampler2D inputBuffer;/);
});
