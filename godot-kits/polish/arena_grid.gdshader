shader_type canvas_item;

// GPU-rendered futuristic hexagonal arena floor + animated boundary & shrinking safe zone.
// Runs at full 60 FPS in gl_compatibility with zero texture stretching.
uniform vec2 world_size = vec2(3200.0, 3200.0);
uniform vec2 arena_center = vec2(1600.0, 1600.0);
uniform float arena_radius = 1480.0;
uniform float safe_radius = 1480.0;
uniform float grid_scale = 56.0;
uniform vec4 floor_dark : source_color = vec4(0.055, 0.075, 0.125, 1.0);
uniform vec4 floor_mid : source_color = vec4(0.085, 0.115, 0.185, 1.0);
uniform vec4 grid_line_color : source_color = vec4(0.16, 0.28, 0.44, 0.45);
uniform vec4 danger_tint : source_color = vec4(0.75, 0.10, 0.18, 0.42);
uniform vec4 ring_color : source_color = vec4(1.0, 0.28, 0.34, 0.95);

float hex_dist(vec2 p) {
	p = abs(p);
	return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
}

void fragment() {
	vec2 world_pos = UV * world_size;
	vec2 rel = world_pos - arena_center;
	float dist_center = length(rel);

	// Hexagonal tiling coordinates
	vec2 r = vec2(1.0, 1.7320508);
	vec2 h = r * 0.5;
	vec2 gp = world_pos / grid_scale;
	vec2 a = mod(gp, r) - h;
	vec2 b = mod(gp - h, r) - h;
	vec2 gv = dot(a, a) < dot(b, b) ? a : b;
	float hd = hex_dist(gv);
	float edge = smoothstep(0.455, 0.495, hd);

	// Subtle radial depth gradient
	float radial = clamp(dist_center / max(1.0, arena_radius), 0.0, 1.0);
	vec3 bg = mix(floor_mid.rgb, floor_dark.rgb, radial * 0.85);
	bg = mix(bg, grid_line_color.rgb, edge * grid_line_color.a);

	// Shrinking battle-royale zone tint + glowing boundary pulse
	float pulse = 0.78 + 0.22 * sin(TIME * 4.5);
	if (dist_center > safe_radius) {
		float over = clamp((dist_center - safe_radius) / 140.0, 0.0, 1.0);
		bg = mix(bg, danger_tint.rgb, danger_tint.a * (0.55 + 0.45 * over));
	}
	float safe_ring = 1.0 - smoothstep(2.0, 14.0, abs(dist_center - safe_radius));
	if (safe_radius < arena_radius - 4.0) {
		bg = mix(bg, ring_color.rgb, safe_ring * pulse);
	}

	// Hard outer arena energy wall
	float wall_ring = 1.0 - smoothstep(3.0, 22.0, abs(dist_center - arena_radius));
	bg = mix(bg, vec3(1.0, 0.22, 0.30), wall_ring * 0.95);
	if (dist_center > arena_radius) {
		bg = mix(bg, vec3(0.03, 0.015, 0.035), 0.78);
	}

	COLOR = vec4(bg, 1.0);
}
