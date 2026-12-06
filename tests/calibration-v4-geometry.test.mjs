import assert from 'node:assert/strict';
import test from 'node:test';
import { findVisualCalibrationCandidates, visualCandidateMetadata } from '../src/calibration-visual.ts';

function corners(actionsX) {
  const width = 1600, height = 900, bgra = new Uint8Array(width * height * 4);
  const fill = (x, y, w, h, color) => {
    for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++)
      bgra.set([...color, 255], (row * width + column) * 4);
  };
  fill(0, 0, width, height, [24, 24, 24]);
  const start = { x: 260, y: 70, width: 35, height: 3 };
  fill(start.x, start.y, start.width, start.height, [80, 190, 30]);
  for (let x = start.x + 2; x < start.x + start.width - 2; x += 6) fill(x, 54, 3, 12, [235, 235, 235]);
  fill(actionsX, 780, 120, 50, [80, 190, 30]);
  for (let x = actionsX + 20; x < actionsX + 100; x += 14) fill(x, 794, 6, 22, [20, 20, 20]);
  return { frame: { width, height, bgra }, start };
}

test('V4 never combines a start found only in the ratio viewport with actions found only in the full frame', () => {
  const { frame } = corners(1460);
  const result = findVisualCalibrationCandidates(frame, '4:3');
  const start = result.candidates.find(candidate => candidate.kind === 'start');
  const actions = result.candidates.find(candidate => candidate.kind === 'actions');
  assert.ok(start && actions, 'The counterexample must contain both individually detectable controls');
  assert.notDeepEqual(start.viewport, actions.viewport);
  assert.equal(start.viewport.x, 200);
  assert.equal(actions.viewport.x, 0);
  assert.equal(result.pair, null);
  assert.equal(result.ambiguous, false);
});

test('V4 same-viewport controls retain their original image coordinates after the viewport offset and downscale', () => {
  const { frame, start } = corners(1120);
  const result = findVisualCalibrationCandidates(frame, '4:3');
  assert.ok(result.pair);
  const [startControl, actionsControl] = result.pair;
  assert.deepEqual(startControl.viewport, actionsControl.viewport);
  assert.equal(startControl.viewport.x, 200);
  const metadata = visualCandidateMetadata(startControl, frame);
  assert.equal(metadata.viewport.x, 200 / frame.width);
  assert.ok(Math.abs(metadata.controlBox.x * frame.width - start.x) <= 2,
    'The candidate must be restored to the original image once, without adding the viewport offset twice');
  const inkCenter = { x: (start.x + start.width / 2) / frame.width, y: 60 / frame.height };
  assert.ok(metadata.textCrop.x <= inkCenter.x && metadata.textCrop.x + metadata.textCrop.width >= inkCenter.x);
  assert.ok(metadata.textCrop.y <= inkCenter.y && metadata.textCrop.y + metadata.textCrop.height >= inkCenter.y);
  for (const candidate of result.candidates) {
    const boxes = visualCandidateMetadata(candidate, frame);
    for (const box of [boxes.viewport, boxes.controlBox, boxes.textCrop]) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0);
      assert.ok(box.x + box.width <= 1 && box.y + box.height <= 1);
    }
  }
});
