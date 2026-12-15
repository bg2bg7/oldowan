import { join } from "node:path";
import { existsSync } from "node:fs";

const root = join(import.meta.dir, "..");
const pub = join(root, "public");
const dist = join(root, "dist");

async function bundle() {
  const result = await Bun.build({
    entrypoints: [join(root, "src/main.tsx")],
    outdir: dist,
    target: "browser",
    minify: false,
    sourcemap: "inline",
    naming: "main.js",
  });
  if (!result.success) {
    console.error("Bundle error:", result.logs);
  }
  return result.success;
}

await bundle();

const port = Number(process.env.PORT ?? 3000);
Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    let pathname = url.pathname;
    if (pathname === "/") pathname = "/index.html";

    if (pathname === "/main.js") {
      await bundle();
      return new Response(Bun.file(join(dist, "main.js")), {
        headers: { "Content-Type": "application/javascript; charset=utf-8" },
      });
    }

    const pubFile = join(pub, pathname);
    if (existsSync(pubFile)) {
      return new Response(Bun.file(pubFile));
    }

    return new Response("Not Found", { status: 404 });
  },
});

console.log(`Dev server listening on http://localhost:${port}`);
