// 山區地面的分布規則（第七輪第二批）：岩壁、河床、林色與崖腳礫灘；著色器與 CPU 使用同一組常數
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LEAF, MARBLE_ZONE, ROCK, SCRUB, classifySlopeColor, cliffFoot, grassCover, marbleWeight, mountainCover, tdNoise } from './mountainRules';
import { MOUNTAIN_ALBEDO_GLSL, MOUNTAIN_WEIGHT_GLSL, WASTELAND_GLSL } from './terrainMountain';
import { patchTerrainMaterial } from './terrainSatellite';
import { LANDCOVER } from '../sim/terrainData';
import { treeDensity } from './vegetation/vegetationRules';

/** 取一片範圍的平均岩壁覆蓋（消去雜訊） */
function meanRock(slope: number, y: number, at: { x: number; z: number }, sat: { r: number; g: number; b: number } | null = null): number {
  let s = 0;
  for (let i = 0; i < 400; i++) s += mountainCover(at.x + (i % 20) * 43, y, at.z + Math.floor(i / 20) * 43, slope, 0, sat).rock;
  return s / 400;
}
const INLAND = { x: -9000, z: 80000 };
const MARBLE = { x: MARBLE_ZONE.x, z: MARBLE_ZONE.z };

test('岩壁：越陡越多，實際 45° 的林地仍是森林，大理岩區與低海拔較常裸露', () => {
  const at = (s: number) => meanRock(s, 900, INLAND);
  assert.ok(at(0.8) < 0.02, `緩坡 ${at(0.8)}`);
  assert.ok(at(1.6) < 0.4, `實際 45° ${at(1.6)}`);
  assert.ok(at(2.6) > 0.8, `懸崖 ${at(2.6)}`);
  assert.ok(at(1.4) <= at(1.8) && at(1.8) <= at(2.2));
  assert.ok(meanRock(1.7, 900, MARBLE) > at(1.7) + 0.1, '大理岩區');
  assert.ok(meanRock(1.7, 60, INLAND) > at(1.7), '低海拔');
});

test('影像分類：林地、崩塌地、海水色與殘留的雲', () => {
  assert.ok(classifySlopeColor(46, 72, 38).bare < 0.05, '森林');
  assert.ok(classifySlopeColor(176, 160, 128).bare > 0.9, '崩塌地');
  assert.ok(classifySlopeColor(40, 104, 118).bare < 0.05, '崖面上的海水色');
  assert.ok(classifySlopeColor(196, 206, 214).bare < 0.05, '偏藍的雲');
});

test('河床：低處平緩的灰綠礫石判為裸地，同色的陡坡與高山草坡不算', () => {
  // 山區河床的影像顏色（世界座標 12124, 29300）
  const bed = (slope: number, y: number) => classifySlopeColor(133, 146, 124, slope, y).bare;
  assert.ok(bed(0.08, 350) > 0.9, `河床 ${bed(0.08, 350)}`);
  assert.ok(bed(1.0, 350) < 0.2, `陡坡 ${bed(1.0, 350)}`);
  assert.ok(bed(0.08, 2500) < 0.2, `高山 ${bed(0.08, 2500)}`);
  assert.ok(classifySlopeColor(60, 88, 48, 0.05, 350).bare < 0.05, '谷地的樹林');
});

test('樹木密度：岩壁上零星、河床沒有，陡坡森林比舊規則密', () => {
  const s = { cover: LANDCOVER.forest, veg: 1, canopy: 0.7, elevation: 600, slope: 1.6, z: 50000 };
  const old = treeDensity(s);
  assert.ok(treeDensity({ ...s, rock: 0, bare: 0 }) > old * 1.5);
  assert.ok(treeDensity({ ...s, rock: 1, bare: 0 }) < 0.08);
  assert.ok(treeDensity({ ...s, slope: 0.1, rock: 0, bare: 1 }) < 0.05);
  // 高山：深色處是林，亮處是箭竹草坡，兩者都還有樹
  const alp = { ...s, cover: LANDCOVER.alpine, elevation: 2480, slope: 0.5, rock: 0, bare: 0 };
  assert.ok(treeDensity({ ...alp, canopy: 1 }) > treeDensity({ ...alp, canopy: 0 }) * 1.5);
  assert.ok(treeDensity({ ...alp, canopy: 0 }) > 0.15);
});

test('崖腳礫灘：只在大理岩區、靠海、後方是陡崖的低處', () => {
  const cliff = (x: number) => (x < 0 ? -5 : x < 60 ? 2 + x * 0.05 : 5 + (x - 60) * 2.2);
  const h = (x: number) => cliff(x - MARBLE.x);
  assert.ok(cliffFoot(MARBLE.x + 30, MARBLE.z, 3.5, h) > 0.9);
  assert.equal(cliffFoot(MARBLE.x + 30, MARBLE.z, 40, h), 0, '太高');
  assert.equal(cliffFoot(MARBLE.x + 30, MARBLE.z, 3.5, (x) => (x < MARBLE.x ? -5 : 3)), 0, '後方沒有陡崖');
  assert.equal(cliffFoot(-60000, 80000, 3.5, (x) => cliff(x + 60030)), 0, '大理岩區以外');
  assert.equal(marbleWeight(MARBLE.x + MARBLE_ZONE.radiusM * 1.1, MARBLE.z), 0);
});

test('雜訊：輸出在 0～1 之間且連續', () => {
  for (let i = 0; i < 500; i++) {
    const x = i * 0.37 - 80;
    const v = tdNoise(x, 12.3);
    assert.ok(v >= 0 && v <= 1);
    assert.ok(Math.abs(tdNoise(x + 0.001, 12.3) - v) < 0.01);
  }
});

test('著色器：門檻與林色取自同一組常數，並已接入地形材質', () => {
  for (const c of [ROCK.slope, ROCK.marble, ROCK.low, ROCK.bare, ROCK.alpine, ROCK.patchNoise, ROCK.streakNoise]) assert.ok(MOUNTAIN_ALBEDO_GLSL.includes(c.toFixed(3)), `缺少 ${c}`);
  for (const c of Object.values(LEAF)) assert.ok(MOUNTAIN_ALBEDO_GLSL.includes(`vec3(${c.map((v) => v.toFixed(3)).join(', ')})`));
  for (const c of [SCRUB.cover, SCRUB.bare, SCRUB.patch]) assert.ok(WASTELAND_GLSL.includes(c.toFixed(3)), `缺少 ${c}`);
  for (const c of [SCRUB.coast0, SCRUB.coast1]) assert.ok(MOUNTAIN_ALBEDO_GLSL.includes(c.toFixed(3)), `缺少 ${c}`);
  // 分支內不可取螢幕導數（各像素走不同分支時結果未定義），一律在分支外算好
  const inside = MOUNTAIN_ALBEDO_GLSL.slice(MOUNTAIN_ALBEDO_GLSL.indexOf('if (tdMtn'));
  assert.ok(!/dFd[xy]|fwidth/.test(inside));
  const mat = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
  patchTerrainMaterial(mat);
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
  assert.ok(shader.fragmentShader.includes(MOUNTAIN_WEIGHT_GLSL) && shader.fragmentShader.includes(MOUNTAIN_ALBEDO_GLSL) && shader.fragmentShader.includes(WASTELAND_GLSL));
  assert.ok(shader.uniforms.uMtnRock && shader.uniforms.uMtnCanopy && shader.uniforms.uMtnReady);
});

test('低地荒地的草被：裸露越高草越少，海岸草地多半有草，且成片分布', () => {
  const mean = (bare: number | null) => {
    let sum = 0;
    for (let i = 0; i < 900; i++) sum += grassCover((i % 30) * 53 - 40000, Math.floor(i / 30) * 59 + 60000, bare);
    return sum / 900;
  };
  const [none, half, full, coast] = [mean(0), mean(0.5), mean(1), mean(null)];
  assert.ok(none > 0.9 && half < none && full < half, `${none} ${half} ${full}`);
  assert.ok(full > 0.05 && full < 0.55 && coast > 0.6 && coast < none, `${full} ${coast}`);
});
