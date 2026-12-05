import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import jpeg from 'jpeg-js';
import { WorldAssembly } from 'cortico/world.ts';
import { deltaDefinition, DELTA_DEFAULTS } from '../src/index.ts';
import { calibrationText } from '../src/console/strings-calibration.ts';

const compiled = await build({
  stdin: { contents: `export { default as bundle } from './src/console/client.ts';
    export { createPanelContext } from 'cortico/web/client/webui-pages/context.ts';
    export { Lifecycle } from 'cortico/web/client/core/lifecycle.ts';`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'browser', format: 'iife', globalName: 'cancellationHarness',
  write: false, loader: { '.css': 'empty' },
});

const display = { id: 'fixture', name: 'Fixture display', primary: true, systemNumber: 1,
  bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1, rotation: 0 };
const source = { display, topologyRevision: 'fixture' };
const action = name => `[data-calibration-action="${name}"]`;

function assertScreenAuthorization(world) {
  const state = world.state();
  assert.equal(state.standaloneGranted, true, 'Cancel must retain screen authorization');
  assert.equal(state.configuredDisplayId, display.id, 'Cancel must retain the selected screen');
  assert.equal(state.calibrationDisplayId, null);
  assert.equal(state.intent, 'stopped');
  assert.equal(state.worker.pid, null);
  assert.equal(state.worker.captures, 0);
}

async function until(predicate, message, timeoutMs = 6500) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) await delay(10);
  assert.ok(predicate(), message);
}

async function mount(t, { existingCalibration = false, holdSuggest = false, holdSource = false,
  holdBeginResponse = false, holdDismissResponse = false, failDismiss = false, bound = false } = {}) {
  const prefix = join(resolve(tmpdir()), 'delta-calibration-cancel-');
  const directory = await mkdtemp(prefix);
  const configPath = join(directory, 'config.json');
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = true;
  cfg.calibrationHotkeyEnabled = false;
  cfg.detection = { ...cfg.detection, enabled: true, language: 'zh-CN' };
  cfg.loot = { ...cfg.loot, enabled: true, language: 'zh-CN' };
  if (existingCalibration) {
    const previousSource = { display, topologyRevision: 'previous-topology', gameAspectRatio: cfg.gameAspectRatio };
    cfg.detection.calibration = { ...previousSource,
      roi: { x: .72, y: .06, width: .20, height: .10 },
      personalFeedbackRoi: { x: .40, y: .60, width: .20, height: .04 } };
    cfg.loot.calibration = { ...previousSource,
      itemsRoi: { x: .40, y: .70, width: .15, height: .15 },
      contextRoi: { x: .40, y: .65, width: .20, height: .03 } };
  }
  const config = { worlds: { delta: cfg } };
  await writeFile(configPath, JSON.stringify(config));
  const attempts = [], sourceChecks = [], suggestRequests = [], beginResponses = [], dismissRequests = [], failedDismisses = [];
  const requests = new Set(), errors = [];
  let tearingDown = false;
  const calibrationOperation = async ({ kind }, signal) => {
    if (kind === 'calibration-source') {
      if (holdSource) {
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        sourceChecks.push({ signal, release });
        if (tearingDown) release();
        await gate;
      }
      return { status: 'source', source };
    }
    assert.equal(kind, 'calibration-suggest');
    const frame = { ...source, frameId: `attempt-${attempts.length + 1}`, capturedAt: new Date().toISOString(),
      mime: 'image/jpeg', width: 64, height: 36,
      transform: { originX: 0, originY: 0, scaleX: 64 / display.bounds.width, scaleY: 36 / display.bounds.height } };
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const attempt = { signal, frame, release, returned: false };
    attempts.push(attempt);
    if (tearingDown) release();
    // A worker reply can arrive after cancellation; the World must reject that reply.
    await gate;
    attempt.returned = true;
    return { status: 'ready', capture: { frame, jpeg: jpeg.encode({ width: frame.width, height: frame.height,
      data: Buffer.alloc(frame.width * frame.height * 4, 200) }).data } };
  };
  const assembly = new WorldAssembly({ rootDir: directory, dataDir: directory, config }, [deltaDefinition({
    ...(bound && { binding: { version: 1, snapshot: () => ({ revision: 'fixture', displayId: display.id,
      viewEnabled: true, observationEnabled: true, viewPermitted: true, corePaused: false, outputAvailable: true }) } }),
    standalone: { frameSourceModule: new URL('./fixtures/dual-display-source.mjs', import.meta.url).href,
      listDisplays: async () => [display] }, calibrationOperation,
  })], ['delta']);
  const world = assembly.slot('delta').instance;
  await world.start({ modelFacts: { accepts: () => true }, log: { warn() {}, child() { return this; } } });
  const rpc = world.webUi('zh');
  let completedSuggestions = 0;
  const server = createServer((req, res) => {
    const work = (async () => {
      let method;
      try {
        if (req.url === '/api/webui/manifest') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ providers: [{ id: 'world:delta', availability: 'active' }] }));
          return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        method = decodeURIComponent(req.url.split('/').at(-1));
        const { args = [] } = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (method === 'calibrationDismiss' && failDismiss) {
          failedDismisses.push({ args });
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Fixture cancellation transport failure' }));
          return;
        }
        if (method === 'calibrationSuggest' && holdSuggest) {
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          suggestRequests.push({ args, release });
          if (tearingDown) release();
          await gate;
        }
        const result = await rpc.invoke('observer', method, args);
        if (method === 'calibrationBegin' && holdBeginResponse) {
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          beginResponses.push({ attemptId: result, release });
          if (tearingDown) release();
          await gate;
        }
        if (method === 'calibrationDismiss') {
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          dismissRequests.push({ args, release });
          if (!holdDismissResponse || tearingDown) release();
          await gate;
        }
        if (result?.$binary) {
          res.writeHead(200, { 'content-type': result.$binary.mime });
          res.end(Buffer.from(result.$binary.base64, 'base64'));
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(result));
        }
      } catch (error) {
        errors.push(error.message);
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: error.message }));
      } finally {
        if (method === 'calibrationSuggest') completedSuggestions++;
      }
    })();
    requests.add(work);
    void work.finally(() => requests.delete(work));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dom = new JSDOM('<html lang="zh"><body><main></main><aside></aside></body></html>', {
    url: origin, pretendToBeVisual: true, runScripts: 'outside-only',
  });
  dom.window.URL.createObjectURL = URL.createObjectURL;
  dom.window.URL.revokeObjectURL = URL.revokeObjectURL;
  dom.window.fetch = (url, options = {}) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener('abort', abort, { once: true });
    return fetch(new URL(url, origin), { ...options, signal: controller.signal })
      .finally(() => options.signal?.removeEventListener('abort', abort));
  };
  const { bundle, createPanelContext, Lifecycle } = dom.window.eval(compiled.outputFiles[0].text + '\ncancellationHarness');
  const lifecycle = new Lifecycle(error => errors.push(error.message));
  const { document } = dom.window;
  const root = document.querySelector('main');
  const ctx = createPanelContext({ pageId: 'world:delta', panelId: 'observer', root, lifecycle,
    overlayHost: document.querySelector('aside'), doc: document,
    memo: { get: (_key, fallback) => fallback, set() {} }, refresh: async () => {},
    addLeaveGuard: () => ({ dispose() {} }), mountSlot: async () => ({ dispose() {} }),
    createSocket() { throw new Error('Unexpected stream'); }, wsUrl: value => origin + value,
    onError: error => errors.push(error.message),
  });
  t.after(async () => {
    tearingDown = true;
    for (const response of beginResponses) response.release();
    for (const request of dismissRequests) request.release();
    for (const request of suggestRequests) request.release();
    for (const attempt of attempts) attempt.release();
    for (const check of sourceChecks) check.release();
    lifecycle.dispose();
    await delay(50);
    await Promise.allSettled([...requests]);
    await world.stop();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    dom.window.close();
    assert.ok(directory.startsWith(prefix) && directory.startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  });
  const el = selector => { const found = root.querySelector(selector); assert.ok(found, selector); return found; };
  const click = selector => {
    const element = el(selector);
    assert.equal(element.closest('[hidden]'), null, `${selector} must be visible`);
    assert.equal(element.disabled, false, `${selector} must be enabled`);
    element.click();
  };
  const status = () => el('[data-calibration-status]').dataset.calibrationStatus;
  bundle.panels.observer.mount(ctx);
  await until(() => !el('[data-observer-play]').disabled, 'Panel did not load');
  click('[data-open-setup]');
  if (bound) await until(() => !el(action('suggest')).disabled, 'Bound calibration did not become available');
  else {
    const select = el('.delta-screen-permission select');
    await until(() => select.options.length > 1, 'Screen choices did not load');
    select.value = display.id;
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    click('[data-source-grant]');
    await until(() => world.state().standaloneGranted && world.state().configuredDisplayId === display.id && !el(action('suggest')).disabled,
      'Screen permission not granted');
    assertScreenAuthorization(world);
  }
  return { world, attempts, sourceChecks, suggestRequests, beginResponses, dismissRequests, failedDismisses,
    errors, el, click, status, unmount: () => lifecycle.dispose(),
    readConfig: async () => JSON.parse(await readFile(configPath, 'utf8')).worlds.delta,
    readConfigText: () => readFile(configPath, 'utf8'),
    async start() {
      const count = attempts.length;
      await until(() => !el(action('suggest')).disabled, 'Calibration action stayed disabled');
      click(action('suggest'));
      await until(() => attempts.length === count + 1, 'Calibration worker did not start');
      assert.equal(status(), 'loading');
      return attempts[count];
    },
    async settleSuggestions(count) {
      await until(() => completedSuggestions >= count, 'Calibration HTTP request did not finish');
      await delay(30);
    },
  };
}

for (const existingCalibration of [false, true]) {
  test(`loading cancellation aborts the worker and preserves ${existingCalibration ? 'existing' : 'empty'} calibration after its late reply`, async t => {
    const p = await mount(t, { existingCalibration });
    const before = await p.readConfigText();
    const attempt = await p.start();
    p.click(action('cancel'));
    await until(() => attempt.signal.aborted, 'Cancel did not abort the backend calibration operation', 2500);
    assert.equal(p.status(), 'idle');
    assertScreenAuthorization(p.world);
    attempt.release();
    await p.settleSuggestions(1);
    assert.equal(await p.readConfigText(), before, 'A cancelled reply must not write config.json');
    assert.equal(p.status(), 'idle');
    assert.deepEqual(p.errors, []);
  });
}

test('a cancelled late reply cannot clear the next calibration request or replace its saved preview', async t => {
  const p = await mount(t);
  const before = await p.readConfigText();
  const first = await p.start();
  p.click(action('cancel'));
  await until(() => first.signal.aborted, 'First calibration was not cancelled', 2500);
  const second = await p.start();
  first.release();
  await p.settleSuggestions(1);
  assert.equal(second.signal.aborted, false, 'The late first reply must not cancel the second request');
  assert.equal(p.status(), 'loading');
  assert.equal(await p.readConfigText(), before, 'The late first reply must not save its regions');
  second.release();
  await p.settleSuggestions(2);
  await until(() => p.status() === 'saved', 'Second calibration did not save');
  const saved = await p.readConfig();
  assert.ok(saved.detection.calibration && saved.loot.calibration);
  assert.equal(saved.detection.calibration.topologyRevision, source.topologyRevision);
  assert.equal(saved.loot.calibration.topologyRevision, source.topologyRevision);
  assert.equal(p.el('.delta-quick-preview img').dataset.frameId, second.frame.frameId);
  assert.deepEqual(p.errors, []);
});

test('cancelling the countdown never starts capture and retains calibration permission', async t => {
  const p = await mount(t, { existingCalibration: true });
  const before = await p.readConfigText();
  p.click(action('suggest'));
  assert.equal(p.status(), 'countdown');
  p.click(action('cancel'));
  await delay(3200);
  assert.equal(p.attempts.length, 0, 'Countdown cancellation must prevent every capture attempt');
  assert.equal(p.status(), 'idle');
  assertScreenAuthorization(p.world);
  assert.equal(await p.readConfigText(), before);
  assert.deepEqual(p.errors, []);
});

test('closing the saved preview preserves both calibrations through the real panel transport', async t => {
  const p = await mount(t);
  const attempt = await p.start();
  attempt.release();
  await p.settleSuggestions(1);
  await until(() => p.status() === 'saved', 'Calibration preview was not saved');
  const saved = await p.readConfig();
  assert.ok(saved.detection.calibration && saved.loot.calibration);
  const text = await p.readConfigText();
  p.click(action('cancel'));
  await delay(100);
  assert.equal(p.status(), 'idle');
  assert.equal(p.el('.delta-quick-preview').hidden, true);
  assert.equal(p.el('.delta-calibration-guide').hidden, false);
  assert.equal(await p.readConfigText(), text);
  assert.deepEqual(p.errors, []);
});

test('cancellation received before its delayed suggestion prevents the reserved capture', async t => {
  const p = await mount(t, { existingCalibration: true, holdSuggest: true });
  const before = await p.readConfigText();
  p.click(action('suggest'));
  await until(() => p.suggestRequests.length === 1, 'Suggestion HTTP request did not arrive');
  assert.equal(p.status(), 'loading');
  assert.equal(p.attempts.length, 0);
  p.click(action('cancel'));
  await until(() => p.dismissRequests.length === 1, 'Cancellation did not reach the backend before suggestion');
  const delayed = p.suggestRequests[0];
  assert.equal(typeof delayed.args[0], 'string', 'The suggestion must identify its reserved attempt');
  assert.ok(delayed.args[0]);
  assert.equal(p.dismissRequests[0].args[0], delayed.args[0]);
  delayed.release();
  await p.settleSuggestions(1);
  assert.equal(p.attempts.length, 0, 'A cancelled reservation must never start a worker');
  assert.equal(p.status(), 'idle');
  assertScreenAuthorization(p.world);
  assert.equal(await p.readConfigText(), before);
  assert.deepEqual(p.errors, []);
});

test('cancellation during the source recheck aborts it and preserves the saved regions', async t => {
  const p = await mount(t, { existingCalibration: true, holdSource: true });
  const before = await p.readConfigText();
  const attempt = await p.start();
  attempt.release();
  await until(() => p.sourceChecks.length === 1, 'Save did not recheck the capture source');
  const check = p.sourceChecks[0];
  assert.equal(p.status(), 'loading');
  p.click(action('cancel'));
  await until(() => check.signal.aborted, 'Cancel did not abort the source recheck', 2500);
  check.release();
  await p.settleSuggestions(1);
  assert.equal(await p.readConfigText(), before, 'A cancelled source recheck must not replace saved regions');
  assert.equal(p.status(), 'idle');
  assertScreenAuthorization(p.world);
  assert.deepEqual(p.errors, []);
});

test('cancelling a delayed reservation keeps retry disabled until dismissal is confirmed', async t => {
  const p = await mount(t, { existingCalibration: true, holdBeginResponse: true, holdDismissResponse: true });
  const before = await p.readConfigText();
  p.click(action('suggest'));
  await until(() => p.beginResponses.length === 1, 'Calibration reservation did not reach the World');
  const reservation = p.beginResponses[0];
  assert.equal(typeof reservation.attemptId, 'string');
  assert.ok(reservation.attemptId);
  assert.equal(p.status(), 'loading');
  p.click(action('cancel'));
  await delay(100);
  assert.equal(p.el(action('suggest')).disabled, true, 'Retry must wait for the reservation response');
  assert.equal(p.attempts.length, 0);
  assert.equal(p.dismissRequests.length, 0);
  reservation.release();
  await until(() => p.dismissRequests.length === 1, 'The late reservation was not dismissed');
  const dismissal = p.dismissRequests[0];
  assert.equal(dismissal.args[0], reservation.attemptId);
  assert.equal(p.el(action('suggest')).disabled, true, 'Retry must wait for cancellation confirmation');
  assert.equal(p.attempts.length, 0);
  dismissal.release();
  await until(() => !p.el(action('suggest')).disabled, 'Confirmed cancellation did not restore retry');
  assert.equal(p.status(), 'idle');
  assert.equal(p.attempts.length, 0, 'The cancelled reservation must never capture');
  assertScreenAuthorization(p.world);
  assert.equal(await p.readConfigText(), before);
  assert.deepEqual(p.errors, []);
});

test('a failed cancellation response shows cancel failed and does not poison the next countdown cancellation', async t => {
  const p = await mount(t, { existingCalibration: true, failDismiss: true });
  const before = await p.readConfigText();
  const attempt = await p.start();
  p.click(action('cancel'));
  await until(() => p.status() === 'cancel-failed', 'Cancellation failure was not shown');
  assert.equal(p.failedDismisses.length, 1);
  assert.equal(p.el('[data-calibration-status]').textContent, calibrationText('zh').cancelFailed);
  assert.equal(p.el(action('suggest')).disabled, false);
  assert.equal(p.el(action('manual')).disabled, false);
  assert.equal(p.el(action('manual')).hidden, false);
  assert.equal(attempt.signal.aborted, false, 'A failed transport must not pretend the backend was cancelled');
  assert.equal(await p.readConfigText(), before);
  p.click(action('suggest'));
  assert.equal(p.status(), 'countdown');
  p.click(action('cancel'));
  await until(() => !p.el(action('suggest')).disabled, 'Countdown cancellation did not restore retry');
  assert.equal(p.status(), 'idle', 'A previous cancellation failure must not fail the next countdown cancellation');
  assert.equal(p.attempts.length, 1);
  assert.equal(attempt.signal.aborted, false, 'The old request still needs cleanup after its transport failure');
  assert.equal(await p.readConfigText(), before);
  p.unmount();
  await until(() => attempt.signal.aborted, 'Unmount cleanup did not abort the outstanding operation');
  assertScreenAuthorization(p.world);
  attempt.release();
  await p.settleSuggestions(1);
  assertScreenAuthorization(p.world);
  assert.equal(await p.readConfigText(), before);
  assert.deepEqual(p.errors, []);
});

test('the cancel button aborts a permitted host calibration without a standalone grant', async t => {
  const p = await mount(t, { existingCalibration: true, bound: true });
  const before = await p.readConfigText();
  assert.equal(p.world.state().captureMode, 'host');
  assert.equal(p.world.state().calibrationDisplayId, null);
  const attempt = await p.start();
  p.click(action('cancel'));
  await until(() => attempt.signal.aborted, 'Cancel did not abort the bound calibration');
  await until(() => !p.el(action('suggest')).disabled, 'Bound cancellation did not restore retry');
  attempt.release();
  await p.settleSuggestions(1);
  assert.equal(p.status(), 'idle');
  assert.equal(await p.readConfigText(), before);
  assert.equal(p.world.state().captureMode, 'host');
  assert.deepEqual(p.errors, []);
});
