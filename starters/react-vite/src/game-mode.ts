export function parseGameMode(value: string | undefined): 'test' | 'live' | null {
  if (value === undefined || value === '' || value === 'test') return 'test';
  return value === 'live' ? 'live' : null;
}
