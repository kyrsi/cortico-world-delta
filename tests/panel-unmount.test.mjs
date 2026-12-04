import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { DeltaWorld, DELTA_DEFAULTS } from '../src/index.ts';
import { displays } from './fixtures/dual-display-source.mjs';

const compiled = await build({
  stdin: { contents: `export { default as panel } from './src/console/client.ts';
    export { createPanelContext } from 'cortico/web/client/webui-pages/context.ts';
    export { Lifecycle } from 'cortico/web/client/core/lifecycle.ts';`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, format: 'iife', globalName: 'panelHarness', platform: 'browser', write: false,
  loader: { '.css': 'empty' },
});

async function until(predicate, label) {
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail(label);
}

async function mount(t, listDisplays = async () => displays) {
  const cfg = structuredClone(DELTA_DEFAULTS);
  cfg.enabled = true;
  const world = new DeltaWorld({ cfg, persist(patch) { Object.assign(cfg, patch); }, standalone: { listDisplays,
    frameSourceModule: new URL('./fixtures/dual-display-source.mjs', import.meta.url).href } });
  await world.start({ modelFacts: { accepts: () => true }, log: { warn() {}, child() { return this; } } });
  let cleanups = 0;
  const server = createServer(async (req, res) => {
    try {
      let result;
      if (req.url === '/api/webui/manifest') result = { providers: [{ id: 'world:delta', availability: 'active' }] };
      else {
        const method = decodeURIComponent(req.url.split('/').at(-1));
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const { args = [] } = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        result = await world.webUi('en').invoke('observer', method, args);
        if (method === 'cancelCalibration') cleanups++;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dom = new JSDOM('<html lang="en"><body><main></main><aside></aside></body></html>', {
    url: origin, pretendToBeVisual: true, runScripts: 'outside-only',
  });
  dom.window.fetch = (url, options = {}) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener('abort', abort, { once: true });
    return fetch(new URL(url, origin), { ...options, signal: controller.signal })
      .finally(() => options.signal?.removeEventListener('abort', abort));
  };
  dom.window.URL.createObjectURL = URL.createObjectURL;
  dom.window.URL.revokeObjectURL = URL.revokeObjectURL;
  const { panel, createPanelContext, Lifecycle } = dom.window.eval(compiled.outputFiles[0].text + '\npanelHarness');
  const lifecycle = new Lifecycle();
  const ctx = createPanelContext({ pageId: 'world:delta', panelId: 'observer',
    root: dom.window.document.querySelector('main'), overlayHost: dom.window.document.querySelector('aside'),
    doc: dom.window.document, lifecycle, refresh: async () => {},
    addLeaveGuard: () => ({ dispose() {} }), memo: { get: (_key, fallback) => fallback, set() {} },
    createSocket() { throw new Error('Unexpected stream'); }, wsUrl: value => value,
    onError() {}, mountSlot: async () => ({ dispose() {} }),
  });
  panel.panels.observer.mount(ctx);
  t.after(async () => {
    lifecycle.dispose();
    dom.window.close();
    await world.stop();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return { world, ctx, lifecycle, cleanups: () => cleanups };
}

test('unmount sends cleanup through the real panel transport after its request signal aborts', async t => {
  const p = await mount(t);
  await p.ctx.invoke('prepareCalibration', ['primary']);
  assert.equal(p.world.state().calibrationDisplayId, 'primary');
  p.lifecycle.dispose();
  await until(() => p.cleanups() === 1, 'Unmount cleanup did not reach the World');
  assert.equal(p.world.state().calibrationDisplayId, null);
  assert.equal(p.world.state().worker.pid, null);
});

test('unmount cancels a pending screen grant before display enumeration completes', async t => {
  let release, enumerating = false;
  const p = await mount(t, () => new Promise(resolve => { enumerating = true; release = resolve; }));
  const pending = p.ctx.invoke('prepareCalibration', ['primary']).catch(() => null);
  await until(() => enumerating, 'Display enumeration did not start');
  p.lifecycle.dispose();
  await until(() => p.cleanups() === 1, 'Unmount cleanup did not cancel the pending grant');
  release(displays);
  await pending;
  await delay(50);
  assert.equal(p.world.state().calibrationDisplayId, null);
  assert.equal(p.world.state().worker.pid, null);
});
