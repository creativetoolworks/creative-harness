#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildAssetPreviewSheet, runAssetPrep, type AnchorMode } from './asset-prep.js';
import { runDoctor } from './doctor.js';
import { runVerify, runVerifySuite } from './verify.js';

function printHelp(): void {
  console.log(`creative-harness v0.2.0 — Deterministic Godot 4 verification & asset polish harness for Coding Agents

Usage:
  creative-harness doctor [--skip-pixel-probe] [--json]
  creative-harness verify [project-dir] [--mode logic|visual] [--test res://tests/verify_main.gd | --suite] [--seed <int>] [--renderer <method>] [--timeout <ms>] [--out <dir>] [--skip-cold-import] [--keep-work] [--json]
  creative-harness asset prep <input> --out <output.png> [--size WxH] [--anchor center|bottom-center|top-center] [--pad <px>] [--tolerance <n>] [--feather <n>] [--no-key] [--sheet <preview.png>] [--json]
  creative-harness asset sheet <dir-or-files...> --out <sheet.png> [--json]

Exit codes:
  0  Passed
  1  Verification or runtime failed
  2  Invalid arguments / usage error
  3  Environment missing required tool (Godot 4)
`);
}

function failUsage(message: string, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify({ ok: false, errorCode: 'INVALID_USAGE', error: message }, null, 2));
  } else {
    console.error(`Error: ${message}\nRun 'creative-harness --help' for usage.`);
  }
  process.exitCode = 2;
}

function main(): void {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const wantsJson = argv.includes('--json');

  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp();
    return;
  }

  if (cmd === 'doctor') {
    let parsed;
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        options: {
          json: { type: 'boolean', default: false },
          'skip-pixel-probe': { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h', default: false },
        },
        allowPositionals: false,
      });
    } catch (err) {
      failUsage(err instanceof Error ? err.message : String(err), wantsJson);
      return;
    }

    const { values } = parsed;
    if (values.help) {
      printHelp();
      return;
    }

    const report = runDoctor({ skipPixelProbe: values['skip-pixel-probe'] });
    if (values.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`creative-harness doctor [${report.ok ? 'OK' : 'ISSUES'}] (${report.runId})`);
      console.log(`  godot:   ${report.tools.godot.found ? `${report.tools.godot.version} (${report.tools.godot.path})` : 'NOT FOUND'}`);
      console.log(`  ffmpeg:  ${report.tools.ffmpeg.found ? report.tools.ffmpeg.path : 'not found (optional)'}`);
      console.log(`  blender: ${report.tools.blender.found ? `${report.tools.blender.version} (${report.tools.blender.path})` : 'not found (optional)'}`);
      console.log(`  pixel:   ${report.pixelProbe.status} (expected=${JSON.stringify(report.pixelProbe.expectedRgb)} actual=${JSON.stringify(report.pixelProbe.actualRgb)})`);
      if (report.pixelProbe.imagePath) console.log(`           image=${report.pixelProbe.imagePath}`);
      if (report.pixelProbe.error) console.log(`           error=${report.pixelProbe.error}`);
      for (const w of report.warnings) console.log(`  warn:    ${w}`);
      for (const e of report.errors) console.log(`  error:   ${e}`);
    }

    if (!report.tools.godot.found) {
      process.exitCode = 3;
      return;
    }
    process.exitCode = report.ok ? 0 : 1;
    return;
  }

  if (cmd === 'verify') {
    let parsed;
    try {
      parsed = parseArgs({
        args: argv.slice(1),
        options: {
          mode: { type: 'string', default: 'visual' },
          test: { type: 'string' },
          suite: { type: 'boolean', default: false },
          seed: { type: 'string' },
          out: { type: 'string' },
          timeout: { type: 'string' },
          renderer: { type: 'string' },
          'skip-cold-import': { type: 'boolean', default: false },
          'keep-work': { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h', default: false },
        },
        allowPositionals: true,
      });
    } catch (err) {
      failUsage(err instanceof Error ? err.message : String(err), wantsJson);
      return;
    }

    const { values, positionals } = parsed;
    if (values.help) {
      printHelp();
      return;
    }

    const mode = values.mode;
    if (mode !== 'logic' && mode !== 'visual') {
      failUsage(`Invalid --mode '${mode}'. Expected 'logic' or 'visual'.`, Boolean(values.json));
      return;
    }

    const projectDir = positionals[0] ?? process.cwd();
    const timeoutMs = values.timeout ? Number(values.timeout) : undefined;
    if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
      failUsage(`Invalid --timeout '${values.timeout}'. Expected positive milliseconds.`, Boolean(values.json));
      return;
    }

    let seed: number | undefined;
    if (values.seed !== undefined) {
      if (!/^-?\d+$/.test(values.seed)) {
        failUsage(`Invalid --seed '${values.seed}'. Expected an exact base-10 integer.`, Boolean(values.json));
        return;
      }
      const parsedSeed = Number(values.seed);
      if (!Number.isSafeInteger(parsedSeed)) {
        failUsage(
          `Invalid --seed '${values.seed}'. Seed must be within JavaScript safe integer range.`,
          Boolean(values.json)
        );
        return;
      }
      seed = parsedSeed;
    }

    if (values.suite && values.test) {
      failUsage('Cannot combine --suite with --test.', Boolean(values.json));
      return;
    }

    if (values.suite) {
      const suiteReport = runVerifySuite({
        projectDir,
        mode,
        seed,
        outRoot: values.out,
        timeoutMs,
        renderer: values.renderer,
        skipColdImport: values['skip-cold-import'],
        keepWorkProject: values['keep-work'],
      });

      if (values.json) {
        console.log(JSON.stringify(suiteReport, null, 2));
      } else {
        console.log(`${suiteReport.summary}`);
        console.log(`  suiteId:     ${suiteReport.suiteId}`);
        if (suiteReport.seed !== null) console.log(`  seed:        ${suiteReport.seed}`);
        for (const r of suiteReport.runs) {
          console.log(`  [${r.ok ? 'PASS' : 'FAIL'}] ${r.testScript} — ${r.summary}`);
          if (r.contactSheetPath) console.log(`    sheet: ${r.contactSheetPath}`);
        }
      }
      process.exitCode = suiteReport.ok ? 0 : 1;
      return;
    }

    const report = runVerify({
      projectDir,
      mode,
      testScript: values.test,
      seed,
      outRoot: values.out,
      timeoutMs,
      renderer: values.renderer,
      skipColdImport: values['skip-cold-import'],
      keepWorkProject: values['keep-work'],
    });

    if (values.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`${report.summary}`);
      console.log(`  runId:       ${report.runId}`);
      if (report.failedPhase) console.log(`  failedPhase: ${report.failedPhase}`);
      console.log(`  coldImport:  ${report.coldImport.status} (${report.coldImport.durationMs}ms)`);
      console.log(`  logic:       ${report.logicStatus}`);
      console.log(`  visual:      ${report.visualStatus}`);
      console.log(`  assertions:  ${report.assertionsPassed}/${report.assertionsTotal} passed`);
      if (report.contactSheetPath) console.log(`  sheet:       ${report.contactSheetPath} (${report.contactSheet.status})`);
      console.log(`  report:      ${report.runDir}/report.json`);
      for (const a of report.assertions.filter((x) => !x.passed)) {
        console.log(`  FAIL #${a.index} [${a.name}] tick=${a.tick}: ${a.message ?? ''}`);
        if (a.actualHitControl) {
          console.log(`    actualHitControl: ${a.actualHitControl.path} (${a.actualHitControl.className}, filter=${a.actualHitControl.mouseFilter}, alpha=${a.actualHitControl.modulateAlpha})`);
        }
        if (a.framePath) console.log(`    rawFrame: ${a.framePath}`);
      }
      for (const e of report.engineErrors) {
        console.log(`  ERROR: ${e}`);
      }
    }

    if (!report.godotVersion) {
      process.exitCode = 3;
      return;
    }
    process.exitCode = report.ok ? 0 : 1;
    return;
  }

  if (cmd === 'asset') {
    const sub = argv[1];
    if (sub === 'prep') {
      let parsed;
      try {
        parsed = parseArgs({
          args: argv.slice(2),
          options: {
            out: { type: 'string' },
            size: { type: 'string' },
            anchor: { type: 'string', default: 'center' },
            pad: { type: 'string', default: '2' },
            tolerance: { type: 'string', default: '38' },
            feather: { type: 'string', default: '24' },
            'no-key': { type: 'boolean', default: false },
            sheet: { type: 'string' },
            json: { type: 'boolean', default: false },
            help: { type: 'boolean', short: 'h', default: false },
          },
          allowPositionals: true,
        });
      } catch (err) {
        failUsage(err instanceof Error ? err.message : String(err), wantsJson);
        return;
      }

      const { values, positionals } = parsed;
      if (values.help) {
        printHelp();
        return;
      }
      const inputPath = positionals[0];
      if (!inputPath || !values.out) {
        failUsage('`asset prep` requires <input> and --out <output.png>.', Boolean(values.json));
        return;
      }

      const anchor = values.anchor as AnchorMode;
      if (anchor !== 'center' && anchor !== 'bottom-center' && anchor !== 'top-center') {
        failUsage(`Invalid --anchor '${values.anchor}'. Expected center, bottom-center, or top-center.`, Boolean(values.json));
        return;
      }

      let width: number | undefined;
      let height: number | undefined;
      if (values.size) {
        const m = values.size.match(/^(\d+)x(\d+)$/i);
        if (!m) {
          failUsage(`Invalid --size '${values.size}'. Expected WxH (e.g. 64x64).`, Boolean(values.json));
          return;
        }
        width = Number(m[1]);
        height = Number(m[2]);
      }

      const res = runAssetPrep({
        inputPath,
        outputPath: values.out,
        width,
        height,
        anchor,
        padding: Number(values.pad),
        tolerance: Number(values.tolerance),
        feather: Number(values.feather),
        noKey: values['no-key'],
        sheetPath: values.sheet,
      });

      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (res.ok) {
        console.log(`PASS asset prep: ${res.outputPath} (${res.outputSize[0]}x${res.outputSize[1]}, transparent=${Math.round(res.transparentRatio * 100)}%, halo=${res.haloRatio})`);
        for (const w of res.warnings) console.log(`  warn: ${w}`);
      } else {
        console.error(`FAIL asset prep: ${res.error}`);
      }
      process.exitCode = res.ok ? 0 : 1;
      return;
    }

    if (sub === 'sheet') {
      let parsed;
      try {
        parsed = parseArgs({
          args: argv.slice(2),
          options: {
            out: { type: 'string' },
            json: { type: 'boolean', default: false },
            help: { type: 'boolean', short: 'h', default: false },
          },
          allowPositionals: true,
        });
      } catch (err) {
        failUsage(err instanceof Error ? err.message : String(err), wantsJson);
        return;
      }

      const { values, positionals } = parsed;
      if (!values.out || positionals.length === 0) {
        failUsage('`asset sheet` requires at least one directory/file and --out <sheet.png>.', Boolean(values.json));
        return;
      }

      const items: Array<{ label: string; path: string }> = [];
      for (const p of positionals) {
        const abs = path.resolve(p);
        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
          for (const f of fs.readdirSync(abs).filter((x) => /\.(png|jpg|jpeg|webp)$/i.test(x)).sort()) {
            items.push({ label: f, path: path.join(abs, f) });
          }
        } else if (fs.existsSync(abs)) {
          items.push({ label: path.basename(abs), path: abs });
        }
      }

      const sheetPath = buildAssetPreviewSheet(items, values.out);
      const ok = Boolean(sheetPath);
      if (values.json) {
        console.log(JSON.stringify({ ok, count: items.length, sheetPath }, null, 2));
      } else {
        console.log(ok ? `PASS asset sheet (${items.length} items): ${sheetPath}` : 'FAIL asset sheet');
      }
      process.exitCode = ok ? 0 : 1;
      return;
    }

    failUsage(`Unknown asset subcommand '${sub ?? ''}'. Expected 'prep' or 'sheet'.`, wantsJson);
    return;
  }

  failUsage(`Unknown command '${cmd}'.`, wantsJson);
}

main();
