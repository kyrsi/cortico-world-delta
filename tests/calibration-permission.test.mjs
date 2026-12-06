import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { WorldAssembly } from 'cortico/world.ts';
import { deltaDefinition, DELTA_DEFAULTS } from '../src/index.ts';
import { observerText } from '../src/console/strings.ts';
import { captureText } from '../src/console/strings-capture.ts';
import { dashboardText } from '../src/console/strings-dashboard.ts';
import { displays } from './fixtures/dual-display-source.mjs';

const browser = await build({
  stdin: { contents: `export { default as bundle } from './src/console/client.ts';
    export { createPanelContext } from 'cortico/web/client/webui-pages/context.ts';
    export { Lifecycle } from 'cortico/web/client/core/lifecycle.ts';`, resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'browser', format: 'iife', globalName: 'permissionFixture', write: false, loader: { '.css': 'empty' },
});
const selectedDisplay = displays[1];
const grantSelector = '[data-source-grant]', authorizedSelector = '[data-source-authorized]';
const suggestSelector = '[data-calibration-action="suggest"]', playSelector = '[data-observer-play]';
const sourceSelector = '.delta-screen-permission select';
const overallSelector = '[data-observer-overall]';
const visible = element => element.closest('[hidden]') === null;

async function until(predicate, message, timeout = 6000) {
  const end = Date.now() + timeout;
  while (!await predicate() && Date.now() < end) await delay(10);
  assert.ok(await predicate(), message);
}

async function fixture(t, { initial = 'none', ready = false, acceptsImages = true, mount = true } = {}) {
  const prefix = join(resolve(tmpdir()), 'delta-calibration-permission-');
  const directory = await mkdtemp(prefix), configPath = join(directory, 'config.json');
  const control = join(directory, 'displays.json'), previousControl = process.env.DELTA_TEST_DISPLAYS;
  await writeFile(control, JSON.stringify(displays.map(display => display.id)));
  process.env.DELTA_TEST_DISPLAYS = control;
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = true; cfg.calibrationHotkeyEnabled = false; cfg.gameAspectRatio = '4:3';
  cfg.captureIntervalMs = 50;
  cfg.standaloneDisplayId = selectedDisplay.id;
  cfg.detection = { ...cfg.detection, enabled: true, language: 'zh-CN', nickname: 'FixturePlayer' };
  cfg.loot = { ...cfg.loot, enabled: true, language: 'zh-CN' };
  if (ready) {
    const source = { display: selectedDisplay, topologyRevision: 'test', gameAspectRatio: cfg.gameAspectRatio };
    const roi = { x: .1, y: .1, width: .2, height: .1 };
    cfg.detection.calibration = { ...structuredClone(source), roi };
    cfg.loot.calibration = { ...structuredClone(source), itemsRoi: roi, contextRoi: { ...roi, y: .3 } };
  }
  const config = { worlds: { delta: cfg } };
  await writeFile(configPath, JSON.stringify(config));
  const calibrationCalls = [], requests = new Set(), methods = [], errors = [], gates = [];
  let enumerationGate = null, teardown = false;
  const assembly = new WorldAssembly({ rootDir: directory, dataDir: directory, config }, [deltaDefinition({
    standalone: {
      frameSourceModule: new URL('./fixtures/dual-display-source.mjs', import.meta.url).href,
      listDisplays: async () => {
        if (enumerationGate) {
          const gate = enumerationGate; enumerationGate = null; gate.entered = true;
          if (!teardown) await gate.promise;
        }
        return displays;
      },
    },
    calibrationOperation: async request => { calibrationCalls.push(request); return { status: 'scene-unrecognized' }; },
  })], ['delta']);
  const world = assembly.slot('delta').instance;
  await world.start({ modelFacts: { accepts: () => acceptsImages }, log: { warn() {}, child() { return this; } } });
  const call = (method, ...args) => world.webUi('zh').invoke('observer', method, args);
  let server, dom, lifecycle;
  t.after(async () => {
    teardown = true;
    for (const gate of gates) gate.release();
    lifecycle?.dispose();
    await delay(30); await Promise.allSettled([...requests]); await world.stop();
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    dom?.window.close();
    if (previousControl === undefined) delete process.env.DELTA_TEST_DISPLAYS;
    else process.env.DELTA_TEST_DISPLAYS = previousControl;
    const checked = resolve(directory);
    assert.ok(checked.startsWith(prefix) && !checked.slice(prefix.length).includes(sep));
    await rm(checked, { recursive: true, force: true });
  });
  if (initial === 'temporary') await call('prepareCalibration', selectedDisplay.id);
  if (initial === 'continuous') {
    await call('startStandalone', selectedDisplay.id);
    await until(() => world.state().worker.captures > 0, 'The isolated observation source did not publish a frame');
  }
  const result = {
    world, call, methods, errors, calibrationCalls,
    readConfig: async () => JSON.parse(await readFile(configPath, 'utf8')).worlds.delta,
    holdAuthorization() {
      let release;
      const promise = new Promise(resolve => { release = resolve; });
      const gate = { entered: false, promise, release }; gates.push(gate); enumerationGate = gate;
      return gate;
    },
  };
  if (!mount) return result;
  server = createServer((req, res) => {
    const work = (async () => {
      try {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/api/webui/manifest') {
          res.end(JSON.stringify({ providers: [{ id: 'world:delta', availability: 'active' }] })); return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const method = decodeURIComponent(req.url.split('/').at(-1)), { args = [] } = JSON.parse(Buffer.concat(chunks).toString());
        methods.push({ method, args });
        res.end(JSON.stringify(await call(method, ...args)));
      } catch (error) { errors.push(error.message); res.statusCode = 400; res.end(JSON.stringify({ error: error.message })); }
    })();
    requests.add(work); void work.finally(() => requests.delete(work));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}`;
  dom = new JSDOM('<body><main></main></body>', { url: address, pretendToBeVisual: true, runScripts: 'outside-only' });
  dom.window.URL.createObjectURL = URL.createObjectURL; dom.window.URL.revokeObjectURL = URL.revokeObjectURL;
  dom.window.fetch = (url, options = {}) => {
    const controller = new AbortController(), signal = options.signal;
    const abort = () => controller.abort();
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    return fetch(new URL(url, address), { ...options, signal: controller.signal })
      .finally(() => signal?.removeEventListener('abort', abort));
  };
  const { bundle, createPanelContext, Lifecycle } = dom.window.eval(browser.outputFiles[0].text + '\npermissionFixture');
  lifecycle = new Lifecycle(error => errors.push(error.message));
  const { document } = dom.window, root = document.querySelector('main');
  const ctx = createPanelContext({ pageId: 'world:delta', panelId: 'observer', root, lifecycle, overlayHost: document.body,
    doc: document, memo: { get: (_key, fallback) => fallback, set() {} }, refresh: async () => {},
    addLeaveGuard: () => ({ dispose() {} }), mountSlot: async () => ({ dispose() {} }),
    createSocket() { throw new Error('Unexpected stream'); }, wsUrl: path => address + path, onError: error => errors.push(error.message),
  });
  const el = selector => { const value = root.querySelector(selector); assert.ok(value, selector); return value; };
  const choose = id => { const select = el(sourceSelector); select.value = id; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
  bundle.panels.observer.mount(ctx);
  await until(() => el('[data-observer-overall]').dataset.observerOverall !== 'loading', 'Panel did not receive World state');
  el('[data-open-setup]').click();
  await until(() => el(sourceSelector).options.length === displays.length + 1, 'Display choices did not load');
  if (initial !== 'continuous') choose(selectedDisplay.id);
  return { ...result, el, choose };
}

test('temporary authorization of the selected screen replaces the grey grant prompt and enables calibration', async t => {
  const p = await fixture(t, { initial: 'temporary' });
  assert.equal(p.world.state().standaloneGranted, false);
  assert.equal(p.world.state().calibrationDisplayId, selectedDisplay.id);
  assert.equal(visible(p.el(grantSelector)), false);
  assert.equal(visible(p.el(authorizedSelector)), true);
  assert.equal(p.el(authorizedSelector).textContent, captureText('zh').calibrationReady);
  assert.equal(p.el(suggestSelector).disabled, false);
  p.el(suggestSelector).click();
  await until(() => p.calibrationCalls.length === 1, 'Existing permission did not allow one-shot calibration');
  assert.equal(p.calibrationCalls[0].displayId, selectedDisplay.id);
  assert.equal(p.methods.some(entry => ['prepareCalibration', 'grantStandalone', 'startStandalone'].includes(entry.method)), false);
  assert.equal(p.world.state().intent, 'stopped'); assert.equal(p.world.state().worker.pid, null);
  assert.deepEqual(p.errors, []);
});

test('allowing screen access grants calibration permission without starting continuous capture', async t => {
  const p = await fixture(t);
  assert.equal(p.el(grantSelector).disabled, false);
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted, 'Screen access did not become independently authorized');
  await until(() => p.el(suggestSelector).disabled === false, 'Calibration stayed disabled after access was granted');
  await delay(100);
  const state = p.world.state();
  assert.equal(state.intent, 'stopped'); assert.equal(state.worker.pid, null); assert.equal(state.worker.captures, 0);
  assert.equal(state.actions.stop, true);
  assert.equal(state.detection.config.calibration, null); assert.equal(state.loot.config.calibration, null);
  assert.equal(p.methods.some(entry => entry.method === 'startStandalone'), false);
  assert.equal(visible(p.el(authorizedSelector)), true);
  assert.deepEqual(p.errors, []);
});

test('the top start control begins observation only after a separate authorization and stop revokes it', async t => {
  const p = await fixture(t, { ready: true });
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted, 'Screen permission was not granted');
  assert.equal(p.world.state().intent, 'stopped'); assert.equal(p.world.state().worker.pid, null);
  await until(() => p.el(playSelector).dataset.mode === 'start', 'Top control did not become a separate start action');
  p.el(playSelector).click();
  await until(() => p.world.state().intent === 'running' && p.world.state().worker.captures > 0, 'Start did not start the isolated capture source');
  assert.equal(p.world.state().source.id, selectedDisplay.id);
  p.el(`button[aria-label="${observerText('zh').stop}"]`).click();
  await until(() => !p.world.state().standaloneGranted && p.world.state().worker.pid === null, 'Stop did not revoke access and stop capture');
  await assert.rejects(p.call('start'));
  assert.deepEqual(p.errors, []);
});

test('an already running authorized screen with both calibrations missing still offers one-shot calibration', async t => {
  const p = await fixture(t, { initial: 'continuous' });
  assert.equal(p.world.state().standaloneGranted, true);
  assert.equal(p.world.state().detection.config.calibration, null); assert.equal(p.world.state().loot.config.calibration, null);
  assert.equal(visible(p.el(grantSelector)), false);
  assert.equal(visible(p.el(authorizedSelector)), true);
  assert.equal(p.el(suggestSelector).disabled, false);
  assert.deepEqual(p.errors, []);
});

test('switching away from a temporarily authorized screen requires explicit permission for the new screen', async t => {
  const p = await fixture(t, { initial: 'temporary' });
  p.choose(displays[0].id);
  assert.equal(visible(p.el(authorizedSelector)), false);
  assert.equal(visible(p.el(grantSelector)), true); assert.equal(p.el(grantSelector).disabled, false);
  assert.equal(p.el(suggestSelector).disabled, true);
  assert.equal(p.world.state().configuredDisplayId, selectedDisplay.id, 'Selecting a screen must not implicitly authorize it');
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted && p.world.state().configuredDisplayId === displays[0].id, 'Explicit permission did not select the new screen');
  await until(() => !p.el(suggestSelector).disabled, 'The new authorized screen cannot be calibrated');
  assert.equal(p.world.state().intent, 'stopped'); assert.equal(p.world.state().worker.pid, null);
  assert.deepEqual(p.errors, []);
});

test('a pending authorization disables its controls and rejects repeated UI submissions', async t => {
  const p = await fixture(t), gate = p.holdAuthorization();
  p.el(grantSelector).click();
  await until(() => gate.entered, 'Authorization did not reach display enumeration');
  assert.equal(p.el(grantSelector).disabled, true); assert.equal(p.el(sourceSelector).disabled, true);
  assert.equal(p.el(suggestSelector).disabled, true);
  p.el(grantSelector).click();
  assert.equal(p.methods.filter(entry => ['grantStandalone', 'prepareCalibration'].includes(entry.method)).length, 1,
    'Only the first click may submit an authorization request while it is pending');
  gate.release();
  await until(() => p.world.state().standaloneGranted, 'Completed authorization did not update permission');
  assert.equal(p.world.state().intent, 'stopped'); assert.equal(p.world.state().worker.pid, null);
  assert.deepEqual(p.errors, []);
});

test('switching away from an independently authorized screen blocks calibration until the new screen is granted', async t => {
  const p = await fixture(t);
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted && visible(p.el(authorizedSelector)), 'Initial screen permission did not reach the panel');
  p.choose(displays[0].id);
  assert.equal(visible(p.el(authorizedSelector)), false);
  assert.equal(visible(p.el(grantSelector)), true); assert.equal(p.el(grantSelector).disabled, false);
  assert.equal(p.el(suggestSelector).disabled, true);
  assert.equal(p.world.state().configuredDisplayId, selectedDisplay.id);
  p.el(grantSelector).click();
  await until(() => p.world.state().configuredDisplayId === displays[0].id && !p.el(suggestSelector).disabled, 'The new screen did not receive explicit authorization');
  assert.equal(p.world.state().standaloneGranted, true);
  assert.equal(p.world.state().intent, 'stopped'); assert.equal(p.world.state().worker.pid, null);
  assert.deepEqual(p.errors, []);
});

test('a model without image input may authorize local calibration but cannot start observation', async t => {
  const p = await fixture(t, { acceptsImages: false, ready: true });
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted && visible(p.el(authorizedSelector)), 'Screen permission did not become visible without an image model');
  const state = p.world.state();
  assert.equal(state.standaloneGranted, true); assert.equal(state.intent, 'stopped'); assert.equal(state.worker.pid, null);
  assert.equal(state.actions.start, false);
  assert.equal(p.el(playSelector).disabled, true);
  assert.equal(p.el(suggestSelector).disabled, false);
  p.el(suggestSelector).click();
  await until(() => p.calibrationCalls.length === 1, 'Local calibration was blocked by the model image capability');
  assert.equal(p.calibrationCalls[0].displayId, selectedDisplay.id);
  await assert.rejects(p.call('start'));
  assert.deepEqual(p.errors, []);
});

test('temporary consent cannot start observation and a running session rejects a new screen grant', async t => {
  const p = await fixture(t, { initial: 'temporary', mount: false });
  await assert.rejects(p.call('start'));
  await p.call('startStandalone', selectedDisplay.id);
  assert.equal(p.world.state().intent, 'running'); assert.equal(p.world.state().standaloneGranted, true);
  await assert.rejects(p.call('grantStandalone', displays[0].id));
  assert.equal(p.world.state().configuredDisplayId, selectedDisplay.id);
});

test('stopping a pending screen grant rejects its late response without restoring permission', async t => {
  const p = await fixture(t, { mount: false }), gate = p.holdAuthorization();
  const pending = p.call('grantStandalone', selectedDisplay.id);
  const rejected = assert.rejects(pending);
  await until(() => gate.entered, 'Grant did not reach delayed enumeration');
  await p.call('stop'); gate.release(); await rejected;
  const state = p.world.state();
  assert.equal(state.intent, 'stopped'); assert.equal(state.standaloneGranted, false);
  assert.equal(state.calibrationDisplayId, null); assert.equal(state.worker.pid, null); assert.equal(state.worker.captures, 0);
});

test('a pending new screen grant cannot replace access after observation starts', async t => {
  const p = await fixture(t, { ready: true, mount: false });
  await p.call('grantStandalone', selectedDisplay.id);
  const gate = p.holdAuthorization(), pending = p.call('grantStandalone', displays[0].id);
  const rejected = assert.rejects(pending);
  await until(() => gate.entered, 'Grant did not reach delayed enumeration');
  await p.call('start');
  gate.release(); await rejected;
  await until(() => p.world.state().worker.captures > 0, 'The previously authorized screen did not begin observation');
  const state = p.world.state();
  assert.equal(state.intent, 'running'); assert.equal(state.standaloneGranted, true);
  assert.equal(state.configuredDisplayId, selectedDisplay.id);
  assert.equal(state.source.id, selectedDisplay.id);
});

test('top status replaces the screen requirement with setup after reading becomes available', async t => {
  const p = await fixture(t), text = dashboardText('zh');
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'permission');
  assert.equal(p.el(overallSelector).textContent, text.needsScreen);
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted && visible(p.el(authorizedSelector)), 'Reading permission did not reach the panel');
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'setup');
  assert.equal(p.el(overallSelector).textContent, text.incomplete);
  assert.equal(p.el(suggestSelector).disabled, false);
  assert.equal(p.world.state().intent, 'stopped');
  assert.equal(p.world.state().worker.captures, 0);
});

test('top status follows the selected screen and restores readiness when returning to the readable screen', async t => {
  const p = await fixture(t, { ready: true }), text = dashboardText('zh');
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'permission');
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted && visible(p.el(authorizedSelector)), 'Reading permission did not reach the panel');
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'ready');
  assert.equal(p.el(overallSelector).textContent, text.canObserve);
  p.choose(displays[0].id);
  assert.equal(p.el(suggestSelector).disabled, true);
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'permission');
  assert.equal(p.el(overallSelector).textContent, text.needsScreen);
  p.choose(selectedDisplay.id);
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'ready');
  assert.equal(p.el(overallSelector).textContent, text.canObserve);
  assert.equal(p.el(suggestSelector).disabled, false);
  assert.equal(p.world.state().configuredDisplayId, selectedDisplay.id);
  assert.equal(p.world.state().intent, 'stopped');
});

test('top status does not request reading again when temporary same-screen reading already permits calibration', async t => {
  const p = await fixture(t, { initial: 'temporary' });
  assert.equal(p.world.state().standaloneGranted, false);
  assert.equal(p.world.state().calibrationDisplayId, selectedDisplay.id);
  assert.equal(p.el(suggestSelector).disabled, false);
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'setup');
  assert.equal(p.el(overallSelector).textContent, dashboardText('zh').incomplete);
  assert.equal(p.world.state().intent, 'stopped');
  assert.equal(p.world.state().worker.pid, null);
});

test('top status offers calibration for temporary reading with complete settings until explicit session reading', async t => {
  const p = await fixture(t, { initial: 'temporary', ready: true }), text = dashboardText('zh');
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'calibration');
  assert.equal(p.el(overallSelector).textContent, text.canCalibrate);
  assert.equal(p.el(suggestSelector).disabled, false);
  assert.equal(visible(p.el(grantSelector)), false);
  assert.equal(p.el(playSelector).disabled, false);
  p.el(playSelector).click();
  assert.equal(visible(p.el(grantSelector)), true, 'Starting from temporary reading must expose the explicit screen-reading action');
  assert.equal(p.world.state().standaloneGranted, false);
  assert.equal(p.world.state().calibrationDisplayId, selectedDisplay.id);
  assert.equal(p.methods.some(entry => ['start', 'grantStandalone', 'startStandalone'].includes(entry.method)), false);
  p.el(grantSelector).click();
  await until(() => p.world.state().standaloneGranted && visible(p.el(authorizedSelector)), 'Explicit session reading did not reach the panel');
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'ready');
  assert.equal(p.el(overallSelector).textContent, text.canObserve);
  assert.equal(p.world.state().intent, 'stopped');
  assert.equal(p.world.state().worker.pid, null);
  assert.equal(p.world.state().worker.captures, 0);
  assert.deepEqual(p.errors, []);
});

test('top button accessibility text refreshes when reading changes to setup without changing its mode', async t => {
  const p = await fixture(t, { ready: true }), text = dashboardText('zh');
  p.choose(displays[0].id);
  assert.equal(p.el(playSelector).dataset.mode, 'setup');
  assert.ok(p.el(playSelector).title.includes(text.needsScreen));
  p.el(grantSelector).click();
  await until(() => p.world.state().configuredDisplayId === displays[0].id && visible(p.el(authorizedSelector)), 'The newly selected screen did not become readable');
  assert.equal(p.el(overallSelector).dataset.observerOverall, 'setup');
  assert.equal(p.el(playSelector).dataset.mode, 'setup');
  const label = `${observerText('zh').start} · ${text.incomplete}`;
  assert.equal(p.el(playSelector).getAttribute('aria-label'), label);
  assert.equal(p.el(playSelector).title, label);
  assert.equal(p.el(suggestSelector).disabled, false);
  assert.equal(p.world.state().intent, 'stopped');
});
