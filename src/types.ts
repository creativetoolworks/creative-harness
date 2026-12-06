export type ChannelStatus = 'passed' | 'failed' | 'unverified' | 'skipped';

export interface ToolInfo {
  name: string;
  found: boolean;
  path: string | null;
  version: string | null;
  required: boolean;
  notes?: string;
}

export interface PixelProbeResult {
  status: ChannelStatus;
  renderer?: string;
  expectedRgb: [number, number, number];
  actualRgb: [number, number, number] | null;
  imagePath: string | null;
  durationMs: number;
  error?: string;
}

export interface DoctorReport {
  ok: boolean;
  runId: string;
  timestamp: string;
  platform: string;
  arch: string;
  tools: {
    godot: ToolInfo;
    ffmpeg: ToolInfo;
    ffprobe: ToolInfo;
    blender: ToolInfo;
  };
  exportTemplates: {
    dir: string | null;
    installedVersions: string[];
    matchesGodot: boolean;
  };
  pixelProbe: PixelProbeResult;
  warnings: string[];
  errors: string[];
}

export interface HitControlInfo {
  path: string;
  className: string;
  mouseFilter: string;
  visible: boolean;
  modulateAlpha: number;
  globalRect: [number, number, number, number];
}

export interface HarnessAssertion {
  index: number;
  name: string;
  passed: boolean;
  tick: number;
  message?: string;
  expected?: unknown;
  actual?: unknown;
  clickPos?: [number, number];
  intendedControl?: string;
  actualHitControl?: HitControlInfo | null;
  nativeHoveredControl?: HitControlInfo | null;
  fallbackHitControl?: HitControlInfo | null;
  beforeState?: Record<string, unknown>;
  afterState?: Record<string, unknown>;
  framePath?: string;
  detail?: Record<string, unknown>;
}

export interface CapturedFrame {
  seq: number;
  label: string;
  tick: number;
  kind: 'player' | 'collision' | 'failure';
  path: string;
  width: number;
  height: number;
  nonBlackRatio: number;
  allowBlack?: boolean;
}

export interface ContactSheetInfo {
  status: 'labeled' | 'unlabeled_fallback' | 'skipped' | 'failed';
  path: string | null;
  reason?: string;
}

export interface ColdImportResult {
  status: ChannelStatus;
  durationMs: number;
  exitCode: number | null;
  timedOut: boolean;
  errors: string[];
  warnings: string[];
}

export interface VerifyReport {
  ok: boolean;
  runId: string;
  timestamp: string;
  projectDir: string;
  testScript: string;
  mode: 'logic' | 'visual';
  godotVersion: string | null;
  renderer: string | null;
  failedPhase: 'setup' | 'cold_import' | 'logic' | 'visual' | 'protocol' | null;
  reproArgv: string[];
  reproCommand: string;
  runDir: string;
  durationMs: number;
  coldImport: ColdImportResult;
  logicStatus: ChannelStatus;
  visualStatus: ChannelStatus;
  completionMarkerReceived: boolean;
  timedOut: boolean;
  exitCode: number | null;
  signal: string | null;
  assertionsTotal: number;
  assertionsPassed: number;
  assertionsFailed: number;
  assertions: HarnessAssertion[];
  frames: CapturedFrame[];
  contactSheetPath: string | null;
  contactSheet: ContactSheetInfo;
  engineErrors: string[];
  warnings: string[];
  stdoutLogPath: string;
  stderrLogPath: string;
  summary: string;
}

export interface SuiteVerifyReport {
  ok: boolean;
  suiteId: string;
  timestamp: string;
  projectDir: string;
  mode: 'logic' | 'visual';
  seed: number | null;
  durationMs: number;
  scriptsTotal: number;
  scriptsPassed: number;
  scriptsFailed: number;
  assertionsTotal: number;
  assertionsPassed: number;
  assertionsFailed: number;
  runs: VerifyReport[];
  summary: string;
}
