/**
 * What the mock interview screens call. Each action updates the session and, when a round ends,
 * saves its result into the (synced) progress document.
 */
import { api, ApiError } from '../platform/api.ts';
import { getContent } from '../content/index.ts';
import { MOCK_QUESTION_COUNT, parseFeedback, pickQuestions } from '../lib/mock.ts';
import {
  feedbackFailed,
  finish,
  mockSessionStore,
  pause,
  rate,
  receiveFeedback,
  resume,
  reveal,
  setDraft,
  skip,
  startSession,
  type MockSession,
} from './mockSession.ts';
import { progressActions } from './progressStore.ts';

const now = (): number => Date.now();

/** Applies a change; when it ends the round, saves the result once. */
function update(change: (session: MockSession) => MockSession): void {
  const before = mockSessionStore.getState();
  if (!before) return;
  const after = change(before);
  mockSessionStore.setState(() => after);
  if (after.finished && !before.finished && after.finished.items.length > 0) progressActions.recordMock(after.finished);
}

function currentLevel(session: MockSession) {
  const id = session.questionIds[session.index];
  return (id ? getContent().questionsById.get(id)?.level : undefined) ?? 'senior';
}

/** Asks the server for kind, specific feedback on the written answer. Failing is fine: self-rating always works. */
async function requestFeedback(sessionId: string, questionId: string, answer: string): Promise<void> {
  try {
    const raw = await api<unknown>('/me/mock/feedback', { method: 'POST', body: { questionId, answer }, timeoutMs: 60_000 });
    const feedback = parseFeedback(raw);
    // Ignore a late answer for a question the learner has already moved past.
    const current = mockSessionStore.getState();
    if (!current || current.id !== sessionId || current.questionIds[current.index] !== questionId) return;
    mockSessionStore.setState((s) =>
      s ? (feedback ? receiveFeedback(s, feedback) : feedbackFailed(s, 'Feedback was not available this time. Compare with the model answer and rate it yourself.')) : s,
    );
  } catch (error) {
    const current = mockSessionStore.getState();
    if (!current || current.id !== sessionId) return;
    const note =
      error instanceof ApiError && (error.code === 'daily_limit' || error.code === 'rate_limited')
        ? error.message
        : 'Feedback is not available right now. Compare with the model answer and rate it yourself.';
    mockSessionStore.setState((s) => (s ? feedbackFailed(s, note) : s));
  }
}

export const mockActions = {
  /** Picks a random round for the role and starts it. Returns false when the role has no questions. */
  start(role: string, mode: 'self' | 'ai', paceOverride: number | null, count: number = MOCK_QUESTION_COUNT): boolean {
    const picked = pickQuestions(getContent().sections, role, count);
    if (picked.length === 0) return false;
    mockSessionStore.setState(() => startSession({ role, mode, paceOverride, questionIds: picked.map((q) => q.id) }, now()));
    return true;
  },
  pause: () => update((s) => pause(s, now())),
  resume: () => update((s) => resume(s, now())),
  setDraft: (draft: string) => update((s) => setDraft(s, draft)),
  /** "Ready": shows the model answer and, in written mode, asks for feedback. */
  reveal(): void {
    update((s) => reveal(s, now()));
    const session = mockSessionStore.getState();
    const questionId = session?.questionIds[session.index];
    if (session && questionId && session.phase === 'review' && session.feedbackLoading) void requestFeedback(session.id, questionId, session.draft);
  },
  /** Tries the feedback request again (after a failure or a reload). */
  retryFeedback(): void {
    const session = mockSessionStore.getState();
    const questionId = session?.questionIds[session.index];
    if (!session || !questionId || session.phase !== 'review' || session.draft.trim() === '' || session.feedbackLoading) return;
    mockSessionStore.setState((s) => (s ? { ...s, feedbackLoading: true, feedbackNote: null } : s));
    void requestFeedback(session.id, questionId, session.draft);
  },
  rate: (score: number) => update((s) => rate(s, score, now(), currentLevel(s))),
  skip: () => update((s) => skip(s, now())),
  /** Wraps up now. Answered questions are kept; if there are none, nothing is saved. */
  end: () => update((s) => finish(s, now())),
  /** Leaves the results screen (or abandons a round) and goes back to setup. */
  close(): void {
    mockSessionStore.setState(() => null);
  },
};
