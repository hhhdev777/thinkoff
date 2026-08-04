/* The minigames.
   Contract (deliberately narrow, so every game scores identically — design point #4):
     build(rng, level) -> data      pure, seeded, no DOM
     render(ui, data, api)          ui = {prompt, board}; api = {solve(), miss(el)}
   A puzzle ends only on a correct solve. A wrong tap is a time penalty, never a
   "you lose" — so both players always finish the same 5 puzzles and times compare. */
(function (T) {
  'use strict';

  var GAMES = {}, ORDER = [];
  function def(g) { GAMES[g.id] = g; ORDER.push(g.id); }
  function el(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }
  function tile() { var b = el('button', 'tile'); b.type = 'button'; return b; }

  /* ------------------------------------------------------------------ 1 */
  def({
    id: 'odd-tile', name: 'Odd Tile', icon: '◧',
    blurb: 'One tile is a shade off. Find it.',
    build: function (r, lvl) {
      var size = [3, 4, 4, 5, 5][lvl] || 5;
      var delta = [17, 13, 10, 8, 6][lvl] || 6;
      return {
        size: size,
        hue: r.int(0, 359), sat: r.int(52, 82), light: r.int(42, 58),
        delta: delta * (r.chance(0.5) ? 1 : -1),
        odd: r.int(0, size * size - 1)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Tap the tile that is a different shade';
      ui.board.className = 'board grid';
      ui.board.style.setProperty('--cols', d.size);
      for (var i = 0; i < d.size * d.size; i++) {
        (function (i) {
          var t = tile();
          t.classList.add('flat');
          var L = d.light + (i === d.odd ? d.delta : 0);
          t.style.background = 'hsl(' + d.hue + ' ' + d.sat + '% ' + L + '%)';
          t.onclick = function () { i === d.odd ? api.solve() : api.miss(t); };
          ui.board.appendChild(t);
        })(i);
      }
    }
  });

  /* ------------------------------------------------------------------ 2 */
  def({
    id: 'sum-pair', name: 'Sum Pair', icon: '＋',
    blurb: 'Two tiles hit the target. Exactly one pair works.',
    build: function (r, lvl) {
      var n = 16, hi = 9 + lvl * 5, vals, i, j;
      for (var attempt = 0; attempt < 60; attempt++) {
        vals = [];
        for (i = 0; i < n; i++) vals.push(r.int(1, hi));
        var counts = {}, pairs = {};
        for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
          var s = vals[i] + vals[j];
          counts[s] = (counts[s] || 0) + 1;
          if (!pairs[s]) pairs[s] = [i, j];
        }
        var uniq = Object.keys(counts).filter(function (s) { return counts[s] === 1; });
        if (uniq.length) {
          var target = +r.pick(uniq);
          return { size: 4, vals: vals, target: target, pair: pairs[target] };
        }
      }
      /* deterministic escape hatch: two out-of-range tiles make the top sum unique */
      vals[0] = hi + 3; vals[1] = hi + 5;
      return { size: 4, vals: vals, target: vals[0] + vals[1], pair: [0, 1] };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Tap two tiles that add to ' + d.target;
      ui.board.className = 'board grid';
      ui.board.style.setProperty('--cols', d.size);
      var sel = null, tiles = [];
      d.vals.forEach(function (v, i) {
        var t = tile();
        t.textContent = v;
        t.onclick = function () {
          if (sel === i) { sel = null; t.classList.remove('sel'); return; }
          if (sel === null) { sel = i; t.classList.add('sel'); return; }
          if (d.vals[sel] + v === d.target) {
            t.classList.add('done'); tiles[sel].classList.add('done');
            api.solve();
          } else {
            api.miss(t); tiles[sel].classList.remove('sel'); sel = null;
          }
        };
        tiles.push(t);
        ui.board.appendChild(t);
      });
    }
  });

  /* ------------------------------------------------------------------ 3 */
  def({
    id: 'order-up', name: 'Order Up', icon: '↗',
    blurb: 'Tap every number, smallest to largest.',
    build: function (r, lvl) {
      var count = [6, 6, 9, 9, 12][lvl] || 9;
      var pool = [];
      for (var v = 1; v <= 99; v++) pool.push(v);
      var vals = r.sample(pool, count);
      var sorted = vals.slice().sort(function (a, b) { return a - b; });
      return { vals: vals, sorted: sorted, cols: count === 12 ? 4 : Math.round(Math.sqrt(count)) };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Tap the numbers smallest → largest';
      ui.board.className = 'board grid';
      ui.board.style.setProperty('--cols', d.cols);
      var step = 0;
      d.vals.forEach(function (v) {
        var t = tile();
        t.textContent = v;
        t.onclick = function () {
          if (t.classList.contains('done')) return;
          if (v === d.sorted[step]) {
            t.classList.add('done');
            step++;
            if (step === d.sorted.length) api.solve();
          } else api.miss(t);
        };
        ui.board.appendChild(t);
      });
    }
  });

  /* ------------------------------------------------------------------ 4 */
  function glyphNode(g) {
    var wrap = el('div', 'glyph');
    wrap.innerHTML =
      '<svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="50,10 88,90 50,68 12,90" ' +
      'fill="currentColor" transform="rotate(' + (g.rot * 90) + ' 50 50)"/></svg>';
    var row = el('div', 'dots-row');
    for (var i = 0; i < g.dots; i++) row.appendChild(el('b'));
    wrap.appendChild(row);
    return wrap;
  }
  def({
    id: 'next-glyph', name: 'Next Glyph', icon: '➤',
    blurb: 'The pattern turns and counts. What comes next?',
    build: function (r, lvl) {
      var rStep = r.pick([1, 1, 2, 3]);
      var dStep = lvl >= 1 ? r.pick([1, 3]) : 0;
      var cur = { rot: r.int(0, 3), dots: r.int(1, 4) };
      var seq = [];
      for (var i = 0; i < 4; i++) {
        seq.push({ rot: cur.rot, dots: cur.dots });
        cur = { rot: (cur.rot + rStep) % 4, dots: dStep ? ((cur.dots - 1 + dStep) % 4) + 1 : cur.dots };
      }
      var answer = cur;
      var opts = [answer], cand = [
        { rot: (answer.rot + 1) % 4, dots: answer.dots },
        { rot: answer.rot, dots: (answer.dots % 4) + 1 },
        { rot: (answer.rot + 2) % 4, dots: answer.dots },
        { rot: (answer.rot + 3) % 4, dots: ((answer.dots + 1) % 4) + 1 },
        { rot: (answer.rot + 1) % 4, dots: ((answer.dots + 2) % 4) + 1 }
      ];
      cand.forEach(function (c) {
        var dupe = opts.some(function (o) { return o.rot === c.rot && o.dots === c.dots; });
        if (!dupe && opts.length < 4) opts.push(c);
      });
      var order = r.shuffle([0, 1, 2, 3]);
      return { seq: seq, opts: order.map(function (i) { return opts[i]; }), answer: order.indexOf(0) };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Which glyph continues the sequence?';
      ui.board.className = 'board col';
      var row = el('div', 'seqrow');
      d.seq.forEach(function (g) {
        var c = el('div', 'tile flat');
        c.appendChild(glyphNode(g));
        row.appendChild(c);
      });
      var q = el('div', 'tile'); q.appendChild(el('span', 'qmark', '?'));
      row.appendChild(q);
      ui.board.appendChild(row);

      var opts = el('div', 'optrow');
      d.opts.forEach(function (g, i) {
        var t = tile();
        t.appendChild(glyphNode(g));
        t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
        opts.appendChild(t);
      });
      ui.board.appendChild(opts);
    }
  });

  /* ------------------------------------------------------------------ 5 */
  function mirrorH(c, n) { var o = []; for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) o.push(c[y * n + (n - 1 - x)]); return o; }
  function mirrorV(c, n) { var o = []; for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) o.push(c[(n - 1 - y) * n + x]); return o; }
  function rot180(c, n) { return c.slice().reverse(); }
  function same(a, b) { for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
  function patternNode(cells, n) {
    var g = el('div', 'mini');
    g.style.setProperty('--n', n);
    cells.forEach(function (v) { g.appendChild(el('b', v ? 'on' : '')); });
    return g;
  }
  def({
    id: 'mirror-match', name: 'Mirror Match', icon: '◨',
    blurb: 'Flip the pattern left-to-right in your head.',
    build: function (r, lvl) {
      var n = lvl >= 3 ? 5 : 4, count = 5 + lvl, cells = null, four = null;
      for (var a = 0; a < 80; a++) {
        var idx = [];
        for (var i = 0; i < n * n; i++) idx.push(i);
        var on = r.sample(idx, count);
        var c = new Array(n * n).fill(0);
        on.forEach(function (i) { c[i] = 1; });
        var set = [c, mirrorH(c, n), mirrorV(c, n), rot180(c, n)];
        var distinct = true;
        for (var x = 0; x < 4 && distinct; x++)
          for (var y = x + 1; y < 4; y++)
            if (same(set[x], set[y])) { distinct = false; break; }
        if (distinct) { cells = c; four = set; break; }
      }
      if (!cells) {                       /* fall back to a hand-picked asymmetric seed */
        cells = new Array(n * n).fill(0);
        cells[0] = 1; cells[1] = 1; cells[n] = 1; cells[n * 2 + 2] = 1;
        four = [cells, mirrorH(cells, n), mirrorV(cells, n), rot180(cells, n)];
      }
      var order = r.shuffle([1, 0, 2, 3]);            // 1 = the correct mirror
      return { n: n, cells: cells, opts: order.map(function (i) { return four[i]; }), answer: order.indexOf(1) };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Pick the left–right mirror of the pattern';
      ui.board.className = 'board col';
      var head = el('div', 'targetrow');
      var t0 = el('div', 'tile flat');
      t0.appendChild(patternNode(d.cells, d.n));
      head.appendChild(t0);
      ui.board.appendChild(head);

      var opts = el('div', 'optrow');
      d.opts.forEach(function (c, i) {
        var t = tile();
        t.appendChild(patternNode(c, d.n));
        t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
        opts.appendChild(t);
      });
      ui.board.appendChild(opts);
    }
  });

  /* ------------------------------------------------------------------ 6 */
  var CAST = ['Ada', 'Bo', 'Cy', 'Dex', 'Eve', 'Fi', 'Gus', 'Hex', 'Ivo', 'Jun'];
  function hashName(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h) % 10000;
  }
  def({
    id: 'truth-grid', name: 'Truth Grid', icon: '🗣',
    blurb: 'Exactly one of them lies. Everything else is true.',
    build: function (r, lvl) {
      var n = lvl >= 2 ? 4 : 3;
      for (var attempt = 0; attempt < 120; attempt++) {
        var cast = r.sample(CAST, n);
        var liar = r.int(0, n - 1);
        var says = [];
        for (var p = 0; p < n; p++) {
          var target = r.int(0, n - 1);
          var wantTrue = (p !== liar);                 // truth-tellers say true things
          var targetIsLiar = (target === liar);
          says.push({ from: p, target: target, accuse: targetIsLiar === wantTrue });
        }
        /* accuse:true  => "T is lying."   accuse:false => "T is telling the truth." */
        var consistent = [];
        for (var h = 0; h < n; h++) {
          var ok = true;
          for (var i = 0; i < n && ok; i++) {
            var s = says[i];
            var assertionTrue = s.accuse ? (s.target === h) : (s.target !== h);
            if (assertionTrue !== (s.from !== h)) ok = false;
          }
          if (ok) consistent.push(h);
        }
        if (consistent.length === 1 && consistent[0] === liar) {
          return {
            cast: cast, liar: liar,
            lines: says.map(function (s) {
              var who = (s.target === s.from) ? 'I am' : cast[s.target] + ' is';
              return who + (s.accuse ? ' lying.' : ' telling the truth.');
            })
          };
        }
      }
      return { cast: ['Ada', 'Bo', 'Cy'], liar: 0,
               lines: ['I am telling the truth.', 'Ada is lying.', 'Bo is telling the truth.'] };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'One of them is lying. Tap the liar.';
      ui.board.className = 'board';
      var list = el('div', 'saylist');
      d.cast.forEach(function (name, i) {
        var t = tile();
        t.classList.add('say');
        /* a face per speaker: the grid is easier to hold in your head when the
           suspects look different, and the portrait is seeded off the name so
           Ada is the same Ada in every puzzle */
        var face = el('span', 'face');
        face.innerHTML = T.art.avatar(hashName(name), name);
        t.appendChild(face);
        var body = el('span', 'body');
        body.appendChild(el('span', 'nm', name));
        body.appendChild(el('span', 'st', '“' + d.lines[i] + '”'));
        t.appendChild(body);
        t.onclick = function () { i === d.liar ? api.solve() : api.miss(t); };
        list.appendChild(t);
      });
      ui.board.appendChild(list);
    }
  });

  /* ------------------------------------------------------------------ */
  T.games = {
    all: GAMES,
    order: ORDER,
    get: function (id) { return GAMES[id]; },
    ROUNDS: 5
  };
})(window.Thinkoff || (window.Thinkoff = {}));
