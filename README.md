# Thinkoff

Live logic duels between friends, over the network. Wins are the only currency — they accumulate, they are never spent.

```
python3 server/thinkoff.py
```

Open the address it prints. It serves the client and runs the match engine on the same port. No pip, no npm, no build step, no dependencies — Python 3 standard library and vanilla JS.

To play with someone on your Wi-Fi, give them the LAN address the server prints. To play with someone anywhere, put it behind any tunnel or host (`ssh -R`, ngrok, a small VPS); it speaks plain HTTP + WebSocket on one port and needs nothing else.

---

## Hosting it

The repo carries a `render.yaml` blueprint, but the settings matter more than the file — any host works if you give it these three:

| Setting | Value |
|---|---|
| Language / runtime | **Python 3** (not Node — there is no `package.json` and never will be) |
| Build command | `pip install -r requirements.txt` (installs nothing; the manifest is empty on purpose) |
| Start command | `python server/thinkoff.py` |

The server reads `$PORT` and binds `0.0.0.0`, so it needs no arguments. WebSockets go over the same port as the page, and the client picks `wss://` automatically when the page is served over HTTPS.

**One caveat worth knowing before you invite anyone:** most free tiers give a web service an *ephemeral* filesystem, so `server/data.json` — every account, friend code and win — is wiped on each deploy and each spin-down after idling. To keep the record, attach a persistent disk and set `THINKOFF_DATA` to a path on it (for example `/var/data/thinkoff.json`); both are commented into `render.yaml` ready to uncomment. Without a disk, treat a hosted instance as a demo rather than a home for anyone's streak.

## What a match is

Two to eight players, in a room, at the same time, each on their own device.

**1. The game gets chosen — two ways, by player count.**

| Players | Mechanism |
|---|---|
| 2 | **Coin flip.** You each propose a game, then a coin with both your faces on it decides whose proposal is played. |
| 3+ | **Vote.** Everyone picks, most votes wins. A tied vote goes to the coin. |

Both mechanisms run on the server, so nobody can see the result early or nudge it.

**2. Everyone plays the same five puzzles at once.** The server mints the seeds and pushes them to every client, which rebuilds byte-identical boards from them (`js/rng.js`). A live rail on the play screen shows how far each opponent has got.

**3. Fastest total takes the round.** A wrong tap never ends a puzzle — it costs **+3s**. So everybody finishes the same work and the times are comparable. In **team mode** the round goes to the side with the lower *combined* time, and every member of the winning side banks the win.

**4. Best of three.** First to two rounds wins the match. A dead tie goes to sudden death.

## Friends

Every account gets a six-character **friend code** the moment it is created. Add someone by code, they get a request, they accept, and you are on each other's lists with live presence. From a lobby you can invite any online friend straight into your room, or hop into theirs if they are sitting in one.

Rooms also have a four-character code and a shareable link (`http://host/#ABCD`).

## The seven decisions

| # | Decision | Where it lives |
|---|---|---|
| 1 | Coin flip at two players, vote at three or more | `server/thinkoff.py` — `Room.close_select()` |
| 2 | Four boards — all-time, this week, this season, longest streak | `server/thinkoff.py` — `boards()` |
| 3 | Solo is a separate track that cannot reach the record | `js/store.js` (localStorage only) |
| 4 | One universal win rule: same seeded puzzles, fastest total | `js/rng.js`, the `build(rng, level)` contract in `js/games.js` |
| 5 | Forfeit = loss for the quitter, **no win for the opponent** | `server/thinkoff.py` — `award_forfeit()`, `Room.remove()` |
| 6 | Limited editions need N wins **inside a season window**, then they're gone | `server/thinkoff.py` — `claim_limited()`, 28-day seasons |
| 7 | Square core play area, chrome reflows around it | `css/style.css` — `.stage` / `.play-wrap` / `.play` |

**On #2:** the weekly board resets every Monday and the streak board rewards peak form, so a player with 90 wins from 100 matches has boards to top even while someone with 400 from 800 owns the all-time list.

**On #3:** solo is not merely *policed*, it is *unreachable*. Practice and the daily challenge live in `localStorage` on the client, and the client has no way to write a win — the server only ever increments one from `Room.finish_match()`. There is no code path from a solo run to the leaderboard to audit.

**On #5:** this is the rule that protects the leaderboard. A quit costs the quitter a loss and pays nobody, so friends cannot hand wins to each other. A *dropped connection* is not the same thing as a quit: you get 25 seconds to reconnect (`DROP_GRACE_SECONDS`) and walk back into your seat before the loss lands.

**On #7:** the layout is `[chrome][square play area][chrome]`. Portrait stacks the chrome above and below, landscape moves it left and right. The square is sized with `100cqmin` and never changes shape, so every minigame is written once against a square.

## Colour and art

There are no image files. Everything is generated:

- **Each game owns a two-stop gradient** (`js/art.js` → `IDENT`) plus a hand-drawn SVG poster of what its puzzle looks like. The identity flows through `--ga` / `--gb` into the game's card, its poster, the countdown, the tiles you tap and the round-result banner — so a match reads as a sequence of colours rather than six grey screens.
- **Avatars are seeded SVG**: a mirrored 5×5 identicon over a gradient, deterministic from one integer, so the same player wears the same face on every device without the server shipping an image. Tap yours to reroll it.
- The **coin** is a real 3D CSS flip with both players' avatars on its faces; the spin count comes down the wire so every screen lands on the same side at the same moment.
- Confetti on a win, an animated aurora backdrop, and five unlockable themes (`core`, `ember`, `neon`, `aqua`, `mono`).

## Games

Three are unlocked from the start; the rest are proof-of-achievement unlocks. Gating is enforced **on the server** — `Room.pool()` is the union of what everyone in the room has earned, so a veteran can show a rookie something new, and a patched client still cannot pick a game nobody has unlocked.

Twelve games, on a ladder that keeps unlocking for the first 35 wins.

| Game | Reads | Unlocks at |
|---|---|---|
| Odd Tile — one tile is a shade off | perception | start |
| Sum Pair — exactly one pair hits the target | arithmetic | start |
| Order Up — tap every number, smallest to largest | sequencing | start |
| Twin Tiles — exactly two tiles match, find the pair | scanning | start |
| Next Glyph — the pattern turns and counts | pattern | 3 wins |
| Ink Test — tap the ink colour, never the word | interference | 5 wins |
| Series — four numbers, one rule, what comes fifth | reasoning | 8 wins |
| Mirror Match — flip the pattern left-to-right in your head | spatial | 10 wins |
| Arrow Hop — start on the ring and follow the arrows | tracking | 15 wins |
| Spin Match — same shape turned; reflections don't count | rotation | 20 wins |
| Truth Grid — exactly one speaker lies | deduction | 25 wins |
| Scales — two balanced scales fix every weight | inference | 35 wins |

They're deliberately spread across different faculties, because a duel where every game rewards the same knack is really one game played five times. Ink Test punishes reading; Scales punishes guessing; Arrow Hop punishes losing your place. Difficulty also climbs *within* a round — the five puzzles run from level 0 to level 4, so grids grow, shades narrow and rules gain a second step.

Plus titles (1/10/30/75 wins), themes (5/15/25/40 wins), and two season badges (15 and 40 wins **within** the current season).

In solo, nothing is locked — it is the onboarding funnel, so you learn a game there before you meet it in a match.

## Layout of the code

```
render.yaml          deploy blueprint — Python runtime, empty build, $PORT start
requirements.txt     deliberately empty; it exists so hosts detect Python
server/thinkoff.py   HTTP + WebSocket server, accounts, friends, rooms, match engine, the record
server/data.json     created on first run — accounts and results (gitignored; override with $THINKOFF_DATA)
index.html
css/style.css        themes, the square-play-area rule, every component
js/rng.js            seeded generation — the reason a match is fair
js/art.js            colour identities, SVG posters, avatars, coin, confetti
js/ui.js             page frame, toasts, and the one play surface every mode uses
js/games.js          the six minigames
js/store.js          localStorage — solo only, structurally cannot reach the record
js/net.js            the socket: reconnect and resume into your seat
js/online.js         sign-in, friends, lobby, flip/vote, live match, results
js/app.js            router + the solo lane
test/                three harnesses, below
```

## Protocol

One WebSocket at `/ws`, JSON both ways, `t` is the message type.

Client → server: `hello` `rename` `avatar` `equip` `boards.get` `profile.get` `friend.add` `friend.accept` `friend.decline` `friend.remove` `friend.invite` `room.create` `room.join` `room.leave` `room.team` `room.start` `room.rematch` `choose` `progress` `done` `forfeit` `ping`

Server → client: `welcome` `profile` `friends` `boards` `room` `progress` `invite` `toast` `error` `pong`

`room` carries the entire room state including its phase (`lobby` → `select` → `flip`/`tally` → `countdown` → `play` → `round` → `over`). The client is a pure function of that message; it decides nothing.

## Adding a minigame

Implement two pure-ish functions and register it:

```js
def({
  id: 'my-game', name: 'My Game', icon: '◆', blurb: 'One line of rules.',
  build: function (rng, level) { return {...}; },   // seeded, no DOM
  render: function (ui, data, api) { ... }          // ui = {prompt, board}; api = {solve(), miss(el)}
});
```

`build` must be a pure function of the seed — that is what makes the match fair. `render` calls `api.solve()` exactly once when the puzzle is correct and `api.miss(el)` for a wrong tap. Then:

1. add a colour identity and a poster to `IDENT` / `POSTER` in `js/art.js`,
2. add an entry to `CATALOG` in `server/thinkoff.py` with the win threshold.

Layout, timing, scoring, colour and the whole match flow come for free.

## Tests

```
python3 test/server_test.py
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc test/headless.js
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc test/render.js
```

Run from the project root. 122 + 16392 + 71 checks.

- **`test/server_test.py`** drives the match engine directly with the phase timers under manual control: the coin lands on both sides across 60 flips and only ever on a game somebody proposed; a majority vote wins and a 2–2 tie reaches both tied games across 40 breaks; the lower *combined* time wins a team round even when the losing side has the single fastest player; a round win writes nothing and only `finish_match` writes a win; a forfeit costs the quitter and leaves the opponent's record byte-identical; locked games are refused; badges are season-stamped and survive rollover. It also parses `js/games.js` and fails if the client and the server disagree about which games exist — adding one to a single side is otherwise a silent bug.
- **`test/headless.js`** stubs a minimal DOM and checks seeded determinism plus per-game puzzle invariants across 300 seeds: Sum Pair has exactly one valid pair, Truth Grid exactly one consistent solution, Mirror Match's answer really is the mirror, Order Up is strictly sorted, Twin Tiles has exactly one duplicated pattern, Ink Test's word never names its own ink, Series' answer actually continues its rule, Arrow Hop's trail stays on the board and ends where the answer says, Spin Match's answer is a rotation and no decoy is, and both of Scales' clues balance. Then a full render-and-solve of every game at every difficulty — including that a wrong tap misses rather than ends the puzzle — the solo store's rules, and that art is deterministic and every game has a distinct colour.
- **`test/render.js`** runs the real UI modules against a DOM stub and pushes every server phase through the router — lobby, both selection mechanisms, coin, tally, countdown, all six games in play, round results, four match endings, and the whole solo lane — failing on any throw. It is the cheap substitute for clicking through the app by hand.

## Known limits

- **Times are measured client-side.** The server clamps them (nobody solves five puzzles in 600ms), owns the seeds and the ordering, and is the only thing that writes to the record — but a determined cheat could still under-report a time. Closing that properly means validating solves server-side, and the seam is already there: `build()` is a pure function of a seed the server already knows.
- **`server/data.json` is the whole database.** Fine for a circle of friends; swap out `Database` if it outgrows that.
- **One process, one thread per connection.** Comfortable for dozens of concurrent rooms, not thousands.
