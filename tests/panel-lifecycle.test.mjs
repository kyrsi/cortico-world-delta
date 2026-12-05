import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { DeltaWorld, DELTA_DEFAULTS } from '../src/index.ts';
import { displays } from './fixtures/dual-display-source.mjs';

const browser = await build({
  stdin: { contents: `export { default as bundle } from './src/console/client.ts';
    export { createPanelContext } from 'cortico/web/client/webui-pages/context.ts';
    export { Lifecycle } from 'cortico/web/client/core/lifecycle.ts';`,
  resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'browser', format: 'iife', globalName: 'panelFixture', write: false, loader: { '.css': 'empty' },
});

async function until(predicate, message) {
  const deadline = Date.now() + 3000;
  while (!predicate() && Date.now() < deadline) await delay(10);
  assert.ok(predicate(), typeof message === 'function' ? message() : message);
}

async function panel(t, { pending = false } = {}) {
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = true;
  cfg.detection.enabled = true;
  cfg.detection.language = 'zh-CN';
  let releaseDisplays, authorizing = false, cleanups = 0;
  const world = new DeltaWorld({ cfg, persist: patch => Object.assign(cfg, patch), standalone: {
    frameSourceModule: new URL('./fixtures/dual-display-source.mjs', import.meta.url).href,
    listDisplays: () => pending && authorizing ? new Promise(resolve => { releaseDisplays = () => resolve(displays); }) : Promise.resolve(displays),
  } });
  const call = (method, args = []) => world.webUi('zh').invoke('observer', method, args);
  await world.start({ modelFacts: { accepts: () => true }, log: { warn() {}, child() { return this; } } });
  const requests = new Set();
  const server = createServer((req, res) => {
    const operation = (async () => {
      try {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/api/webui/manifest') {
          res.end(JSON.stringify({ providers: [{ id: 'world:delta', availability: 'active' }] }));
          return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const method = decodeURIComponent(req.url.split('/').at(-1));
        if (method === 'grantStandalone') authorizing = true;
        const result = await call(method, JSON.parse(Buffer.concat(chunks).toString()).args);
        if (method === 'cancelCalibration') cleanups++;
        res.end(JSON.stringify(result));
      } catch (error) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: error.message }));
      }
    })();
    requests.add(operation);
    void operation.finally(() => requests.delete(operation));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}`;
  const dom = new JSDOM('<body><main></main></body>', { url: address, pretendToBeVisual: true, runScripts: 'outside-only' });
  dom.window.fetch = (url, options = {}) => {
    const controller = new AbortController(), signal = options.signal;
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    return fetch(new URL(url, address), { ...options, signal: controller.signal })
      .finally(() => signal?.removeEventListener('abort', abort));
  };
  const { bundle, createPanelContext, Lifecycle } = dom.window.eval(browser.outputFiles[0].text + '\npanelFixture');
  const errors = [], lifecycle = new Lifecycle(error => errors.push(error));
  const { document } = dom.window, root = document.querySelector('main');
  const ctx = createPanelContext({ pageId: 'world:delta', panelId: 'observer', root, lifecycle, overlayHost: document.body,
    doc: document, memo: { get: (_key, fallback) => fallback, set() {} }, refresh: async () => {},
    addLeaveGuard: () => ({ dispose() {} }), mountSlot: async () => ({ dispose() {} }),
    createSocket() { throw new Error('Unexpected stream'); }, wsUrl: path => address + path, onError: error => errors.push(error),
  });
  t.after(async () => {
    lifecycle.dispose();
    releaseDisplays?.();
    await Promise.allSettled([...requests]);
    await world.stop();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    dom.window.close();
  });
  bundle.panels.observer.mount(ctx);
  const el = selector => { const value = root.querySelector(selector); assert.ok(value, selector); return value; };
  await until(() => !el('[data-observer-play]').disabled, () => 'panel should load: ' + el('[data-observer-overall]').textContent);
  el('[data-open-setup]').click();
  const select = el('.delta-screen-permission select');
  await until(() => select.options.length > 1, 'screen list should load');
  select.value = displays[0].id;
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  el('[data-source-grant]').click();
  await until(() => pending ? !!releaseDisplays : world.state().standaloneGranted, 'screen authorization should start');
  return { world, lifecycle, errors, release: () => releaseDisplays?.(), requests, cleanups: () => cleanups };
}

test('unmount keeps completed screen authorization without starting observation', async t => {
  const p = await panel(t);
  assert.equal(p.world.state().configuredDisplayId, displays[0].id);
  p.lifecycle.dispose();
  await until(() => p.cleanups() === 1, 'leaving the panel must complete preview cleanup');
  const state = p.world.state();
  assert.equal(state.standaloneGranted, true);
  assert.equal(state.calibrationDisplayId, null);
  assert.equal(state.intent, 'stopped'); assert.equal(state.worker.pid, null); assert.equal(state.worker.captures, 0);
  assert.deepEqual(p.errors, []);
});

test('unmount cancels a screen authorization still waiting for display enumeration', async t => {
  const p = await panel(t, { pending: true });
  assert.equal(p.world.state().actions.stop, true);
  p.lifecycle.dispose();
  await until(() => !p.world.state().actions.stop, 'leaving the panel must cancel the pending permission request');
  p.release();
  await Promise.allSettled([...p.requests]);
  const state = p.world.state();
  assert.equal(state.calibrationDisplayId, null); assert.equal(state.standaloneGranted, false);
  assert.equal(state.intent, 'stopped'); assert.equal(state.worker.pid, null); assert.equal(state.worker.captures, 0);
  assert.deepEqual(p.errors, []);
});
