# Coin Dash 2D — Game Plan

## Core Loop
- **Genre**: Top-down 2D arcade collector (1-screen arena).
- **Controls**: Arrow keys / WASD (`move_left`, `move_right`, `move_up`, `move_down`).
- **Objective**: Collect all 3 coins (`+10` score each) to reach `victory`.
- **Hazard**: Avoid the patrolling hazard; touching it enters `game_over`.
- **Restart**: Clicking `RestartButton` on either `game_over` or `victory` resets `score = 0`, restores all 3 coins, resets player & hazard positions, and increments `run_count`.

## Verification Invariants
1. Starts in `phase = "title"`; `HUD` labels never overlap or clip outside the `640x360` viewport.
2. Real GUI click on `StartButton` (`test_id = "start_button"`) transitions `title -> playing`.
3. Collecting a coin increases `score` by exactly `10` and hides/disables that coin.
4. Touching the hazard enters `phase = "game_over"`.
5. Real GUI click on `RestartButton` (`test_id = "restart_button"`) resets `score = 0`, `coins_remaining = 3`, `run_count += 1`.
6. Collecting a coin AFTER restart increases `score` by `10` (not `20`, proving no duplicate signal leak).
7. Collecting all 3 coins enters `phase = "victory"`.
8. Swapping skin (`default` -> `neon`) preserves all hitboxes, coin pickup, hazard collision, and UI layout.
