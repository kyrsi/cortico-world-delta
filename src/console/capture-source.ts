import type { CuaDisplay } from 'cortico-world-desktop-pet';
import type { DeltaState } from '../protocol.ts';
import type { ObserverViewContext } from './observer.ts';
import { captureText } from './strings-capture.ts';
import { calibrationText } from './strings-calibration.ts';

export function standaloneReadAccess(state: DeltaState | null, displayId: string) {
  const observation = state?.captureMode === 'standalone' && !!displayId
    && !!state.standaloneGranted && state.configuredDisplayId === displayId;
  const calibration = observation || (state?.captureMode === 'standalone' && !!displayId && state.calibrationDisplayId === displayId);
  return { observation, calibration };
}

export function captureSourcePicker(
  ctx: ObserverViewContext, label: (display: CuaDisplay) => string,
  authorize: (displayId: string) => void,
  selected: () => void, cancel: () => void,
) {
  const { ui, signal } = ctx;
  const T = captureText(ctx.language);
  const element = ui.h('div', 'delta-screen-permission');
  element.tabIndex = -1;
  const controls = ui.rowbar();
  const select = ui.select({ options: [], onChange: () => { sync(); selected(); } });
  select.setAttribute('aria-label', T.choose);
  const refresh = ui.button(T.refresh, { size: 'sm', onClick: () => void load() });
  const grant = ui.button(T.grant, { size: 'sm', variant: 'primary', onClick: () => {
    if (!grant.disabled && select.value) authorize(select.value);
  } });
  grant.dataset.sourceGrant = '';
  const consent = ui.h('p', 'delta-note', T.consent);
  const pauseCapture = ui.h('p', 'delta-note', T.pauseCapture);
  pauseCapture.dataset.capturePause = '';
  const message = ui.h('p', 'delta-note');
  const authorized = ui.h('p', 'delta-note', T.calibrationReady);
  authorized.dataset.sourceAuthorized = '';
  authorized.setAttribute('role', 'status');
  authorized.tabIndex = -1;
  authorized.hidden = true;
  const dismiss = ui.button(calibrationText(ctx.language).cancel, { size: 'sm', onClick: cancel });
  dismiss.dataset.sourceCancel = '';
  message.setAttribute('role', 'status');
  controls.append(select, refresh, grant, dismiss);
  element.append(consent, pauseCapture, controls, authorized, message);
  element.hidden = true;
  let state: DeltaState | null = null;
  let displays: CuaDisplay[] = [];
  let locked = false, loading = false, listed = false, revision = 0;
  let mode: 'closed' | 'calibration' | 'observe' = 'closed';

  function sync(): void {
    const access = standaloneReadAccess(state, select.value), granted = access.observation;
    const observing = state?.intent === 'running';
    select.disabled = loading || locked || observing || select.options.length <= 1;
    refresh.disabled = loading || locked || observing;
    const calibration = mode === 'calibration';
    const calibrationGranted = calibration && access.calibration;
    authorized.hidden = !granted && !calibrationGranted;
    const authorization = granted ? T.authorized : T.calibrationReady;
    if (authorized.textContent !== authorization) authorized.textContent = authorization;
    grant.hidden = granted || calibrationGranted;
    dismiss.hidden = mode !== 'observe';
    dismiss.disabled = locked;
    pauseCapture.hidden = state?.intent !== 'running';
    grant.disabled = granted || calibrationGranted || loading || locked || observing || !select.value;
  }
  async function load(): Promise<void> {
    if (!state || loading || signal.aborted) return;
    const expected = ++revision;
    const preferred = listed ? select.value : state.calibrationDisplayId || state.configuredDisplayId;
    listed = true;
    loading = true;
    message.textContent = '';
    sync();
    try {
      const available = await ctx.invoke('listStandaloneDisplays', [], signal);
      if (expected !== revision || signal.aborted) return;
      displays = available;
      const placeholder = ui.h('option', null, T.choose);
      placeholder.value = '';
      select.replaceChildren(placeholder, ...displays.map((display) => {
        const option = ui.h('option', null, label(display));
        option.value = display.id;
        return option;
      }));
      select.value = displays.some((display) => display.id === preferred) ? preferred : '';
      if (!displays.length) message.textContent = T.empty;
    } catch (error) {
      if (expected !== revision || signal.aborted) return;
      displays = [];
      select.replaceChildren();
      message.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (expected === revision && !signal.aborted) { loading = false; sync(); selected(); }
    }
  }
  return { element, grant, display: () => select.value, displayInfo: () => displays.find(display => display.id === select.value),
    focus() {
      if (element.hidden) return;
      if (!controls.hidden) {
        const target = !grant.hidden && !grant.disabled ? grant : !select.disabled ? select : !refresh.disabled ? refresh : null;
        if (target) { target.focus(); return; }
      }
      (authorized.hidden ? element : authorized).focus();
    },
    update(next: DeltaState | null, isLocked: boolean, nextMode: typeof mode) {
    const previous = state;
    mode = nextMode;
    state = next?.captureMode === 'standalone' ? next : null;
    locked = isLocked;
    element.hidden = !state;
    if (previous && !state) {
      revision++;
      loading = listed = false;
      displays = [];
      select.replaceChildren();
      message.textContent = '';
    }
    if (state && !listed) void load();
    sync();
  } };
}
