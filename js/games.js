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

  /* ------------------------------------------------------------------ 7 */
  function seq(n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }

  def({
    id: 'twin-tiles', name: 'Twin Tiles', icon: '⧉',
    blurb: 'Exactly two tiles match. Find the pair.',
    build: function (r, lvl) {
      var size = [3, 4, 4, 5, 5][lvl] || 4, n = size * size;
      var seen = {}, pats = [], guard = 0;
      /* 3..6 lit cells out of 9 gives 420 distinct patterns -- far more than
         the 24 a board needs, so the rejection loop always terminates */
      while (pats.length < n - 1 && guard++ < 4000) {
        var bits = 0;
        r.sample(seq(9), r.int(3, 6)).forEach(function (i) { bits |= (1 << i); });
        if (!seen[bits]) { seen[bits] = 1; pats.push(bits); }
      }
      var twin = r.pick(pats);
      var cells = r.shuffle(pats.concat([twin]));
      var pair = [];
      cells.forEach(function (v, i) { if (v === twin) pair.push(i); });
      return { size: size, cells: cells, pair: pair, twin: twin };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Two tiles are identical. Tap both.';
      ui.board.className = 'board grid';
      ui.board.style.setProperty('--cols', d.size);
      var sel = null, tiles = [];
      d.cells.forEach(function (bits, i) {
        var t = tile();
        var g = el('div', 'mini');
        g.style.setProperty('--n', 3);
        for (var b = 0; b < 9; b++) g.appendChild(el('b', (bits & (1 << b)) ? 'on' : ''));
        t.appendChild(g);
        t.onclick = function () {
          if (sel === i) { sel = null; t.classList.remove('sel'); return; }
          if (sel === null) { sel = i; t.classList.add('sel'); return; }
          if (d.cells[sel] === bits) {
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

  /* ------------------------------------------------------------------ 8 */
  var INKS = [
    { name: 'RED', css: '#ff4d4d' }, { name: 'BLUE', css: '#4d8cff' },
    { name: 'GREEN', css: '#3ddc7f' }, { name: 'GOLD', css: '#ffc233' },
    { name: 'PINK', css: '#ff5fd0' }, { name: 'CYAN', css: '#2fe3f0' }
  ];
  def({
    id: 'ink-test', name: 'Ink Test', icon: '🖍',
    blurb: 'Tap the colour of the ink, never the word.',
    build: function (r, lvl) {
      var count = lvl >= 2 ? 6 : 4;
      var pool = r.sample(seq(INKS.length), count);
      var ink = r.pick(pool);
      /* the word never names its own ink -- without the mismatch there is no
         interference to fight, and the puzzle stops being this puzzle */
      var word = r.pick(pool.filter(function (i) { return i !== ink; }));
      var opts = r.shuffle(pool);
      return { word: word, ink: ink, opts: opts, answer: opts.indexOf(ink), count: count };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Tap the ink colour — not the word';
      ui.board.className = 'board col';
      var head = el('div', 'targetrow');
      var w = el('div', 'inkword', INKS[d.word].name);
      w.style.color = INKS[d.ink].css;
      head.appendChild(w);
      ui.board.appendChild(head);

      var opts = el('div', 'optrow' + (d.count === 6 ? ' six' : ''));
      d.opts.forEach(function (ci, i) {
        var t = tile();
        t.classList.add('swatch');
        var chip = el('span', 'chip');
        chip.style.background = INKS[ci].css;
        t.appendChild(chip);
        t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
        opts.appendChild(t);
      });
      ui.board.appendChild(opts);
    }
  });

  /* ------------------------------------------------------------------ 9 */
  def({
    id: 'series', name: 'Series', icon: '∑',
    blurb: 'Four numbers, one rule. What comes fifth?',
    build: function (r, lvl) {
      var kinds = lvl === 0 ? ['add'] : lvl === 1 ? ['add', 'alt'] : ['add', 'alt', 'mul', 'fib'];
      var kind = r.pick(kinds), nums = [], i, a, b, step;

      if (kind === 'add') {
        a = r.int(2, 20); step = r.int(2, 9) * (lvl >= 2 && r.chance(0.4) ? -1 : 1);
        if (step < 0) a = r.int(60, 99);
        for (i = 0; i < 5; i++) nums.push(a + step * i);
      } else if (kind === 'alt') {
        a = r.int(2, 15); var s1 = r.int(2, 8), s2 = r.int(2, 8);
        while (s2 === s1) s2 = r.int(2, 8);
        nums.push(a);
        for (i = 1; i < 5; i++) nums.push(nums[i - 1] + (i % 2 ? s1 : s2));
      } else if (kind === 'mul') {
        a = r.int(1, 4); step = r.int(2, 3);
        for (i = 0; i < 5; i++) nums.push(a * Math.pow(step, i));
      } else {
        a = r.int(1, 6); b = r.int(2, 9);
        nums = [a, b];
        for (i = 2; i < 5; i++) nums.push(nums[i - 1] + nums[i - 2]);
      }

      var answer = nums[4], shown = nums.slice(0, 4);
      var deltas = [1, -1, 2, -2, 3, -3, 5, -5, 10, -10];
      var opts = [answer], k = 0;
      while (opts.length < 4 && k < deltas.length) {
        var cand = answer + deltas[k++] * (Math.abs(answer) > 40 ? 2 : 1);
        if (cand > 0 && opts.indexOf(cand) < 0) opts.push(cand);
      }
      while (opts.length < 4) opts.push(answer + opts.length * 7);
      var order = r.shuffle(seq(4));
      return {
        shown: shown, answer: answer, kind: kind,
        opts: order.map(function (i) { return opts[i]; }),
        correct: order.indexOf(0)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'What continues the series?';
      ui.board.className = 'board col';
      var row = el('div', 'seqrow');
      d.shown.forEach(function (v) {
        var c = el('div', 'tile flat num');
        c.appendChild(el('span', 'v', v));
        row.appendChild(c);
      });
      var q = el('div', 'tile'); q.appendChild(el('span', 'qmark', '?'));
      row.appendChild(q);
      ui.board.appendChild(row);

      var opts = el('div', 'optrow');
      d.opts.forEach(function (v, i) {
        var t = tile();
        t.appendChild(el('span', 'v', v));
        t.onclick = function () { i === d.correct ? api.solve() : api.miss(t); };
        opts.appendChild(t);
      });
      ui.board.appendChild(opts);
    }
  });

  /* ----------------------------------------------------------------- 10 */
  var DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];        // up, right, down, left
  function arrowNode(dir) {
    var wrap = el('div', 'glyph arrow');
    wrap.innerHTML =
      '<svg viewBox="0 0 100 100" aria-hidden="true"><g transform="rotate(' + (dir * 90) + ' 50 50)" ' +
      'fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M50 78 L50 26"/><path d="M30 46 L50 24 L70 46"/></g></svg>';
    return wrap;
  }
  def({
    id: 'arrow-hop', name: 'Arrow Hop', icon: '⤴',
    blurb: 'Start on the ring and follow the arrows.',
    build: function (r, lvl) {
      var size = [3, 4, 4, 5, 5][lvl] || 4;
      var hops = [2, 3, 3, 4, 4][lvl] || 3;
      var n = size * size, path = null, attempt, i;

      /* Walk a path of distinct cells FIRST, then point each cell's arrow at
         the next one. Generating arrows and hoping is how you end up with a
         trail that runs off the board or loops. */
      for (attempt = 0; attempt < 200 && !path; attempt++) {
        var cur = r.int(0, n - 1), visited = {}, trail = [cur], ok = true;
        visited[cur] = 1;
        for (i = 0; i < hops && ok; i++) {
          var x = cur % size, y = Math.floor(cur / size), moves = [];
          DIRS.forEach(function (dv, di) {
            var nx = x + dv[0], ny = y + dv[1], id = ny * size + nx;
            if (nx >= 0 && nx < size && ny >= 0 && ny < size && !visited[id]) {
              moves.push({ dir: di, cell: id });
            }
          });
          if (!moves.length) { ok = false; break; }
          var mv = r.pick(moves);
          trail.push(mv.cell);
          visited[mv.cell] = 1;
          cur = mv.cell;
        }
        if (ok && trail.length === hops + 1) path = trail;
      }
      if (!path) path = [0, 1];                       // degenerate board, still solvable

      var dirs = [];
      for (i = 0; i < n; i++) dirs.push(r.int(0, 3));
      for (i = 0; i < path.length - 1; i++) {
        var from = path[i], to = path[i + 1];
        var dx = (to % size) - (from % size), dy = Math.floor(to / size) - Math.floor(from / size);
        DIRS.forEach(function (dv, di) { if (dv[0] === dx && dv[1] === dy) dirs[from] = di; });
      }
      return { size: size, dirs: dirs, start: path[0], answer: path[path.length - 1], hops: path.length - 1 };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'From the ring, follow ' + d.hops + ' arrow' +
        (d.hops === 1 ? '' : 's') + '. Tap where you land.';
      ui.board.className = 'board grid';
      ui.board.style.setProperty('--cols', d.size);
      d.dirs.forEach(function (dir, i) {
        var t = tile();
        if (i === d.start) t.classList.add('start');
        t.appendChild(arrowNode(dir));
        t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
        ui.board.appendChild(t);
      });
    }
  });

  /* ----------------------------------------------------------------- 11 */
  function rot90(c, n) {
    var o = [];
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) o.push(c[(n - 1 - x) * n + y]);
    return o;
  }
  def({
    id: 'spin-match', name: 'Spin Match', icon: '⟳',
    blurb: 'Same shape, turned. Reflections do not count.',
    build: function (r, lvl) {
      var n = lvl >= 3 ? 4 : 3, count = 4 + Math.min(lvl, 2);
      var cells = null, rots = null, mirs = null, a, x, y;

      for (a = 0; a < 120 && !cells; a++) {
        var c = new Array(n * n).fill(0);
        r.sample(seq(n * n), count).forEach(function (i) { c[i] = 1; });
        var rr = [c], mm = [];
        for (x = 0; x < 3; x++) rr.push(rot90(rr[x], n));
        rr.forEach(function (v) { mm.push(mirrorH(v, n)); });
        var key = function (v) { return v.join(''); };
        var rotKeys = rr.map(key), mirKeys = mm.map(key);
        /* the shape has to be chiral: if any reflection is also a rotation
           there is no single right answer */
        var chiral = mirKeys.every(function (k) { return rotKeys.indexOf(k) < 0; });
        var distinctRots = new Set(rotKeys).size === 4;
        var distinctMirs = new Set(mirKeys).size === 4;
        if (chiral && distinctRots && distinctMirs) { cells = c; rots = rr; mirs = mm; }
      }
      if (!cells) {                                    /* hand-picked chiral fallback */
        n = 3;
        cells = [1, 1, 0, 1, 0, 0, 1, 0, 0];
        rots = [cells]; for (x = 0; x < 3; x++) rots.push(rot90(rots[x], n));
        mirs = rots.map(function (v) { return mirrorH(v, n); });
      }
      var correct = rots[r.int(1, 3)];                 // never the untouched shape
      var wrong = r.sample(mirs, 3);
      var order = r.shuffle(seq(4));
      var opts = [correct].concat(wrong);
      return {
        n: n, cells: cells,
        opts: order.map(function (i) { return opts[i]; }),
        answer: order.indexOf(0)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Which one is the same shape, just turned?';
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

  /* ----------------------------------------------------------------- 12 */
  var SYMS = [
    { d: '<circle cx="50" cy="50" r="33"/>', c: '#ff9f43' },
    { d: '<rect x="17" y="17" width="66" height="66" rx="12"/>', c: '#54a0ff' },
    { d: '<polygon points="50,13 88,85 12,85"/>', c: '#1dd1a1' }
  ];
  function symNode(i, cls) {
    var s = el('span', 'sym ' + (cls || ''));
    s.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true" fill="' + SYMS[i].c + '">' +
      SYMS[i].d + '</svg>';
    return s;
  }
  def({
    id: 'scales', name: 'Scales', icon: '⚖',
    blurb: 'Two balanced scales fix every weight. Which is heaviest?',
    build: function (r, lvl) {
      /* Pick the coefficients, then read the weights straight off them:
         a·S0 = b·S1 and c·S1 = d·S2 are satisfied exactly by
         w0 = b·d, w1 = a·d, w2 = a·c. No search, no ambiguity. */
      var a, b, c, dd, w, tries;
      for (tries = 0; tries < 200; tries++) {
        a = r.int(1, 3); b = r.int(1, 3); c = r.int(1, 3); dd = r.int(1, 3);
        w = [b * dd, a * dd, a * c];
        if (w[0] !== w[1] && w[1] !== w[2] && w[0] !== w[2]) break;
      }
      if (w[0] === w[1] || w[1] === w[2] || w[0] === w[2]) { a = 1; b = 2; c = 1; dd = 3; w = [6, 3, 1]; }

      var wantHeavy = lvl < 3 ? true : r.chance(0.5);
      var best = 0;
      for (var i = 1; i < 3; i++) if (wantHeavy ? w[i] > w[best] : w[i] < w[best]) best = i;
      var order = r.shuffle(seq(3));
      return {
        clues: [{ l: { sym: 0, n: a }, rr: { sym: 1, n: b } },
                { l: { sym: 1, n: c }, rr: { sym: 2, n: dd } }],
        weights: w, heavy: wantHeavy,
        opts: order, answer: order.indexOf(best)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Both scales balance. Tap the ' + (d.heavy ? 'heaviest' : 'lightest') + ' shape.';
      ui.board.className = 'board col';
      var wrap = el('div', 'scales');
      d.clues.forEach(function (cl) {
        var row = el('div', 'scalerow');
        row.appendChild(pan(cl.l));
        row.appendChild(el('span', 'pivot', '='));
        row.appendChild(pan(cl.rr));
        wrap.appendChild(row);
      });
      ui.board.appendChild(wrap);

      var opts = el('div', 'optrow three');
      d.opts.forEach(function (si, i) {
        var t = tile();
        t.appendChild(symNode(si, 'big'));
        t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
        opts.appendChild(t);
      });
      ui.board.appendChild(opts);

      function pan(side) {
        var p = el('span', 'pan');
        for (var i = 0; i < side.n; i++) p.appendChild(symNode(side.sym));
        return p;
      }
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
