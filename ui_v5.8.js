/*
 * NEON TETRIS v5.4-mobile — ui_v5.4.js
 * ---------------------------------------------------------------
 * Canvas rendering, touch / keyboard input, game loop, menus and pages.
 * All game rules live in core_v5.4.js (window.NT.GameCore / GameRunner).
 * Stage 2: sprint mode, TOP 5, statistics, achievements (stores_v5.4.js),
 *          themes + custom theme (themes_v5.4.js), effects (effects_v5.4.js),
 *          sound (audio_v5.4.js, NT.Audio - optional), background image.
 * Public hooks on window.NT.UI:
 *   NT.UI.on(event, fn)   events: newgame, started, outcome, sound, record, gameover, finished,
 *                         abort, finalize(summary, runner) [before saving - stage 3 may set
 *                         summary.replay], summary(summary)
 *   NT.UI.startGame({mode, seed, rules, limits})   classic / sprint / (stage 4) multi
 *   NT.UI.finalizeGame(outcome)   "gameover" / "cleared" / "win" / "aborted" (stats for any mode)
 *   NT.UI.stores, NT.UI.fx, NT.UI.spec.*, NT.UI.openReplay (set by replay_v5.4.js)
 * Stage 3: replays (replay_v5.4.js) - every game is recorded; drawBoardCore is shared with
 *          the replay player like tetris.py draw_board.
 * Stage 4: multiplayer (multi_v5.4.js) plugs in through NT.UI.onGameMenu / onGameKey /
 *          onMultiAgain / openMulti, runner.alive_text / idle_text / match_result and
 *          scheduleResults; settings also keep nickname / multi_rules / custom_rules (tetris.py keys).
 */
(function (global) {
  "use strict";

  var NT = global.NT;
  var ACT = NT.ACT, W = NT.WIDTH, H = NT.HEIGHT;
  var T = NT.Themes, S = NT.Stores;
  var doc = global.document;
  var SPRINT_LINES = NT.SPRINT_LINES;

  var THEMES = T.THEMES, DEFAULT_THEME = T.DEFAULT_THEME, CUSTOM_NAME = T.CUSTOM_NAME;
  var mix = T.mix, lighten = T.lighten, darken = T.darken;
  var th = T.buildTheme(DEFAULT_THEME);

  function num(n) { return Number(n || 0).toLocaleString("en-US"); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function cellColor(v) { return T.cellColor(th, v); }

  // ==========================================================
  // Storage (versioned prefix, every access guarded)
  // ==========================================================
  var PREFIX = "nt54_";
  var storage = new S.Storage(PREFIX);
  var store = {
    get: function (key, def) { return storage.read(key, def); },
    set: function (key, val) { return storage.write(key, val); },
    remove: function (key) { storage.remove(key); }
  };

  // ==========================================================
  // Settings (tetris.py load_settings / save_settings)
  // ==========================================================
  var TOUCH_DEFAULT = { drag: 100, swipe: 250 };          // % of a cell
  var TOUCH_RANGE = { drag: [40, 200], swipe: [120, 500] };
  var settings = {
    keys: Object.assign({}, NT.DEFAULT_KEYS),
    level_mode: true,
    sensitivity: Object.assign({}, NT.DEFAULT_SENS),
    touch: Object.assign({}, TOUCH_DEFAULT),
    theme: DEFAULT_THEME,
    custom_theme: T.defaultCustomTheme(),
    sound: true,
    bgm_on: true,
    bgm_volume: 50,
    sfx_volume: 70,
    fx_particles: true,
    fx_combo: true,
    fx_perfect: true,
    nickname: "",                              // multiplayer (tetris.py nickname / multi_rules / custom_rules)
    multi_rules: NT.sanitizeRules(null),
    custom_rules: null,
    haptic: true,
    wakeLock: true,
    leftHanded: false,
    hardDropGuard: true,
    swipeHardDrop: true,
    bg_opts: {
      fit: "cover", scope: "board",
      pos_x: 0.5, pos_y: 0.5,
      zoom: 1.0, dim: 40,
      share_bg: false, show_opp_bg: false
    }
  };
  var rawSettings = {};

  var DEFAULT_BG_OPTS = {
    fit: "cover", scope: "board",
    pos_x: 0.5, pos_y: 0.5,
    zoom: 1.0, dim: 40,
    share_bg: false, show_opp_bg: false
  };

  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function sanitizeBgOpts(data) {
    var out = Object.assign({}, DEFAULT_BG_OPTS);
    if (!data || typeof data !== "object" || Array.isArray(data)) return out;
    if (data.fit === "cover" || data.fit === "contain") out.fit = data.fit;
    if (data.scope === "board" || data.scope === "screen") out.scope = data.scope;
    if (isNum(data.pos_x)) out.pos_x = clamp(data.pos_x, 0, 1);
    if (isNum(data.pos_y)) out.pos_y = clamp(data.pos_y, 0, 1);
    if (isNum(data.zoom)) out.zoom = clamp(data.zoom, 1, 3);
    if (isNum(data.dim)) out.dim = clamp(Math.round(data.dim), 0, 80);
    if (typeof data.share_bg === "boolean") out.share_bg = data.share_bg;
    if (typeof data.show_opp_bg === "boolean") out.show_opp_bg = data.show_opp_bg;
    return out;
  }

  function computeBgRect(iw, ih, tw, th, opts) {
    iw = Math.max(1, Number(iw) || 1);
    ih = Math.max(1, Number(ih) || 1);
    tw = Math.max(1, Number(tw) || 1);
    th = Math.max(1, Number(th) || 1);
    var o = opts || DEFAULT_BG_OPTS;
    var fit = o.fit === "contain" ? "contain" : "cover";
    var zoom = clamp(isNum(o.zoom) ? o.zoom : 1.0, 1, 3);
    var px = clamp(isNum(o.pos_x) ? o.pos_x : 0.5, 0, 1);
    var py = clamp(isNum(o.pos_y) ? o.pos_y : 0.5, 0, 1);
    var base = fit === "cover" ? Math.max(tw / iw, th / ih) : Math.min(tw / iw, th / ih);
    var dw = iw * base * zoom;
    var dh = ih * base * zoom;
    var dx = (tw - dw) * px;
    var dy = (th - dh) * py;
    return { dx: dx, dy: dy, dw: dw, dh: dh };
  }

  function applyBgDrag(opts, iw, ih, tw, th, deltaX, deltaY) {
    var r = computeBgRect(iw, ih, tw, th, opts);
    var rx = tw - r.dw, ry = th - r.dh;
    if (Math.abs(rx) >= 1) opts.pos_x = clamp((isNum(opts.pos_x) ? opts.pos_x : 0.5) + deltaX / rx, 0, 1);
    if (Math.abs(ry) >= 1) opts.pos_y = clamp((isNum(opts.pos_y) ? opts.pos_y : 0.5) + deltaY / ry, 0, 1);
    return opts;
  }

  function renderBgCanvas(g, img, tw, th, opts, bgHex) {
    var o = sanitizeBgOpts(opts);
    g.fillStyle = bgHex || "#0F1016";
    g.fillRect(0, 0, tw, th);
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var r = computeBgRect(iw, ih, tw, th, o);
    g.drawImage(img, r.dx, r.dy, r.dw, r.dh);
    if (o.dim > 0) {
      g.fillStyle = "rgba(15,16,22," + (o.dim / 100) + ")";
      g.fillRect(0, 0, tw, th);
    }
  }

  NT.BG = {
    DEFAULT_BG_OPTS: DEFAULT_BG_OPTS,
    sanitizeBgOpts: sanitizeBgOpts,
    computeBgRect: computeBgRect,
    applyBgDrag: applyBgDrag,
    renderBgCanvas: renderBgCanvas
  };

  function loadSettings() {
    var data = store.get("settings", null);
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    rawSettings = data;                         // unknown keys are preserved on save
    var merged = Object.assign({}, NT.DEFAULT_KEYS);
    var saved = data.keys;
    if (saved && typeof saved === "object") {
      Object.keys(merged).forEach(function (a) { if (typeof saved[a] === "string") merged[a] = saved[a]; });
    }
    var vals = Object.keys(merged).map(function (k) { return merged[k]; });
    if (new Set(vals).size === vals.length) settings.keys = merged;
    if ("level_mode" in data) settings.level_mode = !!data.level_mode;
    if ("sound" in data) settings.sound = !!data.sound;
    var sens = data.sensitivity;
    if (sens && typeof sens === "object") {
      Object.keys(NT.SENS_RANGE).forEach(function (k) {
        var r = NT.SENS_RANGE[k];
        if (isNum(sens[k])) settings.sensitivity[k] = clamp(Math.trunc(sens[k]), r[0], r[1]);
      });
    }
    var t = data.touch;
    if (t && typeof t === "object") {
      Object.keys(TOUCH_RANGE).forEach(function (k) {
        var r = TOUCH_RANGE[k];
        if (isNum(t[k])) settings.touch[k] = clamp(Math.trunc(t[k]), r[0], r[1]);
      });
    }
    if (T.isThemeName(data.theme)) settings.theme = data.theme;
    settings.custom_theme = T.sanitizeCustom(data.custom_theme);
    ["fx_particles", "fx_combo", "fx_perfect", "bgm_on", "haptic", "wakeLock", "leftHanded", "hardDropGuard", "swipeHardDrop"].forEach(function (k) {
      if (k in data) settings[k] = !!data[k];
    });
    [["bgm_volume", "bgm_volume"], ["sfx_volume", "sfx_volume"]].forEach(function (p) {
      var v = data[p[0]];
      if (isNum(v)) settings[p[1]] = clamp(Math.trunc(v), 0, 100);
    });
    settings.multi_rules = NT.sanitizeRules(data.multi_rules);
    var cr = data.custom_rules;
    if (cr && typeof cr === "object" && !Array.isArray(cr)) settings.custom_rules = NT.sanitizeRules(cr);
    if (typeof data.nickname === "string" && data.nickname.trim()) {
      settings.nickname = Array.from(data.nickname.trim()).slice(0, 20).join("");
    }
    settings.bg_opts = sanitizeBgOpts(data.bg_opts);
  }

  function saveSettings() {
    var data = Object.assign({}, rawSettings, {
      keys: settings.keys,
      level_mode: settings.level_mode,
      sound: settings.sound,
      theme: settings.theme,
      custom_theme: settings.custom_theme,
      fx_particles: settings.fx_particles,
      fx_combo: settings.fx_combo,
      fx_perfect: settings.fx_perfect,
      bgm_on: settings.bgm_on,
      bgm_volume: settings.bgm_volume,
      sfx_volume: settings.sfx_volume,
      sensitivity: settings.sensitivity,
      touch: settings.touch,
      nickname: settings.nickname,
      multi_rules: settings.multi_rules,
      custom_rules: settings.custom_rules,
      haptic: settings.haptic,
      wakeLock: settings.wakeLock,
      leftHanded: settings.leftHanded,
      hardDropGuard: settings.hardDropGuard,
      swipeHardDrop: settings.swipeHardDrop,
      bg_opts: sanitizeBgOpts(settings.bg_opts)
    });
    if (store.set("settings", data)) rawSettings = data;
  }

  // ==========================================================
  // Mobile UX helpers: Haptic, Wake Lock, Left-Handed Layout
  // ==========================================================
  var HAPTIC_MAP = {
    hard_drop: 12,
    clear: 20,
    special: [18, 25, 28],
    attack_in: [35, 30, 35],
    gameover: 60
  };
  function haptic(kind) {
    if (!settings.haptic) return;
    try {
      if (global.navigator && typeof global.navigator.vibrate === "function") {
        var pat = HAPTIC_MAP[kind];
        if (pat) global.navigator.vibrate(pat);
      }
    } catch (e) { /* unsupported on iOS etc. */ }
  }
  NT.haptic = haptic;

  var wakeSentinel = null, wakeWanted = false;
  var WakeLock = {
    acquire: function () {
      wakeWanted = true;
      if (!settings.wakeLock) return;
      try {
        if (global.navigator && global.navigator.wakeLock && typeof global.navigator.wakeLock.request === "function") {
          if (wakeSentinel) return;
          global.navigator.wakeLock.request("screen").then(function (s) {
            wakeSentinel = s;
            s.addEventListener("release", function () { if (wakeSentinel === s) wakeSentinel = null; });
          }).catch(function () { /* ignore permission/battery denials */ });
        }
      } catch (e) { /* ignore */ }
    },
    release: function () {
      wakeWanted = false;
      try {
        if (wakeSentinel) { var s = wakeSentinel; wakeSentinel = null; s.release().catch(function () {}); }
      } catch (e) { /* ignore */ }
    }
  };
  if (doc && doc.addEventListener) {
    doc.addEventListener("visibilitychange", function () {
      if (!doc.hidden && wakeWanted && settings.wakeLock) WakeLock.acquire();
    });
  }
  NT.WakeLock = WakeLock;

  function applyLayoutPrefs() {
    var topEl = doc.getElementById("top");
    if (topEl) topEl.classList.toggle("left-handed", !!settings.leftHanded);
  }

  // ==========================================================
  // Records / stats / achievements + effects + audio
  // ==========================================================
  var scores = new S.ScoreStore(storage);
  var stats = new S.StatsStore(storage);
  var sprint = new S.SprintStore(storage);
  var ach = new S.AchievementStore(storage);
  var ACHS = S.ACHIEVEMENTS;
  var fx = new NT.EffectsManager();

  function syncFxFlags() {
    fx.particles_on = settings.fx_particles;
    fx.combo_on = settings.fx_combo;
    fx.perfect_on = settings.fx_perfect;
  }

  function A() { return NT.Audio || null; }
  function play(name, combo) {
    var a = A();
    if (a && a.play) a.play(name, combo >= 1 ? combo : 0);
  }
  var curTrack = null;
  /** AudioManager.set_track: "menu" / "game" / null (off) */
  function setTrack(track) {
    curTrack = track;
    var a = A();
    if (!a) return;
    if (track) { if (a.startBgm) a.startBgm(track); }
    else if (a.stopBgm) a.stopBgm();
  }
  function syncAudio() {
    var a = A();
    if (!a) return;
    if (a.setSfxVolume) a.setSfxVolume(settings.sfx_volume);
    if (a.setBgmVolume) a.setBgmVolume(settings.bgm_volume);
    if (a.setSfxOn) a.setSfxOn(settings.sound);
    if (a.setBgmOn) a.setBgmOn(settings.bgm_on);
  }

  // ==========================================================
  // Theme / background image
  // ==========================================================
  var bgImg = null;         // decoded background image (settings > 배경화면)
  var bgCanvas = null;      // fitted board canvas or "screen" sentinel
  var bgThumbB64 = "";      // 120x240 JPEG Base64 thumbnail for sharing
  var bgViewW = 0, bgViewH = 0;

  function applyTheme() {
    th = T.buildTheme(settings.theme, settings.custom_theme);
    T.clearCache();
    var s = doc.documentElement.style;
    s.setProperty("--bg", th.C_BG);
    s.setProperty("--panel", th.C_PANEL);
    s.setProperty("--btn", th.C_BTN);
    s.setProperty("--grid", th.C_GRID);
    s.setProperty("--text", th.C_TEXT);
    s.setProperty("--cyan", th.C_CYAN);
    s.setProperty("--pink", th.C_PINK);
    s.setProperty("--dim", mix(th.C_TEXT, th.C_PANEL, 0.45));
    s.setProperty("--dim2", mix(th.C_TEXT, th.C_PANEL, 0.55));
    var meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", th.C_PANEL);
    if (bgImg) rebuildBackground();
    dirty = true;
    if (el && el.board) { draw(); drawSpec(); }
  }

  function encodeBgThumb() {
    if (!bgImg || !settings.bg_opts || !settings.bg_opts.share_bg) return "";
    try {
      var cv = doc.createElement("canvas");
      cv.width = 120; cv.height = 240;
      renderBgCanvas(cv.getContext("2d"), bgImg, 120, 240, settings.bg_opts, th.C_BG);
      var quals = [0.55, 0.42, 0.30];
      for (var i = 0; i < quals.length; i++) {
        var url = cv.toDataURL("image/jpeg", quals[i]);
        var idx = url.indexOf("base64,");
        if (idx >= 0) {
          var b64 = url.slice(idx + 7);
          if (b64.length <= 24576) return b64;
        }
      }
    } catch (e) { /* ignore */ }
    return "";
  }

  function syncShareBg() {
    bgThumbB64 = encodeBgThumb();
    if (NT.UI) NT.UI.bgThumbB64 = bgThumbB64;
    emit("bgchange", bgThumbB64);
  }

  function rebuildBackground() {
    bgCanvas = null;
    settings.bg_opts = sanitizeBgOpts(settings.bg_opts);
    var bgLayer = doc.getElementById("bgLayer");
    if (!bgImg) {
      doc.body.classList.remove("bg-screen");
      if (bgLayer) bgLayer.style.display = "none";
      syncShareBg();
      return;
    }
    var opts = settings.bg_opts;
    if (opts.scope === "screen") {
      doc.body.classList.add("bg-screen");
      if (bgLayer) {
        bgLayer.style.display = "block";
        bgViewW = global.innerWidth || 360;
        bgViewH = global.innerHeight || 640;
        var pw = Math.max(1, Math.round(bgViewW * dpr));
        var ph = Math.max(1, Math.round(bgViewH * dpr));
        if (bgLayer.width !== pw) bgLayer.width = pw;
        if (bgLayer.height !== ph) bgLayer.height = ph;
        renderBgCanvas(bgLayer.getContext("2d"), bgImg, pw, ph, opts, th.C_BG);
      }
      bgCanvas = "screen";
    } else {
      doc.body.classList.remove("bg-screen");
      if (bgLayer) bgLayer.style.display = "none";
      var w = W * cell, h = H * cell;
      var cv = doc.createElement("canvas");
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      renderBgCanvas(cv.getContext("2d"), bgImg, cv.width, cv.height, opts, th.C_BG);
      bgCanvas = cv;
    }
    syncShareBg();
  }

  function loadBackground(dataUrl, done) {
    var img = new Image();
    img.onload = function () {
      bgImg = img;
      rebuildBackground();
      dirty = true;
      if (screen === "settings" && pages && pages.buildSettings) pages.buildSettings();
      if (done) done(true);
    };
    img.onerror = function () { if (done) done(false); };
    img.src = dataUrl;
  }

  /** file -> downscaled JPEG data URL (960x1280 q0.82 -> fallback 640x960 q0.65) */
  function importBackground(file, done) {
    if (!file) return;
    var url;
    try { url = URL.createObjectURL(file); } catch (e) { done(false); return; }
    var img = new Image();
    img.onload = function () {
      try {
        function renderFit(maxW, maxH, qual) {
          var sc = Math.min(1, maxW / img.width, maxH / img.height);
          var cv = doc.createElement("canvas");
          cv.width = Math.max(1, Math.round(img.width * sc));
          cv.height = Math.max(1, Math.round(img.height * sc));
          var cg = cv.getContext("2d");
          cg.fillStyle = "#0F1016";
          cg.fillRect(0, 0, cv.width, cv.height);
          cg.drawImage(img, 0, 0, cv.width, cv.height);
          return cv.toDataURL("image/jpeg", qual);
        }
        var data = renderFit(960, 1280, 0.82);
        var ok = store.set("bg", data);
        if (!ok) {
          var smallData = renderFit(640, 960, 0.65);
          ok = store.set("bg", smallData);
          if (ok) data = smallData;
        }
        URL.revokeObjectURL(url);
        loadBackground(data, function (loaded) { done(loaded, ok); });
      } catch (e) { done(false); }
    };
    img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } done(false); };
    img.src = url;
  }

  // ==========================================================
  // DOM
  // ==========================================================
  function $(id) { return doc.getElementById(id); }
  var el = {};
  ["app", "top", "boardWrap", "board", "fxCv", "side", "spec", "specCv", "specName", "specPrev", "specNext",
   "pv", "nextBox", "holdBox", "nextCv", "holdCv", "statsBox", "vMode", "vScore", "vBest", "vLines", "vLevel",
   "vTime", "vApm", "mini", "kBest", "kLevel", "bTarget", "bSurrender", "mMulti", "mAiVs", "mInstall", "specEmotes", "pauseTitle", "oWatch",
   "bHold", "bSoft", "bCcw", "bPause", "status", "controls", "bLeft", "bRot", "bRight",
   "pgMenu", "pgPause", "pgOver", "pgSettings", "pgView", "settingsBody", "viewBody", "vTitle", "vBack",
   "menuSub", "menuBest", "mClassic", "mLevel", "mSprint", "mPuyo", "mStats", "mAch", "mTheme",
   "mSettings", "pResume", "pRestart", "pMenu", "pauseInfo", "oResult", "oReplay", "oAgain", "oMenu", "overInfo", "overTitle",
   "sBack", "bgFile"].forEach(function (id) { el[id] = $(id); });

  var ctx = el.board.getContext("2d");
  var fctx = el.fxCv.getContext("2d");
  var nctx = el.nextCv.getContext("2d");
  var hctx = el.holdCv.getContext("2d");
  var sctx = el.specCv.getContext("2d");

  // ==========================================================
  // State
  // ==========================================================
  var runner = null;
  var screen = "menu";             // menu / game / settings / stats / results / achievements / themes
  var dirty = true;
  var cell = 24, mcell = 14, scell = 10, dpr = 1;
  var listeners = {};
  var overTimer = null;
  var lastStatus = null, lastScore = null, lastLines = null, lastLevel = null, lastBest = null;
  var lastTime = null, lastApm = null, lastMode = null;
  var fxShown = false;

  // per-game bookkeeping (tetris.py restart / finalize_game)
  var finalized = true, hadPlay = false, scoreRecorded = false, lastRank = null, lastSummary = null;
  var baseMetrics = S.metricsFromStats(stats);
  var achTimer = 0;

  function now() { return global.performance.now(); }
  function emit(name, a, b) {
    (listeners[name] || []).forEach(function (fn) { try { fn(a, b); } catch (e) { console.error(e); } });
  }
  function ended() { return !!(runner && (runner.game_over || runner.finished)); }

  // ==========================================================
  // Drawing (draw_cell / draw_board / draw_mini_piece / draw_gameover)
  // ==========================================================
  function drawCell(g, x1, y1, x2, y2, color) { T.drawCell(g, x1, y1, x2, y2, color, th, dpr); }

  function drawGrid(g, c, color) {
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.beginPath();
    for (var i = 1; i < W; i++) { g.moveTo(i * c + 0.5, 0); g.lineTo(i * c + 0.5, H * c); }
    for (var j = 1; j < H; j++) { g.moveTo(0, j * c + 0.5); g.lineTo(W * c, j * c + 0.5); }
    g.stroke();
  }

  function text(g, s, x, y, color, px, bold) {
    g.font = (bold === false ? "" : "bold ") + Math.max(7, Math.trunc(px)) + "px Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = color;
    g.fillText(s, x, y, W * cell - 8);
  }

  function drawGameOver(g) {
    var c = cell, w = W * c, h = H * c, core = runner.core;
    g.fillStyle = th.C_BG;
    g.fillRect(c * 0.8, h * 0.22, w - c * 1.6, h * 0.56);
    g.strokeStyle = th.C_PINK;
    g.lineWidth = 2;
    g.strokeRect(c * 0.8, h * 0.22, w - c * 1.6, h * 0.56);
    if (runner.mode === "multi") {
      var mr = runner.match_result || null;
      var won = !!(mr && mr.won);
      text(g, won ? "VICTORY!" : "ELIMINATED", w / 2, h * 0.34, won ? th.C_CYAN : th.C_PINK, c * 0.65);
      text(g, mr && mr.text ? mr.text : "결과 대기 중...", w / 2, h * 0.47, th.C_TEXT, c * 0.6);
      text(g, "LINES " + core.lines + "   ATK " + core.stats.attack, w / 2, h * 0.58, th.C_TEXT, c * 0.42, false);
      return;
    }
    if (runner.mode === "sprint") {
      var done = core.finished;
      text(g, done ? "SPRINT CLEAR!" : "FAILED", w / 2, h * 0.32, done ? th.C_CYAN : th.C_PINK, c * 0.65);
      var t = lastSummary ? lastSummary.time_ms : runner.ms();
      text(g, done ? NT.fmtTime(t) : Math.min(core.lines, SPRINT_LINES) + " / " + SPRINT_LINES,
           w / 2, h * 0.43, th.C_TEXT, c * 0.8);
      text(g, "LINES " + core.lines + "   SCORE " + num(core.score), w / 2, h * 0.55, th.C_TEXT, c * 0.42, false);
      var best = sprint.best_ms();
      text(g, best ? "BEST " + NT.fmtTime(best) : "BEST --", w / 2, h * 0.64, th.C_PINK, c * 0.42);
      return;
    }
    text(g, "GAME OVER", w / 2, h * 0.30, th.C_PINK, c * 0.7);
    text(g, "TOP 5", w / 2, h * 0.38, th.C_CYAN, c * 0.45);
    scores.scores.forEach(function (e, i) {
      var hit = i === lastRank;
      text(g, (i + 1) + ".  " + num(e.score), w / 2, h * (0.44 + 0.065 * i),
           hit ? th.C_PINK : th.C_TEXT, c * 0.45, hit);
    });
  }

  /** draw_board: background / grid / stack / line-clear flash / ghost / piece.
   *  The live game and the replay (replay_v5.4.js) share it. anim = [rows, step] or null */
  function drawBoardCore(g, core, c, anim, bg) {
    if (bg === "screen") {
      g.clearRect(0, 0, W * c, H * c);
      g.fillStyle = "rgba(15,16,22,0.25)";
      g.fillRect(0, 0, W * c, H * c);
    } else {
      g.fillStyle = th.C_BG;
      g.fillRect(0, 0, W * c, H * c);
      if (bg) g.drawImage(bg, 0, 0, W * c, H * c);
    }
    drawGrid(g, c, bg ? (th.C_GRID_IMG || "#4A4F73") : th.C_GRID);
    if (!core) return;

    for (var y = 0; y < H; y++) {
      var row = core.board[y];
      for (var x = 0; x < W; x++) {
        if (row[x]) drawCell(g, x * c + 1, y * c + 1, (x + 1) * c - 1, (y + 1) * c - 1, cellColor(row[x]));
      }
    }

    if (anim) {
      g.fillStyle = anim[1] % 2 ? "#FFFFFF" : th.C_CYAN;
      anim[0].forEach(function (ry) {
        for (var x = 0; x < W; x++) g.fillRect(x * c + 1, ry * c + 1, c - 2, c - 2);
      });
    }

    if (core.active && !core.game_over) {
      var color = th.COLORS[core.piece_index];
      var gy = core.ghost_y();
      var shape = core.shape, r, col;
      if (gy !== core.y && core.show_ghost) {
        g.save();
        g.strokeStyle = color;
        g.lineWidth = 2;
        g.setLineDash([3, 3]);
        for (r = 0; r < shape.length; r++) for (col = 0; col < shape[r].length; col++) {
          if (shape[r][col] && gy + r >= 0) {
            g.strokeRect((core.x + col) * c + 3, (gy + r) * c + 3, c - 6, c - 6);
          }
        }
        g.restore();
      }
      for (r = 0; r < shape.length; r++) for (col = 0; col < shape[r].length; col++) {
        if (shape[r][col] && core.y + r >= 0) {
          var px = core.x + col, py = core.y + r;
          drawCell(g, px * c + 1, py * c + 1, (px + 1) * c - 1, (py + 1) * c - 1, color);
        }
      }
    }
  }

  /** incoming garbage gauge (multiplayer) */
  function drawGauge(g, core, c) {
    if (core.incoming > 0) {
      var n = Math.min(core.incoming, H);
      g.fillStyle = "#FF3B3B";
      g.fillRect(W * c - 7, (H - n) * c, 5, n * c);
      g.strokeStyle = "#FFB0B0";
      g.strokeRect(W * c - 7 + 0.5, (H - n) * c + 0.5, 4, n * c - 1);
      g.fillStyle = "#FF8080";
      g.font = "bold " + Math.floor(c * 0.45) + "px Arial";
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(String(core.incoming), W * c - 10, (H - n) * c - 8);
    }
  }

  function drawBoard() {
    var g = ctx, c = cell, core = runner ? runner.core : null;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoardCore(g, core, c, runner && runner.animating ? [runner.clearing, runner.anim_step] : null, bgCanvas);
    if (!core) return;
    drawGauge(g, core, c);

    // overlays
    if (ended()) { drawGameOver(g); return; }
    var t = null, tcol = th.C_CYAN, size = 0.77;
    if (runner.counting) { t = runner.count_text; size = 1.5; }
    else if (runner.paused) t = "PAUSED";
    else if (!runner.started) t = "READY";
    if (t) {
      g.font = "bold " + Math.floor(c * size) + "px Arial, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineWidth = 4;
      g.strokeStyle = th.C_BG;
      g.strokeText(t, W * c / 2, H * c / 2);
      g.fillStyle = tcol;
      g.fillText(t, W * c / 2, H * c / 2);
    }
  }

  function drawMini(g, index, w, h, y0, bs, dim) {
    var shape = NT.TIGHT[index];
    var color = dim ? "#444455" : th.COLORS[index];
    var ox = Math.floor((w - shape[0].length * bs) / 2);
    var oy = y0 + Math.floor((h - shape.length * bs) / 2);
    for (var r = 0; r < shape.length; r++) for (var c = 0; c < shape[r].length; c++) {
      if (shape[r][c]) {
        var x1 = ox + c * bs, y1 = oy + r * bs;
        drawCell(g, x1 + 1, y1 + 1, x1 + bs - 1, y1 + bs - 1, color);
      }
    }
  }

  function drawPreviews() {
    var core = runner ? runner.core : null;
    var nw = el.nextCv.width / dpr, nh = el.nextCv.height / dpr;
    nctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    nctx.clearRect(0, 0, nw, nh);
    var hw = el.holdCv.width / dpr, hh = el.holdCv.height / dpr;
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.clearRect(0, 0, hw, hh);
    if (!core) return;
    var slot = nh / NT.NEXT_COUNT;
    core.queue.slice(0, NT.NEXT_COUNT).forEach(function (idx, i) {
      drawMini(nctx, idx, nw, slot, Math.round(i * slot), mcell, false);
    });
    if (core.hold_index !== null) drawMini(hctx, core.hold_index, hw, hh, 0, mcell, core.hold_used);
  }

  // ---------------- effects layer ----------------
  var fxLast = 0;
  var FONT = "system-ui, -apple-system, 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";
  function fxFrame(t) {
    var active = fx.active();
    var dt = fxLast ? (t - fxLast) / 1000 : 0;
    fxLast = t;
    if (active) fx.tick(dt);
    if (screen !== "game") return;
    if (active || fxShown) {
      fctx.setTransform(1, 0, 0, 1, 0, 0);
      fctx.clearRect(0, 0, el.fxCv.width, el.fxCv.height);
      fxShown = false;
      if (fx.active()) {
        fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        fx.draw(fctx, cell, th, FONT);
        fxShown = true;
      }
    }
  }

  // ---------------- spectate panel (stage 4 fills the data) ----------------
  var spec = {
    visible: false,
    data: null,          // parsed snapshot (NT.parseBoard) - score is never displayed
    name: "",
    bgImg: null,
    onPrev: null,
    onNext: null,
    show: function (on) {
      spec.visible = !!on;
      el.app.classList.toggle("spec-on", spec.visible);
      layout();
    },
    setBg: function (img) {
      spec.bgImg = img || null;
    },
    set: function (data, name, idx, total) {
      spec.data = data ? NT.parseBoard(data) : null;
      if (name !== undefined) {
        spec.name = name || "";
        var label = spec.name || "👁 상대 화면";
        if (total) label += " (" + idx + "/" + total + ")";
        el.specName.textContent = label;
      }
      drawSpec();
    },
    draw: function () { drawSpec(); }
  };

  function drawSpec() {
    if (!spec.visible) return;
    var g = sctx, c = scell;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = th.C_BG;
    g.fillRect(0, 0, W * c, H * c);
    var d = spec.data;
    if (!d) {
      if (hasOppBg) g.drawImage(spec.bgImg, 0, 0, W * c, H * c);
    drawGrid(g, c, hasOppBg ? (th.C_GRID_IMG || "#4A4F73") : th.C_GRID);
      g.fillStyle = th.C_CYAN;
      g.font = "bold 11px " + getComputedStyle(doc.body).fontFamily;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("대기 중...", W * c / 2, H * c / 2);
      return;
    }
    var hasOppBg = !!(settings.bg_opts && settings.bg_opts.show_opp_bg &&
                      spec.bgImg && spec.bgImg.complete && spec.bgImg.naturalWidth > 0);
    if (d.k === "p") {
      var PW = 6, PH = 12;
      var pc = Math.max(4, Math.floor(Math.min((W * c) / PW, (H * c) / PH)));
      var ox = Math.floor((W * c - PW * pc) / 2), oy = Math.floor((H * c - PH * pc) / 2);
      var PCOL = [null, "#FF3B5C", "#29D4FF", "#38E54D", "#FFD93D", "#9AA3B2"];
      if (hasOppBg) g.drawImage(spec.bgImg, ox, oy, PW * pc, PH * pc);
      g.strokeStyle = hasOppBg ? (th.C_GRID_IMG || th.C_GRID) : th.C_GRID;
      g.lineWidth = 1;
      for (var gx = 0; gx <= PW; gx++) { g.beginPath(); g.moveTo(ox + gx * pc, oy); g.lineTo(ox + gx * pc, oy + PH * pc); g.stroke(); }
      for (var gy = 0; gy <= PH; gy++) { g.beginPath(); g.moveTo(ox, oy + gy * pc); g.lineTo(ox + PW * pc, oy + gy * pc); g.stroke(); }
      function drawPuyoDot(px, py, colIdx) {
        var col = PCOL[colIdx];
        if (!col || py < 0 || py >= PH || px < 0 || px >= PW) return;
        var cx = ox + px * pc + pc / 2, cy = oy + py * pc + pc / 2, rad = Math.max(2, pc * 0.42);
        g.fillStyle = col;
        g.beginPath(); g.arc(cx, cy, rad, 0, Math.PI * 2); g.fill();
        if (colIdx === 5) {
          g.strokeStyle = "#E6E6FF"; g.lineWidth = 1; g.stroke();
        }
      }
      var vis = d.b.slice(PW);
      for (var pi2 = 0; pi2 < vis.length; pi2++) {
        var pv = vis.charCodeAt(pi2) - 48;
        if (pv > 0) drawPuyoDot(pi2 % PW, Math.floor(pi2 / PW), pv);
      }
      if (d.pi >= 11 && d.pi <= 44) {
        var c1 = Math.floor(d.pi / 10), c2 = d.pi % 10;
        var dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
        var dd = dirs[((d.r % 4) + 4) % 4];
        drawPuyoDot(d.x, d.y - 1, c1);
        drawPuyoDot(d.x + dd[0], d.y + dd[1] - 1, c2);
      }
      var incP = Math.max(0, Math.min(d.inc, 30));
      if (incP) {
        var barH = Math.max(3, Math.round((incP / 30) * PH * pc));
        g.fillStyle = "#FF3B3B";
        g.fillRect(ox + PW * pc - 4, oy + PH * pc - barH, 4, barH);
      }
      return;
    }
    if (hasOppBg) g.drawImage(spec.bgImg, 0, 0, W * c, H * c);
    drawGrid(g, c, hasOppBg ? (th.C_GRID_IMG || "#4A4F73") : th.C_GRID);
    for (var i = 0; i < d.b.length; i++) {
      var v = d.b.charCodeAt(i) - 48;
      if (v) {
        var y = Math.floor(i / W), x = i % W;
        drawCell(g, x * c + 1, y * c + 1, (x + 1) * c - 1, (y + 1) * c - 1, cellColor(v));
      }
    }
    if (d.pi >= 0 && d.pi < 7) {
      var shape = NT.SHAPES[d.pi].map(function (r) { return r.slice(); });
      for (var k = 0; k < ((d.r % 4) + 4) % 4; k++) shape = NT.rotateCW(shape);
      for (var r = 0; r < shape.length; r++) for (var col = 0; col < shape[r].length; col++) {
        var yy = d.y + r;
        if (shape[r][col] && yy >= 0) {
          var xx = d.x + col;
          drawCell(g, xx * c + 1, yy * c + 1, (xx + 1) * c - 1, (yy + 1) * c - 1, th.COLORS[d.pi]);
        }
      }
    }
    var n = Math.max(0, Math.min(d.inc, H));
    if (n) { g.fillStyle = "#FF3B3B"; g.fillRect(W * c - 5, (H - n) * c, 4, n * c); }
  }

  function updateTimeLabel() {
    if (!runner) return;
    var ms = runner.ms(), mins = ms / 60000;
    var apm = mins > 0.05 ? runner.core.stats.actions / mins : 0;
    var t = NT.fmtTime(ms);
    if (t !== lastTime) { el.vTime.textContent = t; lastTime = t; }
    var a = String(Math.round(apm));
    if (a !== lastApm) { el.vApm.textContent = a; lastApm = a; }
  }

  function updateLabels() {
    if (!runner) return;
    var core = runner.core, mode = runner.mode;
    var score = num(core.score);
    if (score !== lastScore) { el.vScore.textContent = score; lastScore = score; }
    var title = mode === "sprint" ? "SPRINT" : mode === "multi" ? "VERSUS" : "TETRIS";
    if (title !== lastMode) { el.vMode.textContent = title; lastMode = title; }
    var best, lines;
    if (mode === "sprint") {
      var b = sprint.best_ms();
      best = b ? NT.fmtTime(b) : "--";
      lines = Math.min(core.lines, SPRINT_LINES) + " / " + SPRINT_LINES;
    } else if (mode === "multi") {
      best = runner.alive_text || "-";          // tetris.py: ALIVE n/m  |  LINES n  |  ATK n
      lines = String(core.lines);
    } else {
      best = num(Math.max(scores.best(), core.score));
      lines = String(core.lines);
    }
    if (best !== lastBest) { el.vBest.textContent = best; lastBest = best; }
    if (lines !== lastLines) { el.vLines.textContent = lines; lastLines = lines; }
    var lv = mode === "multi" ? String(core.stats.attack) : runner.level_mode ? String(core.current_level()) : "-";
    if (lv !== lastLevel) { el.vLevel.textContent = lv; lastLevel = lv; }
    var kb = mode === "multi" ? "ALIVE" : "BEST", kl = mode === "multi" ? "ATK" : "LEVEL";
    if (el.kBest.textContent !== kb) el.kBest.textContent = kb;
    if (el.kLevel.textContent !== kl) el.kLevel.textContent = kl;
    var st = runner.status || (runner.started && !ended() ? (runner.idle_text || "게임 진행 중") : "");
    if (st !== lastStatus) { el.status.textContent = st; lastStatus = st; }
    el.bHold.style.opacity = core.hold_used ? "0.45" : "1";
    updateTimeLabel();
  }

  function draw() {
    drawBoard();
    drawPreviews();
    updateLabels();
  }

  // ==========================================================
  // Layout (cell size from the viewport)
  // ==========================================================
  function sizeCanvas(cv, w, h) {
    cv.style.width = w + "px";
    cv.style.height = h + "px";
    var pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (cv.width !== pw) cv.width = pw;
    if (cv.height !== ph) cv.height = ph;
  }

  function layout() {
    var oldCell = cell, oldDpr = dpr;
    dpr = Math.min(3, global.devicePixelRatio || 1);
    var vh = global.innerHeight;
    var ctlH = Math.round(clamp(vh * 0.11, 64, 112));
    doc.documentElement.style.setProperty("--ctl-h", ctlH + "px");

    var tw = el.top.clientWidth, thh = el.top.clientHeight;
    var gap = 8, border = 4;
    var sideMin = clamp(tw * 0.3, 112, 240);
    cell = Math.floor(Math.min((tw - gap - border - sideMin) / W, (thh - border) / H));
    cell = Math.max(8, cell);
    var bw = cell * W, bh = cell * H;
    sizeCanvas(el.board, bw, bh);
    sizeCanvas(el.fxCv, bw, bh);
    fxShown = true;

    var avail = tw - gap - border - bw;
    var wide = tw > thh * 1.15 && avail > 260;
    var sideW, colW, sideH;
    el.side.classList.toggle("wide", wide);
    if (wide) {
      var cols = spec.visible ? 3 : 2;
      colW = Math.floor(clamp((avail - 6 * (cols - 1)) / cols, 100, 220));
      sideW = colW * cols + 6 * (cols - 1);
      sideH = thh;
      doc.documentElement.style.setProperty("--colw", colW + "px");
    } else {
      sideW = Math.floor(clamp(avail, 80, Math.max(sideMin, cell * 6.5)));
      colW = sideW;
      sideH = spec.visible ? thh : bh + border;
    }
    el.side.style.width = sideW + "px";
    el.side.style.maxHeight = thh + "px";
    var inner = colW - 12;                                // panel border + padding

    var m = Math.floor(Math.min(cell * 0.8, inner / 4.6));
    var s = Math.floor(Math.min((colW - 16) / W, (sideH - 50) / H));
    for (var guard = 0; guard < 60; guard++) {
      if (spec.visible) sizeCanvas(el.specCv, s * W, s * H);
      sizeCanvas(el.nextCv, inner, Math.round(m * 2.6) * NT.NEXT_COUNT);
      sizeCanvas(el.holdCv, inner, Math.round(m * 2.6));
      if (el.side.scrollHeight <= sideH + 1 || m <= 6) break;
      if (spec.visible && s > 6 && (s >= m || guard % 2)) s--;
      else m--;
    }
    mcell = m;
    scell = s;
    var screenResize = !!(bgImg && settings.bg_opts && settings.bg_opts.scope === "screen" &&
                          (bgViewW !== global.innerWidth || bgViewH !== global.innerHeight));
    if (oldCell !== cell || oldDpr !== dpr || !bgCanvas || screenResize) rebuildBackground();
    dirty = true;
    draw();
    drawSpec();
  }

  var layoutQueued = false;
  function queueLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    global.requestAnimationFrame(function () { layoutQueued = false; layout(); });
  }

  // ==========================================================
  // Results bookkeeping (record_score / check_achievements / finalize_game)
  // ==========================================================
  /** classic score -> TOP 5 (once per game; sprint scores never mix in) */
  function recordScore() {
    if (!runner || runner.mode !== "classic") return;
    if (scoreRecorded || runner.core.score <= 0) return;
    scoreRecorded = true;
    lastRank = scores.add(runner.core.score, S.today());
  }

  function checkAchievements() {
    if (!runner || finalized) return;
    var m = S.combineMetrics(baseMetrics, S.sessionMetrics(runner.core, runner.mode, runner.ms()));
    var nw = ach.evaluate(m);
    nw.forEach(function (a) { fx.toast(a[1], a[2]); play("achieve"); });
  }

  /** save the game's result to stats / sprint records / achievements (once per game) */
  function finalizeGame(outcome) {
    if (!runner || finalized || !hadPlay) return null;
    var c = runner.core;
    finalized = true;
    var pieces = c.stats.pieces.reduce(function (a, b) { return a + b; }, 0);
    if (outcome === "aborted" && pieces === 0) return null;
    runner.clock.stop();
    var timeMs = runner.ms();
    var mins = Math.max(timeMs / 60000, 1e-6);
    var st = Object.assign({}, c.stats);
    st.pieces = c.stats.pieces.slice();
    var summary = {
      mode: runner.mode, outcome: outcome, date: S.nowStamp(),
      time_ms: timeMs, score: c.score, lines: c.lines, level: c.current_level(),
      apm: st.actions / mins, ppm: c.lines / mins,
      stats: st, pieces_total: pieces, record: null, replay: null, new_ach: []
    };
    try {
      emit("finalize", summary, runner);          // stage 3: replay saving sets summary.replay
      if (outcome === "cleared") {
        summary.record = sprint.add({ time_ms: timeMs, date: summary.date, apm: S.round1(summary.apm),
                                      lines: c.lines, pieces: pieces, replay: summary.replay });
      }
      stats.add_game(summary);
      var nw = ach.evaluate(S.metricsFromStats(stats));
      summary.new_ach = nw.map(function (a) { return a[1]; });
      nw.forEach(function (a) { fx.toast(a[1], a[2]); });
      if (nw.length) play("achieve");
      baseMetrics = S.metricsFromStats(stats);
    } catch (e) {
      console.warn("[경고] 결과 저장 중 오류 (게임은 계속됩니다): " + e);
    }
    lastSummary = summary;
    emit("summary", summary, runner);
    return summary;
  }

  // ==========================================================
  // Game control
  // ==========================================================
  var pendingCombo = 0;
  function hookRunner(r) {
    r.on("change", function () { dirty = true; });
    r.on("paused", function () { if (screen === "game") showPage("pgPause"); fillPause(); });
    r.on("started", function () { hadPlay = true; emit("started", r); });
    r.on("outcome", function (o) {
      // after_lock: sound -> effects -> achievements
      play(NT.outcomeSound(o), o.combo >= 1 ? o.combo : 0);
      fx.on_outcome(o, cell, th);
      if (o.pc || o.tspin || o.cleared >= 4) haptic("special");
      else if (o.cleared > 0) haptic("clear");
      if (o.game_over) haptic("gameover");
      checkAchievements();
      emit("outcome", o, r);
    });
    r.on("sound", function (name) {
      if (name === "rotate" || name === "hold" || name === "garbage" || name === "attack") play(name);
      emit("sound", name, r);
    });
    r.on("gameover", function () { if (r === runner) onGameOver(); emit("gameover", r); });
    r.on("finished", function () { if (r === runner) onSprintFinished(); emit("finished", r); });
    r.on("record", function (ms, code) { emit("record", ms, code); });
  }

  function scheduleResults(delay) {
    clearTimeout(overTimer);
    overTimer = setTimeout(showLastResults, delay);
  }

  /** end_game (classic game over / sprint failed) */
  function onGameOver() {
    recordScore();
    finalizeGame("gameover");
    if (runner.mode === "multi") {
      play("gameover");
      setTrack(null);
      dirty = true;
      return;                                   // stage 4 shows its own result
    }
    if (runner.mode === "sprint") {
      runner.status = "실패! " + Math.min(runner.core.lines, SPRINT_LINES) + "/" + SPRINT_LINES + "줄";
    } else {
      runner.status = lastRank === 0 ? "게임 오버! 🎉 신기록!" : "게임 오버!";
    }
    play("gameover");
    setTrack(null);
    dirty = true;
    scheduleResults(1500);
  }

  /** finish_sprint (40 lines) */
  function onSprintFinished() {
    var summary = finalizeGame("cleared");
    var t = summary ? summary.time_ms : runner.ms();
    var kind = summary ? summary.record : null;
    if (kind) {
      runner.status = "🎉 NEW RECORD!  " + NT.fmtTime(t);
      fx.record(cell, th);
      play("record");
    } else {
      runner.status = "완주!  " + NT.fmtTime(t);
      play("levelup");
    }
    setTrack(null);
    dirty = true;
    scheduleResults(kind ? 3200 : 1600);
  }

  function startGame(opts) {
    opts = opts || {};
    clearTimeout(overTimer);
    if (runner) {
      recordScore();                 // the unfinished game's score still counts (classic only)
      finalizeGame("aborted");
      emit("abort", runner);
    }
    runner = new NT.GameRunner({
      mode: opts.mode || "classic",
      seed: opts.seed,
      levelMode: settings.level_mode,
      sens: settings.sensitivity,
      rules: opts.rules,
      limits: opts.limits,
      now: now()
    });
    hookRunner(runner);
    finalized = false; hadPlay = false; scoreRecorded = false; lastRank = null; lastSummary = null;
    baseMetrics = S.metricsFromStats(stats);
    fx.clear();
    lastStatus = lastScore = lastLines = lastLevel = lastBest = lastTime = lastApm = lastMode = null;
    emit("newgame", runner);
    gotoGame();
    runner.start_game(now());
    dirty = true;
    return runner;
  }

  function gameInProgress(mode) {
    return runner && (!mode || runner.mode === mode) && runner.started && !ended();
  }

  /** start_mode: resume the same mode if a game is in progress, else a new game */
  function startMode(mode) {
    if (gameInProgress(mode)) {
      gotoGame();
      if (runner.paused) { showPage("pgPause"); fillPause(); }
      return;
    }
    startGame({ mode: mode });
  }

  function gotoGame() {
    WakeLock.acquire();
    clearTimeout(overTimer);
    screen = "game";
    hidePages();
    setTrack(ended() ? null : "game");
    fxShown = true;
    queueLayout();
  }

  function resumeGame() {
    if (!runner) return;
    hidePages();
    screen = "game";
    if (runner.paused || !runner.started) runner.start_game(now());
    dirty = true;
  }

  function leaveGame() {
    clearTimeout(overTimer);
    if (!runner) return;
    if (runner.mode === "multi") runner.releaseAll();     // a versus game never pauses (tetris.py pause())
    else runner.leave_screen(now());
  }

  /** the game screen's ☰ menu (tetris.py go_menu): multiplayer leaves the match / room first */
  function gameMenu() {
    if (NT.UI.onGameMenu) NT.UI.onGameMenu();
    goMenu();
  }

  function goMenu() {
    WakeLock.release();
    if (screen === "game") leaveGame();
    clearTimeout(overTimer);
    screen = "menu";
    refreshMenu();
    showPage("pgMenu");
    setTrack("menu");
  }

  function fillPause() {
    if (!runner) return;
    var core = runner.core;
    el.pauseTitle.textContent = "PAUSED";
    el.pRestart.style.display = "";
    el.pMenu.textContent = "☰ 메뉴";
    el.pauseInfo.innerHTML = resRows([
      ["SCORE", num(core.score)],
      ["LINES", runner.mode === "sprint" ? Math.min(core.lines, SPRINT_LINES) + " / " + SPRINT_LINES : core.lines],
      ["LEVEL", runner.level_mode ? core.current_level() : "-"],
      ["TIME", NT.fmtTime(runner.ms())]
    ]);
  }

  /** versus: Ⅱ / Esc show this instead of pausing (the match goes on; ☰ = leave = eliminated) */
  function showMatchCard() {
    if (!runner) return;
    var core = runner.core;
    el.pauseTitle.textContent = "VERSUS";
    el.pauseInfo.innerHTML = resRows([
      ["ALIVE", esc(runner.alive_text || "-")],
      ["LINES", core.lines],
      ["ATK", core.stats.attack],
      ["TIME", NT.fmtTime(runner.ms())]
    ]) + '<span class="warn">대전은 멈추지 않아요. 지금 나가면 탈락(패배) 처리돼요.</span>';
    el.pRestart.style.display = "none";
    el.pMenu.textContent = "☰ 나가기 (탈락 처리)";
    showPage("pgPause");
  }

  function resRows(rows) {
    return rows.map(function (r) {
      return '<span class="k">' + r[0] + '</span><span class="v">' + r[1] + "</span>";
    }).join("");
  }

  /** small post-game card (Ⅱ / board tap after the game ended) */
  function showOverCard() {
    if (!runner || !ended()) return;
    clearTimeout(overTimer);
    var core = runner.core, ms = lastSummary ? lastSummary.time_ms : runner.ms(), mins = ms / 60000;
    var sprintMode = runner.mode === "sprint", multi = runner.mode === "multi";
    var mr = multi ? runner.match_result : null;
    el.overTitle.textContent = multi ? (mr && mr.won ? "VICTORY!" : "ELIMINATED")
      : sprintMode ? (core.finished ? "SPRINT CLEAR!" : "SPRINT FAILED") : "GAME OVER";
    el.overTitle.style.color = (sprintMode && core.finished) || (mr && mr.won) ? "var(--cyan)" : "var(--pink)";
    el.overInfo.innerHTML = resRows([
      multi ? ["순위", esc(mr && mr.text ? mr.text : "결과 대기 중...")] : ["SCORE", num(core.score)],
      ["LINES", core.lines],
      multi ? ["ATK", core.stats.attack] : ["LEVEL", runner.level_mode ? core.current_level() : "-"],
      ["TIME", NT.fmtTime(ms)],
      ["APM", mins > 0.05 ? Math.round(core.stats.actions / mins) : 0]
    ]);
    el.oAgain.textContent = multi ? "대기실로 (다음 판)" : "다시 하기";
    el.oWatch.style.display = multi && spec.visible ? "" : "none";
    el.oResult.style.display = lastSummary ? "" : "none";
    el.oReplay.style.display = lastSummary && lastSummary.replay && NT.UI.openReplay ? "" : "none";
    showPage("pgOver");
  }

  // ==========================================================
  // Pages
  // ==========================================================
  var PAGES = ["pgMenu", "pgPause", "pgOver", "pgSettings", "pgView"];
  function hidePages() {
    PAGES.forEach(function (p) { el[p].classList.remove("show"); });
    doc.body.classList.remove("on-page");
  }
  function showPage(id) {
    hidePages();
    el[id].classList.add("show");
    if (id !== "pgPause") doc.body.classList.add("on-page");
    if (id === "pgView" || id === "pgSettings" || id === "pgMenu") el[id].scrollTop = 0;
  }

  function refreshMenu() {
    el.mClassic.textContent = "일반 모드" + (gameInProgress("classic") ? " (이어하기)" : "");
    el.mSprint.textContent = "스프린트 모드 (40줄)" + (gameInProgress("sprint") ? " (이어하기)" : "");
    el.mLevel.textContent = "레벨업 모드: " + (settings.level_mode ? "ON" : "OFF");
    el.menuSub.textContent = "v" + NT.VERSION + " · " + (settings.level_mode
      ? "레벨업 모드: 줄을 지울수록 빨라져요." : "클래식 모드: 속도 고정.");
    var best = sprint.best_ms();
    el.menuBest.textContent = "BEST " + num(scores.best()) + "   |   SPRINT " + (best ? NT.fmtTime(best) : "--") +
      "   |   🏆 " + ach.count() + "/" + ACHS.length;
  }

  function setLevelMode(on) {
    settings.level_mode = !!on;
    if (runner) runner.setLevelMode(settings.level_mode);
    saveSettings();
    refreshMenu();
  }

  // ---------------- generic page builder helpers ----------------
  function mk(tag, cls, txt, parent) {
    var d = doc.createElement(tag);
    if (cls) d.className = cls;
    if (txt !== undefined && txt !== null) d.textContent = txt;
    if (parent) parent.appendChild(d);
    return d;
  }
  function section(parent, t) { return mk("div", "sec", t, parent); }
  function kvRows(parent, rows, small) {
    var g = mk("div", "kv" + (small ? " small" : ""), null, parent);
    rows.forEach(function (r) {
      mk("span", "k", r[0], g);
      mk("span", "v", String(r[1]), g);
    });
    return g;
  }
  function plain(parent, t) { return mk("div", "plain", t, parent); }
  function pieceBars(parent, counts) {
    var top = Math.max.apply(null, counts.concat([0])) || 1;
    counts.forEach(function (n, i) {
      var row = mk("div", "pbar", null, parent);
      var nm = mk("span", "pn", NT.PIECE_NAMES[i], row);
      nm.style.color = th.COLORS[i];
      var bar = mk("span", "pt", null, row);
      var f = mk("span", "pf", null, bar);
      f.style.width = (n / top * 100) + "%";
      f.style.background = th.COLORS[i];
      mk("span", "pc", num(n), row);
    });
  }
  function btn(parent, label, fn, cls) {
    var b = mk("button", "btn" + (cls ? " " + cls : ""), label, parent);
    b.addEventListener("click", fn);
    return b;
  }

  var viewBack = null;
  /** open_page for the generic view page */
  function openView(name, title, backText, backFn) {
    if (screen === "game") leaveGame();
    clearTimeout(overTimer);
    screen = name;
    el.vTitle.textContent = title;
    el.vBack.textContent = backText || "← 메뉴";
    viewBack = backFn || goMenu;
    el.viewBody.innerHTML = "";
    showPage("pgView");
    setTrack("menu");
    return el.viewBody;
  }

  // ---------------- subpages module (ui_pages_v5.8.js) ----------------
  var pages = NT.createUIPages({
    doc: doc, el: el, T: T, S: S,
    W: W, SPRINT_LINES: SPRINT_LINES, ACT: ACT,
    THEMES: THEMES, CUSTOM_NAME: CUSTOM_NAME, DEFAULT_THEME: DEFAULT_THEME,
    ACHS: ACHS, TOUCH_DEFAULT: TOUCH_DEFAULT, TOUCH_RANGE: TOUCH_RANGE,
    mk: mk, section: section, kvRows: kvRows, plain: plain,
    pieceBars: pieceBars, btn: btn, openView: openView,
    num: num, clamp: clamp,
    settings: settings, saveSettings: saveSettings,
    scores: scores, stats: stats, sprint: sprint, ach: ach,
    A: A, play: play, setTrack: setTrack, syncFxFlags: syncFxFlags,
    haptic: haptic, WakeLock: WakeLock, applyLayoutPrefs: applyLayoutPrefs,
    applyTheme: applyTheme, setLevelMode: setLevelMode, importBackground: importBackground,
    getScreen: function () { return screen; },
    setScreen: function (s) { screen = s; },
    getRunner: function () { return runner; },
    getLastSummary: function () { return lastSummary; },
    getLastRank: function () { return lastRank; },
    getDpr: function () { return dpr; },
    clearOverTimer: function () { overTimer = null; },
    leaveGame: leaveGame, gotoGame: gotoGame, goMenu: goMenu,
    showPage: showPage, fillPause: fillPause, showOverCard: showOverCard,
    gameInProgress: gameInProgress, ended: ended, startGame: startGame,
    clearBg: function () { bgImg = null; store.remove("bg"); rebuildBackground(); dirty = true; },
    getBgImg: function () { return bgImg; },
    rebuildBackground: rebuildBackground,
    syncShareBg: syncShareBg,
    renderBgCanvas: renderBgCanvas,
    applyBgDrag: applyBgDrag,
    sanitizeBgOpts: sanitizeBgOpts,
    getTheme: function () { return th; }
  });
  var openStats = pages.openStats;
  var showLastResults = pages.showLastResults;
  var openResults = pages.openResults;
  var playAgain = pages.playAgain;
  var openAchievements = pages.openAchievements;
  var openThemes = pages.openThemes;
  var setTheme = pages.setTheme;
  var openSettings = pages.openSettings;
  var closeSettings = pages.closeSettings;
  var onBgFile = pages.onBgFile;

  // ==========================================================
  // Keyboard (same default keys as tetris.py)
  // ==========================================================
  function keysym(e) {
    var code = e.code || "";
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (code === "Space" || e.key === " ") return "space";
    if (code === "ShiftLeft") return "shift_l";
    if (code === "ShiftRight") return "shift_r";
    var k = e.key || "";
    var map = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
                Escape: "escape", Enter: "return", Tab: "tab", Shift: "shift_l" };
    if (map[k]) return map[k];
    return k.toLowerCase();
  }

  function actionOf(key) {
    if (key === "shift_l" || key === "shift_r") return ACT.HOLD;
    for (var a in settings.keys) if (settings.keys[a] === key) return a;
    return null;
  }

  function onKeyDown(e) {
    var ae = doc.activeElement;
    if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) return;
    var key = keysym(e);
    if (pages.handleKeyBind(e, key)) return;
    if (key === "escape") {
      e.preventDefault();
      if (screen === "settings") closeSettings();
      else if (screen === "game") {
        if (el.pgPause.classList.contains("show")) resumeGame();
        else if (el.pgOver.classList.contains("show")) gameMenu();
        else if (ended()) showOverCard();
        else if (runner && runner.mode === "multi") showMatchCard();
        else if (runner) runner.pause(now());
      } else if (screen === "lobby" || screen === "waiting") (viewBack || goMenu)();
      else if (screen !== "menu") goMenu();
      return;
    }
    if (screen !== "game" || !runner) return;
    if (!el.pgPause.classList.contains("show") && !el.pgOver.classList.contains("show") &&
        NT.UI.onGameKey && NT.UI.onGameKey(key)) { e.preventDefault(); return; }   // versus: Tab / V
    var action = actionOf(key);
    if (action === null) return;
    e.preventDefault();
    if (e.repeat) return;
    if (el.pgPause.classList.contains("show") || el.pgOver.classList.contains("show")) {
      if (action === ACT.PAUSE && el.pgPause.classList.contains("show")) resumeGame();
      return;
    }
    runner.press("k:" + key, action, now());
    dirty = true;
  }

  function onKeyUp(e) {
    if (!runner) return;
    runner.release("k:" + keysym(e), now());
  }

  // ==========================================================
  // Touch: buttons + board gestures
  // ==========================================================
  function bindHold(b, keyId, action) {
    var pid = null;
    b.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      try { b.setPointerCapture(pid); } catch (err) { /* ignore */ }
      b.classList.add("on");
      if (runner && screen === "game") { runner.press(keyId, action, now()); dirty = true; }
    });
    function up(e) {
      if (pid === null || (e && e.pointerId !== pid)) return;
      pid = null;
      b.classList.remove("on");
      if (runner) runner.release(keyId, now());
    }
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("lostpointercapture", up);
  }

  function bindTap(b, fn) {
    b.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      b.classList.add("on");
      fn();
    });
    function off() { b.classList.remove("on"); }
    b.addEventListener("pointerup", off);
    b.addEventListener("pointercancel", off);
    b.addEventListener("pointerleave", off);
  }

  var lastHardDropAt = 0;
  function act(action) {
    if (action === ACT.HARD) {
      var ts = now();
      if (settings.hardDropGuard && ts - lastHardDropAt < 140) return;
      lastHardDropAt = ts;
      haptic("hard_drop");
    }
    if (runner && screen === "game") { runner.action(action, now()); dirty = true; }
  }

  // board gestures
  var gest = null;
  function onBoardDown(e) {
    e.preventDefault();
    if (gest || screen !== "game") return;
    if (ended()) { showOverCard(); return; }
    try { el.boardWrap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    gest = { id: e.pointerId, x0: e.clientX, y0: e.clientY, ax: e.clientX, t0: now(),
             steps: 0, dropped: false, maxd: 0 };
  }
  function onBoardMove(e) {
    if (!gest || e.pointerId !== gest.id) return;
    e.preventDefault();
    var dxT = e.clientX - gest.x0, dyT = e.clientY - gest.y0;
    gest.maxd = Math.max(gest.maxd, Math.hypot(dxT, dyT));
    if (gest.dropped) return;
    var swipe = cell * settings.touch.swipe / 100;
    if (settings.swipeHardDrop && gest.steps === 0 && dyT > swipe && dyT > Math.abs(dxT) * 2) {
      gest.dropped = true;
      act(ACT.HARD);
      return;
    }
    if (Math.abs(dyT) > Math.abs(dxT) * 1.5 && gest.steps === 0) return;  // mostly vertical so far
    var step = Math.max(6, cell * settings.touch.drag / 100);
    var dx = e.clientX - gest.ax;
    while (Math.abs(dx) >= step) {
      var dir = dx > 0 ? 1 : -1;
      act(dir > 0 ? ACT.RIGHT : ACT.LEFT);
      gest.ax += dir * step;
      gest.steps++;
      dx = e.clientX - gest.ax;
    }
  }
  function onBoardUp(e) {
    if (!gest || e.pointerId !== gest.id) return;
    var g = gest;
    gest = null;
    if (e.type !== "pointerup") return;
    var slop = Math.max(10, cell * 0.4);
    if (!g.dropped && g.steps === 0 && g.maxd < slop && now() - g.t0 < 350) act(ACT.CW);
  }

  // ==========================================================
  // Loop (requestAnimationFrame)
  // ==========================================================
  var lastFrame = 0;
  function frame(t) {
    var n = now();
    if (runner && screen === "game") runner.update(n);
    // hud_tick: 1s achievement check (survival time etc.) while playing
    if (runner && screen === "game" && runner.started && !runner.paused && !ended()) {
      achTimer += lastFrame ? n - lastFrame : 0;
      if (achTimer >= 1000) { achTimer = 0; checkAchievements(); }
      updateTimeLabel();
    }
    lastFrame = n;
    if (dirty && screen === "game") { dirty = false; draw(); }
    fxFrame(n);
    global.requestAnimationFrame(frame);
  }

  // ==========================================================
  // Init
  // ==========================================================
  function init() {
    loadSettings();
    applyTheme();
    syncFxFlags();
    syncAudio();
    var bg = store.get("bg", null);
    if (typeof bg === "string" && /^data:image\//.test(bg)) loadBackground(bg);

    // game buttons
    bindHold(el.bLeft, "t:left", ACT.LEFT);
    bindHold(el.bRight, "t:right", ACT.RIGHT);
    bindHold(el.bSoft, "t:soft", ACT.SOFT);
    bindTap(el.bRot, function () { act(ACT.CW); });
    bindTap(el.bCcw, function () { act(ACT.CCW); });
    bindTap(el.bHold, function () { act(ACT.HOLD); });
    bindTap(el.bPause, function () {
      if (!runner || screen !== "game") return;
      if (ended()) showOverCard();
      else if (runner.mode === "multi") showMatchCard();
      else runner.pause(now());
    });
    bindTap(el.bTarget, function () { if (NT.UI.onTarget) NT.UI.onTarget(); });
    if (el.bSurrender) bindTap(el.bSurrender, function () { if (NT.UI.onSurrender) NT.UI.onSurrender(); });
    bindTap(el.specPrev, function () { if (spec.onPrev) spec.onPrev(); });
    bindTap(el.specNext, function () { if (spec.onNext) spec.onNext(); });

    el.boardWrap.addEventListener("pointerdown", onBoardDown);
    el.boardWrap.addEventListener("pointermove", onBoardMove);
    el.boardWrap.addEventListener("pointerup", onBoardUp);
    el.boardWrap.addEventListener("pointercancel", onBoardUp);

    // pages
    el.mClassic.addEventListener("click", function () { startMode("classic"); });
    el.mSprint.addEventListener("click", function () { startMode("sprint"); });
    if (el.mPuyo) el.mPuyo.addEventListener("click", function () { if (NT.PuyoUI) NT.PuyoUI.startSingle(); });
    el.mLevel.addEventListener("click", function () { setLevelMode(!settings.level_mode); });
    el.mStats.addEventListener("click", function () { openStats("classic"); });
    el.mAch.addEventListener("click", openAchievements);
    el.mTheme.addEventListener("click", function () { openThemes(null); });
    el.mSettings.addEventListener("click", openSettings);
    el.mMulti.addEventListener("click", function () { if (NT.UI.openMulti) NT.UI.openMulti(); });
    if (el.mAiVs) el.mAiVs.addEventListener("click", function () { if (NT.UI.openAiVs) NT.UI.openAiVs(); });
    applyLayoutPrefs();
    el.pResume.addEventListener("click", resumeGame);
    el.pRestart.addEventListener("click", function () { startGame({ mode: runner ? runner.mode : "classic" }); });
    el.pMenu.addEventListener("click", gameMenu);
    el.oResult.addEventListener("click", function () { if (lastSummary) openResults(lastSummary); });
    el.oReplay.addEventListener("click", function () {      // replay_last
      if (lastSummary && lastSummary.replay && NT.UI.openReplay) NT.UI.openReplay(lastSummary.replay);
    });
    el.oAgain.addEventListener("click", playAgain);
    el.oMenu.addEventListener("click", gameMenu);
    el.oWatch.addEventListener("click", function () { hidePages(); screen = "game"; dirty = true; });
    el.sBack.addEventListener("click", closeSettings);
    el.vBack.addEventListener("click", function () { (viewBack || goMenu)(); });
    el.bgFile.addEventListener("change", onBgFile);

    // keyboard
    global.addEventListener("keydown", onKeyDown);
    global.addEventListener("keyup", onKeyUp);

    // first user gesture -> unlock audio (audio_v5.4.js also listens itself)
    var unlock = function () {
      var a = A();
      if (a && a.init) { a.init(); syncAudio(); setTrack(curTrack); }
      global.removeEventListener("pointerdown", unlock, true);
      global.removeEventListener("keydown", unlock, true);
    };
    global.addEventListener("pointerdown", unlock, true);
    global.addEventListener("keydown", unlock, true);

    // no context menu / selection / pinch
    ["contextmenu", "selectstart", "dragstart", "gesturestart"].forEach(function (t) {
      doc.addEventListener(t, function (e) {
        if (e.target && e.target.closest && e.target.closest("input, textarea")) return;   // text fields (nickname / code)
        e.preventDefault();
      });
    });
    doc.addEventListener("touchmove", function (e) {
      if (!e.target.closest || !e.target.closest(".page")) e.preventDefault();
    }, { passive: false });

    // app hidden / focus lost -> release keys, pause (leave_game_screen)
    doc.addEventListener("visibilitychange", function () {
      if (doc.hidden && runner && screen === "game") {
        if (runner.mode === "multi") { runner.releaseAll(); return; }     // versus never pauses
        runner.leave_screen(now());
        if (runner.paused) { showPage("pgPause"); fillPause(); }
      }
    });
    global.addEventListener("blur", function () { if (runner) runner.releaseAll(); });
    // on_close: the unfinished game still counts (TOP 5 + stats)
    global.addEventListener("pagehide", function () {
      try { recordScore(); finalizeGame("aborted"); saveSettings(); } catch (e) { /* ignore */ }
    });

    global.addEventListener("resize", queueLayout);
    global.addEventListener("orientationchange", queueLayout);
    if (global.visualViewport) global.visualViewport.addEventListener("resize", queueLayout);

    // debug / preview: ?spec=demo shows the spectate panel with a sample board
    if (/[?&]spec=demo\b/.test(global.location.search)) {
      var demo = new NT.GameCore(77, false);
      demo.receive_garbage(0);
      demo.push_garbage(6);
      spec.show(true);
      spec.set(demo.board_snapshot(), "Player_A", 1, 3);
    }

    refreshMenu();
    setTrack("menu");
    layout();
    global.requestAnimationFrame(frame);
  }

  NT.UI = {
    version: "5.10.0",
    themes: THEMES,
    applyTheme: function (name) { if (name !== undefined) setTheme(name); else applyTheme(); },
    get theme() { return th; },
    store: store,
    settings: settings,
    saveSettings: saveSettings,
    stores: { scores: scores, stats: stats, sprint: sprint, ach: ach },
    fx: fx,
    spec: spec,
    on: function (name, fn) { (listeners[name] || (listeners[name] = [])).push(fn); },
    startGame: startGame,
    startMode: startMode,
    finalizeGame: finalizeGame,
    recordScore: recordScore,
    goMenu: goMenu,
    gotoGame: gotoGame,
    openStats: openStats,
    openAchievements: openAchievements,
    openThemes: openThemes,
    openSettings: openSettings,
    openResults: openResults,
    openView: openView,
    setSens: function (k, v) {         // set_sens (used by calib_v5.4.js)
      var r = NT.SENS_RANGE[k];
      settings.sensitivity[k] = clamp(Math.trunc(v), r[0], r[1]);
      if (runner) runner.setSens(settings.sensitivity);
      saveSettings();
    },
    showOverCard: showOverCard,
    showMatchCard: showMatchCard,
    scheduleResults: scheduleResults,
    markDirty: function () { dirty = true; },
    hidePages: hidePages,
    gameMenu: gameMenu,
    openReplay: null,
    onMultiAgain: null,
    onGameMenu: null,          // stage 4: called by the game screen's ☰ (go_menu) before the menu opens
    onGameKey: null,           // stage 4: (key) -> true if handled (Tab = target, V = spectate)
    onTarget: null,            // stage 4: 🎯 button
    openMulti: null,           // stage 4: menu "멀티플레이"
    openAiVs: null,            // v5.8: menu "AI 대전"
    onSurrender: null,         // v5.8: surrender button
    haptic: haptic,
    wakeLock: WakeLock,
    applyLayoutPrefs: applyLayoutPrefs,
    bgThumbB64: "",
    rebuildBackground: rebuildBackground,
    syncShareBg: syncShareBg,
    el: el,
    get cell() { return cell; },
    layout: layout,
    play: play,
    setTrack: setTrack,
    get runner() { return runner; },
    get screen() { return screen; },
    get lastSummary() { return lastSummary; },
    get lastRank() { return lastRank; },
    helpers: { mix: mix, lighten: lighten, darken: darken, drawCell: drawCell, drawGrid: drawGrid,
               drawBoardCore: drawBoardCore, drawGauge: drawGauge, drawMini: drawMini, FONT: FONT },
    get dpr() { return dpr; }
  };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})(window);
