import type { Language } from 'cortico/core/language.ts';
import type { WebUi } from 'cortico/web/shared/client-panel.ts';
import type { DeltaCalibrationVisualCandidate } from '../protocol.ts';
import { calibrationVisualText } from './strings-calibration-visual.ts';

export function calibrationCandidates(ui: WebUi, language: Language) {
  const T = calibrationVisualText(language);
  const overlay = ui.h('div', 'delta-visual-candidate-layer');
  overlay.setAttribute('aria-hidden', 'true');
  const legend = ui.h('ul', 'delta-quick-legend delta-visual-candidate-legend');
  const hint = ui.h('p', 'delta-note', T.hint);
  hint.dataset.calibrationCandidateHint = '';
  function draw(candidates: readonly DeltaCalibrationVisualCandidate[] = []): void {
    overlay.replaceChildren(); legend.replaceChildren();
    overlay.hidden = legend.hidden = hint.hidden = candidates.length === 0;
    for (const [index, candidate] of candidates.entries()) {
      const box = ui.h('div', 'delta-quick-region delta-visual-candidate');
      box.dataset.calibrationCandidate = candidate.kind;
      const marker = ui.h('span', 'delta-quick-marker', String(index + 1));
      const { x, y, width, height } = candidate.controlBox;
      box.style.left = `${x * 100}%`; box.style.top = `${y * 100}%`;
      box.style.width = `${width * 100}%`; box.style.height = `${height * 100}%`;
      box.append(marker); overlay.append(box);
      const item = ui.h('li');
      item.append(marker.cloneNode(true), T[candidate.kind]);
      legend.append(item);
    }
  }
  draw();
  return { overlay, legend, hint, draw };
}
