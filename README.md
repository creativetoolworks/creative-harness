# Creative Harness

> Deterministic verification harness, real-pixel visual probe, asset preparation pipeline, and reusable Godot 4 polish kits built for Coding Agents (Codex, Claude Code, Antigravity).

Part of **[Creative Toolworks](https://creativetoolworks.com)** — engineering toolchains that accelerate AI-assisted game, video, and animation production.

- **Website**: [https://creativetoolworks.com](https://creativetoolworks.com)
- **Playable Examples**: [creativetoolworks/game-examples](https://github.com/creativetoolworks/game-examples)

---

## Why Creative Harness?

Coding agents struggle when building interactive visual applications blindly:
- Unit tests cannot tell if a button is covered by an invisible `Control` (`mouse_filter=STOP`, `alpha=0`).
- Headless logic runs cannot tell if a shader renders a broken diagonal artifact or overlapping HUD text.
- Rewriting audio pools, particle bursts, UI juice, and collision verification per project wastes iterations.

**Creative Harness** gives agents a tight, deterministic closed loop:
1. **Cold-Import Gate** — Runs Godot `--import` in an isolated scratch copy first to catch missing `.uid` resources or GDScript parse errors in seconds.
2. **Deterministic Logic Verification** — Runs fixed-tick gameplay assertions with real GUI clicks, keyboard/mouse input, scene reloads, and `--seed` reproducibility.
3. **Real-Pixel Visual Probe & Contact Sheets** — Captures real rendered viewport frames (`--mode visual`) + collision overlays and stitches labeled PNG contact sheets for multimodal visual inspection.
4. **Asset Prep & Quality Control** — Cleans sprite backgrounds, trims/centers frames, checks halo ratios, and generates checkerboard QC sheets.
5. **Reusable Godot 4 Kits** — Drop-in GDScript & GLSL kits for audio pooling/BGM ducking, 2D FX bursts, UI juice, themes, and arena shaders.

---

## Requirements

- **Node.js** `>= 22.0.0` (with `pnpm`)
- **Godot 4** (`godot` in `PATH`, or set `CREATIVE_HARNESS_GODOT=/path/to/godot`)
- **Python 3 + Pillow** (optional, for contact sheet & asset sheet compositing)

---

## Quick Start

```bash
pnpm install
pnpm build

# 1. Verify environment & real-pixel rendering probe
node dist/cli.js doctor --json

# 2. Run built-in self-tests (22 automated checks)
pnpm test

# 3. Verify a Godot 4 project (single script or full suite)
node dist/cli.js verify /path/to/godot-project --suite --mode logic --seed 42 --json
node dist/cli.js verify /path/to/godot-project --suite --mode visual --seed 42 --json
```

---

## CLI Reference

| Command | Description |
|---|---|
| `creative-harness doctor --json` | Checks Godot binary, headless + real-pixel rendering probe, and runtime environment. |
| `creative-harness verify <project> --mode logic\|visual [--test res://tests/...] [--suite] [--seed N] [--timeout MS] [--json]` | Runs cold-import check, executes test script(s), validates zero engine errors, and generates contact sheets in visual mode. |
| `creative-harness asset prep <input> <output> [--bg ...] [--size WxH]` | Cleans solid/chroma backgrounds (including interior holes), trims padding, and reports halo ratio. |
| `creative-harness asset sheet <inputs...> --out <sheet.png>` | Generates a labeled checkerboard contact sheet for inspecting transparency & sprite edges. |

---

## Included Godot 4 Kits (`godot-kits/`)

| Module | File | Highlights |
|---|---|---|
| **Audio Kit** | `godot-kits/audio/sfx_pool.gd` | Polyphonic priority SFX pool, variant combo pitch scaling, 3-stage loop SFX, BGM auto-ducking, Godot 4 `AudioStreamWAV` automatic `loop_end` setup, leak-free exit cleanup. |
| **HUD Juice Kit** | `godot-kits/ui/hud_juice.gd` | Squash-and-stretch button bounce, counter pop animations, sliding banners, Victory (gold) / Defeat (crimson) / Neutral modal styles. |
| **2D FX Kit** | `godot-kits/polish/fx_2d.gd` | One-shot particle bursts, cascading multi-point chain bursts (`spawn_chain_burst`), node pop tweens, zero timer closure leaks. |
| **UI Theme Kit** | `godot-kits/polish/ui_theme.gd` | High-contrast stylized theme builder for crisp light/dark palettes. |
| **Shaders** | `godot-kits/polish/*.gdshader` | GLSL ES 3.0 compatible `arena_grid`, `glow_orb`, `outline_2d`, and `shine_2d` shaders. |

---

## Repository Layout

```text
creative-harness/
├── src/               # TypeScript CLI, verifier orchestrator, asset prep & contact sheet builder
├── godot-harness/     # Injected Godot 4 autoload & test API (clicks, inputs, snapshots, frame capture)
├── godot-kits/        # Reusable Godot 4 audio, UI juice, FX, theme, and shader kits
├── blueprints/        # Lightweight reference blueprint (coin-dash-2d) used for CI self-tests
├── skills/            # Coding Agent skill specification (skills/creative-harness/SKILL.md)
└── tests/             # Self-test suite (22 checks covering red/green GUI bugs, visual mode, assets)
```

---

## License

MIT © [Creative Toolworks](https://creativetoolworks.com)
