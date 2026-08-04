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
