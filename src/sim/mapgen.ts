/**
 * Map schema, survival pressure configuration, presets, and seeded procedural generator.
 * Supports all 6 survival pressures cleanly (including Arctic solitaire with 0 rival bands).
 */
import { SeededRNG } from "./rng";

export const enum TerrainType {
  Savanna = 0,
  Grass = 1,
  Woodland = 2,
  Mud = 3,
  Rock = 4,
  WaterShallow = 5,
  WaterDeep = 6,
  Snow = 7,
}

export const enum ResourceType {
  None = 0,
  TreeAcacia = 1,
  TreePine = 2,
  BerryBush = 3,
  Flint = 4,
  Carcass = 5,
}

export type BiomeId = "savanna" | "highland" | "arctic";

export interface SurvivalProfile {
  /** Base mean temperature in °C. */
  baseTempC: number;
  /** Seasonal swing (+/- °C) across the year. */
  seasonalSwingC: number;
  /** Diurnal night drop (°C). */
  nightDropC: number;
  /** Dry-season waterhole evaporation severity (0..1). */
  droughtSeverity: number;
  /** Predator spawn pressure (0..1). */
  predatorIntensity: number;
  /** Food spoilage & illness multiplier. */
  spoilageRate: number;
  /** Rival hominid band settings (disabled in Arctic solitaire and MVP maps). */
  rivalBands: {
    enabled: boolean;
    count: number;
    aggression: number;
  };
}

export interface VictoryGoals {
  seasonsToSurvive: number;
  targetPopulation: number;
}

export interface MapGenParams {
  name: string;
  biome: BiomeId;
  isTutorial?: boolean;
  width: number;
  height: number;
  seed: number;
  waterCoverage: number; // 0.05..0.4
  treeDensity: number; // 0..0.3
  flintDensity: number; // 0.005..0.06
  berryDensity: number; // 0.005..0.06
  survival: SurvivalProfile;
  victory: VictoryGoals;
}

export interface MapData {
  version: 1;
  name: string;
  biome: BiomeId;
  isTutorial?: boolean;
  width: number;
  height: number;
  seed: number;
  terrain: number[]; // TerrainType[]
  resources: number[]; // ResourceType[]
  resourceAmounts: number[];
  startX: number;
  startY: number;
  survival: SurvivalProfile;
  victory: VictoryGoals;
}

export const MAP_PRESETS: Record<string, MapGenParams> = {
  olduvai_gorge: {
    name: "Olduvai Gorge (Tutorial)",
    biome: "savanna",
    isTutorial: true,
    width: 64,
    height: 64,
    seed: 104729,
    waterCoverage: 0.16,
    treeDensity: 0.09,
    flintDensity: 0.028,
    berryDensity: 0.032,
    survival: {
      baseTempC: 26,
      seasonalSwingC: 7,
      nightDropC: 11,
      droughtSeverity: 0.55,
      predatorIntensity: 0.45,
      spoilageRate: 1.05,
      rivalBands: { enabled: false, count: 0, aggression: 0 },
    },
    victory: { seasonsToSurvive: 3, targetPopulation: 20 },
  },
  highland_woodland: {
    name: "Highland Woodland",
    biome: "highland",
    width: 72,
    height: 72,
    seed: 88231,
    waterCoverage: 0.18,
    treeDensity: 0.18,
    flintDensity: 0.016,
    berryDensity: 0.024,
    survival: {
      baseTempC: 15,
      seasonalSwingC: 11,
      nightDropC: 12,
      droughtSeverity: 0.25,
      predatorIntensity: 0.7,
      spoilageRate: 0.85,
      rivalBands: { enabled: false, count: 0, aggression: 0 },
    },
    victory: { seasonsToSurvive: 3, targetPopulation: 20 },
  },
  arctic_solitaire: {
    name: "Arctic Frontier (Solitaire)",
    biome: "arctic",
    width: 64,
    height: 64,
    seed: 40404,
    waterCoverage: 0.14,
    treeDensity: 0.04,
    flintDensity: 0.02,
    berryDensity: 0.008,
    survival: {
      baseTempC: -2,
      seasonalSwingC: 16,
      nightDropC: 10,
      droughtSeverity: 0.1,
      predatorIntensity: 0.45,
      spoilageRate: 0.35,
      // No rival hominids in the Arctic: pure high-stakes solitaire
      rivalBands: { enabled: false, count: 0, aggression: 0 },
    },
    victory: { seasonsToSurvive: 3, targetPopulation: 16 },
  },
};

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;

  const hash = (ix: number, iy: number) => {
    let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
    h = ((h ^ (h >> 13)) * 1274126177) | 0;
    return ((h ^ (h >> 16)) >>> 0) / 4294967296;
  };

  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < 4; i++) {
    sum += valueNoise2D(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export function isWalkableTerrain(t: TerrainType): boolean {
  return t !== TerrainType.WaterDeep && t !== TerrainType.WaterShallow;
}

export function generateMap(params: MapGenParams): MapData {
  const { width, height, seed, biome } = params;
  const rng = new SeededRNG(seed);
  const size = width * height;
  const terrain = new Array<number>(size).fill(TerrainType.Savanna);
  const resources = new Array<number>(size).fill(ResourceType.None);
  const resourceAmounts = new Array<number>(size).fill(0);

  // Winding river centerline
  const riverOffset = rng.range(0, Math.PI * 2);
  const waterThreshold = 0.25 + params.waterCoverage * 0.45;

  for (let y = 0; y < height; y++) {
    const riverX =
      width * 0.5 +
      Math.sin((y / height) * Math.PI * 2.2 + riverOffset) * (width * 0.18) +
      Math.cos((y / height) * Math.PI * 4.5 + riverOffset) * 3;

    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const elev = fbm(x * 0.08, y * 0.08, seed);
      const moist = fbm(x * 0.1 + 50, y * 0.1 + 50, seed + 1337);
      const distRiver = Math.abs(x - riverX);

      let t: TerrainType;
      if (distRiver < 1.8 || elev < waterThreshold * 0.55) {
        t = TerrainType.WaterDeep;
      } else if (distRiver < 3.4 || elev < waterThreshold * 0.72) {
        t = TerrainType.WaterShallow;
      } else if (distRiver < 4.5) {
        t = TerrainType.Mud;
      } else if (elev > 0.76) {
        t = TerrainType.Rock;
      } else if (biome === "arctic") {
        t = elev > 0.62 ? TerrainType.Rock : TerrainType.Snow;
      } else if (biome === "highland") {
        t = moist > 0.54 ? TerrainType.Woodland : TerrainType.Grass;
      } else {
        // Savanna
        t = moist > 0.62 ? TerrainType.Grass : moist > 0.48 ? TerrainType.Savanna : TerrainType.Savanna;
        if (moist > 0.72) t = TerrainType.Woodland;
      }
      terrain[idx] = t;

      // Scatter resources on walkable tiles
      if (isWalkableTerrain(t)) {
        const r = rng.next();
        if (t === TerrainType.Rock && r < params.flintDensity * 5) {
          resources[idx] = ResourceType.Flint;
          resourceAmounts[idx] = rng.int(40, 65);
        } else if (r < params.flintDensity) {
          resources[idx] = ResourceType.Flint;
          resourceAmounts[idx] = rng.int(30, 50);
        } else if (r < params.flintDensity + params.berryDensity && t !== TerrainType.Rock && t !== TerrainType.Mud) {
          resources[idx] = ResourceType.BerryBush;
          resourceAmounts[idx] = rng.int(28, 42);
        } else if (
          r < params.flintDensity + params.berryDensity + params.treeDensity &&
          t !== TerrainType.Rock
        ) {
          resources[idx] =
            biome === "savanna" ? ResourceType.TreeAcacia : ResourceType.TreePine;
          resourceAmounts[idx] = rng.int(30, 48);
        }
      }
    }
  }

  // Pick a walkable starting camp near the river (within 6-12 tiles of map center)
  let startX = Math.floor(width / 2);
  let startY = Math.floor(height / 2);
  outer: for (let radius = 3; radius < Math.min(width, height) / 2; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const tx = Math.floor(width / 2) + dx;
        const ty = Math.floor(height / 2) + dy;
        if (tx < 4 || ty < 4 || tx >= width - 4 || ty >= height - 4) continue;
        const t = terrain[ty * width + tx] as TerrainType;
        if (isWalkableTerrain(t) && t !== TerrainType.Rock) {
          // Prefer a clearing near water
          let nearWater = false;
          for (let wy = -5; wy <= 5; wy++) {
            for (let wx = -5; wx <= 5; wx++) {
              const wt = terrain[(ty + wy) * width + (tx + wx)] as TerrainType;
              if (wt === TerrainType.WaterShallow || wt === TerrainType.WaterDeep) {
                nearWater = true;
              }
            }
          }
          if (nearWater) {
            startX = tx;
            startY = ty;
            break outer;
          }
        }
      }
    }
  }

  // Clear a small 3x3 camp glade and ensure starter flint & berries nearby
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const idx = (startY + dy) * width + (startX + dx);
      if (isWalkableTerrain(terrain[idx] as TerrainType)) {
        resources[idx] = ResourceType.None;
        resourceAmounts[idx] = 0;
      }
    }
  }

  // Guarantee at least 2 starter berry bushes and 2 starter flint deposits near camp
  const guaranteeNear = (res: ResourceType, amt: number, offsets: [number, number][]) => {
    for (const [ox, oy] of offsets) {
      const gx = Math.max(1, Math.min(width - 2, startX + ox));
      const gy = Math.max(1, Math.min(height - 2, startY + oy));
      const idx = gy * width + gx;
      if (isWalkableTerrain(terrain[idx] as TerrainType) && resources[idx] === ResourceType.None) {
        resources[idx] = res;
        resourceAmounts[idx] = amt;
      }
    }
  };
  guaranteeNear(ResourceType.BerryBush, 36, [
    [3, 1],
    [-3, 2],
  ]);
  guaranteeNear(ResourceType.Flint, 40, [
    [2, -3],
    [-2, -3],
  ]);
  guaranteeNear(
    biome === "savanna" ? ResourceType.TreeAcacia : ResourceType.TreePine,
    40,
    [
      [3, -2],
      [-4, -1],
    ]
  );

  return {
    version: 1,
    name: params.name,
    biome,
    isTutorial: params.isTutorial,
    width,
    height,
    seed,
    terrain,
    resources,
    resourceAmounts,
    startX,
    startY,
    survival: structuredClone(params.survival),
    victory: structuredClone(params.victory),
  };
}

export function validateMapData(raw: unknown): MapData | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Partial<MapData>;
  if (m.version !== 1) return null;
  if (typeof m.width !== "number" || typeof m.height !== "number") return null;
  if (m.width < 32 || m.width > 256 || m.height < 32 || m.height > 256) return null;
  const expected = m.width * m.height;
  if (
    !Array.isArray(m.terrain) ||
    m.terrain.length !== expected ||
    !Array.isArray(m.resources) ||
    m.resources.length !== expected ||
    !Array.isArray(m.resourceAmounts) ||
    m.resourceAmounts.length !== expected
  ) {
    return null;
  }
  return m as MapData;
}
