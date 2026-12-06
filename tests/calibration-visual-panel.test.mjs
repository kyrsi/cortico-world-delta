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
import jpeg from 'jpeg-js';
import { WorldAssembly } from 'cortico/world.ts';
import { deltaDefinition, DELTA_DEFAULTS } from '../src/index.ts';
import { calibrationText } from '../src/console/strings-calibration.ts';
import { calibrationVisualText } from '../src/console/strings-calibration-visual.ts';

const browser = await build({
  stdin: { contents: `export { default as bundle } from './src/console/client.ts';
    export { createPanelContext } from 'cortico/web/client/webui-pages/context.ts';
    export { Lifecycle } from 'cortico/web/client/core/lifecycle.ts';`, resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'browser', format: 'iife', globalName: 'visualPanelFixture', write: false, loader: { '.css': 'empty' },
});
const display = { id: 'visual-fixture', name: 'Fixture display', primary: true, systemNumber: 1,
  bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1, rotation: 0 };
const source = { display, topologyRevision: 'visual-fixture' };
const viewport = { x: 0, y: 0, width: 1, height: 1 };
const visual = { reason: 'text-unconfirmed', ocrCalls: 2, ocrPixels: 4000, scanPixels: 4000, elapsedMs: 30,
  candidates: [
    { kind: 'start', viewport, controlBox: { x: .06, y: .03, width: .1, height: .04 }, textCrop: { x: .05, y: .02, width: .12, height: .06 } },
    { kind: 'actions', viewport, controlBox: { x: .72, y: .86, width: .24, height: .08 }, textCrop: { x: .71, y: .85, width: .26, height: .1 } },
  ] };
const statusSelector = '[data-calibration-status]';
const action = key => `[data-calibration-action="${key}"]`;
const visible = element => element.closest('[hidden]') === null;

async function until(predicate, message, timeout = 7000) {
  const end = Date.now() + timeout;
  while (!await predicate() && Date.now() < end) await delay(10);
  assert.ok(await predicate(), message);
}

async function panel(t, { status = 'visual-candidate', assisted = false, reason = 'text-unconfirmed' } = {}) {
  const prefix = join(resolve(tmpdir()), 'delta-visual-panel-');
  const directory = await mkdtemp(prefix), configPath = join(directory, 'config.json');
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = true; cfg.calibrationHotkeyEnabled = true; cfg.gameAspectRatio = '16:9';
  cfg.detection = { ...cfg.detection, enabled: true, language: 'zh-CN', calibration: { ...source,
    roi: { x: .75, y: .1, width: .2, height: .12 }, personalFeedbackRoi: { x: .4, y: .5, width: .2, height: .1 } } };
  cfg.loot = { ...cfg.loot, enabled: true, language: 'zh-CN', calibration: { ...source,
    itemsRoi: { x: .1, y: .3, width: .16, height: .2 }, contextRoi: { x: .05, y: .1, width: .2, height: .1 } } };
  const config = { worlds: { delta: cfg } };
  await writeFile(configPath, JSON.stringify(config));
  const original = structuredClone(cfg), methods = [], operations = [], errors = [], requests = new Set();
  const frame = { ...source, frameId: 'visual-frame', capturedAt: new Date().toISOString(), mime: 'image/jpeg', width: 64, height: 36,
    transform: { originX: 0, originY: 0, scaleX: 64 / display.bounds.width, scaleY: 36 / display.bounds.height } };
  const capture = { frame, jpeg: jpeg.encode({ width: frame.width, height: frame.height, data: Buffer.alloc(4 * frame.width * frame.height, 200) }).data };
  let pressHotkey, imageGate;
  const assembly = new WorldAssembly({ rootDir: directory, dataDir: directory, config }, [deltaDefinition({
    binding: { version: 1, snapshot: () => ({ revision: 'visual-binding', displayId: display.id, viewEnabled: true,
      observationEnabled: true, viewPermitted: true, corePaused: false, outputAvailable: true }),
      calibrationHotkey: { register(onPress, onStatus) { pressHotkey = onPress; onStatus('registered'); return () => {}; } } },
    calibrationOperation: async request => {
      operations.push(request.kind);
      if (request.kind === 'calibration-source') return { status: 'source', source };
      if (request.kind === 'calibration-preview') return { status: 'manual-preview', capture };
      return { status, capture, ...(assisted && { assisted: 'visual' }),
        ...(status !== 'ready' || assisted ? { visual: { ...visual, reason: status === 'ready' ? null : reason } } : {}) };
    },
  })], ['delta']);
  const world = assembly.slot('delta').instance;
  await world.start({ modelFacts: { accepts: () => true }, log: { warn() {}, child() { return this; } } });
  const invoke = (method, ...args) => world.webUi('zh').invoke('observer', method, args);
  const server = createServer((req, res) => {
    const work = (async () => {
      try {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/api/webui/manifest') { res.end(JSON.stringify({ providers: [{ id: 'world:delta', availability: 'active' }] })); return; }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const method = decodeURIComponent(req.url.split('/').at(-1)), { args = [] } = JSON.parse(Buffer.concat(chunks).toString());
        methods.push({ method, args });
        if (method === 'detectionPreviewImage' && imageGate) { imageGate.entered = true; await imageGate.promise; }
        const result = await invoke(method, ...args);
        if (result?.$binary) { res.setHeader('content-type', result.$binary.mime); res.end(Buffer.from(result.$binary.base64, 'base64')); }
        else res.end(JSON.stringify(result));
      } catch (error) { errors.push(error.message); res.statusCode = 400; res.end(JSON.stringify({ error: error.message })); }
    })();
    requests.add(work); void work.finally(() => requests.delete(work));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}`;
  const dom = new JSDOM('<body><main></main></body>', { url: address, pretendToBeVisual: true, runScripts: 'outside-only' });
  const urls = new Set();
  dom.window.URL.createObjectURL = blob => { assert.equal(blob.type, 'image/jpeg'); const url = URL.createObjectURL(blob); urls.add(url); return url; };
  dom.window.URL.revokeObjectURL = url => { urls.delete(url); URL.revokeObjectURL(url); };
  dom.window.fetch = (url, options = {}) => {
    const controller = new AbortController(), signal = options.signal, abort = () => controller.abort();
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    return fetch(new URL(url, address), { ...options, signal: controller.signal }).finally(() => signal?.removeEventListener('abort', abort));
  };
  const { bundle, createPanelContext, Lifecycle } = dom.window.eval(browser.outputFiles[0].text + '\nvisualPanelFixture');
  const lifecycle = new Lifecycle(error => errors.push(error.message));
  const { document } = dom.window, root = document.querySelector('main');
  const ctx = createPanelContext({ pageId: 'world:delta', panelId: 'observer', root, lifecycle, overlayHost: document.body,
    doc: document, memo: { get: (_key, fallback) => fallback, set() {} }, refresh: async () => {},
    addLeaveGuard: () => ({ dispose() {} }), mountSlot: async () => ({ dispose() {} }),
    createSocket() { throw new Error('Unexpected stream'); }, wsUrl: path => address + path, onError: error => errors.push(error.message),
  });
  t.after(async () => {
    imageGate?.release(); lifecycle.dispose(); await delay(20); await Promise.allSettled([...requests]); await world.stop();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); dom.window.close();
    for (const url of urls) URL.revokeObjectURL(url);
    const checked = resolve(directory);
    assert.ok(checked.startsWith(prefix) && !checked.slice(prefix.length).includes(sep));
    await rm(checked, { recursive: true, force: true });
  });
  bundle.panels.observer.mount(ctx);
  const el = selector => { const value = root.querySelector(selector); assert.ok(value, selector); return value; };
  await until(() => el('[data-observer-overall]').dataset.observerOverall !== 'loading', 'Panel did not load');
  el('[data-open-setup]').click();
  return { world, frame, original, el, root, methods, operations, errors, urls, lifecycle, invoke,
    read: async () => JSON.parse(await readFile(configPath, 'utf8')).worlds.delta,
    async capture() { el(action('suggest')).click(); await until(() => !['idle', 'countdown', 'loading'].includes(el(statusSelector).dataset.calibrationStatus), 'Calibration result did not reach the UI'); },
    pressHotkey() { assert.ok(pressHotkey); pressHotkey(); },
    holdImage() { let release; const promise = new Promise(resolve => { release = resolve; }); return imageGate = { entered: false, promise, release }; },
  };
}

test('visual candidates show only control boxes and enter manual calibration on the same screenshot without saving', async t => {
  const p = await panel(t);
  await p.capture();
  assert.equal(p.el(statusSelector).dataset.calibrationStatus, 'visual-candidate');
  assert.equal(p.el(statusSelector).textContent, calibrationVisualText('zh').candidate);
  const quick = p.el('.delta-quick-preview');
  const candidates = [...quick.querySelectorAll('[data-calibration-candidate]')];
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].style.left, `${visual.candidates[0].controlBox.x * 100}%`);
  assert.equal(candidates[0].style.width, `${visual.candidates[0].controlBox.width * 100}%`);
  assert.ok([...quick.querySelectorAll('[data-calibration-region]')].every(box => !visible(box)));
  assert.equal(visible(p.el(action('manual'))), true);
  assert.deepEqual(await p.read(), p.original);
  p.el(action('manual')).click();
  await until(() => visible(p.el('.delta-calibration-surface img')), 'Manual screenshot did not open');
  assert.equal(p.el('.delta-calibration-surface img').dataset.frameId, p.frame.frameId);
  assert.equal(p.root.querySelectorAll('.delta-calibration-surface [data-calibration-candidate]').length, 2);
  assert.deepEqual(p.methods.filter(entry => entry.method === 'detectionPreview').map(entry => entry.args), [[p.frame.frameId]]);
  assert.equal(p.operations.includes('calibration-preview'), false, 'Manual handoff must not capture a new frame');
  assert.deepEqual(await p.read(), p.original);
  assert.deepEqual(p.errors, []);
});

for (const assisted of [false, true]) test((assisted ? 'visual assistance' : 'ordinary OCR') + ' reports saved areas with the matching result text', async t => {
  const p = await panel(t, { status: 'ready', assisted });
  await p.capture();
  assert.equal(p.el(statusSelector).dataset.calibrationStatus, 'saved');
  assert.equal(p.el(statusSelector).textContent, assisted ? calibrationVisualText('zh').saved : calibrationText('zh').saved);
  assert.deepEqual([...p.el('.delta-quick-preview').querySelectorAll('[data-calibration-region]')].filter(visible).map(box => box.dataset.calibrationRegion),
    ['feed', 'personal', 'items', 'context']);
  assert.equal(p.root.querySelectorAll('[data-calibration-candidate]').length, 0);
  const saved = await p.read();
  assert.ok(saved.detection.calibration && saved.loot.calibration);
  assert.deepEqual(p.errors, []);
});

test('closing a candidate preview clears candidate boxes and leaves saved calibration intact', async t => {
  const p = await panel(t);
  await p.capture();
  assert.ok(p.urls.size > 0);
  p.el(action('cancel')).click();
  assert.equal(p.el(statusSelector).dataset.calibrationStatus, 'idle');
  assert.equal(p.root.querySelectorAll('[data-calibration-candidate]').length, 0);
  assert.equal(p.urls.size, 0);
  assert.deepEqual(await p.read(), p.original);
});

test('hotkey candidate results render as unsaved controls and preserve configuration', async t => {
  const p = await panel(t);
  p.pressHotkey();
  await until(() => p.el(statusSelector).dataset.calibrationStatus === 'visual-candidate', 'Hotkey candidate did not render');
  assert.equal(p.el(statusSelector).textContent, calibrationVisualText('zh').candidate);
  assert.equal(p.root.querySelectorAll('.delta-quick-preview [data-calibration-candidate]').length, 2);
  assert.ok([...p.el('.delta-quick-preview').querySelectorAll('[data-calibration-region]')].every(box => !visible(box)));
  assert.deepEqual(await p.read(), p.original);
  assert.equal(p.methods.some(entry => entry.method === 'calibrationApply'), false);
});

test('disposing during candidate image loading ignores the late response and releases preview URLs', async t => {
  const p = await panel(t), gate = p.holdImage();
  p.pressHotkey();
  await until(() => gate.entered, 'Candidate image request did not reach the delayed response');
  p.lifecycle.dispose(); gate.release();
  await delay(100);
  assert.equal(p.urls.size, 0);
  assert.equal(p.root.querySelectorAll('[data-calibration-candidate]').length, 0);
  assert.deepEqual(await p.read(), p.original);
});

test('cancelling during candidate image loading ignores the late result and preserves saved calibration', async t => {
  const p = await panel(t), gate = p.holdImage();
  p.el(action('suggest')).click();
  await until(() => gate.entered, 'Candidate image request did not reach the delayed response');
  assert.equal(p.el(statusSelector).dataset.calibrationStatus, 'loading');
  p.el(action('cancel')).click();
  await until(() => p.el(statusSelector).dataset.calibrationStatus === 'idle' && !p.el(action('suggest')).disabled, 'Cancellation did not finish');
  gate.release(); await delay(100);
  assert.equal(p.el(statusSelector).dataset.calibrationStatus, 'idle');
  assert.equal(p.urls.size, 0);
  assert.equal(p.root.querySelectorAll('[data-calibration-candidate]').length, 0);
  assert.deepEqual(await p.read(), p.original);
});

test('excluded visual scenes retain the failure reason and never draw candidate or observation boxes', async t => {
  const p = await panel(t, { status: 'scene-unrecognized', reason: 'excluded-scene' });
  await p.capture();
  assert.equal(p.el(statusSelector).dataset.calibrationStatus, 'scene-unrecognized');
  assert.equal(p.el(statusSelector).textContent, calibrationVisualText('zh').reasons['excluded-scene']);
  assert.equal(p.root.querySelectorAll('[data-calibration-candidate]').length, 0);
  assert.ok([...p.el('.delta-quick-preview').querySelectorAll('[data-calibration-region]')].every(box => !visible(box)));
  assert.deepEqual(await p.read(), p.original);
});
