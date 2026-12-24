import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tileClearance } from './roadClearance';
import { KIND_STYLE, RoadKind, type RoadLine, type RoadTile } from './roadTiles';

const line = (kind: number, pts: number[], bridge = false): RoadLine => ({ kind, bridge, pts: Float32Array.from(pts) });
const tileOf = (...lines: RoadLine[]): RoadTile => ({ lines, areas: [], piers: [] });

test('樹木避讓：路面與路肩內擋下，外側放行；橋梁由橋面索引負責', () => {
  const half = KIND_STYLE[RoadKind.tertiary].widthM / 2;
  const c = tileClearance(tileOf(line(RoadKind.tertiary, [-3000, 100, 3000, 100]), line(RoadKind.trunk, [500, -900, 500, 900], true)));
  for (const x of [-2990, -1250, 0, 1249.9, 2990]) {
    assert.ok(c(x, 100), `路中央 ${x}`);
    assert.ok(c(x, 100 + half + 1), `路肩 ${x}`);
    assert.ok(!c(x, 100 + half + 2), `路外 ${x}`);
  }
  assert.ok(!c(500, -500));
  assert.ok(!c(9000, 9000));
});

test('樹木避讓：與逐段計算的結果一致（含斜線、跨區塊與負座標）', () => {
  let seed = 7;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lines = Array.from({ length: 60 }, () => {
    const pts = [rnd() * 6000 - 3000, rnd() * 6000 - 3000];
    for (let i = 0; i < 8; i++) pts.push(pts[pts.length - 2] + rnd() * 900 - 450, pts[pts.length - 2] + rnd() * 900 - 450);
    return line([RoadKind.primary, RoadKind.minor, RoadKind.stream][Math.floor(rnd() * 3)], pts);
  });
  const c = tileClearance(tileOf(...lines));
  let hits = 0;
  for (let n = 0; n < 4000; n++) {
    const l = lines[Math.floor(rnd() * lines.length)].pts;
    const i = Math.floor(rnd() * 8) * 2;
    const f = rnd();
    const x = l[i] + (l[i + 2] - l[i]) * f + rnd() * 24 - 12;
    const z = l[i + 1] + (l[i + 3] - l[i + 1]) * f + rnd() * 24 - 12;
    const near = Math.min(...lines.map(({ kind, pts }) => {
      let d = Infinity;
      for (let k = 0; k + 3 < pts.length; k += 2) {
        const [vx, vz] = [pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]];
        const t = Math.max(0, Math.min(1, ((x - pts[k]) * vx + (z - pts[k + 1]) * vz) / (vx * vx + vz * vz)));
        d = Math.min(d, Math.hypot(x - pts[k] - vx * t, z - pts[k + 1] - vz * t));
      }
      return d - KIND_STYLE[kind].widthM / 2 - (kind === RoadKind.stream ? 0.5 : 1.5);
    }));
    if (Math.abs(near) < 0.01) continue;
    if (near < 0) hits++;
    assert.equal(c(x, z), near < 0, `(${x}, ${z}) 距離 ${near}`);
  }
  assert.ok(hits > 500);
});
