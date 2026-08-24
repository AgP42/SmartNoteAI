// useSmartSearch (v0.54) — the query → hits logic shared by the config
// Library field (SearchControls) and the floating panel's armed-search
// overlay (SearchOverlay). One SMART grammar, one truncation rule.
//
// In-memory over the local store, re-run on every keystroke ON PURPOSE:
// no debounce timer — RN pauses JS timers while the host activity is
// backgrounded (the floating-panel situation; v0.25.4 & v0.53 heartbeat
// findings), so a setTimeout-debounced search would simply never fire.
//
// search-v2 A: the Library's filter CHIPS (Note/PDF, ★, Aa, Sort) feed in
// through `extras` — criteria ANDed with the typed ones, so the chips and
// the grammar stay ONE engine. The overlay passes no extras (no chips).

import {useEffect, useRef, useState} from 'react';
import {loadStore} from '../native/transcriptStoreIo';
import {
  searchLibraryAdvanced,
  type SearchCriterion,
  type SearchHit,
  type SearchSort,
} from '../core/store/librarySearch';
import {parseSmartQuery} from '../core/store/smartQuery';

// Hits are capped; one extra row is requested so we can tell "exactly
// the cap" from "more than the cap" and warn.
export const SEARCH_LIMIT = 60;

// The one-line grammar cheat-sheet under the field (user request).
export const GRAMMAR_HINT =
  'word · "phrase" · =exact · a|b · !not · case: · f:folder · n:note · ' +
  'p:8 · approx:word · kw:tag · star: · type:note|pdf · src:manual|ai · ' +
  'after:2026-06 · sort:date';

// Chip-row input (search-v2 A). MUST be memoized by the caller (useMemo):
// the effect below re-runs on its identity.
export type SmartSearchExtras = {
  criteria: SearchCriterion[]; // ANDed with the typed criteria
  sort?: SearchSort; // the Sort button; a typed sort: wins
  caseSensitive?: boolean; // the Aa chip; ORed with a typed case:
  echo?: string; // human-readable chip echo, appended to the interpretation
  limit?: number; // raised by "Show more" (default SEARCH_LIMIT)
  scopePath?: string; // search-v2 C: restrict to ONE document (PageGrid)
};

export type SmartSearchState = {
  hits: SearchHit[];
  active: boolean; // a real query is running (≥2 chars, ≥1 criterion)
  interp: string; // the interpretation echo ('' when inactive)
  truncated: boolean;
  // v1.0.52 (device feedback): the scan + e-ink render take SECONDS on a
  // large store, during which the PREVIOUS list stays on screen and reads
  // as the answer ("=SAP still returns ASAP"). busy=true from the moment
  // a new query is accepted until its hits land — the UI says so.
  busy: boolean;
  // v0.65.1 (user: "f:refl → aucun résultat" on a never-synced folder):
  // an ACTIVE query with zero hits explains WHY instead of a silent
  // void — the search only covers TRANSCRIBED pages.
  zeroHint: string;
};

// `debounceMs` (perf audit 2026-07-20) is for the CONFIG Library only —
// its activity is foreground, so timers run. The floating-panel overlay
// must keep 0 (the file-top comment: frozen timers would never fire).
export const useSmartSearch = (
  query: string,
  debounceMs = 0,
  extras?: SmartSearchExtras,
): SmartSearchState => {
  const [state, setState] = useState<SmartSearchState>({
    hits: [],
    active: false,
    interp: '',
    truncated: false,
    busy: false,
    zeroHint: '',
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Parse OUTSIDE the debounce: an INACTIVE query settles synchronously
    // — no timer, and a reference bail-out below means no re-render either
    // (search-v2 C: a pending debounce timer on a query that needed no
    // search fired into torn-down test envs, and on device it was a
    // pointless timer + state churn on every mount).
    const parsed = parseSmartQuery(query);
    const chipCrit = extras?.criteria ?? [];
    // The typed side keeps its own threshold (a 1-char fragment stays
    // ignored mid-typing, chips or not); an active chip searches alone.
    const typedActive =
      query.trim().length >= 2 && parsed.criteria.length > 0;
    const active = typedActive || chipCrit.length > 0;
    if (!active) {
      setState(prev =>
        !prev.active &&
        prev.hits.length === 0 &&
        prev.interp === '' &&
        !prev.truncated &&
        !prev.busy &&
        prev.zeroHint === ''
          ? prev // already the inactive state — React bails out
          : {
              hits: [],
              active: false,
              interp: '',
              truncated: false,
              busy: false,
              zeroHint: '',
            },
      );
      return undefined;
    }
    // Immediate feedback (parse is synchronous): show the NEW query's
    // interpretation and flag the stale list as updating, before the
    // debounce + scan + render seconds even start.
    const chipEcho = extras?.echo ?? '';
    const freshInterp = [typedActive ? parsed.interpretation : '', chipEcho]
      .filter(sPart => sPart.length > 0)
      .join(' · ');
    setState(prev => ({
      ...prev,
      active: true,
      busy: true,
      interp: freshInterp,
      zeroHint: '',
    }));
    const run = (): void => {
      if (cancelled) {
        return;
      }
      runSearch();
    };
    const timer = debounceMs > 0 ? setTimeout(run, debounceMs) : null;
    if (timer === null) {
      run();
    }
    function runSearch(): void {
      const limit = extras?.limit ?? SEARCH_LIMIT;
      const criteria = [
        ...(typedActive ? parsed.criteria : []),
        ...chipCrit,
      ];
      const hitsP = loadStore().then(s =>
        searchLibraryAdvanced(s, criteria, {
          // A typed sort: is more specific than the Sort button.
          sort: parsed.sort ?? extras?.sort ?? 'relevance',
          limit: limit + 1,
          caseSensitive:
            parsed.caseSensitive || extras?.caseSensitive === true,
          scopePath: extras?.scopePath,
        }),
      );
      hitsP.then(hits => {
        if (!mounted.current || cancelled) {
          return;
        }
        const over = hits.length > limit;
        setState({
          hits: over ? hits.slice(0, limit) : hits,
          active,
          interp: freshInterp,
          truncated: active && over,
          busy: false,
          // NO "No match." prefix here — each consumer adds its own (the
          // overlay already did, which doubled the phrase; fixed v2-A).
          zeroHint:
            active && hits.length === 0
              ? 'Bare words search your transcripts AND document ' +
                "names; a page's text is searchable once the AI has read " +
                'it. To make a note readable, set it to Manual/Auto and Sync.' +
                (typedActive && chipCrit.length > 0
                  ? ' Also check for conflicting filters (chips vs typed).'
                  : '')
              : '',
        });
      });
    }
    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [query, debounceMs, extras]);

  return state;
};
