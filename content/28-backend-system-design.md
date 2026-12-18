---
id: backend-system-design
title: High-Level Design: Backend Systems
description: Backend system design from requirements and the data model: Splitwise, URL shortener, news feed, chat and video streaming, plus the building blocks: load balancing, capacity estimation, caching, queues, Kafka, CAP, microservices, sagas, resilience and CDNs.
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

:::nodejs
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
:::

:::java
```java
import java.io.IOException;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

enum Strategy { ROUND_ROBIN, LEAST_CONNECTIONS }

final class Target {
    final int port;
    volatile boolean healthy = true;
    final AtomicInteger active = new AtomicInteger();   // in-flight requests, for least-connections
    Target(int port) { this.port = port; }
}

record Response(int status, String body) {}

/** The network is injected so the policy can be tested: in production this wraps an HTTP client. */
interface Upstream {
    String forward(Target t, String path) throws IOException;
    boolean healthCheck(Target t);
}

final class Balancer {
    private final List<Target> targets;
    private final Strategy strategy;
    private final Upstream upstream;
    private final AtomicInteger rr = new AtomicInteger();

    Balancer(List<Target> targets, Strategy strategy, Upstream upstream) { this.targets = targets; this.strategy = strategy; this.upstream = upstream; }

    Target pick() {
        List<Target> live = targets.stream().filter(t -> t.healthy).toList();
        if (live.isEmpty()) return null;
        if (strategy == Strategy.LEAST_CONNECTIONS) {
            Target best = live.get(0);
            for (Target t : live) if (t.active.get() < best.active.get()) best = t;
            return best;
        }
        return live.get(Math.floorMod(rr.getAndIncrement(), live.size()));
    }

    Response handle(String path) {
        Target t = pick();
        if (t == null) return new Response(503, "no healthy backend");
        t.active.incrementAndGet();
        try {
            return new Response(200, upstream.forward(t, path));
        } catch (IOException e) {
            t.healthy = false;                                   // passive check: a failed request marks the target down
            return new Response(502, "bad gateway");
        } finally {
            t.active.decrementAndGet();
        }
    }

    /** Active check: run this on a timer, so a recovered target comes back without waiting for traffic. */
    void check() { for (Target t : targets) t.healthy = upstream.healthCheck(t); }
}
```
:::

:::go
```go
import (
	"sync"
	"sync/atomic"
)

type Strategy int

const (
	RoundRobin Strategy = iota
	LeastConnections
)

type Target struct {
	Port    int
	healthy atomic.Bool
	Active  atomic.Int32 // in-flight requests, for least-connections
}

func NewTarget(port int) *Target {
	t := &Target{Port: port}
	t.healthy.Store(true)
	return t
}

type Response struct {
	Status int
	Body   string
}

// Upstream is injected so the policy can be tested: in production it wraps an HTTP client.
type Upstream interface {
	Forward(t *Target, path string) (string, error)
	HealthCheck(t *Target) bool
}

type Balancer struct {
	targets  []*Target
	strategy Strategy
	upstream Upstream
	rr       atomic.Uint64
}

func NewBalancer(targets []*Target, s Strategy, up Upstream) *Balancer {
	return &Balancer{targets: targets, strategy: s, upstream: up}
}

func (b *Balancer) Pick() *Target {
	var live []*Target
	for _, t := range b.targets {
		if t.healthy.Load() {
			live = append(live, t)
		}
	}
	if len(live) == 0 {
		return nil
	}
	if b.strategy == LeastConnections {
		best := live[0]
		for _, t := range live {
			if t.Active.Load() < best.Active.Load() {
				best = t
			}
		}
		return best
	}
	return live[(b.rr.Add(1)-1)%uint64(len(live))]
}

func (b *Balancer) Handle(path string) Response {
	t := b.Pick()
	if t == nil {
		return Response{503, "no healthy backend"}
	}
	t.Active.Add(1)
	defer t.Active.Add(-1)
	body, err := b.upstream.Forward(t, path)
	if err != nil {
		t.healthy.Store(false) // passive check: a failed request marks the target down
		return Response{502, "bad gateway"}
	}
	return Response{200, body}
}

// Check is the active check: run it on a timer, so a recovered target comes back without waiting for traffic.
func (b *Balancer) Check() {
	var wg sync.WaitGroup
	for _, t := range b.targets {
		wg.Add(1)
		go func() { defer wg.Done(); t.healthy.Store(b.upstream.HealthCheck(t)) }()
	}
	wg.Wait()
}
```
:::

:::rust
```rust
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

#[derive(Clone, Copy, PartialEq)]
enum Strategy { RoundRobin, LeastConnections }

struct Target {
    port: u16,
    healthy: AtomicBool,
    active: AtomicUsize, // in-flight requests, for least-connections
}

impl Target {
    fn new(port: u16) -> Self { Self { port, healthy: AtomicBool::new(true), active: AtomicUsize::new(0) } }
}

#[derive(Debug, PartialEq)]
struct Response { status: u16, body: String }

/// The network is injected so the policy can be tested: in production this wraps an HTTP client.
trait Upstream {
    fn forward(&self, t: &Target, path: &str) -> Result<String, String>;
    fn health_check(&self, t: &Target) -> bool;
}

struct Balancer<U: Upstream> {
    targets: Vec<Target>,
    strategy: Strategy,
    upstream: U,
    rr: AtomicUsize,
}

impl<U: Upstream> Balancer<U> {
    fn new(targets: Vec<Target>, strategy: Strategy, upstream: U) -> Self {
        Self { targets, strategy, upstream, rr: AtomicUsize::new(0) }
    }

    fn pick(&self) -> Option<&Target> {
        let live: Vec<&Target> = self.targets.iter().filter(|t| t.healthy.load(Ordering::SeqCst)).collect();
        if live.is_empty() {
            return None;
        }
        if self.strategy == Strategy::LeastConnections {
            return live.into_iter().min_by_key(|t| t.active.load(Ordering::SeqCst));
        }
        Some(live[self.rr.fetch_add(1, Ordering::SeqCst) % live.len()])
    }

    fn handle(&self, path: &str) -> Response {
        let Some(t) = self.pick() else { return Response { status: 503, body: "no healthy backend".into() } };
        t.active.fetch_add(1, Ordering::SeqCst);
        let result = self.upstream.forward(t, path);
        t.active.fetch_sub(1, Ordering::SeqCst);
        match result {
            Ok(body) => Response { status: 200, body },
            Err(_) => {
                t.healthy.store(false, Ordering::SeqCst); // passive check: a failed request marks the target down
                Response { status: 502, body: "bad gateway".into() }
            }
        }
    }

    /// Active check: run this on a timer, so a recovered target comes back without waiting for traffic.
    fn check(&self) {
        for t in &self.targets {
            t.healthy.store(self.upstream.health_check(t), Ordering::SeqCst);
        }
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
final class Base62 {
    private static final String ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

    static String encode(long n) {
        if (n < 0) throw new IllegalArgumentException("negative id");
        if (n == 0) return String.valueOf(ALPHABET.charAt(0));
        StringBuilder out = new StringBuilder();
        while (n > 0) { out.append(ALPHABET.charAt((int) (n % 62))); n /= 62; }
        return out.reverse().toString();
    }

    static long decode(String s) {
        long n = 0;
        for (char ch : s.toCharArray()) {
            int d = ALPHABET.indexOf(ch);
            if (d < 0) throw new IllegalArgumentException("invalid character " + ch);
            n = Math.addExact(Math.multiplyExact(n, 62L), d);   // throws instead of silently wrapping
        }
        return n;
    }
}
```
:::

:::go
```go
import (
	"fmt"
	"strings"
)

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"

func EncodeBase62(n uint64) string {
	if n == 0 {
		return string(alphabet[0])
	}
	var out []byte
	for n > 0 {
		out = append(out, alphabet[n%62])
		n /= 62
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return string(out)
}

func DecodeBase62(s string) (uint64, error) {
	var n uint64
	for _, ch := range s {
		d := strings.IndexRune(alphabet, ch)
		if d < 0 {
			return 0, fmt.Errorf("invalid character %q", ch)
		}
		if n > (^uint64(0)-uint64(d))/62 { // would overflow 64 bits
			return 0, fmt.Errorf("%q does not fit in 64 bits", s)
		}
		n = n*62 + uint64(d)
	}
	return n, nil
}
```
:::

:::rust
```rust
const ALPHABET: &[u8; 62] = b"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

fn encode_base62(mut n: u64) -> String {
    if n == 0 {
        return (ALPHABET[0] as char).to_string();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(ALPHABET[(n % 62) as usize]);
        n /= 62;
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

fn decode_base62(s: &str) -> Result<u64, String> {
    let mut n: u64 = 0;
    for ch in s.bytes() {
        let d = ALPHABET.iter().position(|&c| c == ch).ok_or_else(|| format!("invalid character {}", ch as char))?;
        n = n.checked_mul(62).and_then(|v| v.checked_add(d as u64)).ok_or_else(|| format!("{s} does not fit in 64 bits"))?;
    }
    Ok(n)
}
```
:::

Three strategies, and what each costs:

1. **Counter plus base62.** Take the next integer from a counter and encode it. Unique by construction, no lookups, no retries. Problems: the counter becomes a coordination point, and sequential codes are guessable (`a8Zk3Qp`, then `a8Zk3Qq`), so scrapers can enumerate every link; mitigate by scrambling the number with a reversible permutation (a Feistel network or a multiplication by a large odd number modulo the code space) before encoding.
2. **Random code.** Draw 7 random base62 characters and insert with a unique constraint; on a conflict, retry. Not guessable. With 3.5 trillion possible codes and 10 billion stored, one try in 350 collides, so retries are cheap, and the unique index is the real guarantee (a "check then insert" without the constraint races).
3. **Hash of the URL.** Take MD5 or SHA-256 of the long URL, encode, keep the first 7 characters. The same URL always gives the same code (natural deduplication) but truncation means collisions: by the birthday paradox, the chance that some pair of `n` items collides in a space of `N` is about `1 - e^(-n(n-1)/2N)`, so with 7 base62 characters a collision becomes likely around a couple of million links. On a conflict you must append a salt and rehash, which loses the simple determinism.

How to run the counter without a bottleneck: each application server asks a small coordinator (a database sequence, ZooKeeper, or Redis `INCRBY`) for a block of, say, 10,000 ids, then hands them out from memory. A crashed server wastes its unused block, which is irrelevant in a space of trillions, and the coordinator is touched once per 10,000 links.

:::nodejs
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
:::

:::java
```java
import java.util.function.LongUnaryOperator;

final class BlockAllocator {
    private final LongUnaryOperator reserveBlock;   // atomically bumps the shared counter and returns the start of the block
    private final long size;
    private long next = 0, end = 0;

    BlockAllocator(LongUnaryOperator reserveBlock, long size) { this.reserveBlock = reserveBlock; this.size = size; }

    synchronized long nextId() {
        if (next >= end) {                       // block exhausted: reserve another one from the shared counter
            next = reserveBlock.applyAsLong(size);
            end = next + size;
        }
        return next++;
    }
}
```
:::

:::go
```go
import "sync"

type BlockAllocator struct {
	mu           sync.Mutex
	reserveBlock func(size uint64) uint64 // atomically bumps the shared counter and returns the start of the block
	size         uint64
	next, end    uint64
}

func NewBlockAllocator(reserveBlock func(size uint64) uint64, size uint64) *BlockAllocator {
	return &BlockAllocator{reserveBlock: reserveBlock, size: size}
}

func (a *BlockAllocator) NextID() uint64 {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.next >= a.end { // block exhausted: reserve another one from the shared counter
		a.next = a.reserveBlock(a.size)
		a.end = a.next + a.size
	}
	id := a.next
	a.next++
	return id
}
```
:::

:::rust
```rust
use std::sync::Mutex;

struct BlockAllocator<F: Fn(u64) -> u64> {
    reserve_block: F, // atomically bumps the shared counter and returns the start of the block
    size: u64,
    range: Mutex<(u64, u64)>, // (next, end)
}

impl<F: Fn(u64) -> u64> BlockAllocator<F> {
    fn new(reserve_block: F, size: u64) -> Self {
        Self { reserve_block, size, range: Mutex::new((0, 0)) }
    }

    fn next_id(&self) -> u64 {
        let mut r = self.range.lock().unwrap();
        if r.0 >= r.1 {
            // block exhausted: reserve another one from the shared counter
            r.0 = (self.reserve_block)(self.size);
            r.1 = r.0 + self.size;
        }
        let id = r.0;
        r.0 += 1;
        id
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
record Assumptions(double dau, double viewsPerUser, double uploadsPerUser,
                   double photoBytes, double derivedBytes, double retentionYears,
                   double replicas, double peakFactor, double perServerQps, double hotFraction) {}

record Estimate(double readQps, double writeQps, double peakReadQps, double bytesPerDay, double storageBytes,
                double egressBitsPerSec, double cacheBytes, long servers) {}

final class Capacity {
    private static final double SECONDS_PER_DAY = 86_400;

    static Estimate estimate(Assumptions a) {
        double readQps = a.dau() * a.viewsPerUser() / SECONDS_PER_DAY;
        double writeQps = a.dau() * a.uploadsPerUser() / SECONDS_PER_DAY;
        double peakReadQps = readQps * a.peakFactor();
        double bytesPerDay = a.dau() * a.uploadsPerUser() * (a.photoBytes() + a.derivedBytes());
        double storageBytes = bytesPerDay * 365 * a.retentionYears() * a.replicas();
        double egressBitsPerSec = peakReadQps * a.derivedBytes() * 8;                      // a view usually serves the smaller derived image
        double cacheBytes = a.dau() * a.viewsPerUser() * a.derivedBytes() * a.hotFraction(); // the hot slice of one day of views
        long servers = (long) Math.ceil(peakReadQps / a.perServerQps());
        return new Estimate(readQps, writeQps, peakReadQps, bytesPerDay, storageBytes, egressBitsPerSec, cacheBytes, servers);
    }
}
```
:::

:::go
```go
import "math"

type Assumptions struct {
	DAU, ViewsPerUser, UploadsPerUser float64
	PhotoBytes, DerivedBytes          float64
	RetentionYears, Replicas          float64
	PeakFactor, PerServerQPS          float64
	HotFraction                       float64
}

type Estimate struct {
	ReadQPS, WriteQPS, PeakReadQPS, BytesPerDay float64
	StorageBytes, EgressBitsPerSec, CacheBytes  float64
	Servers                                     int
}

const secondsPerDay = 86_400

func Estimates(a Assumptions) Estimate {
	readQPS := a.DAU * a.ViewsPerUser / secondsPerDay
	writeQPS := a.DAU * a.UploadsPerUser / secondsPerDay
	peakReadQPS := readQPS * a.PeakFactor
	bytesPerDay := a.DAU * a.UploadsPerUser * (a.PhotoBytes + a.DerivedBytes)
	return Estimate{
		ReadQPS: readQPS, WriteQPS: writeQPS, PeakReadQPS: peakReadQPS, BytesPerDay: bytesPerDay,
		StorageBytes:     bytesPerDay * 365 * a.RetentionYears * a.Replicas,
		EgressBitsPerSec: peakReadQPS * a.DerivedBytes * 8,                      // a view usually serves the smaller derived image
		CacheBytes:       a.DAU * a.ViewsPerUser * a.DerivedBytes * a.HotFraction, // the hot slice of one day of views
		Servers:          int(math.Ceil(peakReadQPS / a.PerServerQPS)),
	}
}
```
:::

:::rust
```rust
const SECONDS_PER_DAY: f64 = 86_400.0;

struct Assumptions {
    dau: f64, views_per_user: f64, uploads_per_user: f64,
    photo_bytes: f64, derived_bytes: f64, retention_years: f64,
    replicas: f64, peak_factor: f64, per_server_qps: f64, hot_fraction: f64,
}

#[derive(Debug)]
struct Estimate {
    read_qps: f64, write_qps: f64, peak_read_qps: f64, bytes_per_day: f64,
    storage_bytes: f64, egress_bits_per_sec: f64, cache_bytes: f64, servers: u64,
}

fn estimate(a: &Assumptions) -> Estimate {
    let read_qps = a.dau * a.views_per_user / SECONDS_PER_DAY;
    let write_qps = a.dau * a.uploads_per_user / SECONDS_PER_DAY;
    let peak_read_qps = read_qps * a.peak_factor;
    let bytes_per_day = a.dau * a.uploads_per_user * (a.photo_bytes + a.derived_bytes);
    Estimate {
        read_qps, write_qps, peak_read_qps, bytes_per_day,
        storage_bytes: bytes_per_day * 365.0 * a.retention_years * a.replicas,
        egress_bits_per_sec: peak_read_qps * a.derived_bytes * 8.0,               // a view usually serves the smaller derived image
        cache_bytes: a.dau * a.views_per_user * a.derived_bytes * a.hot_fraction, // the hot slice of one day of views
        servers: (peak_read_qps / a.per_server_qps).ceil() as u64,
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
record ScalerState(int instances, long lastScaleOutAt, long lastScaleInAt) {}

record ScalerConfig(double target, int min, int max, long scaleOutCooldownMs, long scaleInCooldownMs, double tolerance) {}

final class Autoscaler {
    static int desiredInstances(int current, double observed, double target, int min, int max) {
        int raw = (int) Math.ceil(current * (observed / target));   // proportional control: the ceiling avoids undershooting
        return Math.min(max, Math.max(min, raw));
    }

    // One decision per evaluation period, with asymmetric cooldowns: scale out quickly, scale in slowly.
    static ScalerState step(ScalerState s, long now, double observedPerInstanceLoad, ScalerConfig cfg) {
        double ratio = observedPerInstanceLoad / cfg.target();
        if (Math.abs(1 - ratio) <= cfg.tolerance()) return s;       // within the dead band: do nothing (prevents flapping)
        int desired = desiredInstances(s.instances(), observedPerInstanceLoad, cfg.target(), cfg.min(), cfg.max());
        if (desired > s.instances() && now - s.lastScaleOutAt() >= cfg.scaleOutCooldownMs())
            return new ScalerState(desired, now, s.lastScaleInAt());
        if (desired < s.instances() && now - s.lastScaleInAt() >= cfg.scaleInCooldownMs() && now - s.lastScaleOutAt() >= cfg.scaleInCooldownMs())
            return new ScalerState(desired, s.lastScaleOutAt(), now);
        return s;
    }
}
```
:::

:::go
```go
import "math"

type ScalerState struct {
	Instances      int
	LastScaleOutAt int64
	LastScaleInAt  int64
}

type ScalerConfig struct {
	Target                               float64
	Min, Max                             int
	ScaleOutCooldownMs, ScaleInCooldownMs int64
	Tolerance                            float64
}

func DesiredInstances(current int, observed, target float64, min, max int) int {
	raw := int(math.Ceil(float64(current) * (observed / target))) // proportional control: the ceiling avoids undershooting
	return int(math.Min(float64(max), math.Max(float64(min), float64(raw))))
}

// Step makes one decision per evaluation period, with asymmetric cooldowns: scale out quickly, scale in slowly.
func Step(s ScalerState, now int64, observedPerInstanceLoad float64, cfg ScalerConfig) ScalerState {
	ratio := observedPerInstanceLoad / cfg.Target
	if math.Abs(1-ratio) <= cfg.Tolerance { // within the dead band: do nothing (prevents flapping)
		return s
	}
	desired := DesiredInstances(s.Instances, observedPerInstanceLoad, cfg.Target, cfg.Min, cfg.Max)
	if desired > s.Instances && now-s.LastScaleOutAt >= cfg.ScaleOutCooldownMs {
		s.Instances, s.LastScaleOutAt = desired, now
		return s
	}
	if desired < s.Instances && now-s.LastScaleInAt >= cfg.ScaleInCooldownMs && now-s.LastScaleOutAt >= cfg.ScaleInCooldownMs {
		s.Instances, s.LastScaleInAt = desired, now
		return s
	}
	return s
}
```
:::

:::rust
```rust
#[derive(Clone, Copy, Debug, PartialEq)]
struct ScalerState { instances: u32, last_scale_out_at: i64, last_scale_in_at: i64 }

struct ScalerConfig { target: f64, min: u32, max: u32, scale_out_cooldown_ms: i64, scale_in_cooldown_ms: i64, tolerance: f64 }

fn desired_instances(current: u32, observed: f64, target: f64, min: u32, max: u32) -> u32 {
    let raw = (current as f64 * (observed / target)).ceil() as u32; // proportional control: the ceiling avoids undershooting
    raw.max(min).min(max)
}

// One decision per evaluation period, with asymmetric cooldowns: scale out quickly, scale in slowly.
fn step(s: ScalerState, now: i64, observed_per_instance_load: f64, cfg: &ScalerConfig) -> ScalerState {
    let ratio = observed_per_instance_load / cfg.target;
    if (1.0 - ratio).abs() <= cfg.tolerance {
        return s; // within the dead band: do nothing (prevents flapping)
    }
    let desired = desired_instances(s.instances, observed_per_instance_load, cfg.target, cfg.min, cfg.max);
    if desired > s.instances && now - s.last_scale_out_at >= cfg.scale_out_cooldown_ms {
        return ScalerState { instances: desired, last_scale_out_at: now, ..s };
    }
    if desired < s.instances && now - s.last_scale_in_at >= cfg.scale_in_cooldown_ms && now - s.last_scale_out_at >= cfg.scale_in_cooldown_ms {
        return ScalerState { instances: desired, last_scale_in_at: now, ..s };
    }
    s
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.*;
import java.util.stream.*;

record Post(long id, int authorId, long at) {}

record Cursor(long at, long id) {}

/** Not thread-safe on purpose: in production each user's timeline is a row in Redis or a wide-column store. */
final class FeedService {
    private static final Comparator<Post> NEWEST_FIRST = Comparator.comparingLong(Post::at).thenComparingLong(Post::id).reversed();

    private final List<Post> posts = new ArrayList<>();                        // stands in for the posts store
    private final Map<Integer, Set<Integer>> followers = new HashMap<>();      // author -> followers
    private final Map<Integer, Set<Integer>> following = new HashMap<>();      // user -> followed authors
    private final Map<Integer, List<Post>> timelines = new HashMap<>();        // pushed timelines (newest first), capped
    private final Map<Integer, List<Post>> byAuthor = new HashMap<>();         // per-author recent posts (newest first)
    private final int celebrityThreshold, timelineCap;
    int pushWrites = 0;                                                        // counts timeline writes, to see the write amplification

    FeedService(int celebrityThreshold, int timelineCap) { this.celebrityThreshold = celebrityThreshold; this.timelineCap = timelineCap; }

    void follow(int user, int author) {
        followers.computeIfAbsent(author, k -> new HashSet<>()).add(user);
        following.computeIfAbsent(user, k -> new HashSet<>()).add(author);
        if (!isCelebrity(author)) {                                            // backfill: the new follower should see the author's recent posts now
            List<Post> mine = timelines.computeIfAbsent(user, k -> new ArrayList<>());
            Set<Long> seen = mine.stream().map(Post::id).collect(Collectors.toSet());
            for (Post p : byAuthor.getOrDefault(author, List.of())) if (!seen.contains(p.id())) mine.add(p);
            mine.sort(NEWEST_FIRST);
            trim(mine);
        }
    }

    boolean isCelebrity(int author) { return followers.getOrDefault(author, Set.of()).size() >= celebrityThreshold; }

    void publish(Post post) {
        posts.add(post);
        List<Post> own = byAuthor.computeIfAbsent(post.authorId(), k -> new ArrayList<>());
        own.add(0, post);
        trim(own);
        if (isCelebrity(post.authorId())) return;                              // celebrities are merged at read time: no fan-out
        for (int f : followers.getOrDefault(post.authorId(), Set.of())) {      // normal authors: push to every follower's timeline
            List<Post> tl = timelines.computeIfAbsent(f, k -> new ArrayList<>());
            tl.add(0, post);
            trim(tl);
            pushWrites++;
        }
    }

    // Newest first. Cursor = the (at, id) of the last item already shown.
    List<Post> feed(int user, int limit, Cursor cursor) {
        Map<Long, Post> unique = new HashMap<>();                              // an author who became a celebrity may appear in both lists
        for (Post p : timelines.getOrDefault(user, List.of())) unique.put(p.id(), p);
        for (int a : following.getOrDefault(user, Set.of()))
            if (isCelebrity(a)) for (Post p : byAuthor.getOrDefault(a, List.of())) unique.put(p.id(), p);
        return unique.values().stream().sorted(NEWEST_FIRST)
            .filter(p -> cursor == null || p.at() < cursor.at() || (p.at() == cursor.at() && p.id() < cursor.id()))
            .limit(limit).collect(Collectors.toList());
    }

    int storedPosts() { return posts.size(); }

    private void trim(List<Post> list) { while (list.size() > timelineCap) list.remove(list.size() - 1); }
}
```
:::

:::go
```go
import "sort"

type Post struct {
	ID       int64
	AuthorID int
	At       int64
}

type Cursor struct{ At, ID int64 }

type set map[int]struct{}

// FeedService is not thread-safe on purpose: in production each user's timeline is a row in Redis or a wide-column store.
type FeedService struct {
	celebrityThreshold, timelineCap int
	posts                           []Post         // stands in for the posts store
	followers                       map[int]set    // author -> followers
	following                       map[int]set    // user -> followed authors
	timelines                       map[int][]Post // pushed timelines (newest first), capped
	byAuthor                        map[int][]Post // per-author recent posts (newest first)
	PushWrites                      int            // counts timeline writes, to see the write amplification
}

func NewFeedService(celebrityThreshold, timelineCap int) *FeedService {
	return &FeedService{celebrityThreshold: celebrityThreshold, timelineCap: timelineCap,
		followers: map[int]set{}, following: map[int]set{}, timelines: map[int][]Post{}, byAuthor: map[int][]Post{}}
}

func newestFirst(ps []Post) {
	sort.Slice(ps, func(i, j int) bool { return ps[i].At > ps[j].At || (ps[i].At == ps[j].At && ps[i].ID > ps[j].ID) })
}

func (s *FeedService) capped(ps []Post) []Post {
	if len(ps) > s.timelineCap {
		return ps[:s.timelineCap]
	}
	return ps
}

func (s *FeedService) Follow(user, author int) {
	if s.followers[author] == nil {
		s.followers[author] = set{}
	}
	if s.following[user] == nil {
		s.following[user] = set{}
	}
	s.followers[author][user] = struct{}{}
	s.following[user][author] = struct{}{}
	if !s.IsCelebrity(author) { // backfill: the new follower should see the author's recent posts now
		mine := s.timelines[user]
		seen := map[int64]bool{}
		for _, p := range mine {
			seen[p.ID] = true
		}
		for _, p := range s.byAuthor[author] {
			if !seen[p.ID] {
				mine = append(mine, p)
			}
		}
		newestFirst(mine)
		s.timelines[user] = s.capped(mine)
	}
}

func (s *FeedService) IsCelebrity(author int) bool { return len(s.followers[author]) >= s.celebrityThreshold }

func (s *FeedService) Publish(post Post) {
	s.posts = append(s.posts, post)
	s.byAuthor[post.AuthorID] = s.capped(append([]Post{post}, s.byAuthor[post.AuthorID]...))
	if s.IsCelebrity(post.AuthorID) { // celebrities are merged at read time: no fan-out
		return
	}
	for f := range s.followers[post.AuthorID] { // normal authors: push to every follower's timeline
		s.timelines[f] = s.capped(append([]Post{post}, s.timelines[f]...))
		s.PushWrites++
	}
}

// Feed returns newest first. Cursor = the (at, id) of the last item already shown; nil means the first page.
func (s *FeedService) Feed(user, limit int, cursor *Cursor) []Post {
	unique := map[int64]Post{} // an author who became a celebrity may appear in both lists
	for _, p := range s.timelines[user] {
		unique[p.ID] = p
	}
	for a := range s.following[user] {
		if s.IsCelebrity(a) {
			for _, p := range s.byAuthor[a] {
				unique[p.ID] = p
			}
		}
	}
	merged := make([]Post, 0, len(unique))
	for _, p := range unique {
		merged = append(merged, p)
	}
	newestFirst(merged)
	var page []Post
	for _, p := range merged {
		if cursor != nil && !(p.At < cursor.At || (p.At == cursor.At && p.ID < cursor.ID)) {
			continue
		}
		if len(page) == limit {
			break
		}
		page = append(page, p)
	}
	return page
}

func (s *FeedService) StoredPosts() int { return len(s.posts) }
```
:::

:::rust
```rust
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, PartialEq)]
struct Post { id: u64, author_id: u32, at: u64 }

#[derive(Clone, Copy)]
struct Cursor { at: u64, id: u64 }

fn newest_first(ps: &mut [Post]) {
    ps.sort_by(|x, y| (y.at, y.id).cmp(&(x.at, x.id)));
}

/// Not thread-safe on purpose: in production each user's timeline is a row in Redis or a wide-column store.
struct FeedService {
    posts: Vec<Post>,                          // stands in for the posts store
    followers: HashMap<u32, HashSet<u32>>,     // author -> followers
    following: HashMap<u32, HashSet<u32>>,     // user -> followed authors
    timelines: HashMap<u32, Vec<Post>>,        // pushed timelines (newest first), capped
    by_author: HashMap<u32, Vec<Post>>,        // per-author recent posts (newest first)
    celebrity_threshold: usize,
    timeline_cap: usize,
    push_writes: usize,                        // counts timeline writes, to see the write amplification
}

impl FeedService {
    fn new(celebrity_threshold: usize, timeline_cap: usize) -> Self {
        Self { posts: vec![], followers: HashMap::new(), following: HashMap::new(), timelines: HashMap::new(),
               by_author: HashMap::new(), celebrity_threshold, timeline_cap, push_writes: 0 }
    }

    fn follow(&mut self, user: u32, author: u32) {
        self.followers.entry(author).or_default().insert(user);
        self.following.entry(user).or_default().insert(author);
        if !self.is_celebrity(author) {        // backfill: the new follower should see the author's recent posts now
            let cap = self.timeline_cap;
            let mine = self.timelines.entry(user).or_default();
            let seen: HashSet<u64> = mine.iter().map(|p| p.id).collect();
            if let Some(recent) = self.by_author.get(&author) {
                mine.extend(recent.iter().filter(|p| !seen.contains(&p.id)));
            }
            newest_first(mine);
            mine.truncate(cap);
        }
    }

    fn is_celebrity(&self, author: u32) -> bool {
        self.followers.get(&author).map_or(0, |f| f.len()) >= self.celebrity_threshold
    }

    fn publish(&mut self, post: Post) {
        self.posts.push(post);
        let cap = self.timeline_cap;
        let own = self.by_author.entry(post.author_id).or_default();
        own.insert(0, post);
        own.truncate(cap);
        if self.is_celebrity(post.author_id) {
            return;                            // celebrities are merged at read time: no fan-out
        }
        if let Some(fans) = self.followers.get(&post.author_id) {
            for f in fans {                    // normal authors: push to every follower's timeline
                let tl = self.timelines.entry(*f).or_default();
                tl.insert(0, post);
                tl.truncate(cap);
                self.push_writes += 1;
            }
        }
    }

    // Newest first. Cursor = the (at, id) of the last item already shown.
    fn feed(&self, user: u32, limit: usize, cursor: Option<Cursor>) -> Vec<Post> {
        let mut unique: HashMap<u64, Post> = HashMap::new(); // an author who became a celebrity may appear in both lists
        for p in self.timelines.get(&user).into_iter().flatten() {
            unique.insert(p.id, *p);
        }
        for a in self.following.get(&user).into_iter().flatten().filter(|a| self.is_celebrity(**a)) {
            for p in self.by_author.get(a).into_iter().flatten() {
                unique.insert(p.id, *p);
            }
        }
        let mut merged: Vec<Post> = unique.into_values().collect();
        newest_first(&mut merged);
        merged.into_iter()
            .filter(|p| cursor.map_or(true, |c| p.at < c.at || (p.at == c.at && p.id < c.id)))
            .take(limit).collect()
    }

    fn stored_posts(&self) -> usize { self.posts.len() }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.*;

record Message(String chatId, long seq, String senderId, String clientMsgId, String body) {}

record Appended(long seq, boolean duplicate) {}

final class ChatStore {
    private final Map<String, List<Message>> bySeq = new HashMap<>();   // chatId -> messages in seq order
    private final Map<String, Long> dedupe = new HashMap<>();           // "chat|sender|clientMsgId" -> seq

    // Idempotent append: the same clientMsgId always returns the same seq and never stores a second copy.
    synchronized Appended append(String chatId, String senderId, String clientMsgId, String body) {
        String key = chatId + "|" + senderId + "|" + clientMsgId;
        Long existing = dedupe.get(key);
        if (existing != null) return new Appended(existing, true);
        List<Message> list = bySeq.computeIfAbsent(chatId, k -> new ArrayList<>());
        long seq = list.size() + 1;                                     // in a real store: an atomic increment owned by the chat's partition
        list.add(new Message(chatId, seq, senderId, clientMsgId, body));
        dedupe.put(key, seq);
        return new Appended(seq, false);
    }

    // "Send me everything after what I have", used by reconnect and by new devices.
    synchronized List<Message> since(String chatId, long afterSeq, int limit) {
        List<Message> list = bySeq.getOrDefault(chatId, List.of());
        int from = (int) Math.min(afterSeq, list.size());               // seq is 1-based, so index == seq - 1
        return List.copyOf(list.subList(from, Math.min(list.size(), from + limit)));
    }
}

record Gap(long from, long to) {}

// What the client does with an incoming message: store it, ignore repeats, and report gaps to repair.
final class ClientInbox {
    private final Map<Long, Message> have = new HashMap<>();
    long lastContiguous = 0;

    Optional<Gap> receive(Message m) {
        have.put(m.seq(), m);
        while (have.containsKey(lastContiguous + 1)) lastContiguous++;
        long highest = Collections.max(have.keySet());
        return highest > lastContiguous ? Optional.of(new Gap(lastContiguous + 1, highest - 1)) : Optional.empty();
    }
}
```
:::

:::go
```go
import (
	"fmt"
	"sync"
)

type Message struct {
	ChatID      string
	Seq         int
	SenderID    string
	ClientMsgID string
	Body        string
}

type ChatStore struct {
	mu     sync.Mutex
	bySeq  map[string][]Message // chatID -> messages in seq order
	dedupe map[string]int       // "chat|sender|clientMsgID" -> seq
}

func NewChatStore() *ChatStore {
	return &ChatStore{bySeq: map[string][]Message{}, dedupe: map[string]int{}}
}

// Append is idempotent: the same clientMsgID always returns the same seq and never stores a second copy.
func (s *ChatStore) Append(chatID, senderID, clientMsgID, body string) (seq int, duplicate bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := fmt.Sprintf("%s|%s|%s", chatID, senderID, clientMsgID)
	if existing, ok := s.dedupe[key]; ok {
		return existing, true
	}
	seq = len(s.bySeq[chatID]) + 1 // in a real store: an atomic increment owned by the chat's partition
	s.bySeq[chatID] = append(s.bySeq[chatID], Message{chatID, seq, senderID, clientMsgID, body})
	s.dedupe[key] = seq
	return seq, false
}

// Since answers "send me everything after what I have", used by reconnect and by new devices.
func (s *ChatStore) Since(chatID string, afterSeq, limit int) []Message {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := s.bySeq[chatID]
	if afterSeq > len(list) { // seq is 1-based, so index == seq - 1
		afterSeq = len(list)
	}
	end := min(len(list), afterSeq+limit)
	return append([]Message(nil), list[afterSeq:end]...)
}

type Gap struct{ From, To int }

// ClientInbox is what the client does with an incoming message: store it, ignore repeats, and report gaps to repair.
type ClientInbox struct {
	have           map[int]Message
	LastContiguous int
}

func NewClientInbox() *ClientInbox { return &ClientInbox{have: map[int]Message{}} }

func (c *ClientInbox) Receive(m Message) *Gap {
	c.have[m.Seq] = m
	for {
		if _, ok := c.have[c.LastContiguous+1]; !ok {
			break
		}
		c.LastContiguous++
	}
	highest := 0
	for seq := range c.have {
		highest = max(highest, seq)
	}
	if highest > c.LastContiguous {
		return &Gap{c.LastContiguous + 1, highest - 1}
	}
	return nil
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Clone, Debug, PartialEq)]
struct Message { chat_id: String, seq: u64, sender_id: String, client_msg_id: String, body: String }

#[derive(Default)]
struct StoreInner {
    by_seq: HashMap<String, Vec<Message>>,   // chat_id -> messages in seq order
    dedupe: HashMap<String, u64>,            // "chat|sender|client_msg_id" -> seq
}

#[derive(Default)]
struct ChatStore { inner: Mutex<StoreInner> }

impl ChatStore {
    // Idempotent append: the same client_msg_id always returns the same seq and never stores a second copy.
    fn append(&self, chat_id: &str, sender_id: &str, client_msg_id: &str, body: &str) -> (u64, bool) {
        let mut s = self.inner.lock().unwrap();
        let key = format!("{chat_id}|{sender_id}|{client_msg_id}");
        if let Some(&existing) = s.dedupe.get(&key) {
            return (existing, true);
        }
        let list = s.by_seq.entry(chat_id.to_string()).or_default();
        let seq = list.len() as u64 + 1; // in a real store: an atomic increment owned by the chat's partition
        list.push(Message { chat_id: chat_id.into(), seq, sender_id: sender_id.into(), client_msg_id: client_msg_id.into(), body: body.into() });
        s.dedupe.insert(key, seq);
        (seq, false)
    }

    // "Send me everything after what I have", used by reconnect and by new devices.
    fn since(&self, chat_id: &str, after_seq: usize, limit: usize) -> Vec<Message> {
        let s = self.inner.lock().unwrap();
        let list = s.by_seq.get(chat_id).map(Vec::as_slice).unwrap_or(&[]);
        let from = after_seq.min(list.len()); // seq is 1-based, so index == seq - 1
        list[from..list.len().min(from + limit)].to_vec()
    }
}

#[derive(Debug, PartialEq)]
struct Gap { from: u64, to: u64 }

// What the client does with an incoming message: store it, ignore repeats, and report gaps to repair.
#[derive(Default)]
struct ClientInbox {
    have: HashMap<u64, Message>,
    last_contiguous: u64,
}

impl ClientInbox {
    fn receive(&mut self, m: Message) -> Option<Gap> {
        self.have.insert(m.seq, m);
        while self.have.contains_key(&(self.last_contiguous + 1)) {
            self.last_contiguous += 1;
        }
        let highest = *self.have.keys().max().unwrap();
        (highest > self.last_contiguous).then(|| Gap { from: self.last_contiguous + 1, to: highest - 1 })
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.List;

record Rendition(String name, int kbps) {}

final class Abr {
    static final List<Rendition> LADDER = List.of(
        new Rendition("240p", 300), new Rendition("480p", 1000), new Rendition("720p", 3000), new Rendition("1080p", 5000));

    // A simple, widely used hybrid: smoothed throughput, a safety margin, and buffer-based guards.
    static Rendition pickRendition(double throughputKbps, double bufferSeconds, Rendition current) {
        double safe = throughputKbps * 0.8;                                      // leave 20% headroom for variance
        if (bufferSeconds < 5) return LADDER.get(0);                             // about to stall: drop to the lowest quality immediately
        Rendition best = LADDER.get(0);
        for (Rendition r : LADDER) if (r.kbps() <= safe) best = r;
        if (best.kbps() > current.kbps() && bufferSeconds < 15) return current;  // only switch up when the buffer is comfortable
        return best;
    }

    static double ewma(Double previous, double sample, double alpha) {
        return previous == null ? sample : alpha * sample + (1 - alpha) * previous;   // smooth the noisy per-segment throughput
    }
}
```
:::

:::go
```go
type Rendition struct {
	Name string
	Kbps int
}

var Ladder = []Rendition{{"240p", 300}, {"480p", 1000}, {"720p", 3000}, {"1080p", 5000}}

// PickRendition is a simple, widely used hybrid: smoothed throughput, a safety margin, and buffer-based guards.
func PickRendition(throughputKbps, bufferSeconds float64, current Rendition) Rendition {
	safe := throughputKbps * 0.8 // leave 20% headroom for variance
	if bufferSeconds < 5 {
		return Ladder[0] // about to stall: drop to the lowest quality immediately
	}
	best := Ladder[0]
	for _, r := range Ladder {
		if float64(r.Kbps) <= safe {
			best = r
		}
	}
	if best.Kbps > current.Kbps && bufferSeconds < 15 { // only switch up when the buffer is comfortable
		return current
	}
	return best
}

// EWMA smooths the noisy per-segment throughput; pass nil for the first sample.
func EWMA(previous *float64, sample, alpha float64) float64 {
	if previous == nil {
		return sample
	}
	return alpha*sample + (1-alpha)*(*previous)
}
```
:::

:::rust
```rust
#[derive(Clone, Copy, Debug, PartialEq)]
struct Rendition { name: &'static str, kbps: u32 }

const LADDER: [Rendition; 4] = [
    Rendition { name: "240p", kbps: 300 }, Rendition { name: "480p", kbps: 1000 },
    Rendition { name: "720p", kbps: 3000 }, Rendition { name: "1080p", kbps: 5000 },
];

// A simple, widely used hybrid: smoothed throughput, a safety margin, and buffer-based guards.
fn pick_rendition(throughput_kbps: f64, buffer_seconds: f64, current: Rendition) -> Rendition {
    let safe = throughput_kbps * 0.8;                                         // leave 20% headroom for variance
    if buffer_seconds < 5.0 {
        return LADDER[0];                                                     // about to stall: drop to the lowest quality immediately
    }
    let best = LADDER.iter().rev().find(|r| f64::from(r.kbps) <= safe).copied().unwrap_or(LADDER[0]);
    if best.kbps > current.kbps && buffer_seconds < 15.0 {
        return current;                                                       // only switch up when the buffer is comfortable
    }
    best
}

fn ewma(previous: Option<f64>, sample: f64, alpha: f64) -> f64 {
    previous.map_or(sample, |p| alpha * sample + (1.0 - alpha) * p)           // smooth the noisy per-segment throughput
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.Map;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.LongSupplier;

record Entry(String body, long storedAt, long ttlMs, long staleWhileRevalidateMs) {}

record OriginResponse(String body, long ttlMs, long swrMs) {}

interface Origin { OriginResponse fetch(String key) throws Exception; }

final class EdgeCache {
    private final Map<String, Entry> store = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<String>> inflight = new ConcurrentHashMap<>();
    final AtomicInteger hits = new AtomicInteger(), misses = new AtomicInteger(), originFetches = new AtomicInteger();
    private final Origin origin;
    private final LongSupplier now;

    EdgeCache(Origin origin, LongSupplier now) { this.origin = origin; this.now = now; }

    String get(String key) throws Exception {
        Entry e = store.get(key);
        long age = e == null ? Long.MAX_VALUE : now.getAsLong() - e.storedAt();
        if (e != null && age < e.ttlMs()) { hits.incrementAndGet(); return e.body(); }                                      // fresh hit
        if (e != null && age < e.ttlMs() + e.staleWhileRevalidateMs()) { hits.incrementAndGet(); fetch(key); return e.body(); } // stale: serve now, refresh in the background
        misses.incrementAndGet();
        try { return fetch(key).get(); }                                                                                   // miss: go to the origin (collapsed)
        catch (ExecutionException ex) { throw (Exception) ex.getCause(); }
    }

    private CompletableFuture<String> fetch(String key) {
        CompletableFuture<String> mine = new CompletableFuture<>();
        CompletableFuture<String> existing = inflight.putIfAbsent(key, mine);
        if (existing != null) return existing;                                                                             // request collapsing: join the fetch in progress
        originFetches.incrementAndGet();
        CompletableFuture.runAsync(() -> {
            try {
                OriginResponse r = origin.fetch(key);
                store.put(key, new Entry(r.body(), now.getAsLong(), r.ttlMs(), r.swrMs()));
                inflight.remove(key);
                mine.complete(r.body());
            } catch (Exception ex) {
                inflight.remove(key);
                mine.completeExceptionally(ex);
            }
        });
        return mine;
    }

    void purge(String key) { store.remove(key); }
}
```
:::

:::go
```go
import (
	"sync"
	"sync/atomic"
)

type entry struct {
	body                   string
	storedAt, ttl, staleMs int64
}

type OriginResponse struct {
	Body       string
	TTLMs, SWR int64
}

type call struct {
	done chan struct{}
	body string
	err  error
}

type EdgeCache struct {
	mu                            sync.Mutex
	store                         map[string]entry
	inflight                      map[string]*call
	origin                        func(key string) (OriginResponse, error)
	now                           func() int64
	Hits, Misses, OriginFetches   atomic.Int64
}

func NewEdgeCache(origin func(string) (OriginResponse, error), now func() int64) *EdgeCache {
	return &EdgeCache{store: map[string]entry{}, inflight: map[string]*call{}, origin: origin, now: now}
}

func (c *EdgeCache) Get(key string) (string, error) {
	c.mu.Lock()
	e, ok := c.store[key]
	age := c.now() - e.storedAt
	c.mu.Unlock()
	if ok && age < e.ttl { // fresh hit
		c.Hits.Add(1)
		return e.body, nil
	}
	if ok && age < e.ttl+e.staleMs { // stale: serve now, refresh in the background
		c.Hits.Add(1)
		go c.fetch(key)
		return e.body, nil
	}
	c.Misses.Add(1)
	return c.fetch(key) // miss: go to the origin (collapsed)
}

func (c *EdgeCache) fetch(key string) (string, error) {
	c.mu.Lock()
	if existing, ok := c.inflight[key]; ok { // request collapsing: join the fetch in progress
		c.mu.Unlock()
		<-existing.done
		return existing.body, existing.err
	}
	cl := &call{done: make(chan struct{})}
	c.inflight[key] = cl
	c.mu.Unlock()

	c.OriginFetches.Add(1)
	r, err := c.origin(key)

	c.mu.Lock()
	if err == nil {
		c.store[key] = entry{r.Body, c.now(), r.TTLMs, r.SWR}
	}
	delete(c.inflight, key)
	c.mu.Unlock()
	cl.body, cl.err = r.Body, err
	close(cl.done)
	return cl.body, cl.err
}

func (c *EdgeCache) Purge(key string) {
	c.mu.Lock()
	delete(c.store, key)
	c.mu.Unlock()
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;

#[derive(Clone)]
struct Entry { body: String, stored_at: u64, ttl_ms: u64, stale_while_revalidate_ms: u64 }

struct OriginResponse { body: String, ttl_ms: u64, swr_ms: u64 }

type FlightResult = Result<String, String>;

struct Flight { result: Mutex<Option<FlightResult>>, ready: Condvar }

struct EdgeCache {
    store: Mutex<HashMap<String, Entry>>,
    inflight: Mutex<HashMap<String, Arc<Flight>>>,
    origin: Box<dyn Fn(&str) -> Result<OriginResponse, String> + Send + Sync>,
    now: Box<dyn Fn() -> u64 + Send + Sync>,
    hits: AtomicUsize,
    misses: AtomicUsize,
    origin_fetches: AtomicUsize,
}

impl EdgeCache {
    fn new(origin: impl Fn(&str) -> Result<OriginResponse, String> + Send + Sync + 'static, now: impl Fn() -> u64 + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Self { store: Mutex::new(HashMap::new()), inflight: Mutex::new(HashMap::new()), origin: Box::new(origin), now: Box::new(now),
                        hits: AtomicUsize::new(0), misses: AtomicUsize::new(0), origin_fetches: AtomicUsize::new(0) })
    }

    fn get(self: &Arc<Self>, key: &str) -> FlightResult {
        let entry = self.store.lock().unwrap().get(key).cloned();
        if let Some(e) = entry {
            let age = (self.now)() - e.stored_at;
            if age < e.ttl_ms {                                                       // fresh hit
                self.hits.fetch_add(1, Ordering::SeqCst);
                return Ok(e.body);
            }
            if age < e.ttl_ms + e.stale_while_revalidate_ms {                         // stale: serve now, refresh in the background
                self.hits.fetch_add(1, Ordering::SeqCst);
                let (me, k) = (Arc::clone(self), key.to_string());
                thread::spawn(move || { let _ = me.fetch(&k); });
                return Ok(e.body);
            }
        }
        self.misses.fetch_add(1, Ordering::SeqCst);
        self.fetch(key)                                                               // miss: go to the origin (collapsed)
    }

    fn fetch(&self, key: &str) -> FlightResult {
        let (flight, leader) = {
            let mut inflight = self.inflight.lock().unwrap();
            match inflight.get(key) {
                Some(f) => (Arc::clone(f), false),                                    // request collapsing: join the fetch in progress
                None => {
                    let f = Arc::new(Flight { result: Mutex::new(None), ready: Condvar::new() });
                    inflight.insert(key.to_string(), Arc::clone(&f));
                    (f, true)
                }
            }
        };
        if !leader {
            let mut slot = flight.result.lock().unwrap();
            while slot.is_none() {
                slot = flight.ready.wait(slot).unwrap();
            }
            return slot.clone().unwrap();
        }
        self.origin_fetches.fetch_add(1, Ordering::SeqCst);
        let outcome = (self.origin)(key).map(|r| {
            let entry = Entry { body: r.body.clone(), stored_at: (self.now)(), ttl_ms: r.ttl_ms, stale_while_revalidate_ms: r.swr_ms };
            self.store.lock().unwrap().insert(key.to_string(), entry);
            r.body
        });
        self.inflight.lock().unwrap().remove(key);
        *flight.result.lock().unwrap() = Some(outcome.clone());
        flight.ready.notify_all();
        outcome
    }

    fn purge(&self, key: &str) { self.store.lock().unwrap().remove(key); }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.Optional;
import java.util.concurrent.*;
import java.util.concurrent.ThreadLocalRandom;

/** The slice of Redis the patterns need. In production this is Jedis or Lettuce; ttlMs of 0 means no expiry. */
interface Kv {
    Optional<String> get(String key);
    void set(String key, String value, long ttlMs);
    boolean setIfAbsent(String key, String value, long ttlMs);       // SET key value PX ttl NX: only one caller wins
    void del(String key);
    boolean deleteIfEquals(String key, String expected);             // the compare-and-delete Lua script
}

record CacheOptions(long ttlMs, double jitter, long negativeTtlMs) {
    static final CacheOptions DEFAULT = new CacheOptions(60_000, 0.2, 5_000);
}

/** Values are strings (serialize your DTO to JSON at the edge); the loader returns null when the row does not exist. */
final class CacheAside {
    private static final String NONE = "__none__";
    private final ConcurrentHashMap<String, CompletableFuture<Optional<String>>> inflight = new ConcurrentHashMap<>();   // single-flight inside this process
    private final Kv kv;
    private final Loader load;                                        // reads the source of truth
    private final CacheOptions opts;

    interface Loader { String load(String key) throws Exception; }

    CacheAside(Kv kv, Loader load, CacheOptions opts) { this.kv = kv; this.load = load; this.opts = opts; }

    private long ttl(long base) { return Math.round(base * (1 + (ThreadLocalRandom.current().nextDouble() * 2 - 1) * opts.jitter())); }   // spread expirations by +-20%

    Optional<String> get(String key) throws Exception {
        Optional<String> cached = kv.get(key);
        if (cached.isPresent()) return NONE.equals(cached.get()) ? Optional.empty() : cached;   // a stored "does not exist" marker counts as a hit
        CompletableFuture<Optional<String>> mine = new CompletableFuture<>();
        CompletableFuture<Optional<String>> pending = inflight.putIfAbsent(key, mine);
        if (pending != null) return join(pending);                    // another request in this process is already loading it
        try {
            String value = load.load(key);
            if (value == null) kv.set(key, NONE, opts.negativeTtlMs());           // negative caching: unknown ids stop hammering the DB
            else kv.set(key, value, ttl(opts.ttlMs()));
            mine.complete(Optional.ofNullable(value));
        } catch (Exception e) {
            mine.completeExceptionally(e);
        } finally {
            inflight.remove(key);
        }
        return join(mine);
    }

    private static Optional<String> join(CompletableFuture<Optional<String>> f) throws Exception {
        try { return f.get(); } catch (ExecutionException e) { throw (Exception) e.getCause(); }
    }

    // After the database write has committed: delete, do not update.
    void invalidate(String key) { kv.del(key); }
}
```
:::

:::go
```go
import (
	"math"
	"math/rand/v2"
	"sync"
	"time"
)

// KV is the slice of Redis the patterns need. In production this is go-redis; a ttl of 0 means no expiry.
type KV interface {
	Get(key string) (string, bool)
	Set(key, value string, ttl time.Duration)
	SetNX(key, value string, ttl time.Duration) bool // SET key value PX ttl NX: only one caller wins
	Del(key string)
	DelIfEquals(key, expected string) bool // the compare-and-delete Lua script
}

type CacheOptions struct {
	TTL, NegativeTTL time.Duration
	Jitter           float64
}

var DefaultOptions = CacheOptions{TTL: 60 * time.Second, Jitter: 0.2, NegativeTTL: 5 * time.Second}

const none = "__none__"

type flight struct {
	done  chan struct{}
	value *string
	err   error
}

// CacheAside stores strings (serialize your DTO to JSON at the edge); the loader returns nil when the row does not exist.
type CacheAside struct {
	kv   KV
	load func(key string) (*string, error) // reads the source of truth
	opts CacheOptions

	mu       sync.Mutex
	inflight map[string]*flight // single-flight inside this process
}

func NewCacheAside(kv KV, load func(string) (*string, error), opts CacheOptions) *CacheAside {
	return &CacheAside{kv: kv, load: load, opts: opts, inflight: map[string]*flight{}}
}

func (c *CacheAside) ttl(base time.Duration) time.Duration { // spread expirations by +-20%
	factor := 1 + (rand.Float64()*2-1)*c.opts.Jitter
	return time.Duration(math.Round(float64(base) * factor))
}

func (c *CacheAside) Get(key string) (*string, error) {
	if cached, ok := c.kv.Get(key); ok { // a stored "does not exist" marker counts as a hit
		if cached == none {
			return nil, nil
		}
		return &cached, nil
	}
	c.mu.Lock()
	if f, ok := c.inflight[key]; ok { // another request in this process is already loading it
		c.mu.Unlock()
		<-f.done
		return f.value, f.err
	}
	f := &flight{done: make(chan struct{})}
	c.inflight[key] = f
	c.mu.Unlock()

	f.value, f.err = c.load(key)
	if f.err == nil {
		if f.value == nil {
			c.kv.Set(key, none, c.opts.NegativeTTL) // negative caching: unknown ids stop hammering the DB
		} else {
			c.kv.Set(key, *f.value, c.ttl(c.opts.TTL))
		}
	}
	c.mu.Lock()
	delete(c.inflight, key)
	c.mu.Unlock()
	close(f.done)
	return f.value, f.err
}

// Invalidate runs after the database write has committed: delete, do not update.
func (c *CacheAside) Invalidate(key string) { c.kv.Del(key) }
```
:::

:::rust
```rust
use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::sync::{Arc, Condvar, Mutex};

/// The slice of Redis the patterns need. In production this is the redis crate; ttl_ms of 0 means no expiry.
trait Kv: Send + Sync {
    fn get(&self, key: &str) -> Option<String>;
    fn set(&self, key: &str, value: &str, ttl_ms: u64);
    fn set_nx(&self, key: &str, value: &str, ttl_ms: u64) -> bool; // SET key value PX ttl NX: only one caller wins
    fn del(&self, key: &str);
    fn del_if_equals(&self, key: &str, expected: &str) -> bool;     // the compare-and-delete Lua script
}

fn random_u64() -> u64 { RandomState::new().build_hasher().finish() }          // std only: no rand crate needed here
fn random_unit() -> f64 { (random_u64() >> 11) as f64 / (1u64 << 53) as f64 }  // uniform in [0, 1)

struct CacheOptions { ttl_ms: u64, jitter: f64, negative_ttl_ms: u64 }

const DEFAULT_OPTIONS: CacheOptions = CacheOptions { ttl_ms: 60_000, jitter: 0.2, negative_ttl_ms: 5_000 };
const NONE: &str = "__none__";

type Loaded = Result<Option<String>, String>; // Ok(None) means "the row does not exist"

struct Flight { result: Mutex<Option<Loaded>>, ready: Condvar }

/// Values are strings (serialize your DTO to JSON at the edge).
struct CacheAside {
    kv: Arc<dyn Kv>,
    load: Box<dyn Fn(&str) -> Loaded + Send + Sync>,   // reads the source of truth
    opts: CacheOptions,
    inflight: Mutex<HashMap<String, Arc<Flight>>>,     // single-flight inside this process
}

impl CacheAside {
    fn new(kv: Arc<dyn Kv>, load: impl Fn(&str) -> Loaded + Send + Sync + 'static, opts: CacheOptions) -> Self {
        Self { kv, load: Box::new(load), opts, inflight: Mutex::new(HashMap::new()) }
    }

    fn ttl(&self, base: u64) -> u64 { // spread expirations by +-20%
        (base as f64 * (1.0 + (random_unit() * 2.0 - 1.0) * self.opts.jitter)).round() as u64
    }

    fn get(&self, key: &str) -> Loaded {
        if let Some(cached) = self.kv.get(key) {
            return Ok((cached != NONE).then_some(cached)); // a stored "does not exist" marker counts as a hit
        }
        let (flight, leader) = {
            let mut inflight = self.inflight.lock().unwrap();
            match inflight.get(key) {
                Some(f) => (Arc::clone(f), false),          // another request in this process is already loading it
                None => {
                    let f = Arc::new(Flight { result: Mutex::new(None), ready: Condvar::new() });
                    inflight.insert(key.to_string(), Arc::clone(&f));
                    (f, true)
                }
            }
        };
        if !leader {
            let mut slot = flight.result.lock().unwrap();
            while slot.is_none() {
                slot = flight.ready.wait(slot).unwrap();
            }
            return slot.clone().unwrap();
        }
        let outcome = (self.load)(key);
        match &outcome {
            Ok(None) => self.kv.set(key, NONE, self.opts.negative_ttl_ms),         // negative caching: unknown ids stop hammering the DB
            Ok(Some(value)) => self.kv.set(key, value, self.ttl(self.opts.ttl_ms)),
            Err(_) => {}
        }
        self.inflight.lock().unwrap().remove(key);
        *flight.result.lock().unwrap() = Some(outcome.clone());
        flight.ready.notify_all();
        outcome
    }

    // After the database write has committed: delete, do not update.
    fn invalidate(&self, key: &str) { self.kv.del(key); }
}
```
:::

Why delete instead of update on a write: with two concurrent writers, A writes the DB (1), B writes the DB (2), B updates the cache (2), then A updates the cache (1): the database holds 2 and the cache holds 1 until the TTL. Deleting after the commit leaves only a short window; the next reader reloads the current row. Order matters: write the database first and invalidate second (if you invalidate first, a reader can reload the old row and repopulate the cache before your write commits). A small race remains (a reader loads the old row, a writer commits and deletes, then the reader stores the old value); the TTL is your safety net, and for stricter needs use versioned keys or a "delayed double delete".

### Stampede (thundering herd) protection

When a hot key expires, every request misses at once and all of them query the database. The `inflight` map above collapses concurrent misses inside one process into a single load. Across many processes, add a short distributed lock so one process reloads and the others wait briefly or serve a slightly stale value:

:::nodejs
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
:::

:::java
```java
import java.util.UUID;
import java.util.function.Supplier;

final class LockedCache {
    static String getWithLock(Kv kv, String key, Supplier<String> load, long ttlMs) throws InterruptedException {
        for (int attempt = 0; attempt < 50; attempt++) {
            var hit = kv.get(key);
            if (hit.isPresent()) return hit.get();
            String token = UUID.randomUUID().toString();
            boolean locked = kv.setIfAbsent("lock:" + key, token, 5_000);   // only one caller wins; it expires so a crash cannot hold it forever
            if (locked) {
                try {
                    var again = kv.get(key);                                // double-check: someone may have filled it meanwhile
                    if (again.isPresent()) return again.get();
                    String value = load.get();
                    kv.set(key, value, ttlMs);
                    return value;
                } finally {
                    kv.deleteIfEquals("lock:" + key, token);                // release only our own lock (compare the token), atomically
                }
            }
            Thread.sleep(20);                                               // someone else is loading: wait and re-check the cache
        }
        throw new IllegalStateException("cache load timed out");
    }
}
```
:::

:::go
```go
import (
	"errors"
	"fmt"
	"math/rand/v2"
	"time"
)

func GetWithLock(kv KV, key string, load func() string, ttl time.Duration) (string, error) {
	for attempt := 0; attempt < 50; attempt++ {
		if hit, ok := kv.Get(key); ok {
			return hit, nil
		}
		token := fmt.Sprintf("%x", rand.Uint64())
		if kv.SetNX("lock:"+key, token, 5*time.Second) { // only one caller wins; it expires so a crash cannot hold it forever
			return func() string {
				defer kv.DelIfEquals("lock:"+key, token) // release only our own lock (compare the token), atomically
				if again, ok := kv.Get(key); ok {        // double-check: someone may have filled it meanwhile
					return again
				}
				value := load()
				kv.Set(key, value, ttl)
				return value
			}(), nil
		}
		time.Sleep(20 * time.Millisecond) // someone else is loading: wait and re-check the cache
	}
	return "", errors.New("cache load timed out")
}
```
:::

:::rust
```rust
use std::thread;
use std::time::Duration;

fn get_with_lock(kv: &dyn Kv, key: &str, load: impl Fn() -> String, ttl_ms: u64) -> Result<String, String> {
    let lock_key = format!("lock:{key}");
    for _ in 0..50 {
        if let Some(hit) = kv.get(key) {
            return Ok(hit);
        }
        let token = format!("{:x}", random_u64());
        if kv.set_nx(&lock_key, &token, 5_000) {            // only one caller wins; it expires so a crash cannot hold it forever
            let value = match kv.get(key) {                  // double-check: someone may have filled it meanwhile
                Some(again) => again,
                None => {
                    let value = load();
                    kv.set(key, &value, ttl_ms);
                    value
                }
            };
            kv.del_if_equals(&lock_key, &token);             // release only our own lock (compare the token), atomically
            return Ok(value);
        }
        thread::sleep(Duration::from_millis(20));            // someone else is loading: wait and re-check the cache
    }
    Err("cache load timed out".to_string())
}
```
:::

Other defenses: jittered TTLs (so a batch of keys loaded together does not expire together), serving stale data while one request refreshes in the background (`stale-while-revalidate`), refresh-ahead for known hot keys, and a rate limiter or circuit breaker in front of the database. A related problem is **cache penetration** (requests for keys that never exist, which always miss): fix with negative caching or a Bloom filter of valid ids. And **cache avalanche** is many keys expiring at once or the cache dying, which sends the whole load to the database; jitter and a replicated cache cluster mitigate it.

### Write-behind

:::nodejs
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
:::

:::java
```java
import java.util.*;
import java.util.concurrent.*;

final class WriteBehind {
    interface Sink { void flush(Map<String, String> batch) throws Exception; }

    private final Kv kv;
    private final Sink flushToDb;
    private Map<String, String> dirty = new HashMap<>();                // latest value per key: repeated writes to one key are coalesced
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();

    WriteBehind(Kv kv, Sink flushToDb, long intervalMs) {
        this.kv = kv;
        this.flushToDb = flushToDb;
        timer.scheduleWithFixedDelay(this::flush, intervalMs, intervalMs, TimeUnit.MILLISECONDS);
    }

    synchronized void set(String key, String value) {
        kv.set(key, value, 0);                                          // the caller returns as soon as the cache has it
        dirty.put(key, value);
    }

    void flush() {
        Map<String, String> batch;
        synchronized (this) {
            if (dirty.isEmpty()) return;
            batch = dirty;
            dirty = new HashMap<>();
        }
        try { flushToDb.flush(batch); }
        catch (Exception e) { synchronized (this) { batch.forEach(dirty::putIfAbsent); } }   // keep the data for the next attempt; newer writes win
    }

    void stop() { timer.shutdown(); flush(); }                          // flush on graceful shutdown
}
```
:::

:::go
```go
import (
	"sync"
	"time"
)

type WriteBehind struct {
	kv        KV
	flushToDB func(batch map[string]string) error

	mu    sync.Mutex
	dirty map[string]string // latest value per key: repeated writes to one key are coalesced
	stop  chan struct{}
	done  chan struct{}
}

func NewWriteBehind(kv KV, flushToDB func(map[string]string) error, interval time.Duration) *WriteBehind {
	w := &WriteBehind{kv: kv, flushToDB: flushToDB, dirty: map[string]string{}, stop: make(chan struct{}), done: make(chan struct{})}
	go func() {
		defer close(w.done)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				w.Flush()
			case <-w.stop:
				return
			}
		}
	}()
	return w
}

func (w *WriteBehind) Set(key, value string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.kv.Set(key, value, 0) // the caller returns as soon as the cache has it
	w.dirty[key] = value
}

func (w *WriteBehind) Flush() {
	w.mu.Lock()
	if len(w.dirty) == 0 {
		w.mu.Unlock()
		return
	}
	batch := w.dirty
	w.dirty = map[string]string{}
	w.mu.Unlock()

	if err := w.flushToDB(batch); err != nil {
		w.mu.Lock()
		defer w.mu.Unlock()
		for k, v := range batch {
			if _, newer := w.dirty[k]; !newer { // keep the data for the next attempt; newer writes win
				w.dirty[k] = v
			}
		}
	}
}

// Stop flushes on graceful shutdown.
func (w *WriteBehind) Stop() {
	close(w.stop)
	<-w.done
	w.Flush()
}
```
:::

:::rust
```rust
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;

struct WriteBehind {
    kv: Arc<dyn Kv>,
    flush_to_db: Box<dyn Fn(&HashMap<String, String>) -> Result<(), String> + Send + Sync>,
    dirty: Mutex<HashMap<String, String>>,   // latest value per key: repeated writes to one key are coalesced
    stopped: AtomicBool,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl WriteBehind {
    fn start(kv: Arc<dyn Kv>, flush_to_db: impl Fn(&HashMap<String, String>) -> Result<(), String> + Send + Sync + 'static, interval: Duration) -> Arc<Self> {
        let wb = Arc::new(Self { kv, flush_to_db: Box::new(flush_to_db), dirty: Mutex::new(HashMap::new()), stopped: AtomicBool::new(false), worker: Mutex::new(None) });
        let w = Arc::clone(&wb);
        let handle = thread::spawn(move || {
            while !w.stopped.load(Ordering::SeqCst) {
                thread::park_timeout(interval);
                if !w.stopped.load(Ordering::SeqCst) { w.flush(); }
            }
        });
        *wb.worker.lock().unwrap() = Some(handle);
        wb
    }

    fn set(&self, key: &str, value: &str) {
        let mut dirty = self.dirty.lock().unwrap();
        self.kv.set(key, value, 0);                          // the caller returns as soon as the cache has it
        dirty.insert(key.to_string(), value.to_string());
    }

    fn flush(&self) {
        let batch = std::mem::take(&mut *self.dirty.lock().unwrap());
        if batch.is_empty() { return; }
        if (self.flush_to_db)(&batch).is_err() {
            let mut dirty = self.dirty.lock().unwrap();
            for (k, v) in batch { dirty.entry(k).or_insert(v); }   // keep the data for the next attempt; newer writes win
        }
    }

    fn stop(&self) {                                          // flush on graceful shutdown
        self.stopped.store(true, Ordering::SeqCst);
        if let Some(h) = self.worker.lock().unwrap().take() { h.thread().unpark(); h.join().unwrap(); }
        self.flush();
    }
}
```
:::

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

From a shared Backend handbook (the caching pages) and a System Design cheat sheet. I ran the three classes against a real Redis 7.0 server with a counting stand-in for the database: a hit does not reload; 200 concurrent requests for one missing key caused exactly one database load (in-process single-flight), and the same with 50 separate client objects through `getWithLock`; unknown ids were loaded once and then served from the negative entry; TTLs expired (checked with `PTTL` and after a wait) and jittered TTLs stayed within plus or minus 20 percent; `invalidate` forced a reload; the write-behind class turned 5,000 writes to 10 keys into one flush call with the latest values and re-queued the batch when the flush function failed; and with `maxmemory` set to 2 MB and `allkeys-lfu`, `INFO` showed evictions while a key that had been read often survived (a first attempt with `allkeys-lru` did not show this, because Redis's LRU clock has one-second resolution and the whole test ran inside a second; LFU counts accesses, so it is not affected). The distributed lock here is the simple single-instance form; for correctness-critical locking see the Redis documentation's caveats about fencing tokens. The Java, Go and Rust versions of these classes were run against an in-memory stand-in for the Redis client, so the real-server results above, including the eviction test, come from the Node.js version.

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

:::nodejs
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
:::

:::java
```java
import java.util.*;
import java.util.function.*;

final class Msg<T> {
    final String id;
    final T body;
    int attempts;
    long visibleAt;
    Msg(String id, T body, long visibleAt) { this.id = id; this.body = body; this.visibleAt = visibleAt; }
}

final class MiniQueue<T> {
    private final List<Msg<T>> ready = new ArrayList<>();
    private final Map<String, Msg<T>> inflight = new LinkedHashMap<>();
    private final List<Msg<T>> dlq = new ArrayList<>();
    private final long visibilityMs;
    private final int maxAttempts;
    private final LongSupplier now;
    private int seq = 0;

    MiniQueue(long visibilityMs, int maxAttempts, LongSupplier now) { this.visibilityMs = visibilityMs; this.maxAttempts = maxAttempts; this.now = now; }

    synchronized String send(T body, long delayMs) {
        String id = "m" + (++seq);
        ready.add(new Msg<>(id, body, now.getAsLong() + delayMs));
        return id;
    }

    // Returns one visible message and hides it for the visibility timeout; a message past maxAttempts moves to the DLQ.
    synchronized Optional<Msg<T>> receive() {
        long t = now.getAsLong();
        for (Iterator<Msg<T>> it = inflight.values().iterator(); it.hasNext(); ) {       // timeout: it becomes visible again
            Msg<T> m = it.next();
            if (m.visibleAt <= t) { it.remove(); ready.add(m); }
        }
        while (true) {
            int i = 0;
            while (i < ready.size() && ready.get(i).visibleAt > t) i++;
            if (i == ready.size()) return Optional.empty();
            Msg<T> m = ready.remove(i);
            if (m.attempts >= maxAttempts) { dlq.add(m); continue; }                     // give up: park it for a human
            m.attempts++;
            m.visibleAt = t + visibilityMs;
            inflight.put(m.id, m);
            return Optional.of(m);
        }
    }

    synchronized void ack(String id) { inflight.remove(id); }

    synchronized void nack(String id, long delayMs) {                                    // explicit failure: retry after a backoff
        Msg<T> m = inflight.remove(id);
        if (m == null) return;
        m.visibleAt = now.getAsLong() + delayMs;
        ready.add(m);
    }

    synchronized int depth() { return ready.size() + inflight.size(); }
    synchronized List<Msg<T>> dlq() { return List.copyOf(dlq); }
}

final class Backoff {
    // Exponential backoff with full jitter: random between 0 and min(cap, base * 2^attempt).
    static long backoffMs(int attempt, long baseMs, long capMs, DoubleSupplier rand) {
        return (long) Math.floor(rand.getAsDouble() * Math.min(capMs, baseMs * Math.pow(2, attempt)));
    }
}

// An idempotent consumer: the effect and the "I have processed this id" record happen together.
final class IdempotentHandler<T> {
    enum Result { DONE, DUPLICATE }

    private final Set<String> processed = new HashSet<>();      // in production: a unique-key insert in the same DB transaction as the effect
    private final Consumer<T> effect;

    IdempotentHandler(Consumer<T> effect) { this.effect = effect; }

    synchronized Result handle(String id, T body) {
        if (processed.contains(id)) return Result.DUPLICATE;
        effect.accept(body);
        processed.add(id);
        return Result.DONE;
    }
}
```
:::

:::go
```go
import (
	"fmt"
	"math"
	"sync"
)

type Msg[T any] struct {
	ID        string
	Body      T
	Attempts  int
	visibleAt int64
}

type MiniQueue[T any] struct {
	mu            sync.Mutex
	ready         []*Msg[T]
	inflight      map[string]*Msg[T]
	order         []string // in-flight ids in the order they were delivered
	dlq           []*Msg[T]
	visibilityMs  int64
	maxAttempts   int
	now           func() int64
	seq           int
}

func NewMiniQueue[T any](visibilityMs int64, maxAttempts int, now func() int64) *MiniQueue[T] {
	return &MiniQueue[T]{inflight: map[string]*Msg[T]{}, visibilityMs: visibilityMs, maxAttempts: maxAttempts, now: now}
}

func (q *MiniQueue[T]) Send(body T, delayMs int64) string {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.seq++
	id := fmt.Sprintf("m%d", q.seq)
	q.ready = append(q.ready, &Msg[T]{ID: id, Body: body, visibleAt: q.now() + delayMs})
	return id
}

// Receive returns one visible message and hides it for the visibility timeout; a message past maxAttempts moves to the DLQ.
func (q *MiniQueue[T]) Receive() (*Msg[T], bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	t := q.now()
	var still []string
	for _, id := range q.order {
		if m, ok := q.inflight[id]; ok && m.visibleAt <= t { // timeout: it becomes visible again
			delete(q.inflight, id)
			q.ready = append(q.ready, m)
		} else if ok {
			still = append(still, id)
		}
	}
	q.order = still
	for {
		i := 0
		for i < len(q.ready) && q.ready[i].visibleAt > t {
			i++
		}
		if i == len(q.ready) {
			return nil, false
		}
		m := q.ready[i]
		q.ready = append(q.ready[:i], q.ready[i+1:]...)
		if m.Attempts >= q.maxAttempts { // give up: park it for a human
			q.dlq = append(q.dlq, m)
			continue
		}
		m.Attempts++
		m.visibleAt = t + q.visibilityMs
		q.inflight[m.ID] = m
		q.order = append(q.order, m.ID)
		return m, true
	}
}

func (q *MiniQueue[T]) Ack(id string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	delete(q.inflight, id)
}

// Nack is an explicit failure: retry after a backoff.
func (q *MiniQueue[T]) Nack(id string, delayMs int64) {
	q.mu.Lock()
	defer q.mu.Unlock()
	m, ok := q.inflight[id]
	if !ok {
		return
	}
	delete(q.inflight, id)
	m.visibleAt = q.now() + delayMs
	q.ready = append(q.ready, m)
}

func (q *MiniQueue[T]) Depth() int { q.mu.Lock(); defer q.mu.Unlock(); return len(q.ready) + len(q.inflight) }
func (q *MiniQueue[T]) DLQ() []*Msg[T] { q.mu.Lock(); defer q.mu.Unlock(); return append([]*Msg[T](nil), q.dlq...) }

// BackoffMs is exponential backoff with full jitter: random between 0 and min(cap, base * 2^attempt).
func BackoffMs(attempt int, baseMs, capMs float64, rand func() float64) int64 {
	return int64(math.Floor(rand() * math.Min(capMs, baseMs*math.Pow(2, float64(attempt)))))
}

// IdempotentHandler is a consumer where the effect and the "I have processed this id" record happen together.
type IdempotentHandler[T any] struct {
	mu        sync.Mutex
	processed map[string]bool // in production: a unique-key insert in the same DB transaction as the effect
	effect    func(T)
}

func NewIdempotentHandler[T any](effect func(T)) *IdempotentHandler[T] {
	return &IdempotentHandler[T]{processed: map[string]bool{}, effect: effect}
}

func (h *IdempotentHandler[T]) Handle(id string, body T) (duplicate bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.processed[id] {
		return true
	}
	h.effect(body)
	h.processed[id] = true
	return false
}
```
:::

:::rust
```rust
use std::collections::HashSet;

#[derive(Clone, Debug)]
struct Msg<T> { id: String, body: T, attempts: u32, visible_at: u64 }

struct MiniQueue<T, N: Fn() -> u64> {
    ready: Vec<Msg<T>>,
    inflight: Vec<Msg<T>>,   // in the order they were delivered
    dlq: Vec<Msg<T>>,
    visibility_ms: u64,
    max_attempts: u32,
    now: N,
    seq: u32,
}

impl<T: Clone, N: Fn() -> u64> MiniQueue<T, N> {
    fn new(visibility_ms: u64, max_attempts: u32, now: N) -> Self {
        Self { ready: vec![], inflight: vec![], dlq: vec![], visibility_ms, max_attempts, now, seq: 0 }
    }

    fn send(&mut self, body: T, delay_ms: u64) -> String {
        self.seq += 1;
        let id = format!("m{}", self.seq);
        self.ready.push(Msg { id: id.clone(), body, attempts: 0, visible_at: (self.now)() + delay_ms });
        id
    }

    // Returns one visible message and hides it for the visibility timeout; a message past max_attempts moves to the DLQ.
    fn receive(&mut self) -> Option<Msg<T>> {
        let t = (self.now)();
        let (expired, still): (Vec<_>, Vec<_>) = std::mem::take(&mut self.inflight).into_iter().partition(|m| m.visible_at <= t);
        self.inflight = still;
        self.ready.extend(expired);                                     // timeout: it becomes visible again
        loop {
            let i = self.ready.iter().position(|m| m.visible_at <= t)?;
            let mut m = self.ready.remove(i);
            if m.attempts >= self.max_attempts { self.dlq.push(m); continue; }   // give up: park it for a human
            m.attempts += 1;
            m.visible_at = t + self.visibility_ms;
            self.inflight.push(m.clone());
            return Some(m);
        }
    }

    fn ack(&mut self, id: &str) { self.inflight.retain(|m| m.id != id); }

    fn nack(&mut self, id: &str, delay_ms: u64) {                       // explicit failure: retry after a backoff
        if let Some(i) = self.inflight.iter().position(|m| m.id == id) {
            let mut m = self.inflight.remove(i);
            m.visible_at = (self.now)() + delay_ms;
            self.ready.push(m);
        }
    }

    fn depth(&self) -> usize { self.ready.len() + self.inflight.len() }
}

// Exponential backoff with full jitter: random between 0 and min(cap, base * 2^attempt).
fn backoff_ms(attempt: i32, base_ms: f64, cap_ms: f64, rand: impl Fn() -> f64) -> u64 {
    (rand() * cap_ms.min(base_ms * 2f64.powi(attempt))).floor() as u64
}

// An idempotent consumer: the effect and the "I have processed this id" record happen together.
struct IdempotentHandler<T> {
    processed: HashSet<String>,   // in production: a unique-key insert in the same DB transaction as the effect
    effect: Box<dyn FnMut(T)>,
}

#[derive(Debug, PartialEq)]
enum Handled { Done, Duplicate }

impl<T> IdempotentHandler<T> {
    fn new(effect: impl FnMut(T) + 'static) -> Self { Self { processed: HashSet::new(), effect: Box::new(effect) } }

    fn handle(&mut self, id: &str, body: T) -> Handled {
        if self.processed.contains(id) { return Handled::Duplicate; }
        (self.effect)(body);
        self.processed.insert(id.to_string());
        Handled::Done
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.*;
import java.util.function.LongSupplier;

/** An in-memory model of a Redis Streams consumer group: what XADD, XREADGROUP, XAUTOCLAIM and XACK do. */
final class StreamGroup {
    record Entry(String id, String job) {}
    private record Pending(String consumer, long deliveredAt, int deliveries) {}

    private final List<Entry> entries = new ArrayList<>();
    private final Map<String, Pending> pending = new LinkedHashMap<>();     // the pending entries list (PEL)
    private int cursor = 0;                                                 // the group's position: ">" means "entries never delivered to anyone"
    private final LongSupplier now;

    StreamGroup(LongSupplier now) { this.now = now; }

    synchronized String add(String job) {                                   // XADD
        String id = (entries.size() + 1) + "-0";
        entries.add(new Entry(id, job));
        return id;
    }

    synchronized List<Entry> readGroup(String consumer, int count) {        // XREADGROUP ... >
        List<Entry> out = new ArrayList<>();
        while (cursor < entries.size() && out.size() < count) {
            Entry e = entries.get(cursor++);
            pending.put(e.id(), new Pending(consumer, now.getAsLong(), 1)); // delivered, but not done until acknowledged
            out.add(e);
        }
        return out;
    }

    synchronized List<Entry> autoClaim(String consumer, long minIdleMs) {   // XAUTOCLAIM: take over entries nobody acknowledged
        List<Entry> out = new ArrayList<>();
        for (Map.Entry<String, Pending> p : pending.entrySet()) {
            if (now.getAsLong() - p.getValue().deliveredAt() >= minIdleMs) {
                p.setValue(new Pending(consumer, now.getAsLong(), p.getValue().deliveries() + 1));
                out.add(entries.get(Integer.parseInt(p.getKey().split("-")[0]) - 1));
            }
        }
        return out;
    }

    synchronized boolean ack(String id) { return pending.remove(id) != null; }   // XACK
    synchronized int pendingCount() { return pending.size(); }                   // XPENDING
    synchronized int deliveries(String id) { Pending p = pending.get(id); return p == null ? 0 : p.deliveries(); }
}
```
:::

:::go
```go
import (
	"fmt"
	"strconv"
	"strings"
	"sync"
)

// StreamGroup is an in-memory model of a Redis Streams consumer group: what XADD, XREADGROUP, XAUTOCLAIM and XACK do.
type StreamGroup struct {
	mu      sync.Mutex
	entries []StreamEntry
	pending map[string]*pendingEntry // the pending entries list (PEL)
	order   []string
	cursor  int // the group's position: ">" means "entries never delivered to anyone"
	now     func() int64
}

type StreamEntry struct{ ID, Job string }

type pendingEntry struct {
	consumer    string
	deliveredAt int64
	deliveries  int
}

func NewStreamGroup(now func() int64) *StreamGroup {
	return &StreamGroup{pending: map[string]*pendingEntry{}, now: now}
}

func (g *StreamGroup) Add(job string) string { // XADD
	g.mu.Lock()
	defer g.mu.Unlock()
	id := fmt.Sprintf("%d-0", len(g.entries)+1)
	g.entries = append(g.entries, StreamEntry{id, job})
	return id
}

func (g *StreamGroup) ReadGroup(consumer string, count int) []StreamEntry { // XREADGROUP ... >
	g.mu.Lock()
	defer g.mu.Unlock()
	var out []StreamEntry
	for g.cursor < len(g.entries) && len(out) < count {
		e := g.entries[g.cursor]
		g.cursor++
		g.pending[e.ID] = &pendingEntry{consumer, g.now(), 1} // delivered, but not done until acknowledged
		g.order = append(g.order, e.ID)
		out = append(out, e)
	}
	return out
}

func (g *StreamGroup) AutoClaim(consumer string, minIdleMs int64) []StreamEntry { // XAUTOCLAIM: take over entries nobody acknowledged
	g.mu.Lock()
	defer g.mu.Unlock()
	var out []StreamEntry
	for _, id := range g.order {
		p, ok := g.pending[id]
		if ok && g.now()-p.deliveredAt >= minIdleMs {
			p.consumer, p.deliveredAt, p.deliveries = consumer, g.now(), p.deliveries+1
			n, _ := strconv.Atoi(strings.Split(id, "-")[0])
			out = append(out, g.entries[n-1])
		}
	}
	return out
}

func (g *StreamGroup) Ack(id string) bool { // XACK
	g.mu.Lock()
	defer g.mu.Unlock()
	_, ok := g.pending[id]
	delete(g.pending, id)
	return ok
}

func (g *StreamGroup) PendingCount() int { g.mu.Lock(); defer g.mu.Unlock(); return len(g.pending) } // XPENDING
func (g *StreamGroup) Deliveries(id string) int {
	g.mu.Lock()
	defer g.mu.Unlock()
	if p, ok := g.pending[id]; ok {
		return p.deliveries
	}
	return 0
}
```
:::

:::rust
```rust
use std::collections::HashMap;

/// An in-memory model of a Redis Streams consumer group: what XADD, XREADGROUP, XAUTOCLAIM and XACK do.
#[derive(Clone, Debug, PartialEq)]
struct StreamEntry { id: String, job: String }

struct PendingEntry { consumer: String, delivered_at: u64, deliveries: u32 }

struct StreamGroup<N: Fn() -> u64> {
    entries: Vec<StreamEntry>,
    pending: HashMap<String, PendingEntry>,   // the pending entries list (PEL)
    order: Vec<String>,                       // delivery order, so claims are deterministic
    cursor: usize,                            // the group's position: ">" means "entries never delivered to anyone"
    now: N,
}

impl<N: Fn() -> u64> StreamGroup<N> {
    fn new(now: N) -> Self { Self { entries: vec![], pending: HashMap::new(), order: vec![], cursor: 0, now } }

    fn add(&mut self, job: &str) -> String {                                  // XADD
        let id = format!("{}-0", self.entries.len() + 1);
        self.entries.push(StreamEntry { id: id.clone(), job: job.to_string() });
        id
    }

    fn read_group(&mut self, consumer: &str, count: usize) -> Vec<StreamEntry> {   // XREADGROUP ... >
        let mut out = vec![];
        while self.cursor < self.entries.len() && out.len() < count {
            let e = self.entries[self.cursor].clone();
            self.cursor += 1;
            self.pending.insert(e.id.clone(), PendingEntry { consumer: consumer.to_string(), delivered_at: (self.now)(), deliveries: 1 });
            self.order.push(e.id.clone());   // delivered, but not done until acknowledged
            out.push(e);
        }
        out
    }

    fn auto_claim(&mut self, consumer: &str, min_idle_ms: u64) -> Vec<StreamEntry> {   // XAUTOCLAIM: take over entries nobody acknowledged
        let now = (self.now)();
        let mut out = vec![];
        for id in &self.order {
            if let Some(p) = self.pending.get_mut(id) {
                if now - p.delivered_at >= min_idle_ms {
                    (p.consumer, p.delivered_at, p.deliveries) = (consumer.to_string(), now, p.deliveries + 1);
                    out.push(self.entries.iter().find(|e| &e.id == id).unwrap().clone());
                }
            }
        }
        out
    }

    fn ack(&mut self, id: &str) -> bool { self.pending.remove(id).is_some() }       // XACK
    fn pending_count(&self) -> usize { self.pending.len() }                          // XPENDING
    fn deliveries(&self, id: &str) -> u32 { self.pending.get(id).map_or(0, |p| p.deliveries) }
    fn owner(&self, id: &str) -> Option<&str> { self.pending.get(id).map(|p| p.consumer.as_str()) }
}
```
:::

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

From a shared Backend handbook (the messaging and queue pages). I ran `MiniQueue`, `backoffMs` and `IdempotentHandler` on 3,000 random failure scenarios with a fake clock: consumers crashed at random before or after doing the work (always before the ack), so messages were delivered several times, and with the idempotent handler every message's effect was applied exactly once; permanently failing messages ended in the DLQ after exactly `maxAttempts` deliveries while the others completed; backoff values stayed within their bounds and doubled their ceiling per attempt up to the cap. I also ran `streamDemo` on a real Redis 7.0 server: the entry stayed pending after consumer A read it without acking, `XAUTOCLAIM` handed it to consumer B after the idle time, and after `XACK` nothing was pending. RabbitMQ and SQS themselves were not run here; their behaviour is described from their documentation. The Java, Go and Rust `streamDemo` runs against an in-memory model of a consumer group, not a real Redis server, so only the Node.js version was run against a real one.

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

:::nodejs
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
:::

:::java
```java
import java.nio.charset.StandardCharsets;
import java.util.*;

record Rec(String key, String value, long offset) {}

record Placement(int partition, long offset) {}

record Polled(int partition, Rec rec) {}

final class Topic {
    final List<List<Rec>> partitions = new ArrayList<>();

    Topic(int count) { for (int i = 0; i < count; i++) partitions.add(new ArrayList<>()); }

    static int hashKey(String key) {                               // FNV-1a, a stand-in for murmur2
        int h = (int) 2166136261L;
        for (byte b : key.getBytes(StandardCharsets.UTF_8)) h = (h ^ (b & 0xff)) * 16777619;
        return h;
    }

    synchronized Placement produce(String key, String value) {
        int partition = (int) (Integer.toUnsignedLong(hashKey(key)) % partitions.size());
        List<Rec> log = partitions.get(partition);
        long offset = log.size();
        log.add(new Rec(key, value, offset));
        return new Placement(partition, offset);
    }
}

final class ConsumerGroup {
    final long[] committed;                                        // next offset to read, per partition
    private Map<String, List<Integer>> assignment = new HashMap<>();   // member -> partitions
    private final Topic topic;

    ConsumerGroup(Topic topic) { this.topic = topic; this.committed = new long[topic.partitions.size()]; }

    // Each partition goes to exactly one member; a rebalance simply recomputes the assignment.
    synchronized void rebalance(List<String> members) {
        assignment = new HashMap<>();
        for (String m : members) assignment.put(m, new ArrayList<>());
        for (int p = 0; p < topic.partitions.size(); p++) assignment.get(members.get(p % members.size())).add(p);
    }

    synchronized List<Integer> partitionsOf(String member) { return assignment.getOrDefault(member, List.of()); }

    // Poll up to max records per partition from the member's partitions, starting at the committed offsets.
    synchronized List<Polled> poll(String member, int max) {
        List<Polled> out = new ArrayList<>();
        for (int p : partitionsOf(member)) {
            List<Rec> log = topic.partitions.get(p);
            int from = (int) Math.min(committed[p], log.size());
            for (Rec rec : log.subList(from, Math.min(log.size(), from + max))) out.add(new Polled(p, rec));
        }
        return out;
    }

    synchronized void commit(int partition, long nextOffset) { committed[partition] = Math.max(committed[partition], nextOffset); }
}
```
:::

:::go
```go
import "sync"

type Rec struct {
	Key, Value string
	Offset     int
}

type Placement struct{ Partition, Offset int }

type Polled struct {
	Partition int
	Rec       Rec
}

func hashKey(key string) uint32 { // FNV-1a, a stand-in for murmur2
	h := uint32(2166136261)
	for i := 0; i < len(key); i++ {
		h = (h ^ uint32(key[i])) * 16777619
	}
	return h
}

type Topic struct {
	mu         sync.Mutex
	Partitions [][]Rec
}

func NewTopic(count int) *Topic { return &Topic{Partitions: make([][]Rec, count)} }

func (t *Topic) Produce(key, value string) Placement {
	t.mu.Lock()
	defer t.mu.Unlock()
	partition := int(hashKey(key)) % len(t.Partitions)
	offset := len(t.Partitions[partition])
	t.Partitions[partition] = append(t.Partitions[partition], Rec{key, value, offset})
	return Placement{partition, offset}
}

type ConsumerGroup struct {
	mu         sync.Mutex
	topic      *Topic
	Committed  []int            // next offset to read, per partition
	assignment map[string][]int // member -> partitions
}

func NewConsumerGroup(t *Topic) *ConsumerGroup {
	return &ConsumerGroup{topic: t, Committed: make([]int, len(t.Partitions)), assignment: map[string][]int{}}
}

// Rebalance gives each partition to exactly one member; it simply recomputes the assignment.
func (g *ConsumerGroup) Rebalance(members []string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.assignment = map[string][]int{}
	for p := range g.topic.Partitions {
		m := members[p%len(members)]
		g.assignment[m] = append(g.assignment[m], p)
	}
}

func (g *ConsumerGroup) PartitionsOf(member string) []int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.assignment[member]
}

// Poll returns up to max records per partition from the member's partitions, starting at the committed offsets.
func (g *ConsumerGroup) Poll(member string, max int) []Polled {
	var out []Polled
	for _, p := range g.PartitionsOf(member) {
		g.topic.mu.Lock()
		log := g.topic.Partitions[p]
		g.topic.mu.Unlock()
		g.mu.Lock()
		from := min(g.Committed[p], len(log))
		g.mu.Unlock()
		for _, rec := range log[from:min(len(log), from+max)] {
			out = append(out, Polled{p, rec})
		}
	}
	return out
}

func (g *ConsumerGroup) Commit(partition, nextOffset int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.Committed[partition] = max(g.Committed[partition], nextOffset)
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
struct Rec { key: String, value: String, offset: usize }

#[derive(Debug, PartialEq)]
struct Placement { partition: usize, offset: usize }

fn hash_key(key: &str) -> u32 {   // FNV-1a, a stand-in for murmur2
    key.bytes().fold(2166136261u32, |h, b| (h ^ u32::from(b)).wrapping_mul(16777619))
}

struct Topic { partitions: Vec<Vec<Rec>> }

impl Topic {
    fn new(count: usize) -> Self { Self { partitions: vec![Vec::new(); count] } }

    fn produce(&mut self, key: &str, value: &str) -> Placement {
        let partition = hash_key(key) as usize % self.partitions.len();
        let log = &mut self.partitions[partition];
        let offset = log.len();
        log.push(Rec { key: key.into(), value: value.into(), offset });
        Placement { partition, offset }
    }
}

struct ConsumerGroup {
    committed: Vec<usize>,                       // next offset to read, per partition
    assignment: HashMap<String, Vec<usize>>,     // member -> partitions
}

impl ConsumerGroup {
    fn new(topic: &Topic) -> Self { Self { committed: vec![0; topic.partitions.len()], assignment: HashMap::new() } }

    // Each partition goes to exactly one member; a rebalance simply recomputes the assignment.
    fn rebalance(&mut self, topic: &Topic, members: &[&str]) {
        self.assignment = members.iter().map(|m| (m.to_string(), Vec::new())).collect();
        for p in 0..topic.partitions.len() {
            self.assignment.get_mut(members[p % members.len()]).unwrap().push(p);
        }
    }

    fn partitions_of(&self, member: &str) -> &[usize] { self.assignment.get(member).map_or(&[], Vec::as_slice) }

    // Poll up to max records per partition from the member's partitions, starting at the committed offsets.
    fn poll(&self, topic: &Topic, member: &str, max: usize) -> Vec<(usize, Rec)> {
        let mut out = Vec::new();
        for &p in self.partitions_of(member) {
            let log = &topic.partitions[p];
            let from = self.committed[p].min(log.len());
            out.extend(log[from..log.len().min(from + max)].iter().map(|rec| (p, rec.clone())));
        }
        out
    }

    fn commit(&mut self, partition: usize, next_offset: usize) {
        self.committed[partition] = self.committed[partition].max(next_offset);
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.*;

record Versioned(String value, long version) {}   // version increases with every write (a logical clock)

/** What a read returned: unavailable (refused), or the newest value seen (null if none of the replicas had one). */
record ReadResult(boolean available, Versioned value) {
    static final ReadResult UNAVAILABLE = new ReadResult(false, null);
}

final class Cluster {
    final int n;
    final Versioned[] replicas;
    final Set<Integer> down = new HashSet<>();                   // replicas unreachable from the coordinator (a partition or a crash)
    private long clock = 0;

    Cluster(int n) { this.n = n; this.replicas = new Versioned[n]; }

    private List<Integer> all() { List<Integer> l = new ArrayList<>(); for (int i = 0; i < n; i++) l.add(i); return l; }

    // The coordinator tries the replicas in `targets` and succeeds only if at least W reachable ones acknowledge.
    // A write that gets fewer than W acks may still have landed on some replicas, as in real systems.
    boolean write(String value, int w, List<Integer> targets) {
        Versioned v = new Versioned(value, ++clock);
        int acks = 0;
        for (int i : targets) if (!down.contains(i)) { replicas[i] = v; acks++; }
        return acks >= w;
    }

    boolean write(String value, int w) { return write(value, w, all()); }

    // Ask R reachable replicas (a chosen subset, to model "some replicas answered first") and return the newest version seen.
    ReadResult read(int r, List<Integer> pick) {
        List<Integer> answering = pick.stream().filter(i -> !down.contains(i)).limit(r).toList();
        if (answering.size() < r) return ReadResult.UNAVAILABLE;   // CP behaviour: refuse rather than guess
        Versioned best = null;
        for (int i : answering) { Versioned x = replicas[i]; if (x != null && (best == null || x.version() > best.version())) best = x; }
        return new ReadResult(true, best);
    }

    ReadResult read(int r) { return read(r, all()); }
}
```
:::

:::go
```go
type Versioned struct {
	Value   string
	Version int
}

// Cluster models N replicas. Version increases with every write (a logical clock).
type Cluster struct {
	N        int
	Replicas []*Versioned
	Down     map[int]bool // replicas unreachable from the coordinator (a partition or a crash)
	clock    int
}

func NewCluster(n int) *Cluster { return &Cluster{N: n, Replicas: make([]*Versioned, n), Down: map[int]bool{}} }

func (c *Cluster) all() []int {
	ids := make([]int, c.N)
	for i := range ids {
		ids[i] = i
	}
	return ids
}

// Write tries the replicas in targets (nil means all) and succeeds only if at least w reachable ones acknowledge.
// A write that gets fewer than w acks may still have landed on some replicas, as in real systems.
func (c *Cluster) Write(value string, w int, targets []int) bool {
	if targets == nil {
		targets = c.all()
	}
	c.clock++
	v := &Versioned{value, c.clock}
	acks := 0
	for _, i := range targets {
		if !c.Down[i] {
			c.Replicas[i] = v
			acks++
		}
	}
	return acks >= w
}

// Read asks r reachable replicas (a chosen subset, to model "some replicas answered first") and returns the newest
// version seen. ok is false when fewer than r replicas are reachable: CP behaviour, refuse rather than guess.
func (c *Cluster) Read(r int, pick []int) (best *Versioned, ok bool) {
	if pick == nil {
		pick = c.all()
	}
	var answering []int
	for _, i := range pick {
		if !c.Down[i] && len(answering) < r {
			answering = append(answering, i)
		}
	}
	if len(answering) < r {
		return nil, false
	}
	for _, i := range answering {
		if x := c.Replicas[i]; x != nil && (best == nil || x.Version > best.Version) {
			best = x
		}
	}
	return best, true
}
```
:::

:::rust
```rust
use std::collections::HashSet;

#[derive(Clone, Debug, PartialEq)]
struct Versioned { value: String, version: u64 }   // version increases with every write (a logical clock)

#[derive(Debug, PartialEq)]
struct Unavailable;

struct Cluster {
    replicas: Vec<Option<Versioned>>,
    down: HashSet<usize>,   // replicas unreachable from the coordinator (a partition or a crash)
    clock: u64,
}

impl Cluster {
    fn new(n: usize) -> Self { Self { replicas: vec![None; n], down: HashSet::new(), clock: 0 } }

    fn all(&self) -> Vec<usize> { (0..self.replicas.len()).collect() }

    // The coordinator tries the replicas in `targets` (None = all) and succeeds only if at least w reachable ones acknowledge.
    // A write that gets fewer than w acks may still have landed on some replicas, as in real systems.
    fn write(&mut self, value: &str, w: usize, targets: Option<&[usize]>) -> bool {
        self.clock += 1;
        let v = Versioned { value: value.to_string(), version: self.clock };
        let targets = targets.map_or_else(|| self.all(), <[usize]>::to_vec);
        let mut acks = 0;
        for i in targets {
            if !self.down.contains(&i) {
                self.replicas[i] = Some(v.clone());
                acks += 1;
            }
        }
        acks >= w
    }

    // Ask r reachable replicas (a chosen subset, to model "some replicas answered first") and return the newest version seen.
    fn read(&self, r: usize, pick: Option<&[usize]>) -> Result<Option<Versioned>, Unavailable> {
        let pick = pick.map_or_else(|| self.all(), <[usize]>::to_vec);
        let answering: Vec<usize> = pick.into_iter().filter(|i| !self.down.contains(i)).take(r).collect();
        if answering.len() < r {
            return Err(Unavailable);   // CP behaviour: refuse rather than guess
        }
        Ok(answering.iter().filter_map(|&i| self.replicas[i].as_ref()).max_by_key(|x| x.version).cloned())
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.List;
import java.util.concurrent.*;

record Section<T>(boolean ok, T data, String error) {
    static <T> Section<T> ok(T data) { return new Section<>(true, data, null); }
    static <T> Section<T> failed(String error) { return new Section<>(false, null, error); }
}

record Profile(String name) {}
record Order(int id, int total) {}

interface Services {
    Profile profile(String id) throws Exception;
    List<Order> orders(String id) throws Exception;
    List<String> recommendations(String id) throws Exception;
}

record Page(int status, Profile profile, List<Order> orders, List<String> recommendations, boolean degraded, List<String> errors) {}

final class Gateway {
    // Call one downstream with a deadline; a failure becomes a marked-missing section rather than failing the whole page.
    // (In production, also pass the deadline to the HTTP client so the abandoned call is cancelled.)
    static <T> CompletableFuture<Section<T>> section(String name, Callable<T> call, long timeoutMs) {
        return CompletableFuture.supplyAsync(() -> {
                try { return call.call(); } catch (Exception e) { throw new CompletionException(e); }
            })
            .orTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .handle((value, err) -> {
                if (err == null) return Section.ok(value);
                Throwable cause = err instanceof CompletionException && err.getCause() != null ? err.getCause() : err;
                return Section.<T>failed(name + ": " + (cause instanceof TimeoutException ? "timed out after " + timeoutMs + " ms" : cause.getMessage()));
            });
    }

    static Page orderPage(String userId, Services svc) {
        var profile = section("profile", () -> svc.profile(userId), 300);               // in parallel: the latency is the slowest call, not the sum
        var orders = section("orders", () -> svc.orders(userId), 500);
        var recs = section("recommendations", () -> svc.recommendations(userId), 150);   // optional content gets a tight deadline
        Section<Profile> p = profile.join();
        Section<List<Order>> o = orders.join();
        Section<List<String>> r = recs.join();
        // Essential parts fail the request; optional parts degrade it.
        if (!p.ok() || !o.ok()) return new Page(502, null, null, null, false, java.util.stream.Stream.of(p.error(), o.error()).filter(java.util.Objects::nonNull).toList());
        return new Page(200, p.data(), o.data(), r.ok() ? r.data() : List.of(), !r.ok(), List.of());
    }
}
```
:::

:::go
```go
import (
	"context"
	"fmt"
	"sync"
	"time"
)

type Section[T any] struct {
	OK   bool
	Data T
	Err  string
}

type Profile struct{ Name string }
type Order struct{ ID, Total int }

type Services interface {
	Profile(ctx context.Context, id string) (Profile, error)
	Orders(ctx context.Context, id string) ([]Order, error)
	Recommendations(ctx context.Context, id string) ([]string, error)
}

type Page struct {
	Status          int
	Profile         Profile
	Orders          []Order
	Recommendations []string
	Degraded        bool
	Errors          []string
}

// section calls one downstream with a deadline; a failure becomes a marked-missing section rather than failing the whole page.
func section[T any](name string, timeout time.Duration, call func(ctx context.Context) (T, error)) Section[T] {
	ctx, cancel := context.WithTimeout(context.Background(), timeout) // the deadline travels with the call, so the downstream can stop work
	defer cancel()
	data, err := call(ctx)
	if err != nil {
		return Section[T]{Err: fmt.Sprintf("%s: %v", name, err)}
	}
	return Section[T]{OK: true, Data: data}
}

func OrderPage(userID string, svc Services) Page {
	var (
		wg      sync.WaitGroup
		profile Section[Profile]
		orders  Section[[]Order]
		recs    Section[[]string]
	)
	wg.Add(3) // in parallel: the latency is the slowest call, not the sum
	go func() {
		defer wg.Done()
		profile = section("profile", 300*time.Millisecond, func(ctx context.Context) (Profile, error) { return svc.Profile(ctx, userID) })
	}()
	go func() {
		defer wg.Done()
		orders = section("orders", 500*time.Millisecond, func(ctx context.Context) ([]Order, error) { return svc.Orders(ctx, userID) })
	}()
	go func() {
		defer wg.Done()
		recs = section("recommendations", 150*time.Millisecond, func(ctx context.Context) ([]string, error) { return svc.Recommendations(ctx, userID) }) // optional content gets a tight deadline
	}()
	wg.Wait()
	// Essential parts fail the request; optional parts degrade it.
	if !profile.OK || !orders.OK {
		var errs []string
		for _, e := range []string{profile.Err, orders.Err} {
			if e != "" {
				errs = append(errs, e)
			}
		}
		return Page{Status: 502, Errors: errs}
	}
	page := Page{Status: 200, Profile: profile.Data, Orders: orders.Data, Degraded: !recs.OK}
	if recs.OK {
		page.Recommendations = recs.Data
	}
	return page
}
```
:::

:::rust
```rust
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Duration;

#[derive(Clone, Debug, PartialEq)]
struct Profile { name: String }

#[derive(Clone, Debug, PartialEq)]
struct Order { id: u32, total: u32 }

trait Services: Send + Sync {
    fn profile(&self, id: &str) -> Result<Profile, String>;
    fn orders(&self, id: &str) -> Result<Vec<Order>, String>;
    fn recommendations(&self, id: &str) -> Result<Vec<String>, String>;
}

#[derive(Debug)]
struct Page { status: u16, profile: Option<Profile>, orders: Vec<Order>, recommendations: Vec<String>, degraded: bool, errors: Vec<String> }

// Call one downstream with a deadline; a failure becomes a marked-missing section rather than failing the whole page.
// (In production, also pass the deadline to the HTTP client so the abandoned call is cancelled.)
fn section<T: Send + 'static>(name: &str, timeout_ms: u64, call: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || { let _ = tx.send(call()); });
    match rx.recv_timeout(Duration::from_millis(timeout_ms)) {
        Ok(Ok(data)) => Ok(data),
        Ok(Err(e)) => Err(format!("{name}: {e}")),
        Err(_) => Err(format!("{name}: timed out after {timeout_ms} ms")),
    }
}

fn order_page(user_id: &str, svc: &Arc<dyn Services>) -> Page {
    let (profile, orders, recs) = thread::scope(|s| {          // in parallel: the latency is the slowest call, not the sum
        let (a, b, c) = (Arc::clone(svc), Arc::clone(svc), Arc::clone(svc));
        let (ida, idb, idc) = (user_id.to_string(), user_id.to_string(), user_id.to_string());
        let p = s.spawn(move || section("profile", 300, move || a.profile(&ida)));
        let o = s.spawn(move || section("orders", 500, move || b.orders(&idb)));
        let r = s.spawn(move || section("recommendations", 150, move || c.recommendations(&idc)));   // optional content gets a tight deadline
        (p.join().unwrap(), o.join().unwrap(), r.join().unwrap())
    });
    // Essential parts fail the request; optional parts degrade it.
    match (profile, orders) {
        (Ok(profile), Ok(orders)) => {
            let degraded = recs.is_err();
            Page { status: 200, profile: Some(profile), orders, recommendations: recs.unwrap_or_default(), degraded, errors: vec![] }
        }
        (p, o) => Page { status: 502, profile: None, orders: vec![], recommendations: vec![], degraded: false, errors: [p.err(), o.err()].into_iter().flatten().collect() },
    }
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.*;

interface Action<C> { void apply(C ctx) throws Exception; }

record Step<C>(String name, Action<C> run, Action<C> compensate) {}

sealed interface SagaResult permits Completed, Compensated, Stuck {}
record Completed() implements SagaResult {}
record Compensated(String failedStep, String error) implements SagaResult {}
record Stuck(String failedStep, String stuckCompensation) implements SagaResult {}   // needs an alert and a human or a retry job

final class Saga {
    static <C> SagaResult run(List<Step<C>> steps, C ctx, int compensationRetries) {
        Deque<Step<C>> done = new ArrayDeque<>();
        for (Step<C> step : steps) {
            try {
                step.run().apply(ctx);
                done.push(step);                                       // push to the front, so iteration below is already in reverse order
            } catch (Exception err) {
                // undo the completed steps in reverse order; each compensation is retried because it must eventually succeed
                for (Step<C> prior : done) {
                    boolean ok = false;
                    for (int attempt = 0; attempt <= compensationRetries && !ok; attempt++) {
                        try { prior.compensate().apply(ctx); ok = true; } catch (Exception retry) { /* retry; in production, with backoff and persisted saga state */ }
                    }
                    if (!ok) return new Stuck(step.name(), prior.name());
                }
                return new Compensated(step.name(), String.valueOf(err.getMessage()));
            }
        }
        return new Completed();
    }
}
```
:::

:::go
```go
type Step[C any] struct {
	Name       string
	Run        func(ctx C) error
	Compensate func(ctx C) error
}

type SagaResult struct {
	Status            string // "completed", "compensated" or "stuck"
	FailedStep        string
	Error             string
	StuckCompensation string // set when Status is "stuck": needs an alert and a human or a retry job
}

func RunSaga[C any](steps []Step[C], ctx C, compensationRetries int) SagaResult {
	var done []Step[C]
	for _, step := range steps {
		if err := step.Run(ctx); err != nil {
			// undo the completed steps in reverse order; each compensation is retried because it must eventually succeed
			for i := len(done) - 1; i >= 0; i-- {
				prior := done[i]
				ok := false
				for attempt := 0; attempt <= compensationRetries && !ok; attempt++ {
					ok = prior.Compensate(ctx) == nil // retry; in production, with backoff and persisted saga state
				}
				if !ok {
					return SagaResult{Status: "stuck", FailedStep: step.Name, StuckCompensation: prior.Name}
				}
			}
			return SagaResult{Status: "compensated", FailedStep: step.Name, Error: err.Error()}
		}
		done = append(done, step)
	}
	return SagaResult{Status: "completed"}
}
```
:::

:::rust
```rust
type Action<C> = Box<dyn Fn(&mut C) -> Result<(), String>>;

struct Step<C> {
    name: String,
    run: Action<C>,
    compensate: Action<C>,
}

#[derive(Debug, PartialEq)]
enum SagaResult {
    Completed,
    Compensated { failed_step: String, error: String },
    Stuck { failed_step: String, stuck_compensation: String },   // needs an alert and a human or a retry job
}

fn run_saga<C>(steps: &[Step<C>], ctx: &mut C, compensation_retries: u32) -> SagaResult {
    let mut done: Vec<&Step<C>> = Vec::new();
    for step in steps {
        match (step.run)(ctx) {
            Ok(()) => done.push(step),
            Err(error) => {
                // undo the completed steps in reverse order; each compensation is retried because it must eventually succeed
                for prior in done.iter().rev() {
                    // retry; in production, with backoff and persisted saga state
                    let ok = (0..=compensation_retries).any(|_| (prior.compensate)(ctx).is_ok());
                    if !ok {
                        return SagaResult::Stuck { failed_step: step.name.clone(), stuck_compensation: prior.name.clone() };
                    }
                }
                return SagaResult::Compensated { failed_step: step.name.clone(), error };
            }
        }
    }
    SagaResult::Completed
}
```
:::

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

:::nodejs
```ts
export async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(ms) });        // aborts the request and rejects with a TimeoutError
}
```
:::

:::java
```java
import java.net.URI;
import java.net.http.*;
import java.time.Duration;

final class Http {
    // The deadline covers the whole exchange; when it passes, send() throws HttpTimeoutException.
    static HttpResponse<String> fetchWithTimeout(HttpClient client, String url, long ms) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMillis(ms)).GET().build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }
}
```
:::

:::go
```go
import (
	"context"
	"io"
	"net/http"
	"time"
)

// FetchWithTimeout's deadline covers connecting, the response headers and reading the body.
func FetchWithTimeout(url string, d time.Duration) (status int, body string, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel() // releases the timer; the request is aborted with context.DeadlineExceeded when d passes
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return 0, "", err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, "", err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b), err
}
```
:::

:::rust
```rust
use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

// std only, so this speaks plain HTTP/1.0; in real code set .timeout() on a reqwest or hyper client instead.
// The deadline covers connecting, sending and reading the whole response.
fn fetch_with_timeout(addr: &str, path: &str, timeout: Duration) -> io::Result<String> {
    let deadline = Instant::now() + timeout;
    let timed_out = || io::Error::new(io::ErrorKind::TimedOut, format!("timed out after {} ms", timeout.as_millis()));
    let remaining = || deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or_else(timed_out);

    let socket = addr.to_socket_addrs()?.next().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no address"))?;
    let mut stream = TcpStream::connect_timeout(&socket, remaining()?).map_err(|_| timed_out())?;
    stream.write_all(format!("GET {path} HTTP/1.0\r\nHost: {addr}\r\n\r\n").as_bytes())?;
    let mut response = Vec::new();
    let mut chunk = [0u8; 1024];
    loop {
        stream.set_read_timeout(Some(remaining()?))?;     // shrink the timeout as time passes: one deadline for the whole exchange
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => response.extend_from_slice(&chunk[..n]),
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => return Err(timed_out()),
            Err(e) => return Err(e),
        }
    }
    Ok(String::from_utf8_lossy(&response).into_owned())
}
```
:::

### Retries: useful and dangerous

Retry only when it is safe and likely to help: network errors, timeouts, `502/503/504`, `429` (honoring `Retry-After`), and only for idempotent operations (or with an idempotency key). Never blindly retry `400`-class errors or a non-idempotent `POST`. Space retries with exponential backoff and **jitter**, so clients do not retry in lockstep:

:::nodejs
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
:::

:::java
```java
import java.util.function.*;

final class Retry {
    interface Op<T> { T run(int attempt) throws Exception; }

    record Options(int attempts, Predicate<Exception> retryable, LongConsumer sleep, DoubleSupplier rand) {}

    // "Full jitter": uniformly random below the exponential ceiling.
    static long backoff(int attempt, long baseMs, long capMs, DoubleSupplier rand) {
        return (long) Math.floor(rand.getAsDouble() * Math.min(capMs, baseMs * Math.pow(2, attempt)));
    }

    static <T> T retry(Op<T> op, Options opts) throws Exception {
        Exception last = null;
        for (int attempt = 0; attempt < opts.attempts(); attempt++) {
            try { return op.run(attempt); }
            catch (Exception e) {
                last = e;
                if (opts.retryable() != null && !opts.retryable().test(e)) throw e;     // permanent errors are not retried
                if (attempt < opts.attempts() - 1) opts.sleep().accept(backoff(attempt, 100, 10_000, opts.rand()));
            }
        }
        throw last;
    }
}
```
:::

:::go
```go
import (
	"math"
	"time"
)

// Backoff is "full jitter": uniformly random below the exponential ceiling.
func Backoff(attempt int, base, cap time.Duration, rand func() float64) time.Duration {
	ceiling := math.Min(float64(cap), float64(base)*math.Pow(2, float64(attempt)))
	return time.Duration(math.Floor(rand() * ceiling))
}

type RetryOptions struct {
	Attempts  int
	Retryable func(error) bool // nil means every error is retryable
	Sleep     func(time.Duration)
	Rand      func() float64
}

func Retry[T any](op func(attempt int) (T, error), opts RetryOptions) (T, error) {
	var zero T
	var lastErr error
	for attempt := 0; attempt < opts.Attempts; attempt++ {
		result, err := op(attempt)
		if err == nil {
			return result, nil
		}
		lastErr = err
		if opts.Retryable != nil && !opts.Retryable(err) { // permanent errors are not retried
			return zero, err
		}
		if attempt < opts.Attempts-1 {
			opts.Sleep(Backoff(attempt, 100*time.Millisecond, 10*time.Second, opts.Rand))
		}
	}
	return zero, lastErr
}
```
:::

:::rust
```rust
// "Full jitter": uniformly random below the exponential ceiling.
fn backoff(attempt: i32, base_ms: f64, cap_ms: f64, rand: impl Fn() -> f64) -> u64 {
    (rand() * cap_ms.min(base_ms * 2f64.powi(attempt))).floor() as u64
}

fn retry<T, E>(
    attempts: u32,
    retryable: impl Fn(&E) -> bool,
    mut sleep: impl FnMut(u64),
    rand: impl Fn() -> f64,
    mut op: impl FnMut(u32) -> Result<T, E>,
) -> Result<T, E> {
    let mut attempt = 0;
    loop {
        match op(attempt) {
            Ok(value) => return Ok(value),
            Err(e) => {
                if !retryable(&e) { return Err(e); }                  // permanent errors are not retried
                if attempt + 1 >= attempts { return Err(e); }         // out of attempts: surface the last error
                sleep(backoff(attempt as i32, 100.0, 10_000.0, &rand));
                attempt += 1;
            }
        }
    }
}
```
:::

The danger is **retry amplification**: if each of 3 layers retries 3 times, one user request can become 27 calls to the bottom service exactly when it is struggling. Rules: retry at one layer only (usually the one closest to the user or the edge), cap attempts (2 or 3), use a **retry budget** (for example, retries may add at most 10 percent to the request rate), and stop retrying while a circuit breaker is open.

### Circuit breaker

:::nodejs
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
:::

:::java
```java
import java.util.concurrent.Callable;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class CircuitBreaker {
    enum State { CLOSED, OPEN, HALF_OPEN }

    record Options(int failureThreshold, long resetTimeoutMs, int halfOpenTrials) {}

    static final class CircuitOpenException extends RuntimeException {
        CircuitOpenException() { super("circuit open"); }
    }

    private final Options opts;
    private final LongSupplier now;
    private State state = State.CLOSED;
    private int failures = 0, trialsInFlight = 0;
    private long openedAt = 0;

    CircuitBreaker(Options opts, LongSupplier now) { this.opts = opts; this.now = now; }

    synchronized State current() { return state; }

    <T> T call(Callable<T> op, Supplier<T> fallback) throws Exception {
        if (!admit()) return reject(fallback);
        try {
            T result = op.call();                                   // the call itself runs outside the lock
            onSuccess();
            return result;
        } catch (Exception e) {
            onFailure();
            if (fallback != null) return fallback.get();
            throw e;
        }
    }

    private synchronized boolean admit() {
        if (state == State.OPEN) {
            if (now.getAsLong() - openedAt >= opts.resetTimeoutMs()) { state = State.HALF_OPEN; trialsInFlight = 0; }   // cool-down over: probe
            else return false;                                      // fail fast: no waiting, no load on the dependency
        }
        if (state == State.HALF_OPEN) {
            if (trialsInFlight >= opts.halfOpenTrials()) return false;   // only a few probes at a time
            trialsInFlight++;
        }
        return true;
    }

    private <T> T reject(Supplier<T> fallback) {
        if (fallback != null) return fallback.get();
        throw new CircuitOpenException();
    }

    private synchronized void onSuccess() { failures = 0; if (state == State.HALF_OPEN) state = State.CLOSED; trialsInFlight = 0; }

    private synchronized void onFailure() {
        if (state == State.HALF_OPEN) { trip(); return; }           // the probe failed: back to open for another cool-down
        if (++failures >= opts.failureThreshold()) trip();
    }

    private void trip() { state = State.OPEN; openedAt = now.getAsLong(); failures = 0; trialsInFlight = 0; }
}
```
:::

:::go
```go
import (
	"errors"
	"sync"
)

type State int

const (
	Closed State = iota
	Open
	HalfOpen
)

var ErrCircuitOpen = errors.New("circuit open")

type BreakerOptions struct {
	FailureThreshold int
	ResetTimeoutMs   int64
	HalfOpenTrials   int
}

type CircuitBreaker struct {
	mu                            sync.Mutex
	opts                          BreakerOptions
	now                           func() int64
	state                         State
	failures, trialsInFlight      int
	openedAt                      int64
}

func NewCircuitBreaker(opts BreakerOptions, now func() int64) *CircuitBreaker {
	return &CircuitBreaker{opts: opts, now: now}
}

func (b *CircuitBreaker) Current() State { b.mu.Lock(); defer b.mu.Unlock(); return b.state }

// Call runs op through the breaker. fallback may be nil.
func Call[T any](b *CircuitBreaker, op func() (T, error), fallback func() T) (T, error) {
	if !b.admit() {
		return reject(fallback)
	}
	result, err := op() // the call itself runs outside the lock
	if err != nil {
		b.onFailure()
		if fallback != nil {
			return fallback(), nil
		}
		return result, err
	}
	b.onSuccess()
	return result, nil
}

func reject[T any](fallback func() T) (T, error) {
	if fallback != nil {
		return fallback(), nil
	}
	var zero T
	return zero, ErrCircuitOpen
}

func (b *CircuitBreaker) admit() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.state == Open {
		if b.now()-b.openedAt >= b.opts.ResetTimeoutMs {
			b.state, b.trialsInFlight = HalfOpen, 0 // cool-down over: probe
		} else {
			return false // fail fast: no waiting, no load on the dependency
		}
	}
	if b.state == HalfOpen {
		if b.trialsInFlight >= b.opts.HalfOpenTrials {
			return false // only a few probes at a time
		}
		b.trialsInFlight++
	}
	return true
}

func (b *CircuitBreaker) onSuccess() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.failures = 0
	if b.state == HalfOpen {
		b.state = Closed
	}
	b.trialsInFlight = 0
}

func (b *CircuitBreaker) onFailure() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.state == HalfOpen { // the probe failed: back to open for another cool-down
		b.trip()
		return
	}
	if b.failures++; b.failures >= b.opts.FailureThreshold {
		b.trip()
	}
}

func (b *CircuitBreaker) trip() {
	b.state, b.openedAt, b.failures, b.trialsInFlight = Open, b.now(), 0, 0
}
```
:::

:::rust
```rust
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq)]
enum State { Closed, Open, HalfOpen }

struct BreakerOptions { failure_threshold: u32, reset_timeout_ms: u64, half_open_trials: u32 }

#[derive(Debug, PartialEq)]
enum CallError<E> { CircuitOpen, Failed(E) }

struct Inner { state: State, failures: u32, trials_in_flight: u32, opened_at: u64 }

struct CircuitBreaker<N: Fn() -> u64> { opts: BreakerOptions, now: N, inner: Mutex<Inner> }

impl<N: Fn() -> u64> CircuitBreaker<N> {
    fn new(opts: BreakerOptions, now: N) -> Self {
        Self { opts, now, inner: Mutex::new(Inner { state: State::Closed, failures: 0, trials_in_flight: 0, opened_at: 0 }) }
    }

    fn current(&self) -> State { self.inner.lock().unwrap().state }

    fn call<T, E>(&self, op: impl FnOnce() -> Result<T, E>, fallback: Option<&dyn Fn() -> T>) -> Result<T, CallError<E>> {
        if !self.admit() {
            return match fallback { Some(f) => Ok(f()), None => Err(CallError::CircuitOpen) };
        }
        match op() {                                                   // the call itself runs outside the lock
            Ok(v) => { self.on_success(); Ok(v) }
            Err(e) => {
                self.on_failure();
                match fallback { Some(f) => Ok(f()), None => Err(CallError::Failed(e)) }
            }
        }
    }

    fn admit(&self) -> bool {
        let mut s = self.inner.lock().unwrap();
        if s.state == State::Open {
            if (self.now)() - s.opened_at >= self.opts.reset_timeout_ms { s.state = State::HalfOpen; s.trials_in_flight = 0; }   // cool-down over: probe
            else { return false; }                                     // fail fast: no waiting, no load on the dependency
        }
        if s.state == State::HalfOpen {
            if s.trials_in_flight >= self.opts.half_open_trials { return false; }   // only a few probes at a time
            s.trials_in_flight += 1;
        }
        true
    }

    fn on_success(&self) {
        let mut s = self.inner.lock().unwrap();
        s.failures = 0;
        if s.state == State::HalfOpen { s.state = State::Closed; }
        s.trials_in_flight = 0;
    }

    fn on_failure(&self) {
        let mut s = self.inner.lock().unwrap();
        if s.state == State::HalfOpen { self.trip(&mut s); return; }   // the probe failed: back to open for another cool-down
        s.failures += 1;
        if s.failures >= self.opts.failure_threshold { self.trip(&mut s); }
    }

    fn trip(&self, s: &mut Inner) { *s = Inner { state: State::Open, failures: 0, trials_in_flight: 0, opened_at: (self.now)() }; }
}
```
:::

Closed: calls pass and failures are counted (consecutive here; production breakers use a failure rate over a sliding window and a minimum call volume, so a single error among five calls does not trip it). Open: calls fail immediately. Half-open: after the cool-down a limited number of trial calls decide whether to close. Count only the failures that mean the dependency is unhealthy (timeouts, connection errors, 5xx), not client errors like `404`. Expose the state in metrics and alert when it opens.

### Bulkhead

Named after the watertight compartments of a ship: limit how much of your capacity one dependency can consume, so its failure floods only its own compartment.

:::nodejs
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
:::

:::java
```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

final class Bulkhead {
    static final class BulkheadFullException extends RuntimeException {
        BulkheadFullException() { super("bulkhead full"); }
    }

    private final Semaphore slots;
    private final int maxQueue;
    private final AtomicInteger waiting = new AtomicInteger();

    Bulkhead(int maxConcurrent, int maxQueue) { this.slots = new Semaphore(maxConcurrent, true); this.maxQueue = maxQueue; }

    int waiting() { return waiting.get(); }

    <T> T run(Callable<T> op) throws Exception {
        if (!slots.tryAcquire()) {
            if (waiting.incrementAndGet() > maxQueue) { waiting.decrementAndGet(); throw new BulkheadFullException(); }   // shed load instead of queueing without limit
            try { slots.acquire(); } finally { waiting.decrementAndGet(); }
        }
        try { return op.call(); }
        finally { slots.release(); }                                 // let the next waiter in
    }
}
```
:::

:::go
```go
import (
	"errors"
	"sync/atomic"
)

var ErrBulkheadFull = errors.New("bulkhead full")

type Bulkhead struct {
	slots    chan struct{} // a buffered channel is a counting semaphore
	maxQueue int32
	waiting  atomic.Int32
}

func NewBulkhead(maxConcurrent, maxQueue int) *Bulkhead {
	return &Bulkhead{slots: make(chan struct{}, maxConcurrent), maxQueue: int32(maxQueue)}
}

func (b *Bulkhead) Waiting() int { return int(b.waiting.Load()) }

func (b *Bulkhead) Run(op func() error) error {
	select {
	case b.slots <- struct{}{}:
	default:
		if b.waiting.Add(1) > b.maxQueue { // shed load instead of queueing without limit
			b.waiting.Add(-1)
			return ErrBulkheadFull
		}
		b.slots <- struct{}{} // wait for a slot
		b.waiting.Add(-1)
	}
	defer func() { <-b.slots }() // let the next waiter in
	return op()
}
```
:::

:::rust
```rust
use std::sync::Condvar;

#[derive(Debug, PartialEq)]
struct BulkheadFull;

struct Bulkhead { max_concurrent: usize, max_queue: usize, state: Mutex<(usize, usize)>, freed: Condvar }   // state = (active, waiting)

impl Bulkhead {
    fn new(max_concurrent: usize, max_queue: usize) -> Self { Self { max_concurrent, max_queue, state: Mutex::new((0, 0)), freed: Condvar::new() } }

    fn waiting(&self) -> usize { self.state.lock().unwrap().1 }

    fn run<T>(&self, op: impl FnOnce() -> T) -> Result<T, BulkheadFull> {
        let mut s = self.state.lock().unwrap();
        if s.0 >= self.max_concurrent {
            if s.1 >= self.max_queue { return Err(BulkheadFull); }     // shed load instead of queueing without limit
            s.1 += 1;
            while s.0 >= self.max_concurrent { s = self.freed.wait(s).unwrap(); }
            s.1 -= 1;
        }
        s.0 += 1;
        drop(s);
        struct Release<'a>(&'a Bulkhead);                              // frees the slot even if op panics
        impl Drop for Release<'_> {
            fn drop(&mut self) { self.0.state.lock().unwrap().0 -= 1; self.0.freed.notify_one(); }   // let the next waiter in
        }
        let _slot = Release(self);
        Ok(op())
    }
}
```
:::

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

## Design Airbnb search: geo candidates, live availability and ranking under 300 ms without scanning every calendar
<!--
id: design-airbnb-search
level: lead
tags: system design, search, geo index, availability, bitset, ranking, elasticsearch, caching, marketplace
minutes: 35
-->

> [!PROMPT]
> A guest searches "Lisbon, 3 nights, 4 guests" and expects results in under 300 ms across millions of listings, each with a live availability calendar. How do you combine geo search, date availability and ranking without checking every calendar on every query? Walk through the data model, the query path, how availability stays fresh, and what you would measure.

> [!HINT]
> - Which filter removes the most listings first, and which one is cheapest to evaluate?
> - Can the availability of one listing for one night be a single bit? What does a date range check cost then?
> - Which parts of the result may be slightly stale, and which must be exact before money moves?

> [!TLDR]
> Search is a funnel. First a geo index narrows millions of listings to thousands (a map viewport or a city boundary turned into cells such as geohash, S2 or H3, or a geo query in a search engine). Then cheap filters (guests, room type, price band) shrink it again. Availability is checked next, from a compact per-listing bitmap (one bit per night) that sits in memory next to the index, so a three-night check is a few bit operations instead of a database query. Only the surviving few hundred candidates are ranked (a learned or hand-tuned score from quality, price, reviews and personalisation) and the top page is returned. The availability in search is allowed to be a little stale because the booking flow re-checks it with a transaction before taking payment, so you can update the index asynchronously from booking events. Measure p99 latency per stage, the fraction of results that fail the final check ("ghost availability"), and cache hit rate.

### Clarify first

- **Scale:** how many listings (millions), searches per second (thousands to tens of thousands), bookings per second (far fewer, tens to hundreds). Reads dominate by orders of magnitude, so the design optimises reads and accepts more work on writes.
- **Freshness:** how stale may availability be? A few seconds is fine if checkout re-validates; zero staleness is impossible at this scale and not needed.
- **Dates are optional:** "flexible dates" and "anywhere" searches skip the availability stage and rank by geo and quality only.
- **What the result page needs:** price for these exact dates (nightly price, cleaning fee, taxes), photos, rating, a map pin. Price depends on dates, so it is computed (or looked up) per candidate, not stored on the listing document alone.

### The funnel

```text
query (Lisbon, 3 nights, 4 guests)
  │
  ▼
1. Geo: city polygon / map viewport → set of cells     ~ millions → ~20k listings
  │
  ▼
2. Static filters: guests >= 4, room type, amenities    ~ 20k → ~8k      (inverted index / doc values)
  │
  ▼
3. Availability: bitmap check for the 3 nights          ~ 8k → ~1.5k     (in memory, a few ns each)
  │
  ▼
4. Ranking: score, personalisation, diversity           ~ 1.5k → top 20-50
  │
  ▼
5. Hydrate: price for the dates, photos, rating         (cache + price service, only for the page shown)
```

Each stage is chosen so that the cheapest, most selective filters come first and the expensive work (ranking models, price lookups) only ever sees a small set.

### Data model

- **Listing document** in a search engine (Elasticsearch, OpenSearch or a purpose-built index): location (geo point), capacity, room type, amenities, static quality score, review aggregates. Sharded by geography so that a city query touches a few shards, not all of them.
- **Availability bitmap** per listing: one bit per night for the next 12 to 24 months (365 bits is under 50 bytes; ten million listings fit in about half a gigabyte). Bit set means the night is booked or blocked. It lives in memory on the search nodes (or as a doc-values field in the engine) and is updated by a stream of booking and calendar events.
- **Source of truth** is the booking database (see the booking flow question). The bitmap is a derived, rebuildable projection of it.

### The core of the query path

A small, runnable model: a grid of geo cells, one availability bitmap per listing, and a top-k selection over the survivors.

:::nodejs
```ts
interface Listing {
  id: number;
  lat: number;
  lng: number;
  maxGuests: number;
  score: number; // precomputed quality score, higher is better
}

const CELL_DEGREES = 0.05; // about 5 km; production systems use geohash, S2 or H3 cells
const cellOf = (v: number): number => Math.floor(v / CELL_DEGREES);

/** One bit per night: bit set = booked or blocked. Night 0 is `originDay`. */
class AvailabilityIndex {
  private readonly bits = new Map<number, Uint32Array>();
  constructor(private readonly horizon = 365) {}

  private row(listingId: number): Uint32Array {
    let row = this.bits.get(listingId);
    if (!row) this.bits.set(listingId, (row = new Uint32Array(Math.ceil(this.horizon / 32))));
    return row;
  }

  block(listingId: number, startNight: number, nights: number): void {
    const row = this.row(listingId);
    for (let n = startNight; n < startNight + nights && n < this.horizon; n++) row[n >> 5]! |= 1 << (n & 31);
  }

  isFree(listingId: number, startNight: number, nights: number): boolean {
    if (startNight < 0 || startNight + nights > this.horizon) return false; // outside the window we hold: treat as unknown, so not bookable
    const row = this.bits.get(listingId);
    if (!row) return true; // never blocked
    for (let n = startNight; n < startNight + nights; n++) if ((row[n >> 5]! >>> (n & 31)) & 1) return false;
    return true;
  }
}

class ListingSearch {
  private readonly byCell = new Map<string, Listing[]>();
  constructor(listings: Listing[], private readonly availability: AvailabilityIndex) {
    for (const l of listings) {
      const key = `${cellOf(l.lat)}:${cellOf(l.lng)}`;
      (this.byCell.get(key) ?? this.byCell.set(key, []).get(key)!).push(l);
    }
  }

  /** The 3x3 block of cells around the point, filtered by capacity and dates, best score first. */
  search(lat: number, lng: number, startNight: number, nights: number, guests: number, limit: number): Listing[] {
    const cx = cellOf(lat);
    const cy = cellOf(lng);
    const found: Listing[] = [];
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const l of this.byCell.get(`${x}:${y}`) ?? []) {
          if (l.maxGuests >= guests && this.availability.isFree(l.id, startNight, nights)) found.push(l);
        }
      }
    }
    found.sort((a, b) => b.score - a.score || a.id - b.id); // production: a bounded heap of size `limit`
    return found.slice(0, limit);
  }
}
```
:::

:::java
```java
import java.util.*;

record Listing(int id, double lat, double lng, int maxGuests, double score) {}

final class AvailabilityIndex {
    private final Map<Integer, long[]> bits = new HashMap<>();
    private final int horizon;

    AvailabilityIndex(int horizon) { this.horizon = horizon; }

    /** One bit per night: bit set = booked or blocked. */
    void block(int listingId, int startNight, int nights) {
        long[] row = bits.computeIfAbsent(listingId, id -> new long[(horizon + 63) / 64]);
        for (int n = startNight; n < startNight + nights && n < horizon; n++) row[n >> 6] |= 1L << (n & 63);
    }

    boolean isFree(int listingId, int startNight, int nights) {
        if (startNight < 0 || startNight + nights > horizon) return false; // outside the window we hold: not bookable
        long[] row = bits.get(listingId);
        if (row == null) return true; // never blocked
        for (int n = startNight; n < startNight + nights; n++) if ((row[n >> 6] >>> (n & 63) & 1L) != 0) return false;
        return true;
    }
}

final class ListingSearch {
    private static final double CELL_DEGREES = 0.05;
    private final Map<Long, List<Listing>> byCell = new HashMap<>();
    private final AvailabilityIndex availability;

    ListingSearch(List<Listing> listings, AvailabilityIndex availability) {
        this.availability = availability;
        for (Listing l : listings) byCell.computeIfAbsent(key(cellOf(l.lat()), cellOf(l.lng())), k -> new ArrayList<>()).add(l);
    }

    static int cellOf(double v) { return (int) Math.floor(v / CELL_DEGREES); }
    private static long key(int x, int y) { return ((long) x << 32) ^ (y & 0xffffffffL); }

    /** The 3x3 block of cells around the point, filtered by capacity and dates, best score first. */
    List<Listing> search(double lat, double lng, int startNight, int nights, int guests, int limit) {
        int cx = cellOf(lat), cy = cellOf(lng);
        List<Listing> found = new ArrayList<>();
        for (int x = cx - 1; x <= cx + 1; x++)
            for (int y = cy - 1; y <= cy + 1; y++)
                for (Listing l : byCell.getOrDefault(key(x, y), List.of()))
                    if (l.maxGuests() >= guests && availability.isFree(l.id(), startNight, nights)) found.add(l);
        found.sort(Comparator.comparingDouble(Listing::score).reversed().thenComparingInt(Listing::id)); // production: bounded heap of size limit
        return found.subList(0, Math.min(limit, found.size()));
    }
}
```
:::

:::go
```go
import (
	"math"
	"sort"
)

type Listing struct {
	ID        int
	Lat, Lng  float64
	MaxGuests int
	Score     float64 // precomputed quality score, higher is better
}

const cellDegrees = 0.05 // about 5 km; production systems use geohash, S2 or H3 cells

func cellOf(v float64) int { return int(math.Floor(v / cellDegrees)) }

// AvailabilityIndex keeps one bit per night: bit set = booked or blocked.
type AvailabilityIndex struct {
	horizon int
	bits    map[int][]uint64
}

func NewAvailabilityIndex(horizon int) *AvailabilityIndex {
	return &AvailabilityIndex{horizon: horizon, bits: map[int][]uint64{}}
}

func (a *AvailabilityIndex) Block(listingID, startNight, nights int) {
	row, ok := a.bits[listingID]
	if !ok {
		row = make([]uint64, (a.horizon+63)/64)
		a.bits[listingID] = row
	}
	for n := startNight; n < startNight+nights && n < a.horizon; n++ {
		row[n>>6] |= 1 << (n & 63)
	}
}

func (a *AvailabilityIndex) IsFree(listingID, startNight, nights int) bool {
	if startNight < 0 || startNight+nights > a.horizon {
		return false // outside the window we hold: not bookable
	}
	row, ok := a.bits[listingID]
	if !ok {
		return true // never blocked
	}
	for n := startNight; n < startNight+nights; n++ {
		if row[n>>6]>>(n&63)&1 == 1 {
			return false
		}
	}
	return true
}

type cellKey struct{ x, y int }

type ListingSearch struct {
	byCell       map[cellKey][]Listing
	availability *AvailabilityIndex
}

func NewListingSearch(listings []Listing, availability *AvailabilityIndex) *ListingSearch {
	s := &ListingSearch{byCell: map[cellKey][]Listing{}, availability: availability}
	for _, l := range listings {
		k := cellKey{cellOf(l.Lat), cellOf(l.Lng)}
		s.byCell[k] = append(s.byCell[k], l)
	}
	return s
}

// Search looks at the 3x3 block of cells around the point, filters by capacity and dates, best score first.
func (s *ListingSearch) Search(lat, lng float64, startNight, nights, guests, limit int) []Listing {
	cx, cy := cellOf(lat), cellOf(lng)
	var found []Listing
	for x := cx - 1; x <= cx+1; x++ {
		for y := cy - 1; y <= cy+1; y++ {
			for _, l := range s.byCell[cellKey{x, y}] {
				if l.MaxGuests >= guests && s.availability.IsFree(l.ID, startNight, nights) {
					found = append(found, l)
				}
			}
		}
	}
	sort.Slice(found, func(i, j int) bool { // production: a bounded heap of size limit
		if found[i].Score != found[j].Score {
			return found[i].Score > found[j].Score
		}
		return found[i].ID < found[j].ID
	})
	if len(found) > limit {
		found = found[:limit]
	}
	return found
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Clone, Debug)]
struct Listing {
    id: u32,
    lat: f64,
    lng: f64,
    max_guests: u32,
    score: f64, // precomputed quality score, higher is better
}

const CELL_DEGREES: f64 = 0.05; // about 5 km; production systems use geohash, S2 or H3 cells

fn cell_of(v: f64) -> i32 {
    (v / CELL_DEGREES).floor() as i32
}

/// One bit per night: bit set = booked or blocked.
struct AvailabilityIndex {
    horizon: usize,
    bits: HashMap<u32, Vec<u64>>,
}

impl AvailabilityIndex {
    fn new(horizon: usize) -> Self {
        Self { horizon, bits: HashMap::new() }
    }

    fn block(&mut self, listing_id: u32, start_night: usize, nights: usize) {
        let words = (self.horizon + 63) / 64;
        let row = self.bits.entry(listing_id).or_insert_with(|| vec![0; words]);
        for n in start_night..(start_night + nights).min(self.horizon) {
            row[n >> 6] |= 1 << (n & 63);
        }
    }

    fn is_free(&self, listing_id: u32, start_night: usize, nights: usize) -> bool {
        if start_night + nights > self.horizon {
            return false; // outside the window we hold: not bookable
        }
        match self.bits.get(&listing_id) {
            None => true, // never blocked
            Some(row) => (start_night..start_night + nights).all(|n| (row[n >> 6] >> (n & 63)) & 1 == 0),
        }
    }
}

struct ListingSearch<'a> {
    by_cell: HashMap<(i32, i32), Vec<Listing>>,
    availability: &'a AvailabilityIndex,
}

impl<'a> ListingSearch<'a> {
    fn new(listings: &[Listing], availability: &'a AvailabilityIndex) -> Self {
        let mut by_cell: HashMap<(i32, i32), Vec<Listing>> = HashMap::new();
        for l in listings {
            by_cell.entry((cell_of(l.lat), cell_of(l.lng))).or_default().push(l.clone());
        }
        Self { by_cell, availability }
    }

    /// The 3x3 block of cells around the point, filtered by capacity and dates, best score first.
    fn search(&self, lat: f64, lng: f64, start_night: usize, nights: usize, guests: u32, limit: usize) -> Vec<&Listing> {
        let (cx, cy) = (cell_of(lat), cell_of(lng));
        let mut found: Vec<&Listing> = Vec::new();
        for x in cx - 1..=cx + 1 {
            for y in cy - 1..=cy + 1 {
                if let Some(list) = self.by_cell.get(&(x, y)) {
                    found.extend(list.iter().filter(|l| l.max_guests >= guests && self.availability.is_free(l.id, start_night, nights)));
                }
            }
        }
        // production: a bounded heap of size `limit`
        found.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap().then(a.id.cmp(&b.id)));
        found.truncate(limit);
        found
    }
}
```
:::

Order of the filters matters: the capacity check is a field comparison and the bitmap check touches a small array, so both run before any ranking. In production the geo stage is the engine's geo query, the static filters are an inverted index, and ranking is a model scored on the survivors only.

### Keeping availability fresh without scanning calendars

- **Event stream, not polling:** every booking, cancellation, host block and calendar sync emits an event (through a log such as Kafka). Search nodes consume it and flip bits; the update touches one row.
- **Staleness is bounded and harmless:** a result may show a listing that was just booked. The booking flow re-checks inside a transaction, so the worst case is a "no longer available" message. Track the rate of those failures; if it grows, tighten the event pipeline.
- **Rebuild path:** a bitmap can always be recomputed from bookings, so a node that restarts loads a snapshot and replays the stream from its last offset.

### Ranking

Ranking is a separate service called with a few hundred candidates and a feature vector (price for these dates, review score, distance to the map centre, host quality, the guest's history). Keep it off the critical path of the cheap stages and give it its own latency budget, for example 50 ms. Always have a fallback (the static score) if the model service is slow, and add diversity rules so the first page is not fifty near-identical flats.

### Latency budget

| Stage | Target (p99) |
|---|---|
| Edge, auth, request parsing | 20 ms |
| Geo and static filters (engine, sharded) | 60 ms |
| Availability bitmap check on survivors | 10 ms |
| Ranking model | 50 ms |
| Price lookup and hydration for one page | 60 ms |
| Merge, serialise, network | 40 ms |

A scatter-gather over shards is as slow as its slowest shard, so use per-shard timeouts and return a partial but well-ranked page rather than waiting for stragglers. Cache whole result pages for popular (city, dates, guests) combinations for a short time, and cache the geo-and-filter stage separately because it does not depend on dates.

### Trade-offs and alternatives

- **Availability inside the search engine vs a separate store:** in-engine is simplest and fastest to filter but makes every calendar change a document update; a side bitmap keeps updates cheap. The usual answer is a side structure (or doc values) updated from the stream.
- **Cells vs R-trees/quadtrees:** fixed cells are trivial to shard and cache; hierarchical cells (S2, H3) handle density differences between a city centre and the countryside.
- **Exactness:** the funnel is exact on geo and capacity, eventually consistent on availability and price. Be explicit about which stage guarantees what.

### Follow-ups

- **"Flexible dates (a weekend any time next month)?"** Precompute, per listing, the longest free run per week, or test several date windows with the same bitmap using shifts and masks.
- **"A map search while the user pans?"** The viewport is converted to cells; reuse cached candidate sets per cell and only recompute availability.
- **"How do you shard?"** By geography so that one city is a few shards. Very hot regions are split further and replicated for reads.
- **"How do you roll out a new ranking model safely?"** Shadow-score, then A/B test with guardrail metrics (booking conversion, latency, "no longer available" rate).

### References

- Elasticsearch and OpenSearch documentation: geo queries and doc values.
- S2 Geometry and H3 (Uber) documentation: hierarchical spatial cells.
- Airbnb Engineering blog: posts on search ranking and the evolution of its search architecture.

This is one of a set of Airbnb system design and backend questions a reader shared. The cell sizes, latency budget and stage selectivities are illustrative, not Airbnb's real numbers. The bitmap and search code was run in all four languages against a brute-force check that uses a plain set of booked nights: 600 random searches over 4,000 listings returned identical results.

## Design the booking flow so two guests can never book overlapping dates, even when both click Reserve in the same second
<!--
id: design-booking-no-double-booking
level: lead
tags: system design, booking, concurrency, double booking, exclusion constraint, idempotency, postgres, locking, marketplace
minutes: 30
-->

> [!PROMPT]
> Two guests click "Reserve" for the same listing and overlapping dates in the same second. Design the booking flow so the listing can never be double booked, without locking the entire calendar. Cover the data model, what the database enforces, how you handle the payment step, retries, and what the losing guest sees.

> [!HINT]
> - Where exactly is the race: between the availability check and the insert, or somewhere else?
> - Can the database itself refuse an overlapping row, so that no application code has to get it right?
> - The payment takes seconds. Do you hold anything while it runs?

> [!TLDR]
> The bug is check-then-act: both requests read "free" and both insert. Never rely on the read. Make the write itself the arbiter, in one atomic step per listing. In PostgreSQL that is an exclusion constraint on (listing, date range) that rejects any overlapping row, so exactly one insert wins and the other fails with a constraint error you turn into "these dates were just booked". Lock granularity is one listing's date range, never the whole calendar: different listings never contend, and non-overlapping ranges of the same listing do not conflict. Because payment is slow, do not hold a database lock across it: insert a short-lived hold (status `held` with an expiry) first, take payment, then confirm the hold, and let an expiry job release abandoned holds. Make every step idempotent with a client-supplied key so retries and double clicks create one booking.

### Where the race is

```text
Request A                       Request B
read overlapping bookings  →    read overlapping bookings    both see none
(none, so it is free)           (none, so it is free)
insert booking             →    insert booking               both succeed: double booking
```

Any design that reads availability in application code and then writes in a separate step has this window, however small. Caches make it worse (a cached "free" is stale by definition), and more servers or threads make it more likely. The fix is not "check twice"; it is to make the check and the write one atomic operation that the database decides.

### Let the database enforce it

PostgreSQL can reject overlapping ranges for the same listing directly:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE bookings (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  listing_id  bigint      NOT NULL,
  stay        daterange   NOT NULL,                 -- [check_in, check_out): the checkout day is free for the next guest
  guest_id    bigint      NOT NULL,
  status      text        NOT NULL CHECK (status IN ('held', 'confirmed', 'cancelled', 'expired')),
  hold_until  timestamptz,
  request_key text        NOT NULL UNIQUE,          -- idempotency key from the client
  EXCLUDE USING gist (listing_id WITH =, stay WITH &&) WHERE (status IN ('held', 'confirmed'))
);

-- Reserve: one statement, atomic. A second overlapping insert fails with SQLSTATE 23P01 (exclusion_violation).
INSERT INTO bookings (listing_id, stay, guest_id, status, hold_until, request_key)
VALUES ($1, daterange($2, $3, '[)'), $4, 'held', now() + interval '10 minutes', $5)
ON CONFLICT (request_key) DO NOTHING;
```

The constraint is backed by a GiST index, so it checks only rows of the same listing that overlap the new range. Rows with other statuses (cancelled, expired) are excluded by the `WHERE` clause, so cancelling frees the dates. Half-open ranges (`[)`) make back-to-back stays legal.

If the database cannot do this (a key-value store, for example), model the calendar as one row per listing per night with a unique key on (listing, night) and insert all nights of the stay in one transaction: a conflict on any night aborts the whole booking. The idea is the same: a uniqueness rule that the storage engine enforces.

### The same idea in application code

The runnable model below shows the bug and the fix without a database. `NaiveCalendar` reads, waits (the database round trip) and writes. `Calendar` makes the check and the insert one critical section **per listing**, which is what the constraint gives you for free.

:::nodejs
```ts
interface Booking {
  listingId: number;
  start: number; // night index, inclusive
  end: number; // night index, exclusive
  guest: string;
}

const overlaps = (a: Booking, b: Booking): boolean => a.start < b.end && b.start < a.end;
const roundTrip = (): Promise<void> => new Promise((resolve) => setImmediate(resolve)); // stands in for a network call

/** The bug: the check and the write are separate steps, so two requests can both pass the check. */
class NaiveCalendar {
  readonly bookings: Booking[] = [];
  async reserve(b: Booking): Promise<boolean> {
    const taken = this.bookings.some((x) => x.listingId === b.listingId && overlaps(x, b));
    await roundTrip();
    if (taken) return false;
    this.bookings.push(b);
    return true;
  }
}

/** The fix: check and insert happen inside one critical section per listing. Other listings never wait. */
class Calendar {
  private readonly byListing = new Map<number, Booking[]>();
  private readonly tails = new Map<number, Promise<unknown>>();

  reserve(b: Booking): Promise<boolean> {
    const previous = this.tails.get(b.listingId) ?? Promise.resolve();
    const result = previous.then(async () => {
      const list = this.byListing.get(b.listingId) ?? [];
      if (list.some((x) => overlaps(x, b))) return false;
      await roundTrip(); // the insert itself; nobody else can slip in because they are queued behind us
      list.push(b);
      this.byListing.set(b.listingId, list);
      return true;
    });
    this.tails.set(b.listingId, result.catch(() => undefined));
    return result;
  }

  all(): Booking[] {
    return [...this.byListing.values()].flat();
  }
}
```
:::

:::java
```java
import java.util.*;
import java.util.concurrent.*;

record Booking(int listingId, int start, int end, String guest) { // nights [start, end)
    boolean overlaps(Booking o) { return start < o.end && o.start < end; }
}

final class Pause {
    static void roundTrip() { try { Thread.sleep(1); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } } // stands in for a network call
}

/** The bug: the check and the write are separate steps, so two requests can both pass the check. */
final class NaiveCalendar {
    final List<Booking> bookings = new CopyOnWriteArrayList<>();

    boolean reserve(Booking b) {
        boolean taken = bookings.stream().anyMatch(x -> x.listingId() == b.listingId() && x.overlaps(b));
        Pause.roundTrip();
        if (taken) return false;
        bookings.add(b);
        return true;
    }
}

/** The fix: check and insert are one atomic step per listing. compute() runs the function atomically for one key. */
final class Calendar {
    private final ConcurrentHashMap<Integer, List<Booking>> byListing = new ConcurrentHashMap<>();

    boolean reserve(Booking b) {
        boolean[] accepted = {false};
        byListing.compute(b.listingId(), (id, list) -> {
            List<Booking> next = list == null ? new ArrayList<>() : list;
            if (next.stream().noneMatch(b::overlaps)) {
                Pause.roundTrip(); // the insert itself; other writers of this listing wait, other listings do not
                next.add(b);
                accepted[0] = true;
            }
            return next;
        });
        return accepted[0];
    }

    List<Booking> all() { return byListing.values().stream().flatMap(List::stream).toList(); }
}
```
:::

:::go
```go
import (
	"sync"
	"time"
)

type Booking struct {
	ListingID  int
	Start, End int // nights [Start, End)
	Guest      string
}

func (b Booking) Overlaps(o Booking) bool { return b.Start < o.End && o.Start < b.End }

func roundTrip() { time.Sleep(time.Millisecond) } // stands in for a network call

// NaiveCalendar is the bug: the check and the write are separate steps, so two requests can both pass the check.
// (The mutex only protects the slice's memory, not the business rule.)
type NaiveCalendar struct {
	mu       sync.Mutex
	Bookings []Booking
}

func (c *NaiveCalendar) Reserve(b Booking) bool {
	c.mu.Lock()
	taken := false
	for _, x := range c.Bookings {
		if x.ListingID == b.ListingID && x.Overlaps(b) {
			taken = true
		}
	}
	c.mu.Unlock()
	roundTrip()
	if taken {
		return false
	}
	c.mu.Lock()
	c.Bookings = append(c.Bookings, b)
	c.mu.Unlock()
	return true
}

type listingCalendar struct {
	mu       sync.Mutex
	bookings []Booking
}

// Calendar is the fix: check and insert are one critical section per listing. Other listings never wait.
type Calendar struct {
	mu       sync.Mutex
	listings map[int]*listingCalendar
}

func NewCalendar() *Calendar { return &Calendar{listings: map[int]*listingCalendar{}} }

func (c *Calendar) forListing(id int) *listingCalendar {
	c.mu.Lock()
	defer c.mu.Unlock()
	l, ok := c.listings[id]
	if !ok {
		l = &listingCalendar{}
		c.listings[id] = l
	}
	return l
}

func (c *Calendar) Reserve(b Booking) bool {
	l := c.forListing(b.ListingID)
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, x := range l.bookings {
		if x.Overlaps(b) {
			return false
		}
	}
	roundTrip() // the insert itself; other writers of this listing wait on the mutex
	l.bookings = append(l.bookings, b)
	return true
}

func (c *Calendar) All() []Booking {
	var out []Booking
	for _, l := range c.listings {
		out = append(out, l.bookings...)
	}
	return out
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

#[derive(Clone, Debug)]
struct Booking {
    listing_id: u32,
    start: u32, // nights [start, end)
    end: u32,
    #[allow(dead_code)] // kept for the audit trail; the rule only needs the dates
    guest: String,
}

impl Booking {
    fn overlaps(&self, o: &Booking) -> bool {
        self.start < o.end && o.start < self.end
    }
}

fn round_trip() {
    thread::sleep(Duration::from_millis(1)); // stands in for a network call
}

/// The bug: the check and the write are separate steps, so two requests can both pass the check.
/// (The mutex only protects the vector's memory, not the business rule.)
struct NaiveCalendar {
    bookings: Mutex<Vec<Booking>>,
}

impl NaiveCalendar {
    fn reserve(&self, b: Booking) -> bool {
        let taken = self.bookings.lock().unwrap().iter().any(|x| x.listing_id == b.listing_id && x.overlaps(&b));
        round_trip();
        if taken {
            return false;
        }
        self.bookings.lock().unwrap().push(b);
        true
    }
}

/// The fix: check and insert happen under one lock per stripe of listings, so the rule is decided in one step.
struct Calendar {
    stripes: Vec<Mutex<HashMap<u32, Vec<Booking>>>>,
}

impl Calendar {
    fn new(stripes: usize) -> Self {
        Self { stripes: (0..stripes).map(|_| Mutex::new(HashMap::new())).collect() }
    }

    fn reserve(&self, b: Booking) -> bool {
        let stripe = &self.stripes[b.listing_id as usize % self.stripes.len()];
        let mut listings = stripe.lock().unwrap(); // listings that share a stripe wait for each other; the rest do not
        let list = listings.entry(b.listing_id).or_default();
        if list.iter().any(|x| x.overlaps(&b)) {
            return false;
        }
        round_trip(); // the insert itself
        list.push(b);
        true
    }

    fn all(&self) -> Vec<Booking> {
        self.stripes.iter().flat_map(|s| s.lock().unwrap().values().flatten().cloned().collect::<Vec<_>>()).collect()
    }
}
```
:::

In a real service the per-listing queue is replaced by the database constraint (or a row lock with `SELECT ... FOR UPDATE` on the listing, or a distributed lock keyed by listing). The shape does not change: **one writer at a time per listing, decided by something that cannot be skipped.**

### The booking flow end to end

1. **Create a hold:** `INSERT` a `held` row with a 10-minute expiry and the client's idempotency key. If it fails with an exclusion violation, return "just booked, pick other dates". The hold is what reserves the dates while the guest pays.
2. **Take payment** (authorise, not capture, where the provider supports it) outside any database transaction, with an idempotency key so a retry does not charge twice.
3. **Confirm:** in one transaction, set status `confirmed` where status is still `held` and `hold_until` has not passed, and write an outbox event. If zero rows were updated (the hold expired), void the payment authorisation.
4. **Expire:** a job marks holds past `hold_until` as `expired`, which frees the dates through the constraint's `WHERE` clause.
5. **Notify** the host and guest from the outbox, after commit.

### Locking and its cost

| Approach | Behaviour | Problem |
|---|---|---|
| Lock the whole calendar table | Correct | Every booking waits for every other one |
| Row lock on the listing (`SELECT ... FOR UPDATE`) | Correct, serialises per listing | Fine, but the check logic lives in your code and must always be used |
| Exclusion constraint | Correct, no application code needed | PostgreSQL-specific; needs `btree_gist` |
| Optimistic check at the application layer | Fast | Wrong: the race stays open |
| Distributed lock (Redis) per listing | Reduces contention | Locks expire and fail over; still keep the database constraint as the last line of defence |

### Edge cases

- **Double click and retries:** the unique `request_key` makes the second insert a no-op that returns the first booking.
- **Time zones and check-out day:** store dates, not timestamps, and use half-open ranges so a stay ending on the 5th does not clash with one starting on the 5th.
- **Instant book vs request to book:** requests do not hold the dates until the host accepts; a hold is only taken for instant book (or for the host's accept window).
- **Overbooking across channels:** a booking can arrive from another platform at the same moment; that is a separate problem solved by calendar sync, with the constraint still protecting your own table.
- **Hot listings:** contention is per listing, and the hot case (a viral listing on one weekend) is many writers racing for one range. Only one wins; return the failure fast rather than queueing everyone.

### Follow-ups

- **"What if the database is sharded?"** Shard by listing id so all bookings of one listing live on one shard and the constraint still works; cross-listing operations (a multi-listing trip) are sagas.
- **"Do you need serializable isolation?"** Not if a constraint or a row lock does the arbitration; serializable would also work but retries more and hides the rule in the isolation level.
- **"What does the loser see?"** A fast, specific message and alternatives for similar dates, not a generic error.
- **"How do you test it?"** A concurrency test that fires many overlapping requests at once and asserts that the accepted bookings never overlap and every rejected request overlaps an accepted one.

### References

- PostgreSQL documentation: exclusion constraints (`EXCLUDE USING gist`), range types and the `btree_gist` extension.
- PostgreSQL documentation: explicit locking (`SELECT ... FOR UPDATE`) and transaction isolation.
- Stripe API documentation: idempotent requests.

This is one of a set of Airbnb system design and backend questions a reader shared. The SQL is written for PostgreSQL but I did not run it here, so treat it as a sketch to check against your version. The calendar code was run against a concurrency test in all four languages.

## Design calendar sync between Airbnb and the other platforms a host lists on: detecting a conflict and deciding who is told what
<!--
id: design-calendar-sync
level: lead
tags: system design, calendar sync, icalendar, webhooks, double booking, conflict resolution, channel manager, eventual consistency
minutes: 30
-->

> [!PROMPT]
> Hosts list the same home on several platforms. A booking lands on another site minutes before an Airbnb guest reserves the same dates. Design calendar sync between Airbnb and the other platforms. How do you detect the conflict, who wins, and who gets told what? Include how you ingest the other platforms' calendars and how you keep your own calendar fresh for them.

> [!HINT]
> - What are the two ways to learn about another platform's bookings, and what is each one's delay?
> - If the delay can never be zero, what do you do about the overlap window?
> - Who is the real owner of the problem, the host or the two guests?

> [!TLDR]
> Treat other platforms as untrusted, slow sources of "blocked" date ranges. Ingest them two ways: push (webhooks or a channel manager API, seconds) where a partner supports it, and pull (an iCalendar feed polled with conditional requests every few minutes) everywhere else. Normalise every source into the same shape (listing, source, date range, status), merge ranges, and apply them to your calendar and search index the moment they arrive. Because the delay is never zero, a conflict can still happen; detect it by checking every incoming external block against your confirmed bookings, and resolve it with a clear rule (the booking that was confirmed first keeps the dates) plus a human step for the host, since only the host can cancel on the other platform. Tell the host immediately and specifically (what overlaps, which side, what to do, what it costs), tell an affected guest only once the outcome is decided, and shrink the window with prep-time buffers, instant outbound updates and shorter poll intervals.

### Clarify

- **Which integrations?** Two-way API partners (fast, structured) and iCalendar (`.ics`) feeds (slow, read-only, shared by a secret URL). Most hosts start with iCal.
- **What is the source of truth?** For each platform, its own bookings. Your system never edits another platform's data except through its API; it publishes your bookings out so others can block those dates.
- **What counts as a conflict?** A confirmed Airbnb booking and an external block that overlap by at least one night (half-open ranges: a checkout on the 5th and a check-in on the 5th do not overlap).

### Architecture

```text
Other platform ──webhook──▶ ┐
Other platform ──iCal feed──▶ poller (ETag, If-Modified-Since, backoff) ─▶ normalise ─▶ external_blocks
                                                                             │
                                                                             ▼
                                              merge ranges, diff against the last snapshot per (listing, source)
                                                                             │
                                  ┌──────────────────────────────────────────┤
                                  ▼                                          ▼
              apply to listing calendar + search index        conflict check vs confirmed bookings
                                                                             │
                                                                   notify host (and guest if needed)

Airbnb booking confirmed ──outbox──▶ publish our own iCal feed / push to partner APIs so others block the dates
```

### Ingesting an iCal feed

An `.ics` file lists events. For availability you need only `DTSTART`, `DTEND` (exclusive for all-day events) and `STATUS`. The model below parses a feed into date ranges, merges overlapping and touching ranges, diffs two snapshots, and finds conflicts with confirmed bookings. Dates are day numbers (days since 1970-01-01) so there are no time zone bugs for all-day stays.

:::nodejs
```ts
interface Range {
  start: number; // day number, inclusive
  end: number; // day number, exclusive
}

const dayNumber = (yyyymmdd: string): number =>
  Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8)) / 86_400_000;

/** Parses VEVENTs into blocked ranges. Handles folded lines, a missing DTEND (one night) and cancelled events. */
function parseIcs(ics: string): Range[] {
  const unfolded = ics.replace(/\r?\n[ \t]/g, ''); // RFC 5545: a line starting with space or tab continues the previous one
  const ranges: Range[] = [];
  for (const match of unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)) {
    const props = new Map<string, string>();
    for (const line of match[1]!.split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon > 0) props.set(line.slice(0, colon).split(';')[0]!.toUpperCase(), line.slice(colon + 1).trim());
    }
    if (props.get('STATUS')?.toUpperCase() === 'CANCELLED') continue;
    const dtstart = props.get('DTSTART');
    if (!dtstart || !/^\d{8}/.test(dtstart)) continue;
    const start = dayNumber(dtstart);
    const dtend = props.get('DTEND');
    const end = dtend && /^\d{8}/.test(dtend) ? dayNumber(dtend) : start + 1;
    if (end > start) ranges.push({ start, end });
  }
  return ranges;
}

/** Sorts and merges ranges that overlap or touch, so back-to-back blocks become one. */
function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Range[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/** Nights blocked now but not before (added) and before but not now (removed), as merged ranges. */
function diffBlocks(before: Range[], after: Range[]): { added: Range[]; removed: Range[] } {
  const nights = (rs: Range[]): Set<number> => new Set(rs.flatMap((r) => Array.from({ length: r.end - r.start }, (_, i) => r.start + i)));
  const b = nights(before);
  const a = nights(after);
  const toRanges = (days: number[]): Range[] => mergeRanges(days.map((d) => ({ start: d, end: d + 1 })));
  return { added: toRanges([...a].filter((d) => !b.has(d))), removed: toRanges([...b].filter((d) => !a.has(d))) };
}

interface ConfirmedBooking {
  id: string;
  stay: Range;
}

/** Confirmed Airbnb bookings that overlap an external block: each one is a conflict someone must resolve. */
function findConflicts(external: Range[], confirmed: ConfirmedBooking[]): { booking: ConfirmedBooking; block: Range }[] {
  const out: { booking: ConfirmedBooking; block: Range }[] = [];
  for (const booking of confirmed) {
    for (const block of external) {
      if (booking.stay.start < block.end && block.start < booking.stay.end) out.push({ booking, block });
    }
  }
  return out;
}
```
:::

:::java
```java
import java.time.LocalDate;
import java.util.*;
import java.util.regex.*;

record Range(int start, int end) {} // day numbers; start inclusive, end exclusive
record ConfirmedBooking(String id, Range stay) {}
record Conflict(ConfirmedBooking booking, Range block) {}
record Diff(List<Range> added, List<Range> removed) {}

final class CalendarSync {
    static int dayNumber(String yyyymmdd) {
        return (int) LocalDate.of(Integer.parseInt(yyyymmdd.substring(0, 4)), Integer.parseInt(yyyymmdd.substring(4, 6)), Integer.parseInt(yyyymmdd.substring(6, 8))).toEpochDay();
    }

    private static final Pattern EVENT = Pattern.compile("BEGIN:VEVENT\\r?\\n([\\s\\S]*?)END:VEVENT");

    /** Parses VEVENTs into blocked ranges. Handles folded lines, a missing DTEND (one night) and cancelled events. */
    static List<Range> parseIcs(String ics) {
        String unfolded = ics.replaceAll("\\r?\\n[ \\t]", ""); // RFC 5545: a line starting with space or tab continues the previous one
        List<Range> ranges = new ArrayList<>();
        Matcher m = EVENT.matcher(unfolded);
        while (m.find()) {
            Map<String, String> props = new HashMap<>();
            for (String line : m.group(1).split("\\r?\\n")) {
                int colon = line.indexOf(':');
                if (colon > 0) props.put(line.substring(0, colon).split(";")[0].toUpperCase(), line.substring(colon + 1).trim());
            }
            if ("CANCELLED".equalsIgnoreCase(props.get("STATUS"))) continue;
            String dtstart = props.get("DTSTART");
            if (dtstart == null || !dtstart.matches("^\\d{8}.*")) continue;
            int start = dayNumber(dtstart);
            String dtend = props.get("DTEND");
            int end = dtend != null && dtend.matches("^\\d{8}.*") ? dayNumber(dtend) : start + 1;
            if (end > start) ranges.add(new Range(start, end));
        }
        return ranges;
    }

    /** Sorts and merges ranges that overlap or touch, so back-to-back blocks become one. */
    static List<Range> mergeRanges(List<Range> ranges) {
        List<Range> sorted = new ArrayList<>(ranges);
        sorted.sort(Comparator.comparingInt(Range::start).thenComparingInt(Range::end));
        List<Range> merged = new ArrayList<>();
        for (Range r : sorted) {
            Range last = merged.isEmpty() ? null : merged.get(merged.size() - 1);
            if (last != null && r.start() <= last.end()) merged.set(merged.size() - 1, new Range(last.start(), Math.max(last.end(), r.end())));
            else merged.add(r);
        }
        return merged;
    }

    private static Set<Integer> nights(List<Range> ranges) {
        Set<Integer> out = new TreeSet<>();
        for (Range r : ranges) for (int d = r.start(); d < r.end(); d++) out.add(d);
        return out;
    }

    private static List<Range> toRanges(Collection<Integer> days) {
        return mergeRanges(days.stream().map(d -> new Range(d, d + 1)).toList());
    }

    /** Nights blocked now but not before (added) and before but not now (removed), as merged ranges. */
    static Diff diffBlocks(List<Range> before, List<Range> after) {
        Set<Integer> b = nights(before), a = nights(after);
        return new Diff(toRanges(a.stream().filter(d -> !b.contains(d)).toList()), toRanges(b.stream().filter(d -> !a.contains(d)).toList()));
    }

    /** Confirmed Airbnb bookings that overlap an external block: each one is a conflict someone must resolve. */
    static List<Conflict> findConflicts(List<Range> external, List<ConfirmedBooking> confirmed) {
        List<Conflict> out = new ArrayList<>();
        for (ConfirmedBooking booking : confirmed)
            for (Range block : external)
                if (booking.stay().start() < block.end() && block.start() < booking.stay().end()) out.add(new Conflict(booking, block));
        return out;
    }
}
```
:::

:::go
```go
import (
	"regexp"
	"sort"
	"strings"
	"time"
)

type Range struct{ Start, End int } // day numbers; Start inclusive, End exclusive

type ConfirmedBooking struct {
	ID   string
	Stay Range
}

type Conflict struct {
	Booking ConfirmedBooking
	Block   Range
}

func dayNumber(yyyymmdd string) int {
	t, _ := time.Parse("20060102", yyyymmdd[:8])
	return int(t.Unix() / 86400)
}

var (
	eventRe  = regexp.MustCompile(`(?s)BEGIN:VEVENT\r?\n(.*?)END:VEVENT`)
	foldRe   = regexp.MustCompile(`\r?\n[ \t]`)
	dateLike = regexp.MustCompile(`^\d{8}`)
)

// ParseIcs turns VEVENTs into blocked ranges. It handles folded lines, a missing DTEND (one night) and cancelled events.
func ParseIcs(ics string) []Range {
	unfolded := foldRe.ReplaceAllString(ics, "") // RFC 5545: a line starting with space or tab continues the previous one
	var ranges []Range
	for _, m := range eventRe.FindAllStringSubmatch(unfolded, -1) {
		props := map[string]string{}
		for _, line := range regexp.MustCompile(`\r?\n`).Split(m[1], -1) {
			if colon := strings.Index(line, ":"); colon > 0 {
				props[strings.ToUpper(strings.Split(line[:colon], ";")[0])] = strings.TrimSpace(line[colon+1:])
			}
		}
		if strings.EqualFold(props["STATUS"], "CANCELLED") {
			continue
		}
		dtstart := props["DTSTART"]
		if !dateLike.MatchString(dtstart) {
			continue
		}
		start := dayNumber(dtstart)
		end := start + 1
		if dtend := props["DTEND"]; dateLike.MatchString(dtend) {
			end = dayNumber(dtend)
		}
		if end > start {
			ranges = append(ranges, Range{start, end})
		}
	}
	return ranges
}

// MergeRanges sorts and merges ranges that overlap or touch, so back-to-back blocks become one.
func MergeRanges(ranges []Range) []Range {
	sorted := append([]Range(nil), ranges...)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].Start != sorted[j].Start {
			return sorted[i].Start < sorted[j].Start
		}
		return sorted[i].End < sorted[j].End
	})
	var merged []Range
	for _, r := range sorted {
		if n := len(merged); n > 0 && r.Start <= merged[n-1].End {
			merged[n-1].End = max(merged[n-1].End, r.End)
		} else {
			merged = append(merged, r)
		}
	}
	return merged
}

func nights(ranges []Range) map[int]bool {
	out := map[int]bool{}
	for _, r := range ranges {
		for d := r.Start; d < r.End; d++ {
			out[d] = true
		}
	}
	return out
}

func toRanges(days []int) []Range {
	rs := make([]Range, 0, len(days))
	for _, d := range days {
		rs = append(rs, Range{d, d + 1})
	}
	return MergeRanges(rs)
}

// DiffBlocks returns the nights blocked now but not before (added) and before but not now (removed), as merged ranges.
func DiffBlocks(before, after []Range) (added, removed []Range) {
	b, a := nights(before), nights(after)
	var add, rem []int
	for d := range a {
		if !b[d] {
			add = append(add, d)
		}
	}
	for d := range b {
		if !a[d] {
			rem = append(rem, d)
		}
	}
	return toRanges(add), toRanges(rem)
}

// FindConflicts returns the confirmed Airbnb bookings that overlap an external block: each one is a conflict someone must resolve.
func FindConflicts(external []Range, confirmed []ConfirmedBooking) []Conflict {
	var out []Conflict
	for _, booking := range confirmed {
		for _, block := range external {
			if booking.Stay.Start < block.End && block.Start < booking.Stay.End {
				out = append(out, Conflict{booking, block})
			}
		}
	}
	return out
}
```
:::

:::rust
```rust
use std::collections::{BTreeSet, HashMap};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct DateRange {
    start: i64, // day number, inclusive
    end: i64,   // day number, exclusive
}

struct ConfirmedBooking {
    id: String,
    stay: DateRange,
}

/// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm), so there are no time zone bugs for all-day stays.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Reads the leading YYYYMMDD of a date or date-time value.
fn day_number(value: &str) -> Option<i64> {
    let head = value.get(..8)?;
    if !head.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(days_from_civil(head[..4].parse().ok()?, head[4..6].parse().ok()?, head[6..8].parse().ok()?))
}

/// Parses VEVENTs into blocked ranges. Handles folded lines, a missing DTEND (one night) and cancelled events.
fn parse_ics(ics: &str) -> Vec<DateRange> {
    // RFC 5545: a line starting with space or tab continues the previous one
    let mut lines: Vec<String> = Vec::new();
    for raw in ics.split('\n') {
        let raw = raw.trim_end_matches('\r');
        match (raw.strip_prefix(' ').or_else(|| raw.strip_prefix('\t')), lines.last_mut()) {
            (Some(rest), Some(prev)) => prev.push_str(rest),
            _ => lines.push(raw.to_string()),
        }
    }
    let mut ranges = Vec::new();
    let mut props: Option<HashMap<String, String>> = None;
    for line in &lines {
        match line.as_str() {
            "BEGIN:VEVENT" => props = Some(HashMap::new()),
            "END:VEVENT" => {
                if let Some(p) = props.take() {
                    if p.get("STATUS").map(|s| s.eq_ignore_ascii_case("CANCELLED")) == Some(true) {
                        continue;
                    }
                    let Some(start) = p.get("DTSTART").and_then(|v| day_number(v)) else { continue };
                    let end = p.get("DTEND").and_then(|v| day_number(v)).unwrap_or(start + 1);
                    if end > start {
                        ranges.push(DateRange { start, end });
                    }
                }
            }
            _ => {
                if let (Some(p), Some(colon)) = (props.as_mut(), line.find(':')) {
                    if colon > 0 {
                        let name = line[..colon].split(';').next().unwrap_or("").to_uppercase();
                        p.insert(name, line[colon + 1..].trim().to_string());
                    }
                }
            }
        }
    }
    ranges
}

/// Sorts and merges ranges that overlap or touch, so back-to-back blocks become one.
fn merge_ranges(ranges: &[DateRange]) -> Vec<DateRange> {
    let mut sorted = ranges.to_vec();
    sorted.sort_by_key(|r| (r.start, r.end));
    let mut merged: Vec<DateRange> = Vec::new();
    for r in sorted {
        match merged.last_mut() {
            Some(last) if r.start <= last.end => last.end = last.end.max(r.end),
            _ => merged.push(r),
        }
    }
    merged
}

fn nights(ranges: &[DateRange]) -> BTreeSet<i64> {
    ranges.iter().flat_map(|r| r.start..r.end).collect()
}

fn to_ranges(days: impl Iterator<Item = i64>) -> Vec<DateRange> {
    merge_ranges(&days.map(|d| DateRange { start: d, end: d + 1 }).collect::<Vec<_>>())
}

/// Nights blocked now but not before (added) and before but not now (removed), as merged ranges.
fn diff_blocks(before: &[DateRange], after: &[DateRange]) -> (Vec<DateRange>, Vec<DateRange>) {
    let (b, a) = (nights(before), nights(after));
    (to_ranges(a.difference(&b).copied()), to_ranges(b.difference(&a).copied()))
}

/// Confirmed Airbnb bookings that overlap an external block: each one is a conflict someone must resolve.
fn find_conflicts<'a>(external: &[DateRange], confirmed: &'a [ConfirmedBooking]) -> Vec<(&'a ConfirmedBooking, DateRange)> {
    let mut out = Vec::new();
    for booking in confirmed {
        for block in external {
            if booking.stay.start < block.end && block.start < booking.stay.end {
                out.push((booking, *block));
            }
        }
    }
    out
}
```
:::

Poll with conditional requests (`If-None-Match` with the feed's `ETag`, or `If-Modified-Since`) so an unchanged calendar costs almost nothing, and back off exponentially on errors so one broken feed does not hammer a host's server. Always apply the **diff**, not the whole feed: only the new blocks can create conflicts, and only the removed blocks may free dates (and only if no Airbnb booking or host block still covers them).

### Detecting and resolving the conflict

- **At ingest:** every added block is checked against confirmed bookings (and against active holds). A held-but-unpaid reservation simply loses: release the hold and tell the guest the dates are gone before they pay.
- **At booking time:** the booking flow re-checks the external blocks for the listing. For listings synced only by iCal, be honest that this information can be up to a poll interval old.
- **Rule for a confirmed-vs-confirmed conflict:** the booking that was confirmed first at its own platform keeps the dates, using the source timestamp when the partner gives one and arrival time otherwise. The host cancels the later one on the platform where it lives. A rule is needed because otherwise nobody acts.
- **Idempotency:** the same block arrives many times (every poll, every webhook retry). Key it by (listing, source, external event id or range) and make processing idempotent so a conflict creates one case and one notification.

### Who gets told what

| Who | When | What |
|---|---|---|
| Host | Immediately, on every channel they use (push, SMS, email) | The two stays, which platform each came from, which one keeps the dates by the rule, and what they must do (cancel the other) with the deadline |
| Guest with a held, unpaid reservation | At ingest, before payment | The dates are no longer available, with similar dates and listings |
| Guest with a confirmed booking that must be cancelled | After the host decides (or after the deadline), not on suspicion | A clear cancellation notice, a full refund, rebooking help, and support contact |
| Support | Automatically when a case is opened | Case with both bookings, timestamps and recommended action |
| The other platform | Through its API if it has one, never by scraping | The block or cancellation |

Costs follow fault: a host cancelling a confirmed booking because of their own double listing usually carries a penalty on the platform; make the policy explicit on the notification so that the host understands the stakes.

### Shrinking the window

- **Publish out quickly:** when an Airbnb booking is confirmed, update your outbound feed and push to partner APIs in the same outbox step.
- **Shorter polling for the dates that matter:** poll the next few weeks more often than far-future dates; poll listings with a recent booking or search spike more often.
- **Buffers:** let hosts set same-day and next-day buffers and minimum advance notice, so a late sync is less damaging.
- **Move hosts to two-way connections:** show hosts the sync health (last successful sync, how stale) and nudge those on a slow iCal feed.
- **Defence in depth:** the exclusion constraint on your own bookings still protects your table; sync only protects against the other platforms.

### Edge cases

- **Time zones:** all-day events are dates, not instants. If a feed uses timestamps, convert to the listing's local date and use the property's check-in and check-out times.
- **Recurring events** (`RRULE`) and exceptions: expand within the window you care about (the next 12 to 24 months) or reject feeds that use them for availability.
- **Foreign blocks that are not bookings:** many hosts block dates for personal use; the feed does not say which, so do not treat a block as a guest.
- **A feed that becomes empty or errors:** do not mass-unblock the listing because of one bad poll; require a successful poll and treat a sudden empty calendar as suspicious.
- **Security:** iCal URLs are secrets; store them encrypted, fetch them through a restricted egress proxy (SSRF), and cap size and parse time.

### Follow-ups

- **"Could you make the conflict impossible?"** Only if every platform shares one booking authority or a distributed lock, which they do not. The realistic goals are to detect fast, resolve by a clear rule and limit the overlap window.
- **"How do you scale polling?"** Schedule by priority with a job queue, spread polls to avoid thundering herds, and pause feeds with repeated failures.
- **"How do you test it?"** Replay recorded feeds, property-test the merge and diff against a day-by-day set, and run a fault-injection test that delivers the same block twice, late and out of order.

### References

- RFC 5545: Internet Calendaring and Scheduling Core Object Specification (iCalendar), including line folding and `VEVENT`.
- HTTP conditional requests (RFC 9110): `ETag`, `If-None-Match`, `If-Modified-Since`.
- OWASP: Server-Side Request Forgery Prevention Cheat Sheet.

This is one of a set of Airbnb system design and backend questions a reader shared. The notification table and the "first confirmed wins" rule are one reasonable policy, not Airbnb's actual policy. The parsing, merging, diff and conflict code was run in all four languages against a day-by-day reference on random data and a hand-written feed with folded lines and a cancelled event.

## Design host payouts across 190+ countries, currencies and payout methods: paid exactly once, on time, even when a bank transfer fails halfway
<!--
id: design-host-payouts
level: lead
tags: system design, payments, payouts, idempotency, ledger, state machine, reconciliation, retries, outbox
minutes: 35
-->

> [!PROMPT]
> Design host payouts across more than 190 countries, many currencies and many payout methods (bank transfer, local rails, wallets). How do you guarantee that a host is paid exactly once, on time, even when a bank transfer fails halfway? Cover the data model, the payout lifecycle, retries, currency conversion, reconciliation and what you tell the host.

> [!HINT]
> - "Exactly once" over an unreliable network is really two things. Which two?
> - What does a timeout tell you about whether the money moved?
> - Where is the ledger in all this, and who is the source of truth when your records and the bank's disagree?

> [!TLDR]
> Exactly-once delivery does not exist over a network; you build exactly-once effect from at-least-once attempts plus idempotency. Keep a double-entry ledger as the source of truth for what you owe each host, create one payout record per scheduled payment with a stable id, and drive it through an explicit state machine (`scheduled`, `sending`, `paid`, `failed`, plus a review state). Every attempt to the bank or payment provider carries the payout id as its idempotency key, so a retry after a timeout returns the original result instead of paying twice. A timeout is "unknown", not "failed": stay in `sending`, retry with the same key, and reconcile against the provider's statements to resolve anything still unknown. Fix the amount and exchange rate when the payout is created and never recompute them on retry. Separate payout methods behind one adapter interface, schedule per country calendar and cut-off, alert on payouts stuck in `sending`, and tell the host the truth about each state (on its way, delayed, needs action).

### Requirements and numbers

- **Correctness over speed:** a duplicate or lost payout is a financial and trust incident. Latency of minutes to days is acceptable (rails differ), so prefer durable, auditable steps.
- **Scale:** millions of payouts a month, bursts after check-in (payouts typically release about 24 hours after arrival), many rails with different cut-offs, formats and failure modes.
- **Compliance:** know-your-customer checks, sanctions screening, tax forms, per-country limits. A payout can be legitimately held, which is a normal state and not an error.

### Data model

- **Ledger (double entry):** every movement is a pair of entries that sum to zero (guest payment received, platform fee, amount owed to host, payout sent). The host's balance is the sum of their ledger entries. Entries are append-only; corrections are new entries.
- **Payout:** `id` (stable, used as idempotency key), host, amount and currency in **minor units** (integers, never floats), destination (a reference to a verified payout method), status, attempt count, provider reference, timestamps.
- **Payout method:** type, country, currency, verification state, token from the provider (never raw account numbers in your database).
- **Outbox:** events (`payout.paid`, `payout.failed`) written in the same transaction as the status change and published afterwards.

### The lifecycle

```text
scheduled ──claim──▶ sending ──provider ok──▶ paid
                        │  ▲
          timeout /     │  │ retry with the SAME idempotency key
          transient     ▼  │
                     (still sending)
                        │
          permanent rejection (closed account, invalid IBAN)
                        ▼
                      failed ──▶ host fixes the payout method ──▶ new payout (new id) for the same owed amount
```

Rules that make it safe:

1. **Claim before sending:** move `scheduled` to `sending` with a compare-and-set update, so two workers cannot both start the same payout.
2. **Persist intent before the call, result after.** A crash between them leaves `sending`, which the sweeper picks up.
3. **A timeout means unknown.** The provider may have executed the transfer. Never mark it failed and never create a second payout for the same money. Retry with the same key.
4. **Permanent vs transient failures:** a closed account will never succeed (go to `failed` and ask the host to fix it); a network error or a 5xx will (stay `sending`, back off, retry).
5. **Cap and escalate:** after N attempts or a deadline, move to a review state and page a human. Do not retry forever silently.

### The core logic in code

A small model of the processor and a provider that behaves badly in the ways real ones do: it sometimes executes the transfer and then times out, sometimes fails before executing, and sometimes rejects permanently. The idempotency key is the payout id.

:::nodejs
```ts
type Status = 'scheduled' | 'sending' | 'paid' | 'failed';

interface Payout {
  id: string;
  destination: string;
  amountMinor: number; // integer minor units (cents), already converted; the rate was fixed when the payout was created
  currency: string;
  status: Status;
  attempts: number;
}

type TransferResult = { ok: true; reference: string } | { ok: false; permanent: boolean; reason: string };

interface Provider {
  /** Idempotent by key: the same key returns the first result. May throw (timeout) after the money has moved. */
  transfer(key: string, request: { destination: string; amountMinor: number; currency: string }): Promise<TransferResult>;
}

class PayoutProcessor {
  constructor(
    private readonly payouts: Map<string, Payout>,
    private readonly provider: Provider,
    private readonly maxAttempts = 5,
  ) {}

  /** One attempt. Safe to call any number of times, from any worker. */
  async process(id: string): Promise<Status> {
    const payout = this.payouts.get(id);
    if (!payout || payout.status === 'paid' || payout.status === 'failed') return payout?.status ?? 'failed';

    // claim: in a database this is UPDATE ... SET status='sending', attempts=attempts+1 WHERE id=$1 AND status IN ('scheduled','sending')
    payout.status = 'sending';
    payout.attempts += 1;

    try {
      const result = await this.provider.transfer(payout.id, { destination: payout.destination, amountMinor: payout.amountMinor, currency: payout.currency });
      if (result.ok) payout.status = 'paid';
      else if (result.permanent) payout.status = 'failed';
      // transient rejection: stay in 'sending' and retry
    } catch {
      // timeout or connection reset: the transfer may or may not have happened. Unknown is not failed.
    }
    if (payout.status === 'sending' && payout.attempts >= this.maxAttempts) payout.status = 'failed'; // in production: 'needs review', and page someone
    return payout.status;
  }

  /** Called by a scheduler: retry everything that is not final. */
  async sweep(): Promise<number> {
    let open = 0;
    for (const payout of this.payouts.values()) {
      if (payout.status === 'scheduled' || payout.status === 'sending') {
        await this.process(payout.id);
        open += 1;
      }
    }
    return open;
  }
}
```
:::

:::java
```java
import java.util.*;

enum Status { SCHEDULED, SENDING, PAID, FAILED }

final class Payout {
    final String id;
    final String destination;
    final long amountMinor; // integer minor units (cents), already converted; the rate was fixed when the payout was created
    final String currency;
    Status status = Status.SCHEDULED;
    int attempts = 0;

    Payout(String id, String destination, long amountMinor, String currency) {
        this.id = id; this.destination = destination; this.amountMinor = amountMinor; this.currency = currency;
    }
}

record TransferRequest(String destination, long amountMinor, String currency) {}

sealed interface TransferResult permits Sent, Rejected {}
record Sent(String reference) implements TransferResult {}
record Rejected(boolean permanent, String reason) implements TransferResult {}

final class ProviderTimeout extends RuntimeException {
    ProviderTimeout(String message) { super(message); }
}

interface Provider {
    /** Idempotent by key: the same key returns the first result. May throw ProviderTimeout after the money has moved. */
    TransferResult transfer(String key, TransferRequest request);
}

final class PayoutProcessor {
    private final Map<String, Payout> payouts;
    private final Provider provider;
    private final int maxAttempts;

    PayoutProcessor(Map<String, Payout> payouts, Provider provider, int maxAttempts) {
        this.payouts = payouts; this.provider = provider; this.maxAttempts = maxAttempts;
    }

    /** One attempt. Safe to call any number of times, from any worker. */
    Status process(String id) {
        Payout payout = payouts.get(id);
        if (payout == null) return Status.FAILED;
        if (payout.status == Status.PAID || payout.status == Status.FAILED) return payout.status;

        // claim: in a database this is UPDATE ... SET status='sending', attempts=attempts+1 WHERE id=? AND status IN ('scheduled','sending')
        payout.status = Status.SENDING;
        payout.attempts++;

        try {
            TransferResult result = provider.transfer(payout.id, new TransferRequest(payout.destination, payout.amountMinor, payout.currency));
            switch (result) {
                case Sent s -> payout.status = Status.PAID;
                case Rejected r when r.permanent() -> payout.status = Status.FAILED;
                case Rejected r -> { } // transient rejection: stay in SENDING and retry
            }
        } catch (ProviderTimeout e) {
            // the transfer may or may not have happened. Unknown is not failed.
        }
        if (payout.status == Status.SENDING && payout.attempts >= maxAttempts) payout.status = Status.FAILED; // in production: NEEDS_REVIEW, and page someone
        return payout.status;
    }

    /** Called by a scheduler: retry everything that is not final. Returns how many were still open. */
    int sweep() {
        int open = 0;
        for (Payout payout : new ArrayList<>(payouts.values())) {
            if (payout.status == Status.SCHEDULED || payout.status == Status.SENDING) { process(payout.id); open++; }
        }
        return open;
    }
}
```
:::

:::go
```go
import "errors"

type Status string

const (
	Scheduled Status = "scheduled"
	Sending   Status = "sending"
	Paid      Status = "paid"
	Failed    Status = "failed"
)

type Payout struct {
	ID          string
	Destination string
	AmountMinor int64 // integer minor units (cents), already converted; the rate was fixed when the payout was created
	Currency    string
	Status      Status
	Attempts    int
}

type TransferRequest struct {
	Destination string
	AmountMinor int64
	Currency    string
}

type TransferResult struct {
	OK        bool
	Reference string
	Permanent bool // only meaningful when !OK
	Reason    string
}

// ErrTimeout means the outcome is unknown: the money may or may not have moved.
var ErrTimeout = errors.New("provider timeout")

type Provider interface {
	// Transfer is idempotent by key: the same key returns the first result. It may return ErrTimeout after the money has moved.
	Transfer(key string, req TransferRequest) (TransferResult, error)
}

type PayoutProcessor struct {
	Payouts     map[string]*Payout
	Order       []string // sweep order
	Provider    Provider
	MaxAttempts int
}

// Process makes one attempt. It is safe to call any number of times, from any worker.
func (p *PayoutProcessor) Process(id string) Status {
	payout, ok := p.Payouts[id]
	if !ok {
		return Failed
	}
	if payout.Status == Paid || payout.Status == Failed {
		return payout.Status
	}

	// claim: in a database this is UPDATE ... SET status='sending', attempts=attempts+1 WHERE id=$1 AND status IN ('scheduled','sending')
	payout.Status = Sending
	payout.Attempts++

	result, err := p.Provider.Transfer(payout.ID, TransferRequest{payout.Destination, payout.AmountMinor, payout.Currency})
	switch {
	case err != nil:
		// timeout or connection reset: the transfer may or may not have happened. Unknown is not failed.
	case result.OK:
		payout.Status = Paid
	case result.Permanent:
		payout.Status = Failed
	}
	// transient rejection: stay in 'sending' and retry
	if payout.Status == Sending && payout.Attempts >= p.MaxAttempts {
		payout.Status = Failed // in production: 'needs review', and page someone
	}
	return payout.Status
}

// Sweep is called by a scheduler: it retries everything that is not final and returns how many were still open.
func (p *PayoutProcessor) Sweep() int {
	open := 0
	for _, id := range p.Order {
		if s := p.Payouts[id].Status; s == Scheduled || s == Sending {
			p.Process(id)
			open++
		}
	}
	return open
}
```
:::

:::rust
```rust
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Status {
    Scheduled,
    Sending,
    Paid,
    Failed,
}

struct Payout {
    id: String,
    destination: String,
    amount_minor: i64, // integer minor units (cents), already converted; the rate was fixed when the payout was created
    currency: String,
    status: Status,
    attempts: u32,
}

struct TransferRequest<'a> {
    destination: &'a str,
    amount_minor: i64,
    currency: &'a str,
}

#[derive(Clone, Debug)]
enum TransferResult {
    Sent { reference: String },
    Rejected { permanent: bool, reason: String },
}

/// The outcome is unknown: the money may or may not have moved.
struct Timeout;

trait Provider {
    /// Idempotent by key: the same key returns the first result. May return Err(Timeout) after the money has moved.
    fn transfer(&mut self, key: &str, request: &TransferRequest) -> Result<TransferResult, Timeout>;
}

struct PayoutProcessor<P: Provider> {
    payouts: BTreeMap<String, Payout>,
    provider: P,
    max_attempts: u32,
}

impl<P: Provider> PayoutProcessor<P> {
    /// One attempt. Safe to call any number of times, from any worker.
    fn process(&mut self, id: &str) -> Status {
        let Some(payout) = self.payouts.get_mut(id) else { return Status::Failed };
        if matches!(payout.status, Status::Paid | Status::Failed) {
            return payout.status;
        }

        // claim: in a database this is UPDATE ... SET status='sending', attempts=attempts+1 WHERE id=$1 AND status IN ('scheduled','sending')
        payout.status = Status::Sending;
        payout.attempts += 1;

        let request = TransferRequest { destination: &payout.destination, amount_minor: payout.amount_minor, currency: &payout.currency };
        match self.provider.transfer(&payout.id, &request) {
            Ok(TransferResult::Sent { .. }) => payout.status = Status::Paid,
            Ok(TransferResult::Rejected { permanent: true, .. }) => payout.status = Status::Failed,
            Ok(TransferResult::Rejected { .. }) => {} // transient rejection: stay in Sending and retry
            Err(Timeout) => {}                        // the transfer may or may not have happened. Unknown is not failed.
        }
        if payout.status == Status::Sending && payout.attempts >= self.max_attempts {
            payout.status = Status::Failed; // in production: NeedsReview, and page someone
        }
        payout.status
    }

    /// Called by a scheduler: retry everything that is not final. Returns how many were still open.
    fn sweep(&mut self) -> usize {
        let open: Vec<String> = self.payouts.values().filter(|p| matches!(p.status, Status::Scheduled | Status::Sending)).map(|p| p.id.clone()).collect();
        for id in &open {
            self.process(id);
        }
        open.len()
    }
}
```
:::

The test double for the provider stores each key's first result, which is exactly what real providers do with an idempotency key, so a retry after a timeout cannot create a second transfer.

### Currency conversion and methods

- **Fix the rate at payout creation** (or at the time you quote the host) and store the converted amount, the rate and its source. A retry must reuse the stored amount, otherwise a retry a day later pays a different number.
- **Fees and rounding:** compute in integers; allocate rounding remainders deterministically; keep the platform's FX margin as its own ledger entry.
- **Adapters per rail:** one interface (`transfer`, `status`, `parse statement`) with an implementation per provider or rail; capabilities (supports idempotency keys, supports cancellation, cut-off times, currency list) are data, not `if country == ...` scattered in code.
- **Local rails without idempotency keys:** you cannot rely on the provider to dedupe. Then use a reference you control (a unique end-to-end id in the payment message) and **reconcile** against the bank statement before any retry.

### Reconciliation: the safety net

Even a good design has unknowns. Every day, import the provider's and banks' settlement reports and match them against your payouts by reference and amount:

| Case | Action |
|---|---|
| Report shows the transfer, we say `sending` | Mark `paid`, emit the event |
| We say `paid`, report has no transfer after the rail's maximum time | Alert; investigate; possibly the provider reversed it |
| Report shows an unknown transfer | Alert immediately: potential duplicate or fraud |
| Amount or currency differs | Alert, hold further payouts to that host |

The ledger plus reconciliation is what lets you say "paid exactly once" with evidence rather than hope.

### On time

- **Schedule by country calendar:** weekends, bank holidays and cut-off times differ; compute an expected arrival date per rail and show it.
- **Batch and rate limit** per rail to respect provider limits and to spread load after a check-in rush.
- **Alerts:** age of the oldest `sending` payout, failure rate by rail, reconciliation breaks. A payout stuck over its rail's expected time pages a human.
- **Hold reasons are first-class:** compliance holds, missing tax information and invalid payout methods are states with host-facing messages and owners.

### What the host sees

Show real states: scheduled for a date, on its way (with a reference to quote to the bank), arrived, delayed (with the reason), or action needed (with the exact fix). Never show "failed" for a timeout. For a host in a country with slow rails, the honest estimate matters more than an optimistic one.

### Edge cases

- **Payout method changes mid-flight:** lock the destination on the payout record when it is created; changes apply to the next one.
- **Refund or cancellation after the payout is created:** see the ledger reconciliation question; do it with ledger adjustments, not by editing the payout.
- **Two payouts for the same money:** guard with a unique constraint on the source (the reservation id or settlement batch) so scheduling the payout twice is rejected.
- **Provider outage:** keep payouts in `scheduled`, stop claiming (circuit breaker), and resume with backoff and jitter to avoid a stampede.

### Follow-ups

- **"What if the provider has no idempotency support?"** Use your own unique reference in the message, query the status by that reference before every retry, and reconcile.
- **"How would you test it?"** Fault injection on the provider double: timeout after execute, timeout before execute, duplicate responses, out-of-order webhooks. Assert one transfer per payout and a balanced ledger at the end.
- **"How do you avoid a worker crash causing a duplicate?"** Claim with compare-and-set, persist intent first, retry with the same key; the key, not the worker, makes it safe.

### References

- Stripe API documentation: idempotent requests, and Payouts.
- Martin Kleppmann, *Designing Data-Intensive Applications*: the end-to-end argument for idempotence and exactly-once effects.
- Pat Helland, "Life beyond Distributed Transactions" and "Idempotence is not a medical condition".

This is one of a set of Airbnb system design and backend questions a reader shared. The states, the 24-hour release and the reconciliation table are a generic design, not Airbnb's internal one. The processor was run in all four languages against a provider double that times out after executing, fails before executing and rejects permanently; each payout was transferred at most once and none was lost.

## Design dynamic pricing that updates nightly prices from demand, events and seasonality, and pushes millions of updates a day without stale search results
<!--
id: design-dynamic-pricing-updates
level: lead
tags: system design, pricing, event streaming, kafka, search index, versioning, coalescing, backpressure, eventual consistency
minutes: 30
-->

> [!PROMPT]
> Design dynamic pricing that updates nightly prices based on demand, local events and seasonality. How do you push millions of price updates a day to the systems that need them (search, booking, host dashboards) without making search results stale or wrong, and without overloading the search index?

> [!HINT]
> - Which system is the authority for the price a guest pays, and which ones only need a good approximation?
> - Updates arrive in bursts, out of order and sometimes twice. How does a consumer decide which one is newest?
> - Is every price change worth publishing?

> [!TLDR]
> Separate computing a price from distributing it. A pricing service (models plus host rules such as minimum, maximum and opt-in) emits price events keyed by (listing, night) with a monotonically increasing version. A log (Kafka) partitioned by listing carries them, so updates for one listing stay in order and consumers scale out. The price store is the authority and is what checkout reads; search keeps a derived copy updated by partial field updates rather than full document reindexing. Consumers are idempotent and order-tolerant: they apply an update only if its version is newer than what they hold, which makes duplicates and reordering harmless. Reduce load by coalescing (keep only the newest update per key in a short window), skipping changes below a threshold, prioritising near-term dates, and applying backpressure. Search can show slightly old prices because the price is re-quoted from the authority when the guest opens the listing and again at booking, with a short-lived quote the guest can rely on.

### Requirements and the real problem

- **Volume:** a price per listing per night for the next year is billions of values. Most do not change on any day; a few million do (an event announced, a model refresh, a host edit). That is tens per second on average and spikes of hundreds of thousands in minutes (a concert announced in a city).
- **Authority vs approximation:** the price the guest pays must be exact and consistent; the price in a result list may lag by seconds or minutes. Design for that asymmetry.
- **Host control:** hosts can opt in, set a floor and ceiling, and override a night. A host edit must beat an older model suggestion, so versions must be comparable across writers (see the lost-update question for the same issue with two co-hosts).

### Architecture

```text
 signals: demand, events calendar, seasonality, competitors, host rules
              │
              ▼
      pricing service (batch + near-real-time models) ──▶ clamp by host min/max ──▶ price event
              │                                                                      (listing, night, price, version)
              ▼
         log (partitioned by listing id) ───────────────┬────────────────────────────┐
                                                        ▼                            ▼
                                  price store (authority, checkout reads)      search indexer
                                   upsert if version is newer                 coalesce → skip tiny → batch partial update
                                                        │                            │
                                                        ▼                            ▼
                                   quote service (price lock, TTL)            search index (approximate price)
```

### Why a log keyed by listing

Partitioning by listing id gives per-listing ordering and lets each consumer group scale horizontally. The log also decouples speeds: pricing can produce a burst while the indexer drains at the rate the search cluster can bear, and a new consumer (a dashboard, an analytics job) can replay from any offset.

### Making consumers safe: versions

Events can be duplicated (producer retries), delayed or reordered (rebalances, multiple producers). Give every event a version that increases for a (listing, night): a per-key counter, a hybrid logical clock or the event's offset when one pipeline writes the key. A consumer keeps the version next to the value and applies an update only if it is newer. That single rule makes processing idempotent and order tolerant.

### Reducing the load

The runnable model below shows three techniques together: version checking on the search copy, **coalescing** (many updates for the same key in one window collapse into the newest one) and **skipping changes that are too small to matter** for search.

:::nodejs
```ts
interface PriceUpdate {
  listingId: number;
  night: number;
  priceMinor: number; // integer minor units
  version: number; // increases per (listing, night); newest wins
}

interface Stored {
  priceMinor: number;
  version: number;
}

const keyOf = (listingId: number, night: number): string => `${listingId}:${night}`;

/** The search copy of prices: an approximation that only moves forward in version. */
class PriceIndex {
  private readonly prices = new Map<string, Stored>();

  /** Applies the update unless the index already holds this version or a newer one. */
  apply(u: PriceUpdate): boolean {
    const key = keyOf(u.listingId, u.night);
    const current = this.prices.get(key);
    if (current && current.version >= u.version) return false; // duplicate or out of order
    this.prices.set(key, { priceMinor: u.priceMinor, version: u.version });
    return true;
  }

  /** Records that this version was seen without changing the price, so older updates that arrive later are recognised as stale. */
  advanceVersion(listingId: number, night: number, version: number): void {
    const key = keyOf(listingId, night);
    const current = this.prices.get(key);
    if (current && current.version < version) this.prices.set(key, { priceMinor: current.priceMinor, version });
  }

  get(listingId: number, night: number): Stored | undefined {
    return this.prices.get(keyOf(listingId, night));
  }
}

interface FlushReport {
  applied: number;
  coalesced: number; // updates dropped because a newer one for the same key was in the same window
  skipped: number; // updates whose change was below the threshold
  stale: number; // updates older than what the index holds
}

class PriceUpdatePipeline {
  private readonly pending = new Map<string, PriceUpdate>();
  private received = 0;

  constructor(
    private readonly index: PriceIndex,
    private readonly minChangeRatio = 0.01, // do not touch the index for changes under 1%
  ) {}

  submit(u: PriceUpdate): void {
    this.received += 1;
    const key = keyOf(u.listingId, u.night);
    const held = this.pending.get(key);
    if (!held || u.version > held.version) this.pending.set(key, u); // coalesce: only the newest per key survives the window
  }

  /** Called on a timer (for example every second) or when the batch is big enough. */
  flush(): FlushReport {
    const report: FlushReport = { applied: 0, coalesced: this.received - this.pending.size, skipped: 0, stale: 0 };
    for (const u of this.pending.values()) {
      const current = this.index.get(u.listingId, u.night);
      if (current && current.version >= u.version) report.stale += 1;
      else if (current && Math.abs(u.priceMinor - current.priceMinor) / current.priceMinor < this.minChangeRatio) {
        this.index.advanceVersion(u.listingId, u.night, u.version); // skip the write of the price, but remember we have seen this version
        report.skipped += 1;
      } else if (this.index.apply(u)) report.applied += 1;
    }
    this.pending.clear();
    this.received = 0;
    return report;
  }
}
```
:::

:::java
```java
import java.util.*;

record PriceUpdate(int listingId, int night, long priceMinor, int version) {} // integer minor units; version increases per (listing, night)
record Stored(long priceMinor, int version) {}
record Key(int listingId, int night) {}
record FlushReport(int applied, int coalesced, int skipped, int stale) {} // coalesced: a newer update for the same key was in the window

/** The search copy of prices: an approximation that only moves forward in version. */
final class PriceIndex {
    private final Map<Key, Stored> prices = new HashMap<>();

    /** Applies the update unless the index already holds this version or a newer one. */
    boolean apply(PriceUpdate u) {
        Key key = new Key(u.listingId(), u.night());
        Stored current = prices.get(key);
        if (current != null && current.version() >= u.version()) return false; // duplicate or out of order
        prices.put(key, new Stored(u.priceMinor(), u.version()));
        return true;
    }

    /** Records that this version was seen without changing the price, so older updates that arrive later are recognised as stale. */
    void advanceVersion(int listingId, int night, int version) {
        Key key = new Key(listingId, night);
        Stored current = prices.get(key);
        if (current != null && current.version() < version) prices.put(key, new Stored(current.priceMinor(), version));
    }

    Optional<Stored> get(int listingId, int night) { return Optional.ofNullable(prices.get(new Key(listingId, night))); }
}

final class PriceUpdatePipeline {
    private final Map<Key, PriceUpdate> pending = new HashMap<>();
    private final PriceIndex index;
    private final double minChangeRatio; // do not touch the index for changes under this fraction
    private int received = 0;

    PriceUpdatePipeline(PriceIndex index, double minChangeRatio) { this.index = index; this.minChangeRatio = minChangeRatio; }

    void submit(PriceUpdate u) {
        received++;
        pending.merge(new Key(u.listingId(), u.night()), u, (held, incoming) -> incoming.version() > held.version() ? incoming : held); // coalesce: only the newest per key survives the window
    }

    /** Called on a timer (for example every second) or when the batch is big enough. */
    FlushReport flush() {
        int applied = 0, skipped = 0, stale = 0, coalesced = received - pending.size();
        for (PriceUpdate u : pending.values()) {
            Stored current = index.get(u.listingId(), u.night()).orElse(null);
            if (current != null && current.version() >= u.version()) stale++;
            else if (current != null && Math.abs(u.priceMinor() - current.priceMinor()) / (double) current.priceMinor() < minChangeRatio) {
                index.advanceVersion(u.listingId(), u.night(), u.version()); // skip the write of the price, but remember we have seen this version
                skipped++;
            } else if (index.apply(u)) applied++;
        }
        pending.clear();
        received = 0;
        return new FlushReport(applied, coalesced, skipped, stale);
    }
}
```
:::

:::go
```go
import "math"

type PriceUpdate struct {
	ListingID, Night int
	PriceMinor       int64 // integer minor units
	Version          int   // increases per (listing, night); newest wins
}

type Stored struct {
	PriceMinor int64
	Version    int
}

type key struct{ listingID, night int }

// PriceIndex is the search copy of prices: an approximation that only moves forward in version.
type PriceIndex struct{ prices map[key]Stored }

func NewPriceIndex() *PriceIndex { return &PriceIndex{prices: map[key]Stored{}} }

// Apply applies the update unless the index already holds this version or a newer one.
func (p *PriceIndex) Apply(u PriceUpdate) bool {
	k := key{u.ListingID, u.Night}
	if cur, ok := p.prices[k]; ok && cur.Version >= u.Version {
		return false // duplicate or out of order
	}
	p.prices[k] = Stored{u.PriceMinor, u.Version}
	return true
}

// AdvanceVersion records that this version was seen without changing the price,
// so older updates that arrive later are recognised as stale.
func (p *PriceIndex) AdvanceVersion(listingID, night, version int) {
	k := key{listingID, night}
	if cur, ok := p.prices[k]; ok && cur.Version < version {
		p.prices[k] = Stored{cur.PriceMinor, version}
	}
}

func (p *PriceIndex) Get(listingID, night int) (Stored, bool) {
	s, ok := p.prices[key{listingID, night}]
	return s, ok
}

type FlushReport struct {
	Applied, Coalesced, Skipped, Stale int // Coalesced: a newer update for the same key was in the window
}

type PriceUpdatePipeline struct {
	index          *PriceIndex
	minChangeRatio float64 // do not touch the index for changes under this fraction
	pending        map[key]PriceUpdate
	received       int
}

func NewPriceUpdatePipeline(index *PriceIndex, minChangeRatio float64) *PriceUpdatePipeline {
	return &PriceUpdatePipeline{index: index, minChangeRatio: minChangeRatio, pending: map[key]PriceUpdate{}}
}

func (p *PriceUpdatePipeline) Submit(u PriceUpdate) {
	p.received++
	k := key{u.ListingID, u.Night}
	if held, ok := p.pending[k]; !ok || u.Version > held.Version {
		p.pending[k] = u // coalesce: only the newest per key survives the window
	}
}

// Flush is called on a timer (for example every second) or when the batch is big enough.
func (p *PriceUpdatePipeline) Flush() FlushReport {
	report := FlushReport{Coalesced: p.received - len(p.pending)}
	for _, u := range p.pending {
		cur, ok := p.index.Get(u.ListingID, u.Night)
		switch {
		case ok && cur.Version >= u.Version:
			report.Stale++
		case ok && math.Abs(float64(u.PriceMinor-cur.PriceMinor))/float64(cur.PriceMinor) < p.minChangeRatio:
			p.index.AdvanceVersion(u.ListingID, u.Night, u.Version) // skip the write of the price, but remember we have seen this version
			report.Skipped++
		case p.index.Apply(u):
			report.Applied++
		}
	}
	clear(p.pending)
	p.received = 0
	return report
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Clone, Copy, Debug)]
struct PriceUpdate {
    listing_id: u32,
    night: u32,
    price_minor: i64, // integer minor units
    version: u32,     // increases per (listing, night); newest wins
}

#[derive(Clone, Copy, Debug)]
struct Stored {
    price_minor: i64,
    version: u32,
}

type Key = (u32, u32);

/// The search copy of prices: an approximation that only moves forward in version.
#[derive(Default)]
struct PriceIndex {
    prices: HashMap<Key, Stored>,
}

impl PriceIndex {
    /// Applies the update unless the index already holds this version or a newer one.
    fn apply(&mut self, u: PriceUpdate) -> bool {
        let key = (u.listing_id, u.night);
        if matches!(self.prices.get(&key), Some(cur) if cur.version >= u.version) {
            return false; // duplicate or out of order
        }
        self.prices.insert(key, Stored { price_minor: u.price_minor, version: u.version });
        true
    }

    /// Records that this version was seen without changing the price, so older updates that arrive later are recognised as stale.
    fn advance_version(&mut self, listing_id: u32, night: u32, version: u32) {
        if let Some(cur) = self.prices.get_mut(&(listing_id, night)) {
            if cur.version < version {
                cur.version = version;
            }
        }
    }

    fn get(&self, listing_id: u32, night: u32) -> Option<Stored> {
        self.prices.get(&(listing_id, night)).copied()
    }
}

#[derive(Default, Debug)]
struct FlushReport {
    applied: usize,
    coalesced: usize, // a newer update for the same key was in the window
    skipped: usize,   // change below the threshold
    stale: usize,     // older than what the index holds
}

struct PriceUpdatePipeline<'a> {
    index: &'a mut PriceIndex,
    min_change_ratio: f64, // do not touch the index for changes under this fraction
    pending: HashMap<Key, PriceUpdate>,
    received: usize,
}

impl<'a> PriceUpdatePipeline<'a> {
    fn new(index: &'a mut PriceIndex, min_change_ratio: f64) -> Self {
        Self { index, min_change_ratio, pending: HashMap::new(), received: 0 }
    }

    fn submit(&mut self, u: PriceUpdate) {
        self.received += 1;
        let held = self.pending.entry((u.listing_id, u.night)).or_insert(u);
        if u.version > held.version {
            *held = u; // coalesce: only the newest per key survives the window
        }
    }

    /// Called on a timer (for example every second) or when the batch is big enough.
    fn flush(&mut self) -> FlushReport {
        let mut report = FlushReport { coalesced: self.received - self.pending.len(), ..Default::default() };
        for (_, u) in self.pending.drain() {
            match self.index.get(u.listing_id, u.night) {
                Some(cur) if cur.version >= u.version => report.stale += 1,
                Some(cur) if (u.price_minor - cur.price_minor).abs() as f64 / (cur.price_minor as f64) < self.min_change_ratio => {
                    self.index.advance_version(u.listing_id, u.night, u.version); // skip the write of the price, but remember we have seen this version
                    report.skipped += 1;
                }
                _ => {
                    if self.index.apply(u) {
                        report.applied += 1;
                    }
                }
            }
        }
        self.received = 0;
        report
    }
}
```
:::

Three properties are worth saying out loud. **Skipping bounds the error:** because the threshold is compared against what search holds, not against the previous event, small changes cannot accumulate: the search price is always within the threshold of the newest price that was flushed. **A skipped update must still advance the version.** My first version of this code did not, and a randomised test caught it: after the newest update was skipped as "too small", an older update that arrived late had a higher version than the index and overwrote it, so search drifted to a price that was neither the newest nor within the threshold of it. Recording the skipped version (without touching the price) makes the late update stale. **The authority is never skipped:** the price store takes every event, and checkout reads from it.

### Keeping search honest about price

- **Index only what search needs:** a nightly price per (listing, date) lives in a compact, separate structure (doc values or a side store) and is updated by partial updates, not by reindexing the whole listing document with its text and photos.
- **Show a price that is true for the dates:** for a dated search, compute the total from the nightly prices for those nights; for undated searches show a representative "from" price and say so.
- **Re-quote on view and at booking:** when the guest opens the listing, fetch the exact total from the authority. At the start of checkout, return a **quote** with an id and a short expiry (for example 10 to 15 minutes) that fixes the price; a price change after that does not surprise the guest mid-payment. If the quote expired and the price rose, say so explicitly.
- **Measure the damage:** track the share of listing opens where the exact price differs from the search price by more than 2%, and the share of checkouts that show a different total. Those are the user-visible symptoms of staleness.

### Handling bursts

- **Prioritise:** near-term dates and listings with recent searches first; far-future dates can wait.
- **Backpressure:** bound the pending set and the in-flight bulk requests; when the search cluster slows, let the log absorb the burst rather than dropping events.
- **Batch writes:** bulk partial updates (hundreds per request) with a per-shard rate limit, and retries with jitter.
- **Idempotent backfills:** after a model change you can replay a day of events safely because versions make the replay harmless.

### Trade-offs

| Choice | Benefit | Cost |
|---|---|---|
| Per-key version in the event | Safe with duplicates and reordering | Needs a version source across writers |
| Coalescing window | Fewer writes, smoother load | Adds up to one window of delay |
| Skip changes below a threshold | Large drop in index writes | Search price can be off by up to the threshold |
| Search copy is approximate | Cheap and fast | Needs re-quote at view and booking |
| Separate price store from the listing document | Cheap partial updates | Two places to keep consistent |

### Follow-ups

- **"A host sets a price by hand while the model updates it?"** The host edit gets a higher version (or a lock flag the model respects), and the model never overrides a pinned night.
- **"How do you handle currency?"** Keep prices in the listing's currency in minor units and convert for display with a rate cache; the booking is charged in a defined currency with the rate locked in the quote.
- **"How do you roll out a new model?"** Shadow-compute and compare to current prices, release by market, watch conversion and host opt-outs, and keep a kill switch that freezes updates.
- **"What if the pipeline stalls?"** Alert on consumer lag and on the age of the newest indexed price per region; the authority and checkout keep working because they do not depend on the search copy.

### References

- Martin Kleppmann, *Designing Data-Intensive Applications*: log-based messaging, ordering within a partition, idempotent consumers.
- Apache Kafka documentation: partitioning, consumer groups and compacted topics (a compacted topic keeps the latest value per key).
- Elasticsearch documentation: partial updates and bulk requests.

This is one of a set of Airbnb system design and backend questions a reader shared. The thresholds, windows and quote lifetimes are illustrative. The pipeline code was run in all four languages against shuffled, duplicated update streams: with no threshold the search copy always equals the newest version of every key, and with a 1% threshold it stayed within 1% of it. That test is what exposed the skipped-version bug described above.

## Design guest-host messaging with translation and attachments: keeping messages ordered and delivered when one side is offline for days
<!--
id: design-guest-host-messaging
level: lead
tags: system design, messaging, ordering, idempotency, offline sync, cursors, translation, attachments, push notifications
minutes: 30
-->

> [!PROMPT]
> Design guest-host messaging with automatic translation and attachments. How do you keep messages ordered and delivered when one side is offline for days? Cover the data model, sending, delivery to online and offline users, translation, attachments, and what you would monitor.

> [!HINT]
> - What gives a message its position in a conversation, the sender's clock or the server?
> - A client sends, loses the connection and retries. How do you avoid a duplicate message?
> - When the recipient is offline for days, what do they need when they come back: pushes, or a way to ask "what did I miss"?

> [!TLDR]
> Make the server the authority on order: every message in a conversation gets a per-conversation sequence number when it is stored, and clients sort by it, never by their own clocks. Make sending idempotent with a client-generated message id so a retry returns the stored message instead of adding a duplicate. Treat the real-time channel (WebSocket, push) as a hint to fetch, not as the delivery guarantee: the durable record is the conversation log, and every client keeps a cursor (the last sequence it has seen) and calls "give me everything after N". That makes offline for days the same as offline for a second. Push notifications and email only tell an offline user that something is waiting. Translate lazily per (message, target language), cache the result, and show the original too. Upload attachments directly to object storage with a pre-signed URL, scan them, and put only a reference in the message.

### Requirements

- **Ordering within a conversation** (a guest, a host and maybe co-hosts). Global ordering across conversations is not needed.
- **No loss, no duplicates** as seen by the user, over flaky mobile networks.
- **Offline for days:** catch up fully and cheaply on return; notify through push, email and SMS according to preferences.
- **Translation:** each side reads in their own language, with the original available.
- **Attachments:** photos, documents; virus scanning; size limits.
- **Safety:** abuse and spam detection, off-platform payment scams, reporting and retention rules.

### Data model

- **Conversation:** id, participants, listing and booking context, created time.
- **Message:** conversation id, **seq** (per-conversation, gap-free, assigned by the server), sender, client message id, body, language detected, attachment references, created time, status flags (deleted, flagged).
- **Delivery state:** per participant, a cursor (last seq delivered and last seq read). Read receipts are derived from cursors, not stored per message.
- **Translations:** (conversation, seq, language) to text, created lazily.

Partition by conversation id: all messages of one conversation live together, so a single writer per conversation can assign sequence numbers without a global counter.

### Sending and ordering

1. The client generates a message id (a UUID) and shows the message immediately as "sending".
2. It posts (conversation, client id, text). The server, in one transaction, checks for an existing message with the same (sender, client id); if found it returns that message (**idempotent retry**). Otherwise it assigns `seq = last_seq + 1`, stores the message, and appends to an outbox.
3. The server replies with the stored message including `seq`; the client replaces its local copy.
4. The outbox publishes the event to the real-time gateway and to the notification service.

Sequence assignment needs an atomic increment per conversation: a counter row updated in the same transaction (`UPDATE conversations SET last_seq = last_seq + 1 ... RETURNING last_seq`), or a single-writer partition in a log. The cost is a lock held for the duration of one tiny transaction, which is fine because contention is one conversation, not the world. Never order by client timestamps: phones have wrong clocks, and two people writing at the same moment need one agreed order.

### The core model

:::nodejs
```ts
interface Message {
  seq: number; // per conversation, 1, 2, 3, ... assigned by the server
  sender: string;
  clientMsgId: string;
  text: string;
}

class Conversation {
  private readonly messages: Message[] = [];
  private readonly byClientId = new Map<string, Message>();

  /** Idempotent: a retry with the same (sender, clientMsgId) returns the stored message instead of adding a duplicate. */
  send(sender: string, clientMsgId: string, text: string): Message {
    const dedupKey = `${sender}:${clientMsgId}`;
    const existing = this.byClientId.get(dedupKey);
    if (existing) return existing;
    const message: Message = { seq: this.messages.length + 1, sender, clientMsgId, text };
    this.messages.push(message);
    this.byClientId.set(dedupKey, message);
    return message;
  }

  /** Everything after a cursor, in order: what an offline client asks for when it comes back. */
  fetchAfter(cursor: number, limit = 50): Message[] {
    return this.messages.slice(cursor, cursor + limit); // seq n is at index n - 1, so index `cursor` is seq cursor + 1
  }
}

/** Delivery is at-least-once: until a client acknowledges, the same messages are offered again. */
class DeliveryCursors {
  private readonly acked = new Map<string, number>();

  next(user: string, conversation: Conversation, limit = 50): Message[] {
    return conversation.fetchAfter(this.acked.get(user) ?? 0, limit);
  }

  ack(user: string, seq: number): void {
    this.acked.set(user, Math.max(this.acked.get(user) ?? 0, seq)); // never moves backwards
  }
}

/** Translate each (message, language) at most once, and only when someone reads it. */
class TranslationCache {
  private readonly cache = new Map<string, string>();
  constructor(private readonly translate: (text: string, language: string) => string) {}

  get(message: Message, language: string): string {
    const key = `${message.seq}:${language}`;
    let result = this.cache.get(key);
    if (result === undefined) {
      result = this.translate(message.text, language);
      this.cache.set(key, result);
    }
    return result;
  }
}
```
:::

:::java
```java
import java.util.*;
import java.util.function.BiFunction;

record Message(int seq, String sender, String clientMsgId, String text) {} // seq: per conversation, 1, 2, 3, ... assigned by the server

final class Conversation {
    private final List<Message> messages = new ArrayList<>();
    private final Map<String, Message> byClientId = new HashMap<>();

    /** Idempotent: a retry with the same (sender, clientMsgId) returns the stored message instead of adding a duplicate. */
    synchronized Message send(String sender, String clientMsgId, String text) {
        String dedupKey = sender + ":" + clientMsgId;
        Message existing = byClientId.get(dedupKey);
        if (existing != null) return existing;
        Message message = new Message(messages.size() + 1, sender, clientMsgId, text);
        messages.add(message);
        byClientId.put(dedupKey, message);
        return message;
    }

    /** Everything after a cursor, in order: what an offline client asks for when it comes back. */
    synchronized List<Message> fetchAfter(int cursor, int limit) {
        int from = Math.min(cursor, messages.size()); // seq n is at index n - 1, so index `cursor` is seq cursor + 1
        return List.copyOf(messages.subList(from, Math.min(from + limit, messages.size())));
    }
}

/** Delivery is at-least-once: until a client acknowledges, the same messages are offered again. */
final class DeliveryCursors {
    private final Map<String, Integer> acked = new HashMap<>();

    List<Message> next(String user, Conversation conversation, int limit) {
        return conversation.fetchAfter(acked.getOrDefault(user, 0), limit);
    }

    void ack(String user, int seq) {
        acked.merge(user, seq, Math::max); // never moves backwards
    }
}

/** Translate each (message, language) at most once, and only when someone reads it. */
final class TranslationCache {
    private record Key(int seq, String language) {}
    private final Map<Key, String> cache = new HashMap<>();
    private final BiFunction<String, String, String> translate;

    TranslationCache(BiFunction<String, String, String> translate) { this.translate = translate; }

    String get(Message message, String language) {
        return cache.computeIfAbsent(new Key(message.seq(), language), k -> translate.apply(message.text(), language));
    }
}
```
:::

:::go
```go
import (
	"fmt"
	"sync"
)

type Message struct {
	Seq         int // per conversation, 1, 2, 3, ... assigned by the server
	Sender      string
	ClientMsgID string
	Text        string
}

type Conversation struct {
	mu         sync.Mutex
	messages   []Message
	byClientID map[string]Message
}

func NewConversation() *Conversation { return &Conversation{byClientID: map[string]Message{}} }

// Send is idempotent: a retry with the same (sender, clientMsgID) returns the stored message instead of adding a duplicate.
func (c *Conversation) Send(sender, clientMsgID, text string) Message {
	c.mu.Lock()
	defer c.mu.Unlock()
	dedupKey := sender + ":" + clientMsgID
	if existing, ok := c.byClientID[dedupKey]; ok {
		return existing
	}
	m := Message{Seq: len(c.messages) + 1, Sender: sender, ClientMsgID: clientMsgID, Text: text}
	c.messages = append(c.messages, m)
	c.byClientID[dedupKey] = m
	return m
}

// FetchAfter returns everything after a cursor, in order: what an offline client asks for when it comes back.
func (c *Conversation) FetchAfter(cursor, limit int) []Message {
	c.mu.Lock()
	defer c.mu.Unlock()
	from := min(cursor, len(c.messages)) // seq n is at index n - 1, so index cursor is seq cursor + 1
	to := min(from+limit, len(c.messages))
	return append([]Message(nil), c.messages[from:to]...)
}

// DeliveryCursors is at-least-once: until a client acknowledges, the same messages are offered again.
type DeliveryCursors struct{ acked map[string]int }

func NewDeliveryCursors() *DeliveryCursors { return &DeliveryCursors{acked: map[string]int{}} }

func (d *DeliveryCursors) Next(user string, c *Conversation, limit int) []Message {
	return c.FetchAfter(d.acked[user], limit)
}

func (d *DeliveryCursors) Ack(user string, seq int) {
	d.acked[user] = max(d.acked[user], seq) // never moves backwards
}

// TranslationCache translates each (message, language) at most once, and only when someone reads it.
type TranslationCache struct {
	translate func(text, language string) string
	cache     map[string]string
}

func NewTranslationCache(translate func(text, language string) string) *TranslationCache {
	return &TranslationCache{translate: translate, cache: map[string]string{}}
}

func (t *TranslationCache) Get(m Message, language string) string {
	key := fmt.Sprintf("%d:%s", m.Seq, language)
	result, ok := t.cache[key]
	if !ok {
		result = t.translate(m.Text, language)
		t.cache[key] = result
	}
	return result
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
struct Message {
    seq: usize, // per conversation, 1, 2, 3, ... assigned by the server
    sender: String,
    client_msg_id: String,
    text: String,
}

/// One writer per conversation: &mut self is the single-writer rule. In a service, wrap it in a Mutex or a partition owner.
#[derive(Default)]
struct Conversation {
    messages: Vec<Message>,
    by_client_id: HashMap<String, usize>, // dedup key -> index into messages
}

impl Conversation {
    /// Idempotent: a retry with the same (sender, client_msg_id) returns the stored message instead of adding a duplicate.
    fn send(&mut self, sender: &str, client_msg_id: &str, text: &str) -> Message {
        let dedup_key = format!("{sender}:{client_msg_id}");
        if let Some(&index) = self.by_client_id.get(&dedup_key) {
            return self.messages[index].clone();
        }
        let message = Message { seq: self.messages.len() + 1, sender: sender.into(), client_msg_id: client_msg_id.into(), text: text.into() };
        self.by_client_id.insert(dedup_key, self.messages.len());
        self.messages.push(message.clone());
        message
    }

    /// Everything after a cursor, in order: what an offline client asks for when it comes back.
    fn fetch_after(&self, cursor: usize, limit: usize) -> &[Message] {
        let from = cursor.min(self.messages.len()); // seq n is at index n - 1, so index `cursor` is seq cursor + 1
        &self.messages[from..(from + limit).min(self.messages.len())]
    }
}

/// Delivery is at-least-once: until a client acknowledges, the same messages are offered again.
#[derive(Default)]
struct DeliveryCursors {
    acked: HashMap<String, usize>,
}

impl DeliveryCursors {
    fn next<'a>(&self, user: &str, conversation: &'a Conversation, limit: usize) -> &'a [Message] {
        conversation.fetch_after(self.acked.get(user).copied().unwrap_or(0), limit)
    }

    fn ack(&mut self, user: &str, seq: usize) {
        let cursor = self.acked.entry(user.to_string()).or_insert(0);
        *cursor = (*cursor).max(seq); // never moves backwards
    }
}

/// Translate each (message, language) at most once, and only when someone reads it.
struct TranslationCache {
    translate: Box<dyn Fn(&str, &str) -> String>,
    cache: HashMap<(usize, String), String>,
}

impl TranslationCache {
    fn new(translate: impl Fn(&str, &str) -> String + 'static) -> Self {
        Self { translate: Box::new(translate), cache: HashMap::new() }
    }

    fn get(&mut self, message: &Message, language: &str) -> &str {
        self.cache.entry((message.seq, language.to_string())).or_insert_with(|| (self.translate)(&message.text, language))
    }
}
```
:::

### Delivering to online and offline users

- **Online:** the client holds a WebSocket (or a long-lived stream) to a gateway. The server pushes "conversation C has seq N". The client then fetches anything after its cursor. Pushing the event and fetching by cursor (instead of trusting the pushed payload alone) means a missed push cannot lose a message: the next fetch fills the gap.
- **Offline:** the notification service sends a push, and after a delay an email or SMS if the preference says so, and coalesces ("3 new messages") instead of sending one per message. Nothing is queued per device; the log is the queue.
- **Return after days:** the client sends its cursor per conversation (or one call returning the conversations with a newer `last_seq`). It receives the missing messages in order. A client that lost its local data uses cursor 0 and pages through history.
- **Gaps:** because `seq` is gap-free, a client that sees 7 then 9 knows 8 is missing and fetches it.
- **Retention:** the log is kept according to policy and legal requirements; deleted messages leave a tombstone so the sequence stays contiguous.

### Translation

- Detect the language of each message once, and store it.
- Translate **on read, per target language**, then cache the result (the cache above): most messages are read in one language, so translating every message into every language would waste money.
- Always keep and show the original; machine translation can be wrong about names, dates and tone. Offer "show original".
- Moderate before and after translation, and do not let the translation service see attachments or data it does not need. Treat the translator as an unreliable dependency: a timeout shows the original with a "translation unavailable" note rather than blocking the message.

### Attachments

- The client asks the server for a **pre-signed upload URL**, uploads the file straight to object storage (not through your API servers), then sends a message referencing the object key.
- A scanning job (malware, nudity and policy checks) runs before the file is made visible; until then, the message shows a placeholder.
- Enforce type and size limits, strip metadata (location) from images, serve through a CDN with short-lived signed URLs, and never serve user uploads from the main domain.

### Scale and operations

- **Storage:** messages are small and append-only. A wide-column store or a sharded relational table keyed by (conversation, seq) fits; hot recent messages come from cache.
- **Gateway:** stateful connections need load balancing with sticky routing and a pub/sub layer (for example Redis or a log) to fan an event out to the gateway that holds the user's connection.
- **Monitor:** end-to-end delivery latency, the fraction of sends that were retried (idempotency hit rate), push delivery rate, translation latency and cache hit rate, and cursor lag (how far behind active clients are).

### Edge cases

- **Group conversations (co-hosts):** the same model; each participant has a cursor.
- **Edits and deletes:** model them as new events that reference the original `seq`, so ordering and cursors stay simple.
- **Two devices for one user:** cursors are per user and device for delivery, and read state is per user.
- **Clock skew:** never compare device timestamps for order; show times from the server.
- **Spam and scams:** rate limits per sender, link and phone number detection, and warnings about leaving the platform to pay.

### Follow-ups

- **"Why not just use timestamps?"** They are not unique, not monotonic across devices and not trustworthy. A per-conversation sequence is cheap and gives a total order.
- **"What if the sequence counter becomes a hotspot?"** A single conversation is low traffic. Where it is not (a huge group), batch or use a log partition as the single writer.
- **"How do you guarantee exactly-once?"** You do not; you give at-least-once delivery with idempotent send (client id) and idempotent receive (clients ignore a seq they already have), which looks exactly-once to the user.
- **"How would you add end-to-end encryption?"** The server can no longer translate or scan content, so translation and moderation move to the client or to explicit user-initiated flows; it is a product decision with large trade-offs.

### References

- Martin Kleppmann, *Designing Data-Intensive Applications*: logs, ordering and idempotence.
- Amazon S3 documentation: presigned URLs.
- RFC 6455: The WebSocket Protocol.

This is one of a set of Airbnb system design and backend questions a reader shared. The data model and the choice of delivery channels are a generic design. The conversation, cursor and translation-cache code was run in all four languages against random interleavings of sends and retries from two senders; sequence numbers stayed gap-free, retries never duplicated, and an offline reader received everything exactly in order.

## A guest's payment is authorized but the booking service crashes before confirming: where does the fix belong and how do you recover stuck pending bookings?
<!--
id: payment-authorized-booking-pending-recovery
level: senior
tags: backend, payments, reliability, saga, outbox, reconciliation, idempotency, state machine, recovery
minutes: 28
-->

> [!PROMPT]
> A guest's payment is authorized, but the booking service crashes before confirming the reservation. The host never sees the booking, and the guest sees "pending" forever. Where does the fix belong, and how do you recover these bookings? Explain how you would prevent the situation and how you would repair the ones that already exist.

> [!HINT]
> - Which steps of "reserve, charge, confirm" can fail independently, and what does each failure leave behind?
> - If the process that should finish the job is gone, what else can notice that the job is unfinished?
> - Is "authorized" a final state of money?

> [!TLDR]
> The bug is a multi-step workflow whose progress lives only in a process's memory, so a crash strands it. The fix belongs in the design, not in a try/catch: record intent durably before the risky call (a `pending` booking with the payment id and an idempotency key), make each step idempotent, and make the state machine resumable. Then add a recovery path that does not depend on the crashed process: a webhook from the payment provider (which fires even if your service was down, and is retried) and a periodic reconciler that finds bookings stuck in `pending` for longer than a few minutes, asks the payment provider for the truth by payment id, and finishes the job: confirm if the money is authorized and the dates are still held, or void the authorization and release the dates if not. Notify host and guest from an outbox in the same transaction as the confirmation. Authorizations expire (often after about a week), so stuck money resolves itself eventually, but the guest should not wait for that.

### What went wrong

```text
1. create booking (pending), hold dates           ✓
2. authorize payment                              ✓  (money is on hold at the guest's bank)
3. ── crash ──
4. confirm booking, notify host                   ✗  never runs
```

Each step can fail independently, and there is no distributed transaction across your database and the payment provider. After a crash between 2 and 4 you have a payment without a confirmed booking, which is the worst combination: the guest's money is held and they have nothing. The mirror image (a confirmed booking without payment) is just as bad, so the ordering matters and so does the recovery.

### Prevent it: make the workflow durable and resumable

1. **Write intent first.** Insert the booking as `pending` with a unique **idempotency key** and the dates held, *before* calling the payment provider. The database now knows a payment may be in flight.
2. **Call the provider with that key**, and store the provider's payment id on the booking as soon as it is known (create the payment intent first, store its id, then authorize).
3. **Confirm in one transaction:** set `confirmed` only where status is still `pending` (a compare-and-set), write the host and guest notifications to an **outbox** in the same transaction, and capture the payment later (at check-in or after confirmation).
4. **Idempotent everywhere.** Confirming twice must do nothing the second time; voiding twice must do nothing the second time. Then any component may retry any step safely.

This is the saga pattern in miniature: a sequence of local steps with explicit states, where each step can be retried and a failure triggers a compensation (void the authorization, release the dates).

### Recover: two independent mechanisms

- **Webhook from the payment provider** (`payment.authorized`, `payment.failed`): the provider calls you when the state changes and retries until you answer. If your service was down, the event is delivered when it comes back. Handle it with the same idempotent confirm logic. Do not trust the webhook body alone; fetch the payment by id (or verify the signature) before acting.
- **A reconciler (sweeper):** every minute or two, find bookings that are `pending` and older than a threshold (longer than any normal checkout takes), and for each one ask the provider for the payment's real state. This catches lost webhooks, bugs and crashes in any component, because it does not depend on any of them.

Decision table for one stuck booking:

| Payment state at the provider | Dates still held? | Action |
|---|---|---|
| Authorized (or captured) | Yes | Confirm the booking, write the outbox events |
| Authorized (or captured) | No (hold expired, someone else booked) | Void or refund the payment, cancel the booking, tell the guest and offer alternatives |
| Failed, voided or expired | Any | Cancel the booking, release the hold |
| No payment was ever created | Hold expired | Cancel the booking, release the hold |
| The provider call itself failed | Any | Leave it `pending` and retry on the next sweep |

### The recovery logic in code

:::nodejs
```ts
type BookingStatus = 'pending' | 'confirmed' | 'cancelled';
type PaymentState = 'authorized' | 'captured' | 'failed' | 'voided' | 'none';

interface Booking {
  id: string;
  status: BookingStatus;
  paymentId: string | null;
  createdAt: number; // ms
  holdUntil: number; // ms: how long the dates are held for this booking
}

interface Payments {
  /** The provider's truth. May throw when the provider is unavailable. */
  state(paymentId: string): PaymentState;
  void(paymentId: string): void;
}

interface RecoveryReport {
  confirmed: number;
  cancelled: number;
  voided: number;
  retryLater: number;
}

class BookingRecovery {
  readonly outbox: { type: 'booking.confirmed' | 'booking.cancelled'; bookingId: string }[] = [];

  constructor(
    private readonly bookings: Map<string, Booking>,
    private readonly payments: Payments,
    private readonly now: () => number,
    private readonly stuckAfterMs = 120_000,
  ) {}

  /** Safe to run as often as you like, from several workers: every transition is a compare-and-set on `pending`. */
  sweep(): RecoveryReport {
    const report: RecoveryReport = { confirmed: 0, cancelled: 0, voided: 0, retryLater: 0 };
    for (const booking of this.bookings.values()) {
      if (booking.status !== 'pending' || this.now() - booking.createdAt < this.stuckAfterMs) continue;

      let payment: PaymentState = 'none';
      if (booking.paymentId !== null) {
        try {
          payment = this.payments.state(booking.paymentId);
        } catch {
          report.retryLater += 1; // the provider is down: do not guess
          continue;
        }
      }

      const holdValid = this.now() <= booking.holdUntil;
      const hasMoney = payment === 'authorized' || payment === 'captured';

      if (hasMoney && holdValid) {
        this.transition(booking, 'confirmed');
        report.confirmed += 1;
      } else if (hasMoney) {
        this.payments.void(booking.paymentId!); // idempotent at the provider
        this.transition(booking, 'cancelled');
        report.voided += 1;
        report.cancelled += 1;
      } else if (payment === 'none' && holdValid) {
        // no payment yet and the guest may still be on the payment page: wait for the hold to run out
        report.retryLater += 1;
      } else {
        this.transition(booking, 'cancelled');
        report.cancelled += 1;
      }
    }
    return report;
  }

  /** In a database: UPDATE bookings SET status = $2 WHERE id = $1 AND status = 'pending', plus the outbox insert in the same transaction. */
  private transition(booking: Booking, to: 'confirmed' | 'cancelled'): void {
    if (booking.status !== 'pending') return;
    booking.status = to;
    this.outbox.push({ type: to === 'confirmed' ? 'booking.confirmed' : 'booking.cancelled', bookingId: booking.id });
  }
}
```
:::

:::java
```java
import java.util.*;
import java.util.function.LongSupplier;

enum BookingStatus { PENDING, CONFIRMED, CANCELLED }
enum PaymentState { AUTHORIZED, CAPTURED, FAILED, VOIDED, NONE }

final class Booking {
    final String id;
    BookingStatus status;
    final String paymentId; // null until a payment has been created
    final long createdAt;   // ms
    final long holdUntil;   // ms: how long the dates are held for this booking

    Booking(String id, BookingStatus status, String paymentId, long createdAt, long holdUntil) {
        this.id = id; this.status = status; this.paymentId = paymentId; this.createdAt = createdAt; this.holdUntil = holdUntil;
    }
}

final class ProviderUnavailable extends RuntimeException {}

interface Payments {
    /** The provider's truth. Throws ProviderUnavailable when the provider is down. */
    PaymentState state(String paymentId);
    void voidPayment(String paymentId); // idempotent at the provider
}

record OutboxEvent(String type, String bookingId) {}
record RecoveryReport(int confirmed, int cancelled, int voided, int retryLater) {}

final class BookingRecovery {
    final List<OutboxEvent> outbox = new ArrayList<>();
    private final Map<String, Booking> bookings;
    private final Payments payments;
    private final LongSupplier now;
    private final long stuckAfterMs;

    BookingRecovery(Map<String, Booking> bookings, Payments payments, LongSupplier now, long stuckAfterMs) {
        this.bookings = bookings; this.payments = payments; this.now = now; this.stuckAfterMs = stuckAfterMs;
    }

    /** Safe to run as often as you like, from several workers: every transition is a compare-and-set on PENDING. */
    RecoveryReport sweep() {
        int confirmed = 0, cancelled = 0, voided = 0, retryLater = 0;
        for (Booking booking : bookings.values()) {
            if (booking.status != BookingStatus.PENDING || now.getAsLong() - booking.createdAt < stuckAfterMs) continue;

            PaymentState payment = PaymentState.NONE;
            if (booking.paymentId != null) {
                try {
                    payment = payments.state(booking.paymentId);
                } catch (ProviderUnavailable e) {
                    retryLater++; // the provider is down: do not guess
                    continue;
                }
            }

            boolean holdValid = now.getAsLong() <= booking.holdUntil;
            boolean hasMoney = payment == PaymentState.AUTHORIZED || payment == PaymentState.CAPTURED;

            if (hasMoney && holdValid) {
                transition(booking, BookingStatus.CONFIRMED);
                confirmed++;
            } else if (hasMoney) {
                payments.voidPayment(booking.paymentId);
                transition(booking, BookingStatus.CANCELLED);
                voided++;
                cancelled++;
            } else if (payment == PaymentState.NONE && holdValid) {
                retryLater++; // no payment yet and the guest may still be on the payment page: wait for the hold to run out
            } else {
                transition(booking, BookingStatus.CANCELLED);
                cancelled++;
            }
        }
        return new RecoveryReport(confirmed, cancelled, voided, retryLater);
    }

    /** In a database: UPDATE bookings SET status = ? WHERE id = ? AND status = 'pending', plus the outbox insert in the same transaction. */
    private void transition(Booking booking, BookingStatus to) {
        if (booking.status != BookingStatus.PENDING) return;
        booking.status = to;
        outbox.add(new OutboxEvent(to == BookingStatus.CONFIRMED ? "booking.confirmed" : "booking.cancelled", booking.id));
    }
}
```
:::

:::go
```go
import "errors"

type BookingStatus string

const (
	Pending   BookingStatus = "pending"
	Confirmed BookingStatus = "confirmed"
	Cancelled BookingStatus = "cancelled"
)

type PaymentState string

const (
	Authorized PaymentState = "authorized"
	Captured   PaymentState = "captured"
	PayFailed  PaymentState = "failed"
	PayVoided  PaymentState = "voided"
	NoPayment  PaymentState = "none"
)

type Booking struct {
	ID        string
	Status    BookingStatus
	PaymentID string // "" until a payment has been created
	CreatedAt int64  // ms
	HoldUntil int64  // ms: how long the dates are held for this booking
}

var ErrProviderUnavailable = errors.New("payment provider unavailable")

type Payments interface {
	// State is the provider's truth. It returns ErrProviderUnavailable when the provider is down.
	State(paymentID string) (PaymentState, error)
	Void(paymentID string) // idempotent at the provider
}

type OutboxEvent struct{ Type, BookingID string }

type RecoveryReport struct{ Confirmed, Cancelled, Voided, RetryLater int }

type BookingRecovery struct {
	Bookings     []*Booking // in a service this is a table; a slice keeps the sweep order obvious
	Payments     Payments
	Now          func() int64
	StuckAfterMs int64
	Outbox       []OutboxEvent
}

// Sweep is safe to run as often as you like, from several workers: every transition is a compare-and-set on Pending.
func (r *BookingRecovery) Sweep() RecoveryReport {
	var report RecoveryReport
	for _, b := range r.Bookings {
		if b.Status != Pending || r.Now()-b.CreatedAt < r.StuckAfterMs {
			continue
		}
		payment := NoPayment
		if b.PaymentID != "" {
			state, err := r.Payments.State(b.PaymentID)
			if err != nil {
				report.RetryLater++ // the provider is down: do not guess
				continue
			}
			payment = state
		}

		holdValid := r.Now() <= b.HoldUntil
		hasMoney := payment == Authorized || payment == Captured

		switch {
		case hasMoney && holdValid:
			r.transition(b, Confirmed)
			report.Confirmed++
		case hasMoney:
			r.Payments.Void(b.PaymentID)
			r.transition(b, Cancelled)
			report.Voided++
			report.Cancelled++
		case payment == NoPayment && holdValid:
			report.RetryLater++ // no payment yet and the guest may still be on the payment page: wait for the hold to run out
		default:
			r.transition(b, Cancelled)
			report.Cancelled++
		}
	}
	return report
}

// transition is, in a database: UPDATE bookings SET status = $2 WHERE id = $1 AND status = 'pending', plus the outbox insert in the same transaction.
func (r *BookingRecovery) transition(b *Booking, to BookingStatus) {
	if b.Status != Pending {
		return
	}
	b.Status = to
	kind := "booking.cancelled"
	if to == Confirmed {
		kind = "booking.confirmed"
	}
	r.Outbox = append(r.Outbox, OutboxEvent{kind, b.ID})
}
```
:::

:::rust
```rust
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BookingStatus {
    Pending,
    Confirmed,
    Cancelled,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PaymentState {
    Authorized,
    Captured,
    Failed,
    Voided,
    None,
}

struct Booking {
    id: String,
    status: BookingStatus,
    payment_id: Option<String>, // None until a payment has been created
    created_at: i64,            // ms
    hold_until: i64,            // ms: how long the dates are held for this booking
}

struct ProviderUnavailable;

trait Payments {
    /// The provider's truth. Err when the provider is down.
    fn state(&self, payment_id: &str) -> Result<PaymentState, ProviderUnavailable>;
    fn void(&mut self, payment_id: &str); // idempotent at the provider
}

#[derive(Debug, PartialEq)]
struct OutboxEvent {
    kind: &'static str,
    booking_id: String,
}

#[derive(Debug, Default, PartialEq)]
struct RecoveryReport {
    confirmed: u32,
    cancelled: u32,
    voided: u32,
    retry_later: u32,
}

struct BookingRecovery<P: Payments> {
    bookings: BTreeMap<String, Booking>,
    payments: P,
    stuck_after_ms: i64,
    outbox: Vec<OutboxEvent>,
}

impl<P: Payments> BookingRecovery<P> {
    /// Safe to run as often as you like, from several workers: every transition is a compare-and-set on Pending.
    fn sweep(&mut self, now: i64) -> RecoveryReport {
        let mut report = RecoveryReport::default();
        let ids: Vec<String> = self.bookings.keys().cloned().collect();
        for id in ids {
            let booking = &self.bookings[&id];
            if booking.status != BookingStatus::Pending || now - booking.created_at < self.stuck_after_ms {
                continue;
            }
            let payment = match &booking.payment_id {
                None => PaymentState::None,
                Some(pid) => match self.payments.state(pid) {
                    Ok(state) => state,
                    Err(ProviderUnavailable) => {
                        report.retry_later += 1; // the provider is down: do not guess
                        continue;
                    }
                },
            };
            let hold_valid = now <= booking.hold_until;
            let has_money = matches!(payment, PaymentState::Authorized | PaymentState::Captured);
            let payment_id = booking.payment_id.clone();

            if has_money && hold_valid {
                self.transition(&id, BookingStatus::Confirmed);
                report.confirmed += 1;
            } else if has_money {
                self.payments.void(payment_id.as_deref().unwrap());
                self.transition(&id, BookingStatus::Cancelled);
                report.voided += 1;
                report.cancelled += 1;
            } else if payment == PaymentState::None && hold_valid {
                report.retry_later += 1; // no payment yet and the guest may still be on the payment page: wait for the hold to run out
            } else {
                self.transition(&id, BookingStatus::Cancelled);
                report.cancelled += 1;
            }
        }
        report
    }

    /// In a database: UPDATE bookings SET status = $2 WHERE id = $1 AND status = 'pending', plus the outbox insert in the same transaction.
    fn transition(&mut self, id: &str, to: BookingStatus) {
        let booking = self.bookings.get_mut(id).unwrap();
        if booking.status != BookingStatus::Pending {
            return;
        }
        booking.status = to;
        let kind = if to == BookingStatus::Confirmed { "booking.confirmed" } else { "booking.cancelled" };
        self.outbox.push(OutboxEvent { kind, booking_id: id.to_string() });
    }
}
```
:::

The webhook handler calls the same `transition` logic for one booking. Both paths converge on one function, which is why the result does not depend on which of them gets there first.

### Where the fix does *not* belong

- **A broader `try/catch` or a `finally` block:** a crash, a deploy or a lost machine does not run `finally`.
- **Retrying in memory:** the retry dies with the process.
- **Making the guest retry:** the guest's second attempt creates a second authorization and a second booking.
- **A two-phase commit with the payment provider:** providers do not offer it; design for compensation instead.

### What the guest and host see

- While a booking is `pending`, show the guest a clear "confirming your reservation" state with a timeout promise ("we will confirm or release your payment within 15 minutes"), not an endless spinner.
- If recovery confirms it, the host and guest get the normal notifications. If it cancels, the guest gets a message that no charge will be made (an authorization is a hold, and the provider releases it), with alternatives.
- Support gets an alert when a booking is stuck beyond the reconciler's threshold twice.

### Edge cases

- **Webhook and sweeper race:** both try to confirm; the compare-and-set on `pending` lets exactly one win, and the loser does nothing.
- **Provider says authorized but the guest abandoned the page:** with the hold still valid, confirming is correct if the guest completed authorization; if the product requires an explicit guest confirmation step, that step belongs before authorization.
- **Authorization expiry:** an unresolved authorization falls off by itself after the provider's window. Do not rely on it (the guest sees money held for days), but know that the failure is bounded.
- **Money moved without a booking** (captured, no row): reconcile provider reports against bookings daily and alert on orphans.

### Follow-ups

- **"Why store the payment id before authorizing?"** So the reconciler can find the payment even when the process dies right after the provider call. If you only learn the id from the response, a crash loses it; the idempotency key lets you look it up anyway.
- **"How do you test it?"** Kill the service between each pair of steps (fault injection), then run the sweeper and assert that each booking ends confirmed with the payment held or cancelled with the payment released, never anything else.
- **"Outbox vs publishing directly?"** The outbox makes the state change and the "tell the host" event atomic, so a crash cannot confirm without notifying.

### References

- Chris Richardson, *Microservices Patterns*: the saga pattern and the transactional outbox.
- Stripe API documentation: PaymentIntents, idempotent requests, and webhooks (including retries and signature verification).
- Martin Kleppmann, *Designing Data-Intensive Applications*: reliable workflows and idempotence.

This is one of a set of Airbnb system design and backend questions a reader shared. The thresholds and the table are one reasonable policy. The recovery code was run in all four languages against bookings in each payment state, including a provider that throws, a stale hold and a second sweep that had to change nothing.

## Search is fast all year but crawls whenever a long holiday weekend opens up because availability checks explode: what do you cache and what can you never cache?
<!--
id: search-slow-holiday-weekend-cache
level: senior
tags: backend, caching, cache stampede, single flight, thundering herd, search, availability, ttl, performance
minutes: 28
-->

> [!PROMPT]
> Search is fast all year, but slows to a crawl every time a long holiday weekend opens up for booking, because availability checks explode. What do you cache, and what can you never cache? Explain why it breaks at exactly that moment and what you change.

> [!HINT]
> - What is special about the first minutes after dates open: how many people ask the same question, and how likely is that question to be in the cache?
> - Which answers are expensive to compute and tolerate being a few seconds old, and which one decides whether money changes hands?
> - What happens when a popular cache entry expires and a thousand requests all miss together?

> [!TLDR]
> At the moment a holiday weekend opens, a huge number of guests run searches for the same few date ranges and cities. Those exact queries are new, so the cache is cold, and each one triggers many availability lookups. Two things multiply the load: every request misses at once (a cache stampede, also called a thundering herd) and each miss does the expensive work again. Fix it in layers. Cache what is expensive and tolerates staleness: the date-independent geo and filter stage, availability bitmaps (derived data), and whole result pages for popular (area, dates, guests) combinations with a short TTL (tens of seconds). Prevent the stampede with request coalescing (single flight: one request recomputes, the rest wait for it), jittered TTLs so entries do not expire together, serving slightly stale data while one request refreshes in the background, and pre-warming the obvious keys before the dates open. Never cache the final bookable decision or the price quote used at checkout: those are re-checked against the source of truth inside the booking transaction, because a stale "available" there is a double booking and a stale price is a dispute.

### Why it breaks at that moment

```text
normal day:   many different queries ─▶ cache hit rate high ─▶ database/availability service mostly idle
holiday opens: millions of the SAME new query ─▶ all miss ─▶ each does N availability lookups ─▶ saturation
```

Three effects stack:

1. **Cold keys and a narrow key space:** everyone searches the same dates and the same popular cities, but those keys did not exist a minute ago.
2. **Stampede:** while the first request computes the answer, a thousand more arrive, miss and start computing the same answer. The backend sees a thousand times the work it needs.
3. **Fan-out per request:** each search checks availability for hundreds or thousands of candidate listings, so each miss costs a lot, and slow responses make clients retry and refresh, which adds more load (a retry storm).

### What to cache, with how long and why

| Data | Cache? | Freshness | Reason |
|---|---|---|---|
| Geo and static-filter candidates for an area (no dates) | Yes, long (minutes to hours) | Listings change slowly | Date-independent, so one entry serves every date range |
| Availability bitmap per listing | Yes, in memory, updated from events | Seconds | Derived from bookings; cheap to hold, expensive to recompute |
| Whole result page for popular (area, dates, guests, sort) | Yes, short TTL (for example 30 to 60 s), jittered | Seconds | Absorbs the herd; a few seconds of staleness is harmless |
| Listing details, photos, reviews | Yes, long, with CDN | Minutes to hours | Not time-critical |
| Nightly prices for search display | Yes, short TTL or versioned updates | Seconds to minutes | Approximate is fine for a result list |
| **The decision "can this guest book these dates now?"** | **Never** | Exact | Decided inside the booking transaction against the constraint |
| **The price quote used to charge the guest** | **Never as a cache; use a signed quote with a short expiry** | Exact | Must match what is charged |
| Payment state, balances, anything that moves money | Never | Exact | Source of truth only |

The rule: **a cache may make a search faster or cheaper, but it may never be the thing that decides whether a booking succeeds.** Search can be wrong by a few seconds because checkout re-checks. Checkout cannot be wrong at all.

### Preventing the stampede: single flight

The core idea is simple. When a key is missing, only one caller computes it. Everyone else who misses on the same key waits for that one computation and shares its result. The model below also shows a TTL check with an injectable clock.

:::nodejs
```ts
interface Entry<V> {
  value: V;
  expiresAt: number;
}

class TtlCache<V> {
  private readonly entries = new Map<string, Entry<V>>();
  private readonly inFlight = new Map<string, Promise<V>>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  async get(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.entries.get(key);
    if (hit && hit.expiresAt > this.now()) return hit.value;

    // Single flight: everyone who misses while a load is running waits for that one load.
    const running = this.inFlight.get(key);
    if (running) return running;

    const promise = load()
      .then((value) => {
        this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs }); // only successes are cached
        return value;
      })
      .finally(() => this.inFlight.delete(key)); // a failure is shared by the current waiters, but the next call tries again
    this.inFlight.set(key, promise);
    return promise;
  }
}
```
:::

:::java
```java
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class TtlCache<V> {
    private record Entry<V>(V value, long expiresAt) {}

    private final ConcurrentHashMap<String, Entry<V>> entries = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CompletableFuture<V>> inFlight = new ConcurrentHashMap<>();
    private final long ttlMs;
    private final LongSupplier now;

    TtlCache(long ttlMs, LongSupplier now) { this.ttlMs = ttlMs; this.now = now; }

    private V fresh(String key) {
        Entry<V> hit = entries.get(key);
        return hit != null && hit.expiresAt() > now.getAsLong() ? hit.value() : null;
    }

    V get(String key, Supplier<V> load) {
        V cached = fresh(key);
        if (cached != null) return cached;

        // Single flight: the first caller to register becomes the leader; everyone else waits for its result.
        CompletableFuture<V> mine = new CompletableFuture<>();
        CompletableFuture<V> leader = inFlight.putIfAbsent(key, mine);
        if (leader != null) return leader.join(); // a failure surfaces here as a CompletionException

        try {
            cached = fresh(key); // another leader may have finished between our first check and registering
            V value = cached != null ? cached : load.get();
            if (cached == null) entries.put(key, new Entry<>(value, now.getAsLong() + ttlMs)); // only successes are cached
            mine.complete(value);
            return value;
        } catch (RuntimeException e) {
            mine.completeExceptionally(e); // shared with the current waiters; the next call tries again
            throw e;
        } finally {
            inFlight.remove(key, mine);
        }
    }
}
```
:::

:::go
```go
import "sync"

type entry[V any] struct {
	value     V
	expiresAt int64
}

// flight is one in-progress load that every concurrent caller for the same key shares.
type flight[V any] struct {
	done  chan struct{}
	value V
	err   error
}

type TtlCache[V any] struct {
	mu       sync.Mutex
	entries  map[string]entry[V]
	inFlight map[string]*flight[V]
	ttlMs    int64
	now      func() int64
}

func NewTtlCache[V any](ttlMs int64, now func() int64) *TtlCache[V] {
	return &TtlCache[V]{entries: map[string]entry[V]{}, inFlight: map[string]*flight[V]{}, ttlMs: ttlMs, now: now}
}

func (c *TtlCache[V]) Get(key string, load func() (V, error)) (V, error) {
	c.mu.Lock()
	if e, ok := c.entries[key]; ok && e.expiresAt > c.now() {
		c.mu.Unlock()
		return e.value, nil
	}
	// Single flight: everyone who misses while a load is running waits for that one load.
	if f, ok := c.inFlight[key]; ok {
		c.mu.Unlock()
		<-f.done
		return f.value, f.err
	}
	f := &flight[V]{done: make(chan struct{})}
	c.inFlight[key] = f
	c.mu.Unlock()

	f.value, f.err = load()

	c.mu.Lock()
	if f.err == nil { // only successes are cached; a failure is shared by the current waiters and the next call tries again
		c.entries[key] = entry[V]{f.value, c.now() + c.ttlMs}
	}
	delete(c.inFlight, key)
	c.mu.Unlock()
	close(f.done)
	return f.value, f.err
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};

/// One in-progress load that every concurrent caller for the same key shares.
struct Flight<V> {
    result: Mutex<Option<Result<V, String>>>,
    ready: Condvar,
}

struct State<V> {
    entries: HashMap<String, (V, u64)>, // value, expires_at
    in_flight: HashMap<String, Arc<Flight<V>>>,
}

struct TtlCache<V: Clone> {
    ttl_ms: u64,
    now: Box<dyn Fn() -> u64 + Send + Sync>,
    state: Mutex<State<V>>,
}

impl<V: Clone> TtlCache<V> {
    fn new(ttl_ms: u64, now: impl Fn() -> u64 + Send + Sync + 'static) -> Self {
        Self { ttl_ms, now: Box::new(now), state: Mutex::new(State { entries: HashMap::new(), in_flight: HashMap::new() }) }
    }

    fn get(&self, key: &str, load: impl FnOnce() -> Result<V, String>) -> Result<V, String> {
        let flight = {
            let mut state = self.state.lock().unwrap();
            if let Some((value, expires_at)) = state.entries.get(key) {
                if *expires_at > (self.now)() {
                    return Ok(value.clone());
                }
            }
            // Single flight: everyone who misses while a load is running waits for that one load.
            if let Some(running) = state.in_flight.get(key) {
                let running = Arc::clone(running);
                drop(state);
                let mut slot = running.result.lock().unwrap();
                while slot.is_none() {
                    slot = running.ready.wait(slot).unwrap();
                }
                return slot.clone().unwrap();
            }
            let flight = Arc::new(Flight { result: Mutex::new(None), ready: Condvar::new() });
            state.in_flight.insert(key.to_string(), Arc::clone(&flight));
            flight
        };

        let outcome = load(); // no lock is held while loading

        {
            let mut state = self.state.lock().unwrap();
            if let Ok(value) = &outcome {
                state.entries.insert(key.to_string(), (value.clone(), (self.now)() + self.ttl_ms)); // only successes are cached
            }
            state.in_flight.remove(key);
        }
        *flight.result.lock().unwrap() = Some(outcome.clone());
        flight.ready.notify_all(); // a failure is shared with the current waiters; the next call tries again
        outcome
    }
}
```
:::

Run this in front of the availability service and a thousand simultaneous identical searches cause one computation. Failures are not cached, so one error does not poison the key; production code usually adds a short negative cache or a circuit breaker so that a failing dependency is not hit by every retry either.

### More defences

- **Jittered TTL:** add a random 10 to 20 percent to every TTL so that entries created together do not expire together.
- **Stale-while-revalidate:** when an entry has just expired, return the stale value immediately and refresh in the background (one refresher, through single flight). The user sees a fast answer that is a few seconds old.
- **Pre-warming:** before a known release (a holiday calendar opening, a sale), run the popular (city, dates) queries yourself so the first real user hits a warm cache.
- **Load shedding and backpressure:** cap concurrent availability checks per node, reject or degrade (fewer candidates, no personalisation) rather than queue forever, and return `429` with `Retry-After` so clients back off. Clients should use exponential backoff with jitter.
- **Coarser keys:** normalise the query so that near-identical requests share a key (round the map viewport to cells, canonicalise the guest count to buckets, sort filters).
- **Cheaper work per miss:** check availability from the in-memory bitmap on the surviving candidates only, not for every listing in the area.
- **Tiered caches:** per-node memory in front of a shared cache (for example Redis), so the shared layer sees one request per node, not one per user.

### Checkout stays exact

When a guest opens a listing from search and clicks Reserve, the booking flow takes a hold with a database constraint on (listing, dates) and re-computes the price quote. If the cached search said "available" and the constraint says "taken", the guest sees "just booked" and the cache gets one failure to learn from: track the share of such failures as a staleness metric and shorten TTLs for the dates that cause the most of them.

### Measuring it

- Cache hit rate per layer and per key class (hot dates vs normal).
- Number of loader executions per key per minute (should be near 1 per TTL for hot keys; a high number means a stampede).
- p50/p99 latency and the backend's concurrent request count during a release.
- Share of search results that fail the final availability check.
- Retries per request, to detect retry storms.

### Follow-ups

- **"Why not just make the TTL longer?"** A longer TTL lowers load but raises the chance of showing booked listings; and the herd only moves to the moment the long TTL ends unless jitter and refresh-ahead are used.
- **"Redis went down and every request hits the database."** That is a stampede too. Single flight per node, a small in-process cache, load shedding and a circuit breaker keep the database alive.
- **"Where does single flight live in a multi-node system?"** Per node is the simple answer (n requests at most for n nodes). A distributed lock or a lease on the key gives one request overall but adds a dependency; most systems accept per-node coalescing.

### References

- Wikipedia and engineering blogs on cache stampede (thundering herd) and request coalescing; the `singleflight` pattern in Go's `golang.org/x/sync` package is a well-known implementation.
- RFC 5861: HTTP Cache-Control extensions for stale content (`stale-while-revalidate`, `stale-if-error`).
- Google SRE Book, chapters on handling overload and addressing cascading failures.

This is one of a set of Airbnb system design and backend questions a reader shared. The TTLs and the table are rules of thumb, not measured values. The single-flight cache was run in all four languages: 64 concurrent callers for one key caused one load, an expired key reloaded once, a failed load was shared by the waiters and not cached, and different keys loaded independently.

## A guest cancels and the refund succeeds, but the host's payout for that stay already went out: how do you reconcile without leaving the host's balance wrong?
<!--
id: refund-after-payout-ledger-reconcile
level: senior
tags: backend, payments, ledger, double entry, refunds, reconciliation, idempotency, integer money, negative balance
minutes: 28
-->

> [!PROMPT]
> A guest cancels. The refund to the guest succeeds, but the host's payout for that stay has already been sent. How do you reconcile this without leaving the host's balance wrong? Describe the data model, what you post, what happens to the host, and how you make the process safe to retry.

> [!HINT]
> - Is the host's balance a number you update, or something you can derive?
> - Money was paid out for a stay that is now refunded. Who is owed what, and what are the options to recover it?
> - What must be true of every transaction you record, and how do you stop the same refund being booked twice?

> [!TLDR]
> Never edit a balance; record facts in an append-only double-entry ledger where every transaction is a set of postings that sum to zero, in integer minor units. The host's balance is derived from their postings. When a refund arrives after the payout, you do not change history: you post a reversal of the host's share, which makes the host's balance negative (they now owe the platform that amount). Then you recover it by a clear policy: net it against future payouts (the default, because the host keeps earning), ask the host to repay or debit their payout method where allowed, or have the platform absorb it under a host protection policy when the cancellation was not the host's fault. Make every posting idempotent with a transaction id derived from the business event (for example `refund:<refund id>`), so retries and duplicate webhooks book it once, and reconcile the ledger against the payment provider's reports every day. Tell the host plainly what happened and how it will be settled.

### Why a ledger, not a balance column

A number that you add to and subtract from loses its history: you cannot tell why it is wrong, you cannot replay it and two concurrent updates can overwrite each other. A ledger is a list of immutable entries. Balances are sums. Errors are fixed by new entries (a reversal), never by editing the past, so the audit trail is complete.

Double entry adds a strong integrity check: every transaction consists of postings that **sum to zero**. Money never appears or disappears; it moves between accounts. If a transaction does not balance, it is rejected, so a whole class of bugs cannot be written.

### Accounts and the three events

Sign convention used below: a positive posting is a debit, a negative posting is a credit. Amounts are **integer minor units** (cents). Never use floating point for money.

| Account | Meaning |
|---|---|
| `cash` | Platform's money at the payment provider and bank |
| `host_payable:H` | What the platform owes host H (a liability; a credit balance means we owe them) |
| `fee_revenue` | The platform's service fee |

**1. Guest pays 100.00; the host's share is 85.00:**

```text
cash              +10000   (money arrived)
host_payable:H     -8500   (we owe the host)
fee_revenue        -1500   (our fee)            sum = 0
```

**2. Payout of 85.00 is sent:**

```text
host_payable:H     +8500   (we owe less)
cash               -8500   (money left)         sum = 0
```

**3. The stay is cancelled; the guest is refunded in full:**

```text
cash              -10000   (refund paid to the guest)
host_payable:H     +8500   (reverse the host's share)
fee_revenue        +1500   (reverse our fee)    sum = 0
```

After step 3 the account `host_payable:H` holds +8500 in total (debits exceed credits): the platform owes the host nothing, and the host owes the platform 85.00. The host's balance is not "wrong"; it is correctly negative.

### The ledger in code

:::nodejs
```ts
interface Posting {
  account: string;
  amountMinor: number; // positive = debit, negative = credit
}

class Ledger {
  private readonly transactions = new Map<string, Posting[]>();
  private readonly balances = new Map<string, number>();

  /** Books a transaction once. The same id with the same postings is a no-op; the same id with different postings is an error. */
  post(transactionId: string, postings: Posting[]): boolean {
    const total = postings.reduce((sum, p) => sum + p.amountMinor, 0);
    if (total !== 0) throw new Error(`transaction ${transactionId} does not balance (${total})`);
    if (postings.some((p) => !Number.isInteger(p.amountMinor))) throw new Error('amounts must be integer minor units');

    const existing = this.transactions.get(transactionId);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(postings)) throw new Error(`transaction ${transactionId} already exists with different postings`);
      return false; // duplicate delivery of the same event
    }
    this.transactions.set(transactionId, postings);
    for (const p of postings) this.balances.set(p.account, (this.balances.get(p.account) ?? 0) + p.amountMinor);
    return true;
  }

  balance(account: string): number {
    return this.balances.get(account) ?? 0;
  }

  /** Positive: the platform owes the host. Negative: the host owes the platform. */
  owedToHost(hostId: string): number {
    return -this.balance(`host_payable:${hostId}`);
  }

  /** The sum of all balances is always zero; a non-zero value means a bug in the ledger itself. */
  total(): number {
    return [...this.balances.values()].reduce((a, b) => a + b, 0);
  }
}

function bookingPaid(ledger: Ledger, bookingId: string, hostId: string, grossMinor: number, hostShareMinor: number): void {
  ledger.post(`booking:${bookingId}`, [
    { account: 'cash', amountMinor: grossMinor },
    { account: `host_payable:${hostId}`, amountMinor: -hostShareMinor },
    { account: 'fee_revenue', amountMinor: -(grossMinor - hostShareMinor) },
  ]);
}

/** Pays out only what is owed. A negative balance is never paid out; it is netted against future earnings. */
function createPayout(ledger: Ledger, payoutId: string, hostId: string): number {
  const amount = Math.max(0, ledger.owedToHost(hostId));
  if (amount === 0) return 0;
  ledger.post(`payout:${payoutId}`, [
    { account: `host_payable:${hostId}`, amountMinor: amount },
    { account: 'cash', amountMinor: -amount },
  ]);
  return amount;
}

/** Refunds part or all of a booking and reverses the host's matching share (rounded half up in integers, remainder on the fee). */
function refund(ledger: Ledger, refundId: string, hostId: string, refundMinor: number, grossMinor: number, hostShareMinor: number): void {
  const hostPart = Math.floor((2 * refundMinor * hostShareMinor + grossMinor) / (2 * grossMinor));
  ledger.post(`refund:${refundId}`, [
    { account: 'cash', amountMinor: -refundMinor },
    { account: `host_payable:${hostId}`, amountMinor: hostPart },
    { account: 'fee_revenue', amountMinor: refundMinor - hostPart },
  ]);
}
```
:::

:::java
```java
import java.util.*;

record Posting(String account, long amountMinor) {} // positive = debit, negative = credit; integer minor units

final class Ledger {
    private final Map<String, List<Posting>> transactions = new HashMap<>();
    private final Map<String, Long> balances = new HashMap<>();

    /** Books a transaction once. The same id with the same postings is a no-op; the same id with different postings is an error. */
    boolean post(String transactionId, List<Posting> postings) {
        long total = postings.stream().mapToLong(Posting::amountMinor).sum();
        if (total != 0) throw new IllegalArgumentException("transaction " + transactionId + " does not balance (" + total + ")");

        List<Posting> existing = transactions.get(transactionId);
        if (existing != null) {
            if (!existing.equals(postings)) throw new IllegalStateException("transaction " + transactionId + " already exists with different postings");
            return false; // duplicate delivery of the same event
        }
        transactions.put(transactionId, List.copyOf(postings));
        for (Posting p : postings) balances.merge(p.account(), p.amountMinor(), Long::sum);
        return true;
    }

    long balance(String account) { return balances.getOrDefault(account, 0L); }

    /** Positive: the platform owes the host. Negative: the host owes the platform. */
    long owedToHost(String hostId) { return -balance("host_payable:" + hostId); }

    /** The sum of all balances is always zero; a non-zero value means a bug in the ledger itself. */
    long total() { return balances.values().stream().mapToLong(Long::longValue).sum(); }

    void bookingPaid(String bookingId, String hostId, long grossMinor, long hostShareMinor) {
        post("booking:" + bookingId, List.of(
            new Posting("cash", grossMinor),
            new Posting("host_payable:" + hostId, -hostShareMinor),
            new Posting("fee_revenue", -(grossMinor - hostShareMinor))));
    }

    /** Pays out only what is owed. A negative balance is never paid out; it is netted against future earnings. */
    long createPayout(String payoutId, String hostId) {
        long amount = Math.max(0, owedToHost(hostId));
        if (amount == 0) return 0;
        post("payout:" + payoutId, List.of(new Posting("host_payable:" + hostId, amount), new Posting("cash", -amount)));
        return amount;
    }

    /** Refunds part or all of a booking and reverses the host's matching share (rounded half up in integers, remainder on the fee). */
    void refund(String refundId, String hostId, long refundMinor, long grossMinor, long hostShareMinor) {
        long hostPart = (2 * refundMinor * hostShareMinor + grossMinor) / (2 * grossMinor);
        post("refund:" + refundId, List.of(
            new Posting("cash", -refundMinor),
            new Posting("host_payable:" + hostId, hostPart),
            new Posting("fee_revenue", refundMinor - hostPart)));
    }
}
```
:::

:::go
```go
import (
	"fmt"
	"reflect"
)

type Posting struct {
	Account     string
	AmountMinor int64 // positive = debit, negative = credit; integer minor units
}

type Ledger struct {
	transactions map[string][]Posting
	balances     map[string]int64
}

func NewLedger() *Ledger {
	return &Ledger{transactions: map[string][]Posting{}, balances: map[string]int64{}}
}

// Post books a transaction once. The same id with the same postings is a no-op (false);
// the same id with different postings is an error.
func (l *Ledger) Post(transactionID string, postings []Posting) (bool, error) {
	var total int64
	for _, p := range postings {
		total += p.AmountMinor
	}
	if total != 0 {
		return false, fmt.Errorf("transaction %s does not balance (%d)", transactionID, total)
	}
	if existing, ok := l.transactions[transactionID]; ok {
		if !reflect.DeepEqual(existing, postings) {
			return false, fmt.Errorf("transaction %s already exists with different postings", transactionID)
		}
		return false, nil // duplicate delivery of the same event
	}
	l.transactions[transactionID] = append([]Posting(nil), postings...)
	for _, p := range postings {
		l.balances[p.Account] += p.AmountMinor
	}
	return true, nil
}

func (l *Ledger) Balance(account string) int64 { return l.balances[account] }

// OwedToHost is positive when the platform owes the host and negative when the host owes the platform.
func (l *Ledger) OwedToHost(hostID string) int64 { return -l.Balance("host_payable:" + hostID) }

// Total is always zero; anything else means a bug in the ledger itself.
func (l *Ledger) Total() int64 {
	var sum int64
	for _, b := range l.balances {
		sum += b
	}
	return sum
}

func (l *Ledger) BookingPaid(bookingID, hostID string, grossMinor, hostShareMinor int64) error {
	_, err := l.Post("booking:"+bookingID, []Posting{
		{"cash", grossMinor},
		{"host_payable:" + hostID, -hostShareMinor},
		{"fee_revenue", -(grossMinor - hostShareMinor)},
	})
	return err
}

// CreatePayout pays out only what is owed. A negative balance is never paid out; it is netted against future earnings.
func (l *Ledger) CreatePayout(payoutID, hostID string) (int64, error) {
	amount := max(0, l.OwedToHost(hostID))
	if amount == 0 {
		return 0, nil
	}
	_, err := l.Post("payout:"+payoutID, []Posting{{"host_payable:" + hostID, amount}, {"cash", -amount}})
	return amount, err
}

// Refund refunds part or all of a booking and reverses the host's matching share
// (rounded half up in integers, remainder on the fee).
func (l *Ledger) Refund(refundID, hostID string, refundMinor, grossMinor, hostShareMinor int64) error {
	hostPart := (2*refundMinor*hostShareMinor + grossMinor) / (2 * grossMinor)
	_, err := l.Post("refund:"+refundID, []Posting{
		{"cash", -refundMinor},
		{"host_payable:" + hostID, hostPart},
		{"fee_revenue", refundMinor - hostPart},
	})
	return err
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq, Eq)]
struct Posting {
    account: String,
    amount_minor: i64, // positive = debit, negative = credit; integer minor units
}

fn posting(account: impl Into<String>, amount_minor: i64) -> Posting {
    Posting { account: account.into(), amount_minor }
}

#[derive(Default)]
struct Ledger {
    transactions: HashMap<String, Vec<Posting>>,
    balances: HashMap<String, i64>,
}

impl Ledger {
    /// Books a transaction once. The same id with the same postings is a no-op (Ok(false));
    /// the same id with different postings is an error.
    fn post(&mut self, transaction_id: &str, postings: Vec<Posting>) -> Result<bool, String> {
        let total: i64 = postings.iter().map(|p| p.amount_minor).sum();
        if total != 0 {
            return Err(format!("transaction {transaction_id} does not balance ({total})"));
        }
        if let Some(existing) = self.transactions.get(transaction_id) {
            if *existing != postings {
                return Err(format!("transaction {transaction_id} already exists with different postings"));
            }
            return Ok(false); // duplicate delivery of the same event
        }
        for p in &postings {
            *self.balances.entry(p.account.clone()).or_insert(0) += p.amount_minor;
        }
        self.transactions.insert(transaction_id.to_string(), postings);
        Ok(true)
    }

    fn balance(&self, account: &str) -> i64 {
        self.balances.get(account).copied().unwrap_or(0)
    }

    /// Positive: the platform owes the host. Negative: the host owes the platform.
    fn owed_to_host(&self, host_id: &str) -> i64 {
        -self.balance(&format!("host_payable:{host_id}"))
    }

    /// Always zero; anything else means a bug in the ledger itself.
    fn total(&self) -> i64 {
        self.balances.values().sum()
    }

    fn booking_paid(&mut self, booking_id: &str, host_id: &str, gross_minor: i64, host_share_minor: i64) -> Result<bool, String> {
        self.post(&format!("booking:{booking_id}"), vec![posting("cash", gross_minor), posting(format!("host_payable:{host_id}"), -host_share_minor), posting("fee_revenue", -(gross_minor - host_share_minor))])
    }

    /// Pays out only what is owed. A negative balance is never paid out; it is netted against future earnings.
    fn create_payout(&mut self, payout_id: &str, host_id: &str) -> Result<i64, String> {
        let amount = self.owed_to_host(host_id).max(0);
        if amount == 0 {
            return Ok(0);
        }
        self.post(&format!("payout:{payout_id}"), vec![posting(format!("host_payable:{host_id}"), amount), posting("cash", -amount)])?;
        Ok(amount)
    }

    /// Refunds part or all of a booking and reverses the host's matching share (rounded half up in integers, remainder on the fee).
    fn refund(&mut self, refund_id: &str, host_id: &str, refund_minor: i64, gross_minor: i64, host_share_minor: i64) -> Result<bool, String> {
        let host_part = (2 * refund_minor * host_share_minor + gross_minor) / (2 * gross_minor);
        self.post(&format!("refund:{refund_id}"), vec![posting("cash", -refund_minor), posting(format!("host_payable:{host_id}"), host_part), posting("fee_revenue", refund_minor - host_part)])
    }
}
```
:::

Three properties to point out:

- **Idempotency by business key.** A duplicate `refund:R1` webhook does not book twice. The same id with different postings is a loud error, never silently accepted.
- **Payouts never pay a negative.** `createPayout` pays only a positive balance, so a host who owes money receives nothing until their new earnings cover the debt.
- **The ledger always balances.** The sum over all accounts is zero, which is a cheap invariant to assert in tests, in monitoring and after every migration.

### Recovering the money from the host

| Option | When it fits | Trade-off |
|---|---|---|
| **Net against future payouts** | Default for an active host | Zero friction; slow if the host has few bookings |
| **Charge the host's payout method or card** | Large amounts, inactive hosts, where the rail allows pulls | Needs an agreement and a mandate; can fail |
| **Ask the host to repay** (invoice) | Rare and large cases | Operational burden, collection risk |
| **Platform absorbs it** | Cancellation not the host's fault, host protection policy, small amounts | Cost to the platform; cap and track as a loss line |
| **Prevent it** | Delay payouts until after check-in (the usual 24 hours after arrival) | Slower payouts for everyone, but far fewer clawbacks |

Prevention matters most: payouts released after check-in make a refund after the payout rare. When it still happens, the ledger gives you the exact amount and the policy decides who bears it.

### Reconcile against the real world

- **Provider reports:** each day, compare the ledger's `cash` movements (payouts sent, refunds paid) with the payment provider's settlement reports by reference and amount. Differences go to a break queue.
- **Order of events:** refunds, payouts and cancellations can arrive in any order (a refund webhook before the payout confirmation, for example). Because every event is booked by its own idempotent transaction and balances are derived, the final balance does not depend on arrival order.
- **Currency:** keep each ledger account in one currency; a foreign-exchange conversion is a transaction between currency accounts with a rate recorded.
- **Partial refunds:** reverse the host's proportional share (rounded half up, using integer arithmetic) and put the remainder on the platform's fee, so integer cents stay exact.

### What the host sees

An itemised statement: the original earning, the payout, the refund and the reversal, the resulting balance (negative, with the reason), and how it will be settled ("we will deduct this from your next payouts"). Surprise deductions generate support tickets and chargebacks; clear statements do not.

### Follow-ups

- **"Why not just update the host's balance?"** You lose the audit trail, you cannot detect double application and concurrent updates can overwrite each other.
- **"How do you prevent double refunds?"** A unique transaction id per refund event, enforced by a unique constraint in the database, plus an idempotency key on the provider call.
- **"What if the host's account is closed?"** The negative balance stays on the ledger; collections, write-off or the host-protection policy decide the outcome, with approval and an audit entry.
- **"How do you test a ledger?"** Property tests: every transaction sums to zero, replaying events in any order gives the same balances, owed equals earned minus refunded minus paid.

### References

- Pat Helland, "Immutability Changes Everything" (append-only data), and the accounting literature on double-entry bookkeeping.
- Stripe documentation: refunds, disputes and idempotent requests.
- Martin Fowler, "Accounting Patterns" and "Event Sourcing".

This is one of a set of Airbnb system design and backend questions a reader shared. The account names, the rounding rule and the recovery table are a generic design, not Airbnb's internal one. The ledger was run in all four languages against the cancellation scenario above and against random sequences of bookings, payouts and partial refunds: every transaction balanced, duplicates were ignored, and the host's owed amount always equalled earned minus refunded minus paid.

## Ratings on listing pages lag hours behind after a stay ends: what causes it, and how do you fix it without hammering the primary database?
<!--
id: ratings-lag-read-model
level: senior
tags: backend, caching, read model, cqrs, eventual consistency, aggregation, idempotency, materialized view, replication lag
minutes: 26
-->

> [!PROMPT]
> Ratings on listing pages lag hours behind after a stay ends, and users notice. What is causing it, and how do you fix it without hammering the primary database? Cover how you would find the cause, the redesign, and how you would keep the numbers correct when events repeat or arrive out of order.

> [!HINT]
> - How many hops lie between "the guest submits a review" and "the page shows the new average", and which of them has its own delay?
> - Why is `SELECT AVG(rating)` on every page view a bad idea at scale?
> - If you maintain a running aggregate, what must be true of each update so that a retry does not count a review twice?

> [!TLDR]
> Hours of lag almost always come from a chain of delayed hops, not from one slow query: a periodic batch or materialized-view refresh that recomputes aggregates on a schedule, read replicas that lag, and cache or CDN TTLs on the listing page, sometimes plus a moderation queue. First measure each hop (timestamp the review at submission, at aggregation, at cache fill and at page render) to see where the hours go. The fix is to stop recomputing and start updating: publish a review event when a review becomes visible, and have a read model update the listing's aggregate incrementally (count and sum per listing, so the average is `sum / count`) in constant time. Make the update idempotent and order-tolerant by keying it on the review id with a version, so duplicates and out-of-order events cannot double count. Push the new aggregate to the cache (or invalidate the key) when it changes, so pages read a cheap precomputed value from the cache or a read store and never aggregate on the primary. Keep a periodic full recount as a safety net that detects drift.

### Find the cause before changing anything

Draw the path a rating takes and put a timestamp on each hop:

```text
guest submits ─▶ moderation / publication rules ─▶ primary DB (review row)
   ─▶ replica ─▶ aggregation job or materialized view ─▶ aggregate table
   ─▶ cache entry (TTL) ─▶ CDN / edge cache (TTL) ─▶ page render
```

Typical delays hiding in this chain:

| Hop | Typical cause of hours of delay |
|---|---|
| Aggregation | A cron job or `REFRESH MATERIALIZED VIEW` that runs hourly or nightly, or a batch that processes all listings |
| Replica | The aggregation reads a replica that is minutes behind during heavy writes |
| Cache | TTL of 1 to 6 hours on the listing page or on the rating summary |
| CDN | The page is cached at the edge, and a rating change does not purge it |
| Publication rules | Reviews held until both sides submit, a time window, or a moderation queue (a product rule, not a bug; make it visible) |

Instrument it: log the time at each hop for a sample of reviews and look at the distribution (p50, p95). Often one hop explains most of the delay, and sometimes the answer is a product rule that only needs a better explanation in the UI.

### Why not `SELECT AVG(rating) FROM reviews WHERE listing_id = ?` on every view

A listing with thousands of reviews scanned on every page view, multiplied by millions of views, is exactly the load that hammers the primary. Even with an index it is work proportional to the number of reviews, done repeatedly for an answer that changes a few times a day. Reads vastly outnumber writes here, so do the work on write (or on change) and make reads trivial.

### The redesign: an incremental read model

1. When a review becomes **visible** (published, edited, hidden or removed), the review service writes the change to its own table and, in the same transaction, to an **outbox**. A relay publishes `review.changed` events to a log.
2. A **rating read model** consumes those events and updates `count` and `sum` for the listing. The average is derived: `sum / count`. The update is O(1), runs in milliseconds and touches one row.
3. After updating, the read model **writes the summary to the cache** (or deletes the key so that the next read repopulates it), so the page sees the change within seconds.
4. Listing pages and the search index read the precomputed summary from the cache or a key-value store, never from the primary.
5. A nightly job **recounts** from the source of truth and compares with the read model to catch drift (lost events, bugs). Differences raise an alert and are repaired by replaying.

This is a small instance of CQRS: a write model that is the source of truth, and a separate read model shaped for the query.

### Keeping the numbers right: idempotent and order-tolerant updates

Events can be duplicated (producer retries, consumer restarts) and reordered (partitions, retries). A naive `count += 1; sum += rating` would count a review twice or apply an edit before its creation. The fix is to remember, per review, the version and rating last applied, and adjust the aggregate by the **difference**:

:::nodejs
```ts
interface ReviewEvent {
  reviewId: string;
  listingId: number;
  rating: number | null; // 1..5 when visible; null when the review is hidden or removed
  version: number; // increases with every change to this review; the highest version wins
}

interface Aggregate {
  count: number;
  sum: number;
}

class RatingReadModel {
  private readonly reviews = new Map<string, { listingId: number; rating: number | null; version: number }>();
  private readonly aggregates = new Map<number, Aggregate>();

  /** Returns false for a duplicate or an older version (nothing changes). Safe to call in any order, any number of times. */
  apply(event: ReviewEvent): boolean {
    const known = this.reviews.get(event.reviewId);
    if (known && known.version >= event.version) return false;

    const aggregate = this.aggregates.get(event.listingId) ?? { count: 0, sum: 0 };
    if (known && known.rating !== null) {
      aggregate.count -= 1; // take the previous version of this review out ...
      aggregate.sum -= known.rating;
    }
    if (event.rating !== null) {
      aggregate.count += 1; // ... and put the new version in
      aggregate.sum += event.rating;
    }
    this.aggregates.set(event.listingId, aggregate);
    this.reviews.set(event.reviewId, { listingId: event.listingId, rating: event.rating, version: event.version });
    return true;
  }

  summary(listingId: number): { count: number; sum: number; average: number | null } {
    const a = this.aggregates.get(listingId) ?? { count: 0, sum: 0 };
    return { count: a.count, sum: a.sum, average: a.count === 0 ? null : a.sum / a.count };
  }
}
```
:::

:::java
```java
import java.util.*;

/** rating is 1..5 when visible and null when the review is hidden or removed; the highest version wins. */
record ReviewEvent(String reviewId, int listingId, Integer rating, int version) {}
record Summary(long count, long sum, Double average) {}

final class RatingReadModel {
    private record Applied(int listingId, Integer rating, int version) {}
    private static final class Aggregate { long count; long sum; }

    private final Map<String, Applied> reviews = new HashMap<>();
    private final Map<Integer, Aggregate> aggregates = new HashMap<>();

    /** Returns false for a duplicate or an older version (nothing changes). Safe to call in any order, any number of times. */
    boolean apply(ReviewEvent event) {
        Applied known = reviews.get(event.reviewId());
        if (known != null && known.version() >= event.version()) return false;

        Aggregate aggregate = aggregates.computeIfAbsent(event.listingId(), id -> new Aggregate());
        if (known != null && known.rating() != null) {
            aggregate.count -= 1; // take the previous version of this review out ...
            aggregate.sum -= known.rating();
        }
        if (event.rating() != null) {
            aggregate.count += 1; // ... and put the new version in
            aggregate.sum += event.rating();
        }
        reviews.put(event.reviewId(), new Applied(event.listingId(), event.rating(), event.version()));
        return true;
    }

    Summary summary(int listingId) {
        Aggregate a = aggregates.getOrDefault(listingId, new Aggregate());
        return new Summary(a.count, a.sum, a.count == 0 ? null : (double) a.sum / a.count);
    }
}
```
:::

:::go
```go
// ReviewEvent.Rating is 1..5 when visible and nil when the review is hidden or removed; the highest Version wins.
type ReviewEvent struct {
	ReviewID  string
	ListingID int
	Rating    *int
	Version   int
}

type Summary struct {
	Count, Sum int
	Average    *float64
}

type applied struct {
	rating  *int
	version int
}

type aggregate struct{ count, sum int }

type RatingReadModel struct {
	reviews    map[string]applied
	aggregates map[int]*aggregate
}

func NewRatingReadModel() *RatingReadModel {
	return &RatingReadModel{reviews: map[string]applied{}, aggregates: map[int]*aggregate{}}
}

// Apply returns false for a duplicate or an older version (nothing changes). Safe to call in any order, any number of times.
func (m *RatingReadModel) Apply(e ReviewEvent) bool {
	known, seen := m.reviews[e.ReviewID]
	if seen && known.version >= e.Version {
		return false
	}
	a := m.aggregates[e.ListingID]
	if a == nil {
		a = &aggregate{}
		m.aggregates[e.ListingID] = a
	}
	if seen && known.rating != nil {
		a.count-- // take the previous version of this review out ...
		a.sum -= *known.rating
	}
	if e.Rating != nil {
		a.count++ // ... and put the new version in
		a.sum += *e.Rating
	}
	m.reviews[e.ReviewID] = applied{e.Rating, e.Version}
	return true
}

func (m *RatingReadModel) Summary(listingID int) Summary {
	a := m.aggregates[listingID]
	if a == nil {
		return Summary{}
	}
	s := Summary{Count: a.count, Sum: a.sum}
	if a.count > 0 {
		avg := float64(a.sum) / float64(a.count)
		s.Average = &avg
	}
	return s
}
```
:::

:::rust
```rust
use std::collections::HashMap;

/// rating is Some(1..=5) when visible and None when the review is hidden or removed; the highest version wins.
#[derive(Clone, Debug)]
struct ReviewEvent {
    review_id: String,
    listing_id: u32,
    rating: Option<i64>,
    version: u32,
}

#[derive(Debug, PartialEq)]
struct Summary {
    count: i64,
    sum: i64,
    average: Option<f64>,
}

struct Applied {
    rating: Option<i64>,
    version: u32,
}

#[derive(Default)]
struct RatingReadModel {
    reviews: HashMap<String, Applied>,
    aggregates: HashMap<u32, (i64, i64)>, // listing -> (count, sum)
}

impl RatingReadModel {
    /// Returns false for a duplicate or an older version (nothing changes). Safe to call in any order, any number of times.
    fn apply(&mut self, event: &ReviewEvent) -> bool {
        let known = self.reviews.get(&event.review_id);
        if matches!(known, Some(k) if k.version >= event.version) {
            return false;
        }
        let previous = known.and_then(|k| k.rating);
        let (count, sum) = self.aggregates.entry(event.listing_id).or_insert((0, 0));
        if let Some(old) = previous {
            *count -= 1; // take the previous version of this review out ...
            *sum -= old;
        }
        if let Some(new) = event.rating {
            *count += 1; // ... and put the new version in
            *sum += new;
        }
        self.reviews.insert(event.review_id.clone(), Applied { rating: event.rating, version: event.version });
        true
    }

    fn summary(&self, listing_id: u32) -> Summary {
        let (count, sum) = self.aggregates.get(&listing_id).copied().unwrap_or((0, 0));
        Summary { count, sum, average: (count > 0).then(|| sum as f64 / count as f64) }
    }
}
```
:::

The model keeps one small record per review so that edits and removals can subtract the old value. In a database this is a `reviews_applied(review_id, version, rating)` table updated in the same transaction as the aggregate row (`UPDATE listing_rating SET count = count + ?, sum = sum + ? WHERE listing_id = ?`), which makes the whole update atomic and keeps the consumer idempotent even if it crashes halfway.

### Serving it

- **Cache with write-through or invalidation:** the read model updates the cache entry itself when the aggregate changes. A TTL stays as a safety net, not as the freshness mechanism.
- **CDN:** do not bake the rating into a long-lived cached HTML page; render the rating from a small API call or use short TTLs with `stale-while-revalidate`, or purge by surrogate key on change.
- **Do not hammer the primary:** reads go to the cache and the read store; the primary sees only the single-row increments.
- **Display rules:** show the average to one decimal and the count; hide the average below a minimum number of reviews, or use a Bayesian average so one five-star review does not outrank two hundred 4.8s.
- **Read-your-writes for the reviewer:** show the author their own review immediately from the write path, even if the aggregate updates a second later.

### Trade-offs

| Choice | Benefit | Cost |
|---|---|---|
| Incremental read model | Seconds of delay, constant cost per change | A second copy of the truth that can drift; needs a recount |
| Materialized view with frequent refresh | Simple | Recomputes everything; load grows with the data |
| Compute on read with a cache | No new component | Expensive on a miss; stale for the TTL; stampedes |
| Event streaming | Fresh, decoupled | Needs idempotency and ordering care |

### Follow-ups

- **"How do you backfill when you launch this?"** Compute aggregates from the reviews table once, then start consuming events from the offset taken at the snapshot, with idempotent versions making any overlap harmless.
- **"A review is edited or removed?"** Same path: a new version with the new rating or `null`. The model subtracts the old and adds the new.
- **"What if events for one listing are processed in parallel?"** Partition by listing (or review) so one consumer handles a listing at a time, or make the update an atomic SQL increment.
- **"How do you know it works?"** Monitor the time from review visibility to page update (p95) and the drift found by the nightly recount.

### References

- Martin Kleppmann, *Designing Data-Intensive Applications*: derived data, materialized views and event logs.
- Martin Fowler, "CQRS".
- RFC 5861: `stale-while-revalidate` and `stale-if-error`.

This is one of a set of Airbnb system design and backend questions a reader shared. The causes in the table are the usual suspects, not a diagnosis of any real system. The read model was run in all four languages against random review histories with duplicated and shuffled events: counts and sums always matched a recount from the latest version of every review.

## What is a cache stampede? How request coalescing (single-flight) stops it, and where it lives: in your app, at the CDN edge and on your server
<!--
id: cache-stampede-request-coalescing
level: senior
tags: backend, caching, cache stampede, thundering herd, request coalescing, single-flight, deduplication, cdn, system design
minutes: 26
-->

> [!PROMPT]
> What is a cache stampede? Explain how it starts, why it can make itself worse, and how request coalescing (also called single-flight, request collapsing or deduplication) fixes it. Show where the same idea appears in a frontend data library, in a CDN and in your own server, write a working implementation, and say what each layer cannot protect you from.

> [!HINT]
> - A very popular key expires. What does the cache return to the next 1,000 requests, and where do they all go?
> - Why does a slower database make the stampede last longer?
> - If a thousand callers want the same value, how many of them actually need to do the work?
> - What should the waiting callers receive if the one doing the work fails?

> [!TLDR]
> A cache stampede (also called a thundering herd or dogpile) happens when a popular key expires or is evicted and, until the value is rebuilt, every request that arrives finds the cache empty and goes to the database to rebuild the same value. The database slows down under the identical queries, so the rebuild takes longer, so more requests arrive during it, and the cache stays empty even longer: the stampede feeds itself. The fix is the same everywhere: let one request do the work and make the others wait for its result. That is request coalescing. You build it from a map of in-flight calls keyed by what is being loaded: the first caller starts the load and stores it in the map, later callers find it and wait, and the entry is removed when the load finishes, whether it succeeded or failed. Frontend libraries (RTK Query, TanStack Query) call it deduplication, CDNs (Fastly, Cloudflare) call it request collapsing, and Go's `singleflight` package is the best-known server version. Each layer only covers itself: one browser tab, one edge data center, one server process. Twenty instances can still send twenty rebuilds (the next question covers closing that gap).

### What is a cache stampede?

Take a home-page query that takes 200 ms and is read 1,000 times a second. The cache entry has a TTL of one minute.

1. At the moment the entry expires, the next request finds the cache empty and starts the query.
2. For the next 200 ms the entry is still missing, so about **200 more requests** also find it empty. Each starts the same query. The database now runs 200 identical queries instead of one.
3. Because the database is busier, each query takes longer (say 2 seconds). Now 2,000 requests arrive during the rebuild, and every one of them queries the database too.
4. The database is overloaded, queries time out, nothing gets written back to the cache, and the cache stays empty. The system does not recover by itself until the traffic drops.

The numbers above are illustrative arithmetic, not a measurement, but the shape is real: the damage is proportional to the traffic on the key times the rebuild time, and a slow rebuild makes the next round worse.

It is easy to confuse this with its neighbours:

| Problem | What happens | Usual fix |
| --- | --- | --- |
| **Stampede** (thundering herd) | One hot key expires; many requests rebuild it at once | Request coalescing, a lease, serve stale |
| **Avalanche** | Many keys expire at the same moment (same TTL, or the cache restarted) | TTL jitter, warm the cache, protect the database |
| **Penetration** | Requests for keys that do not exist always miss and always reach the database | Cache "not found" briefly, a Bloom filter in front |

### The fix: one request does the work, the rest wait

Request coalescing means: for the same key, at most one load is in flight at a time. The first caller creates it, everyone who arrives while it is running waits for its result, and when it finishes everyone gets the same answer. The database sees one query however many callers there are.

The same idea has different names depending on the layer, which is a common interview trap:

- **In the app**: deduplication (RTK Query, TanStack Query, SWR).
- **At the edge**: request collapsing or coalescing (CDNs).
- **On the server**: single-flight (Go), coalescing, "one loader per missing key".

### Implementation

The code is a cache-aside reader with a TTL and an in-flight map. `coalesce = false` is the unprotected version so you can compare them. The clock and the database are passed in, so the behaviour can be tested without waiting.

:::nodejs
```ts
// One in-flight load per key: the first caller does the work, the others wait for its result.
export class Flights<T> {
  readonly stats = { loads: 0, joined: 0 };
  private inflight = new Map<string, Promise<T>>();

  run(key: string, load: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key);
    if (running) {
      this.stats.joined++;
      return running; // join the call that is already in flight
    }
    this.stats.loads++;
    const call = (async () => load())().finally(() => this.inflight.delete(key)); // success or failure: forget it
    this.inflight.set(key, call);
    return call;
  }
}

// A cache-aside reader with a TTL. `coalesce = false` is the unprotected version, for comparison.
export class Cache<T> {
  private entries = new Map<string, { value: T; expiresAt: number }>();
  private flights = new Flights<T>();

  constructor(
    private database: (key: string) => Promise<T>,
    private now: () => number,
    private ttlMs: number,
    private coalesce = true,
  ) {}

  get stats() {
    return this.flights.stats;
  }

  async get(key: string): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && hit.expiresAt > this.now()) return hit.value;

    const rebuild = async () => {
      const value = await this.database(key); // the expensive part
      this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
      return value;
    };
    return this.coalesce ? this.flights.run(key, rebuild) : rebuild();
  }
}
```
:::

:::java
```java
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.LongSupplier;

// One in-flight load per key: the first caller does the work, the others wait for its result.
final class Flights<V> {
    final AtomicInteger loads = new AtomicInteger();
    final AtomicInteger joined = new AtomicInteger();
    private final ConcurrentHashMap<String, CompletableFuture<V>> inflight = new ConcurrentHashMap<>();

    V run(String key, Callable<V> load) throws Exception {
        CompletableFuture<V> mine = new CompletableFuture<>();
        CompletableFuture<V> running = inflight.putIfAbsent(key, mine);
        if (running != null) {
            joined.incrementAndGet();
            return await(running); // join the call that is already in flight
        }
        loads.incrementAndGet();
        try {
            V value = load.call();
            inflight.remove(key, mine); // forget it before waking the waiters
            mine.complete(value);
            return value;
        } catch (Throwable e) {
            inflight.remove(key, mine);
            mine.completeExceptionally(e); // the waiters get the same failure; nothing is cached
            throw e;
        }
    }

    private static <V> V await(CompletableFuture<V> future) throws Exception {
        try {
            return future.get();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof Exception cause) throw cause;
            throw e;
        }
    }
}

interface Database<V> {
    V query(String key) throws Exception;
}

// A cache-aside reader with a TTL. coalesce = false is the unprotected version, for comparison.
final class Cache<V> {
    private record Entry<V>(V value, long expiresAt) {}

    private final ConcurrentHashMap<String, Entry<V>> entries = new ConcurrentHashMap<>();
    final Flights<V> flights = new Flights<>();
    private final Database<V> database;
    private final LongSupplier now;
    private final long ttlMs;
    private final boolean coalesce;

    Cache(Database<V> database, LongSupplier now, long ttlMs, boolean coalesce) {
        this.database = database;
        this.now = now;
        this.ttlMs = ttlMs;
        this.coalesce = coalesce;
    }

    V get(String key) throws Exception {
        Entry<V> hit = entries.get(key);
        if (hit != null && hit.expiresAt() > now.getAsLong()) return hit.value();

        Callable<V> rebuild = () -> {
            V value = database.query(key); // the expensive part
            entries.put(key, new Entry<>(value, now.getAsLong() + ttlMs));
            return value;
        };
        return coalesce ? flights.run(key, rebuild) : rebuild.call();
    }
}
```
:::

:::go
```go
package main

import (
	"sync"
	"sync/atomic"
	"time"
)

// call is one load that is in flight: the first caller fills it in, the others wait on done.
type call[V any] struct {
	done  chan struct{}
	value V
	err   error
}

// Flights runs at most one load per key at a time.
type Flights[V any] struct {
	Loads, Joined atomic.Int32
	mu            sync.Mutex
	inflight      map[string]*call[V]
}

func NewFlights[V any]() *Flights[V] { return &Flights[V]{inflight: map[string]*call[V]{}} }

func (f *Flights[V]) Run(key string, load func() (V, error)) (V, error) {
	f.mu.Lock()
	if c, ok := f.inflight[key]; ok {
		f.mu.Unlock()
		f.Joined.Add(1)
		<-c.done // join the call that is already in flight
		return c.value, c.err
	}
	c := &call[V]{done: make(chan struct{})}
	f.inflight[key] = c
	f.mu.Unlock()
	f.Loads.Add(1)

	defer func() { // runs even if load panics, so the waiters are never stuck
		f.mu.Lock()
		delete(f.inflight, key) // forget it: success or failure
		f.mu.Unlock()
		close(c.done)
	}()
	c.value, c.err = load()
	return c.value, c.err
}

type entry[V any] struct {
	value     V
	expiresAt time.Time
}

// Cache is a cache-aside reader with a TTL. Coalesce = false is the unprotected version, for comparison.
type Cache[V any] struct {
	Flights  *Flights[V]
	database func(key string) (V, error)
	now      func() time.Time
	ttl      time.Duration
	coalesce bool

	mu      sync.Mutex
	entries map[string]entry[V]
}

func NewCache[V any](database func(string) (V, error), now func() time.Time, ttl time.Duration, coalesce bool) *Cache[V] {
	return &Cache[V]{Flights: NewFlights[V](), database: database, now: now, ttl: ttl, coalesce: coalesce, entries: map[string]entry[V]{}}
}

func (c *Cache[V]) Get(key string) (V, error) {
	c.mu.Lock()
	hit, ok := c.entries[key]
	c.mu.Unlock()
	if ok && hit.expiresAt.After(c.now()) {
		return hit.value, nil
	}

	rebuild := func() (V, error) {
		value, err := c.database(key) // the expensive part
		if err != nil {
			return value, err
		}
		c.mu.Lock()
		c.entries[key] = entry[V]{value, c.now().Add(c.ttl)}
		c.mu.Unlock()
		return value, nil
	}
	if c.coalesce {
		return c.Flights.Run(key, rebuild)
	}
	return rebuild()
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};

// One load that is in flight: the first caller fills in `result`, the others wait on `done`.
struct Flight<V> {
    result: Mutex<Option<Result<V, String>>>,
    done: Condvar,
}

// Runs at most one load per key at a time.
struct Flights<V> {
    loads: AtomicUsize,
    joined: AtomicUsize,
    inflight: Mutex<HashMap<String, Arc<Flight<V>>>>,
}

impl<V: Clone> Flights<V> {
    fn new() -> Self {
        Flights { loads: AtomicUsize::new(0), joined: AtomicUsize::new(0), inflight: Mutex::new(HashMap::new()) }
    }

    fn run(&self, key: &str, load: impl FnOnce() -> Result<V, String>) -> Result<V, String> {
        let (flight, leader) = {
            let mut map = self.inflight.lock().unwrap();
            match map.get(key) {
                Some(running) => (Arc::clone(running), false), // join the call that is already in flight
                None => {
                    let flight = Arc::new(Flight { result: Mutex::new(None), done: Condvar::new() });
                    map.insert(key.to_string(), Arc::clone(&flight));
                    (flight, true)
                }
            }
        };

        if !leader {
            self.joined.fetch_add(1, Ordering::SeqCst);
            let mut result = flight.result.lock().unwrap();
            while result.is_none() {
                result = flight.done.wait(result).unwrap();
            }
            return result.clone().unwrap();
        }

        self.loads.fetch_add(1, Ordering::SeqCst);
        // A panic in the load becomes an error, so the waiters are never stuck.
        let outcome = catch_unwind(AssertUnwindSafe(load)).unwrap_or_else(|_| Err("load panicked".to_string()));
        self.inflight.lock().unwrap().remove(key); // forget it: success or failure
        *flight.result.lock().unwrap() = Some(outcome.clone());
        flight.done.notify_all();
        outcome
    }
}

// A cache-aside reader with a TTL. `coalesce = false` is the unprotected version, for comparison.
struct Cache<V> {
    entries: Mutex<HashMap<String, (V, u64)>>, // value and expiry time in ms
    flights: Flights<V>,
    database: Box<dyn Fn(&str) -> Result<V, String> + Send + Sync>,
    now: Box<dyn Fn() -> u64 + Send + Sync>,
    ttl_ms: u64,
    coalesce: bool,
}

impl<V: Clone> Cache<V> {
    fn new(
        database: Box<dyn Fn(&str) -> Result<V, String> + Send + Sync>,
        now: Box<dyn Fn() -> u64 + Send + Sync>,
        ttl_ms: u64,
        coalesce: bool,
    ) -> Self {
        Cache { entries: Mutex::new(HashMap::new()), flights: Flights::new(), database, now, ttl_ms, coalesce }
    }

    fn get(&self, key: &str) -> Result<V, String> {
        if let Some((value, expires_at)) = self.entries.lock().unwrap().get(key) {
            if *expires_at > (self.now)() {
                return Ok(value.clone());
            }
        }
        let rebuild = || {
            let value = (self.database)(key)?; // the expensive part
            let expires_at = (self.now)() + self.ttl_ms;
            self.entries.lock().unwrap().insert(key.to_string(), (value.clone(), expires_at));
            Ok(value)
        };
        if self.coalesce { self.flights.run(key, rebuild) } else { rebuild() }
    }
}
```
:::

What to notice in the code:

- **The map holds a call only while it is running.** The entry is removed when the load finishes, on success and on failure, so the map cannot grow and a failed load is never remembered.
- **Failure is shared.** If the one load fails, every waiter gets that same error. That is correct (they all wanted the same thing) but it means one failure hits many callers at once, so callers need their own retry with backoff, not an instant retry (see the resilience answer, [timeouts, retries and circuit breakers](#resilience-timeouts-retries-circuit-breaker)).
- **The key decides what is shared.** Anything that changes the answer (user, language, permissions) must be part of the key, or you will hand one person another person's data.
- **The slow work never runs while holding a lock.** The lock (in Go, Java and Rust) only protects the map lookup. Holding it during the database call would serialize every key.
- **`joined` is a useful metric.** It counts the requests that were saved from going to the database. A sudden jump means a hot key is being hammered.

### How it was tested

| Check | Result |
| --- | --- |
| 100 requests on a cold key, no protection | 100 database queries, 100 running at the same time |
| The same 100 requests with coalescing | 1 query, 99 joined, the same value for all 100 |
| 3 keys, 10 requests each | 3 queries (keys do not wait for each other) |
| Entry expires, 50 requests arrive | 1 query for the rebuild; a request just before expiry costs nothing |
| The load fails with 10 waiting | All 10 get the error, 1 query, nothing cached, the next request tries again and succeeds |

The database is a fake whose queries wait at a gate, so the test can hold the first query open while the others arrive. Nothing here used a real database, so it shows the logic and not real timing.

### Where you find it: three layers

| Layer | Who does it | What is shared | What it cannot cover |
| --- | --- | --- | --- |
| **In your app** | RTK Query builds a cache key from the endpoint and its arguments; the first component starts the request and the other nine subscribe to the same entry | Requests inside one browser tab | Other tabs and other users: a million users are a million tabs |
| **At the edge** | CDNs such as Cloudflare and Fastly collapse simultaneous requests for the same URL into one request to your origin and make the others wait | Requests reaching one edge data center | Other data centers, and anything not cacheable (see below) |
| **On your server** | Requests for the same key inside one process share a single in-flight call (the code above) | One process | Other instances: 20 instances can still send 20 rebuilds |

**1. In your app.** The details of how the frontend version works (the key, the subscriber count and how long unused data is kept) are in [how RTK Query deduplicates requests](#query-cache-dedupe-subscriptions). A hand-written version with expiry and stale data is in [request deduplication plus a cache](#async-cache-dedupe-swr).

**2. At the edge.** For a cache miss the CDN lets the first request go to the origin and queues the rest. Cloudflare describes this as a cache lock: only the first request is forwarded, the others wait, and the response is then streamed to all of them. Fastly describes it as simultaneous cache misses within a single data center being collapsed into one request to the origin, which also happens by default for misses. Three details are worth knowing:

- **It is per data center.** Each point of presence collapses its own requests, so many data centers can still send many requests. A shield (a tier between edges and origin) reduces that; see [how a CDN works](#cdn-how-it-works).
- **Uncacheable responses break it.** If the origin's answer cannot be cached (for example it is `private` or sets a cookie), it cannot be used to answer the queued requests, so they are each sent to the origin after all. Fastly's answer is a hit-for-pass marker that tells later requests not to queue. Until the marker exists, you pay for the waiting and the extra requests.
- **One slow origin response makes many callers wait or fail**, because they all succeed or fail with the one request that reached the origin. Set an origin timeout.

**3. On your server.** This is the code above. It is the layer you control completely, and the only one that protects a database or a downstream service that is not behind a CDN.

### Pitfalls

- **No deadline on the shared load.** If the load hangs, every waiter hangs with it. Give the load its own timeout.
- **One caller cancels the shared load.** If the first caller disconnects and the load is tied to its request, all the others fail. Run the shared load with a deadline of its own, or cancel it only when the last waiter has left. This code does not handle cancellation, and the tests do not cover it.
- **Coalescing the wrong things.** Writes and anything with side effects must never share a call. Coalescing is for reads.
- **Treating it as the whole solution.** It protects one process. Combine it with stale-while-revalidate, TTL jitter and a lease across instances, which are the subject of [the next question](#cache-stampede-many-instances), and with the other patterns in [caching strategies for backends](#backend-caching-strategies).

### Follow-ups

- **"How is this different from a mutex around the cache?"** A plain lock around "check and load" would work for one key but would make every key wait for every other key, and waiters would then each repeat the load one after another once they get the lock (unless they re-check). Single-flight is per key and gives all waiters the one result.
- **"What if the load takes 10 seconds?"** Everyone waits 10 seconds. Prefer serving stale data while one request refreshes, and set a timeout.
- **"Does the CDN make my server-side coalescing unnecessary?"** No. It only helps for cacheable URLs and only per data center. Your API behind authentication, and your database, still need their own protection.
- **"How do you know it is working in production?"** Track how many requests joined an in-flight call, how many loads ran, and the database's query concurrency on hot keys.
- **"What about the first request after a deploy?"** The cache is cold for every key at once. Warm the hot keys before taking traffic, or roll out gradually.

### References

- Go's `golang.org/x/sync/singleflight` package documentation.
- Cloudflare documentation, "Default cache behavior" (cache lock): https://developers.cloudflare.com/cache/concepts/default-cache-behavior
- Fastly documentation, "Request collapsing": https://www.fastly.com/documentation/guides/concepts/cache/request-collapsing/
- Vattani, Chierichetti and Lowenstein, "Optimal Probabilistic Cache Stampede Prevention" (VLDB 2015).

Appears in a short social media post about cache stampedes and request coalescing (second-hand; source unverified). The post's three layers (app, edge, server) are covered here; the arithmetic, the code and the tests are mine. The edge behaviour was checked against the Cloudflare and Fastly documentation linked above and may differ by plan or configuration. The code was run in all four languages against a fake database; no real database, cache server or CDN was used.

## Request coalescing only covers one process: with 20 instances a hot key still triggers 20 rebuilds. How do you close the gap (lease, stale-while-revalidate, TTL jitter, early refresh)?
<!--
id: cache-stampede-many-instances
level: lead
tags: backend, caching, cache stampede, distributed lock, lease, stale-while-revalidate, ttl jitter, xfetch, redis, system design
minutes: 28
-->

> [!PROMPT]
> Your service runs 20 instances behind a load balancer and shares one Redis cache. Each instance already coalesces concurrent requests for the same key, so one instance sends one rebuild. Yet when a hot key expires the database still sees 20 identical rebuilds, and for an expensive query that is too many. How do you close the gap? Compare a distributed lock (a lease), serving stale data while one caller refreshes, TTL jitter and probabilistic early refresh. Say what each one costs, what happens when the lock holder crashes, and what you would pick.

> [!HINT]
> - Which part of "one request does the work" stops being true when there is more than one process?
> - A lock is held by a server that then dies. How does anyone else ever get the lock?
> - What do the callers that lose the race do: wait, or answer with the old value?
> - Can you avoid a lock completely by refreshing a little before the entry expires?

> [!TLDR]
> In-process coalescing gives you at most one rebuild per instance, so n instances can still send n rebuilds. To get one rebuild for the whole fleet, put a lease in the shared store: `SET lease:key token NX PX 5000` succeeds for exactly one caller, which rebuilds and then releases the lease with a compare-and-delete (so it never deletes someone else's). The lease expires by itself, so a holder that crashes cannot block the key forever. The callers that lose either wait and poll until the value appears, or, better, serve the slightly stale value they already have while the winner refreshes (stale-while-revalidate). Two cheaper tools reduce the damage without any lock: add jitter to TTLs so keys do not all expire together, and refresh probabilistically just before expiry (XFetch) so one request usually rebuilds the value before it expires. The lease is an efficiency tool, not a correctness guarantee: a rebuild slower than the lease means two instances load, so the rebuild must be safe to run twice.

### The gap

In-process coalescing (the previous answer, [what is a cache stampede](#cache-stampede-request-coalescing)) is a map inside one process. With 20 instances, each one sees the empty key, each one starts its own single-flight, and the database receives 20 queries. That is a big improvement on 1,000, and for a cheap query it may be enough. For a heavy aggregate, a report or a call to a metered API, 20 (or 200 on a large fleet) identical rebuilds is exactly the load you were trying to avoid, and it happens on every expiry. In the test below the count is exactly 20 for 20 instances, however many requests each one receives.

### Four tools

| Tool | What it does | Stops | Cost |
| --- | --- | --- | --- |
| **Lease** (distributed lock with expiry) | One instance wins the right to rebuild; the others wait or serve stale | A stampede on one hot key | One extra shared-store round trip; waiting callers; the lease must expire |
| **Stale-while-revalidate** | Keep the value past its fresh time; serve it while one caller refreshes | Latency spikes during the rebuild | Callers may see data a little out of date |
| **TTL jitter** | Randomise each key's TTL, for example 60 s minus up to 20% | An avalanche: many keys expiring together | Nothing, except less predictable expiry times |
| **Probabilistic early refresh** (XFetch) | Each request may refresh early, with a chance that grows as expiry nears | A stampede, without any lock | Needs the rebuild time and expiry stored; some early rebuilds |

They combine well: jitter spreads expiry across keys, the lease makes one instance rebuild, and stale-while-revalidate means nobody waits for it.

### The lease

A lease is a lock that expires. In Redis it is one command: `SET lease:home <token> NX PX 5000`. `NX` means "only if it does not exist", so exactly one caller gets `OK`; `PX 5000` means it disappears after 5 seconds. The winner:

1. Checks the cache again (someone may have filled it just before), then loads from the database and writes the result.
2. Releases the lease with a **compare-and-delete**: delete the key only if it still holds *my* token. This needs a tiny Lua script (or a Redis function) because "check then delete" in two commands could delete a lease that has since passed to someone else.

Why the expiry matters: if the holder crashes, is paused for a long time or loses its network, nobody releases the lease. Without an expiry the key would be stuck forever. With it, the lease ends by itself and another instance takes over (the test below simulates exactly this).

**The lease is an optimisation, not mutual exclusion.** If the rebuild takes longer than the lease, the lease expires while the first instance is still working, and a second instance takes it: now two rebuilds run. This is fine for a cache (both write a correct value) and that is the point: make the rebuild safe to run twice. Do not use this kind of lease to protect something that must never run twice, such as charging a card. That needs a database constraint, an idempotency key or a fencing token. The distributed-locking debate (Redlock and its critics) is about correctness; here we only want efficiency, so one Redis with a short lease is enough.

**What do the losers do?**

- **Wait and poll** until the value shows up, with a small sleep between checks (add jitter so waiters do not poll in lockstep). The waiters are bounded: when the lease ends one of them takes over. Cap the total wait and fall back to loading yourself or returning an error.
- **Serve stale.** If you still have the old value, return it immediately and let the winner refresh. This is nearly always better for latency.

### Stale-while-revalidate

Store each value with two times: a *fresh* time (how long it is correct enough to serve without question) and a longer *stale* time (how long the store keeps it). The code stores `freshUntil` inside the value and gives the key a TTL of fresh plus stale. A request then finds one of three states:

| State | What the request does |
| --- | --- |
| Fresh | Return it |
| Stale (past `freshUntil`, still stored) | Try the lease. The winner refreshes; everyone else returns the old value at once |
| Missing | Nothing to serve: coalesce in-process, take the lease, load; everybody else waits |

In the test, 200 requests spread over 20 instances arrive after the fresh time. One refreshes. **199 are answered immediately with the old value while the database is still busy**, and the next request after the refresh sees the new value. The HTTP version of the same idea is `Cache-Control: stale-while-revalidate` (RFC 5861).

The cost is staleness: users may see data up to the stale window old. That is fine for a product page or a feed and wrong for an account balance, a permission or a price you are about to charge. In this code the winner refreshes inline, so that one request pays the full latency; in production run the refresh in the background so even that request is fast.

### Jitter and early refresh

**Jitter** solves a related problem. If you fill a thousand keys at the same moment with the same 60 s TTL, they all expire at the same moment (an avalanche). Giving each a TTL between 48 and 60 seconds spreads the expiries. The test checks that 1,000 jittered TTLs stay within the range and that no one-second bucket holds more than 15% of them.

**Probabilistic early refresh** needs no lock. When a request reads a value, it decides whether to refresh it early. With `delta` the time a rebuild takes, `beta` a tuning factor (1 is the usual start) and `random` a number in (0, 1], refresh if

```text
now - delta * beta * ln(random) >= expiry
```

Because `ln(random)` is negative, the left side is a little in the future, by a random amount that is on average `delta * beta`. So with a 100 ms rebuild, a request one second before expiry almost never refreshes; one rebuild-time (100 ms) before expiry about 37% do; at expiry all do. In practice a single request refreshes shortly before the expiry, and the value never expires under traffic. The test measured this: under 0.1% at one second early, between 33% and 41% at one rebuild-time early, and 100% at expiry. A slower rebuild (larger `delta`) refreshes earlier, which is what you want. It only works for keys that are read often; a key nobody reads just expires, which is fine.

### Choosing

| Situation | Pick |
| --- | --- |
| Cheap rebuild, a few instances | In-process coalescing alone |
| Expensive rebuild, large fleet | Lease plus stale-while-revalidate |
| Many keys filled together (cache warm-up, restart) | TTL jitter, and warm gradually |
| You want no lock and have a hot key | Early refresh, plus in-process coalescing |
| Stale data is unacceptable | Lease with waiting, and an honest timeout |

### Implementation

The shared store is an interface (`get`, `set`, `setIfAbsent`, `deleteIfEquals`) that maps to Redis `GET`, `SET ... PX`, `SET ... NX PX` and a compare-and-delete script. The clock is passed in. In the tests the store is a fake with a virtual clock, so the lease can "expire" instantly.

:::nodejs
```ts
// What we need from a shared store such as Redis.
export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>; // SET key value NX PX ttl
  deleteIfEquals(key: string, value: string): Promise<boolean>;             // compare-and-delete, a small Lua script
}

// One load per key inside this process (the single-flight from the previous answer, shortened).
class Flights<T> {
  joined = 0;
  private inflight = new Map<string, Promise<T>>();
  run(key: string, load: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key);
    if (running) { this.joined++; return running; }
    const call = (async () => load())().finally(() => this.inflight.delete(key));
    this.inflight.set(key, call);
    return call;
  }
}

interface Entry { value: string; freshUntil: number }
export interface Options { freshMs: number; staleMs: number; leaseMs: number; pollMs: number; useLease: boolean }

// One instance of the service. Many of these share one Store.
export class SharedCache {
  readonly stats = { loads: 0, leaseWaits: 0, servedStale: 0 };
  readonly flights = new Flights<string>();
  private seq = 0;

  constructor(
    private id: string,
    private store: Store,
    private database: (key: string) => Promise<string>,
    private now: () => number,
    private sleep: (ms: number) => Promise<void>,
    private o: Options,
  ) {}

  async get(key: string): Promise<string> {
    const entry = await this.read(key);
    if (entry && entry.freshUntil > this.now()) return entry.value; // fresh

    if (entry) {
      // Stale but still stored: exactly one caller (whoever wins the lease) refreshes; everybody else serves the old value now.
      const token = this.token();
      if (!(await this.tryLease(key, token))) { this.stats.servedStale++; return entry.value; }
      try { return await this.rebuild(key); } finally { await this.release(key, token); }
    }
    return this.flights.run(key, () => this.coldLoad(key)); // nothing stored: one load per instance, one per fleet with the lease
  }

  private async coldLoad(key: string): Promise<string> {
    let waited = false;
    for (;;) {
      const entry = await this.read(key);
      if (entry && entry.freshUntil > this.now()) return entry.value; // another instance filled it while we waited

      const token = this.token();
      if (await this.tryLease(key, token)) {
        try {
          const again = await this.read(key); // double-check after winning the lease
          return again && again.freshUntil > this.now() ? again.value : await this.rebuild(key);
        } finally { await this.release(key, token); }
      }
      if (!waited) { waited = true; this.stats.leaseWaits++; }
      await this.sleep(this.o.pollMs); // somebody else is rebuilding: poll
    }
  }

  private async rebuild(key: string): Promise<string> {
    const value = await this.database(key); // the expensive part
    this.stats.loads++;
    const entry: Entry = { value, freshUntil: this.now() + this.o.freshMs };
    await this.store.set(key, JSON.stringify(entry), this.o.freshMs + this.o.staleMs); // stored longer than it is fresh
    return value;
  }

  private async read(key: string): Promise<Entry | null> {
    const raw = await this.store.get(key);
    return raw === null ? null : (JSON.parse(raw) as Entry);
  }
  private token() { return `${this.id}:${++this.seq}`; }
  private async tryLease(key: string, token: string) {
    return !this.o.useLease || (await this.store.setIfAbsent(`lease:${key}`, token, this.o.leaseMs)); // the lease expires if its holder dies
  }
  private async release(key: string, token: string) {
    if (this.o.useLease) await this.store.deleteIfEquals(`lease:${key}`, token); // only our own lease, never somebody else's
  }
}

// Spread expiry times: 60 s with 20% jitter expires somewhere between 48 s and 60 s.
export function jitteredTtl(baseMs: number, fraction: number, random: () => number): number {
  return Math.round(baseMs * (1 - fraction * random()));
}

// Probabilistic early refresh (XFetch): the closer to expiry, the likelier a request refreshes now.
// `computeMs` is how long a rebuild takes; `random()` returns a number in (0, 1].
export function shouldRefreshEarly(now: number, expiresAt: number, computeMs: number, beta: number, random: () => number): boolean {
  return now - computeMs * beta * Math.log(random()) >= expiresAt;
}
```
:::

:::java
```java
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.LongSupplier;

// What we need from a shared store such as Redis.
interface Store {
    String get(String key);
    void set(String key, String value, long ttlMs);
    boolean setIfAbsent(String key, String value, long ttlMs); // SET key value NX PX ttl
    boolean deleteIfEquals(String key, String value);          // compare-and-delete, a small Lua script
}

interface Database {
    String query(String key) throws Exception;
}

record Options(long freshMs, long staleMs, long leaseMs, long pollMs, boolean useLease) {}

// One load per key inside this process (the single-flight from the previous answer, shortened).
final class Flights {
    final AtomicInteger joined = new AtomicInteger();
    private final ConcurrentHashMap<String, CompletableFuture<String>> inflight = new ConcurrentHashMap<>();

    String run(String key, Callable<String> load) throws Exception {
        CompletableFuture<String> mine = new CompletableFuture<>();
        CompletableFuture<String> running = inflight.putIfAbsent(key, mine);
        if (running != null) {
            joined.incrementAndGet();
            try { return running.get(); } catch (ExecutionException e) { throw e.getCause() instanceof Exception c ? c : e; }
        }
        try {
            String value = load.call();
            inflight.remove(key, mine);
            mine.complete(value);
            return value;
        } catch (Throwable e) {
            inflight.remove(key, mine);
            mine.completeExceptionally(e);
            throw e;
        }
    }
}

// One instance of the service. Many of these share one Store.
final class SharedCache {
    private record Entry(String value, long freshUntil) {}

    final AtomicInteger loads = new AtomicInteger(), leaseWaits = new AtomicInteger(), servedStale = new AtomicInteger();
    final Flights flights = new Flights();
    private final AtomicInteger seq = new AtomicInteger();
    private final String id;
    private final Store store;
    private final Database database;
    private final LongSupplier now;
    private final Options o;

    SharedCache(String id, Store store, Database database, LongSupplier now, Options o) {
        this.id = id; this.store = store; this.database = database; this.now = now; this.o = o;
    }

    String get(String key) throws Exception {
        Entry entry = read(key);
        if (entry != null && entry.freshUntil() > now.getAsLong()) return entry.value(); // fresh

        if (entry != null) {
            // Stale but still stored: exactly one caller (whoever wins the lease) refreshes; everybody else serves the old value now.
            String token = token();
            if (!tryLease(key, token)) { servedStale.incrementAndGet(); return entry.value(); }
            try { return rebuild(key); } finally { release(key, token); }
        }
        return flights.run(key, () -> coldLoad(key)); // nothing stored: one load per instance, one per fleet with the lease
    }

    private String coldLoad(String key) throws Exception {
        boolean waited = false;
        while (true) {
            Entry entry = read(key);
            if (entry != null && entry.freshUntil() > now.getAsLong()) return entry.value(); // another instance filled it while we waited

            String token = token();
            if (tryLease(key, token)) {
                try {
                    Entry again = read(key); // double-check after winning the lease
                    return again != null && again.freshUntil() > now.getAsLong() ? again.value() : rebuild(key);
                } finally { release(key, token); }
            }
            if (!waited) { waited = true; leaseWaits.incrementAndGet(); }
            Thread.sleep(o.pollMs()); // somebody else is rebuilding: poll
        }
    }

    private String rebuild(String key) throws Exception {
        String value = database.query(key); // the expensive part
        loads.incrementAndGet();
        long freshUntil = now.getAsLong() + o.freshMs();
        store.set(key, freshUntil + "|" + value, o.freshMs() + o.staleMs()); // stored longer than it is fresh
        return value;
    }

    private Entry read(String key) {
        String raw = store.get(key);
        if (raw == null) return null;
        int bar = raw.indexOf('|');
        return new Entry(raw.substring(bar + 1), Long.parseLong(raw.substring(0, bar)));
    }
    private String token() { return id + ":" + seq.incrementAndGet(); }
    private boolean tryLease(String key, String token) {
        return !o.useLease() || store.setIfAbsent("lease:" + key, token, o.leaseMs()); // the lease expires if its holder dies
    }
    private void release(String key, String token) {
        if (o.useLease()) store.deleteIfEquals("lease:" + key, token); // only our own lease, never somebody else's
    }
}

final class Timing {
    private Timing() {}

    // Spread expiry times: 60 s with 20% jitter expires somewhere between 48 s and 60 s.
    static long jitteredTtl(long baseMs, double fraction, java.util.function.DoubleSupplier random) {
        return Math.round(baseMs * (1 - fraction * random.getAsDouble()));
    }

    // Probabilistic early refresh (XFetch): the closer to expiry, the likelier a request refreshes now.
    // computeMs is how long a rebuild takes; random returns a number in (0, 1].
    static boolean shouldRefreshEarly(long now, long expiresAt, double computeMs, double beta, java.util.function.DoubleSupplier random) {
        return now - computeMs * beta * Math.log(random.getAsDouble()) >= expiresAt;
    }
}
```
:::

:::go
```go
package main

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Store is what we need from a shared store such as Redis.
type Store interface {
	Get(key string) (string, bool)
	Set(key, value string, ttl time.Duration)
	SetIfAbsent(key, value string, ttl time.Duration) bool // SET key value NX PX ttl
	DeleteIfEquals(key, value string) bool                 // compare-and-delete, a small Lua script
}

type Options struct {
	Fresh, Stale, Lease, Poll time.Duration
	UseLease                  bool
}

// Flights runs one load per key inside this process (the single-flight from the previous answer, shortened).
type Flights struct {
	Joined   atomic.Int32
	mu       sync.Mutex
	inflight map[string]*call
}

type call struct {
	done  chan struct{}
	value string
	err   error
}

func (f *Flights) Run(key string, load func() (string, error)) (string, error) {
	f.mu.Lock()
	if f.inflight == nil {
		f.inflight = map[string]*call{}
	}
	if c, ok := f.inflight[key]; ok {
		f.mu.Unlock()
		f.Joined.Add(1)
		<-c.done
		return c.value, c.err
	}
	c := &call{done: make(chan struct{})}
	f.inflight[key] = c
	f.mu.Unlock()
	defer func() {
		f.mu.Lock()
		delete(f.inflight, key)
		f.mu.Unlock()
		close(c.done)
	}()
	c.value, c.err = load()
	return c.value, c.err
}

type entry struct {
	value      string
	freshUntil time.Time
}

// SharedCache is one instance of the service. Many of these share one Store.
type SharedCache struct {
	Loads, LeaseWaits, ServedStale atomic.Int32
	Flights                        Flights
	seq                            atomic.Int32
	id                             string
	store                          Store
	database                       func(key string) (string, error)
	now                            func() time.Time
	o                              Options
}

func NewSharedCache(id string, store Store, database func(string) (string, error), now func() time.Time, o Options) *SharedCache {
	return &SharedCache{id: id, store: store, database: database, now: now, o: o}
}

func (c *SharedCache) Get(key string) (string, error) {
	e, ok := c.read(key)
	if ok && e.freshUntil.After(c.now()) {
		return e.value, nil // fresh
	}
	if ok {
		// Stale but still stored: exactly one caller (whoever wins the lease) refreshes; everybody else serves the old value now.
		token := c.token()
		if !c.tryLease(key, token) {
			c.ServedStale.Add(1)
			return e.value, nil
		}
		defer c.release(key, token)
		return c.rebuild(key)
	}
	// Nothing stored: one load per instance, one per fleet with the lease.
	return c.Flights.Run(key, func() (string, error) { return c.coldLoad(key) })
}

func (c *SharedCache) coldLoad(key string) (string, error) {
	waited := false
	for {
		if e, ok := c.read(key); ok && e.freshUntil.After(c.now()) {
			return e.value, nil // another instance filled it while we waited
		}
		token := c.token()
		if c.tryLease(key, token) {
			return c.loadUnderLease(key, token)
		}
		if !waited {
			waited = true
			c.LeaseWaits.Add(1)
		}
		time.Sleep(c.o.Poll) // somebody else is rebuilding: poll
	}
}

func (c *SharedCache) loadUnderLease(key, token string) (string, error) {
	defer c.release(key, token)
	if e, ok := c.read(key); ok && e.freshUntil.After(c.now()) { // double-check after winning the lease
		return e.value, nil
	}
	return c.rebuild(key)
}

func (c *SharedCache) rebuild(key string) (string, error) {
	value, err := c.database(key) // the expensive part
	if err != nil {
		return "", err
	}
	c.Loads.Add(1)
	freshUntil := c.now().Add(c.o.Fresh)
	c.store.Set(key, fmt.Sprintf("%d|%s", freshUntil.UnixMilli(), value), c.o.Fresh+c.o.Stale) // stored longer than it is fresh
	return value, nil
}

func (c *SharedCache) read(key string) (entry, bool) {
	raw, ok := c.store.Get(key)
	if !ok {
		return entry{}, false
	}
	bar := strings.IndexByte(raw, '|')
	ms, _ := strconv.ParseInt(raw[:bar], 10, 64)
	return entry{raw[bar+1:], time.UnixMilli(ms)}, true
}

func (c *SharedCache) token() string { return fmt.Sprintf("%s:%d", c.id, c.seq.Add(1)) }

func (c *SharedCache) tryLease(key, token string) bool {
	return !c.o.UseLease || c.store.SetIfAbsent("lease:"+key, token, c.o.Lease) // the lease expires if its holder dies
}

func (c *SharedCache) release(key, token string) {
	if c.o.UseLease {
		c.store.DeleteIfEquals("lease:"+key, token) // only our own lease, never somebody else's
	}
}

// JitteredTTL spreads expiry times: 60 s with 20% jitter expires somewhere between 48 s and 60 s.
func JitteredTTL(base time.Duration, fraction float64, random func() float64) time.Duration {
	return time.Duration(math.Round(float64(base) * (1 - fraction*random())))
}

// ShouldRefreshEarly is probabilistic early refresh (XFetch): the closer to expiry, the likelier a request refreshes now.
// compute is how long a rebuild takes; random returns a number in (0, 1].
func ShouldRefreshEarly(now, expiresAt time.Time, compute time.Duration, beta float64, random func() float64) bool {
	early := time.Duration(-float64(compute) * beta * math.Log(random())) // how far ahead of expiry we may refresh
	return !now.Add(early).Before(expiresAt)
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

// What we need from a shared store such as Redis.
trait Store: Send + Sync {
    fn get(&self, key: &str) -> Option<String>;
    fn set(&self, key: &str, value: &str, ttl_ms: u64);
    fn set_if_absent(&self, key: &str, value: &str, ttl_ms: u64) -> bool; // SET key value NX PX ttl
    fn delete_if_equals(&self, key: &str, value: &str) -> bool;           // compare-and-delete, a small Lua script
}

#[derive(Clone, Copy)]
struct Options {
    fresh_ms: u64,
    stale_ms: u64,
    lease_ms: u64,
    poll_ms: u64,
    use_lease: bool,
}

// One load per key inside this process (the single-flight from the previous answer, shortened).
struct Flight {
    result: Mutex<Option<Result<String, String>>>,
    done: Condvar,
}
#[derive(Default)]
struct Flights {
    joined: AtomicUsize,
    inflight: Mutex<HashMap<String, Arc<Flight>>>,
}

impl Flights {
    fn run(&self, key: &str, load: impl FnOnce() -> Result<String, String>) -> Result<String, String> {
        let (flight, leader) = {
            let mut map = self.inflight.lock().unwrap();
            match map.get(key) {
                Some(running) => (Arc::clone(running), false),
                None => {
                    let flight = Arc::new(Flight { result: Mutex::new(None), done: Condvar::new() });
                    map.insert(key.to_string(), Arc::clone(&flight));
                    (flight, true)
                }
            }
        };
        if !leader {
            self.joined.fetch_add(1, Ordering::SeqCst);
            let mut result = flight.result.lock().unwrap();
            while result.is_none() {
                result = flight.done.wait(result).unwrap();
            }
            return result.clone().unwrap();
        }
        let outcome = load();
        self.inflight.lock().unwrap().remove(key);
        *flight.result.lock().unwrap() = Some(outcome.clone());
        flight.done.notify_all();
        outcome
    }
}

struct Entry {
    value: String,
    fresh_until: u64,
}

// One instance of the service. Many of these share one Store.
struct SharedCache {
    id: String,
    store: Arc<dyn Store>,
    database: Box<dyn Fn(&str) -> Result<String, String> + Send + Sync>,
    now: Box<dyn Fn() -> u64 + Send + Sync>,
    o: Options,
    seq: AtomicUsize,
    flights: Flights,
    loads: AtomicUsize,
    lease_waits: AtomicUsize,
    served_stale: AtomicUsize,
}

impl SharedCache {
    fn get(&self, key: &str) -> Result<String, String> {
        let entry = self.read(key);
        if let Some(e) = &entry {
            if e.fresh_until > (self.now)() {
                return Ok(e.value.clone()); // fresh
            }
        }
        if let Some(e) = entry {
            // Stale but still stored: exactly one caller (whoever wins the lease) refreshes; everybody else serves the old value now.
            let token = self.token();
            if !self.try_lease(key, &token) {
                self.served_stale.fetch_add(1, Ordering::SeqCst);
                return Ok(e.value);
            }
            let result = self.rebuild(key);
            self.release(key, &token);
            return result;
        }
        // Nothing stored: one load per instance, one per fleet with the lease.
        self.flights.run(key, || self.cold_load(key))
    }

    fn cold_load(&self, key: &str) -> Result<String, String> {
        let mut waited = false;
        loop {
            if let Some(e) = self.read(key) {
                if e.fresh_until > (self.now)() {
                    return Ok(e.value); // another instance filled it while we waited
                }
            }
            let token = self.token();
            if self.try_lease(key, &token) {
                let result = match self.read(key) {
                    Some(again) if again.fresh_until > (self.now)() => Ok(again.value), // double-check after winning the lease
                    _ => self.rebuild(key),
                };
                self.release(key, &token);
                return result;
            }
            if !waited {
                waited = true;
                self.lease_waits.fetch_add(1, Ordering::SeqCst);
            }
            thread::sleep(Duration::from_millis(self.o.poll_ms)); // somebody else is rebuilding: poll
        }
    }

    fn rebuild(&self, key: &str) -> Result<String, String> {
        let value = (self.database)(key)?; // the expensive part
        self.loads.fetch_add(1, Ordering::SeqCst);
        let fresh_until = (self.now)() + self.o.fresh_ms;
        self.store.set(key, &format!("{fresh_until}|{value}"), self.o.fresh_ms + self.o.stale_ms); // stored longer than it is fresh
        Ok(value)
    }

    fn read(&self, key: &str) -> Option<Entry> {
        let raw = self.store.get(key)?;
        let (until, value) = raw.split_once('|')?;
        Some(Entry { value: value.to_string(), fresh_until: until.parse().ok()? })
    }
    fn token(&self) -> String { format!("{}:{}", self.id, self.seq.fetch_add(1, Ordering::SeqCst) + 1) }
    fn try_lease(&self, key: &str, token: &str) -> bool {
        !self.o.use_lease || self.store.set_if_absent(&format!("lease:{key}"), token, self.o.lease_ms) // the lease expires if its holder dies
    }
    fn release(&self, key: &str, token: &str) {
        if self.o.use_lease {
            self.store.delete_if_equals(&format!("lease:{key}"), token); // only our own lease, never somebody else's
        }
    }
}

// Spread expiry times: 60 s with 20% jitter expires somewhere between 48 s and 60 s.
fn jittered_ttl(base_ms: u64, fraction: f64, random: &mut impl FnMut() -> f64) -> u64 {
    (base_ms as f64 * (1.0 - fraction * random())).round() as u64
}

// Probabilistic early refresh (XFetch): the closer to expiry, the likelier a request refreshes now.
// compute_ms is how long a rebuild takes; random returns a number in (0, 1].
fn should_refresh_early(now: u64, expires_at: u64, compute_ms: f64, beta: f64, random: &mut impl FnMut() -> f64) -> bool {
    now as f64 - compute_ms * beta * random().ln() >= expires_at as f64
}
```
:::

What to notice in the code:

- **Three paths in `get`:** fresh returns, stale tries the lease and serves the old value if it loses, missing goes through in-process coalescing and then the lease.
- **The double check after winning the lease.** Between losing a race and winning the next one, someone else may have filled the key. Without the second read you would reload a value that is already there.
- **`release` compares the token.** A holder whose lease expired must not delete the lease that now belongs to somebody else.
- **The lease has its own TTL**, independent of how long the rebuild actually takes.
- **`useLease = false` turns the lease off** so the tests can show the 20-rebuild case next to the 1-rebuild case.

### How it was tested

| Check | Result |
| --- | --- |
| 20 instances, 50 requests each, cold key, no lease | 20 database loads (one per instance) |
| The same traffic with the lease | 1 load; the other 19 instances waited and read the stored value |
| The lease holder dies without releasing | Another instance waits, takes the lease when it expires and loads. No deadlock |
| A loader slower than the lease | A second instance takes over: 2 loads, never zero, and no lease left behind |
| Stale window, 200 requests on 20 instances | 1 refresh, 199 immediate stale answers, then fresh with no extra load |
| 1,000 jittered TTLs | All in 48 to 60 s, no one-second bucket above 15% |
| 20,000 draws of the early-refresh rule | Under 0.1% at 1 s early, 33 to 41% at one rebuild-time early, 100% at expiry |

The store and the database are fakes, and time is virtual. They show the logic is right; they do not measure real latency or the behaviour of a real Redis under a network partition.

### Failure modes

- **Redis is down.** The lease and the cache are both unavailable. Do not let the cache become a single point of failure: fall back to in-process coalescing and a circuit breaker so the database sees at most one query per instance, and alert.
- **The lease is too short or too long.** Too short and two instances load (harmless, wasteful); too long and a crash blocks the key for that long. Set it a few times the usual rebuild time.
- **A clock difference.** `freshUntil` is compared with the local clock. A few seconds of clock skew between instances is fine for a 60 s TTL; it is not fine if the fresh window is under a second.
- **Waiters polling too often.** Hundreds of waiters polling every millisecond is its own load on Redis; back off with jitter, or serve stale.
- **Thundering retries after a failed rebuild.** If the winner fails, the next instance tries immediately. Add a short negative-cache or backoff so a down database is not hit by every instance in turn.

### Follow-ups

- **"Why not just use Redlock?"** Redlock aims at mutual exclusion across several Redis nodes, and its correctness is disputed. For a cache a single Redis and a short lease are enough, because running twice is harmless. If something must truly run once, use a database constraint or fencing tokens.
- **"What if two different keys are expensive together?"** Leases are per key, so unrelated keys rebuild in parallel. Put a cap on concurrent rebuilds per instance (a semaphore) if the database cannot take many at once.
- **"How do you pick the stale window?"** From the product: how long can a user see old data without harm? Then check that the database can survive the refresh load if the refresh fails for the whole window.
- **"Does a CDN solve this for me?"** Only for cacheable HTTP responses and per data center (see the previous answer). The same lease and stale ideas exist there as `stale-while-revalidate` and shielding.
- **"How would you test it in production?"** Track database queries per key per expiry, the number of lease losers, how many stale answers were served and how old they were.

### References

- Redis documentation: the `SET` command (`NX`, `PX`) and the distributed locks pattern.
- Martin Kleppmann, "How to do distributed locking" (fencing tokens and why a lock needs more than a timeout for correctness).
- RFC 5861, HTTP Cache-Control extensions for stale content (`stale-while-revalidate`, `stale-if-error`).
- Vattani, Chierichetti and Lowenstein, "Optimal Probabilistic Cache Stampede Prevention" (VLDB 2015), the source of the early-refresh rule.

Appears in a short social media post that ends by saying 20 instances can still send 20 rebuilds and that a distributed lock is one way to close the gap (second-hand; source unverified). The lease, stale window, jitter and early-refresh code and the tests are mine. In the Node.js version the shared value is JSON; the Java, Go and Rust versions use a simple `freshUntil|value` string to avoid a JSON library. The code ran in all four languages against a fake shared store with a virtual clock and a fake database. No real Redis was used, and the reference links are not machine-verified.
