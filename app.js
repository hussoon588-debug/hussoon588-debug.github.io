(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var VERSION = '1.4.0';
  var K = {
    favs: 'nl_favs',
    hist: 'nl_history',
    sources: 'nl_sources',
    theme: 'nl_theme',
    builtin: 'nl_cat_builtin',
    srcCache: 'nl_src_cache_',
    matches: 'nl_matches_',
    builtinVer: 'nl_cat_ver',
    quality: 'nl_quality'
  };
  var CATALOG_VER = 'yacine-2026-12-30b';
  var THEMES = [
    { id: 'violet', a: '#7b5cff', b: '#16c7a6', label: 'بنفسجي' },
    { id: 'teal', a: '#0fb9a5', b: '#3ad1ff', label: 'تركوازي' },
    { id: 'gold', a: '#f0b53c', b: '#ff7a59', label: 'ذهبي' },
    { id: 'rose', a: '#ff4d7d', b: '#ff9f43', label: 'وردي' },
    { id: 'blue', a: '#3d7bff', b: '#5ce1e6', label: 'أزرق' }
  ];

  var S = {
    builtin: [], user: [], channels: [], byId: new Map(),
    view: 'home', cat: 'all', query: '', limit: 60,
    favs: new Set(), hist: [], sources: [],
    matches: null, matchesLoading: false, matchesErr: '', matchesDate: '',
    ready: false, bootErr: ''
  };

  var P = {
    ch: null, list: [], si: 0, hls: null, wd: null, rb: null, gen: 0, curGen: 0,
    passes: 0, mediaRec: false, playing: false, mode: 'direct',
    open: false, wake: null, drawerOpen: false, pushed: false, drawerQ: '',
    streams: null, reqId: 0, extUrl: '', curHeaders: null,
    qpref: 'auto', qOpen: false, nativeWeb: false
  };
  /* دليل Yacine TV الحقيقي: واجهة تُرجع JSON مشفّرًا بـ XOR + ترويسة الوقت */
  var YACINE = {
    apiHttp: 'http://deft.ycnapi.com',
    apiHttps: 'https://deft.ycnapi.com',
    key: 'c!xZj+N9&G@Ev@vw'
  };

  /* ================= helpers ================= */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[ً-ْٰـ]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/[ىئ]/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function safeUrl(u) {
    u = String(u == null ? '' : u).trim();
    return /^https?:\/\//i.test(u) ? u : '';
  }

  function lsGet(key, def) {
    try { var v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); } catch (e) { return def; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function lsRaw(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function toast(msg, ms) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, ms || 2200);
  }

  function firstLetter(name) {
    var s = String(name || '').trim();
    return s ? s.charAt(0) : 'ق';
  }

  function logoHtml(name, logo) {
    var l = safeUrl(logo);
    return '<span class="ph">' + esc(firstLetter(name)) + '</span>' +
      (l ? '<img src="' + esc(l) + '" alt="" loading="lazy" onerror="this.remove()">' : '');
  }

  /* ================= storage: favs / hist / sources ================= */

  function loadFavs() {
    var a = lsGet(K.favs, []);
    S.favs = new Set(Array.isArray(a) ? a : []);
  }
  function saveFavs() { lsSet(K.favs, Array.from(S.favs)); }
  function toggleFav(id) {
    if (S.favs.has(id)) S.favs.delete(id); else S.favs.add(id);
    saveFavs();
  }

  function loadHist() {
    var a = lsGet(K.hist, []);
    S.hist = Array.isArray(a) ? a : [];
  }
  function saveHist() { lsSet(K.hist, S.hist.slice(0, 30)); }
  function addHistory(id) {
    if (!id) return;
    S.hist = [id].concat(S.hist.filter(function (x) { return x !== id; })).slice(0, 30);
    saveHist();
  }

  function loadSources() {
    var a = lsGet(K.sources, []);
    S.sources = Array.isArray(a) ? a.filter(function (s) { return s && s.id && s.url; }) : [];
  }
  function saveSources() { lsSet(K.sources, S.sources); }

  /* ================= catalog ================= */

  var BEIN_ERR = 'هذه القناة غير متاحة حاليًا';
  function isBein(ch) {
    var n = (ch && typeof ch === 'object') ? (ch.name || '') : String(ch || '');
    return /^beIN/i.test(n);
  }

  function mapBuiltin(raw) {
    var out = [];
    (raw || []).forEach(function (c) {
      if (!c) return;
      var st = (c.streams || []).map(function (x) {
        return typeof x === 'string' ? { u: x, q: '', ua: '', rf: '', t: 3 }
          : { u: x.u || '', q: x.q || '', ua: x.ua || '', rf: x.rf || '', t: x.t == null ? 3 : Number(x.t) || 3 };
      }).filter(function (x) { return safeUrl(x.u); });
      /* قنوات beIN SPORTS: بث مباشر فقط داخل المشغّل — لا صفحات ويب ولا WebView ولا متصفح */
      if (isBein(c.name)) {
        st = st.filter(function (x) { return streamKind(x) === 'media'; });
      }
      var yid = c.yid != null ? String(c.yid) : '';
      var fresh = c.fresh === 1 || c.fresh === true;
      if (!st.length && !fresh) return; /* لا تعرض قنوات بلا مصدر بث */
      out.push({
        id: 'b::' + (c.id || c.name),
        yid: yid,
        name: c.name || 'قناة',
        logo: safeUrl(c.logo),
        cat: c.cat || 'عامة',
        country: c.country || '',
        alt: Array.isArray(c.alt) ? c.alt : [],
        streams: st,
        fresh: fresh,
        src: null
      });
    });
    return out;
  }

  function packList(list) {
    return list.map(function (c) {
      return {
        n: c.name, l: c.logo || '', c: c.cat || 'عامة',
        s: c.streams.map(function (st) {
          return (st.q || st.ua || st.rf) ? [st.u, st.q || '', st.ua || '', st.rf || ''] : st.u;
        })
      };
    });
  }

  function unpackList(packed, src) {
    var out = [];
    (packed || []).forEach(function (c) {
      if (!c || !c.n) return;
      var streams = (c.s || []).map(function (st) {
        return typeof st === 'string' ? { u: st, q: '', ua: '', rf: '' }
          : { u: st[0], q: st[1] || '', ua: st[2] || '', rf: st[3] || '' };
      }).filter(function (x) { return safeUrl(x.u); });
      if (!streams.length) return;
      out.push({
        id: src.id + '::' + c.n, name: c.n, logo: safeUrl(c.l),
        cat: c.c || 'عامة', country: '', streams: streams, src: src.id
      });
    });
    return out;
  }

  function rebuildUser() {
    S.user = [];
    S.sources.forEach(function (src) {
      var raw = lsRaw(K.srcCache + src.id);
      if (!raw) return;
      try { S.user = S.user.concat(unpackList(JSON.parse(raw), src)); } catch (e) { /* ignore */ }
    });
  }

  function rebuildIndex() {
    S.channels = S.builtin.concat(S.user);
    S.byId = new Map();
    S.channels.forEach(function (c) {
      if (S.byId.has(c.id)) return;
      c._q = norm(c.name) + ' ' + norm(c.cat) + ' ' + norm(c.country) + ' ' + norm((c.alt || []).join(' '));
      c._qn = norm(c.name);
      S.byId.set(c.id, c);
    });
  }

  function loadBuiltin(force) {
    return fetchText('data/channels.json?v=' + encodeURIComponent(CATALOG_VER)).then(function (txt) {
      var raw = JSON.parse(txt);
      var list = mapBuiltin(raw);
      if (!list.length) throw new Error('empty');
      S.builtin = list;
      S.bootErr = '';
      try {
        localStorage.setItem(K.builtin, txt);
        localStorage.setItem(K.builtinVer, CATALOG_VER);
      } catch (e) { /* quota */ }
    }).catch(function () {
      if (!S.builtin.length) {
        var cached = lsRaw(K.builtin);
        var cachedVer = lsRaw(K.builtinVer);
        if (cached && cachedVer === CATALOG_VER) {
          try {
            var list = mapBuiltin(JSON.parse(cached));
            if (list.length) { S.builtin = list; S.bootErr = ''; return; }
          } catch (e) { /* ignore */ }
        }
        S.bootErr = 'تعذّر تحميل كتالوج القنوات. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.';
      }
    });
  }

  /* ================= network ================= */

  function getCapHttp() {
    try {
      if (!window.Capacitor) return null;
      if (window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp) return window.Capacitor.Plugins.CapacitorHttp;
      if (window.Capacitor.registerPlugin) return window.Capacitor.registerPlugin('CapacitorHttp');
    } catch (e) { /* ignore */ }
    return null;
  }

  function hasNativeHttp() {
    try { return !!(window.NujumExt && typeof window.NujumExt.getAsync === 'function'); } catch (e) { return false; }
  }

  var _nativePending = {};
  var _nativeSeq = 0;
  window.__nujumHttp = function (id, text) {
    var p = _nativePending[id];
    if (!p) return;
    delete _nativePending[id];
    clearTimeout(p.timer);
    var res;
    try { res = JSON.parse(text); } catch (e) { p.reject(new Error('bad native response')); return; }
    if (!res || !res.status) { p.reject(new Error((res && res.error) || 'network')); return; }
    p.resolve(res);
  };

  function nativeGet(url, headers, binary, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!hasNativeHttp()) { reject(new Error('no-native')); return; }
      var id;
      try { id = window.NujumExt.getAsync(url, JSON.stringify(headers || {}), binary ? 1 : 0); }
      catch (e) { reject(e); return; }
      var timer = setTimeout(function () {
        if (_nativePending[id]) { delete _nativePending[id]; reject(new Error('timeout')); }
      }, timeoutMs || 20000);
      _nativePending[id] = { resolve: resolve, reject: reject, timer: timer };
    });
  }

  function fetchText(url) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) try { ctl.abort(); } catch (e) {} }, 25000);
    var opts = { cache: 'no-store' };
    if (ctl) opts.signal = ctl.signal;
    return fetch(url, opts).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).catch(function (err) {
      var cap = getCapHttp();
      if (!cap) throw err;
      return cap.get({ url: url, responseType: 'text', headers: { 'Cache-Control': 'no-cache' } }).then(function (res) {
        if (!res) throw err;
        if (res.data && typeof res.data === 'object') return JSON.stringify(res.data);
        if (typeof res.data === 'string' && (res.status === 200 || res.status === 0 || !res.status)) return res.data;
        throw new Error('HTTP ' + (res.status || 0));
      });
    }).then(function (txt) {
      clearTimeout(timer);
      return txt;
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }

  /* ================= Yacine TV live API ================= */

  function headerGet(h, name) {
    if (!h) return '';
    var want = String(name).toLowerCase();
    for (var k in h) {
      if (Object.prototype.hasOwnProperty.call(h, k) && String(k).toLowerCase() === want) {
        var v = h[k];
        return Array.isArray(v) ? String(v[0] || '') : String(v == null ? '' : v);
      }
    }
    return '';
  }

  function b64Bytes(str) {
    var s = String(str || '').replace(/\s+/g, '');
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function yacineDecrypt(body, ts) {
    if (!body || !ts || typeof atob === 'undefined') return null;
    try {
      var key = YACINE.key + String(ts);
      var raw = b64Bytes(body);
      var out = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) out[i] = raw[i] ^ (key.charCodeAt(i % key.length) & 0xff);
      var txt;
      if (typeof TextDecoder !== 'undefined') txt = new TextDecoder('utf-8').decode(out);
      else txt = decodeURIComponent(escape(String.fromCharCode.apply(null, out)));
      return JSON.parse(txt);
    } catch (e) {
      return null;
    }
  }

  /* يجلب من واجهة Yacine عبر CapacitorHttp (يتجاوز CORS والخلط http/https في APK) */
  function canNative() {
    return hasNativeHttp() || !!getCapHttp();
  }

  function fetchYacine(path, useHttp) {
    if (!canNative()) return Promise.reject(new Error('native-only'));
    var url = (useHttp ? YACINE.apiHttp : YACINE.apiHttps) + path;
    var headers = { 'User-Agent': 'okhttp/4.12.0', 'Accept': 'application/json', 'Cache-Control': 'no-cache' };
    var req;
    if (hasNativeHttp()) {
      req = nativeGet(url, headers, false, 12000);
    } else {
      var cap = getCapHttp();
      req = cap.get({ url: url, responseType: 'text', headers: headers }).then(function (res) {
        if (!res) throw new Error('empty');
        if (res.status && res.status >= 400) throw new Error('HTTP ' + res.status);
        return res;
      });
    }
    return req.then(function (res) {
      if (res.status && res.status >= 400) throw new Error('HTTP ' + res.status);
      var ts = headerGet(res.headers, 't');
      var body = res.data;
      if (body && typeof body === 'object') body = JSON.stringify(body);
      var j = yacineDecrypt(body, ts);
      if (!j) throw new Error('decrypt');
      return j;
    });
  }

  function mapYStreams(arr) {
    var out = [];
    (arr || []).forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var u = String(s.url || '').trim();
      if (!safeUrl(u)) return;
      var hd = s.headers || {};
      var st = {
        t: Number(s.url_type != null ? s.url_type : s.urlType) || 0,
        u: u,
        q: s.name || '',
        ua: s.user_agent || hd['User-Agent'] || '',
        rf: s.referer || hd['Referer'] || ''
      };
      for (var i = 0; i < out.length; i++) if (out[i].u === st.u) return;
      out.push(st);
    });
    var order = { 3: 0, 4: 1, 6: 2, 5: 3, 1: 4, 2: 5 };
    out.sort(function (a, b) {
      return (order[a.t] == null ? 7 : order[a.t]) - (order[b.t] == null ? 7 : order[b.t]);
    });
    return out;
  }

  /* ================= source parsing ================= */

  function addToMap(map, name, logo, cat, streams) {
    var key = norm(name) || name;
    var c = map.get(key);
    if (!c) {
      c = { name: name, logo: logo || '', cat: cat || 'عامة', streams: [] };
      map.set(key, c);
    }
    if (!c.logo && logo) c.logo = logo;
    if ((!c.cat || c.cat === 'عامة') && cat && cat !== 'عامة') c.cat = cat;
    streams.forEach(function (st) {
      if (c.streams.length >= 8) return;
      if (c.streams.some(function (x) { return x.u === st.u; })) return;
      c.streams.push({ u: st.u, q: st.q || '', ua: st.ua || '', rf: st.rf || '' });
    });
  }

  function parseM3U(text) {
    var lines = String(text || '').split(/\r?\n/);
    var map = new Map();
    var cur = null, ua = '', rf = '';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.slice(0, 7).toUpperCase() === '#EXTINF') {
        var attrs = {};
        var re = /([a-zA-Z0-9_-]+)="([^"]*)"/g, m;
        while ((m = re.exec(line))) attrs[m[1].toLowerCase()] = m[2];
        var comma = -1, inQ = false;
        for (var k = 0; k < line.length; k++) {
          var ch = line.charAt(k);
          if (ch === '"') inQ = !inQ;
          else if (ch === ',' && !inQ) { comma = k; break; }
        }
        var name = comma >= 0 ? line.slice(comma + 1).trim() : '';
        if (!name) name = attrs['tvg-name'] || 'قناة';
        cur = {
          name: name,
          logo: safeUrl(attrs['tvg-logo'] || ''),
          cat: (attrs['group-title'] || 'عامة').trim() || 'عامة'
        };
        ua = ''; rf = '';
        continue;
      }
      if (line.charAt(0) === '#') {
        var um = line.match(/^#EXTVLCOPT:http-user-agent=(.+)$/i);
        if (um) ua = um[1].trim();
        var rm = line.match(/^#EXTVLCOPT:http-referr?er=(.+)$/i);
        if (rm) rf = rm[1].trim();
        var km = line.match(/^#KODIPROP:(?:inputstream\.adaptive\.)?(?:httpheaders|requestheaders)=(.+)$/i);
        if (km) {
          var ku = km[1].match(/User-Agent=([^&\s]+)/i); if (ku) ua = ku[1];
          var kr = km[1].match(/Referer=([^&\s]+)/i); if (kr) rf = kr[1];
        }
        continue;
      }
      var url = line, xua = ua, xrf = rf;
      var pipe = url.indexOf('|');
      if (pipe >= 0) {
        var qs = url.slice(pipe + 1);
        url = url.slice(0, pipe);
        qs.split('&').forEach(function (p) {
          var eq = p.indexOf('=');
          if (eq < 0) return;
          var kk = p.slice(0, eq).toLowerCase();
          var vv = p.slice(eq + 1);
          try { vv = decodeURIComponent(vv); } catch (e) { /* keep raw */ }
          if (kk === 'user-agent') xua = vv;
          else if (kk === 'referer' || kk === 'referrer') xrf = vv;
        });
      }
      if (cur && safeUrl(url)) {
        addToMap(map, cur.name, cur.logo, cur.cat, [{ u: url, q: '', ua: xua, rf: xrf }]);
      }
      cur = null; ua = ''; rf = '';
    }
    return Array.from(map.values());
  }

  function parseJSONSource(text) {
    var j;
    try { j = JSON.parse(text); } catch (e) { return []; }
    var arr = Array.isArray(j) ? j : (j && (j.channels || j.list || j.data || j.items)) || [];
    if (!Array.isArray(arr)) return [];
    var map = new Map();
    arr.forEach(function (it) {
      if (!it || typeof it !== 'object') return;
      var name = String(it.name || it.title || it.n || '').trim();
      if (!name) return;
      var cat = String(it.cat || it.group || it.category || it.c || 'عامة').trim() || 'عامة';
      var logo = safeUrl(it.logo || it.icon || it.l || '');
      var streams = [];
      if (Array.isArray(it.streams)) {
        streams = it.streams.map(function (s) {
          return typeof s === 'string' ? { u: s, q: '' }
            : { u: s.u || s.url || s.url_stream || '', q: s.q || '', ua: s.ua || '', rf: s.rf || '' };
        });
      } else if (it.url || it.u) {
        streams = [{ u: it.url || it.u, q: it.q || '' }];
      }
      streams = streams.filter(function (s) { return safeUrl(s.u); });
      if (!streams.length) return;
      addToMap(map, name, logo, cat, streams);
    });
    return Array.from(map.values());
  }

  function fetchSourceList(src) {
    return fetchText(src.url).then(function (txt) {
      var t = String(txt || '').replace(/^﻿/, '').replace(/^\s+/, '');
      var list = [];
      if (t.charAt(0) === '[' || t.charAt(0) === '{') {
        list = parseJSONSource(txt);
      }
      if (!list.length) list = parseM3U(txt);
      return list;
    });
  }

  function kindLabel(k) {
    return k === 'xtream' ? 'Xtream' : k === 'json' ? 'JSON' : 'M3U';
  }

  /* ================= views ================= */

  function categoryCounts(list) {
    var m = new Map();
    list.forEach(function (c) {
      var k = c.cat || 'عامة';
      m.set(k, (m.get(k) || 0) + 1);
    });
    return Array.from(m.entries()).sort(function (a, b) { return b[1] - a[1]; });
  }

  function cardHtml(c) {
    var fav = S.favs.has(c.id);
    return '<button class="ch-card" data-open="' + esc(c.id) + '">' +
      '<span class="live-dot"><i></i>مباشر</span>' +
      '<span class="fav-mark' + (fav ? ' on' : '') + '"><svg viewBox="0 0 24 24"><path d="M12 20s-7-4.35-7-9.5A3.9 3.9 0 0112 7.8 3.9 3.9 0 0119 10.5C19 15.65 12 20 12 20z"/></svg></span>' +
      '<span class="ch-logo">' + logoHtml(c.name, c.logo) + '</span>' +
      '<span class="ch-name">' + esc(c.name) + '</span>' +
      '<span class="ch-meta">' + esc([c.cat, c.country].filter(Boolean).join(' • ') || 'قناة') + '</span>' +
      '</button>';
  }

  function rowSection(title, list, btnHtml) {
    if (!list.length) return '';
    return '<div class="sec-head"><h2>' + esc(title) + '</h2>' + (btnHtml || '') + '</div>' +
      '<div class="row">' + list.map(cardHtml).join('') + '</div>';
  }

  function loadingHtml(text) {
    return '<div class="empty"><div class="p-loading" style="justify-content:center"><span></span><span></span><span></span></div><p style="margin-top:14px">' + esc(text) + '</p></div>';
  }

  function renderHome() {
    if (!S.ready && !S.channels.length) return loadingHtml('جاري تحميل القنوات...');
    if (S.bootErr && !S.channels.length) {
      return '<div class="empty"><p>' + esc(S.bootErr) + '</p><button class="btn acc" data-act="reload-cat">إعادة المحاولة</button></div>';
    }
    var chs = S.channels;
    var withLogo = chs.filter(function (c) { return c.logo; });
    var pool = withLogo.length ? withLogo : chs;
    var feat = (S.hist.length && S.byId.get(S.hist[0])) || pool[Math.floor(Date.now() / 86400000) % Math.max(pool.length, 1)] || chs[0];
    if (!feat) return loadingHtml('جاري تحميل القنوات...');

    var cats = categoryCounts(chs);
    var favCount = chs.filter(function (c) { return S.favs.has(c.id); }).length;

    var html = '';
    html += '<section class="hero">' +
      '<span class="hero-tag"><i></i>بث مباشر الآن</span>' +
      '<div class="hero-body">' +
      '<div class="hero-logo">' + logoHtml(feat.name, feat.logo) + '</div>' +
      '<div class="hero-info">' +
      '<h2>' + esc(feat.name) + '</h2>' +
      '<p>' + esc([feat.cat, feat.country].filter(Boolean).join(' • ') || 'قناة مباشرة') + '</p>' +
      '<button class="hero-play" data-open="' + esc(feat.id) + '"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>شاهد الآن</button>' +
      '</div></div></section>';

    html += '<div class="stats">' +
      '<div class="stat"><b>' + chs.length + '</b><span>قناة مباشرة</span></div>' +
      '<div class="stat"><b>' + cats.length + '</b><span>تصنيف</span></div>' +
      '<div class="stat"><b>' + favCount + '</b><span>في المفضلة</span></div>' +
      '</div>';

    var hist = S.hist.map(function (id) { return S.byId.get(id); }).filter(Boolean).slice(0, 16);
    if (hist.length) {
      html += rowSection('شاهدت مؤخرًا', hist, '<button class="link" data-act="clear-history-soft">مسح السجل</button>');
    }
    var favs = chs.filter(function (c) { return S.favs.has(c.id); }).slice(0, 16);
    if (favs.length) {
      html += rowSection('المفضلة', favs, '<button class="link" data-act="tab" data-tab="favorites">عرض الكل</button>');
    }

    var order = ['beIN SPORTS (1080P)', 'beIN SPORTS (720P)', 'ALKASS', 'beIN ENTERTAINMENT', 'ARABIC CHANNELS', 'MBC CHANNELS', 'KIDS CHANNELS', 'TURKISH CHANNELS', 'WEYYAK', 'SHAHID VIP', 'beIN SPORTS (360P)', 'beIN SPORTS (244P)', 'FRANCE CHANNELS'];
    var catMap = new Map(cats);
    var ordered = [];
    order.forEach(function (k) { if (catMap.has(k)) { ordered.push(k); catMap.delete(k); } });
    catMap.forEach(function (v, k) { ordered.push(k); });
    ordered.slice(0, 9).forEach(function (k) {
      var list = chs.filter(function (c) { return (c.cat || 'عامة') === k; }).slice(0, 16);
      html += rowSection(k, list, '<button class="link" data-act="go-cat" data-cat="' + esc(k) + '">عرض الكل</button>');
    });

    if (S.sources.length === 0) {
      html += '<div class="panel" style="margin-top:18px"><h3>وسّع قنواتك</h3>' +
        '<p class="hint">لديك قائمة M3U أو حساب Xtream؟ أضف أي مصدر من الإعدادات وستظهر كل قنواته داخل التطبيق فورًا.</p>' +
        '<div style="margin-top:10px"><button class="btn acc sm" data-act="tab" data-tab="settings">إضافة مصدر</button></div></div>';
    }
    return html;
  }

  function filterChannels() {
    var list = S.channels;
    if (S.cat !== 'all') list = list.filter(function (c) { return (c.cat || 'عامة') === S.cat; });
    var q = norm(S.query);
    if (q) list = list.filter(function (c) { return c._q && c._q.indexOf(q) !== -1; });
    return list;
  }

  function renderChannels() {
    if (!S.ready && !S.channels.length) return loadingHtml('جاري تحميل القنوات...');
    var cats = categoryCounts(S.channels);
    var chips = '<button class="chip' + (S.cat === 'all' ? ' on' : '') + '" data-cat="all">الكل <b>' + S.channels.length + '</b></button>' +
      cats.map(function (e) {
        return '<button class="chip' + (S.cat === e[0] ? ' on' : '') + '" data-cat="' + esc(e[0]) + '">' + esc(e[0]) + ' <b>' + e[1] + '</b></button>';
      }).join('');
    return '<div class="search-box">' +
      '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>' +
      '<input id="ch-q" type="search" placeholder="ابحث عن قناة أو تصنيف أو دولة..." value="' + esc(S.query) + '" autocomplete="off" />' +
      '<button class="clear" data-act="clear-q" aria-label="مسح"' + (S.query ? '' : ' style="display:none"') + '>✕</button>' +
      '</div>' +
      '<div class="chips" id="ch-chips">' + chips + '</div>' +
      '<div class="count-line" id="ch-count"></div>' +
      '<div class="grid" id="ch-grid"></div>';
  }

  function updateChannelsGrid() {
    var grid = $('#ch-grid');
    if (!grid) return;
    var list = filterChannels();
    var cnt = $('#ch-count');
    var shown = list.slice(0, S.limit);
    if (cnt) cnt.textContent = 'عرض ' + shown.length + ' من ' + list.length + ' قناة';
    if (!list.length) {
      grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><p>لا توجد قنوات مطابقة للبحث</p><button class="btn ghost" data-act="reset-filters">مسح البحث والفلتر</button></div>';
      return;
    }
    var html = shown.map(cardHtml).join('');
    if (list.length > shown.length) {
      html += '<div style="grid-column:1/-1;text-align:center;margin-top:8px"><button class="btn ghost" data-act="more">تحميل المزيد (' + (list.length - shown.length) + ')</button></div>';
    }
    grid.innerHTML = html;
  }

  function mapEvents(ev) {
    return (ev || []).map(function (e) {
      if (!e || !e.strEvent) return null;
      var ts = NaN;
      if (e.strTimestamp) {
        var s = String(e.strTimestamp);
        ts = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z');
      }
      if (isNaN(ts) && e.dateEvent) {
        ts = Date.parse(e.dateEvent + 'T' + (e.strTime || '00:00:00') + 'Z');
      }
      if (isNaN(ts)) ts = Date.now();
      var d = new Date(ts);
      var time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      var hs = e.intHomeScore, as = e.intAwayScore;
      var score = (hs != null && hs !== '' && as != null && as !== '') ? (hs + ' - ' + as) : '';
      var st = e.strStatus || '';
      var finished = /finished|aet|pen|ft/i.test(st) || e.strPostponed === 'yes';
      var live = !finished && ts <= Date.now() && Date.now() <= ts + 150 * 60000;
      return {
        ts: ts, time: time,
        home: e.strHomeTeam || '', away: e.strAwayTeam || '',
        league: e.strLeague || '', status: st, score: score, live: live,
        ch: '', lh: '', la: ''
      };
    }).filter(Boolean).sort(function (a, b) { return a.ts - b.ts; });
  }

  function findChannelByName(name) {
    var q = norm(name);
    if (!q) return null;
    var exact = null, part = null;
    S.channels.forEach(function (c) {
      if (exact) return;
      if (c._qn === q) exact = c;
      else if (!part && c._qn && (c._qn.indexOf(q) !== -1 || q.indexOf(c._qn) !== -1)) part = c;
    });
    return exact || part;
  }

  function matchHtml(m) {
    var found = m.ch ? findChannelByName(m.ch) : null;
    return '<div class="match' + (m.live ? ' live' : '') + '">' +
      '<div class="time"><b>' + esc(m.time) + '</b><span>' + (m.live ? 'مباشر الآن' : 'توقيت محلي') + '</span></div>' +
      '<div class="teams"><b>' + esc(m.home) + ' <span style="color:var(--muted)">×</span> ' + esc(m.away) + '</b>' +
      '<span>' + esc(m.league) + (m.status ? ' • ' + esc(m.status) : '') + '</span>' +
      (found ? '<div style="margin-top:6px"><button class="btn acc sm" data-open="' + esc(found.id) + '">شاهد الناقل: ' + esc(found.name) + '</button></div>' : '') +
      '</div>' +
      (m.score ? '<div class="score" dir="ltr">' + esc(m.score) + '</div>' : '') +
      '</div>';
  }

  function mapYacineEvents(j) {
    var arr = (j && j.data) || [];
    var now = Date.now();
    var out = [];
    arr.forEach(function (e) {
      if (!e) return;
      var start = Number(e.start_time || 0) * 1000;
      var end = Number(e.end_time || 0) * 1000;
      if (!start) return;
      var t1 = e.team_1 || {}, t2 = e.team_2 || {};
      var home = String(t1.name || '').trim(), away = String(t2.name || '').trim();
      if (!home && !away) return;
      var d = new Date(start);
      var time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      var live = now >= start && (!end || now <= end);
      var chName = String(e.channel || '').trim();
      out.push({
        ts: start, time: time, home: home, away: away,
        league: e.champions || '',
        status: chName ? ('القناة: ' + chName) : (e.commentary ? String(e.commentary) : ''),
        score: '', live: live, ch: chName,
        lh: safeUrl(t1.logo || ''), la: safeUrl(t2.logo || '')
      });
    });
    out.sort(function (a, b) { return a.ts - b.ts; });
    return out;
  }

  function renderMatches() {
    var dateStr = new Date().toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var body;
    if (S.matchesLoading || S.matches === null) {
      body = '<div class="panel" style="text-align:center"><div class="p-loading" style="justify-content:center"><span></span><span></span><span></span></div><p class="hint" style="margin-top:10px">جاري جلب مباريات اليوم...</p></div>';
    } else if (S.matchesErr && !S.matches.length) {
      body = '<div class="empty"><p>' + esc(S.matchesErr) + '</p><button class="btn acc" data-act="load-matches">إعادة المحاولة</button></div>';
    } else if (S.matches.length) {
      body = S.matches.map(matchHtml).join('');
    } else {
      body = '<div class="empty"><p>لا توجد مباريات كرة قدم مسجّلة اليوم.</p><button class="btn acc" data-act="load-matches">تحديث</button></div>';
    }
    return '<div class="sec-head"><h2>مباريات اليوم</h2><button class="link" data-act="load-matches">تحديث</button></div>' +
      '<div class="panel" style="margin-top:0">' +
      '<h3><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>' + esc(dateStr) + '</h3>' +
      '<p class="hint">مواعيد المباريات بتوقيت جهازك. اضغط «القنوات الرياضية» لمشاهدة الناقل.</p>' +
      '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn acc sm" data-act="go-cat" data-cat="beIN SPORTS (1080P)">القنوات الرياضية</button>' +
      '<button class="btn ghost sm" data-act="go-cat" data-cat="all">كل القنوات</button>' +
      '</div></div>' + body +
      '<p class="hint" style="margin:14px 4px;text-align:center">المباريات من دليل Yacine TV المباشر</p>';
  }

  function loadMatches(force) {
    if (S.matchesLoading) return;
    var now = new Date();
    var key = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    var cacheKey = K.matches + key;
    if (!force) {
      var cached = lsGet(cacheKey, null);
      if (cached && Array.isArray(cached.e) && (Date.now() - (cached.t || 0)) < 10 * 60000) {
        S.matches = cached.e;
        S.matchesErr = '';
        if (S.view === 'matches') render();
        return;
      }
    }
    S.matchesDate = key;
    S.matchesLoading = true;
    S.matchesErr = '';
    if (S.view === 'matches') render();
    var nativeApi = canNative();
    var yReq = nativeApi ? fetchYacine('/api/events', false).then(function (j) {
      var list = mapYacineEvents(j);
      if (!list.length) throw new Error('empty');
      return list;
    }) : Promise.reject(new Error('browser'));
    yReq.then(function (list) {
      S.matches = list;
      lsSet(cacheKey, { t: Date.now(), e: list });
    }, function () {
      return fetchText('https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=' + key + '&s=Soccer').then(function (txt) {
        var j = JSON.parse(txt);
        var list = mapEvents((j && j.events) || []);
        S.matches = list;
        lsSet(cacheKey, { t: Date.now(), e: list });
      });
    }).catch(function () {
      if (S.matches && S.matches.length) {
        toast('تعذّر تحديث المباريات');
      } else {
        S.matches = [];
        S.matchesErr = 'تعذّر جلب المباريات. تحقق من اتصالك بالإنترنت.';
      }
    }).then(function () {
      S.matchesLoading = false;
      if (S.view === 'matches') render();
    });
  }

  function renderFavorites() {
    var list = S.channels.filter(function (c) { return S.favs.has(c.id); });
    if (!list.length) {
      return '<div class="sec-head"><h2>المفضلة</h2></div>' +
        '<div class="empty"><p>لا توجد قنوات في المفضلة بعد.<br>افتح أي قناة واضغط رمز القلب لإضافتها هنا.</p>' +
        '<button class="btn acc" data-act="tab" data-tab="channels">تصفح القنوات</button></div>';
    }
    return '<div class="sec-head"><h2>المفضلة</h2><span class="count-line">' + list.length + ' قناة</span></div>' +
      '<div class="grid">' + list.map(cardHtml).join('') + '</div>';
  }

  function renderSettings() {
    var th = currentTheme();
    var sw = THEMES.map(function (t) {
      return '<button class="swatch' + (th === t.id ? ' on' : '') + '" data-act="set-theme" data-theme="' + t.id + '" title="' + esc(t.label) + '" style="background:#0b0e20"><i style="background:linear-gradient(135deg,' + t.a + ',' + t.b + ')"></i></button>';
    }).join('');

    var srcHtml = '<div class="src-item"><div class="info"><b>الكتالوج العام — Yacine TV</b><span>' + S.builtin.length + ' قناة • يُحدَّث البث مباشرة عند التشغيل</span></div><span class="badge">مدمج</span></div>';
    S.sources.forEach(function (s) {
      srcHtml += '<div class="src-item"><div class="info"><b>' + esc(s.name || 'مصدر') + '</b><span>' + esc(String(s.count || 0)) + ' قناة • ' + esc(kindLabel(s.kind)) + '</span></div>' +
        '<div style="display:flex;gap:6px">' +
        '<button class="btn ghost sm" data-act="refresh-source" data-id="' + esc(s.id) + '">تحديث</button>' +
        '<button class="btn danger sm" data-act="del-source" data-id="' + esc(s.id) + '">حذف</button>' +
        '</div></div>';
    });

    var cats = categoryCounts(S.channels).length;
    var favCount = S.channels.filter(function (c) { return S.favs.has(c.id); }).length;

    return '<div class="sec-head"><h2>الإعدادات</h2></div>' +

      '<div class="panel">' +
      '<h3><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>إضافة مصدر قنوات</h3>' +
      '<p class="hint">أضف قائمة M3U/M3U8 أو حساب Xtream Codes أو رابط JSON — أي عدد من القنوات والمصادر بلا حد.</p>' +
      '<div class="field"><label>نوع المصدر</label>' +
      '<select id="src-kind">' +
      '<option value="m3u">قائمة M3U / M3U8 (رابط مباشر)</option>' +
      '<option value="xtream">Xtream Codes (سيرفر + مستخدم + كلمة مرور)</option>' +
      '<option value="json">رابط JSON</option>' +
      '</select></div>' +
      '<div class="field"><label>اسم المصدر (اختياري)</label><input id="src-name" type="text" placeholder="مثال: قنواتي" /></div>' +
      '<div class="field" id="f-url"><label>رابط القائمة</label><input id="src-url" type="url" dir="ltr" placeholder="https://example.com/playlist.m3u" /></div>' +
      '<div id="f-xtream" class="hidden">' +
      '<div class="field"><label>عنوان السيرفر</label><input id="src-host" type="text" dir="ltr" placeholder="http://server.example.com:8080" /></div>' +
      '<div class="field"><label>اسم المستخدم</label><input id="src-user" type="text" dir="ltr" placeholder="username" /></div>' +
      '<div class="field"><label>كلمة المرور</label><input id="src-pass" type="text" dir="ltr" placeholder="password" /></div>' +
      '</div>' +
      '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn acc" data-act="add-source" id="src-add">إضافة وجلب القنوات</button>' +
      '<button class="btn ghost" data-act="refresh-all">تحديث كل المصادر</button>' +
      '</div></div>' +

      '<div class="panel">' +
      '<h3><svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="13" rx="2.5"/><path d="M8 3l4 3 4-3"/></svg>المصادر الحالية</h3>' +
      srcHtml +
      '</div>' +

      '<div class="panel">' +
      '<h3><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 010 18z" fill="currentColor" stroke="none"/></svg>المظهر واللون</h3>' +
      '<p class="hint">اختر لون التطبيق المفضل لديك.</p>' +
      '<div class="swatches">' + sw + '</div>' +
      '</div>' +

      '<div class="panel">' +
      '<h3><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h10"/></svg>البيانات</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
      '<button class="btn ghost sm" data-act="clear-history">مسح سجل المشاهدة</button>' +
      '<button class="btn ghost sm" data-act="clear-favs">مسح المفضلة</button>' +
      '<button class="btn danger sm" data-act="clear-all-data">مسح الكل وإعادة الضبط</button>' +
      '</div></div>' +

      '<div class="panel">' +
      '<h3><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/></svg>حول التطبيق</h3>' +
      '<div class="about-line"><span>اسم التطبيق</span><b>نجوم السعيدة لايف</b></div>' +
      '<div class="about-line"><span>الإصدار</span><b>' + VERSION + '</b></div>' +
      '<div class="about-line"><span>القنوات المتاحة</span><b>' + S.channels.length + '</b></div>' +
      '<div class="about-line"><span>التصنيفات</span><b>' + cats + '</b></div>' +
      '<div class="about-line"><span>المصادر المضافة</span><b>' + S.sources.length + '</b></div>' +
      '<div class="about-line"><span>المفضلة</span><b>' + favCount + '</b></div>' +
      '<p class="hint">الكتالوج العام هو دليل Yacine TV الكامل: 694 قناة في 13 تصنيفًا مع بث مباشر وقنوات رياضية ومباريات حقيقية، وروابط البث مملوكة لأصحابها وقد تتغير. أضف مصادرك الخاصة (M3U / Xtream / JSON) لتوسيع القنوات بلا حد.</p>' +
      '</div>';
  }

  function bindSettings() {
    var kind = $('#src-kind');
    if (!kind) return;
    kind.addEventListener('change', function () {
      var k = kind.value;
      var fu = $('#f-url'), fx = $('#f-xtream');
      if (fu) fu.classList.toggle('hidden', k === 'xtream');
      if (fx) fx.classList.toggle('hidden', k !== 'xtream');
    });
  }

  /* ================= render / navigation ================= */

  function render() {
    var view = $('#view');
    if (!view) return;
    var active = document.activeElement;
    var keepFocus = active && active.id === 'ch-q';

    if (S.view === 'channels') view.innerHTML = renderChannels();
    else if (S.view === 'matches') view.innerHTML = renderMatches();
    else if (S.view === 'favorites') view.innerHTML = renderFavorites();
    else if (S.view === 'settings') view.innerHTML = renderSettings();
    else view.innerHTML = renderHome();

    $$('#tabbar .tab').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === S.view);
    });

    if (S.view === 'channels') {
      updateChannelsGrid();
      if (keepFocus) { var q = $('#ch-q'); if (q) { q.focus(); try { q.setSelectionRange(q.value.length, q.value.length); } catch (e) {} } }
    }
    if (S.view === 'settings') bindSettings();
    if (S.view === 'matches' && S.matches === null && !S.matchesLoading) {
      setTimeout(function () { if (S.view === 'matches' && S.matches === null && !S.matchesLoading) loadMatches(false); }, 0);
    }
  }

  function switchView(v) {
    S.view = v;
    window.scrollTo(0, 0);
    render();
  }

  /* ================= actions ================= */

  function onAddSource(btn) {
    var kind = $('#src-kind') ? $('#src-kind').value : 'm3u';
    var name = ($('#src-name') && $('#src-name').value || '').trim();
    var url = '';
    if (kind === 'xtream') {
      var host = ($('#src-host') && $('#src-host').value || '').trim();
      var u = ($('#src-user') && $('#src-user').value || '').trim();
      var p = ($('#src-pass') && $('#src-pass').value || '').trim();
      if (!host || !u || !p) { toast('أدخل عنوان السيرفر واسم المستخدم وكلمة المرور'); return; }
      if (!/^https?:\/\//i.test(host)) host = 'http://' + host;
      host = host.replace(/\/+$/, '');
      url = host + '/get.php?username=' + encodeURIComponent(u) + '&password=' + encodeURIComponent(p) + '&type=m3u_plus&output=ts';
      if (!name) { try { name = new URL(host).hostname; } catch (e) { name = 'Xtream'; } }
    } else {
      url = ($('#src-url') && $('#src-url').value || '').trim();
      if (!safeUrl(url)) { toast('أدخل رابطًا صحيحًا يبدأ بـ http أو https'); return; }
      if (!name) { try { name = new URL(url).hostname; } catch (e) { name = 'مصدر قنوات'; } }
    }
    var txt = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'جاري الجلب...';
    fetchSourceList({ kind: kind, url: url }).then(function (list) {
      if (!list.length) throw new Error('empty');
      var id = 's' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
      var src = { id: id, name: String(name).slice(0, 60), kind: kind, url: url, count: list.length, updatedAt: Date.now() };
      var cached = lsSet(K.srcCache + id, packList(list));
      S.sources.push(src);
      saveSources();
      rebuildUser();
      rebuildIndex();
      toast('تمت إضافة ' + list.length + ' قناة من «' + src.name + '»' + (cached ? '' : ' (بدون تخزين مؤقت)'), 3200);
      S.view = 'channels'; S.cat = 'all'; S.query = ''; S.limit = 60;
      window.scrollTo(0, 0);
      render();
    }).catch(function () {
      btn.disabled = false;
      btn.textContent = txt;
      toast('تعذّر جلب المصدر — تحقق من الرابط أو الاتصال', 3200);
    });
  }

  function refreshOne(id, btn, silent) {
    var src = null;
    S.sources.forEach(function (s) { if (s.id === id) src = s; });
    if (!src) return Promise.resolve(false);
    var txt = '';
    if (btn) { txt = btn.textContent; btn.disabled = true; btn.textContent = '...'; }
    return fetchSourceList(src).then(function (list) {
      if (!list.length) throw new Error('empty');
      src.count = list.length;
      src.updatedAt = Date.now();
      saveSources();
      lsSet(K.srcCache + id, packList(list));
      rebuildUser();
      rebuildIndex();
      if (!silent) { toast('تم تحديث «' + src.name + '» — ' + list.length + ' قناة', 2400); render(); }
      return true;
    }).catch(function () {
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = txt || 'تحديث'; }
      if (!silent) toast('تعذّر تحديث «' + src.name + '»', 2400);
      return false;
    });
  }

  function refreshAll(btn) {
    var txt = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'جاري التحديث...';
    toast('جاري تحديث المصادر...', 1500);
    var fail = 0;
    return loadBuiltin(true).then(function () {
      var chain = Promise.resolve();
      S.sources.slice().forEach(function (s) {
        chain = chain.then(function () {
          return refreshOne(s.id, null, true).then(function (ok) { if (!ok) fail++; });
        });
      });
      return chain;
    }).then(function () {
      rebuildUser();
      rebuildIndex();
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = txt; }
      render();
      toast('تم التحديث' + (fail ? ' — تعذّر جلب ' + fail + ' مصدر' : ''), 2600);
    });
  }

  function delSource(id) {
    var src = null;
    S.sources.forEach(function (s) { if (s.id === id) src = s; });
    if (!src) return;
    if (!confirm('حذف المصدر «' + src.name + '» وقنواته؟')) return;
    S.sources = S.sources.filter(function (s) { return s.id !== id; });
    saveSources();
    try { localStorage.removeItem(K.srcCache + id); } catch (e) { /* ignore */ }
    rebuildUser();
    rebuildIndex();
    toast('تم حذف المصدر');
    render();
  }

  function clearAllData() {
    if (!confirm('سيتم مسح المفضلة والسجل والمصادر المضافة وإعادة التطبيق للحالة الافتراضية. متابعة؟')) return;
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('nl_') === 0) keys.push(k);
      }
      keys.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { /* ignore */ }
    S.sources = []; S.favs = new Set(); S.hist = []; S.user = [];
    rebuildIndex();
    applyTheme('violet');
    toast('تمت إعادة الضبط');
    render();
  }

  function handleAction(act, el) {
    switch (act) {
      case 'tab': switchView(el.dataset.tab); break;
      case 'go-cat':
        S.cat = el.dataset.cat || 'all';
        S.query = ''; S.limit = 60;
        switchView('channels');
        break;
      case 'more':
        S.limit += 60;
        updateChannelsGrid();
        break;
      case 'clear-q':
        S.query = ''; S.limit = 60;
        var q = $('#ch-q');
        if (q) { q.value = ''; q.focus(); }
        var c = $('.search-box .clear');
        if (c) c.style.display = 'none';
        updateChannelsGrid();
        break;
      case 'reset-filters':
        S.query = ''; S.cat = 'all'; S.limit = 60;
        render();
        break;
      case 'reload-cat':
        S.bootErr = '';
        loadBuiltin(true).then(function () {
          rebuildUser();
          rebuildIndex();
          S.ready = true;
          render();
        });
        break;
      case 'load-matches': loadMatches(true); break;
      case 'add-source': onAddSource(el); break;
      case 'refresh-all': refreshAll(el); break;
      case 'refresh-source': refreshOne(el.dataset.id, el, false); break;
      case 'del-source': delSource(el.dataset.id); break;
      case 'set-theme': setTheme(el.dataset.theme); break;
      case 'clear-history':
        if (confirm('مسح سجل المشاهدة؟')) { S.hist = []; saveHist(); toast('تم مسح سجل المشاهدة'); render(); }
        break;
      case 'clear-history-soft':
        S.hist = []; saveHist(); toast('تم مسح سجل المشاهدة'); render();
        break;
      case 'clear-favs':
        if (confirm('مسح جميع القنوات من المفضلة؟')) { S.favs = new Set(); saveFavs(); toast('تم مسح المفضلة'); render(); }
        break;
      case 'clear-all-data': clearAllData(); break;
    }
  }

  function onViewClick(e) {
    var t = e.target.closest('[data-open],[data-act],[data-cat],[data-tab]');
    if (!t) return;
    if (t.dataset.open) {
      var ch = S.byId.get(t.dataset.open);
      if (ch) openChannel(ch, filterChannels());
      return;
    }
    if (t.dataset.act) { handleAction(t.dataset.act, t); return; }
    if (t.dataset.cat !== undefined) {
      S.cat = t.dataset.cat;
      S.query = ''; S.limit = 60;
      S.view = 'channels';
      window.scrollTo(0, 0);
      render();
      return;
    }
    if (t.dataset.tab) switchView(t.dataset.tab);
  }

  function onViewInput(e) {
    if (e.target && e.target.id === 'ch-q') {
      S.query = e.target.value;
      S.limit = 60;
      var c = $('.search-box .clear');
      if (c) c.style.display = S.query ? '' : 'none';
      updateChannelsGrid();
    }
  }

  /* ================= theme ================= */

  function currentTheme() {
    var t = 'violet';
    try { t = localStorage.getItem(K.theme) || 'violet'; } catch (e) { /* ignore */ }
    return THEMES.some(function (x) { return x.id === t; }) ? t : 'violet';
  }
  function applyTheme(t) {
    if (t === 'violet') document.body.removeAttribute('data-theme');
    else document.body.dataset.theme = t;
  }
  function setTheme(t) {
    if (!THEMES.some(function (x) { return x.id === t; })) return;
    try { localStorage.setItem(K.theme, t); } catch (e) { /* ignore */ }
    applyTheme(t);
    $$('.swatch').forEach(function (s) { s.classList.toggle('on', s.dataset.theme === t); });
    toast('تم تغيير المظهر');
  }

  /* ================= player ================= */

  function curStreams() {
    if (P.streams && P.streams.length) return P.streams;
    return P.ch ? (P.ch.streams || []) : [];
  }

  function mediaUrl(u) {
    return String(u || '').trim().replace(/\$\$[^?]*$/, '');
  }

  function streamKind(st) {
    var t = st && st.t != null ? Number(st.t) : 3;
    var u = String(st && st.u || '');
    if (t === 4 || /(?:youtube\.com|youtu\.be)\//i.test(u)) return 'youtube';
    if (/\.(m3u8?|mp4|ts)(\?|$)/i.test(mediaUrl(u))) return 'media';
    if (t === 5 || t === 6) return 'web';
    return 'media';
  }

  /* دمج مصادر البث الحيّة (Yacine) مع المصادر الاحتياطية المتحقَّق منها في الكتالوج */
  function mergeStreams(fresh, fallback) {
    var out = [], seen = {};
    function add(s) {
      if (!s || !safeUrl(s.u)) return;
      var k = mediaUrl(s.u);
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ t: s.t != null ? Number(s.t) : 3, u: s.u, q: s.q || '', ua: cleanHeader(s.ua), rf: cleanHeader(s.rf) });
    }
    (fresh || []).forEach(function (s) { if (s && (Number(s.t) === 3 || !s.t)) add(s); });
    (fallback || []).forEach(function (s) { if (s && (Number(s.t) === 3 || !s.t)) add(s); });
    (fresh || []).forEach(function (s) { if (s && s.t && Number(s.t) !== 3) add(s); });
    (fallback || []).forEach(function (s) { if (s && s.t && Number(s.t) !== 3) add(s); });
    return out;
  }

  var BROWSER_UA = 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
  var _resolveCache = {};

  function decodeEsc(s) {
    return String(s || '').replace(/\\u0026/g, '&').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  }

  function ytIdFromUrl(u) {
    var s = String(u || '');
    var m = s.match(/(?:youtube\.com\/(?:watch\?[^#]*v=|embed\/|live\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
    if (m) return m[1];
    var q = s.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
    return q ? q[1] : '';
  }

  function ytHlsFromHtml(html) {
    var s = String(html || '');
    var i = s.indexOf('hlsManifestUrl');
    if (i === -1) return '';
    var seg = s.slice(i, i + 1400);
    var m = seg.match(/https?:(?:\\\/|\/)[^"'\s]+/);
    if (!m) return '';
    var h = decodeEsc(m[0]);
    return /^https?:\/\//.test(h) ? h : '';
  }

  /* يحاول تحويل قناة يوتيوب/صفحة ويب إلى بث مباشر HLS يُشغَّل داخل المشغّل الأصلي.
     إن تعذّر، يعيد null فيُفتح المشغّل الداخلي (WebView) على الصفحة نفسها. */
  function resolveStream(st) {
    if (!hasNativeHttp()) return Promise.resolve(null);
    var u = mediaUrl(st.u);
    var kind = streamKind(st);
    if (kind === 'youtube') {
      var H = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9', 'Accept': 'text/html,application/xhtml+xml,*/*' };
      function page(vid) {
        return nativeGet('https://www.youtube.com/watch?v=' + encodeURIComponent(vid) + '&hl=en', H, false, 9000).then(function (res) {
          if (!res || res.status < 200 || res.status >= 400) return null;
          var h = ytHlsFromHtml(res.data);
          return h ? { t: 3, u: h, q: 'يوتيوب', ua: BROWSER_UA, rf: 'https://www.youtube.com/' } : null;
        });
      }
      var id = ytIdFromUrl(u);
      if (id) return page(id).catch(function () { return null; });
      var ch = u.match(/live_stream\?channel=([A-Za-z0-9_-]+)/);
      if (ch) {
        return nativeGet('https://www.youtube.com/channel/' + ch[1] + '/live', H, false, 9000).then(function (res) {
          if (!res) return null;
          var vid = '';
          var mu = String(res.url || '').match(/[?&]v=([A-Za-z0-9_-]{6,})/);
          if (mu) vid = mu[1];
          if (!vid) {
            var m2 = String(res.data || '').match(/watch\?v=([A-Za-z0-9_-]{6,})/);
            if (m2) vid = m2[1];
          }
          return vid ? page(vid) : null;
        }).catch(function () { return null; });
      }
      return Promise.resolve(null);
    }
    /* صفحة ويب: استخرج روابط m3u8 وتحقّق منها ثم شغّلها مباشرة */
    var H2 = { 'User-Agent': BROWSER_UA, 'Accept': 'text/html,application/xhtml+xml,*/*', 'Accept-Language': 'ar,en;q=0.8' };
    return nativeGet(u, H2, false, 9000).then(function (res) {
      if (!res || res.status < 200 || res.status >= 400) return null;
      var text = decodeEsc(String(res.data || ''));
      var base = res.url || u;
      var cands = [], seen = {};
      function add(c) {
        if (!c) return;
        try { c = new URL(c, base).toString(); } catch (e) { return; }
        if (!safeUrl(c) || seen[c]) return;
        seen[c] = 1;
        if (cands.length < 6) cands.push(c);
      }
      var m;
      var re1 = /https?:\/\/[^\s"'<>]+?\.m3u8(?:\?[^\s"'<>]*)?/gi;
      while ((m = re1.exec(text))) add(m[0].replace(/[),;]+$/, ''));
      var re2 = /["']((?:\/|https?:\/\/)[^"']+?\.m3u8(?:\?[^"']*)?)["']/gi;
      while ((m = re2.exec(text))) add(m[1]);
      if (!cands.length) return null;
      var i = 0;
      function tryNext() {
        if (i >= cands.length) return Promise.resolve(null);
        var c = cands[i++];
        return nativeGet(c, { 'User-Agent': BROWSER_UA, 'Referer': base, 'Accept': '*/*' }, false, 6000).then(function (r2) {
          var d = r2 && typeof r2.data === 'string' ? r2.data.replace(/^﻿/, '').trim() : '';
          if (r2 && r2.status >= 200 && r2.status < 300 && d.indexOf('#EXTM3U') === 0) {
            return { t: 3, u: c, q: 'مباشر', ua: BROWSER_UA, rf: base };
          }
          return tryNext();
        }, function () { return tryNext(); });
      }
      return tryNext();
    }).catch(function () { return null; });
  }

  function embedUrl(st) {
    var u = String(st.u || '');
    if (st.t === 4 || /youtube\.com\/|youtu\.be\//i.test(u)) {
      var m = u.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|live\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
      if (m) return 'https://www.youtube.com/embed/' + m[1] + '?autoplay=1&playsinline=1&rel=0';
    }
    return u.replace(/\$\$.*$/, '');
  }

  function cleanHeader(v) {
    return String(v || '').replace(/[^\x20-\x7e]/g, '').trim();
  }

  function bytesFromB64(data) {
    if (data instanceof ArrayBuffer) return data;
    if (data && data.buffer instanceof ArrayBuffer) return data.buffer;
    var bin = atob(String(data || '').replace(/\s+/g, ''));
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8.buffer;
  }

  /* Loader لـ hls.js يمر عبر CapacitorHttp الأصلي: يتجاوز CORS والخلط http/https
     ويرسل User-Agent/Referer الحقيقيين اللذين يطلبهما مزوّد البث. */
  function CapHlsLoader(config) {
    this.config = config || {};
    this.aborted = false;
  }
  CapHlsLoader.prototype.load = function (context, config, callbacks) {
    var self = this;
    var cap = getCapHttp();
    var now = function () { return (window.performance && performance.now) ? performance.now() : Date.now(); };
    var stats = { aborted: false, loaded: 0, total: 0, retry: 0, trequest: now(), tfirst: 0, tload: 0 };
    this.aborted = false;
    if (!cap && !hasNativeHttp()) { callbacks.onError({ code: 0, text: 'no-native' }, context, null, stats); return; }
    var isBin = context.responseType === 'arraybuffer';
    var headers = { 'Accept': '*/*' };
    var cur = P.curHeaders || {};
    var ua = cleanHeader(cur.ua), rf = cleanHeader(cur.rf);
    if (ua) headers['User-Agent'] = ua;
    if (rf) headers['Referer'] = rf;
    var ctxH = context.headers || {};
    for (var k in ctxH) if (Object.prototype.hasOwnProperty.call(ctxH, k) && ctxH[k] != null) headers[k] = ctxH[k];
    var toMs = (config && config.timeout) || 20000;
    var done = false;
    var timer = setTimeout(function () {
      if (done || self.aborted) return;
      done = true;
      self.aborted = true;
      callbacks.onTimeout(stats, context, null);
    }, toMs);
    function finish() { clearTimeout(timer); done = true; }
    var raw = hasNativeHttp()
      ? nativeGet(context.url, headers, isBin, toMs + 5000)
      : cap.request({ url: context.url, method: 'GET', responseType: isBin ? 'arraybuffer' : 'text', headers: headers });
    raw.then(function (res) {
      if (self.aborted || done) return;
      finish();
      var status = res && res.status != null ? res.status : 0;
      if (status && (status < 200 || status >= 300)) {
        callbacks.onError({ code: status === 404 ? 3 : 2, text: 'HTTP ' + status }, context, res, stats);
        return;
      }
      var out;
      if (isBin) {
        out = bytesFromB64(res.data);
        stats.loaded = stats.total = out.byteLength;
      } else {
        out = typeof res.data === 'string' ? res.data : (res.data == null ? '' : String(res.data));
        stats.loaded = stats.total = out.length;
      }
      stats.tfirst = stats.tload = now();
      callbacks.onSuccess({ url: context.url, data: out }, stats, context, res);
    }, function (e) {
      if (self.aborted || done) return;
      finish();
      callbacks.onError({ code: 0, text: String((e && e.message) || e || 'network') }, context, null, stats);
    });
  };
  CapHlsLoader.prototype.abort = function () { this.aborted = true; };
  CapHlsLoader.prototype.destroy = function () { this.aborted = true; };

  /* ================= quality ================= */

  var QLABEL = { auto: 'تلقائي', high: 'عالية', med: 'متوسطة', low: 'منخفضة', vlow: 'منخفضة جداً' };

  function qPref() {
    var v = 'auto';
    try { v = localStorage.getItem(K.quality) || 'auto'; } catch (e) { /* ignore */ }
    v = String(v || 'auto').toLowerCase();
    if (v === 'hd' || v === 'fhd') v = 'high';
    if (v === 'sd') v = 'med';
    if (v === 'lhd' || v === 'verylow' || v === 'lowest') v = 'vlow';
    return QLABEL[v] ? v : 'auto';
  }

  function levelsSorted(h) {
    var lv = (h && h.levels) || [];
    var idx = [];
    for (var i = 0; i < lv.length; i++) idx.push(i);
    idx.sort(function (a, b) {
      var la = lv[a] || {}, lb = lv[b] || {};
      return ((la.height || 0) * 1e6 + (la.bitrate || 0)) - ((lb.height || 0) * 1e6 + (lb.bitrate || 0));
    });
    return idx;
  }

  function pickLevelByPref(h, pref) {
    var lv = (h && h.levels) || [];
    if (!lv.length) return -1;
    if (pref === 'auto') return -1;
    var idx = levelsSorted(h);
    if (pref === 'high') return idx[idx.length - 1];
    if (pref === 'vlow') return idx[0];
    var target = pref === 'med' ? 576 : 360;
    var best = idx[0], bd = Infinity;
    idx.forEach(function (i) {
      var hh = lv[i].height || 0;
      var d = Math.abs(hh - target);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  function applyQuality() {
    var h = P.hls;
    if (!h) return;
    var pref = P.qpref || 'auto';
    if (pref === 'auto') { try { h.currentLevel = -1; } catch (e) { /* ignore */ } return; }
    if (!h.levels || !h.levels.length) return;
    try { h.currentLevel = pickLevelByPref(h, pref); } catch (e) { /* ignore */ }
  }

  function qualLevelText() {
    var h = P.hls;
    if (!h || !h.levels || !h.levels.length) return '';
    var cur = (typeof h.currentLevel === 'number' && h.currentLevel >= 0) ? h.currentLevel : -1;
    if (cur < 0 && typeof h.loadLevel === 'number' && h.loadLevel >= 0) cur = h.loadLevel;
    if (cur >= 0 && h.levels[cur]) {
      var H = h.levels[cur].height || 0;
      return H ? H + 'p' : (h.levels[cur].name || '');
    }
    return '';
  }

  function updateQualLabel() {
    var el = $('#p-qual-lbl');
    if (!el) return;
    var pref = P.qpref || 'auto';
    if (pref === 'auto') {
      var t = qualLevelText();
      el.textContent = t || 'تلقائي';
    } else {
      el.textContent = QLABEL[pref];
    }
  }

  function setQPref(v) {
    if (!QLABEL[v]) v = 'auto';
    P.qpref = v;
    try { localStorage.setItem(K.quality, v); } catch (e) { /* ignore */ }
    applyQuality();
    updateQualLabel();
    renderQuality();
  }

  function qualOfCat(cat) {
    var m = String(cat || '').match(/(\d{3,4})\s*P/i);
    return m ? parseInt(m[1], 10) : 0;
  }
  function qualWord(p) {
    if (p >= 720) return 'عالية';
    if (p >= 400) return 'متوسطة';
    if (p >= 300) return 'منخفضة';
    return 'منخفضة جداً';
  }

  function twinChannels(ch) {
    if (!ch || !ch.name) return [];
    var nm = norm(ch.name);
    return S.channels.filter(function (c) {
      return c && c.id !== ch.id && c.cat !== ch.cat && norm(c.name) === nm && ((c.streams && c.streams.length > 0) || c.fresh);
    }).sort(function (a, b) { return qualOfCat(b.cat) - qualOfCat(a.cat); });
  }

  function streamLabel(s, i) {
    var k = streamKind(s);
    if (k === 'youtube') return 'يوتيوب';
    if (k === 'web') return (s.q ? String(s.q) + ' — ' : '') + 'صفحة ويب';
    return s.q ? String(s.q) : ('مصدر ' + (i + 1));
  }

  function renderQuality() {
    var box = $('#p-qlist');
    if (!box) return;
    var html = '';
    var h = P.hls;
    var lv = (h && h.levels) || [];
    if (lv.length > 1) {
      html += '<div class="q-sec">جودة الصورة</div>';
      ['auto', 'high', 'med', 'low', 'vlow'].forEach(function (p) {
        var li = p === 'auto' ? -1 : pickLevelByPref(h, p);
        var sub = '';
        if (p !== 'auto' && li >= 0 && lv[li]) {
          sub = (lv[li].height ? lv[li].height + 'p' : '') + (lv[li].bitrate ? ' • ' + Math.round(lv[li].bitrate / 1000) + ' kbps' : '');
        }
        html += '<button class="q-opt' + (P.qpref === p ? ' on' : '') + '" data-q="' + p + '"><span>' + QLABEL[p] + '</span><span class="q-sub">' + esc(sub) + '</span></button>';
      });
      /* الجودات المتاحة فعليًا في بثّ القناة (من قائمة master) — اختيار مباشر لكل جودة */
      html += '<div class="q-sec">الجودات المتاحة</div>';
      levelsSorted(h).forEach(function (i) {
        var L = lv[i] || {};
        var lab = L.height ? (L.height + 'p') : (L.name || ('جودة ' + (i + 1)));
        var det = [];
        if (L.width && L.height) det.push(L.width + '×' + L.height);
        if (L.bitrate) det.push(Math.round(L.bitrate / 1000) + ' kbps');
        var active = (typeof h.currentLevel === 'number' && h.currentLevel === i) ||
          ((!h.currentLevel || h.currentLevel < 0) && h.loadLevel === i);
        html += '<button class="q-opt' + (active ? ' on' : '') + '" data-qlvl="' + i + '"><span>' + esc(lab) + '</span><span class="q-sub">' + esc(det.join(' • ')) + '</span></button>';
      });
    } else if (lv.length === 1) {
      html += '<div class="q-sec">جودة الصورة: ' + esc(lv[0].height ? lv[0].height + 'p' : 'مصدر واحد') + '</div>';
    }
    var twins = twinChannels(P.ch);
    if (twins.length) {
      html += '<div class="q-sec">جودات القناة</div>';
      twins.forEach(function (t) {
        var p = qualOfCat(t.cat);
        var lbl = p ? (qualWord(p) + ' — ' + p + 'P') : t.cat;
        html += '<button class="q-opt" data-qtwin="' + esc(t.id) + '"><span>' + esc(lbl) + '</span><span class="q-sub">' + esc(t.cat) + '</span></button>';
      });
    }
    var streams = curStreams();
    if (streams.length > 1) {
      html += '<div class="q-sec">مصادر البث</div>';
      streams.forEach(function (s, i) {
        var k = streamKind(s);
        html += '<button class="q-opt' + (i === P.si ? ' on' : '') + '" data-qsrc="' + i + '"><span>' + esc(streamLabel(s, i)) + '</span><span class="q-sub">' + (k === 'media' ? 'مباشر' : (k === 'youtube' ? 'يوتيوب' : 'ويب')) + '</span></button>';
      });
    }
    if (!html) html = '<div class="q-empty">لا توجد جودات متعددة متاحة لهذه القناة حالياً.</div>';
    box.innerHTML = html;
  }

  function openQuality() {
    var s = $('#p-qsheet');
    if (!s) return;
    P.qOpen = true;
    s.classList.remove('hidden');
    renderQuality();
  }
  function closeQuality() {
    var s = $('#p-qsheet');
    if (s) s.classList.add('hidden');
    P.qOpen = false;
  }
  function toggleQuality() { if (P.qOpen) closeQuality(); else openQuality(); }

  function hasNativeWeb() {
    try { return !!(window.NujumExt && typeof window.NujumExt.openWeb === 'function'); } catch (e) { return false; }
  }

  function openWeb(st) {
    /* قنوات beIN SPORTS لا تُفتح في WebView ولا متصفح إطلاقًا */
    if (P.ch && isBein(P.ch)) { showErr(BEIN_ERR); return; }
    stopPlayback();
    hideErr();
    setLoading(false);
    P.mode = 'web';
    P.playing = true;
    P.extUrl = st.u;
    var url = embedUrl(st);
    var v = $('#video');
    if (v) v.style.visibility = 'hidden';
    var b = $('#p-ext');
    if (b) b.textContent = (st.t === 4 || /youtube\.com|youtu\.be/i.test(st.u)) ? 'فتح على يوتيوب' : 'فتح في المتصفح';
    /* في تطبيق أندرويد: مشغّل WebView داخلي كامل — لا متصفح خارجي ولا iframe */
    if (hasNativeWeb()) {
      var w0 = $('#p-web'); if (w0) w0.classList.add('hidden');
      if (b) b.classList.add('hidden');
      P.nativeWeb = true;
      try { window.NujumExt.openWeb(url); return; } catch (e) { P.nativeWeb = false; }
    }
    var f = $('#p-frame');
    if (f) f.setAttribute('src', url);
    var w = $('#p-web');
    if (w) w.classList.remove('hidden');
    if (b) b.classList.remove('hidden');
  }

  function hideWeb() {
    var w = $('#p-web');
    if (w) w.classList.add('hidden');
    var f = $('#p-frame');
    if (f) f.removeAttribute('src');
    if (P.nativeWeb) {
      P.nativeWeb = false;
      try { if (window.NujumExt && typeof window.NujumExt.closeWeb === 'function') window.NujumExt.closeWeb(); } catch (e) { /* ignore */ }
    }
    var v = $('#video');
    if (v) v.style.visibility = '';
    P.extUrl = '';
  }

  function openExternal(url) {
    if (P.ch && isBein(P.ch)) return;
    url = safeUrl(url);
    if (!url) return;
    try {
      if (window.NujumExt && typeof window.NujumExt.open === 'function') { window.NujumExt.open(url); return; }
    } catch (e) { /* ignore */ }
    try { window.open(url, '_blank', 'noopener'); } catch (e) { /* ignore */ }
  }

  function looksHls(u) {
    var path = String(u).split('?')[0].toLowerCase();
    if (/\.m3u8?$/.test(path)) return true;
    if (/\.(mp4|webm|mkv|ts|mpegts|flv|mp3|aac)$/.test(path)) return false;
    return true;
  }

  function setLoading(on) {
    var el = $('#p-loading');
    if (el) el.classList.toggle('hidden', !on);
  }
  function showErr(msg) {
    setLoading(false);
    var t = $('#p-error-txt'); if (t) t.textContent = msg;
    var e = $('#p-error'); if (e) e.classList.remove('hidden');
  }
  function hideErr() {
    var e = $('#p-error'); if (e) e.classList.add('hidden');
  }
  function updatePlayIcon() {
    var v = $('#video');
    var ico = $('#p-play-ico');
    if (!ico || !v) return;
    ico.innerHTML = (P.ch && !v.paused && !v.ended) ? '<path d="M8 5v14M16 5v14" stroke-width="3"/>' : '<path d="M8 5v14l11-7z"/>';
  }
  function updateMuteIcon() {
    var v = $('#video');
    var ico = $('#p-mute-ico');
    if (!ico || !v) return;
    ico.innerHTML = v.muted
      ? '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>'
      : '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12"/>';
  }

  function updatePlayerHead() {
    if (!P.ch) return;
    var n = $('#p-name'); if (n) n.textContent = P.ch.name;
    var s = $('#p-sub'); if (s) s.textContent = [P.ch.cat, P.ch.country].filter(Boolean).join(' • ') || 'بث مباشر';
    var l = $('#p-logo'); if (l) l.innerHTML = logoHtml(P.ch.name, P.ch.logo);
    var f = $('#p-fav'); if (f) f.classList.toggle('on', S.favs.has(P.ch.id));
  }

  function renderDrawer() {
    var q = norm(P.drawerQ || '');
    var list = S.channels.filter(function (c) { return !q || c._qn.indexOf(q) !== -1 || norm(c.cat).indexOf(q) !== -1; });
    var title = $('#p-drawer-title');
    if (title) title.textContent = 'القنوات (' + list.length + ')';
    var box = $('#p-drawer-list');
    if (!box) return;
    var shown = list.slice(0, 600);
    var html = shown.map(function (c) {
      return '<button class="d-item' + (P.ch && P.ch.id === c.id ? ' on' : '') + '" data-dch="' + esc(c.id) + '">' +
        '<span class="d-logo">' + logoHtml(c.name, c.logo) + '</span>' +
        '<span class="d-txt"><b>' + esc(c.name) + '</b><span>' + esc([c.cat, c.country].filter(Boolean).join(' • ') || 'قناة') + '</span></span>' +
        '</button>';
    }).join('');
    if (list.length > shown.length) {
      html += '<p class="hint" style="text-align:center">اكتب للبحث للوصول لباقي القنوات (' + (list.length - shown.length) + ')</p>';
    }
    box.innerHTML = html || '<div class="empty" style="padding:24px 8px"><p>لا توجد نتائج</p></div>';
  }

  function openDrawer() {
    var d = $('#p-drawer');
    if (!d) return;
    d.classList.remove('hidden');
    P.drawerOpen = true;
    renderDrawer();
  }
  function closeDrawer() {
    var d = $('#p-drawer');
    if (d) d.classList.add('hidden');
    P.drawerOpen = false;
  }

  function stopPlayback() {
    clearTimeout(P.wd);
    P.wd = null;
    clearTimeout(P.rb);
    P.rb = null;
    if (P.hls) { try { P.hls.destroy(); } catch (e) { /* ignore */ } P.hls = null; }
    if (P.dash) { try { P.dash.reset(); } catch (e) { /* ignore */ } P.dash = null; }
    closeQuality();
    hideWeb();
    var v = $('#video');
    if (v) {
      try { v.pause(); } catch (e) { /* ignore */ }
      v.removeAttribute('src');
      try { v.load(); } catch (e) { /* ignore */ }
    }
  }

  function tryPlay() {
    var v = $('#video');
    if (!v) return;
    try {
      var pr = v.play();
      if (pr && pr.then) pr.then(updatePlayIcon, updatePlayIcon);
    } catch (e) { /* ignore */ }
  }

  function loadStream() {
    stopPlayback();
    hideErr();
    setLoading(true);
    var streams = curStreams();
    if (!streams.length) { showErr(isBein(P.ch) ? BEIN_ERR : 'لا يوجد مصدر بث لهذه القناة'); return; }
    if (P.si >= streams.length) P.si = 0;
    var st = streams[P.si];
    var kind = streamKind(st);
    if (kind === 'web' || kind === 'youtube') {
      if (isBein(P.ch)) { showErr(BEIN_ERR); return; }
      var rk = kind + '|' + mediaUrl(st.u);
      if (canNative() && !_resolveCache[rk]) {
        P.gen++;
        var rg = P.gen;
        P.curGen = rg;
        P.mode = 'resolve';
        P.playing = false;
        setLoading(true);
        resolveStream(st).then(function (m) {
          if (rg !== P.gen || !P.open) return;
          if (m && m.u) {
            _resolveCache[rk] = m;
            var arr = curStreams().slice();
            arr[P.si] = { t: 3, u: m.u, q: m.q || st.q || '', ua: m.ua || '', rf: m.rf || '' };
            P.streams = arr;
            P.webOrig = st;
            loadStream();
            return;
          }
          _resolveCache[rk] = { fail: true };
          setLoading(false);
          openWeb(st);
        }, function () {
          if (rg !== P.gen || !P.open) return;
          _resolveCache[rk] = { fail: true };
          setLoading(false);
          openWeb(st);
        });
        return;
      }
      openWeb(st);
      return;
    }
    var media = mediaUrl(st.u);
    var v = $('#video');

    P.gen++;
    var g = P.gen;
    P.curGen = g;
    P.mediaRec = false;
    P.playing = false;

    function fail() {
      if (g !== P.gen || !P.open) return;
      failStream(g);
    }

    P.wd = setTimeout(function () {
      if (g === P.gen && !P.playing) failStream(g);
    }, 15000);

    var hlsUrl = looksHls(media);
    var dashUrl = /\.mpd(\?|$)/i.test(media);
    if (dashUrl && window.dashjs && window.dashjs.MediaPlayer) {
      P.mode = 'dash';
      var dp = window.dashjs.MediaPlayer().create();
      P.dash = dp;
      try {
        dp.updateSettings({
          streaming: {
            retryAttempts: { MPD: 1, MediaSegment: 1 },
            retryIntervals: { MPD: 1200, MediaSegment: 1200 }
          }
        });
      } catch (e) { /* ignore */ }
      if ((st.ua || st.rf) && typeof dp.addRequestInterceptor === 'function') {
        try {
          dp.addRequestInterceptor(function (req) {
            if (req) {
              req.headers = req.headers || {};
              if (st.rf) req.headers['Referer'] = st.rf;
              if (st.ua) req.headers['User-Agent'] = st.ua;
            }
            return req;
          });
        } catch (e) { /* ignore */ }
      }
      try {
        var DEV = window.dashjs.MediaPlayer.events;
        dp.on(DEV.PLAYBACK_ERROR, function () { if (g !== P.gen || !P.open) return; fail(); });
        dp.on(DEV.STREAM_INITIALIZED, function () { if (g !== P.gen || !P.open) return; tryPlay(); });
      } catch (e) { /* ignore */ }
      dp.initialize(v, media, true);
    } else if (hlsUrl && window.Hls && window.Hls.isSupported()) {
      P.mode = 'hls';
      var cfg = {
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        maxBufferLength: 24,
        startLevel: -1,
        capLevelToPlayerSize: (P.qpref || 'auto') === 'auto',
        manifestLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: 1,
        manifestLoadingRetryDelay: 700,
        levelLoadingTimeOut: 15000,
        levelLoadingMaxRetry: 1,
        fragLoadingTimeOut: 25000,
        fragLoadingMaxRetry: 2,
        fragLoadingRetryDelay: 700
      };
      P.curHeaders = { ua: st.ua || '', rf: st.rf || '' };
      if (canNative()) {
        cfg.loader = CapHlsLoader;
        cfg.fLoader = CapHlsLoader;
        cfg.pLoader = CapHlsLoader;
      }
      if ((st.ua || st.rf) && !canNative()) {
        cfg.xhrSetup = function (xhr) {
          try {
            if (st.rf) xhr.setRequestHeader('Referer', st.rf);
            if (st.ua) xhr.setRequestHeader('User-Agent', st.ua);
          } catch (e) { /* forbidden header in browser */ }
        };
      }
      var hls = new window.Hls(cfg);
      P.hls = hls;
      updateQualLabel();
      if (P.qOpen) renderQuality();
      hls.on(window.Hls.Events.MANIFEST_PARSED, function () {
        if (g !== P.gen) return;
        applyQuality();
        updateQualLabel();
        if (P.qOpen) renderQuality();
        tryPlay();
      });
      if (window.Hls.Events && window.Hls.Events.LEVEL_SWITCHED) {
        hls.on(window.Hls.Events.LEVEL_SWITCHED, function () {
          if (g !== P.gen) return;
          updateQualLabel();
          if (P.qOpen) renderQuality();
        });
      }
      hls.on(window.Hls.Events.ERROR, function (evt, data) {
        if (g !== P.gen) return;
        if (!data || !data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && !P.mediaRec) {
          P.mediaRec = true;
          try { hls.recoverMediaError(); return; } catch (e) { /* fall through */ }
        }
        fail();
      });
      hls.attachMedia(v);
      hls.loadSource(media);
    } else if (hlsUrl && v.canPlayType('application/vnd.apple.mpegurl')) {
      P.mode = 'native';
      v.src = media;
      tryPlay();
    } else {
      P.mode = 'direct';
      v.src = media;
      tryPlay();
    }
  }

  function failStream(g) {
    if (g !== P.gen || !P.open) return;
    P.gen++;
    clearTimeout(P.wd);
    P.wd = null;
    clearTimeout(P.rb);
    P.rb = null;
    setLoading(false);
    if (P.hls) { try { P.hls.destroy(); } catch (e) { /* ignore */ } P.hls = null; }
    if (P.dash) { try { P.dash.reset(); } catch (e) { /* ignore */ } P.dash = null; }
    var v = $('#video');
    if (v) {
      try { v.pause(); } catch (e) { /* ignore */ }
      v.removeAttribute('src');
      try { v.load(); } catch (e) { /* ignore */ }
    }
    var n = curStreams().length;
    if (n > 1 && P.si < n - 1) {
      P.si++;
      loadStream();
      return;
    }
    if (isBein(P.ch)) {
      /* إعادة جلب البث الحيّ من مصدره مرة واحدة (المضيف/الرابط يتغيّر) — بلا أي مشغّل خارجي */
      if (P.ch.yid && canNative() && P.yRetry < 1 && (P.ch.fresh || !(P.ch.streams && P.ch.streams.length))) {
        P.yRetry++;
        var btok = P.reqId;
        var bch = P.ch;
        setLoading(true);
        fetchYacine('/api/channel/' + encodeURIComponent(bch.yid), true).then(function (j) {
          return mapYStreams(j && j.data);
        }).catch(function () { return []; }).then(function (st) {
          if (!P.open || P.reqId !== btok || P.ch !== bch) return;
          st = (st || []).filter(function (x) { return streamKind(x) === 'media'; });
          var fb = (bch.streams || []).filter(function (x) { return streamKind(x) === 'media'; });
          var merged = bch.fresh ? mergeStreams(st, fb) : mergeStreams(fb, st);
          if (merged.length) {
            P.streams = merged;
            P.si = 0;
            P.passes = 0;
            loadStream();
          } else {
            setLoading(false);
            showErr(BEIN_ERR);
          }
        });
        return;
      }
      showErr(BEIN_ERR);
      return;
    }
    if (P.passes < 1) {
      P.passes++;
      P.si = 0;
      loadStream();
      return;
    }
    if (P.webOrig) {
      var wo = P.webOrig;
      P.webOrig = null;
      openWeb(wo);
      return;
    }
    showErr('تعذّر تشغيل «' + (P.ch ? P.ch.name : '') + '» حاليًا. جرّب مصدرًا آخر أو قناة أخرى.');
  }

  function openChannel(ch, list) {
    if (!ch) return;
    P.ch = ch;
    P.list = (list && list.length) ? list : S.channels;
    P.si = 0;
    P.passes = 0;
    P.yRetry = 0;
    P.streams = null;
    P.webOrig = null;
    var token = ++P.reqId;
    if (!P.open) {
      P.open = true;
      var pl = $('#player');
      pl.classList.remove('hidden');
      pl.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
      if (!(history.state && history.state.nlPlayer)) {
        try { history.pushState({ nlPlayer: true }, ''); P.pushed = true; } catch (e) { /* ignore */ }
      }
      requestWake();
    }
    addHistory(ch.id);
    updatePlayerHead();
    updateMuteIcon();
    closeDrawer();
    closeQuality();
    updateQualLabel();
    if (ch.yid && canNative() && !(isBein(ch) && ch.streams && ch.streams.length && !ch.fresh)) {
      stopPlayback();
      hideErr();
      setLoading(true);
      fetchYacine('/api/channel/' + encodeURIComponent(ch.yid), true).then(function (j) {
        return mapYStreams(j && j.data);
      }).catch(function () { return []; }).then(function (st) {
        if (!P.open || P.reqId !== token || P.ch !== ch) return;
        if (isBein(ch)) st = (st || []).filter(function (x) { return streamKind(x) === 'media'; });
        /* ادمج البث الحيّ من الواجهة مع المصادر الاحتياطية المتحقَّق منها في الكتالوج */
        var merged = isBein(ch) ? (ch.fresh ? mergeStreams(st, ch.streams || []) : mergeStreams(ch.streams || [], st)) : mergeStreams(st, ch.streams || []);
        if (merged.length) { P.streams = merged; P.si = 0; }
        loadStream();
      });
    } else {
      loadStream();
    }
  }

  function nextChannel() {
    if (!P.ch) return;
    var list = (P.list && P.list.length) ? P.list : S.channels;
    if (list.length < 2) { toast('لا توجد قناة أخرى في القائمة'); return; }
    var idx = -1;
    for (var i = 0; i < list.length; i++) { if (list[i].id === P.ch.id) { idx = i; break; } }
    var next = list[(idx + 1) % list.length];
    openChannel(next, list);
  }

  function closePlayer(fromPop) {
    if (!P.open) return;
    P.open = false;
    P.gen++;
    stopPlayback();
    closeDrawer();
    var pl = $('#player');
    pl.classList.add('hidden');
    pl.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    releaseWake();
    var fe = document.fullscreenElement || document.webkitFullscreenElement;
    if (fe) {
      var exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) { try { var r = exit.call(document); if (r && r.catch) r.catch(function () {}); } catch (e) { /* ignore */ } }
    }
    P.ch = null;
    P.list = [];
    P.si = 0;
    P.streams = null;
    P.webOrig = null;
    P.yRetry = 0;
    P.reqId++;
    if (!fromPop && P.pushed) {
      P.pushed = false;
      try { history.back(); } catch (e) { /* ignore */ }
    } else {
      P.pushed = false;
    }
    render();
  }

  function requestWake() {
    try {
      if (navigator.wakeLock && !P.wake) {
        navigator.wakeLock.request('screen').then(function (wl) {
          P.wake = wl;
          try { wl.addEventListener('release', function () { P.wake = null; }); } catch (e) { /* ignore */ }
        }).catch(function () {});
      }
    } catch (e) { /* ignore */ }
  }
  function releaseWake() {
    try { if (P.wake) { P.wake.release(); P.wake = null; } } catch (e) { /* ignore */ }
  }

  function toggleFull() {
    var el = $('#player');
    var v = $('#video');
    var isFs = document.fullscreenElement || document.webkitFullscreenElement;
    if (isFs) {
      var exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) { try { var r = exit.call(document); if (r && r.catch) r.catch(function () {}); } catch (e) { /* ignore */ } }
      return;
    }
    if (el.requestFullscreen) {
      el.requestFullscreen().then(function () {
        try { if (screen.orientation && screen.orientation.lock) { var lr = screen.orientation.lock('landscape'); if (lr && lr.catch) lr.catch(function () {}); } } catch (e) { /* ignore */ }
      }).catch(function () {});
    } else if (el.webkitRequestFullscreen) {
      try { el.webkitRequestFullscreen(); } catch (e) { /* ignore */ }
    } else if (v.webkitEnterFullscreen) {
      try { v.webkitEnterFullscreen(); } catch (e) { /* ignore */ }
    }
  }

  function bindPlayer() {
    var extBtn = $('#p-ext');
    if (extBtn) extBtn.addEventListener('click', function () { openExternal(P.extUrl); });
    var v = $('#video');
    if (!v) return;

    v.addEventListener('playing', function () {
      P.playing = true;
      clearTimeout(P.wd);
      P.wd = null;
      clearTimeout(P.rb);
      P.rb = null;
      setLoading(false);
      hideErr();
      P.passes = 0;
      updatePlayIcon();
    });
    v.addEventListener('waiting', function () {
      if (!P.open || !P.ch) return;
      if ($('#p-error').classList.contains('hidden')) setLoading(true);
      P.playing = false;
      clearTimeout(P.rb);
      var g = P.curGen;
      P.rb = setTimeout(function () {
        if (P.open && g === P.gen && g === P.curGen && !P.playing) failStream(P.curGen);
      }, 25000);
    });
    v.addEventListener('play', updatePlayIcon);
    v.addEventListener('pause', updatePlayIcon);
    v.addEventListener('volumechange', updateMuteIcon);
    v.addEventListener('error', function () {
      if (P.open && P.ch && P.mode !== 'hls') failStream(P.curGen);
    });

    $('#p-close').addEventListener('click', function () { closePlayer(false); });
    $('#p-fav').addEventListener('click', function () {
      if (!P.ch) return;
      toggleFav(P.ch.id);
      updatePlayerHead();
      toast(S.favs.has(P.ch.id) ? 'أُضيفت إلى المفضلة' : 'أُزيلت من المفضلة', 1400);
    });
    $('#p-play').addEventListener('click', function () {
      var vid = $('#video');
      if (vid.paused) tryPlay(); else vid.pause();
    });
    $('#p-mute').addEventListener('click', function () {
      var vid = $('#video');
      vid.muted = !vid.muted;
      updateMuteIcon();
    });
    $('#p-reload').addEventListener('click', function () {
      P.passes = 0;
      if (P.si >= curStreams().length) P.si = 0;
      loadStream();
      toast('جاري إعادة التحميل', 1200);
    });
    $('#p-full').addEventListener('click', toggleFull);
    $('#p-list').addEventListener('click', function () {
      if (P.drawerOpen) closeDrawer(); else openDrawer();
    });
    $('#p-drawer-close').addEventListener('click', closeDrawer);
    $('#p-drawer-q').addEventListener('input', function (e) {
      P.drawerQ = e.target.value;
      renderDrawer();
    });
    $('#p-drawer-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-dch]');
      if (!b) return;
      var ch = S.byId.get(b.dataset.dch);
      closeDrawer();
      if (ch) openChannel(ch, S.channels);
    });
    $('#p-retry').addEventListener('click', function () {
      P.passes = 0;
      P.si = 0;
      if (P.ch && isBein(P.ch) && P.ch.yid) { P.yRetry = 0; openChannel(P.ch, P.list || S.channels); return; }
      loadStream();
    });
    $('#p-next-stream').addEventListener('click', function () {
      var n = curStreams().length;
      P.passes = 0;
      if (isBein(P.ch) && P.ch.yid && (P.ch.fresh || !P.ch.streams.length)) { P.yRetry = 0; openChannel(P.ch, P.list || S.channels); return; }
      if (n > 1) P.si = (P.si + 1) % n;
      loadStream();
    });
    $('#p-next-ch').addEventListener('click', nextChannel);

    var qbtn = $('#p-qual');
    if (qbtn) qbtn.addEventListener('click', function () { toggleQuality(); });
    var qclose = $('#p-qclose');
    if (qclose) qclose.addEventListener('click', closeQuality);
    var qlist = $('#p-qlist');
    if (qlist) qlist.addEventListener('click', function (e) {
      var opt = e.target.closest('[data-q],[data-qlvl],[data-qtwin],[data-qsrc]');
      if (!opt) return;
      if (opt.dataset.q) {
        setQPref(opt.dataset.q);
        return;
      }
      if (opt.dataset.qlvl !== undefined && opt.dataset.qlvl !== '') {
        var lvIdx = parseInt(opt.dataset.qlvl, 10);
        if (!isNaN(lvIdx) && P.hls) {
          P.qpref = 'auto';
          try { localStorage.setItem(K.quality, 'auto'); } catch (e) { /* ignore */ }
          try { P.hls.currentLevel = lvIdx; } catch (e) { /* ignore */ }
          updateQualLabel();
          closeQuality();
        }
        return;
      }
      if (opt.dataset.qtwin) {
        var ch = S.byId.get(opt.dataset.qtwin);
        closeQuality();
        if (ch) openChannel(ch, P.list || S.channels);
        return;
      }
      if (opt.dataset.qsrc) {
        var idx = parseInt(opt.dataset.qsrc, 10);
        if (!isNaN(idx)) {
          P.si = idx;
          P.passes = 0;
          closeQuality();
          loadStream();
        }
      }
    });

    /* إغلاق مشغّل الويب الداخلي في أندرويد يعيد إلى قائمة القنوات داخل التطبيق */
    window.__nujumWebClosed = function () {
      if (P.open && P.mode === 'web') closePlayer(false);
    };

    window.addEventListener('popstate', function () {
      if (!P.open) { P.pushed = false; return; }
      if (P.drawerOpen) {
        closeDrawer();
        try { history.pushState({ nlPlayer: true }, ''); P.pushed = true; } catch (e) { /* ignore */ }
        return;
      }
      closePlayer(true);
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && P.open) requestWake();
    });

    document.addEventListener('keydown', function (e) {
      if (!P.open) return;
      var tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') {
        if (e.key === 'Escape') closeDrawer();
        return;
      }
      if (e.key === 'Escape') {
        if (P.drawerOpen) closeDrawer(); else closePlayer(false);
      } else if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        $('#p-play').click();
      } else if (e.key === 'm' || e.key === 'M') {
        $('#p-mute').click();
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFull();
      } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        nextChannel();
      }
    });
  }

  /* ================= boot ================= */

  function bindStatic() {
    $('#tabbar').addEventListener('click', function (e) {
      var b = e.target.closest('.tab');
      if (b) switchView(b.dataset.tab);
    });
    $('#btn-search').addEventListener('click', function () {
      if (S.view !== 'channels') { S.cat = 'all'; switchView('channels'); }
      var q = $('#ch-q');
      if (q) { q.focus(); try { q.setSelectionRange(q.value.length, q.value.length); } catch (e) {} }
    });
    $('#btn-settings').addEventListener('click', function () { switchView('settings'); });
    var view = $('#view');
    view.addEventListener('click', onViewClick);
    view.addEventListener('input', onViewInput);
    bindPlayer();
  }

  function registerSW() {
    try {
      if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) return;
    } catch (e) { /* ignore */ }
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  function hydrateMissing() {
    var chain = Promise.resolve();
    S.sources.slice().forEach(function (src) {
      if (lsRaw(K.srcCache + src.id)) return;
      chain = chain.then(function () {
        return fetchSourceList(src).then(function (list) {
          if (!list.length) return;
          src.count = list.length;
          saveSources();
          lsSet(K.srcCache + src.id, packList(list));
        }).catch(function () {});
      });
    });
    return chain.then(function () {
      rebuildUser();
      rebuildIndex();
      render();
    });
  }

  function boot() {
    P.qpref = qPref();
    applyTheme(currentTheme());
    loadFavs();
    loadHist();
    loadSources();
    bindStatic();
    render();
    loadBuiltin(false).then(function () {
      rebuildUser();
      rebuildIndex();
      S.ready = true;
      render();
      registerSW();
      var missing = false;
      try {
        missing = S.sources.some(function (s) { return !localStorage.getItem(K.srcCache + s.id); });
      } catch (e) { /* ignore */ }
      if (missing) hydrateMissing();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
