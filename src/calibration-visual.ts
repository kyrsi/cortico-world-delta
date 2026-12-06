/** Bounded control-shape fallback. These rectangles select OCR inputs and never stand in for text ink. */
import type { CapturedRegion } from 'cortico-world-desktop-pet/capture';
import type { DeltaOcrBox as Box } from './ocr.ts';
import { bgraGray, uiGreen } from './pixels.ts';
import type { DeltaCalibrationVisualCandidate, DeltaCalibrationVisualEvidence, DeltaRoi } from './protocol.ts';
import { calibrationViewports } from './calibration-viewport.ts';
import { unionRect } from './rect.ts';

export const CALIBRATION_VISUAL_LIMITS = {
  maxSide: 960, maxViewports: 3, maxScanPixels: 3_000_000,
  maxCandidatesPerCorner: 2, maxOcrCalls: 4, maxOcrPixels: 7_000_000,
} as const;
export interface VisualCandidate {
  kind: 'start' | 'actions';
  viewport: Box;
  controlBox: Box;
  textCrop: Box;
  score: number;
}
export interface VisualSearch {
  candidates: VisualCandidate[];
  pair: readonly [VisualCandidate, VisualCandidate] | null;
  ambiguous: boolean;
  scanPixels: number;
}

function overlap(a: Box, b: Box): number {
  const area = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return area / Math.min(a.width * a.height, b.width * b.height);
}
export function sameVisualControl(a: VisualCandidate, b: VisualCandidate): boolean {
  return a.kind === b.kind && overlap(a.controlBox, b.controlBox) >= .7;
}
function clip(box: Box, width: number, height: number): Box {
  const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
  return { x, y, width: Math.max(0, Math.min(width, Math.ceil(box.x + box.width)) - x),
    height: Math.max(0, Math.min(height, Math.ceil(box.y + box.height)) - y) };
}
function texture(gray: Uint8Array, width: number, height: number, bounds: Box): boolean {
  const box = clip(bounds, width, height);
  let transitions = 0, rows = 0;
  for (let y = box.y; y < box.y + box.height; y++) {
    let row = 0;
    for (let x = box.x + 1; x < box.x + box.width; x++) {
      if (Math.abs(gray[y * width + x]! - gray[y * width + x - 1]!) >= 24) row++;
    }
    transitions += row;
    if (row >= 3) rows++;
  }
  return transitions >= 12 && rows >= Math.max(2, box.height * .12) && transitions < box.width * box.height * .45;
}
function textBand(gray: Uint8Array, width: number, height: number, bounds: Box): Box {
  const box = clip(bounds, width, height), inset = Math.max(2, Math.floor(box.width * .07));
  const bands: Array<{ y: number; height: number; edges: number }> = [];
  let band: (typeof bands)[number] | null = null;
  for (let y = box.y + 2; y < box.y + box.height - 2; y++) {
    let edges = 0;
    for (let x = box.x + inset + 1; x < box.x + box.width - inset; x++) {
      if (Math.abs(gray[y * width + x]! - gray[y * width + x - 1]!) >= 24) edges++;
    }
    if (edges >= 3) {
      if (!band || y - band.y - band.height > 1) { band = { y, height: 1, edges: 0 }; bands.push(band); }
      band.height = y - band.y + 1; band.edges += edges;
    }
  }
  const center = box.y + box.height / 2;
  bands.sort((a, b) => b.edges - a.edges || Math.abs(a.y + a.height / 2 - center) - Math.abs(b.y + b.height / 2 - center));
  const best = bands[0];
  if (!best || best.height < 2) return box;
  const pad = Math.max(2, Math.ceil(best.height * .3));
  return clip({ x: box.x + inset, y: Math.max(box.y, best.y - pad), width: box.width - 2 * inset,
    height: Math.min(box.y + box.height, best.y + best.height + pad) - Math.max(box.y, best.y - pad) }, width, height);
}
function raster(frame: CapturedRegion, area: Box, check: () => void) {
  const scale = Math.min(1, CALIBRATION_VISUAL_LIMITS.maxSide / Math.max(area.width, area.height));
  const width = Math.max(1, Math.floor(area.width * scale)), height = Math.max(1, Math.floor(area.height * scale));
  const green = new Uint8Array(width * height), gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    if (y % 16 === 0) check();
    for (let x = 0; x < width; x++) {
      const at = ((area.y + Math.floor(y * area.height / height)) * frame.width + area.x + Math.floor(x * area.width / width)) * 4;
      const b = frame.bgra[at]!, g = frame.bgra[at + 1]!, r = frame.bgra[at + 2]!;
      green[y * width + x] = uiGreen(b, g, r) ? 1 : 0;
      gray[y * width + x] = bgraGray(b, g, r);
    }
  }
  return { width, height, green, gray };
}
function components(mask: Uint8Array, width: number, height: number, check: () => void): Box[] {
  const queue = new Int32Array(mask.length), result: Box[] = [];
  for (let first = 0; first < mask.length; first++) {
    if (first % (width * 16) === 0) check();
    if (mask[first] !== 1) continue;
    let head = 0, tail = 1, left = first % width, right = left, top = Math.floor(first / width), bottom = top;
    queue[0] = first; mask[first] = 0;
    while (head < tail) {
      if (head % 4096 === 0) check();
      const at = queue[head++]!, x = at % width, y = Math.floor(at / width);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const next of [x > 0 ? at - 1 : -1, x + 1 < width ? at + 1 : -1, at - width, at + width]) {
        if (next >= 0 && next < mask.length && mask[next] === 1) { mask[next] = 0; queue[tail++] = next; }
      }
    }
    if (tail >= 4) result.push({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 });
  }
  return result;
}
function adjacentDarkControl(gray: Uint8Array, width: number, height: number, button: Box): Box | null {
  const top = Math.max(2, button.y), bottom = Math.min(height - 3, button.y + button.height - 1);
  if (bottom <= top) return null;
  const edge = (x: number, y: number) => Math.max(Math.abs(gray[y * width + x]! - gray[(y - 2) * width + x]!),
    Math.abs(gray[y * width + x]! - gray[(y + 2) * width + x]!), Math.abs(gray[(y - 1) * width + x]! - gray[(y + 1) * width + x]!)) >= 20;
  const minimum = Math.max(1, Math.floor(button.x - Math.min(button.width * 1.5, width * .18)));
  let left = button.x, gaps = 0, supported = 0;
  for (let x = button.x - 1; x >= minimum; x--) {
    if (edge(x, top) && edge(x, bottom)) { left = x; gaps = 0; supported++; }
    else if (++gaps > 3) break;
  }
  const span = button.x - left;
  if (span < button.height * 1.2 || supported < span * .7) return null;
  let vertical = 0;
  for (let y = top + 2; y < bottom - 1; y++) {
    if (Math.abs(gray[y * width + left]! - gray[y * width + left - 1]!) >= 20
      || Math.abs(gray[y * width + left + 1]! - gray[y * width + left - 1]!) >= 20) vertical++;
  }
  if (vertical < (bottom - top) * .45 || !texture(gray, width, height,
    { x: left + 2, y: top + 2, width: span - 4, height: bottom - top - 3 })) return null;
  return { x: left, y: button.y, width: span, height: button.height };
}
function viewportCandidates(frame: CapturedRegion, area: Box, check: () => void) {
  const { width, height, green, gray } = raster(frame, area, check);
  const shapes = components(green, width, height, check), found: VisualCandidate[] = [];
  const sourceBox = (box: Box): Box => {
    const x = area.x + Math.floor(box.x * area.width / width), y = area.y + Math.floor(box.y * area.height / height);
    return { x, y, width: Math.min(area.x + area.width, area.x + Math.ceil((box.x + box.width) * area.width / width)) - x,
      height: Math.min(area.y + area.height, area.y + Math.ceil((box.y + box.height) * area.height / height)) - y };
  };
  for (const shape of shapes) {
    check();
    const ratio = shape.width / shape.height, cx = shape.x + shape.width / 2, cy = shape.y + shape.height / 2;
    if (cx > .015 * width && cx < .36 * width && cy > .008 * height && cy < .25 * height
      && shape.width >= .025 * width && shape.width <= .22 * width) {
      const underline = shape.height <= Math.max(3, .012 * height) && ratio >= 4;
      const outlined = shape.height >= .018 * height && shape.height <= .09 * height && ratio >= 1.8 && ratio <= 12;
      if (underline || outlined) {
        const textHeight = Math.min(.085 * height, Math.max(.025 * height, shape.width * .38));
        const control = clip(underline ? { ...shape, y: shape.y - textHeight, height: textHeight + shape.height } : shape, width, height);
        const text = underline ? { ...control, height: Math.max(1, control.height - shape.height - 1) }
          : { x: control.x + 2, y: control.y + 2, width: control.width - 4, height: control.height - 4 };
        if (texture(gray, width, height, text)) {
          const crop = textBand(gray, width, height, text);
          found.push({ kind: 'start', viewport: area, controlBox: sourceBox(control), textCrop: sourceBox(crop), score: 2 - cy / height });
        }
      }
    }
    if (cx < .58 * width || cy < .65 * height || cy > .98 * height || shape.width < .045 * width || shape.width > .34 * width
      || shape.height < .018 * height || shape.height > .12 * height || ratio < 2 || ratio > 16) continue;
    const inset = Math.max(2, shape.height * .16);
    if (!texture(gray, width, height, { x: shape.x + inset, y: shape.y + inset, width: shape.width - 2 * inset, height: shape.height - 2 * inset })) continue;
    let control = shape;
    for (const neighbor of shapes) {
      const gap = shape.x - neighbor.x - neighbor.width;
      if (neighbor === shape || gap < 0 || gap > shape.height * .8 || neighbor.width < shape.height
        || neighbor.height < shape.height * .6 || neighbor.height > shape.height * 1.4
        || Math.abs(neighbor.y - shape.y) > shape.height * .2) continue;
      control = unionRect(control, neighbor);
    }
    const dark = adjacentDarkControl(gray, width, height, control);
    if (dark) control = unionRect(control, dark);
    // Extra crop margin searches for adjoining text; only measured edges enlarge the control box.
    const left = Math.min(shape.width * .8, width * .14), pad = Math.max(2, shape.height * .35);
    const crop = textBand(gray, width, height,
      clip({ x: control.x - left, y: control.y + 1, width: control.width + left + pad, height: control.height - 2 }, width, height));
    found.push({ kind: 'actions', viewport: area, controlBox: sourceBox(control), textCrop: sourceBox(crop), score: 1 + cy / height });
  }
  found.sort((a, b) => b.score - a.score);
  return { found: found.filter((candidate, index) => !found.slice(0, index).some(prior => sameVisualControl(prior, candidate))), pixels: width * height };
}

export function findVisualCalibrationCandidates(frame: CapturedRegion, aspectRatio: string, check: () => void = () => {}): VisualSearch {
  const areas = calibrationViewports(frame, aspectRatio).filter((area, index, all) => !all.slice(0, index).some(prior =>
    prior.x === area.x && prior.y === area.y && prior.width === area.width && prior.height === area.height)).slice(0, CALIBRATION_VISUAL_LIMITS.maxViewports);
  const all: VisualCandidate[] = [], pairs: Array<readonly [VisualCandidate, VisualCandidate]> = [];
  let scanPixels = 0, overflow = false;
  for (const area of areas) {
    check();
    const size = Math.min(1, CALIBRATION_VISUAL_LIMITS.maxSide / Math.max(area.width, area.height));
    if (scanPixels + Math.floor(area.width * size) * Math.floor(area.height * size) > CALIBRATION_VISUAL_LIMITS.maxScanPixels) break;
    const result = viewportCandidates(frame, area, check);
    scanPixels += result.pixels; all.push(...result.found);
    const starts = result.found.filter(candidate => candidate.kind === 'start').slice(0, CALIBRATION_VISUAL_LIMITS.maxCandidatesPerCorner);
    const actions = result.found.filter(candidate => candidate.kind === 'actions').slice(0, CALIBRATION_VISUAL_LIMITS.maxCandidatesPerCorner);
    if (starts.length + actions.length < result.found.length) overflow = true;
    for (const start of starts) for (const action of actions) {
      const a = start.controlBox, b = action.controlBox, ratio = a.height / b.height;
      if (b.x <= a.x + a.width || b.y <= a.y + a.height * 3 || ratio < .2 || ratio > 3) continue;
      if (!pairs.some(prior => sameVisualControl(prior[0], start) && sameVisualControl(prior[1], action))) pairs.push([start, action]);
    }
  }
  pairs.sort((a, b) => b[0].score + b[1].score - a[0].score - a[1].score);
  const candidates: VisualCandidate[] = [];
  for (const candidate of [...pairs.flat(), ...all]) {
    if (candidates.filter(prior => prior.kind === candidate.kind).length >= CALIBRATION_VISUAL_LIMITS.maxCandidatesPerCorner
      || candidates.some(prior => sameVisualControl(prior, candidate))) continue;
    candidates.push(candidate);
  }
  return { candidates, pair: !overflow && pairs.length === 1 ? pairs[0]! : null, ambiguous: overflow || pairs.length > 1, scanPixels };
}
export function visualCandidateMetadata(candidate: VisualCandidate, frame: Pick<CapturedRegion, 'width' | 'height'>): DeltaCalibrationVisualCandidate {
  const normalized = (box: Box): DeltaRoi => ({ x: box.x / frame.width, y: box.y / frame.height,
    width: box.width / frame.width, height: box.height / frame.height });
  return { kind: candidate.kind, viewport: normalized(candidate.viewport), controlBox: normalized(candidate.controlBox), textCrop: normalized(candidate.textCrop) };
}
export function visualEvidence(reason: DeltaCalibrationVisualEvidence['reason']): DeltaCalibrationVisualEvidence {
  return { candidates: [], reason, ocrCalls: 0, ocrPixels: 0, scanPixels: 0, elapsedMs: 0 };
}
