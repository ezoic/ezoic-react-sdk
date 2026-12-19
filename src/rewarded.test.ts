import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureRewardedScript,
  initRewardedAds,
  pushToRewardedCmd,
  registerRewarded,
  requestAndShowRewarded,
  requestRewarded,
  requestRewardedWithOverlay,
  rewardedContentLocker,
  showRewarded,
} from './rewarded';
import type { EzoicCommandQueue, EzoicWindow, EzoicRewardedShowOutcome } from './types';

const LOADER_URL = 'https://go.example-host.com/porpoiseant/ezadloadrewarded.js';

/** A cmd queue whose push() runs the command immediately (loader "loaded"). */
function immediateQueue(): EzoicCommandQueue {
  return {
    push: (fn: () => void) => {
      fn();
      return 0;
    },
  } as unknown as EzoicCommandQueue;
}

/**
 * Installs a mock `window.ezRewardedAds` whose cmd queue runs immediately and
 * whose methods invoke their callback synchronously with a representative
 * outcome. Individual methods can be overridden (e.g. omitted to simulate a
 * method missing after the loader initialized).
 */
function installRewardedAds(overrides: Record<string, unknown> = {}) {
  const api: Record<string, unknown> = {
    ready: true,
    register: vi.fn(),
    request: vi.fn((cb: (d: unknown) => void) =>
      cb({ status: true, msg: 'ad ready', adInfo: { fill: 1 } }),
    ),
    show: vi.fn((cb: (d: unknown) => void, config?: { userInfo?: unknown }) =>
      cb({ status: true, reward: true, msg: 'ad closed', adInfo: {}, userInfo: config?.userInfo }),
    ),
    requestAndShow: vi.fn((cb: (d: unknown) => void) =>
      cb({ status: true, reward: true, msg: 'ad closed' }),
    ),
    requestWithOverlay: vi.fn((cb: (d: unknown) => void) =>
      cb({ status: true, reward: false, msg: 'user cancelled' }),
    ),
    contentLocker: vi.fn(),
    ...overrides,
  };
  (window as unknown as EzoicWindow).ezRewardedAds = {
    cmd: immediateQueue(),
    ...api,
  } as unknown as EzoicWindow['ezRewardedAds'];
  return api;
}

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete (window as unknown as EzoicWindow).ezRewardedAds;
  delete (window as unknown as EzoicWindow).ezstandalone;
});

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete (window as unknown as EzoicWindow).ezRewardedAds;
  delete (window as unknown as EzoicWindow).ezstandalone;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('pushToRewardedCmd', () => {
  it('creates the stub queue on demand when called before the loader', () => {
    pushToRewardedCmd(() => undefined);
    const w = window as unknown as EzoicWindow;
    expect(Array.isArray(w.ezRewardedAds?.cmd)).toBe(true);
    expect((w.ezRewardedAds!.cmd as unknown as unknown[]).length).toBe(1);
  });
});

describe('ensureRewardedScript', () => {
  function markerCount(marker: string): number {
    return document.querySelectorAll(`script[data-ezoic-sdk="${marker}"]`).length;
  }
  function srcCount(src: string): number {
    return Array.from(document.getElementsByTagName('script')).filter((s) => s.src === src).length;
  }

  it('injects the cmd stub before the async loader, in order', () => {
    ensureRewardedScript(LOADER_URL);
    const markers = Array.from(document.querySelectorAll('script[data-ezoic-sdk]')).map((s) =>
      s.getAttribute('data-ezoic-sdk'),
    );
    expect(markers).toEqual(['rewarded-stub', 'rewarded-loader']);
    const loader = document.querySelector('script[data-ezoic-sdk="rewarded-loader"]')!;
    expect(loader.getAttribute('src')).toBe(LOADER_URL);
    expect(loader.hasAttribute('async')).toBe(true);
  });

  it('creates the ezRewardedAds cmd queue so commands can be pushed', () => {
    ensureRewardedScript(LOADER_URL);
    const w = window as unknown as EzoicWindow;
    expect(Array.isArray(w.ezRewardedAds?.cmd)).toBe(true);
  });

  it('is idempotent — a second call adds no duplicate scripts', () => {
    ensureRewardedScript(LOADER_URL);
    ensureRewardedScript(LOADER_URL);
    expect(markerCount('rewarded-stub')).toBe(1);
    expect(markerCount('rewarded-loader')).toBe(1);
  });

  it('tolerates a pre-existing host loader with the same src', () => {
    const host = document.createElement('script');
    host.src = LOADER_URL;
    document.head.appendChild(host);
    ensureRewardedScript(LOADER_URL);
    expect(srcCount(LOADER_URL)).toBe(1);
    expect(markerCount('rewarded-loader')).toBe(0);
  });

  it('recognizes a pre-existing host loader carrying a cache-buster query (dedup by path)', () => {
    const host = document.createElement('script');
    host.src = `${LOADER_URL}?cb=1720000000`;
    document.head.appendChild(host);
    ensureRewardedScript(LOADER_URL);
    // The path matches, so the SDK adds no second rewarded loader.
    expect(markerCount('rewarded-loader')).toBe(0);
    expect(
      Array.from(document.getElementsByTagName('script')).filter((s) =>
        s.src.startsWith(LOADER_URL),
      ).length,
    ).toBe(1);
  });

  it('does nothing when given an empty loader URL', () => {
    ensureRewardedScript('');
    expect(document.querySelectorAll('script[data-ezoic-sdk]').length).toBe(0);
  });
});

describe('promise wrappers resolve with the native callback outcome', () => {
  it('requestRewarded resolves { status, msg, adInfo } and forwards config', async () => {
    const api = installRewardedAds();
    const outcome = await requestRewarded({ minCPM: 2, rewardType: 'coins', rewardAmount: 5 });
    expect(outcome).toEqual({ status: true, msg: 'ad ready', adInfo: { fill: 1 } });
    expect(api.request).toHaveBeenCalledWith(expect.any(Function), {
      minCPM: 2,
      rewardType: 'coins',
      rewardAmount: 5,
    });
  });

  it('showRewarded resolves { status, reward, msg, ... } and echoes userInfo', async () => {
    const api = installRewardedAds();
    const outcome = await showRewarded({ rewardName: 'r', userInfo: { uid: 7 } });
    expect(outcome.status).toBe(true);
    expect(outcome.reward).toBe(true);
    expect(outcome.userInfo).toEqual({ uid: 7 });
    expect(api.show).toHaveBeenCalledWith(expect.any(Function), {
      rewardName: 'r',
      userInfo: { uid: 7 },
    });
  });

  it('requestAndShowRewarded resolves the show outcome', async () => {
    const api = installRewardedAds();
    const outcome = await requestAndShowRewarded({ rewardOnNoFill: true });
    expect(outcome).toEqual({ status: true, reward: true, msg: 'ad closed' });
    expect(api.requestAndShow).toHaveBeenCalledWith(expect.any(Function), {
      rewardOnNoFill: true,
      alwaysCallback: true,
      reportFlowErrors: true,
    });
  });

  it('requestRewardedWithOverlay forwards overlay text and config', async () => {
    const api = installRewardedAds();
    const text = { header: 'Unlock', body: ['Watch an ad'] };
    const outcome = await requestRewardedWithOverlay(text, { rewardName: 'article' });
    expect(outcome.reward).toBe(false);
    expect(api.requestWithOverlay).toHaveBeenCalledWith(expect.any(Function), text, {
      rewardName: 'article',
      alwaysCallback: true,
      reportFlowErrors: true,
    });
  });
});

describe('promise wrappers guard against a missing method', () => {
  it('rejects when the loader is present but the method is not a function', async () => {
    installRewardedAds({ request: undefined });
    await expect(requestRewarded()).rejects.toThrow(/window\.ezRewardedAds\.request/);
  });

  it('rejects a missing loader at the default deadline and retires late commands', async () => {
    vi.useFakeTimers();
    const promise = requestRewarded();
    const rejected = expect(promise).rejects.toThrow(/timed out/);
    const queue = (window as unknown as EzoicWindow).ezRewardedAds!.cmd as Array<() => void>;
    const retained = queue[0]!;
    vi.advanceTimersByTime(15000);
    await rejected;
    expect(queue).toHaveLength(0);
    const api = installRewardedAds();
    retained();
    expect(api.request).not.toHaveBeenCalled();
    await expect(requestRewarded()).resolves.toMatchObject({ status: true });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('bounded rewarded calls', () => {
  const outcome = { status: true, reward: true, msg: 'closed' };

  it.each([0, -1, NaN, Infinity, 2147483648])(
    'rejects invalid deadline %s without queuing',
    async (loaderTimeoutMs) => {
      await expect(requestRewarded(undefined, { loaderTimeoutMs })).rejects.toThrow(
        /loaderTimeoutMs/,
      );
      expect((window as unknown as EzoicWindow).ezRewardedAds).toBeUndefined();
    },
  );

  it('runs a late loader once before its deadline and clears the timer', async () => {
    vi.useFakeTimers();
    const promise = requestRewarded(undefined, { loaderTimeoutMs: 100 });
    const queue = (window as unknown as EzoicWindow).ezRewardedAds!.cmd as Array<() => void>;
    const run = queue[0]!;
    vi.advanceTimersByTime(99);
    const api = installRewardedAds();
    run();
    run();
    await expect(promise).resolves.toMatchObject({ status: true });
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([LOADER_URL, 'https://custom.example.com/custom-reward.js'])(
    'rejects script error for %s promptly',
    async (url) => {
      vi.useFakeTimers();
      ensureRewardedScript(url);
      const promise = requestRewarded();
      const rejected = expect(promise).rejects.toThrow(/failed to load/);
      document.querySelector('script[src]')!.dispatchEvent(new Event('error'));
      await rejected;
      expect(vi.getTimerCount()).toBe(0);
      await expect(requestRewarded()).rejects.toThrow(/failed to load/);
    },
  );

  it('allows a recovered loader while the old failed script remains', async () => {
    ensureRewardedScript(LOADER_URL);
    const first = requestRewarded();
    const rejected = expect(first).rejects.toThrow(/failed to load/);
    const queue = (window as unknown as EzoicWindow).ezRewardedAds!.cmd as Array<() => void>;
    const abandoned = queue[0]!;
    const script = document.querySelector('script[src]')!;
    script.dispatchEvent(new Event('error'));
    await rejected;
    const api = installRewardedAds();
    abandoned();
    expect(api.request).not.toHaveBeenCalled();
    await expect(requestRewarded()).resolves.toMatchObject({ status: true });
    expect(script.isConnected).toBe(true);
    expect(api.request).toHaveBeenCalledTimes(1);
  });

  it('detects errors from a pre-included custom loader', async () => {
    const script = document.createElement('script');
    script.src = 'https://custom.example.com/custom.js?cached=1';
    document.head.appendChild(script);
    ensureRewardedScript('https://custom.example.com/custom.js');
    const promise = requestRewarded();
    const rejected = expect(promise).rejects.toThrow(/failed to load/);
    script.dispatchEvent(new Event('error'));
    await rejected;
  });

  it.each(['no fill', 'user cancelled'])(
    'forces terminal callback for %s even with explicit false',
    async (msg) => {
      const result = { status: false, reward: false, msg };
      const native = vi.fn(
        (
          callback: (data: EzoicRewardedShowOutcome) => void,
          config?: { alwaysCallback?: boolean },
        ) => {
          if (config?.alwaysCallback) callback(result);
        },
      );
      const overlay = vi.fn(
        (
          callback: (data: EzoicRewardedShowOutcome) => void,
          _text: unknown,
          config?: { alwaysCallback?: boolean },
        ) => {
          if (config?.alwaysCallback) callback(result);
        },
      );
      installRewardedAds({ requestAndShow: native, requestWithOverlay: overlay });
      await expect(
        requestAndShowRewarded({ alwaysCallback: false, rewardName: 'coins' }),
      ).resolves.toEqual(result);
      await expect(
        requestRewardedWithOverlay(undefined, { alwaysCallback: false }),
      ).resolves.toEqual(result);
      expect(native).toHaveBeenCalledWith(expect.any(Function), {
        alwaysCallback: true,
        reportFlowErrors: true,
        rewardName: 'coins',
      });
    },
  );

  it('settles a user cancel action without reward and releases the page lock', async () => {
    let callback: ((data: EzoicRewardedShowOutcome) => void) | undefined;
    let nativeConfig: { alwaysCallback?: boolean } | undefined;
    const cancel = (): void => {
      if (nativeConfig?.alwaysCallback) {
        callback?.({ status: true, reward: false, msg: 'user cancelled' });
      }
    };
    installRewardedAds({
      requestWithOverlay: (
        next: (data: EzoicRewardedShowOutcome) => void,
        _text: unknown,
        config?: { alwaysCallback?: boolean },
      ) => {
        callback = next;
        nativeConfig = config;
      },
    });
    const settled = vi.fn();
    const promise = requestRewardedWithOverlay(undefined, { alwaysCallback: false }).then(
      (outcome) => {
        settled(outcome);
        return outcome;
      },
    );
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    cancel();
    await expect(promise).resolves.toEqual({
      status: true,
      reward: false,
      msg: 'user cancelled',
    });
    expect(settled).toHaveBeenCalledTimes(1);
    await expect(requestRewarded()).resolves.toMatchObject({ status: true });
  });

  it('aborts before dispatch and never runs the retained command', async () => {
    const controller = new AbortController();
    const promise = requestRewarded(undefined, { signal: controller.signal });
    const rejected = expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    const queue = (window as unknown as EzoicWindow).ezRewardedAds!.cmd as Array<() => void>;
    const run = queue[0]!;
    controller.abort();
    await rejected;
    expect(queue).toHaveLength(0);
    const api = installRewardedAds();
    run();
    expect(api.request).not.toHaveBeenCalled();
    await expect(requestRewarded()).resolves.toMatchObject({ status: true });
  });

  it('rejects an already aborted call without claiming the page lock', async () => {
    const controller = new AbortController();
    controller.abort();
    installRewardedAds();
    await expect(showRewarded(undefined, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect(showRewarded()).resolves.toEqual(expect.objectContaining({ reward: true }));
  });

  it('rejects queued duplicates without sharing the first reward', async () => {
    const controller = new AbortController();
    const first = requestRewarded(undefined, { signal: controller.signal });
    const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(showRewarded()).rejects.toThrow(/busy/);
    controller.abort();
    await rejected;
  });

  it('holds the active lock after abort until native completion; old callbacks cannot release a new lock', async () => {
    const callbacks: Array<(data: EzoicRewardedShowOutcome) => void> = [];
    installRewardedAds({ show: vi.fn((callback) => callbacks.push(callback)) });
    const controller = new AbortController();
    const first = showRewarded(undefined, { signal: controller.signal });
    const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await rejected;
    await expect(showRewarded()).rejects.toThrow(/busy/);
    callbacks[0]!(outcome);
    const second = showRewarded();
    callbacks[0]!(outcome);
    await expect(showRewarded()).rejects.toThrow(/busy/);
    callbacks[1]!(outcome);
    await expect(second).resolves.toEqual(outcome);
  });

  it('never times out active playback and resolves duplicate callbacks once', async () => {
    vi.useFakeTimers();
    let callback!: (data: EzoicRewardedShowOutcome) => void;
    installRewardedAds({
      show: vi.fn((cb) => {
        callback = cb;
      }),
    });
    const settled = vi.fn();
    const promise = showRewarded(undefined, { loaderTimeoutMs: 10 }).then(settled);
    vi.advanceTimersByTime(60000);
    expect(settled).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await expect(showRewarded()).rejects.toThrow(/busy/);
    callback(outcome);
    callback(outcome);
    await promise;
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('keeps later loader commands when a dispatched command fails', async () => {
    const promise = requestRewarded();
    const rejected = expect(promise).rejects.toThrow(/is not available/);
    const next = vi.fn();
    pushToRewardedCmd(next);
    const queue = (window as unknown as EzoicWindow).ezRewardedAds!.cmd as Array<() => void>;
    installRewardedAds({ request: undefined });
    queue.forEach((run) => run());
    await rejected;
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('releases the lock when native invocation throws', async () => {
    installRewardedAds({
      request: () => {
        throw new Error('native failed');
      },
    });
    await expect(requestRewarded()).rejects.toThrow('native failed');
    installRewardedAds();
    await expect(requestRewarded()).resolves.toMatchObject({ status: true });
  });
});

describe('rewarded input and foreign-flow contracts', () => {
  it.each([
    null,
    false,
    'bad',
    [],
    { minCPM: 'bad' },
    { minCPM: Infinity },
    { rewardAmount: NaN },
    { rewardAmount: '1' },
    { rewardType: false },
    { rewardName: 3 },
    { alwaysCallback: 'yes' },
    { rewardOnNoFill: 1 },
    { loadingOverlay: null },
    { lockScroll: 'yes' },
    { dontAsk: 1 },
    { userInfo: null },
    { userInfo: 'bad' },
    { userInfo: [] },
    { rewardKey: false },
    { rewardCountdownText: {} },
    { rewardOverlayText: 1 },
    { theme: 'bad' },
    { theme: [] },
    { onRequestStart: 'bad' },
    { onAdReady: false },
    { onShowStart: 1 },
    { skipNoFillOverlay: 'bad' },
    { reportFlowErrors: 1 },
  ])('rejects invalid config %j without native calls or a stuck lock', async (config) => {
    const api = installRewardedAds();
    for (const call of [
      () => requestRewarded(config as never),
      () => showRewarded(config as never),
      () => requestAndShowRewarded(config as never),
      () => requestRewardedWithOverlay(undefined, config as never),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(TypeError);
    }
    for (const method of ['request', 'show', 'requestAndShow', 'requestWithOverlay']) {
      expect(api[method]).not.toHaveBeenCalled();
    }
    await expect(requestRewarded()).resolves.toMatchObject({ status: true });
  });

  it.each([
    null,
    [],
    'bad',
    { header: 1 },
    { accept: false },
    { cancel: null },
    { body: 'bad' },
    { body: {} },
    { body: [1] },
  ])('rejects invalid overlay text %j and permits the next valid call', async (text) => {
    const api = installRewardedAds();
    await expect(requestRewardedWithOverlay(text as never)).rejects.toBeInstanceOf(TypeError);
    expect(api.requestWithOverlay).not.toHaveBeenCalled();
    await expect(requestRewardedWithOverlay({ body: ['Watch'] })).resolves.toMatchObject({
      reward: false,
    });
  });

  it('preserves valid native extension fields from JavaScript', async () => {
    const api = installRewardedAds();
    const config = {
      rewardKey: 'coins',
      rewardCountdownText: '{seconds}',
      rewardOverlayText: 'Watch',
      theme: { logo: false },
      onRequestStart: vi.fn(),
      onAdReady: vi.fn(),
      onShowStart: vi.fn(),
      skipNoFillOverlay: true,
    };
    await requestRewardedWithOverlay(undefined, config as never);
    expect(api.requestWithOverlay).toHaveBeenCalledWith(expect.any(Function), undefined, {
      ...config,
      alwaysCallback: true,
      reportFlowErrors: true,
    });
  });

  it('rechecks queued input before dispatch when the caller mutates it', async () => {
    const config = { rewardName: 'coins' };
    const promise = showRewarded(config);
    const rejected = expect(promise).rejects.toBeInstanceOf(TypeError);
    const queue = (window as unknown as EzoicWindow).ezRewardedAds!.cmd as Array<() => void>;
    Object.assign(config, { rewardName: false });
    const api = installRewardedAds();
    queue.forEach((run) => run());
    await rejected;
    expect(api.show).not.toHaveBeenCalled();
    await expect(showRewarded()).resolves.toMatchObject({ reward: true });
  });

  it.each(['reward in progress', 'request superseded'])(
    'never grants a no-fill reward for foreign flow: %s',
    async (msg) => {
      const respond = (
        cb: (result: EzoicRewardedShowOutcome) => void,
        config?: { reportFlowErrors?: boolean; alwaysCallback?: boolean; rewardOnNoFill?: boolean },
      ): void => {
        if (config?.reportFlowErrors && config.alwaysCallback) {
          cb({ status: false, reward: false, msg });
        } else if (config?.rewardOnNoFill) {
          cb({ status: true, reward: true, msg: 'failed to load ad' });
        }
      };
      installRewardedAds({
        requestAndShow: respond,
        requestWithOverlay: (
          cb: Parameters<typeof respond>[0],
          _text: unknown,
          config: Parameters<typeof respond>[1],
        ) => respond(cb, config),
      });
      const config = { rewardOnNoFill: true };
      await expect(requestAndShowRewarded(config)).resolves.toEqual({
        status: false,
        reward: false,
        msg,
      });
      await expect(requestRewardedWithOverlay(undefined, config)).resolves.toEqual({
        status: false,
        reward: false,
        msg,
      });
      expect(config).toEqual({ rewardOnNoFill: true });
    },
  );
});

describe('fire-and-forget passthroughs', () => {
  it('registerRewarded forwards to the native register', () => {
    const api = installRewardedAds();
    registerRewarded();
    expect(api.register).toHaveBeenCalledTimes(1);
  });

  it('rewardedContentLocker forwards the action and config', () => {
    const api = installRewardedAds();
    const action = vi.fn();
    const config = { rewardName: 'unlock' };
    rewardedContentLocker(action, config);
    expect(api.contentLocker).toHaveBeenCalledWith(action, config);
  });

  it('does not throw when the loader has not loaded', () => {
    delete (window as unknown as EzoicWindow).ezRewardedAds;
    expect(() => registerRewarded()).not.toThrow();
    expect(() => rewardedContentLocker('https://example.com/premium')).not.toThrow();
  });
});

describe('initRewardedAds', () => {
  it('drives ezstandalone.initRewardedAds through the ezstandalone cmd queue', () => {
    const initFn = vi.fn();
    (window as unknown as EzoicWindow).ezstandalone = {
      cmd: immediateQueue(),
      initRewardedAds: initFn,
    };
    initRewardedAds({ anchor: true, interstitial: false });
    expect(initFn).toHaveBeenCalledWith({ anchor: true, interstitial: false });
  });

  it('does not throw when ezstandalone has not loaded', () => {
    delete (window as unknown as EzoicWindow).ezstandalone;
    expect(() => initRewardedAds()).not.toThrow();
    const w = window as unknown as EzoicWindow;
    expect((w.ezstandalone!.cmd as unknown as unknown[]).length).toBe(1);
  });
});
