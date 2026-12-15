/**
 * Programmatic 32x32 top-down oblique (3/4 view) sprite sheet & atlas generator.
 * Outputs:
 *   public/assets/sprites/sheet.png
 *   public/assets/sprites/atlas.json
 *
 * Any hand-tweaked PNG placed in assets-overrides/<sprite_name>.png is copied
 * into public/assets/sprites/overrides/<sprite_name>.png and referenced in
 * atlas.json so artists can override any generated sprite with Aseprite.
 */
import { deflateSync } from "node:zlib";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TILE = 32;

type RGBA = [number, number, number, number];

class PixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }

  set(x: number, y: number, c: RGBA): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    const idx = (iy * this.width + ix) * 4;
    const a = c[3] / 255;
    if (a >= 1) {
      this.data[idx] = c[0];
      this.data[idx + 1] = c[1];
      this.data[idx + 2] = c[2];
      this.data[idx + 3] = 255;
      return;
    }
    if (a <= 0) return;
    const dstA = (this.data[idx + 3] ?? 0) / 255;
    const outA = a + dstA * (1 - a);
    if (outA <= 0) return;
    this.data[idx] = Math.round((c[0] * a + (this.data[idx] ?? 0) * dstA * (1 - a)) / outA);
    this.data[idx + 1] = Math.round((c[1] * a + (this.data[idx + 1] ?? 0) * dstA * (1 - a)) / outA);
    this.data[idx + 2] = Math.round((c[2] * a + (this.data[idx + 2] ?? 0) * dstA * (1 - a)) / outA);
    this.data[idx + 3] = Math.round(outA * 255);
  }

  fill(c: RGBA): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) this.set(x, y, c);
    }
  }

  rect(x: number, y: number, w: number, h: number, c: RGBA): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) this.set(x + dx, y + dy, c);
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGBA): void {
    const x0 = Math.floor(cx - rx - 1);
    const x1 = Math.ceil(cx + rx + 1);
    const y0 = Math.floor(cy - ry - 1);
    const y1 = Math.ceil(cy + ry + 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1) this.set(x, y, c);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, c: RGBA): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = -Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      this.set(ix0, iy0, c);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  blit(src: PixelBuffer, destX: number, destY: number): void {
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const idx = (y * src.width + x) * 4;
        const a = src.data[idx + 3] ?? 0;
        if (a === 0) continue;
        this.set(destX + x, destY + y, [
          src.data[idx] ?? 0,
          src.data[idx + 1] ?? 0,
          src.data[idx + 2] ?? 0,
          a,
        ]);
      }
    }
  }
}

function hash2d(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

function hex(str: string, a = 255): RGBA {
  const clean = str.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    a,
  ];
}

// --- Pure-TS PNG Encoder ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (CRC_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

function encodePNG(buf: PixelBuffer): Uint8Array {
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, buf.width, false);
  view.setUint32(4, buf.height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = buf.width * 4 + 1;
  const raw = new Uint8Array(stride * buf.height);
  for (let y = 0; y < buf.height; y++) {
    raw[y * stride] = 0; // filter None
    raw.set(buf.data.subarray(y * buf.width * 4, (y + 1) * buf.width * 4), y * stride + 1);
  }
  const compressed = deflateSync(raw, { level: 9 });

  const chunks = [
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", new Uint8Array(compressed)),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    png.set(c, offset);
    offset += c.length;
  }
  return png;
}

// --- Sprite Generators ---

function makeTerrain(
  base: string,
  light: string,
  dark: string,
  accent: string,
  seed: number,
  pattern: "grass" | "water" | "rock" | "snow"
): PixelBuffer {
  const b = new PixelBuffer(TILE, TILE);
  b.fill(hex(base));
  const cLight = hex(light);
  const cDark = hex(dark);
  const cAcc = hex(accent);

  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const r = hash2d(x, y, seed);
      if (pattern === "grass") {
        if (r < 0.14) b.set(x, y, cDark);
        else if (r > 0.88) b.set(x, y, cLight);
        if (r > 0.965 && y > 1) {
          b.set(x, y, cAcc);
          b.set(x, y - 1, cLight);
        }
      } else if (pattern === "water") {
        const wave = Math.sin((x + y * 0.4) * 0.45 + seed) * 0.5 + 0.5;
        if (wave > 0.78 && y % 4 === 1) b.set(x, y, cLight);
        else if (r < 0.12) b.set(x, y, cDark);
        if (r > 0.97) b.set(x, y, cAcc);
      } else if (pattern === "rock") {
        const strata = ((y + Math.floor(x / 6)) % 7 === 0);
        if (strata) b.set(x, y, cDark);
        else if (r > 0.82) b.set(x, y, cLight);
        else if (r < 0.1) b.set(x, y, cAcc);
      } else if (pattern === "snow") {
        if (r < 0.08) b.set(x, y, cDark);
        else if (r > 0.86) b.set(x, y, cLight);
        if (r > 0.98) b.set(x, y, cAcc);
      }
    }
  }
  return b;
}

function makeSprites(): Record<string, PixelBuffer> {
  const sprites: Record<string, PixelBuffer> = {};

  // 1. Terrain tiles
  sprites["terrain_savanna"] = makeTerrain("#b89c56", "#cbb168", "#9d8242", "#d8c47a", 11, "grass");
  sprites["terrain_grass"] = makeTerrain("#678a47", "#7ea359", "#527036", "#98bc6a", 22, "grass");
  sprites["terrain_woodland"] = makeTerrain("#4e6437", "#627a46", "#3d502a", "#7f6845", 33, "grass");
  sprites["terrain_mud"] = makeTerrain("#6d5841", "#826b51", "#554330", "#453525", 44, "rock");
  sprites["terrain_rock"] = makeTerrain("#767572", "#8e8d89", "#5c5b58", "#a4a39e", 55, "rock");
  sprites["terrain_water_shallow"] = makeTerrain("#3c8496", "#58a4b5", "#2d6d7e", "#87cdd8", 66, "water");
  sprites["terrain_water_deep"] = makeTerrain("#24526e", "#356e8f", "#1a3e54", "#5d99b8", 77, "water");
  sprites["terrain_snow"] = makeTerrain("#d8e3ec", "#eef5fa", "#b4c7d9", "#ffffff", 88, "snow");

  // 2. Props & Resources
  {
    // Acacia tree (savanna)
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 26, 9, 4, hex("#000000", 70));
    b.rect(14, 14, 4, 13, hex("#5c4028"));
    b.rect(15, 14, 1, 12, hex("#785638"));
    b.line(15, 16, 10, 11, hex("#5c4028"));
    b.line(17, 16, 22, 11, hex("#5c4028"));
    b.ellipse(16, 10, 12, 5, hex("#3c5c26"));
    b.ellipse(15, 8, 10, 4, hex("#527a34"));
    b.ellipse(14, 7, 7, 2.5, hex("#739c46"));
    sprites["prop_tree_acacia"] = b;
  }
  {
    // Pine tree (highland)
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 27, 8, 3.5, hex("#000000", 75));
    b.rect(14, 21, 4, 7, hex("#4f3522"));
    for (let layer = 0; layer < 3; layer++) {
      const topY = 4 + layer * 5;
      const halfW = 5 + layer * 3;
      for (let dy = 0; dy < 8; dy++) {
        const w = Math.floor((dy / 7) * halfW);
        b.rect(16 - w, topY + dy, w * 2 + 1, 1, dy < 3 ? hex("#3b643b") : hex("#26482b"));
        if (w > 1) b.rect(16 - w, topY + dy, Math.max(1, Math.floor(w * 0.7)), 1, hex("#4c7d49"));
      }
    }
    sprites["prop_tree_pine"] = b;
  }
  {
    // Berry bush
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 25, 9, 4, hex("#000000", 65));
    b.ellipse(16, 19, 9, 7, hex("#2f5728"));
    b.ellipse(14, 16, 7, 5, hex("#457839"));
    b.ellipse(18, 17, 6, 4.5, hex("#3a6930"));
    const berries: [number, number][] = [[11, 17], [15, 14], [19, 16], [13, 21], [20, 20], [16, 18]];
    for (const [bx, by] of berries) {
      b.rect(bx, by, 2, 2, hex("#c92a42"));
      b.set(bx, by, hex("#ff6b7d"));
    }
    sprites["prop_berry_bush"] = b;
  }
  {
    // Flint outcrop
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 25, 10, 4, hex("#000000", 70));
    b.ellipse(16, 20, 9, 6, hex("#474d54"));
    b.ellipse(14, 18, 6, 5, hex("#626b75"));
    b.rect(12, 14, 5, 4, hex("#84909c"));
    b.line(11, 17, 17, 13, hex("#b3c0cc"));
    b.rect(19, 19, 4, 4, hex("#3a3f45"));
    sprites["prop_flint"] = b;
  }
  {
    // Carcass
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 23, 9, 4, hex("#000000", 60));
    b.ellipse(16, 20, 7, 4.5, hex("#8f2d2d"));
    b.ellipse(15, 19, 5, 3, hex("#b84040"));
    b.line(12, 17, 13, 22, hex("#ebe3d5"));
    b.line(15, 16, 16, 22, hex("#ebe3d5"));
    b.line(18, 17, 19, 21, hex("#ebe3d5"));
    sprites["prop_carcass"] = b;
  }

  // 3. Buildings
  {
    // Lit Hearth
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 21, 11, 7, hex("#ff8c1a", 45));
    b.ellipse(16, 22, 9, 5, hex("#2b231d"));
    const stones: [number, number][] = [
      [8, 21], [10, 24], [14, 26], [18, 26], [22, 24], [24, 21], [21, 18], [16, 17], [11, 18],
    ];
    for (const [sx, sy] of stones) {
      b.ellipse(sx, sy, 2.2, 1.8, hex("#7d7871"));
      b.set(sx - 1, sy - 1, hex("#a8a298"));
    }
    b.line(12, 22, 20, 20, hex("#4a2d18"));
    b.line(12, 20, 20, 22, hex("#4a2d18"));
    b.ellipse(16, 18, 4, 5, hex("#e84e1b"));
    b.ellipse(16, 17, 2.8, 4, hex("#ff9e1b"));
    b.ellipse(16, 18, 1.5, 2.4, hex("#fff07c"));
    sprites["bldg_hearth_lit"] = b;
  }
  {
    // Unlit Hearth
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 22, 9, 5, hex("#36312d"));
    const stones: [number, number][] = [
      [8, 21], [10, 24], [14, 26], [18, 26], [22, 24], [24, 21], [21, 18], [16, 17], [11, 18],
    ];
    for (const [sx, sy] of stones) {
      b.ellipse(sx, sy, 2.2, 1.8, hex("#6b6761"));
    }
    b.line(12, 22, 20, 20, hex("#29201a"));
    b.line(12, 20, 20, 22, hex("#29201a"));
    sprites["bldg_hearth_unlit"] = b;
  }
  {
    // Windbreak / Lean-to
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 26, 12, 4, hex("#000000", 70));
    b.rect(6, 14, 20, 11, hex("#63462c"));
    for (let i = 0; i < 6; i++) {
      b.line(7 + i * 3, 13, 5 + i * 3, 25, hex("#87633f"));
    }
    b.rect(7, 12, 18, 4, hex("#a88454"));
    b.rect(10, 20, 12, 6, hex("#261a11"));
    sprites["bldg_windbreak"] = b;
  }
  {
    // Domed Hut
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 26, 13, 5, hex("#000000", 75));
    b.ellipse(16, 18, 12, 10, hex("#8c6b3f"));
    b.ellipse(15, 16, 10, 8, hex("#a88450"));
    b.ellipse(14, 14, 6, 4, hex("#c29f65"));
    b.ellipse(16, 24, 4, 4.5, hex("#241910"));
    sprites["bldg_hut"] = b;
  }
  {
    // Storage Pit
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 21, 11, 7, hex("#6e5339"));
    b.ellipse(16, 21, 8, 5, hex("#362619"));
    b.rect(11, 18, 10, 6, hex("#a68056"));
    b.line(11, 18, 21, 18, hex("#cfb082"));
    sprites["bldg_storage_pit"] = b;
  }
  {
    // Drying Rack
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 26, 11, 3, hex("#000000", 60));
    b.line(7, 26, 10, 11, hex("#6b4a2b"));
    b.line(25, 26, 22, 11, hex("#6b4a2b"));
    b.rect(8, 11, 16, 2, hex("#8a613a"));
    for (const mx of [11, 15, 19]) {
      b.rect(mx, 13, 3, 8, hex("#9c3333"));
      b.rect(mx + 1, 14, 1, 6, hex("#c74e4e"));
    }
    sprites["bldg_drying_rack"] = b;
  }
  {
    // Knapping Spot
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 23, 9, 4.5, hex("#000000", 55));
    b.ellipse(16, 20, 7, 4.5, hex("#7d7c78"));
    b.ellipse(15, 19, 5, 3, hex("#9c9b95"));
    b.rect(10, 23, 2, 2, hex("#b3c0cc"));
    b.rect(21, 22, 2, 2, hex("#84909c"));
    b.rect(17, 25, 2, 1, hex("#b3c0cc"));
    sprites["bldg_knapping_spot"] = b;
  }

  // 4. Hominid Composable Layers
  {
    // Base body (Homo erectus 3/4 silhouette)
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 27, 6, 2.5, hex("#000000", 80));
    // Legs
    b.rect(13, 20, 2, 7, hex("#9e6e4b"));
    b.rect(17, 20, 2, 7, hex("#8a5d3d"));
    // Torso
    b.rect(12, 12, 8, 9, hex("#b07d56"));
    b.rect(13, 13, 5, 7, hex("#c28e65"));
    // Arms
    b.rect(10, 13, 2, 7, hex("#9e6e4b"));
    b.rect(20, 13, 2, 7, hex("#8a5d3d"));
    // Head + hair + brow
    b.ellipse(16, 8, 4, 4, hex("#b07d56"));
    b.ellipse(16, 6.5, 4, 2.2, hex("#2b1e16"));
    b.rect(14, 8, 1, 1, hex("#1c140e"));
    b.rect(17, 8, 1, 1, hex("#1c140e"));
    sprites["hominid_body"] = b;
  }
  {
    // Hide wrap overlay
    const b = new PixelBuffer(TILE, TILE);
    b.rect(12, 13, 8, 8, hex("#7a5a3a"));
    b.rect(13, 14, 5, 5, hex("#96714b"));
    b.line(12, 13, 19, 19, hex("#573d24"));
    sprites["hominid_hide"] = b;
  }
  {
    // Handaxe overlay
    const b = new PixelBuffer(TILE, TILE);
    b.rect(21, 17, 3, 4, hex("#8b98a6"));
    b.set(22, 16, hex("#c4d1de"));
    sprites["hominid_tool_handaxe"] = b;
  }
  {
    // Spear overlay
    const b = new PixelBuffer(TILE, TILE);
    b.line(21, 24, 26, 6, hex("#6e4b2a"));
    b.line(25, 8, 26, 5, hex("#362619"));
    b.set(26, 5, hex("#c4d1de"));
    sprites["hominid_tool_spear"] = b;
  }
  {
    // Carried resources
    const food = new PixelBuffer(TILE, TILE);
    food.ellipse(10, 16, 3, 2.5, hex("#b83540"));
    food.set(9, 15, hex("#ff7582"));
    sprites["hominid_carry_food"] = food;

    const wood = new PixelBuffer(TILE, TILE);
    wood.rect(7, 15, 6, 3, hex("#6e4928"));
    wood.line(7, 16, 12, 16, hex("#96683e"));
    sprites["hominid_carry_wood"] = wood;

    const stone = new PixelBuffer(TILE, TILE);
    stone.ellipse(10, 16, 3, 2.5, hex("#77838f"));
    stone.set(9, 15, hex("#b3c0cc"));
    sprites["hominid_carry_stone"] = stone;
  }

  // 5. Wildlife
  {
    // Gazelle
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 26, 8, 3, hex("#000000", 65));
    b.rect(11, 20, 2, 6, hex("#9e794c"));
    b.rect(19, 20, 2, 6, hex("#87653e"));
    b.ellipse(16, 18, 7, 4, hex("#c99d63"));
    b.ellipse(16, 17, 5, 2.5, hex("#deb478"));
    b.rect(20, 12, 3, 6, hex("#c99d63"));
    b.ellipse(23, 12, 3, 2, hex("#deb478"));
    b.line(22, 10, 20, 6, hex("#3d2f22"));
    b.line(23, 10, 22, 6, hex("#3d2f22"));
    sprites["animal_gazelle"] = b;
  }
  {
    // Boar
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 26, 8, 3, hex("#000000", 70));
    b.rect(11, 21, 2, 5, hex("#3d2e26"));
    b.rect(19, 21, 2, 5, hex("#3d2e26"));
    b.ellipse(16, 18, 8, 5, hex("#594236"));
    b.ellipse(15, 16, 6, 3, hex("#705546"));
    b.rect(23, 18, 2, 2, hex("#f0e6d2")); // tusk
    sprites["animal_boar"] = b;
  }
  {
    // Predator (Hyena / Big Cat)
    const b = new PixelBuffer(TILE, TILE);
    b.ellipse(16, 26, 9, 3, hex("#000000", 75));
    b.rect(10, 20, 2, 6, hex("#6b533b"));
    b.rect(19, 19, 2, 7, hex("#57422e"));
    b.ellipse(15, 18, 8, 4.5, hex("#8f6f4d"));
    b.ellipse(22, 14, 4, 3.5, hex("#7d5f40"));
    b.set(24, 13, hex("#ffcf40")); // eye
    // spots
    b.rect(12, 17, 2, 2, hex("#3d2b1c"));
    b.rect(16, 16, 2, 2, hex("#3d2b1c"));
    b.rect(14, 19, 2, 2, hex("#3d2b1c"));
    sprites["animal_hyena"] = b;
  }

  return sprites;
}

function main() {
  const root = join(import.meta.dir, "..");
  const outDir = join(root, "public/assets/sprites");
  const overridesSrcDir = join(root, "assets-overrides");
  const overridesOutDir = join(outDir, "overrides");
  mkdirSync(outDir, { recursive: true });

  const sprites = makeSprites();
  const names = Object.keys(sprites);
  const cols = 8;
  const rows = Math.ceil(names.length / cols);

  const sheet = new PixelBuffer(cols * TILE, rows * TILE);
  const frames: Record<
    string,
    { x: number; y: number; w: number; h: number; override?: string }
  > = {};

  names.forEach((name, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = col * TILE;
    const y = row * TILE;
    const sprite = sprites[name];
    if (sprite) sheet.blit(sprite, x, y);

    const overrideFile = join(overridesSrcDir, `${name}.png`);
    if (existsSync(overrideFile)) {
      mkdirSync(overridesOutDir, { recursive: true });
      cpSync(overrideFile, join(overridesOutDir, `${name}.png`));
      frames[name] = { x, y, w: TILE, h: TILE, override: `assets/sprites/overrides/${name}.png` };
    } else {
      frames[name] = { x, y, w: TILE, h: TILE };
    }
  });

  const pngBytes = encodePNG(sheet);
  writeFileSync(join(outDir, "sheet.png"), pngBytes);
  writeFileSync(
    join(outDir, "atlas.json"),
    JSON.stringify({ sheet: "assets/sprites/sheet.png", tileSize: TILE, frames }, null, 2)
  );

  console.log(
    `Generated ${names.length} 32x32 sprites (${sheet.width}x${sheet.height}px, ${pngBytes.length} bytes) -> public/assets/sprites/sheet.png`
  );
}

main();
