---
id: algorithms
title: Data Structures and Algorithms
description: Interview algorithm problems explained from the reasoning up, each with a brute-force version, an optimized one and the code that was run: optimal strategy for a two-player game, and settling group debts with the fewest transactions.
facets: frontend, backend, dsa
---

## Optimal Strategy for a Game: maximum total the first player can secure when both play optimally
<!--
id: algo-optimal-strategy-game
level: senior
tags: dsa, dynamic programming, interval dp, minimax, game theory, recursion, memoization
minutes: 30
-->

> [!PROMPT]
> Two players take turns picking a value from either end of an array, and the picked value is added to that player's total. Both play optimally. Return the maximum total the first player can secure. For `[8, 15, 3, 7]` the answer is `22`.

> [!HINT]
> - Think in terms of a subarray `a[i..j]` and "the player whose turn it is".
> - Whatever the current player does not take, the opponent plays optimally on. How does that connect the two totals?
> - Which pairs `(i, j)` are repeated if you just recurse?

> [!TLDR]
> Define `best(i, j)` as the most the player to move can collect from the subarray `a[i..j]`. That player picks the left or the right end, after which the opponent moves on the smaller subarray and, being optimal, takes `best` of it; what is left over of the subarray's sum comes back to us. So `best(i, j) = max(a[i] + sum(i+1, j) - best(i+1, j), a[j] + sum(i, j-1) - best(i, j-1))`. Plain recursion is exponential, but there are only n squared distinct `(i, j)` pairs, so memoization or a bottom-up table gives O(n squared) time. A simpler equivalent tracks the score difference: `d(i, j) = max(a[i] - d(i+1, j), a[j] - d(i, j-1))`, and the first player's total is `(sum + d(0, n-1)) / 2`. Greedy (always take the larger end) is wrong.

### The reasoning the interviewer wanted

"Maximize your own total, assuming the opponent does the same." That sentence is the recurrence. After you take an end, you do not control the next move: the opponent plays the best they can on what remains, which minimizes what you get from it. Because the two totals always add up to the subarray's sum, "the opponent gets `best(rest)`" is the same as "I get `sum(rest) - best(rest)`". Taking left or right gives two candidates, and you keep the larger.

### Step 1: brute force

```ts
function bruteForce(a: number[], i = 0, j = a.length - 1): number {
  if (i > j) return 0;
  const total = a.slice(i, j + 1).reduce((x, y) => x + y, 0);
  const takeLeft = a[i] + (total - a[i] - bruteForce(a, i + 1, j));   // opponent gets the best of the rest
  const takeRight = a[j] + (total - a[j] - bruteForce(a, i, j - 1));
  return Math.max(takeLeft, takeRight);
}
```

Each call makes two more, so the time is O(2^n). The same `(i, j)` subarrays are solved again and again, which is the signal for dynamic programming.

### Step 2: memoize

```ts
function memo(a: number[]): number {
  const n = a.length;
  const cache = new Map<number, number>();
  const prefix = [0];
  for (const x of a) prefix.push(prefix.at(-1)! + x);
  const sum = (i: number, j: number) => prefix[j + 1] - prefix[i];     // O(1) range sum

  const best = (i: number, j: number): number => {
    if (i > j) return 0;
    const key = i * n + j;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const result = Math.max(
      a[i] + sum(i + 1, j) - best(i + 1, j),
      a[j] + sum(i, j - 1) - best(i, j - 1),
    );
    cache.set(key, result);
    return result;
  };
  return best(0, n - 1);
}
```

O(n squared) time and space. A prefix-sum array makes each range sum O(1).

### Step 3: bottom-up on the score difference

Let `d(i, j)` be the best *difference* (mine minus the opponent's) the player to move can force on `a[i..j]`. Taking the left end gives `a[i]` and then the opponent faces `d(i+1, j)`, so my difference is `a[i] - d(i+1, j)`.

```ts
function optimalStrategy(a: number[]): { first: number; diff: number } {
  const n = a.length;
  if (n === 0) return { first: 0, diff: 0 };
  let dp = a.slice();                                // intervals of length 1: d(i, i) = a[i]
  for (let len = 2; len <= n; len++) {
    const next = new Array<number>(n - len + 1);
    for (let i = 0; i + len - 1 < n; i++) {
      const j = i + len - 1;
      next[i] = Math.max(a[i] - dp[i + 1], a[j] - dp[i]);   // dp[i+1] is d(i+1, j), dp[i] is d(i, j-1)
    }
    dp = next;                                       // only the previous length is needed: O(n) space
  }
  const diff = dp[0];
  const total = a.reduce((x, y) => x + y, 0);
  return { first: (total + diff) / 2, diff };        // first + second = total, first - second = diff
}

optimalStrategy([8, 15, 3, 7]);          // { first: 22, diff: 11 }
optimalStrategy([20, 30, 2, 2, 2, 10]);  // { first: 42, diff: 18 }
```

Time O(n squared), space O(n) with the rolling array. If the sum can be odd, `(total + diff) / 2` is still an integer because `total` and `diff` have the same parity.

### What I ran

- The three versions agreed with each other on 300 random arrays of up to 10 numbers.
- `[8, 15, 3, 7]`: the first player gets `22` and the second `11`.
- **Greedy fails:** always taking the larger end gives the first player only `15` on that same array (take 8, the opponent takes 15 and later 3), against the optimal `22`.
- For every random array of **even** length I tried, the optimal difference was never negative.

### Reconstructing the moves

Keep the full table (`d[i][j]`) and replay: at each turn compare `a[i] - d[i+1][j]` with `a[j] - d[i][j-1]` and take the larger side.

```ts
let i = 0, j = n - 1, turn = 0;
while (i <= j) {
  const left = i === j ? a[i] : a[i] - d[i + 1][j];
  const right = i === j ? a[j] : a[j] - d[i][j - 1];
  if (left >= right) { scores[turn] += a[i]; i++; } else { scores[turn] += a[j]; j--; }
  turn ^= 1;
}
```

For `[8, 15, 3, 7]` this plays: first takes 7, second takes 8 (or 3), and so on, ending with 22 and 11.

### Follow-ups interviewers ask

- **"Why is the first player never worse off with an even number of items?"** Colour positions alternately odd and even. The first player can choose to take all the odd-position items or all the even-position items by always taking the end of the right parity (the opponent is forced onto the other parity), so the better of the two sums is at least half of the total.
- **"What if players may take 1 to k items from the left end only?"** Different recurrence (suffix based): `dp[i]` is the best difference from suffix `i`, trying each take size.
- **"Is this minimax?"** Yes: one player maximizes and the other minimizes the first player's result. Writing it as a difference lets both players use `max`, because the opponent's maximum is our minimum (negamax). Alpha-beta pruning is unnecessary because the state space is only O(n squared).
- **"Can you reduce the space?"** Yes, to O(n), as in the code above, if you do not need to rebuild the moves.

### References

- [GeeksforGeeks: Optimal Strategy for a Game](https://www.geeksforgeeks.org/dsa/optimal-strategy-for-a-game-dp-31/)
- [LeetCode 486: Predict the Winner](https://leetcode.com/problems/predict-the-winner/)
- [Wikipedia: Negamax](https://en.wikipedia.org/wiki/Negamax)

Appears in an interview write-up shared online (second-hand; source unverified). The explanation and code are my own and were run in Node, checked against a brute-force version on random inputs.

## Settle group debts with the minimum number of transactions: net balances, the greedy shortcut and the exact answer
<!--
id: algo-min-transactions-settle-debts
level: senior
tags: dsa, backtracking, bitmask dp, graph, np-hard, splitwise, greedy, subset sum
minutes: 35
-->

> [!PROMPT]
> A group has many expenses, each paid by one person and shared among several. Settle everything with the minimum number of payments between people. How would you do it, and can you prove it is minimal?

> [!HINT]
> - Only each person's net balance matters, not who owed whom originally.
> - A group of k people whose balances sum to zero can always be settled with k - 1 payments. What does that suggest about the best answer?
> - Is "largest debtor pays largest creditor" optimal?

> [!TLDR]
> First reduce the debts to one number per person: net balance = what they paid minus what they owe, so balances sum to zero. Settling everyone against everyone in one pass needs at most n - 1 payments (greedy: largest debtor pays largest creditor), which is the standard practical answer. The minimum, though, is `n - g`, where `g` is the largest number of disjoint subgroups whose balances each sum to zero, because a zero-sum subgroup of size k can settle internally with k - 1 payments. Finding that partition is NP-hard in general (it contains subset sum), so the exact methods are exponential: backtracking that settles one person at a time, or a bitmask DP over subsets in O(2^n * n). That is fine for the 10 to 20 people in a typical group, and for bigger ones use the greedy answer, optionally after cancelling exact opposite pairs. The expected answer is: compute net balances, show the greedy bound, then explain why the optimum needs the zero-sum partition.

### Step 1: reduce to net balances

```ts
function balances(expenses: { payer: number; shares: Map<number, number> }[], n: number): number[] {
  const bal = new Array<number>(n).fill(0);
  for (const e of expenses) {
    for (const [user, share] of e.shares) {
      bal[e.payer] += share;      // the payer fronted every share
      bal[user] -= share;         // each person owes their own share
    }
  }
  return bal;                      // positive: is owed money; negative: owes money; the sum is 0
}
```

Use integers (the smallest currency unit), never floats. Balances of zero drop out of the problem.

### Step 2: the greedy answer (at most n - 1 payments)

```ts
type Tx = { from: number; to: number; amount: number };

function greedySettle(bal: number[]): Tx[] {
  const creditors = bal.map((b, i) => ({ i, b })).filter((p) => p.b > 0).sort((x, y) => y.b - x.b);
  const debtors = bal.map((b, i) => ({ i, b: -b })).filter((p) => p.b > 0).sort((x, y) => y.b - x.b);
  const out: Tx[] = [];
  let c = 0, d = 0;
  while (c < creditors.length && d < debtors.length) {
    const amount = Math.min(creditors[c].b, debtors[d].b);
    out.push({ from: debtors[d].i, to: creditors[c].i, amount });
    creditors[c].b -= amount;
    debtors[d].b -= amount;
    if (creditors[c].b === 0) c++;     // each payment finishes at least one person,
    if (debtors[d].b === 0) d++;       // and the last one finishes two: at most n - 1 payments
  }
  return out;
}
```

Every payment clears at least one person, and the final one clears two, so with `n` people who have non-zero balances you make at most `n - 1` payments. It is simple and fast (O(n log n)), and it often finds the best answer, but not always.

### Why greedy is not always minimal

Take balances `[100, -40, -60, 70, -70]`. The groups `{100, -40, -60}` and `{70, -70}` each sum to zero, so the optimum is `2 + 1 = 3` payments. Greedy pairs 100 with the largest debtor first (70), mixes the groups together, and needs **4**. I ran it: greedy gave 4, the exact solver 3.

The rule that explains it: a set of `k` people with a zero total can settle among themselves in `k - 1` payments, so if you can split the `n` people into `g` such sets, you need `n - g` payments, and `g` is as large as possible at the optimum. No smaller count is possible, because any settlement graph links people into connected pieces, and each piece must itself sum to zero.

### Step 3: exact, by backtracking

Settle the first unsettled person against someone of the opposite sign, pass their whole balance on to that person, and recurse. Try each choice and keep the best.

```ts
function settleMin(balance: number[]): Tx[] {
  const people = balance.map((b, i) => ({ i, b })).filter((p) => p.b !== 0);
  const b = people.map((p) => p.b);
  let best: Tx[] | null = null;
  const path: Tx[] = [];

  const go = (s: number): void => {
    while (s < b.length && b[s] === 0) s++;
    if (best && path.length >= best.length) return;            // prune: cannot beat the best found so far
    if (s === b.length) { best = [...path]; return; }
    const tried = new Set<number>();
    for (let k = s + 1; k < b.length; k++) {
      if (b[k] * b[s] >= 0 || tried.has(b[k])) continue;       // opposite signs only; skip duplicate balances
      tried.add(b[k]);
      const amount = Math.abs(b[s]);                           // s settles its whole balance with k
      const debtor = b[s] < 0 ? s : k;
      const creditor = b[s] < 0 ? k : s;
      path.push({ from: people[debtor].i, to: people[creditor].i, amount });
      const saved = [b[s], b[k]];
      b[k] += b[s];
      b[s] = 0;
      go(s + 1);
      [b[s], b[k]] = saved;
      path.pop();
    }
  };

  go(0);
  return best ?? [];
}
```

The payment amount is the whole balance of the person being settled, so an intermediate person may receive more than they are owed and pass the rest on in a later payment; the **count** is the minimum and the balances all end at zero (I applied the payments and checked). If you want each payment capped at what the debtor owes, post-process, or use the greedy form inside each zero-sum group once you have found the groups.

I ran this against a bitmask DP on 300 random groups of 2 to 9 people: the counts matched, and every result brought all balances to zero. With 11 people it took about 50 ms. With 18 people it did not finish within a couple of minutes, so backtracking is for small groups.

### Step 4: exact, by bitmask DP over subsets

For `n` non-zero balances, let `sum[mask]` be the total of the people in `mask`, and `dp[mask]` the maximum number of disjoint zero-sum groups inside `mask`. Adding one more person either completes a zero-sum group or not.

```ts
function minTransactions(bal: number[]): number {
  const v = bal.filter((b) => b !== 0);
  const n = v.length;
  if (n === 0) return 0;
  const full = (1 << n) - 1;
  const sum = new Array<number>(1 << n).fill(0);
  for (let m = 1; m <= full; m++) {
    const low = m & -m;                                    // lowest set bit
    sum[m] = sum[m ^ low] + v[31 - Math.clz32(low)];       // add that person's balance
  }
  const dp = new Array<number>(1 << n).fill(0);
  for (let m = 1; m <= full; m++) {
    let best = 0;
    for (let i = 0; i < n; i++) if (m & (1 << i)) best = Math.max(best, dp[m ^ (1 << i)]);
    dp[m] = best + (sum[m] === 0 ? 1 : 0);                 // if the whole mask sums to zero, it closes a group
  }
  return n - dp[full];
}
```

Time O(2^n * n), memory O(2^n), practical up to roughly 20 people. It returns the **count**; to get actual payments, find the groups (follow the DP choices) and settle each group greedily with `k - 1` payments.

### What an interviewer wants to hear

1. Reduce to net balances (and why the original who-owes-whom does not matter).
2. Give the greedy solution with the `n - 1` bound, and its complexity.
3. Admit it is not always minimal, with a small counterexample.
4. Explain the zero-sum subgroup characterization, and that the exact problem is NP-hard (it embeds subset sum / partition), so you use backtracking or bitmask DP for small `n`.
5. Mention practical shortcuts: cancel equal and opposite balances first, ignore tiny residuals under one unit, and settle per currency.

### Product reality

Real expense apps rarely compute the true minimum: people care that the numbers are correct and few, not that the count is provably smallest. Most use a greedy simplification and let the user accept or ignore it. See the Splitwise design questions for where this runs in the system (asynchronously, cached per group version).

### References

- [LeetCode 465: Optimal Account Balancing](https://leetcode.com/problems/optimal-account-balancing/)
- [Wikipedia: Subset sum problem](https://en.wikipedia.org/wiki/Subset_sum_problem)

Appears in an interview write-up shared online (second-hand; source unverified). The explanation and code are my own; the greedy, backtracking and bitmask versions were run and cross-checked on random inputs.

## Find the first non-repeating character in a string: counting, one pass versus two, Unicode and streams
<!--
id: algo-first-non-repeating-char
level: junior
tags: dsa, strings, hash map, counting, unicode, complexity
minutes: 15
-->

> [!PROMPT]
> Find the first non-repeating character in a string. For `"aabbcddee"` the answer is `"c"`. What do you return when every character repeats? What are the time and space costs, and what changes for Unicode or a stream of characters?

> [!HINT]
> - You need to know how many times each character occurs before you can decide.
> - Then which pass decides "first"?
> - What does `"😀".length` return?

> [!TLDR]
> Count the occurrences of every character in one pass with a hash map, then scan the string again from the left and return the first character whose count is 1. That is O(n) time and O(k) space, where k is the number of distinct characters (bounded by the alphabet, so effectively constant for ASCII). Decide up front what "none" returns (`null`, an empty string or `-1`), say that comparison is case sensitive unless told otherwise, and iterate by code point (`for...of`), because indexing a JavaScript string splits characters outside the basic plane, such as emoji, into two halves. For a stream, keep counts and a queue of candidates and discard from the front while the front is repeated.

### The two-pass solution

```ts
function firstUniqueChar(s: string): string | null {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);   // pass 1: count
  for (const ch of s) if (counts.get(ch) === 1) return ch;          // pass 2: first with count 1
  return null;
}

firstUniqueChar('aabbcddee'); // 'c'
firstUniqueChar('swiss');     // 'w'
firstUniqueChar('aabb');      // null
firstUniqueChar('');          // null
firstUniqueChar('aAbB');      // 'a' (case sensitive)
```

The second pass walks the original string, not the map, so "first" means first in the input. (A `Map` also preserves insertion order, so you could scan the map instead; scanning the string is the clearer statement of the requirement.)

### Unicode

`for...of` iterates code points. Indexing with `s[i]` iterates UTF-16 code units, and `'😀'.length` is 2:

```ts
firstUniqueChar('😀😀🙂');   // '🙂'

// the index-based version counts each emoji's two halves separately and returns a lone surrogate
function naive(s: string) {
  const c: Record<string, number> = {};
  for (let i = 0; i < s.length; i++) c[s[i]] = (c[s[i]] ?? 0) + 1;
  for (let i = 0; i < s.length; i++) if (c[s[i]] === 1) return s[i];
  return null;
}
```

I ran both: the `for...of` version returned `🙂`, and the index version did not. If "character" must mean what a user sees (an emoji with a skin-tone modifier, or a letter with a combining accent), use `Intl.Segmenter` for grapheme clusters, and say so as a follow-up, not before it is asked.

### One pass over the data, returning the index

```ts
function firstUniqueIndex(s: string): number {
  const seen = new Map<string, number>();               // char -> its index, or -1 once repeated
  [...s].forEach((ch, i) => seen.set(ch, seen.has(ch) ? -1 : i));
  let best = -1;
  for (const idx of seen.values()) if (idx !== -1 && (best === -1 || idx < best)) best = idx;
  return best;
}
```

This still makes two passes in effect (over the string, then over the distinct characters), so it is the same O(n) with a smaller second pass, which matters only for a very long string with few distinct characters.

### A stream: first unique so far

```ts
function* firstUniqueStream(chars: Iterable<string>) {
  const counts = new Map<string, number>();
  const order: string[] = [];                            // candidates in arrival order
  let head = 0;
  for (const ch of chars) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
    if (counts.get(ch) === 1) order.push(ch);
    while (head < order.length && counts.get(order[head])! > 1) head++;   // drop repeated candidates from the front
    yield head < order.length ? order[head] : null;
  }
}

[...firstUniqueStream('aabc')]; // ['a', null, 'b', 'b']
```

Each character is pushed once and skipped at most once, so the whole stream costs O(n) total, O(1) amortized per character.

### Complexity and edge cases

- Time O(n), space O(k) with k distinct characters. Mention that for lowercase ASCII only, a fixed array of 26 counters is faster and uses constant space.
- Empty string, all characters repeated, a single character, and the unique character being the last one (a one-million-character string with the unique one at the end took well under a second).
- Whitespace and punctuation count as characters unless you are told to ignore them.
- Do not use `indexOf(ch) === lastIndexOf(ch)` for every character as the main answer: it is O(n squared). It is fine to mention as the brute force.

### Follow-ups

- **"Return the index instead?"** Same approach, or the `firstUniqueIndex` above.
- **"Case insensitive?"** Lowercase (or `toLocaleLowerCase`) for counting, but return the original character.
- **"Do it in one pass?"** Store index-or-repeated per character, as above.
- **"What about a stream you cannot read twice?"** The queue version.

### References

- [MDN: String iterator (code points)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/Symbol.iterator)
- [MDN: Intl.Segmenter](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter)
- [LeetCode 387: First Unique Character in a String](https://leetcode.com/problems/first-unique-character-in-a-string/)

Appears in an interview write-up shared online (second-hand; source unverified). The explanation and code are my own and were run in Node.

## Find the second largest element in an array: one pass, duplicates, edge cases and the k-th largest generalization
<!--
id: algo-second-largest-element
level: junior
tags: dsa, arrays, single pass, edge cases, sorting, heap, k-th largest
minutes: 15
-->

> [!PROMPT]
> Find the second largest element in an array. What should `[9, 9, 7]` return, and `[4, 4, 4]` or `[1]`? Can you do it in one pass without sorting? How would you generalize to the k-th largest?

> [!HINT]
> - Keep two variables as you scan. What happens to them when a new maximum arrives?
> - Decide what "second largest" means with duplicates: second distinct value, or second element in sorted order?
> - Which initial value is safe for negative numbers?

> [!TLDR]
> Scan once while tracking the largest and second largest distinct values: if a value beats the largest, the old largest becomes the second; otherwise, if it is smaller than the largest and bigger than the second, it replaces the second. That is O(n) time and O(1) space, against O(n log n) for sorting. Clarify the duplicates rule first (here the second largest distinct value, so `[9, 9, 7]` gives 7), start from `-Infinity` (not 0, which breaks for negative numbers), and return `null` when fewer than two distinct values exist. For the k-th largest distinct value, keep a min-heap of size k, giving O(n log k).

### One pass

```ts
function secondLargest(a: number[]): number | null {
  let first = -Infinity;
  let second = -Infinity;
  for (const x of a) {
    if (x > first) {            // new maximum: the old maximum moves down
      second = first;
      first = x;
    } else if (x < first && x > second) {   // between the two: strictly less than the max, so duplicates of the max are ignored
      second = x;
    }
  }
  return second === -Infinity ? null : second;
}

secondLargest([5, 3, 9, 7]);    // 7
secondLargest([9, 9, 7]);       // 7  (duplicates of the maximum do not count)
secondLargest([4, 4, 4]);       // null (only one distinct value)
secondLargest([1]);             // null
secondLargest([]);              // null
secondLargest([-5, -1, -3]);    // -3 (works with negatives because we start from -Infinity)
secondLargest([3, 5, 5, 5, 4]); // 4
```

The `x < first` check is what makes the answer distinct. If instead the interviewer wants the second element in sorted order (`[9, 9, 7]` gives 9), change the second condition to `x <= first && x > second` after the new-maximum branch; ask which rule they mean before coding.

### Other ways, and why they are weaker

```ts
const bySort = (a: number[]) => [...new Set(a)].sort((x, y) => y - x)[1] ?? null;
```

Correct and short, but O(n log n) and it allocates. Two passes (find the max, then the max of everything smaller) is also O(n) and fine; the single pass is the one to show because it also works on a stream.

### Generalizing to the k-th largest distinct value

```ts
class MinHeap {
  private h: number[] = [];
  get size() { return this.h.length; }
  peek() { return this.h[0]; }
  push(x: number) {
    const h = this.h; h.push(x);
    for (let i = h.length - 1; i > 0; ) { const p = (i - 1) >> 1; if (h[p] <= h[i]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
  }
  pop() {
    const h = this.h; const top = h[0]; const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      for (let i = 0; ; ) {
        let m = i; const l = 2 * i + 1, r = l + 1;
        if (l < h.length && h[l] < h[m]) m = l;
        if (r < h.length && h[r] < h[m]) m = r;
        if (m === i) break;
        [h[m], h[i]] = [h[i], h[m]]; i = m;
      }
    }
    return top;
  }
}

function kthLargestDistinct(a: number[], k: number): number | null {
  const heap = new MinHeap();
  const inHeap = new Set<number>();
  for (const x of a) {
    if (inHeap.has(x)) continue;                          // keep values distinct
    if (heap.size < k) { heap.push(x); inHeap.add(x); }
    else if (x > heap.peek()) { inHeap.delete(heap.pop()); heap.push(x); inHeap.add(x); }
  }
  return heap.size === k ? heap.peek() : null;            // the heap's smallest of the top k is the k-th largest
}
```

O(n log k) time and O(k) space. For a one-off query on an in-memory array, quickselect gives O(n) on average.

### What I ran

500 random arrays (0 to 11 numbers, values from -5 to 4, so many duplicates and negatives) compared the single-pass function and the heap with `k = 2` against the sort-based reference: all matched; the heap with random `k` from 1 to 4 also matched the sorted distinct list. The edge cases above all returned the values shown.

### Edge cases to say out loud

- Empty array, one element, all equal: return `null` (or throw; state your choice and keep it consistent).
- Negative numbers and `-Infinity` itself: starting from `-Infinity` is safe, but an array that contains `-Infinity` as real data is ambiguous with "not found"; use `null` for the second variable if that matters.
- `NaN` makes every comparison false; reject it or filter it.
- Very large arrays: O(1) space matters, and the single pass works on a stream.
- Do not mutate the input (sorting in place would).

### Follow-ups

- **"Second smallest?"** Mirror the comparisons.
- **"Second largest in a stream?"** The same two variables.
- **"Top k elements, not just the k-th?"** The heap holds them; sort at the end.
- **"Second largest in a binary search tree?"** Reverse in-order traversal, or the parent of the rightmost node (or the rightmost node of its left subtree).

### References

- [MDN: Array.prototype.sort](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/sort)
- [LeetCode 215: Kth Largest Element in an Array](https://leetcode.com/problems/kth-largest-element-in-an-array/)

Appears in an interview write-up shared online (second-hand; source unverified). The explanation and code are my own; the single-pass function and the heap were checked against a sort-based reference on random arrays.
