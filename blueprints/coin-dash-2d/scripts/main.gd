extends Node2D

const MOVE_SPEED := 240.0
const HAZARD_SPEED := 70.0
const HAZARD_MIN_X := 380.0
const HAZARD_MAX_X := 500.0
const PLAYER_START := Vector2(120, 192)
const HAZARD_START := Vector2(440, 264)

var phase := "title"
var score := 0
var run_count := 0
var active_skin := "default"
var _hazard_dir := 1.0
var _pickup_flash_timer := 0.0

@onready var floor_rect: ColorRect = $Floor
@onready var player: CharacterBody2D = $Player
@onready var player_sprite: Sprite2D = $Player/Sprite
@onready var hazard: Area2D = $Hazard
@onready var hazard_sprite: Sprite2D = $Hazard/Sprite
@onready var coins_root: Node2D = $Coins
@onready var walls_root: Node2D = $Walls
@onready var score_label: Label = $UI/ScoreLabel
@onready var status_label: Label = $UI/StatusLabel
@onready var title_panel: PanelContainer = $UI/TitlePanel
@onready var end_panel: PanelContainer = $UI/EndPanel
@onready var end_title: Label = $UI/EndPanel/VBox/EndTitle
@onready var end_score: Label = $UI/EndPanel/VBox/EndScore
@onready var start_button: Button = $UI/TitlePanel/VBox/StartButton
@onready var restart_button: Button = $UI/EndPanel/VBox/RestartButton

func _ready() -> void:
	start_button.set_meta("test_id", "start_button")
	restart_button.set_meta("test_id", "restart_button")
	score_label.set_meta("test_id", "score_label")
	status_label.set_meta("test_id", "status_label")

	start_button.pressed.connect(_start_new_run)
	restart_button.pressed.connect(_start_new_run)
	hazard.body_entered.connect(_on_hazard_body_entered)

	# Connect coin signals exactly ONCE in _ready() so restarting never duplicates scoring
	for c in coins_root.get_children():
		var area: Area2D = c
		area.body_entered.connect(_on_coin_body_entered.bind(area))

	apply_skin("default")
	_sync_ui()

func apply_skin(skin_name: String) -> void:
	var base := "res://assets/skins/%s" % skin_name
	var p_tex: Texture2D = load(base + "/player.png")
	var c_tex: Texture2D = load(base + "/coin.png")
	var h_tex: Texture2D = load(base + "/hazard.png")
	var w_tex: Texture2D = load(base + "/wall.png")
	if p_tex == null or c_tex == null or h_tex == null or w_tex == null:
		push_error("Failed to load skin '%s'" % skin_name)
		return
	active_skin = skin_name
	player_sprite.texture = p_tex
	hazard_sprite.texture = h_tex
	for c in coins_root.get_children():
		var sp: Sprite2D = c.get_node("Sprite")
		sp.texture = c_tex
	for w in walls_root.get_children():
		var tr: TextureRect = w.get_node("Visual")
		tr.texture = w_tex
	floor_rect.color = Color(0.08, 0.05, 0.14, 1) if skin_name == "neon" else Color(0.11, 0.13, 0.18, 1)
	_sync_ui()

func _physics_process(delta: float) -> void:
	if _pickup_flash_timer > 0.0:
		_pickup_flash_timer = maxf(0.0, _pickup_flash_timer - delta)
		player_sprite.modulate = Color(1.4, 1.4, 1.0, 1.0) if _pickup_flash_timer > 0.0 else Color.WHITE

	if phase != "playing":
		player.velocity = Vector2.ZERO
		return

	var input_vec := Vector2.ZERO
	if Input.is_action_pressed("move_right"):
		input_vec.x += 1.0
	if Input.is_action_pressed("move_left"):
		input_vec.x -= 1.0
	if Input.is_action_pressed("move_down"):
		input_vec.y += 1.0
	if Input.is_action_pressed("move_up"):
		input_vec.y -= 1.0
	if input_vec.length_squared() > 0.0:
		input_vec = input_vec.normalized()

	player.velocity = input_vec * MOVE_SPEED
	player.move_and_slide()

	# Patrol hazard horizontally along bottom lane
	hazard.position.x += _hazard_dir * HAZARD_SPEED * delta
	if hazard.position.x >= HAZARD_MAX_X:
		hazard.position.x = HAZARD_MAX_X
		_hazard_dir = -1.0
	elif hazard.position.x <= HAZARD_MIN_X:
		hazard.position.x = HAZARD_MIN_X
		_hazard_dir = 1.0

func _start_new_run() -> void:
	phase = "playing"
	score = 0
	run_count += 1
	_hazard_dir = 1.0
	_pickup_flash_timer = 0.0
	player_sprite.modulate = Color.WHITE
	player.position = PLAYER_START
	player.velocity = Vector2.ZERO
	hazard.position = HAZARD_START

	for c in coins_root.get_children():
		var area: Area2D = c
		area.visible = true
		area.set_deferred("monitoring", true)
		area.set_deferred("monitorable", true)
	_sync_ui()

func _on_coin_body_entered(body: Node2D, coin_area: Area2D) -> void:
	if phase != "playing" or body != player or not coin_area.visible:
		return
	coin_area.visible = false
	coin_area.set_deferred("monitoring", false)
	coin_area.set_deferred("monitorable", false)
	score += 10
	_pickup_flash_timer = 0.15
	if _count_remaining_coins() == 0:
		phase = "victory"
	_sync_ui()

func _on_hazard_body_entered(body: Node2D) -> void:
	if phase != "playing" or body != player:
		return
	phase = "game_over"
	_sync_ui()

func _count_remaining_coins() -> int:
	var rem := 0
	for c in coins_root.get_children():
		if (c as Area2D).visible:
			rem += 1
	return rem

func _sync_ui() -> void:
	score_label.text = "Score: %d | Skin: %s" % [score, active_skin]
	status_label.text = "Phase: %s | Run: %d" % [phase, run_count]
	title_panel.visible = (phase == "title")
	end_panel.visible = (phase == "game_over" or phase == "victory")
	if phase == "victory":
		end_title.text = "VICTORY!"
	else:
		end_title.text = "GAME OVER"
	end_score.text = "Score: %d" % score

func get_harness_state() -> Dictionary:
	return {
		"phase": phase,
		"score": score,
		"coins_remaining": _count_remaining_coins(),
		"run_count": run_count,
		"skin": active_skin,
		"player_pos": [snapped(player.position.x, 0.1), snapped(player.position.y, 0.1)],
		"hazard_pos": [snapped(hazard.position.x, 0.1), snapped(hazard.position.y, 0.1)],
	}
