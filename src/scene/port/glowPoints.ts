import * as THREE from 'three';

/**
 * 海面與港口的光點（單一 Points）：漁船集魚燈、航空障礙燈、燈塔閃光、碼頭投光燈與鯨魚噴氣。
 * 自訂著色器同時支援反向深度與對數深度；遠處保留至少 3 像素，夜間才看得到燈火。
 */
export interface GlowPoint {
  x: number;
  y: number;
  z: number;
  color: number;
  /** 光暈直徑（公尺） */
  size: number;
  /** 0 恆亮、1 慢閃（航空障礙燈）、2 燈塔閃光、3 噴氣 */
  mode: number;
  phase: number;
  /** 1＝只在黃昏與夜間顯示 */
  nightOnly: number;
}

export interface GlowPoints {
  points: THREE.Points;
  /** xyz 交錯的位置；修改後把 position.needsUpdate 設為 true */
  positions: Float32Array;
  position: THREE.BufferAttribute;
  uniforms: { uTime: { value: number }; uNight: { value: number }; uScale: { value: number } };
  dispose: () => void;
}

export function createGlowPoints(name: string, pts: readonly GlowPoint[], origin = new THREE.Vector3()): GlowPoints {
  const geo = new THREE.BufferGeometry();
  const n = pts.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const mode = new Float32Array(n);
  const phase = new Float32Array(n);
  const night = new Float32Array(n);
  const c = new THREE.Color();
  pts.forEach((p, i) => {
    pos.set([p.x - origin.x, p.y - origin.y, p.z - origin.z], i * 3);
    c.setHex(p.color);
    col.set([c.r, c.g, c.b], i * 3);
    size[i] = p.size;
    mode[i] = p.mode;
    phase[i] = p.phase;
    night[i] = p.nightOnly;
  });
  const position = new THREE.BufferAttribute(pos, 3);
  position.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', position);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aMode', new THREE.BufferAttribute(mode, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aNight', new THREE.BufferAttribute(night, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
  const uniforms = { uTime: { value: 0 }, uNight: { value: 0 }, uScale: { value: 900 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aMode;
      attribute float aPhase;
      attribute float aNight;
      uniform float uTime;
      uniform float uNight;
      uniform float uScale;
      varying vec3 vColor;
      varying float vAlpha;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        float on = 1.0;
        if (aMode > 0.5 && aMode < 1.5) on = step(0.5, fract(uTime * 0.5 + aPhase)) ;           // 風機航空障礙燈：每 2 秒閃一次
        else if (aMode > 1.5 && aMode < 2.5) on = smoothstep(0.82, 1.0, sin(uTime * 6.2831 / 6.0 + aPhase)); // 燈塔：約 6 秒一閃
        float vis = mix(1.0, uNight, aNight);
        vAlpha = on * vis;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        // 依距離衰減，但遠處保留至少 2 像素可見
        gl_PointSize = max(3.0, aSize * uScale / max(1.0, -mv.z)) * step(0.001, vAlpha);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d) * 2.0;
        // 亮核心＋柔和光暈
        float a = ((1.0 - smoothstep(0.0, 1.0, r)) * 0.55 + (1.0 - smoothstep(0.0, 0.35, r)) * 0.9) * vAlpha;
        if (a < 0.01) discard;
        // 加法混合（SRC_ALPHA, ONE）：顏色只乘一次 alpha，核心再加亮
        gl_FragColor = vec4(vColor * 1.8, min(1.0, a));
      }
    `,
    vertexColors: true,
  });
  const points = new THREE.Points(geo, mat);
  points.name = name;
  points.position.copy(origin);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return {
    points,
    positions: pos,
    position,
    uniforms,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
