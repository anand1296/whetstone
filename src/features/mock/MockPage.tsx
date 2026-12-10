import { Suspense, use, useEffect, useId, useMemo, useState } from 'react';
import { Icon } from '../../components/Icon.tsx';
import { ErrorBoundary, InlineText, LevelChip } from '../../components/primitives.tsx';
import { loadAnswers, useContent } from '../../content/index.ts';
import { ROLE_FACETS } from '../../content/facets.ts';
import type { QuestionMeta } from '../../content/types.ts';
import {
  clock,
  FEELING_LABEL,
  FEELING_SCORE,
  feelingOf,
  headline,
  MOCK_QUESTION_COUNT,
  PACE_CHOICES,
  paceFor,
  paceNote,
  sectionsForRole,
  summarize,
  type Feeling,
  type MockResult,
} from '../../lib/mock.ts';
import { plural } from '../../lib/format.ts';
import { useServer } from '../../platform/backend.ts';
import { mockActions } from '../../state/mockActions.ts';
import { DRAFT_LIMIT, mockSessionStore, spentAt, type MockSession } from '../../state/mockSession.ts';
import { mockList } from '../../state/progress.ts';
import { progressStore } from '../../state/progressStore.ts';
import { navigate } from '../../state/route.ts';
import { useStore } from '../../state/useStore.ts';
import { Html, RevealedAnswer } from '../section/Answer.tsx';
import { splitPrompt } from '../section/prompt.ts';
import { useActivePlan } from '../plans/usePlans.ts';

export function MockPage() {
  const session = useStore(mockSessionStore, (s) => s);
  if (!session) return <SetupScreen />;
  if (session.finished) return <ResultsScreen result={session.finished} />;
  return <RunScreen session={session} />;
}

/* ---------------------------------------------------------------- setup */

function SetupScreen() {
  const { sections } = useContent();
  const server = useServer();
  const { plan } = useActivePlan();
  const radioName = useId();

  // Roles that have something to ask. A role with no topics yet is simply not offered.
  const roles = useMemo(
    () =>
      ROLE_FACETS.map((facet) => ({ facet, count: sectionsForRole(sections, facet.id).reduce((n, s) => n + s.questions.length, 0) })).filter(
        (r) => r.count > 0,
      ),
    [sections],
  );
  const [role, setRole] = useState<string>(() => roles.find((r) => plan?.facets.includes(r.facet.id))?.facet.id ?? roles[0]?.facet.id ?? '');
  const [mode, setMode] = useState<'self' | 'ai'>('self');
  const [pace, setPace] = useState<number | null>(null);

  const aiReady = server.mode === 'server' && server.user !== null && server.mockAI;
  const aiReason = !aiReady
    ? server.mode !== 'server'
      ? 'Needs the online version of the app.'
      : server.user === null
        ? 'Sign in to get written feedback.'
        : 'Written feedback is not switched on for this app yet.'
    : '';
  const effectiveMode = aiReady ? mode : 'self';
  const asked = Math.min(MOCK_QUESTION_COUNT, roles.find((r) => r.facet.id === role)?.count ?? 0);

  const history = useStore(progressStore, (s) => s.mocks);
  const past = useMemo(() => mockList({ mocks: history }), [history]);

  return (
    <article className="page mock-page">
      <header className="page-header">
        <p className="eyebrow">Mock interview</p>
        <h1>Practice a friendly mock interview</h1>
        <p className="lede">
          Pick a role and we will draw {MOCK_QUESTION_COUNT} random questions for you. There are no hard limits here: the timer is only a pace guide, so you can
          pause it, hide it or ignore it. Take your time, this is practice.
        </p>
      </header>

      {roles.length === 0 ? (
        <div className="empty">
          <p>There are no questions to practise with yet.</p>
        </div>
      ) : (
        <form
          className="mock-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (role) mockActions.start(role, effectiveMode, pace);
          }}
        >
          <fieldset className="mock-fieldset">
            <legend>Which role are you preparing for?</legend>
            <div className="mock-roles">
              {roles.map(({ facet, count }) => (
                <label key={facet.id} className="mock-choice" data-checked={role === facet.id}>
                  <input type="radio" name={`${radioName}-role`} checked={role === facet.id} onChange={() => setRole(facet.id)} />
                  <span className="mock-choice-title">{facet.label}</span>
                  <span className="mock-choice-note">{plural(count, 'question')}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="mock-fieldset">
            <legend>How would you like to answer?</legend>
            <div className="mock-modes">
              <label className="mock-choice" data-checked={effectiveMode === 'self'}>
                <input type="radio" name={`${radioName}-mode`} checked={effectiveMode === 'self'} onChange={() => setMode('self')} />
                <span className="mock-choice-title">Say it out loud</span>
                <span className="mock-choice-note">Talk it through, then see the model answer and tell us how it felt.</span>
              </label>
              <label className="mock-choice" data-checked={effectiveMode === 'ai'} data-disabled={!aiReady}>
                <input type="radio" name={`${radioName}-mode`} checked={effectiveMode === 'ai'} disabled={!aiReady} onChange={() => setMode('ai')} />
                <span className="mock-choice-title">Write it down</span>
                <span className="mock-choice-note">{aiReady ? 'Type your answer and get kind, specific feedback.' : aiReason}</span>
              </label>
            </div>
          </fieldset>

          <div className="mock-pace">
            <label htmlFor={`${radioName}-pace`}>Pace guide</label>
            <select
              id={`${radioName}-pace`}
              value={pace === null ? '' : String(pace)}
              onChange={(event) => setPace(event.target.value === '' ? null : Number(event.target.value))}
            >
              {PACE_CHOICES.map((choice) => (
                <option key={choice.label} value={choice.seconds === null ? '' : String(choice.seconds)}>
                  {choice.label}
                </option>
              ))}
            </select>
            <p className="mock-hint">A gentle guide for each question. Nothing happens when it passes.</p>
          </div>

          <div className="button-row">
            <button type="submit" className="btn btn-primary" disabled={!role || asked === 0}>
              <Icon name="arrowRight" size={16} /> Start with {plural(asked, 'question')}
            </button>
          </div>
        </form>
      )}

      {past.length > 0 ? (
        <section className="mock-history" aria-labelledby="mock-history-heading">
          <h2 id="mock-history-heading" className="section-heading">
            Your earlier rounds
          </h2>
          <ul className="mock-history-list">
            {past.slice(0, 8).map((result) => {
              const s = summarize(result.items);
              const label = ROLE_FACETS.find((f) => f.id === result.role)?.label ?? result.role;
              return (
                <li key={result.id}>
                  <span className="mock-history-role">{label}</span>
                  <span>
                    Felt solid on {s.solid} of {s.asked}
                  </span>
                  <span className="mock-history-when">{new Date(result.finishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                </li>
              );
            })}
          </ul>
          {past.length > 1 ? <Trend results={past} /> : null}
        </section>
      ) : null}
    </article>
  );
}

/** One gentle sentence about how rounds are going over time. */
function Trend({ results }: { results: MockResult[] }) {
  const averages = results.map((r) => summarize(r.items).average);
  const latest = averages[0] ?? 0;
  const before = averages.slice(1);
  const typical = Math.round(before.reduce((a, b) => a + b, 0) / before.length);
  const text =
    latest > typical + 5
      ? 'Your latest round went better than your usual. Nice progress.'
      : latest < typical - 5
        ? 'The latest round was a tougher one. That happens, and it is good practice.'
        : 'You are staying steady. Keep going, it adds up.';
  return <p className="mock-hint">{text}</p>;
}

/* ---------------------------------------------------------------- running */

/** The question text, shown without the hint and without the answer. */
function Prompt({ question }: { question: QuestionMeta }) {
  const answers = use(loadAnswers(question.sectionId));
  const { prompt } = splitPrompt(answers[question.id] ?? '');
  return prompt ? <Html html={prompt} /> : <p className="mock-fallback-prompt"><InlineText text={question.title} /></p>;
}

function ModelAnswer({ question }: { question: QuestionMeta }) {
  const answers = use(loadAnswers(question.sectionId));
  const { rest } = splitPrompt(answers[question.id] ?? '');
  return rest ? <RevealedAnswer html={rest} focus /> : null;
}

/** Re-renders every second while the clock is running; a paused clock does not tick. */
function useSpent(session: MockSession): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (session.runningSince === null) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session.runningSince, session.index]);
  return spentAt(session, now);
}

function SoftTimer({ session, paceSeconds }: { session: MockSession; paceSeconds: number }) {
  const spent = useSpent(session);
  const [hidden, setHidden] = useState(false);
  const paused = session.runningSince === null && session.phase === 'answering';
  const note = paused ? 'Paused. Take as long as you like' : paceNote(spent, paceSeconds);
  // Announce the encouraging note to screen readers when it changes, never the ticking clock.
  const fill = Math.min(1, spent / paceSeconds);

  return (
    <div className="mock-timer" data-paused={paused} data-over={spent > paceSeconds}>
      <div className="mock-timer-row">
        {hidden ? (
          <span className="mock-timer-hidden">Timer hidden</span>
        ) : (
          <span className="mock-timer-clock" aria-hidden="true">
            <Icon name="clock" size={16} /> {clock(spent)} <span className="mock-timer-guide">of about {clock(paceSeconds)}</span>
          </span>
        )}
        <span className="mock-timer-actions">
          {session.phase === 'answering' ? (
            <button type="button" className="btn btn-quiet" onClick={() => (paused ? mockActions.resume() : mockActions.pause())}>
              {paused ? 'Resume' : 'Pause'}
            </button>
          ) : null}
          <button type="button" className="btn btn-quiet" aria-pressed={hidden} onClick={() => setHidden((h) => !h)}>
            {hidden ? 'Show timer' : 'Hide timer'}
          </button>
        </span>
      </div>
      {hidden ? null : (
        <div className="mock-timer-bar" aria-hidden="true">
          <span style={{ width: `${Math.round(fill * 100)}%` }} />
        </div>
      )}
      {session.phase === 'answering' ? <p className="mock-timer-note">{hidden ? 'Take your time' : note}</p> : null}
      <p className="sr-only" role="status">
        {session.phase === 'answering' ? note : ''}
      </p>
    </div>
  );
}

function RunScreen({ session }: { session: MockSession }) {
  const { questionsById } = useContent();
  const questionId = session.questionIds[session.index];
  const question = questionId ? questionsById.get(questionId) : undefined;
  const total = session.questionIds.length;
  const last = session.index === total - 1;
  const roleLabel = ROLE_FACETS.find((f) => f.id === session.role)?.label ?? session.role;

  // If a question vanished (content changed under a resumed round), just move along.
  useEffect(() => {
    if (!question) mockActions.skip();
  }, [question]);
  if (!question) return null;

  const paceSeconds = paceFor(question.level, session.paceOverride);
  const answered = session.items.length;

  return (
    <article className="page mock-page mock-run">
      <header className="mock-run-head">
        <p className="eyebrow">
          Mock interview · {roleLabel}
        </p>
        <p className="mock-progress" aria-label={`Question ${session.index + 1} of ${total}`}>
          Question {session.index + 1} of {total}
        </p>
        <ol className="mock-dots" aria-hidden="true">
          {session.questionIds.map((id, i) => (
            <li key={id} data-state={i < session.index ? 'done' : i === session.index ? 'now' : 'next'} />
          ))}
        </ol>
      </header>

      <SoftTimer session={session} paceSeconds={paceSeconds} />

      <section className="mock-question" aria-label="The question">
        <p className="mock-question-meta">
          <LevelChip level={question.level} />
        </p>
        <ErrorBoundary>
          <Suspense fallback={<p className="mock-loading">Getting your question ready…</p>}>
            <Prompt question={question} />
          </Suspense>
        </ErrorBoundary>
      </section>

      {session.phase === 'answering' ? <AnsweringPanel session={session} last={last} /> : <ReviewPanel session={session} question={question} last={last} />}

      <footer className="mock-run-foot">
        <button type="button" className="btn btn-quiet" onClick={() => mockActions.end()}>
          {answered > 0 ? 'Wrap up here' : 'End the interview'}
        </button>
        <span className="mock-hint">You can stop whenever you like. Anything you answered is kept.</span>
      </footer>
    </article>
  );
}

function AnsweringPanel({ session, last }: { session: MockSession; last: boolean }) {
  const id = useId();
  if (session.mode === 'ai') {
    return (
      <section className="mock-answer" aria-label="Your answer">
        <label htmlFor={`${id}-draft`}>Write your answer the way you would say it in the room</label>
        <textarea
          id={`${id}-draft`}
          rows={8}
          value={session.draft}
          maxLength={DRAFT_LIMIT}
          placeholder="Start wherever feels natural: what is the problem, how would you approach it, what would you watch out for?"
          onChange={(event) => mockActions.setDraft(event.target.value)}
        />
        <p className="mock-hint">
          {session.draft.length} / {DRAFT_LIMIT}. Rough notes are fine.
        </p>
        <div className="button-row">
          <button type="button" className="btn btn-primary" onClick={() => mockActions.reveal()}>
            <Icon name="eye" size={16} /> {session.draft.trim() === '' ? 'Show me the answer' : 'Share my answer'}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => mockActions.skip()}>
            {last ? 'Skip and finish' : 'Skip this one'} <Icon name="arrowRight" size={16} />
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="mock-answer" aria-label="Your answer">
      <p className="mock-say">
        Say your answer out loud, as you would in the room. Clarify the problem, explain how you would think about it, and mention the trade-offs. It does not have to
        be perfect.
      </p>
      <div className="button-row">
        <button type="button" className="btn btn-primary" onClick={() => mockActions.reveal()}>
          <Icon name="eye" size={16} /> I am ready, show the answer
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => mockActions.skip()}>
          {last ? 'Skip and finish' : 'Skip this one'} <Icon name="arrowRight" size={16} />
        </button>
      </div>
    </section>
  );
}

const FEELINGS: readonly Feeling[] = ['revisit', 'getting-there', 'solid'];
const FEELING_HELP: Record<Feeling, string> = {
  revisit: 'There is more to pick up here, and that is fine',
  'getting-there': 'Some of it was there',
  solid: 'You could say this in the room',
};

function ReviewPanel({ session, question, last }: { session: MockSession; question: QuestionMeta; last: boolean }) {
  const suggested = session.feedback ? feelingOf(session.feedback.score) : null;
  return (
    <section className="mock-review" aria-label="The answer and how it went">
      {session.mode === 'ai' ? <FeedbackCard session={session} /> : null}

      <ErrorBoundary>
        <Suspense fallback={<p className="mock-loading">Loading the answer…</p>}>
          <ModelAnswer question={question} />
        </Suspense>
      </ErrorBoundary>

      <div className="mock-rate">
        <p className="mock-rate-title">How did that feel?</p>
        <div className="mock-rate-row" role="group" aria-label="How did that feel?">
          {FEELINGS.map((feeling) => (
            <button
              key={feeling}
              type="button"
              className={feeling === 'solid' ? 'btn btn-primary mock-rate-btn' : 'btn mock-rate-btn'}
              title={FEELING_HELP[feeling]}
              data-suggested={suggested === feeling}
              onClick={() => mockActions.rate(feeling === suggested && session.feedback ? session.feedback.score : FEELING_SCORE[feeling])}
            >
              <span>{FEELING_LABEL[feeling]}</span>
              {suggested === feeling ? <span className="mock-suggested">suggested</span> : null}
            </button>
          ))}
        </div>
        <p className="mock-hint">{last ? 'Choosing one finishes the round and shows how it went.' : 'Choosing one moves you to the next question.'}</p>
      </div>
    </section>
  );
}

function FeedbackCard({ session }: { session: MockSession }) {
  if (session.feedbackLoading) {
    return (
      <div className="mock-feedback" aria-busy="true">
        <p className="mock-feedback-title">Reading your answer…</p>
        <p className="mock-hint">This takes a few seconds. The model answer is below while you wait.</p>
      </div>
    );
  }
  if (session.feedback) {
    const f = session.feedback;
    return (
      <div className="mock-feedback" role="region" aria-label="Feedback on your answer">
        <p className="mock-feedback-title">{FEELING_LABEL[feelingOf(f.score)]}</p>
        <p>{f.summary}</p>
        {f.strengths.length > 0 ? (
          <>
            <p className="mock-feedback-label">What worked</p>
            <ul>
              {f.strengths.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </>
        ) : null}
        {f.improvements.length > 0 ? (
          <>
            <p className="mock-feedback-label">Something to try next time</p>
            <ul>
              {f.improvements.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    );
  }
  if (session.draft.trim() === '') return null;
  return (
    <div className="mock-feedback">
      <p>{session.feedbackNote ?? 'Feedback is not ready yet.'}</p>
      <button type="button" className="btn" onClick={() => mockActions.retryFeedback()}>
        Try again
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- results */

function ResultsScreen({ result }: { result: MockResult }) {
  const { questionsById, sectionsById } = useContent();
  const summary = summarize(result.items);
  const roleLabel = ROLE_FACETS.find((f) => f.id === result.role)?.label ?? result.role;
  const minutes = Math.max(1, Math.round(summary.seconds / 60));

  if (result.items.length === 0) {
    return (
      <article className="page mock-page">
        <header className="page-header">
          <p className="eyebrow">Mock interview · {roleLabel}</p>
          <h1>No worries, nothing was saved</h1>
          <p className="lede">You did not answer any questions this time, so there is nothing to show. Come back whenever you feel like it.</p>
        </header>
        <div className="button-row">
          <button type="button" className="btn btn-primary" onClick={() => mockActions.close()}>
            Back to start
          </button>
        </div>
      </article>
    );
  }

  const revisit = result.items.filter((item) => feelingOf(item.score) === 'revisit');
  return (
    <article className="page mock-page mock-results">
      <header className="page-header">
        <p className="eyebrow">Mock interview · {roleLabel}</p>
        <h1>{headline(summary)}</h1>
        <p className="lede">
          You worked through {plural(summary.asked, 'question')} in about {plural(minutes, 'minute')}. Every round you do makes the next one feel easier.
        </p>
      </header>

      <ul className="mock-tally" aria-label="How the round went">
        <li data-feeling="solid">
          <strong>{summary.solid}</strong> {FEELING_LABEL.solid}
        </li>
        <li data-feeling="getting-there">
          <strong>{summary.gettingThere}</strong> {FEELING_LABEL['getting-there']}
        </li>
        <li data-feeling="revisit">
          <strong>{summary.revisit}</strong> {FEELING_LABEL.revisit}
        </li>
      </ul>

      <section aria-labelledby="mock-review-heading">
        <h2 id="mock-review-heading" className="section-heading">
          Question by question
        </h2>
        <ol className="mock-items">
          {result.items.map((item) => {
            const question = questionsById.get(item.questionId);
            const feeling = feelingOf(item.score);
            return (
              <li key={item.questionId} data-feeling={feeling}>
                <span className="mock-item-feeling">{FEELING_LABEL[feeling]}</span>
                {question ? (
                  <button
                    type="button"
                    className="link-btn mock-item-title"
                    onClick={() => navigate({ name: 'section', sectionId: question.sectionId, questionId: question.id })}
                  >
                    <InlineText text={question.title} />
                  </button>
                ) : (
                  <span className="mock-item-title">A question that has since been removed</span>
                )}
                <span className="mock-item-meta">
                  {question ? `${sectionsById.get(question.sectionId)?.title ?? ''} · ` : ''}
                  {clock(item.usedSeconds)}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      {revisit.length > 0 ? (
        <p className="mock-hint">
          The ones marked "{FEELING_LABEL.revisit}" are good picks for your next study session. Open any title above to read its full answer.
        </p>
      ) : (
        <p className="mock-hint">Nothing needs a second look from this round. Lovely.</p>
      )}

      <div className="button-row">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            mockActions.close();
            mockActions.start(result.role, result.mode, null);
          }}
        >
          <Icon name="refresh" size={16} /> Another round
        </button>
        <button type="button" className="btn" onClick={() => mockActions.close()}>
          Back to start
        </button>
      </div>
    </article>
  );
}
