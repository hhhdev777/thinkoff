#!/usr/bin/env python3
"""Thinkoff online server.

Pure Python 3 standard library: no pip, no venv, no build step.
Serves the static client over HTTP and runs the authoritative match engine
over a hand-rolled WebSocket (RFC 6455) on the same port.

    python3 server/thinkoff.py [--port 8080] [--host 0.0.0.0]

Authority lives here on purpose:
  * an account is a name + password stored here, so a record survives a cleared
    browser, a new device or a reinstall -- the client holds a session token
    for convenience and nothing else,
  * puzzle seeds are minted server-side, so every player in a room solves a
    byte-identical board (the client rebuilds it with js/rng.js),
  * the game for each round is chosen here -- coin flip at 2 players,
    vote at 3 or more,
  * wins are only ever written by finish_match(); a quit writes a loss for the
    quitter and nothing for anyone else, so wins cannot be handed around.
"""

import argparse
import base64
import hashlib
import hmac
import json
import os
import random
import re
import secrets
import signal
import socket
import struct
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def log(msg):
    sys.stderr.write("[thinkoff] %s\n" % msg)
    sys.stderr.flush()


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# THINKOFF_DATA points the record at a persistent disk when the app is hosted:
# most platforms give a web service an ephemeral filesystem, so leaving this at
# the default on one means every deploy wipes the accounts.
DATA_FILE = os.environ.get(
    "THINKOFF_DATA",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "data.json"),
)
# ...and a disk is a paid feature on most of them. THINKOFF_KV_URL points the
# record at a hosted key-value store over its HTTP API instead, which the free
# tiers do give you. Set both of these and the file is not used at all.
KV_URL = (os.environ.get("THINKOFF_KV_URL") or "").strip().rstrip("/")
KV_TOKEN = (os.environ.get("THINKOFF_KV_TOKEN") or "").strip()
KV_KEY = (os.environ.get("THINKOFF_KV_KEY") or "thinkoff:record").strip()
SAVE_DEBOUNCE = 1.0          # seconds a remote store's writes are coalesced over
WS_MAGIC = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

ROUNDS_PER_GAME = 5          # puzzles inside one round
BEST_OF = 3                  # rounds in a match
MISS_PENALTY_MS = 3000
SELECT_SECONDS = 22          # how long a vote / proposal phase stays open
COUNTDOWN_SECONDS = 3
PLAY_GRACE_SECONDS = 50      # after the first finisher, stragglers are capped
DROP_GRACE_SECONDS = 25      # reconnect window before a dropped socket forfeits
MAX_ROOM = 8

SEASON_EPOCH = datetime(2026, 1, 5, tzinfo=timezone.utc)   # a Monday
SEASON_DAYS = 28

PBKDF_ITERS = 120000         # ~50ms a login on a small box; cheap enough, slow enough
MIN_PASSWORD = 6
ANNOUNCE_MAX = 280           # characters in one announcement
ANNOUNCE_KEEP = 60           # how many are retained before the oldest is dropped
ANNOUNCE_SHOW = 8            # how many an inbox shows at once
# Who may write announcements. Set THINKOFF_OWNER to a username to pin it;
# otherwise the first account ever created owns the megaphone.
OWNER_NAME = (os.environ.get("THINKOFF_OWNER") or "").strip()

# Mirror of js/games.js -- the server owns unlock gating so a patched client
# cannot pick a game it has not earned. Games must stay in ascending unlock
# order; test/server_test.py fails the build if they drift out of it.
CATALOG = [
    {"id": "odd-tile",     "kind": "game",  "wins": 0},
    {"id": "sum-pair",     "kind": "game",  "wins": 0},
    {"id": "order-up",     "kind": "game",  "wins": 0},
    {"id": "twin-tiles",   "kind": "game",  "wins": 0},
    {"id": "count-up",     "kind": "game",  "wins": 2},
    {"id": "next-glyph",   "kind": "game",  "wins": 3},
    {"id": "spot-diff",    "kind": "game",  "wins": 4},
    {"id": "ink-test",     "kind": "game",  "wins": 5},
    {"id": "quick-math",   "kind": "game",  "wins": 6},
    {"id": "series",       "kind": "game",  "wins": 8},
    {"id": "mirror-match", "kind": "game",  "wins": 10},
    {"id": "grid-ref",     "kind": "game",  "wins": 12},
    {"id": "odd-one",      "kind": "game",  "wins": 14},
    {"id": "arrow-hop",    "kind": "game",  "wins": 15},
    {"id": "set-match",    "kind": "game",  "wins": 18},
    {"id": "spin-match",   "kind": "game",  "wins": 20},
    {"id": "clock-read",   "kind": "game",  "wins": 22},
    {"id": "truth-grid",   "kind": "game",  "wins": 25},
    {"id": "fractions",    "kind": "game",  "wins": 28},
    {"id": "flash-grid",   "kind": "game",  "wins": 30},
    {"id": "scales",       "kind": "game",  "wins": 35},
    {"id": "cipher",       "kind": "game",  "wins": 40},
    {"id": "anagram",      "kind": "game",  "wins": 45},
    {"id": "logic-chain",  "kind": "game",  "wins": 55},

    {"id": "title-rookie",    "kind": "title", "wins": 1,   "name": "Rookie",      "icon": "\U0001F397"},
    {"id": "title-duelist",   "kind": "title", "wins": 10,  "name": "Duelist",     "icon": "⚔️"},
    {"id": "title-tactician", "kind": "title", "wins": 30,  "name": "Tactician",   "icon": "\U0001F9E0"},
    {"id": "title-gm",        "kind": "title", "wins": 75,  "name": "Grandmaster", "icon": "\U0001F451"},
    {"id": "title-legend",    "kind": "title", "wins": 150, "name": "Legend",      "icon": "\U0001F31F"},

    {"id": "theme-ember", "kind": "theme", "wins": 5,  "name": "Ember", "icon": "\U0001F525", "value": "ember"},
    {"id": "theme-neon",  "kind": "theme", "wins": 15, "name": "Neon",  "icon": "\U0001F49C", "value": "neon"},
    {"id": "theme-aqua",  "kind": "theme", "wins": 25, "name": "Aqua",  "icon": "\U0001F30A", "value": "aqua"},
    {"id": "theme-mono",  "kind": "theme", "wins": 40, "name": "Mono",  "icon": "\U0001F311", "value": "mono"},
    {"id": "theme-sand",  "kind": "theme", "wins": 60, "name": "Sand",  "icon": "\U0001F3DC", "value": "sand"},

    {"id": "sigil", "kind": "limited", "seasonWins": 15, "name": "Season Sigil", "icon": "\U0001F537"},
    {"id": "crown", "kind": "limited", "seasonWins": 40, "name": "Season Crown", "icon": "\U0001F3C6"},
]
GAME_IDS = [c["id"] for c in CATALOG if c["kind"] == "game"]
FREE_GAMES = [c["id"] for c in CATALOG if c["kind"] == "game" and c["wins"] == 0]


# --------------------------------------------------------------------------
# time buckets
# --------------------------------------------------------------------------
def now_ms():
    return int(time.time() * 1000)


def monotonic_ms():
    return time.monotonic_ns() // 1_000_000


def week_key(dt=None):
    dt = dt or datetime.now(timezone.utc)
    iso = dt.isocalendar()
    return "%d-W%02d" % (iso[0], iso[1])


def season_index(dt=None):
    dt = dt or datetime.now(timezone.utc)
    delta = (dt - SEASON_EPOCH).total_seconds()
    return max(0, int(delta // (SEASON_DAYS * 86400)))


def season_key(dt=None):
    return "S%d" % (season_index(dt) + 1)


def season_days_left():
    end = SEASON_EPOCH + timedelta(days=SEASON_DAYS * (season_index() + 1))
    return max(0, int((end - datetime.now(timezone.utc)).total_seconds() // 86400) + 1)


def day_key(dt=None):
    dt = dt or datetime.now(timezone.utc)
    return dt.strftime("%Y-%m-%d")


# --------------------------------------------------------------------------
# persistence
# --------------------------------------------------------------------------
def hash_password(password, salt=None, iters=PBKDF_ITERS):
    """PBKDF2-HMAC-SHA256. Stdlib only, and slow enough that a stolen data.json
    is not a stolen password."""
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                             bytes.fromhex(salt), iters)
    return {"salt": salt, "hash": dk.hex(), "iters": iters}


def check_password(rec, password):
    if not rec or not isinstance(rec, dict) or not password:
        return False
    try:
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                                 bytes.fromhex(rec["salt"]),
                                 int(rec.get("iters", PBKDF_ITERS)))
    except (KeyError, ValueError):
        return False
    return hmac.compare_digest(dk.hex(), rec.get("hash", ""))


class FileStore:
    """The record as a file on disk. Durable exactly as long as the filesystem
    is -- which on a free web host is until the next restart."""

    remote = False

    def __init__(self, path):
        self.path = path

    def read(self):
        try:
            with open(self.path, "r", encoding="utf-8") as fh:
                return fh.read()
        except IOError:
            return None

    def write(self, text):
        tmp = self.path + ".tmp"
        try:
            parent = os.path.dirname(self.path)
            if parent and not os.path.isdir(parent):
                os.makedirs(parent, exist_ok=True)
            with open(tmp, "w", encoding="utf-8") as fh:
                fh.write(text)
            os.replace(tmp, self.path)
        except IOError as exc:
            log("save failed: %s" % exc)


class KVStore:
    """The record as one value in a hosted key-value store, reached over its
    HTTP API. This is the answer to a host that gives you no disk: the accounts
    outlive the container because they were never in it.

    The shape is Upstash's Redis REST API -- `GET /get/<key>` and
    `POST /set/<key>` with a bearer token and a JSON `{"result": ...}` reply --
    because it is a plain HTTPS call and needs no driver, so this stays a
    program with an empty requirements.txt. Anything speaking the same shape
    works.

    A read failure is NOT an empty record: coming up blank because the network
    blinked would hand the first person to sign up somebody else's name, and
    then the first save would flatten every account behind it. On a failed read
    the server refuses to start instead."""

    remote = True

    def __init__(self, url, token, key):
        self.url = url
        self.token = token
        self.key = key

    def _call(self, path, body=None):
        req = urllib.request.Request(
            self.url + path,
            data=body.encode("utf-8") if body is not None else None,
            headers={"Authorization": "Bearer " + self.token},
            method="POST" if body is not None else "GET",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def read(self):
        answer = self._call("/get/" + urllib.parse.quote(self.key))
        return answer.get("result")          # null on a key that is not set yet

    def write(self, text):
        try:
            self._call("/set/" + urllib.parse.quote(self.key), text)
        except (urllib.error.URLError, ValueError, OSError) as exc:
            # Kept in memory and retried on the next change; shouting once a
            # second into a log nobody is reading helps nobody.
            log("remote save failed: %r" % exc)


def make_store():
    if KV_URL and KV_TOKEN:
        log("record: %s (key %s)" % (KV_URL, KV_KEY))
        return KVStore(KV_URL, KV_TOKEN, KV_KEY)
    log("record: %s" % DATA_FILE)
    return FileStore(DATA_FILE)


class Database:
    """A JSON blob behind a lock. Small enough that rewriting all of it on
    every change is fine, which is what lets the store underneath be a file or
    a key-value row without anything above here noticing."""

    def __init__(self, store):
        self.store = store
        self.lock = threading.RLock()
        self.data = {"players": {}, "codes": {}, "names": {},
                     "announcements": [], "version": 3}
        self._dirty = False
        self._wake = threading.Condition()
        self.load()
        if self.store.remote:
            threading.Thread(target=self._writer, daemon=True).start()

    def load(self):
        # A read that fails is deliberately NOT caught for a remote store: an
        # empty record is a claim that there are no accounts, and making that
        # claim because the network blinked would hand the next person to sign
        # up somebody else's name and then overwrite everyone behind them.
        # Refusing to start is the safe failure. A missing file, by contrast,
        # is just a first run.
        raw = self.store.read()
        try:
            loaded = json.loads(raw) if raw else None
        except ValueError:
            if self.store.remote:
                raise
            loaded = None
        if isinstance(loaded, dict) and "players" in loaded:
            self.data = loaded
            self.data.setdefault("codes", {})
            self.data.setdefault("names", {})
            self.data.setdefault("announcements", [])
            self.data["version"] = 3
            for pid, p in self.data["players"].items():
                self.data["codes"][p["code"]] = pid
                self.data["names"][p["name"].lower()] = pid

    def dump(self):
        with self.lock:
            return json.dumps(self.data, separators=(",", ":"))

    def save(self):
        """A file is written where it is asked for. A remote store is not:
        `save()` runs on every win, every friend request and every seat change,
        and a network round trip on each one would put the match loop on the
        far side of the internet. The writer thread coalesces them instead, so
        a burst of twenty changes costs one request."""
        if not self.store.remote:
            with self.lock:
                self.store.write(self.dump())
            return
        with self._wake:
            self._dirty = True
            self._wake.notify()

    def flush(self):
        """Write anything outstanding right now. Worth calling on the way out:
        a host that is about to stop the container gives it a SIGTERM first,
        and a second of coalesced wins is still somebody's win."""
        with self._wake:
            if not self._dirty:
                return
            self._dirty = False
        self.store.write(self.dump())

    def _writer(self):
        while True:
            with self._wake:
                while not self._dirty:
                    self._wake.wait()
            time.sleep(SAVE_DEBOUNCE)         # let the rest of the burst arrive
            with self._wake:
                self._dirty = False
            try:
                self.store.write(self.dump())
            except Exception as exc:                      # noqa: BLE001
                # This thread is the only thing that ever persists anything. If
                # it dies the server keeps running and quietly stops saving, so
                # nothing is allowed to escape the loop.
                log("writer error: %r" % exc)

    # -- players ----------------------------------------------------------
    def new_code(self):
        alphabet = "ACDEFGHJKLMNPQRTUVWXY3479"
        while True:
            code = "".join(random.choice(alphabet) for _ in range(6))
            if code not in self.data["codes"]:
                return code

    def create_player(self, name, password=None):
        with self.lock:
            pid = uuid.uuid4().hex[:12]
            code = self.new_code()
            player = {
                "id": pid,
                "name": name,
                "code": code,
                "token": secrets.token_hex(24),
                "pw": hash_password(password) if password else None,
                "owner": not self.data["players"],   # the founder holds the megaphone
                "avatar": random.randint(0, 9999),
                "wins": 0, "losses": 0, "duels": 0, "forfeits": 0,
                "rounds": 0, "roundWins": 0,
                "streak": 0, "bestStreak": 0,
                "week": {"key": week_key(), "wins": 0},
                "season": {"key": season_key(), "wins": 0},
                "limited": {},
                "theme": "core", "title": None,
                "friends": [], "requests": [], "sent": [],
                "seenAnn": [],
                "created": now_ms(), "lastSeen": now_ms(),
            }
            self.data["players"][pid] = player
            self.data["codes"][code] = pid
            self.data["names"][name.lower()] = pid
            self._dirty = True
            self.save()
            return player

    def by_id(self, pid):
        p = self.data["players"].get(pid)
        return self.sync(p) if p else None

    def by_code(self, code):
        pid = self.data["codes"].get((code or "").strip().upper())
        return self.by_id(pid) if pid else None

    def by_name(self, name):
        pid = self.data["names"].get((name or "").strip().lower())
        return self.by_id(pid) if pid else None

    def by_token(self, token):
        if not token:
            return None
        for p in self.data["players"].values():
            if p.get("token") and hmac.compare_digest(p["token"], token):
                return self.sync(p)
        return None

    def rename(self, p, name):
        with self.lock:
            self.data["names"].pop(p["name"].lower(), None)
            p["name"] = name
            self.data["names"][name.lower()] = p["id"]
            self.save()

    def set_password(self, p, password):
        """A new password mints a new session token: every other device is
        signed out, which is the point of changing it."""
        with self.lock:
            p["pw"] = hash_password(password)
            p["token"] = secrets.token_hex(24)
            self.save()
            return p["token"]

    def sync(self, p):
        """Roll the weekly / seasonal buckets over lazily."""
        wk, sk = week_key(), season_key()
        if p.get("week", {}).get("key") != wk:
            p["week"] = {"key": wk, "wins": 0}
        if p.get("season", {}).get("key") != sk:
            p["season"] = {"key": sk, "wins": 0}
        p.setdefault("friends", [])
        p.setdefault("requests", [])
        p.setdefault("sent", [])
        p.setdefault("seenAnn", [])
        p.setdefault("avatar", 0)
        p.setdefault("pw", None)
        return p

    def all_players(self):
        return [self.sync(p) for p in self.data["players"].values()]

    # -- announcements ----------------------------------------------------
    def add_announcement(self, item):
        with self.lock:
            self.data["announcements"].append(item)
            if len(self.data["announcements"]) > ANNOUNCE_KEEP:
                del self.data["announcements"][:-ANNOUNCE_KEEP]
            self.save()
            return item

    def announcements(self):
        return self.data.setdefault("announcements", [])


DB = Database(make_store())


# --------------------------------------------------------------------------
# the megaphone: exactly one account may write announcements
# --------------------------------------------------------------------------
def owner_id():
    """THINKOFF_OWNER pins it to a username. Failing that it is whoever carries
    the `owner` flag, and failing *that* the oldest account -- so a record
    restored from a backup that predates the flag still has an owner."""
    if OWNER_NAME:
        p = DB.by_name(OWNER_NAME)
        if p:
            return p["id"]
    flagged = [p for p in DB.data["players"].values() if p.get("owner")]
    if flagged:
        return min(flagged, key=lambda p: p.get("created", 0))["id"]
    players = list(DB.data["players"].values())
    if players:
        return min(players, key=lambda p: p.get("created", 0))["id"]
    return None


def is_owner(p):
    return bool(p) and p["id"] == owner_id()


def inbox(p):
    """Announcements this account should see: every public one plus the ones
    addressed to it, newest first, minus anything already dismissed."""
    seen = set(p.get("seenAnn", []))
    out = []
    for a in reversed(DB.announcements()):
        if a["id"] in seen:
            continue
        if a["scope"] == "all" or a.get("to") == p["id"]:
            out.append(a)
        if len(out) >= ANNOUNCE_SHOW:
            break
    return out


def announcement_log():
    """The owner's own view: everything still on file, newest first, with the
    recipient resolved to a name."""
    out = []
    for a in reversed(DB.announcements()):
        row = dict(a)
        if a.get("to"):
            t = DB.by_id(a["to"])
            row["toName"] = t["name"] if t else "(deleted account)"
        out.append(row)
    return out


# --------------------------------------------------------------------------
# unlocks / economy
# --------------------------------------------------------------------------
def owns(p, item):
    if item["kind"] == "limited":
        return any(k.split("@")[0] == item["id"] for k in p.get("limited", {}))
    return p["wins"] >= item["wins"]


def owned_ids(p):
    return {it["id"] for it in CATALOG if owns(p, it)}


def games_for(p):
    return [it["id"] for it in CATALOG if it["kind"] == "game" and p["wins"] >= it["wins"]]


def next_unlock(p):
    pending = sorted(
        [it for it in CATALOG if it["kind"] != "limited" and p["wins"] < it["wins"]],
        key=lambda it: it["wins"],
    )
    return pending[0] if pending else None


def claim_limited(p):
    """Season badges need N wins inside the live window; misses are gone for good."""
    got = []
    for it in CATALOG:
        if it["kind"] != "limited":
            continue
        key = "%s@%s" % (it["id"], p["season"]["key"])
        if key not in p["limited"] and p["season"]["wins"] >= it["seasonWins"]:
            p["limited"][key] = day_key()
            got.append({"item": it, "season": p["season"]["key"]})
    return got


def award_win(p, round_tally=None):
    before = owned_ids(p)
    p["wins"] += 1
    p["duels"] += 1
    p["week"]["wins"] += 1
    p["season"]["wins"] += 1
    p["streak"] += 1
    p["bestStreak"] = max(p["bestStreak"], p["streak"])
    if round_tally:
        p["rounds"] += round_tally[0]
        p["roundWins"] += round_tally[1]
    gained = [{"item": it, "season": None}
              for it in CATALOG
              if it["kind"] != "limited" and it["id"] not in before and owns(p, it)]
    gained += claim_limited(p)
    return gained


def award_loss(p, round_tally=None):
    p["losses"] += 1
    p["duels"] += 1
    p["streak"] = 0
    if round_tally:
        p["rounds"] += round_tally[0]
        p["roundWins"] += round_tally[1]


def award_forfeit(p):
    """Rule #5: the quitter eats a loss, nobody gains anything."""
    p["losses"] += 1
    p["duels"] += 1
    p["forfeits"] += 1
    p["streak"] = 0


def public_player(p, viewer=None):
    out = {
        "id": p["id"], "name": p["name"], "avatar": p.get("avatar", 0),
        "wins": p["wins"], "losses": p["losses"], "duels": p["duels"],
        "streak": p["streak"], "bestStreak": p["bestStreak"],
        "theme": p.get("theme", "core"), "title": p.get("title"),
        "online": p["id"] in HUB.online_ids(),
    }
    if viewer and viewer["id"] == p["id"]:
        out.update({
            "code": p["code"], "token": p["token"],
            "week": p["week"], "season": p["season"],
            "limited": p.get("limited", {}), "forfeits": p["forfeits"],
            "rounds": p["rounds"], "roundWins": p["roundWins"],
            "unlocked": sorted(owned_ids(p)),
            "games": games_for(p),
            "nextUnlock": next_unlock(p),
            "owner": is_owner(p),
            "hasPassword": bool(p.get("pw")),
            "created": p.get("created", 0),
        })
    return out


BOARD_TOP = 25               # rows a board shows before it falls back to "your row"


def boards(viewer=None):
    """Four boards, each carrying the viewer's own standing.

    Everybody sees the same top rows; `you` is what makes the board personal --
    your rank, your value and how many players you are being ranked against, so
    a player at 200th still has a number to move rather than an empty list."""
    players = DB.all_players()
    wk, sk = week_key(), season_key()

    def board(valfn):
        rows = [(p, valfn(p)) for p in players]
        rows = [r for r in rows if r[1] > 0]
        rows.sort(key=lambda r: (-r[1], r[0]["name"].lower()))
        top = [{"id": p["id"], "name": p["name"], "avatar": p.get("avatar", 0),
                "title": p.get("title"), "value": v, "rank": i + 1}
               for i, (p, v) in enumerate(rows[:BOARD_TOP])]
        you = None
        if viewer:
            mine = valfn(viewer)
            rank = next((i + 1 for i, (p, _) in enumerate(rows) if p["id"] == viewer["id"]), None)
            you = {"id": viewer["id"], "name": viewer["name"],
                   "avatar": viewer.get("avatar", 0), "title": viewer.get("title"),
                   "value": mine, "rank": rank, "ranked": len(rows),
                   "inTop": any(r["id"] == viewer["id"] for r in top)}
        return {"rows": top, "you": you, "ranked": len(rows)}

    return {
        "alltime": board(lambda p: p["wins"]),
        "weekly": board(lambda p: p["week"]["wins"] if p["week"]["key"] == wk else 0),
        "streak": board(lambda p: p["bestStreak"]),
        "season": board(lambda p: p["season"]["wins"] if p["season"]["key"] == sk else 0),
        "seasonKey": sk,
        "weekKey": wk,
        "daysLeft": season_days_left(),
        "players": len(players),
        "online": len(HUB.online_ids()),
        "top": BOARD_TOP,
    }


# --------------------------------------------------------------------------
# rooms + match engine
# --------------------------------------------------------------------------
def room_code():
    alphabet = "ACDEFGHJKLMNPQRTUVWXY3479"
    while True:
        code = "".join(random.choice(alphabet) for _ in range(4))
        if code not in HUB.rooms:
            return code


class Seat:
    def __init__(self, player):
        self.pid = player["id"]
        self.name = player["name"]
        self.avatar = player.get("avatar", 0)
        self.wins = player["wins"]
        self.title = player.get("title")
        self.team = 0
        self.ready = False
        self.connected = True
        self.vote = None
        self.proposal = None
        self.progress = 0
        self.ms = None
        self.misses = 0
        self.score = 0          # rounds taken (FFA)
        self.left = False

    def view(self):
        return {
            "id": self.pid, "name": self.name, "avatar": self.avatar,
            "wins": self.wins, "title": self.title, "team": self.team,
            "ready": self.ready, "connected": self.connected and not self.left,
            "voted": self.vote is not None or self.proposal is not None,
            "progress": self.progress, "score": self.score,
            "done": self.ms is not None,
        }


class Room:
    """One lobby and one match. Every phase transition goes through push()."""

    PHASES = ("lobby", "select", "flip", "tally", "countdown", "play", "round", "over")

    def __init__(self, host, mode="ffa"):
        self.code = room_code()
        self.mode = mode                 # 'ffa' | 'teams'
        self.host = host["id"]
        self.seats = []
        self.phase = "lobby"
        self.round = 0
        self.match_id = "m" + uuid.uuid4().hex[:10]
        self.game_id = None
        self.seeds = []
        self.history = []
        self.team_score = [0, 0]
        self.flip = None
        self.tally_info = None
        self.result = None
        self.summary = None
        self.deadline = 0
        self.started_at = 0
        self.lock = threading.RLock()
        self._timer = None
        self._drop_timers = {}
        self._closed = False
        self.add(host)

    # -- membership ------------------------------------------------------
    def seat(self, pid):
        for s in self.seats:
            if s.pid == pid:
                return s
        return None

    def live(self):
        return [s for s in self.seats if not s.left]

    def add(self, player):
        with self.lock:
            existing = self.seat(player["id"])
            if existing:
                existing.left = False
                existing.connected = True
                return existing
            if len(self.live()) >= MAX_ROOM:
                raise ValueError("Room is full")
            if self.phase != "lobby":
                raise ValueError("That match already started")
            s = Seat(player)
            if self.mode == "teams":
                s.team = 0 if sum(1 for x in self.live() if x.team == 0) <= \
                              sum(1 for x in self.live() if x.team == 1) else 1
            self.seats.append(s)
            return s

    def disconnect(self, pid):
        """A dropped socket is not instantly a forfeit -- a refresh or a lift
        ride gets DROP_GRACE seconds to come back before the loss lands."""
        with self.lock:
            s = self.seat(pid)
            if not s or s.left:
                return
            s.connected = False
            if self.phase == "lobby":
                self.remove(pid, forfeit=False)
                return
            if self.phase == "over":
                self.push()
                return
            def expire():
                with self.lock:
                    if self._drop_timers.get(pid) is t and not s.connected:
                        self.remove(pid)

            t = threading.Timer(DROP_GRACE_SECONDS, expire)
            t.daemon = True
            self._drop_timers[pid] = t
            t.start()
            self.push()

    def reconnect(self, pid):
        with self.lock:
            s = self.seat(pid)
            if not s or s.left:
                return
            t = self._drop_timers.pop(pid, None)
            if t:
                t.cancel()
            s.connected = True
            self.push()

    def remove(self, pid, forfeit=True):
        """Leaving mid-match is a forfeit for the leaver only."""
        with self.lock:
            s = self.seat(pid)
            if not s or s.left:
                return
            t = self._drop_timers.pop(pid, None)
            if t:
                t.cancel()
            mid_match = self.phase not in ("lobby", "over")
            s.left = True
            s.connected = False
            if mid_match and forfeit:
                p = DB.by_id(pid)
                if p:
                    award_forfeit(p)
                    DB.save()
                    HUB.send_to(pid, {"t": "profile", "me": public_player(p, p)})
                self.history.append({"forfeit": s.name})
            if self.host == pid:
                rest = self.live()
                self.host = rest[0].pid if rest else None
            if len(self.live()) < 2 and mid_match:
                self.abort("Not enough players left")
                return
            if not self.live():
                self.close()
                return
            self.push()

    def close(self):
        with self.lock:
            self._closed = True
            self.cancel_timer()
            HUB.rooms.pop(self.code, None)

    def abort(self, why):
        with self.lock:
            self.cancel_timer()
            self.phase = "over"
            self.summary = {"aborted": True, "why": why, "standings": [], "gains": {}}
            self.push()

    # -- timers ----------------------------------------------------------
    def cancel_timer(self):
        if self._timer:
            self._timer.cancel()
            self._timer = None

    def after(self, seconds, fn):
        self.cancel_timer()
        self.deadline = now_ms() + int(seconds * 1000)

        def run():
            try:
                with self.lock:
                    if not self._closed and self._timer is timer:
                        fn()
            except Exception as exc:                      # noqa: BLE001
                log("timer error in room %s: %r" % (self.code, exc))

        timer = threading.Timer(seconds, run)
        self._timer = timer
        timer.daemon = True
        timer.start()

    # -- broadcasting ----------------------------------------------------
    def view(self):
        return {
            "code": self.code,
            "mode": self.mode,
            "host": self.host,
            "phase": self.phase,
            "round": self.round,
            "bestOf": BEST_OF,
            "puzzles": ROUNDS_PER_GAME,
            "seats": [s.view() for s in self.seats if not s.left],
            "gameId": self.game_id,
            "seeds": self.seeds if self.phase == "play" else [],
            "pool": self.pool(),
            "flip": self.flip,
            "tally": self.tally_info,
            "result": self.result,
            "summary": self.summary,
            "teamScore": self.team_score,
            "deadline": self.deadline,
            "history": self.history,
            "selectMode": "flip" if len(self.live()) == 2 else "vote",
        }

    def push(self):
        payload = {"t": "room", "room": self.view()}
        for s in self.seats:
            if not s.left:
                HUB.send_to(s.pid, payload)

    def pool(self):
        """Union of everyone's unlocked games: a veteran can show a rookie something new."""
        ids = set(FREE_GAMES)
        for s in self.live():
            p = DB.by_id(s.pid)
            if p:
                ids.update(games_for(p))
        return [g for g in GAME_IDS if g in ids]

    # -- match flow ------------------------------------------------------
    def start_match(self, pid):
        with self.lock:
            if self.phase != "lobby":
                raise ValueError("The match has already started")
            if pid != self.host:
                raise ValueError("Only the host can start")
            if len(self.live()) < 2:
                raise ValueError("Need at least two players")
            if self.mode == "teams":
                a = sum(1 for s in self.live() if s.team == 0)
                b = sum(1 for s in self.live() if s.team == 1)
                if a == 0 or b == 0:
                    raise ValueError("Both teams need a player")
            self.match_id = "m" + uuid.uuid4().hex[:10]
            self.round = 0
            self.history = []
            self.team_score = [0, 0]
            for s in self.seats:
                s.score = 0
            self.begin_select()

    def begin_select(self):
        with self.lock:
            self.round += 1
            self.game_id = None
            self.flip = None
            self.tally_info = None
            self.result = None
            for s in self.seats:
                s.vote = None
                s.proposal = None
                s.ms = None
                s.misses = 0
                s.progress = 0
                s.ready = False
            self.phase = "select"
            self.push()
            self.after(SELECT_SECONDS, self.close_select)

    def submit_choice(self, pid, game_id):
        """One handler for both mechanisms -- 2 players propose, 3+ vote."""
        with self.lock:
            if self.phase != "select":
                return
            s = self.seat(pid)
            if not s or s.left:
                return
            if game_id not in self.pool():
                raise ValueError("That game is locked")
            if len(self.live()) == 2:
                s.proposal = game_id
            else:
                s.vote = game_id
            self.push()
            pending = [x for x in self.live()
                       if (x.proposal if len(self.live()) == 2 else x.vote) is None]
            if not pending:
                self.close_select()

    def close_select(self):
        with self.lock:
            if self.phase != "select":
                return
            self.cancel_timer()
            live = self.live()
            rng = random.Random("%s|r%d|%d" % (self.match_id, self.round, now_ms()))

            if len(live) == 2:
                # ---- coin flip ------------------------------------------
                a, b = live[0], live[1]
                pa = a.proposal or rng.choice(self.pool())
                pb = b.proposal or rng.choice(self.pool())
                if pa == pb:
                    winner_idx = rng.randint(0, 1)     # same pick: flip is cosmetic
                    self.game_id = pa
                    agreed = True
                else:
                    winner_idx = rng.randint(0, 1)
                    self.game_id = pa if winner_idx == 0 else pb
                    agreed = False
                self.flip = {
                    "faces": [
                        {"id": a.pid, "name": a.name, "avatar": a.avatar, "game": pa},
                        {"id": b.pid, "name": b.name, "avatar": b.avatar, "game": pb},
                    ],
                    "winner": winner_idx,
                    "winnerId": live[winner_idx].pid,
                    "agreed": agreed,
                    "gameId": self.game_id,
                    "spins": rng.randint(4, 7),
                }
                self.phase = "flip"
                self.push()
                self.after(3.6, self.begin_countdown)
            else:
                # ---- vote -----------------------------------------------
                counts = {}
                for s in live:
                    if s.vote:
                        counts[s.vote] = counts.get(s.vote, 0) + 1
                if not counts:
                    counts = {rng.choice(self.pool()): 0}
                best = max(counts.values())
                leaders = sorted([g for g, c in counts.items() if c == best])
                self.game_id = rng.choice(leaders) if len(leaders) > 1 else leaders[0]
                self.tally_info = {
                    "counts": counts,
                    "gameId": self.game_id,
                    "tie": len(leaders) > 1,
                    "leaders": leaders,
                    "votes": [{"id": s.pid, "name": s.name, "avatar": s.avatar, "game": s.vote}
                              for s in live],
                }
                self.phase = "tally"
                self.push()
                self.after(3.2, self.begin_countdown)

    def begin_countdown(self):
        with self.lock:
            if self.phase not in ("flip", "tally"):
                return
            self.seeds = ["%s|r%d|p%d" % (self.match_id, self.round, i)
                          for i in range(ROUNDS_PER_GAME)]
            self.phase = "countdown"
            self.push()
            self.after(COUNTDOWN_SECONDS, self.begin_play)

    def begin_play(self):
        with self.lock:
            if self.phase != "countdown":
                return
            self.phase = "play"
            self.started_at = monotonic_ms()
            self.push()
            self.after(SELECT_SECONDS + 300, self.force_finish)   # hard ceiling

    def set_progress(self, pid, run_id, idx):
        with self.lock:
            if self.phase != "play" or run_id != self.seeds[0]:
                return
            s = self.seat(pid)
            if not s or s.left or s.ms is not None:
                return
            if type(idx) is not int or not 1 <= idx <= ROUNDS_PER_GAME or idx != s.progress + 1:
                return
            s.progress = idx
            payload = {"t": "progress", "id": pid, "progress": s.progress}
            for o in self.live():
                if o.pid != pid:
                    HUB.send_to(o.pid, payload)

    def submit_done(self, pid, run_id, misses):
        with self.lock:
            if self.phase != "play" or run_id != self.seeds[0]:
                return
            s = self.seat(pid)
            if not s or s.left or s.ms is not None:
                return
            if s.progress != ROUNDS_PER_GAME:
                raise ValueError("Finish all five puzzles first")
            if type(misses) is not int or not 0 <= misses <= 10_000:
                raise ValueError("Invalid miss count")
            # Reconnecting must not reset the clock. Use the same round start
            # for everyone and add the wrong-answer penalty once on the server.
            elapsed = max(1, monotonic_ms() - self.started_at)
            s.ms = elapsed + misses * MISS_PENALTY_MS
            s.misses = misses
            self.push()
            pending = [x for x in self.live() if x.ms is None]
            if not pending:
                self.finish_round()
            elif len([x for x in self.live() if x.ms is not None]) == 1:
                self.after(PLAY_GRACE_SECONDS, self.force_finish)

    def force_finish(self):
        with self.lock:
            if self.phase != "play":
                return
            slowest = max([x.ms for x in self.live() if x.ms is not None] or [0])
            for s in self.live():
                if s.ms is None:
                    s.ms = max(slowest, 1.0) + 60000.0    # did not finish
                    s.misses = 0
            self.finish_round()

    def finish_round(self):
        with self.lock:
            if self.phase != "play":
                return
            self.cancel_timer()
            live = self.live()
            if self.mode == "teams":
                totals = [
                    sum(s.ms for s in live if s.team == 0) or float("inf"),
                    sum(s.ms for s in live if s.team == 1) or float("inf"),
                ]
                win_team = 0 if totals[0] < totals[1] else 1
                self.team_score[win_team] += 1
                for s in live:
                    if s.team == win_team:
                        s.score += 1
                self.result = {
                    "mode": "teams",
                    "winTeam": win_team,
                    "totals": [None if t == float("inf") else t for t in totals],
                    "gameId": self.game_id,
                    "rows": self.rows(),
                    "score": list(self.team_score),
                }
            else:
                order = sorted(live, key=lambda s: s.ms)
                winner = order[0]
                winner.score += 1
                self.result = {
                    "mode": "ffa",
                    "winnerId": winner.pid,
                    "winnerName": winner.name,
                    "gameId": self.game_id,
                    "rows": self.rows(),
                }
            self.history.append({
                "round": self.round, "gameId": self.game_id,
                "rows": self.rows(),
            })
            self.phase = "round"
            self.push()
            self.after(6, self.next_round)

    def rows(self):
        rows = [{
            "id": s.pid, "name": s.name, "avatar": s.avatar, "team": s.team,
            "ms": s.ms, "misses": s.misses, "score": s.score,
        } for s in self.live()]
        rows.sort(key=lambda r: (r["ms"] if r["ms"] is not None else 1e12))
        return rows

    def decided(self):
        need = BEST_OF // 2 + 1
        if self.mode == "teams":
            return max(self.team_score) >= need
        return max((s.score for s in self.live()), default=0) >= need

    def next_round(self):
        with self.lock:
            if self.phase != "round":
                return
            if self.decided() or self.round >= BEST_OF:
                self.finish_match()
            else:
                self.begin_select()

    def finish_match(self):
        """The only place in the server that ever writes a win."""
        with self.lock:
            if self.phase != "round":
                return
            self.cancel_timer()
            live = self.live()
            gains = {}
            standings = []

            if self.mode == "teams":
                if self.team_score[0] == self.team_score[1]:
                    self.begin_select()          # sudden death
                    return
                win_team = 0 if self.team_score[0] > self.team_score[1] else 1
                winners = [s for s in live if s.team == win_team]
                losers = [s for s in live if s.team != win_team]
                tally_w = (sum(self.team_score), self.team_score[win_team])
                tally_l = (sum(self.team_score), self.team_score[1 - win_team])
            else:
                best = max((s.score for s in live), default=0)
                leaders = [s for s in live if s.score == best]
                if len(leaders) > 1 and self.round < BEST_OF + 2:
                    self.begin_select()          # sudden death
                    return
                winners = leaders[:1]
                losers = [s for s in live if s not in winners]
                total = sum(s.score for s in live)
                tally_w = (total, winners[0].score if winners else 0)
                tally_l = None

            for s in winners:
                p = DB.by_id(s.pid)
                if p:
                    got = award_win(p, tally_w)
                    gains[s.pid] = [{"item": g["item"], "season": g["season"]} for g in got]
                    standings.append({"id": s.pid, "name": s.name, "avatar": s.avatar,
                                      "team": s.team, "won": True, "score": s.score,
                                      "wins": p["wins"], "streak": p["streak"]})
                    HUB.send_to(s.pid, {"t": "profile", "me": public_player(p, p)})
            for s in losers:
                p = DB.by_id(s.pid)
                if p:
                    award_loss(p, tally_l if self.mode == "teams" else None)
                    standings.append({"id": s.pid, "name": s.name, "avatar": s.avatar,
                                      "team": s.team, "won": False, "score": s.score,
                                      "wins": p["wins"], "streak": p["streak"]})
                    HUB.send_to(s.pid, {"t": "profile", "me": public_player(p, p)})
            DB.save()

            standings.sort(key=lambda r: (-r["score"], r["name"].lower()))
            self.summary = {
                "aborted": False,
                "mode": self.mode,
                "standings": standings,
                "gains": gains,
                "teamScore": list(self.team_score),
                "history": self.history,
            }
            self.phase = "over"
            self.push()
            HUB.broadcast_boards()

    def rematch(self, pid):
        with self.lock:
            if self.phase != "over":
                return
            self.phase = "lobby"
            self.summary = None
            self.result = None
            self.round = 0
            for s in self.seats:
                s.score = 0
                s.ms = None
                s.vote = None
                s.proposal = None
                s.progress = 0
                p = DB.by_id(s.pid)
                if p:
                    s.wins = p["wins"]
                    s.title = p.get("title")
            self.team_score = [0, 0]
            self.push()


# --------------------------------------------------------------------------
# connection hub
# --------------------------------------------------------------------------
class Hub:
    def __init__(self):
        self.lock = threading.RLock()
        self.conns = {}      # conn -> pid
        self.by_pid = {}     # pid -> set of conns
        self.rooms = {}      # code -> Room

    def online_ids(self):
        with self.lock:
            return set(self.by_pid.keys())

    def attach(self, conn, pid):
        with self.lock:
            self.conns[conn] = pid
            self.by_pid.setdefault(pid, set()).add(conn)
        self.notify_friends(pid)

    def detach(self, conn):
        with self.lock:
            pid = self.conns.pop(conn, None)
            if pid and pid in self.by_pid:
                self.by_pid[pid].discard(conn)
                if not self.by_pid[pid]:
                    del self.by_pid[pid]
                    gone = True
                else:
                    gone = False
            else:
                gone = False
        if pid and gone:
            for room in list(self.rooms.values()):
                seat = room.seat(pid)
                if seat and not seat.left:
                    room.disconnect(pid)
            self.notify_friends(pid)

    def send_to(self, pid, obj):
        with self.lock:
            conns = list(self.by_pid.get(pid, ()))
        for c in conns:
            c.send_json(obj)

    def notify_friends(self, pid):
        p = DB.by_id(pid)
        if not p:
            return
        for fid in p.get("friends", []):
            f = DB.by_id(fid)
            if f:
                self.send_to(fid, {"t": "friends", "friends": friends_view(f)})

    def broadcast_boards(self):
        """Each board carries the recipient's own rank, so this is built per
        player rather than once. Fine at this scale, and it means a win moves
        everybody's position on screen the moment it lands."""
        with self.lock:
            pids = list(self.by_pid.keys())
        for pid in pids:
            p = DB.by_id(pid)
            if p:
                self.send_to(pid, {"t": "boards", "boards": boards(p)})


HUB = Hub()


def friends_view(p):
    online = HUB.online_ids()
    out = {"list": [], "requests": [], "sent": []}
    for fid in p.get("friends", []):
        f = DB.by_id(fid)
        if not f:
            continue
        room = None
        for r in HUB.rooms.values():
            s = r.seat(fid)
            if s and not s.left:
                room = {"code": r.code, "phase": r.phase, "mode": r.mode}
                break
        out["list"].append({
            "id": f["id"], "name": f["name"], "avatar": f.get("avatar", 0),
            "wins": f["wins"], "streak": f["streak"], "title": f.get("title"),
            "online": fid in online, "room": room,
        })
    out["list"].sort(key=lambda f: (not f["online"], f["name"].lower()))
    for rid in p.get("requests", []):
        r = DB.by_id(rid)
        if r:
            out["requests"].append({"id": r["id"], "name": r["name"],
                                    "avatar": r.get("avatar", 0), "wins": r["wins"]})
    for sid in p.get("sent", []):
        s = DB.by_id(sid)
        if s:
            out["sent"].append({"id": s["id"], "name": s["name"],
                                "avatar": s.get("avatar", 0)})
    return out


# --------------------------------------------------------------------------
# protocol
# --------------------------------------------------------------------------
NAME_RE = re.compile(r"^[\w \-'.]{2,16}$", re.UNICODE)

# A password guess is cheap for an attacker and expensive for us, so failures
# are counted per account name and the door shuts for a minute after six.
THROTTLE = {}
THROTTLE_LOCK = threading.Lock()
THROTTLE_MAX = 6
THROTTLE_WINDOW = 60.0


def throttle_check(key):
    with THROTTLE_LOCK:
        rec = THROTTLE.get(key)
        if not rec:
            return
        fails, until = rec
        if fails >= THROTTLE_MAX and time.time() < until:
            raise ValueError("Too many attempts — wait a minute and try again")


def throttle_fail(key):
    with THROTTLE_LOCK:
        fails, until = THROTTLE.get(key, (0, 0.0))
        if time.time() >= until:
            fails = 0
        THROTTLE[key] = (fails + 1, time.time() + THROTTLE_WINDOW)


def throttle_clear(key):
    with THROTTLE_LOCK:
        THROTTLE.pop(key, None)


def check_name(name, exclude=None):
    name = (name or "").strip()
    if not NAME_RE.match(name):
        raise ValueError("Usernames are 2–16 letters, numbers, spaces or - . _")
    other = DB.by_name(name)
    if other and other["id"] != exclude:
        raise ValueError("That username is taken")
    return name


def check_new_password(password):
    password = password or ""
    if len(password) < MIN_PASSWORD:
        raise ValueError("Passwords need at least %d characters" % MIN_PASSWORD)
    if len(password) > 200:
        raise ValueError("That password is too long")
    return password


class Session:
    """Per-connection protocol state."""

    def __init__(self, conn):
        self.conn = conn
        self.player = None

    @property
    def pid(self):
        return self.player["id"] if self.player else None

    def reply(self, obj):
        self.conn.send_json(obj)

    def error(self, msg, ref=None):
        self.reply({"t": "error", "message": msg, "ref": ref})

    def room(self):
        if not self.pid:
            return None
        for r in HUB.rooms.values():
            s = r.seat(self.pid)
            if s and not s.left:
                return r
        return None

    # ---------------------------------------------------------------- entry
    # The only messages a stranger may send. `ping` is in here because it is a
    # keepalive: it reads nothing and writes nothing, and answering it with an
    # error means an idle signed-out tab collects one every 25 seconds.
    OPEN = ("hello", "register", "login", "ping")

    def handle(self, msg):
        kind = msg.get("t")
        ref = msg.get("ref")
        try:
            if kind == "ping":
                return self.reply({"t": "pong", "time": now_ms()})
            if kind in self.OPEN:
                return getattr(self, str(kind))(msg)
            if not self.player:
                return self.error("Sign in first", ref)
            fn = getattr(self, "do_" + str(kind).replace(".", "_"), None)
            if not fn:
                return self.error("Unknown message: %s" % kind, ref)
            fn(msg)
        except ValueError as exc:
            self.error(str(exc), ref)
        except Exception as exc:                              # noqa: BLE001
            log("handler %s failed: %r" % (kind, exc))
            self.error("Server hiccup", ref)

    # ------------------------------------------------------------------ auth
    def enter(self, player):
        """Everything a freshly signed-in connection needs, in one place."""
        player["lastSeen"] = now_ms()
        DB.save()
        self.player = player
        HUB.attach(self.conn, player["id"])
        self.reply({"t": "welcome", "me": public_player(player, player),
                    "catalog": CATALOG, "seasonDaysLeft": season_days_left(),
                    "minPassword": MIN_PASSWORD})
        self.reply({"t": "friends", "friends": friends_view(player)})
        self.reply({"t": "boards", "boards": boards(player)})
        self.reply({"t": "announcements", "inbox": inbox(player)})
        room = self.room()
        if room:
            room.reconnect(self.pid)

    def hello(self, msg):
        """Resume a session from the token the client kept. No token, no entry:
        an account is a name and a password now, and this is only the shortcut
        that keeps a refresh from asking for them again."""
        player = DB.by_token(msg.get("token"))
        if not player:
            return self.error("Session expired — sign in again", msg.get("ref"))
        self.enter(player)

    def register(self, msg):
        if self.player:
            raise ValueError("Already signed in")
        name = check_name(msg.get("name"))
        password = check_new_password(msg.get("password"))
        self.enter(DB.create_player(name, password))

    def login(self, msg):
        if self.player:
            raise ValueError("Already signed in")
        name = (msg.get("name") or "").strip()
        key = name.lower()
        # An empty record is not a wrong password, and saying so matters: an
        # ephemeral host wipes data.json on every restart, and the vague answer
        # below sends someone off to retype a password that was always right
        # until the throttle locks the door on them. Nothing to guess at here,
        # so nothing to throttle either.
        if not DB.data["players"]:
            raise ValueError("This server has no accounts — the record was reset. "
                             "Create one to start again.")
        throttle_check(key)
        player = DB.by_name(name)
        if not player or not player.get("pw"):
            throttle_fail(key)
            # A nameless account is one from before passwords existed; it can
            # only come back through its stored token, then claim a password.
            raise ValueError("No account with that name and password")
        if not check_password(player["pw"], msg.get("password")):
            throttle_fail(key)
            raise ValueError("No account with that name and password")
        throttle_clear(key)
        self.enter(player)

    def do_password_set(self, msg):
        """Set or change the password. An account that already has one must
        prove it; a legacy account resumed by token is claiming one."""
        if self.player.get("pw") and not check_password(self.player["pw"], msg.get("current")):
            throttle_fail(self.player["name"].lower())
            raise ValueError("That is not your current password")
        token = DB.set_password(self.player, check_new_password(msg.get("next")))
        self.reply({"t": "token", "token": token})
        self.reply({"t": "profile", "me": public_player(self.player, self.player)})
        self.reply({"t": "toast", "message": "Password saved"})

    # ---------------------------------------------------------------- profile
    def do_rename(self, msg):
        DB.rename(self.player, check_name(msg.get("name"), exclude=self.pid))
        self.reply({"t": "profile", "me": public_player(self.player, self.player)})
        HUB.notify_friends(self.pid)

    def do_equip(self, msg):
        item_id = msg.get("id")
        item = next((c for c in CATALOG if c["id"] == item_id), None)
        if not item or not owns(self.player, item):
            raise ValueError("Not unlocked")
        if item["kind"] == "theme":
            self.player["theme"] = None if self.player.get("theme") == item["value"] else item["value"]
            if not self.player["theme"]:
                self.player["theme"] = "core"
        elif item["kind"] == "title":
            self.player["title"] = None if self.player.get("title") == item_id else item_id
        else:
            raise ValueError("That is not equippable")
        DB.save()
        self.reply({"t": "profile", "me": public_player(self.player, self.player)})

    def do_avatar(self, msg):
        self.player["avatar"] = int(msg.get("seed", 0)) % 10000
        DB.save()
        self.reply({"t": "profile", "me": public_player(self.player, self.player)})

    def do_boards_get(self, msg):
        self.reply({"t": "boards", "boards": boards(self.player)})

    def do_profile_get(self, msg):
        p = DB.by_id(msg.get("id"))
        if not p:
            raise ValueError("No such player")
        self.reply({"t": "profile.card", "player": public_player(p)})

    # ---------------------------------------------------------- announcements
    def do_announce_get(self, msg):
        self.reply({"t": "announcements", "inbox": inbox(self.player)})
        if is_owner(self.player):
            self.reply({"t": "announce.log", "log": announcement_log(),
                        "players": self.directory()})

    def do_announce_dismiss(self, msg):
        aid = msg.get("id")
        seen = self.player.setdefault("seenAnn", [])
        if aid and aid not in seen:
            seen.append(aid)
            del seen[:-200]
            DB.save()
        self.reply({"t": "announcements", "inbox": inbox(self.player)})

    def do_announce_send(self, msg):
        """Owner only. Either everyone playing, or one named account."""
        if not is_owner(self.player):
            raise ValueError("Only the owner can post announcements")
        text = (msg.get("text") or "").strip()
        if not text:
            raise ValueError("Write something first")
        if len(text) > ANNOUNCE_MAX:
            raise ValueError("Announcements are %d characters or fewer" % ANNOUNCE_MAX)
        scope = "direct" if msg.get("scope") == "direct" else "all"
        target = None
        if scope == "direct":
            target = DB.by_id(msg.get("to")) or DB.by_code(msg.get("to") or "") \
                or DB.by_name(msg.get("to") or "")
            if not target:
                raise ValueError("No such player")

        item = {
            "id": "a" + uuid.uuid4().hex[:10],
            "text": text,
            "scope": scope,
            "to": target["id"] if target else None,
            "from": self.pid,
            "fromName": self.player["name"],
            "avatar": self.player.get("avatar", 0),
            "created": now_ms(),
        }
        DB.add_announcement(item)

        if scope == "all":
            for pid in list(HUB.online_ids()):
                p = DB.by_id(pid)
                if p:
                    HUB.send_to(pid, {"t": "announcements", "inbox": inbox(p)})
                    if pid != self.pid:
                        HUB.send_to(pid, {"t": "toast", "message": "📣 " + text[:80]})
            self.reply({"t": "toast", "message": "Posted to everyone"})
        else:
            HUB.send_to(target["id"], {"t": "announcements", "inbox": inbox(target)})
            HUB.send_to(target["id"], {"t": "toast",
                                       "message": "📣 Message from %s" % self.player["name"]})
            self.reply({"t": "toast", "message": "Sent to " + target["name"]})
        self.reply({"t": "announce.log", "log": announcement_log(),
                    "players": self.directory()})

    def do_announce_delete(self, msg):
        if not is_owner(self.player):
            raise ValueError("Only the owner can remove announcements")
        aid = msg.get("id")
        items = DB.announcements()
        keep = [a for a in items if a["id"] != aid]
        if len(keep) == len(items):
            raise ValueError("No such announcement")
        items[:] = keep
        DB.save()
        for pid in list(HUB.online_ids()):
            p = DB.by_id(pid)
            if p:
                HUB.send_to(pid, {"t": "announcements", "inbox": inbox(p)})
        self.reply({"t": "announce.log", "log": announcement_log(),
                    "players": self.directory()})

    def directory(self):
        """The owner's recipient picker: every account, so a private note can
        reach someone who is not on the friends list."""
        if not is_owner(self.player):
            return []
        online = HUB.online_ids()
        rows = [{"id": p["id"], "name": p["name"], "avatar": p.get("avatar", 0),
                 "wins": p["wins"], "code": p["code"], "online": p["id"] in online,
                 "lastSeen": p.get("lastSeen", 0)}
                for p in DB.all_players()]
        rows.sort(key=lambda r: (not r["online"], r["name"].lower()))
        return rows

    # ---------------------------------------------------------------- friends
    def push_friends(self, pid=None):
        pid = pid or self.pid
        p = DB.by_id(pid)
        if p:
            HUB.send_to(pid, {"t": "friends", "friends": friends_view(p)})

    def do_friend_add(self, msg):
        code = (msg.get("code") or "").strip().upper()
        other = DB.by_code(code)
        if not other:
            raise ValueError("No player with that code")
        if other["id"] == self.pid:
            raise ValueError("That is your own code")
        if other["id"] in self.player["friends"]:
            raise ValueError("Already friends")
        if self.pid in other.get("requests", []):
            raise ValueError("Request already sent")
        if other["id"] in self.player.get("requests", []):
            return self.do_friend_accept({"id": other["id"]})   # they asked first
        other.setdefault("requests", []).append(self.pid)
        self.player.setdefault("sent", []).append(other["id"])
        DB.save()
        self.push_friends()
        self.push_friends(other["id"])
        HUB.send_to(other["id"], {"t": "toast",
                                  "message": "%s wants to be friends" % self.player["name"]})

    def do_friend_accept(self, msg):
        other = DB.by_id(msg.get("id"))
        if not other or other["id"] not in self.player.get("requests", []):
            raise ValueError("No such request")
        self.player["requests"].remove(other["id"])
        if self.pid in other.get("sent", []):
            other["sent"].remove(self.pid)
        if other["id"] not in self.player["friends"]:
            self.player["friends"].append(other["id"])
        if self.pid not in other["friends"]:
            other["friends"].append(self.pid)
        DB.save()
        self.push_friends()
        self.push_friends(other["id"])
        HUB.send_to(other["id"], {"t": "toast",
                                  "message": "%s accepted your request" % self.player["name"]})

    def do_friend_decline(self, msg):
        other_id = msg.get("id")
        if other_id in self.player.get("requests", []):
            self.player["requests"].remove(other_id)
        other = DB.by_id(other_id)
        if other and self.pid in other.get("sent", []):
            other["sent"].remove(self.pid)
        DB.save()
        self.push_friends()
        if other:
            self.push_friends(other_id)

    def do_friend_remove(self, msg):
        other = DB.by_id(msg.get("id"))
        if not other:
            raise ValueError("No such player")
        if other["id"] in self.player["friends"]:
            self.player["friends"].remove(other["id"])
        if self.pid in other["friends"]:
            other["friends"].remove(self.pid)
        DB.save()
        self.push_friends()
        self.push_friends(other["id"])

    def do_friend_invite(self, msg):
        room = self.room()
        if not room:
            raise ValueError("You are not in a room")
        target = msg.get("id")
        if target not in self.player["friends"]:
            raise ValueError("Not on your friends list")
        if target not in HUB.online_ids():
            raise ValueError("They are offline")
        HUB.send_to(target, {"t": "invite", "from": self.player["name"],
                             "avatar": self.player.get("avatar", 0),
                             "code": room.code, "mode": room.mode})
        self.reply({"t": "toast", "message": "Invite sent"})

    # ---------------------------------------------------------------- rooms
    def do_room_create(self, msg):
        old = self.room()
        if old:
            old.remove(self.pid)
        mode = "teams" if msg.get("mode") == "teams" else "ffa"
        room = Room(self.player, mode)
        HUB.rooms[room.code] = room
        room.push()

    def do_room_join(self, msg):
        code = (msg.get("code") or "").strip().upper()
        room = HUB.rooms.get(code)
        if not room:
            raise ValueError("No room with that code")
        old = self.room()
        if old and old is not room:
            old.remove(self.pid)
        room.add(self.player)
        room.push()

    def do_room_leave(self, msg):
        room = self.room()
        if room:
            room.remove(self.pid)
        self.reply({"t": "room", "room": None})

    def do_room_team(self, msg):
        room = self.room()
        if not room or room.mode != "teams" or room.phase != "lobby":
            raise ValueError("Cannot switch teams now")
        seat = room.seat(self.pid)
        seat.team = 1 if int(msg.get("team", 0)) else 0
        room.push()

    def do_room_start(self, msg):
        room = self.room()
        if not room:
            raise ValueError("You are not in a room")
        room.start_match(self.pid)

    def do_room_rematch(self, msg):
        room = self.room()
        if room:
            room.rematch(self.pid)

    # ---------------------------------------------------------------- match
    def do_choose(self, msg):
        room = self.room()
        if not room:
            raise ValueError("You are not in a room")
        room.submit_choice(self.pid, msg.get("gameId"))

    def do_progress(self, msg):
        room = self.room()
        if room:
            room.set_progress(self.pid, msg.get("runId"), msg.get("idx"))

    def do_done(self, msg):
        room = self.room()
        if room:
            room.submit_done(self.pid, msg.get("runId"), msg.get("misses"))

    def do_forfeit(self, msg):
        room = self.room()
        if room:
            room.remove(self.pid)
        self.reply({"t": "room", "room": None})

    def do_ping(self, msg):
        self.reply({"t": "pong", "time": now_ms()})


# --------------------------------------------------------------------------
# WebSocket transport
# --------------------------------------------------------------------------
class WSConn:
    """One upgraded socket. Framing per RFC 6455, text frames only."""

    def __init__(self, sock):
        self.sock = sock
        self.wlock = threading.Lock()
        self.open = True

    def send_json(self, obj):
        try:
            self.send_text(json.dumps(obj, default=str))
        except (OSError, ValueError):
            self.open = False

    def send_text(self, text):
        self.send_frame(0x1, text.encode("utf-8"))

    def send_frame(self, opcode, payload):
        header = bytearray()
        header.append(0x80 | opcode)
        n = len(payload)
        if n < 126:
            header.append(n)
        elif n < 65536:
            header.append(126)
            header += struct.pack(">H", n)
        else:
            header.append(127)
            header += struct.pack(">Q", n)
        with self.wlock:
            if not self.open:
                return
            self.sock.sendall(bytes(header) + payload)

    def close(self):
        self.open = False
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


def read_exactly(sock, n):
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("closed")
        buf += chunk
    return buf


def ws_loop(sock, conn):
    session = Session(conn)
    buffer = []
    try:
        while conn.open:
            b1, b2 = read_exactly(sock, 2)
            fin = b1 & 0x80
            opcode = b1 & 0x0F
            masked = b2 & 0x80
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack(">H", read_exactly(sock, 2))[0]
            elif length == 127:
                length = struct.unpack(">Q", read_exactly(sock, 8))[0]
            if length > 1 << 20:
                break
            mask = read_exactly(sock, 4) if masked else b""
            data = read_exactly(sock, length) if length else b""
            if masked:
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))

            if opcode == 0x8:                       # close
                break
            if opcode == 0x9:                       # ping
                conn.send_frame(0xA, data)
                continue
            if opcode == 0xA:                       # pong
                continue
            if opcode in (0x1, 0x0):
                buffer.append(data)
                if not fin:
                    continue
                raw = b"".join(buffer)
                buffer = []
                try:
                    msg = json.loads(raw.decode("utf-8"))
                except (ValueError, UnicodeDecodeError):
                    continue
                if isinstance(msg, dict):
                    session.handle(msg)
    except (ConnectionError, OSError, struct.error):
        pass
    finally:
        HUB.detach(conn)
        conn.close()


# --------------------------------------------------------------------------
# HTTP + upgrade
# --------------------------------------------------------------------------
MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "Thinkoff"

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/ws":
            return self.upgrade()
        if path == "/api/boards":
            return self.json_out(boards())
        if path == "/api/health":
            # `store` is here because "0 players" looks identical whether the
            # record is an empty remote key or a file on a box that just wiped
            # itself, and telling those two apart is the whole question when
            # the accounts have gone missing. It names the backend, never the
            # credentials.
            return self.json_out({"ok": True, "players": len(DB.data["players"]),
                                  "rooms": len(HUB.rooms), "online": len(HUB.online_ids()),
                                  "store": "kv" if DB.store.remote else "file"})
        self.static(path)

    def json_out(self, obj):
        body = json.dumps(obj, default=str).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        rel = os.path.normpath(path.lstrip("/"))
        full = os.path.join(ROOT, rel)
        if not full.startswith(ROOT) or not os.path.isfile(full):
            self.send_error(404, "Not found")
            return
        ext = os.path.splitext(full)[1].lower()
        try:
            with open(full, "rb") as fh:
                body = fh.read()
        except IOError:
            self.send_error(404, "Not found")
            return
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def upgrade(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if not key or "websocket" not in (self.headers.get("Upgrade") or "").lower():
            self.send_error(400, "Expected a WebSocket upgrade")
            return
        accept = base64.b64encode(
            hashlib.sha1(key.encode("ascii") + WS_MAGIC).digest()
        ).decode("ascii")
        self.wfile.write(
            ("HTTP/1.1 101 Switching Protocols\r\n"
             "Upgrade: websocket\r\n"
             "Connection: Upgrade\r\n"
             "Sec-WebSocket-Accept: %s\r\n\r\n" % accept).encode("ascii")
        )
        self.wfile.flush()
        self.close_connection = True
        sock = self.connection
        sock.settimeout(None)
        conn = WSConn(sock)
        ws_loop(sock, conn)


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def main():
    ap = argparse.ArgumentParser(description="Thinkoff online server")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8080)))
    ap.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"))
    args = ap.parse_args()

    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True
    log("serving %s" % ROOT)
    log("local    http://localhost:%d" % args.port)
    log("this LAN http://%s:%d   <- open this on other devices" % (lan_ip(), args.port))

    # A host stopping the container sends SIGTERM and then waits a few seconds.
    # That is long enough to write the coalesced changes out, and the last few
    # seconds before a deploy are exactly when somebody is mid-match.
    # shutdown() waits for the serve_forever loop to stop, and a signal handler
    # runs *on* the main thread -- calling it here directly would have the loop
    # waiting on itself. It has to come from somewhere else.
    def goodbye(_sig, _frame):
        log("stopping")
        threading.Thread(target=srv.shutdown, daemon=True).start()

    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            signal.signal(sig, goodbye)
        except (ValueError, OSError):
            pass                    # not the main thread, or a platform without it

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        log("bye")
    finally:
        DB.flush()
        srv.server_close()


if __name__ == "__main__":
    main()
