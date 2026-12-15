/**
 * Loads the generated 32x32 PNG sprite sheet, atlas.json, and any hand-tweaked overrides.
 */

export interface SpriteFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  override?: string;
}

export interface SpriteAtlasData {
  sheet: string;
  tileSize: number;
  frames: Record<string, SpriteFrame>;
}

export class SpriteStore {
  private sheet: HTMLImageElement | null = null;
  private overrides = new Map<string, HTMLImageElement>();
  private frames: Record<string, SpriteFrame> = {};
  tileSize = 32;
  loaded = false;

  async load(): Promise<void> {
    const res = await fetch("./assets/sprites/atlas.json");
    if (!res.ok) throw new Error(`Failed to load sprite atlas: ${res.status}`);
    const data = (await res.json()) as SpriteAtlasData;
    this.tileSize = data.tileSize;
    this.frames = data.frames;

    this.sheet = await loadImage(`./${data.sheet}`);

    const overridePromises: Promise<void>[] = [];
    for (const [name, frame] of Object.entries(this.frames)) {
      if (frame.override) {
        overridePromises.push(
          loadImage(`./${frame.override}`).then((img) => {
            this.overrides.set(name, img);
          })
        );
      }
    }
    await Promise.all(overridePromises);
    this.loaded = true;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    name: string,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): void {
    const ov = this.overrides.get(name);
    if (ov) {
      ctx.drawImage(ov, dx, dy, dw, dh);
      return;
    }
    if (!this.sheet) return;
    const f = this.frames[name];
    if (!f) return;
    ctx.drawImage(this.sheet, f.x, f.y, f.w, f.h, dx, dy, dw, dh);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}
