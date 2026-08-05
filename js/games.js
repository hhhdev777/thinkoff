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
  var SYM_NAMES = ['circle', 'square', 'triangle'];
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

  /* ----------------------------------------------------------------- 13 */
  /* A shared four-option answer row: over half the games below ask "which of
     these four", and hand-rolling that row each time is how they drift apart. */
  function optionRow(ui, api, answer, draw, cls) {
    var opts = el('div', 'optrow' + (cls ? ' ' + cls : ''));
    for (var i = 0; i < answer.count; i++) {
      (function (i) {
        var t = tile();
        draw(t, i);
        t.onclick = function () { i === answer.index ? api.solve() : api.miss(t); };
        opts.appendChild(t);
      })(i);
    }
    ui.board.appendChild(opts);
    return opts;
  }
  function numberOptions(r, answer, spread, positive) {
    /* Four distinct numbers around the answer. The near deltas come first, so
       the decoys crowd the real value -- options you can dismiss at a glance
       turn an arithmetic puzzle into a guessing one. */
    var opts = [answer], k = 0;
    var deltas = r.shuffle([1, -1, 2, -2]).concat(r.shuffle([3, -3, 4, -4]))
      .concat(r.shuffle([5, -5, 6, -6]));
    while (opts.length < 4 && k < deltas.length) {
      var cand = answer + deltas[k++] * (spread || 1);
      if ((!positive || cand > 0) && opts.indexOf(cand) < 0) opts.push(cand);
    }
    while (opts.length < 4) opts.push(answer + opts.length * (spread || 1) * 7);
    var order = r.shuffle(seq(4));
    return { opts: order.map(function (i) { return opts[i]; }), answer: order.indexOf(0) };
  }

  def({
    id: 'count-up', name: 'Count Up', icon: '⁘',
    blurb: 'How many of the target shape are on the board?',
    build: function (r, lvl) {
      var size = [4, 4, 5, 5, 6][lvl] || 5, n = size * size;
      var target = r.int(0, SYMS.length - 1);
      var count = r.int(3, [5, 6, 7, 8, 9][lvl] || 7);
      /* total filled cells is clamped to the board, so the decoy count never
         squeezes the shapes that actually have to be counted off the grid */
      var total = Math.min(n, count + r.int(Math.floor(n * 0.25), Math.floor(n * 0.5)));
      var cells = [], i;
      for (i = 0; i < n; i++) cells.push(null);
      var others = seq(SYMS.length).filter(function (s) { return s !== target; });
      r.sample(seq(n), total).forEach(function (idx, k) {
        cells[idx] = k < count ? target : r.pick(others);
      });
      var pick = numberOptions(r, count, 1, true);
      return { size: size, cells: cells, target: target, count: count,
               opts: pick.opts, answer: pick.answer };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Count the ' + SYM_NAMES[d.target] + 's';
      ui.board.className = 'board col';
      var field = el('div', 'countfield');
      field.style.setProperty('--cols', d.size);
      d.cells.forEach(function (s) {
        var c = el('div', 'cell');
        if (s != null) c.appendChild(symNode(s));
        field.appendChild(c);
      });
      ui.board.appendChild(field);
      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        t.appendChild(el('span', 'v', d.opts[i]));
      }, 'four');
    }
  });

  /* ----------------------------------------------------------------- 14 */
  def({
    id: 'spot-diff', name: 'Spot the Change', icon: '⧗',
    blurb: 'Two grids, one cell apart. Tap the cell that changed.',
    build: function (r, lvl) {
      var n = [3, 4, 4, 5, 5][lvl] || 4;
      var cells = [];
      for (var i = 0; i < n * n; i++) cells.push(r.chance(0.42) ? 1 : 0);
      var diff = r.int(0, n * n - 1);
      var copy = cells.slice();
      copy[diff] = copy[diff] ? 0 : 1;
      return { n: n, left: cells, right: copy, answer: diff };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'One cell differs. Tap it on the lower grid.';
      ui.board.className = 'board col';
      var head = el('div', 'targetrow');
      var ref = el('div', 'tile flat');
      ref.appendChild(patternNode(d.left, d.n));
      head.appendChild(ref);
      ui.board.appendChild(head);

      var grid = el('div', 'subgrid');
      grid.style.setProperty('--cols', d.n);
      d.right.forEach(function (v, i) {
        var t = tile();
        if (v) t.classList.add('lit');
        t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
        grid.appendChild(t);
      });
      ui.board.appendChild(grid);
    }
  });

  /* ----------------------------------------------------------------- 15 */
  def({
    id: 'quick-math', name: 'Quick Math', icon: '×',
    blurb: 'One line of arithmetic. Work it out and tap the answer.',
    build: function (r, lvl) {
      var a, b, c, text, answer;
      if (lvl === 0) {
        a = r.int(4, 19); b = r.int(3, 12);
        answer = a + b; text = a + ' + ' + b;
      } else if (lvl === 1) {
        a = r.int(12, 40); b = r.int(3, 11);
        answer = a - b; text = a + ' − ' + b;
      } else if (lvl === 2) {
        a = r.int(3, 9); b = r.int(3, 9);
        answer = a * b; text = a + ' × ' + b;
      } else if (lvl === 3) {
        a = r.int(2, 9); b = r.int(2, 8); c = r.int(2, 15);
        answer = a * b + c; text = a + ' × ' + b + ' + ' + c;
      } else {
        /* built backwards from a whole quotient, so the division is always clean */
        b = r.int(3, 9); a = r.int(3, 12); c = r.int(2, 20);
        answer = a + c; text = (a * b) + ' ÷ ' + b + ' + ' + c;
      }
      var pick = numberOptions(r, answer, answer > 40 ? 3 : 1, true);
      return { text: text, value: answer, opts: pick.opts, answer: pick.answer };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'What does this come to?';
      ui.board.className = 'board col';
      var head = el('div', 'targetrow');
      head.appendChild(el('div', 'sum', d.text));
      ui.board.appendChild(head);
      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        t.appendChild(el('span', 'v', d.opts[i]));
      });
    }
  });

  /* ----------------------------------------------------------------- 16 */
  def({
    id: 'grid-ref', name: 'Grid Ref', icon: '⌗',
    blurb: 'Read the coordinate and tap that square.',
    build: function (r, lvl) {
      var size = [3, 4, 4, 5, 6][lvl] || 4;
      var col = r.int(0, size - 1), row = r.int(0, size - 1);
      /* rows count up from the bottom, like a map -- reading the grid the wrong
         way round is the mistake this puzzle is made of */
      var idx = (size - 1 - row) * size + col;
      return { size: size, col: col, row: row, answer: idx,
               label: 'ABCDEF'.charAt(col) + (row + 1) };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Tap square ' + d.label + ' — rows count up from the bottom';
      ui.board.className = 'board refgrid';
      ui.board.style.setProperty('--cols', d.size);
      var wrap = el('div', 'refwrap');
      wrap.style.setProperty('--cols', d.size);

      var side = el('div', 'refrows');
      for (var rI = d.size; rI >= 1; rI--) side.appendChild(el('b', null, String(rI)));
      var grid = el('div', 'refcells');
      grid.style.setProperty('--cols', d.size);
      for (var i = 0; i < d.size * d.size; i++) {
        (function (i) {
          var t = tile();
          t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
          grid.appendChild(t);
        })(i);
      }
      var foot = el('div', 'refcols');
      for (var cI = 0; cI < d.size; cI++) foot.appendChild(el('b', null, 'ABCDEF'.charAt(cI)));

      wrap.appendChild(side);
      wrap.appendChild(grid);
      wrap.appendChild(el('span'));
      wrap.appendChild(foot);
      ui.board.appendChild(wrap);
    }
  });

  /* ----------------------------------------------------------------- 17 */
  var ODD_SHAPES = ['circle', 'square', 'triangle', 'diamond'];
  var ODD_COLORS = ['#ff6b6b', '#4d8cff', '#3ddc7f', '#ffc233', '#c084fc'];
  /* the same five hues, nudged: at high levels the odd card differs by a shade
     rather than a colour, which is what makes the last puzzles bite */
  var ODD_NEAR = ['#ff8a7a', '#5f9bff', '#54e394', '#ffd15c', '#b476f0'];
  function shapeNode(shape, color, count) {
    var w = el('div', 'oddcard');
    var inner = '';
    for (var i = 0; i < count; i++) {
      if (shape === 'circle') inner += '<circle cx="50" cy="50" r="34"/>';
      else if (shape === 'square') inner += '<rect x="16" y="16" width="68" height="68" rx="10"/>';
      else if (shape === 'triangle') inner += '<polygon points="50,12 88,86 12,86"/>';
      else inner += '<polygon points="50,10 90,50 50,90 10,50"/>';
      w.appendChild(mkSvg(inner, color));
      inner = '';
    }
    return w;
  }
  function mkSvg(inner, color) {
    var s = el('span', 'oddsym');
    s.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true" fill="' + color + '">' + inner + '</svg>';
    return s;
  }
  def({
    id: 'odd-one', name: 'Odd One Out', icon: '◇',
    blurb: 'Three cards share a rule. One breaks it.',
    build: function (r, lvl) {
      /* Exactly one property differs and every other one is held constant. If
         a second property also split three-to-one there would be two defensible
         answers, and a duel cannot be decided by which one the grader liked. */
      var by = lvl === 0 ? 'shape'
        : lvl === 1 ? r.pick(['shape', 'color'])
          : r.pick(['shape', 'color', 'count']);
      var ci = r.int(0, ODD_COLORS.length - 1);
      var base = { shape: r.pick(ODD_SHAPES), color: ODD_COLORS[ci], count: r.pick([1, 2, 3]) };
      var cards = [], i;
      for (i = 0; i < 4; i++) cards.push({ shape: base.shape, color: base.color, count: base.count });

      var odd = r.int(0, 3);
      if (by === 'shape') {
        cards[odd].shape = r.pick(ODD_SHAPES.filter(function (s) { return s !== base.shape; }));
      } else if (by === 'color') {
        cards[odd].color = lvl >= 3
          ? ODD_NEAR[ci]
          : r.pick(ODD_COLORS.filter(function (c) { return c !== base.color; }));
      } else {
        var counts = [1, 2, 3].filter(function (c) {
          return c !== base.count && (lvl < 3 || Math.abs(c - base.count) === 1);
        });
        cards[odd].count = r.pick(counts.length ? counts
          : [1, 2, 3].filter(function (c) { return c !== base.count; }));
      }
      return { cards: cards, answer: odd, by: by };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Three of these agree. Tap the one that does not.';
      ui.board.className = 'board col';
      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        var c = d.cards[i];
        t.appendChild(shapeNode(c.shape, c.color, c.count));
      });
    }
  });

  /* ----------------------------------------------------------------- 18 */
  def({
    id: 'set-match', name: 'Set Match', icon: '∩',
    blurb: 'Two conditions at once. Only one tile satisfies both.',
    build: function (r, lvl) {
      var size = [3, 3, 4, 4, 4][lvl] || 4, n = size * size;
      var shape = r.pick(ODD_SHAPES.slice(0, lvl >= 2 ? 4 : 3));
      var color = r.pick(ODD_COLORS.slice(0, lvl >= 2 ? 5 : 3));
      var shapes = ODD_SHAPES.slice(0, lvl >= 2 ? 4 : 3);
      var colors = ODD_COLORS.slice(0, lvl >= 2 ? 5 : 3);
      var answer = r.int(0, n - 1), cells = [], i;
      for (i = 0; i < n; i++) {
        if (i === answer) { cells.push({ shape: shape, color: color }); continue; }
        /* every decoy matches at most one half of the rule */
        cells.push(r.chance(0.5)
          ? { shape: shape, color: r.pick(colors.filter(function (c) { return c !== color; })) }
          : { shape: r.pick(shapes.filter(function (s) { return s !== shape; })), color: r.pick(colors) });
      }
      return { size: size, cells: cells, shape: shape, color: color, answer: answer };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Tap the tile that is both';
      ui.board.className = 'board col';
      var head = el('div', 'ruleline');
      head.appendChild(mkSvg('<circle cx="50" cy="50" r="40"/>', d.color));
      head.appendChild(el('span', 'and', 'and'));
      head.appendChild(shapeNode(d.shape, 'currentColor', 1));
      ui.board.appendChild(head);

      var grid = el('div', 'subgrid');
      grid.style.setProperty('--cols', d.size);
      d.cells.forEach(function (c, i) {
        var t = tile();
        t.appendChild(shapeNode(c.shape, c.color, 1));
        t.onclick = function () { i === d.answer ? api.solve() : api.miss(t); };
        grid.appendChild(t);
      });
      ui.board.appendChild(grid);
    }
  });

  /* ----------------------------------------------------------------- 19 */
  def({
    id: 'clock-read', name: 'Clock Read', icon: '◷',
    blurb: 'Read the hands and tap the time they show.',
    build: function (r, lvl) {
      var step = [30, 15, 5, 5, 1][lvl] || 5;
      var hour = r.int(1, 12);
      var minute = Math.min(55, r.int(0, Math.floor(59 / step)) * step);
      var opts = [{ h: hour, m: minute }], guard = 0;
      while (opts.length < 4 && guard++ < 80) {
        var cand = r.chance(0.5)
          ? { h: ((hour - 1 + r.int(1, 11)) % 12) + 1, m: minute }
          : { h: hour, m: Math.min(55, r.int(0, Math.floor(59 / Math.max(step, 5))) * Math.max(step, 5)) };
        var dupe = opts.some(function (o) { return o.h === cand.h && o.m === cand.m; });
        if (!dupe) opts.push(cand);
      }
      while (opts.length < 4) opts.push({ h: ((hour + opts.length) % 12) + 1, m: (minute + 5) % 60 });
      var order = r.shuffle(seq(4));
      return {
        hour: hour, minute: minute,
        opts: order.map(function (i) { return opts[i]; }),
        answer: order.indexOf(0)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'What time is the clock showing?';
      ui.board.className = 'board col';
      var head = el('div', 'targetrow');
      var face = el('div', 'clock');
      var hAng = (d.hour % 12) * 30 + d.minute * 0.5, mAng = d.minute * 6;
      var ticks = '';
      for (var i = 0; i < 12; i++) {
        ticks += '<line x1="50" y1="8" x2="50" y2="' + (i % 3 === 0 ? 17 : 13) +
          '" stroke="currentColor" stroke-width="' + (i % 3 === 0 ? 3.4 : 2) +
          '" stroke-linecap="round" opacity="' + (i % 3 === 0 ? '.95' : '.45') +
          '" transform="rotate(' + (i * 30) + ' 50 50)"/>';
      }
      face.innerHTML =
        '<svg viewBox="0 0 100 100" aria-hidden="true">' +
        '<circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" stroke-width="2.5" opacity=".35"/>' +
        ticks +
        '<line x1="50" y1="50" x2="50" y2="26" stroke="currentColor" stroke-width="6.5" ' +
        'stroke-linecap="round" transform="rotate(' + hAng + ' 50 50)"/>' +
        '<line x1="50" y1="50" x2="50" y2="15" stroke="currentColor" stroke-width="4" ' +
        'stroke-linecap="round" opacity=".75" transform="rotate(' + mAng + ' 50 50)"/>' +
        '<circle cx="50" cy="50" r="4" fill="currentColor"/></svg>';
      head.appendChild(face);
      ui.board.appendChild(head);

      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        var o = d.opts[i];
        t.appendChild(el('span', 'v', o.h + ':' + (o.m < 10 ? '0' : '') + o.m));
      });
    }
  });

  /* ----------------------------------------------------------------- 20 */
  def({
    id: 'fractions', name: 'Fractions', icon: '◐',
    blurb: 'Four bars, four fractions. Which one is biggest?',
    build: function (r, lvl) {
      var pool = lvl === 0 ? [[1, 2], [1, 3], [1, 4], [3, 4], [2, 3], [1, 6]]
        : lvl === 1 ? [[1, 2], [2, 5], [3, 5], [1, 3], [3, 4], [2, 3], [5, 6], [1, 4]]
          : [[3, 8], [5, 8], [2, 5], [3, 5], [4, 7], [3, 7], [5, 9], [4, 9],
             [7, 12], [5, 12], [2, 3], [3, 4], [5, 6], [7, 10]];
      var picks = [], guard = 0;
      while (picks.length < 4 && guard++ < 200) {
        var f = r.pick(pool);
        var v = f[0] / f[1];
        if (!picks.some(function (p) { return Math.abs(p[0] / p[1] - v) < 1e-9; })) picks.push(f);
      }
      while (picks.length < 4) picks.push([picks.length + 1, 13]);
      var wantBig = lvl < 2 ? true : r.chance(0.5);
      var best = 0;
      for (var i = 1; i < 4; i++) {
        var a = picks[i][0] / picks[i][1], b = picks[best][0] / picks[best][1];
        if (wantBig ? a > b : a < b) best = i;
      }
      return { picks: picks, big: wantBig, answer: best };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Tap the ' + (d.big ? 'largest' : 'smallest') + ' fraction';
      ui.board.className = 'board col';
      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        var f = d.picks[i];
        t.classList.add('frac');
        var pie = el('span', 'pie');
        var pct = f[0] / f[1];
        var ang = pct * 2 * Math.PI, x = 50 + 42 * Math.sin(ang), y = 50 - 42 * Math.cos(ang);
        pie.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true">' +
          '<circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" stroke-width="4" opacity=".3"/>' +
          (pct >= 0.999
            ? '<circle cx="50" cy="50" r="42" fill="currentColor" opacity=".9"/>'
            : '<path d="M50 50 L50 8 A42 42 0 ' + (pct > 0.5 ? 1 : 0) + ' 1 ' +
              x.toFixed(2) + ' ' + y.toFixed(2) + ' Z" fill="currentColor" opacity=".9"/>') +
          '</svg>';
        t.appendChild(pie);
        t.appendChild(el('span', 'fv', f[0] + '/' + f[1]));
      });
    }
  });

  /* ----------------------------------------------------------------- 21 */
  def({
    id: 'flash-grid', name: 'Flash Grid', icon: '⣿',
    blurb: 'The pattern shows for a moment. Then pick it out.',
    build: function (r, lvl) {
      var n = lvl >= 3 ? 4 : 3, lit = 3 + Math.min(lvl, 3);
      var cells = new Array(n * n).fill(0);
      r.sample(seq(n * n), lit).forEach(function (i) { cells[i] = 1; });
      var opts = [cells], guard = 0;
      while (opts.length < 4 && guard++ < 200) {
        /* every decoy is the real pattern with one cell moved: near misses are
           the whole test, and an obviously different grid is not a memory task */
        var c = cells.slice();
        var on = [], off = [], i;
        for (i = 0; i < c.length; i++) (c[i] ? on : off).push(i);
        c[r.pick(on)] = 0;
        c[r.pick(off)] = 1;
        var key = c.join('');
        if (!opts.some(function (o) { return o.join('') === key; })) opts.push(c);
      }
      while (opts.length < 4) opts.push(cells.slice().reverse());
      var order = r.shuffle(seq(4));
      return {
        n: n, cells: cells, hold: 1500,
        opts: order.map(function (i) { return opts[i]; }),
        answer: order.indexOf(0)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Memorise it…';
      ui.board.className = 'board col';
      var head = el('div', 'targetrow');
      var card = el('div', 'tile flat flash');
      card.appendChild(patternNode(d.cells, d.n));
      head.appendChild(card);
      ui.board.appendChild(head);

      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        t.appendChild(patternNode(d.opts[i], d.n));
      });

      /* the reveal is the clock: hide the original, then the four options are
         the only thing left to answer from */
      setTimeout(function () {
        card.classList.add('hidden');
        ui.prompt.textContent = 'Which one did you see?';
      }, d.hold);
    }
  });

  /* ----------------------------------------------------------------- 22 */
  var CIPHER_GLYPHS = ['☀', '☂', '★', '♦', '♣', '☘', '⚑', '☾'];
  def({
    id: 'cipher', name: 'Cipher', icon: '⚿',
    blurb: 'A key turns symbols into digits. Decode the row.',
    build: function (r, lvl) {
      var size = [3, 3, 4, 4, 5][lvl] || 4;
      var glyphs = r.sample(seq(CIPHER_GLYPHS.length), size);
      var digits = r.sample([1, 2, 3, 4, 5, 6, 7, 8, 9], size);
      var len = lvl >= 3 ? 3 : 2;
      var word = [];
      for (var i = 0; i < len; i++) word.push(r.int(0, size - 1));
      var value = word.map(function (i) { return digits[i]; }).join('');
      var opts = [value], guard = 0;
      while (opts.length < 4 && guard++ < 120) {
        var scrambled = word.slice();
        scrambled[r.int(0, len - 1)] = r.int(0, size - 1);
        var cand = scrambled.map(function (i) { return digits[i]; }).join('');
        if (opts.indexOf(cand) < 0) opts.push(cand);
      }
      while (opts.length < 4) opts.push(String(+value + opts.length));
      var order = r.shuffle(seq(4));
      return {
        key: glyphs.map(function (g, i) { return { glyph: g, digit: digits[i] }; }),
        word: word, value: value,
        opts: order.map(function (i) { return opts[i]; }),
        answer: order.indexOf(0)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Use the key. What does the row spell?';
      ui.board.className = 'board col';
      var key = el('div', 'cipherkey');
      d.key.forEach(function (k) {
        var pair = el('div', 'kp');
        pair.appendChild(el('span', 'g', CIPHER_GLYPHS[k.glyph]));
        pair.appendChild(el('span', 'd', String(k.digit)));
        key.appendChild(pair);
      });
      ui.board.appendChild(key);

      var word = el('div', 'cipherword');
      d.word.forEach(function (i) {
        word.appendChild(el('span', 'g', CIPHER_GLYPHS[d.key[i].glyph]));
      });
      ui.board.appendChild(word);

      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        t.appendChild(el('span', 'v', d.opts[i]));
      });
    }
  });

  /* ----------------------------------------------------------------- 23 */
  /* every word is six letters, so a decoy can never be ruled out by length */
  var WORDS = [
    'PLANET', 'GARDEN', 'SILVER', 'MARKET', 'ORANGE', 'CASTLE', 'WINTER', 'BRIDGE',
    'CANDLE', 'FOREST', 'ISLAND', 'MIRROR', 'PUZZLE', 'ROCKET', 'SUMMER', 'TUNNEL',
    'VALLEY', 'WALNUT', 'YELLOW', 'ANCHOR', 'BASKET', 'CIRCLE', 'DRAGON', 'ENGINE',
    'FABRIC', 'GRAVEL', 'HAMMER', 'JACKET', 'KETTLE', 'MEADOW', 'NEEDLE', 'MITTEN',
    'OYSTER', 'PEBBLE', 'QUIVER', 'RIBBON', 'SADDLE', 'TEMPLE', 'VELVET', 'WALLET'
  ];
  def({
    id: 'anagram', name: 'Anagram', icon: '🔤',
    blurb: 'The letters are shuffled. Which word do they make?',
    build: function (r, lvl) {
      var answer = r.pick(WORDS);
      var letters = r.shuffle(answer.split(''));
      if (letters.join('') === answer) letters = letters.reverse();
      var opts = [answer], guard = 0;
      while (opts.length < 4 && guard++ < 200) {
        var cand = r.pick(WORDS);
        /* decoys of the same length keep it a word puzzle rather than a
           letter-counting one */
        if (cand.length === answer.length && opts.indexOf(cand) < 0) opts.push(cand);
      }
      while (opts.length < 4) opts.push(WORDS[opts.length]);
      var order = r.shuffle(seq(4));
      return {
        letters: letters, value: answer,
        opts: order.map(function (i) { return opts[i]; }),
        answer: order.indexOf(0)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Unscramble the letters';
      ui.board.className = 'board col';
      var row = el('div', 'letters');
      d.letters.forEach(function (ch) { row.appendChild(el('span', 'lt', ch)); });
      ui.board.appendChild(row);
      optionRow(ui, api, { count: 4, index: d.answer }, function (t, i) {
        t.appendChild(el('span', 'word', d.opts[i]));
      });
    }
  });

  /* ----------------------------------------------------------------- 24 */
  def({
    id: 'logic-chain', name: 'Logic Chain', icon: '⟩',
    blurb: 'A chain of comparisons fixes the order. Who is at the end?',
    build: function (r, lvl) {
      var n = lvl >= 2 ? 4 : 3;
      var cast = r.sample(CAST, n);
      /* build the true ranking first, then state consecutive pairs in a
         shuffled order: the facts are always consistent and always sufficient */
      var rank = r.shuffle(seq(n));            // rank[i] = index into cast, 0 = tallest
      var facts = [];
      for (var i = 0; i < n - 1; i++) {
        facts.push({ hi: rank[i], lo: rank[i + 1] });
      }
      var shown = r.shuffle(facts);
      var wantTallest = lvl < 1 ? true : r.chance(0.5);
      var target = wantTallest ? rank[0] : rank[n - 1];
      var order = r.shuffle(seq(n));
      return {
        cast: cast, lines: shown.map(function (f) {
          return cast[f.hi] + ' is taller than ' + cast[f.lo] + '.';
        }),
        tallest: wantTallest,
        opts: order, answer: order.indexOf(target)
      };
    },
    render: function (ui, d, api) {
      ui.prompt.textContent = 'Who is the ' + (d.tallest ? 'tallest' : 'shortest') + '?';
      ui.board.className = 'board col';
      var facts = el('div', 'facts');
      d.lines.forEach(function (line) {
        facts.appendChild(el('div', 'fact', line));
      });
      ui.board.appendChild(facts);
      optionRow(ui, api, { count: d.opts.length, index: d.answer }, function (t, i) {
        var who = d.cast[d.opts[i]];
        t.classList.add('person');
        var face = el('span', 'face');
        face.innerHTML = T.art.avatar(hashName(who), who);
        t.appendChild(face);
        t.appendChild(el('span', 'nm', who));
      }, d.opts.length === 3 ? 'three' : '');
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
