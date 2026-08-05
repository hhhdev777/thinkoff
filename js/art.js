/* Pictures.
   Everything here is inline SVG built from a seed -- no image files, no network
   requests, and it scales to any size without going soft. Three things live in
   this module: per-game colour identities + poster art, seeded player avatars,
   and the two set-pieces (the coin, the confetti burst). */
(function (T) {
  'use strict';

  /* ---------------------------------------------------------------- colour */
  /* Each game owns a two-stop identity. It tints its card, its poster, the
     board while you play it and the round-result banner, so a duel reads as a
     colour sequence rather than six grey screens. */
  var IDENT = {
    'odd-tile':     { a: '#ff5f6d', b: '#ffc371', label: 'Perception' },
    'sum-pair':     { a: '#3a7bd5', b: '#00d2ff', label: 'Arithmetic' },
    'order-up':     { a: '#11998e', b: '#7ee787', label: 'Sequencing' },
    'next-glyph':   { a: '#8e2de2', b: '#e94ffb', label: 'Pattern' },
    'mirror-match': { a: '#f7971e', b: '#ffd200', label: 'Spatial' },
    'truth-grid':   { a: '#ee0979', b: '#ff6a00', label: 'Deduction' },
    'twin-tiles':   { a: '#6a5cff', b: '#a78bfa', label: 'Scanning' },
    'ink-test':     { a: '#ff4ecd', b: '#ffd166', label: 'Interference' },
    'series':       { a: '#0ba360', b: '#a8e063', label: 'Reasoning' },
    'arrow-hop':    { a: '#2193b0', b: '#6dd5ed', label: 'Tracking' },
    'spin-match':   { a: '#cc2b5e', b: '#f0a3bd', label: 'Rotation' },
    'scales':       { a: '#8360c3', b: '#2ebf91', label: 'Inference' }
  };
  var FALLBACK = { a: '#5b8cff', b: '#37e2c0', label: 'Logic' };

  function ident(id) { return IDENT[id] || FALLBACK; }

  function svg(inner, extra) {
    return '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" ' +
      'preserveAspectRatio="xMidYMid meet" aria-hidden="true"' + (extra || '') + '>' + inner + '</svg>';
  }
  function grad(id, c) {
    return '<linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="' + c.a + '"/><stop offset="1" stop-color="' + c.b + '"/></linearGradient>';
  }

  /* ---------------------------------------------------------------- posters */
  /* One illustration per game: what the puzzle *looks* like, drawn small. */
  var POSTER = {
    'odd-tile': function (u) {
      var out = '', i, x, y;
      for (i = 0; i < 16; i++) {
        x = 14 + (i % 4) * 24; y = 14 + Math.floor(i / 4) * 24;
        out += '<rect x="' + x + '" y="' + y + '" width="20" height="20" rx="5" fill="url(#' + u + ')" ' +
          'opacity="' + (i === 9 ? '1' : '.42') + '"/>';
      }
      out += '<rect x="' + (14 + 24) + '" y="' + (14 + 48) + '" width="20" height="20" rx="5" ' +
        'fill="none" stroke="#fff" stroke-width="2.4" opacity=".9"/>';
      return out;
    },
    'sum-pair': function (u) {
      return '<rect x="12" y="26" width="38" height="38" rx="10" fill="url(#' + u + ')" opacity=".9"/>' +
        '<rect x="70" y="26" width="38" height="38" rx="10" fill="url(#' + u + ')" opacity=".9"/>' +
        '<text x="31" y="52" font-size="22" font-weight="800" fill="#fff" text-anchor="middle">7</text>' +
        '<text x="89" y="52" font-size="22" font-weight="800" fill="#fff" text-anchor="middle">5</text>' +
        '<path d="M60 34v22M49 45h22" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".85"/>' +
        '<rect x="34" y="78" width="52" height="26" rx="8" fill="#fff" opacity=".16"/>' +
        '<text x="60" y="97" font-size="17" font-weight="800" fill="#fff" text-anchor="middle">= 12</text>';
    },
    'order-up': function (u) {
      var out = '', h, i;
      for (i = 0; i < 5; i++) {
        h = 16 + i * 17;
        out += '<rect x="' + (12 + i * 20) + '" y="' + (100 - h) + '" width="15" height="' + h +
          '" rx="5" fill="url(#' + u + ')" opacity="' + (0.5 + i * 0.12) + '"/>';
      }
      out += '<path d="M14 30 L100 16" stroke="#fff" stroke-width="2.6" stroke-linecap="round" ' +
        'stroke-dasharray="5 6" opacity=".75"/>' +
        '<path d="M96 10 l10 6 -10 6z" fill="#fff" opacity=".85"/>';
      return out;
    },
    'next-glyph': function (u) {
      function kite(cx, cy, rot, op) {
        return '<polygon points="0,-18 14,20 0,10 -14,20" fill="url(#' + u + ')" opacity="' + op +
          '" transform="translate(' + cx + ' ' + cy + ') rotate(' + rot + ')"/>';
      }
      return kite(26, 38, 0, .95) + kite(66, 38, 90, .8) + kite(26, 84, 180, .6) +
        '<rect x="46" y="64" width="42" height="42" rx="12" fill="#fff" opacity=".12"/>' +
        '<text x="67" y="95" font-size="30" font-weight="800" fill="#fff" text-anchor="middle" opacity=".8">?</text>';
    },
    'mirror-match': function (u) {
      var cells = [0, 1, 4, 5, 6, 10], out = '', i, x, y;
      for (i = 0; i < 9; i++) {
        x = 10 + (i % 3) * 15; y = 30 + Math.floor(i / 3) * 15;
        out += '<rect x="' + x + '" y="' + y + '" width="12" height="12" rx="3" ' +
          'fill="' + (cells.indexOf(i) >= 0 ? 'url(#' + u + ')' : '#ffffff') + '" ' +
          'opacity="' + (cells.indexOf(i) >= 0 ? '1' : '.14') + '"/>';
      }
      for (i = 0; i < 9; i++) {
        x = 110 - 15 - (i % 3) * 15; y = 30 + Math.floor(i / 3) * 15;
        out += '<rect x="' + x + '" y="' + y + '" width="12" height="12" rx="3" ' +
          'fill="' + (cells.indexOf(i) >= 0 ? 'url(#' + u + ')' : '#ffffff') + '" ' +
          'opacity="' + (cells.indexOf(i) >= 0 ? '.55' : '.1') + '"/>';
      }
      out += '<path d="M60 16 V104" stroke="#fff" stroke-width="2.2" stroke-dasharray="4 5" opacity=".85"/>';
      return out;
    },
    'truth-grid': function (u) {
      function bubble(x, y, w, op, crack) {
        return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="20" rx="10" ' +
          'fill="url(#' + u + ')" opacity="' + op + '"/>' +
          (crack ? '<path d="M' + (x + w - 14) + ' ' + (y + 4) + ' l-5 6 l6 4 l-4 6" stroke="#fff" ' +
            'stroke-width="2.4" fill="none" stroke-linecap="round"/>' : '');
      }
      return bubble(14, 18, 76, .9, false) +
        bubble(30, 50, 76, .95, true) +
        bubble(14, 82, 62, .55, false) +
        '<circle cx="100" cy="60" r="9" fill="#fff" opacity=".9"/>' +
        '<text x="100" y="65" font-size="13" font-weight="900" fill="#111" text-anchor="middle">!</text>';
    },
    'twin-tiles': function (u) {
      function chip(x, y, on, op) {
        var out = '<rect x="' + x + '" y="' + y + '" width="26" height="26" rx="7" ' +
          'fill="url(#' + u + ')" opacity="' + op + '"/>', i, cx, cy;
        for (i = 0; i < 4; i++) {
          if (!(on & (1 << i))) continue;
          cx = x + 5 + (i % 2) * 11; cy = y + 5 + Math.floor(i / 2) * 11;
          out += '<rect x="' + cx + '" y="' + cy + '" width="8" height="8" rx="2" fill="#fff" opacity=".92"/>';
        }
        return out;
      }
      return chip(14, 14, 0x9, .45) + chip(48, 14, 0x6, .45) + chip(82, 14, 0xB, 1) +
        chip(14, 48, 0x5, .45) + chip(48, 48, 0xC, .45) + chip(82, 48, 0x3, .45) +
        chip(14, 82, 0xB, 1) + chip(48, 82, 0xE, .45) + chip(82, 82, 0x7, .45) +
        '<path d="M27 27 L95 95" stroke="#fff" stroke-width="2.4" stroke-dasharray="4 6" opacity=".8"/>';
    },
    'ink-test': function (u) {
      return '<rect x="12" y="24" width="96" height="34" rx="10" fill="#fff" opacity=".1"/>' +
        '<text x="60" y="50" font-size="25" font-weight="900" fill="#4d8cff" text-anchor="middle">RED</text>' +
        '<circle cx="34" cy="88" r="15" fill="#ff4d4d"/>' +
        '<circle cx="70" cy="88" r="15" fill="#4d8cff" opacity=".55"/>' +
        '<circle cx="102" cy="88" r="12" fill="#3ddc7f" opacity=".4"/>' +
        '<circle cx="34" cy="88" r="20" fill="none" stroke="#fff" stroke-width="2.6"/>';
    },
    'series': function (u) {
      var vals = [2, 5, 8, 11], out = '', i;
      for (i = 0; i < 4; i++) {
        out += '<rect x="' + (8 + i * 27) + '" y="30" width="22" height="26" rx="6" ' +
          'fill="url(#' + u + ')" opacity="' + (0.45 + i * 0.15) + '"/>' +
          '<text x="' + (19 + i * 27) + '" y="49" font-size="14" font-weight="800" ' +
          'fill="#fff" text-anchor="middle">' + vals[i] + '</text>';
      }
      out += '<rect x="38" y="70" width="44" height="34" rx="10" fill="#fff" opacity=".14"/>' +
        '<text x="60" y="97" font-size="26" font-weight="900" fill="#fff" text-anchor="middle" opacity=".85">?</text>';
      return out;
    },
    'arrow-hop': function (u) {
      function arr(cx, cy, rot, op) {
        return '<g transform="translate(' + cx + ' ' + cy + ') rotate(' + rot + ')" fill="none" ' +
          'stroke="url(#' + u + ')" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" ' +
          'opacity="' + op + '"><path d="M0 11 L0 -11"/><path d="M-8 -3 L0 -12 L8 -3"/></g>';
      }
      return arr(28, 28, 90, 1) + arr(60, 28, 90, 1) + arr(92, 28, 180, 1) +
        arr(28, 60, 0, .35) + arr(60, 60, 270, .35) + arr(92, 60, 180, 1) +
        arr(28, 92, 90, .35) + arr(60, 92, 0, .35) + arr(92, 92, 270, .35) +
        '<circle cx="28" cy="28" r="17" fill="none" stroke="#fff" stroke-width="2.8"/>' +
        '<rect x="76" y="76" width="32" height="32" rx="9" fill="#fff" opacity=".22"/>';
    },
    'spin-match': function (u) {
      function shape(tx, ty, rot, op, sc) {
        return '<g transform="translate(' + tx + ' ' + ty + ') rotate(' + rot + ') scale(' + sc + ')" ' +
          'fill="url(#' + u + ')" opacity="' + op + '">' +
          '<rect x="-18" y="-18" width="12" height="12" rx="3"/>' +
          '<rect x="-4" y="-18" width="12" height="12" rx="3"/>' +
          '<rect x="-18" y="-4" width="12" height="12" rx="3"/>' +
          '<rect x="-18" y="10" width="12" height="12" rx="3"/></g>';
      }
      return shape(36, 40, 0, 1, 1) + shape(86, 40, 90, .95, 1) +
        shape(36, 90, 180, .5, .8) + shape(86, 90, 270, .5, .8) +
        '<path d="M58 40 a14 14 0 0 1 12 0" stroke="#fff" stroke-width="2.6" fill="none" opacity=".85"/>' +
        '<path d="M66 34 l6 5 -7 4z" fill="#fff" opacity=".85"/>';
    },
    'scales': function (u) {
      return '<path d="M60 16 L60 96 M28 96 L92 96" stroke="url(#' + u + ')" stroke-width="7" ' +
        'stroke-linecap="round"/>' +
        '<path d="M22 34 L98 34" stroke="url(#' + u + ')" stroke-width="6" stroke-linecap="round"/>' +
        '<path d="M22 34 L14 52 L30 52 Z" fill="#ff9f43"/>' +
        '<path d="M98 34 L90 52 L106 52 Z" fill="#54a0ff"/>' +
        '<circle cx="60" cy="16" r="7" fill="#fff" opacity=".9"/>' +
        '<circle cx="22" cy="34" r="4.5" fill="#fff" opacity=".8"/>' +
        '<circle cx="98" cy="34" r="4.5" fill="#fff" opacity=".8"/>';
    }
  };

  /* Gradient ids are derived, not counted: the same game (or the same avatar
     seed) renders byte-identical markup everywhere it appears, and repeated
     <defs> with matching ids are harmless because they define the same thing. */
  function poster(gameId) {
    var c = ident(gameId), u = 'gp-' + gameId;
    var draw = POSTER[gameId] || POSTER['odd-tile'];
    return svg('<defs>' + grad(u, c) + '</defs>' +
      '<rect width="120" height="120" rx="26" fill="' + c.a + '" opacity=".14"/>' + draw(u));
  }

  /* --------------------------------------------------------------- avatars */
  /* Deterministic from an integer, so the same player wears the same face on
     every device without the server shipping an image. */
  function hash32(n) {
    n = (n | 0) ^ 0x9e3779b9;
    n = Math.imul(n ^ (n >>> 16), 2246822507);
    n = Math.imul(n ^ (n >>> 13), 3266489909);
    return (n ^ (n >>> 16)) >>> 0;
  }
  function avatarColors(seed) {
    var h = hash32(seed);
    var hue = h % 360;
    return {
      a: 'hsl(' + hue + ' 82% 58%)',
      b: 'hsl(' + ((hue + 42 + (h >> 9) % 60) % 360) + ' 84% 48%)',
      hue: hue
    };
  }
  /* A 5x5 identicon mirrored down the middle -- symmetric shapes read as faces. */
  function avatar(seed, name) {
    seed = (seed | 0) || 0;
    var c = avatarColors(seed), u = 'av-' + seed, h = hash32(seed + 7);
    var cells = '', x, y, bit, i = 0;
    for (x = 0; x < 3; x++) {
      for (y = 0; y < 5; y++) {
        bit = (hash32(seed * 31 + x * 7 + y) >>> 3) & 1;
        if (!bit) continue;
        cells += '<rect x="' + (10 + x * 20) + '" y="' + (10 + y * 20) + '" width="20" height="20" fill="#fff" opacity=".9"/>';
        if (x < 2) cells += '<rect x="' + (10 + (4 - x) * 20) + '" y="' + (10 + y * 20) +
          '" width="20" height="20" fill="#fff" opacity=".9"/>';
        i++;
      }
    }
    var initial = (name || '').trim().charAt(0).toUpperCase();
    return svg('<defs>' + grad(u, c) + '</defs>' +
      '<rect width="120" height="120" rx="30" fill="url(#' + u + ')"/>' +
      '<g opacity="' + (h % 2 ? '.34' : '.26') + '">' + cells + '</g>' +
      (initial ? '<text x="60" y="76" font-size="46" font-weight="900" fill="#fff" ' +
        'text-anchor="middle" opacity=".95" style="paint-order:stroke" stroke="rgba(0,0,0,.25)" ' +
        'stroke-width="3">' + esc(initial) + '</text>' : ''),
      ' class="av-svg"');
  }
  function avatarNode(seed, name, cls) {
    return '<span class="av ' + (cls || '') + '">' + avatar(seed, name) + '</span>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /* ------------------------------------------------------------------ coin */
  /* Two players, two faces, one toss. The server decides the outcome; this only
     animates it, and the number of spins comes down the wire so both screens
     land on the same side at the same moment. */
  function coin(flip) {
    var a = flip.faces[0], b = flip.faces[1];
    var spins = flip.spins || 5;
    var end = spins * 360 + (flip.winner === 0 ? 0 : 180);
    return '<div class="coin-stage">' +
      '<div class="coin" style="--end:' + end + 'deg">' +
      '<div class="face heads">' + avatar(a.avatar, a.name) + '</div>' +
      '<div class="face tails">' + avatar(b.avatar, b.name) + '</div>' +
      '<div class="edge"></div>' +
      '</div><div class="coin-shadow"></div></div>';
  }

  /* -------------------------------------------------------------- confetti */
  function confetti(host, colors) {
    var cv = document.createElement('canvas');
    cv.className = 'confetti';
    (host || document.body).appendChild(cv);
    var ctx = cv.getContext('2d'), dpr = Math.min(2, window.devicePixelRatio || 1);
    function size() {
      cv.width = cv.offsetWidth * dpr;
      cv.height = cv.offsetHeight * dpr;
    }
    size();
    var pal = colors && colors.length ? colors : ['#ff5f6d', '#ffc371', '#3a7bd5', '#00d2ff', '#7ee787', '#e94ffb'];
    var bits = [], i;
    for (i = 0; i < 90; i++) {
      bits.push({
        x: Math.random() * cv.width,
        y: -Math.random() * cv.height * 0.6,
        w: (5 + Math.random() * 7) * dpr,
        h: (8 + Math.random() * 12) * dpr,
        vy: (1.6 + Math.random() * 3.4) * dpr,
        vx: (Math.random() - 0.5) * 2.2 * dpr,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.24,
        c: pal[i % pal.length]
      });
    }
    var t0 = performance.now(), raf;
    function frame(now) {
      var life = now - t0;
      ctx.clearRect(0, 0, cv.width, cv.height);
      bits.forEach(function (p) {
        p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.vy += 0.035 * dpr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, 1 - life / 3400);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      if (life < 3400) raf = requestAnimationFrame(frame);
      else cv.remove();
    }
    raf = requestAnimationFrame(frame);
    return function () { cancelAnimationFrame(raf); cv.remove(); };
  }

  /* ------------------------------------------------------------- trinkets */
  var GLYPH = {
    trophy: '<path d="M6 3h12v3a6 6 0 0 1-12 0V3z"/><path d="M4 5H2v2a4 4 0 0 0 4 4"/>' +
      '<path d="M20 5h2v2a4 4 0 0 1-4 4"/><path d="M12 12v5M8 21h8M10 17h4"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/>' +
      '<circle cx="17.5" cy="9.5" r="2.6"/><path d="M16 20a5.6 5.6 0 0 1 5.5-5.4"/>',
    bolt: '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.6 3 14.4 0 18M12 3c-3 3.6-3 14.4 0 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M4 12.5 9.5 18 20 6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    play: '<path d="M7 4.5 19 12 7 19.5z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>',
    flag: '<path d="M5 21V4M5 4h13l-2.5 4L18 12H5"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'
  };
  function icon(name, cls) {
    return '<svg class="ico ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (GLYPH[name] || '') + '</svg>';
  }

  T.art = {
    ident: ident, poster: poster, avatar: avatar, av: avatarNode,
    avatarColors: avatarColors, coin: coin, confetti: confetti, icon: icon
  };
})(window.Thinkoff || (window.Thinkoff = {}));
