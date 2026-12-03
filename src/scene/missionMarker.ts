import * as THREE from 'three';
import type { MissionGuidance } from '../game/missions/missionTypes';
import { sampleTerrainHeight, WORLD_CONFIG } from '../sim/terrainData';

// 任務目標的 3D 標記：洋紅色光柱（遠處也看得到）＋目標高度的光環（航點半徑或環繞半徑）。
// 只用 3 個網格、2 個材質，不投影、不受霧影響；沒有進行中的任務時整組隱藏。

const COLOR = new THREE.Color(0xff3df0);
const FEET_TO_METERS = 0.3048;
/** 光柱最小寬度（公尺），遠處依距離放大，維持約 0.25° 的視角寬度 */
const BEAM_MIN_RADIUS_M = 14;
const BEAM_ANGULAR_RADIUS = 0.0022;
/** 落地目標接近到此距離內時隱藏光柱，避免干擾拉平 */
const LANDING_HIDE_DISTANCE_M = 1500;

export class MissionMarker {
  public readonly group = new THREE.Group();
  private readonly beam: THREE.Mesh;
  private readonly beamCore: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly beamMaterial: THREE.MeshBasicMaterial;
  private readonly ringMaterial: THREE.MeshBasicMaterial;

  constructor() {
    this.group.name = 'MissionMarker';
    this.group.visible = false;

    this.beamMaterial = new THREE.MeshBasicMaterial({
      color: COLOR,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: COLOR,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });

    // 高度 1、底部在原點的圓柱，依目標高度縮放
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
    beamGeo.translate(0, 0.5, 0);
    this.beam = new THREE.Mesh(beamGeo, this.beamMaterial);
    this.beamCore = new THREE.Mesh(beamGeo, this.beamMaterial);
    this.beam.frustumCulled = false;
    this.beamCore.frustumCulled = false;
    this.beam.renderOrder = 5;
    this.beamCore.renderOrder = 5;

    // 半徑 1 的平躺圓環，依航點半徑縮放（管徑隨之等比放大）
    const ringGeo = new THREE.TorusGeometry(1, 0.012, 6, 128);
    ringGeo.rotateX(Math.PI / 2);
    this.ring = new THREE.Mesh(ringGeo, this.ringMaterial);
    this.ring.frustumCulled = false;
    this.ring.renderOrder = 5;

    this.group.add(this.beam, this.beamCore, this.ring);
  }

  public update(guidance: MissionGuidance | null, cameraPos: THREE.Vector3, elapsedSec: number): void {
    if (!guidance) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;

    const ground = Math.max(sampleTerrainHeight(guidance.x, guidance.z), WORLD_CONFIG.waterLevel);
    const markerY = Math.max(ground + 30, guidance.markerFt * FEET_TO_METERS);
    const landing = guidance.kind === 'land';
    const top = landing ? ground + 220 : markerY + 900;
    const dist = Math.hypot(cameraPos.x - guidance.x, cameraPos.z - guidance.z);
    const radius = Math.max(BEAM_MIN_RADIUS_M, dist * BEAM_ANGULAR_RADIUS);

    const showBeam = !landing || guidance.distanceM > LANDING_HIDE_DISTANCE_M;
    this.beam.visible = showBeam;
    this.beamCore.visible = showBeam;
    this.beam.position.set(guidance.x, ground, guidance.z);
    this.beam.scale.set(radius, top - ground, radius);
    this.beamCore.position.copy(this.beam.position);
    this.beamCore.scale.set(radius * 0.35, top - ground, radius * 0.35);

    this.ring.visible = !landing;
    this.ring.position.set(guidance.x, markerY, guidance.z);
    this.ring.scale.setScalar(Math.max(60, guidance.radiusM));

    // 緩慢呼吸閃爍
    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 2.4);
    this.beamMaterial.opacity = 0.22 + 0.16 * pulse;
    this.ringMaterial.opacity = 0.55 + 0.3 * pulse;
  }

  public dispose(): void {
    this.beam.geometry.dispose();
    this.ring.geometry.dispose();
    this.beamMaterial.dispose();
    this.ringMaterial.dispose();
    this.group.removeFromParent();
  }
}
