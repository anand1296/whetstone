import { use, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { loadAnswers } from '../../content/index.ts';
import { prefsStore, updatePrefs } from '../../state/prefs.ts';
import { useStore } from '../../state/useStore.ts';
import { type FrameworkId, type LanguageId, groupOf, optionsFor, pickVariant, variantLabel, variantsIn, type VariantGroup, type VariantId } from './frameworks.ts';
import { splitPrompt } from './prompt.ts';

/**
 * Copy buttons are emitted by the build-time renderer, so we handle them with
 * one delegated listener instead of hydrating a component per code block.
 */
export async function handleCopyClick(event: MouseEvent<HTMLDivElement>): Promise<void> {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('[data-copy-code]');
  const code = button?.closest('figure')?.querySelector('code');
  if (!button || !code) return;
  const text = code.textContent ?? '';
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    // Clipboard can be blocked (sandboxed frames, older browsers): select the code instead.
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(code);
    selection?.removeAllRanges();
    selection?.addRange(range);
    button.textContent = 'Selected, press Ctrl+C';
  }
  window.setTimeout(() => {
    button.textContent = 'Copy';
  }, 1800);
}

export function Html({ html, framework }: { html: string; framework?: VariantId | null }) {
  return (
    <div
      className={framework ? 'prose fw-scope' : 'prose'}
      data-fw-active={framework ?? undefined}
      onClick={(event) => void handleCopyClick(event)}
      // Safe: produced at build time by build/content/markdown.ts, which escapes raw HTML.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** React / Angular / Vue (or Node.js / Java / Go / Rust) toggle; only shown when the answer has more than one variant. */
function VariantSwitch({
  group,
  available,
  active,
  preferred,
}: {
  group: VariantGroup;
  available: VariantId[];
  active: VariantId;
  preferred: VariantId;
}) {
  const labelId = useId();
  return (
    <div className="fw-switch">
      <span className="fw-switch-label" id={labelId}>
        Show code in
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby={labelId}>
        {optionsFor(group)
          .filter((v) => available.includes(v.id))
          .map((v) => (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={active === v.id}
              onClick={() => updatePrefs(group === 'framework' ? { framework: v.id as FrameworkId } : { language: v.id as LanguageId })}
            >
              {v.label}
            </button>
          ))}
      </div>
      {preferred !== active ? (
        <span className="fw-switch-note" role="status">
          No {variantLabel(preferred)} version of this answer yet, showing {variantLabel(active)}.
        </span>
      ) : null}
    </div>
  );
}

/** The answer itself. When the reader just asked for it, focus moves here so keyboard and screen-reader users land on it. */
export function RevealedAnswer({ html, focus }: { html: string; focus: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: true });
  }, [focus]);
  const group = groupOf(html);
  const preferredFramework = useStore(prefsStore, (p) => p.framework);
  const preferredLanguage = useStore(prefsStore, (p) => p.language);
  const preferred: VariantId = group === 'language' ? preferredLanguage : preferredFramework;
  const available = group ? variantsIn(html, group) : [];
  const active = group ? pickVariant(available, preferred, group) : null;
  return (
    <div ref={ref} className="answer-reveal" role="group" aria-label="Answer" tabIndex={-1}>
      {group && available.length > 1 && active ? (
        <VariantSwitch group={group} available={available} active={active} preferred={preferred} />
      ) : null}
      <Html html={html} framework={active} />
    </div>
  );
}

/** The hint stays closed until asked for: an interviewer would not list what a strong answer covers. It opens by itself once the answer is revealed. */
function HintToggle({ html, revealed }: { html: string; revealed: boolean }) {
  const [asked, setAsked] = useState(false);
  const panelId = useId();
  const open = asked || revealed;
  return (
    <div className="hint">
      {revealed ? null : (
        <button
          type="button"
          className="btn btn-ghost hint-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setAsked((value) => !value)}
        >
          {open ? 'Hide the hint' : 'Need a nudge?'}
        </button>
      )}
      <div id={panelId} hidden={!open}>
        <Html html={html} />
      </div>
    </div>
  );
}

/**
 * Suspends until the section's answer chunk is loaded (React 19 `use`). The full question is always
 * shown; until `revealed`, `gate` (the "Reveal answer" panel) stands in for the answer.
 */
export function Answer({
  sectionId,
  questionId,
  revealed,
  gate,
  focusOnReveal = false,
}: {
  sectionId: string;
  questionId: string;
  revealed: boolean;
  gate: ReactNode;
  focusOnReveal?: boolean;
}) {
  const answers = use(loadAnswers(sectionId));
  const html = answers[questionId] ?? '<p>Answer not found.</p>';
  const { prompt, hint, rest } = splitPrompt(html);
  return (
    <>
      {prompt ? <Html html={prompt} /> : null}
      {hint ? <HintToggle html={hint} revealed={revealed} /> : null}
      {revealed ? rest ? <RevealedAnswer html={rest} focus={focusOnReveal} /> : null : gate}
    </>
  );
}

export function AnswerSkeleton() {
  return (
    <div className="answer-skeleton" aria-busy="true" aria-label="Loading answer">
      <span />
      <span />
      <span />
    </div>
  );
}
