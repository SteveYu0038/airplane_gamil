import test from 'node:test';
import assert from 'node:assert/strict';
import { CAR_GAP_M, FLOW_DT_S, FLOW_PER_CYCLE, FLOW_WRAP, flowAt, laneCapacity, simulateLane, travelTime, type FlowCar, type FlowPoint, type FlowStop, type LaneFlow } from './signalFlow';
import { SIGNAL_CYCLE_S, YELLOW_S, signalState } from './signalPlan';

const TOTAL = 1500;
const SPEED = 12;
const STOPS: FlowStop[] = [
  { s: 300, greenAt: 10, greenS: 45 },
  { s: 700, greenAt: 60, greenS: 30 },
  { s: 1180, greenAt: 35, greenS: 40 },
];
const cars = (n: number): FlowCar[] => Array.from({ length: n }, (_, j) => ({ length: j % 5 === 4 ? 11 : 4.6, enter: ((j + 0.3) * SIGNAL_CYCLE_S) / n }));

/** 時間 t 時車道上所有車輛的位置（不含尚未進入與已離開的） */
function at({ table, span }: LaneFlow, n: number, t: number): Array<{ s: number; brake: boolean; j: number }> {
  const out: FlowPoint = { s: 0, brake: false };
  const cycle = Math.floor(t / SIGNAL_CYCLE_S);
  const list: Array<{ s: number; brake: boolean; j: number }> = [];
  for (let j = 0; j < n; j++) {
    for (let lap = 0; lap < span; lap++) {
      flowAt(table, j * span * FLOW_PER_CYCLE, span, lap, cycle, t - cycle * SIGNAL_CYCLE_S, out);
      if (out.s > 0.01 && out.s < TOTAL) list.push({ s: out.s, brake: out.brake, j });
    }
  }
  return list.sort((a, b) => a.s - b.s);
}

test('車輛不重疊、不後退、不闖紅燈，紅燈時停在停止線後方並亮煞車燈', () => {
  let waited = 0;
  for (const n of [1, 4, 9]) {
    const list = cars(n);
    const flow = simulateLane(list, STOPS, TOTAL, SPEED);
    assert.ok(FLOW_WRAP % flow.span === 0, '時間循環時不會跳動');
    const samples = flow.span * FLOW_PER_CYCLE;
    for (let t = 0; t < SIGNAL_CYCLE_S; t += 0.5) {
      const now = at(flow, n, t);
      for (let i = 1; i < now.length; i++) {
        const gap = now[i].s - now[i - 1].s - (list[now[i].j].length + list[now[i - 1].j].length) / 2;
        assert.ok(gap > CAR_GAP_M - 0.35, `N=${n}、${t} 秒：淨距 ${gap.toFixed(2)} m`);
      }
      for (const g of STOPS) {
        // 紅燈亮起 2 秒後：車頭不在停止線前方剛起步的位置
        const front = now.filter((c) => c.s + list[c.j].length / 2 < g.s && g.s - c.s - list[c.j].length / 2 < 1.5);
        if (signalState(g.greenAt, g.greenS, t) === 2 && front.length) {
          waited++;
          // 起步前一刻鬆開煞車，因此只檢查紅燈中段
          if (signalState(g.greenAt, g.greenS, t - 4) === 2 && signalState(g.greenAt, g.greenS, t + 4) === 2) assert.ok(front[0].brake, '停等時亮煞車燈');
        }
      }
    }
    for (let j = 0; j < n; j++) {
      const half = list[j].length / 2;
      for (let i = 1; i < samples; i++) {
        const [a, b] = [flow.table[j * samples + i - 1], flow.table[j * samples + i]];
        assert.ok(b >= a - 1e-4, '不後退');
        for (const g of STOPS) {
          if (a + half < g.s - 0.2 && b + half > g.s + 0.2) {
            // 通過停止線的時刻是綠燈或黃燈
            const t = (i - 1 + (g.s - half - a) / (b - a)) * FLOW_DT_S;
            assert.ok(signalState(g.greenAt, g.greenS, t) < 2, `第 ${j} 輛在紅燈時通過 ${g.s} m 的停止線`);
          }
        }
      }
    }
  }
  assert.ok(waited > 50, `有車輛停等：${waited}`);
});

test('同一份表格每個週期重複：第 k 個週期進入的車晚 k 個週期走過相同的位置', () => {
  const flow = simulateLane(cars(3), STOPS, TOTAL, SPEED);
  assert.ok(flow.span > 1);
  const [a, b]: FlowPoint[] = [{ s: 0, brake: false }, { s: 0, brake: false }];
  for (const t of [3, 41, 77.7]) {
    flowAt(flow.table, 0, flow.span, 1, 5, t, a);
    flowAt(flow.table, 0, flow.span, 0, 6, t, b);
    assert.deepEqual(a, b);
  }
  // 週期計數循環時（FLOW_WRAP → 0）連續
  flowAt(flow.table, 0, flow.span, 0, FLOW_WRAP - 1, SIGNAL_CYCLE_S - 1e-6, a);
  flowAt(flow.table, 0, flow.span, 0, 0, 0, b);
  const last = flow.table[flow.span * FLOW_PER_CYCLE - 1];
  assert.ok(Math.abs(a.s - b.s) < 0.01 || (a.s > TOTAL && b.s === 0) || a.s === last);
});

test('沒有紅燈時以自由車速行駛；全程時間估計包含停等', () => {
  const flow = simulateLane([{ length: 4.6, enter: 2 }], [], TOTAL, SPEED);
  assert.ok(Math.abs(flow.table[20] - (20 * FLOW_DT_S - 2) * SPEED) < 0.5, String(flow.table[20]));
  assert.equal(travelTime([], TOTAL, SPEED), TOTAL / SPEED);
  assert.ok(travelTime(STOPS, TOTAL, SPEED) > TOTAL / SPEED + 30);
});

test('車道容量由最短的綠燈決定：綠燈與黃燈時間內可通過的車輛數', () => {
  const n = laneCapacity(STOPS, 6, SPEED);
  assert.ok(n >= 8 && n <= (30 + YELLOW_S) / 1.9, String(n));
  assert.ok(laneCapacity([{ s: 0, greenAt: 0, greenS: 60 }], 6, SPEED) > n);
  assert.equal(laneCapacity([{ s: 0, greenAt: 0, greenS: 3 }], 6, SPEED), 1);
});
