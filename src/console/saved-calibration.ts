import type { Language } from 'cortico/core/language.ts';
import type { WebUi } from 'cortico/web/shared/client-panel.ts';
import { DEFAULT_GAME_ASPECT_RATIO, type DeltaCalibrationChannel, type DeltaRoi, type DeltaState } from '../protocol.ts';
import { savedCalibrationText } from './strings-saved-calibration.ts';
import { startupText } from './strings-startup.ts';
import { detectionText } from './strings-detection.ts';
import { lootText } from './strings-loot.ts';

type ChannelState = NonNullable<DeltaState['savedCalibration']>[DeltaCalibrationChannel];

/** Older panel states can report saved areas without a corresponding retained image. */
export function savedCalibrationState(state: DeltaState, channel: DeltaCalibrationChannel): ChannelState {
  const reported = state.savedCalibration?.[channel];
  if (reported) return reported;
  const config = channel === 'combat' ? state.detection.config.calibration : state.loot.config.calibration;
  if (!config) return { status: 'missing', reason: 'calibration-required', image: null };
  if (state.configuredDisplayId && config.display.id !== state.configuredDisplayId) {
    return { status: 'invalid', reason: 'display-changed', image: null };
  }
  if ((config.gameAspectRatio ?? DEFAULT_GAME_ASPECT_RATIO) !== state.gameAspectRatio) {
    return { status: 'invalid', reason: 'aspect-changed', image: null };
  }
  const checked = state.startupCheck[channel === 'combat' ? 'detection' : 'loot'];
  return { status: checked.status === 'compatible' || checked.status === 'invalid' ? checked.status : 'pending',
    reason: checked.status === 'invalid' ? checked.reason : null, image: null };
}

interface SavedCalibrationContext {
  ui: WebUi;
  language: Language;
  signal: AbortSignal;
  image(channel: DeltaCalibrationChannel, id: string, signal: AbortSignal): Promise<Blob>;
  reset(): Promise<void>;
  onChange(): void;
}

export function savedCalibrationView(ctx: SavedCalibrationContext) {
  const { ui, signal } = ctx;
  const T = savedCalibrationText(ctx.language), C = startupText(ctx.language);
  const D = detectionText(ctx.language), L = lootText(ctx.language);
  const formatter = new Intl.DateTimeFormat(ctx.language, { dateStyle: 'medium', timeStyle: 'short' });
  const element = ui.h('section', 'delta-saved-calibration');
  element.dataset.savedCalibration = '';
  element.setAttribute('aria-label', T.title);
  const heading = ui.h('div', 'delta-saved-calibration-heading');
  const title = ui.h('h5', 'delta-saved-calibration-title', T.title);
  const summary = ui.h('p', 'delta-saved-calibration-summary');
  summary.dataset.savedCalibrationSummary = 'missing';
  summary.setAttribute('role', 'status');
  const reset = ui.button(T.reset, { size: 'sm', onClick: () => {
    if (reset.disabled || signal.aborted) return;
    confirming = true;
    error.textContent = '';
    updateControls(); ctx.onChange(); confirm.focus();
  } });
  reset.dataset.savedCalibrationAction = 'reset';
  heading.append(title, summary, reset);
  const hint = ui.h('p', 'delta-note', T.hint);
  const confirmation = ui.h('div', 'delta-saved-calibration-confirm');
  confirmation.dataset.savedCalibrationConfirm = '';
  confirmation.setAttribute('role', 'group');
  confirmation.setAttribute('aria-label', T.resetTitle);
  confirmation.hidden = true;
  const confirm = ui.button(T.resetConfirm, { size: 'sm', onClick: () => void clear() });
  confirm.dataset.savedCalibrationAction = 'confirm-reset';
  confirm.classList.add('delta-saved-calibration-delete');
  const cancel = ui.button(T.cancel, { size: 'sm', onClick: () => {
    if (resetting) return;
    confirming = false; updateControls(); ctx.onChange(); reset.focus();
  } });
  cancel.dataset.savedCalibrationAction = 'cancel-reset';
  const confirmationActions = ui.rowbar();
  confirmationActions.append(confirm, cancel);
  confirmation.append(ui.h('strong', null, T.resetTitle), ui.h('p', 'delta-note', T.resetBody), confirmationActions);
  const error = ui.h('p', 'delta-note bad');
  error.dataset.savedCalibrationError = '';
  error.setAttribute('role', 'alert');

  let value: DeltaState | null = null, blocked = false, confirming = false, resetting = false;
  const channels = (['combat', 'loot'] as const).map(channel => {
    const row = ui.h('div', 'delta-saved-calibration-channel');
    row.dataset.savedCalibrationChannel = channel;
    const header = ui.h('div', 'delta-saved-calibration-line');
    const name = ui.h('strong', null, channel === 'combat' ? C.combat : C.loot);
    const status = ui.h('span');
    status.dataset.savedCalibrationStatus = 'missing';
    const disabled = ui.h('span', 'delta-saved-calibration-off', C.statuses.disabled);
    disabled.dataset.savedCalibrationDisabled = '';
    header.append(name, status, disabled);
    const reason = ui.h('p', 'delta-note');
    const metadata = ui.h('dl', 'delta-saved-calibration-metadata');
    const fields = ([['savedAt', T.savedAt], ['display', T.display], ['resolution', T.resolution], ['ratio', T.ratio]] as const).map(([key, label]) => {
      const pair = ui.h('div');
      const text = ui.h('dd');
      text.dataset.savedCalibrationField = key;
      pair.append(ui.h('dt', null, label), text);
      metadata.append(pair);
      return { key, pair, text };
    });
    const noImage = ui.h('p', 'delta-note', T.noImage);
    noImage.dataset.savedCalibrationNoImage = '';
    const details = ui.h('details', 'delta-saved-calibration-image');
    details.dataset.savedCalibrationImage = channel;
    details.append(ui.h('summary', null, T.viewImage));
    const message = ui.h('p', 'delta-note');
    message.setAttribute('role', 'status');
    const figure = ui.h('figure', 'delta-calibration');
    figure.hidden = true;
    const surface = ui.h('div', 'delta-quick-preview-surface');
    const image = ui.h('img', 'delta-calibration-image');
    image.alt = T.imageAlt;
    image.draggable = false;
    const legend = ui.h('ul', 'delta-quick-legend');
    surface.append(image);
    figure.append(surface, legend);
    details.append(message, figure);
    row.append(header, reason, metadata, noImage, details);
    let signature = '', current: ChannelState | null = null, version = 0;
    let controller: AbortController | null = null, url: string | null = null;

    function discard() {
      version++;
      controller?.abort(); controller = null;
      if (url) URL.revokeObjectURL(url);
      url = null;
      image.removeAttribute('src'); delete image.dataset.savedCalibrationImageId;
      figure.hidden = true; message.textContent = ''; message.classList.remove('bad');
      details.removeAttribute('aria-busy');
    }
    async function load() {
      const saved = current?.image;
      if (!saved || !details.open || url || controller || signal.aborted) return;
      const request = new AbortController(), expected = version;
      controller = request;
      const requestSignal = AbortSignal.any([signal, request.signal]);
      message.textContent = T.loading; message.classList.remove('bad');
      details.setAttribute('aria-busy', 'true');
      try {
        const blob = await ctx.image(channel, saved.id, requestSignal);
        if (requestSignal.aborted || expected !== version || current?.image?.id !== saved.id || !details.open) return;
        url = URL.createObjectURL(blob);
        image.src = url; image.dataset.savedCalibrationImageId = saved.id;
        figure.hidden = false; message.textContent = '';
      } catch {
        if (!requestSignal.aborted && expected === version) { message.textContent = T.imageFailed; message.classList.add('bad'); }
      } finally {
        if (controller === request) { controller = null; details.removeAttribute('aria-busy'); }
      }
    }
    image.addEventListener('error', () => {
      if (!url) return;
      discard(); message.textContent = T.imageFailed; message.classList.add('bad');
    }, { signal });
    details.addEventListener('toggle', () => {
      if (details.open) void load();
      else discard();
    }, { signal });
    function regions(areas: Array<{ key: string; label: string; roi: DeltaRoi | null | undefined }>) {
      for (const box of Array.from(surface.querySelectorAll('.delta-quick-region'))) box.remove();
      legend.replaceChildren();
      areas.forEach(({ key, label, roi }, index) => {
        if (!roi) return;
        const box = ui.h('div', 'delta-quick-region');
        box.dataset.region = key; box.dataset.savedCalibrationRegion = key;
        box.setAttribute('aria-hidden', 'true');
        Object.assign(box.style, { left: `${roi.x * 100}%`, top: `${roi.y * 100}%`, width: `${roi.width * 100}%`, height: `${roi.height * 100}%` });
        const marker = ui.h('span', 'delta-quick-marker', String(index + 1));
        box.append(marker); surface.append(box);
        const item = ui.h('li'); item.dataset.region = key;
        item.append(marker.cloneNode(true), label); legend.append(item);
      });
    }
    return { row, discard, update(state: DeltaState | null) {
      const config = state && (channel === 'combat' ? state.detection.config.calibration : state.loot.config.calibration);
      const next = state ? savedCalibrationState(state, channel) : null;
      const identity = JSON.stringify([state?.generation, config, next?.image]);
      const changed = identity !== signature;
      if (changed) { discard(); details.open = false; signature = identity; }
      current = next;
      disabled.hidden = !state || (channel === 'combat' ? state.detection.config.enabled : state.loot.config.enabled);
      status.dataset.savedCalibrationStatus = next?.status ?? 'missing';
      const statusText = T.statuses[next?.status ?? 'missing'];
      if (status.textContent !== statusText) status.textContent = statusText;
      const explanation = next?.status === 'invalid' && next.reason ? C.reasons[next.reason] : '';
      if (reason.textContent !== explanation) reason.textContent = explanation;
      reason.classList.toggle('bad', next?.status === 'invalid');
      noImage.hidden = !config || !!next?.image;
      details.hidden = !next?.image;
      metadata.hidden = !config;
      for (const { key, pair, text } of fields) {
        pair.hidden = key === 'savedAt' && !next?.image;
        const content = !config ? '' : key === 'savedAt' ? next?.image ? formatter.format(new Date(next.image.savedAt)) : ''
          : key === 'display' ? config.display.name
          : key === 'resolution' ? `${config.display.bounds.width} × ${config.display.bounds.height}`
          : config.gameAspectRatio ?? DEFAULT_GAME_ASPECT_RATIO;
        if (text.textContent !== content) text.textContent = content;
      }
      if (!changed) return;
      const combat = state?.detection.config.calibration, loot = state?.loot.config.calibration;
      regions(channel === 'combat' ? [{ key: 'feed', label: D.feed, roi: combat?.roi }, { key: 'personal', label: D.personal, roi: combat?.personalFeedbackRoi }]
        : [{ key: 'items', label: L.items, roi: loot?.itemsRoi }, { key: 'context', label: L.context, roi: loot?.contextRoi }]);
    } };
  });
  element.append(heading, ...channels.map(channel => channel.row), hint, confirmation, error);

  function updateControls() {
    const saved = !!value && !!(value.detection.config.calibration || value.loot.config.calibration);
    reset.disabled = !saved || blocked || confirming || resetting;
    confirmation.hidden = !confirming;
    confirm.disabled = blocked || resetting;
    cancel.disabled = resetting;
    hint.hidden = !saved;
  }
  async function clear() {
    if (!confirming || confirm.disabled || signal.aborted) return;
    resetting = true; error.textContent = ''; updateControls(); ctx.onChange();
    try {
      await ctx.reset();
      if (!signal.aborted) confirming = false;
    } catch {
      if (!signal.aborted) error.textContent = T.resetFailed;
    } finally {
      resetting = false;
      if (!signal.aborted) { updateControls(); ctx.onChange(); }
    }
  }
  signal.addEventListener('abort', () => { for (const channel of channels) channel.discard(); }, { once: true });
  return { element, pending: () => confirming || resetting, update(state: DeltaState | null, isBusy: boolean) {
    value = state; blocked = isBusy;
    element.hidden = !state;
    if (!state || (!resetting && !state.detection.config.calibration && !state.loot.config.calibration)) {
      confirming = false; error.textContent = '';
    }
    const statuses = state ? (['combat', 'loot'] as const)
      .filter(channel => channel === 'combat' ? state.detection.config.enabled : state.loot.config.enabled)
      .map(channel => savedCalibrationState(state, channel).status) : [];
    const status = !statuses.length ? 'disabled' : statuses.every(value => value === 'missing') ? 'missing' : statuses.includes('invalid') ? 'invalid'
      : statuses.includes('missing') ? 'partial' : statuses.includes('pending') ? 'pending' : 'compatible';
    summary.dataset.savedCalibrationSummary = status;
    const text = status === 'disabled' ? C.statuses.disabled : status === 'partial' ? T.partial : T.statuses[status];
    if (summary.textContent !== text) summary.textContent = text;
    for (const channel of channels) channel.update(state);
    updateControls();
  } };
}
