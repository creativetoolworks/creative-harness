shader_type canvas_item;

uniform vec4 outline_color : source_color = vec4(0.16, 0.09, 0.04, 0.9);
uniform float thickness : hint_range(0.0, 4.0) = 1.5;

void fragment() {
	vec4 base = texture(TEXTURE, UV);
	vec2 px = TEXTURE_PIXEL_SIZE * thickness;
	float max_a = 0.0;
	max_a = max(max_a, texture(TEXTURE, UV + vec2(px.x, 0.0)).a);
	max_a = max(max_a, texture(TEXTURE, UV - vec2(px.x, 0.0)).a);
	max_a = max(max_a, texture(TEXTURE, UV + vec2(0.0, px.y)).a);
	max_a = max(max_a, texture(TEXTURE, UV - vec2(0.0, px.y)).a);
	float edge = clamp(max_a - base.a, 0.0, 1.0);
	vec4 out_col = mix(base, outline_color, edge * outline_color.a);
	out_col.a = max(base.a, edge * outline_color.a);
	COLOR = out_col * COLOR;
}
