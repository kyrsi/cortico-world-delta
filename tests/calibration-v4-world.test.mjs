import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import jpeg from 'jpeg-js';
import { WorldAssembly } from 'cortico/world.ts';
import { deltaDefinition, DELTA_DEFAULTS } from '../src/index.ts';

const display = { id: 'visual-fixture', name: 'Visual fixture display', primary: true, systemNumber: 1,
  bounds: { x: -2560, y: 120, width: 2560, height: 1440 }, scaleFactor: 1, rotation: 0 };
const source = { display, topologyRevision: 'visual-fixture-topology' };
const regions = { combat: { roi: { x: .72, y: .06, width: .20, height: .10 },
  personalFeedbackRoi: { x: .40, y: .60, width: .20, height: .04 } },
loot: { itemsRoi: { x: .40, y: .70, width: .15, height: .15 }, contextRoi: { x: .40, y: .65, width: .20, height: .03 } } };
const anchors = { start: { x: 213.5 / 2560, y: 62 / 1440, width: 85 / 2560, height: 24 / 1440 },
  actions: { x: 2085 / 2560, y: 1274 / 1440, width: 220 / 2560, height: 28 / 1440 } };
const full = { x: 0, y: 0, width: 1, height: 1 };
const visual = { candidates: [
  { kind: 'start', viewport: full, controlBox: { x: .07, y: .03, width: .08, height: .04 },
    textCrop: { x: .06, y: .02, width: .1, height: .07 } },
  { kind: 'actions', viewport: full, controlBox: { x: .78, y: .84, width: .2, height: .1 },
    textCrop: { x: .76, y: .82, width: .23, height: .15 } },
], reason: 'text-unconfirmed', ocrCalls: 4, ocrPixels: 720000, scanPixels: 518400, elapsedMs: 40 };
let sequence = 0;

function capture(color) {
  const width = 64, height = 36, data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([color, 70, 30, 255], i);
  return { jpeg: jpeg.encode({ width, height, data }, 90).data,
    frame: { ...structuredClone(source), frameId: `visual-frame-${++sequence}`, capturedAt: new Date().toISOString(),
      width, height, mime: 'image/jpeg',
      transform: { originX: display.bounds.x, originY: display.bounds.y, scaleX: width / display.bounds.width, scaleY: height / display.bounds.height } } };
}

function deferred() {
  let resolvePromise;
  const promise = new Promise(resolve => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

async function fixture(t, { hotkey = false } = {}) {
  const prefix = join(resolve(tmpdir()), 'delta-calibration-v4-world-');
  const directory = await mkdtemp(prefix), configPath = join(directory, 'config.json');
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = true; cfg.calibrationHotkeyEnabled = hotkey; cfg.gameAspectRatio = '16:9';
  cfg.detection = { ...cfg.detection, enabled: true, language: 'zh-CN', nickname: 'FixturePlayer' };
  cfg.loot = { ...cfg.loot, enabled: true, language: 'zh-CN' };
  const config = { language: 'en', model: 'fixture-model', worlds: { delta: cfg } };
  await writeFile(configPath, JSON.stringify(config));
  let currentCapture = capture(40), resultFields = { status: 'ready' }, pressHotkey;
  const calls = [], queued = [], gates = [];
  const operation = async (request, signal) => {
    const image = currentCapture;
    calls.push(request.kind);
    const result = request.kind === 'calibration-source'
      ? { status: 'source', source: { display: image.frame.display, topologyRevision: image.frame.topologyRevision } }
      : request.kind === 'calibration-preview' ? { status: 'manual-preview', capture: image }
      : { ...structuredClone(resultFields), capture: image };
    const index = queued.findIndex(gate => gate.kind === request.kind);
    if (index !== -1) {
      const gate = queued.splice(index, 1)[0];
      gate.entered.resolve({ signal, result });
      await gate.release.promise;
    }
    return result;
  };
  const assembly = new WorldAssembly({ rootDir: directory, dataDir: directory, config }, [deltaDefinition({
    ...(hotkey && { binding: { version: 1, snapshot: () => ({ revision: 'visual-fixture-binding', displayId: display.id,
      viewEnabled: true, observationEnabled: true, viewPermitted: true, corePaused: false, outputAvailable: true }),
    calibrationHotkey: { register(onPress, onStatus) { pressHotkey = onPress; onStatus('registered'); return () => { pressHotkey = null; }; } } } }),
    standalone: { frameSourceModule: new URL('./fixtures/dual-display-source.mjs', import.meta.url).href, listDisplays: async () => [display] },
    calibrationOperation: operation,
  })], ['delta']);
  const world = assembly.slot('delta').instance;
  t.after(async () => {
    for (const gate of gates) gate.release.resolve();
    await world.stop();
    const checked = resolve(directory);
    assert.ok(checked.startsWith(prefix) && !checked.slice(prefix.length).includes(sep));
    await rm(checked, { recursive: true, force: true });
  });
  await world.start({ modelFacts: { accepts: () => true }, log: { warn() {}, child() { return this; } } });
  const call = (method, ...args) => world.webUi('en').invoke('observer', method, args);
  if (!hotkey) await call('grantStandalone', display.id);
  return {
    world, call, calls, get capture() { return currentCapture; },
    readText: () => readFile(configPath, 'utf8'),
    use(result, image = capture(180)) { resultFields = result; currentCapture = image; return image; },
    async seed() { resultFields = { status: 'ready' }; assert.equal((await call('calibrationSuggest')).status, 'ready'); },
    hold(kind) {
      const gate = { kind, entered: deferred(), release: deferred() }; queued.push(gate); gates.push(gate);
      return { entered: gate.entered.promise, release: () => gate.release.resolve() };
    },
    press() { assert.equal(typeof pressHotkey, 'function'); pressHotkey(); },
  };
}

async function binary(p, method, ...args) {
  const response = await p.call(method, ...args);
  assert.equal(response.$binary.mime, 'image/jpeg');
  return Buffer.from(response.$binary.base64, 'base64');
}

async function saved(p) {
  const result = {};
  for (const channel of ['combat', 'loot']) {
    const image = p.world.state().savedCalibration[channel].image;
    result[channel] = { image, bytes: image ? await binary(p, 'calibrationSavedImage', channel, image.id) : null };
  }
  return result;
}

test('V4 candidate metadata and original JPEG reach the panel without regions or automatic persistence', async t => {
  const p = await fixture(t), original = await p.readText();
  const image = p.use({ status: 'visual-candidate', visual });
  const result = await p.call('calibrationSuggest');
  assert.equal(result.status, 'visual-candidate');
  assert.deepEqual(result.visual, visual);
  assert.deepEqual(result.frame, image.frame);
  assert.ok(Number.isFinite(Date.parse(result.expiresAt)));
  assert.equal(Object.hasOwn(result, 'combat'), false); assert.equal(Object.hasOwn(result, 'loot'), false);
  assert.deepEqual(await binary(p, 'detectionPreviewImage', result.frame.frameId), image.jpeg);
  await assert.rejects(p.call('calibrationApply', { frameId: result.frame.frameId, ...regions }));
  assert.equal(await p.readText(), original);
  assert.deepEqual(p.calls, ['calibration-suggest'], 'A candidate preview must not capture again or enter the automatic save source check');
  assert.equal(p.world.state().savedCalibration.combat.image, null);
  assert.equal(p.world.state().savedCalibration.loot.image, null);
});

test('V4 candidates preserve both previously saved calibrations and their original image records', async t => {
  const p = await fixture(t); await p.seed();
  const original = await p.readText(), previous = await saved(p);
  const image = p.use({ status: 'visual-candidate', visual });
  const result = await p.call('calibrationSuggest');
  assert.equal(result.status, 'visual-candidate');
  assert.deepEqual(result.visual, visual);
  await assert.rejects(p.call('calibrationApply', { frameId: image.frame.frameId }));
  assert.equal(await p.readText(), original);
  assert.deepEqual(await saved(p), previous);
});

for (const channel of ['combat', 'loot']) test(`V4 candidate manual ${channel} calibration uses the same frame and saves only after an explicit adjustment`, async t => {
  const p = await fixture(t), original = await p.readText();
  const image = p.use({ status: 'visual-candidate', visual });
  const result = await p.call('calibrationSuggest');
  p.use({ status: 'ready' }, capture(230));
  const frame = await p.call('detectionPreview', result.frame.frameId);
  assert.deepEqual(frame, image.frame);
  assert.deepEqual(await binary(p, 'detectionPreviewImage', frame.frameId), image.jpeg);
  assert.equal(p.calls.includes('calibration-preview'), false, 'The manual handoff must reuse the candidate frame without capturing a newer screen');
  assert.equal(await p.readText(), original);
  if (channel === 'combat') await p.call('detectionCalibrate', frame.frameId, regions.combat.roi, regions.combat.personalFeedbackRoi);
  else await p.call('lootCalibrate', frame.frameId, regions.loot.itemsRoi, regions.loot.contextRoi);
  const stored = await saved(p), cfg = JSON.parse(await p.readText()).worlds.delta;
  assert.deepEqual(stored[channel].image.frame, image.frame);
  assert.deepEqual(stored[channel].bytes, image.jpeg);
  assert.equal(stored[channel === 'combat' ? 'loot' : 'combat'].image, null);
  assert.deepEqual(channel === 'combat' ? cfg.detection.calibration.roi : cfg.loot.calibration.itemsRoi,
    channel === 'combat' ? regions.combat.roi : regions.loot.itemsRoi);
});

test('V4 confirmed text saves through the existing source check and carries the assisted result', async t => {
  const p = await fixture(t);
  const confirmed = { ...visual, reason: null }, image = p.use({ status: 'ready', anchors, assisted: 'visual', visual: confirmed });
  const result = await p.call('calibrationSuggest');
  assert.equal(result.status, 'ready'); assert.equal(result.assisted, 'visual');
  assert.deepEqual(result.visual, confirmed); assert.deepEqual(result.anchors, anchors);
  assert.ok(result.combat?.roi && result.loot?.itemsRoi && result.loot?.contextRoi);
  assert.deepEqual(p.calls, ['calibration-suggest', 'calibration-source']);
  const stored = await saved(p);
  for (const channel of ['combat', 'loot']) {
    assert.deepEqual(stored[channel].image.frame, image.frame);
    assert.deepEqual(stored[channel].bytes, image.jpeg);
  }
});

for (const outcome of ['visual-candidate', 'ready']) test(`V4 cancellation rejects a late ${outcome} reply without reviving preview or saved regions`, async t => {
  const p = await fixture(t); await p.seed();
  const original = await p.readText(), previous = await saved(p);
  const image = p.use({ status: outcome, visual, ...(outcome === 'ready' && { anchors, assisted: 'visual' }) });
  const gate = p.hold('calibration-suggest'), id = await p.call('calibrationBegin');
  const pending = p.call('calibrationSuggest', id), entered = await gate.entered;
  await p.call('calibrationDismiss', id);
  assert.equal(entered.signal.aborted, true);
  gate.release();
  assert.equal((await pending).status, 'capture-unavailable');
  await assert.rejects(p.call('detectionPreviewImage', image.frame.frameId));
  assert.equal(await p.readText(), original); assert.deepEqual(await saved(p), previous);
  assert.equal(p.world.state().standaloneGranted, true);
});

test('V4 source changes reject confirmed text before it can replace saved areas or screenshots', async t => {
  const p = await fixture(t); await p.seed();
  const original = await p.readText(), previous = await saved(p);
  p.use({ status: 'ready', anchors, assisted: 'visual', visual: { ...visual, reason: null } });
  const gate = p.hold('calibration-suggest'), pending = p.call('calibrationSuggest');
  await gate.entered;
  const changed = capture(250); changed.frame.topologyRevision = 'changed-after-visual-recognition';
  p.use({ status: 'ready' }, changed); gate.release();
  assert.equal((await pending).status, 'save-failed');
  assert.equal(await p.readText(), original); assert.deepEqual(await saved(p), previous);
});

test('V4 candidates reached through the hotkey remain previews when no panel is open', async t => {
  const p = await fixture(t, { hotkey: true }), original = await p.readText();
  const image = p.use({ status: 'visual-candidate', visual }); p.press();
  const deadline = Date.now() + 2000;
  while (p.world.state().calibrationHotkey.attempt?.result.status === 'capturing' && Date.now() < deadline) await delay(5);
  const attempt = p.world.state().calibrationHotkey.attempt;
  assert.equal(attempt?.result.status, 'visual-candidate');
  assert.deepEqual(attempt.result.visual, visual);
  assert.equal(await p.readText(), original);
  assert.equal(p.world.state().savedCalibration.combat.image, null);
  await p.call('calibrationDismiss', attempt.id);
  await assert.rejects(p.call('detectionPreviewImage', image.frame.frameId));
  assert.equal(await p.readText(), original);
});

for (const [status, reason] of [['scene-unrecognized', 'excluded-scene'], ['visual-candidate', 'ambiguous']])
test(`V4 ${reason} evidence cannot save over existing calibration`, async t => {
  const p = await fixture(t); await p.seed();
  const original = await p.readText(), previous = await saved(p);
  const diagnostic = { ...visual, reason };
  const image = p.use({ status, visual: diagnostic });
  const result = await p.call('calibrationSuggest');
  assert.equal(result.status, status);
  assert.deepEqual(result.visual, diagnostic);
  assert.equal(Object.hasOwn(result, 'combat'), false); assert.equal(Object.hasOwn(result, 'loot'), false);
  await assert.rejects(p.call('calibrationApply', { frameId: image.frame.frameId, ...regions }));
  assert.equal(await p.readText(), original); assert.deepEqual(await saved(p), previous);
});

test('V4 revoked screen access rejects a late candidate and makes its image unreadable', async t => {
  const p = await fixture(t); await p.seed();
  const original = await p.readText(), previous = await saved(p);
  const image = p.use({ status: 'visual-candidate', visual });
  const gate = p.hold('calibration-suggest'), pending = p.call('calibrationSuggest');
  const entered = await gate.entered;
  await p.call('stop'); assert.equal(entered.signal.aborted, true); gate.release();
  assert.equal((await pending).status, 'capture-unavailable');
  await assert.rejects(p.call('detectionPreviewImage', image.frame.frameId));
  assert.equal(p.world.state().standaloneGranted, false);
  assert.equal(await p.readText(), original); assert.deepEqual(await saved(p), previous);
});

test('V4 hotkey dismissal rejects the pending candidate even if recognition returns after dismissal', async t => {
  const p = await fixture(t, { hotkey: true }), original = await p.readText();
  const image = p.use({ status: 'visual-candidate', visual });
  const gate = p.hold('calibration-suggest'); p.press();
  const entered = await gate.entered, attempt = p.world.state().calibrationHotkey.attempt;
  assert.equal(attempt?.result.status, 'capturing');
  await p.call('calibrationDismiss', attempt.id);
  assert.equal(entered.signal.aborted, true); gate.release();
  await delay(10);
  assert.equal(p.world.state().calibrationHotkey.attempt, null);
  await assert.rejects(p.call('detectionPreviewImage', image.frame.frameId));
  assert.equal(await p.readText(), original);
});
