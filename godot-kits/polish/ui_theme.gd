extends RefCounted
class_name CreativeUITheme

## Builds a cohesive, game-grade Godot 4 Theme from a 5-color palette,
## eliminating Godot's flat grey developer defaults in 1 function call.

static func build_theme(palette: Dictionary = {}) -> Theme:
	var panel_bg: Color = palette.get("panel_bg", Color(0.24, 0.14, 0.07, 0.95))
	var panel_border: Color = palette.get("panel_border", Color(0.86, 0.65, 0.24, 1.0))
	var btn_bg: Color = palette.get("btn_bg", Color(0.76, 0.45, 0.12, 1.0))
	var btn_hover: Color = palette.get("btn_hover", Color(0.90, 0.58, 0.18, 1.0))
	var btn_pressed: Color = palette.get("btn_pressed", Color(0.56, 0.31, 0.08, 1.0))
	var btn_disabled: Color = palette.get("btn_disabled", Color(0.28, 0.24, 0.21, 0.78))
	var text_col: Color = palette.get("text", Color(1.0, 0.96, 0.85, 1.0))
	var outline_col: Color = palette.get("outline", Color(0.14, 0.07, 0.02, 0.95))

	var theme := Theme.new()

	# Stylized game panel (beveled border + warm drop shadow)
	var panel_sb := StyleBoxFlat.new()
	panel_sb.bg_color = panel_bg
	panel_sb.border_color = panel_border
	panel_sb.set_border_width_all(3)
	panel_sb.set_corner_radius_all(12)
	panel_sb.content_margin_left = 18
	panel_sb.content_margin_right = 18
	panel_sb.content_margin_top = 14
	panel_sb.content_margin_bottom = 16
	panel_sb.shadow_color = Color(0.04, 0.02, 0.0, 0.55)
	panel_sb.shadow_size = 10
	panel_sb.shadow_offset = Vector2(0, 5)
	theme.set_stylebox("panel", "PanelContainer", panel_sb)

	# Stylized buttons (normal / hover / pressed / disabled)
	var make_btn := func(bg: Color, border: Color, shadow_y: float) -> StyleBoxFlat:
		var sb := StyleBoxFlat.new()
		sb.bg_color = bg
		sb.border_color = border
		sb.set_border_width_all(2)
		sb.set_corner_radius_all(8)
		sb.content_margin_left = 14
		sb.content_margin_right = 14
		sb.content_margin_top = 7
		sb.content_margin_bottom = 7
		sb.shadow_color = Color(0.05, 0.02, 0.0, 0.45)
		sb.shadow_size = 4
		sb.shadow_offset = Vector2(0, shadow_y)
		return sb

	theme.set_stylebox("normal", "Button", make_btn.call(btn_bg, panel_border, 3.0))
	theme.set_stylebox("hover", "Button", make_btn.call(btn_hover, Color(1.0, 0.86, 0.45, 1.0), 3.0))
	theme.set_stylebox("pressed", "Button", make_btn.call(btn_pressed, panel_border, 1.0))
	theme.set_stylebox("focus", "Button", make_btn.call(btn_hover, Color(1.0, 0.92, 0.55, 1.0), 3.0))
	theme.set_stylebox("disabled", "Button", make_btn.call(btn_disabled, Color(0.45, 0.40, 0.36, 0.65), 1.0))

	# Crisp outlined typography for readability on bright & dark painted art
	theme.set_color("font_color", "Label", text_col)
	theme.set_color("font_outline_color", "Label", outline_col)
	theme.set_constant("outline_size", "Label", 4)
	theme.set_color("font_shadow_color", "Label", Color(0.0, 0.0, 0.0, 0.5))
	theme.set_constant("shadow_offset_x", "Label", 1)
	theme.set_constant("shadow_offset_y", "Label", 2)

	theme.set_color("font_color", "Button", text_col)
	theme.set_color("font_hover_color", "Button", Color(1.0, 1.0, 0.92, 1.0))
	theme.set_color("font_pressed_color", "Button", Color(1.0, 0.9, 0.7, 1.0))
	theme.set_color("font_disabled_color", "Button", Color(0.75, 0.72, 0.68, 0.7))
	theme.set_color("font_outline_color", "Button", outline_col)
	theme.set_constant("outline_size", "Button", 3)

	return theme
