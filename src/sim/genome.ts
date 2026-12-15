/**
 * Hominid point-buy biological axes, quirks, Homo erectus preset, and derived stats.
 */

export type BiologicalAxisId =
  | "metabolism"
  | "thermoregulation"
  | "cognition"
  | "endurance"
  | "strength"
  | "dexterity"
  | "sociality";

export type QuirkId =
  | "scavenger_gut"
  | "nocturnal_watch"
  | "aquatic_forager"
  | "heavy_sleeper";

export interface AxisDefinition {
  id: BiologicalAxisId;
  label: string;
  lowLabel: string;
  highLabel: string;
  description: string;
  /** Point cost per step (+1 costs +costPerStep, -1 refunds costPerStep). */
  costPerStep: number;
}

export interface QuirkDefinition {
  id: QuirkId;
  label: string;
  cost: number;
  description: string;
}

export interface SubspeciesGenome {
  name: string;
  axes: Record<BiologicalAxisId, number>; // -2 to +2
  quirks: QuirkId[];
  skinToneHex: string;
}

export interface DerivedSubspeciesStats {
  kcalDrainMult: number;
  comfortMinC: number;
  comfortMaxC: number;
  insightGainMult: number;
  moveSpeedTilesPerSec: number;
  carryCapacity: number;
  craftSpeedMult: number;
  huntBonus: number;
  rawFoodIllnessMult: number;
  nightPenaltyMult: number;
  restRecoveryMult: number;
  popGrowthMult: number;
}

export const AXIS_DEFINITIONS: readonly AxisDefinition[] = [
  {
    id: "metabolism",
    label: "Metabolism",
    lowLabel: "Thrifty",
    highLabel: "High-Burn",
    description: "Lower saves calories; higher boosts healing and work stamina.",
    costPerStep: 1,
  },
  {
    id: "thermoregulation",
    label: "Thermoregulation",
    lowLabel: "Heat-Adapted",
    highLabel: "Cold-Adapted",
    description: "Shifts comfort temperature band between savanna heat and arctic chill.",
    costPerStep: 0, // Pure trade-off axis: cold vs heat adaptation
  },
  {
    id: "cognition",
    label: "Cognition",
    lowLabel: "Pragmatic",
    highLabel: "Encephalized",
    description: "Faster Insight generation for tech unlocks, at higher calorie cost.",
    costPerStep: 2,
  },
  {
    id: "endurance",
    label: "Endurance",
    lowLabel: "Sprinter",
    highLabel: "Persistence Hunter",
    description: "Improves movement speed and long-range foraging/hunting efficiency.",
    costPerStep: 2,
  },
  {
    id: "strength",
    label: "Strength",
    lowLabel: "Gracile",
    highLabel: "Robust",
    description: "Increases carry capacity and predator defense, with higher calorie need.",
    costPerStep: 2,
  },
  {
    id: "dexterity",
    label: "Dexterity",
    lowLabel: "Clumsy",
    highLabel: "Nimble",
    description: "Speeds up flint knapping, shelter building, and tool durability.",
    costPerStep: 2,
  },
  {
    id: "sociality",
    label: "Sociality",
    lowLabel: "Solitary-Leaning",
    highLabel: "Tight-Knit Band",
    description: "Boosts cooperative hunting and band birth rate.",
    costPerStep: 1,
  },
] as const;

export const QUIRK_DEFINITIONS: readonly QuirkDefinition[] = [
  {
    id: "scavenger_gut",
    label: "Scavenger Gut",
    cost: 2,
    description: "60% lower illness risk when eating raw meat or scavenged carcasses.",
  },
  {
    id: "nocturnal_watch",
    label: "Nocturnal Watch",
    cost: 1,
    description: "Reduced work and vision penalty at night.",
  },
  {
    id: "aquatic_forager",
    label: "Aquatic Forager",
    cost: 1,
    description: "+25% food yield when foraging near rivers and waterholes.",
  },
  {
    id: "heavy_sleeper",
    label: "Heavy Sleeper",
    cost: -1,
    description: "Needs slightly more sleep, but recovers health 25% faster while resting.",
  },
] as const;

export const POINT_BUY_BUDGET = 2;

export function createHomoErectusPreset(): SubspeciesGenome {
  return {
    name: "Homo erectus",
    axes: {
      metabolism: 0,
      thermoregulation: -1, // Slightly warm-adapted baseline
      cognition: 0,
      endurance: 1, // Famous persistence runners
      strength: 0,
      dexterity: 0,
      sociality: 0,
    },
    quirks: [],
    skinToneHex: "#b07d56",
  };
}

export function calculatePointSpend(genome: SubspeciesGenome): number {
  let spent = 0;
  for (const def of AXIS_DEFINITIONS) {
    const val = Math.max(-2, Math.min(2, genome.axes[def.id] ?? 0));
    spent += val * def.costPerStep;
  }
  for (const qId of genome.quirks) {
    const def = QUIRK_DEFINITIONS.find((q) => q.id === qId);
    if (def) spent += def.cost;
  }
  return spent;
}

export function isGenomeValid(genome: SubspeciesGenome): boolean {
  if (!genome.name.trim()) return false;
  for (const def of AXIS_DEFINITIONS) {
    const val = genome.axes[def.id];
    if (val === undefined || val < -2 || val > 2 || !Number.isInteger(val)) return false;
  }
  return calculatePointSpend(genome) <= POINT_BUY_BUDGET;
}

export function deriveSubspeciesStats(genome: SubspeciesGenome): DerivedSubspeciesStats {
  const a = genome.axes;
  const has = (q: QuirkId) => genome.quirks.includes(q);

  const kcalDrainMult = Math.max(
    0.6,
    1 + a.metabolism * 0.14 + a.cognition * 0.08 + a.strength * 0.08
  );
  // Thermoregulation shifts the comfort window colder as axis increases
  const comfortShift = a.thermoregulation * -5;
  const comfortMinC = 14 + comfortShift;
  const comfortMaxC = 34 + comfortShift;

  return {
    kcalDrainMult,
    comfortMinC,
    comfortMaxC,
    insightGainMult: Math.max(0.5, 1 + a.cognition * 0.22),
    moveSpeedTilesPerSec: Math.max(1.2, 2.2 + a.endurance * 0.3),
    carryCapacity: Math.max(2, 4 + a.strength),
    craftSpeedMult: Math.max(0.5, 1 + a.dexterity * 0.2),
    huntBonus: 1 + a.endurance * 0.12 + a.strength * 0.12 + a.sociality * 0.1,
    rawFoodIllnessMult: has("scavenger_gut") ? 0.4 : 1.0,
    nightPenaltyMult: has("nocturnal_watch") ? 0.5 : 1.0,
    restRecoveryMult: has("heavy_sleeper") ? 1.25 : 1.0,
    popGrowthMult: Math.max(0.6, 1 + a.sociality * 0.15),
  };
}
