import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFT_LIMIT,
  feedbackFailed,
  finish,
  parseSession,
  pause,
  rate,
  receiveFeedback,
  resume,
  reveal,
  setDraft,
  skip,
  spentAt,
  startSession,
  type MockSession,
} from '../src/state/mockSession.ts';

const T0 = 1_700_000_000_000;
const IDS = ['q1', 'q2', 'q3'];

function begin(mode: 'self' | 'ai' = 'self', paceOverride: number | null = null): MockSession {
  return startSession({ role: 'backend', mode, paceOverride, questionIds: IDS }, T0, () => 0.5);
}

describe('the soft timer', () => {
  it('counts up while running and stops while paused, and never ends anything by itself', () => {
    const s = begin();
    assert.equal(spentAt(s, T0 + 30_000), 30);
    const paused = pause(s, T0 + 30_000);
    assert.equal(paused.runningSince, null);
    assert.equal(spentAt(paused, T0 + 10 * 60_000), 30); // a long pause costs nothing
    const back = resume(paused, T0 + 10 * 60_000);
    assert.equal(spentAt(back, T0 + 10 * 60_000 + 15_000), 45);
    // Hours past any pace guide: still answering, nothing cut off, nothing skipped.
    const late = spentAt(s, T0 + 5 * 3600_000);
    assert.ok(late > 17_000);
    assert.equal(s.phase, 'answering');
    assert.equal(s.index, 0);
    assert.equal(s.finished, null);
  });

  it('pausing twice or resuming while running changes nothing', () => {
    const s = begin();
    assert.equal(resume(s, T0 + 1000), s);
    const p = pause(s, T0 + 1000);
    assert.equal(pause(p, T0 + 2000), p);
  });
});

describe('a round, question by question', () => {
  it('moves answering, review, next, and finishes after the last question', () => {
    let s = begin();
    s = reveal(s, T0 + 90_000);
    assert.equal(s.phase, 'review');
    assert.equal(Math.round(s.spentSeconds), 90);
    assert.equal(s.runningSince, null); // the clock is stopped while you read the answer
    s = rate(s, 100, T0 + 100_000, 'senior');
    assert.equal(s.index, 1);
    assert.equal(s.phase, 'answering');
    assert.equal(s.spentSeconds, 0);
    assert.equal(s.runningSince, T0 + 100_000);
    assert.deepEqual(s.items, [{ questionId: 'q1', paceSeconds: 180, usedSeconds: 90, score: 100 }]);

    s = skip(s, T0 + 110_000); // skipping is allowed and simply not counted
    assert.equal(s.index, 2);
    assert.equal(s.items.length, 1);

    s = reveal(s, T0 + 130_000);
    s = rate(s, 50, T0 + 131_000, 'junior');
    assert.ok(s.finished);
    assert.equal(s.finished?.items.length, 2);
    assert.equal(s.finished?.items[1]?.paceSeconds, 120);
    assert.equal(s.finished?.items[1]?.score, 50);
    assert.equal(s.finished?.mode, 'self');
  });

  it('a pace override applies to every question', () => {
    let s = begin('self', 300);
    s = reveal(s, T0 + 1000);
    s = rate(s, 0, T0 + 2000, 'junior');
    assert.equal(s.items[0]?.paceSeconds, 300);
  });

  it('ratings only count in review, and are kept within 0 to 100', () => {
    const s = begin();
    assert.equal(rate(s, 100, T0 + 5, 'senior'), s);
    const r = rate(reveal(s, T0 + 5), 250, T0 + 6, 'senior');
    assert.equal(r.items[0]?.score, 100);
    const r2 = rate(reveal(begin(), T0 + 5), -4, T0 + 6, 'senior');
    assert.equal(r2.items[0]?.score, 0);
  });

  it('wrapping up early keeps what was answered, and an empty round keeps nothing to save', () => {
    let s = begin();
    s = rate(reveal(s, T0 + 1000), 50, T0 + 2000, 'senior');
    const done = finish(s, T0 + 3000);
    assert.equal(done.finished?.items.length, 1);
    assert.equal(finish(done, T0 + 9000), done);
    const none = finish(begin(), T0 + 3000);
    assert.equal(none.finished?.items.length, 0);
  });
});

describe('written answers and feedback', () => {
  it('asks for feedback only when something was written, and keeps late or failed replies tidy', () => {
    let s = setDraft(begin('ai'), 'my answer');
    s = reveal(s, T0 + 1000);
    assert.equal(s.feedbackLoading, true);
    const ok = receiveFeedback(s, { score: 80, summary: 'Nice', strengths: [], improvements: [] });
    assert.equal(ok.feedback?.score, 80);
    assert.equal(ok.feedbackLoading, false);
    const failed = feedbackFailed(s, 'Not right now');
    assert.equal(failed.feedback, null);
    assert.equal(failed.feedbackNote, 'Not right now');

    const empty = reveal(begin('ai'), T0 + 1000);
    assert.equal(empty.feedbackLoading, false);
    const selfMode = reveal(setDraft(begin('self'), 'x'), T0 + 1000);
    assert.equal(selfMode.feedbackLoading, false);

    // A reply that arrives after moving on does not leak into the next question.
    const moved = rate(ok, 80, T0 + 2000, 'senior');
    assert.equal(receiveFeedback(moved, { score: 10, summary: 'late', strengths: [], improvements: [] }).feedback, null);
  });

  it('limits the draft length', () => {
    assert.equal(setDraft(begin('ai'), 'x'.repeat(DRAFT_LIMIT + 500)).draft.length, DRAFT_LIMIT);
  });
});

describe('resuming after a refresh', () => {
  const known = (id: string): boolean => IDS.includes(id);

  it('restores an unfinished round with the clock paused, so a break is not counted as thinking', () => {
    const s = setDraft(begin('ai'), 'half an answer');
    const saved = JSON.parse(JSON.stringify(pause(s, T0 + 20_000)));
    const back = parseSession(saved, known);
    assert.ok(back);
    assert.equal(back?.draft, 'half an answer');
    assert.equal(back?.runningSince, null);
    assert.equal(Math.round(back?.spentSeconds ?? 0), 20);
    // Even a document saved mid-run comes back paused.
    const running = parseSession(JSON.parse(JSON.stringify(s)), known);
    assert.equal(running?.runningSince, null);
  });

  it('refuses anything odd instead of trusting it', () => {
    const good = JSON.parse(JSON.stringify(begin()));
    assert.equal(parseSession(null, known), null);
    assert.equal(parseSession({ ...good, mode: 'robot' }, known), null);
    assert.equal(parseSession({ ...good, index: 9 }, known), null);
    assert.equal(parseSession({ ...good, questionIds: ['q1', 'gone'] }, known), null);
    assert.equal(parseSession({ ...good, phase: 'dancing' }, known), null);
    assert.equal(parseSession({ ...good, items: [{ questionId: 'q1' }] }, known), null);
    assert.equal(parseSession({ ...good, finished: { id: 'x' } }, known), null);
    assert.ok(parseSession(good, known));
  });
});
