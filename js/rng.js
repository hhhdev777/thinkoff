/* Seeded generation (design point #4).
   Every puzzle is a pure function of a seed string, so both players in a duel
   get a byte-identical board and "fastest correct solve" is a fair comparison. */
(function (T) {
  'use strict';

  function hash(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* rngFrom('duel-71a|g1|p3') -> deterministic generator */
  function rngFrom(seed) {
    var next = mulberry32(hash(String(seed))());
    var r = {
      next: next,
      /* inclusive on both ends */
      int: function (lo, hi) { return lo + Math.floor(next() * (hi - lo + 1)); },
      chance: function (p) { return next() < p; },
      pick: function (arr) { return arr[Math.floor(next() * arr.length)]; },
      shuffle: function (arr) {
        var a = arr.slice();
        for (var i = a.length - 1; i > 0; i--) {
          var j = Math.floor(next() * (i + 1));
          var t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
      },
      sample: function (arr, n) { return r.shuffle(arr).slice(0, n); }
    };
    return r;
  }

  T.rng = { rngFrom: rngFrom, hash: hash };
})(window.Thinkoff || (window.Thinkoff = {}));
