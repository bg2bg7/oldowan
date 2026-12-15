import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const pub = join(root, "public");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// Copy static public assets (index.html, styles.css, generated sprite atlases)
cpSync(pub, dist, { recursive: true });

const result = await Bun.build({
  entrypoints: [join(root, "src/main.tsx")],
  outdir: dist,
  target: "browser",
  minify: true,
  sourcemap: "linked",
  naming: "main.js",
});

if (!result.success) {
  console.error("Build failed:");
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

console.log(`Built static bundle to ${dist} (${result.outputs.length} output files)`);
if (!existsSync(join(dist, "assets/sprites/atlas.json"))) {
  console.warn("Warning: assets/sprites/atlas.json not found. Run bun run gen:sprites first.");
}
