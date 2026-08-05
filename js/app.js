/* The shell.

   Two sections: `online` (js/online.js — everything that touches the record)
   and `solo` (right here — practice and the daily challenge, stored locally and
   worth nothing on the boards). The router is deliberately dumb; the server is
   the one holding state that matters. */
(function (T) {
  'use strict';

  var U = T.ui, A = T.art, S = T.store, G = T.games;
  var esc = U.esc, fmt = U.fmt, page = U.page, bar = U.bar, wire = U.wire, toast = U.toast;

  var section = 'online';
  var view = 'online';
  var ctx = {};

  function go(name, data) {
    U.cancelRaf();
    ctx = data || {};
    if (name === 'online') {
      section = 'online'; view = 'online';
      T.online.mount();
      return;
    }
    section = 'solo'; view = name;
    (screens[name] || screens.solo)();
  }

  var screens = {};

  /* ---------------------------------------------------------------- solo */
  screens.solo = function () {
    var today = S.dailyDone();
    var played = G.order.filter(function (id) { return S.best(id); }).length;
    page(bar('Solo', '<span class="pill">practice</span>', 'No account needed · nothing is locked') +
      '<div class="card note"><p class="small muted">Solo keeps its own records. It never ' +
      'touches duel wins, the leaderboard or unlocks — so nothing here is farmable, and every ' +
      'game is open for you to learn before you meet it in a duel.</p></div>' +

      '<button class="btn primary big art-btn daily" id="daily">' + A.icon('bolt') +
      '<span><b>Daily challenge</b><span class="sub">' +
      (today ? 'Done today · ' + fmt(today.ms) : '5 puzzles, 5 games, one attempt') +
      '</span></span></button>' +

      '<div class="card tight row between"><span class="small muted">Daily streak</span>' +
      '<span class="mono">' + S.all().daily.streak + ' 🔥 · best ' + S.all().daily.best + '</span></div>' +

      U.sectionLabel('Practice — all ' + G.order.length + ' games',
        '<span class="small muted">' + played + ' tried</span>') +
      '<div class="gamelist">' + G.order.map(function (id) {
        var b = S.best(id);
        return U.gameCard(id, { note: b ? 'best ' + fmt(b) : null });
      }).join('') + '</div>' +

      '<div class="row g8">' +
      '<button class="btn ghost grow" id="rules">' + A.icon('book') + 'How to play</button>' +
      '<button class="btn ghost grow" id="online">' + A.icon('globe') + 'Back to online</button></div>',
      'solo');

    U.$('[data-back]').onclick = function () { go('online'); };
    U.$('#online').onclick = function () { go('online'); };
    U.$('#rules').onclick = function () { T.app.rules('solo'); };
    U.$('#daily').onclick = function () { go('daily'); };
    wire('.gcard', function (n) {
      var id = n.dataset.game;
      U.startRun({
        plan: plan(id, 'practice|' + id + '|' + Date.now()),
        label: 'Practice', avatar: 0,
        sub: G.get(id).name,
        quitLabel: 'Stop',
        onQuit: function () { go('solo'); },
        onDone: function (res) {
          var out = S.recordPractice(id, res.ms, res.misses);
          setTimeout(function () { go('soloResult', { gameId: id, res: res, out: out }); }, 450);
        }
      });
    });
  };

  function plan(gameId, seedBase) {
    var out = [];
    for (var i = 0; i < G.ROUNDS; i++) out.push({ gameId: gameId, seed: seedBase + '|p' + i });
    return out;
  }

  screens.soloResult = function () {
    var o = ctx.out, g = G.get(ctx.gameId), c = A.ident(ctx.gameId);
    page('<div class="result" style="--ga:' + c.a + ';--gb:' + c.b + '">' +
      '<div class="poster big">' + A.poster(ctx.gameId) + '</div>' +
      '<span class="tiny">practice · ' + esc(g.name) + '</span>' +
      '<span class="big">' + fmt(ctx.res.ms) + '</span>' +
      '<span class="muted small">' + ctx.res.misses + ' miss' + (ctx.res.misses === 1 ? '' : 'es') +
      ' · +' + (ctx.res.penalty / 1000) + 's penalty</span></div>' +
      '<div class="card center">' + (o.best
        ? '<h3 class="good">New personal best</h3>' +
          (o.prev ? '<p class="small muted">Beat ' + fmt(o.prev) + '</p>'
                  : '<p class="small muted">First run on this game</p>')
        : '<h3>Personal best stands</h3><p class="small muted">' + fmt(o.prev) + '</p>') + '</div>' +
      '<p class="small muted center">Practice results stay in solo. No wins, no leaderboard.</p>' +
      '<div class="stack s"><button class="btn primary" id="again">Run it again</button>' +
      '<button class="btn ghost" id="back">Back to solo</button></div>', 'soloresult');
    if (o.best) A.confetti(U.$('.page'), [c.a, c.b, '#ffffff']);
    U.$('#again').onclick = function () { go('solo'); };
    U.$('#back').onclick = function () { go('solo'); };
  };

  screens.daily = function () {
    var done = S.dailyDone(), day = S.dayKey();
    var picks = T.rng.rngFrom('daily|' + day).sample(G.order, G.ROUNDS);
    if (done) {
      page(bar('Daily · ' + day) +
        '<div class="result"><span class="tiny">today’s run</span>' +
        '<span class="big">' + fmt(done.ms) + '</span>' +
        '<span class="muted small">' + done.misses + ' miss' + (done.misses === 1 ? '' : 'es') + '</span></div>' +
        '<div class="card center"><div class="tiny">daily streak</div>' +
        '<div class="hugenum">' + S.all().daily.streak + ' 🔥</div>' +
        '<div class="small muted">best ' + S.all().daily.best + '</div></div>' +
        '<p class="small muted center">One attempt a day. Same five puzzles for everyone, everywhere.</p>',
        'daily');
      U.$('[data-back]').onclick = function () { go('solo'); };
      return;
    }
    page(bar('Daily challenge') +
      '<p class="tiny">' + esc(day) + ' · same seed for everyone</p>' +
      '<div class="gamelist static">' + picks.map(function (id) {
        return U.gameCard(id, {});
      }).join('') + '</div>' +
      '<div class="card"><p class="small muted">One attempt. Five puzzles, one from each game above. ' +
      'Locked games are open here — solo is where you learn them.</p></div>' +
      '<button class="btn primary big" id="start">Start today’s run</button>', 'daily');
    U.$('[data-back]').onclick = function () { go('solo'); };
    U.$('#start').onclick = function () {
      U.startRun({
        plan: picks.map(function (id, i) { return { gameId: id, seed: 'daily|' + day + '|p' + i }; }),
        label: 'Daily', avatar: 1, sub: day,
        quitLabel: 'Abandon',
        onQuit: function () { go('solo'); },
        onDone: function (res) {
          var out = S.recordDaily(res.ms, res.misses);
          setTimeout(function () { go('dailyResult', { res: res, out: out }); }, 450);
        }
      });
    };
  };

  screens.dailyResult = function () {
    var o = ctx.out;
    page('<div class="result"><span class="tiny">daily complete</span>' +
      '<span class="big">' + fmt(ctx.res.ms) + '</span>' +
      '<span class="muted small">' + ctx.res.misses + ' miss' + (ctx.res.misses === 1 ? '' : 'es') + '</span></div>' +
      '<div class="card center"><div class="tiny">daily streak</div>' +
      '<div class="hugenum">' + o.streak + ' 🔥</div>' +
      '<div class="small muted">best ' + o.best + '</div></div>' +
      '<p class="small muted center">Come back tomorrow for a new seed.</p>' +
      '<button class="btn primary" id="back">Back to solo</button>', 'dailyresult');
    A.confetti(U.$('.page'));
    U.$('#back').onclick = function () { go('solo'); };
  };

  /* --------------------------------------------------------------- rules */
  screens.rules = function () {
    function card(h, p) { return '<div class="card"><h3>' + h + '</h3><p class="small muted">' + p + '</p></div>'; }
    function step(n, h, p) {
      return '<div class="stepcard"><span class="n">' + n + '</span>' +
        '<span class="grow"><b>' + h + '</b><span class="small muted">' + p + '</span></span></div>';
    }
    page(bar('How to play', '', 'Everything, in one screen') +

      U.sectionLabel('A match, start to finish') +
      '<div class="steps">' +
      step(1, 'Get in a room', 'Start a duel and share the four-character code, join one, or ' +
        'invite a friend straight from your list. Two to eight players.') +
      step(2, 'Pick the game', 'At <b>two players</b> you each propose one and a <b>coin flip</b> ' +
        'decides whose gets played. At <b>three or more</b> the room votes; a tie goes to the coin.') +
      step(3, 'Solve five puzzles', 'Everyone gets the <b>same boards in the same order</b>, ' +
        'generated from a seed the server mints. A live rail shows how far everyone else has got.') +
      step(4, 'Fastest total takes the round', 'Best of three wins the match. A wrong tap never ' +
        'ends a puzzle — it costs <b>+3s</b>, so everyone finishes the same work and the times compare.') +
      '</div>' +

      U.sectionLabel('The rules that matter') +
      '<div class="rules">' +
      card('Your account holds everything', 'Wins, streaks, unlocks, friends and your friend code ' +
        'live on the server against your username. Clear this browser, switch phone or sign in ' +
        'somewhere else — your record is exactly where you left it.') +
      card('Teams', 'Two squads. The round goes to the side with the lower <b>combined</b> time, so ' +
        'a slow teammate is a real cost and carrying one is a real achievement. Everyone on the ' +
        'winning side banks the win.') +
      card('Quitting', 'Forfeiting is a <b>loss for you and nothing for anyone else</b>. Wins cannot ' +
        'be handed out, so friends cannot farm each other. A dropped connection gets 25 seconds to ' +
        'come back before it counts.') +
      card('Wins are never spent', 'Every unlock is a threshold on your lifetime wins. Nothing is ever ' +
        'deducted, so no unlock can be regretted and there is no currency to grind. ' +
        'Games keep unlocking to 55 wins, titles to 150.') +
      card('Four boards', 'All-time rewards volume, the weekly board resets every Monday, the season ' +
        'board runs in 28-day windows, and the streak board rewards peak form — so a sharp newcomer ' +
        'has something to top on day one. Every board shows your own position, ranked or not.') +
      card('Limited editions', 'Season badges need N wins <b>inside the current season window</b>. ' +
        'When the season closes, the ones you missed are gone for good.') +
      card('Solo is its own lane', 'Practice and the daily challenge keep their own records on this ' +
        'device. They never touch duel wins, leaderboards or unlocks — and every game is unlocked ' +
        'there, so solo is where you learn one.') +
      '</div>' +

      U.sectionLabel('The ' + G.order.length + ' games') +
      '<div class="gamelist static">' + G.order.map(function (id) {
        return U.gameCard(id, {});
      }).join('') + '</div>' +
      '<p class="small muted center">Deliberately spread across different faculties — a duel where ' +
      'every game rewards the same knack is really one game played five times.</p>',
      'rules');
    U.$('[data-back]').onclick = function () { go(ctx.from === 'solo' ? 'solo' : 'online'); };
  };

  /* ---------------------------------------------------------------- boot */
  /* Escape is a back button. "How to play" is reachable from the title screen
     too, so it has to go back where it came from rather than always to solo. */
  window.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || section !== 'solo' || view === 'play') return;
    go(view === 'rules' && ctx.from !== 'solo' ? 'online' : 'solo');
  });

  T.app = {
    go: go,
    section: function () { return section; },
    rules: function (from) { go('rules', { from: from }); }
  };

  T.online.mount();
})(window.Thinkoff || (window.Thinkoff = {}));
