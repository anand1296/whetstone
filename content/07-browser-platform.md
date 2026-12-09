---
id: browser-platform
title: Browser & Web Platform
description: What the browser actually does with your bytes: rendering pipeline, HTTP caching, CORS, loading priorities, service workers, storage and workers.
facets: frontend, browser
---

## The critical rendering path: parse, style, layout, paint, composite. What triggers what?
<!--
id: critical-rendering-path
level: senior
tags: rendering, layout, paint, compositing, layout thrashing, css
minutes: 15
-->

> [!PROMPT]
> A landing page shows a blank screen for two seconds on slow 4G, then everything appears at once. You are asked to explain what the browser is doing and what you'd change.

> [!HINT]
> - The pipeline from bytes to pixels (DOM, CSSOM, render tree, layout, paint, composite) and what blocks what.
> - Which CSS and JS patterns are render-blocking, and the effect of `async`, `defer`, and `type="module"`.
> - Which style changes trigger layout versus paint versus only compositing, with examples.

> [!TLDR]
> HTML is parsed into the DOM, CSS into the CSSOM; together they produce the render tree. **Style** computes styles, **layout** computes geometry, **paint** records drawing commands into layers, and **composite** assembles layers on the GPU. Changing geometry (width, top, font-size) triggers layout + paint + composite; changing colors triggers paint + composite; changing `transform` and `opacity` on a composited layer can skip to composite only. Reading layout (`offsetHeight`, `getBoundingClientRect`) after writing styles forces synchronous layout, and doing that in a loop is **layout thrashing**.

### Loading: what blocks first paint

- **CSS is render-blocking**: the browser won't paint until CSSOM is ready (avoids flashes of unstyled content).
- **Classic `<script>` is parser-blocking**: parsing stops while it downloads and runs. `defer` (run after parsing, in order) and `async` (run when ready, any order) fix that; `type="module"` is deferred by default.
- **Fonts** can block text rendering (invisible text) depending on `font-display`.
- The preload scanner finds resources in HTML early, which is why resources discovered only by JS (CSS-in-JS, client-rendered `<img>`) load late.

### Layout thrashing

```ts
// Bad: read → write → read → write forces a layout on every iteration.
for (const card of cards) {
  const height = card.offsetHeight;         // read (forces layout if styles are dirty)
  card.style.height = `${height + 10}px`;   // write (dirties layout)
}

// Good: batch all reads, then all writes.
const heights = cards.map((card) => card.offsetHeight);
cards.forEach((card, i) => {
  card.style.height = `${(heights[i] ?? 0) + 10}px`;
});
```

In frameworks, this typically appears in `useLayoutEffect`s that measure then set state across many components. Libraries like FastDOM schedule reads and writes in separate phases.

### Animate the cheap properties

```css
/* Triggers layout every frame */
.panel-slow { transition: left 200ms; }

/* Composite-only (when promoted to its own layer) */
.panel-fast { transition: transform 200ms, opacity 200ms; will-change: transform; }
```

`will-change` promotes an element to its own layer ahead of time; overusing it wastes GPU memory. Promote during the animation, not forever.

### Containment and skipping work

- `contain: layout paint` (or `content`) tells the browser changes inside don't affect outside, limiting layout/paint scope.
- `content-visibility: auto` skips rendering off-screen sections entirely until they approach the viewport (pair with `contain-intrinsic-size` to avoid scroll jumps).

### How to verify

DevTools Performance panel: purple (rendering/layout), green (paint) blocks; "Forced reflow" warnings with stack traces; the Layers panel for compositing; "Paint flashing" in the Rendering tab.

### Follow-ups

- **"Why is `transform` cheaper than `top`?"** `top` changes layout for the element and possibly its neighbors; `transform` changes how an already-painted layer is drawn, which the compositor can do off the main thread.
- **"What is the main thread doing during scroll?"** Ideally nothing: compositor-thread scrolling. Non-passive `wheel`/`touchmove` listeners force scrolling to wait for JS; mark them `{ passive: true }`.

### References

- [web.dev: Rendering performance](https://web.dev/articles/rendering-performance)
- [web.dev: Avoid large, complex layouts and layout thrashing](https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing)
- [Paul Irish: What forces layout/reflow](https://gist.github.com/paulirish/5d52fb081b3570c81e3a)

## HTTP caching for SPAs: `Cache-Control`, ETags, immutable assets and the `index.html` problem
<!--
id: http-caching-spa
level: senior
tags: http caching, cache-control, etag, cdn, deployment
minutes: 15
-->

> [!PROMPT]
> After a deploy, some users keep seeing the old version of your SPA for days, while others download the 800 KB bundle on every visit. Design the caching headers for HTML, hashed assets, API responses and the CDN.

> [!HINT]
> - `Cache-Control` for `index.html` versus fingerprinted files (`immutable`), and why ETags alone aren't enough.
> - `stale-while-revalidate`, `Vary`, and CDN cache keys; cache invalidation on deploy.
> - How to debug what is cached (DevTools, `Age` header), and the failure mode of a cached `index.html` pointing to deleted chunks.

> [!TLDR]
> Fingerprint every build asset (`app.3f9a1c.js`) and serve it with `Cache-Control: public, max-age=31536000, immutable`, so browsers and CDNs never revalidate. Serve the HTML entry point with `Cache-Control: no-cache` (store, but revalidate every time with ETag/Last-Modified), so a deploy is picked up on the next load. APIs choose per endpoint: `private`, short `max-age`, `stale-while-revalidate`, or `no-store` for sensitive data. Most "users still see the old version" bugs come from a cached `index.html` referencing old chunks.

### The directives that matter

| Directive | Meaning |
| --- | --- |
| `max-age=N` | Fresh for N seconds; no request at all while fresh |
| `no-cache` | May store, but must revalidate before every use |
| `no-store` | Never store (sensitive data) |
| `private` / `public` | Only the browser may cache / shared caches (CDN) may too |
| `s-maxage=N` | Freshness for shared caches only |
| `immutable` | Don't revalidate even on reload |
| `stale-while-revalidate=N` | Serve stale for N seconds while refreshing in the background |
| `ETag` + `If-None-Match` | Revalidation; `304 Not Modified` saves the body |

### A deploy-safe setup

```http
# /index.html
Cache-Control: no-cache
ETag: "b7c2-2026-10-16T04"

# /assets/app.3f9a1c.js, /assets/vendor.81d2e0.js, fonts, images with hashes
Cache-Control: public, max-age=31536000, immutable

# /api/catalog (shared, changes rarely)
Cache-Control: public, s-maxage=60, stale-while-revalidate=300

# /api/me
Cache-Control: private, no-store
```

### The stale-chunk problem after deploys

A user has the app open (old `index.html` in memory). You deploy and delete old assets. They navigate to a lazy route → `import('./settings.ab12.js')` → 404 → `ChunkLoadError`.

Mitigations:

- **Keep old assets** for a while (don't wipe the bucket on deploy; expire after N days).
- **Catch chunk load failures** in the lazy-loading wrapper or router error boundary and do a one-time hard reload (guard against reload loops with `sessionStorage`).
- **Version check**: poll `/version.json` or check a header, and show "A new version is available. Reload."
- Service workers make this both better (controlled updates) and worse (an old SW can serve an old shell indefinitely).

### CDN considerations

- Cache keys: avoid varying on cookies or random query strings; normalize.
- Purge strategy: content-hashed assets never need purging; only HTML/API.
- `Vary: Accept-Encoding` is normal; `Vary: Cookie` destroys hit rates.

### Follow-ups

- **"Why not `max-age=0` for HTML?"** `max-age=0, must-revalidate` is roughly `no-cache`; either way the browser revalidates. `no-store` is overkill for HTML and disables bfcache-friendly behaviors in some browsers.
- **"Where does the back/forward cache fit?"** bfcache keeps whole pages in memory for instant back navigation. `Cache-Control: no-store` on the document and `unload` handlers can block it.

### References

- [MDN: HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching)
- [web.dev: Love your cache](https://web.dev/articles/love-your-cache)
- [Jake Archibald: Caching best practices](https://jakearchibald.com/2016/caching-best-practices/)

## CORS end to end: simple vs preflighted requests, credentials and common misconfigurations
<!--
id: cors-preflight
level: senior
tags: cors, preflight, credentials, security, http
minutes: 12
-->

> [!PROMPT]
> Your SPA at `app.example.com` calls an API at `api.example.com` and the browser blocks a `PUT` request with a JSON body, but a simple `GET` works. A backend dev "fixed it" with `Access-Control-Allow-Origin: *` and now cookies stopped working.

> [!HINT]
> - What makes a request simple or preflighted, and the exact preflight request and response headers.
> - Why credentials need an explicit origin (not `*`) and `Allow-Credentials`, plus `Vary: Origin`.
> - Common misconfigurations, and what CORS does not protect against.

> [!TLDR]
> CORS is the browser relaxing the **same-origin policy** when a server opts in with response headers. "Simple" requests (GET/HEAD/POST with safelisted headers and content types) are sent directly, and the browser hides the response unless `Access-Control-Allow-Origin` matches. Anything else (JSON `Content-Type`, `Authorization`, PUT/DELETE, custom headers) first sends an `OPTIONS` **preflight**. Credentialed requests require an exact origin (no `*`) plus `Access-Control-Allow-Credentials: true`. CORS protects users' data in browsers; it's not an authentication mechanism and doesn't stop curl.

### The flow

```text
Browser (https://app.acme.com)                 API (https://api.acme.com)
  OPTIONS /orders                       →
  Origin: https://app.acme.com
  Access-Control-Request-Method: PUT
  Access-Control-Request-Headers: content-type, authorization
                                         ←   204
                                             Access-Control-Allow-Origin: https://app.acme.com
                                             Access-Control-Allow-Methods: GET, PUT, DELETE
                                             Access-Control-Allow-Headers: content-type, authorization
                                             Access-Control-Allow-Credentials: true
                                             Access-Control-Max-Age: 600
                                             Vary: Origin
  PUT /orders (real request)             →
                                         ←   200 + Access-Control-Allow-Origin: https://app.acme.com
```

### Misconfigurations to call out

- **Reflecting any `Origin`** with `Allow-Credentials: true`: any website can read your users' data. Use an allowlist.
- **`Access-Control-Allow-Origin: *` with credentials**: browsers reject it, and people "fix" it by reflecting origins (see above).
- **Missing `Vary: Origin`** when the allowed origin is dynamic: a CDN caches the response for one origin and serves it to another.
- **Allowing `null` origin**: sandboxed iframes and `file://` send `Origin: null`; allowing it is effectively allowing attackers.
- **Preflight not handled** by auth middleware ordering (OPTIONS rejected with 401).

### Performance

Preflights add a round trip. Reduce them with `Access-Control-Max-Age`, by keeping requests "simple" where reasonable, or by serving the API from the same origin (reverse proxy `/api` → backend), which removes CORS entirely.

### Follow-ups

- **"Does CORS prevent CSRF?"** No. Simple cross-site POSTs (forms) are sent with cookies regardless of CORS; the attacker just can't read the response. CSRF defenses are SameSite cookies and tokens.
- **"Why does `fetch` show 'TypeError: Failed to fetch' and no details?"** On a CORS failure the browser deliberately hides details from JavaScript; check the console/network panel.

### References

- [MDN: CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS)
- [Fetch standard: CORS protocol](https://fetch.spec.whatwg.org/#http-cors-protocol)
- [PortSwigger: CORS vulnerabilities](https://portswigger.net/web-security/cors)

## Preload, preconnect, modulepreload, fetchpriority: how do you load the right thing first?
<!--
id: resource-hints-priority
level: lead
tags: preload, preconnect, fetchpriority, resource hints, lcp
minutes: 12
-->

> [!PROMPT]
> Your product page has an LCP hero image, a web font, a third-party analytics script and a lazy-loaded carousel, and Lighthouse says the LCP image starts downloading late. Decide how to use `preload`, `preconnect`, `modulepreload` and `fetchpriority`.

> [!HINT]
> - How the browser assigns priorities and where it guesses wrong.
> - For each resource, the hint you'd add (or remove) and why; the cost of over-hinting.
> - How you verify the change (waterfall, `Priority` column, LCP breakdown) rather than trusting it.

> [!TLDR]
> The browser assigns priorities by resource type and position; your job is to fix its blind spots. `preconnect` warms up DNS/TCP/TLS to critical third-party origins. `preload` fetches a resource discovered late (fonts, LCP background image, critical data) without executing it. `modulepreload` fetches and parses JS modules ahead of an import chain. `fetchpriority="high"` boosts the LCP image; `"low"` demotes carousels and below-the-fold assets. Every hint competes for bandwidth, so use few and verify with a waterfall.

### The toolkit

```html
<!-- Third-party origin you'll definitely hit early -->
<link rel="preconnect" href="https://images.acme-cdn.com" crossorigin />

<!-- Font discovered only after CSS parses: fetch it now -->
<link rel="preload" href="/fonts/inter-var.woff2" as="font" type="font/woff2" crossorigin />

<!-- LCP hero image: discovered early AND prioritized -->
<img src="/hero-1200.avif" srcset="/hero-800.avif 800w, /hero-1200.avif 1200w" sizes="100vw"
     width="1200" height="600" fetchpriority="high" alt="..." />

<!-- Route chunk the user is likely to need next -->
<link rel="modulepreload" href="/assets/checkout.4e1b.js" />

<!-- Next page they'll probably visit (low priority, idle time) -->
<link rel="prefetch" href="/assets/settings.9a0c.js" />
```

### Common mistakes

- **Preloading too much**: everything high priority means nothing is. Preloads that aren't used within a few seconds trigger console warnings.
- **Missing `crossorigin` on font preloads**: fonts are fetched in CORS mode, so a non-CORS preload is wasted and the font downloads twice.
- **`loading="lazy"` on the LCP image**: delays the most important image. Lazy-load only below-the-fold images.
- **Preconnecting to many origins**: each connection costs CPU and bandwidth; limit to 2–4 critical ones (`dns-prefetch` for the rest).

### Speculative navigation

The Speculation Rules API lets you prefetch or **prerender** likely next pages (Chromium):

```html
<script type="speculationrules">
{ "prerender": [{ "where": { "href_matches": "/products/*" }, "eagerness": "moderate" }] }
</script>
```

In SPAs, the equivalent is prefetching route chunks and data on **intent** (hover/focus/viewport) rather than on load.

### How to verify

WebPageTest or the DevTools network waterfall with the Priority column; Lighthouse's "Preload LCP image" and "Preconnect" audits; field LCP breakdowns (TTFB, resource load delay, load time, render delay) from CrUX/RUM.

### References

- [web.dev: Optimize resource loading with fetchpriority](https://web.dev/articles/fetch-priority)
- [web.dev: Preload critical assets](https://web.dev/articles/preload-critical-assets)
- [Chrome: Speculation Rules API](https://developer.chrome.com/docs/web-platform/prerender-pages)

## Service workers: caching strategies, the update lifecycle, and the bugs they cause
<!--
id: service-worker-strategies
level: lead
tags: service worker, pwa, offline, caching strategies, workbox
minutes: 18
-->

> [!PROMPT]
> You are adding offline support to a news PWA. After the first release some users are stuck on an old version, and one user sees a blank page after a deploy. Design the service worker strategy and update flow.

> [!HINT]
> - Strategy per resource: cache-first for hashed assets, network-first or stale-while-revalidate for content, precache versus runtime cache.
> - The lifecycle (install, waiting, activate, `skipWaiting`, `clients.claim`) and a safe "update available" prompt.
> - The bugs you must plan for: cached `index.html`, cache growth, opaque responses, and a kill-switch worker.

> [!TLDR]
> A service worker is a programmable network proxy that runs separately from your pages. Strategies: **cache-first** for hashed static assets, **network-first** for HTML/API that must be fresh (fall back to cache offline), **stale-while-revalidate** for things that can be slightly old. The lifecycle (install → waiting → activate → controlling) means a new SW **waits** until all tabs using the old one close; that's the root of "users stuck on an old version". Handle updates explicitly with a "Reload to update" prompt, and always ship a kill switch.

### Lifecycle

```text
register('/sw.js') → install (precache) → [waiting if an old SW controls clients]
                   → activate (clean old caches) → controls new navigations
```

- `skipWaiting()` activates immediately, but then old pages are controlled by a new SW that may not have their old chunks: mixed versions.
- `clients.claim()` takes control of already-open pages without a reload.

### A simple, safe setup (Workbox)

```ts
// sw.ts
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { NetworkFirst, StaleWhileRevalidate, CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST); // hashed build assets
cleanupOutdatedCaches();

// HTML: fresh when online, cached shell when offline.
registerRoute(new NavigationRoute(new NetworkFirst({ cacheName: 'pages', networkTimeoutSeconds: 3 })));

// API reads that may be slightly stale.
registerRoute(({ url }) => url.pathname.startsWith('/api/catalog'), new StaleWhileRevalidate({ cacheName: 'catalog' }));

// Images: cache-first with limits.
registerRoute(
  ({ request }) => request.destination === 'image',
  new CacheFirst({ cacheName: 'images', plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 30 * 86400 })] }),
);

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') void self.skipWaiting(); // only when the user agrees
});
```

```ts
// app: prompt the user when a new version is waiting
const registration = await navigator.serviceWorker.register('/sw.js');
registration.addEventListener('updatefound', () => {
  const next = registration.installing;
  next?.addEventListener('statechange', () => {
    if (next.state === 'installed' && navigator.serviceWorker.controller) {
      showToast('A new version is available', { action: 'Reload', onAction: () => next.postMessage('SKIP_WAITING') });
    }
  });
});
navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload());
```

### The bugs

- **Stuck old version**: never cache `sw.js` itself (serve with `no-cache`); browsers check for updates on navigation and at most every 24h.
- **Caching API responses with user data** in shared caches or across logouts; clear caches on logout.
- **Opaque responses** (no-CORS) count large against quota and can't be inspected.
- **Broken SW in production**: ship a kill switch: a new `sw.js` that unregisters itself and clears caches, deployable in minutes.
- **Dev confusion**: "Update on reload" in DevTools, or don't register the SW in development.

### References

- [web.dev: The service worker lifecycle](https://web.dev/articles/service-worker-lifecycle)
- [Chrome: Workbox caching strategies](https://developer.chrome.com/docs/workbox/caching-strategies-overview)
- [MDN: Using service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)

## Choosing client storage: cookies, `localStorage`, IndexedDB, OPFS, Cache API, and syncing across tabs
<!--
id: client-storage-options
level: senior
tags: storage, indexeddb, localstorage, cookies, opfs, broadcastchannel
minutes: 12
-->

> [!PROMPT]
> You are designing client persistence for a notes app that works offline: auth session, UI preferences, 50 MB of notes and attachments, and state shared between tabs. Choose where each piece lives.

> [!HINT]
> - Cookies, `localStorage`, `sessionStorage`, IndexedDB, Cache API and OPFS: capacity, sync or async, who can read it.
> - Cross-tab sync (`storage` event, `BroadcastChannel`, locks), quota errors and eviction, and `navigator.storage.persist()`.
> - What must never be stored client-side, and migration of stored data between versions.

> [!TLDR]
> Cookies: small, sent with every request, for server sessions (`HttpOnly`, `Secure`, `SameSite`). `localStorage`: tiny synchronous key-value strings, fine for preferences, bad for large or frequent writes. IndexedDB: async, transactional, large structured data and blobs; the backbone of offline apps (use a wrapper like `idb` or Dexie). OPFS: fast file storage, great with SQLite-in-WASM. Cache API: request/response pairs for service workers. Sync tabs with the `storage` event (localStorage) or `BroadcastChannel`; coordinate writers with Web Locks.

### Comparison

| | Size | API | Sent to server | Workers | Use for |
| --- | --- | --- | --- | --- | --- |
| Cookies | ~4KB each | sync string | Yes | No | Session ids, server-read flags |
| `sessionStorage` | ~5MB | sync | No | No | Per-tab draft state |
| `localStorage` | ~5MB | sync | No | No | Preferences, small caches |
| IndexedDB | Large (quota) | async | No | Yes | Offline data, queues, blobs |
| OPFS | Large (quota) | async/sync in workers | No | Yes | SQLite WASM, big files |
| Cache API | Large (quota) | async | No | Yes | HTTP responses for SW |

### Gotchas

- **Synchronous `localStorage`** blocks the main thread; serializing large objects on every keystroke shows up as jank.
- **Quota and eviction**: browsers can evict "best-effort" storage under pressure; request `navigator.storage.persist()` for important offline data, and check `navigator.storage.estimate()`.
- **Safari** caps script-writable storage lifetime for sites without user interaction (ITP, ~7 days) in some contexts.
- **Private mode** and sandboxed iframes may throw on access. Wrap reads/writes in `try/catch` and validate what you read (it may be from an older app version).
- **Never store auth tokens** in `localStorage` if you can avoid it (XSS can read it).

### Cross-tab sync

```ts
const channel = new BroadcastChannel('cart');

export function updateCart(next: Cart) {
  saveCart(next);                           // IndexedDB or localStorage
  channel.postMessage({ type: 'cart:updated', version: next.version });
}

channel.onmessage = (event) => {
  if (event.data?.type === 'cart:updated') void reloadCartFromStorage();
};
```

The `storage` event fires in *other* tabs when `localStorage` changes, which is enough for small state. For one-writer-at-a-time work (refreshing a token, running a sync job), use `navigator.locks.request('token-refresh', async () => { ... })`.

> [!NOTE]
> This app saves your progress in `localStorage`, validates it on read, and merges changes from other tabs through the `storage` event. When hosted where a per-user cloud store is available, it syncs there too.

### References

- [web.dev: Storage for the web](https://web.dev/articles/storage-for-the-web)
- [MDN: IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
- [MDN: Origin private file system](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)
- [MDN: Broadcast Channel API](https://developer.mozilla.org/en-US/docs/Web/API/Broadcast_Channel_API)

## When and how do you move work off the main thread with Web Workers?
<!--
id: web-workers-offload
level: lead
tags: web workers, comlink, transferables, performance, inp
minutes: 15
-->

> [!PROMPT]
> A CSV import in your app freezes the UI for 4 seconds while parsing 200,000 rows and building a search index. Move it off the main thread.

> [!HINT]
> - What belongs in a worker (CPU-bound, no DOM) and what doesn't.
> - Message passing, structured clone costs, `Transferable` objects and `SharedArrayBuffer` (with its isolation requirements).
> - Progress reporting, cancellation, error handling, worker pools, and how to test and bundle workers.

> [!TLDR]
> Move CPU-heavy work that doesn't need the DOM to a Worker: parsing/transforming large JSON or CSV, search indexing, diffing, image processing, syntax highlighting, crypto, WASM. The main thread stays free for input and rendering, which directly improves INP. Communicate with `postMessage` (structured clone), avoid copying big buffers by **transferring** them, wrap the protocol with Comlink for RPC ergonomics, and keep messages coarse because each crossing has a cost.

### A typed worker without a library

```ts
// search.worker.ts
import { buildIndex, query, type Index } from './search-core';

let index: Index | null = null;

type Request =
  | { id: number; type: 'build'; docs: { id: string; text: string }[] }
  | { id: number; type: 'query'; q: string };

self.onmessage = (event: MessageEvent<Request>) => {
  const message = event.data;
  if (message.type === 'build') {
    index = buildIndex(message.docs);
    self.postMessage({ id: message.id, ok: true });
  } else {
    self.postMessage({ id: message.id, ok: true, result: index ? query(index, message.q) : [] });
  }
};
```

```ts
// main thread
const worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
let nextId = 0;
const pending = new Map<number, (value: unknown) => void>();
worker.onmessage = (event) => {
  pending.get(event.data.id)?.(event.data.result);
  pending.delete(event.data.id);
};

function call(message: Record<string, unknown>): Promise<unknown> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    worker.postMessage({ ...message, id });
  });
}
```

With Comlink the same thing is `const api = wrap<SearchApi>(worker); await api.query('foo')`, fully typed.

### Transfer, don't copy

```ts
const bitmap = await createImageBitmap(file);
worker.postMessage({ type: 'resize', bitmap }, [bitmap]); // ownership moves; zero copy

const buffer = new ArrayBuffer(50_000_000);
worker.postMessage(buffer, [buffer]); // buffer.byteLength is 0 here afterwards
```

`OffscreenCanvas` lets a worker render charts/canvas directly; `SharedArrayBuffer` + `Atomics` allow shared memory but require cross-origin isolation (COOP/COEP headers).

### When it's not worth it

- Small tasks: message overhead (serialization, thread hop) can exceed the work.
- Work that needs the DOM or layout.
- Problems better solved by doing less work (virtualization, pagination, server-side aggregation) or by yielding (`scheduler.yield()`) in chunks.

### Follow-ups

- **"Worker vs `requestIdleCallback`?"** Idle callbacks still run on the main thread in idle gaps; good for low-priority small tasks. Workers truly parallelize.
- **"How do you share a worker across tabs?"** `SharedWorker` (not in all browsers on mobile historically) or one leader tab elected with Web Locks broadcasting via `BroadcastChannel`.

### References

- [MDN: Using Web Workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers)
- [Comlink](https://github.com/GoogleChromeLabs/comlink)
- [MDN: Transferable objects](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects)

## What happens when you type a URL and press Enter? The full journey, from DNS to pixels
<!--
id: url-to-pixels-journey
level: junior
tags: browser, networking, dns, tcp, tls, http, rendering, fundamentals
minutes: 10
-->

> [!PROMPT]
> Walk me through what happens from typing `https://example.com` in the address bar to seeing the page. How much detail you give is up to you; show that you know where time is spent.

> [!TLDR]
> The browser checks its caches and resolves the hostname with DNS, opens a TCP connection (or QUIC for HTTP/3), negotiates TLS, sends an HTTP request, receives HTML and starts parsing while it streams. Parsing discovers CSS, JavaScript, images and fonts, which are fetched in parallel; the browser builds the DOM and CSSOM, computes layout, paints and composites. Each step has costs you can reduce: DNS and connection setup (`preconnect`, CDN), server response time (caching), render-blocking CSS and scripts (inline critical CSS, `defer`), and large resources (compression, responsive images).

### Steps

1. **URL parsing and caches.** Check HSTS, the HTTP cache and a possible service worker.
2. **DNS lookup.** Browser, OS and resolver caches, then recursive resolution to an IP.
3. **Connection.** TCP handshake, then **TLS** handshake for HTTPS (HTTP/3 uses QUIC and merges these).
4. **Request and response.** `GET /` with headers; server may redirect, serve from a CDN edge or render HTML.
5. **Parse HTML.** The preload scanner finds resources early; CSS blocks rendering; synchronous scripts block parsing unless `defer` or `async`.
6. **Build trees.** DOM plus CSSOM become the render tree.
7. **Layout, paint, composite.** Geometry, drawing into layers, then the GPU composites them.
8. **JavaScript runs** (hydration for SSR apps), and interactions become possible.

### Where to optimize

| Stage | Tactic |
| --- | --- |
| DNS and connect | CDN, `preconnect`, HTTP/2 or HTTP/3, keep-alive |
| Server | Caching, streaming HTML, fast TTFB |
| Render blocking | Minimal critical CSS, `defer` scripts |
| Resources | Compression (gzip or brotli), image formats, code splitting |
| Repeat visits | Long-lived `Cache-Control` for hashed assets |

### Follow-ups

"Why is CSS render-blocking?" (to avoid flashing unstyled content) and "What is the difference between `defer` and `async`?" (`defer` runs in order after parsing; `async` runs as soon as downloaded, in any order).

## DOM events: capturing, bubbling, delegation, `stopPropagation` and passive listeners
<!--
id: dom-events-bubbling-delegation
level: junior
tags: dom, events, bubbling, capturing, event delegation, preventdefault, passive
minutes: 10
-->

> [!PROMPT]
> Explain event bubbling and capturing. What is event delegation and why use it? What do `preventDefault`, `stopPropagation` and `{ passive: true }` do? Implement delegation for a list where items are added dynamically.

> [!TLDR]
> An event travels from the window down to the target (capturing), fires on the target, then bubbles back up. Listeners run in the bubbling phase by default; pass `{ capture: true }` to listen on the way down. Event delegation puts one listener on a common ancestor and inspects `event.target` (usually with `closest`), which handles many and dynamically added children cheaply. `preventDefault()` cancels the browser's default action (following a link, submitting a form); `stopPropagation()` stops the event travelling further, which breaks other listeners and analytics so use it rarely; `{ passive: true }` promises you will not call `preventDefault`, letting the browser scroll without waiting for your handler.

### Delegation

```js
list.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action="delete"]');
  if (!button || !list.contains(button)) return;
  button.closest('li').remove();
});

// Works for items added later, with a single listener.
list.insertAdjacentHTML('beforeend', '<li>New <button data-action="delete">x</button></li>');
```

### Details

- `event.target` is the element that was clicked; `event.currentTarget` is the element the listener is attached to.
- Some events do not bubble (`focus`, `blur`, `mouseenter`); use `focusin` and `focusout`, or capture.
- `once: true` removes the listener after first call; `AbortController` signals can remove many at once: `addEventListener(type, fn, { signal })`.
- Touch and wheel listeners on `window` or `document` should be passive for smooth scrolling.

### In React

React attaches its listeners at the root and delegates for you; `e.stopPropagation()` stops React propagation, and mixing React handlers with native `document` listeners can cause surprising ordering.

## CSS you must know cold: the cascade, specificity, the box model and stacking contexts
<!--
id: css-cascade-specificity-box-model
level: junior
tags: css, cascade, specificity, box model, stacking context, z-index, fundamentals
minutes: 12
-->

> [!PROMPT]
> Two rules target the same element: `.card .title { color: blue }` and `#page h2 { color: red }`. Which wins and why? Explain specificity, the cascade, `box-sizing`, margin collapsing and why `z-index: 9999` sometimes does not work.

> [!TLDR]
> The cascade decides which declaration wins by, in order: origin and importance (`!important`), cascade layers, specificity, then source order. Specificity is compared as (inline, IDs, classes/attributes/pseudo-classes, elements/pseudo-elements), so `#page h2` (one ID) beats `.card .title` (two classes). `box-sizing: border-box` makes `width` include padding and border, which is almost always what you want. Vertical margins between block siblings can collapse into the larger one. `z-index` only works relative to a stacking context, so a high value inside a lower context cannot rise above elements in a higher one.

### Specificity

| Selector | Specificity |
| --- | --- |
| `h2` | 0,0,0,1 |
| `.title` | 0,0,1,0 |
| `.card .title` | 0,0,2,0 |
| `#page h2` | 0,1,0,1 |
| inline `style` | beats all selectors |

`:where()` has zero specificity, `:is()` takes its most specific argument. Prefer low-specificity, class-based selectors and `@layer` over `!important`.

### The box model

```css
*, *::before, *::after { box-sizing: border-box; }
```

Total width with content-box is `width + padding + border`; with border-box it is `width`.

### Margin collapsing

Adjacent vertical margins of block boxes merge (`20px` and `30px` become `30px`), but not in flex or grid containers, and not when padding or border separates them.

### Stacking contexts

A new context is created by `position` plus `z-index`, `opacity < 1`, `transform`, `filter`, `isolation: isolate` and more. Children's `z-index` values are compared only inside their context, which is why a modal inside a transformed parent can appear under a header. Fix by rendering overlays in a portal at the end of `body`.

### Common mistakes

Fighting specificity with `!important`; `height: 100vh` problems on mobile (use `dvh`); forgetting that `position: absolute` is relative to the nearest positioned ancestor.

## Layout choices: flexbox versus grid, responsive design, container queries and logical properties
<!--
id: css-layout-flex-grid-responsive
level: senior
tags: css, flexbox, grid, responsive design, container queries, clamp, logical properties
minutes: 14
-->

> [!PROMPT]
> Build a responsive card gallery and a page shell (header, sidebar, main, footer). When do you use flexbox, when grid, and how do you make components adapt to their container instead of the viewport?

> [!TLDR]
> Flexbox lays out one dimension (a row or a column) and lets content size drive distribution, which suits toolbars, nav bars and centering. Grid lays out two dimensions with explicit tracks, which suits page shells and galleries (`repeat(auto-fill, minmax(240px, 1fr))` gives a responsive gallery with no media queries). Use media queries for page-level changes, container queries for components that live in different-width slots, `clamp()` for fluid type and spacing, and logical properties (`margin-inline`, `padding-block`) so layouts survive right-to-left languages. Test at narrow widths and with zoom, not only at three breakpoints.

### Gallery and shell

```css
.gallery { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }

.shell {
  display: grid;
  min-height: 100dvh;
  grid-template: "header header" auto "side main" 1fr "footer footer" auto / 14rem 1fr;
}
@media (max-width: 720px) {
  .shell { grid-template: "header" auto "main" 1fr "footer" auto / 1fr; }
  .side { display: none; }
}
```

### Choosing

| Need | Tool |
| --- | --- |
| Items in a row or column, content sized | Flexbox |
| Rows and columns together, named areas | Grid |
| Component adapts to its container | `@container` queries |
| Fluid sizes | `clamp(1rem, 2vw + 0.5rem, 1.5rem)` |
| Equal-height cards with footer pinned | Grid or flex column with `margin-top: auto` |

### Container queries

```css
.card-wrap { container-type: inline-size; }
@container (min-width: 480px) { .card { display: grid; grid-template-columns: 160px 1fr; } }
```

### Details

Use `gap` instead of margins between items, `min-width: 0` on flex or grid children that must shrink, `aspect-ratio` for media boxes, and logical properties for internationalization.

### Pitfalls

Nested flex boxes to fake a grid; fixed pixel breakpoints tied to devices; text overflow (`min-width: auto` default in flex); hiding content with `display: none` and losing accessibility without a replacement.

## `fetch` gotchas: why it does not reject on a 404, what CORS protects, and a safe JSON helper
<!--
id: fetch-errors-and-cors-protection
level: junior
tags: fetch, http, errors, cors, same-origin policy, abortcontroller
minutes: 12
-->

> [!PROMPT]
> Why does `fetch` not reject on a 404 or 500? What does CORS actually protect, in one sentence? Write a small helper that handles errors properly.

> [!HINT]
> - What does a promise returned by `fetch` mean: "the server answered" or "the request succeeded"?
> - Who enforces CORS, and who does it protect?
> - What else can fail besides the status code?

> [!TLDR]
> `fetch` rejects only when no HTTP response could be obtained (network failure, DNS, CORS block, abort); an HTTP error status is still a valid response, so you must check `response.ok` yourself and throw. CORS in one sentence: it is the browser relaxing the same-origin policy so a page may read a cross-origin response only if that server opted in, which protects the user's logged-in data from being read by other sites, not the server from requests. Write a helper that throws a typed error on `!ok`, parses the body defensively, and supports timeouts.

### A helper that does it right

```js
class HttpError extends Error {
  constructor(response, body) {
    super(`HTTP ${response.status}`);
    this.status = response.status;
    this.body = body;
  }
}

async function getJson(url, init) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), ...init });
  const body = await response.json().catch(() => null);   // error pages are not always JSON
  if (!response.ok) throw new HttpError(response, body);
  return body;
}

try {
  await getJson('/api/missing');
} catch (error) {
  if (error instanceof HttpError && error.status === 404) showNotFound();
  else if (error.name === 'TimeoutError') showRetry();
  else if (error instanceof TypeError) showOffline();     // network failure or blocked by CORS
  else throw error;
}
```

```js
const res = await fetch('/api/missing');
res.ok;      // false
res.status;  // 404   (the promise still resolved)
await fetch('http://127.0.0.1:1/');   // rejects with TypeError: the connection failed
```

### What CORS is and is not

- **It is enforced by the browser,** not by the server. `curl` and other servers ignore it.
- **It protects the user,** whose cookies would otherwise let any site read their data from another site's API. The server states who may read with `Access-Control-Allow-Origin` (and `Allow-Credentials`, `Allow-Headers`).
- **It does not stop the request being sent** for "simple" requests (a cross-site form post still reaches the server), which is why CSRF defences are separate. Other requests are preceded by a preflight `OPTIONS`.
- **It does not authenticate anyone.** An allowed origin is not an authorised user.
- **A failed CORS check looks like a network error** in JavaScript (a `TypeError`); the console shows the real reason.

### Other things that go wrong

- Reading the body twice throws; call `response.clone()` first if you must.
- `204 No Content` has no body, so `response.json()` throws.
- Retry only idempotent requests, and only for network errors, `429` and `5xx`.
- `credentials: 'include'` is needed to send cookies cross-origin, and then `Allow-Origin` cannot be `*`.

### References

- [MDN: Using the Fetch API](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch)
- [MDN: Cross-Origin Resource Sharing (CORS)](https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS)

Appears in a shared list of JavaScript phone-screen prompts (second-hand; source unverified). The explanation and code are my own; the helper was run in Node against a local server.

## Refreshing `/orders/42` returns a server 404 in a single-page app: client routing, history fallback and its traps
<!--
id: spa-deep-link-404
level: junior
tags: spa, routing, history api, deployment, nginx, rewrites, 404
minutes: 12
-->

> [!PROMPT]
> Clicking a link to `/orders/42` works, but refreshing that URL returns a server 404. Why do those two actions behave differently, and how do you fix it?

> [!HINT]
> - Who handles the URL in each case: the browser's router or the server?
> - What file does the server have for `/orders/42`?
> - What should still return a 404 after your fix?

> [!TLDR]
> A link click is intercepted by the client-side router, which calls `history.pushState` and renders the route in JavaScript without asking the server for anything. A refresh (or a pasted link) is a real navigation: the browser asks the server for `/orders/42`, and the server has only `index.html` and static assets, no such file, so it answers 404. The fix is a history fallback: for navigation requests that match no file, serve `index.html` with status 200 so the router can render the route. Keep real 404s for missing assets and API paths, and return a proper 404 status for unknown routes (or use server rendering) so crawlers are not told every URL exists.

### Why they differ

```text
Click a link      router → history.pushState('/orders/42') → render      (no request)
Refresh / paste   browser → GET /orders/42 → server → ?                  (server must answer)
```

### The fix on the server

```js
// Node: a static server with a history fallback (tested)
const looksLikeFile = path.extname(pathname) !== '';

if (files.has(file)) serve(file);                       // real files first
else if (!looksLikeFile && req.method === 'GET' && accepts('text/html')) {
  res.setHeader('Cache-Control', 'no-cache');           // the shell must revalidate
  serve('/index.html');                                  // status 200: the router takes over
} else {
  res.statusCode = 404;                                  // missing assets and API paths stay 404
}
```

```text
location / { try_files $uri /index.html; }
location /assets/ { try_files $uri =404; expires 1y; add_header Cache-Control "public, immutable"; }
```

```json
{ "rewrites": [{ "source": "/((?!api/|assets/).*)", "destination": "/index.html" }] }
```

Most hosts have a switch for this (a Vercel rewrite, a Netlify `_redirects` line with `/* /index.html 200`, S3 and CloudFront custom error responses, Firebase `rewrites`). The Vite dev server does it automatically, which is why the bug only appears after deploying.

### Traps

- **Missing assets returning HTML:** if the fallback also catches `/assets/old.js`, a stale tab gets `index.html` as JavaScript and fails with a syntax error instead of a clear 404 (see the stale chunk question).
- **Soft 404s:** the server says 200 for `/orders/does-not-exist`, and search engines index junk. Render a not-found page and, when possible, send 404 (server rendering or an edge function that checks the route).
- **Relative asset paths:** `src="app.js"` on `/orders/42` resolves to `/orders/app.js`; use root-absolute paths or a `<base>`.
- **Hash routing** (`/#/orders/42`) avoids the problem because the server never sees the fragment, at the cost of ugly URLs and weaker SEO.
- **Caching:** the fallback response is the HTML shell, so give it `no-cache`.

### Follow-ups

- **"How would SSR change this?"** The server renders the right HTML for each URL, so unknown routes can truly return 404.
- **"What about a CDN?"** Configure the rewrite there, and do not cache 404s for assets for long.

### References

- [MDN: History API](https://developer.mozilla.org/en-US/docs/Web/API/History_API)
- [Vite: Building for production](https://vite.dev/guide/build)

Appears in a shared list of Angular interview prompts (second-hand; source unverified). The explanation was written by me and the fallback logic was run in Node.

## Find the node in a cloned DOM tree that matches a node in the original
<!--
id: dom-find-corresponding-node
level: senior
tags: dom, tree traversal, clonenode, index path, parentnode, siblings, space complexity, text nodes
minutes: 12
-->

> [!PROMPT]
> You are given the root of a DOM tree, the root of an identical clone of it, and a node inside the original tree. Return the node at the same position in the clone. Walk through your options and their time and space costs.

> [!HINT]
> - You cannot search the clone by `id` or selector: a clone has the same ids and attributes, and your target might have none.
> - "Same position" means the same path of child indexes from the root.
> - Nodes know their `parentNode` and their siblings.

> [!TLDR]
> Match by position, not by attributes. Three approaches: (1) traverse both trees in lockstep with two stacks until you reach the target (simple, O(n) time, but the stacks can grow to O(n) in a wide tree); (2) walk up from the target to the original root recording each node's index among its siblings, then walk down the clone using that index path (O(depth) space, and it touches only the nodes on the path plus their earlier siblings); (3) traverse both trees together with `firstChild`, `nextSibling` and `parentNode` and no stack at all (O(n) time, O(1) extra space). Use `childNodes`-style navigation (`previousSibling`, `firstChild`) rather than `children` if the target can be a text node, because `children` skips text and comments and the indexes then disagree. Return `null` when the target is not inside the original root.

### Approach 1: two stacks (elements only)

```js
function findWithStacks(rootA, rootB, target) {
  const sa = [rootA], sb = [rootB];
  while (sa.length) {
    const a = sa.pop(), b = sb.pop();
    if (a === target) return b;
    for (let i = a.children.length - 1; i >= 0; i--) { sa.push(a.children[i]); sb.push(b.children[i]); }
  }
  return null;
}
```

Time O(n). Space: the stacks hold every unvisited sibling, so a node with 1,000 children puts 1,000 entries on each. It uses `children`, so it only finds elements.

### Approach 2: index path (walk up, then down)

```js
function findByPath(rootA, rootB, target) {
  const path = [];
  for (let node = target; node !== rootA; node = node.parentNode) {
    if (!node) return null;                                   // target is not inside rootA
    let index = 0;
    for (let s = node.previousSibling; s; s = s.previousSibling) index++;   // index among childNodes
    path.push(index);
  }
  let node = rootB;
  while (path.length) node = node.childNodes[path.pop()];
  return node;
}
```

Time is proportional to the depth times the number of siblings to count, which is far below n for typical pages; space is O(depth) for the path. This is the answer the write-up calls "O(1) extra space", but strictly it is O(depth): you store one number per level.

### Approach 3: lockstep with no stack

```js
function findLockstep(rootA, rootB, target) {
  let a = rootA, b = rootB;
  while (a) {
    if (a === target) return b;
    if (a.firstChild) { a = a.firstChild; b = b.firstChild; continue; }          // go down
    while (a && a !== rootA && !a.nextSibling) { a = a.parentNode; b = b.parentNode; }   // climb back up
    if (!a || a === rootA) return null;
    a = a.nextSibling; b = b.nextSibling;                                        // go across
  }
  return null;
}
```

Time O(n), extra space O(1), because the parent pointers replace the stack. Both trees are walked in the same pre-order, so the clone's pointer is always at the matching node.

### What I tested

In jsdom, I built a 30-node tree (18 elements, plus text nodes), cloned it with `cloneNode(true)`, and for every node in the original compared each function's answer with the node at the same position in the clone (found by an independent `TreeWalker`):

- Approaches 2 and 3 matched for all 30 nodes, including text nodes; approach 1 matched for all 18 elements.
- For a text node, approach 1 returned `null`, because `children` ignores text and the index paths no longer line up.
- The root returned the clone's root; a detached `div` returned `null` from approaches 2 and 3.
- An 800-level-deep chain worked in approaches 2 and 3 with no recursion (jsdom's own `cloneNode` overflowed its stack at 5,000 levels, so I used 800).

### Edge cases and design points

- **Why not `querySelector`?** Duplicate ids and the same selectors exist in both trees; the target may have no stable selector; and the lookup would find the original's node anyway if you query the wrong root.
- **The trees must have the same shape.** If the clone was changed after cloning (children added or removed), "the same position" is undefined: say so, and validate if needed.
- **`cloneNode` copies structure and attributes, not behaviour:** event listeners and JavaScript properties you set on elements (and, by default, shadow roots) are not copied; this question assumes a faithful structural clone.
- **Why pre-order in lockstep works:** both traversals visit the same positions in the same order, so the two pointers never diverge.
- **Recursion** also works (`findRec(a, b)` returning when `a === target`), but a very deep tree can overflow the call stack.
- **Real uses:** mapping a selection in a live page to a snapshot (print view, virtual DOM diffing, undo/redo of an editor) and translating a node between a document and its serialized copy.

### Follow-ups

- **"Can you make approach 2 O(1) space?"** Not while storing the path; approach 3 avoids storage by recomputing as it walks, at the cost of visiting up to n nodes.
- **"What if the target appears in a shadow root?"** `parentNode` stops at the shadow root; you would continue through `host`.
- **"What if you must do many lookups?"** Build a `Map` from original nodes to clone nodes in one lockstep pass, then each lookup is O(1).

### References

- [MDN: Node.cloneNode()](https://developer.mozilla.org/en-US/docs/Web/API/Node/cloneNode)
- [MDN: Node.childNodes versus Element.children](https://developer.mozilla.org/en-US/docs/Web/API/Node/childNodes)
- [MDN: TreeWalker](https://developer.mozilla.org/en-US/docs/Web/API/TreeWalker)

Appears in an interview write-up shared online (second-hand; source unverified). All three functions were run in jsdom against `cloneNode(true)` trees; the shadow-root note is described, not run.
