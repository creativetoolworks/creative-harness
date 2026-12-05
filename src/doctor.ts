import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverBlender,
  discoverExportTemplates,
  discoverFfmpegTool,
  discoverGodot,
  parseGodotMinorVersion,
} from './env.js';
import type { DoctorReport, PixelProbeResult } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function runPixelProbe(godotPath: string, godotVersion: string | null, runId: string): PixelProbeResult {
  const start = Date.now();
  const expectedRgb: [number, number, number] = [64, 192, 96];
  const probeRoot = path.join(os.tmpdir(), `creative-harness-doctor-${runId}`);
  const projDir = path.join(probeRoot, 'project');
  const outDir = path.join(probeRoot, 'out');
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const minor = parseGodotMinorVersion(godotVersion);
  const scriptSrc = path.join(REPO_ROOT, 'godot-harness', 'doctor_pixel_check.gd');
  fs.copyFileSync(scriptSrc, path.join(projDir, 'doctor_pixel_check.gd'));

  const tscn = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://doctor_pixel_check.gd" id="1"]

[node name="PixelCheck" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
grow_horizontal = 2
grow_vertical = 2
script = ExtResource("1")
`;
  fs.writeFileSync(path.join(projDir, 'pixel_check.tscn'), tscn, 'utf8');

  const projectGodot = `; Engine configuration file.
config_version=5

[application]
config/name="creative_harness_pixel_probe"
run/main_scene="res://pixel_check.tscn"
config/features=PackedStringArray("${minor}", "GL Compatibility")
config/use_custom_user_dir=true
config/custom_user_dir_name="creative_harness_doctor_${runId}"

[display]
window/size/viewport_width=160
window/size/viewport_height=120
window/size/resizable=false
window/size/borderless=true

[rendering]
renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`;
  fs.writeFileSync(path.join(projDir, 'project.godot'), projectGodot, 'utf8');

  // Run with real renderer (NOT --headless!) and real window/display session
  const args = [
    '--path',
    projDir,
    '--audio-driver',
    'Dummy',
    '--rendering-method',
    'gl_compatibility',
    '--windowed',
    '--resolution',
    '160x120',
    '--quit-after',
    '30',
    '--',
    `--ch-out=${outDir}`,
  ];

  const res = spawnSync(godotPath, args, {
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env },
  });

  const durationMs = Date.now() - start;
  const resultFile = path.join(outDir, 'probe_result.json');

  if (!fs.existsSync(resultFile)) {
    const stderr = (res.stderr ?? '').trim();
    const stdout = (res.stdout ?? '').trim();
    const detail = res.error?.message || stderr || stdout || `Godot exited with status ${res.status}`;
    return {
      status: 'unverified',
      expectedRgb,
      actualRgb: null,
      imagePath: null,
      durationMs,
      error: `Real-pixel probe did not produce output (graphics session may be unavailable): ${detail.slice(0, 400)}`,
    };
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(resultFile, 'utf8')) as {
      ok: boolean;
      renderer?: string;
      actual_rgb: [number, number, number] | null;
      image_path: string | null;
      error?: string | null;
    };
    return {
      status: parsed.ok ? 'passed' : 'failed',
      renderer: parsed.renderer,
      expectedRgb,
      actualRgb: parsed.actual_rgb,
      imagePath: parsed.image_path,
      durationMs,
      error: parsed.error ?? undefined,
    };
  } catch (err) {
    return {
      status: 'failed',
      expectedRgb,
      actualRgb: null,
      imagePath: null,
      durationMs,
      error: `Failed to parse probe_result.json: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function runDoctor(options: { skipPixelProbe?: boolean } = {}): DoctorReport {
  const runId = `doc-${crypto.randomBytes(4).toString('hex')}`;
  const godot = discoverGodot();
  const ffmpeg = discoverFfmpegTool('ffmpeg');
  const ffprobe = discoverFfmpegTool('ffprobe');
  const blender = discoverBlender();
  const exportTemplates = discoverExportTemplates(godot.version);

  const warnings: string[] = [];
  const errors: string[] = [];

  if (!godot.found || !godot.path) {
    errors.push('Godot 4 not found. Install via `brew install --cask godot` or set CREATIVE_HARNESS_GODOT.');
  }
  if (!ffmpeg.found) {
    warnings.push('ffmpeg not found; contact sheet generation will be skipped (raw PNG frames still saved).');
  }
  if (blender.found && blender.notes) {
    warnings.push(blender.notes);
  }
  if (godot.found && !exportTemplates.matchesGodot) {
    warnings.push(
      `Matching Godot export templates not found for ${godot.version ?? 'installed Godot'} (needed only when exporting release builds).`
    );
  }

  let pixelProbe: PixelProbeResult;
  if (options.skipPixelProbe) {
    pixelProbe = {
      status: 'skipped',
      expectedRgb: [64, 192, 96],
      actualRgb: null,
      imagePath: null,
      durationMs: 0,
    };
  } else if (!godot.found || !godot.path) {
    pixelProbe = {
      status: 'unverified',
      expectedRgb: [64, 192, 96],
      actualRgb: null,
      imagePath: null,
      durationMs: 0,
      error: 'Godot executable not found',
    };
  } else {
    pixelProbe = runPixelProbe(godot.path, godot.version, runId);
    if (pixelProbe.status !== 'passed') {
      warnings.push(
        `Real-pixel rendering probe is ${pixelProbe.status}: ${pixelProbe.error ?? 'unknown error'}. Logic verification (--mode logic) can still run, but --mode visual will report unverified/failed.`
      );
    }
  }

  const ok = errors.length === 0 && (options.skipPixelProbe || pixelProbe.status === 'passed');

  return {
    ok,
    runId,
    timestamp: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    tools: { godot, ffmpeg, ffprobe, blender },
    exportTemplates,
    pixelProbe,
    warnings,
    errors,
  };
}
