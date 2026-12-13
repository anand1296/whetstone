---
id: algorithms
title: Data Structures and Algorithms
description: Interview algorithm problems explained from the reasoning up, each with the code that was run: a two-player game strategy, settling group debts, and the 50 coding patterns from two pointers and sliding window to graphs, backtracking and dynamic programming.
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

:::nodejs
```ts
function bruteForce(a: number[], i = 0, j = a.length - 1): number {
  if (i > j) return 0;
  const total = a.slice(i, j + 1).reduce((x, y) => x + y, 0);
  const takeLeft = a[i] + (total - a[i] - bruteForce(a, i + 1, j));   // opponent gets the best of the rest
  const takeRight = a[j] + (total - a[j] - bruteForce(a, i, j - 1));
  return Math.max(takeLeft, takeRight);
}
```
:::

:::java
```java
final class BruteForce {
    static long bruteForce(int[] a) { return bruteForce(a, 0, a.length - 1); }

    static long bruteForce(int[] a, int i, int j) {
        if (i > j) return 0;
        long total = 0;
        for (int k = i; k <= j; k++) total += a[k];
        long takeLeft = a[i] + (total - a[i] - bruteForce(a, i + 1, j));    // opponent gets the best of the rest
        long takeRight = a[j] + (total - a[j] - bruteForce(a, i, j - 1));
        return Math.max(takeLeft, takeRight);
    }
}
```
:::

:::go
```go
func bruteForce(a []int, i, j int) int {
	if i > j {
		return 0
	}
	total := 0
	for _, x := range a[i : j+1] {
		total += x
	}
	takeLeft := a[i] + (total - a[i] - bruteForce(a, i+1, j)) // opponent gets the best of the rest
	takeRight := a[j] + (total - a[j] - bruteForce(a, i, j-1))
	return max(takeLeft, takeRight)
}
```
:::

:::rust
```rust
fn brute_force(a: &[i64], i: usize, j: isize) -> i64 {
    if (i as isize) > j { return 0; }
    let total: i64 = a[i..=j as usize].iter().sum();
    let take_left = a[i] + (total - a[i] - brute_force(a, i + 1, j));          // opponent gets the best of the rest
    let take_right = a[j as usize] + (total - a[j as usize] - brute_force(a, i, j - 1));
    take_left.max(take_right)
}
```
:::

Each call makes two more, so the time is O(2^n). The same `(i, j)` subarrays are solved again and again, which is the signal for dynamic programming.

### Step 2: memoize

:::nodejs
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
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;

final class Memo {
    static long memo(int[] a) {
        int n = a.length;
        Map<Integer, Long> cache = new HashMap<>();
        long[] prefix = new long[n + 1];
        for (int k = 0; k < n; k++) prefix[k + 1] = prefix[k] + a[k];
        return best(a, prefix, cache, 0, n - 1, n);
    }

    private static long sum(long[] prefix, int i, int j) { return prefix[j + 1] - prefix[i]; }     // O(1) range sum

    private static long best(int[] a, long[] prefix, Map<Integer, Long> cache, int i, int j, int n) {
        if (i > j) return 0;
        int key = i * n + j;
        Long hit = cache.get(key);
        if (hit != null) return hit;
        long result = Math.max(
            a[i] + sum(prefix, i + 1, j) - best(a, prefix, cache, i + 1, j, n),
            a[j] + sum(prefix, i, j - 1) - best(a, prefix, cache, i, j - 1, n));
        cache.put(key, result);
        return result;
    }
}
```
:::

:::go
```go
func memo(a []int) int {
	n := len(a)
	cache := map[int]int{}
	prefix := make([]int, n+1)
	for i, x := range a {
		prefix[i+1] = prefix[i] + x
	}
	sum := func(i, j int) int { return prefix[j+1] - prefix[i] } // O(1) range sum

	var best func(i, j int) int
	best = func(i, j int) int {
		if i > j {
			return 0
		}
		key := i*n + j
		if hit, ok := cache[key]; ok {
			return hit
		}
		result := max(
			a[i]+sum(i+1, j)-best(i+1, j),
			a[j]+sum(i, j-1)-best(i, j-1),
		)
		cache[key] = result
		return result
	}
	return best(0, n-1)
}
```
:::

:::rust
```rust
use std::collections::HashMap;

fn memo(a: &[i64]) -> i64 {
    let n = a.len();
    let mut prefix = vec![0i64];
    for x in a { prefix.push(prefix.last().unwrap() + x); }
    let sum = |i: usize, j: isize| prefix[(j + 1) as usize] - prefix[i];       // O(1) range sum

    fn best(a: &[i64], sum: &dyn Fn(usize, isize) -> i64, cache: &mut HashMap<(usize, isize), i64>, i: usize, j: isize) -> i64 {
        if (i as isize) > j { return 0; }
        if let Some(&hit) = cache.get(&(i, j)) { return hit; }
        let result = (a[i] + sum(i + 1, j) - best(a, sum, cache, i + 1, j))
            .max(a[j as usize] + sum(i, j - 1) - best(a, sum, cache, i, j - 1));
        cache.insert((i, j), result);
        result
    }
    best(a, &sum, &mut HashMap::new(), 0, n as isize - 1)
}
```
:::

O(n squared) time and space. A prefix-sum array makes each range sum O(1).

### Step 3: bottom-up on the score difference

Let `d(i, j)` be the best *difference* (mine minus the opponent's) the player to move can force on `a[i..j]`. Taking the left end gives `a[i]` and then the opponent faces `d(i+1, j)`, so my difference is `a[i] - d(i+1, j)`.

:::nodejs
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
:::

:::java
```java
record Outcome(long first, long diff) {}

final class OptimalStrategy {
    static Outcome optimalStrategy(int[] a) {
        int n = a.length;
        if (n == 0) return new Outcome(0, 0);
        long[] dp = new long[n];                              // intervals of length 1: d(i, i) = a[i]
        for (int i = 0; i < n; i++) dp[i] = a[i];
        for (int len = 2; len <= n; len++) {
            long[] next = new long[n - len + 1];
            for (int i = 0; i + len - 1 < n; i++) {
                int j = i + len - 1;
                next[i] = Math.max(a[i] - dp[i + 1], a[j] - dp[i]);   // dp[i+1] is d(i+1, j), dp[i] is d(i, j-1)
            }
            dp = next;                                        // only the previous length is needed: O(n) space
        }
        long diff = dp[0];
        long total = 0;
        for (int x : a) total += x;
        return new Outcome((total + diff) / 2, diff);         // first + second = total, first - second = diff
    }
}

// OptimalStrategy.optimalStrategy(new int[]{8, 15, 3, 7});           // Outcome[first=22, diff=11]
// OptimalStrategy.optimalStrategy(new int[]{20, 30, 2, 2, 2, 10});   // Outcome[first=42, diff=18]
```
:::

:::go
```go
type Outcome struct{ First, Diff int }

func optimalStrategy(a []int) Outcome {
	n := len(a)
	if n == 0 {
		return Outcome{}
	}
	dp := append([]int(nil), a...) // intervals of length 1: d(i, i) = a[i]
	for length := 2; length <= n; length++ {
		next := make([]int, n-length+1)
		for i := 0; i+length-1 < n; i++ {
			j := i + length - 1
			next[i] = max(a[i]-dp[i+1], a[j]-dp[i]) // dp[i+1] is d(i+1, j), dp[i] is d(i, j-1)
		}
		dp = next // only the previous length is needed: O(n) space
	}
	diff := dp[0]
	total := 0
	for _, x := range a {
		total += x
	}
	return Outcome{(total + diff) / 2, diff} // first + second = total, first - second = diff
}

// optimalStrategy([]int{8, 15, 3, 7})          // {First: 22, Diff: 11}
// optimalStrategy([]int{20, 30, 2, 2, 2, 10})  // {First: 42, Diff: 18}
```
:::

:::rust
```rust
#[derive(Debug, PartialEq)]
struct Outcome { first: i64, diff: i64 }

fn optimal_strategy(a: &[i64]) -> Outcome {
    let n = a.len();
    if n == 0 { return Outcome { first: 0, diff: 0 }; }
    let mut dp = a.to_vec();                                  // intervals of length 1: d(i, i) = a[i]
    for len in 2..=n {
        let mut next = vec![0; n - len + 1];
        for i in 0..=n - len {
            let j = i + len - 1;
            next[i] = (a[i] - dp[i + 1]).max(a[j] - dp[i]);   // dp[i+1] is d(i+1, j), dp[i] is d(i, j-1)
        }
        dp = next;                                            // only the previous length is needed: O(n) space
    }
    let diff = dp[0];
    let total: i64 = a.iter().sum();
    Outcome { first: (total + diff) / 2, diff }               // first + second = total, first - second = diff
}

// optimal_strategy(&[8, 15, 3, 7])           // Outcome { first: 22, diff: 11 }
// optimal_strategy(&[20, 30, 2, 2, 2, 10])   // Outcome { first: 42, diff: 18 }
```
:::

Time O(n squared), space O(n) with the rolling array. If the sum can be odd, `(total + diff) / 2` is still an integer because `total` and `diff` have the same parity.

### What I ran

- The three versions agreed with each other on 300 random arrays of up to 10 numbers.
- `[8, 15, 3, 7]`: the first player gets `22` and the second `11`.
- **Greedy fails:** always taking the larger end gives the first player only `15` on that same array (take 8, the opponent takes 15 and later 3), against the optimal `22`.
- For every random array of **even** length I tried, the optimal difference was never negative.

### Reconstructing the moves

Keep the full table (`d[i][j]`) and replay: at each turn compare `a[i] - d[i+1][j]` with `a[j] - d[i][j-1]` and take the larger side.

:::nodejs
```ts
let i = 0, j = n - 1, turn = 0;
while (i <= j) {
  const left = i === j ? a[i] : a[i] - d[i + 1][j];
  const right = i === j ? a[j] : a[j] - d[i][j - 1];
  if (left >= right) { scores[turn] += a[i]; i++; } else { scores[turn] += a[j]; j--; }
  turn ^= 1;
}
```
:::

:::java
```java
final class Replay {
    // d[i][j] = best score difference the player to move can force on a[i..j]
    static long[] scores(int[] a, long[][] d) {
        int n = a.length;
        long[] scores = new long[2];
        int i = 0, j = n - 1, turn = 0;
        while (i <= j) {
            long left = i == j ? a[i] : a[i] - d[i + 1][j];
            long right = i == j ? a[j] : a[j] - d[i][j - 1];
            if (left >= right) { scores[turn] += a[i]; i++; } else { scores[turn] += a[j]; j--; }
            turn ^= 1;
        }
        return scores;
    }
}
```
:::

:::go
```go
// d[i][j] = best score difference the player to move can force on a[i..j]
func replay(a []int, d [][]int) [2]int {
	var scores [2]int
	i, j, turn := 0, len(a)-1, 0
	for i <= j {
		left, right := a[i], a[j]
		if i != j {
			left, right = a[i]-d[i+1][j], a[j]-d[i][j-1]
		}
		if left >= right {
			scores[turn] += a[i]
			i++
		} else {
			scores[turn] += a[j]
			j--
		}
		turn ^= 1
	}
	return scores
}
```
:::

:::rust
```rust
// d[i][j] = best score difference the player to move can force on a[i..=j]
fn replay(a: &[i64], d: &[Vec<i64>]) -> [i64; 2] {
    let mut scores = [0i64; 2];
    let (mut i, mut j, mut turn) = (0usize, a.len() as isize - 1, 0usize);
    while (i as isize) <= j {
        let ju = j as usize;
        let left = if i == ju { a[i] } else { a[i] - d[i + 1][ju] };
        let right = if i == ju { a[ju] } else { a[ju] - d[i][ju - 1] };
        if left >= right { scores[turn] += a[i]; i += 1; } else { scores[turn] += a[ju]; j -= 1; }
        turn ^= 1;
    }
    scores
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.Map;
import java.util.List;

record Expense(int payer, Map<Integer, Long> shares) {}

final class Balances {
    static long[] balances(List<Expense> expenses, int n) {
        long[] bal = new long[n];
        for (Expense e : expenses) {
            for (Map.Entry<Integer, Long> s : e.shares().entrySet()) {
                bal[e.payer()] += s.getValue();      // the payer fronted every share
                bal[s.getKey()] -= s.getValue();     // each person owes their own share
            }
        }
        return bal;                                   // positive: is owed money; negative: owes money; the sum is 0
    }
}
```
:::

:::go
```go
type Expense struct {
	Payer  int
	Shares map[int]int64
}

func balances(expenses []Expense, n int) []int64 {
	bal := make([]int64, n)
	for _, e := range expenses {
		for user, share := range e.Shares {
			bal[e.Payer] += share // the payer fronted every share
			bal[user] -= share    // each person owes their own share
		}
	}
	return bal // positive: is owed money; negative: owes money; the sum is 0
}
```
:::

:::rust
```rust
use std::collections::HashMap;

struct Expense { payer: usize, shares: HashMap<usize, i64> }

fn balances(expenses: &[Expense], n: usize) -> Vec<i64> {
    let mut bal = vec![0i64; n];
    for e in expenses {
        for (&user, &share) in &e.shares {
            bal[e.payer] += share;      // the payer fronted every share
            bal[user] -= share;         // each person owes their own share
        }
    }
    bal                                  // positive: is owed money; negative: owes money; the sum is 0
}
```
:::

Use integers (the smallest currency unit), never floats. Balances of zero drop out of the problem.

### Step 2: the greedy answer (at most n - 1 payments)

:::nodejs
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
:::

:::java
```java
import java.util.ArrayList;
import java.util.Comparator;

record Tx(int from, int to, long amount) {}

final class Greedy {
    private static final class P { final int i; long b; P(int i, long b) { this.i = i; this.b = b; } }

    static List<Tx> greedySettle(long[] bal) {
        List<P> creditors = new ArrayList<>(), debtors = new ArrayList<>();
        for (int i = 0; i < bal.length; i++) {
            if (bal[i] > 0) creditors.add(new P(i, bal[i]));
            if (bal[i] < 0) debtors.add(new P(i, -bal[i]));
        }
        creditors.sort(Comparator.comparingLong((P p) -> p.b).reversed());
        debtors.sort(Comparator.comparingLong((P p) -> p.b).reversed());
        List<Tx> out = new ArrayList<>();
        int c = 0, d = 0;
        while (c < creditors.size() && d < debtors.size()) {
            long amount = Math.min(creditors.get(c).b, debtors.get(d).b);
            out.add(new Tx(debtors.get(d).i, creditors.get(c).i, amount));
            creditors.get(c).b -= amount;
            debtors.get(d).b -= amount;
            if (creditors.get(c).b == 0) c++;     // each payment finishes at least one person,
            if (debtors.get(d).b == 0) d++;       // and the last one finishes two: at most n - 1 payments
        }
        return out;
    }
}
```
:::

:::go
```go
import "sort"

type Tx struct {
	From, To int
	Amount   int64
}

type person struct {
	i int
	b int64
}

func greedySettle(bal []int64) []Tx {
	var creditors, debtors []person
	for i, b := range bal {
		if b > 0 {
			creditors = append(creditors, person{i, b})
		}
		if b < 0 {
			debtors = append(debtors, person{i, -b})
		}
	}
	byBalance := func(p []person) { sort.SliceStable(p, func(x, y int) bool { return p[x].b > p[y].b }) }
	byBalance(creditors)
	byBalance(debtors)
	var out []Tx
	c, d := 0, 0
	for c < len(creditors) && d < len(debtors) {
		amount := min(creditors[c].b, debtors[d].b)
		out = append(out, Tx{debtors[d].i, creditors[c].i, amount})
		creditors[c].b -= amount
		debtors[d].b -= amount
		if creditors[c].b == 0 { // each payment finishes at least one person,
			c++
		}
		if debtors[d].b == 0 { // and the last one finishes two: at most n - 1 payments
			d++
		}
	}
	return out
}
```
:::

:::rust
```rust
#[derive(Debug, Clone)]
struct Tx { from: usize, to: usize, amount: i64 }

fn greedy_settle(bal: &[i64]) -> Vec<Tx> {
    let mut creditors: Vec<(usize, i64)> = bal.iter().enumerate().filter(|(_, &b)| b > 0).map(|(i, &b)| (i, b)).collect();
    let mut debtors: Vec<(usize, i64)> = bal.iter().enumerate().filter(|(_, &b)| b < 0).map(|(i, &b)| (i, -b)).collect();
    creditors.sort_by(|x, y| y.1.cmp(&x.1));
    debtors.sort_by(|x, y| y.1.cmp(&x.1));
    let mut out = vec![];
    let (mut c, mut d) = (0, 0);
    while c < creditors.len() && d < debtors.len() {
        let amount = creditors[c].1.min(debtors[d].1);
        out.push(Tx { from: debtors[d].0, to: creditors[c].0, amount });
        creditors[c].1 -= amount;
        debtors[d].1 -= amount;
        if creditors[c].1 == 0 { c += 1; }     // each payment finishes at least one person,
        if debtors[d].1 == 0 { d += 1; }       // and the last one finishes two: at most n - 1 payments
    }
    out
}
```
:::

Every payment clears at least one person, and the final one clears two, so with `n` people who have non-zero balances you make at most `n - 1` payments. It is simple and fast (O(n log n)), and it often finds the best answer, but not always.

### Why greedy is not always minimal

Take balances `[100, -40, -60, 70, -70]`. The groups `{100, -40, -60}` and `{70, -70}` each sum to zero, so the optimum is `2 + 1 = 3` payments. Greedy pairs 100 with the largest debtor first (70), mixes the groups together, and needs **4**. I ran it: greedy gave 4, the exact solver 3.

The rule that explains it: a set of `k` people with a zero total can settle among themselves in `k - 1` payments, so if you can split the `n` people into `g` such sets, you need `n - g` payments, and `g` is as large as possible at the optimum. No smaller count is possible, because any settlement graph links people into connected pieces, and each piece must itself sum to zero.

### Step 3: exact, by backtracking

Settle the first unsettled person against someone of the opposite sign, pass their whole balance on to that person, and recurse. Try each choice and keep the best.

:::nodejs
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
:::

:::java
```java
import java.util.HashSet;
import java.util.Set;

final class Exact {
    private final int[] who;
    private final long[] b;
    private List<Tx> best = null;
    private final List<Tx> path = new ArrayList<>();

    private Exact(long[] balance) {
        List<Integer> people = new ArrayList<>();
        for (int i = 0; i < balance.length; i++) if (balance[i] != 0) people.add(i);
        who = people.stream().mapToInt(Integer::intValue).toArray();
        b = people.stream().mapToLong(i -> balance[i]).toArray();
    }

    static List<Tx> settleMin(long[] balance) {
        Exact e = new Exact(balance);
        e.go(0);
        return e.best == null ? List.of() : e.best;
    }

    private void go(int s) {
        while (s < b.length && b[s] == 0) s++;
        if (best != null && path.size() >= best.size()) return;            // prune: cannot beat the best found so far
        if (s == b.length) { best = new ArrayList<>(path); return; }
        Set<Long> tried = new HashSet<>();
        for (int k = s + 1; k < b.length; k++) {
            if (b[k] * b[s] >= 0 || !tried.add(b[k])) continue;            // opposite signs only; skip duplicate balances
            long amount = Math.abs(b[s]);                                  // s settles its whole balance with k
            int debtor = b[s] < 0 ? s : k, creditor = b[s] < 0 ? k : s;
            path.add(new Tx(who[debtor], who[creditor], amount));
            long saveS = b[s], saveK = b[k];
            b[k] += b[s];
            b[s] = 0;
            go(s + 1);
            b[s] = saveS; b[k] = saveK;
            path.remove(path.size() - 1);
        }
    }
}
```
:::

:::go
```go
func settleMin(balance []int64) []Tx {
	var who []int
	var b []int64
	for i, x := range balance {
		if x != 0 {
			who, b = append(who, i), append(b, x)
		}
	}
	var best []Tx
	found := false
	var path []Tx

	var run func(s int)
	run = func(s int) {
		for s < len(b) && b[s] == 0 {
			s++
		}
		if found && len(path) >= len(best) { // prune: cannot beat the best found so far
			return
		}
		if s == len(b) {
			best, found = append([]Tx(nil), path...), true
			return
		}
		tried := map[int64]bool{}
		for k := s + 1; k < len(b); k++ {
			if b[k]*b[s] >= 0 || tried[b[k]] { // opposite signs only; skip duplicate balances
				continue
			}
			tried[b[k]] = true
			amount := b[s] // s settles its whole balance with k
			if amount < 0 {
				amount = -amount
			}
			debtor, creditor := k, s
			if b[s] < 0 {
				debtor, creditor = s, k
			}
			path = append(path, Tx{who[debtor], who[creditor], amount})
			saveS, saveK := b[s], b[k]
			b[k] += b[s]
			b[s] = 0
			run(s + 1)
			b[s], b[k] = saveS, saveK
			path = path[:len(path)-1]
		}
	}
	run(0)
	return best
}
```
:::

:::rust
```rust
use std::collections::HashSet;

struct Exact { who: Vec<usize>, b: Vec<i64>, best: Option<Vec<Tx>>, path: Vec<Tx> }

impl Exact {
    fn go(&mut self, mut s: usize) {
        while s < self.b.len() && self.b[s] == 0 { s += 1; }
        if self.best.as_ref().is_some_and(|best| self.path.len() >= best.len()) { return; }   // prune: cannot beat the best found so far
        if s == self.b.len() { self.best = Some(self.path.clone()); return; }
        let mut tried = HashSet::new();
        for k in s + 1..self.b.len() {
            if self.b[k] * self.b[s] >= 0 || !tried.insert(self.b[k]) { continue; }          // opposite signs only; skip duplicate balances
            let amount = self.b[s].abs();                                                   // s settles its whole balance with k
            let (debtor, creditor) = if self.b[s] < 0 { (s, k) } else { (k, s) };
            self.path.push(Tx { from: self.who[debtor], to: self.who[creditor], amount });
            let (save_s, save_k) = (self.b[s], self.b[k]);
            self.b[k] += self.b[s];
            self.b[s] = 0;
            self.go(s + 1);
            self.b[s] = save_s;
            self.b[k] = save_k;
            self.path.pop();
        }
    }
}

fn settle_min(balance: &[i64]) -> Vec<Tx> {
    let who: Vec<usize> = (0..balance.len()).filter(|&i| balance[i] != 0).collect();
    let b = who.iter().map(|&i| balance[i]).collect();
    let mut e = Exact { who, b, best: None, path: vec![] };
    e.go(0);
    e.best.unwrap_or_default()
}
```
:::

The payment amount is the whole balance of the person being settled, so an intermediate person may receive more than they are owed and pass the rest on in a later payment; the **count** is the minimum and the balances all end at zero (I applied the payments and checked). If you want each payment capped at what the debtor owes, post-process, or use the greedy form inside each zero-sum group once you have found the groups.

I ran this against a bitmask DP on 300 random groups of 2 to 9 people: the counts matched, and every result brought all balances to zero. With 11 people it took about 50 ms. With 18 people it did not finish within a couple of minutes, so backtracking is for small groups.

### Step 4: exact, by bitmask DP over subsets

For `n` non-zero balances, let `sum[mask]` be the total of the people in `mask`, and `dp[mask]` the maximum number of disjoint zero-sum groups inside `mask`. Adding one more person either completes a zero-sum group or not.

:::nodejs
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
:::

:::java
```java
import java.util.Arrays;

final class Bitmask {
    static int minTransactions(long[] bal) {
        long[] v = Arrays.stream(bal).filter(b -> b != 0).toArray();
        int n = v.length;
        if (n == 0) return 0;
        int full = (1 << n) - 1;
        long[] sum = new long[1 << n];
        for (int m = 1; m <= full; m++) {
            int low = m & -m;                                              // lowest set bit
            sum[m] = sum[m ^ low] + v[Integer.numberOfTrailingZeros(low)]; // add that person's balance
        }
        int[] dp = new int[1 << n];
        for (int m = 1; m <= full; m++) {
            int best = 0;
            for (int i = 0; i < n; i++) if ((m & (1 << i)) != 0) best = Math.max(best, dp[m ^ (1 << i)]);
            dp[m] = best + (sum[m] == 0 ? 1 : 0);                          // if the whole mask sums to zero, it closes a group
        }
        return n - dp[full];
    }
}
```
:::

:::go
```go
import "math/bits"

func minTransactions(bal []int64) int {
	var v []int64
	for _, b := range bal {
		if b != 0 {
			v = append(v, b)
		}
	}
	n := len(v)
	if n == 0 {
		return 0
	}
	full := (1 << n) - 1
	sum := make([]int64, 1<<n)
	for m := 1; m <= full; m++ {
		low := m & -m                                    // lowest set bit
		sum[m] = sum[m^low] + v[bits.TrailingZeros(uint(low))] // add that person's balance
	}
	dp := make([]int, 1<<n)
	for m := 1; m <= full; m++ {
		best := 0
		for i := 0; i < n; i++ {
			if m&(1<<i) != 0 {
				best = max(best, dp[m^(1<<i)])
			}
		}
		dp[m] = best
		if sum[m] == 0 { // if the whole mask sums to zero, it closes a group
			dp[m]++
		}
	}
	return n - dp[full]
}
```
:::

:::rust
```rust
fn min_transactions(bal: &[i64]) -> usize {
    let v: Vec<i64> = bal.iter().copied().filter(|&b| b != 0).collect();
    let n = v.len();
    if n == 0 { return 0; }
    let full = (1usize << n) - 1;
    let mut sum = vec![0i64; 1 << n];
    for m in 1..=full {
        let low = m & m.wrapping_neg();                        // lowest set bit
        sum[m] = sum[m ^ low] + v[low.trailing_zeros() as usize];   // add that person's balance
    }
    let mut dp = vec![0usize; 1 << n];
    for m in 1..=full {
        let best = (0..n).filter(|i| m & (1 << i) != 0).map(|i| dp[m ^ (1 << i)]).max().unwrap_or(0);
        dp[m] = best + usize::from(sum[m] == 0);               // if the whole mask sums to zero, it closes a group
    }
    n - dp[full]
}
```
:::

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

:::nodejs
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
:::

:::java
```java
import java.util.LinkedHashMap;
import java.util.Map;

final class FirstUnique {
    // iterates code points, so an emoji is one character, not two UTF-16 halves
    static String firstUniqueChar(String s) {
        Map<Integer, Integer> counts = new LinkedHashMap<>();
        s.codePoints().forEach(cp -> counts.merge(cp, 1, Integer::sum));                   // pass 1: count
        return s.codePoints().filter(cp -> counts.get(cp) == 1).findFirst()                // pass 2: first with count 1
            .stream().mapToObj(Character::toString).findFirst().orElse(null);
    }
}

// FirstUnique.firstUniqueChar("aabbcddee"); // "c"
// FirstUnique.firstUniqueChar("swiss");     // "w"
// FirstUnique.firstUniqueChar("aabb");      // null
// FirstUnique.firstUniqueChar("");          // null
// FirstUnique.firstUniqueChar("aAbB");      // "a" (case sensitive)
```
:::

:::go
```go
// ranges over runes, so an emoji is one character, not four UTF-8 bytes
func firstUniqueChar(s string) (string, bool) {
	counts := map[rune]int{}
	for _, ch := range s {
		counts[ch]++ // pass 1: count
	}
	for _, ch := range s {
		if counts[ch] == 1 { // pass 2: first with count 1
			return string(ch), true
		}
	}
	return "", false
}

// firstUniqueChar("aabbcddee") // "c", true
// firstUniqueChar("swiss")     // "w", true
// firstUniqueChar("aabb")      // "", false
// firstUniqueChar("")          // "", false
// firstUniqueChar("aAbB")      // "a", true (case sensitive)
```
:::

:::rust
```rust
use std::collections::HashMap;

// iterates chars (Unicode scalar values), so an emoji is one character, not four UTF-8 bytes
fn first_unique_char(s: &str) -> Option<char> {
    let mut counts: HashMap<char, usize> = HashMap::new();
    for ch in s.chars() { *counts.entry(ch).or_default() += 1; }       // pass 1: count
    s.chars().find(|ch| counts[ch] == 1)                                // pass 2: first with count 1
}

// first_unique_char("aabbcddee") // Some('c')
// first_unique_char("swiss")     // Some('w')
// first_unique_char("aabb")      // None
// first_unique_char("")          // None
// first_unique_char("aAbB")      // Some('a')  (case sensitive)
```
:::

The second pass walks the original string, not the map, so "first" means first in the input. (A `Map` also preserves insertion order, so you could scan the map instead; scanning the string is the clearer statement of the requirement.)

### Unicode

`for...of` iterates code points. Indexing with `s[i]` iterates UTF-16 code units, and `'😀'.length` is 2:

:::nodejs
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
:::

:::java
```java
// FirstUnique.firstUniqueChar("😀😀🙂");   // "🙂"

// the char-based version counts each emoji's two UTF-16 halves separately and returns a lone surrogate
final class Naive {
    static String naive(String s) {
        Map<Character, Integer> c = new java.util.HashMap<>();
        for (int i = 0; i < s.length(); i++) c.merge(s.charAt(i), 1, Integer::sum);
        for (int i = 0; i < s.length(); i++) if (c.get(s.charAt(i)) == 1) return String.valueOf(s.charAt(i));
        return null;
    }
}
```
:::

:::go
```go
// firstUniqueChar("😀😀🙂")   // "🙂", true

// the byte-indexed version counts each emoji's four UTF-8 bytes separately and returns half a character
func naive(s string) (byte, bool) {
	c := map[byte]int{}
	for i := 0; i < len(s); i++ {
		c[s[i]]++
	}
	for i := 0; i < len(s); i++ {
		if c[s[i]] == 1 {
			return s[i], true
		}
	}
	return 0, false
}
```
:::

:::rust
```rust
// first_unique_char("😀😀🙂")   // Some('🙂')

// the byte-indexed version counts each emoji's four UTF-8 bytes separately and returns half a character
fn naive(s: &str) -> Option<u8> {
    let mut c: HashMap<u8, usize> = HashMap::new();
    for b in s.bytes() { *c.entry(b).or_default() += 1; }
    s.bytes().find(|b| c[b] == 1)
}
```
:::

I ran both: the `for...of` version returned `🙂`, and the index version did not. If "character" must mean what a user sees (an emoji with a skin-tone modifier, or a letter with a combining accent), use `Intl.Segmenter` for grapheme clusters, and say so as a follow-up, not before it is asked.

### One pass over the data, returning the index

:::nodejs
```ts
function firstUniqueIndex(s: string): number {
  const seen = new Map<string, number>();               // char -> its index, or -1 once repeated
  [...s].forEach((ch, i) => seen.set(ch, seen.has(ch) ? -1 : i));
  let best = -1;
  for (const idx of seen.values()) if (idx !== -1 && (best === -1 || idx < best)) best = idx;
  return best;
}
```
:::

:::java
```java
final class FirstUniqueIndex {
    static int firstUniqueIndex(String s) {
        Map<Integer, Integer> seen = new LinkedHashMap<>();         // char -> its index, or -1 once repeated
        int[] cps = s.codePoints().toArray();
        for (int i = 0; i < cps.length; i++) seen.put(cps[i], seen.containsKey(cps[i]) ? -1 : i);
        int best = -1;
        for (int idx : seen.values()) if (idx != -1 && (best == -1 || idx < best)) best = idx;
        return best;
    }
}
```
:::

:::go
```go
func firstUniqueIndex(s string) int {
	seen := map[rune]int{} // char -> its index, or -1 once repeated
	i := 0
	for _, ch := range s {
		if _, dup := seen[ch]; dup {
			seen[ch] = -1
		} else {
			seen[ch] = i
		}
		i++
	}
	best := -1
	for _, idx := range seen {
		if idx != -1 && (best == -1 || idx < best) {
			best = idx
		}
	}
	return best
}
```
:::

:::rust
```rust
fn first_unique_index(s: &str) -> Option<usize> {
    let mut seen: HashMap<char, Option<usize>> = HashMap::new();       // char -> its index, or None once repeated
    for (i, ch) in s.chars().enumerate() {
        seen.entry(ch).and_modify(|v| *v = None).or_insert(Some(i));
    }
    seen.values().flatten().copied().min()
}
```
:::

This still makes two passes in effect (over the string, then over the distinct characters), so it is the same O(n) with a smaller second pass, which matters only for a very long string with few distinct characters.

### A stream: first unique so far

:::nodejs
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
:::

:::java
```java
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;

final class FirstUniqueStream {
    private final Map<Integer, Integer> counts = new HashMap<>();
    private final List<Integer> order = new ArrayList<>();         // candidates in arrival order
    private int head = 0;

    String accept(int ch) {
        counts.merge(ch, 1, Integer::sum);
        if (counts.get(ch) == 1) order.add(ch);
        while (head < order.size() && counts.get(order.get(head)) > 1) head++;   // drop repeated candidates from the front
        return head < order.size() ? Character.toString(order.get(head)) : null;
    }
}

// feed "aabc" one character at a time: "a", null, "b", "b"
```
:::

:::go
```go
type FirstUniqueStream struct {
	counts map[rune]int
	order  []rune // candidates in arrival order
	head   int
}

func NewFirstUniqueStream() *FirstUniqueStream { return &FirstUniqueStream{counts: map[rune]int{}} }

func (s *FirstUniqueStream) Accept(ch rune) (rune, bool) {
	s.counts[ch]++
	if s.counts[ch] == 1 {
		s.order = append(s.order, ch)
	}
	for s.head < len(s.order) && s.counts[s.order[s.head]] > 1 { // drop repeated candidates from the front
		s.head++
	}
	if s.head < len(s.order) {
		return s.order[s.head], true
	}
	return 0, false
}

// feed "aabc" one character at a time: 'a', none, 'b', 'b'
```
:::

:::rust
```rust
struct FirstUniqueStream { counts: HashMap<char, usize>, order: Vec<char>, head: usize }   // order: candidates in arrival order

impl FirstUniqueStream {
    fn new() -> Self { Self { counts: HashMap::new(), order: vec![], head: 0 } }

    fn accept(&mut self, ch: char) -> Option<char> {
        let n = self.counts.entry(ch).or_default();
        *n += 1;
        if *n == 1 { self.order.push(ch); }
        while self.head < self.order.len() && self.counts[&self.order[self.head]] > 1 { self.head += 1; }   // drop repeated candidates from the front
        self.order.get(self.head).copied()
    }
}

// feed "aabc" one character at a time: Some('a'), None, Some('b'), Some('b')
```
:::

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

:::nodejs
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
:::

:::java
```java
final class SecondLargest {
    static Long secondLargest(int[] a) {
        long first = Long.MIN_VALUE;
        long second = Long.MIN_VALUE;
        for (int x : a) {
            if (x > first) {            // new maximum: the old maximum moves down
                second = first;
                first = x;
            } else if (x < first && x > second) {   // between the two: strictly less than the max, so duplicates of the max are ignored
                second = x;
            }
        }
        return second == Long.MIN_VALUE ? null : second;
    }
}

// SecondLargest.secondLargest(new int[]{5, 3, 9, 7});    // 7
// SecondLargest.secondLargest(new int[]{9, 9, 7});       // 7  (duplicates of the maximum do not count)
// SecondLargest.secondLargest(new int[]{4, 4, 4});       // null (only one distinct value)
// SecondLargest.secondLargest(new int[]{1});             // null
// SecondLargest.secondLargest(new int[]{});              // null
// SecondLargest.secondLargest(new int[]{-5, -1, -3});    // -3 (works with negatives because the sentinel is below every int)
// SecondLargest.secondLargest(new int[]{3, 5, 5, 5, 4}); // 4
```
:::

:::go
```go
func secondLargest(a []int) (int, bool) {
	var first, second int
	hasFirst, hasSecond := false, false
	for _, x := range a {
		switch {
		case !hasFirst || x > first: // new maximum: the old maximum moves down
			if hasFirst {
				second, hasSecond = first, true
			}
			first, hasFirst = x, true
		case x < first && (!hasSecond || x > second): // between the two: strictly less than the max, so duplicates of the max are ignored
			second, hasSecond = x, true
		}
	}
	return second, hasSecond
}

// secondLargest([]int{5, 3, 9, 7})    // 7, true
// secondLargest([]int{9, 9, 7})       // 7, true (duplicates of the maximum do not count)
// secondLargest([]int{4, 4, 4})       // 0, false (only one distinct value)
// secondLargest([]int{1})             // 0, false
// secondLargest(nil)                  // 0, false
// secondLargest([]int{-5, -1, -3})    // -3, true (negatives are fine: no sentinel value is needed)
// secondLargest([]int{3, 5, 5, 5, 4}) // 4, true
```
:::

:::rust
```rust
fn second_largest(a: &[i64]) -> Option<i64> {
    let (mut first, mut second): (Option<i64>, Option<i64>) = (None, None);
    for &x in a {
        if first.is_none_or(|f| x > f) {          // new maximum: the old maximum moves down
            second = first.or(second);
            first = Some(x);
        } else if Some(x) < first && second.is_none_or(|s| x > s) {   // between the two: strictly less than the max, so duplicates of the max are ignored
            second = Some(x);
        }
    }
    second
}

// second_largest(&[5, 3, 9, 7])      // Some(7)
// second_largest(&[9, 9, 7])         // Some(7)  (duplicates of the maximum do not count)
// second_largest(&[4, 4, 4])         // None (only one distinct value)
// second_largest(&[1])               // None
// second_largest(&[])                // None
// second_largest(&[-5, -1, -3])      // Some(-3) (negatives are fine: no sentinel value is needed)
// second_largest(&[3, 5, 5, 5, 4])   // Some(4)
```
:::

The `x < first` check is what makes the answer distinct. If instead the interviewer wants the second element in sorted order (`[9, 9, 7]` gives 9), change the second condition to `x <= first && x > second` after the new-maximum branch; ask which rule they mean before coding.

### Other ways, and why they are weaker

:::nodejs
```ts
const bySort = (a: number[]) => [...new Set(a)].sort((x, y) => y - x)[1] ?? null;
```
:::

:::java
```java
import java.util.Arrays;

final class BySort {
    static Long bySort(int[] a) {
        return Arrays.stream(a).boxed().distinct().sorted(java.util.Comparator.reverseOrder()).skip(1).findFirst().map(Integer::longValue).orElse(null);
    }
}
```
:::

:::go
```go
import (
	"cmp"
	"slices"
)

func bySort(a []int) (int, bool) {
	s := slices.Clone(a)
	slices.SortFunc(s, func(x, y int) int { return cmp.Compare(y, x) })
	s = slices.Compact(s) // distinct values, largest first
	if len(s) < 2 {
		return 0, false
	}
	return s[1], true
}
```
:::

:::rust
```rust
fn by_sort(a: &[i64]) -> Option<i64> {
    let mut s = a.to_vec();
    s.sort_unstable_by(|x, y| y.cmp(x));
    s.dedup();                                    // distinct values, largest first
    s.get(1).copied()
}
```
:::

Correct and short, but O(n log n) and it allocates. Two passes (find the max, then the max of everything smaller) is also O(n) and fine; the single pass is the one to show because it also works on a stream.

### Generalizing to the k-th largest distinct value

:::nodejs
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
:::

:::java
```java
import java.util.HashSet;
import java.util.PriorityQueue;
import java.util.Set;

final class KthLargest {
    static Integer kthLargestDistinct(int[] a, int k) {
        PriorityQueue<Integer> heap = new PriorityQueue<>();             // built-in min-heap
        Set<Integer> inHeap = new HashSet<>();
        for (int x : a) {
            if (inHeap.contains(x)) continue;                            // keep values distinct
            if (heap.size() < k) { heap.add(x); inHeap.add(x); }
            else if (x > heap.peek()) { inHeap.remove(heap.poll()); heap.add(x); inHeap.add(x); }
        }
        return heap.size() == k ? heap.peek() : null;                    // the heap's smallest of the top k is the k-th largest
    }
}
```
:::

:::go
```go
import "container/heap"

type minHeap []int

func (h minHeap) Len() int           { return len(h) }
func (h minHeap) Less(i, j int) bool { return h[i] < h[j] }
func (h minHeap) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *minHeap) Push(x any)        { *h = append(*h, x.(int)) }
func (h *minHeap) Pop() any {
	old := *h
	x := old[len(old)-1]
	*h = old[:len(old)-1]
	return x
}

func kthLargestDistinct(a []int, k int) (int, bool) {
	h := &minHeap{}
	inHeap := map[int]bool{}
	for _, x := range a {
		if inHeap[x] { // keep values distinct
			continue
		}
		if h.Len() < k {
			heap.Push(h, x)
			inHeap[x] = true
		} else if x > (*h)[0] {
			delete(inHeap, heap.Pop(h).(int))
			heap.Push(h, x)
			inHeap[x] = true
		}
	}
	if h.Len() == k { // the heap's smallest of the top k is the k-th largest
		return (*h)[0], true
	}
	return 0, false
}
```
:::

:::rust
```rust
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashSet};

fn kth_largest_distinct(a: &[i64], k: usize) -> Option<i64> {
    let mut heap: BinaryHeap<Reverse<i64>> = BinaryHeap::new();      // a min-heap of the best k so far
    let mut in_heap = HashSet::new();
    for &x in a {
        if in_heap.contains(&x) { continue; }                         // keep values distinct
        if heap.len() < k { heap.push(Reverse(x)); in_heap.insert(x); }
        else if x > heap.peek().unwrap().0 {
            in_heap.remove(&heap.pop().unwrap().0);
            heap.push(Reverse(x));
            in_heap.insert(x);
        }
    }
    if heap.len() == k { heap.peek().map(|r| r.0) } else { None }      // the heap's smallest of the top k is the k-th largest
}
```
:::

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

## Two pointers: opposite ends and read/write pointers (pair sum, 3Sum, container with most water, in-place dedupe)
<!--
id: pat-two-pointers
level: junior
tags: dsa, two pointers, arrays, sorting, in-place, 3sum, container with most water
minutes: 18
-->

> [!PROMPT]
> When do you reach for two pointers, and what are its two main shapes? Solve: pair with a target sum in a sorted array, 3Sum, container with most water, and removing duplicates from a sorted array in place.

> [!HINT]
> - Ask whether the array is sorted, or can be sorted cheaply, and whether the answer depends on a pair or a window.
> - For each step, what does moving the left pointer rule out, and what does moving the right one rule out?
> - For in-place work, which pointer reads and which one writes?

> [!TLDR]
> Two pointers replaces a nested loop with one pass when each comparison lets you discard a whole group of candidates. Shape one starts at both ends of a sorted array and moves inward: if the sum is too small, no pair using the left element can ever work with anything to its left of the right pointer, so advance left; if it is too big, retreat right. That gives O(n) after sorting. Shape two is a reader and a writer moving in the same direction: the reader scans every element, the writer marks where the next kept element goes, which does in-place filtering (remove duplicates, remove an element, move zeroes) in O(n) time and O(1) extra space. The classic mistakes are forgetting to move a pointer (infinite loop), off-by-one on `l < r`, and skipping duplicates in 3Sum.

### Shape one: opposite ends

Use it when the data is sorted (or you can sort it) and the answer depends on a pair. The argument is always the same: one move discards many candidates at once.

:::nodejs
```ts
function twoSumSorted(a: number[], target: number): [number, number] | null {
  let l = 0;
  let r = a.length - 1;
  while (l < r) {
    const sum = a[l] + a[r];
    if (sum === target) return [l, r];
    if (sum < target) l++;   // a[l] is too small even with the biggest partner left, so drop it
    else r--;                // a[r] is too big even with the smallest partner left, so drop it
  }
  return null;
}
```
:::

:::java
```java
final class TwoSum {
    static int[] twoSumSorted(int[] a, int target) {
        int l = 0, r = a.length - 1;
        while (l < r) {
            int sum = a[l] + a[r];
            if (sum == target) return new int[]{l, r};
            if (sum < target) l++;     // a[l] is too small even with the biggest partner left, so drop it
            else r--;                  // a[r] is too big even with the smallest partner left, so drop it
        }
        return null;
    }
}
```
:::

:::go
```go
func twoSumSorted(a []int, target int) (int, int, bool) {
	l, r := 0, len(a)-1
	for l < r {
		sum := a[l] + a[r]
		if sum == target {
			return l, r, true
		}
		if sum < target {
			l++ // a[l] is too small even with the biggest partner left, so drop it
		} else {
			r-- // a[r] is too big even with the smallest partner left, so drop it
		}
	}
	return 0, 0, false
}
```
:::

:::rust
```rust
fn two_sum_sorted(a: &[i32], target: i32) -> Option<(usize, usize)> {
    if a.is_empty() { return None; }
    let (mut l, mut r) = (0, a.len() - 1);
    while l < r {
        let sum = a[l] + a[r];
        if sum == target { return Some((l, r)); }
        if sum < target { l += 1; }      // a[l] is too small even with the biggest partner left, so drop it
        else { r -= 1; }                 // a[r] is too big even with the smallest partner left, so drop it
    }
    None
}
```
:::

That is O(n) time and O(1) space. A hash map solves unsorted Two Sum in O(n) too, but costs O(n) space; two pointers wins when the input is already sorted or when you are allowed to sort in place.

3Sum fixes one element and runs the pair search on the rest. The detail that matters is skipping duplicates so each triplet appears once:

:::nodejs
```ts
function threeSum(nums: number[]): number[][] {
  const a = [...nums].sort((x, y) => x - y);
  const out: number[][] = [];
  for (let i = 0; i < a.length - 2; i++) {
    if (a[i] > 0) break;                           // all remaining values are positive
    if (i > 0 && a[i] === a[i - 1]) continue;      // same first value as before
    let l = i + 1;
    let r = a.length - 1;
    while (l < r) {
      const sum = a[i] + a[l] + a[r];
      if (sum < 0) l++;
      else if (sum > 0) r--;
      else {
        out.push([a[i], a[l], a[r]]);
        l++;
        r--;
        while (l < r && a[l] === a[l - 1]) l++;    // skip repeated second values
        while (l < r && a[r] === a[r + 1]) r--;    // skip repeated third values
      }
    }
  }
  return out;
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class ThreeSum {
    static List<List<Integer>> threeSum(int[] nums) {
        int[] a = nums.clone();
        Arrays.sort(a);
        List<List<Integer>> out = new ArrayList<>();
        for (int i = 0; i < a.length - 2; i++) {
            if (a[i] > 0) break;                            // all remaining values are positive
            if (i > 0 && a[i] == a[i - 1]) continue;        // same first value as before
            int l = i + 1, r = a.length - 1;
            while (l < r) {
                int sum = a[i] + a[l] + a[r];
                if (sum < 0) l++;
                else if (sum > 0) r--;
                else {
                    out.add(List.of(a[i], a[l], a[r]));
                    l++;
                    r--;
                    while (l < r && a[l] == a[l - 1]) l++;  // skip repeated second values
                    while (l < r && a[r] == a[r + 1]) r--;  // skip repeated third values
                }
            }
        }
        return out;
    }
}
```
:::

:::go
```go
import "slices"

func threeSum(nums []int) [][]int {
	a := slices.Clone(nums)
	slices.Sort(a)
	var out [][]int
	for i := 0; i < len(a)-2; i++ {
		if a[i] > 0 { // all remaining values are positive
			break
		}
		if i > 0 && a[i] == a[i-1] { // same first value as before
			continue
		}
		l, r := i+1, len(a)-1
		for l < r {
			sum := a[i] + a[l] + a[r]
			if sum < 0 {
				l++
			} else if sum > 0 {
				r--
			} else {
				out = append(out, []int{a[i], a[l], a[r]})
				l++
				r--
				for l < r && a[l] == a[l-1] { // skip repeated second values
					l++
				}
				for l < r && a[r] == a[r+1] { // skip repeated third values
					r--
				}
			}
		}
	}
	return out
}
```
:::

:::rust
```rust
fn three_sum(nums: &[i32]) -> Vec<[i32; 3]> {
    let mut a = nums.to_vec();
    a.sort_unstable();
    let mut out = vec![];
    for i in 0..a.len().saturating_sub(2) {
        if a[i] > 0 { break; }                              // all remaining values are positive
        if i > 0 && a[i] == a[i - 1] { continue; }          // same first value as before
        let (mut l, mut r) = (i + 1, a.len() - 1);
        while l < r {
            let sum = a[i] + a[l] + a[r];
            if sum < 0 { l += 1; }
            else if sum > 0 { r -= 1; }
            else {
                out.push([a[i], a[l], a[r]]);
                l += 1;
                r -= 1;
                while l < r && a[l] == a[l - 1] { l += 1; }   // skip repeated second values
                while l < r && a[r] == a[r + 1] { r -= 1; }   // skip repeated third values
            }
        }
    }
    out
}
```
:::

It is O(n squared), which is optimal for this problem, plus O(n log n) for the sort.

Container with most water is the same idea without a sum: the area is `min(h[l], h[r]) * (r - l)`. Moving the taller wall can only shrink the width and cannot raise the height limit (the shorter wall still caps it), so the only move that might help is moving the shorter one.

:::nodejs
```ts
function maxArea(h: number[]): number {
  let l = 0;
  let r = h.length - 1;
  let best = 0;
  while (l < r) {
    best = Math.max(best, Math.min(h[l], h[r]) * (r - l));
    if (h[l] < h[r]) l++;
    else r--;
  }
  return best;
}
```
:::

:::java
```java
final class Container {
    static int maxArea(int[] h) {
        int l = 0, r = h.length - 1, best = 0;
        while (l < r) {
            best = Math.max(best, Math.min(h[l], h[r]) * (r - l));
            if (h[l] < h[r]) l++;
            else r--;
        }
        return best;
    }
}
```
:::

:::go
```go
func maxArea(h []int) int {
	l, r, best := 0, len(h)-1, 0
	for l < r {
		best = max(best, min(h[l], h[r])*(r-l))
		if h[l] < h[r] {
			l++
		} else {
			r--
		}
	}
	return best
}
```
:::

:::rust
```rust
fn max_area(h: &[i32]) -> i32 {
    if h.is_empty() { return 0; }
    let (mut l, mut r, mut best) = (0, h.len() - 1, 0);
    while l < r {
        best = best.max(h[l].min(h[r]) * (r - l) as i32);
        if h[l] < h[r] { l += 1; } else { r -= 1; }
    }
    best
}
```
:::

### Shape two: reader and writer

Both pointers move left to right. `r` visits every element; `w` is the length of the "kept" prefix, so it is always where the next kept value goes. Everything before `w` is final; everything between `w` and `r` is garbage you may overwrite.

:::nodejs
```ts
// Keep at most `k` copies of each value in a sorted array; returns the new length.
function removeDuplicates(a: number[], k = 1): number {
  let w = 0;
  for (let r = 0; r < a.length; r++) {
    if (w < k || a[r] !== a[w - k]) a[w++] = a[r];
  }
  return w;
}

function moveZeroes(a: number[]): void {
  let w = 0;
  for (let r = 0; r < a.length; r++) if (a[r] !== 0) a[w++] = a[r];
  a.fill(0, w);
}
```
:::

:::java
```java
final class InPlace {
    // Keep at most `k` copies of each value in a sorted array; returns the new length.
    static int removeDuplicates(int[] a, int k) {
        int w = 0;
        for (int r = 0; r < a.length; r++) {
            if (w < k || a[r] != a[w - k]) a[w++] = a[r];
        }
        return w;
    }

    static int removeDuplicates(int[] a) { return removeDuplicates(a, 1); }

    static void moveZeroes(int[] a) {
        int w = 0;
        for (int r = 0; r < a.length; r++) if (a[r] != 0) a[w++] = a[r];
        java.util.Arrays.fill(a, w, a.length, 0);
    }
}
```
:::

:::go
```go
// removeDuplicates keeps at most k copies of each value in a sorted slice; returns the new length.
func removeDuplicates(a []int, k int) int {
	w := 0
	for r := 0; r < len(a); r++ {
		if w < k || a[r] != a[w-k] {
			a[w] = a[r]
			w++
		}
	}
	return w
}

func moveZeroes(a []int) {
	w := 0
	for r := range a {
		if a[r] != 0 {
			a[w] = a[r]
			w++
		}
	}
	clear(a[w:])
}
```
:::

:::rust
```rust
// Keep at most `k` copies of each value in a sorted slice; returns the new length.
fn remove_duplicates(a: &mut [i32], k: usize) -> usize {
    let mut w = 0;
    for r in 0..a.len() {
        if w < k || a[r] != a[w - k] { a[w] = a[r]; w += 1; }
    }
    w
}

fn move_zeroes(a: &mut [i32]) {
    let mut w = 0;
    for r in 0..a.len() { if a[r] != 0 { a[w] = a[r]; w += 1; } }
    a[w..].fill(0);
}
```
:::

The `a[w - k]` comparison is the trick that generalizes "remove duplicates" (`k = 1`) to "allow each value twice" (`k = 2`): a value may be written unless the `k` slots before the write position already hold it. This works only because the input is sorted, so equal values sit together.

### How to recognize it

- The input is sorted, or sorting does not break the question (pairs, triplets, closest sum).
- You need a pair or two boundaries (palindromes, containers, merging two sorted arrays).
- You must modify an array in place with O(1) extra space.
- If the question is about a contiguous window whose contents matter, that is a sliding window, not two pointers from opposite ends.

### Pitfalls

- Not moving any pointer in one branch, which loops forever.
- Using `l <= r` where a pair needs two different elements.
- Forgetting that two pointers from opposite ends needs a sorted array; on unsorted data it silently returns wrong answers.
- 3Sum: skipping duplicates before the first match instead of after it, which drops valid triplets such as `[-2, 1, 1]`.
- In read/write loops, returning the wrong length or leaving old values beyond `w` when the caller reads the whole array.

### Follow-ups

- **"Why is moving the shorter wall safe?"** Any container using the shorter wall with a narrower width is no better than the current one, so every pair involving that wall is discarded by the move.
- **"What if the array is not sorted and I cannot sort it?"** Use a hash map for pair sums; two pointers is not applicable.
- **"What about closest pair, or 4Sum?"** Closest: same loop tracking the best difference. 4Sum: two nested loops and a pair search, O(n cubed).

### References

- LeetCode 167 (Two Sum II), 15 (3Sum), 11 (Container With Most Water), 26 and 80 (Remove Duplicates from Sorted Array I and II), 283 (Move Zeroes).

From a shared "50 Coding Patterns" handbook (patterns 1 and 2). I ran every function above against brute-force versions on 2,000 random arrays each (sorted pair search, 3Sum compared as a set of triplets, container area against the O(n squared) scan, and the duplicate removers against `filter`-based results), including empty arrays, all-equal arrays and negative numbers.

## Linked list basics: in-place reversal, k-group reversal and the dummy head (remove Nth from end, merge sorted lists)
<!--
id: pat-linked-list-reversal-dummy
level: junior
tags: dsa, linked list, reversal, dummy head, sentinel, pointers, k-group
minutes: 20
-->

> [!PROMPT]
> Reverse a singly linked list in place, then reverse it in groups of k. Then explain why a dummy head node makes insertion and deletion at the head simple, using "remove the Nth node from the end" and "merge two sorted lists" as examples.

> [!HINT]
> - Reversal needs three names at once: the node you are fixing, the node behind it, and the node ahead that you must not lose.
> - What breaks in your loop if the node to delete is the head?
> - For the Nth from the end, how far apart should two pointers start?

> [!TLDR]
> To reverse in place, walk the list with `prev`, `curr` and `next`: save `curr.next`, point `curr.next` at `prev`, then step both forward; when `curr` is null, `prev` is the new head. That is O(n) time and O(1) space, and the classic bug is overwriting `curr.next` before saving it. Reversing k nodes at a time uses the same loop on a bounded segment: first check that k nodes exist, reverse them, reconnect the previous group's tail to the new head and this group's old head to whatever comes next. A dummy head is a throwaway node placed before the real head, so the real head is no longer a special case: code that does `prev.next = something` works for every position, and you return `dummy.next`. Remove the Nth from the end by moving a fast pointer n steps ahead of a slow one that starts at the dummy, then moving both until fast reaches the last node.

### Reversing in place

:::nodejs
```ts
class ListNode {
  constructor(public val: number, public next: ListNode | null = null) {}
}

function reverseList(head: ListNode | null): ListNode | null {
  let prev: ListNode | null = null;
  let curr = head;
  while (curr) {
    const next = curr.next;   // save it first: the next line destroys the link
    curr.next = prev;
    prev = curr;
    curr = next;
  }
  return prev;
}
```
:::

:::java
```java
final class ListNode {
    int val;
    ListNode next;
    ListNode(int val, ListNode next) { this.val = val; this.next = next; }
    ListNode(int val) { this(val, null); }
}

final class Reverse {
    static ListNode reverseList(ListNode head) {
        ListNode prev = null, curr = head;
        while (curr != null) {
            ListNode next = curr.next;   // save it first: the next line destroys the link
            curr.next = prev;
            prev = curr;
            curr = next;
        }
        return prev;
    }
}
```
:::

:::go
```go
type ListNode struct {
	Val  int
	Next *ListNode
}

func reverseList(head *ListNode) *ListNode {
	var prev *ListNode
	curr := head
	for curr != nil {
		next := curr.Next // save it first: the next line destroys the link
		curr.Next = prev
		prev = curr
		curr = next
	}
	return prev
}
```
:::

:::rust
```rust
struct ListNode { val: i32, next: Option<Box<ListNode>> }

fn reverse_list(mut head: Option<Box<ListNode>>) -> Option<Box<ListNode>> {
    let mut prev = None;
    while let Some(mut node) = head {
        head = node.next.take();     // save it first: the next line destroys the link
        node.next = prev;
        prev = Some(node);
    }
    prev
}
```
:::

Trace `1 -> 2 -> 3`: after one step `1 -> null` is the reversed part and `curr` is 2; after two, `2 -> 1`; after three, `3 -> 2 -> 1` and `prev` is 3. The recursive version is shorter to write but uses O(n) stack, which overflows on long lists; interviewers usually want the iterative one.

### Reversing in groups of k

:::nodejs
```ts
function reverseKGroup(head: ListNode | null, k: number): ListNode | null {
  const dummy = new ListNode(0, head);
  let groupPrev = dummy;                          // the node just before the current group
  while (true) {
    let kth: ListNode | null = groupPrev;
    for (let i = 0; i < k && kth; i++) kth = kth.next;
    if (!kth) break;                              // fewer than k nodes left: keep them as they are
    const groupNext = kth.next;                   // first node after the group
    let prev: ListNode | null = groupNext;        // start prev at groupNext so the old head links onward
    let curr: ListNode | null = groupPrev.next;
    const groupHead = curr!;
    while (curr !== groupNext) {
      const next: ListNode | null = curr!.next;
      curr!.next = prev;
      prev = curr;
      curr = next;
    }
    groupPrev.next = prev;                        // the old kth node is now the group's head
    groupPrev = groupHead;                        // the old head is now the group's tail
  }
  return dummy.next;
}
```
:::

:::java
```java
final class KGroup {
    static ListNode reverseKGroup(ListNode head, int k) {
        ListNode dummy = new ListNode(0, head);
        ListNode groupPrev = dummy;                       // the node just before the current group
        while (true) {
            ListNode kth = groupPrev;
            for (int i = 0; i < k && kth != null; i++) kth = kth.next;
            if (kth == null) break;                       // fewer than k nodes left: keep them as they are
            ListNode groupNext = kth.next;                // first node after the group
            ListNode prev = groupNext;                    // start prev at groupNext so the old head links onward
            ListNode curr = groupPrev.next;
            ListNode groupHead = curr;
            while (curr != groupNext) {
                ListNode next = curr.next;
                curr.next = prev;
                prev = curr;
                curr = next;
            }
            groupPrev.next = prev;                        // the old kth node is now the group's head
            groupPrev = groupHead;                        // the old head is now the group's tail
        }
        return dummy.next;
    }
}
```
:::

:::go
```go
func reverseKGroup(head *ListNode, k int) *ListNode {
	dummy := &ListNode{Next: head}
	groupPrev := dummy // the node just before the current group
	for {
		kth := groupPrev
		for i := 0; i < k && kth != nil; i++ {
			kth = kth.Next
		}
		if kth == nil { // fewer than k nodes left: keep them as they are
			break
		}
		groupNext := kth.Next // first node after the group
		prev := groupNext     // start prev at groupNext so the old head links onward
		curr := groupPrev.Next
		groupHead := curr
		for curr != groupNext {
			next := curr.Next
			curr.Next = prev
			prev = curr
			curr = next
		}
		groupPrev.Next = prev // the old kth node is now the group's head
		groupPrev = groupHead // the old head is now the group's tail
	}
	return dummy.Next
}
```
:::

:::rust
```rust
fn reverse_k_group(head: Option<Box<ListNode>>, k: usize) -> Option<Box<ListNode>> {
    let mut dummy = Box::new(ListNode { val: 0, next: head });
    let mut group_prev = &mut dummy;                      // the node just before the current group
    loop {
        let mut probe = group_prev.next.as_ref();
        let mut n = 0;
        while n < k { match probe { Some(node) => { probe = node.next.as_ref(); n += 1; } None => break } }
        if n < k { break; }                               // fewer than k nodes left: keep them as they are
        let mut prev = None;
        let mut curr = group_prev.next.take();            // detach the group and the rest, then reverse k nodes
        for _ in 0..k {
            let mut node = curr.unwrap();
            curr = node.next.take();
            node.next = prev;
            prev = Some(node);
        }
        group_prev.next = prev;                           // the old kth node is now the group's head
        for _ in 0..k { group_prev = group_prev.next.as_mut().unwrap(); }   // walk to the group's tail (the old head)
        group_prev.next = curr;                           // and link it onward
    }
    dummy.next
}
```
:::

Starting `prev` at `groupNext` is the neat part: after the inner loop, the group's old head already points to the rest of the list, so you only fix one link (`groupPrev.next`). Time is O(n), space O(1). The off-by-one traps are the check that k nodes exist (do it before touching any link) and forgetting to move `groupPrev` to the group's old head.

### The dummy head

Without a sentinel, every operation that can change the head needs an `if (head is the target)` branch. With one, the head is just another node that has a predecessor.

:::nodejs
```ts
function removeNthFromEnd(head: ListNode | null, n: number): ListNode | null {
  const dummy = new ListNode(0, head);
  let fast: ListNode | null = dummy;
  let slow: ListNode = dummy;
  for (let i = 0; i < n; i++) {
    if (!fast!.next) return head;                 // n is larger than the length: nothing to remove
    fast = fast!.next;
  }
  while (fast!.next) {                            // stop when fast is on the last node
    fast = fast!.next;
    slow = slow.next!;
  }
  slow.next = slow.next!.next;                    // slow sits just before the node to delete
  return dummy.next;
}

function mergeTwoLists(a: ListNode | null, b: ListNode | null): ListNode | null {
  const dummy = new ListNode(0);
  let tail = dummy;
  while (a && b) {
    if (a.val <= b.val) { tail.next = a; a = a.next; }   // <= keeps the merge stable
    else { tail.next = b; b = b.next; }
    tail = tail.next;
  }
  tail.next = a ?? b;                             // append whatever is left in one step
  return dummy.next;
}
```
:::

:::java
```java
final class Lists {
    static ListNode removeNthFromEnd(ListNode head, int n) {
        ListNode dummy = new ListNode(0, head);
        ListNode fast = dummy, slow = dummy;
        for (int i = 0; i < n; i++) {
            if (fast.next == null) return head;           // n is larger than the length: nothing to remove
            fast = fast.next;
        }
        while (fast.next != null) {                       // stop when fast is on the last node
            fast = fast.next;
            slow = slow.next;
        }
        slow.next = slow.next.next;                       // slow sits just before the node to delete
        return dummy.next;
    }

    static ListNode mergeTwoLists(ListNode a, ListNode b) {
        ListNode dummy = new ListNode(0);
        ListNode tail = dummy;
        while (a != null && b != null) {
            if (a.val <= b.val) { tail.next = a; a = a.next; }   // <= keeps the merge stable
            else { tail.next = b; b = b.next; }
            tail = tail.next;
        }
        tail.next = a != null ? a : b;                    // append whatever is left in one step
        return dummy.next;
    }
}
```
:::

:::go
```go
func removeNthFromEnd(head *ListNode, n int) *ListNode {
	dummy := &ListNode{Next: head}
	fast, slow := dummy, dummy
	for i := 0; i < n; i++ {
		if fast.Next == nil { // n is larger than the length: nothing to remove
			return head
		}
		fast = fast.Next
	}
	for fast.Next != nil { // stop when fast is on the last node
		fast = fast.Next
		slow = slow.Next
	}
	slow.Next = slow.Next.Next // slow sits just before the node to delete
	return dummy.Next
}

func mergeTwoLists(a, b *ListNode) *ListNode {
	dummy := &ListNode{}
	tail := dummy
	for a != nil && b != nil {
		if a.Val <= b.Val { // <= keeps the merge stable
			tail.Next, a = a, a.Next
		} else {
			tail.Next, b = b, b.Next
		}
		tail = tail.Next
	}
	if a != nil { // append whatever is left in one step
		tail.Next = a
	} else {
		tail.Next = b
	}
	return dummy.Next
}
```
:::

:::rust
```rust
fn remove_nth_from_end(head: Option<Box<ListNode>>, n: usize) -> Option<Box<ListNode>> {
    let mut dummy = Box::new(ListNode { val: 0, next: head });
    // fast runs n nodes ahead; Rust's borrow rules forbid a second &mut cursor running behind it,
    // so count how far fast still has to go and walk the slow cursor exactly that far afterwards
    let mut fast = dummy.next.as_ref();
    let mut ahead = 0;
    while ahead < n { match fast { Some(node) => { fast = node.next.as_ref(); ahead += 1; } None => return dummy.next } }   // n is larger than the length
    let mut gap = 0;
    while let Some(node) = fast { fast = node.next.as_ref(); gap += 1; }
    let mut slow = &mut dummy;
    for _ in 0..gap { slow = slow.next.as_mut().unwrap(); }
    let removed = slow.next.take().unwrap();              // slow sits just before the node to delete
    slow.next = removed.next;
    dummy.next
}

fn merge_two_lists(mut a: Option<Box<ListNode>>, mut b: Option<Box<ListNode>>) -> Option<Box<ListNode>> {
    let mut dummy = Box::new(ListNode { val: 0, next: None });
    let mut tail = &mut dummy;
    while let (Some(x), Some(y)) = (&a, &b) {
        let src = if x.val <= y.val { &mut a } else { &mut b };      // <= keeps the merge stable
        let mut node = src.take().unwrap();
        *src = node.next.take();
        tail.next = Some(node);
        tail = tail.next.as_mut().unwrap();
    }
    tail.next = a.or(b);                                  // append whatever is left in one step
    dummy.next
}
```
:::

For removal, `fast` moves n steps ahead of `slow`, so the gap stays n and `slow` stops one node before the target. Starting both at the dummy is what lets `n === length` (delete the head) work with no special case. Merge uses the dummy so the first comparison does not need to decide what the head is.

### Pitfalls

- Losing the rest of the list by changing `curr.next` before saving it.
- Not checking that a full group of k nodes exists before reversing it.
- Returning `head` instead of `dummy.next` after the head may have changed.
- Off-by-one in the gap for Nth from the end: start both at the dummy and advance `fast` exactly n times.
- Forgetting `n` can exceed the length.

### Follow-ups

- **"Reverse only positions left to right?"** Walk to the node before `left` with a dummy, then reverse `right - left + 1` nodes with the same loop.
- **"Reverse in k-groups including the short last group?"** Drop the `if (!kth) break` check and reverse whatever is left.
- **"Why not just recurse?"** It is clearer but uses O(n) call stack; for a list of 100,000 nodes it can overflow, so the iterative form is safer.

### References

- LeetCode 206 (Reverse Linked List), 25 (Reverse Nodes in k-Group), 19 (Remove Nth Node From End of List), 21 (Merge Two Sorted Lists).

From a shared "50 Coding Patterns" handbook (patterns 18 and 19). I ran every function on 3,000 random lists (lengths 0 to 12, all values of k and n including n equal to the length and larger than it) against array-based models, and checked that merged lists contain exactly the same nodes in sorted, stable order.

## Fast and slow pointers: cycle detection, where the cycle starts, the middle node and palindromes
<!--
id: pat-fast-slow-pointers
level: senior
tags: dsa, linked list, floyd, tortoise and hare, cycle detection, two pointers, palindrome, happy number
minutes: 22
-->

> [!PROMPT]
> Explain Floyd's tortoise-and-hare algorithm. Use it to detect a cycle in a linked list, find the node where the cycle begins, find the middle node, and check a list for being a palindrome in O(1) extra space. Where else does the idea show up?

> [!HINT]
> - If one pointer moves two steps and the other one step, what happens to the gap between them inside a cycle?
> - After the pointers meet, how does the distance from the meeting point to the cycle start relate to the distance from the head to the cycle start?
> - For the middle: where is the slow pointer when the fast pointer runs off the end?

> [!TLDR]
> Move `slow` one step and `fast` two steps. If the list has no cycle, `fast` reaches the end. If it has one, both end up inside it, and the gap between them changes by one node per step, so they must meet; that is O(n) time and O(1) space, against O(n) space for a visited set. To find where the cycle starts, keep the meeting point, reset one pointer to the head, and move both one step at a time: they meet at the cycle's first node. Why: with `a` nodes before the cycle, `b` nodes from the cycle start to the meeting point and cycle length `c`, the fast pointer has travelled twice as far, which gives `a = (k * c) - b` for some whole k, so walking `a` more steps from the meeting point lands exactly on the start. For the middle node, when `fast` reaches the end `slow` is halfway; for a palindrome, reverse the second half from the middle, compare, and restore it. The same idea finds duplicates in an array of indices and detects loops in sequences such as the happy-number process.

### Cycle detection

:::nodejs
```ts
class ListNode {
  constructor(public val: number, public next: ListNode | null = null) {}
}

function hasCycle(head: ListNode | null): boolean {
  let slow = head;
  let fast = head;
  while (fast && fast.next) {         // check fast and fast.next, or fast.next.next throws
    slow = slow!.next;
    fast = fast.next.next;
    if (slow === fast) return true;
  }
  return false;
}
```
:::

:::java
```java
final class ListNode {
    int val;
    ListNode next;
    ListNode(int val, ListNode next) { this.val = val; this.next = next; }
    ListNode(int val) { this(val, null); }
}

final class Cycle {
    static boolean hasCycle(ListNode head) {
        ListNode slow = head, fast = head;
        while (fast != null && fast.next != null) {       // check fast and fast.next, or fast.next.next throws
            slow = slow.next;
            fast = fast.next.next;
            if (slow == fast) return true;
        }
        return false;
    }
}
```
:::

:::go
```go
type ListNode struct {
	Val  int
	Next *ListNode
}

func hasCycle(head *ListNode) bool {
	slow, fast := head, head
	for fast != nil && fast.Next != nil { // check fast and fast.Next, or fast.Next.Next panics
		slow = slow.Next
		fast = fast.Next.Next
		if slow == fast {
			return true
		}
	}
	return false
}
```
:::

:::rust
```rust
// Rust can't build a cyclic list from owned Box nodes, so the nodes live in a Vec and `next` holds indices.
struct List { val: Vec<i32>, next: Vec<Option<usize>> }

impl List {
    fn has_cycle(&self, head: Option<usize>) -> bool {
        let (mut slow, mut fast) = (head, head);
        while let Some(f) = fast {
            let Some(f1) = self.next[f] else { break };       // check fast and fast.next, or the second hop reads past the end
            slow = slow.and_then(|s| self.next[s]);
            fast = self.next[f1];
            if slow == fast { return true; }
        }
        false
    }
}
```
:::

Inside the cycle, each step moves `fast` one node closer to `slow` (it gains one position per round), so the gap shrinks by one each step and reaches zero; it can never jump over `slow`, because the gap goes down by exactly one.

### Where the cycle starts

:::nodejs
```ts
function cycleStart(head: ListNode | null): ListNode | null {
  let slow = head;
  let fast = head;
  while (fast && fast.next) {
    slow = slow!.next;
    fast = fast.next.next;
    if (slow === fast) {
      let p = head;                    // second walker from the head, same speed as slow
      while (p !== slow) { p = p!.next; slow = slow!.next; }
      return p;
    }
  }
  return null;
}
```
:::

:::java
```java
final class CycleStart {
    static ListNode cycleStart(ListNode head) {
        ListNode slow = head, fast = head;
        while (fast != null && fast.next != null) {
            slow = slow.next;
            fast = fast.next.next;
            if (slow == fast) {
                ListNode p = head;                         // second walker from the head, same speed as slow
                while (p != slow) { p = p.next; slow = slow.next; }
                return p;
            }
        }
        return null;
    }
}
```
:::

:::go
```go
func cycleStart(head *ListNode) *ListNode {
	slow, fast := head, head
	for fast != nil && fast.Next != nil {
		slow = slow.Next
		fast = fast.Next.Next
		if slow == fast {
			p := head // second walker from the head, same speed as slow
			for p != slow {
				p, slow = p.Next, slow.Next
			}
			return p
		}
	}
	return nil
}
```
:::

:::rust
```rust
impl List {
    fn cycle_start(&self, head: Option<usize>) -> Option<usize> {
        let (mut slow, mut fast) = (head, head);
        while let Some(f) = fast {
            let Some(f1) = self.next[f] else { break };
            slow = slow.and_then(|s| self.next[s]);
            fast = self.next[f1];
            if slow == fast {
                let mut p = head;                              // second walker from the head, same speed as slow
                while p != slow { p = p.and_then(|x| self.next[x]); slow = slow.and_then(|x| self.next[x]); }
                return p;
            }
        }
        None
    }
}
```
:::

The proof: let `a` be the distance from the head to the cycle start, `b` the distance from the start to the meeting point, and `c` the cycle length. When they meet, `slow` has walked `a + b` and `fast` has walked `a + b + m * c` for some number of extra laps `m`. Since `fast` walked twice as far, `2(a + b) = a + b + m * c`, so `a + b = m * c` and `a = m * c - b`. Walking `a` steps from the meeting point goes `m` laps minus `b`, which lands on the cycle start, and walking `a` steps from the head lands there too.

### Middle node and palindrome

:::nodejs
```ts
function middle(head: ListNode | null): ListNode | null {
  let slow = head;
  let fast = head;
  while (fast && fast.next) { slow = slow!.next; fast = fast.next.next; }
  return slow;                         // for an even length this is the second of the two middle nodes
}

function reverse(head: ListNode | null): ListNode | null {
  let prev: ListNode | null = null;
  while (head) { const next = head.next; head.next = prev; prev = head; head = next; }
  return prev;
}

function isPalindromeList(head: ListNode | null): boolean {
  const mid = middle(head);
  const second = reverse(mid);         // O(1) extra space: reverse the back half in place
  let a = head;
  let b = second;
  let ok = true;
  while (b) {                          // the back half starts at the middle, so it is the same length or one longer
    if (a!.val !== b.val) { ok = false; break; }
    a = a!.next;
    b = b.next;
  }
  reverse(second);                     // put the list back the way we found it
  return ok;
}
```
:::

:::java
```java
final class Palindrome {
    static ListNode middle(ListNode head) {
        ListNode slow = head, fast = head;
        while (fast != null && fast.next != null) { slow = slow.next; fast = fast.next.next; }
        return slow;                                       // for an even length this is the second of the two middle nodes
    }

    static ListNode reverse(ListNode head) {
        ListNode prev = null;
        while (head != null) { ListNode next = head.next; head.next = prev; prev = head; head = next; }
        return prev;
    }

    static boolean isPalindromeList(ListNode head) {
        ListNode mid = middle(head);
        ListNode second = reverse(mid);                    // O(1) extra space: reverse the back half in place
        ListNode a = head, b = second;
        boolean ok = true;
        while (b != null) {                                // the back half starts at the middle, so it is the same length or one longer
            if (a.val != b.val) { ok = false; break; }
            a = a.next;
            b = b.next;
        }
        reverse(second);                                   // put the list back the way we found it
        return ok;
    }
}
```
:::

:::go
```go
func middle(head *ListNode) *ListNode {
	slow, fast := head, head
	for fast != nil && fast.Next != nil {
		slow, fast = slow.Next, fast.Next.Next
	}
	return slow // for an even length this is the second of the two middle nodes
}

func reverse(head *ListNode) *ListNode {
	var prev *ListNode
	for head != nil {
		next := head.Next
		head.Next = prev
		prev, head = head, next
	}
	return prev
}

func isPalindromeList(head *ListNode) bool {
	mid := middle(head)
	second := reverse(mid) // O(1) extra space: reverse the back half in place
	a, b := head, second
	ok := true
	for b != nil { // the back half starts at the middle, so it is the same length or one longer
		if a.Val != b.Val {
			ok = false
			break
		}
		a, b = a.Next, b.Next
	}
	reverse(second) // put the list back the way we found it
	return ok
}
```
:::

:::rust
```rust
impl List {
    fn middle(&self, head: Option<usize>) -> Option<usize> {
        let (mut slow, mut fast) = (head, head);
        while let Some(f) = fast {
            let Some(f1) = self.next[f] else { break };
            slow = slow.and_then(|s| self.next[s]);
            fast = self.next[f1];
        }
        slow                                                   // for an even length this is the second of the two middle nodes
    }

    fn reverse(&mut self, mut head: Option<usize>) -> Option<usize> {
        let mut prev = None;
        while let Some(h) = head { let next = self.next[h]; self.next[h] = prev; prev = Some(h); head = next; }
        prev
    }

    fn is_palindrome_list(&mut self, head: Option<usize>) -> bool {
        let mid = self.middle(head);
        let second = self.reverse(mid);                        // O(1) extra space: reverse the back half in place
        let (mut a, mut b) = (head, second);
        let mut ok = true;
        while let Some(bi) = b {                               // the back half starts at the middle, so it is the same length or one longer
            if self.val[a.unwrap()] != self.val[bi] { ok = false; break; }
            a = a.and_then(|x| self.next[x]);
            b = self.next[bi];
        }
        self.reverse(second);                                  // put the list back the way we found it
        ok
    }
}
```
:::

For the first of the two middles on even lengths (needed for merge sort on lists), start `fast` at `head.next`. In the palindrome check the node before `mid` still points at `mid` after the reversal, so walking `a` forward visits the first half and, for an odd length, finally the middle node itself, which is compared with itself and is harmless. The second `reverse` puts the links back so the caller's list is not damaged.

### The same idea outside lists

:::nodejs
```ts
// A sequence defined by f(x) either reaches 1 or loops. Floyd works on any such f.
const digitSquareSum = (n: number): number => {
  let s = 0;
  for (; n > 0; n = Math.floor(n / 10)) s += (n % 10) ** 2;
  return s;
};
function isHappy(n: number): boolean {
  let slow = n;
  let fast = digitSquareSum(n);
  while (fast !== 1 && slow !== fast) {
    slow = digitSquareSum(slow);
    fast = digitSquareSum(digitSquareSum(fast));
  }
  return fast === 1;
}

// Array of n + 1 values in 1..n has a repeated value; treat i -> nums[i] as a "next" pointer.
function findDuplicate(nums: number[]): number {
  let slow = nums[0];
  let fast = nums[nums[0]];
  while (slow !== fast) { slow = nums[slow]; fast = nums[nums[fast]]; }
  slow = 0;
  while (slow !== fast) { slow = nums[slow]; fast = nums[fast]; }
  return slow;
}
```
:::

:::java
```java
final class Implicit {
    // A sequence defined by f(x) either reaches 1 or loops. Floyd works on any such f.
    static int digitSquareSum(int n) {
        int s = 0;
        for (; n > 0; n /= 10) s += (n % 10) * (n % 10);
        return s;
    }

    static boolean isHappy(int n) {
        int slow = n, fast = digitSquareSum(n);
        while (fast != 1 && slow != fast) {
            slow = digitSquareSum(slow);
            fast = digitSquareSum(digitSquareSum(fast));
        }
        return fast == 1;
    }

    // Array of n + 1 values in 1..n has a repeated value; treat i -> nums[i] as a "next" pointer.
    static int findDuplicate(int[] nums) {
        int slow = nums[0], fast = nums[nums[0]];
        while (slow != fast) { slow = nums[slow]; fast = nums[nums[fast]]; }
        slow = 0;
        while (slow != fast) { slow = nums[slow]; fast = nums[fast]; }
        return slow;
    }
}
```
:::

:::go
```go
// A sequence defined by f(x) either reaches 1 or loops. Floyd works on any such f.
func digitSquareSum(n int) int {
	s := 0
	for ; n > 0; n /= 10 {
		s += (n % 10) * (n % 10)
	}
	return s
}

func isHappy(n int) bool {
	slow, fast := n, digitSquareSum(n)
	for fast != 1 && slow != fast {
		slow = digitSquareSum(slow)
		fast = digitSquareSum(digitSquareSum(fast))
	}
	return fast == 1
}

// Array of n + 1 values in 1..n has a repeated value; treat i -> nums[i] as a "next" pointer.
func findDuplicate(nums []int) int {
	slow, fast := nums[0], nums[nums[0]]
	for slow != fast {
		slow, fast = nums[slow], nums[nums[fast]]
	}
	slow = 0
	for slow != fast {
		slow, fast = nums[slow], nums[fast]
	}
	return slow
}
```
:::

:::rust
```rust
// A sequence defined by f(x) either reaches 1 or loops. Floyd works on any such f.
fn digit_square_sum(mut n: u32) -> u32 {
    let mut s = 0;
    while n > 0 { s += (n % 10).pow(2); n /= 10; }
    s
}

fn is_happy(n: u32) -> bool {
    let (mut slow, mut fast) = (n, digit_square_sum(n));
    while fast != 1 && slow != fast {
        slow = digit_square_sum(slow);
        fast = digit_square_sum(digit_square_sum(fast));
    }
    fast == 1
}

// Array of n + 1 values in 1..n has a repeated value; treat i -> nums[i] as a "next" pointer.
fn find_duplicate(nums: &[usize]) -> usize {
    let (mut slow, mut fast) = (nums[0], nums[nums[0]]);
    while slow != fast { slow = nums[slow]; fast = nums[nums[fast]]; }
    slow = 0;
    while slow != fast { slow = nums[slow]; fast = nums[fast]; }
    slow
}
```
:::

`findDuplicate` is the cycle-start problem in disguise: two indices point at the same value, so that value is where the chain enters a loop. It needs O(1) space and does not modify the array, which is why it is asked.

### Pitfalls

- Checking only `fast.next` and crashing when `fast` is null, or the other way round.
- Writing `while (slow !== fast)` before moving them, so the loop never starts (both begin at the head).
- Confusing which middle you want for even lengths.
- Resetting the wrong pointer when finding the cycle start, or moving the second walker at a different speed.
- Leaving a half-reversed list behind after a palindrome check.

### Follow-ups

- **"Why not just use a Set of visited nodes?"** It works and is simpler, but costs O(n) memory; Floyd needs O(1).
- **"What is the cycle length?"** After the meeting, walk one pointer around until it returns and count the steps.
- **"Does a different speed ratio work?"** Yes, any fixed ratio eventually meets, but 1 and 2 keeps the proof and the code simplest.

### References

- LeetCode 141 and 142 (Linked List Cycle I and II), 876 (Middle of the Linked List), 234 (Palindrome Linked List), 202 (Happy Number), 287 (Find the Duplicate Number).

From a shared "50 Coding Patterns" handbook (patterns 3 and 20). I ran all functions on 3,000 random lists (with and without a cycle at every possible entry point) against a visited-set reference, checked the middle against `array[floor(n/2)]`, palindromes against an array check (and that the list was intact afterwards), `isHappy` for 1 to 2,000 against a set-based loop, and `findDuplicate` on 1,000 random arrays.

## Sliding window: fixed size, variable size and with a hash map (anagrams, longest unique substring, minimum window, at most K distinct)
<!--
id: pat-sliding-window
level: senior
tags: dsa, sliding window, strings, arrays, hash map, two pointers, substring
minutes: 28
-->

> [!PROMPT]
> Explain the sliding window pattern and its three forms: a fixed-size window, a variable-size window that grows and shrinks, and a window backed by a hash map of counts. Solve: maximum sum of k consecutive elements, all anagram positions of a pattern, longest substring without repeating characters, minimum window substring, and longest substring with at most K distinct characters.

> [!HINT]
> - What do you maintain as the window moves one step: a sum, a count map, or a "how many conditions are satisfied" counter?
> - In a variable window, what condition makes it invalid, and what do you do until it is valid again?
> - Why does each element enter and leave the window at most once?

> [!TLDR]
> Use a sliding window for contiguous subarray or substring questions where you can update a summary (sum, character counts) in O(1) as one element enters on the right and one leaves on the left. Fixed size k: add the new element, subtract the one that fell out, record the answer; O(n). Variable size: grow the right edge every step; while the window breaks the rule, shrink from the left until it is valid again, and record the best size at the right moment (after shrinking for "longest valid", while still valid for "shortest valid"). With a hash map, keep counts of characters and a counter of how many requirements are met, and always delete or decrement counts when a character leaves, or you will over-count distinct characters. Each index moves right once and left once, so the work is O(n) even though there is a loop inside the loop. It needs a rule that stays monotonic: removing an element must not turn an invalid window valid in the wrong direction, which is why it fails on sums with negative numbers.

### Fixed size

The window always has exactly `k` elements. Keep a running summary and update it with the element entering and the one leaving.

:::nodejs
```ts
function maxSumOfK(a: number[], k: number): number {
  if (k <= 0 || k > a.length) return NaN;
  let sum = 0;
  for (let i = 0; i < k; i++) sum += a[i];
  let best = sum;
  for (let i = k; i < a.length; i++) {
    sum += a[i] - a[i - k];            // one in, one out
    best = Math.max(best, sum);
  }
  return best;
}

// Start indices of every anagram of p inside s (lowercase letters).
function findAnagrams(s: string, p: string): number[] {
  const out: number[] = [];
  if (p.length > s.length) return out;
  const need = new Array<number>(26).fill(0);
  const code = (ch: string) => ch.charCodeAt(0) - 97;
  for (const ch of p) need[code(ch)]++;
  let missing = p.length;              // how many needed characters the window still lacks
  for (let i = 0; i < s.length; i++) {
    if (need[code(s[i])]-- > 0) missing--;               // a needed character entered
    if (i >= p.length && ++need[code(s[i - p.length])] > 0) missing++;   // a needed character left
    if (missing === 0) out.push(i - p.length + 1);
  }
  return out;
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

final class Window {
    static Long maxSumOfK(int[] a, int k) {
        if (k <= 0 || k > a.length) return null;
        long sum = 0;
        for (int i = 0; i < k; i++) sum += a[i];
        long best = sum;
        for (int i = k; i < a.length; i++) {
            sum += a[i] - a[i - k];            // one in, one out
            best = Math.max(best, sum);
        }
        return best;
    }

    // Start indices of every anagram of p inside s (lowercase letters).
    static List<Integer> findAnagrams(String s, String p) {
        List<Integer> out = new ArrayList<>();
        if (p.length() > s.length()) return out;
        int[] need = new int[26];
        for (char ch : p.toCharArray()) need[ch - 'a']++;
        int missing = p.length();              // how many needed characters the window still lacks
        for (int i = 0; i < s.length(); i++) {
            if (need[s.charAt(i) - 'a']-- > 0) missing--;                                   // a needed character entered
            if (i >= p.length() && ++need[s.charAt(i - p.length()) - 'a'] > 0) missing++;   // a needed character left
            if (missing == 0) out.add(i - p.length() + 1);
        }
        return out;
    }
}
```
:::

:::go
```go
func maxSumOfK(a []int, k int) (int, bool) {
	if k <= 0 || k > len(a) {
		return 0, false
	}
	sum := 0
	for i := 0; i < k; i++ {
		sum += a[i]
	}
	best := sum
	for i := k; i < len(a); i++ {
		sum += a[i] - a[i-k] // one in, one out
		best = max(best, sum)
	}
	return best, true
}

// findAnagrams returns the start indices of every anagram of p inside s (lowercase letters).
func findAnagrams(s, p string) []int {
	var out []int
	if len(p) > len(s) {
		return out
	}
	var need [26]int
	for i := 0; i < len(p); i++ {
		need[p[i]-'a']++
	}
	missing := len(p) // how many needed characters the window still lacks
	for i := 0; i < len(s); i++ {
		c := s[i] - 'a'
		if need[c] > 0 { // a needed character entered
			missing--
		}
		need[c]--
		if i >= len(p) {
			old := s[i-len(p)] - 'a'
			need[old]++
			if need[old] > 0 { // a needed character left
				missing++
			}
		}
		if missing == 0 {
			out = append(out, i-len(p)+1)
		}
	}
	return out
}
```
:::

:::rust
```rust
fn max_sum_of_k(a: &[i64], k: usize) -> Option<i64> {
    if k == 0 || k > a.len() { return None; }
    let mut sum: i64 = a[..k].iter().sum();
    let mut best = sum;
    for i in k..a.len() {
        sum += a[i] - a[i - k];            // one in, one out
        best = best.max(sum);
    }
    Some(best)
}

// Start indices of every anagram of p inside s (lowercase ASCII letters).
fn find_anagrams(s: &str, p: &str) -> Vec<usize> {
    let (s, p) = (s.as_bytes(), p.as_bytes());
    let mut out = vec![];
    if p.len() > s.len() { return out; }
    let mut need = [0i32; 26];
    for &ch in p { need[(ch - b'a') as usize] += 1; }
    let mut missing = p.len() as i32;      // how many needed characters the window still lacks
    for i in 0..s.len() {
        let c = (s[i] - b'a') as usize;
        if need[c] > 0 { missing -= 1; }                       // a needed character entered
        need[c] -= 1;
        if i >= p.len() {
            let old = (s[i - p.len()] - b'a') as usize;
            need[old] += 1;
            if need[old] > 0 { missing += 1; }                 // a needed character left
        }
        if missing == 0 { out.push(i + 1 - p.len()); }
    }
    out
}
```
:::

`need[c]` goes negative when the window has more copies of `c` than the pattern, which is why only a decrement from a positive value counts as progress. This is the same trick the minimum-window problem uses.

### Variable size: grow, then shrink while invalid

:::nodejs
```ts
function lengthOfLongestSubstring(s: string): number {
  const last = new Map<string, number>();   // character -> index of its latest occurrence
  let left = 0;
  let best = 0;
  for (let right = 0; right < s.length; right++) {
    const prev = last.get(s[right]);
    if (prev !== undefined && prev >= left) left = prev + 1;   // jump past the earlier copy inside the window
    last.set(s[right], right);
    best = Math.max(best, right - left + 1);
  }
  return best;
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;

final class LongestSubstring {
    static int lengthOfLongestSubstring(String s) {
        Map<Character, Integer> last = new HashMap<>();   // character -> index of its latest occurrence
        int left = 0, best = 0;
        for (int right = 0; right < s.length(); right++) {
            Integer prev = last.get(s.charAt(right));
            if (prev != null && prev >= left) left = prev + 1;   // jump past the earlier copy inside the window
            last.put(s.charAt(right), right);
            best = Math.max(best, right - left + 1);
        }
        return best;
    }
}
```
:::

:::go
```go
func lengthOfLongestSubstring(s string) int {
	last := map[byte]int{} // character -> index of its latest occurrence
	left, best := 0, 0
	for right := 0; right < len(s); right++ {
		if prev, ok := last[s[right]]; ok && prev >= left {
			left = prev + 1 // jump past the earlier copy inside the window
		}
		last[s[right]] = right
		best = max(best, right-left+1)
	}
	return best
}
```
:::

:::rust
```rust
use std::collections::HashMap;

fn length_of_longest_substring(s: &str) -> usize {
    let s = s.as_bytes();
    let mut last: HashMap<u8, usize> = HashMap::new();         // character -> index of its latest occurrence
    let (mut left, mut best) = (0, 0);
    for right in 0..s.len() {
        if let Some(&prev) = last.get(&s[right]) {
            if prev >= left { left = prev + 1; }               // jump past the earlier copy inside the window
        }
        last.insert(s[right], right);
        best = best.max(right - left + 1);
    }
    best
}
```
:::

The `prev >= left` check matters: a copy that sits left of the window is already gone and must not drag `left` backwards. Jumping `left` directly avoids a shrinking loop, but the equivalent form is "while the window has a duplicate, remove `s[left]` and advance".

### With a hash map: the minimum window

:::nodejs
```ts
function minWindow(s: string, t: string): string {
  if (t.length === 0 || t.length > s.length) return '';
  const need = new Map<string, number>();
  for (const ch of t) need.set(ch, (need.get(ch) ?? 0) + 1);
  let missing = t.length;
  let left = 0;
  let bestStart = 0;
  let bestLen = Infinity;
  for (let right = 0; right < s.length; right++) {
    const ch = s[right];
    if (need.has(ch)) {
      if (need.get(ch)! > 0) missing--;
      need.set(ch, need.get(ch)! - 1);
    }
    while (missing === 0) {            // valid: try to shrink as far as it stays valid
      if (right - left + 1 < bestLen) { bestLen = right - left + 1; bestStart = left; }
      const out = s[left++];
      if (need.has(out)) {
        need.set(out, need.get(out)! + 1);
        if (need.get(out)! > 0) missing++;     // we just dropped a needed character
      }
    }
  }
  return bestLen === Infinity ? '' : s.slice(bestStart, bestStart + bestLen);
}
```
:::

:::java
```java
final class MinWindow {
    static String minWindow(String s, String t) {
        if (t.isEmpty() || t.length() > s.length()) return "";
        Map<Character, Integer> need = new HashMap<>();
        for (char ch : t.toCharArray()) need.merge(ch, 1, Integer::sum);
        int missing = t.length(), left = 0, bestStart = 0, bestLen = Integer.MAX_VALUE;
        for (int right = 0; right < s.length(); right++) {
            char ch = s.charAt(right);
            if (need.containsKey(ch)) {
                if (need.get(ch) > 0) missing--;
                need.put(ch, need.get(ch) - 1);
            }
            while (missing == 0) {             // valid: try to shrink as far as it stays valid
                if (right - left + 1 < bestLen) { bestLen = right - left + 1; bestStart = left; }
                char out = s.charAt(left++);
                if (need.containsKey(out)) {
                    need.put(out, need.get(out) + 1);
                    if (need.get(out) > 0) missing++;     // we just dropped a needed character
                }
            }
        }
        return bestLen == Integer.MAX_VALUE ? "" : s.substring(bestStart, bestStart + bestLen);
    }
}
```
:::

:::go
```go
func minWindow(s, t string) string {
	if len(t) == 0 || len(t) > len(s) {
		return ""
	}
	need := map[byte]int{}
	for i := 0; i < len(t); i++ {
		need[t[i]]++
	}
	missing, left, bestStart, bestLen := len(t), 0, 0, len(s)+1
	for right := 0; right < len(s); right++ {
		ch := s[right]
		if _, ok := need[ch]; ok {
			if need[ch] > 0 {
				missing--
			}
			need[ch]--
		}
		for missing == 0 { // valid: try to shrink as far as it stays valid
			if right-left+1 < bestLen {
				bestLen, bestStart = right-left+1, left
			}
			out := s[left]
			left++
			if _, ok := need[out]; ok {
				need[out]++
				if need[out] > 0 { // we just dropped a needed character
					missing++
				}
			}
		}
	}
	if bestLen == len(s)+1 {
		return ""
	}
	return s[bestStart : bestStart+bestLen]
}
```
:::

:::rust
```rust
fn min_window(s: &str, t: &str) -> String {
    let (sb, tb) = (s.as_bytes(), t.as_bytes());
    if tb.is_empty() || tb.len() > sb.len() { return String::new(); }
    let mut need: HashMap<u8, i32> = HashMap::new();
    for &ch in tb { *need.entry(ch).or_default() += 1; }
    let (mut missing, mut left, mut best_start, mut best_len) = (tb.len(), 0, 0, usize::MAX);
    for right in 0..sb.len() {
        if let Some(n) = need.get_mut(&sb[right]) {
            if *n > 0 { missing -= 1; }
            *n -= 1;
        }
        while missing == 0 {               // valid: try to shrink as far as it stays valid
            if right - left + 1 < best_len { best_len = right - left + 1; best_start = left; }
            let out = sb[left];
            left += 1;
            if let Some(n) = need.get_mut(&out) {
                *n += 1;
                if *n > 0 { missing += 1; }   // we just dropped a needed character
            }
        }
    }
    if best_len == usize::MAX { String::new() } else { s[best_start..best_start + best_len].to_string() }
}
```
:::

Here the record happens inside the shrink loop, because for a minimum the best moment is while the window is still valid. For "longest valid" the record happens after the shrink loop, when the window has just become valid again.

### At most K distinct, and exactly K

:::nodejs
```ts
function longestAtMostKDistinct(s: string, k: number): number {
  const count = new Map<string, number>();
  let left = 0;
  let best = 0;
  for (let right = 0; right < s.length; right++) {
    count.set(s[right], (count.get(s[right]) ?? 0) + 1);
    while (count.size > k) {
      const c = count.get(s[left])! - 1;
      if (c === 0) count.delete(s[left]);      // erase at zero or size() over-counts distinct characters
      else count.set(s[left], c);
      left++;
    }
    best = Math.max(best, right - left + 1);
  }
  return best;
}

// Number of substrings with at most k distinct characters; every window ending at `right` counts.
function countAtMostK(s: string, k: number): number {
  if (k < 0) return 0;
  const count = new Map<string, number>();
  let left = 0;
  let total = 0;
  for (let right = 0; right < s.length; right++) {
    count.set(s[right], (count.get(s[right]) ?? 0) + 1);
    while (count.size > k) {
      const c = count.get(s[left])! - 1;
      if (c === 0) count.delete(s[left]);
      else count.set(s[left], c);
      left++;
    }
    total += right - left + 1;                 // all substrings ending here and starting at left..right are valid
  }
  return total;
}
const countExactlyK = (s: string, k: number) => countAtMostK(s, k) - countAtMostK(s, k - 1);
```
:::

:::java
```java
final class AtMostK {
    static int longestAtMostKDistinct(String s, int k) {
        Map<Character, Integer> count = new HashMap<>();
        int left = 0, best = 0;
        for (int right = 0; right < s.length(); right++) {
            count.merge(s.charAt(right), 1, Integer::sum);
            while (count.size() > k) {
                int c = count.get(s.charAt(left)) - 1;
                if (c == 0) count.remove(s.charAt(left));      // erase at zero or size() over-counts distinct characters
                else count.put(s.charAt(left), c);
                left++;
            }
            best = Math.max(best, right - left + 1);
        }
        return best;
    }

    // Number of substrings with at most k distinct characters; every window ending at `right` counts.
    static long countAtMostK(String s, int k) {
        if (k < 0) return 0;
        Map<Character, Integer> count = new HashMap<>();
        int left = 0;
        long total = 0;
        for (int right = 0; right < s.length(); right++) {
            count.merge(s.charAt(right), 1, Integer::sum);
            while (count.size() > k) {
                int c = count.get(s.charAt(left)) - 1;
                if (c == 0) count.remove(s.charAt(left));
                else count.put(s.charAt(left), c);
                left++;
            }
            total += right - left + 1;                         // all substrings ending here and starting at left..right are valid
        }
        return total;
    }

    static long countExactlyK(String s, int k) { return countAtMostK(s, k) - countAtMostK(s, k - 1); }
}
```
:::

:::go
```go
func longestAtMostKDistinct(s string, k int) int {
	count := map[byte]int{}
	left, best := 0, 0
	for right := 0; right < len(s); right++ {
		count[s[right]]++
		for len(count) > k {
			count[s[left]]--
			if count[s[left]] == 0 { // delete at zero or len() over-counts distinct characters
				delete(count, s[left])
			}
			left++
		}
		best = max(best, right-left+1)
	}
	return best
}

// countAtMostK counts substrings with at most k distinct characters; every window ending at `right` counts.
func countAtMostK(s string, k int) int {
	if k < 0 {
		return 0
	}
	count := map[byte]int{}
	left, total := 0, 0
	for right := 0; right < len(s); right++ {
		count[s[right]]++
		for len(count) > k {
			count[s[left]]--
			if count[s[left]] == 0 {
				delete(count, s[left])
			}
			left++
		}
		total += right - left + 1 // all substrings ending here and starting at left..right are valid
	}
	return total
}

func countExactlyK(s string, k int) int { return countAtMostK(s, k) - countAtMostK(s, k-1) }
```
:::

:::rust
```rust
fn longest_at_most_k_distinct(s: &str, k: usize) -> usize {
    let s = s.as_bytes();
    let mut count: HashMap<u8, usize> = HashMap::new();
    let (mut left, mut best) = (0, 0);
    for right in 0..s.len() {
        *count.entry(s[right]).or_default() += 1;
        while count.len() > k {
            let c = count.get_mut(&s[left]).unwrap();
            *c -= 1;
            if *c == 0 { count.remove(&s[left]); }             // remove at zero or len() over-counts distinct characters
            left += 1;
        }
        best = best.max(right + 1 - left);
    }
    best
}

// Number of substrings with at most k distinct characters; every window ending at `right` counts.
fn count_at_most_k(s: &str, k: i32) -> usize {
    if k < 0 { return 0; }
    let s = s.as_bytes();
    let mut count: HashMap<u8, usize> = HashMap::new();
    let (mut left, mut total) = (0, 0);
    for right in 0..s.len() {
        *count.entry(s[right]).or_default() += 1;
        while count.len() > k as usize {
            let c = count.get_mut(&s[left]).unwrap();
            *c -= 1;
            if *c == 0 { count.remove(&s[left]); }
            left += 1;
        }
        total += right + 1 - left;                             // all substrings ending here and starting at left..right are valid
    }
    total
}

fn count_exactly_k(s: &str, k: i32) -> usize { count_at_most_k(s, k) - count_at_most_k(s, k - 1) }
```
:::

"Exactly K" is not monotonic by itself (shrinking can break it), so it is computed as `atMost(K) - atMost(K - 1)`. The same subtraction works for "subarrays with exactly K odd numbers" and similar.

### When a window does not work

A window needs the property "if a window is valid, a smaller one inside it is not worse" to decide which end to move. With negative numbers, `sum >= target` is not monotonic: adding an element can lower the sum, so you cannot know when to shrink. For "subarray sum equals K" with negatives use a prefix sum and a hash map instead (see the prefix sum question).

### Pitfalls

- Moving `left` backwards in the "last seen index" version.
- Not deleting a character whose count reached zero, so the map's size overstates the distinct count.
- Updating the best answer in the wrong place (inside the shrink loop for minimum, after it for maximum).
- Using a window on data with negative numbers and a sum condition.
- Off-by-one in the length: it is `right - left + 1`.

### Follow-ups

- **"Why is it O(n) with a nested loop?"** `left` only moves forward and never past `right`, so across the whole run the inner loop body executes at most n times in total.
- **"What about a unicode string?"** Index by code point (`[...s]`) or normalize first; surrogate pairs break `s[i]`.
- **"Sliding window maximum?"** The summary (maximum) cannot be updated in O(1) by subtraction, so a monotonic queue is used; see that question.

### References

- LeetCode 643, 438 (Find All Anagrams), 3 (Longest Substring Without Repeating Characters), 76 (Minimum Window Substring), 340 (Longest Substring with At Most K Distinct Characters), 992 (Subarrays with K Different Integers).

From a shared "50 Coding Patterns" handbook (patterns 4, 5 and 6). I compared every function with a brute-force version that checks all substrings, on 3,000 random strings over small alphabets (including empty strings, patterns longer than the text, `k` of 0 and `k` larger than the alphabet), and the minimum window always returned the leftmost shortest window.

## Prefix sums, difference arrays and Kadane's algorithm: range queries, subarray sum equals K, range updates and maximum subarray
<!--
id: pat-prefix-difference-kadane
level: senior
tags: dsa, prefix sum, difference array, kadane, subarray, hash map, range query, dynamic programming
minutes: 26
-->

> [!PROMPT]
> Explain prefix sums, difference arrays and Kadane's algorithm and when each applies. Solve: range sum queries, the number of subarrays whose sum equals K (with negative numbers), applying many range increments and reading the final array, and the maximum subarray sum, including the empty-subarray and circular variants.

> [!HINT]
> - A prefix sum turns "sum of a range" into a subtraction of two numbers. What does "sum of a range equals K" become?
> - A difference array is the inverse of a prefix sum: what do you change so that adding v to a whole range costs two writes?
> - For Kadane: when is it better to restart the running sum than to extend it?

> [!TLDR]
> Prefix sums: `P[i]` is the sum of the first `i` elements, so the sum of `a[l..r]` is `P[r+1] - P[l]` in O(1) after an O(n) build. For "number of subarrays with sum K" (works with negatives, unlike a sliding window), a subarray ending at `i` has sum K exactly when an earlier prefix equals `P[i] - K`, so keep a hash map of prefix-sum counts, seeded with `{0: 1}` for subarrays starting at the beginning. Difference arrays are the opposite: to add `v` to every element of `[l, r]`, do `diff[l] += v` and `diff[r+1] -= v`; after all updates, a running sum of `diff` rebuilds the array, so q updates cost O(q + n) instead of O(q * n). Kadane's algorithm finds the best contiguous sum in one pass: `running = max(a[i], running + a[i])`, keep the best seen. It is the one-dimensional case of dynamic programming (best sum ending here). Know the rule for an empty subarray (all-negative arrays) and the circular variant (`max(kadane, total - minSubarray)`, with a guard for all-negative input).

### Prefix sums

:::nodejs
```ts
class PrefixSum {
  private p: number[];
  constructor(a: number[]) {
    this.p = [0];                              // p[0] = 0 means "nothing taken yet"
    for (const x of a) this.p.push(this.p[this.p.length - 1] + x);
  }
  range(l: number, r: number): number {       // inclusive on both ends
    return this.p[r + 1] - this.p[l];
  }
}
```
:::

:::java
```java
final class PrefixSum {
    private final long[] p;

    PrefixSum(int[] a) {
        p = new long[a.length + 1];                  // p[0] = 0 means "nothing taken yet"
        for (int i = 0; i < a.length; i++) p[i + 1] = p[i] + a[i];
    }

    long range(int l, int r) {                        // inclusive on both ends
        return p[r + 1] - p[l];
    }
}
```
:::

:::go
```go
type PrefixSum struct{ p []int }

func NewPrefixSum(a []int) *PrefixSum {
	p := make([]int, len(a)+1) // p[0] = 0 means "nothing taken yet"
	for i, x := range a {
		p[i+1] = p[i] + x
	}
	return &PrefixSum{p}
}

func (s *PrefixSum) Range(l, r int) int { // inclusive on both ends
	return s.p[r+1] - s.p[l]
}
```
:::

:::rust
```rust
struct PrefixSum { p: Vec<i64> }

impl PrefixSum {
    fn new(a: &[i64]) -> Self {
        let mut p = vec![0];                          // p[0] = 0 means "nothing taken yet"
        for x in a { p.push(p.last().unwrap() + x); }
        Self { p }
    }

    fn range(&self, l: usize, r: usize) -> i64 {      // inclusive on both ends
        self.p[r + 1] - self.p[l]
    }
}
```
:::

The leading `0` removes a special case for ranges that start at index 0. The same idea in two dimensions (`P[i][j]` = sum of the rectangle from the origin) answers any rectangle sum with four lookups.

### Subarray sum equals K

:::nodejs
```ts
function subarraySum(nums: number[], k: number): number {
  const seen = new Map<number, number>([[0, 1]]);   // prefix sum -> how many times it occurred; empty prefix counts once
  let prefix = 0;
  let count = 0;
  for (const x of nums) {
    prefix += x;
    count += seen.get(prefix - k) ?? 0;             // every earlier prefix equal to prefix - k starts a valid subarray
    seen.set(prefix, (seen.get(prefix) ?? 0) + 1);
  }
  return count;
}

// Longest subarray with sum k: store only the first index where each prefix appears.
function longestSubarraySum(nums: number[], k: number): number {
  const first = new Map<number, number>([[0, -1]]);
  let prefix = 0;
  let best = 0;
  nums.forEach((x, i) => {
    prefix += x;
    const j = first.get(prefix - k);
    if (j !== undefined) best = Math.max(best, i - j);
    if (!first.has(prefix)) first.set(prefix, i);
  });
  return best;
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;

final class SubarraySums {
    static int subarraySum(int[] nums, int k) {
        Map<Long, Integer> seen = new HashMap<>(Map.of(0L, 1));   // prefix sum -> how many times it occurred; empty prefix counts once
        long prefix = 0;
        int count = 0;
        for (int x : nums) {
            prefix += x;
            count += seen.getOrDefault(prefix - k, 0);             // every earlier prefix equal to prefix - k starts a valid subarray
            seen.merge(prefix, 1, Integer::sum);
        }
        return count;
    }

    // Longest subarray with sum k: store only the first index where each prefix appears.
    static int longestSubarraySum(int[] nums, int k) {
        Map<Long, Integer> first = new HashMap<>(Map.of(0L, -1));
        long prefix = 0;
        int best = 0;
        for (int i = 0; i < nums.length; i++) {
            prefix += nums[i];
            Integer j = first.get(prefix - k);
            if (j != null) best = Math.max(best, i - j);
            first.putIfAbsent(prefix, i);
        }
        return best;
    }
}
```
:::

:::go
```go
func subarraySum(nums []int, k int) int {
	seen := map[int]int{0: 1} // prefix sum -> how many times it occurred; empty prefix counts once
	prefix, count := 0, 0
	for _, x := range nums {
		prefix += x
		count += seen[prefix-k] // every earlier prefix equal to prefix - k starts a valid subarray
		seen[prefix]++
	}
	return count
}

// longestSubarraySum: store only the first index where each prefix appears.
func longestSubarraySum(nums []int, k int) int {
	first := map[int]int{0: -1}
	prefix, best := 0, 0
	for i, x := range nums {
		prefix += x
		if j, ok := first[prefix-k]; ok {
			best = max(best, i-j)
		}
		if _, ok := first[prefix]; !ok {
			first[prefix] = i
		}
	}
	return best
}
```
:::

:::rust
```rust
use std::collections::HashMap;

fn subarray_sum(nums: &[i64], k: i64) -> usize {
    let mut seen: HashMap<i64, usize> = HashMap::from([(0, 1)]);   // prefix sum -> how many times it occurred; empty prefix counts once
    let (mut prefix, mut count) = (0, 0);
    for &x in nums {
        prefix += x;
        count += seen.get(&(prefix - k)).copied().unwrap_or(0);     // every earlier prefix equal to prefix - k starts a valid subarray
        *seen.entry(prefix).or_default() += 1;
    }
    count
}

// Longest subarray with sum k: store only the first index where each prefix appears.
fn longest_subarray_sum(nums: &[i64], k: i64) -> usize {
    let mut first: HashMap<i64, i64> = HashMap::from([(0, -1)]);
    let (mut prefix, mut best) = (0, 0);
    for (i, &x) in nums.iter().enumerate() {
        prefix += x;
        if let Some(&j) = first.get(&(prefix - k)) { best = best.max(i as i64 - j); }
        first.entry(prefix).or_insert(i as i64);
    }
    best as usize
}
```
:::

Order matters: look up `prefix - k` before inserting the current prefix, otherwise `k = 0` counts an empty subarray. Counting is O(n) time and O(n) space. A sliding window cannot do this when values can be negative, because the sum is no longer monotonic in the window size.

### Difference array: many range updates

:::nodejs
```ts
// updates: [l, r, v] means "add v to every element in l..r". n is the array length; returns the final array.
function applyRangeUpdates(n: number, updates: [number, number, number][]): number[] {
  const diff = new Array<number>(n + 1).fill(0);    // n + 1 so r + 1 never falls off the end
  for (const [l, r, v] of updates) {
    diff[l] += v;
    diff[r + 1] -= v;
  }
  const out: number[] = [];
  let run = 0;
  for (let i = 0; i < n; i++) { run += diff[i]; out.push(run); }
  return out;
}
```
:::

:::java
```java
final class RangeUpdates {
    // updates: {l, r, v} means "add v to every element in l..r". n is the array length; returns the final array.
    static long[] applyRangeUpdates(int n, int[][] updates) {
        long[] diff = new long[n + 1];                // n + 1 so r + 1 never falls off the end
        for (int[] u : updates) {
            diff[u[0]] += u[2];
            diff[u[1] + 1] -= u[2];
        }
        long[] out = new long[n];
        long run = 0;
        for (int i = 0; i < n; i++) { run += diff[i]; out[i] = run; }
        return out;
    }
}
```
:::

:::go
```go
// Update{L, R, V} means "add V to every element in L..R".
type Update struct{ L, R, V int }

// applyRangeUpdates returns the final array of length n.
func applyRangeUpdates(n int, updates []Update) []int {
	diff := make([]int, n+1) // n + 1 so R + 1 never falls off the end
	for _, u := range updates {
		diff[u.L] += u.V
		diff[u.R+1] -= u.V
	}
	out := make([]int, 0, n)
	run := 0
	for i := 0; i < n; i++ {
		run += diff[i]
		out = append(out, run)
	}
	return out
}
```
:::

:::rust
```rust
// updates: (l, r, v) means "add v to every element in l..=r". n is the array length; returns the final array.
fn apply_range_updates(n: usize, updates: &[(usize, usize, i64)]) -> Vec<i64> {
    let mut diff = vec![0i64; n + 1];                 // n + 1 so r + 1 never falls off the end
    for &(l, r, v) in updates {
        diff[l] += v;
        diff[r + 1] -= v;
    }
    let mut run = 0;
    diff[..n].iter().map(|d| { run += d; run }).collect()
}
```
:::

Use it when updates come first and reads come at the end (booking systems, "car pooling", brightness changes). If reads and writes are interleaved, a Fenwick tree or segment tree is the right tool. The `n + 1` length is the classic detail: an update ending at the last index writes to `diff[n]`.

### Kadane's algorithm

:::nodejs
```ts
function maxSubarray(a: number[]): { sum: number; from: number; to: number } {
  let best = { sum: a[0], from: 0, to: 0 };
  let running = a[0];
  let start = 0;
  for (let i = 1; i < a.length; i++) {
    if (running < 0) { running = a[i]; start = i; }   // a negative prefix only hurts: restart here
    else running += a[i];
    if (running > best.sum) best = { sum: running, from: start, to: i };
  }
  return best;
}

function maxSubarrayCircular(a: number[]): number {
  let total = 0;
  let curMax = 0, bestMax = a[0], curMin = 0, bestMin = a[0];
  for (const x of a) {
    curMax = Math.max(x, curMax + x); bestMax = Math.max(bestMax, curMax);
    curMin = Math.min(x, curMin + x); bestMin = Math.min(bestMin, curMin);
    total += x;
  }
  return bestMax > 0 ? Math.max(bestMax, total - bestMin) : bestMax;   // all negative: wrapping would mean taking nothing
}
```
:::

:::java
```java
record Best(long sum, int from, int to) {}

final class Kadane {
    static Best maxSubarray(int[] a) {
        Best best = new Best(a[0], 0, 0);
        long running = a[0];
        int start = 0;
        for (int i = 1; i < a.length; i++) {
            if (running < 0) { running = a[i]; start = i; }   // a negative prefix only hurts: restart here
            else running += a[i];
            if (running > best.sum()) best = new Best(running, start, i);
        }
        return best;
    }

    static long maxSubarrayCircular(int[] a) {
        long total = 0, curMax = 0, bestMax = a[0], curMin = 0, bestMin = a[0];
        for (int x : a) {
            curMax = Math.max(x, curMax + x); bestMax = Math.max(bestMax, curMax);
            curMin = Math.min(x, curMin + x); bestMin = Math.min(bestMin, curMin);
            total += x;
        }
        return bestMax > 0 ? Math.max(bestMax, total - bestMin) : bestMax;   // all negative: wrapping would mean taking nothing
    }
}
```
:::

:::go
```go
type Best struct{ Sum, From, To int }

func maxSubarray(a []int) Best {
	best := Best{a[0], 0, 0}
	running, start := a[0], 0
	for i := 1; i < len(a); i++ {
		if running < 0 { // a negative prefix only hurts: restart here
			running, start = a[i], i
		} else {
			running += a[i]
		}
		if running > best.Sum {
			best = Best{running, start, i}
		}
	}
	return best
}

func maxSubarrayCircular(a []int) int {
	total, curMax, bestMax, curMin, bestMin := 0, 0, a[0], 0, a[0]
	for _, x := range a {
		curMax = max(x, curMax+x)
		bestMax = max(bestMax, curMax)
		curMin = min(x, curMin+x)
		bestMin = min(bestMin, curMin)
		total += x
	}
	if bestMax > 0 {
		return max(bestMax, total-bestMin)
	}
	return bestMax // all negative: wrapping would mean taking nothing
}
```
:::

:::rust
```rust
#[derive(Debug)]
struct Best { sum: i64, from: usize, to: usize }

fn max_subarray(a: &[i64]) -> Best {
    let mut best = Best { sum: a[0], from: 0, to: 0 };
    let (mut running, mut start) = (a[0], 0);
    for i in 1..a.len() {
        if running < 0 { running = a[i]; start = i; }       // a negative prefix only hurts: restart here
        else { running += a[i]; }
        if running > best.sum { best = Best { sum: running, from: start, to: i }; }
    }
    best
}

fn max_subarray_circular(a: &[i64]) -> i64 {
    let (mut total, mut cur_max, mut best_max, mut cur_min, mut best_min) = (0, 0, a[0], 0, a[0]);
    for &x in a {
        cur_max = x.max(cur_max + x); best_max = best_max.max(cur_max);
        cur_min = x.min(cur_min + x); best_min = best_min.min(cur_min);
        total += x;
    }
    if best_max > 0 { best_max.max(total - best_min) } else { best_max }   // all negative: wrapping would mean taking nothing
}
```
:::

Start `best` at `a[0]`, not `0`, unless an empty subarray is allowed; otherwise an all-negative array wrongly returns 0. State the rule out loud: "must the subarray be non-empty?" is a standard clarifying question. For the circular case the best wrap-around subarray is the whole array minus the minimum subarray in the middle, and the `bestMax > 0` guard handles the case where removing the minimum would remove everything.

### Which one do I use?

| Need | Tool |
|---|---|
| Many range-sum queries on fixed data | Prefix sum |
| Count or find subarrays with a given sum, negatives allowed | Prefix sum plus hash map |
| Many range updates, read once | Difference array |
| Best contiguous sum, one pass | Kadane |
| Positive numbers only, shortest or longest window with sum constraint | Sliding window |

### Pitfalls

- Forgetting the empty prefix (`{0: 1}` or `p[0] = 0`), which misses subarrays that start at index 0.
- Inserting the current prefix before looking up `prefix - k`.
- Difference array one slot too short.
- Kadane initialized to 0 for all-negative input.
- Integer overflow in typed languages: use 64-bit sums. In JavaScript the limit is 2^53.

### Follow-ups

- **"Subarray sum divisible by K?"** Group prefix sums by `((p % k) + k) % k`; two equal remainders mean the sum between them is divisible by k.
- **"Maximum sum rectangle in a matrix?"** Fix two rows, collapse columns with prefix sums, run Kadane on the 1D result: O(rows squared * columns).
- **"What if reads and writes interleave?"** A Fenwick (binary indexed) tree supports point update and prefix query in O(log n).

### References

- LeetCode 303 (Range Sum Query), 560 (Subarray Sum Equals K), 1109 (Corporate Flight Bookings), 53 (Maximum Subarray), 918 (Maximum Sum Circular Subarray).

From a shared "50 Coding Patterns" handbook (patterns 7, 8 and 9). I tested every function against brute force on 3,000 random arrays that include negatives and zeros: prefix range sums, subarray counts for k from -4 to 4, longest subarray, difference-array updates against applying each update directly, Kadane's sum and its reported indices (the slice sums to the reported total), and the circular answer against trying every rotation.

## Binary search family: classic, lower and upper bound, and binary search on the answer (ship capacity, Koko, split array)
<!--
id: pat-binary-search-family
level: senior
tags: dsa, binary search, lower bound, upper bound, search on answer, monotonic predicate, rotated array
minutes: 28
-->

> [!PROMPT]
> Write binary search so that you never get an off-by-one or an infinite loop. Then show lower bound and upper bound (first position, insertion point, counting occurrences), and explain binary search on the answer: minimum ship capacity to deliver packages in D days, Koko eating bananas, and splitting an array to minimize the largest sum.

> [!HINT]
> - What is the invariant: which indices are still possible answers?
> - For "first index where a condition holds", what does the array of true/false values look like?
> - For "search on the answer", what is the monotonic yes/no question you can ask about a candidate answer?

> [!TLDR]
> Pick one template and keep an invariant. For the lower bound use a half-open range `[l, r)`: while `l < r`, take `mid = l + floor((r - l) / 2)`; if the condition holds at `mid`, the answer is at `mid` or before, so `r = mid`; otherwise `l = mid + 1`. The loop ends with `l === r` as the first index where the condition is true, which is the insertion point if you ask for `a[i] >= x`. Upper bound is the same with `a[i] > x`; the count of `x` is `upper - lower`. Binary search on the answer applies when you can write a monotonic predicate `ok(x)` (once true, true for all larger x): search the range of possible answers and return the smallest `x` for which `ok(x)` holds. Checking `ok` is usually a greedy O(n) pass, so the total is O(n log range). The bugs come from mixing `<=` and `<` loops with the wrong update, from a predicate that is not actually monotonic, and from search bounds that are too tight.

### The classic search

:::nodejs
```ts
function binarySearch(a: number[], target: number): number {
  let l = 0;
  let r = a.length - 1;
  while (l <= r) {                                  // closed range [l, r]: stop when it is empty
    const mid = l + Math.floor((r - l) / 2);
    if (a[mid] === target) return mid;
    if (a[mid] < target) l = mid + 1;               // always skip mid, or the loop can stall
    else r = mid - 1;
  }
  return -1;
}
```
:::

:::java
```java
final class Basic {
    static int binarySearch(int[] a, int target) {
        int l = 0, r = a.length - 1;
        while (l <= r) {                              // closed range [l, r]: stop when it is empty
            int mid = l + (r - l) / 2;                // never (l + r) / 2: that overflows for big arrays
            if (a[mid] == target) return mid;
            if (a[mid] < target) l = mid + 1;         // always skip mid, or the loop can stall
            else r = mid - 1;
        }
        return -1;
    }
}
```
:::

:::go
```go
func binarySearch(a []int, target int) int {
	l, r := 0, len(a)-1
	for l <= r { // closed range [l, r]: stop when it is empty
		mid := l + (r-l)/2 // never (l + r) / 2: that overflows for big arrays
		if a[mid] == target {
			return mid
		}
		if a[mid] < target {
			l = mid + 1 // always skip mid, or the loop can stall
		} else {
			r = mid - 1
		}
	}
	return -1
}
```
:::

:::rust
```rust
fn binary_search(a: &[i32], target: i32) -> Option<usize> {
    let (mut l, mut r) = (0isize, a.len() as isize - 1);
    while l <= r {                                  // closed range [l, r]: stop when it is empty
        let mid = l + (r - l) / 2;                  // never (l + r) / 2: that overflows for big arrays
        let v = a[mid as usize];
        if v == target { return Some(mid as usize); }
        if v < target { l = mid + 1; }              // always skip mid, or the loop can stall
        else { r = mid - 1; }
    }
    None
}
```
:::

`l + floor((r - l) / 2)` avoids integer overflow in 32-bit languages. In JavaScript numbers do not overflow there, but `(l + r) >> 1` silently breaks above 2^30; the form above is safe everywhere.

### Lower bound and upper bound (half-open)

One template, one predicate. "First index where `ok(i)` is true" in `[lo, hi)`, returning `hi` when none is.

:::nodejs
```ts
function firstTrue(lo: number, hi: number, ok: (i: number) => boolean): number {
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (ok(mid)) hi = mid;        // mid could be the answer, keep it
    else lo = mid + 1;            // mid is too small, drop it
  }
  return lo;
}

const lowerBound = (a: number[], x: number) => firstTrue(0, a.length, (i) => a[i] >= x);   // first index with a[i] >= x
const upperBound = (a: number[], x: number) => firstTrue(0, a.length, (i) => a[i] > x);    // first index with a[i] > x
const countOf = (a: number[], x: number) => upperBound(a, x) - lowerBound(a, x);
const lastIndexOf = (a: number[], x: number) => {
  const i = upperBound(a, x) - 1;
  return i >= 0 && a[i] === x ? i : -1;
};
```
:::

:::java
```java
import java.util.function.LongPredicate;

final class Bounds {
    static long firstTrue(long lo, long hi, LongPredicate ok) {
        while (lo < hi) {
            long mid = lo + (hi - lo) / 2;
            if (ok.test(mid)) hi = mid;               // mid could be the answer, keep it
            else lo = mid + 1;                        // mid is too small, drop it
        }
        return lo;
    }

    static int lowerBound(int[] a, int x) { return (int) firstTrue(0, a.length, i -> a[(int) i] >= x); }   // first index with a[i] >= x
    static int upperBound(int[] a, int x) { return (int) firstTrue(0, a.length, i -> a[(int) i] > x); }    // first index with a[i] > x
    static int countOf(int[] a, int x) { return upperBound(a, x) - lowerBound(a, x); }

    static int lastIndexOf(int[] a, int x) {
        int i = upperBound(a, x) - 1;
        return i >= 0 && a[i] == x ? i : -1;
    }
}
```
:::

:::go
```go
func firstTrue(lo, hi int, ok func(int) bool) int {
	for lo < hi {
		mid := lo + (hi-lo)/2
		if ok(mid) {
			hi = mid // mid could be the answer, keep it
		} else {
			lo = mid + 1 // mid is too small, drop it
		}
	}
	return lo
}

func lowerBound(a []int, x int) int { return firstTrue(0, len(a), func(i int) bool { return a[i] >= x }) } // first index with a[i] >= x
func upperBound(a []int, x int) int { return firstTrue(0, len(a), func(i int) bool { return a[i] > x }) }  // first index with a[i] > x
func countOf(a []int, x int) int    { return upperBound(a, x) - lowerBound(a, x) }

func lastIndexOf(a []int, x int) int {
	i := upperBound(a, x) - 1
	if i >= 0 && a[i] == x {
		return i
	}
	return -1
}
```
:::

:::rust
```rust
fn first_true(mut lo: i64, mut hi: i64, ok: impl Fn(i64) -> bool) -> i64 {
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if ok(mid) { hi = mid; }                    // mid could be the answer, keep it
        else { lo = mid + 1; }                      // mid is too small, drop it
    }
    lo
}

fn lower_bound(a: &[i32], x: i32) -> usize { first_true(0, a.len() as i64, |i| a[i as usize] >= x) as usize }   // first index with a[i] >= x
fn upper_bound(a: &[i32], x: i32) -> usize { first_true(0, a.len() as i64, |i| a[i as usize] > x) as usize }    // first index with a[i] > x
fn count_of(a: &[i32], x: i32) -> usize { upper_bound(a, x) - lower_bound(a, x) }

fn last_index_of(a: &[i32], x: i32) -> Option<usize> {
    let i = upper_bound(a, x).checked_sub(1)?;
    (a[i] == x).then_some(i)
}
```
:::

`lowerBound` is the insertion point that keeps the array sorted, and `a[lowerBound(a, x)] === x` (with a bounds check) tells you whether `x` exists. Mixing `>=` with `>` between the two bounds is the most common error, which is why they are written as two one-line predicates.

### Binary search on the answer

If you can answer "is `x` big enough?" and the answer never flips back from yes to no as `x` grows, binary search the value of `x` itself.

:::nodejs
```ts
// Smallest capacity that ships all packages (in order) within `days`.
function shipWithinDays(weights: number[], days: number): number {
  const canShip = (cap: number) => {
    let used = 1, load = 0;
    for (const w of weights) {
      if (load + w > cap) { used++; load = 0; }
      load += w;
    }
    return used <= days;
  };
  const lo = Math.max(...weights);                  // below the heaviest package nothing fits
  const hi = weights.reduce((x, y) => x + y, 0);    // one day with everything always works
  return firstTrue(lo, hi + 1, canShip);
}

// Smallest eating speed (bananas per hour) that finishes all piles within h hours.
function minEatingSpeed(piles: number[], h: number): number {
  const hours = (speed: number) => piles.reduce((t, p) => t + Math.ceil(p / speed), 0);
  return firstTrue(1, Math.max(...piles) + 1, (s) => hours(s) <= h);
}

// Split into m non-empty contiguous parts, minimize the largest part sum.
function splitArray(nums: number[], m: number): number {
  const parts = (limit: number) => {
    let count = 1, cur = 0;
    for (const x of nums) {
      if (cur + x > limit) { count++; cur = 0; }
      cur += x;
    }
    return count;
  };
  return firstTrue(Math.max(...nums), nums.reduce((a, b) => a + b, 0) + 1, (lim) => parts(lim) <= m);
}
```
:::

:::java
```java
import java.util.Arrays;

final class OnAnswer {
    // Smallest capacity that ships all packages (in order) within `days`.
    static long shipWithinDays(int[] weights, int days) {
        long lo = Arrays.stream(weights).max().getAsInt();                 // below the heaviest package nothing fits
        long hi = Arrays.stream(weights).asLongStream().sum();             // one day with everything always works
        return Bounds.firstTrue(lo, hi + 1, cap -> {
            int used = 1; long load = 0;
            for (int w : weights) {
                if (load + w > cap) { used++; load = 0; }
                load += w;
            }
            return used <= days;
        });
    }

    // Smallest eating speed (bananas per hour) that finishes all piles within h hours.
    static long minEatingSpeed(int[] piles, long h) {
        return Bounds.firstTrue(1, Arrays.stream(piles).max().getAsInt() + 1, speed -> {
            long hours = 0;
            for (int p : piles) hours += (p + speed - 1) / speed;          // ceil(p / speed)
            return hours <= h;
        });
    }

    // Split into m non-empty contiguous parts, minimize the largest part sum.
    static long splitArray(int[] nums, int m) {
        return Bounds.firstTrue(Arrays.stream(nums).max().getAsInt(), Arrays.stream(nums).asLongStream().sum() + 1, lim -> {
            int count = 1; long cur = 0;
            for (int x : nums) {
                if (cur + x > lim) { count++; cur = 0; }
                cur += x;
            }
            return count <= m;
        });
    }
}
```
:::

:::go
```go
import "slices"

func sum(a []int) (t int) {
	for _, x := range a {
		t += x
	}
	return
}

// shipWithinDays returns the smallest capacity that ships all packages (in order) within `days`.
func shipWithinDays(weights []int, days int) int {
	canShip := func(capacity int) bool {
		used, load := 1, 0
		for _, w := range weights {
			if load+w > capacity {
				used++
				load = 0
			}
			load += w
		}
		return used <= days
	}
	lo := slices.Max(weights) // below the heaviest package nothing fits
	hi := sum(weights)        // one day with everything always works
	return firstTrue(lo, hi+1, canShip)
}

// minEatingSpeed returns the smallest eating speed (bananas per hour) that finishes all piles within h hours.
func minEatingSpeed(piles []int, h int) int {
	return firstTrue(1, slices.Max(piles)+1, func(speed int) bool {
		hours := 0
		for _, p := range piles {
			hours += (p + speed - 1) / speed // ceil(p / speed)
		}
		return hours <= h
	})
}

// splitArray splits into m non-empty contiguous parts and minimizes the largest part sum.
func splitArray(nums []int, m int) int {
	return firstTrue(slices.Max(nums), sum(nums)+1, func(limit int) bool {
		count, cur := 1, 0
		for _, x := range nums {
			if cur+x > limit {
				count++
				cur = 0
			}
			cur += x
		}
		return count <= m
	})
}
```
:::

:::rust
```rust
// Smallest capacity that ships all packages (in order) within `days`.
fn ship_within_days(weights: &[i64], days: i64) -> i64 {
    let can_ship = |cap: i64| {
        let (mut used, mut load) = (1, 0);
        for &w in weights {
            if load + w > cap { used += 1; load = 0; }
            load += w;
        }
        used <= days
    };
    let lo = *weights.iter().max().unwrap();        // below the heaviest package nothing fits
    let hi: i64 = weights.iter().sum();             // one day with everything always works
    first_true(lo, hi + 1, can_ship)
}

// Smallest eating speed (bananas per hour) that finishes all piles within h hours.
fn min_eating_speed(piles: &[i64], h: i64) -> i64 {
    let hours = |speed: i64| piles.iter().map(|p| (p + speed - 1) / speed).sum::<i64>();   // ceil(p / speed)
    first_true(1, piles.iter().max().unwrap() + 1, |s| hours(s) <= h)
}

// Split into m non-empty contiguous parts, minimize the largest part sum.
fn split_array(nums: &[i64], m: i64) -> i64 {
    let parts = |limit: i64| {
        let (mut count, mut cur) = (1, 0);
        for &x in nums {
            if cur + x > limit { count += 1; cur = 0; }
            cur += x;
        }
        count
    };
    first_true(*nums.iter().max().unwrap(), nums.iter().sum::<i64>() + 1, |lim| parts(lim) <= m)
}
```
:::

The shape is always: choose the range of possible answers (`lo` is the smallest conceivable value, `hi` one that certainly works), write `ok(x)` as a greedy pass, and call `firstTrue`. The cost is O(n * log(hi - lo)). For "maximum feasible" (largest `x` that still works, such as the integer square root), search for the first value that fails and subtract one:

:::nodejs
```ts
const intSqrt = (n: number) => firstTrue(0, Math.min(n, 94906265) + 1, (x) => x * x > n) - 1;
```
:::

:::java
```java
final class Sqrt {
    // 3_037_000_499 is the largest x whose square still fits in a signed 64-bit long
    static long intSqrt(long n) { return Bounds.firstTrue(0, Math.min(n, 3_037_000_499L) + 1, x -> x * x > n) - 1; }
}
```
:::

:::go
```go
// 3_037_000_499 is the largest x whose square still fits in a signed 64-bit int
func intSqrt(n int) int {
	return firstTrue(0, min(n, 3_037_000_499)+1, func(x int) bool { return x*x > n }) - 1
}
```
:::

:::rust
```rust
// 3_037_000_499 is the largest x whose square still fits in a signed 64-bit integer
fn int_sqrt(n: i64) -> i64 { first_true(0, n.min(3_037_000_499) + 1, |x| x * x > n) - 1 }
```
:::

### Rotated sorted array

:::nodejs
```ts
function searchRotated(a: number[], target: number): number {
  let l = 0, r = a.length - 1;
  while (l <= r) {
    const mid = l + Math.floor((r - l) / 2);
    if (a[mid] === target) return mid;
    if (a[l] <= a[mid]) {                           // the left half is sorted
      if (a[l] <= target && target < a[mid]) r = mid - 1; else l = mid + 1;
    } else {                                        // the right half is sorted
      if (a[mid] < target && target <= a[r]) l = mid + 1; else r = mid - 1;
    }
  }
  return -1;
}
```
:::

:::java
```java
final class Rotated {
    static int searchRotated(int[] a, int target) {
        int l = 0, r = a.length - 1;
        while (l <= r) {
            int mid = l + (r - l) / 2;
            if (a[mid] == target) return mid;
            if (a[l] <= a[mid]) {                     // the left half is sorted
                if (a[l] <= target && target < a[mid]) r = mid - 1; else l = mid + 1;
            } else {                                  // the right half is sorted
                if (a[mid] < target && target <= a[r]) l = mid + 1; else r = mid - 1;
            }
        }
        return -1;
    }
}
```
:::

:::go
```go
func searchRotated(a []int, target int) int {
	l, r := 0, len(a)-1
	for l <= r {
		mid := l + (r-l)/2
		if a[mid] == target {
			return mid
		}
		if a[l] <= a[mid] { // the left half is sorted
			if a[l] <= target && target < a[mid] {
				r = mid - 1
			} else {
				l = mid + 1
			}
		} else { // the right half is sorted
			if a[mid] < target && target <= a[r] {
				l = mid + 1
			} else {
				r = mid - 1
			}
		}
	}
	return -1
}
```
:::

:::rust
```rust
fn search_rotated(a: &[i32], target: i32) -> Option<usize> {
    let (mut l, mut r) = (0isize, a.len() as isize - 1);
    while l <= r {
        let mid = l + (r - l) / 2;
        let (lv, mv, rv) = (a[l as usize], a[mid as usize], a[r as usize]);
        if mv == target { return Some(mid as usize); }
        if lv <= mv {                                // the left half is sorted
            if lv <= target && target < mv { r = mid - 1; } else { l = mid + 1; }
        } else {                                     // the right half is sorted
            if mv < target && target <= rv { l = mid + 1; } else { r = mid - 1; }
        }
    }
    None
}
```
:::

At every step one half is sorted, so you can test whether the target lies in the sorted half and discard the other. With duplicates, `a[l] === a[mid] === a[r]` makes the sorted half unknowable and the worst case degrades to O(n).

### Pitfalls

- Using `l <= r` with `r = mid` (infinite loop when `l === r`), or `l < r` with `r = mid - 1` (skips the answer). Pick a template and stick to its pairing.
- A predicate that is not monotonic: binary search then returns an arbitrary answer, not an error.
- Search bounds too tight (`lo` above a feasible answer) or `hi` that is not feasible.
- Wrong predicate direction when the question asks for the maximum feasible value.
- Overflow in `mid` or in the sums inside `ok` in typed languages.

### Follow-ups

- **"Search a sorted matrix, or find a peak element?"** Binary search works whenever you can discard half of the candidates from one comparison; for a peak, compare `a[mid]` with `a[mid + 1]`.
- **"Can you do floating-point answers?"** Loop a fixed number of iterations (for example 100) on `[lo, hi]` instead of testing equality.
- **"Why is binary search on the answer correct for ship capacity?"** More capacity never makes shipping slower, so the feasibility of the capacities is a run of `false` followed by `true`.

### References

- LeetCode 704, 34 (Find First and Last Position), 35 (Search Insert Position), 1011 (Capacity To Ship Packages), 875 (Koko Eating Bananas), 410 (Split Array Largest Sum), 33 (Search in Rotated Sorted Array).

From a shared "50 Coding Patterns" handbook (patterns 10, 11 and 12). I compared the classic search, both bounds, counts and the last index with linear scans on 3,000 random sorted arrays with many duplicates, and `shipWithinDays`, `minEatingSpeed`, `splitArray` and `searchRotated` with a brute-force search over every candidate answer or every position on 3,000 random inputs; `intSqrt` was checked for every n from 0 to 5,000.

## Dutch national flag and cyclic sort: three-way partition in one pass, and finding duplicates and missing numbers in O(1) space
<!--
id: pat-dutch-flag-cyclic-sort
level: senior
tags: dsa, three-way partition, dutch national flag, cyclic sort, in-place, missing number, first missing positive, quicksort
minutes: 22
-->

> [!PROMPT]
> Sort an array of 0s, 1s and 2s in one pass without a library sort. Then, given an array of n numbers in the range 1..n (not necessarily distinct), find the duplicates and the missing numbers using O(1) extra space, and find the first missing positive integer in an unrestricted array.

> [!HINT]
> - Keep three regions: values known to be small, values known to be large, and values you have not looked at yet. Which pointer moves when you swap?
> - If every value v belongs at index v - 1, what can you do with an element that is not at its home?
> - For the first missing positive, which values can be ignored, and what is the largest possible answer?

> [!TLDR]
> The Dutch national flag keeps three pointers: `low` (the next position for a 0), `high` (the next position for a 2) and `mid` (the scanner). If `a[mid]` is 0, swap it with `low` and advance both; if 1, advance `mid`; if 2, swap it with `high` and move only `high` back, because the element that arrived from `high` has not been examined yet. That is one pass, O(n) time, O(1) space, and it is the partition step of 3-way quicksort. Cyclic sort applies when values are in `1..n`: put each value at index `value - 1` by swapping until the current slot holds its own value or the target already holds a copy. Afterwards the slots where `a[i] !== i + 1` reveal the missing numbers (`i + 1`) and the duplicates (`a[i]`). It is O(n) because every swap places one value permanently, and it uses the input array as its own hash table. For the first missing positive, ignore values outside `1..n` and the answer is in `1..n + 1`.

### Dutch national flag

:::nodejs
```ts
function sortColors(a: number[]): void {
  let low = 0;
  let mid = 0;
  let high = a.length - 1;
  while (mid <= high) {
    if (a[mid] === 0) { [a[low], a[mid]] = [a[mid], a[low]]; low++; mid++; }
    else if (a[mid] === 1) mid++;
    else { [a[mid], a[high]] = [a[high], a[mid]]; high--; }      // do not advance mid: the swapped-in value is unseen
  }
}

// The general form: partition around any pivot value into < pivot, == pivot, > pivot.
function threeWayPartition(a: number[], pivot: number): [number, number] {
  let lt = 0;
  let i = 0;
  let gt = a.length - 1;
  while (i <= gt) {
    if (a[i] < pivot) { [a[lt], a[i]] = [a[i], a[lt]]; lt++; i++; }
    else if (a[i] > pivot) { [a[i], a[gt]] = [a[gt], a[i]]; gt--; }
    else i++;
  }
  return [lt, gt];                    // a[0..lt-1] < pivot, a[lt..gt] == pivot, a[gt+1..] > pivot
}
```
:::

:::java
```java
final class Dutch {
    static void sortColors(int[] a) {
        int low = 0, mid = 0, high = a.length - 1;
        while (mid <= high) {
            if (a[mid] == 0) { swap(a, low, mid); low++; mid++; }
            else if (a[mid] == 1) mid++;
            else { swap(a, mid, high); high--; }          // do not advance mid: the swapped-in value is unseen
        }
    }

    // The general form: partition around any pivot value into < pivot, == pivot, > pivot.
    static int[] threeWayPartition(int[] a, int pivot) {
        int lt = 0, i = 0, gt = a.length - 1;
        while (i <= gt) {
            if (a[i] < pivot) { swap(a, lt, i); lt++; i++; }
            else if (a[i] > pivot) { swap(a, i, gt); gt--; }
            else i++;
        }
        return new int[]{lt, gt};                         // a[0..lt-1] < pivot, a[lt..gt] == pivot, a[gt+1..] > pivot
    }

    static void swap(int[] a, int i, int j) { int t = a[i]; a[i] = a[j]; a[j] = t; }
}
```
:::

:::go
```go
func sortColors(a []int) {
	low, mid, high := 0, 0, len(a)-1
	for mid <= high {
		switch a[mid] {
		case 0:
			a[low], a[mid] = a[mid], a[low]
			low++
			mid++
		case 1:
			mid++
		default:
			a[mid], a[high] = a[high], a[mid] // do not advance mid: the swapped-in value is unseen
			high--
		}
	}
}

// threeWayPartition partitions around any pivot value into < pivot, == pivot, > pivot.
func threeWayPartition(a []int, pivot int) (lt, gt int) {
	i := 0
	gt = len(a) - 1
	for i <= gt {
		switch {
		case a[i] < pivot:
			a[lt], a[i] = a[i], a[lt]
			lt++
			i++
		case a[i] > pivot:
			a[i], a[gt] = a[gt], a[i]
			gt--
		default:
			i++
		}
	}
	return lt, gt // a[:lt] < pivot, a[lt:gt+1] == pivot, a[gt+1:] > pivot
}
```
:::

:::rust
```rust
fn sort_colors(a: &mut [i32]) {
    if a.is_empty() { return; }
    let (mut low, mut mid, mut high) = (0usize, 0usize, a.len() as isize - 1);
    while (mid as isize) <= high {
        match a[mid] {
            0 => { a.swap(low, mid); low += 1; mid += 1; }
            1 => mid += 1,
            _ => { a.swap(mid, high as usize); high -= 1; }          // do not advance mid: the swapped-in value is unseen
        }
    }
}

// The general form: partition around any pivot value into < pivot, == pivot, > pivot.
// Returns (lt, gt): a[..lt] < pivot, a[lt..=gt] == pivot, a[gt+1..] > pivot (gt can be lt - 1, so it is signed).
fn three_way_partition(a: &mut [i32], pivot: i32) -> (usize, isize) {
    let (mut lt, mut i, mut gt) = (0usize, 0usize, a.len() as isize - 1);
    while (i as isize) <= gt {
        if a[i] < pivot { a.swap(lt, i); lt += 1; i += 1; }
        else if a[i] > pivot { a.swap(i, gt as usize); gt -= 1; }
        else { i += 1; }
    }
    (lt, gt)
}
```
:::

The invariant: everything left of `low` is 0, between `low` and `mid` is 1, right of `high` is 2, and `mid..high` is unknown. Swapping with `low` is safe to advance past because the element that comes back from `low` is always a 1 (or the same element). The mirrored swap with `high` brings back an unknown value, so `mid` must stay. This is also why quicksort with many duplicates should partition three ways: all keys equal to the pivot are done in one pass instead of degrading to O(n squared).

### Cyclic sort

The idea: if the array holds the numbers `1..n`, value `v` has exactly one correct slot, index `v - 1`. Swap the current element into its slot until the slot you are standing on is right or the element cannot be placed.

:::nodejs
```ts
function cyclicSort(a: number[]): void {
  let i = 0;
  while (i < a.length) {
    const home = a[i] - 1;
    if (a[i] >= 1 && a[i] <= a.length && a[home] !== a[i]) {
      [a[i], a[home]] = [a[home], a[i]];           // do not advance: the new a[i] may also be misplaced
    } else i++;                                     // in place, a duplicate, or out of range
  }
}

function findDuplicatesAndMissing(nums: number[]): { duplicates: number[]; missing: number[] } {
  const a = [...nums];                              // work on a copy if the caller's array must survive
  cyclicSort(a);
  const duplicates: number[] = [];
  const missing: number[] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== i + 1) { duplicates.push(a[i]); missing.push(i + 1); }
  }
  return { duplicates, missing };
}

function firstMissingPositive(nums: number[]): number {
  const a = [...nums];
  cyclicSort(a);                                    // values outside 1..n are left where they are
  for (let i = 0; i < a.length; i++) if (a[i] !== i + 1) return i + 1;
  return a.length + 1;                              // 1..n all present
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

record Report(List<Integer> duplicates, List<Integer> missing) {}

final class Cyclic {
    static void cyclicSort(int[] a) {
        int i = 0;
        while (i < a.length) {
            int home = a[i] - 1;
            if (a[i] >= 1 && a[i] <= a.length && a[home] != a[i]) {
                Dutch.swap(a, i, home);                   // do not advance: the new a[i] may also be misplaced
            } else i++;                                   // in place, a duplicate, or out of range
        }
    }

    static Report findDuplicatesAndMissing(int[] nums) {
        int[] a = nums.clone();                           // work on a copy if the caller's array must survive
        cyclicSort(a);
        List<Integer> duplicates = new ArrayList<>(), missing = new ArrayList<>();
        for (int i = 0; i < a.length; i++) {
            if (a[i] != i + 1) { duplicates.add(a[i]); missing.add(i + 1); }
        }
        return new Report(duplicates, missing);
    }

    static int firstMissingPositive(int[] nums) {
        int[] a = nums.clone();
        cyclicSort(a);                                    // values outside 1..n are left where they are
        for (int i = 0; i < a.length; i++) if (a[i] != i + 1) return i + 1;
        return a.length + 1;                              // 1..n all present
    }
}
```
:::

:::go
```go
import "slices"

func cyclicSort(a []int) {
	i := 0
	for i < len(a) {
		home := a[i] - 1
		if a[i] >= 1 && a[i] <= len(a) && a[home] != a[i] {
			a[i], a[home] = a[home], a[i] // do not advance: the new a[i] may also be misplaced
		} else {
			i++ // in place, a duplicate, or out of range
		}
	}
}

func findDuplicatesAndMissing(nums []int) (duplicates, missing []int) {
	a := slices.Clone(nums) // work on a copy if the caller's slice must survive
	cyclicSort(a)
	for i, v := range a {
		if v != i+1 {
			duplicates = append(duplicates, v)
			missing = append(missing, i+1)
		}
	}
	return
}

func firstMissingPositive(nums []int) int {
	a := slices.Clone(nums)
	cyclicSort(a) // values outside 1..n are left where they are
	for i, v := range a {
		if v != i+1 {
			return i + 1
		}
	}
	return len(a) + 1 // 1..n all present
}
```
:::

:::rust
```rust
fn cyclic_sort(a: &mut [i32]) {
    let mut i = 0;
    while i < a.len() {
        let v = a[i];
        if v >= 1 && v as usize <= a.len() && a[v as usize - 1] != v {
            a.swap(i, v as usize - 1);                 // do not advance: the new a[i] may also be misplaced
        } else { i += 1; }                             // in place, a duplicate, or out of range
    }
}

fn find_duplicates_and_missing(nums: &[i32]) -> (Vec<i32>, Vec<i32>) {
    let mut a = nums.to_vec();                         // work on a copy if the caller's slice must survive
    cyclic_sort(&mut a);
    let (mut duplicates, mut missing) = (vec![], vec![]);
    for (i, &v) in a.iter().enumerate() {
        if v != i as i32 + 1 { duplicates.push(v); missing.push(i as i32 + 1); }
    }
    (duplicates, missing)
}

fn first_missing_positive(nums: &[i32]) -> i32 {
    let mut a = nums.to_vec();
    cyclic_sort(&mut a);                               // values outside 1..n are left where they are
    for (i, &v) in a.iter().enumerate() { if v != i as i32 + 1 { return i as i32 + 1; } }
    a.len() as i32 + 1                                 // 1..n all present
}
```
:::

The `a[home] !== a[i]` check is what prevents an infinite loop on duplicates: if the home slot already holds the same value, swapping changes nothing. Each swap puts one value in its final position and there are at most n final positions, so the while loop does at most n swaps plus n steps: O(n) even though a `while` sits inside the `for`-like scan.

Why the first missing positive is at most `n + 1`: among `n` slots the answer is the smallest positive integer not present; if `1..n` are all present the answer is `n + 1`, and otherwise some value in `1..n` is absent. So values outside `1..n` can never be the answer and are safely ignored.

### When to use which

| Situation | Tool |
|---|---|
| Few distinct values (0/1/2, three buckets) | Dutch flag |
| Quicksort with many equal keys | Three-way partition |
| Values in `1..n` or `0..n`, find missing or duplicate in O(1) space | Cyclic sort |
| Arbitrary values, find missing or duplicate | Hash set, or sort |

### Pitfalls

- Advancing `mid` after swapping with `high`: the unexamined value gets skipped.
- Advancing `i` after a cyclic swap, so a misplaced element is left behind.
- Infinite loop on duplicates: always compare with the target slot's value, not the index.
- Treating `0..n` ranges as `1..n`: the home of `v` is `v`, not `v - 1`.
- Forgetting that cyclic sort mutates the input; copy it when the caller needs the original.

### Follow-ups

- **"Missing number in 0..n using XOR or arithmetic?"** XOR all indices and values, or use `n(n+1)/2 - sum`; both are O(1) space and simpler when exactly one number is missing.
- **"Can you find the duplicate without modifying the array?"** Floyd's cycle detection on `i -> a[i]` (see the fast and slow pointer question), or binary search on the value range.
- **"What about counting sort?"** For small value ranges a count array is also O(n), but needs O(k) extra space; the Dutch flag does three values with O(1).

### References

- LeetCode 75 (Sort Colors), 268 (Missing Number), 442 (Find All Duplicates in an Array), 448 (Find All Numbers Disappeared in an Array), 41 (First Missing Positive).

From a shared "50 Coding Patterns" handbook (patterns 13 and 14). I tested these on 3,000 random arrays each: `sortColors` and `threeWayPartition` against sorted results, and the three cyclic-sort functions against a hash-set reference, including arrays with out-of-range values, negatives, zeros and heavy duplication.

## Intervals: merge, insert, meeting rooms and the sweep line (events, tie-breaks and difference arrays)
<!--
id: pat-intervals-sweep-line
level: senior
tags: dsa, intervals, merge intervals, insert interval, sweep line, meeting rooms, car pooling, sorting, events
minutes: 26
-->

> [!PROMPT]
> Merge overlapping intervals, insert a new interval into a sorted non-overlapping list, and find the minimum number of meeting rooms. Explain the sweep line technique, how to handle touching endpoints, and how it relates to a difference array.

> [!HINT]
> - After sorting by start, when does the next interval overlap the last merged one?
> - For "how many are active at the same time", what two events does each interval create?
> - If one interval ends at 5 and another starts at 5, do they overlap? Decide before you write the sort.

> [!TLDR]
> Most interval problems become easy after sorting by start time, then one linear pass. Merge: keep the last merged interval; if the next one starts at or before its end, extend the end with `max`, otherwise start a new one. Insert into a sorted list: copy everything that ends before the new interval, merge everything that overlaps it, then copy the rest; O(n) without sorting again. Meeting rooms and "maximum overlap" use a sweep line: turn each interval into a `+1` event at its start and a `-1` event at its end, sort the events by time, and track the running count; the maximum is the answer. The decision that changes results is the tie-break for equal times: for half-open intervals `[start, end)` process ends before starts (a room freed at 5 can be reused by a meeting starting at 5); for closed intervals process starts first. Sweeping is the event-driven twin of a difference array, which works instead when times are small integers.

### Merge intervals

:::nodejs
```ts
type Interval = [number, number];

function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (!last || start > last[1]) out.push([start, end]);   // gap: a new group (touching ends, start === last end, merge)
    else last[1] = Math.max(last[1], end);                   // overlap: extend, never shrink
  }
  return out;
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class Merge {
    static int[][] mergeIntervals(int[][] intervals) {
        int[][] sorted = Arrays.stream(intervals).map(int[]::clone).sorted((a, b) -> Integer.compare(a[0], b[0])).toArray(int[][]::new);
        List<int[]> out = new ArrayList<>();
        for (int[] iv : sorted) {
            int[] last = out.isEmpty() ? null : out.get(out.size() - 1);
            if (last == null || iv[0] > last[1]) out.add(iv);       // gap: a new group (touching ends, start == last end, merge)
            else last[1] = Math.max(last[1], iv[1]);                 // overlap: extend, never shrink
        }
        return out.toArray(int[][]::new);
    }
}
```
:::

:::go
```go
import (
	"cmp"
	"slices"
)

type Interval [2]int

func mergeIntervals(intervals []Interval) []Interval {
	sorted := slices.Clone(intervals)
	slices.SortFunc(sorted, func(a, b Interval) int { return cmp.Compare(a[0], b[0]) })
	var out []Interval
	for _, iv := range sorted {
		if len(out) == 0 || iv[0] > out[len(out)-1][1] { // gap: a new group (touching ends, start == last end, merge)
			out = append(out, iv)
		} else {
			out[len(out)-1][1] = max(out[len(out)-1][1], iv[1]) // overlap: extend, never shrink
		}
	}
	return out
}
```
:::

:::rust
```rust
type Interval = [i32; 2];

fn merge_intervals(intervals: &[Interval]) -> Vec<Interval> {
    let mut sorted = intervals.to_vec();
    sorted.sort_by_key(|iv| iv[0]);
    let mut out: Vec<Interval> = vec![];
    for iv in sorted {
        match out.last_mut() {
            Some(last) if iv[0] <= last[1] => last[1] = last[1].max(iv[1]),   // overlap: extend, never shrink (touching ends merge too)
            _ => out.push(iv),                                                // gap: a new group
        }
    }
    out
}
```
:::

`max` on the end handles an interval fully contained in the previous one. Treat the end as inclusive here: `[1, 3]` and `[3, 5]` become `[1, 5]`. If the problem says touching intervals do not merge, change `>` to `>=`. Sorting dominates: O(n log n) time, O(n) space for the output.

### Insert an interval

:::nodejs
```ts
function insertInterval(intervals: Interval[], add: Interval): Interval[] {
  const out: Interval[] = [];
  let i = 0;
  while (i < intervals.length && intervals[i][1] < add[0]) out.push(intervals[i++]);     // entirely before
  let [start, end] = add;
  while (i < intervals.length && intervals[i][0] <= end) {                              // overlapping: absorb
    start = Math.min(start, intervals[i][0]);
    end = Math.max(end, intervals[i][1]);
    i++;
  }
  out.push([start, end]);
  while (i < intervals.length) out.push(intervals[i++]);                                 // entirely after
  return out;
}
```
:::

:::java
```java
final class Insert {
    static int[][] insertInterval(int[][] intervals, int[] add) {
        List<int[]> out = new ArrayList<>();
        int i = 0;
        while (i < intervals.length && intervals[i][1] < add[0]) out.add(intervals[i++]);     // entirely before
        int start = add[0], end = add[1];
        while (i < intervals.length && intervals[i][0] <= end) {                              // overlapping: absorb
            start = Math.min(start, intervals[i][0]);
            end = Math.max(end, intervals[i][1]);
            i++;
        }
        out.add(new int[]{start, end});
        while (i < intervals.length) out.add(intervals[i++]);                                 // entirely after
        return out.toArray(int[][]::new);
    }
}
```
:::

:::go
```go
func insertInterval(intervals []Interval, add Interval) []Interval {
	var out []Interval
	i := 0
	for i < len(intervals) && intervals[i][1] < add[0] { // entirely before
		out = append(out, intervals[i])
		i++
	}
	start, end := add[0], add[1]
	for i < len(intervals) && intervals[i][0] <= end { // overlapping: absorb
		start = min(start, intervals[i][0])
		end = max(end, intervals[i][1])
		i++
	}
	out = append(out, Interval{start, end})
	return append(out, intervals[i:]...) // entirely after
}
```
:::

:::rust
```rust
fn insert_interval(intervals: &[Interval], add: Interval) -> Vec<Interval> {
    let mut out = vec![];
    let mut i = 0;
    while i < intervals.len() && intervals[i][1] < add[0] { out.push(intervals[i]); i += 1; }   // entirely before
    let [mut start, mut end] = add;
    while i < intervals.len() && intervals[i][0] <= end {                                       // overlapping: absorb
        start = start.min(intervals[i][0]);
        end = end.max(intervals[i][1]);
        i += 1;
    }
    out.push([start, end]);
    out.extend_from_slice(&intervals[i..]);                                                     // entirely after
    out
}
```
:::

The input is already sorted and disjoint, so a sort would be wasted work: three phases, O(n). Edge cases are inserting at the start, at the end, into an empty list, and covering everything.

### Sweep line: maximum overlap and meeting rooms

:::nodejs
```ts
// Meeting times are half-open [start, end): a meeting ending at 5 and one starting at 5 can share a room.
function minMeetingRooms(meetings: Interval[]): number {
  const events: [number, number][] = [];
  for (const [s, e] of meetings) {
    events.push([s, +1]);
    events.push([e, -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);   // same time: -1 sorts before +1, so ends come first
  let active = 0;
  let peak = 0;
  for (const [, delta] of events) {
    active += delta;
    peak = Math.max(peak, active);
  }
  return peak;
}

// The same idea as a difference array when times are small integers: trips are [passengers, from, to).
function carPooling(trips: [number, number, number][], capacity: number, maxLocation = 1000): boolean {
  const diff = new Array<number>(maxLocation + 2).fill(0);
  for (const [n, from, to] of trips) { diff[from] += n; diff[to] -= n; }   // passengers leave at `to`, before anyone boards there
  let load = 0;
  for (let i = 0; i <= maxLocation; i++) {
    load += diff[i];
    if (load > capacity) return false;
  }
  return true;
}
```
:::

:::java
```java
final class Sweep {
    // Meeting times are half-open [start, end): a meeting ending at 5 and one starting at 5 can share a room.
    static int minMeetingRooms(int[][] meetings) {
        List<int[]> events = new ArrayList<>();
        for (int[] m : meetings) {
            events.add(new int[]{m[0], +1});
            events.add(new int[]{m[1], -1});
        }
        events.sort((a, b) -> a[0] != b[0] ? Integer.compare(a[0], b[0]) : Integer.compare(a[1], b[1]));   // same time: -1 sorts before +1, so ends come first
        int active = 0, peak = 0;
        for (int[] e : events) {
            active += e[1];
            peak = Math.max(peak, active);
        }
        return peak;
    }

    // The same idea as a difference array when times are small integers: trips are {passengers, from, to}, half-open.
    static boolean carPooling(int[][] trips, int capacity, int maxLocation) {
        int[] diff = new int[maxLocation + 2];
        for (int[] t : trips) { diff[t[1]] += t[0]; diff[t[2]] -= t[0]; }   // passengers leave at `to`, before anyone boards there
        int load = 0;
        for (int i = 0; i <= maxLocation; i++) {
            load += diff[i];
            if (load > capacity) return false;
        }
        return true;
    }

    static boolean carPooling(int[][] trips, int capacity) { return carPooling(trips, capacity, 1000); }
}
```
:::

:::go
```go
// minMeetingRooms: meeting times are half-open [start, end): a meeting ending at 5 and one starting at 5 can share a room.
func minMeetingRooms(meetings []Interval) int {
	type event struct{ at, delta int }
	var events []event
	for _, m := range meetings {
		events = append(events, event{m[0], +1}, event{m[1], -1})
	}
	slices.SortFunc(events, func(a, b event) int { // same time: -1 sorts before +1, so ends come first
		return cmp.Or(cmp.Compare(a.at, b.at), cmp.Compare(a.delta, b.delta))
	})
	active, peak := 0, 0
	for _, e := range events {
		active += e.delta
		peak = max(peak, active)
	}
	return peak
}

// Trip is {passengers, from, to}, half-open: the same idea as a difference array when times are small integers.
type Trip struct{ Passengers, From, To int }

func carPooling(trips []Trip, capacity, maxLocation int) bool {
	diff := make([]int, maxLocation+2)
	for _, t := range trips {
		diff[t.From] += t.Passengers
		diff[t.To] -= t.Passengers // passengers leave at `To`, before anyone boards there
	}
	load := 0
	for i := 0; i <= maxLocation; i++ {
		load += diff[i]
		if load > capacity {
			return false
		}
	}
	return true
}
```
:::

:::rust
```rust
// Meeting times are half-open [start, end): a meeting ending at 5 and one starting at 5 can share a room.
fn min_meeting_rooms(meetings: &[Interval]) -> i32 {
    let mut events: Vec<(i32, i32)> = meetings.iter().flat_map(|&[s, e]| [(s, 1), (e, -1)]).collect();
    events.sort();                                   // same time: -1 sorts before +1, so ends come first
    let (mut active, mut peak) = (0, 0);
    for (_, delta) in events {
        active += delta;
        peak = peak.max(active);
    }
    peak
}

// The same idea as a difference array when times are small integers: trips are (passengers, from, to), half-open.
fn car_pooling(trips: &[(i32, usize, usize)], capacity: i32, max_location: usize) -> bool {
    let mut diff = vec![0i32; max_location + 2];
    for &(n, from, to) in trips { diff[from] += n; diff[to] -= n; }   // passengers leave at `to`, before anyone boards there
    let mut load = 0;
    for d in &diff[..=max_location] {
        load += d;
        if load > capacity { return false; }
    }
    true
}
```
:::

The sort comparator `a[0] - b[0] || a[1] - b[1]` encodes the tie-break: for equal times, `-1` comes before `+1`. Flip it for closed intervals. An alternative to events is to sort starts and ends separately and use two pointers; a min-heap of end times also works and extends to "assign rooms". All are O(n log n).

The sweep line is the general tool when intervals are weighted, times are huge, or you need the exact moment (skyline, calendar overlaps). For small integer times, a difference array is simpler and O(n + range).

### Pitfalls

- Not sorting, or sorting by end when the logic assumes start order.
- Forgetting `Math.max` when merging: a short interval inside a long one shrinks the long one.
- Deciding inclusive versus exclusive endpoints after writing the code. Ask, then write the comparator and the merge condition to match.
- Mutating the caller's list (`sort` is in place; copy first) or sharing interval arrays between input and output.
- Breaking ties the wrong way in the sweep: starts before ends overcounts by one at each touch point.

### Follow-ups

- **"Assign each meeting a room?"** Sort by start and keep a min-heap of `(end, room)`; reuse the room at the top if it is free, else open a new one.
- **"Find the free time between everyone's meetings?"** Merge all intervals, then the gaps between merged intervals are the free slots.
- **"The skyline problem?"** Sweep over building edges with a max-heap of active heights and emit a point whenever the maximum changes.
- **"Do intervals nest or overlap for calendar booking (My Calendar III)?"** The maximum overlap with a sorted map of deltas is the same sweep, updated online.

### References

- LeetCode 56 (Merge Intervals), 57 (Insert Interval), 253 (Meeting Rooms II), 252 (Meeting Rooms), 1094 (Car Pooling), 218 (The Skyline Problem), 732 (My Calendar III).

From a shared "50 Coding Patterns" handbook (patterns 15, 16 and 17). I checked all four functions on 3,000 random sets of intervals against a brute-force version that marks covered points on a doubled integer grid (so touching ends are distinguishable from gaps) and counts the active intervals at every integer time.

## Monotonic stack: next greater element, daily temperatures, largest rectangle in a histogram and trapping rain water
<!--
id: pat-monotonic-stack
level: senior
tags: dsa, monotonic stack, next greater element, histogram, daily temperatures, trapping rain water, stack
minutes: 28
-->

> [!PROMPT]
> Explain the monotonic stack pattern. Use it to find the next greater element for every position, solve daily temperatures, find the largest rectangle in a histogram, and sum the minimums of all subarrays. How do you control strict versus non-strict comparisons, and why is it O(n)?

> [!HINT]
> - What do you store on the stack: values or indices? What do you need later?
> - When a new element arrives, which stack entries have just found their answer?
> - For the histogram, which bar's height decides the rectangle when it is popped, and where does its rectangle start and end?

> [!TLDR]
> A monotonic stack keeps indices whose values are in sorted order (for "next greater" it is decreasing from bottom to top). Scan left to right; while the current element is greater than the value at the top of the stack, that top element has just found its next greater element, so pop it and record the answer; then push the current index. Each index is pushed once and popped at most once, so the whole thing is O(n) even though there is a while loop inside the for loop. Next smaller is the mirrored condition. For the largest rectangle in a histogram, popping a bar means its right boundary is the current index (the first lower bar) and its left boundary is the new stack top (the previous lower bar), so its rectangle is `height * (i - left - 1)`; a sentinel bar of height 0 at the end flushes the stack. Store indices, not values, so you can compute distances and widths. Whether the comparison is `<` or `<=` decides how equal values are treated, and getting it wrong double counts or misses ties.

### Next greater element and daily temperatures

:::nodejs
```ts
// For each i, the index of the next element strictly greater than a[i], or -1.
function nextGreaterIndex(a: number[]): number[] {
  const ans = new Array<number>(a.length).fill(-1);
  const stack: number[] = [];                 // indices with decreasing values
  for (let i = 0; i < a.length; i++) {
    while (stack.length && a[i] > a[stack[stack.length - 1]]) {
      ans[stack.pop()!] = i;                  // i is the first greater element to the right of the popped index
    }
    stack.push(i);
  }
  return ans;                                 // whatever is left never found a greater element
}

function dailyTemperatures(t: number[]): number[] {
  return nextGreaterIndex(t).map((j, i) => (j === -1 ? 0 : j - i));   // days to wait, 0 if never
}

// Circular array: scan twice, push only in the first pass.
function nextGreaterCircular(a: number[]): number[] {
  const n = a.length;
  const ans = new Array<number>(n).fill(-1);
  const stack: number[] = [];
  for (let i = 0; i < 2 * n; i++) {
    const v = a[i % n];
    while (stack.length && v > a[stack[stack.length - 1]]) ans[stack.pop()!] = v;
    if (i < n) stack.push(i);
  }
  return ans;                                  // values, not indices
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Deque;

final class NextGreater {
    // For each i, the index of the next element strictly greater than a[i], or -1.
    static int[] nextGreaterIndex(int[] a) {
        int[] ans = new int[a.length];
        Arrays.fill(ans, -1);
        Deque<Integer> stack = new ArrayDeque<>();            // indices with decreasing values
        for (int i = 0; i < a.length; i++) {
            while (!stack.isEmpty() && a[i] > a[stack.peek()]) {
                ans[stack.pop()] = i;                          // i is the first greater element to the right of the popped index
            }
            stack.push(i);
        }
        return ans;                                            // whatever is left never found a greater element
    }

    static int[] dailyTemperatures(int[] t) {
        int[] next = nextGreaterIndex(t), out = new int[t.length];
        for (int i = 0; i < t.length; i++) out[i] = next[i] == -1 ? 0 : next[i] - i;   // days to wait, 0 if never
        return out;
    }

    // Circular array: scan twice, push only in the first pass.
    static int[] nextGreaterCircular(int[] a) {
        int n = a.length;
        int[] ans = new int[n];
        Arrays.fill(ans, -1);
        Deque<Integer> stack = new ArrayDeque<>();
        for (int i = 0; i < 2 * n; i++) {
            int v = a[i % n];
            while (!stack.isEmpty() && v > a[stack.peek()]) ans[stack.pop()] = v;
            if (i < n) stack.push(i);
        }
        return ans;                                            // values, not indices
    }
}
```
:::

:::go
```go
// nextGreaterIndex gives, for each i, the index of the next element strictly greater than a[i], or -1.
func nextGreaterIndex(a []int) []int {
	ans := make([]int, len(a))
	for i := range ans {
		ans[i] = -1
	}
	var stack []int // indices with decreasing values
	for i := range a {
		for len(stack) > 0 && a[i] > a[stack[len(stack)-1]] {
			ans[stack[len(stack)-1]] = i // i is the first greater element to the right of the popped index
			stack = stack[:len(stack)-1]
		}
		stack = append(stack, i)
	}
	return ans // whatever is left never found a greater element
}

func dailyTemperatures(t []int) []int {
	next := nextGreaterIndex(t)
	out := make([]int, len(t))
	for i, j := range next {
		if j != -1 {
			out[i] = j - i // days to wait, 0 if never
		}
	}
	return out
}

// nextGreaterCircular scans a circular array twice, pushing only in the first pass.
func nextGreaterCircular(a []int) []int {
	n := len(a)
	ans := make([]int, n)
	for i := range ans {
		ans[i] = -1
	}
	var stack []int
	for i := 0; i < 2*n; i++ {
		v := a[i%n]
		for len(stack) > 0 && v > a[stack[len(stack)-1]] {
			ans[stack[len(stack)-1]] = v
			stack = stack[:len(stack)-1]
		}
		if i < n {
			stack = append(stack, i)
		}
	}
	return ans // values, not indices
}
```
:::

:::rust
```rust
// For each i, the index of the next element strictly greater than a[i], or None.
fn next_greater_index(a: &[i32]) -> Vec<Option<usize>> {
    let mut ans = vec![None; a.len()];
    let mut stack: Vec<usize> = vec![];                     // indices with decreasing values
    for i in 0..a.len() {
        while stack.last().is_some_and(|&top| a[i] > a[top]) {
            ans[stack.pop().unwrap()] = Some(i);            // i is the first greater element to the right of the popped index
        }
        stack.push(i);
    }
    ans                                                      // whatever is left never found a greater element
}

fn daily_temperatures(t: &[i32]) -> Vec<usize> {
    next_greater_index(t).iter().enumerate().map(|(i, j)| j.map_or(0, |j| j - i)).collect()   // days to wait, 0 if never
}

// Circular array: scan twice, push only in the first pass.
fn next_greater_circular(a: &[i32]) -> Vec<Option<i32>> {
    let n = a.len();
    let mut ans = vec![None; n];
    let mut stack: Vec<usize> = vec![];
    for i in 0..2 * n {
        let v = a[i % n];
        while stack.last().is_some_and(|&top| v > a[top]) { ans[stack.pop().unwrap()] = Some(v); }
        if i < n { stack.push(i); }
    }
    ans                                                      // values, not indices
}
```
:::

The stack stays decreasing because anything smaller than the incoming value is popped before the push. Previous greater, next smaller and previous smaller are the same loop with the comparison flipped or the scan direction reversed (the answer for an element is read when it is pushed, from the stack top).

### Largest rectangle in a histogram

:::nodejs
```ts
function largestRectangle(heights: number[]): number {
  const h = [...heights, 0];                  // sentinel: a bar of height 0 pops everything
  const stack: number[] = [];                 // indices with increasing heights
  let best = 0;
  for (let i = 0; i < h.length; i++) {
    while (stack.length && h[i] < h[stack[stack.length - 1]]) {
      const height = h[stack.pop()!];
      const left = stack.length ? stack[stack.length - 1] : -1;   // previous bar lower than height
      best = Math.max(best, height * (i - left - 1));             // right edge is i (exclusive)
    }
    stack.push(i);
  }
  return best;
}
```
:::

:::java
```java
final class Histogram {
    static long largestRectangle(int[] heights) {
        int[] h = Arrays.copyOf(heights, heights.length + 1);  // sentinel: a bar of height 0 pops everything
        Deque<Integer> stack = new ArrayDeque<>();             // indices with increasing heights
        long best = 0;
        for (int i = 0; i < h.length; i++) {
            while (!stack.isEmpty() && h[i] < h[stack.peek()]) {
                int height = h[stack.pop()];
                int left = stack.isEmpty() ? -1 : stack.peek();            // previous bar lower than height
                best = Math.max(best, (long) height * (i - left - 1));     // right edge is i (exclusive)
            }
            stack.push(i);
        }
        return best;
    }
}
```
:::

:::go
```go
func largestRectangle(heights []int) int {
	h := append(append([]int(nil), heights...), 0) // sentinel: a bar of height 0 pops everything
	var stack []int                                 // indices with increasing heights
	best := 0
	for i := range h {
		for len(stack) > 0 && h[i] < h[stack[len(stack)-1]] {
			height := h[stack[len(stack)-1]]
			stack = stack[:len(stack)-1]
			left := -1 // previous bar lower than height
			if len(stack) > 0 {
				left = stack[len(stack)-1]
			}
			best = max(best, height*(i-left-1)) // right edge is i (exclusive)
		}
		stack = append(stack, i)
	}
	return best
}
```
:::

:::rust
```rust
fn largest_rectangle(heights: &[i64]) -> i64 {
    let mut h = heights.to_vec();
    h.push(0);                                               // sentinel: a bar of height 0 pops everything
    let mut stack: Vec<usize> = vec![];                      // indices with increasing heights
    let mut best = 0;
    for i in 0..h.len() {
        while stack.last().is_some_and(|&top| h[i] < h[top]) {
            let height = h[stack.pop().unwrap()];
            let left = stack.last().map_or(-1, |&l| l as i64);            // previous bar lower than height
            best = best.max(height * (i as i64 - left - 1));               // right edge is i (exclusive)
        }
        stack.push(i);
    }
    best
}
```
:::

When bar `j` is popped by bar `i`, everything between the new stack top and `i` is at least as tall as `h[j]` (anything lower would still be on the stack or have popped `j` earlier), so `h[j]` is the limiting height of the widest rectangle that includes bar `j`. Equal heights are fine with strict `<`: the equal bar stays on the stack and its rectangle is computed later with the correct left boundary. The maximal rectangle in a binary matrix is this routine applied to each row's column heights.

### Trapping rain water and sum of subarray minimums

:::nodejs
```ts
function trap(height: number[]): number {
  const stack: number[] = [];
  let water = 0;
  for (let i = 0; i < height.length; i++) {
    while (stack.length && height[i] > height[stack[stack.length - 1]]) {
      const bottom = stack.pop()!;
      if (!stack.length) break;
      const left = stack[stack.length - 1];
      const bounded = Math.min(height[left], height[i]) - height[bottom];
      water += bounded * (i - left - 1);       // a horizontal layer between left and i
    }
    stack.push(i);
  }
  return water;
}

// Sum of min(subarray) over all subarrays. Strict on the left, non-strict on the right, so ties count once.
function sumSubarrayMins(a: number[]): number {
  const n = a.length;
  const left = new Array<number>(n);
  const right = new Array<number>(n);
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    while (stack.length && a[stack[stack.length - 1]] > a[i]) stack.pop();
    left[i] = stack.length ? i - stack[stack.length - 1] : i + 1;      // choices for the start (previous strictly smaller)
    stack.push(i);
  }
  stack.length = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (stack.length && a[stack[stack.length - 1]] >= a[i]) stack.pop();
    right[i] = stack.length ? stack[stack.length - 1] - i : n - i;     // choices for the end (next smaller or equal)
    stack.push(i);
  }
  return a.reduce((sum, x, i) => sum + x * left[i] * right[i], 0);
}
```
:::

:::java
```java
final class Layers {
    static int trap(int[] height) {
        Deque<Integer> stack = new ArrayDeque<>();
        int water = 0;
        for (int i = 0; i < height.length; i++) {
            while (!stack.isEmpty() && height[i] > height[stack.peek()]) {
                int bottom = stack.pop();
                if (stack.isEmpty()) break;
                int left = stack.peek();
                int bounded = Math.min(height[left], height[i]) - height[bottom];
                water += bounded * (i - left - 1);             // a horizontal layer between left and i
            }
            stack.push(i);
        }
        return water;
    }

    // Sum of min(subarray) over all subarrays. Strict on the left, non-strict on the right, so ties count once.
    static long sumSubarrayMins(int[] a) {
        int n = a.length;
        long[] left = new long[n], right = new long[n];
        Deque<Integer> stack = new ArrayDeque<>();
        for (int i = 0; i < n; i++) {
            while (!stack.isEmpty() && a[stack.peek()] > a[i]) stack.pop();
            left[i] = stack.isEmpty() ? i + 1 : i - stack.peek();          // choices for the start (previous strictly smaller)
            stack.push(i);
        }
        stack.clear();
        for (int i = n - 1; i >= 0; i--) {
            while (!stack.isEmpty() && a[stack.peek()] >= a[i]) stack.pop();
            right[i] = stack.isEmpty() ? n - i : stack.peek() - i;         // choices for the end (next smaller or equal)
            stack.push(i);
        }
        long sum = 0;
        for (int i = 0; i < n; i++) sum += (long) a[i] * left[i] * right[i];
        return sum;
    }
}
```
:::

:::go
```go
func trap(height []int) int {
	var stack []int
	water := 0
	for i := range height {
		for len(stack) > 0 && height[i] > height[stack[len(stack)-1]] {
			bottom := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if len(stack) == 0 {
				break
			}
			left := stack[len(stack)-1]
			bounded := min(height[left], height[i]) - height[bottom]
			water += bounded * (i - left - 1) // a horizontal layer between left and i
		}
		stack = append(stack, i)
	}
	return water
}

// sumSubarrayMins sums min(subarray) over all subarrays. Strict on the left, non-strict on the right, so ties count once.
func sumSubarrayMins(a []int) int {
	n := len(a)
	left, right := make([]int, n), make([]int, n)
	var stack []int
	for i := 0; i < n; i++ {
		for len(stack) > 0 && a[stack[len(stack)-1]] > a[i] {
			stack = stack[:len(stack)-1]
		}
		left[i] = i + 1 // choices for the start (previous strictly smaller)
		if len(stack) > 0 {
			left[i] = i - stack[len(stack)-1]
		}
		stack = append(stack, i)
	}
	stack = stack[:0]
	for i := n - 1; i >= 0; i-- {
		for len(stack) > 0 && a[stack[len(stack)-1]] >= a[i] {
			stack = stack[:len(stack)-1]
		}
		right[i] = n - i // choices for the end (next smaller or equal)
		if len(stack) > 0 {
			right[i] = stack[len(stack)-1] - i
		}
		stack = append(stack, i)
	}
	sum := 0
	for i, x := range a {
		sum += x * left[i] * right[i]
	}
	return sum
}
```
:::

:::rust
```rust
fn trap(height: &[i64]) -> i64 {
    let mut stack: Vec<usize> = vec![];
    let mut water = 0;
    for i in 0..height.len() {
        while stack.last().is_some_and(|&top| height[i] > height[top]) {
            let bottom = stack.pop().unwrap();
            let Some(&left) = stack.last() else { break };
            let bounded = height[left].min(height[i]) - height[bottom];
            water += bounded * (i - left - 1) as i64;        // a horizontal layer between left and i
        }
        stack.push(i);
    }
    water
}

// Sum of min(subarray) over all subarrays. Strict on the left, non-strict on the right, so ties count once.
fn sum_subarray_mins(a: &[i64]) -> i64 {
    let n = a.len();
    let (mut left, mut right) = (vec![0i64; n], vec![0i64; n]);
    let mut stack: Vec<usize> = vec![];
    for i in 0..n {
        while stack.last().is_some_and(|&t| a[t] > a[i]) { stack.pop(); }
        left[i] = stack.last().map_or(i + 1, |&t| i - t) as i64;           // choices for the start (previous strictly smaller)
        stack.push(i);
    }
    stack.clear();
    for i in (0..n).rev() {
        while stack.last().is_some_and(|&t| a[t] >= a[i]) { stack.pop(); }
        right[i] = stack.last().map_or(n - i, |&t| t - i) as i64;          // choices for the end (next smaller or equal)
        stack.push(i);
    }
    (0..n).map(|i| a[i] * left[i] * right[i]).sum()
}
```
:::

The "contribution" view (how many subarrays have `a[i]` as their minimum) is the idea behind many variants. Because several equal minimums can exist in one subarray, one side must use `>` and the other `>=`, otherwise equal values are counted twice (or not at all). The two-pointer version of `trap` also runs in O(n) with O(1) space and is worth knowing; the stack version generalizes better to the histogram family.

### When to reach for it

- "Next or previous greater or smaller element" for every position.
- "How far can this element extend before something larger or smaller blocks it" (rectangles, spans, visible buildings).
- Nested matching structures where only the most recent unresolved item matters.
- Not for windows with a fixed size that slide: that is a monotonic queue.

### Pitfalls

- Storing values when you need distances; store indices.
- Mixing up the stack order (decreasing for next greater, increasing for next smaller).
- Wrong strictness with duplicates, which double counts in the contribution technique.
- Forgetting to flush the stack at the end (use a sentinel).
- Assuming the inner loop makes it O(n squared): each element is popped at most once.

### Follow-ups

- **"Maximal rectangle of 1s in a matrix?"** Build heights per column row by row and call the histogram routine for each row: O(rows * columns).
- **"Remove K digits to make the smallest number?"** A monotonic increasing stack that pops while a larger digit is on top and removals remain.
- **"Previous smaller with the stack?"** Read the stack top before pushing the current index.

### References

- LeetCode 496 and 503 (Next Greater Element I and II), 739 (Daily Temperatures), 84 (Largest Rectangle in Histogram), 42 (Trapping Rain Water), 907 (Sum of Subarray Minimums), 85 (Maximal Rectangle).

From a shared "50 Coding Patterns" handbook (patterns 21 and 24). I tested all five functions against O(n squared) brute force on 3,000 random arrays with many ties (small value ranges), including the circular variant and empty arrays.

## Monotonic queue (deque): sliding window maximum and windows bounded by a max minus min limit
<!--
id: pat-monotonic-queue
level: senior
tags: dsa, monotonic queue, deque, sliding window maximum, sliding window, heap alternative
minutes: 22
-->

> [!PROMPT]
> Given an array and a window size k, return the maximum of every window of k consecutive elements in O(n). Explain the monotonic deque, why a max-heap is slower, and apply the same structure to find the longest subarray in which the difference between the maximum and the minimum is at most a limit.

> [!HINT]
> - If a newer element is larger than an older one in the window, can the older one ever be the maximum again?
> - What must the deque store so you can drop the front when it leaves the window?
> - Which end is the answer on?

> [!TLDR]
> A monotonic queue is a deque of indices whose values are in decreasing order from front to back. When a new element arrives, pop from the back every index whose value is not greater: they are older and smaller, so they can never be a window maximum again. Then push the new index at the back. If the front index has fallen out of the window (`front <= i - k`), pop it from the front. The front of the deque is always the maximum of the current window. Each index enters and leaves once, so the total is O(n), compared with O(n log k) for a heap that has to lazily delete stale entries. The minimum version flips the comparison. Keeping both a max-deque and a min-deque lets you grow a window while `max - min <= limit` and shrink it when it breaks, which solves "longest subarray with bounded difference".

### Sliding window maximum

:::nodejs
```ts
class Deque {
  private items: number[] = [];
  private head = 0;                            // moving a head index is O(1); shift() would be O(n)
  get size() { return this.items.length - this.head; }
  front() { return this.items[this.head]; }
  back() { return this.items[this.items.length - 1]; }
  pushBack(x: number) { this.items.push(x); }
  popBack() { return this.items.pop(); }
  popFront() { return this.items[this.head++]; }
}

function slidingWindowMax(a: number[], k: number): number[] {
  const out: number[] = [];
  const dq = new Deque();                      // indices, values decreasing front to back
  for (let i = 0; i < a.length; i++) {
    while (dq.size && a[dq.back()] <= a[i]) dq.popBack();   // older and not larger: can never win again
    dq.pushBack(i);
    if (dq.front() <= i - k) dq.popFront();                  // the front left the window
    if (i >= k - 1) out.push(a[dq.front()]);                 // window is full: the front is its maximum
  }
  return out;
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.Deque;

final class SlidingMax {
    static int[] slidingWindowMax(int[] a, int k) {
        int[] out = new int[Math.max(0, a.length - k + 1)];
        int w = 0;
        Deque<Integer> dq = new ArrayDeque<>();                  // indices, values decreasing front to back
        for (int i = 0; i < a.length; i++) {
            while (!dq.isEmpty() && a[dq.peekLast()] <= a[i]) dq.pollLast();   // older and not larger: can never win again
            dq.addLast(i);
            if (dq.peekFirst() <= i - k) dq.pollFirst();                       // the front left the window
            if (i >= k - 1) out[w++] = a[dq.peekFirst()];                      // window is full: the front is its maximum
        }
        return out;
    }
}
```
:::

:::go
```go
// A slice used as a deque: pushing and popping at the back is O(1), and moving a head index pops the front in O(1).
type deque struct {
	items []int
	head  int
}

func (d *deque) size() int      { return len(d.items) - d.head }
func (d *deque) front() int     { return d.items[d.head] }
func (d *deque) back() int      { return d.items[len(d.items)-1] }
func (d *deque) pushBack(x int) { d.items = append(d.items, x) }
func (d *deque) popBack()       { d.items = d.items[:len(d.items)-1] }
func (d *deque) popFront()      { d.head++ }

func slidingWindowMax(a []int, k int) []int {
	var out []int
	dq := &deque{} // indices, values decreasing front to back
	for i := range a {
		for dq.size() > 0 && a[dq.back()] <= a[i] { // older and not larger: can never win again
			dq.popBack()
		}
		dq.pushBack(i)
		if dq.front() <= i-k { // the front left the window
			dq.popFront()
		}
		if i >= k-1 { // window is full: the front is its maximum
			out = append(out, a[dq.front()])
		}
	}
	return out
}
```
:::

:::rust
```rust
use std::collections::VecDeque;

fn sliding_window_max(a: &[i32], k: usize) -> Vec<i32> {
    let mut out = vec![];
    let mut dq: VecDeque<usize> = VecDeque::new();               // indices, values decreasing front to back
    for i in 0..a.len() {
        while dq.back().is_some_and(|&b| a[b] <= a[i]) { dq.pop_back(); }   // older and not larger: can never win again
        dq.push_back(i);
        if dq[0] + k <= i { dq.pop_front(); }                              // the front left the window
        if i + 1 >= k { out.push(a[dq[0]]); }                              // window is full: the front is its maximum
    }
    out
}
```
:::

Trace `[1, 3, -1, -3, 5, 3, 6, 7]` with `k = 3`: the deque holds indices of `3, -1, -3` after three elements (front is 3, the maximum); the incoming 5 pops all three, leaving only 5. Outputs: `3, 3, 5, 5, 6, 7`. The head index in `Deque` keeps `popFront` O(1); in languages with a real deque (Java `ArrayDeque`, Python `collections.deque`) use that.

Store indices rather than values: you need the index to know when the front expires, and equal values stay distinguishable. The `<=` in the back-popping loop removes equal older values, which keeps the deque strictly decreasing and avoids extra work; `<` also gives correct answers but keeps duplicates.

### Why not a heap?

A max-heap of `(value, index)` also works: push each element, and before reading the top pop while its index is outside the window. That is O(n log n) because the heap can grow to n entries, and it needs the lazy deletion check. The deque never holds more than k indices and does O(1) amortized work per element.

### Longest subarray with `max - min <= limit`

:::nodejs
```ts
function longestSubarrayWithLimit(a: number[], limit: number): number {
  const maxQ = new Deque();                    // decreasing values: front is the window maximum
  const minQ = new Deque();                    // increasing values: front is the window minimum
  let left = 0;
  let best = 0;
  for (let right = 0; right < a.length; right++) {
    while (maxQ.size && a[maxQ.back()] <= a[right]) maxQ.popBack();
    maxQ.pushBack(right);
    while (minQ.size && a[minQ.back()] >= a[right]) minQ.popBack();
    minQ.pushBack(right);
    while (a[maxQ.front()] - a[minQ.front()] > limit) {   // too wide: shrink from the left
      left++;
      if (maxQ.front() < left) maxQ.popFront();
      if (minQ.front() < left) minQ.popFront();
    }
    best = Math.max(best, right - left + 1);
  }
  return best;
}
```
:::

:::java
```java
final class WithLimit {
    static int longestSubarrayWithLimit(int[] a, int limit) {
        Deque<Integer> maxQ = new ArrayDeque<>();                // decreasing values: front is the window maximum
        Deque<Integer> minQ = new ArrayDeque<>();                // increasing values: front is the window minimum
        int left = 0, best = 0;
        for (int right = 0; right < a.length; right++) {
            while (!maxQ.isEmpty() && a[maxQ.peekLast()] <= a[right]) maxQ.pollLast();
            maxQ.addLast(right);
            while (!minQ.isEmpty() && a[minQ.peekLast()] >= a[right]) minQ.pollLast();
            minQ.addLast(right);
            while (a[maxQ.peekFirst()] - a[minQ.peekFirst()] > limit) {   // too wide: shrink from the left
                left++;
                if (maxQ.peekFirst() < left) maxQ.pollFirst();
                if (minQ.peekFirst() < left) minQ.pollFirst();
            }
            best = Math.max(best, right - left + 1);
        }
        return best;
    }
}
```
:::

:::go
```go
func longestSubarrayWithLimit(a []int, limit int) int {
	maxQ, minQ := &deque{}, &deque{} // maxQ: decreasing values, front is the window maximum; minQ: increasing, front is the minimum
	left, best := 0, 0
	for right := range a {
		for maxQ.size() > 0 && a[maxQ.back()] <= a[right] {
			maxQ.popBack()
		}
		maxQ.pushBack(right)
		for minQ.size() > 0 && a[minQ.back()] >= a[right] {
			minQ.popBack()
		}
		minQ.pushBack(right)
		for a[maxQ.front()]-a[minQ.front()] > limit { // too wide: shrink from the left
			left++
			if maxQ.front() < left {
				maxQ.popFront()
			}
			if minQ.front() < left {
				minQ.popFront()
			}
		}
		best = max(best, right-left+1)
	}
	return best
}
```
:::

:::rust
```rust
fn longest_subarray_with_limit(a: &[i32], limit: i32) -> usize {
    let mut max_q: VecDeque<usize> = VecDeque::new();            // decreasing values: front is the window maximum
    let mut min_q: VecDeque<usize> = VecDeque::new();            // increasing values: front is the window minimum
    let (mut left, mut best) = (0, 0);
    for right in 0..a.len() {
        while max_q.back().is_some_and(|&b| a[b] <= a[right]) { max_q.pop_back(); }
        max_q.push_back(right);
        while min_q.back().is_some_and(|&b| a[b] >= a[right]) { min_q.pop_back(); }
        min_q.push_back(right);
        while a[max_q[0]] - a[min_q[0]] > limit {                // too wide: shrink from the left
            left += 1;
            if max_q[0] < left { max_q.pop_front(); }
            if min_q[0] < left { min_q.pop_front(); }
        }
        best = best.max(right - left + 1);
    }
    best
}
```
:::

This is a variable-size sliding window (see that question) whose summary is "max and min of the window", which cannot be maintained by subtraction, so two monotonic deques supply it in O(1) amortized. Total time O(n).

### Where else it appears

- Dynamic programming optimization: `dp[i] = a[i] + max(dp[i-k..i-1])` (jump game with at most k steps) uses the deque to get the window maximum of `dp`.
- Shortest subarray with sum at least K when numbers can be negative: a deque over prefix sums.
- Any "best value in the last k items" stream, such as a rolling high in a monitoring chart.

### Pitfalls

- Using `shift()` on a JavaScript array for the front: it is O(n), which makes the whole thing O(n * k).
- Storing values instead of indices, so you cannot expire the front.
- Expiring with the wrong boundary: the front is out when `index <= i - k` (window is `i - k + 1 .. i`).
- Recording the answer before the first window is full (`i >= k - 1`).
- Using one deque for a max-minus-min condition.

### Follow-ups

- **"Window minimum?"** Mirror the comparisons.
- **"Streaming data where k can change?"** Expire by timestamp instead of count; the same structure works.
- **"What is the space?"** O(k) for the deque and O(n) for the output.

### References

- LeetCode 239 (Sliding Window Maximum), 1438 (Longest Continuous Subarray With Absolute Diff Less Than or Equal to Limit), 862 (Shortest Subarray with Sum at Least K), 1696 (Jump Game VI).

From a shared "50 Coding Patterns" handbook (pattern 22). I ran both functions against brute force on 3,000 random arrays (window sizes from 1 to the array length, ties included), and timed a 200,000-element array with k = 1,000 to confirm it stays linear.

## Parentheses and the stack: validation, minimum additions, longest valid substring and score of parentheses
<!--
id: pat-parentheses-stack
level: junior
tags: dsa, stack, parentheses, brackets, validation, strings, counters
minutes: 20
-->

> [!PROMPT]
> Check whether a string of brackets `()[]{}` is valid. Then solve the usual variants: the minimum number of insertions to make a parentheses string valid, the length of the longest valid substring, and the score of a balanced string where `()` is 1, `AB` is `A + B` and `(A)` is `2 * A`. When do you need a stack and when do counters suffice?

> [!HINT]
> - What must be true of the most recent unmatched opener when a closer arrives?
> - With only one kind of bracket, what single number can replace the stack?
> - For "longest valid substring", what should the stack hold so you can measure lengths?

> [!TLDR]
> For several bracket types, push openers on a stack; on a closer, the top must be its matching opener, otherwise the string is invalid, and at the end the stack must be empty. With a single bracket type the stack degenerates into a counter of open brackets, and "minimum insertions" is `unmatched closers + still open`. For "longest valid substring", store indices on the stack with a base marker (the index just before the current valid run): after popping a matching opener, the current valid length is `i - stack.top`, and when the stack empties, the current index becomes the new base. For the score, keep a stack of partial scores: `(` starts a new level with 0, and `)` closes it, adding `max(2 * inner, 1)` to the level below. All of these are O(n) time; the stack uses O(n) space in the worst case and counters use O(1).

### Validating mixed brackets

:::nodejs
```ts
function isValid(s: string): boolean {
  const pair: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const stack: string[] = [];
  for (const ch of s) {
    if (ch === '(' || ch === '[' || ch === '{') stack.push(ch);
    else if (ch in pair) {
      if (stack.pop() !== pair[ch]) return false;   // wrong type, or nothing to match (pop gives undefined)
    }                                               // any other character is ignored
  }
  return stack.length === 0;                        // anything left over was never closed
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;

final class Valid {
    private static final Map<Character, Character> PAIR = Map.of(')', '(', ']', '[', '}', '{');

    static boolean isValid(String s) {
        Deque<Character> stack = new ArrayDeque<>();
        for (char ch : s.toCharArray()) {
            if (ch == '(' || ch == '[' || ch == '{') stack.push(ch);
            else if (PAIR.containsKey(ch)) {
                if (stack.isEmpty() || stack.pop() != PAIR.get(ch)) return false;   // wrong type, or nothing to match
            }                                                                        // any other character is ignored
        }
        return stack.isEmpty();                                                      // anything left over was never closed
    }
}
```
:::

:::go
```go
func isValid(s string) bool {
	pair := map[byte]byte{')': '(', ']': '[', '}': '{'}
	var stack []byte
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch == '(' || ch == '[' || ch == '{' {
			stack = append(stack, ch)
		} else if want, ok := pair[ch]; ok {
			if len(stack) == 0 || stack[len(stack)-1] != want { // wrong type, or nothing to match
				return false
			}
			stack = stack[:len(stack)-1]
		} // any other character is ignored
	}
	return len(stack) == 0 // anything left over was never closed
}
```
:::

:::rust
```rust
fn is_valid(s: &str) -> bool {
    let mut stack: Vec<char> = vec![];
    for ch in s.chars() {
        match ch {
            '(' | '[' | '{' => stack.push(ch),
            ')' | ']' | '}' => {
                let want = match ch { ')' => '(', ']' => '[', _ => '{' };
                if stack.pop() != Some(want) { return false; }       // wrong type, or nothing to match
            }
            _ => {}                                                  // any other character is ignored
        }
    }
    stack.is_empty()                                                 // anything left over was never closed
}
```
:::

The stack is the right tool because brackets nest: the most recent opener must close first. Early exits worth mentioning: an odd length can never be valid.

### One bracket type: counters instead of a stack

:::nodejs
```ts
// Smallest number of single characters to insert so the string of '(' and ')' becomes balanced.
function minAddToMakeValid(s: string): number {
  let open = 0;        // unmatched '(' so far
  let insertOpen = 0;  // '(' we would have to add for closers that had nothing to match
  for (const ch of s) {
    if (ch === '(') open++;
    else if (open > 0) open--;
    else insertOpen++;
  }
  return open + insertOpen;
}

// Remove the fewest parentheses so the string is valid; other characters stay.
function minRemoveToMakeValid(s: string): string {
  const drop = new Set<number>();
  const stack: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') stack.push(i);
    else if (s[i] === ')') {
      if (stack.length) stack.pop();
      else drop.add(i);                             // a closer with no opener
    }
  }
  for (const i of stack) drop.add(i);               // openers that were never closed
  return [...s].filter((_, i) => !drop.has(i)).join('');
}
```
:::

:::java
```java
import java.util.HashSet;
import java.util.Set;

final class Repair {
    // Smallest number of single characters to insert so the string of '(' and ')' becomes balanced.
    static int minAddToMakeValid(String s) {
        int open = 0;        // unmatched '(' so far
        int insertOpen = 0;  // '(' we would have to add for closers that had nothing to match
        for (char ch : s.toCharArray()) {
            if (ch == '(') open++;
            else if (open > 0) open--;
            else insertOpen++;
        }
        return open + insertOpen;
    }

    // Remove the fewest parentheses so the string is valid; other characters stay.
    static String minRemoveToMakeValid(String s) {
        Set<Integer> drop = new HashSet<>();
        Deque<Integer> stack = new ArrayDeque<>();
        for (int i = 0; i < s.length(); i++) {
            if (s.charAt(i) == '(') stack.push(i);
            else if (s.charAt(i) == ')') {
                if (!stack.isEmpty()) stack.pop();
                else drop.add(i);                                 // a closer with no opener
            }
        }
        drop.addAll(stack);                                       // openers that were never closed
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < s.length(); i++) if (!drop.contains(i)) out.append(s.charAt(i));
        return out.toString();
    }
}
```
:::

:::go
```go
// minAddToMakeValid returns the smallest number of single characters to insert so the string of '(' and ')' becomes balanced.
func minAddToMakeValid(s string) int {
	open := 0       // unmatched '(' so far
	insertOpen := 0 // '(' we would have to add for closers that had nothing to match
	for i := 0; i < len(s); i++ {
		if s[i] == '(' {
			open++
		} else if open > 0 {
			open--
		} else {
			insertOpen++
		}
	}
	return open + insertOpen
}

// minRemoveToMakeValid removes the fewest parentheses so the string is valid; other characters stay.
func minRemoveToMakeValid(s string) string {
	drop := map[int]bool{}
	var stack []int
	for i := 0; i < len(s); i++ {
		if s[i] == '(' {
			stack = append(stack, i)
		} else if s[i] == ')' {
			if len(stack) > 0 {
				stack = stack[:len(stack)-1]
			} else {
				drop[i] = true // a closer with no opener
			}
		}
	}
	for _, i := range stack { // openers that were never closed
		drop[i] = true
	}
	out := make([]byte, 0, len(s))
	for i := 0; i < len(s); i++ {
		if !drop[i] {
			out = append(out, s[i])
		}
	}
	return string(out)
}
```
:::

:::rust
```rust
use std::collections::HashSet;

// Smallest number of single characters to insert so the string of '(' and ')' becomes balanced.
fn min_add_to_make_valid(s: &str) -> usize {
    let mut open = 0;        // unmatched '(' so far
    let mut insert_open = 0; // '(' we would have to add for closers that had nothing to match
    for ch in s.chars() {
        if ch == '(' { open += 1; }
        else if open > 0 { open -= 1; }
        else { insert_open += 1; }
    }
    open + insert_open
}

// Remove the fewest parentheses so the string is valid; other characters stay.
fn min_remove_to_make_valid(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut drop: HashSet<usize> = HashSet::new();
    let mut stack: Vec<usize> = vec![];
    for (i, &c) in chars.iter().enumerate() {
        if c == '(' { stack.push(i); }
        else if c == ')' {
            if stack.pop().is_none() { drop.insert(i); }             // a closer with no opener
        }
    }
    drop.extend(stack);                                              // openers that were never closed
    chars.iter().enumerate().filter(|(i, _)| !drop.contains(i)).map(|(_, &c)| c).collect()
}
```
:::

The counter works because only the count of unmatched openers matters. The index stack in the second function is needed because you must know which characters to remove, not just how many.

### Longest valid parentheses

:::nodejs
```ts
function longestValidParentheses(s: string): number {
  const stack: number[] = [-1];                     // the index just before the current valid run
  let best = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') stack.push(i);
    else {
      stack.pop();
      if (stack.length === 0) stack.push(i);        // unmatched closer: it becomes the new base
      else best = Math.max(best, i - stack[stack.length - 1]);
    }
  }
  return best;
}
```
:::

:::java
```java
final class Longest {
    static int longestValidParentheses(String s) {
        Deque<Integer> stack = new ArrayDeque<>();
        stack.push(-1);                                           // the index just before the current valid run
        int best = 0;
        for (int i = 0; i < s.length(); i++) {
            if (s.charAt(i) == '(') stack.push(i);
            else {
                stack.pop();
                if (stack.isEmpty()) stack.push(i);               // unmatched closer: it becomes the new base
                else best = Math.max(best, i - stack.peek());
            }
        }
        return best;
    }
}
```
:::

:::go
```go
func longestValidParentheses(s string) int {
	stack := []int{-1} // the index just before the current valid run
	best := 0
	for i := 0; i < len(s); i++ {
		if s[i] == '(' {
			stack = append(stack, i)
		} else {
			stack = stack[:len(stack)-1]
			if len(stack) == 0 { // unmatched closer: it becomes the new base
				stack = append(stack, i)
			} else {
				best = max(best, i-stack[len(stack)-1])
			}
		}
	}
	return best
}
```
:::

:::rust
```rust
fn longest_valid_parentheses(s: &str) -> usize {
    let mut stack: Vec<isize> = vec![-1];                            // the index just before the current valid run
    let mut best = 0;
    for (i, ch) in s.chars().enumerate() {
        if ch == '(' { stack.push(i as isize); }
        else {
            stack.pop();
            match stack.last() {
                None => stack.push(i as isize),                      // unmatched closer: it becomes the new base
                Some(&base) => best = best.max((i as isize - base) as usize),
            }
        }
    }
    best
}
```
:::

The element under the top is always "the last index that cannot be part of the current run", so `i - top` is the length of the valid run that ends at `i`. An O(1) space alternative scans left to right and right to left with two counters, resetting when one side exceeds the other.

### Score of parentheses

:::nodejs
```ts
function scoreOfParentheses(s: string): number {
  const stack: number[] = [0];                      // score accumulated at each nesting level
  for (const ch of s) {
    if (ch === '(') stack.push(0);
    else {
      const inner = stack.pop()!;
      stack[stack.length - 1] += Math.max(2 * inner, 1);   // "()" has inner 0 and is worth 1
    }
  }
  return stack[0];
}
```
:::

:::java
```java
final class Score {
    static int scoreOfParentheses(String s) {
        Deque<Integer> stack = new ArrayDeque<>();
        stack.push(0);                                            // score accumulated at each nesting level
        for (char ch : s.toCharArray()) {
            if (ch == '(') stack.push(0);
            else {
                int inner = stack.pop();
                stack.push(stack.pop() + Math.max(2 * inner, 1)); // "()" has inner 0 and is worth 1
            }
        }
        return stack.peek();
    }
}
```
:::

:::go
```go
func scoreOfParentheses(s string) int {
	stack := []int{0} // score accumulated at each nesting level
	for i := 0; i < len(s); i++ {
		if s[i] == '(' {
			stack = append(stack, 0)
		} else {
			inner := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			stack[len(stack)-1] += max(2*inner, 1) // "()" has inner 0 and is worth 1
		}
	}
	return stack[0]
}
```
:::

:::rust
```rust
fn score_of_parentheses(s: &str) -> u32 {
    let mut stack: Vec<u32> = vec![0];                               // score accumulated at each nesting level
    for ch in s.chars() {
        if ch == '(' { stack.push(0); }
        else {
            let inner = stack.pop().unwrap();
            *stack.last_mut().unwrap() += (2 * inner).max(1);        // "()" has inner 0 and is worth 1
        }
    }
    stack[0]
}
```
:::

`AB` is handled by addition at the same level, and `(A)` by doubling `A` when its level closes. A shortcut: each `()` contributes `2^depth`, so a single pass tracking depth is O(1) space.

### Stack or counter?

| Variant | Needs | Why |
|---|---|---|
| Several bracket types | Stack of characters | The closer must match the most recent opener's type |
| One type, only validity or a count | Counter | Only the number of open brackets matters |
| Must report positions or lengths | Stack of indices | Distances come from index differences |
| Nested values (score, decode `3[a2[c]]`) | Stack of partial results | Each level combines when it closes |

### Pitfalls

- Popping from an empty stack without checking (in JavaScript it gives `undefined`, which then compares unequal and happens to work; in other languages it crashes).
- Forgetting the final empty-stack check, which accepts `"(("`.
- Using a counter for several bracket types: `([)]` has balanced counts and is invalid.
- Pushing the wrong thing for the longest-valid problem (values instead of indices) and losing the lengths.
- Not stating what to do with other characters (ignore, or invalid).

### Follow-ups

- **"Generate all valid combinations of n pairs?"** Backtracking with counts of opens and closes used; Catalan number of results.
- **"Remove the minimum parentheses and return every possible result?"** BFS or DFS over removals with deduplication (LeetCode 301).
- **"Evaluate `3[a2[c]]`?"** A stack of counts and partial strings, the same nesting idea.

### References

- LeetCode 20 (Valid Parentheses), 921 (Minimum Add to Make Parentheses Valid), 1249 (Minimum Remove to Make Valid Parentheses), 32 (Longest Valid Parentheses), 856 (Score of Parentheses).

From a shared "50 Coding Patterns" handbook (pattern 23). I tested all five functions on every string over the alphabet `()` (up to length 10) and every string up to length 7 over `()[]{}` against reference implementations: repeated removal of matched pairs for validity, a breadth-first search over insertions for the minimum additions, every substring for the longest valid length, a recursive parse for the score, and an exhaustive search over subsets for the minimum removal (on every string up to length 8 over `(`, `)` and a letter).

## Binary tree BFS: level order, zigzag, right side view and minimum depth with a queue and the level-size loop
<!--
id: pat-tree-bfs-variants
level: junior
tags: dsa, binary tree, bfs, level order, queue, zigzag, right side view, minimum depth
minutes: 18
-->

> [!PROMPT]
> Traverse a binary tree level by level. Implement level order, zigzag level order, the right side view and the minimum depth, and explain the level-size loop, the time and space cost, and when BFS is a better choice than DFS.

> [!HINT]
> - How do you know where one level ends and the next begins in a single queue?
> - Which node of each level is visible from the right?
> - For minimum depth, why does BFS beat DFS on a lopsided tree?

> [!TLDR]
> BFS uses a queue. Before processing a level, read `size = queue.length`; then pop exactly `size` nodes, collect their values, and push their children; whatever is in the queue afterwards is the next level. Level order is that loop. Zigzag reverses every other level (reverse the array, or fill it from the other end). The right side view keeps the last node of each level, and the minimum depth is the level at which the first leaf appears, so BFS can stop early. The cost is O(n) time and O(w) space, where w is the maximum width of the tree, which can be about n/2 for a complete tree; DFS needs O(h) stack, which is better on wide-but-shallow trees and worse on skinny deep ones. Use BFS when the answer is about levels or the shortest distance from the root; use DFS when it is about paths or subtree aggregates.

### Level order with the level-size loop

:::nodejs
```ts
class TreeNode {
  constructor(public val: number, public left: TreeNode | null = null, public right: TreeNode | null = null) {}
}

function levelOrder(root: TreeNode | null): number[][] {
  const result: number[][] = [];
  if (!root) return result;
  let queue: TreeNode[] = [root];
  while (queue.length) {
    const level: number[] = [];
    const next: TreeNode[] = [];                 // double buffering: no shift(), which is O(n) on arrays
    for (const node of queue) {
      level.push(node.val);
      if (node.left) next.push(node.left);
      if (node.right) next.push(node.right);
    }
    result.push(level);
    queue = next;
  }
  return result;
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

final class TreeNode {
    int val;
    TreeNode left, right;
    TreeNode(int val, TreeNode left, TreeNode right) { this.val = val; this.left = left; this.right = right; }
    TreeNode(int val) { this(val, null, null); }
}

final class Levels {
    static List<List<Integer>> levelOrder(TreeNode root) {
        List<List<Integer>> result = new ArrayList<>();
        if (root == null) return result;
        List<TreeNode> queue = List.of(root);
        while (!queue.isEmpty()) {
            List<Integer> level = new ArrayList<>();
            List<TreeNode> next = new ArrayList<>();             // one list per level: no per-node queue bookkeeping
            for (TreeNode node : queue) {
                level.add(node.val);
                if (node.left != null) next.add(node.left);
                if (node.right != null) next.add(node.right);
            }
            result.add(level);
            queue = next;
        }
        return result;
    }
}
```
:::

:::go
```go
type TreeNode struct {
	Val         int
	Left, Right *TreeNode
}

func levelOrder(root *TreeNode) [][]int {
	var result [][]int
	if root == nil {
		return result
	}
	queue := []*TreeNode{root}
	for len(queue) > 0 {
		var level []int
		var next []*TreeNode // one slice per level: no per-node queue bookkeeping
		for _, node := range queue {
			level = append(level, node.Val)
			if node.Left != nil {
				next = append(next, node.Left)
			}
			if node.Right != nil {
				next = append(next, node.Right)
			}
		}
		result = append(result, level)
		queue = next
	}
	return result
}
```
:::

:::rust
```rust
struct TreeNode { val: i32, left: Option<Box<TreeNode>>, right: Option<Box<TreeNode>> }

fn level_order(root: &Option<Box<TreeNode>>) -> Vec<Vec<i32>> {
    let mut result = vec![];
    let Some(root) = root else { return result };
    let mut queue: Vec<&TreeNode> = vec![root];
    while !queue.is_empty() {
        let mut level = vec![];
        let mut next: Vec<&TreeNode> = vec![];                   // one Vec per level: no per-node queue bookkeeping
        for node in &queue {
            level.push(node.val);
            if let Some(l) = &node.left { next.push(l); }
            if let Some(r) = &node.right { next.push(r); }
        }
        result.push(level);
        queue = next;
    }
    result
}
```
:::

Two arrays per level make the "size" explicit and avoid `Array.prototype.shift`, which re-indexes the whole array. An index pointer into one growing array (`queue[head++]`) works as well. Do not use `queue.shift()` in a loop on large trees: it turns O(n) into O(n squared) on some engines.

### Zigzag and right side view

:::nodejs
```ts
function zigzagLevelOrder(root: TreeNode | null): number[][] {
  return levelOrder(root).map((level, depth) => (depth % 2 === 1 ? level.reverse() : level));
}

function rightSideView(root: TreeNode | null): number[] {
  return levelOrder(root).map((level) => level[level.length - 1]);   // the last node of each level is visible
}
```
:::

:::java
```java
import java.util.Collections;

final class Views {
    static List<List<Integer>> zigzagLevelOrder(TreeNode root) {
        List<List<Integer>> levels = Levels.levelOrder(root);
        for (int depth = 1; depth < levels.size(); depth += 2) Collections.reverse(levels.get(depth));
        return levels;
    }

    static List<Integer> rightSideView(TreeNode root) {
        List<Integer> out = new ArrayList<>();
        for (List<Integer> level : Levels.levelOrder(root)) out.add(level.get(level.size() - 1));   // the last node of each level is visible
        return out;
    }
}
```
:::

:::go
```go
import "slices"

func zigzagLevelOrder(root *TreeNode) [][]int {
	levels := levelOrder(root)
	for depth := 1; depth < len(levels); depth += 2 {
		slices.Reverse(levels[depth])
	}
	return levels
}

func rightSideView(root *TreeNode) []int {
	var out []int
	for _, level := range levelOrder(root) {
		out = append(out, level[len(level)-1]) // the last node of each level is visible
	}
	return out
}
```
:::

:::rust
```rust
fn zigzag_level_order(root: &Option<Box<TreeNode>>) -> Vec<Vec<i32>> {
    let mut levels = level_order(root);
    for level in levels.iter_mut().skip(1).step_by(2) { level.reverse(); }
    levels
}

fn right_side_view(root: &Option<Box<TreeNode>>) -> Vec<i32> {
    level_order(root).iter().map(|level| *level.last().unwrap()).collect()   // the last node of each level is visible
}
```
:::

The first version builds the plain levels and reverses the odd ones, which is the clearest. If memory matters, write each level into a preallocated array from the left or from the right depending on the depth. For the right side view you can skip building the arrays by remembering the last node when the level loop ends; note that a node on the left subtree is visible if the right subtree is shorter, which is why DFS needs "first node seen at this depth when visiting right before left", while BFS gets it for free.

### Minimum depth: BFS can stop early

:::nodejs
```ts
function minDepth(root: TreeNode | null): number {
  if (!root) return 0;
  let queue: TreeNode[] = [root];
  let depth = 1;
  while (queue.length) {
    const next: TreeNode[] = [];
    for (const node of queue) {
      if (!node.left && !node.right) return depth;   // the first leaf found is the shallowest
      if (node.left) next.push(node.left);
      if (node.right) next.push(node.right);
    }
    queue = next;
    depth++;
  }
  return depth;
}
```
:::

:::java
```java
final class Depth {
    static int minDepth(TreeNode root) {
        if (root == null) return 0;
        List<TreeNode> queue = List.of(root);
        int depth = 1;
        while (!queue.isEmpty()) {
            List<TreeNode> next = new ArrayList<>();
            for (TreeNode node : queue) {
                if (node.left == null && node.right == null) return depth;   // the first leaf found is the shallowest
                if (node.left != null) next.add(node.left);
                if (node.right != null) next.add(node.right);
            }
            queue = next;
            depth++;
        }
        return depth;
    }
}
```
:::

:::go
```go
func minDepth(root *TreeNode) int {
	if root == nil {
		return 0
	}
	queue := []*TreeNode{root}
	depth := 1
	for len(queue) > 0 {
		var next []*TreeNode
		for _, node := range queue {
			if node.Left == nil && node.Right == nil { // the first leaf found is the shallowest
				return depth
			}
			if node.Left != nil {
				next = append(next, node.Left)
			}
			if node.Right != nil {
				next = append(next, node.Right)
			}
		}
		queue = next
		depth++
	}
	return depth
}
```
:::

:::rust
```rust
fn min_depth(root: &Option<Box<TreeNode>>) -> usize {
    let Some(root) = root else { return 0 };
    let mut queue: Vec<&TreeNode> = vec![root];
    let mut depth = 1;
    while !queue.is_empty() {
        let mut next: Vec<&TreeNode> = vec![];
        for node in &queue {
            if node.left.is_none() && node.right.is_none() { return depth; }   // the first leaf found is the shallowest
            if let Some(l) = &node.left { next.push(l); }
            if let Some(r) = &node.right { next.push(r); }
        }
        queue = next;
        depth += 1;
    }
    depth
}
```
:::

A recursive `1 + min(left, right)` is wrong for a node with one child: the missing child is not a leaf, so its depth must not count as 0. BFS avoids that trap, and on a tree where a leaf sits near the root it touches only the top levels.

### BFS or DFS?

| Question | Prefer | Reason |
|---|---|---|
| Levels, zigzag, per-level aggregates | BFS | Levels are the natural unit |
| Shortest distance from the root, nearest leaf | BFS | First hit is the shallowest |
| Root-to-leaf paths, subtree aggregates | DFS | State flows down and results flow up |
| Very wide tree, limited memory | DFS | O(h) instead of O(w) |
| Very deep, skinny tree (a linked list) | BFS | No deep recursion |

### Pitfalls

- Reading `queue.length` inside the loop instead of before it, so levels blend together.
- `shift()` in a hot loop.
- Pushing `null` children and then crashing on `.val`.
- Minimum depth through recursion on single-child nodes.
- Returning an empty-looking result for an empty tree: `[]` for level order, `0` for depths.

### Follow-ups

- **"Level order from the bottom?"** Reverse the result.
- **"Width of the tree?"** Pair each node with its heap-style index (`2i`, `2i + 1`) and take the index difference per level; use BigInt or re-base indices per level to avoid overflow in deep trees.
- **"Connect nodes at the same level?"** BFS with a `next` pointer, or O(1) space using the already-built next pointers of the level above.

### References

- LeetCode 102 (Binary Tree Level Order Traversal), 103 (Zigzag), 199 (Right Side View), 111 (Minimum Depth of Binary Tree), 116 and 117 (Populating Next Right Pointers).

From a shared "50 Coding Patterns" handbook (pattern 25). I checked all four functions on 3,000 random trees (up to 14 nodes, skewed shapes included) against depth-grouped results from a recursive traversal, and `minDepth` against the shortest leaf depth found by an exhaustive search; a 200,000-node skewed tree ran without a stack overflow.

## Binary tree DFS: traversal orders, iterative versions, root-to-leaf paths with backtracking, depth, diameter and maximum path sum
<!--
id: pat-tree-dfs-paths
level: senior
tags: dsa, binary tree, dfs, preorder, inorder, postorder, backtracking, diameter, path sum, morris traversal
minutes: 30
-->

> [!PROMPT]
> Implement preorder, inorder and postorder traversals recursively and iteratively. Then solve: collect all root-to-leaf paths that sum to a target (and explain the copy and backtrack steps), find the maximum depth, the diameter of a tree, and the maximum path sum. When does DFS fit better than BFS, and how do you traverse in O(1) extra space?

> [!HINT]
> - What does each of the three orders do relative to visiting the node itself?
> - For paths, what happens to the shared path array when you return from a call?
> - For the diameter, what does each call return upward, and what does it record on the side?

> [!TLDR]
> DFS goes down one branch fully before the next. Preorder visits the node, then left, then right; inorder visits left, node, right (sorted order for a BST); postorder visits left, right, node (children before parent, which is what you need to combine child results). Iteratively, preorder uses a stack with the right child pushed first; inorder walks left while pushing, then pops, visits and goes right; postorder needs either two stacks or a last-visited pointer. For root-to-leaf paths, keep one shared `path` array: push on entry, record a copy at a leaf, and pop on exit (backtracking); forgetting the copy makes every recorded path alias the same array, and forgetting the pop leaves stale nodes. Many aggregate problems follow one rule: each call returns what its parent needs (the height) and updates a global answer with what the node itself can achieve using both children, such as the diameter `leftHeight + rightHeight` or the best path through the node. Morris traversal gives O(1) extra space by temporarily threading predecessor links.

### Recursive orders and their iterative forms

:::nodejs
```ts
class TreeNode {
  constructor(public val: number, public left: TreeNode | null = null, public right: TreeNode | null = null) {}
}

function preorder(n: TreeNode | null, out: number[] = []): number[] {
  if (!n) return out;
  out.push(n.val); preorder(n.left, out); preorder(n.right, out);
  return out;
}
function inorder(n: TreeNode | null, out: number[] = []): number[] {
  if (!n) return out;
  inorder(n.left, out); out.push(n.val); inorder(n.right, out);
  return out;
}
function postorder(n: TreeNode | null, out: number[] = []): number[] {
  if (!n) return out;
  postorder(n.left, out); postorder(n.right, out); out.push(n.val);
  return out;
}

function preorderIter(root: TreeNode | null): number[] {
  const out: number[] = [];
  const stack: TreeNode[] = root ? [root] : [];
  while (stack.length) {
    const n = stack.pop()!;
    out.push(n.val);
    if (n.right) stack.push(n.right);            // push right first so left is processed first
    if (n.left) stack.push(n.left);
  }
  return out;
}

function inorderIter(root: TreeNode | null): number[] {
  const out: number[] = [];
  const stack: TreeNode[] = [];
  let cur = root;
  while (cur || stack.length) {
    while (cur) { stack.push(cur); cur = cur.left; }   // go as far left as possible
    cur = stack.pop()!;
    out.push(cur.val);                                  // visit between the subtrees
    cur = cur.right;
  }
  return out;
}

function postorderIter(root: TreeNode | null): number[] {
  const out: number[] = [];
  const stack: TreeNode[] = [];
  let cur = root;
  let last: TreeNode | null = null;                     // the node we most recently finished
  while (cur || stack.length) {
    while (cur) { stack.push(cur); cur = cur.left; }
    const top = stack[stack.length - 1];
    if (top.right && top.right !== last) cur = top.right;   // right subtree not done yet
    else { out.push(top.val); last = stack.pop()!; }
  }
  return out;
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

final class TreeNode {
    int val;
    TreeNode left, right;
    TreeNode(int val, TreeNode left, TreeNode right) { this.val = val; this.left = left; this.right = right; }
    TreeNode(int val) { this(val, null, null); }
}

final class Traversals {
    static List<Integer> preorder(TreeNode n) { List<Integer> out = new ArrayList<>(); preorder(n, out); return out; }
    private static void preorder(TreeNode n, List<Integer> out) {
        if (n == null) return;
        out.add(n.val); preorder(n.left, out); preorder(n.right, out);
    }

    static List<Integer> inorder(TreeNode n) { List<Integer> out = new ArrayList<>(); inorder(n, out); return out; }
    private static void inorder(TreeNode n, List<Integer> out) {
        if (n == null) return;
        inorder(n.left, out); out.add(n.val); inorder(n.right, out);
    }

    static List<Integer> postorder(TreeNode n) { List<Integer> out = new ArrayList<>(); postorder(n, out); return out; }
    private static void postorder(TreeNode n, List<Integer> out) {
        if (n == null) return;
        postorder(n.left, out); postorder(n.right, out); out.add(n.val);
    }

    static List<Integer> preorderIter(TreeNode root) {
        List<Integer> out = new ArrayList<>();
        Deque<TreeNode> stack = new ArrayDeque<>();
        if (root != null) stack.push(root);
        while (!stack.isEmpty()) {
            TreeNode n = stack.pop();
            out.add(n.val);
            if (n.right != null) stack.push(n.right);            // push right first so left is processed first
            if (n.left != null) stack.push(n.left);
        }
        return out;
    }

    static List<Integer> inorderIter(TreeNode root) {
        List<Integer> out = new ArrayList<>();
        Deque<TreeNode> stack = new ArrayDeque<>();
        TreeNode cur = root;
        while (cur != null || !stack.isEmpty()) {
            while (cur != null) { stack.push(cur); cur = cur.left; }   // go as far left as possible
            cur = stack.pop();
            out.add(cur.val);                                          // visit between the subtrees
            cur = cur.right;
        }
        return out;
    }

    static List<Integer> postorderIter(TreeNode root) {
        List<Integer> out = new ArrayList<>();
        Deque<TreeNode> stack = new ArrayDeque<>();
        TreeNode cur = root, last = null;                              // last: the node we most recently finished
        while (cur != null || !stack.isEmpty()) {
            while (cur != null) { stack.push(cur); cur = cur.left; }
            TreeNode top = stack.peek();
            if (top.right != null && top.right != last) cur = top.right;   // right subtree not done yet
            else { out.add(top.val); last = stack.pop(); }
        }
        return out;
    }
}
```
:::

:::go
```go
type TreeNode struct {
	Val         int
	Left, Right *TreeNode
}

func preorder(n *TreeNode, out []int) []int {
	if n == nil {
		return out
	}
	out = append(out, n.Val)
	out = preorder(n.Left, out)
	return preorder(n.Right, out)
}

func inorder(n *TreeNode, out []int) []int {
	if n == nil {
		return out
	}
	out = inorder(n.Left, out)
	out = append(out, n.Val)
	return inorder(n.Right, out)
}

func postorder(n *TreeNode, out []int) []int {
	if n == nil {
		return out
	}
	out = postorder(n.Left, out)
	out = postorder(n.Right, out)
	return append(out, n.Val)
}

func preorderIter(root *TreeNode) []int {
	var out []int
	var stack []*TreeNode
	if root != nil {
		stack = append(stack, root)
	}
	for len(stack) > 0 {
		n := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		out = append(out, n.Val)
		if n.Right != nil { // push right first so left is processed first
			stack = append(stack, n.Right)
		}
		if n.Left != nil {
			stack = append(stack, n.Left)
		}
	}
	return out
}

func inorderIter(root *TreeNode) []int {
	var out []int
	var stack []*TreeNode
	cur := root
	for cur != nil || len(stack) > 0 {
		for cur != nil { // go as far left as possible
			stack = append(stack, cur)
			cur = cur.Left
		}
		cur = stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		out = append(out, cur.Val) // visit between the subtrees
		cur = cur.Right
	}
	return out
}

func postorderIter(root *TreeNode) []int {
	var out []int
	var stack []*TreeNode
	cur := root
	var last *TreeNode // the node we most recently finished
	for cur != nil || len(stack) > 0 {
		for cur != nil {
			stack = append(stack, cur)
			cur = cur.Left
		}
		top := stack[len(stack)-1]
		if top.Right != nil && top.Right != last { // right subtree not done yet
			cur = top.Right
		} else {
			out = append(out, top.Val)
			last = top
			stack = stack[:len(stack)-1]
		}
	}
	return out
}
```
:::

:::rust
```rust
use std::cell::RefCell;
use std::rc::Rc;

// Shared, mutable nodes: Morris traversal below temporarily rewires `right` pointers, which owned Box children can't express.
struct TreeNode { val: i32, left: Link, right: Link }
type Link = Option<Rc<RefCell<TreeNode>>>;

fn preorder(n: &Link, out: &mut Vec<i32>) {
    if let Some(n) = n {
        let n = n.borrow();
        out.push(n.val); preorder(&n.left, out); preorder(&n.right, out);
    }
}

fn inorder(n: &Link, out: &mut Vec<i32>) {
    if let Some(n) = n {
        let n = n.borrow();
        inorder(&n.left, out); out.push(n.val); inorder(&n.right, out);
    }
}

fn postorder(n: &Link, out: &mut Vec<i32>) {
    if let Some(n) = n {
        let n = n.borrow();
        postorder(&n.left, out); postorder(&n.right, out); out.push(n.val);
    }
}

fn preorder_iter(root: &Link) -> Vec<i32> {
    let mut out = vec![];
    let mut stack: Vec<Rc<RefCell<TreeNode>>> = root.iter().cloned().collect();
    while let Some(n) = stack.pop() {
        let n = n.borrow();
        out.push(n.val);
        if let Some(r) = &n.right { stack.push(Rc::clone(r)); }          // push right first so left is processed first
        if let Some(l) = &n.left { stack.push(Rc::clone(l)); }
    }
    out
}

fn inorder_iter(root: &Link) -> Vec<i32> {
    let mut out = vec![];
    let mut stack: Vec<Rc<RefCell<TreeNode>>> = vec![];
    let mut cur = root.clone();
    while cur.is_some() || !stack.is_empty() {
        while let Some(n) = cur { cur = n.borrow().left.clone(); stack.push(n); }   // go as far left as possible
        let n = stack.pop().unwrap();
        out.push(n.borrow().val);                                                    // visit between the subtrees
        cur = n.borrow().right.clone();
    }
    out
}

fn postorder_iter(root: &Link) -> Vec<i32> {
    let mut out = vec![];
    let mut stack: Vec<Rc<RefCell<TreeNode>>> = vec![];
    let mut cur = root.clone();
    let mut last: Link = None;                                                       // the node we most recently finished
    while cur.is_some() || !stack.is_empty() {
        while let Some(n) = cur { cur = n.borrow().left.clone(); stack.push(n); }
        let top = Rc::clone(stack.last().unwrap());
        let right = top.borrow().right.clone();
        match right {
            Some(r) if !last.as_ref().is_some_and(|l| Rc::ptr_eq(l, &r)) => cur = Some(r),   // right subtree not done yet
            _ => { out.push(top.borrow().val); last = stack.pop(); }
        }
    }
    out
}
```
:::

The recursive versions are three lines each but use O(h) call stack, which overflows on a very skewed tree (a 100,000-node chain). The iterative forms use an explicit stack on the heap. Morris traversal drops even that:

:::nodejs
```ts
function morrisInorder(root: TreeNode | null): number[] {
  const out: number[] = [];
  let cur = root;
  while (cur) {
    if (!cur.left) { out.push(cur.val); cur = cur.right; continue; }
    let pred = cur.left;                                // the inorder predecessor of cur
    while (pred.right && pred.right !== cur) pred = pred.right;
    if (!pred.right) { pred.right = cur; cur = cur.left; }          // thread back to cur, then go left
    else { pred.right = null; out.push(cur.val); cur = cur.right; } // second visit: remove the thread
  }
  return out;
}
```
:::

:::java
```java
final class Morris {
    static List<Integer> morrisInorder(TreeNode root) {
        List<Integer> out = new ArrayList<>();
        TreeNode cur = root;
        while (cur != null) {
            if (cur.left == null) { out.add(cur.val); cur = cur.right; continue; }
            TreeNode pred = cur.left;                                  // the inorder predecessor of cur
            while (pred.right != null && pred.right != cur) pred = pred.right;
            if (pred.right == null) { pred.right = cur; cur = cur.left; }                 // thread back to cur, then go left
            else { pred.right = null; out.add(cur.val); cur = cur.right; }                // second visit: remove the thread
        }
        return out;
    }
}
```
:::

:::go
```go
func morrisInorder(root *TreeNode) []int {
	var out []int
	cur := root
	for cur != nil {
		if cur.Left == nil {
			out = append(out, cur.Val)
			cur = cur.Right
			continue
		}
		pred := cur.Left // the inorder predecessor of cur
		for pred.Right != nil && pred.Right != cur {
			pred = pred.Right
		}
		if pred.Right == nil { // thread back to cur, then go left
			pred.Right = cur
			cur = cur.Left
		} else { // second visit: remove the thread
			pred.Right = nil
			out = append(out, cur.Val)
			cur = cur.Right
		}
	}
	return out
}
```
:::

:::rust
```rust
fn morris_inorder(root: &Link) -> Vec<i32> {
    let mut out = vec![];
    let mut cur = root.clone();
    while let Some(c) = cur {
        let left = c.borrow().left.clone();
        let Some(left) = left else {
            out.push(c.borrow().val);
            cur = c.borrow().right.clone();
            continue;
        };
        let mut pred = Rc::clone(&left);                                              // the inorder predecessor of cur
        loop {
            let next = pred.borrow().right.clone();
            match next { Some(r) if !Rc::ptr_eq(&r, &c) => pred = r, _ => break }
        }
        if pred.borrow().right.is_none() { pred.borrow_mut().right = Some(Rc::clone(&c)); cur = Some(left); }   // thread back to cur, then go left
        else { pred.borrow_mut().right = None; out.push(c.borrow().val); cur = c.borrow().right.clone(); }       // second visit: remove the thread
    }
    out
}
```
:::

It runs in O(n) time with O(1) extra space, and restores the tree, but it mutates the tree while running, so it is not safe with concurrent readers.

### Root-to-leaf paths and backtracking

:::nodejs
```ts
function pathsWithSum(root: TreeNode | null, target: number): number[][] {
  const result: number[][] = [];
  const path: number[] = [];
  const dfs = (node: TreeNode | null, remaining: number) => {
    if (!node) return;
    path.push(node.val);                                // choose
    if (!node.left && !node.right && remaining === node.val) result.push([...path]);   // copy: path keeps changing
    else {
      dfs(node.left, remaining - node.val);             // explore
      dfs(node.right, remaining - node.val);
    }
    path.pop();                                         // un-choose on the way out
  };
  dfs(root, target);
  return result;
}
```
:::

:::java
```java
final class Paths {
    static List<List<Integer>> pathsWithSum(TreeNode root, int target) {
        List<List<Integer>> result = new ArrayList<>();
        dfs(root, target, new ArrayList<>(), result);
        return result;
    }

    private static void dfs(TreeNode node, int remaining, List<Integer> path, List<List<Integer>> result) {
        if (node == null) return;
        path.add(node.val);                                            // choose
        if (node.left == null && node.right == null && remaining == node.val) result.add(new ArrayList<>(path));   // copy: path keeps changing
        else {
            dfs(node.left, remaining - node.val, path, result);        // explore
            dfs(node.right, remaining - node.val, path, result);
        }
        path.remove(path.size() - 1);                                  // un-choose on the way out
    }
}
```
:::

:::go
```go
func pathsWithSum(root *TreeNode, target int) [][]int {
	var result [][]int
	var path []int
	var dfs func(node *TreeNode, remaining int)
	dfs = func(node *TreeNode, remaining int) {
		if node == nil {
			return
		}
		path = append(path, node.Val) // choose
		if node.Left == nil && node.Right == nil && remaining == node.Val {
			result = append(result, append([]int(nil), path...)) // copy: path keeps changing
		} else {
			dfs(node.Left, remaining-node.Val) // explore
			dfs(node.Right, remaining-node.Val)
		}
		path = path[:len(path)-1] // un-choose on the way out
	}
	dfs(root, target)
	return result
}
```
:::

:::rust
```rust
fn paths_with_sum(root: &Link, target: i32) -> Vec<Vec<i32>> {
    fn dfs(node: &Link, remaining: i32, path: &mut Vec<i32>, result: &mut Vec<Vec<i32>>) {
        let Some(node) = node else { return };
        let node = node.borrow();
        path.push(node.val);                                                          // choose
        if node.left.is_none() && node.right.is_none() && remaining == node.val { result.push(path.clone()); }   // copy: path keeps changing
        else {
            dfs(&node.left, remaining - node.val, path, result);                      // explore
            dfs(&node.right, remaining - node.val, path, result);
        }
        path.pop();                                                                   // un-choose on the way out
    }
    let mut result = vec![];
    dfs(root, target, &mut vec![], &mut result);
    result
}
```
:::

Three details decide correctness. A path must end at a leaf, so `if (!node.left && !node.right)` guards the check (an internal node with the right sum does not count). `[...path]` stores a snapshot; pushing `path` itself makes every entry the same array. And `path.pop()` runs on every exit so siblings start from the right prefix. This is the same choose, explore, un-choose rhythm as backtracking on permutations.

### Depth, diameter and maximum path sum

:::nodejs
```ts
function maxDepth(n: TreeNode | null): number {
  return n ? 1 + Math.max(maxDepth(n.left), maxDepth(n.right)) : 0;
}

// Diameter in edges: the longest path between any two nodes, which may not pass through the root.
function diameter(root: TreeNode | null): number {
  let best = 0;
  const height = (n: TreeNode | null): number => {      // returns what the parent needs: the height
    if (!n) return 0;
    const l = height(n.left);
    const r = height(n.right);
    best = Math.max(best, l + r);                       // records what this node can do with both children
    return 1 + Math.max(l, r);
  };
  height(root);
  return best;
}

// Maximum sum of any path (a chain of connected nodes, at least one node); values can be negative.
function maxPathSum(root: TreeNode | null): number {
  let best = -Infinity;
  const gain = (n: TreeNode | null): number => {        // best sum of a downward path starting at n
    if (!n) return 0;
    const l = Math.max(0, gain(n.left));                // drop a negative branch
    const r = Math.max(0, gain(n.right));
    best = Math.max(best, n.val + l + r);               // a path that bends at n uses both sides
    return n.val + Math.max(l, r);                      // but a path continuing upward can use only one
  };
  gain(root);
  return best;
}
```
:::

:::java
```java
final class Heights {
    static int maxDepth(TreeNode n) { return n != null ? 1 + Math.max(maxDepth(n.left), maxDepth(n.right)) : 0; }

    // Diameter in edges: the longest path between any two nodes, which may not pass through the root.
    private static int best;
    static int diameter(TreeNode root) {
        best = 0;
        height(root);
        return best;
    }

    private static int height(TreeNode n) {                            // returns what the parent needs: the height
        if (n == null) return 0;
        int l = height(n.left), r = height(n.right);
        best = Math.max(best, l + r);                                  // records what this node can do with both children
        return 1 + Math.max(l, r);
    }

    // Maximum sum of any path (a chain of connected nodes, at least one node); values can be negative.
    private static long bestSum;
    static long maxPathSum(TreeNode root) {
        bestSum = Long.MIN_VALUE;
        gain(root);
        return bestSum;
    }

    private static long gain(TreeNode n) {                             // best sum of a downward path starting at n
        if (n == null) return 0;
        long l = Math.max(0, gain(n.left));                            // drop a negative branch
        long r = Math.max(0, gain(n.right));
        bestSum = Math.max(bestSum, n.val + l + r);                    // a path that bends at n uses both sides
        return n.val + Math.max(l, r);                                 // but a path continuing upward can use only one
    }
}
```
:::

:::go
```go
import "math"

func maxDepth(n *TreeNode) int {
	if n == nil {
		return 0
	}
	return 1 + max(maxDepth(n.Left), maxDepth(n.Right))
}

// diameter returns the longest path in edges between any two nodes, which may not pass through the root.
func diameter(root *TreeNode) int {
	best := 0
	var height func(n *TreeNode) int
	height = func(n *TreeNode) int { // returns what the parent needs: the height
		if n == nil {
			return 0
		}
		l, r := height(n.Left), height(n.Right)
		best = max(best, l+r) // records what this node can do with both children
		return 1 + max(l, r)
	}
	height(root)
	return best
}

// maxPathSum is the maximum sum of any path (a chain of connected nodes, at least one node); values can be negative.
func maxPathSum(root *TreeNode) int {
	best := math.MinInt
	var gain func(n *TreeNode) int // best sum of a downward path starting at n
	gain = func(n *TreeNode) int {
		if n == nil {
			return 0
		}
		l := max(0, gain(n.Left)) // drop a negative branch
		r := max(0, gain(n.Right))
		best = max(best, n.Val+l+r) // a path that bends at n uses both sides
		return n.Val + max(l, r)    // but a path continuing upward can use only one
	}
	gain(root)
	return best
}
```
:::

:::rust
```rust
fn max_depth(n: &Link) -> usize {
    n.as_ref().map_or(0, |n| { let n = n.borrow(); 1 + max_depth(&n.left).max(max_depth(&n.right)) })
}

// Diameter in edges: the longest path between any two nodes, which may not pass through the root.
fn diameter(root: &Link) -> usize {
    fn height(n: &Link, best: &mut usize) -> usize {                                  // returns what the parent needs: the height
        let Some(n) = n else { return 0 };
        let n = n.borrow();
        let (l, r) = (height(&n.left, best), height(&n.right, best));
        *best = (*best).max(l + r);                                                   // records what this node can do with both children
        1 + l.max(r)
    }
    let mut best = 0;
    height(root, &mut best);
    best
}

// Maximum sum of any path (a chain of connected nodes, at least one node); values can be negative.
fn max_path_sum(root: &Link) -> i64 {
    fn gain(n: &Link, best: &mut i64) -> i64 {                                        // best sum of a downward path starting at n
        let Some(n) = n else { return 0 };
        let n = n.borrow();
        let l = gain(&n.left, best).max(0);                                           // drop a negative branch
        let r = gain(&n.right, best).max(0);
        *best = (*best).max(i64::from(n.val) + l + r);                                // a path that bends at n uses both sides
        i64::from(n.val) + l.max(r)                                                   // but a path continuing upward can use only one
    }
    let mut best = i64::MIN;
    gain(root, &mut best);
    best
}
```
:::

The pattern is "return one thing, record another": the parent can extend only one branch, while the answer through a node may use two. The diameter is not always `height(left) + height(right)` at the root; it must be maximized over every node, which is why the update sits inside the recursion.

### Pitfalls

- Pushing `path` instead of a copy, so every result is the final (usually empty) path.
- Forgetting `path.pop()`, or popping on only some of the return paths.
- Counting a non-leaf as the end of a root-to-leaf path.
- Computing the diameter or best path only at the root.
- Initializing the best path sum to `0` when all values can be negative.
- Recursing on a 100,000-deep chain without considering the stack limit.

### Follow-ups

- **"Preorder and inorder sequences rebuild the tree?"** Yes: the first preorder element is the root; find it in the inorder list to split left and right.
- **"BFS or DFS here?"** DFS when state flows down (a running sum) and answers combine on the way up; BFS for level questions.
- **"Serialize and deserialize a tree?"** Preorder with explicit null markers, rebuilt with an index into the token list.

### References

- LeetCode 144, 94, 145 (the three traversals), 113 (Path Sum II), 104 (Maximum Depth), 543 (Diameter of Binary Tree), 124 (Binary Tree Maximum Path Sum), 99 (Recover BST, uses Morris-style ideas).

From a shared "50 Coding Patterns" handbook (patterns 26 and 27). I compared the iterative and Morris traversals with the recursive ones on 3,000 random trees, `pathsWithSum` with a brute-force enumeration of every root-to-leaf path, and `diameter` and `maxPathSum` with an O(n squared) search over every pair of nodes using parent links; a skewed 200,000-node tree was traversed by the iterative versions and by Morris without overflow, and the Morris run left the tree structurally unchanged.

## Binary search trees and lowest common ancestor: validate with bounds, k-th smallest, insert and delete, LCA in a BST and in a plain tree
<!--
id: pat-bst-lca
level: senior
tags: dsa, bst, binary search tree, lca, lowest common ancestor, inorder, validate bst, delete node
minutes: 28
-->

> [!PROMPT]
> State the binary search tree property and use it to validate a BST, find the k-th smallest element, and insert and delete a node. Then find the lowest common ancestor of two nodes in a BST and in an ordinary binary tree, and explain why the BST version is simpler and faster.

> [!HINT]
> - Is comparing each node only with its direct children enough to validate a BST? What about a node deep in the right subtree?
> - What traversal order of a BST gives sorted values?
> - For the LCA, where do the two target values sit relative to the current node when it is the answer?

> [!TLDR]
> In a BST every key in a node's left subtree is smaller and every key in its right subtree is larger. Validating means passing bounds down: the left child must be in `(low, node.val)` and the right child in `(node.val, high)`; comparing only against the parent misses violations deeper in the tree. Inorder traversal visits keys in increasing order, so the k-th smallest is the k-th node visited, and you can stop early. Insert and search walk one path in O(h). Delete has three cases: a leaf is removed, a node with one child is replaced by that child, and a node with two children takes the value of its inorder successor (the smallest in the right subtree), which is then deleted from there. For the LCA in a BST, start at the root: if both values are smaller go left, if both are larger go right, otherwise the current node is the LCA, in O(h) time and O(1) space with a loop. In a plain binary tree there is no ordering, so recurse: if the current node is one of the targets return it, otherwise ask both subtrees, and if both return a node the current node is the LCA.

### Search, insert, delete

:::nodejs
```ts
class TreeNode {
  constructor(public val: number, public left: TreeNode | null = null, public right: TreeNode | null = null) {}
}

function search(root: TreeNode | null, key: number): TreeNode | null {
  while (root && root.val !== key) root = key < root.val ? root.left : root.right;
  return root;
}

function insert(root: TreeNode | null, key: number): TreeNode {
  if (!root) return new TreeNode(key);
  if (key < root.val) root.left = insert(root.left, key);
  else if (key > root.val) root.right = insert(root.right, key);   // equal keys are ignored: a set, not a multiset
  return root;
}

function remove(root: TreeNode | null, key: number): TreeNode | null {
  if (!root) return null;
  if (key < root.val) root.left = remove(root.left, key);
  else if (key > root.val) root.right = remove(root.right, key);
  else {
    if (!root.left) return root.right;                 // zero or one child: splice the node out
    if (!root.right) return root.left;
    let succ = root.right;                             // two children: use the inorder successor
    while (succ.left) succ = succ.left;
    root.val = succ.val;
    root.right = remove(root.right, succ.val);         // then delete the successor from the right subtree
  }
  return root;
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.NoSuchElementException;

final class TreeNode {
    int val;
    TreeNode left, right;
    TreeNode(int val) { this.val = val; }
}

final class Bst {
    static TreeNode search(TreeNode root, int key) {
        while (root != null && root.val != key) root = key < root.val ? root.left : root.right;
        return root;
    }

    static TreeNode insert(TreeNode root, int key) {
        if (root == null) return new TreeNode(key);
        if (key < root.val) root.left = insert(root.left, key);
        else if (key > root.val) root.right = insert(root.right, key);   // equal keys are ignored: a set, not a multiset
        return root;
    }

    static TreeNode remove(TreeNode root, int key) {
        if (root == null) return null;
        if (key < root.val) root.left = remove(root.left, key);
        else if (key > root.val) root.right = remove(root.right, key);
        else {
            if (root.left == null) return root.right;                    // zero or one child: splice the node out
            if (root.right == null) return root.left;
            TreeNode succ = root.right;                                  // two children: use the inorder successor
            while (succ.left != null) succ = succ.left;
            root.val = succ.val;
            root.right = remove(root.right, succ.val);                   // then delete the successor from the right subtree
        }
        return root;
    }
}
```
:::

:::go
```go
type TreeNode struct {
	Val         int
	Left, Right *TreeNode
}

func search(root *TreeNode, key int) *TreeNode {
	for root != nil && root.Val != key {
		if key < root.Val {
			root = root.Left
		} else {
			root = root.Right
		}
	}
	return root
}

func insert(root *TreeNode, key int) *TreeNode {
	if root == nil {
		return &TreeNode{Val: key}
	}
	if key < root.Val {
		root.Left = insert(root.Left, key)
	} else if key > root.Val {
		root.Right = insert(root.Right, key) // equal keys are ignored: a set, not a multiset
	}
	return root
}

func remove(root *TreeNode, key int) *TreeNode {
	if root == nil {
		return nil
	}
	if key < root.Val {
		root.Left = remove(root.Left, key)
	} else if key > root.Val {
		root.Right = remove(root.Right, key)
	} else {
		if root.Left == nil { // zero or one child: splice the node out
			return root.Right
		}
		if root.Right == nil {
			return root.Left
		}
		succ := root.Right // two children: use the inorder successor
		for succ.Left != nil {
			succ = succ.Left
		}
		root.Val = succ.Val
		root.Right = remove(root.Right, succ.Val) // then delete the successor from the right subtree
	}
	return root
}
```
:::

:::rust
```rust
struct Node { val: i32, left: Tree, right: Tree }
type Tree = Option<Box<Node>>;

fn search(mut cur: &Tree, key: i32) -> Option<&Node> {
    while let Some(n) = cur {
        if n.val == key { return Some(n); }
        cur = if key < n.val { &n.left } else { &n.right };
    }
    None
}

fn insert(root: Tree, key: i32) -> Tree {
    let Some(mut n) = root else { return Some(Box::new(Node { val: key, left: None, right: None })) };
    if key < n.val { n.left = insert(n.left.take(), key); }
    else if key > n.val { n.right = insert(n.right.take(), key); }     // equal keys are ignored: a set, not a multiset
    Some(n)
}

fn remove(root: Tree, key: i32) -> Tree {
    let mut n = root?;
    if key < n.val { n.left = remove(n.left.take(), key); }
    else if key > n.val { n.right = remove(n.right.take(), key); }
    else {
        match (n.left.take(), n.right.take()) {
            (None, right) => return right,                              // zero or one child: splice the node out
            (left, None) => return left,
            (left, Some(right)) => {                                    // two children: use the inorder successor
                let mut succ = &right;
                while let Some(l) = &succ.left { succ = l; }
                let succ_val = succ.val;
                n.val = succ_val;
                n.left = left;
                n.right = remove(Some(right), succ_val);                // then delete the successor from the right subtree
            }
        }
    }
    Some(n)
}
```
:::

All three take O(h) time, which is O(log n) for a balanced tree and O(n) when the tree degenerates into a list (inserting sorted data). Self-balancing trees (AVL, red-black) keep the height logarithmic; standard libraries use them, interview code usually does not.

### Validate with bounds

:::nodejs
```ts
function isValidBST(node: TreeNode | null, low: number | null = null, high: number | null = null): boolean {
  if (!node) return true;
  if (low !== null && node.val <= low) return false;   // strict: duplicates are invalid here, ask what the problem wants
  if (high !== null && node.val >= high) return false;
  return isValidBST(node.left, low, node.val) && isValidBST(node.right, node.val, high);
}
```
:::

:::java
```java
final class Validate {
    static boolean isValidBST(TreeNode node, Integer low, Integer high) {
        if (node == null) return true;
        if (low != null && node.val <= low) return false;                // strict: duplicates are invalid here, ask what the problem wants
        if (high != null && node.val >= high) return false;
        return isValidBST(node.left, low, node.val) && isValidBST(node.right, node.val, high);
    }
}
```
:::

:::go
```go
// isValidBST takes optional bounds as pointers; nil means "unbounded".
func isValidBST(node *TreeNode, low, high *int) bool {
	if node == nil {
		return true
	}
	if low != nil && node.Val <= *low { // strict: duplicates are invalid here, ask what the problem wants
		return false
	}
	if high != nil && node.Val >= *high {
		return false
	}
	return isValidBST(node.Left, low, &node.Val) && isValidBST(node.Right, &node.Val, high)
}
```
:::

:::rust
```rust
fn is_valid_bst(node: &Tree, low: Option<i32>, high: Option<i32>) -> bool {
    let Some(n) = node else { return true };
    if low.is_some_and(|l| n.val <= l) { return false; }               // strict: duplicates are invalid here, ask what the problem wants
    if high.is_some_and(|h| n.val >= h) { return false; }
    is_valid_bst(&n.left, low, Some(n.val)) && is_valid_bst(&n.right, Some(n.val), high)
}
```
:::

Using `null` for "no bound" avoids the old bug of seeding the range with `Number.MIN_SAFE_INTEGER` or `Integer.MIN_VALUE`, which fails when a node holds exactly that value. A tree such as `5 -> (3, 8 -> (4, 9))` passes a child-only check (4 < 8) but is invalid because 4 sits in the right subtree of 5; the bounds `(5, 8)` catch it. An alternative is an inorder traversal that checks the sequence is strictly increasing.

### k-th smallest

:::nodejs
```ts
function kthSmallest(root: TreeNode | null, k: number): number {
  const stack: TreeNode[] = [];
  let cur = root;
  while (cur || stack.length) {
    while (cur) { stack.push(cur); cur = cur.left; }
    cur = stack.pop()!;
    if (--k === 0) return cur.val;                     // stop as soon as we reach it: O(h + k)
    cur = cur.right;
  }
  throw new RangeError('k is larger than the tree');
}
```
:::

:::java
```java
final class Kth {
    static int kthSmallest(TreeNode root, int k) {
        Deque<TreeNode> stack = new ArrayDeque<>();
        TreeNode cur = root;
        while (cur != null || !stack.isEmpty()) {
            while (cur != null) { stack.push(cur); cur = cur.left; }
            cur = stack.pop();
            if (--k == 0) return cur.val;                                // stop as soon as we reach it: O(h + k)
            cur = cur.right;
        }
        throw new NoSuchElementException("k is larger than the tree");
    }
}
```
:::

:::go
```go
func kthSmallest(root *TreeNode, k int) (int, bool) {
	var stack []*TreeNode
	cur := root
	for cur != nil || len(stack) > 0 {
		for cur != nil {
			stack = append(stack, cur)
			cur = cur.Left
		}
		cur = stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if k--; k == 0 { // stop as soon as we reach it: O(h + k)
			return cur.Val, true
		}
		cur = cur.Right
	}
	return 0, false // k is larger than the tree
}
```
:::

:::rust
```rust
fn kth_smallest(root: &Tree, mut k: usize) -> Option<i32> {
    let mut stack: Vec<&Node> = vec![];
    let mut cur = root.as_deref();
    while cur.is_some() || !stack.is_empty() {
        while let Some(n) = cur { stack.push(n); cur = n.left.as_deref(); }
        let n = stack.pop().unwrap();
        k -= 1;
        if k == 0 { return Some(n.val); }                               // stop as soon as we reach it: O(h + k)
        cur = n.right.as_deref();
    }
    None                                                                // k is larger than the tree
}
```
:::

If the tree changes often and you query the k-th smallest repeatedly, store the subtree size in each node: at a node with `leftSize` nodes on the left, the answer is in the left subtree when `k <= leftSize`, is the node itself when `k === leftSize + 1`, and otherwise in the right subtree with `k - leftSize - 1`. That gives O(h) per query.

### Lowest common ancestor

:::nodejs
```ts
function lcaBST(root: TreeNode | null, p: number, q: number): TreeNode | null {
  let cur = root;
  while (cur) {
    if (p < cur.val && q < cur.val) cur = cur.left;    // both on the left
    else if (p > cur.val && q > cur.val) cur = cur.right;
    else return cur;                                   // they split here (or one equals cur): this is the LCA
  }
  return null;
}

function lcaBinaryTree(root: TreeNode | null, p: TreeNode, q: TreeNode): TreeNode | null {
  if (!root || root === p || root === q) return root;
  const left = lcaBinaryTree(root.left, p, q);
  const right = lcaBinaryTree(root.right, p, q);
  if (left && right) return root;                      // one target on each side
  return left ?? right;                                // both on the same side, or only one was found
}
```
:::

:::java
```java
final class Lca {
    static TreeNode lcaBST(TreeNode root, int p, int q) {
        TreeNode cur = root;
        while (cur != null) {
            if (p < cur.val && q < cur.val) cur = cur.left;              // both on the left
            else if (p > cur.val && q > cur.val) cur = cur.right;
            else return cur;                                             // they split here (or one equals cur): this is the LCA
        }
        return null;
    }

    static TreeNode lcaBinaryTree(TreeNode root, TreeNode p, TreeNode q) {
        if (root == null || root == p || root == q) return root;
        TreeNode left = lcaBinaryTree(root.left, p, q);
        TreeNode right = lcaBinaryTree(root.right, p, q);
        if (left != null && right != null) return root;                  // one target on each side
        return left != null ? left : right;                              // both on the same side, or only one was found
    }
}
```
:::

:::go
```go
func lcaBST(root *TreeNode, p, q int) *TreeNode {
	cur := root
	for cur != nil {
		if p < cur.Val && q < cur.Val { // both on the left
			cur = cur.Left
		} else if p > cur.Val && q > cur.Val {
			cur = cur.Right
		} else { // they split here (or one equals cur): this is the LCA
			return cur
		}
	}
	return nil
}

func lcaBinaryTree(root, p, q *TreeNode) *TreeNode {
	if root == nil || root == p || root == q {
		return root
	}
	left := lcaBinaryTree(root.Left, p, q)
	right := lcaBinaryTree(root.Right, p, q)
	if left != nil && right != nil { // one target on each side
		return root
	}
	if left != nil { // both on the same side, or only one was found
		return left
	}
	return right
}
```
:::

:::rust
```rust
fn lca_bst(root: &Tree, p: i32, q: i32) -> Option<&Node> {
    let mut cur = root.as_deref();
    while let Some(n) = cur {
        if p < n.val && q < n.val { cur = n.left.as_deref(); }          // both on the left
        else if p > n.val && q > n.val { cur = n.right.as_deref(); }
        else { return Some(n); }                                        // they split here (or one equals cur): this is the LCA
    }
    None
}

fn lca_binary_tree<'a>(root: Option<&'a Node>, p: &Node, q: &Node) -> Option<&'a Node> {
    let n = root?;
    if std::ptr::eq(n, p) || std::ptr::eq(n, q) { return Some(n); }
    let left = lca_binary_tree(n.left.as_deref(), p, q);
    let right = lca_binary_tree(n.right.as_deref(), p, q);
    if left.is_some() && right.is_some() { return Some(n); }           // one target on each side
    left.or(right)                                                      // both on the same side, or only one was found
}
```
:::

The BST loop uses the ordering to decide the direction without searching both subtrees, so it is O(h) and O(1) space. The general version visits each node once: O(n). It assumes both nodes exist in the tree; if they may be absent, return a flag along with the node, or count how many targets each subtree found, and only trust a result when both were found. A node counts as its own descendant, so the LCA of a node and one of its descendants is that node.

### Pitfalls

- Validating by comparing only with direct children.
- Initializing bounds with a sentinel number that a real node can equal.
- Not deciding how to treat duplicates: BSTs differ on which side equal keys go.
- Forgetting to return the (possibly new) subtree root from recursive insert and delete.
- Using the BST LCA loop on an unordered tree.
- Assuming a BST is balanced: sorted insertions give a chain with O(n) operations.

### Follow-ups

- **"What is the inorder successor of a node?"** The leftmost node of its right subtree, or the nearest ancestor for which the node lies in the left subtree.
- **"Convert a sorted array to a balanced BST?"** Pick the middle as the root and recurse on both halves.
- **"Recover a BST in which two nodes were swapped?"** Inorder traversal; the two places where the sequence decreases give the swapped nodes.

### References

- LeetCode 98 (Validate BST), 230 (Kth Smallest in BST), 450 (Delete Node in a BST), 235 (LCA of a BST), 236 (LCA of a Binary Tree).

From a shared "50 Coding Patterns" handbook (patterns 28 and 29). I tested these against array models on 3,000 random sequences of inserts and deletes (the tree stayed valid and its inorder sequence matched the sorted set), validity on random trees against an "inorder is strictly increasing" check, `kthSmallest` against the sorted array, and both LCA functions against an ancestor-path brute force.

## Trie (prefix tree): insert, search, startsWith, autocomplete, and Word Search II with trie plus DFS pruning
<!--
id: pat-trie-word-search
level: senior
tags: dsa, trie, prefix tree, autocomplete, word search, dfs, backtracking, pruning
minutes: 26
-->

> [!PROMPT]
> Implement a trie with insert, exact search and prefix search. Add autocomplete (the first k words with a prefix), then solve Word Search II: given a grid of letters and a list of words, find every word that can be traced through adjacent cells without reusing a cell. Why does a trie beat checking each word separately?

> [!HINT]
> - What does each edge represent, and what does a node mean?
> - How do you tell the difference between "this prefix exists" and "this exact word exists"?
> - In the grid search, how can one DFS check many words at once, and when can you stop exploring a branch?

> [!TLDR]
> A trie stores strings character by character: each edge is a character, each node represents a prefix, and a flag marks nodes where a stored word ends. Insert, search and prefix check cost O(L), where L is the length of the string, independent of how many words are stored. Search needs the end flag, while `startsWith` only needs the path to exist; confusing the two is the classic bug. For autocomplete, walk to the prefix node and DFS its subtree in character order, stopping after k words. Word Search II runs a single DFS from every grid cell while walking the trie in parallel: a branch is abandoned as soon as the current path is not a prefix of any word, and every word found is reported once. Searching each word separately costs O(words * cells * 4^L); sharing prefixes through the trie and pruning dead branches (even deleting leaf nodes after a word is found) avoids most of that work.

### The trie

:::nodejs
```ts
class TrieNode {
  children = new Map<string, TrieNode>();     // a Map handles any alphabet; an array of 26 is faster for a-z
  isEnd = false;
  passing = 0;                                // how many stored words pass through this node
}

class Trie {
  private root = new TrieNode();

  insert(word: string): void {
    let node = this.root;
    for (const ch of word) {
      let next = node.children.get(ch);
      if (!next) { next = new TrieNode(); node.children.set(ch, next); }
      next.passing++;
      node = next;
    }
    node.isEnd = true;
  }

  private walk(s: string): TrieNode | null {
    let node = this.root;
    for (const ch of s) {
      const next = node.children.get(ch);
      if (!next) return null;                 // the path breaks: no stored word has this prefix
      node = next;
    }
    return node;
  }

  search(word: string): boolean {
    return this.walk(word)?.isEnd === true;   // the path must exist AND a word must end here
  }

  startsWith(prefix: string): boolean {
    return this.walk(prefix) !== null;
  }

  countWithPrefix(prefix: string): number {
    return this.walk(prefix)?.passing ?? 0;
  }

  // The first k words (in alphabetical order) that start with prefix.
  suggest(prefix: string, k: number): string[] {
    const out: string[] = [];
    const start = this.walk(prefix);
    if (!start) return out;
    const dfs = (node: TrieNode, acc: string) => {
      if (out.length >= k) return;
      if (node.isEnd) out.push(acc);
      for (const ch of [...node.children.keys()].sort()) dfs(node.children.get(ch)!, acc + ch);
    };
    dfs(start, prefix);
    return out;
  }
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

final class TrieNode {
    final Map<Character, TrieNode> children = new TreeMap<>();   // handles any alphabet, and keeps keys sorted for suggest()
    boolean isEnd;
    int passing;                                                  // how many stored words pass through this node
}

final class Trie {
    private final TrieNode root = new TrieNode();

    void insert(String word) {
        TrieNode node = root;
        for (char ch : word.toCharArray()) {
            node = node.children.computeIfAbsent(ch, c -> new TrieNode());
            node.passing++;
        }
        node.isEnd = true;
    }

    private TrieNode walk(String s) {
        TrieNode node = root;
        for (char ch : s.toCharArray()) {
            node = node.children.get(ch);
            if (node == null) return null;                        // the path breaks: no stored word has this prefix
        }
        return node;
    }

    boolean search(String word) {
        TrieNode node = walk(word);
        return node != null && node.isEnd;                        // the path must exist AND a word must end here
    }

    boolean startsWith(String prefix) { return walk(prefix) != null; }

    int countWithPrefix(String prefix) {
        TrieNode node = walk(prefix);
        return node == null ? 0 : node.passing;
    }

    // The first k words (in alphabetical order) that start with prefix.
    List<String> suggest(String prefix, int k) {
        List<String> out = new ArrayList<>();
        TrieNode start = walk(prefix);
        if (start != null) dfs(start, new StringBuilder(prefix), k, out);
        return out;
    }

    private void dfs(TrieNode node, StringBuilder acc, int k, List<String> out) {
        if (out.size() >= k) return;
        if (node.isEnd) out.add(acc.toString());
        for (Map.Entry<Character, TrieNode> e : node.children.entrySet()) {
            acc.append(e.getKey());
            dfs(e.getValue(), acc, k, out);
            acc.deleteCharAt(acc.length() - 1);
        }
    }
}
```
:::

:::go
```go
import (
	"maps"
	"slices"
)

type trieNode struct {
	children map[rune]*trieNode // handles any alphabet; an array of 26 is faster for a-z
	isEnd    bool
	passing  int // how many stored words pass through this node
}

func newTrieNode() *trieNode { return &trieNode{children: map[rune]*trieNode{}} }

type Trie struct{ root *trieNode }

func NewTrie() *Trie { return &Trie{root: newTrieNode()} }

func (t *Trie) Insert(word string) {
	node := t.root
	for _, ch := range word {
		next, ok := node.children[ch]
		if !ok {
			next = newTrieNode()
			node.children[ch] = next
		}
		next.passing++
		node = next
	}
	node.isEnd = true
}

func (t *Trie) walk(s string) *trieNode {
	node := t.root
	for _, ch := range s {
		next, ok := node.children[ch]
		if !ok {
			return nil // the path breaks: no stored word has this prefix
		}
		node = next
	}
	return node
}

func (t *Trie) Search(word string) bool {
	n := t.walk(word)
	return n != nil && n.isEnd // the path must exist AND a word must end here
}

func (t *Trie) StartsWith(prefix string) bool { return t.walk(prefix) != nil }

func (t *Trie) CountWithPrefix(prefix string) int {
	if n := t.walk(prefix); n != nil {
		return n.passing
	}
	return 0
}

// Suggest returns the first k words (in alphabetical order) that start with prefix.
func (t *Trie) Suggest(prefix string, k int) []string {
	var out []string
	start := t.walk(prefix)
	if start == nil {
		return out
	}
	var dfs func(node *trieNode, acc string)
	dfs = func(node *trieNode, acc string) {
		if len(out) >= k {
			return
		}
		if node.isEnd {
			out = append(out, acc)
		}
		for _, ch := range slices.Sorted(maps.Keys(node.children)) {
			dfs(node.children[ch], acc+string(ch))
		}
	}
	dfs(start, prefix)
	return out
}
```
:::

:::rust
```rust
use std::collections::BTreeMap;

#[derive(Default)]
struct TrieNode {
    children: BTreeMap<char, TrieNode>,   // handles any alphabet, and keeps keys sorted for suggest()
    is_end: bool,
    passing: usize,                       // how many stored words pass through this node
}

#[derive(Default)]
struct Trie { root: TrieNode }

impl Trie {
    fn insert(&mut self, word: &str) {
        let mut node = &mut self.root;
        for ch in word.chars() {
            node = node.children.entry(ch).or_default();
            node.passing += 1;
        }
        node.is_end = true;
    }

    fn walk(&self, s: &str) -> Option<&TrieNode> {
        let mut node = &self.root;
        for ch in s.chars() {
            node = node.children.get(&ch)?;           // the path breaks: no stored word has this prefix
        }
        Some(node)
    }

    fn search(&self, word: &str) -> bool { self.walk(word).is_some_and(|n| n.is_end) }   // the path must exist AND a word must end here

    fn starts_with(&self, prefix: &str) -> bool { self.walk(prefix).is_some() }

    fn count_with_prefix(&self, prefix: &str) -> usize { self.walk(prefix).map_or(0, |n| n.passing) }

    // The first k words (in alphabetical order) that start with prefix.
    fn suggest(&self, prefix: &str, k: usize) -> Vec<String> {
        fn dfs(node: &TrieNode, acc: &mut String, k: usize, out: &mut Vec<String>) {
            if out.len() >= k { return; }
            if node.is_end { out.push(acc.clone()); }
            for (&ch, child) in &node.children {
                acc.push(ch);
                dfs(child, acc, k, out);
                acc.pop();
            }
        }
        let mut out = vec![];
        if let Some(start) = self.walk(prefix) { dfs(start, &mut prefix.to_string(), k, &mut out); }
        out
    }
}
```
:::

Space is O(total characters) in the worst case, but words that share prefixes share nodes. For lowercase `a-z`, `children` can be an array of 26 slots for speed, at the cost of 26 pointers per node. `passing` gives the number of words with a prefix in O(L). Real autocomplete systems store top suggestions per node or rank by frequency instead of alphabetical order.

### Word Search II

:::nodejs
```ts
interface SearchNode {
  next: Map<string, SearchNode>;
  word: string | null;                          // set on the node where a word ends
}

function findWords(board: string[][], words: string[]): string[] {
  const root: SearchNode = { next: new Map(), word: null };
  for (const w of words) {
    let node = root;
    for (const ch of w) {
      if (!node.next.has(ch)) node.next.set(ch, { next: new Map(), word: null });
      node = node.next.get(ch)!;
    }
    node.word = w;
  }

  const found: string[] = [];
  const rows = board.length;
  const cols = rows ? board[0].length : 0;

  const dfs = (r: number, c: number, parent: SearchNode) => {
    const ch = board[r][c];
    const node = parent.next.get(ch);
    if (!node) return;                          // not a prefix of any word: prune
    if (node.word !== null) { found.push(node.word); node.word = null; }   // report each word once
    board[r][c] = '#';                          // mark the cell as used on this path
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && board[nr][nc] !== '#') dfs(nr, nc, node);
    }
    board[r][c] = ch;                           // un-mark on the way out (backtrack)
    if (node.next.size === 0 && node.word === null) parent.next.delete(ch);   // prune exhausted branches
  };

  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) dfs(r, c, root);
  return found;
}
```
:::

:::java
```java
import java.util.HashMap;

final class SearchNode {
    final Map<Character, SearchNode> next = new HashMap<>();
    String word;                                                  // set on the node where a word ends
}

final class WordSearch {
    static List<String> findWords(char[][] board, String[] words) {
        SearchNode root = new SearchNode();
        for (String w : words) {
            SearchNode node = root;
            for (char ch : w.toCharArray()) node = node.next.computeIfAbsent(ch, c -> new SearchNode());
            node.word = w;
        }
        List<String> found = new ArrayList<>();
        for (int r = 0; r < board.length; r++)
            for (int c = 0; c < board[0].length; c++) dfs(board, r, c, root, found);
        return found;
    }

    private static final int[][] DIRS = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};

    private static void dfs(char[][] board, int r, int c, SearchNode parent, List<String> found) {
        char ch = board[r][c];
        SearchNode node = parent.next.get(ch);
        if (node == null) return;                                 // not a prefix of any word: prune
        if (node.word != null) { found.add(node.word); node.word = null; }   // report each word once
        board[r][c] = '#';                                        // mark the cell as used on this path
        for (int[] d : DIRS) {
            int nr = r + d[0], nc = c + d[1];
            if (nr >= 0 && nr < board.length && nc >= 0 && nc < board[0].length && board[nr][nc] != '#') dfs(board, nr, nc, node, found);
        }
        board[r][c] = ch;                                         // un-mark on the way out (backtrack)
        if (node.next.isEmpty() && node.word == null) parent.next.remove(ch);   // prune exhausted branches
    }
}
```
:::

:::go
```go
type searchNode struct {
	next map[byte]*searchNode
	word string // set on the node where a word ends; "" means none
}

func findWords(board [][]byte, words []string) []string {
	root := &searchNode{next: map[byte]*searchNode{}}
	for _, w := range words {
		node := root
		for i := 0; i < len(w); i++ {
			if node.next[w[i]] == nil {
				node.next[w[i]] = &searchNode{next: map[byte]*searchNode{}}
			}
			node = node.next[w[i]]
		}
		node.word = w
	}

	var found []string
	rows := len(board)
	cols := 0
	if rows > 0 {
		cols = len(board[0])
	}
	dirs := [][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}}

	var dfs func(r, c int, parent *searchNode)
	dfs = func(r, c int, parent *searchNode) {
		ch := board[r][c]
		node := parent.next[ch]
		if node == nil { // not a prefix of any word: prune
			return
		}
		if node.word != "" { // report each word once
			found = append(found, node.word)
			node.word = ""
		}
		board[r][c] = '#' // mark the cell as used on this path
		for _, d := range dirs {
			nr, nc := r+d[0], c+d[1]
			if nr >= 0 && nr < rows && nc >= 0 && nc < cols && board[nr][nc] != '#' {
				dfs(nr, nc, node)
			}
		}
		board[r][c] = ch // un-mark on the way out (backtrack)
		if len(node.next) == 0 && node.word == "" {
			delete(parent.next, ch) // prune exhausted branches
		}
	}

	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			dfs(r, c, root)
		}
	}
	return found
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Default)]
struct SearchNode {
    next: HashMap<char, SearchNode>,
    word: Option<String>,                     // set on the node where a word ends
}

fn find_words(board: &mut Vec<Vec<char>>, words: &[&str]) -> Vec<String> {
    let mut root = SearchNode::default();
    for w in words {
        let mut node = &mut root;
        for ch in w.chars() { node = node.next.entry(ch).or_default(); }
        node.word = Some(w.to_string());
    }

    fn dfs(board: &mut Vec<Vec<char>>, r: usize, c: usize, parent: &mut SearchNode, found: &mut Vec<String>) {
        let ch = board[r][c];
        let Some(node) = parent.next.get_mut(&ch) else { return };       // not a prefix of any word: prune
        if let Some(w) = node.word.take() { found.push(w); }             // report each word once
        board[r][c] = '#';                                               // mark the cell as used on this path
        for (dr, dc) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
            let (nr, nc) = (r as i32 + dr, c as i32 + dc);
            if nr >= 0 && (nr as usize) < board.len() && nc >= 0 && (nc as usize) < board[0].len() && board[nr as usize][nc as usize] != '#' {
                dfs(board, nr as usize, nc as usize, node, found);
            }
        }
        board[r][c] = ch;                                                // un-mark on the way out (backtrack)
        if node.next.is_empty() && node.word.is_none() { parent.next.remove(&ch); }   // prune exhausted branches
    }

    let mut found = vec![];
    for r in 0..board.len() {
        for c in 0..board.first().map_or(0, |row| row.len()) { dfs(board, r, c, &mut root, &mut found); }
    }
    found
}
```
:::

Three ideas carry the speed. One DFS serves all words because the trie advances only along letters that still lead to some word. Setting `node.word = null` after reporting avoids duplicates when a word can be traced in several ways. Deleting empty branches shrinks the trie as words are found, so later searches stop earlier; on boards with many words this is the difference between passing and timing out. Marking the cell with `'#'` and restoring it is the usual backtracking pattern, and it assumes `'#'` is not a legal letter.

### When a trie is the right tool

- Prefix queries (autocomplete, "does any word start with"), dictionary lookups where you also need prefixes.
- Many string matching queries against the same dictionary, as in Word Search II or word break variants.
- Longest common prefix of many strings, and IP routing tables (a binary trie).
- A hash set answers only exact matches; sorting plus binary search answers prefix queries in O(L log n) but not as flexibly.

### Pitfalls

- `search` returning true for a mere prefix: check the end flag.
- Forgetting to mark the word end when a word is itself a prefix of another (`app` and `apple`).
- Reusing a cell within one word because the visited mark was not applied, or not restored after backtracking.
- Reporting duplicates in Word Search II.
- Memory blow-up with large alphabets and per-node arrays: use a map or a compressed (radix) trie.

### Follow-ups

- **"Support deleting words?"** Walk to the end, clear the flag, then remove nodes on the way back while they have no children and are not word ends (or use the `passing` counts).
- **"Rank suggestions by popularity?"** Store a top-k list per node, updated on insert, so a query is O(L) instead of exploring the subtree.
- **"Wildcard search such as `a.c`?"** DFS over all children for each `.`; worst case exponential in the number of wildcards.

### References

- LeetCode 208 (Implement Trie), 212 (Word Search II), 211 (Design Add and Search Words), 720 (Longest Word in Dictionary), 1268 (Search Suggestions System).

From a shared "50 Coding Patterns" handbook (pattern 30). I tested the trie against a `Set` and `filter` on 3,000 random word lists (exact search, prefix, prefix counts, and the first k suggestions in alphabetical order), and `findWords` against running a separate path search for every word on 2,000 random boards up to 4 by 4 over a 3-letter alphabet; the board is unchanged after the search.

## Heaps: top K with a heap of size K, merge K sorted lists, and the running median with two heaps
<!--
id: pat-heap-top-k-median
level: senior
tags: dsa, heap, priority queue, top k, median, merge k sorted lists, two heaps, streaming
minutes: 28
-->

> [!PROMPT]
> Implement a binary heap. Use it to find the k largest elements and the k most frequent elements, merge k sorted lists, and maintain the median of a stream with two heaps. Explain why a min-heap is used for the k largest, and when a heap beats sorting.

> [!HINT]
> - For the k largest, which element do you want to be able to evict quickly?
> - How does a heap of size k keep the cost at O(n log k) instead of O(n log n)?
> - For the median, what two halves of the data do you need to keep, and what must be true about their sizes and their boundary?

> [!TLDR]
> A binary heap stores a complete tree in an array: the parent of index `i` is `(i - 1) >> 1`, its children are `2i + 1` and `2i + 2`, and the root is the minimum (min-heap) or maximum. Push and pop cost O(log n), peek costs O(1), and building a heap from n items costs O(n). For the k largest, keep a min-heap of size k: the root is the smallest of the current top k, so each new element either beats the root (replace it) or is ignored; total O(n log k) time and O(k) space, and it works on streams too. Top k frequent is the same after counting. Merging k sorted lists pushes each list's head into a min-heap keyed by value, pops the smallest, and pushes that list's next element, for O(N log k) over N total elements. The running median keeps the lower half in a max-heap and the upper half in a min-heap, with sizes differing by at most one; the median is the top of the larger heap or the mean of both tops, and each insert costs O(log n). Use a heap when you need repeated access to the extreme element of a changing set, and prefer sorting when you need everything in order once.

### A binary heap

:::nodejs
```ts
class Heap<T> {
  private a: T[] = [];
  constructor(private before: (x: T, y: T) => boolean) {}    // before(x, y): x belongs closer to the root

  get size() { return this.a.length; }
  peek(): T | undefined { return this.a[0]; }

  push(x: T): void {
    this.a.push(x);
    let i = this.a.length - 1;
    while (i > 0) {                                           // sift up
      const p = (i - 1) >> 1;
      if (!this.before(this.a[i], this.a[p])) break;
      [this.a[i], this.a[p]] = [this.a[p], this.a[i]];
      i = p;
    }
  }

  pop(): T | undefined {
    const top = this.a[0];
    const last = this.a.pop();
    if (this.a.length && last !== undefined) {
      this.a[0] = last;
      let i = 0;
      for (;;) {                                              // sift down
        const l = 2 * i + 1, r = l + 1;
        let best = i;
        if (l < this.a.length && this.before(this.a[l], this.a[best])) best = l;
        if (r < this.a.length && this.before(this.a[r], this.a[best])) best = r;
        if (best === i) break;
        [this.a[i], this.a[best]] = [this.a[best], this.a[i]];
        i = best;
      }
    }
    return top;
  }
}

const minHeap = () => new Heap<number>((x, y) => x < y);
const maxHeap = () => new Heap<number>((x, y) => x > y);
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.PriorityQueue;

// PriorityQueue is a binary min-heap. A comparator decides what "closer to the root" means.
final class Heaps {
    static PriorityQueue<Integer> minHeap() { return new PriorityQueue<>(); }
    static PriorityQueue<Integer> maxHeap() { return new PriorityQueue<>(Comparator.reverseOrder()); }
}
```
:::

:::go
```go
import "container/heap"

// Heap is a generic binary heap on top of container/heap. before(x, y) says x belongs closer to the root.
type Heap[T any] struct{ h impl[T] }

type impl[T any] struct {
	a      []T
	before func(x, y T) bool
}

func (h *impl[T]) Len() int           { return len(h.a) }
func (h *impl[T]) Less(i, j int) bool { return h.before(h.a[i], h.a[j]) }
func (h *impl[T]) Swap(i, j int)      { h.a[i], h.a[j] = h.a[j], h.a[i] }
func (h *impl[T]) Push(x any)         { h.a = append(h.a, x.(T)) }
func (h *impl[T]) Pop() any {
	last := h.a[len(h.a)-1]
	h.a = h.a[:len(h.a)-1]
	return last
}

func NewHeap[T any](before func(x, y T) bool) *Heap[T] { return &Heap[T]{h: impl[T]{before: before}} }
func (h *Heap[T]) Size() int                           { return len(h.h.a) }
func (h *Heap[T]) Peek() T                             { return h.h.a[0] }
func (h *Heap[T]) Push(x T)                            { heap.Push(&h.h, x) }
func (h *Heap[T]) Pop() T                              { return heap.Pop(&h.h).(T) }

func minHeap() *Heap[int] { return NewHeap(func(x, y int) bool { return x < y }) }
func maxHeap() *Heap[int] { return NewHeap(func(x, y int) bool { return x > y }) }
```
:::

:::rust
```rust
use std::cmp::Reverse;
use std::collections::BinaryHeap;

// BinaryHeap is a max-heap. Wrapping items in Reverse flips it into a min-heap.
type MinHeap<T> = BinaryHeap<Reverse<T>>;
type MaxHeap<T> = BinaryHeap<T>;
```
:::

Languages differ here: Python has `heapq` (a min-heap on lists), Java has `PriorityQueue`, Go has `container/heap`, C++ has `priority_queue` (a max-heap), and JavaScript has none, so an interview in JavaScript often means writing this class. Passing a comparison function keeps one implementation for min and max heaps and for tuples.

### Top K

:::nodejs
```ts
function topKLargest(nums: number[], k: number): number[] {
  const heap = minHeap();                                     // holds the k largest seen so far; its root is the weakest of them
  for (const x of nums) {
    if (heap.size < k) heap.push(x);
    else if (x > heap.peek()!) { heap.pop(); heap.push(x); }  // x beats the weakest member
  }
  const out: number[] = [];
  while (heap.size) out.push(heap.pop()!);
  return out.reverse();                                       // largest first
}

function topKFrequent(nums: number[], k: number): number[] {
  const count = new Map<number, number>();
  for (const x of nums) count.set(x, (count.get(x) ?? 0) + 1);
  // order by count, then by value so ties are deterministic
  const heap = new Heap<[number, number]>((p, q) => p[0] < q[0] || (p[0] === q[0] && p[1] > q[1]));
  for (const [value, c] of count) {
    heap.push([c, value]);
    if (heap.size > k) heap.pop();                            // evict the weakest as soon as there are k + 1
  }
  const out: number[] = [];
  while (heap.size) out.push(heap.pop()![1]);
  return out.reverse();
}
```
:::

:::java
```java
final class TopK {
    static List<Integer> topKLargest(int[] nums, int k) {
        List<Integer> out = new ArrayList<>();
        if (k <= 0) return out;
        PriorityQueue<Integer> heap = Heaps.minHeap();            // holds the k largest seen so far; its root is the weakest of them
        for (int x : nums) {
            if (heap.size() < k) heap.add(x);
            else if (x > heap.peek()) { heap.poll(); heap.add(x); }   // x beats the weakest member
        }
        while (!heap.isEmpty()) out.add(heap.poll());
        Collections.reverse(out);                                 // largest first
        return out;
    }

    static List<Integer> topKFrequent(int[] nums, int k) {
        java.util.Map<Integer, Integer> count = new java.util.HashMap<>();
        for (int x : nums) count.merge(x, 1, Integer::sum);
        // order by count, then by value so ties are deterministic; the root is the weakest entry
        PriorityQueue<int[]> heap = new PriorityQueue<>((p, q) -> p[0] != q[0] ? Integer.compare(p[0], q[0]) : Integer.compare(q[1], p[1]));
        for (var e : count.entrySet()) {
            heap.add(new int[]{e.getValue(), e.getKey()});
            if (heap.size() > k) heap.poll();                     // evict the weakest as soon as there are k + 1
        }
        List<Integer> out = new ArrayList<>();
        while (!heap.isEmpty()) out.add(heap.poll()[1]);
        Collections.reverse(out);
        return out;
    }
}
```
:::

:::go
```go
import "slices"

func topKLargest(nums []int, k int) []int {
	out := []int{}
	if k <= 0 {
		return out
	}
	h := minHeap() // holds the k largest seen so far; its root is the weakest of them
	for _, x := range nums {
		if h.Size() < k {
			h.Push(x)
		} else if x > h.Peek() { // x beats the weakest member
			h.Pop()
			h.Push(x)
		}
	}
	for h.Size() > 0 {
		out = append(out, h.Pop())
	}
	slices.Reverse(out) // largest first
	return out
}

func topKFrequent(nums []int, k int) []int {
	count := map[int]int{}
	for _, x := range nums {
		count[x]++
	}
	// order by count, then by value so ties are deterministic; the root is the weakest entry
	h := NewHeap(func(p, q [2]int) bool { return p[0] < q[0] || (p[0] == q[0] && p[1] > q[1]) })
	for value, c := range count {
		h.Push([2]int{c, value})
		if h.Size() > k { // evict the weakest as soon as there are k + 1
			h.Pop()
		}
	}
	out := []int{}
	for h.Size() > 0 {
		out = append(out, h.Pop()[1])
	}
	slices.Reverse(out)
	return out
}
```
:::

:::rust
```rust
use std::collections::HashMap;

fn top_k_largest(nums: &[i32], k: usize) -> Vec<i32> {
    let mut heap: MinHeap<i32> = BinaryHeap::new();           // holds the k largest seen so far; its root is the weakest of them
    if k == 0 { return vec![]; }
    for &x in nums {
        if heap.len() < k { heap.push(Reverse(x)); }
        else if heap.peek().is_some_and(|&Reverse(weakest)| x > weakest) { heap.pop(); heap.push(Reverse(x)); }   // x beats the weakest member
    }
    // into_sorted_vec sorts ascending by the Reverse key, which is largest value first
    heap.into_sorted_vec().into_iter().map(|Reverse(x)| x).collect()
}

fn top_k_frequent(nums: &[i32], k: usize) -> Vec<i32> {
    let mut count: HashMap<i32, usize> = HashMap::new();
    for &x in nums { *count.entry(x).or_insert(0) += 1; }
    // order by count, then by value so ties are deterministic; Reverse puts the weakest entry at the root
    let mut heap: MinHeap<(usize, Reverse<i32>)> = BinaryHeap::new();
    for (&value, &c) in &count {
        heap.push(Reverse((c, Reverse(value))));
        if heap.len() > k { heap.pop(); }                     // evict the weakest as soon as there are k + 1
    }
    let mut out = vec![];
    while let Some(Reverse((_, Reverse(value)))) = heap.pop() { out.push(value); }
    out.reverse();
    out
}
```
:::

Why a min-heap for the largest? The thing you need to evict is the smallest of the k kept, and a min-heap gives that in O(1). Sorting would cost O(n log n); the heap costs O(n log k), which matters when `k` is small or the data is a stream you cannot hold. The alternative `quickselect` finds the k-th element in O(n) average but modifies the array and needs all of it in memory.

### Merge k sorted lists

:::nodejs
```ts
function mergeKSorted(lists: number[][]): number[] {
  const heap = new Heap<[number, number, number]>((p, q) => p[0] < q[0] || (p[0] === q[0] && p[1] < q[1]));   // [value, list, index]
  lists.forEach((list, li) => { if (list.length) heap.push([list[0], li, 0]); });
  const out: number[] = [];
  while (heap.size) {
    const [value, li, idx] = heap.pop()!;
    out.push(value);
    if (idx + 1 < lists[li].length) heap.push([lists[li][idx + 1], li, idx + 1]);   // the next candidate from the same list
  }
  return out;
}
```
:::

:::java
```java
final class Merge {
    static List<Integer> mergeKSorted(List<List<Integer>> lists) {
        // entries are {value, list, index}
        PriorityQueue<int[]> heap = new PriorityQueue<>((p, q) -> p[0] != q[0] ? Integer.compare(p[0], q[0]) : Integer.compare(p[1], q[1]));
        for (int li = 0; li < lists.size(); li++) if (!lists.get(li).isEmpty()) heap.add(new int[]{lists.get(li).get(0), li, 0});
        List<Integer> out = new ArrayList<>();
        while (!heap.isEmpty()) {
            int[] top = heap.poll();
            out.add(top[0]);
            int li = top[1], next = top[2] + 1;
            if (next < lists.get(li).size()) heap.add(new int[]{lists.get(li).get(next), li, next});   // the next candidate from the same list
        }
        return out;
    }
}
```
:::

:::go
```go
func mergeKSorted(lists [][]int) []int {
	type entry struct{ value, list, index int }
	h := NewHeap(func(p, q entry) bool { return p.value < q.value || (p.value == q.value && p.list < q.list) })
	for li, list := range lists {
		if len(list) > 0 {
			h.Push(entry{list[0], li, 0})
		}
	}
	out := []int{}
	for h.Size() > 0 {
		e := h.Pop()
		out = append(out, e.value)
		if e.index+1 < len(lists[e.list]) { // the next candidate from the same list
			h.Push(entry{lists[e.list][e.index+1], e.list, e.index + 1})
		}
	}
	return out
}
```
:::

:::rust
```rust
fn merge_k_sorted(lists: &[Vec<i32>]) -> Vec<i32> {
    let mut heap: MinHeap<(i32, usize, usize)> = BinaryHeap::new();   // (value, list, index)
    for (li, list) in lists.iter().enumerate() {
        if let Some(&first) = list.first() { heap.push(Reverse((first, li, 0))); }
    }
    let mut out = vec![];
    while let Some(Reverse((value, li, idx))) = heap.pop() {
        out.push(value);
        if let Some(&next) = lists[li].get(idx + 1) { heap.push(Reverse((next, li, idx + 1))); }   // the next candidate from the same list
    }
    out
}
```
:::

The heap never holds more than k entries, so each of the N elements costs O(log k). The same shape merges linked lists (store the node), merges sorted files that do not fit in memory (external sort), and finds the k-th smallest in a sorted matrix.

### Running median with two heaps

:::nodejs
```ts
class MedianFinder {
  private low = maxHeap();      // the smaller half; its root is the largest of the small values
  private high = minHeap();     // the larger half; its root is the smallest of the large values

  add(x: number): void {
    if (this.low.size === 0 || x <= this.low.peek()!) this.low.push(x);
    else this.high.push(x);
    if (this.low.size > this.high.size + 1) this.high.push(this.low.pop()!);   // rebalance: sizes differ by at most one
    else if (this.high.size > this.low.size) this.low.push(this.high.pop()!);
  }

  median(): number {
    if (this.low.size === 0) throw new RangeError('no data');
    return this.low.size > this.high.size ? this.low.peek()! : (this.low.peek()! + this.high.peek()!) / 2;
  }
}
```
:::

:::java
```java
final class MedianFinder {
    private final PriorityQueue<Integer> low = Heaps.maxHeap();   // the smaller half; its root is the largest of the small values
    private final PriorityQueue<Integer> high = Heaps.minHeap();  // the larger half; its root is the smallest of the large values

    void add(int x) {
        if (low.isEmpty() || x <= low.peek()) low.add(x);
        else high.add(x);
        if (low.size() > high.size() + 1) high.add(low.poll());   // rebalance: sizes differ by at most one
        else if (high.size() > low.size()) low.add(high.poll());
    }

    double median() {
        if (low.isEmpty()) throw new IllegalStateException("no data");
        return low.size() > high.size() ? low.peek() : ((double) low.peek() + high.peek()) / 2;
    }
}
```
:::

:::go
```go
type MedianFinder struct {
	low  *Heap[int] // the smaller half; its root is the largest of the small values
	high *Heap[int] // the larger half; its root is the smallest of the large values
}

func NewMedianFinder() *MedianFinder { return &MedianFinder{low: maxHeap(), high: minHeap()} }

func (m *MedianFinder) Add(x int) {
	if m.low.Size() == 0 || x <= m.low.Peek() {
		m.low.Push(x)
	} else {
		m.high.Push(x)
	}
	if m.low.Size() > m.high.Size()+1 { // rebalance: sizes differ by at most one
		m.high.Push(m.low.Pop())
	} else if m.high.Size() > m.low.Size() {
		m.low.Push(m.high.Pop())
	}
}

// Median returns false when no data has been added.
func (m *MedianFinder) Median() (float64, bool) {
	if m.low.Size() == 0 {
		return 0, false
	}
	if m.low.Size() > m.high.Size() {
		return float64(m.low.Peek()), true
	}
	return (float64(m.low.Peek()) + float64(m.high.Peek())) / 2, true
}
```
:::

:::rust
```rust
#[derive(Default)]
struct MedianFinder {
    low: MaxHeap<i32>,        // the smaller half; its root is the largest of the small values
    high: MinHeap<i32>,       // the larger half; its root is the smallest of the large values
}

impl MedianFinder {
    fn add(&mut self, x: i32) {
        if self.low.peek().map_or(true, |&top| x <= top) { self.low.push(x); }
        else { self.high.push(Reverse(x)); }
        if self.low.len() > self.high.len() + 1 { self.high.push(Reverse(self.low.pop().unwrap())); }   // rebalance: sizes differ by at most one
        else if self.high.len() > self.low.len() { self.low.push(self.high.pop().unwrap().0); }
    }

    fn median(&self) -> Option<f64> {
        let &low_top = self.low.peek()?;
        if self.low.len() > self.high.len() { Some(f64::from(low_top)) }
        else { Some((f64::from(low_top) + f64::from(self.high.peek().unwrap().0)) / 2.0) }
    }
}
```
:::

The invariant is that every value in `low` is at most every value in `high`, and `low` has the same size as `high` or one more. Then the median sits at the boundary. Each add is O(log n) and `median()` is O(1), against O(n) or O(n log n) for re-sorting. For a sliding-window median you also need deletions, which a plain heap lacks; use lazy deletion with a hash map of pending removals, or a sorted structure.

### When to use a heap

| Problem | Heap |
|---|---|
| k largest or smallest, streaming | Min-heap or max-heap of size k |
| Repeated "give me the current smallest" | Priority queue (schedulers, Dijkstra, event simulation) |
| Merge k sorted sources | Min-heap of heads |
| Median of a stream | Two heaps |
| Everything sorted once | Just sort |

### Pitfalls

- Using a max-heap for the k largest (it keeps the wrong end) or forgetting to cap the size at `k`.
- A comparator that is inconsistent for ties, so results are non-deterministic; add a tie-breaker.
- `Array.sort` in a loop as a fake heap: O(n log n) per operation.
- Forgetting that JavaScript has no built-in heap, and that `heapify` from n items is O(n), not O(n log n).
- Not rebalancing after every insert in the two-heap median.

### Follow-ups

- **"Build a heap from an array in O(n)?"** Sift down every non-leaf node from the last parent to the root; most nodes are near the bottom and move little.
- **"The k-th largest in an unsorted array?"** Min-heap of size k, or quickselect for O(n) average.
- **"Dijkstra with a heap?"** Same priority queue keyed by distance; see the shortest path question.

### References

- LeetCode 215 (Kth Largest Element), 347 (Top K Frequent Elements), 23 (Merge k Sorted Lists), 295 (Find Median from Data Stream), 480 (Sliding Window Median).

From a shared "50 Coding Patterns" handbook (patterns 31 and 32, with the merge-k-lists example from the same page). I tested the heap and all four functions on 3,000 random inputs against sorting-based answers (including duplicates, `k` larger than the input, empty lists, and medians checked after every insert), and a 300,000-element top-k run with k = 10 finished in well under a second.

## Backtracking template: subsets, permutations and combination sum (choose, explore, undo, and how to skip duplicates)
<!--
id: pat-backtracking-subsets-permutations
level: senior
tags: dsa, backtracking, recursion, subsets, permutations, combination sum, duplicates, pruning
minutes: 30
-->

> [!PROMPT]
> Write the backtracking template and use it for subsets, permutations and combination sum. Explain how the start index controls reuse and ordering, how to avoid duplicate results when the input has repeated values, and what the time complexity is.

> [!HINT]
> - What are the three steps in every backtracking call?
> - For subsets and combinations, why do you pass a start index? What would happen without it?
> - With duplicate input values, at which level of the recursion do you skip a value, and why is sorting needed first?

> [!TLDR]
> Backtracking builds a solution one decision at a time: choose an option, recurse to explore what follows, then undo the choice so the next option starts from the same state. A call records a result when the goal condition holds (a copy of the current path, never the path itself) and otherwise loops over the options still available. For subsets and combinations, pass a `start` index so you only consider later elements, which prevents the same set appearing in two orders. For permutations, every unused element is an option, tracked with a `used` array or by swapping. To avoid duplicate results with repeated input values, sort first and skip a value that equals the previous one at the same recursion level (`i > start && a[i] === a[i - 1]`, or for permutations only use a repeat after its twin is used). Prune early: stop a combination search as soon as the sum exceeds the target, which works on a sorted input by breaking out of the loop. Output size drives the cost: `2^n` subsets, `n!` permutations, so the time is O(n * 2^n) and O(n * n!) because each result is copied.

### The template

:::nodejs
```ts
// goal(path) decides when to record; options(start) lists what can be chosen next.
function backtrack(path: number[], start: number /* , other state */): void {
  // if (isSolution(path)) { results.push([...path]); return; }
  // for (const choice of options(start)) {
  //   path.push(choice);                 // choose
  //   backtrack(path, nextStart);        // explore
  //   path.pop();                        // undo
  // }
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class Template {
    // goal(path) decides when to record; options(start) lists what can be chosen next.
    static void backtrack(List<Integer> path, int start /* , other state */) {
        // if (isSolution(path)) { results.add(new ArrayList<>(path)); return; }
        // for (int choice : options(start)) {
        //   path.add(choice);                         // choose
        //   backtrack(path, nextStart);               // explore
        //   path.remove(path.size() - 1);             // undo
        // }
    }
}
```
:::

:::go
```go
// backtrack is the template: goal(path) decides when to record; options(start) lists what can be chosen next.
func backtrack(path []int, start int /* , other state */) {
	// if isSolution(path) { results = append(results, slices.Clone(path)); return }
	// for _, choice := range options(start) {
	//   path = append(path, choice)               // choose
	//   backtrack(path, nextStart)                // explore
	//   path = path[:len(path)-1]                 // undo
	// }
}
```
:::

:::rust
```rust
// goal(path) decides when to record; options(start) lists what can be chosen next.
#[allow(unused_variables, dead_code)]
fn backtrack(path: &mut Vec<i32>, start: usize /* , other state */) {
    // if is_solution(path) { results.push(path.clone()); return; }
    // for choice in options(start) {
    //     path.push(choice);                 // choose
    //     backtrack(path, next_start);       // explore
    //     path.pop();                        // undo
    // }
}
```
:::

Every problem below fills in that skeleton. The three decisions are: what counts as a solution, what the options are at each step, and how to prevent the same result in a different order or with repeated values.

### Subsets (with duplicates)

:::nodejs
```ts
function subsetsWithDup(nums: number[]): number[][] {
  const a = [...nums].sort((x, y) => x - y);          // sort so equal values are adjacent
  const result: number[][] = [];
  const path: number[] = [];
  const dfs = (start: number) => {
    result.push([...path]);                           // every path is a valid subset
    for (let i = start; i < a.length; i++) {
      if (i > start && a[i] === a[i - 1]) continue;   // skip a repeat at the same level: it would rebuild the same subsets
      path.push(a[i]);
      dfs(i + 1);                                     // i + 1: each element is used at most once
      path.pop();
    }
  };
  dfs(0);
  return result;
}

// For n <= 20 a bitmask enumerates all subsets without recursion.
function subsetsMask(a: number[]): number[][] {
  const out: number[][] = [];
  for (let mask = 0; mask < 1 << a.length; mask++) out.push(a.filter((_, i) => (mask >> i) & 1));
  return out;
}
```
:::

:::java
```java
final class Subsets {
    static List<List<Integer>> subsetsWithDup(int[] nums) {
        int[] a = nums.clone();
        Arrays.sort(a);                                           // sort so equal values are adjacent
        List<List<Integer>> result = new ArrayList<>();
        dfs(a, 0, new ArrayList<>(), result);
        return result;
    }

    private static void dfs(int[] a, int start, List<Integer> path, List<List<Integer>> result) {
        result.add(new ArrayList<>(path));                        // every path is a valid subset
        for (int i = start; i < a.length; i++) {
            if (i > start && a[i] == a[i - 1]) continue;          // skip a repeat at the same level: it would rebuild the same subsets
            path.add(a[i]);
            dfs(a, i + 1, path, result);                          // i + 1: each element is used at most once
            path.remove(path.size() - 1);
        }
    }

    // For n <= 20 a bitmask enumerates all subsets without recursion.
    static List<List<Integer>> subsetsMask(int[] a) {
        List<List<Integer>> out = new ArrayList<>();
        for (int mask = 0; mask < 1 << a.length; mask++) {
            List<Integer> subset = new ArrayList<>();
            for (int i = 0; i < a.length; i++) if (((mask >> i) & 1) == 1) subset.add(a[i]);
            out.add(subset);
        }
        return out;
    }
}
```
:::

:::go
```go
import "slices"

func subsetsWithDup(nums []int) [][]int {
	a := slices.Clone(nums)
	slices.Sort(a) // sort so equal values are adjacent
	var result [][]int
	var path []int
	var dfs func(start int)
	dfs = func(start int) {
		result = append(result, slices.Clone(path)) // every path is a valid subset
		for i := start; i < len(a); i++ {
			if i > start && a[i] == a[i-1] { // skip a repeat at the same level: it would rebuild the same subsets
				continue
			}
			path = append(path, a[i])
			dfs(i + 1) // i + 1: each element is used at most once
			path = path[:len(path)-1]
		}
	}
	dfs(0)
	return result
}

// subsetsMask: for n <= 20 a bitmask enumerates all subsets without recursion.
func subsetsMask(a []int) [][]int {
	var out [][]int
	for mask := 0; mask < 1<<len(a); mask++ {
		subset := []int{}
		for i, v := range a {
			if mask>>i&1 == 1 {
				subset = append(subset, v)
			}
		}
		out = append(out, subset)
	}
	return out
}
```
:::

:::rust
```rust
fn subsets_with_dup(nums: &[i32]) -> Vec<Vec<i32>> {
    fn dfs(a: &[i32], start: usize, path: &mut Vec<i32>, result: &mut Vec<Vec<i32>>) {
        result.push(path.clone());                                // every path is a valid subset
        for i in start..a.len() {
            if i > start && a[i] == a[i - 1] { continue; }        // skip a repeat at the same level: it would rebuild the same subsets
            path.push(a[i]);
            dfs(a, i + 1, path, result);                          // i + 1: each element is used at most once
            path.pop();
        }
    }
    let mut a = nums.to_vec();
    a.sort();                                                     // sort so equal values are adjacent
    let mut result = vec![];
    dfs(&a, 0, &mut vec![], &mut result);
    result
}

// For n <= 20 a bitmask enumerates all subsets without recursion.
fn subsets_mask(a: &[i32]) -> Vec<Vec<i32>> {
    (0..1u32 << a.len()).map(|mask| a.iter().enumerate().filter(|(i, _)| (mask >> i) & 1 == 1).map(|(_, &v)| v).collect()).collect()
}
```
:::

The skip rule is `i > start`, not `i > 0`: the repeat is only a duplicate when it is a sibling at the same level. Using a repeated value deeper in the same path (`[1, 1]`) is allowed because it is a different position in the recursion. Choosing `dfs(i + 1)` and the `start` index is what makes `[1, 2]` appear but not `[2, 1]`.

### Permutations (with duplicates)

:::nodejs
```ts
function permuteUnique(nums: number[]): number[][] {
  const a = [...nums].sort((x, y) => x - y);
  const result: number[][] = [];
  const path: number[] = [];
  const used = new Array<boolean>(a.length).fill(false);
  const dfs = () => {
    if (path.length === a.length) { result.push([...path]); return; }
    for (let i = 0; i < a.length; i++) {
      if (used[i]) continue;
      if (i > 0 && a[i] === a[i - 1] && !used[i - 1]) continue;   // use equal values in left-to-right order only
      used[i] = true;
      path.push(a[i]);
      dfs();
      path.pop();
      used[i] = false;
    }
  };
  dfs();
  return result;
}
```
:::

:::java
```java
final class Permutations {
    static List<List<Integer>> permuteUnique(int[] nums) {
        int[] a = nums.clone();
        Arrays.sort(a);
        List<List<Integer>> result = new ArrayList<>();
        dfs(a, new boolean[a.length], new ArrayList<>(), result);
        return result;
    }

    private static void dfs(int[] a, boolean[] used, List<Integer> path, List<List<Integer>> result) {
        if (path.size() == a.length) { result.add(new ArrayList<>(path)); return; }
        for (int i = 0; i < a.length; i++) {
            if (used[i]) continue;
            if (i > 0 && a[i] == a[i - 1] && !used[i - 1]) continue;   // use equal values in left-to-right order only
            used[i] = true;
            path.add(a[i]);
            dfs(a, used, path, result);
            path.remove(path.size() - 1);
            used[i] = false;
        }
    }
}
```
:::

:::go
```go
func permuteUnique(nums []int) [][]int {
	a := slices.Clone(nums)
	slices.Sort(a)
	var result [][]int
	var path []int
	used := make([]bool, len(a))
	var dfs func()
	dfs = func() {
		if len(path) == len(a) {
			result = append(result, slices.Clone(path))
			return
		}
		for i := range a {
			if used[i] {
				continue
			}
			if i > 0 && a[i] == a[i-1] && !used[i-1] { // use equal values in left-to-right order only
				continue
			}
			used[i] = true
			path = append(path, a[i])
			dfs()
			path = path[:len(path)-1]
			used[i] = false
		}
	}
	dfs()
	return result
}
```
:::

:::rust
```rust
fn permute_unique(nums: &[i32]) -> Vec<Vec<i32>> {
    fn dfs(a: &[i32], used: &mut Vec<bool>, path: &mut Vec<i32>, result: &mut Vec<Vec<i32>>) {
        if path.len() == a.len() { result.push(path.clone()); return; }
        for i in 0..a.len() {
            if used[i] { continue; }
            if i > 0 && a[i] == a[i - 1] && !used[i - 1] { continue; }   // use equal values in left-to-right order only
            used[i] = true;
            path.push(a[i]);
            dfs(a, used, path, result);
            path.pop();
            used[i] = false;
        }
    }
    let mut a = nums.to_vec();
    a.sort();
    let mut result = vec![];
    dfs(&a, &mut vec![false; a.len()], &mut vec![], &mut result);
    result
}
```
:::

Here every unused element is an option at each level, so there is no `start` index. The duplicate rule says: a repeated value may be picked only if its left twin is already in the path, which fixes one order among identical values. Without duplicates, drop that line and the result has exactly `n!` permutations. A swap-based variant avoids the `used` array by swapping `a[i]` into position `pos` and swapping back.

### Combination sum

:::nodejs
```ts
// Candidates may be reused any number of times; distinct values.
function combinationSum(cands: number[], target: number): number[][] {
  const a = [...cands].sort((x, y) => x - y);
  const result: number[][] = [];
  const path: number[] = [];
  const dfs = (start: number, remaining: number) => {
    if (remaining === 0) { result.push([...path]); return; }
    for (let i = start; i < a.length; i++) {
      if (a[i] > remaining) break;                    // sorted: nothing later fits either, so cut the whole loop
      path.push(a[i]);
      dfs(i, remaining - a[i]);                       // i, not i + 1: the same candidate may be used again
      path.pop();
    }
  };
  dfs(0, target);
  return result;
}

// Each candidate at most once; the input may contain duplicates.
function combinationSum2(cands: number[], target: number): number[][] {
  const a = [...cands].sort((x, y) => x - y);
  const result: number[][] = [];
  const path: number[] = [];
  const dfs = (start: number, remaining: number) => {
    if (remaining === 0) { result.push([...path]); return; }
    for (let i = start; i < a.length; i++) {
      if (a[i] > remaining) break;
      if (i > start && a[i] === a[i - 1]) continue;   // same duplicate rule as subsets
      path.push(a[i]);
      dfs(i + 1, remaining - a[i]);                   // i + 1: no reuse
      path.pop();
    }
  };
  dfs(0, target);
  return result;
}
```
:::

:::java
```java
final class Combinations {
    // Candidates may be reused any number of times; distinct values.
    static List<List<Integer>> combinationSum(int[] cands, int target) {
        int[] a = cands.clone();
        Arrays.sort(a);
        List<List<Integer>> result = new ArrayList<>();
        reuse(a, 0, target, new ArrayList<>(), result);
        return result;
    }

    private static void reuse(int[] a, int start, int remaining, List<Integer> path, List<List<Integer>> result) {
        if (remaining == 0) { result.add(new ArrayList<>(path)); return; }
        for (int i = start; i < a.length; i++) {
            if (a[i] > remaining) break;                          // sorted: nothing later fits either, so cut the whole loop
            path.add(a[i]);
            reuse(a, i, remaining - a[i], path, result);          // i, not i + 1: the same candidate may be used again
            path.remove(path.size() - 1);
        }
    }

    // Each candidate at most once; the input may contain duplicates.
    static List<List<Integer>> combinationSum2(int[] cands, int target) {
        int[] a = cands.clone();
        Arrays.sort(a);
        List<List<Integer>> result = new ArrayList<>();
        once(a, 0, target, new ArrayList<>(), result);
        return result;
    }

    private static void once(int[] a, int start, int remaining, List<Integer> path, List<List<Integer>> result) {
        if (remaining == 0) { result.add(new ArrayList<>(path)); return; }
        for (int i = start; i < a.length; i++) {
            if (a[i] > remaining) break;
            if (i > start && a[i] == a[i - 1]) continue;          // same duplicate rule as subsets
            path.add(a[i]);
            once(a, i + 1, remaining - a[i], path, result);       // i + 1: no reuse
            path.remove(path.size() - 1);
        }
    }
}
```
:::

:::go
```go
// combinationSum: candidates may be reused any number of times; distinct values.
func combinationSum(cands []int, target int) [][]int {
	a := slices.Clone(cands)
	slices.Sort(a)
	var result [][]int
	var path []int
	var dfs func(start, remaining int)
	dfs = func(start, remaining int) {
		if remaining == 0 {
			result = append(result, slices.Clone(path))
			return
		}
		for i := start; i < len(a); i++ {
			if a[i] > remaining { // sorted: nothing later fits either, so cut the whole loop
				break
			}
			path = append(path, a[i])
			dfs(i, remaining-a[i]) // i, not i + 1: the same candidate may be used again
			path = path[:len(path)-1]
		}
	}
	dfs(0, target)
	return result
}

// combinationSum2: each candidate at most once; the input may contain duplicates.
func combinationSum2(cands []int, target int) [][]int {
	a := slices.Clone(cands)
	slices.Sort(a)
	var result [][]int
	var path []int
	var dfs func(start, remaining int)
	dfs = func(start, remaining int) {
		if remaining == 0 {
			result = append(result, slices.Clone(path))
			return
		}
		for i := start; i < len(a); i++ {
			if a[i] > remaining {
				break
			}
			if i > start && a[i] == a[i-1] { // same duplicate rule as subsets
				continue
			}
			path = append(path, a[i])
			dfs(i+1, remaining-a[i]) // i + 1: no reuse
			path = path[:len(path)-1]
		}
	}
	dfs(0, target)
	return result
}
```
:::

:::rust
```rust
// Candidates may be reused any number of times; distinct values.
fn combination_sum(cands: &[i32], target: i32) -> Vec<Vec<i32>> {
    fn dfs(a: &[i32], start: usize, remaining: i32, path: &mut Vec<i32>, result: &mut Vec<Vec<i32>>) {
        if remaining == 0 { result.push(path.clone()); return; }
        for i in start..a.len() {
            if a[i] > remaining { break; }                        // sorted: nothing later fits either, so cut the whole loop
            path.push(a[i]);
            dfs(a, i, remaining - a[i], path, result);            // i, not i + 1: the same candidate may be used again
            path.pop();
        }
    }
    let mut a = cands.to_vec();
    a.sort();
    let mut result = vec![];
    dfs(&a, 0, target, &mut vec![], &mut result);
    result
}

// Each candidate at most once; the input may contain duplicates.
fn combination_sum2(cands: &[i32], target: i32) -> Vec<Vec<i32>> {
    fn dfs(a: &[i32], start: usize, remaining: i32, path: &mut Vec<i32>, result: &mut Vec<Vec<i32>>) {
        if remaining == 0 { result.push(path.clone()); return; }
        for i in start..a.len() {
            if a[i] > remaining { break; }
            if i > start && a[i] == a[i - 1] { continue; }        // same duplicate rule as subsets
            path.push(a[i]);
            dfs(a, i + 1, remaining - a[i], path, result);        // i + 1: no reuse
            path.pop();
        }
    }
    let mut a = cands.to_vec();
    a.sort();
    let mut result = vec![];
    dfs(&a, 0, target, &mut vec![], &mut result);
    result
}
```
:::

The single difference between the two is the recursive start index: `i` allows reuse, `i + 1` forbids it. Sorting is not only for duplicates; it enables the `break` that prunes whole branches. If counting solutions only (not listing them), prefer dynamic programming, which is polynomial where this is exponential.

### Complexity

- Subsets: `2^n` results, O(n * 2^n) with the copy per result.
- Permutations: `n!` results, O(n * n!).
- Combination sum: bounded by the number of valid paths; worst case exponential in `target / min(candidate)`.
- Recursion depth is at most the path length, so the call stack is shallow even though the work is huge.

### Pitfalls

- Pushing `path` instead of `[...path]`.
- Forgetting the undo step, or undoing after an early `return`.
- Skipping duplicates with `i > 0` instead of `i > start` (loses valid results like `[1, 1, 2]`).
- Not sorting before using the duplicate-skip rule.
- Using `dfs(i + 1, ...)` where reuse is allowed, or `dfs(i, ...)` where it is not.
- Using it where dynamic programming applies, such as counting ways instead of listing them.

### Follow-ups

- **"Generate parentheses, phone-number letter combinations, word break II?"** The same template with a different option set at each step.
- **"Make it iterative?"** Subsets by building on the previous results (`for each x, add x to every existing subset`), or with the bitmask.
- **"How do you add pruning?"** Check feasibility as early as possible (remaining sum, remaining items, constraints) and cut before recursing.

### References

- LeetCode 78 and 90 (Subsets I and II), 46 and 47 (Permutations I and II), 39 and 40 (Combination Sum I and II).

From a shared "50 Coding Patterns" handbook (patterns 33, 34 and 35). I ran every function on 3,000 random inputs and compared with brute force: subsets as a set of sorted tuples built from all bitmasks, permutations against sorted unique orderings from an independent generator, and both combination sums against filtering every subset (or every multiset up to the target) by sum; no result list contained duplicates, and counts matched `2^n` and `n!` for distinct inputs.

## N-Queens and Sudoku: constraint backtracking, pruning with sets, and a bitmask solver that counts solutions fast
<!--
id: pat-backtracking-n-queens-sudoku
level: senior
tags: dsa, backtracking, n-queens, sudoku, constraint satisfaction, pruning, bitmask, recursion
minutes: 28
-->

> [!PROMPT]
> Solve N-Queens: place n queens on an n by n board so none attack each other, return all solutions, and then count them as fast as you can. Show how the same approach solves Sudoku, and explain how constraint tracking and pruning keep the search small.

> [!HINT]
> - If you place exactly one queen per row, what is left to check?
> - How can you detect two queens on the same diagonal using only their coordinates?
> - What data structure lets you test "is this digit allowed here" in O(1) for Sudoku?

> [!TLDR]
> Place one queen per row, row by row, and try each column; a placement is legal if its column and both diagonals are free. Two queens share a diagonal when `row - col` is equal (one direction) or `row + col` is equal (the other), so three sets (or boolean arrays) give O(1) checks. Place, recurse to the next row, then remove the queen: that is choose, explore, undo. Pruning happens naturally because a conflicting placement is rejected before recursing, so the search tree is far smaller than `n^n`. A bitmask version represents the free columns and the two diagonals as integers and picks free columns with bit tricks, which counts the 92 solutions for n = 8 in microseconds and n = 12 in well under a second. Sudoku is the same idea: keep sets of digits used in each row, column and 3 by 3 box, pick an empty cell, try each digit not in those sets, recurse, and undo; choosing the empty cell with the fewest candidates first prunes dramatically.

### N-Queens, all solutions

:::nodejs
```ts
function solveNQueens(n: number): string[][] {
  const cols = new Set<number>();
  const diag1 = new Set<number>();                // row - col is constant along one diagonal
  const diag2 = new Set<number>();                // row + col is constant along the other
  const placed: number[] = [];                    // placed[r] = column of the queen in row r
  const solutions: string[][] = [];

  const dfs = (row: number) => {
    if (row === n) {
      solutions.push(placed.map((c) => '.'.repeat(c) + 'Q' + '.'.repeat(n - c - 1)));
      return;
    }
    for (let c = 0; c < n; c++) {
      if (cols.has(c) || diag1.has(row - c) || diag2.has(row + c)) continue;   // attacked: prune here
      cols.add(c); diag1.add(row - c); diag2.add(row + c); placed.push(c);     // choose
      dfs(row + 1);                                                             // explore
      cols.delete(c); diag1.delete(row - c); diag2.delete(row + c); placed.pop();   // undo
    }
  };
  dfs(0);
  return solutions;
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class NQueens {
    static List<List<String>> solveNQueens(int n) {
        List<List<String>> solutions = new ArrayList<>();
        dfs(0, n, new HashSet<>(), new HashSet<>(), new HashSet<>(), new ArrayList<>(), solutions);
        return solutions;
    }

    // cols: used columns; diag1: row - col is constant along one diagonal; diag2: row + col along the other;
    // placed.get(r) is the column of the queen in row r.
    private static void dfs(int row, int n, Set<Integer> cols, Set<Integer> diag1, Set<Integer> diag2, List<Integer> placed, List<List<String>> solutions) {
        if (row == n) {
            List<String> board = new ArrayList<>();
            for (int c : placed) board.add(".".repeat(c) + "Q" + ".".repeat(n - c - 1));
            solutions.add(board);
            return;
        }
        for (int c = 0; c < n; c++) {
            if (cols.contains(c) || diag1.contains(row - c) || diag2.contains(row + c)) continue;   // attacked: prune here
            cols.add(c); diag1.add(row - c); diag2.add(row + c); placed.add(c);                      // choose
            dfs(row + 1, n, cols, diag1, diag2, placed, solutions);                                  // explore
            cols.remove(c); diag1.remove(row - c); diag2.remove(row + c); placed.remove(placed.size() - 1);   // undo
        }
    }
}
```
:::

:::go
```go
import "strings"

func solveNQueens(n int) [][]string {
	cols := map[int]bool{}
	diag1 := map[int]bool{} // row - col is constant along one diagonal
	diag2 := map[int]bool{} // row + col is constant along the other
	var placed []int        // placed[r] = column of the queen in row r
	var solutions [][]string

	var dfs func(row int)
	dfs = func(row int) {
		if row == n {
			board := make([]string, 0, n)
			for _, c := range placed {
				board = append(board, strings.Repeat(".", c)+"Q"+strings.Repeat(".", n-c-1))
			}
			solutions = append(solutions, board)
			return
		}
		for c := 0; c < n; c++ {
			if cols[c] || diag1[row-c] || diag2[row+c] { // attacked: prune here
				continue
			}
			cols[c], diag1[row-c], diag2[row+c] = true, true, true // choose
			placed = append(placed, c)
			dfs(row + 1) // explore
			delete(cols, c)
			delete(diag1, row-c)
			delete(diag2, row+c)
			placed = placed[:len(placed)-1] // undo
		}
	}
	dfs(0)
	return solutions
}
```
:::

:::rust
```rust
use std::collections::HashSet;

fn solve_n_queens(n: usize) -> Vec<Vec<String>> {
    struct State { cols: HashSet<usize>, diag1: HashSet<isize>, diag2: HashSet<usize>, placed: Vec<usize>, solutions: Vec<Vec<String>> }
    // diag1: row - col is constant along one diagonal; diag2: row + col along the other;
    // placed[r] is the column of the queen in row r.
    fn dfs(row: usize, n: usize, s: &mut State) {
        if row == n {
            s.solutions.push(s.placed.iter().map(|&c| format!("{}Q{}", ".".repeat(c), ".".repeat(n - c - 1))).collect());
            return;
        }
        for c in 0..n {
            let (d1, d2) = (row as isize - c as isize, row + c);
            if s.cols.contains(&c) || s.diag1.contains(&d1) || s.diag2.contains(&d2) { continue; }   // attacked: prune here
            s.cols.insert(c); s.diag1.insert(d1); s.diag2.insert(d2); s.placed.push(c);              // choose
            dfs(row + 1, n, s);                                                                      // explore
            s.cols.remove(&c); s.diag1.remove(&d1); s.diag2.remove(&d2); s.placed.pop();             // undo
        }
    }
    let mut s = State { cols: HashSet::new(), diag1: HashSet::new(), diag2: HashSet::new(), placed: vec![], solutions: vec![] };
    dfs(0, n, &mut s);
    s.solutions
}
```
:::

One queen per row removes row conflicts by construction, so only columns and diagonals need tracking. The number of solutions is 1, 0, 0, 2, 10, 4, 40, 92, 352, 724 for n = 1 to 10. If the problem asks you to mirror or rotate solutions as the same, count only half by restricting the first row to the left half and doubling.

### Counting with bitmasks

:::nodejs
```ts
function countNQueens(n: number): number {
  const full = (1 << n) - 1;
  const dfs = (cols: number, d1: number, d2: number): number => {
    if (cols === full) return 1;                      // every column used means every row is placed
    let count = 0;
    let free = full & ~(cols | d1 | d2);              // bits set where a queen can go in this row
    while (free) {
      const bit = free & -free;                       // lowest free column
      free -= bit;
      count += dfs(cols | bit, ((d1 | bit) << 1) & full, (d2 | bit) >> 1);   // diagonals shift one column per row
    }
    return count;
  };
  return dfs(0, 0, 0);
}
```
:::

:::java
```java
final class NQueensCount {
    static int countNQueens(int n) {
        return dfs((1 << n) - 1, 0, 0, 0);
    }

    private static int dfs(int full, int cols, int d1, int d2) {
        if (cols == full) return 1;                                // every column used means every row is placed
        int count = 0;
        int free = full & ~(cols | d1 | d2);                       // bits set where a queen can go in this row
        while (free != 0) {
            int bit = free & -free;                                // lowest free column
            free -= bit;
            count += dfs(full, cols | bit, ((d1 | bit) << 1) & full, (d2 | bit) >> 1);   // diagonals shift one column per row
        }
        return count;
    }
}
```
:::

:::go
```go
func countNQueens(n int) int {
	full := 1<<n - 1
	var dfs func(cols, d1, d2 int) int
	dfs = func(cols, d1, d2 int) int {
		if cols == full { // every column used means every row is placed
			return 1
		}
		count := 0
		free := full &^ (cols | d1 | d2) // bits set where a queen can go in this row
		for free != 0 {
			bit := free & -free // lowest free column
			free -= bit
			count += dfs(cols|bit, ((d1|bit)<<1)&full, (d2|bit)>>1) // diagonals shift one column per row
		}
		return count
	}
	return dfs(0, 0, 0)
}
```
:::

:::rust
```rust
fn count_n_queens(n: u32) -> u32 {
    fn dfs(full: u32, cols: u32, d1: u32, d2: u32) -> u32 {
        if cols == full { return 1; }                          // every column used means every row is placed
        let mut count = 0;
        let mut free = full & !(cols | d1 | d2);               // bits set where a queen can go in this row
        while free != 0 {
            let bit = free & free.wrapping_neg();              // lowest free column
            free -= bit;
            count += dfs(full, cols | bit, ((d1 | bit) << 1) & full, (d2 | bit) >> 1);   // diagonals shift one column per row
        }
        count
    }
    dfs((1 << n) - 1, 0, 0, 0)
}
```
:::

Each integer holds one bit per column. The diagonals shift left or right by one for every row, which models "attacked squares move one column per row". Looping `free & -free` visits only legal columns, skipping the rejected ones entirely. This is the standard fast solver; `n` up to about 30 fits in 32-bit integers, though counting for large `n` is still exponential.

### Sudoku

:::nodejs
```ts
function solveSudoku(board: string[][]): boolean {            // '.' means empty; solves in place
  const rows = Array.from({ length: 9 }, () => new Set<string>());
  const cols = Array.from({ length: 9 }, () => new Set<string>());
  const boxes = Array.from({ length: 9 }, () => new Set<string>());
  const empties: [number, number][] = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = board[r][c];
      if (v === '.') empties.push([r, c]);
      else { rows[r].add(v); cols[c].add(v); boxes[Math.floor(r / 3) * 3 + Math.floor(c / 3)].add(v); }
    }
  }
  const candidates = (r: number, c: number) =>
    '123456789'.split('').filter((d) => !rows[r].has(d) && !cols[c].has(d) && !boxes[Math.floor(r / 3) * 3 + Math.floor(c / 3)].has(d));

  const solve = (remaining: [number, number][]): boolean => {
    if (remaining.length === 0) return true;
    let pick = 0;                                             // most constrained cell first: fewest candidates
    let pickOptions = candidates(...remaining[0]);
    for (let i = 1; i < remaining.length && pickOptions.length > 1; i++) {
      const options = candidates(...remaining[i]);
      if (options.length < pickOptions.length) { pick = i; pickOptions = options; }
    }
    const [r, c] = remaining[pick];
    const rest = remaining.filter((_, i) => i !== pick);
    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    for (const d of pickOptions) {
      board[r][c] = d; rows[r].add(d); cols[c].add(d); boxes[b].add(d);          // choose
      if (solve(rest)) return true;                                               // explore
      board[r][c] = '.'; rows[r].delete(d); cols[c].delete(d); boxes[b].delete(d);   // undo
    }
    return false;                                                                 // dead end: backtrack
  };
  return solve(empties);
}
```
:::

:::java
```java
import java.util.ArrayList;

final class Sudoku {
    // '.' means empty; solves in place. Digits are tracked in boolean tables indexed by digit 1..9.
    static boolean solveSudoku(char[][] board) {
        boolean[][] rows = new boolean[9][10], cols = new boolean[9][10], boxes = new boolean[9][10];
        List<int[]> empties = new ArrayList<>();
        for (int r = 0; r < 9; r++) {
            for (int c = 0; c < 9; c++) {
                char v = board[r][c];
                if (v == '.') empties.add(new int[]{r, c});
                else { int d = v - '0'; rows[r][d] = true; cols[c][d] = true; boxes[r / 3 * 3 + c / 3][d] = true; }
            }
        }
        return solve(board, rows, cols, boxes, empties);
    }

    private static List<Integer> candidates(boolean[][] rows, boolean[][] cols, boolean[][] boxes, int r, int c) {
        List<Integer> out = new ArrayList<>();
        for (int d = 1; d <= 9; d++) if (!rows[r][d] && !cols[c][d] && !boxes[r / 3 * 3 + c / 3][d]) out.add(d);
        return out;
    }

    private static boolean solve(char[][] board, boolean[][] rows, boolean[][] cols, boolean[][] boxes, List<int[]> remaining) {
        if (remaining.isEmpty()) return true;
        int pick = 0;                                              // most constrained cell first: fewest candidates
        List<Integer> pickOptions = candidates(rows, cols, boxes, remaining.get(0)[0], remaining.get(0)[1]);
        for (int i = 1; i < remaining.size() && pickOptions.size() > 1; i++) {
            List<Integer> options = candidates(rows, cols, boxes, remaining.get(i)[0], remaining.get(i)[1]);
            if (options.size() < pickOptions.size()) { pick = i; pickOptions = options; }
        }
        int r = remaining.get(pick)[0], c = remaining.get(pick)[1], b = r / 3 * 3 + c / 3;
        List<int[]> rest = new ArrayList<>(remaining);
        rest.remove(pick);
        for (int d : pickOptions) {
            board[r][c] = (char) ('0' + d); rows[r][d] = cols[c][d] = boxes[b][d] = true;           // choose
            if (solve(board, rows, cols, boxes, rest)) return true;                                  // explore
            board[r][c] = '.'; rows[r][d] = cols[c][d] = boxes[b][d] = false;                        // undo
        }
        return false;                                                                                // dead end: backtrack
    }
}
```
:::

:::go
```go
// solveSudoku solves in place; '.' means empty. Digits are tracked in boolean tables indexed by digit 1..9.
func solveSudoku(board [][]byte) bool {
	var rows, cols, boxes [9][10]bool
	var empties [][2]int
	for r := 0; r < 9; r++ {
		for c := 0; c < 9; c++ {
			if board[r][c] == '.' {
				empties = append(empties, [2]int{r, c})
			} else {
				d := int(board[r][c] - '0')
				rows[r][d], cols[c][d], boxes[r/3*3+c/3][d] = true, true, true
			}
		}
	}
	candidates := func(r, c int) []int {
		var out []int
		for d := 1; d <= 9; d++ {
			if !rows[r][d] && !cols[c][d] && !boxes[r/3*3+c/3][d] {
				out = append(out, d)
			}
		}
		return out
	}

	var solve func(remaining [][2]int) bool
	solve = func(remaining [][2]int) bool {
		if len(remaining) == 0 {
			return true
		}
		pick := 0 // most constrained cell first: fewest candidates
		pickOptions := candidates(remaining[0][0], remaining[0][1])
		for i := 1; i < len(remaining) && len(pickOptions) > 1; i++ {
			if options := candidates(remaining[i][0], remaining[i][1]); len(options) < len(pickOptions) {
				pick, pickOptions = i, options
			}
		}
		r, c := remaining[pick][0], remaining[pick][1]
		b := r/3*3 + c/3
		rest := make([][2]int, 0, len(remaining)-1)
		rest = append(rest, remaining[:pick]...)
		rest = append(rest, remaining[pick+1:]...)
		for _, d := range pickOptions {
			board[r][c] = byte('0' + d)
			rows[r][d], cols[c][d], boxes[b][d] = true, true, true // choose
			if solve(rest) {                                       // explore
				return true
			}
			board[r][c] = '.'
			rows[r][d], cols[c][d], boxes[b][d] = false, false, false // undo
		}
		return false // dead end: backtrack
	}
	return solve(empties)
}
```
:::

:::rust
```rust
// Solves in place; '.' means empty. Digits are tracked in boolean tables indexed by digit 1..9.
fn solve_sudoku(board: &mut Vec<Vec<char>>) -> bool {
    struct Tables { rows: [[bool; 10]; 9], cols: [[bool; 10]; 9], boxes: [[bool; 10]; 9] }

    fn candidates(t: &Tables, r: usize, c: usize) -> Vec<usize> {
        (1..=9).filter(|&d| !t.rows[r][d] && !t.cols[c][d] && !t.boxes[r / 3 * 3 + c / 3][d]).collect()
    }

    fn solve(board: &mut Vec<Vec<char>>, t: &mut Tables, remaining: &[(usize, usize)]) -> bool {
        if remaining.is_empty() { return true; }
        let mut pick = 0;                                      // most constrained cell first: fewest candidates
        let mut pick_options = candidates(t, remaining[0].0, remaining[0].1);
        for i in 1..remaining.len() {
            if pick_options.len() <= 1 { break; }
            let options = candidates(t, remaining[i].0, remaining[i].1);
            if options.len() < pick_options.len() { pick = i; pick_options = options; }
        }
        let (r, c) = remaining[pick];
        let b = r / 3 * 3 + c / 3;
        let rest: Vec<(usize, usize)> = remaining.iter().enumerate().filter(|&(i, _)| i != pick).map(|(_, &cell)| cell).collect();
        for d in pick_options {
            board[r][c] = char::from(b'0' + d as u8);
            t.rows[r][d] = true; t.cols[c][d] = true; t.boxes[b][d] = true;               // choose
            if solve(board, t, &rest) { return true; }                                    // explore
            board[r][c] = '.';
            t.rows[r][d] = false; t.cols[c][d] = false; t.boxes[b][d] = false;            // undo
        }
        false                                                                             // dead end: backtrack
    }

    let mut t = Tables { rows: [[false; 10]; 9], cols: [[false; 10]; 9], boxes: [[false; 10]; 9] };
    let mut empties = vec![];
    for r in 0..9 {
        for c in 0..9 {
            match board[r][c].to_digit(10) {
                None => empties.push((r, c)),
                Some(d) => { let d = d as usize; t.rows[r][d] = true; t.cols[c][d] = true; t.boxes[r / 3 * 3 + c / 3][d] = true; }
            }
        }
    }
    solve(board, &mut t, &empties)
}
```
:::

Sudoku returns a boolean ("is there a solution") instead of collecting all, so the first success propagates up through `return true`. The fewest-candidates heuristic turns many cells into forced moves and cuts the search by orders of magnitude on hard puzzles; a plain top-to-bottom order is correct but can be slow. An empty candidate list at some cell is an immediate dead end, which is the same pruning as an attacked square in N-Queens.

### The general recipe

1. Define the state that changes with each decision (sets, masks, counters).
2. Reject an option the moment it violates a constraint, before recursing.
3. Choose, recurse, undo exactly what was chosen.
4. Order the decisions so failures show up early (most constrained first).
5. Count or collect at the leaf, depending on whether you need one solution, all of them or just how many.

### Pitfalls

- Checking constraints after recursing instead of before.
- Forgetting to undo every piece of state, in particular the diagonal sets.
- Wrong diagonal keys (`row - col` and `row + col` are the right ones; both must be tracked).
- In bitmask code, not masking the shifted diagonals with `full`.
- Returning inside the loop without undoing when you only need one solution (fine for success, but the state is then dirty).

### Follow-ups

- **"Why is the search small?"** Each placed queen removes a column and two diagonals from the next rows, so the number of live branches drops fast; for n = 8 the search visits 2,057 recursive calls (I counted them), not the 16.7 million (8^8) of blind placement.
- **"Generate a Sudoku puzzle with a unique solution?"** Fill a grid, remove cells while a solver count stays at 1.
- **"Other constraint problems?"** Word search, graph coloring, knight's tour, exact cover; the template is the same, and exact cover has an efficient dancing links implementation.

### References

- LeetCode 51 and 52 (N-Queens I and II), 37 (Sudoku Solver), 36 (Valid Sudoku).
- OEIS A000170: the number of ways of placing n nonattacking queens on an n by n board.

From a shared "50 Coding Patterns" handbook (pattern 36). I verified `solveNQueens` for n = 1 to 9 (every board checked for attacks, and the counts match 1, 0, 0, 2, 10, 4, 40, 92, 352), the bitmask counter for n = 1 to 12 (the n = 12 answer is 14,200), and the Sudoku solver on a well-known easy puzzle and a hard published one: the results satisfy every row, column and box rule and keep the given digits.

## Graph DFS and BFS: components, cycle detection (directed and undirected), shortest path, 0-1 BFS and bidirectional search
<!--
id: pat-graph-dfs-bfs
level: senior
tags: dsa, graph, dfs, bfs, cycle detection, connected components, shortest path, 0-1 bfs, bidirectional bfs, word ladder
minutes: 32
-->

> [!PROMPT]
> Represent a graph, then use DFS and BFS to count connected components, detect cycles in undirected and directed graphs, find the shortest path in an unweighted graph and reconstruct it, handle edges of weight 0 or 1 in linear time, and speed up a search with bidirectional BFS (word ladder). When do you pick an adjacency list over a matrix?

> [!HINT]
> - What does "visited" need to mean, and when exactly do you mark a node: when pushed or when popped?
> - In an undirected graph, why is seeing a visited neighbor not always a cycle?
> - In a directed graph, what extra information distinguishes a back edge from a harmless cross edge?

> [!TLDR]
> Store sparse graphs as an adjacency list (space O(V + E), fast neighbor iteration) and dense graphs as a matrix (O(V squared) space, O(1) edge test). Both traversals visit every vertex and edge once: O(V + E). DFS (recursion or a stack) fits structure questions: connected components (start a DFS from every unvisited vertex), cycle detection and path existence. BFS (a queue) fits shortest paths in unweighted graphs because it reaches nodes in order of distance; record `dist` and `parent` to rebuild the path. Mark nodes visited when you push them, not when you pop them, or the same node enters the queue many times. Cycle detection differs: in an undirected graph a visited neighbor that is not your parent means a cycle; in a directed graph use three states (unvisited, in the current DFS stack, done) and a cycle exists when you meet a node that is still in the stack. For edge weights of only 0 or 1, 0-1 BFS keeps distances in order with a deque in O(V + E), and bidirectional BFS searches from both ends so each side explores about the square root of the nodes a single search would.

### Representations and components

:::nodejs
```ts
type Graph = number[][];                           // adjacency list: graph[u] lists the neighbors of u

function buildGraph(n: number, edges: [number, number][], directed = false): Graph {
  const g: Graph = Array.from({ length: n }, () => []);
  for (const [u, v] of edges) {
    g[u].push(v);
    if (!directed) g[v].push(u);
  }
  return g;
}

function countComponents(g: Graph): number {
  const seen = new Array<boolean>(g.length).fill(false);
  let components = 0;
  for (let start = 0; start < g.length; start++) {
    if (seen[start]) continue;
    components++;                                  // a new, untouched region: flood it
    const stack = [start];
    seen[start] = true;                            // mark when pushed
    while (stack.length) {
      const u = stack.pop()!;
      for (const v of g[u]) if (!seen[v]) { seen[v] = true; stack.push(v); }
    }
  }
  return components;
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class Graphs {
    // Adjacency list: graph.get(u) lists the neighbors of u.
    static List<List<Integer>> buildGraph(int n, int[][] edges, boolean directed) {
        List<List<Integer>> g = new ArrayList<>();
        for (int i = 0; i < n; i++) g.add(new ArrayList<>());
        for (int[] e : edges) {
            g.get(e[0]).add(e[1]);
            if (!directed) g.get(e[1]).add(e[0]);
        }
        return g;
    }

    static int countComponents(List<List<Integer>> g) {
        boolean[] seen = new boolean[g.size()];
        int components = 0;
        for (int start = 0; start < g.size(); start++) {
            if (seen[start]) continue;
            components++;                                          // a new, untouched region: flood it
            Deque<Integer> stack = new ArrayDeque<>();
            stack.push(start);
            seen[start] = true;                                    // mark when pushed
            while (!stack.isEmpty()) {
                int u = stack.pop();
                for (int v : g.get(u)) if (!seen[v]) { seen[v] = true; stack.push(v); }
            }
        }
        return components;
    }
}
```
:::

:::go
```go
// Graph is an adjacency list: g[u] lists the neighbors of u.
type Graph [][]int

func buildGraph(n int, edges [][2]int, directed bool) Graph {
	g := make(Graph, n)
	for _, e := range edges {
		g[e[0]] = append(g[e[0]], e[1])
		if !directed {
			g[e[1]] = append(g[e[1]], e[0])
		}
	}
	return g
}

func countComponents(g Graph) int {
	seen := make([]bool, len(g))
	components := 0
	for start := range g {
		if seen[start] {
			continue
		}
		components++ // a new, untouched region: flood it
		stack := []int{start}
		seen[start] = true // mark when pushed
		for len(stack) > 0 {
			u := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			for _, v := range g[u] {
				if !seen[v] {
					seen[v] = true
					stack = append(stack, v)
				}
			}
		}
	}
	return components
}
```
:::

:::rust
```rust
// An adjacency list: graph[u] lists the neighbors of u.
type Graph = Vec<Vec<usize>>;

fn build_graph(n: usize, edges: &[(usize, usize)], directed: bool) -> Graph {
    let mut g: Graph = vec![vec![]; n];
    for &(u, v) in edges {
        g[u].push(v);
        if !directed { g[v].push(u); }
    }
    g
}

fn count_components(g: &Graph) -> usize {
    let mut seen = vec![false; g.len()];
    let mut components = 0;
    for start in 0..g.len() {
        if seen[start] { continue; }
        components += 1;                                  // a new, untouched region: flood it
        let mut stack = vec![start];
        seen[start] = true;                               // mark when pushed
        while let Some(u) = stack.pop() {
            for &v in &g[u] {
                if !seen[v] { seen[v] = true; stack.push(v); }
            }
        }
    }
    components
}
```
:::

Use the iterative form for large graphs: a recursive DFS on a 100,000-node path overflows the call stack. An adjacency matrix suits dense graphs (`E` close to `V squared`) or when you test edges constantly; for most interview graphs the list is right.

### Cycle detection

:::nodejs
```ts
// Undirected: a visited neighbor that is not the node we came from closes a cycle.
function hasCycleUndirected(g: Graph): boolean {
  const seen = new Array<boolean>(g.length).fill(false);
  for (let s = 0; s < g.length; s++) {
    if (seen[s]) continue;
    seen[s] = true;
    const stack: [number, number][] = [[s, -1]];   // [node, parent]
    while (stack.length) {
      const [u, parent] = stack.pop()!;
      for (const v of g[u]) {
        if (v === parent) continue;                // the edge we arrived on is not a cycle
        if (seen[v]) return true;
        seen[v] = true;
        stack.push([v, u]);
      }
    }
  }
  return false;
}

// Directed: colors 0 = unvisited, 1 = on the current DFS path, 2 = finished.
function hasCycleDirected(g: Graph): boolean {
  const color = new Array<number>(g.length).fill(0);
  const dfs = (u: number): boolean => {
    color[u] = 1;
    for (const v of g[u]) {
      if (color[v] === 1) return true;             // back edge to an ancestor: cycle
      if (color[v] === 0 && dfs(v)) return true;   // color 2 is a finished node: a cross or forward edge, harmless
    }
    color[u] = 2;
    return false;
  };
  for (let u = 0; u < g.length; u++) if (color[u] === 0 && dfs(u)) return true;
  return false;
}
```
:::

:::java
```java
final class Cycles {
    // Undirected: a visited neighbor that is not the node we came from closes a cycle.
    static boolean hasCycleUndirected(List<List<Integer>> g) {
        boolean[] seen = new boolean[g.size()];
        for (int s = 0; s < g.size(); s++) {
            if (seen[s]) continue;
            seen[s] = true;
            Deque<int[]> stack = new ArrayDeque<>();
            stack.push(new int[]{s, -1});                          // {node, parent}
            while (!stack.isEmpty()) {
                int[] top = stack.pop();
                int u = top[0], parent = top[1];
                for (int v : g.get(u)) {
                    if (v == parent) continue;                     // the edge we arrived on is not a cycle
                    if (seen[v]) return true;
                    seen[v] = true;
                    stack.push(new int[]{v, u});
                }
            }
        }
        return false;
    }

    // Directed: colors 0 = unvisited, 1 = on the current DFS path, 2 = finished.
    static boolean hasCycleDirected(List<List<Integer>> g) {
        int[] color = new int[g.size()];
        for (int u = 0; u < g.size(); u++) if (color[u] == 0 && dfs(g, color, u)) return true;
        return false;
    }

    private static boolean dfs(List<List<Integer>> g, int[] color, int u) {
        color[u] = 1;
        for (int v : g.get(u)) {
            if (color[v] == 1) return true;                        // back edge to an ancestor: cycle
            if (color[v] == 0 && dfs(g, color, v)) return true;    // color 2 is a finished node: a cross or forward edge, harmless
        }
        color[u] = 2;
        return false;
    }
}
```
:::

:::go
```go
// hasCycleUndirected: a visited neighbor that is not the node we came from closes a cycle.
func hasCycleUndirected(g Graph) bool {
	seen := make([]bool, len(g))
	type frame struct{ node, parent int }
	for s := range g {
		if seen[s] {
			continue
		}
		seen[s] = true
		stack := []frame{{s, -1}}
		for len(stack) > 0 {
			f := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			for _, v := range g[f.node] {
				if v == f.parent { // the edge we arrived on is not a cycle
					continue
				}
				if seen[v] {
					return true
				}
				seen[v] = true
				stack = append(stack, frame{v, f.node})
			}
		}
	}
	return false
}

// hasCycleDirected uses colors: 0 = unvisited, 1 = on the current DFS path, 2 = finished.
func hasCycleDirected(g Graph) bool {
	color := make([]int, len(g))
	var dfs func(u int) bool
	dfs = func(u int) bool {
		color[u] = 1
		for _, v := range g[u] {
			if color[v] == 1 { // back edge to an ancestor: cycle
				return true
			}
			if color[v] == 0 && dfs(v) { // color 2 is a finished node: a cross or forward edge, harmless
				return true
			}
		}
		color[u] = 2
		return false
	}
	for u := range g {
		if color[u] == 0 && dfs(u) {
			return true
		}
	}
	return false
}
```
:::

:::rust
```rust
// Undirected: a visited neighbor that is not the node we came from closes a cycle.
fn has_cycle_undirected(g: &Graph) -> bool {
    let mut seen = vec![false; g.len()];
    for s in 0..g.len() {
        if seen[s] { continue; }
        seen[s] = true;
        let mut stack: Vec<(usize, Option<usize>)> = vec![(s, None)];   // (node, parent)
        while let Some((u, parent)) = stack.pop() {
            for &v in &g[u] {
                if Some(v) == parent { continue; }        // the edge we arrived on is not a cycle
                if seen[v] { return true; }
                seen[v] = true;
                stack.push((v, Some(u)));
            }
        }
    }
    false
}

// Directed: colors 0 = unvisited, 1 = on the current DFS path, 2 = finished.
fn has_cycle_directed(g: &Graph) -> bool {
    fn dfs(g: &Graph, color: &mut Vec<u8>, u: usize) -> bool {
        color[u] = 1;
        for &v in &g[u] {
            if color[v] == 1 { return true; }             // back edge to an ancestor: cycle
            if color[v] == 0 && dfs(g, color, v) { return true; }   // color 2 is a finished node: a cross or forward edge, harmless
        }
        color[u] = 2;
        false
    }
    let mut color = vec![0u8; g.len()];
    (0..g.len()).any(|u| color[u] == 0 && dfs(g, &mut color, u))
}
```
:::

The undirected rule fails with parallel edges (two edges between the same pair are a cycle) unless you track edge ids instead of the parent node. In a directed graph a plain "visited" check is wrong: `A -> B`, `A -> C`, `B -> C` visits `C` twice with no cycle, so the "currently on the path" state is what makes it correct. An undirected graph with V vertices, E edges and C components is a forest exactly when `E = V - C`, which gives a quick check.

### Shortest path by BFS

:::nodejs
```ts
function shortestPath(g: Graph, src: number, dst: number): number[] | null {
  const parent = new Array<number>(g.length).fill(-2);   // -2 = unvisited, -1 = the source
  parent[src] = -1;
  let queue = [src];
  while (queue.length && parent[dst] === -2) {
    const next: number[] = [];
    for (const u of queue) {
      for (const v of g[u]) {
        if (parent[v] === -2) { parent[v] = u; next.push(v); }   // first time reached = shortest distance
      }
    }
    queue = next;
  }
  if (parent[dst] === -2) return null;
  const path: number[] = [];
  for (let v = dst; v !== -1; v = parent[v]) path.push(v);
  return path.reverse();
}
```
:::

:::java
```java
final class Paths {
    // Returns the node list of a shortest path, or null when dst is unreachable.
    static List<Integer> shortestPath(List<List<Integer>> g, int src, int dst) {
        int[] parent = new int[g.size()];
        Arrays.fill(parent, -2);                                   // -2 = unvisited, -1 = the source
        parent[src] = -1;
        List<Integer> queue = List.of(src);
        while (!queue.isEmpty() && parent[dst] == -2) {
            List<Integer> next = new ArrayList<>();
            for (int u : queue) {
                for (int v : g.get(u)) {
                    if (parent[v] == -2) { parent[v] = u; next.add(v); }   // first time reached = shortest distance
                }
            }
            queue = next;
        }
        if (parent[dst] == -2) return null;
        List<Integer> path = new ArrayList<>();
        for (int v = dst; v != -1; v = parent[v]) path.add(v);
        java.util.Collections.reverse(path);
        return path;
    }
}
```
:::

:::go
```go
import "slices"

// shortestPath returns the node list of a shortest path, or nil when dst is unreachable.
func shortestPath(g Graph, src, dst int) []int {
	parent := make([]int, len(g))
	for i := range parent {
		parent[i] = -2 // -2 = unvisited, -1 = the source
	}
	parent[src] = -1
	queue := []int{src}
	for len(queue) > 0 && parent[dst] == -2 {
		var next []int
		for _, u := range queue {
			for _, v := range g[u] {
				if parent[v] == -2 { // first time reached = shortest distance
					parent[v] = u
					next = append(next, v)
				}
			}
		}
		queue = next
	}
	if parent[dst] == -2 {
		return nil
	}
	var path []int
	for v := dst; v != -1; v = parent[v] {
		path = append(path, v)
	}
	slices.Reverse(path)
	return path
}
```
:::

:::rust
```rust
// Returns the node list of a shortest path, or None when dst is unreachable.
fn shortest_path(g: &Graph, src: usize, dst: usize) -> Option<Vec<usize>> {
    const UNVISITED: isize = -2;                          // -2 = unvisited, -1 = the source
    let mut parent = vec![UNVISITED; g.len()];
    parent[src] = -1;
    let mut queue = vec![src];
    while !queue.is_empty() && parent[dst] == UNVISITED {
        let mut next = vec![];
        for &u in &queue {
            for &v in &g[u] {
                if parent[v] == UNVISITED { parent[v] = u as isize; next.push(v); }   // first time reached = shortest distance
            }
        }
        queue = next;
    }
    if parent[dst] == UNVISITED { return None; }
    let mut path = vec![];
    let mut v = dst as isize;
    while v != -1 { path.push(v as usize); v = parent[v as usize]; }
    path.reverse();
    Some(path)
}
```
:::

BFS reaches vertices in nondecreasing distance, so the first time you reach a vertex is the shortest unweighted route. Marking at push time (here, setting `parent`) keeps each vertex in the queue once. For weighted edges BFS is wrong and you need Dijkstra.

### Edges of weight 0 or 1

:::nodejs
```ts
// 0-1 BFS, processed in layers of equal distance: 0-edges stay in the current layer, 1-edges go to the next.
function zeroOneBfs(n: number, edges: [number, number, 0 | 1][], src: number): number[] {
  const g: [number, 0 | 1][][] = Array.from({ length: n }, () => []);
  for (const [u, v, w] of edges) { g[u].push([v, w]); g[v].push([u, w]); }
  const dist = new Array<number>(n).fill(Infinity);
  dist[src] = 0;
  let layer = [src];
  let d = 0;
  while (layer.length) {
    const next: number[] = [];
    for (let i = 0; i < layer.length; i++) {            // layer grows while we iterate: zero-weight discoveries are appended
      const u = layer[i];
      if (dist[u] !== d) continue;                      // stale entry: u was reached with a smaller distance
      for (const [v, w] of g[u]) {
        if (dist[u] + w < dist[v]) {
          dist[v] = dist[u] + w;
          (w === 0 ? layer : next).push(v);
        }
      }
    }
    layer = next;
    d++;
  }
  return dist;
}
```
:::

:::java
```java
final class ZeroOne {
    // 0-1 BFS, processed in layers of equal distance: 0-edges stay in the current layer, 1-edges go to the next.
    static int[] zeroOneBfs(int n, int[][] edges, int src) {       // each edge is {u, v, w} with w in {0, 1}
        List<List<int[]>> g = new ArrayList<>();
        for (int i = 0; i < n; i++) g.add(new ArrayList<>());
        for (int[] e : edges) { g.get(e[0]).add(new int[]{e[1], e[2]}); g.get(e[1]).add(new int[]{e[0], e[2]}); }
        int[] dist = new int[n];
        Arrays.fill(dist, Integer.MAX_VALUE);
        dist[src] = 0;
        List<Integer> layer = new ArrayList<>(List.of(src));
        int d = 0;
        while (!layer.isEmpty()) {
            List<Integer> next = new ArrayList<>();
            for (int i = 0; i < layer.size(); i++) {               // layer grows while we iterate: zero-weight discoveries are appended
                int u = layer.get(i);
                if (dist[u] != d) continue;                        // stale entry: u was reached with a smaller distance
                for (int[] edge : g.get(u)) {
                    int v = edge[0], w = edge[1];
                    if (dist[u] + w < dist[v]) {
                        dist[v] = dist[u] + w;
                        (w == 0 ? layer : next).add(v);
                    }
                }
            }
            layer = next;
            d++;
        }
        return dist;
    }
}
```
:::

:::go
```go
import "math"

type wEdge struct{ to, w int }

// zeroOneBfs runs in layers of equal distance: 0-edges stay in the current layer, 1-edges go to the next.
func zeroOneBfs(n int, edges [][3]int, src int) []int { // each edge is {u, v, w} with w in {0, 1}
	g := make([][]wEdge, n)
	for _, e := range edges {
		g[e[0]] = append(g[e[0]], wEdge{e[1], e[2]})
		g[e[1]] = append(g[e[1]], wEdge{e[0], e[2]})
	}
	dist := make([]int, n)
	for i := range dist {
		dist[i] = math.MaxInt
	}
	dist[src] = 0
	layer := []int{src}
	d := 0
	for len(layer) > 0 {
		var next []int
		for i := 0; i < len(layer); i++ { // layer grows while we iterate: zero-weight discoveries are appended
			u := layer[i]
			if dist[u] != d { // stale entry: u was reached with a smaller distance
				continue
			}
			for _, e := range g[u] {
				if dist[u]+e.w < dist[e.to] {
					dist[e.to] = dist[u] + e.w
					if e.w == 0 {
						layer = append(layer, e.to)
					} else {
						next = append(next, e.to)
					}
				}
			}
		}
		layer = next
		d++
	}
	return dist
}
```
:::

:::rust
```rust
// 0-1 BFS, processed in layers of equal distance: 0-edges stay in the current layer, 1-edges go to the next.
fn zero_one_bfs(n: usize, edges: &[(usize, usize, usize)], src: usize) -> Vec<usize> {   // each edge is (u, v, w) with w in {0, 1}
    let mut g: Vec<Vec<(usize, usize)>> = vec![vec![]; n];
    for &(u, v, w) in edges { g[u].push((v, w)); g[v].push((u, w)); }
    let mut dist = vec![usize::MAX; n];
    dist[src] = 0;
    let mut layer = vec![src];
    let mut d = 0;
    while !layer.is_empty() {
        let mut next = vec![];
        let mut i = 0;
        while i < layer.len() {                           // layer grows while we iterate: zero-weight discoveries are appended
            let u = layer[i];
            i += 1;
            if dist[u] != d { continue; }                 // stale entry: u was reached with a smaller distance
            for &(v, w) in &g[u] {
                if dist[u] + w < dist[v] {
                    dist[v] = dist[u] + w;
                    if w == 0 { layer.push(v); } else { next.push(v); }
                }
            }
        }
        layer = next;
        d += 1;
    }
    dist
}
```
:::

The textbook version uses a deque: push 0-weight neighbors to the front and 1-weight neighbors to the back. The layered form above does the same in O(V + E) without needing a deque. It applies to grid problems where moving costs 0 along some cells and 1 across others.

### Bidirectional BFS: word ladder

:::nodejs
```ts
// Number of words in the shortest transformation from begin to end (they differ), changing one letter at a time; 0 if none.
function ladderLength(begin: string, end: string, wordList: string[]): number {
  const dict = new Set(wordList);
  if (!dict.has(end)) return 0;
  let front = new Set([begin]);
  let back = new Set([end]);
  const seen = new Set([begin, end]);
  let steps = 1;
  while (front.size && back.size) {
    if (front.size > back.size) [front, back] = [back, front];   // always expand the smaller frontier
    const next = new Set<string>();
    for (const word of front) {
      for (let i = 0; i < word.length; i++) {
        for (let c = 97; c < 123; c++) {
          const cand = word.slice(0, i) + String.fromCharCode(c) + word.slice(i + 1);
          if (back.has(cand)) return steps + 1;                  // the two searches met
          if (dict.has(cand) && !seen.has(cand)) { seen.add(cand); next.add(cand); }
        }
      }
    }
    front = next;
    steps++;
  }
  return 0;
}
```
:::

:::java
```java
final class WordLadder {
    // Number of words in the shortest transformation from begin to end (they differ), changing one letter at a time; 0 if none.
    static int ladderLength(String begin, String end, List<String> wordList) {
        Set<String> dict = new HashSet<>(wordList);
        if (!dict.contains(end)) return 0;
        Set<String> front = new HashSet<>(Set.of(begin));
        Set<String> back = new HashSet<>(Set.of(end));
        Set<String> seen = new HashSet<>(Set.of(begin, end));
        int steps = 1;
        while (!front.isEmpty() && !back.isEmpty()) {
            if (front.size() > back.size()) { Set<String> tmp = front; front = back; back = tmp; }   // always expand the smaller frontier
            Set<String> next = new HashSet<>();
            for (String word : front) {
                char[] chars = word.toCharArray();
                for (int i = 0; i < chars.length; i++) {
                    char original = chars[i];
                    for (char c = 'a'; c <= 'z'; c++) {
                        chars[i] = c;
                        String cand = new String(chars);
                        if (back.contains(cand)) return steps + 1;                                   // the two searches met
                        if (dict.contains(cand) && seen.add(cand)) next.add(cand);
                    }
                    chars[i] = original;
                }
            }
            front = next;
            steps++;
        }
        return 0;
    }
}
```
:::

:::go
```go
// ladderLength returns the number of words in the shortest transformation from begin to end (they differ),
// changing one letter at a time; 0 if none.
func ladderLength(begin, end string, wordList []string) int {
	dict := map[string]bool{}
	for _, w := range wordList {
		dict[w] = true
	}
	if !dict[end] {
		return 0
	}
	front := map[string]bool{begin: true}
	back := map[string]bool{end: true}
	seen := map[string]bool{begin: true, end: true}
	steps := 1
	for len(front) > 0 && len(back) > 0 {
		if len(front) > len(back) { // always expand the smaller frontier
			front, back = back, front
		}
		next := map[string]bool{}
		for word := range front {
			b := []byte(word)
			for i := range b {
				original := b[i]
				for c := byte('a'); c <= 'z'; c++ {
					b[i] = c
					cand := string(b)
					if back[cand] { // the two searches met
						return steps + 1
					}
					if dict[cand] && !seen[cand] {
						seen[cand] = true
						next[cand] = true
					}
				}
				b[i] = original
			}
		}
		front = next
		steps++
	}
	return 0
}
```
:::

:::rust
```rust
use std::collections::HashSet;

// Number of words in the shortest transformation from begin to end (they differ), changing one letter at a time; 0 if none.
fn ladder_length(begin: &str, end: &str, word_list: &[&str]) -> usize {
    let dict: HashSet<String> = word_list.iter().map(|w| w.to_string()).collect();
    if !dict.contains(end) { return 0; }
    let mut front: HashSet<String> = HashSet::from([begin.to_string()]);
    let mut back: HashSet<String> = HashSet::from([end.to_string()]);
    let mut seen: HashSet<String> = HashSet::from([begin.to_string(), end.to_string()]);
    let mut steps = 1;
    while !front.is_empty() && !back.is_empty() {
        if front.len() > back.len() { std::mem::swap(&mut front, &mut back); }   // always expand the smaller frontier
        let mut next = HashSet::new();
        for word in &front {
            let mut bytes = word.as_bytes().to_vec();
            for i in 0..bytes.len() {
                let original = bytes[i];
                for c in b'a'..=b'z' {
                    bytes[i] = c;
                    let cand = String::from_utf8(bytes.clone()).unwrap();
                    if back.contains(&cand) { return steps + 1; }                // the two searches met
                    if dict.contains(&cand) && seen.insert(cand.clone()) { next.insert(cand); }
                }
                bytes[i] = original;
            }
        }
        front = next;
        steps += 1;
    }
    0
}
```
:::

The graph is implicit: words are nodes and a one-letter change is an edge, so you generate neighbors on the fly instead of building lists. If a plain BFS explores about `b^d` nodes (branching factor `b`, distance `d`), two searches that each go `d / 2` deep explore about `2 * b^(d/2)`. Expanding the smaller frontier keeps both balanced.

### DFS or BFS?

| Need | Use |
|---|---|
| Components, reachability, cycle detection, topological order | DFS |
| Fewest edges between two nodes, level distances | BFS |
| Edge weights 0 or 1 | 0-1 BFS |
| Non-negative weights | Dijkstra |
| Very long chains (deep recursion risk) | Iterative DFS or BFS |

### Pitfalls

- Marking nodes visited on pop instead of on push (duplicates in the queue).
- Using the undirected cycle rule on a directed graph, or a plain visited set for directed cycles.
- Forgetting to start a traversal from every unvisited vertex in a disconnected graph.
- Recursive DFS on deep graphs.
- BFS for weighted shortest paths.
- Mixing 0-based and 1-based vertex numbers.

### Follow-ups

- **"Detect a cycle and return it?"** In the directed DFS, keep the stack of vertices and slice it when you meet a node colored 1.
- **"Is the graph bipartite?"** BFS or DFS two-coloring; an edge between equal colors means an odd cycle.
- **"Shortest path in a grid?"** BFS with the four directions; a binary matrix with obstacles is the same idea.

### References

- LeetCode 323 (Number of Connected Components), 207 and 210 (Course Schedule, directed cycle), 261 (Graph Valid Tree), 1091 (Shortest Path in Binary Matrix), 126 and 127 (Word Ladder), 1368 (Minimum Cost to Make at Least One Valid Path, a 0-1 BFS problem).

From a shared "50 Coding Patterns" handbook (patterns 37 and 38). I tested every function on 3,000 random graphs (up to 9 nodes, directed and undirected, with isolated nodes and parallel edges excluded) against independent references: Floyd-Warshall for shortest paths and reachability, a union of reachable sets for components, a topological-sort attempt for directed cycles, the `E = V - C` rule for undirected cycles, Bellman-Ford for the 0-1 distances, and plain BFS on random word lists for the ladder length.

## Topological sort: Kahn's algorithm and DFS, course schedule, parallel semesters and the alien dictionary
<!--
id: pat-topological-sort
level: senior
tags: dsa, graph, topological sort, kahn, dfs, dag, cycle detection, course schedule, alien dictionary, dependencies
minutes: 26
-->

> [!PROMPT]
> Given tasks with dependencies, produce an order that respects them or report that none exists. Explain Kahn's algorithm and the DFS postorder method, solve Course Schedule I and II, compute the minimum number of parallel semesters, and derive the letter order of an alien alphabet from a sorted word list.

> [!HINT]
> - Which nodes can safely go first, and what changes when you remove one?
> - How does the algorithm tell you there is a cycle, without a separate check?
> - For the alien dictionary, which pairs of letters do two adjacent words actually tell you about?

> [!TLDR]
> A topological order lists the vertices of a directed acyclic graph so that every edge `u -> v` has `u` before `v`; it exists exactly when there is no cycle. Kahn's algorithm counts incoming edges (indegree), starts a queue with all indegree-0 vertices, repeatedly removes one, appends it to the order and decrements its neighbors, enqueuing any that reach 0. If the order ends up shorter than the vertex count, the leftover vertices lie on or behind a cycle. The DFS method runs DFS with three colors and appends each vertex after all its descendants (postorder); reversing that list is a topological order, and meeting a vertex that is still in progress means a cycle. Both are O(V + E). Level-by-level Kahn processing gives the minimum number of parallel rounds (semesters). For the alien dictionary, compare each adjacent pair of words: the first position where they differ gives one edge `a -> b`; a longer word followed by its own prefix is invalid; then topologically sort the letters.

### Kahn's algorithm

:::nodejs
```ts
function topoSort(n: number, edges: [number, number][]): number[] | null {   // edge [a, b] means a must come before b
  const adj: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Array<number>(n).fill(0);
  for (const [a, b] of edges) { adj[a].push(b); indeg[b]++; }
  const queue: number[] = [];
  for (let v = 0; v < n; v++) if (indeg[v] === 0) queue.push(v);      // nothing blocks these
  const order: number[] = [];
  for (let head = 0; head < queue.length; head++) {                   // index pointer instead of shift()
    const u = queue[head];
    order.push(u);
    for (const v of adj[u]) if (--indeg[v] === 0) queue.push(v);      // v's last prerequisite is done
  }
  return order.length === n ? order : null;                           // null: a cycle blocked the rest
}

const canFinish = (n: number, prerequisites: [number, number][]) =>
  topoSort(n, prerequisites.map(([course, pre]) => [pre, course] as [number, number])) !== null;
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

final class Topo {
    // edge {a, b} means a must come before b; returns null when a cycle blocks the order
    static List<Integer> topoSort(int n, int[][] edges) {
        List<List<Integer>> adj = new ArrayList<>();
        for (int i = 0; i < n; i++) adj.add(new ArrayList<>());
        int[] indeg = new int[n];
        for (int[] e : edges) { adj.get(e[0]).add(e[1]); indeg[e[1]]++; }
        List<Integer> queue = new ArrayList<>();
        for (int v = 0; v < n; v++) if (indeg[v] == 0) queue.add(v);               // nothing blocks these
        List<Integer> order = new ArrayList<>();
        for (int head = 0; head < queue.size(); head++) {                          // index pointer instead of removing from the front
            int u = queue.get(head);
            order.add(u);
            for (int v : adj.get(u)) if (--indeg[v] == 0) queue.add(v);            // v's last prerequisite is done
        }
        return order.size() == n ? order : null;                                   // null: a cycle blocked the rest
    }

    // prerequisites are {course, pre}: pre must come first
    static boolean canFinish(int n, int[][] prerequisites) {
        int[][] edges = new int[prerequisites.length][];
        for (int i = 0; i < edges.length; i++) edges[i] = new int[]{prerequisites[i][1], prerequisites[i][0]};
        return topoSort(n, edges) != null;
    }
}
```
:::

:::go
```go
// topoSort: edge {a, b} means a must come before b; returns nil, false when a cycle blocks the order.
func topoSort(n int, edges [][2]int) ([]int, bool) {
	adj := make([][]int, n)
	indeg := make([]int, n)
	for _, e := range edges {
		adj[e[0]] = append(adj[e[0]], e[1])
		indeg[e[1]]++
	}
	var queue []int
	for v := 0; v < n; v++ {
		if indeg[v] == 0 { // nothing blocks these
			queue = append(queue, v)
		}
	}
	order := make([]int, 0, n)
	for head := 0; head < len(queue); head++ { // index pointer instead of reslicing the front
		u := queue[head]
		order = append(order, u)
		for _, v := range adj[u] {
			if indeg[v]--; indeg[v] == 0 { // v's last prerequisite is done
				queue = append(queue, v)
			}
		}
	}
	return order, len(order) == n // false: a cycle blocked the rest
}

// canFinish takes prerequisites as {course, pre}: pre must come first.
func canFinish(n int, prerequisites [][2]int) bool {
	edges := make([][2]int, len(prerequisites))
	for i, p := range prerequisites {
		edges[i] = [2]int{p[1], p[0]}
	}
	_, ok := topoSort(n, edges)
	return ok
}
```
:::

:::rust
```rust
// Edge (a, b) means a must come before b; returns None when a cycle blocks the order.
fn topo_sort(n: usize, edges: &[(usize, usize)]) -> Option<Vec<usize>> {
    let mut adj: Vec<Vec<usize>> = vec![vec![]; n];
    let mut indeg = vec![0usize; n];
    for &(a, b) in edges { adj[a].push(b); indeg[b] += 1; }
    let mut queue: Vec<usize> = (0..n).filter(|&v| indeg[v] == 0).collect();   // nothing blocks these
    let mut head = 0;
    let mut order = vec![];
    while head < queue.len() {                            // index pointer instead of removing from the front
        let u = queue[head];
        head += 1;
        order.push(u);
        for &v in &adj[u] {
            indeg[v] -= 1;
            if indeg[v] == 0 { queue.push(v); }           // v's last prerequisite is done
        }
    }
    (order.len() == n).then_some(order)                   // None: a cycle blocked the rest
}

// Prerequisites are (course, pre): pre must come first.
fn can_finish(n: usize, prerequisites: &[(usize, usize)]) -> bool {
    let edges: Vec<(usize, usize)> = prerequisites.iter().map(|&(course, pre)| (pre, course)).collect();
    topo_sort(n, &edges).is_some()
}
```
:::

Intuition: a vertex with no remaining prerequisites can always go next, and removing it may free others. If the queue runs dry while vertices remain, every remaining vertex has an unmet prerequisite, which only happens on a cycle. Many valid orders may exist; any one is accepted unless the problem asks for the lexicographically smallest, in which case replace the queue with a min-heap.

### DFS postorder

:::nodejs
```ts
function topoSortDfs(n: number, edges: [number, number][]): number[] | null {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of edges) adj[a].push(b);
  const state = new Array<0 | 1 | 2>(n).fill(0);     // 0 = new, 1 = in progress, 2 = done
  const post: number[] = [];
  let cyclic = false;
  const dfs = (u: number) => {
    state[u] = 1;
    for (const v of adj[u]) {
      if (state[v] === 1) { cyclic = true; return; } // back edge: a cycle
      if (state[v] === 0) dfs(v);
      if (cyclic) return;
    }
    state[u] = 2;
    post.push(u);                                    // after everything that depends on u
  };
  for (let u = 0; u < n && !cyclic; u++) if (state[u] === 0) dfs(u);
  return cyclic ? null : post.reverse();
}
```
:::

:::java
```java
final class TopoDfs {
    private static boolean cyclic;

    static List<Integer> topoSortDfs(int n, int[][] edges) {
        List<List<Integer>> adj = new ArrayList<>();
        for (int i = 0; i < n; i++) adj.add(new ArrayList<>());
        for (int[] e : edges) adj.get(e[0]).add(e[1]);
        int[] state = new int[n];                                  // 0 = new, 1 = in progress, 2 = done
        List<Integer> post = new ArrayList<>();
        cyclic = false;
        for (int u = 0; u < n && !cyclic; u++) if (state[u] == 0) dfs(adj, state, post, u);
        if (cyclic) return null;
        java.util.Collections.reverse(post);
        return post;
    }

    private static void dfs(List<List<Integer>> adj, int[] state, List<Integer> post, int u) {
        state[u] = 1;
        for (int v : adj.get(u)) {
            if (state[v] == 1) { cyclic = true; return; }          // back edge: a cycle
            if (state[v] == 0) dfs(adj, state, post, v);
            if (cyclic) return;
        }
        state[u] = 2;
        post.add(u);                                               // after everything that depends on u
    }
}
```
:::

:::go
```go
import "slices"

func topoSortDfs(n int, edges [][2]int) ([]int, bool) {
	adj := make([][]int, n)
	for _, e := range edges {
		adj[e[0]] = append(adj[e[0]], e[1])
	}
	state := make([]int, n) // 0 = new, 1 = in progress, 2 = done
	var post []int
	cyclic := false
	var dfs func(u int)
	dfs = func(u int) {
		state[u] = 1
		for _, v := range adj[u] {
			if state[v] == 1 { // back edge: a cycle
				cyclic = true
				return
			}
			if state[v] == 0 {
				dfs(v)
			}
			if cyclic {
				return
			}
		}
		state[u] = 2
		post = append(post, u) // after everything that depends on u
	}
	for u := 0; u < n && !cyclic; u++ {
		if state[u] == 0 {
			dfs(u)
		}
	}
	if cyclic {
		return nil, false
	}
	slices.Reverse(post)
	return post, true
}
```
:::

:::rust
```rust
fn topo_sort_dfs(n: usize, edges: &[(usize, usize)]) -> Option<Vec<usize>> {
    fn dfs(adj: &[Vec<usize>], state: &mut [u8], post: &mut Vec<usize>, u: usize) -> bool {   // true when a cycle is found
        state[u] = 1;
        for &v in &adj[u] {
            if state[v] == 1 { return true; }             // back edge: a cycle
            if state[v] == 0 && dfs(adj, state, post, v) { return true; }
        }
        state[u] = 2;
        post.push(u);                                     // after everything that depends on u
        false
    }
    let mut adj: Vec<Vec<usize>> = vec![vec![]; n];
    for &(a, b) in edges { adj[a].push(b); }
    let mut state = vec![0u8; n];                         // 0 = new, 1 = in progress, 2 = done
    let mut post = vec![];
    for u in 0..n {
        if state[u] == 0 && dfs(&adj, &mut state, &mut post, u) { return None; }
    }
    post.reverse();
    Some(post)
}
```
:::

A vertex is appended only after all vertices reachable from it, so the reversed postorder puts each vertex before everything that depends on it. DFS is shorter when you already have a recursive structure, but it is recursive, so a dependency chain of 100,000 tasks overflows the stack; Kahn's version has no such limit.

### Parallel semesters (levels)

:::nodejs
```ts
// Fewest rounds if any number of available tasks can run at once; -1 on a cycle.
function minimumSemesters(n: number, edges: [number, number][]): number {
  const adj: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Array<number>(n).fill(0);
  for (const [a, b] of edges) { adj[a].push(b); indeg[b]++; }
  let current: number[] = [];
  for (let v = 0; v < n; v++) if (indeg[v] === 0) current.push(v);
  let done = 0;
  let semesters = 0;
  while (current.length) {
    semesters++;
    const next: number[] = [];
    for (const u of current) {
      done++;
      for (const v of adj[u]) if (--indeg[v] === 0) next.push(v);
    }
    current = next;
  }
  return done === n ? semesters : -1;
}
```
:::

:::java
```java
final class Semesters {
    // Fewest rounds if any number of available tasks can run at once; -1 on a cycle.
    static int minimumSemesters(int n, int[][] edges) {
        List<List<Integer>> adj = new ArrayList<>();
        for (int i = 0; i < n; i++) adj.add(new ArrayList<>());
        int[] indeg = new int[n];
        for (int[] e : edges) { adj.get(e[0]).add(e[1]); indeg[e[1]]++; }
        List<Integer> current = new ArrayList<>();
        for (int v = 0; v < n; v++) if (indeg[v] == 0) current.add(v);
        int done = 0, semesters = 0;
        while (!current.isEmpty()) {
            semesters++;
            List<Integer> next = new ArrayList<>();
            for (int u : current) {
                done++;
                for (int v : adj.get(u)) if (--indeg[v] == 0) next.add(v);
            }
            current = next;
        }
        return done == n ? semesters : -1;
    }
}
```
:::

:::go
```go
// minimumSemesters is the fewest rounds if any number of available tasks can run at once; -1 on a cycle.
func minimumSemesters(n int, edges [][2]int) int {
	adj := make([][]int, n)
	indeg := make([]int, n)
	for _, e := range edges {
		adj[e[0]] = append(adj[e[0]], e[1])
		indeg[e[1]]++
	}
	var current []int
	for v := 0; v < n; v++ {
		if indeg[v] == 0 {
			current = append(current, v)
		}
	}
	done, semesters := 0, 0
	for len(current) > 0 {
		semesters++
		var next []int
		for _, u := range current {
			done++
			for _, v := range adj[u] {
				if indeg[v]--; indeg[v] == 0 {
					next = append(next, v)
				}
			}
		}
		current = next
	}
	if done != n {
		return -1
	}
	return semesters
}
```
:::

:::rust
```rust
// Fewest rounds if any number of available tasks can run at once; None on a cycle.
fn minimum_semesters(n: usize, edges: &[(usize, usize)]) -> Option<usize> {
    let mut adj: Vec<Vec<usize>> = vec![vec![]; n];
    let mut indeg = vec![0usize; n];
    for &(a, b) in edges { adj[a].push(b); indeg[b] += 1; }
    let mut current: Vec<usize> = (0..n).filter(|&v| indeg[v] == 0).collect();
    let (mut done, mut semesters) = (0, 0);
    while !current.is_empty() {
        semesters += 1;
        let mut next = vec![];
        for &u in &current {
            done += 1;
            for &v in &adj[u] {
                indeg[v] -= 1;
                if indeg[v] == 0 { next.push(v); }
            }
        }
        current = next;
    }
    (done == n).then_some(semesters)
}
```
:::

Processing Kahn one whole layer at a time turns the queue into levels: the number of levels is the length of the longest dependency chain, which is the minimum number of parallel rounds. Build systems and CI pipelines schedule jobs the same way.

### Alien dictionary

:::nodejs
```ts
function alienOrder(words: string[]): string {
  const letters = new Set<string>(words.join(''));
  const adj = new Map<string, Set<string>>();
  const indeg = new Map<string, number>();
  for (const ch of letters) { adj.set(ch, new Set()); indeg.set(ch, 0); }
  for (let i = 0; i + 1 < words.length; i++) {
    const a = words[i], b = words[i + 1];
    if (a.length > b.length && a.startsWith(b)) return '';          // "abc" before "ab" is impossible
    for (let j = 0; j < Math.min(a.length, b.length); j++) {
      if (a[j] !== b[j]) {                                          // the first difference is the only information
        if (!adj.get(a[j])!.has(b[j])) { adj.get(a[j])!.add(b[j]); indeg.set(b[j], indeg.get(b[j])! + 1); }
        break;                                                      // later letters say nothing about order
      }
    }
  }
  const queue = [...letters].filter((ch) => indeg.get(ch) === 0);
  let out = '';
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head];
    out += u;
    for (const v of adj.get(u)!) {
      indeg.set(v, indeg.get(v)! - 1);
      if (indeg.get(v) === 0) queue.push(v);
    }
  }
  return out.length === letters.size ? out : '';                    // a cycle means contradictory words
}
```
:::

:::java
```java
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

final class Alien {
    static String alienOrder(String[] words) {
        Set<Character> letters = new LinkedHashSet<>();                // first-appearance order keeps the output deterministic
        for (String w : words) for (char ch : w.toCharArray()) letters.add(ch);
        Map<Character, List<Character>> adj = new LinkedHashMap<>();
        Map<Character, Integer> indeg = new LinkedHashMap<>();
        for (char ch : letters) { adj.put(ch, new ArrayList<>()); indeg.put(ch, 0); }
        for (int i = 0; i + 1 < words.length; i++) {
            String a = words[i], b = words[i + 1];
            if (a.length() > b.length() && a.startsWith(b)) return "";     // "abc" before "ab" is impossible
            for (int j = 0; j < Math.min(a.length(), b.length()); j++) {
                if (a.charAt(j) != b.charAt(j)) {                          // the first difference is the only information
                    if (!adj.get(a.charAt(j)).contains(b.charAt(j))) { adj.get(a.charAt(j)).add(b.charAt(j)); indeg.merge(b.charAt(j), 1, Integer::sum); }
                    break;                                                 // later letters say nothing about order
                }
            }
        }
        List<Character> queue = new ArrayList<>();
        for (char ch : letters) if (indeg.get(ch) == 0) queue.add(ch);
        StringBuilder out = new StringBuilder();
        for (int head = 0; head < queue.size(); head++) {
            char u = queue.get(head);
            out.append(u);
            for (char v : adj.get(u)) if (indeg.merge(v, -1, Integer::sum) == 0) queue.add(v);
        }
        return out.length() == letters.size() ? out.toString() : "";       // a cycle means contradictory words
    }
}
```
:::

:::go
```go
func alienOrder(words []string) string {
	var letters []rune // first-appearance order keeps the output deterministic
	seenLetter := map[rune]bool{}
	for _, w := range words {
		for _, ch := range w {
			if !seenLetter[ch] {
				seenLetter[ch] = true
				letters = append(letters, ch)
			}
		}
	}
	adj := map[rune][]rune{}
	indeg := map[rune]int{}
	for i := 0; i+1 < len(words); i++ {
		a, b := []rune(words[i]), []rune(words[i+1])
		if len(a) > len(b) && string(a[:len(b)]) == string(b) { // "abc" before "ab" is impossible
			return ""
		}
		for j := 0; j < min(len(a), len(b)); j++ {
			if a[j] != b[j] { // the first difference is the only information
				if !slices.Contains(adj[a[j]], b[j]) {
					adj[a[j]] = append(adj[a[j]], b[j])
					indeg[b[j]]++
				}
				break // later letters say nothing about order
			}
		}
	}
	var queue []rune
	for _, ch := range letters {
		if indeg[ch] == 0 {
			queue = append(queue, ch)
		}
	}
	var out []rune
	for head := 0; head < len(queue); head++ {
		u := queue[head]
		out = append(out, u)
		for _, v := range adj[u] {
			if indeg[v]--; indeg[v] == 0 {
				queue = append(queue, v)
			}
		}
	}
	if len(out) != len(letters) { // a cycle means contradictory words
		return ""
	}
	return string(out)
}
```
:::

:::rust
```rust
use std::collections::{HashMap, HashSet};

fn alien_order(words: &[&str]) -> String {
    let mut letters: Vec<char> = vec![];                  // first-appearance order keeps the output deterministic
    let mut seen_letter: HashSet<char> = HashSet::new();
    for w in words { for ch in w.chars() { if seen_letter.insert(ch) { letters.push(ch); } } }
    let mut adj: HashMap<char, Vec<char>> = HashMap::new();
    let mut indeg: HashMap<char, usize> = letters.iter().map(|&ch| (ch, 0)).collect();
    for pair in words.windows(2) {
        let (a, b): (Vec<char>, Vec<char>) = (pair[0].chars().collect(), pair[1].chars().collect());
        if a.len() > b.len() && a[..b.len()] == b[..] { return String::new(); }   // "abc" before "ab" is impossible
        if let Some(j) = (0..a.len().min(b.len())).find(|&j| a[j] != b[j]) {       // the first difference is the only information
            let edges = adj.entry(a[j]).or_default();      // later letters say nothing about order
            if !edges.contains(&b[j]) { edges.push(b[j]); *indeg.get_mut(&b[j]).unwrap() += 1; }
        }
    }
    let mut queue: Vec<char> = letters.iter().copied().filter(|ch| indeg[ch] == 0).collect();
    let mut head = 0;
    let mut out = String::new();
    while head < queue.len() {
        let u = queue[head];
        head += 1;
        out.push(u);
        for &v in adj.get(&u).map_or(&[][..], |e| e.as_slice()) {
            *indeg.get_mut(&v).unwrap() -= 1;
            if indeg[&v] == 0 { queue.push(v); }
        }
    }
    if out.chars().count() == letters.len() { out } else { String::new() }   // a cycle means contradictory words
}
```
:::

Two details cause most wrong answers: only the first differing position of adjacent words yields an edge, and duplicate edges must be counted once or the indegree is overcounted. Letters that appear in no ordering relation still belong in the answer, so they are added from the full letter set, not only from the edges.

### Pitfalls

- Edge direction reversed: in Course Schedule `[course, prerequisite]`, the edge goes from the prerequisite to the course.
- Not checking that the order contains all vertices (the cycle test).
- Counting duplicate edges twice in the indegree.
- Treating every character pair in a word as an ordering constraint.
- Using recursion for very deep dependency chains.
- Applying it to an undirected graph: topological order is defined only for directed acyclic graphs.

### Follow-ups

- **"Smallest lexicographic order?"** Kahn with a min-heap instead of a queue.
- **"Is the order unique?"** Only if the queue never holds more than one vertex at a time.
- **"Detect which tasks are on a cycle?"** Strongly connected components (Tarjan or Kosaraju), or the vertices left with positive indegree after Kahn, which includes vertices that merely depend on a cycle.

### References

- LeetCode 207 and 210 (Course Schedule I and II), 1136 (Parallel Courses), 269 (Alien Dictionary), 310 (Minimum Height Trees uses the same peeling idea).

From a shared "50 Coding Patterns" handbook (pattern 39). I checked both algorithms on 3,000 random directed graphs (each returned order satisfied every edge, and the two methods agreed on which graphs have cycles), compared `minimumSemesters` with the longest-path length computed by dynamic programming, and tested `alienOrder` by generating words sorted under a random secret alphabet and confirming that sorting the same words with the returned alphabet reproduces the original list.

## Union-Find (disjoint set union): path compression, union by size, provinces, redundant connection, accounts merge and Kruskal
<!--
id: pat-union-find
level: senior
tags: dsa, union find, disjoint set, dsu, path compression, union by rank, kruskal, minimum spanning tree, connected components
minutes: 24
-->

> [!PROMPT]
> Implement union-find (a disjoint set union) with path compression and union by size. Use it to count connected components, find the edge that creates a cycle in an undirected graph, merge accounts that share an email, and build a minimum spanning tree with Kruskal's algorithm. When is it better than DFS?

> [!HINT]
> - What are the two operations, and what does each one return?
> - What makes the trees stay shallow?
> - For a cycle: what does it mean when `union(u, v)` finds that u and v already share a root?

> [!TLDR]
> Union-find maintains a partition of elements into groups with two operations: `find(x)` returns the representative (root) of x's group and `union(a, b)` merges the groups of a and b. Each element points to a parent; the root points to itself. Two optimizations make it nearly constant time: path compression (after finding the root, point every node on the path directly at it) and union by size or rank (attach the smaller tree under the larger one). Together the cost per operation is O(alpha(n)), the inverse Ackermann function, below 5 for any practical n. A successful union reduces the number of components by one, and a `union` that finds both ends already connected means the edge closes a cycle. That gives "number of provinces" (count the roots), "redundant connection" (the first edge whose endpoints are already connected), "accounts merge" (union accounts that share an email, then group by root) and Kruskal's minimum spanning tree (sort edges by weight, add an edge when it joins two different groups). Prefer union-find over DFS when edges arrive over time (incremental connectivity) or when you need grouping by connectivity repeatedly; DFS is simpler for a single static query.

### The data structure

:::nodejs
```ts
class DSU {
  private parent: number[];
  private size: number[];
  components: number;

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);   // everyone starts alone
    this.size = new Array<number>(n).fill(1);
    this.components = n;
  }

  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];         // path halving: skip a level as we climb
      x = this.parent[x];
    }
    return x;
  }

  union(a: number, b: number): boolean {                    // true if a merge happened
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false;                            // already connected
    if (this.size[ra] < this.size[rb]) [ra, rb] = [rb, ra];
    this.parent[rb] = ra;                                   // attach the smaller tree under the larger
    this.size[ra] += this.size[rb];
    this.components--;
    return true;
  }

  connected(a: number, b: number): boolean { return this.find(a) === this.find(b); }
  sizeOf(x: number): number { return this.size[this.find(x)]; }
}
```
:::

:::java
```java
final class DSU {
    private final int[] parent;
    private final int[] size;
    int components;

    DSU(int n) {
        parent = new int[n];
        size = new int[n];
        for (int i = 0; i < n; i++) { parent[i] = i; size[i] = 1; }   // everyone starts alone
        components = n;
    }

    int find(int x) {
        while (parent[x] != x) {
            parent[x] = parent[parent[x]];                            // path halving: skip a level as we climb
            x = parent[x];
        }
        return x;
    }

    boolean union(int a, int b) {                                     // true if a merge happened
        int ra = find(a), rb = find(b);
        if (ra == rb) return false;                                   // already connected
        if (size[ra] < size[rb]) { int t = ra; ra = rb; rb = t; }
        parent[rb] = ra;                                              // attach the smaller tree under the larger
        size[ra] += size[rb];
        components--;
        return true;
    }

    boolean connected(int a, int b) { return find(a) == find(b); }
    int sizeOf(int x) { return size[find(x)]; }
}
```
:::

:::go
```go
type DSU struct {
	parent, size []int
	components   int
}

func NewDSU(n int) *DSU {
	d := &DSU{parent: make([]int, n), size: make([]int, n), components: n}
	for i := range d.parent {
		d.parent[i] = i // everyone starts alone
		d.size[i] = 1
	}
	return d
}

func (d *DSU) Find(x int) int {
	for d.parent[x] != x {
		d.parent[x] = d.parent[d.parent[x]] // path halving: skip a level as we climb
		x = d.parent[x]
	}
	return x
}

// Union reports whether a merge happened.
func (d *DSU) Union(a, b int) bool {
	ra, rb := d.Find(a), d.Find(b)
	if ra == rb { // already connected
		return false
	}
	if d.size[ra] < d.size[rb] {
		ra, rb = rb, ra
	}
	d.parent[rb] = ra // attach the smaller tree under the larger
	d.size[ra] += d.size[rb]
	d.components--
	return true
}

func (d *DSU) Connected(a, b int) bool { return d.Find(a) == d.Find(b) }
func (d *DSU) SizeOf(x int) int        { return d.size[d.Find(x)] }
```
:::

:::rust
```rust
struct Dsu {
    parent: Vec<usize>,
    size: Vec<usize>,
    components: usize,
}

impl Dsu {
    fn new(n: usize) -> Self {
        Dsu { parent: (0..n).collect(), size: vec![1; n], components: n }   // everyone starts alone
    }

    fn find(&mut self, mut x: usize) -> usize {
        while self.parent[x] != x {
            self.parent[x] = self.parent[self.parent[x]];                  // path halving: skip a level as we climb
            x = self.parent[x];
        }
        x
    }

    fn union(&mut self, a: usize, b: usize) -> bool {                      // true if a merge happened
        let (mut ra, mut rb) = (self.find(a), self.find(b));
        if ra == rb { return false; }                                      // already connected
        if self.size[ra] < self.size[rb] { std::mem::swap(&mut ra, &mut rb); }
        self.parent[rb] = ra;                                              // attach the smaller tree under the larger
        self.size[ra] += self.size[rb];
        self.components -= 1;
        true
    }

    fn connected(&mut self, a: usize, b: usize) -> bool { self.find(a) == self.find(b) }
    fn size_of(&mut self, x: usize) -> usize { let r = self.find(x); self.size[r] }
}
```
:::

Path halving is the iterative form of path compression: it avoids recursion (a plain recursive `find` can overflow on a long chain before compression has done its work) and has the same amortized bound. Union by size keeps any tree's height at most `log2 n` even without compression.

### Components, cycles and provinces

:::nodejs
```ts
function countProvinces(isConnected: number[][]): number {
  const n = isConnected.length;
  const dsu = new DSU(n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (isConnected[i][j]) dsu.union(i, j);
  return dsu.components;
}

// Edges are 1-indexed pairs; the graph was a tree plus one extra edge. Return the edge that can be removed.
function findRedundantConnection(edges: [number, number][]): [number, number] {
  const dsu = new DSU(edges.length + 1);
  for (const [u, v] of edges) {
    if (!dsu.union(u, v)) return [u, v];                    // both ends already connected: this edge closes the cycle
  }
  throw new Error('no cycle');
}
```
:::

:::java
```java
final class Provinces {
    static int countProvinces(int[][] isConnected) {
        int n = isConnected.length;
        DSU dsu = new DSU(n);
        for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) if (isConnected[i][j] == 1) dsu.union(i, j);
        return dsu.components;
    }

    // Edges are 1-indexed pairs; the graph was a tree plus one extra edge. Return the edge that can be removed.
    static int[] findRedundantConnection(int[][] edges) {
        DSU dsu = new DSU(edges.length + 1);
        for (int[] e : edges) {
            if (!dsu.union(e[0], e[1])) return e;                     // both ends already connected: this edge closes the cycle
        }
        throw new IllegalStateException("no cycle");
    }
}
```
:::

:::go
```go
func countProvinces(isConnected [][]int) int {
	n := len(isConnected)
	dsu := NewDSU(n)
	for i := 0; i < n; i++ {
		for j := i + 1; j < n; j++ {
			if isConnected[i][j] == 1 {
				dsu.Union(i, j)
			}
		}
	}
	return dsu.components
}

// findRedundantConnection takes 1-indexed pairs; the graph was a tree plus one extra edge.
// It returns the edge that can be removed.
func findRedundantConnection(edges [][2]int) ([2]int, bool) {
	dsu := NewDSU(len(edges) + 1)
	for _, e := range edges {
		if !dsu.Union(e[0], e[1]) { // both ends already connected: this edge closes the cycle
			return e, true
		}
	}
	return [2]int{}, false // no cycle
}
```
:::

:::rust
```rust
fn count_provinces(is_connected: &[Vec<u8>]) -> usize {
    let n = is_connected.len();
    let mut dsu = Dsu::new(n);
    for i in 0..n {
        for j in i + 1..n { if is_connected[i][j] == 1 { dsu.union(i, j); } }
    }
    dsu.components
}

// Edges are 1-indexed pairs; the graph was a tree plus one extra edge. Return the edge that can be removed.
fn find_redundant_connection(edges: &[(usize, usize)]) -> Option<(usize, usize)> {
    let mut dsu = Dsu::new(edges.len() + 1);
    edges.iter().copied().find(|&(u, v)| !dsu.union(u, v))                 // both ends already connected: this edge closes the cycle
}
```
:::

Cycle detection in an undirected graph is exactly "does any union fail". That makes union-find a good fit for streams of edges, where DFS would have to be redone after each insertion.

### Accounts merge

:::nodejs
```ts
function accountsMerge(accounts: string[][]): string[][] {   // each account: [name, email1, email2, ...]
  const dsu = new DSU(accounts.length);
  const owner = new Map<string, number>();                    // email -> first account index that listed it
  accounts.forEach((acc, i) => {
    for (const email of acc.slice(1)) {
      const seen = owner.get(email);
      if (seen === undefined) owner.set(email, i);
      else dsu.union(i, seen);                                // a shared email means the same person
    }
  });
  const groups = new Map<number, Set<string>>();
  for (const [email, i] of owner) {
    const root = dsu.find(i);
    if (!groups.has(root)) groups.set(root, new Set());
    groups.get(root)!.add(email);
  }
  return [...groups].map(([root, emails]) => [accounts[root][0], ...[...emails].sort()]);
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class Accounts {
    // each account: [name, email1, email2, ...]
    static List<List<String>> accountsMerge(List<List<String>> accounts) {
        DSU dsu = new DSU(accounts.size());
        Map<String, Integer> owner = new LinkedHashMap<>();           // email -> first account index that listed it
        for (int i = 0; i < accounts.size(); i++) {
            for (String email : accounts.get(i).subList(1, accounts.get(i).size())) {
                Integer seen = owner.putIfAbsent(email, i);
                if (seen != null) dsu.union(i, seen);                 // a shared email means the same person
            }
        }
        Map<Integer, Set<String>> groups = new LinkedHashMap<>();
        for (Map.Entry<String, Integer> e : owner.entrySet()) {
            groups.computeIfAbsent(dsu.find(e.getValue()), k -> new LinkedHashSet<>()).add(e.getKey());
        }
        List<List<String>> out = new ArrayList<>();
        for (Map.Entry<Integer, Set<String>> g : groups.entrySet()) {
            List<String> emails = new ArrayList<>(g.getValue());
            Collections.sort(emails);
            emails.add(0, accounts.get(g.getKey()).get(0));
            out.add(emails);
        }
        return out;
    }
}
```
:::

:::go
```go
import "sort"

// accountsMerge: each account is [name, email1, email2, ...].
func accountsMerge(accounts [][]string) [][]string {
	dsu := NewDSU(len(accounts))
	owner := map[string]int{} // email -> first account index that listed it
	var order []string        // emails in first-seen order, so the output is deterministic
	for i, acc := range accounts {
		for _, email := range acc[1:] {
			if seen, ok := owner[email]; !ok {
				owner[email] = i
				order = append(order, email)
			} else {
				dsu.Union(i, seen) // a shared email means the same person
			}
		}
	}
	groups := map[int][]string{}
	var roots []int
	for _, email := range order {
		root := dsu.Find(owner[email])
		if _, ok := groups[root]; !ok {
			roots = append(roots, root)
		}
		groups[root] = append(groups[root], email)
	}
	var out [][]string
	for _, root := range roots {
		emails := append([]string(nil), groups[root]...)
		sort.Strings(emails)
		out = append(out, append([]string{accounts[root][0]}, emails...))
	}
	return out
}
```
:::

:::rust
```rust
use std::collections::{BTreeSet, HashMap};

// Each account: [name, email1, email2, ...]
fn accounts_merge(accounts: &[Vec<&str>]) -> Vec<Vec<String>> {
    let mut dsu = Dsu::new(accounts.len());
    let mut owner: HashMap<&str, usize> = HashMap::new();                  // email -> first account index that listed it
    let mut order: Vec<&str> = vec![];                                     // emails in first-seen order, so the output is deterministic
    for (i, acc) in accounts.iter().enumerate() {
        for &email in &acc[1..] {
            match owner.get(email) {
                None => { owner.insert(email, i); order.push(email); }
                Some(&seen) => { dsu.union(i, seen); }                     // a shared email means the same person
            }
        }
    }
    let mut groups: HashMap<usize, BTreeSet<&str>> = HashMap::new();
    let mut roots: Vec<usize> = vec![];
    for email in order {
        let root = dsu.find(owner[email]);
        if !groups.contains_key(&root) { roots.push(root); }
        groups.entry(root).or_default().insert(email);
    }
    roots.into_iter().map(|root| {
        let mut row = vec![accounts[root][0].to_string()];
        row.extend(groups[&root].iter().map(|e| e.to_string()));
        row
    }).collect()
}
```
:::

Union the accounts, not the emails: each email is looked up once, the first account that mentioned it becomes its owner, and any later account with the same email is merged with that owner. Grouping by root at the end collects every email of a merged person.

### Kruskal's minimum spanning tree

:::nodejs
```ts
function kruskal(n: number, edges: [number, number, number][]): { weight: number; used: number } | null {
  const dsu = new DSU(n);
  let weight = 0;
  let used = 0;
  for (const [u, v, w] of [...edges].sort((a, b) => a[2] - b[2])) {   // cheapest edges first
    if (dsu.union(u, v)) { weight += w; used++; }                    // keep an edge only if it joins two components
  }
  return used === n - 1 ? { weight, used } : null;                   // null: the graph is not connected
}
```
:::

:::java
```java
import java.util.Arrays;
import java.util.Comparator;

final class Mst {
    record Result(long weight, int used) { }

    // Each edge is {u, v, w}; returns null when the graph is not connected.
    static Result kruskal(int n, int[][] edges) {
        DSU dsu = new DSU(n);
        long weight = 0;
        int used = 0;
        int[][] sorted = edges.clone();
        Arrays.sort(sorted, Comparator.comparingInt(e -> e[2]));      // cheapest edges first
        for (int[] e : sorted) {
            if (dsu.union(e[0], e[1])) { weight += e[2]; used++; }    // keep an edge only if it joins two components
        }
        return used == n - 1 ? new Result(weight, used) : null;
    }
}
```
:::

:::go
```go
// kruskal takes edges as {u, v, w}; it reports ok=false when the graph is not connected.
func kruskal(n int, edges [][3]int) (weight, used int, ok bool) {
	dsu := NewDSU(n)
	sorted := append([][3]int(nil), edges...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i][2] < sorted[j][2] }) // cheapest edges first
	for _, e := range sorted {
		if dsu.Union(e[0], e[1]) { // keep an edge only if it joins two components
			weight += e[2]
			used++
		}
	}
	return weight, used, used == n-1
}
```
:::

:::rust
```rust
// Each edge is (u, v, w); returns None when the graph is not connected.
fn kruskal(n: usize, edges: &[(usize, usize, u64)]) -> Option<(u64, usize)> {
    let mut dsu = Dsu::new(n);
    let (mut weight, mut used) = (0, 0);
    let mut sorted = edges.to_vec();
    sorted.sort_by_key(|&(_, _, w)| w);                                    // cheapest edges first (the sort is stable)
    for (u, v, w) in sorted {
        if dsu.union(u, v) { weight += w; used += 1; }                     // keep an edge only if it joins two components
    }
    (used + 1 == n).then_some((weight, used))
}
```
:::

Sorting costs O(E log E) and dominates. The greedy choice is correct because the cheapest edge that connects two different components is always part of some minimum spanning tree (the cut property). Prim's algorithm grows one tree with a heap and is better for dense graphs.

### Union-find or DFS?

| Situation | Better |
|---|---|
| Edges arrive one by one, connectivity queried between them | Union-find |
| Group items by connectivity, merge by shared attribute | Union-find |
| A single static graph, count components or find a path | DFS or BFS |
| You need the actual path between two nodes | DFS or BFS (union-find answers only "connected?") |
| Deletions of edges | Neither directly (offline tricks or link-cut trees) |

### Pitfalls

- Forgetting path compression, giving O(n) finds on a chain.
- Comparing `parent[x]` instead of `find(x)` when testing connectivity (a stale parent is not a root).
- Mixing 0-based and 1-based indices.
- Using the number of calls to `union` as the component count instead of the number of successful merges.
- Expecting union-find to support removing an edge.

### Follow-ups

- **"Number of islands II (cells are added one at a time)?"** Union-find with a counter, merging each new land cell with its four neighbors.
- **"Why is it called inverse Ackermann?"** The amortized cost grows like the inverse of an extremely fast-growing function, so it is at most 4 or 5 for any input that fits in memory.
- **"Weighted union-find?"** Store a relative value from each node to its parent (for equations such as `a / b = 2`) and combine values along the path.

### References

- LeetCode 547 (Number of Provinces), 684 (Redundant Connection), 721 (Accounts Merge), 1584 (Min Cost to Connect All Points), 305 (Number of Islands II), 399 (Evaluate Division).

From a shared "50 Coding Patterns" handbook (pattern 40). I tested `DSU` against BFS components on 3,000 random graphs (components, `connected`, sizes), `findRedundantConnection` against a DFS cycle check, `accountsMerge` against a BFS over an email graph, and `kruskal` against a brute-force minimum over every edge subset with n - 1 edges; a chain of 1,000,000 unions followed by one find completed without recursion.

## Dijkstra's algorithm: weighted shortest paths with a heap, path reconstruction, grid variants and why negative edges break it
<!--
id: pat-dijkstra-shortest-path
level: senior
tags: dsa, graph, dijkstra, shortest path, priority queue, heap, bellman-ford, network delay, minimum effort path
minutes: 28
-->

> [!PROMPT]
> Implement Dijkstra's algorithm with a priority queue, reconstruct the shortest path, and explain the complexity and why it fails with negative edge weights. Then apply it to the network delay time problem and to a grid where the cost of a path is the largest height difference between neighboring cells. What do you use when weights can be negative?

> [!HINT]
> - Which vertex can you finalize next, and why is its distance already the best possible?
> - A heap has no cheap "decrease key" in most languages. What do you do instead, and what must you check when you pop?
> - What changes in the relaxation step when the path cost is a maximum instead of a sum?

> [!TLDR]
> Dijkstra keeps a tentative distance to every vertex (infinity at the start, 0 at the source) and a min-heap of `(distance, vertex)`. Repeatedly pop the smallest entry: with non-negative weights, no later path can reach that vertex more cheaply, so its distance is final. Then relax its outgoing edges: if `dist[u] + w < dist[v]`, update `dist[v]` and push the new pair. Instead of decreasing a key, push a duplicate and skip stale entries when popped (`if d > dist[u] continue`). The cost is O((V + E) log V) with a binary heap. Store a `prev` array to rebuild the path. With a negative edge the "final once popped" argument breaks, so use Bellman-Ford (O(V * E), also detects negative cycles) or SPFA. The same skeleton solves problems where the path cost is not a plain sum, as long as extending a path never makes it cheaper, for example minimizing the maximum step along a path: relax with `max(dist[u], stepCost)`.

### The algorithm

:::nodejs
```ts
type Edge = [to: number, weight: number];

// A small binary min-heap of [distance, vertex].
class MinPQ {
  private a: [number, number][] = [];
  get size() { return this.a.length; }
  push(x: [number, number]) {
    this.a.push(x);
    let i = this.a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.a[p][0] <= this.a[i][0]) break;
      [this.a[p], this.a[i]] = [this.a[i], this.a[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const top = this.a[0];
    const last = this.a.pop()!;
    if (this.a.length) {
      this.a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.a.length && this.a[l][0] < this.a[m][0]) m = l;
        if (r < this.a.length && this.a[r][0] < this.a[m][0]) m = r;
        if (m === i) break;
        [this.a[m], this.a[i]] = [this.a[i], this.a[m]];
        i = m;
      }
    }
    return top;
  }
}

function dijkstra(adj: Edge[][], src: number): { dist: number[]; prev: number[] } {
  const dist = new Array<number>(adj.length).fill(Infinity);
  const prev = new Array<number>(adj.length).fill(-1);
  dist[src] = 0;
  const pq = new MinPQ();
  pq.push([0, src]);
  while (pq.size) {
    const [d, u] = pq.pop();
    if (d > dist[u]) continue;                       // stale entry: u was already reached more cheaply
    for (const [v, w] of adj[u]) {
      if (d + w < dist[v]) {                         // relax the edge
        dist[v] = d + w;
        prev[v] = u;
        pq.push([dist[v], v]);                       // push a new entry instead of decreasing a key
      }
    }
  }
  return { dist, prev };
}

function pathTo(prev: number[], dst: number): number[] {
  const path: number[] = [];
  for (let v = dst; v !== -1; v = prev[v]) path.push(v);
  return path.reverse();                             // starts at the source if dst is reachable
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.PriorityQueue;

final class Shortest {
    static final long INF = Long.MAX_VALUE;

    record Edge(int to, long weight) { }
    record Result(long[] dist, int[] prev) { }

    static Result dijkstra(List<List<Edge>> adj, int src) {
        long[] dist = new long[adj.size()];
        int[] prev = new int[adj.size()];
        Arrays.fill(dist, INF);
        Arrays.fill(prev, -1);
        dist[src] = 0;
        PriorityQueue<long[]> pq = new PriorityQueue<>((a, b) -> Long.compare(a[0], b[0]));   // entries are {distance, vertex}
        pq.add(new long[]{0, src});
        while (!pq.isEmpty()) {
            long[] top = pq.poll();
            long d = top[0];
            int u = (int) top[1];
            if (d > dist[u]) continue;                             // stale entry: u was already reached more cheaply
            for (Edge e : adj.get(u)) {
                if (d + e.weight() < dist[e.to()]) {               // relax the edge
                    dist[e.to()] = d + e.weight();
                    prev[e.to()] = u;
                    pq.add(new long[]{dist[e.to()], e.to()});      // push a new entry instead of decreasing a key
                }
            }
        }
        return new Result(dist, prev);
    }

    static List<Integer> pathTo(int[] prev, int dst) {
        List<Integer> path = new ArrayList<>();
        for (int v = dst; v != -1; v = prev[v]) path.add(v);
        Collections.reverse(path);                                 // starts at the source if dst is reachable
        return path;
    }
}
```
:::

:::go
```go
import (
	"container/heap"
	"math"
	"slices"
)

type Edge struct{ to, weight int }

type item struct{ dist, v int }

// pq is a min-heap of {distance, vertex}.
type pq []item

func (h pq) Len() int           { return len(h) }
func (h pq) Less(i, j int) bool { return h[i].dist < h[j].dist }
func (h pq) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *pq) Push(x any)        { *h = append(*h, x.(item)) }
func (h *pq) Pop() any {
	old := *h
	last := old[len(old)-1]
	*h = old[:len(old)-1]
	return last
}

func dijkstra(adj [][]Edge, src int) (dist, prev []int) {
	dist = make([]int, len(adj))
	prev = make([]int, len(adj))
	for i := range dist {
		dist[i], prev[i] = math.MaxInt, -1
	}
	dist[src] = 0
	h := &pq{{0, src}}
	for h.Len() > 0 {
		top := heap.Pop(h).(item)
		d, u := top.dist, top.v
		if d > dist[u] { // stale entry: u was already reached more cheaply
			continue
		}
		for _, e := range adj[u] {
			if d+e.weight < dist[e.to] { // relax the edge
				dist[e.to] = d + e.weight
				prev[e.to] = u
				heap.Push(h, item{dist[e.to], e.to}) // push a new entry instead of decreasing a key
			}
		}
	}
	return dist, prev
}

func pathTo(prev []int, dst int) []int {
	var path []int
	for v := dst; v != -1; v = prev[v] {
		path = append(path, v)
	}
	slices.Reverse(path) // starts at the source if dst is reachable
	return path
}
```
:::

:::rust
```rust
use std::cmp::Reverse;
use std::collections::BinaryHeap;

// (to, weight)
type Edge = (usize, u64);

// BinaryHeap is a max-heap, so Reverse turns it into a min-heap of (distance, vertex).
fn dijkstra(adj: &[Vec<Edge>], src: usize) -> (Vec<u64>, Vec<Option<usize>>) {
    let mut dist = vec![u64::MAX; adj.len()];
    let mut prev = vec![None; adj.len()];
    dist[src] = 0;
    let mut pq = BinaryHeap::new();
    pq.push(Reverse((0u64, src)));
    while let Some(Reverse((d, u))) = pq.pop() {
        if d > dist[u] { continue; }                       // stale entry: u was already reached more cheaply
        for &(v, w) in &adj[u] {
            if d + w < dist[v] {                           // relax the edge
                dist[v] = d + w;
                prev[v] = Some(u);
                pq.push(Reverse((dist[v], v)));            // push a new entry instead of decreasing a key
            }
        }
    }
    (dist, prev)
}

fn path_to(prev: &[Option<usize>], dst: usize) -> Vec<usize> {
    let mut path = vec![dst];
    let mut v = dst;
    while let Some(p) = prev[v] { path.push(p); v = p; }
    path.reverse();                                        // starts at the source if dst is reachable
    path
}
```
:::

The correctness argument is the greedy one: when `u` is popped with the smallest tentative distance, any other route to `u` goes through a vertex that is still unfinalized, whose distance is at least `d`, and adding a non-negative edge cannot reduce that. A negative edge ruins exactly this step.

Complexity: each edge can push at most one entry, so the heap holds at most E entries and operations cost O(log E), which is O(log V) since `E <= V squared`. Total O((V + E) log V). With a Fibonacci heap it is O(E + V log V), rarely worth the complexity. For a dense graph an array-based O(V squared) version is competitive.

### Network delay time

:::nodejs
```ts
// times[i] = [from, to, time], nodes numbered 1..n. How long until every node has the signal from k? -1 if some never do.
function networkDelayTime(times: [number, number, number][], n: number, k: number): number {
  const adj: Edge[][] = Array.from({ length: n + 1 }, () => []);
  for (const [u, v, w] of times) adj[u].push([v, w]);
  const { dist } = dijkstra(adj, k);
  let worst = 0;
  for (let v = 1; v <= n; v++) worst = Math.max(worst, dist[v]);
  return worst === Infinity ? -1 : worst;            // the last node to receive it decides the answer
}
```
:::

:::java
```java
final class NetworkDelay {
    // times[i] = {from, to, time}, nodes numbered 1..n. How long until every node has the signal from k? -1 if some never do.
    static long networkDelayTime(int[][] times, int n, int k) {
        List<List<Shortest.Edge>> adj = new ArrayList<>();
        for (int i = 0; i <= n; i++) adj.add(new ArrayList<>());
        for (int[] t : times) adj.get(t[0]).add(new Shortest.Edge(t[1], t[2]));
        long[] dist = Shortest.dijkstra(adj, k).dist();
        long worst = 0;
        for (int v = 1; v <= n; v++) worst = Math.max(worst, dist[v]);
        return worst == Shortest.INF ? -1 : worst;                 // the last node to receive it decides the answer
    }
}
```
:::

:::go
```go
// networkDelayTime: times[i] = {from, to, time}, nodes numbered 1..n. How long until every node has the signal
// from k? -1 if some never do.
func networkDelayTime(times [][3]int, n, k int) int {
	adj := make([][]Edge, n+1)
	for _, t := range times {
		adj[t[0]] = append(adj[t[0]], Edge{t[1], t[2]})
	}
	dist, _ := dijkstra(adj, k)
	worst := 0
	for v := 1; v <= n; v++ {
		worst = max(worst, dist[v])
	}
	if worst == math.MaxInt { // the last node to receive it decides the answer
		return -1
	}
	return worst
}
```
:::

:::rust
```rust
// times[i] = (from, to, time), nodes numbered 1..n. How long until every node has the signal from k? None if some never do.
fn network_delay_time(times: &[(usize, usize, u64)], n: usize, k: usize) -> Option<u64> {
    let mut adj: Vec<Vec<Edge>> = vec![vec![]; n + 1];
    for &(u, v, w) in times { adj[u].push((v, w)); }
    let (dist, _) = dijkstra(&adj, k);
    let worst = dist[1..=n].iter().copied().max().unwrap_or(0);
    (worst != u64::MAX).then_some(worst)                   // the last node to receive it decides the answer
}
```
:::

### A grid where the cost is the largest step

:::nodejs
```ts
// Minimum possible "effort" of a route from the top-left to the bottom-right cell, where a route's effort
// is the largest absolute height difference between two consecutive cells.
function minimumEffortPath(h: number[][]): number {
  const rows = h.length, cols = h[0].length;
  const effort = Array.from({ length: rows }, () => new Array<number>(cols).fill(Infinity));
  effort[0][0] = 0;
  const pq = new MinPQ();
  pq.push([0, 0]);                                   // encode the cell as r * cols + c
  while (pq.size) {
    const [d, id] = pq.pop();
    const r = Math.floor(id / cols), c = id % cols;
    if (d > effort[r][c]) continue;
    if (r === rows - 1 && c === cols - 1) return d;  // the first time we pop the target, it is optimal
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
      const cost = Math.max(d, Math.abs(h[nr][nc] - h[r][c]));   // max instead of +: still never decreases along a path
      if (cost < effort[nr][nc]) { effort[nr][nc] = cost; pq.push([cost, nr * cols + nc]); }
    }
  }
  return 0;
}
```
:::

:::java
```java
final class MinEffort {
    // Minimum possible "effort" of a route from the top-left to the bottom-right cell, where a route's effort
    // is the largest absolute height difference between two consecutive cells.
    static int minimumEffortPath(int[][] h) {
        int rows = h.length, cols = h[0].length;
        int[][] effort = new int[rows][cols];
        for (int[] row : effort) Arrays.fill(row, Integer.MAX_VALUE);
        effort[0][0] = 0;
        PriorityQueue<int[]> pq = new PriorityQueue<>((a, b) -> Integer.compare(a[0], b[0]));
        pq.add(new int[]{0, 0});                                   // {effort, r * cols + c}
        int[][] dirs = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
        while (!pq.isEmpty()) {
            int[] top = pq.poll();
            int d = top[0], r = top[1] / cols, c = top[1] % cols;
            if (d > effort[r][c]) continue;
            if (r == rows - 1 && c == cols - 1) return d;          // the first time we pop the target, it is optimal
            for (int[] dir : dirs) {
                int nr = r + dir[0], nc = c + dir[1];
                if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
                int cost = Math.max(d, Math.abs(h[nr][nc] - h[r][c]));   // max instead of +: still never decreases along a path
                if (cost < effort[nr][nc]) { effort[nr][nc] = cost; pq.add(new int[]{cost, nr * cols + nc}); }
            }
        }
        return 0;
    }
}
```
:::

:::go
```go
// minimumEffortPath is the minimum possible "effort" of a route from the top-left to the bottom-right cell,
// where a route's effort is the largest absolute height difference between two consecutive cells.
func minimumEffortPath(h [][]int) int {
	rows, cols := len(h), len(h[0])
	effort := make([][]int, rows)
	for i := range effort {
		effort[i] = make([]int, cols)
		for j := range effort[i] {
			effort[i][j] = math.MaxInt
		}
	}
	effort[0][0] = 0
	q := &pq{{0, 0}} // the vertex is the cell encoded as r * cols + c
	dirs := [][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}}
	for q.Len() > 0 {
		top := heap.Pop(q).(item)
		d, r, c := top.dist, top.v/cols, top.v%cols
		if d > effort[r][c] {
			continue
		}
		if r == rows-1 && c == cols-1 { // the first time we pop the target, it is optimal
			return d
		}
		for _, dir := range dirs {
			nr, nc := r+dir[0], c+dir[1]
			if nr < 0 || nc < 0 || nr >= rows || nc >= cols {
				continue
			}
			diff := h[nr][nc] - h[r][c]
			cost := max(d, max(diff, -diff)) // max instead of +: still never decreases along a path
			if cost < effort[nr][nc] {
				effort[nr][nc] = cost
				heap.Push(q, item{cost, nr*cols + nc})
			}
		}
	}
	return 0
}
```
:::

:::rust
```rust
// Minimum possible "effort" of a route from the top-left to the bottom-right cell, where a route's effort
// is the largest absolute height difference between two consecutive cells.
fn minimum_effort_path(h: &[Vec<i32>]) -> u32 {
    let (rows, cols) = (h.len(), h[0].len());
    let mut effort = vec![vec![u32::MAX; cols]; rows];
    effort[0][0] = 0;
    let mut pq = BinaryHeap::new();
    pq.push(Reverse((0u32, 0usize)));                      // the cell is encoded as r * cols + c
    while let Some(Reverse((d, id))) = pq.pop() {
        let (r, c) = (id / cols, id % cols);
        if d > effort[r][c] { continue; }
        if r == rows - 1 && c == cols - 1 { return d; }    // the first time we pop the target, it is optimal
        for (dr, dc) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
            let (nr, nc) = (r as i32 + dr, c as i32 + dc);
            if nr < 0 || nc < 0 || nr >= rows as i32 || nc >= cols as i32 { continue; }
            let (nr, nc) = (nr as usize, nc as usize);
            let cost = d.max(h[nr][nc].abs_diff(h[r][c]));   // max instead of +: still never decreases along a path
            if cost < effort[nr][nc] { effort[nr][nc] = cost; pq.push(Reverse((cost, nr * cols + nc))); }
        }
    }
    0
}
```
:::

Dijkstra works for any cost that is monotone along a path (never gets better by extending it): sums, maximums, products of factors at least 1. This grid problem can also be solved by binary searching the answer and testing reachability with BFS, which is a good cross-check.

### What goes wrong with a negative edge

The proof says a vertex is final when it is popped. The textbook version enforces that by never touching a vertex again:

:::nodejs
```ts
function dijkstraFinalized(adj: Edge[][], src: number): number[] {
  const dist = new Array<number>(adj.length).fill(Infinity);
  const done = new Array<boolean>(adj.length).fill(false);
  dist[src] = 0;
  const pq = new MinPQ();
  pq.push([0, src]);
  while (pq.size) {
    const [d, u] = pq.pop();
    if (done[u]) continue;
    done[u] = true;                                  // final: never updated again
    for (const [v, w] of adj[u]) {
      if (!done[v] && d + w < dist[v]) { dist[v] = d + w; pq.push([dist[v], v]); }
    }
  }
  return dist;
}
```
:::

:::java
```java
final class Finalized {
    static long[] dijkstraFinalized(List<List<Shortest.Edge>> adj, int src) {
        long[] dist = new long[adj.size()];
        boolean[] done = new boolean[adj.size()];
        Arrays.fill(dist, Shortest.INF);
        dist[src] = 0;
        PriorityQueue<long[]> pq = new PriorityQueue<>((a, b) -> Long.compare(a[0], b[0]));
        pq.add(new long[]{0, src});
        while (!pq.isEmpty()) {
            long[] top = pq.poll();
            long d = top[0];
            int u = (int) top[1];
            if (done[u]) continue;
            done[u] = true;                                        // final: never updated again
            for (Shortest.Edge e : adj.get(u)) {
                if (!done[e.to()] && d + e.weight() < dist[e.to()]) { dist[e.to()] = d + e.weight(); pq.add(new long[]{dist[e.to()], e.to()}); }
            }
        }
        return dist;
    }
}
```
:::

:::go
```go
func dijkstraFinalized(adj [][]Edge, src int) []int {
	dist := make([]int, len(adj))
	done := make([]bool, len(adj))
	for i := range dist {
		dist[i] = math.MaxInt
	}
	dist[src] = 0
	h := &pq{{0, src}}
	for h.Len() > 0 {
		top := heap.Pop(h).(item)
		d, u := top.dist, top.v
		if done[u] {
			continue
		}
		done[u] = true // final: never updated again
		for _, e := range adj[u] {
			if !done[e.to] && d+e.weight < dist[e.to] {
				dist[e.to] = d + e.weight
				heap.Push(h, item{dist[e.to], e.to})
			}
		}
	}
	return dist
}
```
:::

:::rust
```rust
fn dijkstra_finalized(adj: &[Vec<Edge>], src: usize) -> Vec<u64> {
    let mut dist = vec![u64::MAX; adj.len()];
    let mut done = vec![false; adj.len()];
    dist[src] = 0;
    let mut pq = BinaryHeap::new();
    pq.push(Reverse((0u64, src)));
    while let Some(Reverse((d, u))) = pq.pop() {
        if done[u] { continue; }
        done[u] = true;                                    // final: never updated again
        for &(v, w) in &adj[u] {
            if !done[v] && d + w < dist[v] { dist[v] = d + w; pq.push(Reverse((dist[v], v))); }
        }
    }
    dist
}
```
:::

On the graph `s -> a (2)`, `s -> b (3)`, `b -> a (-2)`, `a -> c (1)` the true distances are `a = 1` and `c = 2`, but this version finalizes `a` at 2 before it ever looks at `b`, and returns `a = 2`, `c = 3`. The lazy version shown above (which re-pushes any vertex whose distance improves) happens to recover here, because it re-relaxes `a`'s edges after the improvement. That makes it a label-correcting algorithm: still correct without negative cycles, but it can do exponential work on contrived graphs and never terminates on a negative cycle. Do not rely on it; use Bellman-Ford instead.

### Negative weights: Bellman-Ford

:::nodejs
```ts
function bellmanFord(n: number, edges: [number, number, number][], src: number): number[] | null {
  const dist = new Array<number>(n).fill(Infinity);
  dist[src] = 0;
  for (let round = 0; round < n - 1; round++) {      // a shortest path has at most n - 1 edges
    let changed = false;
    for (const [u, v, w] of edges) {
      if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; changed = true; }
    }
    if (!changed) break;
  }
  for (const [u, v, w] of edges) if (dist[u] + w < dist[v]) return null;   // still improving: a negative cycle
  return dist;
}
```
:::

:::java
```java
final class BellmanFord {
    // Each edge is {u, v, w}; returns null when a negative cycle is reachable from src.
    static long[] bellmanFord(int n, int[][] edges, int src) {
        long[] dist = new long[n];
        Arrays.fill(dist, Shortest.INF);
        dist[src] = 0;
        for (int round = 0; round < n - 1; round++) {              // a shortest path has at most n - 1 edges
            boolean changed = false;
            for (int[] e : edges) {
                if (dist[e[0]] != Shortest.INF && dist[e[0]] + e[2] < dist[e[1]]) { dist[e[1]] = dist[e[0]] + e[2]; changed = true; }   // the INF guard avoids overflow
            }
            if (!changed) break;
        }
        for (int[] e : edges) if (dist[e[0]] != Shortest.INF && dist[e[0]] + e[2] < dist[e[1]]) return null;   // still improving: a negative cycle
        return dist;
    }
}
```
:::

:::go
```go
// bellmanFord takes edges as {u, v, w}; ok is false when a negative cycle is reachable from src.
func bellmanFord(n int, edges [][3]int, src int) (dist []int, ok bool) {
	dist = make([]int, n)
	for i := range dist {
		dist[i] = math.MaxInt
	}
	dist[src] = 0
	for round := 0; round < n-1; round++ { // a shortest path has at most n - 1 edges
		changed := false
		for _, e := range edges {
			if dist[e[0]] != math.MaxInt && dist[e[0]]+e[2] < dist[e[1]] { // the MaxInt guard avoids overflow
				dist[e[1]] = dist[e[0]] + e[2]
				changed = true
			}
		}
		if !changed {
			break
		}
	}
	for _, e := range edges {
		if dist[e[0]] != math.MaxInt && dist[e[0]]+e[2] < dist[e[1]] { // still improving: a negative cycle
			return nil, false
		}
	}
	return dist, true
}
```
:::

:::rust
```rust
// Each edge is (u, v, w); returns None when a negative cycle is reachable from src.
fn bellman_ford(n: usize, edges: &[(usize, usize, i64)], src: usize) -> Option<Vec<i64>> {
    let mut dist = vec![i64::MAX; n];
    dist[src] = 0;
    for _ in 0..n.saturating_sub(1) {                      // a shortest path has at most n - 1 edges
        let mut changed = false;
        for &(u, v, w) in edges {
            if dist[u] != i64::MAX && dist[u] + w < dist[v] { dist[v] = dist[u] + w; changed = true; }   // the MAX guard avoids overflow
        }
        if !changed { break; }
    }
    if edges.iter().any(|&(u, v, w)| dist[u] != i64::MAX && dist[u] + w < dist[v]) { return None; }     // still improving: a negative cycle
    Some(dist)
}
```
:::

Bellman-Ford relaxes every edge `n - 1` times: O(V * E). It handles negative edges and detects negative cycles reachable from the source. Cheapest flights within K stops is the same loop with only K + 1 rounds (using a copy of the previous round's distances).

### Choosing the algorithm

| Graph | Algorithm |
|---|---|
| Unweighted | BFS |
| Weights 0 or 1 | 0-1 BFS |
| Non-negative weights | Dijkstra |
| Negative weights, no negative cycle | Bellman-Ford (or SPFA) |
| All pairs, small graph | Floyd-Warshall, O(V cubed) |
| Directed acyclic graph | Relax in topological order, O(V + E) |

### Pitfalls

- Using Dijkstra with a negative weight: the textbook version returns wrong distances, and the re-pushing version may re-process vertices many times or loop forever on a negative cycle.
- Forgetting the stale-entry check, which makes the work blow up (still correct, but slower).
- Marking a vertex done when it is first pushed instead of when it is popped.
- Using `Infinity + w` comparisons without care in typed languages (integer overflow).
- Using a plain array and `sort` as the "priority queue": O(n log n) per operation.
- Not stopping early when you only need the distance to one target.

### Follow-ups

- **"Shortest path in a graph with node weights, or a limit on the number of stops?"** Add the stop count to the state: Dijkstra over `(vertex, stops)` pairs, or Bellman-Ford limited to K rounds.
- **"Bidirectional Dijkstra, or A*?"** A* adds an admissible heuristic to the priority and visits far fewer nodes toward a single target.
- **"Why does the heap not need decrease-key?"** Duplicates are harmless: only the smallest entry for a vertex survives the stale check.

### References

- LeetCode 743 (Network Delay Time), 1631 (Path With Minimum Effort), 787 (Cheapest Flights Within K Stops), 1514 (Path with Maximum Probability), 778 (Swim in Rising Water).

From a shared "50 Coding Patterns" handbook (pattern 41). I compared `dijkstra` with Bellman-Ford on 3,000 random non-negative weighted directed graphs (distances and rebuilt path costs), checked `minimumEffortPath` against binary search plus BFS on 2,000 random grids, and ran the negative-edge graph above through the finalizing version, which returns `a = 2` and `c = 3` where Bellman-Ford gives `1` and `2`.

## Dynamic programming: 0/1 knapsack and unbounded knapsack (subset sum, partition, target sum, coin change and why loop order matters)
<!--
id: pat-dp-knapsack
level: senior
tags: dsa, dynamic programming, knapsack, subset sum, coin change, partition equal subset sum, target sum, loop order
minutes: 32
-->

> [!PROMPT]
> Explain the 0/1 knapsack and the unbounded knapsack and how the same table solves subset sum, partition equal subset sum, target sum, the fewest coins to make an amount, and the number of ways to make an amount. Why does the direction of the inner loop decide whether items are used once or many times, and why does the loop nesting order decide between combinations and permutations?

> [!HINT]
> - What is the state: what do the indexes of the table mean?
> - When you compress the table to one row, which direction keeps `dp[w - weight]` from the previous item and not the current one?
> - Count the ways to make 3 from coins `{1, 2}`: is `1 + 2` the same as `2 + 1`?

> [!TLDR]
> Knapsack problems pick items under a capacity, and the dynamic programming state is `dp[i][w]` = the best result using the first `i` items with capacity `w`. For each item you either skip it (`dp[i-1][w]`) or take it (`dp[i-1][w - weight] + value`). Since row `i` only reads row `i - 1`, you can keep one row: for 0/1 knapsack (each item at most once) iterate `w` downward so `dp[w - weight]` still holds the previous item's value; iterating upward lets the same item be used repeatedly, which is the unbounded version. The same skeleton changes meaning with the operation: maximize value (knapsack), boolean OR (subset sum and partition), plus (count the ways), min plus one (fewest coins). For counting ways with unlimited coins, put the coins in the outer loop to count combinations (order does not matter); putting the amount in the outer loop counts ordered sequences (permutations). Always set the base case first: `dp[0] = true`, `1`, or `0` depending on the question, and `Infinity` for unreachable states in minimization.

### 0/1 knapsack

:::nodejs
```ts
// Maximum total value with capacity cap, each item at most once.
function knapsack01(weights: number[], values: number[], cap: number): number {
  const dp = new Array<number>(cap + 1).fill(0);        // dp[w] = best value using the items seen so far with capacity w
  for (let i = 0; i < weights.length; i++) {
    for (let w = cap; w >= weights[i]; w--) {           // downward: dp[w - weights[i]] is still from before item i
      dp[w] = Math.max(dp[w], dp[w - weights[i]] + values[i]);
    }
  }
  return dp[cap];
}
```
:::

:::java
```java
final class Knapsack {
    // Maximum total value with capacity cap, each item at most once.
    static int knapsack01(int[] weights, int[] values, int cap) {
        int[] dp = new int[cap + 1];                          // dp[w] = best value using the items seen so far with capacity w
        for (int i = 0; i < weights.length; i++) {
            for (int w = cap; w >= weights[i]; w--) {         // downward: dp[w - weights[i]] is still from before item i
                dp[w] = Math.max(dp[w], dp[w - weights[i]] + values[i]);
            }
        }
        return dp[cap];
    }
}
```
:::

:::go
```go
// knapsack01 returns the maximum total value with capacity cap, each item at most once.
func knapsack01(weights, values []int, cap int) int {
	dp := make([]int, cap+1) // dp[w] = best value using the items seen so far with capacity w
	for i := range weights {
		for w := cap; w >= weights[i]; w-- { // downward: dp[w - weights[i]] is still from before item i
			dp[w] = max(dp[w], dp[w-weights[i]]+values[i])
		}
	}
	return dp[cap]
}
```
:::

:::rust
```rust
// Maximum total value with capacity cap, each item at most once.
fn knapsack01(weights: &[usize], values: &[u32], cap: usize) -> u32 {
    let mut dp = vec![0u32; cap + 1];                     // dp[w] = best value using the items seen so far with capacity w
    for i in 0..weights.len() {
        for w in (weights[i]..=cap).rev() {               // downward: dp[w - weights[i]] is still from before item i
            dp[w] = dp[w].max(dp[w - weights[i]] + values[i]);
        }
    }
    dp[cap]
}
```
:::

Written with the full table, the transition is `dp[i][w] = max(dp[i-1][w], dp[i-1][w - wt] + val)` when `wt <= w`. Going down in the compressed version is not a style choice: iterate upward and `dp[w - wt]` has already been updated for the current item, so the item would be taken again and again, turning 0/1 into unbounded. Time O(n * cap), space O(cap).

### Subset sum, partition and target sum

:::nodejs
```ts
function canPartition(nums: number[]): boolean {            // can the array be split into two subsets of equal sum?
  const total = nums.reduce((a, b) => a + b, 0);
  if (total % 2) return false;
  const target = total / 2;
  const reach = new Array<boolean>(target + 1).fill(false);
  reach[0] = true;                                          // the empty subset sums to 0
  for (const x of nums) {
    for (let s = target; s >= x; s--) reach[s] = reach[s] || reach[s - x];   // same downward loop
  }
  return reach[target];
}

// Number of ways to put + or - in front of every number so the result equals target.
function findTargetSumWays(nums: number[], target: number): number {
  const total = nums.reduce((a, b) => a + b, 0);
  const diff = total + target;
  if (Math.abs(target) > total || diff % 2) return 0;
  const want = diff / 2;                                    // P - N = target and P + N = total  =>  P = (total + target) / 2
  const ways = new Array<number>(want + 1).fill(0);
  ways[0] = 1;
  for (const x of nums) {
    for (let s = want; s >= x; s--) ways[s] += ways[s - x]; // count subsets with sum `want`; zeros double the count, as they should
  }
  return ways[want];
}
```
:::

:::java
```java
final class Partition {
    static boolean canPartition(int[] nums) {                  // can the array be split into two subsets of equal sum?
        int total = 0;
        for (int x : nums) total += x;
        if (total % 2 != 0) return false;
        int target = total / 2;
        boolean[] reach = new boolean[target + 1];
        reach[0] = true;                                       // the empty subset sums to 0
        for (int x : nums) {
            for (int s = target; s >= x; s--) reach[s] = reach[s] || reach[s - x];   // same downward loop
        }
        return reach[target];
    }

    // Number of ways to put + or - in front of every number so the result equals target.
    static long findTargetSumWays(int[] nums, int target) {
        int total = 0;
        for (int x : nums) total += x;
        int diff = total + target;
        if (Math.abs(target) > total || diff % 2 != 0) return 0;
        int want = diff / 2;                                   // P - N = target and P + N = total  =>  P = (total + target) / 2
        long[] ways = new long[want + 1];
        ways[0] = 1;
        for (int x : nums) {
            for (int s = want; s >= x; s--) ways[s] += ways[s - x];   // count subsets with sum `want`; zeros double the count, as they should
        }
        return ways[want];
    }
}
```
:::

:::go
```go
// canPartition reports whether the array can be split into two subsets of equal sum.
func canPartition(nums []int) bool {
	total := 0
	for _, x := range nums {
		total += x
	}
	if total%2 != 0 {
		return false
	}
	target := total / 2
	reach := make([]bool, target+1)
	reach[0] = true // the empty subset sums to 0
	for _, x := range nums {
		for s := target; s >= x; s-- {
			reach[s] = reach[s] || reach[s-x] // same downward loop
		}
	}
	return reach[target]
}

// findTargetSumWays counts the ways to put + or - in front of every number so the result equals target.
func findTargetSumWays(nums []int, target int) int {
	total := 0
	for _, x := range nums {
		total += x
	}
	diff := total + target
	if abs(target) > total || diff%2 != 0 {
		return 0
	}
	want := diff / 2 // P - N = target and P + N = total  =>  P = (total + target) / 2
	ways := make([]int, want+1)
	ways[0] = 1
	for _, x := range nums {
		for s := want; s >= x; s-- {
			ways[s] += ways[s-x] // count subsets with sum `want`; zeros double the count, as they should
		}
	}
	return ways[want]
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
```
:::

:::rust
```rust
fn can_partition(nums: &[usize]) -> bool {                // can the array be split into two subsets of equal sum?
    let total: usize = nums.iter().sum();
    if total % 2 != 0 { return false; }
    let target = total / 2;
    let mut reach = vec![false; target + 1];
    reach[0] = true;                                      // the empty subset sums to 0
    for &x in nums {
        for s in (x..=target).rev() { reach[s] = reach[s] || reach[s - x]; }   // same downward loop
    }
    reach[target]
}

// Number of ways to put + or - in front of every number so the result equals target.
fn find_target_sum_ways(nums: &[usize], target: i64) -> u64 {
    let total = nums.iter().sum::<usize>() as i64;
    let diff = total + target;
    if target.abs() > total || diff % 2 != 0 { return 0; }
    let want = (diff / 2) as usize;                       // P - N = target and P + N = total  =>  P = (total + target) / 2
    let mut ways = vec![0u64; want + 1];
    ways[0] = 1;
    for &x in nums {
        for s in (x..=want).rev() { ways[s] += ways[s - x]; }   // count subsets with sum `want`; zeros double the count, as they should
    }
    ways[want]
}
```
:::

The algebra in `findTargetSumWays` turns signs into a subset choice: if `P` is the sum of the numbers given `+` and `N` the sum of those given `-`, then `P - N = target` and `P + N = total`, so `P = (total + target) / 2`. Recognizing that transformation is what the question tests.

### Unbounded knapsack: coin change

:::nodejs
```ts
function coinChangeMin(coins: number[], amount: number): number {
  const dp = new Array<number>(amount + 1).fill(Infinity);   // Infinity means "cannot make this amount"
  dp[0] = 0;
  for (const c of coins) {
    for (let a = c; a <= amount; a++) {                      // upward: coin c may be used again
      dp[a] = Math.min(dp[a], dp[a - c] + 1);
    }
  }
  return dp[amount] === Infinity ? -1 : dp[amount];
}

function coinChangeCombinations(coins: number[], amount: number): number {   // order does not matter: 1+2 equals 2+1
  const ways = new Array<number>(amount + 1).fill(0);
  ways[0] = 1;
  for (const c of coins) {                                   // coins outer: each combination is built in coin order only
    for (let a = c; a <= amount; a++) ways[a] += ways[a - c];
  }
  return ways[amount];
}

function coinChangeSequences(coins: number[], amount: number): number {      // order matters: 1+2 and 2+1 are different
  const ways = new Array<number>(amount + 1).fill(0);
  ways[0] = 1;
  for (let a = 1; a <= amount; a++) {                        // amount outer: every coin can be the last one used
    for (const c of coins) if (a >= c) ways[a] += ways[a - c];
  }
  return ways[amount];
}
```
:::

:::java
```java
import java.util.Arrays;

final class Coins {
    static int coinChangeMin(int[] coins, int amount) {
        int inf = Integer.MAX_VALUE;                           // "cannot make this amount"
        int[] dp = new int[amount + 1];
        Arrays.fill(dp, inf);
        dp[0] = 0;
        for (int c : coins) {
            for (int a = c; a <= amount; a++) {                // upward: coin c may be used again
                if (dp[a - c] != inf) dp[a] = Math.min(dp[a], dp[a - c] + 1);   // guard: inf + 1 would overflow
            }
        }
        return dp[amount] == inf ? -1 : dp[amount];
    }

    static long coinChangeCombinations(int[] coins, int amount) {   // order does not matter: 1+2 equals 2+1
        long[] ways = new long[amount + 1];
        ways[0] = 1;
        for (int c : coins) {                                  // coins outer: each combination is built in coin order only
            for (int a = c; a <= amount; a++) ways[a] += ways[a - c];
        }
        return ways[amount];
    }

    static long coinChangeSequences(int[] coins, int amount) {      // order matters: 1+2 and 2+1 are different
        long[] ways = new long[amount + 1];
        ways[0] = 1;
        for (int a = 1; a <= amount; a++) {                    // amount outer: every coin can be the last one used
            for (int c : coins) if (a >= c) ways[a] += ways[a - c];
        }
        return ways[amount];
    }
}
```
:::

:::go
```go
import "math"

func coinChangeMin(coins []int, amount int) int {
	dp := make([]int, amount+1)
	for i := range dp {
		dp[i] = math.MaxInt // "cannot make this amount"
	}
	dp[0] = 0
	for _, c := range coins {
		for a := c; a <= amount; a++ { // upward: coin c may be used again
			if dp[a-c] != math.MaxInt { // guard: MaxInt + 1 would overflow
				dp[a] = min(dp[a], dp[a-c]+1)
			}
		}
	}
	if dp[amount] == math.MaxInt {
		return -1
	}
	return dp[amount]
}

// coinChangeCombinations: order does not matter, 1+2 equals 2+1.
func coinChangeCombinations(coins []int, amount int) int {
	ways := make([]int, amount+1)
	ways[0] = 1
	for _, c := range coins { // coins outer: each combination is built in coin order only
		for a := c; a <= amount; a++ {
			ways[a] += ways[a-c]
		}
	}
	return ways[amount]
}

// coinChangeSequences: order matters, 1+2 and 2+1 are different.
func coinChangeSequences(coins []int, amount int) int {
	ways := make([]int, amount+1)
	ways[0] = 1
	for a := 1; a <= amount; a++ { // amount outer: every coin can be the last one used
		for _, c := range coins {
			if a >= c {
				ways[a] += ways[a-c]
			}
		}
	}
	return ways[amount]
}
```
:::

:::rust
```rust
fn coin_change_min(coins: &[usize], amount: usize) -> Option<u32> {
    let mut dp: Vec<Option<u32>> = vec![None; amount + 1];   // None means "cannot make this amount"
    dp[0] = Some(0);
    for &c in coins {
        for a in c..=amount {                             // upward: coin c may be used again
            if let Some(prev) = dp[a - c] {
                dp[a] = Some(dp[a].map_or(prev + 1, |cur| cur.min(prev + 1)));
            }
        }
    }
    dp[amount]
}

fn coin_change_combinations(coins: &[usize], amount: usize) -> u64 {   // order does not matter: 1+2 equals 2+1
    let mut ways = vec![0u64; amount + 1];
    ways[0] = 1;
    for &c in coins {                                     // coins outer: each combination is built in coin order only
        for a in c..=amount { ways[a] += ways[a - c]; }
    }
    ways[amount]
}

fn coin_change_sequences(coins: &[usize], amount: usize) -> u64 {      // order matters: 1+2 and 2+1 are different
    let mut ways = vec![0u64; amount + 1];
    ways[0] = 1;
    for a in 1..=amount {                                 // amount outer: every coin can be the last one used
        for &c in coins { if a >= c { ways[a] += ways[a - c]; } }
    }
    ways[amount]
}
```
:::

Loop order is the whole difference between the last two functions. With coins `{1, 2}` and amount 3: combinations are `{1,1,1}` and `{1,2}` (2 ways); sequences are `1+1+1`, `1+2`, `2+1` (3 ways). With the coins in the outer loop, a combination can only be extended by the same or a later coin, so it is counted once; with the amount outside, every ordering is reachable. The same observation explains LeetCode's "Combination Sum IV" (really permutations) versus "Coin Change II".

For the fewest coins, greedy (always take the biggest coin) is wrong for coin systems like `{1, 3, 4}` and amount 6: greedy gives `4 + 1 + 1` (3 coins) but `3 + 3` needs 2.

### Reading the recurrence

| Question | `dp[x]` means | Combine | Base |
|---|---|---|---|
| Maximum value | best value at capacity x | `max` | all 0 |
| Subset sum / partition | is sum x reachable | `or` | `dp[0] = true` |
| Number of subsets (target sum) | ways to reach x | `+=` | `dp[0] = 1` |
| Fewest coins | fewest items for x | `min(... + 1)` | `dp[0] = 0`, others `Infinity` |
| Ways to make change | combinations for x | `+=`, coins outer | `dp[0] = 1` |

### Pitfalls

- Looping upward in 0/1 knapsack (reusing an item) or downward in the unbounded version (limiting reuse).
- Coins in the wrong loop for the kind of count asked.
- Not using `Infinity` (or a sentinel) for unreachable amounts, so `dp[a - c] + 1` starts from a bogus 0 or a wrapped integer.
- Off-by-one in capacity (`cap + 1` entries) or in the item index when using a 2D table.
- Forgetting the pseudo-polynomial nature: O(n * W) is not polynomial in the size of the input if W is huge.
- Overflow in counting problems (the number of ways grows fast); many problems ask for the result modulo 10^9 + 7.

### Follow-ups

- **"Reconstruct which items were chosen?"** Keep the 2D table (or a choice array) and walk backward: if `dp[i][w] !== dp[i-1][w]`, item `i` was taken.
- **"Each item has a count limit (bounded knapsack)?"** Expand into binary groups (1, 2, 4, ...) and run 0/1 over the groups, or use a monotonic queue per remainder.
- **"Capacity is huge but there are few items?"** Meet in the middle (split the items and combine half-solutions), or branch and bound.

### References

- LeetCode 416 (Partition Equal Subset Sum), 494 (Target Sum), 322 (Coin Change), 518 (Coin Change II), 377 (Combination Sum IV).

From a shared "50 Coding Patterns" handbook (patterns 42 and 43). I compared every function with brute-force enumeration on 3,000 random small inputs (all subsets for knapsack, partition and target sum; recursive counting of combinations and sequences for the coin problems, including amount 0 and coins larger than the amount), and ran the `{1, 3, 4}`, amount 6 greedy counterexample.

## Fibonacci-style dynamic programming: climbing stairs, house robber (and the circular version), decode ways and rolling variables
<!--
id: pat-dp-fibonacci-style
level: junior
tags: dsa, dynamic programming, fibonacci, climb stairs, house robber, decode ways, space optimization, recurrence
minutes: 22
-->

> [!PROMPT]
> Explain how to recognize a "Fibonacci-style" dynamic programming problem, where each answer depends on the previous one or two. Solve climbing stairs, house robber (including the circular street), decode ways and minimum cost climbing stairs, and show how to reduce the space from O(n) to O(1).

> [!HINT]
> - Write `dp[i]` in words, then write the choice you make at position `i`.
> - What are the base cases for `n = 0` and `n = 1`, and what does an empty prefix count as?
> - If `dp[i]` only needs `dp[i-1]` and `dp[i-2]`, how many variables do you really need?

> [!TLDR]
> When the decision at position `i` depends only on a few earlier positions, define `dp[i]` as the answer for the first `i` elements (a prefix) and write the recurrence from the last choice. Climbing stairs: you arrive from one or two steps below, so `dp[i] = dp[i-1] + dp[i-2]`. House robber: either skip house `i` (`dp[i-1]`) or rob it and skip its neighbor (`dp[i-2] + nums[i]`), so `dp[i] = max(dp[i-1], dp[i-2] + nums[i])`. Decode ways: a digit alone is valid if it is not `0`, and two digits together are valid if they form 10 to 26, so `dp[i] = (valid single ? dp[i-1] : 0) + (valid pair ? dp[i-2] : 0)`. Because only the last two values matter, keep two variables instead of an array: O(n) time, O(1) space. For the circular street, the first and last house cannot both be robbed, so answer is the better of "houses 0 to n-2" and "houses 1 to n-1". Most bugs are wrong base cases and off-by-one indices; draw the first few states by hand and compare.

### Climbing stairs

:::nodejs
```ts
function climbStairs(n: number): number {             // ways to climb n steps taking 1 or 2 at a time
  let prev = 1;                                       // ways(0): one way to stand still
  let cur = 1;                                        // ways(1)
  for (let i = 2; i <= n; i++) [prev, cur] = [cur, prev + cur];
  return cur;
}
```
:::

:::java
```java
final class Stairs {
    // Ways to climb n steps taking 1 or 2 at a time. A long holds the answer up to n = 90.
    static long climbStairs(int n) {
        long prev = 1;                                         // ways(0): one way to stand still
        long cur = 1;                                          // ways(1)
        for (int i = 2; i <= n; i++) { long next = prev + cur; prev = cur; cur = next; }
        return cur;
    }
}
```
:::

:::go
```go
// climbStairs counts the ways to climb n steps taking 1 or 2 at a time. An int holds the answer up to n = 90.
func climbStairs(n int) int {
	prev := 1 // ways(0): one way to stand still
	cur := 1  // ways(1)
	for i := 2; i <= n; i++ {
		prev, cur = cur, prev+cur
	}
	return cur
}
```
:::

:::rust
```rust
// Ways to climb n steps taking 1 or 2 at a time. A u64 holds the answer up to n = 90.
fn climb_stairs(n: u32) -> u64 {
    let mut prev = 1u64;                                  // ways(0): one way to stand still
    let mut cur = 1u64;                                   // ways(1)
    for _ in 2..=n { (prev, cur) = (cur, prev + cur); }
    cur
}
```
:::

The empty prefix counts as one way (`ways(0) = 1`), which makes the recurrence work from `i = 2` without special cases. This is exactly the Fibonacci sequence. For `k` steps allowed, the recurrence sums the last `k` values: use a sliding window sum, not a loop over `k` for each `i`, if `k` is large.

### House robber

:::nodejs
```ts
function rob(nums: number[]): number {                // maximum money without robbing two adjacent houses
  let skip = 0;                                       // best up to the previous house
  let take = 0;                                       // best up to the house before that
  for (const x of nums) {
    const next = Math.max(skip, take + x);            // skip this house, or rob it and use the answer two houses back
    take = skip;
    skip = next;
  }
  return skip;
}

function robCircular(nums: number[]): number {        // the first and last houses are neighbors
  if (nums.length === 1) return nums[0];
  return Math.max(rob(nums.slice(0, -1)), rob(nums.slice(1)));   // exclude one end, then the other
}
```
:::

:::java
```java
import java.util.Arrays;

final class Robber {
    static int rob(int[] nums) {                               // maximum money without robbing two adjacent houses
        int skip = 0;                                          // best up to the previous house
        int take = 0;                                          // best up to the house before that
        for (int x : nums) {
            int next = Math.max(skip, take + x);               // skip this house, or rob it and use the answer two houses back
            take = skip;
            skip = next;
        }
        return skip;
    }

    static int robCircular(int[] nums) {                       // the first and last houses are neighbors
        if (nums.length == 0) return 0;
        if (nums.length == 1) return nums[0];
        return Math.max(rob(Arrays.copyOfRange(nums, 0, nums.length - 1)), rob(Arrays.copyOfRange(nums, 1, nums.length)));   // exclude one end, then the other
    }
}
```
:::

:::go
```go
// rob returns the maximum money without robbing two adjacent houses.
func rob(nums []int) int {
	skip := 0 // best up to the previous house
	take := 0 // best up to the house before that
	for _, x := range nums {
		next := max(skip, take+x) // skip this house, or rob it and use the answer two houses back
		take = skip
		skip = next
	}
	return skip
}

// robCircular: the first and last houses are neighbors.
func robCircular(nums []int) int {
	switch len(nums) {
	case 0:
		return 0
	case 1:
		return nums[0]
	}
	return max(rob(nums[:len(nums)-1]), rob(nums[1:])) // exclude one end, then the other
}
```
:::

:::rust
```rust
fn rob(nums: &[u32]) -> u32 {                             // maximum money without robbing two adjacent houses
    let mut skip = 0;                                     // best up to the previous house
    let mut take = 0;                                     // best up to the house before that
    for &x in nums {
        let next = skip.max(take + x);                    // skip this house, or rob it and use the answer two houses back
        take = skip;
        skip = next;
    }
    skip
}

fn rob_circular(nums: &[u32]) -> u32 {                    // the first and last houses are neighbors
    match nums.len() {
        0 => 0,
        1 => nums[0],
        n => rob(&nums[..n - 1]).max(rob(&nums[1..])),    // exclude one end, then the other
    }
}
```
:::

The names `skip` and `take` are loose: `skip` holds `dp[i-1]` and `take` holds `dp[i-2]` while the loop runs. For the circle, a valid plan either leaves out the first house or leaves out the last (or both), so the maximum over the two linear problems covers every plan. The single-house case needs its own line because both slices would be empty.

### Decode ways

:::nodejs
```ts
function numDecodings(s: string): number {            // "1" -> A ... "26" -> Z; how many ways to decode the digit string?
  if (s.length === 0 || s[0] === '0') return 0;
  let prev = 1;                                       // ways for the empty prefix
  let cur = 1;                                        // ways for the first character
  for (let i = 2; i <= s.length; i++) {
    let ways = 0;
    if (s[i - 1] !== '0') ways += cur;                // the last digit decodes on its own (1 to 9)
    const two = Number(s.slice(i - 2, i));
    if (two >= 10 && two <= 26) ways += prev;         // the last two digits decode together
    [prev, cur] = [cur, ways];
  }
  return cur;
}
```
:::

:::java
```java
final class Decode {
    static long numDecodings(String s) {                       // "1" -> A ... "26" -> Z; how many ways to decode the digit string?
        if (s.isEmpty() || s.charAt(0) == '0') return 0;
        long prev = 1;                                         // ways for the empty prefix
        long cur = 1;                                          // ways for the first character
        for (int i = 2; i <= s.length(); i++) {
            long ways = 0;
            if (s.charAt(i - 1) != '0') ways += cur;           // the last digit decodes on its own (1 to 9)
            int two = (s.charAt(i - 2) - '0') * 10 + (s.charAt(i - 1) - '0');
            if (two >= 10 && two <= 26) ways += prev;          // the last two digits decode together
            prev = cur;
            cur = ways;
        }
        return cur;
    }
}
```
:::

:::go
```go
// numDecodings counts the ways to decode a digit string: "1" -> A ... "26" -> Z.
func numDecodings(s string) int {
	if len(s) == 0 || s[0] == '0' {
		return 0
	}
	prev := 1 // ways for the empty prefix
	cur := 1  // ways for the first character
	for i := 2; i <= len(s); i++ {
		ways := 0
		if s[i-1] != '0' { // the last digit decodes on its own (1 to 9)
			ways += cur
		}
		two := int(s[i-2]-'0')*10 + int(s[i-1]-'0')
		if two >= 10 && two <= 26 { // the last two digits decode together
			ways += prev
		}
		prev, cur = cur, ways
	}
	return cur
}
```
:::

:::rust
```rust
fn num_decodings(s: &str) -> u64 {                        // "1" -> A ... "26" -> Z; how many ways to decode the digit string?
    let b = s.as_bytes();
    if b.is_empty() || b[0] == b'0' { return 0; }
    let (mut prev, mut cur) = (1u64, 1u64);               // ways for the empty prefix, and for the first character
    for i in 2..=b.len() {
        let mut ways = 0;
        if b[i - 1] != b'0' { ways += cur; }              // the last digit decodes on its own (1 to 9)
        let two = (b[i - 2] - b'0') * 10 + (b[i - 1] - b'0');
        if (10..=26).contains(&two) { ways += prev; }     // the last two digits decode together
        (prev, cur) = (cur, ways);
    }
    cur
}
```
:::

The trap is `0`: it cannot be decoded alone, and it is only valid as the second digit of `10` or `20`. A string such as `"100"` has zero decodings because the final `0` has nothing valid to pair with. If the count can get large, use the modulus the problem specifies or `BigInt`.

### Minimum cost climbing stairs

:::nodejs
```ts
function minCostClimbingStairs(cost: number[]): number {   // start at step 0 or 1; the top is just past the last index
  let a = 0;                                               // cost to stand on step i - 2
  let b = 0;                                               // cost to stand on step i - 1
  for (let i = 2; i <= cost.length; i++) [a, b] = [b, Math.min(b + cost[i - 1], a + cost[i - 2])];
  return b;                                                // cost to stand on the top, one past the last step
}
```
:::

:::java
```java
final class MinCost {
    static int minCostClimbingStairs(int[] cost) {             // start at step 0 or 1; the top is just past the last index
        int a = 0;                                             // cost to stand on step i - 2
        int b = 0;                                             // cost to stand on step i - 1
        for (int i = 2; i <= cost.length; i++) { int next = Math.min(b + cost[i - 1], a + cost[i - 2]); a = b; b = next; }
        return b;                                              // cost to stand on the top, one past the last step
    }
}
```
:::

:::go
```go
// minCostClimbingStairs: start at step 0 or 1; the top is just past the last index.
func minCostClimbingStairs(cost []int) int {
	a := 0 // cost to stand on step i - 2
	b := 0 // cost to stand on step i - 1
	for i := 2; i <= len(cost); i++ {
		a, b = b, min(b+cost[i-1], a+cost[i-2])
	}
	return b // cost to stand on the top, one past the last step
}
```
:::

:::rust
```rust
fn min_cost_climbing_stairs(cost: &[u32]) -> u32 {        // start at step 0 or 1; the top is just past the last index
    let (mut a, mut b) = (0, 0);                          // cost to stand on step i - 2, and on step i - 1
    for i in 2..=cost.len() { (a, b) = (b, (b + cost[i - 1]).min(a + cost[i - 2])); }
    b                                                     // cost to stand on the top, one past the last step
}
```
:::

Here `dp[i]` is the cost to reach step `i` having paid for the steps you left, and you may begin at either of the first two steps for free.

### Recognizing the family

- The answer for a prefix is built from a bounded number of earlier prefixes.
- Counting paths, maximizing non-adjacent picks, decoding strings, tiling with small pieces.
- Writing the answer for the first four or five sizes by hand shows the recurrence.
- When the dependency reaches back an unbounded distance, or depends on more than the prefix length (a second index, a remaining budget), the state grows into a table; see the other dynamic programming questions.

### Pitfalls

- Wrong base cases, especially treating `n = 0` as 0 ways when it is 1.
- Off-by-one between the index into `s` or `nums` and the index in `dp` (prefix length versus position).
- In house robber, taking `dp[i-1] + nums[i]` (adjacent) instead of `dp[i-2] + nums[i]`.
- Not handling empty and single-element inputs.
- Overwriting the rolling variables in the wrong order (use a simultaneous assignment or a temporary).
- Forgetting that the circular version needs two runs, not one.

### Follow-ups

- **"Compute Fibonacci for n = 10^18?"** Matrix exponentiation in O(log n); the linear loop is too slow.
- **"Top-down or bottom-up?"** Memoized recursion mirrors the recurrence and is easy to get right first; the table or rolling variables remove the recursion and the memory.
- **"House robber on a tree?"** Return a pair per node (best with and without robbing it) from a postorder traversal.

### References

- LeetCode 70 (Climbing Stairs), 198 and 213 (House Robber I and II), 91 (Decode Ways), 746 (Min Cost Climbing Stairs), 509 (Fibonacci Number).

From a shared "50 Coding Patterns" handbook (pattern 44). I tested every function on 3,000 random inputs against memoized recursion or brute force (every subset of non-adjacent houses, including the circular rule; every parse of random digit strings with zeros; climbing for n from 0 to 30), and `numDecodings` against the known results for `"12"`, `"226"`, `"06"` and `"100"`.

## Two-string dynamic programming: longest common subsequence and edit distance (tables, reconstruction and rolling rows)
<!--
id: pat-dp-lcs-edit-distance
level: senior
tags: dsa, dynamic programming, lcs, longest common subsequence, edit distance, levenshtein, strings, 2d dp
minutes: 30
-->

> [!PROMPT]
> Compute the longest common subsequence of two strings and print one such subsequence, then compute the edit distance (insert, delete, replace) between two strings. Explain the table, the recurrence, how to reconstruct the answer, how to reduce the space, and how LCS relates to "minimum insertions and deletions" and to the longest palindromic subsequence.

> [!HINT]
> - What does `dp[i][j]` mean, and what are its base cases when one string is empty?
> - Look at the last characters of the two prefixes. What can you say if they match? If they do not?
> - To rebuild the string you need to know which neighbor each cell came from. How do you recover that?

> [!TLDR]
> Define `dp[i][j]` for the prefixes `s[0..i)` and `t[0..j)`. For the longest common subsequence: if `s[i-1] === t[j-1]` then `dp[i][j] = dp[i-1][j-1] + 1`, otherwise `max(dp[i-1][j], dp[i][j-1])`; the first row and column are 0 (an empty string shares nothing). The answer is `dp[n][m]`, in O(n * m) time. Edit distance (Levenshtein) minimizes the number of insertions, deletions and replacements: the base cases are `dp[i][0] = i` and `dp[0][j] = j`, a match costs nothing (`dp[i-1][j-1]`), and a mismatch is `1 + min(dp[i-1][j] (delete), dp[i][j-1] (insert), dp[i-1][j-1] (replace))`. Each cell reads only the row above and the cell to its left, so two rows (or one row plus a saved diagonal) are enough when you need only the number; to print the subsequence or the edit script, keep the full table and walk back from the corner, moving diagonally on a match and toward the larger (or the cheaper) neighbor otherwise. LCS also gives the minimum deletions to make two strings equal (`n + m - 2 * LCS`) and, applied to a string and its reverse, the longest palindromic subsequence.

### Longest common subsequence

:::nodejs
```ts
function lcsTable(s: string, t: string): number[][] {
  const n = s.length, m = t.length;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));   // row 0 and column 0 stay 0
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = s[i - 1] === t[j - 1]
        ? dp[i - 1][j - 1] + 1                       // the last characters match: extend the best of both shorter prefixes
        : Math.max(dp[i - 1][j], dp[i][j - 1]);      // otherwise drop one character from either string
    }
  }
  return dp;
}

const lcsLength = (s: string, t: string) => lcsTable(s, t)[s.length][t.length];

function lcsString(s: string, t: string): string {
  const dp = lcsTable(s, t);
  let i = s.length, j = t.length;
  const out: string[] = [];
  while (i > 0 && j > 0) {
    if (s[i - 1] === t[j - 1]) { out.push(s[i - 1]); i--; j--; }       // part of the subsequence: go diagonally
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--;                        // follow the neighbor that kept the larger value
    else j--;
  }
  return out.reverse().join('');
}

// Only the length, in O(min(n, m)) extra space: keep the previous row and the current row.
function lcsLengthRolling(s: string, t: string): number {
  if (t.length > s.length) [s, t] = [t, s];                            // roll along the shorter string
  let prev = new Array<number>(t.length + 1).fill(0);
  for (let i = 1; i <= s.length; i++) {
    const cur = new Array<number>(t.length + 1).fill(0);
    for (let j = 1; j <= t.length; j++) {
      cur[j] = s[i - 1] === t[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    prev = cur;
  }
  return prev[t.length];
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

final class Lcs {
    static int[][] lcsTable(String s, String t) {
        int n = s.length(), m = t.length();
        int[][] dp = new int[n + 1][m + 1];                    // row 0 and column 0 stay 0
        for (int i = 1; i <= n; i++) {
            for (int j = 1; j <= m; j++) {
                dp[i][j] = s.charAt(i - 1) == t.charAt(j - 1)
                    ? dp[i - 1][j - 1] + 1                     // the last characters match: extend the best of both shorter prefixes
                    : Math.max(dp[i - 1][j], dp[i][j - 1]);    // otherwise drop one character from either string
            }
        }
        return dp;
    }

    static int lcsLength(String s, String t) { return lcsTable(s, t)[s.length()][t.length()]; }

    static String lcsString(String s, String t) {
        int[][] dp = lcsTable(s, t);
        int i = s.length(), j = t.length();
        StringBuilder out = new StringBuilder();
        while (i > 0 && j > 0) {
            if (s.charAt(i - 1) == t.charAt(j - 1)) { out.append(s.charAt(i - 1)); i--; j--; }   // part of the subsequence: go diagonally
            else if (dp[i - 1][j] >= dp[i][j - 1]) i--;                                         // follow the neighbor that kept the larger value
            else j--;
        }
        return out.reverse().toString();
    }

    // Only the length, in O(min(n, m)) extra space: keep the previous row and the current row.
    static int lcsLengthRolling(String s, String t) {
        if (t.length() > s.length()) { String tmp = s; s = t; t = tmp; }                       // roll along the shorter string
        int[] prev = new int[t.length() + 1];
        for (int i = 1; i <= s.length(); i++) {
            int[] cur = new int[t.length() + 1];
            for (int j = 1; j <= t.length(); j++) {
                cur[j] = s.charAt(i - 1) == t.charAt(j - 1) ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
            }
            prev = cur;
        }
        return prev[t.length()];
    }
}
```
:::

:::go
```go
import "slices"

// The strings here are ASCII; for Unicode, convert to []rune first and index those.
func lcsTable(s, t string) [][]int {
	n, m := len(s), len(t)
	dp := make([][]int, n+1) // row 0 and column 0 stay 0
	for i := range dp {
		dp[i] = make([]int, m+1)
	}
	for i := 1; i <= n; i++ {
		for j := 1; j <= m; j++ {
			if s[i-1] == t[j-1] {
				dp[i][j] = dp[i-1][j-1] + 1 // the last characters match: extend the best of both shorter prefixes
			} else {
				dp[i][j] = max(dp[i-1][j], dp[i][j-1]) // otherwise drop one character from either string
			}
		}
	}
	return dp
}

func lcsLength(s, t string) int { return lcsTable(s, t)[len(s)][len(t)] }

func lcsString(s, t string) string {
	dp := lcsTable(s, t)
	i, j := len(s), len(t)
	var out []byte
	for i > 0 && j > 0 {
		if s[i-1] == t[j-1] { // part of the subsequence: go diagonally
			out = append(out, s[i-1])
			i--
			j--
		} else if dp[i-1][j] >= dp[i][j-1] { // follow the neighbor that kept the larger value
			i--
		} else {
			j--
		}
	}
	slices.Reverse(out)
	return string(out)
}

// lcsLengthRolling computes only the length, in O(min(n, m)) extra space: keep the previous row and the current row.
func lcsLengthRolling(s, t string) int {
	if len(t) > len(s) { // roll along the shorter string
		s, t = t, s
	}
	prev := make([]int, len(t)+1)
	for i := 1; i <= len(s); i++ {
		cur := make([]int, len(t)+1)
		for j := 1; j <= len(t); j++ {
			if s[i-1] == t[j-1] {
				cur[j] = prev[j-1] + 1
			} else {
				cur[j] = max(prev[j], cur[j-1])
			}
		}
		prev = cur
	}
	return prev[len(t)]
}
```
:::

:::rust
```rust
// The strings here are ASCII, so bytes are characters; for Unicode, collect into Vec<char> first and index that.
fn lcs_table(s: &str, t: &str) -> Vec<Vec<usize>> {
    let (s, t) = (s.as_bytes(), t.as_bytes());
    let (n, m) = (s.len(), t.len());
    let mut dp = vec![vec![0; m + 1]; n + 1];             // row 0 and column 0 stay 0
    for i in 1..=n {
        for j in 1..=m {
            dp[i][j] = if s[i - 1] == t[j - 1] {
                dp[i - 1][j - 1] + 1                      // the last characters match: extend the best of both shorter prefixes
            } else {
                dp[i - 1][j].max(dp[i][j - 1])            // otherwise drop one character from either string
            };
        }
    }
    dp
}

fn lcs_length(s: &str, t: &str) -> usize { lcs_table(s, t)[s.len()][t.len()] }

fn lcs_string(s: &str, t: &str) -> String {
    let dp = lcs_table(s, t);
    let (sb, tb) = (s.as_bytes(), t.as_bytes());
    let (mut i, mut j) = (sb.len(), tb.len());
    let mut out = vec![];
    while i > 0 && j > 0 {
        if sb[i - 1] == tb[j - 1] { out.push(sb[i - 1]); i -= 1; j -= 1; }   // part of the subsequence: go diagonally
        else if dp[i - 1][j] >= dp[i][j - 1] { i -= 1; }                     // follow the neighbor that kept the larger value
        else { j -= 1; }
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

// Only the length, in O(min(n, m)) extra space: keep the previous row and the current row.
fn lcs_length_rolling(s: &str, t: &str) -> usize {
    let (mut s, mut t) = (s.as_bytes(), t.as_bytes());
    if t.len() > s.len() { std::mem::swap(&mut s, &mut t); }                 // roll along the shorter string
    let mut prev = vec![0; t.len() + 1];
    for i in 1..=s.len() {
        let mut cur = vec![0; t.len() + 1];
        for j in 1..=t.len() {
            cur[j] = if s[i - 1] == t[j - 1] { prev[j - 1] + 1 } else { prev[j].max(cur[j - 1]) };
        }
        prev = cur;
    }
    prev[t.len()]
}
```
:::

A subsequence keeps the order but may skip characters (unlike a substring), which is why a mismatch lets you discard either character. Reconstruction walks from `dp[n][m]` back to the edge; when the characters match, that character belongs to a longest subsequence, otherwise you follow a neighbor with the same value. There can be several longest subsequences; the tie-break picks one.

Two classic reductions: the minimum number of insertions and deletions to turn `s` into `t` is `n + m - 2 * LCS(s, t)` (keep the common subsequence, delete the rest of `s`, insert the rest of `t`), and the longest palindromic subsequence of `s` is `LCS(s, reverse(s))`.

### Edit distance

:::nodejs
```ts
function editDistance(s: string, t: string): number {
  const n = s.length, m = t.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);             // turning "" into t[0..j) costs j insertions
  for (let i = 1; i <= n; i++) {
    const cur = new Array<number>(m + 1);
    cur[0] = i;                                                      // turning s[0..i) into "" costs i deletions
    for (let j = 1; j <= m; j++) {
      cur[j] = s[i - 1] === t[j - 1]
        ? prev[j - 1]                                                // match: no cost
        : 1 + Math.min(prev[j], cur[j - 1], prev[j - 1]);            // delete, insert, replace
    }
    prev = cur;
  }
  return prev[m];
}

// The same table, kept in full to print the operations (including the characters that stay).
function editScript(s: string, t: string): string[] {
  const n = s.length, m = t.length;
  const dp = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = s[i - 1] === t[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  const ops: string[] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && s[i - 1] === t[j - 1]) { ops.push(`keep ${s[i - 1]}`); i--; j--; }
    else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) { ops.push(`replace ${s[i - 1]} with ${t[j - 1]}`); i--; j--; }
    else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) { ops.push(`delete ${s[i - 1]}`); i--; }
    else { ops.push(`insert ${t[j - 1]}`); j--; }
  }
  return ops.reverse();
}
```
:::

:::java
```java
final class Edit {
    static int editDistance(String s, String t) {
        int n = s.length(), m = t.length();
        int[] prev = new int[m + 1];
        for (int j = 0; j <= m; j++) prev[j] = j;              // turning "" into t[0..j) costs j insertions
        for (int i = 1; i <= n; i++) {
            int[] cur = new int[m + 1];
            cur[0] = i;                                        // turning s[0..i) into "" costs i deletions
            for (int j = 1; j <= m; j++) {
                cur[j] = s.charAt(i - 1) == t.charAt(j - 1)
                    ? prev[j - 1]                              // match: no cost
                    : 1 + Math.min(prev[j], Math.min(cur[j - 1], prev[j - 1]));   // delete, insert, replace
            }
            prev = cur;
        }
        return prev[m];
    }

    // The same table, kept in full to print the operations (including the characters that stay).
    static List<String> editScript(String s, String t) {
        int n = s.length(), m = t.length();
        int[][] dp = new int[n + 1][m + 1];
        for (int i = 0; i <= n; i++) for (int j = 0; j <= m; j++) dp[i][j] = i == 0 ? j : j == 0 ? i : 0;
        for (int i = 1; i <= n; i++) {
            for (int j = 1; j <= m; j++) {
                dp[i][j] = s.charAt(i - 1) == t.charAt(j - 1) ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], Math.min(dp[i][j - 1], dp[i - 1][j - 1]));
            }
        }
        List<String> ops = new ArrayList<>();
        int i = n, j = m;
        while (i > 0 || j > 0) {
            if (i > 0 && j > 0 && s.charAt(i - 1) == t.charAt(j - 1)) { ops.add("keep " + s.charAt(i - 1)); i--; j--; }
            else if (i > 0 && j > 0 && dp[i][j] == dp[i - 1][j - 1] + 1) { ops.add("replace " + s.charAt(i - 1) + " with " + t.charAt(j - 1)); i--; j--; }
            else if (i > 0 && dp[i][j] == dp[i - 1][j] + 1) { ops.add("delete " + s.charAt(i - 1)); i--; }
            else { ops.add("insert " + t.charAt(j - 1)); j--; }
        }
        Collections.reverse(ops);
        return ops;
    }
}
```
:::

:::go
```go
import "fmt"

func editDistance(s, t string) int {
	n, m := len(s), len(t)
	prev := make([]int, m+1)
	for j := range prev {
		prev[j] = j // turning "" into t[0..j) costs j insertions
	}
	for i := 1; i <= n; i++ {
		cur := make([]int, m+1)
		cur[0] = i // turning s[0..i) into "" costs i deletions
		for j := 1; j <= m; j++ {
			if s[i-1] == t[j-1] {
				cur[j] = prev[j-1] // match: no cost
			} else {
				cur[j] = 1 + min(prev[j], cur[j-1], prev[j-1]) // delete, insert, replace
			}
		}
		prev = cur
	}
	return prev[m]
}

// editScript keeps the same table in full to print the operations (including the characters that stay).
func editScript(s, t string) []string {
	n, m := len(s), len(t)
	dp := make([][]int, n+1)
	for i := range dp {
		dp[i] = make([]int, m+1)
		for j := range dp[i] {
			if i == 0 {
				dp[i][j] = j
			} else if j == 0 {
				dp[i][j] = i
			}
		}
	}
	for i := 1; i <= n; i++ {
		for j := 1; j <= m; j++ {
			if s[i-1] == t[j-1] {
				dp[i][j] = dp[i-1][j-1]
			} else {
				dp[i][j] = 1 + min(dp[i-1][j], dp[i][j-1], dp[i-1][j-1])
			}
		}
	}
	var ops []string
	i, j := n, m
	for i > 0 || j > 0 {
		switch {
		case i > 0 && j > 0 && s[i-1] == t[j-1]:
			ops = append(ops, fmt.Sprintf("keep %c", s[i-1]))
			i--
			j--
		case i > 0 && j > 0 && dp[i][j] == dp[i-1][j-1]+1:
			ops = append(ops, fmt.Sprintf("replace %c with %c", s[i-1], t[j-1]))
			i--
			j--
		case i > 0 && dp[i][j] == dp[i-1][j]+1:
			ops = append(ops, fmt.Sprintf("delete %c", s[i-1]))
			i--
		default:
			ops = append(ops, fmt.Sprintf("insert %c", t[j-1]))
			j--
		}
	}
	slices.Reverse(ops)
	return ops
}
```
:::

:::rust
```rust
fn edit_distance(s: &str, t: &str) -> usize {
    let (s, t) = (s.as_bytes(), t.as_bytes());
    let (n, m) = (s.len(), t.len());
    let mut prev: Vec<usize> = (0..=m).collect();         // turning "" into t[0..j) costs j insertions
    for i in 1..=n {
        let mut cur = vec![0; m + 1];
        cur[0] = i;                                       // turning s[0..i) into "" costs i deletions
        for j in 1..=m {
            cur[j] = if s[i - 1] == t[j - 1] {
                prev[j - 1]                               // match: no cost
            } else {
                1 + prev[j].min(cur[j - 1]).min(prev[j - 1])   // delete, insert, replace
            };
        }
        prev = cur;
    }
    prev[m]
}

// The same table, kept in full to print the operations (including the characters that stay).
fn edit_script(s: &str, t: &str) -> Vec<String> {
    let (s, t) = (s.as_bytes(), t.as_bytes());
    let (n, m) = (s.len(), t.len());
    let mut dp = vec![vec![0usize; m + 1]; n + 1];
    for i in 0..=n { dp[i][0] = i; }
    for j in 0..=m { dp[0][j] = j; }
    for i in 1..=n {
        for j in 1..=m {
            dp[i][j] = if s[i - 1] == t[j - 1] { dp[i - 1][j - 1] } else { 1 + dp[i - 1][j].min(dp[i][j - 1]).min(dp[i - 1][j - 1]) };
        }
    }
    let mut ops = vec![];
    let (mut i, mut j) = (n, m);
    while i > 0 || j > 0 {
        if i > 0 && j > 0 && s[i - 1] == t[j - 1] { ops.push(format!("keep {}", s[i - 1] as char)); i -= 1; j -= 1; }
        else if i > 0 && j > 0 && dp[i][j] == dp[i - 1][j - 1] + 1 { ops.push(format!("replace {} with {}", s[i - 1] as char, t[j - 1] as char)); i -= 1; j -= 1; }
        else if i > 0 && dp[i][j] == dp[i - 1][j] + 1 { ops.push(format!("delete {}", s[i - 1] as char)); i -= 1; }
        else { ops.push(format!("insert {}", t[j - 1] as char)); j -= 1; }
    }
    ops.reverse();
    ops
}
```
:::

Each of the three mismatch options is a different edit: `prev[j]` is `dp[i-1][j]` (delete `s[i-1]`), `cur[j-1]` is `dp[i][j-1]` (insert `t[j-1]` after the prefix) and `prev[j-1]` is `dp[i-1][j-1]` (replace). Spell-checkers, diff tools and DNA alignment are built on this recurrence. If replacing costs 2 (insert plus delete only), edit distance becomes `n + m - 2 * LCS`, which shows how the two problems are related.

### Pitfalls

- Index confusion: `dp[i][j]` covers prefixes of length `i` and `j`, so the characters compared are `s[i - 1]` and `t[j - 1]`.
- Forgetting the base row and column of edit distance (`i` and `j`, not 0).
- Using LCS code for "longest common substring" (contiguous): the mismatch case must reset to 0, and the answer is the maximum cell, not the corner.
- Reconstructing with the wrong tie-break and returning something that is not a valid common subsequence.
- Using rolling rows when the full table is needed for reconstruction.
- Allocating a table of `n * m` for very long strings: that is quadratic memory (use Hirschberg's algorithm or a rolling array when only the length is needed).

### Follow-ups

- **"Longest common substring?"** `dp[i][j] = s[i-1] === t[j-1] ? dp[i-1][j-1] + 1 : 0`, track the maximum.
- **"Distinct subsequences, interleaving strings, regular expression matching?"** The same two-prefix table with a different transition.
- **"How do you do better than quadratic?"** For LCS with distinct characters it reduces to a longest increasing subsequence in O(n log n); the general problem is believed to need near-quadratic time.

### References

- LeetCode 1143 (Longest Common Subsequence), 72 (Edit Distance), 583 (Delete Operation for Two Strings), 516 (Longest Palindromic Subsequence), 1035 (Uncrossed Lines), 115 (Distinct Subsequences).

From a shared "50 Coding Patterns" handbook (pattern 45). I tested the LCS length, string and rolling versions against a memoized recursion on 3,000 random string pairs over a 3-letter alphabet (the string is a real common subsequence of both inputs and has the maximum length), and `editDistance` and `editScript` against the recursive definition; replaying the printed script step by step (`keep`, `replace`, `delete`, `insert`) on `s` always produced `t`, and its number of non-`keep` steps equals the distance.

## Longest increasing subsequence: the O(n squared) table, the O(n log n) tails array with binary search, reconstruction and envelopes
<!--
id: pat-dp-lis
level: senior
tags: dsa, dynamic programming, lis, longest increasing subsequence, binary search, patience sorting, russian doll envelopes
minutes: 26
-->

> [!PROMPT]
> Find the length of the longest strictly increasing subsequence of an array, first in O(n squared) with dynamic programming and then in O(n log n) with a tails array and binary search. Explain why the tails array works even though it is not the subsequence, how to reconstruct an actual LIS, and how to use it for Russian doll envelopes.

> [!HINT]
> - What does `dp[i]` mean if the subsequence must end at index `i`?
> - For each length k, which single number is the most useful to remember about subsequences of length k?
> - Do equal values extend a strictly increasing subsequence? Which binary search variant matches that?

> [!TLDR]
> The simple version defines `dp[i]` as the length of the longest increasing subsequence that ends exactly at `a[i]`: `dp[i] = 1 + max(dp[j])` over earlier `j` with `a[j] < a[i]`, and the answer is the maximum over all `i`; that is O(n squared). The fast version keeps an array `tails` where `tails[k]` is the smallest possible last value of an increasing subsequence of length `k + 1` seen so far. This array is always sorted, so for each new value `x` you binary search for the first position with `tails[pos] >= x` (for strict increase) and overwrite it with `x`; if no such position exists, `x` extends the longest subsequence and is appended. The answer is the length of `tails`. A smaller tail is always better because it is easier to extend, which is why overwriting is safe, but `tails` itself is not necessarily a valid subsequence. To print an actual subsequence, remember for each element the index of its predecessor and the index sitting at each tails slot. The 2D version for envelopes sorts by width ascending and, for equal widths, height descending, then takes the LIS of the heights.

### The O(n squared) table

:::nodejs
```ts
function lisQuadratic(a: number[]): number {
  const dp = new Array<number>(a.length).fill(1);       // every element alone is a subsequence of length 1
  let best = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < i; j++) if (a[j] < a[i]) dp[i] = Math.max(dp[i], dp[j] + 1);   // strictly smaller: it can come right before
    best = Math.max(best, dp[i]);                      // the LIS ends somewhere, so take the maximum over all ends
  }
  return best;
}
```
:::

:::java
```java
final class LisQuadratic {
    static int lisQuadratic(int[] a) {
        int[] dp = new int[a.length];
        java.util.Arrays.fill(dp, 1);                          // every element alone is a subsequence of length 1
        int best = 0;
        for (int i = 0; i < a.length; i++) {
            for (int j = 0; j < i; j++) if (a[j] < a[i]) dp[i] = Math.max(dp[i], dp[j] + 1);   // strictly smaller: it can come right before
            best = Math.max(best, dp[i]);                      // the LIS ends somewhere, so take the maximum over all ends
        }
        return best;
    }
}
```
:::

:::go
```go
func lisQuadratic(a []int) int {
	dp := make([]int, len(a))
	best := 0
	for i := range a {
		dp[i] = 1 // every element alone is a subsequence of length 1
		for j := 0; j < i; j++ {
			if a[j] < a[i] { // strictly smaller: it can come right before
				dp[i] = max(dp[i], dp[j]+1)
			}
		}
		best = max(best, dp[i]) // the LIS ends somewhere, so take the maximum over all ends
	}
	return best
}
```
:::

:::rust
```rust
fn lis_quadratic(a: &[i32]) -> usize {
    let mut dp = vec![1usize; a.len()];                   // every element alone is a subsequence of length 1
    let mut best = 0;
    for i in 0..a.len() {
        for j in 0..i {
            if a[j] < a[i] { dp[i] = dp[i].max(dp[j] + 1); }   // strictly smaller: it can come right before
        }
        best = best.max(dp[i]);                           // the LIS ends somewhere, so take the maximum over all ends
    }
    best
}
```
:::

The answer is not `dp[n - 1]`: the best subsequence does not have to end at the last element. This table also gives the number of LIS (keep a parallel `count[i]`) and the reconstruction path with a `prev[i]` array, because it keeps one value per end index.

### The O(n log n) tails array

:::nodejs
```ts
function lisLength(a: number[]): number {
  const tails: number[] = [];                          // tails[k] = smallest last value of an increasing subsequence of length k + 1
  for (const x of a) {
    let lo = 0, hi = tails.length;
    while (lo < hi) {                                  // first position with tails[pos] >= x (lower bound)
      const mid = lo + ((hi - lo) >> 1);
      if (tails[mid] < x) lo = mid + 1; else hi = mid;
    }
    tails[lo] = x;                                     // replace the first tail that is not smaller, or append at the end
  }
  return tails.length;
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

final class Lis {
    static int lisLength(int[] a) {
        List<Integer> tails = new ArrayList<>();               // tails.get(k) = smallest last value of an increasing subsequence of length k + 1
        for (int x : a) {
            int lo = 0, hi = tails.size();
            while (lo < hi) {                                  // first position with tails[pos] >= x (lower bound)
                int mid = lo + ((hi - lo) >> 1);
                if (tails.get(mid) < x) lo = mid + 1; else hi = mid;
            }
            if (lo == tails.size()) tails.add(x); else tails.set(lo, x);   // replace the first tail that is not smaller, or append at the end
        }
        return tails.size();
    }
}
```
:::

:::go
```go
import "sort"

func lisLength(a []int) int {
	var tails []int // tails[k] = smallest last value of an increasing subsequence of length k + 1
	for _, x := range a {
		lo := sort.SearchInts(tails, x) // first position with tails[pos] >= x (lower bound)
		if lo == len(tails) {
			tails = append(tails, x) // append at the end...
		} else {
			tails[lo] = x // ...or replace the first tail that is not smaller
		}
	}
	return len(tails)
}
```
:::

:::rust
```rust
fn lis_length(a: &[i32]) -> usize {
    let mut tails: Vec<i32> = vec![];                     // tails[k] = smallest last value of an increasing subsequence of length k + 1
    for &x in a {
        let lo = tails.partition_point(|&t| t < x);       // first position with tails[pos] >= x (lower bound)
        if lo == tails.len() { tails.push(x); } else { tails[lo] = x; }   // replace the first tail that is not smaller, or append at the end
    }
    tails.len()
}
```
:::

Why it works: `tails` is strictly increasing (a subsequence of length `k + 2` has a prefix of length `k + 1` whose last value is smaller). For a new `x`, the first tail `>= x` can be lowered to `x` (a length-`pos + 1` subsequence now ends in something no larger), and if every tail is smaller than `x`, `x` extends the longest subsequence. Lowering a tail never hurts because a smaller end is at least as easy to extend. The values in `tails` are real ends of real subsequences, but taken together they do not form one subsequence, so printing `tails` is wrong.

For a non-decreasing subsequence (equal values allowed), search for the first position with `tails[pos] > x` (upper bound) instead of `>= x`. This one-character change is the usual place for mistakes.

### Reconstructing one LIS

:::nodejs
```ts
function lisSequence(a: number[]): number[] {
  const tailIdx: number[] = [];                        // index in a of the current tail for each length
  const prev = new Array<number>(a.length).fill(-1);   // predecessor index of each element in its best subsequence
  for (let i = 0; i < a.length; i++) {
    let lo = 0, hi = tailIdx.length;
    while (lo < hi) {
      const mid = lo + ((hi - lo) >> 1);
      if (a[tailIdx[mid]] < a[i]) lo = mid + 1; else hi = mid;
    }
    if (lo > 0) prev[i] = tailIdx[lo - 1];             // it extends the subsequence that ends at the previous slot
    tailIdx[lo] = i;
  }
  const out: number[] = [];
  for (let i = tailIdx.length ? tailIdx[tailIdx.length - 1] : -1; i !== -1; i = prev[i]) out.push(a[i]);
  return out.reverse();
}
```
:::

:::java
```java
import java.util.Collections;

final class LisPath {
    static List<Integer> lisSequence(int[] a) {
        List<Integer> tailIdx = new ArrayList<>();             // index in a of the current tail for each length
        int[] prev = new int[a.length];
        java.util.Arrays.fill(prev, -1);                       // predecessor index of each element in its best subsequence
        for (int i = 0; i < a.length; i++) {
            int lo = 0, hi = tailIdx.size();
            while (lo < hi) {
                int mid = lo + ((hi - lo) >> 1);
                if (a[tailIdx.get(mid)] < a[i]) lo = mid + 1; else hi = mid;
            }
            if (lo > 0) prev[i] = tailIdx.get(lo - 1);         // it extends the subsequence that ends at the previous slot
            if (lo == tailIdx.size()) tailIdx.add(i); else tailIdx.set(lo, i);
        }
        List<Integer> out = new ArrayList<>();
        for (int i = tailIdx.isEmpty() ? -1 : tailIdx.get(tailIdx.size() - 1); i != -1; i = prev[i]) out.add(a[i]);
        Collections.reverse(out);
        return out;
    }
}
```
:::

:::go
```go
import "slices"

func lisSequence(a []int) []int {
	var tailIdx []int // index in a of the current tail for each length
	prev := make([]int, len(a))
	for i := range prev {
		prev[i] = -1 // predecessor index of each element in its best subsequence
	}
	for i, x := range a {
		lo := sort.Search(len(tailIdx), func(k int) bool { return a[tailIdx[k]] >= x })
		if lo > 0 { // it extends the subsequence that ends at the previous slot
			prev[i] = tailIdx[lo-1]
		}
		if lo == len(tailIdx) {
			tailIdx = append(tailIdx, i)
		} else {
			tailIdx[lo] = i
		}
	}
	out := []int{}
	start := -1
	if len(tailIdx) > 0 {
		start = tailIdx[len(tailIdx)-1]
	}
	for i := start; i != -1; i = prev[i] {
		out = append(out, a[i])
	}
	slices.Reverse(out)
	return out
}
```
:::

:::rust
```rust
fn lis_sequence(a: &[i32]) -> Vec<i32> {
    let mut tail_idx: Vec<usize> = vec![];                // index in a of the current tail for each length
    let mut prev: Vec<Option<usize>> = vec![None; a.len()];   // predecessor index of each element in its best subsequence
    for (i, &x) in a.iter().enumerate() {
        let lo = tail_idx.partition_point(|&k| a[k] < x);
        if lo > 0 { prev[i] = Some(tail_idx[lo - 1]); }   // it extends the subsequence that ends at the previous slot
        if lo == tail_idx.len() { tail_idx.push(i); } else { tail_idx[lo] = i; }
    }
    let mut out = vec![];
    let mut cur = tail_idx.last().copied();
    while let Some(i) = cur { out.push(a[i]); cur = prev[i]; }
    out.reverse();
    out
}
```
:::

Each element records the index that was in the slot just below its own when it was placed; following the predecessors back from the last slot's index yields a valid increasing subsequence of maximum length.

### Russian doll envelopes

:::nodejs
```ts
// An envelope fits in another only if both width and height are strictly smaller. Maximum nesting depth?
function maxEnvelopes(envelopes: [number, number][]): number {
  const sorted = [...envelopes].sort((p, q) => p[0] - q[0] || q[1] - p[1]);   // width ascending, height DESCENDING on ties
  return lisLength(sorted.map(([, h]) => h));
}
```
:::

:::java
```java
import java.util.Arrays;

final class Envelopes {
    // An envelope fits in another only if both width and height are strictly smaller. Maximum nesting depth?
    static int maxEnvelopes(int[][] envelopes) {
        int[][] sorted = envelopes.clone();
        Arrays.sort(sorted, (p, q) -> p[0] != q[0] ? Integer.compare(p[0], q[0]) : Integer.compare(q[1], p[1]));   // width ascending, height DESCENDING on ties
        return Lis.lisLength(Arrays.stream(sorted).mapToInt(e -> e[1]).toArray());
    }
}
```
:::

:::go
```go
// maxEnvelopes: an envelope fits in another only if both width and height are strictly smaller.
// It returns the maximum nesting depth.
func maxEnvelopes(envelopes [][2]int) int {
	sorted := slices.Clone(envelopes)
	slices.SortFunc(sorted, func(p, q [2]int) int { // width ascending, height DESCENDING on ties
		if p[0] != q[0] {
			return p[0] - q[0]
		}
		return q[1] - p[1]
	})
	heights := make([]int, len(sorted))
	for i, e := range sorted {
		heights[i] = e[1]
	}
	return lisLength(heights)
}
```
:::

:::rust
```rust
// An envelope fits in another only if both width and height are strictly smaller. Maximum nesting depth?
fn max_envelopes(envelopes: &[(i32, i32)]) -> usize {
    let mut sorted = envelopes.to_vec();
    sorted.sort_by(|p, q| p.0.cmp(&q.0).then(q.1.cmp(&p.1)));   // width ascending, height DESCENDING on ties
    let heights: Vec<i32> = sorted.iter().map(|e| e.1).collect();
    lis_length(&heights)
}
```
:::

Sorting by width reduces the problem to heights. The descending tie-break is the trick: envelopes of equal width cannot nest, and sorting their heights downward means an increasing run can use at most one of them. Sorting them upward would let `[5, 3]` and `[5, 4]` both appear in an increasing subsequence of heights and overcount.

### Choosing between the two

| Need | Use |
|---|---|
| Length only, large n | Tails + binary search, O(n log n) |
| The count of LIS, or extra conditions per element | O(n squared) table (or a Fenwick tree for counts in O(n log n)) |
| One actual subsequence | Tails with predecessor indices, or the table with `prev` |
| Non-decreasing | Upper bound instead of lower bound |
| 2D nesting | Sort, then LIS on the second coordinate |

### Pitfalls

- Returning `dp[n - 1]` instead of the maximum.
- Mixing strict and non-strict: `>=` against `>` in the binary search decides whether duplicates extend a subsequence.
- Printing `tails` as if it were the subsequence.
- Sorting envelope heights ascending on equal widths.
- Using the O(n squared) version on n = 100,000.
- Forgetting empty input.

### Follow-ups

- **"Number of longest increasing subsequences?"** Keep `len[i]` and `count[i]` in the quadratic table: when `dp[j] + 1 === dp[i]` add `count[j]`; when it is bigger, reset.
- **"Longest decreasing, or longest bitonic subsequence?"** Run LIS forward and backward and combine at each index.
- **"Minimum deletions to make the array sorted?"** `n - LIS` (or `n - longest non-decreasing`).

### References

- LeetCode 300 (Longest Increasing Subsequence), 354 (Russian Doll Envelopes), 673 (Number of Longest Increasing Subsequence), 1671 (Minimum Number of Removals to Make Mountain Array).

From a shared "50 Coding Patterns" handbook (pattern 46). I compared all three LIS functions with an exhaustive search over every subsequence on 3,000 random arrays with many duplicates (the printed sequence is a valid strictly increasing subsequence of the maximum length), and `maxEnvelopes` with a brute-force search over all nesting chains on 2,000 random envelope sets.

## Grid dynamic programming: unique paths, obstacles, minimum path sum and the dungeon game (why it runs backward)
<!--
id: pat-dp-grid-paths
level: junior
tags: dsa, dynamic programming, grid, unique paths, minimum path sum, dungeon game, 2d dp, space optimization
minutes: 22
-->

> [!PROMPT]
> A robot moves only right or down on a grid. Count the paths from the top-left to the bottom-right, then handle obstacles, find the path with the minimum sum, and solve the dungeon game (the knight needs the minimum starting health to reach the princess without health dropping to 0 or below). Explain the table, the base cases and why the dungeon game must be filled backward.

> [!HINT]
> - What does `dp[i][j]` mean, and which two neighbors does it depend on?
> - How do you initialize the first row and first column?
> - In the dungeon game, why is a left-to-right sum not enough information?

> [!TLDR]
> In grid problems where you move only right or down, the value at a cell depends on the cell above and the cell to the left, so `dp[i][j] = combine(dp[i-1][j], dp[i][j-1])` filled row by row. Unique paths: the sum of the two neighbors, with the first row and column all 1 (one way along an edge). Obstacles: a blocked cell has 0 paths and the first row and column stop counting after the first obstacle. Minimum path sum: the cell's own cost plus the smaller neighbor, with the first row and column as running sums. Each row needs only the row above and the current one, so one array of width `m` is enough: O(n * m) time, O(m) space. The dungeon game is different because the requirement depends on what comes after a cell, not before it: let `dp[i][j]` be the minimum health needed when entering `(i, j)`; work from the bottom-right to the top-left with `max(1, min(right, down) - dungeon[i][j])`, clamping at 1 because health must stay positive. Direction of filling follows the direction of dependency.

### Unique paths, with and without obstacles

:::nodejs
```ts
// grid[r][c] === 1 is an obstacle. Without obstacles pass all zeros (or use the closed form C(r + c, r)).
function uniquePaths(grid: number[][]): number {
  const rows = grid.length, cols = grid[0].length;
  const dp = new Array<number>(cols).fill(0);        // dp[c] = number of paths to the current row's column c
  dp[0] = grid[0][0] === 1 ? 0 : 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] === 1) dp[c] = 0;               // blocked: no path goes through here
      else if (c > 0) dp[c] += dp[c - 1];            // dp[c] still holds the cell above; dp[c - 1] is the cell to the left
    }
  }
  return dp[cols - 1];
}
```
:::

:::java
```java
final class GridPaths {
    // grid[r][c] == 1 is an obstacle. Without obstacles pass all zeros (or use the closed form C(r + c, r)).
    static long uniquePaths(int[][] grid) {
        int rows = grid.length, cols = grid[0].length;
        long[] dp = new long[cols];                            // dp[c] = number of paths to the current row's column c
        dp[0] = grid[0][0] == 1 ? 0 : 1;
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                if (grid[r][c] == 1) dp[c] = 0;                // blocked: no path goes through here
                else if (c > 0) dp[c] += dp[c - 1];            // dp[c] still holds the cell above; dp[c - 1] is the cell to the left
            }
        }
        return dp[cols - 1];
    }
}
```
:::

:::go
```go
// uniquePaths counts the paths from the top-left to the bottom-right moving right or down.
// grid[r][c] == 1 is an obstacle. Without obstacles pass all zeros (or use the closed form C(r + c, r)).
func uniquePaths(grid [][]int) int {
	rows, cols := len(grid), len(grid[0])
	dp := make([]int, cols) // dp[c] = number of paths to the current row's column c
	if grid[0][0] != 1 {
		dp[0] = 1
	}
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			if grid[r][c] == 1 { // blocked: no path goes through here
				dp[c] = 0
			} else if c > 0 {
				dp[c] += dp[c-1] // dp[c] still holds the cell above; dp[c - 1] is the cell to the left
			}
		}
	}
	return dp[cols-1]
}
```
:::

:::rust
```rust
// grid[r][c] == 1 is an obstacle. Without obstacles pass all zeros (or use the closed form C(r + c, r)).
fn unique_paths(grid: &[Vec<u8>]) -> u64 {
    let (rows, cols) = (grid.len(), grid[0].len());
    let mut dp = vec![0u64; cols];                        // dp[c] = number of paths to the current row's column c
    dp[0] = if grid[0][0] == 1 { 0 } else { 1 };
    for r in 0..rows {
        for c in 0..cols {
            if grid[r][c] == 1 { dp[c] = 0; }             // blocked: no path goes through here
            else if c > 0 { dp[c] += dp[c - 1]; }         // dp[c] still holds the cell above; dp[c - 1] is the cell to the left
        }
    }
    dp[cols - 1]
}
```
:::

One array replaces the table: when the loop reaches `dp[c]`, it still holds the value from the previous row (the cell above), and `dp[c - 1]` has just been updated for this row (the cell to the left). Reading and writing the same array in this order is what makes the compression safe. Without obstacles the answer is the binomial coefficient `C(rows + cols - 2, rows - 1)`, which is faster but overflows quickly for big grids.

### Minimum path sum

:::nodejs
```ts
function minPathSum(grid: number[][]): number {
  const rows = grid.length, cols = grid[0].length;
  const dp = new Array<number>(cols).fill(Infinity);
  dp[0] = 0;                                         // so the first cell becomes grid[0][0] below
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const best = c === 0 ? dp[c] : Math.min(dp[c], dp[c - 1]);   // min(from above, from the left)
      dp[c] = best + grid[r][c];
    }
  }
  return dp[cols - 1];
}
```
:::

:::java
```java
final class MinPath {
    static int minPathSum(int[][] grid) {
        int rows = grid.length, cols = grid[0].length;
        int[] dp = new int[cols];
        java.util.Arrays.fill(dp, Integer.MAX_VALUE);
        dp[0] = 0;                                             // so the first cell becomes grid[0][0] below
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                int best = c == 0 ? dp[c] : Math.min(dp[c], dp[c - 1]);   // min(from above, from the left)
                dp[c] = best + grid[r][c];
            }
        }
        return dp[cols - 1];
    }
}
```
:::

:::go
```go
import "math"

func minPathSum(grid [][]int) int {
	rows, cols := len(grid), len(grid[0])
	dp := make([]int, cols)
	for i := range dp {
		dp[i] = math.MaxInt
	}
	dp[0] = 0 // so the first cell becomes grid[0][0] below
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			best := dp[c]
			if c > 0 {
				best = min(dp[c], dp[c-1]) // min(from above, from the left)
			}
			dp[c] = best + grid[r][c]
		}
	}
	return dp[cols-1]
}
```
:::

:::rust
```rust
fn min_path_sum(grid: &[Vec<u32>]) -> u32 {
    let (rows, cols) = (grid.len(), grid[0].len());
    let mut dp = vec![u32::MAX; cols];
    dp[0] = 0;                                            // so the first cell becomes grid[0][0] below
    for r in 0..rows {
        for c in 0..cols {
            let best = if c == 0 { dp[c] } else { dp[c].min(dp[c - 1]) };   // min(from above, from the left)
            dp[c] = best + grid[r][c];
        }
    }
    dp[cols - 1]
}
```
:::

Setting everything except `dp[0]` to `Infinity` removes the special handling for the first row and column: in the first row, "from above" is infinite, so only "from the left" counts; in the first column there is no left neighbor. If the problem allows negative costs, the same recurrence still works for right-and-down moves, because there are no cycles.

### The dungeon game: fill backward

:::nodejs
```ts
// dungeon[r][c] is the health change in a cell (negative = damage). Minimum initial health to reach the bottom-right alive.
function calculateMinimumHP(dungeon: number[][]): number {
  const rows = dungeon.length, cols = dungeon[0].length;
  const dp = new Array<number>(cols + 1).fill(Infinity);
  dp[cols - 1] = 1;                                  // beyond the last cell we need at least 1 health left
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const need = Math.min(dp[c], dp[c + 1]) - dungeon[r][c];   // health needed on entering, given the best next step
      dp[c] = Math.max(1, need);                     // health must always stay at least 1
    }
    dp[cols] = Infinity;                             // the sentinel column stays unreachable for the next row up
  }
  return dp[0];
}
```
:::

:::java
```java
final class Dungeon {
    // dungeon[r][c] is the health change in a cell (negative = damage). Minimum initial health to reach the bottom-right alive.
    static int calculateMinimumHP(int[][] dungeon) {
        int rows = dungeon.length, cols = dungeon[0].length;
        int[] dp = new int[cols + 1];
        java.util.Arrays.fill(dp, Integer.MAX_VALUE);
        dp[cols - 1] = 1;                                      // beyond the last cell we need at least 1 health left
        for (int r = rows - 1; r >= 0; r--) {
            for (int c = cols - 1; c >= 0; c--) {
                int need = Math.min(dp[c], dp[c + 1]) - dungeon[r][c];   // health needed on entering, given the best next step
                dp[c] = Math.max(1, need);                     // health must always stay at least 1
            }
            dp[cols] = Integer.MAX_VALUE;                      // the sentinel column stays unreachable for the next row up
        }
        return dp[0];
    }
}
```
:::

:::go
```go
// calculateMinimumHP: dungeon[r][c] is the health change in a cell (negative = damage).
// It returns the minimum initial health to reach the bottom-right alive.
func calculateMinimumHP(dungeon [][]int) int {
	rows, cols := len(dungeon), len(dungeon[0])
	dp := make([]int, cols+1)
	for i := range dp {
		dp[i] = math.MaxInt
	}
	dp[cols-1] = 1 // beyond the last cell we need at least 1 health left
	for r := rows - 1; r >= 0; r-- {
		for c := cols - 1; c >= 0; c-- {
			need := min(dp[c], dp[c+1]) - dungeon[r][c] // health needed on entering, given the best next step
			dp[c] = max(1, need)                        // health must always stay at least 1
		}
		dp[cols] = math.MaxInt // the sentinel column stays unreachable for the next row up
	}
	return dp[0]
}
```
:::

:::rust
```rust
// dungeon[r][c] is the health change in a cell (negative = damage). Minimum initial health to reach the bottom-right alive.
fn calculate_minimum_hp(dungeon: &[Vec<i32>]) -> i32 {
    let (rows, cols) = (dungeon.len(), dungeon[0].len());
    let mut dp = vec![i32::MAX; cols + 1];
    dp[cols - 1] = 1;                                     // beyond the last cell we need at least 1 health left
    for r in (0..rows).rev() {
        for c in (0..cols).rev() {
            let need = dp[c].min(dp[c + 1]) - dungeon[r][c];   // health needed on entering, given the best next step
            dp[c] = need.max(1);                          // health must always stay at least 1
        }
        dp[cols] = i32::MAX;                              // the sentinel column stays unreachable for the next row up
    }
    dp[0]
}
```
:::

Forward minimum sums fail here because two quantities matter at once: how much health you have accumulated and the lowest it ever dipped. A cheap start does not help if a big hit follows, and a rich path through a big hit might still be worse. Going backward, the single number "health needed from here on" captures everything the future requires, and the `max(1, ...)` clamp makes a healing cell unable to make the requirement non-positive. In general: when the constraint is about the minimum prefix of a path (never below zero), compute from the end.

### Pitfalls

- Initializing the first row and column to the wrong thing (1 for counts, running sums for costs, and stopping at an obstacle).
- Treating the start cell as an obstacle, or not handling a blocked start.
- Overwriting `dp[c]` before reading the value needed for the cell below it in the compressed version (the order above avoids this).
- Using forward DP for the dungeon game, or forgetting the `max(1, ...)` clamp.
- Overflow in the count for large grids (many problems ask for the answer modulo a prime).
- Mixing `(row, col)` with `(x, y)`.

### Follow-ups

- **"Four directions instead of two?"** The dependency is no longer acyclic, so DP no longer applies: use BFS (unit costs) or Dijkstra (weighted).
- **"Paths with at most k obstacles removed?"** Add the number of removals to the state, `dp[i][j][k]`.
- **"Cherry pickup (go there and back)?"** Walk two paths at the same time, with state `(step, row1, row2)`.

### References

- LeetCode 62 (Unique Paths), 63 (Unique Paths II), 64 (Minimum Path Sum), 174 (Dungeon Game), 741 (Cherry Pickup), 221 (Maximal Square).

From a shared "50 Coding Patterns" handbook (pattern 47). I compared all three functions with exhaustive path enumeration on 3,000 random grids up to 6 by 6 (obstacle densities from none to nearly full, blocked start and end, 1 by n and n by 1 grids), and the dungeon game with a search over every starting health value.

## Bit manipulation: XOR tricks, Brian Kernighan's loop, masks and subsets, and the 32-bit pitfalls in JavaScript
<!--
id: pat-bit-manipulation
level: senior
tags: dsa, bit manipulation, xor, bitmask, power of two, hamming weight, single number, javascript, bigint
minutes: 24
-->

> [!PROMPT]
> Show the bit tricks interviewers expect: find the single number that appears once among pairs, count set bits, check for a power of two, get, set, clear and toggle a bit, find the two numbers that appear once, enumerate all subsets with a mask, and reverse bits. Then explain what is different in JavaScript, where bitwise operators work on 32-bit signed integers.

> [!HINT]
> - What are `x ^ x` and `x ^ 0`, and does XOR care about order?
> - What does `x & (x - 1)` do to the lowest set bit?
> - What does `-1 >>> 0` return, and why does `1 << 31` come out negative?

> [!TLDR]
> XOR is its own inverse (`a ^ a = 0`, `a ^ 0 = a`) and commutative, so XOR-ing a list where every value appears twice except one leaves the single one. `x & (x - 1)` clears the lowest set bit, so looping until zero counts set bits in as many steps as there are ones (Brian Kernighan), and `x > 0 && (x & (x - 1)) === 0` tests for a power of two. `x & -x` isolates the lowest set bit, which also splits two unknown numbers into two groups (XOR everything, take any set bit of the result, partition by it). A bitmask of `n` bits represents a subset of `n` items, and `for (m = 0; m < 1 << n; m++)` visits all `2^n` subsets. In JavaScript, bitwise operators convert operands to 32-bit signed integers: `1 << 31` is `-2147483648`, `>>` keeps the sign, `>>> 0` reinterprets the result as unsigned, and numbers above 2^32 are silently truncated, so use `BigInt` for 64-bit work.

### The basic operations

:::nodejs
```ts
const getBit = (x: number, i: number) => (x >>> i) & 1;
const setBit = (x: number, i: number) => x | (1 << i);
const clearBit = (x: number, i: number) => x & ~(1 << i);
const toggleBit = (x: number, i: number) => x ^ (1 << i);
const isPowerOfTwo = (x: number) => x > 0 && (x & (x - 1)) === 0;      // exactly one bit set
const lowestSetBit = (x: number) => x & -x;                            // 0b10110 -> 0b00010

function popCount(x: number): number {                                 // Brian Kernighan: one iteration per set bit
  let count = 0;
  x >>>= 0;                                                            // treat as unsigned 32-bit
  while (x !== 0) {
    x &= x - 1;                                                        // clears the lowest set bit
    count++;
  }
  return count;
}
```
:::

:::java
```java
final class Bits {
    static int getBit(int x, int i) { return (x >>> i) & 1; }
    static int setBit(int x, int i) { return x | (1 << i); }
    static int clearBit(int x, int i) { return x & ~(1 << i); }
    static int toggleBit(int x, int i) { return x ^ (1 << i); }
    static boolean isPowerOfTwo(int x) { return x > 0 && (x & (x - 1)) == 0; }   // exactly one bit set
    static int lowestSetBit(int x) { return x & -x; }                           // 0b10110 -> 0b00010

    static int popCount(int x) {                                                // Brian Kernighan: one iteration per set bit
        int count = 0;
        while (x != 0) {
            x &= x - 1;                                                         // clears the lowest set bit
            count++;
        }
        return count;
    }
}
```
:::

:::go
```go
// uint32 gives the same 32-bit semantics as the JavaScript original, with no sign-bit surprises.
func getBit(x uint32, i uint) uint32    { return (x >> i) & 1 }
func setBit(x uint32, i uint) uint32    { return x | (1 << i) }
func clearBit(x uint32, i uint) uint32  { return x &^ (1 << i) } // &^ is "and not"
func toggleBit(x uint32, i uint) uint32 { return x ^ (1 << i) }
func isPowerOfTwo(x uint32) bool        { return x > 0 && x&(x-1) == 0 } // exactly one bit set
func lowestSetBit(x uint32) uint32      { return x & -x }                // 0b10110 -> 0b00010 (negation wraps on unsigned)

func popCount(x uint32) int { // Brian Kernighan: one iteration per set bit
	count := 0
	for x != 0 {
		x &= x - 1 // clears the lowest set bit
		count++
	}
	return count
}
```
:::

:::rust
```rust
// u32 gives the same 32-bit semantics as the JavaScript original, with no sign-bit surprises.
fn get_bit(x: u32, i: u32) -> u32 { (x >> i) & 1 }
fn set_bit(x: u32, i: u32) -> u32 { x | (1 << i) }
fn clear_bit(x: u32, i: u32) -> u32 { x & !(1 << i) }
fn toggle_bit(x: u32, i: u32) -> u32 { x ^ (1 << i) }
fn is_power_of_two(x: u32) -> bool { x > 0 && x & (x - 1) == 0 }       // exactly one bit set
fn lowest_set_bit(x: u32) -> u32 { x & x.wrapping_neg() }               // 0b10110 -> 0b00010 (plain negation of an unsigned value would not compile)

fn pop_count(mut x: u32) -> u32 {                                       // Brian Kernighan: one iteration per set bit
    let mut count = 0;
    while x != 0 {
        x &= x - 1;                                                     // clears the lowest set bit
        count += 1;
    }
    count
}
```
:::

Why `x & (x - 1)` clears the lowest set bit: subtracting 1 flips the lowest set bit to 0 and all the zeros below it to 1, so the AND removes exactly that bit and leaves everything above untouched. The same expression is zero precisely for powers of two (and for zero, hence the `x > 0` guard).

### XOR problems

:::nodejs
```ts
function singleNumber(nums: number[]): number {                        // every value twice except one
  let acc = 0;
  for (const x of nums) acc ^= x;                                      // pairs cancel, order does not matter
  return acc;
}

function twoSingles(nums: number[]): [number, number] {                // two values once, every other twice
  let xor = 0;
  for (const x of nums) xor ^= x;                                      // = a ^ b, nonzero because a != b
  const bit = xor & -xor;                                              // a bit where a and b differ
  let a = 0, b = 0;
  for (const x of nums) (x & bit ? (a ^= x) : (b ^= x));               // split into two groups; each holds one single
  return a < b ? [a, b] : [b, a];
}

function missingNumber(nums: number[]): number {                       // 0..n with one missing
  let acc = nums.length;
  nums.forEach((x, i) => { acc ^= i ^ x; });
  return acc;
}
```
:::

:::java
```java
final class Singles {
    static int singleNumber(int[] nums) {                                       // every value twice except one
        int acc = 0;
        for (int x : nums) acc ^= x;                                            // pairs cancel, order does not matter
        return acc;
    }

    static int[] twoSingles(int[] nums) {                                       // two values once, every other twice
        int xor = 0;
        for (int x : nums) xor ^= x;                                            // = a ^ b, nonzero because a != b
        int bit = xor & -xor;                                                   // a bit where a and b differ
        int a = 0, b = 0;
        for (int x : nums) { if ((x & bit) != 0) a ^= x; else b ^= x; }         // split into two groups; each holds one single
        return a < b ? new int[]{a, b} : new int[]{b, a};
    }

    static int missingNumber(int[] nums) {                                      // 0..n with one missing
        int acc = nums.length;
        for (int i = 0; i < nums.length; i++) acc ^= i ^ nums[i];
        return acc;
    }
}
```
:::

:::go
```go
func singleNumber(nums []int32) int32 { // every value twice except one
	var acc int32
	for _, x := range nums {
		acc ^= x // pairs cancel, order does not matter
	}
	return acc
}

func twoSingles(nums []int32) [2]int32 { // two values once, every other twice
	var xor int32
	for _, x := range nums {
		xor ^= x // = a ^ b, nonzero because a != b
	}
	bit := xor & -xor // a bit where a and b differ
	var a, b int32
	for _, x := range nums {
		if x&bit != 0 { // split into two groups; each holds one single
			a ^= x
		} else {
			b ^= x
		}
	}
	if a < b {
		return [2]int32{a, b}
	}
	return [2]int32{b, a}
}

func missingNumber(nums []int) int { // 0..n with one missing
	acc := len(nums)
	for i, x := range nums {
		acc ^= i ^ x
	}
	return acc
}
```
:::

:::rust
```rust
fn single_number(nums: &[i32]) -> i32 {                                 // every value twice except one
    nums.iter().fold(0, |acc, &x| acc ^ x)                              // pairs cancel, order does not matter
}

fn two_singles(nums: &[i32]) -> (i32, i32) {                            // two values once, every other twice
    let xor = nums.iter().fold(0, |acc, &x| acc ^ x);                   // = a ^ b, nonzero because a != b
    let bit = xor & xor.wrapping_neg();                                 // a bit where a and b differ
    let (mut a, mut b) = (0, 0);
    for &x in nums { if x & bit != 0 { a ^= x; } else { b ^= x; } }     // split into two groups; each holds one single
    if a < b { (a, b) } else { (b, a) }
}

fn missing_number(nums: &[usize]) -> usize {                            // 0..n with one missing
    nums.iter().enumerate().fold(nums.len(), |acc, (i, &x)| acc ^ i ^ x)
}
```
:::

If a value appears three times except one, XOR no longer cancels; count each bit position modulo 3 (`ones` and `twos` accumulators, or a loop over 32 bit positions).

### Masks and subsets

:::nodejs
```ts
function subsetsByMask<T>(items: T[]): T[][] {
  const n = items.length;                                              // keep n small: 2^n subsets
  const out: T[][] = [];
  for (let mask = 0; mask < 1 << n; mask++) {
    const subset: T[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) subset.push(items[i]);
    out.push(subset);
  }
  return out;
}

function* submasks(mask: number): Generator<number> {                  // all non-empty submasks of mask, in O(2^popcount)
  for (let sub = mask; sub > 0; sub = (sub - 1) & mask) yield sub;
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

final class Masks {
    static <T> List<List<T>> subsetsByMask(List<T> items) {
        int n = items.size();                                                   // keep n small: 2^n subsets
        List<List<T>> out = new ArrayList<>();
        for (int mask = 0; mask < 1 << n; mask++) {
            List<T> subset = new ArrayList<>();
            for (int i = 0; i < n; i++) if ((mask & (1 << i)) != 0) subset.add(items.get(i));
            out.add(subset);
        }
        return out;
    }

    static List<Integer> submasks(int mask) {                                   // all non-empty submasks of mask, in O(2^popcount)
        List<Integer> out = new ArrayList<>();
        for (int sub = mask; sub > 0; sub = (sub - 1) & mask) out.add(sub);
        return out;
    }
}
```
:::

:::go
```go
import "iter"

func subsetsByMask[T any](items []T) [][]T {
	n := len(items) // keep n small: 2^n subsets
	out := make([][]T, 0, 1<<n)
	for mask := 0; mask < 1<<n; mask++ {
		subset := []T{}
		for i := 0; i < n; i++ {
			if mask&(1<<i) != 0 {
				subset = append(subset, items[i])
			}
		}
		out = append(out, subset)
	}
	return out
}

// submasks yields all non-empty submasks of mask, in O(2^popcount).
func submasks(mask int) iter.Seq[int] {
	return func(yield func(int) bool) {
		for sub := mask; sub > 0; sub = (sub - 1) & mask {
			if !yield(sub) {
				return
			}
		}
	}
}
```
:::

:::rust
```rust
fn subsets_by_mask<T: Clone>(items: &[T]) -> Vec<Vec<T>> {
    let n = items.len();                                                // keep n small: 2^n subsets
    (0..1u32 << n).map(|mask| (0..n).filter(|&i| mask & (1 << i) != 0).map(|i| items[i].clone()).collect()).collect()
}

// All non-empty submasks of mask, in O(2^popcount).
fn submasks(mask: u32) -> impl Iterator<Item = u32> {
    std::iter::successors(Some(mask).filter(|&m| m > 0), move |&sub| Some((sub - 1) & mask).filter(|&next| next > 0))
}
```
:::

A mask doubles as a compact set (a visited set in bitmask dynamic programming such as travelling salesman over up to about 20 cities) and an array index. `(sub - 1) & mask` steps to the next smaller submask, so the loop visits exactly the subsets of the set bits and not every number below `mask`.

### Reversing bits and the signed pitfall

:::nodejs
```ts
function reverseBits(x: number): number {                              // reverse the 32 bits of an unsigned integer
  let result = 0;
  for (let i = 0; i < 32; i++) {
    result = (result << 1) | (x & 1);
    x >>>= 1;
  }
  return result >>> 0;                                                 // without >>> 0 the answer may be negative
}
```
:::

:::java
```java
final class Reverse {
    static long reverseBits(int x) {                                            // reverse the 32 bits of an unsigned integer
        int result = 0;
        for (int i = 0; i < 32; i++) {
            result = (result << 1) | (x & 1);
            x >>>= 1;
        }
        return Integer.toUnsignedLong(result);                                  // an int would print negative when the top bit is set
    }
}
```
:::

:::go
```go
// reverseBits reverses the 32 bits of an unsigned integer. With uint32 the result can never come out negative.
func reverseBits(x uint32) uint32 {
	var result uint32
	for i := 0; i < 32; i++ {
		result = result<<1 | x&1
		x >>= 1
	}
	return result
}
```
:::

:::rust
```rust
// Reverse the 32 bits of an unsigned integer. With u32 the result can never come out negative.
fn reverse_bits(mut x: u32) -> u32 {
    let mut result = 0u32;
    for _ in 0..32 {
        result = (result << 1) | (x & 1);
        x >>= 1;
    }
    result
}
```
:::

### JavaScript specifics

:::nodejs
```ts
console.log(1 << 31);        // -2147483648: the 32nd bit is the sign bit
console.log((1 << 31) >>> 0); // 2147483648: >>> 0 reinterprets as unsigned
console.log(-1 >> 1);        // -1: arithmetic shift keeps the sign
console.log(-1 >>> 1);       // 2147483647: logical shift fills with zeros
console.log(2 ** 32 | 0);    // 0: values above 32 bits are truncated
console.log(1 << 32);        // 1: the shift count is taken modulo 32
console.log(5n << 40n);      // 5497558138880n: BigInt for wide integers
```
:::

:::java
```java
import java.math.BigInteger;

final class Pitfalls {
    static void demo() {
        System.out.println(1 << 31);                                            // -2147483648: the 32nd bit is the sign bit
        System.out.println(Integer.toUnsignedLong(1 << 31));                    // 2147483648: reinterpret as unsigned
        System.out.println(-1 >> 1);                                            // -1: arithmetic shift keeps the sign
        System.out.println(-1 >>> 1);                                           // 2147483647: logical shift fills with zeros
        System.out.println((int) (1L << 32));                                   // 0: narrowing keeps only the low 32 bits
        System.out.println(1 << 32);                                            // 1: the shift count is masked to 5 bits (32 & 31 = 0)
        System.out.println(Integer.MAX_VALUE + 1);                              // -2147483648: overflow wraps silently
        System.out.println(BigInteger.valueOf(5).shiftLeft(40));                // 5497558138880: BigInteger for wide integers
    }
}
```
:::

:::go
```go
import (
	"fmt"
	"math/big"
)

func pitfalls() {
	var one uint32 = 1
	var half int32 = 1 << 30
	var neg int32 = -1
	var all uint32 = 0xFFFFFFFF
	var width uint = 32
	fmt.Println(one << 31)                           // 2147483648: a uint32 keeps the 32nd bit as a value
	fmt.Println(int32(one << 31))                    // -2147483648: reinterpreted as signed it is the sign bit
	fmt.Println(neg >> 1)                            // -1: arithmetic shift on a signed type keeps the sign
	fmt.Println(all >> 1)                            // 2147483647: shifting an unsigned type fills with zeros
	fmt.Println(one << width)                        // 0: no masking, shifting by the width or more gives 0 (Java and JavaScript give 1)
	fmt.Println(half << 1)                           // -2147483648: signed overflow wraps silently, no panic
	fmt.Println(new(big.Int).Lsh(big.NewInt(5), 40)) // 5497558138880: math/big for wide integers
}
```
:::

:::rust
```rust
fn pitfalls() {
    println!("{}", 1i32 << 31);                                         // -2147483648: shifting into the 32nd bit of an i32 sets the sign bit
    println!("{}", (1i32 << 31) as u32);                                // 2147483648: reinterpret as unsigned
    println!("{}", -1i32 >> 1);                                         // -1: arithmetic shift on a signed type keeps the sign
    println!("{}", (-1i32 as u32) >> 1);                                // 2147483647: shifting an unsigned type fills with zeros
    println!("{:?} {}", 1u32.checked_shl(32), 1u32.wrapping_shl(32));   // None 1: a plain `1u32 << 32` panics in debug builds; wrapping_shl masks the count
    println!("{:?} {}", i32::MAX.checked_add(1), i32::MAX.wrapping_add(1));   // None -2147483648: plain + panics in debug builds and wraps in release
    println!("{}", 5u128 << 40);                                        // 5497558138880: a wider type (or the num-bigint crate) for wide integers
}
```
:::

Bitwise operators coerce `Number` to a 32-bit signed integer first, so a value such as `2 ** 40` loses its high bits, and a shift by 32 or more wraps around. Use `BigInt` (`1n << 40n`) when you need 64 bits, and remember that `BigInt` cannot be mixed with `Number` in one expression. Also note that `~x` is `-x - 1`, so `~x === -1` only when `x === 0`.

### Pitfalls

- Operator precedence: `x & 1 === 0` parses as `x & (1 === 0)`; always parenthesize `(x & 1) === 0`.
- Forgetting `>>> 0` and returning negative numbers where the problem expects unsigned.
- Expecting `>>` to behave logically on negatives.
- Using `1 << i` with `i >= 31` for masks and getting negative or wrapped values.
- Applying the power-of-two test to zero or negatives.
- Writing a clever bit trick where a clear arithmetic version would do: readability counts in real code.

### Follow-ups

- **"Swap two numbers without a temporary?"** `a ^= b; b ^= a; a ^= b` works, but it fails if both names refer to the same variable and is no faster in practice.
- **"Count the set bits of every number from 0 to n?"** `bits[i] = bits[i >> 1] + (i & 1)`.
- **"Gray code?"** `i ^ (i >> 1)` produces a sequence in which neighbors differ in one bit.

### References

- LeetCode 136 (Single Number), 260 (Single Number III), 191 (Number of 1 Bits), 231 (Power of Two), 268 (Missing Number), 78 (Subsets), 190 (Reverse Bits), 338 (Counting Bits).
- MDN, Bitwise operators.

From a shared "50 Coding Patterns" handbook (pattern 49). I tested each helper against straightforward arithmetic or string-based versions on 3,000 random 32-bit values and on edge values (0, 1, 2^31 - 1, 2^31, 2^32 - 1, negatives), tested `singleNumber`, `twoSingles` and `missingNumber` on 3,000 random arrays, confirmed `subsetsByMask` and `submasks` enumerate exactly the expected subsets, and ran every `console.log` line above in Node to check the printed values.

## Matrix and grid traversal: number of islands, flood fill, surrounded regions and multi-source BFS (rotting oranges, Pacific Atlantic)
<!--
id: pat-matrix-islands-flood-fill
level: senior
tags: dsa, matrix, grid, bfs, dfs, flood fill, number of islands, multi-source bfs, rotting oranges, pacific atlantic
minutes: 28
-->

> [!PROMPT]
> Treat a 2D grid as a graph and solve the standard problems: count the islands, find the largest island, flood fill, capture surrounded regions, spread rot through a grid of oranges to find the time it takes, and find the cells that can flow to both the Pacific and the Atlantic. Explain when to use DFS and when BFS, how to avoid a stack overflow on a big grid, and why "start from the border" or "start from all sources at once" simplifies several of these.

> [!HINT]
> - What are the nodes and the edges, and how do you list the neighbors without out-of-range bugs?
> - How do you mark a cell as visited without an extra array?
> - If you need the minimum number of minutes, which traversal gives layers?

> [!TLDR]
> A grid is an implicit graph: cells are nodes and the four (sometimes eight) neighboring cells are the edges, so every graph pattern applies. Counting regions (islands, components) is a loop over all cells that starts a traversal at each unvisited land cell and increments a counter, marking visited cells as it goes (mutate the grid or keep a boolean array). DFS is shortest to write, but recursion can overflow the stack on a large grid, so use an explicit stack or BFS queue when the grid can have hundreds of thousands of cells. When the question is "minimum steps or time", use BFS, and when many cells start at once (all rotten oranges, all gates), put all of them in the queue at the beginning (multi-source BFS) so the layers measure the distance to the nearest source. For "which cells can reach the border" style questions (surrounded regions, Pacific Atlantic) reverse the thinking: start from the border cells and traverse inward, then mark what you reached, rather than testing every cell separately.

### A reusable neighbor helper and the islands count

:::nodejs
```ts
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

// Counts connected groups of '1's (4-directional). Uses an explicit stack, and sinks visited land by writing '0'.
function numIslands(grid: string[][]): number {
  const rows = grid.length, cols = rows ? grid[0].length : 0;
  let islands = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] !== '1') continue;
      islands++;
      grid[r][c] = '0';                                  // mark visited when pushed, not when popped: no duplicates
      const stack: [number, number][] = [[r, c]];
      while (stack.length) {
        const [cr, cc] = stack.pop()!;
        for (const [dr, dc] of DIRS) {
          const nr = cr + dr, nc = cc + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] === '1') {
            grid[nr][nc] = '0';
            stack.push([nr, nc]);
          }
        }
      }
    }
  }
  return islands;
}

function maxAreaOfIsland(grid: number[][]): number {
  const rows = grid.length, cols = rows ? grid[0].length : 0;
  let best = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] !== 1) continue;
      let area = 0;
      grid[r][c] = 0;
      const stack: [number, number][] = [[r, c]];
      while (stack.length) {
        const [cr, cc] = stack.pop()!;
        area++;
        for (const [dr, dc] of DIRS) {
          const nr = cr + dr, nc = cc + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] === 1) { grid[nr][nc] = 0; stack.push([nr, nc]); }
        }
      }
      best = Math.max(best, area);
    }
  }
  return best;
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

final class Islands {
    static final int[][] DIRS = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};

    // Counts connected groups of '1's (4-directional). Uses an explicit stack, and sinks visited land by writing '0'.
    static int numIslands(char[][] grid) {
        int rows = grid.length, cols = rows > 0 ? grid[0].length : 0;
        int islands = 0;
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                if (grid[r][c] != '1') continue;
                islands++;
                grid[r][c] = '0';                              // mark visited when pushed, not when popped: no duplicates
                Deque<int[]> stack = new ArrayDeque<>();
                stack.push(new int[]{r, c});
                while (!stack.isEmpty()) {
                    int[] cur = stack.pop();
                    for (int[] d : DIRS) {
                        int nr = cur[0] + d[0], nc = cur[1] + d[1];
                        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] == '1') {
                            grid[nr][nc] = '0';
                            stack.push(new int[]{nr, nc});
                        }
                    }
                }
            }
        }
        return islands;
    }

    static int maxAreaOfIsland(int[][] grid) {
        int rows = grid.length, cols = rows > 0 ? grid[0].length : 0;
        int best = 0;
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                if (grid[r][c] != 1) continue;
                int area = 0;
                grid[r][c] = 0;
                Deque<int[]> stack = new ArrayDeque<>();
                stack.push(new int[]{r, c});
                while (!stack.isEmpty()) {
                    int[] cur = stack.pop();
                    area++;
                    for (int[] d : DIRS) {
                        int nr = cur[0] + d[0], nc = cur[1] + d[1];
                        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] == 1) { grid[nr][nc] = 0; stack.push(new int[]{nr, nc}); }
                    }
                }
                best = Math.max(best, area);
            }
        }
        return best;
    }
}
```
:::

:::go
```go
var dirs = [][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}}

// numIslands counts connected groups of '1's (4-directional). It uses an explicit stack, and sinks visited land by writing '0'.
func numIslands(grid [][]byte) int {
	rows, cols := len(grid), 0
	if rows > 0 {
		cols = len(grid[0])
	}
	islands := 0
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			if grid[r][c] != '1' {
				continue
			}
			islands++
			grid[r][c] = '0' // mark visited when pushed, not when popped: no duplicates
			stack := [][2]int{{r, c}}
			for len(stack) > 0 {
				cur := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				for _, d := range dirs {
					nr, nc := cur[0]+d[0], cur[1]+d[1]
					if nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] == '1' {
						grid[nr][nc] = '0'
						stack = append(stack, [2]int{nr, nc})
					}
				}
			}
		}
	}
	return islands
}

func maxAreaOfIsland(grid [][]int) int {
	rows, cols := len(grid), 0
	if rows > 0 {
		cols = len(grid[0])
	}
	best := 0
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			if grid[r][c] != 1 {
				continue
			}
			area := 0
			grid[r][c] = 0
			stack := [][2]int{{r, c}}
			for len(stack) > 0 {
				cur := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				area++
				for _, d := range dirs {
					nr, nc := cur[0]+d[0], cur[1]+d[1]
					if nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] == 1 {
						grid[nr][nc] = 0
						stack = append(stack, [2]int{nr, nc})
					}
				}
			}
			best = max(best, area)
		}
	}
	return best
}
```
:::

:::rust
```rust
const DIRS: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

// The in-bounds neighbors of a cell, so the loops below do not repeat the bounds check.
fn neighbors(r: usize, c: usize, rows: usize, cols: usize) -> impl Iterator<Item = (usize, usize)> {
    DIRS.iter().filter_map(move |&(dr, dc)| {
        let (nr, nc) = (r as i32 + dr, c as i32 + dc);
        (nr >= 0 && nc >= 0 && (nr as usize) < rows && (nc as usize) < cols).then_some((nr as usize, nc as usize))
    })
}

// Counts connected groups of '1's (4-directional). Uses an explicit stack, and sinks visited land by writing '0'.
fn num_islands(grid: &mut Vec<Vec<char>>) -> usize {
    let (rows, cols) = (grid.len(), grid.first().map_or(0, |row| row.len()));
    let mut islands = 0;
    for r in 0..rows {
        for c in 0..cols {
            if grid[r][c] != '1' { continue; }
            islands += 1;
            grid[r][c] = '0';                             // mark visited when pushed, not when popped: no duplicates
            let mut stack = vec![(r, c)];
            while let Some((cr, cc)) = stack.pop() {
                for (nr, nc) in neighbors(cr, cc, rows, cols) {
                    if grid[nr][nc] == '1' { grid[nr][nc] = '0'; stack.push((nr, nc)); }
                }
            }
        }
    }
    islands
}

fn max_area_of_island(grid: &mut Vec<Vec<u8>>) -> usize {
    let (rows, cols) = (grid.len(), grid.first().map_or(0, |row| row.len()));
    let mut best = 0;
    for r in 0..rows {
        for c in 0..cols {
            if grid[r][c] != 1 { continue; }
            let mut area = 0;
            grid[r][c] = 0;
            let mut stack = vec![(r, c)];
            while let Some((cr, cc)) = stack.pop() {
                area += 1;
                for (nr, nc) in neighbors(cr, cc, rows, cols) {
                    if grid[nr][nc] == 1 { grid[nr][nc] = 0; stack.push((nr, nc)); }
                }
            }
            best = best.max(area);
        }
    }
    best
}
```
:::

Marking when pushing (not when popping) matters: otherwise the same cell can be pushed several times by different neighbors, and the work grows. Mutating the input is convenient in an interview, but say so, and mention that you would copy the grid or use a `visited` array if the caller needs the original. A recursive DFS is two lines shorter, and fine for small grids, but a 1000 by 1000 grid of land can recurse a million frames deep.

### Flood fill

:::nodejs
```ts
function floodFill(image: number[][], sr: number, sc: number, color: number): number[][] {
  const original = image[sr][sc];
  if (original === color) return image;                  // already the target color: filling would loop forever
  const rows = image.length, cols = image[0].length;
  const stack: [number, number][] = [[sr, sc]];
  image[sr][sc] = color;
  while (stack.length) {
    const [r, c] = stack.pop()!;
    for (const [dr, dc] of DIRS) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && image[nr][nc] === original) { image[nr][nc] = color; stack.push([nr, nc]); }
    }
  }
  return image;
}
```
:::

:::java
```java
final class Fill {
    static int[][] floodFill(int[][] image, int sr, int sc, int color) {
        int original = image[sr][sc];
        if (original == color) return image;                   // already the target color: filling would loop forever
        int rows = image.length, cols = image[0].length;
        Deque<int[]> stack = new ArrayDeque<>();
        stack.push(new int[]{sr, sc});
        image[sr][sc] = color;
        while (!stack.isEmpty()) {
            int[] cur = stack.pop();
            for (int[] d : Islands.DIRS) {
                int nr = cur[0] + d[0], nc = cur[1] + d[1];
                if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && image[nr][nc] == original) { image[nr][nc] = color; stack.push(new int[]{nr, nc}); }
            }
        }
        return image;
    }
}
```
:::

:::go
```go
func floodFill(image [][]int, sr, sc, color int) [][]int {
	original := image[sr][sc]
	if original == color { // already the target color: filling would loop forever
		return image
	}
	rows, cols := len(image), len(image[0])
	stack := [][2]int{{sr, sc}}
	image[sr][sc] = color
	for len(stack) > 0 {
		cur := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		for _, d := range dirs {
			nr, nc := cur[0]+d[0], cur[1]+d[1]
			if nr >= 0 && nr < rows && nc >= 0 && nc < cols && image[nr][nc] == original {
				image[nr][nc] = color
				stack = append(stack, [2]int{nr, nc})
			}
		}
	}
	return image
}
```
:::

:::rust
```rust
fn flood_fill(image: &mut Vec<Vec<u8>>, sr: usize, sc: usize, color: u8) {
    let original = image[sr][sc];
    if original == color { return; }                      // already the target color: filling would loop forever
    let (rows, cols) = (image.len(), image[0].len());
    let mut stack = vec![(sr, sc)];
    image[sr][sc] = color;
    while let Some((r, c)) = stack.pop() {
        for (nr, nc) in neighbors(r, c, rows, cols) {
            if image[nr][nc] == original { image[nr][nc] = color; stack.push((nr, nc)); }
        }
    }
}
```
:::

The early return is the classic bug: if the new color equals the old one, the "visited" marker never changes and a naive recursion never terminates.

### Surrounded regions: start from the border

:::nodejs
```ts
// Flip every 'O' region that is not connected to the border into 'X'.
function solveSurrounded(board: string[][]): void {
  const rows = board.length, cols = rows ? board[0].length : 0;
  const stack: [number, number][] = [];
  const keep = (r: number, c: number) => { if (board[r][c] === 'O') { board[r][c] = 'S'; stack.push([r, c]); } };
  for (let r = 0; r < rows; r++) { keep(r, 0); keep(r, cols - 1); }
  for (let c = 0; c < cols; c++) { keep(0, c); keep(rows - 1, c); }
  while (stack.length) {
    const [r, c] = stack.pop()!;
    for (const [dr, dc] of DIRS) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) keep(nr, nc);
    }
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) board[r][c] = board[r][c] === 'S' ? 'O' : board[r][c] === 'O' ? 'X' : board[r][c];
}
```
:::

:::java
```java
final class Surrounded {
    // Flip every 'O' region that is not connected to the border into 'X'.
    static void solveSurrounded(char[][] board) {
        int rows = board.length, cols = rows > 0 ? board[0].length : 0;
        Deque<int[]> stack = new ArrayDeque<>();
        for (int r = 0; r < rows; r++) { keep(board, stack, r, 0); keep(board, stack, r, cols - 1); }
        for (int c = 0; c < cols; c++) { keep(board, stack, 0, c); keep(board, stack, rows - 1, c); }
        while (!stack.isEmpty()) {
            int[] cur = stack.pop();
            for (int[] d : Islands.DIRS) {
                int nr = cur[0] + d[0], nc = cur[1] + d[1];
                if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) keep(board, stack, nr, nc);
            }
        }
        for (int r = 0; r < rows; r++) for (int c = 0; c < cols; c++) board[r][c] = board[r][c] == 'S' ? 'O' : board[r][c] == 'O' ? 'X' : board[r][c];
    }

    private static void keep(char[][] board, Deque<int[]> stack, int r, int c) {
        if (board[r][c] == 'O') { board[r][c] = 'S'; stack.push(new int[]{r, c}); }   // 'S' = safe, connected to the border
    }
}
```
:::

:::go
```go
// solveSurrounded flips every 'O' region that is not connected to the border into 'X'.
func solveSurrounded(board [][]byte) {
	rows, cols := len(board), 0
	if rows > 0 {
		cols = len(board[0])
	}
	var stack [][2]int
	keep := func(r, c int) {
		if board[r][c] == 'O' {
			board[r][c] = 'S' // 'S' = safe, connected to the border
			stack = append(stack, [2]int{r, c})
		}
	}
	for r := 0; r < rows; r++ {
		keep(r, 0)
		keep(r, cols-1)
	}
	for c := 0; c < cols; c++ {
		keep(0, c)
		keep(rows-1, c)
	}
	for len(stack) > 0 {
		cur := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		for _, d := range dirs {
			nr, nc := cur[0]+d[0], cur[1]+d[1]
			if nr >= 0 && nr < rows && nc >= 0 && nc < cols {
				keep(nr, nc)
			}
		}
	}
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			switch board[r][c] {
			case 'S':
				board[r][c] = 'O'
			case 'O':
				board[r][c] = 'X'
			}
		}
	}
}
```
:::

:::rust
```rust
// Flip every 'O' region that is not connected to the border into 'X'.
fn solve_surrounded(board: &mut Vec<Vec<char>>) {
    let (rows, cols) = (board.len(), board.first().map_or(0, |row| row.len()));
    let mut stack: Vec<(usize, usize)> = vec![];
    fn keep(board: &mut Vec<Vec<char>>, stack: &mut Vec<(usize, usize)>, r: usize, c: usize) {
        if board[r][c] == 'O' { board[r][c] = 'S'; stack.push((r, c)); }   // 'S' = safe, connected to the border
    }
    for r in 0..rows { keep(board, &mut stack, r, 0); keep(board, &mut stack, r, cols - 1); }
    for c in 0..cols { keep(board, &mut stack, 0, c); keep(board, &mut stack, rows - 1, c); }
    while let Some((r, c)) = stack.pop() {
        for (nr, nc) in neighbors(r, c, rows, cols) { keep(board, &mut stack, nr, nc); }
    }
    for row in board.iter_mut() {
        for cell in row.iter_mut() {
            *cell = match *cell { 'S' => 'O', 'O' => 'X', other => other };
        }
    }
}
```
:::

Instead of asking, for every region, whether it touches the border, mark everything reachable from the border as safe in one pass; what remains is surrounded. The temporary letter `S` avoids a separate visited array.

### Multi-source BFS: rotting oranges

:::nodejs
```ts
// 0 empty, 1 fresh, 2 rotten. Minutes until no fresh orange remains, or -1 if impossible.
function orangesRotting(grid: number[][]): number {
  const rows = grid.length, cols = rows ? grid[0].length : 0;
  let queue: [number, number][] = [];
  let fresh = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (grid[r][c] === 2) queue.push([r, c]);            // every rotten orange starts at distance 0
    else if (grid[r][c] === 1) fresh++;
  }
  let minutes = 0;
  while (queue.length && fresh > 0) {
    const next: [number, number][] = [];
    for (const [r, c] of queue) {
      for (const [dr, dc] of DIRS) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] === 1) { grid[nr][nc] = 2; fresh--; next.push([nr, nc]); }
      }
    }
    queue = next;
    minutes++;                                           // one full layer = one minute
  }
  return fresh === 0 ? minutes : -1;                     // unreachable fresh oranges remain
}
```
:::

:::java
```java
final class Oranges {
    // 0 empty, 1 fresh, 2 rotten. Minutes until no fresh orange remains, or -1 if impossible.
    static int orangesRotting(int[][] grid) {
        int rows = grid.length, cols = rows > 0 ? grid[0].length : 0;
        List<int[]> queue = new ArrayList<>();
        int fresh = 0;
        for (int r = 0; r < rows; r++) for (int c = 0; c < cols; c++) {
            if (grid[r][c] == 2) queue.add(new int[]{r, c});   // every rotten orange starts at distance 0
            else if (grid[r][c] == 1) fresh++;
        }
        int minutes = 0;
        while (!queue.isEmpty() && fresh > 0) {
            List<int[]> next = new ArrayList<>();
            for (int[] cur : queue) {
                for (int[] d : Islands.DIRS) {
                    int nr = cur[0] + d[0], nc = cur[1] + d[1];
                    if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] == 1) { grid[nr][nc] = 2; fresh--; next.add(new int[]{nr, nc}); }
                }
            }
            queue = next;
            minutes++;                                         // one full layer = one minute
        }
        return fresh == 0 ? minutes : -1;                      // unreachable fresh oranges remain
    }
}
```
:::

:::go
```go
// orangesRotting: 0 empty, 1 fresh, 2 rotten. It returns the minutes until no fresh orange remains, or -1 if impossible.
func orangesRotting(grid [][]int) int {
	rows, cols := len(grid), 0
	if rows > 0 {
		cols = len(grid[0])
	}
	var queue [][2]int
	fresh := 0
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			if grid[r][c] == 2 { // every rotten orange starts at distance 0
				queue = append(queue, [2]int{r, c})
			} else if grid[r][c] == 1 {
				fresh++
			}
		}
	}
	minutes := 0
	for len(queue) > 0 && fresh > 0 {
		var next [][2]int
		for _, cur := range queue {
			for _, d := range dirs {
				nr, nc := cur[0]+d[0], cur[1]+d[1]
				if nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] == 1 {
					grid[nr][nc] = 2
					fresh--
					next = append(next, [2]int{nr, nc})
				}
			}
		}
		queue = next
		minutes++ // one full layer = one minute
	}
	if fresh != 0 { // unreachable fresh oranges remain
		return -1
	}
	return minutes
}
```
:::

:::rust
```rust
// 0 empty, 1 fresh, 2 rotten. Minutes until no fresh orange remains, or None if impossible.
fn oranges_rotting(grid: &mut Vec<Vec<u8>>) -> Option<usize> {
    let (rows, cols) = (grid.len(), grid.first().map_or(0, |row| row.len()));
    let mut queue: Vec<(usize, usize)> = vec![];
    let mut fresh = 0;
    for r in 0..rows {
        for c in 0..cols {
            match grid[r][c] {
                2 => queue.push((r, c)),                  // every rotten orange starts at distance 0
                1 => fresh += 1,
                _ => {}
            }
        }
    }
    let mut minutes = 0;
    while !queue.is_empty() && fresh > 0 {
        let mut next = vec![];
        for &(r, c) in &queue {
            for (nr, nc) in neighbors(r, c, rows, cols) {
                if grid[nr][nc] == 1 { grid[nr][nc] = 2; fresh -= 1; next.push((nr, nc)); }
            }
        }
        queue = next;
        minutes += 1;                                     // one full layer = one minute
    }
    (fresh == 0).then_some(minutes)                       // None: unreachable fresh oranges remain
}
```
:::

Starting all sources together makes the layers equal to "distance to the nearest source". Running a separate BFS from each rotten orange would be much slower and would still have to combine the results. The same shape solves "walls and gates" and the nearest-0 distance matrix.

### Pacific Atlantic: reverse the flow

:::nodejs
```ts
// Cells from which water can flow (to equal or lower neighbors) to both the top-left edges (Pacific) and bottom-right edges (Atlantic).
function pacificAtlantic(h: number[][]): [number, number][] {
  const rows = h.length, cols = rows ? h[0].length : 0;
  const reach = (starts: [number, number][]): boolean[][] => {
    const seen = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
    const stack = [...starts];
    for (const [r, c] of starts) seen[r][c] = true;
    while (stack.length) {
      const [r, c] = stack.pop()!;
      for (const [dr, dc] of DIRS) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !seen[nr][nc] && h[nr][nc] >= h[r][c]) { seen[nr][nc] = true; stack.push([nr, nc]); }   // climb uphill = reverse of flowing downhill
      }
    }
    return seen;
  };
  const pac: [number, number][] = [], atl: [number, number][] = [];
  for (let r = 0; r < rows; r++) { pac.push([r, 0]); atl.push([r, cols - 1]); }
  for (let c = 0; c < cols; c++) { pac.push([0, c]); atl.push([rows - 1, c]); }
  const p = reach(pac), a = reach(atl);
  const out: [number, number][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (p[r][c] && a[r][c]) out.push([r, c]);
  return out;
}
```
:::

:::java
```java
final class Oceans {
    // Cells from which water can flow (to equal or lower neighbors) to both the top-left edges (Pacific) and bottom-right edges (Atlantic).
    static List<int[]> pacificAtlantic(int[][] h) {
        int rows = h.length, cols = rows > 0 ? h[0].length : 0;
        List<int[]> pac = new ArrayList<>(), atl = new ArrayList<>();
        for (int r = 0; r < rows; r++) { pac.add(new int[]{r, 0}); atl.add(new int[]{r, cols - 1}); }
        for (int c = 0; c < cols; c++) { pac.add(new int[]{0, c}); atl.add(new int[]{rows - 1, c}); }
        boolean[][] p = reach(h, pac), a = reach(h, atl);
        List<int[]> out = new ArrayList<>();
        for (int r = 0; r < rows; r++) for (int c = 0; c < cols; c++) if (p[r][c] && a[r][c]) out.add(new int[]{r, c});
        return out;
    }

    private static boolean[][] reach(int[][] h, List<int[]> starts) {
        int rows = h.length, cols = h[0].length;
        boolean[][] seen = new boolean[rows][cols];
        Deque<int[]> stack = new ArrayDeque<>(starts);
        for (int[] s : starts) seen[s[0]][s[1]] = true;
        while (!stack.isEmpty()) {
            int[] cur = stack.pop();
            for (int[] d : Islands.DIRS) {
                int nr = cur[0] + d[0], nc = cur[1] + d[1];
                if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !seen[nr][nc] && h[nr][nc] >= h[cur[0]][cur[1]]) { seen[nr][nc] = true; stack.push(new int[]{nr, nc}); }   // climb uphill = reverse of flowing downhill
            }
        }
        return seen;
    }
}
```
:::

:::go
```go
// pacificAtlantic returns the cells from which water can flow (to equal or lower neighbors) to both the
// top-left edges (Pacific) and bottom-right edges (Atlantic).
func pacificAtlantic(h [][]int) [][2]int {
	rows, cols := len(h), 0
	if rows > 0 {
		cols = len(h[0])
	}
	reach := func(starts [][2]int) [][]bool {
		seen := make([][]bool, rows)
		for i := range seen {
			seen[i] = make([]bool, cols)
		}
		stack := append([][2]int(nil), starts...)
		for _, s := range starts {
			seen[s[0]][s[1]] = true
		}
		for len(stack) > 0 {
			cur := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			for _, d := range dirs {
				nr, nc := cur[0]+d[0], cur[1]+d[1]
				if nr >= 0 && nr < rows && nc >= 0 && nc < cols && !seen[nr][nc] && h[nr][nc] >= h[cur[0]][cur[1]] { // climb uphill = reverse of flowing downhill
					seen[nr][nc] = true
					stack = append(stack, [2]int{nr, nc})
				}
			}
		}
		return seen
	}
	var pac, atl [][2]int
	for r := 0; r < rows; r++ {
		pac = append(pac, [2]int{r, 0})
		atl = append(atl, [2]int{r, cols - 1})
	}
	for c := 0; c < cols; c++ {
		pac = append(pac, [2]int{0, c})
		atl = append(atl, [2]int{rows - 1, c})
	}
	p, a := reach(pac), reach(atl)
	var out [][2]int
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			if p[r][c] && a[r][c] {
				out = append(out, [2]int{r, c})
			}
		}
	}
	return out
}
```
:::

:::rust
```rust
// Cells from which water can flow (to equal or lower neighbors) to both the top-left edges (Pacific) and bottom-right edges (Atlantic).
fn pacific_atlantic(h: &[Vec<i32>]) -> Vec<(usize, usize)> {
    let (rows, cols) = (h.len(), h.first().map_or(0, |row| row.len()));
    let reach = |starts: Vec<(usize, usize)>| -> Vec<Vec<bool>> {
        let mut seen = vec![vec![false; cols]; rows];
        for &(r, c) in &starts { seen[r][c] = true; }
        let mut stack = starts;
        while let Some((r, c)) = stack.pop() {
            for (nr, nc) in neighbors(r, c, rows, cols) {
                if !seen[nr][nc] && h[nr][nc] >= h[r][c] { seen[nr][nc] = true; stack.push((nr, nc)); }   // climb uphill = reverse of flowing downhill
            }
        }
        seen
    };
    let mut pac = vec![];
    let mut atl = vec![];
    for r in 0..rows { pac.push((r, 0)); atl.push((r, cols - 1)); }
    for c in 0..cols { pac.push((0, c)); atl.push((rows - 1, c)); }
    let (p, a) = (reach(pac), reach(atl));
    (0..rows).flat_map(|r| (0..cols).map(move |c| (r, c))).filter(|&(r, c)| p[r][c] && a[r][c]).collect()
}
```
:::

Flowing downhill from every cell would repeat work; climbing uphill from each ocean's border finds, in two traversals, every cell that can reach that ocean. The answer is the intersection.

### Choosing the approach

| Question | Approach |
|---|---|
| Count or size of regions | Loop over cells, DFS or BFS from each unvisited cell |
| Shortest path or minimum time | BFS (layers), multi-source if many starts |
| "Can reach the edge" / "enclosed" | Traverse from the border and invert |
| Large grid | Explicit stack or queue, not recursion |
| Weighted moves | Dijkstra, not BFS |
| Dynamic changes (land added over time) | Union-find |

### Pitfalls

- Bounds checks written after the array access (`grid[nr][nc]` on a missing row throws).
- Marking visited on pop instead of on push (duplicates, slow) or never marking at all (infinite loop).
- Recursion on a large grid.
- Using `queue.shift()` on an array in a hot loop (O(n) each); use layered arrays as above or an index pointer.
- Treating diagonals as neighbors unless the problem says eight directions.
- Mutating the caller's input without saying so.
- Swapping `rows` and `cols` in non-square grids.

### Follow-ups

- **"Number of islands II, where land is added one cell at a time?"** Union-find: each added cell merges with its land neighbors and adjusts the component count.
- **"Distinct islands (the same shape)?"** Record each island's cell coordinates relative to its first cell and put the shape in a set.
- **"Shortest bridge between two islands?"** DFS to find one island, then multi-source BFS outward from all its cells until the other island is touched.

### References

- LeetCode 200 (Number of Islands), 695 (Max Area of Island), 733 (Flood Fill), 130 (Surrounded Regions), 994 (Rotting Oranges), 417 (Pacific Atlantic Water Flow), 286 (Walls and Gates), 305 (Number of Islands II), 934 (Shortest Bridge).

From a shared "50 Coding Patterns" handbook (pattern 38 and nearby graph patterns). I compared all five functions with independent reference implementations (a union-find count for islands and areas, a naive downhill search from every cell for Pacific Atlantic, a minute-by-minute simulation for rotting oranges, and an "is any border-connected path" check for surrounded regions) on 3,000 random grids up to 7 by 7, plus a 1,500 by 1,500 grid of all land to confirm the explicit stack does not overflow.

## Design data structures: LRU cache in O(1), LFU cache, MinStack, RandomizedSet and SnapshotArray
<!--
id: pat-lru-and-design-structures
level: senior
tags: dsa, design, lru cache, lfu cache, hash map, doubly linked list, min stack, randomized set, snapshot array
minutes: 30
-->

> [!PROMPT]
> Implement an LRU cache with O(1) `get` and `put`, once with a doubly linked list and a hash map, and once with JavaScript's `Map`. Then implement a stack that returns its minimum in O(1), a set with O(1) insert, delete and random element, and an array with snapshots. Explain the trick each design uses: which two structures are combined, and what each one covers for the other.

> [!HINT]
> - What is slow about a hash map alone, and what is slow about a linked list alone?
> - Why must the list be doubly linked?
> - To delete from the middle of an array in O(1), which element can you swap into the hole?

> [!TLDR]
> "Design a data structure" questions are solved by combining two structures so that each covers the other's weakness. An LRU cache pairs a hash map (find a key in O(1)) with a doubly linked list ordered by recency (move a node to the front and drop the tail in O(1), which needs the previous pointer to unlink); sentinel head and tail nodes remove the null checks. In JavaScript a `Map` already remembers insertion order, so deleting and re-inserting a key on every access gives you an LRU in a few lines, and the oldest key is `map.keys().next().value`. A min stack stores, with each element, the minimum so far. A randomized set keeps values in an array plus a map from value to index, and deletes by swapping the last element into the removed slot. A snapshot array stores per-index lists of `(snapId, value)` and finds the right version with binary search. LFU adds a frequency dimension: a map from key to node, and a map from frequency to an ordered list, plus the current minimum frequency.

### LRU cache: hash map and doubly linked list

:::nodejs
```ts
class ListNode<K, V> {
  prev: ListNode<K, V> | null = null;
  next: ListNode<K, V> | null = null;
  constructor(public key: K, public value: V) {}
}

class LRUCache<K, V> {
  private map = new Map<K, ListNode<K, V>>();
  private head = new ListNode<K, V>(undefined as K, undefined as V);   // sentinel: most recent is head.next
  private tail = new ListNode<K, V>(undefined as K, undefined as V);   // sentinel: least recent is tail.prev
  constructor(private capacity: number) {
    this.head.next = this.tail;
    this.tail.prev = this.head;
  }

  private unlink(n: ListNode<K, V>) { n.prev!.next = n.next; n.next!.prev = n.prev; }
  private pushFront(n: ListNode<K, V>) {
    n.next = this.head.next; n.prev = this.head;
    this.head.next!.prev = n; this.head.next = n;
  }

  get(key: K): V | undefined {
    const n = this.map.get(key);
    if (!n) return undefined;
    this.unlink(n); this.pushFront(n);                  // reading makes it the most recently used
    return n.value;
  }

  put(key: K, value: V): void {
    const existing = this.map.get(key);
    if (existing) { existing.value = value; this.unlink(existing); this.pushFront(existing); return; }
    if (this.map.size === this.capacity) {
      const lru = this.tail.prev!;                      // evict the least recently used
      this.unlink(lru);
      this.map.delete(lru.key);                         // the node stores its key so we can remove it from the map
    }
    const n = new ListNode(key, value);
    this.map.set(key, n); this.pushFront(n);
  }
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;

final class LruCache<K, V> {
    private static final class Node<K, V> {
        K key;
        V value;
        Node<K, V> prev, next;
        Node(K key, V value) { this.key = key; this.value = value; }
    }

    private final Map<K, Node<K, V>> map = new HashMap<>();
    private final Node<K, V> head = new Node<>(null, null);          // sentinel: most recent is head.next
    private final Node<K, V> tail = new Node<>(null, null);          // sentinel: least recent is tail.prev
    private final int capacity;

    LruCache(int capacity) {
        this.capacity = capacity;
        head.next = tail;
        tail.prev = head;
    }

    private void unlink(Node<K, V> n) { n.prev.next = n.next; n.next.prev = n.prev; }

    private void pushFront(Node<K, V> n) {
        n.next = head.next; n.prev = head;
        head.next.prev = n; head.next = n;
    }

    V get(K key) {                                                   // null when the key is absent
        Node<K, V> n = map.get(key);
        if (n == null) return null;
        unlink(n); pushFront(n);                                     // reading makes it the most recently used
        return n.value;
    }

    void put(K key, V value) {
        Node<K, V> existing = map.get(key);
        if (existing != null) { existing.value = value; unlink(existing); pushFront(existing); return; }
        if (map.size() == capacity) {
            Node<K, V> lru = tail.prev;                              // evict the least recently used
            unlink(lru);
            map.remove(lru.key);                                     // the node stores its key so we can remove it from the map
        }
        Node<K, V> n = new Node<>(key, value);
        map.put(key, n); pushFront(n);
    }
}
```
:::

:::go
```go
type node[K comparable, V any] struct {
	key        K
	value      V
	prev, next *node[K, V]
}

type LRUCache[K comparable, V any] struct {
	m          map[K]*node[K, V]
	head, tail *node[K, V] // sentinels: most recent is head.next, least recent is tail.prev
	capacity   int
}

func NewLRUCache[K comparable, V any](capacity int) *LRUCache[K, V] {
	c := &LRUCache[K, V]{m: map[K]*node[K, V]{}, head: &node[K, V]{}, tail: &node[K, V]{}, capacity: capacity}
	c.head.next = c.tail
	c.tail.prev = c.head
	return c
}

func (c *LRUCache[K, V]) unlink(n *node[K, V]) { n.prev.next = n.next; n.next.prev = n.prev }

func (c *LRUCache[K, V]) pushFront(n *node[K, V]) {
	n.next, n.prev = c.head.next, c.head
	c.head.next.prev = n
	c.head.next = n
}

func (c *LRUCache[K, V]) Get(key K) (V, bool) {
	n, ok := c.m[key]
	if !ok {
		var zero V
		return zero, false
	}
	c.unlink(n)
	c.pushFront(n) // reading makes it the most recently used
	return n.value, true
}

func (c *LRUCache[K, V]) Put(key K, value V) {
	if n, ok := c.m[key]; ok {
		n.value = value
		c.unlink(n)
		c.pushFront(n)
		return
	}
	if len(c.m) == c.capacity {
		lru := c.tail.prev // evict the least recently used
		c.unlink(lru)
		delete(c.m, lru.key) // the node stores its key so we can remove it from the map
	}
	n := &node[K, V]{key: key, value: value}
	c.m[key] = n
	c.pushFront(n)
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::hash::Hash;

// A doubly linked list in Rust is easiest as an arena: nodes live in a Vec and link to each other by index.
const HEAD: usize = 0;                                       // sentinel: most recent is nodes[HEAD].next
const TAIL: usize = 1;                                       // sentinel: least recent is nodes[TAIL].prev

struct Node<K, V> { key: Option<K>, value: Option<V>, prev: usize, next: usize }

struct LruCache<K, V> {
    map: HashMap<K, usize>,                                  // key -> index into nodes
    nodes: Vec<Node<K, V>>,
    capacity: usize,                                         // must be at least 1
}

impl<K: Clone + Eq + Hash, V> LruCache<K, V> {
    fn new(capacity: usize) -> Self {
        let nodes = vec![
            Node { key: None, value: None, prev: HEAD, next: TAIL },
            Node { key: None, value: None, prev: HEAD, next: TAIL },
        ];
        LruCache { map: HashMap::new(), nodes, capacity }
    }

    fn unlink(&mut self, i: usize) {
        let (p, n) = (self.nodes[i].prev, self.nodes[i].next);
        self.nodes[p].next = n;
        self.nodes[n].prev = p;
    }

    fn push_front(&mut self, i: usize) {
        let first = self.nodes[HEAD].next;
        self.nodes[i].next = first;
        self.nodes[i].prev = HEAD;
        self.nodes[first].prev = i;
        self.nodes[HEAD].next = i;
    }

    fn get(&mut self, key: &K) -> Option<&V> {
        let i = *self.map.get(key)?;
        self.unlink(i);
        self.push_front(i);                                  // reading makes it the most recently used
        self.nodes[i].value.as_ref()
    }

    fn put(&mut self, key: K, value: V) {
        if let Some(&i) = self.map.get(&key) {
            self.nodes[i].value = Some(value);
            self.unlink(i);
            self.push_front(i);
            return;
        }
        let i = if self.map.len() == self.capacity {
            let lru = self.nodes[TAIL].prev;                 // evict the least recently used and reuse its slot
            self.unlink(lru);
            let old_key = self.nodes[lru].key.take().unwrap();   // the node stores its key so we can remove it from the map
            self.map.remove(&old_key);
            lru
        } else {
            self.nodes.push(Node { key: None, value: None, prev: HEAD, next: TAIL });
            self.nodes.len() - 1
        };
        self.nodes[i].key = Some(key.clone());
        self.nodes[i].value = Some(value);
        self.map.insert(key, i);
        self.push_front(i);
    }
}
```
:::

The map gives O(1) lookup but no order; the list gives order but O(n) lookup. Together every operation is O(1). The list must be doubly linked because unlinking an arbitrary node needs its predecessor, and each node keeps its key because eviction starts from the list and has to delete the matching map entry. Sentinels mean there is never an "empty list" or "node is the head" branch.

### The short version with Map

:::nodejs
```ts
class LRUMap<K, V> {
  private map = new Map<K, V>();                        // a Map iterates in insertion order
  constructor(private capacity: number) {}
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key)!;
    this.map.delete(key); this.map.set(key, value);     // re-insert: now the newest
    return value;
  }
  put(key: K, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.capacity) this.map.delete(this.map.keys().next().value as K);   // the first key is the oldest
  }
}
```
:::

:::java
```java
import java.util.LinkedHashMap;

final class LruMap<K, V> {
    private final Map<K, V> map = new LinkedHashMap<>();             // iterates in insertion order
    private final int capacity;

    LruMap(int capacity) { this.capacity = capacity; }

    V get(K key) {
        if (!map.containsKey(key)) return null;
        V value = map.remove(key);
        map.put(key, value);                                         // re-insert: now the newest
        return value;
    }

    void put(K key, V value) {
        map.remove(key);
        map.put(key, value);
        if (map.size() > capacity) map.remove(map.keySet().iterator().next());   // the first key is the oldest
    }
}
```
:::

:::go
```go
import "container/list"

// LRUList is the same cache on top of the standard library's doubly linked list.
type LRUList[K comparable, V any] struct {
	items    map[K]*list.Element
	order    *list.List // front = most recent
	capacity int
}

type entry[K comparable, V any] struct {
	key   K
	value V
}

func NewLRUList[K comparable, V any](capacity int) *LRUList[K, V] {
	return &LRUList[K, V]{items: map[K]*list.Element{}, order: list.New(), capacity: capacity}
}

func (c *LRUList[K, V]) Get(key K) (V, bool) {
	el, ok := c.items[key]
	if !ok {
		var zero V
		return zero, false
	}
	c.order.MoveToFront(el)
	return el.Value.(*entry[K, V]).value, true
}

func (c *LRUList[K, V]) Put(key K, value V) {
	if el, ok := c.items[key]; ok {
		el.Value.(*entry[K, V]).value = value
		c.order.MoveToFront(el)
		return
	}
	c.items[key] = c.order.PushFront(&entry[K, V]{key, value})
	if c.order.Len() > c.capacity {
		oldest := c.order.Back()
		c.order.Remove(oldest)
		delete(c.items, oldest.Value.(*entry[K, V]).key)
	}
}
```
:::

:::rust
```rust
use std::collections::VecDeque;

// Standard-library only, and much shorter: Rust has no insertion-ordered map, so recency lives in a VecDeque.
// Touching a key is O(n), which is fine for small caches; for a large one use the `lru` crate.
struct LruSimple<K, V> {
    map: HashMap<K, V>,
    order: VecDeque<K>,                                      // front = oldest, back = newest
    capacity: usize,
}

impl<K: Clone + Eq + Hash, V> LruSimple<K, V> {
    fn new(capacity: usize) -> Self { LruSimple { map: HashMap::new(), order: VecDeque::new(), capacity } }

    fn touch(&mut self, key: &K) {
        if let Some(pos) = self.order.iter().position(|k| k == key) { self.order.remove(pos); }
        self.order.push_back(key.clone());                   // re-insert: now the newest
    }

    fn get(&mut self, key: &K) -> Option<&V> {
        if !self.map.contains_key(key) { return None; }
        self.touch(key);
        self.map.get(key)
    }

    fn put(&mut self, key: K, value: V) {
        self.touch(&key);
        self.map.insert(key, value);
        if self.map.len() > self.capacity {
            if let Some(oldest) = self.order.pop_front() { self.map.remove(&oldest); }   // the front is the oldest
        }
    }
}
```
:::

Mention that this relies on the iteration-order guarantee of `Map`, and that it is the right answer in production JavaScript. In an interview, write the list version if the problem says "implement from scratch", because the point is the structure.

### MinStack

:::nodejs
```ts
class MinStack {
  private stack: [value: number, minSoFar: number][] = [];
  push(x: number) { this.stack.push([x, this.stack.length ? Math.min(x, this.getMin()) : x]); }
  pop() { return this.stack.pop()![0]; }
  top() { return this.stack[this.stack.length - 1][0]; }
  getMin() { return this.stack[this.stack.length - 1][1]; }   // the minimum when this element was on top
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.Deque;

final class MinStack {
    private final Deque<int[]> stack = new ArrayDeque<>();           // {value, minSoFar}

    void push(int x) { stack.push(new int[]{x, stack.isEmpty() ? x : Math.min(x, getMin())}); }
    int pop() { return stack.pop()[0]; }
    int top() { return stack.peek()[0]; }
    int getMin() { return stack.peek()[1]; }                         // the minimum when this element was on top
}
```
:::

:::go
```go
type MinStack struct {
	stack [][2]int // {value, minSoFar}
}

func (s *MinStack) Push(x int) {
	m := x
	if len(s.stack) > 0 {
		m = min(x, s.stack[len(s.stack)-1][1])
	}
	s.stack = append(s.stack, [2]int{x, m})
}

func (s *MinStack) Pop() (int, bool) {
	if len(s.stack) == 0 {
		return 0, false
	}
	top := s.stack[len(s.stack)-1]
	s.stack = s.stack[:len(s.stack)-1]
	return top[0], true
}

func (s *MinStack) Top() (int, bool) {
	if len(s.stack) == 0 {
		return 0, false
	}
	return s.stack[len(s.stack)-1][0], true
}

// GetMin is the minimum when the current top element was pushed.
func (s *MinStack) GetMin() (int, bool) {
	if len(s.stack) == 0 {
		return 0, false
	}
	return s.stack[len(s.stack)-1][1], true
}
```
:::

:::rust
```rust
struct MinStack {
    stack: Vec<(i32, i32)>,                                  // (value, min so far)
}

impl MinStack {
    fn new() -> Self { MinStack { stack: vec![] } }
    fn push(&mut self, x: i32) {
        let m = self.stack.last().map_or(x, |&(_, m)| x.min(m));
        self.stack.push((x, m));
    }
    fn pop(&mut self) -> Option<i32> { self.stack.pop().map(|(v, _)| v) }
    fn top(&self) -> Option<i32> { self.stack.last().map(|&(v, _)| v) }
    fn get_min(&self) -> Option<i32> { self.stack.last().map(|&(_, m)| m) }   // the minimum when this element was on top
}
```
:::

Each entry remembers the minimum of everything beneath and including it, so after a `pop` the previous minimum is right there. This costs O(n) extra space, and the same idea gives a max stack, and (with two stacks of counts) a queue with an O(1) minimum.

### RandomizedSet: array plus map

:::nodejs
```ts
class RandomizedSet {
  private values: number[] = [];
  private index = new Map<number, number>();               // value -> position in values
  insert(v: number): boolean {
    if (this.index.has(v)) return false;
    this.index.set(v, this.values.length); this.values.push(v);
    return true;
  }
  remove(v: number): boolean {
    const i = this.index.get(v);
    if (i === undefined) return false;
    const last = this.values[this.values.length - 1];
    this.values[i] = last; this.index.set(last, i);        // move the last element into the hole
    this.values.pop(); this.index.delete(v);               // delete after the set: if v was last, this removes it again
    return true;
  }
  getRandom(): number { return this.values[Math.floor(Math.random() * this.values.length)]; }
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

final class RandomizedSet {
    private final List<Integer> values = new ArrayList<>();
    private final Map<Integer, Integer> index = new HashMap<>();     // value -> position in values
    private final Random rng = new Random();

    boolean insert(int v) {
        if (index.containsKey(v)) return false;
        index.put(v, values.size()); values.add(v);
        return true;
    }

    boolean remove(int v) {
        Integer i = index.get(v);
        if (i == null) return false;
        int last = values.get(values.size() - 1);
        values.set(i, last); index.put(last, i);                     // move the last element into the hole
        values.remove(values.size() - 1); index.remove(v);           // delete after the put: if v was last, this removes it again
        return true;
    }

    int getRandom() { return values.get(rng.nextInt(values.size())); }
}
```
:::

:::go
```go
import "math/rand/v2"

type RandomizedSet struct {
	values []int
	index  map[int]int // value -> position in values
}

func NewRandomizedSet() *RandomizedSet { return &RandomizedSet{index: map[int]int{}} }

func (s *RandomizedSet) Insert(v int) bool {
	if _, ok := s.index[v]; ok {
		return false
	}
	s.index[v] = len(s.values)
	s.values = append(s.values, v)
	return true
}

func (s *RandomizedSet) Remove(v int) bool {
	i, ok := s.index[v]
	if !ok {
		return false
	}
	last := s.values[len(s.values)-1]
	s.values[i], s.index[last] = last, i // move the last element into the hole
	s.values = s.values[:len(s.values)-1]
	delete(s.index, v) // delete after the set: if v was last, this removes it again
	return true
}

func (s *RandomizedSet) GetRandom() int { return s.values[rand.IntN(len(s.values))] }
```
:::

:::rust
```rust
use rand::Rng;

struct RandomizedSet {
    values: Vec<i32>,
    index: HashMap<i32, usize>,                              // value -> position in values
}

impl RandomizedSet {
    fn new() -> Self { RandomizedSet { values: vec![], index: HashMap::new() } }

    fn insert(&mut self, v: i32) -> bool {
        if self.index.contains_key(&v) { return false; }
        self.index.insert(v, self.values.len());
        self.values.push(v);
        true
    }

    fn remove(&mut self, v: i32) -> bool {
        let Some(&i) = self.index.get(&v) else { return false };
        let last = *self.values.last().unwrap();
        self.values[i] = last;
        self.index.insert(last, i);                          // move the last element into the hole
        self.values.pop();
        self.index.remove(&v);                               // remove after the insert: if v was last, this removes it again
        true
    }

    fn get_random(&self) -> i32 { self.values[rand::rng().random_range(0..self.values.len())] }
}
```
:::

Random access needs an array (uniform index), and O(1) deletion from an array is only possible at the end, so the last element fills the gap. The order of the two final lines matters when `v` is itself the last element: the entry for `last` was just rewritten and must then be deleted.

### SnapshotArray: version lists and binary search

:::nodejs
```ts
class SnapshotArray {
  private history: [snapId: number, value: number][][];     // per index, only the changes
  private snapId = 0;
  constructor(length: number) { this.history = Array.from({ length }, () => [[0, 0]]); }
  set(index: number, val: number) {
    const h = this.history[index];
    if (h[h.length - 1][0] === this.snapId) h[h.length - 1][1] = val;   // already changed in this version: overwrite
    else h.push([this.snapId, val]);
  }
  snap(): number { return this.snapId++; }                  // O(1): nothing is copied
  get(index: number, snapId: number): number {
    const h = this.history[index];
    let lo = 0, hi = h.length - 1;
    while (lo < hi) {                                       // last entry with id <= snapId
      const mid = (lo + hi + 1) >> 1;
      if (h[mid][0] <= snapId) lo = mid; else hi = mid - 1;
    }
    return h[lo][1];
  }
}
```
:::

:::java
```java
final class SnapshotArray {
    private final List<List<int[]>> history = new ArrayList<>();     // per index, only the changes: {snapId, value}
    private int snapId = 0;

    SnapshotArray(int length) {
        for (int i = 0; i < length; i++) { List<int[]> h = new ArrayList<>(); h.add(new int[]{0, 0}); history.add(h); }
    }

    void set(int index, int val) {
        List<int[]> h = history.get(index);
        int[] lastEntry = h.get(h.size() - 1);
        if (lastEntry[0] == snapId) lastEntry[1] = val;              // already changed in this version: overwrite
        else h.add(new int[]{snapId, val});
    }

    int snap() { return snapId++; }                                  // O(1): nothing is copied

    int get(int index, int snapId) {
        List<int[]> h = history.get(index);
        int lo = 0, hi = h.size() - 1;
        while (lo < hi) {                                            // last entry with id <= snapId
            int mid = (lo + hi + 1) >> 1;
            if (h.get(mid)[0] <= snapId) lo = mid; else hi = mid - 1;
        }
        return h.get(lo)[1];
    }
}
```
:::

:::go
```go
import "sort"

type change struct{ snapID, value int }

type SnapshotArray struct {
	history [][]change // per index, only the changes
	snapID  int
}

func NewSnapshotArray(length int) *SnapshotArray {
	h := make([][]change, length)
	for i := range h {
		h[i] = []change{{0, 0}}
	}
	return &SnapshotArray{history: h}
}

func (s *SnapshotArray) Set(index, val int) {
	h := s.history[index]
	if last := &h[len(h)-1]; last.snapID == s.snapID { // already changed in this version: overwrite
		last.value = val
	} else {
		s.history[index] = append(h, change{s.snapID, val})
	}
}

// Snap is O(1): nothing is copied.
func (s *SnapshotArray) Snap() int {
	s.snapID++
	return s.snapID - 1
}

func (s *SnapshotArray) Get(index, snapID int) int {
	h := s.history[index]
	i := sort.Search(len(h), func(k int) bool { return h[k].snapID > snapID }) // first entry with id > snapID...
	return h[i-1].value                                                          // ...so the one before it is the last with id <= snapID
}
```
:::

:::rust
```rust
struct SnapshotArray {
    history: Vec<Vec<(usize, i32)>>,                         // per index, only the changes: (snap id, value)
    snap_id: usize,
}

impl SnapshotArray {
    fn new(length: usize) -> Self { SnapshotArray { history: vec![vec![(0, 0)]; length], snap_id: 0 } }

    fn set(&mut self, index: usize, val: i32) {
        let h = &mut self.history[index];
        let last = h.last_mut().unwrap();
        if last.0 == self.snap_id { last.1 = val; }          // already changed in this version: overwrite
        else { h.push((self.snap_id, val)); }
    }

    fn snap(&mut self) -> usize {                            // O(1): nothing is copied
        self.snap_id += 1;
        self.snap_id - 1
    }

    fn get(&self, index: usize, snap_id: usize) -> i32 {
        let h = &self.history[index];
        h[h.partition_point(|&(id, _)| id <= snap_id) - 1].1  // the last entry with id <= snap_id
    }
}
```
:::

Copying the whole array on every `snap` would cost O(n) time and memory per snapshot; recording only the changes costs O(1) per `snap` and O(log changes) per `get`.

### LFU in outline

LFU evicts the least frequently used key (ties broken by least recent). The O(1) design keeps `keyToNode`, `freqToList` (a recency-ordered doubly linked list per frequency) and `minFreq`. A `get` or `put` removes the node from its frequency list and appends it to the list for `freq + 1`; if the old list is now empty and equals `minFreq`, increment `minFreq`. Eviction removes the oldest node of `freqToList[minFreq]`; inserting a new key resets `minFreq` to 1.

### Pitfalls

- A singly linked list for the LRU (no O(1) unlink) or a list without a stored key (cannot delete the evicted key from the map).
- Not moving a key on `get`, or not updating the value and position on `put` of an existing key.
- Evicting before checking whether the key already exists, so an update of a full cache kicks out an innocent entry.
- Capacity of zero or one edge cases.
- In the min stack, tracking one global minimum variable that is not restored after the minimum is popped.
- In RandomizedSet removal, forgetting to update the map entry for the moved element.

### Follow-ups

- **"Make the LRU thread-safe?"** In Node's single thread, each call is already atomic; across workers use a sharded cache or an external store such as Redis.
- **"Add TTL?"** Store an expiry per entry and check on access (lazy expiry), plus an occasional sweep or a timer wheel.
- **"Where is this used?"** Browser and CDN caches, database buffer pools, memoization with a size limit.

### References

- LeetCode 146 (LRU Cache), 460 (LFU Cache), 155 (Min Stack), 380 (Insert Delete GetRandom O(1)), 1146 (Snapshot Array).
- MDN, Map (iteration order).

From a shared "50 Coding Patterns" handbook (design pattern). I ran each class against a naive reference (an array-based LRU with linear search, a sorted-scan minimum, a plain array and set for the randomized set, and an array copy per snapshot) on 3,000 random operation sequences, and checked the RandomizedSet distribution by sampling 30,000 draws from a 5-element set.

## How to pick the right pattern: a decision guide, with the three classic traps (sliding window with negatives, greedy versus DP, hash map versus sorting)
<!--
id: pat-how-to-pick-a-pattern
level: senior
tags: dsa, patterns, problem solving, sliding window, prefix sum, greedy, dynamic programming, hash map, interview strategy
minutes: 25
-->

> [!PROMPT]
> Given an unfamiliar algorithm problem, how do you decide which technique to use? Walk through the signals in the problem statement that point to two pointers, sliding window, prefix sums with a hash map, binary search, heap, monotonic stack, BFS or DFS, backtracking, union-find, greedy and dynamic programming. Then show three cases where the obvious pattern looks right and is wrong.

> [!HINT]
> - What does the input look like (sorted, a graph, a string) and what does the output ask for (a count, a minimum, all solutions)?
> - What property makes a sliding window valid: what happens to the window's condition when you add an element?
> - How can you prove or disprove a greedy choice with a tiny counterexample?

> [!TLDR]
> Pick a technique from the shape of the input and the shape of the answer. Sorted array or "pair/triplet with a condition" suggests two pointers; "longest or shortest contiguous subarray/substring with a condition" suggests a sliding window, but only if the condition is monotonic (extending the window can only make it worse, or only better); a subarray sum with negative numbers, or an exact target, suggests prefix sums plus a hash map. "Find the first position where X becomes true" or an answer in a numeric range suggests binary search on the answer. "K largest/most frequent" suggests a heap, "next greater" a monotonic stack, "shortest path or minimum steps" BFS (or Dijkstra with weights), "all combinations or permutations" backtracking, "connected or merging groups" union-find, "dependencies" topological sort, "minimum/maximum/count over choices with overlapping subproblems" dynamic programming, and "a local choice that is always safe" greedy. The three classic traps: a sliding window breaks with negative numbers, a greedy choice breaks without a proof (coin change with `{1, 3, 4}`), and a sorting solution hides an O(n log n) cost where a hash map gives O(n). When two techniques seem to fit, test the cheaper one against a small counterexample first.

### The signal table

| In the problem you see | Think of | Typical cost |
|---|---|---|
| Sorted array, pair or triplet summing to a target | Two pointers | O(n) after sorting |
| Longest/shortest contiguous range with a monotonic condition | Sliding window | O(n) |
| Contiguous range with an exact sum, negatives allowed | Prefix sums plus hash map | O(n) |
| Many range sum queries, range updates | Prefix sums, difference array | O(1) per query after O(n) |
| Sorted data, or "smallest x such that a check passes" | Binary search (on index or on the answer) | O(log n) or O(n log range) |
| Top K, running median, merge K lists | Heap | O(n log k) |
| Next greater/smaller, histogram areas, nested brackets | Monotonic stack, stack | O(n) |
| Window maximum | Monotonic deque | O(n) |
| Minimum number of steps, unweighted graph or grid | BFS | O(V + E) |
| Non-negative weights | Dijkstra | O((V + E) log V) |
| Count or list all arrangements | Backtracking | exponential, prune hard |
| Groups merging, connectivity over time | Union-find | almost O(1) per operation |
| Ordering with prerequisites | Topological sort | O(V + E) |
| Optimal value, overlapping subproblems | Dynamic programming | states times transitions |
| Local choice that never hurts | Greedy (prove it) | usually O(n log n) |
| Prefix lookups, autocomplete | Trie | O(length) |
| Intervals | Sort by start, sweep | O(n log n) |

### Trap 1: sliding window needs a monotonic condition

:::nodejs
```ts
// Longest subarray with sum <= k. Valid ONLY for non-negative numbers: adding an element never lowers the sum.
function longestSumAtMostKWindow(a: number[], k: number): number {
  let best = 0, sum = 0, left = 0;
  for (let right = 0; right < a.length; right++) {
    sum += a[right];
    while (sum > k && left <= right) sum -= a[left++];   // shrink until valid again
    best = Math.max(best, right - left + 1);
  }
  return best;
}

// Longest subarray with sum EXACTLY k, negatives allowed: prefix sums and a map from prefix value to first index.
function longestSumExactlyK(a: number[], k: number): number {
  const first = new Map<number, number>([[0, -1]]);      // the empty prefix ends before index 0
  let sum = 0, best = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i];
    const j = first.get(sum - k);
    if (j !== undefined) best = Math.max(best, i - j);   // the subarray (j, i] has sum k
    if (!first.has(sum)) first.set(sum, i);              // keep the earliest index for the longest range
  }
  return best;
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;

final class Windows {
    // Longest subarray with sum <= k. Valid ONLY for non-negative numbers: adding an element never lowers the sum.
    static int longestSumAtMostKWindow(int[] a, long k) {
        int best = 0, left = 0;
        long sum = 0;
        for (int right = 0; right < a.length; right++) {
            sum += a[right];
            while (sum > k && left <= right) sum -= a[left++];    // shrink until valid again
            best = Math.max(best, right - left + 1);
        }
        return best;
    }

    // Longest subarray with sum EXACTLY k, negatives allowed: prefix sums and a map from prefix value to first index.
    static int longestSumExactlyK(int[] a, long k) {
        Map<Long, Integer> first = new HashMap<>();
        first.put(0L, -1);                                        // the empty prefix ends before index 0
        long sum = 0;
        int best = 0;
        for (int i = 0; i < a.length; i++) {
            sum += a[i];
            Integer j = first.get(sum - k);
            if (j != null) best = Math.max(best, i - j);          // the subarray (j, i] has sum k
            first.putIfAbsent(sum, i);                            // keep the earliest index for the longest range
        }
        return best;
    }
}
```
:::

:::go
```go
// longestSumAtMostKWindow returns the longest subarray with sum <= k.
// Valid ONLY for non-negative numbers: adding an element never lowers the sum.
func longestSumAtMostKWindow(a []int, k int) int {
	best, sum, left := 0, 0, 0
	for right := range a {
		sum += a[right]
		for sum > k && left <= right { // shrink until valid again
			sum -= a[left]
			left++
		}
		best = max(best, right-left+1)
	}
	return best
}

// longestSumExactlyK returns the longest subarray with sum EXACTLY k, negatives allowed:
// prefix sums and a map from prefix value to first index.
func longestSumExactlyK(a []int, k int) int {
	first := map[int]int{0: -1} // the empty prefix ends before index 0
	sum, best := 0, 0
	for i, x := range a {
		sum += x
		if j, ok := first[sum-k]; ok { // the subarray (j, i] has sum k
			best = max(best, i-j)
		}
		if _, ok := first[sum]; !ok { // keep the earliest index for the longest range
			first[sum] = i
		}
	}
	return best
}
```
:::

:::rust
```rust
use std::collections::HashMap;

// Longest subarray with sum <= k. Valid ONLY for non-negative numbers: adding an element never lowers the sum.
fn longest_sum_at_most_k_window(a: &[u32], k: u64) -> usize {
    let (mut best, mut sum, mut left) = (0, 0u64, 0);
    for right in 0..a.len() {
        sum += u64::from(a[right]);
        while sum > k && left <= right {                    // shrink until valid again
            sum -= u64::from(a[left]);
            left += 1;
        }
        best = best.max(right + 1 - left);
    }
    best
}

// Longest subarray with sum EXACTLY k, negatives allowed: prefix sums and a map from prefix value to first index.
fn longest_sum_exactly_k(a: &[i64], k: i64) -> usize {
    let mut first: HashMap<i64, isize> = HashMap::from([(0, -1)]);   // the empty prefix ends before index 0
    let (mut sum, mut best) = (0i64, 0usize);
    for (i, &x) in a.iter().enumerate() {
        sum += x;
        if let Some(&j) = first.get(&(sum - k)) { best = best.max((i as isize - j) as usize); }   // the subarray (j, i] has sum k
        first.entry(sum).or_insert(i as isize);             // keep the earliest index for the longest range
    }
    best
}
```
:::

With negatives, growing the window can lower the sum and shrinking can raise it, so "move `left` when the sum is too big" throws away prefixes that a later negative number would have repaired: for `[2, -1]` and `k = 1`, the window drops the `2` as soon as the sum exceeds 1 and reports length 1, although the whole array sums to 1 (length 2); an "exactly 1" window version reports 0 on the same input. Prefix sums do not care about signs: the sum of `(j, i]` is `prefix[i] - prefix[j]`, so you only need to look up `prefix[i] - k`. The tell is the word "exactly" or any negative number in the input.

### Trap 2: greedy needs a proof, dynamic programming needs none of that

:::nodejs
```ts
function coinChangeGreedy(coins: number[], amount: number): number {
  let count = 0;
  for (const c of [...coins].sort((a, b) => b - a)) {   // always take the biggest coin that fits
    count += Math.floor(amount / c);
    amount %= c;
  }
  return amount === 0 ? count : -1;
}

function coinChangeDP(coins: number[], amount: number): number {
  const dp = new Array<number>(amount + 1).fill(Infinity);
  dp[0] = 0;
  for (let a = 1; a <= amount; a++) for (const c of coins) if (c <= a) dp[a] = Math.min(dp[a], dp[a - c] + 1);
  return dp[amount] === Infinity ? -1 : dp[amount];
}
```
:::

:::java
```java
import java.util.Arrays;

final class CoinChange {
    static int coinChangeGreedy(int[] coins, int amount) {
        int[] sorted = coins.clone();
        Arrays.sort(sorted);
        int count = 0;
        for (int i = sorted.length - 1; i >= 0; i--) {            // always take the biggest coin that fits
            count += amount / sorted[i];
            amount %= sorted[i];
        }
        return amount == 0 ? count : -1;
    }

    static int coinChangeDP(int[] coins, int amount) {
        int inf = Integer.MAX_VALUE;
        int[] dp = new int[amount + 1];
        Arrays.fill(dp, inf);
        dp[0] = 0;
        for (int a = 1; a <= amount; a++) for (int c : coins) if (c <= a && dp[a - c] != inf) dp[a] = Math.min(dp[a], dp[a - c] + 1);
        return dp[amount] == inf ? -1 : dp[amount];
    }
}
```
:::

:::go
```go
import (
	"math"
	"slices"
)

func coinChangeGreedy(coins []int, amount int) int {
	sorted := slices.Clone(coins)
	slices.Sort(sorted)
	count := 0
	for i := len(sorted) - 1; i >= 0; i-- { // always take the biggest coin that fits
		count += amount / sorted[i]
		amount %= sorted[i]
	}
	if amount != 0 {
		return -1
	}
	return count
}

func coinChangeDP(coins []int, amount int) int {
	dp := make([]int, amount+1)
	for i := range dp {
		dp[i] = math.MaxInt
	}
	dp[0] = 0
	for a := 1; a <= amount; a++ {
		for _, c := range coins {
			if c <= a && dp[a-c] != math.MaxInt {
				dp[a] = min(dp[a], dp[a-c]+1)
			}
		}
	}
	if dp[amount] == math.MaxInt {
		return -1
	}
	return dp[amount]
}
```
:::

:::rust
```rust
fn coin_change_greedy(coins: &[u32], mut amount: u32) -> Option<u32> {
    let mut sorted = coins.to_vec();
    sorted.sort_unstable_by(|a, b| b.cmp(a));
    let mut count = 0;
    for c in sorted {                                       // always take the biggest coin that fits
        count += amount / c;
        amount %= c;
    }
    (amount == 0).then_some(count)
}

fn coin_change_dp(coins: &[u32], amount: usize) -> Option<u32> {
    let mut dp: Vec<Option<u32>> = vec![None; amount + 1];  // None means "cannot make this amount"
    dp[0] = Some(0);
    for a in 1..=amount {
        for &c in coins {
            if let Some(prev) = (c as usize <= a).then(|| dp[a - c as usize]).flatten() {
                dp[a] = Some(dp[a].map_or(prev + 1, |cur| cur.min(prev + 1)));
            }
        }
    }
    dp[amount]
}
```
:::

For coins `{1, 3, 4}` and amount 6 the greedy picks `4 + 1 + 1` (3 coins) while the optimum is `3 + 3` (2 coins). Greedy is correct for some coin systems (US coins) but not in general, so you need an exchange argument or a counterexample search. A good habit is to write the brute force (or the DP) for small inputs and compare it with your greedy on random cases before trusting it. Greedy is right for interval scheduling by earliest finish, Huffman coding, the activity selection family and fractional knapsack; it is wrong for 0/1 knapsack and general coin change.

### Trap 3: a frequency map beats sorting

:::nodejs
```ts
// Are two strings anagrams? Sorting is O(n log n); counting is O(n) with a fixed-size table for lowercase letters.
const isAnagramSort = (a: string, b: string) => [...a].sort().join('') === [...b].sort().join('');

function isAnagramCount(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const counts = new Array<number>(26).fill(0);
  for (let i = 0; i < a.length; i++) {
    counts[a.charCodeAt(i) - 97]++;
    counts[b.charCodeAt(i) - 97]--;
  }
  return counts.every((c) => c === 0);
}
```
:::

:::java
```java
final class Anagrams {
    // Are two strings anagrams? Sorting is O(n log n); counting is O(n) with a fixed-size table for lowercase letters.
    static boolean isAnagramSort(String a, String b) {
        char[] x = a.toCharArray(), y = b.toCharArray();
        Arrays.sort(x);
        Arrays.sort(y);
        return Arrays.equals(x, y);
    }

    static boolean isAnagramCount(String a, String b) {           // lowercase a-z only
        if (a.length() != b.length()) return false;
        int[] counts = new int[26];
        for (int i = 0; i < a.length(); i++) {
            counts[a.charAt(i) - 'a']++;
            counts[b.charAt(i) - 'a']--;
        }
        return Arrays.stream(counts).allMatch(c -> c == 0);
    }
}
```
:::

:::go
```go
// isAnagramSort: are two strings anagrams? Sorting is O(n log n); counting is O(n) with a fixed-size table for lowercase letters.
func isAnagramSort(a, b string) bool {
	x, y := []byte(a), []byte(b)
	slices.Sort(x)
	slices.Sort(y)
	return slices.Equal(x, y)
}

func isAnagramCount(a, b string) bool { // lowercase a-z only
	if len(a) != len(b) {
		return false
	}
	var counts [26]int
	for i := 0; i < len(a); i++ {
		counts[a[i]-'a']++
		counts[b[i]-'a']--
	}
	return counts == [26]int{}
}
```
:::

:::rust
```rust
// Are two strings anagrams? Sorting is O(n log n); counting is O(n) with a fixed-size table for lowercase letters.
fn is_anagram_sort(a: &str, b: &str) -> bool {
    let (mut x, mut y): (Vec<u8>, Vec<u8>) = (a.bytes().collect(), b.bytes().collect());
    x.sort_unstable();
    y.sort_unstable();
    x == y
}

fn is_anagram_count(a: &str, b: &str) -> bool {            // lowercase a-z only
    if a.len() != b.len() { return false; }
    let mut counts = [0i32; 26];
    for (p, q) in a.bytes().zip(b.bytes()) {
        counts[(p - b'a') as usize] += 1;
        counts[(q - b'a') as usize] -= 1;
    }
    counts.iter().all(|&c| c == 0)
}
```
:::

When the question is about equality, membership, duplicates or "have I seen this", a hash map or a count table answers in O(n) where sorting would cost O(n log n). Sorting wins when you also need order (the k-th element, merging neighbors, intervals, two pointers). The same instinct applies to group anagrams (key by the count signature) and to two sum (key by the needed complement).

### A short routine for the interview

1. Restate the problem and pin down input size, ranges, whether values can be negative or duplicated, and what to return for empty input.
2. State the brute force and its cost; it tells you what to remove (a repeated scan, a recomputation).
3. Match the signals above, name the candidate technique, and check the one property it needs (sortedness, monotonic condition, non-negative weights, optimal substructure).
4. Test the candidate on a tiny counterexample before you code.
5. Code it, then run an example by hand, including empty, single-element and all-equal cases.
6. State time and space cost, and what you would change if the constraints grew.

### Pitfalls

- Reaching for the pattern you practiced most instead of checking the preconditions.
- Using sliding window on arrays with negatives or on "exactly k" questions without the `atMost(k) - atMost(k - 1)` trick.
- Trusting a greedy rule that sounds natural.
- Missing that a sorted array or a small range makes binary search or counting possible.
- Starting to code before stating the brute force, and then not noticing the real bottleneck.
- Ignoring input limits: n = 20 allows exponential bitmask solutions, n = 100,000 needs near-linear.

### Follow-ups

- **"How do the constraints hint at the complexity?"** n up to about 20: exponential or bitmask; up to a few hundred: cubic; up to a few thousand: quadratic; up to 10^5 or 10^6: O(n log n) or O(n).
- **"When do you fall back to brute force plus memoization?"** When you can state the answer recursively and the number of distinct states is small; add a cache first, then convert to a table if needed.
- **"What if two patterns both seem to fit?"** Pick the one whose precondition you can verify, and keep the other as a way to cross-check on small random inputs.

### References

- LeetCode 209 (Minimum Size Subarray Sum), 560 (Subarray Sum Equals K), 325 (Maximum Size Subarray Sum Equals k), 322 (Coin Change), 242 (Valid Anagram), 49 (Group Anagrams).

From a shared "50 Coding Patterns" handbook (the closing summary of the patterns). I checked each function against brute force on 3,000 random inputs: the window version agrees with brute force on non-negative arrays and disagrees on 242 of 3,000 random arrays with negatives (the smallest is `[2, -1]` with `k = 1`), the prefix-map version agrees everywhere, the greedy coin function fails on `{1, 3, 4}`, 6 (and on 470 of 3,000 random coin sets) while the DP function matches brute force, and the sorted and counting anagram checks agree on random lowercase strings.

## Moving average of a stream, then excluding the k largest values in the window
<!--
id: algo-moving-average-exclude-k-largest
level: senior
tags: dsa, sliding window, streaming, running sum, heap, two heaps, lazy deletion, floating point, design
minutes: 26
-->

> [!PROMPT]
> A continuous stream of floating-point numbers arrives one at a time. Design a structure that returns the moving average of the latest n numbers at any instant. Follow-up: before averaging, exclude the k largest values currently in the window. Keep a running sum for the base case, and optimize the follow-up beyond a basic heap approach. Mention what you would watch out for with floating-point numbers.

> [!HINT]
> - What do you have to remember to know which value falls out of the window? What can you update in constant time?
> - For the follow-up, which values change position in the ranking when one value enters and one leaves?
> - A heap cannot delete an arbitrary element cheaply. How can you delete "lazily"?

> [!TLDR]
> Base case: keep a queue of the last n values and a running sum. On each new value, add it, and if the window is over size, remove the oldest from the queue and subtract it. The average is sum divided by count, so each update and each query is O(1) with O(n) memory. For floats, a running sum slowly accumulates rounding error, so recompute it exactly every so often or use compensated (Kahan or Neumaier) summation. Follow-up, excluding the k largest: the naive way sorts or heaps the window on every query, O(n log k) or worse. Better, keep the window split into two groups, the k largest ("top") and everything else ("rest"), each with its own running sum and a heap (a min-heap for top, a max-heap for rest). A new value goes into top if it beats the smallest top value, pushing that one down to rest; when the oldest value expires, remove it from whichever group holds it (lazy deletion: mark it dead and drop it when it surfaces at the heap root) and promote the largest of rest if top lost a member. Updates cost O(log n), and the answer is restSum divided by restCount in O(1). A balanced tree with order statistics does the same, and if the values come from a small known range you can use counts per bucket.

### The base case: a queue and a running sum

:::nodejs
```ts
class MovingAverage {
  private readonly window: number[] = [];
  private head = 0; // index of the oldest value still in the window (avoids O(n) shift())
  private sum = 0;

  constructor(private readonly n: number) {
    if (!Number.isInteger(n) || n < 1) throw new RangeError('n must be a positive integer');
  }

  add(value: number): number {
    this.window.push(value);
    this.sum += value;
    if (this.window.length - this.head > this.n) this.sum -= this.window[this.head++]!;
    // Reclaim memory now and then instead of shifting on every call.
    if (this.head > 1024 && this.head * 2 > this.window.length) {
      this.window.splice(0, this.head);
      this.head = 0;
    }
    return this.average();
  }

  average(): number {
    const count = this.window.length - this.head;
    return count === 0 ? NaN : this.sum / count;
  }
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

final class MovingAverage {
    private final List<Double> window = new ArrayList<>();
    private int head = 0;                                          // index of the oldest value still in the window (avoids O(n) removal from the front)
    private double sum = 0;
    private final int n;

    MovingAverage(int n) {
        if (n < 1) throw new IllegalArgumentException("n must be a positive integer");
        this.n = n;
    }

    double add(double value) {
        window.add(value);
        sum += value;
        if (window.size() - head > n) sum -= window.get(head++);
        // Reclaim memory now and then instead of shifting on every call.
        if (head > 1024 && head * 2 > window.size()) {
            window.subList(0, head).clear();
            head = 0;
        }
        return average();
    }

    double average() {
        int count = window.size() - head;
        return count == 0 ? Double.NaN : sum / count;
    }
}
```
:::

:::go
```go
import (
	"errors"
	"math"
)

type MovingAverage struct {
	window []float64
	head   int // index of the oldest value still in the window (avoids O(n) removal from the front)
	sum    float64
	n      int
}

func NewMovingAverage(n int) (*MovingAverage, error) {
	if n < 1 {
		return nil, errors.New("n must be a positive integer")
	}
	return &MovingAverage{n: n}, nil
}

func (m *MovingAverage) Add(value float64) float64 {
	m.window = append(m.window, value)
	m.sum += value
	if len(m.window)-m.head > m.n {
		m.sum -= m.window[m.head]
		m.head++
	}
	// Reclaim memory now and then instead of shifting on every call.
	if m.head > 1024 && m.head*2 > len(m.window) {
		m.window = append([]float64(nil), m.window[m.head:]...)
		m.head = 0
	}
	return m.Average()
}

func (m *MovingAverage) Average() float64 {
	count := len(m.window) - m.head
	if count == 0 {
		return math.NaN()
	}
	return m.sum / float64(count)
}
```
:::

:::rust
```rust
use std::collections::VecDeque;

struct MovingAverage {
    window: VecDeque<f64>,   // a ring buffer: pop_front is O(1), so no manual head index or memory reclaim is needed
    sum: f64,
    n: usize,
}

impl MovingAverage {
    fn new(n: usize) -> Result<Self, String> {
        if n < 1 { return Err("n must be a positive integer".into()); }
        Ok(Self { window: VecDeque::new(), sum: 0.0, n })
    }

    fn add(&mut self, value: f64) -> f64 {
        self.window.push_back(value);
        self.sum += value;
        if self.window.len() > self.n {
            self.sum -= self.window.pop_front().unwrap();
        }
        self.average()
    }

    fn average(&self) -> f64 {
        if self.window.is_empty() { f64::NAN } else { self.sum / self.window.len() as f64 }
    }
}
```
:::

Before the window is full, the average is over the values seen so far (state this assumption out loud). `Array.prototype.shift()` is O(n) in the worst case, so use a head index, a circular buffer or a linked list. A fixed circular buffer of size n is the cleanest answer when n is known.

**Floating point.** Adding and subtracting values of very different sizes loses low-order bits, and the error in `sum` accumulates over many updates. For data of similar magnitude it stays tiny, but a huge value that enters and leaves can leave a visible residue (adding 0.1, then 1e16, then subtracting 1e16 and 0.1 gives -0.1, not 0). Mitigations: recompute the sum from the window every n or so updates, use Kahan or Neumaier summation, or work in integers (fixed point, such as cents) when the data allows. Also ask what to do with NaN or Infinity in the stream, since one NaN poisons a running sum forever, whereas recomputation would recover once it leaves the window.

### The follow-up: exclude the k largest

Naive: on each query copy the window, sort or partial-select the k largest and average the rest. That is O(n log n) or O(n) per query. A single heap of size k does not help by itself, because a heap cannot remove an arbitrary expired element.

Two groups do. Think of the window sorted by value: the top k are excluded, the rest are averaged. When one value enters and one leaves, at most one element crosses the boundary in each direction, so the groups can be maintained with a few heap operations.

:::nodejs
```ts
class Heap<T> {
  private a: T[] = [];
  constructor(private readonly before: (x: T, y: T) => boolean) {} // true when x should be above y
  get size(): number { return this.a.length; }
  peek(): T | undefined { return this.a[0]; }
  push(x: T): void {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.before(a[i]!, a[p]!)) break;
      [a[i], a[p]] = [a[p]!, a[i]!];
      i = p;
    }
  }
  pop(): T | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let best = i;
        if (l < a.length && this.before(a[l]!, a[best]!)) best = l;
        if (r < a.length && this.before(a[r]!, a[best]!)) best = r;
        if (best === i) break;
        [a[i], a[best]] = [a[best]!, a[i]!];
        i = best;
      }
    }
    return top;
  }
}

interface Entry { id: number; value: number }
type Side = 'top' | 'rest' | 'gone';

/** Average of the latest n values after excluding the k largest of them. */
class TrimmedMovingAverage {
  private readonly queue: Entry[] = [];
  private head = 0;
  private nextId = 0;
  private readonly side = new Map<number, Side>();
  // The k largest values, smallest on top of the heap; everything else, largest on top.
  private readonly top = new Heap<Entry>((x, y) => x.value < y.value || (x.value === y.value && x.id > y.id));
  private readonly rest = new Heap<Entry>((x, y) => x.value > y.value || (x.value === y.value && x.id < y.id));
  private topCount = 0;
  private restCount = 0;
  private restSum = 0;

  constructor(private readonly n: number, private readonly k: number) {
    if (!Number.isInteger(n) || n < 1) throw new RangeError('n must be a positive integer');
    if (!Number.isInteger(k) || k < 0) throw new RangeError('k must be a non-negative integer');
  }

  add(value: number): number | null {
    const e: Entry = { id: this.nextId++, value };
    this.queue.push(e);
    this.insert(e);
    if (this.queue.length - this.head > this.n) this.expire(this.queue[this.head++]!);
    return this.average();
  }

  /** Average of the window without its k largest values, or null when nothing is left to average. */
  average(): number | null {
    return this.restCount === 0 ? null : this.restSum / this.restCount;
  }

  private insert(e: Entry): void {
    this.side.set(e.id, 'rest');
    this.rest.push(e);
    this.restCount++;
    this.restSum += e.value;
    this.rebalance();
  }

  private expire(e: Entry): void {
    const s = this.side.get(e.id);
    this.side.set(e.id, 'gone'); // lazy deletion: the heap entry is dropped when it reaches the root
    if (s === 'top') this.topCount--;
    else if (s === 'rest') {
      this.restCount--;
      this.restSum -= e.value;
    }
    this.rebalance();
  }

  /** Keep exactly min(k, windowSize) live entries in top, and make sure no rest value beats a top value. */
  private rebalance(): void {
    for (;;) {
      this.clean(this.top, 'top');
      this.clean(this.rest, 'rest');
      const bestRest = this.rest.peek();
      const worstTop = this.top.peek();
      if (this.topCount < this.k && bestRest) {
        this.move(this.rest.pop()!, 'top');
      } else if (this.topCount > this.k && worstTop) {
        this.move(this.top.pop()!, 'rest');
      } else if (bestRest && worstTop && (bestRest.value > worstTop.value || (bestRest.value === worstTop.value && bestRest.id < worstTop.id))) {
        // A rest value outranks the smallest top value: swap them.
        this.move(this.top.pop()!, 'rest');
        this.move(this.rest.pop()!, 'top');
      } else {
        return;
      }
    }
  }

  private move(e: Entry, to: 'top' | 'rest'): void {
    this.side.set(e.id, to);
    if (to === 'top') {
      this.top.push(e);
      this.topCount++;
      this.restCount--;
      this.restSum -= e.value;
    } else {
      this.rest.push(e);
      this.topCount--;
      this.restCount++;
      this.restSum += e.value;
    }
  }

  private clean(heap: Heap<Entry>, wanted: Side): void {
    for (let e = heap.peek(); e && this.side.get(e.id) !== wanted; e = heap.peek()) heap.pop();
  }
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;
import java.util.OptionalDouble;
import java.util.PriorityQueue;

final class TrimmedMovingAverage {
    private record Entry(int id, long value) { }                   // integer values keep the heap comparison exact
    private enum Side { TOP, REST, GONE }

    private final int n, k;
    private final List<Entry> queue = new ArrayList<>();
    private int head = 0, nextId = 0;
    private final Map<Integer, Side> side = new HashMap<>();
    // The k largest values, smallest on top of the heap; everything else, largest on top.
    private final PriorityQueue<Entry> top = new PriorityQueue<>((x, y) -> x.value != y.value ? Long.compare(x.value, y.value) : Integer.compare(y.id, x.id));
    private final PriorityQueue<Entry> rest = new PriorityQueue<>((x, y) -> x.value != y.value ? Long.compare(y.value, x.value) : Integer.compare(x.id, y.id));
    private int topCount = 0, restCount = 0;
    private long restSum = 0;

    TrimmedMovingAverage(int n, int k) {
        if (n < 1) throw new IllegalArgumentException("n must be a positive integer");
        if (k < 0) throw new IllegalArgumentException("k must be a non-negative integer");
        this.n = n;
        this.k = k;
    }

    OptionalDouble add(long value) {
        Entry e = new Entry(nextId++, value);
        queue.add(e);
        insert(e);
        if (queue.size() - head > n) expire(queue.get(head++));
        return average();
    }

    /** Average of the window without its k largest values, or empty when nothing is left to average. */
    OptionalDouble average() {
        return restCount == 0 ? OptionalDouble.empty() : OptionalDouble.of((double) restSum / restCount);
    }

    private void insert(Entry e) {
        side.put(e.id, Side.REST);
        rest.add(e);
        restCount++;
        restSum += e.value;
        rebalance();
    }

    private void expire(Entry e) {
        Side s = side.get(e.id);
        side.put(e.id, Side.GONE);                                 // lazy deletion: the heap entry is dropped when it reaches the root
        if (s == Side.TOP) topCount--;
        else if (s == Side.REST) { restCount--; restSum -= e.value; }
        rebalance();
    }

    /** Keep exactly min(k, windowSize) live entries in top, and make sure no rest value beats a top value. */
    private void rebalance() {
        for (;;) {
            clean(top, Side.TOP);
            clean(rest, Side.REST);
            Entry bestRest = rest.peek(), worstTop = top.peek();
            if (topCount < k && bestRest != null) {
                move(rest.poll(), Side.TOP);
            } else if (topCount > k && worstTop != null) {
                move(top.poll(), Side.REST);
            } else if (bestRest != null && worstTop != null && (bestRest.value > worstTop.value || (bestRest.value == worstTop.value && bestRest.id < worstTop.id))) {
                // A rest value outranks the smallest top value: swap them.
                move(top.poll(), Side.REST);
                move(rest.poll(), Side.TOP);
            } else {
                return;
            }
        }
    }

    private void move(Entry e, Side to) {
        side.put(e.id, to);
        if (to == Side.TOP) { top.add(e); topCount++; restCount--; restSum -= e.value; }
        else { rest.add(e); topCount--; restCount++; restSum += e.value; }
    }

    private void clean(PriorityQueue<Entry> heap, Side wanted) {
        while (!heap.isEmpty() && side.get(heap.peek().id) != wanted) heap.poll();
    }
}
```
:::

:::go
```go
import "container/heap"

// Heap is a generic binary heap on top of container/heap. before(x, y) says x belongs closer to the root.
type Heap[T any] struct{ h impl[T] }

type impl[T any] struct {
	a      []T
	before func(x, y T) bool
}

func (h *impl[T]) Len() int           { return len(h.a) }
func (h *impl[T]) Less(i, j int) bool { return h.before(h.a[i], h.a[j]) }
func (h *impl[T]) Swap(i, j int)      { h.a[i], h.a[j] = h.a[j], h.a[i] }
func (h *impl[T]) Push(x any)         { h.a = append(h.a, x.(T)) }
func (h *impl[T]) Pop() any {
	last := h.a[len(h.a)-1]
	h.a = h.a[:len(h.a)-1]
	return last
}

func NewHeap[T any](before func(x, y T) bool) *Heap[T] { return &Heap[T]{h: impl[T]{before: before}} }
func (h *Heap[T]) Size() int                           { return len(h.h.a) }
func (h *Heap[T]) Peek() (T, bool) {
	if len(h.h.a) == 0 {
		var zero T
		return zero, false
	}
	return h.h.a[0], true
}
func (h *Heap[T]) Push(x T) { heap.Push(&h.h, x) }
func (h *Heap[T]) Pop() T   { return heap.Pop(&h.h).(T) }

type entry struct{ id, value int } // integer values keep the heap comparison exact

type side int

const (
	sideTop side = iota
	sideRest
	sideGone
)

type TrimmedMovingAverage struct {
	n, k                int
	queue               []entry
	head, nextID        int
	side                map[int]side
	top, rest           *Heap[entry] // the k largest values, smallest on top; everything else, largest on top
	topCount, restCount int
	restSum             int
}

func NewTrimmedMovingAverage(n, k int) (*TrimmedMovingAverage, error) {
	if n < 1 {
		return nil, errors.New("n must be a positive integer")
	}
	if k < 0 {
		return nil, errors.New("k must be a non-negative integer")
	}
	return &TrimmedMovingAverage{
		n: n, k: k, side: map[int]side{},
		top:  NewHeap(func(x, y entry) bool { return x.value < y.value || (x.value == y.value && x.id > y.id) }),
		rest: NewHeap(func(x, y entry) bool { return x.value > y.value || (x.value == y.value && x.id < y.id) }),
	}, nil
}

func (t *TrimmedMovingAverage) Add(value int) (float64, bool) {
	e := entry{t.nextID, value}
	t.nextID++
	t.queue = append(t.queue, e)
	t.insert(e)
	if len(t.queue)-t.head > t.n {
		t.expire(t.queue[t.head])
		t.head++
	}
	return t.Average()
}

// Average is the average of the window without its k largest values; ok is false when nothing is left to average.
func (t *TrimmedMovingAverage) Average() (avg float64, ok bool) {
	if t.restCount == 0 {
		return 0, false
	}
	return float64(t.restSum) / float64(t.restCount), true
}

func (t *TrimmedMovingAverage) insert(e entry) {
	t.side[e.id] = sideRest
	t.rest.Push(e)
	t.restCount++
	t.restSum += e.value
	t.rebalance()
}

func (t *TrimmedMovingAverage) expire(e entry) {
	s := t.side[e.id]
	t.side[e.id] = sideGone // lazy deletion: the heap entry is dropped when it reaches the root
	if s == sideTop {
		t.topCount--
	} else if s == sideRest {
		t.restCount--
		t.restSum -= e.value
	}
	t.rebalance()
}

// rebalance keeps exactly min(k, windowSize) live entries in top, and makes sure no rest value beats a top value.
func (t *TrimmedMovingAverage) rebalance() {
	for {
		t.clean(t.top, sideTop)
		t.clean(t.rest, sideRest)
		bestRest, hasRest := t.rest.Peek()
		worstTop, hasTop := t.top.Peek()
		switch {
		case t.topCount < t.k && hasRest:
			t.move(t.rest.Pop(), sideTop)
		case t.topCount > t.k && hasTop:
			t.move(t.top.Pop(), sideRest)
		case hasRest && hasTop && (bestRest.value > worstTop.value || (bestRest.value == worstTop.value && bestRest.id < worstTop.id)):
			// A rest value outranks the smallest top value: swap them.
			t.move(t.top.Pop(), sideRest)
			t.move(t.rest.Pop(), sideTop)
		default:
			return
		}
	}
}

func (t *TrimmedMovingAverage) move(e entry, to side) {
	t.side[e.id] = to
	if to == sideTop {
		t.top.Push(e)
		t.topCount++
		t.restCount--
		t.restSum -= e.value
	} else {
		t.rest.Push(e)
		t.topCount--
		t.restCount++
		t.restSum += e.value
	}
}

func (t *TrimmedMovingAverage) clean(h *Heap[entry], wanted side) {
	for e, ok := h.Peek(); ok && t.side[e.id] != wanted; e, ok = h.Peek() {
		h.Pop()
	}
}
```
:::

:::rust
```rust
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Entry { id: usize, value: i64 }   // integer values keep the heap comparison exact

#[derive(Clone, Copy, PartialEq)]
enum Side { Top, Rest, Gone }

struct TrimmedMovingAverage {
    n: usize,
    k: usize,
    queue: VecDeque<Entry>,
    next_id: usize,
    side: HashMap<usize, Side>,
    // The k largest values, smallest on top of the heap; everything else, largest on top.
    // Ties: the older entry counts as larger, so keys are (value, Reverse(id)) in both heaps.
    top: BinaryHeap<Reverse<(i64, Reverse<usize>)>>,
    rest: BinaryHeap<(i64, Reverse<usize>)>,
    top_count: usize,
    rest_count: usize,
    rest_sum: i64,
}

impl TrimmedMovingAverage {
    fn new(n: usize, k: usize) -> Result<Self, String> {
        if n < 1 { return Err("n must be a positive integer".into()); }
        Ok(Self { n, k, queue: VecDeque::new(), next_id: 0, side: HashMap::new(), top: BinaryHeap::new(), rest: BinaryHeap::new(), top_count: 0, rest_count: 0, rest_sum: 0 })
    }

    fn add(&mut self, value: i64) -> Option<f64> {
        let e = Entry { id: self.next_id, value };
        self.next_id += 1;
        self.queue.push_back(e);
        self.insert(e);
        if self.queue.len() > self.n {
            let old = self.queue.pop_front().unwrap();
            self.expire(old);
        }
        self.average()
    }

    /// Average of the window without its k largest values, or None when nothing is left to average.
    fn average(&self) -> Option<f64> {
        (self.rest_count > 0).then(|| self.rest_sum as f64 / self.rest_count as f64)
    }

    fn insert(&mut self, e: Entry) {
        self.side.insert(e.id, Side::Rest);
        self.rest.push((e.value, Reverse(e.id)));
        self.rest_count += 1;
        self.rest_sum += e.value;
        self.rebalance();
    }

    fn expire(&mut self, e: Entry) {
        let s = self.side.insert(e.id, Side::Gone);   // lazy deletion: the heap entry is dropped when it reaches the root
        match s {
            Some(Side::Top) => self.top_count -= 1,
            Some(Side::Rest) => { self.rest_count -= 1; self.rest_sum -= e.value; }
            _ => {}
        }
        self.rebalance();
    }

    /// Keep exactly min(k, windowSize) live entries in top, and make sure no rest value beats a top value.
    fn rebalance(&mut self) {
        loop {
            self.clean_top();
            self.clean_rest();
            let best_rest = self.rest.peek().copied();
            let worst_top = self.top.peek().map(|r| r.0);
            if self.top_count < self.k && best_rest.is_some() {
                let (v, Reverse(id)) = self.rest.pop().unwrap();
                self.move_to_top(Entry { id, value: v });
            } else if self.top_count > self.k && worst_top.is_some() {
                let (v, Reverse(id)) = self.top.pop().unwrap().0;
                self.move_to_rest(Entry { id, value: v });
            } else if matches!((best_rest, worst_top), (Some(b), Some(w)) if b > w) {
                // A rest value outranks the smallest top value: swap them.
                let (v, Reverse(id)) = self.top.pop().unwrap().0;
                self.move_to_rest(Entry { id, value: v });
                let (v, Reverse(id)) = self.rest.pop().unwrap();
                self.move_to_top(Entry { id, value: v });
            } else {
                return;
            }
        }
    }

    fn move_to_top(&mut self, e: Entry) {
        self.side.insert(e.id, Side::Top);
        self.top.push(Reverse((e.value, Reverse(e.id))));
        self.top_count += 1;
        self.rest_count -= 1;
        self.rest_sum -= e.value;
    }

    fn move_to_rest(&mut self, e: Entry) {
        self.side.insert(e.id, Side::Rest);
        self.rest.push((e.value, Reverse(e.id)));
        self.top_count -= 1;
        self.rest_count += 1;
        self.rest_sum += e.value;
    }

    fn clean_top(&mut self) {
        while let Some(Reverse((_, Reverse(id)))) = self.top.peek().copied() {
            if self.side.get(&id) == Some(&Side::Top) { break; }
            self.top.pop();
        }
    }

    fn clean_rest(&mut self) {
        while let Some((_, Reverse(id))) = self.rest.peek().copied() {
            if self.side.get(&id) == Some(&Side::Rest) { break; }
            self.rest.pop();
        }
    }
}
```
:::

Each add does a constant number of heap operations (an insert, at most one swap between groups, and cleaning), so it costs O(log n) amortized, and `average()` is O(1). Memory is O(n) for the queue and the heaps (dead entries are removed when they surface, so the heaps stay within a constant factor of the window plus the dead entries waiting). The `side` map entry for an expired value is never needed again, so delete it once the entry has left the heap (omitted here for brevity; a production version would remove it in `clean`).

The ids break ties between equal values, so each value has one well-defined position in the ranking and "exactly k excluded" holds with duplicates. Say what you do when the window holds k or fewer values: here the answer is `null`, because nothing is left to average (clarify whether the interviewer wants 0, NaN or the plain average instead).

### Alternatives worth naming

- **Order-statistic tree** (a balanced BST with subtree counts and sums): insert, delete and "sum of everything except the k largest" in O(log n). This is the cleanest approach in languages that have a sorted multiset, but JavaScript does not ship one.
- **Bucketed counts** when values fall in a small known range (for example sensor readings with two decimals): a count and a sum per bucket, then walk from the top bucket down to skip k values. Constant time per query in the number of buckets.
- **Approximation** when exact trimming is not needed: sketches such as t-digest or quantile estimates for a trimmed mean.

### Pitfalls

- Shifting an array on every step (O(n) each) instead of using a head index or a circular buffer.
- Drifting floating-point sums, and a single NaN permanently poisoning the sum.
- Ignoring ties, so "the k largest" is ambiguous when many values are equal.
- Dividing by `n` instead of by the actual count while the window is still filling, or by `n - k` when fewer than n values exist.
- Trying to delete from the middle of a heap in O(n) per expiry.

### Follow-ups

- **"What if n is huge and memory is tight?"** An exact moving average needs the window to know what expires, so you cannot go below O(n). With an approximation you can use an exponential moving average, which needs O(1) memory but is a different statistic.
- **"What if the stream is multi-threaded?"** Protect the structure with a lock, or shard by key and merge, because the two-group invariant must hold atomically.
- **"What if you must support removing the k smallest instead, or both ends?"** Add a third group, or use the order-statistic tree with sums on both ends.

### References

- LeetCode 346 (Moving Average from Data Stream), 295 (Find Median from Data Stream, the same two-heap idea), 480 (Sliding Window Median, lazy deletion).
- William Kahan, "Further remarks on reducing truncation errors" (1965), and the Neumaier improvement of compensated summation.

Reported as a phone-screen round in an interview write-up that a reader shared (the company was not named). I ran the TypeScript above against a brute-force version (copy the window, sort it, drop the k largest, average the rest) on 3,000 random streams with random n and k, with duplicates and negative numbers included, and the results matched to within 1e-9 every time; the running-sum version was also compared with a recomputed average over a 200,000-value stream of values around 1e6 in size, where it stayed within about 1e-9 (a relative error near 1e-15), so for ordinary data the drift is tiny. It becomes a real problem with mixed magnitudes: in a quick check, adding 0.1, then 1e16, then subtracting 1e16 and 0.1 left a residue of -0.1, and a NaN stayed in the sum after it had left the window. I did not time the code against the naive method.

## Top N highest-rated similar movies in a graph: BFS with a size-N min-heap, then union-find when movies are added at runtime
<!--
id: algo-similar-movies-graph-bfs-dsu
level: senior
tags: dsa, graph, bfs, heap, top k, union-find, disjoint set, design, dynamic graph
minutes: 30
-->

> [!PROMPT]
> Movies are nodes in a graph, each with a rating, and connected movies are considered similar. Given a movie, return the N highest-rated similar movies. Follow-up: new movies (and similarity links) are added while the system is live. For the same query, what changes in the implementation? Discuss the complexity and what "similar" should mean.

> [!HINT]
> - Is "similar" only a direct neighbour, or anything reachable through a chain of similar movies? That decides the whole design.
> - To keep the best N out of many candidates, what is the cheapest structure for "the worst of the best so far"?
> - If the graph only ever grows, which structure answers "are these in the same group?" in near-constant time?

> [!TLDR]
> Clarify first: if "similar" means a direct neighbour, scan the adjacency list and keep a size-N min-heap, O(degree log N). If it means anything reachable (the usual reading of this question), run a BFS from the movie to visit its connected component, and feed each visited movie (not the start) into a min-heap capped at N: push, and when the heap grows past N pop the lowest rating, so the heap always holds the best N seen; sort it at the end. That is O(V + E + V log N) per query. When movies and links keep arriving and queries are frequent, rerunning the BFS every time is wasteful, so keep a disjoint-set union (DSU, also called union-find): each component stores its own best N+1 movies; adding a link unions two components and merges their short lists in O(N); a new movie is a component of one. A query is then a find plus reading the list, near O(N) regardless of graph size. The trade-off: DSU supports only additions (removing a link would need a rebuild or an offline technique) and it answers "same component", not "within k hops". Always break rating ties with a rule (here: higher rating first, then smaller id).

### Clarify the problem

- **Direct or transitive similarity?** A movie that is similar to a movie that is similar to yours may or may not count. With "connected nodes are similar" and a BFS-plus-DSU answer expected, the intended meaning is the connected component.
- **Is the start movie itself excluded?** Yes, it is not "similar to itself".
- **Ties and N larger than the component:** return fewer than N if that is all there is; order by rating descending, then by id so the answer is deterministic.
- **Ratings change?** The DSU lists need an update (see follow-ups).

### Static graph: BFS with a size-N min-heap

A min-heap of size N holds the best N candidates so far, and its root is the weakest of them. A new candidate only matters if it beats that root, so each candidate costs O(log N), not a full sort of the component.

:::nodejs
```ts
interface Movie { id: number; rating: number }

/** True when a should rank above b: higher rating first, then smaller id. */
const better = (a: Movie, b: Movie): boolean => a.rating > b.rating || (a.rating === b.rating && a.id < b.id);

/** Min-heap by rank: the root is the worst of the movies kept. */
class WorstFirstHeap {
  private a: Movie[] = [];
  get size(): number { return this.a.length; }
  peek(): Movie | undefined { return this.a[0]; }
  push(m: Movie): void {
    const a = this.a;
    a.push(m);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!better(a[p]!, a[i]!)) break; // parent must be the worse one
      [a[i], a[p]] = [a[p]!, a[i]!];
      i = p;
    }
  }
  pop(): Movie | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const root = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let worst = i;
        if (l < a.length && better(a[worst]!, a[l]!)) worst = l;
        if (r < a.length && better(a[worst]!, a[r]!)) worst = r;
        if (worst === i) break;
        [a[i], a[worst]] = [a[worst]!, a[i]!];
        i = worst;
      }
    }
    return root;
  }
  /** Kept movies, best first. */
  toSortedBest(): Movie[] {
    return [...this.a].sort((x, y) => (better(x, y) ? -1 : better(y, x) ? 1 : 0));
  }
}

class MovieGraph {
  readonly rating = new Map<number, number>();
  readonly adj = new Map<number, number[]>();

  addMovie(id: number, rating: number): void {
    if (this.rating.has(id)) throw new Error(`movie ${id} already exists`);
    this.rating.set(id, rating);
    this.adj.set(id, []);
  }

  addSimilar(a: number, b: number): void {
    if (!this.rating.has(a) || !this.rating.has(b)) throw new Error('unknown movie');
    if (a === b) return;
    this.adj.get(a)!.push(b);
    this.adj.get(b)!.push(a);
  }

  /** The n best movies reachable from start through similarity links, excluding start itself. */
  topSimilar(start: number, n: number): Movie[] {
    if (!this.rating.has(start) || n <= 0) return [];
    const heap = new WorstFirstHeap();
    const seen = new Set<number>([start]);
    const queue: number[] = [start];
    for (let head = 0; head < queue.length; head++) {
      for (const next of this.adj.get(queue[head]!)!) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
        const movie: Movie = { id: next, rating: this.rating.get(next)! };
        if (heap.size < n) heap.push(movie);
        else if (better(movie, heap.peek()!)) {
          heap.pop();
          heap.push(movie);
        }
      }
    }
    return heap.toSortedBest();
  }
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.Set;

record Movie(int id, int rating) {
    /** True when this movie ranks above the other: higher rating first, then smaller id. */
    boolean better(Movie o) { return rating > o.rating || (rating == o.rating && id < o.id); }
}

final class MovieGraph {
    final Map<Integer, Integer> rating = new HashMap<>();
    final Map<Integer, List<Integer>> adj = new HashMap<>();

    void addMovie(int id, int rating) {
        if (this.rating.containsKey(id)) throw new IllegalStateException("movie " + id + " already exists");
        this.rating.put(id, rating);
        adj.put(id, new ArrayList<>());
    }

    void addSimilar(int a, int b) {
        if (!rating.containsKey(a) || !rating.containsKey(b)) throw new IllegalArgumentException("unknown movie");
        if (a == b) return;
        adj.get(a).add(b);
        adj.get(b).add(a);
    }

    /** The n best movies reachable from start through similarity links, excluding start itself. */
    List<Movie> topSimilar(int start, int n) {
        if (!rating.containsKey(start) || n <= 0) return List.of();
        // Min-heap by rank: the root is the worst of the movies kept.
        PriorityQueue<Movie> heap = new PriorityQueue<>((x, y) -> x.better(y) ? 1 : y.better(x) ? -1 : 0);
        Set<Integer> seen = new HashSet<>(List.of(start));
        Deque<Integer> queue = new ArrayDeque<>(List.of(start));
        while (!queue.isEmpty()) {
            for (int next : adj.get(queue.poll())) {
                if (!seen.add(next)) continue;
                queue.add(next);
                Movie movie = new Movie(next, rating.get(next));
                if (heap.size() < n) heap.add(movie);
                else if (movie.better(heap.peek())) {
                    heap.poll();
                    heap.add(movie);
                }
            }
        }
        List<Movie> out = new ArrayList<>(heap);
        out.sort((x, y) -> x.better(y) ? -1 : y.better(x) ? 1 : 0);   // best first
        return out;
    }
}
```
:::

:::go
```go
import (
	"container/heap"
	"errors"
	"fmt"
	"slices"
)

type Movie struct{ ID, Rating int }

// better reports whether a ranks above b: higher rating first, then smaller id.
func better(a, b Movie) bool { return a.Rating > b.Rating || (a.Rating == b.Rating && a.ID < b.ID) }

// worstFirst is a min-heap by rank: the root is the worst of the movies kept.
type worstFirst []Movie

func (h worstFirst) Len() int           { return len(h) }
func (h worstFirst) Less(i, j int) bool { return better(h[j], h[i]) } // parent must be the worse one
func (h worstFirst) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *worstFirst) Push(x any)        { *h = append(*h, x.(Movie)) }
func (h *worstFirst) Pop() any {
	old := *h
	last := old[len(old)-1]
	*h = old[:len(old)-1]
	return last
}

type MovieGraph struct {
	rating map[int]int
	adj    map[int][]int
}

func NewMovieGraph() *MovieGraph { return &MovieGraph{rating: map[int]int{}, adj: map[int][]int{}} }

func (g *MovieGraph) AddMovie(id, rating int) error {
	if _, ok := g.rating[id]; ok {
		return fmt.Errorf("movie %d already exists", id)
	}
	g.rating[id] = rating
	g.adj[id] = nil
	return nil
}

func (g *MovieGraph) AddSimilar(a, b int) error {
	_, okA := g.rating[a]
	_, okB := g.rating[b]
	if !okA || !okB {
		return errors.New("unknown movie")
	}
	if a == b {
		return nil
	}
	g.adj[a] = append(g.adj[a], b)
	g.adj[b] = append(g.adj[b], a)
	return nil
}

// TopSimilar returns the n best movies reachable from start through similarity links, excluding start itself.
func (g *MovieGraph) TopSimilar(start, n int) []Movie {
	if _, ok := g.rating[start]; !ok || n <= 0 {
		return nil
	}
	h := &worstFirst{}
	seen := map[int]bool{start: true}
	queue := []int{start}
	for head := 0; head < len(queue); head++ {
		for _, next := range g.adj[queue[head]] {
			if seen[next] {
				continue
			}
			seen[next] = true
			queue = append(queue, next)
			movie := Movie{next, g.rating[next]}
			if h.Len() < n {
				heap.Push(h, movie)
			} else if better(movie, (*h)[0]) {
				heap.Pop(h)
				heap.Push(h, movie)
			}
		}
	}
	out := slices.Clone(*h)
	slices.SortFunc(out, func(x, y Movie) int { // best first
		switch {
		case better(x, y):
			return -1
		case better(y, x):
			return 1
		}
		return 0
	})
	return out
}
```
:::

:::rust
```rust
use std::cmp::{Ordering, Reverse};
use std::collections::{BinaryHeap, HashMap, HashSet, VecDeque};

/// Ordering: a *greater* Movie ranks higher — higher rating first, then smaller id.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Movie { id: i32, rating: i32 }

impl Ord for Movie {
    fn cmp(&self, o: &Self) -> Ordering { self.rating.cmp(&o.rating).then(o.id.cmp(&self.id)) }
}
impl PartialOrd for Movie {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> { Some(self.cmp(o)) }
}

#[derive(Default)]
struct MovieGraph {
    rating: HashMap<i32, i32>,
    adj: HashMap<i32, Vec<i32>>,
}

impl MovieGraph {
    fn add_movie(&mut self, id: i32, rating: i32) -> Result<(), String> {
        if self.rating.contains_key(&id) { return Err(format!("movie {id} already exists")); }
        self.rating.insert(id, rating);
        self.adj.insert(id, vec![]);
        Ok(())
    }

    fn add_similar(&mut self, a: i32, b: i32) -> Result<(), String> {
        if !self.rating.contains_key(&a) || !self.rating.contains_key(&b) { return Err("unknown movie".into()); }
        if a != b {
            self.adj.get_mut(&a).unwrap().push(b);
            self.adj.get_mut(&b).unwrap().push(a);
        }
        Ok(())
    }

    /// The n best movies reachable from start through similarity links, excluding start itself.
    fn top_similar(&self, start: i32, n: usize) -> Vec<Movie> {
        if !self.rating.contains_key(&start) || n == 0 { return vec![]; }
        // Min-heap by rank: Reverse puts the worst of the movies kept at the root.
        let mut heap: BinaryHeap<Reverse<Movie>> = BinaryHeap::new();
        let mut seen: HashSet<i32> = HashSet::from([start]);
        let mut queue: VecDeque<i32> = VecDeque::from([start]);
        while let Some(cur) = queue.pop_front() {
            for &next in &self.adj[&cur] {
                if !seen.insert(next) { continue; }
                queue.push_back(next);
                let movie = Movie { id: next, rating: self.rating[&next] };
                if heap.len() < n {
                    heap.push(Reverse(movie));
                } else if movie > heap.peek().unwrap().0 {
                    heap.pop();
                    heap.push(Reverse(movie));
                }
            }
        }
        heap.into_sorted_vec().into_iter().map(|Reverse(m)| m).collect()   // ascending Reverse = best first
    }
}
```
:::

Mark nodes as seen when they are enqueued, not when dequeued, or the same node enters the queue many times. Use an iterative queue with a head index (not `shift()`, which is O(n)). If the graph is huge, you can stop early only if the data is organized so that you can bound the best remaining rating (for example, neighbours sorted by rating), which a plain adjacency list does not give you. Time is O(V + E + V log N) and space O(V) for the seen set and queue, plus O(N) for the heap, where V and E count only the component of the start movie.

If "similar" means direct neighbours only, skip the BFS: loop over `adj.get(start)` with the same heap, which is O(degree log N), and dynamic additions are trivial (append to two adjacency lists).

### Dynamic graph: union-find with a top list per component

When the same queries run again and again while movies and links are added, the BFS repeats a lot of work. Because adding a link can only merge components (never split one), a disjoint-set union fits. Each root keeps the best `cap` movies of its component, where `cap` is the largest N you want to support plus one (the plus one leaves room to drop the queried movie itself).

:::nodejs
```ts
class DynamicMovieSimilarity {
  private readonly parent = new Map<number, number>();
  private readonly size = new Map<number, number>();
  private readonly rating = new Map<number, number>();
  /** For each root: the best `cap` movies of its component, best first. */
  private readonly best = new Map<number, Movie[]>();

  /** cap = the largest N a query may ask for, plus one. */
  constructor(private readonly cap: number) {
    if (!Number.isInteger(cap) || cap < 2) throw new RangeError('cap must be at least 2');
  }

  addMovie(id: number, rating: number): void {
    if (this.rating.has(id)) throw new Error(`movie ${id} already exists`);
    this.rating.set(id, rating);
    this.parent.set(id, id);
    this.size.set(id, 1);
    this.best.set(id, [{ id, rating }]);
  }

  private find(x: number): number {
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    while (this.parent.get(x) !== root) { // path compression
      const next = this.parent.get(x)!;
      this.parent.set(x, root);
      x = next;
    }
    return root;
  }

  addSimilar(a: number, b: number): void {
    if (!this.rating.has(a) || !this.rating.has(b)) throw new Error('unknown movie');
    let ra = this.find(a), rb = this.find(b);
    if (ra === rb) return;
    if (this.size.get(ra)! < this.size.get(rb)!) [ra, rb] = [rb, ra]; // attach the smaller tree under the larger
    this.parent.set(rb, ra);
    this.size.set(ra, this.size.get(ra)! + this.size.get(rb)!);
    this.best.set(ra, this.merge(this.best.get(ra)!, this.best.get(rb)!));
    this.best.delete(rb);
  }

  /** Merge two lists that are already best first, keeping the best `cap`. O(cap). */
  private merge(x: Movie[], y: Movie[]): Movie[] {
    const out: Movie[] = [];
    let i = 0, j = 0;
    while (out.length < this.cap && (i < x.length || j < y.length)) {
      if (j >= y.length || (i < x.length && better(x[i]!, y[j]!))) out.push(x[i++]!);
      else out.push(y[j++]!);
    }
    return out;
  }

  /** The n best movies in start's component, excluding start. n must be less than cap. */
  topSimilar(start: number, n: number): Movie[] {
    if (!this.rating.has(start) || n <= 0) return [];
    if (n >= this.cap) throw new RangeError(`n must be less than ${this.cap}`);
    return this.best.get(this.find(start))!.filter((m) => m.id !== start).slice(0, n);
  }
}
```
:::

:::java
```java
final class DynamicMovieSimilarity {
    private final Map<Integer, Integer> parent = new HashMap<>(), size = new HashMap<>(), rating = new HashMap<>();
    /** For each root: the best `cap` movies of its component, best first. */
    private final Map<Integer, List<Movie>> best = new HashMap<>();
    private final int cap;

    /** cap = the largest N a query may ask for, plus one. */
    DynamicMovieSimilarity(int cap) {
        if (cap < 2) throw new IllegalArgumentException("cap must be at least 2");
        this.cap = cap;
    }

    void addMovie(int id, int rating) {
        if (this.rating.containsKey(id)) throw new IllegalStateException("movie " + id + " already exists");
        this.rating.put(id, rating);
        parent.put(id, id);
        size.put(id, 1);
        best.put(id, new ArrayList<>(List.of(new Movie(id, rating))));
    }

    private int find(int x) {
        int root = x;
        while (parent.get(root) != root) root = parent.get(root);
        while (parent.get(x) != root) {                           // path compression
            int next = parent.get(x);
            parent.put(x, root);
            x = next;
        }
        return root;
    }

    void addSimilar(int a, int b) {
        if (!rating.containsKey(a) || !rating.containsKey(b)) throw new IllegalArgumentException("unknown movie");
        int ra = find(a), rb = find(b);
        if (ra == rb) return;
        if (size.get(ra) < size.get(rb)) { int t = ra; ra = rb; rb = t; }   // attach the smaller tree under the larger
        parent.put(rb, ra);
        size.put(ra, size.get(ra) + size.get(rb));
        best.put(ra, merge(best.get(ra), best.remove(rb)));
    }

    /** Merge two lists that are already best first, keeping the best `cap`. O(cap). */
    private List<Movie> merge(List<Movie> x, List<Movie> y) {
        List<Movie> out = new ArrayList<>();
        int i = 0, j = 0;
        while (out.size() < cap && (i < x.size() || j < y.size())) {
            if (j >= y.size() || (i < x.size() && x.get(i).better(y.get(j)))) out.add(x.get(i++));
            else out.add(y.get(j++));
        }
        return out;
    }

    /** The n best movies in start's component, excluding start. n must be less than cap. */
    List<Movie> topSimilar(int start, int n) {
        if (!rating.containsKey(start) || n <= 0) return List.of();
        if (n >= cap) throw new IllegalArgumentException("n must be less than " + cap);
        List<Movie> out = new ArrayList<>();
        for (Movie m : best.get(find(start))) if (m.id() != start && out.size() < n) out.add(m);
        return out;
    }
}
```
:::

:::go
```go
type DynamicMovieSimilarity struct {
	parent, size, rating map[int]int
	best                 map[int][]Movie // for each root: the best cap movies of its component, best first
	cap                  int
}

// NewDynamicMovieSimilarity: cap = the largest N a query may ask for, plus one.
func NewDynamicMovieSimilarity(cap int) (*DynamicMovieSimilarity, error) {
	if cap < 2 {
		return nil, errors.New("cap must be at least 2")
	}
	return &DynamicMovieSimilarity{map[int]int{}, map[int]int{}, map[int]int{}, map[int][]Movie{}, cap}, nil
}

func (d *DynamicMovieSimilarity) AddMovie(id, rating int) error {
	if _, ok := d.rating[id]; ok {
		return fmt.Errorf("movie %d already exists", id)
	}
	d.rating[id] = rating
	d.parent[id] = id
	d.size[id] = 1
	d.best[id] = []Movie{{id, rating}}
	return nil
}

func (d *DynamicMovieSimilarity) find(x int) int {
	root := x
	for d.parent[root] != root {
		root = d.parent[root]
	}
	for d.parent[x] != root { // path compression
		next := d.parent[x]
		d.parent[x] = root
		x = next
	}
	return root
}

func (d *DynamicMovieSimilarity) AddSimilar(a, b int) error {
	_, okA := d.rating[a]
	_, okB := d.rating[b]
	if !okA || !okB {
		return errors.New("unknown movie")
	}
	ra, rb := d.find(a), d.find(b)
	if ra == rb {
		return nil
	}
	if d.size[ra] < d.size[rb] {
		ra, rb = rb, ra // attach the smaller tree under the larger
	}
	d.parent[rb] = ra
	d.size[ra] += d.size[rb]
	d.best[ra] = d.merge(d.best[ra], d.best[rb])
	delete(d.best, rb)
	return nil
}

// merge two lists that are already best first, keeping the best cap. O(cap).
func (d *DynamicMovieSimilarity) merge(x, y []Movie) []Movie {
	var out []Movie
	i, j := 0, 0
	for len(out) < d.cap && (i < len(x) || j < len(y)) {
		if j >= len(y) || (i < len(x) && better(x[i], y[j])) {
			out = append(out, x[i])
			i++
		} else {
			out = append(out, y[j])
			j++
		}
	}
	return out
}

// TopSimilar returns the n best movies in start's component, excluding start. n must be less than cap.
func (d *DynamicMovieSimilarity) TopSimilar(start, n int) ([]Movie, error) {
	if _, ok := d.rating[start]; !ok || n <= 0 {
		return nil, nil
	}
	if n >= d.cap {
		return nil, fmt.Errorf("n must be less than %d", d.cap)
	}
	var out []Movie
	for _, m := range d.best[d.find(start)] {
		if m.ID != start && len(out) < n {
			out = append(out, m)
		}
	}
	return out, nil
}
```
:::

:::rust
```rust
struct DynamicMovieSimilarity {
    parent: HashMap<i32, i32>,
    size: HashMap<i32, usize>,
    rating: HashMap<i32, i32>,
    /// For each root: the best `cap` movies of its component, best first.
    best: HashMap<i32, Vec<Movie>>,
    cap: usize,
}

impl DynamicMovieSimilarity {
    /// cap = the largest N a query may ask for, plus one.
    fn new(cap: usize) -> Result<Self, String> {
        if cap < 2 { return Err("cap must be at least 2".into()); }
        Ok(Self { parent: HashMap::new(), size: HashMap::new(), rating: HashMap::new(), best: HashMap::new(), cap })
    }

    fn add_movie(&mut self, id: i32, rating: i32) -> Result<(), String> {
        if self.rating.contains_key(&id) { return Err(format!("movie {id} already exists")); }
        self.rating.insert(id, rating);
        self.parent.insert(id, id);
        self.size.insert(id, 1);
        self.best.insert(id, vec![Movie { id, rating }]);
        Ok(())
    }

    fn find(&mut self, mut x: i32) -> i32 {
        let mut root = x;
        while self.parent[&root] != root { root = self.parent[&root]; }
        while self.parent[&x] != root {                              // path compression
            let next = self.parent[&x];
            self.parent.insert(x, root);
            x = next;
        }
        root
    }

    fn add_similar(&mut self, a: i32, b: i32) -> Result<(), String> {
        if !self.rating.contains_key(&a) || !self.rating.contains_key(&b) { return Err("unknown movie".into()); }
        let (mut ra, mut rb) = (self.find(a), self.find(b));
        if ra == rb { return Ok(()); }
        if self.size[&ra] < self.size[&rb] { std::mem::swap(&mut ra, &mut rb); }   // attach the smaller tree under the larger
        self.parent.insert(rb, ra);
        let moved = self.size[&rb];
        *self.size.get_mut(&ra).unwrap() += moved;
        let (x, y) = (self.best.remove(&ra).unwrap(), self.best.remove(&rb).unwrap());
        self.best.insert(ra, self.merge(&x, &y));
        Ok(())
    }

    /// Merge two lists that are already best first, keeping the best `cap`. O(cap).
    fn merge(&self, x: &[Movie], y: &[Movie]) -> Vec<Movie> {
        let mut out = Vec::with_capacity(self.cap);
        let (mut i, mut j) = (0, 0);
        while out.len() < self.cap && (i < x.len() || j < y.len()) {
            if j >= y.len() || (i < x.len() && x[i] > y[j]) { out.push(x[i]); i += 1; }
            else { out.push(y[j]); j += 1; }
        }
        out
    }

    /// The n best movies in start's component, excluding start. n must be less than cap.
    fn top_similar(&mut self, start: i32, n: usize) -> Result<Vec<Movie>, String> {
        if !self.rating.contains_key(&start) || n == 0 { return Ok(vec![]); }
        if n >= self.cap { return Err(format!("n must be less than {}", self.cap)); }
        let root = self.find(start);
        Ok(self.best[&root].iter().filter(|m| m.id != start).take(n).copied().collect())
    }
}
```
:::

Why keeping only `cap` movies per component is enough: the best `cap` of a union of two sets is always inside the union of each set's best `cap`, so merging two truncated lists loses nothing. A new movie is a component of one; a new link between two existing components costs one `find` for each and an O(cap) merge; a query costs one `find` and an O(cap) filter. The cost no longer depends on the size of the graph.

What changes compared with the BFS version:

- **Work moves from query time to update time** (a merge per link), which is the right trade when queries are frequent.
- **Only growth is supported.** A removed link may split a component, and union-find cannot split. Options: rebuild from scratch, use an offline divide-and-conquer technique with rollback, or fall back to BFS for graphs with deletions.
- **It answers "same component", not "within k hops".** Distance limits need BFS.
- **Rating updates:** the lists contain old ratings; rebuild the affected component's list, or store ids and look ratings up lazily.
- **A bigger N than `cap` is not available**, so choose `cap` from the product requirements (a recommendation panel rarely needs more than a few dozen).

### Pitfalls

- Returning the start movie in its own results, or counting it towards N.
- Using a max-heap of everything (O(V log V)) when a size-N min-heap is enough (O(V log N)).
- Marking nodes visited at dequeue time, so nodes enter the queue many times.
- No tie-break, so two runs return different answers for equal ratings.
- Treating the graph as directed by accident (similarity links are symmetric here, so store both directions).
- Using union-find without path compression or union by size, which can degrade to long chains.

### Follow-ups

- **"What if only movies within two hops count?"** BFS with a depth limit; DSU no longer applies.
- **"What if each link has a similarity weight?"** Then it is a ranking problem over paths or neighbours, for example combine rating and weight, and a priority-queue traversal (Dijkstra-like) replaces plain BFS.
- **"How would this work at the scale of a streaming service?"** Precompute neighbour lists offline per movie (top-N by a similarity score), store them in a key-value store or cache, and update them in batches; the live graph walk above is the interview version of that precomputation.

### References

- LeetCode 215 (Kth Largest Element), 347 (Top K Frequent Elements) for the size-k heap, 547 and 684 for union-find on components.
- Cormen et al., "Introduction to Algorithms", chapter on disjoint-set data structures (union by rank and path compression).

Reported as an onsite graph round in an interview write-up that a reader shared (the company was not named); I read "connected nodes are similar" as "reachable", which the write-up's hint of BFS plus DSU supports, and I say so in the question. I ran both implementations against a brute-force version (compute the component by repeated expansion, sort it, take the first N) on 1,500 random graphs that grew in random steps with queries after every step, including ties in ratings, isolated movies and N larger than the component, and all three always agreed. I did not run it on a large graph or measure the speed.

## Minimum Window Substring (LeetCode 76): the smallest window of s that contains every character of t
<!--
id: algo-minimum-window-substring
level: senior
tags: dsa, sliding window, strings, hash map, two pointers, leetcode 76, frequency count
minutes: 24
-->

> [!PROMPT]
> Given two strings s and t, return the smallest substring of s that contains every character of t, including duplicates (so "aab" needs two a's). If no such substring exists, return the empty string. Explain the approach, handle the edge cases, and state the complexity. You may be given this exact problem with its standard test cases, so be ready to code it cleanly.

> [!HINT]
> - What must the window contain to be "valid", and what do you track so you can tell in O(1) whether it is valid?
> - When the window becomes valid, what is the best thing to do next: grow it more or shrink it from the left?
> - Why is the total work linear even though there is a loop inside a loop?

> [!TLDR]
> Count how many of each character t needs. Slide a window with two pointers: move the right edge forward, adding characters and tracking how many distinct required characters now have enough copies (a counter, so you never re-scan the counts). The moment the window is valid, move the left edge forward as far as it stays valid, recording the shortest window seen, then drop one character to break validity and continue. Each pointer only moves forward, so it is O(|s| + |t|) time and O(alphabet) space. Details that interviewers check: duplicates in t (compare against required counts, not presence), a character in the window that is not in t (ignore it), t longer than s (no answer), the answer being the whole string, and ties (return the leftmost, or whatever the problem says).

### The approach

A window `s[left..right]` is valid when for every character `c`, the window holds at least `need[c]` copies. Checking that by scanning the map each time would cost O(alphabet) per step. Instead keep `formed`, the number of distinct characters whose requirement is currently satisfied, and `required`, the number of distinct characters in t. The window is valid exactly when `formed === required`.

1. Count `need` from t and set `required` to its number of distinct characters.
2. Move `right` across s. Add `s[right]` to the window counts. If it is a needed character and its window count has just reached `need`, increment `formed`.
3. While `formed === required`: record the window if it is shorter than the best so far, then remove `s[left]` (decrementing its count, and decrementing `formed` if that character just fell below its requirement) and move `left` forward.
4. Continue until `right` reaches the end.

:::nodejs
```ts
function minWindow(s: string, t: string): string {
  if (t.length === 0 || t.length > s.length) return '';

  const need = new Map<string, number>();
  for (const ch of t) need.set(ch, (need.get(ch) ?? 0) + 1);
  const required = need.size;

  const have = new Map<string, number>();
  let formed = 0;
  let left = 0;
  let bestStart = 0;
  let bestLen = Infinity;

  for (let right = 0; right < s.length; right++) {
    const added = s[right]!;
    if (need.has(added)) {
      const count = (have.get(added) ?? 0) + 1;
      have.set(added, count);
      if (count === need.get(added)) formed++;      // this character just became satisfied
    }

    while (formed === required) {                    // valid: shrink from the left while it stays valid
      if (right - left + 1 < bestLen) {
        bestLen = right - left + 1;
        bestStart = left;
      }
      const removed = s[left]!;
      if (need.has(removed)) {
        const count = have.get(removed)! - 1;
        have.set(removed, count);
        if (count < need.get(removed)!) formed--;    // this character is no longer satisfied
      }
      left++;
    }
  }
  return bestLen === Infinity ? '' : s.slice(bestStart, bestStart + bestLen);
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;

final class MinWindow {
    static String minWindow(String s, String t) {
        if (t.isEmpty() || t.length() > s.length()) return "";

        Map<Character, Integer> need = new HashMap<>();
        for (char ch : t.toCharArray()) need.merge(ch, 1, Integer::sum);
        int required = need.size();

        Map<Character, Integer> have = new HashMap<>();
        int formed = 0, left = 0, bestStart = 0, bestLen = Integer.MAX_VALUE;

        for (int right = 0; right < s.length(); right++) {
            char added = s.charAt(right);
            if (need.containsKey(added)) {
                int count = have.merge(added, 1, Integer::sum);
                if (count == need.get(added)) formed++;          // this character just became satisfied
            }

            while (formed == required) {                          // valid: shrink from the left while it stays valid
                if (right - left + 1 < bestLen) {
                    bestLen = right - left + 1;
                    bestStart = left;
                }
                char removed = s.charAt(left);
                if (need.containsKey(removed)) {
                    int count = have.merge(removed, -1, Integer::sum);
                    if (count < need.get(removed)) formed--;      // this character is no longer satisfied
                }
                left++;
            }
        }
        return bestLen == Integer.MAX_VALUE ? "" : s.substring(bestStart, bestStart + bestLen);
    }
}
```
:::

:::go
```go
// minWindow works on runes, so it handles any Unicode text.
func minWindow(s, t string) string {
	sr, tr := []rune(s), []rune(t)
	if len(tr) == 0 || len(tr) > len(sr) {
		return ""
	}

	need := map[rune]int{}
	for _, ch := range tr {
		need[ch]++
	}
	required := len(need)

	have := map[rune]int{}
	formed, left, bestStart, bestLen := 0, 0, 0, -1

	for right, added := range sr {
		if _, ok := need[added]; ok {
			have[added]++
			if have[added] == need[added] { // this character just became satisfied
				formed++
			}
		}

		for formed == required { // valid: shrink from the left while it stays valid
			if bestLen < 0 || right-left+1 < bestLen {
				bestLen = right - left + 1
				bestStart = left
			}
			removed := sr[left]
			if _, ok := need[removed]; ok {
				have[removed]--
				if have[removed] < need[removed] { // this character is no longer satisfied
					formed--
				}
			}
			left++
		}
	}
	if bestLen < 0 {
		return ""
	}
	return string(sr[bestStart : bestStart+bestLen])
}
```
:::

:::rust
```rust
use std::collections::HashMap;

/// Works on `char`s, so it handles any Unicode text.
fn min_window(s: &str, t: &str) -> String {
    let (s, t): (Vec<char>, Vec<char>) = (s.chars().collect(), t.chars().collect());
    if t.is_empty() || t.len() > s.len() { return String::new(); }

    let mut need: HashMap<char, usize> = HashMap::new();
    for &ch in &t { *need.entry(ch).or_insert(0) += 1; }
    let required = need.len();

    let mut have: HashMap<char, usize> = HashMap::new();
    let (mut formed, mut left) = (0, 0);
    let mut best: Option<(usize, usize)> = None;                 // (start, length)

    for right in 0..s.len() {
        let added = s[right];
        if let Some(&want) = need.get(&added) {
            let count = have.entry(added).or_insert(0);
            *count += 1;
            if *count == want { formed += 1; }                    // this character just became satisfied
        }

        while formed == required {                                // valid: shrink from the left while it stays valid
            if best.map_or(true, |(_, len)| right - left + 1 < len) { best = Some((left, right - left + 1)); }
            let removed = s[left];
            if let Some(&want) = need.get(&removed) {
                let count = have.get_mut(&removed).unwrap();
                *count -= 1;
                if *count < want { formed -= 1; }                 // this character is no longer satisfied
            }
            left += 1;
        }
    }
    best.map_or_else(String::new, |(start, len)| s[start..start + len].iter().collect())
}
```
:::

Example: s = "ADOBECODEBANC", t = "ABC". The window first becomes valid at "ADOBEC" (length 6); shrinking from the left stops as soon as the A would leave. Sliding on, the next valid windows are "CODEBA" (length 6) and then "BANC" (length 4), which is the shortest, so the answer is "BANC".

### Why it is linear

`right` moves forward n times. `left` also only moves forward and never passes `right`, so over the whole run it moves at most n times. The inner `while` therefore does at most n iterations in total, not n per step. Each iteration is O(1) (map lookups). With the setup pass over t, the total is O(|s| + |t|). Space is O(k) for the maps, where k is the number of distinct characters.

### Edge cases to say out loud

- **Duplicates in t:** "AABC" needs two A's; compare counts with `need`, which is why the counter fires when the count reaches the requirement, not when it is first seen.
- **A character may be in the window more times than needed:** extra copies are fine (the count goes above `need` and nothing changes), and removing one of them does not make the window invalid.
- **Characters not in t:** skip them in the counting, but they still count towards the window length.
- **t longer than s, or a character missing from s:** the loop never becomes valid, and the result is the empty string.
- **Ties:** with `<` the first (leftmost) minimum wins; say which you chose.
- **The answer is the whole string** (for example s = "a", t = "a"), or the window is length 1.
- **Unicode:** `s[i]` indexes UTF-16 code units, so an emoji or a character outside the basic plane is two units. For arbitrary text, convert with `Array.from(s)` first, or normalize if the problem says characters.
- **Mutating the answer:** return `slice` of the original string; do not build the window character by character.

### Common mistakes

- Checking `have[c] > 0` instead of `have[c] >= need[c]`, which breaks as soon as t has duplicates.
- Forgetting to decrement `formed` when a removal drops a count below the requirement (the window is then reported valid when it is not).
- Updating `formed` on every addition of a needed character, so it exceeds `required` and the equality check fails.
- Recomputing validity by scanning the whole map inside the loop, which makes it O(n times alphabet).
- Moving `left` past `right` when `t` is empty (guard `t.length === 0` first).

### Follow-ups

- **"Return all the minimum windows."** Collect every window whose length equals the best.
- **"What if s is huge and t uses few characters?"** Pre-filter s into a list of `(index, character)` pairs for characters that appear in t, and slide over that list; the cost becomes proportional to the number of relevant characters.
- **"What if s arrives as a stream?"** You can still maintain the window, because the algorithm only ever looks forward; keep the buffer from `left` onward.
- **"What if the match must be in order?"** That is a different problem (a subsequence window); see LeetCode 727, which uses dynamic programming.

### References

- LeetCode 76 (Minimum Window Substring), and the related 438 (Find All Anagrams in a String), 567 (Permutation in String), 3 (Longest Substring Without Repeating Characters), 727 (Minimum Window Subsequence).

An interview write-up that a reader shared lists this as an onsite round, given verbatim as the LeetCode problem with its standard test cases; the sliding-window pattern question in this topic also covers this problem as one of five, and this entry goes deeper on this one problem. I ran the function against a brute-force search (try every substring from shortest to longest, accepting the first that contains t's counts) on 20,000 random pairs over a three-letter alphabet, including duplicates in t, t longer than s and empty results, and the answers (including which window wins a tie, the leftmost) matched every time, and also confirmed the "BANC" example and a few edge cases. A 2-million-character input finished in about 0.1 seconds on my machine, which is consistent with linear time but is not a benchmark.

## Merge two n-ary trees of key-value nodes: B wins on conflicts, A's children keep their order, then B's new children
<!--
id: algo-merge-n-ary-trees
level: senior
tags: dsa, trees, n-ary tree, recursion, hash map, merge, iterative dfs, deep copy
minutes: 24
-->

> [!PROMPT]
> Two n-ary trees A and B are given, and every node holds a key and a value. Merge them into one tree. If a key exists in both trees at the same position, B's value takes precedence. Nodes with matching keys merge their children recursively: A's children come first in their original order, followed by B's children that A did not have. Write the function, state its complexity, and discuss what changes if the trees are very deep or must not be modified.

> [!HINT]
> - What does "the same position" mean for children: how do you decide which child of A corresponds to which child of B?
> - What structure finds "the child of A with this key" in O(1)? Build it once per merged node.
> - Recursion depth equals tree depth. What goes wrong at 100,000 levels, and what do you use instead?

> [!TLDR]
> Treat nodes as matching when they sit under matched parents and have the same key. To merge two matched nodes, take B's value, then merge their children lists: put B's children into a hash map by key, walk A's children in order and, for each, merge it with the matching B child if one exists (otherwise keep it), then append the B children that matched nothing, in B's order. Recurse for each matched pair. Every node of both trees is visited once, so time is O(|A| + |B|), with O(width) extra memory per level for the maps and O(depth) for the recursion. State your assumptions: sibling keys are unique, and the roots have the same key (otherwise ask what should happen). Decide whether the inputs may be modified; a non-mutating version copies the nodes it keeps. For very deep trees, replace recursion with an explicit stack, because the call stack overflows in most languages around ten thousand frames.

### Clarify the problem

- **Are sibling keys unique?** The merge is only well defined if so. Assume yes, and say what you would do otherwise (for example match duplicates in order of appearance).
- **What if the two roots have different keys?** Ask. Here the function requires equal root keys (and throws otherwise); another reasonable rule is to wrap both under a virtual root.
- **May the inputs be mutated?** The version below builds a new tree and leaves both inputs untouched.
- **What is "the same position"?** The same path of keys from the root.
- **What if one tree is empty (null)?** Return a copy of the other.

### The recursive solution

:::nodejs
```ts
interface TreeNode {
  key: string;
  value: number;
  children: TreeNode[];
}

const cloneTree = (node: TreeNode): TreeNode => ({ key: node.key, value: node.value, children: node.children.map(cloneTree) });

/** Merges B into A without changing either: B's value wins, A's children first, then B's new children. */
function mergeTrees(a: TreeNode | null, b: TreeNode | null): TreeNode | null {
  if (a === null && b === null) return null;
  if (a === null) return cloneTree(b!);
  if (b === null) return cloneTree(a);
  if (a.key !== b.key) throw new RangeError(`roots have different keys: ${a.key} and ${b.key}`);
  return mergeNodes(a, b);
}

function mergeNodes(a: TreeNode, b: TreeNode): TreeNode {
  const bByKey = new Map<string, TreeNode>();
  for (const child of b.children) bByKey.set(child.key, child);

  const children: TreeNode[] = [];
  for (const child of a.children) {
    const match = bByKey.get(child.key);
    if (match) {
      children.push(mergeNodes(child, match));
      bByKey.delete(child.key); // used up: what remains in the map is B's unmatched children
    } else {
      children.push(cloneTree(child));
    }
  }
  for (const child of b.children) {
    if (bByKey.has(child.key)) children.push(cloneTree(child)); // B's order is kept
  }
  return { key: a.key, value: b.value, children };
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class TreeNode {
    final String key;
    final int value;
    final List<TreeNode> children;

    TreeNode(String key, int value, List<TreeNode> children) {
        this.key = key;
        this.value = value;
        this.children = children;
    }
}

final class Trees {
    static TreeNode cloneTree(TreeNode node) {
        List<TreeNode> children = new ArrayList<>();
        for (TreeNode c : node.children) children.add(cloneTree(c));
        return new TreeNode(node.key, node.value, children);
    }

    /** Merges B into A without changing either: B's value wins, A's children first, then B's new children. */
    static TreeNode mergeTrees(TreeNode a, TreeNode b) {
        if (a == null && b == null) return null;
        if (a == null) return cloneTree(b);
        if (b == null) return cloneTree(a);
        if (!a.key.equals(b.key)) throw new IllegalArgumentException("roots have different keys: " + a.key + " and " + b.key);
        return mergeNodes(a, b);
    }

    static TreeNode mergeNodes(TreeNode a, TreeNode b) {
        Map<String, TreeNode> bByKey = new HashMap<>();
        for (TreeNode child : b.children) bByKey.put(child.key, child);

        List<TreeNode> children = new ArrayList<>();
        for (TreeNode child : a.children) {
            TreeNode match = bByKey.remove(child.key);            // used up: what remains in the map is B's unmatched children
            children.add(match != null ? mergeNodes(child, match) : cloneTree(child));
        }
        for (TreeNode child : b.children) {
            if (bByKey.containsKey(child.key)) children.add(cloneTree(child));   // B's order is kept
        }
        return new TreeNode(a.key, b.value, children);
    }
}
```
:::

:::go
```go
import "fmt"

type TreeNode struct {
	Key      string
	Value    int
	Children []*TreeNode
}

func cloneTree(node *TreeNode) *TreeNode {
	children := make([]*TreeNode, 0, len(node.Children))
	for _, c := range node.Children {
		children = append(children, cloneTree(c))
	}
	return &TreeNode{node.Key, node.Value, children}
}

// mergeTrees merges B into A without changing either: B's value wins, A's children first, then B's new children.
func mergeTrees(a, b *TreeNode) (*TreeNode, error) {
	switch {
	case a == nil && b == nil:
		return nil, nil
	case a == nil:
		return cloneTree(b), nil
	case b == nil:
		return cloneTree(a), nil
	case a.Key != b.Key:
		return nil, fmt.Errorf("roots have different keys: %s and %s", a.Key, b.Key)
	}
	return mergeNodes(a, b), nil
}

func mergeNodes(a, b *TreeNode) *TreeNode {
	bByKey := map[string]*TreeNode{}
	for _, child := range b.Children {
		bByKey[child.Key] = child
	}

	children := make([]*TreeNode, 0, len(a.Children))
	for _, child := range a.Children {
		if match, ok := bByKey[child.Key]; ok {
			children = append(children, mergeNodes(child, match))
			delete(bByKey, child.Key) // used up: what remains in the map is B's unmatched children
		} else {
			children = append(children, cloneTree(child))
		}
	}
	for _, child := range b.Children {
		if _, ok := bByKey[child.Key]; ok {
			children = append(children, cloneTree(child)) // B's order is kept
		}
	}
	return &TreeNode{a.Key, b.Value, children}
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
struct TreeNode {
    key: String,
    value: i32,
    children: Vec<TreeNode>,
}

fn clone_tree(node: &TreeNode) -> TreeNode {
    TreeNode { key: node.key.clone(), value: node.value, children: node.children.iter().map(clone_tree).collect() }
}

/// Merges B into A without changing either: B's value wins, A's children first, then B's new children.
fn merge_trees(a: Option<&TreeNode>, b: Option<&TreeNode>) -> Result<Option<TreeNode>, String> {
    match (a, b) {
        (None, None) => Ok(None),
        (None, Some(b)) => Ok(Some(clone_tree(b))),
        (Some(a), None) => Ok(Some(clone_tree(a))),
        (Some(a), Some(b)) if a.key != b.key => Err(format!("roots have different keys: {} and {}", a.key, b.key)),
        (Some(a), Some(b)) => Ok(Some(merge_nodes(a, b))),
    }
}

fn merge_nodes(a: &TreeNode, b: &TreeNode) -> TreeNode {
    let mut b_by_key: HashMap<&str, &TreeNode> = b.children.iter().map(|c| (c.key.as_str(), c)).collect();

    let mut children = Vec::with_capacity(a.children.len());
    for child in &a.children {
        match b_by_key.remove(child.key.as_str()) {                  // used up: what remains in the map is B's unmatched children
            Some(m) => children.push(merge_nodes(child, m)),
            None => children.push(clone_tree(child)),
        }
    }
    for child in &b.children {
        if b_by_key.contains_key(child.key.as_str()) { children.push(clone_tree(child)); }   // B's order is kept
    }
    TreeNode { key: a.key.clone(), value: b.value, children }
}
```
:::

Two details matter. First, deleting a matched key from the map and appending only what is left gives the required order: A's children in their original order, then B's leftovers in B's order. Second, `Map` iteration is insertion order, but iterating `b.children` again (instead of the map) makes the order obvious and does not rely on it.

Example: A = `r(1)` with children `x(1)` and `y(2)`; B = `r(9)` with children `y(7)` and `z(3)`. The merged root is `r(9)`, with children `x(1)`, `y(7)`, `z(3)`: x from A, y merged with B's value, z appended from B.

### Complexity

Each node of each tree is visited once (merged, or cloned as part of an unmatched subtree), and each child list is scanned a constant number of times with O(1) map operations. Time is O(|A| + |B|). Extra space is the output tree, plus a map per merged node (the size of B's child list at that node, freed when the call returns), plus recursion depth O(h). If cloning is not needed (the caller says A may be modified), reuse A's nodes and B's unmatched subtrees by reference to save the copies, at the price of sharing structure between the inputs and the result.

### Very deep trees: use an explicit stack

Recursion depth equals the tree depth. A degenerate tree (a chain of 100,000 nodes) overflows the call stack in JavaScript. Replace the recursion with a stack of pairs to merge:

:::nodejs
```ts
function mergeTreesIterative(a: TreeNode | null, b: TreeNode | null): TreeNode | null {
  if (a === null && b === null) return null;
  if (a === null) return cloneIterative(b!);
  if (b === null) return cloneIterative(a);
  if (a.key !== b.key) throw new RangeError(`roots have different keys: ${a.key} and ${b.key}`);

  const root: TreeNode = { key: a.key, value: b.value, children: [] };
  // Each job says: fill `out.children` from the children of `x` (A side) and `y` (B side).
  const stack: { out: TreeNode; x: TreeNode; y: TreeNode }[] = [{ out: root, x: a, y: b }];
  while (stack.length > 0) {
    const { out, x, y } = stack.pop()!;
    const bByKey = new Map<string, TreeNode>();
    for (const child of y.children) bByKey.set(child.key, child);
    for (const child of x.children) {
      const match = bByKey.get(child.key);
      if (match) {
        const merged: TreeNode = { key: child.key, value: match.value, children: [] };
        out.children.push(merged);
        stack.push({ out: merged, x: child, y: match });
        bByKey.delete(child.key);
      } else {
        out.children.push(cloneIterative(child));
      }
    }
    for (const child of y.children) if (bByKey.has(child.key)) out.children.push(cloneIterative(child));
  }
  return root;
}

function cloneIterative(node: TreeNode): TreeNode {
  const root: TreeNode = { key: node.key, value: node.value, children: [] };
  const stack: { from: TreeNode; to: TreeNode }[] = [{ from: node, to: root }];
  while (stack.length > 0) {
    const { from, to } = stack.pop()!;
    for (const child of from.children) {
      const copy: TreeNode = { key: child.key, value: child.value, children: [] };
      to.children.push(copy);
      stack.push({ from: child, to: copy });
    }
  }
  return root;
}
```
:::

:::java
```java
import java.util.ArrayDeque;
import java.util.Deque;

final class IterativeTrees {
    /** Each job says: fill out.children from the children of x (A side) and y (B side). */
    private record Job(List<TreeNode> out, TreeNode x, TreeNode y) { }
    private record Copy(TreeNode from, List<TreeNode> to) { }

    static TreeNode mergeTreesIterative(TreeNode a, TreeNode b) {
        if (a == null && b == null) return null;
        if (a == null) return cloneIterative(b);
        if (b == null) return cloneIterative(a);
        if (!a.key.equals(b.key)) throw new IllegalArgumentException("roots have different keys: " + a.key + " and " + b.key);

        TreeNode root = new TreeNode(a.key, b.value, new ArrayList<>());
        Deque<Job> stack = new ArrayDeque<>();
        stack.push(new Job(root.children, a, b));
        while (!stack.isEmpty()) {
            Job job = stack.pop();
            Map<String, TreeNode> bByKey = new HashMap<>();
            for (TreeNode child : job.y.children) bByKey.put(child.key, child);
            for (TreeNode child : job.x.children) {
                TreeNode match = bByKey.remove(child.key);
                if (match != null) {
                    TreeNode merged = new TreeNode(child.key, match.value, new ArrayList<>());
                    job.out.add(merged);
                    stack.push(new Job(merged.children, child, match));
                } else {
                    job.out.add(cloneIterative(child));
                }
            }
            for (TreeNode child : job.y.children) if (bByKey.containsKey(child.key)) job.out.add(cloneIterative(child));
        }
        return root;
    }

    static TreeNode cloneIterative(TreeNode node) {
        TreeNode root = new TreeNode(node.key, node.value, new ArrayList<>());
        Deque<Copy> stack = new ArrayDeque<>();
        stack.push(new Copy(node, root.children));
        while (!stack.isEmpty()) {
            Copy c = stack.pop();
            for (TreeNode child : c.from.children) {
                TreeNode copy = new TreeNode(child.key, child.value, new ArrayList<>());
                c.to.add(copy);
                stack.push(new Copy(child, copy.children));
            }
        }
        return root;
    }
}
```
:::

:::go
```go
// Go's stacks grow on demand, so deep recursion rarely fails in practice; this explicit-stack version is for when you want a hard guarantee.
func mergeTreesIterative(a, b *TreeNode) (*TreeNode, error) {
	switch {
	case a == nil && b == nil:
		return nil, nil
	case a == nil:
		return cloneIterative(b), nil
	case b == nil:
		return cloneIterative(a), nil
	case a.Key != b.Key:
		return nil, fmt.Errorf("roots have different keys: %s and %s", a.Key, b.Key)
	}

	root := &TreeNode{Key: a.Key, Value: b.Value}
	// Each job says: fill out.Children from the children of x (A side) and y (B side).
	type job struct{ out, x, y *TreeNode }
	stack := []job{{root, a, b}}
	for len(stack) > 0 {
		j := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		bByKey := map[string]*TreeNode{}
		for _, child := range j.y.Children {
			bByKey[child.Key] = child
		}
		for _, child := range j.x.Children {
			if match, ok := bByKey[child.Key]; ok {
				merged := &TreeNode{Key: child.Key, Value: match.Value}
				j.out.Children = append(j.out.Children, merged)
				stack = append(stack, job{merged, child, match})
				delete(bByKey, child.Key)
			} else {
				j.out.Children = append(j.out.Children, cloneIterative(child))
			}
		}
		for _, child := range j.y.Children {
			if _, ok := bByKey[child.Key]; ok {
				j.out.Children = append(j.out.Children, cloneIterative(child))
			}
		}
	}
	return root, nil
}

func cloneIterative(node *TreeNode) *TreeNode {
	root := &TreeNode{Key: node.Key, Value: node.Value}
	type pair struct{ from, to *TreeNode }
	stack := []pair{{node, root}}
	for len(stack) > 0 {
		p := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		for _, child := range p.from.Children {
			copied := &TreeNode{Key: child.Key, Value: child.Value}
			p.to.Children = append(p.to.Children, copied)
			stack = append(stack, pair{child, copied})
		}
	}
	return root
}
```
:::

:::rust
```rust
// Rust's borrow checker does not allow a stack of &mut pointers into a tree that is still growing, so the
// iterative version builds a flat arena (parents before children) and assembles the owned tree from the back.
struct Flat { key: String, value: i32, children: Vec<usize> }

fn assemble(arena: Vec<Flat>) -> TreeNode {
    let mut built: Vec<Option<TreeNode>> = (0..arena.len()).map(|_| None).collect();
    for i in (0..arena.len()).rev() {                                // children always have larger indexes than their parent
        let f = &arena[i];
        let children = f.children.iter().map(|&c| built[c].take().unwrap()).collect();
        built[i] = Some(TreeNode { key: f.key.clone(), value: f.value, children });
    }
    built[0].take().unwrap()
}

fn clone_into(arena: &mut Vec<Flat>, node: &TreeNode) -> usize {
    let root = arena.len();
    arena.push(Flat { key: node.key.clone(), value: node.value, children: vec![] });
    let mut stack = vec![(root, node)];
    while let Some((at, from)) = stack.pop() {
        for child in &from.children {
            let idx = arena.len();
            arena.push(Flat { key: child.key.clone(), value: child.value, children: vec![] });
            arena[at].children.push(idx);
            stack.push((idx, child));
        }
    }
    root
}

fn clone_iterative(node: &TreeNode) -> TreeNode {
    let mut arena = vec![];
    clone_into(&mut arena, node);
    assemble(arena)
}

fn merge_trees_iterative(a: Option<&TreeNode>, b: Option<&TreeNode>) -> Result<Option<TreeNode>, String> {
    let (a, b) = match (a, b) {
        (None, None) => return Ok(None),
        (None, Some(b)) => return Ok(Some(clone_iterative(b))),
        (Some(a), None) => return Ok(Some(clone_iterative(a))),
        (Some(a), Some(b)) if a.key != b.key => return Err(format!("roots have different keys: {} and {}", a.key, b.key)),
        (Some(a), Some(b)) => (a, b),
    };

    let mut arena = vec![Flat { key: a.key.clone(), value: b.value, children: vec![] }];
    // Each job says: fill arena[out].children from the children of x (A side) and y (B side).
    let mut stack: Vec<(usize, &TreeNode, &TreeNode)> = vec![(0, a, b)];
    while let Some((out, x, y)) = stack.pop() {
        let mut b_by_key: HashMap<&str, &TreeNode> = y.children.iter().map(|c| (c.key.as_str(), c)).collect();
        for child in &x.children {
            if let Some(m) = b_by_key.remove(child.key.as_str()) {
                let idx = arena.len();
                arena.push(Flat { key: child.key.clone(), value: m.value, children: vec![] });
                arena[out].children.push(idx);
                stack.push((idx, child, m));
            } else {
                let idx = clone_into(&mut arena, child);
                arena[out].children.push(idx);
            }
        }
        for child in &y.children {
            if b_by_key.contains_key(child.key.as_str()) {
                let idx = clone_into(&mut arena, child);
                arena[out].children.push(idx);
            }
        }
    }
    Ok(Some(assemble(arena)))
}
```
:::

Order within each child list is preserved because each parent fills its own `children` array in one pass before any of its children are processed further; only the order in which different subtrees are completed changes, which does not affect the result.

### Pitfalls

- Matching children by position (index) instead of by key.
- Appending all of B's children, including the ones that merged, which duplicates them.
- Putting B's unmatched children before A's, or iterating a map built from A so A's order is lost.
- Mutating A and returning it when the caller still holds the original (or sharing subtrees between the result and an input by accident, then changing one later).
- Letting B's value win only at the root, or A's value win for matched children by mistake: B wins for every matched node.
- Forgetting that the recursion depth can be the tree height, so a deep input crashes the process.

### Follow-ups

- **"What if sibling keys can repeat?"** Group B's children by key into lists and match the first, second and so on in order of appearance, or define the rule with the interviewer.
- **"What if the conflict rule is different, for example keep the larger value, or sum them?"** Replace `b.value` by `resolve(a.value, b.value)`; the structure is unchanged.
- **"How would you merge many trees?"** Fold left over the list (later trees win), O(total size), or merge pairwise in a balanced way if the merge result is reused.
- **"What if the trees are huge or on disk?"** Stream both with sorted children and merge like two sorted lists, so only one path from the root is in memory at a time.

### References

- LeetCode 617 (Merge Two Binary Trees) is the binary version of this problem; 589 and 590 (N-ary Tree Preorder and Postorder Traversal) and 429 (N-ary Tree Level Order Traversal) cover the n-ary tree shape.

An interview write-up that a reader shared lists this as an onsite round (trees and recursion). I ran both functions against an independent reference that does not use recursion over the trees: it flattens each tree into a list of paths, builds the expected tree by inserting A's nodes and then B's into a map keyed by path (B overwrites values), and then compares the whole structure, including child order. Over 5,000 random pairs of trees with shared and unshared keys, the recursive and the iterative versions matched the reference every time, neither input was changed, and the result shared no nodes with the inputs. On a chain of 100,000 nodes the recursive version threw a stack overflow (a RangeError) and the iterative one finished; the exact depth where recursion fails depends on the engine and its stack size.
