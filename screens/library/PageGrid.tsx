/**
 * Library page grid — one document's page tiles + export entry points
 * (whole doc, or ☐ Select pages for a partial export). Presentational:
 * all state lives in LibraryScreen. Extracted VERBATIM from App.tsx
 * (phase 4, spec §2.2).
 */
import React from 'react';
import {
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import {SRC_LABEL, BLANK_SRC_LABEL} from '../../src/ui/labels';
import {GRAMMAR_HINT, useSmartSearch} from '../../src/ui/useSmartSearch';
import {highlightSnippet} from '../../src/ui/highlightSnippet';
import {
  commitSearchHistory,
  SearchHistoryList,
  useSearchHistory,
} from '../../src/ui/searchHistory';
import type {TranscriptSource as StoreSource} from '../../src/core/store/transcriptStore';
import type {ExportFormat} from '../../src/native/exporter';
import {makeTheme} from '../../src/ui/theme';
import AddToPicker, {
  InlineMenu,
  type AddTarget,
  type PickerAgent,
} from '../../src/ui/AddToPicker';
import {useArmedConfirm} from '../../src/ui/useArmedConfirm';
import type {SubHeaderFn} from '../../App';

export interface PageGridProps {
  browseDoc: string;
  browsePages: Array<{page: number; snippet: string; src: StoreSource | null}>;
  exportSel: Set<number> | null;
  setExportSel: React.Dispatch<React.SetStateAction<Set<number> | null>>;
  exporting: boolean;
  msg: string;
  // EXPORT "read first?" dialog — built by LibraryScreen (owner of the
  // export state); rendered on the grid AND main screens.
  exportAskCard: React.JSX.Element | null;
  exportDone: string | null;
  startExport: (
    groups: Array<{paths: string[]; baseDir: string | null}>,
    fmt: ExportFormat,
    label: string,
    selection?: number[],
  ) => Promise<void>;
  openPage: (page: number, docOverride?: string) => Promise<void>;
  setBrowseDoc: (v: string | null) => void;
  subHeader: SubHeaderFn;
  scale: number;
  btnScale: number;
  // v0.75: add the whole doc or the selected pages to CHAT / an agent.
  agents: PickerAgent[];
  onAddContext: (
    target: AddTarget,
    opts: {folder?: string; docPath?: string; pages?: number[]},
  ) => void;
  // #4 (user 2026-07-25): clear THIS document's local transcript by hand.
  onClearDocTranscript: (path: string) => Promise<void> | void;
  // v0.94 locks: freeze the WHOLE document against automatic re-reads.
  docLocked: boolean;
  lockedPages: number;
  onToggleDocLock: () => void;
  ctxFlash: string;
}

function PageGrid({
  browseDoc,
  browsePages,
  exportSel,
  setExportSel,
  exporting,
  msg,
  exportAskCard,
  exportDone,
  startExport,
  openPage,
  setBrowseDoc,
  subHeader,
  scale,
  btnScale,
  agents,
  onAddContext,
  onClearDocTranscript,
  docLocked,
  lockedPages,
  onToggleDocLock,
  ctxFlash,
}: PageGridProps): React.JSX.Element {
  // v0.80.0 (audit): text/button-size settings apply here too.
  const styles = React.useMemo(
    () => ({...makeTheme(scale, btnScale), ...local}),
    [scale, btnScale],
  );
  // v0.80.0 (audit): the shared armed-confirm hook (4 s auto-disarm)
  // replaces the hand-rolled state+setTimeout copy.
  const {armed: clearArmed, confirm: clearConfirm} = useArmedConfirm(4000);
  const bp = {paddingHorizontal: 12 * btnScale, paddingVertical: 7 * btnScale};
  const bf = {fontSize: 13 * btnScale};
  // K13 (device feedback): the chosen text size applies to the config
  // pages themselves, not just the panel.
  const mf = {fontSize: 13 * scale, lineHeight: 20 * scale};

  // search-v2 C: in-document search. Same grammar and engine as the
  // Library field, scoped to THIS document; an active query FILTERS the
  // page tiles (the grid IS the overview) and the tile snippet re-centers
  // on the hit with the terms in bold. State is local and resets with the
  // document.
  const [q, setQ] = React.useState('');
  React.useEffect(() => {
    setQ('');
  }, [browseDoc]);
  const {hist, histOpen, onFieldFocus, closeHistory} = useSearchHistory();
  const searchExtras = React.useMemo(
    () => ({criteria: [], scopePath: browseDoc}),
    [browseDoc],
  );
  const {hits, active: searchOn, interp, zeroHint} = useSmartSearch(
    q,
    150,
    searchExtras,
  );
  const hitByPage = React.useMemo(
    () => new Map(hits.map(h => [h.page, h])),
    [hits],
  );
  const shownPages = searchOn
    ? browsePages.filter(t => hitByPage.has(t.page))
    : browsePages;

      const docName = browseDoc.split('/').pop() ?? browseDoc;
      return (
        <View style={styles.root}>
          {/* v0.80.0 (audit M12): a labelled back ("‹ Library") like the
              Library's own "‹ Config" — the bare ← said nothing. */}
          {subHeader(
            docName,
            () => {
              setBrowseDoc(null);
              setExportSel(null); // selection is per-document (see openDoc)
            },
            'Library',
          )}
          <FlatList
            contentContainerStyle={styles.body}
            data={shownPages}
            keyExtractor={t => String(t.page)}
            numColumns={3}
            columnWrapperStyle={styles.gridRow}
            initialNumToRender={18}
            windowSize={7}
            removeClippedSubviews
            renderItem={({item: t}) => (
              <TouchableOpacity
                onPress={() => {
                  if (exportSel !== null) {
                    setExportSel(prev => {
                      const next = new Set(prev);
                      if (next.has(t.page)) {
                        next.delete(t.page);
                      } else {
                        next.add(t.page);
                      }
                      return next;
                    });
                    return;
                  }
                  if (searchOn && hitByPage.has(t.page)) {
                    // Acting on a search result commits the query to the
                    // shared search history (same rule as the Library).
                    commitSearchHistory(q);
                  }
                  openPage(t.page);
                }}
                style={[
                  styles.pageTile,
                  // v0.80.0 (audit): tile height follows the text scale so
                  // the 9-line snippet isn't clipped at L/XL sizes.
                  {height: Math.round(168 * scale)},
                  t.src === null && styles.pageTileOff,
                  exportSel?.has(t.page) === true && styles.pageTileSel,
                ]}>
                <View style={styles.pageTileHead}>
                  <Text style={styles.pageTileNum}>p.{t.page + 1}</Text>
                  <Text style={styles.pageTileSrc}>
                    {t.src !== null
                      ? t.snippet.trim().length === 0
                        ? BLANK_SRC_LABEL
                        : SRC_LABEL[t.src]
                      : ''}
                  </Text>
                </View>
                <Text style={styles.pageTileText} numberOfLines={9}>
                  {searchOn && hitByPage.has(t.page)
                    ? // Matched tile: the hit's snippet (centered on the
                      // first occurrence), terms in bold.
                      highlightSnippet(
                        hitByPage.get(t.page)!.snippet,
                        hitByPage.get(t.page)!.terms,
                        styles.b,
                        hitByPage.get(t.page)!.exactTerms,
                      )
                    : t.src !== null
                    ? t.snippet.length > 0
                      ? t.snippet
                      : '(blank page)'
                    : 'not read yet'}
                </Text>
              </TouchableOpacity>
            )}
            ListFooterComponent={<View style={styles.bottomPad} />}
            ListHeaderComponent={
              <>
            <View style={local.searchRow}>
              <TextInput
                style={[local.searchInput, {fontSize: 14 * scale}]}
                value={q}
                onChangeText={t => {
                  setQ(t);
                  closeHistory();
                }}
                onFocus={onFieldFocus}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="🔍 Search in this document…"
              />
              {q.length > 0 ? (
                <TouchableOpacity
                  onPress={() => {
                    setQ('');
                    closeHistory();
                  }}
                  style={local.searchClear}
                  hitSlop={{top: 8, bottom: 8, left: 8, right: 8}}>
                  <Text style={local.searchClearText}>✕</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {histOpen ? (
              <SearchHistoryList
                history={hist}
                scale={scale}
                onPick={h => {
                  setQ(h);
                  closeHistory();
                }}
              />
            ) : null}
            {/* v1.0.53 (user): same grammar reminder as the Library field. */}
            <Text
              style={[local.hint, {fontSize: 10.5 * scale}]}
              numberOfLines={3}>
              {GRAMMAR_HINT}
            </Text>
            {searchOn && interp.length > 0 ? (
              <Text style={[styles.modelNote, {fontSize: 12 * scale}]}>
                → {interp}
              </Text>
            ) : null}
            <Text style={[styles.manual, mf]}>
              {searchOn
                ? shownPages.length > 0
                  ? `${shownPages.length} of ${browsePages.length} page(s) ` +
                    'match. Tap one to view, edit or re-read its transcript.'
                  : `No match in this document. ${zeroHint}`
                : `${browsePages.filter(t => t.src !== null).length} ` +
                  `transcribed / ${browsePages.length} page(s). Tap one to ` +
                  'view, edit or re-read its transcript.'}
            </Text>
            <View style={styles.chips}>
              {exportSel === null ? (
                <>
                  <InlineMenu
                    scale={scale}
                    btnScale={btnScale}
                    label={
                      (exportDone === `${docName}|md` ||
                      exportDone === `${docName}|txt`
                        ? '✓ '
                        : '') + 'Export ▾'
                    }
                    disabled={exporting}
                    options={[
                      {
                        key: 'md',
                        label: 'Export .md',
                        onPress: () =>
                          startExport(
                            [{paths: [browseDoc], baseDir: null}],
                            'md',
                            docName,
                          ),
                      },
                      {
                        key: 'txt',
                        label: 'Export .txt',
                        onPress: () =>
                          startExport(
                            [{paths: [browseDoc], baseDir: null}],
                            'txt',
                            docName,
                          ),
                      },
                    ]}
                  />
                  <AddToPicker
                    scale={scale}
                    btnScale={btnScale}
                    label="+ Add to ▾"
                    agents={agents}
                    onPick={t => onAddContext(t, {docPath: browseDoc})}
                  />
                  <TouchableOpacity
                    onPress={() => setExportSel(new Set())}
                    style={[styles.chip, bp]}>
                    <Text style={[styles.chipText, bf]}>☐ Select pages</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={onToggleDocLock}
                    style={[
                      styles.chip,
                      bp,
                      docLocked && {backgroundColor: '#000000'},
                    ]}>
                    <Text
                      style={[styles.chipText, bf, docLocked && {color: '#ffffff'}]}>
                      {docLocked
                        ? '🔓 Unlock document'
                        : lockedPages > 0
                        ? `🔒 Lock document (${lockedPages} p. locked)`
                        : '🔒 Lock document'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() =>
                      clearConfirm('doc', () => {
                        onClearDocTranscript(browseDoc);
                      })
                    }
                    style={[
                      styles.chip,
                      bp,
                      clearArmed === 'doc' && {backgroundColor: '#000000'},
                    ]}>
                    <Text
                      style={[
                        styles.chipText,
                        bf,
                        clearArmed === 'doc' && {color: '#ffffff'},
                      ]}>
                      {clearArmed === 'doc'
                        ? 'Clear transcript? (tap again)'
                        : '🗑 Clear transcript'}
                    </Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <InlineMenu
                    scale={scale}
                    btnScale={btnScale}
                    label={`Export ${exportSel.size} p. ▾`}
                    disabled={exportSel.size === 0 || exporting}
                    options={(['md', 'txt'] as ExportFormat[]).map(fmt => ({
                      key: fmt,
                      label: `Export .${fmt}`,
                      onPress: () => {
                        const sel = Array.from(exportSel).sort((a, b) => a - b);
                        setExportSel(null);
                        startExport(
                          [{paths: [browseDoc], baseDir: null}],
                          fmt,
                          `${docName} (${sel.length} p.)`,
                          sel,
                        );
                      },
                    }))}
                  />
                  <AddToPicker
                    scale={scale}
                    btnScale={btnScale}
                    label={`+ Add ${exportSel.size} p. to ▾`}
                    agents={agents}
                    disabled={exportSel.size === 0}
                    onPick={t => {
                      const sel = Array.from(exportSel).sort((a, b) => a - b);
                      onAddContext(t, {docPath: browseDoc, pages: sel});
                    }}
                  />
                  <TouchableOpacity
                    onPress={() => setExportSel(null)}
                    style={[styles.chip, bp]}>
                    <Text style={[styles.chipText, bf]}>Cancel</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
            {ctxFlash.length > 0 ? (
              <Text style={[styles.manual, mf, {fontWeight: '700'}]}>
                {ctxFlash}
              </Text>
            ) : null}
            {exportAskCard}
            {msg.length > 0 ? <Text style={styles.msg}>{msg}</Text> : null}
              </>
            }
          />

        </View>
      );
}

const local = StyleSheet.create({
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#000000',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: '#000000',
  },
  searchClear: {
    borderWidth: 1,
    borderColor: '#000000',
    borderRadius: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  searchClearText: {color: '#000000', fontWeight: '700'},
  hint: {color: '#000000', opacity: 0.55, marginTop: 4},
  pageTileOff: {borderColor: '#aaaaaa', borderStyle: 'dashed'},
  pageTileSel: {borderWidth: 3, borderColor: '#000000'},
  // FlatList rows (3 columns): same 10px gutters the flexWrap grid had.
  gridRow: {
    gap: 10,
    marginTop: 10,
  },
  pageTile: {
    width: '31%',
    // Fixed height (NOT aspectRatio): aspectRatio on a percentage-width flex
    // item inside flexWrap makes Android/Yoga miscompute the ScrollView
    // content height, letting the page-tiles list scroll far past its end
    // (device report 2026-07-15).
    height: 168,
    borderWidth: 1.5,
    borderColor: '#000000',
    padding: 7,
    backgroundColor: '#ffffff',
    overflow: 'hidden',
  },
  pageTileHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#000000',
    paddingBottom: 3,
    marginBottom: 4,
  },
  pageTileNum: {fontSize: 13, fontWeight: '700', color: '#000000'},
  pageTileSrc: {fontSize: 10, color: '#555555', fontWeight: '600'},
});
export default PageGrid;
