shader_type canvas_item;

uniform float speed : hint_range(0.1, 5.0) = 0.75;
uniform float band_width : hint_range(0.04, 0.5) = 0.16;
uniform float intensity : hint_range(0.0, 1.5) = 0.65;
uniform float pause_ratio : hint_range(0.0, 0.9) = 0.62;
uniform vec4 shine_color : source_color = vec4(1.0, 0.97, 0.82, 1.0);

void fragment() {
	vec4 tex = texture(TEXTURE, UV);
	float cycle = fract(TIME * speed);
	float active = clamp((cycle - pause_ratio) / max(0.001, 1.0 - pause_ratio), 0.0, 1.0);
	float sweep_pos = mix(-0.4, 1.5, active);
	float diag = UV.x * 0.8 + UV.y * 0.55;
	float band = smoothstep(band_width, 0.0, abs(diag - sweep_pos));
	float mask = step(pause_ratio, cycle) * band * intensity * tex.a;
	COLOR = vec4(mix(tex.rgb, shine_color.rgb, mask), tex.a) * COLOR;
}
