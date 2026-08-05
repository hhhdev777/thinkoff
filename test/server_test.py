#!/usr/bin/env python3
"""Match-engine tests.

The server owns every decision that can move the leaderboard, so this drives
Room directly -- no sockets -- and asserts the rules that matter:

  * two players -> coin flip between the two proposals,
  * three or more -> vote, majority wins, a tie goes to the coin,
  * fastest total takes the round; teams add their times together,
  * only finishing a match writes a win,
  * a forfeit costs the quitter and gives the opponent nothing,
  * locked games cannot be chosen, season badges are stamped with their season.

    python3 test/server_test.py
"""

import os
import re
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import thinkoff as TK                                              # noqa: E402

CHECKS = [0, 0]        # [run, failed]


def ok(cond, msg):
    CHECKS[0] += 1
    if not cond:
        CHECKS[1] += 1
        print("FAIL: " + msg)


def throws(fn, msg):
    try:
        fn()
    except ValueError:
        return ok(True, msg)
    ok(False, msg)


# --------------------------------------------------------------------------
# harness: a scratch database and manual control over the phase timers
# --------------------------------------------------------------------------
PENDING = []


def fake_after(self, seconds, fn):
    self.deadline = TK.now_ms() + int(seconds * 1000)
    PENDING.append(fn)


def step():
    """Fire the phase transition the server would have fired on a timer."""
    if PENDING:
        PENDING.pop()()


def reset_db():
    fd, path = tempfile.mkstemp(suffix=".json")
    os.close(fd)
    os.unlink(path)
    TK.DB = TK.Database(path)
    TK.HUB.rooms.clear()
    del PENDING[:]


TK.Room.after = fake_after
TK.Room.cancel_timer = lambda self: None


def mk(name, wins=0):
    p = TK.DB.create_player(name)
    p["wins"] = wins
    return p


def room_with(*players, **kw):
    r = TK.Room(players[0], kw.get("mode", "ffa"))
    TK.HUB.rooms[r.code] = r
    for p in players[1:]:
        r.add(p)
    return r


def finish(room, times):
    """times: {pid: ms}. Everyone reports, which closes the round."""
    for pid, ms in times.items():
        room.submit_done(pid, ms, 0)


# --------------------------------------------------------------------------
# 1. two players -> coin flip
# --------------------------------------------------------------------------
reset_db()
a, b = mk("Ada"), mk("Bo")
r = room_with(a, b)
ok(r.view()["selectMode"] == "flip", "two players should use the coin")
r.start_match(a["id"])
ok(r.phase == "select", "start_match should open selection, got " + r.phase)

r.submit_choice(a["id"], "odd-tile")
ok(r.phase == "select", "one proposal in should not close selection")
r.submit_choice(b["id"], "sum-pair")
ok(r.phase == "flip", "both proposals in should flip the coin, got " + r.phase)
ok(r.game_id in ("odd-tile", "sum-pair"), "the coin must land on one of the two proposals")
ok(r.flip["winner"] in (0, 1), "coin winner must be a side")
ok(r.flip["faces"][r.flip["winner"]]["game"] == r.game_id, "the winning face must own the chosen game")
ok(r.flip["agreed"] is False, "different proposals are not an agreement")

# the coin is a real coin: over many rounds both sides come up
sides = set()
for _ in range(60):
    r2 = room_with(mk("x%d" % _), mk("y%d" % _))
    r2.start_match(r2.seats[0].pid)
    r2.submit_choice(r2.seats[0].pid, "odd-tile")
    r2.submit_choice(r2.seats[1].pid, "sum-pair")
    sides.add(r2.flip["winner"])
ok(sides == {0, 1}, "the coin only ever landed on one side across 60 flips")

# matching proposals skip the argument but still play the game
reset_db()
a, b = mk("Ada"), mk("Bo")
r = room_with(a, b)
r.start_match(a["id"])
r.submit_choice(a["id"], "order-up")
r.submit_choice(b["id"], "order-up")
ok(r.game_id == "order-up" and r.flip["agreed"] is True, "agreed picks should play without a contest")

# --------------------------------------------------------------------------
# 2. the round: fastest total wins, and only a finished match writes a win
# --------------------------------------------------------------------------
step()                                        # flip -> countdown
ok(r.phase == "countdown", "flip should lead to a countdown, got " + r.phase)
ok(len(r.seeds) == TK.ROUNDS_PER_GAME, "a round must mint one seed per puzzle")
ok(len(set(r.seeds)) == TK.ROUNDS_PER_GAME, "puzzle seeds must all differ")
step()                                        # countdown -> play
ok(r.phase == "play", "countdown should lead to play, got " + r.phase)

seeds_r1 = list(r.seeds)
finish(r, {a["id"]: 9000, b["id"]: 12000})
ok(r.phase == "round", "everyone done should close the round, got " + r.phase)
ok(r.result["winnerId"] == a["id"], "the faster player must take the round")
ok(r.seat(a["id"]).score == 1 and r.seat(b["id"]).score == 0, "round score")
ok(TK.DB.by_id(a["id"])["wins"] == 0, "a round win must not write a lifetime win")

step()                                        # round -> select (round 2)
ok(r.phase == "select" and r.round == 2, "the match should roll into round two")
r.submit_choice(a["id"], "odd-tile")
r.submit_choice(b["id"], "odd-tile")
step(); step()                                # flip -> countdown -> play
ok(r.seeds != seeds_r1, "round two must not replay round one's boards")
finish(r, {a["id"]: 8000, b["id"]: 11000})
step()                                        # round -> finish_match (2-0)
ok(r.phase == "over", "two round wins should end a best-of-three, got " + r.phase)

ada, bo = TK.DB.by_id(a["id"]), TK.DB.by_id(b["id"])
ok(ada["wins"] == 1 and ada["duels"] == 1 and ada["streak"] == 1, "the match winner banks exactly one win")
ok(bo["wins"] == 0 and bo["losses"] == 1, "the loser must gain nothing")
ok(r.summary["standings"][0]["id"] == a["id"], "standings order")

# --------------------------------------------------------------------------
# 3. forfeit: a loss for the quitter, nothing for anyone else (#5)
# --------------------------------------------------------------------------
reset_db()
a, b = mk("Ada"), mk("Bo")
r = room_with(a, b)
r.start_match(a["id"])
r.remove(b["id"])
ok(TK.DB.by_id(b["id"])["losses"] == 1, "a quitter must take the loss")
ok(TK.DB.by_id(b["id"])["forfeits"] == 1, "a quitter's forfeit must be counted")
ok(TK.DB.by_id(a["id"])["wins"] == 0, "a forfeit must not award the opponent a win")
ok(TK.DB.by_id(a["id"])["duels"] == 0, "a forfeit must not even count as a duel for the opponent")
ok(r.phase == "over" and r.summary["aborted"] is True, "a two-player match cannot continue alone")

# a streak survives an opponent walking out, because nothing was awarded
reset_db()
a, b = mk("Ada"), mk("Bo")
TK.award_win(TK.DB.by_id(a["id"]))
before = dict(TK.DB.by_id(a["id"]))
r = room_with(a, b)
r.start_match(a["id"])
r.remove(b["id"])
after = TK.DB.by_id(a["id"])
ok(after["wins"] == before["wins"] and after["streak"] == before["streak"],
   "an opponent's forfeit changed the record")

# --------------------------------------------------------------------------
# 4. three or more -> vote
# --------------------------------------------------------------------------
reset_db()
p = [mk("P%d" % i) for i in range(3)]
r = room_with(*p)
ok(r.view()["selectMode"] == "vote", "three players should vote")
r.start_match(p[0]["id"])
r.submit_choice(p[0]["id"], "odd-tile")
r.submit_choice(p[1]["id"], "odd-tile")
ok(r.phase == "select", "the vote must stay open until everyone has voted")
r.submit_choice(p[2]["id"], "sum-pair")
ok(r.phase == "tally", "a full vote should tally, got " + r.phase)
ok(r.game_id == "odd-tile", "the majority pick must win the vote")
ok(r.tally_info["counts"] == {"odd-tile": 2, "sum-pair": 1}, "vote counts")
ok(r.tally_info["tie"] is False, "a 2-1 vote is not a tie")

# a tied vote falls back to the coin, and only between the tied games
reset_db()
p = [mk("Q%d" % i) for i in range(4)]
picked = set()
for _ in range(40):
    reset_db()
    p = [mk("Q%d" % i) for i in range(4)]
    r = room_with(*p)
    r.start_match(p[0]["id"])
    r.submit_choice(p[0]["id"], "odd-tile")
    r.submit_choice(p[1]["id"], "odd-tile")
    r.submit_choice(p[2]["id"], "sum-pair")
    r.submit_choice(p[3]["id"], "sum-pair")
    ok(r.tally_info["tie"] is True, "a 2-2 vote is a tie")
    picked.add(r.game_id)
ok(picked == {"odd-tile", "sum-pair"}, "a tie break must reach both tied games, got %s" % picked)

# four-way free-for-all: fastest of everyone takes the round
reset_db()
p = [mk("R%d" % i) for i in range(4)]
r = room_with(*p)
r.start_match(p[0]["id"])
for x in p:
    r.submit_choice(x["id"], "odd-tile")
step(); step()
finish(r, {p[0]["id"]: 9000, p[1]["id"]: 4000, p[2]["id"]: 7000, p[3]["id"]: 12000})
ok(r.result["winnerId"] == p[1]["id"], "the fastest of four must take the round")
ok([row["id"] for row in r.result["rows"]] ==
   [p[1]["id"], p[2]["id"], p[0]["id"], p[3]["id"]], "rows must be sorted by time")

# --------------------------------------------------------------------------
# 5. teams: combined time decides, and every winner banks a win
# --------------------------------------------------------------------------
reset_db()
t = [mk("T%d" % i) for i in range(4)]
r = room_with(*t, mode="teams")
r.seat(t[0]["id"]).team = 0
r.seat(t[1]["id"]).team = 0
r.seat(t[2]["id"]).team = 1
r.seat(t[3]["id"]).team = 1
r.start_match(t[0]["id"])
for x in t:
    r.submit_choice(x["id"], "odd-tile")
step(); step()
# team 0 has the single fastest player but the slower pair -- the pair must win
finish(r, {t[0]["id"]: 1000, t[1]["id"]: 30000, t[2]["id"]: 9000, t[3]["id"]: 9000})
ok(r.result["winTeam"] == 1, "the lower combined time must take the team round")
ok(r.team_score == [0, 1], "team score")
ok(r.seat(t[2]["id"]).score == 1 and r.seat(t[0]["id"]).score == 0, "team members share the round")

step()
for x in t:
    r.submit_choice(x["id"], "sum-pair")
step(); step()
finish(r, {t[0]["id"]: 9000, t[1]["id"]: 9000, t[2]["id"]: 1000, t[3]["id"]: 1000})
step()
ok(r.phase == "over", "2-0 should close a team match, got " + r.phase)
ok(TK.DB.by_id(t[2]["id"])["wins"] == 1 and TK.DB.by_id(t[3]["id"])["wins"] == 1,
   "both members of the winning side must bank the win")
ok(TK.DB.by_id(t[0]["id"])["wins"] == 0 and TK.DB.by_id(t[0]["id"])["losses"] == 1,
   "the losing side takes the loss")
ok(sum(1 for s in r.summary["standings"] if s["won"]) == 2,
   "a team summary should mark both winners")

# an empty side cannot start
reset_db()
u = [mk("U%d" % i) for i in range(2)]
r = room_with(*u, mode="teams")
r.seat(u[0]["id"]).team = 0
r.seat(u[1]["id"]).team = 0
throws(lambda: r.start_match(u[0]["id"]), "a team match with an empty side must not start")

# --------------------------------------------------------------------------
# 6. unlock gating lives on the server, not in the client
# --------------------------------------------------------------------------
reset_db()
rookie, vet = mk("Rook"), mk("Vet", wins=12)          # 12 wins = Mirror Match, not Truth Grid
r = room_with(rookie, vet)
ok("truth-grid" not in r.pool(), "25-win game leaked into a pool nobody has earned")
ok("mirror-match" in r.pool(), "the veteran's unlocks should widen the shared pool")
r.start_match(rookie["id"])
throws(lambda: r.submit_choice(rookie["id"], "truth-grid"), "a locked game must be refused")
r.submit_choice(rookie["id"], "mirror-match")
ok(r.seat(rookie["id"]).proposal == "mirror-match", "a pooled game must be accepted")

ok(TK.games_for(TK.DB.by_id(rookie["id"])) == TK.FREE_GAMES, "a new player starts on the free games")
ok(len(TK.FREE_GAMES) == 4, "four games should be unlocked from the start")
ok("arrow-hop" not in r.pool(), "a 15-win game leaked into a 12-win pool")
ok("ink-test" in r.pool() and "series" in r.pool(), "the veteran's mid-ladder unlocks should be in the pool")

# the unlock ladder should climb without gaps or ties that waste a rung
thresholds = [it["wins"] for it in TK.CATALOG if it["kind"] == "game"]
ok(thresholds == sorted(thresholds), "the game catalog is not in unlock order: %s" % thresholds)
ok(len(TK.GAME_IDS) == len(set(TK.GAME_IDS)), "duplicate game id in the catalog")

# the client and the server must agree on which games exist -- adding one to
# js/games.js and forgetting server/thinkoff.py silently makes it unpickable
GAMES_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "js", "games.js")
with open(GAMES_JS, encoding="utf-8") as fh:
    client_ids = re.findall(r"^\s*id: '([a-z-]+)', name:", fh.read(), re.M)
ok(sorted(client_ids) == sorted(TK.GAME_IDS),
   "client/server game lists differ:\n  only in js/games.js: %s\n  only in the catalog: %s"
   % (sorted(set(client_ids) - set(TK.GAME_IDS)), sorted(set(TK.GAME_IDS) - set(client_ids))))

# --------------------------------------------------------------------------
# 7. the economy: thresholds, streaks, season-stamped badges (#1, #2, #6)
# --------------------------------------------------------------------------
reset_db()
e = mk("Eco")
gained = []
for _ in range(3):
    gained = TK.award_win(TK.DB.by_id(e["id"]))
ok(TK.DB.by_id(e["id"])["wins"] == 3, "win count")
ok(any(g["item"]["id"] == "next-glyph" for g in gained), "3 wins should unlock Next Glyph")
ok("next-glyph" in TK.games_for(TK.DB.by_id(e["id"])), "the unlock should be usable")
ok(TK.DB.by_id(e["id"])["bestStreak"] == 3, "best streak")
TK.award_loss(TK.DB.by_id(e["id"]))
ok(TK.DB.by_id(e["id"])["streak"] == 0, "a loss resets the live streak")
ok(TK.DB.by_id(e["id"])["bestStreak"] == 3, "best streak must survive a loss")

pl = TK.DB.by_id(e["id"])
pl["season"]["wins"] = 14
ok(not TK.claim_limited(pl), "the sigil must not land at 14 season wins")
pl["season"]["wins"] = 15
got = TK.claim_limited(pl)
ok(len(got) == 1 and got[0]["item"]["id"] == "sigil", "the sigil should land at 15 season wins")
key = list(pl["limited"].keys())[0]
ok(key == "sigil@" + TK.season_key(), "a badge must be stamped with its season, got " + key)
ok(not TK.claim_limited(pl), "a badge must not be handed out twice")
pl["season"] = {"key": "S-old", "wins": 0}
TK.DB.sync(pl)
ok(pl["season"]["wins"] == 0, "a season rollover zeroes the window")
ok(TK.owns(pl, TK.CATALOG[-2]), "an earned badge must survive the rollover")

# the weekly board is its own bucket
pl["week"] = {"key": "1999-W01", "wins": 99}
TK.DB.sync(pl)
ok(pl["week"]["wins"] == 0, "a week rollover zeroes the weekly board")

ok(TK.week_key().count("-W") == 1 and len(TK.week_key()) == 8, "week key shape: " + TK.week_key())
ok(TK.season_key().startswith("S"), "season key shape")
ok(0 <= TK.season_days_left() <= TK.SEASON_DAYS, "season days left in range")

# --------------------------------------------------------------------------
# 8. friends
# --------------------------------------------------------------------------
reset_db()
f1, f2 = mk("Friend1"), mk("Friend2")
ok(TK.DB.by_code(f1["code"])["id"] == f1["id"], "friend code lookup")
ok(len(f1["code"]) == 6 and f1["code"] != f2["code"], "friend codes must be unique six characters")
f2["requests"].append(f1["id"])
f1["sent"].append(f2["id"])
view = TK.friends_view(f2)
ok(len(view["requests"]) == 1 and view["requests"][0]["id"] == f1["id"], "incoming request should show")
ok(TK.friends_view(f1)["sent"][0]["id"] == f2["id"], "outgoing request should show as pending")

# --------------------------------------------------------------------------
# 9. a dropped player mid-match does not hand out wins either
# --------------------------------------------------------------------------
reset_db()
d = [mk("D%d" % i) for i in range(3)]
r = room_with(*d)
r.start_match(d[0]["id"])
r.remove(d[2]["id"])
ok(r.phase == "select", "a three-player match should continue with two, got " + r.phase)
ok(TK.DB.by_id(d[2]["id"])["forfeits"] == 1, "the leaver forfeits")
ok(TK.DB.by_id(d[0]["id"])["wins"] == 0, "the remaining players gain nothing from a walkout")
ok(len(r.live()) == 2 and r.view()["selectMode"] == "flip",
   "a three-way that drops to two should switch to the coin")

print(("FAILED %d/%d checks" % (CHECKS[1], CHECKS[0])) if CHECKS[1]
      else ("PASS %d checks" % CHECKS[0]))
sys.exit(1 if CHECKS[1] else 0)
