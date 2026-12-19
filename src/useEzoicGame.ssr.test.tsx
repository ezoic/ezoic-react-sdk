// @vitest-environment node
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createGameSDK } from '@ezoic/game-sdk';
import { useEzoicGame } from './useEzoicGame';

// Loads the real core on the server; only counts factory calls.
vi.mock('@ezoic/game-sdk', async (importOriginal) => {
  const real = await importOriginal<typeof import('@ezoic/game-sdk')>();
  return { ...real, createGameSDK: vi.fn(real.createGameSDK) };
});

it('imports and renders game state without browser globals or a client', () => {
  expect(typeof window).toBe('undefined');
  expect(typeof document).toBe('undefined');
  function Game() {
    const game = useEzoicGame({ mode: 'test' });
    return createElement(
      'span',
      null,
      JSON.stringify({
        ready: game.ready,
        busy: game.busy,
        environment: game.environment,
        error: game.error,
      }),
    );
  }
  expect(renderToString(createElement(Game))).toBe(
    '<span>{&quot;ready&quot;:false,&quot;busy&quot;:false,&quot;environment&quot;:null,&quot;error&quot;:null}</span>',
  );
  expect(createGameSDK).not.toHaveBeenCalled();
});
