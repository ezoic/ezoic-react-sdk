import { useCallback, useEffect, useRef, useState } from 'react';
import { createGameSDK } from '@ezoic/game-sdk';

type GameClient = ReturnType<typeof createGameSDK>;
type InitOptions = NonNullable<Parameters<GameClient['init']>[0]>;
/** Game state accessors and actions used while an ad is shown. */
export interface EzoicGameLifecycle {
  isPaused(): boolean;
  pause(): void;
  resume(): void;
  isMuted(): boolean;
  mute(): void;
  unmute(): void;
}
/** Core initialization settings and optional game pause/audio controls. */
export type UseEzoicGameOptions = InitOptions & { lifecycle?: EzoicGameLifecycle };
/** Commercial break settings; onStart runs after managed pause and mute. */
export type EzoicGameCommercialOptions = NonNullable<Parameters<GameClient['commercialBreak']>[0]>;
/** Rewarded break settings; grant a reward only when rewarded is true. */
export type EzoicGameRewardedOptions = NonNullable<Parameters<GameClient['rewardedBreak']>[0]>;
/** Terminal ad result. Commercial breaks and all failures have rewarded=false. */
export type EzoicGameBreakOutcome = (
  | Awaited<ReturnType<GameClient['commercialBreak']>>
  | Awaited<ReturnType<GameClient['rewardedBreak']>>
  | { success: false; error: string; message?: string }
) & { rewarded: boolean };

type ActiveBreak = { cancel(): void };
type OwnedClient = { client: GameClient; ready: boolean; active: ActiveBreak | null };

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
function failure(error: string, message?: string): EzoicGameBreakOutcome {
  return { success: false, rewarded: false, error, ...(message ? { message } : {}) };
}

/**
 * Own a core client for this mount and restore only game state changed by each ad.
 * Calls stay stable across renders. Cleanup cancels pending hook results and
 * destroys the client; callback faults retain the break lock until the ad ends.
 */
export function useEzoicGame(options: UseEzoicGameOptions) {
  const lifecycle = useRef(options.lifecycle);
  const owner = useRef<OwnedClient | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [environment, setEnvironment] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const { mode = 'live', breakCooldownSec } = options;

  useEffect(() => {
    lifecycle.current = options.lifecycle;
  }, [options.lifecycle]);

  useEffect(() => {
    setReady(false);
    setBusy(false);
    setEnvironment(null);
    setError(null);
    let owned: OwnedClient;
    try {
      owned = { client: createGameSDK(), ready: false, active: null };
      owner.current = owned;
      Promise.resolve(owned.client.init({ mode, breakCooldownSec })).then(
        (result) => {
          if (owner.current !== owned) return;
          owned.ready = owned.client.ready;
          setReady(owned.ready);
          setEnvironment(owned.client.environment);
          if (result.error) setError(new Error(result.message || result.error));
        },
        (cause: unknown) => {
          if (owner.current === owned) setError(asError(cause));
        },
      );
    } catch (cause) {
      setError(asError(cause));
      const failedOwner = owner.current;
      owner.current = null;
      if (failedOwner) {
        try {
          failedOwner.client.destroy();
        } catch (destroyError) {
          setError(asError(destroyError));
        }
      }
      return;
    }
    return () => {
      owner.current = null;
      owned.active?.cancel();
      try {
        owned.client.destroy();
      } catch (cause) {
        // Cleanup cannot update unmounted React state.
        console.error('Ezoic game client cleanup failed', asError(cause));
      }
    };
  }, [mode, breakCooldownSec]);

  const runBreak = useCallback(
    (
      kind: 'commercialBreak' | 'rewardedBreak',
      config: EzoicGameCommercialOptions | EzoicGameRewardedOptions = {},
    ): Promise<EzoicGameBreakOutcome> => {
      const owned = owner.current;
      if (!owned) return Promise.resolve(failure('cancelled'));
      if (!owned.ready) return Promise.resolve(failure('notReady'));
      if (owned.active) return Promise.resolve(failure('busy'));
      setBusy(true);
      setError(null);
      return new Promise((resolve) => {
        let settled = false;
        let started = false;
        let changedPause = false;
        let changedMute = false;
        let captured: EzoicGameLifecycle | undefined;
        let callbackFailure: Error | null = null;
        const finish = (outcome: EzoicGameBreakOutcome) => {
          if (settled) return;
          settled = true;
          let restoreError: Error | null = null;
          if (changedMute) {
            try {
              captured?.unmute();
            } catch (cause) {
              restoreError = asError(cause);
            }
          }
          if (changedPause) {
            try {
              captured?.resume();
            } catch (cause) {
              restoreError ??= asError(cause);
            }
          }
          owned.active = null;
          if (owner.current === owned) {
            setBusy(false);
            if (restoreError) setError(restoreError);
          }
          const lifecycleError = restoreError ?? callbackFailure;
          resolve(
            lifecycleError && outcome.error !== 'cancelled'
              ? failure('lifecycle', lifecycleError.message)
              : outcome,
          );
        };
        owned.active = { cancel: () => finish(failure('cancelled')) };
        const onStart = () => {
          if (settled || started || owner.current !== owned) return;
          started = true;
          captured = lifecycle.current;
          try {
            if (captured) {
              const paused = captured.isPaused();
              const muted = captured.isMuted();
              if (!paused) {
                changedPause = true;
                captured.pause();
              }
              if (!muted) {
                changedMute = true;
                captured.mute();
              }
            }
            config.onStart?.();
          } catch (cause) {
            callbackFailure = asError(cause);
            if (owner.current === owned) setError(callbackFailure);
          }
        };
        try {
          const call =
            kind === 'commercialBreak'
              ? owned.client.commercialBreak({ ...config, onStart })
              : owned.client.rewardedBreak({ ...config, onStart });
          Promise.resolve(call).then(
            (outcome) =>
              finish({
                ...outcome,
                rewarded:
                  kind === 'rewardedBreak' &&
                  outcome.success &&
                  'rewarded' in outcome &&
                  outcome.rewarded === true,
              }),
            (cause: unknown) => {
              if (settled) return;
              const callError = asError(cause);
              if (owner.current === owned) setError(callError);
              finish(failure('internal', callError.message));
            },
          );
        } catch (cause) {
          const callError = asError(cause);
          if (owner.current === owned) setError(callError);
          finish(failure('internal', callError.message));
        }
      });
    },
    [],
  );

  const commercialBreak = useCallback(
    (config?: EzoicGameCommercialOptions) => runBreak('commercialBreak', config),
    [runBreak],
  );
  const rewardedBreak = useCallback(
    (config?: EzoicGameRewardedOptions) => runBreak('rewardedBreak', config),
    [runBreak],
  );
  const signalGameplay = useCallback(async (kind: 'gameplayStart' | 'gameplayStop') => {
    const owned = owner.current;
    if (!owned) return failure('cancelled');
    if (!owned.ready) return failure('notReady');
    try {
      const outcome = await owned.client[kind]();
      return owner.current === owned ? outcome : failure('cancelled');
    } catch (cause) {
      const callError = asError(cause);
      if (owner.current === owned) setError(callError);
      return failure('internal', callError.message);
    }
  }, []);
  const gameplayStart = useCallback(() => signalGameplay('gameplayStart'), [signalGameplay]);
  const gameplayStop = useCallback(() => signalGameplay('gameplayStop'), [signalGameplay]);

  return {
    ready,
    busy,
    environment,
    error,
    commercialBreak,
    rewardedBreak,
    gameplayStart,
    gameplayStop,
  };
}
