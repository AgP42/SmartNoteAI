// Smoke test — UI refactor Lot 1 (2026-08-03). PageGrid renders one
// document's tiles from real-shaped props: read, blank-read and unread
// pages each show their honest label, and tapping a tile opens the page.
import React from 'react';
import {Text, View} from 'react-native';
import {act, create, type ReactTestRenderer} from 'react-test-renderer';
import PageGrid, {type PageGridProps} from './PageGrid';
import {BLANK_SRC_LABEL} from '../../src/ui/labels';

// PageGrid pulls useSmartSearch (in-doc search, v2-C) whose store IO
// reaches sn-plugin-lib (untransformed ESM) — mock the IO boundary, like
// useSmartSearch.test does (jest hoists this above the imports). An empty
// store = the search stays inactive unless a test drives it.
jest.mock('../../src/native/transcriptStoreIo', () => ({
  loadStore: async () => ({v: 1, docs: {}}),
}));
// The search-history plumbing reaches settings (sn-plugin-lib again) —
// mock the whole UI module; a dedicated test drives the real hook.
jest.mock('../../src/ui/searchHistory', () => ({
  commitSearchHistory: jest.fn(),
  useSearchHistory: () => ({
    hist: [],
    histOpen: false,
    onFieldFocus: jest.fn(),
    closeHistory: jest.fn(),
  }),
  SearchHistoryList: () => null,
}));
import {
  flatText as texts,
  pressByText as press,
} from '../../src/ui/componentTestUtils';

const subHeader = (title: string): React.JSX.Element => (
  <View>
    <Text>{title}</Text>
  </View>
);

const baseProps = (over: Partial<PageGridProps> = {}): PageGridProps => ({
  browseDoc: '/Note/Work/meeting.note',
  browsePages: [
    {page: 0, snippet: 'premier contenu lu', src: 'mistral-ocr'},
    {page: 1, snippet: '', src: 'mistral-ocr'}, // read, found blank
    {page: 2, snippet: '', src: null}, // never read
  ],
  exportSel: null,
  setExportSel: jest.fn(),
  exporting: false,
  msg: '',
  exportAskCard: null,
  exportDone: null,
  startExport: jest.fn(async () => {}),
  openPage: jest.fn(async () => {}),
  setBrowseDoc: jest.fn(),
  subHeader,
  scale: 1,
  btnScale: 1,
  agents: [],
  onAddContext: jest.fn(),
  onClearDocTranscript: jest.fn(),
  docLocked: false,
  lockedPages: 0,
  onToggleDocLock: jest.fn(),
  ctxFlash: '',
  ...over,
});

const render = (props: PageGridProps): ReactTestRenderer => {
  let r!: ReactTestRenderer;
  act(() => {
    r = create(<PageGrid {...props} />);
  });
  return r;
};

describe('PageGrid smoke', () => {
  it('shows the doc name, the transcribed count and one honest tile per state', () => {
    const r = render(baseProps());
    const t = texts(r);
    expect(t).toContain('meeting.note');
    expect(t).toContain('2 transcribed / 3 page(s)');
    expect(t).toContain('premier contenu lu'); // read tile: its snippet
    expect(t).toContain('(blank page)'); // blank tile body
    expect(t).toContain(BLANK_SRC_LABEL); // blank tile source — never Mistral
    expect(t).toContain('not read yet'); // unread tile
  });

  it('tapping a tile opens that page', () => {
    const p = baseProps();
    const r = render(p);
    press(r, 'premier contenu lu');
    expect(p.openPage).toHaveBeenCalledWith(0);
  });

  it('the document lock chip reflects the locked state', () => {
    const locked = render(baseProps({docLocked: true}));
    expect(texts(locked)).toContain('🔓 Unlock document');
    const partial = render(baseProps({lockedPages: 2}));
    expect(texts(partial)).toContain('🔒 Lock document (2 p. locked)');
  });
});

describe('PageGrid in-doc search (search-v2 C)', () => {
  // Feed the mocked store the SAME doc the grid displays, page 0 only.
  const storeMock = jest.requireMock('../../src/native/transcriptStoreIo');
  const histMock = jest.requireMock('../../src/ui/searchHistory');

  it('shows the grammar reminder under the search field', () => {
    const r = render(baseProps());
    expect(texts(r)).toContain('=exact'); // a GRAMMAR_HINT fragment
  });

  it('tapping a tile outside a search does NOT commit any history', () => {
    histMock.commitSearchHistory.mockClear();
    const p = baseProps();
    const r = render(p);
    press(r, 'premier contenu lu');
    expect(p.openPage).toHaveBeenCalledWith(0);
    expect(histMock.commitSearchHistory).not.toHaveBeenCalled();
  });

  it('tapping a MATCHED tile commits the query to the search history', async () => {
    jest.useFakeTimers();
    try {
      histMock.commitSearchHistory.mockClear();
      storeMock.loadStore = async () => ({
        v: 1,
        docs: {
          '/Note/Work/meeting.note': {
            pages: {
              '0': {text: 'premier contenu lu', source: 'mistral-ocr', at: 1, hash: ''},
            },
          },
        },
      });
      const p = baseProps();
      const r = render(p);
      const input = r.root.findAllByProps({
        placeholder: '🔍 Search in this document…',
      })[0];
      await act(async () => {
        input.props.onChangeText('premier');
      });
      await act(async () => {
        jest.advanceTimersByTime(200);
        await Promise.resolve();
      });
      press(r, 'premier');
      expect(histMock.commitSearchHistory).toHaveBeenCalledWith('premier');
      expect(p.openPage).toHaveBeenCalledWith(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('typing filters the tiles to matching pages, with a match count', async () => {
    jest.useFakeTimers();
    try {
      storeMock.loadStore = async () => ({
        v: 1,
        docs: {
          '/Note/Work/meeting.note': {
            pages: {
              '0': {text: 'premier contenu lu', source: 'mistral-ocr', at: 1, hash: ''},
            },
          },
        },
      });
      const r = render(baseProps());
      const input = r.root.findAllByProps({
        placeholder: '🔍 Search in this document…',
      })[0];
      await act(async () => {
        input.props.onChangeText('premier');
      });
      await act(async () => {
        jest.advanceTimersByTime(200);
        await Promise.resolve();
      });
      const t = texts(r);
      expect(t).toContain('1 of 3 page(s) match');
      expect(t).toContain('premier contenu lu'); // the matching tile stays
      expect(t).not.toContain('not read yet'); // the unread tile is filtered out
    } finally {
      jest.useRealTimers();
    }
  });
});
