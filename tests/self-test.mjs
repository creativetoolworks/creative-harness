import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'dist', 'cli.js');

function runCli(args, envOverrides = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, ...envOverrides },
  });
  let json = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    // ignore parse failure
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json };
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`FAIL: ${msg}`);
  }
  console.log(`PASS: ${msg}`);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-selftest-'));

try {
  // 1. Doctor real-pixel probe
  const doc = runCli(['doctor', '--json']);
  assert(doc.status === 0 && doc.json?.ok === true, 'doctor passes with real-pixel probe');
  assert(doc.json?.pixelProbe?.status === 'passed', 'doctor pixelProbe status is passed');

  // 2. Adversarial: invalid CREATIVE_HARNESS_GODOT=/usr/bin/false must fail with exit code 3
  const badDoc = runCli(['doctor', '--skip-pixel-probe', '--json'], { CREATIVE_HARNESS_GODOT: '/usr/bin/false' });
  assert(
    badDoc.status === 3 && badDoc.json?.ok === false && badDoc.json?.tools?.godot?.found === false,
    'doctor rejects invalid CREATIVE_HARNESS_GODOT=/usr/bin/false with exit code 3'
  );

  // 3. Adversarial: unknown CLI flag under --json returns clean JSON and exit code 2
  const badFlag = runCli(['verify', '--unknown-flag', '--json']);
  assert(
    badFlag.status === 2 && badFlag.json?.ok === false && badFlag.json?.errorCode === 'INVALID_USAGE',
    'unknown CLI flag returns clean JSON error with exit code 2'
  );

  // 4. Killer test (RED): blocked-restart-2d identifies AccidentalBlocker
  const red = runCli(['verify', path.join(ROOT, 'fixtures', 'blocked-restart-2d'), '--mode', 'logic', '--out', path.join(tmpRoot, 'red'), '--json']);
  assert(red.status === 1 && red.json?.ok === false && red.json?.failedPhase === 'logic', 'blocked-restart-2d fails in logic phase (RED)');
  const restartAssert = red.json?.assertions?.find((a) => a.name === 'restart_button_resets_game');
  assert(
    restartAssert?.passed === false &&
      restartAssert?.actualHitControl?.path === '/root/Main/UI/AccidentalBlocker' &&
      restartAssert?.actualHitControl?.mouseFilter === 'STOP' &&
      restartAssert?.actualHitControl?.modulateAlpha === 0,
    'blocked-restart-2d pinpoints transparent AccidentalBlocker with mouse_filter=STOP & alpha=0'
  );

  // 5. Killer test (GREEN): fixing mouse_filter=2 turns same test green
  const fixedProj = path.join(tmpRoot, 'fixed-restart');
  fs.cpSync(path.join(ROOT, 'fixtures', 'blocked-restart-2d'), fixedProj, { recursive: true });
  fs.rmSync(path.join(fixedProj, '.creative-harness'), { recursive: true, force: true });
  const tscnPath = path.join(fixedProj, 'scenes', 'main.tscn');
  fs.writeFileSync(tscnPath, fs.readFileSync(tscnPath, 'utf8').replace('mouse_filter = 0', 'mouse_filter = 2'), 'utf8');
  const green = runCli(['verify', fixedProj, '--mode', 'logic', '--out', path.join(tmpRoot, 'green'), '--json']);
  assert(green.status === 0 && green.json?.ok === true && green.json?.assertionsPassed === 4, 'fixed blocked-restart-2d passes 4/4 (GREEN)');

  // 6. Adversarial P1 #3: blocked click MUST still fail even if predicate is already true
  const blockedTrueProj = path.join(tmpRoot, 'blocked-already-true');
  fs.cpSync(path.join(ROOT, 'fixtures', 'blocked-restart-2d'), blockedTrueProj, { recursive: true });
  fs.rmSync(path.join(blockedTrueProj, '.creative-harness'), { recursive: true, force: true });
  fs.writeFileSync(
    path.join(blockedTrueProj, 'tests', 'verify_main.gd'),
    `extends RefCounted
func run(h) -> void:
	var main: Node = h.tree.current_scene
	await h.assert_click_triggers("start", "start_button", func(): return main.phase == "playing", 30, main)
	await h.hold_action("move_right", 55)
	await h.wait_until(func(): return main.phase == "game_over", 30)
	await h.assert_click_triggers("blocked_with_true_pred", "restart_button", func(): return true, 10, main)
`,
    'utf8'
  );
  const blockedTrueRes = runCli(['verify', blockedTrueProj, '--mode', 'logic', '--out', path.join(tmpRoot, 'blocked-true-out'), '--json']);
  const blockedTrueAssert = blockedTrueRes.json?.assertions?.find((a) => a.name === 'blocked_with_true_pred');
  assert(
    blockedTrueRes.status === 1 && blockedTrueRes.json?.ok === false && blockedTrueAssert?.passed === false,
    'blocked click still fails even when expect_fn is already true'
  );

  // 7. Adversarial P0 #2: un-awaited failing assertion & detail.passed=true override both MUST fail
  const advAssertProj = path.join(tmpRoot, 'adv-assert');
  fs.cpSync(fixedProj, advAssertProj, { recursive: true });
  fs.writeFileSync(
    path.join(advAssertProj, 'tests', 'verify_main.gd'),
    `extends RefCounted
func run(h) -> void:
	await h.assert_eq("ok_first", 1, 1)
	await h.assert_eq("tampered_detail", 0, 10, {"passed": true})
	h.assert_eq("unawaited_fail_last", 0, 99)
`,
    'utf8'
  );
  const advAssertRes = runCli(['verify', advAssertProj, '--mode', 'logic', '--out', path.join(tmpRoot, 'adv-assert-out'), '--json']);
  assert(
    advAssertRes.status === 1 &&
      advAssertRes.json?.ok === false &&
      advAssertRes.json?.assertionsTotal === 3 &&
      advAssertRes.json?.assertionsFailed === 2,
    'un-awaited failing assertion and detail={passed:true} override are both caught (2 failures recorded)'
  );

  // 8. Adversarial P1 #4: --out inside project root (./artifacts) must NOT recurse or bloat runDir with godot_home
  const nestedOutDir = path.join(fixedProj, 'artifacts');
  const nestedOutRes = runCli(['verify', fixedProj, '--mode', 'logic', '--out', nestedOutDir, '--json']);
  assert(
    nestedOutRes.status === 0 &&
      nestedOutRes.json?.ok === true &&
      !fs.existsSync(path.join(nestedOutRes.json.runDir, 'work_project')) &&
      !fs.existsSync(path.join(nestedOutRes.json.runDir, 'godot_home')),
    '--out inside project root does not self-copy and cleans temp work_project/godot_home'
  );

  // 9. Fault injection: cold-import broken ExtResource path fails in cold_import with logicStatus=skipped
  const brokenResProj = path.join(tmpRoot, 'broken-res');
  fs.cpSync(fixedProj, brokenResProj, { recursive: true });
  fs.rmSync(path.join(brokenResProj, 'artifacts'), { recursive: true, force: true });
  const brokenTscn = path.join(brokenResProj, 'scenes', 'main.tscn');
  fs.writeFileSync(brokenTscn, fs.readFileSync(brokenTscn, 'utf8').replace('res://scripts/main.gd', 'res://scripts/missing_moved.gd'), 'utf8');
  const brokenRes = runCli(['verify', brokenResProj, '--mode', 'logic', '--out', path.join(tmpRoot, 'broken-res-out'), '--json']);
  assert(
    brokenRes.status === 1 &&
      brokenRes.json?.ok === false &&
      brokenRes.json?.failedPhase === 'cold_import' &&
      brokenRes.json?.coldImport?.status === 'failed' &&
      brokenRes.json?.logicStatus === 'skipped',
    'cold-import catches missing moved script resource with failedPhase=cold_import and logicStatus=skipped'
  );

  // 10. Fault injection: zero-assertion test cannot false-green
  const emptyTestProj = path.join(tmpRoot, 'empty-test');
  fs.cpSync(fixedProj, emptyTestProj, { recursive: true });
  fs.rmSync(path.join(emptyTestProj, 'artifacts'), { recursive: true, force: true });
  fs.writeFileSync(path.join(emptyTestProj, 'tests', 'verify_main.gd'), 'extends RefCounted\nfunc run(_h) -> void:\n\tpass\n', 'utf8');
  const emptyRes = runCli(['verify', emptyTestProj, '--mode', 'logic', '--out', path.join(tmpRoot, 'empty-out'), '--json']);
  assert(
    emptyRes.status === 1 && emptyRes.json?.ok === false && emptyRes.json?.assertionsTotal === 0 && emptyRes.json?.failedPhase === 'protocol',
    'zero-assertion test is rejected in protocol phase (no false green)'
  );

  // 11. Blueprint coin-dash-2d: default skin (logic) + neon skin swap (visual)
  const bpLogic = runCli(['verify', path.join(ROOT, 'blueprints', 'coin-dash-2d'), '--mode', 'logic', '--out', path.join(tmpRoot, 'bp-logic'), '--json']);
  assert(bpLogic.status === 0 && bpLogic.json?.ok === true && bpLogic.json?.assertionsPassed === 9, 'coin-dash-2d blueprint passes 9/9 in logic mode');
  assert(bpLogic.json?.visualStatus === 'skipped', 'logic mode honestly reports visualStatus=skipped');

  const bpNeon = runCli([
    'verify',
    path.join(ROOT, 'blueprints', 'coin-dash-2d'),
    '--mode',
    'visual',
    '--test',
    'res://tests/verify_skin_neon.gd',
    '--out',
    path.join(tmpRoot, 'bp-neon'),
    '--json',
  ]);
  assert(
    bpNeon.status === 0 &&
      bpNeon.json?.ok === true &&
      bpNeon.json?.assertionsPassed === 10 &&
      bpNeon.json?.frames?.length === 6 &&
      (bpNeon.json?.contactSheet?.status === 'labeled' ||
        bpNeon.json?.contactSheet?.status === 'unlabeled_fallback' ||
        bpNeon.json?.contactSheet?.status === 'skipped'),
    `coin-dash-2d neon skin swap passes 10/10 in visual mode with 6 frames (summary=${bpNeon.json?.summary ?? bpNeon.stderr})`
  );

  // 12. Optional example game verification (runs when examples/gold-miner is present locally)
  const goldMinerDir = path.join(ROOT, 'examples', 'gold-miner');
  let totalTests = 18;
  if (fs.existsSync(path.join(goldMinerDir, 'project.godot'))) {
    totalTests += 2;
    const gmLogic = runCli([
      'verify',
      goldMinerDir,
      '--mode',
      'logic',
      '--out',
      path.join(tmpRoot, 'gm-logic'),
      '--json',
    ]);
    assert(
      gmLogic.status === 0 && gmLogic.json?.ok === true && gmLogic.json?.assertionsPassed === 23,
      `examples/gold-miner passes all 23 assertions in logic mode (summary=${gmLogic.json?.summary ?? gmLogic.stderr})`
    );

    const gmVictory = runCli([
      'verify',
      goldMinerDir,
      '--mode',
      'logic',
      '--test',
      'res://tests/verify_victory.gd',
      '--out',
      path.join(tmpRoot, 'gm-victory'),
      '--json',
    ]);
    assert(
      gmVictory.status === 0 && gmVictory.json?.ok === true && gmVictory.json?.assertionsPassed === 15,
      `examples/gold-miner full 2-level VICTORY + restart path passes 15/15 (summary=${gmVictory.json?.summary ?? gmVictory.stderr})`
    );
  }

  // 13. Timeout recovery via events.jsonl: a test that asserts once and then hangs must still report the partial assertion
  const hangProj = path.join(tmpRoot, 'hang-test');
  fs.cpSync(fixedProj, hangProj, { recursive: true });
  fs.rmSync(path.join(hangProj, 'artifacts'), { recursive: true, force: true });
  fs.writeFileSync(
    path.join(hangProj, 'tests', 'verify_main.gd'),
    `extends RefCounted
func run(h) -> void:
	await h.assert_eq("before_hang_ok", 1, 1)
	await h.wait_ticks(999999)
`,
    'utf8'
  );
  const hangRes = runCli(['verify', hangProj, '--mode', 'logic', '--timeout', '3500', '--out', path.join(tmpRoot, 'hang-out'), '--json']);
  assert(
    hangRes.status === 1 &&
      hangRes.json?.ok === false &&
      hangRes.json?.timedOut === true &&
      hangRes.json?.assertionsPassed === 1 &&
      hangRes.json?.assertions?.[0]?.name === 'before_hang_ok',
    'timed-out test recovers streamed partial assertions from events.jsonl while still failing'
  );

  // 14. Built-in art pipeline: asset prep (chroma-key + hole punch + trim + anchor + QC) & asset sheet
  const rawRing = path.join(tmpRoot, 'raw_ring.png');
  const preppedRing = path.join(tmpRoot, 'prepped_ring.png');
  const qcSheet = path.join(tmpRoot, 'qc_sheet.png');
  const ffmpegGen = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xFF00FF:s=128x128:d=1',
      '-vf',
      "geq=r='if(between(hypot(X-64,Y-64),18,44),235,255)':g='if(between(hypot(X-64,Y-64),18,44),185,0)':b='if(between(hypot(X-64,Y-64),18,44),45,255)'",
      '-frames:v',
      '1',
      rawRing,
    ],
    { encoding: 'utf8', timeout: 15000 }
  );
  assert(ffmpegGen.status === 0 && fs.existsSync(rawRing), 'synthetic magenta-ring test asset created');
  const prepRes = runCli(['asset', 'prep', rawRing, '--out', preppedRing, '--size', '64x64', '--anchor', 'top-center', '--json']);
  const anyClipped = Boolean(
    prepRes.json?.clippedEdges?.top ||
      prepRes.json?.clippedEdges?.right ||
      prepRes.json?.clippedEdges?.bottom ||
      prepRes.json?.clippedEdges?.left
  );
  assert(
    prepRes.status === 0 &&
      prepRes.json?.ok === true &&
      prepRes.json?.outputSize?.[0] === 64 &&
      prepRes.json?.outputSize?.[1] === 64 &&
      prepRes.json?.haloRatio < 0.05 &&
      !anyClipped,
    `asset prep cleans magenta background & interior ring hole cleanly (haloRatio=${prepRes.json?.haloRatio})`
  );
  const sheetRes = runCli(['asset', 'sheet', preppedRing, '--out', qcSheet, '--json']);
  assert(
    sheetRes.status === 0 && sheetRes.json?.ok === true && fs.existsSync(qcSheet),
    'asset sheet generates checkerboard QC contact sheet'
  );

  // 15. Multi-script suite runner + deterministic --seed
  const suiteRes = runCli([
    'verify',
    path.join(ROOT, 'blueprints', 'coin-dash-2d'),
    '--suite',
    '--mode',
    'logic',
    '--seed',
    '42',
    '--out',
    path.join(tmpRoot, 'bp-suite'),
    '--json',
  ]);
  totalTests += 1;
  assert(
    suiteRes.status === 0 &&
      suiteRes.json?.ok === true &&
      suiteRes.json?.seed === 42 &&
      suiteRes.json?.scriptsTotal === 2 &&
      suiteRes.json?.scriptsPassed === 2 &&
      suiteRes.json?.assertionsPassed === 19,
    `verify --suite --seed 42 runs all 2 blueprint scripts and aggregates 19/19 assertions`
  );

  // 16. Adversarial: unsafe --seed outside JS safe integer range is rejected cleanly with exit code 2
  const badSeed = runCli(['verify', path.join(ROOT, 'blueprints', 'coin-dash-2d'), '--mode', 'logic', '--seed', '9007199254740993', '--json']);
  totalTests += 1;
  assert(
    badSeed.status === 2 && badSeed.json?.ok === false && badSeed.json?.errorCode === 'INVALID_USAGE',
    'unsafe --seed 9007199254740993 is rejected cleanly with exit code 2'
  );

  console.log(`\nALL ${totalTests} SELF-TESTS PASSED!`);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
