extends Control
class_name CreativeTouchJoystick

## Reusable floating virtual joystick overlay for mobile/touch web games.
## Appears cleanly at the touch origin, renders a high-contrast outer ring + thumb knob,
## and returns normalized 360-degree steering vectors while ignoring mouse capture.

var theme_mode: String = "light" # "light" | "dark"
var base_radius: float = 58.0
var knob_radius: float = 24.0
var deadzone: float = 10.0

var active: bool = false
var origin: Vector2 = Vector2.ZERO
var knob_offset: Vector2 = Vector2.ZERO

func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)

func show_at(pos: Vector2) -> void:
	active = true
	origin = pos
	knob_offset = Vector2.ZERO
	queue_redraw()

func update_drag(pos: Vector2) -> Vector2:
	if not active:
		return Vector2.ZERO
	var delta := pos - origin
	var dist := delta.length()
	var max_pull := base_radius - knob_radius * 0.35
	if dist > max_pull and dist > 0.001:
		knob_offset = delta * (max_pull / dist)
	else:
		knob_offset = delta
	queue_redraw()
	if dist < deadzone:
		return Vector2.ZERO
	return delta / dist

func hide_stick() -> void:
	if not active:
		return
	active = false
	knob_offset = Vector2.ZERO
	queue_redraw()

func _draw() -> void:
	if not active:
		return
	var is_light := (theme_mode == "light")
	var base_fill := Color(0.08, 0.14, 0.24, 0.24) if is_light else Color(0.22, 0.78, 0.96, 0.14)
	var ring_col := Color(0.08, 0.56, 0.46, 0.62) if is_light else Color(0.32, 0.92, 0.78, 0.68)
	var knob_fill := Color(0.10, 0.72, 0.52, 0.84) if is_light else Color(0.24, 0.88, 0.72, 0.88)
	var knob_rim := Color(1.0, 1.0, 1.0, 0.88)

	# Outer translucent ring + directional notches
	draw_circle(origin, base_radius, base_fill)
	draw_arc(origin, base_radius, 0.0, TAU, 36, ring_col, 3.0, true)
	for i in range(4):
		var a := float(i) * (PI * 0.5)
		var d := Vector2(cos(a), sin(a))
		draw_line(origin + d * (base_radius - 9.0), origin + d * (base_radius - 2.0), ring_col, 2.0, true)

	# Direction guide line when pulled beyond deadzone
	var knob_pos := origin + knob_offset
	if knob_offset.length() >= deadzone:
		draw_line(origin, knob_pos, Color(ring_col.r, ring_col.g, ring_col.b, 0.45), 3.0, true)

	# Thumb knob with subtle highlight
	draw_circle(knob_pos, knob_radius, knob_fill)
	draw_arc(knob_pos, knob_radius, 0.0, TAU, 24, knob_rim, 2.4, true)
	draw_circle(knob_pos - Vector2(knob_radius * 0.25, knob_radius * 0.25), knob_radius * 0.28, Color(1.0, 1.0, 1.0, 0.35))
