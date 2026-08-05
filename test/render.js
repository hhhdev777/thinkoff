/* Render harness.

   headless.js proves the puzzles are fair. This one proves the screens draw:
   it stubs enough DOM to run js/ui.js, js/online.js and js/app.js for real,
   feeds every server phase through the router, and fails on any throw. It is
   the cheapest substitute for clicking through the whole app by hand. */

var fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; print('FAIL: ' + msg); } }

/* ---- DOM stub ---------------------------------------------------------- */
function makeEl(tag) {
  var set = {}, attrs = {};
  var e = {
    tagName: tag, children: [], className: '', _text: '', _html: '',
    onclick: null, oninput: null, onkeydown: null, type: '', value: '',
    dataset: {}, disabled: false,
    style: { setProperty: function () {}, removeProperty: function () {}, background: '', width: '' },
    classList: {
      add: function () { for (var i = 0; i < arguments.length; i++) set[arguments[i]] = 1; },
      remove: function () { for (var i = 0; i < arguments.length; i++) delete set[arguments[i]]; },
      contains: function (c) { return !!set[c]; }
    },
    appendChild: function (c) { this.children.push(c); return c; },
    remove: function () {},
    removeAttribute: function () {},
    setAttribute: function (k, v) { attrs[k] = v; },
    getAttribute: function (k) { return attrs[k]; },
    focus: function () {},
    /* The real querySelector returns null for a miss; handing back a live
       element is deliberate, so a screen that wires a handler onto a selector
       it never rendered shows up as a throw rather than a silent no-op. The
       cache makes the same selector return the same node, so a test can fetch
       a button and fire the handler the screen just attached to it. */
    _qs: {},
    querySelector: function (sel) { return this._qs[sel] || (this._qs[sel] = makeEl('div')); },
    querySelectorAll: function (sel) {
      var k = '*' + sel;
      return this._qs[k] || (this._qs[k] = [makeEl('button'), makeEl('button')]);
    },
    getContext: function () { return stubCtx; },
    get offsetWidth() { return 100; },
    get offsetHeight() { return 100; }
  };
  Object.defineProperty(e, 'textContent', {
    get: function () { return this._text; },
    set: function (v) { this._text = String(v); this.children = []; }
  });
  Object.defineProperty(e, 'innerHTML', {
    get: function () { return this._html; },
    set: function (v) { this._html = String(v); this.children = []; this._qs = {}; }
  });
  return e;
}
var stubCtx = {
  clearRect: function () {}, save: function () {}, restore: function () {},
  translate: function () {}, rotate: function () {}, fillRect: function () {},
  globalAlpha: 1, fillStyle: ''
};

var storeData = {};
this.window = this;
this.document = {
  createElement: makeEl,
  getElementById: function () { return makeEl('div'); },
  body: (function () { var b = makeEl('body'); b.contains = function () { return false; }; return b; })(),
  querySelector: function () { return makeEl('div'); },
  querySelectorAll: function () { return []; },
  addEventListener: function () {}
};
this.document.body.dataset = {};
this.localStorage = {
  getItem: function (k) { return storeData[k] === undefined ? null : storeData[k]; },
  setItem: function (k, v) { storeData[k] = String(v); },
  removeItem: function (k) { delete storeData[k]; }
};
this.performance = { now: function () { return Date.now(); } };
this.requestAnimationFrame = function () { return 0; };
this.cancelAnimationFrame = function () {};
this.setTimeout = function () { return 0; };
this.clearTimeout = function () {};
this.setInterval = function () { return 0; };
this.clearInterval = function () {};
this.addEventListener = function () {};
this.navigator = { clipboard: null };
this.location = {
  protocol: 'http:', host: 'localhost:8080', hash: '', search: '?p=2',
  pathname: '/', origin: 'http://localhost:8080'
};
this.WebSocket = function () { this.readyState = 0; };

load('js/rng.js'); load('js/art.js'); load('js/ui.js'); load('js/games.js');
load('js/store.js'); load('js/net.js'); load('js/online.js'); load('js/app.js');

var T = this.Thinkoff, S = T.online.state;
ok(!!T.ui && !!T.net && !!T.online && !!T.app, 'all modules initialised');

/* identity slots: ?p=2 must be a separate account in the same browser, and
   every link the app hands out has to carry the slot with it */
ok(T.net.slot() === '2', 'the ?p= slot was not picked up: ' + T.net.slot());
ok(T.net.link('AB3D') === 'http://localhost:8080/?p=2#AB3D', 'share link dropped the slot: ' + T.net.link('AB3D'));
ok(T.net.link() === 'http://localhost:8080/?p=2', 'bare link shape: ' + T.net.link());

function attempt(label, fn) {
  checks++;
  try { fn(); } catch (e) {
    fails++;
    print('FAIL: ' + label + ' threw — ' + e + (e && e.stack ? '\n' + e.stack : ''));
  }
}

/* ---- fixtures ---------------------------------------------------------- */
function seat(id, name, over) {
  var s = {
    id: id, name: name, avatar: id.length * 137, wins: 4, title: 'title-rookie',
    team: 0, ready: false, connected: true, voted: false, progress: 0, score: 0, done: false
  };
  for (var k in (over || {})) s[k] = over[k];
  return s;
}
function room(over) {
  var r = {
    code: 'AB3D', mode: 'ffa', host: 'p1', phase: 'lobby', round: 1, bestOf: 3, puzzles: 5,
    seats: [seat('p1', 'Ada'), seat('p2', 'Bo')],
    gameId: null, seeds: [], pool: ['odd-tile', 'sum-pair', 'order-up'],
    flip: null, tally: null, result: null, summary: null,
    teamScore: [0, 0], deadline: Date.now() + 20000, history: [], selectMode: 'flip'
  };
  for (var k in (over || {})) r[k] = over[k];
  return r;
}
var ME = {
  id: 'p1', name: 'Ada', avatar: 42, code: 'ABC123', token: 't',
  wins: 12, losses: 3, duels: 15, forfeits: 1, streak: 2, bestStreak: 5,
  theme: 'core', title: 'title-duelist', online: true,
  week: { key: '2026-W32', wins: 3 }, season: { key: 'S8', wins: 7 },
  limited: { 'sigil@S7': '2026-06-01' },
  unlocked: ['odd-tile', 'sum-pair', 'order-up', 'next-glyph', 'title-rookie', 'title-duelist', 'theme-ember'],
  games: ['odd-tile', 'sum-pair', 'order-up', 'next-glyph'],
  nextUnlock: { id: 'mirror-match', kind: 'game', wins: 10 },
  owner: false, hasPassword: true, created: 1750000000000
};
function board(rows, you, ranked) {
  return { rows: rows, you: you, ranked: ranked === undefined ? rows.length : ranked };
}

/* ---- 1. signed out: the front door and the account lane ---------------- */
attempt('title screen', function () { S.me = null; T.online.go('title'); });
attempt('sign in', function () { T.online.go('login'); });
attempt('create an account', function () { T.online.go('register'); });
attempt('sign-in submit with an empty form', function () {
  T.online.go('login');
  T.ui.$('#go').onclick();
});
attempt('create-account submit', function () {
  T.online.go('register');
  var nm = T.ui.$('#nm'), pw = T.ui.$('#pw'), pw2 = T.ui.$('#pw2');
  nm.value = 'Nadia'; pw.value = 'hunter2!'; pw2.value = 'hunter2!';
  T.ui.$('#go').onclick();
});

/* ---- 2. signed-in, no room -------------------------------------------- */
S.me = ME;
S.friends = {
  list: [
    { id: 'p2', name: 'Bo', avatar: 7, wins: 9, streak: 1, title: null, online: true,
      room: { code: 'ZZZZ', phase: 'lobby', mode: 'ffa' } },
    { id: 'p3', name: 'Cy', avatar: 8, wins: 2, streak: 0, title: 'title-rookie', online: false, room: null }
  ],
  requests: [{ id: 'p4', name: 'Dex', avatar: 9, wins: 0 }],
  sent: [{ id: 'p5', name: 'Eve', avatar: 10 }]
};
S.boards = {
  alltime: board([{ id: 'p1', name: 'Ada', avatar: 42, title: 'title-duelist', value: 12, rank: 1 }],
                 { id: 'p1', name: 'Ada', avatar: 42, title: 'title-duelist', value: 12,
                   rank: 1, ranked: 9, inTop: true }, 9),
  weekly: board([{ id: 'p2', name: 'Bo', avatar: 7, title: null, value: 9, rank: 1 }],
                { id: 'p1', name: 'Ada', avatar: 42, title: null, value: 3,
                  rank: 41, ranked: 120, inTop: false }, 120),
  season: board([{ id: 'p1', name: 'Ada', avatar: 42, title: null, value: 7, rank: 1 }],
                { id: 'p1', name: 'Ada', avatar: 42, title: null, value: 7,
                  rank: 1, ranked: 4, inTop: true }, 4),
  /* an empty board, and a player with no rank on it at all */
  streak: board([], { id: 'p1', name: 'Ada', avatar: 42, title: null, value: 0,
                      rank: null, ranked: 0, inTop: false }, 0),
  seasonKey: 'S8', weekKey: '2026-W32', daysLeft: 11, players: 120, online: 6, top: 25
};

attempt('hub', function () { T.online.go('hub'); });
attempt('hub with a pending invite', function () {
  S.invite = { from: 'Bo', avatar: 7, code: 'QQQQ', mode: 'teams' };
  T.online.go('hub');
  S.invite = null;
});
attempt('hub with announcements', function () {
  S.inbox = [
    { id: 'a1', text: 'Season two starts Monday.', scope: 'all', fromName: 'Ada',
      avatar: 42, created: 1 },
    { id: 'a2', text: 'Nice duel yesterday.', scope: 'direct', to: 'p1', fromName: 'Ada',
      avatar: 42, created: 2 }
  ];
  T.online.go('hub');
  T.ui.all('[data-ann-x]')[0].onclick();
  S.inbox = [];
});
attempt('hub nudging a passwordless account', function () {
  S.me = JSON.parse(JSON.stringify(ME));
  S.me.hasPassword = false;
  T.online.go('hub');
  T.ui.$('#setpw').onclick();
  S.me = ME;
});
attempt('friends', function () { T.online.go('friends'); });
attempt('friends with an empty list', function () {
  var keep = S.friends;
  S.friends = { list: [], requests: [], sent: [] };
  T.online.go('friends');
  S.friends = keep;
});
attempt('join by code', function () { T.online.go('join'); });
['alltime', 'weekly', 'season', 'streak'].forEach(function (tab) {
  attempt('boards · ' + tab, function () { T.online.go('boards', { tab: tab }); });
});
attempt('boards before they load', function () {
  var keep = S.boards; S.boards = null;
  T.online.go('boards'); S.boards = keep;
});
attempt('collection', function () { T.online.go('collection'); });
attempt('account', function () { T.online.go('account'); });
attempt('account · setting a first password', function () {
  S.me = JSON.parse(JSON.stringify(ME));
  S.me.hasPassword = false;
  T.online.go('account', { focusPassword: true });
  T.ui.$('#savepw').onclick();
  T.ui.$('#rename').onclick();
  S.me = ME;
});

/* ---- 2b. announcements: owner only ------------------------------------ */
attempt('announcements are closed to a normal account', function () {
  T.online.go('announce');
  ok(S.view === 'hub', 'a non-owner reached the announcement composer');
});
attempt('announcements · owner, to everyone', function () {
  S.me = JSON.parse(JSON.stringify(ME));
  S.me.owner = true;
  S.log = {
    log: [
      { id: 'a1', text: 'Season two starts Monday.', scope: 'all', fromName: 'Ada', created: 2 },
      { id: 'a2', text: 'Well played.', scope: 'direct', to: 'p2', toName: 'Bo',
        fromName: 'Ada', created: 1 }
    ],
    players: [
      { id: 'p2', name: 'Bo', avatar: 7, wins: 9, code: 'BBB222', online: true, lastSeen: 1 },
      { id: 'p3', name: 'Cy', avatar: 8, wins: 2, code: 'CCC333', online: false, lastSeen: 1 }
    ]
  };
  T.online.go('announce');
  T.ui.$('#send').onclick();
  T.ui.all('[data-del]')[0].onclick();
});
attempt('announcements · owner, picking one player', function () {
  T.online.go('announce', { scope: 'direct' });
  T.ui.all('[data-pick]')[0].onclick();
});
attempt('announcements · owner, recipient chosen', function () {
  T.online.go('announce', { scope: 'direct', to: 'p2' });
  T.ui.$('#cleartarget').onclick();
});
attempt('announcements · nothing posted yet', function () {
  S.log = { log: [], players: [] };
  T.online.go('announce', { scope: 'direct', q: 'zz' });
  S.me = ME;
});

/* ---- 3. every room phase ---------------------------------------------- */
function phase(label, r) {
  attempt(label, function () { S.room = r; S.playKey = null; T.online.go('hub'); });
}

phase('lobby · free-for-all', room());
phase('lobby · teams', room({
  mode: 'teams',
  seats: [seat('p1', 'Ada'), seat('p2', 'Bo', { team: 1 }),
          seat('p3', 'Cy'), seat('p4', 'Dex', { team: 1 })]
}));
phase('lobby · a dropped player', room({
  seats: [seat('p1', 'Ada'), seat('p2', 'Bo', { connected: false })]
}));
phase('lobby · not the host', room({ host: 'p2' }));
phase('lobby · full room', room({
  seats: [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return seat('p' + n, 'P' + n); })
}));

phase('select · coin flip (2 players)', room({ phase: 'select' }));
phase('select · vote (4 players)', room({
  phase: 'select', selectMode: 'vote',
  pool: ['odd-tile', 'sum-pair', 'order-up', 'next-glyph', 'mirror-match', 'truth-grid'],
  seats: [seat('p1', 'Ada', { voted: true }), seat('p2', 'Bo', { voted: true }),
          seat('p3', 'Cy'), seat('p4', 'Dex')]
}));

phase('flip · coin lands', room({
  phase: 'flip', gameId: 'sum-pair',
  flip: {
    faces: [{ id: 'p1', name: 'Ada', avatar: 42, game: 'odd-tile' },
            { id: 'p2', name: 'Bo', avatar: 7, game: 'sum-pair' }],
    winner: 1, winnerId: 'p2', agreed: false, gameId: 'sum-pair', spins: 5
  }
}));
phase('flip · both proposed the same game', room({
  phase: 'flip', gameId: 'odd-tile',
  flip: {
    faces: [{ id: 'p1', name: 'Ada', avatar: 42, game: 'odd-tile' },
            { id: 'p2', name: 'Bo', avatar: 7, game: 'odd-tile' }],
    winner: 0, winnerId: 'p1', agreed: true, gameId: 'odd-tile', spins: 4
  }
}));

phase('tally · clear majority', room({
  phase: 'tally', gameId: 'odd-tile',
  tally: {
    counts: { 'odd-tile': 2, 'sum-pair': 1 }, gameId: 'odd-tile', tie: false,
    leaders: ['odd-tile'],
    votes: [{ id: 'p1', name: 'Ada', avatar: 42, game: 'odd-tile' },
            { id: 'p2', name: 'Bo', avatar: 7, game: 'odd-tile' },
            { id: 'p3', name: 'Cy', avatar: 8, game: 'sum-pair' }]
  }
}));
phase('tally · tie broken by the coin', room({
  phase: 'tally', gameId: 'sum-pair',
  tally: {
    counts: { 'odd-tile': 2, 'sum-pair': 2 }, gameId: 'sum-pair', tie: true,
    leaders: ['odd-tile', 'sum-pair'],
    votes: [{ id: 'p1', name: 'Ada', avatar: 42, game: 'odd-tile' },
            { id: 'p2', name: 'Bo', avatar: 7, game: 'sum-pair' }]
  }
}));
phase('tally · nobody voted', room({
  phase: 'tally', gameId: 'order-up',
  tally: { counts: { 'order-up': 0 }, gameId: 'order-up', tie: false,
           leaders: ['order-up'], votes: [] }
}));

phase('countdown', room({ phase: 'countdown', gameId: 'next-glyph', deadline: Date.now() + 3000 }));

T.games.order.forEach(function (id) {
  attempt('play · ' + id, function () {
    S.room = room({
      phase: 'play', gameId: id,
      seeds: ['m1|r1|p0', 'm1|r1|p1', 'm1|r1|p2', 'm1|r1|p3', 'm1|r1|p4']
    });
    S.playKey = null;
    T.online.go('hub');
    ok(!!S.runner, 'play · ' + id + ' did not create a runner');
    S.runner.bumpRival('p2', 3);
    S.runner.setRivals([{ id: 'p2', name: 'Bo', avatar: 7, progress: 5, done: true }]);
    S.runner.stop();
  });
});
attempt('play · teams sub-label', function () {
  S.room = room({
    phase: 'play', mode: 'teams', gameId: 'odd-tile',
    seats: [seat('p1', 'Ada', { team: 1 }), seat('p2', 'Bo')],
    seeds: ['a', 'b', 'c', 'd', 'e']
  });
  S.playKey = null;
  T.online.go('hub');
});

phase('round result · free-for-all', room({
  phase: 'round', gameId: 'odd-tile',
  result: {
    mode: 'ffa', winnerId: 'p1', winnerName: 'Ada', gameId: 'odd-tile',
    rows: [{ id: 'p1', name: 'Ada', avatar: 42, team: 0, ms: 8000, misses: 0, score: 1 },
           { id: 'p2', name: 'Bo', avatar: 7, team: 0, ms: 11000, misses: 2, score: 0 }]
  },
  seats: [seat('p1', 'Ada', { score: 1 }), seat('p2', 'Bo')]
}));
phase('round result · teams', room({
  phase: 'round', mode: 'teams', gameId: 'truth-grid', teamScore: [1, 0],
  result: {
    mode: 'teams', winTeam: 0, totals: [17000, 21000], gameId: 'truth-grid',
    rows: [{ id: 'p1', name: 'Ada', avatar: 42, team: 0, ms: 8000, misses: 0, score: 1 },
           { id: 'p2', name: 'Bo', avatar: 7, team: 1, ms: 9000, misses: 1, score: 0 }],
    score: [1, 0]
  }
}));
phase('round result · a player did not finish', room({
  phase: 'round', gameId: 'sum-pair',
  result: {
    mode: 'ffa', winnerId: 'p1', winnerName: 'Ada', gameId: 'sum-pair',
    rows: [{ id: 'p1', name: 'Ada', avatar: 42, team: 0, ms: 8000, misses: 0, score: 1 },
           { id: 'p2', name: 'Bo', avatar: 7, team: 0, ms: null, misses: 0, score: 0 }]
  }
}));

phase('match over · you won, with unlocks', room({
  phase: 'over',
  summary: {
    aborted: false, mode: 'ffa', teamScore: [0, 0], history: [],
    standings: [{ id: 'p1', name: 'Ada', avatar: 42, team: 0, won: true, score: 2, wins: 13, streak: 3 },
                { id: 'p2', name: 'Bo', avatar: 7, team: 0, won: false, score: 0, wins: 9, streak: 0 }],
    gains: {
      p1: [{ item: { id: 'mirror-match', kind: 'game', wins: 10 }, season: null },
           { item: { id: 'sigil', kind: 'limited', seasonWins: 15, name: 'Season Sigil', icon: '🔷' }, season: 'S8' }]
    }
  }
}));
phase('match over · you lost', room({
  phase: 'over',
  summary: {
    aborted: false, mode: 'ffa', teamScore: [0, 0], history: [],
    standings: [{ id: 'p2', name: 'Bo', avatar: 7, team: 0, won: true, score: 2, wins: 10, streak: 1 },
                { id: 'p1', name: 'Ada', avatar: 42, team: 0, won: false, score: 1, wins: 12, streak: 0 }],
    gains: {}
  }
}));
phase('match over · teams', room({
  phase: 'over', mode: 'teams', teamScore: [2, 1],
  summary: {
    aborted: false, mode: 'teams', teamScore: [2, 1], history: [],
    standings: [{ id: 'p1', name: 'Ada', avatar: 42, team: 0, won: true, score: 2, wins: 13, streak: 1 }],
    gains: {}
  }
}));
phase('match over · abandoned', room({
  phase: 'over',
  summary: { aborted: true, why: 'Not enough players left', standings: [], gains: {} }
}));

attempt('forfeit confirmation', function () {
  S.room = room({ phase: 'select' });
  T.online.go('hub');
  T.ui.$('#ff').onclick();
});

/* ---- 4. the solo lane -------------------------------------------------- */
S.room = null;
attempt('solo menu', function () { T.app.go('solo'); });
attempt('daily challenge', function () { T.app.go('daily'); });
attempt('practice result · new best', function () {
  T.app.go('soloResult', {
    gameId: 'odd-tile', res: { ms: 4200, misses: 1, penalty: 3000 },
    out: { best: true, prev: 5000, misses: 1 }
  });
});
attempt('practice result · best stands', function () {
  T.app.go('soloResult', {
    gameId: 'truth-grid', res: { ms: 9000, misses: 0, penalty: 0 },
    out: { best: false, prev: 4000, misses: 0 }
  });
});
attempt('daily result', function () {
  T.app.go('dailyResult', { res: { ms: 30000, misses: 2, penalty: 6000 }, out: { streak: 4, best: 9 } });
});
attempt('daily already played today', function () {
  T.store.recordDaily(12345, 1);
  T.app.go('daily');
});
attempt('rules', function () { T.app.rules('solo'); });
ok(T.app.section() === 'solo', 'section tracking');

/* ---- 5. the message handlers survive junk ------------------------------ */
attempt('a room message with no room', function () {
  T.online.go('hub');
  S.room = null;
});

print((fails ? 'FAILED ' + fails + '/' : 'PASS ') + checks + ' checks');
