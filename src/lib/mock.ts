/**
 * Mock interview logic: pure and framework-free, so it is easy to test.
 *
 * The tone is deliberately gentle. The "time limit" is a pace guide, never a cut-off: nothing
 * stops, locks or auto-advances when it passes. Scores are three friendly bands, not a grade.
 */
import type { Level, QuestionMeta, SectionMeta } from '../content/types.ts';

/** How many questions a mock interview asks. Enough to feel like a round, short enough to finish. */
export const MOCK_QUESTION_COUNT = 8;

/** Pace guide per level, in seconds. A senior system design answer needs more room than a junior one. */
export const LEVEL_PACE_SECONDS: Record<Level, number> = { junior: 120, senior: 180, lead: 240, principal: 300 };

/** Pace choices on the setup screen. `null` means "suggest a pace for each question by its level". */
export const PACE_CHOICES: readonly { seconds: number | null; label: string }[] = [
  { seconds: null, label: 'Suggested for each question' },
  { seconds: 120, label: '2 minutes' },
  { seconds: 180, label: '3 minutes' },
  { seconds: 300, label: '5 minutes' },
  { seconds: 600, label: '10 minutes' },
];

export function paceFor(level: Level, override: number | null): number {
  return override ?? LEVEL_PACE_SECONDS[level];
}

/** How the learner felt about an answer: three kind bands rather than a pass/fail. */
export type Feeling = 'revisit' | 'getting-there' | 'solid';

export const FEELING_SCORE: Record<Feeling, number> = { revisit: 0, 'getting-there': 50, solid: 100 };

export const FEELING_LABEL: Record<Feeling, string> = {
  revisit: 'Worth another look',
  'getting-there': 'Getting there',
  solid: 'Nailed it',
};

export function feelingOf(score: number): Feeling {
  if (score >= 75) return 'solid';
  if (score >= 35) return 'getting-there';
  return 'revisit';
}

/** Fisher-Yates with an injectable random source (tests pass a seeded one). */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/** Topics that carry the role and have at least one question. */
export function sectionsForRole(sections: readonly SectionMeta[], role: string): SectionMeta[] {
  return sections.filter((section) => section.facets.includes(role) && section.questions.length > 0);
}

/**
 * Picks questions for a mock interview. Random, but spread out: topics are shuffled and taken in
 * turn, one random question each, so a round of eight touches several areas instead of
 * landing on one big topic. Fewer questions than asked are returned when the role has fewer.
 */
export function pickQuestions(
  sections: readonly SectionMeta[],
  role: string,
  count: number = MOCK_QUESTION_COUNT,
  random: () => number = Math.random,
): QuestionMeta[] {
  const topics = shuffle(sectionsForRole(sections, role), random).map((section) => shuffle(section.questions, random));
  const picked: QuestionMeta[] = [];
  while (picked.length < count && topics.some((queue) => queue.length > 0)) {
    for (const queue of topics) {
      const next = queue.shift();
      if (next) picked.push(next);
      if (picked.length >= count) break;
    }
  }
  return picked;
}

/** A finished round, as stored in the progress document. */
export interface MockItem {
  questionId: string;
  /** The pace guide shown for this question, in seconds. */
  paceSeconds: number;
  /** Seconds actually spent thinking and answering. */
  usedSeconds: number;
  /** 0 to 100. */
  score: number;
}

export interface MockResult {
  id: string;
  role: string;
  /** 'self' = rated by the learner after seeing the model answer; 'ai' = written answer with feedback. */
  mode: 'self' | 'ai';
  startedAt: number;
  finishedAt: number;
  items: MockItem[];
  /** Last-write-wins clock, like the other synced records. */
  updatedAt: number;
}

export interface MockSummary {
  asked: number;
  solid: number;
  gettingThere: number;
  revisit: number;
  /** Average score, 0 to 100. */
  average: number;
  /** Total time, seconds. */
  seconds: number;
}

export function summarize(items: readonly MockItem[]): MockSummary {
  let solid = 0;
  let gettingThere = 0;
  let revisit = 0;
  let total = 0;
  let seconds = 0;
  for (const item of items) {
    total += item.score;
    seconds += item.usedSeconds;
    const feeling = feelingOf(item.score);
    if (feeling === 'solid') solid++;
    else if (feeling === 'getting-there') gettingThere++;
    else revisit++;
  }
  return { asked: items.length, solid, gettingThere, revisit, average: items.length === 0 ? 0 : Math.round(total / items.length), seconds };
}

/** An encouraging headline for the results screen. Always kind, and honest about the counts. */
export function headline(summary: MockSummary): string {
  if (summary.asked === 0) return 'Nothing to show yet';
  const ratio = summary.average / 100;
  if (ratio >= 0.8) return 'That was a strong round';
  if (ratio >= 0.55) return 'A solid round, with a few things to polish';
  if (ratio >= 0.3) return 'A good start, and you know where to look next';
  return 'Every round makes the next one easier';
}

/** "2:05" for 125. Never negative. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The gentle pace message: what the soft timer says, given time used against the guide. */
export function paceNote(usedSeconds: number, paceSeconds: number): string {
  const left = paceSeconds - usedSeconds;
  if (left > 30) return 'Take your time';
  if (left > 0) return 'Almost at your pace guide, wrap up when you are ready';
  if (left > -paceSeconds) return 'No rush, finish your thought';
  return 'Still thinking? That is fine. Reveal the answer whenever you like';
}

/** A fresh id for a mock result. */
export function newMockId(now: number, random: () => number = Math.random): string {
  return `mock-${now.toString(36)}-${Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** What the AI said about a written answer. Kind by design: strengths first, then next steps. */
export interface Feedback {
  /** 0 to 100. */
  score: number;
  summary: string;
  strengths: string[];
  improvements: string[];
}

/** Validates the server's feedback reply, so a malformed one is "no feedback" rather than a broken screen. */
export function parseFeedback(value: unknown): Feedback | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const list = (x: unknown): string[] =>
    Array.isArray(x) ? x.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, 4) : [];
  if (typeof v.score !== 'number' || !Number.isFinite(v.score) || typeof v.summary !== 'string' || v.summary.trim() === '') return null;
  return {
    score: Math.max(0, Math.min(100, Math.round(v.score))),
    summary: v.summary.trim(),
    strengths: list(v.strengths),
    improvements: list(v.improvements),
  };
}
