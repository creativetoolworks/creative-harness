extends Control

const EXPECTED_RGB := Vector3i(64, 192, 96)

var _out_dir := ""
var _frames_waited := 0
var _done := false

func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	for a in args:
		if a.begins_with("--ch-out="):
			_out_dir = a.substr("--ch-out=".length())

	var bg := ColorRect.new()
	bg.color = Color8(EXPECTED_RGB.x, EXPECTED_RGB.y, EXPECTED_RGB.z, 255)
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)

func _process(_delta: float) -> void:
	if _done:
		return
	_frames_waited += 1
	if _frames_waited < 3:
		return
	_done = true
	call_deferred("_capture_and_exit")

func _capture_and_exit() -> void:
	await RenderingServer.frame_post_draw
	var vp := get_viewport()
	var tex := vp.get_texture()
	var result := {
		"ok": false,
		"renderer": RenderingServer.get_current_rendering_method(),
		"expected_rgb": [EXPECTED_RGB.x, EXPECTED_RGB.y, EXPECTED_RGB.z],
		"actual_rgb": null,
		"width": 0,
		"height": 0,
		"image_path": null,
		"error": null,
	}

	if tex == null:
		result["error"] = "Viewport texture is null (likely running with dummy/headless renderer)"
	else:
		var img := tex.get_image()
		if img == null or img.is_empty():
			result["error"] = "Viewport image is empty"
		else:
			result["width"] = img.get_width()
			result["height"] = img.get_height()
			var cx := int(img.get_width() / 2)
			var cy := int(img.get_height() / 2)
			var c := img.get_pixel(cx, cy)
			var r := int(round(c.r * 255.0))
			var g := int(round(c.g * 255.0))
			var b := int(round(c.b * 255.0))
			result["actual_rgb"] = [r, g, b]
			if _out_dir != "":
				var png_path := _out_dir.path_join("pixel_probe.png")
				var save_err := img.save_png(png_path)
				if save_err == OK:
					result["image_path"] = png_path
			var diff: int = absi(r - EXPECTED_RGB.x) + absi(g - EXPECTED_RGB.y) + absi(b - EXPECTED_RGB.z)
			if diff <= 6:
				result["ok"] = true
			else:
				result["error"] = "Pixel color mismatch: expected %s, got [%d, %d, %d]" % [str(result["expected_rgb"]), r, g, b]

	if _out_dir != "":
		var f := FileAccess.open(_out_dir.path_join("probe_result.json"), FileAccess.WRITE)
		if f != null:
			f.store_string(JSON.stringify(result, "  "))
			f.close()

	get_tree().quit(0 if result["ok"] else 2)
