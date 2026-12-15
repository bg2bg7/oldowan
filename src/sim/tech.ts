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
    summary: "Basic chipped stone flakes for butchering and cutting branches.",
    unlocks: ["Knapping Spot", "Pebble Chopper"],
    tier: 0,
  },
  {
    id: "acheulean_handaxes",
    name: "Acheulean Handaxes",
    cost: 25,
    prerequisites: ["oldowan_flakes"],
    summary: "Bifacial teardrop handaxes: +40% woodcutting, butchering, and gathering speed.",
    unlocks: ["Acheulean Handaxe"],
    capstone: true,
    tier: 1,
  },
  {
    id: "fire_harnessing",
    name: "Fire Harnessing",
    cost: 25,
    prerequisites: ["oldowan_flakes"],
    summary: "Tend camp hearths to ward off nocturnal predators and survive cold nights.",
    unlocks: ["Camp Hearth"],
    capstone: true,
    tier: 1,
  },
  {
    id: "windbreaks",
    name: "Windbreaks & Lean-Tos",
    cost: 20,
    prerequisites: ["oldowan_flakes"],
    summary: "Simple branch-and-brush shelters that cut warmth loss during rest.",
    unlocks: ["Windbreak"],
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
    summary: "Process animal hides into warm body wraps for cold nights and highlands.",
    unlocks: ["Hide Wrap"],
    tier: 2,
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
    name: "Huts & Storage Pits",
    cost: 55,
    prerequisites: ["windbreaks", "hide_scraping"],
    summary: "Domed branch-and-hide huts plus earth storage pits that triple food shelf life.",
    unlocks: ["Domed Hut", "Storage Pit"],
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
