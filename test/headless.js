/* Headless harness: stub just enough DOM to run the real game modules under jsc. */
var fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; print('FAIL: ' + msg); } }

/* ---- DOM stub ---- */
function makeEl(tag) {
  var set = {};
  var e = {
    tagName: tag, children: [], className: '', _text: '', _html: '', onclick: null, type: '', dataset: {},
    style: { setProperty: function () {}, removeProperty: function () {}, background: '' },
    classList: {
      add: function () { for (var i = 0; i < arguments.length; i++) set[arguments[i]] = 1; },
      remove: function () { for (var i = 0; i < arguments.length; i++) delete set[arguments[i]]; },
      contains: function (c) { return !!set[c]; }
    },
    appendChild: function (c) { this.children.push(c); return c; },
    removeAttribute: function () {},
    setAttribute: function () {},
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    get offsetWidth() { return 100; }
  };
  Object.defineProperty(e, 'textContent', {
    get: function () { return this._text; },
    set: function (v) { this._text = String(v); this.children = []; }
  });
  Object.defineProperty(e, 'innerHTML', {
    get: function () { return this._html; },
    set: function (v) { this._html = String(v); this.children = []; }
  });
  return e;
}
var storeData = {};
this.window = this;
this.document = {
  createElement: makeEl,
  getElementById: function () { return makeEl('div'); },
  body: makeEl('body'),
  querySelector: function () { return null; },
  querySelectorAll: function () { return []; },
  addEventListener: function () {}
};
this.localStorage = {
  getItem: function (k) { return storeData[k] === undefined ? null : storeData[k]; },
  setItem: function (k, v) { storeData[k] = String(v); },
  removeItem: function (k) { delete storeData[k]; }
};
this.performance = { now: function () { return Date.now(); } };
this.requestAnimationFrame = function () { return 0; };
this.cancelAnimationFrame = function () {};
this.addEventListener = function () {};
this.setTimeout = function () {};

this.navigator = { clipboard: null };
this.location = { protocol: 'file:', host: '', hash: '', origin: '' };

load('js/rng.js'); load('js/art.js'); load('js/games.js'); load('js/store.js');
var T = this.Thinkoff, G = T.games, S = T.store, A = T.art, rngFrom = T.rng.rngFrom;

/* ---- 1. determinism: the whole point of seeded generation ---- */
G.order.forEach(function (id) {
  for (var lvl = 0; lvl < 5; lvl++) {
    var a = JSON.stringify(G.get(id).build(rngFrom('duel-x|g0|p' + lvl), lvl));
    var b = JSON.stringify(G.get(id).build(rngFrom('duel-x|g0|p' + lvl), lvl));
    ok(a === b, id + ' lvl' + lvl + ' not deterministic');
    var c = JSON.stringify(G.get(id).build(rngFrom('duel-y|g0|p' + lvl), lvl));
    ok(a !== c, id + ' lvl' + lvl + ' ignores the seed');
  }
});

/* ---- 2. puzzle invariants across many seeds ---- */
for (var s = 0; s < 300; s++) {
  var lvl = s % 5, seed = 'seed' + s;

  var d = G.get('sum-pair').build(rngFrom(seed), lvl);
  ok(d.vals[d.pair[0]] + d.vals[d.pair[1]] === d.target, 'sum-pair: pair does not hit target @' + seed);
  var hits = 0;
  for (var i = 0; i < 16; i++) for (var j = i + 1; j < 16; j++) if (d.vals[i] + d.vals[j] === d.target) hits++;
  ok(hits === 1, 'sum-pair: ' + hits + ' pairs hit the target @' + seed);

  var o = G.get('order-up').build(rngFrom(seed), lvl);
  ok(o.vals.length === o.sorted.length, 'order-up length @' + seed);
  ok(new Set(o.vals).size === o.vals.length, 'order-up has duplicate values @' + seed);
  for (var k = 1; k < o.sorted.length; k++) ok(o.sorted[k] > o.sorted[k - 1], 'order-up not sorted @' + seed);

  var t = G.get('truth-grid').build(rngFrom(seed), lvl);
  var n = t.cast.length, consistent = 0;
  for (var h = 0; h < n; h++) {
    var fine = true;
    for (var p = 0; p < n; p++) {
      var line = t.lines[p];
      var accuse = / lying\.$/.test(line);
      var target = /^I am/.test(line) ? p : t.cast.indexOf(line.split(' is ')[0]);
      ok(target >= 0, 'truth-grid: unparseable line "' + line + '" @' + seed);
      var assertionTrue = accuse ? (target === h) : (target !== h);
      if (assertionTrue !== (p !== h)) { fine = false; break; }
    }
    if (fine) consistent++;
  }
  ok(consistent === 1, 'truth-grid: ' + consistent + ' consistent solutions @' + seed);
  ok(new Set(t.cast).size === n, 'truth-grid: duplicate speaker @' + seed);

  var m = G.get('mirror-match').build(rngFrom(seed), lvl);
  var N = m.n, mirrored = [];
  for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) mirrored.push(m.cells[y * N + (N - 1 - x)]);
  ok(m.opts[m.answer].join('') === mirrored.join(''), 'mirror-match: answer is not the mirror @' + seed);
  ok(new Set(m.opts.map(function (c) { return c.join(''); })).size === 4, 'mirror-match: duplicate options @' + seed);

  var g = G.get('next-glyph').build(rngFrom(seed), lvl);
  ok(g.opts.length === 4 && g.answer >= 0 && g.answer < 4, 'next-glyph: bad options @' + seed);
  ok(new Set(g.opts.map(function (x) { return x.rot + ':' + x.dots; })).size === 4, 'next-glyph: duplicate options @' + seed);

  var ot = G.get('odd-tile').build(rngFrom(seed), lvl);
  ok(ot.odd >= 0 && ot.odd < ot.size * ot.size, 'odd-tile: odd index out of range @' + seed);

  /* twin-tiles: exactly one duplicated pattern, nothing else repeats */
  var tw = G.get('twin-tiles').build(rngFrom(seed), lvl);
  ok(tw.cells.length === tw.size * tw.size, 'twin-tiles: wrong cell count @' + seed);
  ok(tw.pair.length === 2, 'twin-tiles: ' + tw.pair.length + ' tiles matched the twin @' + seed);
  ok(tw.cells[tw.pair[0]] === tw.cells[tw.pair[1]], 'twin-tiles: the pair does not match @' + seed);
  var counts = {}, dupes = 0;
  tw.cells.forEach(function (v) { counts[v] = (counts[v] || 0) + 1; });
  Object.keys(counts).forEach(function (k) { if (counts[k] > 1) dupes++; });
  ok(dupes === 1, 'twin-tiles: ' + dupes + ' duplicate groups, expected exactly 1 @' + seed);
  ok(counts[tw.twin] === 2, 'twin-tiles: the twin appears ' + counts[tw.twin] + ' times @' + seed);

  /* ink-test: the word must never name its own ink, or there is no conflict */
  var ink = G.get('ink-test').build(rngFrom(seed), lvl);
  ok(ink.word !== ink.ink, 'ink-test: word matches its ink, no interference @' + seed);
  ok(ink.opts[ink.answer] === ink.ink, 'ink-test: answer is not the ink @' + seed);
  ok(ink.opts.indexOf(ink.word) >= 0, 'ink-test: the trap option is missing @' + seed);
  ok(new Set(ink.opts).size === ink.opts.length, 'ink-test: duplicate swatch @' + seed);

  /* series: the answer really continues the rule, options are distinct */
  var se = G.get('series').build(rngFrom(seed), lvl);
  ok(se.shown.length === 4, 'series: expected 4 shown numbers @' + seed);
  ok(se.opts[se.correct] === se.answer, 'series: correct index points elsewhere @' + seed);
  ok(new Set(se.opts).size === 4, 'series: duplicate options @' + seed);
  ok(se.opts.every(function (v) { return v > 0; }), 'series: a non-positive option @' + seed);
  (function () {
    var s = se.shown, next;
    if (se.kind === 'add') next = s[3] + (s[1] - s[0]);
    /* alt steps s1,s2,s1,s2… so the step leaving the 4th term is the 2nd delta */
    else if (se.kind === 'alt') next = s[3] + (s[2] - s[1]);
    else if (se.kind === 'mul') next = s[3] * (s[1] / s[0]);
    else next = s[3] + s[2];
    ok(next === se.answer, 'series: ' + se.kind + ' answer ' + se.answer + ' breaks the rule (want ' + next + ') @' + seed);
  })();

  /* arrow-hop: the trail must actually land on the answer, on the board */
  var ah = G.get('arrow-hop').build(rngFrom(seed), lvl);
  ok(ah.dirs.length === ah.size * ah.size, 'arrow-hop: wrong arrow count @' + seed);
  (function () {
    var DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    var cur = ah.start, n = ah.size, inside = true;
    for (var h = 0; h < ah.hops; h++) {
      var dv = DIRS[ah.dirs[cur]];
      var x = (cur % n) + dv[0], y = Math.floor(cur / n) + dv[1];
      if (x < 0 || x >= n || y < 0 || y >= n) { inside = false; break; }
      cur = y * n + x;
    }
    ok(inside, 'arrow-hop: the trail walks off the board @' + seed);
    ok(cur === ah.answer, 'arrow-hop: trail ends at ' + cur + ', answer says ' + ah.answer + ' @' + seed);
    ok(ah.answer !== ah.start, 'arrow-hop: you land where you started @' + seed);
  })();

  /* spin-match: the answer is a rotation, and no wrong option is one too */
  var sp = G.get('spin-match').build(rngFrom(seed), lvl);
  (function () {
    var n = sp.n, rots = [sp.cells], i, x, y, o;
    for (i = 0; i < 3; i++) {
      o = [];
      for (y = 0; y < n; y++) for (x = 0; x < n; x++) o.push(rots[i][(n - 1 - x) * n + y]);
      rots.push(o);
    }
    var keys = rots.map(function (v) { return v.join(''); });
    ok(keys.indexOf(sp.opts[sp.answer].join('')) >= 0, 'spin-match: answer is not a rotation @' + seed);
    ok(sp.opts[sp.answer].join('') !== sp.cells.join(''), 'spin-match: answer is the untouched shape @' + seed);
    var wrongRots = 0;
    sp.opts.forEach(function (c, i2) { if (i2 !== sp.answer && keys.indexOf(c.join('')) >= 0) wrongRots++; });
    ok(wrongRots === 0, 'spin-match: ' + wrongRots + ' decoys are also rotations @' + seed);
    ok(new Set(sp.opts.map(function (c) { return c.join(''); })).size === 4,
       'spin-match: duplicate options @' + seed);
  })();

  /* scales: both clues must balance, and the answer must really be extreme */
  var sc = G.get('scales').build(rngFrom(seed), lvl);
  (function () {
    var w = sc.weights;
    sc.clues.forEach(function (cl, i2) {
      ok(cl.l.n * w[cl.l.sym] === cl.rr.n * w[cl.rr.sym],
         'scales: clue ' + i2 + ' does not balance @' + seed);
    });
    ok(w[0] !== w[1] && w[1] !== w[2] && w[0] !== w[2], 'scales: tied weights @' + seed);
    var pick = sc.opts[sc.answer];
    var extreme = sc.heavy ? Math.max(w[0], w[1], w[2]) : Math.min(w[0], w[1], w[2]);
    ok(w[pick] === extreme, 'scales: answer is not the ' + (sc.heavy ? 'heaviest' : 'lightest') + ' @' + seed);
    ok(new Set(sc.opts).size === 3, 'scales: duplicate symbol option @' + seed);
  })();
}

/* ---- 3. render + solve every game (catches DOM-time crashes) ---- */
function playThrough(id, lvl) {
  var g = G.get(id), data = g.build(rngFrom('render|' + id + '|' + lvl), lvl);
  var ui = { prompt: makeEl('div'), board: makeEl('div') };
  var solved = 0, missed = 0;
  var api = { solve: function () { solved++; }, miss: function () { missed++; } };
  g.render(ui, data, api);
  ok(ui.prompt.textContent.length > 0, id + ': no prompt text');

  var board = ui.board;
  if (id === 'odd-tile') {
    board.children[(data.odd + 1) % (data.size * data.size)].onclick();
    ok(missed === 1, id + ': wrong tile did not miss');
    board.children[data.odd].onclick();
  } else if (id === 'sum-pair') {
    board.children[data.pair[0]].onclick();
    board.children[data.pair[1]].onclick();
  } else if (id === 'order-up') {
    data.sorted.forEach(function (v) { board.children[data.vals.indexOf(v)].onclick(); });
  } else if (id === 'next-glyph' || id === 'mirror-match') {
    var opts = board.children[1];
    opts.children[(data.answer + 1) % 4].onclick();
    ok(missed === 1, id + ': wrong option did not miss');
    opts.children[data.answer].onclick();
  } else if (id === 'truth-grid') {
    var list = board.children[0];
    list.children[(data.liar + 1) % data.cast.length].onclick();
    ok(missed === 1, id + ': accusing an honest speaker did not miss');
    list.children[data.liar].onclick();
  } else if (id === 'twin-tiles') {
    /* a non-matching pair must cost time, not end the puzzle */
    var other = 0;
    while (data.pair.indexOf(other) >= 0) other++;
    board.children[data.pair[0]].onclick();
    board.children[other].onclick();
    ok(missed === 1, id + ': a mismatched pair did not miss');
    board.children[data.pair[0]].onclick();
    board.children[data.pair[1]].onclick();
  } else if (id === 'ink-test' || id === 'spin-match' || id === 'series') {
    /* series stores the answer *value* in .answer and its slot in .correct --
       every other option game uses .answer as the slot */
    var slot = (id === 'series') ? data.correct : data.answer;
    var row = board.children[1];
    row.children[(slot + 1) % row.children.length].onclick();
    ok(missed === 1, id + ': a wrong option did not miss');
    row.children[slot].onclick();
  } else if (id === 'arrow-hop') {
    board.children[(data.answer + 1) % data.dirs.length].onclick();
    ok(missed === 1, id + ': landing on the wrong cell did not miss');
    board.children[data.answer].onclick();
  } else if (id === 'scales') {
    var opts = board.children[1];
    opts.children[(data.answer + 1) % 3].onclick();
    ok(missed === 1, id + ': the wrong shape did not miss');
    opts.children[data.answer].onclick();
  }
  ok(solved === 1, id + ' lvl' + lvl + ': solve fired ' + solved + ' times');
}
G.order.forEach(function (id) { for (var l = 0; l < 5; l++) playThrough(id, l); });

/* order-up must not accept out-of-order taps */
(function () {
  var d = G.get('order-up').build(rngFrom('oo'), 0);
  var ui = { prompt: makeEl('div'), board: makeEl('div') }, solved = 0, missed = 0;
  G.get('order-up').render(ui, d, { solve: function () { solved++; }, miss: function () { missed++; } });
  var last = d.sorted[d.sorted.length - 1];
  ui.board.children[d.vals.indexOf(last)].onclick();
  ok(missed === 1 && solved === 0, 'order-up accepted an out-of-order tap');
})();

/* ---- 4. solo is a sealed lane (#3) ----
   The duel record now lives on the server, so the only thing localStorage can
   reach is practice and the daily. That is the structural version of "solo is
   not farmable": there is no win counter on this side of the wire to touch. */
S.reset();
ok(S.best('odd-tile') === null, 'a fresh profile has no practice best');
ok(S.recordPractice('odd-tile', 4000, 0).best === true, 'first practice run is a best');
ok(S.best('odd-tile') === 4000, 'practice best not stored');
ok(S.recordPractice('odd-tile', 9999, 2).best === false, 'a slower run must not be a best');
ok(S.best('odd-tile') === 4000, 'a slower run overwrote the best');
ok(S.recordPractice('odd-tile', 1200, 0).best === true, 'a faster run must take the best');
ok(S.best('odd-tile') === 1200, 'faster best not stored');

var day1 = S.recordDaily(9000, 1);
ok(day1.already === false && day1.streak === 1, 'daily streak not started');
ok(S.recordDaily(100, 0).already === true, 'daily must be one attempt per day');
ok(S.dailyDone().ms === 9000, 'daily entry must be the first attempt, not the retry');
ok(S.best('__daily__') === null, 'the daily must not write a practice best');

/* a gap of a day resets the streak, consecutive days extend it */
S.reset();
var yest = S.dayKey(new Date(Date.now() - 86400000));
var st = S.all();
st.daily.last = yest; st.daily.streak = 4; st.daily.best = 4;
ok(S.recordDaily(5000, 0).streak === 5, 'yesterday + today should extend the streak');
S.reset();
st = S.all();
st.daily.last = S.dayKey(new Date(Date.now() - 3 * 86400000)); st.daily.streak = 9; st.daily.best = 9;
var broke = S.recordDaily(5000, 0);
ok(broke.streak === 1, 'a missed day must reset the streak');
ok(broke.best === 9, 'best streak must survive the reset');

/* the whole store must survive garbage in localStorage */
storeData['thinkoff.solo.v2'] = '{{{not json';
ok(S.dayKey().length === 10, 'day key shape');

/* ---- 5. art is deterministic and covers every game ---- */
G.order.forEach(function (id) {
  var c = A.ident(id);
  ok(/^#[0-9a-f]{6}$/i.test(c.a) && /^#[0-9a-f]{6}$/i.test(c.b), id + ': no colour identity');
  ok(c.a !== c.b, id + ': identity is a flat colour, not a gradient');
  var p = A.poster(id);
  ok(p.indexOf('<svg') === 0 && p.indexOf('</svg>') > 0, id + ': poster is not an svg');
});
(function () {
  var ids = G.order.map(function (id) { return A.ident(id).a; });
  ok(new Set(ids).size === ids.length, 'two games share the same colour');
})();
(function () {
  /* the same seed must draw the same face on every device -- that is the whole
     reason avatars are generated rather than uploaded */
  var a = A.avatar(4242, 'Ada'), b = A.avatar(4242, 'Ada'), c = A.avatar(4243, 'Ada');
  ok(a === b, 'avatar is not deterministic');
  ok(a !== c, 'avatar ignores its seed');
  ok(A.avatarColors(7).a !== A.avatarColors(8).a, 'avatar colours ignore the seed');
  ok(A.avatar(1, '<script>').indexOf('<script>') < 0, 'avatar initial is not escaped');
})();

/* ---- 6. the shared UI module loads under the same stub ---- */
try { load('js/ui.js'); ok(!!this.Thinkoff.ui, 'ui.js did not initialise'); }
catch (e) { fails++; print('FAIL: ui.js threw — ' + e); }
ok(T.ui.fmt(1500) === '1.50s', 'fmt seconds: ' + T.ui.fmt(1500));
ok(T.ui.fmt(65000) === '1:05.00', 'fmt minutes: ' + T.ui.fmt(65000));
ok(T.ui.fmt(null) === '—', 'fmt of a missing time');
ok(T.ui.esc('<b>&"') === '&lt;b&gt;&amp;&quot;', 'esc escapes markup');
ok(T.ui.gameCard('odd-tile', {}).indexOf('data-game="odd-tile"') > 0, 'gameCard is missing its hook');
ok(T.ui.PENALTY === 3000, 'the miss penalty must stay +3s');

print((fails ? 'FAILED ' + fails + '/' : 'PASS ') + checks + ' checks');
