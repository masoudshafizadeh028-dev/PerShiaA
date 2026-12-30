/* اصیل یا جعلی؟ — منطق برنامک ایتا (بدون کتابخانهٔ بیرونی)
 * دادهٔ عمومی: data.js (window.PERSHIAA_EITAA_DATA)
 * کلید جواب فقط در Worker است؛ این صفحه هیچ‌وقت خودش داوری نمی‌کند.
 */
(function () {
  "use strict";

  // ───────────────────────── ثابت‌ها ─────────────────────────

  var DATA = window.PERSHIAA_EITAA_DATA || { meta: {}, rounds: [] };
  var META = DATA.meta || {};
  var ROUNDS = Array.isArray(DATA.rounds) ? DATA.rounds : [];
  var ROUND_BY_NUM = {};
  ROUNDS.forEach(function (r) {
    ROUND_BY_NUM[Number(r.round)] = r;
  });
  var SITE_URL = "https://pershiaa.qd.je/eitaa/";
  var API_DEFAULT = "https://persiaa-eitaa-api.masoudshafizadeh1-60f.workers.dev";
  var STORE_KEY = "pershiaa_eitaa_v1";
  var TIMEZONE = "Asia/Tehran";
  var TYPE_LABELS = META.types || { lexical: "واژهٔ عوض‌شده", real_vs_real: "واقعی در برابر واقعی", cut: "بریدن جمله" };
  var CHOICES = ["a", "b", "dontknow"];
  var FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
  var MOON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8z"/></svg>';
  var SUN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>';

  // ───────────────────────── حالت و ذخیره‌سازی ─────────────────────────

  var state = {
    view: "welcome",
    today: "",
    round: null,
    result: null,
    pending: null,
    submitting: false,
    answerError: "",
    mode: "boot", // live | preview | offline | invalid
    serverReachable: false,
    preview: false,
    user: null,
    error: "",
    modalClose: null,
  };

  var store = loadStore();

  function defaultStore() {
    return { v: 1, days: {}, theme: "auto", welcomed: false };
  }

  function loadStore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var o = raw ? JSON.parse(raw) : null;
      if (o && typeof o === "object") {
        return {
          v: 1,
          days: o.days && typeof o.days === "object" ? o.days : {},
          theme: o.theme === "light" || o.theme === "dark" ? o.theme : "auto",
          welcomed: !!o.welcomed,
        };
      }
    } catch (e) {
      /* localStorage در دسترس نیست → حافظهٔ موقت */
    }
    return defaultStore();
  }

  function saveStore() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) {
      /* بی‌صدا */
    }
  }

  // ───────────────────────── ابزار متن و عدد ─────────────────────────

  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fa(v) {
    return String(v === null || v === undefined ? "" : v).replace(/[0-9]/g, function (d) {
      return FA_DIGITS[Number(d)];
    });
  }

  // ───────────────────────── تاریخ (به وقت تهران) ─────────────────────────

  function tehranDayKey(date) {
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(date);
      var get = function (t) {
        for (var i = 0; i < parts.length; i++) if (parts[i].type === t) return parts[i].value;
        return "";
      };
      var y = get("year");
      var m = get("month");
      var d = get("day");
      if (y && m && d) return y + "-" + m + "-" + d;
    } catch (e) {
      /* افتاد به محاسبهٔ ساده */
    }
    var shifted = new Date(date.getTime() + 3.5 * 3600 * 1000);
    return shifted.toISOString().slice(0, 10);
  }

  function addDays(dayKey, delta) {
    var p = String(dayKey).split("-").map(Number);
    var t = new Date(Date.UTC(p[0], p[1] - 1, p[2]) + delta * 86400000);
    return t.toISOString().slice(0, 10);
  }

  function dayIndexOf(dayKey) {
    var p = String(dayKey).split("-").map(Number);
    var e = String(META.epoch || "2026-12-31").split("-").map(Number);
    return Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(e[0], e[1] - 1, e[2])) / 86400000);
  }

  function localDailyRound(dayKey) {
    var order = Array.isArray(META.order) && META.order.length ? META.order : ROUNDS.map(function (r) { return Number(r.round); });
    if (!order.length) return null;
    var idx = dayIndexOf(dayKey);
    return order[((idx % order.length) + order.length) % order.length];
  }

  // ───────────────────────── SDK ایتا ─────────────────────────

  function sdk() {
    return (window.Eitaa && window.Eitaa.WebApp) || null;
  }

  function inEitaa() {
    var w = sdk();
    return !!(w && typeof w.platform === "string" && w.platform && w.platform !== "unknown");
  }

  function initData() {
    var w = sdk();
    return w && typeof w.initData === "string" ? w.initData : "";
  }

  function sdkReady() {
    var w = sdk();
    if (!w) return;
    try { if (typeof w.ready === "function") w.ready(); } catch (e) {}
    try { if (typeof w.expand === "function") w.expand(); } catch (e) {}
    try {
      if (inEitaa() && w.BackButton && typeof w.BackButton.onClick === "function") w.BackButton.onClick(goBack);
    } catch (e) {}
    try {
      if (inEitaa() && typeof w.onEvent === "function") w.onEvent("themeChanged", applyTheme);
    } catch (e) {}
  }

  function syncBackButton() {
    var w = sdk();
    if (!w || !w.BackButton || !inEitaa()) return;
    try {
      if (state.view === "welcome") w.BackButton.hide();
      else w.BackButton.show();
    } catch (e) {}
  }

  // ───────────────────────── تم ─────────────────────────

  var darkQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function resolveDark() {
    if (store.theme === "dark") return true;
    if (store.theme === "light") return false;
    var w = sdk();
    if (w && (w.colorScheme === "dark" || w.colorScheme === "light")) return w.colorScheme === "dark";
    return !!(darkQuery && darkQuery.matches);
  }

  function applyTheme() {
    var dark = resolveDark();
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#15110f" : "#f4eee3");
    var btn = document.getElementById("btn-theme");
    if (btn) btn.innerHTML = dark ? SUN_SVG : MOON_SVG;
  }

  function toggleTheme() {
    var dark = document.documentElement.getAttribute("data-theme") === "dark";
    store.theme = dark ? "light" : "dark";
    saveStore();
    applyTheme();
  }

  // ───────────────────────── شبکه ─────────────────────────

  function apiBase() {
    try {
      var q = new URLSearchParams(location.search).get("api");
      if (q !== null) return q.replace(/\/+$/, "");
    } catch (e) {}
    if (typeof window.PERSHIAA_EITAA_API_BASE === "string") return window.PERSHIAA_EITAA_API_BASE.replace(/\/+$/, "");
    var h = location.hostname;
    if (location.protocol === "file:" || h === "localhost" || h === "127.0.0.1" || h === "[::1]") return "";
    if (h === "pershiaa.qd.je" || h === "www.pershiaa.qd.je") return API_DEFAULT;
    if (h.indexOf("persiaa-eitaa-api.") === 0 && h.slice(-11) === ".workers.dev") return "";
    return API_DEFAULT;
  }

  function callApi(path, opts) {
    var options = opts || {};
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, options.timeout || 9000) : null;
    var headers = { Accept: "application/json" };
    if (options.body) headers["Content-Type"] = "application/json";
    return fetch(apiBase() + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: ctrl ? ctrl.signal : undefined,
      cache: "no-store",
      credentials: "omit",
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () { return null; })
          .then(function (data) { return { status: res.status, data: data }; });
      })
      .catch(function (err) { return { status: 0, data: null, error: err }; })
      .then(function (out) {
        if (timer) clearTimeout(timer);
        return out;
      });
  }

  // ───────────────────────── کارنامه ─────────────────────────

  function computeStreak(days, today) {
    var cur = days[today];
    if (cur) {
      if (cur.verdict === "wrong") return 1; // زنجیره از امروز، روز ۱
      var n = 1;
      var d = addDays(today, -1);
      while (days[d] && days[d].verdict !== "wrong") {
        n++;
        d = addDays(d, -1);
      }
      return n;
    }
    var y = addDays(today, -1);
    var k = 0;
    while (days[y] && days[y].verdict !== "wrong") {
      k++;
      y = addDays(y, -1);
    }
    return k;
  }

  function computeStats() {
    var days = store.days || {};
    var keys = Object.keys(days).filter(function (k) { return days[k] && typeof days[k] === "object"; });
    var played = keys.length;
    var correct = keys.filter(function (k) { return days[k].verdict === "correct"; }).length;
    return {
      played: played,
      correct: correct,
      accuracy: played ? Math.round((correct / played) * 100) : 0,
      streak: computeStreak(days, state.today),
    };
  }

  // ───────────────────────── نماها: خانه ─────────────────────────

  function currentRound() {
    return ROUND_BY_NUM[Number(state.round)] || null;
  }

  function modeNotice() {
    if (state.mode === "live") return "";
    if (state.mode === "invalid") {
      return '<p class="alert" role="alert">' + esc(state.error || "ورود تأیید نشد؛ برنامک را دوباره از داخل ایتا باز کن.") + "</p>";
    }
    if (state.mode === "offline") {
      return '<p class="notice">سرور در دسترس نیست؛ چالش را می‌بینی ولی ثبت جواب فعلاً ممکن نیست.</p>';
    }
    if (state.preview) {
      return '<p class="notice">حالت پیش‌نمایش: سرور هنوز توکن برنامه را ندارد؛ ثبت جواب و درصد رأی وقتی سرور با توکن راه بیفتد فعال می‌شود.</p>';
    }
    return '<p class="notice">برای ثبت جواب، برنامک را از داخل ایتا باز کن.</p>';
  }

  function welcomeHtml() {
    var rec = store.days[state.today];
    var stats = computeStats();
    var name = state.user && state.user.first_name ? String(state.user.first_name) : "";
    var round = currentRound();
    var chip = round
      ? '<span class="chip accent">' + esc(TYPE_LABELS[round.type] || "چالش روزانه") + " · دور " + fa(round.round) + "</span>"
      : "";
    return (
      '<section class="hero">' +
      '<img class="logo" src="icon.svg" alt="" width="104" height="104">' +
      "<h1>" + esc(META.title || "اصیل یا جعلی؟") + "</h1>" +
      '<p class="tagline">' + esc(META.tagline || "دو جمله؛ کدام‌یک عین حرف منبع است؟") + "</p>" +
      (name ? '<p class="hello">سلام ' + esc(name) + "!</p>" : "") +
      '<div class="badges">' + chip + (state.preview ? '<span class="chip">پیش‌نمایش</span>' : "") + "</div>" +
      "</section>" +
      modeNotice() +
      '<section class="card beats" aria-label="چطور بازی می‌شود">' +
      '<p class="beat"><span class="num">۱</span><span>دو جمله می‌بینی که تقریباً یکی‌اند.</span></p>' +
      '<p class="beat"><span class="num">۲</span><span>فقط یکی عیناً در منبع آمده. واژه‌ای عوض شده، یا بخشی بریده شده.</span></p>' +
      '<p class="beat"><span class="num">۳</span><span>حدس بزن. جواب را با منبع و درصد رأی بقیه می‌بینی.</span></p>' +
      "</section>" +
      '<div class="actions">' +
      '<button class="btn primary" type="button" data-action="start">' + (rec ? "جواب امروز را ببین" : "شروع چالش امروز") + "</button>" +
      '<button class="btn ghost" type="button" data-action="rules">قواعد</button>' +
      "</div>" +
      '<section class="stats card" aria-label="کارنامهٔ من">' +
      "<div><b>" + fa(stats.streak) + "</b><span>روز زنجیره</span></div>" +
      "<div><b>" + fa(stats.played) + "</b><span>روز بازی</span></div>" +
      "<div><b>" + fa(stats.accuracy) + "٪</b><span>پاسخ درست</span></div>" +
      "</section>" +
      '<p class="share-hint" style="text-align:center">یک بازی روزانه برای تمرین دقت در خواندن · ۳۰ ثانیه در روز</p>'
    );
  }

  // ───────────────────────── نماها: قواعد ─────────────────────────

  function rulesHtml() {
    var rec = store.days[state.today];
    return (
      '<h2 class="page-title">قواعد بازی</h2>' +
      '<section class="card"><ol class="rules">' +
      "<li>هر روز یک چالش؛ فقط یک بار می‌شود جواب داد.</li>" +
      "<li>سه گزینه: الف، ب، نمی‌دانم.</li>" +
      "<li>«نمی‌دانم» هم امتیاز دارد.</li>" +
      "<li>جواب درست و منبعش بلافاصله بعد از جوابت می‌آید.</li>" +
      "<li>نسخهٔ دستکاری‌شده فقط در سؤال می‌ماند و هیچ‌وقت در کارت نتیجه نمی‌آید.</li>" +
      "<li>در کارت نتیجه فقط نقل‌قول اصیل، با صفحه و تاریخ، می‌آید.</li>" +
      "<li>اگر یک روز را از دست دادی، زنجیره از همان روز اول دوباره شروع می‌شود؛ مهم نیست، برگرد.</li>" +
      "</ol></section>" +
      '<section class="card">' +
      '<h3 class="subhead" style="margin-top:0">سه نوع چالش</h3>' +
      '<ul class="types-list">' +
      "<li><b>واژهٔ عوض‌شده</b>یک واژه یا یک حرف عوض شده و جمله سر جایش مانده.</li>" +
      "<li><b>واقعی در برابر واقعی</b>هر دو جمله اصیل‌اند؛ باید بگویی هر کدام از کدام صفحه است.</li>" +
      "<li><b>بریدن جمله</b>بخشی از جمله حذف شده؛ کم‌شدن هم دستکاری است.</li>" +
      "</ul>" +
      '<h3 class="subhead">پرسش‌های پرتکرار</h3>' +
      '<dl class="faq">' +
      "<dt>چرا جوابم را زودتر نمی‌گویید؟</dt><dd>چون قرار است خودت حدس بزنی؛ جواب بلافاصله بعد از جوابت، با درصد رأی بقیه می‌آید.</dd>" +
      "<dt>اگر ندانم چه؟</dt><dd>«نمی‌دانم» بزن؛ امتیاز دارد و زنجیره‌ات نمی‌شکند.</dd>" +
      "<dt>از کجا بدانم این جمله واقعاً از منبع است؟</dt><dd>در کارت جواب، صفحهٔ منبع و تاریخش می‌آید؛ می‌توانی خودت به همان صفحه سر بزنی.</dd>" +
      "</dl></section>" +
      '<div class="actions"><button class="btn primary" type="button" data-action="start">' +
      (rec ? "جواب امروز را ببین" : "شروع چالش امروز") +
      "</button></div>"
    );
  }

  // ───────────────────────── نماها: چالش ─────────────────────────

  function choiceLabel(choice, isPages) {
    if (choice === "dontknow") return "نمی‌دانم";
    if (choice === "a") return isPages ? "الف مال صفحهٔ ۱ است" : "الف";
    if (choice === "b") return isPages ? "ب مال صفحهٔ ۱ است" : "ب";
    return "";
  }

  function confirmHtml(round) {
    if (!state.pending) return "";
    var isPages = round.type === "real_vs_real";
    return (
      '<div class="confirm" role="group" aria-label="تأیید جواب">' +
      "<p>جوابت: <b>" + esc(choiceLabel(state.pending, isPages)) + "</b> — فقط یک بار می‌شود جواب داد.</p>" +
      '<div class="row">' +
      '<button class="btn primary" type="button" data-action="confirm"' + (state.submitting ? " disabled" : "") + ">" +
      (state.submitting ? "در حال ثبت…" : "ثبت جواب") + "</button>" +
      '<button class="btn ghost" type="button" data-action="cancel"' + (state.submitting ? " disabled" : "") + ">عوضش کن</button>" +
      "</div></div>"
    );
  }

  function challengeHtml() {
    var round = currentRound();
    if (!round) return '<p class="notice">دادهٔ چالش بارگذاری نشد؛ صفحه را دوباره باز کن.</p>';
    var isPages = round.type === "real_vs_real";
    var pages = Array.isArray(round.pages) ? round.pages : [];
    var notes = round.notes || {};

    function optionCard(letter) {
      var text = round.options && round.options[letter] ? round.options[letter] : "";
      var note = notes[letter] ? '<p class="note">' + esc(notes[letter]) + "</p>" : "";
      var label = letter === "a" ? "الف" : "ب";
      if (isPages) {
        return (
          '<div class="option static" data-letter="' + letter + '">' +
          '<span class="letter" aria-hidden="true">' + label + "</span>" +
          '<p class="quote">' + esc(text) + "</p>" + note +
          "</div>"
        );
      }
      return (
        '<button class="option" type="button" data-action="pick" data-choice="' + letter + '" aria-pressed="' +
        (state.pending === letter ? "true" : "false") + '">' +
        '<span class="letter" aria-hidden="true">' + label + "</span>" +
        '<p class="quote">' + esc(text) + "</p>" + note +
        '<span class="sample-tag">نمونهٔ تمرینی</span>' +
        "</button>"
      );
    }

    function pickButton(choice, text) {
      return (
        '<button class="btn ghost" type="button" data-action="pick" data-choice="' + choice + '" aria-pressed="' +
        (state.pending === choice ? "true" : "false") + '">' + esc(text) + "</button>"
      );
    }

    return (
      '<section class="card q-card">' +
      '<p class="round-meta">' +
      '<span class="chip accent">دور ' + fa(round.round) + " از " + fa(META.total || ROUNDS.length) + "</span>" +
      '<span class="chip">' + esc(TYPE_LABELS[round.type] || "") + "</span>" +
      "</p>" +
      '<h2 class="question">' + esc(round.question) + "</h2>" +
      (isPages && pages.length === 2
        ? '<div class="pages">' +
          '<span class="page-chip"><span class="lbl">صفحهٔ ۱</span><span class="num">' + esc(fa(pages[0])) + "</span></span>" +
          '<span class="page-chip"><span class="lbl">صفحهٔ ۲</span><span class="num">' + esc(fa(pages[1])) + "</span></span>" +
          "</div>"
        : "") +
      '<div class="options" role="group" aria-label="دو گزینه">' + optionCard("a") + optionCard("b") + "</div>" +
      (isPages
        ? '<div class="options" style="margin-top:12px">' +
          pickButton("a", "الف مال صفحهٔ ۱ است") +
          pickButton("b", "ب مال صفحهٔ ۱ است") +
          "</div>"
        : "") +
      '<div class="actions" style="margin-bottom:0">' +
      '<button class="btn ghost" type="button" data-action="pick" data-choice="dontknow" aria-pressed="' +
      (state.pending === "dontknow" ? "true" : "false") + '">نمی‌دانم</button>' +
      "</div>" +
      confirmHtml(round) +
      (state.answerError ? '<p class="alert" role="alert">' + esc(state.answerError) + "</p>" : "") +
      modeNotice() +
      "</section>"
    );
  }

  // ───────────────────────── نماها: نتیجه ─────────────────────────

  function votesHtml(rec) {
    var s = rec.stats;
    if (!s || typeof s !== "object" || !s.total) {
      if (!state.serverReachable) {
        return '<section class="card"><p class="muted" style="margin:0;font-size:.88rem">آمار رأی وقتی سرور در دسترس باشد نمایش داده می‌شود.</p></section>';
      }
      return (
        '<section class="card votes"><h3>رأی بقیه در این دور</h3>' +
        '<p class="muted" style="margin:0;font-size:.88rem">هنوز رأیی ثبت نشده؛ تو اولین نفر باش.</p></section>'
      );
    }
    var rows = [
      ["a", "الف"],
      ["b", "ب"],
      ["dontknow", "نمی‌دانم"],
    ];
    var body = rows
      .map(function (row) {
        var key = row[0];
        var part = s[key] || { count: 0, pct: 0 };
        var pct = Math.max(0, Math.min(100, Number(part.pct) || 0));
        var mine = rec.choice === key ? '<span class="mine">جواب تو</span>' : "";
        return (
          '<div class="bar ' + key + '">' +
          '<span class="lbl">' + row[1] + mine + "</span>" +
          '<span class="track"><span class="fill" style="width:' + pct + '%"></span></span>' +
          '<span class="num"><b>' + fa(part.pct) + "٪</b><small>" + fa(part.count) + " رأی</small></span>" +
          "</div>"
        );
      })
      .join("");
    return (
      '<section class="card votes"><h3>رأی بقیه در این دور <span class="muted" style="font-weight:400">· ' +
      fa(s.total) + " رأی</span></h3>" + body + "</section>"
    );
  }

  function shareHtml(rec) {
    if (rec.type === "cut") return ""; // دور بریدن جمله هرگز در کارت سهمی نمی‌آید
    var hint =
      rec.type === "real_vs_real"
        ? "متن چالش بی‌جواب است؛ هر دو جمله اصیل‌اند و در آن نمی‌آید کدام از کدام صفحه است."
        : "متن چالش بی‌جواب است؛ نسخهٔ دستکاری‌شده در آن نمی‌آید.";
    return (
      '<section class="card">' +
      '<p class="share-hint" style="margin-bottom:10px">' + esc(hint) + "</p>" +
      '<div class="share">' +
      '<button class="btn soft" type="button" data-action="share-challenge">چالش را بفرست</button>' +
      '<button class="btn primary" type="button" data-action="share-result">کارت نتیجه</button>' +
      "</div></section>"
    );
  }

  function resultHtml() {
    var rec = state.result || store.days[state.today];
    if (!rec) return welcomeHtml();
    var round = ROUND_BY_NUM[Number(rec.round)] || {};
    var type = rec.type || round.type || "lexical";
    var verdict = rec.verdict === "correct" || rec.verdict === "wrong" || rec.verdict === "dontknow" ? rec.verdict : rec.correct ? "correct" : "wrong";
    var isPages = type === "real_vs_real";
    var pages = Array.isArray(round.pages) ? round.pages : [];

    var titles = {
      correct: "درست بود.",
      wrong: "این‌بار نشد.",
      dontknow: "«نمی‌دانم» هم امتیاز دارد.",
    };
    var subs = {
      correct: isPages ? "هر دو جمله اصیل‌اند؛ درست تشخیص دادی کدام از کدام صفحه است:" : "این جمله عین صفحه است:",
      wrong: isPages ? "این‌بار نشد. هر دو جمله اصیل‌اند:" : "جمله‌ای که عین صفحه است این بود:",
      dontknow: isPages ? "«نمی‌دانم» هم امتیاز دارد. هر دو جمله اصیل‌اند:" : "جواب را ببین:",
    };
    var badge = verdict === "correct" ? "✓" : verdict === "wrong" ? "✗" : "؟";

    var quotes =
      Array.isArray(rec.quotes) && rec.quotes.length
        ? rec.quotes
        : [{ text: rec.authentic_text, page: rec.page, url: rec.url, date_fa: rec.date_fa, speech: rec.speech }];

    function quoteCard(q) {
      var pageLabel = "";
      if (isPages && pages.length === 2) pageLabel = q.page === pages[0] ? "صفحهٔ ۱" : "صفحهٔ ۲";
      return (
        '<div class="quote-card">' +
        (pageLabel ? '<p class="round-meta" style="margin-bottom:4px"><span class="chip accent">' + pageLabel + "</span></p>" : "") +
        '<p class="quote">' + esc(q.text) + "</p>" +
        '<p class="source">منبع: <b>صفحهٔ ' + esc(fa(q.page)) + "</b> · تاریخ: <b>" + esc(q.date_fa || "—") + "</b></p>" +
        (q.speech ? '<p class="speech">' + esc(q.speech) + "</p>" : "") +
        (q.url
          ? '<a class="link" href="' + esc(q.url) + '" target="_blank" rel="noopener noreferrer" data-action="open-source" data-url="' + esc(q.url) + '">دیدن صفحهٔ منبع</a>'
          : "") +
        "</div>"
      );
    }

    return (
      '<section class="result ' + verdict + '">' +
      '<div class="card">' +
      '<div class="verdict"><span class="verdict-badge" aria-hidden="true">' + badge + "</span><h2>" + esc(titles[verdict]) + "</h2></div>" +
      '<p class="verdict-sub">' + esc(subs[verdict]) + "</p>" +
      quotes.map(quoteCard).join("") +
      '<p class="lesson"><b>این را یادت بماند:</b> ' + esc(rec.lesson || "") + "</p>" +
      "</div>" +
      votesHtml(rec) +
      shareHtml(rec) +
      '<div class="actions"><button class="btn ghost" type="button" data-action="home">صفحهٔ اصلی</button></div>' +
      "</section>"
    );
  }

  // ───────────────────────── اشتراک‌گذاری ─────────────────────────

  function streakLine(rec, streak) {
    if (rec.verdict === "wrong") return "از امروز، روز ۱";
    return fa(streak) + " روز";
  }

  function quoteShareBlock(q) {
    return "«" + q.text + "»\nمنبع: صفحهٔ " + fa(q.page) + " · تاریخ " + (q.date_fa || "—");
  }

  function challengeShareText(rec) {
    if (rec.type === "real_vs_real") {
      return "دو جملهٔ درست از دو سخنرانی؛ کدام جمله از کدام صفحه است؟\nچالش امروز «اصیل یا جعلی؟»: " + SITE_URL;
    }
    return "دو جمله، یکی عین منبع، یکی با یک واژهٔ عوض‌شده. کدام اصیل است؟\nچالش امروز «اصیل یا جعلی؟»: " + SITE_URL;
  }

  function resultShareText(rec) {
    var streak = computeStats().streak;
    var line = "زنجیرهٔ من: " + streakLine(rec, streak);
    if (rec.type === "real_vs_real") {
      var head =
        rec.verdict === "correct"
          ? "امروز تشخیص دادم کدام جمله از کدام صفحه است."
          : rec.verdict === "dontknow"
            ? "امروز «نمی‌دانم» زدم و جواب را دیدم."
            : "امروز اشتباه کردم و یاد گرفتم: هر دو جمله اصیل بودند و باید منبع را شناخت.";
      var qs = Array.isArray(rec.quotes) && rec.quotes.length ? rec.quotes : [];
      return head + "\n" + qs.map(quoteShareBlock).join("\n") + "\n" + line + "\n" + SITE_URL;
    }
    var q = { text: rec.authentic_text, page: rec.page, date_fa: rec.date_fa };
    if (rec.verdict === "correct") return "امروز درست تشخیص دادم.\n" + quoteShareBlock(q) + "\n" + line + "\n" + SITE_URL;
    if (rec.verdict === "dontknow") return "امروز «نمی‌دانم» زدم و جواب را دیدم.\n" + quoteShareBlock(q) + "\n" + line + "\n" + SITE_URL;
    return (
      "امروز اشتباه کردم و یاد گرفتم: " + (rec.lesson || "یک واژه کافی است تا معنا برگردد.") + "\n" +
      quoteShareBlock(q) + "\n" + line + "\n" + SITE_URL
    );
  }

  function share(kind) {
    var rec = state.result || store.days[state.today];
    if (!rec || rec.type === "cut") return;
    var text = kind === "challenge" ? challengeShareText(rec) : resultShareText(rec);
    var url = "https://eitaa.com/share/url?url=" + encodeURIComponent(SITE_URL) + "&text=" + encodeURIComponent(text);
    openExternal(url);
  }

  function openExternal(url) {
    var w = sdk();
    if (inEitaa() && w) {
      try {
        if (typeof w.openEitaaLink === "function" && /^https:\/\/eitaa\.com\//.test(url)) {
          w.openEitaaLink(url);
          return;
        }
        if (typeof w.openLink === "function") {
          w.openLink(url);
          return;
        }
      } catch (e) {}
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // ───────────────────────── پنجرهٔ خوش‌آمد ─────────────────────────

  function showModal(title, text, onClose) {
    var back = document.getElementById("modal");
    if (!back) return;
    var t = document.getElementById("modal-title");
    var p = document.getElementById("modal-text");
    if (t) t.textContent = title;
    if (p) p.textContent = text;
    back.hidden = false;
    state.modalClose = onClose || null;
    var btn = back.querySelector('[data-action="modal-close"]');
    if (btn && btn.focus) btn.focus();
  }

  function closeModal() {
    var back = document.getElementById("modal");
    if (!back || back.hidden) return;
    back.hidden = true;
    var cb = state.modalClose;
    state.modalClose = null;
    if (cb) cb();
  }

  function maybeWelcomePopup() {
    if (store.welcomed) return;
    store.welcomed = true;
    saveStore();
    var title = "خوش آمدی!";
    var message = "هر روز یک چالش ده‌ثانیه‌ای: دو جمله می‌بینی، یکی عین صفحه است و یکی دستکاری شده. کدام؟\n«نمی‌دانم» هم امتیاز دارد.";
    var w = sdk();
    if (inEitaa() && w && typeof w.showPopup === "function") {
      try {
        w.showPopup({ title: title, message: message, buttons: [{ type: "ok" }] });
        return;
      } catch (e) {
        /* افتاد به پنجرهٔ داخلی */
      }
    }
    showModal(title, message);
  }

  // ───────────────────────── ناوبری ─────────────────────────

  function renderView(view) {
    if (view !== "rules" && view !== "challenge" && view !== "result") view = "welcome";
    if (view === "challenge" && store.days[state.today]) view = "result";
    var prev = state.view;
    state.view = view;
    var el = document.getElementById("view");
    var html = view === "rules" ? rulesHtml() : view === "challenge" ? challengeHtml() : view === "result" ? resultHtml() : welcomeHtml();
    if (el) el.innerHTML = html;
    var back = document.getElementById("btn-back");
    if (back) {
      if (state.view === "welcome") back.setAttribute("hidden", "");
      else back.removeAttribute("hidden");
    }
    syncBackButton();
    if (prev !== state.view) window.scrollTo(0, 0);
    if (state.view === "challenge" && state.pending) {
      var c = el ? el.querySelector(".confirm") : null;
      if (c && c.scrollIntoView) {
        try {
          c.scrollIntoView({ block: "nearest", behavior: "smooth" });
        } catch (e) {}
      }
    }
  }

  function navigate(view, opts) {
    var o = opts || {};
    if (view === "challenge" && store.days[state.today]) view = "result";
    state.pending = null;
    state.answerError = "";
    if (!o.fromHistory) {
      var st = { eitaa: view };
      try {
        if (o.replace) history.replaceState(st, "");
        else history.pushState(st, "");
      } catch (e) {}
    }
    renderView(view);
  }

  function goBack() {
    if (state.view === "welcome") return;
    var st = null;
    try {
      st = history.state;
    } catch (e) {}
    if (st && st.eitaa) history.back();
    else navigate("welcome", { replace: true });
  }

  // ───────────────────────── جواب ─────────────────────────

  function answerErrorText(res) {
    if (res.status === 0) return "سرور در دسترس نیست. اتصال را بررسی کن و دوباره امتحان کن.";
    var d = res.data || {};
    if (res.status === 503 && d.preview) return d.error || "سرور در حالت پیش‌نمایش است.";
    if (res.status === 401) return d.error || "ورود تأیید نشد؛ برنامک را دوباره از داخل ایتا باز کن.";
    if (res.status === 409) {
      var dr = d.daily_round;
      return "این دور امروز فعال نیست" + (dr ? " (دور امروز سرور: " + fa(dr) + ")" : "") + "؛ صفحه را دوباره باز کن.";
    }
    return d.error || "ثبت جواب نشد. دوباره امتحان کن.";
  }

  function pick(choice) {
    if (state.submitting) return;
    if (CHOICES.indexOf(choice) === -1) return;
    state.pending = choice;
    state.answerError = "";
    renderView("challenge");
  }

  function cancelPick() {
    if (state.submitting) return;
    state.pending = null;
    state.answerError = "";
    renderView("challenge");
  }

  function confirmAnswer() {
    if (state.submitting || !state.pending) return;
    var choice = state.pending;
    state.submitting = true;
    state.answerError = "";
    renderView("challenge");
    var data = initData();
    if (!data) {
      state.submitting = false;
      state.answerError = state.preview
        ? "سرور در حالت پیش‌نمایش است؛ ثبت جواب وقتی توکن برنامه تنظیم شود فعال می‌شود."
        : "برای ثبت جواب، برنامک را از داخل ایتا باز کن.";
      renderView("challenge");
      return;
    }
    callApi("/api/eitaa/answer", { method: "POST", body: { initData: data, round: state.round, choice: choice } }).then(function (res) {
      state.submitting = false;
      if (res.status === 200 && res.data && res.data.ok) {
        var rec = Object.assign({}, res.data, { ts: Date.now() });
        store.days[state.today] = rec;
        saveStore();
        state.result = rec;
        state.pending = null;
        navigate("result", { replace: true });
        return;
      }
      state.answerError = answerErrorText(res);
      renderView("challenge");
    });
  }

  // ───────────────────────── هم‌گام‌سازی با سرور ─────────────────────────

  function syncServer() {
    return callApi("/api/eitaa/rounds", { timeout: 6000 }).then(function (res) {
      if (res.status === 200 && res.data && res.data.ok) {
        state.serverReachable = true;
        state.preview = !!res.data.preview;
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(res.data.today || ""))) {
          state.today = res.data.today;
          state.round = Number(res.data.daily_round) || localDailyRound(state.today);
          state.result = store.days[state.today] || null;
        }
      } else {
        state.serverReachable = false;
        state.preview = false;
      }
    });
  }

  function verifyUser() {
    var data = initData();
    if (!data) {
      state.mode = state.serverReachable ? "preview" : "offline";
      return Promise.resolve();
    }
    if (!state.serverReachable) {
      state.mode = "offline";
      return Promise.resolve();
    }
    return callApi("/api/eitaa/verify", { method: "POST", body: { initData: data }, timeout: 8000 }).then(function (res) {
      if (res.status === 200 && res.data && res.data.ok) {
        state.mode = "live";
        state.user = res.data.user || null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(res.data.today || "")) && res.data.today !== state.today) {
          state.today = res.data.today;
          state.round = Number(res.data.daily_round) || localDailyRound(state.today);
          state.result = store.days[state.today] || null;
        }
      } else if (res.status === 503 && res.data && res.data.preview) {
        state.mode = "preview";
        state.preview = true;
      } else if (res.status === 401) {
        state.mode = "invalid";
        state.error = (res.data && res.data.error) || "ورود تأیید نشد؛ برنامک را دوباره از داخل ایتا باز کن.";
      } else {
        state.mode = "offline";
      }
    });
  }

  function refreshStats() {
    var rec = state.result;
    if (!rec || !state.serverReachable) return Promise.resolve();
    return callApi("/api/eitaa/stats?round=" + encodeURIComponent(rec.round), { timeout: 6000 }).then(function (res) {
      if (res.status === 200 && res.data && res.data.ok && res.data.stats) {
        var s = res.data.stats;
        if (JSON.stringify(s) !== JSON.stringify(rec.stats || null)) {
          rec.stats = s;
          state.result = rec;
          var stored = store.days[state.today];
          if (stored && String(stored.round) === String(rec.round)) {
            stored.stats = s;
            saveStore();
          }
          if (state.view === "result") renderView("result");
        }
      }
    });
  }

  // ───────────────────────── رویدادها ─────────────────────────

  function onClick(e) {
    var target = e.target && e.target.closest ? e.target.closest("[data-action]") : null;
    if (!target) return;
    var action = target.getAttribute("data-action");
    if (action === "back") {
      e.preventDefault();
      goBack();
    } else if (action === "home") {
      navigate("welcome");
    } else if (action === "rules") {
      navigate("rules");
    } else if (action === "start") {
      navigate(store.days[state.today] ? "result" : "challenge");
    } else if (action === "theme") {
      toggleTheme();
    } else if (action === "pick") {
      pick(target.getAttribute("data-choice"));
    } else if (action === "confirm") {
      confirmAnswer();
    } else if (action === "cancel") {
      cancelPick();
    } else if (action === "share-challenge") {
      share("challenge");
    } else if (action === "share-result") {
      share("result");
    } else if (action === "open-source") {
      if (inEitaa()) {
        e.preventDefault();
        openExternal(target.getAttribute("data-url") || target.getAttribute("href") || "");
      }
    } else if (action === "modal-close") {
      closeModal();
    }
  }

  function boot() {
    state.today = tehranDayKey(new Date());
    state.round = localDailyRound(state.today);
    state.result = store.days[state.today] || null;

    applyTheme();
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeModal();
    });
    var modal = document.getElementById("modal");
    if (modal) {
      modal.addEventListener("click", function (e) {
        if (e.target === modal) closeModal();
      });
    }
    window.addEventListener("popstate", function (e) {
      var target = (e.state && e.state.eitaa) || "welcome";
      navigate(target, { fromHistory: true });
    });
    if (darkQuery && darkQuery.addEventListener) {
      darkQuery.addEventListener("change", function () {
        if (store.theme === "auto") applyTheme();
      });
    }

    var initial = state.result ? "result" : "welcome";
    try {
      history.replaceState({ eitaa: initial }, "");
    } catch (e) {}
    renderView(initial);
    sdkReady();

    syncServer()
      .then(verifyUser)
      .then(function () {
        var view = state.view === "rules" ? "rules" : store.days[state.today] ? "result" : "welcome";
        state.result = store.days[state.today] || null;
        try {
          history.replaceState({ eitaa: view }, "");
        } catch (e) {}
        renderView(view);
        maybeWelcomePopup();
        if (view === "result") return refreshStats();
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
