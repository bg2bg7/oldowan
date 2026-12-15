/**
 * Pure headless prehistoric tribal simulation engine (zero DOM dependencies).
 * Fixed logical tick rate: TICKS_PER_SEC = 10.
 *
 * Features:
 * - Smooth 8-way A* + line-of-sight smoothed movement & continuous wildlife steering
 * - Biological sex, life stages, family lineage, and patrilocal vs. matrilocal exogamy
 * - DF-style per-hominid job toggles (males default Hunt, females default Forage)
 * - Food-only camp storage, blueprint-first material hauling, and physical ground items
 * - Renewable berry bushes, non-felling twig/grass gathering, and grounded tribal shelters
 */
import { SeededRNG } from "./rng";
import {
  SubspeciesGenome,
  DerivedSubspeciesStats,
  deriveSubspeciesStats,
  createHomoErectusPreset,
} from "./genome";
import { TechId, TECH_TREE, CAPSTONE_TECHS, canUnlockTech } from "./tech";
import { MapData, TerrainType, ResourceType, isWalkableTerrain } from "./mapgen";

export const TICKS_PER_SEC = 10;
export const TICKS_PER_DAY = 300; // 30 seconds at 1x speed
export const DAYS_PER_SEASON = 8;
export const ADULT_AGE_YEARS = 14;

export type ResidenceRule = "patrilocal" | "matrilocal";
export type Sex = "male" | "female";
export type LifeStage = "child" | "adult";

export type BuildingType =
  | "hearth"
  | "knapping_spot"
  | "lean_to"
  | "brush_shelter"
  | "drying_rack"
  | "hide_tent"
  | "food_pit";

export type JobType = "hunt" | "forage" | "build" | "craft" | "hearth" | "haul";

export const JOB_TYPES: readonly JobType[] = [
  "hunt",
  "forage",
  "build",
  "craft",
  "hearth",
  "haul",
] as const;

export const JOB_LABELS: Record<JobType, string> = {
  hunt: "Hunt",
  forage: "Forage",
  build: "Build",
  craft: "Knap",
  hearth: "Fire",
  haul: "Haul",
};

export type MaterialType = "twigs" | "grass" | "flint" | "hide";
export type CarryKind = "berries" | "meat" | "twigs" | "grass" | "flint" | "hide" | null;
export type ToolType = "none" | "chopper" | "handaxe" | "spear";
export type ClothingType = "none" | "grass_wrap" | "hide_wrap" | "fur_parka";
export type GroundItemKind =
  | "meat"
  | "hide"
  | "chopper"
  | "handaxe"
  | "spear"
  | "grass_wrap"
  | "hide_wrap"
  | "fur_parka";

export interface ClothingDef {
  type: ClothingType;
  label: string;
  tier: number;
  warmthBonusC: number;
  rainProtection: number; // 0..1 fraction of rain/storm chill blocked
  material?: MaterialType;
  requiredTech?: TechId;
}

export const CLOTHING_DEFS: Record<ClothingType, ClothingDef> = {
  none: {
    type: "none",
    label: "Bare",
    tier: 0,
    warmthBonusC: 0,
    rainProtection: 0,
  },
  grass_wrap: {
    type: "grass_wrap",
    label: "Grass Cloak",
    tier: 1,
    warmthBonusC: 4,
    rainProtection: 0.35,
    material: "grass",
  },
  hide_wrap: {
    type: "hide_wrap",
    label: "Hide Wrap",
    tier: 2,
    warmthBonusC: 9,
    rainProtection: 0.6,
    material: "hide",
    requiredTech: "hide_scraping",
  },
  fur_parka: {
    type: "fur_parka",
    label: "Fur Parka",
    tier: 3,
    warmthBonusC: 16,
    rainProtection: 0.85,
    material: "hide",
    requiredTech: "stitched_furs",
  },
};

export type WeatherType =
  | "clear"
  | "overcast"
  | "rain"
  | "storm"
  | "snow"
  | "blizzard"
  | "heatwave";

export interface WeatherDef {
  type: WeatherType;
  label: string;
  tempDeltaC: number;
  fuelBurnMult: number;
  moveSpeedMult: number;
  wetChillC: number;
  hydrationDrainMult: number;
  regrowthBonus: number;
}

export const WEATHER_DEFS: Record<WeatherType, WeatherDef> = {
  clear: {
    type: "clear",
    label: "Clear",
    tempDeltaC: 0,
    fuelBurnMult: 1.0,
    moveSpeedMult: 1.0,
    wetChillC: 0,
    hydrationDrainMult: 1.0,
    regrowthBonus: 0,
  },
  overcast: {
    type: "overcast",
    label: "Overcast",
    tempDeltaC: -2,
    fuelBurnMult: 1.0,
    moveSpeedMult: 1.0,
    wetChillC: 0,
    hydrationDrainMult: 0.92,
    regrowthBonus: 0,
  },
  rain: {
    type: "rain",
    label: "Rain",
    tempDeltaC: -4,
    fuelBurnMult: 1.35,
    moveSpeedMult: 0.94,
    wetChillC: 4,
    hydrationDrainMult: 0.8,
    regrowthBonus: 2,
  },
  storm: {
    type: "storm",
    label: "Storm",
    tempDeltaC: -7,
    fuelBurnMult: 1.6,
    moveSpeedMult: 0.84,
    wetChillC: 8,
    hydrationDrainMult: 0.8,
    regrowthBonus: 3,
  },
  snow: {
    type: "snow",
    label: "Snow",
    tempDeltaC: -6,
    fuelBurnMult: 1.35,
    moveSpeedMult: 0.88,
    wetChillC: 3,
    hydrationDrainMult: 0.9,
    regrowthBonus: 0,
  },
  blizzard: {
    type: "blizzard",
    label: "Blizzard",
    tempDeltaC: -13,
    fuelBurnMult: 1.75,
    moveSpeedMult: 0.72,
    wetChillC: 7,
    hydrationDrainMult: 0.9,
    regrowthBonus: 0,
  },
  heatwave: {
    type: "heatwave",
    label: "Heatwave",
    tempDeltaC: 7,
    fuelBurnMult: 0.85,
    moveSpeedMult: 0.93,
    wetChillC: 0,
    hydrationDrainMult: 1.4,
    regrowthBonus: 0,
  },
};

export interface BuildingDef {
  type: BuildingType;
  label: string;
  description: string;
  materials: Partial<Record<MaterialType, number>>;
  requiredTech?: TechId;
  warmthRadius?: number;
  shelterSlots?: number;
  workTicks: number;
}

export const BUILDING_DEFS: Record<BuildingType, BuildingDef> = {
  hearth: {
    type: "hearth",
    label: "Camp Hearth",
    description: "Warmth, cooking, and nocturnal predator deterrence.",
    materials: { twigs: 4, flint: 2 },
    warmthRadius: 5,
    workTicks: 24,
  },
  knapping_spot: {
    type: "knapping_spot",
    label: "Knapping Spot",
    description: "Work stone for crafting choppers, handaxes, and spears on demand.",
    materials: { flint: 2 },
    workTicks: 15,
  },
  lean_to: {
    type: "lean_to",
    label: "Twig Lean-To",
    description: "Simple bent-twig and woven-grass wind shelter around the fire.",
    materials: { twigs: 3, grass: 3 },
    shelterSlots: 2,
    workTicks: 20,
  },
  brush_shelter: {
    type: "brush_shelter",
    label: "Brush Shelter",
    description: "Interlaced branches and thick grass thatch for a small family.",
    materials: { twigs: 5, grass: 5 },
    requiredTech: "windbreaks",
    shelterSlots: 4,
    workTicks: 32,
  },
  drying_rack: {
    type: "drying_rack",
    label: "Drying Rack",
    description: "Wooden frame for smoking and drying surplus meat.",
    materials: { twigs: 4, grass: 2 },
    requiredTech: "food_drying",
    workTicks: 24,
  },
  hide_tent: {
    type: "hide_tent",
    label: "Hide Tent",
    description: "Warm frame shelter draped with scraped animal hides.",
    materials: { twigs: 5, hide: 2 },
    requiredTech: "huts_and_pits",
    shelterSlots: 5,
    workTicks: 44,
  },
  food_pit: {
    type: "food_pit",
    label: "Food Pit",
    description: "Grass-lined earth pit that triples stored food shelf life.",
    materials: { flint: 2, grass: 3 },
    requiredTech: "huts_and_pits",
    workTicks: 30,
  },
};

export interface Building {
  id: number;
  type: BuildingType;
  x: number;
  y: number;
  built: boolean;
  progress: number;
  /** Fuel level 0..100 for hearths. */
  fuel: number;
  required: Partial<Record<MaterialType, number>>;
  delivered: Partial<Record<MaterialType, number>>;
}

export interface GroundItem {
  id: number;
  kind: GroundItemKind;
  amount: number;
  x: number;
  y: number;
  createdTick: number;
}

export type HominidTaskKind =
  | "idle"
  | "drink"
  | "warm"
  | "sleep"
  | "flee"
  | "forage"
  | "haul_food"
  | "pickup_meat"
  | "hunt"
  | "gather_for_blueprint"
  | "deliver_material"
  | "build"
  | "fetch_fuel"
  | "refuel"
  | "gather_for_craft"
  | "craft"
  | "equip_ground";

export interface Hominid {
  id: number;
  name: string;
  sex: Sex;
  lifeStage: LifeStage;
  ageYears: number;
  origin: "natal" | "immigrant";
  motherId: number | null;
  fatherId: number | null;
  partnerId: number | null;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  stridePhase: number;
  hunger: number; // 0..100 (100 = full)
  hydration: number; // 0..100 (100 = hydrated)
  warmth: number; // 0..100 (100 = warm)
  rest: number; // 0..100 (100 = rested)
  health: number; // 0..100
  tool: ToolType;
  clothing: ClothingType;
  jobs: Record<JobType, boolean>;
  carrying: { kind: CarryKind; amount: number };
  task: HominidTaskKind;
  taskLabel: string;
  targetX: number;
  targetY: number;
  targetEntityId: number | null;
  targetMaterial: MaterialType | null;
  craftTargetTool: ToolType | null;
  craftTargetClothing: ClothingType | null;
  path: [number, number][];
  workTimer: number;
}

export type WildlifeSpecies = "gazelle" | "boar" | "hyena";

export interface Wildlife {
  id: number;
  species: WildlifeSpecies;
  predator: boolean;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  health: number;
  wanderTimer: number;
}

export interface AlertEvent {
  id: number;
  tick: number;
  severity: "info" | "warn" | "danger";
  message: string;
  x: number;
  y: number;
}

/** Only food is stockpiled at camp; building materials, hides, and tools live in the world. */
export interface FoodStockpile {
  rawFood: number;
  cookedFood: number;
  driedMeat: number;
}

export interface SerializedSimulation {
  version: 2;
  tickCount: number;
  rngState: number;
  nextId: number;
  map: MapData;
  genome: SubspeciesGenome;
  residenceRule: ResidenceRule;
  stockpile: FoodStockpile;
  insight: number;
  unlockedTechs: TechId[];
  buildings: Building[];
  groundItems: GroundItem[];
  hominids: Hominid[];
  wildlife: Wildlife[];
  alerts: AlertEvent[];
  weather: WeatherType;
  weatherTimer: number;
  seasonsSurvived: number;
  victoryAchieved: boolean;
}

const MALE_NAMES = [
  "Boru", "Eku", "Goro", "Iru", "Jaka", "Mako", "Oba", "Peku", "Saro", "Taka",
  "Weko", "Zoku", "Kanu", "Toro", "Oru", "Daku", "Noru", "Baka", "Ketu", "Roku",
];

const FEMALE_NAMES = [
  "Aka", "Dara", "Fana", "Hala", "Kora", "Luma", "Nara", "Rina", "Umi", "Vara",
  "Yara", "Mina", "Saka", "Tala", "Ena", "Mira", "Sona", "Kira", "Lina", "Ona",
];

export function defaultJobsFor(sex: Sex, lifeStage: LifeStage): Record<JobType, boolean> {
  if (lifeStage === "child") {
    return {
      hunt: false,
      forage: false,
      build: false,
      craft: false,
      hearth: false,
      haul: false,
    };
  }
  return {
    hunt: sex === "male",
    forage: sex === "female",
    build: true,
    craft: true,
    hearth: true,
    haul: true,
  };
}

export function isBlueprintReady(b: Building): boolean {
  for (const [mat, req] of Object.entries(b.required) as [MaterialType, number][]) {
    if ((b.delivered[mat] ?? 0) < req) return false;
  }
  return true;
}

export function getMissingMaterials(b: Building): { mat: MaterialType; need: number }[] {
  const out: { mat: MaterialType; need: number }[] = [];
  for (const [mat, req] of Object.entries(b.required) as [MaterialType, number][]) {
    const have = b.delivered[mat] ?? 0;
    if (have < req) out.push({ mat, need: req - have });
  }
  return out;
}

export class Simulation {
  tickCount = 0;
  readonly rng: SeededRNG;
  private nextId = 1;

  readonly map: MapData;
  readonly genome: SubspeciesGenome;
  readonly stats: DerivedSubspeciesStats;
  residenceRule: ResidenceRule;

  stockpile: FoodStockpile = {
    rawFood: 26,
    cookedFood: 10,
    driedMeat: 0,
  };

  insight = 10;
  unlockedTechs = new Set<TechId>(["oldowan_flakes"]);

  buildings: Building[] = [];
  groundItems: GroundItem[] = [];
  hominids: Hominid[] = [];
  wildlife: Wildlife[] = [];
  alerts: AlertEvent[] = [];

  weather: WeatherType = "clear";
  weatherTimer = 180;
  seasonsSurvived = 0;
  victoryAchieved = false;
  private lastAlertTick: Record<string, number> = {};

  constructor(
    map: MapData,
    genome: SubspeciesGenome = createHomoErectusPreset(),
    fresh = true,
    residenceRule: ResidenceRule = "patrilocal"
  ) {
    this.map = structuredClone(map);
    this.genome = structuredClone(genome);
    this.stats = deriveSubspeciesStats(this.genome);
    this.residenceRule = residenceRule;
    this.rng = new SeededRNG(map.seed ^ 0x9e3779b9);

    if (fresh) {
      this.initializeFreshCamp();
    }
  }

  private allocId(): number {
    return this.nextId++;
  }

  private pickName(sex: Sex): string {
    const list = sex === "male" ? MALE_NAMES : FEMALE_NAMES;
    return list[this.allocId() % list.length] ?? (sex === "male" ? "Boru" : "Aka");
  }

  private initializeFreshCamp(): void {
    const { startX, startY } = this.map;
    this.weather = this.map.biome === "arctic" ? "snow" : "clear";
    this.weatherTimer = this.rng.int(140, 240);

    // Starting lit hearth & knapping spot
    this.buildings.push({
      id: this.allocId(),
      type: "hearth",
      x: startX,
      y: startY,
      built: true,
      progress: 100,
      fuel: 85,
      required: { ...BUILDING_DEFS.hearth.materials },
      delivered: { ...BUILDING_DEFS.hearth.materials },
    });
    this.buildings.push({
      id: this.allocId(),
      type: "knapping_spot",
      x: Math.min(this.map.width - 2, startX + 1),
      y: startY,
      built: true,
      progress: 100,
      fuel: 0,
      required: { ...BUILDING_DEFS.knapping_spot.materials },
      delivered: { ...BUILDING_DEFS.knapping_spot.materials },
    });

    // 8 starting adult band members (4 males, 4 females) arranged around the hearth
    const angles = [0, 0.8, 1.6, 2.4, 3.2, 4.0, 4.8, 5.6];
    for (let i = 0; i < 8; i++) {
      const sex: Sex = i % 2 === 0 ? "male" : "female";
      const ang = angles[i] ?? 0;
      const hx = Math.max(1, Math.min(this.map.width - 2, startX + Math.cos(ang) * 1.4));
      const hy = Math.max(1, Math.min(this.map.height - 2, startY + Math.sin(ang) * 1.4));
      this.hominids.push({
        id: this.allocId(),
        name: this.pickName(sex),
        sex,
        lifeStage: "adult",
        ageYears: this.rng.int(17, 27),
        origin: "natal",
        motherId: null,
        fatherId: null,
        partnerId: null,
        x: hx,
        y: hy,
        prevX: hx,
        prevY: hy,
        stridePhase: this.rng.range(0, Math.PI * 2),
        hunger: this.rng.range(72, 95),
        hydration: this.rng.range(75, 95),
        warmth: 85,
        rest: this.rng.range(75, 98),
        health: 100,
        tool: i < 2 ? "chopper" : "none",
        clothing: this.map.biome === "arctic" ? "hide_wrap" : "none",
        jobs: defaultJobsFor(sex, "adult"),
        carrying: { kind: null, amount: 0 },
        task: "idle",
        taskLabel: "Surveying camp",
        targetX: hx,
        targetY: hy,
        targetEntityId: null,
        targetMaterial: null,
        craftTargetTool: null,
        craftTargetClothing: null,
        path: [],
        workTimer: 0,
      });
    }

    // Establish 2 founding couples so family lineage starts active
    const males = this.hominids.filter((h) => h.sex === "male");
    const females = this.hominids.filter((h) => h.sex === "female");
    for (let i = 0; i < 2; i++) {
      const m = males[i];
      const f = females[i];
      if (m && f) {
        m.partnerId = f.id;
        f.partnerId = m.id;
      }
    }

    this.spawnInitialWildlife();
    this.pushAlert(
      "info",
      `${this.genome.name} band (${this.residenceRule}) established in ${this.map.name}.`,
      startX,
      startY
    );
    if (this.map.isTutorial) {
      this.pushAlert(
        "info",
        "Place a Twig Lean-To around the fire — workers gather twigs & grass automatically!",
        startX,
        startY
      );
    }
  }

  private spawnInitialWildlife(): void {
    const preyCount = 14;
    const predCount = Math.max(1, Math.round(this.map.survival.predatorIntensity * 5));

    const trySpawn = (species: WildlifeSpecies, predator: boolean) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        const x = this.rng.int(3, this.map.width - 4) + 0.5;
        const y = this.rng.int(3, this.map.height - 4) + 0.5;
        const dist = Math.hypot(x - this.map.startX, y - this.map.startY);
        if (dist < (predator ? 16 : 9)) continue;
        const t = this.map.terrain[Math.floor(y) * this.map.width + Math.floor(x)] as TerrainType;
        if (!isWalkableTerrain(t)) continue;
        this.wildlife.push({
          id: this.allocId(),
          species,
          predator,
          x,
          y,
          prevX: x,
          prevY: y,
          vx: 0,
          vy: 0,
          health: species === "boar" ? 65 : predator ? 75 : 40,
          wanderTimer: this.rng.int(5, 25),
        });
        return;
      }
    };

    for (let i = 0; i < preyCount; i++) {
      trySpawn(i % 3 === 0 ? "boar" : "gazelle", false);
    }
    for (let i = 0; i < predCount; i++) {
      trySpawn("hyena", true);
    }
  }

  // --- Time, Season & Climate ---

  getDayNumber(): number {
    return Math.floor(this.tickCount / TICKS_PER_DAY) + 1;
  }

  /** 0..1 fraction of current day (0.25 = dawn, 0.5 = noon, 0.75 = dusk, 0/1 = midnight). */
  getTimeOfDay(): number {
    return ((this.tickCount % TICKS_PER_DAY) / TICKS_PER_DAY + 0.35) % 1;
  }

  isNight(): boolean {
    const tod = this.getTimeOfDay();
    return tod < 0.22 || tod > 0.78;
  }

  getSeasonIndex(): number {
    return Math.floor((this.getDayNumber() - 1) / DAYS_PER_SEASON);
  }

  getSeasonName(): string {
    const idx = this.getSeasonIndex() % 2;
    if (this.map.biome === "savanna") return idx === 0 ? "Wet Season" : "Dry Season";
    return idx === 0 ? "Warm Season" : "Cold Season";
  }

  isGrowingSeason(): boolean {
    return this.getSeasonIndex() % 2 === 0;
  }

  getWeatherDef(): WeatherDef {
    return WEATHER_DEFS[this.weather];
  }

  getAmbientTempC(): number {
    const { baseTempC, seasonalSwingC, nightDropC } = this.map.survival;
    const yearPhase = (this.tickCount / (TICKS_PER_DAY * DAYS_PER_SEASON * 2)) * Math.PI * 2;
    const seasonal = Math.sin(yearPhase) * seasonalSwingC;
    const tod = this.getTimeOfDay();
    const diurnal = Math.sin((tod - 0.25) * Math.PI * 2) * (nightDropC * 0.5);
    const weatherDelta = WEATHER_DEFS[this.weather].tempDeltaC;
    return Math.round((baseTempC + seasonal + diurnal + weatherDelta) * 10) / 10;
  }

  getTotalFood(): number {
    return Math.floor(this.stockpile.rawFood + this.stockpile.cookedFood + this.stockpile.driedMeat);
  }

  getDemographics(): { adultMales: number; adultFemales: number; children: number } {
    let adultMales = 0;
    let adultFemales = 0;
    let children = 0;
    for (const h of this.hominids) {
      if (h.lifeStage === "child") children++;
      else if (h.sex === "male") adultMales++;
      else adultFemales++;
    }
    return { adultMales, adultFemales, children };
  }

  getTotalShelterCapacity(): number {
    let cap = 0;
    for (const b of this.buildings) {
      if (!b.built) continue;
      cap += BUILDING_DEFS[b.type].shelterSlots ?? 0;
    }
    return cap;
  }

  // --- Kinship Helpers ---

  getHominidById(id: number | null): Hominid | undefined {
    if (id == null) return undefined;
    return this.hominids.find((h) => h.id === id);
  }

  areCloseKin(a: Hominid, b: Hominid): boolean {
    if (a.id === b.id) return true;
    if (a.motherId === b.id || a.fatherId === b.id) return true;
    if (b.motherId === a.id || b.fatherId === a.id) return true;
    if (a.motherId !== null && a.motherId === b.motherId) return true;
    if (a.fatherId !== null && a.fatherId === b.fatherId) return true;
    return false;
  }

  // --- Player Commands ---

  /** Place a blueprint freely; workers gather and haul the required materials afterward. */
  placeBuilding(type: BuildingType, x: number, y: number): boolean {
    if (x < 1 || y < 1 || x >= this.map.width - 1 || y >= this.map.height - 1) return false;
    const def = BUILDING_DEFS[type];
    if (def.requiredTech && !this.unlockedTechs.has(def.requiredTech)) return false;
    const idx = y * this.map.width + x;
    if (!isWalkableTerrain(this.map.terrain[idx] as TerrainType)) return false;
    if (this.buildings.some((b) => b.x === x && b.y === y)) return false;

    // Clear resource prop on the exact footprint tile
    this.map.resources[idx] = ResourceType.None;
    this.map.resourceAmounts[idx] = 0;

    const delivered: Partial<Record<MaterialType, number>> = {};
    for (const mat of Object.keys(def.materials) as MaterialType[]) {
      delivered[mat] = 0;
    }

    this.buildings.push({
      id: this.allocId(),
      type,
      x,
      y,
      built: false,
      progress: 0,
      fuel: type === "hearth" ? 45 : 0,
      required: { ...def.materials },
      delivered,
    });
    return true;
  }

  cancelBlueprint(buildingId: number): boolean {
    const b = this.buildings.find((item) => item.id === buildingId && !item.built);
    if (!b) return false;
    this.buildings = this.buildings.filter((item) => item.id !== buildingId);
    for (const h of this.hominids) {
      if (h.targetEntityId === buildingId) {
        h.task = "idle";
        h.taskLabel = "Idle";
        h.targetEntityId = null;
        h.path = [];
      }
    }
    return true;
  }

  toggleHominidJob(hominidId: number, job: JobType): boolean {
    const h = this.hominids.find((m) => m.id === hominidId);
    if (!h || h.lifeStage === "child") return false;
    h.jobs[job] = !h.jobs[job];
    return h.jobs[job];
  }

  setJobForFilter(job: JobType, value: boolean, sexFilter?: Sex): void {
    for (const h of this.hominids) {
      if (h.lifeStage !== "adult") continue;
      if (sexFilter && h.sex !== sexFilter) continue;
      h.jobs[job] = value;
    }
  }

  unlockTech(techId: TechId): boolean {
    if (!canUnlockTech(techId, this.unlockedTechs, this.insight)) return false;
    const node = TECH_TREE.find((t) => t.id === techId);
    if (!node) return false;
    this.insight -= node.cost;
    this.unlockedTechs.add(techId);
    this.pushAlert("info", `Unlocked tech: ${node.name}!`, this.map.startX, this.map.startY);
    this.checkVictory();
    return true;
  }

  private pushAlert(
    severity: AlertEvent["severity"],
    message: string,
    x: number,
    y: number,
    dedupeKey?: string
  ): void {
    if (dedupeKey) {
      const last = this.lastAlertTick[dedupeKey] ?? -9999;
      if (this.tickCount - last < 120) return;
      this.lastAlertTick[dedupeKey] = this.tickCount;
    }
    this.alerts.unshift({
      id: this.allocId(),
      tick: this.tickCount,
      severity,
      message,
      x,
      y,
    });
    if (this.alerts.length > 14) this.alerts.pop();
  }

  dismissAlert(id: number): void {
    this.alerts = this.alerts.filter((a) => a.id !== id);
  }

  // --- Main Fixed-Timestep Tick ---

  tick(): void {
    this.tickCount++;
    const seasonIdx = this.getSeasonIndex();
    if (seasonIdx > this.seasonsSurvived) {
      this.seasonsSurvived = seasonIdx;
      this.insight += 8 * this.stats.insightGainMult;
      this.pushAlert(
        "info",
        `${this.getSeasonName()} begins (Seasons survived: ${this.seasonsSurvived}).`,
        this.map.startX,
        this.map.startY
      );
      this.checkVictory();
    }

    // 0. Weather progression
    this.tickWeather();
    const wDef = WEATHER_DEFS[this.weather];

    // 1. Hearths burn fuel (faster in rain, storms, and blizzards)
    for (const b of this.buildings) {
      if (b.type === "hearth" && b.built && b.fuel > 0) {
        b.fuel = Math.max(0, b.fuel - 0.03 * wDef.fuelBurnMult);
        if (b.fuel > 0 && b.fuel < 15) {
          this.pushAlert("warn", "Camp hearth is running low on fuel!", b.x, b.y, `hearth_${b.id}`);
        }
      }
    }

    // 2. Periodic world ecology, food processing, and demographics (every 20 ticks)
    if (this.tickCount % 20 === 0) {
      this.tickEcologyAndFood();
      this.tickDemographics();
    }

    // 3. Daily aging & coming-of-age / exogamous dispersal
    if (this.tickCount % TICKS_PER_DAY === 0) {
      this.tickDailyAging();
    }

    // 4. Update hominids
    const ambientC = this.getAmbientTempC();
    const isNight = this.isNight();
    const survivors: Hominid[] = [];
    for (const h of this.hominids) {
      h.prevX = h.x;
      h.prevY = h.y;
      this.updateHominid(h, ambientC, isNight);
      if (h.health > 0) {
        survivors.push(h);
      } else {
        // Clear partner link on death
        if (h.partnerId !== null) {
          const partner = this.getHominidById(h.partnerId);
          if (partner && partner.partnerId === h.id) partner.partnerId = null;
        }
        this.pushAlert("danger", `${h.name} perished!`, Math.round(h.x), Math.round(h.y));
      }
    }
    this.hominids = survivors;

    // 5. Update wildlife (smooth steering)
    this.updateWildlife(isNight);
  }

  private tickWeather(): void {
    this.weatherTimer--;
    if (this.weatherTimer > 0) return;
    this.weatherTimer = this.rng.int(120, 260);

    const growing = this.isGrowingSeason();
    const biome = this.map.biome;
    let pool: WeatherType[];

    if (biome === "savanna") {
      pool = growing
        ? ["clear", "clear", "overcast", "rain", "rain", "storm"]
        : ["clear", "clear", "clear", "overcast", "heatwave", "heatwave", "rain"];
    } else if (biome === "highland") {
      pool = growing
        ? ["clear", "clear", "overcast", "overcast", "rain", "rain", "storm"]
        : ["overcast", "overcast", "rain", "snow", "snow", "blizzard", "clear"];
    } else {
      // Arctic
      pool = growing
        ? ["overcast", "overcast", "clear", "snow", "snow", "rain"]
        : ["snow", "snow", "blizzard", "blizzard", "overcast", "clear"];
    }

    const next = this.rng.pick(pool);
    if (next !== this.weather) {
      this.weather = next;
      if (next === "storm" || next === "blizzard" || next === "heatwave") {
        this.pushAlert(
          "warn",
          `${WEATHER_DEFS[next].label} rolling in (${this.getAmbientTempC()}°C)!`,
          this.map.startX,
          this.map.startY,
          `weather_${next}`
        );
      }
    }
  }

  private tickEcologyAndFood(): void {
    const hasPit = this.buildings.some((b) => b.type === "food_pit" && b.built);
    const pitMult = hasPit ? 0.33 : 1.0;
    const spoil = 0.014 * this.map.survival.spoilageRate * pitMult;
    this.stockpile.rawFood = Math.max(0, this.stockpile.rawFood - this.stockpile.rawFood * spoil);

    // Auto-cook raw food if cooking tech unlocked & lit hearth exists
    if (
      this.unlockedTechs.has("cooking") &&
      this.stockpile.rawFood >= 2 &&
      this.buildings.some((b) => b.type === "hearth" && b.built && b.fuel > 0)
    ) {
      this.stockpile.rawFood -= 2;
      this.stockpile.cookedFood += 2.6;
    }

    // Auto-dry meat if drying rack built
    if (
      this.unlockedTechs.has("food_drying") &&
      this.stockpile.driedMeat < 50 &&
      this.stockpile.rawFood >= 2 &&
      this.buildings.some((b) => b.type === "drying_rack" && b.built)
    ) {
      this.stockpile.rawFood -= 2;
      this.stockpile.driedMeat += 2;
    }

    // Renewable berry bush & fallen twig regrowth (rain boosts berry recovery)
    const growing = this.isGrowingSeason();
    const wDef = WEATHER_DEFS[this.weather];
    const samples = (growing ? 6 : 2) + wDef.regrowthBonus * 2;
    for (let i = 0; i < samples; i++) {
      const rx = this.rng.int(1, this.map.width - 2);
      const ry = this.rng.int(1, this.map.height - 2);
      const idx = ry * this.map.width + rx;
      const rt = this.map.resources[idx] as ResourceType;
      if (rt === ResourceType.BerryBush) {
        const cap = 40;
        if ((this.map.resourceAmounts[idx] ?? 0) < cap) {
          this.map.resourceAmounts[idx] = Math.min(
            cap,
            (this.map.resourceAmounts[idx] ?? 0) + (growing ? 3 : 1) + wDef.regrowthBonus
          );
        }
      } else if (rt === ResourceType.TreeAcacia || rt === ResourceType.TreePine) {
        const cap = 48;
        if ((this.map.resourceAmounts[idx] ?? 0) < cap) {
          this.map.resourceAmounts[idx] = Math.min(cap, (this.map.resourceAmounts[idx] ?? 0) + 2);
        }
      }
    }

    // Spoil old unhauled meat on the ground (after ~2 days)
    this.groundItems = this.groundItems.filter(
      (item) => !(item.kind === "meat" && this.tickCount - item.createdTick > TICKS_PER_DAY * 2)
    );

    // Gentle wildlife replenishment so hunting stays viable across seasons
    if (this.wildlife.filter((w) => !w.predator).length < 8 && this.rng.next() < 0.08) {
      const x = this.rng.int(3, this.map.width - 4) + 0.5;
      const y = this.rng.int(3, this.map.height - 4) + 0.5;
      if (
        Math.hypot(x - this.map.startX, y - this.map.startY) > 12 &&
        isWalkableTerrain(this.map.terrain[Math.floor(y) * this.map.width + Math.floor(x)] as TerrainType)
      ) {
        this.wildlife.push({
          id: this.allocId(),
          species: this.rng.next() < 0.3 ? "boar" : "gazelle",
          predator: false,
          x,
          y,
          prevX: x,
          prevY: y,
          vx: 0,
          vy: 0,
          health: 45,
          wanderTimer: 10,
        });
      }
    }
  }

  private tickDemographics(): void {
    // 1. Pair eligible unrelated adults
    if (this.tickCount % 40 === 0) {
      const singlesM = this.hominids.filter(
        (h) => h.lifeStage === "adult" && h.sex === "male" && h.partnerId === null
      );
      const singlesF = this.hominids.filter(
        (h) => h.lifeStage === "adult" && h.sex === "female" && h.partnerId === null
      );
      for (const f of singlesF) {
        const mate = singlesM.find((m) => m.partnerId === null && !this.areCloseKin(f, m));
        if (mate) {
          f.partnerId = mate.id;
          mate.partnerId = f.id;
        }
      }
    }

    // 2. Female-driven fertility ("replaceable male" population dynamics)
    const cap = Math.max(12, this.getTotalShelterCapacity() + 8);
    if (this.hominids.length < cap && this.getTotalFood() >= this.hominids.length * 2.5) {
      const adultMales = this.hominids.filter((h) => h.lifeStage === "adult" && h.sex === "male");
      if (adultMales.length > 0) {
        const fertileFemales = this.hominids.filter(
          (h) =>
            h.lifeStage === "adult" &&
            h.sex === "female" &&
            h.ageYears >= ADULT_AGE_YEARS &&
            h.ageYears <= 42 &&
            h.health > 60 &&
            h.hunger > 45
        );
        for (const mother of fertileFemales) {
          const perFemaleChance = 0.0014 * this.stats.popGrowthMult;
          if (this.rng.next() < perFemaleChance) {
            const partner = this.getHominidById(mother.partnerId);
            const father =
              partner && partner.sex === "male"
                ? partner
                : adultMales.find((m) => !this.areCloseKin(mother, m)) ?? adultMales[0]!;
            const sex: Sex = this.rng.next() < 0.5 ? "male" : "female";
            const child: Hominid = {
              id: this.allocId(),
              name: this.pickName(sex),
              sex,
              lifeStage: "child",
              ageYears: 0,
              origin: "natal",
              motherId: mother.id,
              fatherId: father.id,
              partnerId: null,
              x: mother.x,
              y: mother.y,
              prevX: mother.x,
              prevY: mother.y,
              stridePhase: 0,
              hunger: 90,
              hydration: 95,
              warmth: 90,
              rest: 95,
              health: 100,
              tool: "none",
              clothing: "none",
              jobs: defaultJobsFor(sex, "child"),
              carrying: { kind: null, amount: 0 },
              task: "idle",
              taskLabel: "Playing near camp",
              targetX: mother.x,
              targetY: mother.y,
              targetEntityId: null,
              targetMaterial: null,
              craftTargetTool: null,
              craftTargetClothing: null,
              path: [],
              workTimer: 0,
            };
            this.hominids.push(child);
            this.pushAlert(
              "info",
              `${child.name} (${sex === "male" ? "♂" : "♀"}) was born to ${mother.name} & ${father.name}!`,
              Math.round(child.x),
              Math.round(child.y)
            );
            this.checkVictory();
            break;
          }
        }
      }
    }

    // 3. Exogamous immigration from neighboring bands (patrilocal -> incoming females; matrilocal -> incoming males)
    if (
      this.tickCount % 160 === 0 &&
      this.hominids.length < cap &&
      this.getTotalFood() >= this.hominids.length * 2.5
    ) {
      const incomingSex: Sex = this.residenceRule === "patrilocal" ? "female" : "male";
      const residentSex: Sex = incomingSex === "female" ? "male" : "female";
      const unpairedResidents = this.hominids.filter(
        (h) => h.lifeStage === "adult" && h.sex === residentSex && h.partnerId === null
      );
      if (unpairedResidents.length > 0 && this.rng.next() < 0.22) {
        const edgeX = this.rng.next() < 0.5 ? 2 : this.map.width - 3;
        const edgeY = Math.max(2, Math.min(this.map.height - 3, this.map.startY + this.rng.int(-8, 8)));
        const spawnX = isWalkableTerrain(
          this.map.terrain[edgeY * this.map.width + edgeX] as TerrainType
        )
          ? edgeX
          : this.map.startX;
        const spawnY = spawnX === edgeX ? edgeY : this.map.startY;
        const newcomer: Hominid = {
          id: this.allocId(),
          name: this.pickName(incomingSex),
          sex: incomingSex,
          lifeStage: "adult",
          ageYears: this.rng.int(16, 22),
          origin: "immigrant",
          motherId: null,
          fatherId: null,
          partnerId: null,
          x: spawnX,
          y: spawnY,
          prevX: spawnX,
          prevY: spawnY,
          stridePhase: 0,
          hunger: 80,
          hydration: 85,
          warmth: 85,
          rest: 85,
          health: 100,
          tool: "none",
          clothing: this.map.biome === "arctic" ? "hide_wrap" : "grass_wrap",
          jobs: defaultJobsFor(incomingSex, "adult"),
          carrying: { kind: null, amount: 0 },
          task: "idle",
          taskLabel: "Arrived from neighboring band",
          targetX: this.map.startX,
          targetY: this.map.startY,
          targetEntityId: null,
          targetMaterial: null,
          craftTargetTool: null,
          craftTargetClothing: null,
          path: this.findPath(spawnX, spawnY, this.map.startX, this.map.startY),
          workTimer: 0,
        };
        this.hominids.push(newcomer);
        this.pushAlert(
          "info",
          `${newcomer.name} (${incomingSex === "male" ? "♂" : "♀"}) joined from a neighboring band (${this.residenceRule}).`,
          this.map.startX,
          this.map.startY
        );
        this.checkVictory();
      }
    }
  }

  private tickDailyAging(): void {
    const dispersingSex: Sex = this.residenceRule === "patrilocal" ? "female" : "male";
    const departedIds = new Set<number>();

    for (const h of this.hominids) {
      h.ageYears = Math.round((h.ageYears + 0.5) * 10) / 10;

      if (h.lifeStage === "child" && h.ageYears >= ADULT_AGE_YEARS) {
        // Exogamous dispersal for natal youths of the dispersing sex
        const sameSexAdults = this.hominids.filter(
          (m) => m.lifeStage === "adult" && m.sex === dispersingSex && !departedIds.has(m.id)
        ).length;
        if (
          h.origin === "natal" &&
          h.sex === dispersingSex &&
          sameSexAdults >= 2 &&
          this.rng.next() < 0.7
        ) {
          departedIds.add(h.id);
          this.pushAlert(
            "info",
            `${h.name} came of age and departed for a neighboring band (${this.residenceRule}).`,
            Math.round(h.x),
            Math.round(h.y)
          );
          continue;
        }

        h.lifeStage = "adult";
        h.jobs = defaultJobsFor(h.sex, "adult");
        this.pushAlert(
          "info",
          `${h.name} (${h.sex === "male" ? "♂" : "♀"}) reached adulthood!`,
          Math.round(h.x),
          Math.round(h.y)
        );
      }
    }

    if (departedIds.size > 0) {
      this.hominids = this.hominids.filter((h) => !departedIds.has(h.id));
    }
  }

  private checkVictory(): void {
    if (this.victoryAchieved) return;
    const allCapstones = CAPSTONE_TECHS.every((t) => this.unlockedTechs.has(t));
    if (
      this.seasonsSurvived >= this.map.victory.seasonsToSurvive &&
      this.hominids.length >= this.map.victory.targetPopulation &&
      allCapstones
    ) {
      this.victoryAchieved = true;
      this.pushAlert(
        "info",
        `Era Milestone Complete! ${this.genome.name} is ready for Evolutionary Divergence.`,
        this.map.startX,
        this.map.startY
      );
    }
  }

  private isNearLitHearth(x: number, y: number): boolean {
    for (const b of this.buildings) {
      if (b.type === "hearth" && b.built && b.fuel > 0) {
        const r = BUILDING_DEFS.hearth.warmthRadius ?? 5;
        if (Math.hypot(b.x + 0.5 - x, b.y + 0.5 - y) <= r) return true;
      }
    }
    return false;
  }

  private getCampDropoffPoint(): [number, number] {
    const pit = this.buildings.find((b) => b.type === "food_pit" && b.built);
    if (pit) return [pit.x, pit.y];
    const hearth = this.buildings.find((b) => b.type === "hearth" && b.built);
    if (hearth) return [hearth.x, hearth.y];
    return [this.map.startX, this.map.startY];
  }

  // --- Hominid Update & Movement ---

  private isNearShelter(x: number, y: number): boolean {
    for (const b of this.buildings) {
      if (
        b.built &&
        (b.type === "lean_to" || b.type === "brush_shelter" || b.type === "hide_tent") &&
        Math.hypot(b.x + 0.5 - x, b.y + 0.5 - y) <= 2.2
      ) {
        return true;
      }
    }
    return false;
  }

  private updateHominid(h: Hominid, ambientC: number, isNight: boolean): void {
    const wDef = WEATHER_DEFS[this.weather];
    const clothDef = CLOTHING_DEFS[h.clothing];

    // Needs decay
    const childMult = h.lifeStage === "child" ? 0.7 : 1.0;
    h.hunger = Math.max(0, h.hunger - 0.042 * this.stats.kcalDrainMult * childMult);
    const heatStress = (ambientC > this.stats.comfortMaxC ? 1.4 : 1.0) * wDef.hydrationDrainMult;
    h.hydration = Math.max(0, h.hydration - 0.048 * heatStress);
    h.rest = Math.max(0, h.rest - (h.task === "sleep" ? 0 : 0.032));

    const nearFire = this.isNearLitHearth(h.x, h.y);
    const sheltered = this.isNearShelter(h.x, h.y);
    const wetChill = sheltered ? 0 : wDef.wetChillC * (1 - clothDef.rainProtection);
    const effectiveTempC =
      ambientC + (nearFire ? 14 : 0) + (sheltered ? 4 : 0) + clothDef.warmthBonusC - wetChill;
    if (effectiveTempC < this.stats.comfortMinC) {
      const chill = (this.stats.comfortMinC - effectiveTempC) * 0.025;
      h.warmth = Math.max(0, h.warmth - chill);
    } else {
      h.warmth = Math.min(100, h.warmth + 0.15);
    }

    // Critical damage from unmet needs
    if (h.hunger <= 0) {
      h.health -= 0.12;
      this.pushAlert("danger", `${h.name} is starving!`, Math.round(h.x), Math.round(h.y), `starve_${h.id}`);
    }
    if (h.hydration <= 0) {
      h.health -= 0.15;
      this.pushAlert("danger", `${h.name} is dehydrated!`, Math.round(h.x), Math.round(h.y), `thirst_${h.id}`);
    }
    if (h.warmth <= 0) {
      h.health -= 0.14;
      this.pushAlert("danger", `${h.name} has hypothermia!`, Math.round(h.x), Math.round(h.y), `cold_${h.id}`);
    }
    if (h.hunger > 40 && h.hydration > 40 && h.warmth > 30 && h.health < 100) {
      h.health = Math.min(100, h.health + 0.04 * (h.task === "sleep" ? this.stats.restRecoveryMult : 1));
    }

    // Check nearby predators
    const nearbyPred = this.wildlife.find(
      (w) => w.predator && Math.hypot(w.x - h.x, w.y - h.y) < 4.5
    );
    if (nearbyPred && h.task !== "flee") {
      if (h.lifeStage === "adult" && h.tool === "spear" && h.health > 50) {
        nearbyPred.health -= 12 * this.stats.huntBonus;
        if (nearbyPred.health <= 0) {
          this.killWildlife(nearbyPred);
        }
      } else {
        h.task = "flee";
        h.taskLabel = "Fleeing predator!";
        h.targetX = this.map.startX;
        h.targetY = this.map.startY;
        h.path = this.findPath(Math.round(h.x), Math.round(h.y), h.targetX, h.targetY);
        this.pushAlert(
          "danger",
          `Predator spotted near ${h.name}!`,
          Math.round(nearbyPred.x),
          Math.round(nearbyPred.y),
          `pred_${nearbyPred.id}`
        );
      }
    }

    // Smooth continuous movement along smoothed waypoints
    if (h.path.length > 0) {
      const next = h.path[0]!;
      const speed =
        (this.stats.moveSpeedTilesPerSec / TICKS_PER_SEC) *
        (h.lifeStage === "child" ? 0.85 : 1.0) *
        wDef.moveSpeedMult *
        (isNight ? 1 - 0.18 * this.stats.nightPenaltyMult : 1);
      const dx = next[0] - h.x;
      const dy = next[1] - h.y;
      const dist = Math.hypot(dx, dy);
      h.stridePhase += speed * 2.8;
      if (dist <= speed) {
        h.x = next[0];
        h.y = next[1];
        h.path.shift();
      } else {
        h.x += (dx / dist) * speed;
        h.y += (dy / dist) * speed;
      }
      return;
    }

    // Gentle local separation when stationary so band members fan out naturally around hearths/sites
    for (const other of this.hominids) {
      if (other.id === h.id) continue;
      const dx = h.x - other.x;
      const dy = h.y - other.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.001 && d < 0.42) {
        const push = (0.42 - d) * 0.18;
        const nx = h.x + (dx / d) * push;
        const ny = h.y + (dy / d) * push;
        const tx = Math.floor(nx);
        const ty = Math.floor(ny);
        if (
          tx >= 1 &&
          ty >= 1 &&
          tx < this.map.width - 1 &&
          ty < this.map.height - 1 &&
          isWalkableTerrain(this.map.terrain[ty * this.map.width + tx] as TerrainType)
        ) {
          h.x = nx;
          h.y = ny;
        }
      }
    }

    // Execute current task upon arrival
    if (h.task !== "idle") {
      this.executeHominidTask(h);
      return;
    }

    // Assign next task
    this.assignHominidTask(h, isNight);
  }

  private assignHominidTask(h: Hominid, isNight: boolean): void {
    // 1. Critical survival overrides
    if (h.hydration < 35) {
      const waterTile = this.findNearestTile(Math.round(h.x), Math.round(h.y), (t) =>
        t === TerrainType.WaterShallow
      );
      if (waterTile) {
        this.setHominidGoal(h, "drink", "Drinking at water", waterTile[0], waterTile[1]);
        return;
      }
    }

    if (h.warmth < 38) {
      const hearth = this.buildings.find((b) => b.type === "hearth" && b.built && b.fuel > 0);
      if (hearth) {
        this.setHominidGoal(h, "warm", "Warming by fire", hearth.x, hearth.y);
        return;
      }
    }

    if (h.hunger < 40 && this.getTotalFood() > 0) {
      this.consumeFood(h);
      return;
    }

    if (h.rest < 25 || (isNight && h.rest < 62)) {
      const shelter = this.buildings.find(
        (b) =>
          (b.type === "hide_tent" ||
            b.type === "brush_shelter" ||
            b.type === "lean_to" ||
            b.type === "hearth") &&
          b.built
      );
      const sx = shelter ? shelter.x : this.map.startX;
      const sy = shelter ? shelter.y : this.map.startY;
      this.setHominidGoal(h, "sleep", "Resting at camp", sx, sy);
      return;
    }

    // Children stay safe around camp & mother
    if (h.lifeStage === "child") {
      const anchor = this.getHominidById(h.motherId);
      const ax = anchor && Math.hypot(anchor.x - this.map.startX, anchor.y - this.map.startY) < 8
        ? Math.round(anchor.x)
        : this.map.startX;
      const ay = anchor && Math.hypot(anchor.x - this.map.startX, anchor.y - this.map.startY) < 8
        ? Math.round(anchor.y)
        : this.map.startY;
      const wx = Math.max(1, Math.min(this.map.width - 2, ax + this.rng.int(-2, 2)));
      const wy = Math.max(1, Math.min(this.map.height - 2, ay + this.rng.int(-2, 2)));
      if (isWalkableTerrain(this.map.terrain[wy * this.map.width + wx] as TerrainType)) {
        h.task = "idle";
        h.taskLabel = "Playing near camp";
        h.path = this.findPath(Math.round(h.x), Math.round(h.y), wx, wy);
      }
      return;
    }

    // 2. Opportunistic personal gear pickup from ground items
    const gearItem = this.findUsefulGroundGear(h);
    if (gearItem) {
      this.setHominidGoal(
        h,
        "equip_ground",
        `Picking up ${gearItem.kind}`,
        Math.round(gearItem.x),
        Math.round(gearItem.y),
        gearItem.id
      );
      return;
    }

    // 3. DF-style labor assignment (filtered strictly by h.jobs[job])
    const candidates: { score: number; run: () => void }[] = [];

    // Hearth refueling (on-demand twig fetch)
    if (h.jobs.hearth) {
      const lowHearth = this.buildings.find((b) => b.type === "hearth" && b.built && b.fuel < 50);
      if (lowHearth) {
        const tree = this.findNearestResource(
          [ResourceType.TreeAcacia, ResourceType.TreePine],
          Math.round(h.x),
          Math.round(h.y)
        );
        if (tree) {
          candidates.push({
            score: lowHearth.fuel < 20 ? 95 : 55,
            run: () =>
              this.setHominidGoal(
                h,
                "fetch_fuel",
                "Gathering twigs for fire",
                tree[0],
                tree[1],
                lowHearth.id,
                "twigs"
              ),
          });
        }
      }
    }

    // Build ready blueprints OR haul missing materials to unbuilt blueprints
    if (h.jobs.build || h.jobs.haul) {
      for (const bp of this.buildings) {
        if (bp.built) continue;
        if (isBlueprintReady(bp) && h.jobs.build) {
          candidates.push({
            score: 68,
            run: () =>
              this.setHominidGoal(
                h,
                "build",
                `Building ${BUILDING_DEFS[bp.type].label}`,
                bp.x,
                bp.y,
                bp.id
              ),
          });
          break;
        }
        const missing = getMissingMaterials(bp);
        if (missing.length > 0) {
          const mat = missing[0]!.mat;
          const src = this.findMaterialSource(mat, bp.x, bp.y);
          if (src) {
            candidates.push({
              score: 62,
              run: () =>
                this.setHominidGoal(
                  h,
                  "gather_for_blueprint",
                  `Gathering ${mat} for ${BUILDING_DEFS[bp.type].label}`,
                  src[0],
                  src[1],
                  bp.id,
                  mat
                ),
            });
            break;
          }
        }
      }
    }

    // Haul ground meat back to camp food storage
    if (h.jobs.haul) {
      const meat = this.findNearestGroundItem("meat", h.x, h.y);
      if (meat) {
        candidates.push({
          score: this.getTotalFood() < 15 ? 80 : 52,
          run: () =>
            this.setHominidGoal(
              h,
              "pickup_meat",
              "Hauling meat to camp",
              Math.round(meat.x),
              Math.round(meat.y),
              meat.id
            ),
        });
      }
    }

    // On-demand tool knapping & clothing crafting
    if (h.jobs.craft) {
      const workSpot =
        this.buildings.find((b) => b.type === "knapping_spot" && b.built) ??
        this.buildings.find((b) => b.type === "hearth" && b.built);
      if (workSpot) {
        const neededClothing = this.findNeededClothingToCraft();
        const neededTool = workSpot.type === "knapping_spot" ? this.findNeededToolToCraft() : null;
        if (neededClothing) {
          const cDef = CLOTHING_DEFS[neededClothing];
          const mat = cDef.material ?? "grass";
          const src = this.findMaterialSource(mat, workSpot.x, workSpot.y);
          if (src) {
            const coldUrgency = this.getAmbientTempC() < this.stats.comfortMinC + 4 ? 14 : 0;
            candidates.push({
              score: 44 + coldUrgency,
              run: () => {
                this.setHominidGoal(
                  h,
                  "gather_for_craft",
                  `Gathering ${mat} for ${cDef.label}`,
                  src[0],
                  src[1],
                  workSpot.id,
                  mat
                );
                h.craftTargetTool = null;
                h.craftTargetClothing = neededClothing;
              },
            });
          }
        }
        if (neededTool) {
          const mat: MaterialType = neededTool === "spear" ? "twigs" : "flint";
          const src = this.findMaterialSource(mat, workSpot.x, workSpot.y);
          if (src) {
            candidates.push({
              score: 42,
              run: () => {
                this.setHominidGoal(
                  h,
                  "gather_for_craft",
                  `Fetching ${mat} to knap ${neededTool}`,
                  src[0],
                  src[1],
                  workSpot.id,
                  mat
                );
                h.craftTargetClothing = null;
                h.craftTargetTool = neededTool;
              },
            });
          }
        }
      }
    }

    // Foraging (automatic for females by default)
    if (h.jobs.forage) {
      const bush = this.findNearestResource(
        [ResourceType.BerryBush],
        Math.round(h.x),
        Math.round(h.y)
      );
      if (bush) {
        const foodUrgency = this.getTotalFood() < this.hominids.length * 3 ? 28 : 0;
        candidates.push({
          score: 48 + foodUrgency,
          run: () => this.setHominidGoal(h, "forage", "Foraging berries", bush[0], bush[1]),
        });
      }
    }

    // Hunting (automatic for males by default)
    if (h.jobs.hunt) {
      const prey = this.findNearestPrey(h.x, h.y);
      if (prey) {
        const foodUrgency = this.getTotalFood() < this.hominids.length * 3 ? 24 : 0;
        candidates.push({
          score: 46 + foodUrgency + (h.tool === "spear" ? 10 : 0),
          run: () =>
            this.setHominidGoal(
              h,
              "hunt",
              `Hunting ${prey.species}`,
              Math.round(prey.x),
              Math.round(prey.y),
              prey.id
            ),
        });
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      const top = candidates.slice(0, Math.min(2, candidates.length));
      this.rng.pick(top).run();
      return;
    }

    // Idle wander near hearth
    const wx = Math.max(1, Math.min(this.map.width - 2, this.map.startX + this.rng.int(-3, 3)));
    const wy = Math.max(1, Math.min(this.map.height - 2, this.map.startY + this.rng.int(-3, 3)));
    if (isWalkableTerrain(this.map.terrain[wy * this.map.width + wx] as TerrainType)) {
      h.task = "idle";
      h.taskLabel = "Idle around camp";
      h.path = this.findPath(Math.round(h.x), Math.round(h.y), wx, wy);
    }
  }

  private setHominidGoal(
    h: Hominid,
    task: HominidTaskKind,
    label: string,
    tx: number,
    ty: number,
    targetEntityId: number | null = null,
    targetMaterial: MaterialType | null = null
  ): void {
    h.task = task;
    h.taskLabel = label;
    h.targetX = tx;
    h.targetY = ty;
    h.targetEntityId = targetEntityId;
    h.targetMaterial = targetMaterial;
    h.workTimer = 0;
    h.path = this.findPath(Math.round(h.x), Math.round(h.y), tx, ty);
  }

  private executeHominidTask(h: Hominid): void {
    const toolSpeed = h.tool === "handaxe" ? 1.4 : h.tool === "chopper" ? 1.15 : 1.0;

    if (h.task === "flee") {
      h.task = "idle";
      h.taskLabel = "Safe at camp";
      return;
    }

    if (h.task === "drink") {
      h.hydration = 100;
      h.task = "idle";
      return;
    }

    if (h.task === "warm") {
      h.warmth = Math.min(100, h.warmth + 1.2);
      if (h.warmth >= 85) h.task = "idle";
      return;
    }

    if (h.task === "sleep") {
      h.rest = Math.min(100, h.rest + 0.9);
      if (h.rest >= 92) h.task = "idle";
      return;
    }

    if (h.task === "equip_ground") {
      const item = this.groundItems.find((g) => g.id === h.targetEntityId);
      if (item) {
        if (
          (item.kind === "grass_wrap" || item.kind === "hide_wrap" || item.kind === "fur_parka") &&
          CLOTHING_DEFS[item.kind].tier > CLOTHING_DEFS[h.clothing].tier
        ) {
          h.clothing = item.kind;
          item.amount -= 1;
        } else if (item.kind === "spear" && h.tool !== "spear") {
          h.tool = "spear";
          item.amount -= 1;
        } else if (item.kind === "handaxe" && (h.tool === "none" || h.tool === "chopper")) {
          h.tool = "handaxe";
          item.amount -= 1;
        } else if (item.kind === "chopper" && h.tool === "none") {
          h.tool = "chopper";
          item.amount -= 1;
        }
        if (item.amount <= 0) {
          this.groundItems = this.groundItems.filter((g) => g.id !== item.id);
        }
      }
      h.task = "idle";
      return;
    }

    // Foraging berries -> carry back to camp
    if (h.task === "forage") {
      const idx = h.targetY * this.map.width + h.targetX;
      const amt = this.map.resourceAmounts[idx] ?? 0;
      if (amt <= 0) {
        h.task = "idle";
        return;
      }
      h.workTimer += toolSpeed;
      if (h.workTimer >= 14) {
        const take = Math.min(amt, this.stats.carryCapacity);
        this.map.resourceAmounts[idx] = Math.max(0, amt - take);
        // Berry bushes are renewable and never vanish!
        h.carrying = { kind: "berries", amount: take };
        this.insight += 0.9 * this.stats.insightGainMult;
        const [dx, dy] = this.getCampDropoffPoint();
        this.setHominidGoal(h, "haul_food", "Carrying berries to camp", dx, dy);
      }
      return;
    }

    // Pick up ground meat -> carry back to camp
    if (h.task === "pickup_meat") {
      const item = this.groundItems.find((g) => g.id === h.targetEntityId && g.kind === "meat");
      if (!item || item.amount <= 0) {
        h.task = "idle";
        return;
      }
      const take = Math.min(item.amount, this.stats.carryCapacity + 2);
      item.amount -= take;
      if (item.amount <= 0) {
        this.groundItems = this.groundItems.filter((g) => g.id !== item.id);
      }
      h.carrying = { kind: "meat", amount: take };
      const [dx, dy] = this.getCampDropoffPoint();
      this.setHominidGoal(h, "haul_food", "Carrying meat to camp", dx, dy);
      return;
    }

    // Deposit carried food at camp
    if (h.task === "haul_food") {
      if ((h.carrying.kind === "berries" || h.carrying.kind === "meat") && h.carrying.amount > 0) {
        this.stockpile.rawFood += h.carrying.amount;
      }
      h.carrying = { kind: null, amount: 0 };
      h.task = "idle";
      return;
    }

    // Fetch twigs for hearth fuel
    if (h.task === "fetch_fuel") {
      const idx = h.targetY * this.map.width + h.targetX;
      const amt = this.map.resourceAmounts[idx] ?? 0;
      const hearth = this.buildings.find((b) => b.id === h.targetEntityId);
      if (!hearth) {
        h.task = "idle";
        return;
      }
      h.workTimer += toolSpeed;
      if (h.workTimer >= 12) {
        if (amt > 0) {
          this.map.resourceAmounts[idx] = Math.max(0, amt - 2);
        }
        h.carrying = { kind: "twigs", amount: 2 };
        this.setHominidGoal(h, "refuel", "Carrying twigs to fire", hearth.x, hearth.y, hearth.id);
      }
      return;
    }

    if (h.task === "refuel") {
      const hearth = this.buildings.find((b) => b.id === h.targetEntityId);
      if (hearth) {
        hearth.fuel = Math.min(100, hearth.fuel + 40);
        this.insight += 0.6 * this.stats.insightGainMult;
      }
      h.carrying = { kind: null, amount: 0 };
      h.task = "idle";
      return;
    }

    // Gather material for a blueprint -> carry to blueprint
    if (h.task === "gather_for_blueprint") {
      const bp = this.buildings.find((b) => b.id === h.targetEntityId && !b.built);
      const mat = h.targetMaterial;
      if (!bp || !mat) {
        h.task = "idle";
        return;
      }
      h.workTimer += toolSpeed;
      if (h.workTimer >= 12) {
        const take = this.harvestMaterialAt(mat, h.targetX, h.targetY, 2);
        if (take <= 0) {
          h.task = "idle";
          return;
        }
        h.carrying = { kind: mat, amount: take };
        this.insight += 0.5 * this.stats.insightGainMult;
        this.setHominidGoal(
          h,
          "deliver_material",
          `Hauling ${mat} to ${BUILDING_DEFS[bp.type].label}`,
          bp.x,
          bp.y,
          bp.id,
          mat
        );
      }
      return;
    }

    // Deliver carried material into blueprint
    if (h.task === "deliver_material") {
      const bp = this.buildings.find((b) => b.id === h.targetEntityId && !b.built);
      const mat = h.targetMaterial;
      if (bp && mat && h.carrying.kind === mat && h.carrying.amount > 0) {
        const req = bp.required[mat] ?? 0;
        bp.delivered[mat] = Math.min(req, (bp.delivered[mat] ?? 0) + h.carrying.amount);
      }
      h.carrying = { kind: null, amount: 0 };
      if (bp && !bp.built && isBlueprintReady(bp) && h.jobs.build) {
        h.task = "build";
        h.taskLabel = `Building ${BUILDING_DEFS[bp.type].label}`;
      } else {
        h.task = "idle";
      }
      return;
    }

    // Construct ready blueprint
    if (h.task === "build") {
      const b = this.buildings.find((item) => item.id === h.targetEntityId);
      if (!b || b.built || !isBlueprintReady(b)) {
        h.task = "idle";
        return;
      }
      const def = BUILDING_DEFS[b.type];
      b.progress += (100 / def.workTicks) * this.stats.craftSpeedMult * toolSpeed;
      if (b.progress >= 100) {
        b.built = true;
        b.progress = 100;
        this.insight += 3.2 * this.stats.insightGainMult;
        this.pushAlert("info", `Completed ${def.label}.`, b.x, b.y);
        h.task = "idle";
      }
      return;
    }

    // Gather material for on-demand tool knapping or clothing crafting
    if (h.task === "gather_for_craft") {
      const workSpot = this.buildings.find((b) => b.id === h.targetEntityId && b.built);
      const mat = h.targetMaterial;
      if (!workSpot || !mat || (!h.craftTargetTool && !h.craftTargetClothing)) {
        h.task = "idle";
        return;
      }
      h.workTimer += toolSpeed;
      if (h.workTimer >= 12) {
        const take = this.harvestMaterialAt(mat, h.targetX, h.targetY, 1);
        if (take <= 0) {
          h.task = "idle";
          return;
        }
        h.carrying = { kind: mat, amount: take };
        const craftLabel = h.craftTargetClothing
          ? `Making ${CLOTHING_DEFS[h.craftTargetClothing].label}`
          : `Knapping ${h.craftTargetTool}`;
        this.setHominidGoal(
          h,
          "craft",
          craftLabel,
          workSpot.x,
          workSpot.y,
          workSpot.id,
          mat
        );
      }
      return;
    }

    if (h.task === "craft") {
      const workSpot = this.buildings.find((b) => b.id === h.targetEntityId && b.built);
      const toolToMake = h.craftTargetTool;
      const clothToMake = h.craftTargetClothing;
      if (!workSpot || (!toolToMake && !clothToMake)) {
        h.carrying = { kind: null, amount: 0 };
        h.task = "idle";
        return;
      }
      h.workTimer += this.stats.craftSpeedMult;
      if (h.workTimer >= 20) {
        h.carrying = { kind: null, amount: 0 };
        if (clothToMake && clothToMake !== "none") {
          if (CLOTHING_DEFS[clothToMake].tier > CLOTHING_DEFS[h.clothing].tier) {
            h.clothing = clothToMake;
          } else {
            this.groundItems.push({
              id: this.allocId(),
              kind: clothToMake,
              amount: 1,
              x: workSpot.x + this.rng.range(-0.35, 0.35),
              y: workSpot.y + this.rng.range(-0.35, 0.35),
              createdTick: this.tickCount,
            });
          }
          this.insight += 1.8 * this.stats.insightGainMult;
          h.craftTargetClothing = null;
        } else if (toolToMake && toolToMake !== "none") {
          const isUpgradeForSelf =
            (toolToMake === "spear" && h.jobs.hunt && h.tool !== "spear") ||
            (toolToMake === "handaxe" && (h.tool === "none" || h.tool === "chopper")) ||
            (toolToMake === "chopper" && h.tool === "none");
          if (isUpgradeForSelf) {
            h.tool = toolToMake;
          } else {
            this.groundItems.push({
              id: this.allocId(),
              kind: toolToMake,
              amount: 1,
              x: workSpot.x + this.rng.range(-0.3, 0.3),
              y: workSpot.y + this.rng.range(-0.3, 0.3),
              createdTick: this.tickCount,
            });
          }
          this.insight += 2.2 * this.stats.insightGainMult;
          h.craftTargetTool = null;
        }
        h.task = "idle";
      }
      return;
    }

    // Hunting wildlife
    if (h.task === "hunt") {
      const prey = this.wildlife.find((w) => w.id === h.targetEntityId);
      if (!prey) {
        h.task = "idle";
        return;
      }
      const dist = Math.hypot(prey.x - h.x, prey.y - h.y);
      if (dist > 2.0) {
        h.path = this.findPath(Math.round(h.x), Math.round(h.y), Math.round(prey.x), Math.round(prey.y));
        return;
      }
      const spearBonus = h.tool === "spear" ? 2.0 : h.tool === "handaxe" ? 1.3 : 1.0;
      const coopBonus = this.unlockedTechs.has("persistence_hunting") ? 1.6 : 1.0;
      prey.health -= 15 * this.stats.huntBonus * spearBonus * coopBonus;
      if (prey.health <= 0) {
        const meatItem = this.killWildlife(prey);
        this.insight += 3.5 * this.stats.insightGainMult;
        // Hunter immediately starts hauling the fresh meat back to camp
        if (meatItem) {
          this.setHominidGoal(
            h,
            "pickup_meat",
            "Hauling kill to camp",
            Math.round(meatItem.x),
            Math.round(meatItem.y),
            meatItem.id
          );
        } else {
          h.task = "idle";
        }
      } else if (prey.species === "boar" && this.rng.next() < 0.22) {
        h.health -= 6;
      }
    }
  }

  private harvestMaterialAt(mat: MaterialType, tx: number, ty: number, desired: number): number {
    const idx = ty * this.map.width + tx;
    if (mat === "grass") {
      // Woven grass is harvested renewably from grass/savanna/woodland tiles without destroying terrain
      return desired;
    }
    if (mat === "twigs") {
      const amt = this.map.resourceAmounts[idx] ?? 0;
      const take = Math.min(desired, Math.max(1, amt));
      // Trees are never felled — fallen twigs simply dip and regenerate
      this.map.resourceAmounts[idx] = Math.max(0, amt - take);
      return take;
    }
    if (mat === "flint") {
      const amt = this.map.resourceAmounts[idx] ?? 0;
      if (amt <= 0) return 0;
      const take = Math.min(desired, amt);
      this.map.resourceAmounts[idx] = amt - take;
      if (this.map.resourceAmounts[idx]! <= 0) {
        this.map.resources[idx] = ResourceType.None;
      }
      return take;
    }
    if (mat === "hide") {
      const item = this.groundItems.find(
        (g) => g.kind === "hide" && Math.hypot(g.x - tx, g.y - ty) < 2.2
      );
      if (!item || item.amount <= 0) return 0;
      const take = Math.min(desired, item.amount);
      item.amount -= take;
      if (item.amount <= 0) {
        this.groundItems = this.groundItems.filter((g) => g.id !== item.id);
      }
      return take;
    }
    return 0;
  }

  private consumeFood(h: Hominid): void {
    if (this.stockpile.cookedFood >= 1) {
      this.stockpile.cookedFood -= 1;
      h.hunger = Math.min(100, h.hunger + 55);
    } else if (this.stockpile.driedMeat >= 1) {
      this.stockpile.driedMeat -= 1;
      h.hunger = Math.min(100, h.hunger + 50);
    } else if (this.stockpile.rawFood >= 1) {
      this.stockpile.rawFood -= 1;
      h.hunger = Math.min(100, h.hunger + 38);
      if (this.rng.next() < 0.08 * this.stats.rawFoodIllnessMult) {
        h.health -= 8;
      }
    }
  }

  private killWildlife(w: Wildlife): GroundItem {
    this.wildlife = this.wildlife.filter((item) => item.id !== w.id);
    const meatAmount = w.species === "boar" ? 16 : 11;
    const hideAmount = w.species === "boar" ? 2 : 1;
    const meatItem: GroundItem = {
      id: this.allocId(),
      kind: "meat",
      amount: meatAmount,
      x: w.x,
      y: w.y,
      createdTick: this.tickCount,
    };
    this.groundItems.push(meatItem);
    this.groundItems.push({
      id: this.allocId(),
      kind: "hide",
      amount: hideAmount,
      x: w.x + 0.25,
      y: w.y + 0.15,
      createdTick: this.tickCount,
    });
    return meatItem;
  }

  // --- Smooth Wildlife Steering ---

  private updateWildlife(isNight: boolean): void {
    for (const w of this.wildlife) {
      w.prevX = w.x;
      w.prevY = w.y;

      w.wanderTimer--;
      const maxSpeed = w.species === "gazelle" ? 0.16 : w.predator ? 0.14 : 0.11;
      let steerX = w.vx;
      let steerY = w.vy;

      if (w.predator) {
        if (this.isNearLitHearth(w.x, w.y)) {
          const dx = w.x - this.map.startX;
          const dy = w.y - this.map.startY;
          const d = Math.hypot(dx, dy) || 1;
          steerX = (dx / d) * maxSpeed;
          steerY = (dy / d) * maxSpeed;
        } else if (isNight && this.hominids.length > 0) {
          const target = this.hominids[0]!;
          const dx = target.x - w.x;
          const dy = target.y - w.y;
          const d = Math.hypot(dx, dy);
          if (d < 12 && d > 0.5) {
            steerX = (dx / d) * maxSpeed * 0.8;
            steerY = (dy / d) * maxSpeed * 0.8;
          }
        }
      } else {
        // Prey flees nearby hunters smoothly
        const hunter = this.hominids.find(
          (h) => h.task === "hunt" && Math.hypot(h.x - w.x, h.y - w.y) < 4.5
        );
        if (hunter) {
          const dx = w.x - hunter.x;
          const dy = w.y - hunter.y;
          const d = Math.hypot(dx, dy) || 1;
          steerX = (dx / d) * maxSpeed;
          steerY = (dy / d) * maxSpeed;
        }
      }

      if (w.wanderTimer <= 0) {
        w.wanderTimer = this.rng.int(12, 36);
        const angle = this.rng.range(0, Math.PI * 2);
        const speed = this.rng.next() < 0.35 ? 0 : maxSpeed * this.rng.range(0.3, 0.7);
        steerX = Math.cos(angle) * speed;
        steerY = Math.sin(angle) * speed;
      }

      // Smooth velocity blend
      w.vx = w.vx * 0.82 + steerX * 0.18;
      w.vy = w.vy * 0.82 + steerY * 0.18;

      const nx = Math.max(1.5, Math.min(this.map.width - 2.5, w.x + w.vx));
      const ny = Math.max(1.5, Math.min(this.map.height - 2.5, w.y + w.vy));
      if (isWalkableTerrain(this.map.terrain[Math.floor(ny) * this.map.width + Math.floor(nx)] as TerrainType)) {
        w.x = nx;
        w.y = ny;
      } else {
        w.vx = -w.vx * 0.5;
        w.vy = -w.vy * 0.5;
        w.wanderTimer = 0;
      }
    }
  }

  // --- Resource, Item & Prey Queries ---

  private findUsefulGroundGear(h: Hominid): GroundItem | null {
    let best: GroundItem | null = null;
    let bestDist = 14;
    const myClothTier = CLOTHING_DEFS[h.clothing].tier;
    for (const g of this.groundItems) {
      if (g.amount <= 0) continue;
      const wantsClothing =
        (g.kind === "grass_wrap" || g.kind === "hide_wrap" || g.kind === "fur_parka") &&
        CLOTHING_DEFS[g.kind].tier > myClothTier;
      const wantsSpear = h.lifeStage === "adult" && g.kind === "spear" && h.jobs.hunt && h.tool !== "spear";
      const wantsAxe = h.lifeStage === "adult" && g.kind === "handaxe" && (h.tool === "none" || h.tool === "chopper");
      const wantsChopper = h.lifeStage === "adult" && g.kind === "chopper" && h.tool === "none";
      if (!wantsClothing && !wantsSpear && !wantsAxe && !wantsChopper) continue;
      const d = Math.hypot(g.x - h.x, g.y - h.y);
      if (d < bestDist) {
        bestDist = d;
        best = g;
      }
    }
    return best;
  }

  private findNeededClothingToCraft(): ClothingType | null {
    const hasGroundHide = this.groundItems.some((g) => g.kind === "hide" && g.amount > 0);
    if (this.unlockedTechs.has("stitched_furs") && hasGroundHide) {
      const need = this.hominids.filter((m) => CLOTHING_DEFS[m.clothing].tier < 3).length;
      const ground = this.groundItems.filter((g) => g.kind === "fur_parka").length;
      if (need > ground) return "fur_parka";
    }
    if (this.unlockedTechs.has("hide_scraping") && hasGroundHide) {
      const need = this.hominids.filter((m) => CLOTHING_DEFS[m.clothing].tier < 2).length;
      const ground = this.groundItems.filter((g) => g.kind === "hide_wrap").length;
      if (need > ground) return "hide_wrap";
    }
    const needGrass = this.hominids.filter((m) => CLOTHING_DEFS[m.clothing].tier < 1).length;
    const groundGrass = this.groundItems.filter((g) => g.kind === "grass_wrap").length;
    if (needGrass > groundGrass) return "grass_wrap";
    return null;
  }

  private findNeededToolToCraft(): ToolType | null {
    const adults = this.hominids.filter((m) => m.lifeStage === "adult");
    if (this.unlockedTechs.has("fire_hardened_spears")) {
      const huntersNeeding = adults.filter((m) => m.jobs.hunt && m.tool !== "spear").length;
      const groundSpears = this.groundItems.filter((g) => g.kind === "spear").length;
      if (huntersNeeding > groundSpears) return "spear";
    }
    if (this.unlockedTechs.has("acheulean_handaxes")) {
      const workersNeeding = adults.filter((m) => m.tool === "none" || m.tool === "chopper").length;
      const groundAxes = this.groundItems.filter((g) => g.kind === "handaxe").length;
      if (workersNeeding > groundAxes) return "handaxe";
    }
    const bareHands = adults.filter((m) => m.tool === "none").length;
    const groundChoppers = this.groundItems.filter((g) => g.kind === "chopper").length;
    if (bareHands > groundChoppers) return "chopper";
    return null;
  }

  private findMaterialSource(mat: MaterialType, nearX: number, nearY: number): [number, number] | null {
    if (mat === "twigs") {
      return this.findNearestResource(
        [ResourceType.TreeAcacia, ResourceType.TreePine],
        nearX,
        nearY
      );
    }
    if (mat === "flint") {
      return this.findNearestResource([ResourceType.Flint], nearX, nearY);
    }
    if (mat === "grass") {
      return this.findNearestTile(nearX, nearY, (t) =>
        t === TerrainType.Grass || t === TerrainType.Savanna || t === TerrainType.Woodland
      );
    }
    if (mat === "hide") {
      const item = this.findNearestGroundItem("hide", nearX, nearY);
      return item ? [Math.round(item.x), Math.round(item.y)] : null;
    }
    return null;
  }

  private findNearestGroundItem(kind: GroundItemKind, fromX: number, fromY: number): GroundItem | null {
    let best: GroundItem | null = null;
    let bestDist = Infinity;
    for (const g of this.groundItems) {
      if (g.kind !== kind || g.amount <= 0) continue;
      const d = Math.hypot(g.x - fromX, g.y - fromY);
      if (d < bestDist) {
        bestDist = d;
        best = g;
      }
    }
    return best;
  }

  private findNearestPrey(fromX: number, fromY: number): Wildlife | null {
    let best: Wildlife | null = null;
    let bestDist = Infinity;
    for (const w of this.wildlife) {
      if (w.predator) continue;
      const d = Math.hypot(w.x - fromX, w.y - fromY);
      if (d < bestDist) {
        bestDist = d;
        best = w;
      }
    }
    return best;
  }

  private findNearestResource(
    resTypes: ResourceType[],
    fromX: number,
    fromY: number
  ): [number, number] | null {
    let best: [number, number] | null = null;
    let bestDist = Infinity;
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        const idx = y * this.map.width + x;
        const rt = this.map.resources[idx] as ResourceType;
        if (!resTypes.includes(rt) || (this.map.resourceAmounts[idx] ?? 0) <= 0) continue;
        const d = Math.hypot(x - fromX, y - fromY);
        if (d < bestDist) {
          bestDist = d;
          best = [x, y];
        }
      }
    }
    return best;
  }

  private findNearestTile(
    fromX: number,
    fromY: number,
    predicate: (t: TerrainType) => boolean
  ): [number, number] | null {
    let best: [number, number] | null = null;
    let bestDist = Infinity;
    for (let y = 0; y < this.map.height; y++) {
      for (let x = 0; x < this.map.width; x++) {
        if (!predicate(this.map.terrain[y * this.map.width + x] as TerrainType)) continue;
        const d = Math.hypot(x - fromX, y - fromY);
        if (d < bestDist) {
          bestDist = d;
          best = [x, y];
        }
      }
    }
    return best;
  }

  // --- 8-Way Grid A* + Line-of-Sight Path Smoothing ---

  private hasLineOfSight(x0: number, y0: number, x1: number, y1: number): boolean {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
    if (steps === 0) return true;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const rx = Math.round(x0 + (x1 - x0) * t);
      const ry = Math.round(y0 + (y1 - y0) * t);
      if (rx < 0 || ry < 0 || rx >= this.map.width || ry >= this.map.height) return false;
      if (!isWalkableTerrain(this.map.terrain[ry * this.map.width + rx] as TerrainType)) {
        return false;
      }
    }
    return true;
  }

  private smoothPath(raw: [number, number][], sx: number, sy: number): [number, number][] {
    if (raw.length <= 2) return raw;
    const smoothed: [number, number][] = [];
    let anchorX = sx;
    let anchorY = sy;
    let idx = 0;
    while (idx < raw.length) {
      let furthest = idx;
      for (let j = raw.length - 1; j > idx; j--) {
        const pt = raw[j]!;
        if (this.hasLineOfSight(anchorX, anchorY, pt[0], pt[1])) {
          furthest = j;
          break;
        }
      }
      const nextPt = raw[furthest]!;
      smoothed.push(nextPt);
      anchorX = nextPt[0];
      anchorY = nextPt[1];
      idx = furthest + 1;
    }
    return smoothed;
  }

  /** 8-directional bounded A* with diagonal corner protection and LOS string-pulling. */
  findPath(sx: number, sy: number, gx: number, gy: number): [number, number][] {
    if (sx === gx && sy === gy) return [];
    const { width, height, terrain } = this.map;
    const key = (x: number, y: number) => y * width + x;
    const octile = (x: number, y: number) => {
      const dx = Math.abs(gx - x);
      const dy = Math.abs(gy - y);
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
    };

    const open: { x: number; y: number; g: number; f: number }[] = [
      { x: sx, y: sy, g: 0, f: octile(sx, sy) },
    ];
    const cameFrom = new Map<number, number>();
    const gScore = new Map<number, number>([[key(sx, sy), 0]]);
    let expansions = 0;

    const dirs: [number, number, number][] = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, Math.SQRT2],
      [1, -1, Math.SQRT2],
      [-1, 1, Math.SQRT2],
      [-1, -1, Math.SQRT2],
    ];

    while (open.length > 0 && expansions < 750) {
      expansions++;
      let bestIdx = 0;
      for (let i = 1; i < open.length; i++) {
        if (open[i]!.f < open[bestIdx]!.f) bestIdx = i;
      }
      const cur = open.splice(bestIdx, 1)[0]!;

      if (cur.x === gx && cur.y === gy) {
        const path: [number, number][] = [];
        let k = key(gx, gy);
        while (cameFrom.has(k)) {
          path.push([k % width, Math.floor(k / width)]);
          k = cameFrom.get(k)!;
        }
        path.reverse();
        return this.smoothPath(path, sx, sy);
      }

      for (const [dx, dy, cost] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const isGoal = nx === gx && ny === gy;
        if (!isGoal && !isWalkableTerrain(terrain[ny * width + nx] as TerrainType)) continue;
        // Prevent diagonal corner cutting through water
        if (dx !== 0 && dy !== 0) {
          if (
            !isWalkableTerrain(terrain[cur.y * width + (cur.x + dx)] as TerrainType) ||
            !isWalkableTerrain(terrain[(cur.y + dy) * width + cur.x] as TerrainType)
          ) {
            continue;
          }
        }
        const nk = key(nx, ny);
        const tentativeG = cur.g + cost;
        if (tentativeG < (gScore.get(nk) ?? Infinity)) {
          cameFrom.set(nk, key(cur.x, cur.y));
          gScore.set(nk, tentativeG);
          open.push({
            x: nx,
            y: ny,
            g: tentativeG,
            f: tentativeG + octile(nx, ny),
          });
        }
      }
    }
    return [];
  }

  // --- Save / Load ---

  serialize(): SerializedSimulation {
    return {
      version: 2,
      tickCount: this.tickCount,
      rngState: this.rng.getState(),
      nextId: this.nextId,
      map: structuredClone(this.map),
      genome: structuredClone(this.genome),
      residenceRule: this.residenceRule,
      stockpile: structuredClone(this.stockpile),
      insight: this.insight,
      unlockedTechs: [...this.unlockedTechs],
      buildings: structuredClone(this.buildings),
      groundItems: structuredClone(this.groundItems),
      hominids: structuredClone(this.hominids),
      wildlife: structuredClone(this.wildlife),
      alerts: structuredClone(this.alerts),
      weather: this.weather,
      weatherTimer: this.weatherTimer,
      seasonsSurvived: this.seasonsSurvived,
      victoryAchieved: this.victoryAchieved,
    };
  }

  static deserialize(data: SerializedSimulation): Simulation {
    const sim = new Simulation(data.map, data.genome, false, data.residenceRule ?? "patrilocal");
    sim.tickCount = data.tickCount;
    sim.nextId = data.nextId;
    sim.stockpile = structuredClone(data.stockpile);
    sim.insight = data.insight;
    sim.unlockedTechs = new Set(data.unlockedTechs);
    sim.buildings = structuredClone(data.buildings);
    sim.groundItems = structuredClone(data.groundItems ?? []);
    sim.hominids = structuredClone(data.hominids);
    sim.wildlife = structuredClone(data.wildlife);
    sim.alerts = structuredClone(data.alerts);
    sim.weather = data.weather ?? "clear";
    sim.weatherTimer = data.weatherTimer ?? 150;
    sim.seasonsSurvived = data.seasonsSurvived;
    sim.victoryAchieved = data.victoryAchieved;
    return sim;
  }
}
