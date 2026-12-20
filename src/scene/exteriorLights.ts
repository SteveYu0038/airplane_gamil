import * as THREE from 'three';

// 機外燈光：導航燈（左紅右綠）、防撞燈（紅色閃爍）、翼尖頻閃燈（白色雙閃）、著陸燈與滑行燈。
// 開關時機依一般客機操作慣例自動判斷（參考公開資料的常見做法，非原廠 SOP，需驗證）：
//   - 導航燈、防撞燈：引擎運轉即開（遊戲中一律開啟）
//   - 頻閃燈：進跑道起飛或空中
//   - 著陸燈：起落架放下，且在空中或起飛／落地滾行（10,000 ft 以下）
//   - 滑行燈：地面移動中
//   - 尾翼標誌燈（A350 v03 起）：黃昏與夜間開啟
//   - 機翼檢查燈（A350 v03 起）：黃昏與夜間，地面移動中或 10,000 ft 以下
// 光暈以 Sprite 畫在 Blender 模型的 FX_* 掛點上（固定螢幕大小、加法混合），不新增即時光源。

export interface LightPhaseInput {
  onGround: boolean;
  onRunway: boolean;
  /** 地速（kt） */
  groundSpeedKnots: number;
  /** 油門桿（0..1） */
  throttle: number;
  /** 起落架（0 收起、1 放下） */
  gearProgress: number;
  altitudeFeet: number;
  /** 黃昏或夜間（標誌燈與機翼檢查燈只在此時開啟） */
  night?: boolean;
}

export interface ExteriorLightState {
  nav: boolean;
  beacon: boolean;
  strobe: boolean;
  landing: boolean;
  taxi: boolean;
  logo: boolean;
  wing: boolean;
}

/** 依飛行階段決定各燈開關（純函式，可單元測試） */
export function exteriorLightState(p: LightPhaseInput): ExteriorLightState {
  const takeoffRoll = p.onGround && p.onRunway && p.throttle > 0.6;
  const fastOnGround = p.onGround && p.groundSpeedKnots > 40;
  const gearDown = p.gearProgress > 0.75;
  return {
    nav: true,
    beacon: true,
    strobe: !p.onGround || takeoffRoll || fastOnGround,
    landing: gearDown && p.altitudeFeet < 10000 && (!p.onGround || takeoffRoll || fastOnGround),
    taxi: p.onGround && gearDown && p.groundSpeedKnots > 1 && !fastOnGround,
    logo: !!p.night,
    wing: !!p.night && (p.onGround ? p.groundSpeedKnots > 1 : p.altitudeFeet < 10000),
  };
}

/** 防撞燈：約每秒一閃（遊戲設定） */
export function beaconFlash(t: number): boolean {
  return t % 1.0 < 0.1;
}

/** 頻閃燈：每 1.2 秒雙閃（遊戲設定） */
export function strobeFlash(t: number): boolean {
  const p = t % 1.2;
  return p < 0.05 || (p > 0.12 && p < 0.17);
}

/** 產生徑向漸層光暈貼圖（只產生一次，所有光點共用） */
function glowTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface Glow {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  kind: keyof ExteriorLightState;
  /** 螢幕大小（占視窗高度比例） */
  baseScale: number;
}

const RED = new THREE.Color(1, 0.12, 0.08);
const GREEN = new THREE.Color(0.15, 1, 0.4);
const WHITE = new THREE.Color(1, 1, 0.96);

export class ExteriorLights {
  private readonly glows: Glow[] = [];
  private readonly texture: THREE.Texture | null;
  public state: ExteriorLightState = { nav: true, beacon: true, strobe: false, landing: false, taxi: false, logo: false, wing: false };

  /** 在模型中尋找 FX_Airbus_* 或 FX_SLX_* 掛點並掛上光暈；找不到的掛點略過 */
  constructor(root: THREE.Object3D) {
    this.texture = glowTexture();
    const attachAny = (
      names: readonly string[],
      kind: keyof ExteriorLightState,
      color: THREE.Color,
      scale: number,
      offset?: THREE.Vector3
    ): boolean => {
      for (const name of names) {
        const node = root.getObjectByName(name);
        if (!node) continue;
        const material = new THREE.SpriteMaterial({
          map: this.texture,
          color,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          sizeAttenuation: false,
        });
        const sprite = new THREE.Sprite(material);
        sprite.name = `${name}_Glow_${kind}`;
        sprite.scale.setScalar(scale);
        if (offset) sprite.position.copy(offset);
        sprite.renderOrder = 6;
        node.add(sprite);
        this.glows.push({ sprite, material, kind, baseScale: scale });
        return true;
      }
      return false;
    };

    attachAny(['FX_Airbus_Nav_L', 'FX_SLX_Nav_L'], 'nav', RED, 0.018);
    attachAny(['FX_Airbus_Nav_R', 'FX_SLX_Nav_R'], 'nav', GREEN, 0.018);
    // A350-1000 具獨立 FX_SLX_Strobe_L/R 掛點；A320neo 則裝在翼尖導航燈稍後方
    if (!attachAny(['FX_SLX_Strobe_L'], 'strobe', WHITE, 0.032)) {
      attachAny(['FX_Airbus_Nav_L'], 'strobe', WHITE, 0.032, new THREE.Vector3(0, 0, 0.4));
    }
    if (!attachAny(['FX_SLX_Strobe_R'], 'strobe', WHITE, 0.032)) {
      attachAny(['FX_Airbus_Nav_R'], 'strobe', WHITE, 0.032, new THREE.Vector3(0, 0, 0.4));
    }
    attachAny(['FX_Airbus_Beacon_0', 'FX_SLX_Beacon_0'], 'beacon', RED, 0.024);
    attachAny(['FX_Airbus_Beacon_1', 'FX_SLX_Beacon_1'], 'beacon', RED, 0.024);
    attachAny(['FX_Airbus_TaxiLight', 'FX_SLX_TaxiLight'], 'taxi', WHITE, 0.03);
    attachAny(['FX_Airbus_TaxiLight', 'FX_SLX_TaxiLight'], 'landing', WHITE, 0.045, new THREE.Vector3(0, 0.15, 0));
    // A350-1000 v03（F5）：翼根著陸燈、機翼檢查燈、尾翼標誌燈
    attachAny(['FX_SLX_Landing_L'], 'landing', WHITE, 0.05);
    attachAny(['FX_SLX_Landing_R'], 'landing', WHITE, 0.05);
    attachAny(['FX_SLX_WingInsp_L'], 'wing', WHITE, 0.016);
    attachAny(['FX_SLX_WingInsp_R'], 'wing', WHITE, 0.016);
    attachAny(['FX_SLX_Logo_L'], 'logo', WHITE, 0.014);
    attachAny(['FX_SLX_Logo_R'], 'logo', WHITE, 0.014);
  }

  public get glowCount(): number {
    return this.glows.length;
  }

  /**
   * @param night 黃昏或夜間（光暈較亮）
   */
  public update(elapsed: number, phase: LightPhaseInput, night: boolean): ExteriorLightState {
    const s = exteriorLightState({ ...phase, night: phase.night ?? night });
    this.state = s;
    const beaconOn = beaconFlash(elapsed);
    const strobeOn = strobeFlash(elapsed);
    const dayFactor = night ? 1 : 0.45;
    for (const g of this.glows) {
      let on = s[g.kind];
      if (g.kind === 'beacon') on = on && beaconOn;
      if (g.kind === 'strobe') on = on && strobeOn;
      g.sprite.visible = on;
      if (on) g.material.opacity = dayFactor;
    }
    return s;
  }

  public dispose(): void {
    for (const g of this.glows) {
      g.sprite.removeFromParent();
      g.material.dispose();
    }
    this.texture?.dispose();
  }
}
