import test from 'node:test';
import assert from 'node:assert/strict';
import {
  airportDesignators,
  airportName,
  airportShortName,
  bearingTo,
  headingDiff,
  normalizeHeading,
  relativeBearingDeg,
  runwayDesignator,
  runwayDesignators,
} from './core';
import { buildPois } from '../game/navMath';
import { runwayEnds } from '../guidance/navMath';
import { getAirports, setWorldDataForTesting } from '../sim/terrainData';
import { loadWorldFixture } from '../sim/worldFixture';

test('共用導航核心：角度、方位與跑道編號', () => {
  assert.equal(normalizeHeading(-90), 270);
  assert.equal(normalizeHeading(720), 0);
  assert.equal(headingDiff(350, 10), 20);
  assert.equal(headingDiff(10, 350), -20);
  assert.equal(relativeBearingDeg(180, 0), 180, '正後方為 +180');
  assert.equal(bearingTo(0, 0, 0, -100), 0, '−Z 為北');
  assert.equal(bearingTo(0, 0, 100, 0), 90);
  assert.equal(bearingTo(5, 5, 5, 5), 0, '同一點回傳 0');
  assert.equal(runwayDesignator(0), '36');
  assert.equal(runwayDesignator(354), '35');
  assert.equal(runwayDesignator(356), '36');
  assert.equal(runwayDesignator(63.1), '06');
  assert.deepEqual(runwayDesignators(100), ['10', '28']);
});

test('共用導航核心：機場名稱以世界資料為優先，未填則用對照表，未知代碼顯示代碼', () => {
  assert.equal(airportName('songshan'), '松山機場');
  assert.equal(airportShortName('songshan'), '松山');
  assert.equal(airportName({ id: 'kaohsiung', name: '高雄小港機場', short_name: '小港' }), '高雄小港機場');
  assert.equal(airportShortName({ id: 'kaohsiung', name: '高雄小港機場', short_name: '小港' }), '小港');
  assert.equal(airportName('unknown_x'), 'unknown_x');
  assert.deepEqual(airportDesignators({ heading_deg: 63.1 }), ['06', '24']);
  assert.deepEqual(airportDesignators({ heading_deg: 63.1, designators: ['05', '23'] }), ['05', '23'], '資料指定的編號優先');
});

test('地圖與指引對每座機場的名稱與跑道編號一致（世界資料）', () => {
  setWorldDataForTesting(loadWorldFixture());
  try {
    const airports = getAirports();
    const pois = buildPois(null, airports);
    for (const a of airports) {
      const poi = pois.find((p) => p.id === `apt_${a.id}`)!;
      const ends = runwayEnds(a);
      assert.equal(poi.name, ends[0].airportName, `${a.id} 名稱不一致`);
      assert.deepEqual(poi.runway!.designators, [ends[0].runway, ends[1].runway], `${a.id} 跑道編號不一致`);
    }
  } finally {
    setWorldDataForTesting(null);
  }
});
