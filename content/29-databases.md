---
id: databases
title: Databases
description: Database fundamentals for backend interviews: how indexes work and what they cost, sharding and consistent hashing, and MongoDB's aggregation pipeline, each with code that was run.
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

Appears in an interview write-up shared online (second-hand; source unverified). The plans and timings above were run in SQLite on 200,000 rows (Node 22's built-in `node:sqlite`); other engines choose plans differently, so always check with your own `EXPLAIN`.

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

Appears in an interview write-up shared online (second-hand; source unverified). Run with the `mingo` emulator because a MongoDB server could not be installed in this environment; the pipelines use standard MongoDB syntax.
