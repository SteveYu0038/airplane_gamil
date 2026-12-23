import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMissionCatalog } from '../game/missions/missionCatalog';
import { getAircraftEntry } from '../sim/aircraftCatalog';
import { getAirports, getWorldLayout, setWorldDataForTesting } from '../sim/terrainData';
import { loadWorldFixture } from '../sim/worldFixture';
import { cueConflict, flyWithCoach } from './coachPilot';
import type { FlightAssistCue } from './flightAssist';

// 「照教練操作可以完成教學」：以程式扮演只看教練提示、延遲 0.5 秒按鍵的玩家，飛完教學 1～4。
// 這是指引正確性的下限測試，不代表真人的操作感受（體驗仍以實機試玩為準）。

setWorldDataForTesting(loadWorldFixture());

function missionFor(id: string, aircraftId: Parameters<typeof getAircraftEntry>[0]) {
  const entry = getAircraftEntry(aircraftId);
  const catalog = buildMissionCatalog({ airports: getAirports(), landmarks: getWorldLayout()?.landmarks ?? [], aircraft: entry });
  const def = catalog.find((m) => m.id === id);
  assert.ok(def, `任務目錄應包含 ${id}`);
  return { entry, def };
}

for (const aircraftId of ['a320neo', 'light_trainer'] as const) {
  for (const missionId of ['takeoff-climb', 'basic-handling', 'circuit-main', 'approach-hualien']) {
    test(`照教練操作可完成教學：${aircraftId} ${missionId}`, () => {
      const { entry, def } = missionFor(missionId, aircraftId);
      const r = flyWithCoach(def, entry);
      assert.equal(r.status, 'completed', `停在「${r.activeObjective}」：${r.result?.failReason ?? '逾時'}`);
      if (r.touchdownFpm !== null) assert.ok(r.touchdownFpm <= 600, `接地下沉率 ${r.touchdownFpm.toFixed(0)} fpm`);
      assert.deepEqual(r.conflicts, [], '教練與「下一步」不可互相矛盾');
      assert.ok(r.overspeedSec < 1, `超速 ${r.overspeedSec.toFixed(1)} 秒`);
      assert.ok(r.stallSec < 1, `失速警告 ${r.stallSec.toFixed(1)} 秒`);
    });
  }
}

test('照教練操作可避開山區並完成台北 101 觀光（A320neo）', () => {
  const { entry, def } = missionFor('tour-taipei-101', 'a320neo');
  const r = flyWithCoach(def, entry);
  assert.equal(r.status, 'completed', `停在「${r.activeObjective}」：${r.result?.failReason ?? '逾時'}`);
});

test('矛盾判定：油門方向相反或構型動作不同才算', () => {
  const cue = (controls: Partial<FlightAssistCue['controls']>): FlightAssistCue => ({
    enabled: true,
    phaseLabel: '進場',
    heading: null,
    director: null,
    controls: { throttle: null, pitch: null, roll: null, configAction: null, ...controls },
    checklist: [],
  });
  const push = cue({ throttle: { key: 'W', label: '補油門', targetPct: 40 } });
  assert.ok(cueConflict(push, { text: '收油門至慢車', keyHint: 'S' }));
  assert.equal(cueConflict(push, { text: '前往松山' }), null);
  assert.ok(cueConflict(cue({ configAction: { key: 'G', label: '放下起落架' } }), { text: '放襟翼 2', keyHint: 'F' }));
  assert.equal(cueConflict(cue({ configAction: { key: 'F', label: '放襟翼 2' } }), { text: '放襟翼 2', keyHint: 'F' }), null);
});
