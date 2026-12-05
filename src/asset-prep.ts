import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { discoverFfmpegTool } from './env.js';

export type AnchorMode = 'center' | 'bottom-center' | 'top-center';

export interface AssetPrepOptions {
  inputPath: string;
  outputPath: string;
  width?: number;
  height?: number;
  anchor?: AnchorMode;
  padding?: number;
  tolerance?: number;
  feather?: number;
  noKey?: boolean;
  sheetPath?: string;
}

export interface AssetPrepResult {
  ok: boolean;
  inputPath: string;
  outputPath: string;
  sourceSize: [number, number];
  outputSize: [number, number];
  trimmedBounds: [number, number, number, number];
  alreadyTransparent: boolean;
  detectedBgRgb: [number, number, number] | null;
  transparentRatio: number;
  clippedEdges: { top: boolean; right: boolean; bottom: boolean; left: boolean };
  haloRatio: number;
  sheetPath: string | null;
  warnings: string[];
  error?: string;
}

function probeImageSize(ffprobePath: string, imagePath: string): [number, number] | null {
  const res = spawnSync(
    ffprobePath,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', imagePath],
    { encoding: 'utf8', timeout: 10000 }
  );
  if (res.status !== 0 || !res.stdout) return null;
  try {
    const parsed = JSON.parse(res.stdout) as { streams?: Array<{ width?: number; height?: number }> };
    const st = parsed.streams?.[0];
    if (st && typeof st.width === 'number' && typeof st.height === 'number') {
      return [st.width, st.height];
    }
  } catch {
    return null;
  }
  return null;
}

function decodeToRgba(ffmpegPath: string, imagePath: string, w: number, h: number): Buffer | null {
  const res = spawnSync(
    ffmpegPath,
    ['-v', 'error', '-i', imagePath, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    { maxBuffer: Math.max(32 * 1024 * 1024, w * h * 4 + 1024 * 1024), timeout: 20000 }
  );
  if (res.status !== 0 || !Buffer.isBuffer(res.stdout)) return null;
  if (res.stdout.length < w * h * 4) return null;
  return Buffer.from(res.stdout.subarray(0, w * h * 4));
}

function encodeRgbaToPng(
  ffmpegPath: string,
  rgba: Buffer,
  srcW: number,
  srcH: number,
  outPath: string,
  targetW?: number,
  targetH?: number
): boolean {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp.png`;
  const args = ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${srcW}x${srcH}`, '-i', '-'];
  if (targetW && targetH && (targetW !== srcW || targetH !== srcH)) {
    args.push('-vf', `scale=${targetW}:${targetH}:flags=lanczos`);
  }
  args.push('-frames:v', '1', tmpPath);

  const res = spawnSync(ffmpegPath, args, { input: rgba, timeout: 20000 });
  if (res.status === 0 && fs.existsSync(tmpPath)) {
    fs.renameSync(tmpPath, outPath);
    return true;
  }
  return false;
}

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function detectBorderBackground(rgba: Buffer, w: number, h: number): {
  alreadyTransparent: boolean;
  bgRgb: [number, number, number];
} {
  let borderSamples = 0;
  let transparentBorder = 0;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  const sample = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    const a = rgba[idx + 3] ?? 255;
    borderSamples++;
    if (a < 32) {
      transparentBorder++;
      return;
    }
    rs.push(rgba[idx] ?? 0);
    gs.push(rgba[idx + 1] ?? 0);
    bs.push(rgba[idx + 2] ?? 0);
  };

  const stepX = Math.max(1, Math.floor(w / 32));
  const stepY = Math.max(1, Math.floor(h / 32));
  for (let x = 0; x < w; x += stepX) {
    sample(x, 0);
    sample(x, h - 1);
  }
  for (let y = 0; y < h; y += stepY) {
    sample(0, y);
    sample(w - 1, y);
  }

  if (borderSamples > 0 && transparentBorder / borderSamples > 0.7) {
    return { alreadyTransparent: true, bgRgb: [0, 0, 0] };
  }

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length / 2);
  return {
    alreadyTransparent: false,
    bgRgb: [rs[mid] ?? 255, gs[mid] ?? 255, bs[mid] ?? 255],
  };
}

function isHighChromaKey(rgb: [number, number, number]): boolean {
  const [r, g, b] = rgb;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  return maxC - minC >= 170;
}

function floodFillRemoveBackground(
  rgba: Buffer,
  w: number,
  h: number,
  bgRgb: [number, number, number],
  tolerance: number,
  feather: number
): void {
  const total = w * h;
  const visited = new Uint8Array(total);
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const chromaMode = isHighChromaKey(bgRgb);

  const maxDist = tolerance + feather;
  const tryEnqueue = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const p = y * w + x;
    if (visited[p]) return;
    const idx = p * 4;
    const a = rgba[idx + 3] ?? 255;
    const d = a < 16 ? 0 : colorDist(rgba[idx] ?? 0, rgba[idx + 1] ?? 0, rgba[idx + 2] ?? 0, bgRgb[0], bgRgb[1], bgRgb[2]);
    if (d <= maxDist) {
      visited[p] = 1;
      bgMask[p] = d <= tolerance ? 2 : 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    tryEnqueue(0, y);
    tryEnqueue(w - 1, y);
  }

  // For high-chroma studio keys (#FF00FF magenta / #00FF00 green), also punch enclosed interior holes
  // (e.g. claw ring holes, gaps between limbs/prongs) without touching white eyes/highlights.
  if (chromaMode) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        if (visited[p]) continue;
        const idx = p * 4;
        const d = colorDist(rgba[idx] ?? 0, rgba[idx + 1] ?? 0, rgba[idx + 2] ?? 0, bgRgb[0], bgRgb[1], bgRgb[2]);
        if (d <= tolerance) {
          visited[p] = 1;
          bgMask[p] = 2;
          queue[tail++] = p;
        }
      }
    }
  }

  while (head < tail) {
    const p = queue[head++]!;
    if (bgMask[p] !== 2) continue;
    const x = p % w;
    const y = (p - x) / w;
    tryEnqueue(x + 1, y);
    tryEnqueue(x - 1, y);
    tryEnqueue(x, y + 1);
    tryEnqueue(x, y - 1);
  }

  // Apply alpha from bgMask
  for (let p = 0; p < total; p++) {
    const m = bgMask[p];
    if (m === 2) {
      rgba[p * 4 + 3] = 0;
    } else if (m === 1) {
      const idx = p * 4;
      const d = colorDist(rgba[idx] ?? 0, rgba[idx + 1] ?? 0, rgba[idx + 2] ?? 0, bgRgb[0], bgRgb[1], bgRgb[2]);
      const t = Math.max(0, Math.min(1, (d - tolerance) / Math.max(1, feather)));
      rgba[idx + 3] = Math.round((rgba[idx + 3] ?? 255) * t);
    }
  }

  // On high-res chroma images (>= 512px), erode 2px of JPEG chroma-spill rim before defringe
  if (chromaMode && Math.max(w, h) >= 512) {
    for (let pass = 0; pass < 2; pass++) {
      const prevA = new Uint8Array(total);
      for (let p = 0; p < total; p++) prevA[p] = rgba[p * 4 + 3] ?? 0;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const p = y * w + x;
          if (prevA[p]! === 0) continue;
          const adjZero =
            prevA[p - 1]! < 32 ||
            prevA[p + 1]! < 32 ||
            prevA[p - w]! < 32 ||
            prevA[p + w]! < 32;
          if (!adjZero) continue;
          const idx = p * 4;
          const r = rgba[idx] ?? 0;
          const g = rgba[idx + 1] ?? 0;
          const b = rgba[idx + 2] ?? 0;
          const d = colorDist(r, g, b, bgRgb[0], bgRgb[1], bgRgb[2]);
          const isMagentaSpill = bgRgb[0] > 180 && bgRgb[2] > 180 && bgRgb[1] < 80 && Math.min(r, b) > g + 22;
          const isGreenSpill = bgRgb[1] > 180 && bgRgb[0] < 80 && bgRgb[2] < 80 && g > Math.max(r, b) + 22;
          if (d <= tolerance + feather * 2.2 || isMagentaSpill || isGreenSpill) {
            rgba[idx + 3] = 0;
          }
        }
      }
    }
  }

  // Defringe + VFX color despill pass on boundary pixels
  const orig = Buffer.from(rgba);
  const isMagentaKey = bgRgb[0] > 180 && bgRgb[2] > 180 && bgRgb[1] < 80;
  const isGreenKey = bgRgb[1] > 180 && bgRgb[0] < 80 && bgRgb[2] < 80;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const idx = p * 4;
      const a = orig[idx + 3] ?? 0;
      if (a === 0) continue;

      let touchesTransparent = false;
      for (let dy = -2; dy <= 2 && !touchesTransparent; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          if ((orig[(ny * w + nx) * 4 + 3] ?? 0) < 32) {
            touchesTransparent = true;
            break;
          }
        }
      }
      if (!touchesTransparent && a > 240) continue;

      const r = orig[idx] ?? 0;
      const g = orig[idx + 1] ?? 0;
      const b = orig[idx + 2] ?? 0;
      const dBg = colorDist(r, g, b, bgRgb[0], bgRgb[1], bgRgb[2]);
      const hasSpill =
        (isMagentaKey && Math.min(r, b) > g + 18) || (isGreenKey && g > Math.max(r, b) + 18);
      if (dBg > tolerance + feather * 2.0 && !hasSpill && a > 220) continue;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const nIdx = (ny * w + nx) * 4;
          const na = orig[nIdx + 3] ?? 0;
          if (na < 245) continue;
          const nr = orig[nIdx] ?? 0;
          const ng = orig[nIdx + 1] ?? 0;
          const nb = orig[nIdx + 2] ?? 0;
          const nd = colorDist(nr, ng, nb, bgRgb[0], bgRgb[1], bgRgb[2]);
          const nSpill =
            (isMagentaKey && Math.min(nr, nb) > ng + 18) || (isGreenKey && ng > Math.max(nr, nb) + 18);
          if (nd <= tolerance + feather * 1.4 || nSpill) continue;
          sr += nr;
          sg += ng;
          sb += nb;
          count++;
        }
      }
      if (count > 0) {
        rgba[idx] = Math.round(sr / count);
        rgba[idx + 1] = Math.round(sg / count);
        rgba[idx + 2] = Math.round(sb / count);
      } else if (isMagentaKey && hasSpill) {
        const cap = Math.min(255, g + 12);
        rgba[idx] = Math.min(r, cap);
        rgba[idx + 2] = Math.min(b, cap);
      } else if (isGreenKey && hasSpill) {
        rgba[idx + 1] = Math.min(g, Math.max(r, b));
      }
    }
  }
}

function bleedOpaqueColorsIntoTransparent(rgba: Buffer, w: number, h: number, passes = 4): void {
  // Replace RGB of alpha==0 pixels with nearest opaque neighbor RGB so Lanczos downscaling
  // never bleeds the old chroma-key color back into anti-aliased sprite edges.
  const hasColor = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if ((rgba[p * 4 + 3] ?? 0) >= 16) {
      hasColor[p] = 1;
    }
  }
  for (let pass = 0; pass < passes; pass++) {
    const prevColor = Uint8Array.from(hasColor);
    const prevRgba = Buffer.from(rgba);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (prevColor[p]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const np = ny * w + nx;
            if (!prevColor[np]) continue;
            const nIdx = np * 4;
            sr += prevRgba[nIdx] ?? 0;
            sg += prevRgba[nIdx + 1] ?? 0;
            sb += prevRgba[nIdx + 2] ?? 0;
            cnt++;
          }
        }
        if (cnt > 0) {
          const idx = p * 4;
          rgba[idx] = Math.round(sr / cnt);
          rgba[idx + 1] = Math.round(sg / cnt);
          rgba[idx + 2] = Math.round(sb / cnt);
          hasColor[p] = 1;
        }
      }
    }
  }
  // Zero out any remaining far-away transparent pixels to neutral black-transparent
  for (let p = 0; p < w * h; p++) {
    if (!hasColor[p]) {
      const idx = p * 4;
      rgba[idx] = 0;
      rgba[idx + 1] = 0;
      rgba[idx + 2] = 0;
    }
  }
}

function buildCheckerboardSheet(
  ffmpegPath: string,
  items: Array<{ label: string; path: string }>,
  sheetPath: string
): string | null {
  const existing = items.filter((it) => fs.existsSync(it.path));
  if (existing.length === 0) return null;

  const cols = Math.min(4, existing.length);
  const rows = Math.ceil(existing.length / cols);
  const cellW = 192;
  const headerH = 24;
  const bodyH = 168;
  const cellH = bodyH + headerH;

  const inputArgs: string[] = [];
  const filterParts: string[] = [];

  existing.forEach((it, idx) => {
    inputArgs.push('-i', it.path);
    const safeLabel = it.label
      .replace(/\\/g, '\\\\')
      .replace(/%/g, '\\%')
      .replace(/:/g, '\\:')
      .replace(/'/g, "\\'");
    filterParts.push(
      `color=c=#3a3f4b:s=${cellW}x${bodyH},geq=r='if(mod(floor(X/12)+floor(Y/12),2),110,72)':g='if(mod(floor(X/12)+floor(Y/12),2),116,78)':b='if(mod(floor(X/12)+floor(Y/12),2),128,90)'[bg${idx}]`,
      `[${idx}:v]scale=${cellW - 16}:${bodyH - 16}:force_original_aspect_ratio=decrease:flags=lanczos[fg${idx}]`,
      `[bg${idx}][fg${idx}]overlay=(W-w)/2:(H-h)/2:shortest=1,pad=${cellW}:${cellH}:0:${headerH}:color=#151820,drawtext=text='${safeLabel}':x=6:y=5:fontsize=13:fontcolor=white[v${idx}]`
    );
  });

  const labels = existing.map((_, idx) => `[v${idx}]`).join('');
  if (existing.length === 1) {
    filterParts.push(`[v0]copy[out]`);
  } else {
    filterParts.push(`${labels}concat=n=${existing.length}:v=1:a=0,tile=${cols}x${rows}:padding=6:color=#0c0e14[out]`);
  }

  fs.mkdirSync(path.dirname(sheetPath), { recursive: true });
  const tmpPath = `${sheetPath}.tmp.png`;
  const res = spawnSync(
    ffmpegPath,
    ['-y', '-v', 'error', ...inputArgs, '-filter_complex', filterParts.join(';'), '-map', '[out]', '-frames:v', '1', tmpPath],
    { encoding: 'utf8', timeout: 30000 }
  );
  if (res.status === 0 && fs.existsSync(tmpPath)) {
    fs.renameSync(tmpPath, sheetPath);
    return sheetPath;
  }
  return null;
}

export function runAssetPrep(options: AssetPrepOptions): AssetPrepResult {
  const inputPath = path.resolve(options.inputPath);
  const outputPath = path.resolve(options.outputPath);
  const anchor: AnchorMode = options.anchor ?? 'center';
  const padding = Math.max(0, options.padding ?? 2);
  const tolerance = options.tolerance ?? 38;
  const feather = options.feather ?? 24;

  const ffmpeg = discoverFfmpegTool('ffmpeg');
  const ffprobe = discoverFfmpegTool('ffprobe');
  const warnings: string[] = [];

  const fail = (error: string): AssetPrepResult => ({
    ok: false,
    inputPath,
    outputPath,
    sourceSize: [0, 0],
    outputSize: [0, 0],
    trimmedBounds: [0, 0, 0, 0],
    alreadyTransparent: false,
    detectedBgRgb: null,
    transparentRatio: 0,
    clippedEdges: { top: false, right: false, bottom: false, left: false },
    haloRatio: 0,
    sheetPath: null,
    warnings,
    error,
  });

  if (!ffmpeg.found || !ffmpeg.path || !ffprobe.found || !ffprobe.path) {
    return fail('ffmpeg and ffprobe are required for `creative-harness asset prep`.');
  }
  if (!fs.existsSync(inputPath)) {
    return fail(`Input image not found: ${inputPath}`);
  }

  const size = probeImageSize(ffprobe.path, inputPath);
  if (!size) return fail(`Could not probe image dimensions: ${inputPath}`);
  const [srcW, srcH] = size;

  const rgba = decodeToRgba(ffmpeg.path, inputPath, srcW, srcH);
  if (!rgba) return fail(`Failed to decode image to RGBA: ${inputPath}`);

  let alreadyTransparent = true;
  let detectedBgRgb: [number, number, number] | null = null;

  if (!options.noKey) {
    const bgInfo = detectBorderBackground(rgba, srcW, srcH);
    alreadyTransparent = bgInfo.alreadyTransparent;
    if (!alreadyTransparent) {
      detectedBgRgb = bgInfo.bgRgb;
      floodFillRemoveBackground(rgba, srcW, srcH, bgInfo.bgRgb, tolerance, feather);
    }
  }

  // Compute tight opaque bounding box & clipped-edge diagnostics
  let minX = srcW;
  let minY = srcH;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      if ((rgba[(y * srcW + x) * 4 + 3] ?? 0) > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return fail('Image became completely transparent after background removal (try lowering --tolerance or using --no-key).');
  }

  const clippedEdges = {
    top: !options.noKey && minY <= 1,
    right: !options.noKey && maxX >= srcW - 2,
    bottom: !options.noKey && maxY >= srcH - 2,
    left: !options.noKey && minX <= 1,
  };
  if (clippedEdges.top || clippedEdges.right || clippedEdges.bottom || clippedEdges.left) {
    warnings.push(
      `Subject touches raw image border (${Object.entries(clippedEdges).filter(([, v]) => v).map(([k]) => k).join(', ')}); check if limbs/edges were cropped during generation.`
    );
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const trimmedBounds: [number, number, number, number] = [minX, minY, cropW, cropH];

  // Crop tight subject
  const cropped = Buffer.alloc(cropW * cropH * 4);
  for (let y = 0; y < cropH; y++) {
    const srcStart = ((minY + y) * srcW + minX) * 4;
    rgba.copy(cropped, y * cropW * 4, srcStart, srcStart + cropW * 4);
  }
  // Alpha-bleed opaque colors into transparent neighbors before Lanczos downscaling
  bleedOpaqueColorsIntoTransparent(cropped, cropW, cropH, 4);

  // Fit onto final target canvas preserving aspect ratio + anchor alignment
  const outW = options.width ?? cropW + padding * 2;
  const outH = options.height ?? cropH + padding * 2;
  const innerW = Math.max(1, outW - padding * 2);
  const innerH = Math.max(1, outH - padding * 2);

  // If noKey (e.g. full-bleed background illustration), stretch/fill cleanly to target WxH
  if (options.noKey) {
    const ok = encodeRgbaToPng(ffmpeg.path, rgba, srcW, srcH, outputPath, outW, outH);
    if (!ok) return fail(`Failed to encode output PNG: ${outputPath}`);
    const sheetPath = options.sheetPath
      ? buildCheckerboardSheet(ffmpeg.path, [{ label: path.basename(outputPath), path: outputPath }], path.resolve(options.sheetPath))
      : null;
    return {
      ok: true,
      inputPath,
      outputPath,
      sourceSize: [srcW, srcH],
      outputSize: [outW, outH],
      trimmedBounds: [0, 0, srcW, srcH],
      alreadyTransparent,
      detectedBgRgb: null,
      transparentRatio: 0,
      clippedEdges: { top: false, right: false, bottom: false, left: false },
      haloRatio: 0,
      sheetPath,
      warnings,
    };
  }

  const scale = Math.min(innerW / cropW, innerH / cropH);
  const scaledW = Math.max(1, Math.round(cropW * scale));
  const scaledH = Math.max(1, Math.round(cropH * scale));

  // Scale cropped sprite cleanly via FFmpeg lanczos
  const scaledTmp = `${outputPath}.scaled.tmp.png`;
  if (!encodeRgbaToPng(ffmpeg.path, cropped, cropW, cropH, scaledTmp, scaledW, scaledH)) {
    return fail('Failed to scale cropped sprite via ffmpeg');
  }
  const scaledRgba = decodeToRgba(ffmpeg.path, scaledTmp, scaledW, scaledH);
  fs.rmSync(scaledTmp, { force: true });
  if (!scaledRgba) return fail('Failed to decode scaled sprite');

  // Composite onto transparent outW x outH canvas using requested anchor
  const canvas = Buffer.alloc(outW * outH * 4, 0);
  const offsetX = Math.floor((outW - scaledW) / 2);
  let offsetY = Math.floor((outH - scaledH) / 2);
  if (anchor === 'bottom-center') {
    offsetY = outH - padding - scaledH;
  } else if (anchor === 'top-center') {
    offsetY = padding;
  }

  for (let y = 0; y < scaledH; y++) {
    const dy = offsetY + y;
    if (dy < 0 || dy >= outH) continue;
    for (let x = 0; x < scaledW; x++) {
      const dx = offsetX + x;
      if (dx < 0 || dx >= outW) continue;
      const sIdx = (y * scaledW + x) * 4;
      const dIdx = (dy * outW + dx) * 4;
      canvas[dIdx] = scaledRgba[sIdx]!;
      canvas[dIdx + 1] = scaledRgba[sIdx + 1]!;
      canvas[dIdx + 2] = scaledRgba[sIdx + 2]!;
      canvas[dIdx + 3] = scaledRgba[sIdx + 3]!;
    }
  }

  // Measure final transparentRatio & residual halo ratio
  let transparentPixels = 0;
  let edgePixels = 0;
  let haloPixels = 0;
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const idx = (y * outW + x) * 4;
      const a = canvas[idx + 3] ?? 0;
      if (a < 16) {
        transparentPixels++;
      } else if (detectedBgRgb && a < 235) {
        edgePixels++;
        const d = colorDist(canvas[idx] ?? 0, canvas[idx + 1] ?? 0, canvas[idx + 2] ?? 0, detectedBgRgb[0], detectedBgRgb[1], detectedBgRgb[2]);
        if (d < tolerance) haloPixels++;
      }
    }
  }
  const transparentRatio = Number((transparentPixels / (outW * outH)).toFixed(3));
  const haloRatio = edgePixels > 0 ? Number((haloPixels / edgePixels).toFixed(3)) : 0;
  if (haloRatio > 0.25) {
    warnings.push(`Elevated edge haloRatio=${haloRatio}; inspect checkerboard preview or adjust --tolerance/--feather.`);
  }

  bleedOpaqueColorsIntoTransparent(canvas, outW, outH, 2);

  if (!encodeRgbaToPng(ffmpeg.path, canvas, outW, outH, outputPath)) {
    return fail(`Failed to write final PNG: ${outputPath}`);
  }

  const sheetPath = options.sheetPath
    ? buildCheckerboardSheet(ffmpeg.path, [{ label: path.basename(outputPath), path: outputPath }], path.resolve(options.sheetPath))
    : null;

  return {
    ok: true,
    inputPath,
    outputPath,
    sourceSize: [srcW, srcH],
    outputSize: [outW, outH],
    trimmedBounds,
    alreadyTransparent,
    detectedBgRgb,
    transparentRatio,
    clippedEdges,
    haloRatio,
    sheetPath,
    warnings,
  };
}

export function buildAssetPreviewSheet(items: Array<{ label: string; path: string }>, sheetPath: string): string | null {
  const ffmpeg = discoverFfmpegTool('ffmpeg');
  if (!ffmpeg.found || !ffmpeg.path) return null;
  return buildCheckerboardSheet(ffmpeg.path, items, path.resolve(sheetPath));
}
