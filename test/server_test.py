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

import json
import os
import re
import sys
import tempfile
from unittest.mock import patch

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
    TK.DB = TK.Database(TK.FileStore(path))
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
    """times: {pid: elapsed server ms}. Everyone finishes the round."""
    run_id = room.seeds[0]
    for pid, ms in times.items():
        for idx in range(1, TK.ROUNDS_PER_GAME + 1):
            room.set_progress(pid, run_id, idx)
        with patch.object(TK, "monotonic_ms", return_value=room.started_at + ms):
            room.submit_done(pid, run_id, 0)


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
run_id = seeds_r1[0]
r.set_progress(a["id"], run_id, TK.ROUNDS_PER_GAME)
ok(r.seat(a["id"]).progress == 0, "a progress message cannot skip puzzles")
throws(lambda: r.submit_done(a["id"], run_id, 0), "an unfinished player cannot submit a time")
for idx in range(1, TK.ROUNDS_PER_GAME + 1):
    r.set_progress(a["id"], run_id, idx)
throws(lambda: r.submit_done(a["id"], run_id, -1), "negative misses must be rejected")
throws(lambda: r.submit_done(a["id"], run_id, True), "misses must be an integer count")
with patch.object(TK, "monotonic_ms", return_value=r.started_at + 9000), \
     patch.object(TK, "now_ms", return_value=-1234):
    r.submit_done(a["id"], run_id, 1)
ok(r.seat(a["id"]).ms == 12000, "the score uses monotonic elapsed time plus one miss penalty")
r.submit_done(a["id"], run_id, 0)
ok(r.seat(a["id"]).ms == 12000, "a duplicate cannot replace the recorded time or penalty")
finish(r, {b["id"]: 13000})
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
r.set_progress(a["id"], run_id, 1)
r.submit_done(a["id"], run_id, 0)
ok(r.seat(a["id"]).progress == 0 and r.seat(a["id"]).ms is None,
   "round one messages must not affect round two")
finish(r, {a["id"]: 8000, b["id"]: 11000})
r.finish_round()
ok(r.seat(a["id"]).score == 2, "repeated round finalization must not award another point")
step()                                        # round -> finish_match (2-0)
ok(r.phase == "over", "two round wins should end a best-of-three, got " + r.phase)
r.finish_match()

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
ok(len(client_ids) == 24, "all 24 puzzles must remain available")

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


# --------------------------------------------------------------------------
# 10. accounts: a name and a password, held here
#
# This is the whole point of the rewrite -- a record has to survive a cleared
# browser, so the client's token can only ever be a shortcut back into an
# account that already exists on this side.
# --------------------------------------------------------------------------
class FakeConn:
    """Collects what the server would have written to a socket."""

    def __init__(self):
        self.sent = []

    def send_json(self, obj):
        self.sent.append(obj)

    def last(self, kind):
        for m in reversed(self.sent):
            if m.get("t") == kind:
                return m
        return None

    def kinds(self):
        return [m.get("t") for m in self.sent]


def session():
    c = FakeConn()
    s = TK.Session(c)
    return s, c


def signed_in(name, password="hunter2"):
    s, c = session()
    s.handle({"t": "register", "name": name, "password": password})
    return s, c


# ------------------------------------------------------------------ storage
# A host with no disk keeps the record in a key-value store instead. Two rules
# matter there: writes are coalesced rather than one per change, and a read
# that fails is never mistaken for "there are no accounts" -- that mistake
# hands the next person to sign up somebody else's name and then overwrites
# everyone behind them.
class FakeRemote:
    remote = True

    def __init__(self, blob=None, fail=False):
        self.blob = blob
        self.fail = fail
        self.writes = 0

    def read(self):
        if self.fail:
            raise IOError("network down")
        return self.blob

    def write(self, text):
        self.writes += 1
        self.blob = text


rstore = FakeRemote()
rdb = TK.Database(rstore)
rdb.create_player("Remote", "hunter2")
ok(rstore.writes == 0, "a remote store must not be written on every single change")
rdb.flush()
ok(rstore.writes == 1, "a flush should write the coalesced changes exactly once")

restarted = TK.Database(FakeRemote(rstore.blob))
ok(restarted.by_name("Remote") is not None, "a restart must read the record back")
ok(restarted.by_name("Remote")["pw"] is not None,
   "the password hash must survive the round trip")
ok(restarted.by_code(restarted.by_name("Remote")["code"]) is not None,
   "the friend-code index must be rebuilt on load")

try:
    TK.Database(FakeRemote(fail=True))
    ok(False, "a store that cannot be read must not start as an empty record")
except IOError:
    ok(True, "a store that cannot be read must not start as an empty record")

try:
    TK.Database(FakeRemote("{not json"))
    ok(False, "a corrupt remote record must not start as an empty one either")
except ValueError:
    ok(True, "a corrupt remote record must not start as an empty one either")

# a missing *file*, though, is just a first run
fd, fresh = tempfile.mkstemp(suffix=".json")
os.close(fd)
os.unlink(fresh)
ok(TK.Database(TK.FileStore(fresh)).data["players"] == {},
   "a file that is not there yet should start an empty record, not raise")

reset_db()

# An empty record is a wiped host, not a wrong password. Saying "no account
# with that name and password" to the one person who knows it is right sends
# them round the loop until the throttle locks them out of a door that has
# nothing behind it -- so the empty case says so, and does not count strikes.
TK.THROTTLE.clear()
s0, c0 = session()
for _ in range(TK.THROTTLE_MAX + 2):
    s0, c0 = session()
    s0.handle({"t": "login", "name": "Nadia", "password": "hunter2"})
ok(s0.player is None, "an empty record must not sign anyone in")
ok("reset" in c0.last("error")["message"].lower(),
   "an empty record should say the record was reset, not blame the password")
ok("attempts" not in c0.last("error")["message"],
   "an empty record has nothing to guess at, so it must not throttle")
ok(not TK.THROTTLE, "logins against an empty record must not count as strikes")

s1, c1 = session()
s1.handle({"t": "register", "name": "Nadia", "password": "hunter2"})
ok(s1.player is not None, "register should sign the connection in")
ok(c1.last("welcome") is not None, "register should reply with a welcome")
ok(c1.last("welcome")["me"]["hasPassword"] is True, "a registered account has a password")
ok(len(c1.last("welcome")["me"]["token"]) >= 32, "a session token should be long and random")
nadia_token = c1.last("welcome")["me"]["token"]
ok(TK.DB.by_name("nadia")["id"] == s1.pid, "names must resolve case-insensitively")
ok(TK.DB.data["players"][s1.pid]["pw"]["hash"] != "hunter2", "the password must not be stored as text")
ok("hunter2" not in json.dumps(TK.DB.data), "the raw password leaked into the database")

# the password is what makes an account portable: a brand-new connection, no
# token at all, gets back into the same record
s2, c2 = session()
s2.handle({"t": "login", "name": "Nadia", "password": "hunter2"})
ok(s2.pid == s1.pid, "a login from a fresh device must reach the same account")

s3, c3 = session()
s3.handle({"t": "login", "name": "Nadia", "password": "wrong"})
ok(s3.player is None, "a wrong password must not sign anyone in")
ok(c3.last("error") is not None, "a wrong password should answer with an error")
ok("wrong" not in (c3.last("error")["message"] or ""), "an error must not echo the attempt")

s4, c4 = session()
s4.handle({"t": "login", "name": "Nobody", "password": "hunter2"})
ok(s4.player is None, "an unknown name must not sign anyone in")
ok(c4.last("error")["message"] == c3.last("error")["message"],
   "a bad name and a bad password must be indistinguishable")

# names are unique, and the check is case-insensitive
s5, c5 = session()
s5.handle({"t": "register", "name": "NADIA", "password": "hunter2"})
ok(s5.player is None and "taken" in c5.last("error")["message"],
   "a name should not be claimable twice in a different case")
s6, c6 = session()
s6.handle({"t": "register", "name": "x", "password": "hunter2"})
ok(s6.player is None, "a one-character name must be refused")
s7, c7 = session()
s7.handle({"t": "register", "name": "Shorty", "password": "abc"})
ok(s7.player is None and str(TK.MIN_PASSWORD) in c7.last("error")["message"],
   "a short password must be refused, and the rule stated")

# nothing but hello/register/login/ping before a sign-in
s8, c8 = session()
s8.handle({"t": "room.create", "mode": "ffa"})
ok(c8.last("error")["message"] == "Sign in first", "a stranger must not be able to open a room")
s8.handle({"t": "boards.get"})
ok(len([m for m in c8.sent if m.get("t") == "error"]) == 2, "a stranger must not read the boards")

# a session token resumes; a made-up one does not
s9, c9 = session()
s9.handle({"t": "hello", "token": nadia_token})
ok(s9.pid == s1.pid, "a stored token should walk straight back in")
s10, c10 = session()
s10.handle({"t": "hello", "token": "deadbeef" * 6})
ok(s10.player is None and "sign in" in c10.last("error")["message"].lower(),
   "an unknown token must be refused, not silently accepted")
s11, c11 = session()
s11.handle({"t": "hello"})
ok(s11.player is None, "hello with no token must not create an account")
ok(len(TK.DB.data["players"]) == 1, "signing in must never mint an extra account")

# A keepalive is not a request for anything, and it must not be answered with
# an error: the client fires one every 25 seconds, so an idle signed-out tab
# used to collect a "Sign in first" on a timer -- which the client read as a
# dead session and used to throw people out of the sign-up form they were
# halfway through filling in.
s8b, c8b = session()
s8b.handle({"t": "ping"})
ok(c8b.last("pong") is not None, "a signed-out keepalive must be answered")
ok(c8b.last("error") is None, "a signed-out keepalive must not raise an error")
ok(s8b.player is None, "a keepalive must not sign anybody in")
# and one on that same socket must not stop an account being created afterwards
s8b.handle({"t": "register", "name": "AfterPing", "password": "hunter2"})
ok(s8b.player is not None, "a keepalive must not block a later sign-up")

# changing the password rotates the token, so other devices drop out
s1.handle({"t": "password.set", "current": "hunter2", "next": "newpass1"})
new_token = c1.last("token")["token"]
ok(new_token != nadia_token, "changing a password must mint a new token")
s12, c12 = session()
s12.handle({"t": "hello", "token": nadia_token})
ok(s12.player is None, "the old token must stop working after a password change")
s13, c13 = session()
s13.handle({"t": "login", "name": "Nadia", "password": "newpass1"})
ok(s13.pid == s1.pid, "the new password must work")
s1.handle({"t": "password.set", "current": "wrong", "next": "hacked00"})
ok(c1.last("error") is not None, "changing a password must need the current one")
s14, c14 = session()
s14.handle({"t": "login", "name": "Nadia", "password": "hacked00"})
ok(s14.player is None, "a refused password change must not have gone through")

# an account made before passwords existed can claim one, then travel
legacy = TK.DB.create_player("Oldtimer")
ok(legacy["pw"] is None, "the legacy path should make an account with no password")
s15, c15 = session()
s15.handle({"t": "login", "name": "Oldtimer", "password": "anything"})
ok(s15.player is None, "a passwordless account must not be claimable by guessing")
s16, c16 = session()
s16.handle({"t": "hello", "token": legacy["token"]})
ok(s16.pid == legacy["id"], "a legacy account should still resume from its token")
ok(c16.last("welcome")["me"]["hasPassword"] is False, "the client must be told a password is missing")
s16.handle({"t": "password.set", "next": "claimed1"})
s17, c17 = session()
s17.handle({"t": "login", "name": "Oldtimer", "password": "claimed1"})
ok(s17.pid == legacy["id"], "a claimed legacy account should sign in like any other")

# renaming keeps the account reachable under the new name only
s17.handle({"t": "rename", "name": "Renamed"})
ok(TK.DB.by_name("Renamed")["id"] == legacy["id"], "a rename must reindex the account")
ok(TK.DB.by_name("Oldtimer") is None, "the old name must be released")

# repeated wrong guesses shut the door for a while
TK.THROTTLE.clear()
for _ in range(TK.THROTTLE_MAX):
    sx, cx = session()
    sx.handle({"t": "login", "name": "Nadia", "password": "nope"})
sx, cx = session()
sx.handle({"t": "login", "name": "Nadia", "password": "newpass1"})
ok(sx.player is None and "attempts" in cx.last("error")["message"],
   "a burst of wrong guesses should be throttled even if the next one is right")
TK.THROTTLE.clear()
sx, cx = session()
sx.handle({"t": "login", "name": "Nadia", "password": "newpass1"})
ok(sx.pid == s1.pid, "the throttle must clear, not lock an account out for good")

# and the record itself survives a sign-out: it was never in the browser
p = TK.DB.by_id(s1.pid)
TK.award_win(p)
TK.award_win(p)
s18, c18 = session()
s18.handle({"t": "login", "name": "Nadia", "password": "newpass1"})
ok(c18.last("welcome")["me"]["wins"] == 2, "wins must follow the account, not the device")

# --------------------------------------------------------------------------
# 11. the leaderboard tells every player where they stand
# --------------------------------------------------------------------------
reset_db()
lead = [mk("L%d" % i) for i in range(4)]
for i, p in enumerate(lead):
    for _ in range(i):                      # 0, 1, 2 and 3 wins
        TK.award_win(TK.DB.by_id(p["id"]))

top = TK.boards(TK.DB.by_id(lead[3]["id"]))
ok([r["name"] for r in top["alltime"]["rows"]] == ["L3", "L2", "L1"], "board order")
ok([r["rank"] for r in top["alltime"]["rows"]] == [1, 2, 3], "rows must carry their rank")
ok(top["alltime"]["you"]["rank"] == 1, "the leader should be told they are first")
ok(top["alltime"]["you"]["inTop"] is True, "a player on the visible board should be flagged")
ok(top["alltime"]["ranked"] == 3, "only players with a win are ranked")
ok(top["players"] == 4, "the board should report how many accounts exist")

mid = TK.boards(TK.DB.by_id(lead[1]["id"]))
ok(mid["alltime"]["you"]["rank"] == 3 and mid["alltime"]["you"]["value"] == 1,
   "a mid-table player should get their own rank and value")

# the point of `you`: a player with nothing still gets a row rather than a void
none = TK.boards(TK.DB.by_id(lead[0]["id"]))
ok(none["alltime"]["you"]["rank"] is None, "an unranked player has no rank")
ok(none["alltime"]["you"]["value"] == 0, "an unranked player still gets their value")
ok(none["alltime"]["you"]["ranked"] == 3, "an unranked player is told what they are up against")
ok(none["streak"]["you"] is not None, "every board must carry a `you`")
ok(TK.boards()["alltime"]["you"] is None, "an anonymous board request has no `you`")

# a big field is trimmed to the top rows, and the rest are told the total
reset_db()
crowd = [mk("C%02d" % i) for i in range(TK.BOARD_TOP + 6)]
for i, p in enumerate(crowd):
    TK.DB.by_id(p["id"])["wins"] = i + 1
last = TK.boards(TK.DB.by_id(crowd[0]["id"]))
ok(len(last["alltime"]["rows"]) == TK.BOARD_TOP, "a long board should be trimmed")
ok(last["alltime"]["you"]["rank"] == len(crowd), "the bottom player should still be ranked")
ok(last["alltime"]["you"]["inTop"] is False, "a player off the visible board must be flagged")

# --------------------------------------------------------------------------
# 12. announcements: one account holds the megaphone
# --------------------------------------------------------------------------
reset_db()
owner_s, owner_c = signed_in("Founder")
other_s, other_c = signed_in("Player2")
third_s, third_c = signed_in("Player3")

ok(TK.is_owner(owner_s.player), "the first account created should own the megaphone")
ok(not TK.is_owner(other_s.player), "a later account must not own it")
ok(owner_c.last("welcome")["me"]["owner"] is True, "the owner should be told so")
ok(other_c.last("welcome")["me"]["owner"] is False, "everyone else should be told they are not")

other_s.handle({"t": "announce.send", "scope": "all", "text": "I am in charge now"})
ok("Only the owner" in other_c.last("error")["message"], "a non-owner must not post")
ok(len(TK.DB.announcements()) == 0, "a refused announcement must not be stored")

owner_s.handle({"t": "announce.send", "scope": "all", "text": "Season two starts Monday."})
ok(len(TK.DB.announcements()) == 1, "a public announcement should be stored")
ok(len(TK.inbox(other_s.player)) == 1, "a public announcement reaches another player")
ok(len(TK.inbox(third_s.player)) == 1, "a public announcement reaches everyone")
ok(TK.inbox(other_s.player)[0]["fromName"] == "Founder", "an announcement carries its author")

owner_s.handle({"t": "announce.send", "scope": "direct",
                "to": other_s.pid, "text": "Nice duel yesterday."})
ok(len(TK.inbox(other_s.player)) == 2, "a private note should land for its recipient")
ok(len(TK.inbox(third_s.player)) == 1, "a private note must not reach anyone else")
ok([a["text"] for a in TK.inbox(third_s.player)] == ["Season two starts Monday."],
   "the wrong player can see a private note")

# dismissing is per player and permanent
first_id = TK.DB.announcements()[0]["id"]
other_s.handle({"t": "announce.dismiss", "id": first_id})
ok(len(TK.inbox(other_s.player)) == 1, "a dismissed announcement should not come back")
ok(len(TK.inbox(third_s.player)) == 1, "one player dismissing must not clear it for another")

# a private note can be addressed by friend code or by name, not just by id
owner_s.handle({"t": "announce.send", "scope": "direct",
                "to": third_s.player["code"], "text": "By code."})
ok(TK.inbox(third_s.player)[0]["text"] == "By code.", "a friend code should address a note")
owner_s.handle({"t": "announce.send", "scope": "direct", "to": "Player3", "text": "By name."})
ok(TK.inbox(third_s.player)[0]["text"] == "By name.", "a name should address a note")
owner_s.handle({"t": "announce.send", "scope": "direct", "to": "ghost", "text": "?"})
ok("No such player" in owner_c.last("error")["message"], "an unknown recipient must be refused")

owner_s.handle({"t": "announce.send", "scope": "all", "text": ""})
ok("Write something" in owner_c.last("error")["message"], "an empty announcement must be refused")
owner_s.handle({"t": "announce.send", "scope": "all", "text": "x" * (TK.ANNOUNCE_MAX + 1)})
ok(str(TK.ANNOUNCE_MAX) in owner_c.last("error")["message"], "an overlong announcement must be refused")

# only the owner sees the log and the directory it needs to address a note
owner_s.handle({"t": "announce.get"})
log = owner_c.last("announce.log")
ok(log is not None and len(log["log"]) == 4, "the owner should see everything posted")
ok(log["log"][0]["created"] >= log["log"][-1]["created"], "the log should be newest first")
ok({p["name"] for p in log["players"]} == {"Founder", "Player2", "Player3"},
   "the owner's directory should list every account")
other_s.handle({"t": "announce.get"})
ok(other_c.last("announce.log") is None, "a non-owner must not receive the log")
ok(other_s.directory() == [], "a non-owner must not receive the directory")

# deleting pulls it out of everyone's inbox
target = [a for a in TK.DB.announcements() if a["text"] == "By name."][0]
other_s.handle({"t": "announce.delete", "id": target["id"]})
ok("Only the owner" in other_c.last("error")["message"], "a non-owner must not delete")
owner_s.handle({"t": "announce.delete", "id": target["id"]})
ok(all(a["id"] != target["id"] for a in TK.DB.announcements()), "the owner should be able to delete")
ok(all(a["text"] != "By name." for a in TK.inbox(third_s.player)),
   "a deleted announcement must leave the inboxes too")

# THINKOFF_OWNER moves the megaphone without touching the record
TK.OWNER_NAME = "Player2"
ok(TK.is_owner(other_s.player), "THINKOFF_OWNER should be able to name the owner")
ok(not TK.is_owner(owner_s.player), "pinning an owner should displace the founder")
TK.OWNER_NAME = ""
ok(TK.is_owner(owner_s.player), "clearing the pin should return it to the founder")

# a record restored from before the flag existed still has exactly one owner
for pl in TK.DB.data["players"].values():
    pl.pop("owner", None)
ok(TK.owner_id() == owner_s.pid, "the oldest account should own it when no flag survives")

# the store keeps only so much history
reset_db()
big_s, big_c = signed_in("Founder2")
for i in range(TK.ANNOUNCE_KEEP + 10):
    big_s.handle({"t": "announce.send", "scope": "all", "text": "post %d" % i})
ok(len(TK.DB.announcements()) == TK.ANNOUNCE_KEEP, "the announcement log must be capped")
ok(len(TK.inbox(big_s.player)) == TK.ANNOUNCE_SHOW, "an inbox shows a bounded number at a time")

print(("FAILED %d/%d checks" % (CHECKS[1], CHECKS[0])) if CHECKS[1]
      else ("PASS %d checks" % CHECKS[0]))
sys.exit(1 if CHECKS[1] else 0)
