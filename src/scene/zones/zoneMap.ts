import * as THREE from 'three';
import { ZONE_FRAGMENT, ZONE_VERTEX } from './zonePaint';

/**
 * 用地的地面圖（第六輪補修二十四）：以相機為中心的八層圖，每層像素大小加倍，由近處約 0.4 m 到遠處約 50 m。
 * 相機偏離該層中心約範圍的 1/10 才重畫，每影格最多一層；圖樣以世界座標計算，重畫前後的同一像素內容相同，不會閃爍。
 * 各層先畫在多重取樣的暫存圖，再複製到同一張圖集；地形著色器依像素涵蓋的地面大小取用兩層混合。
 */
export interface ZoneMapSettings {
  /** 每層的邊長（像素）；0＝關閉 */
  sizePx: number;
  /** 最近一層的像素大小（m） */
  texelM: number;
}

export const ZONE_LAYERS = 8;
const COLS = 4;
const ROWS = 2;
/** 中心以該層範圍的 1/8 為單位取整（像素的整數倍），同一像素每次重畫的內容才會相同 */
const STEPS = 8;
/** 新資料到達後，同一層至少隔多久才重畫（秒） */
const REFRESH_S = 0.6;
/** 飛行高度換算螢幕像素的地面大小：視角 50°、1080 列時每公尺高度約 0.00086 m，再留一倍餘裕 */
const PIXEL_PER_HEIGHT = 0.00043;

export const zoneMapUniforms = {
  uZoneMap: { value: null as THREE.Texture | null },
  /** 每層：中心 x、z，可取用的半徑（0＝尚未畫好），範圍邊長的倒數 */
  uZoneLayer: { value: Array.from({ length: ZONE_LAYERS }, () => new THREE.Vector4(0, 0, 0, 1)) },
  /** x＝第一層的像素大小（m），y＝半個像素（圖格座標） */
  uZoneInfo: { value: new THREE.Vector2(0.4, 0.0005) },
  uZoneOn: { value: 0 },
};

/** 一格三角網；mesh 為 null 時尚未建立 */
export interface ZoneChunk {
  mesh: THREE.Mesh | null;
  /** 原點與外框（世界座標） */
  x: number;
  z: number;
  box: THREE.Box2;
}

interface Layer {
  center: THREE.Vector2;
  drawn: boolean;
  dirty: boolean;
  age: number;
}

const COPY_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
const COPY_FRAGMENT = /* glsl */ `
uniform sampler2D uSource;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(uSource, vUv); }
`;

export class ZoneMap {
  readonly material = new THREE.ShaderMaterial({
    name: 'ZonePaint',
    vertexShader: ZONE_VERTEX,
    fragmentShader: ZONE_FRAGMENT,
    uniforms: { uCenter: { value: new THREE.Vector2() }, uHalf: { value: 1 }, uTexel: { value: 1 } },
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
  });
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly copy = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ name: 'ZoneCopy', vertexShader: COPY_VERTEX, fragmentShader: COPY_FRAGMENT, uniforms: { uSource: { value: null } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending })
  );
  private readonly copyScene = new THREE.Scene();
  private readonly layers: Layer[] = Array.from({ length: ZONE_LAYERS }, () => ({ center: new THREE.Vector2(), drawn: false, dirty: true, age: Infinity }));
  private settings: ZoneMapSettings = { sizePx: 0, texelM: 0.4 };
  private cell: THREE.WebGLRenderTarget | null = null;
  private atlas: THREE.WebGLRenderTarget | null = null;
  private draws = 0;
  /** 著色器是否編譯完成：在背景編譯，避免第一次繪製時停頓 */
  private compiled: 'no' | 'wait' | 'yes' = 'no';

  constructor() {
    this.scene.matrixWorldAutoUpdate = false;
    this.copy.frustumCulled = false;
    this.copyScene.add(this.copy);
  }

  get stats(): { layers: number; draws: number } {
    return { layers: this.layers.filter((l) => l.drawn).length, draws: this.draws };
  }

  /** 最遠一層的半徑：這個距離內需要資料 */
  get reachM(): number {
    return (this.settings.sizePx * this.settings.texelM * 2 ** (ZONE_LAYERS - 1)) / 2;
  }

  apply(next: ZoneMapSettings): void {
    if (next.sizePx !== this.settings.sizePx) this.release();
    this.settings = { ...next };
    zoneMapUniforms.uZoneInfo.value.set(next.texelM, 0.5 / Math.max(1, next.sizePx));
    this.invalidate();
  }

  /** WebGL 內容恢復或設定改變後，全部重畫 */
  invalidate(): void {
    this.layers.forEach((l, i) => {
      l.drawn = false;
      l.dirty = true;
      l.age = Infinity;
      zoneMapUniforms.uZoneLayer.value[i].z = 0;
    });
  }

  /** 範圍內的資料有變：相交的層要重畫 */
  touch(box: THREE.Box2): void {
    this.layers.forEach((l, i) => {
      const half = this.extentOf(i) / 2;
      if (Math.abs((box.min.x + box.max.x) / 2 - l.center.x) < half + (box.max.x - box.min.x) / 2 && Math.abs((box.min.y + box.max.y) / 2 - l.center.y) < half + (box.max.y - box.min.y) / 2) l.dirty = true;
    });
  }

  private extentOf(i: number): number {
    return this.settings.sizePx * this.settings.texelM * 2 ** i;
  }

  /** 每影格呼叫一次，最多重畫一層 */
  update(renderer: THREE.WebGLRenderer, cam: THREE.Vector3, heightM: number, dt: number, chunks: ReadonlyMap<string, ZoneChunk>): void {
    if (!this.settings.sizePx) return;
    if (this.compiled !== 'yes') {
      if (this.compiled === 'no') this.compile(renderer, chunks);
      return;
    }
    // 由近到遠找第一個需要重畫的層；高空時畫面用不到的細層略過（已畫好的內容仍然有效）
    const first = Math.max(0, Math.min(ZONE_LAYERS - 1, Math.floor(Math.log2(Math.max(heightM, 1) * (PIXEL_PER_HEIGHT / this.settings.texelM)))));
    let pick = -1;
    let worst = 0;
    this.layers.forEach((l, i) => {
      l.age += dt;
      if (i < first) return;
      const step = this.extentOf(i) / STEPS;
      const off = Math.max(Math.abs(cam.x - l.center.x), Math.abs(cam.z - l.center.y)) / step;
      // 尚未畫過的優先（遠層先畫，馬上有內容可用），其次為偏離最多的層
      const need = !l.drawn ? 100 + i : off > 0.75 ? off : l.dirty && l.age > REFRESH_S ? 0.7 : 0;
      if (need > worst) {
        worst = need;
        pick = i;
      }
    });
    if (pick >= 0) this.paint(renderer, pick, cam, chunks);
  }

  private targets(): { cell: THREE.WebGLRenderTarget; atlas: THREE.WebGLRenderTarget } {
    const { sizePx } = this.settings;
    this.cell ??= new THREE.WebGLRenderTarget(sizePx, sizePx, { samples: 4, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.atlas ??= new THREE.WebGLRenderTarget(sizePx * COLS, sizePx * ROWS, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    return { cell: this.cell, atlas: this.atlas };
  }

  private compile(renderer: THREE.WebGLRenderer, chunks: ReadonlyMap<string, ZoneChunk>): void {
    const first = [...chunks.values()].find((c) => c.mesh)?.mesh;
    if (!first) return;
    this.compiled = 'wait';
    // 著色器的編譯條件包含輸出目標，要先切換到暫存圖
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.targets().cell);
    const holder = new THREE.Scene();
    holder.children.push(first);
    const done = () => (this.compiled = 'yes');
    renderer.compileAsync(holder, this.cam).then(done, done);
    renderer.setRenderTarget(prev);
  }

  private paint(renderer: THREE.WebGLRenderer, i: number, cam: THREE.Vector3, chunks: ReadonlyMap<string, ZoneChunk>): void {
    const { sizePx, texelM } = this.settings;
    const { cell, atlas } = this.targets();
    const layer = this.layers[i];
    const extent = this.extentOf(i);
    const step = extent / STEPS;
    const cx = Math.round(cam.x / step) * step;
    const cz = Math.round(cam.z / step) * step;
    const half = extent / 2;
    const u = this.material.uniforms;
    u.uCenter.value.set(cx, cz);
    u.uHalf.value = half;
    u.uTexel.value = texelM * 2 ** i;
    this.scene.children.length = 0;
    for (const c of chunks.values()) {
      if (!c.mesh || c.box.min.x > cx + half || c.box.max.x < cx - half || c.box.min.y > cz + half || c.box.max.y < cz - half) continue;
      c.mesh.matrixWorld.makeTranslation(c.x - cx, 0, c.z - cz);
      this.scene.children.push(c.mesh);
    }

    const prev = { target: renderer.getRenderTarget(), auto: renderer.autoClear, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), shadow: renderer.shadowMap.enabled };
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(cell);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.cam);
    this.scene.children.length = 0;
    const [px, py] = [(i % COLS) * sizePx, Math.floor(i / COLS) * sizePx];
    atlas.viewport.set(px, py, sizePx, sizePx);
    atlas.scissor.set(px, py, sizePx, sizePx);
    atlas.scissorTest = true;
    (this.copy.material as THREE.ShaderMaterial).uniforms.uSource.value = cell.texture;
    renderer.setRenderTarget(atlas);
    renderer.render(this.copyScene, this.cam);
    renderer.setRenderTarget(prev.target);
    renderer.setClearColor(prev.color, prev.alpha);
    renderer.autoClear = prev.auto;
    renderer.shadowMap.enabled = prev.shadow;

    layer.center.set(cx, cz);
    layer.drawn = true;
    layer.dirty = false;
    layer.age = 0;
    this.draws++;
    // 邊緣留兩個像素，內插才不會取到隔壁圖格
    zoneMapUniforms.uZoneLayer.value[i].set(cx, cz, half - 2 * texelM * 2 ** i, 1 / extent);
    zoneMapUniforms.uZoneMap.value = atlas.texture;
    zoneMapUniforms.uZoneOn.value = 1;
  }

  private release(): void {
    this.cell?.dispose();
    this.atlas?.dispose();
    this.cell = this.atlas = null;
    zoneMapUniforms.uZoneMap.value = null;
    zoneMapUniforms.uZoneOn.value = 0;
  }

  dispose(): void {
    this.release();
    this.material.dispose();
    this.copy.geometry.dispose();
    (this.copy.material as THREE.Material).dispose();
  }
}
