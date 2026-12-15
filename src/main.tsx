import { render } from "preact";
import { SpriteStore } from "./render/sprites";
import { App } from "./ui/App";

async function boot() {
  const sprites = new SpriteStore();
  await sprites.load();
  const root = document.getElementById("app");
  if (root) {
    render(<App sprites={sprites} />, root);
  }
}

boot().catch((err) => {
  console.error("Failed to boot Oldowan:", err);
  const root = document.getElementById("app");
  if (root) {
    root.innerHTML = `<pre style="color:#ff8080;padding:20px">Boot error: ${String(err)}</pre>`;
  }
});
