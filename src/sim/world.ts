/**
 * Pure headless prehistoric village simulation engine (zero DOM dependencies).
 * Fixed logical tick rate: TICKS_PER_SEC = 10.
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

export type BuildingType =
  | "hearth"
  | "windbreak"
  | "hut"
  | "storage_pit"
  | "drying_rack"
  | "knapping_spot";

export type WorkZoneType = "forage" | "wood" | "flint" | "hunt" | "water";

export type JobCategory =
  | "forage"
  | "wood"
  | "flint"
  | "hunt"
  | "craft"
  | "build"
  | "hearth";

export type ToolType = "none" | "chopper" | "handaxe" | "spear";

export interface BuildingDef {
  type: BuildingType;
  label: string;
  woodCost: number;
  flintCost: number;
  hideCost: number;
  requiredTech?: TechId;
  warmthRadius?: number;
  shelterSlots?: number;
  workTicks: number;
}

export const BUILDING_DEFS: Record<BuildingType, BuildingDef> = {
  hearth: {
    type: "hearth",
    label: "Camp Hearth",
    woodCost: 4,
    flintCost: 2,
    hideCost: 0,
    warmthRadius: 5,
    workTicks: 25,
  },
  knapping_spot: {
    type: "knapping_spot",
    label: "Knapping Spot",
    woodCost: 0,
    flintCost: 2,
    hideCost: 0,
    workTicks: 15,
  },
  windbreak: {
    type: "windbreak",
    label: "Windbreak",
    woodCost: 6,
    flintCost: 0,
    hideCost: 0,
    requiredTech: "windbreaks",
    shelterSlots: 3,
    workTicks: 30,
  },
  drying_rack: {
    type: "drying_rack",
    label: "Drying Rack",
    woodCost: 5,
    flintCost: 0,
    hideCost: 0,
    requiredTech: "food_drying",
    workTicks: 25,
  },
  hut: {
    type: "hut",
    label: "Domed Hut",
    woodCost: 10,
    flintCost: 0,
    hideCost: 3,
    requiredTech: "huts_and_pits",
    shelterSlots: 5,
    workTicks: 50,
  },
  storage_pit: {
    type: "storage_pit",
    label: "Storage Pit",
    woodCost: 4,
    flintCost: 2,
    hideCost: 1,
    requiredTech: "huts_and_pits",
    workTicks: 35,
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
}

export interface WorkZone {
  id: number;
  type: WorkZoneType;
  x: number;
  y: number;
  radius: number;
}

export type HominidTaskKind =
  | "idle"
  | "eat"
  | "drink"
  | "warm"
  | "sleep"
  | "flee"
  | "forage"
  | "wood"
  | "flint"
  | "hunt"
  | "build"
  | "refuel"
  | "craft";

export interface Hominid {
  id: number;
  name: string;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  ageYears: number;
  hunger: number; // 0..100 (100 = full)
  hydration: number; // 0..100 (100 = hydrated)
  warmth: number; // 0..100 (100 = warm)
  rest: number; // 0..100 (100 = rested)
  health: number; // 0..100
  tool: ToolType;
  hasHide: boolean;
  carrying: { kind: "food" | "wood" | "flint" | "meat" | null; amount: number };
  task: HominidTaskKind;
  taskLabel: string;
  targetX: number;
  targetY: number;
  targetEntityId: number | null;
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
  health: number;
  moveCooldown: number;
}

export interface AlertEvent {
  id: number;
  tick: number;
  severity: "info" | "warn" | "danger";
  message: string;
  x: number;
  y: number;
}

export interface Stockpile {
  rawFood: number;
  cookedFood: number;
  driedMeat: number;
  water: number;
  wood: number;
  flint: number;
  hides: number;
  handaxes: number;
  spears: number;
}

export interface ProductionLimits {
  handaxesPerAdult: number;
  spearsTarget: number;
  hidesTarget: number;
  driedMeatTarget: number;
}

export interface SerializedSimulation {
  version: 1;
  tickCount: number;
  rngState: number;
  nextId: number;
  map: MapData;
  genome: SubspeciesGenome;
  stockpile: Stockpile;
  insight: number;
  unlockedTechs: TechId[];
  buildings: Building[];
  zones: WorkZone[];
  hominids: Hominid[];
  wildlife: Wildlife[];
  alerts: AlertEvent[];
  priorities: Record<JobCategory, number>;
  limits: ProductionLimits;
  seasonsSurvived: number;
  victoryAchieved: boolean;
}

const HOMINID_NAMES = [
  "Aka", "Boru", "Dara", "Eku", "Fana", "Goro", "Hala", "Iru", "Jaka", "Kora",
  "Luma", "Mako", "Nara", "Oba", "Peku", "Rina", "Saro", "Taka", "Umi", "Vara",
  "Weko", "Yara", "Zoku", "Kanu", "Toro", "Mina", "Saka", "Oru",
];

export class Simulation {
  tickCount = 0;
  readonly rng: SeededRNG;
  private nextId = 1;

  readonly map: MapData;
  readonly genome: SubspeciesGenome;
  readonly stats: DerivedSubspeciesStats;

  stockpile: Stockpile = {
    rawFood: 26,
    cookedFood: 10,
    driedMeat: 0,
    water: 24,
    wood: 16,
    flint: 8,
    hides: 2,
    handaxes: 0,
    spears: 0,
  };

  insight = 10;
  unlockedTechs = new Set<TechId>(["oldowan_flakes"]);

  buildings: Building[] = [];
  zones: WorkZone[] = [];
  hominids: Hominid[] = [];
  wildlife: Wildlife[] = [];
  alerts: AlertEvent[] = [];

  priorities: Record<JobCategory, number> = {
    hearth: 4,
    forage: 3,
    wood: 3,
    flint: 2,
    craft: 3,
    build: 3,
    hunt: 2,
  };

  limits: ProductionLimits = {
    handaxesPerAdult: 1,
    spearsTarget: 4,
    hidesTarget: 6,
    driedMeatTarget: 30,
  };

  seasonsSurvived = 0;
  victoryAchieved = false;
  private lastAlertTick: Record<string, number> = {};

  constructor(map: MapData, genome: SubspeciesGenome = createHomoErectusPreset(), fresh = true) {
    this.map = structuredClone(map);
    this.genome = structuredClone(genome);
    this.stats = deriveSubspeciesStats(this.genome);
    this.rng = new SeededRNG(map.seed ^ 0x9e3779b9);

    if (fresh) {
      this.initializeFreshCamp();
    }
  }

  private allocId(): number {
    return this.nextId++;
  }

  private initializeFreshCamp(): void {
    const { startX, startY } = this.map;

    // Starting lit hearth & knapping spot
    this.buildings.push({
      id: this.allocId(),
      type: "hearth",
      x: startX,
      y: startY,
      built: true,
      progress: 100,
      fuel: 85,
    });
    this.buildings.push({
      id: this.allocId(),
      type: "knapping_spot",
      x: Math.min(this.map.width - 2, startX + 1),
      y: startY,
      built: true,
      progress: 100,
      fuel: 0,
    });

    // Starter work zones around camp so the band immediately gets moving
    this.zones.push({
      id: this.allocId(),
      type: "forage",
      x: startX,
      y: startY,
      radius: 7,
    });
    this.zones.push({
      id: this.allocId(),
      type: "wood",
      x: startX,
      y: startY,
      radius: 8,
    });
    this.zones.push({
      id: this.allocId(),
      type: "flint",
      x: startX,
      y: startY,
      radius: 8,
    });

    // 8 starting Homo erectus band members
    for (let i = 0; i < 8; i++) {
      const ox = (i % 3) - 1;
      const oy = Math.floor(i / 3) - 1;
      const hx = Math.max(1, Math.min(this.map.width - 2, startX + ox));
      const hy = Math.max(1, Math.min(this.map.height - 2, startY + oy));
      this.hominids.push({
        id: this.allocId(),
        name: HOMINID_NAMES[i % HOMINID_NAMES.length] ?? `Band-${i + 1}`,
        x: hx,
        y: hy,
        prevX: hx,
        prevY: hy,
        ageYears: this.rng.int(16, 28),
        hunger: this.rng.range(72, 95),
        hydration: this.rng.range(75, 95),
        warmth: 85,
        rest: this.rng.range(75, 98),
        health: 100,
        tool: i < 2 ? "chopper" : "none",
        hasHide: this.map.biome === "arctic",
        carrying: { kind: null, amount: 0 },
        task: "idle",
        taskLabel: "Surveying camp",
        targetX: hx,
        targetY: hy,
        targetEntityId: null,
        path: [],
        workTimer: 0,
      });
    }

    // Spawn wildlife herds + predators away from camp
    this.spawnInitialWildlife();
    this.pushAlert(
      "info",
      `${this.genome.name} band established in ${this.map.name}.`,
      startX,
      startY
    );
    if (this.map.isTutorial) {
      this.pushAlert(
        "info",
        "Tutorial: Paint Zones (bottom-right), spend Insight in Tech Tree, and keep the hearth lit!",
        startX,
        startY
      );
    }
  }

  private spawnInitialWildlife(): void {
    const preyCount = 12;
    const predCount = Math.max(1, Math.round(this.map.survival.predatorIntensity * 5));

    const trySpawn = (species: WildlifeSpecies, predator: boolean) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        const x = this.rng.int(3, this.map.width - 4);
        const y = this.rng.int(3, this.map.height - 4);
        const dist = Math.hypot(x - this.map.startX, y - this.map.startY);
        if (dist < (predator ? 16 : 9)) continue;
        const t = this.map.terrain[y * this.map.width + x] as TerrainType;
        if (!isWalkableTerrain(t)) continue;
        this.wildlife.push({
          id: this.allocId(),
          species,
          predator,
          x,
          y,
          prevX: x,
          prevY: y,
          health: species === "boar" ? 65 : predator ? 75 : 40,
          moveCooldown: this.rng.int(0, 10),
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

  getAmbientTempC(): number {
    const { baseTempC, seasonalSwingC, nightDropC } = this.map.survival;
    const yearPhase = ((this.tickCount / (TICKS_PER_DAY * DAYS_PER_SEASON * 2)) * Math.PI * 2);
    const seasonal = Math.sin(yearPhase) * seasonalSwingC;
    const tod = this.getTimeOfDay();
    const diurnal = Math.sin((tod - 0.25) * Math.PI * 2) * (nightDropC * 0.5);
    return Math.round((baseTempC + seasonal + diurnal) * 10) / 10;
  }

  getTotalFood(): number {
    return Math.floor(this.stockpile.rawFood + this.stockpile.cookedFood + this.stockpile.driedMeat);
  }

  getTotalShelterCapacity(): number {
    let cap = 0;
    for (const b of this.buildings) {
      if (!b.built) continue;
      cap += BUILDING_DEFS[b.type].shelterSlots ?? 0;
    }
    return cap;
  }

  // --- Player Commands ---

  placeBuilding(type: BuildingType, x: number, y: number): boolean {
    if (x < 1 || y < 1 || x >= this.map.width - 1 || y >= this.map.height - 1) return false;
    const def = BUILDING_DEFS[type];
    if (def.requiredTech && !this.unlockedTechs.has(def.requiredTech)) return false;
    const idx = y * this.map.width + x;
    if (!isWalkableTerrain(this.map.terrain[idx] as TerrainType)) return false;
    if (this.buildings.some((b) => b.x === x && b.y === y)) return false;
    if (
      this.stockpile.wood < def.woodCost ||
      this.stockpile.flint < def.flintCost ||
      this.stockpile.hides < def.hideCost
    ) {
      return false;
    }

    this.stockpile.wood -= def.woodCost;
    this.stockpile.flint -= def.flintCost;
    this.stockpile.hides -= def.hideCost;
    this.map.resources[idx] = ResourceType.None;
    this.map.resourceAmounts[idx] = 0;

    this.buildings.push({
      id: this.allocId(),
      type,
      x,
      y,
      built: false,
      progress: 0,
      fuel: type === "hearth" ? 60 : 0,
    });
    return true;
  }

  addWorkZone(type: WorkZoneType, x: number, y: number, radius = 5): WorkZone {
    // Replace overlapping zone of the same type to keep zones tidy
    this.zones = this.zones.filter(
      (z) => !(z.type === type && Math.hypot(z.x - x, z.y - y) < 3)
    );
    const z: WorkZone = { id: this.allocId(), type, x, y, radius };
    this.zones.push(z);
    return z;
  }

  removeWorkZoneAt(x: number, y: number): boolean {
    const before = this.zones.length;
    this.zones = this.zones.filter((z) => Math.hypot(z.x - x, z.y - y) > z.radius * 0.6);
    return this.zones.length < before;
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

    // 1. Hearths burn fuel
    for (const b of this.buildings) {
      if (b.type === "hearth" && b.built && b.fuel > 0) {
        b.fuel = Math.max(0, b.fuel - 0.035);
        if (b.fuel > 0 && b.fuel < 15) {
          this.pushAlert("warn", "Camp hearth is running low on fuel!", b.x, b.y, `hearth_${b.id}`);
        }
      }
    }

    // 2. Food spoilage & cooking/drying passive tick (every 20 ticks)
    if (this.tickCount % 20 === 0) {
      const hasPit = this.buildings.some((b) => b.type === "storage_pit" && b.built);
      const pitMult = hasPit ? 0.35 : 1.0;
      const spoil = 0.015 * this.map.survival.spoilageRate * pitMult;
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

      // Auto-dry meat if drying rack built and below limit
      if (
        this.unlockedTechs.has("food_drying") &&
        this.stockpile.driedMeat < this.limits.driedMeatTarget &&
        this.stockpile.rawFood >= 2 &&
        this.buildings.some((b) => b.type === "drying_rack" && b.built)
      ) {
        this.stockpile.rawFood -= 2;
        this.stockpile.driedMeat += 2;
      }

      // Natural berry regrowth
      if (this.rng.next() < 0.25) {
        const rx = this.rng.int(1, this.map.width - 2);
        const ry = this.rng.int(1, this.map.height - 2);
        const idx = ry * this.map.width + rx;
        if (this.map.resources[idx] === ResourceType.BerryBush) {
          this.map.resourceAmounts[idx] = Math.min(20, (this.map.resourceAmounts[idx] ?? 0) + 2);
        }
      }

      // Population growth when well-fed and sheltered
      this.maybeSpawnBirth();
    }

    // 3. Update hominids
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
        this.pushAlert("danger", `${h.name} perished!`, Math.round(h.x), Math.round(h.y));
      }
    }
    this.hominids = survivors;

    // 4. Update wildlife
    this.updateWildlife(isNight);
  }

  private maybeSpawnBirth(): void {
    const cap = Math.max(10, this.getTotalShelterCapacity() + 8);
    if (this.hominids.length >= cap || this.hominids.length < 2) return;
    if (this.getTotalFood() < this.hominids.length * 3) return;
    const chance = 0.004 * this.stats.popGrowthMult;
    if (this.rng.next() < chance) {
      const parent = this.rng.pick(this.hominids);
      const child: Hominid = {
        id: this.allocId(),
        name: HOMINID_NAMES[this.allocId() % HOMINID_NAMES.length] ?? "Child",
        x: Math.round(parent.x),
        y: Math.round(parent.y),
        prevX: Math.round(parent.x),
        prevY: Math.round(parent.y),
        ageYears: 12,
        hunger: 85,
        hydration: 90,
        warmth: 85,
        rest: 90,
        health: 100,
        tool: "none",
        hasHide: false,
        carrying: { kind: null, amount: 0 },
        task: "idle",
        taskLabel: "Born into the band",
        targetX: Math.round(parent.x),
        targetY: Math.round(parent.y),
        targetEntityId: null,
        path: [],
        workTimer: 0,
      };
      this.hominids.push(child);
      this.pushAlert("info", `${child.name} joined the band! (Pop: ${this.hominids.length})`, child.x, child.y);
      this.checkVictory();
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
        if (Math.hypot(b.x - x, b.y - y) <= r) return true;
      }
    }
    return false;
  }

  private updateHominid(h: Hominid, ambientC: number, isNight: boolean): void {
    // Needs decay
    h.hunger = Math.max(0, h.hunger - 0.045 * this.stats.kcalDrainMult);
    const heatStress = ambientC > this.stats.comfortMaxC ? 1.4 : 1.0;
    h.hydration = Math.max(0, h.hydration - 0.05 * heatStress);
    h.rest = Math.max(0, h.rest - (h.task === "sleep" ? 0 : 0.035));

    const nearFire = this.isNearLitHearth(h.x, h.y);
    const effectiveTempC = ambientC + (nearFire ? 14 : 0) + (h.hasHide ? 8 : 0);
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

    // Equip tools/hides from stockpile if available
    if (h.tool !== "spear" && this.stockpile.spears > 0) {
      this.stockpile.spears--;
      h.tool = "spear";
    } else if (h.tool === "none" && this.stockpile.handaxes > 0) {
      this.stockpile.handaxes--;
      h.tool = "handaxe";
    }
    if (!h.hasHide && this.unlockedTechs.has("hide_scraping") && this.stockpile.hides > 0) {
      this.stockpile.hides--;
      h.hasHide = true;
    }

    // Check nearby predators
    const nearbyPred = this.wildlife.find(
      (w) => w.predator && Math.hypot(w.x - h.x, w.y - h.y) < 4.5
    );
    if (nearbyPred && h.task !== "flee") {
      if (h.tool === "spear" && h.health > 50) {
        // Fight back with spear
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

    // Move along path if traveling
    if (h.path.length > 0) {
      const next = h.path[0]!;
      const speed =
        (this.stats.moveSpeedTilesPerSec / TICKS_PER_SEC) *
        (isNight ? 1 - 0.2 * this.stats.nightPenaltyMult : 1);
      const dx = next[0] - h.x;
      const dy = next[1] - h.y;
      const dist = Math.hypot(dx, dy);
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

    // Execute current task upon arrival
    if (h.task !== "idle") {
      this.executeHominidTask(h);
      return;
    }

    // Utility AI: pick next task
    this.assignHominidTask(h, isNight);
  }

  private assignHominidTask(h: Hominid, isNight: boolean): void {
    // 1. Critical survival overrides
    if (h.hydration < 35) {
      if (this.stockpile.water > 0) {
        this.stockpile.water--;
        h.hydration = Math.min(100, h.hydration + 55);
        return;
      }
      const waterTile = this.findNearestTile(Math.round(h.x), Math.round(h.y), (t) =>
        t === TerrainType.WaterShallow
      );
      if (waterTile) {
        this.setHominidGoal(h, "drink", "Drinking at water", waterTile[0], waterTile[1]);
        return;
      }
    }

    if (h.warmth < 35) {
      const hearth = this.buildings.find((b) => b.type === "hearth" && b.built && b.fuel > 0);
      if (hearth) {
        this.setHominidGoal(h, "warm", "Warming by hearth", hearth.x, hearth.y);
        return;
      }
    }

    if (h.hunger < 38 && this.getTotalFood() > 0) {
      this.consumeFood(h);
      return;
    }

    if (h.rest < 25 || (isNight && h.rest < 60)) {
      const shelter = this.buildings.find(
        (b) => (b.type === "hut" || b.type === "windbreak" || b.type === "hearth") && b.built
      );
      const sx = shelter ? shelter.x : this.map.startX;
      const sy = shelter ? shelter.y : this.map.startY;
      this.setHominidGoal(h, "sleep", "Resting at camp", sx, sy);
      return;
    }

    // 2. Band work tasks ranked by player priority matrix
    const candidates: { score: number; run: () => void }[] = [];

    // Hearth refueling
    if (this.priorities.hearth > 0 && this.stockpile.wood >= 1) {
      const lowHearth = this.buildings.find((b) => b.type === "hearth" && b.built && b.fuel < 50);
      if (lowHearth) {
        candidates.push({
          score: this.priorities.hearth * 15 + (lowHearth.fuel < 20 ? 30 : 0),
          run: () =>
            this.setHominidGoal(
              h,
              "refuel",
              "Refueling hearth",
              lowHearth.x,
              lowHearth.y,
              lowHearth.id
            ),
        });
      }
    }

    // Building blueprints
    if (this.priorities.build > 0) {
      const unbuilt = this.buildings.find((b) => !b.built);
      if (unbuilt) {
        candidates.push({
          score: this.priorities.build * 14,
          run: () =>
            this.setHominidGoal(
              h,
              "build",
              `Building ${BUILDING_DEFS[unbuilt.type].label}`,
              unbuilt.x,
              unbuilt.y,
              unbuilt.id
            ),
        });
      }
    }

    // Tool crafting up to production limits
    if (this.priorities.craft > 0) {
      const knap = this.buildings.find((b) => b.type === "knapping_spot" && b.built);
      const desiredAxes = this.hominids.length * this.limits.handaxesPerAdult;
      const currentAxes =
        this.stockpile.handaxes + this.hominids.filter((m) => m.tool === "handaxe").length;
      const needAxe =
        this.unlockedTechs.has("acheulean_handaxes") &&
        currentAxes < desiredAxes &&
        this.stockpile.flint >= 2;
      const needSpear =
        this.unlockedTechs.has("fire_hardened_spears") &&
        this.stockpile.spears + this.hominids.filter((m) => m.tool === "spear").length <
          this.limits.spearsTarget &&
        this.stockpile.wood >= 2;

      if (knap && (needAxe || needSpear)) {
        candidates.push({
          score: this.priorities.craft * 12,
          run: () =>
            this.setHominidGoal(
              h,
              "craft",
              needSpear ? "Crafting spear" : "Knapping handaxe",
              knap.x,
              knap.y,
              knap.id
            ),
        });
      }
    }

    // Work zones: forage, wood, flint
    const zoneTask = (
      zType: WorkZoneType,
      job: JobCategory,
      res: ResourceType[],
      taskKind: HominidTaskKind,
      label: string
    ) => {
      const prio = this.priorities[job];
      if (prio <= 0) return;
      const tile = this.findResourceInZones(zType, res, Math.round(h.x), Math.round(h.y));
      if (tile) {
        candidates.push({
          score: prio * 10 + (zType === "forage" && this.getTotalFood() < 15 ? 25 : 0),
          run: () => this.setHominidGoal(h, taskKind, label, tile[0], tile[1]),
        });
      }
    };

    zoneTask("forage", "forage", [ResourceType.BerryBush, ResourceType.Carcass], "forage", "Foraging");
    zoneTask("wood", "wood", [ResourceType.TreeAcacia, ResourceType.TreePine], "wood", "Gathering wood");
    zoneTask("flint", "flint", [ResourceType.Flint], "flint", "Gathering flint");

    // Hunting in hunt zones
    if (this.priorities.hunt > 0) {
      const huntZones = this.zones.filter((z) => z.type === "hunt");
      if (huntZones.length > 0) {
        const prey = this.wildlife.find(
          (w) =>
            !w.predator &&
            huntZones.some((z) => Math.hypot(w.x - z.x, w.y - z.y) <= z.radius + 4)
        );
        if (prey) {
          candidates.push({
            score: this.priorities.hunt * 11,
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
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      // Slight tie-breaking jitter so band spreads across tasks naturally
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
    targetEntityId: number | null = null
  ): void {
    h.task = task;
    h.taskLabel = label;
    h.targetX = tx;
    h.targetY = ty;
    h.targetEntityId = targetEntityId;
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
      this.stockpile.water = Math.min(100, this.stockpile.water + 4);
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

    if (h.task === "refuel") {
      const hearth = this.buildings.find((b) => b.id === h.targetEntityId);
      if (hearth && this.stockpile.wood >= 1) {
        this.stockpile.wood -= 1;
        hearth.fuel = Math.min(100, hearth.fuel + 35);
        this.insight += 0.6 * this.stats.insightGainMult;
      }
      h.task = "idle";
      return;
    }

    if (h.task === "build") {
      const b = this.buildings.find((item) => item.id === h.targetEntityId);
      if (!b || b.built) {
        h.task = "idle";
        return;
      }
      const def = BUILDING_DEFS[b.type];
      b.progress += (100 / def.workTicks) * this.stats.craftSpeedMult * toolSpeed;
      if (b.progress >= 100) {
        b.built = true;
        b.progress = 100;
        this.insight += 3 * this.stats.insightGainMult;
        h.task = "idle";
      }
      return;
    }

    if (h.task === "craft") {
      h.workTimer += this.stats.craftSpeedMult;
      if (h.workTimer >= 22) {
        const needSpear =
          this.unlockedTechs.has("fire_hardened_spears") &&
          this.stockpile.spears + this.hominids.filter((m) => m.tool === "spear").length <
            this.limits.spearsTarget &&
          this.stockpile.wood >= 2;
        if (needSpear) {
          this.stockpile.wood -= 2;
          this.stockpile.spears += 1;
        } else if (this.stockpile.flint >= 2) {
          this.stockpile.flint -= 2;
          this.stockpile.handaxes += 1;
        }
        this.insight += 2.2 * this.stats.insightGainMult;
        h.task = "idle";
      }
      return;
    }

    if (h.task === "forage" || h.task === "wood" || h.task === "flint") {
      const idx = h.targetY * this.map.width + h.targetX;
      const amt = this.map.resourceAmounts[idx] ?? 0;
      if (amt <= 0) {
        h.task = "idle";
        return;
      }
      h.workTimer += toolSpeed;
      if (h.workTimer >= 16) {
        const take = Math.min(amt, this.stats.carryCapacity);
        this.map.resourceAmounts[idx] = amt - take;
        if (this.map.resourceAmounts[idx]! <= 0) {
          this.map.resources[idx] = ResourceType.None;
        }
        if (h.task === "forage") {
          this.stockpile.rawFood += take;
          this.insight += 0.9 * this.stats.insightGainMult;
        } else if (h.task === "wood") {
          this.stockpile.wood += take;
          this.insight += 0.7 * this.stats.insightGainMult;
        } else {
          this.stockpile.flint += take;
          this.insight += 1.1 * this.stats.insightGainMult;
        }
        h.task = "idle";
      }
      return;
    }

    if (h.task === "hunt") {
      const prey = this.wildlife.find((w) => w.id === h.targetEntityId);
      if (!prey) {
        h.task = "idle";
        return;
      }
      const dist = Math.hypot(prey.x - h.x, prey.y - h.y);
      if (dist > 2.2) {
        h.path = this.findPath(Math.round(h.x), Math.round(h.y), Math.round(prey.x), Math.round(prey.y));
        return;
      }
      const spearBonus = h.tool === "spear" ? 2.0 : h.tool === "handaxe" ? 1.3 : 1.0;
      const coopBonus = this.unlockedTechs.has("persistence_hunting") ? 1.6 : 1.0;
      prey.health -= 15 * this.stats.huntBonus * spearBonus * coopBonus;
      if (prey.health <= 0) {
        this.killWildlife(prey);
        this.insight += 3.5 * this.stats.insightGainMult;
        h.task = "idle";
      } else if (prey.species === "boar" && this.rng.next() < 0.25) {
        h.health -= 6;
      }
    }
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

  private killWildlife(w: Wildlife): void {
    this.wildlife = this.wildlife.filter((item) => item.id !== w.id);
    this.stockpile.rawFood += w.species === "boar" ? 14 : 9;
    this.stockpile.hides += w.species === "boar" ? 2 : 1;
    const idx = Math.round(w.y) * this.map.width + Math.round(w.x);
    if (this.map.resources[idx] === ResourceType.None) {
      this.map.resources[idx] = ResourceType.Carcass;
      this.map.resourceAmounts[idx] = 6;
    }
  }

  private updateWildlife(isNight: boolean): void {
    for (const w of this.wildlife) {
      w.prevX = w.x;
      w.prevY = w.y;
      if (w.moveCooldown > 0) {
        w.moveCooldown--;
        continue;
      }
      w.moveCooldown = this.rng.int(4, 10);

      let dx = this.rng.int(-1, 1);
      let dy = this.rng.int(-1, 1);

      if (w.predator) {
        // Predators prowl closer at night, but avoid lit hearths
        const nearFire = this.isNearLitHearth(w.x, w.y);
        if (nearFire) {
          dx = Math.sign(w.x - this.map.startX) || 1;
          dy = Math.sign(w.y - this.map.startY) || 1;
        } else if (isNight && this.hominids.length > 0) {
          const target = this.hominids[0]!;
          if (Math.hypot(target.x - w.x, target.y - w.y) < 12) {
            dx = Math.sign(target.x - w.x);
            dy = Math.sign(target.y - w.y);
          }
        }
      }

      const nx = Math.max(1, Math.min(this.map.width - 2, Math.round(w.x + dx)));
      const ny = Math.max(1, Math.min(this.map.height - 2, Math.round(w.y + dy)));
      if (isWalkableTerrain(this.map.terrain[ny * this.map.width + nx] as TerrainType)) {
        w.x = nx;
        w.y = ny;
      }
    }
  }

  private findResourceInZones(
    zType: WorkZoneType,
    resTypes: ResourceType[],
    fromX: number,
    fromY: number
  ): [number, number] | null {
    const matchingZones = this.zones.filter((z) => z.type === zType);
    if (matchingZones.length === 0) return null;

    let best: [number, number] | null = null;
    let bestDist = Infinity;
    for (const z of matchingZones) {
      const r = Math.ceil(z.radius);
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const tx = z.x + dx;
          const ty = z.y + dy;
          if (tx < 0 || ty < 0 || tx >= this.map.width || ty >= this.map.height) continue;
          const idx = ty * this.map.width + tx;
          const rt = this.map.resources[idx] as ResourceType;
          if (!resTypes.includes(rt) || (this.map.resourceAmounts[idx] ?? 0) <= 0) continue;
          const d = Math.hypot(tx - fromX, ty - fromY);
          if (d < bestDist) {
            bestDist = d;
            best = [tx, ty];
          }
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

  /** Lightweight bounded grid A* pathfinder. */
  findPath(sx: number, sy: number, gx: number, gy: number): [number, number][] {
    if (sx === gx && sy === gy) return [];
    const { width, height, terrain } = this.map;
    const key = (x: number, y: number) => y * width + x;

    const open: { x: number; y: number; g: number; f: number }[] = [
      { x: sx, y: sy, g: 0, f: Math.abs(gx - sx) + Math.abs(gy - sy) },
    ];
    const cameFrom = new Map<number, number>();
    const gScore = new Map<number, number>([[key(sx, sy), 0]]);
    let expansions = 0;

    while (open.length > 0 && expansions < 600) {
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
        return path;
      }

      const dirs: [number, number][] = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const isGoal = nx === gx && ny === gy;
        if (!isGoal && !isWalkableTerrain(terrain[ny * width + nx] as TerrainType)) continue;
        const nk = key(nx, ny);
        const tentativeG = cur.g + 1;
        if (tentativeG < (gScore.get(nk) ?? Infinity)) {
          cameFrom.set(nk, key(cur.x, cur.y));
          gScore.set(nk, tentativeG);
          open.push({
            x: nx,
            y: ny,
            g: tentativeG,
            f: tentativeG + Math.abs(gx - nx) + Math.abs(gy - ny),
          });
        }
      }
    }
    return [];
  }

  // --- Save / Load ---

  serialize(): SerializedSimulation {
    return {
      version: 1,
      tickCount: this.tickCount,
      rngState: this.rng.getState(),
      nextId: this.nextId,
      map: structuredClone(this.map),
      genome: structuredClone(this.genome),
      stockpile: structuredClone(this.stockpile),
      insight: this.insight,
      unlockedTechs: [...this.unlockedTechs],
      buildings: structuredClone(this.buildings),
      zones: structuredClone(this.zones),
      hominids: structuredClone(this.hominids),
      wildlife: structuredClone(this.wildlife),
      alerts: structuredClone(this.alerts),
      priorities: structuredClone(this.priorities),
      limits: structuredClone(this.limits),
      seasonsSurvived: this.seasonsSurvived,
      victoryAchieved: this.victoryAchieved,
    };
  }

  static deserialize(data: SerializedSimulation): Simulation {
    const sim = new Simulation(data.map, data.genome, false);
    sim.tickCount = data.tickCount;
    sim.nextId = data.nextId;
    sim.stockpile = structuredClone(data.stockpile);
    sim.insight = data.insight;
    sim.unlockedTechs = new Set(data.unlockedTechs);
    sim.buildings = structuredClone(data.buildings);
    sim.zones = structuredClone(data.zones);
    sim.hominids = structuredClone(data.hominids);
    sim.wildlife = structuredClone(data.wildlife);
    sim.alerts = structuredClone(data.alerts);
    sim.priorities = structuredClone(data.priorities);
    sim.limits = structuredClone(data.limits);
    sim.seasonsSurvived = data.seasonsSurvived;
    sim.victoryAchieved = data.victoryAchieved;
    return sim;
  }
}
