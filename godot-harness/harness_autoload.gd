extends Node

const HarnessAPI = preload("res://.creative_harness_runtime/harness_api.gd")

class _HarnessLogger extends Logger:
	var _mutex := Mutex.new()
	var errors: Array = []

	func _log_error(
		function: String,
		file: String,
		line: int,
		code: String,
		rationale: String,
		_editor_notify: bool,
		error_type: int,
		script_backtraces: Array[ScriptBacktrace]
	) -> void:
		if error_type == ERROR_TYPE_WARNING:
			return
		var detail := rationale if rationale != "" else code
		var msg := "%s:%d (%s): %s" % [file, line, function, detail]
		if not script_backtraces.is_empty():
			var bt_text := script_backtraces[0].format(0, 4).strip_edges()
			if bt_text != "":
				msg += " | " + bt_text.replace("\n", " <- ")
		_mutex.lock()
		errors.append(msg)
		_mutex.unlock()

	func snapshot_errors() -> Array:
		_mutex.lock()
		var copy := errors.duplicate()
		_mutex.unlock()
		return copy

var _api
var _logger: _HarnessLogger
var _started := false
var _run_id := ""
var _out_dir := ""
var _test_path := ""
var _mode := "logic"
var _seed := -1
var _has_seed := false
var _collision_debug := false
var _orig_time_scale := 1.0
var _orig_max_physics_steps := 8

func _ready() -> void:
	_orig_time_scale = Engine.time_scale
	_orig_max_physics_steps = Engine.max_physics_steps_per_frame
	var args := OS.get_cmdline_user_args()
	for a in args:
		if a.begins_with("--ch-run-id="):
			_run_id = a.substr("--ch-run-id=".length())
		elif a.begins_with("--ch-out="):
			_out_dir = a.substr("--ch-out=".length())
		elif a.begins_with("--ch-test="):
			_test_path = a.substr("--ch-test=".length())
		elif a.begins_with("--ch-mode="):
			_mode = a.substr("--ch-mode=".length())
		elif a.begins_with("--ch-seed="):
			var raw_seed := a.substr("--ch-seed=".length())
			if raw_seed.is_valid_int():
				_seed = raw_seed.to_int()
				_has_seed = true
		elif a == "--ch-collision-debug":
			_collision_debug = true

	if _test_path == "" or _out_dir == "":
		return

	_logger = _HarnessLogger.new()
	OS.add_logger(_logger)

	_api = HarnessAPI.new()
	_api.run_id = _run_id
	_api.out_dir = _out_dir
	_api.mode = _mode
	_api.tree = get_tree()
	if _has_seed:
		_api.set_seed(_seed)

	# In --headless mode, Dummy DisplayServer hardcodes root Window size to (100, 100),
	# which causes Godot's GUI router to drop any click outside 0..100.
	var root_win := get_tree().root
	var vw: int = int(ProjectSettings.get_setting("display/window/size/viewport_width", 640))
	var vh: int = int(ProjectSettings.get_setting("display/window/size/viewport_height", 360))
	if DisplayServer.get_name() == "headless" or root_win.size.x <= 0 or root_win.size.y <= 0:
		root_win.size = Vector2i(vw, vh)
		root_win.content_scale_size = Vector2i(vw, vh)

	if _collision_debug:
		get_tree().debug_collisions_hint = true

	call_deferred("_run_test_suite")

func _physics_process(_delta: float) -> void:
	if _api != null:
		_api.tick += 1

func _run_test_suite() -> void:
	if _started:
		return
	_started = true

	await _api.wait_frames(3)
	await _api.wait_ticks(2)

	var test_script = load(_test_path)
	if test_script == null or not (test_script is GDScript) or not (test_script as GDScript).can_instantiate():
		_api.engine_errors.append("Failed to load or parse test script: %s" % _test_path)
		await _finalize_and_quit(false)
		return

	var instance = (test_script as GDScript).new()
	if instance == null or not instance.has_method("run"):
		_api.engine_errors.append("Test script '%s' must define `func run(h) -> void`" % _test_path)
		await _finalize_and_quit(false)
		return

	await instance.run(_api)
	await _finalize_and_quit(true)

func _stop_all_audio(node: Node) -> void:
	if node is AudioStreamPlayer:
		var ap := node as AudioStreamPlayer
		ap.stop()
		ap.stream = null
	elif node is AudioStreamPlayer2D:
		var ap2 := node as AudioStreamPlayer2D
		ap2.stop()
		ap2.stream = null
	elif node is AudioStreamPlayer3D:
		var ap3 := node as AudioStreamPlayer3D
		ap3.stop()
		ap3.stream = null
	for child in node.get_children():
		_stop_all_audio(child)

func _finalize_and_quit(finished_cleanly: bool) -> void:
	Engine.time_scale = _orig_time_scale
	Engine.max_physics_steps_per_frame = _orig_max_physics_steps
	# Wait for any in-flight failure screenshot captures (e.g. from un-awaited assert calls)
	var wait_guard := 0
	while _api.pending_captures > 0 and wait_guard < 60:
		await get_tree().process_frame
		wait_guard += 1

	# Quiesce game scene first so callbacks cannot restart audio while draining AudioServer
	get_tree().paused = true
	_stop_all_audio(get_tree().root)
	OS.delay_msec(85)
	await get_tree().process_frame

	var all_errors: Array = []
	for e in _api.engine_errors:
		all_errors.append(e)
	if _logger != null:
		for le in _logger.snapshot_errors():
			all_errors.append(le)

	var passed_count := 0
	var failed_count := 0
	for a in _api.assertions:
		if a.get("passed", false):
			passed_count += 1
		else:
			failed_count += 1

	var done_payload := {
		"runId": _run_id,
		"finished": finished_cleanly,
		"mode": _mode,
		"renderer": RenderingServer.get_current_rendering_method(),
		"userDataDir": OS.get_user_data_dir(),
		"assertionsTotal": _api.assertions.size(),
		"assertionsPassed": passed_count,
		"assertionsFailed": failed_count,
		"assertions": _api.assertions,
		"frames": _api.frames,
		"engineErrors": all_errors,
	}

	var tmp_path := _out_dir.path_join("done.json.tmp")
	var final_path := _out_dir.path_join("done.json")
	var f := FileAccess.open(tmp_path, FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(done_payload, "  "))
		f.close()
		DirAccess.rename_absolute(tmp_path, final_path)

	var ok: bool = finished_cleanly and failed_count == 0 and all_errors.is_empty() and _api.assertions.size() > 0
	if _logger != null:
		OS.remove_logger(_logger)
		_logger = null
	get_tree().quit(0 if ok else 1)
