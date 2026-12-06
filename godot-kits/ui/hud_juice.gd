extends RefCounted
class_name CreativeHudJuice

## Reusable Godot 4 UI micro-interaction & emotional theme kit:
## - Button press/hover squash-and-stretch bounce
## - Score/length pop bounce on value increase
## - Final-10s countdown pulse highlight
## - Sliding/popping announcement banners
## - Distinct Victory (Gold Trophy) vs Defeat (Crimson Alert) panel styles

static func attach_button_bounce(btn: BaseButton, press_scale: float = 0.94) -> void:
	if btn == null or not is_instance_valid(btn):
		return
	btn.pivot_offset = btn.size * 0.5
	btn.resized.connect(func():
		if is_instance_valid(btn):
			btn.pivot_offset = btn.size * 0.5
	)
	btn.button_down.connect(func():
		if is_instance_valid(btn) and not btn.disabled:
			btn.pivot_offset = btn.size * 0.5
			var tw := btn.create_tween()
			tw.tween_property(btn, "scale", Vector2(press_scale, press_scale), 0.06).set_ease(Tween.EASE_OUT)
	)
	btn.button_up.connect(func():
		if is_instance_valid(btn):
			var tw := btn.create_tween()
			tw.tween_property(btn, "scale", Vector2.ONE, 0.14).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	)

static func pop_control(ctrl: Control, peak: float = 1.20, duration: float = 0.18) -> void:
	if ctrl == null or not is_instance_valid(ctrl):
		return
	ctrl.pivot_offset = ctrl.size * 0.5
	if ctrl.has_meta("_ch_pop_tw"):
		var prev = ctrl.get_meta("_ch_pop_tw")
		if prev is Tween and is_instance_valid(prev):
			prev.kill()
	ctrl.scale = Vector2.ONE
	var tw := ctrl.create_tween()
	ctrl.set_meta("_ch_pop_tw", tw)
	tw.tween_property(ctrl, "scale", Vector2(peak, peak), duration * 0.35).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tw.tween_property(ctrl, "scale", Vector2.ONE, duration * 0.65).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN_OUT)

static func animate_banner_in(ctrl: Control) -> void:
	if ctrl == null or not is_instance_valid(ctrl):
		return
	ctrl.pivot_offset = ctrl.size * 0.5
	if ctrl.has_meta("_ch_banner_tw"):
		var prev = ctrl.get_meta("_ch_banner_tw")
		if prev is Tween and is_instance_valid(prev):
			prev.kill()
	ctrl.scale = Vector2(0.72, 0.72)
	ctrl.modulate.a = 0.0
	var tw := ctrl.create_tween().set_parallel(true)
	ctrl.set_meta("_ch_banner_tw", tw)
	tw.tween_property(ctrl, "scale", Vector2.ONE, 0.22).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tw.tween_property(ctrl, "modulate:a", 1.0, 0.14)

static func make_panel_style(bg: Color, border: Color, corner_r: int = 14, border_w: int = 3) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(border_w)
	sb.set_corner_radius_all(corner_r)
	sb.content_margin_left = 20
	sb.content_margin_right = 20
	sb.content_margin_top = 16
	sb.content_margin_bottom = 18
	sb.shadow_color = Color(0.02, 0.03, 0.06, 0.42)
	sb.shadow_size = 12
	sb.shadow_offset = Vector2(0, 6)
	return sb

static func apply_victory_style(panel: PanelContainer) -> void:
	if panel == null:
		return
	panel.add_theme_stylebox_override("panel", make_panel_style(
		Color(0.14, 0.10, 0.03, 0.95),
		Color(1.0, 0.82, 0.22, 1.0),
		16, 4
	))

static func apply_defeat_style(panel: PanelContainer) -> void:
	if panel == null:
		return
	panel.add_theme_stylebox_override("panel", make_panel_style(
		Color(0.16, 0.05, 0.07, 0.95),
		Color(0.98, 0.34, 0.38, 1.0),
		16, 4
	))

static func apply_neutral_style(panel: PanelContainer, light_mode: bool = false) -> void:
	if panel == null:
		return
	if light_mode:
		panel.add_theme_stylebox_override("panel", make_panel_style(
			Color(0.98, 0.97, 0.94, 0.95),
			Color(0.24, 0.66, 0.88, 0.95),
			16, 3
		))
	else:
		panel.add_theme_stylebox_override("panel", make_panel_style(
			Color(0.06, 0.09, 0.16, 0.93),
			Color(0.24, 0.78, 0.96, 0.95),
			16, 3
		))
