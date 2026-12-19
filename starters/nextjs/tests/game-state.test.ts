import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameReducer, initialState } from '../app/game-state.ts';
import { parseGameMode } from '../app/game-mode.ts';

test('test mode is explicit or the documented default, never a typo fallback', () => {
  for (const value of [undefined, '', 'test']) assert.equal(parseGameMode(value), 'test');
  assert.equal(parseGameMode('live'), 'live');
  for (const value of ['LIVE', 'lvie', 'production', ' live '])
    assert.equal(parseGameMode(value), null);
});
test('only the lit target earns a point and moves the target', () => {
  assert.equal(gameReducer(initialState, { type: 'hit', target: 0 }), initialState);
  const hit = gameReducer(initialState, { type: 'hit', target: 4 });
  assert.equal(hit.score, 1);
  assert.notEqual(hit.target, initialState.target);
});
test('timer costs one life and stops at game over', () => {
  const lost = gameReducer({ ...initialState, lives: 1, seconds: 1 }, { type: 'tick' });
  assert.equal(lost.lives, 0);
  assert.equal(gameReducer(lost, { type: 'tick' }), lost);
  assert.equal(gameReducer(lost, { type: 'hit', target: lost.target }), lost);
});
test('earned life revives a finished game with a fresh clock', () => {
  const revived = gameReducer({ ...initialState, lives: 0, seconds: 1 }, { type: 'reward' });
  assert.equal(revived.lives, 1);
  assert.equal(revived.seconds, 10);
  assert.equal(revived.score, 0);
});
test('new level keeps score and lives; restart clears progress', () => {
  const before = { ...initialState, score: 12, seconds: 2 };
  const after = gameReducer(before, { type: 'level' });
  assert.equal(after.level, 2);
  assert.equal(after.score, 12);
  assert.equal(after.lives, 3);
  assert.equal(after.seconds, 10);
  assert.deepEqual(gameReducer(after, { type: 'restart' }), initialState);
});
