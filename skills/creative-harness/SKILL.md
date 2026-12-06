---
name: creative-harness
description: Deterministic Godot 4 verification harness and 2D blueprint workflow for Coding Agents (Codex / Claude Code). Use when building, modifying, debugging, or verifying Godot 4 games with real GUI input, state assertions, collision overlays, and contact-sheet visual inspection.
---

# creative-harness

`creative-harness` gives you deterministic execution, cold-import integrity checks, real GUI input hit-testing, and multimodal visual evidence for native Godot 4 projects without wrapping native engine commands.

## Core Discipline

1. **Edit native Godot files directly** (`project.godot`, `.tscn`, `.gd`, `assets/`). Use native `godot`, `blender`, and `ffmpeg` commands directly whenever you don't need harness verification.
2. **Never claim a game works without running `verify`.**
   - Use `--mode logic` for fast headless logic/UI-routing iteration.
   - Use `--mode visual` after any visual, layout, camera, collision, or asset change — and **open `contactSheetPath` (or raw `frames[].path` when `contactSheet.status != "labeled"`) plus any failing `framePath` before reporting done**.
3. **Always `await` every `h.assert_*` call**, and **never bypass GUI input** in tests (use `h.assert_click_triggers(...)` or `h.click_control(...)`, never call `_on_restart_pressed()` directly).

## Commands

```bash
# 1. Check Godot 4, FFmpeg, export templates, and real-pixel rendering
creative-harness doctor --json

# 2. Fast headless check (cold import + scene instantiation + real GUI & gameplay assertions)
creative-harness verify <project-dir> --mode logic --json

# 3. Full visual check (real renderer frames, collision overlay, and contact sheet)
creative-harness verify <project-dir> --mode visual --json

# 4. Run full multi-script test suite with deterministic seed
creative-harness verify <project-dir> --suite --mode logic --seed 42 --json

# 5. Studio-grade sprite cutout, defringe, anchor-fit, and checkerboard QC
creative-harness asset prep <raw-image> --out assets/sprites/hero.png --size 128x128 --anchor bottom-center --json
creative-harness asset sheet assets/sprites --out previews/asset_sheet.png --json

# Optional flags:
#   --test res://tests/verify_custom.gd   Run a specific native Godot test script
#   --suite                               Discover and run all tests/verify_*.gd scripts
#   --seed 42                             Inject deterministic RNG seed before test starts
#   --renderer gl_compatibility           Override project's configured renderer
#   --timeout 60000                       Override timeout (ms)
#   --out <dir>                           Write run artifacts to custom directory
#   --skip-cold-import                    Reuse existing .godot/ cache for fast hot loops
```

Exit codes: `0` = passed, `1` = verification/runtime failed, `2` = invalid arguments, `3` = Godot 4 missing/invalid.

## Onboarding Any Godot 4 Project (Zero Mutation)

`creative-harness verify` copies the project into an isolated temp directory outside the repo, runs cold `--import`, injects the runtime probe only into the throwaway copy, and isolates `user://` saves. Your project's `project.godot` and `override.cfg` are never modified.

1. Tag key UI controls with stable IDs (`btn.set_meta("test_id", "restart_button")` or group `"test:restart_button"`).
2. Optionally expose `func get_harness_state() -> Dictionary` on scenes so failure reports include before/after gameplay state.
3. Add `tests/verify_main.gd`:

```gdscript
extends RefCounted

func run(h) -> void:
	await h.capture_frame("title")
	# For multi-scene games (change_scene_to_file), pass a Callable state provider or use wait_for_scene():
	var state_fn := func(): return h.snapshot_state()
	await h.assert_click_triggers("start_game", "start_button", func(): return h.tree.current_scene.phase == "playing", 30, state_fn)
	await h.hold_action("move_right", 40)
	await h.capture_frame("playing")
	await h.capture_collision_frame("playing_collisions")
	await h.assert_eq("score_increased", h.tree.current_scene.score, 10)
```

## Harness API (`h`) Quick Reference

- **Timing & Scenes**: `await h.wait_ticks(n)`, `await h.wait_frames(n)`, `await h.wait_until(pred, max_ticks)`, `await h.wait_for_scene("level1.tscn", max_ticks)`, `await h.reload_current_scene()`, `h.set_time_scale(scale)` (auto-resets to `1.0` on exit), `h.set_seed(val)`
- **Input**: `await h.click_control(selector)`, `await h.move_mouse_to(pos)`, `await h.hold_mouse_button(pos, ticks, btn)`, `await h.hold_action(action, ticks)`, `await h.hold_actions(["up", "boost"], ticks)`, `await h.press_action(action, hold_ticks)`, `await h.wait_until_and_press(pred, action, max_ticks)`
- **Performance**: `h.get_perf_stats()` (`fps`, `frameTimeMs`, `objectCount`, `nodeCount`, `orphanNodes`)
- **Visual**: `await h.capture_frame(label, "player", allow_black=false)`, `await h.capture_collision_frame(label)`, `await h.capture_burst(label, count=3, step_frames=4)`
- **Layout**: `h.check_ui_bounds_and_overlaps(["score_label", "status_label", "start_button"])`
- **Assertions (always `await`)**: `await h.assert_eq(name, actual, expected)`, `await h.assert_true(name, cond, msg)`, `await h.assert_near(name, actual, expected, tol)`, `await h.assert_click_triggers(name, selector, expect_fn, max_ticks, state_provider)`

## Reading Failure Reports

When `verify --json` returns `ok: false`, check `failedPhase` first:
1. `cold_import` → broken `.uid`, moved script/texture, or parse error in `coldImport.errors` + `stderrLogPath`.
2. `logic` → inspect failed `assertions[]`: `actualHitControl` / `nativeHoveredControl` (catches invisible `mouse_filter=STOP` overlays), `beforeState` vs `afterState`, `tick`, and open raw `framePath`.
3. `visual` → blank/missing player frame or `visualStatus == "unverified"` (graphics session unavailable).
4. `protocol` → crash/signal, missing `done.json`, or assertion count mismatch; check `exitCode`, `signal`, `engineErrors`, `stderrLogPath`.

## Visual Polish & Art Direction Standard (No Programmer Art!)

For any game, animation, or video meant to look refined and commercial:
1. **Lock a Style Anchor first**: Generate/select 1 hero background or style sheet first, then generate all characters, props, and icons referencing that Style Anchor on a clean solid studio backdrop (`#FFFFFF` or `#FF00FF`) with crisp dark outlines.
2. **Always run `creative-harness asset prep` + inspect `asset_sheet.png`**: Automatically flood-fill removes the exterior backdrop (preserving interior eye/highlight whites), defringes halos, trims & aligns to `--anchor`, and checks `clippedEdges` / `haloRatio`.
3. **Never ship default grey Godot UI or flat `ColorRect` scenes**: Drop in `godot-kits/polish/` (`ui_theme.gd` styled panels/buttons + outlined typography, `shine_2d.gdshader` / `outline_2d.gdshader` / `glow_orb.gdshader` / `arena_grid.gdshader`, `fx_2d.gd` particle bursts, chain-bursts & pop-scale juice), `godot-kits/ui/hud_juice.gd` (button bounce, score pop, banner slide-in, distinct victory/defeat panel styles), and `godot-kits/audio/sfx_pool.gd` (8-channel polyphonic priority SFX pool, variant combo pitch ramp, looping SFX channel, and auto-ducking BGM).
4. **Art-Gate Checklist on `contactSheetPath`**: Before reporting done, visually verify: (a) no default grey UI, (b) crisp foreground/background separation, (c) zero white/colored cutout halo, (d) cohesive palette, (e) visible particle/motion feedback on key gameplay actions.

## Starting from Blueprint

Copy `blueprints/coin-dash-2d/` as a clean starting point: keep `design/` (`plan.md`, `style.md`, `assets.csv`), gameplay scripts, and swappable `assets/skins/` separated so visual swaps never break gameplay tests.
