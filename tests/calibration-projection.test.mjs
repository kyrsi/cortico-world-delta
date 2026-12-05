import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import jpeg from 'jpeg-js';
import { WorldAssembly } from 'cortico/world.ts';
import { calibrationRegions } from '../src/calibration.ts';
import { PREPARATION_REFERENCE_REGIONS as preset } from '../src/calibration-preset.ts';
import { deltaDefinition, DELTA_DEFAULTS } from '../src/index.ts';

const display = { id: 'projection-fixture', name: 'Projection fixture', primary: true, systemNumber: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, rotation: 0 };
const source = { display, topologyRevision: 'projection-fixture' };
const drift = preset.combat.roi.width * (1 - 0.9435);

// Synthetic OCR ink boxes, transformed from the preparation reference labels.
function anchors({ x = 0, y = 0, sx = 1, sy = 1, actionWidth = 300 } = {}) {
  const box = (cx, cy, width, height) => ({ x: x + (cx - width / 2) / 2560 * sx,
    y: y + (cy - height / 2) / 1440 * sy, width: width / 2560 * sx, height: height / 1440 * sy });
  return { start: box(256, 74, 85, 24), actions: box(2195, 1288, actionWidth, 24) };
}
const regions = (measured, combat = null, loot = null, screen = source) => calibrationRegions(screen, '16:9', combat, loot, measured);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
const rectangles = value => [value.combat.roi, value.combat.personalFeedbackRoi, value.loot.itemsRoi, value.loot.contextRoi];

test('a small viewport drift recovers the 94.35% combat region without cutting any projected region', () => {
  const value = regions(anchors({ x: drift }));
  assert.ok(value);
  assert.deepEqual(value.sources, { combat: 'estimated', loot: 'estimated' });
  close(value.combat.roi.x + value.combat.roi.width, 1);
  for (const roi of rectangles(value)) {
    assert.ok(roi.x >= 0 && roi.y >= 0 && roi.x + roi.width <= 1 && roi.y + roi.height <= 1);
  }
  close(value.combat.roi.width / value.loot.itemsRoi.width, preset.combat.roi.width / preset.loot.itemsRoi.width);
  close(value.combat.roi.height, preset.combat.roi.height);
});

test('an already accepted 95.1% projection keeps its existing clipped result', () => {
  const x = preset.combat.roi.width * (1 - 0.951), value = regions(anchors({ x }));
  assert.ok(value);
  close(value.combat.roi.x, preset.combat.roi.x + x);
  close(value.combat.roi.width, preset.combat.roi.width * 0.951);
  close(value.loot.itemsRoi.x, preset.loot.itemsRoi.x + x);
});

test('horizontal correction retains the valid vertical mapping from a preparation-image OCR replay', () => {
  const measured = {
    start: { x: 0.08333333333333333, y: 0.03333333333333333, width: 0.03333333333333334, height: 0.014814814814814815 },
    actions: { x: 0.8338541666666667, y: 0.8416666666666667, width: 0.07395833333333335, height: 0.03240740740740744 },
  };
  const value = regions(measured);
  assert.ok(value);
  const startY = measured.start.y + measured.start.height / 2, endY = measured.actions.y + measured.actions.height / 2;
  const sy = (endY - startY) / ((1288 - 74) / 1440), offsetY = startY - 74 / 1440 * sy;
  for (const [i, roi] of rectangles(value).entries()) {
    const original = rectangles(preset)[i];
    close(roi.y, offsetY + original.y * sy);
    close(roi.height, original.height * sy);
  }
  close(value.combat.roi.x + value.combat.roi.width, 1);
});

test('the correction accepts drift below the edge limit and rejects drift above it', () => {
  assert.ok(regions(anchors({ x: .0199 })));
  assert.equal(regions(anchors({ x: .0201 })), null);
});

test('a contained viewport preserves its padding and scale', () => {
  const value = regions(anchors({ x: .1, y: .1, sx: .8, sy: .8 }));
  assert.ok(value);
  for (const [i, roi] of rectangles(value).entries()) {
    const original = rectangles(preset)[i];
    close(roi.x, .1 + original.x * .8); close(roi.y, .1 + original.y * .8);
    close(roi.width, original.width * .8); close(roi.height, original.height * .8);
  }
});

for (const [name, transform] of [
  ['large right overflow', { x: .04 }],
  ['large bottom overflow', { y: .14 }],
  ['large overflow on both horizontal edges', { x: -.05, sx: 1.1 }],
  ['small drift that moves a reference center outside its measured label', { x: drift, actionWidth: 20 }],
]) {
  test(`declines ${name}`, () => assert.equal(regions(anchors(transform)), null));
}

test('invalid ink dimensions and pixel-budget overflow are still rejected', () => {
  const measured = anchors({ x: drift });
  assert.equal(regions({ ...measured, start: { ...measured.start, width: measured.start.width / 10 } }), null);
  const large = { ...source, display: { ...display, bounds: { ...display.bounds, width: 7680, height: 4320 } } };
  assert.equal(regions(measured, null, null, large), null);
});

test('valid saved regions take precedence and mismatched saved sources are not reused', () => {
  const combat = { ...source, gameAspectRatio: '16:9', ...structuredClone(preset.combat) };
  const loot = { ...source, gameAspectRatio: '16:9', ...structuredClone(preset.loot) };
  const value = regions(anchors({ x: .04 }), combat, loot);
  assert.deepEqual(value, { ...structuredClone(preset), sources: { combat: 'saved', loot: 'saved' } });
  assert.equal(regions(anchors({ x: .04 }), { ...combat, topologyRevision: 'old' }, { ...loot, topologyRevision: 'old' }), null);
  assert.equal(regions(anchors({ x: .04 }), { ...combat, gameAspectRatio: '16:10' }, { ...loot, gameAspectRatio: '16:10' }), null);
});

async function worldFixture(t, measured, withOld = false) {
  const directory = await mkdtemp(join(tmpdir(), 'delta-projection-'));
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = cfg.detection.enabled = cfg.loot.enabled = true;
  cfg.detection.language = cfg.loot.language = 'zh-CN';
  cfg.gameAspectRatio = '16:9';
  if (withOld) {
    cfg.detection.calibration = { ...source, topologyRevision: 'old', gameAspectRatio: '16:9', ...structuredClone(preset.combat) };
    cfg.loot.calibration = { ...source, topologyRevision: 'old', gameAspectRatio: '16:9', ...structuredClone(preset.loot) };
  }
  const path = join(directory, 'config.json'), config = { worlds: { delta: cfg } };
  await writeFile(path, JSON.stringify(config));
  const before = structuredClone(cfg);
  const frame = { ...source, frameId: 'projection-frame', capturedAt: new Date().toISOString(), mime: 'image/jpeg', width: 64, height: 36,
    transform: { originX: 0, originY: 0, scaleX: 64 / display.bounds.width, scaleY: 36 / display.bounds.height } };
  const capture = { frame, jpeg: jpeg.encode({ width: 64, height: 36, data: Buffer.alloc(64 * 36 * 4, 200) }).data };
  const assembly = new WorldAssembly({ rootDir: directory, dataDir: directory, config }, [deltaDefinition({
    binding: { version: 1, snapshot: () => ({ revision: 'projection-fixture', displayId: display.id, viewEnabled: true,
      observationEnabled: true, viewPermitted: true, corePaused: false, outputAvailable: true }) },
    calibrationOperation: async ({ kind }) => kind === 'calibration-source' ? { status: 'source', source } : { status: 'ready', capture, anchors: measured },
  })], ['delta']);
  const world = assembly.slot('delta').instance;
  await world.start({ modelFacts: { accepts: () => true }, log: { warn() {}, child() { return this; } } });
  t.after(async () => { await world.stop(); await rm(directory, { recursive: true, force: true }); });
  return { before, world, read: async () => JSON.parse(await readFile(path, 'utf8')).worlds.delta };
}

test('the panel calibration request saves corrected regions in the deployment config', async t => {
  const p = await worldFixture(t, anchors({ x: drift }));
  const result = await p.world.webUi('en').invoke('observer', 'calibrationSuggest', []);
  assert.equal(result.status, 'ready');
  const saved = await p.read();
  assert.deepEqual(saved.detection.calibration.roi, result.combat.roi);
  assert.deepEqual(saved.loot.calibration.itemsRoi, result.loot.itemsRoi);
  close(saved.detection.calibration.roi.x + saved.detection.calibration.roi.width, 1);
});

test('a rejected projection leaves previous calibration unchanged on disk', async t => {
  const p = await worldFixture(t, anchors({ x: .04 }), true);
  const result = await p.world.webUi('en').invoke('observer', 'calibrationSuggest', []);
  assert.equal(result.status, 'preparation-only');
  const saved = await p.read();
  assert.deepEqual(saved.detection.calibration, p.before.detection.calibration);
  assert.deepEqual(saved.loot.calibration, p.before.loot.calibration);
});
