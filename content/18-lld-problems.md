---
id: lld-problems
title: Low-Level Design: Classic Problems
description: Sixteen classic machine-coding problems, from parking lot and BookMyShow to chess, Splitwise, ATM and ride booking, each with the entities, the patterns that fit and the traps.
facets: backend, frontend, lld
---

## Design a parking lot: vehicles, spots, tickets and pluggable pricing
<!--
id: lld-parking-lot
level: senior
tags: lld, parking lot, inheritance, polymorphism, strategy pattern, fundamentals
minutes: 45
-->

> [!PROMPT]
> Design a multi-floor parking lot with different vehicle types and spot sizes. Vehicles enter, get a ticket and a spot, and pay on exit. Pricing rules will change.
>
> **Requirements**
> - Park and unpark; find the nearest suitable free spot.
> - Motorcycles, cars and trucks fit different spot sizes.
> - Hourly pricing now; flat day rate or weekend pricing later.

> [!TLDR]
> Model `Vehicle` (a type, with inheritance or a size enum), `ParkingSpot` with a size and state, `ParkingFloor`, `Ticket` and a `ParkingLot` facade. Use polymorphism for vehicle and spot compatibility, a Strategy for spot allocation (nearest, lowest floor) and a Strategy for pricing so rules change without editing `Ticket` or `ParkingLot`. The traps are two threads taking the same spot, tickets that are not idempotent on exit, and hard-coding pricing in `if` chains.

### Entities

- `Vehicle` (plate, type), `ParkingSpot` (id, size, floor, occupied), `Ticket` (id, vehicle, spot, entryTime), `ParkingFloor` (spots by size), `ParkingLot` (floors, strategies).
- Compatibility: a spot accepts a vehicle if `spot.size >= vehicle.requiredSize`. Decide whether a car may take a truck spot and state your choice.

### Where the patterns go

- **Strategy: allocation.** `SpotSelector.pick(floors, vehicle)` with `NearestToEntrance` or `FillFloorFirst`.
- **Strategy: pricing.** `PricingStrategy.fee(ticket, exitTime)`: hourly, flat, weekend multiplier.
- **Factory (optional):** `VehicleFactory.create(type, plate)` if types come from input.

### Core flow

:::nodejs
```ts
park(vehicle: Vehicle): Ticket {
  const spot = this.selector.pick(this.floors, vehicle);   // must claim atomically
  if (!spot) throw new LotFullError();
  return this.tickets.issue(vehicle, spot, this.clock.now());
}
unpark(ticketId: string): Receipt {
  const t = this.tickets.close(ticketId);                  // idempotent: second call fails clearly
  t.spot.release();
  return new Receipt(t, this.pricing.fee(t, this.clock.now()));
}
```
:::

:::java
```java
import java.util.List;

final class ParkingLot {
    private final List<Floor> floors;
    private final SpotSelector selector;
    private final TicketBook tickets;
    private final Pricing pricing;
    private final Clock clock;

    ParkingLot(List<Floor> floors, SpotSelector selector, TicketBook tickets, Pricing pricing, Clock clock) {
        this.floors = floors; this.selector = selector; this.tickets = tickets; this.pricing = pricing; this.clock = clock;
    }

    synchronized Ticket park(Vehicle vehicle) {
        Spot spot = selector.pick(floors, vehicle);                // must claim atomically
        if (spot == null) throw new LotFullException();
        return tickets.issue(vehicle, spot, clock.now());
    }

    synchronized Receipt unpark(String ticketId) {
        Ticket t = tickets.close(ticketId);                        // idempotent: second call fails clearly
        t.spot().release();
        return new Receipt(t, pricing.fee(t, clock.now()));
    }
}
```
:::

:::go
```go
import "sync"

type ParkingLot struct {
	mu       sync.Mutex
	floors   []Floor
	selector SpotSelector
	tickets  *TicketBook
	pricing  Pricing
	clock    Clock
}

func NewParkingLot(floors []Floor, sel SpotSelector, tickets *TicketBook, pricing Pricing, clock Clock) *ParkingLot {
	return &ParkingLot{floors: floors, selector: sel, tickets: tickets, pricing: pricing, clock: clock}
}

func (l *ParkingLot) Park(v Vehicle) (Ticket, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	spot := l.selector.Pick(l.floors, v) // must claim atomically
	if spot == nil {
		return Ticket{}, ErrLotFull
	}
	return l.tickets.Issue(v, spot, l.clock.Now()), nil
}

func (l *ParkingLot) Unpark(ticketID string) (Receipt, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	t, err := l.tickets.Close(ticketID) // idempotent: second call fails clearly
	if err != nil {
		return Receipt{}, err
	}
	t.Spot.Release()
	return Receipt{t, l.pricing.Fee(t, l.clock.Now())}, nil
}
```
:::

:::rust
```rust
struct ParkingLot {
    floors: Vec<Floor>,
    selector: Box<dyn SpotSelector>,
    tickets: TicketBook,
    pricing: Box<dyn Pricing>,
    clock: Box<dyn Clock>,
}

impl ParkingLot {
    // &mut self is the lock: Rust will not let two callers claim a spot at once
    fn park(&mut self, vehicle: Vehicle) -> Result<Ticket, LotFull> {
        let spot = self.selector.pick(&self.floors, &vehicle).ok_or(LotFull)?;   // must claim atomically
        Ok(self.tickets.issue(vehicle, spot, self.clock.now()))
    }

    fn unpark(&mut self, ticket_id: &str) -> Result<Receipt, String> {
        let t = self.tickets.close(ticket_id)?;                                  // idempotent: second call fails clearly
        t.spot.release();
        let fee = self.pricing.fee(&t, self.clock.now());
        Ok(Receipt { ticket: t, fee })
    }
}
```
:::

### Concurrency and edge cases

- Claiming a spot is check-then-act: lock per spot or use compare-and-set on its state.
- Inject a `Clock` so pricing is testable.
- Lost ticket, full lot, wrong vehicle type, exiting twice.

### Extension demo

"Add EV charging spots": a new `SpotType` and a selector rule, no change to `ParkingLot`.

## Design movie ticket booking (BookMyShow): seat holds, concurrency and the booking state machine
<!--
id: lld-bookmyshow
level: lead
tags: lld, bookmyshow, ticket booking, concurrency, state pattern, locking, seat hold
minutes: 50
-->

> [!PROMPT]
> Design a movie ticket booking system. Users browse shows, pick seats, pay and receive tickets. Many users compete for the same seats.
>
> **Requirements**
> - Show seat map for a show; select several seats.
> - No double booking, even under heavy concurrency.
> - Seats are held during payment and released if payment fails or times out.

> [!TLDR]
> The heart of this problem is correctness under contention. Model `Movie`, `Theater`, `Screen`, `Show`, `ShowSeat` (per-show seat state) and `Booking`. Drive the seat and booking through a state machine (AVAILABLE, HELD, BOOKED; booking PENDING, CONFIRMED, CANCELLED, EXPIRED) using the State pattern. Make "hold these seats" atomic with a lock per show (or per seat in a consistent order) or a conditional update, give holds an expiry, and make confirmation idempotent. Seat state belongs to the `Show`, not the physical seat.

### Entities

`Show` (movie, screen, time) owns many `ShowSeat`s; `Booking` references the user, show and seats. Separating `Seat` (physical) from `ShowSeat` (status for one show) is the common good insight.

### The hold flow

:::nodejs
```ts
holdSeats(showId: string, seatIds: string[], userId: string): Booking {
  const show = this.shows.get(showId);
  return show.withLock(() => {                       // or per-seat locks sorted by id
    const seats = seatIds.map(id => show.seat(id));
    if (!seats.every(s => s.isAvailable())) throw new SeatUnavailableError();
    seats.forEach(s => s.hold(userId, this.clock.now() + HOLD_MS));
    return this.bookings.createPending(userId, show, seats);
  });
}
```
:::

:::java
```java
import java.util.List;
import java.util.Map;

final class BookingService {
    static final long HOLD_MS = 5 * 60_000;
    private final Map<String, Show> shows;
    private final BookingStore bookings;
    private final Clock clock;

    BookingService(Map<String, Show> shows, BookingStore bookings, Clock clock) { this.shows = shows; this.bookings = bookings; this.clock = clock; }

    Booking holdSeats(String showId, List<String> seatIds, String userId) {
        Show show = shows.get(showId);
        return show.withLock(() -> {                        // or per-seat locks sorted by id
            List<Seat> seats = seatIds.stream().map(show::seat).toList();
            if (!seats.stream().allMatch(Seat::isAvailable)) throw new SeatUnavailableException();
            seats.forEach(s -> s.hold(userId, clock.now() + HOLD_MS));
            return bookings.createPending(userId, show, seats);
        });
    }
}
```
:::

:::go
```go
const HoldMs = 5 * 60_000

type BookingService struct {
	shows    map[string]*Show
	bookings *BookingStore
	clock    Clock
}

func NewBookingService(shows map[string]*Show, bookings *BookingStore, clock Clock) *BookingService {
	return &BookingService{shows, bookings, clock}
}

func (s *BookingService) HoldSeats(showID string, seatIDs []string, userID string) (Booking, error) {
	show := s.shows[showID]
	var booking Booking
	var err error
	show.WithLock(func() { // or per-seat locks sorted by id
		seats := make([]*Seat, len(seatIDs))
		for i, id := range seatIDs {
			seats[i] = show.Seat(id)
		}
		for _, seat := range seats {
			if !seat.IsAvailable() {
				err = ErrSeatUnavailable
				return
			}
		}
		for _, seat := range seats {
			seat.Hold(userID, s.clock.Now()+HoldMs)
		}
		booking = s.bookings.CreatePending(userID, show, seats)
	})
	return booking, err
}
```
:::

:::rust
```rust
const HOLD_MS: u64 = 5 * 60_000;

struct BookingService {
    shows: HashMap<String, Show>,
    bookings: BookingStore,
    clock: Arc<dyn Clock + Send + Sync>,
}

impl BookingService {
    fn hold_seats(&self, show_id: &str, seat_ids: &[&str], user_id: &str) -> Result<Booking, SeatUnavailable> {
        let show = &self.shows[show_id];
        show.with_lock(|seats| {                                   // or per-seat locks sorted by id
            let chosen: Vec<usize> = seat_ids.iter().map(|id| seats.iter().position(|s| s.id == *id).unwrap()).collect();
            if !chosen.iter().all(|&i| seats[i].is_available(self.clock.now())) { return Err(SeatUnavailable); }
            for &i in &chosen { seats[i].hold(user_id, self.clock.now() + HOLD_MS); }
            Ok(self.bookings.create_pending(user_id, seat_ids))
        })
    }
}
```
:::

All-or-nothing: either every requested seat is held or none.

### State, expiry and payment

- `confirm(bookingId, paymentRef)`: only from PENDING and only if the holds are still valid; idempotent on `paymentRef`.
- Expiry: a scheduled sweeper (or lazy check when reading seats) releases expired holds.
- Payment callbacks can arrive late or twice; the state machine rejects illegal transitions.

### Traps

- Check-then-hold without a lock (two users both see AVAILABLE).
- Locking seats in arbitrary order causes deadlocks; sort ids first.
- Holding the lock during payment: never hold locks across network calls.

### Extension demo

"Add dynamic pricing by seat category": a `PricingStrategy` used when creating the booking.

## Design a library management system: encapsulation, one-to-many relations and search strategies
<!--
id: lld-library-management
level: senior
tags: lld, library management, encapsulation, relations, search strategy, fundamentals
minutes: 40
-->

> [!PROMPT]
> Design a library system where members borrow and return book copies, can reserve a book that is out, and search the catalog by title, author or subject. Late returns incur fines.
>
> **Requirements**
> - Members have a borrowing limit; copies have a due date.
> - Search by several criteria, extensible to new ones.
> - Fines computed on return.

> [!TLDR]
> Separate `Book` (catalog metadata) from `BookCopy` (a physical item that is borrowed), and model the one-to-many relations explicitly: a book has many copies, a member has many loans, a loan links one member to one copy. Encapsulate rules inside the entities (a member knows whether they can borrow more) and keep workflows in a `LibraryService`. Use a Strategy or composable `Specification` for search and for fines. The traps are borrowing the same copy twice and putting all logic into one giant `Library` class.

### Entities and relations

- `Book (isbn, title, authors, subjects)` 1..* `BookCopy (barcode, status)`.
- `Member (id, loans, limit)` 0..* `Loan (copy, member, borrowedAt, dueAt, returnedAt)`.
- `Reservation (member, book, createdAt)` queue per book.

### Behavior placement

- `Member.canBorrow()` checks limit and outstanding fines (the entity guards its invariants).
- `LibraryService.checkout(memberId, barcode)` orchestrates: validate, mark copy `LOANED`, create `Loan`.
- On return, if the book has a reservation, notify the next member (Observer).

### Search

:::nodejs
```ts
interface SearchCriteria { matches(book: Book): boolean }
class ByTitle implements SearchCriteria { constructor(private q: string) {} matches(b: Book) { return b.title.toLowerCase().includes(this.q.toLowerCase()); } }
const and = (...cs: SearchCriteria[]): SearchCriteria => ({ matches: b => cs.every(c => c.matches(b)) });
```
:::

:::java
```java
interface SearchCriteria {
    boolean matches(Book book);

    static SearchCriteria and(SearchCriteria... cs) {
        return b -> java.util.Arrays.stream(cs).allMatch(c -> c.matches(b));
    }
}

record ByTitle(String q) implements SearchCriteria {
    public boolean matches(Book b) { return b.title().toLowerCase().contains(q.toLowerCase()); }
}
```
:::

:::go
```go
import "strings"

type SearchCriteria interface{ Matches(b Book) bool }

type ByTitle struct{ Q string }

func (c ByTitle) Matches(b Book) bool {
	return strings.Contains(strings.ToLower(b.Title), strings.ToLower(c.Q))
}

type CriteriaFunc func(Book) bool

func (f CriteriaFunc) Matches(b Book) bool { return f(b) }

func And(cs ...SearchCriteria) SearchCriteria {
	return CriteriaFunc(func(b Book) bool {
		for _, c := range cs {
			if !c.Matches(b) {
				return false
			}
		}
		return true
	})
}
```
:::

:::rust
```rust
trait SearchCriteria { fn matches(&self, book: &Book) -> bool; }

struct ByTitle { q: String }

impl SearchCriteria for ByTitle {
    fn matches(&self, b: &Book) -> bool { b.title.to_lowercase().contains(&self.q.to_lowercase()) }
}

// closures are criteria too
impl<F: Fn(&Book) -> bool> SearchCriteria for F {
    fn matches(&self, b: &Book) -> bool { self(b) }
}

fn and(cs: Vec<Box<dyn SearchCriteria>>) -> impl SearchCriteria {
    move |b: &Book| cs.iter().all(|c| c.matches(b))
}
```
:::

New criteria are new classes; combining them needs no catalog changes.

### Fines

`FinePolicy.calculate(loan, returnedAt)`: per-day, capped, different per member type. Inject it.

### Traps

Two checkouts of the same copy at once (atomic status change); modeling only `Book` so you cannot track which copy is out; storing computed fines instead of deriving them.

## Design a hotel management system: rooms, availability, factories and billing
<!--
id: lld-hotel-management
level: senior
tags: lld, hotel management, factory pattern, room allocation, billing, date ranges
minutes: 45
-->

> [!PROMPT]
> Design a hotel booking system with different room types. Guests search availability for a date range, book a room, check in and out, and receive a bill with room charges and extras.
>
> **Requirements**
> - Room types (single, double, suite) with different rates.
> - No overlapping bookings for the same room.
> - Bill generation with room nights, taxes and added services.

> [!TLDR]
> Model `Hotel`, `Room` (with a `RoomType`), `Booking` (room, guest, date range, status) and `Bill` made of line items. Use a Factory to create rooms or services from type, a Strategy for room allocation (cheapest fit, upgrade rules) and for pricing (seasonal rates, taxes). The core algorithm is date-range overlap: a room is free for `[from, to)` if no active booking intersects it. Guard booking creation against concurrent overlaps, and keep the bill as immutable line items so it can be audited.

### Entities

`Room (number, type, floor)`, `RoomType (name, baseRate, capacity)`, `Booking (id, guest, room, from, to, status)`, `Guest`, `Bill (lineItems)`, `Service (laundry, food)` as chargeable add-ons.

### Availability

Half-open intervals avoid the "same-day checkout and check-in" off-by-one:

:::nodejs
```ts
const overlaps = (a: Range, b: Range) => a.from < b.to && b.from < a.to;
isFree(room, range) { return !room.bookings.some(b => b.active && overlaps(b.range, range)); }
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

record Range(long from, long to) {}

record RoomBooking(Range range, boolean active) {}

final class Room {
    final List<RoomBooking> bookings = new ArrayList<>();
}

final class Availability {
    static boolean overlaps(Range a, Range b) { return a.from() < b.to() && b.from() < a.to(); }

    static boolean isFree(Room room, Range range) {
        return room.bookings.stream().noneMatch(b -> b.active() && overlaps(b.range(), range));
    }
}
```
:::

:::go
```go
type Range struct{ From, To int64 }

type RoomBooking struct {
	Range  Range
	Active bool
}

type Room struct{ Bookings []RoomBooking }

func Overlaps(a, b Range) bool { return a.From < b.To && b.From < a.To }

func (r *Room) IsFree(rg Range) bool {
	for _, b := range r.Bookings {
		if b.Active && Overlaps(b.Range, rg) {
			return false
		}
	}
	return true
}
```
:::

:::rust
```rust
#[derive(Clone, Copy)]
struct Range { from: u64, to: u64 }

struct RoomBooking { range: Range, active: bool }

struct Room { bookings: Vec<RoomBooking> }

fn overlaps(a: Range, b: Range) -> bool { a.from < b.to && b.from < a.to }

impl Room {
    fn is_free(&self, range: Range) -> bool {
        !self.bookings.iter().any(|b| b.active && overlaps(b.range, range))
    }
}
```
:::

### Patterns

- **Factory:** `RoomFactory.create(type, number)` and `ServiceFactory`.
- **Strategy:** `PricingStrategy` (season, weekend, loyalty) and `RoomAllocationStrategy`.
- **State:** booking `RESERVED -> CHECKED_IN -> CHECKED_OUT`, plus `CANCELLED`.

### Billing

Compute nights times nightly rate under the pricing strategy, add services as separate line items, apply tax last. Never mutate past line items; add a correction item instead.

### Traps

Two guests booking the same room for overlapping dates; time zones and check-in cutoffs; floating-point money (use integers of minor units); no cancellation policy hook.

## Design Snake and Ladder: game loop, entity modeling and testable randomness
<!--
id: lld-snake-and-ladder
level: senior
tags: lld, snake and ladder, game loop, entity modeling, singleton, dice, extensibility
minutes: 35
-->

> [!PROMPT]
> Design a Snake and Ladder game for two or more players on a configurable board. Players take turns rolling dice, move, and may slide down snakes or climb ladders. The first to reach the last cell wins.
>
> **Requirements**
> - Configurable board size, snakes and ladders, number of dice.
> - Deterministic tests despite randomness.
> - Rules like "must roll exact number to finish" may be added.

> [!TLDR]
> Keep the entities small: `Game` (turn loop), `Board` (size and a map of jump cells), `Player`, `Dice`, and `Jump` (snake or ladder as start to end). Inject the dice so tests can use a fixed sequence, make the rules (exact finish, extra turn on six) pluggable through a small rules interface, and treat snakes and ladders as the same abstraction. The game loop is simple; the quality signal is configurability and testability, not cleverness. Avoid a global Singleton for the board.

### Entities and flow

:::nodejs
```ts
class Board { constructor(readonly size: number, private jumps: Map<number, number>) {}
  resolve(pos: number) { return this.jumps.get(pos) ?? pos; } }   // snake and ladder are the same thing

class Game {
  constructor(private board: Board, private players: Player[], private dice: Dice, private rules: Rules) {}
  play(): Player {
    while (true) for (const p of this.players) {
      const next = this.rules.apply(p.position, this.dice.roll(), this.board);
      p.position = this.board.resolve(next);
      if (p.position === this.board.size) return p;
    }
  }
}
```
:::

:::java
```java
import java.util.List;
import java.util.Map;

final class Board {
    final int size;
    private final Map<Integer, Integer> jumps;

    Board(int size, Map<Integer, Integer> jumps) { this.size = size; this.jumps = jumps; }

    int resolve(int pos) { return jumps.getOrDefault(pos, pos); }       // snake and ladder are the same thing
}

final class Game {
    private final Board board;
    private final List<Player> players;
    private final Dice dice;
    private final Rules rules;

    Game(Board board, List<Player> players, Dice dice, Rules rules) { this.board = board; this.players = players; this.dice = dice; this.rules = rules; }

    Player play() {
        while (true) for (Player p : players) {
            int next = rules.apply(p.position, dice.roll(), board);
            p.position = board.resolve(next);
            if (p.position == board.size) return p;
        }
    }
}
```
:::

:::go
```go
type Board struct {
	Size  int
	jumps map[int]int
}

func (b *Board) Resolve(pos int) int { // snake and ladder are the same thing
	if to, ok := b.jumps[pos]; ok {
		return to
	}
	return pos
}

type Game struct {
	board   *Board
	players []*Player
	dice    Dice
	rules   Rules
}

func (g *Game) Play() *Player {
	for {
		for _, p := range g.players {
			next := g.rules.Apply(p.Position, g.dice.Roll(), g.board)
			p.Position = g.board.Resolve(next)
			if p.Position == g.board.Size {
				return p
			}
		}
	}
}
```
:::

:::rust
```rust
use std::collections::HashMap;

struct Board { size: u32, jumps: HashMap<u32, u32> }

impl Board {
    fn resolve(&self, pos: u32) -> u32 { *self.jumps.get(&pos).unwrap_or(&pos) }   // snake and ladder are the same thing
}

struct Game { board: Board, players: Vec<Player>, dice: Box<dyn Dice>, rules: Box<dyn Rules> }

impl Game {
    fn play(&mut self) -> usize {                                  // index of the winner
        loop {
            for (i, p) in self.players.iter_mut().enumerate() {
                let next = self.rules.apply(p.position, self.dice.roll(), &self.board);
                p.position = self.board.resolve(next);
                if p.position == self.board.size { return i; }
            }
        }
    }
}
```
:::

### Design notes

- `Dice` is an interface (`RandomDice`, `FixedDice([...])` for tests).
- `Rules` handle overshoot, bonus turns, and consecutive-six penalties without editing `Game`.
- Validate the board: no jump that starts at the last cell, no cycles that trap a player forever.

### Singleton?

Interviewers often hint at it for `Board` or `Dice`. Say why you prefer injection: it keeps tests isolated, and a Singleton adds nothing here.

### Extension demo

"Add a second dice and extra turn on double six": new `Dice` composition and a `Rules` implementation.

## Design chess: rules engine, state validation and move history with the Command pattern
<!--
id: lld-chess
level: lead
tags: lld, chess, rules engine, command pattern, state validation, polymorphism, undo
minutes: 55
-->

> [!PROMPT]
> Design a two-player chess game. Players alternate moves; illegal moves are rejected; the game detects check, checkmate and stalemate; moves can be undone and listed.
>
> **Requirements**
> - Each piece type moves differently.
> - Moves must not leave your own king in check.
> - Move history for undo and replay.

> [!TLDR]
> Model `Board` (8x8 of cells), `Piece` as an abstract type with one subclass or strategy per piece, `Move`, `Player` and `Game`. Put movement geometry in each piece (`candidateMoves`) and legality in a rules layer (turn order, blocking, own-king safety, special moves like castling and en passant). Represent each move as a Command object that can `apply` and `undo`, which gives history, undo and replay. Check and checkmate are derived by simulating moves, not stored flags. Keep rendering and input out of the domain model.

### Layers

1. **Piece movement:** `Rook.candidates(board, from)` returns geometrically possible targets; sliding pieces stop at blockers.
2. **Rules engine:** filters candidates to legal moves: it is your turn, you capture only opposing pieces, and after the move your king is not attacked.
3. **Game state:** whose turn, castling rights, en-passant target, halfmove clock.

### Move as a Command

:::nodejs
```ts
class MoveCommand {
  constructor(private from: Pos, private to: Pos, private captured?: Piece, private promoted?: Piece) {}
  apply(board: Board) { /* move piece, remember captured */ }
  undo(board: Board)  { /* restore piece and captured */ }
}
```
:::

:::java
```java
final class MoveCommand {
    private final Pos from, to;
    private final Piece captured, promoted;
    private Piece moved;                       // remembered on apply so undo can put it back

    MoveCommand(Pos from, Pos to, Piece captured, Piece promoted) { this.from = from; this.to = to; this.captured = captured; this.promoted = promoted; }

    void apply(Board board) {
        moved = board.remove(from);
        board.put(to, promoted != null ? promoted : moved);          // a captured piece is simply overwritten
    }

    void undo(Board board) {
        board.remove(to);
        board.put(from, moved);                                      // a promoted pawn comes back as a pawn
        if (captured != null) board.put(to, captured);
    }
}
```
:::

:::go
```go
type MoveCommand struct {
	from, to Pos
	captured *Piece
	promoted *Piece
	moved    *Piece // remembered on Apply so Undo can put it back
}

func NewMove(from, to Pos, captured, promoted *Piece) *MoveCommand {
	return &MoveCommand{from: from, to: to, captured: captured, promoted: promoted}
}

func (m *MoveCommand) Apply(b *Board) {
	m.moved = b.Remove(m.from)
	if m.promoted != nil {
		b.Put(m.to, m.promoted)
	} else {
		b.Put(m.to, m.moved) // a captured piece is simply overwritten
	}
}

func (m *MoveCommand) Undo(b *Board) {
	b.Remove(m.to)
	b.Put(m.from, m.moved) // a promoted pawn comes back as a pawn
	if m.captured != nil {
		b.Put(m.to, m.captured)
	}
}
```
:::

:::rust
```rust
struct MoveCommand {
    from: Pos,
    to: Pos,
    captured: Option<Piece>,
    promoted: Option<Piece>,
    moved: Option<Piece>,                 // remembered on apply so undo can put it back
}

impl MoveCommand {
    fn new(from: Pos, to: Pos, captured: Option<Piece>, promoted: Option<Piece>) -> Self { Self { from, to, captured, promoted, moved: None } }

    fn apply(&mut self, board: &mut Board) {
        let piece = board.remove(self.from).expect("a piece on the from square");
        self.moved = Some(piece.clone());
        board.put(self.to, self.promoted.clone().unwrap_or(piece));      // a captured piece is simply overwritten
    }

    fn undo(&mut self, board: &mut Board) {
        board.remove(self.to);
        board.put(self.from, self.moved.take().expect("apply ran first")); // a promoted pawn comes back as a pawn
        if let Some(c) = self.captured.clone() { board.put(self.to, c); }
    }
}
```
:::

The game keeps a stack of commands; undo pops and reverts.

### Detecting end states

- **Check:** is the current player's king in the set of opponent attack squares?
- **Checkmate:** in check and no legal move exists. **Stalemate:** not in check and no legal move.
- Compute by trying each legal candidate on a copy or with apply/undo.

### Traps

Putting all piece logic in one giant switch; forgetting that legality depends on the whole board; special moves (castling through check, en passant, promotion) bolted on without a place in the design.

### Extension demo

"Add a variant piece or a clock": a new piece class or a `TimeControl` observer, without modifying existing pieces.

## Design Tic Tac Toe: extensible board, turn-based state machine and an AI bot strategy
<!--
id: lld-tic-tac-toe
level: senior
tags: lld, tic tac toe, state machine, strategy pattern, extensible board, ai bot
minutes: 35
-->

> [!PROMPT]
> Design Tic Tac Toe for two players that supports an N by N board and K in a row to win, and later a computer opponent.
>
> **Requirements**
> - Turn-based play with win and draw detection.
> - Board size and win length configurable.
> - Human or bot for either side.

> [!TLDR]
> Keep `Game` as a small state machine (IN_PROGRESS, WON, DRAW) with turn handling, `Board` as the grid with placement validation, and `Player` as an interface that returns a move so humans and bots are interchangeable (Strategy). Detect a win in O(1) per move with row, column and diagonal counters instead of rescanning the board. The signal is configurability (N and K), clean separation of input from rules, and an AI that plugs in as another `MoveStrategy` (random, then minimax) without changing `Game`.

### Structure

- `Board(n)` with `place(cell, symbol)` that rejects occupied or out-of-range cells.
- `Game` owns the board, players and state; `play(move)` validates turn and updates state.
- `Player.nextMove(board): Move` is implemented by `HumanPlayer` (reads input) and `BotPlayer(strategy)`.

### O(1) win detection

For a standard N-in-a-row game keep counters per player for each row, column and both diagonals; after each move, increment and check whether any equals N. For K in a row on a larger board, check the four directions outward from the last move, counting contiguous symbols.

### Bot strategy

:::nodejs
```ts
interface MoveStrategy { choose(board: Board, me: Symbol): Move }
class RandomStrategy implements MoveStrategy { /* pick a random empty cell */ }
class MinimaxStrategy implements MoveStrategy { /* depth-limited search with alpha-beta */ }
```
:::

:::java
```java
import java.util.List;
import java.util.Random;

record Move(int cell) {}

interface MoveStrategy { Move choose(Board board, char me); }

final class RandomStrategy implements MoveStrategy {              // pick a random empty cell
    private final Random rng;
    RandomStrategy(Random rng) { this.rng = rng; }

    public Move choose(Board board, char me) {
        List<Integer> empty = board.empties();
        return new Move(empty.get(rng.nextInt(empty.size())));
    }
}

final class MinimaxStrategy implements MoveStrategy {             // search with alpha-beta pruning
    public Move choose(Board board, char me) {
        int best = Integer.MIN_VALUE, bestCell = -1;
        for (int cell : board.empties()) {
            int score = search(board.with(cell, me), other(me), me, Integer.MIN_VALUE, Integer.MAX_VALUE, 1);
            if (score > best) { best = score; bestCell = cell; }
        }
        return new Move(bestCell);
    }

    private int search(Board b, char turn, char me, int alpha, int beta, int depth) {
        char w = b.winner();
        if (w == me) return 10 - depth;                            // faster wins score higher
        if (w != 0) return depth - 10;                             // slower losses score higher
        if (b.full()) return 0;
        boolean maximizing = turn == me;
        int value = maximizing ? Integer.MIN_VALUE : Integer.MAX_VALUE;
        for (int cell : b.empties()) {
            int s = search(b.with(cell, turn), other(turn), me, alpha, beta, depth + 1);
            if (maximizing) { value = Math.max(value, s); alpha = Math.max(alpha, value); }
            else { value = Math.min(value, s); beta = Math.min(beta, value); }
            if (alpha >= beta) break;                              // the opponent will never allow this branch
        }
        return value;
    }

    private static char other(char s) { return s == 'X' ? 'O' : 'X'; }
}
```
:::

:::go
```go
import "math/rand/v2"

type Move struct{ Cell int }

type MoveStrategy interface{ Choose(b Board, me byte) Move }

type RandomStrategy struct{ Rng *rand.Rand } // pick a random empty cell

func (s RandomStrategy) Choose(b Board, me byte) Move {
	empty := b.Empties()
	return Move{empty[s.Rng.IntN(len(empty))]}
}

type MinimaxStrategy struct{} // search with alpha-beta pruning

func (MinimaxStrategy) Choose(b Board, me byte) Move {
	best, bestCell := -1000, -1
	for _, cell := range b.Empties() {
		if score := search(b.With(cell, me), other(me), me, -1000, 1000, 1); score > best {
			best, bestCell = score, cell
		}
	}
	return Move{bestCell}
}

func search(b Board, turn, me byte, alpha, beta, depth int) int {
	if w := b.Winner(); w == me {
		return 10 - depth // faster wins score higher
	} else if w != 0 {
		return depth - 10 // slower losses score higher
	}
	if b.Full() {
		return 0
	}
	maximizing := turn == me
	value := 1000
	if maximizing {
		value = -1000
	}
	for _, cell := range b.Empties() {
		s := search(b.With(cell, turn), other(turn), me, alpha, beta, depth+1)
		if maximizing {
			value = max(value, s)
			alpha = max(alpha, value)
		} else {
			value = min(value, s)
			beta = min(beta, value)
		}
		if alpha >= beta {
			break // the opponent will never allow this branch
		}
	}
	return value
}

func other(s byte) byte {
	if s == 'X' {
		return 'O'
	}
	return 'X'
}
```
:::

:::rust
```rust
trait MoveStrategy { fn choose(&mut self, board: &Board, me: char) -> usize; }

struct RandomStrategy { rng: Box<dyn FnMut(usize) -> usize> }       // pick a random empty cell

impl MoveStrategy for RandomStrategy {
    fn choose(&mut self, board: &Board, _me: char) -> usize {
        let empty = board.empties();
        empty[(self.rng)(empty.len())]
    }
}

struct MinimaxStrategy;                                              // search with alpha-beta pruning

impl MoveStrategy for MinimaxStrategy {
    fn choose(&mut self, board: &Board, me: char) -> usize {
        let (mut best, mut best_cell) = (i32::MIN, usize::MAX);
        for cell in board.empties() {
            let score = search(&board.with(cell, me), other(me), me, i32::MIN, i32::MAX, 1);
            if score > best { best = score; best_cell = cell; }
        }
        best_cell
    }
}

fn search(b: &Board, turn: char, me: char, mut alpha: i32, mut beta: i32, depth: i32) -> i32 {
    match b.winner() {
        Some(w) if w == me => return 10 - depth,                    // faster wins score higher
        Some(_) => return depth - 10,                               // slower losses score higher
        None if b.full() => return 0,
        None => {}
    }
    let maximizing = turn == me;
    let mut value = if maximizing { i32::MIN } else { i32::MAX };
    for cell in b.empties() {
        let s = search(&b.with(cell, turn), other(turn), me, alpha, beta, depth + 1);
        if maximizing { value = value.max(s); alpha = alpha.max(value); } else { value = value.min(s); beta = beta.min(value); }
        if alpha >= beta { break; }                                  // the opponent will never allow this branch
    }
    value
}

fn other(s: char) -> char { if s == 'X' { 'O' } else { 'X' } }
```
:::

### Traps

Mixing console I/O into `Game`; hard-coding 3 in loops; rescanning the full board every move; allowing moves after the game ended (state check first).

### Extension demo

"Add a third player or undo": a rotating turn order and a move history, still no changes to the board class.

## Design Blackjack and Poker: deck utility, hand evaluation and factories
<!--
id: lld-blackjack-poker
level: senior
tags: lld, blackjack, poker, deck, hand evaluation, factory pattern, strategy
minutes: 45
-->

> [!PROMPT]
> Design a card game framework that supports Blackjack first and Poker later. Include a deck, players, hands and the rules that decide the winner.
>
> **Requirements**
> - Shuffle and deal from one or more decks.
> - Evaluate hands according to the game's rules.
> - Reuse the card and deck model across games.

> [!TLDR]
> Separate reusable cards from game-specific rules. `Card` (rank, suit) and `Deck` (shuffle, draw) are generic; `Hand` is a collection; a `HandEvaluator` Strategy computes value and ranking per game (Blackjack with soft aces, Poker with category ranking). A `GameFactory` creates the right game, and an abstract `Game` template handles the common round flow (deal, player turns, resolve). Inject the random source so shuffles are testable. The traps are baking Blackjack rules into `Card` or `Hand` and mishandling aces.

### Reusable core

- `Card` is an immutable value object. `Deck` builds 52 cards (or N decks), `shuffle(rng)` uses Fisher-Yates, `draw()` throws or reshuffles when empty (state your policy).
- `Hand` holds cards; it does not know the game.

### Per-game rules

:::nodejs
```ts
interface HandEvaluator<R> { evaluate(hand: Hand): R; compare(a: R, b: R): number }
```
:::

:::java
```java
import java.util.List;

interface HandEvaluator<R> {
    R evaluate(Hand hand);
    int compare(R a, R b);
}

final class Table {
    // the table never knows which game it is running: only that hands can be ranked
    static <R> Hand winner(List<Hand> hands, HandEvaluator<R> ev) {
        Hand best = hands.get(0);
        R bestRank = ev.evaluate(best);
        for (Hand h : hands.subList(1, hands.size())) {
            R rank = ev.evaluate(h);
            if (ev.compare(rank, bestRank) > 0) { best = h; bestRank = rank; }
        }
        return best;
    }
}
```
:::

:::go
```go
type HandEvaluator[R any] interface {
	Evaluate(h Hand) R
	Compare(a, b R) int
}

// the table never knows which game it is running: only that hands can be ranked
func Winner[R any](hands []Hand, ev HandEvaluator[R]) Hand {
	best, bestRank := hands[0], ev.Evaluate(hands[0])
	for _, h := range hands[1:] {
		if rank := ev.Evaluate(h); ev.Compare(rank, bestRank) > 0 {
			best, bestRank = h, rank
		}
	}
	return best
}
```
:::

:::rust
```rust
use std::cmp::Ordering;

trait HandEvaluator {
    type Rank;
    fn evaluate(&self, hand: &Hand) -> Self::Rank;
    fn compare(&self, a: &Self::Rank, b: &Self::Rank) -> Ordering;
}

// the table never knows which game it is running: only that hands can be ranked
fn winner<'a, E: HandEvaluator>(hands: &'a [Hand], ev: &E) -> &'a Hand {
    let mut best = &hands[0];
    let mut best_rank = ev.evaluate(best);
    for h in &hands[1..] {
        let rank = ev.evaluate(h);
        if ev.compare(&rank, &best_rank) == Ordering::Greater { best = h; best_rank = rank; }
    }
    best
}
```
:::

- **Blackjack:** best total at most 21, counting an ace as 11 if that does not bust. Dealer strategy (hit until 17) is another Strategy.
- **Poker:** classify into categories (pair, straight, flush...), then compare ranks and kickers. Model each category check as a small rule in an ordered list.

### Structure

- `abstract class CardGame { play() { this.deal(); this.playerTurns(); return this.resolve(); } }` (Template Method).
- `GameFactory.create('blackjack' | 'poker', players)`.
- Observer for UI or logs (card dealt, player busts).

### Traps

Ace handling (soft versus hard totals), ties and split pots in poker, exposing the deck order (information leak), and shuffling with a non-uniform algorithm.

### Extension demo

"Add Texas Hold'em betting rounds": a new game subclass reusing `Deck`, `Hand` and the poker evaluator.

## Design a chat application (WhatsApp or Slack): thread safety, Observer and message factories
<!--
id: lld-chat-application
level: lead
tags: lld, chat, whatsapp, slack, thread safety, observer pattern, factory, message ordering
minutes: 50
-->

> [!PROMPT]
> Design the low-level model of a chat application with one-to-one chats and group channels. Users send text and media messages, see delivery status, and are notified of new messages.
>
> **Requirements**
> - Messages in a conversation appear in a consistent order for everyone.
> - Multiple users send concurrently.
> - New message types (image, file, poll) will be added.

> [!TLDR]
> Model `User`, `Conversation` (one-to-one or group, with participants), `Message` (abstract, with `TextMessage`, `ImageMessage` and so on built by a `MessageFactory`) and a `ChatService`. Use Observer so a conversation notifies each participant's delivery channel, and make appending messages thread-safe: either a lock per conversation or a single-writer queue per conversation that assigns a monotonically increasing sequence number, which also gives a consistent order. Track per-recipient status (SENT, DELIVERED, READ) separately from the message body.

### Entities

`Conversation (id, participants, messages)`, `Message (id, sender, seq, timestamp, content)`, `Receipt (messageId, userId, status)`.

### Ordering and concurrency

- Ordering by client timestamps is unreliable; assign `seq` on the server inside the conversation's critical section.
- One lock or queue per conversation keeps unrelated chats parallel.

:::nodejs
```ts
send(convId: string, sender: UserId, content: Content): Message {
  const conv = this.conversations.get(convId);
  return conv.withLock(() => {
    const msg = this.factory.create(content, sender, conv.nextSeq());
    conv.append(msg);
    conv.participants.forEach(p => this.bus.publish(p, msg));   // Observer, outside heavy work
    return msg;
  });
}
```
:::

:::java
```java
import java.util.Map;

final class ChatService {
    private final Map<String, Conversation> conversations;
    private final MessageFactory factory;
    private final Bus bus;

    ChatService(Map<String, Conversation> conversations, MessageFactory factory, Bus bus) { this.conversations = conversations; this.factory = factory; this.bus = bus; }

    Message send(String convId, String sender, String content) {
        Conversation conv = conversations.get(convId);
        return conv.withLock(() -> {
            Message msg = factory.create(content, sender, conv.nextSeq());
            conv.append(msg);
            conv.participants().forEach(p -> bus.publish(p, msg));      // Observer, outside heavy work
            return msg;
        });
    }
}
```
:::

:::go
```go
type ChatService struct {
	conversations map[string]*Conversation
	factory       MessageFactory
	bus           Bus
}

func NewChatService(c map[string]*Conversation, f MessageFactory, b Bus) *ChatService {
	return &ChatService{c, f, b}
}

func (s *ChatService) Send(convID, sender, content string) Message {
	conv := s.conversations[convID]
	var msg Message
	conv.WithLock(func() {
		msg = s.factory.Create(content, sender, conv.NextSeq())
		conv.Append(msg)
		for _, p := range conv.Participants { // Observer, outside heavy work
			s.bus.Publish(p, msg)
		}
	})
	return msg
}
```
:::

:::rust
```rust
use std::collections::HashMap;

struct ChatService {
    conversations: HashMap<String, Conversation>,
    factory: Box<dyn MessageFactory + Send + Sync>,
    bus: Box<dyn Bus + Send + Sync>,
}

impl ChatService {
    fn send(&self, conv_id: &str, sender: &str, content: &str) -> Message {
        let conv = &self.conversations[conv_id];
        conv.with_lock(|state| {
            let msg = self.factory.create(content, sender, state.next_seq());
            state.append(msg.clone());
            for p in &conv.participants { self.bus.publish(p, &msg); }     // Observer, outside heavy work
            msg
        })
    }
}
```
:::

### Patterns

- **Observer:** participants (or their connections) subscribe to a conversation.
- **Factory:** create message subtypes from a content descriptor.
- **Strategy (optional):** retention or delivery policies.

### Traps

A global lock on all chats; read receipts stored on the message instead of per recipient in groups; sending notifications while holding the lock; unbounded in-memory history without pagination.

### Extension demo

"Add polls": a `PollMessage` class plus a factory branch, no change to `Conversation`.

## Design a notification service: extensible channels, Strategy and Decorator
<!--
id: lld-notification-service
level: senior
tags: lld, notification service, strategy pattern, decorator pattern, channels, retry, templates
minutes: 40
-->

> [!PROMPT]
> Design a notification service that sends messages to users over email, SMS and push. Users have channel preferences, delivery can fail and need retries, and new channels will be added.
>
> **Requirements**
> - Send one notification over one or many channels based on preferences.
> - Retry with backoff; log every attempt.
> - Add a channel without changing existing code.

> [!TLDR]
> Define a `Channel` interface and one class per channel; `NotificationService` selects channels from user preferences and sends. Add cross-cutting behavior with Decorators (`RetryingChannel`, `LoggingChannel`, `RateLimitedChannel`) wrapped around any channel, so the sending classes stay small. Use templates (`Template.render(data)`) to separate content from delivery. Failures are part of the contract: return a result, do not let one failing channel stop the others. The design is judged on how cheaply a new channel or behavior is added.

### Core types

:::nodejs
```ts
interface Channel { send(to: Recipient, msg: RenderedMessage): Promise<SendResult> }

class RetryingChannel implements Channel {                // Decorator
  constructor(private inner: Channel, private attempts = 3) {}
  async send(to: Recipient, msg: RenderedMessage) {
    let last!: SendResult;
    for (let i = 0; i < this.attempts; i++) {
      last = await this.inner.send(to, msg);
      if (last.ok) return last;
      await sleep(2 ** i * 100);
    }
    return last;
  }
}
```
:::

:::java
```java
interface Channel { SendResult send(Recipient to, RenderedMessage msg); }

final class RetryingChannel implements Channel {                       // Decorator
    private final Channel inner;
    private final int attempts;
    private final Sleeper sleeper;

    RetryingChannel(Channel inner, int attempts, Sleeper sleeper) { this.inner = inner; this.attempts = attempts; this.sleeper = sleeper; }

    public SendResult send(Recipient to, RenderedMessage msg) {
        SendResult last = null;
        for (int i = 0; i < attempts; i++) {
            last = inner.send(to, msg);
            if (last.ok()) return last;
            sleeper.sleep((1L << i) * 100);                            // exponential backoff: 100, 200, 400 ms
        }
        return last;
    }
}
```
:::

:::go
```go
type Channel interface {
	Send(to Recipient, msg RenderedMessage) SendResult
}

type RetryingChannel struct { // Decorator
	inner    Channel
	attempts int
	sleep    func(ms int64)
}

func (c RetryingChannel) Send(to Recipient, msg RenderedMessage) SendResult {
	var last SendResult
	for i := 0; i < c.attempts; i++ {
		last = c.inner.Send(to, msg)
		if last.OK {
			return last
		}
		c.sleep(int64(1<<i) * 100) // exponential backoff: 100, 200, 400 ms
	}
	return last
}
```
:::

:::rust
```rust
trait Channel { fn send(&mut self, to: &Recipient, msg: &RenderedMessage) -> SendResult; }

struct RetryingChannel<C: Channel> {                                  // Decorator
    inner: C,
    attempts: u32,
    sleep: Box<dyn FnMut(u64)>,
}

impl<C: Channel> Channel for RetryingChannel<C> {
    fn send(&mut self, to: &Recipient, msg: &RenderedMessage) -> SendResult {
        let mut last = SendResult { ok: false, detail: String::new() };
        for i in 0..self.attempts {
            last = self.inner.send(to, msg);
            if last.ok { return last; }
            (self.sleep)((1u64 << i) * 100);                          // exponential backoff: 100, 200, 400 ms
        }
        last
    }
}
```
:::

### Service

- `notify(userId, templateId, data)`: load preferences, render once per channel, send in parallel, collect results.
- Preferences are per user and per notification category (marketing vs security).
- Mandatory messages (password reset) ignore marketing opt-outs.

### Reliability

- Idempotency key per notification so retries do not double send.
- Queue between the API and the senders so slow providers do not block callers.
- Dead-letter after exhausting retries.

### Traps

A `switch` on channel type in the service; retry logic copy-pasted into every channel; mixing template rendering with sending; sequential sends that let one slow provider delay the rest.

### Extension demo

"Add WhatsApp and a daily digest": `WhatsAppChannel` plus a `DigestingChannel` decorator.

## Design Splitwise: split strategies, balances and a transaction ledger
<!--
id: lld-splitwise
level: senior
tags: lld, splitwise, expense sharing, strategy pattern, ledger, balances, money
minutes: 45
-->

> [!PROMPT]
> Design an expense sharing app. Users add expenses paid by one person and split among others equally, by exact amounts or by percentage. The app shows who owes whom and supports settling up.
>
> **Requirements**
> - Equal, exact and percent splits; validate they add up.
> - Per-user and per-group balances.
> - Optionally simplify debts.

> [!TLDR]
> Model `User`, `Group`, `Expense` (payer, amount, splits) and keep money as integers in minor units. Use a Strategy for splitting (`EqualSplit`, `ExactSplit`, `PercentSplit`) that returns a list of `(user, share)` and validates the total. Do not mutate balances ad hoc: record each expense as immutable ledger entries and derive balances from them (or maintain a balance map updated atomically). Handle rounding explicitly, for example give the leftover cent to the first participants. Debt simplification is a bonus: net each user's balance and match debtors with creditors.

### Entities and splitting

:::nodejs
```ts
interface SplitStrategy { split(total: number, participants: Participant[]): Share[] }
class EqualSplit implements SplitStrategy {
  split(total: number, ps: Participant[]) {
    const base = Math.floor(total / ps.length);
    let extra = total - base * ps.length;                 // distribute leftover minor units
    return ps.map(p => ({ user: p.user, amount: base + (extra-- > 0 ? 1 : 0) }));
  }
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;

interface SplitStrategy { List<Share> split(long total, List<Participant> participants); }

final class EqualSplit implements SplitStrategy {
    public List<Share> split(long total, List<Participant> ps) {
        long base = total / ps.size();
        long extra = total - base * ps.size();                       // distribute leftover minor units
        List<Share> shares = new ArrayList<>();
        for (Participant p : ps) shares.add(new Share(p.user(), base + (extra-- > 0 ? 1 : 0)));
        return shares;
    }
}
```
:::

:::go
```go
type SplitStrategy interface {
	Split(total int64, participants []Participant) []Share
}

type EqualSplit struct{}

func (EqualSplit) Split(total int64, ps []Participant) []Share {
	base := total / int64(len(ps))
	extra := total - base*int64(len(ps)) // distribute leftover minor units
	shares := make([]Share, len(ps))
	for i, p := range ps {
		amount := base
		if extra > 0 {
			amount++
		}
		extra--
		shares[i] = Share{p.User, amount}
	}
	return shares
}
```
:::

:::rust
```rust
trait SplitStrategy { fn split(&self, total: u64, participants: &[Participant]) -> Vec<Share>; }

struct EqualSplit;

impl SplitStrategy for EqualSplit {
    fn split(&self, total: u64, ps: &[Participant]) -> Vec<Share> {
        let n = ps.len() as u64;
        let base = total / n;
        let mut extra = total - base * n;                             // distribute leftover minor units
        ps.iter().map(|p| {
            let amount = base + u64::from(extra > 0);
            extra = extra.saturating_sub(1);
            Share { user: p.user.clone(), amount }
        }).collect()
    }
}
```
:::

Exact and percent strategies reject input that does not sum to the total (or 100%).

### Balances

- Each expense yields: payer is owed `total`, and each participant owes `share`. Net per pair gives "A owes B 40".
- Keep a ledger (append-only) and compute balances on read, or maintain a map under a lock, whichever the interviewer prefers; mention both.

### Simplifying debts

Compute each user's net (paid minus owed), then repeatedly match the largest debtor with the largest creditor. The result has at most `n-1` payments, which is a good answer but not always the minimum: the true minimum comes from splitting the group into as many independent zero-sum subgroups as possible, which is a harder problem (see the minimum transactions question in Data Structures and Algorithms, and the Splitwise high-level design question).

### Traps

Floating-point money; splits that do not sum; payer included or excluded inconsistently; mutating history on edit instead of adding a correcting entry; concurrent expense updates racing on balances.

### Extension demo

"Add split by shares (2 parts to one, 1 to another)": a new strategy, nothing else changes.

## Design a meeting scheduler (Google Calendar): interval conflicts, room allocation and RSVP observers
<!--
id: lld-meeting-scheduler
level: senior
tags: lld, meeting scheduler, calendar, intervals, interval tree, observer pattern, rsvp
minutes: 45
-->

> [!PROMPT]
> Design a meeting scheduler. Users create meetings with attendees and a time slot, the system books a conference room, detects conflicts, and attendees can accept or decline.
>
> **Requirements**
> - Find a free room for a time interval; no double booking.
> - Check attendees' availability and suggest free slots.
> - Notify attendees of invites and RSVP changes.

> [!TLDR]
> Model `User`, `Room`, `Meeting` (interval, organizer, attendees, room) and a per-room and per-user `Calendar` that stores non-overlapping intervals. Conflict checks are interval overlap queries: use half-open ranges, a sorted structure and binary search, or an interval tree if volume demands. Booking must be atomic per room (lock or conditional insert). Use Observer to send invites and RSVP updates, and a Strategy for room selection (smallest fitting room, closest floor). Recurring meetings are best modeled as a rule that expands lazily, with exceptions.

### Overlap and storage

Two intervals `[s1, e1)` and `[s2, e2)` overlap iff `s1 < e2 && s2 < e1`. Keep each calendar's bookings sorted by start; to test a new interval, binary search for the neighbors and compare only those two. An interval tree gives `O(log n)` stabbing queries for heavier workloads.

### Booking flow

:::nodejs
```ts
schedule(req: MeetingRequest): Meeting {
  const room = this.roomPicker.pick(this.rooms, req.interval, req.attendeeCount);
  return room.calendar.withLock(() => {
    if (!room.calendar.isFree(req.interval)) throw new ConflictError();
    const m = new Meeting(req, room);
    room.calendar.add(m);
    req.attendees.forEach(a => a.calendar.add(m));       // tentative until RSVP
    this.events.publish(new InviteSent(m));
    return m;
  });
}
```
:::

:::java
```java
import java.util.List;

final class Scheduler {
    private final List<Room> rooms;
    private final RoomPicker roomPicker;
    private final Events events;

    Scheduler(List<Room> rooms, RoomPicker roomPicker, Events events) { this.rooms = rooms; this.roomPicker = roomPicker; this.events = events; }

    Meeting schedule(MeetingRequest req) {
        Room room = roomPicker.pick(rooms, req.interval(), req.attendees().size());
        return room.calendar().withLock(() -> {
            if (!room.calendar().isFree(req.interval())) throw new ConflictException();
            Meeting m = new Meeting(req, room);
            room.calendar().add(m);
            req.attendees().forEach(a -> a.calendar().add(m));       // tentative until RSVP
            events.publish(new InviteSent(m));
            return m;
        });
    }
}
```
:::

:::go
```go
type Scheduler struct {
	rooms      []*Room
	roomPicker RoomPicker
	events     Events
}

func (s *Scheduler) Schedule(req MeetingRequest) (*Meeting, error) {
	room, err := s.roomPicker.Pick(s.rooms, req.Interval, len(req.Attendees))
	if err != nil {
		return nil, err
	}
	var m *Meeting
	err = room.Calendar.WithLock(func() error {
		if !room.Calendar.IsFree(req.Interval) {
			return ErrConflict
		}
		m = &Meeting{req, room}
		room.Calendar.Add(m)
		for _, a := range req.Attendees {
			a.Calendar.Add(m) // tentative until RSVP
		}
		s.events.Publish(InviteSent{m})
		return nil
	})
	return m, err
}
```
:::

:::rust
```rust
struct Scheduler {
    rooms: Vec<Room>,
    room_picker: Box<dyn RoomPicker + Send + Sync>,
    events: Box<dyn Events + Send + Sync>,
}

impl Scheduler {
    fn schedule(&self, req: &MeetingRequest) -> Result<Meeting, SchedulerError> {
        let room = self.room_picker.pick(&self.rooms, req.interval, req.attendees.len()).ok_or(SchedulerError::NoRoom)?;
        room.calendar.with_lock(|| {
            if !room.calendar.is_free(req.interval) { return Err(SchedulerError::Conflict); }
            let m = Meeting { interval: req.interval, room: room.id.clone() };
            room.calendar.add(m.clone());
            for a in &req.attendees { a.calendar.add(m.clone()); }          // tentative until RSVP
            self.events.publish(InviteSent { meeting: m.clone() });
            Ok(m)
        })
    }
}
```
:::

### Patterns

- **Observer:** invite, update, cancel and RSVP events to attendees.
- **Strategy:** room picking, free-slot suggestions (earliest, fewest conflicts).

### Free slot suggestion

Merge all attendees' busy intervals, then take gaps at least as long as the meeting inside working hours.

### Traps

Closed intervals causing back-to-back meetings to "conflict"; time zones; locking several calendars in inconsistent order; storing recurring instances forever instead of a rule.

### Extension demo

"Add recurring weekly meetings": a `RecurrenceRule` that generates occurrences, reusing the same conflict check.

## Design an ATM: State pattern, cash dispensing and Chain of Responsibility
<!--
id: lld-atm
level: senior
tags: lld, atm, state pattern, chain of responsibility, cash dispenser, transactions
minutes: 45
-->

> [!PROMPT]
> Design an ATM that authenticates a card and PIN, lets the user check balance, withdraw and deposit, and dispenses cash in available denominations.
>
> **Requirements**
> - Valid sequence of operations only (no withdraw before PIN).
> - Dispense using available note denominations; handle insufficient cash.
> - Failed attempts lock the card.

> [!TLDR]
> The ATM is a state machine: IDLE, CARD_INSERTED, AUTHENTICATED, TRANSACTION and back, with each state a class that allows only its legal actions (State pattern), so illegal sequences are rejected by construction instead of `if` checks. Cash dispensing is a Chain of Responsibility over denominations (2000, 500, 100): each handler gives as many notes as it can and passes the remainder along. Keep the bank behind an interface (`BankService`) so the ATM never owns account logic, and make withdrawals atomic and idempotent with the bank.

### States

:::nodejs
```ts
interface AtmState {
  insertCard(atm: Atm, card: Card): void;
  enterPin(atm: Atm, pin: string): void;
  withdraw(atm: Atm, amount: number): void;
  eject(atm: Atm): void;
}
// IdleState.withdraw throws "insert card first"; AuthenticatedState.withdraw performs it.
```
:::

:::java
```java
interface AtmState {
    void insertCard(Atm atm, Card card);
    void enterPin(Atm atm, String pin);
    void withdraw(Atm atm, int amount);
    void eject(Atm atm);
}

final class IdleState implements AtmState {
    public void insertCard(Atm atm, Card card) { atm.setCard(card); atm.setState(new HasCardState()); }
    public void enterPin(Atm atm, String pin) { throw new IllegalStateException("insert card first"); }
    public void withdraw(Atm atm, int amount) { throw new IllegalStateException("insert card first"); }
    public void eject(Atm atm) {}
}

final class HasCardState implements AtmState {
    public void insertCard(Atm atm, Card card) { throw new IllegalStateException("card already inserted"); }
    public void enterPin(Atm atm, String pin) {
        if (!atm.bank().verifyPin(atm.card(), pin)) throw new IllegalArgumentException("wrong pin");
        atm.setState(new AuthenticatedState());
    }
    public void withdraw(Atm atm, int amount) { throw new IllegalStateException("enter pin first"); }
    public void eject(Atm atm) { atm.reset(); }
}

final class AuthenticatedState implements AtmState {
    public void insertCard(Atm atm, Card card) { throw new IllegalStateException("card already inserted"); }
    public void enterPin(Atm atm, String pin) {}
    public void withdraw(Atm atm, int amount) { atm.dispenseCash(amount); }       // performs it
    public void eject(Atm atm) { atm.reset(); }
}
```
:::

:::go
```go
import "errors"

type AtmState interface {
	InsertCard(a *Atm, c Card) error
	EnterPin(a *Atm, pin string) error
	Withdraw(a *Atm, amount int) error
	Eject(a *Atm)
}

type IdleState struct{}

func (IdleState) InsertCard(a *Atm, c Card) error { a.card, a.state = c, HasCardState{}; return nil }
func (IdleState) EnterPin(*Atm, string) error     { return errors.New("insert card first") }
func (IdleState) Withdraw(*Atm, int) error        { return errors.New("insert card first") }
func (IdleState) Eject(*Atm)                      {}

type HasCardState struct{}

func (HasCardState) InsertCard(*Atm, Card) error { return errors.New("card already inserted") }
func (HasCardState) EnterPin(a *Atm, pin string) error {
	if !a.bank.VerifyPin(a.card, pin) {
		return errors.New("wrong pin")
	}
	a.state = AuthenticatedState{}
	return nil
}
func (HasCardState) Withdraw(*Atm, int) error { return errors.New("enter pin first") }
func (HasCardState) Eject(a *Atm)             { a.Reset() }

type AuthenticatedState struct{}

func (AuthenticatedState) InsertCard(*Atm, Card) error { return errors.New("card already inserted") }
func (AuthenticatedState) EnterPin(*Atm, string) error { return nil }
func (AuthenticatedState) Withdraw(a *Atm, amount int) error {
	return a.DispenseCash(amount) // performs it
}
func (AuthenticatedState) Eject(a *Atm) { a.Reset() }
```
:::

:::rust
```rust
use std::rc::Rc;

trait AtmState {
    fn insert_card(&self, atm: &mut Atm, card: Card) -> Result<(), String>;
    fn enter_pin(&self, atm: &mut Atm, pin: &str) -> Result<(), String>;
    fn withdraw(&self, atm: &mut Atm, amount: u32) -> Result<(), String>;
    fn eject(&self, atm: &mut Atm);
}

struct IdleState;
impl AtmState for IdleState {
    fn insert_card(&self, atm: &mut Atm, card: Card) -> Result<(), String> { atm.card = Some(card); atm.state = Some(Rc::new(HasCardState)); Ok(()) }
    fn enter_pin(&self, _: &mut Atm, _: &str) -> Result<(), String> { Err("insert card first".into()) }
    fn withdraw(&self, _: &mut Atm, _: u32) -> Result<(), String> { Err("insert card first".into()) }
    fn eject(&self, _: &mut Atm) {}
}

struct HasCardState;
impl AtmState for HasCardState {
    fn insert_card(&self, _: &mut Atm, _: Card) -> Result<(), String> { Err("card already inserted".into()) }
    fn enter_pin(&self, atm: &mut Atm, pin: &str) -> Result<(), String> {
        if !atm.bank.verify_pin(pin) { return Err("wrong pin".into()); }
        atm.state = Some(Rc::new(AuthenticatedState));
        Ok(())
    }
    fn withdraw(&self, _: &mut Atm, _: u32) -> Result<(), String> { Err("enter pin first".into()) }
    fn eject(&self, atm: &mut Atm) { atm.reset(); }
}

struct AuthenticatedState;
impl AtmState for AuthenticatedState {
    fn insert_card(&self, _: &mut Atm, _: Card) -> Result<(), String> { Err("card already inserted".into()) }
    fn enter_pin(&self, _: &mut Atm, _: &str) -> Result<(), String> { Ok(()) }
    fn withdraw(&self, atm: &mut Atm, amount: u32) -> Result<(), String> { atm.dispense_cash(amount) }   // performs it
    fn eject(&self, atm: &mut Atm) { atm.reset(); }
}
```
:::

Transitions happen inside the state objects (`atm.setState(new AuthenticatedState())`).

### Dispensing chain

:::nodejs
```ts
abstract class NoteHandler {
  constructor(protected next?: NoteHandler, protected value = 0, protected count = 0) {}
  dispense(amount: number, out: Map<number, number>) {
    const n = Math.min(Math.floor(amount / this.value), this.count);
    if (n > 0) { out.set(this.value, n); this.count -= n; }
    this.next?.dispense(amount - n * this.value, out);
  }
}
```
:::

:::java
```java
import java.util.Map;

class NoteHandler {
    protected final NoteHandler next;
    protected final int value;
    protected int count;

    NoteHandler(NoteHandler next, int value, int count) { this.next = next; this.value = value; this.count = count; }

    void dispense(int amount, Map<Integer, Integer> out) {
        int n = Math.min(amount / value, count);
        if (n > 0) { out.put(value, n); count -= n; }
        if (next != null) next.dispense(amount - n * value, out);
    }
}
```
:::

:::go
```go
type NoteHandler struct {
	next  *NoteHandler
	value int
	count int
}

func (h *NoteHandler) Dispense(amount int, out map[int]int) {
	n := min(amount/h.value, h.count)
	if n > 0 {
		out[h.value] = n
		h.count -= n
	}
	if h.next != nil {
		h.next.Dispense(amount-n*h.value, out)
	}
}
```
:::

:::rust
```rust
use std::collections::BTreeMap;

struct NoteHandler { next: Option<Box<NoteHandler>>, value: u32, count: u32 }

impl NoteHandler {
    fn dispense(&mut self, amount: u32, out: &mut BTreeMap<u32, u32>) {
        let n = (amount / self.value).min(self.count);
        if n > 0 { out.insert(self.value, n); self.count -= n; }
        if let Some(next) = self.next.as_mut() { next.dispense(amount - n * self.value, out); }
    }
}
```
:::

Check the remainder at the end; if it is not zero, roll back the counts and reject. Greedy works for standard denominations, but say that arbitrary denominations may need dynamic programming.

### Transactions and safety

- Debit the account via the bank first, then dispense; if dispensing fails, reverse the debit.
- Daily limits and PIN attempts live in the bank or a policy object.
- Never log PINs or full card numbers.

### Traps

Giant `if (state == ...)` blocks; mutating cash counts before knowing the withdrawal can complete; no timeout returning to IDLE.

### Extension demo

"Add cardless withdrawal with OTP": a new state and an `Authenticator` strategy.

## Design a vending machine: State pattern, inventory and pluggable payments
<!--
id: lld-vending-machine
level: senior
tags: lld, vending machine, state pattern, inventory, payment adapter, change calculation
minutes: 40
-->

> [!PROMPT]
> Design a vending machine that sells items from slots. Users insert money, select a product, receive the item and change, or cancel for a refund.
>
> **Requirements**
> - Track inventory per slot; reject sold-out items.
> - Accept coins, notes and later cards or UPI.
> - Return correct change or refuse the sale if change cannot be made.

> [!TLDR]
> Use the State pattern for the flow (IDLE, HAS_MONEY, DISPENSING, OUT_OF_SERVICE), where each state defines which actions are valid. Keep `Inventory` (slot to product and quantity) separate from the machine, and treat payments as an interface with adapters (`CashPayment`, `CardPayment`, `UpiPayment`) so adding a method does not change the machine. Change-making is a greedy or DP selection over available coins that must be verified before dispensing. Make the dispense step all-or-nothing, with refund on failure.

### Entities

`VendingMachine`, `Inventory`, `Slot (code, product, quantity)`, `Product (name, price)`, `CoinStock`, `PaymentMethod`.

### Flow and states

- IDLE: `insertMoney` moves to HAS_MONEY.
- HAS_MONEY: `select(code)` validates stock and funds; `cancel` refunds.
- DISPENSING: decrement stock, release item, return change, go to IDLE.
- Any hardware fault goes to OUT_OF_SERVICE with refund.

### Change making

:::nodejs
```ts
makeChange(amount: number, stock: Map<number, number>): Map<number, number> | null
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

final class ChangeMaker {
    // returns denomination -> count, or null when the exact amount can't be made from the stock
    static Map<Integer, Integer> makeChange(int amount, Map<Integer, Integer> stock) {
        List<Integer> denoms = new ArrayList<>(stock.keySet());
        denoms.sort(java.util.Comparator.reverseOrder());
        Map<Integer, Integer> out = new TreeMap<>(java.util.Comparator.reverseOrder());
        return pick(amount, denoms, 0, stock, out) ? out : null;
    }

    // largest coins first, but backtrack: greedy alone fails for 6 from {5, 2, 2, 2}
    private static boolean pick(int left, List<Integer> denoms, int i, Map<Integer, Integer> stock, Map<Integer, Integer> out) {
        if (left == 0) return true;
        if (i == denoms.size()) return false;
        int d = denoms.get(i);
        for (int n = Math.min(stock.get(d), left / d); n >= 0; n--) {
            if (n > 0) out.put(d, n);
            if (pick(left - n * d, denoms, i + 1, stock, out)) return true;
            out.remove(d);
        }
        return false;
    }
}
```
:::

:::go
```go
import "slices"

// MakeChange returns denomination -> count, or ok=false when the exact amount can't be made from the stock.
func MakeChange(amount int, stock map[int]int) (out map[int]int, ok bool) {
	denoms := make([]int, 0, len(stock))
	for d := range stock {
		denoms = append(denoms, d)
	}
	slices.SortFunc(denoms, func(a, b int) int { return b - a })
	out = map[int]int{}
	if pick(amount, denoms, stock, out) {
		return out, true
	}
	return nil, false
}

// largest coins first, but backtrack: greedy alone fails for 6 from {5, 2, 2, 2}
func pick(left int, denoms []int, stock, out map[int]int) bool {
	if left == 0 {
		return true
	}
	if len(denoms) == 0 {
		return false
	}
	d := denoms[0]
	for n := min(stock[d], left/d); n >= 0; n-- {
		if n > 0 {
			out[d] = n
		}
		if pick(left-n*d, denoms[1:], stock, out) {
			return true
		}
		delete(out, d)
	}
	return false
}
```
:::

:::rust
```rust
use std::collections::BTreeMap;

/// denomination -> count, or None when the exact amount can't be made from the stock
fn make_change(amount: u32, stock: &BTreeMap<u32, u32>) -> Option<BTreeMap<u32, u32>> {
    let denoms: Vec<u32> = stock.keys().rev().copied().collect();     // largest first
    let mut out = BTreeMap::new();
    pick(amount, &denoms, stock, &mut out).then_some(out)
}

// largest coins first, but backtrack: greedy alone fails for 6 from {5, 2, 2, 2}
fn pick(left: u32, denoms: &[u32], stock: &BTreeMap<u32, u32>, out: &mut BTreeMap<u32, u32>) -> bool {
    if left == 0 { return true; }
    let Some((&d, rest)) = denoms.split_first() else { return false };
    for n in (0..=stock[&d].min(left / d)).rev() {
        if n > 0 { out.insert(d, n); }
        if pick(left - n * d, rest, stock, out) { return true; }
        out.remove(&d);
    }
    false
}
```
:::

Try the largest denominations first, respecting stock; if the remainder is not zero return `null` and refuse the sale before taking the product (or ask for exact change). Mention that greedy is correct for canonical coin systems.

### Payment adapters

`PaymentMethod.charge(amount): Promise<Result>` for cards and UPI; cash accumulates a balance. The machine depends only on the interface.

### Traps

Decrementing inventory before payment is confirmed; mixing cash handling with product logic; no handling of simultaneous select and cancel; forgetting restock and refill operations (an admin interface).

### Extension demo

"Add discounts and combo offers": a `PricingStrategy` applied at selection time.

## Design a ride booking service (Uber or Ola): driver matching, pricing and trip state
<!--
id: lld-ride-booking
level: lead
tags: lld, uber, ola, ride booking, geospatial matching, strategy pattern, observer, dynamic pricing
minutes: 55
-->

> [!PROMPT]
> Design the core of a ride-hailing service. Riders request a trip, nearby drivers are matched, the trip progresses through its lifecycle, and the fare is computed, possibly with surge pricing.
>
> **Requirements**
> - Match a rider to a suitable nearby available driver.
> - Trip states from requested to completed or cancelled.
> - Pluggable pricing and matching rules.

> [!TLDR]
> Model `Rider`, `Driver` (location, status), `Trip` (state machine: REQUESTED, ACCEPTED, STARTED, COMPLETED, CANCELLED), `Location` and `Vehicle`. Use a Strategy for matching (nearest driver, highest rated, least idle) backed by a spatial index (grid cells or geohash) so you do not scan all drivers, and a Strategy for pricing (base plus distance plus time times a surge multiplier). Use Observer to push status updates to rider and driver. The key correctness issue is assigning a driver to only one trip: claim the driver atomically, with a timeout and re-match if they decline.

### Entities and trip lifecycle

`Trip` owns its state and enforces legal transitions (State pattern). The `TripService` orchestrates; entities keep their own invariants.

### Matching

:::nodejs
```ts
interface MatchingStrategy { pick(rider: Rider, candidates: Driver[]): Driver | null }
class NearestDriver implements MatchingStrategy { /* min distance */ }
```
:::

:::java
```java
import java.util.List;

interface MatchingStrategy { Driver pick(Rider rider, List<Driver> candidates); }       // null when nobody is available

final class NearestDriver implements MatchingStrategy {                                 // min distance
    public Driver pick(Rider rider, List<Driver> candidates) {
        Driver best = null;
        double bestDist = Double.MAX_VALUE;
        for (Driver d : candidates) {
            double dist = Math.hypot(d.x() - rider.x(), d.y() - rider.y());
            if (dist < bestDist) { best = d; bestDist = dist; }                         // ties keep the earlier driver
        }
        return best;
    }
}
```
:::

:::go
```go
import "math"

type MatchingStrategy interface {
	Pick(rider Rider, candidates []Driver) *Driver // nil when nobody is available
}

type NearestDriver struct{} // min distance

func (NearestDriver) Pick(rider Rider, candidates []Driver) *Driver {
	var best *Driver
	bestDist := math.MaxFloat64
	for i := range candidates {
		d := candidates[i]
		if dist := math.Hypot(d.X-rider.X, d.Y-rider.Y); dist < bestDist {
			best, bestDist = &candidates[i], dist // ties keep the earlier driver
		}
	}
	return best
}
```
:::

:::rust
```rust
trait MatchingStrategy { fn pick<'a>(&self, rider: &Rider, candidates: &'a [Driver]) -> Option<&'a Driver>; }

struct NearestDriver;                                                 // min distance

impl MatchingStrategy for NearestDriver {
    fn pick<'a>(&self, rider: &Rider, candidates: &'a [Driver]) -> Option<&'a Driver> {
        let mut best: Option<(&Driver, f64)> = None;
        for d in candidates {
            let dist = (d.x - rider.x).hypot(d.y - rider.y);
            if best.is_none_or(|(_, b)| dist < b) { best = Some((d, dist)); }   // ties keep the earlier driver
        }
        best.map(|(d, _)| d)
    }
}
```
:::

- Candidates come from a spatial index: find drivers in the rider's cell and neighbors, filter by `AVAILABLE` and vehicle type.
- Offer to the best candidate with a timeout; if declined or timed out, offer to the next.
- Claim with compare-and-set on `driver.status` from AVAILABLE to OFFERED, so two riders never get the same driver.

### Pricing

`FareStrategy.fare(distance, duration, surge)`; surge from demand and supply per cell, injected as a `SurgeProvider`. Keep money in minor units, and snapshot the quoted fare on the trip.

### Observers

Trip events (accepted, arrived, started, completed) published to rider and driver apps and to billing.

### Traps

Scanning every driver per request; matching one driver to two riders; computing the fare from live surge at completion instead of the quoted value; modeling cancellation fees without state awareness.

### Extension demo

"Add ride pooling or scheduled rides": a new matching strategy and trip type, existing trip states reused.

## Design an e-commerce platform (Amazon): cart, checkout, payment gateways and order lifecycle
<!--
id: lld-ecommerce-platform
level: lead
tags: lld, e-commerce, amazon, cart, payment gateway, strategy pattern, inventory, order state
minutes: 55
-->

> [!PROMPT]
> Design the low-level model of an online store. Users browse products, manage a cart, check out with a chosen payment method and track the order. Inventory must stay correct under concurrent purchases.
>
> **Requirements**
> - Cart add, update and remove; price and stock validation at checkout.
> - Multiple payment methods and gateways.
> - Orders move through a lifecycle; coupons and offers may apply.

> [!TLDR]
> Model `Product`, `Cart` (line items), `Order` (immutable snapshot of items and prices), `Payment`, `Inventory` and `User`. Checkout is a workflow: validate cart, reserve stock atomically, price with discounts, charge via a `PaymentGateway` (Adapter per provider, Strategy to choose), then confirm or compensate. Treat the order as a state machine (CREATED, PAID, SHIPPED, DELIVERED, CANCELLED, REFUNDED). Reserve inventory with a conditional decrement so two buyers cannot take the last unit, and make payment and order creation idempotent. Pricing rules (coupons, tiered discounts) are Strategies or composable rules.

### Entities

- `Cart` belongs to a user; line items hold product id and quantity, not a price (price is read at checkout).
- `Order` copies price and product details at purchase time so later catalog changes do not rewrite history.
- `Inventory.reserve(sku, qty)` and `release`.

### Checkout workflow

:::nodejs
```ts
async checkout(userId: string, method: PaymentMethodId): Promise<Order> {
  const cart = this.carts.get(userId);
  const reservation = this.inventory.reserveAll(cart.items);        // atomic, all or nothing
  try {
    const total = this.pricing.price(cart, this.coupons.for(userId));
    const pay = await this.gateways.for(method).charge(userId, total, idempotencyKey);
    return this.orders.create(cart, total, pay);
  } catch (e) {
    this.inventory.release(reservation);                             // compensate
    throw e;
  }
}
```
:::

:::java
```java
import java.util.Map;

final class CheckoutService {
    private final Map<String, Cart> carts;
    private final Inventory inventory;
    private final Pricing pricing;
    private final Coupons coupons;
    private final Gateways gateways;
    private final Orders orders;

    CheckoutService(Map<String, Cart> carts, Inventory inventory, Pricing pricing, Coupons coupons, Gateways gateways, Orders orders) {
        this.carts = carts; this.inventory = inventory; this.pricing = pricing; this.coupons = coupons; this.gateways = gateways; this.orders = orders;
    }

    Order checkout(String userId, String method) {
        Cart cart = carts.get(userId);
        Reservation reservation = inventory.reserveAll(cart.items());       // atomic, all or nothing
        try {
            long total = pricing.price(cart, coupons.forUser(userId));
            Payment pay = gateways.forMethod(method).charge(userId, total, cart.id());   // the cart id is the idempotency key
            return orders.create(cart, total, pay);
        } catch (RuntimeException e) {
            inventory.release(reservation);                                  // compensate
            throw e;
        }
    }
}
```
:::

:::go
```go
type CheckoutService struct {
	carts     map[string]Cart
	inventory *Inventory
	pricing   Pricing
	coupons   Coupons
	gateways  Gateways
	orders    *Orders
}

func (s *CheckoutService) Checkout(userID, method string) (order Order, err error) {
	cart := s.carts[userID]
	reservation, err := s.inventory.ReserveAll(cart.Items) // atomic, all or nothing
	if err != nil {
		return Order{}, err
	}
	defer func() {
		if err != nil {
			s.inventory.Release(reservation) // compensate
		}
	}()
	total := s.pricing.Price(cart, s.coupons.For(userID))
	pay, err := s.gateways.For(method).Charge(userID, total, cart.ID) // the cart id is the idempotency key
	if err != nil {
		return Order{}, err
	}
	return s.orders.Create(cart, total, pay), nil
}
```
:::

:::rust
```rust
use std::collections::HashMap;

struct CheckoutService {
    carts: HashMap<String, Cart>,
    inventory: Inventory,
    pricing: Box<dyn Pricing>,
    coupons: Box<dyn Coupons>,
    gateway: Gateway,
}

impl CheckoutService {
    fn checkout(&self, user_id: &str, _method: &str) -> Result<Order, CheckoutError> {
        let cart = &self.carts[user_id];
        let reservation = self.inventory.reserve_all(&cart.items)?;          // atomic, all or nothing
        let paid = (|| {
            let total = self.pricing.price(cart, self.coupons.for_user(user_id));
            let pay = self.gateway.charge(user_id, total, &cart.id)?;         // the cart id is the idempotency key
            Ok(Order { cart_id: cart.id.clone(), total, payment: pay })
        })();
        if paid.is_err() { self.inventory.release(reservation); }            // compensate
        paid
    }
}
```
:::

### Patterns

- **Adapter and Strategy:** each gateway behind `PaymentGateway`; the method picks the implementation.
- **State:** order lifecycle with valid transitions and side effects (refund on cancel after payment).
- **Strategy or rules list:** discounts and coupons applied in a defined order.
- **Observer:** order events to email, warehouse and analytics.

### Concurrency and consistency

Use a conditional decrement (`stock >= qty`) or per-SKU lock; reservations expire so abandoned carts free stock; never hold locks during the payment call; make the charge idempotent with a key.

### Traps

Reading prices from the live product at display time of an old order; double charging on retry; oversell; stuffing everything into one `Store` class.

### Extension demo

"Add wallet payments and buy-one-get-one": a new gateway adapter and a pricing rule, no change to checkout.

## Design a logging library: levels, appenders, formatters and thread-safe delivery
<!--
id: lld-logger-library
level: junior
tags: lld, logger, observer, strategy, chain of responsibility, singleton, appenders, fundamentals
minutes: 30
-->

> [!PROMPT]
> Design a logging library. Applications log messages at levels (DEBUG, INFO, WARN, ERROR) that are filtered by a minimum level and sent to one or more destinations (console, file). Formatting must be configurable.
>
> **Requirements**
> - Add new destinations without changing the logger.
> - Safe when many threads or tasks log at once.
> - Easy to test.

> [!TLDR]
> Model `LogLevel` (ordered), `LogRecord` (level, message, time, context), a `Logger` that filters by level and fans out to `Appender`s, an `Appender` interface (`ConsoleAppender`, `FileAppender`) each with a `Formatter` (Strategy for output format), and a `LoggerFactory` or registry keyed by name. The fan-out is Observer-like; level filtering can be a Chain of Responsibility if you need per-appender thresholds. Make appenders thread-safe (a lock or a single-writer queue), keep the clock and sink injectable for tests, and avoid a global mutable Singleton: expose a default instance but allow injection.

### Core types

:::nodejs
```ts
enum Level { DEBUG, INFO, WARN, ERROR }
interface Formatter { format(r: LogRecord): string }
interface Appender { append(r: LogRecord): void }

class Logger {
  constructor(private level: Level, private appenders: Appender[], private clock: () => number = Date.now) {}
  log(level: Level, message: string, context?: object) {
    if (level < this.level) return;
    const record = { level, message, context, time: this.clock() };
    for (const a of this.appenders) a.append(record);
  }
  info(m: string, c?: object) { this.log(Level.INFO, m, c); }
}

class ConsoleAppender implements Appender {
  constructor(private f: Formatter) {}
  append(r: LogRecord) { console.log(this.f.format(r)); }
}
```
:::

:::java
```java
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;

enum Level { DEBUG, INFO, WARN, ERROR }

record LogRecord(Level level, String message, Map<String, Object> context, long time) {}

interface Formatter { String format(LogRecord r); }
interface Appender { void append(LogRecord r); }

final class Logger {
    private final Level level;
    private final List<Appender> appenders;
    private final LongSupplier clock;

    Logger(Level level, List<Appender> appenders, LongSupplier clock) { this.level = level; this.appenders = appenders; this.clock = clock; }
    Logger(Level level, List<Appender> appenders) { this(level, appenders, System::currentTimeMillis); }

    void log(Level level, String message, Map<String, Object> context) {
        if (level.compareTo(this.level) < 0) return;
        LogRecord record = new LogRecord(level, message, context, clock.getAsLong());
        for (Appender a : appenders) a.append(record);
    }

    void info(String m, Map<String, Object> c) { log(Level.INFO, m, c); }
}

final class ConsoleAppender implements Appender {
    private final Formatter f;
    ConsoleAppender(Formatter f) { this.f = f; }
    public void append(LogRecord r) { System.out.println(f.format(r)); }
}
```
:::

:::go
```go
import (
	"fmt"
	"time"
)

type Level int

const (
	DEBUG Level = iota
	INFO
	WARN
	ERROR
)

type LogRecord struct {
	Level   Level
	Message string
	Context map[string]any
	Time    int64
}

type Formatter interface{ Format(r LogRecord) string }
type Appender interface{ Append(r LogRecord) }

type Logger struct {
	level     Level
	appenders []Appender
	clock     func() int64
}

func NewLogger(level Level, appenders []Appender, clock func() int64) *Logger {
	if clock == nil {
		clock = func() int64 { return time.Now().UnixMilli() }
	}
	return &Logger{level, appenders, clock}
}

func (l *Logger) Log(level Level, message string, context map[string]any) {
	if level < l.level {
		return
	}
	record := LogRecord{level, message, context, l.clock()}
	for _, a := range l.appenders {
		a.Append(record)
	}
}

func (l *Logger) Info(m string, c map[string]any) { l.Log(INFO, m, c) }

type ConsoleAppender struct{ F Formatter }

func (a ConsoleAppender) Append(r LogRecord) { fmt.Println(a.F.Format(r)) }
```
:::

:::rust
```rust
use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, PartialEq, PartialOrd, Debug)]
enum Level { Debug, Info, Warn, Error }

struct LogRecord { level: Level, message: String, context: Option<BTreeMap<String, String>>, time: u128 }

trait Formatter { fn format(&self, r: &LogRecord) -> String; }
trait Appender { fn append(&self, r: &LogRecord); }

struct Logger { level: Level, appenders: Vec<Box<dyn Appender>>, clock: Box<dyn Fn() -> u128> }

impl Logger {
    fn new(level: Level, appenders: Vec<Box<dyn Appender>>) -> Self {
        let clock = || SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis();
        Self { level, appenders, clock: Box::new(clock) }
    }

    fn log(&self, level: Level, message: &str, context: Option<BTreeMap<String, String>>) {
        if level < self.level { return; }
        let record = LogRecord { level, message: message.into(), context, time: (self.clock)() };
        for a in &self.appenders { a.append(&record); }
    }

    fn info(&self, m: &str, c: Option<BTreeMap<String, String>>) { self.log(Level::Info, m, c); }
}

struct ConsoleAppender { f: Box<dyn Formatter> }

impl Appender for ConsoleAppender {
    fn append(&self, r: &LogRecord) { println!("{}", self.f.format(r)); }
}
```
:::

### Design notes

- **Extensibility:** a `JsonFormatter` or `HttpAppender` is a new class, not a logger edit.
- **Per-appender level:** wrap with `FilteringAppender(level, inner)` (Decorator).
- **Performance:** async appenders with a bounded queue; drop or block policy when full; flush on shutdown.
- **Concurrency:** file appenders serialize writes (lock or a single consumer thread).

### Traps

Formatting strings even when the level is disabled (check the level first or accept a lazy message function); a global singleton that makes tests share state; swallowing appender errors without a fallback.

## Design a rate limiter: fixed window, sliding window, token bucket and a pluggable strategy
<!--
id: lld-rate-limiter
level: senior
tags: lld, rate limiter, token bucket, sliding window, strategy pattern, concurrency, clock
minutes: 40
-->

> [!PROMPT]
> Design an in-process rate limiter class `allow(key)` that limits each user or API key to N requests per time window, with different algorithms available and safe under concurrency.
>
> **Requirements**
> - Per-key limits; configurable rule per route or plan.
> - Support token bucket and sliding window algorithms.
> - Deterministic tests.

> [!TLDR]
> Define a `RateLimiter` interface with `allow(key): Decision` and implement algorithms as strategies: a fixed window counter (simple, but allows bursts at window edges), a sliding window log or counter (accurate, more memory), and a token bucket (allows controlled bursts, refilling at a constant rate). Store per-key state in a map with expiry, make the check-and-update atomic per key (lock per key or atomic operations), inject the clock for tests, and return remaining quota and retry-after for clients. For multiple servers move state to a shared store such as Redis with atomic scripts.

### Token bucket implementation

:::nodejs
```ts
class TokenBucket implements RateLimiter {
  private buckets = new Map<string, { tokens: number; last: number }>();
  constructor(private capacity: number, private refillPerSec: number, private now: () => number = Date.now) {}

  allow(key: string) {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, last: t };
    b.tokens = Math.min(this.capacity, b.tokens + ((t - b.last) / 1000) * this.refillPerSec);
    b.last = t;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.set(key, b);
    return { allowed: ok, retryAfterMs: ok ? 0 : Math.ceil(((1 - b.tokens) / this.refillPerSec) * 1000) };
  }
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;
import java.util.function.LongSupplier;

record Decision(boolean allowed, long retryAfterMs) {}

interface RateLimiter { Decision allow(String key); }

final class TokenBucket implements RateLimiter {
    private static final class Bucket { double tokens; long last; Bucket(double tokens, long last) { this.tokens = tokens; this.last = last; } }

    private final Map<String, Bucket> buckets = new HashMap<>();
    private final double capacity, refillPerSec;
    private final LongSupplier now;

    TokenBucket(double capacity, double refillPerSec, LongSupplier now) { this.capacity = capacity; this.refillPerSec = refillPerSec; this.now = now; }
    TokenBucket(double capacity, double refillPerSec) { this(capacity, refillPerSec, System::currentTimeMillis); }

    public synchronized Decision allow(String key) {
        long t = now.getAsLong();
        Bucket b = buckets.computeIfAbsent(key, k -> new Bucket(capacity, t));
        b.tokens = Math.min(capacity, b.tokens + ((t - b.last) / 1000.0) * refillPerSec);
        b.last = t;
        boolean ok = b.tokens >= 1;
        if (ok) b.tokens -= 1;
        return new Decision(ok, ok ? 0 : (long) Math.ceil(((1 - b.tokens) / refillPerSec) * 1000));
    }
}
```
:::

:::go
```go
import (
	"math"
	"sync"
	"time"
)

type Decision struct {
	Allowed      bool
	RetryAfterMs int64
}

type RateLimiter interface{ Allow(key string) Decision }

type bucket struct {
	tokens float64
	last   int64
}

type TokenBucket struct {
	mu           sync.Mutex
	buckets      map[string]*bucket
	capacity     float64
	refillPerSec float64
	now          func() int64
}

func NewTokenBucket(capacity, refillPerSec float64, now func() int64) *TokenBucket {
	if now == nil {
		now = func() int64 { return time.Now().UnixMilli() }
	}
	return &TokenBucket{buckets: map[string]*bucket{}, capacity: capacity, refillPerSec: refillPerSec, now: now}
}

func (tb *TokenBucket) Allow(key string) Decision {
	tb.mu.Lock()
	defer tb.mu.Unlock()
	t := tb.now()
	b, ok := tb.buckets[key]
	if !ok {
		b = &bucket{tb.capacity, t}
		tb.buckets[key] = b
	}
	b.tokens = math.Min(tb.capacity, b.tokens+float64(t-b.last)/1000*tb.refillPerSec)
	b.last = t
	allowed := b.tokens >= 1
	if allowed {
		b.tokens--
		return Decision{true, 0}
	}
	return Decision{false, int64(math.Ceil((1 - b.tokens) / tb.refillPerSec * 1000))}
}
```
:::

:::rust
```rust
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, PartialEq)]
struct Decision { allowed: bool, retry_after_ms: u64 }

trait RateLimiter { fn allow(&self, key: &str) -> Decision; }

struct Bucket { tokens: f64, last: u64 }

struct TokenBucket {
    buckets: Mutex<HashMap<String, Bucket>>,
    capacity: f64,
    refill_per_sec: f64,
    now: Box<dyn Fn() -> u64 + Send + Sync>,
}

impl TokenBucket {
    fn new(capacity: f64, refill_per_sec: f64) -> Self {
        let now = || SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
        Self { buckets: Mutex::default(), capacity, refill_per_sec, now: Box::new(now) }
    }
}

impl RateLimiter for TokenBucket {
    fn allow(&self, key: &str) -> Decision {
        let t = (self.now)();
        let mut buckets = self.buckets.lock().unwrap();
        let b = buckets.entry(key.to_string()).or_insert(Bucket { tokens: self.capacity, last: t });
        b.tokens = self.capacity.min(b.tokens + ((t - b.last) as f64 / 1000.0) * self.refill_per_sec);
        b.last = t;
        let ok = b.tokens >= 1.0;
        if ok { b.tokens -= 1.0; }
        Decision { allowed: ok, retry_after_ms: if ok { 0 } else { (((1.0 - b.tokens) / self.refill_per_sec) * 1000.0).ceil() as u64 } }
    }
}
```
:::

### Comparing algorithms

| Algorithm | Pros | Cons |
| --- | --- | --- |
| Fixed window | Simplest, cheap | Burst of 2N across a boundary |
| Sliding window log | Exact | Memory per request |
| Sliding window counter | Good approximation, small | Slightly approximate |
| Token bucket | Allows bursts, smooth refill | Needs tuning of capacity and rate |

### Concurrency and scale

- Update state under a per-key lock (or compare-and-set); read-modify-write races let extra requests through.
- Evict idle keys (TTL or periodic sweep) to bound memory.
- Distributed: Redis `INCR` with expiry, or a Lua script for token bucket so the check and update are atomic.

### Traps

Using wall-clock time that can jump backwards (prefer a monotonic clock); not returning `Retry-After`; keys that include unbounded user input.

## Design an elevator system: request scheduling, state machine and extensible dispatch strategies
<!--
id: lld-elevator-system
level: lead
tags: lld, elevator, state machine, scheduling, strategy pattern, observer, concurrency
minutes: 50
-->

> [!PROMPT]
> Design an elevator control system for a building with multiple elevators. Passengers press up or down buttons on floors and destination buttons inside the cab. The system decides which elevator serves which request.
>
> **Requirements**
> - Multiple elevators; each moves up, down or idle with doors opening and closing.
> - Dispatch strategy should be swappable (nearest car, least loaded).
> - Handle overload and out-of-service cars.

> [!TLDR]
> Model `Elevator` (current floor, direction, state, a sorted set of stops), `Request` (floor, direction), `ElevatorController` (receives requests and assigns them) and `Floor` panels. Each elevator is a state machine (IDLE, MOVING_UP, MOVING_DOWN, DOORS_OPEN, OUT_OF_SERVICE). A `DispatchStrategy` decides assignment (nearest car moving the right way, else the closest idle, else least loaded). Each elevator serves stops in its direction before reversing (the SCAN or "elevator algorithm"). Requests and ticks are processed through a single-threaded scheduler per elevator or guarded by locks to avoid races, and observers update displays.

### Core structure

:::nodejs
```ts
interface DispatchStrategy { pick(elevators: Elevator[], req: Request): Elevator }

class Elevator {
  state: 'IDLE' | 'UP' | 'DOWN' | 'DOORS_OPEN' | 'OUT_OF_SERVICE' = 'IDLE';
  private stops = new Set<number>();
  constructor(public id: number, public floor = 0) {}
  addStop(f: number) { this.stops.add(f); }
  step() { /* move one floor toward the next stop in the current direction; open doors on arrival */ }
}

class Controller {
  constructor(private elevators: Elevator[], private strategy: DispatchStrategy) {}
  request(r: Request) { this.strategy.pick(this.elevators.filter(e => e.state !== 'OUT_OF_SERVICE'), r).addStop(r.floor); }
}
```
:::

:::java
```java
import java.util.List;
import java.util.TreeSet;

enum State { IDLE, UP, DOWN, DOORS_OPEN, OUT_OF_SERVICE }

record Request(int floor) {}

interface DispatchStrategy { Elevator pick(List<Elevator> elevators, Request req); }

final class Elevator {
    final int id;
    int floor;
    State state = State.IDLE;
    private final TreeSet<Integer> stops = new TreeSet<>();

    Elevator(int id, int floor) { this.id = id; this.floor = floor; }

    void addStop(int f) { stops.add(f); }

    // move one floor toward the next stop in the current direction; open doors on arrival
    void step() {
        if (state == State.OUT_OF_SERVICE) return;
        if (state == State.DOORS_OPEN) { state = State.IDLE; return; }          // closing the doors takes a tick
        if (stops.isEmpty()) return;
        if (stops.remove(floor)) { state = State.DOORS_OPEN; return; }          // asked for the floor we are on
        boolean above = stops.higher(floor) != null, below = stops.lower(floor) != null;
        boolean up;
        if (state == State.UP && above) up = true;                              // keep going while there is work ahead
        else if (state == State.DOWN && below) up = false;
        else if (above && below) up = stops.higher(floor) - floor <= floor - stops.lower(floor);
        else up = above;
        floor += up ? 1 : -1;
        state = up ? State.UP : State.DOWN;
        if (stops.remove(floor)) state = State.DOORS_OPEN;
    }
}

final class Controller {
    private final List<Elevator> elevators;
    private final DispatchStrategy strategy;

    Controller(List<Elevator> elevators, DispatchStrategy strategy) { this.elevators = elevators; this.strategy = strategy; }

    void request(Request r) {
        strategy.pick(elevators.stream().filter(e -> e.state != State.OUT_OF_SERVICE).toList(), r).addStop(r.floor());
    }
}
```
:::

:::go
```go
import "slices"

type State string

const (
	Idle         State = "IDLE"
	Up           State = "UP"
	Down         State = "DOWN"
	DoorsOpen    State = "DOORS_OPEN"
	OutOfService State = "OUT_OF_SERVICE"
)

type Request struct{ Floor int }

type DispatchStrategy interface {
	Pick(elevators []*Elevator, req Request) *Elevator
}

type Elevator struct {
	ID    int
	Floor int
	State State
	stops map[int]bool
}

func NewElevator(id, floor int) *Elevator { return &Elevator{id, floor, Idle, map[int]bool{}} }

func (e *Elevator) AddStop(f int) { e.stops[f] = true }

// Step moves one floor toward the next stop in the current direction; opens doors on arrival.
func (e *Elevator) Step() {
	switch {
	case e.State == OutOfService:
		return
	case e.State == DoorsOpen:
		e.State = Idle // closing the doors takes a tick
		return
	case len(e.stops) == 0:
		return
	case e.stops[e.Floor]:
		delete(e.stops, e.Floor) // asked for the floor we are on
		e.State = DoorsOpen
		return
	}
	above, below := false, false
	nearestAbove, nearestBelow := 0, 0
	for s := range e.stops {
		if s > e.Floor && (!above || s < nearestAbove) {
			above, nearestAbove = true, s
		}
		if s < e.Floor && (!below || s > nearestBelow) {
			below, nearestBelow = true, s
		}
	}
	var up bool
	switch {
	case e.State == Up && above: // keep going while there is work ahead
		up = true
	case e.State == Down && below:
		up = false
	case above && below:
		up = nearestAbove-e.Floor <= e.Floor-nearestBelow
	default:
		up = above
	}
	if up {
		e.Floor++
		e.State = Up
	} else {
		e.Floor--
		e.State = Down
	}
	if e.stops[e.Floor] {
		delete(e.stops, e.Floor)
		e.State = DoorsOpen
	}
}

type Controller struct {
	elevators []*Elevator
	strategy  DispatchStrategy
}

func (c *Controller) Request(r Request) {
	working := slices.DeleteFunc(slices.Clone(c.elevators), func(e *Elevator) bool { return e.State == OutOfService })
	c.strategy.Pick(working, r).AddStop(r.Floor)
}
```
:::

:::rust
```rust
use std::collections::BTreeSet;

#[derive(Clone, Copy, PartialEq, Debug)]
enum State { Idle, Up, Down, DoorsOpen, OutOfService }

struct Request { floor: i32 }

trait DispatchStrategy { fn pick(&self, elevators: &[&Elevator], req: &Request) -> usize; }   // index into the slice

struct Elevator { id: u32, floor: i32, state: State, stops: BTreeSet<i32> }

impl Elevator {
    fn new(id: u32, floor: i32) -> Self { Self { id, floor, state: State::Idle, stops: BTreeSet::new() } }

    fn add_stop(&mut self, f: i32) { self.stops.insert(f); }

    // move one floor toward the next stop in the current direction; open doors on arrival
    fn step(&mut self) {
        if self.state == State::OutOfService { return; }
        if self.state == State::DoorsOpen { self.state = State::Idle; return; }      // closing the doors takes a tick
        if self.stops.is_empty() { return; }
        if self.stops.remove(&self.floor) { self.state = State::DoorsOpen; return; }  // asked for the floor we are on
        let above = self.stops.range(self.floor + 1..).next().copied();
        let below = self.stops.range(..self.floor).next_back().copied();
        let up = match (self.state, above, below) {
            (State::Up, Some(_), _) => true,                                          // keep going while there is work ahead
            (State::Down, _, Some(_)) => false,
            (_, Some(a), Some(b)) => a - self.floor <= self.floor - b,
            (_, a, _) => a.is_some(),
        };
        self.floor += if up { 1 } else { -1 };
        self.state = if up { State::Up } else { State::Down };
        if self.stops.remove(&self.floor) { self.state = State::DoorsOpen; }
    }
}

struct Controller { elevators: Vec<Elevator>, strategy: Box<dyn DispatchStrategy> }

impl Controller {
    fn request(&mut self, r: &Request) {
        let working: Vec<usize> = (0..self.elevators.len()).filter(|&i| self.elevators[i].state != State::OutOfService).collect();
        let refs: Vec<&Elevator> = working.iter().map(|&i| &self.elevators[i]).collect();
        let chosen = working[self.strategy.pick(&refs, r)];
        self.elevators[chosen].add_stop(r.floor);
    }
}
```
:::

### Scheduling details

- Keep going in the current direction while there are stops ahead; reverse only when none remain.
- Cost for nearest-car: distance, plus a penalty if moving away or if the car is full.
- Inside-cab destinations are stops for that car only.

### Edge cases and extensions

- Overload sensor: skip new pickups until weight drops.
- Fire mode or maintenance: clear stops and go to a target floor.
- Peak traffic patterns (lobby bias in the morning) as another strategy.
- Concurrency: requests arrive anytime; serialize mutations per elevator or use a thread-safe queue.

### Traps

Simulating time with sleeps instead of an injectable tick; one giant `if` on direction and state (use State objects); assigning one request to several cars.

## Design an in-memory file system: `mkdir`, `cd`, `ls` and `pwd` with path resolution and error handling
<!--
id: lld-in-memory-file-system
level: senior
tags: lld, file system, composite pattern, trie, path resolution, error handling, machine coding
minutes: 45
-->

> [!PROMPT]
> Implement an in-memory file system that supports `mkdir`, `cd`, `ls` and `pwd`. Paths can be absolute (`/a/b`) or relative (`b/c`, `..`, `.`). Design the classes, handle errors properly, and be ready to extend it (files, `rm`, `mv`).

> [!HINT]
> - What is the data structure: a tree of nodes, with what at each node?
> - How do you resolve a path once, in one place, for every command?
> - What happens at the root with `..`, with an empty path, or when `cd` targets a file?

> [!TLDR]
> Model the file system as a tree using the Composite pattern: a `Node` base type, `Directory` nodes that hold their children in a `Map<string, Node>` (O(1) lookup by name) and a parent pointer, and `FileNode` leaves. Keep the current working directory as a reference to a `Directory`. Put path handling in one resolver that splits on `/`, starts from the root for absolute paths or from the current directory for relative ones, and walks segment by segment, treating `.` as stay, `..` as the parent (the root's parent is the root), and empty segments as nothing. All commands reuse it, so error handling is consistent: use typed errors (not found, already exists, not a directory, invalid) and make failed commands leave the state unchanged. Sort `ls` output, support `mkdir -p`, and spend the last minutes on edge cases and tests.

### Time plan (about 45 minutes)

1. 3 minutes: clarify (absolute and relative paths? `mkdir -p`? files? what does `ls` print? errors as exceptions or return values?).
2. 10 minutes: classes and the path resolver.
3. 20 minutes: commands and error handling.
4. 10 minutes: tests, edge cases and extensions.

### Classes

:::nodejs
```ts
class FsError extends Error {
  constructor(readonly code: 'ENOENT' | 'EEXIST' | 'ENOTDIR' | 'EINVAL', message: string) {
    super(message);
    this.name = 'FsError';
  }
}

abstract class Node {
  constructor(public readonly name: string, public parent: Directory | null) {}
}

class FileNode extends Node {
  content = '';
}

class Directory extends Node {
  readonly children = new Map<string, Node>();           // name -> node: O(1) lookup, insert and delete

  get path(): string {                                    // walk up to the root, then reverse
    const parts: string[] = [];
    for (let d: Directory | null = this; d && d.parent; d = d.parent) parts.push(d.name);
    return '/' + parts.reverse().join('/');
  }
}
```
:::

:::java
```java
import java.util.HashMap;
import java.util.Map;

enum Code { ENOENT, EEXIST, ENOTDIR, EINVAL }

class FsException extends Exception {
    final Code code;
    FsException(Code code, String message) { super(message); this.code = code; }
}

abstract class Node {
    final String name;
    Directory parent;
    Node(String name, Directory parent) { this.name = name; this.parent = parent; }
}

final class FileNode extends Node {
    String content = "";
    FileNode(String name, Directory parent) { super(name, parent); }
}

final class Directory extends Node {
    final Map<String, Node> children = new HashMap<>();      // name -> node: O(1) lookup, insert and delete

    Directory(String name, Directory parent) { super(name, parent); }

    String path() {                                           // walk up to the root, then reverse
        java.util.LinkedList<String> parts = new java.util.LinkedList<>();
        for (Directory d = this; d != null && d.parent != null; d = d.parent) parts.addFirst(d.name);
        return "/" + String.join("/", parts);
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

type Code string

const (
	ENOENT  Code = "ENOENT"
	EEXIST  Code = "EEXIST"
	ENOTDIR Code = "ENOTDIR"
	EINVAL  Code = "EINVAL"
)

type FsError struct {
	Code    Code
	Message string
}

func (e *FsError) Error() string { return fmt.Sprintf("%s: %s", e.Code, e.Message) }

func fsErr(code Code, format string, args ...any) error { return &FsError{code, fmt.Sprintf(format, args...)} }

type Node interface{ Name() string }

type base struct {
	name   string
	parent *Directory
}

func (b *base) Name() string { return b.name }

type FileNode struct {
	base
	Content string
}

type Directory struct {
	base
	children map[string]Node // name -> node: O(1) lookup, insert and delete
}

func newDir(name string, parent *Directory) *Directory {
	return &Directory{base{name, parent}, map[string]Node{}}
}

func (d *Directory) Path() string { // walk up to the root, then reverse
	var parts []string
	for cur := d; cur != nil && cur.parent != nil; cur = cur.parent {
		parts = append([]string{cur.name}, parts...)
	}
	return "/" + strings.Join(parts, "/")
}
```
:::

:::rust
```rust
use std::collections::HashMap;

#[derive(Debug, PartialEq, Clone, Copy)]
enum Code { Enoent, Eexist, Enotdir, Einval }

#[derive(Debug)]
struct FsError { code: Code, message: String }

fn err(code: Code, message: String) -> FsError { FsError { code, message } }

type NodeId = usize;                        // nodes live in one arena: parent links are indices, not references

enum Kind {
    File { content: String },
    Dir { children: HashMap<String, NodeId> },   // name -> node: O(1) lookup, insert and delete
}

struct Node { name: String, parent: Option<NodeId>, kind: Kind }

struct Tree { nodes: Vec<Node> }

impl Tree {
    fn new() -> Self { Tree { nodes: vec![Node { name: String::new(), parent: None, kind: Kind::Dir { children: HashMap::new() } }] } }

    fn add_dir(&mut self, parent: NodeId, name: &str) -> NodeId {
        let id = self.nodes.len();
        self.nodes.push(Node { name: name.into(), parent: Some(parent), kind: Kind::Dir { children: HashMap::new() } });
        if let Kind::Dir { children } = &mut self.nodes[parent].kind { children.insert(name.into(), id); }
        id
    }

    fn child(&self, dir: NodeId, name: &str) -> Option<NodeId> {
        match &self.nodes[dir].kind { Kind::Dir { children } => children.get(name).copied(), Kind::File { .. } => None }
    }

    fn path(&self, dir: NodeId) -> String {         // walk up to the root, then reverse
        let mut parts = vec![];
        let mut cur = dir;
        while let Some(p) = self.nodes[cur].parent { parts.push(self.nodes[cur].name.as_str()); cur = p; }
        parts.reverse();
        format!("/{}", parts.join("/"))
    }
}
```
:::

Why a `Map` and not an array or a trie? Names within one directory are unique and looked up by exact name, so a hash map is the right structure; the tree itself gives you the path prefixes a trie would. `ls` sorts the keys when printing, which costs O(m log m) for a directory with `m` entries and is only paid when listing.

### The file system and the single path resolver

:::nodejs
```ts
class FileSystem {
  private readonly root = new Directory('', null);
  private cwd: Directory = this.root;

  pwd(): string { return this.cwd.path; }

  cd(path: string): void { this.cwd = this.resolveDir(path, 'cd'); }     // assign only after success

  ls(path = '.'): string[] {
    const target = this.resolve(path);
    if (target instanceof FileNode) return [target.name];                  // ls on a file prints the file
    return [...target.children.values()]
      .map((n) => (n instanceof Directory ? n.name + '/' : n.name))
      .sort();
  }

  mkdir(path: string, { parents = false }: { parents?: boolean } = {}): void {
    const { start, parts } = this.split(path);
    if (parts.length === 0) throw new FsError('EEXIST', `mkdir: '${path}' already exists`);
    let dir = start;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      if (part === '.') return;
      if (part === '..') { dir = dir.parent ?? dir; return; }
      const next = dir.children.get(part);
      if (!next) {
        if (!last && !parents) throw new FsError('ENOENT', `mkdir: no such directory '${part}'`);
        const created = new Directory(part, dir);
        dir.children.set(part, created);
        dir = created;
      } else if (next instanceof Directory) {
        if (last && !parents) throw new FsError('EEXIST', `mkdir: '${part}' already exists`);
        dir = next;
      } else {
        throw new FsError('ENOTDIR', `mkdir: '${part}' is a file`);
      }
    });
  }

  // ---- path resolution: the one place that understands paths
  private split(path: string): { start: Directory; parts: string[] } {
    if (path === '') throw new FsError('EINVAL', 'empty path');
    return {
      start: path.startsWith('/') ? this.root : this.cwd,
      parts: path.split('/').filter((p) => p !== ''),                      // '//' and trailing '/' vanish
    };
  }

  private resolve(path: string): Node {
    const { start, parts } = this.split(path);
    let node: Node = start;
    for (const part of parts) {
      if (!(node instanceof Directory)) throw new FsError('ENOTDIR', `'${part}': parent is a file`);
      if (part === '.') continue;
      if (part === '..') { node = node.parent ?? node; continue; }        // the root's parent is the root
      const next = node.children.get(part);
      if (!next) throw new FsError('ENOENT', `no such file or directory: '${path}'`);
      node = next;
    }
    return node;
  }

  private resolveDir(path: string, cmd: string): Directory {
    const node = this.resolve(path);
    if (!(node instanceof Directory)) throw new FsError('ENOTDIR', `${cmd}: '${path}' is not a directory`);
    return node;
  }
}
```
:::

:::java
```java
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class FileSystem {
    private final Directory root = new Directory("", null);
    private Directory cwd = root;

    String pwd() { return cwd.path(); }

    void cd(String path) throws FsException { cwd = resolveDir(path, "cd"); }          // assign only after success

    List<String> ls(String path) throws FsException {
        Node target = resolve(path);
        if (target instanceof FileNode) return List.of(target.name);                     // ls on a file prints the file
        List<String> names = new ArrayList<>();
        for (Node n : ((Directory) target).children.values()) names.add(n instanceof Directory ? n.name + "/" : n.name);
        names.sort(null);
        return names;
    }

    List<String> ls() throws FsException { return ls("."); }

    void mkdir(String path) throws FsException { mkdir(path, false); }

    void mkdir(String path, boolean parents) throws FsException {
        Split sp = split(path);
        if (sp.parts().isEmpty()) throw new FsException(Code.EEXIST, "mkdir: '" + path + "' already exists");
        Directory dir = sp.start();
        for (int i = 0; i < sp.parts().size(); i++) {
            String part = sp.parts().get(i);
            boolean last = i == sp.parts().size() - 1;
            if (part.equals(".")) continue;
            if (part.equals("..")) { if (dir.parent != null) dir = dir.parent; continue; }
            Node next = dir.children.get(part);
            if (next == null) {
                if (!last && !parents) throw new FsException(Code.ENOENT, "mkdir: no such directory '" + part + "'");
                Directory created = new Directory(part, dir);
                dir.children.put(part, created);
                dir = created;
            } else if (next instanceof Directory d) {
                if (last && !parents) throw new FsException(Code.EEXIST, "mkdir: '" + part + "' already exists");
                dir = d;
            } else {
                throw new FsException(Code.ENOTDIR, "mkdir: '" + part + "' is a file");
            }
        }
    }

    // ---- path resolution: the one place that understands paths
    private record Split(Directory start, List<String> parts) {}

    private Split split(String path) throws FsException {
        if (path.isEmpty()) throw new FsException(Code.EINVAL, "empty path");
        List<String> parts = new ArrayList<>(Arrays.asList(path.split("/")));
        parts.removeIf(String::isEmpty);                                                 // '//' and trailing '/' vanish
        return new Split(path.startsWith("/") ? root : cwd, parts);
    }

    private Node resolve(String path) throws FsException {
        Split sp = split(path);
        Node node = sp.start();
        for (String part : sp.parts()) {
            if (!(node instanceof Directory dir)) throw new FsException(Code.ENOTDIR, "'" + part + "': parent is a file");
            if (part.equals(".")) continue;
            if (part.equals("..")) { node = dir.parent != null ? dir.parent : dir; continue; }   // the root's parent is the root
            Node next = dir.children.get(part);
            if (next == null) throw new FsException(Code.ENOENT, "no such file or directory: '" + path + "'");
            node = next;
        }
        return node;
    }

    private Directory resolveDir(String path, String cmd) throws FsException {
        Node node = resolve(path);
        if (!(node instanceof Directory d)) throw new FsException(Code.ENOTDIR, cmd + ": '" + path + "' is not a directory");
        return d;
    }
}
```
:::

:::go
```go
import "sort"

type FileSystem struct {
	root *Directory
	cwd  *Directory
}

func NewFileSystem() *FileSystem {
	root := newDir("", nil)
	return &FileSystem{root, root}
}

func (fs *FileSystem) Pwd() string { return fs.cwd.Path() }

func (fs *FileSystem) Cd(path string) error { // assign only after success
	dir, err := fs.resolveDir(path, "cd")
	if err != nil {
		return err
	}
	fs.cwd = dir
	return nil
}

func (fs *FileSystem) Ls(path string) ([]string, error) {
	target, err := fs.resolve(path)
	if err != nil {
		return nil, err
	}
	if f, ok := target.(*FileNode); ok {
		return []string{f.name}, nil // ls on a file prints the file
	}
	var names []string
	for _, n := range target.(*Directory).children {
		if _, isDir := n.(*Directory); isDir {
			names = append(names, n.Name()+"/")
		} else {
			names = append(names, n.Name())
		}
	}
	sort.Strings(names)
	return names, nil
}

func (fs *FileSystem) Mkdir(path string, parents bool) error {
	start, parts, err := fs.split(path)
	if err != nil {
		return err
	}
	if len(parts) == 0 {
		return fsErr(EEXIST, "mkdir: '%s' already exists", path)
	}
	dir := start
	for i, part := range parts {
		last := i == len(parts)-1
		if part == "." {
			continue
		}
		if part == ".." {
			if dir.parent != nil {
				dir = dir.parent
			}
			continue
		}
		switch next := dir.children[part].(type) {
		case nil:
			if !last && !parents {
				return fsErr(ENOENT, "mkdir: no such directory '%s'", part)
			}
			created := newDir(part, dir)
			dir.children[part] = created
			dir = created
		case *Directory:
			if last && !parents {
				return fsErr(EEXIST, "mkdir: '%s' already exists", part)
			}
			dir = next
		default:
			return fsErr(ENOTDIR, "mkdir: '%s' is a file", part)
		}
	}
	return nil
}

// ---- path resolution: the one place that understands paths
func (fs *FileSystem) split(path string) (*Directory, []string, error) {
	if path == "" {
		return nil, nil, fsErr(EINVAL, "empty path")
	}
	start := fs.cwd
	if strings.HasPrefix(path, "/") {
		start = fs.root
	}
	var parts []string
	for _, p := range strings.Split(path, "/") {
		if p != "" { // '//' and trailing '/' vanish
			parts = append(parts, p)
		}
	}
	return start, parts, nil
}

func (fs *FileSystem) resolve(path string) (Node, error) {
	start, parts, err := fs.split(path)
	if err != nil {
		return nil, err
	}
	var node Node = start
	for _, part := range parts {
		dir, ok := node.(*Directory)
		if !ok {
			return nil, fsErr(ENOTDIR, "'%s': parent is a file", part)
		}
		if part == "." {
			continue
		}
		if part == ".." {
			if dir.parent != nil { // the root's parent is the root
				node = dir.parent
			}
			continue
		}
		next, found := dir.children[part]
		if !found {
			return nil, fsErr(ENOENT, "no such file or directory: '%s'", path)
		}
		node = next
	}
	return node, nil
}

func (fs *FileSystem) resolveDir(path, cmd string) (*Directory, error) {
	node, err := fs.resolve(path)
	if err != nil {
		return nil, err
	}
	d, ok := node.(*Directory)
	if !ok {
		return nil, fsErr(ENOTDIR, "%s: '%s' is not a directory", cmd, path)
	}
	return d, nil
}
```
:::

:::rust
```rust
struct FileSystem { tree: Tree, root: NodeId, cwd: NodeId }

impl FileSystem {
    fn new() -> Self { FileSystem { tree: Tree::new(), root: 0, cwd: 0 } }

    fn pwd(&self) -> String { self.tree.path(self.cwd) }

    fn cd(&mut self, path: &str) -> Result<(), FsError> { self.cwd = self.resolve_dir(path, "cd")?; Ok(()) }   // assign only after success

    fn ls(&self, path: &str) -> Result<Vec<String>, FsError> {
        let target = self.resolve(path)?;
        let mut names: Vec<String> = match &self.tree.nodes[target].kind {
            Kind::File { .. } => return Ok(vec![self.tree.nodes[target].name.clone()]),     // ls on a file prints the file
            Kind::Dir { children } => children.values().map(|&id| {
                let n = &self.tree.nodes[id];
                if matches!(n.kind, Kind::Dir { .. }) { format!("{}/", n.name) } else { n.name.clone() }
            }).collect(),
        };
        names.sort();
        Ok(names)
    }

    fn mkdir(&mut self, path: &str, parents: bool) -> Result<(), FsError> {
        let (start, parts) = self.split(path)?;
        if parts.is_empty() { return Err(err(Code::Eexist, format!("mkdir: '{path}' already exists"))); }
        let mut dir = start;
        for (i, part) in parts.iter().enumerate() {
            let last = i == parts.len() - 1;
            if part == "." { continue; }
            if part == ".." { dir = self.tree.nodes[dir].parent.unwrap_or(dir); continue; }
            match self.tree.child(dir, part) {
                None => {
                    if !last && !parents { return Err(err(Code::Enoent, format!("mkdir: no such directory '{part}'"))); }
                    dir = self.tree.add_dir(dir, part);
                }
                Some(next) if matches!(self.tree.nodes[next].kind, Kind::Dir { .. }) => {
                    if last && !parents { return Err(err(Code::Eexist, format!("mkdir: '{part}' already exists"))); }
                    dir = next;
                }
                Some(_) => return Err(err(Code::Enotdir, format!("mkdir: '{part}' is a file"))),
            }
        }
        Ok(())
    }

    // ---- path resolution: the one place that understands paths
    fn split(&self, path: &str) -> Result<(NodeId, Vec<String>), FsError> {
        if path.is_empty() { return Err(err(Code::Einval, "empty path".into())); }
        let start = if path.starts_with('/') { self.root } else { self.cwd };
        Ok((start, path.split('/').filter(|p| !p.is_empty()).map(String::from).collect()))   // '//' and trailing '/' vanish
    }

    fn resolve(&self, path: &str) -> Result<NodeId, FsError> {
        let (start, parts) = self.split(path)?;
        let mut node = start;
        for part in &parts {
            if matches!(self.tree.nodes[node].kind, Kind::File { .. }) { return Err(err(Code::Enotdir, format!("'{part}': parent is a file"))); }
            if part == "." { continue; }
            if part == ".." { node = self.tree.nodes[node].parent.unwrap_or(node); continue; }   // the root's parent is the root
            node = self.tree.child(node, part).ok_or_else(|| err(Code::Enoent, format!("no such file or directory: '{path}'")))?;
        }
        Ok(node)
    }

    fn resolve_dir(&self, path: &str, cmd: &str) -> Result<NodeId, FsError> {
        let node = self.resolve(path)?;
        match self.tree.nodes[node].kind {
            Kind::Dir { .. } => Ok(node),
            Kind::File { .. } => Err(err(Code::Enotdir, format!("{cmd}: '{path}' is not a directory"))),
        }
    }
}
```
:::

### What I ran

:::nodejs
```ts
const fs = new FileSystem();
fs.mkdir('/a'); fs.mkdir('a/b'); fs.mkdir('/a/b/c');
fs.cd('/a/b');            fs.pwd();            // '/a/b'
fs.ls();                                         // ['c/']
fs.cd('..');              fs.pwd();            // '/a'
fs.cd('../..');           fs.pwd();            // '/'      (.. at the root stays at the root)
fs.cd('a/./b/../b//c');   fs.pwd();            // '/a/b/c' (., .. and // are normalized)
fs.cd('/');
fs.mkdir('x/y/z', { parents: true });           // creates x, x/y and x/y/z
fs.mkdir('/p/q');                               // FsError ENOENT: /p does not exist
fs.mkdir('/a');                                 // FsError EEXIST
fs.mkdir('/a', { parents: true });              // fine, -p is idempotent
fs.cd('/nope');                                 // FsError ENOENT, and the cwd did not change
```
:::

:::java
```java
class Usage {
    static void run() throws FsException {
        FileSystem fs = new FileSystem();
        fs.mkdir("/a"); fs.mkdir("a/b"); fs.mkdir("/a/b/c");
        fs.cd("/a/b");            fs.pwd();            // "/a/b"
        fs.ls();                                         // ["c/"]
        fs.cd("..");              fs.pwd();            // "/a"
        fs.cd("../..");           fs.pwd();            // "/"      (.. at the root stays at the root)
        fs.cd("a/./b/../b//c");   fs.pwd();            // "/a/b/c" (., .. and // are normalized)
        fs.cd("/");
        fs.mkdir("x/y/z", true);                         // creates x, x/y and x/y/z
        // fs.mkdir("/p/q");                             // FsException ENOENT: /p does not exist
        // fs.mkdir("/a");                               // FsException EEXIST
        fs.mkdir("/a", true);                            // fine, -p is idempotent
        // fs.cd("/nope");                               // FsException ENOENT, and the cwd did not change
    }
}
```
:::

:::go
```go
func usage() error {
	fs := NewFileSystem()
	fs.Mkdir("/a", false)
	fs.Mkdir("a/b", false)
	fs.Mkdir("/a/b/c", false)
	fs.Cd("/a/b")
	fs.Pwd() // "/a/b"
	fs.Ls(".") // ["c/"]
	fs.Cd("..")
	fs.Pwd() // "/a"
	fs.Cd("../..")
	fs.Pwd() // "/"      (.. at the root stays at the root)
	fs.Cd("a/./b/../b//c")
	fs.Pwd() // "/a/b/c" (., .. and // are normalized)
	fs.Cd("/")
	fs.Mkdir("x/y/z", true) // creates x, x/y and x/y/z
	// fs.Mkdir("/p/q", false)  // FsError ENOENT: /p does not exist
	// fs.Mkdir("/a", false)    // FsError EEXIST
	fs.Mkdir("/a", true) // fine, -p is idempotent
	// fs.Cd("/nope")           // FsError ENOENT, and the cwd did not change
	return nil
}
```
:::

:::rust
```rust
fn usage() -> Result<(), FsError> {
    let mut fs = FileSystem::new();
    fs.mkdir("/a", false)?; fs.mkdir("a/b", false)?; fs.mkdir("/a/b/c", false)?;
    fs.cd("/a/b")?;           fs.pwd();            // "/a/b"
    fs.ls(".")?;                                     // ["c/"]
    fs.cd("..")?;             fs.pwd();            // "/a"
    fs.cd("../..")?;          fs.pwd();            // "/"      (.. at the root stays at the root)
    fs.cd("a/./b/../b//c")?;  fs.pwd();            // "/a/b/c" (., .. and // are normalized)
    fs.cd("/")?;
    fs.mkdir("x/y/z", true)?;                        // creates x, x/y and x/y/z
    // fs.mkdir("/p/q", false)                       // Err ENOENT: /p does not exist
    // fs.mkdir("/a", false)                         // Err EEXIST
    fs.mkdir("/a", true)?;                           // fine, -p is idempotent
    // fs.cd("/nope")                                // Err ENOENT, and the cwd did not change
    Ok(())
}
```
:::

Also checked: `cd` into a file gives `ENOTDIR`, `mkdir -p` through a file gives `ENOTDIR`, an empty path gives `EINVAL`, a failed `cd` leaves `pwd` unchanged, and a 5,000-level deep path works because resolution is iterative (a recursive resolver would risk a stack overflow).

### Design decisions to state out loud

- **Composite pattern:** files and directories share a `Node` type, so operations like `ls` or a later `find` treat them uniformly where they can.
- **One resolver:** every command calls it, so `.`, `..`, empty segments and error behaviour are consistent and fixed in one place.
- **Typed errors:** callers can handle `ENOENT` differently from `EEXIST`; the codes follow POSIX names, which interviewers recognize.
- **Failed commands change nothing:** `cd` assigns only after resolving successfully. For `mkdir -p`, say that a failure half way (a file in the middle of the path) may leave the directories created before it, which is also what a real shell does; if the interviewer wants atomicity, resolve and validate first, then create.
- **Parent pointers** make `pwd` and `..` O(depth) and O(1); the cost is keeping them correct when you add `mv`.
- **Storing the path as a string** per directory would make `mv` expensive; computing it from parents avoids that.

### Edge cases to cover before time runs out

- `cd` with no argument (home) or `cd -`, if asked.
- Trailing slashes and repeated slashes.
- `mkdir` of an existing file name, and names containing `/` (reject).
- Very long paths, and `ls` of an empty directory.
- Names that look like `.` or `..` in `mkdir` (reject, they are reserved).
- Concurrency: this version is single-threaded; for a shared file system you would lock per directory or use a readers-writer lock (see the thread-safety question).

### Extensions

1. **Files:** `touch`, `write`, `cat` on `FileNode`; the tree already supports it.
2. **`rm` and `rm -r`:** remove from the parent's map; recursive removal is automatic with garbage collection, but check you are not deleting an ancestor of the cwd (or define what `pwd` returns afterwards).
3. **`mv` and `cp`:** re-parent a node (check you are not moving a directory into its own subtree); copy is a deep clone.
4. **`find` and `tree`:** a depth-first traversal; `ls -R` is the same.
5. **Command pattern:** each command as an object, enabling history, undo and a script runner.
6. **Permissions and ownership:** a mode on each node, checked in the resolver.
7. **Symbolic links:** a node that points to a path; resolve with a hop limit to prevent cycles.
8. **Persistence:** serialize the tree to JSON, or store as path to node entries in a key-value store.

### Follow-ups

- **"Complexity of each command?"** `cd`, `mkdir` (single level): O(path length). `ls`: O(m log m) for `m` entries. `pwd`: O(depth).
- **"What if there are millions of files in one directory?"** The hash map handles lookups; `ls` becomes the cost, so add pagination or a sorted structure.
- **"How would you test it?"** Table-driven tests for the resolver (absolute, relative, `.`, `..`, root, trailing slashes) and one test per error code.

### References

- [POSIX: Pathname resolution](https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap04.html#tag_04_13)
- [Refactoring Guru: Composite pattern](https://refactoring.guru/design-patterns/composite)

Appears in an interview write-up shared online (second-hand; source unverified). The design and code are my own and were run in Node.
