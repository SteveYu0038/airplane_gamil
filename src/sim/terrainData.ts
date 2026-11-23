import { SimplexNoise2D } from './noise';

export interface RunwayConfig {
  centerX: number;
  centerZ: number;
  width: number;
  length: number;
  elevation: number;
  /** 起始位置（重心 Z 座標）：靠近南端跑道頭，機頭朝北（−Z，航向 360°） */
  spawnZ: number;
}

/** 航廈區錨點：航廈、塔台、機庫維持在原本的位置，不隨跑道延長移動 */
export const AIRPORT_CONFIG = {
  terminalCenterZ: 340,
} as const;

export const WORLD_CONFIG = {
  terrainSize: 6400,
  islandRadius: 2050,
  waterLevel: 0,
  maxPeakHeight: 280,
} as const;

export const RUNWAY_CONFIG: RunwayConfig = {
  centerX: 0,
  // 3,000 × 45 m（ICAO 代碼 E 等級常見規格）：北端維持在 z = −120，向南延伸到 z = 2,880（填海段）
  centerZ: 1380,
  width: 45,
  length: 3000,
  elevation: 8.0,
  spawnZ: 2820, // 南端跑道頭內約 60 m，前方約 2,940 m 可用
};

/** 跑道北端與南端的 Z 座標 */
export const RUNWAY_NORTH_END_Z = RUNWAY_CONFIG.centerZ - RUNWAY_CONFIG.length * 0.5;
export const RUNWAY_SOUTH_END_Z = RUNWAY_CONFIG.centerZ + RUNWAY_CONFIG.length * 0.5;

/**
 * River / Coastal Bay channel crossing the metropolis north of the airport
 * (spanned by the signature cross-bay suspension bridge).
 */
export const BAY_CHANNEL = {
  centerZ: -390,
  halfWidth: 115,
} as const;

const terrainNoise = new SimplexNoise2D(421337);
const detailNoise = new SimplexNoise2D(998123);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Returns 0 inside the flat airport runway + taxiway + terminal apron plateau,
 * smoothly blending to 1 outside.
 */
export function getAirportBlendFactor(x: number, z: number): number {
  // Asymmetric east apron for parallel taxiway, terminal building, jet bridges & control tower
  const minX = RUNWAY_CONFIG.centerX - (RUNWAY_CONFIG.width * 0.5 + 48);
  const maxX = RUNWAY_CONFIG.centerX + (RUNWAY_CONFIG.width * 0.5 + 175);
  const halfL = RUNWAY_CONFIG.length * 0.5 + 75;

  const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0;
  const dz = Math.max(0, Math.abs(z - RUNWAY_CONFIG.centerZ) - halfL);
  const dist = Math.hypot(dx, dz);
  return smoothstep(0, 110, dist);
}

/**
 * Returns 0 inside the flat urban metropolis coastal shelves (East CBD, West Marina City,
 * and North Bay Downtown), smoothly blending to 1 in suburban hills/mountains.
 */
export function getUrbanDistrictFactor(x: number, z: number): number {
  // East CBD & Waterfront district (x: 240..980, z: -220..760)
  const dxE = x < 240 ? 240 - x : x > 980 ? x - 980 : 0;
  const dzE = z < -220 ? -220 - z : z > 760 ? z - 760 : 0;
  const dEast = Math.hypot(dxE, dzE);

  // West Harbor & Mid-Rise district (x: -960..-170, z: -220..760)
  const dxW = x < -960 ? -960 - x : x > -170 ? x - -170 : 0;
  const dzW = z < -220 ? -220 - z : z > 760 ? z - 760 : 0;
  const dWest = Math.hypot(dxW, dzW);

  // North Bay Skyline district across the river channel (x: -900..900, z: -980..-560)
  // Leaves an open scenic flight corridor along x in [-115, 115]
  const dxN = x < -900 ? -900 - x : x > 900 ? x - 900 : 0;
  const dzN = z < -980 ? -980 - z : z > -560 ? z - -560 : 0;
  const dNorth = Math.hypot(dxN, dzN);

  const minDist = Math.min(dEast, dWest, dNorth);
  return 1 - smoothstep(0, 120, minDist);
}

/**
 * Checks whether (x, z) lies inside the urban river / coastal bay channel.
 */
export function getBayChannelFactor(x: number, z: number): number {
  // Gentle sinusoidal curve to the coastal river channel
  const channelCenter = BAY_CHANNEL.centerZ + Math.sin(x * 0.0018) * 42;
  const distZ = Math.abs(z - channelCenter);
  const inLength = 1 - smoothstep(1400, 1950, Math.abs(x));
  return (1 - smoothstep(BAY_CHANNEL.halfWidth * 0.65, BAY_CHANNEL.halfWidth + 45, distZ)) * inLength;
}

/**
 * Checks whether (x, z) is on the paved commercial runway surface.
 */
export function isOnRunway(x: number, z: number): boolean {
  const halfW = RUNWAY_CONFIG.width * 0.5;
  const halfL = RUNWAY_CONFIG.length * 0.5;
  return (
    Math.abs(x - RUNWAY_CONFIG.centerX) <= halfW &&
    Math.abs(z - RUNWAY_CONFIG.centerZ) <= halfL
  );
}

/**
 * Checks whether (x, z) is inside the obstacle-free runway approach/departure corridor.
 */
export function isInFlightCorridor(x: number, z: number): boolean {
  return (
    Math.abs(x - RUNWAY_CONFIG.centerX) < 128 &&
    z > RUNWAY_NORTH_END_Z - 900 &&
    z < RUNWAY_SOUTH_END_Z + 650
  );
}

/**
 * Samples deterministic metropolis + coastal mountain terrain height at (x, z).
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const normR = r / WORLD_CONFIG.islandRadius;

  // Natural coastline variation
  const coastWarp = terrainNoise.fbm(x * 0.00068, z * 0.00068, 3) * 0.22;
  const effectiveR = normR + coastWarp;

  const islandMask = 1 - smoothstep(0.42, 1.02, effectiveR);
  const seabedDrop = smoothstep(0.92, 1.32, effectiveR) * -32;

  // Gentle rolling foothills surrounding the metropolis
  const hills = (terrainNoise.fbm(x * 0.0011, z * 0.0011, 5) * 0.5 + 0.5) * 46;

  // Dramatic distant mountain range framing the far north, northwest, and northeast horizon
  const ridgeVal = terrainNoise.ridged(x * 0.00085 + 2.4, z * 0.00085 - 1.5, 4);
  const peakNW = Math.exp(-(((x + 860) * (x + 860) + (z + 1260) * (z + 1260)) / (540 * 540)));
  const peakNE = Math.exp(-(((x - 920) * (x - 920) + (z + 1180) * (z + 1180)) / (520 * 520)));
  const peakFarN = Math.exp(-(((x - 60) * (x - 60) + (z + 1480) * (z + 1480)) / (490 * 490)));
  const mountainEnvelope = Math.min(1.25, peakNW * 1.15 + peakNE * 1.05 + peakFarN * 1.1);

  const mountains =
    ridgeVal * (35 + mountainEnvelope * 245) * smoothstep(0.08, 0.38, islandMask);

  const micro = detailNoise.fbm(x * 0.005, z * 0.005, 3) * 3.2 * islandMask;
  let height = -14 + islandMask * (22 + hills + mountains) + micro + seabedDrop;

  // Flatten coastal urban metropolis shelves to clean city elevation (8.0m)
  const urbanBlend = getUrbanDistrictFactor(x, z);
  if (urbanBlend > 0.001) {
    height = height * (1 - urbanBlend) + RUNWAY_CONFIG.elevation * urbanBlend;
  }

  // Carve the scenic coastal bay / urban river channel between airport south shore and north downtown
  const channelBlend = getBayChannelFactor(x, z);
  if (channelBlend > 0.001) {
    height = height * (1 - channelBlend) + -11.5 * channelBlend;
  }

  // Strictly carve and preserve the flat airport runway & terminal plateau
  const airportBlend = getAirportBlendFactor(x, z);
  height = RUNWAY_CONFIG.elevation * (1 - airportBlend) + height * airportBlend;

  return height;
}

/**
 * Computes approximate terrain surface slope magnitude (0 = flat, > 0.7 = steep cliff).
 */
export function sampleTerrainSlope(x: number, z: number): number {
  const eps = 5;
  const hL = sampleTerrainHeight(x - eps, z);
  const hR = sampleTerrainHeight(x + eps, z);
  const hD = sampleTerrainHeight(x, z - eps);
  const hU = sampleTerrainHeight(x, z + eps);
  const dx = (hR - hL) / (2 * eps);
  const dz = (hU - hD) / (2 * eps);
  return Math.hypot(dx, dz);
}

export interface RGBColor {
  r: number;
  g: number;
  b: number;
}

function lerpColor(a: RGBColor, b: RGBColor, t: number): RGBColor {
  const c = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * c,
    g: a.g + (b.g - a.g) * c,
    b: a.b + (b.b - a.b) * c,
  };
}

const COL_DEEP_BED: RGBColor = { r: 0.04, g: 0.19, b: 0.32 };
const COL_SAND: RGBColor = { r: 0.84, g: 0.74, b: 0.52 };
const COL_URBAN_GROUND: RGBColor = { r: 0.34, g: 0.37, b: 0.40 };
const COL_GRASS_LOW: RGBColor = { r: 0.19, g: 0.45, b: 0.19 };
const COL_GRASS_HIGH: RGBColor = { r: 0.12, g: 0.31, b: 0.15 };
const COL_ROCK: RGBColor = { r: 0.33, g: 0.33, b: 0.35 };
const COL_ROCK_DARK: RGBColor = { r: 0.21, g: 0.22, b: 0.25 };
const COL_SNOW: RGBColor = { r: 0.93, g: 0.96, b: 0.99 };

/**
 * Returns height-, slope-, and urban-zone-based sRGB color (0..1) for terrain vertex coloring.
 */
export function sampleBiomeColor(
  height: number,
  slope: number,
  x: number,
  z: number
): RGBColor {
  const variation = detailNoise.noise2D(x * 0.007, z * 0.007) * 0.03;

  let base: RGBColor;
  if (height < -1.0) {
    base = lerpColor(COL_DEEP_BED, COL_SAND, smoothstep(-14, -1.0, height));
  } else if (height < 4.5) {
    base = lerpColor(COL_SAND, COL_GRASS_LOW, smoothstep(1.2, 4.5, height));
  } else if (height < 60) {
    base = lerpColor(COL_GRASS_LOW, COL_GRASS_HIGH, smoothstep(10, 60, height));
  } else if (height < 130) {
    base = lerpColor(COL_GRASS_HIGH, COL_ROCK, smoothstep(60, 118, height));
  } else if (height < 168) {
    base = lerpColor(COL_ROCK, COL_SNOW, smoothstep(130, 168, height));
  } else {
    base = { ...COL_SNOW };
  }

  // Blend urban concrete/pavement ground tone inside city blocks (keeping parks green)
  const urbanZone = getUrbanDistrictFactor(x, z);
  if (urbanZone > 0.2 && height > 4.5 && height < 14 && !isInFlightCorridor(x, z)) {
    // Carve out lush urban green park patches deterministically
    const parkSignal = detailNoise.noise2D(x * 0.0038 + 4.2, z * 0.0038 - 1.9);
    if (parkSignal < 0.32) {
      base = lerpColor(base, COL_URBAN_GROUND, urbanZone * 0.72);
    }
  }

  // Steep slopes expose mountain rock faces
  const cliffFactor = smoothstep(0.32, 0.78, slope);
  if (height > 3.0 && cliffFactor > 0.01) {
    const rockTint = height > 95 ? COL_ROCK_DARK : COL_ROCK;
    base = lerpColor(base, rockTint, cliffFactor * 0.9);
  }

  // High snow peaks
  if (height > 148 && slope < 0.55) {
    const snowCap = smoothstep(148, 175, height) * (1 - smoothstep(0.24, 0.55, slope));
    base = lerpColor(base, COL_SNOW, snowCap);
  }

  return {
    r: Math.max(0, Math.min(1, base.r + variation)),
    g: Math.max(0, Math.min(1, base.g + variation)),
    b: Math.max(0, Math.min(1, base.b + variation)),
  };
}
