import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ToolInfo } from './types.js';

function whichBinary(name: string): string | null {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(cmd, [name], { encoding: 'utf8', timeout: 5000 });
  if (res.status === 0 && res.stdout) {
    const first = res.stdout.trim().split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) return first;
  }
  return null;
}

function firstExisting(candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function readVersionVerified(bin: string, args: string[]): { ok: boolean; line: string | null; error?: string } {
  const res = spawnSync(bin, args, { encoding: 'utf8', timeout: 10000 });
  if (res.error) {
    return { ok: false, line: null, error: res.error.message };
  }
  if (res.status !== 0) {
    return { ok: false, line: null, error: `Exited with status ${res.status}` };
  }
  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  const firstLine = output.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? null;
  if (!firstLine) {
    return { ok: false, line: null, error: 'Version output was empty' };
  }
  return { ok: true, line: firstLine };
}

export function parseGodotMinorVersion(versionLine: string | null): string {
  if (!versionLine) return '4.4';
  const m = versionLine.match(/^(\d+\.\d+)/);
  return m?.[1] ?? '4.4';
}

export function parseGodotMajorMinor(versionLine: string | null): { major: number; minor: number } | null {
  if (!versionLine) return null;
  const m = versionLine.match(/^(\d+)\.(\d+)/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]) };
}

export function parseGodotTemplateKey(versionLine: string | null): string | null {
  if (!versionLine) return null;
  const m = versionLine.match(/^(\d+\.\d+(?:\.\d+)?\.[a-zA-Z0-9_-]+)/);
  return m?.[1] ?? null;
}

export function discoverGodot(): ToolInfo {
  const envOverride = process.env.CREATIVE_HARNESS_GODOT;
  const foundPath = envOverride
    ? fs.existsSync(envOverride)
      ? envOverride
      : null
    : firstExisting([
        whichBinary('godot'),
        whichBinary('godot4'),
        '/opt/homebrew/bin/godot',
        '/usr/local/bin/godot',
        '/Applications/Godot.app/Contents/MacOS/Godot',
        '/Applications/Godot_mono.app/Contents/MacOS/Godot',
      ]);

  if (!foundPath) {
    return {
      name: 'godot',
      found: false,
      path: null,
      version: null,
      required: true,
      notes: envOverride
        ? `CREATIVE_HARNESS_GODOT points to non-existent path: ${envOverride}`
        : 'Install Godot 4 (macOS: brew install --cask godot) or set CREATIVE_HARNESS_GODOT',
    };
  }

  const ver = readVersionVerified(foundPath, ['--version']);
  const mm = parseGodotMajorMinor(ver.line);
  if (!ver.ok || !ver.line || !mm || mm.major < 4 || (mm.major === 4 && mm.minor < 5)) {
    return {
      name: 'godot',
      found: false,
      path: foundPath,
      version: ver.line,
      required: true,
      notes: `Executable at '${foundPath}' does not meet minimum Godot >= 4.5 requirement (${ver.error ?? `got '${ver.line ?? ''}'`}; Godot 4.5+ is required for Logger API).`,
    };
  }

  return {
    name: 'godot',
    found: true,
    path: foundPath,
    version: ver.line,
    required: true,
  };
}

export function discoverFfmpegTool(name: 'ffmpeg' | 'ffprobe'): ToolInfo {
  const foundPath = firstExisting([
    whichBinary(name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ]);

  if (!foundPath) {
    return {
      name,
      found: false,
      path: null,
      version: null,
      required: false,
      notes: `Optional in v0.1 (used for contact sheets). Install via: brew install ffmpeg`,
    };
  }

  const ver = readVersionVerified(foundPath, ['-version']);
  if (!ver.ok || !ver.line) {
    return {
      name,
      found: false,
      path: foundPath,
      version: null,
      required: false,
      notes: `Executable at '${foundPath}' failed -version check (${ver.error ?? 'unknown error'}).`,
    };
  }

  return {
    name,
    found: true,
    path: foundPath,
    version: ver.line,
    required: false,
  };
}

export function discoverBlender(): ToolInfo {
  const foundPath = firstExisting([
    process.env.CREATIVE_HARNESS_BLENDER,
    whichBinary('blender'),
    '/Applications/Blender.app/Contents/MacOS/Blender',
    '/opt/homebrew/bin/blender',
  ]);

  if (!foundPath) {
    return {
      name: 'blender',
      found: false,
      path: null,
      version: null,
      required: false,
      notes: 'Not required for v0.1 Godot 2D workflow. Needed in Phase 2 (recommend Blender >= 3.5).',
    };
  }

  const ver = readVersionVerified(foundPath, ['--version']);
  if (!ver.ok || !ver.line) {
    return {
      name: 'blender',
      found: false,
      path: foundPath,
      version: null,
      required: false,
      notes: `Executable at '${foundPath}' failed --version check (${ver.error ?? 'unknown error'}).`,
    };
  }

  let notes: string | undefined;
  const verMatch = ver.line.match(/Blender\s+(\d+)\.(\d+)/i);
  if (verMatch) {
    const major = Number(verMatch[1]);
    const minor = Number(verMatch[2]);
    if (major < 3 || (major === 3 && minor < 5)) {
      notes = `Detected Blender ${major}.${minor}; Godot recommends Blender >= 3.5 for direct .blend / modern glTF workflows (Phase 2).`;
    }
  }

  return {
    name: 'blender',
    found: true,
    path: foundPath,
    version: ver.line,
    required: false,
    notes,
  };
}

export function discoverExportTemplates(godotVersion: string | null): {
  dir: string | null;
  installedVersions: string[];
  matchesGodot: boolean;
} {
  const home = os.homedir();
  const candidates =
    process.platform === 'darwin'
      ? [path.join(home, 'Library', 'Application Support', 'Godot', 'export_templates')]
      : process.platform === 'win32'
        ? [path.join(process.env.APPDATA ?? home, 'Godot', 'export_templates')]
        : [path.join(home, '.local', 'share', 'godot', 'export_templates')];

  const dir = candidates.find((d) => fs.existsSync(d)) ?? null;
  if (!dir) {
    return { dir: null, installedVersions: [], matchesGodot: false };
  }

  let installedVersions: string[] = [];
  try {
    installedVersions = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    installedVersions = [];
  }

  const key = parseGodotTemplateKey(godotVersion);
  const matchesGodot = key ? installedVersions.includes(key) : false;
  return { dir, installedVersions, matchesGodot };
}
