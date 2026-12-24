import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 主儀表板、顯示器框與遮光罩（v52）。模型座標：機頭朝 −Z、上為 +Y，機長在 −X
const load = readGlbPoints(process.env.A350_GLB ?? 'public/models/airbus_a350_1000.glb');
const part = async (name: string) => (await load)(`SLX_A350_Cockpit_${name}`);
const SCREENS = ['PFD_L', 'ND_L', 'EWD', 'ND_R', 'PFD_R', 'SD'];
const range = (values: number[]) => [Math.min(...values), Math.max(...values)];

test('A350-1000 v52：六面顯示器各有獨立的圓角框，相鄰框之間留縫', async () => {
  const bezels = await part('Bezels');
  let previous = -Infinity;
  for (const name of SCREENS) {
    const screen = await part(name);
    const [x0, x1] = range(screen.map((p) => p[0]));
    const [y0, y1] = range(screen.map((p) => p[1]));
    const near = bezels.filter((p) => p[0] > x0 - 0.015 && p[0] < x1 + 0.015 && p[1] > y0 - 0.016 && p[1] < y1 + 0.018);
    // 框面在螢幕前方；螢幕平面每升高 1 m 往機頭方向退 0.19 m
    const front = near.filter((p) => {
      const plane = screen[0][2] - (p[1] - screen[0][1]) * 0.19;
      return p[2] - plane > 0.006;
    });
    assert.ok(front.length > 150, `${name} 框面頂點 ${front.length}`);
    const [f0, f1] = range(front.map((p) => p[0]));
    const [g0, g1] = range(front.map((p) => p[1]));
    assert.ok(f0 < x0 - 0.01 && f1 > x1 + 0.01, `${name} 框寬 ${f0}～${f1}`);
    assert.ok(front.every((p) => Math.min(p[0] - f0, f1 - p[0]) + Math.min(p[1] - g0, g1 - p[1]) > 0.0025), `${name} 外角是直角`);
    if (name !== 'SD') {
      assert.ok(f0 - previous > 0.001, `${name} 與左側的框沒有縫`);
      previous = f1;
    }
  }
});

test('A350-1000 v52：顯示器框後方有襯板，縫裡不會看穿到地板', async () => {
  const bezels = await part('Bezels');
  const [ewd] = [await part('EWD')];
  const behind = bezels.filter((p) => {
    const plane = ewd[0][2] - (p[1] - ewd[0][1]) * 0.19;
    return p[2] - plane < -0.0035 && p[2] - plane > -0.006;
  });
  const [x0, x1] = range(behind.map((p) => p[0]));
  const [y0, y1] = range(behind.map((p) => p[1]));
  assert.ok(x0 < -0.84 && x1 > 0.84, `襯板寬 ${x0}～${x1}`);
  assert.ok(y0 < 4.71 && y1 > 5.245, `襯板高 ${y0}～${y1}`);
});

test('A350-1000 v52：遮光罩前緣軟墊有一整排車縫線', async () => {
  // 針腳高出軟墊 0.5 mm；兩端各內縮 0.9 mm，左右對稱、間距 8 mm
  const xs = (await part('Glareshield')).filter((p) => p[1] > 5.36 && p[2] > -32.93).map((p) => p[0]);
  for (let k = 0; k < 305; k += 1) {
    const x = -1.22 + (k + 0.5) * 0.008;
    assert.ok(xs.filter((v) => Math.abs(v - (x - 0.0026)) < 0.0002).length >= 2, `x ${x.toFixed(3)} 缺針`);
  }
});
