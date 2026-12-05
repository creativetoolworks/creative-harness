import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { CapturedFrame, ContactSheetInfo } from './types.js';

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

export function buildContactSheet(
  ffmpegPath: string | null,
  frames: CapturedFrame[],
  outPath: string
): ContactSheetInfo {
  if (!ffmpegPath) {
    return { status: 'skipped', path: null, reason: 'ffmpeg not found; inspect raw frames[].path directly' };
  }
  if (frames.length === 0) {
    return { status: 'skipped', path: null, reason: 'no frames captured' };
  }
  const existing = frames.filter((f) => fs.existsSync(f.path));
  if (existing.length === 0) {
    return { status: 'failed', path: null, reason: 'none of the recorded frame files exist on disk' };
  }

  const cols = existing.length >= 7 ? 4 : Math.min(3, existing.length);
  const rows = Math.ceil(existing.length / cols);
  const tileW = 480;
  const headerH = 28;
  const contentH = 270;
  const tileH = contentH + headerH;

  const inputArgs: string[] = [];
  const filterParts: string[] = [];

  existing.forEach((f, idx) => {
    inputArgs.push('-i', f.path);
    const badge = escapeDrawtext(`#${f.seq} [${f.kind}] t=${f.tick} ${f.label}`);
    filterParts.push(
      `[${idx}:v]scale=${tileW}:${contentH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:${headerH}+(oh-${headerH}-ih)/2:color=#111318,drawbox=x=0:y=0:w=iw:h=${headerH}:color=#0b0d12:t=fill,drawtext=text='${badge}':x=8:y=7:fontsize=14:fontcolor=white[v${idx}]`
    );
  });

  const streamLabels = existing.map((_, idx) => `[v${idx}]`).join('');
  if (existing.length === 1) {
    filterParts.push(`[v0]copy[out]`);
  } else {
    filterParts.push(`${streamLabels}concat=n=${existing.length}:v=1:a=0,tile=${cols}x${rows}:padding=6:color=#1e222b[out]`);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp.png`;

  const res = spawnSync(
    ffmpegPath,
    ['-y', ...inputArgs, '-filter_complex', filterParts.join(';'), '-map', '[out]', '-frames:v', '1', tmpPath],
    { encoding: 'utf8', timeout: 30000 }
  );

  if (res.status === 0 && fs.existsSync(tmpPath)) {
    fs.renameSync(tmpPath, outPath);
    return { status: 'labeled', path: outPath };
  }

  // Fallback without drawtext (in case ffmpeg lacks libfreetype/fontconfig)
  const fallbackParts: string[] = [];
  existing.forEach((_, idx) => {
    fallbackParts.push(
      `[${idx}:v]scale=${tileW}:${contentH}:force_original_aspect_ratio=decrease,pad=${tileW}:${contentH}:(ow-iw)/2:(oh-ih)/2:color=#111318[v${idx}]`
    );
  });
  if (existing.length === 1) {
    fallbackParts.push(`[v0]copy[out]`);
  } else {
    fallbackParts.push(`${streamLabels}concat=n=${existing.length}:v=1:a=0,tile=${cols}x${rows}:padding=6:color=#1e222b[out]`);
  }

  const fb = spawnSync(
    ffmpegPath,
    ['-y', ...inputArgs, '-filter_complex', fallbackParts.join(';'), '-map', '[out]', '-frames:v', '1', tmpPath],
    { encoding: 'utf8', timeout: 30000 }
  );
  if (fb.status === 0 && fs.existsSync(tmpPath)) {
    fs.renameSync(tmpPath, outPath);
    return {
      status: 'unlabeled_fallback',
      path: outPath,
      reason: 'ffmpeg drawtext unavailable; tick/action labels omitted (inspect frames[] metadata alongside sheet)',
    };
  }

  return {
    status: 'failed',
    path: null,
    reason: (fb.stderr || res.stderr || 'ffmpeg tile failed').trim().slice(0, 240),
  };
}
