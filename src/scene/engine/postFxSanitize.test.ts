import test from 'node:test';
import assert from 'node:assert/strict';
import { LuminanceMaterial } from 'postprocessing';
import { LUMINANCE_SAMPLE_LINE, patchLuminanceShader } from './postFxSanitize';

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
