// Library search (v0.25; moved out of transcriptStore in v0.36 — it is a
// query engine over the store, not part of the cache state machine).
// In-memory, accent-insensitive, over every stored transcript. No SQLite —
// the store already lives in memory. The old simple searchLibrary() was a
// strict subset and folded into searchLibraryAdvanced([{type:'contains'}]).
//
// Search-v2 D1 (2026-08-24): each criterion COMPILES ONCE into a matcher
// {needsText, page, meta?, name?} and the three evaluation contexts (the
// transcribed-page loop, the META unread-page branch, the document-NAME
// branch) all consume the same table. The old design duplicated the
// criterion switch in all three branches — the N4 bug (audit 2026-08-12:
// `star: p:1` ignored p: on meta hits) was exactly such a divergence.
// A criterion now declares its own text-dependency (needsText) instead of
// the parallel TEXT_TYPES list, and a new criterion is coded in ONE place.

import type {Store, TranscriptSource} from './transcriptStore';

// ---- Library search (v0.25): in-memory, accent-insensitive, over every
// stored transcript. No SQLite — the store already lives in memory. AND
// of all terms; score = total occurrences; snippet around the first hit.
const deaccentLower = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export type SearchHit = {
  path: string;
  name: string;
  folder: string;
  page: number; // 0-indexed
  // Absent on a META hit (v0.37): a page matched by star:/kw: that has no
  // transcript yet — surfaced for navigation ("(not read yet)").
  source?: TranscriptSource;
  snippet: string;
  at: number; // entry timestamp (for date sort; 0 on meta hits)
  terms: string[]; // positive terms/phrases that matched (for highlighting)
  // search-v2: whole-word (=) targets — highlighted on EXACT token match
  // only, so "=SAP" does not bold the ASAP inside a matching page's
  // snippet (device feedback 2026-08-24: that bolding read as a match).
  exactTerms?: string[];
};

// Advanced search: a list of criteria, each a (type, value), all ANDed.
// A "base" search is just [{type:'contains', value: query}].
export type SearchCriterionType =
  | 'contains' // page has ALL words of the value (AND within the row)
  | 'phrase' // page has the value as a contiguous phrase
  | 'any' // page has AT LEAST ONE word of the value (OR within the row)
  | 'exclude' // page has NONE of the value's words
  | 'excludePhrase' // v0.37: page does NOT contain the value as a phrase
  | 'notebook' // notebook name contains the value
  | 'folder' // folder path contains the value
  | 'source' // entry source category: 'manual' | 'ai'
  | 'doctype' // v0.37: 'note' | 'pdf' (origin of the document)
  | 'starred' // v0.37: 'yes' | 'no' — page carries a five-pointed star
  | 'keyword' // v0.37: a Supernote keyword on the page contains the value
  | 'after' // v0.37: entry read on/after this date (YYYY-MM[-DD])
  | 'before' // v0.37: entry read before this date
  | 'page' // v0.64: exact page number (value = 1-based user input)
  | 'approx' // v0.64: fuzzy word match (edit distance 1, 2 from 6 chars)
  | 'word' // search-v2 B: whole-word match ("=SAP" — SAP but not ASAP)
  | 'excludeWord'; // search-v2 B: no token equals the value ("!=SAP")
export type SearchCriterion = {type: SearchCriterionType; value: string};
export type SearchSort = 'relevance' | 'date' | 'notebook';

export const MAX_SEARCH_CRITERIA = 10;

// Which raw sources each source-filter category covers.
const SOURCE_CATEGORY: Record<string, TranscriptSource[]> = {
  manual: ['user'],
  ai: ['medium', 'mistral-ocr', 'improved'],
};

// Bounded Levenshtein for approx: (v0.64) — early exit once the whole
// DP row exceeds `max`, so long words stay cheap.
const editDistanceAtMost = (a: string, b: string, max: number): boolean => {
  if (Math.abs(a.length - b.length) > max) {
    return false;
  }
  let prev = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur.push(v);
      if (v < rowMin) {
        rowMin = v;
      }
    }
    if (rowMin > max) {
      return false;
    }
    prev = cur;
  }
  return prev[b.length] <= max;
};

const searchWords = (v: string): string[] =>
  v
    .trim()
    .split(/\s+/)
    .filter(t => t.length >= 2);

// Token walk for the whole-word criterion: count tokens strictly EQUAL to
// `target` and remember the first one's position. The token alphabet
// matches approx:'s splitter in normalized mode; the case-sensitive mode
// walks the RAW text, so it adds uppercase + precomposed accented letters.
const WORD_RE_LOW = /[a-z0-9'’-]+/g;
const WORD_RE_RAW = /[\p{L}\p{N}'’-]+/gu;
const scanWord = (
  hay: string,
  target: string,
  re: RegExp,
): {n: number; first: number} => {
  let n = 0;
  let first = -1;
  for (const m of hay.matchAll(re)) {
    if (m[0] === target) {
      if (first === -1) {
        first = m.index ?? -1;
      }
      n++;
    }
  }
  return {n, first};
};

// Occurrence count AND first position in one scan (D2 micro-fix: the old
// countOcc + a separate indexOf scanned the page twice per word).
const countOccFirst = (
  hay: string,
  needle: string,
): {n: number; first: number} => {
  if (needle.length === 0) {
    return {n: 0, first: -1}; // indexOf('') would loop forever — guard
  }
  let n = 0;
  let first = -1;
  let i = hay.indexOf(needle);
  while (i !== -1) {
    if (first === -1) {
      first = i;
    }
    n++;
    i = hay.indexOf(needle, i + needle.length);
  }
  return {n, first};
};

// 'YYYY-MM' or 'YYYY-MM-DD' → epoch ms at UTC midnight; NaN when invalid
// (an invalid date criterion matches nothing — visible, not silent).
const parseDay = (v: string): number => {
  const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(v.trim());
  if (m === null) {
    return NaN;
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3] ?? '1');
  const t = Date.UTC(y, mo - 1, d);
  const rt = new Date(t);
  if (
    rt.getUTCFullYear() !== y ||
    rt.getUTCMonth() !== mo - 1 ||
    rt.getUTCDate() !== d
  ) {
    // Date.UTC silently rolls out-of-range parts over (2026-13 → Jan 2027,
    // 2026-06-31 → Jul 1) — the contract here is "invalid matches NOTHING,
    // visibly", not a wrong result (audit 2026-07-18). Round-trip check
    // catches every impossible date, incl. per-month day counts.
    return NaN;
  }
  return t;
};

const makeSnippet = (text: string, at: number, len: number): string => {
  const start = Math.max(0, at - 40);
  const end = Math.min(text.length, at + len + 60);
  return (
    (start > 0 ? '…' : '') +
    text.slice(start, end).replace(/\s+/g, ' ').trim() +
    (end < text.length ? '…' : '')
  );
};

// Deaccented page text cached per ENTRY object (audit 2026-07-20):
// entries are replaced on write, never mutated in place, so identity is
// a safe cache key. Typing one more search letter no longer re-runs
// NFD-normalization over every stored transcript.
const lowTextCache = new WeakMap<object, string>();
const lowTextOf = (e: {text: string}): string => {
  let v = lowTextCache.get(e);
  if (v === undefined) {
    v = deaccentLower(e.text);
    lowTextCache.set(e, v);
  }
  return v;
};

// ---- Compiled matchers (D1) ------------------------------------------

type DocOf = Store['docs'][string];
type EntryOf = DocOf['pages'][string];

// Everything derivable from the DOCUMENT alone, computed once per doc.
type DocCtx = {
  path: string;
  isNote: boolean;
  name: string; // raw, for case-sensitive text criteria on the name
  nameLow: string;
  folderLow: string;
  doc: DocOf;
  docMinPage: number; // first/last TRANSCRIBED page (v0.75), -1 when none
  docMaxPage: number;
};

// Score/snippet accumulator for one page evaluation.
type PageAcc = {score: number; firstPos: number};
const notePos = (acc: PageAcc, pos: number): void => {
  if (pos >= 0 && (acc.firstPos < 0 || pos < acc.firstPos)) {
    acc.firstPos = pos;
  }
};

// One compiled criterion. `page` runs on transcribed pages (`hay` is the
// deaccented-lowercase text, or the RAW text in case-sensitive mode);
// `meta` on unread candidate pages (star:/kw: — only when NO matcher
// needsText); `name` on the document name (only when EVERY matcher
// provides one and at least one is positive). An absent hook = the
// criterion cannot be satisfied in that context → disables the branch.
type Matcher = {
  needsText: boolean; // a page with no transcript can never match
  metaKind: boolean; // star:/kw: — what the META branch exists FOR
  namePositive: boolean; // contains/any/word — drives the name interpretation
  page: (
    hay: string,
    e: EntryOf,
    k: number,
    d: DocCtx,
    acc: PageAcc,
  ) => boolean;
  meta?: (p: number, d: DocCtx) => boolean;
  name?: (d: DocCtx, st: {matched: number}) => boolean;
};

// `cs` = case-sensitive mode (search-v2 B, the `case:`/Aa toggle): the
// TEXT criteria (contains/any/phrase/exclude/excludePhrase/word) match
// the raw text — exact case AND exact accents, "exactly as typed". The
// scope criteria (n:/f:/kw:) and approx: stay insensitive on purpose.
const compile = (c: SearchCriterion, cs: boolean): Matcher => {
  const base = {needsText: false, metaKind: false, namePositive: false};
  const norm = cs ? (s: string): string => s : deaccentLower;
  const nameHay = (d: DocCtx): string => (cs ? d.name : d.nameLow);
  switch (c.type) {
    case 'contains': {
      const words = searchWords(norm(c.value));
      return {
        ...base,
        needsText: true,
        namePositive: true,
        page: (hay, _e, _k, _d, acc) => {
          // A text criterion with no usable word (e.g. a single letter)
          // matches NOTHING — not everything (v0.36: this was the old
          // base searchLibrary's guard, kept when it folded in here).
          if (words.length === 0) {
            return false;
          }
          for (const w of words) {
            const {n, first} = countOccFirst(hay, w);
            if (n === 0) {
              return false;
            }
            acc.score += n;
            notePos(acc, first);
          }
          return true;
        },
        name: (d, st) => {
          for (const w of words) {
            if (!nameHay(d).includes(w)) {
              return false;
            }
            st.matched++;
          }
          return true;
        },
      };
    }
    case 'any': {
      const words = searchWords(norm(c.value));
      return {
        ...base,
        needsText: true,
        namePositive: true,
        page: (hay, _e, _k, _d, acc) => {
          let hit = false;
          for (const w of words) {
            const {n, first} = countOccFirst(hay, w);
            if (n > 0) {
              hit = true;
              acc.score += n;
              notePos(acc, first);
            }
          }
          return hit;
        },
        name: (d, st) => {
          if (words.some(w => nameHay(d).includes(w))) {
            st.matched++;
            return true;
          }
          return false;
        },
      };
    }
    case 'phrase': {
      const p = norm(c.value).trim().replace(/\s+/g, ' ');
      return {
        ...base,
        needsText: true,
        page: (hay, _e, _k, _d, acc) => {
          const {n, first} = p.length >= 2 ? countOccFirst(hay, p) : {n: 0, first: -1};
          if (n === 0) {
            return false;
          }
          acc.score += n;
          notePos(acc, first);
          return true;
        },
      };
    }
    case 'word':
    case 'excludeWord': {
      const target = norm(c.value).trim();
      const re = cs ? WORD_RE_RAW : WORD_RE_LOW;
      const wantHit = c.type === 'word';
      return {
        ...base,
        needsText: true,
        namePositive: wantHit,
        page: (hay, _e, _k, _d, acc) => {
          if (target.length < 2) {
            // Positive: matches NOTHING (the usual text-criterion minimum);
            // negative: a no-op filter, like a short !word.
            return !wantHit;
          }
          const {n, first} = scanWord(hay, target, re);
          if ((n > 0) !== wantHit) {
            return false;
          }
          if (wantHit) {
            acc.score += n;
            notePos(acc, first);
          }
          return true;
        },
        name: (d, st) => {
          if (target.length < 2) {
            return !wantHit;
          }
          const hit = scanWord(nameHay(d), target, re).n > 0;
          if (hit && wantHit) {
            st.matched++;
          }
          return hit === wantHit;
        },
      };
    }
    case 'exclude': {
      const words = searchWords(norm(c.value));
      return {
        ...base,
        needsText: true,
        page: hay => !words.some(w => hay.includes(w)),
        name: d => !words.some(w => nameHay(d).includes(w)),
      };
    }
    case 'excludePhrase': {
      const p = norm(c.value).trim().replace(/\s+/g, ' ');
      return {
        ...base,
        needsText: true,
        page: hay => !(p.length >= 2 && hay.includes(p)),
      };
    }
    case 'notebook': {
      const p = deaccentLower(c.value).trim();
      return {
        ...base,
        page: (_low, _e, _k, d) => d.nameLow.includes(p),
        meta: (_p, d) => d.nameLow.includes(p),
        name: d => d.nameLow.includes(p),
      };
    }
    case 'folder': {
      const p = deaccentLower(c.value).trim();
      return {
        ...base,
        page: (_low, _e, _k, d) => d.folderLow.includes(p),
        meta: (_p, d) => d.folderLow.includes(p),
        name: d => d.folderLow.includes(p),
      };
    }
    case 'source': {
      const cats = SOURCE_CATEGORY[c.value.trim().toLowerCase()];
      return {
        ...base,
        needsText: true,
        page: (_low, e) => cats !== undefined && cats.includes(e.source),
      };
    }
    case 'doctype': {
      const v = c.value.trim().toLowerCase();
      // Unknown value matches NOTHING (visible), like the old branch.
      const test = (isNote: boolean): boolean =>
        v === 'note' ? isNote : v === 'pdf' ? !isNote : false;
      return {
        ...base,
        page: (_low, _e, _k, d) => test(d.isNote),
        meta: (_p, d) => test(d.isNote),
        name: d => test(d.isNote),
      };
    }
    case 'starred': {
      const wantStar = c.value.trim().toLowerCase() !== 'no';
      return {
        ...base,
        metaKind: true,
        page: (_low, _e, k, d) =>
          (d.doc.stars?.includes(k) === true) === wantStar,
        meta: (p, d) => (d.doc.stars?.includes(p) === true) === wantStar,
      };
    }
    case 'keyword': {
      const v = deaccentLower(c.value).trim();
      const has = (p: number, d: DocCtx): boolean =>
        d.doc.kws?.some(
          w => w.p === p && deaccentLower(w.t).includes(v),
        ) === true;
      return {...base, metaKind: true, page: (_l, _e, k, d) => has(k, d), meta: has};
    }
    case 'page': {
      const lowV = c.value.toLowerCase();
      if (lowV === 'first' || lowV === 'last') {
        return {
          ...base,
          page: (_low, _e, k, d) =>
            k === (lowV === 'first' ? d.docMinPage : d.docMaxPage),
          // N4 regression audit (2026-08-12): docMinPage/docMaxPage cover
          // TRANSCRIBED pages only, so an UNREAD first/last page could
          // never match them — first/last stays unconstrained on meta
          // hits (over-includes, never hides).
          meta: () => true,
        };
      }
      const want = parseInt(c.value, 10);
      // User types 1-based (p:8); pages are stored 0-indexed.
      const test = (k: number): boolean =>
        Number.isInteger(want) && k === want - 1;
      return {...base, page: (_low, _e, k) => test(k), meta: test};
    }
    case 'approx': {
      const target = deaccentLower(c.value).trim();
      const max = target.length >= 6 ? 2 : 1;
      return {
        ...base,
        // Full-scope audit 2026-08-12, N4: a page with no transcript can
        // never fuzzy-match a word, so approx suppresses the meta branch.
        needsText: true,
        // approx: is ALWAYS accent/case-insensitive (fuzzy by nature) —
        // it reads the normalized text itself, not `hay` (which is the
        // raw text in case-sensitive mode).
        page: (_hay, e, _k, _d, acc) => {
          if (target.length < 2) {
            return false;
          }
          const low = lowTextOf(e);
          for (const w of low.split(/[^a-z0-9'’-]+/)) {
            if (w.length >= 2 && editDistanceAtMost(w, target, max)) {
              // The matched word varies per page (bug→bag) and highlight
              // terms are per-QUERY — snippet position only.
              acc.score += 1;
              notePos(acc, low.indexOf(w));
              return true;
            }
          }
          return false;
        },
      };
    }
    case 'after': {
      const day = parseDay(c.value); // NaN → matches nothing, visibly
      return {...base, needsText: true, page: (_low, e) => e.at >= day};
    }
    case 'before': {
      const day = parseDay(c.value);
      return {...base, needsText: true, page: (_low, e) => e.at < day};
    }
  }
};

// Multi-criteria search: every criterion must hold on the SAME page (AND).
// Scoring counts occurrences of the positive text criteria (contains / any
// / phrase); scope (notebook / folder / source) and exclude only filter.
// Sort by relevance (default), date, or notebook.
export const searchLibraryAdvanced = (
  store: Store,
  criteria: SearchCriterion[],
  opts?: {
    limit?: number;
    sort?: SearchSort;
    caseSensitive?: boolean;
    // search-v2 C: restrict the whole search to ONE document (the
    // PageGrid's in-doc field). Name hits are meaningless in that scope.
    scopePath?: string;
  },
): SearchHit[] => {
  const limit = opts?.limit ?? 60;
  const sort = opts?.sort ?? 'relevance';
  const cs = opts?.caseSensitive === true;
  const scope = opts?.scopePath;
  // Drop empty rows, cap at the max, and require at least one usable one.
  const crit = criteria
    .filter(c => c.value.trim().length > 0)
    .slice(0, MAX_SEARCH_CRITERIA);
  if (crit.length === 0) {
    return [];
  }
  // Positive terms/phrases drive scoring + highlighting (not exclude/scope).
  // Highlighting itself stays accent/case-insensitive even in cs mode
  // (highlightSnippet normalizes both sides — bolding is cosmetic).
  const highlight: string[] = [];
  const exactHighlight: string[] = [];
  for (const c of crit) {
    if (c.type === 'contains' || c.type === 'any') {
      for (const w of searchWords(deaccentLower(c.value))) {
        if (!highlight.includes(w)) highlight.push(w);
      }
    } else if (c.type === 'phrase') {
      const p = deaccentLower(c.value).trim().replace(/\s+/g, ' ');
      if (p.length >= 2 && !highlight.includes(p)) highlight.push(p);
    } else if (c.type === 'word') {
      // Whole-word targets bold EXACT tokens only (see SearchHit.exactTerms).
      const p = deaccentLower(c.value).trim();
      if (p.length >= 2 && !exactHighlight.includes(p)) exactHighlight.push(p);
    }
  }
  // Compile ONCE per query — the per-page loop (thousands of pages)
  // touches only the page (perf audit 2026-07-20, carried over).
  const matchers = crit.map(c => compile(c, cs));
  // META hits (v0.37): star:/kw: also surface pages with NO transcript
  // yet — a star or keyword exists even before the AI ever read the page.
  // Only when no text-dependent criterion is present (those can never
  // match an unread page).
  const metaEligible =
    matchers.some(m => m.metaKind) && matchers.every(m => !m.needsText);
  // NAME hit (user decision 2026-08-16): a bare-word query also matches
  // the DOCUMENT NAME — typing "bujo" must find BUJO_T12S10.pdf even when
  // no page's text contains the word. ONE synthetic hit per matching doc,
  // ranked above every content hit. A criterion with no name hook speaks
  // about page content a name can never satisfy → disables the branch.
  const nameEligible =
    matchers.some(m => m.namePositive) &&
    matchers.every(m => m.name !== undefined);

  const scored: Array<{hit: SearchHit; score: number}> = [];
  for (const [path, doc] of Object.entries(store.docs)) {
    if (scope !== undefined && path !== scope) {
      continue;
    }
    const i = path.lastIndexOf('/');
    const name = i === -1 ? path : path.slice(i + 1);
    const folder = i === -1 ? '' : path.slice(0, i);
    // v0.75: first / last transcribed page of THIS doc, for p:first / p:last.
    let docMinPage = -1;
    let docMaxPage = -1;
    for (const [kk, ee] of Object.entries(doc.pages)) {
      if (ee.text.trim().length === 0) {
        continue;
      }
      const n = Number(kk);
      if (docMinPage < 0 || n < docMinPage) docMinPage = n;
      if (n > docMaxPage) docMaxPage = n;
    }
    const d: DocCtx = {
      path,
      isNote: /\.note$/i.test(path),
      name,
      nameLow: deaccentLower(name),
      folderLow: deaccentLower(folder),
      doc,
      docMinPage,
      docMaxPage,
    };
    // ---- transcribed pages ----
    for (const [k, e] of Object.entries(doc.pages)) {
      if (e.text.trim().length === 0) {
        continue;
      }
      // cs mode matches the raw text — exact case, exact accents.
      const hay = cs ? e.text : lowTextOf(e);
      const acc: PageAcc = {score: 0, firstPos: -1};
      const kn = Number(k);
      let ok = true;
      for (const m of matchers) {
        if (!m.page(hay, e, kn, d, acc)) {
          ok = false;
          break;
        }
      }
      if (!ok) {
        continue;
      }
      scored.push({
        score: acc.score,
        hit: {
          path,
          name,
          folder,
          page: kn,
          source: e.source,
          snippet: makeSnippet(e.text, acc.firstPos >= 0 ? acc.firstPos : 0, 1),
          at: e.at,
          terms: highlight,
          exactTerms: exactHighlight,
        },
      });
    }
    // ---- META hits: unread starred/keyword pages ----
    if (metaEligible) {
      const candidates = new Set<number>([
        ...(doc.stars ?? []),
        ...(doc.kws ?? []).map(w => w.p),
      ]);
      for (const p of candidates) {
        const existing = doc.pages[String(p)];
        if (existing !== undefined && existing.text.trim().length > 0) {
          continue; // already emitted (or rejected) by the main loop
        }
        if (!matchers.every(m => m.meta?.(p, d) ?? true)) {
          continue;
        }
        const kwHere = (doc.kws ?? [])
          .filter(w => w.p === p)
          .map(w => w.t)
          .join(', ');
        scored.push({
          score: 0,
          hit: {
            path,
            name,
            folder,
            page: p,
            snippet:
              (doc.stars?.includes(p) === true ? '★ ' : '') +
              (kwHere.length > 0 ? kwHere + ' — ' : '') +
              '(not read yet)',
            at: 0,
            terms: highlight,
            exactTerms: exactHighlight,
          },
        });
      }
    }
    // ---- NAME hit ---- (not in scoped mode: you are IN the document)
    if (nameEligible && scope === undefined) {
      const st = {matched: 0};
      let ok = true;
      for (const m of matchers) {
        if (m.name?.(d, st) !== true) {
          ok = false;
          break;
        }
      }
      if (ok && st.matched > 0) {
        scored.push({
          score: 100_000 + st.matched, // a name match outranks any content hit
          hit: {
            path,
            name,
            folder,
            // Land on the first transcribed page (0 when nothing read yet).
            page: docMinPage >= 0 ? docMinPage : 0,
            snippet: '(document name)',
            at: 0,
            terms: highlight,
            exactTerms: exactHighlight,
          },
        });
      }
    }
  }
  scored.sort((a, b) => {
    if (sort === 'date') {
      return b.hit.at - a.hit.at;
    }
    if (sort === 'notebook') {
      const c = a.hit.name.localeCompare(b.hit.name);
      return c !== 0 ? c : a.hit.page - b.hit.page;
    }
    return b.score - a.score || b.hit.at - a.hit.at;
  });
  return scored.slice(0, limit).map(s => s.hit);
};
