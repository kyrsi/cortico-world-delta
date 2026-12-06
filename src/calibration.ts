import type { CuaFrame } from 'cortico-world-desktop-pet';
import { calibrationFitsBudget } from './detector.ts';
import { lootCalibrationFitsBudget } from './loot-detector.ts';
import { DEFAULT_GAME_ASPECT_RATIO, sameDeltaDisplay, type DeltaCalibration, type DeltaCalibrationRegions, type DeltaGameAspectRatio, type DeltaLootCalibration, type DeltaPreparationAnchors, type DeltaPreparationRegionSource, type DeltaRoi } from './protocol.ts';
import { PREPARATION_REFERENCE_REGIONS as PRESET } from './calibration-preset.ts';

const WIDTH = 2560;
const HEIGHT = 1440;
const MAX_VIEWPORT_EDGE_DRIFT = 0.02;
const normalized = (x: number, y: number, width: number, height: number) => ({
  x: x / WIDTH, y: y / HEIGHT, width: width / WIDTH, height: height / HEIGHT,
});

export const PREPARATION_ROIS = {
  start: normalized(165, 45, 180, 55),
  actions: normalized(1940, 1255, 510, 65),
};
export const SOLO_PREPARATION_MODE_ROI = normalized(2285, 1075, 155, 43);
export const CALIBRATION_SOURCE_PROBE = { x: 0, y: 0, width: 0.000001, height: 0.000001 };
export const CALIBRATION_PREVIEW_MS = 60_000;
export type CalibrationSource = Pick<CuaFrame, 'display' | 'topologyRevision'>;

export function supportsPreparation(source: CalibrationSource): boolean {
  return source.display.bounds.width === WIDTH && source.display.bounds.height === HEIGHT;
}

export function sameCalibrationSource(a: CalibrationSource, b: CalibrationSource): boolean {
  return a.topologyRevision === b.topologyRevision && sameDeltaDisplay(a.display, b.display);
}

const center = (roi: DeltaRoi) => ({ x: roi.x + roi.width / 2, y: roi.y + roi.height / 2 });
const contains = (bounds: DeltaRoi, { x, y }: { x: number; y: number }) =>
  x >= bounds.x && x <= bounds.x + bounds.width && y >= bounds.y && y <= bounds.y + bounds.height;
const containsCenter = (bounds: DeltaRoi, box: DeltaRoi) => contains(bounds, center(box));

function projectAxis(position: number, length: number, offset: number, scale: number) {
  const start = offset + position * scale, size = length * scale;
  const visibleStart = Math.max(0, start), visibleSize = Math.min(1, start + size) - visibleStart;
  return size > 0 && visibleSize >= size * 0.95 ? { position: visibleStart, length: visibleSize } : null;
}

function projectRegions(viewport: DeltaRoi): DeltaCalibrationRegions | null {
  function project(roi: DeltaRoi): DeltaRoi | null {
    const x = projectAxis(roi.x, roi.width, viewport.x, viewport.width);
    const y = projectAxis(roi.y, roi.height, viewport.y, viewport.height);
    return x && y ? { x: x.position, y: y.position, width: x.length, height: y.length } : null;
  }
  const roi = project(PRESET.combat.roi), personalFeedbackRoi = project(PRESET.combat.personalFeedbackRoi!);
  const itemsRoi = project(PRESET.loot.itemsRoi), contextRoi = project(PRESET.loot.contextRoi);
  return roi && personalFeedbackRoi && itemsRoi && contextRoi ? { combat: { roi, personalFeedbackRoi }, loot: { itemsRoi, contextRoi } } : null;
}

function projectedRegions(anchors: DeltaPreparationAnchors): DeltaCalibrationRegions | null {
  // Centers of the visible labels in the reference 2560 × 1440 preparation frames.
  const start = center(anchors.start), end = center(anchors.actions);
  const scaleX = (end.x - start.x) / ((2195 - 256) / WIDTH);
  const scaleY = (end.y - start.y) / ((1288 - 74) / HEIGHT);
  // Compare the inferred layout scale with independent ink dimensions from the same start label.
  function fitsInk(width: number, height: number) {
    const widthRatio = anchors.start.width / (85 / WIDTH * width);
    const heightRatio = anchors.start.height / (24 / HEIGHT * height);
    return widthRatio >= 0.4 && widthRatio <= 2.5 && heightRatio >= 0.4 && heightRatio <= 2.5;
  }
  if (!fitsInk(scaleX, scaleY)) return null;
  const offsetX = start.x - (256 / WIDTH) * scaleX, offsetY = start.y - (74 / HEIGHT) * scaleY;
  const viewport = { x: offsetX, y: offsetY, width: scaleX, height: scaleY };
  const original = projectRegions(viewport);
  if (original) return original;

  // Bounded fallback for OCR ink drift: fit only axes that reject a region, retaining valid padding.
  const rois = [PRESET.combat.roi, PRESET.combat.personalFeedbackRoi!, PRESET.loot.itemsRoi, PRESET.loot.contextRoi];
  for (const [position, length] of [['x', 'width'], ['y', 'height']] as const) {
    if (rois.every(roi => projectAxis(roi[position], roi[length], viewport[position], viewport[length]))) continue;
    const left = viewport[position], right = left + viewport[length];
    const fittedLeft = Math.max(0, left), fittedRight = Math.min(1, right);
    if (Math.max(fittedLeft - left, right - fittedRight) > MAX_VIEWPORT_EDGE_DRIFT || fittedRight <= fittedLeft) return null;
    viewport[position] = fittedLeft;
    viewport[length] = fittedRight - fittedLeft;
  }
  const referencePoint = (x: number, y: number) => ({ x: viewport.x + x / WIDTH * viewport.width, y: viewport.y + y / HEIGHT * viewport.height });
  if (!fitsInk(viewport.width, viewport.height) || !contains(anchors.start, referencePoint(256, 74)) || !contains(anchors.actions, referencePoint(2195, 1288))) return null;
  return projectRegions(viewport);
}

export function calibrationRegions(source: CalibrationSource, aspectRatio: DeltaGameAspectRatio, combat: DeltaCalibration | null, loot: DeltaLootCalibration | null, anchors?: DeltaPreparationAnchors) {
  let savedCombat: DeltaCalibrationRegions['combat'] | null = null;
  if (combat && sameCalibrationSource(source, combat) && (combat.gameAspectRatio ?? DEFAULT_GAME_ASPECT_RATIO) === aspectRatio && calibrationFitsBudget(combat))
    savedCombat = { roi: combat.roi, personalFeedbackRoi: combat.personalFeedbackRoi ?? null };
  const savedLoot = loot && sameCalibrationSource(source, loot) && (loot.gameAspectRatio ?? DEFAULT_GAME_ASPECT_RATIO) === aspectRatio && lootCalibrationFitsBudget(loot)
    ? { itemsRoi: loot.itemsRoi, contextRoi: loot.contextRoi } : null;
  const native = supportsPreparation(source) && (!anchors || (containsCenter(PREPARATION_ROIS.start, anchors.start) && containsCenter(PREPARATION_ROIS.actions, anchors.actions)));
  const projection = native ? PRESET : anchors && projectedRegions(anchors);
  const combatRegion = savedCombat ?? projection?.combat, lootRegion = savedLoot ?? projection?.loot;
  if (!combatRegion || !lootRegion || !calibrationFitsBudget({ ...source, ...combatRegion }) || !lootCalibrationFitsBudget({ ...source, ...lootRegion })) return null;
  const fallback: DeltaPreparationRegionSource = native ? 'preset' : 'estimated';
  return { combat: combatRegion, loot: lootRegion, sources: { combat: savedCombat ? 'saved' as const : fallback, loot: savedLoot ? 'saved' as const : fallback } };
}
