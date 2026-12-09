---
id: testing-quality
title: Testing & Quality
description: A testing strategy you can defend, Testing Library done right, network mocking with MSW, flaky E2E and CI speed, visual and accessibility testing, and testing async hooks.
facets: frontend, testing
---

## Design a frontend testing strategy for a large product
<!--
id: frontend-testing-strategy
level: lead
tags: testing strategy, testing trophy, unit tests, integration tests, e2e
minutes: 15
-->

> [!PROMPT]
> You join a product with 200 slow Cypress tests, almost no unit tests and frequent regressions. Design a testing strategy for a large frontend and a plan to get there.

> [!HINT]
> - The test pyramid (or trophy) for your stack: static checks, unit, component, integration, E2E, visual, accessibility.
> - What each layer should and shouldn't test, test data and mocking policy, and CI speed budgets.
> - How you handle flaky tests, ownership, and measuring whether the strategy works.

> [!TLDR]
> Optimize for **confidence per minute of CI and per hour of maintenance**. Static checks (TypeScript, ESLint) catch a whole class of bugs for free. Most behavior tests should be **integration-level component tests** (render a feature with real children, mock only the network) because they test what users do and survive refactors. Keep unit tests for pure logic with many edge cases. Keep a **thin** layer of E2E tests for critical journeys against a real deployed stack. Add visual and accessibility checks where regressions are likely, and measure flakiness as a first-class metric.

### The shape

```text
          ▲  E2E (Playwright/Cypress)  ~5–10% : login, checkout, core CRUD journeys, smoke on deploy
          │  Integration/component     ~50–60%: features with real children, MSW for network
          │  Unit                      ~20–30%: reducers, parsers, formatters, utils, hooks with logic
          │  Static                    always : TS strict, ESLint (incl. jsx-a11y, hooks), type tests
```

This is the "testing trophy": the widest band is integration, because it gives the most confidence per test.

### What to test where

| Concern | Best layer |
| --- | --- |
| Date/currency formatting edge cases | Unit (table-driven) |
| Form validation and error messages | Component/integration |
| "Saving shows a toast and updates the list" | Integration with MSW |
| Auth redirect, payments, cross-page flows | E2E |
| Design system component visuals | Visual regression (Storybook + Chromatic/Playwright screenshots) |
| a11y violations | axe in component tests + Storybook + E2E on key pages |
| Contract with backend | Typed client from schema + contract tests (Pact) or schema validation in tests |

### Principles you can state

- Test **behavior**, not implementation: no assertions on internal state or which hook was called.
- Each test should fail for one reason, with a message that points at the cause.
- Mock at the **network boundary**, not module internals, so refactors don't break tests.
- **Flaky tests are bugs**: quarantine automatically, track, fix or delete within a time limit.
- Coverage is a smell detector, not a goal; 100% coverage of trivial code buys nothing.

> [!PRINCIPAL]
> At org scale, the strategy is also about economics: parallelize and shard, run only tests affected by a change (Nx/Turborepo affected graphs), cache results, keep E2E against ephemeral preview environments, and publish CI duration and flake rate per team. Platform teams own the harness; product teams own their tests.

### References

- [Kent C. Dodds: The testing trophy](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications)
- [Martin Fowler: The practical test pyramid](https://martinfowler.com/articles/practical-test-pyramid.html)
- [Google Testing Blog: Just say no to more end-to-end tests](https://testing.googleblog.com/2015/04/just-say-no-to-more-end-to-end-tests.html)

## Testing Library principles: queries, `user-event`, async utilities, and what not to test
<!--
id: testing-library-principles
level: senior
tags: testing library, user-event, queries, async, jest, vitest
minutes: 15
-->

> [!PROMPT]
> A test breaks every time someone changes a class name, and another passes while the button is actually unreachable by keyboard. Rewrite your approach using Testing Library principles.

> [!HINT]
> - Query priority (`getByRole` with name first) and why `getByTestId` is the last resort.
> - `user-event` versus `fireEvent`, `findBy` and `waitFor`, and avoiding `act()` warnings properly.
> - What not to test (implementation details, third-party internals) with an example of a good test.

> [!TLDR]
> Query the DOM the way users and assistive tech do: `getByRole` with an accessible name first, then label/text, and `getByTestId` only as a last resort. Interact with `userEvent` (realistic event sequences) rather than `fireEvent`. Wait for async UI with `findBy*` or `waitFor` (never arbitrary sleeps). Assert visible outcomes. If a component is hard to query by role, that's often an accessibility bug.

:::react
### A good test

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../test/server';

test('adds a todo and shows it in the list', async () => {
  const user = userEvent.setup();
  server.use(http.post('/api/todos', () => HttpResponse.json({ id: '1', text: 'Write tests', done: false }, { status: 201 })));

  render(<TodoApp />, { wrapper: AppProviders });

  await user.type(screen.getByRole('textbox', { name: /new todo/i }), 'Write tests');
  await user.click(screen.getByRole('button', { name: /add/i }));

  expect(await screen.findByRole('listitem', { name: /write tests/i })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /new todo/i })).toHaveValue('');
});
```
:::

:::angular
### A good test (Angular)

Testing Library has an Angular flavor with the same philosophy and queries. `render` accepts the component, its providers and its inputs; the user-event API and the query priority are identical.

```ts
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../test/server';

test('adds a todo and shows it in the list', async () => {
  const user = userEvent.setup();
  server.use(http.post('/api/todos', () => HttpResponse.json({ id: '1', text: 'Write tests', done: false }, { status: 201 })));

  await render(TodoApp, { providers: [provideHttpClient(), ...appTestProviders] });

  await user.type(screen.getByRole('textbox', { name: /new todo/i }), 'Write tests');
  await user.click(screen.getByRole('button', { name: /add/i }));

  expect(await screen.findByRole('listitem', { name: /write tests/i })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /new todo/i })).toHaveValue('');
});
```

Angular specifics:

- The test runner's change detection is automatic with the Testing Library wrapper (`await render(...)` and the async queries flush it). With raw `TestBed`, call `fixture.detectChanges()` or `await fixture.whenStable()`; prefer the Testing Library queries over `fixture.debugElement.query(By.css(...))`.
- Replace `HttpClient` calls with `provideHttpClientTesting()` and `HttpTestingController`, or intercept at the network level with MSW as above (the realistic option).
- Pass inputs through `render(Component, { inputs: { id: '1' } })`, and spy on outputs with `on: { saved: jest.fn() }`, so you test the public contract.
- `fakeAsync` and `tick` control time for debounced code; with zoneless apps use the test runner's fake timers.
- Query priority, `findBy*` versus `queryBy*`, and "what not to test" are exactly as in the React version.
:::

:::vue
### A good test (Vue)

Vue Testing Library keeps the same queries and philosophy on top of Vue Test Utils. Rendering takes the component plus global plugins; user-event and the query priority are identical.

```ts
import { render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createTestingPinia } from '@pinia/testing';
import { server } from '../test/server';

test('adds a todo and shows it in the list', async () => {
  const user = userEvent.setup();
  server.use(http.post('/api/todos', () => HttpResponse.json({ id: '1', text: 'Write tests', done: false }, { status: 201 })));

  render(TodoApp, { global: { plugins: [createTestingPinia({ stubActions: false }), router] } });

  await user.type(screen.getByRole('textbox', { name: /new todo/i }), 'Write tests');
  await user.click(screen.getByRole('button', { name: /add/i }));

  expect(await screen.findByRole('listitem', { name: /write tests/i })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /new todo/i })).toHaveValue('');
});
```

Vue specifics:

- DOM updates are batched: after a state change, `await nextTick()` (or just use the `findBy*` queries) before asserting. Testing Library's async queries do this for you.
- Pass props with `render(Component, { props: { id: '1' } })`, and assert on emitted events through the rendered DOM or the `emitted()` helper from Vue Test Utils when the event is the contract.
- Provide plugins (router, Pinia, i18n) through `global.plugins`; stub heavy children with `global.stubs`.
- Use Vitest fake timers for debounced behavior.
- Query priority, `findBy*` versus `queryBy*`, and "what not to test" are exactly as in the React version. Do not assert on component instance internals (`wrapper.vm`); Vue Test Utils makes that easy, which is the Vue version of testing implementation details.
:::

### Query priority

1. `getByRole(role, { name })`: buttons, links, headings, textboxes, checkboxes, dialogs...
2. `getByLabelText`: form fields.
3. `getByPlaceholderText`, `getByText`, `getByDisplayValue`.
4. `getByAltText`, `getByTitle`.
5. `getByTestId`: escape hatch for non-semantic things (canvas, charts).

`getBy*` throws if missing (use for "should exist"), `queryBy*` returns null (use for "should not exist"), `findBy*` waits (use for async appearance).

### Async rules

- `await user.click(...)`: user-event APIs are async.
- `await screen.findByText('Saved')` instead of `waitFor(() => expect(getByText('Saved')))` when waiting for appearance.
- `waitFor` for assertions that become true later; keep side effects out of the callback (it runs many times).
- "Not wrapped in act(...)" warnings mean a state update happened after your test stopped waiting: await the UI change that causes it.

### What not to test

- Implementation details: state variable names, internal function calls, CSS classes (unless it's the visible contract).
- Third-party library internals.
- Snapshot tests of large component trees (they get rubber-stamped). Small, intentional inline snapshots of serialized data are fine.

### References

- [Testing Library: Which query should I use?](https://testing-library.com/docs/queries/about/#priority)
- [Testing Library: user-event](https://testing-library.com/docs/user-event/intro)
- [Kent C. Dodds: Common mistakes with React Testing Library](https://kentcdodds.com/blog/common-mistakes-with-react-testing-library)

## Mock the network, not the fetch function: MSW across unit tests, Storybook and development
<!--
id: msw-network-mocking
level: senior
tags: msw, mocking, network, storybook, testing
minutes: 12
-->

> [!PROMPT]
> Your tests mock `fetch` with `jest.fn()`, so they pass even when the URL, method or payload is wrong. Introduce MSW and design a mocking setup shared by unit tests, Storybook and local development.

> [!HINT]
> - How MSW intercepts requests in Node and in the browser, and handlers versus per-test overrides.
> - Testing loading, error, and slow-network states; asserting what was sent.
> - Keeping mocks honest (typed handlers, contract tests against the real API).

> [!TLDR]
> Mock Service Worker intercepts requests at the network layer (a service worker in the browser, request interception in Node), so your app code runs unchanged: the real fetch client, headers, retries and error handling all execute. Define handlers once and reuse them in tests, Storybook and local development. Override per test for error and edge cases (500, 422, slow responses, empty lists).

### Setup

```ts
// test/handlers.ts
import { http, HttpResponse, delay } from 'msw';

export const handlers = [
  http.get('/api/projects', () => HttpResponse.json([{ id: 'p1', name: 'Atlas' }])),
  http.post('/api/projects', async ({ request }) => {
    const body = await request.json();
    if (typeof body !== 'object' || body === null || !('name' in body)) {
      return HttpResponse.json({ fieldErrors: { name: 'Required' } }, { status: 422 });
    }
    await delay(150);
    return HttpResponse.json({ id: 'p2', name: String(body.name) }, { status: 201 });
  }),
];

// test/server.ts
import { setupServer } from 'msw/node';
export const server = setupServer(...handlers);

// test/setup.ts
beforeAll(() => server.listen({ onUnhandledRequest: 'error' })); // unknown requests fail the test
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
```

### Per-test overrides

```ts
test('shows a retry button when projects fail to load', async () => {
  server.use(http.get('/api/projects', () => new HttpResponse(null, { status: 500 })));
  render(<Projects />, { wrapper: AppProviders });
  expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
});
```

### Why not `jest.mock('../api')`?

Module mocks couple tests to file structure and skip real code (serialization, error mapping, React Query behavior). They also let tests pass while the real request is wrong. Network-level mocks test the integration you actually ship.

### Keep mocks honest

Generate handlers or fixtures from the API schema (OpenAPI → MSW via tools like `msw-auto-mock`/Orval), or validate fixtures against the same zod schemas used in the app, so mocks don't drift from reality.

### References

- [MSW documentation](https://mswjs.io/docs/)
- [Storybook: MSW addon](https://github.com/mswjs/msw-storybook-addon)

## Eliminate flaky E2E tests and cut CI time (a war story you can tell)
<!--
id: flaky-e2e-ci-speed
level: lead
tags: e2e, cypress, playwright, flaky tests, ci, parallelization
minutes: 18
-->

> [!PROMPT]
> Your E2E suite takes 60 minutes and fails randomly about 15% of the time, so engineers re-run until green. You have a quarter to fix it. Tell the story as an interview answer.

> [!HINT]
> - How you measured first (flake rate per test, slowest tests, causes).
> - The fixes by cause: timing, shared state, environment, selectors; sharding, caching and test pruning.
> - The result in numbers, and how you stopped it from getting worse again.

> [!TLDR]
> Flakiness comes from **timing assumptions** (fixed waits, racing the UI), **shared state** (tests depending on data from other tests or environments), **non-determinism** (time, randomness, animations, third parties), and **infrastructure** (slow/oversubscribed CI). Fix with web-first assertions that retry, per-test isolated data via API seeding, network control for third parties, deterministic clocks, and disabled animations. Cut CI time with parallel sharding balanced by historical duration, running only affected specs, caching installs/builds, and moving coverage down to faster integration tests.

### A story structure (adapt to your own numbers)

> "Our Cypress suite took ~60 minutes and failed intermittently about one run in five, so engineers re-ran it and stopped trusting it. I measured per-spec duration and failure rates from CI artifacts, which showed that a handful of specs caused most flakes and most time. We replaced fixed `cy.wait(5000)`s with assertions on UI state and intercepted network calls, seeded data per test through the API instead of the UI, stubbed third-party widgets, and disabled animations in test builds. Then we split the suite across parallel machines balanced by historical timing and moved form-validation coverage into component tests. CI went from ~60 to ~20 minutes, flake re-runs dropped sharply, and merge throughput went up."

Name the measurement, the root causes, the fixes, the result, and what you'd do next. That's a STAR answer with engineering depth.

### Fixes by cause

| Cause | Fix |
| --- | --- |
| `sleep`/fixed waits | Web-first assertions (`expect(locator).toBeVisible()`), wait on network aliases/responses |
| Test order dependence | Each test creates its own data (API/DB seed) and cleans up; random order locally to catch it |
| Shared environments | Ephemeral preview environments or unique tenants/users per run |
| Third-party scripts | Block or stub (`page.route`, `cy.intercept`) |
| Animations/transitions | Disable via CSS in test mode; `prefers-reduced-motion` emulation |
| Time | Fixed clock (`page.clock`, `cy.clock`) |
| Selectors breaking | Role/label-based locators; `data-testid` for the rest |
| Retries hiding bugs | Allow 1 retry but **report** retried passes as flaky and track them |

### Speed levers

1. **Parallelize**: shard across N runners; balance by recorded durations, not file count.
2. **Run less**: affected-only on PRs (by changed packages/routes), full suite on main/nightly.
3. **Faster setup**: log in once via API and reuse storage state; seed via API not UI.
4. **Push coverage down**: validation, empty states and edge cases belong in component tests.
5. **Cache**: dependency install, build artifacts, browser binaries.
6. **Fail fast**: run smoke specs first; cancel superseded CI runs on new pushes.

### Playwright examples

```ts
test.use({ storageState: 'playwright/.auth/admin.json' }); // reuse login

test('archives a project', async ({ page, request }) => {
  const project = await (await request.post('/api/test/projects', { data: { name: `e2e-${test.info().testId}` } })).json();
  await page.goto(`/projects/${project.id}`);
  await page.getByRole('button', { name: 'Archive' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive project' }).click();
  await expect(page.getByRole('status')).toHaveText(/archived/i); // auto-retrying assertion
});
```

### References

- [Playwright: Best practices](https://playwright.dev/docs/best-practices)
- [Cypress: Best practices](https://docs.cypress.io/app/core-concepts/best-practices)
- [Google: Flaky tests at Google and how we mitigate them](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html)

## Visual regression and automated accessibility tests: what do they catch and miss?
<!--
id: visual-a11y-testing
level: senior
tags: visual regression, chromatic, axe, accessibility testing, storybook
minutes: 10
-->

> [!PROMPT]
> Leadership wants visual regression tests and automated accessibility checks to "catch everything". Explain what each catches and misses, and set them up so they don't create noise.

> [!HINT]
> - Visual tests: component versus page snapshots, baselines, flakiness (fonts, animations, data), review workflow.
> - Automated accessibility checks (axe, linting): roughly what share of issues they can find, and what needs manual testing.
> - How these fit into CI and who approves changes.

> [!TLDR]
> Visual regression tests screenshot components or pages and diff them against approved baselines; they catch CSS and layout regressions no assertion would, but need stable rendering (fonts, animations, data) and a human review workflow. Automated accessibility checks (axe-core) catch a meaningful share of issues (estimates range from about a third of WCAG success criteria to over half of real-world issues by volume): missing names, contrast, invalid ARIA, landmarks. They can't judge whether focus order makes sense, alt text is meaningful, or a flow is usable with a screen reader; that still needs manual and assistive-tech testing.

### Visual regression in practice

- Test at the **component** level in Storybook (Chromatic, Playwright screenshots, Loki): fast, isolated, one story per state (default, hover, error, long text, RTL, dark mode).
- A few **page-level** snapshots for layout integration.
- Make rendering deterministic: bundled fonts, frozen time, mocked data, disabled animations, fixed viewport and device scale factor.
- Review diffs in the PR; baseline updates must be deliberate.

### Accessibility automation

```ts
// Component test (vitest + jest-axe)
import { axe } from 'jest-axe';

test('dialog has no detectable a11y violations', async () => {
  const { container } = render(<ConfirmDialog open title="Delete project?" onConfirm={vi.fn()} onCancel={vi.fn()} />);
  expect(await axe(container)).toHaveNoViolations();
});

// E2E (Playwright)
import AxeBuilder from '@axe-core/playwright';
test('settings page passes axe', async ({ page }) => {
  await page.goto('/settings');
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations).toEqual([]);
});
```

Plus `eslint-plugin-jsx-a11y` for static checks, and Storybook's a11y addon so designers and developers see issues while building.

### What still needs humans

- Keyboard-only walkthroughs of key flows (focus order, visible focus, traps).
- Screen reader passes (VoiceOver + Safari, NVDA + Firefox/Chrome) for complex widgets.
- Zoom to 200–400% and reflow, reduced motion, high contrast/forced colors.
- Content quality: meaningful link text, alt text, error messages.

### References

- [axe-core](https://github.com/dequelabs/axe-core)
- [Storybook: Visual tests](https://storybook.js.org/docs/writing-tests/visual-testing)
- [Deque: Automated testing coverage study](https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/)

## Test custom hooks and async UI: fake timers, races and `act()` warnings
<!--
id: testing-hooks-async
level: senior
tags: testing, hooks, fake timers, async, act, race conditions
minutes: 12
-->

> [!PROMPT]
> You must test a `useDebouncedSearch` hook (debounce, race handling, polling) and a component that fetches data. Tests are flaky and show "not wrapped in act(...)" warnings.

> [!HINT]
> - `renderHook` versus testing through a component; fake timers with `act` and `advanceTimersByTime`.
> - Asserting on async UI (`findBy`, `waitFor`), testing race conditions deterministically, and mocking the network.
> - What the `act()` warning means and how to fix the cause instead of silencing it.

> [!TLDR]
> Test hooks through a component when possible; use `renderHook` for hooks with real logic. For timers (debounce, polling, countdowns), use fake timers and advance them explicitly, and tell `user-event` about them (`advanceTimers`). For races, control promise resolution order with deferred promises or MSW delays, and assert that the stale response doesn't win. `act()` warnings mean an update happened outside what the test awaited: await the visible result instead of silencing the warning.

### Debounced search with fake timers

```ts
import { renderHook, act } from '@testing-library/react';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('only the last call fires after the wait', () => {
  const spy = vi.fn();
  const { result } = renderHook(() => useDebouncedCallback(spy, 300));
  act(() => {
    result.current('a');
    result.current('ab');
    result.current('abc');
  });
  act(() => vi.advanceTimersByTime(299));
  expect(spy).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(spy).toHaveBeenCalledExactlyOnceWith('abc');
});
```

With user-event and fake timers: `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })`.

### Testing a race deterministically

```ts
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

test('a slow earlier response does not overwrite a newer one', async () => {
  const first = deferred<string[]>();
  const second = deferred<string[]>();
  const search = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

  const { result, rerender } = renderHook(({ q }) => useSearchResults(q, search), { initialProps: { q: 'r' } });
  rerender({ q: 're' });

  await act(async () => second.resolve(['react']));
  await act(async () => first.resolve(['ruby', 'rust'])); // arrives late

  expect(result.current.results).toEqual(['react']);
});
```

(The `let resolve!:` definite-assignment assertion is the standard deferred idiom: the Promise constructor runs synchronously, so it's always assigned.)

### Tips

- Prefer testing the hook via the component that uses it when the hook is just glue.
- Wrap providers (QueryClient with `retry: false`, router, theme) in a reusable `wrapper`.
- A fresh `QueryClient` per test prevents cache bleed between tests.
- Avoid asserting intermediate loading states unless they're part of the requirement; they make tests timing-sensitive.

### References

- [Testing Library: renderHook](https://testing-library.com/docs/react-testing-library/api/#renderhook)
- [Vitest: Fake timers](https://vitest.dev/guide/mocking.html#timers)
- [Kent C. Dodds: Fix the "not wrapped in act(...)" warning](https://kentcdodds.com/blog/fix-the-not-wrapped-in-act-warning)

## Unit, integration and end-to-end tests: the testing pyramid, the trophy and what to test where
<!--
id: testing-levels-pyramid-trophy
level: junior
tags: testing, unit tests, integration tests, e2e, pyramid, trophy, fundamentals
minutes: 8
-->

> [!PROMPT]
> Explain the difference between unit, integration and end-to-end tests. Where does a frontend team get the most value, and what would you test for a login form?

> [!TLDR]
> Unit tests check small pieces (a function, a hook) in isolation and run fast; integration tests check several units working together (a component with its children, state and a mocked network); end-to-end tests drive a real browser through real flows and give the most confidence but are slower and more brittle. The classic pyramid prefers many units and few E2E; for UI work the "testing trophy" argues most value is in integration tests that render components the way users use them, backed by static analysis (TypeScript, ESLint) at the base and a few E2E tests for critical journeys. Choose the cheapest test that would catch the bug.

### For a login form

| Level | What to test |
| --- | --- |
| Unit | Email validation function, error message mapping |
| Integration | Render the form; type credentials; submit; assert the API call (mocked) and the error or redirect UI; keyboard submission; disabled state while loading |
| E2E | One happy path against a test environment: sign in and reach the dashboard; maybe one failure path |
| Static | Types for the API response; lint for accessibility rules |

### Guidelines

- Test behavior users see, not implementation details (state variable names, internal calls).
- Keep tests independent and deterministic; control time, randomness and the network.
- A failing test should point to the cause quickly: smaller tests are better at that.
- Do not chase 100% coverage; cover risk: money, auth, data loss and complex logic.

### Pitfalls

Only E2E tests (slow, flaky); only shallow unit tests that mock everything and pass while the app is broken; snapshot tests nobody reads.

## Test doubles: mocks, stubs, spies and fakes, and when mocking hurts you
<!--
id: testing-test-doubles
level: senior
tags: testing, mocks, stubs, spies, fakes, jest, vitest, dependency injection
minutes: 12
-->

> [!PROMPT]
> Define stub, mock, spy and fake, and explain when you would use each. A teammate mocks every module in every test and the suite is green while production is broken. What went wrong and how do you fix the approach?

> [!TLDR]
> A **stub** returns canned answers, a **spy** records how it was called (while possibly calling through), a **mock** is a spy with pre-programmed expectations about calls, and a **fake** is a working lightweight implementation (an in-memory repository, a fake clock). Prefer fakes and boundary-level stubs (the network with MSW, time with fake timers) over mocking your own modules, because mocking internals ties tests to implementation and lets them pass when real integration is broken. Mock at the system boundary (HTTP, clock, randomness, third-party SDKs), inject dependencies so they can be swapped, and keep a small number of tests that use the real thing.

### Quick reference

| Double | Purpose | Example |
| --- | --- | --- |
| Stub | Provide fixed data | `getUser` always returns `{ id: 1 }` |
| Spy | Verify calls | `expect(track).toHaveBeenCalledWith('clicked')` |
| Mock | Spy with expectations built in | Library-specific; same idea |
| Fake | Simplified real behavior | In-memory `Map` instead of a database |

### What went wrong

Over-mocking: every collaborator is replaced, so the test verifies that mocks were called, not that the system works. Changing an internal function breaks tests without a bug, and breaking the integration breaks nothing.

### Better approach

```ts
// Boundary stub: realistic network behavior, no module mocking
server.use(http.get('/api/user', () => HttpResponse.json({ id: 1, name: 'Ada' })));

// Fake time
vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01'));

// Dependency injection
function createCheckout({ payments, clock }: Deps) { /* ... */ }
```

### Guidelines

Assert outcomes (rendered UI, returned values) before interactions; reset mocks between tests; avoid asserting call counts unless the call itself is the requirement (analytics, payments); add contract tests where a service boundary exists.

## Build a mini Jest: `test()`, `expect()`, matchers, `describe`, hooks and async tests
<!--
id: build-mini-jest-test-expect
level: senior
tags: testing, jest, test runner, expect, matchers, object.is, floating point, async tests, describe, beforeEach, javascript
minutes: 18
-->

> [!PROMPT]
> Implement a tiny version of Jest: `test(name, fn)`, `expect(actual).toBe(expected)` and a `run()` that reports PASS or FAIL. Then extend it: why does `expect(0.1 + 0.2).toBe(0.3)` fail, how do you add `.not` and `toEqual`, what do `describe` and `beforeEach` add, and how do you support async tests?

> [!HINT]
> - `test` only registers; `run` executes later, catching each failure so one failing test does not stop the rest.
> - A matcher throws when the assertion is false. What does `toBe` compare with: `===` or `Object.is`?
> - For `.not`, have every matcher return a pass flag and let the wrapper decide whether to throw.

> [!TLDR]
> A test runner is a registry plus a loop: `test()` pushes `{ name, fn }` into a list, `expect(actual)` returns an object of matchers that throw an `Error` on failure, and `run()` calls each test inside `try/catch`, awaiting it so async tests work, and prints PASS or FAIL with the message. `toBe` uses `Object.is`, which treats `NaN` as equal to itself and `-0` as different from `0` (unlike `===`); `0.1 + 0.2` is `0.30000000000000004` in binary floating point, so use a `toBeCloseTo` matcher with a tolerance. Make matchers return `{ pass, message }` so `.not` can invert them in one place, add recursive `toEqual` for deep equality, represent `describe` as a tree of suites so `beforeEach` runs outer to inner and `afterEach` inner to outer, and race each test against a timeout so a promise that never settles fails instead of hanging the run.

### Minimal version

```js
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const expect = (actual) => ({
  toBe(expected) {
    if (!Object.is(actual, expected)) throw new Error(`expected ${expected}, got ${actual}`);
  },
});

async function run() {
  for (const { name, fn } of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (e) { console.log(`FAIL ${name}, ${e.message}`); }
  }
}
```

The `await` already makes async tests work; without it, a rejected promise from an async test would escape the `try/catch` and the test would show as a pass.

### Why `0.1 + 0.2` fails `toBe(0.3)`

`0.1` and `0.2` have no exact binary representation, and their sum is `0.30000000000000004`. `Object.is` (like `===`) requires the exact value, so the assertion fails (the minimal runner prints `expected 0.3, got 0.30000000000000004`; the fuller one below prints `expected 0.30000000000000004 to be 0.3`). Jest's `toBeCloseTo(expected, digits = 2)` passes when `Math.abs(actual - expected) < 10 ** -digits / 2`. `Number.EPSILON` works for numbers near 1, but a fixed epsilon is wrong for very large or very small values, which is why a digits-based tolerance exists.

`Object.is` versus `===`: `Object.is(NaN, NaN)` is `true` (`NaN === NaN` is `false`), and `Object.is(-0, 0)` is `false` (`-0 === 0` is `true`). Jest's `toBe` follows `Object.is`; I checked both cases below.

### A fuller version

```js
function createRunner() {
  const root = { name: '', tests: [], children: [], before: [], after: [], parent: null };
  let current = root;
  const describe = (name, fn) => {
    const suite = { name, tests: [], children: [], before: [], after: [], parent: current };
    current.children.push(suite);
    const prev = current; current = suite; fn(); current = prev;
  };
  const test = (name, fn) => current.tests.push({ name, fn, suite: current });
  const beforeEach = (fn) => current.before.push(fn);
  const afterEach = (fn) => current.after.push(fn);

  const deepEqual = (a, b, seen = new WeakMap()) => {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    if (seen.get(a) === b) return true; seen.set(a, b);                         // cycles
    if (a instanceof Date) return a.getTime() === b.getTime();
    const ka = Reflect.ownKeys(a), kb = Reflect.ownKeys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k], seen));
  };
  const show = (v) => typeof v === 'string' ? JSON.stringify(v) : Object.is(v, -0) ? '-0'
    : typeof v === 'object' ? JSON.stringify(v) : String(v);

  const matchers = {                                                            // each returns { pass, msg }, msg is lazy
    toBe: (a, e) => ({ pass: Object.is(a, e), msg: () => `to be ${show(e)}` }),
    toEqual: (a, e) => ({ pass: deepEqual(a, e), msg: () => `to equal ${show(e)}` }),
    toBeCloseTo: (a, e, digits = 2) => ({ pass: Math.abs(a - e) < Math.pow(10, -digits) / 2, msg: () => `to be close to ${e} (${digits} digits)` }),
    toBeTruthy: (a) => ({ pass: !!a, msg: () => 'to be truthy' }),
    toContain: (a, e) => ({ pass: a.includes(e), msg: () => `to contain ${show(e)}` }),
    toThrow: (a, e) => {
      try { a(); return { pass: false, msg: () => 'to throw' }; }
      catch (err) { return { pass: e === undefined || String(err.message).includes(e), msg: () => `to throw ${e ?? ''}` }; }
    },
  };
  const expect = (actual) => {
    const build = (negate) => new Proxy({}, {
      get(_, name) {
        if (name === 'not') return build(!negate);                              // expect(x).not.toBe(y)
        const m = matchers[name];
        if (!m) throw new Error(`unknown matcher ${String(name)}`);
        return (...args) => {
          const { pass, msg } = m(actual, ...args);
          if (pass === negate) throw new Error(`expected ${show(actual)}${negate ? ' not' : ''} ${msg()}`);
        };
      },
    });
    return build(false);
  };

  const withTimeout = (p, ms) => {
    let timer;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout after ${ms} ms`)), ms); });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));       // do not leave a live timer behind
  };
  const chain = (s) => { const c = []; for (let x = s; x; x = x.parent) c.unshift(x); return c; };

  async function run({ timeout = 200 } = {}) {
    const results = [];
    const visit = async (suite) => {
      for (const t of suite.tests) {
        const path = chain(t.suite);
        const full = [...path.map((s) => s.name).filter(Boolean), t.name].join(' > ');
        try {
          for (const s of path) for (const h of s.before) await h();            // outer to inner
          await withTimeout(Promise.resolve(t.fn()), timeout);
          results.push({ name: full, ok: true });
        } catch (e) {
          results.push({ name: full, ok: false, error: e.message });
        } finally {
          for (const s of [...path].reverse()) for (const h of s.after) try { await h(); } catch {}   // inner to outer
        }
      }
      for (const c of suite.children) await visit(c);
    };
    await visit(root);
    return results;
  }
  return { describe, test, expect, beforeEach, afterEach, run };
}
```

### What I ran

I registered 16 tests and ran them with a 100 ms timeout: 9 passed and 7 failed, as intended.

- `expect(0.1 + 0.2).toBe(0.3)` failed with `expected 0.30000000000000004 to be 0.3`; `toBeCloseTo(0.3)` passed.
- `expect(NaN).toBe(NaN)` passed; `expect(-0).toBe(0)` failed with `expected -0 to be 0`.
- `toEqual` passed for nested objects, arrays and `Date`s, failed for `{ a: [1, 2] }` against `{ a: [1, 3] }`, and passed for two cyclic objects.
- `expect(1).not.toBe(2)` passed; `expect(1).not.toBe(1)` failed with `expected 1 not to be 1`.
- An async test that waits 10 ms passed; an async test that throws failed with its message; a test returning a promise that never settles failed with `timeout after 100 ms`.
- An unknown matcher failed with `unknown matcher toBeAwesome`.
- For a nested test, the hook order was `outer-before, inner-before, body, inner-after, outer-after`.

### What real runners add

- **`describe` and hooks:** grouping, shared setup and teardown, and nested scopes; `beforeAll` and `afterAll` once per suite.
- **Isolation:** each test file runs in its own worker or VM context, so globals and mocks do not leak; tests in a file run in order, files run in parallel.
- **Reporters, exit codes, `--watch`, filtering (`test.only`, `test.skip`), snapshots, coverage and mocks** (`jest.fn`, module mocking, fake timers).
- **Better diffs:** a failed `toEqual` prints a structural diff, not two `JSON.stringify` strings.
- **Asymmetric matchers** (`expect.any(Number)`, `expect.objectContaining`) and `resolves` and `rejects` for promises.
- **Process exit:** set a non-zero exit code when any test fails so CI notices.

### Follow-ups

- **"Why do matchers return `pass` instead of throwing?"** So `.not` is implemented once in the wrapper; if each matcher threw directly, you would write every matcher twice.
- **"Why a `Proxy` for `expect`?"** It lets `.not` and unknown matchers be handled in one place; a plain object with `not` pointing at a second object of inverted matchers also works.
- **"Why compare floats with a tolerance rather than `Number.EPSILON`?"** The gap between adjacent doubles grows with magnitude, so a relative or digits-based tolerance is safer.
- **"How would you run tests in parallel?"** Concurrency per file with a limit, and no shared mutable state between tests; sequential within a file keeps hook order predictable.

### References

- [Jest: expect API](https://jestjs.io/docs/expect)
- [MDN: Object.is()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/is)
- [MDN: Number.EPSILON](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/EPSILON)
- [floating-point-gui.de: What every programmer should know about floating point](https://floating-point-gui.de/)

Appears in an interview write-up shared online (second-hand; source unverified; the candidate needed a hint for `test()` and the follow-ups were `.not`, `toEqual` and what `describe`/`beforeEach` add). The runner above was run on Node 22 with the 16 tests listed.
