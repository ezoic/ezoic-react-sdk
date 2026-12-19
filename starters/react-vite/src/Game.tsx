'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { EzoicProvider, useEzoicGame } from '@ezoic/react-sdk';
import { gameReducer, initialState } from './game-state';

import { parseGameMode } from './game-mode';

const mode = parseGameMode(import.meta.env.VITE_EZOIC_GAME_MODE);

export default function Game() {
  if (mode === null)
    return (
      <main>
        <h1>Game mode error</h1>
        <p role="alert">Set the public game mode to test or live. No game or ads were started.</p>
      </main>
    );
  return mode === 'live' ? (
    <EzoicProvider>
      <TapGame mode={mode} />
    </EzoicProvider>
  ) : (
    <TapGame mode={mode} />
  );
}

function TapGame({ mode }: { mode: 'test' | 'live' }) {
  const [state, dispatch] = useReducer(gameReducer, initialState);
  const [paused, setPaused] = useState(true);
  const [muted, setMuted] = useState(false);
  const [pending, setPending] = useState(false);
  const [commercial, setCommercial] = useState(false);
  const [notice, setNotice] = useState(
    'Press Play, then tap the lit tile. Each 10 seconds costs one life.',
  );
  const pausedRef = useRef(true);
  const mutedRef = useRef(false);
  const mounted = useRef(false);
  const requestInFlight = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const volume = useRef<GainNode | null>(null);

  const pause = useCallback(() => {
    pausedRef.current = true;
    if (mounted.current) setPaused(true);
  }, []);
  const resume = useCallback(() => {
    pausedRef.current = false;
    if (mounted.current) setPaused(false);
  }, []);
  const mute = useCallback(() => {
    mutedRef.current = true;
    if (audio.current && volume.current)
      volume.current.gain.setValueAtTime(0, audio.current.currentTime);
    if (mounted.current) setMuted(true);
  }, []);
  const unmute = useCallback(() => {
    mutedRef.current = false;
    if (audio.current && volume.current)
      volume.current.gain.setValueAtTime(0.04, audio.current.currentTime);
    if (mounted.current) setMuted(false);
  }, []);
  const lifecycle = useMemo(
    () => ({
      isPaused: () => pausedRef.current,
      pause,
      resume,
      isMuted: () => mutedRef.current,
      mute,
      unmute,
    }),
    [pause, resume, mute, unmute],
  );
  const sdk = useEzoicGame({ mode, lifecycle });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const context = audio.current;
      audio.current = null;
      volume.current = null;
      if (context)
        void context
          .close()
          .catch((error: unknown) => console.error('Could not close game audio', error));
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!pausedRef.current && !requestInFlight.current) dispatch({ type: 'tick' });
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (sdk.ready && !paused && state.lives > 0 && !sdk.busy && !pending) sdk.gameplayStart();
    else sdk.gameplayStop();
  }, [sdk.ready, sdk.busy, sdk.gameplayStart, sdk.gameplayStop, paused, pending, state.lives]);

  async function tickSound() {
    if (mutedRef.current) return;
    try {
      let context = audio.current;
      if (!context) {
        context = new AudioContext();
        audio.current = context;
        volume.current = context.createGain();
        volume.current.gain.value = 0.04;
        volume.current.connect(context.destination);
      }
      await context.resume();
      if (!mounted.current || mutedRef.current || context !== audio.current) return;
      const oscillator = context.createOscillator();
      oscillator.frequency.value = 440 + (state.level % 4) * 110;
      const output = volume.current;
      if (!output) return;
      oscillator.connect(output);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.07);
      oscillator.onended = () => oscillator.disconnect();
    } catch (error) {
      if (mounted.current)
        setNotice('Sound unavailable: ' + (error instanceof Error ? error.message : String(error)));
    }
  }

  function hit(target: number) {
    if (
      pausedRef.current ||
      requestInFlight.current ||
      sdk.busy ||
      state.lives === 0 ||
      target !== state.target
    )
      return;
    dispatch({ type: 'hit', target });
    void tickSound();
  }

  async function takeBreak(kind: 'reward' | 'level') {
    if (requestInFlight.current || sdk.busy || !sdk.ready) return;
    requestInFlight.current = true;
    setPending(true);
    try {
      if (kind === 'reward') {
        const result = await sdk.rewardedBreak();
        if (!mounted.current) return;
        if (result.success && 'rewarded' in result && result.rewarded) {
          dispatch({ type: 'reward' });
          setNotice(
            'simulated' in result && result.simulated
              ? 'TEST reward: one life added. No paid ad was shown.'
              : 'Reward earned: one life added.',
          );
        } else {
          setNotice(
            'No reward: ' +
              (result.message || result.error || 'Ad unavailable, cancelled, or closed early.'),
          );
        }
      } else {
        const result = await sdk.commercialBreak();
        if (!mounted.current) return;
        dispatch({ type: 'level' });
        setNotice(
          result.success
            ? 'simulated' in result && result.simulated
              ? 'TEST break complete. Next level ready.'
              : 'Break complete. Next level ready.'
            : 'Next level ready. Ad skipped: ' + (result.error || 'Ad unavailable or cancelled.'),
        );
      }
    } catch (error) {
      if (mounted.current)
        setNotice('Break failed: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      requestInFlight.current = false;
      if (mounted.current) setPending(false);
    }
  }

  const blocked = pending || sdk.busy;
  return (
    <main>
      <p className="eyebrow">Ezoic game starter · React + Vite</p>
      <h1>Tap Garden</h1>
      <p className={mode === 'test' ? 'mode test' : 'mode'}>
        {mode === 'test'
          ? 'TEST MODE — simulated ads and test rewards'
          : 'LIVE MODE — real ad requests'}
      </p>
      <p>Tap the bright tile to score. Use Tab and Enter or Space to play with a keyboard.</p>
      <dl className="stats">
        <div>
          <dt>Score</dt>
          <dd>{state.score}</dd>
        </div>
        <div>
          <dt>Lives</dt>
          <dd>{state.lives}</dd>
        </div>
        <div>
          <dt>Clock</dt>
          <dd>{state.seconds}s</dd>
        </div>
        <div>
          <dt>Level</dt>
          <dd>{state.level}</dd>
        </div>
      </dl>
      <div className="board" role="group" aria-label="Game tiles">
        {Array.from({ length: 9 }, (_, index) => (
          <button
            key={index}
            className={index === state.target ? 'tile target' : 'tile'}
            aria-label={
              index === state.target ? 'Lit tile: tap to score' : 'Unlit tile ' + (index + 1)
            }
            disabled={paused || blocked || state.lives === 0}
            onClick={() => hit(index)}
          >
            {index === state.target ? '✿' : '·'}
          </button>
        ))}
      </div>
      <div className="controls">
        <button
          disabled={blocked || state.lives === 0}
          onClick={() => (pausedRef.current ? resume() : pause())}
        >
          {paused ? 'Play' : 'Pause'}
        </button>
        <button
          disabled={blocked}
          aria-pressed={muted}
          onClick={() => (mutedRef.current ? unmute() : mute())}
        >
          {muted ? 'Unmute sound' : 'Mute sound'}
        </button>
        <button disabled={blocked || !sdk.ready} onClick={() => void takeBreak('reward')}>
          {mode === 'test' ? 'Test rewarded ad: +1 test life' : 'Watch rewarded ad: +1 life'}
        </button>
        <button
          disabled={blocked || state.lives === 0 || (commercial && !sdk.ready)}
          onClick={() => (commercial ? void takeBreak('level') : dispatch({ type: 'level' }))}
        >
          Next level
        </button>
        <button
          disabled={blocked}
          onClick={() => {
            pause();
            dispatch({ type: 'restart' });
            setNotice('New game ready. Press Play.');
          }}
        >
          Restart
        </button>
      </div>
      <label className="option">
        <input
          type="checkbox"
          checked={commercial}
          disabled={blocked}
          onChange={(event) => setCommercial(event.target.checked)}
        />{' '}
        Offer a commercial break between levels
      </label>
      <p>
        Game:{' '}
        {state.lives === 0 ? 'Game over — earn a life or restart' : paused ? 'Paused' : 'Playing'} ·
        Sound: {muted ? 'Muted' : 'On'}
      </p>
      <p>
        Ads: {blocked ? 'Break in progress' : sdk.ready ? 'Ready' : 'Loading'} · Environment:{' '}
        {sdk.environment ?? 'Waiting'}
      </p>
      {sdk.error && <p role="alert">Ad error: {sdk.error.message}</p>}
      <p role="status" aria-live="polite" className="notice">
        {notice}
      </p>
      <p className="fine">
        Only a completed rewarded result earns a life. An unavailable or cancelled ad earns no
        reward.
      </p>
    </main>
  );
}
