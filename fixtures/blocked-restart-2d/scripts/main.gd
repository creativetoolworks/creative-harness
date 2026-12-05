extends Node2D

const MOVE_SPEED := 260.0
const START_POS := Vector2(180, 180)

var phase := "title"
var score := 0
var run_count := 0

@onready var player: CharacterBody2D = $Player
@onready var hazard: Area2D = $Hazard
@onready var hud_label: Label = $UI/HUDLabel
@onready var title_panel: PanelContainer = $UI/TitlePanel
@onready var game_over_panel: PanelContainer = $UI/GameOverPanel
@onready var start_button: Button = $UI/TitlePanel/VBox/StartButton
@onready var restart_button: Button = $UI/GameOverPanel/VBox/RestartButton
@onready var accidental_blocker: ColorRect = $UI/AccidentalBlocker

func _ready() -> void:
	start_button.set_meta("test_id", "start_button")
	restart_button.set_meta("test_id", "restart_button")
	start_button.pressed.connect(_on_start_pressed)
	restart_button.pressed.connect(_on_restart_pressed)
	hazard.body_entered.connect(_on_hazard_body_entered)
	_sync_ui()

func _physics_process(_delta: float) -> void:
	if phase != "playing":
		player.velocity = Vector2.ZERO
		return
	var dir := 0.0
	if Input.is_action_pressed("move_right"):
		dir += 1.0
	player.velocity = Vector2(dir * MOVE_SPEED, 0.0)
	player.move_and_slide()
	if dir > 0.0:
		score += 1
		_sync_ui()

func _on_start_pressed() -> void:
	_start_new_run()

func _on_restart_pressed() -> void:
	_start_new_run()

func _start_new_run() -> void:
	phase = "playing"
	score = 0
	run_count += 1
	player.position = START_POS
	player.velocity = Vector2.ZERO
	accidental_blocker.visible = false
	_sync_ui()

func _on_hazard_body_entered(body: Node2D) -> void:
	if phase == "playing" and body == player:
		phase = "game_over"
		# Intentional bug in fixture: an invisible fullscreen ColorRect with mouse_filter=STOP
		# becomes visible on game over and silently eats clicks meant for RestartButton!
		accidental_blocker.visible = true
		_sync_ui()

func _sync_ui() -> void:
	hud_label.text = "Phase: %s | Score: %d | Run: %d" % [phase, score, run_count]
	title_panel.visible = (phase == "title")
	game_over_panel.visible = (phase == "game_over")

func get_harness_state() -> Dictionary:
	return {
		"phase": phase,
		"score": score,
		"run_count": run_count,
		"player_pos": [snapped(player.position.x, 0.1), snapped(player.position.y, 0.1)],
	}
