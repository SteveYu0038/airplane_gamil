import * as THREE from 'three';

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
 * Generates all procedural CanvasTextures in-memory (zero external URLs / zero 404s).
 */
export function createProceduralTextures(maxAnisotropy: number): ProceduralTexturePack {
  const aniso = Math.min(Math.max(1, maxAnisotropy), 8);

  // ---------------------------------------------------------------------------
  // 1. Commercial Runway Asphalt Color Map (512 x 2048)
  // ---------------------------------------------------------------------------
  const rwCanvas = document.createElement('canvas');
  rwCanvas.width = 512;
  rwCanvas.height = 2048;
  const ctx = rwCanvas.getContext('2d')!;

  ctx.fillStyle = '#282d33';
  ctx.fillRect(0, 0, 512, 2048);

  for (let i = 0; i < 6500; i++) {
    const x = (i * 197) % 512;
    const y = (i * 571) % 2048;
    const shade = 34 + ((i * 31) % 22);
    ctx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade + 5}, 0.24)`;
    ctx.fillRect(x, y, 2, 4);
  }

  // Outer blast shoulders
  ctx.fillStyle = '#383e46';
  ctx.fillRect(0, 0, 26, 2048);
  ctx.fillRect(486, 0, 26, 2048);

  // Touchdown zone rubber skid marks
  const drawSkidZone = (centerY: number) => {
    const grad = ctx.createRadialGradient(256, centerY, 24, 256, centerY, 190);
    grad.addColorStop(0, 'rgba(12, 14, 17, 0.62)');
    grad.addColorStop(0.6, 'rgba(18, 20, 24, 0.30)');
    grad.addColorStop(1, 'rgba(18, 20, 24, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(92, centerY - 230, 328, 460);
  };
  drawSkidZone(420);
  drawSkidZone(1628);

  ctx.fillStyle = '#edf1f5';

  // Side edge solid lines
  ctx.fillRect(36, 20, 10, 2008);
  ctx.fillRect(466, 20, 10, 2008);

  // Commercial ICAO threshold piano keys (12 bars for wide 46m runway)
  const drawPianoKeys = (yStart: number) => {
    const barsPerSide = 6;
    const barW = 20;
    const gap = 10;
    for (let s = 0; s < barsPerSide; s++) {
      ctx.fillRect(62 + s * (barW + gap), yStart, barW, 88);
      ctx.fillRect(272 + s * (barW + gap), yStart, barW, 88);
    }
  };
  drawPianoKeys(38);
  drawPianoKeys(1922);

  // Touchdown aiming point bars + zone markers
  ctx.fillRect(98, 360, 44, 128);
  ctx.fillRect(370, 360, 44, 128);
  ctx.fillRect(98, 1560, 44, 128);
  ctx.fillRect(370, 1560, 44, 128);

  // Centerline dashes
  for (let y = 295; y <= 1710; y += 108) {
    ctx.fillRect(250, y, 12, 58);
  }

  // Runway designation numbers: "36" at south threshold (facing North -Z)
  ctx.save();
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '700 108px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('36', 256, 1825);
  ctx.restore();

  // "18" at north threshold
  ctx.save();
  ctx.translate(256, 224);
  ctx.rotate(Math.PI);
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '700 108px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('18', 0, 0);
  ctx.restore();

  const runwayColorMap = new THREE.CanvasTexture(rwCanvas);
  runwayColorMap.colorSpace = THREE.SRGBColorSpace;
  runwayColorMap.anisotropy = aniso;
  runwayColorMap.needsUpdate = true;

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
  taxiwayColorMap.repeat.set(1, 14);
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
  runwayBumpMap.repeat.set(4, 42);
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
