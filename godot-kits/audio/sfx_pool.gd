extends Node
class_name CreativeAudioKit

## Drop-in polyphonic SFX pool + combo pitch-ramp + priority voice routing +
## sample-variant playback + continuous loop SFX channel (e.g. boost jet) +
## looping BGM with automatic ducking when high-impact SFX fire.

var _sfx_streams: Dictionary = {}
var _sfx_players: Array[AudioStreamPlayer] = []
var _sfx_priorities: PackedInt32Array = PackedInt32Array()
var _next_channel := 0
var _bgm_player: AudioStreamPlayer
var _loop_sfx_player: AudioStreamPlayer
var _muted := false
var _combo_count := 0
var _last_combo_msec := 0
var _bgm_target_vol := -12.0
var _duck_timer := 0.0
var _duck_db := 0.0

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

	if _loop_sfx_player == null or not is_instance_valid(_loop_sfx_player):
		_loop_sfx_player = AudioStreamPlayer.new()
		_loop_sfx_player.name = "LoopSfxPlayer"
		add_child(_loop_sfx_player)

func _process(delta: float) -> void:
	if _duck_timer > 0.0:
		_duck_timer = maxf(0.0, _duck_timer - delta)
		if _duck_timer <= 0.0:
			_duck_db = 0.0
		_apply_bgm_volume()

func _apply_bgm_volume() -> void:
	if _bgm_player == null or not is_instance_valid(_bgm_player):
		return
	if _muted:
		_bgm_player.volume_db = -80.0
	else:
		_bgm_player.volume_db = _bgm_target_vol - _duck_db

func duck_bgm(duck_db: float = 8.0, duration: float = 0.55) -> void:
	_duck_db = maxf(_duck_db, duck_db)
	_duck_timer = maxf(_duck_timer, duration)
	_apply_bgm_volume()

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

func play_variant_combo_sfx(
	variants: Array,
	combo_window_ms: int = 650,
	pitch_step: float = 0.048,
	max_pitch: float = 1.58,
	volume_db: float = -6.0
) -> void:
	if variants.is_empty():
		return
	var now := Time.get_ticks_msec()
	if now - _last_combo_msec <= combo_window_ms:
		_combo_count = mini(_combo_count + 1, 12)
	else:
		_combo_count = 0
	_last_combo_msec = now
	var key := str(variants[_combo_count % variants.size()])
	var pitch := minf(max_pitch, 0.96 + float(_combo_count) * pitch_step)
	play_sfx(key, pitch, volume_db, 0)

func play_combo_sfx(
	sfx_name: String,
	combo_window_ms: int = 650,
	pitch_step: float = 0.055,
	max_pitch: float = 1.65,
	volume_db: float = -5.0
) -> void:
	play_variant_combo_sfx([sfx_name], combo_window_ms, pitch_step, max_pitch, volume_db)

static func _make_looping_stream(base: AudioStream) -> AudioStream:
	if base is AudioStreamOggVorbis:
		var ogg := (base as AudioStreamOggVorbis).duplicate() as AudioStreamOggVorbis
		ogg.loop = true
		return ogg
	if not (base is AudioStreamWAV):
		return base
	var wav := base as AudioStreamWAV
	var dup := wav.duplicate() as AudioStreamWAV
	dup.loop_mode = AudioStreamWAV.LOOP_FORWARD
	if dup.loop_end <= dup.loop_begin:
		var channels := 2 if dup.stereo else 1
		var bytes_per_sample := 2 if dup.format == AudioStreamWAV.FORMAT_16_BITS else (1 if dup.format == AudioStreamWAV.FORMAT_8_BITS else 0)
		var total_frames := 0
		if bytes_per_sample > 0 and dup.data.size() > 0:
			total_frames = int(dup.data.size() / (bytes_per_sample * channels))
		if total_frames <= 0:
			total_frames = maxi(1, int(round(dup.get_length() * float(maxi(1, dup.mix_rate)))))
		dup.loop_begin = 0
		dup.loop_end = total_frames
	return dup

func start_loop_sfx(sfx_name: String, volume_db: float = -9.0) -> void:
	if _muted or _loop_sfx_player == null or not _sfx_streams.has(sfx_name):
		return
	var base: AudioStream = _sfx_streams[sfx_name]
	if _loop_sfx_player.playing and str(_loop_sfx_player.get_meta("_loop_key", "")) == sfx_name:
		return
	var st := _make_looping_stream(base)
	if _loop_sfx_player.playing:
		_loop_sfx_player.stop()
	_loop_sfx_player.stream = st
	_loop_sfx_player.volume_db = volume_db
	_loop_sfx_player.set_meta("_loop_key", sfx_name)
	_loop_sfx_player.play()

func stop_loop_sfx() -> void:
	if _loop_sfx_player != null and is_instance_valid(_loop_sfx_player):
		if _loop_sfx_player.playing:
			_loop_sfx_player.stop()
		_loop_sfx_player.set_meta("_loop_key", "")

func play_bgm(stream: AudioStream, volume_db: float = -12.0) -> void:
	if _bgm_player == null or stream == null:
		return
	var target_stream := _make_looping_stream(stream)
	var already_same: bool = _bgm_player.playing and str(_bgm_player.get_meta("_bgm_path", "")) == stream.resource_path and stream.resource_path != ""
	_bgm_target_vol = volume_db
	_apply_bgm_volume()
	if not already_same:
		if _bgm_player.playing:
			_bgm_player.stop()
		_bgm_player.stream = target_stream
		_bgm_player.set_meta("_bgm_path", stream.resource_path)
		_bgm_player.play()

func set_muted(muted: bool) -> void:
	_muted = muted
	_apply_bgm_volume()
	if _muted:
		stop_loop_sfx()
		for p in _sfx_players:
			if is_instance_valid(p) and p.playing:
				p.stop()

func is_muted() -> bool:
	return _muted

func _exit_tree() -> void:
	if _bgm_player != null and is_instance_valid(_bgm_player):
		_bgm_player.stop()
		_bgm_player.stream = null
	if _loop_sfx_player != null and is_instance_valid(_loop_sfx_player):
		_loop_sfx_player.stop()
		_loop_sfx_player.stream = null
	for p in _sfx_players:
		if is_instance_valid(p):
			p.stop()
			p.stream = null
	_sfx_streams.clear()
