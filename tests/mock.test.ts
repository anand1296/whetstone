import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Level, SectionMeta } from '../src/content/types.ts';
import {
  clock,
  feelingOf,
  headline,
  LEVEL_PACE_SECONDS,
  MOCK_QUESTION_COUNT,
  paceFor,
  paceNote,
  parseFeedback,
  pickQuestions,
  sectionsForRole,
  shuffle,
  summarize,
  type MockItem,
  type MockResult,
} from '../src/lib/mock.ts';
import {
  EMPTY_PROGRESS,
  MAX_MOCKS,
  mergeProgress,
  mockList,
  parseProgress,
  progressEquals,
  recordMock,
  toDocument,
} from '../src/state/progress.ts';

/** A tiny deterministic random source (mulberry32) so picks are reproducible. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function section(id: string, facets: string[], count: number, level: Level = 'senior'): SectionMeta {
  return {
    id,
    title: id,
    description: '',
    facets,
    questions: Array.from({ length: count }, (_, i) => ({
      id: `${id}-q${i}`,
      sectionId: id,
      title: `${id} question ${i}`,
      level,
      tags: [],
      minutes: 10,
      summary: '',
      searchText: '',
    })),
  };
}

const SECTIONS = [
  section('big', ['backend'], 40),
  section('small-a', ['backend', 'sre'], 3),
  section('small-b', ['backend'], 2),
  section('fe', ['frontend'], 30),
  section('empty', ['backend'], 0),
  section('ops', ['sre'], 6),
];

describe('picking questions', () => {
  it('only uses topics for the chosen role and skips empty ones', () => {
    assert.deepEqual(sectionsForRole(SECTIONS, 'backend').map((s) => s.id), ['big', 'small-a', 'small-b']);
    const picked = pickQuestions(SECTIONS, 'backend', 8, seeded(1));
    assert.equal(picked.length, 8);
    assert.ok(picked.every((q) => ['big', 'small-a', 'small-b'].includes(q.sectionId)));
  });

  it('has no repeats and spreads across topics instead of drawing from the biggest one', () => {
    for (let seed = 0; seed < 200; seed++) {
      const picked = pickQuestions(SECTIONS, 'backend', 6, seeded(seed));
      assert.equal(new Set(picked.map((q) => q.id)).size, picked.length);
      // Three topics exist, so a round of six takes two from each before taking more from any.
      const perTopic = new Map<string, number>();
      for (const q of picked) perTopic.set(q.sectionId, (perTopic.get(q.sectionId) ?? 0) + 1);
      assert.deepEqual([...perTopic.values()].sort(), [2, 2, 2]);
    }
  });

  it('returns what exists when a role has fewer questions than asked, and nothing for an unknown role', () => {
    assert.equal(pickQuestions(SECTIONS, 'sre', 20, seeded(3)).length, 9);
    assert.deepEqual(pickQuestions(SECTIONS, 'qe', 8, seeded(3)), []);
    assert.equal(MOCK_QUESTION_COUNT, 8);
  });

  it('is random: different seeds give different rounds, the same seed the same round', () => {
    const ids = (seed: number) => pickQuestions(SECTIONS, 'backend', 8, seeded(seed)).map((q) => q.id).join();
    assert.equal(ids(5), ids(5));
    assert.ok(new Set(Array.from({ length: 30 }, (_, i) => ids(i))).size > 10);
  });

  it('shuffle keeps every item exactly once', () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    const out = shuffle(items, seeded(9));
    assert.deepEqual([...out].sort((a, b) => a - b), items);
    assert.notDeepEqual(out, items);
  });
});

describe('pace and feelings', () => {
  it('suggests more time for more senior questions, and lets the learner override it', () => {
    assert.ok(LEVEL_PACE_SECONDS.junior < LEVEL_PACE_SECONDS.senior);
    assert.ok(LEVEL_PACE_SECONDS.senior < LEVEL_PACE_SECONDS.lead);
    assert.ok(LEVEL_PACE_SECONDS.lead < LEVEL_PACE_SECONDS.principal);
    assert.equal(paceFor('lead', null), LEVEL_PACE_SECONDS.lead);
    assert.equal(paceFor('lead', 300), 300);
  });

  it('the pace note is always encouraging and never says time is up', () => {
    const notes = [0, 100, 160, 179, 180, 200, 400, 9000].map((used) => paceNote(used, 180));
    assert.ok(notes.every((n) => !/time.?s up|too slow|fail|late|expired/i.test(n)), notes.join(' | '));
    assert.equal(paceNote(0, 180), 'Take your time');
  });

  it('maps scores onto three bands', () => {
    assert.equal(feelingOf(0), 'revisit');
    assert.equal(feelingOf(34), 'revisit');
    assert.equal(feelingOf(35), 'getting-there');
    assert.equal(feelingOf(50), 'getting-there');
    assert.equal(feelingOf(74), 'getting-there');
    assert.equal(feelingOf(75), 'solid');
    assert.equal(feelingOf(100), 'solid');
  });

  it('formats the clock', () => {
    assert.equal(clock(0), '0:00');
    assert.equal(clock(125), '2:05');
    assert.equal(clock(-4), '0:00');
    assert.equal(clock(3600), '60:00');
  });
});

const item = (questionId: string, score: number, used = 90): MockItem => ({ questionId, paceSeconds: 180, usedSeconds: used, score });
const result = (id: string, finishedAt: number, items: MockItem[] = [item('q1', 50)]): MockResult => ({
  id,
  role: 'backend',
  mode: 'self',
  startedAt: finishedAt - 600_000,
  finishedAt,
  items,
  updatedAt: finishedAt,
});

describe('summaries', () => {
  it('counts the bands, averages the score and totals the time', () => {
    const s = summarize([item('a', 100, 60), item('b', 50, 120), item('c', 0, 30), item('d', 100, 10)]);
    assert.deepEqual(s, { asked: 4, solid: 2, gettingThere: 1, revisit: 1, average: 63, seconds: 220 });
  });

  it('handles an empty round and always words the headline kindly', () => {
    assert.equal(summarize([]).average, 0);
    for (const average of [0, 10, 40, 60, 90]) {
      const text = headline({ asked: 5, solid: 0, gettingThere: 0, revisit: 0, average, seconds: 0 });
      assert.ok(!/fail|bad|poor|weak|worst/i.test(text), text);
    }
  });
});

describe('storing results in the progress document', () => {
  it('records a result once and ignores empty or repeated ones', () => {
    const one = recordMock(EMPTY_PROGRESS, result('mock-a', 1000));
    assert.equal(Object.keys(one.mocks).length, 1);
    assert.equal(recordMock(one, result('mock-a', 2000)), one);
    assert.equal(recordMock(EMPTY_PROGRESS, result('mock-b', 1000, [])), EMPTY_PROGRESS);
  });

  it('keeps only the newest results', () => {
    let state = EMPTY_PROGRESS;
    for (let i = 0; i < MAX_MOCKS + 5; i++) state = recordMock(state, result(`mock-${i}`, 1000 + i));
    const list = mockList(state);
    assert.equal(list.length, MAX_MOCKS);
    assert.equal(list[0]?.id, `mock-${MAX_MOCKS + 4}`);
    assert.ok(list.every((m) => m.finishedAt >= 1005));
  });

  it('merges devices as a union, in either order', () => {
    const a = recordMock(EMPTY_PROGRESS, result('mock-a', 1000));
    const b = recordMock(EMPTY_PROGRESS, result('mock-b', 2000));
    const ab = mergeProgress(a, b);
    assert.deepEqual(Object.keys(ab.mocks).sort(), ['mock-a', 'mock-b']);
    assert.ok(progressEquals(ab, mergeProgress(b, a)));
    assert.ok(progressEquals(mergeProgress(ab, a), ab));
  });

  it('round-trips through JSON and drops malformed results', () => {
    const state = recordMock(EMPTY_PROGRESS, result('mock-a', 1000, [item('q1', 100), item('q2', 0)]));
    const back = parseProgress(JSON.parse(JSON.stringify(toDocument(state))));
    assert.ok(back && progressEquals(back, state));

    const hostile = parseProgress({
      version: 1,
      questions: {},
      mocks: {
        ok: { role: 'sre', mode: 'ai', startedAt: 1, finishedAt: 2, items: [{ questionId: 'q', paceSeconds: -5, usedSeconds: 1e12, score: 250 }, { questionId: 7 }] },
        wrongMode: { role: 'sre', mode: 'robot', startedAt: 1, finishedAt: 2, items: [item('q', 1)] },
        noItems: { role: 'sre', mode: 'self', startedAt: 1, finishedAt: 2, items: [] },
        notAnObject: 'x',
      },
    });
    assert.deepEqual(Object.keys(hostile?.mocks ?? {}), ['ok']);
    assert.deepEqual(hostile?.mocks.ok?.items, [{ questionId: 'q', paceSeconds: 0, usedSeconds: 6 * 3600, score: 100 }]);
    // Documents from before this feature have no mocks field at all.
    assert.deepEqual(parseProgress({ version: 1, questions: {} })?.mocks, {});
  });
});

describe('feedback from the server', () => {
  it('accepts a good reply, bounds it and trims it', () => {
    const f = parseFeedback({ score: 72.4, summary: '  Nice start.  ', strengths: ['a', '', 7, 'b'], improvements: ['1', '2', '3', '4', '5'] });
    assert.deepEqual(f, { score: 72, summary: 'Nice start.', strengths: ['a', 'b'], improvements: ['1', '2', '3', '4'] });
    assert.equal(parseFeedback({ score: 900, summary: 'x' })?.score, 100);
    assert.equal(parseFeedback({ score: -5, summary: 'x' })?.score, 0);
    assert.deepEqual(parseFeedback({ score: 5, summary: 'x' })?.strengths, []);
  });

  it('treats anything malformed as no feedback', () => {
    for (const bad of [null, 'x', [], {}, { score: 'high', summary: 'x' }, { score: 50 }, { score: 50, summary: '   ' }, { score: NaN, summary: 'x' }]) {
      assert.equal(parseFeedback(bad), null);
    }
  });
});
