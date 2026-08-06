# Thinkoff

Live logic duels between friends, over the network. Wins are the only currency — they accumulate, they are never spent.

```
python3 server/thinkoff.py
```

Open the address it prints. It serves the client and runs the match engine on the same port. No pip, no npm, no build step, no dependencies — Python 3 standard library and vanilla JS.

To play with someone on your Wi-Fi, give them the LAN address the server prints. To play with someone anywhere, put it behind any tunnel or host (`ssh -R`, ngrok, a small VPS); it speaks plain HTTP + WebSocket on one port and needs nothing else.

---

## Accounts

**An account is a username and a password, and it lives on the server.** Wins, streaks, unlocks, friends and your friend code are stored against it — so a cleared browser, a new phone or a reinstall costs you nothing but a sign-in.

The client keeps a session token in `localStorage` purely so a refresh mid-match walks straight back into your seat. It is a shortcut into an account that already exists here; it is never the account itself. Losing it means signing in again, nothing more.

| | |
|---|---|
| Usernames | 2–16 characters, unique case-insensitively, and what everyone sees |
| Passwords | 6 characters minimum, hashed with PBKDF2-HMAC-SHA256 (120k iterations, per-account salt) |
| Sessions | a 24-byte random token; changing your password mints a new one, which signs out every other device |
| Brute force | six wrong guesses on a name closes it for a minute |

Accounts created before passwords existed keep working — they resume from their stored token, and the app nags them to claim a password until they do, after which they travel like any other.

## Announcements

One account holds the megaphone. From **Announcements** in the hub it can post either:

- **to everyone** — it appears at the top of every player's hub, including players who sign in later, until each of them dismisses it;
- **to one player** — addressed by name, friend code, or picked off the directory of every account.

Recipients get it live if they are online and on sign-in if they are not. Dismissal is per player. The owner sees a log of everything posted and can delete any of it, which pulls it out of every inbox.

**Who the owner is:** whoever created the first account on the instance. To pin it explicitly — worth doing if the data file has ever been wiped and recreated — set `THINKOFF_OWNER` to your username. Nobody else can post, and the server enforces that, not the client.

## Hosting it

The repo carries a `render.yaml` blueprint, but the settings matter more than the file — any host works if you give it these three:

| Setting | Value |
|---|---|
| Language / runtime | **Python 3** (not Node — there is no `package.json` and never will be) |
| Build command | `pip install -r requirements.txt` (installs nothing; the manifest is empty on purpose) |
| Start command | `python server/thinkoff.py` |

The server reads `$PORT` and binds `0.0.0.0`, so it needs no arguments. WebSockets go over the same port as the page, and the client picks `wss://` automatically when the page is served over HTTPS.

**One caveat worth knowing before you invite anyone:** most free tiers give a web service an *ephemeral* filesystem, so `server/data.json` — every account, password hash, friend code and win — is wiped on each deploy and each spin-down after idling. Now that accounts are the point, that is the difference between a game and a demo. A persistent disk is the obvious fix and a paid feature almost everywhere, so there is a free one too:

| Where the record lives | Set | Notes |
|---|---|---|
| A file (default) | `THINKOFF_DATA` | A path. Durable only if the filesystem is. |
| A hosted key-value store | `THINKOFF_KV_URL` + `THINKOFF_KV_TOKEN` | Free, and survives a host with no disk at all. |

The key-value path speaks the Upstash Redis REST shape — `GET /get/<key>`, `POST /set/<key>`, bearer token — which is a plain HTTPS call, so it needs no driver and `requirements.txt` stays empty. Make a free database at [upstash.com](https://upstash.com), copy the REST URL and token in, and the accounts stop belonging to the container. `THINKOFF_KV_KEY` renames the key if you want two instances in one database.

The whole record is one value, rewritten on change — writes are coalesced over a second rather than fired per win, and a `SIGTERM` flushes before the process goes. If the store cannot be read at startup the server **refuses to start** rather than coming up empty: an empty record would hand the next person to sign up somebody else's name and then overwrite everyone behind them.

Also: passwords travel in the WebSocket frame, so put a hosted instance behind HTTPS. Every managed host does this for you; a raw `python server/thinkoff.py` on the open internet does not.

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

## Leaderboards

Four boards — all-time, this week, this season, longest streak — and each one carries **your own standing**, pinned above the table: your rank, your value, and how many players you are being ranked against. The visible table is the top 25; the point of `you` is the player sitting at 140th, who otherwise opens a leaderboard and learns nothing about themselves.

The weekly board resets every Monday and the streak board rewards peak form, so a player with 90 wins from 100 matches has boards to top even while someone with 400 from 800 owns the all-time list.

## The screens

```
title      the front door — sign in, create an account, or go straight to solo
login / register / account
hub        one identity card, three ways to start a match, six labelled tiles
friends · join by code · leaderboard · collection · announcements · how to play
lobby → select → flip/tally → countdown → play → round → over
solo       practice and the daily challenge, no account required
```

Every screen that is not the hub opens with the same bar — back button, title, one line of context — and every one of them wires that back button. Every list has an empty state, every form the same label/hint anatomy.

## The seven decisions

| # | Decision | Where it lives |
|---|---|---|
| 1 | Coin flip at two players, vote at three or more | `server/thinkoff.py` — `Room.close_select()` |
| 2 | Four boards, each carrying the viewer's own rank | `server/thinkoff.py` — `boards()` |
| 3 | Solo is a separate track that cannot reach the record | `js/store.js` (localStorage only) |
| 4 | One universal win rule: same seeded puzzles, fastest total | `js/rng.js`, the `build(rng, level)` contract in `js/games.js` |
| 5 | Forfeit = loss for the quitter, **no win for the opponent** | `server/thinkoff.py` — `award_forfeit()`, `Room.remove()` |
| 6 | Limited editions need N wins **inside a season window**, then they're gone | `server/thinkoff.py` — `claim_limited()`, 28-day seasons |
| 7 | Square core play area, chrome reflows around it | `css/style.css` — `.stage` / `.play-wrap` / `.play` |

**On #3:** solo is not merely *policed*, it is *unreachable*. Practice and the daily challenge live in `localStorage` on the client, and the client has no way to write a win — the server only ever increments one from `Room.finish_match()`. There is no code path from a solo run to the leaderboard to audit.

**On #5:** this is the rule that protects the leaderboard. A quit costs the quitter a loss and pays nobody, so friends cannot hand wins to each other. A *dropped connection* is not the same thing as a quit: you get 25 seconds to reconnect (`DROP_GRACE_SECONDS`) and walk back into your seat before the loss lands.

**On #7:** the layout is `[chrome][square play area][chrome]`. Portrait stacks the chrome above and below, landscape moves it left and right. The square is sized with `100cqmin` and never changes shape, so every minigame is written once against a square.

## Colour and art

There are no image files. Everything is generated:

- **Each game owns a two-stop gradient** (`js/art.js` → `IDENT`) plus a hand-drawn SVG poster of what its puzzle looks like. The identity flows through `--ga` / `--gb` into the game's card, its poster, the countdown, the tiles you tap and the round-result banner — so a match reads as a sequence of colours rather than twenty-four grey screens.
- **Avatars are seeded SVG**: a mirrored 5×5 identicon over a gradient, deterministic from one integer, so the same player wears the same face on every device without the server shipping an image. Tap yours to reroll it.
- The **coin** is a real 3D CSS flip with both players' avatars on its faces; the spin count comes down the wire so every screen lands on the same side at the same moment.
- Confetti on a win, an animated aurora backdrop, and six unlockable themes (`core`, `ember`, `neon`, `aqua`, `mono`, `sand`).

## Games

Four are unlocked from the start; the rest are proof-of-achievement unlocks. Gating is enforced **on the server** — `Room.pool()` is the union of what everyone in the room has earned, so a veteran can show a rookie something new, and a patched client still cannot pick a game nobody has unlocked.

Twenty-four games, on a ladder that keeps unlocking for the first 55 wins.

| Game | Reads | Unlocks at |
|---|---|---|
| Odd Tile — one tile is a shade off | perception | start |
| Sum Pair — exactly one pair hits the target | arithmetic | start |
| Order Up — tap every number, smallest to largest | sequencing | start |
| Twin Tiles — exactly two tiles match, find the pair | scanning | start |
| Count Up — how many of that shape are on the board | counting | 2 wins |
| Next Glyph — the pattern turns and counts | pattern | 3 wins |
| Spot the Change — two grids, one cell apart | comparison | 4 wins |
| Ink Test — tap the ink colour, never the word | interference | 5 wins |
| Quick Math — one line of arithmetic, four answers | calculation | 6 wins |
| Series — four numbers, one rule, what comes fifth | reasoning | 8 wins |
| Mirror Match — flip the pattern left-to-right in your head | spatial | 10 wins |
| Grid Ref — read the coordinate, tap the square | coordinates | 12 wins |
| Odd One Out — three cards agree, one breaks the rule | categorisation | 14 wins |
| Arrow Hop — start on the ring and follow the arrows | tracking | 15 wins |
| Set Match — two conditions at once, one tile satisfies both | set logic | 18 wins |
| Spin Match — same shape turned; reflections don't count | rotation | 20 wins |
| Clock Read — read the hands | dials | 22 wins |
| Truth Grid — exactly one speaker lies | deduction | 25 wins |
| Fractions — four bars, which is biggest | proportion | 28 wins |
| Flash Grid — the pattern shows for a moment, then pick it out | memory | 30 wins |
| Scales — two balanced scales fix every weight | inference | 35 wins |
| Cipher — a key turns symbols into digits, decode the row | substitution | 40 wins |
| Anagram — the letters are shuffled, which word do they make | language | 45 wins |
| Logic Chain — a chain of comparisons fixes the order | ordering | 55 wins |

They're deliberately spread across different faculties, because a duel where every game rewards the same knack is really one game played five times. Ink Test punishes reading; Scales punishes guessing; Arrow Hop punishes losing your place; Flash Grid punishes looking away. Difficulty also climbs *within* a round — the five puzzles run from level 0 to level 4, so grids grow, shades narrow, decoys crowd the answer and rules gain a second step.

Plus titles (1/10/30/75/150 wins), themes (5/15/25/40/60 wins), and two season badges (15 and 40 wins **within** the current season).

In solo, nothing is locked — it is the onboarding funnel, so you learn a game there before you meet it in a match.

## Layout of the code

```
render.yaml          deploy blueprint — Python runtime, empty build, $PORT start
requirements.txt     deliberately empty; it exists so hosts detect Python
server/thinkoff.py   HTTP + WebSocket server, accounts, friends, rooms, match engine,
                     announcements, the record
server/data.json     created on first run — accounts and results (gitignored; override
                     with $THINKOFF_DATA)
index.html
css/style.css        themes, the square-play-area rule, every component
js/rng.js            seeded generation — the reason a match is fair
js/art.js            colour identities, SVG posters, avatars, coin, confetti, icons
js/ui.js             page frame, form fields, empty states, and the one play surface
js/games.js          the twenty-four minigames
js/store.js          localStorage — solo only, structurally cannot reach the record
js/net.js            the socket: register, login, reconnect and resume into your seat
js/online.js         title, accounts, friends, lobby, flip/vote, live match, results,
                     leaderboards, announcements
js/app.js            router + the solo lane + how to play
test/                three harnesses, below
```

## Protocol

One WebSocket at `/ws`, JSON both ways, `t` is the message type.

Client → server, before signing in: `register` `login` `hello`
Client → server, after: `rename` `password.set` `avatar` `equip` `boards.get` `profile.get` `friend.add` `friend.accept` `friend.decline` `friend.remove` `friend.invite` `announce.get` `announce.send` `announce.dismiss` `announce.delete` `room.create` `room.join` `room.leave` `room.team` `room.start` `room.rematch` `choose` `progress` `done` `forfeit` `ping`

Server → client: `welcome` `profile` `token` `friends` `boards` `announcements` `announce.log` `room` `progress` `invite` `toast` `error` `pong`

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
2. add an entry to `CATALOG` in `server/thinkoff.py` with the win threshold, in ascending order,
3. add a branch (or a row in `OPTION_ROW`) to `test/headless.js` — a game with no play-through branch fails the suite rather than going quietly untested.

Layout, timing, scoring, colour and the whole match flow come for free.

## Tests

```
python3 test/server_test.py
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc test/headless.js
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc test/render.js
```

Run from the project root. 224 + 31608 + 109 checks.

- **`test/server_test.py`** drives the match engine and the protocol directly, with the phase timers under manual control. The match rules: the coin lands on both sides across 60 flips and only ever on a game somebody proposed; a majority vote wins and a 2–2 tie reaches both tied games across 40 breaks; the lower *combined* time wins a team round even when the losing side has the single fastest player; a round win writes nothing and only `finish_match` writes a win; a forfeit costs the quitter and leaves the opponent's record byte-identical; locked games are refused; badges are season-stamped and survive rollover. The accounts: a password is never stored in the clear and never echoed back, a fresh connection with no token reaches the same record, a bad name and a bad password are indistinguishable, a changed password invalidates the old token, a legacy account can claim one, a burst of wrong guesses is throttled, and a login against an *empty* record says the record was reset rather than throttling someone whose password was always right. The boards: every player gets their own rank, an unranked player gets a row anyway, and a long board is trimmed with the total reported. The announcements: only the owner can post, a private note reaches exactly one inbox, dismissal is per player, deletion clears every inbox, and `THINKOFF_OWNER` moves the megaphone. It also parses `js/games.js` and fails if the client and the server disagree about which games exist.
- **`test/headless.js`** stubs a minimal DOM and checks seeded determinism plus per-game puzzle invariants across 300 seeds — for every one of the 24 games. Sum Pair has exactly one valid pair; Truth Grid exactly one consistent solution; Odd One Out has exactly one property that splits three-to-one, so there is never a second defensible answer; Set Match has exactly one tile satisfying both halves; Quick Math's printed sum is evaluated and must equal its answer; Grid Ref's label and square agree, rows counted from the bottom; Flash Grid's decoys all have the same number of lit cells, so it stays a memory test rather than a counting one; Cipher's key really decodes to the answer; Anagram's letters are the word shuffled and never already it; Logic Chain's facts are closed transitively and must fix exactly one extreme. Then a full render-and-solve of every game at every difficulty — including that a wrong tap misses rather than ends the puzzle — the solo store's rules, and that art is deterministic and every game has a distinct colour.
- **`test/render.js`** runs the real UI modules against a DOM stub and pushes every screen through the router — title, sign-in, create-account, hub with and without announcements, the account screen, the owner's composer in every state (and a non-owner being turned away), all four boards including an empty one and an unranked player, lobby, both selection mechanisms, coin, tally, countdown, all twenty-four games in play, round results, four match endings, and the whole solo lane — failing on any throw. It is the cheap substitute for clicking through the app by hand.

## Known limits

- **Times are measured client-side.** The server clamps them (nobody solves five puzzles in 600ms), owns the seeds and the ordering, and is the only thing that writes to the record — but a determined cheat could still under-report a time. Closing that properly means validating solves server-side, and the seam is already there: `build()` is a pure function of a seed the server already knows.
- **One JSON blob is the whole database**, rewritten on every change, in a file or a key-value row. Fine for a circle of friends; swap out `Database` if it outgrows that.
- **There is no password reset.** No email address is collected, so there is nobody to send one to. Whoever runs the server can set one by hand — stop it first, or the running process will write the old record back over you:

  ```
  THINKOFF_DATA=/path/to/data.json python3 -c "
  import sys; sys.path.insert(0, 'server'); import thinkoff as t
  p = t.DB.by_name('TheUsername'); p['pw'] = t.hash_password('temporary1')
  t.DB.save(); print('reset', p['name'])"
  ```

  Then start the server again and have them sign in with `temporary1` and change it. Clearing `pw` instead does *not* work: a passwordless account can only be resumed from a browser that still holds its session token.
- **One process, one thread per connection.** Comfortable for dozens of concurrent rooms, not thousands.
