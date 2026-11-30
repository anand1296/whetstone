---
id: nodejs-backend
title: Node.js Backend
description: Node.js for backend interviews: the event loop and its phases, streams and backpressure, scaling and graceful shutdown, building a production API and diagnosing memory and CPU problems.
facets: backend, nodejs
---

## The Node.js event loop: phases, `process.nextTick`, `setImmediate` and what blocks it
<!--
id: node-event-loop-phases
level: junior
tags: nodejs, event loop, nexttick, setimmediate, microtasks, libuv, blocking
minutes: 12
-->

> [!PROMPT]
> Explain how the Node.js event loop works. In what order does this print, and what happens to your server if a request handler runs a 2-second synchronous loop?
>
> ```js
> setTimeout(() => console.log('timeout'), 0);
> setImmediate(() => console.log('immediate'));
> process.nextTick(() => console.log('nextTick'));
> Promise.resolve().then(() => console.log('promise'));
> console.log('sync');
> ```

> [!TLDR]
> Node runs your JavaScript on one thread; libuv's event loop dispatches callbacks in phases (timers, pending callbacks, poll for I/O, check for `setImmediate`, close callbacks) while the operating system and a small thread pool do the actual I/O. Between callbacks, Node drains the `process.nextTick` queue and then promise microtasks. The snippet prints `sync`, `nextTick`, `promise`, then `timeout` and `immediate` (their relative order from the main module is not guaranteed; inside an I/O callback `immediate` always comes first). A 2-second synchronous loop blocks the single thread, so every other request waits: keep handlers non-blocking and move CPU-heavy work to worker threads or another service.

### Order

1. Synchronous code: `sync`.
2. `process.nextTick` queue: `nextTick`.
3. Promise microtasks: `promise`.
4. Event loop phases: `timeout` (timers phase, once the 0 to 1 ms threshold passes) and `immediate` (check phase).

Overusing `nextTick` recursively can starve I/O because that queue is drained fully before the loop continues.

### What blocks

```js
app.get('/report', (req, res) => {
  const end = Date.now() + 2000;
  while (Date.now() < end) {}            // blocks every other request for 2 seconds
  res.send('done');
});
```

Other blockers: huge `JSON.parse`/`JSON.stringify`, synchronous `fs` calls (`readFileSync`) after startup, regexes with catastrophic backtracking, and heavy crypto or compression on the main thread.

### Fixes

- Use async APIs (`fs.promises`, streams).
- Offload CPU work: `worker_threads`, a job queue with separate workers, or a native module that runs off-thread.
- Measure event loop lag (`perf_hooks.monitorEventLoopDelay`) and alert on it.

### Follow-up

"Is Node single-threaded?" Your JavaScript is; the runtime also uses a libuv thread pool (default 4 threads) for file system, DNS lookups, some crypto and compression, plus OS-level async networking.

## Streams and backpressure in Node: process large data without loading it into memory
<!--
id: node-streams-backpressure
level: senior
tags: nodejs, streams, backpressure, pipeline, memory, files, http
minutes: 16
-->

> [!PROMPT]
> An endpoint reads a 2 GB CSV from disk, transforms each row and streams the result to the client, but memory climbs and slow clients cause the process to be killed. Explain streams and backpressure and rewrite the endpoint correctly.

> [!TLDR]
> Streams process data in chunks instead of buffering a whole file. Backpressure is the signal that a consumer cannot keep up: `write()` returns `false` when the internal buffer is full and the producer should pause until `'drain'`. Piping handles this for you, but manual `on('data')` loops that ignore the return value of `write` buffer unbounded data in memory. Use `stream.pipeline` (or `stream/promises.pipeline`) to connect sources, transforms and destinations: it propagates backpressure, forwards errors and destroys all streams on failure or client disconnect, avoiding leaks.

### The correct endpoint

```js
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

app.get('/export', async (req, res) => {
  const upper = new Transform({
    transform(chunk, _enc, cb) { cb(null, chunk.toString().toUpperCase()); },
  });
  res.setHeader('content-type', 'text/csv');
  try {
    await pipeline(createReadStream('big.csv'), upper, res);   // backpressure and cleanup handled
  } catch (err) {
    if (!res.headersSent) res.status(500).end('export failed');
  }
});
```

Real CSV parsing needs a streaming parser that handles rows split across chunks (do not assume a chunk ends on a line boundary).

### Backpressure by hand

```js
for await (const chunk of source) {
  if (!dest.write(chunk)) await once(dest, 'drain');   // pause until the buffer empties
}
```

`for await` over a readable respects backpressure automatically on the read side.

### Details

- `highWaterMark` sets the buffer threshold (bytes, or objects in object mode).
- Object mode streams carry JavaScript values; counts, not bytes, are buffered.
- Web streams (`ReadableStream`) are also available; Node provides adapters (`Readable.fromWeb`).
- Use `AbortSignal` with `pipeline` to cancel on client disconnect.

### Pitfalls

`pipe()` without error handling (errors do not propagate and streams may leak); reading the whole file with `readFile` for large inputs; transforms that do async work without calling the callback exactly once.

## Scale a Node service: cluster, worker threads, containers and graceful shutdown
<!--
id: node-scaling-graceful-shutdown
level: senior
tags: nodejs, scaling, cluster, worker threads, graceful shutdown, kubernetes, sigterm, health checks
minutes: 16
-->

> [!PROMPT]
> Your Node API is CPU-bound at 100% of one core on an 8-core machine, and deploys cause a burst of failed requests. How do you use more cores, offload heavy work, and shut down without dropping requests?

> [!TLDR]
> One Node process uses one core for JavaScript. Scale horizontally: run one process per core (the `cluster` module, a process manager, or simply multiple containers or pods behind a load balancer, which is the usual approach). For CPU-heavy tasks use `worker_threads` or a separate queue-fed worker service so request handling stays responsive. For clean deploys implement graceful shutdown: on `SIGTERM`, stop accepting new connections, fail the readiness probe, let in-flight requests finish within a deadline, close database pools and exit. Add liveness and readiness endpoints and keep processes stateless so any instance can serve any request.

### Using more cores

| Option | Use when |
| --- | --- |
| Multiple containers or pods | Default in orchestrated environments; scale by replica count |
| `cluster` or a process manager (PM2) | A single VM or host without an orchestrator |
| `worker_threads` | CPU-bound tasks inside a request (image resize, hashing, parsing) |
| Queue plus worker service | Long jobs; decouples from request latency |

```js
import { Worker } from 'node:worker_threads';
const run = (data) => new Promise((resolve, reject) => {
  const w = new Worker(new URL('./resize.js', import.meta.url), { workerData: data });
  w.once('message', resolve); w.once('error', reject);
});
```

In production use a worker pool (for example `piscina`) rather than starting a worker per request.

### Graceful shutdown

```js
const server = app.listen(3000);
let shuttingDown = false;

app.get('/ready', (_req, res) => res.status(shuttingDown ? 503 : 200).end());

process.on('SIGTERM', () => {
  shuttingDown = true;                          // readiness fails, load balancer stops routing here
  server.close(async () => {                    // stops new connections, waits for in-flight ones
    await db.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 25_000).unref();   // hard deadline before the platform kills us
});
```

### Operational basics

- Keep HTTP keep-alive timeouts coherent with the load balancer's.
- Do not store sessions or caches in process memory if you run several instances; use Redis or a database.
- Handle `unhandledRejection` and `uncaughtException` by logging and exiting so the supervisor restarts a clean process.

### Pitfalls

Killing pods with in-flight requests (no `SIGTERM` handler); too many workers per container competing for the same cores; assuming `cluster` shares memory (it does not).

## Build a production-ready REST API in Node: validation, errors, auth, idempotency and rate limits
<!--
id: node-production-rest-api
level: lead
tags: nodejs, rest api, validation, error handling, authentication, idempotency, rate limiting, observability, fastify, express
minutes: 22
-->

> [!PROMPT]
> You are asked to take a prototype Express API to production. What changes do you make in code and configuration? Cover input validation, error handling, authentication and authorization, idempotency for payments, rate limiting, observability and testing.

> [!TLDR]
> Treat every request as untrusted: validate and parse input at the edge with a schema library (zod, Ajv or Fastify's built-in schemas), centralize error handling so clients get consistent error shapes and secrets and stack traces never leak, authenticate with short-lived tokens or sessions and authorize per resource on the server, make unsafe operations idempotent with an `Idempotency-Key`, rate limit by user and IP, set timeouts everywhere, and add structured logs with request ids, metrics and health checks. Keep handlers thin (parse, call a service, shape the response) so the business logic is testable without HTTP.

### Edge: validation and errors

```ts
const CreateOrder = z.object({ items: z.array(z.object({ sku: z.string(), qty: z.number().int().positive() })).min(1) });

app.post('/orders', async (req, res) => {
  const input = CreateOrder.parse(req.body);                 // throws ZodError -> 400 via the error handler
  const order = await orders.create(req.user.id, input);
  res.status(201).json(order);
});

app.use((err, req, res, _next) => {
  if (err instanceof ZodError) return res.status(400).json({ error: 'invalid_request', details: err.issues });
  req.log.error({ err }, 'unhandled');                        // full detail in logs
  res.status(500).json({ error: 'internal', requestId: req.id });   // minimal detail to clients
});
```

Express 5 forwards rejected promises from async handlers to the error handler; with Express 4 wrap handlers.

### Security

- Authentication: verify tokens (signature, expiry, audience); prefer short-lived access tokens; never trust client-supplied user ids.
- Authorization: check ownership on every resource access (`WHERE id = $1 AND user_id = $2`).
- `helmet` headers, strict CORS allowlists, body size limits, parameterized queries.
- Secrets from the environment or a secret manager.

### Reliability

- **Idempotency:** store the key with the result for `POST /payments`; a retry returns the saved response rather than charging twice.
- **Timeouts and retries:** set timeouts on outbound HTTP and the database; retry only idempotent calls with backoff.
- **Rate limiting:** per user and per IP, with a shared store (Redis) when running multiple instances.
- **Pagination:** cursor-based, with a maximum page size.

### Observability and tests

Structured JSON logs with a request id, metrics (latency histograms, error rate, event loop lag), tracing (OpenTelemetry), readiness and liveness endpoints. Test the service layer directly, plus a few HTTP-level tests (supertest) for validation, auth and error shapes.

### Pitfalls

Returning raw error messages or stack traces; validating only on the client; trusting `req.body` types; one global database connection without a pool or timeouts.

## Diagnose a Node memory leak or CPU spike: heap snapshots, profiling and common causes
<!--
id: node-memory-leaks-profiling
level: senior
tags: nodejs, memory leak, profiling, heap snapshot, cpu profile, v8, performance, debugging
minutes: 16
-->

> [!PROMPT]
> A Node service's memory climbs steadily until the container is OOM-killed every few hours, and another endpoint pegs the CPU. Walk through how you find the cause of each in production without guessing.

> [!TLDR]
> For memory, confirm a leak by watching `process.memoryUsage().heapUsed` (and RSS) after garbage collection over time, then compare heap snapshots taken minutes apart in Chrome DevTools to see which object types grow and what retains them. Typical causes: unbounded caches or maps keyed by user or request, event listeners added per request and never removed, timers and closures holding large objects, and global arrays used as queues. For CPU, record a CPU profile (`--cpu-prof`, `node --inspect`, or a tool like `clinic.js`/`0x`) and read the flame graph for hot functions, which are often JSON work, regexes, synchronous crypto or an accidental O(n²) loop. Fix, then verify with a load test and a flat memory curve.

### Memory workflow

1. **Observe:** export metrics for heap used, RSS and GC time; a sawtooth that returns to a stable baseline is healthy, a rising baseline is a leak.
2. **Capture:** `node --inspect` or `--heapsnapshot-signal=SIGUSR2` (write a snapshot on a signal), taking one snapshot, applying load, then another.
3. **Compare:** in DevTools use the "Comparison" view and sort by size delta; look at retainers to find the owning structure.
4. **Fix:** bound the structure (LRU with a max size and TTL), remove listeners (`emitter.off`, `{ once: true }`, `AbortSignal`), clear timers, avoid capturing big objects in closures.
5. **Prevent:** a soak test in CI or staging and an alert on the heap baseline.

```js
// Common leak: a listener per request on a long-lived emitter
bus.on('update', handler);        // never removed -> handler and everything it closes over stays alive
// Fix
bus.once('update', handler);      // or remove it in a finally block
```

### CPU workflow

- `node --cpu-prof app.js` writes a `.cpuprofile` you can open in DevTools, or use `clinic flame`.
- Look at "self time" for hot functions, then check what feeds them (large payloads, repeated parsing).
- Typical fixes: cache computed results, stream instead of `JSON.stringify` on huge objects, replace a backtracking regex, move work to a worker thread, add pagination.

### Also check

Native memory (buffers outside the V8 heap show up in RSS but not heap used), `--max-old-space-size` set consistently with the container limit, and connection pools or sockets that are never closed.

### Pitfalls

Restarting on a schedule and calling it solved; profiling a debug build or an idle process; taking a single snapshot (you need a comparison).

## Node.js event loop versus the browser's: same model, different phases and extra queues
<!--
id: node-vs-browser-event-loop
level: senior
tags: nodejs, event loop, browser, microtasks, nexttick, setimmediate, libuv, requestanimationframe
minutes: 12
-->

> [!PROMPT]
> Explain the Node.js event loop and how it differs from the browser's. Then show, with code, the ordering rules that differ between them.

> [!TLDR]
> Both run your JavaScript on one thread with a queue of callbacks and a microtask queue that is drained after each callback. The browser's loop is organised around tasks, microtasks and a rendering step (`requestAnimationFrame`, style, layout, paint) that it runs between tasks. Node's loop (libuv) has no rendering and is organised into phases: timers, pending callbacks, poll (I/O), check (`setImmediate`) and close callbacks. Node adds `process.nextTick`, which runs before promise microtasks, and a thread pool (4 threads by default) for file system, DNS and some crypto work. Practical consequences: `setImmediate` and `nextTick` do not exist in browsers, and a long task in the browser freezes painting and input while in Node it freezes every request.

### What is the same

- JavaScript runs on one thread; callbacks run to completion.
- After each callback, the microtask queue (promise reactions, `queueMicrotask`) is drained completely. Since Node 11 this happens after every individual timer callback, as in browsers:

```js
setTimeout(() => { console.log('t1'); Promise.resolve().then(() => console.log('p1')); }, 0);
setTimeout(() => { console.log('t2'); Promise.resolve().then(() => console.log('p2')); }, 0);
// t1, p1, t2, p2
```

I ran this: the output was `t1, p1, t2, p2`.

### What is different

| | Browser | Node.js |
|---|---|---|
| Loop implementation | The HTML specification, per engine | libuv |
| Structure | Task queues, microtasks, then a rendering opportunity | Phases: timers, pending, poll, check, close |
| Rendering | `requestAnimationFrame`, style, layout, paint between tasks | None |
| Extra queues | `requestIdleCallback`, `MessageChannel`, `MutationObserver` | `process.nextTick`, `setImmediate` |
| Off-thread work | Web APIs (network, timers), Web Workers | OS async I/O, libuv thread pool (default 4), `worker_threads` |
| A blocked loop means | No painting, no input | No requests served |

### Node ordering rules

```js
// inside an I/O callback the order is deterministic
fs.readFile(__filename, () => {
  setTimeout(() => console.log('timeout'), 0);
  setImmediate(() => console.log('immediate'));
  process.nextTick(() => console.log('nextTick'));
  Promise.resolve().then(() => console.log('promise'));
});
// nextTick, promise, immediate, timeout
```

I ran this and got `nextTick, promise, immediate, timeout`. From the main module, `setTimeout(0)` versus `setImmediate` depends on how fast the process starts, so it is not guaranteed. `nextTick` runs before promise microtasks inside callbacks, but at the top level of an ES module (which is itself running inside a promise job) the promise runs first; I measured `promise, tick` there and `tick, promise` inside a callback.

### Why it matters

- Do not use `setTimeout(fn, 0)` to "yield to paint" in Node; there is nothing to paint. Use `setImmediate` to yield to I/O.
- Recursive `process.nextTick` starves I/O; recursive `setImmediate` does not.
- In the browser, split long work across tasks or use a worker so the page can paint; in Node, split it or use `worker_threads` so requests are served.
- `await` in both is just promise microtasks.

### Follow-ups

- **"Is Node single-threaded?"** Your JavaScript is. libuv's pool and the OS do the I/O.
- **"Where do `async` functions resume?"** In the microtask queue after the awaited promise settles.
- **"How do you detect a blocked loop?"** `perf_hooks.monitorEventLoopDelay()` in Node; the Long Tasks API or a frame-time metric in browsers.

### References

- [Node.js: The event loop, timers and process.nextTick](https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick)
- [HTML Standard: Event loops](https://html.spec.whatwg.org/multipage/webappapis.html#event-loops)

Appears in an interview write-up shared online (second-hand; source unverified). The timer/microtask order, the I/O callback order and the module top-level quirk were run on Node 22; I did not measure the thread pool because the test machine has two cores, which would not show it.

## Express error-handling middleware: write one, handle async errors and 404s
<!--
id: express-error-handling-middleware
level: junior
tags: nodejs, express, error handling, middleware, async, express 5, 404, status codes
minutes: 12
-->

> [!PROMPT]
> Write an error-handling middleware for an Express app. Which errors does it catch, what about errors in async handlers, and what should the client see?

> [!TLDR]
> Error-handling middleware is a function with four parameters, `(err, req, res, next)`, registered after all routes; Express recognises it by that arity, so you must declare all four even if `next` is unused. Anything thrown synchronously in a handler, or passed to `next(err)`, reaches it. In Express 5, rejected promises from `async` handlers are forwarded automatically; in Express 4 you must wrap async handlers (or the request hangs and you get an unhandled rejection). Send a consistent JSON shape, use the status from known errors, hide the internal message and stack of unexpected ones (log them instead), and if headers were already sent, delegate with `next(err)`.

### The middleware

```js
class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}

const notFound = (req, res, next) => next(new HttpError(404, `Cannot ${req.method} ${req.path}`));

function errorHandler(err, req, res, next) {           // four parameters: that is how Express detects it
  if (res.headersSent) return next(err);                 // too late for JSON: let Express close the connection
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'bad_json', message: 'Malformed JSON' } });
  }
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error('unhandled', err);     // details stay on the server
  res.status(status).json({
    error: { code: status === 500 ? 'internal' : err.code ?? 'error',
             message: status === 500 ? 'Something went wrong' : err.message },
  });
}

app.use(express.json());
// ...routes...
app.use(notFound);        // after the routes: nothing matched
app.use(errorHandler);    // last
```

### Async handlers

```js
// Express 5: a rejected promise is passed to next(err) for you
app.get('/orders/:id', async (req, res) => {
  const order = await db.orders.find(req.params.id);      // a rejection reaches errorHandler
  if (!order) throw new HttpError(404, 'Order not found');
  res.json(order);
});

// Express 4: wrap
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
app.get('/orders/:id', asyncHandler(async (req, res) => { /* ... */ }));
```

I tested the same app on Express 5 and Express 4 (with the wrapper): a synchronous throw gave `418`, an async rejection gave `409` with its code, an unexpected error gave `500` with the message `Something went wrong` and no leaked text, an unknown route gave `404`, and malformed JSON gave `400`. On Express 4 without the wrapper, the request hung until the client aborted and Node reported an unhandled rejection.

### Details that interviewers probe

- **Order matters:** error handlers go after routes and other `app.use` calls; a 404 handler goes before the error handler.
- **Operational versus programmer errors:** a validation or not-found error is expected and maps to a 4xx; a `TypeError` is a bug, so return 500, log it and alert on it. For truly corrupt state, let the process exit and restart under a supervisor.
- **Do not leak:** no stack traces, SQL or secrets in the body; include a request id so support can find the log line.
- **Headers already sent:** if streaming had started (`res.write`), you cannot change the status, so call `next(err)` and let the default handler destroy the connection.
- **Several handlers** can be chained (`app.use(logErrors, mapErrors, finalHandler)`); each calls `next(err)` to continue.
- **Process-level safety nets** (`unhandledRejection`, `uncaughtException`) are for logging and a clean exit, not for continuing.

### Follow-ups

- **"Why four parameters?"** Express checks `fn.length`; with three it is regular middleware and never receives the error.
- **"What does `next('route')` do?"** Skips to the next matching route; it is not an error path.
- **"How do you test it?"** With supertest or `fetch` against `app.listen(0)`, asserting status, body shape and that no internal text leaks.

### References

- [Express: Error handling](https://expressjs.com/en/guide/error-handling.html)
- [Express 5 migration guide: rejected promises](https://expressjs.com/en/guide/migrating-5.html)

Appears in an interview write-up shared online (second-hand; the candidate wrote one live). The behaviour above was run on Express 5 and Express 4, including the Express 4 hang without a wrapper.

## Rate limiting in an Express API: algorithms, a token bucket middleware, and distributed limits
<!--
id: express-rate-limiting
level: senior
tags: nodejs, express, rate limiting, token bucket, 429, redis, trust proxy, api design
minutes: 14
-->

> [!PROMPT]
> How do you rate limit an Express API? Compare the algorithms, write a middleware, and explain what changes when you run several instances behind a proxy.

> [!TLDR]
> A rate limiter caps how many requests a client may make in a time window and answers `429 Too Many Requests` with `Retry-After` when exceeded. Common algorithms: fixed window (simple, allows a double burst at a window boundary), sliding window (accurate, more state), token bucket (allows controlled bursts and a steady rate; the usual choice) and leaky bucket (smooths output). Key by user id when authenticated, otherwise by IP, and set `trust proxy` correctly or every client behind your proxy shares one key. In memory it only works for one instance; with several instances keep the counters in a shared store such as Redis with atomic operations (a Lua script or `INCR` with `EXPIRE`), or limit at the gateway.

### Algorithms

| Algorithm | Behaviour | Trade-off |
|---|---|---|
| Fixed window | Count per minute, reset on the minute | Up to 2x the limit across a boundary |
| Sliding window log or counter | Count over the last N seconds | More memory or approximation |
| Token bucket | Bucket refills at a rate; a request takes a token | Bursts up to the capacity, then the steady rate |
| Leaky bucket | Queue drains at a constant rate | Smooth output, adds latency |

### Token bucket middleware

```js
function tokenBucket({ capacity, refillPerSec, now = () => Date.now(), key = (req) => req.ip, maxKeys = 10_000 }) {
  const buckets = new Map();
  return function rateLimit(req, res, next) {
    const k = key(req), t = now();
    let b = buckets.get(k);
    if (!b) {
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value);   // bound memory
      b = { tokens: capacity, last: t };
    }
    b.tokens = Math.min(capacity, b.tokens + ((t - b.last) / 1000) * refillPerSec);
    b.last = t;
    buckets.delete(k); buckets.set(k, b);                                          // cheap LRU

    res.set('RateLimit-Limit', String(capacity));
    if (b.tokens >= 1) {
      b.tokens -= 1;
      res.set('RateLimit-Remaining', String(Math.floor(b.tokens)));
      return next();
    }
    const retryAfter = Math.ceil((1 - b.tokens) / refillPerSec);
    res.set({ 'Retry-After': String(retryAfter), 'RateLimit-Remaining': '0' });
    res.status(429).json({ error: { code: 'rate_limited', retryAfterSeconds: retryAfter } });
  };
}

app.set('trust proxy', 1);                  // one proxy in front: req.ip comes from X-Forwarded-For
app.use(tokenBucket({ capacity: 3, refillPerSec: 1 }));
```

I tested it with an injectable clock: with capacity 3 and 1 token per second, five calls from one address returned `200, 200, 200, 429, 429`, `Retry-After` was `1`, a second address had its own bucket and succeeded, and after advancing the clock by 2 seconds one more request passed. Without `trust proxy`, two different `X-Forwarded-For` clients behind the proxy shared one bucket, so the second was wrongly limited.

### Running more than one instance

- The `Map` above is per process: with 4 instances the effective limit is 4x. Use a shared store.
- Redis: do the read, refill and decrement atomically, with a Lua script (or `INCR` plus `EXPIRE` for a fixed window), so concurrent requests cannot both take the last token.
- Or limit at the edge (API gateway, CDN, nginx `limit_req`) so abusive traffic never reaches Node.
- If the store is down, decide whether to fail open (availability) or closed (protection) and say why.

### Design choices to mention

- **Keys:** per user for authenticated routes, per IP for login and signup; stricter limits on expensive or abuse-prone endpoints (login, password reset, search).
- **Weights:** a heavy endpoint can consume more tokens.
- **Headers:** `429`, `Retry-After`, and the `RateLimit-*` headers let well-behaved clients back off; clients should add jitter.
- **Not a security boundary alone:** shared NATs penalise innocent users, and attackers rotate IPs; combine with authentication, captchas and anomaly detection.
- **Production libraries:** `express-rate-limit` with a Redis store, or `rate-limiter-flexible`, rather than writing your own, though you should be able to explain the algorithm.

### Follow-ups

- **"How do you rate limit without Redis?"** Sticky routing so each client hits one instance, with the limit divided by instances (approximate), or accept the looser limit.
- **"What about a burst at the window edge?"** That is the fixed-window flaw; token bucket or sliding window avoids it.
- **"How do you test it?"** Inject the clock, as above, rather than sleeping.

### References

- [IETF draft: RateLimit header fields for HTTP](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/)
- [Stripe: Scaling your API with rate limiters](https://stripe.com/blog/rate-limiters)

Appears in an interview write-up shared online (second-hand; source unverified). The middleware is my own; the numbers above come from running it on Express 5 with an injected clock.

## How do you optimize a REST API? Measure first, then fix queries, payloads, caching and concurrency
<!--
id: rest-api-optimization
level: senior
tags: nodejs, rest api, performance, n+1, pagination, caching, etag, compression, indexing, latency
minutes: 16
-->

> [!PROMPT]
> A REST endpoint that lists posts with their authors is slow. How do you optimize it? Show the changes in code and say how you would know they worked.

> [!TLDR]
> Measure first (percentile latency per endpoint, the slow query log, traces), then work from the biggest cost down: remove N+1 queries (batch or join), index the filter and sort columns, paginate with a cursor instead of returning everything, return only the fields the client needs, compress responses, cache with `ETag` or `Cache-Control` so repeat requests are cheap or free, avoid blocking the event loop, and set timeouts and connection pool limits. In my test, an N+1 listing took 21 queries and the batched version took 2; gzip cut a 100-item response from 56,807 to 1,810 bytes; selecting two fields cut it to 2,831 bytes uncompressed; and a conditional request returned `304` with no body.

### 1. Measure

p50, p95 and p99 latency per route, the database's slow query log and `EXPLAIN`, distributed traces to see where time goes, and a load test before and after. Do not optimise what you have not measured.

### 2. Fix the queries (usually the biggest win)

```js
// N+1: one query for the page, then one per post
const posts = await db.postsPage(0, 20);
for (const p of posts) p.author = await db.userById(p.authorId);       // 21 queries

// batched: two queries (or one JOIN)
const items = await db.postsPage(after, limit + 1);
const authors = new Map((await db.usersByIds([...new Set(items.map((p) => p.authorId))])).map((u) => [u.id, u]));
```

Add indexes for the `WHERE` and `ORDER BY` columns (see the database indexing question), and avoid `SELECT *`.

### 3. Paginate with a cursor, cap the page size

```js
const limit = Math.min(Number(req.query.limit) || 20, 100);
const after = req.query.cursor ? decode(req.query.cursor).afterId : 0;
const page = await db.postsPage(after, limit + 1);            // ask for one extra to know if there is more
const hasMore = page.length > limit;
res.json({ items: hasMore ? page.slice(0, limit) : page, nextCursor: hasMore ? encode({ afterId: page[limit - 1].id }) : null });
```

Offset pagination (`OFFSET 100000`) gets slower as the offset grows; keyset (cursor) pagination stays flat. I walked 1,000 rows in pages of 100 with cursors and saw each row exactly once in 10 requests.

### 4. Shrink the payload

- Field selection (`?fields=id,title`), and do not return data the client never shows.
- Compression: `app.use(compression({ threshold: 512 }))`; JSON compresses very well (56,807 to 1,810 bytes here), but do not compress already compressed files, and prefer compressing at the proxy or CDN if you have one.

### 5. Cache

```js
app.set('etag', 'strong');
res.set('Cache-Control', 'private, max-age=0, must-revalidate');   // revalidate every time, but cheaply
// client sends If-None-Match: "<etag>" -> the server answers 304 with an empty body
```

Use `Cache-Control: public, max-age=...` for shared, rarely changing data (served from a CDN), and an application cache (Redis, in-process) for expensive computed results with a clear invalidation rule. Note that `ETag` saves bandwidth, not the work of building the response unless you derive the tag from a version or `updated_at` before running the query.

### 6. Protect the server

- Do not block the event loop (no big synchronous loops or `JSON.stringify` of huge objects); stream large responses.
- Connection pool sized to the database, timeouts on every outbound call, and rate limits.
- Run several instances behind a load balancer; keep handlers stateless.
- Use HTTP keep-alive and HTTP/2 or HTTP/3 at the edge.

### How to prove it worked

Re-run the same load test and compare p95 and error rate, count queries per request (the 21 to 2 drop), compare bytes on the wire, and watch production dashboards after the release.

### Follow-ups

- **"Offset or cursor pagination?"** Cursor for feeds and large sets; offset only when users need to jump to page N and the data is small.
- **"When would you denormalize?"** When a read is hot and the join is the cost, and you can keep the copy in sync.
- **"What about GraphQL?"** It solves over-fetching but brings its own N+1 problem, solved with a batching layer such as DataLoader.

### References

- [MDN: HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching)
- [Use The Index, Luke: Fetching the next page (keyset pagination)](https://use-the-index-luke.com/no-offset)

Appears in an interview write-up shared online (second-hand; source unverified). The numbers come from an Express 5 test with an in-memory data layer that counted queries; real latency depends on your database and network.

## How do you optimize a Node.js application? Find the bottleneck, then unblock the loop, cache and scale
<!--
id: nodejs-application-optimization
level: senior
tags: nodejs, performance, event loop, worker threads, profiling, caching, streams, clustering, memory
minutes: 16
-->

> [!PROMPT]
> A Node.js service is slow under load. How do you find the problem and optimize it? Demonstrate the effect of a blocked event loop and how to fix it.

> [!TLDR]
> Profile before changing anything: check event loop delay, CPU (a flamegraph or `--cpu-prof`), memory (heap snapshots) and the database or downstream calls, because most "Node is slow" problems are slow queries, N+1 calls or one blocked loop. Then fix in order: keep the event loop free (move CPU-heavy work to `worker_threads` or a job queue, stream large data, avoid synchronous APIs), run independent I/O in parallel with `Promise.all`, cache and deduplicate repeated work, reuse connections (keep-alive, database pools), and scale across cores and instances (cluster or containers). I measured the blocking effect: a health check sent while a 2-second synchronous handler ran took 1,983 ms, and the same job in a worker thread left the health check at 2 ms.

### Find the bottleneck

- **Event loop delay:** `perf_hooks.monitorEventLoopDelay()`; sustained p99 above tens of milliseconds means something blocks.
- **CPU:** `node --cpu-prof` or `--prof`, or the Chrome DevTools profiler through `node --inspect`; look for the widest frame in a flamegraph.
- **Memory:** heap snapshots and `--heap-prof` for leaks and large retained objects.
- **I/O:** slow query logs, traces, and the time spent waiting on other services.

### Demonstration: a blocked loop versus a worker

```js
import http from 'node:http';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const heavy = (n) => { let x = 0; for (let i = 0; i < n; i++) x = (x + Math.sqrt(i)) % 1000; return x; };

if (!isMainThread) {
  parentPort.postMessage(heavy(workerData.n));          // runs on another thread
} else {
  const runWorker = (n) => new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { n } });
    w.once('message', resolve); w.once('error', reject);
  });
  http.createServer(async (req, res) => {
    if (req.url === '/health') return res.end('ok');
    if (req.url === '/sync')   { heavy(150_000_000); return res.end('done'); }                 // blocks the loop
    if (req.url === '/worker') { await runWorker(150_000_000); return res.end('done'); }       // loop stays free
  }).listen(3000);
}
```

I started the heavy request, waited 50 ms, then called `/health`. The job takes about 2.1 seconds of CPU. With `/sync` the health check took 1,983 ms; with `/worker` it took 2 ms. In production use a worker pool (for example `piscina`) rather than creating a thread per request, because starting a worker costs tens of milliseconds.

### Optimizations by category

**Concurrency**

```js
const [user, orders] = await Promise.all([getUser(id), getOrders(id)]);   // independent calls in parallel, not one after the other
```

Limit the parallelism for big batches (a small pool or `p-limit`) so you do not overwhelm the database.

**Caching and deduplication**

```js
class TtlCache {
  #map = new Map(); #inflight = new Map();
  constructor(ttlMs, now = Date.now) { this.ttl = ttlMs; this.now = now; }
  async get(key, load) {
    const hit = this.#map.get(key);
    if (hit && hit.exp > this.now()) return hit.value;
    if (this.#inflight.has(key)) return this.#inflight.get(key);       // concurrent callers share one load
    const p = load().then((value) => { this.#map.set(key, { value, exp: this.now() + this.ttl }); return value; })
                    .finally(() => this.#inflight.delete(key));
    this.#inflight.set(key, p);
    return p;
  }
}
```

Use Redis when several instances must share the cache, and define how entries are invalidated.

**Memory and data**

- Stream large files and responses (`pipeline`) instead of buffering.
- Avoid retaining large objects in module-level maps; bound caches (LRU, TTL).
- Use `Buffer` and typed arrays for binary data; avoid repeated large `JSON.parse` and `stringify` on hot paths.

**Network and database**

- HTTP keep-alive (`new http.Agent({ keepAlive: true })`), connection pools sized to the database, timeouts everywhere.
- Fix N+1 queries, add indexes, select only needed columns.
- Compress responses and cache at a CDN.

**Scaling**

- One Node process uses one core for JavaScript: run one process per core (the `cluster` module, PM2, or one container per core) behind a load balancer.
- Keep the service stateless so any instance can handle any request.
- Handle `SIGTERM` for graceful shutdown during deploys.

**Runtime**

- Use a current LTS version, avoid `delete` and shape-changing objects in hot loops, and avoid catastrophic regular expressions.

### What not to do

Micro-optimise before profiling; add caching without invalidation; spawn a worker per request; or rewrite in another language before checking the query plan.

### Follow-ups

- **"Cluster or worker threads?"** Cluster spreads many requests across processes (scale throughput). Worker threads offload one CPU-heavy task so the main loop stays responsive.
- **"How do you know it is the event loop?"** Event loop delay rising together with latency while CPU is near 100% on one core.
- **"What is the thread pool for?"** File system, DNS lookup and some crypto and zlib calls; its default size is 4 and it can be raised with `UV_THREADPOOL_SIZE`.

### References

- [Node.js: Don't block the event loop](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop)
- [Node.js: Diagnostics guide](https://nodejs.org/en/learn/diagnostics/user-journey)
- [Node.js: worker_threads](https://nodejs.org/api/worker_threads.html)

Appears in an interview write-up shared online (second-hand; source unverified). The blocked-loop comparison was run on Node 22 with real HTTP requests; absolute times depend on the machine.

## WebSockets and Socket.IO: how they work, heartbeats, rooms, auth and scaling
<!--
id: websockets-socketio
level: senior
tags: nodejs, websockets, socket.io, real-time, heartbeat, rooms, authentication, redis adapter, scaling, sse
minutes: 18
-->

> [!PROMPT]
> Explain WebSockets and Socket.IO. When would you use them instead of HTTP polling or server-sent events, and how do you handle dead connections, authentication, rooms and scaling to several servers?

> [!TLDR]
> A WebSocket is a long-lived, full-duplex TCP connection that starts as an HTTP request with an `Upgrade: websocket` header, so the server can push messages without the client asking. Use it for chat, collaboration, live dashboards and games; use plain HTTP when updates are rare, and server-sent events (SSE) when only the server sends and you want automatic reconnection over simple HTTP. Socket.IO is a library on top (not a plain WebSocket): it adds reconnection, acknowledgements, rooms, namespaces, middleware and an HTTP long-polling fallback, at the cost of its own protocol, so a plain WebSocket client cannot connect to it. Connections die silently, so use ping and pong heartbeats; authenticate at the handshake; and to scale to several servers you need sticky sessions (for the polling transport) and an adapter (Redis or similar) so a message reaches clients connected to other servers.

### Raw WebSocket with the `ws` library: broadcast and heartbeat

```js
import { WebSocketServer, WebSocket } from 'ws';

const wss = new WebSocketServer({ port: 8080 });
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    for (const client of wss.clients) {
      if (client !== ws && client.readyState === WebSocket.OPEN) client.send(String(data));
    }
  });
});

// every 30 seconds: drop connections that did not answer the last ping
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);
```

I ran this with a 100 ms interval: a message from one client reached the other, and a client that never answered pings was terminated and removed from `wss.clients`. Heartbeats matter because a phone that leaves the network never sends a close frame, so without them the server keeps dead sockets (and their memory) forever, and proxies may drop idle connections.

### Socket.IO: authentication, rooms, acknowledgements

```js
import { Server } from 'socket.io';
const io = new Server(httpServer);

io.use((socket, next) => {                      // runs once, at the handshake
  const { token } = socket.handshake.auth;
  const user = verifyToken(token);               // your own verification
  if (!user) return next(new Error('unauthorized'));
  socket.data.user = user;
  next();
});

io.on('connection', (socket) => {
  socket.on('join', (room, ack) => {
    if (!canJoin(socket.data.user, room)) return ack({ ok: false });   // authorize per room, too
    socket.join(room);
    ack({ ok: true, room });
  });
  socket.on('msg', (room, text) => {
    socket.to(room).emit('msg', { from: socket.data.user.name, text }); // everyone in the room except the sender
  });
});
```

Client:

```js
import { io } from 'socket.io-client';
const socket = io(url, { auth: { token } });
const ack = await socket.emitWithAck('join', 'room-1');
socket.on('msg', (m) => render(m));
```

I tested this with real clients: a wrong token produced a `connect_error` with `unauthorized`, `emitWithAck` returned the server's reply, and a message sent to `room-1` reached the other member of that room and not a client in `room-2`.

### Scaling to many servers

- **Sticky sessions:** Socket.IO's HTTP long-polling fallback sends several requests per session, so the load balancer must route them to the same server (or use WebSocket-only transport).
- **Adapter:** each server only knows its own sockets. With the Redis adapter (or another), `io.to(room).emit()` is published through Redis so servers deliver it to their local members.
- **State:** keep presence and unread counts in Redis or a database, not in process memory.
- **Limits:** every connection holds a file descriptor and memory; raise the open file limit, track connections per instance and autoscale on them, and shed load gracefully on deploys (clients reconnect, so add jitter).
- **Backpressure:** do not send faster than a slow client can read (`ws.bufferedAmount`); drop or coalesce updates for slow consumers.

### WebSocket, SSE or polling

| | Direction | Notes |
|---|---|---|
| Polling | Client asks repeatedly | Simplest; wasteful and delayed |
| Long polling | Client asks, server holds the request | Works everywhere; one request per event |
| SSE | Server to client only | Plain HTTP, automatic reconnect, text only |
| WebSocket | Both ways | Binary and text, lowest latency, you handle reconnection |

### Pitfalls

Trusting client-sent user ids instead of the authenticated socket; authenticating only once and never re-checking on token expiry; unbounded message sizes (set `maxPayload`); no heartbeat; broadcasting to all instead of a room; and putting tokens in the URL query string, which ends up in access logs (prefer the handshake `auth` field or a cookie).

### Follow-ups

- **"Does Socket.IO use WebSockets?"** Yes when possible, after starting with HTTP long polling and upgrading; it wraps messages in its own protocol.
- **"How do you reconnect safely?"** Exponential backoff with jitter, and resend or resync state using a last-seen event id.
- **"How do you secure it?"** `wss://` (TLS), origin checks, token auth at the handshake, per-event authorization and rate limits.

### References

- [MDN: The WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API)
- [RFC 6455: The WebSocket Protocol](https://datatracker.ietf.org/doc/html/rfc6455)
- [Socket.IO: Using multiple nodes](https://socket.io/docs/v4/using-multiple-nodes/)

Appears in an interview write-up shared online (second-hand; source unverified). The `ws` heartbeat and the Socket.IO authentication, acknowledgement and room isolation were run locally with real clients; the multi-server Redis adapter is described, not run.
