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
  BuildingType,
  WorkZoneType,
  JobCategory,
  SerializedSimulation,
} from "../sim/world";
import { TECH_TREE, CAPSTONE_TECHS, canUnlockTech } from "../sim/tech";
import { SpriteStore } from "../render/sprites";
import { Camera, renderMapWorld, renderMinimap, screenToTile } from "../render/renderer";
import { saveAutosave, loadAutosave, downloadJson, pickJsonFile } from "../storage";

type Screen = "setup" | "game" | "editor";
type CommandTab = "build" | "zones" | "limits";
type ActiveTool =
  | { kind: "select" }
  | { kind: "build"; building: BuildingType }
  | { kind: "zone"; zone: WorkZoneType }
  | { kind: "erase_zone" };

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

export function App({ sprites }: { sprites: SpriteStore }) {
  const [screen, setScreen] = useState<Screen>("setup");
  const [genome, setGenome] = useState<SubspeciesGenome>(() => createHomoErectusPreset());
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>("olduvai_gorge");
  const [customMap, setCustomMap] = useState<MapData | null>(null);
  const [hasAutosave, setHasAutosave] = useState(false);

  // Simulation state refs for 60fps loop
  const simRef = useRef<Simulation | null>(null);
  const camRef = useRef<Camera>({ x: 32, y: 32, zoom: 1.25 });
  const speedRef = useRef<number>(1);
  const [speed, setSpeed] = useState<number>(1);
  const [, setHudTick] = useState(0);

  // Game HUD UI state
  const [commandTab, setCommandTab] = useState<CommandTab>("build");
  const [activeTool, setActiveTool] = useState<ActiveTool>({ kind: "select" });
  const [selectedHominidId, setSelectedHominidId] = useState<number | null>(null);
  const [modal, setModal] = useState<"none" | "tech" | "jobs">("none");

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
    loadAutosave().then((saved) => setHasAutosave(Boolean(saved)));
  }, []);

  // Start a new simulation
  const launchGame = (mapData: MapData) => {
    const sim = new Simulation(mapData, genome, true);
    simRef.current = sim;
    camRef.current = { x: mapData.startX, y: mapData.startY, zoom: 1.4 };
    speedRef.current = 1;
    setSpeed(1);
    setSelectedHominidId(sim.hominids[0]?.id ?? null);
    setActiveTool({ kind: "select" });
    setModal("none");
    setScreen("game");
  };

  const resumeAutosave = async () => {
    const saved = await loadAutosave();
    if (!saved) return;
    const sim = Simulation.deserialize(saved);
    simRef.current = sim;
    camRef.current = { x: sim.map.startX, y: sim.map.startY, zoom: 1.4 };
    speedRef.current = 1;
    setSpeed(1);
    setScreen("game");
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
          const hoverRad =
            screen === "editor"
              ? brushRadius
              : activeTool.kind === "zone"
              ? 5
              : 1;
          renderMapWorld(
            ctx,
            sprites,
            activeMap,
            camRef.current,
            screen === "game" ? simRef.current : null,
            alpha,
            selectedHominidId,
            hoverTileRef.current,
            hoverRad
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
  }, [screen, sprites, activeTool, selectedHominidId, brushRadius]);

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
          map.resourceAmounts[idx] = editorBrush.value === ResourceType.None ? 0 : 16;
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
      sim.placeBuilding(activeTool.building, tx, ty);
      setHudTick((t) => t + 1);
    } else if (activeTool.kind === "zone") {
      sim.addWorkZone(activeTool.zone, tx, ty, 5);
      setHudTick((t) => t + 1);
    } else if (activeTool.kind === "erase_zone") {
      sim.removeWorkZoneAt(tx, ty);
      setHudTick((t) => t + 1);
    } else {
      // Select nearest hominid within 1.4 tiles
      let closest: number | null = null;
      let bestDist = 1.4;
      for (const h of sim.hominids) {
        const d = Math.hypot(h.x - tx, h.y - ty);
        if (d < bestDist) {
          bestDist = d;
          closest = h.id;
        }
      }
      setSelectedHominidId(closest);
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
              Prehistoric Village Management Simulation · <em>Homo erectus</em> Era MVP · AGPLv3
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

          {/* Right: Map Selection & Launch */}
          <section class="panel">
            <div class="panel-head">
              <h2>2. Choose Environment & Survival Profile</h2>
            </div>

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
                    {Math.round(preset.survival.predatorIntensity * 100)}% · Rivals:{" "}
                    {preset.survival.rivalBands.enabled ? preset.survival.rivalBands.count : "None (Solitaire)"}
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
                  if (raw && raw.version === 1) {
                    const sim = Simulation.deserialize(raw);
                    simRef.current = sim;
                    camRef.current = { x: sim.map.startX, y: sim.map.startY, zoom: 1.4 };
                    setScreen("game");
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
                <option value="arctic">Arctic (High-Stakes Solitaire)</option>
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
            <label class="checkbox-row">
              <input
                type="checkbox"
                checked={editorParams.survival.rivalBands.enabled}
                onChange={(e) => {
                  const enabled = (e.target as HTMLInputElement).checked;
                  const rivalBands = { enabled, count: enabled ? 2 : 0, aggression: enabled ? 0.5 : 0 };
                  setEditorParams({
                    ...editorParams,
                    survival: { ...editorParams.survival, rivalBands },
                  });
                  editorMapRef.current.survival.rivalBands = rivalBands;
                }}
              />
              <span>Enable Rival Hominid Bands</span>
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

  // --- SCREEN 3: GAME RTS HUD ---
  const sim = simRef.current!;
  const selectedHominid = sim.hominids.find((h) => h.id === selectedHominidId) ?? null;
  const capstonesDone = CAPSTONE_TECHS.filter((t) => sim.unlockedTechs.has(t)).length;

  return (
    <div class="viewport-shell">
      {/* Top RTS Resource & Clock Bar */}
      <header class="top-bar">
        <div class="res-strip">
          <span title="Raw + Cooked + Dried Food">🍖 {sim.getTotalFood()}</span>
          <span title="Stored Water">💧 {Math.floor(sim.stockpile.water)}</span>
          <span title="Wood">🪵 {Math.floor(sim.stockpile.wood)}</span>
          <span title="Flint">🪨 {Math.floor(sim.stockpile.flint)}</span>
          <span title="Hides">🧥 {Math.floor(sim.stockpile.hides)}</span>
          <span title="Tools (Axes / Spears)">🪓 {sim.stockpile.handaxes} / 🔱 {sim.stockpile.spears}</span>
          <span title="Population / Shelter Cap">👥 {sim.hominids.length}</span>
          <span title="Activity Insight for Tech">✨ {Math.floor(sim.insight)}</span>
        </div>

        <div class="clock-strip">
          <span>
            Day {sim.getDayNumber()} · {sim.getSeasonName()} · {sim.getAmbientTempC()}°C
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
          <button class="btn small" onClick={() => setModal(modal === "tech" ? "none" : "tech")}>
            Tech Tree
          </button>
          <button class="btn small" onClick={() => setModal(modal === "jobs" ? "none" : "jobs")}>
            Jobs
          </button>
          <button
            class="btn small"
            onClick={() => {
              void saveAutosave(sim.serialize());
              downloadJson(`${sim.genome.name.toLowerCase().replace(/\s+/g, "_")}_day${sim.getDayNumber()}.save.json`, sim.serialize());
            }}
          >
            Save
          </button>
          <button class="btn small" onClick={() => setScreen("setup")}>
            Menu
          </button>
        </div>
      </header>

      {/* Main Canvas Viewport + Floating Alerts */}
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
              Your band mastered the <em>Homo erectus</em> era and is ready for Evolutionary Divergence!
            </span>
          </div>
        )}
      </div>

      {/* Bottom Classic RTS Command Bar */}
      <footer class="bottom-hud">
        {/* Bottom-Left Minimap */}
        <div class="hud-minimap">
          <canvas
            ref={minimapCanvasRef}
            width={160}
            height={160}
            onClick={handleMinimapClick}
          />
        </div>

        {/* Bottom-Center Inspector */}
        <div class="hud-inspector">
          {selectedHominid ? (
            <div>
              <div class="row between">
                <strong>
                  {selectedHominid.name} ({sim.genome.name})
                </strong>
                <span class="tag">{selectedHominid.taskLabel}</span>
              </div>
              <div class="needs-grid">
                <NeedBar label="Hunger" val={selectedHominid.hunger} color="#d9913b" />
                <NeedBar label="Water" val={selectedHominid.hydration} color="#48a9c5" />
                <NeedBar label="Warmth" val={selectedHominid.warmth} color="#e05d44" />
                <NeedBar label="Rest" val={selectedHominid.rest} color="#9c7ae0" />
                <NeedBar label="Health" val={selectedHominid.health} color="#5cb85c" />
              </div>
              <div class="muted" style="font-size: 12px; margin-top: 6px">
                Tool: <strong>{selectedHominid.tool}</strong> · Hide Wrap:{" "}
                <strong>{selectedHominid.hasHide ? "Yes" : "No"}</strong> · Age:{" "}
                {selectedHominid.ageYears}y
              </div>
            </div>
          ) : (
            <div>
              <strong>{sim.genome.name} — Era Milestones</strong>
              <ul class="milestone-list">
                <li>
                  Seasons Survived: {sim.seasonsSurvived} / {sim.map.victory.seasonsToSurvive}
                </li>
                <li>
                  Population: {sim.hominids.length} / {sim.map.victory.targetPopulation}
                </li>
                <li>
                  Capstone Techs: {capstonesDone} / {CAPSTONE_TECHS.length}
                </li>
              </ul>
              <p class="muted" style="font-size: 11px">
                Click a hominid to inspect · Right-drag or WASD to pan · Space to pause
              </p>
            </div>
          )}
        </div>

        {/* Bottom-Right Build / Zones / Limits Grid */}
        <div class="hud-commands">
          <div class="tab-strip">
            <button
              class={`btn tiny ${commandTab === "build" ? "primary" : ""}`}
              onClick={() => setCommandTab("build")}
            >
              Build
            </button>
            <button
              class={`btn tiny ${commandTab === "zones" ? "primary" : ""}`}
              onClick={() => setCommandTab("zones")}
            >
              Zones
            </button>
            <button
              class={`btn tiny ${commandTab === "limits" ? "primary" : ""}`}
              onClick={() => setCommandTab("limits")}
            >
              Limits
            </button>
            <button
              class={`btn tiny ${activeTool.kind === "select" ? "primary" : ""}`}
              onClick={() => setActiveTool({ kind: "select" })}
            >
              Select
            </button>
          </div>

          {commandTab === "build" && (
            <div class="cmd-grid">
              {Object.values(BUILDING_DEFS).map((b) => {
                const locked = b.requiredTech && !sim.unlockedTechs.has(b.requiredTech);
                const isAct = activeTool.kind === "build" && activeTool.building === b.type;
                return (
                  <button
                    key={b.type}
                    class={`cmd-btn ${isAct ? "active" : ""}`}
                    disabled={Boolean(locked)}
                    onClick={() => setActiveTool({ kind: "build", building: b.type })}
                    title={locked ? `Requires tech: ${b.requiredTech}` : b.label}
                  >
                    <strong>{b.label}</strong>
                    <span>
                      {b.woodCost ? `🪵${b.woodCost} ` : ""}
                      {b.flintCost ? `🪨${b.flintCost} ` : ""}
                      {b.hideCost ? `🧥${b.hideCost}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {commandTab === "zones" && (
            <div class="cmd-grid">
              {(["forage", "wood", "flint", "hunt"] as WorkZoneType[]).map((z) => {
                const isAct = activeTool.kind === "zone" && activeTool.zone === z;
                return (
                  <button
                    key={z}
                    class={`cmd-btn ${isAct ? "active" : ""}`}
                    onClick={() => setActiveTool({ kind: "zone", zone: z })}
                  >
                    <strong>Paint {z}</strong>
                    <span>Radius 5</span>
                  </button>
                );
              })}
              <button
                class={`cmd-btn ${activeTool.kind === "erase_zone" ? "active" : ""}`}
                onClick={() => setActiveTool({ kind: "erase_zone" })}
              >
                <strong>Erase Zone</strong>
                <span>Click zone</span>
              </button>
            </div>
          )}

          {commandTab === "limits" && (
            <div class="limits-list">
              <label class="row between">
                <span>Handaxes / Adult: {sim.limits.handaxesPerAdult}</span>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="1"
                  value={sim.limits.handaxesPerAdult}
                  onInput={(e) => {
                    sim.limits.handaxesPerAdult = Number((e.target as HTMLInputElement).value);
                    setHudTick((t) => t + 1);
                  }}
                />
              </label>
              <label class="row between">
                <span>Spears Target: {sim.limits.spearsTarget}</span>
                <input
                  type="range"
                  min="0"
                  max="20"
                  value={sim.limits.spearsTarget}
                  onInput={(e) => {
                    sim.limits.spearsTarget = Number((e.target as HTMLInputElement).value);
                    setHudTick((t) => t + 1);
                  }}
                />
              </label>
              <label class="row between">
                <span>Dried Meat Limit: {sim.limits.driedMeatTarget}</span>
                <input
                  type="range"
                  min="0"
                  max="80"
                  step="5"
                  value={sim.limits.driedMeatTarget}
                  onInput={(e) => {
                    sim.limits.driedMeatTarget = Number((e.target as HTMLInputElement).value);
                    setHudTick((t) => t + 1);
                  }}
                />
              </label>
            </div>
          )}
        </div>
      </footer>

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

      {/* Job Priorities Modal */}
      {modal === "jobs" && (
        <div class="modal-backdrop" onClick={() => setModal("none")}>
          <div class="modal-card narrow" onClick={(e) => e.stopPropagation()}>
            <div class="panel-head">
              <h2>Band Job Priorities (0 = Off, 4 = Urgent)</h2>
              <button class="btn small" onClick={() => setModal("none")}>
                Close
              </button>
            </div>
            {(Object.keys(sim.priorities) as JobCategory[]).map((job) => (
              <div class="row between" style="margin: 8px 0" key={job}>
                <strong style="text-transform: capitalize">{job}</strong>
                <div class="row gap">
                  {[0, 1, 2, 3, 4].map((p) => (
                    <button
                      key={p}
                      class={`btn tiny ${sim.priorities[job] === p ? "primary" : ""}`}
                      onClick={() => {
                        sim.priorities[job] = p;
                        setHudTick((v) => v + 1);
                      }}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            ))}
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
