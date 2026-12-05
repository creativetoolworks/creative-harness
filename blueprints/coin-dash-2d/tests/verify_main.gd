extends RefCounted

func _steer_toward(h, main: Node, target: Vector2, tolerance: float = 10.0, max_ticks: int = 180) -> bool:
	for _i in range(max_ticks):
		if main.phase != "playing":
			return false
		var p: Vector2 = main.player.position
		var dx := target.x - p.x
		var dy := target.y - p.y
		if absf(dx) <= tolerance and absf(dy) <= tolerance:
			Input.action_release("move_right")
			Input.action_release("move_left")
			Input.action_release("move_down")
			Input.action_release("move_up")
			return true
		if dx > tolerance * 0.5:
			Input.action_press("move_right")
			Input.action_release("move_left")
		elif dx < -tolerance * 0.5:
			Input.action_press("move_left")
			Input.action_release("move_right")
		else:
			Input.action_release("move_right")
			Input.action_release("move_left")

		if dy > tolerance * 0.5:
			Input.action_press("move_down")
			Input.action_release("move_up")
		elif dy < -tolerance * 0.5:
			Input.action_press("move_up")
			Input.action_release("move_down")
		else:
			Input.action_release("move_down")
			Input.action_release("move_up")
		await h.wait_ticks(1)

	Input.action_release("move_right")
	Input.action_release("move_left")
	Input.action_release("move_down")
	Input.action_release("move_up")
	return false

func run(h) -> void:
	var main: Node = h.tree.current_scene
	await h.capture_frame("title")

	# 1. HUD bounds & overlap check
	var ui_check: Dictionary = h.check_ui_bounds_and_overlaps(["score_label", "status_label", "start_button"])
	await h.assert_true("ui_no_overlap_on_title", ui_check["ok"], str(ui_check["issues"]))

	# 2. Start via real GUI click
	await h.assert_click_triggers(
		"start_game_via_click",
		"start_button",
		func(): return main.phase == "playing" and main.run_count == 1,
		30,
		main
	)
	await h.capture_frame("playing_start")
	await h.capture_collision_frame("playing_collisions")

	# 3. Collect Coin 1 at (240, 192)
	await _steer_toward(h, main, Vector2(240, 192), 8.0, 90)
	await h.wait_ticks(3)
	await h.assert_eq("collect_first_coin", main.score, 10, {"afterState": h.snapshot_state(main)})
	await h.capture_frame("after_coin1")

	# 4. Walk into patrolling hazard to trigger game_over
	for _step in range(180):
		if main.phase == "game_over":
			break
		var hp: Vector2 = main.hazard.position
		var p: Vector2 = main.player.position
		Input.action_press("move_right") if hp.x > p.x + 4 else Input.action_release("move_right")
		Input.action_press("move_left") if hp.x < p.x - 4 else Input.action_release("move_left")
		Input.action_press("move_down") if hp.y > p.y + 4 else Input.action_release("move_down")
		Input.action_press("move_up") if hp.y < p.y - 4 else Input.action_release("move_up")
		await h.wait_ticks(1)
	Input.action_release("move_right")
	Input.action_release("move_left")
	Input.action_release("move_down")
	Input.action_release("move_up")
	await h.wait_ticks(3)
	await h.assert_eq("hazard_causes_game_over", main.phase, "game_over", {"afterState": h.snapshot_state(main)})
	await h.capture_frame("game_over")

	# 5. Restart via real GUI click -> clean reset
	await h.assert_click_triggers(
		"restart_resets_state",
		"restart_button",
		func(): return main.phase == "playing" and main.score == 0 and main.run_count == 2,
		30,
		main
	)
	await h.wait_ticks(3)
	var st_after_restart: Dictionary = h.snapshot_state(main)
	await h.assert_eq("coins_restored_after_restart", st_after_restart["coins_remaining"], 3)

	# 6. Collect all 3 coins after restart (also verifies no duplicate-signal double scoring!)
	await _steer_toward(h, main, Vector2(240, 192), 8.0, 90)
	await h.wait_ticks(3)
	await h.assert_eq("no_double_score_after_restart", main.score, 10, {"afterState": h.snapshot_state(main)})

	await _steer_toward(h, main, Vector2(240, 112), 8.0, 90)
	await h.wait_ticks(3)
	await _steer_toward(h, main, Vector2(440, 112), 8.0, 120)
	await h.wait_ticks(5)
	await h.assert_eq("collect_all_reaches_victory", main.phase, "victory", {"afterState": h.snapshot_state(main)})
	await h.assert_eq("final_victory_score", main.score, 30)
	await h.capture_frame("victory")
