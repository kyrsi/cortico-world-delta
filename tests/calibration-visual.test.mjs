import assert from 'node:assert/strict';
import test from 'node:test';
import { detectCalibrationEvidence } from '../src/calibration-anchors.ts';
import { CALIBRATION_VISUAL_LIMITS, findVisualCalibrationCandidates, visualCandidateMetadata } from '../src/calibration-visual.ts';

function screen({ empty = false, duplicate = false } = {}) {
  const width = 1024, height = 576, bgra = new Uint8Array(width * height * 4).fill(20);
  const fill = (x, y, w, h, color) => {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) bgra.set([...color, 255], (row * width + col) * 4);
  };
  const ink = (x, y, w, h, color) => { for (let at = 0; at < w; at += 6) fill(x + at, y, Math.min(3, w - at), h, color); };
  fill(190, 88, 90, 3, [30, 190, 60]);
  fill(780, 465, 170, 46, [30, 190, 60]);
  if (!empty) {
    ink(202, 65, 65, 18, [20, 20, 230]);
    ink(810, 480, 90, 18, [230, 20, 20]);
  }
  if (duplicate) {
    fill(65, 115, 85, 3, [30, 190, 60]);
    ink(77, 91, 60, 17, [20, 20, 230]);
  }
  return { width, height, bgra };
}

function reader({ miss = false, broad = false, matching = false, action = '行前备战', onRead } = {}) {
  const reads = [];
  return { reads, async recognizeLayout(frame) {
    reads.push({ width: frame.width, height: frame.height });
    onRead?.(frame);
    const lines = [];
    if (!miss && (broad || frame.height <= 200)) {
      for (const [kind, channel] of [['start', 2], ['actions', 0]]) {
        let left = frame.width, top = frame.height, right = -1, bottom = -1;
        for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
          const at = (y * frame.width + x) * 4;
          if (frame.bgra[at + channel] > 180 && frame.bgra[at + 1] < 70 && frame.bgra[at + 2 - channel] < 70) {
            left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
          }
        }
        if (right < left) continue;
        const text = kind === 'start' ? '开始游戏' : action;
        const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
        lines.push({ text, box, words: [{ text, box }] });
      }
    }
    if (matching) {
      const text = '正在匹配', box = { x: 1, y: 1, width: 60, height: 15 };
      lines.push({ text, box, words: [{ text, box }] });
    }
    return { width: frame.width, height: frame.height, lines, truncated: false };
  } };
}

test('visual controls require text texture and return bounded distinct full-frame metadata', () => {
  const frame = screen(), result = findVisualCalibrationCandidates(frame, '16:9');
  assert.ok(result.pair);
  assert.equal(result.ambiguous, false);
  assert.ok(result.scanPixels <= CALIBRATION_VISUAL_LIMITS.maxScanPixels);
  for (const kind of ['start', 'actions']) assert.ok(result.candidates.filter(candidate => candidate.kind === kind).length <= CALIBRATION_VISUAL_LIMITS.maxCandidatesPerCorner);
  for (const candidate of result.candidates) {
    const metadata = visualCandidateMetadata(candidate, frame);
    for (const box of [metadata.viewport, metadata.controlBox, metadata.textCrop]) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0);
      assert.ok(box.x + box.width <= 1 && box.y + box.height <= 1);
    }
  }
  assert.equal(findVisualCalibrationCandidates(screen({ empty: true }), '16:9').pair, null);
});

test('visual local rereads recover original measured ink after broad and preset OCR both miss', async () => {
  const frame = screen();
  assert.equal((await detectCalibrationEvidence(frame, '16:9', reader(), { visualFallback: false })).match, null);
  const result = await detectCalibrationEvidence(frame, '16:9', reader());
  assert.equal(result.match?.scene, 'preparation');
  assert.equal(result.visual?.reason, null);
  assert.ok(result.visual.ocrCalls > 0 && result.visual.ocrCalls <= CALIBRATION_VISUAL_LIMITS.maxOcrCalls);
  assert.ok(Math.abs(result.match.start.x * frame.width - 202) <= 2);
  assert.ok(Math.abs(result.match.start.y * frame.height - 65) <= 2);
  assert.ok(Math.abs(result.match.actions.x * frame.width - 810) <= 2);
  const control = result.visual.candidates.find(candidate => candidate.kind === 'start').controlBox;
  assert.notDeepEqual(result.match.start, control);
});

test('unreadable controls remain candidates after at most four shared extra OCR reads', async () => {
  const frame = screen(), baseline = reader({ miss: true }), fallback = reader({ miss: true });
  await detectCalibrationEvidence(frame, '16:9', baseline, { visualFallback: false });
  const result = await detectCalibrationEvidence(frame, '16:9', fallback);
  assert.equal(result.match, null);
  assert.equal(result.visual.reason, 'text-unconfirmed');
  assert.equal(result.visual.ocrCalls, fallback.reads.length - baseline.reads.length);
  assert.equal(result.visual.ocrCalls, CALIBRATION_VISUAL_LIMITS.maxOcrCalls);
  const extra = fallback.reads.slice(baseline.reads.length);
  assert.equal(result.visual.ocrPixels, extra.reduce((pixels, frame) => pixels + frame.width * frame.height, 0));
  assert.ok(extra.every(frame => frame.width * frame.height <= 1_750_000));
  assert.ok(result.visual.ocrPixels <= CALIBRATION_VISUAL_LIMITS.maxOcrPixels);
});

test('the existing OCR success path returns before any visual scan or added reread', async () => {
  const a = reader({ broad: true }), b = reader({ broad: true }), frame = screen();
  const baseline = await detectCalibrationEvidence(frame, '16:9', a, { visualFallback: false });
  const result = await detectCalibrationEvidence(frame, '16:9', b);
  assert.equal(result.match?.scene, 'preparation');
  assert.deepEqual(result, baseline);
  assert.equal(result.visual, undefined);
  assert.deepEqual(b.reads, a.reads);
});

test('recognized matchmaking blocks visual candidates before scanning', async () => {
  const result = await detectCalibrationEvidence(screen(), '16:9', reader({ matching: true }));
  assert.equal(result.match, null);
  assert.equal(result.visual.reason, 'excluded-scene');
  assert.equal(result.visual.scanPixels, 0);
  assert.equal(result.visual.ocrCalls, 0);
  assert.deepEqual(result.visual.candidates, []);
});

test('a different-mode action discovered in a local reread cannot become preparation', async () => {
  const result = await detectCalibrationEvidence(screen(), '16:9', reader({ action: '开始行动' }));
  assert.equal(result.match, null);
  assert.equal(result.visual.reason, 'excluded-scene');
  assert.ok(result.visual.ocrCalls > 0);
});

test('two distinct navigation controls reject an ambiguous pair without extra OCR', async () => {
  const result = await detectCalibrationEvidence(screen({ duplicate: true }), '16:9', reader({ miss: true }));
  assert.equal(result.match, null);
  assert.equal(result.visual.reason, 'ambiguous');
  assert.equal(result.visual.ocrCalls, 0);
});

test('the original OCR and visual fallback consume one absolute recognition deadline', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const ocr = reader({ miss: true, onRead: () => { now += 30_000; } });
  const result = await detectCalibrationEvidence(screen(), '16:9', ocr, { deadline: now + 60_000 });
  assert.equal(result.match, null);
  assert.equal(result.visual.reason, 'budget-exhausted');
  assert.equal(result.visual.scanPixels, 0);
  assert.equal(ocr.reads.length, 2);
});

test('cancellation between OCR reads stops before visual work and never returns measured anchors', async () => {
  const controller = new AbortController(), ocr = reader({ onRead: () => controller.abort() });
  await assert.rejects(detectCalibrationEvidence(screen(), '16:9', ocr, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(ocr.reads.length, 1);
});

test('large connected components check cancellation during their traversal', () => {
  const width = 960, height = 540, bgra = new Uint8Array(width * height * 4);
  for (let at = 0; at < bgra.length; at += 4) bgra.set([30, 190, 60, 255], at);
  let checks = 0;
  assert.throws(() => findVisualCalibrationCandidates({ width, height, bgra }, '16:9', () => {
    if (++checks === 45) throw new Error('cancelled traversal');
  }), /cancelled traversal/);
});
