import * as THREE from 'three';

// 粒子特效：接地輪胎煙、撞擊火光與濃煙、塵土、墜海水花。
// 全部粒子共用一個 THREE.Points（一次繪製呼叫），以環狀緩衝區循環使用固定數量的粒子，
// 不會在遊戲中途配置記憶體。著色器同時支援反向深度與對數深度（見 renderSetup 的 chooseDepthMode）。
// 數量、大小、壽命為遊戲調校值。

export type ParticleKind = 'tireSmoke' | 'fire' | 'smoke' | 'dust' | 'splash' | 'mist';

interface KindStyle {
  color: readonly [number, number, number];
  /** 起始／結束大小（m） */
  size0: number;
  size1: number;
  /** 起始不透明度（隨壽命線性淡出） */
  alpha: number;
  /** 壽命範圍（s） */
  life: readonly [number, number];
  /** 空氣阻力（每秒速度衰減率） */
  drag: number;
  /** 垂直加速度（m/s²；正值上浮，負值受重力） */
  lift: number;
  /** 風帶動比例（0..1） */
  windCoupling: number;
}

const STYLES: Record<ParticleKind, KindStyle> = {
  tireSmoke: { color: [0.86, 0.86, 0.84], size0: 1.2, size1: 7, alpha: 0.5, life: [2.2, 3.6], drag: 1.6, lift: 0.4, windCoupling: 0.9 },
  fire: { color: [1.0, 0.55, 0.15], size0: 3, size1: 8, alpha: 0.85, life: [0.6, 1.2], drag: 1.2, lift: 3, windCoupling: 0.5 },
  smoke: { color: [0.16, 0.15, 0.14], size0: 4, size1: 26, alpha: 0.55, life: [5, 8], drag: 0.6, lift: 1.2, windCoupling: 1 },
  dust: { color: [0.62, 0.55, 0.45], size0: 2, size1: 12, alpha: 0.45, life: [2, 3.5], drag: 1.4, lift: 0.2, windCoupling: 0.8 },
  splash: { color: [0.92, 0.96, 1.0], size0: 1.5, size1: 4, alpha: 0.8, life: [1.2, 2.2], drag: 0.3, lift: -9.81, windCoupling: 0.2 },
  mist: { color: [0.9, 0.94, 0.97], size0: 4, size1: 18, alpha: 0.35, life: [2.5, 4], drag: 1.0, lift: 0.3, windCoupling: 1 },
};

export interface EmitOptions {
  /** 粒子數 */
  count: number;
  /** 發射位置（世界座標）與隨機散布半徑（m） */
  position: THREE.Vector3;
  spread?: number;
  /** 基礎速度（m/s）與隨機速度幅度 */
  velocity?: THREE.Vector3;
  jitter?: number;
  /** 大小倍率 */
  scale?: number;
}

const VERTEX = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uScale;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aAlpha > 0.0 ? clamp(aSize * uScale / max(0.1, -mv.z), 1.0, 256.0) : 0.0;
    vAlpha = aAlpha;
    vColor = aColor;
    #include <logdepthbuf_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    #include <logdepthbuf_fragment>
    float d = length(gl_PointCoord - 0.5);
    float a = vAlpha * (1.0 - smoothstep(0.15, 0.5, d));
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

export class ParticleEffects {
  public readonly points: THREE.Points;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly pos: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly color: Float32Array;
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly kind: Uint8Array;
  private readonly sizeScale: Float32Array;
  private next = 0;
  private rng = 0x9e3779b9;
  private readonly kinds = Object.keys(STYLES) as ParticleKind[];

  constructor(public readonly capacity = 1024) {
    this.pos = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.color = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.sizeScale = new Float32Array(capacity);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uScale: { value: 600 } },
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.name = 'FX_Particles';
    this.points.visible = false;
  }

  /** 目前存活的粒子數 */
  public get activeCount(): number {
    let n = 0;
    for (let i = 0; i < this.capacity; i++) if (this.alpha[i] > 0) n++;
    return n;
  }

  private rand(): number {
    // xorshift32：視覺用亂數，固定種子讓測試結果穩定
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return this.rng / 4294967296;
  }

  public emit(kind: ParticleKind, o: EmitOptions): void {
    const st = STYLES[kind];
    const spread = o.spread ?? 0.5;
    const jitter = o.jitter ?? 1;
    for (let n = 0; n < o.count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % this.capacity;
      const i3 = i * 3;
      this.pos[i3] = o.position.x + (this.rand() - 0.5) * 2 * spread;
      this.pos[i3 + 1] = o.position.y + this.rand() * spread * 0.5;
      this.pos[i3 + 2] = o.position.z + (this.rand() - 0.5) * 2 * spread;
      this.vel[i3] = (o.velocity?.x ?? 0) + (this.rand() - 0.5) * 2 * jitter;
      this.vel[i3 + 1] = (o.velocity?.y ?? 0) + (this.rand() - 0.5) * 2 * jitter;
      this.vel[i3 + 2] = (o.velocity?.z ?? 0) + (this.rand() - 0.5) * 2 * jitter;
      this.age[i] = 0;
      this.life[i] = st.life[0] + (st.life[1] - st.life[0]) * this.rand();
      this.kind[i] = this.kinds.indexOf(kind);
      this.sizeScale[i] = (o.scale ?? 1) * (0.75 + 0.5 * this.rand());
      this.color[i3] = st.color[0];
      this.color[i3 + 1] = st.color[1];
      this.color[i3 + 2] = st.color[2];
      this.alpha[i] = st.alpha;
      this.size[i] = st.size0 * this.sizeScale[i];
    }
    this.points.visible = true;
  }

  /**
   * 推進所有粒子。
   * @param wind 世界座標風速（m/s）
   * @param pixelScale 視窗高度 / (2·tan(fov/2))，讓粒子大小以公尺計
   */
  public update(dt: number, wind: THREE.Vector3, pixelScale: number): void {
    this.material.uniforms.uScale.value = pixelScale;
    if (!this.points.visible) return;
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.alpha[i] <= 0) continue;
      const st = STYLES[this.kinds[this.kind[i]]];
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        this.alpha[i] = 0;
        continue;
      }
      alive++;
      const i3 = i * 3;
      // 速度往「風速 × 帶動比例」衰減，再加上浮力或重力
      const k = 1 - Math.exp(-st.drag * dt);
      this.vel[i3] += (wind.x * st.windCoupling - this.vel[i3]) * k;
      this.vel[i3 + 2] += (wind.z * st.windCoupling - this.vel[i3 + 2]) * k;
      this.vel[i3 + 1] += st.lift * dt - (st.lift > 0 ? this.vel[i3 + 1] * k * 0.5 : 0);
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.size[i] = (st.size0 + (st.size1 - st.size0) * Math.sqrt(t)) * this.sizeScale[i];
      // 前 10% 淡入、之後淡出
      this.alpha[i] = st.alpha * Math.min(1, t * 10) * (1 - t);
      if (this.alpha[i] <= 0) this.alpha[i] = 1e-4;
    }
    this.points.visible = alive > 0;
    const attrs = this.geometry.attributes;
    (attrs.position as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aSize as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aColor as THREE.BufferAttribute).needsUpdate = true;
  }

  public clear(): void {
    this.alpha.fill(0);
    this.points.visible = false;
    (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
