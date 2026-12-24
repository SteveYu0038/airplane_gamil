import test from 'node:test';
import assert from 'node:assert/strict';
import { readGlbPoints } from './glbTestPoints';

// 駕駛座椅（v50）。模型座標：機頭朝 −Z、上為 +Y；座椅中心 |x| 0.52、坐墊前緣 z −32.33
const load = readGlbPoints(process.env.A350_GLB ?? 'public/models/airbus_a350_1000.glb');
const SEATS: [string, number][] = [['SLX_A350_Cockpit_Seat_L', -0.52], ['SLX_A350_Cockpit_Seat_R', 0.52]];

test('A350-1000 v50：胯帶繞過坐墊前緣往下收，不會停在坐墊表面', async () => {
  for (const [name, cx] of SEATS) {
    const front = (await load)(name).filter((p) => Math.abs(p[0] - cx) < 0.019 && p[2] < -32.31 && p[1] < 4.945);
    assert.ok(front.length > 30, `${name} 前緣織帶頂點 ${front.length}`);
    assert.ok(Math.min(...front.map((p) => p[1])) < 4.905, `${name} 織帶沒有收到坐墊下緣`);
  }
});

test('A350-1000 v50：腰帶兩端垂到坐墊側邊的錨點，且不超出座椅外緣 2 cm', async () => {
  for (const [name, cx] of SEATS) {
    const points = (await load)(name);
    for (const side of [-1, 1]) {
      const end = points.filter((p) => {
        const out = (p[0] - cx) * side;
        return out > 0.222 && out < 0.242 && p[1] > 4.88 && p[1] < 4.945 && p[2] > -31.96 && p[2] < -31.86;
      });
      assert.ok(end.length > 20, `${name} ${side < 0 ? '左' : '右'}端織帶頂點 ${end.length}`);
    }
  }
});
