import { trackTexture } from './loaders/gltf';
import * as THREE from 'three';
import { RUNWAY_CONFIG } from '../sim/terrainData';

export interface ProceduralTexturePack {
  runwayColorMap: THREE.CanvasTexture;
  runwayBumpMap: THREE.CanvasTexture;
  taxiwayColorMap: THREE.CanvasTexture;
  terrainBumpMap: THREE.CanvasTexture;
  aircraftRoughnessMap: THREE.CanvasTexture;
  airlinerFuselageMap: THREE.CanvasTexture;
  buildingGlassDayMap: THREE.CanvasTexture;
  buildingGlassEmissiveMap: THREE.CanvasTexture;
  buildingResDayMap: THREE.CanvasTexture;
  buildingResEmissiveMap: THREE.CanvasTexture;
  roadAsphaltMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * 跑道色彩貼圖（世界地圖計畫 D3：各機場依自身長寬與跑道編號產生）。
 * 畫布頂端 = 跑道航向前方端、底端 = 沿航向落地的跑道頭；designators = [沿航向端, 反向端]。
 * 標線尺寸參考 ICAO Annex 14 Vol. I 第 5 章的一般規定（需驗證）：
 * 跑道頭斑馬線條數依寬度、中心線 30 m 線段 + 20 m 間隔、瞄準點距跑道頭 400 m、接地區標線每 150 m 一組。
 */
export function createRunwayColorMap(
  lengthM: number,
  widthM: number,
  designators: readonly [string, string],
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const RW_LEN = lengthM;
  const RW_WID = widthM;
  const RW_PX_W = 512;
  const RW_PX_H = 4096;
  const rwCanvas = document.createElement('canvas');
  rwCanvas.width = RW_PX_W;
  rwCanvas.height = RW_PX_H;
  const ctx = rwCanvas.getContext('2d')!;
  /** 橫向公尺 → 像素（0 = 左側邊緣） */
  const mx = (m: number) => (m / RW_WID) * RW_PX_W;
  /** 縱向公尺 → 像素（0 = 北端） */
  const my = (m: number) => (m / RW_LEN) * RW_PX_H;
  /** 以跑道中心線為 0 的橫向座標畫矩形 */
  const rect = (xCenterM: number, yNorthM: number, wM: number, hM: number) =>
    ctx.fillRect(mx(RW_WID / 2 + xCenterM - wM / 2), my(yNorthM), Math.max(1, mx(wM) - mx(0)), Math.max(1, my(hM)));

  ctx.fillStyle = '#282d33';
  ctx.fillRect(0, 0, RW_PX_W, RW_PX_H);

  for (let i = 0; i < 14000; i++) {
    const x = (i * 197) % RW_PX_W;
    const y = (i * 571) % RW_PX_H;
    const shade = 34 + ((i * 31) % 22);
    ctx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade + 5}, 0.24)`;
    ctx.fillRect(x, y, 2, 3);
  }

  // 跑道磨耗（Q2）：
  // - 修補塊：不同批次鋪面的色差（矩形、橫跨部分寬度）
  // - 中心線兩側的油漬帶：整條跑道淡淡的深色帶（前輪與發動機下方）
  // - 接地區胎痕：主輪軌跡（中心線兩側約 ±4 m，A320／A350 主輪距約 7.6～10.6 m）上的細長深色條紋，
  //   集中在跑道頭內 250～1,000 m，越靠近瞄準點越密（形狀為一般印象，需驗證）
  let wearSeed = Math.round(lengthM * 7 + widthM * 13);
  const wr = () => {
    wearSeed = (wearSeed * 48271) % 2147483647;
    return (wearSeed - 1) / 2147483646;
  };
  for (let i = 0; i < Math.round(RW_LEN / 160); i++) {
    const y = wr() * (RW_LEN - 80);
    const w = RW_WID * (0.3 + wr() * 0.7);
    const x = (wr() - 0.5) * (RW_WID - w);
    const tone = wr() < 0.5 ? '255, 255, 255' : '0, 0, 0';
    ctx.fillStyle = `rgba(${tone}, ${0.025 + wr() * 0.035})`;
    rect(x, y, w, 20 + wr() * 90);
  }
  const oil = ctx.createLinearGradient(mx(RW_WID / 2 - 4), 0, mx(RW_WID / 2 + 4), 0);
  oil.addColorStop(0, 'rgba(10, 11, 13, 0)');
  oil.addColorStop(0.5, 'rgba(10, 11, 13, 0.16)');
  oil.addColorStop(1, 'rgba(10, 11, 13, 0)');
  ctx.fillStyle = oil;
  ctx.fillRect(mx(RW_WID / 2 - 4), 0, mx(8) - mx(0), RW_PX_H);
  const drawSkidZone = (fromNorth: boolean) => {
    const cy = my(fromNorth ? 480 : RW_LEN - 480);
    const grad = ctx.createRadialGradient(RW_PX_W / 2, cy, 10, RW_PX_W / 2, cy, my(300));
    grad.addColorStop(0, 'rgba(12, 14, 17, 0.42)');
    grad.addColorStop(0.6, 'rgba(18, 20, 24, 0.2)');
    grad.addColorStop(1, 'rgba(18, 20, 24, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(RW_PX_W * 0.15, cy - my(340), RW_PX_W * 0.7, my(680));
    for (let k = 0; k < 220; k++) {
      // 條紋起點集中在接地點附近（三角分布）
      const d = 250 + ((wr() + wr() + wr()) / 3) * 750;
      const len = 25 + wr() * 140;
      const track = (wr() < 0.5 ? -1 : 1) * (3.2 + wr() * 2.4) + (wr() - 0.5) * 0.8;
      const y = fromNorth ? d : RW_LEN - d - len;
      ctx.fillStyle = `rgba(8, 9, 11, ${0.16 + wr() * 0.3})`;
      rect(track, y, 0.25 + wr() * 0.5, len);
    }
  };
  drawSkidZone(true);
  drawSkidZone(false);

  ctx.fillStyle = '#edf1f5';

  // 跑道邊線（寬 0.9 m）
  rect(-RW_WID / 2 + 1.2, 6, 0.9, RW_LEN - 12);
  rect(RW_WID / 2 - 1.2, 6, 0.9, RW_LEN - 12);

  // 跑道頭斑馬線：每側條數依跑道寬度（ICAO：30 m＝8 條、45 m＝12 條、60 m＝16 條），長 30 m、寬 1.8 m，從跑道頭內 6 m 開始
  const keysPerSide = Math.max(2, Math.round((RW_WID * 6) / 45));
  const keyPitch = Math.min(3.4, (RW_WID / 2 - 3.5) / keysPerSide);
  const drawPianoKeys = (fromNorth: boolean) => {
    const yStart = fromNorth ? 6 : RW_LEN - 6 - 30;
    for (let side = -1; side <= 1; side += 2) {
      for (let k = 0; k < keysPerSide; k++) {
        const x = side * (3 + 1.8 / 2 + k * keyPitch);
        rect(x, yStart, 1.8, 30);
      }
    }
  };
  drawPianoKeys(true);
  drawPianoKeys(false);

  // 瞄準點：距跑道頭 400 m、長 60 m、寬 9 m，內緣距中心線 9 m
  const drawAimingPoint = (fromNorth: boolean) => {
    const y = fromNorth ? 400 : RW_LEN - 400 - 60;
    rect(-13.5, y, 9, 60);
    rect(13.5, y, 9, 60);
  };
  drawAimingPoint(true);
  drawAimingPoint(false);

  // 接地區標線：150、300、600、750、900 m 處（長 22.5 m、寬 3 m）
  const drawTouchdownZone = (fromNorth: boolean) => {
    const marks: Array<[number, number]> = [
      [150, 3],
      [300, 2],
      [600, 2],
      [750, 1],
      [900, 1],
    ];
    for (const [d, bars] of marks) {
      const y = fromNorth ? d : RW_LEN - d - 22.5;
      for (let b = 0; b < bars; b++) {
        const x = 10.5 + b * 2.5;
        rect(-x, y, 1.8, 22.5);
        rect(x, y, 1.8, 22.5);
      }
    }
  };
  drawTouchdownZone(true);
  drawTouchdownZone(false);

  // 中心線：30 m 線段 + 20 m 間隔，寬 0.9 m，避開跑道頭號碼區
  for (let y = 75; y + 30 <= RW_LEN - 75; y += 50) {
    rect(0, y, 0.9, 30);
  }

  // 跑道號碼（高約 9 m）：底端為沿航向落地／起飛看到的編號，頂端旋轉 180°
  const drawDesignator = (label: string, centerM: number, rotate: boolean) => {
    ctx.save();
    ctx.translate(RW_PX_W / 2, my(centerM));
    if (rotate) ctx.rotate(Math.PI);
    ctx.scale(45 / RW_WID, my(9) / 108); // 號碼寬度固定以 45 m 跑道為準
    ctx.fillStyle = '#f1f5f9';
    ctx.font = '700 108px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 0);
    ctx.restore();
  };
  drawDesignator(designators[0], RW_LEN - 48, false);
  drawDesignator(designators[1], 48, true);

  const tex = new THREE.CanvasTexture(rwCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
  tex.needsUpdate = true;
  // 各機場跑道貼圖隨畫質調整各向異性過濾（預算 v2）
  trackTexture(tex);
  return tex;
}

/**
 * Generates all procedural CanvasTextures in-memory (zero external URLs / zero 404s).
 */
export function createProceduralTextures(maxAnisotropy: number): ProceduralTexturePack {
  const aniso = Math.min(Math.max(1, maxAnisotropy), 8);

  // ---------------------------------------------------------------------------
  // 1. 主機場跑道色彩貼圖（36／18）；其他機場由 createRunwayColorMap 依各自資料產生
  // ---------------------------------------------------------------------------
  const runwayColorMap = createRunwayColorMap(RUNWAY_CONFIG.length, RUNWAY_CONFIG.width, ['36', '18'], aniso);

  // ---------------------------------------------------------------------------
  // 2. Taxiway Asphalt Color Map with Aviation Yellow Centerline
  // ---------------------------------------------------------------------------
  const twCanvas = document.createElement('canvas');
  twCanvas.width = 256;
  twCanvas.height = 512;
  const twCtx = twCanvas.getContext('2d')!;
  twCtx.fillStyle = '#323840';
  twCtx.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 1800; i++) {
    const x = (i * 73) % 256;
    const y = (i * 199) % 512;
    const v = 42 + ((i * 29) % 20);
    twCtx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.25)`;
    twCtx.fillRect(x, y, 2, 3);
  }
  // Double yellow outer taxiway shoulders
  twCtx.fillStyle = '#eab308';
  twCtx.fillRect(18, 0, 5, 512);
  twCtx.fillRect(233, 0, 5, 512);
  // Solid yellow taxiway centerline
  twCtx.fillStyle = '#facc15';
  twCtx.fillRect(123, 0, 10, 512);

  const taxiwayColorMap = new THREE.CanvasTexture(twCanvas);
  taxiwayColorMap.colorSpace = THREE.SRGBColorSpace;
  taxiwayColorMap.wrapS = THREE.ClampToEdgeWrapping;
  taxiwayColorMap.wrapT = THREE.RepeatWrapping;
  taxiwayColorMap.repeat.set(1, Math.round((14 * RUNWAY_CONFIG.length) / 920));
  taxiwayColorMap.anisotropy = aniso;

  // ---------------------------------------------------------------------------
  // 3. Runway Micro-Asphalt Bump Map
  // ---------------------------------------------------------------------------
  const rwBumpCanvas = document.createElement('canvas');
  rwBumpCanvas.width = 256;
  rwBumpCanvas.height = 256;
  const bCtx = rwBumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const x = (i * 89) % 256;
    const y = (i * 173) % 256;
    const v = 96 + ((i * 47) % 72);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(x, y, 2, 2);
  }
  const runwayBumpMap = new THREE.CanvasTexture(rwBumpCanvas);
  runwayBumpMap.wrapS = THREE.RepeatWrapping;
  runwayBumpMap.wrapT = THREE.RepeatWrapping;
  runwayBumpMap.repeat.set(4, Math.round((42 * RUNWAY_CONFIG.length) / 920));
  runwayBumpMap.anisotropy = aniso;

  // ---------------------------------------------------------------------------
  // 4. Terrain Organic Micro-Bump Map
  // ---------------------------------------------------------------------------
  const tBumpCanvas = document.createElement('canvas');
  tBumpCanvas.width = 256;
  tBumpCanvas.height = 256;
  const tCtx = tBumpCanvas.getContext('2d')!;
  tCtx.fillStyle = '#808080';
  tCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3600; i++) {
    const x = (i * 71) % 256;
    const y = (i * 139) % 256;
    const r = 1 + (i % 3);
    const v = 90 + ((i * 53) % 80);
    tCtx.fillStyle = `rgb(${v},${v},${v})`;
    tCtx.fillRect(x, y, r, r);
  }
  const terrainBumpMap = new THREE.CanvasTexture(tBumpCanvas);
  terrainBumpMap.wrapS = THREE.RepeatWrapping;
  terrainBumpMap.wrapT = THREE.RepeatWrapping;
  terrainBumpMap.repeat.set(56, 56);

  // ---------------------------------------------------------------------------
  // 5. Aircraft Panel-Line & Brushed Metal Roughness Map
  // ---------------------------------------------------------------------------
  const aCanvas = document.createElement('canvas');
  aCanvas.width = 256;
  aCanvas.height = 256;
  const aCtx = aCanvas.getContext('2d')!;
  aCtx.fillStyle = '#686868';
  aCtx.fillRect(0, 0, 256, 256);
  aCtx.strokeStyle = '#9e9e9e';
  aCtx.lineWidth = 1;
  for (let p = 32; p < 256; p += 64) {
    aCtx.beginPath();
    aCtx.moveTo(0, p);
    aCtx.lineTo(256, p);
    aCtx.moveTo(p, 0);
    aCtx.lineTo(p, 256);
    aCtx.stroke();
  }
  const aircraftRoughnessMap = new THREE.CanvasTexture(aCanvas);
  aircraftRoughnessMap.wrapS = THREE.RepeatWrapping;
  aircraftRoughnessMap.wrapT = THREE.RepeatWrapping;
  aircraftRoughnessMap.repeat.set(3, 6);

  // ---------------------------------------------------------------------------
  // 6. Airbus Commercial Airliner Fuselage Livery & Cabin Windows Texture (1024 x 512)
  // Cylinder UV mapping after rotateX(PI/2):
  //   u = 0.0 / 1.0 -> Belly (bottom), u = 0.25 -> Right side, u = 0.50 -> Top crown, u = 0.75 -> Left side
  //   v = 0 (canvas bottom y=512) -> Nose (-Z), v = 1 (canvas top y=0) -> Tail (+Z)
  // ---------------------------------------------------------------------------
  const fusCanvas = document.createElement('canvas');
  fusCanvas.width = 1024;
  fusCanvas.height = 512;
  const fCtx = fusCanvas.getContext('2d')!;

  // Clean aviation gloss white fuselage base
  fCtx.fillStyle = '#f2f5f9';
  fCtx.fillRect(0, 0, 1024, 512);

  // Subtle light cool-grey lower belly fairing (around u=0..0.14 and u=0.86..1.0)
  fCtx.fillStyle = '#cbd5e1';
  fCtx.fillRect(0, 0, 152, 512);
  fCtx.fillRect(872, 0, 152, 512);

  // Modern Airbus-inspired dual-tone cheatline stripe (Deep Navy + Sky Cyan + Gold accent)
  const drawSideLivery = (centerX: number, sign: 1 | -1) => {
    // Lower cheatline band below passenger windows (shifted toward belly)
    const stripeX = centerX - sign * 58;
    fCtx.fillStyle = '#0c4a6e';
    fCtx.fillRect(stripeX - 18, 0, 36, 512);

    fCtx.fillStyle = '#0284c7';
    fCtx.fillRect(stripeX + sign * 18 - 7, 0, 14, 512);

    fCtx.fillStyle = '#f59e0b';
    fCtx.fillRect(stripeX + sign * 28 - 2, 0, 4, 512);

    // Subtle fuselage panel seam lines
    fCtx.strokeStyle = 'rgba(100, 116, 139, 0.22)';
    fCtx.lineWidth = 1;
    for (let y = 24; y < 512; y += 38) {
      fCtx.beginPath();
      fCtx.moveTo(centerX - 120, y);
      fCtx.lineTo(centerX + 120, y);
      fCtx.stroke();
    }

    // Crisp row of Airbus rounded rectangular cabin windows (positioned slightly above midline)
    const winX = centerX + sign * 20;
    for (let y = 38; y <= 468; y += 13) {
      // Skip gaps where passenger doors & overwing exits sit
      if (
        (y > 54 && y < 74) ||
        (y > 234 && y < 270) ||
        (y > 432 && y < 454)
      ) {
        continue;
      }
      // Subtle metallic bezel
      fCtx.fillStyle = '#94a3b8';
      fCtx.fillRect(winX - 9, y - 4.5, 18, 8);
      // Dark tinted cabin glass
      fCtx.fillStyle = '#0b1924';
      fCtx.fillRect(winX - 7.5, y - 3.5, 15, 6);
      // Subtle sky glint inside glass
      fCtx.fillStyle = 'rgba(186, 230, 253, 0.42)';
      fCtx.fillRect(winX + sign * 2, y - 2.5, 4, 3.5);
    }

    // Passenger boarding doors (fore & aft) + overwing emergency exit outlines
    const drawDoor = (doorY: number, tall: boolean) => {
      const h = tall ? 18 : 13;
      const w = tall ? 46 : 30;
      const dx = centerX + sign * 4;
      fCtx.strokeStyle = '#64748b';
      fCtx.lineWidth = 1.6;
      fCtx.strokeRect(dx - w / 2, doorY - h / 2, w, h);
      // Tiny door porthole window
      fCtx.fillStyle = '#0f2230';
      fCtx.fillRect(winX - 4, doorY - 2, 8, 4);
    };
    drawDoor(64, true); // Aft door
    drawDoor(246, false); // Overwing exit 1
    drawDoor(262, false); // Overwing exit 2
    drawDoor(444, true); // Fore boarding door
  };

  // Starboard (u = 0.25 -> x = 256, top is +X toward 512)
  drawSideLivery(256, 1);
  // Port (u = 0.75 -> x = 768, top is -X toward 512)
  drawSideLivery(768, -1);

  const airlinerFuselageMap = new THREE.CanvasTexture(fusCanvas);
  airlinerFuselageMap.colorSpace = THREE.SRGBColorSpace;
  airlinerFuselageMap.anisotropy = aniso;
  airlinerFuselageMap.needsUpdate = true;

  // ---------------------------------------------------------------------------
  // 7. Urban CBD Glass Skyscraper Facade (Day Color + Dusk Emissive Window Map)
  // ---------------------------------------------------------------------------
  const glassDayCanvas = document.createElement('canvas');
  glassDayCanvas.width = 256;
  glassDayCanvas.height = 512;
  const gdCtx = glassDayCanvas.getContext('2d')!;

  const glassEmisCanvas = document.createElement('canvas');
  glassEmisCanvas.width = 256;
  glassEmisCanvas.height = 512;
  const geCtx = glassEmisCanvas.getContext('2d')!;

  gdCtx.fillStyle = '#314459';
  gdCtx.fillRect(0, 0, 256, 512);
  geCtx.fillStyle = '#000000';
  geCtx.fillRect(0, 0, 256, 512);

  let wSeed = 41321;
  const wRand = () => {
    wSeed = (wSeed * 16807) % 2147483647;
    return (wSeed - 1) / 2147483646;
  };

  const glassCols = 8;
  const glassRows = 24;
  const gw = 256 / glassCols;
  const gh = 512 / glassRows;

  for (let r = 0; r < glassRows; r++) {
    const floorLitProb = wRand() > 0.34 ? 0.72 : 0.16;
    const floorTintWarm = wRand() > 0.38;
    // Horizontal spandrel slab beam
    gdCtx.fillStyle = '#1e2c3b';
    gdCtx.fillRect(0, r * gh, 256, 4);

    for (let c = 0; c < glassCols; c++) {
      const rx = c * gw + 3;
      const ry = r * gh + 5;
      const rw = gw - 6;
      const rh = gh - 7;

      // Reflective architectural glass pane
      const paneTone = 72 + Math.floor(wRand() * 34);
      gdCtx.fillStyle = `rgb(${paneTone}, ${paneTone + 22}, ${paneTone + 44})`;
      gdCtx.fillRect(rx, ry, rw, rh);

      // Subtle glass reflection highlight
      gdCtx.fillStyle = 'rgba(186, 230, 253, 0.22)';
      gdCtx.fillRect(rx, ry, rw, Math.max(2, rh * 0.3));

      // Dusk lit office windows
      if (wRand() < floorLitProb) {
        geCtx.fillStyle = floorTintWarm ? '#ffd28a' : '#bfe9ff';
        geCtx.fillRect(rx + 1, ry + 1, rw - 2, rh - 2);
      }
    }
  }

  const buildingGlassDayMap = new THREE.CanvasTexture(glassDayCanvas);
  buildingGlassDayMap.colorSpace = THREE.SRGBColorSpace;
  buildingGlassDayMap.wrapS = THREE.RepeatWrapping;
  buildingGlassDayMap.wrapT = THREE.RepeatWrapping;
  buildingGlassDayMap.anisotropy = aniso;

  const buildingGlassEmissiveMap = new THREE.CanvasTexture(glassEmisCanvas);
  buildingGlassEmissiveMap.colorSpace = THREE.SRGBColorSpace;
  buildingGlassEmissiveMap.wrapS = THREE.RepeatWrapping;
  buildingGlassEmissiveMap.wrapT = THREE.RepeatWrapping;
  buildingGlassEmissiveMap.anisotropy = aniso;

  // ---------------------------------------------------------------------------
  // 8. Urban Mid-Rise Residential / Commercial Facade (Day + Dusk Emissive)
  // ---------------------------------------------------------------------------
  const resDayCanvas = document.createElement('canvas');
  resDayCanvas.width = 256;
  resDayCanvas.height = 256;
  const rdCtx = resDayCanvas.getContext('2d')!;

  const resEmisCanvas = document.createElement('canvas');
  resEmisCanvas.width = 256;
  resEmisCanvas.height = 256;
  const reCtx = resEmisCanvas.getContext('2d')!;

  rdCtx.fillStyle = '#9aa3ad';
  rdCtx.fillRect(0, 0, 256, 256);
  reCtx.fillStyle = '#000000';
  reCtx.fillRect(0, 0, 256, 256);

  const resCols = 6;
  const resRows = 8;
  const rwCell = 256 / resCols;
  const rhCell = 256 / resRows;

  for (let r = 0; r < resRows; r++) {
    // Balcony ledge shadow line
    rdCtx.fillStyle = '#7c8590';
    rdCtx.fillRect(0, r * rhCell, 256, 3);

    for (let c = 0; c < resCols; c++) {
      const wx = c * rwCell + 7;
      const wy = r * rhCell + 7;
      const ww = rwCell - 14;
      const wh = rhCell - 12;

      rdCtx.fillStyle = '#263544';
      rdCtx.fillRect(wx, wy, ww, wh);

      if (wRand() < 0.44) {
        const warm = wRand() > 0.2;
        reCtx.fillStyle = warm ? '#ffca78' : '#d8f1ff';
        reCtx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
      }
    }
  }

  const buildingResDayMap = new THREE.CanvasTexture(resDayCanvas);
  buildingResDayMap.colorSpace = THREE.SRGBColorSpace;
  buildingResDayMap.wrapS = THREE.RepeatWrapping;
  buildingResDayMap.wrapT = THREE.RepeatWrapping;
  buildingResDayMap.anisotropy = aniso;

  const buildingResEmissiveMap = new THREE.CanvasTexture(resEmisCanvas);
  buildingResEmissiveMap.colorSpace = THREE.SRGBColorSpace;
  buildingResEmissiveMap.wrapS = THREE.RepeatWrapping;
  buildingResEmissiveMap.wrapT = THREE.RepeatWrapping;
  buildingResEmissiveMap.anisotropy = aniso;

  // ---------------------------------------------------------------------------
  // 9. Urban Avenue Asphalt Texture (with double yellow divider & lane dashes)
  // ---------------------------------------------------------------------------
  const roadCanvas = document.createElement('canvas');
  roadCanvas.width = 256;
  roadCanvas.height = 256;
  const rCtx = roadCanvas.getContext('2d')!;
  rCtx.fillStyle = '#2d333b';
  rCtx.fillRect(0, 0, 256, 256);
  // Sidewalks
  rCtx.fillStyle = '#6b7280';
  rCtx.fillRect(0, 0, 18, 256);
  rCtx.fillRect(238, 0, 18, 256);
  // Double yellow median
  rCtx.fillStyle = '#eab308';
  rCtx.fillRect(123, 0, 3, 256);
  rCtx.fillRect(130, 0, 3, 256);
  // Dashed white lane dividers
  rCtx.fillStyle = '#e2e8f0';
  for (let y = 16; y < 256; y += 64) {
    rCtx.fillRect(72, y, 4, 28);
    rCtx.fillRect(180, y, 4, 28);
  }
  const roadAsphaltMap = new THREE.CanvasTexture(roadCanvas);
  roadAsphaltMap.colorSpace = THREE.SRGBColorSpace;
  roadAsphaltMap.wrapS = THREE.ClampToEdgeWrapping;
  roadAsphaltMap.wrapT = THREE.RepeatWrapping;
  roadAsphaltMap.repeat.set(1, 16);
  roadAsphaltMap.anisotropy = aniso;

  // ---------------------------------------------------------------------------
  // 10. Soft Radial Contact Shadow Disc Texture
  // ---------------------------------------------------------------------------
  const sCanvas = document.createElement('canvas');
  sCanvas.width = 128;
  sCanvas.height = 128;
  const sCtx = sCanvas.getContext('2d')!;
  const sGrad = sCtx.createRadialGradient(64, 64, 8, 64, 64, 62);
  sGrad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  sGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
  sGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 128, 128);
  const contactShadowMap = new THREE.CanvasTexture(sCanvas);
  contactShadowMap.colorSpace = THREE.SRGBColorSpace;

  return {
    runwayColorMap,
    runwayBumpMap,
    taxiwayColorMap,
    terrainBumpMap,
    aircraftRoughnessMap,
    airlinerFuselageMap,
    buildingGlassDayMap,
    buildingGlassEmissiveMap,
    buildingResDayMap,
    buildingResEmissiveMap,
    roadAsphaltMap,
    contactShadowMap,
    dispose: () => {
      runwayColorMap.dispose();
      runwayBumpMap.dispose();
      taxiwayColorMap.dispose();
      terrainBumpMap.dispose();
      aircraftRoughnessMap.dispose();
      airlinerFuselageMap.dispose();
      buildingGlassDayMap.dispose();
      buildingGlassEmissiveMap.dispose();
      buildingResDayMap.dispose();
      buildingResEmissiveMap.dispose();
      roadAsphaltMap.dispose();
      contactShadowMap.dispose();
    },
  };
}
