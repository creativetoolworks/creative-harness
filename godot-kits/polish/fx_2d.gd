extends RefCounted
class_name CreativePolishFX

## Drop-in 2D visual juice helpers reusable across any Godot 4 game.

static func spawn_burst(
	parent: Node,
	pos: Vector2,
	color_start: Color,
	color_end: Color,
	count: int = 18,
	speed_min: float = 70.0,
	speed_max: float = 210.0,
	lifetime: float = 0.55,
	scale_px: float = 5.0,
	gravity_y: float = 240.0
) -> CPUParticles2D:
	var p := CPUParticles2D.new()
	p.position = pos
	p.one_shot = true
	p.explosiveness = 0.92
	p.amount = count
	p.lifetime = lifetime
	p.direction = Vector2(0, -1)
	p.spread = 180.0
	p.initial_velocity_min = speed_min
	p.initial_velocity_max = speed_max
	p.gravity = Vector2(0, gravity_y)
	p.scale_amount_min = scale_px * 0.6
	p.scale_amount_max = scale_px * 1.4
	var grad := Gradient.new()
	grad.set_color(0, color_start)
	grad.set_color(1, Color(color_end.r, color_end.g, color_end.b, 0.0))
	p.color_ramp = grad
	parent.add_child(p)
	p.emitting = true
	# Auto-free after lifetime + small buffer
	var timer := parent.get_tree().create_timer(lifetime + 0.35)
	timer.timeout.connect(func():
		if is_instance_valid(p):
			p.queue_free()
	)
	return p

static func pop_scale(node: Node2D, peak: float = 1.24, duration: float = 0.22) -> void:
	if node == null or not is_instance_valid(node):
		return
	var base: Vector2 = node.get_meta("_creative_base_scale", node.scale)
	node.set_meta("_creative_base_scale", base)
	if node.has_meta("_creative_pop_tween"):
		var prev = node.get_meta("_creative_pop_tween")
		if prev is Tween and is_instance_valid(prev):
			prev.kill()
	node.scale = base
	var tw := node.create_tween()
	node.set_meta("_creative_pop_tween", tw)
	tw.tween_property(node, "scale", base * peak, duration * 0.4).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tw.tween_property(node, "scale", base, duration * 0.6).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN_OUT)
