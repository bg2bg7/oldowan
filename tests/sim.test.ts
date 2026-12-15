import { describe, expect, test } from "bun:test";
import {
  createHomoErectusPreset,
  calculatePointSpend,
  isGenomeValid,
  deriveSubspeciesStats,
  POINT_BUY_BUDGET,
} from "../src/sim/genome";
import { generateMap, MAP_PRESETS, ResourceType, validateMapData } from "../src/sim/mapgen";
import { Simulation, isBlueprintReady } from "../src/sim/world";
import { canUnlockTech } from "../src/sim/tech";

describe("Hominid Point-Buy Genome", () => {
  test("Homo erectus preset is valid and within point budget", () => {
    const preset = createHomoErectusPreset();
    expect(isGenomeValid(preset)).toBe(true);
    expect(calculatePointSpend(preset)).toBeLessThanOrEqual(POINT_BUY_BUDGET);
  });

  test("Cold-adapted thermoregulation shifts comfort temperature lower", () => {
    const warm = createHomoErectusPreset();
    warm.axes.thermoregulation = -2;
    const cold = createHomoErectusPreset();
    cold.axes.thermoregulation = 2;
    expect(deriveSubspeciesStats(cold).comfortMinC).toBeLessThan(
      deriveSubspeciesStats(warm).comfortMinC
    );
  });

  test("Overspending point budget is rejected", () => {
    const broken = createHomoErectusPreset();
    broken.axes.cognition = 2;
    broken.axes.strength = 2;
    broken.axes.dexterity = 2;
    expect(isGenomeValid(broken)).toBe(false);
  });
});

describe("Map Generator & Survival Profiles", () => {
  test("Seeded map generation is deterministic and marks Olduvai Gorge as tutorial", () => {
    const m1 = generateMap(MAP_PRESETS.olduvai_gorge!);
    const m2 = generateMap(MAP_PRESETS.olduvai_gorge!);
    expect(m1.terrain).toEqual(m2.terrain);
    expect(m1.resources).toEqual(m2.resources);
    expect(m1.isTutorial).toBe(true);
    expect(validateMapData(m1)).not.toBeNull();
  });

  test("Arctic solitaire preset has rival bands disabled", () => {
    const arctic = generateMap(MAP_PRESETS.arctic_solitaire!);
    expect(arctic.survival.rivalBands.enabled).toBe(false);
    expect(arctic.survival.rivalBands.count).toBe(0);
  });
});

describe("Tribal Simulation Engine", () => {
  test("Sex-based default DF jobs: males hunt, females forage, and toggles work", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset(), true, "patrilocal");

    const males = sim.hominids.filter((h) => h.sex === "male");
    const females = sim.hominids.filter((h) => h.sex === "female");
    expect(males.length).toBe(4);
    expect(females.length).toBe(4);

    for (const m of males) {
      expect(m.jobs.hunt).toBe(true);
      expect(m.jobs.forage).toBe(false);
    }
    for (const f of females) {
      expect(f.jobs.forage).toBe(true);
      expect(f.jobs.hunt).toBe(false);
    }

    const firstMale = males[0]!;
    expect(sim.toggleHominidJob(firstMale.id, "forage")).toBe(true);
    expect(firstMale.jobs.forage).toBe(true);
  });

  test("Blueprint-first construction gathers twigs & grass on demand and builds without felling trees", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset(), true, "patrilocal");
    const initialTreeCount = sim.map.resources.filter(
      (r) => r === ResourceType.TreeAcacia || r === ResourceType.TreePine
    ).length;

    // Place a Twig Lean-To on a walkable tile next to camp (0 upfront stockpile cost)
    const offsets: [number, number][] = [
      [-1, 0],
      [0, -1],
      [0, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
    ];
    let placed = false;
    for (const [ox, oy] of offsets) {
      if (sim.placeBuilding("lean_to", map.startX + ox, map.startY + oy)) {
        placed = true;
        break;
      }
    }
    expect(placed).toBe(true);
    const bp = sim.buildings.find((b) => b.type === "lean_to")!;
    expect(bp.built).toBe(false);
    expect(isBlueprintReady(bp)).toBe(false);

    // Run simulation until workers haul materials and build it
    for (let i = 0; i < 600; i++) {
      sim.tick();
      if (bp.built) break;
    }

    expect(bp.built).toBe(true);
    // Trees were NOT felled to build a twig lean-to!
    const afterTreeCount = sim.map.resources.filter(
      (r) => r === ResourceType.TreeAcacia || r === ResourceType.TreePine
    ).length;
    expect(afterTreeCount).toBe(initialTreeCount);
  });

  test("Berry bushes are renewable and never vanish when depleted", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset(), true, "patrilocal");
    const bushIdx = sim.map.resources.findIndex((r) => r === ResourceType.BerryBush);
    expect(bushIdx).toBeGreaterThanOrEqual(0);
    sim.map.resourceAmounts[bushIdx] = 0;

    // Run ticks; bush remains ResourceType.BerryBush and regrows
    for (let i = 0; i < 1200; i++) {
      sim.tick();
    }
    expect(sim.map.resources[bushIdx]).toBe(ResourceType.BerryBush);
  });

  test("8-way smoothed pathfinding produces shorter straight paths across open terrain", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset(), true, "patrilocal");
    // Find two walkable tiles separated diagonally around camp
    const path = sim.findPath(map.startX, map.startY, map.startX + 3, map.startY + 3);
    expect(path.length).toBeGreaterThan(0);
    // Smoothed diagonal path should have far fewer waypoints than 6 cardinal steps
    expect(path.length).toBeLessThanOrEqual(3);
  });

  test("Kinship tracking, matrilocality/patrilocality, and v2 serialization round-trip", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset(), true, "matrilocal");
    expect(sim.residenceRule).toBe("matrilocal");

    // Verify founding couples are paired and non-kin
    const paired = sim.hominids.filter((h) => h.partnerId !== null);
    expect(paired.length).toBeGreaterThanOrEqual(4);
    const a = paired[0]!;
    const b = sim.getHominidById(a.partnerId)!;
    expect(sim.areCloseKin(a, b)).toBe(false);

    for (let i = 0; i < 300; i++) {
      sim.tick();
    }

    expect(sim.getDayNumber()).toBe(2);
    expect(sim.hominids.length).toBeGreaterThan(0);

    sim.insight = 100;
    expect(canUnlockTech("acheulean_handaxes", sim.unlockedTechs, sim.insight)).toBe(true);
    expect(sim.unlockTech("acheulean_handaxes")).toBe(true);

    const saved = sim.serialize();
    expect(saved.version).toBe(2);
    const restored = Simulation.deserialize(saved);
    expect(restored.tickCount).toBe(sim.tickCount);
    expect(restored.residenceRule).toBe("matrilocal");
    expect(restored.weather).toBe(sim.weather);
    expect(restored.hominids.length).toBe(sim.hominids.length);
    expect(restored.unlockedTechs.has("acheulean_handaxes")).toBe(true);
  });

  test("Weather shifts ambient temperature and progresses over time", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset(), true, "patrilocal");
    sim.weather = "clear";
    const clearTemp = sim.getAmbientTempC();
    sim.weather = "storm";
    const stormTemp = sim.getAmbientTempC();
    sim.weather = "heatwave";
    const heatTemp = sim.getAmbientTempC();

    expect(stormTemp).toBeLessThan(clearTemp);
    expect(heatTemp).toBeGreaterThan(clearTemp);

    // Ensure weather timer transitions cleanly without errors
    const seen = new Set<string>([sim.weather]);
    for (let i = 0; i < 600; i++) {
      sim.tick();
      seen.add(sim.weather);
    }
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  test("Band members craft Woven Grass Cloaks on demand without stockpiling grass", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset(), true, "patrilocal");
    expect(sim.hominids.every((h) => h.clothing === "none")).toBe(true);

    for (let i = 0; i < 400; i++) {
      sim.tick();
    }

    const clothed = sim.hominids.filter((h) => h.clothing !== "none").length;
    expect(clothed).toBeGreaterThan(0);
  });
});
