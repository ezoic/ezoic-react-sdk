import { pushToEzoicCmd } from './scripts';
import type {
  EzRewardedAdsApi,
  EzoicRewardedCallOptions,
  EzoicContentLockerConfig,
  EzoicRewardedOverlayConfig,
  EzoicRewardedOverlayText,
  EzoicRewardedPlacements,
  EzoicRewardedRequestAndShowConfig,
  EzoicRewardedRequestConfig,
  EzoicRewardedRequestOutcome,
  EzoicRewardedShowConfig,
  EzoicRewardedShowOutcome,
  EzoicWindow,
} from './types';

// ---------------------------------------------------------------------------
// Rewarded ads (`window.ezRewardedAds`).
//
// Rewarded ads are served by a SEPARATE bundle from a site-specific
// domain-handler host, with its own `cmd` queue independent of
// `ezstandalone.cmd`. Every native method is callback-based, so the SDK wraps
// them as promises that resolve when the native callback fires. The native code
// needs alwaysCallback for terminal no-fill/cancel delivery; promise wrappers
// force it on. Loader waiting is bounded, but active native playback is not.
// Inject the loader with ensureRewardedScript or useEzoicRewarded's loaderUrl.
// ---------------------------------------------------------------------------

/** Window DOM events fired by the rewarded loader (not by `sa.min.js`). */
export const REWARDED_EVENTS = {
  /** Reward flow started. */
  INITIATED: 'ezRewardedInitiated',
  /** Video preroll init. */
  PREROLL_INIT: 'rewardedPrerollInit',
  /** Ad became visible. */
  DISPLAYED: 'ezRewardedDisplayed',
  /** Ad closed. */
  CLOSED: 'ezRewardedClosed',
  /** Video preroll finished (after close). */
  PREROLL_FINISHED: 'rewardedPrerollFinished',
} as const;

/** Marks a `<script>` the SDK injected, so rewarded injection stays idempotent. */
const MARKER_ATTR = 'data-ezoic-sdk';
const knownLoaders = new WeakSet<HTMLScriptElement>();
const failedLoaders = new WeakSet<HTMLScriptElement>();
const activeCalls = new WeakMap<EzoicWindow, object>();

function trackLoader(script: HTMLScriptElement): void {
  if (knownLoaders.has(script)) return;
  knownLoaders.add(script);
  script.addEventListener('error', () => failedLoaders.add(script), { once: true });
}

function isLoader(script: HTMLScriptElement): boolean {
  return (
    knownLoaders.has(script) ||
    script.getAttribute(MARKER_ATTR) === 'rewarded-loader' ||
    script.src.includes(REWARDED_LOADER_PATH)
  );
}

function getWindow(): EzoicWindow | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as EzoicWindow);
}

/** Ensures `window.ezRewardedAds.cmd` exists as a queue. Idempotent. */
function ensureRewardedQueue(w: EzoicWindow): void {
  if (!w.ezRewardedAds) {
    w.ezRewardedAds = { cmd: [] };
  } else if (!w.ezRewardedAds.cmd) {
    w.ezRewardedAds.cmd = [];
  }
}

/**
 * Queues a command on `window.ezRewardedAds.cmd`, creating the stub queue first
 * if needed. The queue runs commands once the rewarded loader initializes, so
 * callers can push before the loader has finished loading. No-op on the server.
 */
export function pushToRewardedCmd(command: () => void): void {
  const w = getWindow();
  if (!w) return;
  ensureRewardedQueue(w);
  w.ezRewardedAds!.cmd.push(command);
}

/** Extracts the pathname from an absolute URL, or `null` if it cannot be parsed. */
function urlPathname(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

/** Host-independent path segment of the Ezoic rewarded loader script. */
const REWARDED_LOADER_PATH = '/porpoiseant/ezadloadrewarded.js';

/**
 * True when an actual rewarded loader `<script>` is already on the page — either
 * one the SDK injected (marked `rewarded-loader`) or a host-HTML script whose
 * `src` references the canonical `/porpoiseant/ezadloadrewarded.js` path (so a
 * cache-busted or differently-hosted include still counts).
 *
 * Detects real loader script elements ONLY. It deliberately ignores
 * `window.ezRewardedAds` and its `cmd` queue: the SDK seeds that stub queue
 * itself, so its presence never implies a loader is on the page. No-op-safe on
 * the server (returns `false` without a `document`).
 */
export function isRewardedLoaderPresent(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector(`script[${MARKER_ATTR}="rewarded-loader"]`)) return true;
  for (const script of Array.from(document.getElementsByTagName('script'))) {
    if (script.src && script.src.includes(REWARDED_LOADER_PATH)) return true;
  }
  return false;
}

/**
 * True when a rewarded loader is already on the page — either one detected by
 * {@link isRewardedLoaderPresent} (SDK marker or the canonical loader path), or
 * any script whose URL path matches the specific `loaderUrl`. Matching by path
 * (not the full URL) means a host-injected loader carrying cache-buster query
 * params — or one on the same host with a different query string — is still
 * recognized, so the SDK never adds a second rewarded loader.
 */
function rewardedLoaderPresent(loaderUrl: string): boolean {
  if (isRewardedLoaderPresent()) return true;
  const wantedPath = urlPathname(loaderUrl);
  for (const script of Array.from(document.getElementsByTagName('script'))) {
    if (!script.src) continue;
    if (script.src === loaderUrl || (wantedPath && urlPathname(script.src) === wantedPath)) {
      trackLoader(script);
      return true;
    }
  }
  return false;
}

/**
 * Injects the rewarded-ads loader script and its `cmd`-queue stub, exactly once,
 * in the required order (stub before the async loader). The loader is served
 * from a **site-specific** host — find yours in your Ezoic integration (it is
 * `{yourDomainHandlerHost}/porpoiseant/ezadloadrewarded.js`) and pass the full
 * URL here.
 *
 * Idempotent: skips injection when the SDK already added the loader or the same
 * `src` exists in the host HTML. No-op on the server (guards on `document`).
 * Scripts are appended to `<head>` (falling back to `documentElement`).
 *
 * @param loaderUrl Full URL of the rewarded loader script.
 */
export function ensureRewardedScript(loaderUrl: string): void {
  const w = getWindow();
  if (!w || typeof document === 'undefined') return;
  if (!loaderUrl) return;

  const target = document.head ?? document.documentElement;

  // Decide whether a stub already exists BEFORE creating the queue object,
  // otherwise the queue we create would make the check always true and the stub
  // node would never be injected.
  const hadStub = Boolean(
    document.querySelector(`script[${MARKER_ATTR}="rewarded-stub"]`) ||
    (w.ezRewardedAds && w.ezRewardedAds.cmd),
  );
  // Ensure the queue object exists synchronously (some DOMs do not execute an
  // injected inline stub), then add the stub node for real browsers.
  ensureRewardedQueue(w);
  if (!hadStub) {
    const stub = document.createElement('script');
    stub.setAttribute(MARKER_ATTR, 'rewarded-stub');
    stub.textContent =
      'window.ezRewardedAds = window.ezRewardedAds || {}; ' +
      'window.ezRewardedAds.cmd = window.ezRewardedAds.cmd || [];';
    target.appendChild(stub);
  }

  if (!rewardedLoaderPresent(loaderUrl)) {
    const loader = document.createElement('script');
    loader.setAttribute('src', loaderUrl);
    loader.setAttribute('async', '');
    loader.setAttribute(MARKER_ATTR, 'rewarded-loader');
    trackLoader(loader);
    target.appendChild(loader);
  }
}

function validateObject(
  value: unknown,
  name: string,
): asserts value is Record<string, unknown> | undefined {
  if (
    value !== undefined &&
    (value === null || typeof value !== 'object' || Array.isArray(value))
  ) {
    throw new TypeError(`[ezoic/react-sdk] ${name} must be an object.`);
  }
}

function validateRewardedInput(config: unknown, text?: unknown): void {
  validateObject(config, 'config');
  validateObject(text, 'text');
  const fields: Record<string, string> = {
    minCPM: 'number',
    rewardAmount: 'number',
    rewardType: 'string',
    rewardName: 'string',
    alwaysCallback: 'boolean',
    rewardOnNoFill: 'boolean',
    loadingOverlay: 'boolean',
    lockScroll: 'boolean',
    dontAsk: 'boolean',
    rewardKey: 'string',
    rewardOverlayText: 'string',
    rewardCountdownText: 'string',
    onRequestStart: 'function',
    onAdReady: 'function',
    onShowStart: 'function',
    skipNoFillOverlay: 'boolean',
    reportFlowErrors: 'boolean',
  };
  for (const [key, type] of Object.entries(fields)) {
    const value = config?.[key];
    if (value === undefined || (key === 'minCPM' && value === null)) continue;
    if (typeof value !== type || (type === 'number' && !Number.isFinite(value))) {
      throw new TypeError(
        `[ezoic/react-sdk] config.${key} must be ${type === 'number' ? 'a finite number' : `a ${type}`}.`,
      );
    }
  }
  validateObject(config?.userInfo, 'config.userInfo');
  validateObject(config?.theme, 'config.theme');
  for (const key of ['header', 'accept', 'cancel']) {
    if (text?.[key] !== undefined && typeof text[key] !== 'string') {
      throw new TypeError(`[ezoic/react-sdk] text.${key} must be a string.`);
    }
  }
  if (
    text?.body !== undefined &&
    (!Array.isArray(text.body) || !text.body.every((line: unknown) => typeof line === 'string'))
  ) {
    throw new TypeError('[ezoic/react-sdk] text.body must be an array of strings.');
  }
}

// Native flow errors must never enter its reward-on-no-fill branch.
function terminalConfig<T extends EzoicRewardedRequestAndShowConfig>(
  config: T | undefined,
): T & { alwaysCallback: true; reportFlowErrors: true } {
  return { ...config, alwaysCallback: true, reportFlowErrors: true } as T & {
    alwaysCallback: true;
    reportFlowErrors: true;
  };
}

/**
 * Runs `invoke` on the rewarded API once it is reachable through the `cmd`
 * queue, resolving/rejecting the returned promise from within. Rejects
 * on the server, loader error/deadline, abort, or missing native method.
 * Abort retires result delivery, not a visible ad; its lock lasts until close.
 */
function callRewarded<T>(
  methodName: string,
  invoke: (api: EzRewardedAdsApi, resolve: (value: T) => void) => void,
  options: EzoicRewardedCallOptions = {},
  validate: () => void = () => undefined,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    validate();
    validateObject(options, 'options');
    if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) {
      throw new TypeError('[ezoic/react-sdk] options.signal must be an AbortSignal.');
    }
    const w = getWindow();
    if (!w) {
      reject(new Error('[ezoic/react-sdk] Rewarded ads are only available in the browser.'));
      return;
    }
    const timeout = options.loaderTimeoutMs ?? 15000;
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 2147483647) {
      reject(
        new RangeError(
          '[ezoic/react-sdk] loaderTimeoutMs must be positive and at most 2147483647.',
        ),
      );
      return;
    }
    if (options.signal?.aborted) {
      reject(new DOMException('Rewarded call aborted.', 'AbortError'));
      return;
    }
    if (activeCalls.has(w)) {
      reject(new Error('[ezoic/react-sdk] Rewarded ads are busy with another call.'));
      return;
    }
    const token = {};
    activeCalls.set(w, token);
    let dispatched = false;
    let dequeued = false;
    let settled = false;
    let nativeEnded = false;
    ensureRewardedQueue(w);
    const queue = w.ezRewardedAds!.cmd;
    const release = (): void => {
      if (activeCalls.get(w) === token) activeCalls.delete(w);
    };
    const clearWait = (removeQueued = true): void => {
      clearTimeout(timer);
      window.removeEventListener('error', onError, true);
      if (removeQueued && Array.isArray(queue)) {
        const index = queue.indexOf(run);
        if (index !== -1) queue.splice(index, 1);
      }
    };
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      clearWait(!dequeued);
      options.signal?.removeEventListener('abort', onAbort);
      if (!dispatched) release();
      reject(error);
    };
    const onAbort = (): void => fail(new DOMException('Rewarded call aborted.', 'AbortError'));
    const onError = (event: Event): void => {
      if (event.target instanceof HTMLScriptElement && isLoader(event.target)) {
        failedLoaders.add(event.target);
        fail(new Error('[ezoic/react-sdk] Rewarded loader failed to load.'));
      }
    };
    const finish = (value: T): void => {
      if (nativeEnded) return;
      nativeEnded = true;
      release();
      if (settled) return;
      settled = true;
      clearWait(false);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const run = (): void => {
      if (settled || dequeued) return;
      dequeued = true;
      clearWait(false);
      const api = w.ezRewardedAds;
      if (!api || typeof api[methodName as keyof EzRewardedAdsApi] !== 'function') {
        fail(new Error(`[ezoic/react-sdk] window.ezRewardedAds.${methodName} is not available.`));
        return;
      }
      try {
        validate();
        dispatched = true;
        invoke(api, finish);
      } catch (error) {
        release();
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    window.addEventListener('error', onError, true);
    const timer = setTimeout(
      () => fail(new Error('[ezoic/react-sdk] Rewarded loader timed out.')),
      timeout,
    );
    try {
      queue.push(run);
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
    // A recovered loader executes immediately even if an older failed node remains.
    if (
      !dispatched &&
      !settled &&
      Array.from(document.scripts).some((script) => isLoader(script) && failedLoaders.has(script))
    ) {
      fail(new Error('[ezoic/react-sdk] Rewarded loader failed to load.'));
    }
  });
}

/**
 * Records that a rewarded-ad implementation is present on this page (a tracking
 * row only — it does not request or show an ad). Idempotent per pageview.
 */
export function registerRewarded(): void {
  pushToRewardedCmd(() => {
    getWindow()?.ezRewardedAds?.register?.();
  });
}

/**
 * Pre-fetches a rewarded ad without showing it, for a snappier
 * {@link showRewarded} later. Resolves with `{ status, msg, adInfo? }`.
 */
export function requestRewarded(
  config?: EzoicRewardedRequestConfig,
  options?: EzoicRewardedCallOptions,
): Promise<EzoicRewardedRequestOutcome> {
  return callRewarded<EzoicRewardedRequestOutcome>(
    'request',
    (api, resolve) => {
      api.request!((data) => resolve(data), config);
    },
    options,
    () => validateRewardedInput(config),
  );
}

/**
 * Shows an ad that a prior {@link requestRewarded} pre-fetched. Resolves with
 * `{ status, reward, msg, adInfo?, userInfo? }`. If no ad was requested first,
 * the native code resolves `{ status: false, reward: false, msg: '…call
 * request() first' }` (it never hangs). Most callers should use
 * {@link requestAndShowRewarded} or {@link requestRewardedWithOverlay} instead.
 */
export function showRewarded(
  config?: EzoicRewardedShowConfig,
  options?: EzoicRewardedCallOptions,
): Promise<EzoicRewardedShowOutcome> {
  return callRewarded<EzoicRewardedShowOutcome>(
    'show',
    (api, resolve) => {
      api.show!((data) => resolve(data), config);
    },
    options,
    () => validateRewardedInput(config),
  );
}

/**
 * Requests and immediately shows a rewarded ad with no call-to-action modal.
 * Resolves with `{ status, reward, msg, adInfo?, userInfo? }`.
 */
export function requestAndShowRewarded(
  config?: EzoicRewardedRequestAndShowConfig,
  options?: EzoicRewardedCallOptions,
): Promise<EzoicRewardedShowOutcome> {
  return callRewarded<EzoicRewardedShowOutcome>(
    'requestAndShow',
    (api, resolve) => {
      api.requestAndShow!((data) => resolve(data), terminalConfig(config));
    },
    options,
    () => validateRewardedInput(config),
  );
}

/**
 * Requests and shows a rewarded ad behind a customizable call-to-action overlay
 * (the recommended flow — it explains the reward before the ad). Resolves with
 * `{ status, reward, msg, adInfo?, userInfo? }`, including the `user cancelled`
 * outcome when the visitor declines.
 */
export function requestRewardedWithOverlay(
  text?: EzoicRewardedOverlayText,
  config?: EzoicRewardedOverlayConfig,
  options?: EzoicRewardedCallOptions,
): Promise<EzoicRewardedShowOutcome> {
  return callRewarded<EzoicRewardedShowOutcome>(
    'requestWithOverlay',
    (api, resolve) => {
      api.requestWithOverlay!((data) => resolve(data), text, terminalConfig(config));
    },
    options,
    () => validateRewardedInput(config, text),
  );
}

/**
 * Gates an action behind watching a rewarded ad (a content paywall). `action` is
 * either a URL string (redirected to after the reward) or a function (run after
 * the reward). Fire-and-forget: the native flow drives the call-to-action modal
 * and runs `action` on success; use `config.readyCallback` to observe the ad
 * becoming ready.
 */
export function rewardedContentLocker(
  action: string | (() => void),
  config?: EzoicContentLockerConfig,
): void {
  pushToRewardedCmd(() => {
    getWindow()?.ezRewardedAds?.contentLocker?.(action, config);
  });
}

/**
 * Configures the site-wide rewarded formats and triggers the rewarded slot via
 * `ezstandalone.initRewardedAds` (queued on `ezstandalone.cmd`, not the rewarded
 * queue). Every format (anchor, interstitial, video, side rails) defaults to
 * enabled: omitting a key — or the whole argument — leaves that format on. Only
 * an explicit `false` disables a format (the native code reads each key as
 * `placements.x !== undefined ? placements.x : true`).
 */
export function initRewardedAds(placements?: EzoicRewardedPlacements): void {
  pushToEzoicCmd(() => {
    getWindow()?.ezstandalone?.initRewardedAds?.(placements);
  });
}
