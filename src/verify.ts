import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContactSheet } from './contact-sheet.js';
import { discoverFfmpegTool, discoverGodot } from './env.js';
import type {
  CapturedFrame,
  ChannelStatus,
  ColdImportResult,
  ContactSheetInfo,
  HarnessAssertion,
  SuiteVerifyReport,
  VerifyReport,
} from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export interface VerifyOptions {
  projectDir: string;
  mode: 'logic' | 'visual';
  testScript?: string;
  seed?: number;
  outRoot?: string;
  timeoutMs?: number;
  renderer?: string;
  skipColdImport?: boolean;
  keepWorkProject?: boolean;
}

const ALWAYS_SKIP_DIRS = new Set(['.git', 'node_modules', '.creative-harness', 'dist']);

function shellQuote(arg: string): string {
  if (/^[a-zA-Z0-9_./:=+-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

function isSubpathOrSame(candidate: string, parent: string): boolean {
  const rel = path.relative(parent, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function copyProjectClean(
  srcDir: string,
  dstDir: string,
  options: { skipGodotCache: boolean; excludeAbsPaths: string[] }
): void {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ALWAYS_SKIP_DIRS.has(entry.name)) continue;
    if (options.skipGodotCache && entry.name === '.godot') continue;
    const srcPath = path.resolve(srcDir, entry.name);
    if (options.excludeAbsPaths.some((ex) => isSubpathOrSame(srcPath, ex))) continue;

    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyProjectClean(srcPath, dstPath, options);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function resolveTestScript(projectDir: string, explicit?: string): string | null {
  if (explicit) {
    if (explicit.startsWith('res://')) {
      const rel = explicit.slice('res://'.length);
      return fs.existsSync(path.join(projectDir, rel)) ? explicit : null;
    }
    const rel = path.relative(projectDir, path.resolve(projectDir, explicit));
    if (!rel.startsWith('..') && fs.existsSync(path.join(projectDir, rel))) {
      return `res://${rel.split(path.sep).join('/')}`;
    }
    return null;
  }

  const candidates = [
    'tests/verify_main.gd',
    'tests/verify_game.gd',
    'tests/verify.gd',
    'test/verify_main.gd',
    'test/verify.gd',
  ];
  for (const rel of candidates) {
    if (fs.existsSync(path.join(projectDir, rel))) {
      return `res://${rel}`;
    }
  }

  const testsDir = path.join(projectDir, 'tests');
  if (fs.existsSync(testsDir)) {
    const first = fs
      .readdirSync(testsDir)
      .filter((f) => f.startsWith('verify_') && f.endsWith('.gd'))
      .sort()[0];
    if (first) return `res://tests/${first}`;
  }
  return null;
}

function injectAutoloadSection(projectGodotContent: string, autoloadEntry: string): string {
  const lines = projectGodotContent.split(/\r?\n/);
  let inAutoload = false;
  let autoloadHeaderIdx = -1;
  let insertIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? '').trim();
    if (/^\[[a-zA-Z0-9_.-]+\]$/.test(trimmed)) {
      if (inAutoload) {
        insertIdx = i;
        break;
      }
      if (trimmed === '[autoload]') {
        inAutoload = true;
        autoloadHeaderIdx = i;
      }
    }
  }

  if (autoloadHeaderIdx >= 0) {
    // Insert right after [autoload] so CreativeHarness seeds RNG and attaches Logger BEFORE project autoloads
    lines.splice(autoloadHeaderIdx + 1, 0, autoloadEntry);
    return lines.join('\n');
  }

  return `${projectGodotContent.trimEnd()}\n\n[autoload]\n${autoloadEntry}\n`;
}

function injectHarnessIntoWorkCopy(workProjectDir: string, runId: string): void {
  const runtimeDir = path.join(workProjectDir, '.creative_harness_runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });

  fs.copyFileSync(
    path.join(REPO_ROOT, 'godot-harness', 'harness_api.gd'),
    path.join(runtimeDir, 'harness_api.gd')
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'godot-harness', 'harness_autoload.gd'),
    path.join(runtimeDir, 'harness_autoload.gd')
  );

  const projectGodotPath = path.join(workProjectDir, 'project.godot');
  const content = fs.readFileSync(projectGodotPath, 'utf8');
  const singletonName = /^CreativeHarness=/m.test(content) ? 'CreativeHarnessRuntime' : 'CreativeHarness';
  const autoloadEntry = `${singletonName}="*res://.creative_harness_runtime/harness_autoload.gd"`;
  fs.writeFileSync(projectGodotPath, injectAutoloadSection(content, autoloadEntry), 'utf8');

  const overridePath = path.join(workProjectDir, 'override.cfg');
  const existingOverride = fs.existsSync(overridePath) ? fs.readFileSync(overridePath, 'utf8') : '';
  const isolationBlock = `\n[application]\nconfig/use_custom_user_dir=true\nconfig/custom_user_dir_name="creative_harness_runs/${runId}"\n`;
  fs.writeFileSync(overridePath, `${existingOverride.trimEnd()}${isolationBlock}`, 'utf8');
}

const BENIGN_PLATFORM_NOISE = ['get_system_ca_certificates'];

function parseGodotErrors(text: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim() ?? '';
    if (!line) continue;
    if (
      line.startsWith('ERROR:') ||
      line.startsWith('SCRIPT ERROR:') ||
      line.startsWith('Parse Error:') ||
      line.includes('Failed loading resource:') ||
      line.includes('Cannot load source code from file') ||
      line.includes('Invalid UID') ||
      line.includes('Resource file not found:')
    ) {
      const next = lines[i + 1]?.trim();
      const entry = next && next.startsWith('at:') ? `${line} ${next}` : line;
      if (BENIGN_PLATFORM_NOISE.some((noise) => entry.includes(noise))) {
        warnings.push(entry);
      } else {
        errors.push(entry);
      }
    } else if (line.startsWith('WARNING:')) {
      warnings.push(line);
    }
  }
  return { errors, warnings };
}

function buildIsolatedGodotEnv(godotHome: string): NodeJS.ProcessEnv {
  fs.mkdirSync(path.join(godotHome, 'Library', 'Application Support', 'Godot'), { recursive: true });
  fs.mkdirSync(path.join(godotHome, '.local', 'share', 'godot'), { recursive: true });
  fs.mkdirSync(path.join(godotHome, '.config', 'godot'), { recursive: true });
  return {
    ...process.env,
    HOME: godotHome,
    XDG_DATA_HOME: path.join(godotHome, '.local', 'share'),
    XDG_CONFIG_HOME: path.join(godotHome, '.config'),
  };
}

function runColdImport(
  godotPath: string,
  workProjectDir: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): { result: ColdImportResult; stdout: string; stderr: string } {
  const start = Date.now();
  const res = spawnSync(godotPath, ['--headless', '--path', workProjectDir, '--import'], {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 16 * 1024 * 1024,
    env,
  });
  const stdout = res.stdout ?? '';
  const stderr = res.stderr ?? '';
  const timedOut = Boolean(res.error && (res.error as NodeJS.ErrnoException).code === 'ETIMEDOUT');
  const { errors, warnings } = parseGodotErrors(`${stdout}\n${stderr}`);
  if (timedOut) {
    errors.push(`Cold import timed out after ${timeoutMs}ms`);
  } else if (res.error) {
    errors.push(`Cold import process error: ${res.error.message}`);
  }
  if (res.signal) {
    errors.push(`Cold import terminated by signal ${res.signal}`);
  }
  const ok = res.status === 0 && !res.signal && !timedOut && !res.error && errors.length === 0;
  return {
    result: {
      status: ok ? 'passed' : 'failed',
      durationMs: Date.now() - start,
      exitCode: res.status,
      timedOut,
      errors,
      warnings,
    },
    stdout,
    stderr,
  };
}

export function runVerify(options: VerifyOptions): VerifyReport {
  const start = Date.now();
  const projectDir = path.resolve(options.projectDir);
  const runId = `run-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${crypto.randomBytes(3).toString('hex')}`;
  const outRoot = options.outRoot
    ? path.resolve(options.outRoot)
    : path.join(projectDir, '.creative-harness', 'runs');
  const runDir = path.join(outRoot, runId);
  fs.mkdirSync(runDir, { recursive: true });

  const stdoutLogPath = path.join(runDir, 'stdout.log');
  const stderrLogPath = path.join(runDir, 'stderr.log');
  const timeoutMs = options.timeoutMs ?? 45000;

  const godot = discoverGodot();
  const ffmpeg = discoverFfmpegTool('ffmpeg');

  const resolvedTestForRepro = resolveTestScript(projectDir, options.testScript);
  const reproArgv = ['creative-harness', 'verify', projectDir, '--mode', options.mode];
  if (resolvedTestForRepro) reproArgv.push('--test', resolvedTestForRepro);
  else if (options.testScript) reproArgv.push('--test', options.testScript);
  if (options.timeoutMs !== undefined) reproArgv.push('--timeout', String(options.timeoutMs));
  if (options.seed !== undefined) reproArgv.push('--seed', String(options.seed));
  if (options.renderer) reproArgv.push('--renderer', options.renderer);
  if (options.skipColdImport) reproArgv.push('--skip-cold-import');
  reproArgv.push('--json');
  const reproCommand = reproArgv.map(shellQuote).join(' ');

  const writeReport = (report: VerifyReport): VerifyReport => {
    fs.writeFileSync(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    return report;
  };

  const failEarly = (summary: string, engineErrors: string[]): VerifyReport => {
    fs.writeFileSync(stdoutLogPath, '', 'utf8');
    fs.writeFileSync(stderrLogPath, engineErrors.join('\n'), 'utf8');
    return writeReport({
      ok: false,
      runId,
      timestamp: new Date().toISOString(),
      projectDir,
      testScript: resolvedTestForRepro ?? options.testScript ?? '',
      mode: options.mode,
      godotVersion: godot.version,
      renderer: null,
      failedPhase: 'setup',
      reproArgv,
      reproCommand,
      runDir,
      durationMs: Date.now() - start,
      coldImport: { status: 'skipped', durationMs: 0, exitCode: null, timedOut: false, errors: [], warnings: [] },
      logicStatus: 'skipped',
      visualStatus: options.mode === 'visual' ? 'unverified' : 'skipped',
      completionMarkerReceived: false,
      timedOut: false,
      exitCode: null,
      signal: null,
      assertionsTotal: 0,
      assertionsPassed: 0,
      assertionsFailed: 0,
      assertions: [],
      frames: [],
      contactSheetPath: null,
      contactSheet: { status: 'skipped', path: null, reason: 'setup failed' },
      engineErrors,
      warnings: [],
      stdoutLogPath,
      stderrLogPath,
      summary,
    });
  };

  if (!godot.found || !godot.path) {
    return failEarly('Godot 4 executable not found.', [
      godot.notes ?? 'Godot 4 not found. Run `creative-harness doctor --json` for installation guidance.',
    ]);
  }

  if (!fs.existsSync(path.join(projectDir, 'project.godot'))) {
    return failEarly(`No project.godot found in ${projectDir}`, [
      `Expected Godot 4 project at ${projectDir}`,
    ]);
  }

  if (!resolvedTestForRepro) {
    return failEarly('No verify test script found.', [
      options.testScript
        ? `Specified test script not found inside project: ${options.testScript}`
        : 'Expected native Godot test script at tests/verify_main.gd (or pass --test res://...)',
    ]);
  }

  // Keep throwaway work copy AND isolated godot_home OUTSIDE projectDir (prevents --out ./artifacts self-copy & disk bloat)
  const tempWorkRoot = path.join(os.tmpdir(), `creative-harness-work-${runId}`);
  const workProjectDir = path.join(tempWorkRoot, 'project');
  const godotHomeDir = path.join(tempWorkRoot, 'godot_home');

  try {
    // Only exclude outRoot if it is strictly INSIDE projectDir (never exclude projectDir itself when --out .)
    const excludeAbsPaths = [runDir, tempWorkRoot];
    if (outRoot !== projectDir && isSubpathOrSame(outRoot, projectDir)) {
      excludeAbsPaths.push(outRoot);
    }
    copyProjectClean(projectDir, workProjectDir, {
      skipGodotCache: !options.skipColdImport,
      excludeAbsPaths,
    });
    const isolatedEnv = buildIsolatedGodotEnv(godotHomeDir);

    // Gate 1: Cold import BEFORE injecting harness so clean project integrity is verified
    let coldImport: ColdImportResult;
    if (options.skipColdImport) {
      coldImport = { status: 'skipped', durationMs: 0, exitCode: null, timedOut: false, errors: [], warnings: [] };
    } else {
      const ci = runColdImport(godot.path, workProjectDir, isolatedEnv, timeoutMs);
      coldImport = ci.result;
      if (coldImport.status === 'failed') {
        fs.writeFileSync(stdoutLogPath, ci.stdout, 'utf8');
        fs.writeFileSync(stderrLogPath, ci.stderr, 'utf8');
        return writeReport({
          ok: false,
          runId,
          timestamp: new Date().toISOString(),
          projectDir,
          testScript: resolvedTestForRepro,
          mode: options.mode,
          godotVersion: godot.version,
          renderer: null,
          failedPhase: 'cold_import',
          reproArgv,
          reproCommand,
          runDir,
          durationMs: Date.now() - start,
          coldImport,
          logicStatus: 'skipped',
          visualStatus: options.mode === 'visual' ? 'unverified' : 'skipped',
          completionMarkerReceived: false,
          timedOut: coldImport.timedOut,
          exitCode: coldImport.exitCode,
          signal: null,
          assertionsTotal: 0,
          assertionsPassed: 0,
          assertionsFailed: 0,
          assertions: [],
          frames: [],
          contactSheetPath: null,
          contactSheet: { status: 'skipped', path: null, reason: 'cold import failed' },
          engineErrors: coldImport.errors,
          warnings: coldImport.warnings,
          stdoutLogPath,
          stderrLogPath,
          summary: `Cold import failed with ${coldImport.errors.length} error(s) (missing .uid/resource or script parse error).`,
        });
      }
    }

    // Gate 2: Inject non-invasive harness into throwaway copy ONLY & execute native test
    injectHarnessIntoWorkCopy(workProjectDir, runId);

    const godotArgs: string[] = ['--path', workProjectDir, '--audio-driver', 'Dummy'];
    if (options.mode === 'logic') {
      godotArgs.push('--headless');
    } else {
      godotArgs.push('--windowed');
      if (options.renderer) {
        godotArgs.push('--rendering-method', options.renderer);
      }
    }
    godotArgs.push(
      '--',
      `--ch-run-id=${runId}`,
      `--ch-out=${runDir}`,
      `--ch-test=${resolvedTestForRepro}`,
      `--ch-mode=${options.mode}`
    );
    if (options.seed !== undefined) {
      godotArgs.push(`--ch-seed=${options.seed}`);
    }

    const execRes = spawnSync(godot.path, godotArgs, {
      encoding: 'utf8',
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024 * 1024,
      env: isolatedEnv,
    });

    const stdoutText = execRes.stdout ?? '';
    const stderrText = execRes.stderr ?? '';
    fs.writeFileSync(stdoutLogPath, stdoutText, 'utf8');
    fs.writeFileSync(stderrLogPath, stderrText, 'utf8');

    const timedOut = Boolean(execRes.error && (execRes.error as NodeJS.ErrnoException).code === 'ETIMEDOUT');
    const signal = execRes.signal ?? null;
    const parsedStd = parseGodotErrors(`${stdoutText}\n${stderrText}`);

    const donePath = path.join(runDir, 'done.json');
    let completionMarkerReceived = false;
    let renderer: string | null = null;
    let assertions: HarnessAssertion[] = [];
    let frames: CapturedFrame[] = [];
    let assertionsTotal = 0;
    let assertionsPassed = 0;
    let assertionsFailed = 0;
    const engineErrors: string[] = [...parsedStd.errors];
    const warnings: string[] = [...coldImport.warnings, ...parsedStd.warnings];
    let protocolError = false;

    if (timedOut) {
      engineErrors.push(`Godot execution timed out after ${timeoutMs}ms`);
    } else if (execRes.error) {
      engineErrors.push(`Godot process error: ${execRes.error.message}`);
    }
    if (signal) {
      engineErrors.push(`Godot process terminated by signal ${signal}`);
    }

    const recoverFromEvents = (): void => {
      const eventsPath = path.join(runDir, 'events.jsonl');
      if (!fs.existsSync(eventsPath)) return;
      const lines = fs.readFileSync(eventsPath, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
      for (const line of lines) {
        try {
          const ev = JSON.parse(line) as { runId?: string; type?: string; data?: Record<string, unknown> };
          if (ev.runId !== runId || !ev.data) continue;
          if (ev.type === 'assertion' && typeof ev.data.passed === 'boolean' && typeof ev.data.name === 'string') {
            assertions.push(ev.data as unknown as HarnessAssertion);
          } else if (ev.type === 'assertion_frame' && typeof ev.data.index === 'number' && typeof ev.data.framePath === 'string') {
            const target = assertions.find((a) => a.index === ev.data?.index);
            if (target) target.framePath = ev.data.framePath;
          } else if (
            ev.type === 'frame' &&
            typeof ev.data.path === 'string' &&
            typeof ev.data.nonBlackRatio === 'number'
          ) {
            frames.push(ev.data as unknown as CapturedFrame);
          }
        } catch {
          // ignore partial trailing line if process was SIGKILLed mid-write
        }
      }
      assertionsTotal = assertions.length;
      assertionsPassed = assertions.filter((a) => a.passed).length;
      assertionsFailed = assertions.filter((a) => !a.passed).length;
    };

    if (fs.existsSync(donePath)) {
      try {
        const done = JSON.parse(fs.readFileSync(donePath, 'utf8')) as Record<string, unknown>;
        if (done.runId !== runId) {
          protocolError = true;
          engineErrors.push(`Stale/mismatched done.json runId (${String(done.runId)} !== ${runId})`);
        } else if (typeof done.finished !== 'boolean' || !Array.isArray(done.assertions)) {
          protocolError = true;
          engineErrors.push('Malformed done.json: expected boolean finished and array assertions.');
          recoverFromEvents();
        } else {
          completionMarkerReceived = done.finished;
          renderer = typeof done.renderer === 'string' ? done.renderer : null;

          // Validate every assertion entry & recompute counts authoritatively from items
          const rawAssertions = done.assertions as Array<Record<string, unknown>>;
          for (let i = 0; i < rawAssertions.length; i++) {
            const item = rawAssertions[i];
            if (!item || typeof item.passed !== 'boolean' || typeof item.name !== 'string') {
              protocolError = true;
              engineErrors.push(`Malformed assertion entry at index ${i} in done.json`);
            } else {
              assertions.push(item as unknown as HarnessAssertion);
            }
          }
          assertionsTotal = assertions.length;
          assertionsPassed = assertions.filter((a) => a.passed).length;
          assertionsFailed = assertions.filter((a) => !a.passed).length;

          // Require exact numeric summary fields when present (reject wrong types like string "99")
          for (const [field, actual] of [
            ['assertionsTotal', assertionsTotal],
            ['assertionsPassed', assertionsPassed],
            ['assertionsFailed', assertionsFailed],
          ] as const) {
            if (field in done) {
              if (typeof done[field] !== 'number' || done[field] !== actual) {
                protocolError = true;
                engineErrors.push(
                  `Invalid/mismatched ${field} in done.json (reported ${JSON.stringify(done[field])}, actual ${actual})`
                );
              }
            }
          }

          if ('frames' in done) {
            if (!Array.isArray(done.frames)) {
              protocolError = true;
              engineErrors.push('Malformed done.json: frames must be an array.');
            } else {
              for (let i = 0; i < done.frames.length; i++) {
                const fr = done.frames[i] as Record<string, unknown> | null;
                if (
                  !fr ||
                  typeof fr !== 'object' ||
                  typeof fr.path !== 'string' ||
                  typeof fr.label !== 'string' ||
                  typeof fr.kind !== 'string' ||
                  typeof fr.nonBlackRatio !== 'number' ||
                  !Number.isFinite(fr.nonBlackRatio)
                ) {
                  protocolError = true;
                  engineErrors.push(`Malformed frame entry at index ${i} in done.json`);
                } else {
                  frames.push(fr as unknown as CapturedFrame);
                }
              }
            }
          }
          if (Array.isArray(done.engineErrors)) {
            for (const e of done.engineErrors) {
              if (typeof e === 'string' && !engineErrors.includes(e)) engineErrors.push(e);
            }
          }
        }
      } catch (err) {
        protocolError = true;
        engineErrors.push(`Corrupt done.json: ${err instanceof Error ? err.message : String(err)}`);
        recoverFromEvents();
      }
    } else {
      protocolError = true;
      engineErrors.push('Missing end marker (done.json): test runner crashed, aborted, or never started.');
      recoverFromEvents();
    }

    if (completionMarkerReceived && assertionsTotal === 0) {
      protocolError = true;
      engineErrors.push('Zero assertions recorded; empty test run cannot pass.');
    }

    // Abnormal process exit (e.g. crash/signal after writing done.json) MUST fail
    const processExitedCleanly = execRes.status === 0 && signal === null && !timedOut && !execRes.error;
    if (!processExitedCleanly && assertionsFailed === 0 && engineErrors.length === 0) {
      engineErrors.push(`Godot exited abnormally with status=${String(execRes.status)} signal=${String(signal)}`);
    }

    const logicOk =
      processExitedCleanly &&
      completionMarkerReceived &&
      !protocolError &&
      assertionsTotal > 0 &&
      assertionsFailed === 0 &&
      engineErrors.length === 0;
    const logicStatus: ChannelStatus = logicOk ? 'passed' : 'failed';

    let visualStatus: ChannelStatus = 'skipped';
    let contactSheet: ContactSheetInfo = { status: 'skipped', path: null, reason: 'logic mode' };
    if (options.mode === 'visual') {
      if (frames.length === 0) {
        visualStatus = 'unverified';
        contactSheet = { status: 'skipped', path: null, reason: 'zero frames captured' };
        if (!timedOut) {
          engineErrors.push(
            'Visual mode requested, but zero frames were captured (graphics session unavailable or test captured no frames).'
          );
        }
      } else {
        const missingFrames = frames.filter((f) => !fs.existsSync(f.path));
        if (missingFrames.length > 0) {
          engineErrors.push(
            `Missing ${missingFrames.length} captured frame file(s) on disk: ${missingFrames.map((f) => f.label).join(', ')}`
          );
        }

        // Evaluate player frames separately so a non-black collision overlay cannot mask a blank player frame
        const playerFrames = frames.filter((f) => f.kind === 'player');
        const blankPlayerFrames = playerFrames.filter((f) => !f.allowBlack && f.nonBlackRatio <= 0.001);
        if (playerFrames.length === 0 && assertionsFailed === 0) {
          engineErrors.push(
            'Visual mode requires at least one player-view frame (`capture_frame`); collision overlays alone cannot pass visual checks.'
          );
        }
        if (blankPlayerFrames.length > 0) {
          engineErrors.push(
            `Blank/black player frame(s) detected: ${blankPlayerFrames.map((f) => f.label).join(', ')}`
          );
        }

        const existingFrames = frames.filter((f) => fs.existsSync(f.path));
        contactSheet = buildContactSheet(ffmpeg.path, existingFrames, path.join(runDir, 'contact_sheet.png'));

        const visualPassed =
          missingFrames.length === 0 &&
          blankPlayerFrames.length === 0 &&
          (playerFrames.length > 0 || assertionsFailed > 0) &&
          logicOk;
        visualStatus = visualPassed ? 'passed' : 'failed';
      }
    }

    const ok =
      logicStatus === 'passed' &&
      (options.mode === 'logic' || visualStatus === 'passed') &&
      engineErrors.length === 0;

    let failedPhase: VerifyReport['failedPhase'] = null;
    if (!ok) {
      if (protocolError) failedPhase = 'protocol';
      else if (logicStatus !== 'passed') failedPhase = 'logic';
      else if (options.mode === 'visual' && visualStatus !== 'passed') failedPhase = 'visual';
      else failedPhase = 'logic';
    }

    let summary: string;
    if (ok) {
      summary = `PASS (${assertionsPassed}/${assertionsTotal} assertions, ${frames.length} frames, mode=${options.mode})`;
    } else {
      const firstFail = assertions.find((a) => !a.passed);
      if (firstFail) {
        summary = `FAIL at assertion #${firstFail.index} '${firstFail.name}': ${firstFail.message ?? 'assertion failed'}`;
      } else if (engineErrors.length > 0) {
        summary = `FAIL: ${engineErrors[0]}`;
      } else {
        summary = `FAIL (exitCode=${String(execRes.status)}, signal=${String(signal)}, marker=${completionMarkerReceived})`;
      }
    }

    return writeReport({
      ok,
      runId,
      timestamp: new Date().toISOString(),
      projectDir,
      testScript: resolvedTestForRepro,
      mode: options.mode,
      godotVersion: godot.version,
      renderer,
      failedPhase,
      reproArgv,
      reproCommand,
      runDir,
      durationMs: Date.now() - start,
      coldImport,
      logicStatus,
      visualStatus,
      completionMarkerReceived,
      timedOut,
      exitCode: execRes.status,
      signal,
      assertionsTotal,
      assertionsPassed,
      assertionsFailed,
      assertions,
      frames,
      contactSheetPath: contactSheet.path,
      contactSheet,
      engineErrors,
      warnings,
      stdoutLogPath,
      stderrLogPath,
      summary,
    });
  } finally {
    if (!options.keepWorkProject) {
      fs.rmSync(tempWorkRoot, { recursive: true, force: true });
    }
  }
}

export function discoverSuiteScripts(projectDir: string): string[] {
  const scripts: string[] = [];
  for (const sub of ['tests', 'test']) {
    const dir = path.join(projectDir, sub);
    if (!fs.existsSync(dir)) continue;
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('verify_') && f.endsWith('.gd'))
      .sort();
    for (const f of files) {
      scripts.push(`res://${sub}/${f}`);
    }
  }
  return scripts;
}

export function runVerifySuite(options: Omit<VerifyOptions, 'testScript'>): SuiteVerifyReport {
  const start = Date.now();
  const projectDir = path.resolve(options.projectDir);
  const suiteId = `suite-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${crypto.randomBytes(3).toString('hex')}`;
  const scripts = discoverSuiteScripts(projectDir);
  const outRoot = options.outRoot
    ? path.resolve(options.outRoot)
    : path.join(projectDir, '.creative-harness', 'suites', suiteId);
  fs.mkdirSync(outRoot, { recursive: true });

  const runs: VerifyReport[] = [];
  for (let i = 0; i < scripts.length; i++) {
    const script = scripts[i]!;
    const report = runVerify({
      ...options,
      projectDir,
      testScript: script,
      outRoot,
      skipColdImport: options.skipColdImport,
    });
    runs.push(report);
    // Fail fast if project fails cold import (every subsequent script would hit the exact same import error)
    if (report.failedPhase === 'cold_import') {
      break;
    }
  }

  const scriptsTotal = scripts.length;
  const scriptsExecuted = runs.length;
  const scriptsPassed = runs.filter((r) => r.ok).length;
  const scriptsFailed = runs.filter((r) => !r.ok).length;
  const scriptsSkipped = scriptsTotal - scriptsExecuted;
  const assertionsTotal = runs.reduce((acc, r) => acc + r.assertionsTotal, 0);
  const assertionsPassed = runs.reduce((acc, r) => acc + r.assertionsPassed, 0);
  const assertionsFailed = runs.reduce((acc, r) => acc + r.assertionsFailed, 0);
  const ok = scriptsTotal > 0 && scriptsFailed === 0 && scriptsSkipped === 0;
  const summary =
    scriptsTotal === 0
      ? `FAIL: No verify_*.gd scripts found under ${projectDir}/tests`
      : ok
        ? `SUITE PASS (${scriptsPassed}/${scriptsTotal} scripts, ${assertionsPassed}/${assertionsTotal} assertions, mode=${options.mode})`
        : scriptsSkipped > 0
          ? `SUITE FAIL (${scriptsPassed}/${scriptsTotal} passed, ${scriptsFailed} failed, ${scriptsSkipped} skipped after cold_import failure)`
          : `SUITE FAIL (${scriptsPassed}/${scriptsTotal} scripts passed, ${assertionsFailed} assertion failure(s))`;

  const suiteReport: SuiteVerifyReport = {
    ok,
    suiteId,
    timestamp: new Date().toISOString(),
    projectDir,
    mode: options.mode,
    seed: options.seed ?? null,
    durationMs: Date.now() - start,
    scriptsTotal,
    scriptsPassed,
    scriptsFailed,
    assertionsTotal,
    assertionsPassed,
    assertionsFailed,
    runs,
    summary,
  };
  fs.writeFileSync(path.join(outRoot, `suite_${suiteId}.json`), JSON.stringify(suiteReport, null, 2), 'utf8');
  fs.writeFileSync(path.join(outRoot, 'suite_report.json'), JSON.stringify(suiteReport, null, 2), 'utf8');
  return suiteReport;
}
