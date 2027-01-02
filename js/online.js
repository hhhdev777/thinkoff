/* Online: accounts, friends, rooms, announcements and the live match.

   Nothing in here decides anything. The server owns the account, the room, the
   coin, the vote, the seeds and the record; this module renders whatever
   arrives and sends back the handful of things a player can actually do.

   Screen map
     title    → the front door: sign in, create an account, or go to solo
     login / register / account          the account lane
     hub      → everything a signed-in player can start
     friends · join · boards · collection · rules · announce
     the room owns the screen from `lobby` through `over`.                    */
(function (T) {
  'use strict';

  var U = T.ui, A = T.art, N = T.net;
  var esc = U.esc, fmt = U.fmt, page = U.page, bar = U.bar, wire = U.wire, toast = U.toast;
  var field = U.field, empty = U.empty, sec = U.sectionLabel;

  var S = {
    me: null,
    friends: { list: [], requests: [], sent: [] },
    boards: null,
    inbox: [],
    log: null,               // owner's announcement history + directory
    room: null,
    view: 'title',
    ctx: {},
    runner: null,
    playKey: null,
    invite: null,
    minPassword: 6
  };

  /* Set while a sign-in or a sign-up is in flight; whatever the server answers
     -- a refusal or a welcome -- calls it to hand the button back. */
  var authDone = null;

  function go(view, ctx) {
    authDone = null;             // any in-flight sign-in button is off screen now
    S.view = view; S.ctx = ctx || {};
    render();
  }
  function back() { go('hub'); }
  function inMatch() { return S.room && S.room.phase !== 'lobby'; }
  function seatOf(id) {
    return (S.room ? S.room.seats : []).filter(function (s) { return s.id === id; })[0] || null;
  }
  function me() { return S.me || {}; }
  function isHost() { return S.room && S.room.host === me().id; }
  function isOwner() { return !!me().owner; }

  /* ------------------------------------------------------------ chrome bits */
  function statusPill() {
    var st = N.status();
    var label = { online: 'connected', connecting: 'connecting…', offline: 'reconnecting…',
                  anon: 'signed out', nofile: 'no server' }[st] || st;
    return '<span class="pill net ' + st + '"><i></i>' + label + '</span>';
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
  function gameName(id) {
    var g = T.games.get(id), it = catalogItem(id);
    return (g && g.name) || (it && it.name) || id;
  }

  /* The one identity card. It is the hub header and the account screen's hero,
     so a player's name, record and code always look the same. */
  function profileHeader(compact) {
    var p = me(), t = titleOf(p);
    var c = A.avatarColors(p.avatar || 0);
    return '<div class="me-card' + (compact ? ' compact' : '') + '" style="--ga:' + c.a + ';--gb:' + c.b + '">' +
      '<button class="av-btn" id="reroll" title="New look" aria-label="Change your avatar">' +
      A.av(p.avatar, p.name, 'lg') + '</button>' +
      '<div class="grow">' +
      '<div class="nm">' + esc(p.name || '') + (t ? '<span class="ttl">' + t + '</span>' : '') + '</div>' +
      '<div class="stats"><b>' + (p.wins || 0) + '</b> wins · ' + (p.losses || 0) + ' losses · ' +
      'streak <b>' + (p.streak || 0) + '</b></div>' +
      '<div class="code">friend code <button class="codechip" id="copycode">' +
      esc(p.code || '') + A.icon('link') + '</button>' +
      (N.slot() ? '<span class="slot">slot ' + esc(N.slot()) + '</span>' : '') + '</div>' +
      '</div>' + statusPill() + '</div>';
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

  function inviteBanner() {
    if (!S.invite) return '';
    return '<div class="banner invite">' + A.av(S.invite.avatar, S.invite.from, 'sm') +
      '<span class="grow"><b>' + esc(S.invite.from) + '</b> invited you to a ' +
      (S.invite.mode === 'teams' ? 'team match' : 'duel') + '</span>' +
      '<button class="btn tiny primary" id="acceptInvite">Join</button>' +
      '<button class="btn tiny ghost" id="dropInvite" aria-label="Dismiss">✕</button></div>';
  }
  function wireInvite() {
    var a = U.$('#acceptInvite'), d = U.$('#dropInvite');
    if (a) a.onclick = function () { N.send({ t: 'room.join', code: S.invite.code }); S.invite = null; };
    if (d) d.onclick = function () { S.invite = null; render(); };
  }

  /* Announcements land here: the owner's word, at the top of the hub, until
     the reader dismisses it. */
  function inboxBanners() {
    if (!S.inbox || !S.inbox.length) return '';
    return S.inbox.map(function (a) {
      return '<div class="banner ann' + (a.scope === 'direct' ? ' direct' : '') + '">' +
        '<span class="ic">' + A.icon('megaphone') + '</span>' +
        '<span class="grow"><span class="who">' + esc(a.fromName) +
        (a.scope === 'direct' ? ' · to you' : ' · everyone') + '</span>' +
        '<span class="msg">' + esc(a.text) + '</span></span>' +
        '<button class="btn tiny ghost" data-ann-x="' + esc(a.id) + '" aria-label="Dismiss">✕</button></div>';
    }).join('');
  }
  function wireInbox() {
    wire('[data-ann-x]', function (n) {
      N.send({ t: 'announce.dismiss', id: n.dataset.annX });
    });
  }

  /* An account made before passwords existed can only be reached from the
     browser holding its token. That is exactly the trap this rewrite is here
     to close, so it gets said plainly until it is fixed. */
  function passwordNudge() {
    if (!S.me || S.me.hasPassword !== false) return '';
    return '<div class="banner warn-banner">' + A.icon('lock') +
      '<span class="grow"><b>Add a password</b><span class="msg">This account was made before ' +
      'passwords. Set one and you can sign in from any device.</span></span>' +
      '<button class="btn tiny primary" id="setpw">Set it</button></div>';
  }

  /* ==================================================================== */
  /* TITLE — the front door                                               */
  /* ==================================================================== */
  function renderTitle() {
    var offline = !N.available();
    page(
      '<div class="title-screen">' +
      '<div class="hero">' +
      '<div class="orbs"><i></i><i></i><i></i></div>' +
      '<h1 class="logo">Think<span>off</span></h1>' +
      '<p class="tag">live logic duels</p>' +
      '<p class="pitch">Two to eight players. The same puzzles at the same moment. ' +
      'Fastest total takes the round — and wins are the only currency there is.</p>' +
      '</div>' +

      (offline
        ? '<div class="card warn"><h3>Start the server first</h3>' +
          '<p class="small muted">Online play needs the room server running. From the project folder:</p>' +
          '<pre class="code-block">python3 server/thinkoff.py</pre>' +
          '<p class="small muted">Then open the address it prints. Opening index.html straight ' +
          'off disk can only reach Solo.</p></div>'
        : '<div class="stack s">' +
          '<button class="btn primary big" id="signin">' + A.icon('user') + 'Sign in</button>' +
          '<button class="btn big" id="create">' + A.icon('spark') + 'Create an account</button>' +
          '</div>') +

      '<div class="title-facts">' +
      fact('bolt', '24 games', 'across perception, logic, memory and language') +
      fact('trophy', 'One record', 'your wins live on the server, not in this browser') +
      fact('users', 'Friends', 'a six-character code and you are duelling anywhere') +
      '</div>' +

      '<div class="row g8">' +
      '<button class="btn ghost grow" id="rules">' + A.icon('book') + 'How to play</button>' +
      '<button class="btn ghost grow" id="solo">' + A.icon('play') + 'Solo practice</button>' +
      '</div>' +
      '<p class="small muted center">Solo needs no account. It never touches the leaderboard.</p>' +
      '</div>',
      'title');

    var s = U.$('#signin'), c = U.$('#create');
    if (s) s.onclick = function () { go('login'); };
    if (c) c.onclick = function () { go('register'); };
    U.$('#rules').onclick = function () { T.app.rules('title'); };
    U.$('#solo').onclick = function () { T.app.go('solo'); };

    function fact(icon, head, text) {
      return '<div class="tfact">' + A.icon(icon) +
        '<span><b>' + esc(head) + '</b><span class="small muted">' + esc(text) + '</span></span></div>';
    }
  }

  /* ==================================================================== */
  /* SIGN IN / CREATE ACCOUNT                                             */
  /* ==================================================================== */
  function renderAuth(mode) {
    var isNew = mode === 'register';
    page(bar(isNew ? 'Create an account' : 'Sign in', '',
      isNew ? 'Your record lives on the server' : 'Welcome back') +
      '<div class="card stack s glow">' +
      field({ id: 'nm', label: 'Username', maxlength: 16, placeholder: 'e.g. Nadia',
              autocomplete: 'username', autocapitalize: false,
              value: isNew ? (S.ctx.name || '') : (S.ctx.name || N.lastName()),
              hint: isNew ? '2–16 characters. Everyone sees this one.' : '' }) +
      field({ id: 'pw', label: 'Password', type: 'password', placeholder: '••••••••',
              autocomplete: isNew ? 'new-password' : 'current-password',
              hint: isNew ? 'At least ' + S.minPassword + ' characters.' : '' }) +
      (isNew
        ? field({ id: 'pw2', label: 'Repeat password', type: 'password', placeholder: '••••••••',
                  autocomplete: 'new-password' })
        : '') +
      '<button class="btn primary big" id="go">' +
      (isNew ? A.icon('spark') + 'Create account' : A.icon('user') + 'Sign in') + '</button>' +
      '</div>' +
      (isNew
        ? '<p class="small muted center">You get a friend code the moment the account exists. ' +
          'Wins, unlocks and streaks are stored against it, so a cleared browser or a new ' +
          'phone costs you nothing.</p>'
        : '<p class="small muted center">Signed in on this device before? It remembers you — ' +
          'this is only for a new device or after a reset.</p>') +
      '<button class="btn ghost" id="swap">' +
      (isNew ? 'I already have an account' : 'No account yet — create one') + '</button>',
      'auth');

    U.$('[data-back]').onclick = function () { go('title'); };
    U.$('#swap').onclick = function () { go(isNew ? 'login' : 'register'); };

    var nm = U.$('#nm'), pw = U.$('#pw'), pw2 = U.$('#pw2'), btn = U.$('#go');
    [nm, pw, pw2].forEach(function (i) {
      if (i) i.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    });
    setTimeout(function () { if (nm) (nm.value ? pw : nm).focus(); }, 60);
    btn.onclick = submit;

    function submit() {
      var name = (nm.value || '').trim();
      var pass = pw.value || '';
      if (name.length < 2) return toast('Usernames are 2–16 characters', 'bad');
      if (isNew && pass.length < S.minPassword) {
        return toast('Passwords need at least ' + S.minPassword + ' characters', 'bad');
      }
      if (!pass) return toast('Enter your password', 'bad');
      if (isNew && pass !== (pw2.value || '')) return toast('Those passwords do not match', 'bad');
      /* keep the typed name: a refused sign-in re-renders this screen, and
         retyping a username you just got right is a small insult */
      S.ctx.name = name;
      btn.disabled = true;
      btn.textContent = isNew ? 'Creating…' : 'Signing in…';

      /* The button waits on the *answer*, not on a stopwatch. A refusal comes
         back in milliseconds, and leaving the button reading "Signing in…" on
         top of "wrong password" tells someone their sign-in is still in flight
         when it has already been turned away. The timer stays as a floor for
         the case where no answer ever arrives. */
      var done = false;
      var restore = function () {
        if (done) return;
        done = true;
        if (authDone === restore) authDone = null;   // never clear a later one
        clearTimeout(timer);
        btn.disabled = false;
        btn.innerHTML = isNew ? A.icon('spark') + 'Create account' : A.icon('user') + 'Sign in';
      };
      authDone = restore;
      var timer = setTimeout(restore, 8000);

      if (isNew) N.register(name, pass); else N.login(name, pass);
    }
  }

  /* ==================================================================== */
  /* HUB                                                                  */
  /* ==================================================================== */
  function renderHub() {
    var reqs = S.friends.requests.length;
    var onlineFriends = S.friends.list.filter(function (f) { return f.online; });
    var b = S.boards;
    var rank = b && b.alltime && b.alltime.you ? b.alltime.you.rank : null;
    var nx = me().nextUnlock;

    page(
      inviteBanner() + passwordNudge() + inboxBanners() +
      profileHeader() +

      (nx
        ? '<div class="card tight next-up"><div class="row between small">' +
          '<span class="muted">Next unlock · <b class="ink">' + esc(nx.name || gameName(nx.id)) + '</b></span>' +
          '<span class="mono">' + (me().wins || 0) + '/' + nx.wins + '</span></div>' +
          '<div class="bar"><i style="width:' +
          Math.min(100, Math.round((me().wins || 0) / nx.wins * 100)) + '%"></i></div></div>'
        : '') +

      sec('Play') +
      '<div class="stack s">' +
      '<button class="btn primary big art-btn duel" id="mkffa">' + A.icon('bolt') +
      '<span><b>Start a duel</b><span class="sub">2–8 players · best of 3 · free-for-all</span></span></button>' +
      '<div class="row g8">' +
      '<button class="btn grow art-btn team" id="mkteam">' + A.icon('shield') +
      '<span><b>Team match</b><span class="sub">Combined times</span></span></button>' +
      '<button class="btn grow art-btn" id="join">' + A.icon('link') +
      '<span><b>Join by code</b><span class="sub">Four characters</span></span></button>' +
      '</div></div>' +

      sec('You') +
      '<div class="tilegrid">' +
      navTile('friends', 'users', 'Friends', reqs ? reqs + ' pending' : (S.friends.list.length + ' on your list'), reqs) +
      navTile('boards', 'trophy', 'Leaderboard', rank ? 'you are #' + rank : 'see where you stand') +
      navTile('collection', 'shield', 'Collection', (me().unlocked || []).length + ' unlocked') +
      navTile('account', 'gear', 'Account', 'name, password, sign out') +
      (isOwner() ? navTile('announce', 'megaphone', 'Announcements', 'post to everyone or one player') : '') +
      navTile('rules', 'book', 'How to play', 'the rules, in one screen') +
      '</div>' +

      sec('Practice') +
      '<button class="btn ghost" id="solo">' + A.icon('play') +
      'Solo — practice & the daily challenge</button>' +

      (onlineFriends.length
        ? sec('Online now') + '<div class="friend-strip">' +
          onlineFriends.slice(0, 10).map(function (f) {
            return '<span class="fs">' + A.av(f.avatar, f.name, 'md') +
              '<span class="nm">' + esc(f.name) + '</span></span>';
          }).join('') + '</div>'
        : '<p class="small muted center">Share your friend code to duel someone across the room ' +
          'or across the world.</p>'),
      'hub');

    wireInvite();
    wireInbox();
    var pwb = U.$('#setpw');
    if (pwb) pwb.onclick = function () { go('account', { focusPassword: true }); };
    U.$('#mkffa').onclick = function () { N.send({ t: 'room.create', mode: 'ffa' }); };
    U.$('#mkteam').onclick = function () { N.send({ t: 'room.create', mode: 'teams' }); };
    U.$('#join').onclick = function () { go('join'); };
    U.$('#solo').onclick = function () { T.app.go('solo'); };
    wire('[data-nav]', function (n) {
      var v = n.dataset.nav;
      if (v === 'rules') return T.app.rules('online');
      if (v === 'boards') N.send({ t: 'boards.get' });
      if (v === 'announce') N.send({ t: 'announce.get' });
      go(v);
    });
    wireProfileHeader();

    function navTile(view, icon, label, note, badge) {
      return '<button class="ntile" data-nav="' + view + '">' +
        '<span class="ic">' + A.icon(icon) + '</span>' +
        '<span class="lb">' + esc(label) + '</span>' +
        '<span class="nt">' + esc(note) + '</span>' +
        (badge ? '<span class="dot-badge">' + badge + '</span>' : '') + '</button>';
    }
  }

  /* ==================================================================== */
  /* ACCOUNT                                                              */
  /* ==================================================================== */
  function renderAccount() {
    var p = me();
    var hasPw = p.hasPassword !== false;
    page(bar('Account', '', 'Everything here is stored on the server') +
      profileHeader(true) +

      sec('Display name') +
      '<div class="card stack s">' +
      field({ id: 'nm', label: 'Username', maxlength: 16, value: p.name || '',
              autocapitalize: false, hint: 'This is what everyone sees, and what you sign in with.' }) +
      '<button class="btn" id="rename">Save name</button></div>' +

      sec('Password') +
      '<div class="card stack s">' +
      (hasPw
        ? field({ id: 'cur', label: 'Current password', type: 'password',
                  autocomplete: 'current-password', placeholder: '••••••••' })
        : '<p class="small muted">This account has no password yet. Set one and you can sign ' +
          'in from any device — without it, only this browser can reach the account.</p>') +
      field({ id: 'np', label: 'New password', type: 'password', autocomplete: 'new-password',
              placeholder: '••••••••', hint: 'At least ' + S.minPassword + ' characters.' }) +
      field({ id: 'np2', label: 'Repeat new password', type: 'password',
              autocomplete: 'new-password', placeholder: '••••••••' }) +
      '<button class="btn primary" id="savepw">' + A.icon('lock') +
      (hasPw ? 'Change password' : 'Set password') + '</button>' +
      '<p class="small muted">Changing it signs out every other device.</p></div>' +

      sec('Record') +
      '<div class="card tight statgrid">' +
      stat(p.wins || 0, 'wins') + stat(p.losses || 0, 'losses') +
      stat(p.duels || 0, 'duels') + stat(p.bestStreak || 0, 'best streak') +
      stat((p.week && p.week.wins) || 0, 'this week') +
      stat((p.season && p.season.wins) || 0, 'this season') +
      '</div>' +

      sec('Session') +
      '<div class="stack s">' +
      '<button class="btn ghost danger" id="signout">' + A.icon('exit') + 'Sign out</button>' +
      '<p class="small muted center">Signing out only clears this browser. Your wins, friends ' +
      'and unlocks stay on the account.</p></div>',
      'account');

    U.$('[data-back]').onclick = back;
    wireProfileHeader();
    U.$('#rename').onclick = function () {
      var v = (U.$('#nm').value || '').trim();
      if (v.length < 2) return toast('Usernames are 2–16 characters', 'bad');
      N.send({ t: 'rename', name: v });
    };
    U.$('#savepw').onclick = function () {
      var np = U.$('#np').value || '', np2 = U.$('#np2').value || '';
      var cur = hasPw ? (U.$('#cur').value || '') : '';
      if (np.length < S.minPassword) {
        return toast('Passwords need at least ' + S.minPassword + ' characters', 'bad');
      }
      if (np !== np2) return toast('Those passwords do not match', 'bad');
      N.send({ t: 'password.set', current: cur, next: np });
      U.$('#np').value = ''; U.$('#np2').value = '';
      if (hasPw) U.$('#cur').value = '';
    };
    U.$('#signout').onclick = function () {
      N.signOut();
      S.me = null; S.room = null; S.inbox = []; S.log = null; S.boards = null;
      S.friends = { list: [], requests: [], sent: [] };
      go('title');
    };
    if (S.ctx.focusPassword) setTimeout(function () { var n = U.$('#np'); if (n) n.focus(); }, 80);

    function stat(v, label) {
      return '<div class="st"><b>' + v + '</b><span>' + esc(label) + '</span></div>';
    }
  }

  /* ==================================================================== */
  /* ANNOUNCEMENTS — owner only                                           */
  /* ==================================================================== */
  function renderAnnounce() {
    if (!isOwner()) return back();
    var log = (S.log && S.log.log) || [];
    var dir = (S.log && S.log.players) || [];
    var scope = S.ctx.scope || 'all';
    var to = S.ctx.to || null;
    var q = (S.ctx.q || '').toLowerCase();
    var target = dir.filter(function (d) { return d.id === to; })[0] || null;

    var matches = q
      ? dir.filter(function (d) {
          return d.name.toLowerCase().indexOf(q) >= 0 || d.code.toLowerCase().indexOf(q) >= 0;
        }).slice(0, 8)
      : dir.slice(0, 8);

    page(bar('Announcements', '<span class="pill on">owner</span>',
      'Only this account can post') +

      '<div class="card stack s">' +
      '<div class="segmented" role="tablist">' +
      '<button data-scope="all" aria-selected="' + (scope === 'all') + '">' +
      A.icon('globe') + 'Everyone</button>' +
      '<button data-scope="direct" aria-selected="' + (scope === 'direct') + '">' +
      A.icon('user') + 'One player</button></div>' +

      (scope === 'direct'
        ? '<div class="stack s">' +
          (target
            ? '<div class="frow on"><span class="av-wrap">' + A.av(target.avatar, target.name, 'md') +
              '</span><span class="grow"><b>' + esc(target.name) + '</b>' +
              '<span class="small muted"> · ' + esc(target.code) + ' · ' +
              (target.online ? 'online' : 'offline') + '</span></span>' +
              '<button class="btn tiny ghost" id="cleartarget">Change</button></div>'
            : field({ id: 'q', label: 'Send to', placeholder: 'name or friend code',
                      value: S.ctx.q || '', autocapitalize: false }) +
              '<div class="picker">' + (matches.length
                ? matches.map(function (d) {
                    return '<button class="pick" data-pick="' + d.id + '">' +
                      A.av(d.avatar, d.name, 'sm') + '<span class="grow"><b>' + esc(d.name) + '</b>' +
                      '<span class="small muted"> · ' + esc(d.code) + '</span></span>' +
                      '<i class="pres' + (d.online ? ' on' : '') + '"></i></button>';
                  }).join('')
                : '<div class="small muted center pad">No account matches that.</div>') +
              '</div>') +
          '</div>'
        : '<p class="small muted">Everyone signed in sees this at the top of their hub, and ' +
          'anyone who signs in later still sees it until they dismiss it.</p>') +

      '<label class="field"><span class="lbl">Message</span>' +
      '<textarea id="txt" maxlength="280" rows="3" placeholder="Season two starts Monday…">' +
      esc(S.ctx.text || '') + '</textarea>' +
      '<span class="hint" id="count">280 left</span></label>' +
      '<button class="btn primary" id="send">' + A.icon('send') + 'Post announcement</button>' +
      '</div>' +

      sec('Posted', log.length ? '<span class="small muted">' + log.length + '</span>' : '') +
      (log.length
        ? '<div class="stack s">' + log.map(function (a) {
            return '<div class="annrow' + (a.scope === 'direct' ? ' direct' : '') + '">' +
              '<span class="grow"><span class="who">' +
              (a.scope === 'direct' ? 'to ' + esc(a.toName || '?') : 'everyone') + '</span>' +
              '<span class="msg">' + esc(a.text) + '</span></span>' +
              '<button class="btn tiny ghost danger" data-del="' + esc(a.id) + '" ' +
              'aria-label="Delete">' + A.icon('x') + '</button></div>';
          }).join('') + '</div>'
        : empty('Nothing posted yet', 'Whatever you write here reaches players in the app, ' +
                'not by email.')),
      'announce');

    U.$('[data-back]').onclick = back;
    wire('[data-scope]', function (n) {
      go('announce', { scope: n.dataset.scope, to: S.ctx.to, text: U.$('#txt').value, q: S.ctx.q });
    });
    wire('[data-pick]', function (n) {
      go('announce', { scope: 'direct', to: n.dataset.pick, text: U.$('#txt').value });
    });
    var ct = U.$('#cleartarget');
    if (ct) ct.onclick = function () {
      go('announce', { scope: 'direct', to: null, text: U.$('#txt').value });
    };
    var qi = U.$('#q');
    if (qi) qi.oninput = function () {
      S.ctx.q = qi.value;
      S.ctx.text = U.$('#txt').value;
      render();
      var again = U.$('#q');
      if (again) { again.value = S.ctx.q; again.focus(); }
    };
    var txt = U.$('#txt'), count = U.$('#count');
    if (txt) txt.oninput = function () {
      if (count) count.textContent = (280 - (txt.value || '').length) + ' left';
    };
    U.$('#send').onclick = function () {
      var text = (txt.value || '').trim();
      if (!text) return toast('Write something first', 'bad');
      if (scope === 'direct' && !to) return toast('Pick who it goes to', 'bad');
      N.send({ t: 'announce.send', scope: scope, to: to, text: text });
      go('announce', { scope: scope, to: to, text: '' });
    };
    wire('[data-del]', function (n) { N.send({ t: 'announce.delete', id: n.dataset.del }); });
  }

  /* ==================================================================== */
  /* JOIN BY CODE                                                         */
  /* ==================================================================== */
  function renderJoin() {
    page(bar('Join a room', '', 'Ask the host for their four-character code') +
      '<div class="card stack s glow">' +
      '<span class="lbl">Room code</span>' +
      '<input type="text" id="rc" maxlength="4" class="bigcode" autocomplete="off" ' +
      'autocapitalize="characters" placeholder="ABCD" aria-label="Room code">' +
      '<button class="btn primary big" id="go">' + A.icon('link') + 'Join room</button></div>' +
      '<p class="small muted center">A room code lasts as long as the room does. A shared link ' +
      '(<span class="mono">/#ABCD</span>) walks you straight in.</p>' +
      '<button class="btn ghost" id="friends">' + A.icon('users') + 'Or invite a friend instead</button>',
      'join');
    U.$('[data-back]').onclick = back;
    U.$('#friends').onclick = function () { go('friends'); };
    var i = U.$('#rc');
    i.oninput = function () { i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    i.onkeydown = function (e) { if (e.key === 'Enter') U.$('#go').click(); };
    setTimeout(function () { i.focus(); }, 60);
    U.$('#go').onclick = function () {
      if (i.value.length !== 4) return toast('Room codes are four characters', 'bad');
      N.send({ t: 'room.join', code: i.value });
    };
  }

  /* ==================================================================== */
  /* FRIENDS                                                              */
  /* ==================================================================== */
  function renderFriends() {
    var f = S.friends;
    var inLobby = S.room && S.room.phase === 'lobby';
    page(bar('Friends', '', inLobby ? 'Invite anyone online into your room' : 'Trade codes, duel anywhere') +
      '<div class="card code-card"><div class="tiny">Your friend code</div>' +
      '<div class="bigcode-out" id="copycode2">' + esc(me().code || '') + '</div>' +
      '<p class="small muted">Tap to copy. Anyone with this can add you from anywhere.</p></div>' +

      '<div class="card stack s">' +
      '<span class="lbl">Add someone by code</span>' +
      '<div class="row g8"><input type="text" id="fc" maxlength="6" autocomplete="off" ' +
      'autocapitalize="characters" placeholder="XXXXXX" class="grow" aria-label="Friend code">' +
      '<button class="btn primary" id="add">' + A.icon('plus') + 'Add</button></div></div>' +

      (f.requests.length
        ? sec('Requests') + '<div class="stack s">' + f.requests.map(function (r) {
            return '<div class="frow"><span class="av-wrap">' + A.av(r.avatar, r.name, 'md') + '</span>' +
              '<span class="grow"><b>' + esc(r.name) + '</b><span class="small muted"> · ' + r.wins + ' wins</span></span>' +
              '<button class="btn tiny primary" data-acc="' + r.id + '" aria-label="Accept">' + A.icon('check') + '</button>' +
              '<button class="btn tiny ghost" data-dec="' + r.id + '" aria-label="Decline">' + A.icon('x') + '</button></div>';
          }).join('') + '</div>'
        : '') +

      (f.sent.length
        ? sec('Sent') + '<div class="stack s">' + f.sent.map(function (r) {
            return '<div class="frow dim"><span class="av-wrap">' + A.av(r.avatar, r.name, 'md') + '</span>' +
              '<span class="grow"><b>' + esc(r.name) + '</b></span>' +
              '<span class="small muted">pending</span></div>';
          }).join('') + '</div>'
        : '') +

      sec('Your list', f.list.length ? '<span class="small muted">' + f.list.length + '</span>' : '') +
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
              '<button class="btn tiny ghost danger" data-rm="' + fr.id + '" aria-label="Remove">' +
              A.icon('x') + '</button>' +
              '</div>';
          }).join('') + '</div>'
        : empty('No friends yet', 'Trade friend codes and this list fills up — with live presence, ' +
                'so you can see who is around.')),
      'friends');

    U.$('[data-back]').onclick = back;
    U.$('#copycode2').onclick = function () {
      if (navigator.clipboard) navigator.clipboard.writeText(me().code || '');
      toast('Friend code copied');
    };
    var i = U.$('#fc');
    i.oninput = function () { i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    i.onkeydown = function (e) { if (e.key === 'Enter') U.$('#add').click(); };
    U.$('#add').onclick = function () {
      if (i.value.length !== 6) return toast('Friend codes are six characters', 'bad');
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
      '<button class="btn tiny" id="openfriends">' + A.icon('users') + 'Invite</button>',
      (r.mode === 'teams' ? 'Team match' : 'Free-for-all') + ' · best of ' + r.bestOf) +
      '<div class="code-hero" id="share">' +
      '<div class="tiny">room code — tap to copy the link</div>' +
      '<div class="bigcode-out">' + esc(r.code) + '</div>' +
      '<div class="small muted">' + r.puzzles + ' puzzles a round · a wrong tap costs +3s</div></div>' +
      body +
      (host
        ? '<button class="btn" id="mode">' +
          (r.mode === 'teams' ? 'Switch to free-for-all' : 'Switch to teams') + '</button>'
        : '') +
      (onlineFriends.length
        ? sec('Invite a friend') + '<div class="friend-strip">' +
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
          esc(gameName(face.game)) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="flip-out" id="out">' +
      '<div class="poster">' + A.poster(f.gameId) + '</div>' +
      '<h2>' + esc(g ? g.name : f.gameId) + '</h2>' +
      '<p class="small muted">' + esc(g ? g.blurb : '') + '</p></div>' +
      '</div>', 'flip');
    U.tint(U.$('.page'), f.gameId);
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
          '<span class="grow"><b>' + esc(gameName(id)) + '</b>' +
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
    var runId = r.seeds[0];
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
      onProgress: function (idx) { N.send({ t: 'progress', runId: runId, idx: idx }); },
      onDone: function (res) { N.send({ t: 'done', runId: runId, misses: res.misses }); }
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
        ? sec('Unlocked') + '<div class="shelf">' + gains.map(function (g) {
            var it = g.item;
            var nm = it.name || gameName(it.id);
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
  /* LEADERBOARD                                                          */
  /* ==================================================================== */
  function renderBoards() {
    var b = S.boards;
    if (!b) {
      page(bar('Leaderboard') + '<div class="card center muted">Loading…</div>', 'boards');
      U.$('[data-back]').onclick = back;
      return;
    }
    var tab = S.ctx.tab || 'alltime';
    var board = b[tab] || { rows: [], you: null, ranked: 0 };
    var rows = board.rows || [];
    var you = board.you;
    var blurb = {
      alltime: 'Every duel win you have ever taken.',
      weekly: 'Resets every Monday · ' + b.weekKey + '.',
      season: 'Wins inside season ' + b.seasonKey + ' — ' + b.daysLeft + ' days left.',
      streak: 'Longest run of wins without a loss.'
    }[tab];

    page(bar('Leaderboard', '', (b.players || 0) + ' players · ' + (b.online || 0) + ' online') +
      '<div class="tabs">' + [['alltime', 'All-time'], ['weekly', 'This week'],
        ['season', 'Season'], ['streak', 'Streak']].map(function (t) {
        return '<button data-tab="' + t[0] + '" aria-selected="' + (tab === t[0]) + '">' + t[1] + '</button>';
      }).join('') + '</div>' +

      /* your standing is the point of a leaderboard when you are not on it */
      (you
        ? '<div class="youcard' + (you.rank ? '' : ' unranked') + '">' +
          '<span class="rk">' + (you.rank ? '#' + you.rank : '—') + '</span>' +
          A.av(you.avatar, you.name, 'md') +
          '<span class="grow"><b>Your position</b>' +
          '<span class="small muted">' +
          (you.rank
            ? 'of ' + you.ranked + ' ranked player' + (you.ranked === 1 ? '' : 's') +
              (you.inTop ? ' · you are on the board below' : '')
            : 'unranked — win a duel and you are on it') +
          '</span></span>' +
          '<span class="val">' + you.value + '</span></div>'
        : '') +

      '<p class="small muted center">' + blurb + '</p>' +

      (rows.length
        ? '<div class="lb">' + rows.map(function (row) {
            var it = catalogItem(row.title);
            return '<div class="rowi' + (row.id === me().id ? ' me' : '') +
              (row.rank <= 3 ? ' medal m' + row.rank : '') + '">' +
              '<span class="rk">' + row.rank + '</span>' +
              A.av(row.avatar, row.name, 'sm') +
              '<span class="grow"><b>' + esc(row.name) + '</b>' +
              (it ? '<span class="small muted"> · ' + it.icon + ' ' + esc(it.name) + '</span>' : '') + '</span>' +
              '<span class="val">' + row.value + '</span></div>';
          }).join('') + '</div>' +
          (board.ranked > rows.length
            ? '<p class="small muted center">Showing the top ' + rows.length + ' of ' +
              board.ranked + '.</p>'
            : '')
        : empty('Nobody on this board yet', 'The first duel win puts someone here. It could be yours.')),
      'boards');
    U.$('[data-back]').onclick = back;
    wire('[data-tab]', function (n) { go('boards', { tab: n.dataset.tab }); });
  }

  /* ==================================================================== */
  /* COLLECTION                                                           */
  /* ==================================================================== */
  function renderCollection() {
    var p = me(), owned = {};
    (p.unlocked || []).forEach(function (id) { owned[id] = true; });
    var season = (S.boards && S.boards.seasonKey) || '—';
    var daysLeft = (S.boards && S.boards.daysLeft) || 0;
    var totalGames = CATALOG.filter(function (it) { return it.kind === 'game'; }).length;
    var haveGames = (p.games || []).length;

    function group(kind, title, note) {
      var items = CATALOG.filter(function (it) { return it.kind === kind; });
      if (!items.length) return '';
      return sec(title, note ? '<span class="small muted">' + note + '</span>' : '') +
        '<div class="shelf">' + items.map(function (it) {
        var have = !!owned[it.id];
        var nm = it.name || gameName(it.id);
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

    page(bar('Collection', '', 'Wins are never spent — every unlock is a threshold') +
      '<div class="card center hero-stat"><div class="n">' + (p.wins || 0) + '</div>' +
      '<div class="tiny">lifetime wins</div>' +
      '<div class="small muted">' + (p.duels || 0) + ' duels · ' + (p.losses || 0) + ' losses · best streak ' +
      (p.bestStreak || 0) + ((p.forfeits) ? ' · ' + p.forfeits + ' forfeits' : '') + '</div></div>' +
      (nx ? '<div class="card tight"><div class="row between small"><span class="muted">Next: ' +
        esc(nx.name || gameName(nx.id)) + '</span>' +
        '<span class="mono">' + p.wins + '/' + nx.wins + '</span></div>' +
        '<div class="bar"><i style="width:' + Math.min(100, Math.round(p.wins / nx.wins * 100)) + '%"></i></div></div>' : '') +
      group('game', 'Games', haveGames + ' of ' + totalGames) +
      group('title', 'Titles') + group('theme', 'Themes') +
      sec('Limited', 'season ' + esc(season) + ' closes in ' + daysLeft + ' days') +
      '<div class="stack s">' + live + '</div>' +
      (earned ? sec('Earned badges') + '<div class="shelf">' + earned + '</div>' : '') +
      '<p class="small muted center">Season badges need those wins inside the window. ' +
      'When it closes, the ones you missed are gone for good.</p>', 'collection');
    U.$('[data-back]').onclick = back;
    wire('[data-eq]', function (n) { N.send({ t: 'equip', id: n.dataset.eq }); });
  }

  /* ==================================================================== */
  /* ROUTER                                                               */
  /* ==================================================================== */
  function render() {
    if (!S.me) {
      applyTheme();
      if (S.view === 'login') return renderAuth('login');
      if (S.view === 'register') return renderAuth('register');
      return renderTitle();
    }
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
    if (S.view === 'account') return renderAccount();
    if (S.view === 'announce') return renderAnnounce();
    return renderHub();
  }

  function applyTheme() {
    document.body.dataset.theme = (S.me && S.me.theme) || 'core';
  }

  /* ---------------------------------------------------------------- wiring */
  N.on('welcome', function (m) {
    authDone = null;                      // the screen it belonged to is gone
    S.me = m.me;
    CATALOG = m.catalog || [];
    if (m.minPassword) S.minPassword = m.minPassword;
    if (S.view === 'title' || S.view === 'login' || S.view === 'register') S.view = 'hub';
    render();
    var hash = (location.hash || '').replace('#', '').toUpperCase();
    if (hash.length === 4) { N.send({ t: 'room.join', code: hash }); location.hash = ''; }
  });
  N.on('profile', function (m) { S.me = m.me; if (!inMatch()) render(); });
  N.on('friends', function (m) {
    S.friends = m.friends;
    if (!inMatch() && (S.view === 'friends' || S.view === 'hub' || (S.room && S.room.phase === 'lobby'))) render();
  });
  N.on('boards', function (m) {
    S.boards = m.boards;
    if (!S.room && (S.view === 'boards' || S.view === 'hub')) render();
  });
  N.on('announcements', function (m) {
    S.inbox = m.inbox || [];
    if (!inMatch() && S.view === 'hub') render();
  });
  N.on('announce.log', function (m) {
    S.log = { log: m.log || [], players: m.players || [] };
    if (S.view === 'announce') render();
  });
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
  function onAuthScreen() { return S.view === 'login' || S.view === 'register'; }

  N.on('error', function (m) {
    if (authDone) authDone();
    toast(m.message, 'bad');
    /* A refused resume means the session is gone, so the front door is the
       right place to land -- unless the door is already open. Someone typing
       into the sign-in form is not lost, and bouncing them to the title screen
       throws their half-filled form away. */
    if (!S.me && !onAuthScreen() && /sign in|session/i.test(m.message || '')) go('title');
  });
  N.on('status', function (st) {
    if (st === 'anon') { S.me = null; S.room = null; }
    var pill = document.querySelector('.pill.net');
    if (pill) { pill.className = 'pill net ' + st; }
    if (onAuthScreen()) return;              // never redraw a form mid-typing
    if (st === 'anon' && T.app && T.app.section() === 'online') render();
  });

  T.online = {
    mount: function () { render(); if (N.hasToken()) N.connect(); },
    state: S,
    go: go
  };
})(window.Thinkoff || (window.Thinkoff = {}));
