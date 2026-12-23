import * as THREE from 'three';
import type { QualityPreset } from '../engine/qualityProfiles';
import { skyIslesDistance } from '../../sim/skyIslesLayout';
import { SKY_ISLES_LOAD_M, SKY_ISLES_QUALITY, SKY_ISLES_SOFTWARE_GL, type SkyIslesQuality } from './skyIslesSettings';
import type { SkyIsles } from './skyIsles';

/**
 * 奇幻區域入口：相機接近浮光群島時才動態載入程式與模型。
 * 未啟用或未接近時只做一次距離計算，不下載、不繪製，寫實場景的負擔不變。
 */
export interface FantasyRealmBundle {
  group: THREE.Group;
  update: (camPos: THREE.Vector3, elapsed: number, dt: number) => void;
  setEnabled: (enabled: boolean) => void;
  setQuality: (preset: QualityPreset, softwareGl: boolean) => void;
  /** 玩家飛機位置（世界座標），用於光環通過效果 */
  setCraft: (pos: THREE.Vector3) => void;
  /** 線段是否撞上奇幻區域的實體；未載入時為 null */
  hit: (from: THREE.Vector3, to: THREE.Vector3) => string | null;
  /** 狀態：off 停用、idle 未接近、loading 下載中、ready 已載入、failed 載入失敗 */
  getState: () => FantasyState;
  dispose: () => void;
}

export type FantasyState = 'off' | 'idle' | 'loading' | 'ready' | 'failed';

/** 載入失敗後的重試間隔（秒） */
const RETRY_S = 20;

export function buildFantasyRealm(): FantasyRealmBundle {
  const group = new THREE.Group();
  group.name = 'FantasyRealm';
  let enabled = true;
  let quality: SkyIslesQuality = SKY_ISLES_QUALITY.high;
  let isles: SkyIsles | null = null;
  let state: FantasyState = 'idle';
  let retryAt = 0;
  let disposed = false;
  const craft = new THREE.Vector3();
  let hasCraft = false;

  const load = (elapsed: number) => {
    state = 'loading';
    import('./skyIsles')
      .then((m) => m.SkyIsles.load(quality))
      .then((s) => {
        if (disposed) {
          s.dispose();
          return;
        }
        isles = s;
        isles.setQuality(quality);
        group.add(s.group);
        state = 'ready';
      })
      .catch((err: unknown) => {
        console.warn('[fantasy] 浮光群島載入失敗，稍後重試', err);
        state = 'failed';
        retryAt = elapsed + RETRY_S;
      });
  };

  return {
    group,
    update: (camPos, elapsed, dt) => {
      if (!enabled) return;
      if (isles) {
        isles.update(camPos, elapsed, dt, hasCraft ? craft : null);
        return;
      }
      if (state === 'loading' || (state === 'failed' && elapsed < retryAt)) return;
      if (skyIslesDistance(camPos.x, camPos.z) < SKY_ISLES_LOAD_M) load(elapsed);
    },
    setEnabled: (on) => {
      enabled = on;
      group.visible = on;
    },
    setQuality: (preset, softwareGl) => {
      quality = softwareGl ? SKY_ISLES_SOFTWARE_GL : SKY_ISLES_QUALITY[preset];
      isles?.setQuality(quality);
    },
    setCraft: (pos) => {
      craft.copy(pos);
      hasCraft = true;
    },
    hit: (from, to) => (enabled && isles ? isles.hit(from, to) : null),
    getState: () => (enabled ? state : 'off'),
    dispose: () => {
      disposed = true;
      isles?.dispose();
      isles = null;
    },
  };
}
