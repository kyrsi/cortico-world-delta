import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import jpeg from 'jpeg-js';
import { WorldAssembly } from 'cortico/world.ts';
import { deltaDefinition, DELTA_DEFAULTS } from '../src/index.ts';

const display = { id: 'record-fixture', name: 'Record fixture display', primary: true, systemNumber: 1,
  bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1, rotation: 0 };
const source = { display, topologyRevision: 'record-fixture-topology' };
const otherDisplay = { ...structuredClone(display), id: 'another-fixture-display', name: 'Another fixture display', primary: false, systemNumber: 2 };
const channels = ['combat', 'loot'];
const manualCombat = { roi: { x: .72, y: .06, width: .20, height: .10 },
  personalFeedbackRoi: { x: .40, y: .60, width: .20, height: .04 } };
const manualLoot = { itemsRoi: { x: .40, y: .70, width: .15, height: .15 },
  contextRoi: { x: .40, y: .65, width: .20, height: .03 } };
let frameSequence = 0;

function capture(color) {
  const width = 64, height = 36, data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    data[offset] = color; data[offset + 1] = x * 3; data[offset + 2] = y * 5; data[offset + 3] = 255;
  }
  return {
    jpeg: jpeg.encode({ width, height, data }, 90).data,
    frame: { ...structuredClone(source), frameId: `record-frame-${++frameSequence}`, capturedAt: new Date().toISOString(),
      mime: 'image/jpeg', width, height,
      transform: { originX: 0, originY: 0, scaleX: width / display.bounds.width, scaleY: height / display.bounds.height } },
  };
}

function deferred() {
  let resolvePromise;
  const promise = new Promise(resolve => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

async function fixture(t, configure = () => {}, { hotkey = false } = {}) {
  const prefix = join(resolve(tmpdir()), 'delta-calibration-records-');
  const directory = await mkdtemp(prefix), configPath = join(directory, 'config.json');
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = true; cfg.calibrationHotkeyEnabled = hotkey; cfg.gameAspectRatio = '16:9';
  cfg.detection = { ...cfg.detection, enabled: true, language: 'zh-CN', nickname: 'FixturePlayer' };
  cfg.loot = { ...cfg.loot, enabled: true, language: 'zh-CN', sensitivity: 'sensitive' };
  cfg.speech = { ...cfg.speech, probability: .25, cooldownMs: 12345 };
  configure(cfg);
  const config = { language: 'zh', model: 'fixture-model', models: { 'fixture-model': { provider: 'fixture-provider', model: 'fixture-model' } },
    worlds: { delta: cfg, unrelated: { enabled: true, value: 'preserve-me' } } };
  await writeFile(configPath, JSON.stringify(config));
  const gates = [], queued = [];
  let world, pressHotkey, currentCapture = capture(40), suggestionStatus = 'ready';
  const operation = async (request, signal) => {
    const selected = currentCapture;
    let result;
    if (request.kind === 'calibration-source') result = { status: 'source', source: { display: selected.frame.display, topologyRevision: selected.frame.topologyRevision } };
    else if (request.kind === 'calibration-preview') result = { status: 'manual-preview', capture: selected };
    else {
      assert.equal(request.kind, 'calibration-suggest');
      result = { status: suggestionStatus, capture: selected, ...(suggestionStatus === 'inventory-ready' && { loot: structuredClone(manualLoot) }) };
    }
    const index = queued.findIndex(gate => gate.kind === request.kind);
    if (index >= 0) {
      const gate = queued.splice(index, 1)[0];
      gate.entered.resolve({ signal, result });
      await gate.release.promise;
    }
    return result;
  };
  async function boot() {
    const loaded = JSON.parse(await readFile(configPath, 'utf8'));
    const assembly = new WorldAssembly({ rootDir: directory, dataDir: directory, config: loaded }, [deltaDefinition({
      ...(hotkey && { binding: { version: 1,
        snapshot: () => ({ revision: 'record-fixture-binding', displayId: display.id, viewEnabled: true,
          observationEnabled: true, viewPermitted: true, corePaused: false, outputAvailable: true }),
        calibrationHotkey: { register(onPress, onStatus) { pressHotkey = onPress; onStatus('registered'); return () => { pressHotkey = undefined; }; } },
      } }),
      standalone: { frameSourceModule: new URL('./fixtures/dual-display-source.mjs', import.meta.url).href, listDisplays: async () => [display, otherDisplay] },
      calibrationOperation: operation,
    })], ['delta']);
    world = assembly.slot('delta').instance;
    await world.start({ modelFacts: { accepts: () => true }, log: { warn() {}, child() { return this; } } });
  }
  const call = (method, ...args) => world.webUi('en').invoke('observer', method, args);
  const authorize = () => hotkey ? Promise.resolve() : call('prepareCalibration', display.id);
  const read = async () => JSON.parse(await readFile(configPath, 'utf8'));
  await boot();
  t.after(async () => {
    for (const gate of gates) gate.release.resolve();
    await world.stop();
    const checked = resolve(directory);
    assert.ok(checked.startsWith(prefix) && !checked.slice(prefix.length).includes(sep));
    await rm(checked, { recursive: true, force: true });
  });
  return {
    call, read, directory, get world() { return world; }, get capture() { return currentCapture; },
    useCapture(value, status = 'ready') { currentCapture = value; suggestionStatus = status; },
    authorize,
    pressHotkey() { assert.equal(typeof pressHotkey, 'function'); pressHotkey(); },
    async save() { await authorize(); return call('calibrationSuggest'); },
    async reboot(change) {
      await world.stop();
      if (change) { const config = await read(); change(config); await writeFile(configPath, JSON.stringify(config)); }
      await boot();
    },
    hold(kind) {
      const gate = { kind, entered: deferred(), release: deferred() };
      gates.push(gate); queued.push(gate);
      return { entered: gate.entered.promise, release: () => gate.release.resolve() };
    },
  };
}

function records(p) {
  const value = p.world.state().savedCalibration;
  assert.ok(value, 'World state must expose saved calibration independently of transient previews');
  return value;
}

async function image(p, channel, metadata) {
  assert.ok(metadata?.id, `${channel} must have saved-image metadata`);
  const result = await p.call('calibrationSavedImage', channel, metadata.id);
  assert.equal(result.$binary.mime, 'image/jpeg');
  return Buffer.from(result.$binary.base64, 'base64');
}

async function expectCapture(p, channel, expected) {
  const metadata = records(p)[channel].image;
  assert.deepEqual(metadata?.frame, expected.frame);
  assert.ok(Number.isFinite(Date.parse(metadata.savedAt)));
  assert.deepEqual(await image(p, channel, metadata), expected.jpeg);
  return metadata;
}

test('automatic calibration pictures survive a new World with identical JPEG bytes and metadata', async t => {
  const p = await fixture(t), original = p.capture;
  assert.equal((await p.save()).status, 'ready');
  const before = records(p);
  for (const channel of channels) await expectCapture(p, channel, original);
  await p.reboot();
  for (const channel of channels) {
    assert.equal(records(p)[channel].status, 'pending');
    assert.deepEqual(records(p)[channel].image, before[channel].image);
    assert.deepEqual(await image(p, channel, before[channel].image), original.jpeg);
  }
});

test('inventory calibration replaces only the loot picture and rejects its previous image id', async t => {
  const p = await fixture(t), original = p.capture;
  await p.save();
  const before = records(p), next = capture(180);
  p.useCapture(next, 'inventory-ready');
  assert.equal((await p.save()).status, 'inventory-ready');
  assert.deepEqual(records(p).combat.image, before.combat.image);
  assert.deepEqual(await image(p, 'combat', before.combat.image), original.jpeg);
  await expectCapture(p, 'loot', next);
  await assert.rejects(p.call('calibrationSavedImage', 'loot', before.loot.image.id));
});

test('reusing saved regions retains their original picture rather than the latest preparation screenshot', async t => {
  const p = await fixture(t), original = p.capture;
  await p.save();
  const before = records(p);
  p.useCapture(capture(200));
  const suggestion = await p.save();
  assert.deepEqual(suggestion.sources, { combat: 'saved', loot: 'saved' });
  for (const channel of channels) {
    assert.deepEqual(records(p)[channel].image, before[channel].image);
    assert.deepEqual(await image(p, channel, before[channel].image), original.jpeg);
  }
});

test('reusing legacy regions without a picture does not label the latest screenshot as their original', async t => {
  const p = await fixture(t, cfg => {
    const savedSource = { ...structuredClone(source), gameAspectRatio: cfg.gameAspectRatio };
    cfg.detection.calibration = { ...structuredClone(savedSource), ...structuredClone(manualCombat) };
    cfg.loot.calibration = { ...structuredClone(savedSource), ...structuredClone(manualLoot) };
  });
  const suggestion = await p.save();
  assert.deepEqual(suggestion.sources, { combat: 'saved', loot: 'saved' });
  for (const channel of channels) assert.equal(records(p)[channel].image, null);
});

test('manual combat and loot saves each retain the screenshot used by that channel', async t => {
  const p = await fixture(t);
  await p.authorize();
  const combatCapture = p.capture;
  const combatFrame = await p.call('detectionPreview');
  await p.call('detectionCalibrate', combatFrame.frameId, manualCombat.roi, manualCombat.personalFeedbackRoi);
  const combatImage = await expectCapture(p, 'combat', combatCapture);
  assert.equal(records(p).loot.status, 'missing');
  const lootCapture = capture(170);
  p.useCapture(lootCapture);
  const lootFrame = await p.call('detectionPreview');
  await p.call('lootCalibrate', lootFrame.frameId, manualLoot.itemsRoi, manualLoot.contextRoi);
  await expectCapture(p, 'loot', lootCapture);
  assert.deepEqual(records(p).combat.image, combatImage);
  await p.reboot();
  await expectCapture(p, 'combat', combatCapture);
  await expectCapture(p, 'loot', lootCapture);
});

test('unrecognized, source-recheck failure and cancelled attempts cannot replace saved calibration pictures', async t => {
  const p = await fixture(t);
  await p.save();
  const original = records(p), config = await p.read();
  p.useCapture(capture(190), 'scene-unrecognized');
  assert.equal((await p.save()).status, 'scene-unrecognized');
  for (const channel of channels) assert.deepEqual(records(p)[channel].image, original[channel].image);
  p.useCapture(capture(195));
  const failureGate = p.hold('calibration-suggest');
  const failed = p.call('calibrationSuggest');
  await failureGate.entered;
  const changedSource = capture(200);
  changedSource.frame.topologyRevision = 'changed-source';
  p.useCapture(changedSource);
  failureGate.release();
  assert.equal((await failed).status, 'save-failed');
  for (const channel of channels) assert.deepEqual(records(p)[channel].image, original[channel].image);
  const cancelledCapture = capture(210);
  cancelledCapture.frame.topologyRevision = 'new-calibration-source';
  p.useCapture(cancelledCapture);
  const gate = p.hold('calibration-suggest');
  const attempt = await p.call('calibrationBegin');
  const pending = p.call('calibrationSuggest', attempt);
  const entered = await gate.entered;
  await p.call('calibrationDismiss', attempt);
  assert.equal(entered.signal.aborted, true);
  gate.release();
  assert.equal((await pending).status, 'capture-unavailable');
  for (const channel of channels) assert.deepEqual(records(p)[channel].image, original[channel].image);
  assert.deepEqual(await p.read(), config);
});

for (const [name, change] of [
  ['ROI', value => { value.roi.x -= .01; }],
  ['display', value => { value.display.id = 'another-fixture-display'; }],
  ['topology', value => { value.topologyRevision = 'another-fixture-topology'; }],
  ['aspect ratio', value => { value.gameAspectRatio = '16:10'; }],
]) test(`changing the persisted combat ${name} does not associate its old picture with new regions`, async t => {
  const p = await fixture(t);
  await p.save();
  const before = records(p);
  await p.reboot(config => change(config.worlds.delta.detection.calibration));
  assert.equal(records(p).combat.image, null);
  assert.deepEqual(records(p).loot.image, before.loot.image);
  await assert.rejects(p.call('calibrationSavedImage', 'combat', before.combat.image.id));
});

test('legacy saved regions have pending status without a picture even when both recognition channels are disabled', async t => {
  const p = await fixture(t, cfg => {
    const savedSource = { ...structuredClone(source), gameAspectRatio: cfg.gameAspectRatio };
    cfg.detection.enabled = false; cfg.loot.enabled = false;
    cfg.detection.calibration = { ...structuredClone(savedSource), ...structuredClone(manualCombat) };
    cfg.loot.calibration = { ...structuredClone(savedSource), ...structuredClone(manualLoot) };
  });
  for (const channel of channels) assert.deepEqual(records(p)[channel], { status: 'pending', reason: null, image: null });
  await assert.rejects(p.call('calibrationSavedImage', 'combat', 'unknown-image'));
});

test('saved calibration remains checked when recognition is disabled and reports changed aspect or selected display', async t => {
  const p = await fixture(t);
  await p.save();
  for (const channel of channels) assert.equal(records(p)[channel].status, 'compatible');
  await p.call('detectionConfigure', { enabled: false, language: 'zh-CN', nickname: 'FixturePlayer' });
  await p.call('lootConfigure', { enabled: false, language: 'zh-CN', sensitivity: 'sensitive' });
  const before = records(p);
  for (const channel of channels) assert.equal(before[channel].status, 'compatible');
  await p.call('calibrationAspectRatioConfigure', '16:10');
  for (const channel of channels) {
    assert.equal(records(p)[channel].status, 'invalid');
    assert.equal(records(p)[channel].reason, 'aspect-changed');
    assert.deepEqual(records(p)[channel].image, before[channel].image, 'An incompatible saved calibration may still show its own historical picture');
  }
  await p.call('prepareCalibration', otherDisplay.id);
  for (const channel of channels) {
    assert.equal(records(p)[channel].status, 'invalid'); assert.equal(records(p)[channel].reason, 'display-changed');
  }
});

test('oversized saved regions report invalid without a fresh capture or enabled recognition', async t => {
  const p = await fixture(t, cfg => {
    const savedSource = { ...structuredClone(source), gameAspectRatio: cfg.gameAspectRatio };
    const oversized = { x: 0, y: 0, width: 1, height: 1 };
    cfg.detection.enabled = false; cfg.loot.enabled = false;
    cfg.detection.calibration = { ...structuredClone(savedSource), roi: oversized };
    cfg.loot.calibration = { ...structuredClone(savedSource), itemsRoi: oversized, contextRoi: manualLoot.contextRoi };
  });
  for (const channel of channels) assert.deepEqual(records(p)[channel], { status: 'invalid', reason: 'roi-too-large', image: null });
});

test('reset removes both calibrations and pictures while preserving all unrelated deployment configuration', async t => {
  const p = await fixture(t);
  await p.save();
  const before = await p.read(), old = records(p);
  const expected = structuredClone(before);
  expected.worlds.delta.detection.calibration = null; expected.worlds.delta.loot.calibration = null;
  const state = await p.call('calibrationReset');
  assert.equal(state.calibrationDisplayId, display.id, 'Reset keeps the selected screen authorization');
  assert.deepEqual(await p.read(), expected);
  for (const channel of channels) {
    assert.equal(records(p)[channel].status, 'missing'); assert.equal(records(p)[channel].image, null);
    await assert.rejects(p.call('calibrationSavedImage', channel, old[channel].image.id));
  }
  await p.reboot();
  assert.deepEqual(await p.read(), expected);
  for (const channel of channels) assert.equal(records(p)[channel].status, 'missing');
  await p.reboot(config => {
    config.worlds.delta.detection.calibration = before.worlds.delta.detection.calibration;
    config.worlds.delta.loot.calibration = before.worlds.delta.loot.calibration;
  });
  for (const channel of channels) assert.equal(records(p)[channel].image, null, 'Reset must remove the picture record, not merely hide it while calibration is null');
});

for (const kind of ['calibration-suggest', 'calibration-source']) {
  test(`reset during automatic ${kind} prevents its late reply from restoring regions or pictures`, async t => {
    const p = await fixture(t);
    await p.save();
    p.useCapture(capture(220));
    const gate = p.hold(kind), attempt = await p.call('calibrationBegin');
    const pending = p.call('calibrationSuggest', attempt);
    const entered = await gate.entered;
    await p.call('calibrationReset');
    const resetConfig = await p.read();
    assert.equal(entered.signal.aborted, true);
    gate.release(); await pending;
    assert.deepEqual(await p.read(), resetConfig);
    for (const channel of channels) {
      assert.equal(records(p)[channel].status, 'missing'); assert.equal(records(p)[channel].image, null);
    }
  });
}

for (const [method, regions] of [
  ['detectionCalibrate', [manualCombat.roi, manualCombat.personalFeedbackRoi]],
  ['lootCalibrate', [manualLoot.itemsRoi, manualLoot.contextRoi]],
]) test(`reset during ${method} source recheck prevents late manual persistence`, async t => {
  const p = await fixture(t);
  await p.save();
  p.useCapture(capture(230));
  const frame = await p.call('detectionPreview'), gate = p.hold('calibration-source');
  const pending = p.call(method, frame.frameId, ...regions).then(value => ({ value }), error => ({ error }));
  const entered = await gate.entered;
  await p.call('calibrationReset');
  const resetConfig = await p.read();
  assert.equal(entered.signal.aborted, true);
  gate.release();
  assert.ok((await pending).error, 'A manual save whose preview was cleared must reject');
  assert.deepEqual(await p.read(), resetConfig);
  for (const channel of channels) {
    assert.equal(records(p)[channel].status, 'missing'); assert.equal(records(p)[channel].image, null);
  }
  await assert.rejects(p.call(method, frame.frameId, ...regions));
});

test('reset invalidates an in-flight hotkey calibration and its late reply cannot restore a preview or picture', async t => {
  const p = await fixture(t, () => {}, { hotkey: true });
  await p.save();
  const nextCapture = capture(235); nextCapture.frame.topologyRevision = 'hotkey-new-source'; p.useCapture(nextCapture);
  const gate = p.hold('calibration-suggest');
  p.pressHotkey();
  const entered = await gate.entered;
  assert.equal(p.world.state().calibrationHotkey.attempt.result.status, 'capturing');
  await p.call('calibrationReset');
  const afterReset = await p.read();
  assert.equal(entered.signal.aborted, true);
  assert.equal(p.world.state().calibrationHotkey.attempt, null);
  gate.release(); await nextTurn();
  assert.equal(p.world.state().calibrationHotkey.attempt, null);
  assert.deepEqual(await p.read(), afterReset);
  for (const channel of channels) {
    assert.equal(records(p)[channel].status, 'missing'); assert.equal(records(p)[channel].image, null);
  }
});

test('an unavailable picture directory does not prevent automatic or manual region saves', async t => {
  const p = await fixture(t);
  const owner = join(p.directory, 'worlds', 'delta');
  await mkdir(owner, { recursive: true });
  await writeFile(join(owner, 'calibration-records'), 'A regular file prevents creation of the optional picture directory.');
  assert.equal((await p.save()).status, 'ready');
  let saved = (await p.read()).worlds.delta;
  assert.ok(saved.detection.calibration && saved.loot.calibration);
  for (const channel of channels) assert.equal(records(p)[channel].image, null);
  p.useCapture(capture(140));
  const combat = await p.call('detectionPreview');
  await p.call('detectionCalibrate', combat.frameId, manualCombat.roi, manualCombat.personalFeedbackRoi);
  const loot = await p.call('detectionPreview');
  await p.call('lootCalibrate', loot.frameId, manualLoot.itemsRoi, manualLoot.contextRoi);
  saved = (await p.read()).worlds.delta;
  assert.deepEqual(saved.detection.calibration.roi, manualCombat.roi);
  assert.deepEqual(saved.loot.calibration.itemsRoi, manualLoot.itemsRoi);
  for (const channel of channels) assert.equal(records(p)[channel].image, null);
});

test('a damaged combat picture record leaves both regions and the loot picture readable after restart', async t => {
  const p = await fixture(t), originalCapture = p.capture;
  await p.save();
  const before = records(p), config = await p.read();
  await writeFile(join(p.directory, 'worlds', 'delta', 'calibration-records', 'combat.json'), '{"version":');
  await p.reboot();
  assert.deepEqual(await p.read(), config);
  assert.equal(records(p).combat.status, 'pending');
  assert.equal(records(p).combat.image, null);
  await assert.rejects(p.call('calibrationSavedImage', 'combat', before.combat.image.id));
  assert.deepEqual(records(p).loot.image, before.loot.image);
  assert.deepEqual(await image(p, 'loot', before.loot.image), originalCapture.jpeg);
});
