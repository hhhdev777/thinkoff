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
    page(bar('Solo', '<span class="pill">practice</span>') +
      '<div class="card note"><p class="small muted">Solo never touches duel wins, ' +
      'leaderboards or unlocks. It keeps its own records — nothing here is farmable, ' +
      'and every game is open so you can learn one before you meet it in a duel.</p></div>' +

      '<button class="btn primary big art-btn daily" id="daily">' + A.icon('bolt') +
      '<span><b>Daily challenge</b><span class="sub">' +
      (today ? 'Done today · ' + fmt(today.ms) : '5 puzzles, 5 games, one attempt') +
      '</span></span></button>' +

      '<div class="card tight row between"><span class="small muted">Daily streak</span>' +
      '<span class="mono">' + S.all().daily.streak + ' 🔥 · best ' + S.all().daily.best + '</span></div>' +

      '<p class="tiny">Practice — every game, no locks</p>' +
      '<div class="gamelist">' + G.order.map(function (id) {
        var b = S.best(id);
        return U.gameCard(id, { note: b ? 'best ' + fmt(b) : null });
      }).join('') + '</div>' +

      '<button class="btn ghost" id="online">' + A.icon('globe') + 'Back to online</button>',
      'solo');

    U.$('[data-back]').onclick = function () { go('online'); };
    U.$('#online').onclick = function () { go('online'); };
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
    page(bar('How it works') +
      '<div class="rules">' +
      card('Choosing the game', 'At <b>two players</b> you each propose a game and a <b>coin flip</b> ' +
        'picks whose one gets played. At <b>three or more</b> the room <b>votes</b>, most votes wins, ' +
        'and a tied vote goes to the coin.') +
      card('Winning a round', 'Everyone solves the <b>same seeded puzzles</b> — identical boards, ' +
        'identical order, generated from a seed the server mints. Fastest total takes the round. ' +
        'A wrong tap never ends a puzzle, it costs <b>+3s</b>.') +
      card('Teams', 'Two squads. The round goes to the side with the lower <b>combined</b> time, so ' +
        'a slow teammate is a real cost and carrying one is a real achievement. Everyone on the ' +
        'winning side banks the win.') +
      card('Quitting', 'Forfeiting is a <b>loss for you and nothing for anyone else</b>. Wins cannot ' +
        'be handed out, so friends cannot farm each other. A dropped connection gets 25 seconds to ' +
        'come back before it counts.') +
      card('Wins are never spent', 'Every unlock is a threshold on your lifetime wins. Nothing is ever ' +
        'deducted, so no unlock can be regretted and there is no currency to grind.') +
      card('Three boards', 'All-time rewards volume, the weekly board resets every Monday, and the ' +
        'streak board rewards peak form — so a sharp newcomer has something to top on day one.') +
      card('Solo is its own lane', 'Practice and the daily challenge keep their own records. They ' +
        'never touch duel wins, leaderboards or unlocks.') +
      card('Limited editions', 'Season badges need N wins <b>inside the current season window</b>. ' +
        'When the season closes, the ones you missed are gone for good.') +
      '</div>', 'rules');
    U.$('[data-back]').onclick = function () { go(ctx.from === 'solo' ? 'solo' : 'online'); };
  };

  /* ---------------------------------------------------------------- boot */
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && section === 'solo' && view !== 'play') go('solo');
  });

  T.app = {
    go: go,
    section: function () { return section; },
    rules: function (from) { go('rules', { from: from }); }
  };

  T.online.mount();
})(window.Thinkoff || (window.Thinkoff = {}));
