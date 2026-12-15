/**
 * Fixed Homo erectus era tech tree unlocked via activity-driven Insight points.
 */

export type TechId =
  | "oldowan_flakes"
  | "acheulean_handaxes"
  | "fire_harnessing"
  | "windbreaks"
  | "fire_hardened_spears"
  | "hide_scraping"
  | "stitched_furs"
  | "cooking"
  | "food_drying"
  | "huts_and_pits"
  | "persistence_hunting";

export interface TechNode {
  id: TechId;
  name: string;
  cost: number;
  prerequisites: TechId[];
  summary: string;
  unlocks: string[];
  capstone?: boolean;
  tier: number;
}

export const TECH_TREE: readonly TechNode[] = [
  {
    id: "oldowan_flakes",
    name: "Oldowan Flakes",
    cost: 0,
    prerequisites: [],
    summary: "Basic chipped stone flakes for butchering, stripping bark, and weaving grass cloaks.",
    unlocks: ["Knapping Spot", "Twig & Grass Lean-To", "Woven Grass Cloak", "Pebble Chopper"],
    tier: 0,
  },
  {
    id: "acheulean_handaxes",
    name: "Acheulean Handaxes",
    cost: 25,
    prerequisites: ["oldowan_flakes"],
    summary: "Bifacial teardrop handaxes: +40% gathering, butchering, and building speed.",
    unlocks: ["Acheulean Handaxe"],
    capstone: true,
    tier: 1,
  },
  {
    id: "fire_harnessing",
    name: "Fire Harnessing",
    cost: 25,
    prerequisites: ["oldowan_flakes"],
    summary: "Tend camp hearths with deadwood and twigs to ward off nocturnal predators and cold.",
    unlocks: ["Camp Hearth"],
    capstone: true,
    tier: 1,
  },
  {
    id: "windbreaks",
    name: "Woven Brush Shelters",
    cost: 20,
    prerequisites: ["oldowan_flakes"],
    summary: "Interlaced branches and woven grass shelters that hold warmth for a small family.",
    unlocks: ["Brush Shelter"],
    tier: 1,
  },
  {
    id: "fire_hardened_spears",
    name: "Fire-Hardened Spears",
    cost: 40,
    prerequisites: ["acheulean_handaxes", "fire_harnessing"],
    summary: "Sharpened, fire-hardened wooden spears for safer hunting and camp defense.",
    unlocks: ["Wooden Spear"],
    capstone: true,
    tier: 2,
  },
  {
    id: "hide_scraping",
    name: "Hide Scraping & Wraps",
    cost: 35,
    prerequisites: ["acheulean_handaxes"],
    summary: "Process animal hides into warm body wraps (+9°C insulation, rain shedding).",
    unlocks: ["Scraped Hide Wrap"],
    tier: 2,
  },
  {
    id: "stitched_furs",
    name: "Awls & Fitted Fur Parkas",
    cost: 45,
    prerequisites: ["hide_scraping"],
    summary: "Pierce and lace pelts into fitted fur parkas (+16°C insulation) for blizzards and arctic cold.",
    unlocks: ["Fitted Fur Parka"],
    tier: 3,
  },
  {
    id: "cooking",
    name: "Cooking & Hearth Craft",
    cost: 35,
    prerequisites: ["fire_harnessing"],
    summary: "Roasting meat and tubers boosts calories by +35% and eliminates raw-food illness.",
    unlocks: ["Cooked Food"],
    tier: 2,
  },
  {
    id: "food_drying",
    name: "Food Drying & Smoking",
    cost: 50,
    prerequisites: ["cooking"],
    summary: "Preserve surplus meat on drying racks to survive dry seasons and winters.",
    unlocks: ["Drying Rack", "Dried Meat"],
    capstone: true,
    tier: 3,
  },
  {
    id: "huts_and_pits",
    name: "Hide Tents & Food Pits",
    cost: 55,
    prerequisites: ["windbreaks", "hide_scraping"],
    summary: "Hide-draped frame tents for harsh climates plus earth food pits that triple shelf life.",
    unlocks: ["Hide Tent", "Food Pit"],
    capstone: true,
    tier: 3,
  },
  {
    id: "persistence_hunting",
    name: "Cooperative Persistence Hunting",
    cost: 60,
    prerequisites: ["fire_hardened_spears"],
    summary: "Coordinated band hunting doubles prey capture rate and cuts hunter injury risk.",
    unlocks: ["Group Hunt Bonus"],
    tier: 3,
  },
] as const;

export const CAPSTONE_TECHS: readonly TechId[] = TECH_TREE.filter((t) => t.capstone).map(
  (t) => t.id
);

export function canUnlockTech(
  techId: TechId,
  unlocked: ReadonlySet<TechId>,
  insight: number
): boolean {
  if (unlocked.has(techId)) return false;
  const node = TECH_TREE.find((t) => t.id === techId);
  if (!node) return false;
  if (insight < node.cost) return false;
  return node.prerequisites.every((req) => unlocked.has(req));
}
