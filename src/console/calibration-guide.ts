import type { Language } from 'cortico/core/language.ts';
import type { WebUi } from 'cortico/web/shared/client-panel.ts';
import { PREPARATION_REFERENCE_REGIONS } from '../calibration-preset.ts';
import { detectionText } from './strings-detection.ts';
import { lootText } from './strings-loot.ts';
import { calibrationText } from './strings-calibration.ts';
import { calibrationGuideText } from './strings-calibration-guide.ts';

/** Published PC lobby image. The panel loads it from the source; it is not stored in this repository. */
export const PREPARATION_EXAMPLE_URL = 'https://i.17173cdn.com/2fhnvk/YWxqaGBf/cms3/HcRMkbbsbeaDnuk.png';
export const PREPARATION_EXAMPLE_CREDIT = 'https://news.17173.com/content/06242024/102401986.shtml';

export function calibrationGuide(ui: WebUi, language: Language): HTMLElement {
  const T = calibrationGuideText(language);
  const D = detectionText(language), L = lootText(language), C = calibrationText(language);
  const details = ui.h('details', 'delta-calibration-guide');
  const summary = ui.h('summary', null, T.summary);
  function shot(): HTMLImageElement {
    const image = ui.h('img', 'delta-calibration-example-image');
    image.src = PREPARATION_EXAMPLE_URL;
    image.alt = T.alt;
    image.width = 1080;
    image.height = 595;
    image.loading = 'lazy';
    image.decoding = 'async';
    return image;
  }
  const clean = ui.h('figure', 'delta-calibration-example');
  const cleanCaption = ui.h('figcaption');
  cleanCaption.append(ui.h('h5', 'delta-channel-title', T.preparation), ui.h('p', 'delta-note', T.hint));
  clean.append(shot(), cleanCaption);
  const marked = ui.h('figure', 'delta-calibration-example');
  const surface = ui.h('div', 'delta-quick-preview-surface');
  surface.append(shot());
  const legend = ui.h('ul', 'delta-quick-legend');
  for (const { key, label, area } of [
    { key: 'feed', label: D.feed, area: PREPARATION_REFERENCE_REGIONS.combat.roi },
    { key: 'personal', label: C.personal, area: PREPARATION_REFERENCE_REGIONS.combat.personalFeedbackRoi! },
    { key: 'items', label: L.items, area: PREPARATION_REFERENCE_REGIONS.loot.itemsRoi },
    { key: 'context', label: L.context, area: PREPARATION_REFERENCE_REGIONS.loot.contextRoi },
  ]) {
    const box = ui.h('div', 'delta-quick-region');
    box.dataset.region = key;
    box.dataset.source = 'preset';
    box.setAttribute('aria-hidden', 'true');
    box.style.left = `${area.x * 100}%`;
    box.style.top = `${area.y * 100}%`;
    box.style.width = `${area.width * 100}%`;
    box.style.height = `${area.height * 100}%`;
    const marker = ui.h('span', 'delta-quick-marker', String(legend.childElementCount + 1));
    box.append(marker);
    const item = ui.h('li');
    item.dataset.region = key;
    item.append(marker.cloneNode(true), label);
    surface.append(box);
    legend.append(item);
  }
  const caption = ui.h('figcaption');
  caption.append(ui.h('h5', 'delta-channel-title', T.regions), legend, ui.h('p', 'delta-note', T.regionsHint));
  marked.append(surface, caption);
  const credit = ui.h('a', 'delta-calibration-credit', T.credit);
  credit.href = PREPARATION_EXAMPLE_CREDIT;
  credit.target = '_blank';
  credit.rel = 'noopener noreferrer';
  const examples = ui.h('div', 'delta-calibration-examples');
  examples.append(clean, marked);
  details.append(summary, examples, credit);
  return details;
}
