extends RefCounted

const BaseVerify = preload("res://tests/verify_main.gd")

func run(h) -> void:
	var main: Node = h.tree.current_scene
	main.call("apply_skin", "neon")
	await h.wait_frames(2)
	await h.assert_eq("neon_skin_applied", main.active_skin, "neon")
	var base := BaseVerify.new()
	await base.run(h)
