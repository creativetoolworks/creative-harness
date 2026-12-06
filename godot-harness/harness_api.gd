extends RefCounted

var run_id := ""
var out_dir := ""
var mode := "logic"
var seed_value := -1
var tree: SceneTree
var tick := 0

var assertions: Array = []
var frames: Array = []
var engine_errors: Array = []
var pending_captures := 0

var _frame_seq := 0
var _held_mouse_mask: int = 0
var _held_actions: Dictionary = {}

func _append_event(event_type: String, payload: Dictionary) -> void:
	if out_dir == "":
		return
	var ev_path := out_dir.path_join("events.jsonl")
	var f := FileAccess.open(ev_path, FileAccess.READ_WRITE)
	if f == null:
		f = FileAccess.open(ev_path, FileAccess.WRITE)
	if f == null:
		return
	f.seek_end()
	f.store_line(JSON.stringify({"runId": run_id, "type": event_type, "tick": tick, "data": payload}))
	f.flush()
	f.close()

const _HARNESS_DETAIL_KEYS := [
	"message",
	"expected",
	"actual",
	"clickPos",
	"intendedControl",
	"actualHitControl",
	"nativeHoveredControl",
	"fallbackHitControl",
	"beforeState",
	"afterState",
	"framePath",
]

func _mouse_filter_name(mf: int) -> String:
	match mf:
		Control.MOUSE_FILTER_STOP:
			return "STOP"
		Control.MOUSE_FILTER_PASS:
			return "PASS"
		Control.MOUSE_FILTER_IGNORE:
			return "IGNORE"
		_:
			return str(mf)

func _describe_control(ctrl: Control) -> Dictionary:
	var r := ctrl.get_global_rect()
	var alpha := ctrl.modulate.a * ctrl.self_modulate.a
	if ctrl is ColorRect:
		alpha *= (ctrl as ColorRect).color.a
	return {
		"path": str(ctrl.get_path()),
		"className": ctrl.get_class(),
		"mouseFilter": _mouse_filter_name(ctrl.mouse_filter),
		"visible": ctrl.is_visible_in_tree(),
		"modulateAlpha": snapped(alpha, 0.001),
		"globalRect": [
			snapped(r.position.x, 0.1),
			snapped(r.position.y, 0.1),
			snapped(r.size.x, 0.1),
			snapped(r.size.y, 0.1),
		],
	}

func wait_ticks(n: int) -> void:
	for _i in range(maxi(1, n)):
		await tree.physics_frame

func wait_frames(n: int) -> void:
	for _i in range(maxi(1, n)):
		await tree.process_frame

func wait_until(predicate: Callable, max_ticks: int = 180) -> bool:
	for _i in range(maxi(1, max_ticks)):
		if bool(predicate.call()):
			return true
		await tree.physics_frame
	return bool(predicate.call())

func wait_for_scene(scene_path_or_suffix: String, max_ticks: int = 120) -> bool:
	return await wait_until(func():
		if tree == null or tree.current_scene == null or not is_instance_valid(tree.current_scene):
			return false
		var p := tree.current_scene.scene_file_path
		return p == scene_path_or_suffix or p.ends_with(scene_path_or_suffix)
	, max_ticks)

func set_time_scale(scale: float) -> void:
	# Clamp to safe range and scale max_physics_steps_per_frame so software renderers stay fast
	var s := clampf(scale, 0.25, 16.0)
	Engine.time_scale = s
	Engine.max_physics_steps_per_frame = clampi(int(ceil(s * 8.0)), 8, 64)

func set_seed(val: int) -> void:
	seed_value = val
	seed(val)

func reload_current_scene(wait_ticks_after: int = 4) -> bool:
	if tree == null:
		return false
	var err := tree.reload_current_scene()
	if err != OK:
		engine_errors.append("reload_current_scene failed (err=%d)" % err)
		return false
	await wait_frames(3)
	await wait_ticks(maxi(1, wait_ticks_after))
	return true

func get_perf_stats() -> Dictionary:
	return {
		"fps": snapped(Performance.get_monitor(Performance.TIME_FPS), 0.1),
		"frameTimeMs": snapped(Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0, 0.01),
		"objectCount": int(Performance.get_monitor(Performance.OBJECT_COUNT)),
		"nodeCount": int(Performance.get_monitor(Performance.OBJECT_NODE_COUNT)),
		"orphanNodes": int(Performance.get_monitor(Performance.OBJECT_ORPHAN_NODE_COUNT)),
	}

func wait_until_and_press(predicate: Callable, action_name: String, max_ticks: int = 240, hold_ticks: int = 3) -> bool:
	var matched := await wait_until(predicate, max_ticks)
	if not matched:
		return false
	await press_action(action_name, hold_ticks)
	return true

func snapshot_state(provider = null) -> Dictionary:
	if provider is Callable:
		var res = (provider as Callable).call()
		if typeof(res) == TYPE_DICTIONARY:
			return (res as Dictionary).duplicate(true)
		return {"value": res}

	var target: Object = provider
	if target == null and tree != null and tree.current_scene != null:
		target = tree.current_scene
	if target != null and is_instance_valid(target) and target.has_method("get_harness_state"):
		var st = target.call("get_harness_state")
		if typeof(st) == TYPE_DICTIONARY:
			return (st as Dictionary).duplicate(true)
	var fallback := {}
	if tree != null and tree.current_scene != null and is_instance_valid(tree.current_scene):
		fallback["scene"] = tree.current_scene.scene_file_path
		fallback["sceneName"] = tree.current_scene.name
	return fallback

func _collect_controls(node: Node, out: Array) -> void:
	if node is Control:
		out.append(node)
	for child in node.get_children():
		_collect_controls(child, out)

func find_control(selector: String) -> Dictionary:
	if selector.begins_with("/"):
		var n := tree.root.get_node_or_null(selector)
		if n is Control:
			return {"ok": true, "control": n, "matches": [str(n.get_path())], "error": ""}
		return {"ok": false, "control": null, "matches": [], "error": "Control not found at path: %s" % selector}

	var all_controls: Array = []
	_collect_controls(tree.root, all_controls)
	var matched: Array = []
	for c in all_controls:
		var ctrl: Control = c
		if ctrl.has_meta("test_id") and str(ctrl.get_meta("test_id")) == selector:
			matched.append(ctrl)
		elif ctrl.is_in_group("test:" + selector):
			matched.append(ctrl)
		elif ctrl.name == selector:
			matched.append(ctrl)

	if matched.size() == 1:
		return {"ok": true, "control": matched[0], "matches": [str(matched[0].get_path())], "error": ""}
	if matched.size() == 0:
		return {"ok": false, "control": null, "matches": [], "error": "No Control matched selector '%s'" % selector}

	var paths: Array = []
	for m in matched:
		paths.append(str(m.get_path()))
	return {
		"ok": false,
		"control": null,
		"matches": paths,
		"error": "Ambiguous selector '%s' matched %d Controls: %s" % [selector, matched.size(), str(paths)],
	}

func _canvas_layer_of(node: Node) -> int:
	var cur: Node = node
	while cur != null:
		if cur is CanvasLayer:
			return (cur as CanvasLayer).layer
		cur = cur.get_parent()
	return 0

func _control_viewport_point(ctrl: Control) -> Vector2:
	# Convert Control local center into viewport coordinates, accounting for CanvasLayer/Camera2D transforms.
	return ctrl.get_global_transform_with_canvas() * (ctrl.size * 0.5)

func _tree_hit_test_control(point: Vector2) -> Control:
	var all_controls: Array = []
	_collect_controls(tree.root, all_controls)
	var best: Control = null
	var best_layer := -2147483648
	var best_z := -2147483648
	for c in all_controls:
		var ctrl: Control = c
		if not ctrl.is_visible_in_tree():
			continue
		if ctrl.mouse_filter == Control.MOUSE_FILTER_IGNORE:
			continue
		if ctrl.size.x <= 0.0 or ctrl.size.y <= 0.0:
			continue
		var inv := ctrl.get_global_transform_with_canvas().affine_inverse()
		var local_pt := inv * point
		if not Rect2(Vector2.ZERO, ctrl.size).has_point(local_pt):
			continue
		var layer := _canvas_layer_of(ctrl)
		var z := ctrl.z_index
		if layer > best_layer or (layer == best_layer and z >= best_z):
			best = ctrl
			best_layer = layer
			best_z = z
	return best

func click_control(selector: String) -> Dictionary:
	var found := find_control(selector)
	if not found["ok"]:
		return {
			"ok": false,
			"error": found["error"],
			"clickPos": null,
			"intendedControl": selector,
			"actualHitControl": null,
			"nativeHoveredControl": null,
			"fallbackHitControl": null,
			"blockedByOtherControl": false,
		}

	var ctrl: Control = found["control"]
	if not ctrl.is_visible_in_tree():
		return {
			"ok": false,
			"error": "Control '%s' is not visible in tree" % str(ctrl.get_path()),
			"clickPos": null,
			"intendedControl": str(ctrl.get_path()),
			"actualHitControl": null,
			"nativeHoveredControl": null,
			"fallbackHitControl": null,
			"blockedByOtherControl": false,
		}
	if ctrl is BaseButton and (ctrl as BaseButton).disabled:
		return {
			"ok": false,
			"error": "Control '%s' is disabled and cannot be clicked" % str(ctrl.get_path()),
			"clickPos": null,
			"intendedControl": str(ctrl.get_path()),
			"actualHitControl": _describe_control(ctrl),
			"nativeHoveredControl": null,
			"fallbackHitControl": null,
			"blockedByOtherControl": false,
		}

	var pos := _control_viewport_point(ctrl)
	var vp := ctrl.get_viewport()

	# In --headless (Dummy DisplayServer), the root Window never receives OS mouse-enter/focus,
	# which causes Godot's Viewport GUI router to ignore mouse events until notified.
	if vp is Window:
		vp.notification(Window.NOTIFICATION_WM_WINDOW_FOCUS_IN)
		vp.notification(Window.NOTIFICATION_WM_MOUSE_ENTER)

	var motion := InputEventMouseMotion.new()
	motion.position = pos
	motion.global_position = pos
	vp.push_input(motion, true)
	await wait_frames(2)

	var native_hover: Control = vp.gui_get_hovered_control()
	var fallback_hit: Control = null
	if native_hover == null:
		fallback_hit = _tree_hit_test_control(pos)
	var resolved_hit: Control = native_hover if native_hover != null else fallback_hit

	var native_info = _describe_control(native_hover) if native_hover != null else null
	var fallback_info = _describe_control(fallback_hit) if fallback_hit != null else null
	var hit_info = native_info if native_info != null else fallback_info
	var intended_path := str(ctrl.get_path())
	var blocked := false
	if resolved_hit != null and resolved_hit != ctrl and not ctrl.is_ancestor_of(resolved_hit):
		blocked = true

	var down := InputEventMouseButton.new()
	down.button_index = MOUSE_BUTTON_LEFT
	down.button_mask = MOUSE_BUTTON_MASK_LEFT
	down.pressed = true
	down.position = pos
	down.global_position = pos
	if vp is Window:
		vp.notification(Window.NOTIFICATION_WM_WINDOW_FOCUS_IN)
		vp.notification(Window.NOTIFICATION_WM_MOUSE_ENTER)
	vp.push_input(motion, true)
	vp.push_input(down, true)
	await wait_frames(1)

	var up := InputEventMouseButton.new()
	up.button_index = MOUSE_BUTTON_LEFT
	up.button_mask = 0
	up.pressed = false
	up.position = pos
	up.global_position = pos
	if vp is Window:
		vp.notification(Window.NOTIFICATION_WM_MOUSE_ENTER)
	vp.push_input(motion, true)
	vp.push_input(up, true)
	await wait_frames(2)

	return {
		"ok": not blocked,
		"error": "" if not blocked else "Click intercepted by '%s'" % str(hit_info["path"]),
		"clickPos": [snapped(pos.x, 0.1), snapped(pos.y, 0.1)],
		"intendedControl": intended_path,
		"actualHitControl": hit_info,
		"nativeHoveredControl": native_info,
		"fallbackHitControl": fallback_info,
		"blockedByOtherControl": blocked,
	}

func hold_action(action_name: String, ticks: int) -> void:
	Input.action_press(action_name)
	var ev_down := InputEventAction.new()
	ev_down.action = action_name
	ev_down.pressed = true
	Input.parse_input_event(ev_down)
	await wait_ticks(ticks)
	Input.action_release(action_name)
	var ev_up := InputEventAction.new()
	ev_up.action = action_name
	ev_up.pressed = false
	Input.parse_input_event(ev_up)
	await wait_ticks(1)

func press_action(action_name: String, hold_ticks: int = 3) -> void:
	await hold_action(action_name, hold_ticks)

func _button_mask_for(button_index: int) -> int:
	match button_index:
		MOUSE_BUTTON_LEFT:
			return MOUSE_BUTTON_MASK_LEFT
		MOUSE_BUTTON_RIGHT:
			return MOUSE_BUTTON_MASK_RIGHT
		MOUSE_BUTTON_MIDDLE:
			return MOUSE_BUTTON_MASK_MIDDLE
		MOUSE_BUTTON_XBUTTON1:
			return MOUSE_BUTTON_MASK_MB_XBUTTON1
		MOUSE_BUTTON_XBUTTON2:
			return MOUSE_BUTTON_MASK_MB_XBUTTON2
		_:
			return 0

func hold_actions(action_names: Array, ticks: int) -> void:
	for a in action_names:
		var name_str := str(a)
		var prev := int(_held_actions.get(name_str, 0))
		_held_actions[name_str] = prev + 1
		if prev == 0:
			Input.action_press(name_str)
			var ev_down := InputEventAction.new()
			ev_down.action = name_str
			ev_down.pressed = true
			Input.parse_input_event(ev_down)
	await wait_ticks(maxi(1, ticks))
	for a in action_names:
		var name_str := str(a)
		var next := maxi(0, int(_held_actions.get(name_str, 1)) - 1)
		_held_actions[name_str] = next
		if next == 0:
			Input.action_release(name_str)
			var ev_up := InputEventAction.new()
			ev_up.action = name_str
			ev_up.pressed = false
			Input.parse_input_event(ev_up)
	await wait_ticks(1)

func move_mouse_to(pos: Vector2) -> void:
	var vp := tree.root.get_viewport()
	if vp == null:
		return
	if vp is Window:
		vp.notification(Window.NOTIFICATION_WM_WINDOW_FOCUS_IN)
		vp.notification(Window.NOTIFICATION_WM_MOUSE_ENTER)
	var motion := InputEventMouseMotion.new()
	motion.position = pos
	motion.global_position = pos
	motion.button_mask = _held_mouse_mask
	vp.push_input(motion, true)
	await wait_frames(1)

func hold_mouse_button(pos: Vector2, ticks: int, button_index: int = MOUSE_BUTTON_LEFT) -> void:
	var vp := tree.root.get_viewport()
	if vp == null:
		return
	if vp is Window:
		vp.notification(Window.NOTIFICATION_WM_WINDOW_FOCUS_IN)
		vp.notification(Window.NOTIFICATION_WM_MOUSE_ENTER)
	var bit := _button_mask_for(button_index)
	var motion := InputEventMouseMotion.new()
	motion.position = pos
	motion.global_position = pos
	motion.button_mask = _held_mouse_mask
	vp.push_input(motion, true)

	_held_mouse_mask |= bit
	var down := InputEventMouseButton.new()
	down.button_index = button_index
	down.button_mask = _held_mouse_mask
	down.pressed = true
	down.position = pos
	down.global_position = pos
	vp.push_input(down, true)
	await wait_ticks(maxi(1, ticks))

	_held_mouse_mask &= ~bit
	var up := InputEventMouseButton.new()
	up.button_index = button_index
	up.button_mask = _held_mouse_mask
	up.pressed = false
	up.position = pos
	up.global_position = pos
	vp.push_input(up, true)
	await wait_frames(1)

func _sanitize_label(label: String) -> String:
	var out := ""
	for i in range(label.length()):
		var ch := label.substr(i, 1)
		if (ch >= "a" and ch <= "z") or (ch >= "A" and ch <= "Z") or (ch >= "0" and ch <= "9") or ch == "_" or ch == "-":
			out += ch
		else:
			out += "_"
	return out.substr(0, 48)

func capture_frame(label: String, kind: String = "player", allow_black: bool = false) -> String:
	if mode != "visual":
		return ""
	await RenderingServer.frame_post_draw
	var vp := tree.root.get_viewport()
	if vp == null:
		engine_errors.append("capture_frame('%s') failed: viewport is null" % label)
		return ""
	var tex := vp.get_texture()
	if tex == null:
		engine_errors.append("capture_frame('%s') failed: viewport texture is null" % label)
		return ""
	var img := tex.get_image()
	if img == null or img.is_empty():
		engine_errors.append("capture_frame('%s') failed: viewport image is empty" % label)
		return ""

	_frame_seq += 1
	var frames_dir := out_dir.path_join("frames")
	DirAccess.make_dir_recursive_absolute(frames_dir)
	var filename := "%03d_%s_%s.png" % [_frame_seq, kind, _sanitize_label(label)]
	var full_path := frames_dir.path_join(filename)
	var err := img.save_png(full_path)
	if err != OK:
		engine_errors.append("Failed to save frame %s (err=%d)" % [full_path, err])
		return ""

	var w := img.get_width()
	var h := img.get_height()
	var samples := 0
	var non_black := 0
	var step_x: int = maxi(1, int(w / 24))
	var step_y: int = maxi(1, int(h / 24))
	var y := 0
	while y < h:
		var x := 0
		while x < w:
			var c := img.get_pixel(x, y)
			samples += 1
			if c.r > 0.01 or c.g > 0.01 or c.b > 0.01:
				non_black += 1
			x += step_x
		y += step_y

	var ratio := (float(non_black) / float(maxi(1, samples)))
	var frame_rec := {
		"seq": _frame_seq,
		"label": label,
		"tick": tick,
		"kind": kind,
		"path": full_path,
		"width": w,
		"height": h,
		"nonBlackRatio": snapped(ratio, 0.001),
		"allowBlack": allow_black,
	}
	frames.append(frame_rec)
	_append_event("frame", frame_rec)
	return full_path

func _redraw_collision_nodes(node: Node) -> void:
	if node is CollisionShape2D or node is CollisionPolygon2D:
		(node as CanvasItem).queue_redraw()
	for child in node.get_children():
		_redraw_collision_nodes(child)

func capture_collision_frame(label: String) -> String:
	if mode != "visual":
		return ""
	var prev := tree.debug_collisions_hint
	tree.debug_collisions_hint = true
	_redraw_collision_nodes(tree.root)
	await wait_frames(2)
	var path := await capture_frame(label, "collision")
	tree.debug_collisions_hint = prev
	_redraw_collision_nodes(tree.root)
	await wait_frames(1)
	return path

func capture_burst(label: String, count: int = 3, step_frames: int = 4) -> Array:
	var paths: Array = []
	if mode != "visual":
		return paths
	var n: int = clampi(count, 1, 8)
	for i in range(n):
		var p := await capture_frame("%s_%d" % [label, i + 1], "player")
		if p != "":
			paths.append(p)
		if i < n - 1:
			await wait_frames(maxi(1, step_frames))
	return paths

func check_ui_bounds_and_overlaps(selectors: Array) -> Dictionary:
	var vp_rect := tree.root.get_viewport().get_visible_rect()
	var rects: Array = []
	var issues: Array = []
	for sel in selectors:
		var res := find_control(str(sel))
		if not res["ok"]:
			issues.append(res["error"])
			continue
		var c: Control = res["control"]
		if not c.is_visible_in_tree():
			continue
		var r := c.get_global_rect()
		if r.position.x < -1.0 or r.position.y < -1.0 or r.end.x > vp_rect.size.x + 1.0 or r.end.y > vp_rect.size.y + 1.0:
			issues.append("Control '%s' extends outside viewport %s: rect=%s" % [str(c.get_path()), str(vp_rect.size), str(r)])
		rects.append({"path": str(c.get_path()), "rect": r})

	for i in range(rects.size()):
		for j in range(i + 1, rects.size()):
			var a: Rect2 = rects[i]["rect"]
			var b: Rect2 = rects[j]["rect"]
			var inter := a.intersection(b)
			if inter.size.x > 2.0 and inter.size.y > 2.0:
				issues.append("Controls overlap: '%s' and '%s' (overlap=%s)" % [rects[i]["path"], rects[j]["path"], str(inter.size)])
	return {"ok": issues.is_empty(), "issues": issues}

func record_assertion(name: String, passed: bool, detail: Dictionary = {}) -> bool:
	# Register assertion synchronously BEFORE any await so even an un-awaited failing assertion
	# is never lost before done.json is written. Protect core fields from caller override.
	var entry := {
		"index": assertions.size() + 1,
		"name": name,
		"passed": passed,
		"tick": tick,
	}
	var extra_detail := {}
	for k in detail.keys():
		if _HARNESS_DETAIL_KEYS.has(k):
			entry[k] = detail[k]
		elif k != "index" and k != "name" and k != "passed" and k != "tick":
			extra_detail[k] = detail[k]
	if not extra_detail.is_empty():
		entry["detail"] = extra_detail

	assertions.append(entry)
	_append_event("assertion", entry)

	if not passed and mode == "visual" and not entry.has("framePath"):
		pending_captures += 1
		var fail_path := await capture_frame("fail_" + name, "failure")
		if fail_path != "":
			entry["framePath"] = fail_path
			_append_event("assertion_frame", {"index": entry["index"], "framePath": fail_path})
		pending_captures -= 1
	return passed

func assert_true(name: String, condition: bool, message: String = "", detail: Dictionary = {}) -> bool:
	var d := detail.duplicate(true)
	if message != "":
		d["message"] = message
	return await record_assertion(name, condition, d)

func assert_eq(name: String, actual, expected, detail: Dictionary = {}) -> bool:
	var ok: bool = (actual == expected)
	var d := detail.duplicate(true)
	d["expected"] = expected
	d["actual"] = actual
	if not ok and not d.has("message"):
		d["message"] = "Expected %s, got %s" % [str(expected), str(actual)]
	return await record_assertion(name, ok, d)

func assert_near(name: String, actual: float, expected: float, tolerance: float, detail: Dictionary = {}) -> bool:
	var ok: bool = absf(actual - expected) <= tolerance
	var d := detail.duplicate(true)
	d["expected"] = "%s (±%s)" % [str(expected), str(tolerance)]
	d["actual"] = snapped(actual, 0.01)
	if not ok and not d.has("message"):
		d["message"] = "Expected %s (±%s), got %s" % [str(expected), str(tolerance), str(actual)]
	return await record_assertion(name, ok, d)

func assert_click_triggers(
	name: String,
	selector: String,
	expect_fn: Callable,
	max_ticks: int = 30,
	state_provider = null
) -> bool:
	var before := snapshot_state(state_provider)
	var click_res := await click_control(selector)
	if click_res["clickPos"] == null:
		return await record_assertion(name, false, {
			"message": click_res["error"],
			"intendedControl": click_res["intendedControl"],
			"beforeState": before,
			"afterState": snapshot_state(state_provider),
		})

	var blocked: bool = bool(click_res["blockedByOtherControl"])
	var cond_ok: bool = false
	if not blocked:
		cond_ok = await wait_until(expect_fn, max_ticks)
	var ok: bool = (not blocked) and cond_ok
	var after := snapshot_state(state_provider)
	var msg := ""
	if not ok:
		if blocked and click_res["actualHitControl"] != null:
			var hc: Dictionary = click_res["actualHitControl"]
			msg = "Click on '%s' at %s did not reach target; intercepted by '%s' (%s, mouse_filter=%s, alpha=%s)" % [
				str(click_res["intendedControl"]),
				str(click_res["clickPos"]),
				str(hc["path"]),
				str(hc["className"]),
				str(hc["mouseFilter"]),
				str(hc["modulateAlpha"]),
			]
		else:
			msg = "Clicked '%s' at %s, but expected condition was not met within %d ticks" % [
				str(click_res["intendedControl"]),
				str(click_res["clickPos"]),
				max_ticks,
			]

	return await record_assertion(name, ok, {
		"message": msg,
		"clickPos": click_res["clickPos"],
		"intendedControl": click_res["intendedControl"],
		"actualHitControl": click_res["actualHitControl"],
		"nativeHoveredControl": click_res["nativeHoveredControl"],
		"fallbackHitControl": click_res["fallbackHitControl"],
		"beforeState": before,
		"afterState": after,
	})
