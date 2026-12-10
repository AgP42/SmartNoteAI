import {wakePdfInk, WakeDeps} from './wakePdfInk';

const deps = (path: unknown, page: unknown) => {
  const opened: Array<[string, number]> = [];
  const d: WakeDeps = {
    getCurrentFilePath: async () => path,
    getCurrentPageNum: async () => page,
    openFile: async (p, n) => {
      opened.push([p, n]);
      return {success: true, result: true};
    },
  };
  return {d, opened};
};

it('reopens a PDF on its current page', async () => {
  const {d, opened} = deps(
    {success: true, result: '/docs/y.pdf'},
    {success: true, result: 4},
  );
  expect(await wakePdfInk(d)).toBe(true);
  expect(opened).toEqual([['/docs/y.pdf', 4]]);
});

it('leaves a note alone', async () => {
  const {d, opened} = deps('/notes/x.NOTE', 2);
  expect(await wakePdfInk(d)).toBe(false);
  expect(opened).toEqual([]);
});

it('uses the last page shown when the page is unknown', async () => {
  const {d, opened} = deps('/docs/y.pdf', null);
  expect(await wakePdfInk(d)).toBe(true);
  expect(opened).toEqual([['/docs/y.pdf', -1]]);
});

it('does nothing and never throws when the tablet fails', async () => {
  const d: WakeDeps = {
    getCurrentFilePath: async () => {
      throw new Error('gone');
    },
    getCurrentPageNum: async () => 0,
    openFile: async () => {
      throw new Error('never');
    },
  };
  expect(await wakePdfInk(d)).toBe(false);
});

it('reports a refusal from the tablet as not reopened', async () => {
  const d: WakeDeps = {
    getCurrentFilePath: async () => '/docs/y.pdf',
    getCurrentPageNum: async () => 3,
    openFile: async () => ({success: false, error: {code: 100, message: 'no'}}),
  };
  expect(await wakePdfInk(d)).toBe(false);
});
