---
id: async-utilities
title: Async Patterns & JS Machine Coding
description: The utilities interviewers ask you to write from scratch, done properly: promises vs async/await, promise combinators, pools with cancellation, retries, debounce, caches and emitters.
facets: frontend, javascript
---

## Promises vs async/await: what actually differs, with the ordering, error and parallelism traps
<!--
id: promises-vs-async-await
level: senior
tags: promises, async await, microtasks, error handling, javascript fundamentals
minutes: 20
-->

> [!PROMPT]
> What is the difference between Promises and `async`/`await`? Give practical examples of when you would use each, and predict the output of a snippet that mixes them.
>
> **Requirements**
> - Explain what `async` and `await` desugar to, and that they are not a separate mechanism.
> - Show sequential vs parallel awaiting, error handling in both styles, and one ordering puzzle.
>
> **Test cases**
> - Predict the output order of the snippet below, including `setTimeout`.
> - Say which of `return fetchJson()` and `return await fetchJson()` lets a surrounding `catch` run, and why.
> - Fix a loop that awaits independent requests one by one.

> [!TLDR]
> `async`/`await` is syntax over promises, not an alternative to them. An `async` function always returns a promise; `await x` wraps `x` in a promise and resumes the function in a microtask when it settles, throwing on rejection. Same scheduling, same states. Use `await` for control flow (branches, loops, `try`/`catch`/`finally`) and promise methods for composition (`Promise.all`, `race`, `allSettled`, `any`) and for wrapping callback APIs. Most real bugs come from accidental sequential awaits, missing `await`, `return` vs `return await` inside `try`, and `forEach(async …)`.

### Same thing, two styles

```ts
// Promise chain
function loadProfile(id: string) {
  return fetchUser(id)
    .then((user) => fetchTeam(user.teamId).then((team) => ({ user, team })))
    .catch((error) => {
      logError(error);
      throw error;
    });
}

// async/await: the same promises, read top to bottom
async function loadProfile(id: string) {
  try {
    const user = await fetchUser(id);
    const team = await fetchTeam(user.teamId); // can use `user` without nesting
    return { user, team };
  } catch (error) {
    logError(error);
    throw error;
  }
}
```

Differences that are real: readability with branches and loops, `try`/`finally`, access to earlier values without nesting, and better stack traces. Differences that are not: scheduling, the promise states, or what a rejected promise means.

### Predict the output

```ts
console.log('A');
setTimeout(() => console.log('timeout'), 0);
Promise.resolve()
  .then(() => console.log('then 1'))
  .then(() => console.log('then 2'));
(async () => {
  console.log('B');
  await null;
  console.log('after await');
})();
console.log('C');
```

Output: `A`, `B`, `C`, `then 1`, `after await`, `then 2`, `timeout`.

Code before the first `await` runs synchronously, so `B` prints before `C`. The `await` schedules the rest of the function as a microtask, queued after `then 1` and before `then 2` (which is only queued when `then 1` runs). All microtasks drain before the timer task.

### Sequential vs parallel

```ts
// ~ t1 + t2: the second request does not start until the first finishes
const user = await getUser(id);
const posts = await getPosts(id);

// ~ max(t1, t2): start both, then wait
const [user2, posts2] = await Promise.all([getUser(id), getPosts(id)]);

// Same idea, keeping the two awaits readable (start early, await late)
const postsPromise = getPosts(id);
const user3 = await getUser(id);
const posts3 = await postsPromise;
```

Use sequential only when the second call depends on the first. In a loop over independent items, build the promises first and `await Promise.all(items.map(fn))`; with limits, use a pool.

> [!WARNING]
> In the "start early, await late" form, if `postsPromise` rejects while you are still waiting on `getUser`, there is a window where it has no handler. Prefer `Promise.all`, which attaches handlers immediately.

### Error handling and `return await`

```ts
async function a() {
  try {
    return fetchJson('/api'); // returns the promise: a rejection escapes the function, catch is skipped
  } catch {
    return fallback;
  }
}

async function b() {
  try {
    return await fetchJson('/api'); // awaited inside try: the catch runs on rejection
  } catch {
    return fallback;
  }
}
```

With promises the equivalent mistake is attaching `.catch` in the wrong place, or forgetting to return the inner promise from `.then`, which makes the outer chain continue too early and swallows the error.

### Where each style wins

- **Promise methods**: `Promise.all`, `race`, `allSettled`, `any`; small pipelines (`fetch(url).then(r => r.json())`); and wrapping callbacks with `new Promise` (`promisify`).
- **async/await**: sequential steps with branching, loops with early exit, `try`/`catch`/`finally`, and anything you would otherwise nest.
- Mix them: `await Promise.all(...)` is the normal shape of real code.

```ts
// Promisifying a callback API: this is where `new Promise` is the right tool
const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
```

### Common traps

- `items.forEach(async (item) => { await save(item); })` does not wait: `forEach` ignores the returned promises. Use `for...of` with `await` (sequential) or `await Promise.all(items.map(save))` (parallel).
- A promise created without `await`, `return` or `.catch` is "floating": its rejection becomes an unhandled rejection. Lint with `@typescript-eslint/no-floating-promises`.
- `new Promise(async (resolve) => …)`: errors thrown in the async executor are not captured by the promise.
- `await` in a loop for independent requests: accidentally sequential.
- `.then(console.log())` passes `undefined`; pass the function, not its result.
- `Promise.all` rejects on the first failure but does not cancel the others; use `AbortController` if they should stop.

### Follow-ups

- **Does `await` always take one tick?** For native promises, `await p` takes one microtask turn in modern engines; awaiting a non-native thenable costs extra turns because it must be adopted first. Do not write code that depends on exact tick counts.
- **Is `async` slower?** The cost is a promise per call plus the continuation; it is rarely measurable outside hot loops.
- **Top-level `await`?** Allowed in ES modules; it blocks the evaluation of modules that import it, so keep it off shared entry points.
- **How would you add a timeout?** `Promise.race([work, delay(ms).then(() => { throw new Error('timeout'); })])`, and abort the work with a signal so it does not keep running.

### References

- [MDN: async function](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/async_function)
- [MDN: Using promises](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Using_promises)
- [javascript.info: Async/await](https://javascript.info/async-await)
- [V8: Faster async functions and promises](https://v8.dev/blog/fast-async)


## Implement `Promise.all`, `allSettled`, `any` and `race`, and explain their failure semantics
<!--
id: promise-combinators
level: senior
tags: promises, promise.all, allsettled, any, race, machine coding
minutes: 15
-->

> [!PROMPT]
> Implement `promiseAll`, `promiseAllSettled`, `promiseAny` and `promiseRace` without using the native versions, accepting any iterable of values or thenables.
>
> **Requirements**
> - `all` keeps input order and rejects on the first rejection; `any` rejects with an `AggregateError` only when everything rejects.
> - Plain values are allowed in the input; an empty input must behave like the native one.
>
> **Test cases**
> - `promiseAll([1, Promise.resolve(2), delay(10, 3)])` resolves to `[1, 2, 3]` even if the third settles first elsewhere.
> - `promiseAll([delay(50, 'a'), Promise.reject(new Error('x'))])` rejects with `x` immediately.
> - `promiseAny([Promise.reject(1), Promise.reject(2)])` rejects with an `AggregateError` whose `errors` is `[1, 2]`.
> - `promiseAll([])` resolves `[]`; `promiseRace([])` never settles.

> [!TLDR]
> `all` resolves with every value **in input order** or rejects with the **first** rejection. `allSettled` never rejects; it reports each outcome. `any` resolves with the first fulfillment or rejects with an `AggregateError` if all fail. `race` settles like whichever settles first. Key details: accept any iterable, wrap non-promises with `Promise.resolve`, preserve order by index (not completion), and handle the empty input case (`all([])` resolves immediately, `any([])` rejects, `race([])` stays pending forever).

### Clarify first

- Inputs: any iterable of values or thenables? (Yes, like the spec.)
- Order: results by input position.
- Do we cancel the others when one fails? (The built-ins don't; there's nothing to cancel without `AbortSignal`.)

### Implementations

```ts
export function promiseAll<T>(values: Iterable<T | PromiseLike<T>>): Promise<Awaited<T>[]> {
  return new Promise((resolve, reject) => {
    const items = Array.from(values);
    const results: Awaited<T>[] = new Array(items.length);
    let remaining = items.length;
    if (remaining === 0) {
      resolve(results);
      return;
    }
    items.forEach((item, index) => {
      Promise.resolve(item).then((value) => {
        results[index] = value;
        remaining -= 1;
        if (remaining === 0) resolve(results);
      }, reject); // first rejection wins; later calls to reject are no-ops
    });
  });
}

export function promiseAllSettled<T>(values: Iterable<T | PromiseLike<T>>): Promise<PromiseSettledResult<Awaited<T>>[]> {
  return promiseAll(
    Array.from(values, (item) =>
      Promise.resolve(item).then(
        (value): PromiseSettledResult<Awaited<T>> => ({ status: 'fulfilled', value }),
        (reason: unknown): PromiseSettledResult<Awaited<T>> => ({ status: 'rejected', reason }),
      ),
    ),
  );
}

export function promiseAny<T>(values: Iterable<T | PromiseLike<T>>): Promise<Awaited<T>> {
  return new Promise((resolve, reject) => {
    const items = Array.from(values);
    const errors: unknown[] = new Array(items.length);
    let remaining = items.length;
    if (remaining === 0) {
      reject(new AggregateError([], 'All promises were rejected'));
      return;
    }
    items.forEach((item, index) => {
      Promise.resolve(item).then(resolve, (reason: unknown) => {
        errors[index] = reason;
        remaining -= 1;
        if (remaining === 0) reject(new AggregateError(errors, 'All promises were rejected'));
      });
    });
  });
}

export function promiseRace<T>(values: Iterable<T | PromiseLike<T>>): Promise<Awaited<T>> {
  return new Promise((resolve, reject) => {
    for (const item of values) Promise.resolve(item).then(resolve, reject);
  });
}
```

Why it works: a promise can only settle once, so calling `resolve`/`reject` repeatedly is harmless; the first call wins. Index-based writes keep order regardless of completion order.

### Edge cases interviewers probe

- **Sync values and thenables** in the input: `Promise.resolve` normalizes both.
- **`results` holes**: use `new Array(n)` and count completions; don't use `results.length` or `push`.
- **Unhandled rejections**: in `all`, after the first rejection, other rejections are still "handled" because we attached `reject` to each.
- **Iterables consumed once**: convert to an array first (generators can't be re-iterated).

### Applied: a typed `all` for an object of promises

```ts
async function allProps<T extends Record<string, unknown>>(record: T): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  const keys = Object.keys(record);
  const values = await Promise.all(keys.map((key) => record[key]));
  return Object.fromEntries(keys.map((key, i) => [key, values[i]])) as { [K in keyof T]: Awaited<T[K]> };
}

const { user, settings } = await allProps({ user: getUser(id), settings: getSettings(id) });
```

> [!NOTE]
> The assertion in `allProps` is the honest kind: `Object.fromEntries` can't express "same keys as T". It's contained in one generic helper with a clear contract.

### Follow-ups

- **"Fetch a dashboard with 6 widgets; one is slow or broken. Which combinator?"** `allSettled` (or independent queries per widget), so one failure renders an error tile instead of blanking the page.
- **"Implement a timeout with `race`."** Race the work against a promise that rejects after N ms, but remember `race` doesn't stop the losing work; pass an `AbortSignal` (e.g. `AbortSignal.timeout(ms)`) to actually cancel `fetch`.

### References

- [MDN: Promise.all](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all)
- [MDN: Promise.allSettled](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/allSettled)
- [MDN: Promise.any](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/any)

## Build a concurrency-limited task runner with cancellation, and avoid the classic bugs
<!--
id: concurrency-pool-abort
level: lead
tags: concurrency, promise pool, abortsignal, cancellation, machine coding
minutes: 20
-->

> [!PROMPT]
> Write `runPool(tasks, { limit, signal })`: run at most `limit` async tasks at once, return results in the original order, and stop cleanly on the first error or when the `AbortSignal` fires.
>
> **Requirements**
> - No more than `limit` tasks in flight at any moment; tasks that haven't started never start after a failure or abort.
> - Each task receives an `AbortSignal` so in-flight work can be cancelled.
>
> **Test cases**
> - 10 tasks, `limit: 3`: a counter of concurrently running tasks never exceeds 3 and results come back in input order.
> - Task 4 rejects: the pool rejects with that error and tasks 5 to 10 never start.
> - `controller.abort()` mid-run rejects with the abort reason and aborts the tasks' signals.
> - `limit: 0` rejects with a `RangeError`; `tasks: []` resolves `[]`.

> [!TLDR]
> Start N workers that pull the next task index from a shared cursor until tasks run out. Store results by index. For "stop on first error", track failure with a **separate boolean** (because `throw undefined` is legal), stop scheduling new tasks, and **abort** in-flight ones through an `AbortSignal` passed to every task. Also respect an external signal so callers can cancel the whole batch. Already-running work only stops if the task honors the signal.

### Requirements to confirm

- `limit` concurrent tasks at most; preserve result order.
- Mode A: collect all outcomes (like `allSettled`). Mode B: fail fast and cancel the rest.
- Caller cancellation via `AbortSignal`.
- Tasks are functions (not promises), so we control when they start.

### Implementation

```ts
export type Task<T> = (signal: AbortSignal) => Promise<T>;

export interface PoolOptions {
  limit: number;
  signal?: AbortSignal;
}

/** Fail-fast pool: resolves with results in order, or rejects with the first error. */
export function runPool<T>(tasks: readonly Task<T>[], { limit, signal }: PoolOptions): Promise<T[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    return Promise.reject(new RangeError('limit must be a positive integer'));
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) return Promise.reject(signal.reason);
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const results: T[] = new Array(tasks.length);
  let nextIndex = 0;
  let failed = false;      // separate flag: the error value itself may be undefined
  let firstError: unknown;

  async function worker(): Promise<void> {
    while (!failed && !controller.signal.aborted && nextIndex < tasks.length) {
      const index = nextIndex++;
      const task = tasks[index];
      if (!task) continue;
      try {
        results[index] = await task(controller.signal);
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
          controller.abort(error); // tell in-flight tasks to stop
        }
        return;
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, tasks.length) }, () => worker());

  return Promise.all(workers)
    .then(() => {
      if (failed) throw firstError;
      if (controller.signal.aborted) throw controller.signal.reason;
      return results;
    })
    .finally(() => signal?.removeEventListener('abort', onExternalAbort));
}
```

### Why each detail matters

- **Shared cursor (`nextIndex++`)** is safe because JavaScript runs one worker's synchronous code at a time; no locks needed.
- **`failed` boolean** fixes a real bug: `if (firstError !== undefined)` misses `throw undefined` or `Promise.reject()`.
- **`return` after an error** ends that worker; others see `failed` and stop *starting* tasks, but tasks already running keep going until they observe `signal.aborted`. Stopping scheduling is not cancellation.
- **Waiting for all workers** before rejecting means we don't leave orphaned work running unobserved, and cleanup (`finally`) is reliable. If you need to reject immediately, reject early but still track the workers for cleanup.
- **External signal** is linked to the internal controller; `AbortSignal.any([signal, internal])` does the same in modern runtimes.

### Usage with cancellable work

```ts
const uploads = files.map((file): Task<string> => async (signal) => {
  const response = await fetch('/upload', { method: 'POST', body: file, signal });
  if (!response.ok) throw new Error(`Upload failed: ${response.status}`);
  const { url } = await response.json();
  return url;
});

const controller = new AbortController();
cancelButton.onclick = () => controller.abort(new DOMException('Cancelled', 'AbortError'));
const urls = await runPool(uploads, { limit: 3, signal: controller.signal });
```

### Settled variant

For "collect everything", don't stop on failure: store `{ status, value | reason }` per index (like `allSettled`) and keep pulling tasks. That's usually right for bulk operations where the UI shows per-item status.

### Complexity

O(n) scheduling overhead; at most `limit` tasks in flight; memory O(n) for results.

### Follow-ups

- **"Add priorities?"** Replace the array cursor with a priority queue (binary heap) and let workers pop from it; new tasks can be pushed while running.
- **"Add per-task timeout?"** Combine signals: `AbortSignal.any([controller.signal, AbortSignal.timeout(ms)])`.
- **"Retry failed tasks?"** Wrap each task with a retry helper that respects the same signal so cancel stops retries too.
- **"Rate limiting vs concurrency limiting?"** Concurrency caps simultaneous requests; rate limiting caps starts per time window (token bucket). APIs that return 429 often need both.

### References

- [MDN: AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController)
- [MDN: AbortSignal.any()](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/any_static)
- [p-limit](https://github.com/sindresorhus/p-limit)

## Retry with exponential backoff, full jitter, `Retry-After` and error classification
<!--
id: retry-backoff-jitter
level: senior
tags: retry, backoff, jitter, http, resilience
minutes: 15
-->

> [!PROMPT]
> Build `retry(fn, options)` for API calls: exponential backoff with full jitter, a cap, respect for `Retry-After`, and a rule for which errors are worth retrying.
>
> **Requirements**
> - Wait `random(0, min(cap, base * 2^attempt))` between attempts; honor `Retry-After` (seconds or HTTP date) when present.
> - Never retry non-idempotent failures that are the caller's fault (400, 401, 403, 404); do retry network errors, 408, 429 and most 5xx.
> - Cancellable with an `AbortSignal`, including during the wait.
>
> **Test cases** (fake timers)
> - A function failing twice then succeeding resolves on the third call, with two waits.
> - A 404 is thrown immediately without retrying.
> - A 429 with `Retry-After: 2` waits at least 2000 ms before the next attempt.
> - Aborting during a wait rejects with the abort reason and makes no further call.

> [!TLDR]
> Retry only **transient** failures: network errors, timeouts, 408, 429 and most 5xx on **idempotent** requests. Wait `random(0, min(cap, base * 2^attempt))` (full jitter) to avoid synchronized retry storms, honor `Retry-After` when the server sends it, cap attempts and total time, and stop immediately when the caller aborts. Never retry 4xx validation/auth errors or programming errors.

### Classification

```ts
export class HttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  constructor(status: number, retryAfterMs: number | null = null) {
    super(`HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function isRetryable(error: unknown): boolean {
  if (isAbort(error)) return false;                                  // caller cancelled
  if (error instanceof HttpError) return RETRYABLE_STATUS.has(error.status);
  return error instanceof TypeError;                                 // fetch network failure
}

export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header); // HTTP-date form
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}
```

> [!WARNING]
> `TypeError` from `fetch` means "network failure", but a `TypeError` thrown by *your* code (e.g. reading a property of undefined in the `task`) looks the same. Keep the retried function narrow (just the request) so bugs don't get retried and hidden.

### The retry loop

```ts
export interface RetryOptions {
  retries?: number;       // additional attempts after the first
  baseMs?: number;
  capMs?: number;
  signal?: AbortSignal;
  shouldRetry?: (error: unknown, attempt: number) => boolean;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function retry<T>(fn: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const { retries = 3, baseMs = 300, capMs = 10_000, signal, shouldRetry = isRetryable, onRetry } = options;
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error, attempt)) throw error;
      const backoff = Math.random() * Math.min(capMs, baseMs * 2 ** attempt); // full jitter
      const serverHint = error instanceof HttpError ? error.retryAfterMs : null;
      const delay = serverHint !== null ? Math.min(Math.max(serverHint, backoff), capMs) : backoff;
      onRetry?.(error, attempt + 1, delay);
      await sleep(delay, signal);
    }
  }
}
```

Usage:

```ts
const data = await retry(
  async () => {
    const response = await fetch('/api/report', { signal: controller.signal });
    if (!response.ok) {
      throw new HttpError(response.status, parseRetryAfter(response.headers.get('Retry-After')));
    }
    return response.json();
  },
  { retries: 4, signal: controller.signal, onRetry: (e, n, ms) => log.warn('retrying', { n, ms }) },
);
```

### Why jitter

Without jitter, 10,000 clients that failed at the same moment retry at the same moments (1s, 2s, 4s...), hitting a recovering server in waves. Full jitter spreads them uniformly and gets the best completion time in AWS's analysis.

### Idempotency

GET/PUT/DELETE are idempotent by spec. POST isn't: retrying "create order" can charge twice. Make it safe with an **idempotency key** header generated once per user intent and reused across retries; the server deduplicates.

### Where retries belong

- Don't stack retries at every layer (UI + client + gateway + service), or one user click becomes 4×4×4 requests. Pick one layer, usually the data client (React Query has `retry`/`retryDelay`).
- Show progress for long retries ("Reconnecting…"), and let users cancel.
- Add a **circuit breaker** or global budget when many requests fail together, to stop hammering a dead dependency.

### References

- [AWS: Exponential backoff and jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
- [MDN: Retry-After](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Retry-After)
- [Stripe: Idempotent requests](https://docs.stripe.com/api/idempotent_requests)

## Debounce with `maxWait`, `flush` and `cancel`, plus a React hook that never goes stale
<!--
id: debounce-advanced-hook
level: senior
tags: debounce, throttle, react hooks, timers, machine coding
minutes: 15
-->

> [!PROMPT]
> Implement `debounce(fn, wait, { leading, trailing, maxWait })` with `cancel()`, `flush()` and `pending()`, then a `useDebouncedCallback` React hook that always calls the latest callback and cleans up on unmount.
>
> **Test cases** (fake timers)
> - Three calls 50 ms apart with `wait: 100` → `fn` runs once, 100 ms after the last call, with the last arguments.
> - `leading: true, trailing: false`: the first call runs immediately and later calls in the window are ignored.
> - `maxWait: 300` with a call every 100 ms for a second → `fn` still runs about every 300 ms.
> - `flush()` runs a pending call immediately; `cancel()` drops it.
> - The hook: re-rendering with a new callback uses the new closure, and unmounting cancels a pending call.

> [!TLDR]
> Debounce delays a call until input has been quiet for `wait` ms. Production versions add `leading`/`trailing` edges, `maxWait` (guarantee a call at least every N ms during continuous input, which is how throttle can be built from debounce), `cancel()`, `flush()`, and always call with the **latest** arguments. In React, keep the debounced function stable across renders and read the latest callback from a ref, so the timer isn't reset by re-renders and never calls a stale closure.

### Implementation

```ts
export interface DebounceOptions {
  leading?: boolean;
  trailing?: boolean;
  maxWait?: number;
}

export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  cancel(): void;
  flush(): void;
  pending(): boolean;
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  wait: number,
  { leading = false, trailing = true, maxWait }: DebounceOptions = {},
): Debounced<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastArgs: A | undefined;
  let lastCallTime: number | undefined;
  let lastInvokeTime = 0;

  const invoke = (time: number) => {
    const args = lastArgs;
    lastArgs = undefined;
    lastInvokeTime = time;
    if (args) fn(...args);
  };

  const remainingWait = (time: number) => {
    const sinceCall = time - (lastCallTime ?? 0);
    const waitLeft = wait - sinceCall;
    return maxWait === undefined ? waitLeft : Math.min(waitLeft, maxWait - (time - lastInvokeTime));
  };

  const shouldInvoke = (time: number) => {
    if (lastCallTime === undefined) return true;
    const sinceCall = time - lastCallTime;
    return sinceCall >= wait || sinceCall < 0 || (maxWait !== undefined && time - lastInvokeTime >= maxWait);
  };

  const timerExpired = () => {
    const time = Date.now();
    if (shouldInvoke(time)) {
      timer = undefined;
      if (trailing && lastArgs) invoke(time);
      lastArgs = undefined;
      return;
    }
    timer = setTimeout(timerExpired, remainingWait(time));
  };

  const debounced = (...args: A) => {
    const time = Date.now();
    const isInvoking = shouldInvoke(time);
    lastArgs = args;
    lastCallTime = time;

    if (isInvoking && timer === undefined) {
      lastInvokeTime = time; // start the maxWait window
      timer = setTimeout(timerExpired, wait);
      if (leading) invoke(time);
      return;
    }
    if (isInvoking && maxWait !== undefined) {
      // Continuous input hit maxWait: invoke now and keep waiting for the trailing edge.
      clearTimeout(timer);
      timer = setTimeout(timerExpired, wait);
      invoke(time);
      return;
    }
    if (timer === undefined) timer = setTimeout(timerExpired, wait);
  };

  debounced.cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    lastArgs = undefined;
    lastCallTime = undefined;
    lastInvokeTime = 0;
  };
  debounced.flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    if (lastArgs) invoke(Date.now());
  };
  debounced.pending = () => timer !== undefined;
  return debounced;
}

export const throttle = <A extends unknown[]>(fn: (...args: A) => void, wait: number) =>
  debounce(fn, wait, { leading: true, trailing: true, maxWait: wait });
```

This mirrors lodash's design: one timer that re-arms itself for the remaining time instead of clearing and re-creating a timer on every keystroke.

:::react
### React: stable debounced callback with the latest closure

```tsx
import { useEffect, useMemo, useRef } from 'react';

export function useDebouncedCallback<A extends unknown[]>(
  callback: (...args: A) => void,
  wait: number,
  options?: DebounceOptions,
): Debounced<A> {
  const callbackRef = useRef(callback);
  callbackRef.current = callback; // latest props/state without recreating the debouncer

  const { leading, trailing, maxWait } = options ?? {};
  const debounced = useMemo(
    () => debounce((...args: A) => callbackRef.current(...args), wait, { leading, trailing, maxWait }),
    [wait, leading, trailing, maxWait], // primitives only, so an inline options object doesn't reset it
  );

  useEffect(() => () => debounced.cancel(), [debounced]); // no calls after unmount
  return debounced;
}

function SearchBox({ onSearch }: { onSearch: (q: string) => void }) {
  const search = useDebouncedCallback(onSearch, 300);
  return (
    <input
      type="search"
      onChange={(event) => search(event.target.value)}
      onKeyDown={(event) => event.key === 'Enter' && search.flush()}
    />
  );
}
```

> [!NOTE]
> Assigning `callbackRef.current` during render is a widely used pattern, but it's technically a render-phase side effect. React's `useEffectEvent` is the official answer once available in your version; a layout effect that updates the ref is the conservative alternative.

### Debounce the value or the effect?

For search-as-you-type with React Query, debouncing the **query key** (a `useDebouncedValue(term, 300)`) is often cleaner than debouncing a callback, and React Query handles cancellation and caching. Also consider whether you need debouncing at all: `useDeferredValue` keeps typing responsive for expensive *rendering*, while debounce reduces *network* calls.

### Edge cases

- `flush` on Enter/blur so the last input isn't lost.
- Cancel on unmount (already handled).
- Clock: `Date.now()` can jump (sleep, clock changes); `performance.now()` is monotonic.
:::

:::angular
### Angular: stable debounced callback with the latest closure

The `debounce` function above is framework-free. Angular components are classes, so there is no stale-closure problem: the callback closes over `this`, and signals are read at call time. What you have to add is cleanup.

```ts
export function injectDebouncedCallback<A extends unknown[]>(
  callback: (...args: A) => void,
  wait: number,
  options?: DebounceOptions,
): Debounced<A> {
  const debounced = debounce(callback, wait, options);
  inject(DestroyRef).onDestroy(() => debounced.cancel()); // no calls after the component is destroyed
  return debounced;
}

@Component({
  selector: 'app-search-box',
  template: `
    <input type="search" (input)="search($any($event.target).value)" (keydown.enter)="search.flush()" />
  `,
})
export class SearchBox {
  readonly query = output<string>();
  protected readonly search = injectDebouncedCallback((q: string) => this.query.emit(q), 300);
}
```

### Debounce the value or the effect?

In an RxJS-first codebase the idiomatic form is an operator, which also gives you `switchMap` cancellation for free:

```ts
protected readonly term = signal('');
protected readonly results = toSignal(
  toObservable(this.term).pipe(
    debounceTime(300),
    distinctUntilChanged(),
    switchMap((q) => this.api.search(q)),
  ),
  { initialValue: [] },
);
```

`debounceTime` and the function above differ in features: the operator has no `leading`, `maxWait`, `flush` or `cancel`, so use the hand-written function (or `auditTime`/`throttleTime` for throttling) when you need those. Debouncing reduces *network* calls; if rendering a large result is the cost, that is a change-detection problem (`OnPush`, `@for` with `track`, virtual scroll), not a debounce problem.

### Edge cases

- `flush` on Enter or blur so the last input is not lost.
- Cancel on destroy (handled above).
- `Date.now()` can jump (sleep, clock changes); `performance.now()` is monotonic.
:::

:::vue
### Vue: stable debounced callback with the latest closure

The `debounce` function above is framework-free. In `<script setup>` the function is created once and closes over refs, which are read at call time, so there is no stale-closure problem. What you have to add is cleanup.

```ts
// useDebouncedCallback.ts
import { onScopeDispose } from 'vue';

export function useDebouncedCallback<A extends unknown[]>(
  callback: (...args: A) => void,
  wait: number,
  options?: DebounceOptions,
): Debounced<A> {
  const debounced = debounce(callback, wait, options);
  onScopeDispose(() => debounced.cancel()); // no calls after unmount or when the scope stops
  return debounced;
}
```

```vue
<script setup lang="ts">
import { useDebouncedCallback } from './useDebouncedCallback';

const emit = defineEmits<{ search: [query: string] }>();
const search = useDebouncedCallback((q: string) => emit('search', q), 300);
</script>

<template>
  <input
    type="search"
    @input="search(($event.target as HTMLInputElement).value)"
    @keydown.enter="search.flush()"
  />
</template>
```

### Debounce the value or the effect?

Debouncing a *ref* is often cleaner than debouncing a callback, and works with computed and watchers:

```ts
const term = ref('');
const debouncedTerm = refDebounced(term, 300); // VueUse; also `useDebounceFn` for callbacks
const { data } = useQuery({ queryKey: ['search', debouncedTerm], queryFn: ({ signal }) => search(debouncedTerm.value, signal) });
```

Vue's own scheduler already batches reactive updates per tick, which is not debouncing: it will not save you network calls. Use debounce for network and expensive work, and virtualization or `shallowRef` when *rendering* a big result is the cost.

### Edge cases

- `flush` on Enter or blur so the last input is not lost.
- Cancel on unmount (handled above).
- `Date.now()` can jump (sleep, clock changes); `performance.now()` is monotonic.
:::

### References

- [lodash debounce source](https://github.com/lodash/lodash/blob/main/src/debounce.ts)
- [CSS-Tricks: Debouncing and throttling explained](https://css-tricks.com/debouncing-throttling-explained-examples/)

## Request deduplication plus a cache with TTL, stale-while-revalidate and invalidation races
<!--
id: async-cache-dedupe-swr
level: lead
tags: caching, deduplication, stale-while-revalidate, race conditions, react query
minutes: 18
-->

> [!PROMPT]
> Build `AsyncCache` with `get(key, loader)`, TTL, stale-while-revalidate, `invalidate(key)` and request deduplication. Two components asking for the same user at the same moment must trigger one request.
>
> **Requirements**
> - Fresh entries return immediately; stale entries return immediately and refresh in the background; expired ones wait for the loader.
> - A failed refresh must not poison the cache. An `invalidate` during an in-flight load must not let the old response overwrite newer data.
>
> **Test cases** (fake timers)
> - Two concurrent `get('u1', loader)` calls → the loader runs once and both receive the same value.
> - Inside the TTL a second `get` doesn't call the loader; in the stale window it returns the old value and calls the loader once in the background.
> - `get` → `invalidate` → the first (slow) load resolves late → the cache does not store its value.
> - A loader that rejects is not cached; the next `get` retries.

> [!TLDR]
> Keep one entry per key holding either the in-flight promise or the settled value with a timestamp. Concurrent callers share the in-flight promise (dedupe). Fresh values return immediately; stale values return immediately **and** trigger a background refresh (SWR). Failures aren't cached. The subtle part is invalidation: an `invalidate()` during an in-flight request must stop that request from writing back, which needs a per-key **generation** number checked before every write.

### Implementation

```ts
type Entry<T> =
  | { state: 'pending'; promise: Promise<T>; generation: number }
  | { state: 'fresh'; value: T; fetchedAt: number; generation: number; refreshing?: Promise<T> };

export interface CacheOptions {
  ttlMs: number;          // fresh window
  maxStaleMs?: number;    // after this, don't serve stale; wait for a fetch
}

export class AsyncCache<T> {
  #entries = new Map<string, Entry<T>>();
  #generations = new Map<string, number>();
  readonly #options: CacheOptions;

  constructor(options: CacheOptions) {
    this.#options = options;
  }

  #generation(key: string): number {
    return this.#generations.get(key) ?? 0;
  }

  #fetch(key: string, loader: () => Promise<T>): Promise<T> {
    const generation = this.#generation(key);
    const promise = loader().then(
      (value) => {
        if (this.#generation(key) === generation) {
          this.#entries.set(key, { state: 'fresh', value, fetchedAt: Date.now(), generation });
        }
        return value;
      },
      (error: unknown) => {
        const current = this.#entries.get(key);
        // Drop a failed pending entry so the next call retries; keep serving a stale value if we had one.
        if (current?.state === 'pending' && current.generation === generation) this.#entries.delete(key);
        if (current?.state === 'fresh' && current.generation === generation) this.#entries.set(key, { ...current, refreshing: undefined });
        throw error;
      },
    );
    return promise;
  }

  get(key: string, loader: () => Promise<T>): Promise<T> {
    const entry = this.#entries.get(key);
    const now = Date.now();

    if (entry?.state === 'pending') return entry.promise; // dedupe

    if (entry?.state === 'fresh') {
      const age = now - entry.fetchedAt;
      if (age <= this.#options.ttlMs) return Promise.resolve(entry.value);
      const maxStale = this.#options.maxStaleMs ?? Infinity;
      if (age <= this.#options.ttlMs + maxStale) {
        if (!entry.refreshing) {
          const refreshing = this.#fetch(key, loader);
          refreshing.catch(() => {}); // background refresh failures shouldn't be unhandled
          this.#entries.set(key, { ...entry, refreshing });
        }
        return Promise.resolve(entry.value); // stale-while-revalidate
      }
    }

    const promise = this.#fetch(key, loader);
    this.#entries.set(key, { state: 'pending', promise, generation: this.#generation(key) });
    return promise;
  }

  invalidate(key: string): void {
    this.#generations.set(key, this.#generation(key) + 1); // in-flight writes for the old generation are ignored
    this.#entries.delete(key);
  }

  clear(): void {
    for (const key of this.#entries.keys()) this.#generations.set(key, this.#generation(key) + 1);
    this.#entries.clear();
  }
}
```

### The race this fixes

```text
t0  get('user:1')        → request A starts (generation 0)
t1  user saves profile   → invalidate('user:1')  (generation → 1)
t2  get('user:1')        → request B starts (generation 1)
t3  B resolves (new data) → written
t4  A resolves (OLD data) → generation mismatch → NOT written
```

Without the generation check, A overwrites B and the UI shows pre-save data. Clearing the map alone doesn't help, because A's `.then` still runs.

### Production concerns

- **Memory**: bound the cache (LRU) and garbage-collect unused keys after a while (React Query's `gcTime`).
- **Keys**: derive from all inputs (`['user', id, { include: 'teams' }]`), serialized deterministically.
- **Cancellation**: pass an `AbortSignal` to loaders; abort when no subscribers remain.
- **Errors**: don't cache failures (or cache briefly with backoff to avoid hammering).
- **Subscriptions**: UIs need to *re-render* when a background refresh lands, so a real cache exposes `subscribe(key, listener)`; then you've rebuilt React Query, which is the point to make in the interview.

> [!TIP]
> Saying "I'd use TanStack Query in production, and here's what it does internally" is a strong answer. It shows you know both the tool and the mechanics: deduped queries, `staleTime` vs `gcTime`, background refetch, invalidation, and cancellation.

### References

- [RFC 5861: stale-while-revalidate](https://www.rfc-editor.org/rfc/rfc5861)
- [TanStack Query: Important defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults)
- [TanStack Query: Query invalidation](https://tanstack.com/query/latest/docs/framework/react/guides/query-invalidation)

## Implement a type-safe event emitter (`on`, `off`, `once`, error isolation)
<!--
id: typed-event-emitter
level: senior
tags: event emitter, pub sub, typescript, machine coding
minutes: 12
-->

> [!PROMPT]
> Implement a type-safe `Emitter<Events>` with `on`, `off`, `once` and `emit`. `on` returns an unsubscribe function, and one listener throwing must not stop the others.
>
> **Test cases**
> - `on('saved', fn)` then `emit('saved', { id: 'a' })` calls `fn` with that payload; `emit('saved', 42)` is a compile error.
> - The function returned by `on` removes the listener; calling it twice is harmless.
> - `once` fires exactly once even if `emit` is called twice.
> - A listener added during `emit` doesn't run in that same emit; one removed during `emit` is safe.
> - Three listeners where the first throws → the other two still run and the error is reported (not swallowed silently).

> [!TLDR]
> Map each event name to a `Set` of listeners, typed by an event map interface so `emit('saved', payload)` checks the payload. `on` returns an unsubscribe function. Iterate over a **copy** of the listener set so listeners can unsubscribe during emit. Isolate listener errors so one failing listener doesn't stop the rest, and make `once` removable by the original function reference.

### Implementation

```ts
type Listener<T> = (payload: T) => void;

export class Emitter<Events extends object> {
  #listeners = new Map<keyof Events, Set<Listener<never>>>();
  #onceWrappers = new WeakMap<Listener<never>, Listener<never>>();

  on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void {
    let set = this.#listeners.get(event);
    if (!set) this.#listeners.set(event, (set = new Set()));
    set.add(listener);
    return () => this.off(event, listener);
  }

  once<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void {
    const wrapper: Listener<Events[K]> = (payload) => {
      this.off(event, listener);
      listener(payload);
    };
    this.#onceWrappers.set(listener, wrapper);
    return this.on(event, wrapper);
  }

  off<K extends keyof Events>(event: K, listener: Listener<Events[K]>): void {
    const set = this.#listeners.get(event);
    if (!set) return;
    const wrapper = this.#onceWrappers.get(listener);
    set.delete(wrapper ?? listener);
    set.delete(listener);
    if (set.size === 0) this.#listeners.delete(event);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.#listeners.get(event);
    if (!set) return;
    for (const listener of [...set]) {
      try {
        (listener as Listener<Events[K]>)(payload);
      } catch (error) {
        queueMicrotask(() => {
          throw error; // surfaces in error reporting without breaking other listeners
        });
      }
    }
  }
}

interface AppEvents {
  'doc:saved': { id: string; version: number };
  'session:expired': undefined;
}

const bus = new Emitter<AppEvents>();
const stop = bus.on('doc:saved', ({ id, version }) => console.log(id, version));
bus.emit('doc:saved', { id: 'a1', version: 3 });
bus.emit('doc:saved', { id: 'a1' }); // error: property 'version' is missing
stop();
```

> [!NOTE]
> Storing listeners of different payload types in one map forces one cast at the call site of `emit`. The type system can't express "the Set for key K holds listeners of `Events[K]`" in a single `Map`. The cast is private and guarded by the public signatures; callers never see it.

### Design questions to raise

- **Sync or async delivery?** Sync is predictable and easy to test; async (microtask) avoids re-entrancy surprises when a listener emits another event.
- **Memory leaks:** every `on` needs an owner that calls the returned unsubscribe (component cleanup, `AbortSignal`). Consider an `on(event, listener, { signal })` overload.
- **Should a global event bus exist?** In React apps, prefer explicit data flow (state, context, query cache). Buses are useful at the edges: cross-microfrontend messages, analytics, and integration with non-React code. Browsers also give you `EventTarget` + `CustomEvent` for free.

### References

- [MDN: EventTarget](https://developer.mozilla.org/en-US/docs/Web/API/EventTarget)
- [mitt (200-byte emitter)](https://github.com/developit/mitt)

## Deep clone with cycles, `Map`, `Set` and `Date`, and when to just use `structuredClone`
<!--
id: deep-clone-cycles
level: senior
tags: deep clone, structuredclone, recursion, cycles, machine coding
minutes: 12
-->

> [!PROMPT]
> Write `deepClone(value)` that handles nested objects, arrays, `Date`, `Map`, `Set` and circular references. Then say when you would not write it at all.
>
> **Test cases**
> - `const a = { n: 1 }; a.self = a; const b = deepClone(a);` → `b.self === b` and `b !== a`.
> - `deepClone(new Map([[{ k: 1 }, new Set([1])]]))` returns an equal but independent structure.
> - A `Date` clone is a different object with the same time; mutating the original array doesn't affect the copy.
> - Functions, class instances and DOM nodes: say what your version does, and compare with `structuredClone`.

> [!TLDR]
> Use `structuredClone` in production: it handles cycles, `Map`, `Set`, `Date`, `RegExp`, typed arrays, `Blob`s and errors, but not functions, DOM nodes, class prototypes or symbols (it returns plain objects). When asked to implement one, recurse with a `WeakMap` from original to copy (handles cycles and shared references), switch on type for built-ins, and preserve the prototype if required.

### Implementation

```ts
export function deepClone<T>(value: T): T {
  return cloneInner(value, new WeakMap());
}

function cloneInner<T>(value: T, seen: WeakMap<object, unknown>): T {
  if (typeof value !== 'object' || value === null) return value; // primitives & functions by reference

  const existing = seen.get(value);
  if (existing !== undefined) return existing as T;

  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof RegExp) return new RegExp(value.source, value.flags) as T;

  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    value.forEach((v, k) => copy.set(cloneInner(k, seen), cloneInner(v, seen)));
    return copy as T;
  }

  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    value.forEach((v) => copy.add(cloneInner(v, seen)));
    return copy as T;
  }

  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    value.forEach((item, i) => (copy[i] = cloneInner(item, seen)));
    return copy as T;
  }

  const copy = Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) continue;
    if ('value' in descriptor) descriptor.value = cloneInner(descriptor.value, seen);
    Object.defineProperty(copy, key, descriptor);
  }
  return copy;
}

const a: { name: string; self?: unknown; tags: Set<string> } = { name: 'a', tags: new Set(['x']) };
a.self = a;
const b = deepClone(a);
b.self === b;        // true: cycle preserved
b.tags !== a.tags;   // true
```

> [!NOTE]
> A generic clone function is one of the few places where `as T` is unavoidable: the function changes runtime representation in ways the type system can't follow. The assertions are contained and the public signature stays honest.

### Comparison

| Approach | Cycles | Map/Set/Date | Prototypes | Functions | Speed |
| --- | --- | --- | --- | --- | --- |
| `JSON.parse(JSON.stringify(x))` | Throws | Lost (Date → string) | Lost | Dropped | OK for small plain data |
| `structuredClone(x)` | Yes | Yes | Lost (plain objects) | Throws | Native, good |
| Custom (above) | Yes | Yes | Preserved | Shared by ref | Depends |
| Immer / structural sharing | n/a | Yes | Yes | n/a | Copies only what changed |

### The better question: do you need a deep clone?

In React/Redux code, deep cloning state is usually a smell: it breaks referential equality everywhere (every memoized selector and `React.memo` recomputes). Use **structural sharing**: copy only the path you change (`{ ...state, user: { ...state.user, name } }`) or Immer's `produce`.

### Edge cases

- Deep recursion on very deep structures can overflow the stack; an explicit stack/queue avoids it.
- Getters/setters: copying descriptors keeps accessors that may close over the original object.
- Frozen objects: copies keep non-writable descriptors; decide whether to `Object.freeze` copies too.

### References

- [MDN: structuredClone()](https://developer.mozilla.org/en-US/docs/Web/API/Window/structuredClone)
- [MDN: The structured clone algorithm](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm)
- [Immer](https://immerjs.github.io/immer/)

## Stale responses: cancel or ignore? Build a "latest wins" helper and know when to use each strategy
<!--
id: latest-wins-requests
level: senior
tags: race conditions, abortcontroller, switchmap, stale responses
minutes: 12
-->

> [!PROMPT]
> A search box and a filter panel both fire requests, and sometimes an old response arrives after a newer one and overwrites the UI. Build a `latest(fn)` helper that makes only the most recent call matter, and explain when you cancel versus when you ignore.
>
> **Test cases**
> - Call 1 (slow, 300 ms) then call 2 (fast, 50 ms) → call 1 resolves as `{ stale: true }`, call 2 as `{ stale: false, value }`.
> - The signal passed to call 1's function is aborted as soon as call 2 starts.
> - An error from a superseded call is reported as stale, not as a failure; a real error from the latest call propagates.
> - Discuss: when cancelling is unsafe (non-idempotent requests) and ignoring is the right choice.

> [!TLDR]
> When requests overlap (typeahead, filters, tab switches), older responses can arrive after newer ones. Two fixes: **ignore** stale results (compare a request id/version before applying) or **cancel** older requests (`AbortController`). Cancel when the work is expensive or has side effects you don't want; ignore when cancellation isn't possible. Combine both: abort the previous request *and* guard the write. This is RxJS's `switchMap` semantics; other strategies are `concatMap` (queue), `exhaustMap` (ignore new while busy) and `mergeMap` (all in parallel).

### A reusable helper

```ts
export function latest<A extends unknown[], R>(fn: (signal: AbortSignal, ...args: A) => Promise<R>) {
  let controller: AbortController | null = null;
  let version = 0;

  return async (...args: A): Promise<{ stale: false; value: R } | { stale: true }> => {
    controller?.abort(new DOMException('Superseded', 'AbortError'));
    const current = new AbortController();
    controller = current;
    const myVersion = ++version;
    try {
      const value = await fn(current.signal, ...args);
      return myVersion === version ? { stale: false, value } : { stale: true };
    } catch (error) {
      if (myVersion !== version) return { stale: true }; // superseded: swallow its abort/error
      throw error;
    }
  };
}

interface UserHit {
  id: string;
  name: string;
}

const searchUsers = latest(async (signal, query: string): Promise<UserHit[]> => {
  const response = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json(); // unchecked `any` from the network: validate here in production
});

input.addEventListener('input', async () => {
  const result = await searchUsers(input.value);
  if (!result.stale) renderResults(result.value);
});
```

### Choosing the strategy

| Situation | Strategy |
| --- | --- |
| Typeahead, filters, route data | switch (latest wins, cancel old) |
| Saving a document's edits in order | concat (queue; never reorder writes) |
| "Submit" button double-click | exhaust (ignore while in flight) or disable |
| Independent uploads | merge (parallel, maybe with a pool limit) |

> [!WARNING]
> Aborting a `fetch` stops the client from waiting; it doesn't undo a server-side mutation that already started. Never use "cancel the previous POST" as a consistency mechanism for writes; queue writes or use versioned updates (ETags, `If-Match`).

:::react
### In React

React Query cancels/ignores automatically by key. With plain effects, the cleanup function is your abort point:

```tsx
useEffect(() => {
  const controller = new AbortController();
  fetchUser(id, controller.signal).then(setUser, (error) => {
    if (!controller.signal.aborted) setError(error);
  });
  return () => controller.abort();
}, [id]);
```
:::

:::angular
### In Angular

RxJS makes the strategy a choice of operator, and `switchMap` implements "latest wins" with cancellation: when a new value arrives it unsubscribes from the previous inner observable, and `HttpClient` aborts the underlying request on unsubscribe.

```ts
protected readonly userId = signal('1');
protected readonly user = toSignal(
  toObservable(this.userId).pipe(switchMap((id) => this.http.get<User>(`/api/users/${id}`))),
);
```

The signal-native option is `resource()`, which re-runs its loader when its request signal changes, aborts the previous run through the `abortSignal` it passes in, and ignores stale results:

```ts
protected readonly user = resource({
  params: () => ({ id: this.userId() }),
  loader: ({ params, abortSignal }) => fetchUser(params.id, abortSignal),
});
// user.value(), user.isLoading(), user.error(), user.reload()
```

The other operators match the table: `concatMap` for ordered writes, `exhaustMap` for a submit button, `mergeMap` (with a concurrency argument) for parallel work. If you are using `fetch` directly inside an observable, return a teardown that aborts: `new Observable((s) => { const c = new AbortController(); /* ... */ return () => c.abort(); })`.
:::

:::vue
### In Vue

A watcher's cleanup is the abort point: Vue runs it before the next run and on unmount, so `onWatcherCleanup` (3.5+) or the `onCleanup` argument give you latest-wins with cancellation.

```ts
const user = shallowRef<User | null>(null);
const error = shallowRef<unknown>(null);

watch(
  () => props.id,
  (id) => {
    const controller = new AbortController();
    onWatcherCleanup(() => controller.abort()); // runs before the next id is handled, and on unmount
    fetchUser(id, controller.signal).then(
      (value) => (user.value = value),
      (reason) => {
        if (!controller.signal.aborted) error.value = reason;
      },
    );
  },
  { immediate: true },
);
```

Data libraries do this for you: TanStack Query for Vue passes an `AbortSignal` into `queryFn` and ignores superseded results by key, and `useFetch`/`useAsyncData` in Nuxt cancel when their reactive source changes. Cancellation does not undo a server-side write, so queue mutations or use versioned updates, as the warning above says.
:::

### References

- [MDN: AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController)
- [RxJS: switchMap](https://rxjs.dev/api/operators/switchMap)
- [React: Fetching data with effects (race conditions)](https://react.dev/learn/synchronizing-with-effects#fetching-data)

## Callbacks, callback hell and the event loop basics: how asynchronous code started
<!--
id: async-callbacks-basics
level: junior
tags: javascript, async, callbacks, callback hell, promises, fundamentals
minutes: 8
-->

> [!PROMPT]
> What is a callback? What is "callback hell", and how do promises and `async/await` improve it? Convert this nested code to `async/await`.
>
> ```js
> getUser(id, (err, user) => {
>   if (err) return handle(err);
>   getOrders(user.id, (err, orders) => {
>     if (err) return handle(err);
>     render(user, orders);
>   });
> });
> ```

> [!TLDR]
> A callback is a function passed to another function to be called later, which is how JavaScript handled asynchronous work before promises. Nesting callbacks makes control flow and error handling hard to follow (callback hell). Promises give one chainable object per operation with a single error channel, and `async/await` lets you write that chain like synchronous code with `try/catch`. Run independent calls in parallel with `Promise.all`, and remember that `await` pauses only the current async function, not the whole program.

### The conversion

```js
async function load(id) {
  try {
    const user = await getUser(id);
    const orders = await getOrders(user.id);
    render(user, orders);
  } catch (err) {
    handle(err);
  }
}
```

If two calls do not depend on each other, start them together:

```js
const [user, settings] = await Promise.all([getUser(id), getSettings(id)]);
```

### Why it matters

- Errors from any step land in the same `catch`.
- Sequential steps read top to bottom.
- Promisify old callback APIs with `util.promisify` or a small wrapper: `new Promise((resolve, reject) => cb((err, v) => err ? reject(err) : resolve(v)))`.

### Common mistakes

Forgetting `await` (you get a pending promise), using `await` inside `forEach` (it does not wait; use `for...of` or `Promise.all(array.map(...))`), and swallowing errors with an empty `catch`.

## Error handling in async code: unhandled rejections, `finally`, timeouts and error boundaries at the edges
<!--
id: async-error-handling
level: senior
tags: javascript, async, error handling, unhandled rejection, finally, timeout, abortsignal
minutes: 15
-->

> [!PROMPT]
> A background `fetch` fails silently in production and a promise rejection shows up only in the console. How do you design error handling for async code so failures are surfaced, retried or reported, and never swallowed?

> [!HINT]
> - Unhandled rejections and fire-and-forget promises.
> - Timeouts and cancellation.
> - What to catch locally and what to let bubble.

> [!TLDR]
> Every promise needs an owner that handles its rejection. Do not fire and forget: either `await` it inside a `try/catch`, return it to a caller who will, or attach `.catch` that reports the error. Add a global safety net (`unhandledrejection` in browsers, `process.on('unhandledRejection')` in Node) that logs to your error tracker, but treat it as a bug detector, not a handler. Add timeouts with `AbortSignal.timeout`, use `finally` for cleanup, convert error shapes at boundaries (HTTP status to typed errors), and catch only where you can do something useful (retry, fallback, user message); otherwise let it bubble.

### Patterns

```ts
// 1. No floating promises: handle or return
void sync().catch(report);                       // explicit fire-and-forget with a handler

// 2. Timeouts and cancellation
const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
if (!res.ok) throw new HttpError(res.status, await res.text());

// 3. Cleanup always runs
setLoading(true);
try { await save(); } finally { setLoading(false); }

// 4. Global safety net
window.addEventListener('unhandledrejection', (e) => report(e.reason));
```

### Where to catch

- **At the call site** when you have a recovery (retry, default value, inline error message).
- **At a boundary** (route, request handler, React error boundary plus a query library's error state) to show a consistent failure UI and report once.
- **Not** in the middle, where a bare `catch (e) { console.log(e) }` hides the failure from callers.

### Detecting the problem

Lint with `@typescript-eslint/no-floating-promises`, and test the failure path (reject the mocked call and assert the UI and reporting).

### Pitfalls

`Promise.all` rejecting while other tasks keep running (consider `allSettled` or cancellation); `catch` that rethrows a new error without the original `cause`; relying on `try/catch` around a function that returns a promise without awaiting it.

## A `TaskQueue` class that evolves: clear at N, priorities with a heap, failures, concurrency and private fields
<!--
id: async-task-queue-evolving
level: senior
tags: task queue, priority queue, heap, concurrency, retries, private fields, class design, machine coding
minutes: 25
-->

> [!PROMPT]
> Build a `TaskQueue` class. The interviewer adds one requirement at a time after you finish the previous one, so structure the code to absorb change.
>
> **Stages**
> 1. `enqueue(task)` returns a promise for the task's result. Tasks run one at a time, in order.
> 2. "When the 11th task is waiting, clear the queue." (Ask what that means before coding.)
> 3. Tasks have priorities: higher runs first, equal priorities stay first-in, first-out.
> 4. "A task fails: what happens?" Drop it, or retry it up to N times. The queue must keep going.
> 5. "Sequential or parallel?" Allow up to `concurrency` tasks at once.
> 6. Hide the internals behind private fields and a small public API.
>
> **Test cases**
> - Three 5 ms tasks run in order and their promises resolve with the right values.
> - Low, high, low, high, mid enqueued behind a running task run as high, high, mid, low, low.
> - 50 tasks of equal priority run in exactly the order they were added.
> - With `concurrency: 3` and 10 tasks, no more than 3 are ever running.
> - A task that throws rejects only its own promise; the next task still runs.

> [!TLDR]
> Start with an array and a loop that runs the next task when the previous one settles. Treat each new requirement as a decision to state out loud: for "clear at N", ask whether the Nth task counts, whether it still runs, and what happens to the promises of dropped tasks (reject them, never leave them pending). For priorities replace the array with a **binary max-heap**, and break ties with an insertion sequence number, because a heap is not stable on its own. For failures, wrap each task so a throw rejects only that task's promise (or retries it) and the slot is always released in `finally`. For parallelism, keep a `running` counter and a `drain()` loop that starts tasks while `running < concurrency`; sequential is just `concurrency = 1`. Finish with `#private` fields, input validation, and `size`, `running`, `clear` and `onIdle` as the public surface.

### Clarify before you code

The stage-2 wording is deliberately vague. State your reading and move on: "I will count tasks that are *waiting*, not running. When `enqueue` leaves the waiting list at `clearAt` or more, I drop every waiting task and reject their promises with `QueueClearedError`." The reported wording used 11; make it an option, not a literal in the code. Checking the length inside `enqueue` is the simplest approach, and the interviewer is looking for that decision, not the number.

### The final shape

```ts
export class QueueClearedError extends Error {
  constructor() {
    super('Task dropped: the queue was cleared before it started');
    this.name = 'QueueClearedError';
  }
}

export interface TaskQueueOptions {
  /** How many tasks may run at once. 1 = sequential. */
  concurrency?: number;
  /** When this many tasks are waiting (not running), drop all of them. */
  clearAt?: number;
  /** Extra attempts after the first failure. 0 = drop the task and move on. */
  retries?: number;
}

interface Entry {
  priority: number;
  seq: number; // insertion order: breaks ties so equal priorities stay FIFO
  run: () => unknown;
  resolve: (value: any) => void;
  reject: (reason: unknown) => void;
}

// A binary max-heap. Higher priority first; for equal priority, lower seq first.
class TaskHeap {
  #items: Entry[] = [];

  get size(): number {
    return this.#items.length;
  }

  #before(a: Entry, b: Entry): boolean {
    return a.priority !== b.priority ? a.priority > b.priority : a.seq < b.seq;
  }

  push(entry: Entry): void {
    const items = this.#items;
    items.push(entry);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.#before(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  pop(): Entry | undefined {
    const items = this.#items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let best = i;
        if (left < items.length && this.#before(items[left], items[best])) best = left;
        if (right < items.length && this.#before(items[right], items[best])) best = right;
        if (best === i) break;
        [items[i], items[best]] = [items[best], items[i]];
        i = best;
      }
    }
    return top;
  }

  clear(): Entry[] {
    return this.#items.splice(0);
  }
}

export class TaskQueue {
  #waiting = new TaskHeap();
  #running = 0;
  #seq = 0;
  #idleWaiters: Array<() => void> = [];
  readonly #concurrency: number;
  readonly #clearAt: number;
  readonly #retries: number;

  constructor({ concurrency = 1, clearAt = Infinity, retries = 0 }: TaskQueueOptions = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError('concurrency must be a positive integer');
    }
    this.#concurrency = concurrency;
    this.#clearAt = clearAt;
    this.#retries = retries;
  }

  get size(): number {
    return this.#waiting.size;
  }

  get running(): number {
    return this.#running;
  }

  enqueue<T>(task: () => T | Promise<T>, { priority = 0 }: { priority?: number } = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.#waiting.push({ priority, seq: this.#seq++, run: task, resolve, reject });
      this.#drain(); // start it now if a slot is free, so only truly waiting tasks are counted
      if (this.#waiting.size >= this.#clearAt) this.clear();
    });
  }

  clear(): void {
    for (const entry of this.#waiting.clear()) entry.reject(new QueueClearedError());
    this.#drain();
  }

  onIdle(): Promise<void> {
    if (this.#running === 0 && this.#waiting.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.#idleWaiters.push(resolve));
  }

  #drain(): void {
    while (this.#running < this.#concurrency && this.#waiting.size > 0) {
      const entry = this.#waiting.pop()!;
      this.#running++;
      void this.#execute(entry);
    }
    if (this.#running === 0 && this.#waiting.size === 0) {
      for (const resolve of this.#idleWaiters.splice(0)) resolve();
    }
  }

  async #execute(entry: Entry): Promise<void> {
    try {
      entry.resolve(await this.#attempt(entry.run));
    } catch (error) {
      entry.reject(error); // a failure rejects only this task's promise; the queue keeps going
    } finally {
      this.#running--;
      this.#drain();
    }
  }

  async #attempt(run: () => unknown): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.#retries; attempt++) {
      try {
        return await run();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }
}
```

### How each stage shows up in the code

- **Stage 1 and 5:** `#drain()` starts tasks while a slot is free. Sequential execution is the same loop with `concurrency = 1`, so you do not rewrite anything when the interviewer asks for parallel.
- **Stage 2:** `enqueue` calls `#drain()` first, so a task that can start immediately never counts as waiting, then checks `size >= clearAt`.
- **Stage 3:** the heap's comparison is `priority` first and `seq` second. Without `seq`, two tasks of equal priority can come out in any order, because a binary heap does not preserve insertion order.
- **Stage 4:** `#execute` catches the error and rejects that task's promise. `finally` always decrements `running` and drains, so one failure never stalls the queue. `retries: 0` means "drop it"; a positive number retries immediately.
- **Stage 6:** `#waiting`, `#running`, `#drain`, `#execute` and `#attempt` are private; callers can only use `enqueue`, `size`, `running`, `clear` and `onIdle`, and the constructor validates `concurrency`.

### Pitfalls

- **Pending promises:** clearing the queue without rejecting leaves callers waiting forever. Rejecting means callers must handle the rejection, or an unhandled-rejection warning appears; document that, or offer a "settled" mode.
- **Releasing the slot only on success:** a throw skips the `running--` and the queue slowly deadlocks. Use `finally`.
- **Running the task inside the promise executor:** if `run` throws synchronously the error must still become a rejection; `#attempt` is `async` and `await`s the call, so both sync throws and rejections are handled.
- **Unbounded retry:** an immediate retry loop hammers a failing service. Cap attempts and add backoff.
- **Starvation:** a steady stream of high-priority tasks can keep a low-priority one waiting forever.

### Complexity

`enqueue` and starting a task are `O(log n)` with the heap; `clear` is `O(n)`; memory is `O(n)` for waiting tasks.

### Follow-ups

- **"Retry with backoff?"** Wait `base * 2 ** attempt` plus random jitter between attempts, and retry only errors that are safe to retry (see the backoff question).
- **"Cancel a running task?"** Pass an `AbortSignal` into each task and abort it from `clear` (see the concurrency pool question).
- **"Pause and resume?"** Add a `#paused` flag that `#drain` checks; `resume()` calls `#drain()`.
- **"Prevent starvation?"** Aging: raise the effective priority of a task the longer it waits.
- **"Rate limit instead of concurrency limit?"** A limit on starts per time window is a token bucket, a different constraint from "at most N at once".
- **"How do you test it?"** Use tasks that resolve on a controllable promise (or fake timers) and assert on observed order and the maximum number running at once, not on elapsed time.

### References

- [MDN: Private class features](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes/Private_elements)
- [Wikipedia: Binary heap](https://en.wikipedia.org/wiki/Binary_heap)

Reported as a one-hour onsite coding round ("a task queue with follow-ups") in a candidate's LinkedIn write-up of a Netflix frontend loop; second-hand and unverified. The stages are paraphrased and extended here, and the code was tested against the cases above.

## Reshape flat API records into grouped totals and chart-ready series (and why the money math needs care)
<!--
id: async-flat-data-to-chart-series
level: junior
tags: reduce, group by, data transformation, charts, dashboards, floating point, maps, coding
minutes: 15
-->

> [!PROMPT]
> An analytics REST API returns a flat array of daily sales records, one row per region per day:
> `{ date: '2026-01-02', region: 'EMEA', revenue: 1200.5 }`.
> Write a function that transforms it into an object keyed by region, with the **total revenue** and the **list of dates** for each region, so a charting library can consume it. Then extend it to produce multi-series chart data.
>
> **Stages**
> 1. Group by region: `{ EMEA: { totalRevenue, dates }, APAC: { ... } }`.
> 2. Handle bad rows, duplicate days for the same region, and unsorted input.
> 3. Produce chart data: one shared, sorted x-axis (`labels`) and one `data` array per region, aligned to it, with gaps for missing days.

> [!HINT]
> **Also be ready for**
> - "Why is the total `5.300000000000001` instead of `5.3`?"
> - "What if a region is called `__proto__`?"
> - "What is the complexity?"

> [!TLDR]
> Make one pass over the array and accumulate into a `Map` per region, then convert it to the shape the chart needs. Add money as whole cents (`Math.round(revenue * 100)`) and divide once at the end, because binary floating point cannot represent values such as `0.1` exactly. Keep dates as ISO strings (they sort correctly as text and avoid time-zone bugs), de-duplicate them with a `Set`, and sort once. For multi-series charts, build one shared sorted `labels` axis and give every series a `data` array aligned to it, using `null` (not `0`) for a day with no data so the chart shows a gap. Skip or report malformed rows instead of letting `NaN` poison a total. The work is `O(n)` for the pass plus `O(d log d)` to sort `d` distinct dates.

### Stage 1 and 2: group, total and list dates

```js
function groupSalesByRegion(records) {
  const groups = new Map(); // a Map keeps keys such as "__proto__" safe while we build
  for (const { region, date, revenue } of records) {
    if (typeof region !== 'string' || typeof date !== 'string' || !Number.isFinite(revenue)) continue;
    const group = groups.get(region) ?? { totalCents: 0, dates: new Set() };
    group.totalCents += Math.round(revenue * 100); // add whole cents so 0.1 + 0.2 is exactly 0.30
    group.dates.add(date);
    groups.set(region, group);
  }
  return Object.fromEntries(
    [...groups].map(([region, { totalCents, dates }]) => [
      region,
      { totalRevenue: totalCents / 100, dates: [...dates].sort() }, // ISO dates sort correctly as strings
    ]),
  );
}

groupSalesByRegion([
  { date: '2026-01-02', region: 'EMEA', revenue: 0.2 },
  { date: '2026-01-01', region: 'EMEA', revenue: 0.1 },
  { date: '2026-01-01', region: 'APAC', revenue: 1200.5 },
]);
// { EMEA: { totalRevenue: 0.3, dates: ['2026-01-01', '2026-01-02'] },
//   APAC: { totalRevenue: 1200.5, dates: ['2026-01-01'] } }
```

You can write the loop as `reduce` if the interviewer asks; the structure is the same (see the `reduce` histogram question). A loop with an early `continue` for bad rows reads more clearly here.

### Why cents

`0.1 + 0.2` is `0.30000000000000004` in JavaScript, and totals over thousands of rows drift in the same way. Adding whole cents keeps the arithmetic in exact integers. State your assumption: revenue arrives in major units with at most two decimals. If the API can return minor units (integers), use them directly and skip the rounding. For other currencies the number of decimals differs, and for money that really matters, use integers or a decimal library on the server.

### Why `Map` and `Object.fromEntries`

Accumulating into a plain object with `groups[region] ??= ...` fails for a region named `constructor` (inherited) and misbehaves for `__proto__`. A `Map` has none of those problems. `Object.fromEntries` then creates ordinary own properties, including one named `__proto__`, so the result is safe to hand to the chart library.

### Stage 3: chart-ready series

Charting libraries want one shared x-axis and aligned data arrays:

```js
function toChartSeries(records) {
  const byRegion = new Map(); // region -> Map(date -> cents)
  const allDates = new Set();
  for (const { region, date, revenue } of records) {
    if (typeof region !== 'string' || typeof date !== 'string' || !Number.isFinite(revenue)) continue;
    const byDate = byRegion.get(region) ?? new Map();
    byDate.set(date, (byDate.get(date) ?? 0) + Math.round(revenue * 100));
    byRegion.set(region, byDate);
    allDates.add(date);
  }
  const labels = [...allDates].sort(); // one shared x-axis for every series
  const series = [...byRegion].map(([name, byDate]) => ({
    name,
    data: labels.map((day) => (byDate.has(day) ? byDate.get(day) / 100 : null)), // null = no data, not zero
  }));
  return { labels, series };
}

// { labels: ['2026-01-01', '2026-01-02', '2026-01-03'],
//   series: [{ name: 'EMEA', data: [5.1, 0.2, null] }, { name: 'APAC', data: [1200.5, null, 99.99] }] }
```

Two details worth saying out loud: a missing day is `null` (a gap), not `0` (a real zero sale), and several records for the same region and day are summed into one point.

### Dates

Keep the API's `YYYY-MM-DD` strings as keys. Parsing them with `new Date('2026-01-01')` treats them as UTC midnight, and formatting in a local time zone can then show the previous day. If you must fill every calendar day between the first and last label, generate the days with UTC date arithmetic and format them back to ISO strings.

### Edge cases and follow-ups

- **Bad rows:** missing region, a non-numeric revenue, a negative value (refunds?). Skip silently, count and report them, or throw. Say which and why.
- **Empty input:** returns `{}` for grouping and `{ labels: [], series: [] }` for the chart.
- **Large input:** still `O(n)`. Stream or aggregate on the server if the response is huge.
- **"Show only the top 5 regions."** Sort the series by total and slice; group the rest as "Other".
- **"Add a second metric (units sold)."** Accumulate an object per cell instead of a number.
- **"Where should this run?"** Server-side aggregation is better for big data; keep the client transform for shaping and small sets.

### References

- [MDN: Map](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map)
- [MDN: Object.fromEntries()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/fromEntries)
- [MDN: Number.EPSILON and floating-point precision](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/EPSILON)

Reported as a practical JavaScript coding question in a shared dashboard-developer interview paper (second-hand; source unverified). The solution and tests are my own.

## Write an immutable `deepMerge` for default and user config: arrays, `null`, `undefined` and `__proto__`
<!--
id: deep-merge-config
level: senior
tags: deep merge, immutability, recursion, config, prototype pollution, structural sharing, coding
minutes: 15
-->

> [!PROMPT]
> Dashboard widgets have a nested default configuration object, and users save partial overrides. Write a recursive `deepMerge(defaults, overrides)` that returns the merged configuration **without mutating** either input.
>
> **Decide and state**
> - What happens to arrays: replace, concatenate, or merge by index?
> - What do `null` and `undefined` in the override mean?
> - What counts as an object that should be merged (plain objects only)?
> - What if the overrides come from untrusted JSON containing `__proto__`?
>
> **Check cases**
> - `deepMerge({ legend: { show: true, position: 'bottom' } }, { legend: { position: 'top' } })` keeps `show: true`.
> - After merging, `defaults` is unchanged.

> [!TLDR]
> Recurse only when both sides are plain objects; everything else (arrays, `Date`, `Map`, class instances, primitives, `null`) is a value, so the override simply replaces the default. Build a new object at every level you merge (`{ ...base }`) and never assign into the inputs. Treat `undefined` as "not provided" so the default survives, and `null` as an explicit choice that overrides. Replacing arrays is the least surprising default for settings; say that concatenation or merge-by-index are options you would add behind a flag. Untouched branches can be shared with the defaults (structural sharing), which is cheap but means a consumer must not mutate the result, so freeze defaults or clone if they might. For untrusted JSON, skip the special prototype key so a crafted override cannot change an object's prototype.

### A solution

```js
const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

function deepMerge(base, override) {
  if (override === undefined) return base; // "not provided" keeps the default
  if (!isPlainObject(base) || !isPlainObject(override)) return override; // arrays, Dates, null and primitives replace
  const result = { ...base };
  for (const key of Object.keys(override)) {
    if (key === '__proto__') continue; // an own "__proto__" from JSON.parse would swap the prototype if assigned
    result[key] = deepMerge(base[key], override[key]);
  }
  return result;
}

const defaults = { title: 'Sales', legend: { show: true, position: 'bottom' }, colors: ['a', 'b'], cache: null };
deepMerge(defaults, { legend: { position: 'top' }, colors: ['z'], cache: { ttl: 60 } });
// { title: 'Sales', legend: { show: true, position: 'top' }, colors: ['z'], cache: { ttl: 60 } }
```

### Why each decision

- **New object per merged level:** `{ ...base }` copies the first level, and the recursive call replaces only the keys that were overridden. Inputs are never written to, which you can prove with a test that deep-freezes both arguments.
- **Plain objects only:** merging a `Date`, `Map`, `Set` or class instance key by key would produce a broken half-object. Replacing them keeps them whole.
- **Arrays replace:** `colors: ['z']` means "use these colors", not "append to the default palette". Merge by index is almost never what a user expects, because removing an item shifts everything.
- **`undefined` versus `null`:** `JSON.stringify` drops `undefined` values, and UI forms often leave fields `undefined` when untouched, so it must not wipe a default. `null` is a deliberate value ("no cache"), so it overrides.
- **Base is not an object:** if the default is a primitive or `null` and the override is an object, the override wins, which is how `cache: null` becomes `{ ttl: 60 }`.

### Structural sharing

Branches that the override does not touch are the same objects in the result as in the defaults (`merged.b === defaults.b`). That is fast and fine for read-only configuration. If a consumer might mutate the result, freeze the defaults in development or clone the result (`structuredClone`). State that trade-off instead of silently promising isolation.

### The `__proto__` question

`JSON.parse('{"__proto__": {"polluted": true}}')` creates an own property literally named `__proto__`. A naive merge that does `result[key] = ...` for that key invokes the prototype setter on `result`, changing its prototype; a naive merge that recurses into the shared prototype can reach `Object.prototype` and pollute every object in the process. Skipping `__proto__` avoids the first problem, and recursing only into own properties of plain objects avoids the second. A stricter implementation also skips `constructor` and `prototype`, or builds results with `Object.create(null)`, or validates overrides against a schema before merging.

### Pitfalls

Merging with `Object.assign` or the spread operator (shallow, so nested defaults vanish), recursing into arrays and mangling them, mutating the defaults (`defaults.legend.position = 'top'`) so the next widget sees the change, treating `null` like `undefined`, and recursing on a `Date` and producing `{}`.

### Follow-ups

- **"Handle cycles?"** Track visited pairs in a `WeakMap`, or reject cyclic input; configuration data from JSON cannot contain cycles.
- **"Make it variadic?"** `deepMerge(a, b, c)` as a left fold: `[b, c].reduce(deepMerge, a)`.
- **"TypeScript signature?"** A `DeepPartial<T>` override type: `type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T`, and return `T`.
- **"Use a library?"** Lodash `merge` mutates its first argument (use `merge({}, a, b)`) and merges arrays by index, which is often not what you want. Know the behavior of whatever you adopt.
- **"Related question?"** See the deep clone question for cloning without sharing.

### References

- [MDN: Object.getPrototypeOf()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/getPrototypeOf)
- [MDN: structuredClone()](https://developer.mozilla.org/en-US/docs/Web/API/Window/structuredClone)
- [OWASP: Prototype Pollution Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Prototype_Pollution_Prevention_Cheat_Sheet.html)

Reported as a practical JavaScript coding question ("deep merge default widget configuration") in a shared dashboard-developer interview paper (second-hand; source unverified). The solution and tests are my own.

## An error thrown inside an asynchronous callback escapes the surrounding try/catch. Why, and where should it be handled?
<!--
id: async-try-catch-callback-errors
level: junior
tags: javascript, async, errors, try-catch, promises, callbacks, event-loop
minutes: 10
-->

> [!PROMPT]
> `try { setTimeout(() => { throw new Error('late'); }, 0); } catch (e) { handle(e); }` never reaches `handle`, and the error shows up as an uncaught exception. Explain why, then show every place the error can be handled correctly, including a small `safe(fn, onError)` wrapper.
>
> **Requirements**
> - Explain the call stack and why `try/catch` only covers synchronous code that runs inside the block.
> - Show the fixes: catch inside the callback, wrap in a promise and `await`, and handle rejections.
> - Name the missing-`await` variant of the same bug.

> [!TLDR]
> `try/catch` guards the call stack that is running while the block executes. `setTimeout` only registers the callback and returns; the `try` block has finished long before the timer fires, and the callback later runs on a fresh, empty stack with no surrounding `catch`. So the error goes to the global handler. Fix it by handling the error where it is thrown (a `try/catch` inside the callback), by turning the callback into a promise and using `await` inside `try`, or by routing everything through one `safe(fn, onError)` wrapper. The same bug appears when you forget to `await` or `return` a promise inside `try`, and a throw inside a timer inside a promise executor is not converted to a rejection.

### Why the catch is skipped

```js
try {
  setTimeout(() => { throw new Error('late'); }, 0);
} catch (e) {
  console.log('never runs');
}
// 1. setTimeout registers the callback and returns; the try block ends.
// 2. Later the event loop runs the callback on an empty call stack.
// 3. The throw finds no catch on that stack, so it becomes an uncaught exception
//    (window.onerror in the browser, 'uncaughtException' in Node).
```

The same holds for event handlers, `XMLHttpRequest` callbacks, `EventEmitter` listeners registered with `on`, and any callback API: the code that registers the callback is not on the stack when it runs.

### Fix 1: handle it where it is thrown

```js
setTimeout(() => {
  try {
    riskyWork();
  } catch (e) {
    reportError(e);
  }
}, 0);
```

### Fix 2: promisify, then `await` inside `try`

```js
const failAfter = (ms) =>
  new Promise((_, reject) => setTimeout(() => reject(new Error('rejected')), ms));

try {
  await failAfter(10);
} catch (e) {
  console.log(e.message); // 'rejected'
}
```

The timer callback must call `reject`. A plain `throw` inside it is still uncaught even though it sits inside `new Promise(...)`, because the executor has already returned by then:

```js
new Promise((resolve) => {
  setTimeout(() => { throw new Error('in timer'); }, 0); // still uncaught, promise never settles
});

new Promise(() => { throw new Error('sync in executor'); }); // this one IS turned into a rejection
```

### The same bug without a timer: missing `await`

```js
async function task() { throw new Error('task failed'); }

async function buggy() {
  try { task(); }            // promise created, not awaited: catch is skipped
  catch { console.log('never runs'); }
}                            // later: unhandledrejection

async function fixed() {
  try { await task(); }      // await rethrows the rejection inside the try
  catch (e) { return e.message; }
}
```

`return task()` inside `try` has the same flaw (the catch does not see it); use `return await task()` when the `catch` or `finally` must run for it.

### One handling point: `safe`

```js
const safe = (fn, onError) => (...args) => {
  try {
    const result = fn(...args);
    return result instanceof Promise ? result.catch(onError) : result;
  } catch (e) {
    onError(e);
  }
};

button.addEventListener('click', safe(async () => { await save(); }, showToast));
```

This covers both a synchronous throw and an async rejection from a handler. Keep a last-resort net as well:

- Browser: `window.addEventListener('error', ...)` and `'unhandledrejection'`.
- React: an error boundary catches render errors only, **not** errors in event handlers or timers.
- Node: `process.on('uncaughtException')` and `'unhandledRejection'` for logging, then exit.

### Follow-ups

- **"Does `.then(...).catch(...)` catch a throw in the `then` callback?"** Yes; a throw inside a promise callback becomes a rejection of the returned promise.
- **"What about `Promise.all`?"** The first rejection rejects the whole thing; the others are still running and their rejections are handled (silently), so use `Promise.allSettled` when you need every outcome.
- **"Why not wrap the whole app in one try/catch?"** It sees only synchronous errors during startup; the global handlers are the correct net.

### References

- [MDN: try...catch](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/try...catch)
- [MDN: unhandledrejection event](https://developer.mozilla.org/en-US/docs/Web/API/Window/unhandledrejection_event)
- [Node.js: Process events](https://nodejs.org/api/process.html#process-events)

Appears in a shared list of JavaScript scenario prompts (second-hand; source unverified). The explanation and code are my own and were run in Node.

## Preventing and cancelling duplicate API requests: in-flight sharing, `AbortController`, submit guards and idempotency keys
<!--
id: duplicate-api-requests
level: senior
tags: async, fetch, abortcontroller, deduplication, idempotency, switchmap, race conditions
minutes: 20
-->

> [!PROMPT]
> Explain and implement approaches to prevent or cancel duplicate API requests: a user double-clicks Save, two components ask for the same data, and a search box fires a request per keystroke.

> [!HINT]
> - Three different problems: identical requests at the same time, a newer request replacing an older one, and a click happening twice.
> - What does aborting a `fetch` do to the server?
> - How can the server protect itself when the client cannot?

> [!TLDR]
> Pick the tool that matches the problem. Identical reads at the same time: keep a map of in-flight promises keyed by method and URL and return the existing promise (deduping). A newer request should replace an older one (search, filters): abort the previous with `AbortController` and ignore its result (latest wins). A button pressed twice: disable it and guard with a busy flag (exhaust). Retried or double-submitted writes: send an idempotency key so the server executes it once. Aborting only stops the client waiting; the server may still process the request, which is why writes need server-side protection.

### 1. Share the in-flight request (dedupe)

```js
const inflight = new Map();

function dedupedFetch(url, init) {
  const key = (init?.method ?? 'GET') + ' ' + url;
  const existing = inflight.get(key);
  if (existing) return existing;               // everyone gets the same promise
  const promise = fetch(url, init)
    .then((res) => res.json())
    .finally(() => inflight.delete(key));      // after it settles, the next call is a real request
  inflight.set(key, promise);
  return promise;
}

const [a, b] = await Promise.all([dedupedFetch('/api/user'), dedupedFetch('/api/user')]);
// one network request, two consumers
```

Only dedupe reads (GET); sharing a POST would silently drop a second, intentional write. Libraries such as TanStack Query and SWR do this per query key and add a cache and a stale time on top.

### 2. Cancel the previous request (latest wins)

```js
function latest(fn) {
  let controller;
  return async (...args) => {
    controller?.abort();                       // cancel whatever was still in flight
    controller = new AbortController();
    try {
      return await fn(controller.signal, ...args);
    } catch (error) {
      if (error.name === 'AbortError') return undefined;   // expected, not a failure
      throw error;
    }
  };
}

const search = latest(async (signal, q) => (await fetch(`/api/search?q=${q}`, { signal })).json());
```

This is `switchMap` in RxJS and the cleanup function of a React effect (`return () => controller.abort()`). Pair it with a debounce so fewer requests start at all. If cancelling is not possible (a library call without a signal), ignore stale results by comparing a request counter before writing state.

### 3. Block repeated actions (exhaust)

```js
function exhaust(fn) {
  let busy = false;
  return async (...args) => {
    if (busy) return;                          // ignore clicks while a save is running
    busy = true;
    try { return await fn(...args); } finally { busy = false; }
  };
}
```

Disable the button too (`aria-disabled` and a spinner), but keep the guard in code: a disabled attribute updates on the next render, and Enter in a form can submit twice before it does. This is `exhaustMap`; `concatMap` instead queues them in order.

### 4. Make writes safe on the server (idempotency)

```js
const key = crypto.randomUUID();                // one key per user intent, reused on retries
await fetch('/api/payments', {
  method: 'POST',
  headers: { 'Idempotency-Key': key, 'Content-Type': 'application/json' },
  body: JSON.stringify(order),
});
```

The server stores the result under that key and returns it again if it sees the key twice, so retries, double clicks and flaky networks do not charge twice.

### Which one

| Situation | Use |
|---|---|
| Same GET from several components | Dedupe in flight (and cache) |
| Typeahead, filters, tab switching | Abort previous, plus debounce |
| Save, submit, pay | Busy guard plus idempotency key |
| Long list that loads pages | Abort when the view is left; keep pages that finished |

### Things to say out loud

- Aborting rejects with `AbortError` (or the signal's `reason`); treat it as normal flow and never show it as an error.
- `AbortSignal.timeout(ms)` gives a timeout, and `AbortSignal.any([a, b])` combines a user cancel with a timeout.
- Cancelling does not undo a write that already reached the server.
- Dedupe by a stable key: sort query parameters, include headers that change the response (such as `Accept-Language`).

### References

- [MDN: AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController)
- [IETF: The Idempotency-Key HTTP Header Field](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/)

Appears in an interview write-up shared online (second-hand; source unverified). The explanation and code are my own; the helpers were run in Node against a local server.

## Clear all pending `setTimeout`s: instrument the platform, track ids, and know the brute-force trick
<!--
id: js-clear-all-timeouts
level: senior
tags: javascript, settimeout, setinterval, monkey patching, timers, cleanup, wrapping apis, testing
minutes: 12
-->

> [!PROMPT]
> Write `clearAllTimeouts()` that cancels every timer that is still pending. The browser gives you no list of them. How do you build it safely, what about `setInterval` and timers that already fired, and how do you undo it?

> [!HINT]
> - `setTimeout` returns an id, but nothing lets you ask "which ids are still pending".
> - If you cannot ask the platform, record the ids yourself by wrapping `setTimeout`.
> - When does an id stop being pending? Think about a timer that fired and one that was cleared by hand.

> [!TLDR]
> There is no API that lists pending timers, so you instrument the platform: wrap `setTimeout` (and `setInterval`) to record every returned id in a `Set`, remove the id when the callback starts, and also wrap `clearTimeout` and `clearInterval` so manual clears are forgotten too (otherwise the set leaks). `clearAll()` clears every recorded id; timeout and interval ids share one id pool, so `clearTimeout` works for both. Keep the originals so you can restore them. A browser-only shortcut is to create one new timer and clear every integer id from that value down to zero, but it relies on ids being small increasing integers (true in browsers and jsdom, false in Node, where ids are objects) and it also kills timers that belong to other code. Prefer a scoped tracker you pass around over patching globals in production code.

### The tracker

```js
function createTimerTracker(target = globalThis) {
  const orig = {
    setTimeout: target.setTimeout, clearTimeout: target.clearTimeout,
    setInterval: target.setInterval, clearInterval: target.clearInterval,
  };
  const pending = new Set();

  target.setTimeout = (fn, ms, ...args) => {
    const id = orig.setTimeout.call(target, (...a) => {
      pending.delete(id);              // once it starts, a timeout is no longer pending
      fn(...a);
    }, ms, ...args);
    pending.add(id);
    return id;
  };
  target.setInterval = (fn, ms, ...args) => {
    const id = orig.setInterval.call(target, fn, ms, ...args);
    pending.add(id);                   // an interval stays pending until it is cleared
    return id;
  };
  const untrack = (clear) => (id) => { pending.delete(id); return clear.call(target, id); };
  target.clearTimeout = untrack(orig.clearTimeout);
  target.clearInterval = untrack(orig.clearInterval);

  return {
    get size() { return pending.size; },
    clearAll() {
      for (const id of [...pending]) orig.clearTimeout.call(target, id);   // one id pool serves both kinds
      pending.clear();
    },
    restore() { Object.assign(target, orig); pending.clear(); },
  };
}
```

Install it before the code you want to control runs: timers created earlier are not tracked.

### What I checked

I ran it in Node: after scheduling three timeouts, one of which I cleared by hand, and one interval, `size` was 3 (the manual clear was forgotten, so no leak); after `clearAll()` it was 0 and nothing fired during the next 50 ms. A timeout that had already fired left the set. A timer scheduled after `clearAll()` still ran, and `restore()` put the original functions back.

### The brute-force alternative (browsers only)

```js
const newest = setTimeout(() => {}, 0);
for (let i = newest; i >= 0; i--) clearTimeout(i);
```

In jsdom, where ids are numbers (I saw `1` and `2`), this cancelled three pending timers. It needs no setup and also catches timers created before you started, but it is a hack: the spec does not promise increasing integers, it cancels timers owned by libraries and frameworks, and it does nothing in Node, where `setTimeout` returns an object.

### Design points

- **Why not just keep your own ids?** Timers created by code you do not control (a library, an old component) never enter your list. Wrapping the global is the only way to see them.
- **Scope instead of global patching:** hand components a tracker (`tracker.setTimeout`) or use `AbortSignal` so cleanup is explicit; patching globals is fine for test setup and debugging, risky in production.
- **React:** return a cleanup function from `useEffect` that clears the timer; do not rely on a global sweep.
- **Tests:** Jest and Vitest fake timers (`vi.useFakeTimers()`, `vi.clearAllTimers()`) already do this and let you advance time deterministically.
- **`requestAnimationFrame`, `requestIdleCallback`, promises and `queueMicrotask`** are separate queues; a timer sweep does not stop them (`cancelAnimationFrame` needs its own tracking, and a microtask cannot be cancelled).
- **Wrapper pitfalls:** preserve the return value and extra arguments, bind `this` to the right target, and do not swallow errors thrown by the callback.

### Follow-ups

- **"What if the callback throws?"** The id was already removed when the callback started, so the set stays correct; the error propagates as usual.
- **"Why `[...pending]` before looping?"** The wrapped functions mutate the set; copying is a defensive habit, even though clearing via the original function would not.
- **"How would you do the same for event listeners?"** Wrap `addEventListener`, or use one `AbortController` and pass `{ signal }` to every listener so one `abort()` removes them all.

### References

- [MDN: setTimeout()](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout)
- [HTML Standard: Timers](https://html.spec.whatwg.org/multipage/timers-initialization.html#timers)
- [Node.js: Timers](https://nodejs.org/api/timers.html)

Appears in an interview write-up shared online (second-hand; source unverified). The tracker was run on Node 22 and the brute-force loop in jsdom.

## Filter an object of arrays by another object of arrays: semantics first, then the prototype traps
<!--
id: js-filter-object-of-arrays
level: junior
tags: javascript, objects, arrays, filtering, set, hasown, prototype, requirements, edge cases
minutes: 10
-->

> [!PROMPT]
> Given `data = { color: ['red', 'blue'], size: ['s', 'm', 'l'] }` and `criteria = { color: ['red'] }`, return a new object keeping only the values each criteria list allows. What questions do you ask first, and what edge cases break the obvious solution?

> [!HINT]
> - Ask what a key with no criteria should do, and what an empty allow-list means.
> - Should the result share arrays with the input?
> - What does `criteria[key]` return for a key such as `constructor`?

> [!TLDR]
> Clarify the semantics before coding: a key missing from `criteria` keeps all its values (or drops the key, if the interviewer wants that), an empty allow-list keeps nothing, and the input must not be mutated. The straightforward loop (`for...in`, `criteria[key]`, `includes`) works on the example but has three problems: `criteria[key]` reads inherited properties, so a data key named `constructor` finds `Object` and throws `allowed.includes is not a function`; `for...in` also visits inherited enumerable keys; and `includes` inside `filter` is O(n times m). Use `Object.keys`, `Object.hasOwn(criteria, key)` and a `Set` of allowed values.

### The obvious version, and where it breaks

```js
function naive(data, criteria) {
  const out = {};
  for (const key in data) {
    const allowed = criteria[key];
    if (!allowed) { out[key] = data[key]; continue; }
    out[key] = data[key].filter((v) => allowed.includes(v));
  }
  return out;
}
```

I ran it: the sample gives `{ color: ['red'], size: ['s', 'm', 'l'] }`. Then:

- `naive({ constructor: [1, 2] }, {})` throws `TypeError`, because `({}).constructor` is the `Object` function, which is truthy but has no `includes`.
- `naive(Object.create({ inherited: [1] }), {})` returns the inherited key too, because `for...in` walks the prototype chain.
- On two 20,000-item lists it took 235 ms, against 4 ms for the `Set` version below.

### A hardened version

```js
function filterBy(data, criteria, { onMissing = 'keep' } = {}) {
  const out = {};
  for (const key of Object.keys(data)) {                       // own enumerable keys only
    const list = data[key];
    if (!Object.hasOwn(criteria, key)) {                        // no rule for this key
      if (onMissing === 'keep') out[key] = list.slice();        // copy so callers cannot mutate the input through the output
      continue;                                                 // 'drop': leave the key out
    }
    const allowed = new Set(criteria[key]);                     // O(1) membership
    out[key] = list.filter((v) => allowed.has(v));              // an empty allow-list keeps nothing
  }
  return out;
}
```

Results I checked:

```js
filterBy(data, { color: ['red'] })                    // { color: ['red', 'red'], size: [...], brand: [...] }  (duplicates kept)
filterBy(data, { color: ['red'] }, { onMissing: 'drop' }) // { color: ['red', 'red'] }
filterBy(data, { color: [] }).color                   // []
filterBy({ constructor: [1, 2] }, {})                 // { constructor: [1, 2] }
filterBy({ n: [NaN, 0, -0] }, { n: [NaN] }).n         // [NaN]   (Set and includes both use SameValueZero)
```

Pushing onto a returned array did not change the input, and the input object was unchanged after every call.

### Questions worth asking aloud

- **Missing criteria key:** keep, or drop? State your default and make it an option.
- **Empty allow-list:** keep nothing (the logical reading) or treat it as "no filter"? UIs often mean the second one for an empty multi-select, so ask.
- **Order and duplicates:** `filter` preserves both; say so.
- **Values that are objects:** `Set` and `includes` compare by reference; would they need an id or a deep comparison?
- **Case-insensitive or partial matches?** Normalize the values first.
- **Is this a row filter?** "Rows where every field matches" is a different problem: rows are objects, and the rule is `rows.filter(r => Object.entries(criteria).every(([k, list]) => list.includes(r[k])))`.

### Complexity

With `n` total values and `m` total allowed values: building the sets is O(m), filtering is O(n), so O(n + m) in total; the `includes` version is O(n times m) in the worst case. Extra space is O(n) for the output plus O(m) for the sets.

### Follow-ups

- **"What if `data` has `__proto__` as an own key?"** Assigning `out['__proto__'] = ...` on a plain object sets its prototype instead of creating a key; build `out` with `Object.create(null)` or use `Object.fromEntries` if that matters.
- **"What if the lists are huge?"** Build each `Set` once, and stream or paginate if memory is a concern.
- **"How would you type it in TypeScript?"** `<T extends Record<string, readonly unknown[]>>(data: T, criteria: Partial<{ [K in keyof T]: readonly T[K][number][] }>) => T`.

### References

- [MDN: Object.hasOwn()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/hasOwn)
- [MDN: for...in and inherited properties](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/for...in#iterating_over_inherited_properties)

Appears in an interview write-up shared online (second-hand; source unverified). Every behaviour above was run on Node 22, including the two failures of the naive version and the timing.

## Implement `classNames()` (`clsx`): strings, numbers, arrays and objects, and the traps
<!--
id: js-classnames-utility
level: junior
tags: javascript, classnames, clsx, utilities, recursion, falsy values, prototype, react
minutes: 10
-->

> [!PROMPT]
> Implement `classNames(...args)` like the `classnames` and `clsx` packages: `classNames('btn', { active: true, hidden: false }, ['x', 0])` returns `'btn active x'`. How are falsy values, nested arrays and objects treated, and what would you test?

> [!HINT]
> - Decide what each type contributes: string, number, array, object, everything else.
> - Falsy values are skipped; what about the number `0`?
> - For objects, is it the key or the value that matters, and does the value have to be exactly `true`?

> [!TLDR]
> Walk the arguments and append: strings and non-zero numbers as they are, arrays by processing their items (recursively, to any depth), objects by appending the keys whose values are truthy, and skip everything falsy (`false`, `null`, `undefined`, `0`, `''`, `NaN`). Join with a single space. Use `Object.keys` rather than `for...in` so inherited keys never leak, and prefer an explicit stack over recursion or `flat(Infinity)` if depth might be hostile. I ran my version against both the `clsx` and `classnames` packages on 3,000 random inputs and found 0 differences.

### Implementation

```js
function classNames(...args) {
  const out = [];
  const stack = [...args].reverse();                          // explicit stack: no recursion limit, no flat() copy
  while (stack.length) {
    const a = stack.pop();
    if (!a) continue;                                         // false, null, undefined, 0, '', NaN
    const type = typeof a;
    if (type === 'string' || type === 'number') out.push(String(a));
    else if (Array.isArray(a)) { for (let i = a.length - 1; i >= 0; i--) stack.push(a[i]); }   // reversed, so order stays left to right
    else if (type === 'object') { for (const k of Object.keys(a)) if (a[k]) out.push(k); }
  }
  return out.join(' ');
}
```

### Behaviour I tested

```js
classNames('btn', { active: true, hidden: false }, ['x', 0])  // 'btn active x'
classNames('a', null, undefined, false, '', 0, NaN, 'b')       // 'a b'
classNames('a', ['b', ['c', { d: true, e: 0 }]], 'f')          // 'a b c d f'
classNames(5, 0, -1)                                           // '5 -1'
classNames()                                                   // ''
classNames({ 'is-open': 'yes', hidden: '' })                   // 'is-open'   (truthy, not === true)
```

A 100,000-level nested array returned `'x'` without a stack overflow.

### The shorter version and its trap

```js
for (const a of args.flat(Infinity)) { ...; else if (typeof a === 'object') for (const k in a) if (a[k]) out.push(k); }
```

This is fine for ordinary input, but `for...in` includes inherited enumerable properties: for an object created with `Object.create({ leaked: true })` plus an own `own: true`, it returned `'own leaked'` while the `Object.keys` version returned `'own'`. `flat(Infinity)` also makes a full copy of the arguments before doing any work.

### What to test

Each type, falsy values, nesting, ordering, empty input, objects with truthy non-boolean values, inherited keys, and deep nesting. A differential test against `clsx` is cheap and catches surprises.

### Design discussion

- **Deduplication:** the real libraries do not dedupe (`classNames('a', 'a')` is `'a a'`); you can add a `Set`, but say that it changes the contract.
- **Tailwind conflicts:** `clsx` only concatenates; `tailwind-merge` resolves conflicting utilities such as `p-2` and `p-4`; many codebases combine them as `cn(...)`.
- **Performance:** class strings are built on every render of every component; avoid intermediate arrays on hot paths and memoize when inputs are stable.
- **Why a number is allowed:** it matches `classnames`; `0` is skipped because it is falsy.
- **TypeScript:** `type ClassValue = string | number | null | undefined | boolean | ClassValue[] | Record<string, unknown>`.

### Follow-ups

- **"What about `Symbol` or `bigint` arguments?"** Not part of the contract; ignoring them (or throwing) must be a decision, not an accident.
- **"Can you make it faster than building an array and joining?"** String concatenation with a separator flag works and avoids the array; measure before changing.
- **"How is this different from a template literal?"** `` `btn ${active ? 'active' : ''}` `` leaves stray spaces and gets unreadable with several conditions.

### References

- [`clsx` on GitHub](https://github.com/lukeed/clsx)
- [`classnames` on GitHub](https://github.com/JedWatson/classnames)
- [MDN: Object.keys()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/keys)

Appears in an interview write-up shared online (second-hand; source unverified). The implementation was run on Node 22 and compared with `clsx` and `classnames` on 3,000 random inputs.

## Memoize an async function with callbacks: cache, argument equality and concurrent calls for the same data
<!--
id: async-memoize-callbacks
level: senior
tags: javascript, memoization, async, callbacks, promises, cache, in-flight deduplication, ttl, lru, cache key
minutes: 18
-->

> [!PROMPT]
> Implement `memoizeAsync(fn)` for a callback-style asynchronous function `fn(...args, callback)`. Repeated calls with equal arguments must not call `fn` again. Several simultaneous calls for the same data must trigger one real call and share its result. Then say what you do about errors, argument equality, expiry, memory and `clear()` during a request.

> [!HINT]
> - Two cache states, not one: a finished value and a request that is still running.
> - A waiter list on the running entry is what stops duplicate API calls.
> - What should happen to the entry if `fn` calls back with an error?
> - How do you decide that `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }` are the same arguments?

> [!TLDR]
> Cache an entry per key that is either pending (with a list of waiting callbacks) or done (with the values and an expiry). A call with the same key while the entry is pending just pushes its callback onto the waiters; when `fn` calls back, every waiter gets the same result and the entry becomes done. Do not cache errors (the entry is deleted so the next call retries, and the waiters all receive the error). Deliver cached results asynchronously so a callback is never sometimes synchronous and sometimes not. Build the key deliberately: `JSON.stringify(args)` conflates `undefined`, `NaN` and `null` and depends on object key order, so use a stable, tagged serialisation or let the caller supply a key function; reference equality is the alternative. Guard against a function that calls back twice, against a `clear()` that happens while a request is in flight (the late result must not repopulate the cache), and bound memory with a TTL and a maximum size. For promises, caching the promise itself gives you in-flight deduplication for free; delete it on rejection.

### Implementation

```js
// value-based key: sorts object keys and keeps undefined, NaN, -0 and bigint distinct from null and 0
const stableKey = (args) => JSON.stringify(args, function replacer(k, v) {
  if (v === undefined) return '__undefined__';
  if (typeof v === 'number' && !Number.isFinite(v)) return `__num:${v}__`;
  if (Object.is(v, -0)) return '__-0__';
  if (typeof v === 'bigint') return `__big:${v}__`;
  if (v && typeof v === 'object' && !Array.isArray(v)) return Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]]));
  return v;
});

function memoizeAsync(fn, { key = stableKey, ttl = Infinity, max = Infinity, now = Date.now } = {}) {
  const cache = new Map();                                   // key -> { pending, waiters } | { values, expires }
  function memoized(...args) {
    const cb = args.pop();
    if (typeof cb !== 'function') throw new TypeError('last argument must be a callback');
    const k = key(args);
    const hit = cache.get(k);
    if (hit && !hit.pending && hit.expires > now()) {          // fresh result
      cache.delete(k); cache.set(k, hit);                      // refresh recency (a Map keeps insertion order)
      queueMicrotask(() => cb(null, ...hit.values));           // always asynchronous: no sync/async split behaviour
      return;
    }
    if (hit?.pending) { hit.waiters.push(cb); return; }        // same call already in flight: wait for it
    const entry = { pending: true, waiters: [cb] };
    cache.set(k, entry);
    let settled = false;
    fn.call(this, ...args, (err, ...values) => {
      if (settled) return; settled = true;                     // ignore a buggy second callback
      const current = cache.get(k) === entry;                  // false if clear() ran while we were waiting
      if (err || !current) { if (current) cache.delete(k); }   // never cache failures
      else {
        cache.set(k, { values, expires: now() + ttl });
        while (cache.size > max) cache.delete(cache.keys().next().value);   // evict the least recently used
      }
      for (const w of entry.waiters) w(err ?? null, ...values);
    });
  }
  memoized.clear = () => cache.clear();
  memoized.size = () => cache.size;
  return memoized;
}
```

Promise version: the promise is the cache entry.

```js
function memoizePromise(fn, { key = stableKey } = {}) {
  const cache = new Map();
  return function (...args) {
    const k = key(args);
    if (!cache.has(k)) {
      const p = Promise.resolve(fn.apply(this, args)).catch((e) => { cache.delete(k); throw e; });   // do not cache rejections
      cache.set(k, p);
    }
    return cache.get(k);
  };
}
```

### What I ran

- Three simultaneous calls with the same id made one call to `fn`; all three callbacks received the same object. A later call was served from the cache, with the callback never running synchronously. A different id made a second real call.
- `{ a: 1, b: [1, 2] }` and `{ b: [1, 2], a: 1 }` shared one entry; `undefined` and `null` were separate entries; two `NaN` calls shared one. With the naive key, `JSON.stringify([undefined])` and `JSON.stringify([null])` are the same string, `[NaN]` also gives `[null]`, and `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }` give different strings.
- Two simultaneous calls where `fn` failed both received the error after one attempt; the next call tried again and succeeded.
- A function that called back twice delivered only its first result.
- With an injected clock and `ttl: 100`, a call at t = 50 was cached and a call at t = 150 hit `fn` again.
- With `max: 2` and the calls 1, 2, 1, 3, the entry for 2 was evicted (3 real calls so far; calling 1 again was cached, calling 2 again was a new call).
- `clear()` during a request: the late result did not repopulate the cache (`size()` was 0 and the next call hit `fn` again).
- `this` was preserved, and a callback that called the memoized function again from inside itself worked.
- The promise version made one call for three simultaneous calls and retried after rejections.

### Decisions to say out loud

- **Argument equality.** Reference equality (what `memoize-one` does) treats two equal-looking objects as different and is cheap and safe; serialising is by value but costs time on large arguments, and it cannot see functions, `Map`, `Set`, `Date` details or cycles. Offer a `key` option instead of guessing for the caller.
- **Never sometimes-sync.** If cached hits ran the callback immediately but misses ran it later, callers would see two different orderings. Always defer.
- **Errors.** Failed requests are not cached, but all waiters of that request get the error; retries and negative caching with a short TTL are product decisions.
- **Staleness.** `ttl` is simple; stale-while-revalidate (serve the old value, refresh in the background) is what libraries such as SWR and TanStack Query do.
- **Memory.** An unbounded `Map` is a leak; `max` with least-recently-used eviction, or a `WeakRef`/`WeakMap` when keys are objects.
- **Cancellation.** If one of several waiters leaves, the shared request should continue; if all leave, you may abort it (reference counting plus an `AbortSignal`).
- **Multiple instances.** This cache is per process or per tab; sharing it across servers needs Redis or an HTTP cache with the same key rules.

### Follow-ups

- **"Why store waiters instead of the promise?"** The prompt uses callbacks; with promises, storing the promise is the same idea and shorter.
- **"How would you test it without real timers?"** Control `fn` with callbacks you invoke by hand and inject `now`, as above.
- **"What if the result is huge?"** Cache by reference, bound by size rather than count, or store only a handle.

### References

- [MDN: Map](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map)
- [MDN: queueMicrotask()](https://developer.mozilla.org/en-US/docs/Web/API/Window/queueMicrotask)
- [HTTP Cache-Control: stale-while-revalidate (RFC 5861)](https://datatracker.ietf.org/doc/html/rfc5861)

Appears in an interview write-up shared online (second-hand; source unverified). The implementation was run on Node 22 with the cases listed above.

## A promise pool whose concurrency limit changes while it runs
<!--
id: dynamic-concurrency-limiter
level: senior
tags: javascript, promises, concurrency, rate limiting, backpressure, pool, aimd, async
minutes: 16
-->

> [!PROMPT]
> Implement a utility that runs an array of async tasks while enforcing a concurrency limit that can change during execution: `const pool = createPool(tasks, { limit: 2 }); pool.setLimit(5);`. What should happen when the limit goes up, when it goes down, and when it reaches 0?

> [!HINT]
> - Think of one function, `pump()`, that starts tasks until `active` reaches the current limit. When is it called?
> - Lowering the limit must not cancel work that is already running.
> - Why does raising the limit need an explicit `pump()` call, while lowering it does not?

> [!TLDR]
> Keep three numbers (`next` task index, `active` count, current `max`) and one function, `pump()`, that starts tasks while `active < max`. Call `pump()` at the start, whenever a task finishes, and inside `setLimit`. Raising the limit therefore starts new tasks immediately; lowering it never cancels anything: running tasks finish, and new ones start only once `active` has dropped below the new limit. A limit of 0 pauses the pool and a later `setLimit(n)` resumes it. Validate the limit (a non-negative integer or `Infinity`), convert synchronous throws into rejections, store results by index so order is preserved, and decide how failures are reported (this version records fulfilled or rejected per task, like `Promise.allSettled`, and does not stop on the first error; the abort-on-first-error variant is in the pool question with `AbortSignal`).

### Implementation

```js
const validLimit = (n) => {
  if (!(n === Infinity || (Number.isInteger(n) && n >= 0))) throw new RangeError(`limit must be a non-negative integer or Infinity, got ${n}`);
  return n;
};

function createPool(tasks, { limit = 3 } = {}) {
  let max = validLimit(limit);
  let next = 0, active = 0, finished = 0;
  const results = new Array(tasks.length);
  let resolveAll; const done = new Promise((r) => { resolveAll = r; });
  const stats = { peak: 0 };

  function pump() {
    while (active < max && next < tasks.length) {          // fill up to the CURRENT limit
      const i = next++;
      active++; stats.peak = Math.max(stats.peak, active);
      Promise.resolve().then(tasks[i]).then(                 // a synchronous throw becomes a rejection
        (value) => { results[i] = { status: 'fulfilled', value }; },
        (reason) => { results[i] = { status: 'rejected', reason }; },
      ).finally(() => {
        active--; finished++;
        if (finished === tasks.length) resolveAll(results);
        else pump();                                          // a slot freed up: start more, if the limit allows
      });
    }
  }
  if (tasks.length === 0) resolveAll(results); else pump();
  return {
    done,
    setLimit(n) { max = validLimit(n); pump(); },            // raising starts tasks now; lowering takes effect as tasks finish
    get limit() { return max; }, get active() { return active; }, get waiting() { return tasks.length - next; }, stats,
  };
}
```

`tasks` is an array of functions that return promises (not promises, which would already be running).

### What I ran

I controlled every task by hand (each returns a promise I resolve myself), with 12 tasks:

- Starting at limit 2, exactly tasks 0 and 1 started. `setLimit(5)` started tasks 2, 3 and 4 at once (5 active).
- `setLimit(1)` with 5 running: nothing was cancelled. After one task finished, `active` was 4 and no new task started; after three more, `active` was 1 and still nothing new; when the last of the original five finished, exactly one new task started.
- `setLimit(0)` and then finishing the running task: `active` was 0 and nothing started (paused). `setLimit(3)` started three tasks; `setLimit(Infinity)` started the rest.
- All 12 results came back in input order, as `{ status, value }` objects.
- A synchronous throw and a rejected promise were both recorded as `rejected`, and the other tasks still ran.
- An empty array resolved to `[]`. The limits `-1`, `1.5`, `NaN`, `'3'` and `null` all threw `RangeError`.
- Under random limit changes (0 to 5 every 2 ms, 400 tasks), a task only ever started while `active` was at most the limit in force (0 violations) and all 400 ran.

### Why the limit might change

- **Server pushback:** halve the limit on `429` or `503`, add one on success (additive increase, multiplicative decrease, as TCP does). I checked the arithmetic: from 4, two successes give 5 and 6, then three failures give 3, 1 and 1 (floored at the minimum).

```js
function aimd({ min = 1, max = 20, start = 4 } = {}) {
  let limit = start;
  return {
    get limit() { return limit; },
    success() { limit = Math.min(max, limit + 1); return limit; },
    failure() { limit = Math.max(min, Math.floor(limit / 2)); return limit; },
  };
}
// in a task wrapper: on success call pool.setLimit(c.success()), on a 429 call pool.setLimit(c.failure())
```

- **Device conditions:** fewer parallel downloads on a slow network or when the tab is hidden.
- **User control:** a "pause" button (limit 0) or a speed slider in a bulk uploader.
- **Server capacity signals:** `Retry-After`, queue depth or a latency target.

### Edge cases and design choices

- **Lowering is lazy.** Killing running work would waste it and cannot be done for promises anyway; if you need cancellation, pass an `AbortSignal` to the tasks.
- **Fairness and order.** Tasks start in array order; priorities need a heap, as in the task-queue question.
- **Error policy.** `allSettled`-style here; fail-fast needs a flag that stops `pump()`.
- **Unbounded `peak`.** `stats.peak` shows the highest concurrency reached, which is handy in tests.
- **Dynamic task sources.** If tasks arrive over time, switch to a queue with `run(task)` that returns a promise, and keep `pump()` the same.
- **A stuck task** holds a slot forever; per-task timeouts belong in the task wrapper.

### Follow-ups

- **"Why `Promise.resolve().then(task)` instead of calling `task()`?"** It turns a synchronous throw into a rejection and avoids running task code inside `pump()`'s loop.
- **"What if `setLimit` is called from inside a task?"** It works: `max` changes and `pump()` runs, possibly starting more tasks before the current one returns.
- **"How is this different from `p-limit`?"** `p-limit` takes jobs over time and exposes a `limit.concurrency` property you can read and set; this version takes a fixed array and gives you results.

### References

- [MDN: Promise.allSettled()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/allSettled)
- [sindresorhus/p-limit](https://github.com/sindresorhus/p-limit)
- [Additive increase / multiplicative decrease](https://en.wikipedia.org/wiki/Additive_increase/multiplicative_decrease)

Appears in an interview write-up shared online (second-hand; source unverified). The pool and the limit arithmetic were run on Node 22 with hand-controlled tasks and a random limit-change stress test.

## How does RTK Query stop ten components from sending ten identical requests? Cache keys, subscriptions, keepUnusedDataFor, and how TanStack Query differs
<!--
id: query-cache-dedupe-subscriptions
level: senior
tags: react, rtk query, tanstack query, deduplication, caching, cache key, subscriptions, keepUnusedDataFor, gcTime, server state
minutes: 22
-->

> [!PROMPT]
> Ten components on one page all show the same post and all call the same query hook. Only one network request is sent. Explain how a data library such as RTK Query makes that happen: how the cache key is built, what "subscribing" means, what happens when the last component unmounts, and how long the data stays cached. Then say how TanStack Query's defaults differ, what is never deduplicated, and write a small version of the mechanism yourself.

> [!HINT]
> - What would you use as the key in a map of requests, so that `getPost(1)` and `getPost(2)` do not collide but two calls to `getPost(1)` do?
> - If the first component starts the request and unmounts before it finishes, should the request be cancelled? What if nine others are still waiting?
> - When the last component leaves, should the data be deleted immediately? What does a user who goes back one second later expect?
> - Should two clicks on "Like" be merged into one request?

> [!TLDR]
> A data library keeps one cache entry per cache key. RTK Query builds the key from the endpoint name and its arguments (for example `getPost(1)`, with object keys sorted so argument order does not matter). The first component to ask starts the request and the cache entry holds the in-flight request; the other nine find the entry and subscribe to it, so they wait for the same result. Each component that uses the data is a subscriber, and the library counts them. When the last subscriber unmounts, the data is not deleted at once: it stays for `keepUnusedDataFor` seconds (60 by default), so coming back within that time costs no request, and the countdown restarts every time someone leaves. After that it is removed, and the next use fetches again. TanStack Query does the same deduplication with a query key, but its defaults differ: unused data is kept for `gcTime` (5 minutes) and data is considered stale immediately (`staleTime: 0`), so a new component showing cached data also refetches in the background. Mutations are never deduplicated: two clicks are two requests.

### The mechanism in four parts

1. **A cache key.** A string built from what makes the request unique: the endpoint and its arguments. RTK Query's default is the endpoint name plus the serialized arguments, for example `getPost(1)`. Arguments that are objects are serialized with their keys sorted, so `{ id: 1, lang: 'en' }` and `{ lang: 'en', id: 1 }` give the same key. Different arguments give different keys, so `getPost(1)` and `getPost(2)` are separate entries. If your arguments hold values that cannot be serialized (functions, class instances), the default key does not work and you need a custom `serializeQueryArgs`.
2. **A shared in-flight request.** The cache entry is created when the first request starts, and it holds the pending request. A second caller with the same key finds the entry and does not start a new request.
3. **Subscribers.** Every component that calls the hook with this key is a subscriber. The library counts them. This is how it knows when nobody is interested any more.
4. **A timer for unused data.** When the count reaches zero, a timer starts. If someone subscribes before it fires, the timer is cancelled. If it fires, the entry is removed.

That is the whole idea. It is the frontend version of request coalescing, the same pattern as single-flight on a server (see [what is a cache stampede](#cache-stampede-request-coalescing)).

### Using it with RTK Query

```tsx
import { configureStore } from '@reduxjs/toolkit';
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export const api = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({ baseUrl: 'https://api.example.com' }),
  keepUnusedDataFor: 60, // seconds; this is the default, written out so you can see it
  endpoints: (build) => ({
    getPost: build.query<{ id: number; title: string }, number>({
      query: (id) => `/posts/${id}`,
    }),
    likePost: build.mutation<void, number>({
      query: (id) => ({ url: `/posts/${id}/like`, method: 'POST' }),
    }),
  }),
});

export const { useGetPostQuery, useLikePostMutation } = api;

export const makeStore = () =>
  configureStore({
    reducer: { [api.reducerPath]: api.reducer },
    middleware: (getDefault) => getDefault().concat(api.middleware),
  });

// Ten components, one request: all ten call the hook with the same argument.
export function PostTitle({ id }: { id: number }) {
  const { data, isLoading } = useGetPostQuery(id);
  return <span>{isLoading ? '…' : data?.title}</span>;
}
```

Rendering `<PostTitle id={1} />` ten times calls `useGetPostQuery(1)` ten times. The first call starts `GET /posts/1`. The other nine are subscribers of the same entry `getPost(1)`. All ten show a loading state, then all ten show the title, and the network sees one request. The hook returns the shared cache entry, so every component sees the same data.

### The same mechanism, written by hand

```ts
// The same idea in about 50 lines: a cache key, a shared in-flight request, a subscriber count and a timer.
type Entry<T> = {
  promise: Promise<T>;
  data?: T;
  subscribers: number;
  evictTimer?: ReturnType<typeof setTimeout>;
};

// A stable key: the endpoint name plus the arguments with their object keys sorted.
export function cacheKey(endpoint: string, args: unknown): string {
  const sorted = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)]))
      : v;
  return `${endpoint}(${JSON.stringify(sorted(args))})`;
}

export class QueryCache {
  private entries = new Map<string, Entry<unknown>>();
  constructor(private keepUnusedDataForMs = 60_000) {}

  has(key: string) { return this.entries.has(key); }

  // Returns the data promise and an unsubscribe function.
  subscribe<T>(key: string, fetcher: () => Promise<T>): { result: Promise<T>; unsubscribe: () => void } {
    let entry = this.entries.get(key) as Entry<T> | undefined;
    if (!entry) {
      // First subscriber: start the request. Everyone after this finds the entry and just waits.
      const created: Entry<T> = { subscribers: 0, promise: undefined as unknown as Promise<T> };
      created.promise = fetcher().then(
        (data) => { created.data = data; return data; },
        (error) => { if (this.entries.get(key) === created) this.entries.delete(key); throw error; }, // never cache a failure
      );
      this.entries.set(key, created as Entry<unknown>);
      entry = created;
    }
    clearTimeout(entry.evictTimer); // somebody is interested again: cancel the countdown
    entry.subscribers++;

    let active = true;
    const unsubscribe = () => {
      if (!active) return;
      active = false;
      const current = entry!;
      if (--current.subscribers === 0) {
        // The last one left: keep the data for a while in case someone comes back, then drop it.
        current.evictTimer = setTimeout(() => { if (this.entries.get(key) === current) this.entries.delete(key); }, this.keepUnusedDataForMs);
      }
    };
    return { result: entry.promise, unsubscribe };
  }
}
```

What to notice:

- `subscribe` returns both the shared promise and an `unsubscribe` function, which is what a hook would call in an effect cleanup.
- The entry is created before the request finishes, so a second subscriber in the same tick finds it.
- Unsubscribing twice must not break the count, so `unsubscribe` is idempotent.
- When the count reaches zero the entry is not deleted; it is scheduled for deletion. A new subscriber cancels that.
- A **failed** request is removed from the cache, so the next subscriber retries instead of getting the old error forever. Everyone already waiting receives the same error.

### How it was tested

The first four checks ran against the real RTK Query (version 2.x) in a simulated browser, with `fetch` replaced by a counter. The last two ran the hand-written cache and the real TanStack Query core (v5).

| Check | Result |
| --- | --- |
| Ten components render `useGetPostQuery(1)` | One `GET /posts/1`; all ten show the loading state, then all ten show `Post 1` |
| `getPost(1)` and `getPost(2)` | Two requests, two entries, named `getPost(1)` and `getPost(2)` |
| Last subscriber leaves, 59 s pass, a component mounts again | No new request; the data was still there |
| It leaves again, 59 s pass, then 2 s more | Removed 61 s after the last unsubscribe; the countdown had restarted from zero; the next use made a second request |
| Two `likePost` mutations | Two `POST` requests: mutations are not shared |
| Hand-written cache: 10 subscribers | One call; argument order does not change the key; evicted after 60 s; a failure is shared and not kept |
| TanStack Query: 10 observers | One call. A new observer on loaded data refetches (`staleTime` 0) unless `staleTime` is set. The query is removed 5 minutes after the last observer leaves |

### TanStack Query is the same idea with different defaults

| | RTK Query | TanStack Query |
| --- | --- | --- |
| Cache key | Endpoint name plus arguments | `queryKey` array you write, for example `['post', 1]` |
| Unused data kept for | `keepUnusedDataFor`: 60 seconds | `gcTime`: 5 minutes |
| Considered fresh | Cached data is reused until you refetch or invalidate (no stale time by default) | `staleTime`: 0, so data is stale at once and a new mount refetches in the background |
| Concurrent identical requests | Shared | Shared |
| Mutations | Not shared | Not shared |

The difference that surprises people: with TanStack Query's defaults, mounting a component on already-loaded data shows the data immediately **and** sends a background refetch, because the data is stale. Set `staleTime` to say how long data counts as fresh. The test confirms this: a new observer caused a second call, and with `staleTime: 60_000` it did not.

### What deduplication does not do

- **It is per page load.** Two browser tabs, or two users, each send their own request. Server and CDN layers handle that (see the [CDN](#cdn-how-it-works) and [stampede](#cache-stampede-request-coalescing) answers).
- **It is not a freshness guarantee.** A cached value can be out of date. Use invalidation tags (RTK Query) or `invalidateQueries` (TanStack) after a mutation, and polling or refetch on focus where it matters.
- **It does not merge different arguments.** Ten calls with ten different ids are ten requests. If the page needs many items, batch them in one request or use a list endpoint.
- **It does not share writes.** Merging two clicks would drop the second, intentional write.
- **A key mistake causes wrong data.** If the key leaves out something that changes the response (the logged-in user, the language), users can see each other's cached data. Include it in the arguments, and clear the cache on logout.

### Follow-ups

- **"What if the first component unmounts while the request is still running?"** The other nine are still subscribers, so the request continues. If it was the only one, libraries differ: some keep the request running and cache the result, some abort it. Either is fine as long as an unmounted component never writes state.
- **"How does this work with React 18 strict mode, which mounts twice?"** The extra subscribe and unsubscribe happens within a tick; the count goes 1, 0, 1, and the timer is cancelled at once, so nothing is lost and no second request is sent.
- **"How would you avoid the request waterfall?"** Start requests before components render (prefetch on route entry or hover) and put them in the same cache, so the hook finds the entry already there.
- **"How do you write a test for this in your own code?"** Replace `fetch`, render the component several times, release the response, and assert on the number of calls, as above. Use fake timers for the unused-data window.
- **"Is this the same as memoization?"** Memoization caches results for the same arguments inside one function. This also shares work in progress between callers, counts users of the entry, and expires it on a timer.

### References

- RTK Query documentation: "Cache Behavior" (subscriptions, `keepUnusedDataFor`, `serializeQueryArgs`).
- TanStack Query documentation: "Important Defaults" (`staleTime`, `gcTime`) and "Query Keys".
- The hand-written version of this idea with a TTL and stale-while-revalidate: [request deduplication plus a cache](#async-cache-dedupe-swr).

Appears in a short social media post about cache stampedes and request coalescing (second-hand; source unverified), which describes RTK Query building a key from the endpoint and its arguments, nine components subscribing to the first one's request, and the 60-second `keepUnusedDataFor` default. The tests above confirm those behaviours in the versions installed at the time (RTK 2.16, TanStack Query core 5.108) and nothing else; defaults can change between versions, and the reference pages are not machine-verified. The code, the comparison and the hand-written cache are mine. The tests ran in Node with a simulated browser and a fake `fetch`.
