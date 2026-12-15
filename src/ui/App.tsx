import { useEffect, useRef, useState } from "preact/hooks";
import {
  AXIS_DEFINITIONS,
  QUIRK_DEFINITIONS,
  POINT_BUY_BUDGET,
  SubspeciesGenome,
  BiologicalAxisId,
  QuirkId,
  createHomoErectusPreset,
  calculatePointSpend,
  isGenomeValid,
  deriveSubspeciesStats,
} from "../sim/genome";
import {
  MAP_PRESETS,
  MapData,
  MapGenParams,
  TerrainType,
  ResourceType,
  generateMap,
  validateMapData,
} from "../sim/mapgen";
import {
  Simulation,
  TICKS_PER_SEC,
  BUILDING_DEFS,
  CLOTHING_DEFS,
  WEATHER_DEFS,
  WeatherType,
  BuildingType,
  JOB_TYPES,
  JOB_LABELS,
  JobType,
  MaterialType,
  ResidenceRule,
  SerializedSimulation,
  isBlueprintReady,
  defaultJobsFor,
} from "../sim/world";
import { TECH_TREE, CAPSTONE_TECHS, canUnlockTech } from "../sim/tech";
import { SpriteStore } from "../render/sprites";
import { Camera, renderMapWorld, renderMinimap, screenToTile } from "../render/renderer";
import { saveAutosave, loadAutosave, downloadJson, pickJsonFile } from "../storage";

type Screen = "setup" | "game" | "editor";
type ActiveTool =
  | { kind: "select" }
  | { kind: "build"; building: BuildingType };

type Selection =
  | { kind: "none" }
  | { kind: "hominid"; id: number }
  | { kind: "building"; id: number }
  | { kind: "tile"; x: number; y: number };

type EditorBrush =
  | { kind: "terrain"; value: TerrainType; label: string }
  | { kind: "resource"; value: ResourceType; label: string }
  | { kind: "start"; label: string };

const EDITOR_BRUSHES: EditorBrush[] = [
  { kind: "terrain", value: TerrainType.Savanna, label: "Savanna" },
  { kind: "terrain", value: TerrainType.Grass, label: "Grass" },
  { kind: "terrain", value: TerrainType.Woodland, label: "Woodland" },
  { kind: "terrain", value: TerrainType.Mud, label: "Mud" },
  { kind: "terrain", value: TerrainType.Rock, label: "Rock" },
  { kind: "terrain", value: TerrainType.WaterShallow, label: "Shallows" },
  { kind: "terrain", value: TerrainType.WaterDeep, label: "Deep Water" },
  { kind: "terrain", value: TerrainType.Snow, label: "Snow/Arctic" },
  { kind: "resource", value: ResourceType.TreeAcacia, label: "Acacia Tree" },
  { kind: "resource", value: ResourceType.TreePine, label: "Pine Tree" },
  { kind: "resource", value: ResourceType.BerryBush, label: "Berry Bush" },
  { kind: "resource", value: ResourceType.Flint, label: "Flint Outcrop" },
  { kind: "resource", value: ResourceType.None, label: "Clear Prop" },
  { kind: "start", label: "Camp Start" },
];

const MAT_LABELS: Record<MaterialType, string> = {
  twigs: "twigs",
  grass: "grass",
  flint: "flint",
  hide: "hide",
};

const WEATHER_ICON: Record<WeatherType, string> = {
  clear: "☀️",
  overcast: "☁️",
  rain: "🌧️",
  storm: "⛈️",
  snow: "❄️",
  blizzard: "🌨️",
  heatwave: "🔥",
};

export function App({ sprites }: { sprites: SpriteStore }) {
  const [screen, setScreen] = useState<Screen>("setup");
  const [genome, setGenome] = useState<SubspeciesGenome>(() => createHomoErectusPreset());
  const [residenceRule, setResidenceRule] = useState<ResidenceRule>("patrilocal");
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>("olduvai_gorge");
  const [customMap, setCustomMap] = useState<MapData | null>(null);
  const [hasAutosave, setHasAutosave] = useState(false);

  // Simulation state refs for 60fps loop
  const simRef = useRef<Simulation | null>(null);
  const camRef = useRef<Camera>({ x: 32, y: 32, zoom: 1.35 });
  const speedRef = useRef<number>(1);
  const [speed, setSpeed] = useState<number>(1);
  const [, setHudTick] = useState(0);

  // Game HUD UI state
  const [activeTool, setActiveTool] = useState<ActiveTool>({ kind: "select" });
  const [buildMenuOpen, setBuildMenuOpen] = useState(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const [selection, setSelection] = useState<Selection>({ kind: "none" });
  const [modal, setModal] = useState<"none" | "tech" | "jobs" | "families">("none");

  // Map Editor state
  const [editorParams, setEditorParams] = useState<MapGenParams>(() =>
    structuredClone(MAP_PRESETS.olduvai_gorge!)
  );
  const editorMapRef = useRef<MapData>(generateMap(MAP_PRESETS.olduvai_gorge!));
  const [editorBrush, setEditorBrush] = useState<EditorBrush>(EDITOR_BRUSHES[0]!);
  const [brushRadius, setBrushRadius] = useState<number>(1);
  const [, setEditorVersion] = useState(0);

  // Canvas refs
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverTileRef = useRef<[number, number] | null>(null);
  const draggingCamRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const paintingEditorRef = useRef(false);

  useEffect(() => {
    loadAutosave().then((saved) => setHasAutosave(Boolean(saved && saved.version === 2)));
  }, []);

  // Start a new simulation
  const launchGame = (mapData: MapData) => {
    const sim = new Simulation(mapData, genome, true, residenceRule);
    simRef.current = sim;
    camRef.current = { x: mapData.startX, y: mapData.startY, zoom: 1.4 };
    speedRef.current = 1;
    setSpeed(1);
    setSelection(sim.hominids[0] ? { kind: "hominid", id: sim.hominids[0].id } : { kind: "none" });
    setActiveTool({ kind: "select" });
    setBuildMenuOpen(false);
    setModal("none");
    setScreen("game");
  };

  const resumeAutosave = async () => {
    const saved = await loadAutosave();
    if (!saved || saved.version !== 2) return;
    const sim = Simulation.deserialize(saved);
    simRef.current = sim;
    camRef.current = { x: sim.map.startX, y: sim.map.startY, zoom: 1.4 };
    speedRef.current = 1;
    setSpeed(1);
    setSelection({ kind: "none" });
    setScreen("game");
  };

  const focusHominid = (id: number) => {
    const sim = simRef.current;
    if (!sim) return;
    const h = sim.hominids.find((m) => m.id === id);
    if (!h) return;
    setSelection({ kind: "hominid", id });
    camRef.current.x = h.x;
    camRef.current.y = h.y;
  };

  // Main animation & fixed-timestep simulation loop
  useEffect(() => {
    if (screen !== "game" && screen !== "editor") return;

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let hudTimer = 0;
    let autosaveTimer = 0;
    const keys = new Set<string>();

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      keys.add(e.key.toLowerCase());
      if (e.key === " " && screen === "game") {
        e.preventDefault();
        const next = speedRef.current === 0 ? 1 : 0;
        speedRef.current = next;
        setSpeed(next);
      }
      if (e.key === "Escape") {
        setActiveTool({ kind: "select" });
        setBuildMenuOpen(false);
        setModal("none");
      }
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      // Keyboard camera pan (WASD / Arrows)
      const panSpeed = (14 / camRef.current.zoom) * dt;
      if (keys.has("w") || keys.has("arrowup")) camRef.current.y -= panSpeed;
      if (keys.has("s") || keys.has("arrowdown")) camRef.current.y += panSpeed;
      if (keys.has("a") || keys.has("arrowleft")) camRef.current.x -= panSpeed;
      if (keys.has("d") || keys.has("arrowright")) camRef.current.x += panSpeed;

      const activeMap = screen === "game" ? simRef.current?.map : editorMapRef.current;
      if (activeMap) {
        camRef.current.x = Math.max(0, Math.min(activeMap.width, camRef.current.x));
        camRef.current.y = Math.max(0, Math.min(activeMap.height, camRef.current.y));
      }

      // Fixed-timestep simulation ticks
      let alpha = 0;
      if (screen === "game" && simRef.current) {
        const sim = simRef.current;
        const stepSec = 1 / TICKS_PER_SEC;
        if (speedRef.current > 0) {
          accumulator += dt * speedRef.current;
          let steps = 0;
          while (accumulator >= stepSec && steps < 8) {
            sim.tick();
            accumulator -= stepSec;
            steps++;
          }
        }
        alpha = Math.min(1, accumulator / stepSec);

        hudTimer += dt;
        if (hudTimer >= 0.2) {
          hudTimer = 0;
          setHudTick((t) => t + 1);
        }

        autosaveTimer += dt;
        if (autosaveTimer >= 15) {
          autosaveTimer = 0;
          void saveAutosave(sim.serialize());
        }
      }

      // Render main viewport
      const canvas = mainCanvasRef.current;
      if (canvas && activeMap) {
        const rect = canvas.getBoundingClientRect();
        if (canvas.width !== Math.floor(rect.width) || canvas.height !== Math.floor(rect.height)) {
          canvas.width = Math.max(1, Math.floor(rect.width));
          canvas.height = Math.max(1, Math.floor(rect.height));
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const selHId = selection.kind === "hominid" ? selection.id : null;
          const selBId = selection.kind === "building" ? selection.id : null;
          renderMapWorld(
            ctx,
            sprites,
            activeMap,
            camRef.current,
            screen === "game" ? simRef.current : null,
            alpha,
            selHId,
            selBId,
            hoverTileRef.current,
            screen === "editor" ? brushRadius : 1
          );
        }

        // Render minimap
        const mini = minimapCanvasRef.current;
        if (mini) {
          const mctx = mini.getContext("2d");
          if (mctx) {
            renderMinimap(
              mctx,
              activeMap,
              camRef.current,
              canvas.width,
              canvas.height,
              screen === "game" ? simRef.current : null
            );
          }
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [screen, sprites, activeTool, selection, brushRadius, showMinimap]);

  // Apply brush in Map Editor
  const applyEditorBrush = (tx: number, ty: number) => {
    const map = editorMapRef.current;
    if (editorBrush.kind === "start") {
      if (tx >= 2 && ty >= 2 && tx < map.width - 2 && ty < map.height - 2) {
        map.startX = tx;
        map.startY = ty;
        setEditorVersion((v) => v + 1);
      }
      return;
    }

    const r = brushRadius - 1;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r + 0.5) continue;
        const x = tx + dx;
        const y = ty + dy;
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        const idx = y * map.width + x;
        if (editorBrush.kind === "terrain") {
          map.terrain[idx] = editorBrush.value;
          if (
            editorBrush.value === TerrainType.WaterDeep ||
            editorBrush.value === TerrainType.WaterShallow
          ) {
            map.resources[idx] = ResourceType.None;
            map.resourceAmounts[idx] = 0;
          }
        } else if (editorBrush.kind === "resource") {
          map.resources[idx] = editorBrush.value;
          map.resourceAmounts[idx] = editorBrush.value === ResourceType.None ? 0 : 36;
        }
      }
    }
  };

  // Viewport pointer handlers
  const handleCanvasPointerDown = (e: PointerEvent) => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // Right-click or middle-click drags camera
    if (e.button === 1 || e.button === 2) {
      draggingCamRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
      return;
    }

    const [tx, ty] = screenToTile(sx, sy, canvas.width, canvas.height, camRef.current);

    if (screen === "editor") {
      paintingEditorRef.current = true;
      applyEditorBrush(tx, ty);
      return;
    }

    const sim = simRef.current;
    if (!sim) return;

    if (activeTool.kind === "build") {
      if (sim.placeBuilding(activeTool.building, tx, ty)) {
        const placed = sim.buildings[sim.buildings.length - 1];
        if (placed) setSelection({ kind: "building", id: placed.id });
      }
      setHudTick((t) => t + 1);
      return;
    }

    // 1. Try selecting nearest hominid within 1.25 tiles
    let closestId: number | null = null;
    let bestDist = 1.25;
    for (const h of sim.hominids) {
      const d = Math.hypot(h.x - tx, h.y - ty);
      if (d < bestDist) {
        bestDist = d;
        closestId = h.id;
      }
    }
    if (closestId !== null) {
      setSelection({ kind: "hominid", id: closestId });
      return;
    }

    // 2. Try selecting a building or blueprint on that tile
    const bldg = sim.buildings.find((b) => b.x === tx && b.y === ty);
    if (bldg) {
      setSelection({ kind: "building", id: bldg.id });
      return;
    }

    // 3. Otherwise inspect the resource/terrain tile
    if (tx >= 0 && ty >= 0 && tx < sim.map.width && ty < sim.map.height) {
      setSelection({ kind: "tile", x: tx, y: ty });
    } else {
      setSelection({ kind: "none" });
    }
  };

  const handleCanvasPointerMove = (e: PointerEvent) => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    if (draggingCamRef.current.active) {
      const dx = e.clientX - draggingCamRef.current.lastX;
      const dy = e.clientY - draggingCamRef.current.lastY;
      draggingCamRef.current.lastX = e.clientX;
      draggingCamRef.current.lastY = e.clientY;
      const tilePx = 32 * camRef.current.zoom;
      camRef.current.x -= dx / tilePx;
      camRef.current.y -= dy / tilePx;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const [tx, ty] = screenToTile(
      e.clientX - rect.left,
      e.clientY - rect.top,
      canvas.width,
      canvas.height,
      camRef.current
    );
    hoverTileRef.current = [tx, ty];
    if (screen === "editor" && paintingEditorRef.current) {
      applyEditorBrush(tx, ty);
    }
  };

  const handleCanvasPointerUp = () => {
    draggingCamRef.current.active = false;
    paintingEditorRef.current = false;
  };

  const handleCanvasWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    camRef.current.zoom = Math.max(0.5, Math.min(3.0, camRef.current.zoom * factor));
  };

  const handleMinimapClick = (e: MouseEvent) => {
    const mini = minimapCanvasRef.current;
    const activeMap = screen === "game" ? simRef.current?.map : editorMapRef.current;
    if (!mini || !activeMap) return;
    const rect = mini.getBoundingClientRect();
    const fx = (e.clientX - rect.left) / rect.width;
    const fy = (e.clientY - rect.top) / rect.height;
    camRef.current.x = fx * activeMap.width;
    camRef.current.y = fy * activeMap.height;
  };

  // --- SCREEN 1: SETUP & POINT-BUY ---
  if (screen === "setup") {
    const spent = calculatePointSpend(genome);
    const remaining = POINT_BUY_BUDGET - spent;
    const valid = isGenomeValid(genome);
    const derived = deriveSubspeciesStats(genome);

    const setAxis = (id: BiologicalAxisId, delta: number) => {
      const next = Math.max(-2, Math.min(2, (genome.axes[id] ?? 0) + delta));
      setGenome({ ...genome, axes: { ...genome.axes, [id]: next } });
    };

    const toggleQuirk = (id: QuirkId) => {
      const has = genome.quirks.includes(id);
      setGenome({
        ...genome,
        quirks: has ? genome.quirks.filter((q) => q !== id) : [...genome.quirks, id],
      });
    };

    return (
      <div class="setup-shell">
        <header class="setup-header">
          <div>
            <h1>OLDOWAN</h1>
            <p class="subtitle">
              Prehistoric Tribal Simulation · <em>Homo erectus</em> Era · AGPLv3
            </p>
          </div>
          <div class="header-actions">
            {hasAutosave && (
              <button class="btn primary" onClick={resumeAutosave}>
                Resume Auto-Save
              </button>
            )}
            <button
              class="btn"
              onClick={() => {
                editorMapRef.current = generateMap(editorParams);
                camRef.current = {
                  x: editorMapRef.current.startX,
                  y: editorMapRef.current.startY,
                  zoom: 1.0,
                };
                setScreen("editor");
              }}
            >
              Open Map Editor
            </button>
          </div>
        </header>

        <div class="setup-grid">
          {/* Left: Point-Buy Subspecies Builder */}
          <section class="panel">
            <div class="panel-head">
              <h2>1. Hominid Subspecies Point-Buy</h2>
              <span class={`badge ${remaining < 0 ? "danger" : "ok"}`}>
                Points Left: {remaining} / {POINT_BUY_BUDGET}
              </span>
            </div>

            <div class="row gap">
              <label class="field grow">
                <span>Subspecies Name</span>
                <input
                  type="text"
                  value={genome.name}
                  onInput={(e) =>
                    setGenome({ ...genome, name: (e.target as HTMLInputElement).value })
                  }
                />
              </label>
              <button
                class="btn small"
                style="align-self: flex-end"
                onClick={() => setGenome(createHomoErectusPreset())}
              >
                Reset H. erectus
              </button>
            </div>

            <div class="axes-list">
              {AXIS_DEFINITIONS.map((ax) => {
                const val = genome.axes[ax.id] ?? 0;
                return (
                  <div class="axis-row" key={ax.id}>
                    <div class="axis-info">
                      <strong>{ax.label}</strong>
                      <span class="muted">
                        {ax.lowLabel} ↔ {ax.highLabel} ({ax.costPerStep === 0 ? "Trade-off" : `${ax.costPerStep} pt/step`})
                      </span>
                    </div>
                    <div class="stepper">
                      <button class="btn tiny" onClick={() => setAxis(ax.id, -1)} disabled={val <= -2}>
                        −
                      </button>
                      <span class="step-val">{val > 0 ? `+${val}` : val}</span>
                      <button class="btn tiny" onClick={() => setAxis(ax.id, 1)} disabled={val >= 2}>
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <h3>Optional Quirks</h3>
            <div class="quirks-grid">
              {QUIRK_DEFINITIONS.map((q) => {
                const active = genome.quirks.includes(q.id);
                return (
                  <button
                    key={q.id}
                    class={`quirk-card ${active ? "active" : ""}`}
                    onClick={() => toggleQuirk(q.id)}
                  >
                    <div class="quirk-top">
                      <strong>{q.label}</strong>
                      <span>{q.cost > 0 ? `+${q.cost} pt` : `${q.cost} pt`}</span>
                    </div>
                    <p>{q.description}</p>
                  </button>
                );
              })}
            </div>

            <div class="derived-strip">
              <span>Comfort: {derived.comfortMinC}–{derived.comfortMaxC}°C</span>
              <span>Kcal Burn: {(derived.kcalDrainMult * 100).toFixed(0)}%</span>
              <span>Insight: {(derived.insightGainMult * 100).toFixed(0)}%</span>
              <span>Speed: {derived.moveSpeedTilesPerSec.toFixed(1)} t/s</span>
              <span>Carry: {derived.carryCapacity}</span>
            </div>
          </section>

          {/* Right: Residence Rule, Map Selection & Launch */}
          <section class="panel">
            <div class="panel-head">
              <h2>2. Kinship Custom & Environment</h2>
            </div>

            <h3>Band Residence & Exogamy</h3>
            <div class="quirks-grid" style="margin-bottom: 12px">
              <button
                class={`quirk-card ${residenceRule === "patrilocal" ? "active" : ""}`}
                onClick={() => setResidenceRule("patrilocal")}
              >
                <div class="quirk-top">
                  <strong>Patrilocal</strong>
                  <span>♂ Stay</span>
                </div>
                <p>Sons remain with the natal band; daughters disperse at adulthood and unrelated females join from outside bands.</p>
              </button>
              <button
                class={`quirk-card ${residenceRule === "matrilocal" ? "active" : ""}`}
                onClick={() => setResidenceRule("matrilocal")}
              >
                <div class="quirk-top">
                  <strong>Matrilocal</strong>
                  <span>♀ Stay</span>
                </div>
                <p>Daughters remain with the natal band; sons disperse at adulthood and unrelated males join from outside bands.</p>
              </button>
            </div>

            <h3>Environment & Survival Profile</h3>
            <div class="preset-list">
              {Object.entries(MAP_PRESETS).map(([key, preset]) => (
                <div
                  key={key}
                  class={`preset-card ${!customMap && selectedPresetKey === key ? "active" : ""}`}
                  onClick={() => {
                    setCustomMap(null);
                    setSelectedPresetKey(key);
                  }}
                >
                  <div class="preset-top">
                    <strong>{preset.name}</strong>
                    <span class="tag">{preset.biome.toUpperCase()}</span>
                  </div>
                  <p class="muted">
                    {preset.width}×{preset.height} · Base {preset.survival.baseTempC}°C (±
                    {preset.survival.seasonalSwingC}°C) · Predators{" "}
                    {Math.round(preset.survival.predatorIntensity * 100)}%
                  </p>
                </div>
              ))}
            </div>

            <div class="row gap" style="margin-top: 12px">
              <button
                class="btn"
                onClick={async () => {
                  const raw = await pickJsonFile<unknown>();
                  const validMap = validateMapData(raw);
                  if (validMap) setCustomMap(validMap);
                  else alert("Invalid map JSON file.");
                }}
              >
                Import Custom Map (.json)
              </button>
              <button
                class="btn"
                onClick={async () => {
                  const raw = await pickJsonFile<SerializedSimulation>();
                  if (raw && raw.version === 2) {
                    const sim = Simulation.deserialize(raw);
                    simRef.current = sim;
                    camRef.current = { x: sim.map.startX, y: sim.map.startY, zoom: 1.4 };
                    setSelection({ kind: "none" });
                    setScreen("game");
                  } else {
                    alert("Incompatible or invalid save file (requires v2 save).");
                  }
                }}
              >
                Import Save (.json)
              </button>
            </div>

            {customMap && (
              <div class="notice">
                Loaded custom map: <strong>{customMap.name}</strong> ({customMap.width}×
                {customMap.height})
              </div>
            )}

            <div class="launch-box">
              <button
                class="btn primary large"
                disabled={!valid}
                onClick={() => {
                  const map = customMap ?? generateMap(MAP_PRESETS[selectedPresetKey]!);
                  launchGame(map);
                }}
              >
                {valid ? `Begin Era as ${genome.name}` : "Fix Point Budget to Start"}
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // --- SCREEN 2: MAP EDITOR ---
  if (screen === "editor") {
    const map = editorMapRef.current;
    return (
      <div class="viewport-shell">
        <div class="top-bar">
          <strong>MAP EDITOR — {map.name}</strong>
          <div class="row gap">
            <button
              class="btn small"
              onClick={() => {
                const next = { ...editorParams, seed: Math.floor(Math.random() * 999999) };
                setEditorParams(next);
                editorMapRef.current = generateMap(next);
                camRef.current = {
                  x: editorMapRef.current.startX,
                  y: editorMapRef.current.startY,
                  zoom: 1.0,
                };
                setEditorVersion((v) => v + 1);
              }}
            >
              Randomize Seed
            </button>
            <button
              class="btn small"
              onClick={() => downloadJson(`${map.name.toLowerCase().replace(/\s+/g, "_")}.map.json`, map)}
            >
              Export JSON
            </button>
            <button
              class="btn small"
              onClick={async () => {
                const raw = await pickJsonFile<unknown>();
                const valid = validateMapData(raw);
                if (valid) {
                  editorMapRef.current = valid;
                  camRef.current = { x: valid.startX, y: valid.startY, zoom: 1.0 };
                  setEditorVersion((v) => v + 1);
                }
              }}
            >
              Import JSON
            </button>
            <button class="btn primary small" onClick={() => launchGame(structuredClone(map))}>
              Playtest Map
            </button>
            <button class="btn small" onClick={() => setScreen("setup")}>
              Back
            </button>
          </div>
        </div>

        <div class="editor-body">
          <aside class="editor-sidebar">
            <h3>Procedural Generator</h3>
            <label class="field">
              <span>Map Name</span>
              <input
                type="text"
                value={editorParams.name}
                onInput={(e) => {
                  const name = (e.target as HTMLInputElement).value;
                  setEditorParams({ ...editorParams, name });
                  editorMapRef.current.name = name;
                }}
              />
            </label>
            <label class="field">
              <span>Biome Preset</span>
              <select
                value={editorParams.biome}
                onChange={(e) => {
                  const biome = (e.target as HTMLSelectElement).value as MapGenParams["biome"];
                  const base =
                    biome === "arctic"
                      ? MAP_PRESETS.arctic_solitaire!
                      : biome === "highland"
                      ? MAP_PRESETS.highland_woodland!
                      : MAP_PRESETS.olduvai_gorge!;
                  const next = { ...structuredClone(base), seed: editorParams.seed };
                  setEditorParams(next);
                  editorMapRef.current = generateMap(next);
                  setEditorVersion((v) => v + 1);
                }}
              >
                <option value="savanna">Savanna</option>
                <option value="highland">Highland Woodland</option>
                <option value="arctic">Arctic (Solitaire)</option>
              </select>
            </label>
            <label class="field">
              <span>Base Temp: {editorParams.survival.baseTempC}°C</span>
              <input
                type="range"
                min="-15"
                max="34"
                value={editorParams.survival.baseTempC}
                onInput={(e) => {
                  const val = Number((e.target as HTMLInputElement).value);
                  const next = {
                    ...editorParams,
                    survival: { ...editorParams.survival, baseTempC: val },
                  };
                  setEditorParams(next);
                  editorMapRef.current.survival.baseTempC = val;
                }}
              />
            </label>
            <label class="field">
              <span>Predators: {Math.round(editorParams.survival.predatorIntensity * 100)}%</span>
              <input
                type="range"
                min="0"
                max="100"
                value={Math.round(editorParams.survival.predatorIntensity * 100)}
                onInput={(e) => {
                  const val = Number((e.target as HTMLInputElement).value) / 100;
                  const next = {
                    ...editorParams,
                    survival: { ...editorParams.survival, predatorIntensity: val },
                  };
                  setEditorParams(next);
                  editorMapRef.current.survival.predatorIntensity = val;
                }}
              />
            </label>

            <h3>Brush (Radius: {brushRadius})</h3>
            <input
              type="range"
              min="1"
              max="5"
              value={brushRadius}
              onInput={(e) => setBrushRadius(Number((e.target as HTMLInputElement).value))}
            />
            <div class="brush-grid">
              {EDITOR_BRUSHES.map((b) => (
                <button
                  key={b.label}
                  class={`btn tiny ${editorBrush.label === b.label ? "primary" : ""}`}
                  onClick={() => setEditorBrush(b)}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <p class="muted" style="font-size: 11px; margin-top: 8px">
              Left-drag: paint · Right-drag / WASD: pan · Wheel: zoom
            </p>
          </aside>

          <div class="canvas-wrap">
            <canvas
              ref={mainCanvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onWheel={handleCanvasWheel}
              onContextMenu={(e) => e.preventDefault()}
            />
          </div>
        </div>
      </div>
    );
  }

  // --- SCREEN 3: RIMWORLD-STYLE TRIBAL HUD ---
  const sim = simRef.current!;
  const demo = sim.getDemographics();
  const capstonesDone = CAPSTONE_TECHS.filter((t) => sim.unlockedTechs.has(t)).length;

  const selectedHominid =
    selection.kind === "hominid"
      ? sim.hominids.find((h) => h.id === selection.id) ?? null
      : null;
  const selectedBuilding =
    selection.kind === "building"
      ? sim.buildings.find((b) => b.id === selection.id) ?? null
      : null;

  return (
    <div class="viewport-shell">
      {/* Slim Top Food, Demographics & Clock Bar */}
      <header class="top-bar">
        <div class="res-strip">
          <span
            title={`Raw: ${Math.floor(sim.stockpile.rawFood)} · Cooked: ${Math.floor(
              sim.stockpile.cookedFood
            )} · Dried: ${Math.floor(sim.stockpile.driedMeat)}`}
          >
            🍖 {sim.getTotalFood()}
            <span class="muted" style="font-size: 11px; margin-left: 4px">
              ({Math.floor(sim.stockpile.rawFood)}r / {Math.floor(sim.stockpile.cookedFood)}c
              {sim.stockpile.driedMeat > 0 ? ` / ${Math.floor(sim.stockpile.driedMeat)}d` : ""})
            </span>
          </span>
          <span title="Adult Males / Adult Females / Children">
            👥 {sim.hominids.length}{" "}
            <span class="muted" style="font-size: 11px">
              (♂{demo.adultMales} ♀{demo.adultFemales}
              {demo.children > 0 ? ` · ${demo.children}c` : ""})
            </span>
          </span>
          <span title="Shelter Capacity">⛺ {sim.getTotalShelterCapacity()}</span>
          <span title="Activity Insight for Tech">✨ {Math.floor(sim.insight)}</span>
          <span class="tag" title="Band Residence Custom">
            {sim.residenceRule}
          </span>
        </div>

        <div class="clock-strip">
          <span title={`Weather: ${WEATHER_DEFS[sim.weather].label} (${WEATHER_DEFS[sim.weather].tempDeltaC >= 0 ? "+" : ""}${WEATHER_DEFS[sim.weather].tempDeltaC}°C)`}>
            Day {sim.getDayNumber()} · {sim.getSeasonName()} · {WEATHER_ICON[sim.weather]}{" "}
            {WEATHER_DEFS[sim.weather].label} · {sim.getAmbientTempC()}°C
          </span>
          <div class="speed-group">
            {[0, 1, 2, 4].map((sp) => (
              <button
                key={sp}
                class={`btn tiny ${speed === sp ? "primary" : ""}`}
                onClick={() => {
                  speedRef.current = sp;
                  setSpeed(sp);
                }}
              >
                {sp === 0 ? "❚❚" : `${sp}×`}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* RimWorld-style Top Band Member Strip */}
      <div class="band-strip">
        {sim.hominids.map((h) => {
          const isSel = selection.kind === "hominid" && selection.id === h.id;
          return (
            <button
              key={h.id}
              class={`band-pill ${isSel ? "active" : ""} ${h.lifeStage === "child" ? "child" : ""}`}
              onClick={() => focusHominid(h.id)}
            >
              <div class="band-pill-top">
                <span>
                  {h.name} {h.sex === "male" ? "♂" : "♀"}
                </span>
                <span class="muted" style="font-size: 10px">
                  {h.lifeStage === "child" ? `${Math.floor(h.ageYears)}y` : h.tool !== "none" ? (h.tool === "spear" ? "🔱" : "🪓") : ""}
                </span>
              </div>
              <div class="band-pill-task">{h.taskLabel}</div>
              <div class="mini-bars">
                <div class="mini-bar-track">
                  <div class="mini-bar-fill" style={{ width: `${h.health}%`, background: "#5cb85c" }} />
                </div>
                <div class="mini-bar-track">
                  <div class="mini-bar-fill" style={{ width: `${h.hunger}%`, background: "#d9913b" }} />
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Canvas Viewport + Floating Overlays */}
      <div class="canvas-wrap">
        <canvas
          ref={mainCanvasRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onWheel={handleCanvasWheel}
          onContextMenu={(e) => e.preventDefault()}
        />

        {/* Clickable Event Alerts */}
        <div class="alerts-stack">
          {sim.alerts.slice(0, 5).map((a) => (
            <div
              key={a.id}
              class={`alert-toast ${a.severity}`}
              onClick={() => {
                camRef.current.x = a.x;
                camRef.current.y = a.y;
              }}
            >
              <span>{a.message}</span>
              <button
                class="alert-x"
                onClick={(e) => {
                  e.stopPropagation();
                  sim.dismissAlert(a.id);
                  setHudTick((t) => t + 1);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>

        {sim.victoryAchieved && (
          <div class="victory-banner">
            <strong>ERA COMPLETE — {sim.genome.name}</strong>
            <span>
              Your band mastered the <em>Homo erectus</em> era ({sim.seasonsSurvived} seasons,{" "}
              {sim.hominids.length} members, {capstonesDone}/{CAPSTONE_TECHS.length} capstones).
            </span>
          </div>
        )}

        {/* Contextual Inspector Card (bottom-left) */}
        {selectedHominid && (
          <div class="inspector-float">
            <div class="row between">
              <strong>
                {selectedHominid.name} {selectedHominid.sex === "male" ? "♂" : "♀"}{" "}
                <span class="muted" style="font-weight: 400; font-size: 12px">
                  · {Math.floor(selectedHominid.ageYears)}y ({selectedHominid.lifeStage},{" "}
                  {selectedHominid.origin})
                </span>
              </strong>
              <button class="btn tiny" onClick={() => setSelection({ kind: "none" })}>
                ×
              </button>
            </div>
            <div class="row between" style="margin-top: 4px; font-size: 11px">
              <span class="tag">{selectedHominid.taskLabel}</span>
              <span class="muted">
                Tool: <strong>{selectedHominid.tool}</strong> · Clothes:{" "}
                <strong>
                  {CLOTHING_DEFS[selectedHominid.clothing].label}
                  {CLOTHING_DEFS[selectedHominid.clothing].warmthBonusC > 0
                    ? ` (+${CLOTHING_DEFS[selectedHominid.clothing].warmthBonusC}°C)`
                    : ""}
                </strong>
                {selectedHominid.carrying.kind
                  ? ` · Carrying: ${selectedHominid.carrying.amount} ${selectedHominid.carrying.kind}`
                  : ""}
              </span>
            </div>

            <div class="needs-grid">
              <NeedBar label="Food" val={selectedHominid.hunger} color="#d9913b" />
              <NeedBar label="Water" val={selectedHominid.hydration} color="#48a9c5" />
              <NeedBar label="Warmth" val={selectedHominid.warmth} color="#e05d44" />
              <NeedBar label="Rest" val={selectedHominid.rest} color="#9c7ae0" />
              <NeedBar label="Health" val={selectedHominid.health} color="#5cb85c" />
            </div>

            {/* Family Links */}
            <div class="kin-links">
              {selectedHominid.partnerId !== null && (
                <span>
                  Partner:{" "}
                  <button
                    class="kin-link"
                    onClick={() => focusHominid(selectedHominid.partnerId!)}
                  >
                    {sim.getHominidById(selectedHominid.partnerId)?.name ?? "Deceased"}
                  </button>
                </span>
              )}
              {selectedHominid.motherId !== null && (
                <span>
                  Mother:{" "}
                  <button
                    class="kin-link"
                    onClick={() => focusHominid(selectedHominid.motherId!)}
                  >
                    {sim.getHominidById(selectedHominid.motherId)?.name ?? "Deceased"}
                  </button>
                </span>
              )}
              {selectedHominid.fatherId !== null && (
                <span>
                  Father:{" "}
                  <button
                    class="kin-link"
                    onClick={() => focusHominid(selectedHominid.fatherId!)}
                  >
                    {sim.getHominidById(selectedHominid.fatherId)?.name ?? "Deceased"}
                  </button>
                </span>
              )}
            </div>

            {/* Quick DF Job Toggles for this individual */}
            {selectedHominid.lifeStage === "adult" ? (
              <div class="inline-jobs">
                {JOB_TYPES.map((job) => (
                  <button
                    key={job}
                    class={`job-chip ${selectedHominid.jobs[job] ? "on" : ""}`}
                    onClick={() => {
                      sim.toggleHominidJob(selectedHominid.id, job);
                      setHudTick((t) => t + 1);
                    }}
                  >
                    {selectedHominid.jobs[job] ? "✓" : "·"} {JOB_LABELS[job]}
                  </button>
                ))}
              </div>
            ) : (
              <p class="muted" style="font-size: 11px; margin: 6px 0 0">
                Child — stays near camp until adulthood (age 14).
              </p>
            )}
          </div>
        )}

        {selectedBuilding && (
          <div class="inspector-float">
            <div class="row between">
              <strong>
                {BUILDING_DEFS[selectedBuilding.type].label}{" "}
                <span class="tag">{selectedBuilding.built ? "Built" : "Blueprint"}</span>
              </strong>
              <button class="btn tiny" onClick={() => setSelection({ kind: "none" })}>
                ×
              </button>
            </div>
            <p class="muted" style="font-size: 11px; margin: 5px 0">
              {BUILDING_DEFS[selectedBuilding.type].description}
            </p>
            {selectedBuilding.built ? (
              <div style="font-size: 12px">
                {selectedBuilding.type === "hearth" && (
                  <NeedBar label="Firewood / Twigs Fuel" val={selectedBuilding.fuel} color="#e07b39" />
                )}
                {BUILDING_DEFS[selectedBuilding.type].shelterSlots && (
                  <div class="muted" style="margin-top: 4px">
                    Shelter slots: {BUILDING_DEFS[selectedBuilding.type].shelterSlots}
                  </div>
                )}
              </div>
            ) : (
              <div style="font-size: 12px">
                <div class="row wrap gap" style="margin: 6px 0">
                  {(Object.entries(selectedBuilding.required) as [MaterialType, number][]).map(
                    ([mat, req]) => {
                      const have = selectedBuilding.delivered[mat] ?? 0;
                      return (
                        <span key={mat} class="tag">
                          {MAT_LABELS[mat]}: {have}/{req}
                        </span>
                      );
                    }
                  )}
                </div>
                {isBlueprintReady(selectedBuilding) ? (
                  <NeedBar label="Construction" val={selectedBuilding.progress} color="#5cb85c" />
                ) : (
                  <div class="muted" style="font-size: 11px">
                    Waiting for workers to gather & haul materials…
                  </div>
                )}
                <button
                  class="btn tiny danger"
                  style="margin-top: 8px"
                  onClick={() => {
                    sim.cancelBlueprint(selectedBuilding.id);
                    setSelection({ kind: "none" });
                    setHudTick((t) => t + 1);
                  }}
                >
                  Cancel Blueprint
                </button>
              </div>
            )}
          </div>
        )}

        {selection.kind === "tile" && (
          <div class="inspector-float">
            {(() => {
              const idx = selection.y * sim.map.width + selection.x;
              const rt = sim.map.resources[idx] as ResourceType;
              const amt = sim.map.resourceAmounts[idx] ?? 0;
              const label =
                rt === ResourceType.BerryBush
                  ? "Berry Bush (Renewable)"
                  : rt === ResourceType.TreeAcacia
                  ? "Acacia Tree (Fallen Twigs)"
                  : rt === ResourceType.TreePine
                  ? "Pine Tree (Fallen Twigs)"
                  : rt === ResourceType.Flint
                  ? "Flint Outcrop"
                  : "Wild Terrain";
              return (
                <>
                  <div class="row between">
                    <strong>{label}</strong>
                    <button class="btn tiny" onClick={() => setSelection({ kind: "none" })}>
                      ×
                    </button>
                  </div>
                  <p class="muted" style="font-size: 12px; margin: 6px 0 0">
                    {rt === ResourceType.BerryBush
                      ? amt > 0
                        ? `Ripe berries: ${amt} (regrows naturally)`
                        : "Dormant — regrowing berries over time."
                      : rt === ResourceType.TreeAcacia || rt === ResourceType.TreePine
                      ? `Fallen twigs available: ${amt} (gathered without felling tree)`
                      : rt === ResourceType.Flint
                      ? `Flint nodules remaining: ${amt}`
                      : "Provides woven grass & reeds for early shelters."}
                  </p>
                </>
              );
            })()}
          </div>
        )}

        {/* Floating Build Palette */}
        {buildMenuOpen && (
          <div class="build-palette">
            {Object.values(BUILDING_DEFS).map((b) => {
              const locked = b.requiredTech && !sim.unlockedTechs.has(b.requiredTech);
              const isAct = activeTool.kind === "build" && activeTool.building === b.type;
              const costStr = (Object.entries(b.materials) as [MaterialType, number][])
                .map(([m, n]) => `${n} ${MAT_LABELS[m]}`)
                .join(" · ");
              return (
                <button
                  key={b.type}
                  class={`cmd-btn ${isAct ? "active" : ""}`}
                  disabled={Boolean(locked)}
                  onClick={() => setActiveTool({ kind: "build", building: b.type })}
                  title={locked ? `Requires tech: ${b.requiredTech}` : b.description}
                >
                  <strong>{b.label}</strong>
                  <span class="muted">{costStr}</span>
                </button>
              );
            })}
            <button
              class="cmd-btn"
              onClick={() => {
                setActiveTool({ kind: "select" });
                setBuildMenuOpen(false);
              }}
            >
              <strong>Done</strong>
              <span class="muted">Esc</span>
            </button>
          </div>
        )}

        {/* Optional Corner Minimap */}
        {showMinimap && (
          <div class="minimap-float">
            <canvas
              ref={minimapCanvasRef}
              width={148}
              height={148}
              onClick={handleMinimapClick}
            />
          </div>
        )}
      </div>

      {/* Slim RimWorld-style Bottom Action Bar */}
      <footer class="bottom-toolbar">
        <div class="row gap">
          <button
            class={`btn small ${buildMenuOpen ? "primary" : ""}`}
            onClick={() => {
              const next = !buildMenuOpen;
              setBuildMenuOpen(next);
              if (!next) setActiveTool({ kind: "select" });
            }}
          >
            Build Projects
          </button>
          <button
            class={`btn small ${modal === "jobs" ? "primary" : ""}`}
            onClick={() => setModal(modal === "jobs" ? "none" : "jobs")}
          >
            Jobs Matrix
          </button>
          <button
            class={`btn small ${modal === "families" ? "primary" : ""}`}
            onClick={() => setModal(modal === "families" ? "none" : "families")}
          >
            Band & Families
          </button>
          <button
            class={`btn small ${modal === "tech" ? "primary" : ""}`}
            onClick={() => setModal(modal === "tech" ? "none" : "tech")}
          >
            Tech ({capstonesDone}/{CAPSTONE_TECHS.length} ★)
          </button>
        </div>

        <div class="row gap">
          {activeTool.kind === "build" && (
            <span class="tag">
              Placing {BUILDING_DEFS[activeTool.building].label} (click ground, Esc to cancel)
            </span>
          )}
          <button class="btn small" onClick={() => setShowMinimap((v) => !v)}>
            {showMinimap ? "Hide Map" : "Show Map"}
          </button>
          <button
            class="btn small"
            onClick={() => {
              void saveAutosave(sim.serialize());
              downloadJson(
                `${sim.genome.name.toLowerCase().replace(/\s+/g, "_")}_day${sim.getDayNumber()}.save.json`,
                sim.serialize()
              );
            }}
          >
            Save
          </button>
          <button class="btn small" onClick={() => setScreen("setup")}>
            Menu
          </button>
        </div>
      </footer>

      {/* DF-Style Jobs Matrix Modal */}
      {modal === "jobs" && (
        <div class="modal-backdrop" onClick={() => setModal("none")}>
          <div class="modal-card" onClick={(e) => e.stopPropagation()}>
            <div class="panel-head">
              <div>
                <h2>Band Jobs Matrix (Dwarf Fortress Style)</h2>
                <p class="muted" style="font-size: 12px; margin: 3px 0 0">
                  Males hunt automatically; females forage automatically. Toggle any individual or column freely.
                </p>
              </div>
              <div class="row gap">
                <button
                  class="btn small"
                  onClick={() => {
                    for (const h of sim.hominids) {
                      h.jobs = defaultJobsFor(h.sex, h.lifeStage);
                    }
                    setHudTick((v) => v + 1);
                  }}
                >
                  Reset Defaults
                </button>
                <button class="btn small" onClick={() => setModal("none")}>
                  Close
                </button>
              </div>
            </div>

            <table class="jobs-table">
              <thead>
                <tr>
                  <th style="text-align: left">Member</th>
                  <th>Sex / Age</th>
                  {JOB_TYPES.map((job) => (
                    <th key={job}>
                      <div>{JOB_LABELS[job]}</div>
                      <div class="row gap" style="justify-content: center; margin-top: 3px">
                        <button
                          class="btn tiny"
                          title={`Enable ${JOB_LABELS[job]} for all adults`}
                          onClick={() => {
                            sim.setJobForFilter(job, true);
                            setHudTick((v) => v + 1);
                          }}
                        >
                          All
                        </button>
                        <button
                          class="btn tiny"
                          title={`Disable ${JOB_LABELS[job]} for all adults`}
                          onClick={() => {
                            sim.setJobForFilter(job, false);
                            setHudTick((v) => v + 1);
                          }}
                        >
                          Off
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sim.hominids.map((h) => (
                  <tr key={h.id}>
                    <td class="name-cell">
                      <button
                        class="kin-link"
                        onClick={() => {
                          focusHominid(h.id);
                          setModal("none");
                        }}
                      >
                        {h.name}
                      </button>
                    </td>
                    <td>
                      {h.sex === "male" ? "♂" : "♀"} {Math.floor(h.ageYears)}y
                      {h.lifeStage === "child" ? " (child)" : ""}
                    </td>
                    {JOB_TYPES.map((job) => (
                      <td key={job}>
                        <button
                          class={`df-toggle ${h.jobs[job] ? "on" : ""}`}
                          disabled={h.lifeStage === "child"}
                          onClick={() => {
                            sim.toggleHominidJob(h.id, job);
                            setHudTick((v) => v + 1);
                          }}
                        >
                          {h.jobs[job] ? "✓" : "—"}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Band & Families Lineage Modal */}
      {modal === "families" && (
        <div class="modal-backdrop" onClick={() => setModal("none")}>
          <div class="modal-card" onClick={(e) => e.stopPropagation()}>
            <div class="panel-head">
              <div>
                <h2>Band Lineage & Kinship ({sim.residenceRule})</h2>
                <p class="muted" style="font-size: 12px; margin: 3px 0 0">
                  {sim.residenceRule === "patrilocal"
                    ? "Patrilocal: natal daughters disperse upon maturity; unrelated females join from neighboring bands."
                    : "Matrilocal: natal sons disperse upon maturity; unrelated males join from neighboring bands."}{" "}
                  Births depend on fertile adult females (requiring ≥1 adult male).
                </p>
              </div>
              <button class="btn small" onClick={() => setModal("none")}>
                Close
              </button>
            </div>

            <div class="family-grid">
              {sim.hominids.map((h) => {
                const partner = sim.getHominidById(h.partnerId);
                const mother = sim.getHominidById(h.motherId);
                const father = sim.getHominidById(h.fatherId);
                const kids = sim.hominids.filter((c) => c.motherId === h.id || c.fatherId === h.id);
                return (
                  <div class="family-card" key={h.id}>
                    <div class="row between">
                      <strong>
                        <button
                          class="kin-link"
                          style="font-size: 13px"
                          onClick={() => {
                            focusHominid(h.id);
                            setModal("none");
                          }}
                        >
                          {h.name} {h.sex === "male" ? "♂" : "♀"}
                        </button>
                      </strong>
                      <span class="tag">
                        {Math.floor(h.ageYears)}y · {h.origin}
                      </span>
                    </div>
                    <div class="muted" style="margin-top: 4px; line-height: 1.5">
                      <div>Partner: {partner ? partner.name : "Unpaired"}</div>
                      <div>
                        Parents: {mother ? mother.name : "Founder/Outside"} &{" "}
                        {father ? father.name : "Founder/Outside"}
                      </div>
                      {kids.length > 0 && (
                        <div>Children: {kids.map((k) => k.name).join(", ")}</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Tech Tree Modal */}
      {modal === "tech" && (
        <div class="modal-backdrop" onClick={() => setModal("none")}>
          <div class="modal-card" onClick={(e) => e.stopPropagation()}>
            <div class="panel-head">
              <h2>Homo erectus Tech Tree (Insight: {Math.floor(sim.insight)})</h2>
              <button class="btn small" onClick={() => setModal("none")}>
                Close
              </button>
            </div>
            <div class="tech-grid">
              {TECH_TREE.map((t) => {
                const owned = sim.unlockedTechs.has(t.id);
                const avail = canUnlockTech(t.id, sim.unlockedTechs, sim.insight);
                return (
                  <div key={t.id} class={`tech-card ${owned ? "owned" : avail ? "avail" : "locked"}`}>
                    <div class="row between">
                      <strong>
                        {t.name} {t.capstone ? "★" : ""}
                      </strong>
                      <span>{owned ? "Unlocked" : `${t.cost} ✨`}</span>
                    </div>
                    <p>{t.summary}</p>
                    {!owned && (
                      <button
                        class="btn tiny primary"
                        disabled={!avail}
                        onClick={() => {
                          sim.unlockTech(t.id);
                          setHudTick((v) => v + 1);
                        }}
                      >
                        Unlock
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function NeedBar({ label, val, color }: { label: string; val: number; color: string }) {
  return (
    <div class="need-bar">
      <div class="row between" style="font-size: 11px">
        <span>{label}</span>
        <span>{Math.round(val)}%</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill" style={{ width: `${Math.max(0, Math.min(100, val))}%`, background: color }} />
      </div>
    </div>
  );
}
