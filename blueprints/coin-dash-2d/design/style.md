# Coin Dash 2D — Visual & Asset Style

- **Viewport**: `640x360` (16:9 integer-friendly 2D canvas), `GL Compatibility` renderer.
- **Sprite Scale & Anchors**:
  - `player.png`: `32x32` centered sprite, `24x24` collision box.
  - `coin.png`: `24x24` centered sprite, `18x18` pickup area.
  - `hazard.png`: `32x32` centered sprite, `24x24` hurt area.
  - `wall.png`: `32x32` tileable border block.
- **Skins**:
  - `default`: Warm emerald adventurer, golden coin, crimson spike-slime, slate dungeon floor.
  - `neon`: Cyan cyber-runner, magenta energy core, amber plasma drone, deep synthwave arena.
- **UI Layout**:
  - Top HUD bar sits inside `y: 8..36` with generous padding (`x: 16..624`), never overlapping center modal panels.
  - All decorative backdrops strictly use `mouse_filter = IGNORE (2)`.
