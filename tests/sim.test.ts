import { describe, expect, test } from "bun:test";
import {
  createHomoErectusPreset,
  calculatePointSpend,
  isGenomeValid,
  deriveSubspeciesStats,
  POINT_BUY_BUDGET,
} from "../src/sim/genome";
import { generateMap, MAP_PRESETS, validateMapData } from "../src/sim/mapgen";
import { Simulation } from "../src/sim/world";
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

describe("Headless Simulation Engine", () => {
  test("Runs 300 ticks (1 full day) cleanly with autonomous foraging and serialization", () => {
    const map = generateMap(MAP_PRESETS.olduvai_gorge!);
    const sim = new Simulation(map, createHomoErectusPreset());
    const startInsight = sim.insight;

    for (let i = 0; i < 300; i++) {
      sim.tick();
    }

    expect(sim.getDayNumber()).toBe(2);
    expect(sim.hominids.length).toBeGreaterThan(0);
    expect(sim.insight).toBeGreaterThanOrEqual(startInsight);

    // Tech unlock check
    sim.insight = 100;
    expect(canUnlockTech("acheulean_handaxes", sim.unlockedTechs, sim.insight)).toBe(true);
    expect(sim.unlockTech("acheulean_handaxes")).toBe(true);
    expect(sim.unlockedTechs.has("acheulean_handaxes")).toBe(true);

    // Round-trip save/load
    const saved = sim.serialize();
    const restored = Simulation.deserialize(saved);
    expect(restored.tickCount).toBe(sim.tickCount);
    expect(restored.hominids.length).toBe(sim.hominids.length);
    expect(restored.unlockedTechs.has("acheulean_handaxes")).toBe(true);
  });
});
