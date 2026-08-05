/* Shared shell: escaping, formatting, the page frame, toasts, and the one
   play surface every mode uses.

   Layout rule (unchanged): a play screen is always [chrome][square][chrome].
   Portrait stacks the chrome above and below, landscape moves it to the sides,
   and the square never changes shape -- so a minigame is written once. */
(function (T) {
  'use strict';

  var app = document.getElementById('app');
  var A = T.art;
  var PENALTY = 3000;
  var raf = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(ms) {
    if (ms == null) return '—';
    var s = ms / 1000;
    if (s < 60) return s.toFixed(2) + 's';
    var m = Math.floor(s / 60), rest = s - m * 60;
    return m + ':' + (rest < 10 ? '0' : '') + rest.toFixed(2);
  }
  function $(sel) { return app.querySelector(sel); }
  function all(sel) { return Array.prototype.slice.call(app.querySelectorAll(sel)); }

  function page(inner, cls) {
    app.innerHTML = '<div class="page fade ' + (cls || '') + '">' + inner + '</div>';
    return $('.page');
  }
  /* Every screen that is not the hub opens with this bar, and every one of them
     wires [data-back]. One shape, one place to go, on all of them. */
  function bar(label, right, sub) {
    return '<div class="topbar"><button class="back" data-back aria-label="Back">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" ' +
      'stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>' +
      '<span class="ttl"><h2>' + esc(label) + '</h2>' +
      (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</span>' +
      (right || '') + '</div>';
  }
  function wire(sel, fn) {
    all(sel).forEach(function (n) { n.onclick = function (ev) { fn(n, ev); }; });
  }

  /* ---------------------------------------------------------------- forms */
  function field(o) {
    return '<label class="field" for="' + o.id + '">' +
      '<span class="lbl">' + esc(o.label) + '</span>' +
      '<input id="' + o.id + '" type="' + (o.type || 'text') + '"' +
      (o.maxlength ? ' maxlength="' + o.maxlength + '"' : '') +
      ' autocomplete="' + (o.autocomplete || 'off') + '"' +
      ' placeholder="' + esc(o.placeholder || '') + '"' +
      ' value="' + esc(o.value || '') + '"' +
      (o.autocapitalize === false ? ' autocapitalize="none" spellcheck="false"' : '') + '>' +
      (o.hint ? '<span class="hint">' + esc(o.hint) + '</span>' : '') +
      '</label>';
  }
  /* One empty state, so "nothing here yet" always looks deliberate. */
  function empty(title, text, action) {
    return '<div class="empty">' +
      '<span class="mark">' + (A.icon('spark')) + '</span>' +
      '<b>' + esc(title) + '</b>' +
      '<span class="small muted">' + esc(text) + '</span>' +
      (action || '') + '</div>';
  }
  function sectionLabel(text, right) {
    return '<div class="sec"><span class="tiny">' + esc(text) + '</span>' +
      (right ? '<span class="secr">' + right + '</span>' : '') + '</div>';
  }

  var toastTimer = 0;
  function toast(msg, kind) {
    var t = document.createElement('div');
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.textContent = msg;
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 260); }, 2400);
  }

  /* Every screen can carry a game's colour identity by setting --ga/--gb. */
  function tint(node, gameId) {
    var c = A.ident(gameId);
    node.style.setProperty('--ga', c.a);
    node.style.setProperty('--gb', c.b);
  }

  function gameCard(id, opts) {
    opts = opts || {};
    var g = T.games.get(id), c = A.ident(id);
    return '<button class="gcard' + (opts.locked ? ' locked' : '') + (opts.on ? ' on' : '') + '" ' +
      'data-game="' + id + '"' + (opts.locked ? ' disabled' : '') +
      ' style="--ga:' + c.a + ';--gb:' + c.b + '">' +
      '<span class="art">' + A.poster(id) + (opts.badge ? '<span class="badge">' + esc(opts.badge) + '</span>' : '') + '</span>' +
      '<span class="meta"><span class="nm">' + esc(g ? g.name : id) + '</span>' +
      '<span class="bl">' + esc(opts.note || (g ? g.blurb : '')) + '</span>' +
      '<span class="kind">' + esc(c.label) + '</span></span>' +
      (opts.count != null ? '<span class="tickets">' + opts.count + '</span>' : '') +
      '</button>';
  }

  function playerChip(p, extra) {
    return '<span class="chip">' + A.av(p.avatar, p.name, 'sm') +
      '<b>' + esc(p.name) + '</b>' + (extra || '') + '</span>';
  }

  function progressDots(done, total) {
    var out = '';
    for (var i = 0; i < total; i++) out += '<i class="' + (i < done ? 'on' : '') + '"></i>';
    return out;
  }

  /* ------------------------------------------------------------------ run */
  /* opts: plan[{gameId,seed}], label, sub, quitLabel, onQuit, onDone,
           onProgress, rivals[{id,name,avatar,progress}] */
  function startRun(opts) {
    var plan = opts.plan, idx = 0, misses = 0, penalty = 0, t0 = 0;
    var gameId = plan[0].gameId;

    app.innerHTML =
      '<div class="stage" id="stage">' +
      '<div class="chrome head">' +
      '<div class="hud"><span class="who">' + A.av(opts.avatar, opts.label, 'sm') +
      '<b>' + esc(opts.label) + '</b></span>' +
      '<span class="dots" id="dots"></span></div>' +
      '<div class="sub small">' + esc(opts.sub || '') + '</div>' +
      '<div class="rail" id="rail"></div>' +
      '</div>' +
      '<div class="play-wrap"><div class="play"><div class="prompt" id="prompt"></div>' +
      '<div class="board" id="board"></div></div></div>' +
      '<div class="chrome foot">' +
      '<div class="timer mono" id="timer">0.00s</div>' +
      '<div class="penalty" id="pen"></div>' +
      '<button class="btn ghost danger small" id="quit">' + esc(opts.quitLabel || 'Quit') + '</button>' +
      '</div></div>';

    var stage = $('#stage');
    tint(stage, gameId);
    stage.classList.add('g-' + gameId);

    var ui = { prompt: $('#prompt'), board: $('#board') };
    var timerEl = $('#timer'), penEl = $('#pen'), dotsEl = $('#dots'), railEl = $('#rail');
    var rivals = (opts.rivals || []).slice();
    var finished = false;

    $('#quit').onclick = function () { stop(); if (opts.onQuit) opts.onQuit(); };

    var api = {
      solve: function () {
        idx++;
        if (opts.onProgress) opts.onProgress(idx);
        if (idx >= plan.length) return finish();
        paint();
      },
      miss: function (node) {
        misses++; penalty += PENALTY;
        if (node) { node.classList.remove('bad'); void node.offsetWidth; node.classList.add('bad'); }
        penEl.textContent = '+3s · ' + misses + ' miss' + (misses === 1 ? '' : 'es');
        timerEl.classList.add('pen');
        setTimeout(function () { timerEl.classList.remove('pen'); }, 240);
      }
    };

    function paint() {
      var step = plan[idx], g = T.games.get(step.gameId);
      tint(stage, step.gameId);
      ui.board.innerHTML = '';
      ui.board.className = 'board';
      ui.board.removeAttribute('style');
      ui.prompt.textContent = '';
      g.render(ui, g.build(T.rng.rngFrom(step.seed), Math.min(idx, 4)), api);
      dotsEl.innerHTML = progressDots(idx, plan.length);
      ui.board.classList.add('in');
    }

    function drawRail() {
      if (!rivals.length) { railEl.innerHTML = ''; return; }
      railEl.innerHTML = rivals.map(function (r) {
        var pct = Math.round((r.progress || 0) / plan.length * 100);
        return '<div class="rr' + (r.done ? ' done' : '') + (r.out ? ' out' : '') + '">' +
          A.av(r.avatar, r.name, 'xs') +
          '<span class="nm">' + esc(r.name) + '</span>' +
          '<span class="track"><i style="width:' + pct + '%"></i></span>' +
          '<span class="pc mono">' + (r.done ? '✓' : (r.progress || 0) + '/' + plan.length) + '</span></div>';
      }).join('');
    }

    function tick() {
      timerEl.textContent = fmt(performance.now() - t0 + penalty);
      raf = requestAnimationFrame(tick);
    }
    function stop() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

    function finish() {
      if (finished) return;
      finished = true;
      stop();
      var ms = performance.now() - t0 + penalty;
      timerEl.textContent = fmt(ms);
      timerEl.classList.add('locked');
      ui.prompt.textContent = 'Done — waiting on the room';
      ui.board.innerHTML = '<div class="waiting">' + A.icon('bolt') + '<b>' + fmt(ms) + '</b>' +
        '<span class="small muted">' + misses + ' miss' + (misses === 1 ? '' : 'es') + '</span></div>';
      if (opts.onDone) opts.onDone({ ms: ms, misses: misses, penalty: penalty });
    }

    paint();
    drawRail();
    t0 = performance.now();
    tick();

    return {
      setRivals: function (list) { rivals = list; drawRail(); },
      bumpRival: function (id, progress) {
        rivals.forEach(function (r) { if (r.id === id) r.progress = progress; });
        drawRail();
      },
      stop: stop
    };
  }

  function cancelRaf() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

  T.ui = {
    app: app, $: $, all: all, esc: esc, fmt: fmt, page: page, bar: bar, wire: wire,
    toast: toast, tint: tint, gameCard: gameCard, playerChip: playerChip,
    progressDots: progressDots, startRun: startRun, cancelRaf: cancelRaf,
    field: field, empty: empty, sectionLabel: sectionLabel,
    PENALTY: PENALTY
  };
})(window.Thinkoff || (window.Thinkoff = {}));
