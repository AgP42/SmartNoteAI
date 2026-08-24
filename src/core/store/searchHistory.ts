// Search history (user request 2026-08-24): the last typed queries of the
// Library and in-document (PageGrid) search fields, newest first. A query
// is committed only when the user ACTS on its results (opens a hit, jumps
// to a page, adds context) — never on keystrokes, so the history holds
// finished requests, not typing fragments. Persisted in settings.
//
// Pure list logic only — the settings IO wrapper lives in
// src/ui/searchHistory.tsx (core never imports native).

export const SEARCH_HISTORY_MAX = 10;

// Longer entries are corrupt input (the field itself caps well below).
export const SEARCH_HISTORY_MAX_LEN = 200;

// New list with `q` on top: trimmed, deduplicated, capped. A fragment
// under the search-activation threshold (2 chars) changes nothing.
export const pushSearchHistory = (prev: string[], q: string): string[] => {
  const t = q.trim();
  if (t.length < 2 || t.length > SEARCH_HISTORY_MAX_LEN) {
    return prev;
  }
  return [t, ...prev.filter(x => x !== t)].slice(0, SEARCH_HISTORY_MAX);
};
