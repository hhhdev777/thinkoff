/* The wire.

   One WebSocket to the Thinkoff server, an event bus on top, and a reconnect
   loop that re-sends `hello` with the stored session token so a refresh
   mid-match walks straight back into the same seat (the server holds it open
   for 25s).

   The token is a *convenience*, not the account. The account is a username and
   password held on the server, so clearing this browser, switching device or
   reinstalling costs nothing but a sign-in. */
(function (T) {
  'use strict';

  /* Identity slots.

     A session is remembered by a token in localStorage, and localStorage is
     shared by every tab on an origin -- so two tabs are the same player, which
     makes testing a duel on one machine impossible. `?p=<slot>` picks a
     different storage key, so localhost:8080/?p=2 is a second, independent
     player in the same browser. No slot means the default session. */
  var SLOT = (function () {
    var m = /[?&]p=([\w-]{1,12})/.exec(location.search || '');
    return m ? m[1] : '';
  })();
  var TOKEN_KEY = 'thinkoff.token' + (SLOT ? '.' + SLOT : '');
  var NAME_KEY = 'thinkoff.lastname' + (SLOT ? '.' + SLOT : '');
  var listeners = {};
  var ws = null;
  var status = 'offline';          // offline | connecting | online | anon | nofile
  var queue = [];
  var attempts = 0;
  var retryTimer = 0;
  var pending = null;              // a register/login waiting for the socket
  var pendingSends = 0;            // how many times it has gone out unanswered
  var PENDING_TRIES = 2;           // one send, one replay, then stop
  var resuming = false;            // this socket opened with a stored token
  var authed = false;              // a welcome has arrived on this socket

  function url() {
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (location.protocol === 'file:') return null;      // opened without the server
    return proto + '//' + location.host + '/ws';
  }

  function on(type, fn) {
    (listeners[type] || (listeners[type] = [])).push(fn);
    return function () { off(type, fn); };
  }
  function off(type, fn) {
    var l = listeners[type];
    if (!l) return;
    var i = l.indexOf(fn);
    if (i >= 0) l.splice(i, 1);
  }
  function emit(type, data) {
    (listeners[type] || []).slice().forEach(function (fn) {
      try { fn(data); } catch (e) { console.error(e); }
    });
    (listeners['*'] || []).slice().forEach(function (fn) { fn(type, data); });
  }

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function token() { return ls(TOKEN_KEY); }
  function setToken(t) { lsSet(TOKEN_KEY, t); }
  function clearToken() { lsDel(TOKEN_KEY); }

  function setStatus(s) {
    if (status === s) return;
    status = s;
    emit('status', s);
  }

  function connect() {
    var u = url();
    if (!u) { setStatus('nofile'); return; }
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) {
      if (ws.readyState === 1) greet();
      return;
    }
    setStatus('connecting');
    try { ws = new WebSocket(u); } catch (e) { retry(); return; }

    ws.onopen = function () {
      attempts = 0;
      greet();
      /* the queue is NOT flushed here. Everything in it needs a session, and a
         socket that has only just opened does not have one yet -- flushing on
         `open` fires those messages ahead of the sign-in and the server
         answers every one of them with "Sign in first". */
    };
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.t === 'welcome') {
        if (msg.me && msg.me.token) setToken(msg.me.token);
        if (msg.me && msg.me.name) lsSet(NAME_KEY, msg.me.name);
        pending = null;
        pendingSends = 0;
        resuming = false;
        authed = true;
        setStatus('online');
        while (queue.length && ws && ws.readyState === 1) ws.send(queue.shift());
      }
      if (msg.t === 'token' && msg.token) setToken(msg.token);   // password change
      if (msg.t === 'error' && !authed) {
        /* A refused sign-in must not be retried on a loop. A refused *resume*
           also has to drop the token: it will never work again, and keeping it
           means reconnecting forever against an account that is gone. */
        if (resuming) { clearToken(); resuming = false; }
        pending = null;
        pendingSends = 0;
        queue.length = 0;
        setStatus('anon');
      }
      emit(msg.t, msg);
    };
    ws.onclose = function () { ws = null; authed = false; setStatus('offline'); retry(); };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }

  function greet() {
    resuming = false;
    if (pending) {
      /* A socket that dies before the server answers gets the credentials sent
         again -- once. Beyond that the reconnect loop is spending the account's
         sign-in throttle on a network fault, and the server locks the door for
         a minute on someone who only ever pressed the button twice. */
      if (pendingSends >= PENDING_TRIES) {
        pending = null;
        pendingSends = 0;
        setStatus('anon');
        emit('error', { t: 'error', message: 'Lost the connection before the server answered — try again' });
        return;
      }
      pendingSends++;
      rawSend(pending);
      return;
    }
    var t = token();
    if (!t) { setStatus('anon'); return; }
    resuming = true;
    rawSend({ t: 'hello', token: t });
  }

  function retry() {
    if (retryTimer) return;
    if (!token() && !pending) return;              // nothing to sign in as
    attempts++;
    var wait = Math.min(8000, 400 * Math.pow(1.7, Math.min(attempts, 7)));
    retryTimer = setTimeout(function () { retryTimer = 0; connect(); }, wait);
  }

  function rawSend(obj) {
    var raw = JSON.stringify(obj);
    if (ws && ws.readyState === 1) ws.send(raw);
    else { queue.push(raw); if (queue.length > 40) queue.shift(); connect(); }
  }
  function send(obj) { rawSend(obj); }

  /* register / login are the only two ways into an account. The credentials
     sit in `pending` and connect() sends them -- straight away if the socket
     is already up, on `open` if it is not. Sending here as well would submit
     the form twice and the second one comes back "Already signed in". */
  function register(name, password) {
    pending = { t: 'register', name: name, password: password };
    pendingSends = 0;
    connect();
  }
  function login(name, password) {
    pending = { t: 'login', name: name, password: password };
    pendingSends = 0;
    connect();
  }

  function signOut() {
    clearToken();
    pending = null;
    pendingSends = 0;
    resuming = false;
    authed = false;
    queue.length = 0;
    if (ws) { try { ws.close(); } catch (e) {} }
    ws = null;
    setStatus('anon');
  }

  /* Keepalive: a silent ping keeps proxies from culling an idle duel lobby.
     It only runs once there is a session to keep alive -- pinging an open but
     signed-out socket earns a "Sign in first" every 25 seconds, which is a
     rude thing to throw at someone halfway through typing their password. */
  setInterval(function () {
    if (authed && ws && ws.readyState === 1) send({ t: 'ping' });
  }, 25000);

  window.addEventListener('online', function () { attempts = 0; connect(); });

  T.net = {
    connect: connect, send: send, on: on, off: off, signOut: signOut,
    register: register, login: login,
    hasToken: function () { return !!token(); },
    lastName: function () { return ls(NAME_KEY) || ''; },
    status: function () { return status; },
    available: function () { return !!url(); },
    slot: function () { return SLOT; },
    /* links must carry the identity slot with them, or a shared room link
       would drop the second tab back onto the first tab's account */
    link: function (hash) {
      return location.origin + location.pathname + (location.search || '') +
        (hash ? '#' + hash : '');
    }
  };
})(window.Thinkoff || (window.Thinkoff = {}));
