import assert from 'node:assert/strict';
import test from 'node:test';
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import { createOcr } from '../src/ocr.ts';

function helper(t) {
  const child = new EventEmitter();
  Object.assign(child, { pid: 1, exitCode: null, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  let kills = 0;
  const exit = () => { if (child.exitCode === null) { child.exitCode = 0; child.emit('exit', 0); } };
  child.kill = () => { kills++; exit(); return true; };
  child.stdin.on('finish', exit);
  const mock = t.mock.method(cp, 'spawn', () => child);
  syncBuiltinESMExports();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); t.mock.timers.reset(); });
  return { child, kills: () => kills };
}

test('a 13-second Windows OCR cold start completes without being killed at eight seconds', { skip: process.platform !== 'win32' }, async t => {
  const { child, kills } = helper(t);
  const pending = createOcr('zh-CN');
  t.mock.timers.tick(13_000);
  child.stdout.write(JSON.stringify({ kind: 'ready', availableLanguages: ['zh-Hans-CN'], language: 'zh-Hans-CN' }) + '\n');
  const ocr = await pending;
  assert.equal(ocr.language, 'zh-Hans-CN');
  assert.equal(kills(), 0);
  await ocr.close();
  assert.equal(child.exitCode, 0);
});

test('an OCR helper that never starts is still terminated and reports a retryable timeout', { skip: process.platform !== 'win32' }, async t => {
  const { child, kills } = helper(t);
  const pending = createOcr('zh-CN');
  const rejected = assert.rejects(pending, { message: 'Windows OCR timed out' });
  t.mock.timers.tick(20_001);
  await rejected;
  assert.equal(kills(), 1);
  assert.equal(child.exitCode, 0);
});
