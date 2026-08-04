/* Online: sign-in, friends, rooms, and the live match.

   Nothing in here decides anything. The server owns the room, the coin, the
   vote, the seeds and the record; this module renders whatever `room` message
   arrives and sends back the four things a player can actually do -- choose a
   game, report progress, report a finished run, leave. */
(function (T) {
  'use strict';

  var U = T.ui, A = T.art, N = T.net;
  var esc = U.esc, fmt = U.fmt, page = U.page, bar = U.bar, wire = U.wire, toast = U.toast;

  var S = {
    me: null,
    friends: { list: [], requests: [], sent: [] },
    boards: null,
    room: null,
    view: 'signin',
    ctx: {},
    runner: null,
    playKey: null,
    invite: null
  };

  function go(view, ctx) {
    S.view = view; S.ctx = ctx || {};
    render();
  }
  function inMatch() { return S.room && S.room.phase !== 'lobby'; }
  function seatOf(id) {
    return (S.room ? S.room.seats : []).filter(function (s) { return s.id === id; })[0] || null;
  }
  function me() { return S.me || {}; }
  function isHost() { return S.room && S.room.host === me().id; }

  /* ------------------------------------------------------------ chrome bits */
  function statusPill() {
    var st = N.status();
    var label = { online: 'connected', connecting: 'connecting…', offline: 'reconnecting…',
                  anon: 'signed out', nofile: 'no server' }[st] || st;
    return '<span class="pill net ' + st + '"><i></i>' + label + '</span>';
  }

  function profileHeader() {
    var p = me(), t = titleOf(p);
    return '<div class="me-card" style="--ga:' + A.avatarColors(p.avatar || 0).a + ';--gb:' +
      A.avatarColors(p.avatar || 0).b + '">' +
      '<button class="av-btn" id="reroll" title="New look">' + A.av(p.avatar, p.name, 'lg') + '</button>' +
      '<div class="grow">' +
      '<div class="nm">' + esc(p.name || '') + (t ? '<span class="ttl">' + t + '</span>' : '') + '</div>' +
      '<div class="stats"><b>' + (p.wins || 0) + '</b> wins · ' + (p.losses || 0) + ' losses · ' +
      'streak <b>' + (p.streak || 0) + '</b></div>' +
      '<div class="code">friend code <button class="codechip" id="copycode">' +
      esc(p.code || '') + A.icon('link') + '</button>' +
      (N.slot() ? '<span class="slot">slot ' + esc(N.slot()) + '</span>' : '') + '</div>' +
      '</div>' + statusPill() + '</div>';
  }

  function titleOf(p) {
    if (!p || !p.title) return '';
    var it = catalogItem(p.title);
    return it ? it.icon + ' ' + esc(it.name) : '';
  }
  var CATALOG = [];
  function catalogItem(id) {
    for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i].id === id) return CATALOG[i];
    return null;
  }

  function inviteBanner() {
    if (!S.invite) return '';
    return '<div class="banner invite">' + A.av(S.invite.avatar, S.invite.from, 'sm') +
      '<span class="grow"><b>' + esc(S.invite.from) + '</b> invited you to a ' +
      (S.invite.mode === 'teams' ? 'team match' : 'duel') + '</span>' +
      '<button class="btn tiny primary" id="acceptInvite">Join</button>' +
      '<button class="btn tiny ghost" id="dropInvite">✕</button></div>';
  }
  function wireInvite() {
    var a = U.$('#acceptInvite'), d = U.$('#dropInvite');
    if (a) a.onclick = function () { N.send({ t: 'room.join', code: S.invite.code }); S.invite = null; };
    if (d) d.onclick = function () { S.invite = null; render(); };
  }

  /* ==================================================================== */
  /* SIGN IN                                                              */
  /* ==================================================================== */
  function renderSignin() {
    var offline = !N.available();
    page(
      '<div class="hero">' +
      '<div class="orbs"><i></i><i></i><i></i></div>' +
      '<h1 class="logo">Think<span>off</span></h1>' +
      '<p class="tag">live logic duels · wins are the only currency</p>' +
      '</div>' +
      (offline
        ? '<div class="card warn"><h3>Start the server first</h3>' +
          '<p class="small">Online play needs the room server running. From the project folder:</p>' +
          '<pre class="code-block">python3 server/thinkoff.py</pre>' +
          '<p class="small muted">Then open the address it prints. Opening index.html straight ' +
          'off disk can only reach Solo.</p></div>'
        : '<div class="card stack s glow">' +
          '<span class="tiny">Pick a name — this is your account</span>' +
          '<input type="text" id="nm" maxlength="16" autocomplete="off" placeholder="e.g. Nadia">' +
          '<button class="btn primary big" id="join">' + A.icon('globe') + 'Play online</button>' +
          '<p class="small muted center">You get a friend code the moment you sign in.</p>' +
          '</div>') +
      '<button class="btn ghost" id="solo">Solo practice — no account needed</button>',
      'signin');

    var i = U.$('#nm');
    if (i) {
      i.onkeydown = function (e) { if (e.key === 'Enter') doJoin(); };
      setTimeout(function () { i.focus(); }, 60);
    }
    var j = U.$('#join');
    if (j) j.onclick = doJoin;
    U.$('#solo').onclick = function () { T.app.go('solo'); };

    function doJoin() {
      var v = (i.value || '').trim();
      if (v.length < 2) return toast('Names are 2–16 characters');
      N.connect(v);
      j.disabled = true;
      j.textContent = 'Connecting…';
      setTimeout(function () { if (j) { j.disabled = false; j.innerHTML = A.icon('globe') + 'Play online'; } }, 4000);
    }
  }

  /* ==================================================================== */
  /* HUB                                                                  */
  /* ==================================================================== */
  function renderHub() {
    var reqs = S.friends.requests.length;
    var onlineFriends = S.friends.list.filter(function (f) { return f.online; });
    page(
      inviteBanner() +
      profileHeader() +
      '<div class="stack">' +
      '<button class="btn primary big art-btn duel" id="mkffa">' + A.icon('bolt') +
      '<span><b>Start a duel</b><span class="sub">2–8 players · best of ' + 3 + ' · free-for-all</span></span></button>' +
      '<button class="btn big art-btn team" id="mkteam">' + A.icon('shield') +
      '<span><b>Team match</b><span class="sub">Two squads · combined times decide the round</span></span></button>' +
      '<div class="row g8">' +
      '<button class="btn grow" id="join">' + A.icon('link') + 'Join by code</button>' +
      '<button class="btn grow" id="friends">' + A.icon('users') + 'Friends' +
      (reqs ? '<span class="dot-badge">' + reqs + '</span>' : '') + '</button>' +
      '</div>' +
      '<div class="row g8">' +
      '<button class="btn grow" id="boards">' + A.icon('trophy') + 'Boards</button>' +
      '<button class="btn grow" id="coll">' + A.icon('shield') + 'Collection</button>' +
      '</div>' +
      '<button class="btn ghost" id="solo">Solo · practice & daily</button>' +
      '<div class="row g8 subtle"><button class="btn ghost tiny grow" id="rules">How it works</button>' +
      '<button class="btn ghost tiny grow" id="signout">Sign out</button></div>' +
      '</div>' +
      (onlineFriends.length
        ? '<p class="tiny">Online now</p><div class="friend-strip">' +
          onlineFriends.slice(0, 8).map(function (f) {
            return '<span class="fs">' + A.av(f.avatar, f.name, 'md') +
              '<span class="nm">' + esc(f.name) + '</span></span>';
          }).join('') + '</div>'
        : '<p class="small muted center">Share your friend code to duel someone across the room ' +
          'or across the world.</p>'),
      'hub');

    wireInvite();
    U.$('#mkffa').onclick = function () { N.send({ t: 'room.create', mode: 'ffa' }); };
    U.$('#mkteam').onclick = function () { N.send({ t: 'room.create', mode: 'teams' }); };
    U.$('#join').onclick = function () { go('join'); };
    U.$('#friends').onclick = function () { go('friends'); };
    U.$('#boards').onclick = function () { N.send({ t: 'boards.get' }); go('boards'); };
    U.$('#coll').onclick = function () { go('collection'); };
    U.$('#solo').onclick = function () { T.app.go('solo'); };
    U.$('#rules').onclick = function () { T.app.rules('online'); };
    U.$('#signout').onclick = function () {
      N.signOut();
      S.me = null; S.room = null;
      S.friends = { list: [], requests: [], sent: [] };
      go('signin');
    };
    wireProfileHeader();
  }

  function wireProfileHeader() {
    var c = U.$('#copycode');
    if (c) c.onclick = function () {
      var code = me().code || '';
      if (navigator.clipboard) navigator.clipboard.writeText(code);
      toast('Friend code ' + code + ' copied');
    };
    var r = U.$('#reroll');
    if (r) r.onclick = function () {
      N.send({ t: 'avatar', seed: Math.floor(Math.random() * 10000) });
    };
  }

  /* ==================================================================== */
  /* JOIN BY CODE                                                         */
  /* ==================================================================== */
  function renderJoin() {
    page(bar('Join a room') +
      '<div class="card stack s glow"><span class="tiny">Room code</span>' +
      '<input type="text" id="rc" maxlength="4" class="bigcode" autocomplete="off" placeholder="ABCD">' +
      '<button class="btn primary big" id="go">Join</button></div>' +
      '<p class="small muted center">Room codes are four characters and last as long as the room does.</p>',
      'join');
    U.$('[data-back]').onclick = function () { go('hub'); };
    var i = U.$('#rc');
    i.oninput = function () { i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    i.onkeydown = function (e) { if (e.key === 'Enter') U.$('#go').click(); };
    setTimeout(function () { i.focus(); }, 60);
    U.$('#go').onclick = function () {
      if (i.value.length !== 4) return toast('Four characters');
      N.send({ t: 'room.join', code: i.value });
    };
  }

  /* ==================================================================== */
  /* FRIENDS                                                              */
  /* ==================================================================== */
  function renderFriends() {
    var f = S.friends;
    page(bar('Friends') +
      '<div class="card code-card"><div class="tiny">Your friend code</div>' +
      '<div class="bigcode-out" id="copycode2">' + esc(me().code || '') + '</div>' +
      '<p class="small muted">Give this to someone and they can add you from anywhere.</p></div>' +

      '<div class="card stack s"><span class="tiny">Add by code</span>' +
      '<div class="row g8"><input type="text" id="fc" maxlength="6" autocomplete="off" placeholder="XXXXXX" class="grow">' +
      '<button class="btn primary" id="add">' + A.icon('plus') + 'Add</button></div></div>' +

      (f.requests.length
        ? '<p class="tiny">Requests</p><div class="stack s">' + f.requests.map(function (r) {
            return '<div class="frow"><span class="av-wrap">' + A.av(r.avatar, r.name, 'md') + '</span>' +
              '<span class="grow"><b>' + esc(r.name) + '</b><span class="small muted"> · ' + r.wins + ' wins</span></span>' +
              '<button class="btn tiny primary" data-acc="' + r.id + '">' + A.icon('check') + '</button>' +
              '<button class="btn tiny ghost" data-dec="' + r.id + '">' + A.icon('x') + '</button></div>';
          }).join('') + '</div>'
        : '') +

      (f.sent.length
        ? '<p class="tiny">Sent</p><div class="stack s">' + f.sent.map(function (r) {
            return '<div class="frow dim"><span class="av-wrap">' + A.av(r.avatar, r.name, 'md') + '</span>' +
              '<span class="grow"><b>' + esc(r.name) + '</b></span>' +
              '<span class="small muted">pending</span></div>';
          }).join('') + '</div>'
        : '') +

      '<p class="tiny">Your list</p>' +
      (f.list.length
        ? '<div class="stack s">' + f.list.map(function (fr) {
            var busy = fr.room ? (fr.room.phase === 'lobby' ? 'in a lobby' : 'mid-match') : '';
            return '<div class="frow' + (fr.online ? ' on' : '') + '">' +
              '<span class="av-wrap">' + A.av(fr.avatar, fr.name, 'md') +
              '<i class="pres ' + (fr.online ? 'on' : '') + '"></i></span>' +
              '<span class="grow"><b>' + esc(fr.name) + '</b>' +
              '<span class="small muted"> · ' + fr.wins + ' wins · streak ' + fr.streak + '</span>' +
              (busy ? '<span class="small acc"> · ' + busy + '</span>' : '') + '</span>' +
              (fr.online && fr.room && fr.room.phase === 'lobby'
                ? '<button class="btn tiny" data-joincode="' + fr.room.code + '">Join</button>' : '') +
              (fr.online && S.room ? '<button class="btn tiny primary" data-inv="' + fr.id + '">Invite</button>' : '') +
              '<button class="btn tiny ghost danger" data-rm="' + fr.id + '">' + A.icon('x') + '</button>' +
              '</div>';
          }).join('') + '</div>'
        : '<div class="card center muted small">Nobody yet. Trade codes and the list fills up.</div>'),
      'friends');

    U.$('[data-back]').onclick = function () { go('hub'); };
    U.$('#copycode2').onclick = function () {
      if (navigator.clipboard) navigator.clipboard.writeText(me().code || '');
      toast('Copied');
    };
    var i = U.$('#fc');
    i.oninput = function () { i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    i.onkeydown = function (e) { if (e.key === 'Enter') U.$('#add').click(); };
    U.$('#add').onclick = function () {
      if (i.value.length !== 6) return toast('Friend codes are six characters');
      N.send({ t: 'friend.add', code: i.value });
      i.value = '';
    };
    wire('[data-acc]', function (n) { N.send({ t: 'friend.accept', id: n.dataset.acc }); });
    wire('[data-dec]', function (n) { N.send({ t: 'friend.decline', id: n.dataset.dec }); });
    wire('[data-rm]', function (n) { N.send({ t: 'friend.remove', id: n.dataset.rm }); });
    wire('[data-inv]', function (n) { N.send({ t: 'friend.invite', id: n.dataset.inv }); });
    wire('[data-joincode]', function (n) { N.send({ t: 'room.join', code: n.dataset.joincode }); });
  }

  /* ==================================================================== */
  /* LOBBY                                                                */
  /* ==================================================================== */
  function renderLobby() {
    var r = S.room, host = isHost();
    var seats = r.seats;
    var canStart = seats.length >= 2 &&
      (r.mode !== 'teams' || (seats.some(function (s) { return s.team === 0; }) &&
                              seats.some(function (s) { return s.team === 1; })));

    var body;
    if (r.mode === 'teams') {
      body = '<div class="teams">' + [0, 1].map(function (t) {
        return '<div class="team t' + t + '"><div class="th">' +
          (t === 0 ? 'Team Ember' : 'Team Aqua') + '</div>' +
          '<div class="tseats">' + seats.filter(function (s) { return s.team === t; })
            .map(seatCard).join('') +
          '</div>' +
          '<button class="btn tiny" data-team="' + t + '">Join this side</button></div>';
      }).join('') + '</div>' +
      '<p class="small muted center">Team round = the side with the lower <b>combined</b> time. ' +
      'Every member of the winning side banks the win.</p>';
    } else {
      body = '<div class="seats">' + seats.map(seatCard).join('') +
        (seats.length < 8 ? '<div class="seat empty"><span>waiting…</span></div>' : '') + '</div>' +
        '<p class="small muted center">' +
        (seats.length === 2
          ? 'Two players: each proposes a game and a <b>coin flip</b> picks whose one is played.'
          : 'Three or more: everyone <b>votes</b> and the most-wanted game is played.') +
        '</p>';
    }

    var onlineFriends = S.friends.list.filter(function (f) { return f.online; });

    page(bar('Lobby',
      '<button class="btn tiny" id="openfriends">' + A.icon('users') + 'Friends</button>' +
      '<span class="pill on mono">' + esc(r.code) + '</span>') +
      '<div class="code-hero" id="share">' +
      '<div class="tiny">room code — tap to copy</div>' +
      '<div class="bigcode-out">' + esc(r.code) + '</div>' +
      '<div class="small muted">' + (r.mode === 'teams' ? 'Team match' : 'Free-for-all') +
      ' · best of ' + r.bestOf + ' · ' + r.puzzles + ' puzzles a round</div></div>' +
      body +
      (host
        ? '<div class="row g8"><button class="btn grow" id="mode">' +
          (r.mode === 'teams' ? 'Switch to free-for-all' : 'Switch to teams') + '</button></div>'
        : '') +
      (onlineFriends.length
        ? '<p class="tiny">Invite a friend</p><div class="friend-strip">' +
          onlineFriends.map(function (f) {
            return '<button class="fs tap" data-inv="' + f.id + '">' + A.av(f.avatar, f.name, 'md') +
              '<span class="nm">' + esc(f.name) + '</span></button>';
          }).join('') + '</div>'
        : '') +
      '<div class="stack s sticky-actions">' +
      (host
        ? '<button class="btn primary big" id="start"' + (canStart ? '' : ' disabled') + '>' +
          A.icon('play') + (canStart ? 'Start the match' : 'Need one more player') + '</button>'
        : '<div class="card center small muted">Waiting for the host to start…</div>') +
      '<button class="btn ghost danger" id="leave">Leave room</button></div>',
      'lobby');

    U.$('[data-back]').onclick = function () { N.send({ t: 'room.leave' }); };
    U.$('#openfriends').onclick = function () { go('friends'); };
    U.$('#share').onclick = function () {
      if (navigator.clipboard) navigator.clipboard.writeText(N.link(r.code));
      toast('Room link copied');
    };
    U.$('#leave').onclick = function () { N.send({ t: 'room.leave' }); };
    if (host) {
      var st = U.$('#start');
      if (st && canStart) st.onclick = function () { N.send({ t: 'room.start' }); };
      U.$('#mode').onclick = function () {
        N.send({ t: 'room.create', mode: r.mode === 'teams' ? 'ffa' : 'teams' });
      };
    }
    wire('[data-team]', function (n) { N.send({ t: 'room.team', team: +n.dataset.team }); });
    wire('[data-inv]', function (n) { N.send({ t: 'friend.invite', id: n.dataset.inv }); });

    function seatCard(s) {
      return '<div class="seat' + (s.id === S.room.host ? ' host' : '') +
        (s.connected ? '' : ' gone') + '">' +
        A.av(s.avatar, s.name, 'md') +
        '<span class="nm">' + esc(s.name) + '</span>' +
        '<span class="sub small muted">' + s.wins + ' wins</span>' +
        (s.id === S.room.host ? '<span class="tagline">host</span>' : '') +
        (s.connected ? '' : '<span class="tagline warn">dropped</span>') +
        '</div>';
    }
  }

  /* ==================================================================== */
  /* SELECT — coin flip at two, vote at three or more                     */
  /* ==================================================================== */
  function renderSelect() {
    var r = S.room, isFlip = r.selectMode === 'flip';
    var pool = r.pool;
    var waiting = r.seats.filter(function (s) { return !s.voted; });

    page('<div class="phase-head">' +
      '<span class="tiny">round ' + r.round + ' of ' + r.bestOf + '</span>' +
      '<h2>' + (isFlip ? 'Propose a game' : 'Vote for a game') + '</h2>' +
      '<p class="small muted">' +
      (isFlip
        ? 'You and your opponent each name one. A coin flip decides whose gets played.'
        : 'Most votes wins. A tie is broken by the coin.') +
      '</p>' +
      '<div class="timerbar"><i id="tb"></i></div>' +
      '</div>' +
      scoreStrip() +
      '<div class="gamelist">' + pool.map(function (id) {
        return U.gameCard(id, { on: false });
      }).join('') + '</div>' +
      '<div class="waitrow">' + r.seats.map(function (s) {
        return '<span class="wchip' + (s.voted ? ' in' : '') + '">' + A.av(s.avatar, s.name, 'xs') +
          esc(s.name) + (s.voted ? ' ✓' : '') + '</span>';
      }).join('') + '</div>' +
      (waiting.length ? '<p class="small muted center">Waiting on ' +
        waiting.map(function (s) { return esc(s.name); }).join(', ') + '</p>' : '') +
      '<button class="btn ghost danger small" id="ff">Forfeit</button>',
      'select');

    wire('.gcard', function (n) {
      U.all('.gcard').forEach(function (x) { x.classList.remove('on'); });
      n.classList.add('on');
      N.send({ t: 'choose', gameId: n.dataset.game });
    });
    U.$('#ff').onclick = confirmForfeit;
    countdownBar(r.deadline);
  }

  function countdownBar(deadline) {
    var el = U.$('#tb');
    if (!el || !deadline) return;
    var span = deadline - Date.now();
    if (span <= 0) { el.style.width = '0%'; return; }
    var t0 = Date.now();
    (function step() {
      if (!document.body.contains(el)) return;
      var left = Math.max(0, deadline - Date.now());
      el.style.width = (left / span * 100) + '%';
      if (left > 0) requestAnimationFrame(step);
    })();
  }

  function scoreStrip() {
    var r = S.room;
    if (r.mode === 'teams') {
      return '<div class="scorestrip teams">' +
        '<span class="t0">Ember <b>' + r.teamScore[0] + '</b></span>' +
        '<span class="vs">vs</span>' +
        '<span class="t1"><b>' + r.teamScore[1] + '</b> Aqua</span></div>';
    }
    return '<div class="scorestrip">' + r.seats.map(function (s) {
      return '<span class="sc">' + A.av(s.avatar, s.name, 'xs') + esc(s.name) +
        '<b>' + s.score + '</b></span>';
    }).join('') + '</div>';
  }

  /* ---------------------------------------------------------------- flip */
  function renderFlip() {
    var r = S.room, f = r.flip;
    var g = T.games.get(f.gameId);
    page('<div class="flip-stage">' +
      '<span class="tiny">' + (f.agreed ? 'you both picked the same game' : 'the coin decides') + '</span>' +
      A.coin(f) +
      '<div class="flip-faces">' + f.faces.map(function (face, i) {
        var c = A.ident(face.game);
        return '<div class="ff' + (i === f.winner ? ' win' : '') + '" style="--ga:' + c.a + ';--gb:' + c.b + '">' +
          '<b>' + esc(face.name) + '</b><span>' +
          esc((T.games.get(face.game) || {}).name || face.game) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="flip-out" id="out">' +
      '<div class="poster">' + A.poster(f.gameId) + '</div>' +
      '<h2>' + esc(g ? g.name : f.gameId) + '</h2>' +
      '<p class="small muted">' + esc(g ? g.blurb : '') + '</p></div>' +
      '</div>', 'flip');
    var stage = U.$('.page');
    U.tint(stage, f.gameId);
  }

  /* --------------------------------------------------------------- tally */
  function renderTally() {
    var r = S.room, t = r.tally, g = T.games.get(t.gameId);
    var total = Object.keys(t.counts).reduce(function (a, k) { return a + t.counts[k]; }, 0) || 1;
    var rows = Object.keys(t.counts).sort(function (a, b) { return t.counts[b] - t.counts[a]; });
    page('<div class="phase-head"><span class="tiny">the room has spoken</span>' +
      '<h2>' + esc(g ? g.name : t.gameId) + '</h2>' +
      (t.tie ? '<p class="small acc">Tied vote — the coin broke it.</p>' : '') + '</div>' +
      '<div class="tally">' + rows.map(function (id) {
        var c = A.ident(id), n = t.counts[id];
        var voters = t.votes.filter(function (v) { return v.game === id; });
        return '<div class="trow' + (id === t.gameId ? ' win' : '') + '" style="--ga:' + c.a + ';--gb:' + c.b + '">' +
          '<span class="poster sm">' + A.poster(id) + '</span>' +
          '<span class="grow"><b>' + esc((T.games.get(id) || {}).name || id) + '</b>' +
          '<span class="track"><i style="width:' + Math.round(n / total * 100) + '%"></i></span></span>' +
          '<span class="voters">' + voters.map(function (v) { return A.av(v.avatar, v.name, 'xs'); }).join('') + '</span>' +
          '<span class="n mono">' + n + '</span></div>';
      }).join('') + '</div>', 'tally');
    U.tint(U.$('.page'), t.gameId);
  }

  /* ----------------------------------------------------------- countdown */
  function renderCountdown() {
    var r = S.room, g = T.games.get(r.gameId);
    var left = Math.max(0, Math.ceil((r.deadline - Date.now()) / 1000));
    page('<div class="countdown">' +
      '<div class="poster big">' + A.poster(r.gameId) + '</div>' +
      '<h2>' + esc(g ? g.name : '') + '</h2>' +
      '<p class="small muted">' + esc(g ? g.blurb : '') + '</p>' +
      '<div class="cd" id="cd">' + (left || 1) + '</div>' +
      '<p class="small muted">' + r.puzzles + ' puzzles · a wrong tap costs +3s</p>' +
      '</div>', 'countdown');
    U.tint(U.$('.page'), r.gameId);
    var el = U.$('#cd');
    var iv = setInterval(function () {
      if (!document.body.contains(el)) return clearInterval(iv);
      var n = Math.max(0, Math.ceil((r.deadline - Date.now()) / 1000));
      el.textContent = n || 'GO';
      el.classList.remove('tickpop'); void el.offsetWidth; el.classList.add('tickpop');
      if (n <= 0) clearInterval(iv);
    }, 1000);
  }

  /* ---------------------------------------------------------------- play */
  function startPlay() {
    var r = S.room;
    var key = r.code + '|' + r.round + '|' + r.gameId;
    if (S.playKey === key) return;
    S.playKey = key;

    var rivals = r.seats.filter(function (s) { return s.id !== me().id; })
      .map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, progress: 0 }; });

    var mySeat = seatOf(me().id) || { team: 0 };
    var sub = r.mode === 'teams'
      ? 'Round ' + r.round + '/' + r.bestOf + ' · ' + (mySeat.team === 0 ? 'Team Ember' : 'Team Aqua')
      : 'Round ' + r.round + '/' + r.bestOf;

    S.runner = U.startRun({
      plan: r.seeds.map(function (seed) { return { gameId: r.gameId, seed: seed }; }),
      label: me().name, avatar: me().avatar, sub: sub,
      rivals: rivals,
      quitLabel: 'Forfeit',
      onQuit: confirmForfeit,
      onProgress: function (idx) { N.send({ t: 'progress', idx: idx }); },
      onDone: function (res) { N.send({ t: 'done', ms: res.ms, misses: res.misses }); }
    });
  }

  /* -------------------------------------------------------- round result */
  function renderRound() {
    var r = S.room, res = r.result, g = T.games.get(res.gameId);
    var head;
    if (res.mode === 'teams') {
      head = '<span class="big win">' + (res.winTeam === 0 ? 'Team Ember' : 'Team Aqua') + ' take it</span>' +
        '<span class="muted small">' + fmt(res.totals[0]) + ' vs ' + fmt(res.totals[1]) + ' combined</span>';
    } else {
      head = '<span class="big win">' + esc(res.winnerName) + '</span>' +
        '<span class="muted small">fastest through ' + esc(g ? g.name : '') + '</span>';
    }
    page('<div class="result">' +
      '<span class="tiny">round ' + r.round + ' of ' + r.bestOf + '</span>' + head + '</div>' +
      '<div class="rows">' + res.rows.map(function (row, i) {
        var mine = row.id === me().id;
        return '<div class="rw' + (i === 0 ? ' first' : '') + (mine ? ' me' : '') +
          (r.mode === 'teams' ? ' t' + row.team : '') + '">' +
          '<span class="rk">' + (i + 1) + '</span>' +
          A.av(row.avatar, row.name, 'sm') +
          '<span class="grow"><b>' + esc(row.name) + '</b>' +
          (r.mode === 'teams' ? '<span class="small muted"> · ' + (row.team === 0 ? 'Ember' : 'Aqua') + '</span>' : '') +
          '</span>' +
          '<span class="ms mono">' + fmt(row.ms) + '</span>' +
          '<span class="mi small muted">' + row.misses + '✗</span></div>';
      }).join('') + '</div>' +
      scoreStrip() +
      '<p class="small muted center">Next round starts automatically.</p>', 'roundres');
    U.tint(U.$('.page'), res.gameId);
  }

  /* -------------------------------------------------------------- summary */
  function renderOver() {
    var r = S.room, sm = r.summary;
    if (sm.aborted) {
      page('<div class="result"><span class="tiny">match ended</span>' +
        '<span class="big">' + esc(sm.why || 'Match abandoned') + '</span>' +
        '<span class="muted small">No wins were awarded.</span></div>' +
        '<button class="btn primary" id="hub">Back to the hub</button>', 'over');
      U.$('#hub').onclick = function () { N.send({ t: 'room.leave' }); };
      return;
    }
    var mine = sm.standings.filter(function (s) { return s.id === me().id; })[0];
    var iWon = mine && mine.won;
    var gains = (sm.gains || {})[me().id] || [];

    page('<div class="result ' + (iWon ? 'won' : 'lost') + '">' +
      '<span class="tiny">match over</span>' +
      '<span class="big ' + (iWon ? 'win' : 'lose') + '">' + (iWon ? 'You win' : 'You lost') + '</span>' +
      (r.mode === 'teams'
        ? '<span class="muted small">' + sm.teamScore[0] + ' – ' + sm.teamScore[1] + ' · Ember vs Aqua</span>'
        : '<span class="muted small">' + (sm.standings[0] ? esc(sm.standings[0].name) + ' took it' : '') + '</span>') +
      '</div>' +
      '<div class="rows">' + sm.standings.map(function (s, i) {
        return '<div class="rw' + (s.won ? ' first' : '') + (s.id === me().id ? ' me' : '') + '">' +
          '<span class="rk">' + (s.won ? '★' : i + 1) + '</span>' +
          A.av(s.avatar, s.name, 'sm') +
          '<span class="grow"><b>' + esc(s.name) + '</b>' +
          '<span class="small muted"> · ' + s.wins + ' lifetime</span></span>' +
          '<span class="ms mono">' + s.score + '</span></div>';
      }).join('') + '</div>' +
      (gains.length
        ? '<p class="tiny">Unlocked</p><div class="shelf">' + gains.map(function (g) {
            var it = g.item;
            var nm = it.name || ((T.games.get(it.id) || {}).name) || it.id;
            return '<div class="item owned pop">' +
              '<span class="ic">' + (it.kind === 'game' ? A.poster(it.id) : (it.icon || '★')) + '</span>' +
              '<span class="nm">' + esc(nm) + '</span>' +
              '<span class="rq">' + (it.kind === 'limited' ? 'limited · ' + esc(g.season) : it.kind) + '</span></div>';
          }).join('') + '</div>'
        : '') +
      '<div class="stack s"><button class="btn primary big" id="again">Rematch</button>' +
      '<button class="btn" id="hub">Back to the hub</button></div>', 'over');

    if (iWon) A.confetti(U.$('.page'));
    U.$('#again').onclick = function () { N.send({ t: 'room.rematch' }); };
    U.$('#hub').onclick = function () { N.send({ t: 'room.leave' }); };
  }

  function confirmForfeit() {
    page('<div class="card"><h3>Forfeit this match?</h3>' +
      '<p class="small muted">It counts as a <b>loss for you</b> and gives your opponents ' +
      '<b>nothing</b> — no win, no streak, no board movement. That is the rule that keeps ' +
      'wins impossible to hand out.</p></div>' +
      '<div class="stack s"><button class="btn danger" id="yes">Yes, forfeit</button>' +
      '<button class="btn primary" id="no">Keep playing</button></div>', 'forfeit');
    U.$('#yes').onclick = function () { N.send({ t: 'forfeit' }); };
    U.$('#no').onclick = function () { S.playKey = null; render(); };
  }

  /* ==================================================================== */
  /* BOARDS + COLLECTION                                                  */
  /* ==================================================================== */
  function renderBoards() {
    var b = S.boards;
    if (!b) { page(bar('Leaderboards') + '<div class="card center muted">Loading…</div>');
      U.$('[data-back]').onclick = function () { go('hub'); }; return; }
    var tab = S.ctx.tab || 'alltime';
    var rows = b[tab] || [];
    var blurb = {
      alltime: 'Every duel win you have ever taken.',
      weekly: 'Resets every Monday · ' + b.weekKey + '.',
      season: 'Wins inside season ' + b.seasonKey + ' — ' + b.daysLeft + ' days left.',
      streak: 'Longest run of wins without a loss.'
    }[tab];
    page(bar('Leaderboards') +
      '<div class="tabs">' + [['alltime', 'All-time'], ['weekly', 'This week'],
        ['season', 'Season'], ['streak', 'Streak']].map(function (t) {
        return '<button data-tab="' + t[0] + '" aria-selected="' + (tab === t[0]) + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      '<p class="small muted">' + blurb + '</p>' +
      (rows.length
        ? '<div class="lb">' + rows.map(function (row, i) {
            var it = catalogItem(row.title);
            return '<div class="rowi' + (row.id === me().id ? ' me' : '') + '">' +
              '<span class="rk">' + (i + 1) + '</span>' +
              A.av(row.avatar, row.name, 'sm') +
              '<span class="grow"><b>' + esc(row.name) + '</b>' +
              (it ? '<span class="small muted"> · ' + it.icon + ' ' + esc(it.name) + '</span>' : '') + '</span>' +
              '<span class="val">' + row.value + '</span></div>';
          }).join('') + '</div>'
        : '<div class="card center muted small">Nothing here yet — go win a duel.</div>'), 'boards');
    U.$('[data-back]').onclick = function () { go('hub'); };
    wire('[data-tab]', function (n) { go('boards', { tab: n.dataset.tab }); });
  }

  function renderCollection() {
    var p = me(), owned = {};
    (p.unlocked || []).forEach(function (id) { owned[id] = true; });
    var season = (S.boards && S.boards.seasonKey) || '—';
    var daysLeft = (S.boards && S.boards.daysLeft) || 0;

    function group(kind, title) {
      var items = CATALOG.filter(function (it) { return it.kind === kind; });
      if (!items.length) return '';
      return '<p class="tiny">' + title + '</p><div class="shelf">' + items.map(function (it) {
        var have = !!owned[it.id];
        var g = T.games.get(it.id);
        var nm = it.name || (g ? g.name : it.id);
        var eq = (it.kind === 'theme' && p.theme === it.value) || (it.kind === 'title' && p.title === it.id);
        return '<button class="item ' + (have ? 'owned' : 'locked') + (eq ? ' equipped' : '') + '"' +
          (have && it.kind !== 'game' ? ' data-eq="' + it.id + '"' : '') + '>' +
          '<span class="ic">' + (it.kind === 'game' ? A.poster(it.id) : (it.icon || '★')) + '</span>' +
          '<span class="nm">' + esc(nm) + '</span>' +
          '<span class="rq">' + (have ? (eq ? 'equipped' : (it.kind === 'game' ? 'unlocked' : 'tap to equip'))
            : it.wins + ' wins') + '</span></button>';
      }).join('') + '</div>';
    }

    var nx = p.nextUnlock;
    var earned = Object.keys(p.limited || {}).map(function (k) {
      var parts = k.split('@'), it = catalogItem(parts[0]);
      return '<div class="item owned"><span class="ic">' + (it ? it.icon : '🔷') + '</span>' +
        '<span class="nm">' + esc(it ? it.name : parts[0]) + '</span>' +
        '<span class="rq">' + esc(parts[1]) + '</span></div>';
    }).join('');
    var live = CATALOG.filter(function (it) { return it.kind === 'limited'; }).map(function (it) {
      var have = !!(p.limited || {})[it.id + '@' + season];
      var sw = (p.season && p.season.wins) || 0;
      var pct = Math.min(100, Math.round(sw / it.seasonWins * 100));
      return '<div class="card tight"><div class="row between small"><span>' + it.icon + ' ' + esc(it.name) +
        ' <span class="muted">' + esc(season) + '</span></span>' +
        '<span class="mono">' + (have ? 'earned' : sw + '/' + it.seasonWins) + '</span></div>' +
        '<div class="bar"><i style="width:' + (have ? 100 : pct) + '%"></i></div></div>';
    }).join('');

    page(bar('Collection') +
      '<div class="card center hero-stat"><div class="n">' + (p.wins || 0) + '</div>' +
      '<div class="tiny">lifetime wins · never spent</div>' +
      '<div class="small muted">' + (p.duels || 0) + ' duels · ' + (p.losses || 0) + ' losses · best streak ' +
      (p.bestStreak || 0) + ((p.forfeits) ? ' · ' + p.forfeits + ' forfeits' : '') + '</div></div>' +
      (nx ? '<div class="card tight"><div class="row between small"><span class="muted">Next: ' +
        esc(nx.name || (T.games.get(nx.id) || {}).name || nx.id) + '</span>' +
        '<span class="mono">' + p.wins + '/' + nx.wins + '</span></div>' +
        '<div class="bar"><i style="width:' + Math.min(100, Math.round(p.wins / nx.wins * 100)) + '%"></i></div></div>' : '') +
      group('game', 'Games') + group('title', 'Titles') + group('theme', 'Themes') +
      '<p class="tiny">Limited · season ' + esc(season) + ' closes in ' + daysLeft + ' days</p>' +
      '<div class="stack s">' + live + '</div>' +
      (earned ? '<p class="tiny">Earned badges</p><div class="shelf">' + earned + '</div>' : '') +
      '<p class="small muted center">Season badges need those wins inside the window. ' +
      'When it closes, the ones you missed are gone for good.</p>', 'collection');
    U.$('[data-back]').onclick = function () { go('hub'); };
    wire('[data-eq]', function (n) { N.send({ t: 'equip', id: n.dataset.eq }); });
  }

  /* ==================================================================== */
  /* ROUTER                                                               */
  /* ==================================================================== */
  function render() {
    if (!S.me) return renderSignin();
    applyTheme();
    /* The room owns the screen once a match is live. The one exception is the
       friends list while sitting in a lobby -- that is exactly when you want to
       go and fetch someone. */
    var inLobby = S.room && S.room.phase === 'lobby';
    if (S.room && !(inLobby && S.view === 'friends')) {
      var ph = S.room.phase;
      if (ph !== 'play') { S.playKey = null; S.runner = null; }
      if (ph === 'lobby') return renderLobby();
      if (ph === 'select') return renderSelect();
      if (ph === 'flip') return renderFlip();
      if (ph === 'tally') return renderTally();
      if (ph === 'countdown') return renderCountdown();
      if (ph === 'play') return startPlay();
      if (ph === 'round') return renderRound();
      if (ph === 'over') return renderOver();
    }
    if (S.view === 'friends') return renderFriends();
    if (S.view === 'join') return renderJoin();
    if (S.view === 'boards') return renderBoards();
    if (S.view === 'collection') return renderCollection();
    return renderHub();
  }

  function applyTheme() {
    document.body.dataset.theme = (S.me && S.me.theme) || 'core';
  }

  /* ---------------------------------------------------------------- wiring */
  N.on('welcome', function (m) {
    S.me = m.me;
    CATALOG = m.catalog || [];
    if (S.view === 'signin') S.view = 'hub';
    render();
    var hash = (location.hash || '').replace('#', '').toUpperCase();
    if (hash.length === 4) { N.send({ t: 'room.join', code: hash }); location.hash = ''; }
  });
  N.on('profile', function (m) { S.me = m.me; if (!inMatch()) render(); });
  N.on('friends', function (m) {
    S.friends = m.friends;
    if (!inMatch() && (S.view === 'friends' || S.view === 'hub' || (S.room && S.room.phase === 'lobby'))) render();
  });
  N.on('boards', function (m) { S.boards = m.boards; if (S.view === 'boards' && !S.room) render(); });
  N.on('room', function (m) {
    var wasLobby = S.room && S.room.phase === 'lobby';
    S.room = m.room;
    if (!m.room) { S.playKey = null; S.runner = null; S.view = 'hub'; }
    /* don't yank someone out of the friends list every time a seat fills */
    if (S.view === 'friends' && wasLobby && m.room && m.room.phase === 'lobby') return;
    render();
  });
  N.on('progress', function (m) { if (S.runner) S.runner.bumpRival(m.id, m.progress); });
  N.on('invite', function (m) { S.invite = m; toast(m.from + ' invited you'); if (!inMatch()) render(); });
  N.on('toast', function (m) { toast(m.message); });
  N.on('error', function (m) { toast(m.message, 'bad'); });
  N.on('status', function (st) {
    if (st === 'anon') { S.me = null; S.room = null; }
    var pill = document.querySelector('.pill.net');
    if (pill) { pill.className = 'pill net ' + st; }
    if (st === 'anon' && T.app && T.app.section() === 'online') render();
  });

  T.online = {
    mount: function () { render(); if (N.hasToken()) N.connect(); },
    state: S,
    go: go
  };
})(window.Thinkoff || (window.Thinkoff = {}));
