---
id: backend-fundamentals
title: Backend Fundamentals: HTTP, APIs and Authentication
description: Language-agnostic backend basics that interviews keep asking: HTTP methods and status codes with conditional requests, REST API design (pagination, versioning, errors, idempotency), storing passwords safely, and sessions versus JWTs with refresh token rotation and role-based access control.
facets: backend, security
---

## HTTP for backend engineers: methods, safety and idempotency, status codes, and conditional requests with ETag
<!--
id: http-methods-status-codes
level: junior
tags: backend, http, rest, status codes, idempotency, etag, caching, put vs patch, 304
minutes: 25
-->

> [!PROMPT]
> Explain the main HTTP methods and what "safe" and "idempotent" mean for each. Which status codes should an API return for create, update, delete, validation errors, conflicts, missing authentication versus missing permission, and rate limiting? Show a small server that returns the right codes, and explain how `ETag` with `If-None-Match` and `If-Match` saves bandwidth and prevents lost updates.

> [!HINT]
> - If a client retries the same request because the response got lost, which methods are harmless to repeat?
> - What is the difference between 401 and 403, and between 400 and 422?
> - What should a server send when a client's cached copy is still fresh?

> [!TLDR]
> A method is safe if it does not change server state (`GET`, `HEAD`, `OPTIONS`) and idempotent if repeating it has the same effect as doing it once (those plus `PUT` and `DELETE`); `POST` is neither, and `PATCH` is not guaranteed to be idempotent. Idempotency is what makes retries after a timeout safe, and why a payment `POST` needs an idempotency key. Use status classes deliberately: 2xx success (`200` with a body, `201` with a `Location` header for a created resource, `204` with no body), 3xx for redirects and `304 Not Modified` for conditional requests, 4xx for client mistakes (`400` malformed, `401` not authenticated, `403` authenticated but not allowed, `404`, `405` with an `Allow` header, `409` conflict, `412` precondition failed, `415` wrong media type, `422` well-formed but invalid, `429` with `Retry-After`), and 5xx for server faults (`500`, `502` bad upstream, `503` unavailable, `504` upstream timeout). An `ETag` is a version token for a representation: the client sends `If-None-Match` on reads to get a cheap `304`, and `If-Match` on writes to get a `412` instead of silently overwriting someone else's change.

### Safe, idempotent, cacheable

| Method | Safe | Idempotent | Typical use |
|---|---|---|---|
| GET | yes | yes | Read a resource or a collection |
| HEAD | yes | yes | Same as GET without the body (metadata, existence) |
| OPTIONS | yes | yes | Discover allowed methods, CORS preflight |
| PUT | no | yes | Replace a resource entirely (or create at a known URL) |
| DELETE | no | yes | Remove a resource |
| POST | no | no | Create under a collection, or run an action |
| PATCH | no | not guaranteed | Partial update |

"Idempotent" is about the effect on the server, not about the response: the second `DELETE` of the same item may return `404` instead of `204` and is still idempotent, because the state afterwards is the same. `PATCH` with `{ "count": 5 }` is idempotent, but a patch such as "increment count" is not, which is why the spec does not promise it. A safe method must never be used for an action: crawlers, link prefetchers and browsers assume `GET` is harmless.

### The status codes that come up most

| Situation | Status |
|---|---|
| Read succeeded | 200 |
| Created a resource | 201 plus `Location: /items/42` |
| Succeeded, nothing to return (delete, update) | 204 |
| Accepted for background processing | 202 |
| Cached copy is still valid | 304 |
| Malformed JSON or bad parameters | 400 |
| Missing or invalid credentials | 401 (with `WWW-Authenticate`) |
| Valid credentials but not permitted | 403 |
| No such resource (or hiding that it exists) | 404 |
| Method not supported on this URL | 405 plus `Allow` |
| Duplicate, or version conflict | 409 |
| `If-Match` does not match the current version | 412 |
| Unsupported `Content-Type` | 415 |
| Well-formed body that fails validation rules | 422 (many APIs use 400 for this too; be consistent) |
| Too many requests | 429 plus `Retry-After` |
| Bug or unexpected failure | 500 |
| Dependency returned garbage, or is down | 502, 503, 504 |

Returning `200` with `{ "error": "..." }` in the body breaks clients, monitoring and caches that rely on the status line. And `401` really means "unauthenticated" despite its name, while `403` means "I know who you are, and you may not do this."

### A server that uses them

```ts
import http from 'node:http';
import { createHash } from 'node:crypto';

type Item = { id: number; name: string; version: number };
const items = new Map<number, Item>();
let nextId = 1;

const etagOf = (item: Item) => `"${createHash('sha1').update(JSON.stringify(item)).digest('hex').slice(0, 16)}"`;

function send(res: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { ...(payload && { 'Content-Type': 'application/json' }), ...headers });
  res.end(payload);
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));         // throws on malformed JSON
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const match = /^\/items(?:\/(\d+))?$/.exec(url.pathname);
    if (!match) return send(res, 404, { error: 'not found' });
    const id = match[1] ? Number(match[1]) : undefined;

    if (id === undefined) {                                          // collection: /items
      if (req.method === 'GET') return send(res, 200, [...items.values()]);
      if (req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'send application/json' });
        const body = (await readJson(req)) as { name?: unknown };
        if (typeof body.name !== 'string' || body.name.trim() === '') return send(res, 422, { error: 'name is required' });
        if ([...items.values()].some((i) => i.name === body.name)) return send(res, 409, { error: 'name already exists' });
        const item: Item = { id: nextId++, name: body.name, version: 1 };
        items.set(item.id, item);
        return send(res, 201, item, { Location: `/items/${item.id}`, ETag: etagOf(item) });
      }
      return send(res, 405, { error: 'method not allowed' }, { Allow: 'GET, POST' });
    }

    const item = items.get(id);                                      // single item: /items/:id
    if (!item) return send(res, 404, { error: 'not found' });
    if (req.method === 'GET') {
      const tag = etagOf(item);
      if (req.headers['if-none-match'] === tag) return send(res, 304, undefined, { ETag: tag });   // no body: the client already has it
      return send(res, 200, item, { ETag: tag, 'Cache-Control': 'private, max-age=0, must-revalidate' });
    }
    if (req.method === 'PUT') {
      const expected = req.headers['if-match'];
      if (expected && expected !== etagOf(item)) return send(res, 412, { error: 'item changed since you read it' });
      const body = (await readJson(req)) as { name?: unknown };
      if (typeof body.name !== 'string' || body.name.trim() === '') return send(res, 422, { error: 'name is required' });
      const updated: Item = { id, name: body.name, version: item.version + 1 };
      items.set(id, updated);
      return send(res, 200, updated, { ETag: etagOf(updated) });
    }
    if (req.method === 'DELETE') { items.delete(id); return send(res, 204); }
    return send(res, 405, { error: 'method not allowed' }, { Allow: 'GET, PUT, DELETE' });
  } catch (err) {
    if (err instanceof SyntaxError) return send(res, 400, { error: 'malformed JSON' });
    return send(res, 500, { error: 'internal error' });             // log the real error server-side; do not leak it
  }
});
```

Three details worth saying out loud. The `ETag` is a hash of the representation, so it changes exactly when the content does; strong validators are compared byte for byte. A `304` has no body, which is the saving: for a large JSON document the client sends a few hundred bytes and receives a few hundred bytes back. And `If-Match` on `PUT` is optimistic concurrency control over plain HTTP: two editors read version A, the first saves (`A` becomes `B`), and the second's `If-Match: A` now fails with `412`, so the second user is told to reload instead of overwriting the first user's work.

### Retries and idempotency keys

A client that times out on a `POST /payments` does not know whether the server processed it. Clients may safely retry `GET`, `PUT` and `DELETE`; for `POST` the standard fix is an `Idempotency-Key` header: the server stores the key with the response of the first call, and a retry with the same key returns that stored response instead of charging again. Keys need an expiry and must be scoped per user.

### Pitfalls

- Using `GET` for actions (delete, logout, "mark as read"): prefetchers and crawlers will trigger them.
- `200 OK` with an error payload, or `500` for something the client caused (for example a validation failure).
- Confusing `401` and `403`, or leaking existence with `403` when `404` is intended.
- Returning `201` without `Location`, or `204` with a body (the body is not allowed).
- Not sending `Allow` with `405`, `Retry-After` with `429`, or `WWW-Authenticate` with `401`.
- Treating `PUT` as a partial update: it replaces the resource, missing fields are cleared or defaulted.
- Leaking stack traces and SQL errors in `500` responses.

### Follow-ups

- **"PUT or PATCH?"** `PUT` replaces the whole resource and is idempotent; `PATCH` sends a delta (JSON Merge Patch or JSON Patch) and is only idempotent if the operations are.
- **"Weak versus strong ETags?"** A weak one (`W/"..."`) says "semantically equivalent" and is fine for cache validation, but not for byte-range requests or `If-Match`.
- **"How does `Cache-Control` interact with this?"** `max-age` says how long a cached copy may be used without asking; after that, the cache revalidates with `If-None-Match`, and a `304` refreshes it cheaply. `no-store` forbids storing, and `private` forbids shared caches such as a CDN.

### References

- [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110)
- [RFC 9111: HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111)
- [MDN: HTTP response status codes](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status)

From a shared Backend handbook (the HTTP, client-server and status code pages). I ran the server above on a local port and called it with `fetch`: the create, read, conditional read (`304`), stale `If-Match` (`412`), wrong method (`405` with `Allow`), wrong content type (`415`), invalid and malformed bodies (`422`, `400`), duplicate (`409`), delete (`204`, then `404` on the repeat, with the same end state) and the unknown path were each checked for status and headers.

## Designing a REST API: resources, pagination (offset versus cursor), filtering, versioning, error format and idempotent creates
<!--
id: rest-api-design
level: senior
tags: backend, rest, api design, pagination, cursor pagination, versioning, error handling, idempotency key
minutes: 30
-->

> [!PROMPT]
> How do you design a REST API for a resource such as orders? Cover URL structure, naming, the use of query parameters for filtering and sorting, why offset pagination breaks on large or changing data and how cursor (keyset) pagination fixes it, how to version an API, what a consistent error response looks like, and how to make creation safe to retry.

> [!HINT]
> - Are URLs nouns or verbs? Where does the action go for something that is not CRUD?
> - What happens to `?page=3` if a row is inserted on page 1 while the user reads page 2?
> - What does the database have to do to serve `OFFSET 1000000`?

> [!TLDR]
> Model resources as nouns in plural form (`/orders`, `/orders/42`, `/orders/42/items`), use methods for the verb, and keep URLs stable and shallow (one level of nesting is usually enough). Collections take query parameters for filtering (`?status=paid`), sorting (`?sort=-created_at`) and pagination. Offset pagination (`?page=3&limit=20`) is simple but slow on deep pages (the database still walks the skipped rows) and unstable when rows are inserted or deleted between requests (items repeat or vanish); cursor pagination returns an opaque token that encodes the last seen sort key and id, and the next query is `WHERE (created_at, id) < (:ts, :id) ORDER BY created_at DESC, id DESC LIMIT n`, which uses an index and is stable. Version with a path prefix (`/v1`) or a header for breaking changes only, and prefer additive changes. Return one error shape everywhere (a machine-readable code, a human message, field details and a request id) with accurate status codes, and make creates safe to retry with an `Idempotency-Key`.

### Resources and URLs

- Nouns, plural, lower-case with hyphens: `/orders`, `/order-items`, not `/getOrders` or `/createOrder`.
- Identify by id in the path: `GET /orders/42`. Express relationships by nesting once: `GET /orders/42/items`. Deeper nesting (`/users/1/orders/42/items/7/refunds`) couples the client to the hierarchy; expose `/items/7` as well.
- Use the HTTP method for the verb: `POST /orders` (create), `PUT /orders/42` (replace), `PATCH /orders/42` (change fields), `DELETE /orders/42`.
- For an operation that is not CRUD, model it as a sub-resource or a state change: `POST /orders/42/cancel` or `POST /orders/42/refunds` (a refund is a new thing). Pragmatic verbs in the path are acceptable when no noun fits; consistency matters more than purity.
- Return the created or updated resource (or at least its URL) so the client does not need a second call.
- Keep response fields consistent in naming (`created_at` or `createdAt`, not both), use ISO 8601 timestamps in UTC, and never expose database internals you may want to change.

### Why offset pagination fails

`OFFSET 1000000 LIMIT 20` makes the database read and discard a million rows on every request, so page N costs O(N). On changing data it is also inconsistent: if three new orders arrive while the user is on page 1, the page-2 request shifts and shows three items again, and a deletion makes an item skip. For feeds and large tables this is the wrong tool; for small, mostly static lists (admin tables with a page-number picker) it is fine and gives the "jump to page 7" feature that cursors cannot.

### Cursor (keyset) pagination

```ts
type Order = { id: number; createdAt: number; status: 'paid' | 'open' };

// A cursor is opaque to clients: base64 of the last seen sort key and id (never expose the raw shape in the contract).
const encodeCursor = (o: Order) => Buffer.from(JSON.stringify([o.createdAt, o.id])).toString('base64url');
const decodeCursor = (c: string): [number, number] => {
  const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8'));
  if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite)) throw new Error('bad cursor');
  return [v[0], v[1]];
};

// Newest first. Equivalent SQL:
//   SELECT * FROM orders
//   WHERE (created_at, id) < ($1, $2)       -- row-value comparison, served by an index on (created_at, id)
//   ORDER BY created_at DESC, id DESC
//   LIMIT $3 + 1;                           -- fetch one extra row to learn whether there is a next page
function listOrders(all: Order[], opts: { limit: number; cursor?: string }) {
  const limit = Math.min(Math.max(opts.limit, 1), 100);                         // always clamp the page size
  const sorted = [...all].sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
  let rows = sorted;
  if (opts.cursor) {
    const [ts, id] = decodeCursor(opts.cursor);
    rows = sorted.filter((o) => o.createdAt < ts || (o.createdAt === ts && o.id < id));
  }
  const page = rows.slice(0, limit + 1);
  const hasMore = page.length > limit;
  const data = page.slice(0, limit);
  return { data, nextCursor: hasMore ? encodeCursor(data[data.length - 1]) : null };
}
```

The tie-breaker (`id`) is essential: `created_at` alone is not unique, and rows with equal timestamps would be skipped or repeated across page boundaries. Because the query is "everything after this key", inserts at the head and deletions elsewhere do not disturb the pages already read, and the database seeks directly to the key through the index, so every page costs about the same. The price is that you can only go forward and back, not jump to an arbitrary page, and the sort order must be deterministic and match an index. A typical response is `{ "data": [...], "next_cursor": "..." }`, with a `Link: <...>; rel="next"` header as an optional extra.

### Filtering, sorting and field selection

- Filtering by equality: `?status=paid&customer_id=7`; ranges: `?created_after=2026-01-01`. Whitelist the allowed fields and operators, and never pass the query string into SQL as a column name.
- Sorting: `?sort=-created_at,id` (a leading minus for descending); allow only indexed columns.
- Partial responses (`?fields=id,status`) help mobile clients; expand relations on request (`?include=items`) instead of always nesting.
- Search across text is a separate concern (`/orders?q=...` backed by a search index), not a `LIKE '%x%'` over a large table.

### Versioning

Prefer evolving without breaking: add fields, never rename or remove, tolerate unknown fields on input and make clients ignore unknown fields on output. When a breaking change is unavoidable, version it: a path prefix (`/v1/orders`) is the most visible and the easiest to route and cache; a header (`Accept: application/vnd.example.v2+json` or `API-Version: 2`) keeps URLs stable but is harder to test in a browser. Support the old version for a published period, send `Deprecation` and `Sunset` headers, and track usage per version before turning one off.

### One error shape

```ts
type ApiError = {
  error: {
    code: string;                                   // stable, machine-readable: "validation_failed", "order_not_found"
    message: string;                                // human-readable, safe to show; not a stack trace
    details?: { field: string; issue: string }[];   // per-field validation problems
    requestId: string;                              // ties the response to the server logs
  };
};

function validationError(requestId: string, details: { field: string; issue: string }[]): { status: 422; body: ApiError } {
  return { status: 422, body: { error: { code: 'validation_failed', message: 'The request body is invalid.', details, requestId } } };
}
```

Clients branch on `code`, not on `message` text or on the status alone. The same shape for 4xx and 5xx (a `500` returns the code `internal_error` and the request id, and the details go only to the logs) lets one error handler cover the whole SDK. The standard `application/problem+json` format (RFC 9457) defines a similar structure if you prefer an existing convention.

### Safe, retryable creates

Clients retry `POST /orders` when a response is lost, and without protection that creates two orders. Accept an `Idempotency-Key` header (a client-generated UUID); store it with the outcome of the first request, in the same transaction as the order, with a unique constraint on `(user_id, key)`. A repeat returns the stored response (same status and body) instead of executing again, and a repeat with the same key but a different body is rejected with `422` or `409`. Expire keys after a day or so.

### Pitfalls

- Verbs in URLs for plain CRUD, mixed singular and plural names, inconsistent casing.
- Offset pagination on a large or fast-changing table, or no maximum page size.
- Cursor pagination on a non-unique sort key without a tie-breaker.
- Returning unbounded collections.
- Leaking internal ids that reveal volume (use opaque ids or UUIDs when that matters) and not checking ownership (an authorization bug: `GET /orders/42` for someone else's order should be `404` or `403`).
- Breaking changes without a version, or a new version for every small change.
- `200 OK` for errors, or a different error body per endpoint.

### Follow-ups

- **"REST or GraphQL or gRPC?"** REST is the default for public, cacheable, resource-style APIs; GraphQL helps when many clients need different shapes of the same graph (at the cost of caching and query-cost control); gRPC suits internal service-to-service calls with strict schemas and streaming.
- **"How do you add bulk operations?"** A `POST /orders:batch` or a collection-level `PATCH`, with per-item results and partial-failure semantics defined (`207` Multi-Status or a result array).
- **"Rate limits in the contract?"** Return `429` with `Retry-After` and publish limits in headers such as `RateLimit-Remaining`.

### References

- [RFC 9457: Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457)
- [Use The Index, Luke: Paging Through Results](https://use-the-index-luke.com/no-offset)
- [RFC 9110: HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110)

From a shared Backend handbook (the REST API design pages). I tested `listOrders` against a plain "sort everything, take a slice" reference on 3,000 random data sets that contain many equal timestamps: walking every page by cursor returned each order exactly once and in order, for page sizes from 1 to 12, and an insert at the head between two page requests changed nothing that had already been read, while offset pages repeated an item in the same scenario.

## Storing passwords safely: salted slow hashes (scrypt, bcrypt, Argon2), timing-safe comparison, pepper and login hardening
<!--
id: auth-password-storage
level: junior
tags: backend, security, authentication, password hashing, scrypt, bcrypt, argon2, salt, pepper, timing attack
minutes: 22
-->

> [!PROMPT]
> How should a backend store user passwords and check them at login? Why are plain text, SHA-256 and encryption the wrong answers? What do a salt and a pepper do, why must the hash be deliberately slow, how do you compare hashes without leaking timing information, and what else belongs in a login endpoint?

> [!HINT]
> - If your database leaks, what can an attacker do with a table of unsalted SHA-256 hashes on a graphics card?
> - What would two users with the same password look like in the database with and without a salt?
> - Why is `a === b` a poor way to compare secrets?

> [!TLDR]
> Never store passwords, and never store anything you could reverse. Store the output of a password hashing function that is salted (a random value per user, so equal passwords differ and precomputed tables are useless) and deliberately slow and memory-hard (Argon2id, scrypt or bcrypt, with a cost you tune to about 100 ms on your hardware), so that an attacker with a stolen database can only guess a few thousand passwords per second per core instead of billions. A fast general-purpose hash such as SHA-256 is designed for speed and is the wrong tool; encryption is wrong because the key exists and can be stolen too. Store the algorithm, its parameters and the salt next to the hash in one string, so you can raise the cost later and rehash on the next successful login. Compare with a constant-time function (`crypto.timingSafeEqual`), return the same generic error for an unknown user and a wrong password, rate-limit attempts, and optionally add a pepper (a server-side secret kept outside the database) as defense in depth.

### What goes wrong with the wrong choices

| Approach | Problem |
|---|---|
| Plain text | Any leak or insider exposes every password, which users reuse elsewhere |
| Reversible encryption | The key lives near the data; one breach exposes all passwords at once |
| Fast hash (MD5, SHA-1, SHA-256) | Billions of guesses per second on a GPU; common passwords fall in seconds |
| Unsalted hash | Identical passwords produce identical hashes; precomputed rainbow tables work; one crack cracks everyone with that password |
| Salted fast hash | Better, but each guess is still cheap |
| Salted, slow, memory-hard hash | Each guess costs real time and memory: the intended design |

A salt is not secret; it only has to be unique and random (16 bytes or more). Its job is to force the attacker to attack each user separately. Slowness is the actual brake: the work factor is a parameter, so as hardware gets faster you raise it.

### A working implementation with Node's built-in scrypt

```ts
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type BinaryLike } from 'node:crypto';

const scrypt = (password: BinaryLike, salt: BinaryLike, keylen: number, opts: { N: number; r: number; p: number; maxmem: number }) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))));

const PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };   // about 32 MiB of memory per hash; tune N to ~100 ms
const KEYLEN = 32;

// Stored format: scrypt$N$r$p$salt(base64)$hash(base64); everything needed to verify is in the string.
export async function hashPassword(password: string, params = PARAMS): Promise<string> {
  const salt = randomBytes(16);                                          // unique per password, from a CSPRNG
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, params);
  return ['scrypt', params.N, params.r, params.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, N, r, p, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt' || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const params = { N: Number(N), r: Number(r), p: Number(p), maxmem: PARAMS.maxmem };
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, params);
  return actual.length === expected.length && timingSafeEqual(actual, expected);   // constant-time compare
}

// Raise the cost over time: if the stored parameters are weaker than today's, rehash after a successful login.
export const needsRehash = (stored: string) => Number(stored.split('$')[1]) < PARAMS.N;
```

Notes on the choices: `scrypt` is built into Node, so there is nothing to install; bcrypt (a native or pure-JS package) and Argon2id (the current recommendation of the OWASP guidance, via an `argon2` package) work the same way and store their parameters and salt inside the encoded string. `timingSafeEqual` takes the same time whether the first or the last byte differs, which removes the signal that `===` leaks (it returns at the first differing byte); it requires equal lengths, hence the length check. Normalizing Unicode (`NFKC`) makes the same visible password hash identically across keyboards. Bcrypt silently ignores everything after 72 bytes, so with bcrypt pre-hash or limit the length; with any scheme, cap the maximum accepted length (for example 1,024 characters) so nobody can send a megabyte password to burn CPU.

### The login endpoint around the hash

```ts
type User = { id: string; email: string; passwordHash: string };

// A dummy hash for unknown emails, so that "no such user" takes about as long as "wrong password".
const DUMMY_HASH = hashPassword('dummy-password-for-timing');   // a promise, created once at startup

export async function login(findUser: (email: string) => Promise<User | undefined>, email: string, password: string) {
  const user = await findUser(email.trim().toLowerCase());
  const ok = await verifyPassword(password, user?.passwordHash ?? (await DUMMY_HASH));
  if (!user || !ok) return { ok: false as const, error: 'Invalid email or password' };   // one message for both cases
  return { ok: true as const, userId: user.id };
}
```

Without the dummy hash, an unknown email returns in a millisecond and a known one in about 100 ms, so an attacker can list which emails have accounts. A single generic message (the same status, body and timing) is the same idea on the wire.

### Pepper

A pepper is a secret value, common to all users, mixed into the hash (for example with HMAC-SHA-256 before hashing, or by encrypting the stored hash) and kept in a secret manager or hardware module, not in the database. If only the database leaks, the attacker is missing the pepper and cannot even begin guessing. It adds protection only when the pepper stays out of the database's blast radius, and it complicates rotation (store a pepper version next to each hash), so treat it as an extra layer after the basics.

### The rest of the checklist

- Rate-limit by account and by IP, with exponential backoff or temporary lockout (and watch that lockout can be abused to lock users out), and add multi-factor authentication for sensitive accounts.
- Enforce a length minimum (12 or more) rather than composition rules, allow long passphrases and password managers (do not block paste), and check new passwords against a list of breached passwords.
- Always use HTTPS, never log request bodies that contain passwords, and never email a password. A reset flow sends a single-use, short-lived, random token whose hash you store, never the old password.
- Send the same response for "if this email exists, we sent a link" so the reset form does not reveal accounts.
- Prefer delegating to an identity provider (OIDC, passkeys) where possible: the safest password is the one you do not store.

### Pitfalls

- A single global salt (a "pepper in the database"): attackers still crack the whole table in one pass.
- Inventing your own scheme (hash of hash, salt concatenated in a clever way); use the library's encoded format.
- Comparing with `===`, `==` or `Buffer.equals`.
- Setting the cost once and never revisiting it, or setting it so high that a login burst becomes a denial of service: hashing uses CPU and memory, so run it with a concurrency limit and keep it off the main event loop (Node's `scrypt` and `pbkdf2` async versions already run on the thread pool).
- Returning different messages or timings for unknown users and wrong passwords.
- Logging the password on failed logins.

### Follow-ups

- **"How do you migrate from MD5 to scrypt without asking everyone to reset?"** Wrap: store `scrypt(md5hash)` for all rows now, and on each successful login rehash the real password with the new scheme and drop the wrapper.
- **"Why is Argon2id preferred?"** It is memory-hard and resists GPU and ASIC cracking, with tunable memory, iterations and parallelism; the `id` variant balances side-channel and tradeoff attacks.
- **"What about passkeys?"** WebAuthn replaces the shared secret with a per-site key pair: the server stores only a public key, so there is nothing to crack in a leak and no phishable password.

### References

- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [Node.js crypto: scrypt and timingSafeEqual](https://nodejs.org/api/crypto.html)

From a shared Backend handbook (the authentication pages). I ran the code on Node 22: the same password hashes to different strings (random salts), verification succeeds only for the right password, a one-character change fails, the stored string carries its own parameters so a hash made with a lower `N` still verifies and is flagged by `needsRehash`, a tampered hash or an unknown algorithm label is rejected, and a timing measurement of a known versus unknown email through `login` showed both taking about the same time because of the dummy hash.

## Sessions versus JWTs: how each works, short-lived access tokens with rotating refresh tokens, revocation, and role-based access control
<!--
id: auth-sessions-jwt-refresh-rbac
level: senior
tags: backend, security, authentication, authorization, jwt, sessions, refresh token, token rotation, rbac, cookies
minutes: 35
-->

> [!PROMPT]
> Compare server-side sessions with JSON Web Tokens for authenticating API requests. Show how a JWT is built and verified (and the attacks on careless verification), design access and refresh tokens with rotation and reuse detection, explain how you log a user out or revoke access when tokens are stateless, and add role-based authorization on top. Where should the token live in a browser?

> [!HINT]
> - What does the server have to store for a session, and what does it have to store for a JWT?
> - What does a verifier do if the header says `"alg": "none"`?
> - If a refresh token is stolen and the attacker uses it first, what does the real user's next refresh look like?

> [!TLDR]
> A session stores state on the server (a random id in a cookie that maps to the user in a database or Redis), so revoking it is deleting a row, at the price of a lookup on every request. A JWT is a signed, self-contained claim set (`header.payload.signature`, base64url) that any service holding the key can verify without a lookup, which suits distributed APIs, but it cannot be revoked before it expires. So use a short-lived access token (about 5 to 15 minutes) plus a long-lived, opaque, rotating refresh token stored server-side (hashed): each refresh issues a new pair and invalidates the old refresh token, and presenting an already-used refresh token means theft, so revoke the whole family. Verification must pin the algorithm (never trust the header's `alg`, reject `none`, never accept an HS256 token against an RS256 public key), check the signature with a constant-time compare, and check `exp`, `iss` and `aud`. In a browser keep the refresh token in an `HttpOnly; Secure; SameSite` cookie, and authorize with roles or permissions checked on the server for every request, never on claims the client can edit.

### Sessions

On login the server creates a random, unguessable session id (128 bits or more from a CSPRNG), stores `{ userId, createdAt, expiresAt }` under it (Redis or a database), and sends it as `Set-Cookie: sid=...; HttpOnly; Secure; SameSite=Lax`. Each request carries the cookie and the server looks the session up. Logging out deletes the entry; "log out everywhere" deletes all of a user's entries; a banned user loses access immediately. The costs are a store lookup per request and a shared store across servers (sticky sessions or Redis), and cookies need CSRF protection when `SameSite` is not enough.

### JWTs

A JWT is three base64url parts: a header (`{"alg":"HS256","typ":"JWT"}`), a payload of claims (`sub` subject, `iat` issued at, `exp` expiry, `iss` issuer, `aud` audience, plus your own such as `role`) and a signature over `header.payload`. The payload is encoded, not encrypted: anyone can read it, so keep secrets out. The signature proves it was issued by a holder of the key and not changed.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');
const sign = (input: string, secret: string) => createHmac('sha256', secret).update(input).digest();

type Claims = { sub: string; role: string; exp: number; iat: number; iss: string; aud: string };

export function signJwt(claims: Omit<Claims, 'iat' | 'exp'>, secret: string, ttlSeconds: number, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64(JSON.stringify({ ...claims, iat, exp: iat + ttlSeconds }));
  return `${header}.${payload}.${b64(sign(`${header}.${payload}`, secret))}`;
}

export function verifyJwt(token: string, secret: string, expected: { iss: string; aud: string }, now = Date.now()): Claims {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const [h, p, s] = parts;
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
  if (header.alg !== 'HS256') throw new Error('unexpected algorithm');          // pin it; never trust the token to choose ("none" dies here)
  const good = sign(`${h}.${p}`, secret);
  const given = Buffer.from(s, 'base64url');
  if (given.length !== good.length || !timingSafeEqual(given, good)) throw new Error('bad signature');
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Claims;
  if (typeof claims.exp !== 'number' || claims.exp <= Math.floor(now / 1000)) throw new Error('token expired');
  if (claims.iss !== expected.iss || claims.aud !== expected.aud) throw new Error('wrong issuer or audience');
  return claims;
}
```

The classic verification bugs: honoring `alg: none` (an unsigned token that the library accepts); accepting HS256 for a service that expects RS256, so the attacker signs with the public key used as an HMAC secret ("algorithm confusion"); skipping `exp`, `iss` or `aud` (a token meant for another service gets accepted); a weak or hard-coded secret (use 32 random bytes or more); and trusting `kid` or `jku` headers that point somewhere the attacker controls. In production use a maintained library (`jose`) and keep the same rules. For multiple services, sign with an asymmetric key (RS256, ES256 or EdDSA) so that only the auth service holds the private key and others verify with the public key (published at a JWKS endpoint, with rotation by `kid`).

### Choosing

| | Server session | JWT access token |
|---|---|---|
| State | On the server | In the token |
| Revoke at once | Yes (delete) | No, only at expiry (or with a denylist, which brings state back) |
| Per-request cost | A store lookup | A signature check, no network |
| Cross-service use | Needs a shared store | Natural |
| Size on the wire | Tiny id | Hundreds of bytes |
| Stale data | Always current | Claims (like `role`) stay stale until expiry |

A single-server web app with a browser front end is usually best served by sessions. JWTs earn their complexity when many services, mobile clients or third parties must verify identity without calling a central store. "JWT for everything" is a common over-engineering.

### Access token plus rotating refresh token

```ts
import { createHash, randomBytes } from 'node:crypto';

type RefreshRecord = { userId: string; family: string; used: boolean; expiresAt: number };
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export class RefreshStore {
  private byHash = new Map<string, RefreshRecord>();                  // store only a hash, so a leaked table cannot be replayed
  private revokedFamilies = new Set<string>();

  issue(userId: string, family = randomBytes(8).toString('hex'), now = Date.now()): string {
    const token = randomBytes(32).toString('base64url');              // opaque: not a JWT, nothing to decode
    this.byHash.set(sha256(token), { userId, family, used: false, expiresAt: now + 30 * 24 * 3600 * 1000 });
    return token;
  }

  // One use per token. Returns a new token in the same family, or throws.
  rotate(token: string, now = Date.now()): { userId: string; token: string } {
    const rec = this.byHash.get(sha256(token));
    if (!rec || rec.expiresAt <= now || this.revokedFamilies.has(rec.family)) throw new Error('invalid refresh token');
    if (rec.used) {                                                    // an old token came back: someone has a copy
      this.revokedFamilies.add(rec.family);                            // kill the whole chain; both parties must log in again
      throw new Error('refresh token reuse detected');
    }
    rec.used = true;
    return { userId: rec.userId, token: this.issue(rec.userId, rec.family, now) };
  }

  logout(token: string) { const rec = this.byHash.get(sha256(token)); if (rec) this.revokedFamilies.add(rec.family); }
}
```

Why rotation matters: a refresh token that never changes is a 30-day password if it is stolen. With rotation, each use invalidates the old one. If the attacker refreshes first, the real user's next refresh presents an already-used token; if the user refreshes first, the attacker's copy is the stale one. Either way the reuse is visible, and revoking the family limits the damage to one access-token lifetime. Real clients also need a short grace window or request de-duplication, because two browser tabs can race to refresh at once and look like reuse.

### Logging out and revoking with stateless access tokens

- Keep access tokens short (5 to 15 minutes) so a stolen one dies quickly; logout deletes the refresh family and the client drops the access token.
- For immediate revocation (a ban, a password change, a compromised account), add a small server-side check: a per-user `tokenVersion` or `notBefore` timestamp in the token compared to the database (cached), or a denylist of token ids (`jti`) kept until each expires. This trades some statelessness back for control, and it is a deliberate decision.
- Changing a user's role does not change tokens already issued: it takes effect at the next refresh unless you check the database on sensitive operations.

### Authorization: roles and permissions

```ts
type Role = 'viewer' | 'editor' | 'admin';
const PERMISSIONS: Record<Role, ReadonlySet<string>> = {
  viewer: new Set(['article:read']),
  editor: new Set(['article:read', 'article:write']),
  admin: new Set(['article:read', 'article:write', 'article:delete', 'user:manage']),
};

export const can = (role: Role, permission: string) => PERMISSIONS[role]?.has(permission) ?? false;

// Authentication answers "who are you" (401 if unknown); authorization answers "may you" (403 if not).
export function authorize(token: string | undefined, secret: string, permission: string): { status: 200 | 401 | 403; userId?: string } {
  if (!token) return { status: 401 };
  let claims: Claims;
  try { claims = verifyJwt(token, secret, { iss: 'auth.example.com', aud: 'api.example.com' }); } catch { return { status: 401 }; }
  return can(claims.role as Role, permission) ? { status: 200, userId: claims.sub } : { status: 403 };
}
```

Check permissions on the server for every request, close to the data, and deny by default (an unknown role has no permissions). Roles are coarse; add ownership checks for object-level rules ("an editor may change only their own articles"), because the most common real vulnerability is broken object-level authorization: `GET /orders/42` returning someone else's order because only authentication was checked. For finer needs, move to permissions or policy-based models (ABAC, relationship-based access control as in Zanzibar-style systems).

### Where the token lives in a browser

- Cookies with `HttpOnly` cannot be read by JavaScript, so an XSS bug cannot steal them (it can still make requests as the user while the page is open). They need `Secure`, a `SameSite` setting (`Lax` or `Strict`) and CSRF protection for state-changing requests when cross-site requests are possible.
- `localStorage` is readable by any script on the page, so one XSS vulnerability leaks the token for good; it is simpler for cross-domain APIs but a worse default.
- A common arrangement: the refresh token in an `HttpOnly`, `SameSite`, path-restricted cookie, and the short-lived access token held only in memory by the app.

### Pitfalls

- Putting secrets or personal data in the payload because it "looks encrypted".
- Verifying with the algorithm named in the token header, or skipping `exp`, `iss` and `aud`.
- Long-lived access tokens with no revocation plan.
- Refresh tokens that never rotate, are stored in plain text, or are JWTs without server-side state.
- Roles read from the client, or only the UI hiding admin buttons.
- Using the same secret for everything, or committing it to the repository.
- Confusing 401 and 403.

### Follow-ups

- **"What about OAuth 2.0 and OpenID Connect?"** OAuth delegates authorization (access tokens for APIs); OIDC adds an ID token that proves who logged in. For public clients use the authorization code flow with PKCE.
- **"How do you rotate the signing key?"** Publish several public keys in a JWKS, stamp tokens with `kid`, sign with the new key, and keep verifying with the old one until its tokens have expired.
- **"Why not just sessions behind a load balancer?"** That works well with a shared store such as Redis; JWTs are not a requirement for scaling.

### References

- [RFC 7519: JSON Web Token](https://www.rfc-editor.org/rfc/rfc7519)
- [RFC 9700: OAuth 2.0 Security Best Current Practice](https://www.rfc-editor.org/rfc/rfc9700)
- [OWASP JSON Web Token Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_for_Java_Cheat_Sheet.html)

From a shared Backend handbook (the authentication, JWT and authorization pages). I ran the code on Node 22. For the JWT: a valid token verifies, a payload edited to claim the admin role, a wrong secret, an `alg: none` token with an empty signature, an HS384 header, an expired token, and a wrong issuer or audience are each rejected, and my token verifies the same as one produced by an independent HMAC computation. For the refresh store: a normal rotation chain works, replaying the first token after a rotation revokes the whole family (the newest token stops working too), expired and unknown tokens fail, and logout revokes the chain. The role table was checked for allow, deny and unknown-role cases through `authorize`, which returns 401, 403 and 200 as expected.
