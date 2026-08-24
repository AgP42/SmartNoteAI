import {
  pushSearchHistory,
  SEARCH_HISTORY_MAX,
} from './searchHistory';

describe('pushSearchHistory', () => {
  it('adds the query on top, trimmed', () => {
    expect(pushSearchHistory([], '  =SAP  ')).toEqual(['=SAP']);
    expect(pushSearchHistory(['old'], 'new')).toEqual(['new', 'old']);
  });

  it('deduplicates: an existing query moves to the top', () => {
    expect(pushSearchHistory(['a b', '=SAP', 'f:work'], '=SAP')).toEqual([
      '=SAP',
      'a b',
      'f:work',
    ]);
  });

  it('caps at SEARCH_HISTORY_MAX, dropping the oldest', () => {
    const prev = Array.from({length: SEARCH_HISTORY_MAX}, (_, i) => `q${i}`);
    const next = pushSearchHistory(prev, 'fresh');
    expect(next).toHaveLength(SEARCH_HISTORY_MAX);
    expect(next[0]).toBe('fresh');
    expect(next).not.toContain(`q${SEARCH_HISTORY_MAX - 1}`);
  });

  it('ignores fragments under the search threshold (< 2 chars)', () => {
    expect(pushSearchHistory(['kept'], 'x')).toEqual(['kept']);
    expect(pushSearchHistory(['kept'], '  ')).toEqual(['kept']);
    expect(pushSearchHistory(['kept'], '')).toEqual(['kept']);
  });

  it('ignores absurdly long input', () => {
    expect(pushSearchHistory(['kept'], 'a'.repeat(300))).toEqual(['kept']);
  });
});
