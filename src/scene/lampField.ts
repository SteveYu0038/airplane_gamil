import * as THREE from 'three';

/**
 * 地面燈具群（跑道燈、進場燈、滑行道邊燈共用；第五輪）。
 *
 * 實際的跑道邊燈燈罩直徑約 20 cm、中心線燈與路面齊平；依實際尺寸建模時，數百公尺外就小於一個像素。
 * 舊版把燈泡放大成直徑 0.9 m 的球，近看像棒棒糖。這裡的燈體維持實際尺寸，
 * 由頂點著色器確保螢幕上的半徑不低於下限（白天較小、夜間較大），遠處仍是看得到的光點。
 *
 * 顏色依觀看方向切換：同一盞燈沿航向與反航向可為不同顏色
 *（跑道末段 600 m 邊燈轉黃、末端 900 m 中心線燈轉紅白、跑道頭綠色與末端紅色）。
 *
 * 跑道燈有方向性：嵌入式的中心線燈與著陸區燈是沿跑道的窄光束，側看明顯較暗；
 * 邊燈四面可見，但主光束也沿著跑道。照度分布為視覺調校值（需驗證）。
 */
export interface Lamp {
  /** 群組座標 */
  x: number;
  y: number;
  z: number;
  /** 燈罩半徑（公尺） */
  radius: number;
  /** 高度與半徑的比例：1＝球形、0.15＝嵌入式 */
  flat: number;
  /** 沿航向看到的顏色 */
  forward: THREE.Color;
  /** 反航向看到的顏色 */
  backward: THREE.Color;
}

export interface LampField {
  mesh: THREE.InstancedMesh;
  material: THREE.MeshBasicMaterial;
}

/** 螢幕上的最小半徑（像素）：[白天, 夜間] */
export const LAMP_MIN_PX: readonly [number, number] = [0.55, 1.15];
/** 夜間亮度倍率：超過 1 的部分由泛光產生光暈 */
const NIGHT_GAIN = 1.7;
/** 側看時的亮度比例：[嵌入式, 立式] */
export const LAMP_SIDE: readonly [number, number] = [0.22, 0.65];

const _size = new THREE.Vector2();

/**
 * @param headingDeg 跑道航向（世界座標）；決定哪一側看到 forward 顏色
 * @param beam 光束沿航向集中（跑道與進場燈）；滑行道燈四面同亮
 */
export function createLampField(name: string, lamps: readonly Lamp[], headingDeg: number, geometry: THREE.BufferGeometry, beam = false): LampField {
  const t = (headingDeg * Math.PI) / 180;
  const uniforms = {
    uLampFwd: { value: new THREE.Vector3(Math.sin(t), 0, -Math.cos(t)) },
    /** 一個像素對應的張角（弧度） */
    uLampPx: { value: 0.001 },
    /** 0＝白天、1＝夜間（由材質亮度推得） */
    uLampNight: { value: 0 },
    /** 0＝關閉：燈體維持實際尺寸，遠處看不到 */
    uLampOn: { value: 1 },
    uLampBeam: { value: beam ? 1 : 0 },
  };
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  material.name = `${name}_Mat`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aBackward;
attribute vec2 aLamp;
uniform vec3 uLampFwd;
uniform float uLampPx;
uniform float uLampNight;
uniform float uLampOn;
uniform float uLampBeam;`
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
vec3 lampPos = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
vec3 lampRay = lampPos - cameraPosition;
#ifdef USE_INSTANCING_COLOR
vColor.xyz = mix(aBackward, instanceColor.xyz, step(0.0, dot(lampRay, uLampFwd)));
float lampAlong = abs(dot(lampRay.xz, uLampFwd.xz)) / max(length(lampRay.xz), 1e-3);
vColor.xyz *= mix(1.0, mix(aLamp.y < 0.5 ? ${LAMP_SIDE[0].toFixed(2)} : ${LAMP_SIDE[1].toFixed(2)}, 1.0, smoothstep(0.55, 0.90, lampAlong)), uLampBeam);
#endif`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
// 背光側（燈罩暗色）與關閉時維持實際尺寸，不放大成黑點
float lampLit = step(0.05, max(vColor.r, max(vColor.g, vColor.b))) * uLampOn;
float lampMin = lampLit * length(lampRay) * uLampPx * mix(${LAMP_MIN_PX[0].toFixed(2)}, ${LAMP_MIN_PX[1].toFixed(2)}, uLampNight);
transformed *= max(vec3(aLamp.x, aLamp.x * aLamp.y, aLamp.x), vec3(lampMin));`
      );
  };
  material.customProgramCacheKey = () => 'lamp-field-v3';

  const mesh = new THREE.InstancedMesh(geometry.clone(), material, lamps.length);
  mesh.name = name;
  const back = new Float32Array(lamps.length * 3);
  const dims = new Float32Array(lamps.length * 2);
  const m = new THREE.Matrix4();
  lamps.forEach((l, i) => {
    mesh.setMatrixAt(i, m.makeTranslation(l.x, l.y, l.z));
    mesh.setColorAt(i, l.forward);
    l.backward.toArray(back, i * 3);
    dims[i * 2] = l.radius;
    dims[i * 2 + 1] = l.flat;
  });
  mesh.geometry.setAttribute('aBackward', new THREE.InstancedBufferAttribute(back, 3));
  mesh.geometry.setAttribute('aLamp', new THREE.InstancedBufferAttribute(dims, 2));
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const pm = (camera as THREE.PerspectiveCamera).projectionMatrix.elements;
    renderer.getDrawingBufferSize(_size);
    uniforms.uLampPx.value = 2 / (pm[5] * Math.max(1, _size.y));
    uniforms.uLampNight.value = Math.min(1, material.color.r / NIGHT_GAIN);
    uniforms.uLampOn.value = material.color.r > 0.02 ? 1 : 0;
  };
  return { mesh, material };
}

/** 依亮度等級（0＝熄滅、1＝最亮）設定燈色 */
export function setLampLevel(material: THREE.MeshBasicMaterial, level: number): void {
  const v = Math.max(0, Math.min(1, level));
  material.color.setScalar(v * NIGHT_GAIN);
}
