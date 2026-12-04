import assert from 'node:assert/strict';
import test from 'node:test';
import { detectCalibrationAnchors } from '../src/calibration-anchors.ts';
import { confirmedPreparationText, preparationTextCandidates } from '../src/preparation-text.ts';

function textLine(text) {
  const box = { x: 20, y: 10, width: text.length * 14, height: 18 };
  return { text, box, words: [{ text, box }] };
}

test('V3 recognizes observed OCR substitutions but keeps two characters as candidates', () => {
  for (const text of ['坍始游戏', '开始游难', '行前循战', '行前备找']) {
    const candidates = preparationTextCandidates(textLine(text));
    assert.equal(candidates.length, 1, text);
    assert.equal(candidates[0].matched, 3, text);
    assert.equal(confirmedPreparationText(candidates[0]), true, text);
  }
  for (const text of ['开游', '行战']) {
    const candidate = preparationTextCandidates(textLine(text))[0];
    assert.equal(candidate.matched, 2);
    assert.equal(confirmedPreparationText(candidate), false);
  }
});

test('V3 does not join separate menu labels or extract a target from a sentence', () => {
  const first = textLine('开始').words[0], last = { text: '游戏', box: { x: 220, y: 10, width: 28, height: 18 } };
  const found = preparationTextCandidates({ text: '开始 游戏', box: { x: 20, y: 10, width: 228, height: 18 }, words: [first, last] });
  assert.ok(found.every(candidate => candidate.matched === 2));
  assert.deepEqual(preparationTextCandidates(textLine('请点击开始游戏')), []);
  assert.deepEqual(preparationTextCandidates(textLine('戏游始开')), []);
});

function screen({ chat = false } = {}) {
  const width = 1200, height = 675, bgra = new Uint8Array(width * height * 4).fill(20);
  function fill(x, y, w, h, color) {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) bgra.set([...color, 255], (row * width + col) * 4);
  }
  // Distinct inks let the fake OCR measure text in whatever crop/scale it actually receives.
  fill(90, chat ? 600 : 28, 48, 16, [7, 11, 250]);
  fill(985, 597, 64, 18, [250, 11, 7]);
  return { width, height, bgra };
}

function reader({ weakOnly = false, matching = false } = {}) {
  const reads = [];
  return { reads, async recognizeLayout(frame) {
    const lines = [];
    for (const [kind, channel] of [['start', 2], ['solo', 0]]) {
      let x0 = frame.width, y0 = frame.height, x1 = -1, y1 = -1;
      for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
        const at = (y * frame.width + x) * 4;
        if (frame.bgra[at + channel] > 200 && frame.bgra[at + 1] < 40 && frame.bgra[at + (2 - channel)] < 40) {
          x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        }
      }
      if (x1 < x0) continue;
      const weak = weakOnly || frame.height > 200;
      const text = kind === 'start' ? weak ? '开游' : '坍始游戏' : weak ? '行战' : '行前循战';
      const box = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
      lines.push({ text, box, words: [{ text, box }] });
    }
    if (matching) {
      const text = '正在匹配', box = { x: 1, y: 1, width: 60, height: 15 };
      lines.push({ text, box, words: [{ text, box }] });
    }
    reads.push({ width: frame.width, height: frame.height, texts: lines.map(l => l.text) });
    return { width: frame.width, height: frame.height, lines, truncated: false };
  } };
}

test('V3 re-reads two-character candidates and accepts measured three-of-four anchors', async () => {
  const frame = screen(), ocr = reader();
  const result = await detectCalibrationAnchors(frame, '16:9', ocr);
  assert.equal(result?.scene, 'preparation');
  assert.ok(Math.abs(result.start.x - 90 / 1200) < .01);
  assert.ok(Math.abs(result.actions.x - 985 / 1200) < .01);
  assert.ok(ocr.reads.some(r => r.texts.includes('开游')));
  assert.ok(ocr.reads.some(r => r.height < 200 && r.texts.includes('坍始游戏')));
});

test('V3 leaves unresolved two-character candidates for manual calibration', async () => {
  assert.equal(await detectCalibrationAnchors(screen(), '16:9', reader({ weakOnly: true })), null);
});

test('V3 does not turn matching words in the bottom-left chat area into a start anchor', async () => {
  assert.equal(await detectCalibrationAnchors(screen({ chat: true }), '16:9', reader()), null);
});

test('V3 keeps matchmaking screens out of preparation calibration', async () => {
  assert.equal(await detectCalibrationAnchors(screen(), '16:9', reader({ matching: true })), null);
});

test('V3 accepts a two-player preparation button alongside the gear control', async () => {
  for (const label of ['出发[1/2]', '出发[2/2]', '出发[1/3]']) {
    const original = reader();
    const ocr = { async recognizeLayout(frame) {
      const layout = await original.recognizeLayout(frame);
      layout.lines = layout.lines.flatMap(line => {
        if (!line.text.startsWith('行')) return [line];
        const { x, y, width, height } = line.box;
        return [
          { text: '配装', box: { x, y, width: width / 3, height } },
          { text: label, box: { x: x + width / 2, y, width: width / 2, height } },
        ].map(value => ({ ...value, words: [value] }));
      });
      return layout;
    } };
    const result = await detectCalibrationAnchors(screen(), '16:9', ocr);
    assert.equal(result?.scene, 'preparation', label);
    assert.ok(result.actions.x > .8, label);
  }
});
