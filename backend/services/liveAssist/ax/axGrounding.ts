// services/liveAssist/ax/axGrounding.ts
// Deterministic annotation grounding via the macOS accessibility tree: the
// Swift helper (axSnapshot.swift) dumps the frontmost app's labeled elements
// with exact global rects, and matchTargets() resolves the planner's natural
// language target descriptions against them by fuzzy text match. A confident
// hit yields a pixel-exact box with zero vision calls; everything else falls
// through to the vision grounding path unchanged.
//
// Packaged app: the helper is prebuilt at release time and shipped code-signed
// in the app bundle (read-only); Electron passes its path in CRUX_AX_HELPER_PATH.
// Dev: compiled on demand with `xcrun swiftc` into <CRUX_DATA_DIR>/.system/bin
// and rebuilt when the .swift source is newer. No Xcode toolchain, no
// Accessibility permission, or any other failure just disables this path
// silently - vision grounding still works.

import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLogger } from '../../../utils/logger.js';
import { CRUX_DATA_DIR } from '../../../config.js';
import type { NormBox } from '../annotations/types.js';
import type { GroundTarget } from '../annotations/grounding.js';

const execFileAsync = promisify(execFile);
const log = createLogger('LIVE-AX');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HELPER_SOURCE = path.join(__dirname, 'axSnapshot.swift');
const BUNDLED_HELPER = process.env.CRUX_AX_HELPER_PATH;
export const HELPER_BINARY = BUNDLED_HELPER || path.join(CRUX_DATA_DIR, '.system', 'bin', 'crux-ax-snapshot');

const COMPILE_TIMEOUT_MS = 60_000;
const SNAPSHOT_TIMEOUT_MS = 4_000;
// One block often follows another within a turn; reuse the snapshot briefly.
const SNAPSHOT_TTL_MS = 2_000;
// Matching thresholds: take the AX rect only on a confident, unambiguous win.
const MIN_MATCH_SCORE = 0.5;
const MIN_SCORE_MARGIN = 0.15;
const CONFIDENT_SCORE = 0.85;

interface AxElement {
  role: string;
  title: string;
  desc: string;
  value: string;
  x: number; y: number; w: number; h: number;
}
interface AxDisplay { id: number; x: number; y: number; w: number; h: number }
interface AxSnapshot {
  permission: boolean;
  app: string;
  displays: AxDisplay[];
  elements: AxElement[];
}

// ── helper lifecycle ──

let helperReady: Promise<boolean> | null = null;
let permissionWarned = false;

/** Dev only: a compiled helper is reusable while it is at least as new as its source. */
export const isHelperFresh = (binaryPath: string, sourcePath = HELPER_SOURCE): boolean => {
  try {
    return fs.statSync(binaryPath).mtimeMs >= fs.statSync(sourcePath).mtimeMs;
  } catch {
    return false;
  }
};

const compileHelper = async (source: string, binary: string): Promise<void> => {
  fs.mkdirSync(path.dirname(binary), { recursive: true, mode: 0o700 });
  await execFileAsync('xcrun', ['swiftc', '-O', source, '-o', binary], { timeout: COMPILE_TIMEOUT_MS });
  log.info('ax helper compiled');
};

/** True when a runnable helper exists. Compiles only when the .swift source is on
 *  disk (dev); a packaged build ships no source, so it never calls xcrun (which can
 *  pop the "install developer tools" dialog). */
export const prepareHelper = async ({
  bundled = BUNDLED_HELPER,
  source = HELPER_SOURCE,
  binary = HELPER_BINARY,
  compile = compileHelper,
} = {}): Promise<boolean> => {
  if (bundled) {
    if (fs.existsSync(bundled)) return true;
    log.warn(`ax helper missing from app bundle: ${bundled}`);
    return false;
  }
  if (!fs.existsSync(source)) {
    log.warn('ax helper not bundled and no source to compile - AX grounding disabled');
    return false;
  }
  try {
    if (isHelperFresh(binary, source)) return true;
    await compile(source, binary);
    return true;
  } catch (err) {
    log.warn(`ax helper unavailable (swiftc missing or compile failed): ${(err as Error)?.message?.slice(0, 200)}`);
    return false;
  }
};

// One shared attempt, so prewarm and the first turn never compile twice.
const ensureHelper = (): Promise<boolean> =>
  (helperReady ??= process.platform === 'darwin' ? prepareHelper() : Promise.resolve(false));

/** Fire-and-forget compile of the Swift helper. Called at Live Assist warm-up
 *  so the first annotated turn never blocks up to 60s on `xcrun swiftc` —
 *  ensureHelper is idempotent, so the turn-time call just finds it ready. */
export const prewarmAxHelper = (): void => {
  void ensureHelper();
};

let cachedSnapshot: AxSnapshot | null = null;
let cachedAt = 0;

const takeSnapshot = async (): Promise<AxSnapshot | null> => {
  if (Date.now() - cachedAt < SNAPSHOT_TTL_MS && cachedSnapshot) return cachedSnapshot;
  if (!(await ensureHelper())) return null;
  try {
    const { stdout } = await execFileAsync(HELPER_BINARY, [], {
      timeout: SNAPSHOT_TIMEOUT_MS,
      maxBuffer: 4_000_000,
    });
    const snapshot = JSON.parse(stdout) as AxSnapshot;
    if (!snapshot.permission) {
      if (!permissionWarned) {
        permissionWarned = true;
        log.warn('Accessibility permission missing - AX grounding disabled until granted in System Settings, Privacy & Security, Accessibility');
      }
      return null;
    }
    cachedSnapshot = snapshot;
    cachedAt = Date.now();
    return snapshot;
  } catch (err) {
    log.warn(`ax snapshot failed: ${(err as Error)?.message?.slice(0, 150)}`);
    return null;
  }
};

// ── matching ──

// Words that describe position/appearance, not the element's own label.
const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'near', 'next',
  'top', 'bottom', 'left', 'right', 'upper', 'lower', 'corner', 'side', 'center', 'middle',
  'toolbar', 'sidebar', 'header', 'footer', 'menu', 'bar', 'panel', 'window', 'screen', 'page',
  'blue', 'red', 'green', 'white', 'black', 'gray', 'grey', 'purple', 'orange', 'yellow',
  'small', 'large', 'big', 'little', 'first', 'second', 'last',
  'button', 'icon', 'link', 'field', 'input', 'box', 'tab', 'label', 'text', 'item', 'option', 'element',
]);

// Role hints: "button" in a description makes AXButton matches more credible.
const ROLE_HINTS: Record<string, string[]> = {
  button: ['AXButton', 'AXPopUpButton', 'AXMenuButton'],
  icon: ['AXButton', 'AXImage'],
  link: ['AXLink'],
  field: ['AXTextField', 'AXTextArea', 'AXSearchField', 'AXComboBox'],
  input: ['AXTextField', 'AXTextArea', 'AXSearchField', 'AXComboBox'],
  box: ['AXTextField', 'AXCheckBox', 'AXTextArea'],
  checkbox: ['AXCheckBox'],
  tab: ['AXRadioButton', 'AXTab'],
  menu: ['AXMenuItem', 'AXMenuButton', 'AXPopUpButton'],
  slider: ['AXSlider'],
  image: ['AXImage'],
};
const ROLE_BONUS = 0.15;

const tokenize = (text: string): string[] =>
  text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1);

const contentTokens = (description: string): string[] =>
  tokenize(description).filter((t) => !STOPWORDS.has(t));

const scoreElement = (element: AxElement, tokens: string[], hintedRoles: string[]): number => {
  const label = `${element.title} ${element.desc} ${element.value}`.toLowerCase();
  if (!label.trim()) return 0;
  let hits = 0;
  for (const token of tokens) {
    if (label.includes(token)) hits++;
  }
  if (hits === 0) return 0;
  let score = hits / tokens.length;
  if (hintedRoles.includes(element.role)) score += ROLE_BONUS;
  // Whole-phrase label equality is the strongest possible signal.
  const labelTokens = tokenize(label);
  if (labelTokens.length > 0 && labelTokens.length <= tokens.length + 1
    && labelTokens.every((t) => tokens.includes(t) || STOPWORDS.has(t))) {
    score += 0.2;
  }
  return score;
};

const toNormBox = (element: AxElement, display: AxDisplay): NormBox => [
  ((element.x - display.x) / display.w) * 1000,
  ((element.y - display.y) / display.h) * 1000,
  (element.w / display.w) * 1000,
  (element.h / display.h) * 1000,
];

const displayFor = (snapshot: AxSnapshot, captureDisplayId?: string): AxDisplay | null => {
  if (snapshot.displays.length === 0) return null;
  if (captureDisplayId) {
    const match = snapshot.displays.find((d) => String(d.id) === captureDisplayId);
    if (match) return match;
    // The capture display is KNOWN but absent from the AX snapshot (hot-plug,
    // re-enumeration). Normalizing against any other display would produce
    // geometrically-valid boxes for the wrong screen — fail closed instead;
    // the vision path grounds these targets on the actual capture.
    log.warn(`ax: capture display ${captureDisplayId} not in snapshot (${snapshot.displays.map((d) => d.id).join(',')}) - skipping AX grounding`);
    return null;
  }
  return snapshot.displays[0];
};

/**
 * Resolve target descriptions to exact boxes via the accessibility tree.
 * Returns only confident, unambiguous matches; ambiguous or unknown targets
 * are simply absent so the vision path grounds them instead.
 */
export const matchTargetsViaAx = async (
  targets: GroundTarget[],
  captureDisplayId?: string,
): Promise<Map<number, NormBox>> => {
  const out = new Map<number, NormBox>();
  if (targets.length === 0) return out;
  const snapshot = await takeSnapshot();
  if (!snapshot || snapshot.elements.length === 0) return out;
  const display = displayFor(snapshot, captureDisplayId);
  if (!display) return out;

  // Elements on the capture display only - a rect from another monitor would
  // map outside 0-1000 and draw nonsense.
  const onDisplay = snapshot.elements.filter((el) =>
    el.x + el.w > display.x && el.x < display.x + display.w
    && el.y + el.h > display.y && el.y < display.y + display.h);

  for (const target of targets) {
    const tokens = contentTokens(target.description);
    if (tokens.length === 0) continue;
    const hintedRoles = tokenize(target.description).flatMap((t) => ROLE_HINTS[t] ?? []);
    let best = 0;
    let second = 0;
    let bestElement: AxElement | null = null;
    for (const element of onDisplay) {
      const score = scoreElement(element, tokens, hintedRoles);
      if (score > best) {
        second = best;
        best = score;
        bestElement = element;
      } else if (score > second) {
        second = score;
      }
    }
    const confident = best >= CONFIDENT_SCORE || (best >= MIN_MATCH_SCORE && best - second >= MIN_SCORE_MARGIN);
    if (bestElement && confident) {
      out.set(target.id, toNormBox(bestElement, display));
    }
  }
  if (out.size > 0) {
    log.info(`ax grounded ${out.size}/${targets.length} targets in "${snapshot.app}"`);
  }
  return out;
};
