/**
 * SearchControls — the SMART search field of the config Library. One
 * field, one grammar (src/core/store/smartQuery.ts); it emits the
 * resolved SearchHit[] to the parent, which renders the results however
 * it likes. The query → hits logic lives in the shared useSmartSearch
 * hook (v0.54) — the floating panel's armed search uses the same one.
 *
 * v0.37.1: the old Base/Advanced toggle and the criteria-row builder are
 * gone (user decision) — the grammar covers everything they did. Under
 * the field: a static grammar hint, then the interpretation echo of the
 * current query, then the truncation warning when the cap is hit.
 *
 * search-v2 A (user spec 2026-08-24): a CHIP row under the field for the
 * binary criteria — Note/PDF, ★ (3-state), Aa (exact case & accents) —
 * plus a cycling Sort button (persisted in settings). Chips do NOT write
 * into the text field: they emit extra criteria ANDed with the typed
 * ones, and the interpretation echo shows the merged result. An active
 * filter chip searches even with an empty field (★ alone = star:).
 * Conflicts (type:note typed + PDF chip) simply AND to zero hits — both
 * visible in the echo, no hidden merge logic.
 *
 * All in-memory over the local store — no network, no cost.
 */
import React, {useEffect, useMemo, useState} from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  GRAMMAR_HINT,
  SEARCH_LIMIT,
  useSmartSearch,
  type SmartSearchExtras,
} from './src/ui/useSmartSearch';
import {
  type SearchCriterion,
  type SearchHit,
  type SearchSort,
} from './src/core/store/librarySearch';
import {readSettings, updateSettings} from './src/native/settings';
import {
  SearchHistoryList,
  useSearchHistory,
} from './src/ui/searchHistory';

type Props = {
  scale: number;
  // v1.0.52 (device feedback: "hyper dur à chopper"): the chips follow the
  // button-size setting like every other tappable chip in the app.
  btnScale: number;
  onResults: (hits: SearchHit[], active: boolean) => void;
  // v1.0.53 search history: the parent commits the CURRENT query when the
  // user acts on a result row (it owns those handlers, not this field).
  onQuery?: (q: string) => void;
};

// Bold every token of `snippet` that matches one of the highlight terms —
// moved to src/ui/highlightSnippet (Lot 2); re-exported for old importers.
export {highlightSnippet} from './src/ui/highlightSnippet';

const SORT_CYCLE: SearchSort[] = ['relevance', 'date', 'notebook'];

export default function SearchControls({
  scale,
  btnScale,
  onResults,
  onQuery,
}: Props): React.JSX.Element {
  const [query, setQuery] = useState('');
  const {hist, histOpen, onFieldFocus, closeHistory} = useSearchHistory();
  // Filter chips — session-scoped on purpose (they reset with the screen);
  // only the SORT choice persists (settings.librarySort).
  const [docType, setDocType] = useState<'note' | 'pdf' | null>(null);
  const [star, setStar] = useState<'yes' | 'no' | null>(null);
  const [caseChip, setCaseChip] = useState<boolean>(false);
  const [sort, setSort] = useState<SearchSort>('relevance');
  const [limit, setLimit] = useState<number>(SEARCH_LIMIT);
  useEffect(() => {
    readSettings()
      .then(s => setSort(s.librarySort ?? 'relevance'))
      .catch(() => {});
  }, []);

  // Any query/filter change collapses a raised "Show more" limit.
  useEffect(() => {
    setLimit(SEARCH_LIMIT);
  }, [query, docType, star, caseChip]);

  // Memoized — useSmartSearch re-runs on this object's identity.
  const extras = useMemo<SmartSearchExtras>(() => {
    const criteria: SearchCriterion[] = [];
    const echo: string[] = [];
    if (docType !== null) {
      criteria.push({type: 'doctype', value: docType});
      echo.push(`type = ${docType}`);
    }
    if (star !== null) {
      criteria.push({type: 'starred', value: star});
      echo.push(star === 'yes' ? '★ starred' : 'not starred');
    }
    if (caseChip) {
      echo.push('exact case & accents');
    }
    if (sort !== 'relevance') {
      echo.push(`sort: ${sort}`);
    }
    return {
      criteria,
      sort,
      caseSensitive: caseChip,
      echo: echo.join(' · '),
      limit,
    };
  }, [docType, star, caseChip, sort, limit]);

  const {hits, active, interp, truncated, busy, zeroHint} = useSmartSearch(
    query,
    150,
    extras,
  );

  // Relay to the parent (LibraryScreen renders the results itself).
  useEffect(() => {
    onResults(hits, active);
    // onResults is stable enough in practice; deps cover every result set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hits, active]);

  // Mirror the raw query up for the history commit (see Props.onQuery).
  useEffect(() => {
    onQuery?.(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const cycleSort = (): void => {
    const next =
      SORT_CYCLE[(SORT_CYCLE.indexOf(sort) + 1) % SORT_CYCLE.length];
    setSort(next);
    updateSettings({librarySort: next}).catch(() => {});
  };

  const fs = {fontSize: 14 * scale};
  const sm = {fontSize: 12 * scale};
  const xs = {fontSize: 10.5 * scale};

  // One visual language: inverted video = chip active (like every armed
  // confirm in the app).
  const bp = {
    paddingHorizontal: 12 * btnScale,
    paddingVertical: 8 * btnScale,
  };
  const bf = {fontSize: 13 * btnScale};
  const chip = (
    label: string,
    isOn: boolean,
    onPress: () => void,
  ): React.JSX.Element => (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={{top: 8, bottom: 8, left: 6, right: 6}}
      style={[styles.chip, bp, isOn && styles.chipOn]}>
      <Text style={[styles.chipText, bf, isOn && styles.chipTextOn]}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  return (
    <View>
      {/* v1.0.53 (user): the filter chips sit at the END of the field's
          row; only the Sort button keeps its own line. */}
      <View style={styles.baseRow}>
        <TextInput
          style={[styles.input, styles.baseInput, fs]}
          value={query}
          onChangeText={t => {
            setQuery(t);
            closeHistory();
          }}
          onFocus={onFieldFocus}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="🔍 Search every transcript…"
        />
        {query.length > 0 ? (
          <TouchableOpacity
            onPress={() => {
              setQuery('');
              closeHistory();
            }}
            style={styles.clearBtn}
            hitSlop={{top: 8, bottom: 8, left: 8, right: 8}}>
            <Text style={[styles.clearText, sm]}>✕</Text>
          </TouchableOpacity>
        ) : null}
        {chip('Note', docType === 'note', () =>
          setDocType(docType === 'note' ? null : 'note'),
        )}
        {chip('PDF', docType === 'pdf', () =>
          setDocType(docType === 'pdf' ? null : 'pdf'),
        )}
        {/* 3-state: off → starred only → not starred → off */}
        {chip(
          star === 'no' ? 'no ★' : star === 'yes' ? '★ only' : '★',
          star !== null,
          () => setStar(star === null ? 'yes' : star === 'yes' ? 'no' : null),
        )}
        {chip('Aa', caseChip, () => setCaseChip(!caseChip))}
      </View>
      {histOpen ? (
        <SearchHistoryList
          history={hist}
          scale={scale}
          onPick={h => {
            setQuery(h);
            closeHistory();
          }}
        />
      ) : null}
      <View style={styles.chipsRow}>
        <View style={styles.chipSpacer} />
        {/* "occurrences" is what the relevance score really is: the count
            of term occurrences in the page (name matches on top). */}
        {chip(
          `Sort: ${sort === 'relevance' ? 'occurrences' : sort}`,
          false,
          cycleSort,
        )}
      </View>
      <Text style={[styles.hint, xs]} numberOfLines={3}>
        {GRAMMAR_HINT}
      </Text>
      {interp.length > 0 ? (
        <Text style={[styles.interp, sm]} numberOfLines={2}>
          → {interp}
          {busy ? '   ⏳ searching…' : ''}
        </Text>
      ) : null}
      {busy && hits.length > 0 ? (
        <Text style={[styles.interp, sm]}>
          (the list below is still the PREVIOUS query's results)
        </Text>
      ) : null}
      {active && !busy && hits.length === 0 && zeroHint.length > 0 ? (
        <Text style={[styles.interp, sm]}>No match. {zeroHint}</Text>
      ) : null}
      {truncated ? (
        <View style={styles.moreRow}>
          <Text style={[styles.warn, sm, styles.moreText]}>
            ⚠ Showing the first {limit} matches only.
          </Text>
          <TouchableOpacity
            onPress={() => setLimit(limit + SEARCH_LIMIT)}
            style={[styles.chip, bp]}>
            <Text style={[styles.chipText, bf]}>
              Show {SEARCH_LIMIT} more
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderColor: '#000000',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: '#000000',
  },
  // flexWrap + minWidth: at big button scales the chips wrap under the
  // field instead of crushing it.
  baseRow: {flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap'},
  baseInput: {flex: 1, minWidth: 150},
  clearBtn: {
    borderWidth: 1,
    borderColor: '#000000',
    borderRadius: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  clearText: {color: '#000000', fontWeight: '700'},
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  chipSpacer: {flex: 1},
  chip: {
    borderWidth: 1,
    borderColor: '#000000',
    borderRadius: 5,
    backgroundColor: '#ffffff',
  },
  chipOn: {backgroundColor: '#000000'},
  chipText: {color: '#000000', fontWeight: '600'},
  chipTextOn: {color: '#ffffff'},
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  moreText: {flexShrink: 1},
  hint: {color: '#000000', opacity: 0.55, marginTop: 4},
  interp: {color: '#000000', opacity: 0.75, marginTop: 4},
  warn: {color: '#000000', fontWeight: '700', marginTop: 6},
});
