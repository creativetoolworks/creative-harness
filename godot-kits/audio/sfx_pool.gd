extends Node
class_name CreativeAudioKit

## Drop-in polyphonic SFX pool + combo pitch-ramp + looping BGM controller
## reusable across any Godot 4 game. Eliminates clipped sounds when eating rapid
## pellets/coins or firing fast bursts.

var _sfx_streams: Dictionary = {}
var _sfx_players: Array[AudioStreamPlayer] = []
var _sfx_priorities: PackedInt32Array = PackedInt32Array()
var _next_channel := 0
var _bgm_player: AudioStreamPlayer
var _muted := false
var _combo_count := 0
var _last_combo_msec := 0

func setup(channel_count: int = 8) -> void:
	for p in _sfx_players:
		if is_instance_valid(p):
			p.queue_free()
	_sfx_players.clear()
	_sfx_priorities.clear()
	_next_channel = 0

	var count := clampi(channel_count, 2, 24)
	for i in range(count):
		var player := AudioStreamPlayer.new()
		player.name = "SfxCh%d" % i
		add_child(player)
		_sfx_players.append(player)
		_sfx_priorities.append(0)

	if _bgm_player == null or not is_instance_valid(_bgm_player):
		_bgm_player = AudioStreamPlayer.new()
		_bgm_player.name = "BgmPlayer"
		add_child(_bgm_player)

func register_sfx(sfx_name: String, stream: AudioStream) -> void:
	if stream != null:
		_sfx_streams[sfx_name] = stream

func register_sfx_dir(dir_path: String, names: Array) -> void:
	for n in names:
		var key := str(n)
		var st = load(dir_path.path_join(key + ".wav"))
		if st is AudioStream:
			_sfx_streams[key] = st

func play_sfx(sfx_name: String, pitch_scale: float = 1.0, volume_db: float = -4.0, priority: int = 0) -> void:
	if _muted or _sfx_players.is_empty():
		return
	if not _sfx_streams.has(sfx_name):
		return

	# Prefer an idle voice; if all voices are busy, only steal one with <= priority
	var chosen := -1
	var lowest_prio := 2147483647
	var lowest_idx := -1
	for offset in range(_sfx_players.size()):
		var idx := (_next_channel + offset) % _sfx_players.size()
		var p := _sfx_players[idx]
		if not p.playing:
			chosen = idx
			break
		if _sfx_priorities[idx] < lowest_prio:
			lowest_prio = _sfx_priorities[idx]
			lowest_idx = idx
	if chosen == -1:
		if lowest_idx != -1 and priority >= lowest_prio:
			chosen = lowest_idx
		else:
			return

	_next_channel = (chosen + 1) % _sfx_players.size()
	_sfx_priorities[chosen] = priority
	var player := _sfx_players[chosen]
	if player.playing:
		player.stop()
	player.stream = _sfx_streams[sfx_name]
	player.pitch_scale = clampf(pitch_scale, 0.4, 2.5)
	player.volume_db = volume_db
	player.play()

func play_combo_sfx(
	sfx_name: String,
	combo_window_ms: int = 650,
	pitch_step: float = 0.055,
	max_pitch: float = 1.65,
	volume_db: float = -5.0
) -> void:
	var now := Time.get_ticks_msec()
	if now - _last_combo_msec <= combo_window_ms:
		_combo_count = mini(_combo_count + 1, 14)
	else:
		_combo_count = 0
	_last_combo_msec = now
	var pitch := minf(max_pitch, 1.0 + float(_combo_count) * pitch_step)
	play_sfx(sfx_name, pitch, volume_db)

func play_bgm(stream: AudioStream, volume_db: float = -12.0) -> void:
	if _bgm_player == null or stream == null:
		return
	var target_stream := stream
	if stream is AudioStreamWAV and (stream as AudioStreamWAV).loop_mode != AudioStreamWAV.LOOP_FORWARD:
		var dup := (stream as AudioStreamWAV).duplicate() as AudioStreamWAV
		dup.loop_mode = AudioStreamWAV.LOOP_FORWARD
		target_stream = dup
	var already_same := _bgm_player.playing and _bgm_player.stream != null and _bgm_player.stream.resource_path == stream.resource_path and stream.resource_path != ""
	_bgm_player.volume_db = -80.0 if _muted else volume_db
	_bgm_player.set_meta("_target_vol", volume_db)
	if not already_same:
		if _bgm_player.playing:
			_bgm_player.stop()
		_bgm_player.stream = target_stream
		_bgm_player.play()

func set_muted(muted: bool) -> void:
	_muted = muted
	if _bgm_player != null and is_instance_valid(_bgm_player):
		var target_vol: float = float(_bgm_player.get_meta("_target_vol", -12.0))
		_bgm_player.volume_db = -80.0 if _muted else target_vol
	if _muted:
		for p in _sfx_players:
			if is_instance_valid(p) and p.playing:
				p.stop()

func is_muted() -> bool:
	return _muted

func _exit_tree() -> void:
	if _bgm_player != null and is_instance_valid(_bgm_player):
		_bgm_player.stop()
		_bgm_player.stream = null
	for p in _sfx_players:
		if is_instance_valid(p):
			p.stop()
			p.stream = null
	_sfx_streams.clear()
