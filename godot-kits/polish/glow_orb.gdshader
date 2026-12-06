shader_type canvas_item;

uniform vec4 core_color : source_color = vec4(1.0, 0.96, 0.85, 1.0);
uniform vec4 glow_color : source_color = vec4(0.25, 0.95, 1.0, 1.0);
uniform float pulse_speed = 3.2;
uniform float pulse_amount = 0.14;
uniform float phase_offset = 0.0;

void fragment() {
	vec2 uv = (UV - vec2(0.5)) * 2.0;
	float d = length(uv);
	float pulse = 1.0 + sin(TIME * pulse_speed + phase_offset) * pulse_amount;
	float core = smoothstep(0.46 * pulse, 0.14, d);
	float halo = pow(clamp(1.0 - d / (0.98 * pulse), 0.0, 1.0), 2.1);
	vec3 col = mix(glow_color.rgb, core_color.rgb, core);
	float alpha = clamp(halo * 0.85 + core * 0.95, 0.0, 1.0) * glow_color.a;
	COLOR = vec4(col, alpha);
}
