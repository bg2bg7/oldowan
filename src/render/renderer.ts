/**
 * Crisp HTML5 Canvas 2D renderer for 32x32 top-down oblique pixel art.
 * Supports sub-pixel smooth movement, stride bob, carried-item badges,
 * ground items, blueprint material progress, and renewable bush states.
 */
import { MapData, TerrainType, ResourceType } from "../sim/mapgen";
import { Simulation, BuildingType, isBlueprintReady, CarryKind } from "../sim/world";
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

const BUILDING_SPRITE: Record<BuildingType, string> = {
  hearth: "bldg_hearth_lit",
  knapping_spot: "bldg_knapping_spot",
  lean_to: "bldg_windbreak",
  brush_shelter: "bldg_windbreak",
  drying_rack: "bldg_drying_rack",
  hide_tent: "bldg_hut",
  food_pit: "bldg_storage_pit",
};

const CARRY_COLOR: Record<Exclude<CarryKind, null>, string> = {
  berries: "#d94e7a",
  meat: "#d64545",
  twigs: "#9e6b3b",
  grass: "#9bbf52",
  flint: "#9ab0c7",
  hide: "#c99b6d",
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
  selectedBuildingId: number | null,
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

  const toScreenTileX = (tx: number) => Math.floor(halfW + (tx - cam.x) * tilePx);
  const toScreenTileY = (ty: number) => Math.floor(halfH + (ty - cam.y) * tilePx);
  // Sub-pixel continuous projection for smooth moving entities
  const toScreenFloatX = (tx: number) => halfW + (tx - cam.x) * tilePx;
  const toScreenFloatY = (ty: number) => halfH + (ty - cam.y) * tilePx;

  // 1. Terrain & Props
  for (let ty = minY; ty <= maxY; ty++) {
    const sy = toScreenTileY(ty);
    for (let tx = minX; tx <= maxX; tx++) {
      const sx = toScreenTileX(tx);
      const idx = ty * map.width + tx;
      const t = map.terrain[idx] as TerrainType;
      sprites.draw(ctx, TERRAIN_SPRITE[t] ?? "terrain_savanna", sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));

      const r = map.resources[idx] as ResourceType;
      const rName = RESOURCE_SPRITE[r];
      if (rName) {
        const amt = map.resourceAmounts[idx] ?? 0;
        const dormantBush = r === ResourceType.BerryBush && amt <= 0;
        if (dormantBush) {
          ctx.save();
          ctx.globalAlpha = 0.55;
          sprites.draw(ctx, rName, sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
          ctx.restore();
        } else {
          sprites.draw(ctx, rName, sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
        }
      }
    }
  }

  // Editor start marker
  if (!sim) {
    const sx = toScreenTileX(map.startX);
    const sy = toScreenTileY(map.startY);
    ctx.strokeStyle = "#ffd166";
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 2, sy + 2, tilePx - 4, tilePx - 4);
  }

  // 2. Simulation overlays: buildings, ground items, wildlife, hominids
  if (sim) {
    // Buildings & blueprints
    for (const b of sim.buildings) {
      const sx = toScreenTileX(b.x);
      const sy = toScreenTileY(b.y);
      const sp =
        b.type === "hearth" && b.fuel <= 0
          ? "bldg_hearth_unlit"
          : BUILDING_SPRITE[b.type];
      ctx.save();
      if (!b.built) ctx.globalAlpha = 0.48;
      sprites.draw(ctx, sp, sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
      ctx.restore();

      if (b.id === selectedBuildingId) {
        ctx.strokeStyle = "#f4d35e";
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 1, sy + 1, tilePx - 2, tilePx - 2);
      }

      if (!b.built) {
        // Dashed blueprint outline
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isBlueprintReady(b) ? "#8de08d" : "#f2bc57";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sx + 1, sy + 1, tilePx - 2, tilePx - 2);
        ctx.restore();

        // Compute delivery or build bar
        let reqTotal = 0;
        let delTotal = 0;
        for (const [mat, req] of Object.entries(b.required)) {
          reqTotal += req ?? 0;
          delTotal += b.delivered[mat as keyof typeof b.delivered] ?? 0;
        }
        const ready = isBlueprintReady(b);
        const pct = ready ? b.progress / 100 : reqTotal > 0 ? delTotal / reqTotal : 0;

        ctx.fillStyle = "#1b1815";
        ctx.fillRect(sx + 2, sy - 6, tilePx - 4, 4);
        ctx.fillStyle = ready ? "#72c972" : "#e8b954";
        ctx.fillRect(sx + 2, sy - 6, (tilePx - 4) * Math.max(0, Math.min(1, pct)), 4);
      }
    }

    // Ground items (meat, hides, tools)
    for (const g of sim.groundItems) {
      const gx = toScreenFloatX(g.x);
      const gy = toScreenFloatY(g.y);
      if (g.kind === "meat") {
        sprites.draw(ctx, "prop_carcass", gx, gy, Math.ceil(tilePx * 0.72), Math.ceil(tilePx * 0.72));
      } else {
        const cx = gx + tilePx * 0.5;
        const cy = gy + tilePx * 0.55;
        ctx.save();
        ctx.fillStyle =
          g.kind === "hide" || g.kind === "hide_wrap"
            ? "#c99b6d"
            : g.kind === "grass_wrap"
            ? "#9ab858"
            : g.kind === "fur_parka"
            ? "#e6d8c5"
            : g.kind === "spear"
            ? "#d99b38"
            : "#a7b8c9";
        ctx.strokeStyle = "#1a1512";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(3.5, tilePx * 0.16), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Wildlife (smooth continuous float interpolation)
    for (const wl of sim.wildlife) {
      const ix = wl.prevX + (wl.x - wl.prevX) * alpha;
      const iy = wl.prevY + (wl.y - wl.prevY) * alpha;
      const sx = toScreenFloatX(ix) - tilePx * 0.5;
      const sy = toScreenFloatY(iy) - tilePx * 0.5;
      const sp =
        wl.species === "gazelle"
          ? "animal_gazelle"
          : wl.species === "boar"
          ? "animal_boar"
          : "animal_hyena";
      sprites.draw(ctx, sp, sx, sy, Math.ceil(tilePx), Math.ceil(tilePx));
    }

    // Hominids (composable layered sprites with smooth sub-pixel interpolation & stride bob)
    for (const hm of sim.hominids) {
      const ix = hm.prevX + (hm.x - hm.prevX) * alpha;
      const iy = hm.prevY + (hm.y - hm.prevY) * alpha;
      const moving = Math.hypot(hm.x - hm.prevX, hm.y - hm.prevY) > 0.005;
      const bob = moving ? Math.abs(Math.sin(hm.stridePhase)) * tilePx * 0.08 : 0;
      const scale = hm.lifeStage === "child" ? 0.76 : 1.0;
      const drawSize = tilePx * scale;
      const sx = toScreenFloatX(ix) + (tilePx - drawSize) * 0.5;
      const sy = toScreenFloatY(iy) + (tilePx - drawSize) * 0.85 - bob;

      if (hm.id === selectedHominidId) {
        ctx.strokeStyle = "#f4d35e";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(
          sx + drawSize / 2,
          sy + drawSize * 0.86 + bob,
          drawSize * 0.36,
          drawSize * 0.16,
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }

      sprites.draw(ctx, "hominid_body", sx, sy, drawSize, drawSize);
      if (hm.clothing === "grass_wrap") {
        // Woven grass cloak draped across torso
        ctx.save();
        ctx.fillStyle = "rgba(154, 184, 88, 0.9)";
        ctx.fillRect(sx + drawSize * 0.31, sy + drawSize * 0.44, drawSize * 0.38, drawSize * 0.28);
        ctx.strokeStyle = "#5b6e2d";
        ctx.lineWidth = 1;
        ctx.strokeRect(sx + drawSize * 0.31, sy + drawSize * 0.44, drawSize * 0.38, drawSize * 0.28);
        ctx.restore();
      } else if (hm.clothing === "hide_wrap") {
        sprites.draw(ctx, "hominid_hide", sx, sy, drawSize, drawSize);
      } else if (hm.clothing === "fur_parka") {
        sprites.draw(ctx, "hominid_hide", sx, sy, drawSize, drawSize);
        // Pale fur collar & trim
        ctx.save();
        ctx.fillStyle = "rgba(235, 224, 206, 0.92)";
        ctx.fillRect(sx + drawSize * 0.3, sy + drawSize * 0.37, drawSize * 0.4, drawSize * 0.1);
        ctx.fillRect(sx + drawSize * 0.29, sy + drawSize * 0.67, drawSize * 0.42, drawSize * 0.08);
        ctx.restore();
      }
      if (hm.tool === "spear") {
        sprites.draw(ctx, "hominid_tool_spear", sx, sy, drawSize, drawSize);
      } else if (hm.tool === "handaxe" || hm.tool === "chopper") {
        sprites.draw(ctx, "hominid_tool_handaxe", sx, sy, drawSize, drawSize);
      }

      // Carried bundle indicator
      if (hm.carrying.kind) {
        ctx.save();
        ctx.fillStyle = CARRY_COLOR[hm.carrying.kind];
        ctx.strokeStyle = "#181411";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(sx + drawSize * 0.76, sy + drawSize * 0.42, Math.max(3, drawSize * 0.14), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Weather atmospheric tint & animated precipitation
    const weather = sim.weather;
    const tAnim = (sim.tickCount + alpha) * 0.1;
    if (weather === "overcast") {
      ctx.fillStyle = "rgba(32, 38, 46, 0.12)";
      ctx.fillRect(0, 0, w, h);
    } else if (weather === "heatwave") {
      ctx.fillStyle = "rgba(255, 172, 66, 0.12)";
      ctx.fillRect(0, 0, w, h);
    } else if (weather === "rain" || weather === "storm") {
      const heavy = weather === "storm";
      ctx.fillStyle = heavy ? "rgba(18, 28, 44, 0.26)" : "rgba(24, 36, 52, 0.16)";
      ctx.fillRect(0, 0, w, h);
      const count = heavy ? 130 : 70;
      ctx.save();
      ctx.strokeStyle = heavy ? "rgba(185, 212, 240, 0.48)" : "rgba(175, 205, 235, 0.34)";
      ctx.lineWidth = heavy ? 1.4 : 1;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const seed = i * 97.31;
        const rx = ((seed * 13.7 + tAnim * (heavy ? 240 : 140)) % (w + 40)) - 20;
        const ry = ((seed * 29.3 + tAnim * (heavy ? 520 : 380)) % (h + 40)) - 20;
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - (heavy ? 7 : 4), ry + (heavy ? 18 : 12));
      }
      ctx.stroke();
      ctx.restore();
    } else if (weather === "snow" || weather === "blizzard") {
      const heavy = weather === "blizzard";
      ctx.fillStyle = heavy ? "rgba(205, 222, 240, 0.24)" : "rgba(205, 220, 238, 0.10)";
      ctx.fillRect(0, 0, w, h);
      const count = heavy ? 140 : 65;
      ctx.save();
      ctx.fillStyle = heavy ? "rgba(245, 250, 255, 0.78)" : "rgba(240, 248, 255, 0.62)";
      for (let i = 0; i < count; i++) {
        const seed = i * 71.17;
        const drift = Math.sin(tAnim * 1.4 + seed) * (heavy ? 28 : 14);
        const rx = (((seed * 19.1 + tAnim * (heavy ? 190 : 35) + drift) % (w + 20)) + (w + 20)) % (w + 20) - 10;
        const ry = ((seed * 31.7 + tAnim * (heavy ? 150 : 75)) % (h + 20)) - 10;
        const r = heavy ? 2.2 : 1.7;
        ctx.fillRect(rx, ry, r, r);
      }
      ctx.restore();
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
          const cx = toScreenFloatX(b.x + 0.5);
          const cy = toScreenFloatY(b.y + 0.5);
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
        ctx.strokeRect(toScreenTileX(hx), toScreenTileY(hy), tilePx, tilePx);
      } else {
        ctx.beginPath();
        ctx.arc(toScreenFloatX(hx + 0.5), toScreenFloatY(hy + 0.5), hoverRadius * tilePx, 0, Math.PI * 2);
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
