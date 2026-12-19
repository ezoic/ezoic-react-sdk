import { StrictMode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGameSDK } from '@ezoic/game-sdk';
import { useEzoicGame } from './useEzoicGame';
import type { EzoicGameLifecycle } from './useEzoicGame';

vi.mock('@ezoic/game-sdk', () => ({ createGameSDK: vi.fn() }));

type Outcome = { success: boolean; rewarded?: boolean; error?: string };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function makeClient() {
  const pending = deferred<Outcome>();
  let start: (() => void) | undefined;
  return {
    ready: true,
    environment: 'local',
    init: vi.fn().mockResolvedValue({ environment: 'local' }),
    destroy: vi.fn(),
    commercialBreak: vi.fn((config?: { onStart?: () => void }) => {
      start = config?.onStart;
      return pending.promise;
    }),
    rewardedBreak: vi.fn((config?: { onStart?: () => void }) => {
      start = config?.onStart;
      return pending.promise;
    }),
    gameplayStart: vi.fn().mockResolvedValue({ success: true }),
    gameplayStop: vi.fn().mockResolvedValue({ success: true }),
    pending,
    start: () => start?.(),
  };
}
function makeLifecycle(paused = false, muted = false) {
  return {
    isPaused: vi.fn(() => paused),
    pause: vi.fn(() => {
      paused = true;
    }),
    resume: vi.fn(() => {
      paused = false;
    }),
    isMuted: vi.fn(() => muted),
    mute: vi.fn(() => {
      muted = true;
    }),
    unmute: vi.fn(() => {
      muted = false;
    }),
  };
}
let client: ReturnType<typeof makeClient>;
beforeEach(() => {
  client = makeClient();
  vi.mocked(createGameSDK).mockReset();
  vi.mocked(createGameSDK).mockImplementation(
    () => client as unknown as ReturnType<typeof createGameSDK>,
  );
});
afterEach(cleanup);
async function mount(lifecycle = makeLifecycle()) {
  const hook = renderHook(() => useEzoicGame({ mode: 'test', lifecycle }));
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  return { ...hook, lifecycle };
}
describe('useEzoicGame ownership', () => {
  it('pauses only at start and restores each changed bit exactly once', async () => {
    const { result, lifecycle } = await mount();
    let pending!: ReturnType<typeof result.current.rewardedBreak>;
    act(() => {
      pending = result.current.rewardedBreak();
    });
    expect(lifecycle.pause).not.toHaveBeenCalled();
    act(() => {
      client.start();
      client.start();
    });
    expect(lifecycle.pause).toHaveBeenCalledTimes(1);
    expect(lifecycle.mute).toHaveBeenCalledTimes(1);
    await act(async () => {
      client.pending.resolve({ success: true, rewarded: true });
      expect(await pending).toEqual({ success: true, rewarded: true });
    });
    expect(lifecycle.resume).toHaveBeenCalledTimes(1);
    expect(lifecycle.unmute).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(false);
  });
  it('keeps preexisting pause and mute', async () => {
    const { result, lifecycle } = await mount(makeLifecycle(true, true));
    await act(async () => {
      const pending = result.current.commercialBreak();
      client.start();
      client.pending.resolve({ success: true });
      await pending;
    });
    expect(lifecycle.pause).not.toHaveBeenCalled();
    expect(lifecycle.mute).not.toHaveBeenCalled();
    expect(lifecycle.resume).not.toHaveBeenCalled();
    expect(lifecycle.unmute).not.toHaveBeenCalled();
  });
  it.each([
    { paused: true, muted: false },
    { paused: false, muted: true },
  ])('restores only changed bits for pause=$paused mute=$muted', async ({ paused, muted }) => {
    const { result, lifecycle } = await mount(makeLifecycle(paused, muted));
    await act(async () => {
      const pending = result.current.rewardedBreak();
      client.start();
      client.pending.resolve({ success: true, rewarded: true });
      await pending;
    });
    expect(lifecycle.resume).toHaveBeenCalledTimes(paused ? 0 : 1);
    expect(lifecycle.unmute).toHaveBeenCalledTimes(muted ? 0 : 1);
  });
  it('leaves gameplay unchanged when no ad starts', async () => {
    const { result, lifecycle } = await mount();
    await act(async () => {
      const pending = result.current.rewardedBreak();
      client.pending.resolve({ success: false, rewarded: false, error: 'unfilled' });
      expect(await pending).toMatchObject({ success: false, error: 'unfilled' });
    });
    expect(lifecycle.isPaused).not.toHaveBeenCalled();
    expect(lifecycle.resume).not.toHaveBeenCalled();
    expect(lifecycle.unmute).not.toHaveBeenCalled();
  });
  it.each(['cancel', 'reject'] as const)('restores after %s following start', async (kind) => {
    const { result, lifecycle } = await mount();
    await act(async () => {
      const pending = result.current.rewardedBreak();
      client.start();
      if (kind === 'cancel')
        client.pending.resolve({ success: false, rewarded: false, error: 'cancelled' });
      else client.pending.reject(new Error('bridge failed'));
      expect(await pending).toMatchObject({ success: false, rewarded: false });
    });
    expect(lifecycle.resume).toHaveBeenCalledTimes(1);
    expect(lifecycle.unmute).toHaveBeenCalledTimes(1);
    if (kind === 'reject') expect(result.current.error?.message).toBe('bridge failed');
  });
  it('rejects duplicate breaks without sharing a reward promise', async () => {
    const { result } = await mount();
    await act(async () => {
      const first = result.current.rewardedBreak();
      const second = result.current.rewardedBreak();
      expect(second).not.toBe(first);
      expect(await second).toEqual({ success: false, rewarded: false, error: 'busy' });
      expect(await result.current.commercialBreak()).toMatchObject({ error: 'busy' });
      client.pending.resolve({ success: true, rewarded: true });
      expect(await first).toMatchObject({ rewarded: true });
    });
    expect(client.rewardedBreak).toHaveBeenCalledTimes(1);
    expect(client.commercialBreak).not.toHaveBeenCalled();
  });
  it('cancels pending rewards and ignores late start after unmount', async () => {
    const { result, unmount, lifecycle } = await mount();
    const retained = result.current.rewardedBreak;
    let pending!: ReturnType<typeof retained>;
    act(() => {
      pending = retained();
    });
    unmount();
    expect(await pending).toEqual({ success: false, rewarded: false, error: 'cancelled' });
    client.start();
    client.pending.resolve({ success: true, rewarded: true });
    expect(lifecycle.pause).not.toHaveBeenCalled();
    expect(await retained()).toMatchObject({ success: false, rewarded: false });
    expect(client.destroy).toHaveBeenCalledTimes(1);
  });
  it('restores a started break once on unmount and discards its late reward', async () => {
    const { result, unmount, lifecycle } = await mount();
    let pending!: ReturnType<typeof result.current.rewardedBreak>;
    act(() => {
      pending = result.current.rewardedBreak();
      client.start();
    });
    unmount();
    expect(await pending).toMatchObject({ error: 'cancelled', rewarded: false });
    client.pending.resolve({ success: true, rewarded: true });
    await client.pending.promise;
    expect(lifecycle.resume).toHaveBeenCalledTimes(1);
    expect(lifecycle.unmute).toHaveBeenCalledTimes(1);
  });
  it('uses latest lifecycle on start and captures it for restore', async () => {
    const first = makeLifecycle();
    const second = makeLifecycle();
    const third = makeLifecycle();
    const { result, rerender } = renderHook(
      ({ lifecycle }: { lifecycle: EzoicGameLifecycle }) =>
        useEzoicGame({ mode: 'test', lifecycle }),
      { initialProps: { lifecycle: first } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    const stable = result.current.rewardedBreak;
    act(() => {
      void result.current.rewardedBreak();
    });
    rerender({ lifecycle: second });
    act(() => {
      client.start();
    });
    rerender({ lifecycle: third });
    await act(async () => {
      client.pending.resolve({ success: true, rewarded: true });
      await client.pending.promise;
    });
    expect(result.current.rewardedBreak).toBe(stable);
    expect(createGameSDK).toHaveBeenCalledTimes(1);
    expect(first.pause).not.toHaveBeenCalled();
    expect(second.pause).toHaveBeenCalledTimes(1);
    expect(second.resume).toHaveBeenCalledTimes(1);
    expect(third.resume).not.toHaveBeenCalled();
  });
  it('restores both bits when user onStart throws', async () => {
    const { result, lifecycle } = await mount();
    let pending!: ReturnType<typeof result.current.rewardedBreak>;
    act(() => {
      pending = result.current.rewardedBreak({
        onStart: () => {
          throw new Error('scene failed');
        },
      });
      client.start();
    });
    expect(lifecycle.resume).not.toHaveBeenCalled();
    expect(lifecycle.unmute).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(true);
    expect(await result.current.rewardedBreak()).toMatchObject({ error: 'busy', rewarded: false });
    await act(async () => {
      client.pending.resolve({ success: true, rewarded: true });
      expect(await pending).toMatchObject({ success: false, rewarded: false, error: 'lifecycle' });
    });
    expect(result.current.error?.message).toBe('scene failed');
    expect(lifecycle.resume).toHaveBeenCalledTimes(1);
    expect(lifecycle.unmute).toHaveBeenCalledTimes(1);
  });
  it('still resumes when unmute throws and reports restore failure', async () => {
    const lifecycle = makeLifecycle();
    lifecycle.unmute.mockImplementation(() => {
      throw new Error('sound failed');
    });
    const { result } = await mount(lifecycle);
    await act(async () => {
      const pending = result.current.rewardedBreak();
      client.start();
      client.pending.resolve({ success: true, rewarded: true });
      expect(await pending).toMatchObject({ success: false, rewarded: false, error: 'lifecycle' });
    });
    expect(lifecycle.resume).toHaveBeenCalledTimes(1);
    expect(result.current.error?.message).toBe('sound failed');
  });
  it('rejects actions until init finishes and exposes init failures', async () => {
    const init = deferred<{ environment: string }>();
    client.init.mockImplementation(() => init.promise);
    const { result } = renderHook(() => useEzoicGame({ mode: 'test' }));
    expect(await result.current.rewardedBreak()).toMatchObject({
      error: 'notReady',
      rewarded: false,
    });
    await act(async () => {
      init.reject(new Error('init failed'));
      await init.promise.catch(() => {});
    });
    expect(result.current.ready).toBe(false);
    expect(result.current.error?.message).toBe('init failed');
    expect(client.rewardedBreak).not.toHaveBeenCalled();
  });
  it('recreates the client for meaningful init changes', async () => {
    const { result, rerender } = renderHook(
      ({ mode }: { mode: 'test' | 'live' }) => useEzoicGame({ mode }),
      { initialProps: { mode: 'test' as 'test' | 'live' } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    const second = makeClient();
    vi.mocked(createGameSDK).mockImplementation(
      () => second as unknown as ReturnType<typeof createGameSDK>,
    );
    rerender({ mode: 'live' });
    await waitFor(() => expect(second.init).toHaveBeenCalledWith({ mode: 'live' }));
    expect(client.destroy).toHaveBeenCalledTimes(1);
    expect(createGameSDK).toHaveBeenCalledTimes(2);
  });
  it.each(['mode', 'cooldown'] as const)(
    'cancels an active break on %s reset without affecting the new client',
    async (changed) => {
      const oldLifecycle = makeLifecycle();
      const newLifecycle = makeLifecycle();
      const { result, rerender } = renderHook(
        ({
          mode,
          cooldown,
          lifecycle,
        }: {
          mode: 'test' | 'live';
          cooldown: number;
          lifecycle: EzoicGameLifecycle;
        }) => useEzoicGame({ mode, breakCooldownSec: cooldown, lifecycle }),
        { initialProps: { mode: 'test' as 'test' | 'live', cooldown: 0, lifecycle: oldLifecycle } },
      );
      await waitFor(() => expect(result.current.ready).toBe(true));
      let oldPending!: ReturnType<typeof result.current.rewardedBreak>;
      act(() => {
        oldPending = result.current.rewardedBreak();
        client.start();
      });
      expect(oldLifecycle.pause).toHaveBeenCalledTimes(1);
      expect(oldLifecycle.mute).toHaveBeenCalledTimes(1);
      const second = makeClient();
      vi.mocked(createGameSDK).mockImplementation(
        () => second as unknown as ReturnType<typeof createGameSDK>,
      );
      rerender({
        mode: changed === 'mode' ? 'live' : 'test',
        cooldown: changed === 'cooldown' ? 10 : 0,
        lifecycle: newLifecycle,
      });
      expect(await oldPending).toEqual({
        success: false,
        rewarded: false,
        error: 'cancelled',
      });
      await waitFor(() => expect(result.current.ready).toBe(true));
      expect(client.destroy).toHaveBeenCalledTimes(1);
      expect(oldLifecycle.resume).toHaveBeenCalledTimes(1);
      expect(oldLifecycle.unmute).toHaveBeenCalledTimes(1);
      expect(result.current.busy).toBe(false);
      let newPending!: ReturnType<typeof result.current.rewardedBreak>;
      const received = vi.fn();
      act(() => {
        newPending = result.current.rewardedBreak();
        void newPending.then(received);
        second.start();
      });
      await act(async () => {
        client.start();
        client.pending.resolve({ success: true, rewarded: true });
        await client.pending.promise;
      });
      expect(result.current.busy).toBe(true);
      expect(received).not.toHaveBeenCalled();
      expect(oldLifecycle.resume).toHaveBeenCalledTimes(1);
      expect(oldLifecycle.unmute).toHaveBeenCalledTimes(1);
      expect(newLifecycle.pause).toHaveBeenCalledTimes(1);
      expect(newLifecycle.mute).toHaveBeenCalledTimes(1);
      expect(newLifecycle.resume).not.toHaveBeenCalled();
      expect(newLifecycle.unmute).not.toHaveBeenCalled();
      expect(second.destroy).not.toHaveBeenCalled();
      await act(async () => {
        second.pending.resolve({ success: true, rewarded: true });
        expect(await newPending).toMatchObject({ success: true, rewarded: true });
      });
      expect(received).toHaveBeenCalledTimes(1);
      expect(newLifecycle.resume).toHaveBeenCalledTimes(1);
      expect(newLifecycle.unmute).toHaveBeenCalledTimes(1);
      expect(result.current.busy).toBe(false);
    },
  );
  it('does not recreate for inline lifecycle objects or omitted default mode', async () => {
    const { result, rerender } = renderHook(
      ({ explicit }: { explicit: boolean }) =>
        useEzoicGame({
          ...(explicit ? { mode: 'live' as const } : {}),
          breakCooldownSec: 0,
          lifecycle: { ...makeLifecycle() },
        }),
      { initialProps: { explicit: false } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    const actions = result.current;
    rerender({ explicit: true });
    expect(createGameSDK).toHaveBeenCalledTimes(1);
    expect(result.current.rewardedBreak).toBe(actions.rewardedBreak);
    expect(result.current.commercialBreak).toBe(actions.commercialBreak);
    expect(result.current.gameplayStart).toBe(actions.gameplayStart);
    expect(result.current.gameplayStop).toBe(actions.gameplayStop);
  });
  it('recreates on cooldown changes and passes invalid numbers unchanged', async () => {
    const { result, rerender } = renderHook(
      ({ cooldown }: { cooldown: number }) =>
        useEzoicGame({ mode: 'test', breakCooldownSec: cooldown }),
      { initialProps: { cooldown: 0 } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    const second = makeClient();
    vi.mocked(createGameSDK).mockImplementation(
      () => second as unknown as ReturnType<typeof createGameSDK>,
    );
    rerender({ cooldown: Number.NaN });
    await waitFor(() =>
      expect(second.init).toHaveBeenCalledWith({
        mode: 'test',
        breakCooldownSec: Number.NaN,
      }),
    );
    expect(client.destroy).toHaveBeenCalledTimes(1);
    rerender({ cooldown: Number.NaN });
    expect(createGameSDK).toHaveBeenCalledTimes(2);
  });
  it('exposes failures returned by init without inventing a test environment', async () => {
    client.environment = 'unavailable';
    client.init.mockResolvedValue({
      environment: 'unavailable',
      error: 'noParent',
      message: 'No live host',
    });
    const { result } = renderHook(() => useEzoicGame({ mode: 'live' }));
    await waitFor(() => expect(result.current.error?.message).toBe('No live host'));
    expect(result.current.environment).toBe('unavailable');
    expect(result.current.ready).toBe(client.ready);
  });
  it('destroys each StrictMode effect instance without late init updates', async () => {
    const first = makeClient();
    const second = makeClient();
    const init = deferred<{ environment: string }>();
    first.init.mockImplementation(() => init.promise);
    vi.mocked(createGameSDK)
      .mockImplementationOnce(() => first as unknown as ReturnType<typeof createGameSDK>)
      .mockImplementationOnce(() => second as unknown as ReturnType<typeof createGameSDK>);
    const { result, unmount } = renderHook(() => useEzoicGame({ mode: 'test' }), {
      wrapper: StrictMode,
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(first.destroy).toHaveBeenCalledTimes(1);
    await act(async () => {
      init.resolve({ environment: 'stale' });
      await init.promise;
    });
    expect(result.current.environment).toBe('local');
    unmount();
    expect(second.destroy).toHaveBeenCalledTimes(1);
  });
  it('routes gameplay signals and rejects retained signals after unmount', async () => {
    const { result, unmount } = await mount();
    const retained = result.current.gameplayStart;
    expect(await retained()).toEqual({ success: true });
    expect(await result.current.gameplayStop()).toEqual({ success: true });
    expect(client.gameplayStart).toHaveBeenCalledTimes(1);
    expect(client.gameplayStop).toHaveBeenCalledTimes(1);
    unmount();
    expect(await retained()).toMatchObject({ success: false, error: 'cancelled' });
  });
});
