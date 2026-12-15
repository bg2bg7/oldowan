<p align="center">
  <img src="./assets/banner.jpg" alt="Oldowan — Early Stone Age Prehistoric Village Management Simulation" width="100%" />
</p>

# Oldowan

**Play live in your browser:** **[https://bg2bg7.github.io/oldowan/](https://bg2bg7.github.io/oldowan/)**

**Oldowan** is an open-source (AGPLv3) prehistoric village management simulation built with **TypeScript + Bun**, **HTML5 Canvas 2D**, and **Preact**. Begin in **Olduvai Gorge** as *Homo erectus*—the root of the campaign before branching into other real-life hominid lineages—and guide your band through seasons, fire mastery, stone knapping, predators, and unforgiving biomes.

---

## Core Features

- **Olduvai Gorge Tutorial & Biome-Driven Survival:** Different environments demand completely different strategies—from the seasonal dry spells and nocturnal predators of **Olduvai Gorge** and **Highland Woodland** to the **Arctic Frontier**, where there are no rival hominids at all and survival becomes high-stakes solitaire against cold and calorie math.
- **Hominid Subspecies Point-Buy Builder:** Start with the balanced *Homo erectus* preset or customize **7 biological axes** (*Metabolism, Thermoregulation, Cognition, Endurance, Strength, Dexterity, Sociality*) plus optional quirks and name your own subspecies.
- **Indirect Village Management, Classic Sprite-Art RTS UI:** Autonomous hominids with individual needs (*hunger, hydration, warmth, rest, health*) guided via painted work zones, job priority matrices, production targets, clickable camera-jump alerts, minimap, and `0× / 1× / 2× / 4×` speed controls.
- **Fixed Paleolithic Tech Tree:** Activity-driven **Insight** unlocks progression from *Oldowan Flakes* to *Acheulean Handaxes*, *Fire Harnessing*, *Fire-Hardened Spears*, *Hide Scraping*, *Cooking*, *Food Drying*, *Huts & Storage Pits*, and *Cooperative Persistence Hunting*.
- **Built-In Map Editor:** Seeded procedural map generator + manual terrain/resource/start-camp brushes + survival profile sliders + JSON export/import + one-click **Playtest Map**.
- **Programmatic 32×32 Sprite Pipeline:** `tools/gen-sprites.ts` generates crisp 3/4 oblique pixel-art PNG atlases at build time, with drop-in hand-tweaked PNG overrides in `assets-overrides/`.
- **Browser Persistence:** Automatic background saving to IndexedDB plus one-click `.json` save export/import.

---

## Quick Controls

- **Left-click:** Select hominid / place building / paint work zone
- **Right-drag / Middle-drag / WASD / Arrow keys:** Pan camera
- **Mouse wheel:** Zoom in / out
- **Space:** Pause / Resume
- **Escape:** Cancel active tool / close modal

---

## Development

Requires [Bun](https://bun.sh/).

```bash
bun install          # Install dependencies
bun run gen:sprites  # Generate 32x32 PNG sprite sheet + atlas.json
bun run dev          # Start local dev server (http://localhost:3000)
bun run build        # Build static GitHub Pages bundle into dist/
bun test             # Run headless simulation & mapgen unit tests
bun run typecheck    # Strict TypeScript typecheck
```

### Overriding Sprites
Drop any hand-tweaked 32×32 PNG (e.g., from Aseprite) into `assets-overrides/<sprite_name>.png` and re-run `bun run gen:sprites`. It automatically overrides the procedurally generated frame in `atlas.json`.

---

## License

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0-or-later)**. See [LICENSE](./LICENSE) for details.
