/**
 * Crisp HTML5 Canvas 2D renderer for 32x32 top-down oblique pixel art + RTS minimap.
 */
import { MapData, TerrainType, ResourceType } from "../sim/mapgen";
import { Simulation, WorkZoneType, BuildingType } from "../sim/world";
import { SpriteStore } from "./sprites";

export interface Camera {
  /** Center world tile X. */
  x: number;
  /** Center world tile Y. */
  y: number;
  /** Zoom multiplier (1.0 = 32px per tile). */
  zoom: number;
}

const TERRAIN_SPRITE: Record<TerrainType, string> = {
  [TerrainType.Savanna]: "terrain_savanna",
  [TerrainType.Grass]: "terrain_grass",
  [TerrainType.Woodland]: "terrain_woodland",
  [TerrainType.Mud]: "terrain_mud",
  [TerrainType.Rock]: "terrain_rock",
  [TerrainType.WaterShallow]: "terrain_water_shallow",
  [TerrainType.WaterDeep]: "terrain_water_deep",
  [TerrainType.Snow]: "terrain_snow",
};

const TERRAIN_MINIMAP_COLOR: Record<TerrainType, string> = {
  [TerrainType.Savanna]: "#b89c56",
  [TerrainType.Grass]: "#678a47",
  [TerrainType.Woodland]: "#43592f",
  [TerrainType.Mud]: "#6d5841",
  [TerrainType.Rock]: "#767572",
  [TerrainType.WaterShallow]: "#3c8496",
  [TerrainType.WaterDeep]: "#24526e",
  [TerrainType.Snow]: "#d8e3ec",
};

const RESOURCE_SPRITE: Partial<Record<ResourceType, string>> = {
  [ResourceType.TreeAcacia]: "prop_tree_acacia",
  [ResourceType.TreePine]: "prop_tree_pine",
  [ResourceType.BerryBush]: "prop_berry_bush",
  [ResourceType.Flint]: "prop_flint",
  [ResourceType.Carcass]: "prop_carcass",
};

const ZONE_COLOR: Record<WorkZoneType, string> = {
  forage: "rgba(92, 214, 108, 0.32)",
  wood: "rgba(219, 152, 64, 0.30)",
  flint: "rgba(148, 178, 212, 0.32)",
  hunt: "rgba(224, 78, 78, 0.32)",
  water: "rgba(74, 198, 224, 0.32)",
};

const BUILDING_SPRITE: Record<BuildingType, string> = {
  hearth: "bldg_hearth_lit",
  windbreak: "bldg_windbreak",
  hut: "bldg_hut",
  storage_pit: "bldg_storage_pit",
  drying_rack: "bldg_drying_rack",
  knapping_spot: "bldg_knapping_spot",
};

export function screenToTile(
  screenX: number,
  screenY: number,
  canvasW: number,
  canvasH: number,
  cam: Camera
): [number, number] {
  const tilePx = 32 * cam.zoom;
  const tx = Math.floor(cam.x + (screenX - canvasW / 2) / tilePx);
  const ty = Math.floor(cam.y + (screenY - canvasH / 2) / tilePx);
  return [tx, ty];
}

export function renderMapWorld(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteStore,
  map: MapData,
  cam: Camera,
  sim: Simulation | null,
  alpha: number,
  selectedHominidId: number | null,
  hoverTile: [number, number] | null,
  hoverRadius = 1
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#141210";
  ctx.fillRect(0, 0, w, h);

  if (!sprites.loaded) return;

  const tilePx = 32 * cam.zoom;
  const halfW = w / 2;
  const halfH = h / 2;

  const minX = Math.max(0, Math.floor(cam.x - halfW / tilePx) - 1);
  const maxX = Math.min(map.width - 1, Math.ceil(cam.x + halfW / tilePx) + 1);
  const minY = Math.max(0, Math.floor(cam.y - halfH / tilePx) - 1);
  const maxY = Math.min(map.height - 1, Math.ceil(cam.y + halfH / tilePx) + 1);

  const toScreenX = (tx: number) => Math.floor(halfW + (tx - cam.x) * tilePx);
  const toScreenY = (ty: number) => Math.floor(halfH + (ty - cam.y) * tilePx);

  // 1. Terrain & Props
  for (let ty = minY; ty <= maxY; ty++) {
    const sy = toScreenY(ty);
    for (let tx = minX; tx <= maxX; tx++) {
      const sx = toScreenX(tx);
      const idx = ty * map.width + tx;
      const t = map.terrain[idx] as TerrainType;
      sprites.draw(ctx, TERRAIN_SPRITE[t] ?? "terrain_savanna", sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));

      const r = map.resources[idx] as ResourceType;
      const rName = RESOURCE_SPRITE[r];
      if (rName) {
        sprites.draw(ctx, rName, sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
      }
    }
  }

  // Editor start marker
  if (!sim) {
    const sx = toScreenX(map.startX);
    const sy = toScreenY(map.startY);
    ctx.strokeStyle = "#ffd166";
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 2, sy + 2, tilePx - 4, tilePx - 4);
  }

  // 2. Simulation overlays: work zones, buildings, wildlife, hominids
  if (sim) {
    // Work zones
    for (const z of sim.zones) {
      const cx = toScreenX(z.x + 0.5);
      const cy = toScreenY(z.y + 0.5);
      const rad = z.radius * tilePx;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fillStyle = ZONE_COLOR[z.type];
      ctx.fill();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // Buildings
    for (const b of sim.buildings) {
      const sx = toScreenX(b.x);
      const sy = toScreenY(b.y);
      const sp =
        b.type === "hearth" && b.fuel <= 0
          ? "bldg_hearth_unlit"
          : BUILDING_SPRITE[b.type];
      ctx.save();
      if (!b.built) ctx.globalAlpha = 0.55;
      sprites.draw(ctx, sp, sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
      ctx.restore();

      if (!b.built) {
        ctx.fillStyle = "#1b1815";
        ctx.fillRect(sx + 2, sy - 5, tilePx - 4, 4);
        ctx.fillStyle = "#e8b954";
        ctx.fillRect(sx + 2, sy - 5, ((tilePx - 4) * b.progress) / 100, 4);
      }
    }

    // Wildlife
    for (const wl of sim.wildlife) {
      const ix = wl.prevX + (wl.x - wl.prevX) * alpha;
      const iy = wl.prevY + (wl.y - wl.prevY) * alpha;
      const sx = toScreenX(ix);
      const sy = toScreenY(iy);
      const sp =
        wl.species === "gazelle"
          ? "animal_gazelle"
          : wl.species === "boar"
          ? "animal_boar"
          : "animal_hyena";
      sprites.draw(ctx, sp, sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
    }

    // Hominids (composable layered 32x32 sprites)
    for (const hm of sim.hominids) {
      const ix = hm.prevX + (hm.x - hm.prevX) * alpha;
      const iy = hm.prevY + (hm.y - hm.prevY) * alpha;
      const sx = toScreenX(ix);
      const sy = toScreenY(iy);

      if (hm.id === selectedHominidId) {
        ctx.strokeStyle = "#f4d35e";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(sx + tilePx / 2, sy + tilePx * 0.82, tilePx * 0.34, tilePx * 0.16, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      sprites.draw(ctx, "hominid_body", sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
      if (hm.hasHide) {
        sprites.draw(ctx, "hominid_hide", sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
      }
      if (hm.tool === "spear") {
        sprites.draw(ctx, "hominid_tool_spear", sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
      } else if (hm.tool === "handaxe" || hm.tool === "chopper") {
        sprites.draw(ctx, "hominid_tool_handaxe", sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
      }
    }

    // Diurnal night tint + warm hearth glow
    const tod = sim.getTimeOfDay();
    const nightAlpha =
      tod < 0.22
        ? 0.42 * (1 - tod / 0.22)
        : tod > 0.78
        ? 0.42 * ((tod - 0.78) / 0.22)
        : 0;
    if (nightAlpha > 0.02) {
      ctx.fillStyle = `rgba(12, 18, 40, ${nightAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);

      for (const b of sim.buildings) {
        if (b.type === "hearth" && b.built && b.fuel > 0) {
          const cx = toScreenX(b.x + 0.5);
          const cy = toScreenY(b.y + 0.5);
          const grad = ctx.createRadialGradient(cx, cy, tilePx * 0.3, cx, cy, tilePx * 5);
          grad.addColorStop(0, "rgba(255, 160, 50, 0.32)");
          grad.addColorStop(1, "rgba(255, 120, 20, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(cx, cy, tilePx * 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // Hover cursor highlight
  if (hoverTile) {
    const [hx, hy] = hoverTile;
    if (hx >= 0 && hy >= 0 && hx < map.width && hy < map.height) {
      ctx.strokeStyle = "rgba(255, 232, 150, 0.85)";
      ctx.lineWidth = 2;
      if (hoverRadius <= 1) {
        ctx.strokeRect(toScreenX(hx), toScreenY(hy), tilePx, tilePx);
      } else {
        ctx.beginPath();
        ctx.arc(toScreenX(hx + 0.5), toScreenY(hy + 0.5), hoverRadius * tilePx, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}

export function renderMinimap(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  cam: Camera,
  viewportW: number,
  viewportH: number,
  sim: Simulation | null
): void {
  const mw = ctx.canvas.width;
  const mh = ctx.canvas.height;
  const sx = mw / map.width;
  const sy = mh / map.height;

  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const t = map.terrain[y * map.width + x] as TerrainType;
      ctx.fillStyle = TERRAIN_MINIMAP_COLOR[t] ?? "#888";
      ctx.fillRect(Math.floor(x * sx), Math.floor(y * sy), Math.ceil(sx), Math.ceil(sy));
    }
  }

  if (sim) {
    // Buildings (gold)
    ctx.fillStyle = "#ffbe3b";
    for (const b of sim.buildings) {
      ctx.fillRect(Math.floor(b.x * sx) - 1, Math.floor(b.y * sy) - 1, 3, 3);
    }
    // Hominids (white)
    ctx.fillStyle = "#ffffff";
    for (const h of sim.hominids) {
      ctx.fillRect(Math.floor(h.x * sx), Math.floor(h.y * sy), 2, 2);
    }
    // Predators (red)
    ctx.fillStyle = "#ff4d4d";
    for (const w of sim.wildlife) {
      if (w.predator) ctx.fillRect(Math.floor(w.x * sx), Math.floor(w.y * sy), 2, 2);
    }
  }

  // Camera viewport box
  const tilePx = 32 * cam.zoom;
  const visW = viewportW / tilePx;
  const visH = viewportH / tilePx;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1;
  ctx.strokeRect(
    (cam.x - visW / 2) * sx,
    (cam.y - visH / 2) * sy,
    visW * sx,
    visH * sy
  );
}
