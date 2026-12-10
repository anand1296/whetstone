/**
 * A mock interview in progress.
 *
 * Kept on this device only (it is a few minutes of work, not progress worth syncing) and saved as it
 * changes, so a refresh or a closed tab resumes where you were. Only the finished result goes into
 * the synced progress document.
 *
 * The timer is a pace guide, not a deadline: the session stores how long you have spent and when the
 * clock last started, never a "time is up" moment. Pausing, hiding it or going over it changes nothing.
 */
import type { Level } from '../content/types.ts';
import { newMockId, paceFor, type Feedback, type MockItem, type MockResult } from '../lib/mock.ts';
import { createStore } from './createStore.ts';
import { readJson, removeKey, writeJson } from './persistence/local.ts';

export const SESSION_KEY = 'whetstone:mock-session:v1';
export const DRAFT_LIMIT = 4000;

export interface MockSession {
  id: string;
  role: string;
  mode: 'self' | 'ai';
  /** One pace for every question, or null to suggest one per question by its level. */
  paceOverride: number | null;
  startedAt: number;
  questionIds: string[];
  /** Index of the current question. */
  index: number;
  /** "answering": thinking it through. "review": the model answer (and feedback) are showing. */
  phase: 'answering' | 'review';
  /** Seconds already spent on the current question, not counting the running stretch. */
  spentSeconds: number;
  /** When the clock last started, or null while paused. */
  runningSince: number | null;
  /** Written answer (ai mode). */
  draft: string;
  /** Review phase: AI feedback, or null when there is none (self mode, still loading, or it failed). */
  feedback: Feedback | null;
  /** Review phase, ai mode: the feedback request is running. */
  feedbackLoading: boolean;
  /** Review phase, ai mode: a kind note about why feedback is missing. */
  feedbackNote: string | null;
  /** Results of the questions finished so far. */
  items: MockItem[];
  /** Set once the round is over: the saved result, shown on the results screen. */
  finished: MockResult | null;
}

export interface StartOptions {
  role: string;
  mode: 'self' | 'ai';
  paceOverride: number | null;
  questionIds: string[];
}

export function startSession(options: StartOptions, now: number, random: () => number = Math.random): MockSession {
  return {
    id: newMockId(now, random),
    role: options.role,
    mode: options.mode,
    paceOverride: options.paceOverride,
    startedAt: now,
    questionIds: options.questionIds,
    index: 0,
    phase: 'answering',
    spentSeconds: 0,
    runningSince: now,
    draft: '',
    feedback: null,
    feedbackLoading: false,
    feedbackNote: null,
    items: [],
    finished: null,
  };
}

/** Seconds spent on the current question as of `now`. */
export function spentAt(session: MockSession, now: number): number {
  const running = session.runningSince === null ? 0 : Math.max(0, (now - session.runningSince) / 1000);
  return session.spentSeconds + running;
}

export function pause(session: MockSession, now: number): MockSession {
  if (session.runningSince === null) return session;
  return { ...session, spentSeconds: spentAt(session, now), runningSince: null };
}

export function resume(session: MockSession, now: number): MockSession {
  if (session.runningSince !== null || session.phase !== 'answering') return session;
  return { ...session, runningSince: now };
}

export function setDraft(session: MockSession, draft: string): MockSession {
  return { ...session, draft: draft.slice(0, DRAFT_LIMIT) };
}

/** "I'm ready": stop the clock and show the model answer. */
export function reveal(session: MockSession, now: number): MockSession {
  if (session.phase !== 'answering') return session;
  const paused = pause(session, now);
  return { ...paused, phase: 'review', feedbackLoading: session.mode === 'ai' && session.draft.trim() !== '', feedback: null, feedbackNote: null };
}

export function receiveFeedback(session: MockSession, feedback: Feedback): MockSession {
  return session.phase === 'review' ? { ...session, feedback, feedbackLoading: false, feedbackNote: null } : session;
}

export function feedbackFailed(session: MockSession, note: string): MockSession {
  return session.phase === 'review' ? { ...session, feedback: null, feedbackLoading: false, feedbackNote: note } : session;
}

function nextQuestion(session: MockSession, items: MockItem[], now: number): MockSession {
  const index = session.index + 1;
  if (index >= session.questionIds.length) return finish({ ...session, items }, now);
  return { ...session, items, index, phase: 'answering', spentSeconds: 0, runningSince: now, draft: '', feedback: null, feedbackLoading: false, feedbackNote: null };
}

/** Records how this answer went (0 to 100) and moves on, or finishes after the last question. */
export function rate(session: MockSession, score: number, now: number, questionLevel: Level): MockSession {
  if (session.phase !== 'review') return session;
  const questionId = session.questionIds[session.index];
  if (!questionId) return session;
  const item: MockItem = {
    questionId,
    paceSeconds: paceFor(questionLevel, session.paceOverride),
    usedSeconds: Math.round(session.spentSeconds),
    score: Math.max(0, Math.min(100, Math.round(score))),
  };
  return nextQuestion(session, [...session.items, item], now);
}

/** Skips the current question without scoring it: no pressure, it simply is not counted. */
export function skip(session: MockSession, now: number): MockSession {
  return nextQuestion(session, session.items, now);
}

/** Ends the round here. Only the questions you answered count; with none, nothing is saved. */
export function finish(session: MockSession, now: number): MockSession {
  if (session.finished) return session;
  const result: MockResult = {
    id: session.id,
    role: session.role,
    mode: session.mode,
    startedAt: session.startedAt,
    finishedAt: now,
    items: session.items,
    updatedAt: now,
  };
  return { ...session, runningSince: null, finished: result };
}

/* ---------- Store and persistence ---------- */

export const mockSessionStore = createStore<MockSession | null>(null);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads a saved session back, dropping questions that no longer exist. Anything odd means "no session". */
export function parseSession(value: unknown, knownQuestion: (id: string) => boolean): MockSession | null {
  if (!isRecord(value)) return null;
  const { id, role, mode, paceOverride, startedAt, questionIds, index, phase, spentSeconds, draft } = value;
  if (typeof id !== 'string' || typeof role !== 'string' || (mode !== 'self' && mode !== 'ai')) return null;
  if (typeof startedAt !== 'number' || !Array.isArray(questionIds) || typeof index !== 'number') return null;
  const ids = questionIds.filter((q): q is string => typeof q === 'string');
  if (ids.length !== questionIds.length || !ids.every(knownQuestion) || ids.length === 0) return null;
  if (!Number.isInteger(index) || index < 0 || index >= ids.length) return null;
  if (phase !== 'answering' && phase !== 'review') return null;
  const items = Array.isArray(value.items) ? value.items.filter(isRecord) : [];
  const parsedItems: MockItem[] = [];
  for (const raw of items) {
    if (typeof raw.questionId !== 'string' || typeof raw.paceSeconds !== 'number' || typeof raw.usedSeconds !== 'number' || typeof raw.score !== 'number') return null;
    parsedItems.push({ questionId: raw.questionId, paceSeconds: raw.paceSeconds, usedSeconds: raw.usedSeconds, score: raw.score });
  }
  // A saved "finished" round is not resumable: it was already saved to progress.
  if (value.finished) return null;
  return {
    id,
    role,
    mode,
    paceOverride: typeof paceOverride === 'number' ? paceOverride : null,
    startedAt,
    questionIds: ids,
    index,
    phase,
    spentSeconds: typeof spentSeconds === 'number' && Number.isFinite(spentSeconds) && spentSeconds >= 0 ? spentSeconds : 0,
    // Coming back after a break must not count the break as thinking time: the clock restarts paused.
    runningSince: null,
    draft: typeof draft === 'string' ? draft.slice(0, DRAFT_LIMIT) : '',
    feedback: null,
    feedbackLoading: false,
    feedbackNote: null,
    items: parsedItems,
    finished: null,
  };
}

let booted = false;

/** Restores an unfinished round and keeps saving it. Call once at startup. */
export function initMockSession(knownQuestion: (id: string) => boolean): void {
  if (booted) return;
  booted = true;
  const saved = parseSession(readJson(SESSION_KEY), knownQuestion);
  if (saved) mockSessionStore.setState(() => saved);
  mockSessionStore.subscribe(() => {
    const session = mockSessionStore.getState();
    // A finished round lives on the results screen only; it is already in progress.
    if (session && !session.finished) writeJson(SESSION_KEY, session);
    else removeKey(SESSION_KEY);
  });
}
