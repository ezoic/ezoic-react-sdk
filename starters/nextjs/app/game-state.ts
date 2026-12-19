export interface GameState {
  score: number;
  lives: number;
  seconds: number;
  target: number;
  level: number;
}
export type GameAction =
  | { type: 'hit'; target: number }
  | { type: 'tick' }
  | { type: 'reward' }
  | { type: 'level' }
  | { type: 'restart' };
export const initialState: GameState = { score: 0, lives: 3, seconds: 10, target: 4, level: 1 };
export function gameReducer(state: GameState, action: GameAction): GameState {
  if (action.type === 'restart') return { ...initialState };
  if (action.type === 'reward') return { ...state, lives: state.lives + 1, seconds: 10 };
  if (state.lives === 0) return state;
  if (action.type === 'hit')
    return action.target === state.target
      ? { ...state, score: state.score + 1, target: (state.target + 4) % 9 }
      : state;
  if (action.type === 'level') return { ...state, level: state.level + 1, seconds: 10 };
  return state.seconds > 1
    ? { ...state, seconds: state.seconds - 1 }
    : { ...state, lives: state.lives - 1, seconds: 10 };
}
