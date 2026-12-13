---
id: databases
title: Databases
description: Database fundamentals for backend interviews: Redis, SQL joins and grouping, normalization, transactions and isolation levels, diagnosing slow queries, replication, indexing, sharding, SQL versus NoSQL and MongoDB's aggregation pipeline, each with code that was run.
facets: backend, databases
---

## Database indexing: how it works, composite and covering indexes, and what it costs
<!--
id: database-indexing
level: senior
tags: databases, indexing, b-tree, composite index, covering index, explain, mongodb, postgres, write cost
minutes: 16
-->

> [!PROMPT]
> What is a database index, how does it speed up queries, and what does it cost? Show how you would choose an index for a query and how you would verify that it is used.

> [!TLDR]
> An index is a separate sorted structure (usually a B-tree) that maps column values to row locations, so the database can jump to matching rows instead of scanning the whole table: lookups drop from O(n) to O(log n). A composite index on `(a, b, c)` serves filters on `a`, `a, b` and `a, b, c` (leftmost prefix) and can also satisfy `ORDER BY` when the order matches; it cannot help a filter on `b` alone. A covering index contains every column the query needs, so the table is never touched. Indexes cost disk, memory and write time (every insert, update and delete maintains each index), so index for your real queries and verify with `EXPLAIN`. In my SQLite test of 200,000 rows, the same query took 5.7 ms with no index, 0.021 ms with a single-column index and 0.003 ms with a composite index; inserting 200,000 rows took 118 ms with no extra index and 624 ms with three.

### How it works

A B-tree keeps keys sorted in a shallow, wide tree, so finding a key takes a handful of page reads even for millions of rows; the sorted order also makes range scans (`BETWEEN`, `>`) and `ORDER BY` cheap. Hash indexes give equality lookups only. Without a usable index, the database does a full scan.

### Choosing an index for a query

```sql
SELECT id, total FROM orders
WHERE user_id = ? AND status = 'paid'
ORDER BY created DESC LIMIT 10;
```

Rule of thumb: equality columns first, then the range or sort column, in the order the query uses them. I checked each step with `EXPLAIN QUERY PLAN` on 200,000 rows:

```sql
-- 1. no index
SCAN orders | USE TEMP B-TREE FOR ORDER BY                          -- 5.7 ms per query

-- 2. CREATE INDEX idx_user ON orders(user_id)
SEARCH orders USING INDEX idx_user (user_id=?) | USE TEMP B-TREE FOR ORDER BY     -- 0.021 ms

-- 3. CREATE INDEX idx_user_status_created ON orders(user_id, status, created)
SEARCH orders USING INDEX idx_user_status_created (user_id=? AND status=?)         -- 0.003 ms, no sort step

-- 4. CREATE INDEX idx_cover ON orders(user_id, status, created, total)
SEARCH orders USING COVERING INDEX idx_cover (user_id=? AND status=?)              -- table not touched
```

Step 3 removed the sort because the index already returns rows ordered by `created` within each `(user_id, status)`. Step 4 added `total` so the query is answered from the index alone.

### The leftmost prefix rule

With only the composite index on `(user_id, status, created)`, a query that filters on `status` alone (`WHERE status = 'paid'`) was planned as `SCAN orders USING COVERING INDEX ...`: it read the whole index instead of searching it. Put the most commonly filtered column first, and create a separate index if a different access path matters.

### What it costs

- **Writes:** each insert updates every index. Inserting 200,000 rows took 118 ms with no extra index and 624 ms with three, about five times longer.
- **Space and memory:** indexes occupy disk and compete for the buffer cache.
- **Low-selectivity columns** (a boolean or a status with four values) are rarely worth indexing alone, because the database would read a large share of the table anyway; they work as a trailing column of a composite or as a partial index.

### Other kinds worth naming

- **Unique** (enforces a constraint), **partial** (`WHERE deleted_at IS NULL`, smaller and cheaper), **expression** (`lower(email)`), **full-text** and **GIN** (arrays, JSON, search), **hash**, and **clustered** indexes (the table is stored in the index order; InnoDB's primary key).
- In Postgres, `CREATE INDEX CONCURRENTLY` avoids blocking writes on a live table.

### MongoDB

The ideas are the same; the syntax differs.

```js
db.orders.createIndex({ userId: 1, status: 1, created: -1 });         // compound index
db.orders.find({ userId: 'u1', status: 'paid' }).sort({ created: -1 }).limit(10).explain('executionStats');
// look for IXSCAN (index) rather than COLLSCAN, and totalDocsExamined close to nReturned
```

MongoDB's ESR guideline orders compound keys as Equality, Sort, Range. `explain()` shows `winningPlan`, `totalKeysExamined` and `totalDocsExamined`; a large gap between examined and returned means the index does not fit the query. I did not run MongoDB here; the plan output above is SQLite's.

### How to verify and maintain

Run `EXPLAIN` (`EXPLAIN ANALYZE` in Postgres) on the real query with realistic data volume; use the slow query log to find candidates; drop unused indexes (Postgres `pg_stat_user_indexes`); and remember that a query plan depends on table statistics, so run `ANALYZE` after large loads.

### Follow-ups

- **"Why not index every column?"** Write amplification, storage, and the planner can pick worse plans; index the access patterns you have.
- **"Why might the database ignore an index?"** A function on the column (`WHERE lower(email) = ...` without an expression index), a leading wildcard (`LIKE '%x'`), a type mismatch, low selectivity, or stale statistics.
- **"What is the difference between a clustered and a non-clustered index?"** Clustered decides the physical row order (one per table); non-clustered stores pointers to rows.

### References

- [Use The Index, Luke: A guide to database performance](https://use-the-index-luke.com/)
- [PostgreSQL: Indexes](https://www.postgresql.org/docs/current/indexes.html)
- [MongoDB: Indexes](https://www.mongodb.com/docs/manual/indexes/)

Appears in an interview write-up shared online (second-hand; source unverified). The plans and timings above were run in SQLite on 200,000 rows (Node 22's built-in `node:sqlite`); other engines choose plans differently, so always check with your own `EXPLAIN`. The client and driver code is Node.js only, because it needs a live server and its driver; the SQL, shell and Lua parts are the same from any language.

## Database sharding: strategies, shard keys, consistent hashing and the trade-offs
<!--
id: database-sharding
level: lead
tags: databases, sharding, partitioning, consistent hashing, shard key, hot spots, resharding, scalability
minutes: 18
-->

> [!PROMPT]
> What is database sharding? Compare the strategies, explain how to choose a shard key, and show what happens to your data when you add a shard.

> [!TLDR]
> Sharding splits one logical dataset across several database servers (shards) so writes, storage and load scale beyond a single machine; each row lives on exactly one shard, chosen by a shard key. Strategies: range (simple, good for range queries, prone to hot spots on monotonic keys), hash (even spread, bad for range queries) and directory or lookup (flexible, extra hop and a dependency). The shard key decides everything: it needs high cardinality, even distribution, and should match your most common queries so they hit one shard. Plain `hash(key) mod n` moves most keys when `n` changes; consistent hashing with virtual nodes moves only the share that belongs to the new node. In my test with 10,000 keys going from 4 to 5 shards, modulo hashing moved more than 7,000 keys while a consistent hash ring moved about 2,000, and all of them went to the new shard. Shard last: first try indexing, caching, read replicas and bigger hardware, because sharding makes joins, transactions and operations much harder.

### Sharding versus partitioning versus replication

- **Partitioning:** splitting a table into pieces, often inside one server (Postgres declarative partitions).
- **Sharding:** partitions placed on different servers.
- **Replication:** copies of the same data for availability and read scaling; it does not scale writes. Shards are usually each replicated.

### Strategies

| Strategy | Placement | Good | Bad |
|---|---|---|---|
| Range | Key ranges per shard (ids 0 to 2,499 on shard 0, ...) | Range queries touch few shards | Monotonic keys (time, auto-increment) hit one shard |
| Hash | `hash(key)` picks the shard | Even load | Range queries scatter to all shards |
| Directory | A lookup table maps key to shard | Move individual tenants freely | The directory is a dependency and a hot path |
| Geo | Region decides the shard | Data residency, low latency | Uneven regions, cross-region access |

I measured the hot spot: with four range shards, the newest 1,000 inserts (ids 9,000 to 9,999) all landed on one shard, while hashing the same ids spread them as 250, 256, 252 and 242. Conversely, ids 100 to 199 were on one range shard but touched all four hash shards.

### Choosing a shard key

- **High cardinality** and **even distribution** (not a country code or a boolean).
- **Matches your access pattern:** the key should appear in your hot queries so they go to one shard (`user_id` for user data, `tenant_id` for multi-tenant SaaS, `group_id` for the Splitwise design).
- **Avoid hot keys:** a celebrity account or a huge tenant can overload one shard; split them (sub-sharding) or give them a dedicated shard.
- **Hard to change:** changing the key later means rewriting all the data.

### Consistent hashing

:::nodejs
```js
import { createHash } from 'node:crypto';
const h32 = (s) => createHash('md5').update(s).digest().readUInt32BE(0);

class Ring {
  constructor(nodes, vnodes = 100) { this.vnodes = vnodes; this.ring = []; nodes.forEach((n) => this.add(n)); }
  add(node) {
    for (let v = 0; v < this.vnodes; v++) this.ring.push({ pos: h32(`${node}#${v}`), node });
    this.ring.sort((a, b) => a.pos - b.pos);
  }
  get(key) {                                     // first node clockwise from the key's position
    const p = h32(key);
    let lo = 0, hi = this.ring.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.ring[mid].pos < p) lo = mid + 1; else hi = mid; }
    return this.ring[lo % this.ring.length].node;
  }
}
```
:::

:::java
```java
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

final class Ring {
    private record Point(long pos, String node) {}

    private final List<Point> ring = new ArrayList<>();
    private final int vnodes;

    Ring(List<String> nodes, int vnodes) {
        this.vnodes = vnodes;
        nodes.forEach(this::add);
    }

    static long h32(String s) {                                   // the first 4 bytes of MD5, as an unsigned big-endian number
        try {
            byte[] d = MessageDigest.getInstance("MD5").digest(s.getBytes(StandardCharsets.UTF_8));
            return ((d[0] & 0xffL) << 24) | ((d[1] & 0xffL) << 16) | ((d[2] & 0xffL) << 8) | (d[3] & 0xffL);
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    synchronized void add(String node) {
        for (int v = 0; v < vnodes; v++) ring.add(new Point(h32(node + "#" + v), node));
        ring.sort(Comparator.comparingLong(Point::pos));
    }

    synchronized String get(String key) {                         // first node clockwise from the key's position
        long p = h32(key);
        int lo = 0, hi = ring.size();
        while (lo < hi) { int mid = (lo + hi) >>> 1; if (ring.get(mid).pos() < p) lo = mid + 1; else hi = mid; }
        return ring.get(lo % ring.size()).node();
    }
}
```
:::

:::go
```go
import (
	"crypto/md5"
	"encoding/binary"
	"fmt"
	"sort"
	"sync"
)

type point struct {
	pos  uint32
	node string
}

type Ring struct {
	mu     sync.RWMutex
	vnodes int
	ring   []point
}

func h32(s string) uint32 { // the first 4 bytes of MD5, as an unsigned big-endian number
	sum := md5.Sum([]byte(s))
	return binary.BigEndian.Uint32(sum[:4])
}

func NewRing(nodes []string, vnodes int) *Ring {
	r := &Ring{vnodes: vnodes}
	for _, n := range nodes {
		r.Add(n)
	}
	return r
}

func (r *Ring) Add(node string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for v := 0; v < r.vnodes; v++ {
		r.ring = append(r.ring, point{h32(fmt.Sprintf("%s#%d", node, v)), node})
	}
	sort.Slice(r.ring, func(i, j int) bool { return r.ring[i].pos < r.ring[j].pos })
}

// Get returns the first node clockwise from the key's position.
func (r *Ring) Get(key string) string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p := h32(key)
	i := sort.Search(len(r.ring), func(i int) bool { return r.ring[i].pos >= p })
	return r.ring[i%len(r.ring)].node
}
```
:::

:::rust
```rust
// std has no MD5, so this uses FNV-1a with a final mix: stable across runs and machines, unlike DefaultHasher.
// In production use a well-tested hash (murmur3, xxhash) from a crate.
fn h32(s: &str) -> u32 {
    let mut h = s.bytes().fold(2166136261u32, |h, b| (h ^ u32::from(b)).wrapping_mul(16777619));
    h ^= h >> 16; h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 13; h = h.wrapping_mul(0xc2b2_ae35);
    h ^ (h >> 16)
}

struct Point { pos: u32, node: String }

struct Ring { vnodes: usize, ring: Vec<Point> }

impl Ring {
    fn new(nodes: &[&str], vnodes: usize) -> Self {
        let mut r = Ring { vnodes, ring: Vec::new() };
        for n in nodes { r.add(n); }
        r
    }

    fn add(&mut self, node: &str) {
        for v in 0..self.vnodes {
            self.ring.push(Point { pos: h32(&format!("{node}#{v}")), node: node.to_string() });
        }
        self.ring.sort_by_key(|p| p.pos);
    }

    // First node clockwise from the key's position.
    fn get(&self, key: &str) -> &str {
        let p = h32(key);
        let i = self.ring.partition_point(|point| point.pos < p);   // binary search for the first position >= p
        &self.ring[i % self.ring.len()].node
    }
}
```
:::

Results for 10,000 keys, 4 shards to 5:

```text
modulo hashing (hash % n):   more than 7,000 keys changed shard
consistent hash ring:        about 2,000 keys moved, every one of them to the new shard
spread across 4 shards:      2,592 / 2,485 / 2,385 / 2,538   (100 virtual nodes each)
```

Virtual nodes (many ring positions per server) even out the distribution and let you weight bigger machines. Another way to avoid mass movement is to create many more logical shards than servers (for example 256) and move whole logical shards between servers, as Redis Cluster does with 16,384 hash slots.

### What gets harder

- **Cross-shard queries:** scatter-gather to all shards and merge; keep them off hot paths.
- **Joins:** co-locate related tables on the same key, or denormalize.
- **Transactions:** ACID holds within a shard; across shards you need sagas, outbox patterns or two-phase commit (slow and fragile). Choose the shard key so that transactions stay inside one shard.
- **Unique constraints and global ids:** use UUIDs, ULIDs or a snowflake generator instead of per-shard auto-increment.
- **Resharding:** moving data while serving traffic: copy in the background, dual-write or replay the change log, verify, switch the routing, then delete the old copy.
- **Operations:** more servers to back up, monitor, upgrade and migrate; schema changes must roll out to all shards.

### In practice

- **MongoDB:** `sh.shardCollection('shop.orders', { userId: 'hashed' })` for a hashed key, or `{ userId: 1, created: 1 }` for a ranged compound key; a `mongos` router sends queries to the right shards, and a query without the shard key becomes scatter-gather.
- **Postgres:** Citus or application-level routing; **MySQL:** Vitess; **DynamoDB and Cassandra** partition by key automatically.
- **Application-level:** a routing layer picks the connection from the key; keep the mapping in one module.

### What to try first

Add the right indexes, cache hot reads, move read traffic to replicas, archive old data, partition large tables, and scale vertically. Shard when write throughput or data size truly exceeds one machine.

### Follow-ups

- **"What is a hot shard and how do you fix it?"** One shard gets disproportionate load (monotonic keys, a huge tenant); fix with a hashed key, a compound key, splitting, or a dedicated shard.
- **"Range or hash for a time-series table?"** Hash on the entity plus a time bucket inside each shard, so recent writes spread but each entity's range queries stay local.
- **"How do you add a shard without downtime?"** Consistent hashing or logical shards, background copy, then a routing switch.

### References

- [MongoDB: Sharding](https://www.mongodb.com/docs/manual/sharding/)
- [Karger et al.: Consistent hashing and random trees](https://dl.acm.org/doi/10.1145/258533.258660)
- [Redis Cluster specification: hash slots](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/)

Appears in an interview write-up shared online (second-hand; source unverified). The ring, the modulo comparison and the range-shard hot spot were run on generated keys; real distributions depend on your keys, so measure with your data.

## MongoDB aggregation pipeline: what it is, the syntax and why you need it
<!--
id: mongodb-aggregation-pipeline
level: senior
tags: mongodb, aggregation, pipeline, group, lookup, unwind, match, nosql, analytics
minutes: 14
-->

> [!PROMPT]
> What is MongoDB aggregation, what does the syntax look like, and why do we need it instead of `find`? Show a pipeline that returns the top customers by revenue and one that joins another collection.

> [!TLDR]
> The aggregation framework processes documents through an ordered pipeline of stages (`$match`, `$group`, `$sort`, `$limit`, `$project`, `$unwind`, `$lookup` and more); each stage transforms the stream and passes it to the next, so the database does grouping, joining and computing close to the data. `find` can only filter, project, sort and limit; it cannot sum, average, group, reshape arrays or join collections. Aggregation avoids pulling every document into the application, reduces network traffic, and can use indexes at the start of the pipeline (put `$match` and `$sort` first). The syntax is an array of stage objects: `db.orders.aggregate([{ $match: ... }, { $group: ... }, ...])`. I ran the pipelines below with the `mingo` library, an in-memory implementation of the MongoDB query language, not a real MongoDB server, so treat them as correct for the documented semantics but check performance and index use on a real deployment.

### Top customers by revenue

Sample data: orders with `userId`, `status`, `total` and an `items` array.

```js
db.orders.aggregate([
  { $match: { status: 'paid' } },                                   // filter first (can use an index)
  { $group: {
      _id: '$userId',                                               // group key
      revenue: { $sum: '$total' },
      orders:  { $sum: 1 },
      avg:     { $avg: '$total' },
  } },
  { $sort: { revenue: -1 } },
  { $limit: 2 },
]);
```

For five sample orders this returned:

```json
[{ "_id": "u2", "revenue": 220, "orders": 1, "avg": 220 },
 { "_id": "u1", "revenue": 200, "orders": 2, "avg": 100 }]
```

Refunded orders were excluded by `$match`. `$group` is the pipeline's equivalent of SQL `GROUP BY`, and field references inside stages are written as `'$field'`.

### Arrays: `$unwind`

```js
db.orders.aggregate([
  { $unwind: '$items' },                                            // one document per array element
  { $group: { _id: '$items.sku', units: { $sum: '$items.qty' } } },
  { $sort: { _id: 1 } },
]);
// [{ _id: 'a', units: 4 }, { _id: 'b', units: 4 }, { _id: 'c', units: 4 }]
```

### Joining collections: `$lookup`

```js
db.orders.aggregate([
  { $match: { status: 'paid' } },
  { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'user' } },   // left outer join
  { $unwind: '$user' },
  { $group: { _id: '$user.name', spent: { $sum: '$total' } } },
  { $sort: { spent: -1 } },
]);
// [{ _id: 'Bob', spent: 220 }, { _id: 'Ann', spent: 200 }, { _id: 'Cy', spent: 30 }]
```

`$lookup` puts the matching documents in an array, so you usually follow it with `$unwind`. Index the `foreignField`, because each input document triggers a lookup.

### Why not do it in the application?

```js
const orders = await db.collection('orders').find({ status: 'paid' }).toArray();   // every paid order crosses the network
const totals = {};
for (const o of orders) totals[o.userId] = (totals[o.userId] ?? 0) + o.total;
```

This gives the same answer (I checked it against the pipeline), but it transfers and holds every document, uses application memory, and gets slower as data grows. The pipeline returns only the result rows.

### Common stages

| Stage | Purpose |
|---|---|
| `$match` | Filter, like `find`; put it early so indexes apply |
| `$group` | Group and accumulate (`$sum`, `$avg`, `$min`, `$max`, `$push`, `$addToSet`) |
| `$project` / `$addFields` | Choose or compute fields |
| `$sort`, `$limit`, `$skip` | Order and page |
| `$unwind` | Flatten an array into documents |
| `$lookup` | Join another collection |
| `$facet` | Several sub-pipelines on the same input (counts plus a page of results) |
| `$bucket` | Histogram-style grouping |
| `$merge` / `$out` | Write results to a collection (materialized views) |

### Performance and limits

- Put `$match` and `$sort` first so they use indexes, and `$project` away unneeded fields early to reduce work.
- A stage that cannot use an index and holds a lot of data (large `$group`, `$sort`) can exceed the per-stage memory limit (100 MB by default); use `allowDiskUse: true` or restructure.
- Use `explain('executionStats')` on the aggregation to see which stages use an index.
- For heavy repeated analytics, precompute with `$merge` into a summary collection, or move reporting to a warehouse.
- Each document is limited to 16 MB, which matters after `$group` with `$push`.

### Follow-ups

- **"Aggregation or map-reduce?"** Aggregation; map-reduce is deprecated and slower.
- **"Do you need `$lookup` in a document database?"** Often you embed related data instead; `$lookup` is for the cases where you cannot, and it is not as cheap as a relational join on a sharded cluster.
- **"How does it behave on a sharded collection?"** Stages run per shard where possible and the router merges; including the shard key in `$match` targets fewer shards.

### References

- [MongoDB: Aggregation pipeline](https://www.mongodb.com/docs/manual/core/aggregation-pipeline/)
- [MongoDB: Aggregation pipeline optimization](https://www.mongodb.com/docs/manual/core/aggregation-pipeline-optimization/)
- [mingo: MongoDB query language for in-memory objects](https://github.com/kofrasa/mingo)

Appears in an interview write-up shared online (second-hand; source unverified). Run with the `mingo` emulator because a MongoDB server could not be installed in this environment; the pipelines use standard MongoDB syntax. The client and driver code is Node.js only, because it needs a live server and its driver; the SQL, shell and Lua parts are the same from any language.

## Redis fundamentals: data types and their use cases, expiry, persistence (RDB and AOF), atomic operations and why it is fast
<!--
id: redis-data-types-persistence
level: junior
tags: backend, redis, data structures, ttl, persistence, rdb, aof, transactions, lua, pub/sub, sorted set, rate limiting
minutes: 28
-->

> [!PROMPT]
> What is Redis, why is it fast, and which data types does it offer? Show which type you would pick for a cache, a session store, a counter, a leaderboard, a queue and a rate limiter. Explain key expiry, the two persistence options (RDB snapshots and the append-only file), what makes a command atomic, how transactions and Lua scripts differ, and what Redis is not good at.

> [!HINT]
> - What does single-threaded command execution give you, and what does it cost?
> - If Redis restarts, what do you lose with snapshots every five minutes versus an append-only file synced every second?
> - How would you atomically "increment a counter and set its expiry only the first time"?

> [!TLDR]
> Redis is an in-memory data structure server: values are not just strings but lists, hashes, sets, sorted sets, streams, bitmaps and more, each with commands that run atomically. It is fast because data lives in RAM, commands are simple and run on one thread (no locks, no context switches; I/O threads help in newer versions), and the protocol is minimal, so a node does on the order of 100,000 operations per second with sub-millisecond latency. Pick the type for the job: strings for cached blobs and counters (`INCR`), hashes for objects and sessions, lists for simple queues, sets for uniqueness and tags, sorted sets for leaderboards and time-ordered indexes, streams for durable logs with consumer groups, `SET key value NX PX ttl` for locks. Expiry is per key (`EXPIRE`, `SET ... PX`). Durability is optional: RDB snapshots are compact and fast to load but lose changes since the last snapshot; the AOF logs every write and with `appendfsync everysec` loses at most about one second. Use `MULTI/EXEC` to run commands as a batch without interleaving, but Lua scripts (or functions) when the logic depends on values read in the middle.

### Data types and what they are for

| Type | Typical commands | Use cases |
|---|---|---|
| String | `GET`, `SET`, `INCR`, `SET NX PX` | Cached JSON, counters, feature flags, locks |
| Hash | `HSET`, `HGET`, `HINCRBY`, `HGETALL` | Objects (user profile fields), sessions, per-item counters |
| List | `LPUSH`, `RPOP`, `BRPOP`, `LRANGE` | Simple queues, recent-items lists (`LTRIM` to cap) |
| Set | `SADD`, `SISMEMBER`, `SINTER` | Unique visitors, tags, "who liked this", mutual friends |
| Sorted set | `ZADD`, `ZRANGE`, `ZRANK`, `ZINCRBY`, `ZRANGEBYSCORE` | Leaderboards, priority queues, time-ordered feeds, sliding-window rate limits |
| Stream | `XADD`, `XREADGROUP`, `XACK` | Durable event log with consumer groups |
| Bitmap, HyperLogLog | `SETBIT`, `BITCOUNT`, `PFADD`, `PFCOUNT` | Daily active flags per user id, approximate unique counts in 12 KB |
| Geo | `GEOADD`, `GEOSEARCH` | Nearby search |
| Pub/sub | `PUBLISH`, `SUBSCRIBE` | Fire-and-forget broadcast (messages are not stored: a subscriber that is offline misses them) |

### Examples that cover the interview staples

```ts
import Redis from 'ioredis';

export async function examples(redis: Redis) {
  // Cache a value for 60 seconds.
  await redis.set('user:42', JSON.stringify({ name: 'Asha' }), 'EX', 60);

  // A counter that is safe under concurrency: INCR is atomic.
  const views = await redis.incr('views:article:7');

  // Session as a hash with a sliding expiry.
  await redis.hset('session:abc', { userId: '42', role: 'editor' });
  await redis.expire('session:abc', 1800);

  // Leaderboard: higher score first, rank of a player.
  await redis.zadd('lb', 120, 'alice', 90, 'bob', 150, 'carol');
  const top3 = await redis.zrevrange('lb', 0, 2, 'WITHSCORES');
  const rank = await redis.zrevrank('lb', 'bob');                    // 0-based from the top

  // A lock: only one caller gets OK; the TTL means a crash cannot hold it forever.
  const got = await redis.set('lock:job', 'worker-1', 'PX', 10_000, 'NX');
  return { views, top3, rank, got };
}

// Fixed-window rate limit: 100 requests per minute per user.
export async function allow(redis: Redis, userId: string): Promise<boolean> {
  const key = `rl:${userId}:${Math.floor(Date.now() / 60_000)}`;
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, 60);                          // careful: see the atomicity note below
  return n <= 100;
}
```

The rate limiter has a classic bug: if the process dies between `INCR` and `EXPIRE`, the key never expires. Fix it by doing both in one atomic step, as a Lua script:

```ts
const INCR_WITH_TTL = `
  local n = redis.call('INCR', KEYS[1])
  if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
  return n`;

export const countWithTtl = (redis: Redis, key: string, windowMs: number) =>
  redis.eval(INCR_WITH_TTL, 1, key, windowMs) as Promise<number>;
```

### Why Redis is fast, and what single-threaded means

Everything is in memory, the data structures are specialized (skip lists for sorted sets, compact encodings for small hashes), and commands are executed by one thread in a loop, so there is no locking and each command is atomic with respect to the others. I/O (reading sockets) can use extra threads in recent versions, but command execution is still serial. The consequence: one slow command (`KEYS *`, `SMEMBERS` on a huge set, a big Lua script, `FLUSHALL` on a big dataset) blocks every client. Use `SCAN` instead of `KEYS`, keep values small, and use pipelining (sending many commands without waiting for each reply) to reduce round trips.

### Expiry

`EXPIRE key seconds`, `SET key value EX seconds` or `PX milliseconds`, and `TTL` or `PTTL` to inspect. Redis removes expired keys lazily (when accessed) and with a background sampler, so memory for an expired key may be held briefly. `SET` on a key clears its TTL unless you pass `KEEPTTL`. Sessions typically refresh the TTL on activity (a sliding expiry).

### Persistence

| | RDB snapshot | AOF (append-only file) |
|---|---|---|
| How | Periodic point-in-time dump of the dataset (`save 3600 1 300 100 60 10000`), written by a forked child | Logs every write command; rewritten periodically to shrink |
| Data loss on crash | Everything since the last snapshot (minutes) | With `appendfsync everysec`, about one second; with `always`, almost none, at a throughput cost |
| Restart speed | Fast (load a compact file) | Slower (replay), mitigated by the RDB preamble in the rewritten file |
| Disk and CPU | Small files; fork can cause a latency spike on large datasets | Larger file; steady small writes |

A common production choice is both: AOF with `everysec` for durability, RDB for backups. For a pure cache you can disable persistence entirely. Replication (a replica follows a primary asynchronously) is about availability, not durability: asynchronous replication can lose the last writes on failover, `WAIT` can request acknowledgments from replicas, and Redis Sentinel or Redis Cluster automates failover and (for Cluster) sharding across 16,384 hash slots.

### Transactions, Lua and atomicity

A single command is atomic. `MULTI ... EXEC` queues commands and runs them back to back without other clients interleaving, but there is no rollback if one command fails at runtime, and you cannot branch on a value read inside the transaction. `WATCH key` adds optimistic locking: `EXEC` is aborted if the watched key changed. For read-modify-write logic that must be atomic (check a balance, then decrement; token bucket; compare-and-delete a lock) use a Lua script with `EVAL` (or a Redis Function): the whole script runs without interruption, which is why it is the tool for lock release and rate limiters. Keep scripts short, because they block the server.

### What Redis is not

It is not a replacement for a relational database: the data set must fit in memory (cost per GB is high), there are no joins or ad hoc queries (secondary indexes you maintain yourself, or the search module), and durability is weaker by default. It is the right tool for hot, small, structured data with simple access patterns: caches, sessions, counters, rate limits, leaderboards, queues of modest size, and ephemeral coordination. For a durable queue with replay at scale, use a log such as Kafka or Redis Streams with careful settings.

### Pitfalls

- `KEYS *`, big `SMEMBERS` or `HGETALL` in production; unbounded lists and sets that grow forever.
- Keys without TTLs in a cache, and no `maxmemory` policy, so memory fills until writes fail or the OS kills the process.
- `INCR` followed by a separate `EXPIRE` (not atomic), or releasing a lock with a plain `DEL` (you may delete someone else's lock).
- Treating pub/sub as a queue (no persistence, no acknowledgment).
- Hot keys that route all traffic to one shard in a cluster.
- Assuming a replica is a backup, or that `WAIT` makes Redis a strongly consistent store.

### Follow-ups

- **"Redis versus Memcached?"** Memcached is a simple multi-threaded string cache; Redis adds data structures, persistence, replication, scripting and pub/sub. For a pure, simple cache both work.
- **"How do you scale Redis?"** Read replicas for reads, Redis Cluster (or client-side consistent hashing) for sharding writes and memory, and a proxy or a smart client to route.
- **"How would you build a sliding-window rate limiter?"** A sorted set per user with timestamps as scores: remove entries older than the window (`ZREMRANGEBYSCORE`), count (`ZCARD`), and add the new request, all inside one Lua script.

### References

- [Redis documentation: Data types](https://redis.io/docs/latest/develop/data-types/)
- [Redis documentation: Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
- [Redis documentation: Transactions](https://redis.io/docs/latest/develop/interact/transactions/)

From a shared Backend handbook (the Redis pages). I ran every command above against a real Redis 7.0.15 server, using `redis-cli` and the `ioredis` client: the cache key and its TTL, the atomic counter under 500 concurrent increments (exactly 500), the session hash with its TTL, the leaderboard order and rank, the lock (second `SET NX` returns null), the fixed-window limiter (the 101st call in a window is refused) and the Lua version, which set the TTL on first use and kept counting without resetting it. I also checked that `SET` removes a TTL while `KEEPTTL` keeps it, and that an AOF-enabled server restarted with `appendfsync always` recovered the keys written before a `kill -9`, while one with persistence disabled came back empty. The client and driver code is Node.js only, because it needs a live server and its driver; the SQL, shell and Lua parts are the same from any language.

## SQL joins, GROUP BY versus HAVING, NULL traps and the logical order in which a query runs
<!--
id: sql-joins-group-by-having
level: junior
tags: databases, sql, joins, left join, anti join, group by, having, where, null, window functions, query order, postgresql
minutes: 28
-->

> [!PROMPT]
> Explain the SQL join types with a small example, the difference between `WHERE` and `HAVING`, what `GROUP BY` does, the logical order in which a query is evaluated, and the classic NULL traps (`= NULL`, `NOT IN` with NULLs, `COUNT(*)` versus `COUNT(col)`). Write the queries for "customers with no orders", "the second highest salary", "top order per customer" and "customers who spent more than 500".

> [!HINT]
> - Which rows does a `LEFT JOIN` keep that an `INNER JOIN` drops, and what do the columns of the missing side contain?
> - Can `WHERE` filter on `SUM(amount)`? Why not?
> - What does `x NOT IN (1, 2, NULL)` evaluate to for `x = 3`?

> [!TLDR]
> `INNER JOIN` keeps only rows that match on both sides; `LEFT JOIN` keeps every row of the left table and fills the right side's columns with NULL where there is no match (the basis of "find the ones without" queries: `LEFT JOIN ... WHERE right.id IS NULL`); `RIGHT` mirrors it, `FULL OUTER` keeps both sides' unmatched rows, and `CROSS JOIN` is every pairing. `WHERE` filters individual rows before grouping, `GROUP BY` collapses rows into groups, aggregates (`SUM`, `COUNT`, `AVG`) compute per group, and `HAVING` filters the groups after aggregation. The logical order of evaluation is `FROM` (and `JOIN`), `WHERE`, `GROUP BY`, `HAVING`, `SELECT` (including window functions and aliases), `DISTINCT`, `ORDER BY`, then `LIMIT`; this explains why you cannot use a `SELECT` alias in `WHERE`. NULL means "unknown": `x = NULL` is never true (use `IS NULL`), `NOT IN` with a NULL in the list returns no rows (use `NOT EXISTS`), `COUNT(*)` counts rows while `COUNT(col)` skips NULLs, and a `WHERE` condition on the right table of a `LEFT JOIN` silently turns it into an inner join.

### Sample data

```text
customers(id, name)          orders(id, customer_id, amount)        salaries(name, salary)
1 Asha                       1  1   300                              Ann 100, Bob 200, Cy 200, Di 300
2 Ben                        2  1   250                              (the second highest distinct value is 200)
3 Chen                       3  2   100
4 Dev                        4  2   100
                             5  NULL 80      (an order without a customer, to show NULL behaviour)
```

### Join types

```sql
-- INNER JOIN: customers who have at least one order (one row per matching order)
SELECT c.name, o.amount FROM customers c JOIN orders o ON o.customer_id = c.id;

-- LEFT JOIN: every customer, with NULL amount when there is no order
SELECT c.name, o.amount FROM customers c LEFT JOIN orders o ON o.customer_id = c.id;

-- FULL OUTER JOIN: all customers and all orders, matched where possible
SELECT c.name, o.id FROM customers c FULL OUTER JOIN orders o ON o.customer_id = c.id;

-- CROSS JOIN: every combination (4 customers x 5 orders = 20 rows); a join with no condition by accident does this
SELECT count(*) FROM customers CROSS JOIN orders;
```

Think of the join as a filter on a Cartesian product: the `ON` condition decides which pairs match, and the join type decides what to do with unmatched rows. A one-to-many join repeats the "one" side's columns (a customer with 3 orders appears 3 times), which is why summing a customer-level column after a join double counts.

### The "customers with no orders" family

```sql
-- Anti-join with LEFT JOIN ... IS NULL
SELECT c.name FROM customers c LEFT JOIN orders o ON o.customer_id = c.id WHERE o.id IS NULL;

-- The same with NOT EXISTS (usually the clearest and NULL-safe)
SELECT c.name FROM customers c WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id);

-- The trap: NOT IN returns NOTHING when the subquery contains a NULL (orders.customer_id has one)
SELECT c.name FROM customers c WHERE c.id NOT IN (SELECT customer_id FROM orders);
```

The third query returns zero rows. For `c.id = 3` the test `3 NOT IN (1, 2, NULL)` expands to `3 <> 1 AND 3 <> 2 AND 3 <> NULL`, and the last term is unknown, so the whole condition is unknown, not true. `NOT EXISTS` and `LEFT JOIN ... IS NULL` do not have this problem.

### GROUP BY, HAVING and the evaluation order

```sql
-- Total spent per customer, only customers who spent more than 500 in total
SELECT c.name, SUM(o.amount) AS total
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE o.amount > 0                      -- row filter, before grouping
GROUP BY c.name
HAVING SUM(o.amount) > 500              -- group filter, after aggregation
ORDER BY total DESC;                    -- can use the SELECT alias: ORDER BY runs after SELECT
```

Evaluation order, as the database reasons about it (the optimizer may reorder as long as the result is the same): `FROM` and `JOIN` build the row set; `WHERE` removes rows; `GROUP BY` forms groups; `HAVING` removes groups; `SELECT` computes expressions, aggregates and window functions; `DISTINCT` removes duplicates; `ORDER BY` sorts; `LIMIT` and `OFFSET` cut. Consequences: `WHERE total > 500` is an error (the aggregate does not exist yet), a `SELECT` alias cannot be used in `WHERE` or `HAVING` (in PostgreSQL), every non-aggregated column in `SELECT` must appear in `GROUP BY` (or be functionally dependent on it), and filtering early with `WHERE` is cheaper than grouping everything and filtering with `HAVING`.

### NULL behaviour

```sql
SELECT count(*) AS rows, count(customer_id) AS non_null, count(DISTINCT customer_id) AS distinct_customers FROM orders;
-- 5, 4, 2      count(*) counts rows; count(column) skips NULLs

SELECT 1 WHERE NULL = NULL;             -- no row: NULL = NULL is unknown, not true
SELECT 1 WHERE NULL IS NULL;            -- one row
SELECT coalesce(NULL, 0) + 5;           -- 5: replace NULL with a default
```

Aggregates other than `COUNT(*)` ignore NULLs (`AVG` of 100, 200, NULL is 150), `SUM` of an empty set is NULL, not 0 (use `COALESCE(SUM(x), 0)`), and `ORDER BY` places NULLs first or last depending on the database (`NULLS FIRST` and `NULLS LAST` make it explicit).

### Classic interview queries

```sql
-- Second highest distinct salary (NULL if there is none)
SELECT (SELECT DISTINCT salary FROM salaries ORDER BY salary DESC OFFSET 1 LIMIT 1) AS second_highest;

-- Top order per customer with a window function (ties broken by id)
SELECT customer_id, id, amount
FROM (SELECT customer_id, id, amount, row_number() OVER (PARTITION BY customer_id ORDER BY amount DESC, id) AS rn
      FROM orders WHERE customer_id IS NOT NULL) t
WHERE rn = 1;

-- Running total per customer
SELECT customer_id, id, amount, sum(amount) OVER (PARTITION BY customer_id ORDER BY id) AS running_total
FROM orders WHERE customer_id IS NOT NULL;

-- Customers with more than one order
SELECT customer_id FROM orders GROUP BY customer_id HAVING count(*) > 1;
```

`row_number()` gives each row a unique rank within its partition, `rank()` leaves gaps after ties and `dense_rank()` does not; use `dense_rank()` for "the Nth highest value" with ties. A window function keeps every row (unlike `GROUP BY`) and adds a computed column, and it runs after `WHERE` and `GROUP BY`, which is why you must wrap it in a subquery to filter on it.

### The LEFT JOIN plus WHERE trap

```sql
-- Intended: all customers, with their orders over 200 if any.
SELECT c.name, o.amount FROM customers c LEFT JOIN orders o ON o.customer_id = c.id WHERE o.amount > 200;       -- WRONG: drops customers without such orders
SELECT c.name, o.amount FROM customers c LEFT JOIN orders o ON o.customer_id = c.id AND o.amount > 200;        -- right: the condition is part of the join
```

After the `LEFT JOIN`, unmatched rows have NULL in `o.amount`, and `NULL > 200` is not true, so the `WHERE` removes them and the query behaves like an inner join. Put conditions on the optional side in the `ON` clause.

### Pitfalls

- `= NULL`, or `NOT IN` against a column or subquery that can be NULL.
- `SELECT *` with joins (duplicate column names, wasted data) and joins on non-indexed columns.
- Joining a one-to-many relation and then summing a parent-level column (double counting).
- Using `HAVING` for conditions that do not involve aggregates (slower than `WHERE`).
- `COUNT(*)` where `COUNT(DISTINCT x)` was meant after a join that multiplies rows.
- Relying on an implicit order: without `ORDER BY` the order of results is undefined.
- Selecting non-grouped columns (a bug in permissive databases, an error in standard SQL and PostgreSQL).

### Follow-ups

- **"JOIN or subquery?"** The optimizer often turns one into the other; prefer what reads clearly. `EXISTS` for "is there a match", a join when you need columns from both sides, a window function for per-group rankings.
- **"What is a self join?"** A table joined to itself with aliases: employees and their managers (`e.manager_id = m.id`), or comparing rows within one table.
- **"What is a CTE?"** A named subquery with `WITH`; it improves readability, and recursive CTEs walk hierarchies (an org chart, a category tree).

### References

- [PostgreSQL documentation: Joined tables](https://www.postgresql.org/docs/current/queries-table-expressions.html#QUERIES-FROM)
- [PostgreSQL documentation: Window functions](https://www.postgresql.org/docs/current/tutorial-window.html)
- [PostgreSQL documentation: Comparison functions and operators (NULL)](https://www.postgresql.org/docs/current/functions-comparison.html)

From a shared Backend handbook (the SQL pages). I created the tables above in a real PostgreSQL 16 server and ran every query: the inner, left, full and cross joins returned the expected row counts, the three "no orders" queries returned Chen and Dev for `LEFT JOIN ... IS NULL` and `NOT EXISTS` and zero rows for `NOT IN` (because of the NULL), the grouped query returned only Asha (total 550) for the 500 threshold, `COUNT` gave 5, 4 and 2, the second highest salary was 200, the window queries returned the expected top and running totals, and the `LEFT JOIN ... WHERE` version dropped the customers that the `ON` version kept.

## Database normalization: 1NF, 2NF, 3NF and BCNF with examples, anomalies, and when to denormalize
<!--
id: database-normalization-denormalization
level: junior
tags: databases, sql, normalization, 1nf, 2nf, 3nf, bcnf, denormalization, anomalies, schema design, functional dependency
minutes: 26
-->

> [!PROMPT]
> What is database normalization and what problems does it solve? Explain the first, second and third normal forms and BCNF with a worked example, show the update, insert and delete anomalies in an unnormalized table, decompose it, and explain when and how you would deliberately denormalize for performance.

> [!HINT]
> - What happens if a customer's address is stored on every order row and the customer moves?
> - Which column values determine which others (functional dependencies)?
> - What does a read-heavy report gain from storing a precomputed total, and what does it risk?

> [!TLDR]
> Normalization organizes tables so that each fact is stored once, which removes redundancy and the anomalies that come with it: an update anomaly (change one copy of a fact and forget the others), an insert anomaly (cannot record a fact without an unrelated one) and a delete anomaly (deleting a row loses an unrelated fact). 1NF: every column holds a single atomic value (no lists or repeating groups) and rows are uniquely identifiable. 2NF: 1NF and no non-key column depends on only part of a composite key. 3NF: 2NF and no non-key column depends on another non-key column (every non-key column depends on the key, the whole key and nothing but the key). BCNF is a stricter 3NF: every determinant is a candidate key. Normalize by finding the functional dependencies and splitting the table so each determinant becomes a key of its own table, joined back by foreign keys without losing information. Denormalization is a deliberate, measured step back (duplicated columns, precomputed aggregates, summary tables) that trades write complexity and the risk of inconsistency for faster reads, and it must be maintained with transactions, triggers, jobs or events.

### The problem table

A single table of orders, as a spreadsheet would hold them:

```text
order_items(order_id, product_id, customer_id, customer_name, customer_city, product_name, unit_price, qty)   key: (order_id, product_id)

1 | p1 | c1 | Asha | Pune   | Pen    | 10 | 2
1 | p2 | c1 | Asha | Pune   | Book   | 50 | 1
2 | p1 | c2 | Ben  | Delhi  | Pen    | 10 | 5
```

Anomalies:

- **Update anomaly:** Asha moves to Mumbai. Her city is stored on every one of her order rows; update some and not others and the table disagrees with itself. The same with the price of a pen.
- **Insert anomaly:** you cannot record a new product (or a customer who has not ordered yet) without inventing an order, because the key is `(order_id, product_id)`.
- **Delete anomaly:** delete order 2 (its only row) and you lose the fact that customer Ben lives in Delhi.

### Functional dependencies

A column set A determines B (`A -> B`) if each value of A corresponds to exactly one value of B. Here: `product_id -> product_name, unit_price`; `customer_id -> customer_name, customer_city`; `order_id -> customer_id`; and `(order_id, product_id) -> qty`. Normal forms are rules about these dependencies.

### 1NF, 2NF, 3NF

- **1NF:** each cell holds one atomic value and there are no repeating groups. A column `phones = "123, 456"` or columns `phone1, phone2, phone3` violate it; the fix is a child table `customer_phones(customer_id, phone)`. (JSON or array columns that you query as a whole are a pragmatic exception, with a cost: no foreign keys inside, harder constraints.)
- **2NF:** in 1NF, and every non-key column depends on the whole of a composite key. `product_name` depends only on `product_id`, which is part of the key `(order_id, product_id)`: a partial dependency. Move product facts to `products(product_id, product_name, unit_price)`.
- **3NF:** in 2NF, and no non-key column depends on another non-key column (a transitive dependency). `customer_name` and `customer_city` depend on `customer_id`, which depends on `order_id`: move them to `customers(customer_id, name, city)`, and keep `orders(order_id, customer_id)`.

The result:

```sql
CREATE TABLE customers   (customer_id text PRIMARY KEY, name text NOT NULL, city text NOT NULL);
CREATE TABLE products    (product_id  text PRIMARY KEY, name text NOT NULL, unit_price int NOT NULL);
CREATE TABLE orders      (order_id    int  PRIMARY KEY, customer_id text NOT NULL REFERENCES customers);
CREATE TABLE order_items (order_id int REFERENCES orders, product_id text REFERENCES products, qty int NOT NULL CHECK (qty > 0),
                          PRIMARY KEY (order_id, product_id));
```

Each fact now lives in one place: moving Asha to Mumbai is one `UPDATE customers`, a product can exist before any order, and deleting an order keeps the customer. A join reconstructs the original wide table, so the decomposition is lossless (no information lost and no spurious rows invented) because the tables are joined on keys.

One subtlety: the unit price on an order item must be the price **at the time of the order**, not the current catalog price, or old invoices change when prices change. That is a legitimate copy: `order_items.unit_price_at_order` records history and is not a redundancy anomaly (it is a different fact). Distinguish duplicated facts from historical snapshots.

### BCNF

BCNF requires that for every dependency `X -> Y`, X is a candidate key. 3NF allows an exception when Y is part of a candidate key. Example: `enrollment(student, course, teacher)` where each teacher teaches only one course (`teacher -> course`) and a student has one teacher per course (`(student, course) -> teacher`). The key candidates are `(student, course)` and `(student, teacher)`; the dependency `teacher -> course` has a determinant (`teacher`) that is not a key, so the table is 3NF (course is part of a candidate key) but not BCNF. It stores "Ms. Rao teaches Math" once per student. Decompose into `teacher_course(teacher PRIMARY KEY, course)` and `student_teacher(student, teacher)`. Beyond BCNF there are 4NF (multi-valued dependencies) and 5NF (join dependencies), rarely needed in practice; 3NF or BCNF is the usual target.

### Denormalization

Normalized schemas need joins, and joins cost time at scale. Deliberate denormalization duplicates or precomputes data so reads are cheaper:

- **Duplicate a column** into the table that is read together (store `customer_name` on `orders` for a list page).
- **Precompute aggregates:** `orders.total_amount`, `posts.like_count`, a daily summary table, a materialized view.
- **Merge tables or embed documents** for one-to-few relations that are always read together.
- **Keep a read model** (CQRS) in a search index or cache built from the normalized source of truth.

The cost is write complexity and risk of inconsistency: every copy must be updated whenever the source changes. Keep them correct with the same transaction (update both tables together), a trigger, a generated column, a materialized view refreshed on a schedule, or an event consumer; and run a reconciliation job that recomputes the derived values and reports drift. Rules of thumb: normalize first; denormalize only after measuring a real read bottleneck that indexes, caching and query fixes do not solve; keep one table as the source of truth for each fact; and write down which columns are derived and how they stay in sync.

```sql
-- A derived counter kept consistent inside the same transaction as the change that affects it.
BEGIN;
INSERT INTO order_items (order_id, product_id, qty) VALUES (3, 'p2', 1);
UPDATE orders SET item_count = item_count + 1 WHERE order_id = 3;
COMMIT;
```

### Pitfalls

- Storing comma-separated lists in a column and then searching them with `LIKE`.
- A "god table" with dozens of nullable columns for unrelated things.
- Using a natural key that can change (an email as the primary key referenced everywhere); prefer a stable surrogate key plus a unique constraint on the natural one.
- Normalizing to the point that a common query needs eight joins, when a measured denormalization would do.
- Denormalizing without a plan to keep copies in sync, or duplicating a mutable fact in many rows.
- Treating NoSQL as a license to skip modeling; the access patterns still decide the structure.

### Follow-ups

- **"Are NULLs a normalization issue?"** A column that is NULL for most rows often signals a separate entity or subtype that belongs in its own table.
- **"Star schema versus 3NF?"** Analytical warehouses intentionally denormalize into fact and dimension tables for fast aggregation; transactional systems stay normalized.
- **"How does this relate to constraints?"** Primary, foreign and unique keys encode the dependencies in the schema, so the database enforces them for you.

### References

- [Wikipedia: Database normalization](https://en.wikipedia.org/wiki/Database_normalization)
- [PostgreSQL documentation: Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html)

From a shared Backend handbook (the database design and normalization pages). I created the wide table, the normalized tables and the BCNF decomposition in a real PostgreSQL 16 server and ran them: the update anomaly showed two cities for one customer after a partial update, the insert anomaly was a failed insert (a null key column), the normalized schema rejected an order for a missing customer and a non-positive quantity, the join of the normalized tables reproduced exactly the original rows (the decomposition is lossless), in the `enrollment` example the fact "Rao teaches Math" was stored three times (once per student) and the BCNF decomposition reproduced the original enrollments exactly with a join, and a derived `item_count` stayed equal to the real count when updated in the same transaction as the insert.

## ACID transactions and isolation levels: dirty reads, non-repeatable reads, phantoms, lost updates and write skew (shown on PostgreSQL)
<!--
id: database-acid-transactions-isolation
level: senior
tags: databases, sql, transactions, acid, isolation levels, postgresql, lost update, write skew, serializable, select for update, deadlock
minutes: 38
-->

> [!PROMPT]
> Explain ACID and what a transaction guarantees. List the standard isolation levels and the anomalies each prevents (dirty read, non-repeatable read, phantom read), then show on a real database a lost update, a write skew and how to fix them with atomic updates, `SELECT ... FOR UPDATE`, `SERIALIZABLE` with retries, and constraints. What is a deadlock and how do you avoid it?

> [!HINT]
> - What does a transaction promise if the process crashes halfway?
> - Two transactions each read a balance of 100 and write back 100 minus 10. What is the final balance?
> - Two doctors each check that at least one other doctor is on call, then both go off call. Which isolation level stops that?

> [!TLDR]
> ACID: Atomicity (all statements of a transaction take effect or none do), Consistency (a transaction moves the database from one valid state to another, as defined by constraints), Isolation (concurrent transactions do not see each other's half-finished work, to a degree set by the isolation level) and Durability (a committed change survives a crash, through the write-ahead log). The SQL isolation levels prevent progressively more anomalies: Read Uncommitted allows dirty reads (PostgreSQL treats it as Read Committed); Read Committed (the PostgreSQL default) sees only committed data, but each statement gets a fresh snapshot, so a repeated read can change (non-repeatable read); Repeatable Read gives one snapshot per transaction (in PostgreSQL this also prevents phantoms, but still allows write skew); Serializable behaves as if transactions ran one at a time, and PostgreSQL enforces it by aborting some transactions with error `40001`, so you must retry. Fix a lost update with an atomic `UPDATE balance = balance - 10`, a row lock (`SELECT ... FOR UPDATE`) or optimistic version checking; fix write skew with Serializable plus retry, a lock on a shared row, or a constraint that makes the invariant explicit. Avoid deadlocks by acquiring locks in a consistent order and keeping transactions short; the database detects deadlocks and aborts one transaction (`40P01`).

### ACID in one paragraph each

- **Atomicity:** a transfer that debits one account and credits another either does both or neither; on an error or a crash the database rolls back the first update.
- **Consistency:** constraints (primary and foreign keys, `CHECK`, `UNIQUE`, `NOT NULL`) hold at commit; the application is responsible for the invariants the database cannot express.
- **Isolation:** the hardest and the most misunderstood property; it is a spectrum of guarantees, below.
- **Durability:** before reporting a commit, the database flushes the transaction's log record (the write-ahead log) to disk, so that after a crash it can replay committed work. Replication and `synchronous_commit` extend this to other machines.

### Isolation levels and anomalies

| Level | Dirty read | Non-repeatable read | Phantom read | Lost update | Write skew |
|---|---|---|---|---|---|
| Read Uncommitted | possible (PostgreSQL: not possible) | possible | possible | possible | possible |
| Read Committed (PostgreSQL default) | prevented | possible | possible | possible (read then write) | possible |
| Repeatable Read (snapshot) | prevented | prevented | prevented in PostgreSQL | detected: the second writer fails with `40001` | possible |
| Serializable | prevented | prevented | prevented | prevented | prevented |

The anomalies: a **dirty read** sees another transaction's uncommitted data; a **non-repeatable read** reads the same row twice and gets different values because someone committed in between; a **phantom** re-runs a query and finds new rows matching the condition; a **lost update** is two read-modify-write cycles where one overwrites the other; **write skew** is two transactions reading overlapping data and writing different rows, each valid alone and invalid together. Different databases implement the levels differently (MySQL InnoDB's default is Repeatable Read with next-key locks; Oracle has no Read Uncommitted), so always check the vendor's documentation.

### Running the anomalies on PostgreSQL

The helper below runs two interleaved transactions on two connections so that the interleaving is deterministic.

```ts
import { Client } from 'pg';

export const connect = async (port = 5499) => { const c = new Client({ host: '/tmp', port, user: 'postgres', database: 'postgres' }); await c.connect(); return c; };

// Non-repeatable read under READ COMMITTED: the second SELECT sees a value committed in between.
export async function nonRepeatableRead(a: Client, b: Client, level: 'READ COMMITTED' | 'REPEATABLE READ') {
  await a.query('DROP TABLE IF EXISTS acct; CREATE TABLE acct (id int PRIMARY KEY, balance int NOT NULL); INSERT INTO acct VALUES (1, 100)');
  await a.query(`BEGIN ISOLATION LEVEL ${level}`);
  const first = (await a.query('SELECT balance FROM acct WHERE id = 1')).rows[0].balance;
  await b.query('UPDATE acct SET balance = 50 WHERE id = 1');                   // autocommit: committed immediately
  const second = (await a.query('SELECT balance FROM acct WHERE id = 1')).rows[0].balance;
  await a.query('COMMIT');
  return { first, second };                                                       // READ COMMITTED: 100 then 50. REPEATABLE READ: 100 then 100.
}

// Lost update: both read 100, both write 90, and one withdrawal vanishes.
export async function lostUpdate(a: Client, b: Client, mode: 'read-modify-write' | 'atomic' | 'for-update') {
  await a.query('DROP TABLE IF EXISTS acct; CREATE TABLE acct (id int PRIMARY KEY, balance int NOT NULL); INSERT INTO acct VALUES (1, 100)');
  await a.query('BEGIN'); await b.query('BEGIN');
  if (mode === 'atomic') {
    await a.query('UPDATE acct SET balance = balance - 10 WHERE id = 1');          // the database applies the arithmetic to the current value
    const pendingB = b.query('UPDATE acct SET balance = balance - 10 WHERE id = 1');   // waits for A's row lock
    await a.query('COMMIT'); await pendingB; await b.query('COMMIT');
  } else if (mode === 'for-update') {
    const ra = (await a.query('SELECT balance FROM acct WHERE id = 1 FOR UPDATE')).rows[0].balance;   // takes the row lock
    const pendingB = b.query('SELECT balance FROM acct WHERE id = 1 FOR UPDATE');  // B waits here until A commits, then reads the new value
    await a.query('UPDATE acct SET balance = $1 WHERE id = 1', [ra - 10]); await a.query('COMMIT');
    const rb = (await pendingB).rows[0].balance; await b.query('UPDATE acct SET balance = $1 WHERE id = 1', [rb - 10]); await b.query('COMMIT');
  } else {
    const ra = (await a.query('SELECT balance FROM acct WHERE id = 1')).rows[0].balance;   // both read 100
    const rb = (await b.query('SELECT balance FROM acct WHERE id = 1')).rows[0].balance;
    await a.query('UPDATE acct SET balance = $1 WHERE id = 1', [ra - 10]); await a.query('COMMIT');
    await b.query('UPDATE acct SET balance = $1 WHERE id = 1', [rb - 10]); await b.query('COMMIT');   // overwrites A's result with 90
  }
  return (await a.query('SELECT balance FROM acct WHERE id = 1')).rows[0].balance as number;   // correct answer: 80
}
```

The read-modify-write version ends at 90 instead of 80: the application computed `balance - 10` from a stale read. The atomic `UPDATE` pushes the arithmetic into the database, which locks the row, re-evaluates against the latest committed value, and gives 80. The `FOR UPDATE` version serializes the two read-modify-write sequences with a row lock. A third option is optimistic concurrency: `UPDATE ... SET balance = $1, version = version + 1 WHERE id = 1 AND version = $2` and retry if zero rows were updated (this is what an HTTP `If-Match` maps to). Under `REPEATABLE READ`, PostgreSQL itself aborts the second writer with `could not serialize access due to concurrent update` (`40001`), and the application retries.

### Write skew

```ts
// Rule: at least one doctor must stay on call. Two doctors try to go off call at the same time.
export async function writeSkew(a: Client, b: Client, level: 'REPEATABLE READ' | 'SERIALIZABLE'): Promise<{ onCall: number; failures: string[] }> {
  await a.query("DROP TABLE IF EXISTS doctors; CREATE TABLE doctors (name text PRIMARY KEY, on_call boolean NOT NULL); INSERT INTO doctors VALUES ('alice', true), ('bob', true)");
  const failures: string[] = [];
  const goOffCall = async (c: Client, name: string) => {
    const n = (await c.query('SELECT count(*)::int AS n FROM doctors WHERE on_call')).rows[0].n;   // both see 2
    if (n >= 2) await c.query('UPDATE doctors SET on_call = false WHERE name = $1', [name]);       // each updates a different row: no row conflict
  };
  await a.query(`BEGIN ISOLATION LEVEL ${level}`); await b.query(`BEGIN ISOLATION LEVEL ${level}`);
  await goOffCall(a, 'alice'); await goOffCall(b, 'bob');
  for (const c of [a, b]) { try { await c.query('COMMIT'); } catch (e) { failures.push((e as { code?: string }).code ?? 'error'); } }
  return { onCall: (await a.query('SELECT count(*)::int AS n FROM doctors WHERE on_call')).rows[0].n, failures };
}
```

Both transactions read the same snapshot (two doctors on call) and update different rows, so a snapshot-isolation database finds no write-write conflict and commits both: zero doctors on call. Under `SERIALIZABLE`, PostgreSQL's serializable snapshot isolation tracks the read-write dependencies and aborts one transaction with `40001` at commit; the application must catch that error and run the whole transaction again, where it now sees only one doctor on call and refuses. Alternatives that avoid the high isolation level: lock the rows being read (`SELECT ... FOR UPDATE` on the doctors), lock a single row that represents the invariant (an `on_call_count` row), or add a constraint or trigger that enforces the rule where the database can see it.

### Deadlocks

Transaction 1 locks row A, then wants B; transaction 2 locks row B, then wants A: each waits for the other forever. The database detects the cycle after a short timeout (`deadlock_timeout`, one second by default) and aborts one transaction with `40P01`. Avoid them by always locking rows in the same order (sort ids before updating many rows), keeping transactions short, not holding a transaction open across user interaction or network calls, and retrying a transaction that was chosen as the victim.

### Practical guidance

- Keep transactions short and do no slow work (HTTP calls, user prompts) inside them.
- Use the database's atomic operations (`UPDATE x = x - 1`, `INSERT ... ON CONFLICT`, `UNIQUE` constraints) rather than read, compute, write in the application.
- Use the weakest isolation level whose anomalies you have thought through; use Serializable for complex invariants and be ready to retry. Every transaction at that level needs a retry loop for `40001` and `40P01`.
- Locks have a cost: `FOR UPDATE` reduces concurrency on hot rows; for counters under heavy contention consider sharded counters or a queue.
- Across several databases or services there is no single transaction: see sagas and the outbox.

### Pitfalls

- Assuming "transaction" means "serializable".
- Read, compute, write in the application without a lock or version check.
- Checking a condition and acting on it in separate statements (check-then-act), the source of write skew and double booking: use a unique constraint or an exclusion constraint where possible.
- No retry logic around serialization failures and deadlocks.
- Long-running transactions that hold locks and block vacuum.
- Catching an error inside a PostgreSQL transaction and continuing: after an error the transaction is aborted until `ROLLBACK` (or a savepoint).

### Follow-ups

- **"What is MVCC?"** Multi-version concurrency control: writers create new row versions and readers see a consistent snapshot, so readers do not block writers; old versions are cleaned up by vacuum. This is how PostgreSQL and InnoDB implement most isolation levels.
- **"Pessimistic or optimistic locking?"** Pessimistic (`FOR UPDATE`) when conflicts are frequent and the cost of retries is high; optimistic (version column) when conflicts are rare, and it works across requests (an HTTP `ETag` flow).
- **"How do you prevent double booking?"** An exclusion or unique constraint on the resource and time slot, or `SELECT ... FOR UPDATE` on the resource row, or `SERIALIZABLE` with retry.

### References

- [PostgreSQL documentation: Transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL documentation: Explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)
- [PostgreSQL wiki: Serializable Snapshot Isolation](https://wiki.postgresql.org/wiki/SSI)
- [Jepsen: Consistency models](https://jepsen.io/consistency)

From a shared Backend handbook (the SQL and transaction pages). I ran every function above against a real PostgreSQL 16 server with two client connections: the non-repeatable read printed `100 then 50` under `READ COMMITTED` and `100 then 100` under `REPEATABLE READ`; the lost update ended at 90 with read-modify-write and at 80 with the atomic `UPDATE` and with `FOR UPDATE`; a repeatable-read lost update raised `40001` for the second writer; write skew left zero doctors on call under `REPEATABLE READ` (both commits succeeded) and one doctor under `SERIALIZABLE`, where exactly one commit failed with `40001`, and re-running the failed transaction then correctly refused; and a deliberately opposite-order lock sequence produced `40P01` for one of the two transactions while the other committed. The client and driver code is Node.js only, because it needs a live server and its driver; the SQL, shell and Lua parts are the same from any language.

## A slow SQL query: how to diagnose it with EXPLAIN ANALYZE and fix the usual causes (missing index, function on a column, leading wildcard, deep OFFSET, N+1)
<!--
id: slow-query-diagnosis-explain
level: senior
tags: databases, sql, postgresql, performance, explain analyze, indexes, sargable, pagination, n+1, query optimization
minutes: 30
-->

> [!PROMPT]
> An endpoint got slow because one SQL query takes seconds. Walk through how you find the query, read its execution plan, and fix it. Cover the common causes: a missing index, a function or cast on the indexed column, a leading wildcard in `LIKE`, deep `OFFSET` pagination, an N+1 pattern in the application, and low-selectivity filters. Show plans and measurements from a real database.

> [!HINT]
> - What is the difference between `EXPLAIN` and `EXPLAIN ANALYZE`?
> - Why can the database not use an index on `email` for `WHERE lower(email) = ...`?
> - What does the database do to answer `OFFSET 900000 LIMIT 20`?

> [!TLDR]
> Start with evidence, not guesses: find the slowest queries (the slow query log, `pg_stat_statements`, APM traces), then run `EXPLAIN (ANALYZE, BUFFERS)` on the real statement with realistic data and read the plan from the innermost node outward. Look for a sequential scan on a big table where you expected an index, a large gap between estimated and actual row counts (stale statistics: run `ANALYZE`), sorts or hashes spilling to disk, and nodes that dominate the time. The usual fixes: add the missing index (composite, in the order equality columns then range or sort); make predicates sargable (search-argument-able) by not wrapping the indexed column in a function or cast (compare the column to a transformed constant, use a range instead of `::date`, or create an expression index for `lower(email)`); avoid leading wildcards (`LIKE '%x'`) or use a trigram or full-text index; replace deep `OFFSET` with keyset pagination (`WHERE id > last_seen`); remove N+1 patterns by fetching in one query with a join or `= ANY(...)`; select only the columns you need; and remember that an index does not help a filter that matches a large fraction of the table. Verify each change by comparing plans and timings, and weigh the write cost of every index you add.

### The workflow

1. **Find the query.** Use the slow query log (`log_min_duration_statement`), the `pg_stat_statements` extension (total time, calls, mean time per statement), or APM traces that show which statement a request spends its time in. Rank by total time (mean times calls): a fast query run a million times can matter more than one slow report.
2. **Reproduce with realistic data.** Plans change with table size and statistics; a query that is fast on 1,000 development rows can be slow on 100 million.
3. **Read the plan.** `EXPLAIN` shows the plan the optimizer chose without running it; `EXPLAIN ANALYZE` runs the query and adds actual times and row counts (it executes the statement: wrap writes in a transaction you roll back); `BUFFERS` shows pages read from cache and disk.
4. **Change one thing, measure again,** and check that the change helps typical parameter values and not only the one you tested.

### Reading a plan

Read from the innermost (most indented) node outward. Each node shows an estimated cost and row count and, with `ANALYZE`, the actual time and rows. What to look for:

- **`Seq Scan` on a large table** with a selective filter: probably a missing index or an expression that cannot use one. (A sequential scan is correct when you really read most of the table.)
- **Estimated rows far from actual rows:** the optimizer picked a plan from wrong statistics; `ANALYZE`, increase the statistics target for skewed columns, or create extended statistics for correlated columns.
- **`Sort` or `Hash` with `Disk` in the details:** it exceeded `work_mem` and spilled to disk.
- **`Nested Loop` with a large outer side and a slow inner:** often fixed by an index on the join column.
- **`Rows Removed by Filter` very large:** the database read many rows to discard them, so the filter should be supported by an index.
- **Loops:** time and rows are per loop; multiply by `loops` to get the total.

### What I measured

The table `users` had 1,000,000 rows (a primary key `id`, `email`, `created_at`, `status`) and `orders` had 2,000,000 rows, on PostgreSQL 16, on a small machine; absolute times will differ on yours, but the shapes do not.

| Query | Plan | Time |
|---|---|---|
| `WHERE email = 'User777777@Example.com'`, no index | Parallel Seq Scan | about 60 ms |
| The same, after `CREATE INDEX ON users (email)` | Index Scan | about 0.04 ms |
| `WHERE lower(email) = 'user777777@example.com'` with that index | Seq Scan (the index is on `email`, not on `lower(email)`) | about 170 ms |
| The same, after `CREATE INDEX ON users (lower(email))` | Index Scan | about 0.05 ms |
| `WHERE created_at::date = X` (cast on the column) | Seq Scan | about 130 ms |
| `WHERE created_at >= X AND created_at < X + 1` | Index Only Scan | about 24 ms |
| `WHERE email LIKE '%777777%'` | Seq Scan, no B-tree can serve it | about 55 ms |
| `WHERE email LIKE 'User7777%'` with the default index | Seq Scan (in a database whose collation is not `C`, the B-tree does not order by raw bytes, so it cannot serve a prefix match) | about 45 ms |
| The same, with `CREATE INDEX ON users (email text_pattern_ops)` | Index Scan | about 0.1 ms |
| `ORDER BY id OFFSET 900000 LIMIT 20` | Index Scan that walks 900,020 entries | about 150 ms |
| `WHERE id > 900000 ORDER BY id LIMIT 20` | Index Scan that starts at the key | about 0.04 ms |
| 100 queries `WHERE user_id = $1` from the application | 100 round trips | about 18 ms client-side |
| One query `WHERE user_id = ANY($1)` with the same 100 ids | One Bitmap scan | about 1.5 ms client-side |

### The usual causes and fixes

**1. A missing index.** A filter or join column without an index forces a scan of every row. Add a B-tree index on the column; for several predicates use a composite index with equality columns first, then the range or sort column (see the database indexing question). The cost: every index slows inserts, updates and deletes and uses memory and disk, so add indexes that serve real queries.

**2. A function or cast on the indexed column (non-sargable predicates).** `lower(email) = 'x'`, `created_at::date = X`, `amount + 1 > 10`, `substr(code, 1, 3) = 'ABC'` and `col::text = '5'` all compute a value for every row, so the index on the raw column is useless. Fixes: transform the constant, not the column (`created_at >= X AND created_at < X + 1`); store the data normalized (always lower-case emails with a `citext` column); or create an **expression index** that matches the expression exactly (`CREATE INDEX ON users (lower(email))`). Type mismatches have the same effect when the database must cast the column (comparing a `varchar` column with a `bigint` parameter in some databases, or a timestamp column with a string).

**3. `LIKE` patterns.** A prefix pattern (`'abc%'`) can use a B-tree, but in PostgreSQL only if the index uses `text_pattern_ops` (or the column uses the `C` collation); a leading wildcard (`'%abc'`, `'%abc%'`) cannot use a B-tree at all. For substring search use a trigram index (`pg_trgm` with a GIN or GiST index) or a full-text search index, or a dedicated search engine.

**4. Deep `OFFSET`.** `OFFSET n` reads and discards `n` rows on every request, so page 45,000 costs 45,000 times page 1 and the time grows linearly. Keyset pagination remembers the last key (`WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT 20`) and seeks directly, taking constant time with a matching index. The price is no random jump to page N (see the REST API design question).

**5. N+1 queries.** Loading 100 orders and then running one query per order for its customer is 101 round trips; each is fast, but the latency adds up (and loads the connection pool). Replace it with a join, or fetch the related rows in one query with `WHERE id = ANY($1)` (or `IN (...)`) and match them up in the application; ORMs offer eager loading (`include`, `joinedload`, `select_related`) for this. In the measurement above, 100 round trips cost about 12 times as much as one `ANY` query, and across a network with 1 ms latency it would be far worse.

**6. Low selectivity.** An index helps when a filter keeps a small fraction of the table. `status = 'inactive'` matches 20 percent of the rows, so the optimizer reads the table sequentially, and that is the right choice; a plain index on `status` would not help. Use a partial index for the small slice you query often (`CREATE INDEX ON orders (created_at) WHERE status = 'pending'`) or a composite index that adds a selective column.

**7. Fetching too much.** `SELECT *` reads and ships every column (including big text and JSON fields); select only what you need, which also lets the database use an index-only scan (the `Index Only Scan` above, when the index covers all columns the query needs and the visibility map is current). Add `LIMIT` to queries that feed lists, and avoid `COUNT(*)` on huge tables on every request (cache it, or keep an approximate count).

### Beyond the query

If the query is already good: check connection pool saturation, lock waits (`pg_stat_activity`, `pg_locks`), bloat and autovacuum health, missing or stale statistics, parameter settings (`work_mem`, `shared_buffers`), and whether a cache, a materialized view, a read replica or a precomputed summary table is the right answer for an expensive aggregate that many users read.

### Pitfalls

- Optimizing without measuring, or measuring on tiny data.
- Adding an index for every slow query, so writes slow down and the optimizer has too many choices.
- Trusting `EXPLAIN` without `ANALYZE` (estimates can be wrong), or running `EXPLAIN ANALYZE` of an `UPDATE` or `DELETE` on production without a rollback.
- Forcing the planner with hints or by disabling scan types in production instead of fixing statistics or the query.
- Forgetting that the plan can change with parameter values (a value that matches 80 percent of rows needs a scan, one that matches ten rows needs the index).
- Using `OFFSET` for deep pagination and `LIKE '%x%'` for search on large tables.

### Follow-ups

- **"How does the optimizer choose between plans?"** It estimates the cost of candidate plans from table statistics (row counts, value distributions, correlations) and picks the cheapest; bad statistics produce bad plans.
- **"When is a sequential scan better than an index?"** When the query needs a large fraction of the table or the table is small: reading pages in order is cheaper than many random lookups.
- **"What is a covering index?"** An index that contains every column the query needs, so the table itself need not be read (`INCLUDE (...)` adds non-key columns).

### References

- [PostgreSQL documentation: Using EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html)
- [PostgreSQL documentation: Operator classes (text_pattern_ops)](https://www.postgresql.org/docs/current/indexes-opclass.html)
- [PostgreSQL documentation: pg_stat_statements](https://www.postgresql.org/docs/current/pgstatstatements.html)
- [Use The Index, Luke](https://use-the-index-luke.com/)

From a shared Backend handbook (the SQL optimization and query performance pages). I built the two tables above on a real PostgreSQL 16 server (1,000,000 users, 2,000,000 orders), created each index, and ran `EXPLAIN (ANALYZE, FORMAT JSON)` for every row of the measurement table: the test asserts the plan node types (a sequential scan before an index, a sequential scan for `lower(email)` until the expression index exists, an index scan after, a sequential scan for the default-collation prefix `LIKE` and an index scan with `text_pattern_ops`, the cast versus the range predicate, and the leading wildcard) and that the deep `OFFSET` query is at least 50 times slower than the keyset query and the 100 round trips at least 3 times slower than the `ANY` query. The times in the table are from one run on a small shared machine and will vary.

## Database replication: leader and follower, synchronous versus asynchronous, replication lag, read-your-writes and failover
<!--
id: database-replication-lag-failover
level: senior
tags: databases, replication, postgresql, read replicas, replication lag, failover, split brain, synchronous replication, read your writes, high availability
minutes: 32
-->

> [!PROMPT]
> Explain database replication: why you replicate, how single-leader (primary and replicas) replication works, the difference between synchronous and asynchronous replication, what replication lag is and the user-visible problems it causes (reading your own writes, going back in time), how failover works and what can go wrong (lost writes, split brain), and when multi-leader or leaderless replication is used. Show it on a real database.

> [!HINT]
> - If the primary acknowledges a commit before any replica has it, what happens when the primary dies a moment later?
> - A user posts a comment and refreshes the page, which is served by a replica. What do they see?
> - After a failover, the old primary comes back thinking it is still the primary. What is the danger?

> [!TLDR]
> Replication keeps copies of the data on several machines for availability (survive a node failure), read scaling (serve reads from replicas) and locality (a copy near users). In single-leader replication all writes go to the leader, which streams its change log (the write-ahead log in PostgreSQL, the binlog in MySQL) to followers that replay it. Synchronous replication makes the leader wait for a follower to confirm before acknowledging the commit (no lost commits if the leader dies, higher latency, and a stalled follower can block writes); asynchronous replication acknowledges immediately (fast, but the last commits can be lost on failover) and is the common default. Because replicas apply changes after the leader, reads from a replica can be stale (replication lag), which causes anomalies: not seeing your own write, seeing data go backward between two reads from different replicas, and seeing effects before causes. Fix them with read-your-writes routing (read from the leader after a write, or wait for the replica to reach the write's log position), sticky replica per session (monotonic reads) and by asking whether the read needs to be fresh at all. Failover (promote a replica to leader when the leader fails) needs reliable failure detection, an election, reconfiguring clients, and fencing the old leader, or two nodes accept writes (split brain) and data diverges.

### Why replicate

- **Availability:** if the primary dies, a replica takes over (with a short interruption).
- **Read scalability:** most applications are read-heavy, so replicas serve reads while one leader handles writes (this does not scale writes; sharding does).
- **Latency and locality:** replicas in other regions serve nearby readers.
- **Backups and analytics:** run heavy queries and backups on a replica without loading the primary.
- **Disaster recovery:** a replica in another region survives the loss of a datacenter.

### Single-leader replication

All writes go to the leader, which records them in a replication log; each follower connects, receives the log and applies it in the same order, so followers converge to the leader's state. Clients may read from any node, but only the leader accepts writes. Variants of the log: **physical** (byte-level changes to pages, as in PostgreSQL streaming replication: exact copy, same major version), **logical** (row-level changes decoded from the log: can replicate to different versions, a subset of tables or other systems, and feeds change data capture) and **statement-based** (replay the SQL, fragile with non-deterministic functions, mostly historical).

### Synchronous and asynchronous

| | Asynchronous | Synchronous (one or more followers) |
|---|---|---|
| Commit acknowledged when | The leader has written it | A follower has also received or flushed it |
| Write latency | Low | Higher by a network round trip (more across regions) |
| If the leader fails right after a commit | The change may be lost | The change exists on the synchronous follower |
| If a follower is slow or down | No effect on writes | Writes stall unless another follower can take over the role |
| Typical use | Read replicas, cross-region copies | A nearby standby for zero data loss; "semi-synchronous" (at least one of several) |

PostgreSQL controls this with `synchronous_commit` and `synchronous_standby_names`; semi-synchronous replication (wait for one follower out of several) is a common compromise. The bottom line: you choose between losing the last few commits on a crash (asynchronous) and paying latency and availability risk (synchronous), which is the replication form of the consistency versus latency trade-off.

### Replication lag and its anomalies

Followers apply changes some time after the leader (milliseconds normally, minutes or more under heavy write load, a long query that conflicts with replay, or a network problem). Reading from a lagging follower causes:

1. **Not reading your own writes:** a user submits a form (written on the leader), the next page is read from a replica that does not have it yet, and the data seems lost.
2. **Non-monotonic reads:** two consecutive reads go to different replicas; the second is more stale, so the user sees data appear and then vanish.
3. **Violated causality:** a reply is visible before the question it answers, when the two writes are replicated through different paths (a concern mostly for partitioned or multi-leader systems).

### Showing it on PostgreSQL

The following code runs against a primary and a streaming replica (a physical standby set up with `pg_basebackup -R`). Pausing WAL replay on the standby produces lag on demand.

```ts
import { Client } from 'pg';

const open = async (port: number) => { const c = new Client({ host: '/tmp', port, user: 'postgres', database: 'postgres' }); await c.connect(); return c; };

// Wait until the replica has replayed at least up to the primary's log position taken right after our write.
export async function readAfterWrite(primary: Client, replica: Client, write: string, read: string, timeoutMs = 2000) {
  await primary.query(write);
  const lsn = (await primary.query('SELECT pg_current_wal_lsn() AS lsn')).rows[0].lsn as string;   // position of our write in the log
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const caughtUp = (await replica.query('SELECT pg_last_wal_replay_lsn() >= $1::pg_lsn AS ok', [lsn])).rows[0].ok as boolean;
    if (caughtUp) return (await replica.query(read)).rows;                      // consistent with our write
    if (Date.now() > deadline) return (await primary.query(read)).rows;         // replica too far behind: fall back to the leader
    await new Promise((r) => setTimeout(r, 10));
  }
}

export async function lagDemo(primaryPort = 5499, replicaPort = 5498) {
  const primary = await open(primaryPort), replica = await open(replicaPort);
  await primary.query('DROP TABLE IF EXISTS notes; CREATE TABLE notes (id serial PRIMARY KEY, body text)');
  await new Promise((r) => setTimeout(r, 200));                                  // let the table reach the replica

  const writeOnReplica = await replica.query("INSERT INTO notes (body) VALUES ('x')").then(() => 'accepted', (e) => (e as { code: string }).code);   // followers are read-only

  await replica.query('SELECT pg_wal_replay_pause()');                           // simulate lag: the replica stops applying changes
  await primary.query("INSERT INTO notes (body) VALUES ('hello')");
  await new Promise((r) => setTimeout(r, 200));
  const staleRead = (await replica.query('SELECT count(*)::int AS n FROM notes')).rows[0].n;           // 0: our write is not here yet
  const primaryRead = (await primary.query('SELECT count(*)::int AS n FROM notes')).rows[0].n;         // 1
  const lagBytes = (await primary.query("SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)::int AS lag FROM pg_stat_replication")).rows[0].lag as number;

  const pending = readAfterWrite(primary, replica, "INSERT INTO notes (body) VALUES ('world')", 'SELECT count(*)::int AS n FROM notes', 3000);
  await new Promise((r) => setTimeout(r, 100));
  await replica.query('SELECT pg_wal_replay_resume()');                          // replication catches up
  const afterWait = (await pending)[0].n;                                        // 2: the read waited for the replica to reach our write

  await primary.query('DROP TABLE notes'); await primary.end(); await replica.end();
  return { writeOnReplica, staleRead, primaryRead, lagBytesPositive: lagBytes > 0, afterWait };
}
```

What this shows: the follower rejects writes (`25006`, read-only transaction); while replay is paused the follower returns the old state (zero rows) although the leader has one; `pg_stat_replication` on the primary reports how far behind each follower is; and comparing log positions (LSNs) gives a precise **read-your-writes** mechanism: take the leader's log position after the write, and serve the follow-up read from a replica only once it has replayed that position (or fall back to the leader). The same idea appears as "session tokens" or "causal consistency tokens" in other databases (MongoDB cluster time, DynamoDB consistent reads, Aurora session consistency).

### Other ways to handle lag

- Read from the leader for the user's own recent writes (for a few seconds after a write, or for pages that show the user's own data) and from replicas for everyone else's data.
- Pin a user (or session) to one replica so their reads are monotonic.
- Monitor lag and take a replica out of rotation when it exceeds a threshold.
- Make the user interface tolerant: optimistic updates, "saved" confirmations that do not depend on a re-read.

### Failover

When the leader fails, a follower is promoted (in PostgreSQL, `pg_promote()`, usually driven by a tool such as Patroni, repmgr or a managed service). The steps and their hazards:

1. **Detect the failure** (health checks with a timeout): too sensitive and a network blip triggers a needless failover; too slow and the outage lasts longer.
2. **Choose a new leader:** the most up-to-date follower (the one with the highest replayed log position), through an election backed by a consensus store (etcd, ZooKeeper, Consul).
3. **Reconfigure** clients (a virtual IP, DNS, a proxy such as PgBouncer or HAProxy, or a driver that discovers the leader) and make the other followers follow the new leader.
4. **Fence the old leader** so that it cannot accept writes if it comes back (shut it down, remove its network access, or demote it to a follower that rewinds to the new leader's timeline with `pg_rewind`).

What goes wrong: with asynchronous replication, commits the old leader acknowledged but had not shipped are lost, and if the old leader later rejoins with them there are conflicting histories to reconcile (they are usually discarded, which can break external systems that already saw them, for example an id handed out twice); and **split brain**: two nodes both believe they are the leader and accept writes, so the data diverges. The remedies are fencing, a consensus-based leader lease, and quorum-based commits.

I promoted the replica in a test and wrote to both nodes: both accepted writes, and their data then differed, which is exactly the situation that fencing exists to prevent.

### Multi-leader and leaderless

- **Multi-leader:** several nodes accept writes (one per region, or per device for offline apps) and replicate to each other. It cuts write latency across regions and survives a region loss, but the same row can be changed in two places, so you need conflict resolution (last write wins, merge functions, CRDTs, or avoiding conflicts by routing each record to one leader). Examples: multi-primary MySQL setups, CouchDB, collaborative editors.
- **Leaderless (Dynamo-style):** any replica accepts reads and writes; clients write to `W` and read from `R` of `N` replicas (see quorums in the CAP question), with read repair and anti-entropy to fix divergence. Examples: Cassandra, DynamoDB, Riak. High availability and tunable consistency, at the price of conflicts and stale reads.

### Pitfalls

- Treating replicas as a backup: a replica faithfully replays a bad `DELETE` or a dropped table. Keep point-in-time backups too.
- Sending reads that must be fresh (right after a write, balances, inventory checks before a purchase) to replicas.
- Long-running queries on a replica that conflict with replay, causing cancellations or growing lag.
- Automatic failover without fencing, or with timeouts tuned so that a slow primary is declared dead while it is still serving.
- Assuming synchronous replication is free or always on: a stalled synchronous follower can freeze all writes.
- Ignoring replication slots: an unused logical or physical slot makes the primary retain log files until the disk fills.

### Follow-ups

- **"How do you scale writes?"** Replication does not; partition the data (sharding) or reduce the write cost (batching, a log-structured store, moving data out of the hot path).
- **"What is RPO and RTO?"** The recovery point objective is how much data you can afford to lose (zero needs synchronous replication); the recovery time objective is how long you can be down (failover automation).
- **"How does replication relate to backups?"** Different tools: replication gives a fast, current copy for availability; backups plus the log archive give point-in-time recovery from logical errors.

### References

- [PostgreSQL documentation: High availability, load balancing and replication](https://www.postgresql.org/docs/current/high-availability.html)
- [PostgreSQL documentation: Streaming replication](https://www.postgresql.org/docs/current/warm-standby.html#STREAMING-REPLICATION)
- [Martin Kleppmann, Designing Data-Intensive Applications, chapter 5: Replication](https://dataintensive.net/)

From a shared Backend handbook and a System Design cheat sheet (the replication answers). I ran `lagDemo` against a real PostgreSQL 16 primary and a streaming physical standby created with `pg_basebackup -R` on the same machine: a write to the standby failed with code `25006`, while WAL replay was paused the standby returned 0 rows although the primary had 1, `pg_stat_replication` showed a positive replay lag, and `readAfterWrite` returned the primary's count (2) only after replay resumed. In a separate run I promoted the standby with `pg_promote()`, wrote to both nodes, and confirmed that both accepted writes and their contents differed (a split brain). Synchronous replication, failover tooling and multi-leader systems were not run; they are described from the documentation. The client and driver code is Node.js only, because it needs a live server and its driver; the SQL, shell and Lua parts are the same from any language.

## SQL versus NoSQL: how to choose a database (relational, document, key-value, wide-column, graph) from the access pattern
<!--
id: sql-vs-nosql-choosing-a-database
level: senior
tags: databases, sql, nosql, mongodb, dynamodb, cassandra, redis, document model, data modeling, jsonb, polyglot persistence
minutes: 28
-->

> [!PROMPT]
> When do you choose a relational database and when a NoSQL database? Describe the main NoSQL families (document, key-value, wide-column, graph), what each is good at, how data modeling differs (embedding versus referencing), what you give up (joins, transactions, flexible queries) and gain (scale, schema flexibility, latency), and how to decide for a given system.

> [!HINT]
> - What are the queries, and how often does each run? What must be consistent?
> - In a document database, which things do you embed in the parent and which do you reference?
> - Can a relational database store JSON? What does that tell you about the supposed divide?

> [!TLDR]
> "SQL or NoSQL" is really a question about the data's shape and the access patterns, not fashion. Relational databases give a fixed schema, joins, ad hoc queries, strong constraints and ACID transactions: the right default for structured data with relationships and varied queries (orders, accounts, inventory), and they scale much further than people assume (indexes, replicas, partitioning). NoSQL databases drop some of those guarantees to gain something else: document stores (MongoDB, Firestore) hold self-contained JSON-like documents with a flexible schema, good when you read and write a whole aggregate at once; key-value stores (Redis, DynamoDB) give very fast lookups by key and easy horizontal scaling; wide-column stores (Cassandra, Bigtable) handle huge write-heavy, time-ordered data partitioned across many nodes; graph databases (Neo4j) make relationship traversals cheap. NoSQL modeling starts from the queries and denormalizes (embed what is read together, reference what is shared or large), because joins and multi-document transactions are limited or costly. Choose by the dominant access pattern, consistency needs, data size and growth, and the team's skills; many systems use several databases (polyglot persistence), and a modern relational database with `jsonb` covers a lot of the "flexible schema" cases.

### The families

| Family | Model | Strengths | Weaknesses | Examples and typical uses |
|---|---|---|---|---|
| Relational (SQL) | Tables, rows, foreign keys, SQL | Joins, ad hoc queries, constraints, ACID transactions, mature tooling | Rigid schema changes, harder horizontal write scaling | PostgreSQL, MySQL: orders, payments, users, anything relational |
| Document | JSON-like documents in collections | Flexible schema, the aggregate is one read, natural for nested data, easy sharding by key | Joins are limited, duplication, multi-document consistency is weaker or costlier | MongoDB, Firestore: catalogs, content, profiles |
| Key-value | Key to opaque value | Very low latency, simple, scales out | Query only by key (and maybe a secondary index) | Redis (in memory), DynamoDB: sessions, carts, caches, counters |
| Wide-column | Rows with sparse columns, partitioned by key, sorted within | Massive write throughput, time-series friendly, linear scale-out | Query patterns fixed by the table design, limited joins and aggregations | Cassandra, ScyllaDB, Bigtable: messages, events, metrics |
| Graph | Nodes and edges | Fast multi-hop traversals, relationship queries | Not for bulk analytics, smaller ecosystem | Neo4j: recommendations, fraud rings, social graphs |
| Search | Inverted index | Full-text search, faceting, relevance | Not a primary store | Elasticsearch, OpenSearch |

"NoSQL" does not mean "no SQL" or "no consistency": it is a grab bag of non-relational designs, and several (DynamoDB, MongoDB, Cassandra with lightweight transactions) offer transactions in limited forms. Likewise "SQL scales poorly" is outdated: PostgreSQL on good hardware handles thousands of writes per second and terabytes with indexes, partitioning and replicas, and distributed SQL systems (CockroachDB, Spanner, Vitess) shard relational data.

### How the modeling differs

In a relational design you model the entities and their relationships once (normalized), then write whatever queries you need later; the database joins at read time. In a NoSQL design you list the queries first and shape the data so each query hits one partition or document (denormalized), which makes those queries fast and other queries hard.

A blog post with its comments in a document model, compared with the relational model, both in PostgreSQL (the document form is a `jsonb` column here, which behaves like a document store for this purpose):

```sql
-- Relational: separate tables, joined at read time
CREATE TABLE posts    (id int PRIMARY KEY, author text NOT NULL, title text NOT NULL);
CREATE TABLE comments (id int PRIMARY KEY, post_id int NOT NULL REFERENCES posts, who text NOT NULL, body text NOT NULL);

SELECT p.title, c.who, c.body FROM posts p JOIN comments c ON c.post_id = p.id WHERE p.id = 1;

-- Document: the post and its comments are one value; one read returns everything the page needs
CREATE TABLE post_docs (id int PRIMARY KEY, doc jsonb NOT NULL);
INSERT INTO post_docs VALUES (1, '{"title": "Hello", "author": "asha", "tags": ["intro", "db"],
  "comments": [{"who": "ben", "body": "Nice"}, {"who": "chen", "body": "Thanks"}]}');

SELECT doc->>'title' AS title, jsonb_array_length(doc->'comments') AS n_comments FROM post_docs WHERE id = 1;
SELECT id FROM post_docs WHERE doc @> '{"tags": ["db"]}';                 -- containment query, can use a GIN index
CREATE INDEX post_docs_doc ON post_docs USING gin (doc jsonb_path_ops);   -- index inside the documents
```

**Embed or reference?** Embed data that is read together, owned by the parent and bounded in size (an order's line items, a post's last few comments, an address). Reference data that is shared across many parents (a user, a product), changes independently, or is unbounded (all comments of a viral post: documents have size limits, 16 MB in MongoDB, and a growing array makes updates slow). Duplicating a few fields (the author's name on each post) speeds reads but must be kept in sync, the same denormalization trade-off as in relational systems.

**Schema flexibility is a trade-off, not a feature.** A schemaless store still has a schema, in your application code: each version of the code must handle every shape that was ever written. Use schema validation (JSON Schema validators, TypeScript types, migrations on read) to keep it manageable.

### What you give up and gain

- **Joins and ad hoc queries:** relational databases answer new questions with SQL; many NoSQL stores answer only the questions their keys and indexes were designed for. A new access pattern may mean a new table or index, or a data migration (DynamoDB single-table design is a skill in itself).
- **Transactions and constraints:** relational systems give multi-row ACID and foreign keys; NoSQL systems often limit atomicity to one document or partition and leave integrity to the application.
- **Scale and availability:** key-based stores partition naturally and keep latency flat as data grows; many replicate across zones with tunable consistency (see the CAP question). The price is eventual consistency options, hot-partition risks and operational patterns you must learn.
- **Latency and throughput:** a key-value or wide-column lookup by key is a single partition read, which is hard to beat for simple access at scale.

### How to decide

1. **List the access patterns:** which queries, how often, how large, with what latency target? Are there ad hoc, analytical or reporting queries?
2. **Consistency and integrity needs:** money, inventory and uniqueness want transactions and constraints (relational). Likes, views, activity feeds and caches tolerate eventual consistency.
3. **Data shape:** highly relational with many joins points to SQL or a graph; self-contained aggregates point to documents; time-ordered events point to wide-column or a time-series database.
4. **Scale and growth:** a few hundred GB with moderate load is comfortably relational. Millions of writes per second or hundreds of terabytes may need a partitioned store.
5. **Team and operations:** a database the team knows how to run, back up, secure and tune beats a theoretically better one. Managed services change the calculus.
6. **Default:** start with PostgreSQL, add Redis for caching and ephemeral data, add a search engine if you need full-text search, and add specialized stores when a measured need appears. Polyglot persistence is normal, with one source of truth per fact and derived stores fed by events.

### Example choices

- **E-commerce:** orders, payments and inventory in PostgreSQL; product catalog and search in Elasticsearch or a document store; sessions and carts in Redis; clickstream in a wide-column or analytics store.
- **Chat:** message history in a wide-column store partitioned by chat; user profiles in a relational or document store; presence in Redis.
- **Social graph:** relationships in a graph database or an adjacency table with the right indexes; feeds in Redis plus a durable store.
- **IoT metrics:** a time-series database or Cassandra with time-bucketed partitions.

### Pitfalls

- Choosing NoSQL for "scale" before there is any, then needing joins and transactions.
- Choosing a document store but modeling it like a relational schema (all references, many round trips) or embedding unbounded arrays.
- Treating schemaless as no design: documents of five shapes in one collection and code full of `if` checks.
- Ignoring operational reality: backups, upgrades, monitoring and expertise.
- Using one database for everything, including analytics that scan the primary and slow the application.
- Believing that eventual consistency is always acceptable: write down which operations must be strongly consistent.

### Follow-ups

- **"What is the difference between a document store and a relational table with JSON?"** Much less than it used to be: PostgreSQL's `jsonb` supports indexing and queries inside documents, so a relational database can hold flexible attributes next to relational data; a dedicated document store adds native sharding, a document-oriented API and often easier horizontal scaling.
- **"How do you do transactions across documents?"** MongoDB supports multi-document transactions (with performance cost); the usual advice is to design the aggregate so one document holds what must change together.
- **"What is DynamoDB single-table design?"** Putting several entity types into one table with generic partition and sort keys so one query returns related items together; it optimizes known access patterns at the cost of flexibility.

### References

- [PostgreSQL documentation: JSON types and functions](https://www.postgresql.org/docs/current/datatype-json.html)
- [MongoDB documentation: Data modeling](https://www.mongodb.com/docs/manual/data-modeling/)
- [Amazon DynamoDB: Best practices for designing and architecting](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/best-practices.html)

From a shared System Design questions cheat sheet and a Backend handbook (the SQL versus NoSQL answers). I ran the SQL above on a real PostgreSQL 16 server: the relational join returned both comments, the `jsonb` query returned the title and 2 comments, the containment query `doc @> '{"tags": ["db"]}'` found the post and used the GIN index (checked in `EXPLAIN` once the table had enough rows to prefer it), and a post with an invalid shape was accepted by `jsonb` but rejected once a `CHECK (jsonb_typeof(doc->'comments') = 'array')` constraint was added. MongoDB, DynamoDB, Cassandra and Neo4j were not run; their behaviour is described from their documentation.

## Two co-hosts update the nightly price at the same time from different devices and one update silently disappears: where is the concurrency gap and what are three fixes with trade-offs?
<!--
id: lost-update-cohost-price
level: senior
tags: backend, concurrency, lost update, optimistic locking, pessimistic locking, compare-and-set, etag, databases, race condition
minutes: 28
-->

> [!PROMPT]
> Two co-hosts update the nightly price of the same listing at the same time from different devices, and one update silently disappears. Where is the concurrency gap, and what are three fixes, with their trade-offs? Show how you would prove the bug and the fix.

> [!HINT]
> - Look at the sequence of operations each co-host's request performs. At what point does either of them see the other's change?
> - Does a database transaction alone fix a read-modify-write that happens across two HTTP requests?
> - For a price that is simply replaced, what does "correct" even mean when two people disagree?

> [!TLDR]
> The gap is the classic lost update: both clients read version 1 of the listing, each changes it locally, and each writes the whole record back, so the second write overwrites the first without ever knowing it existed. Nothing fails, so nobody notices. Three fixes, in order of how often they are the right answer: (1) optimistic concurrency control: store a version (or ETag) with the row and make the write conditional on it (`UPDATE ... WHERE id = ? AND version = ?`, or `If-Match` over HTTP); the loser gets a conflict, refetches and decides, or retries automatically if the change is a delta. (2) Pessimistic locking: take a row lock (`SELECT ... FOR UPDATE`) around the read-modify-write so writers queue; it fits short, contended server-side transactions but not human edit sessions, where a lock would be held while someone thinks. (3) Avoid overwriting at all: send only the fields that changed (a patch) or an operation ("set price for these nights", "increase by 5%"), apply it atomically on the server, and where two people set the same field, resolve it by an explicit rule (last write wins with an audit trail, or ask). A transaction alone does not help if the read and the write are in different requests, and plain `UPDATE ... SET price = ?` is atomic but still blind.

### Where the gap is

```text
Co-host A (phone)                       Co-host B (laptop)
GET listing  → {price: 100, v: 1}       GET listing  → {price: 100, v: 1}
edit price to 120                       edit minimum nights to 3
PUT whole listing {price: 120, nights: 2}
                                        PUT whole listing {price: 100, nights: 3}   ← overwrites A's price
```

Nothing errored: both writes succeeded and the database is consistent in the narrow sense. The *application-level* invariant (every accepted change takes effect) is broken. This is why it is silent. It happens whenever the update path is:

1. read the current state,
2. change it in memory or in the client,
3. write back the whole state,

with no check that the state is still what you read. The window is as long as a human editing a form, which can be minutes, not milliseconds.

Two related variants hide in the same shape: **two writers set the same field** (one price wins, the other vanishes), and **two writers change different fields** but both send the whole record (the second reverts the first writer's field, even though they did not conflict).

### Fix 1: optimistic concurrency control (version check)

Keep a `version` (or an `updated_at`, or a hash exposed as an `ETag`) on the row. A write must say which version it is based on, and succeeds only if that is still the current version:

```sql
UPDATE listings
SET nightly_price = $2, min_nights = $3, version = version + 1
WHERE id = $1 AND version = $4;     -- 0 rows updated = someone else changed it first: conflict
```

Over HTTP: return `ETag: "v7"` on `GET`, require `If-Match: "v7"` on `PUT` or `PATCH`, and answer `412 Precondition Failed` (or `409`) when it does not match; a missing header gets `428 Precondition Required`. The loser sees "this listing changed, review the update" and either re-applies or retries.

**Trade-offs:** no locks held, high throughput and no deadlocks; works across requests and devices; costs a retry or a user prompt when conflicts happen, so it is best when conflicts are rare (they are, for co-hosts). A retry loop is only safe when the change is a function of the current state (a delta); for "set the price to 120" a silent retry would overwrite the other co-host's value, so the user must decide.

### Fix 2: pessimistic locking (row lock)

Take the lock before reading, hold it until commit:

```sql
BEGIN;
SELECT nightly_price, min_nights FROM listings WHERE id = $1 FOR UPDATE;   -- others wait here
UPDATE listings SET nightly_price = $2 WHERE id = $1;
COMMIT;
```

**Trade-offs:** simple to reason about and right for short, server-side read-modify-write (counters, balances, inventory); writers queue instead of failing. But it does **not** solve the co-host case when the read and the write are separate HTTP requests: you cannot hold a database lock open across a human's edit. It also costs throughput under contention, risks deadlocks when several rows are locked in different orders, and ties up connections. Use it inside one request, with a short critical section and a consistent lock order.

### Fix 3: do not overwrite; apply small atomic changes and define a conflict rule

- **Send patches, not whole records.** `PATCH {nightlyPrice: 120}` from A and `PATCH {minNights: 3}` from B touch different fields, so applying both atomically on the server loses nothing. This removes the "different fields" variant entirely.
- **Send operations.** "Increase the price by 5%" or "block these nights" commute (or can be ordered); apply them server-side with an atomic expression such as `SET price = price * 1.05`.
- **For the same field, decide the rule explicitly:** last write wins with an audit log (acceptable for low-stakes values, but then it is a *decision*, not an accident), per-field versions so only genuinely conflicting fields conflict, or a prompt to the second writer showing the other value. Real-time collaborative tools use CRDTs or operational transformation, which is usually more than a pricing form needs.

**Trade-offs:** best user experience and fewest conflicts; needs API design (fields, operations) and a deliberate conflict policy; per-field versions add bookkeeping.

### Proving it with code

A small store with a simulated round trip makes the interleaving visible. `saveBlind` is the bug, `saveIfVersion` is the conditional write, `update` is the optimistic retry loop for changes that depend on the current value, and `patch` applies only the fields that changed.

:::nodejs
```ts
interface Listing {
  id: number;
  nightlyPrice: number;
  minNights: number;
  version: number;
}

const roundTrip = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

class ListingStore {
  private readonly rows = new Map<number, Listing>();

  constructor(initial: Listing) {
    this.rows.set(initial.id, { ...initial });
  }

  async read(id: number): Promise<Listing> {
    await roundTrip();
    return { ...this.rows.get(id)! }; // a copy: the caller edits its own snapshot
  }

  /** The bug: writes the whole record back without checking that it is still the one we read. */
  async saveBlind(listing: Listing): Promise<void> {
    await roundTrip();
    const current = this.rows.get(listing.id)!;
    this.rows.set(listing.id, { ...listing, version: current.version + 1 });
  }

  /** Fix 1: the check and the write are one step (in SQL, UPDATE ... WHERE version = $expected). */
  async saveIfVersion(listing: Listing, expectedVersion: number): Promise<boolean> {
    await roundTrip();
    const current = this.rows.get(listing.id)!;
    if (current.version !== expectedVersion) return false; // conflict: somebody changed it since we read it
    this.rows.set(listing.id, { ...listing, version: expectedVersion + 1 });
    return true;
  }

  /** Optimistic retry loop for a change that is a function of the current state (a delta). */
  async update(id: number, change: (current: Listing) => Listing, maxAttempts = 1000): Promise<Listing> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const snapshot = await this.read(id);
      const next = change(snapshot);
      if (await this.saveIfVersion(next, snapshot.version)) return next;
    }
    throw new Error('too much contention');
  }

  /** Fix 3: apply only the fields that changed, atomically. Other fields are never touched. */
  async patch(id: number, fields: Partial<Omit<Listing, 'id' | 'version'>>): Promise<void> {
    await roundTrip();
    const current = this.rows.get(id)!;
    this.rows.set(id, { ...current, ...fields, version: current.version + 1 });
  }

  peek(id: number): Listing {
    return { ...this.rows.get(id)! };
  }
}
```
:::

:::java
```java
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.UnaryOperator;

record Listing(int id, int nightlyPrice, int minNights, int version) {
    Listing withPrice(int price) { return new Listing(id, price, minNights, version); }
    Listing withMinNights(int nights) { return new Listing(id, nightlyPrice, nights, version); }
}

/** A change to some fields only; null means "leave this field alone". */
record Patch(Integer nightlyPrice, Integer minNights) {}

final class ListingStore {
    private final ConcurrentHashMap<Integer, Listing> rows = new ConcurrentHashMap<>();

    ListingStore(Listing initial) { rows.put(initial.id(), initial); }

    private static void roundTrip() { try { Thread.sleep(1); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } } // stands in for a network call

    Listing read(int id) {
        roundTrip();
        return rows.get(id); // records are immutable: the caller edits its own snapshot
    }

    /** The bug: writes the whole record back without checking that it is still the one we read. */
    void saveBlind(Listing listing) {
        roundTrip();
        rows.compute(listing.id(), (id, current) -> new Listing(id, listing.nightlyPrice(), listing.minNights(), current.version() + 1));
    }

    /** Fix 1: the check and the write are one atomic step (in SQL, UPDATE ... WHERE version = ?). */
    boolean saveIfVersion(Listing listing, int expectedVersion) {
        roundTrip();
        AtomicBoolean saved = new AtomicBoolean();
        rows.compute(listing.id(), (id, current) -> {
            if (current.version() != expectedVersion) return current; // conflict: somebody changed it since we read it
            saved.set(true);
            return new Listing(id, listing.nightlyPrice(), listing.minNights(), expectedVersion + 1);
        });
        return saved.get();
    }

    /** Optimistic retry loop for a change that is a function of the current state (a delta). */
    Listing update(int id, UnaryOperator<Listing> change, int maxAttempts) {
        for (int attempt = 0; attempt < maxAttempts; attempt++) {
            Listing snapshot = read(id);
            Listing next = change.apply(snapshot);
            if (saveIfVersion(next, snapshot.version())) return next;
        }
        throw new IllegalStateException("too much contention");
    }

    /** Fix 3: apply only the fields that changed, atomically. Other fields are never touched. */
    void patch(int id, Patch fields) {
        roundTrip();
        rows.compute(id, (k, c) -> new Listing(k, fields.nightlyPrice() != null ? fields.nightlyPrice() : c.nightlyPrice(),
            fields.minNights() != null ? fields.minNights() : c.minNights(), c.version() + 1));
    }

    Listing peek(int id) { return rows.get(id); }
}
```
:::

:::go
```go
import (
	"errors"
	"sync"
	"time"
)

type Listing struct {
	ID           int
	NightlyPrice int
	MinNights    int
	Version      int
}

// Patch changes some fields only; a nil field is left alone.
type Patch struct{ NightlyPrice, MinNights *int }

type ListingStore struct {
	mu   sync.Mutex
	rows map[int]Listing
}

func NewListingStore(initial Listing) *ListingStore {
	return &ListingStore{rows: map[int]Listing{initial.ID: initial}}
}

func roundTrip() { time.Sleep(time.Millisecond) } // stands in for a network call

func (s *ListingStore) Read(id int) Listing {
	roundTrip()
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rows[id] // a struct value: the caller edits its own copy
}

// SaveBlind is the bug: it writes the whole record back without checking that it is still the one we read.
func (s *ListingStore) SaveBlind(l Listing) {
	roundTrip()
	s.mu.Lock()
	defer s.mu.Unlock()
	l.Version = s.rows[l.ID].Version + 1
	s.rows[l.ID] = l
}

// SaveIfVersion is fix 1: the check and the write are one atomic step (in SQL, UPDATE ... WHERE version = $expected).
func (s *ListingStore) SaveIfVersion(l Listing, expectedVersion int) bool {
	roundTrip()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.rows[l.ID].Version != expectedVersion {
		return false // conflict: somebody changed it since we read it
	}
	l.Version = expectedVersion + 1
	s.rows[l.ID] = l
	return true
}

var ErrContention = errors.New("too much contention")

// Update is an optimistic retry loop for a change that is a function of the current state (a delta).
func (s *ListingStore) Update(id int, change func(Listing) Listing, maxAttempts int) (Listing, error) {
	for attempt := 0; attempt < maxAttempts; attempt++ {
		snapshot := s.Read(id)
		next := change(snapshot)
		if s.SaveIfVersion(next, snapshot.Version) {
			return next, nil
		}
	}
	return Listing{}, ErrContention
}

// ApplyPatch is fix 3: it applies only the fields that changed, atomically. Other fields are never touched.
func (s *ListingStore) ApplyPatch(id int, p Patch) {
	roundTrip()
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.rows[id]
	if p.NightlyPrice != nil {
		l.NightlyPrice = *p.NightlyPrice
	}
	if p.MinNights != nil {
		l.MinNights = *p.MinNights
	}
	l.Version++
	s.rows[id] = l
}

func (s *ListingStore) Peek(id int) Listing {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rows[id]
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Listing {
    id: u32,
    nightly_price: i64,
    min_nights: i64,
    version: u32,
}

/// A change to some fields only; None means "leave this field alone".
#[derive(Default)]
struct Patch {
    nightly_price: Option<i64>,
    min_nights: Option<i64>,
}

struct ListingStore {
    rows: Mutex<HashMap<u32, Listing>>,
}

fn round_trip() {
    thread::sleep(Duration::from_millis(1)); // stands in for a network call
}

impl ListingStore {
    fn new(initial: Listing) -> Self {
        Self { rows: Mutex::new(HashMap::from([(initial.id, initial)])) }
    }

    fn read(&self, id: u32) -> Listing {
        round_trip();
        self.rows.lock().unwrap()[&id] // Listing is Copy: the caller edits its own snapshot
    }

    /// The bug: writes the whole record back without checking that it is still the one we read.
    fn save_blind(&self, mut listing: Listing) {
        round_trip();
        let mut rows = self.rows.lock().unwrap();
        listing.version = rows[&listing.id].version + 1;
        rows.insert(listing.id, listing);
    }

    /// Fix 1: the check and the write are one atomic step (in SQL, UPDATE ... WHERE version = $expected).
    fn save_if_version(&self, mut listing: Listing, expected_version: u32) -> bool {
        round_trip();
        let mut rows = self.rows.lock().unwrap();
        if rows[&listing.id].version != expected_version {
            return false; // conflict: somebody changed it since we read it
        }
        listing.version = expected_version + 1;
        rows.insert(listing.id, listing);
        true
    }

    /// Optimistic retry loop for a change that is a function of the current state (a delta).
    fn update(&self, id: u32, change: impl Fn(Listing) -> Listing, max_attempts: u32) -> Result<Listing, &'static str> {
        for _ in 0..max_attempts {
            let snapshot = self.read(id);
            let next = change(snapshot);
            if self.save_if_version(next, snapshot.version) {
                return Ok(next);
            }
        }
        Err("too much contention")
    }

    /// Fix 3: apply only the fields that changed, atomically. Other fields are never touched.
    fn apply_patch(&self, id: u32, patch: Patch) {
        round_trip();
        let mut rows = self.rows.lock().unwrap();
        let listing = rows.get_mut(&id).unwrap();
        if let Some(price) = patch.nightly_price {
            listing.nightly_price = price;
        }
        if let Some(nights) = patch.min_nights {
            listing.min_nights = nights;
        }
        listing.version += 1;
    }

    fn peek(&self, id: u32) -> Listing {
        self.rows.lock().unwrap()[&id]
    }
}
```
:::

In the tests, two co-hosts edit different fields at the same time. With `saveBlind` one edit is lost; with `patch` both survive. With `update`, twenty concurrent "add 5 to the price" operations always end at the initial price plus 100, while the same twenty with read, then `saveBlind`, lose most of them.

### Choosing between them

| Situation | Best fit |
|---|---|
| Humans editing forms in separate requests | Optimistic version check (ETag) plus patches |
| Short server-side read-modify-write of a hot row (counters, stock) | Atomic SQL expression, or row lock, or optimistic with retry |
| Same field edited by two people | Conflict rule: ask, or last write wins with audit |
| Many fields, rarely in conflict | Patches or per-field versions |
| Cross-service updates | Version checks with idempotent retries, not distributed locks |

### Edge cases

- **Increment vs set:** "add 5" can be retried safely; "set to 120" cannot be retried blindly.
- **Time-based tokens:** `updated_at` timestamps can collide at low resolution; prefer an integer version or a content hash.
- **Caches and read replicas:** a client that reads a stale replica sends a stale version and gets a conflict. That is correct behaviour; read the version from the primary (or the response of the last write) when about to edit.
- **Audit:** log who changed what and from which version; it turns "a price vanished" into a five-minute investigation.
- **Same-user, two tabs:** the same bug; version checks catch it too.

### Follow-ups

- **"Is `UPDATE listings SET price = 120 WHERE id = 1` safe?"** It is atomic, but it is a blind write: it cannot notice that someone else changed the price from what you saw. Atomicity is not the same as having seen the latest state.
- **"Would SERIALIZABLE isolation fix it?"** Only if the read and the write are in one transaction. Across two requests there is no transaction spanning them; you need an application-level check.
- **"What about Redis or a document store?"** Same ideas: `WATCH/MULTI`, Lua scripts or compare-and-set on a version field; document stores expose revision ids or `_rev` for the same purpose.
- **"How would you detect that this is happening in production?"** Count conditional-write failures (they are your conflict rate), and audit-log diffs where one write reverts a field it did not intend to change.

### References

- PostgreSQL documentation: explicit locking (`SELECT ... FOR UPDATE`) and transaction isolation levels.
- RFC 9110: conditional requests (`ETag`, `If-Match`, `412 Precondition Failed`) and RFC 6585 (`428 Precondition Required`).
- Martin Kleppmann, *Designing Data-Intensive Applications*, chapter on transactions: lost updates, write skew, compare-and-set.

This is one of a set of Airbnb system design and backend questions a reader shared. The SQL is written for PostgreSQL but I did not run it here, so treat it as a sketch to check against your version. The store code was run in all four languages: the blind overwrite lost updates every time, the version-checked retry loop never did, and the patch kept both co-hosts' edits.
