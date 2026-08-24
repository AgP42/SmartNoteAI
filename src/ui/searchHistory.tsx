// Search-history UI plumbing (user request 2026-08-24), shared by the
// two fields that carry it: the config Library (SearchControls) and the
// in-document PageGrid field. The floating panel's overlay is EXCLUDED
// on purpose (little vertical room, trickier focus) — user decision.
//
// Lifecycle: the dropdown opens on field focus (fresh read of the
// persisted list), and closes on typing, on picking a row, or on
// clearing the field. It does NOT close on blur — on this device the
// blur can land before the row tap and would swallow the pick.
import React, {useCallback, useState} from 'react';
import {StyleSheet, Text, TouchableOpacity, View} from 'react-native';

import {readSettings, updateSettingsWith} from '../native/settings';
import {pushSearchHistory} from '../core/store/searchHistory';

// Persist `q` as the most recent search. Called when the user ACTS on a
// result (open / go to page / add context) — fire-and-forget, the search
// flow must never wait on a settings write.
export const commitSearchHistory = (q: string): void => {
  updateSettingsWith(s => {
    const cur = s.searchHistory ?? [];
    const next = pushSearchHistory(cur, q);
    return next.length === cur.length && next.every((x, i) => x === cur[i])
      ? {} // unchanged (dup on top, or a fragment) — no write
      : {searchHistory: next};
  }).catch(() => {});
};

export const useSearchHistory = (): {
  hist: string[];
  histOpen: boolean;
  onFieldFocus: () => void;
  closeHistory: () => void;
} => {
  const [hist, setHist] = useState<string[]>([]);
  const [histOpen, setHistOpen] = useState(false);
  const onFieldFocus = useCallback(() => {
    // Re-read on every focus: a commit made since mount (the user just
    // acted on a hit) must show up without a settings subscription.
    readSettings()
      .then(s => setHist(s.searchHistory ?? []))
      .catch(() => {});
    setHistOpen(true);
  }, []);
  const closeHistory = useCallback(() => setHistOpen(false), []);
  return {hist, histOpen, onFieldFocus, closeHistory};
};

export function SearchHistoryList({
  history,
  scale,
  onPick,
}: {
  history: string[];
  scale: number;
  onPick: (q: string) => void;
}): React.JSX.Element | null {
  if (history.length === 0) {
    return null;
  }
  return (
    <View style={hs.box}>
      {history.map(h => (
        <TouchableOpacity
          key={h}
          onPress={() => onPick(h)}
          hitSlop={{top: 4, bottom: 4, left: 4, right: 4}}
          style={hs.row}>
          <Text
            style={[hs.text, {fontSize: 13 * scale}]}
            numberOfLines={1}>
            🕘 {h}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const hs = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: '#000000',
    borderRadius: 6,
    backgroundColor: '#ffffff',
    marginTop: 4,
  },
  row: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#dddddd',
  },
  text: {color: '#000000'},
});
