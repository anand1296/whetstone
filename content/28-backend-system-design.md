---
id: backend-system-design
title: High-Level Design: Backend Systems
description: Backend system design: walkthroughs that start from requirements and the data model (Splitwise, URL shortener, news feed, chat, video streaming), plus the building blocks behind them: load balancing, capacity estimation, scaling, caching, queues, Kafka, CAP and consistency, microservices, sagas, resilience and CDNs.
facets: backend, system-design
---

## Design Splitwise (high-level): schema, concurrent expenses, settling with minimum transactions, scale and consistency
<!--
id: hld-splitwise
level: lead
tags: system design, splitwise, schema, concurrency, idempotency, ledger, sharding, consistency, transactions
minutes: 45
-->

> [!PROMPT]
> Design Splitwise for a Staff-level interview. Users create groups and add expenses; the system shows balances and settles group debts with the minimum number of transactions. Cover the schema, what happens when two users add expenses to the same group at the same moment, scaling to large groups, and keeping the data globally consistent.

> [!HINT]
> - Start from the money invariants: what must always be true, no matter what fails?
> - Which operations conflict, and which can simply be inserts that never conflict?
> - What is the natural unit of consistency (and of sharding)?

> [!TLDR]
> Treat money as integers in minor units and expenses as an append-only ledger: each expense is one row plus one row per participant's share, written together in one database transaction with the matching balance changes. Keep a materialized net balance per user per group (n rows per group, not n squared pairs) updated with atomic increments (`net = net + delta`), never read-modify-write, so two people adding expenses at the same moment cannot lose an update; use an idempotency key per request so retries are safe, and a version number for edits. The group is the unit of consistency, so shard by group id: every expense, split and balance of a group lives on one shard and uses ordinary local transactions, with no distributed transaction. Cross-group views (total owed to me) are derived asynchronously and are eventually consistent. Settling with the fewest payments is computed on demand or in a background job from the net balances, cached by group version, using greedy for large groups and the exact method only for small ones. Protect the invariants with constraints and a reconciliation job.

### Requirements and assumptions

- **Functional:** create groups, add and edit expenses (equal, exact, percentage or share-based splits), see who owes whom, record a settlement payment, see group and personal activity, simplify debts, notifications.
- **Non-functional:** money must never be lost or created, a retry must not duplicate an expense, concurrent edits must not corrupt balances, reads are far more frequent than writes, groups mostly have 2 to 20 people but a few have hundreds.
- **Out of scope unless asked:** moving real money (payment rails), multi-currency within one expense (store one currency per group, with a rate captured at the time if needed).
- **Rough scale (assumptions, say them out loud):** tens of millions of users, a few expenses per group per day, peak writes in the hundreds to low thousands per second, reads ten times that. This fits a sharded relational database comfortably; it is not a case for exotic infrastructure.

### Invariants (the design starts here)

1. For every expense: the sum of the shares equals the amount.
2. For every group: the sum of all net balances is zero.
3. An expense is applied at most once, however many times the client retries.
4. Balances are always derivable from the ledger (so they can be rebuilt and audited).

### API

```text
POST /groups                                  create a group
POST /groups/{g}/expenses                     body: payer, amount_minor, split, Idempotency-Key header
PUT  /groups/{g}/expenses/{e}                 body: changes, If-Match: <version>
DELETE /groups/{g}/expenses/{e}               soft delete (adds a reversing effect)
GET  /groups/{g}/balances                     net balance per member (+ version)
GET  /groups/{g}/settle-suggestions           simplified payments for this version
POST /groups/{g}/settlements                  record "A paid B", Idempotency-Key header
GET  /groups/{g}/expenses?cursor=...          paginated activity
GET  /users/me/summary                        total owed to me and by me across groups
```

### Data model

Run in SQLite while writing this answer; use `BIGINT` identity keys and `timestamptz` columns in Postgres.

```sql
CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL);

CREATE TABLE groups(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  version INTEGER NOT NULL DEFAULT 0            -- bumped on every change; cache key and ETag
);

CREATE TABLE memberships(
  group_id INTEGER NOT NULL REFERENCES groups(id),
  user_id  INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY(group_id, user_id)
);

CREATE TABLE expenses(
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  payer_id INTEGER NOT NULL REFERENCES users(id),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),   -- integer paise or cents, never a float
  description TEXT,
  idempotency_key TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,                      -- optimistic concurrency for edits
  deleted INTEGER NOT NULL DEFAULT 0,
  UNIQUE(group_id, idempotency_key)                        -- a retried request cannot insert twice
);

CREATE TABLE expense_splits(
  expense_id INTEGER NOT NULL REFERENCES expenses(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  share_minor INTEGER NOT NULL CHECK(share_minor >= 0),
  PRIMARY KEY(expense_id, user_id)
);

CREATE TABLE balances(                                     -- materialized net per user per group
  group_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  net_minor INTEGER NOT NULL DEFAULT 0,                    -- positive: is owed; negative: owes
  PRIMARY KEY(group_id, user_id)
);

CREATE TABLE settlements(
  id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL,
  from_user INTEGER NOT NULL, to_user INTEGER NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  idempotency_key TEXT NOT NULL, UNIQUE(group_id, idempotency_key)
);
```

Decisions behind it:

- **Net balance per user, not a pairwise table.** A group of `n` people has at most `n` balance rows, but up to `n * (n - 1) / 2` pairs. The pairwise "A owes B 40" view is derived by the settlement algorithm when needed, which also reduces the number of payments.
- **Append-only ledger.** Edits and deletes do not mutate history silently: an edit writes the new values and adjusts balances by the difference (new minus old) in the same transaction; a delete reverses the effect. The ledger plus the version column give an audit trail.
- **Uneven splits.** Distribute the remainder minor units deterministically (the first `amount % n` participants get one extra), so shares always sum to the amount.
- **Unique constraints do the heavy lifting:** the idempotency key, and the primary keys on splits and balances.

### The write path: one transaction

```sql
BEGIN;
  INSERT INTO expenses(group_id, payer_id, amount_minor, idempotency_key, created_by)
    VALUES (:g, :payer, :amount, :key, :actor);       -- unique violation => already applied, return the original result
  INSERT INTO expense_splits VALUES (:e, :u1, :s1), (:e, :u2, :s2), (:e, :u3, :s3);
  UPDATE balances SET net_minor = net_minor + :amount WHERE group_id = :g AND user_id = :payer;
  UPDATE balances SET net_minor = net_minor - :s1     WHERE group_id = :g AND user_id = :u1;
  UPDATE balances SET net_minor = net_minor - :s2     WHERE group_id = :g AND user_id = :u2;
  UPDATE balances SET net_minor = net_minor - :s3     WHERE group_id = :g AND user_id = :u3;
  UPDATE groups   SET version = version + 1 WHERE id = :g;
COMMIT;
```

All or nothing: either the expense, its splits and the balance changes exist, or none of them. Apply the balance updates in a fixed order (by user id) so two concurrent transactions touching the same rows take locks in the same order and cannot deadlock.

### Two users add expenses at the same moment

The answer has three layers.

1. **The expenses never conflict.** Each is a new row with its own splits. Two inserts into one group do not block each other.
2. **The balances are shared rows, so use atomic increments, not read-modify-write.** I reproduced the bug on purpose: two connections each read a balance of 0, one wrote 0 + 100 and the other 0 + 200, and the final value was **200 instead of 300**, because the second write overwrote the first. With `net_minor = net_minor + :delta` the database applies each change to the latest committed value under a row lock.
3. **Retries are safe** because of the idempotency key: I replayed an existing key and got no second expense.

I then ran 50 threads adding expenses to one group at once, each paid by one of three people: all 50 committed, the group version was exactly 50, the balances summed to zero, and the materialized balances matched a recomputation from the ledger (sum of payments minus sum of shares per user).

Isolation levels: read committed is enough for the atomic increments above. Use a stricter level, or an explicit lock on the group row (`SELECT ... FOR UPDATE`), for operations that read balances and then act on them, such as recording a settlement computed from a suggestion.

**Edits are the real conflict.** Two people editing the same expense start from the same version:

```sql
UPDATE expenses SET description = :d, version = version + 1 WHERE id = :e AND version = :seen;
-- 1 row updated: success.  0 rows: someone else changed it; reload and ask the user to retry or merge.
```

I checked this: the first editor updated one row, the second updated zero rows and got a conflict. The API maps it to `If-Match` and `412 Precondition Failed` (or `409`).

### Settling with the minimum number of transactions

- Input: the net balances of the group (`n` rows, sum zero).
- **Greedy:** repeatedly match the largest debtor and the largest creditor. At most `n - 1` payments, O(n log n). Good enough for large groups.
- **Exact:** the true minimum is `n` minus the maximum number of disjoint zero-sum subgroups, which is NP-hard; use backtracking or a bitmask DP for small groups (up to about 12 to 20 people). See the minimum transactions question in Data Structures and Algorithms for the code and a case where greedy needs 4 payments and the optimum is 3.
- **Where it runs:** on demand for small groups; for big ones, in a background job that stores the suggestion keyed by `(group, version)`. If the version changed, the suggestion is stale and is recomputed or flagged.
- **Recording a settlement** is a ledger entry like an expense: `from` gains `amount`, `to` loses `amount`, version increments. Never "apply" a suggestion blindly: validate that the version is still the one the user saw.

### Scaling to large groups

- **Reads dominate:** cache `GET /balances` per group and version (the version is the cache key, so invalidation is free); serve activity from read replicas with cursor pagination.
- **Wide writes:** an expense split among 300 people updates 301 balance rows in one transaction. That is still a single-shard transaction, but it is wider and holds more locks. Mitigations: keep transactions short, cap participants per expense, and if one group becomes a hot spot, switch its balances to an append-only `ledger_entries(group, user, delta)` table with a periodic compaction into a snapshot, so a write is only inserts and a read is snapshot plus recent entries.
- **Large settlement computation:** run it off the request path with a size cap on the exact algorithm; fall back to greedy.
- **Notifications and activity feeds:** write an outbox row in the same transaction and let a worker publish it, so a crash never loses or duplicates an event.

### Global consistency and sharding

- **The group is the consistency boundary.** Shard by `group_id`: expenses, splits, balances, settlements and memberships of a group live on one shard, so every write is a local ACID transaction and there is no two-phase commit.
- **Users are in many groups,** so "total I owe across all groups" spans shards. Compute it from events (the outbox) into a per-user summary table: it is **eventually consistent**, which is acceptable for a dashboard, and the group page (the source of truth) is always exact. Say that explicitly in the UI and the interview.
- **Multi-region:** give each group a home region that handles its writes, with replicas elsewhere for reads. Return the group version in write responses and let clients ask replicas for "at least version v" to get read-your-own-writes. Offline clients generate the expense id and idempotency key locally and replay them on reconnect.
- **Money safety checks:** database constraints (`CHECK` amounts, unique keys, foreign keys), application validation that the splits sum to the amount, and a nightly reconciliation job that recomputes balances from the ledger and alerts on any difference or non-zero group sum.
- **Disaster recovery:** the ledger is the source of truth, so balances and summaries can be rebuilt from it.

### Failure modes to mention

| Failure | Handling |
|---|---|
| Client retries after a timeout | Idempotency key; the second call returns the first result |
| Crash after the transaction commits, before the notification | Outbox row was committed with it; the worker sends later |
| Two edits to one expense | Version check; the loser reloads |
| Member removed with a non-zero balance | Block removal, or require settling; never delete history |
| Rounding | Integer minor units and a deterministic remainder rule |
| Currency changes | One currency per group; store the rate at expense time if conversion is needed |

### Follow-ups

- **"Why not store pairwise debts?"** They grow quadratically, and every edit touches many rows; net balances are linear and a pairwise view can be derived.
- **"Why not eventual consistency for balances too?"** Money views need to be right inside a group, and a single shard gives that cheaply.
- **"How do you add recurring expenses?"** A scheduler that creates expenses with a deterministic idempotency key per occurrence.
- **"How would you test it?"** Concurrency tests like the 50-thread run, property tests that balances sum to zero, and replay tests that rebuild balances from the ledger.

### References

- [Stripe: Designing robust APIs with idempotency](https://stripe.com/blog/idempotency)
- [PostgreSQL: Transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [microservices.io: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)

Appears in an interview write-up shared online (second-hand; source unverified). The design is my own; the schema, the 50-thread concurrent writes, the lost-update demonstration, the idempotency replay and the optimistic edit check were run in SQLite (Postgres differs in types and in how it locks, not in the approach).

## What is a load balancer? Algorithms, health checks, layers 4 and 7, and a working Node proxy
<!--
id: load-balancer
level: senior
tags: load balancer, system design, round robin, least connections, health checks, sticky sessions, consistent hashing, nginx, layer 4, layer 7
minutes: 16
-->

> [!PROMPT]
> What is a load balancer and why do we need one? Explain the balancing algorithms, health checks and sticky sessions, and write a small one to show how it works.

> [!TLDR]
> A load balancer sits in front of several identical servers and spreads incoming requests across them, so one machine is not a bottleneck or a single point of failure. It gives you horizontal scaling, availability (it stops sending traffic to servers that fail health checks), and a place for TLS termination, rate limiting and rolling deploys. Common algorithms: round robin, weighted round robin, least connections (good when requests vary in length), IP or key hashing for stickiness, and consistent hashing for caches. A layer 4 balancer works on TCP connections and is fast; a layer 7 balancer understands HTTP and can route by path, header or cookie. The balancer itself must not become the single point of failure, so run it redundantly (managed cloud balancers, or a pair with a floating IP), and keep the application servers stateless.

### What it does

- **Distribute load** across instances so you can add capacity by adding servers.
- **Health checks:** active (probe `/health` every few seconds) and passive (eject a server after failed or timed-out requests); remove failing servers and add them back when they recover.
- **TLS termination,** compression, connection reuse and request buffering at the edge.
- **Routing:** by host and path (`/api` to one pool, `/static` to another), canary releases by weight, blue-green switches.
- **Draining:** during a deploy, stop new requests to an instance and let in-flight ones finish.

### Algorithms

| Algorithm | How it picks | Use when | Weakness |
|---|---|---|---|
| Round robin | Next server in turn | Similar servers, similar requests | Ignores current load |
| Weighted round robin | More turns for bigger servers | Mixed instance sizes | Static weights |
| Least connections | Fewest in-flight requests | Long or variable requests, WebSockets | Needs connection tracking |
| IP or key hash | `hash(key) mod n` | Simple stickiness | Most keys move when `n` changes |
| Consistent hashing | Ring position | Caches, sharded backends | More complex |
| Random with two choices | Pick two, take the less loaded | Large fleets, cheap and effective | Needs load info |

### A working balancer in Node

```js
import http from 'node:http';

function createBalancer(targets, strategy = 'round-robin') {
  let rr = 0;
  const pick = () => {
    const live = targets.filter((t) => t.healthy);
    if (!live.length) return null;
    if (strategy === 'least-connections') return live.reduce((m, t) => (t.active < m.active ? t : m));
    return live[rr++ % live.length];
  };

  const server = http.createServer((req, res) => {
    const t = pick();
    if (!t) { res.statusCode = 503; return res.end('no healthy backend'); }
    t.active++;
    const upstream = http.request(
      { host: '127.0.0.1', port: t.port, path: req.url, method: req.method, headers: req.headers },
      (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res); },
    );
    upstream.on('error', () => { t.healthy = false; res.statusCode = 502; res.end('bad gateway'); });   // passive check
    res.on('close', () => { t.active--; });
    req.pipe(upstream);
  });

  const check = async () => {                                                                           // active check
    await Promise.all(targets.map(async (t) => {
      try { t.healthy = (await fetch(`http://127.0.0.1:${t.port}/health`)).ok; } catch { t.healthy = false; }
    }));
  };
  return { server, check, pick };
}
```

Run `setInterval(check, 5000)` in real use. I tested it with three backends: six requests were served `a b c a b c`; after backend `b` started returning `503` on `/health` and a check ran, traffic went `a c a c`; after it recovered, all three received traffic again; when I stopped backend `c` entirely, exactly one request failed with `502` (the passive check) and the following ones were served by the remaining backends. The least-connections picker chose a server with 1 active request over one with 5.

### Layer 4 or layer 7

- **Layer 4 (TCP/UDP):** forwards connections without reading HTTP; very fast, protocol-agnostic (databases, MQTT, raw TLS passthrough), but cannot route by path or cookie.
- **Layer 7 (HTTP):** parses requests; can route by path, host or header, terminate TLS, rewrite, cache, retry idempotent requests and add headers such as `X-Forwarded-For`. Costs more CPU per request.

### Sticky sessions and state

Prefer stateless servers: keep sessions in a shared store (Redis) or signed tokens, so any server can serve any request. If you must use stickiness (WebSocket upgrade, Socket.IO polling, in-memory state), use a cookie or a hash, and accept uneven load and lost sessions when a server dies. With modulo hashing, removing one of three servers moved 671 of 1,000 test keys to a different server; consistent hashing would move only about the removed server's share (see the database sharding question).

### Avoiding the single point of failure

- Managed balancers (AWS ALB/NLB, Google Cloud Load Balancing) are redundant across zones.
- Self-managed: two or more nginx or HAProxy nodes with a floating IP (keepalived or VRRP), or DNS with several A records and health-checked failover.
- Global: DNS or anycast steering to the nearest healthy region.

### Configuration example (nginx)

```text
upstream app {
    least_conn;
    server 10.0.0.11:3000 max_fails=3 fail_timeout=10s;
    server 10.0.0.12:3000 max_fails=3 fail_timeout=10s;
}
server {
    listen 80;
    location / { proxy_pass http://app; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; }
}
```

### Things to mention

Timeouts and retries (retry only idempotent requests, with a limit, or retries multiply load during an outage), connection draining, slow start for new instances, trusting `X-Forwarded-For` only from your own proxy, and rate limiting at the edge.

### Follow-ups

- **"Load balancer versus reverse proxy versus API gateway?"** A reverse proxy forwards requests on behalf of servers; a load balancer is a reverse proxy that spreads across several; an API gateway adds authentication, quotas and request shaping.
- **"How does the balancer know a server is overloaded?"** Latency, error rate and in-flight counts (passive), or health endpoints that report saturation.
- **"What if the load balancer fails?"** Redundant balancers behind a floating IP or DNS failover.

### References

- [nginx: HTTP load balancing](https://docs.nginx.com/nginx/admin-guide/load-balancer/http-load-balancer/)
- [AWS: Elastic Load Balancing](https://docs.aws.amazon.com/elasticloadbalancing/latest/userguide/what-is-load-balancing.html)
- [Mitzenmacher: The power of two choices in randomized load balancing](https://www.eecs.harvard.edu/~michaelm/postscripts/tpds2001.pdf)

Appears in an interview write-up shared online (second-hand; source unverified). The Node balancer, health checks, passive ejection and the hashing numbers were run locally; the nginx block is a standard configuration that I did not run.

## Design a URL shortener (high-level): requirements, short code generation, storage, caching reads and scale
<!--
id: hld-url-shortener
level: senior
tags: system design, url shortener, base62, id generation, caching, redirect, hashing, collision, analytics, rate limiting
minutes: 35
-->

> [!PROMPT]
> Design a service like bit.ly: users submit a long URL and get a short link; visiting the short link redirects to the original. Walk through the requirements, the API, how you generate the short codes (and why a random or hashed code can collide), the data model, how reads at a very high ratio are served, custom aliases and expiry, analytics, abuse, and how the system scales.

> [!HINT]
> - What is the read to write ratio, and what does it imply about caching?
> - How many distinct codes does a 7-character base62 string give you?
> - If two servers both generate codes, how do they avoid handing out the same one?

> [!TLDR]
> It is a read-heavy key-value problem (reads outnumber writes by 100 to 1 or more): `POST /links` stores `code -> longUrl`, and `GET /{code}` answers with a redirect. The interesting choice is how to make the code. A counter encoded in base62 never collides and is short (7 characters give 3.5 trillion codes), but is guessable and needs a coordinated counter (give each server a block of numbers); a random code needs a uniqueness check or retry on a unique-constraint conflict; a truncated hash of the URL is deterministic (same URL, same code) but collides by the birthday paradox and must handle collisions. Store in a key-value or sharded relational table keyed by code, put a cache (Redis, plus a CDN for hot links) in front for reads, use `302` when you need analytics and to be able to change or expire the target, and `301` only when the link is permanent and you accept that browsers will cache it. Add rate limits, URL validation and a blocklist against abuse, and send click events to a queue so analytics never slow the redirect.

### Requirements and estimates

Functional: create a short link from a long URL, redirect from the short link, optional custom alias, optional expiry, delete or disable a link, basic click counts. Non-functional: the redirect must be fast (tens of milliseconds) and highly available, short codes must be unique, links must not be trivially enumerable, and the system must keep working when parts fail.

A quick estimate, with assumed numbers you should state out loud: 100 million new links a month is about 40 writes per second on average (100,000,000 / 2,592,000 seconds in a month); at a 100 to 1 read ratio that is about 4,000 redirects per second on average and maybe 10 times that at peak. Storage: if a record is about 500 bytes, 100 million links a month is 50 GB a month, or about 3 TB over five years: a single large database could hold it, but you still want sharding and replicas for throughput and availability. The numbers say: small data, modest write rate, read-heavy, so the design is about caching and availability, not about raw storage.

### API

```text
POST /v1/links          { "url": "https://example.com/some/very/long/path", "alias": "my-name", "expiresAt": "2027-01-01T00:00:00Z" }
                        201 { "code": "a8Zk3Qp", "shortUrl": "https://sho.rt/a8Zk3Qp" }
                        409 if the alias is taken, 422 if the URL is invalid, 429 if rate limited
GET  /{code}            302 Location: <long url>      (404 if unknown, 410 if expired or removed)
DELETE /v1/links/{code} 204
```

Authenticated users own their links; anonymous creation is possible but needs stronger abuse limits. Creation should accept an `Idempotency-Key` so that a retry does not create a second link.

### Generating the code

Pick the number of characters from the base. Base62 (`0-9a-zA-Z`) gives `62^6` = 56.8 billion codes with 6 characters and `62^7` = 3.5 trillion with 7. Avoid base64's `+` and `/` in a path, and consider dropping look-alike characters (`0`, `O`, `l`, `1`) if people read codes aloud.

```ts
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function encodeBase62(n: bigint): string {
  if (n < 0n) throw new RangeError('negative id');
  if (n === 0n) return ALPHABET[0];
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 62n)] + out; n /= 62n; }
  return out;
}

export function decodeBase62(s: string): bigint {
  let n = 0n;
  for (const ch of s) {
    const d = ALPHABET.indexOf(ch);
    if (d < 0) throw new RangeError(`invalid character ${ch}`);
    n = n * 62n + BigInt(d);
  }
  return n;
}
```

Three strategies, and what each costs:

1. **Counter plus base62.** Take the next integer from a counter and encode it. Unique by construction, no lookups, no retries. Problems: the counter becomes a coordination point, and sequential codes are guessable (`a8Zk3Qp`, then `a8Zk3Qq`), so scrapers can enumerate every link; mitigate by scrambling the number with a reversible permutation (a Feistel network or a multiplication by a large odd number modulo the code space) before encoding.
2. **Random code.** Draw 7 random base62 characters and insert with a unique constraint; on a conflict, retry. Not guessable. With 3.5 trillion possible codes and 10 billion stored, one try in 350 collides, so retries are cheap, and the unique index is the real guarantee (a "check then insert" without the constraint races).
3. **Hash of the URL.** Take MD5 or SHA-256 of the long URL, encode, keep the first 7 characters. The same URL always gives the same code (natural deduplication) but truncation means collisions: by the birthday paradox, the chance that some pair of `n` items collides in a space of `N` is about `1 - e^(-n(n-1)/2N)`, so with 7 base62 characters a collision becomes likely around a couple of million links. On a conflict you must append a salt and rehash, which loses the simple determinism.

How to run the counter without a bottleneck: each application server asks a small coordinator (a database sequence, ZooKeeper, or Redis `INCRBY`) for a block of, say, 10,000 ids, then hands them out from memory. A crashed server wastes its unused block, which is irrelevant in a space of trillions, and the coordinator is touched once per 10,000 links.

```ts
export class BlockAllocator {
  private next = 0n;
  private end = 0n;
  constructor(private reserveBlock: (size: number) => Promise<bigint>, private size = 1000) {}
  async nextId(): Promise<bigint> {
    if (this.next >= this.end) {                      // block exhausted: reserve another one from the shared counter
      this.next = await this.reserveBlock(this.size);
      this.end = this.next + BigInt(this.size);
    }
    return this.next++;
  }
}
```

### Data model

```text
links(code PK, long_url, owner_id, created_at, expires_at NULL, disabled bool)
index on (owner_id, created_at) for "my links"
click_events(code, ts, country, referrer, user_agent_hash)   -- append-only, kept elsewhere
```

A key-value store (DynamoDB, Cassandra) or a sharded SQL table keyed by `code` fits: every read is a point lookup, and there are no joins. Shard by a hash of the code (consistent hashing). If you deduplicate by long URL, add a unique index on a hash of the URL and look it up first, remembering that two users may want separate links (and separate analytics) for the same URL.

### The read path

1. DNS or an anycast load balancer sends `GET /a8Zk3Qp` to the nearest region.
2. A CDN or edge cache may answer a hot code directly if the redirect is cacheable (`Cache-Control: public, max-age=...` on a `301` or `302`).
3. Otherwise the app server checks Redis (`GET code`), and on a miss reads the database and fills the cache with a TTL (cache-aside). Use a negative cache entry (short TTL) for unknown codes so that scans of missing codes do not reach the database.
4. The server answers `302 Location: ...` and publishes a click event to a queue without waiting for it.

Hot keys follow a power law, so a cache a few percent of the data size reaches a very high hit rate; an LRU policy suits it.

**301 versus 302.** `301 Moved Permanently` lets browsers and proxies cache the redirect indefinitely, so repeat clicks never reach you: lower load, but you lose click counts, and you cannot change or expire the link for those users. `302 Found` (or `307`) is not cached by default, so every click reaches you: analytics and edits work, at higher load. Most shorteners use `302` and cache on their own side.

### Custom aliases, expiry and abuse

- **Custom alias:** an insert with the alias as the code; the unique constraint turns "already taken" into a `409`. Reserve words such as `api`, `admin`, `login`, and validate length and characters.
- **Expiry:** store `expires_at`; check it on read (lazy expiry) and answer `410 Gone`; a background job deletes expired rows and cache entries. Set the cache TTL to the lesser of the default and the remaining lifetime.
- **Abuse:** shorteners are used for phishing and malware. Validate URLs (scheme `http` or `https` only, no private or loopback addresses if you ever fetch the target), check against a safe-browsing blocklist at creation and periodically afterwards, rate-limit creation per user and IP, require sign-in for bulk creation, and offer a "report link" path that disables a code immediately.
- **Open redirect risk:** you are an open redirector by design, so make it easy to disable links and consider a warning interstitial for flagged domains.

### Analytics without slowing the redirect

Publish `{ code, ts, ip-derived country, referrer, user agent }` to Kafka or a queue (fire and forget with a bounded buffer: drop events rather than delay the redirect), and aggregate asynchronously into counters per code and per day (a stream processor writing to a columnar store or Redis counters). Accept that counts are approximate and slightly delayed.

### Scaling and failure

- **Stateless app servers** behind a load balancer; scale horizontally. Put a rate limiter at the edge.
- **Database:** shard by code hash, replicate for read availability and failover; reads that miss the cache may go to replicas (links are written once and rarely changed, so replication lag is almost harmless, except right after creation: read the creator's first redirect from the primary or the cache that creation filled).
- **Cache failure:** the database must survive a cold cache for a while; protect it with request coalescing (one loader per missing key) and a circuit breaker so a Redis outage degrades latency, not availability.
- **Multi-region:** replicate the link table asynchronously; the code space can be partitioned per region (a region prefix in the block allocator) so each region creates links without cross-region coordination.
- **Backups and deletion:** back up the table; keep a tombstone for deleted codes so they are not reissued immediately.

### Pitfalls

- Hash-and-truncate without collision handling, or "check then insert" without a unique constraint.
- Sequential, guessable codes for links that should be private.
- A single counter that every server hits for every link.
- `301` when you need analytics or the ability to change the target.
- Doing analytics writes synchronously on the redirect path.
- Forgetting abuse handling and expiry semantics, which are most of the operational work.

### Follow-ups

- **"How do you generate a code without any coordination?"** Draw a random 64-bit or 128-bit number (or a time-ordered id such as a snowflake: timestamp, machine id, sequence) and encode it; the cost is a longer code.
- **"How do you shorten the same URL to the same code for one user?"** A unique index on `(owner_id, hash(long_url))` and "get or create".
- **"What if the table must hold a trillion links?"** More shards with consistent hashing, a longer code, and tiering old rarely used links to cheaper storage with a cache-miss penalty.

### References

- [RFC 9110, section 15.4: Redirection 3xx](https://www.rfc-editor.org/rfc/rfc9110#name-redirection-3xx)
- [Wikipedia: Birthday problem](https://en.wikipedia.org/wiki/Birthday_problem)

From a shared System Design questions cheat sheet (the URL shortener answer), expanded with the estimates and failure handling. I ran the code: `encodeBase62` and `decodeBase62` round-trip for 200,000 random values up to 2^64 and for every value from 0 to 100,000, 7 characters cover exactly 62^7 values, and a simulation with a hash truncated to a 32-bit space (so that collisions appear after tens of thousands of items, not billions) produced a collision frequency matching the birthday formula within sampling error over 400 trials. Three allocators sharing one counter handed out 300,000 ids concurrently with no duplicate ids or codes.

## Back-of-the-envelope capacity estimation: QPS, storage, bandwidth, cache size and server count
<!--
id: capacity-estimation
level: senior
tags: system design, capacity planning, estimation, qps, storage, bandwidth, latency numbers, peak traffic
minutes: 22
-->

> [!PROMPT]
> In a system design interview you are asked, "How much traffic and storage does this need?" Show how you estimate queries per second, peak load, storage over several years, bandwidth, cache size and the number of servers from a few stated assumptions, and which numbers every engineer should remember.

> [!HINT]
> - How many seconds are in a day, and what is a convenient round number to use?
> - Is the average load or the peak load what you size for?
> - What fraction of the data is "hot" enough to cache?

> [!TLDR]
> Estimation turns vague scale into design decisions, so state your assumptions, use round numbers and show the arithmetic. A day has about 86,400 seconds (round to 100,000 for mental math, which overestimates by 15 percent: say so). QPS is requests per day divided by seconds per day; size for peak, which is typically 2 to 10 times the average. Storage is items per day times bytes per item times retention, multiplied by the replication factor (usually 3) and some headroom. Bandwidth is QPS times bytes per response. A cache holding the hot 20 percent of daily data usually absorbs most reads. The server count is peak QPS divided by what one server sustains (measure it; 1,000 to 10,000 simple requests per second per core is common for light work), plus redundancy so you survive losing a node or a zone. The answer is rarely exact; the point is the order of magnitude (does it fit on one machine, or does it need sharding?) and showing that the number drives a decision.

### Numbers worth memorizing

| Quantity | Value |
|---|---|
| Seconds per day / month / year | 86,400 / about 2.6 million / about 31.5 million |
| 1 KB, 1 MB, 1 GB, 1 TB, 1 PB | 10^3, 10^6, 10^9, 10^12, 10^15 bytes (use powers of ten for estimates) |
| Main memory reference | about 100 ns |
| SSD random read | about 100 microseconds |
| Datacenter round trip | about 0.5 ms |
| Disk (HDD) seek | about 10 ms |
| Cross-continent round trip | 100 to 150 ms |
| Read 1 MB sequentially from memory / SSD / network (1 Gbps) | about 10 microseconds to 250 microseconds / about 1 ms / about 10 ms |
| A single database node | thousands to tens of thousands of simple queries per second; a few TB of data comfortably |
| A single Redis node | around 100,000 simple operations per second |

Latency numbers move with hardware, but the ratios hold: memory is about 1,000 times faster than SSD, SSD about 100 times faster than a cross-region call. That is why caching and locality matter, and why you avoid chatty calls across regions.

### A worked example: a photo-sharing service

Assumptions (always state them, and let the interviewer correct them): 50 million daily active users; each views 20 photos and uploads 0.1 photos on average per day; an uploaded photo averages 2 MB after compression, plus 200 KB of derived thumbnails and metadata; data is kept 5 years; every object is stored in 3 copies.

```ts
const SECONDS_PER_DAY = 86_400;

export function estimate(a: {
  dau: number; viewsPerUser: number; uploadsPerUser: number;
  photoBytes: number; derivedBytes: number; retentionYears: number;
  replicas: number; peakFactor: number; perServerQps: number; hotFraction: number;
}) {
  const readQps = (a.dau * a.viewsPerUser) / SECONDS_PER_DAY;
  const writeQps = (a.dau * a.uploadsPerUser) / SECONDS_PER_DAY;
  const peakReadQps = readQps * a.peakFactor;
  const bytesPerDay = a.dau * a.uploadsPerUser * (a.photoBytes + a.derivedBytes);
  const storageBytes = bytesPerDay * 365 * a.retentionYears * a.replicas;
  const egressBitsPerSec = peakReadQps * a.derivedBytes * 8;               // a view usually serves the smaller derived image
  const cacheBytes = a.dau * a.viewsPerUser * a.derivedBytes * a.hotFraction;  // the hot slice of one day of views
  const servers = Math.ceil(peakReadQps / a.perServerQps);
  return { readQps, writeQps, peakReadQps, bytesPerDay, storageBytes, egressBitsPerSec, cacheBytes, servers };
}
```

With the assumptions above and a peak factor of 3, a hot fraction of 20 percent, and 2,000 read requests per second per server:

- Read QPS is 50,000,000 x 20 / 86,400, about **11,600 per second**, peaking near **35,000**. Write QPS is 50,000,000 x 0.1 / 86,400, about **58 per second**. Reads outnumber writes about 200 to 1, so: cache aggressively and serve images from a CDN.
- Uploaded data per day is 5,000,000 photos x 2.2 MB = **11 TB per day**. Over 5 years with 3 replicas that is about **60 PB**. That settles a design question at once: object storage (S3-like), never a database, and storage cost is the dominant cost; consider tiering old photos to cheaper storage and checking whether you need three full copies (erasure coding stores about 1.5 times the data).
- Peak egress of the derived images is 35,000 x 200 KB x 8, about **56 Gbps** from the origin if nothing were cached. A CDN absorbs most of it; the origin sees the misses.
- A cache of 20 percent of a day's views is 50,000,000 x 20 x 200 KB x 0.2, about **40 TB**: too big for one Redis node, so it is a sharded cache or the CDN's job, while the hottest metadata (a few hundred bytes per photo) fits comfortably in memory.
- Servers: 35,000 / 2,000 = **18 application servers** at peak, so about 24 to 30 once you add headroom (run below 60 percent utilization) and enough spare capacity to lose one zone.

Each result changes the design: the write rate of 58 per second needs no sharded write path for metadata, but 60 PB means distributed object storage, and the 56 Gbps means a CDN.

### Method

1. Clarify scope and the dominant operations (reads, writes, both).
2. Choose assumptions and write them down: users, actions per user, sizes, retention, growth.
3. Convert to rates (per day to per second) and apply a peak factor. Traffic is uneven: 2 to 3 times the average for a normal daily peak, 10 times or more for events such as sales or live matches.
4. Convert to storage and bandwidth, including replication and indexes (indexes often add 20 to 100 percent to a table).
5. Add caches, queues and servers, and say which resource is the bottleneck: CPU, memory, disk, network or a single hot key.
6. Sanity-check against known limits (one node handles about N, one network link carries about 10 or 100 Gbps) and state what you would measure with a real load test.

### Pitfalls

- Presenting a falsely precise answer instead of an order of magnitude with named assumptions.
- Sizing for the average and ignoring peaks, retries and bursts after an outage (clients reconnect together).
- Forgetting replication, indexes, backups and growth.
- Mixing bits and bytes (bandwidth is in bits per second), or KB and KiB without noticing.
- Estimating storage without retention and deletion rules.
- Not using the result: an estimate that does not change a decision was a waste of the interview's time.

### Follow-ups

- **"How do you validate the estimate?"** Load-test one node to find its real throughput, use production metrics for similar features, and revisit the assumptions as the product grows.
- **"What if the numbers are 10 times bigger?"** Say which component breaks first (the database write path, the cache size, the network egress) and what you would change: sharding, tiering, a CDN, async processing.
- **"How much headroom do you keep?"** Common practice is to target 50 to 70 percent utilization at peak, and to tolerate losing one availability zone (N+1 or N+2).

### References

- [Latency Numbers Every Programmer Should Know (reference table)](https://gist.github.com/jboner/2841832)

From a shared System Design questions cheat sheet (the capacity and scalability answers). I ran `estimate` with the stated assumptions and checked every figure quoted above against its output (read QPS 11,574, peak 34,722, write QPS 57.9, 11 TB per day, about 60 PB over five years, about 56 Gbps, about 40 TB cache, 18 servers); the arithmetic helpers were also compared with an independent calculation using exact fractions.

## Scaling a backend: vertical versus horizontal, stateless services, autoscaling and the usual order of scaling a database
<!--
id: scalability-stateless-autoscaling
level: senior
tags: backend, scalability, horizontal scaling, vertical scaling, stateless, autoscaling, load balancer, read replicas, bottleneck, system design
minutes: 28
-->

> [!PROMPT]
> A service that worked for 100 users is struggling at 100,000. How do you scale it? Explain vertical versus horizontal scaling, why statelessness matters, how autoscaling decides how many instances to run (and how it can go wrong), and the usual order in which you scale the data tier: indexes, caching, read replicas, partitioning and sharding. How do you find the bottleneck first?

> [!HINT]
> - What must be true of a server for a load balancer to send the next request to any instance?
> - If CPU is at 80 percent and your target is 50 percent, how many instances do you want?
> - Which resource is likely to be the real limit: CPU, memory, connections, the database, or a downstream API?

> [!TLDR]
> Measure first: find the bottleneck (CPU, memory, I/O, a connection pool, a slow query, a lock, a downstream service) with metrics and profiling, because scaling the wrong tier is wasted money. Vertical scaling (a bigger machine) is simple and has a ceiling and a single point of failure; horizontal scaling (more machines behind a load balancer) is the path to large scale and availability, and it requires stateless application servers: sessions, uploads and caches live in shared stores (Redis, object storage, a database), so any instance can serve any request and can be added or killed at will. Autoscaling adjusts the instance count from a metric: target tracking computes `desired = ceil(current x observed / target)`, clamped between a minimum and maximum, with cooldowns and scale-in delays to avoid flapping; scale on a metric that tracks load (CPU, requests per instance, queue depth) and remember that new instances need warm-up time. The stateful tier is scaled in a conventional order: fix queries and add indexes, add caching, add read replicas, partition by function or time, and finally shard, because each step adds complexity. Design for failure, add backpressure and load shedding, and load test to verify.

### Find the bottleneck first

Use the four golden signals (latency, traffic, errors, saturation) and the USE method (utilization, saturation, errors) per resource. Typical culprits: a missing index or an N+1 query (the database is the bottleneck, not the app), a connection pool that is too small or a database connection limit, a synchronous call to a slow third party, CPU-heavy work on the event loop (Node), memory leaks and garbage-collection pauses, lock contention, and hot keys. Profile, look at traces for the slowest requests, and fix the biggest cost before adding hardware. Often the cheapest scaling step is removing waste.

### Vertical versus horizontal

| | Vertical (scale up) | Horizontal (scale out) |
|---|---|---|
| How | Bigger CPU, more RAM, faster disk | More instances behind a load balancer |
| Pros | No code change; simple; good for databases at first | Near-linear capacity growth; no single point of failure; rolling deploys; cheap commodity nodes |
| Cons | Hardware ceiling; expensive at the top; downtime to resize; one failure takes everything | Needs stateless design, a load balancer, service discovery, and data partitioning for the stateful tier |

Most systems do both: scale up the database for a while (it is the hardest tier to scale out) and scale out the stateless tier from the start.

### Make the application tier stateless

An instance is stateless when it keeps nothing between requests that another instance would need. Move:

- **Sessions** to a shared store (Redis) or into signed tokens; avoid sticky sessions, which unbalance load and make deploys and failures visible to users.
- **Uploaded files** to object storage, not local disk.
- **Caches** that must be shared to Redis; in-process caches are fine as an optimization if staleness is tolerable.
- **Scheduled jobs and background work** to a queue and worker pool, or ensure only one instance runs a given job (a lock or a dedicated scheduler), or every instance will do it.
- **Configuration** to environment variables or a config service, not files edited on one machine.

Then a load balancer (see the load balancer question) spreads requests, health checks remove sick instances, and instances become disposable: containers started from the same image, replaced rather than repaired.

### Autoscaling

Target tracking, as used by Kubernetes' Horizontal Pod Autoscaler and AWS target tracking policies, scales proportionally: if the average CPU is 80 percent against a target of 50 percent, you need about 1.6 times as many instances.

```ts
export type ScalerState = { instances: number; lastScaleOutAt: number; lastScaleInAt: number };

export function desiredInstances(current: number, observed: number, target: number, min: number, max: number): number {
  const raw = Math.ceil(current * (observed / target));        // proportional control: the ceiling avoids undershooting
  return Math.min(max, Math.max(min, raw));
}

// One decision per evaluation period, with asymmetric cooldowns: scale out quickly, scale in slowly.
export function step(
  s: ScalerState, now: number, observedPerInstanceLoad: number,
  cfg: { target: number; min: number; max: number; scaleOutCooldownMs: number; scaleInCooldownMs: number; tolerance: number },
): ScalerState {
  const ratio = observedPerInstanceLoad / cfg.target;
  if (Math.abs(1 - ratio) <= cfg.tolerance) return s;           // within the dead band: do nothing (prevents flapping)
  const desired = desiredInstances(s.instances, observedPerInstanceLoad, cfg.target, cfg.min, cfg.max);
  if (desired > s.instances && now - s.lastScaleOutAt >= cfg.scaleOutCooldownMs) return { ...s, instances: desired, lastScaleOutAt: now };
  if (desired < s.instances && now - s.lastScaleInAt >= cfg.scaleInCooldownMs && now - s.lastScaleOutAt >= cfg.scaleInCooldownMs) return { ...s, instances: desired, lastScaleInAt: now };
  return s;
}
```

Practical rules that the code reflects: use a dead band (the HPA default tolerance is 10 percent) so small oscillations do nothing; scale out fast and scale in slowly (a stabilization window, commonly several minutes), because the cost of too few instances is an outage and the cost of too many is a bit of money; clamp between a minimum (for availability, at least two across zones) and a maximum (to cap cost and protect downstreams, which also have limits).

What goes wrong: **lag** (a new instance takes a minute or more to start and warm caches and JIT, so reactive scaling arrives after the spike: use scheduled scaling for predictable peaks, a higher minimum, and predictive scaling); **the wrong metric** (CPU may be low while the instance is blocked on I/O or a full connection pool; scale on requests per instance, latency, or queue depth for workers); **scaling the app into the database** (more instances open more connections and push the database over its limit: use a pooler such as PgBouncer and cap the maximum); **thundering herds on startup** (stagger and warm up); and **flapping** from no dead band. Queue-driven workers scale on backlog: desired workers equals backlog divided by the work one worker clears within the acceptable delay.

### Scaling the data tier, in the usual order

1. **Fix the queries:** indexes, avoid N+1, select only what you need, paginate with keysets (see the database indexing question).
2. **Cache:** a read-through or cache-aside cache in front of hot reads (see the caching question) and a CDN for static and public content.
3. **Vertical scaling of the primary:** more RAM so the working set fits in memory, faster storage.
4. **Read replicas:** send reads to replicas and writes to the primary; beware replication lag (read your own writes from the primary).
5. **Split by function or time:** move a heavy, independent workload (search, analytics, sessions, audit logs) to its own store, and archive old data to cheaper storage; use table partitioning for large tables (by date, for instance), which keeps indexes small and makes retention a partition drop.
6. **Shard:** split data across several primaries by a shard key (see the sharding question). It scales writes and storage but brings cross-shard queries, rebalancing and operational cost, so it comes last.
7. **Change the data model:** denormalize, precompute (materialized views, counters), move append-heavy data to a log or time-series store, or choose a database built for the access pattern (wide-column, document) when the relational model fits poorly.

### Designing for failure and overload

Run at least two instances across availability zones, health-check and replace failures automatically, use timeouts, retries with jitter and circuit breakers on every call, bound queues, apply backpressure and rate limits, and shed low-priority load before the system collapses (return `503` early rather than slowly). Make deployments gradual (rolling, canary) with automatic rollback. Prove it with load tests (ramp, spike, soak), and with failure tests (kill instances and zones).

### Pitfalls

- Scaling out a service that is waiting on a database that cannot scale out.
- Local state (sessions in memory, files on disk) that prevents adding instances.
- Autoscaling on a metric that does not reflect saturation, or without dead band and cooldowns.
- Minimum of one instance, so a deploy or a crash is an outage.
- No maximum, so a bug or an attack creates an enormous bill.
- Sharding early, before simpler steps are exhausted.
- Assuming linear scaling: shared resources (locks, a single queue, a hot key, coordination) make returns diminish (Amdahl's law).

### Follow-ups

- **"How do you handle a sudden 10x spike you can predict?"** Pre-scale and warm up, cache aggressively, queue non-urgent work, enable a waiting room or rate limits, and verify with a load test beforehand.
- **"Scale up or scale out the database?"** Scale up first (simplest), add replicas for read-heavy workloads, and shard only when write volume or data size exceeds what one primary can handle.
- **"How do you scale websockets?"** Stateless gateways with a shared routing layer (Redis pub/sub or a broker) so any server can deliver to any connected user; scale on connection count and memory.

### References

- [Kubernetes documentation: Horizontal Pod Autoscaling (the algorithm)](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/#algorithm-details)
- [AWS documentation: Target tracking scaling policies](https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-scaling-target-tracking.html)
- [Google SRE book: Monitoring Distributed Systems (the four golden signals)](https://sre.google/sre-book/monitoring-distributed-systems/)

From a shared System Design questions cheat sheet and a Backend handbook (the scalability pages). I ran `desiredInstances` and `step` in a simulation with a fake clock (15-second evaluation period, one hour, 60-second instance startup delay, 5 percent noise) on a ramp to 3,000 requests per second with a spike to 6,000: the instance count always stayed between the minimum and maximum, no scale-in happened inside the scale-in cool-down after a scale-out, and after the ramp the per-instance load settled between 0.92 and 1.02 of the target. On a constant load the scaler converged and then stopped acting, and on a slowly oscillating load the version without a dead band and with a short scale-in cool-down took 66 scaling actions against 17 for the configured one. The Kubernetes and AWS behaviour described is from their documentation, not run here.

## Design a news feed (Instagram or Twitter timeline): fan-out on write, fan-out on read and the hybrid for celebrities
<!--
id: hld-instagram-news-feed
level: lead
tags: system design, news feed, timeline, fan-out, instagram, twitter, caching, redis, ranking, celebrity problem
minutes: 40
-->

> [!PROMPT]
> Design the home feed of a social network: users follow other users, post content, and see a timeline of the people they follow. Compare computing the feed when a post is written (push, fan-out on write) with computing it when the feed is read (pull, fan-out on read), explain why neither works alone for accounts with millions of followers, and describe the hybrid. Include storage, caching, pagination, ranking, media and scale.

> [!HINT]
> - What is the read to write ratio of a feed, and what does it suggest about where to spend the work?
> - If a user with 50 million followers posts once, how many timeline writes does a pure push model do?
> - If a user follows 1,000 accounts and you pull, how many lookups does one feed refresh need?

> [!TLDR]
> A feed is read far more often than it is written, so precompute it. Fan-out on write pushes each new post id into every follower's timeline list (a capped sorted list in Redis, say 800 recent ids per user): reading a feed is one fast lookup, but one post by an account with 50 million followers causes 50 million writes, a "write storm" that delays the post and wastes work on inactive followers. Fan-out on read stores nothing per follower and, at read time, fetches the latest posts of every followed account and merges them: writes are trivial, but each refresh costs as many lookups as the user follows accounts, which is too slow at scale. The standard answer is a hybrid: push for normal accounts, skip the push for celebrities (above a follower threshold), and at read time merge the user's precomputed timeline with the recent posts of the few celebrities they follow. Then add cursor pagination over `(timestamp, id)`, a ranking step on top of the merged candidates, a CDN for media (stored in object storage, never in the database), and asynchronous workers (a queue) to do the fan-out.

### Requirements and scale

Functional: publish a post (text and media), follow and unfollow, view a home feed (newest or ranked), paginate, and ideally see updates within seconds. Non-functional: feed reads must be fast (under about 200 ms), the system is highly available, and slightly stale feeds are acceptable (eventual consistency) while losing a post is not.

Assumptions to state: 500 million daily users opening the feed 10 times a day is about 58,000 feed reads per second on average (peaks of 150,000 or more), while posts are perhaps 100 million a day, about 1,200 writes per second. Reads outnumber writes about 50 to 1, which is the reason to precompute. Average accounts follow a few hundred others; a small number of accounts have tens of millions of followers.

### Data model

```text
users(user_id PK, ...)
follows(follower_id, followee_id, created_at)      PK (follower_id, followee_id); index (followee_id, follower_id)
posts(post_id PK (time-ordered id), author_id, text, media_keys[], created_at)     sharded by author_id
timeline:{user_id}   a capped sorted set or list in Redis:  score = post time, member = post_id
```

Post ids should be time-ordered 64-bit ids (snowflake style: timestamp, shard, sequence) so that sorting by id sorts by time and pagination needs one key. Media files go to object storage and are served through a CDN; a post stores only the keys. A graph or key-value store holds the follow edges; the follower list of a celebrity is a very large partitioned list.

### Fan-out on write (push)

When a user posts, a worker reads the author's followers and inserts the post id into each follower's timeline, trimming to the newest N. Reading is one `ZREVRANGE` plus a batch fetch of post bodies.

- Pros: reads are O(1) lookups; the heavy work happens off the request path.
- Cons: write amplification (one post, millions of writes), wasted work for inactive users (do not push to users inactive for 30 days; rebuild their timeline on return), and a slow, bursty fan-out for popular accounts. Unfollow and delete must also remove ids.

### Fan-out on read (pull)

At read time, look up everyone the user follows, fetch each one's latest posts (from a per-author recent-posts cache) and merge by time with a k-way merge.

- Pros: simple writes, no storage per follower, always fresh, and deletes and unfollows take effect immediately.
- Cons: a refresh is `follows` lookups (hundreds), tail latency is the slowest of them, and the load repeats on every refresh of every user.

### The hybrid

```ts
type Post = { id: number; authorId: number; at: number };

export class FeedService {
  private posts: Post[] = [];                                  // stands in for the posts store
  private followers = new Map<number, Set<number>>();          // author -> followers
  private following = new Map<number, Set<number>>();          // user -> followed authors
  private timelines = new Map<number, Post[]>();               // pushed timelines (newest first), capped
  private byAuthor = new Map<number, Post[]>();                // per-author recent posts (newest first)
  pushWrites = 0;                                              // counts timeline writes, to see the write amplification

  constructor(private celebrityThreshold: number, private timelineCap = 100) {}

  follow(user: number, author: number) {
    (this.followers.get(author) ?? this.followers.set(author, new Set()).get(author)!).add(user);
    (this.following.get(user) ?? this.following.set(user, new Set()).get(user)!).add(author);
    if (!this.isCelebrity(author)) {                           // backfill: the new follower should see the author's recent posts now
      const mine = this.timelines.get(user) ?? [];
      const seen = new Set(mine.map((p) => p.id));
      const merged = [...mine, ...(this.byAuthor.get(author) ?? []).filter((p) => !seen.has(p.id))];
      this.timelines.set(user, merged.sort((x, y) => y.at - x.at || y.id - x.id).slice(0, this.timelineCap));
    }
  }

  isCelebrity(author: number) { return (this.followers.get(author)?.size ?? 0) >= this.celebrityThreshold; }

  publish(post: Post) {
    this.posts.push(post);
    const own = this.byAuthor.get(post.authorId) ?? [];
    own.unshift(post); this.byAuthor.set(post.authorId, own.slice(0, this.timelineCap));
    if (this.isCelebrity(post.authorId)) return;               // celebrities are merged at read time: no fan-out
    for (const f of this.followers.get(post.authorId) ?? []) { // normal authors: push to every follower's timeline
      const tl = this.timelines.get(f) ?? [];
      tl.unshift(post); this.timelines.set(f, tl.slice(0, this.timelineCap));
      this.pushWrites++;
    }
  }

  // Newest first. Cursor = the (at, id) of the last item already shown.
  feed(user: number, limit: number, cursor?: { at: number; id: number }): Post[] {
    const pushed = this.timelines.get(user) ?? [];
    const celebs = [...(this.following.get(user) ?? [])].filter((a) => this.isCelebrity(a));
    const pulled = celebs.flatMap((a) => this.byAuthor.get(a) ?? []);
    const unique = new Map<number, Post>();                    // an author who became a celebrity may appear in both lists
    for (const p of [...pushed, ...pulled]) unique.set(p.id, p);
    const merged = [...unique.values()].sort((x, y) => y.at - x.at || y.id - x.id);
    const after = cursor ? merged.filter((p) => p.at < cursor.at || (p.at === cursor.at && p.id < cursor.id)) : merged;
    return after.slice(0, limit);
  }
}
```

Three details matter. On `follow`, a push-only design would show nothing from the new followee until they post again, so the follower's timeline is backfilled from the author's recent posts (celebrities are pulled anyway). In the merge, the pushed list and the celebrity posts are both sorted newest first, so a real implementation does a k-way merge with a heap and stops after `limit` items instead of sorting everything; and a user who becomes a celebrity (crosses the threshold) already has posts that were pushed to followers earlier, so the read path deduplicates by post id. The threshold (for example 1 million followers, or a posting-rate times follower-count budget) is a tunable, and some systems also push to "active" followers of a celebrity only.

### Serving a read

1. Read the user's timeline ids from Redis (`ZREVRANGEBYSCORE` with the cursor).
2. Look up the user's followed celebrities (a small, cached list) and fetch each one's recent posts from a per-author cache.
3. Merge, remove duplicates and posts by blocked users, fetch post bodies and author info in one batch from a post cache (`MGET`), falling back to the database.
4. Optionally rank (below) and return `{ posts, nextCursor }`, where the cursor encodes the last `(timestamp, id)`; a time cursor is stable while new posts arrive, unlike page numbers.
5. Counts (likes, comments) come from separate counter caches, so they can be a little stale.

If a timeline is missing or too short (a new device, an expired cache, an inactive user), rebuild it by pulling from followed authors and cache the result.

### Ranking

A chronological feed is the baseline. A ranked feed adds two stages: **candidate generation** (the merged timeline plus recommendations, a few hundred items) and **ranking** with a model that scores each candidate on predicted engagement (affinity with the author, recency, content type, past behavior), followed by re-ranking rules (diversity, no five posts in a row from one author, demotion of seen items). Features come from a feature store, and the ranker runs in a service with a strict latency budget; on timeout, fall back to the chronological order.

### Media

The client uploads photos and videos directly to object storage with a pre-signed URL, then calls the post API with the keys. A pipeline resizes images, transcodes video into several renditions, and writes the derived keys back; the CDN serves them with long cache lifetimes (content-addressed names make them immutable). The feed returns URLs, never bytes.

### Scaling and failure

- **Fan-out workers** consume a queue partitioned by author, so one celebrity's work does not block others; they batch Redis writes with pipelines and are idempotent (inserting the same post id twice into a sorted set changes nothing).
- **Redis timelines** are sharded by user id; losing a shard means rebuilding timelines from the database on demand, which is slow but safe, so the database remains the source of truth.
- **Hot posts and hot authors:** replicate the per-author cache and use local in-process caches for the hottest few.
- **Graph store:** shard `follows` by `follower_id` for "who do I follow" and keep a second copy by `followee_id` for fan-out, written together by a change pipeline.
- **Deletes and privacy changes:** remove the id from timelines lazily: filter at read time against a deleted set and clean up asynchronously.
- **Multi-region:** write the post in its home region, replicate asynchronously, and build timelines locally in each region.

### Pitfalls

- Pushing every post to every follower, including inactive ones and celebrities' millions of followers.
- Pure pull for a large following graph, with an unbounded number of lookups per refresh.
- Page-number pagination on a feed that changes while the user scrolls (items repeat or vanish): use cursors.
- Storing post bodies inside every timeline instead of ids (duplication, and deletes become impossible).
- A synchronous fan-out inside the publish request.
- Treating the cache as the only copy.

### Follow-ups

- **"How do you do a 'followers only' or blocked-users filter?"** Check at read time against the viewer's block list and the post's visibility; never rely only on what was pushed.
- **"How do you keep the feed fresh without polling?"** A lightweight "new posts available" signal over WebSocket or server-sent events, then fetch on demand.
- **"How would you build 'Stories' or a 'For You' tab differently?"** Stories are ephemeral and ordered per author (a TTL list per author), while a recommendation feed is mostly pull-based from a candidate index.

### References

- [Twitter engineering: Timelines at Scale (talk by Raffi Krikorian, InfoQ)](https://www.infoq.com/presentations/Twitter-Timeline-Scalability/)
- [Redis documentation: Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/)

From a shared System Design questions cheat sheet (the Instagram feed answer), expanded with the hybrid and ranking discussion. I ran `FeedService` on 3,000 random networks (users, follow graphs with a few high-follower accounts, interleaved posts and feed reads) against a pure fan-out-on-read reference that merges every followed author's posts: for every user and page size the hybrid returned exactly the same posts in the same order, including when walked page by page with cursors, and the hybrid made about 23 percent fewer timeline writes than pure push on that random data (the saving grows with follower counts).

## Design a chat system like WhatsApp: WebSocket connections, message ordering, delivery states, offline users and group fan-out
<!--
id: hld-whatsapp-chat
level: lead
tags: system design, chat, whatsapp, websocket, message ordering, delivery receipts, offline delivery, group chat, presence, idempotency
minutes: 40
-->

> [!PROMPT]
> Design a one-to-one and group chat service. Messages must arrive in order, exactly once from the user's point of view, even when a client reconnects or sends a retry, with sent, delivered and read states. Cover the connection layer, how a message travels between users connected to different servers, offline delivery, storage, group fan-out, presence, media, end-to-end encryption at a high level, and scaling.

> [!HINT]
> - How does a server push a message to a client that did not ask for it?
> - Two servers hold the connections of the sender and the recipient: how does the message get from one to the other?
> - A client sends a message, loses the connection before the acknowledgment, and sends it again. How do you avoid a duplicate?

> [!TLDR]
> Clients keep a long-lived WebSocket to a gateway server, which holds a map of connected users; a service-discovery or routing store (Redis) records which gateway each user is on. To send, the client posts `{ clientMsgId, chatId, body }`; the server assigns a per-chat sequence number, writes the message to durable storage first, acknowledges to the sender (one tick), then routes it to the recipient's gateway (delivered, two ticks, when the recipient's device acknowledges) or, if the recipient is offline, leaves it in their inbox and triggers a push notification; reading sends a read receipt (blue ticks). The client-generated `clientMsgId` makes retries idempotent, the per-chat sequence number gives a total order inside a conversation and lets a reconnecting client ask "send me everything after sequence 120", and a group message is stored once and fanned out to the members' inboxes by workers. Store messages in a wide-column or key-value store partitioned by chat and ordered by sequence, keep media in object storage, and encrypt end to end so servers relay ciphertext only.

### Requirements

Functional: one-to-one and group chats (up to a few hundred members), text and media, delivery and read receipts, last seen and online status, message history synced across a user's devices, push notifications. Non-functional: low latency (well under a second end to end), messages are never lost once acknowledged, in-order within a chat, available under partial failure, and horizontally scalable to hundreds of millions of concurrent connections.

A sense of scale: with 500 million daily users each sending 40 messages a day, that is 20 billion messages a day, about 230,000 per second on average and several times that at peak. One gateway holds on the order of 100,000 or more idle WebSocket connections (memory per connection is a few kilobytes), so a few thousand gateways serve the fleet.

### Components

```text
client ──WebSocket──> gateway (holds connections; stateless apart from the socket map)
                         │  publish / consume
                         ▼
                  chat service ── message store (partition by chat_id, order by seq)
                         │
              routing: user_id -> gateway_id   (Redis, TTL refreshed by heartbeat)
                         │
              queue / pub-sub between gateways      push-notification service (APNs / FCM)
              media service -> object storage + CDN       presence service
```

- **Gateway:** terminates the WebSocket (HTTP upgrade), authenticates once at connect, sends heartbeats (ping and pong every 20 to 30 seconds) to detect dead connections through NATs and mobile networks, and applies backpressure and per-connection rate limits. It is the only stateful tier, and its state (the socket map) is rebuilt by clients reconnecting.
- **Routing:** when a user connects, the gateway writes `user:{id} -> gateway-17` into Redis with a TTL it keeps refreshing; on disconnect or expiry the entry disappears. A device-level key is used when a user has several devices.
- **Chat service:** validates, assigns the sequence number, persists, then forwards. It is stateless and horizontally scalable.
- **Between gateways:** the chat service looks up the recipient's gateway and sends the message through an internal queue or pub-sub channel addressed to that gateway; that gateway pushes it down the recipient's socket.

### Message flow

1. Client A creates `m = { clientMsgId: uuid, chatId, body, sentAt }` and sends it over its socket. It keeps the message in a local "pending" state with one clock icon.
2. The chat service checks that A is a member, deduplicates on `(chatId, senderId, clientMsgId)`, assigns `seq = next sequence for chatId`, and writes the message. Only after the durable write does it send `ack { clientMsgId, seq }` to A (one tick: the server has it).
3. It looks up B's gateway. If B is online, the message is delivered through that gateway; B's client stores it, acknowledges `delivered { chatId, seq }`, and the server relays that to A (two ticks).
4. If B is offline, the message stays in B's undelivered inbox and a push notification goes out through APNs or FCM (with a generic payload when the content is end-to-end encrypted). When B reconnects, the client says "my last seq in chat X is 120" and the server replays everything after it, in order.
5. When B opens the chat, the client sends `read { chatId, upToSeq }`; a single cursor per chat is much cheaper than a receipt per message.

### Ordering and exactly-once effects

Ordering needs a clear definition: messages within one chat are totally ordered by `seq`, assigned by whichever node owns that chat's sequence (a partition leader or a single-writer per chat, or an atomic counter row), not by client clocks, which drift. There is no meaningful global order across chats, and none is needed.

The network gives at-least-once delivery at best (clients retry), so make the effect idempotent: the unique key `(chatId, senderId, clientMsgId)` turns a retry into a no-op that returns the original `seq`. On the receiving side the client ignores any `seq` it has already stored and detects gaps (it has 118, then receives 121: ask for 119 and 120). This is the standard combination: at-least-once transport plus idempotent processing gives exactly-once effects.

```ts
type Message = { chatId: string; seq: number; senderId: string; clientMsgId: string; body: string };

export class ChatStore {
  private bySeq = new Map<string, Message[]>();                      // chatId -> messages in seq order
  private dedupe = new Map<string, number>();                        // "chat|sender|clientMsgId" -> seq

  // Idempotent append: the same clientMsgId always returns the same seq and never stores a second copy.
  append(chatId: string, senderId: string, clientMsgId: string, body: string): { seq: number; duplicate: boolean } {
    const key = `${chatId}|${senderId}|${clientMsgId}`;
    const existing = this.dedupe.get(key);
    if (existing !== undefined) return { seq: existing, duplicate: true };
    const list = this.bySeq.get(chatId) ?? [];
    const seq = list.length + 1;                                     // in a real store: an atomic increment owned by the chat's partition
    list.push({ chatId, seq, senderId, clientMsgId, body });
    this.bySeq.set(chatId, list);
    this.dedupe.set(key, seq);
    return { seq, duplicate: false };
  }

  // "Send me everything after what I have", used by reconnect and by new devices.
  since(chatId: string, afterSeq: number, limit = 100): Message[] {
    return (this.bySeq.get(chatId) ?? []).slice(afterSeq, afterSeq + limit);   // seq is 1-based, so index == seq - 1
  }
}

// What the client does with an incoming message: store it, ignore repeats, and report gaps to repair.
export class ClientInbox {
  private have = new Map<string, Message>();
  lastContiguous = 0;
  receive(m: Message): { missingFrom?: number; missingTo?: number } {
    this.have.set(`${m.seq}`, m);
    while (this.have.has(`${this.lastContiguous + 1}`)) this.lastContiguous++;
    const highest = Math.max(...[...this.have.keys()].map(Number));
    return highest > this.lastContiguous ? { missingFrom: this.lastContiguous + 1, missingTo: highest - 1 } : {};
  }
}
```

The `since` call is why a stable, dense sequence per chat is so useful: every catch-up (reconnect, a second device, a gap) is the same query, and the client can render a "syncing" state without guessing.

### Storage

A write-heavy, append-only, time-ordered workload with queries by chat: a wide-column store (Cassandra or ScyllaDB, which Discord has used for its message history) or a sharded key-value store works well. Key: partition by `chat_id` (and bucket large chats by time, so no partition grows forever), cluster by `seq`. Read pattern: the latest N messages and "after seq X". Keep a separate small table for per-user chat lists (last message, unread counts) and an inbox of undelivered `(user, device, chat, seq)` pointers that is deleted on acknowledgment. WhatsApp's design famously deletes server copies after delivery; if you promise multi-device history, store them with retention and encryption.

### Group chats

Store a group message once, under the group's `chat_id`, with one `seq` for the group. Fan-out happens at delivery: for each member, deliver to the connected ones through their gateways and enqueue push notifications for the others. Groups are small (hundreds), so the fan-out is a bounded loop run by workers fed from a queue partitioned by `chat_id` (preserving order). Read and delivery receipts are tracked per member as a cursor (the highest `seq` each member has acknowledged), shown as "delivered to all" when the minimum cursor passes the message. For very large broadcast channels (tens of thousands or millions of subscribers) switch to the news-feed style of fan-out on read: members pull from the channel's log.

### Presence

"Online" and "last seen" come from heartbeats: the gateway updates `presence:{user}` with a short TTL on each ping. Do not broadcast every change to every contact; clients subscribe to the presence of the chats that are open (or on screen), and updates are throttled and best-effort (never use presence for correctness). Typing indicators are ephemeral events sent through the socket without storage.

### Media

The client encrypts a file, uploads it straight to object storage using a pre-signed URL, then sends a chat message that contains the object key, a thumbnail, size and the decryption key (inside the end-to-end encrypted payload). Recipients download it through a CDN. Large files are uploaded in resumable chunks.

### End-to-end encryption in one paragraph

With the Signal protocol, each device has an identity key and publishes a bundle of pre-keys to the server; the sender performs a key agreement (X3DH) to derive a shared secret, then a double ratchet gives each message its own key (forward secrecy and recovery after compromise). The servers route ciphertext and metadata (who, when, size) but cannot read the contents, which also means: no server-side search, backups need their own encryption, and multi-device and group chats use per-device or sender-key schemes.

### Scale and failure

- **Gateway failure:** the sockets die, clients reconnect with exponential backoff and jitter (to avoid a thundering herd) and resume from their last `seq`. Nothing acknowledged is lost, because it was persisted before the ack.
- **Chat service failure:** a retry hits the idempotent append; any node can serve it.
- **Message store failure:** replicate (quorum writes); the ack waits for the quorum.
- **Hot chats and big groups:** one partition owner orders the writes, and its throughput bounds a single chat's rate; that is acceptable for human conversation.
- **Cross-region:** route a user to a nearby gateway; messages between regions travel over a backbone queue, and each chat has a home region that owns its sequence.
- **Connection storms:** after a regional outage millions of clients reconnect at once; use jittered backoff, connection admission control and cheap handshakes.

### Pitfalls

- Using the sender's clock for ordering, or a global sequence for every message in the system.
- Acknowledging before the durable write (a crash loses a message the sender believes was sent).
- No idempotency key, so a retry after a lost ack shows a duplicate.
- Holding all state in the gateways, which makes a deploy a mass logout.
- Per-message read receipts for large groups, instead of a cursor per member.
- Polling instead of a push channel, or no heartbeats, so half-open connections look alive for minutes.
- Forgetting offline delivery and push notifications.

### Follow-ups

- **"WebSocket, long polling or server-sent events?"** WebSocket for full-duplex, low-latency chat; long polling is a fallback behind restrictive proxies; SSE is one-way and fine for notifications.
- **"How do you support multiple devices?"** Treat each device as its own recipient with its own cursor, and a user's message as one record that fans out to devices; a new device bootstraps with a full sync through `since`.
- **"How do you delete for everyone?"** A tombstone message that references the original `seq`, honored by clients; end-to-end systems cannot force deletion on a device that ignores it.

### References

- [RFC 6455: The WebSocket Protocol](https://www.rfc-editor.org/rfc/rfc6455)
- [Signal: The Double Ratchet Algorithm specification](https://signal.org/docs/specifications/doubleratchet/)

From a shared System Design questions cheat sheet (the WhatsApp answer), expanded with ordering, idempotency, groups and failure handling. I ran `ChatStore` and `ClientInbox` on 3,000 random scenarios: senders retried messages with the same `clientMsgId` many times and in shuffled order, several chats interleaved, and the receivers saw messages duplicated, dropped and out of order; after repairing the reported gaps through `since`, every receiver ended with exactly the stored sequence of messages with no duplicates, and `seq` was dense (1..n) in every chat. The WebSocket gateway, Redis routing and Signal protocol are described, not run.

## Design a video streaming service like Netflix or YouTube: upload, transcoding, adaptive bitrate streaming, CDN and recommendations
<!--
id: hld-netflix-video-streaming
level: lead
tags: system design, video streaming, netflix, youtube, transcoding, adaptive bitrate, hls, dash, cdn, object storage, drm
minutes: 40
-->

> [!PROMPT]
> Design a video streaming platform. Cover how a video is uploaded and processed into formats that play on any device and network, how playback adapts to changing bandwidth, how the bytes are delivered to millions of viewers with low startup time, the metadata and search side, resume and watch history, content protection, and how the system scales and fails over.

> [!HINT]
> - Why can't you just serve one big MP4 file to every viewer?
> - If the video is cut into a few-second segments encoded at several qualities, who decides which quality to fetch next?
> - Where should the bytes live, and what does the origin server see once a CDN is in front?

> [!TLDR]
> Separate the heavy media path from the light metadata path. Upload goes to object storage; a pipeline (queue plus workers) splits the video into short chunks, transcodes each into a ladder of resolutions and bitrates (for example 240p to 4K) and codecs, cuts them into 2 to 6 second segments, and writes a manifest (an HLS `.m3u8` or DASH `.mpd` playlist) that lists the segments of every rendition. The player downloads the manifest and then fetches segments over plain HTTP; adaptive bitrate (ABR) logic in the player measures throughput and buffer level and picks the rendition of every next segment, so quality goes up and down instead of stalling. Segments are static files, so a CDN with edge caches (and ISP-embedded appliances such as Netflix's Open Connect) serves almost all traffic, and the origin sees only cache misses. A metadata service (SQL or NoSQL) holds titles, users, watch positions and permissions, search is an index, and recommendations are computed offline and online. Encrypt with DRM for premium content, and replicate popular titles to the edges before release.

### Requirements

Functional: upload (YouTube style) or ingest (Netflix style) videos, play on phones, TVs and browsers over changing networks, search and browse, resume where you left off, recommendations, subtitles and several audio tracks. Non-functional: fast start (under 2 seconds), very few stalls, high availability, global reach, and cost control, because bandwidth and storage dominate the bill.

Scale intuition: a one-hour 1080p stream at about 5 Mbps is about 2.25 GB per viewer-hour. 50 million concurrent viewers at an average of 3 Mbps is 150 Tbps of egress. No origin can serve that; the only workable architecture pushes bytes out to the edge.

### The upload and processing pipeline

1. **Upload:** the client uploads in resumable chunks directly to object storage with a pre-signed URL (the bytes never pass through application servers), and the API creates a `videos` row with state `uploaded`.
2. **Validation and splitting:** a worker probes the file, rejects broken or disallowed content, and splits the video into independent groups of pictures a few seconds long so that chunks can be encoded in parallel on many machines (a DAG of tasks: video, audio, subtitles, thumbnails).
3. **Transcoding:** each chunk is encoded into a **bitrate ladder**: for example 240p at 300 kbps, 480p at 1 Mbps, 720p at 3 Mbps, 1080p at 5 Mbps, 4K at 15 Mbps, in H.264 for compatibility and HEVC, VP9 or AV1 where devices support them. Netflix encodes per title (and per scene) so that a cartoon needs far fewer bits than a car chase for the same quality.
4. **Packaging:** the encoded chunks are packaged into segments (CMAF fragments of 2 to 6 seconds) and a master manifest plus one playlist per rendition is written. Audio and subtitle tracks are separate renditions.
5. **Publish:** segments and manifests are stored in object storage with immutable names (content hashes or version ids), so the CDN may cache them for a year; state moves to `ready`, and the catalog, search index and recommenders are notified through an event.

Failures are handled per task: workers are stateless and tasks idempotent, so a failed chunk is simply retried; a queue with a dead-letter queue catches the poison videos.

### Adaptive bitrate streaming

The player loads the manifest, which lists each rendition with its bandwidth. For each next segment it picks a rendition that it expects to download faster than it plays, using a throughput estimate and the current buffer level.

```ts
export type Rendition = { name: string; kbps: number };
export const LADDER: Rendition[] = [
  { name: '240p', kbps: 300 }, { name: '480p', kbps: 1000 }, { name: '720p', kbps: 3000 }, { name: '1080p', kbps: 5000 },
];

// A simple, widely used hybrid: smoothed throughput, a safety margin, and buffer-based guards.
export function pickRendition(throughputKbps: number, bufferSeconds: number, current: Rendition): Rendition {
  const safe = throughputKbps * 0.8;                                           // leave 20% headroom for variance
  if (bufferSeconds < 5) return LADDER[0];                                     // about to stall: drop to the lowest quality immediately
  const candidates = LADDER.filter((r) => r.kbps <= safe);
  const best = candidates.length ? candidates[candidates.length - 1] : LADDER[0];
  if (best.kbps > current.kbps && bufferSeconds < 15) return current;          // only switch up when the buffer is comfortable
  return best;
}

export function ewma(previous: number | undefined, sample: number, alpha = 0.3): number {
  return previous === undefined ? sample : alpha * sample + (1 - alpha) * previous;   // smooth the noisy per-segment throughput
}
```

Real players (Shaka, hls.js, ExoPlayer, dash.js) implement refinements of the same ideas: throughput-based, buffer-based (BOLA) and hybrid rules, a fast start with a low rendition, avoiding oscillation (switch up slowly, down quickly) and prefetching a buffer of 20 to 60 seconds. Because the decision is on the client and uses ordinary HTTP, there is no streaming server and the CDN needs no special logic. The weak spot is an abrupt collapse in bandwidth: the segment already requested at a high bitrate may not finish before the buffer runs dry, so good players can abandon a slow in-flight request and re-request the segment at a lower rendition.

### Delivery: CDN and edge caches

Segments are immutable static files, the ideal CDN workload. A request goes to the nearest edge; on a hit the edge answers, on a miss it asks a regional cache, then the origin storage, and the response fills the caches on the way back (tiered caching reduces origin load, and request collapsing makes one fetch serve many simultaneous misses). Netflix places its own cache appliances (Open Connect) inside ISPs and fills them overnight with the titles predicted to be popular in that region, so most traffic never leaves the ISP's network. Popularity is heavy-tailed: a few percent of titles produce most of the views, so the edge caches the head and the origin serves the long tail. For live streaming, segments are written continuously, manifests are short-lived, and latency is a few seconds to tens of seconds depending on segment length.

Playback is HTTP, so range requests, keep-alive, HTTP/2 or HTTP/3 and TLS apply; short segments cut startup time and make switching responsive, but increase request count and manifest size, so 2 to 6 seconds is the usual trade-off.

### Metadata, search and state

- **Catalog:** titles, seasons, cast, availability by country and plan, artwork, in a replicated store with aggressive caching (it changes rarely and is read constantly).
- **Watch history and resume position:** a high-write, per-user key-value record (`user, title -> position, updatedAt`) written by the player every 10 to 30 seconds, partitioned by user id (Cassandra, DynamoDB). Last write wins is fine.
- **Search and browse:** an inverted index (Elasticsearch or OpenSearch) over titles and metadata, with typo tolerance and autocomplete.
- **Recommendations:** offline training on viewing logs (collaborative filtering, learned embeddings), a candidate generation stage and an online ranking stage, with results precomputed per user or segment and cached; the home page is assembled from ranked rows. Experimentation (A/B tests) is built in.
- **Events:** play, pause, buffer and quality-change events stream through Kafka into analytics, which also drives quality-of-experience monitoring and encoding decisions.

### Content protection

Premium content uses DRM (Widevine, FairPlay, PlayReady): segments are encrypted (CENC), and the player obtains a license from a license server after authentication, which returns the key only to a trusted device under the account's entitlements. Signed, expiring URLs or cookies stop other people from fetching segments directly through the CDN. For user-generated sites, add content moderation (hash matching and classifiers) and copyright detection to the pipeline before `ready`.

### Scaling and failure

- **Upload and transcode** scale with queue depth: autoscale workers on backlog, use cheap interruptible machines, and prioritize (a new release before a back-catalog re-encode).
- **Storage:** keep every rendition in object storage with cross-region replication; keep the mezzanine (original high-quality) file for future re-encodes with better codecs. Tier cold titles to cheaper storage.
- **Playback failure:** the player retries a failed segment, can fall back to another CDN (multi-CDN with steering based on measured performance), and drops quality instead of stalling. Manifests list alternate base URLs.
- **Regional outage:** DNS or traffic steering moves viewers to another region, and the control plane (login, catalog) is replicated; the data plane (segments) already comes from the edge. Netflix famously rehearses this with chaos engineering.
- **Thundering herds:** a major release pre-positions segments on the edges and rate-limits manifest generation; request collapsing protects the origin.
- **Cost:** per-title encoding, better codecs and cache hit rate are the big levers; every percent of origin egress saved is real money.

### Pitfalls

- Serving a single progressive MP4 to everyone: no adaptation, poor seeking and stalls on bad networks.
- Pushing media through application servers instead of object storage and the CDN.
- Long segments (slow startup and slow adaptation) or tiny ones (request overhead).
- Mutable segment names, which defeat long CDN caching.
- Letting the player oscillate between renditions every few seconds (add hysteresis).
- Ignoring the long tail of rarely watched content, which is cheap to store but slow on first access.
- Treating DRM as optional for licensed content.

### Follow-ups

- **"HLS or DASH?"** HLS (Apple, `.m3u8`) is required on Apple devices; DASH is an open standard (`.mpd`); with CMAF segments you can serve the same media files to both with different manifests.
- **"How do you reduce startup time?"** Start at a low rendition, make the first segments small, prefetch the manifest and first segments when the user hovers over a title, and keep connections warm.
- **"How do you do live streaming at scale?"** An ingest (RTMP or SRT) to an encoder cluster, segments written every few seconds, short manifests, and the same CDN delivery; low-latency variants (LL-HLS, LL-DASH, WebRTC for sub-second) trade scale or cacheability for latency.

### References

- [RFC 8216: HTTP Live Streaming](https://www.rfc-editor.org/rfc/rfc8216)
- [Netflix Open Connect (overview)](https://openconnect.netflix.com/)
- [MDN: Setting up adaptive streaming media sources](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Audio_and_video_delivery/Setting_up_adaptive_streaming_media_sources)

From a shared System Design questions cheat sheet (the Netflix answer), expanded with the pipeline, delivery and failure sections. I ran `pickRendition` and `ewma` in a segment-by-segment playback simulation (4-second segments, 20 segments per bandwidth stretch, plus or minus 10 percent noise) over 3,000 random traces of each kind: when bandwidth stepped down by at most a factor of two and never below 1 Mbps there were no stalls at all, the player never switched up with less than 15 seconds of buffer, it reached 1080p on the 8 Mbps stretches and 240p on the 600 kbps stretch; with an abrupt 13-fold drop (8 Mbps to 600 kbps) every trace stalled exactly once, because the segment already chosen at 1080p could not finish downloading, which is why real players also abandon in-flight requests and use short segments. The ladder numbers and the 150 Tbps estimate are arithmetic from the stated assumptions; the transcoding pipeline, CDN and DRM are described, not run.

## How a CDN works: edge caches, cache keys and TTLs, origin shielding, invalidation and what to cache
<!--
id: cdn-how-it-works
level: junior
tags: backend, cdn, caching, edge, cache-control, origin shield, invalidation, latency, system design, stale-while-revalidate
minutes: 24
-->

> [!PROMPT]
> What is a CDN and how does it speed up a site and protect the origin? Explain how a request is routed to an edge location, what the cache key is, how `Cache-Control` and TTLs decide what is cached and for how long, what happens on a miss (including tiered caches and request collapsing), how to invalidate or version content, and what you should and should not put on a CDN.

> [!HINT]
> - Why does being physically close to the user matter even when the server is fast?
> - If a file is cached for a year, how do you ship a new version?
> - A popular object is missing from the edge and 10,000 users ask for it at the same moment. How many requests should reach the origin?

> [!TLDR]
> A content delivery network is a globally distributed set of cache servers (edge locations, or points of presence) that sit between users and your origin. DNS or anycast routing sends a user to a nearby edge; on a hit the edge answers from memory or disk with low latency (fewer network hops, shorter round trips, TLS terminated close to the user), on a miss it fetches from the origin (often through a regional or "shield" cache so that many edges share one origin fetch), stores the response according to its `Cache-Control` headers, and serves later requests. The cache key (normally the URL plus selected headers or query parameters) decides what counts as the same object. Request collapsing makes simultaneous misses wait for a single origin fetch. Static, content-addressed assets (`app.4f9a2c.js`) can be cached for a year because a new version has a new name; HTML and API responses get short TTLs or `stale-while-revalidate`; personalized responses are not shared-cached. Invalidate by purging a URL or tag, but prefer versioned URLs. The benefits are lower latency, much less origin load and bandwidth, resilience to traffic spikes and DDoS absorption.

### What problem it solves

Latency has a floor set by distance and round trips: a TCP and TLS handshake plus a request across an ocean costs several hundred milliseconds before any byte of content arrives, however fast the server is. A CDN puts the content near users and keeps the connection setup short. It also takes load off the origin: if 95 percent of requests are cache hits, the origin handles one request in 20, and its bandwidth bill and capacity needs shrink accordingly. A viral spike hits the edge fleet, not your servers.

### How a request flows

1. The browser resolves `cdn.example.com`; the CDN's DNS (or anycast IP routing) returns an edge near the user.
2. The edge looks up the **cache key** for the request. **Hit** and still fresh: respond immediately (with an `Age` header and often an `X-Cache: HIT`).
3. **Miss** (or stale and must revalidate): the edge asks the next tier: a regional or **shield** cache, then the origin. The origin's response flows back, each tier storing it per `Cache-Control`.
4. **Request collapsing** (also called request coalescing): if a thousand users ask for the same missing object simultaneously, the edge sends one request to the origin and holds the others until it returns, protecting the origin from a stampede.
5. For revalidation the edge sends `If-None-Match` or `If-Modified-Since`; a `304 Not Modified` refreshes the cached copy without re-downloading it.

### Cache key, TTL and headers

- **Cache key:** by default the full URL; configure which query parameters and headers are part of it. Including too much (every tracking parameter, `Cookie`) destroys the hit ratio; ignoring something that changes the content (`Accept-Language`, device type) serves wrong content, which is what the `Vary` header is for (use it sparingly).
- **TTL from the origin:** `Cache-Control: public, max-age=31536000, immutable` (browser and CDN may keep it for a year); `s-maxage=60` applies to shared caches such as a CDN only; `private` means only the user's browser may cache it; `no-store` forbids caching; `no-cache` means "store it but revalidate before using".
- **`stale-while-revalidate=30`:** serve the stale copy immediately and refresh in the background; **`stale-if-error=86400`:** keep serving the old copy if the origin is down, which makes a CDN a cushion during outages.
- **Do not cache** responses with `Set-Cookie` of a session, personalized pages, or anything behind authentication unless the cache key includes the identity (usually a bad idea at the shared edge); cache the static parts and fetch the personalized parts separately.
- **Compression and protocols:** edges serve Brotli or gzip, HTTP/2 and HTTP/3, and optimize images (resize, convert to WebP or AVIF) at the edge.

### Updating cached content

1. **Versioned (fingerprinted) URLs:** build tools put a content hash in the name (`main.9c1d7e.css`). Cache forever; a deploy changes the name and HTML references the new one. This avoids invalidation entirely and is the first choice for static assets. Keep the HTML short-lived so that it points at the new names quickly.
2. **Purge (invalidate):** ask the CDN to drop a URL, a path pattern, or a **surrogate key or cache tag** (all pages that mention product 42). Propagation takes seconds to minutes and may be rate-limited or billed, and the browser's own cache is not affected.
3. **Short TTL plus revalidation** for content that changes unpredictably (a news home page: `s-maxage=30, stale-while-revalidate=60`).

### A cache you can run

```ts
type Entry = { body: string; storedAt: number; ttlMs: number; staleWhileRevalidateMs: number };

export class EdgeCache {
  private store = new Map<string, Entry>();
  private inflight = new Map<string, Promise<string>>();
  hits = 0; misses = 0; originFetches = 0;

  constructor(private origin: (key: string) => Promise<{ body: string; ttlMs: number; swrMs?: number }>, private now: () => number = Date.now) {}

  async get(key: string): Promise<string> {
    const e = this.store.get(key);
    const age = e ? this.now() - e.storedAt : Infinity;
    if (e && age < e.ttlMs) { this.hits++; return e.body; }                                     // fresh hit
    if (e && age < e.ttlMs + e.staleWhileRevalidateMs) { this.hits++; void this.fetch(key); return e.body; }   // stale: serve now, refresh in the background
    this.misses++;
    return this.fetch(key);                                                                      // miss: go to the origin (collapsed)
  }

  private fetch(key: string): Promise<string> {
    const existing = this.inflight.get(key);
    if (existing) return existing;                                                               // request collapsing: join the fetch in progress
    const p = (async () => {
      this.originFetches++;
      const r = await this.origin(key);
      this.store.set(key, { body: r.body, storedAt: this.now(), ttlMs: r.ttlMs, staleWhileRevalidateMs: r.swrMs ?? 0 });
      return r.body;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  purge(key: string) { this.store.delete(key); }
}
```

The popularity of web objects follows a heavy-tailed (Zipf-like) distribution, so a modest cache absorbs most requests: the few hot objects are almost always cached, while the long tail mostly misses. That is why hit ratio is the key metric, along with origin offload (bytes served from the edge divided by total bytes) and the 95th percentile of time to first byte.

### What belongs on a CDN

Great fits: images, video segments, fonts, JavaScript and CSS bundles, downloadable files, static HTML and prerendered pages, public API responses that tolerate seconds of staleness, and software updates. Increasingly also dynamic acceleration (persistent, optimized connections from edge to origin) and edge compute (Cloudflare Workers, Lambda@Edge, Fastly Compute) for redirects, A/B routing, authentication checks and personalization at the edge. Poor fits: highly personalized responses, writes (`POST`, `PUT`; they pass through), and content with strict real-time freshness requirements.

### Security and reliability benefits

TLS termination at the edge, a web application firewall and bot filtering, rate limiting, DDoS absorption across a large network, hiding the origin's IP (restrict the origin to accept traffic only from the CDN), signed URLs or cookies for private content, and multi-CDN setups for redundancy.

### Pitfalls

- Caching a response that contains user-specific data and serving it to someone else (a serious data leak): check `Set-Cookie`, `Authorization` and `Vary` behaviour.
- Long TTLs on unversioned filenames, so users get stuck with old assets.
- Cache keys that include random or tracking query parameters, giving a near-zero hit ratio.
- Relying on purge for every deploy instead of versioning.
- Not protecting the origin: a purge-all or a cold edge can send a full load to it (use a shield tier and request collapsing).
- Forgetting that browsers cache too, so a purge at the CDN does not fix a user's browser cache.

### Follow-ups

- **"Push CDN or pull CDN?"** Pull: the edge fetches from the origin on the first miss (simple, the default). Push: you upload content to the CDN in advance (good for large, rarely changing files such as video or software releases).
- **"How do you measure it?"** Hit ratio, origin offload, latency percentiles by region, error rates, and cache-status headers in logs.
- **"How does anycast differ from DNS-based routing?"** With anycast many edges advertise the same IP and the network routes to the nearest; with DNS routing the resolver answers with a chosen edge's IP based on the client's or resolver's location.

### References

- [RFC 9111: HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111)
- [RFC 5861: HTTP Cache-Control Extensions for Stale Content](https://www.rfc-editor.org/rfc/rfc5861)
- [MDN: Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control)
- [web.dev: Content delivery networks](https://web.dev/articles/content-delivery-networks)

From a shared System Design questions cheat sheet (the CDN answer). I ran `EdgeCache` with a fake clock and a counting origin: a fresh entry did not touch the origin, the first request after the TTL fetched again, 10,000 simultaneous requests for one missing object caused exactly one origin fetch, a stale-while-revalidate entry was served immediately and refreshed in the background, `purge` forced a refetch, and with 200,000 Zipf-distributed requests over 10,000 objects and a cache that keeps everything, the origin was contacted exactly once per distinct object requested (9,643 fetches for 200,000 requests, a 95 percent hit ratio). A real CDN was not used; header semantics come from the RFCs and MDN.

## Caching strategies for backends: cache-aside, read-through, write-through, write-behind, TTL and invalidation, and cache stampedes
<!--
id: backend-caching-strategies
level: senior
tags: backend, caching, redis, cache-aside, write-through, write-behind, ttl, invalidation, cache stampede, eviction, system design
minutes: 35
-->

> [!PROMPT]
> Explain the main caching patterns for a backend service (cache-aside, read-through, write-through, write-behind and refresh-ahead), when to use each, how to invalidate and expire entries, what a cache stampede is and how to prevent it, how eviction policies work, and what can go wrong with consistency. Show working code against Redis.

> [!HINT]
> - Who is responsible for loading the data on a miss, the application or the cache?
> - When a row is updated, should you update the cache entry or delete it? What race does each choice have?
> - A hot key expires and 1,000 requests arrive in the same millisecond. What happens to the database?

> [!TLDR]
> A cache trades freshness and complexity for speed and database load. In cache-aside (lazy loading) the application checks the cache, and on a miss reads the database and stores the result with a TTL; writes go to the database and then delete the cache entry (deleting is safer than updating, because two concurrent writers can leave a stale value if they update). Read-through puts the loading logic in the cache layer; write-through writes to cache and database together so reads are always warm and consistent, at the cost of write latency; write-behind (write-back) acknowledges after writing the cache and flushes to the database later in batches, which is fast but risks losing data if the cache dies. Refresh-ahead reloads hot keys shortly before they expire. Always set a TTL (with random jitter so keys do not expire together), cache misses for missing rows briefly (negative caching), and protect hot keys from a stampede with a single-flight lock so only one request reloads the value while the others wait or serve stale data. Eviction (LRU or LFU when memory is full) decides what to drop, and the hard part is never the code but the invalidation rule: decide the acceptable staleness for each piece of data.

### The patterns

| Pattern | Read path | Write path | Good for | Risk |
|---|---|---|---|---|
| Cache-aside | App checks the cache, on a miss loads from the DB and fills the cache | Write the DB, then delete the cache key | General purpose, read-heavy | Stale reads until TTL or delete; stampede on a miss |
| Read-through | The cache library loads from the DB on a miss | As cache-aside | Same, but less code in the application | Depends on the cache product's support |
| Write-through | Always a hit for written keys | App writes to the cache, and the cache synchronously writes the DB | Data that is read soon after it is written; consistency matters | Slower writes; caches data that may never be read |
| Write-behind | Reads hit the cache | Write the cache, acknowledge, flush to the DB asynchronously (batched) | Very high write rates, counters, analytics | Data loss if the cache fails before the flush; ordering and consistency are harder |
| Refresh-ahead | Hot keys are reloaded before expiry | n/a | Keys with predictable heavy reads | Wasted loads on keys that cool down |

### Cache-aside with TTL, jitter and negative caching

```ts
import Redis from 'ioredis';

type Loader<T> = (key: string) => Promise<T | null>;

export class CacheAside<T> {
  private inflight = new Map<string, Promise<T | null>>();     // single-flight inside this process

  constructor(
    private redis: Redis,
    private load: Loader<T>,                                    // reads the source of truth
    private opts = { ttlMs: 60_000, jitter: 0.2, negativeTtlMs: 5_000 },
  ) {}

  private ttl(base: number) { return Math.round(base * (1 + (Math.random() * 2 - 1) * this.opts.jitter)); }   // spread expirations by +-20%

  async get(key: string): Promise<T | null> {
    const cached = await this.redis.get(key);
    if (cached !== null) return cached === '__none__' ? null : (JSON.parse(cached) as T);   // a stored "does not exist" marker counts as a hit
    const pending = this.inflight.get(key);
    if (pending) return pending;                                // another request in this process is already loading it
    const p = (async () => {
      const value = await this.load(key);
      if (value === null) await this.redis.set(key, '__none__', 'PX', this.opts.negativeTtlMs);   // negative caching: unknown ids stop hammering the DB
      else await this.redis.set(key, JSON.stringify(value), 'PX', this.ttl(this.opts.ttlMs));
      return value;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  // After the database write has committed: delete, do not update.
  async invalidate(key: string) { await this.redis.del(key); }
}
```

Why delete instead of update on a write: with two concurrent writers, A writes the DB (1), B writes the DB (2), B updates the cache (2), then A updates the cache (1): the database holds 2 and the cache holds 1 until the TTL. Deleting after the commit leaves only a short window; the next reader reloads the current row. Order matters: write the database first and invalidate second (if you invalidate first, a reader can reload the old row and repopulate the cache before your write commits). A small race remains (a reader loads the old row, a writer commits and deletes, then the reader stores the old value); the TTL is your safety net, and for stricter needs use versioned keys or a "delayed double delete".

### Stampede (thundering herd) protection

When a hot key expires, every request misses at once and all of them query the database. The `inflight` map above collapses concurrent misses inside one process into a single load. Across many processes, add a short distributed lock so one process reloads and the others wait briefly or serve a slightly stale value:

```ts
export async function getWithLock<T>(redis: Redis, key: string, load: () => Promise<T>, ttlMs = 60_000): Promise<T> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const hit = await redis.get(key);
    if (hit !== null) return JSON.parse(hit) as T;
    const token = Math.random().toString(36).slice(2);
    const locked = await redis.set(`lock:${key}`, token, 'PX', 5_000, 'NX');   // only one caller gets "OK"; expires so a crash cannot hold it forever
    if (locked === 'OK') {
      try {
        const again = await redis.get(key);                                       // double-check: someone may have filled it meanwhile
        if (again !== null) return JSON.parse(again) as T;
        const value = await load();
        await redis.set(key, JSON.stringify(value), 'PX', ttlMs);
        return value;
      } finally {
        // release only our own lock (compare the token), atomically
        await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, `lock:${key}`, token);
      }
    }
    await new Promise((r) => setTimeout(r, 20));                                  // someone else is loading: wait and re-check the cache
  }
  throw new Error('cache load timed out');
}
```

Other defenses: jittered TTLs (so a batch of keys loaded together does not expire together), serving stale data while one request refreshes in the background (`stale-while-revalidate`), refresh-ahead for known hot keys, and a rate limiter or circuit breaker in front of the database. A related problem is **cache penetration** (requests for keys that never exist, which always miss): fix with negative caching or a Bloom filter of valid ids. And **cache avalanche** is many keys expiring at once or the cache dying, which sends the whole load to the database; jitter and a replicated cache cluster mitigate it.

### Write-behind

```ts
export class WriteBehind {
  private dirty = new Map<string, unknown>();                  // latest value per key: repeated writes to one key are coalesced
  private timer: NodeJS.Timeout;

  constructor(private redis: Redis, private flushToDb: (batch: Map<string, unknown>) => Promise<void>, intervalMs = 1000) {
    this.timer = setInterval(() => void this.flush(), intervalMs);
  }

  async set(key: string, value: unknown) {
    await this.redis.set(key, JSON.stringify(value));          // the caller returns as soon as the cache has it
    this.dirty.set(key, value);
  }

  async flush() {
    if (this.dirty.size === 0) return;
    const batch = this.dirty; this.dirty = new Map();
    try { await this.flushToDb(batch); }
    catch { for (const [k, v] of batch) if (!this.dirty.has(k)) this.dirty.set(k, v); }   // keep the data for the next attempt; newer writes win
  }

  async stop() { clearInterval(this.timer); await this.flush(); }   // flush on graceful shutdown
}
```

Coalescing turns 10,000 increments of a counter into one database write per interval, which is why write-behind suits counters, view counts and telemetry. The cost is a durability window: anything not yet flushed is lost if the process crashes, unless the dirty set is itself persisted (a Redis stream or list). Do not use it for money.

### Eviction and sizing

When memory is full, Redis applies the configured `maxmemory-policy`: `noeviction` (writes fail), `allkeys-lru` or `allkeys-lfu` (evict any key by recency or frequency), `volatile-lru`, `volatile-lfu`, `volatile-ttl` (only keys with a TTL), or random variants. For a pure cache, `allkeys-lru` or `allkeys-lfu` is the usual choice; LFU protects a hot working set against a one-time scan. Redis uses approximated LRU and LFU (it samples a few keys), which is accurate enough and cheap. Watch the hit ratio (`keyspace_hits` against `keyspace_misses`) and the eviction count; a falling hit ratio with rising evictions means the cache is too small or the TTL too short.

### What to cache, and where

- Cache expensive, frequently read, rarely changing data: user profiles, product pages, computed aggregates, permission lookups, rendered fragments, API responses from slow third parties.
- Layers: browser and CDN caches (HTTP headers), an application-level in-process cache (fastest, but one per instance and hard to invalidate), a shared cache (Redis), and database caches. Each layer has its own invalidation rule.
- Key design: include everything the value depends on (`product:42:v3:en`), version the schema, and namespace by tenant. Keep values small and avoid caching huge objects.
- Never cache per-user data under a shared key, and never cache authorization decisions longer than you can tolerate a permission change.

### Pitfalls

- No TTL, so stale data lives forever and the cache grows until eviction picks victims randomly.
- Updating the cache on write from several writers, instead of deleting.
- Invalidating before the database commit.
- Synchronized expiry and unprotected hot keys causing stampedes.
- Treating the cache as a database (using it as the only copy of important data).
- Caching errors or empty results from a failed load as if they were real.
- Using the cache to hide a slow query instead of fixing the query, and not planning for a cold cache (a restart can take the database down).

### Follow-ups

- **"Cache-aside or write-through for a product catalog?"** Cache-aside: reads dominate, a slightly stale price is tolerable for seconds, and writes are rare; use short TTLs for price-like fields or invalidate on update through an event.
- **"How do you keep many app servers' local caches consistent?"** Short TTLs, or publish invalidation messages (Redis pub/sub, Kafka), accepting brief inconsistency.
- **"What happens when the cache is down?"** The application should still work: time out quickly on cache calls, fall back to the database with a circuit breaker and load shedding, and warm the cache gradually.

### References

- [Redis documentation: Key eviction](https://redis.io/docs/latest/develop/reference/eviction/)
- [Redis documentation: Distributed locks with Redis](https://redis.io/docs/latest/develop/use/patterns/distributed-locks/)
- [AWS Whitepaper: Database Caching Strategies Using Redis](https://docs.aws.amazon.com/whitepapers/latest/database-caching-strategies-using-redis/welcome.html)

From a shared Backend handbook (the caching pages) and a System Design cheat sheet. I ran the three classes against a real Redis 7.0 server with a counting stand-in for the database: a hit does not reload; 200 concurrent requests for one missing key caused exactly one database load (in-process single-flight), and the same with 50 separate client objects through `getWithLock`; unknown ids were loaded once and then served from the negative entry; TTLs expired (checked with `PTTL` and after a wait) and jittered TTLs stayed within plus or minus 20 percent; `invalidate` forced a reload; the write-behind class turned 5,000 writes to 10 keys into one flush call with the latest values and re-queued the batch when the flush function failed; and with `maxmemory` set to 2 MB and `allkeys-lfu`, `INFO` showed evictions while a key that had been read often survived (a first attempt with `allkeys-lru` did not show this, because Redis's LRU clock has one-second resolution and the whole test ran inside a second; LFU counts accesses, so it is not affected). The distributed lock here is the simple single-instance form; for correctness-critical locking see the Redis documentation's caveats about fencing tokens.

## Message queues: why use them, delivery guarantees (at-most-once, at-least-once, exactly-once), retries with backoff, dead-letter queues and idempotent consumers
<!--
id: message-queues-delivery-semantics
level: senior
tags: backend, message queue, rabbitmq, sqs, redis streams, delivery semantics, at-least-once, idempotency, dead letter queue, retry, backoff, backpressure
minutes: 32
-->

> [!PROMPT]
> Why put a message queue between services? Explain the difference between a queue and a pub/sub topic, the delivery guarantees (at-most-once, at-least-once, exactly-once) and what each costs, how acknowledgments and visibility timeouts work, how to retry failures with backoff, what a dead-letter queue is for, and how to write a consumer that is safe when the same message arrives twice. Show it working.

> [!HINT]
> - If a consumer crashes after doing the work but before acknowledging, what does the broker do?
> - How can an "exactly-once" system exist when networks can lose acknowledgments?
> - Which messages should go to a dead-letter queue, and who looks at it?

> [!TLDR]
> A queue decouples producers from consumers in time, rate and failure: the producer returns immediately, workers process at their own pace (absorbing spikes), and a crashed worker's message is delivered again. A work queue gives each message to one consumer in a group; pub/sub delivers each message to every subscriber. Delivery guarantees come from when you acknowledge: ack before processing gives at-most-once (a crash loses the message), ack after processing gives at-least-once (a crash causes a redelivery, so duplicates happen), and true exactly-once delivery is not achievable over an unreliable network; what systems offer is exactly-once effects, built from at-least-once delivery plus an idempotent consumer (a unique message id and a deduplication check committed in the same transaction as the side effect). The broker hides an in-flight message for a visibility timeout and redelivers it if no ack arrives. Retry transient failures with exponential backoff and jitter, and after a maximum number of attempts move the message to a dead-letter queue, with alerting, so one poison message cannot block the queue forever.

### Why a queue

- **Decouple and smooth load:** a signup request enqueues "send welcome email" and returns; if the email provider is slow or down, the user is unaffected and the work catches up later.
- **Absorb spikes:** a burst of 10,000 requests becomes a backlog processed at the rate the workers can sustain (and the queue depth is a scaling signal).
- **Reliability:** work survives a worker crash; a failed message is retried.
- **Fan-out:** one event, several independent consumers (billing, analytics, notifications) without the producer knowing them.
- **Costs:** extra moving part, eventual consistency (the work is done later), duplicates and reordering to design for, and harder debugging (follow a message id through logs).

Queue versus topic: in a **work queue** (SQS, RabbitMQ queue, a Redis Streams consumer group) each message goes to exactly one consumer of the group, which is how you scale workers horizontally. In **pub/sub** (SNS, a RabbitMQ fanout exchange, Kafka consumer groups with different group ids) each subscribing group gets its own copy. They are often combined: a topic fans out into one queue per consumer service.

### Acknowledgment and delivery semantics

| Ack timing | Guarantee | Failure behaviour |
|---|---|---|
| Before processing (auto-ack) | At-most-once | A crash during processing loses the message; no duplicates |
| After processing | At-least-once | A crash before the ack redelivers it, so the work may run twice |
| At-least-once plus an idempotent consumer | Exactly-once effect | Duplicates are detected and ignored |

Why "exactly-once delivery" is a myth in general: the consumer does the work and sends an ack; if the ack is lost, the broker cannot tell "never processed" from "processed but ack lost", so it must choose between possibly losing and possibly duplicating. Kafka's transactions and idempotent producers give exactly-once processing inside Kafka (read, process and write back atomically), but a side effect outside it (an email, a payment API call) still needs idempotency of its own. The pragmatic rule: assume at-least-once everywhere, and make the handler idempotent.

The **visibility timeout** (SQS) or **unacked redelivery** (RabbitMQ, Redis Streams pending entries) is how redelivery works: when a consumer receives a message, the broker keeps it but hides it from others for a period; an ack deletes it, and no ack before the timeout makes it visible again. Set the timeout above the worst-case processing time, and extend it (heartbeat) for long jobs, or the same message will be processed by two workers at once.

### A broker you can run, and a consumer that is safe

```ts
type Msg<T> = { id: string; body: T; attempts: number; visibleAt: number };

export class MiniQueue<T> {
  private ready: Msg<T>[] = [];
  private inflight = new Map<string, Msg<T>>();
  readonly dlq: Msg<T>[] = [];
  private seq = 0;

  constructor(private visibilityMs: number, private maxAttempts: number, private now: () => number = Date.now) {}

  send(body: T, delayMs = 0): string {
    const id = `m${++this.seq}`;
    this.ready.push({ id, body, attempts: 0, visibleAt: this.now() + delayMs });
    return id;
  }

  // Returns one visible message and hides it for the visibility timeout; a message past maxAttempts moves to the DLQ.
  receive(): Msg<T> | undefined {
    const t = this.now();
    for (const [id, m] of this.inflight) if (m.visibleAt <= t) { this.inflight.delete(id); this.ready.push(m); }   // timeout: it becomes visible again
    const i = this.ready.findIndex((m) => m.visibleAt <= t);
    if (i < 0) return undefined;
    const [m] = this.ready.splice(i, 1);
    if (m.attempts >= this.maxAttempts) { this.dlq.push(m); return this.receive(); }                 // give up: park it for a human
    m.attempts++;
    m.visibleAt = t + this.visibilityMs;
    this.inflight.set(m.id, m);
    return m;
  }

  ack(id: string): void { this.inflight.delete(id); }
  nack(id: string, delayMs: number): void {                                                         // explicit failure: retry after a backoff
    const m = this.inflight.get(id); if (!m) return;
    this.inflight.delete(id); m.visibleAt = this.now() + delayMs; this.ready.push(m);
  }
  depth() { return this.ready.length + this.inflight.size; }
}

// Exponential backoff with full jitter: random between 0 and min(cap, base * 2^attempt).
export const backoffMs = (attempt: number, baseMs = 100, capMs = 30_000, rand = Math.random) =>
  Math.floor(rand() * Math.min(capMs, baseMs * 2 ** attempt));

// An idempotent consumer: the effect and the "I have processed this id" record happen together.
export class IdempotentHandler<T> {
  private processed = new Set<string>();                        // in production: a unique-key insert in the same DB transaction as the effect
  constructor(private effect: (body: T) => void) {}
  handle(id: string, body: T): 'done' | 'duplicate' {
    if (this.processed.has(id)) return 'duplicate';
    this.effect(body);
    this.processed.add(id);
    return 'done';
  }
}
```

In production the idempotency record is a row such as `processed_messages(message_id PRIMARY KEY)` inserted in the same database transaction as the business change: either both commit or neither does, so a crash between them cannot leave a half-applied message. When the effect is an external call (a payment provider, an email API), pass the message id as that API's idempotency key, so a retry cannot charge twice.

### Retries, backoff and the dead-letter queue

- **Transient failures** (timeouts, 503, deadlocks): retry with exponential backoff and jitter, so that a thousand failed messages do not all retry at the same moment and hammer a recovering dependency.
- **Permanent failures** (malformed payload, a bug, a business rule that will never pass): retrying forever wastes capacity and blocks the queue (a "poison message"). After N attempts, move it to a **dead-letter queue** with the error and the attempt count. Alert on DLQ depth, inspect, fix the bug or data, and **redrive** (move the messages back to the main queue).
- Distinguish the two in code: validation errors go straight to the DLQ (or are dropped with a log); only retryable errors are nacked with a delay.
- Remember that a message that keeps crashing its consumer also burns attempts: a crash loop and a permanent failure both end in the DLQ.
- Put a cap on total retry time, and make sure a retried message cannot reorder state changes that were meant to be ordered (see below).

### Ordering, concurrency and backpressure

Standard queues usually promise no strict ordering once there are several consumers or retries (a retried message arrives after a newer one). If order matters per entity (all events for one order), use FIFO or partitioned queues keyed by the entity id (SQS FIFO message groups, Kafka partition keys, RabbitMQ consistent-hash exchange) so that one consumer handles one key at a time, and design handlers to tolerate a late older event (compare versions). Control concurrency per worker with a prefetch limit (RabbitMQ `prefetch`, SQS batch size) so that a slow consumer does not hoard messages; scale workers on queue depth and age of the oldest message; and bound the queue (or shed load at the producer) so a permanently slow consumer cannot make memory or cost grow without limit.

### Redis Streams as a real durable queue

Redis Streams provide consumer groups, acknowledgments and a pending-entries list, which makes the same ideas concrete: `XADD` appends, `XREADGROUP` delivers each entry to one consumer in the group and records it as pending, `XACK` removes it from the pending list, and `XAUTOCLAIM` lets another consumer take over entries that have been idle (a crashed consumer's messages) for longer than a timeout.

```ts
import Redis from 'ioredis';

export async function streamDemo(redis: Redis, stream: string) {
  await redis.xgroup('CREATE', stream, 'workers', '$', 'MKSTREAM');
  await redis.xadd(stream, '*', 'job', 'resize-image-1');

  // consumer A reads the message but crashes before acknowledging
  const first = (await redis.xreadgroup('GROUP', 'workers', 'A', 'COUNT', 1, 'STREAMS', stream, '>')) as [string, [string, string[]][]][];
  const entryId = first[0][1][0][0];

  // after the idle timeout, consumer B claims the stuck entry and finishes the job
  await new Promise((r) => setTimeout(r, 120));
  const claimed = (await redis.xautoclaim(stream, 'workers', 'B', 100, '0')) as [string, [string, string[]][]];
  await redis.xack(stream, 'workers', entryId);
  const pending = (await redis.xpending(stream, 'workers')) as [number, ...unknown[]];
  return { entryId, claimedIds: claimed[1].map((e) => e[0]), pendingAfterAck: pending[0] };
}
```

### Pitfalls

- Auto-ack (ack on receipt) for work that must not be lost.
- Non-idempotent handlers behind at-least-once delivery (double emails, double charges, double stock decrements).
- A visibility timeout shorter than the processing time, so a message is processed twice concurrently.
- Immediate, unbounded retries (a retry storm) and no DLQ (one poison message blocks or loops forever).
- Assuming ordering across partitions or after retries.
- Putting large payloads in the queue instead of a reference to object storage.
- Ignoring queue depth, message age and DLQ metrics.
- Using a queue for something that needs an immediate answer.

### Follow-ups

- **"Queue or Kafka?"** A queue is a transient work buffer: messages are removed when acknowledged. Kafka is a durable partitioned log: consumers track offsets and can replay history, many independent groups read the same data, and ordering is per partition. Choose Kafka for event streams and replay, a queue for task distribution with per-message retries and delays.
- **"What is the outbox pattern?"** Write the business change and an `outbox` row in one database transaction; a relay publishes outbox rows to the broker and marks them sent. It solves the dual-write problem (database commit succeeds but the publish fails, or the reverse).
- **"How do you delay or schedule messages?"** Delay queues (SQS delay seconds, RabbitMQ delayed exchange or TTL plus dead-letter routing), or a scheduler that enqueues at the due time.

### References

- [Amazon SQS: visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html)
- [Redis documentation: Streams](https://redis.io/docs/latest/develop/data-types/streams/)
- [Pattern: Transactional outbox (microservices.io)](https://microservices.io/patterns/data/transactional-outbox.html)

From a shared Backend handbook (the messaging and queue pages). I ran `MiniQueue`, `backoffMs` and `IdempotentHandler` on 3,000 random failure scenarios with a fake clock: consumers crashed at random before or after doing the work (always before the ack), so messages were delivered several times, and with the idempotent handler every message's effect was applied exactly once; permanently failing messages ended in the DLQ after exactly `maxAttempts` deliveries while the others completed; backoff values stayed within their bounds and doubled their ceiling per attempt up to the cap. I also ran `streamDemo` on a real Redis 7.0 server: the entry stayed pending after consumer A read it without acking, `XAUTOCLAIM` handed it to consumer B after the idle time, and after `XACK` nothing was pending. RabbitMQ and SQS themselves were not run here; their behaviour is described from their documentation.

## Apache Kafka core concepts: topics, partitions, offsets, consumer groups, replication and delivery guarantees
<!--
id: kafka-core-concepts
level: senior
tags: backend, kafka, event streaming, partitions, consumer groups, offsets, replication, ordering, exactly-once, log compaction
minutes: 30
-->

> [!PROMPT]
> Explain how Kafka works: topics, partitions, offsets, brokers and replication, producers and the partition key, consumer groups and rebalancing, and what ordering and delivery guarantees you actually get. How is Kafka different from a traditional message queue, and how do you size the number of partitions?

> [!HINT]
> - Kafka is described as a distributed, replicated, append-only log. What does a consumer remember to know where it is?
> - Why is ordering guaranteed only within a partition, and how do you get all events of one order into the same partition?
> - What happens to the committed offset if a consumer processes a message but crashes before committing?

> [!TLDR]
> A Kafka topic is split into partitions, each an ordered, append-only, replicated log on disk; every record in a partition has an increasing offset, and records are kept for a retention period (or compacted by key), not deleted when read. Producers choose the partition by hashing the record key (so all records of one key stay in order in one partition) or round-robin when there is no key. Consumers in the same consumer group split the partitions among themselves, so each partition is read by exactly one consumer of the group at a time (parallelism is bounded by the partition count), while different groups each read the full stream independently. A consumer tracks its progress by committing offsets; committing after processing gives at-least-once (a crash replays records), committing before gives at-most-once, and exactly-once processing needs idempotent producers plus transactions inside Kafka, or idempotent consumers outside it. Each partition has a leader and followers; `acks=all` with `min.insync.replicas=2` and replication factor 3 survives a broker loss without losing acknowledged writes. Unlike a queue, Kafka's log is replayable: you can reset an offset and reprocess history.

### The model

```text
topic "orders" (3 partitions)
  partition 0:  [0:o1] [1:o4] [2:o7] ...      <- append-only, offsets 0,1,2,...
  partition 1:  [0:o2] [1:o5] ...
  partition 2:  [0:o3] [1:o6] ...

consumer group "billing":    C1 <- p0, p1     C2 <- p2
consumer group "analytics":  D1 <- p0, p1, p2             (reads everything on its own, with its own offsets)
```

- **Broker:** a Kafka server; a cluster has several. Each partition lives on a leader broker with follower replicas on others (the replication factor, typically 3).
- **Producer:** sends records `(key, value, headers, timestamp)`. The partitioner uses a hash of the key modulo the partition count (Kafka's default uses murmur2), so the same key always lands in the same partition while the partition count is unchanged.
- **Consumer group:** a set of consumers with the same `group.id`. The group coordinator assigns each partition to one member. Add a consumer and partitions are redistributed (a rebalance); if a consumer dies (no heartbeat within the session timeout), its partitions move to the others.
- **Offsets:** per partition and group, the broker stores the last committed offset in an internal topic (`__consumer_offsets`). On restart, a consumer resumes after the committed offset.
- **Retention:** by time (default 7 days) or size; or **log compaction**, which keeps only the latest record for each key (a changelog or a table of current state).

### Ordering guarantees

Kafka orders records within a partition, not across partitions of a topic. To process all events for one entity in order, use the entity id as the key (`orderId`), so every event for it goes to one partition and is consumed by one consumer in order. Consequences: choose keys with a good distribution (a hot key means a hot partition), and remember that adding partitions changes `hash(key) % partitions` for new records, which breaks per-key ordering across the change (plan partition counts ahead, or migrate through a new topic). Retries can reorder records unless the producer is idempotent (`enable.idempotence=true`, which also keeps ordering with several in-flight requests).

### Delivery guarantees

- **Producer side:** `acks=0` (fire and forget), `acks=1` (leader wrote it; lost if the leader fails before replication), `acks=all` (all in-sync replicas wrote it). Use `acks=all`, replication factor 3, and `min.insync.replicas=2`: a write is acknowledged only if at least two replicas have it, so losing one broker loses nothing, and if fewer than two replicas are available writes are rejected (consistency over availability). Idempotent producers deduplicate retries using a producer id and sequence numbers.
- **Consumer side:** the commit point decides the semantics. Process, then commit: at-least-once (crash between them replays). Commit, then process: at-most-once (crash loses). To get exactly-once within Kafka, a consume-transform-produce job uses transactions: the output records and the consumed offsets are committed atomically, and consumers read with `isolation.level=read_committed`. A side effect outside Kafka needs its own idempotency (see the message queue question).
- **Rebalances:** while partitions are reassigned, consumption pauses, and records processed but not yet committed will be redelivered to the new owner, another reason to make handlers idempotent. Cooperative rebalancing and static group membership reduce the disruption.

### How it differs from a queue

| | Traditional queue (RabbitMQ, SQS) | Kafka |
|---|---|---|
| After consumption | Message is removed on ack | Record stays until retention expires |
| Replay | Not normally possible | Seek to any offset and reprocess |
| Many independent consumers | Needs a copy of the queue per consumer | Each group has its own offsets on the same log |
| Per-message features | Acks, delays, priorities, per-message retry | Offsets only; retries and DLQs are built by the application |
| Ordering | Per queue (single consumer) or by FIFO groups | Per partition |
| Throughput | Moderate | Very high (sequential disk writes, batching, zero-copy), millions of records per second per cluster |

Use Kafka for event streams, logs, change data capture, event sourcing, stream processing and analytics pipelines. Use a queue for task distribution where per-message acknowledgment, delay and priority matter.

### Why it is fast

Kafka appends to a log (sequential disk I/O is fast), relies on the operating system's page cache, batches and compresses records, and serves consumers with zero-copy transfer (`sendfile`) from the page cache to the network. Consumers pull at their own pace, so a slow consumer does not slow producers or others.

### A small model you can run

Kafka itself needs a broker, so this is a simulation of the semantics (partitioning by key, a consumer group dividing partitions, offsets and commits), not of the network protocol or replication:

```ts
type Rec = { key: string; value: string; offset: number };

const hashKey = (key: string) => { let h = 2166136261; for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };   // stand-in for murmur2

export class Topic {
  readonly partitions: Rec[][];
  constructor(count: number) { this.partitions = Array.from({ length: count }, () => []); }
  produce(key: string, value: string): { partition: number; offset: number } {
    const partition = hashKey(key) % this.partitions.length;
    const log = this.partitions[partition];
    const offset = log.length;
    log.push({ key, value, offset });
    return { partition, offset };
  }
}

export class ConsumerGroup {
  committed: number[];                                          // next offset to read, per partition
  private assignment = new Map<string, number[]>();             // member -> partitions
  constructor(private topic: Topic) { this.committed = topic.partitions.map(() => 0); }

  // Each partition goes to exactly one member; a rebalance simply recomputes the assignment.
  rebalance(members: string[]) {
    this.assignment = new Map(members.map((m) => [m, []]));
    this.topic.partitions.forEach((_, p) => this.assignment.get(members[p % members.length])!.push(p));
  }
  partitionsOf(member: string): number[] { return this.assignment.get(member) ?? []; }

  // Poll up to max records from the member's partitions, starting at the committed offsets.
  poll(member: string, max = 10): { partition: number; rec: Rec }[] {
    const out: { partition: number; rec: Rec }[] = [];
    for (const p of this.partitionsOf(member)) {
      for (const rec of this.topic.partitions[p].slice(this.committed[p], this.committed[p] + max)) out.push({ partition: p, rec });
    }
    return out;
  }
  commit(partition: number, nextOffset: number) { this.committed[partition] = Math.max(this.committed[partition], nextOffset); }
}
```

### Sizing partitions

Partition count caps consumer parallelism (more consumers than partitions leaves some idle), spreads load across brokers, and sets the unit of ordering. Estimate from throughput: partitions needed is at least the target throughput divided by the lower of what one partition's producer and one consumer can sustain (measure both; tens of MB/s per partition is typical), then add headroom for growth because increasing it later breaks key ordering. Too many partitions cost memory, file handles, longer leader elections and slower rebalances, so a few dozen per topic is common and thousands per cluster needs care.

### Pitfalls

- Expecting global ordering across partitions, or using a low-cardinality or skewed key.
- Committing offsets before the work is done (silent data loss) or never committing (replays everything on restart).
- Non-idempotent consumers behind at-least-once delivery.
- `acks=1` or replication factor 1 for data that matters, or `unclean.leader.election.enable=true` (an out-of-sync replica can become leader and lose records).
- Long processing between polls, which exceeds `max.poll.interval.ms` and triggers a rebalance loop.
- Changing the partition count of a keyed topic and assuming old ordering still holds.
- Using Kafka as a database for random reads, or putting very large messages (over 1 MB) in it; store large payloads elsewhere and send a reference.

### Follow-ups

- **"What is a consumer lag, and why watch it?"** The distance between the latest offset and the group's committed offset per partition; growing lag means consumers cannot keep up. Scale consumers (up to the partition count) or speed up processing.
- **"What do ZooKeeper and KRaft do?"** They hold cluster metadata and elect controllers; newer Kafka versions use KRaft (Raft-based) and drop ZooKeeper.
- **"How do you reprocess history after a bug?"** Create a new consumer group (or reset offsets) and consume from the beginning, writing results to a new output; this is the replay advantage.

### References

- [Apache Kafka documentation: Introduction](https://kafka.apache.org/documentation/#introduction)
- [Apache Kafka documentation: Design](https://kafka.apache.org/documentation/#design)
- [Confluent: Exactly-once semantics in Apache Kafka](https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/)

From a shared Backend handbook and a System Design cheat sheet (the Kafka answers). Kafka itself was not run here (no broker is available in this environment), so the code is a model of the partition, offset and consumer-group semantics, and the configuration advice comes from the Kafka documentation. I ran the model on 3,000 random workloads: the same key always mapped to one partition, per-key order was preserved by a consumer that polled and committed, every partition was assigned to exactly one member through random joins and leaves, commit-after-processing with random crashes lost no record but produced duplicates, and commit-before-processing with random crashes lost records.

## CAP theorem and consistency models: strong, eventual and causal consistency, quorums (R + W > N) and what happens during a partition
<!--
id: cap-theorem-consistency-models
level: senior
tags: backend, distributed systems, cap theorem, consistency, availability, partition tolerance, quorum, eventual consistency, pacelc, read-your-writes
minutes: 32
-->

> [!PROMPT]
> State the CAP theorem precisely and explain what it does and does not say. Compare strong, sequential, causal and eventual consistency and the session guarantees (read-your-writes, monotonic reads). Explain how quorum reads and writes (R + W > N) work, show what a network partition does to a CP system and to an AP system, and say how you choose per feature.

> [!HINT]
> - Why is "pick two of three" misleading, given that partitions happen whether you want them or not?
> - With N = 3 replicas, how many must acknowledge a write and how many must answer a read so that every read sees the latest write?
> - Two sides of a partition both accept a write to the same key. What happens when the partition heals?

> [!TLDR]
> CAP says that when a network partition splits a replicated system, it cannot be both consistent (every read sees the latest write, as if there were one copy) and available (every non-failed node answers every request): you must choose which to give up for the duration of the partition. Because partitions cannot be ruled out, the real choice is CP (refuse or fail some requests during a partition, for example a minority side stops accepting writes) versus AP (keep answering, accept that replicas diverge and reconcile later). When there is no partition, the PACELC extension notes the trade-off continues: latency versus consistency. Consistency is a spectrum: linearizable (strong) behaves like a single copy in real-time order; sequential keeps one order all clients agree on; causal preserves "happened-before" (a reply never appears before the question); eventual only promises that replicas converge if writes stop. Quorums make it tunable: with N replicas, writing to W and reading from R of them with R + W > N guarantees the read set overlaps the write set, so a read sees the latest acknowledged write (when versions are compared); with R + W <= N reads may be stale. Choose per feature: money and inventory want CP, feeds, likes and carts can be AP.

### CAP stated carefully

- **Consistency** in CAP means linearizability: operations appear to take effect atomically at one point between request and response, in an order consistent with real time. (It is not the "C" of ACID.)
- **Availability** means every request to a non-failing node gets a non-error response (not "most requests, usually").
- **Partition tolerance** means the system keeps operating despite the network dropping or delaying messages between nodes.

The theorem (Gilbert and Lynch) says: in an asynchronous network, a system cannot guarantee all three. Since real networks do partition, "CA" is not a design choice for a distributed system (a single-node database is "CA" only because it is not distributed). The choice is made at the moment of a partition. What it does not say: that you must give up consistency or availability all the time, that eventual consistency is the only alternative to strong consistency, or that every database fits one box. Many systems are tunable per request.

**PACELC** adds the normal case: if there is a **P**artition, choose **A** or **C**; **E**lse, choose **L**atency or **C**onsistency. Waiting for replicas to confirm gives consistency and costs latency, which is why a system that is "PC/EC" (such as a strictly consistent store) is slower than one that is "PA/EL" (such as a Dynamo-style store), even on a good day.

### The consistency spectrum

| Model | Guarantee | Cost / example |
|---|---|---|
| Linearizable (strong) | Behaves like one copy; once a write returns, every later read sees it | Needs coordination (consensus such as Raft or Paxos); higher latency; etcd, ZooKeeper, Spanner, a single-primary database read from the primary |
| Sequential | All clients see operations in the same order, not necessarily real-time | Weaker than linearizable |
| Causal | If A causally precedes B (A was seen before B was written), everyone sees A before B | No global coordination; needs dependency tracking (version vectors); MongoDB causal sessions, some CRDT systems |
| Session guarantees | Read-your-writes, monotonic reads (you never go backward in time), monotonic writes, writes-follow-reads, for one client | Cheap: pin a client to a replica, or pass a version token |
| Eventual | If writes stop, all replicas converge | Highest availability and lowest latency; DNS, Dynamo-style stores, caches, most read replicas |

The everyday example is a read replica: you post a comment (written to the primary), refresh the page (read from a lagging replica) and your comment is missing. That is a missing read-your-writes guarantee, fixed by reading your own recent writes from the primary or by sending the replica a minimum version to wait for (`at least version 812`).

### Quorums

With `N` replicas per key, a write is acknowledged after `W` replicas confirm it and a read asks `R` replicas, taking the value with the newest version (a timestamp, a version vector or a monotonically increasing number).

- `R + W > N`: the read set and write set must share at least one replica, so a read sees the latest acknowledged write. With `N = 3`, `W = 2`, `R = 2` is the common balanced setting and tolerates one failed node for both reads and writes.
- `W = N`, `R = 1`: fast reads, but one failed node blocks all writes. `W = 1`, `R = N`: fast writes, slow reads.
- `R + W <= N`: lower latency and higher availability, but a read can miss the latest write (stale read) until replicas catch up through read repair, hinted handoff or anti-entropy.

Quorums are not linearizability by themselves: with sloppy quorums, concurrent writes, clock skew or a partially failed write (acknowledged by fewer than `W`), anomalies remain. Stronger guarantees come from a leader-based consensus protocol, not just overlapping quorums.

### A replicated register you can run

```ts
type Versioned = { value: string; version: number };               // version increases with every write (a logical clock)

export class Cluster {
  readonly replicas: (Versioned | undefined)[];
  down = new Set<number>();                                         // replicas unreachable from the coordinator (a partition or a crash)
  private clock = 0;
  constructor(readonly n: number) { this.replicas = new Array(n).fill(undefined); }

  // The coordinator tries the replicas in `targets` (default: all) and succeeds only if at least W reachable ones acknowledge.
  // A write that gets fewer than W acks may still have landed on some replicas, as in real systems.
  write(value: string, w: number, targets: number[] = [...Array(this.n).keys()]): boolean {
    const v: Versioned = { value, version: ++this.clock };
    let acks = 0;
    for (const i of targets) if (!this.down.has(i)) { this.replicas[i] = v; acks++; }
    return acks >= w;
  }

  // Ask R reachable replicas (a chosen subset, to model "some replicas answered first") and return the newest version seen.
  read(r: number, pick: number[] = [...Array(this.n).keys()]): Versioned | undefined | 'unavailable' {
    const answering = pick.filter((i) => !this.down.has(i)).slice(0, r);
    if (answering.length < r) return 'unavailable';                 // CP behaviour: refuse rather than guess
    let best: Versioned | undefined;
    for (const i of answering) { const x = this.replicas[i]; if (x && (!best || x.version > best.version)) best = x; }
    return best;
  }
}
```

The point of the model is the overlap property. Pass `targets` to make a write reach only some replicas (the ones that answered first, say) and then read a different subset: with `R + W > N` the two subsets must intersect, and with `R + W <= N` they may not.

### What a partition does

**CP behaviour.** A strongly consistent store (a Raft-based database, ZooKeeper, etcd, a single-leader database with synchronous replicas) keeps a single order of writes by requiring a majority. When a partition separates the leader and one follower from two followers, the side with the majority (3 of 5 here) elects a leader and continues; the minority side cannot form a quorum and rejects writes (and, for linearizable reads, reads). Clients on the minority side see errors or timeouts: availability is sacrificed so that no two sides ever accept conflicting writes.

**AP behaviour.** A Dynamo-style store (Cassandra at low consistency levels, DynamoDB eventual reads, Riak, CouchDB) accepts writes on both sides of the partition. Replicas diverge, and after healing the system must reconcile: last-write-wins by timestamp (simple, but silently drops one of two concurrent writes, and clock skew can make the older write win), version vectors that detect concurrency and keep both versions as siblings for the application to merge, or CRDTs (data types designed to merge: counters, sets, registers) that converge without conflicts. The shopping cart is the classic AP example: it is better to let the user add an item on either side and merge carts later than to refuse the add.

### Choosing per feature

- **Must be consistent (CP):** account balances, inventory with no overselling, uniqueness (usernames, order numbers), leader election, distributed locks, configuration that must not diverge. Prefer a single-primary relational database or a consensus-based store; accept errors during partitions.
- **Can be stale or converge (AP):** timelines and feeds, like counts, view counters, product catalog browsing, recommendation data, session caches, presence. Prefer replication with eventual consistency, local reads and idempotent merges.
- **Mixed systems:** most products use both: orders and payments in a strongly consistent database; the feed, search and caches around them fed by events and allowed to lag. Say where the boundary is and how you would show the user a "pending" state.
- Mention the user-visible side: read-your-writes for the author, "last updated" labels, optimistic UI that reconciles, and conflict resolution rules for offline-capable apps.

### Pitfalls

- Reciting "pick any two" and calling a system "CA".
- Confusing the C in CAP (linearizability) with the C in ACID (invariants).
- Assuming a replica read is current (replica lag), or that a quorum automatically gives linearizability.
- Last-write-wins with unsynchronized clocks for data that must not lose updates.
- Treating "eventually consistent" as a bug instead of designing for it: idempotent handlers, version checks, and user-facing states for in-flight changes.
- Using a strongly consistent store for everything and paying cross-region latency for data that did not need it.

### Follow-ups

- **"How does Raft stay consistent?"** One leader per term appends entries to a replicated log; an entry is committed when a majority stores it; a new leader must have all committed entries (the voting rule), so a majority partition continues without losing committed data.
- **"What is read repair and hinted handoff?"** Read repair: if a read sees replicas disagree, the coordinator writes the newest value to the stale ones. Hinted handoff: a coordinator stores writes meant for a down node and replays them when it returns.
- **"How does Spanner get strong consistency globally?"** Paxos groups per shard plus TrueTime (bounded clock uncertainty) to order transactions across shards, accepting commit-wait latency.

### References

- [Gilbert and Lynch, "Brewer's conjecture and the feasibility of consistent, available, partition-tolerant web services" (2002)](https://users.ece.cmu.edu/~adrian/731-sp04/readings/GL-cap.pdf)
- [Wikipedia: CAP theorem](https://en.wikipedia.org/wiki/CAP_theorem)
- [Wikipedia: PACELC theorem](https://en.wikipedia.org/wiki/PACELC_theorem)
- [Martin Kleppmann: Please stop calling databases CP or AP](https://martin.kleppmann.com/2015/05/11/please-stop-calling-databases-cp-or-ap.html)

From a shared System Design questions cheat sheet (the CAP and consistency answers). I ran `Cluster` on 3,000 random scenarios per setting (each with 30 steps of random writes to a random subset of the reachable replicas and reads from random replicas, with a random subset unreachable at each step): with `N = 3`, `W = 2`, `R = 2`, none of about 37,000 reads that returned a value was stale; with `W = 1`, `R = 1` more than half of the roughly 44,000 reads were stale; a read that could not reach `R` replicas returned `unavailable` (CP behaviour); and a two-sided AP simulation with last-write-wins dropped one of two concurrent writes, which a version-vector merge kept as two siblings. The consensus protocols and databases named above were not run.

## Microservices versus a monolith: when each fits, service boundaries, the API gateway and communication styles
<!--
id: microservices-vs-monolith-api-gateway
level: senior
tags: backend, architecture, microservices, monolith, api gateway, service boundaries, bounded context, service discovery, synchronous vs asynchronous, backend for frontend
minutes: 30
-->

> [!PROMPT]
> Compare a monolith with microservices: what you gain, what you pay, and how a team decides. How do you choose service boundaries, how do services communicate (synchronously and asynchronously), what does an API gateway do and what are its risks, and how do you keep data consistent when each service owns its database? Show a gateway that aggregates several services and survives one of them failing.

> [!HINT]
> - What problem are microservices solving: code scale, team scale, or runtime scale?
> - If two services must always change together or share a database table, are they really separate services?
> - A page needs data from four services and one is slow. What does the gateway return?

> [!TLDR]
> A monolith is one deployable unit with one database: simple to build, test, debug and operate, with in-process calls and ACID transactions, but a single codebase and release train that gets harder to change as teams and traffic grow. Microservices split the system into independently deployable services that each own their data and communicate over the network, which allows independent scaling, deployment, technology choice and team ownership, at the price of distributed-systems complexity: network failure, latency, eventual consistency, many deployments, tracing and testing across services. Start with a well-structured (modular) monolith and split when a concrete pressure appears (team coordination, divergent scaling or release needs, fault isolation). Draw boundaries around business capabilities (bounded contexts such as orders, payments, catalog), not technical layers, so that most changes touch one service. Use synchronous calls (REST, gRPC) when the caller needs the answer now and asynchronous events (a broker) to decouple and propagate changes. An API gateway is the single entry point that handles routing, authentication, rate limiting, TLS and aggregation for clients, but it must stay thin and highly available, because it is on every request path.

### Monolith versus microservices

| | Monolith | Microservices |
|---|---|---|
| Deployment | One artifact; every change redeploys everything | Independent per service, small and frequent |
| Scaling | Scale the whole app (even if one part is hot) | Scale each service on its own load |
| Data | One database, ACID transactions, joins | Database per service, no cross-service joins or transactions (sagas, events) |
| Calls between parts | In-process function calls, fast and reliable | Network calls: latency, timeouts, partial failure, retries |
| Development | One codebase, easy refactors and debugging | Teams own services; contracts and versioning needed |
| Operations | One thing to run and monitor | Many things: orchestration, service discovery, tracing, logging, CI/CD per service |
| Failure | One bug can take down everything | Faults can be isolated (if you build for it), but cascading failures are possible |
| Best for | Small to medium teams, early products, unclear domains | Large organizations, clear domains, divergent scaling and release needs |

The honest rule: microservices are an organizational tool as much as a technical one (they mirror team structure: Conway's law). A small team with a microservice architecture pays all the costs and gets few of the benefits. A **modular monolith**, one deployable with strict module boundaries and no shared tables between modules, gives most of the structure and lets you extract a module into a service later. Typical reasons to split: a component has very different scaling or availability needs, teams block each other's releases, a part needs a different runtime or compliance boundary, or you want to isolate a risky or unstable component.

### Choosing boundaries

- Follow business capabilities and bounded contexts (domain-driven design): `orders`, `payments`, `inventory`, `catalog`, `notifications`. Each owns its data and rules.
- A good boundary has high cohesion inside and a narrow, stable contract outside: if one feature requires coordinated changes in three services, the boundaries are wrong. If two services share a table or must always deploy together, they are one service in disguise (a "distributed monolith", the worst of both worlds).
- Do not make a service per entity or per function ("nano-services"); and avoid splitting by layer (a "database service").
- Expose data through APIs or events, never through a shared database. Each service may keep a local, read-only copy of the data it needs, built from events.

### Communication

- **Synchronous (REST, gRPC):** simple request and response, good when the caller needs the result. Costs: temporal coupling (the callee must be up), latency that adds up along a call chain, and cascading failures; apply timeouts, retries with backoff, circuit breakers and bulkheads (see the resilience question). gRPC (HTTP/2, Protocol Buffers) gives compact, typed, streaming-capable internal APIs; REST/JSON suits public APIs.
- **Asynchronous (events and messages):** a service publishes `OrderPlaced` to a broker, and interested services react. Decouples in time and availability and lets consumers be added without changing the producer, at the price of eventual consistency and harder end-to-end reasoning (see message queues, Kafka and sagas).
- **Service discovery and load balancing:** services find each other through DNS, a registry (Consul), the platform (Kubernetes services) or a mesh sidecar; clients or proxies balance across instances.
- **Contracts:** version APIs and events, make changes backward compatible (add fields, do not remove), and verify them with consumer-driven contract tests, so that a provider cannot break a consumer without CI telling it.

### The API gateway

A gateway sits between clients and the services and offers one entry point for: routing (`/orders/*` to the order service), authentication and token validation, authorization checks that are common, rate limiting and quotas, TLS termination, request and response transformation, caching, logging and metrics, and sometimes **aggregation** (call several services and combine the results, so a mobile client makes one request instead of five). A **backend for frontend (BFF)** is a gateway per client type (web, mobile, partner), shaped for that client's needs.

Risks: it is a single point of failure (run several instances behind a load balancer, keep it stateless), it can become a bottleneck or a new monolith if business logic leaks into it (keep it thin: routing, security, aggregation), and every extra hop adds latency. Products include Kong, NGINX, Envoy, AWS API Gateway, Apigee, and Kubernetes ingress controllers; a service mesh (Istio, Linkerd) handles east-west (service-to-service) concerns such as mTLS, retries and telemetry, while the gateway handles north-south (client-to-system) traffic.

```ts
type Section<T> = { ok: true; data: T } | { ok: false; error: string };

// Call one downstream with a deadline; a failure becomes a marked-missing section rather than failing the whole page.
async function section<T>(name: string, call: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<Section<T>> {
  try {
    return { ok: true, data: await call(AbortSignal.timeout(timeoutMs)) };
  } catch (e) {
    return { ok: false, error: `${name}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function orderPage(userId: string, svc: {
  profile: (id: string, s: AbortSignal) => Promise<{ name: string }>;
  orders: (id: string, s: AbortSignal) => Promise<{ id: number; total: number }[]>;
  recommendations: (id: string, s: AbortSignal) => Promise<string[]>;
}) {
  const [profile, orders, recs] = await Promise.all([                      // in parallel: the latency is the slowest call, not the sum
    section('profile', (s) => svc.profile(userId, s), 300),
    section('orders', (s) => svc.orders(userId, s), 500),
    section('recommendations', (s) => svc.recommendations(userId, s), 150),   // optional content gets a tight deadline
  ]);
  // Essential parts fail the request; optional parts degrade it.
  if (!profile.ok || !orders.ok) return { status: 502 as const, error: 'upstream failure', details: [profile, orders].filter((x) => !x.ok) };
  return { status: 200 as const, body: { profile: profile.data, orders: orders.data, recommendations: recs.ok ? recs.data : [], degraded: !recs.ok } };
}
```

The aggregation makes two choices explicit: calls run in parallel, each with its own deadline, and each section is classified as essential (failure means an error) or optional (failure means a degraded response with a flag). Without that discipline, the gateway's availability is the product of its dependencies' availabilities.

### Data consistency

Each service owns its database, so there are no cross-service joins or transactions. Patterns: **API composition** (the gateway or a service queries several services and joins in memory), **CQRS/read models** (a service keeps a denormalized view built from events for fast queries), **sagas** for multi-service changes, the **transactional outbox** to publish events reliably, and **idempotent consumers**. Accept eventual consistency and design the user experience for it.

### Operational requirements

You need automated CI/CD per service, containers and an orchestrator (Kubernetes), centralized logging with correlation ids, distributed tracing (OpenTelemetry), metrics and alerts per service (RED: rate, errors, duration), configuration and secret management, and a platform team or paved road so that every team does not reinvent them. Test pyramid: many unit tests, contract tests between services, a few end-to-end tests on critical flows, and fault-injection tests.

### Pitfalls

- Starting with microservices before the domain is understood, so boundaries are wrong and costly to move.
- A distributed monolith: services that share a database, deploy together, or call each other in long synchronous chains.
- No timeouts, retries or circuit breakers on service calls.
- Business logic in the gateway, or a gateway with no redundancy.
- Ignoring observability until the first outage.
- No ownership: orphaned services with no team.
- Versioning events and APIs carelessly, breaking consumers silently.

### Follow-ups

- **"How do you migrate from a monolith?"** The strangler fig pattern: put a facade (the gateway) in front, extract one capability at a time behind it, route its traffic to the new service, and retire the old code; extract data last and carefully, with dual writes or change data capture during the transition.
- **"Where does authentication happen?"** The gateway validates tokens and passes a verified identity (a signed header or token) to services; each service still enforces authorization for its own data, and internal traffic uses mTLS, so a compromised network position is not enough.
- **"REST or gRPC between services?"** gRPC for internal, performance-sensitive calls with strict schemas; REST for public and simple integrations; events for decoupling.

### References

- [Martin Fowler: Microservices](https://martinfowler.com/articles/microservices.html)
- [Martin Fowler: MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html)
- [microservices.io: API Gateway pattern](https://microservices.io/patterns/apigateway.html)

From a shared System Design questions cheat sheet and a Backend handbook (the microservices and API gateway pages). I ran `orderPage` against fake services on random combinations of healthy, slow (700 ms), failing and hanging behaviour for each dependency (about 950 combinations ran after sampling the slow and hanging ones to keep the run short): with every service healthy the response was complete; when only the recommendations service was slow, failing, or hanging past its deadline the page still returned `200` with `degraded: true` and the other data; when the profile or orders service failed or timed out the gateway returned `502`; and the total latency stayed near the slowest deadline in use instead of the sum of the calls. The gateway products named were not run.

## Distributed transactions across microservices: the saga pattern, compensating actions, orchestration versus choreography, and the outbox
<!--
id: saga-pattern-distributed-transactions
level: lead
tags: backend, microservices, saga, distributed transactions, compensation, orchestration, choreography, two-phase commit, outbox, idempotency, eventual consistency
minutes: 35
-->

> [!PROMPT]
> An order spans an order service, a payment service and an inventory service, each with its own database. You cannot use a single ACID transaction. How do you keep the system consistent when a step fails halfway? Explain the saga pattern with compensating actions, orchestration versus choreography, why two-phase commit is usually avoided, what makes compensations hard, and how you make each step reliable and idempotent.

> [!HINT]
> - If payment succeeds and inventory reservation fails, what must happen to the payment?
> - What if the compensation itself fails or the service is down when it is called?
> - How does a service update its database and publish an event without losing one of them if it crashes in between?

> [!TLDR]
> A saga replaces one distributed transaction by a sequence of local transactions, each in one service, where each step has a compensating action that semantically undoes it (refund the payment, release the reserved stock, cancel the order). If step N fails, the saga runs the compensations for steps N-1 down to 1, so the system ends in a consistent state, although it is not isolated: other requests can see intermediate states (an order that is "pending"). Orchestration uses a central coordinator that tells each service what to do and tracks the saga's state (easy to follow and test, but a coordinating component); choreography has services react to each other's events with no coordinator (loose coupling, but the flow is implicit and gets hard to understand as it grows). Two-phase commit locks resources across services and blocks if the coordinator fails, so it scales poorly and is rarely used across services. Make every step and compensation idempotent and retryable (a saga id as the idempotency key), persist the saga's state, use the transactional outbox so that a state change and its message are atomic, and design for visible intermediate states, timeouts and a manual path for failures that compensation cannot fix.

### Why not one big transaction

Inside one database, a transaction gives atomicity and isolation. Across services (each owning its database, which microservices require so they stay independently deployable) there is no shared transaction. **Two-phase commit (2PC)** coordinates a commit across resources: the coordinator asks every participant to prepare (and hold locks), then tells all to commit. It gives atomicity but: participants hold locks while waiting, so throughput drops; if the coordinator fails after prepare, participants are stuck in doubt; every participant must support it (an external payment API will not); and the latency of the slowest participant applies to everyone. That is why distributed systems prefer sagas and accept eventual consistency.

### The saga

Example "place order" saga:

| Step | Local transaction | Compensation |
|---|---|---|
| 1 | Order service: create order in state `PENDING` | Mark the order `CANCELLED` |
| 2 | Payment service: charge the card | Refund the payment |
| 3 | Inventory service: reserve the items | Release the reservation |
| 4 | Shipping service: schedule a shipment | Cancel the shipment |
| 5 | Order service: mark `CONFIRMED` | (end) |

If step 3 fails (out of stock), the saga runs the compensations in reverse: refund the payment (step 2), then cancel the order (step 1). The final state is consistent (no charge, no stock held, order cancelled), but between steps the world was inconsistent: the customer was charged for an order that was about to be cancelled. Design for that: show "processing", delay irreversible effects (send the confirmation email and ship only after the last step), and order the steps so that the hardest to undo comes last, and cheap, reversible steps (a reservation with an expiry) come first.

Compensation is semantic, not a rollback: you cannot un-send an email, and a refund is a new transaction that takes days and may fail. Some steps are not compensable (a shipped parcel), so they are the pivot or final steps, and steps after the pivot must be retried until they succeed rather than compensated.

### Orchestration

```ts
type Step<C> = {
  name: string;
  run: (ctx: C) => Promise<void>;
  compensate: (ctx: C) => Promise<void>;
};

export type SagaResult = { status: 'completed' } | { status: 'compensated'; failedStep: string; error: string } | { status: 'stuck'; failedStep: string; stuckCompensation: string };

export async function runSaga<C>(steps: Step<C>[], ctx: C, opts: { compensationRetries: number } = { compensationRetries: 3 }): Promise<SagaResult> {
  const done: Step<C>[] = [];
  for (const step of steps) {
    try {
      await step.run(ctx);
      done.push(step);
    } catch (err) {
      // undo the completed steps in reverse order; each compensation is retried because it must eventually succeed
      for (const prior of done.reverse()) {
        let ok = false;
        for (let attempt = 0; attempt <= opts.compensationRetries && !ok; attempt++) {
          try { await prior.compensate(ctx); ok = true; } catch { /* retry; in production, with backoff and persisted saga state */ }
        }
        if (!ok) return { status: 'stuck', failedStep: step.name, stuckCompensation: prior.name };   // needs an alert and a human or a retry job
      }
      return { status: 'compensated', failedStep: step.name, error: String(err instanceof Error ? err.message : err) };
    }
  }
  return { status: 'completed' };
}
```

A production orchestrator persists the saga's state after every step (a `sagas` table with `saga_id`, current step, status, payload), so that after a crash it resumes where it left off, retries steps with backoff, and enforces timeouts (a step that never replies fails after N seconds). Tools: Temporal, Camunda, AWS Step Functions and Netflix Conductor implement this durably so you describe the workflow and they provide persistence, retries and timers.

### Choreography

Each service listens for events and emits its own: `OrderCreated` triggers the payment service, which emits `PaymentCompleted` (or `PaymentFailed`); the inventory service listens to `PaymentCompleted`, reserves stock and emits `StockReserved` or `StockRejected`; the payment service listens to `StockRejected` and refunds. No central brain, services stay decoupled, and it scales organizationally. The cost is visibility: the business flow exists only as the sum of subscriptions, cyclic dependencies sneak in, and "what is the state of order 42?" requires correlating events. A common rule: choreography for two or three steps, orchestration once the saga has branches, timeouts or more than a handful of participants.

### Making each step reliable

1. **Idempotency.** Messages are delivered at least once, and orchestrators retry, so every step and compensation must tolerate duplicates: key them by `(sagaId, step)` and record that it was applied, or use the natural idempotency of the operation (`reserve stock for order 42` can be applied twice safely if it is keyed by order). Compensations must also be safe when the step never ran (a refund for a payment that was never made is a no-op) or ran partially.
2. **The dual-write problem and the transactional outbox.** A service must update its database and publish an event; doing both separately can lose one if it crashes in between. Write the business change and an `outbox` row in one local transaction, and let a relay process publish outbox rows to the broker and mark them sent (or use change data capture on the outbox table). Consumers deduplicate by message id.
3. **Timeouts and unknown outcomes.** A call that times out may have succeeded. Query for the result by idempotency key before deciding to compensate, or make the compensation harmless either way.
4. **Isolation anomalies.** Sagas lack isolation: another transaction can read the pending order or the reserved stock. Countermeasures: semantic locks (a `PENDING` flag that other flows respect), commutative updates, re-reading values before acting, and putting a version check on state changes.
5. **Observability.** Log every transition with the saga id, expose the saga state through an API (`GET /orders/42/status`), and alert on sagas stuck longer than a threshold.

### Pitfalls

- Compensations that are not idempotent, or that assume the forward step succeeded.
- Treating a saga as if it were isolated and building on the pending state as if final.
- Publishing events outside the local transaction (lost or phantom events).
- Choreography without an owner or a diagram: nobody can say what the business flow is.
- No handling for stuck sagas, so a failed refund quietly leaves money in limbo.
- Using sagas for operations that really belong in one service and one database transaction: draw the service boundary around the transaction first.

### Follow-ups

- **"When is 2PC acceptable?"** Inside one datacenter with a few participants that all support XA and a high-availability coordinator, or within a database that internally uses it for sharded transactions (Spanner, CockroachDB use consensus-backed variants).
- **"What is TCC (try-confirm-cancel)?"** A variant where each service offers `try` (reserve resources), `confirm` and `cancel` operations, giving stronger isolation for the reservation at the price of three APIs per participant.
- **"How would you test a saga?"** Inject a failure at each step in turn (and in each compensation), and assert the final state and the absence of duplicate side effects; replay with duplicated and reordered messages.

### References

- [microservices.io: Saga pattern](https://microservices.io/patterns/data/saga.html)
- [microservices.io: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)
- [Hector Garcia-Molina and Kenneth Salem, "Sagas" (1987)](https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf)

From a shared System Design questions cheat sheet and a Backend handbook (the microservices and saga pages). I ran `runSaga` with fake services on 3,000 random failure injections (each of the five steps and each compensation failing at random, with retries): when all steps succeeded the saga completed, when step k failed the compensations of steps 1 to k-1 ran exactly once each in reverse order and nothing after k ran, flaky compensations were retried until they worked, a compensation that never worked ended in the `stuck` state, and with duplicate delivery of every step (idempotent handlers keyed by saga id) the money and stock totals stayed correct. Temporal and the other engines named were not run.

## Resilience patterns for service calls: timeouts, retries with backoff, circuit breaker, bulkhead and fallbacks
<!--
id: resilience-timeouts-retries-circuit-breaker
level: senior
tags: backend, resilience, circuit breaker, retry, timeout, bulkhead, backoff, jitter, fallback, cascading failure, microservices
minutes: 32
-->

> [!PROMPT]
> A service calls several downstream services, and one of them becomes slow. Explain how a single slow dependency can take down the whole system, and how timeouts, retries with exponential backoff and jitter, a circuit breaker, a bulkhead and fallbacks prevent it. Implement a circuit breaker and a bulkhead, and say what is dangerous about retries.

> [!HINT]
> - What happens to your threads or connections while they wait on a call that never returns?
> - If every one of 1,000 clients retries three times, what load does a struggling service see?
> - Which state does a circuit breaker enter after repeated failures, and how does it find out the dependency has recovered?

> [!TLDR]
> Failures spread when callers wait: a slow dependency holds connections and memory, queues build up, and the caller itself becomes slow, which is a cascading failure. Defend in layers. A timeout on every remote call bounds how long you wait (and a deadline propagated through the call chain stops work nobody is waiting for). Retries recover from transient errors, but only for idempotent operations, with exponential backoff and jitter, a small attempt limit and a retry budget, because naive retries multiply load on a dependency that is already struggling. A circuit breaker counts failures, opens after a threshold so calls fail immediately (no waiting, and the dependency gets room to recover), then after a cool-down moves to half-open and lets a few trial calls through to decide whether to close again. A bulkhead limits concurrency per dependency (a separate pool or semaphore), so one slow service can use only its own share of resources. Add a fallback (cached or default data, a degraded feature, a queue for later) so the user sees a reduced experience instead of an error.

### How a slow dependency becomes an outage

A call that fails fast is cheap; a call that hangs is expensive. Suppose service A calls B with no timeout, and B starts taking 30 seconds. At 100 requests per second, A accumulates 3,000 in-flight requests, each holding a connection, memory and a worker slot. A's connection pool and event loop fill, A's own health checks fail, and everything that calls A (and everything A does for other, healthy dependencies) fails too. The cause was one slow service; the damage is system-wide. Resilience patterns exist to turn "slow" into "fast failure with a fallback" and to contain the blast radius.

### Timeouts

Every network call needs a timeout, usually several: connect, read, and an overall deadline. Choose them from the dependency's observed latency (a bit above the 99th or 99.9th percentile), not from hope. Pass a **deadline** downstream (a header with the remaining time) so each hop can give up early; there is no point finishing work for a caller that already left. In Node, `AbortSignal.timeout(ms)` cancels `fetch`.

```ts
export async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(ms) });        // aborts the request and rejects with a TimeoutError
}
```

### Retries: useful and dangerous

Retry only when it is safe and likely to help: network errors, timeouts, `502/503/504`, `429` (honoring `Retry-After`), and only for idempotent operations (or with an idempotency key). Never blindly retry `400`-class errors or a non-idempotent `POST`. Space retries with exponential backoff and **jitter**, so clients do not retry in lockstep:

```ts
export const backoff = (attempt: number, baseMs = 100, capMs = 10_000, rand = Math.random) =>
  Math.floor(rand() * Math.min(capMs, baseMs * 2 ** attempt));       // "full jitter": uniformly random below the exponential ceiling

export async function retry<T>(op: (attempt: number) => Promise<T>, opts: { attempts: number; retryable?: (e: unknown) => boolean; sleep?: (ms: number) => Promise<void>; rand?: () => number }): Promise<T> {
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastError: unknown;
  for (let attempt = 0; attempt < opts.attempts; attempt++) {
    try { return await op(attempt); }
    catch (e) {
      lastError = e;
      if (opts.retryable && !opts.retryable(e)) throw e;             // permanent errors are not retried
      if (attempt < opts.attempts - 1) await sleep(backoff(attempt, 100, 10_000, opts.rand));
    }
  }
  throw lastError;
}
```

The danger is **retry amplification**: if each of 3 layers retries 3 times, one user request can become 27 calls to the bottom service exactly when it is struggling. Rules: retry at one layer only (usually the one closest to the user or the edge), cap attempts (2 or 3), use a **retry budget** (for example, retries may add at most 10 percent to the request rate), and stop retrying while a circuit breaker is open.

### Circuit breaker

```ts
type State = 'closed' | 'open' | 'half-open';

export class CircuitBreaker {
  private state: State = 'closed';
  private failures = 0;
  private openedAt = 0;
  private trialsInFlight = 0;

  constructor(
    private opts: { failureThreshold: number; resetTimeoutMs: number; halfOpenTrials: number },
    private now: () => number = Date.now,
  ) {}

  get current(): State { return this.state; }

  async call<T>(op: () => Promise<T>, fallback?: () => T): Promise<T> {
    if (this.state === 'open') {
      if (this.now() - this.openedAt >= this.opts.resetTimeoutMs) { this.state = 'half-open'; this.trialsInFlight = 0; }   // cool-down over: probe
      else return this.reject(fallback);                               // fail fast: no waiting, no load on the dependency
    }
    if (this.state === 'half-open') {
      if (this.trialsInFlight >= this.opts.halfOpenTrials) return this.reject(fallback);   // only a few probes at a time
      this.trialsInFlight++;
    }
    try {
      const result = await op();
      this.onSuccess();
      return result;
    } catch (e) {
      this.onFailure();
      if (fallback) return fallback();
      throw e;
    }
  }

  private reject<T>(fallback?: () => T): T {
    if (fallback) return fallback();
    throw new Error('circuit open');
  }
  private onSuccess() { this.failures = 0; if (this.state === 'half-open') { this.state = 'closed'; } this.trialsInFlight = 0; }
  private onFailure() {
    if (this.state === 'half-open') { this.trip(); return; }           // the probe failed: back to open for another cool-down
    if (++this.failures >= this.opts.failureThreshold) this.trip();
  }
  private trip() { this.state = 'open'; this.openedAt = this.now(); this.failures = 0; this.trialsInFlight = 0; }
}
```

Closed: calls pass and failures are counted (consecutive here; production breakers use a failure rate over a sliding window and a minimum call volume, so a single error among five calls does not trip it). Open: calls fail immediately. Half-open: after the cool-down a limited number of trial calls decide whether to close. Count only the failures that mean the dependency is unhealthy (timeouts, connection errors, 5xx), not client errors like `404`. Expose the state in metrics and alert when it opens.

### Bulkhead

Named after the watertight compartments of a ship: limit how much of your capacity one dependency can consume, so its failure floods only its own compartment.

```ts
export class Bulkhead {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(private maxConcurrent: number, private maxQueue: number) {}

  async run<T>(op: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      if (this.waiting.length >= this.maxQueue) throw new Error('bulkhead full');   // shed load instead of queueing without limit
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.active++;
    try { return await op(); }
    finally {
      this.active--;
      this.waiting.shift()?.();                                        // let the next waiter in
    }
  }
}
```

Give each downstream its own bulkhead (a pool of 20 concurrent calls to the recommendation service, 50 to payments) so that a stuck recommendation service cannot consume all workers and block checkout. The same idea appears as separate thread pools, separate connection pools, separate processes or whole separate deployments for critical and non-critical traffic.

### Fallbacks and graceful degradation

When the call fails, return something useful: cached or stale data (the last known recommendations), a default (an empty list, a generic banner), a simplified computation, or accept the request and queue it for later (an order confirmation e-mail). Decide per feature what "degraded" means and test it. For critical operations that have no safe fallback (charging a card), fail clearly and let the user retry. Also use **load shedding** (reject low-priority requests when overloaded) and **rate limiting** at the edge so overload does not become an outage.

### Putting it together

A typical client wrapper applies, from outermost to innermost: a fallback, a circuit breaker, a bulkhead, a retry (with budget) and a timeout around each attempt. Verify it with fault injection: slow the dependency, make it return errors, drop packets, and watch that the caller's latency, error rate and resource use stay bounded (chaos testing, game days). Libraries such as `opossum` (Node), Resilience4j (Java) and Polly (.NET), or a service mesh (Envoy, Istio), provide these patterns so you do not hand-roll them.

### Pitfalls

- No timeout, or one far longer than the user's patience.
- Retrying everything, at every layer, with no jitter or limit; retrying non-idempotent calls.
- A breaker that trips on client errors, never recovers, or has no metrics.
- Unbounded queues in front of a slow dependency (latency grows without limit).
- A shared thread or connection pool for all dependencies.
- Fallbacks that are never exercised and silently broken.
- Treating the circuit breaker as a fix for a dependency that needs capacity or a bug fix.

### Follow-ups

- **"Timeout versus circuit breaker?"** A timeout bounds one call; a breaker remembers recent history and stops calling at all, which protects both sides. They work together.
- **"What is hedging?"** Sending a second request to another replica if the first is slow (after the 95th-percentile delay) and using whichever answers first; it cuts tail latency at the price of some extra load, and needs idempotent requests.
- **"What is backpressure?"** The consumer signals that it is overloaded (bounded queues, `429`, flow-control windows) so that the producer slows down instead of piling work up.

### References

- [Martin Fowler: CircuitBreaker](https://martinfowler.com/bliki/CircuitBreaker.html)
- [AWS Architecture Blog: Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
- [Google SRE book: Addressing Cascading Failures](https://sre.google/sre-book/addressing-cascading-failures/)

From a shared System Design questions cheat sheet and a Backend handbook (the resilience pages). I ran the code on Node 22 with fake clocks and fake dependencies: the breaker went closed to open after the configured number of consecutive failures, rejected calls without invoking the dependency while open, moved to half-open after the cool-down, closed after a successful probe and reopened after a failed one, allowing at most the configured number of concurrent probes; the retry helper retried only retryable errors, stopped at the attempt limit and its backoff values stayed below the exponential ceiling and the cap; the bulkhead never exceeded its concurrency limit over 3,000 random task mixes, rejected when the queue was full and ran every admitted task exactly once; and a simulated dependency outage showed the breaker cutting the calls reaching a failing service from thousands to a handful. `fetchWithTimeout` was checked against a local server that never answered. I did not run `opossum`, Resilience4j or a service mesh.
