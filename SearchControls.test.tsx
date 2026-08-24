// SearchControls smoke — v1.0.53: the renamed Sort button (occurrences),
// the search-history dropdown (open on focus, pick fills the field, any
// typing closes it) and the onQuery relay the parent's history commit
// depends on. The engine itself is covered by useSmartSearch/librarySearch
// tests — the store here stays empty on purpose.
import React from 'react';
import {act, create, type ReactTestRenderer} from 'react-test-renderer';

jest.mock('./src/native/transcriptStoreIo', () => ({
  loadStore: async () => ({v: 1, docs: {}}),
}));
const mockReadSettings = jest.fn<Promise<object>, unknown[]>(async () => ({}));
const mockUpdateSettings = jest.fn<Promise<boolean>, unknown[]>(
  async () => true,
);
const mockUpdateSettingsWith = jest.fn<Promise<boolean>, unknown[]>(
  async () => true,
);
jest.mock('./src/native/settings', () => ({
  readSettings: (...a: unknown[]) => mockReadSettings(...a),
  updateSettings: (...a: unknown[]) => mockUpdateSettings(...a),
  updateSettingsWith: (...a: unknown[]) => mockUpdateSettingsWith(...a),
}));

import SearchControls from './SearchControls';
import {
  flatText as texts,
  pressByText as press,
} from './src/ui/componentTestUtils';

const PLACEHOLDER = '🔍 Search every transcript…';

const render = async (
  over: Partial<React.ComponentProps<typeof SearchControls>> = {},
): Promise<ReactTestRenderer> => {
  let r!: ReactTestRenderer;
  await act(async () => {
    r = create(
      <SearchControls
        scale={1}
        btnScale={1}
        onResults={jest.fn()}
        {...over}
      />,
    );
  });
  return r;
};

beforeEach(() => {
  mockReadSettings.mockImplementation(async () => ({}));
  mockUpdateSettings.mockClear();
});

describe('SearchControls sort button', () => {
  it('says "occurrences" (not relevance), cycles and persists', async () => {
    const r = await render();
    expect(texts(r)).toContain('Sort: occurrences');
    expect(texts(r)).not.toContain('Sort: relevance');
    press(r, 'Sort: occurrences');
    expect(texts(r)).toContain('Sort: date');
    expect(mockUpdateSettings).toHaveBeenCalledWith({librarySort: 'date'});
  });
});

describe('SearchControls search history', () => {
  it('focus opens the dropdown; picking a row fills the field and closes it', async () => {
    jest.useFakeTimers();
    try {
      mockReadSettings.mockImplementation(async () => ({
        searchHistory: ['=SAP', 'budget 2026'],
      }));
      const r = await render();
      const input = r.root.findAllByProps({placeholder: PLACEHOLDER})[0];
      await act(async () => {
        input.props.onFocus();
      });
      const open = texts(r);
      expect(open).toContain('🕘 =SAP');
      expect(open).toContain('🕘 budget 2026');
      press(r, '🕘 =SAP');
      await act(async () => {
        jest.advanceTimersByTime(300); // the picked query's debounce
        await Promise.resolve();
      });
      expect(input.props.value).toBe('=SAP');
      expect(texts(r)).not.toContain('🕘 budget 2026'); // closed
    } finally {
      jest.useRealTimers();
    }
  });

  it('typing closes the dropdown and relays the query via onQuery', async () => {
    jest.useFakeTimers();
    try {
      mockReadSettings.mockImplementation(async () => ({
        searchHistory: ['=SAP'],
      }));
      const onQuery = jest.fn();
      const r = await render({onQuery});
      const input = r.root.findAllByProps({placeholder: PLACEHOLDER})[0];
      await act(async () => {
        input.props.onFocus();
      });
      expect(texts(r)).toContain('🕘 =SAP');
      await act(async () => {
        input.props.onChangeText('sap');
      });
      await act(async () => {
        jest.advanceTimersByTime(300);
        await Promise.resolve();
      });
      expect(texts(r)).not.toContain('🕘 =SAP');
      expect(onQuery).toHaveBeenCalledWith('sap');
    } finally {
      jest.useRealTimers();
    }
  });
});
