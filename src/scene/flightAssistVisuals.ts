import * as THREE from 'three';
import type { FlightAssistCue } from '../guidance/flightAssist';
import { AIM_POINT_M } from '../guidance/navMath';
import type { FlightTelemetry } from '../sim/flightPhysics';

const DEG = Math.PI / 180;
const GATE_DISTANCES_M = [450, 950, 1550, 2250, 3100, 4150, 5400] as const;
const GATE_HALF_W = 32;
const GATE_HALF_H = 18;

/**
 * 3D 手動飛行輔助視覺導引：
 * - 在 3° 下滑道走廊繪製 7 個半透明矩形框門與中心導引線，最近前方框門脈衝高亮
 * - 若尚未進入五邊走廊但有指定航向點（導入點 / 任務目標 / 地圖目的地），於該位置繪製菱形浮標框
 * - 全預配置幾何與向量，update 期間零動態配置記憶體
 */
export class FlightAssistVisuals {
  public readonly group = new THREE.Group();

  private readonly gatesGroup = new THREE.Group();
  private readonly gateLoops: THREE.LineLoop[] = [];
  private readonly gateMaterials: THREE.LineBasicMaterial[] = [];
  private readonly gateGeo: THREE.BufferGeometry;

  private readonly pathPositions = new Float32Array(6);
  private readonly pathGeo: THREE.BufferGeometry;
  private readonly pathMat: THREE.LineBasicMaterial;
  private readonly pathLine: THREE.Line;

  private readonly fixLoop: THREE.LineLoop;
  private readonly fixGeo: THREE.BufferGeometry;
  private readonly fixMat: THREE.LineBasicMaterial;

  private readonly _fwd = new THREE.Vector3();

  constructor() {
    this.group.name = 'FlightAssistVisuals';
    this.group.visible = false;

    const gateVerts = new Float32Array([
      -GATE_HALF_W, -GATE_HALF_H, 0,
      GATE_HALF_W, -GATE_HALF_H, 0,
      GATE_HALF_W, GATE_HALF_H, 0,
      -GATE_HALF_W, GATE_HALF_H, 0,
    ]);
    this.gateGeo = new THREE.BufferGeometry();
    this.gateGeo.setAttribute('position', new THREE.BufferAttribute(gateVerts, 3));

    for (let i = 0; i < GATE_DISTANCES_M.length; i++) {
      const mat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        fog: false,
      });
      const loop = new THREE.LineLoop(this.gateGeo, mat);
      loop.renderOrder = 5;
      loop.frustumCulled = false;
      this.gateMaterials.push(mat);
      this.gateLoops.push(loop);
      this.gatesGroup.add(loop);
    }
    this.group.add(this.gatesGroup);

    this.pathGeo = new THREE.BufferGeometry();
    this.pathGeo.setAttribute('position', new THREE.BufferAttribute(this.pathPositions, 3));
    this.pathMat = new THREE.LineBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      fog: false,
    });
    this.pathLine = new THREE.Line(this.pathGeo, this.pathMat);
    this.pathLine.renderOrder = 5;
    this.pathLine.frustumCulled = false;
    this.group.add(this.pathLine);

    const fixR = 46;
    const fixVerts = new Float32Array([
      0, fixR, 0,
      fixR, 0, 0,
      0, -fixR, 0,
      -fixR, 0, 0,
    ]);
    this.fixGeo = new THREE.BufferGeometry();
    this.fixGeo.setAttribute('position', new THREE.BufferAttribute(fixVerts, 3));
    this.fixMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      fog: false,
    });
    this.fixLoop = new THREE.LineLoop(this.fixGeo, this.fixMat);
    this.fixLoop.renderOrder = 5;
    this.fixLoop.frustumCulled = false;
    this.group.add(this.fixLoop);
  }

  public update(
    cue: FlightAssistCue | null,
    telemetry: FlightTelemetry,
    aircraftPos: THREE.Vector3,
    elapsedTime: number
  ): void {
    const heading = cue?.heading ?? null;
    if (!cue?.enabled || telemetry.onGround || telemetry.crashed || !heading) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    const pulse = 0.78 + 0.22 * Math.sin(elapsedTime * 5.2);

    // 1. 進場走廊框門與 3° 下滑道中心線（若目前目標關聯至跑道，無論已在走廊或正在飛往五邊皆可於遠處預覽）
    const end = heading.runwayEnd;
    if (end) {
      const hRad = end.headingDeg * DEG;
      const fx = Math.sin(hRad);
      const fz = -Math.cos(hRad);
      this._fwd.set(fx, 0, fz);
      const tanGlide = Math.tan(end.glideDeg * DEG);
      const yawY = Math.atan2(-fx, -fz);

      const dxPlane = aircraftPos.x - end.thresholdX;
      const dzPlane = aircraftPos.z - end.thresholdZ;
      const alongPlane = dxPlane * fx + dzPlane * fz;

      this.gatesGroup.visible = true;
      this.pathLine.visible = true;

      let activeAssigned = false;
      for (let i = 0; i < GATE_DISTANCES_M.length; i++) {
        const d = GATE_DISTANCES_M[i];
        const gateAlong = -d;
        const loop = this.gateLoops[i];
        const mat = this.gateMaterials[i];

        // 已經飛過的門框或太近（< 220 m）時隱藏，減少視線干擾
        const distAhead = gateAlong - alongPlane;
        if (distAhead < 220) {
          loop.visible = false;
          continue;
        }

        const gx = end.thresholdX - fx * d;
        const gz = end.thresholdZ - fz * d;
        const gy = end.elevationM + (d + AIM_POINT_M) * tanGlide;

        loop.visible = true;
        loop.position.set(gx, gy, gz);
        loop.rotation.set(0, yawY, 0);

        if (!activeAssigned) {
          activeAssigned = true;
          mat.color.setHex(0x67e8f9);
          mat.opacity = 0.85 * pulse;
        } else {
          mat.color.setHex(0x34d399);
          mat.opacity = 0.34;
        }
      }

      // 下滑道中心線：由 5,600 m 外延伸至跑道瞄準點
      const farDist = 5_600;
      this.pathPositions[0] = end.thresholdX - fx * farDist;
      this.pathPositions[1] = end.elevationM + (farDist + AIM_POINT_M) * tanGlide;
      this.pathPositions[2] = end.thresholdZ - fz * farDist;
      this.pathPositions[3] = end.thresholdX + fx * AIM_POINT_M;
      this.pathPositions[4] = end.elevationM + 1.5;
      this.pathPositions[5] = end.thresholdZ + fz * AIM_POINT_M;
      (this.pathGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    } else {
      this.gatesGroup.visible = false;
      this.pathLine.visible = false;
    }

    // 2. 遠距離導航／導入點信標
    if (heading.fixPosition && !heading.isApproachCorridor) {
      this.fixLoop.visible = true;
      this.fixLoop.position.set(
        heading.fixPosition.x,
        heading.fixPosition.altitudeM,
        heading.fixPosition.z
      );
      this.fixLoop.rotation.y = elapsedTime * 1.1;
      this.fixMat.opacity = 0.72 * pulse;
    } else {
      this.fixLoop.visible = false;
    }
  }

  public dispose(): void {
    this.gateGeo.dispose();
    for (const mat of this.gateMaterials) mat.dispose();
    this.pathGeo.dispose();
    this.pathMat.dispose();
    this.fixGeo.dispose();
    this.fixMat.dispose();
  }
}
