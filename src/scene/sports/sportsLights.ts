import * as THREE from 'three';
import type { YardItem } from '../harbor/yardData';
import { nightUniforms } from '../night/nightLights';
import type { GlowPoint } from '../port/glowPoints';
import { courtLamps } from './fieldLayout';
import { SportFlag, SportKind, type SportItem } from './sportsData';

/**
 * 夜間點亮的球場：燈塔與燈桿的光點，以及被照亮的場地（加法混合的一片平面，顏色依場地種類）。
 * 哪些球場有照明、夜間是否開燈為推估與遊戲設定。
 */
const isLit = (it: SportItem): boolean => (it.flags & SportFlag.lit) > 0;

export function sportLamps(item: YardItem): GlowPoint[] {
  const it = item as SportItem;
  if (!isLit(it)) return [];
  if (it.kind === SportKind.mast) return [{ x: it.x, y: it.y + it.h, z: it.z, color: 0xf4f3ea, size: it.h * 0.42, mode: 0, phase: 0, nightOnly: 1 }];
  const [c, s] = [Math.cos(it.angle), Math.sin(it.angle)];
  const [ta, tb] = it.tilt ?? [0, 0];
  return courtLamps(it).map((m) => ({ x: it.x + m.a * c - m.b * s, y: it.y + ta * m.a + tb * m.b + m.h, z: it.z + m.a * s + m.b * c, color: 0xf2efe2, size: 2.6, mode: 0, phase: 0, nightOnly: 1 }));
}

/** 場地在燈光下的顏色（反照率）：草地、跑道與硬地球場 */
const TURF: readonly [number, number, number] = [0.085, 0.15, 0.045];
const CLAY: readonly [number, number, number] = [0.17, 0.12, 0.07];
const HARD: readonly [number, number, number] = [0.1, 0.13, 0.105];
const COLOR: Record<number, readonly [number, number, number]> = {
  [SportKind.track]: CLAY, [SportKind.soccer]: TURF, [SportKind.baseball]: TURF, [SportKind.hoops]: HARD, [SportKind.tennis]: HARD, [SportKind.roofed]: HARD, [SportKind.tee]: TURF,
};
/** 平面抬高一點才不會被地面蓋住（m） */
const LIFT_M = 0.3;

export function sportPools(items: readonly YardItem[], ox: number, oz: number): THREE.BufferGeometry | null {
  const [pos, uv, color, index]: number[][] = [[], [], [], []];
  for (const it of items as readonly SportItem[]) {
    const tint = COLOR[it.kind];
    if (!tint || !isLit(it)) continue;
    const [c, s] = [Math.cos(it.angle), Math.sin(it.angle)];
    const [ta, tb] = it.tilt ?? [0, 0];
    // 中心與半長寬；棒壘球場的原點為本壘，練習場照亮前方的落球區
    let [a0, b0, hw, hd] = [0, 0, it.w / 2 + 3, it.d / 2 + 3];
    if (it.kind === SportKind.baseball) [a0, hw, hd] = [it.w * 0.45, it.w * 0.62, it.w * 0.72];
    if (it.kind === SportKind.tee) [b0, hw, hd] = [-it.d / 2 - 28, it.w / 2 + 4, 32];
    const base = pos.length / 3;
    for (const [i, j] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
      const [a, b] = [a0 + i * hw, b0 + j * hd];
      pos.push(it.x - ox + a * c - b * s, it.y + ta * a + tb * b + LIFT_M, it.z - oz + a * s + b * c);
      uv.push(i, j);
      color.push(...tint);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  if (!index.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setIndex(index);
  return geo;
}

/** 照亮的場地：中央均勻、邊緣漸暗；不受霧影響，遠處才不會變成發亮的方塊 */
export function createSportPoolMaterial(): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, vertexColors: true });
  mat.name = 'SPT_Pool';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSpNight = nightUniforms.uNight;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSpPool;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpPool = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSpPool;\nuniform float uSpNight;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  vec2 e = smoothstep(vec2(1.0), vec2(0.62), abs(vSpPool));
  float corner = smoothstep(1.32, 0.9, length(vSpPool));
  diffuseColor = vec4(diffuseColor.rgb * vec3(1.0, 0.98, 0.92) * e.x * e.y * corner * uSpNight * 1.7, 1.0);
}`
      );
  };
  return mat;
}
