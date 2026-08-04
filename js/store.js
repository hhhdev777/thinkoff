/* Local storage — solo only.

   Design point #3: solo is a separate lane. It is practice and a daily
   challenge, it keeps its own records, and it can never touch duel wins,
   leaderboards or unlocks. Making that structural is the point: duel results
   live on the server and are only ever written by finishing a match, so there
   is nothing here for anyone to farm. */
(function (T) {
  'use strict';

  var KEY = 'thinkoff.solo.v2';
  var state = load();

  function blank() {
    return { plays: 0, best: {}, daily: { last: null, streak: 0, best: 0, log: {} }, name: '' };
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      var s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return blank();
      s.best = s.best || {};
      s.daily = s.daily || blank().daily;
      s.daily.log = s.daily.log || {};
      return s;
    } catch (e) { return blank(); }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }

  function dayKey(d) {
    d = d ? new Date(d) : new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
      '-' + String(d.getDate()).padStart(2, '0');
  }

  function recordPractice(gameId, ms, misses) {
    state.plays++;
    var prev = state.best[gameId] || null;
    var isBest = !prev || ms < prev;
    if (isBest) state.best[gameId] = ms;
    save();
    return { best: isBest, prev: prev, misses: misses };
  }

  function recordDaily(ms, misses) {
    var d = dayKey(), day = state.daily;
    if (day.log[d]) return { already: true, entry: day.log[d], streak: day.streak, best: day.best };
    var yest = dayKey(new Date(Date.now() - 86400000));
    day.streak = (day.last === yest) ? day.streak + 1 : 1;
    day.last = d;
    if (day.streak > day.best) day.best = day.streak;
    day.log[d] = { ms: ms, misses: misses };
    save();
    return { already: false, entry: day.log[d], streak: day.streak, best: day.best };
  }

  function dailyDone() { return state.daily.log[dayKey()] || null; }
  function best(gameId) { return state.best[gameId] || null; }
  function reset() { state = blank(); save(); }

  T.store = {
    dayKey: dayKey,
    recordPractice: recordPractice,
    recordDaily: recordDaily,
    dailyDone: dailyDone,
    best: best,
    reset: reset,
    all: function () { return state; }
  };
})(window.Thinkoff || (window.Thinkoff = {}));
