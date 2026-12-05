extends RefCounted

func run(h) -> void:
	var main: Node = h.tree.current_scene
	await h.capture_frame("title")
	await h.assert_eq("starts_in_title", main.phase, "title")

	# 1. Start via real GUI click
	await h.assert_click_triggers(
		"start_button_enters_playing",
		"start_button",
		func(): return main.phase == "playing",
		30,
		main
	)
	await h.capture_frame("playing_start")

	# 2. Hold move_right until player hits hazard -> game_over
	await h.hold_action("move_right", 55)
	var hit_game_over: bool = await h.wait_until(func(): return main.phase == "game_over", 30)
	await h.capture_frame("game_over")
	await h.assert_true("hazard_triggers_game_over", hit_game_over, "Expected player moving right to hit Hazard and enter game_over", {
		"afterState": h.snapshot_state(main),
	})

	# 3. Click RestartButton via real GUI input -> expect phase == playing & score == 0
	await h.assert_click_triggers(
		"restart_button_resets_game",
		"restart_button",
		func(): return main.phase == "playing" and main.score == 0 and main.run_count == 2,
		30,
		main
	)
	await h.capture_frame("after_restart")
