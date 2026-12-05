/*
 * NEON TETRIS v5.9.0-mobile — ui_pages_v5.8.js
 * ---------------------------------------------------------------
 * Menu subpage builders extracted from ui_v5.8.js:
 *   - 기록 및 통계 (openStats / fillModeStats / fillRecords / fillRecent)
 *   - 결과 상세 통계 (showLastResults / openResults / playAgain)
 *   - 업적 (openAchievements)
 *   - 스킨 및 테마 + 커스텀 편집기 (openThemes / buildCustomEditor / setTheme)
 *   - 설정 페이지 + 키보드 바인딩 + 배경 선택 (openSettings / closeSettings / buildSettings / onBgFile)
 * Loaded before ui_v5.8.js; instantiated via NT.createUIPages(ctx).
 */
(function (global) {
  "use strict";

  var NT = global.NT || (global.NT = {});

  NT.createUIPages = function (c) {
    var doc = c.doc, el = c.el, T = c.T, S = c.S;
    var W = c.W, SPRINT_LINES = c.SPRINT_LINES, ACT = c.ACT;
    var THEMES = c.THEMES, CUSTOM_NAME = c.CUSTOM_NAME, DEFAULT_THEME = c.DEFAULT_THEME;
    var ACHS = c.ACHS, TOUCH_DEFAULT = c.TOUCH_DEFAULT, TOUCH_RANGE = c.TOUCH_RANGE;
    var mk = c.mk, section = c.section, kvRows = c.kvRows, plain = c.plain;
    var pieceBars = c.pieceBars, btn = c.btn, openView = c.openView;
    var num = c.num, clamp = c.clamp;
    var settings = c.settings, saveSettings = c.saveSettings;
    var scores = c.scores, stats = c.stats, sprint = c.sprint, ach = c.ach;
    var A = c.A, play = c.play, setTrack = c.setTrack, syncFxFlags = c.syncFxFlags;
    var haptic = c.haptic, WakeLock = c.WakeLock, applyLayoutPrefs = c.applyLayoutPrefs;
    var applyTheme = c.applyTheme, setLevelMode = c.setLevelMode;

    var settingsFrom = "menu";
    var waitingKey = null;
    var bgNote = "";
    var KEY_ACTIONS = [ACT.LEFT, ACT.RIGHT, ACT.SOFT, ACT.CW, ACT.CCW, ACT.HARD, ACT.HOLD, ACT.PAUSE];

    // ---------------- 기록 및 통계 ----------------
    function openStats(tab) {
      tab = tab || "classic";
      var body = openView("stats", "기록 및 통계");
      var tabs = mk("div", "tabs", null, body);
      [["classic", "일반 모드"], ["sprint", "스프린트"], ["multi", "멀티"],
       ["records", "기록"], ["recent", "최근 플레이"]].forEach(function (p) {
        var b = btn(tabs, p[1], function () { openStats(p[0]); }, "tab");
        if (p[0] === tab) b.classList.add("on");
      });
      var inner = mk("div", "vinner", null, body);
      if (tab === "classic" || tab === "sprint" || tab === "multi") fillModeStats(inner, tab);
      else if (tab === "records") fillRecords(inner);
      else fillRecent(inner);
    }

    function statSections(inner, t) {
      section(inner, "줄 삭제");
      kvRows(inner, [["싱글", t.singles], ["더블", t.doubles], ["트리플", t.triples], ["테트리스", t.tetrises],
                     ["퍼펙트 클리어", t.pcs], ["최고 콤보", t.max_combo], ["최고 Back-to-Back 연속", t.max_b2b]]);
      section(inner, "T-스핀");
      kvRows(inner, [["T-스핀 (정식)", t.tspin],
                     ["  └ 싱글 / 더블 / 트리플", t.tspin_single + " / " + t.tspin_double + " / " + t.tspin_triple],
                     ["  └ 0줄", t.tspin_zero], ["T-스핀 미니", t.tspin_mini]]);
      section(inner, "드롭");
      kvRows(inner, [["총 드롭 거리 (칸)", num(t.drop_dist)], ["소프트 드롭 (칸)", num(t.soft_drops)],
                     ["하드 드롭 (회)", num(t.hard_drops)]]);
      section(inner, "블록별 사용 횟수");
      pieceBars(inner, t.pieces);
    }

    function fillModeStats(inner, mode) {
      var t = stats.totals(mode);
      var mins = t.play_time_ms / 60000;
      var apm = mins > 0 ? t.actions / mins : 0, ppm = mins > 0 ? t.lines / mins : 0;
      section(inner, "요약");
      var rows = [["플레이한 판 수", num(t.games)]];
      if (mode === "sprint") {
        rows.push(["완주 / 실패 / 중단", t.finished + " / " + t.fails + " / " + t.aborted],
                  ["최고 기록", t.best_time_ms ? NT.fmtTime(t.best_time_ms) : "--"],
                  ["기록 갱신 횟수", t.records_broken]);
      } else if (mode === "multi") {
        rows.push(["승리 / 탈락 / 중단", t.wins + " / " + t.fails + " / " + t.aborted],
                  ["누적 공격 (줄)", num(t.attack)]);
      } else {
        rows.push(["게임 오버 / 중단", t.fails + " / " + t.aborted], ["최고 점수", num(t.best_score)]);
      }
      rows.push(["총 플레이 시간", S.fmtDur(t.play_time_ms)], ["누적 점수", num(t.score_total)],
                ["삭제한 줄 수", num(t.lines)], ["평균 APM (분당 행동)", apm.toFixed(1)],
                ["평균 PPM (분당 삭제 줄)", ppm.toFixed(1)]);
      kvRows(inner, rows);
      statSections(inner, t);
    }

    function fillRecords(inner) {
      section(inner, "일반 모드 TOP 5");
      if (scores.scores.length) {
        kvRows(inner, scores.scores.map(function (e, i) { return [(i + 1) + "위   " + e.date, num(e.score) + "점"]; }));
      } else plain(inner, "아직 기록이 없어요.");
      section(inner, "스프린트 최고 기록 (빠른 순)");
      if (sprint.best.length) {
        kvRows(inner, sprint.best.map(function (e, i) {
          return [(i + 1) + "위   " + String(e.date || "").slice(0, 16) + "   APM " + (e.apm === undefined ? 0 : e.apm),
                  NT.fmtTime(e.time_ms)];
        }));
      } else plain(inner, "아직 완주 기록이 없어요.");
      section(inner, "스프린트 최근 기록 (시간순)");
      if (sprint.recent.length) {
        kvRows(inner, sprint.recent.map(function (e) { return [String(e.date || "").slice(0, 16), NT.fmtTime(e.time_ms)]; }));
      } else plain(inner, "-");
    }

    function fillRecent(inner) {
      section(inner, "최근 플레이 (최대 " + S.MAX_HISTORY + "판 보관)");
      var hist = stats.data.history.slice().reverse().slice(0, 40);
      if (!hist.length) { plain(inner, "아직 플레이 기록이 없어요."); return; }
      var names = { cleared: "완주", gameover: "게임오버", aborted: "중단", win: "승리" };
      kvRows(inner, hist.map(function (h) {
        var mode = h.mode === "sprint" ? "스프린트" : h.mode === "multi" ? "멀티" : "일반";
        var val = (h.mode === "sprint" && h.outcome === "cleared") ? NT.fmtTime(h.time_ms)
          : num(h.score) + "점 · " + (h.lines || 0) + "줄";
        return [String(h.date === undefined ? "" : h.date).slice(0, 16) + "  " + mode + "  " + (names[h.outcome] || ""), val];
      }), true);
    }

    // ---------------- 결과 (상세 통계) ----------------
    function showLastResults() {
      c.clearOverTimer();
      var lastSummary = c.getLastSummary();
      if (lastSummary) openResults(lastSummary);
      else if (c.ended() && c.getScreen() === "game") c.showOverCard();
    }

    function openResults(s) {
      var sprintMode = s.mode === "sprint", title;
      if (s.mode === "multi") title = s.outcome === "win" ? "VICTORY!" : "ELIMINATED";
      else if (s.outcome === "cleared") title = "SPRINT CLEAR!";
      else if (s.outcome === "gameover") title = sprintMode ? "SPRINT FAILED" : "GAME OVER";
      else title = "PLAY RESULT";
      var body = openView("results", title, "← 게임", function () { if (c.getRunner()) c.gotoGame(); else c.goMenu(); });

      if (s.record) mk("div", "big gold", s.record === "broken" ? "🎉 NEW RECORD!" : "🎉 첫 완주 기록!", body);
      if (sprintMode && s.outcome === "cleared") mk("div", "huge cyan", NT.fmtTime(s.time_ms), body);
      else if (sprintMode) mk("div", "huge pink", Math.min(s.lines, SPRINT_LINES) + " / " + SPRINT_LINES + " 줄", body);
      else if (s.mode === "multi") {
        var total = (s.ranking || []).length;
        mk("div", "huge " + (s.outcome === "win" ? "cyan" : "pink"), s.rank ? s.rank + "위 / " + total + "명" : "결과 집계 중", body);
      } else {
        mk("div", "huge cyan", num(s.score), body);
        if (c.getLastRank() === 0 && s.outcome === "gameover") mk("div", "big pink small", "🎉 TOP 5 신기록!", body);
      }

      var inner = mk("div", "vinner", null, body);
      var st = s.stats;
      section(inner, "요약");
      kvRows(inner, [["총 플레이 시간", NT.fmtTime(s.time_ms)], ["총 점수", num(s.score)],
                     ["삭제한 줄 수", String(s.lines)], ["평균 APM (분당 행동)", s.apm.toFixed(1)],
                     ["PPM (분당 삭제 줄)", s.ppm.toFixed(1)]]);
      statSections(inner, st);
      if (s.new_ach && s.new_ach.length) {
        section(inner, "🏆 새로 달성한 업적");
        s.new_ach.forEach(function (n) { mk("div", "plain cyan b", "• " + n, inner); });
      }
      if (s.mode === "multi") {
        section(inner, "대전");
        kvRows(inner, [["누적 공격 (줄)", st.attack]]);
        if (s.ranking && s.ranking.length) {
          section(inner, "순위");
          kvRows(inner, s.ranking.map(function (n, i) { return [(i + 1) + "위", n]; }));
        }
      }
      if (sprintMode && sprint.best.length) {
        section(inner, "스프린트 순위");
        kvRows(inner, sprint.best.slice(0, 5).map(function (e, i) {
          return [(i + 1) + "위   " + String(e.date || "").slice(0, 16), NT.fmtTime(e.time_ms)];
        }));
      } else if (!sprintMode && scores.scores.length) {
        section(inner, "TOP 5");
        kvRows(inner, scores.scores.map(function (e, i) { return [(i + 1) + "위   " + e.date, num(e.score) + "점"]; }));
      }

      var bar = mk("div", "bbar", null, body);
      if (s.replay && NT.UI.openReplay) btn(bar, "🎬 리플레이", function () { NT.UI.openReplay(s.replay); });
      btn(bar, "▶ 다시 시작", playAgain);
      btn(bar, "☰ 메뉴", c.goMenu, "pink");
    }

    function playAgain() {
      var runner = c.getRunner();
      if (runner && runner.mode === "multi" && NT.UI.onMultiAgain) { NT.UI.onMultiAgain(); return; }
      c.startGame({ mode: runner ? runner.mode : "classic" });
    }

    // ---------------- 업적 ----------------
    function openAchievements() {
      var body = openView("achievements", "업적");
      var metrics = S.metricsFromStats(stats);
      var done = ACHS.filter(function (a) { return ach.unlocked[a[0]]; }).length;
      mk("div", "plain pink b", "달성 " + done + " / " + ACHS.length, body);
      var list = mk("div", "achList", null, body);
      var order = ACHS.filter(function (a) { return ach.unlocked[a[0]]; })
        .concat(ACHS.filter(function (a) { return !ach.unlocked[a[0]]; }));
      order.forEach(function (a) {
        var got = !!ach.unlocked[a[0]];
        var pr = S.AchievementStore.progress(a, metrics), ratio = pr[0];
        var row = mk("div", "ach" + (got ? " got" : ""), null, list);
        mk("span", "ico", got ? "🏆" : "🔒", row);
        var mid = mk("div", "mid", null, row);
        mk("div", "nm", a[1], mid);
        mk("div", "ds", a[2], mid);
        var tr = mk("div", "tr", null, mid);
        var f = mk("div", "fl", null, tr);
        f.style.width = (ratio * 100) + "%";
        var right = mk("div", "rt", null, row);
        if (got) { mk("div", null, ach.unlocked[a[0]], right); mk("div", null, "달성", right); }
        else { mk("div", null, Math.trunc(ratio * 100) + "%", right); mk("div", null, pr[1], right); }
      });
    }

    // ---------------- 스킨 및 테마 ----------------
    function openThemes(sel) {
      sel = sel || settings.theme;
      var names = T.THEME_ORDER.concat([CUSTOM_NAME]);
      var pth = T.buildTheme(sel, settings.custom_theme);
      var body = openView("themes", "스킨 및 테마");
      var list = mk("div", "themeList", null, body);
      names.forEach(function (n) {
        var b = btn(list, (n === settings.theme ? "✔ " : "") + n, function () { openThemes(n); }, "tab");
        if (n === sel) b.classList.add("on");
      });
      mk("div", "plain pink b", "미리보기 - " + sel, body);
      var wrap = mk("div", "pvWrap", null, body);
      var cv = mk("canvas", "pvCv", null, wrap);
      var dpr = c.getDpr();
      var avail = Math.min(el.viewBody.clientWidth || 300, 480);
      var pc = clamp(Math.floor((avail - 8) / W), 14, 26);
      cv.style.width = pc * W + "px";
      cv.style.height = pc * 10 + "px";
      cv.width = Math.round(pc * W * dpr);
      cv.height = Math.round(pc * 10 * dpr);
      cv.style.borderColor = pth.C_CYAN;
      T.drawPreview(cv.getContext("2d"), pth, pc, dpr);

      var ui = mk("div", "uiStrip", null, body);
      ui.style.background = pth.C_PANEL;
      ui.style.borderColor = pth.C_GRID;
      [["SCORE 12,340", pth.C_TEXT], ["BEST", pth.C_PINK], ["NEXT", pth.C_CYAN]].forEach(function (p) {
        var s = mk("span", "b", p[0], ui); s.style.color = p[1];
      });
      var stl = mk("span", "sty", "스타일: " + pth.style, ui);
      stl.style.color = pth.C_TEXT;

      if (sel === CUSTOM_NAME) buildCustomEditor(body, pth);
      var applied = sel === settings.theme;
      var ab = btn(body, applied ? "✔ 사용 중" : "이 테마 적용", function () { setTheme(sel); }, "apply");
      if (applied) ab.disabled = true;
    }

    function buildCustomEditor(parent, pth) {
      mk("div", "plain pink b", "블록 색 직접 지정 (눌러서 색 선택)", parent);
      var row = mk("div", "colorRow", null, parent);
      for (var i = 0; i < 7; i++) (function (i) {
        var col = pth.COLORS[i];
        var lab = mk("label", "colorBtn", null, row);
        lab.style.background = col;
        var sum = parseInt(col.substr(1, 2), 16) + parseInt(col.substr(3, 2), 16) + parseInt(col.substr(5, 2), 16);
        lab.style.color = sum > 380 ? "#000000" : "#FFFFFF";
        mk("span", null, NT.PIECE_NAMES[i], lab);
        var inp = mk("input", null, null, lab);
        inp.type = "color";
        inp.value = col.toLowerCase();
        inp.setAttribute("aria-label", NT.PIECE_NAMES[i] + " 블록 색");
        inp.addEventListener("change", function () {
          settings.custom_theme.colors[i] = T.normColor(inp.value, col);
          saveSettings();
          if (settings.theme === CUSTOM_NAME) applyTheme();
          openThemes(CUSTOM_NAME);
        });
      })(i);
      var br = mk("div", "row", null, parent);
      mk("span", "lb", "배경/UI/블록 스타일 기준:", br);
      var selEl = mk("select", "sel", null, br);
      T.THEME_ORDER.forEach(function (n) {
        var o = mk("option", null, n, selEl); o.value = n;
        if (n === settings.custom_theme.base) o.selected = true;
      });
      selEl.addEventListener("change", function () {
        settings.custom_theme.base = selEl.value;
        settings.custom_theme = T.sanitizeCustom(settings.custom_theme);
        saveSettings();
        if (settings.theme === CUSTOM_NAME) applyTheme();
        openThemes(CUSTOM_NAME);
      });
      btn(parent, "색 기본값으로", function () {
        settings.custom_theme.colors = THEMES[settings.custom_theme.base].COLORS.slice();
        saveSettings();
        if (settings.theme === CUSTOM_NAME) applyTheme();
        openThemes(CUSTOM_NAME);
      }, "small");
    }

    function setTheme(name) {
      settings.theme = T.isThemeName(name) ? name : DEFAULT_THEME;
      applyTheme();
      saveSettings();
      if (c.getScreen() === "themes") openThemes(name);
    }

    // ---------------- settings page ----------------
    function keyLabel(k) { return k === "space" ? "Space" : k.length === 1 ? k.toUpperCase() : k; }

    function openSettings() {
      settingsFrom = c.getScreen() === "game" ? "game" : "menu";
      if (c.getScreen() === "game") c.leaveGame();
      c.setScreen("settings");
      buildSettings();
      c.showPage("pgSettings");
      setTrack("menu");
    }

    function closeSettings() {
      waitingKey = null;
      var runner = c.getRunner();
      if (settingsFrom === "game" && runner) {
        c.gotoGame();
        if (c.gameInProgress() || (runner.started && runner.paused)) { c.showPage("pgPause"); c.fillPause(); }
        else if (c.ended()) c.showOverCard();
      } else {
        c.goMenu();
      }
    }

    function handleKeyBind(e, key) {
      if (!waitingKey) return false;
      e.preventDefault();
      if (key === "escape") { waitingKey = null; buildSettings(); return true; }
      var used = Object.keys(settings.keys).some(function (a) { return a !== waitingKey && settings.keys[a] === key; });
      if (!used && key !== "shift_l" && key !== "shift_r") {
        settings.keys[waitingKey] = key;
        saveSettings();
      }
      waitingKey = null;
      buildSettings();
      return true;
    }

    function buildSettings() {
      var body = el.settingsBody;
      var keepScroll = el.pgSettings.scrollTop;
      body.innerHTML = "";
      function sec(t) { section(body, t); }
      function note(t, cls) { return mk("div", "note" + (cls ? " " + cls : ""), t, body); }
      function row(label) {
        var r = mk("div", "row", null, body);
        mk("span", "lb", label, r);
        return r;
      }
      function slider(label, value, lo, hi, unit, onChange, enabled) {
        var r = row(label);
        var inp = doc.createElement("input");
        inp.type = "range"; inp.min = lo; inp.max = hi; inp.step = 1; inp.value = value;
        if (enabled === false) inp.disabled = true;
        var v = mk("span", "val", value + unit);
        inp.addEventListener("input", function () { v.textContent = inp.value + unit; onChange(parseInt(inp.value, 10), false); });
        inp.addEventListener("change", function () { onChange(parseInt(inp.value, 10), true); });
        r.appendChild(inp); r.appendChild(v);
      }
      function toggle(label, get, set, enabled) {
        var r = row(label);
        var b = mk("button", "btn tog", null, r);
        if (enabled === false) b.disabled = true;
        function paint() { var on = get(); b.textContent = on ? "ON" : "OFF"; b.classList.toggle("on", on); }
        b.addEventListener("click", function () { set(!get()); paint(); });
        paint();
      }
      function button(label, t, fn) {
        var r = row(label);
        var b = mk("button", "btn", t, r);
        b.addEventListener("click", fn);
        return b;
      }

      // 🔊 소리
      var a = A(), audioOk = !!a;
      sec("🔊 소리");
      if (!audioOk) note("이 환경에서는 소리를 지원하지 않아요. 게임은 소리 없이 정상 동작합니다.", "pinkt");
      toggle("배경 음악", function () { return settings.bgm_on; }, function (on) {
        settings.bgm_on = !!on;
        if (A() && A().setBgmOn) A().setBgmOn(settings.bgm_on);
        saveSettings();
      }, audioOk);
      slider("배경 음악 볼륨", settings.bgm_volume, 0, 100, "", function (v, commit) {
        if (!commit) return;
        settings.bgm_volume = clamp(v, 0, 100);
        if (A() && A().setBgmVolume) A().setBgmVolume(settings.bgm_volume);
        saveSettings();
      }, audioOk);
      toggle("효과음", function () { return settings.sound; }, function (on) {
        settings.sound = !!on;
        if (A() && A().setSfxOn) A().setSfxOn(settings.sound);
        saveSettings();
      }, audioOk);
      slider("효과음 볼륨", settings.sfx_volume, 0, 100, "", function (v, commit) {
        if (!commit) return;
        settings.sfx_volume = clamp(v, 0, 100);
        if (A() && A().setSfxVolume) A().setSfxVolume(settings.sfx_volume);
        saveSettings();
        play("clear");
      }, audioOk);
      note("볼륨은 슬라이더에서 손을 뗄 때 적용돼요. 소리는 화면을 처음 터치한 뒤부터 나와요.");

      // ✨ 연출 효과
      sec("✨ 연출 효과");
      [["fx_particles", "줄 삭제 파티클"], ["fx_combo", "콤보 / 테트리스 / T-스핀 연출"],
       ["fx_perfect", "퍼펙트 클리어 연출"]].forEach(function (p) {
        toggle(p[1], function () { return settings[p[0]]; }, function (v) {
          settings[p[0]] = !!v; syncFxFlags(); saveSettings();
        });
      });

      sec("🎚 감도 조절 (단위 ms, 작을수록 빠름)");
      [["das", "좌우 반복 시작 (DAS)"], ["arr", "좌우 반복 간격 (ARR)"],
       ["soft_delay", "아래키 반복 시작"], ["soft_arr", "아래키 반복 간격"]].forEach(function (p) {
        var rg = NT.SENS_RANGE[p[0]];
        slider(p[1], settings.sensitivity[p[0]], rg[0], rg[1], "", function (v, commit) {
          settings.sensitivity[p[0]] = clamp(v, rg[0], rg[1]);
          var runner = c.getRunner();
          if (runner) runner.setSens(settings.sensitivity);
          if (commit) saveSettings();
        });
      });
      if (NT.Calib) button("내게 맞는 감도 찾기 (테스트)", "🎯 감도 찾기", function () { NT.Calib.open(); });
      button("감도 기본값으로", "초기화", function () {
        settings.sensitivity = Object.assign({}, NT.DEFAULT_SENS);
        var runner = c.getRunner();
        if (runner) runner.setSens(settings.sensitivity);
        saveSettings();
        buildSettings();
      });
      note("◀ ▶ 버튼이나 키를 꾹 누르면 DAS 후 ARR 간격으로 반복 이동합니다. ▼ 버튼은 아래키 값을 사용해요.");

      sec("👆 터치 조작");
      slider("드래그 1칸 거리 (칸 너비 %)", settings.touch.drag, TOUCH_RANGE.drag[0], TOUCH_RANGE.drag[1], "%",
        function (v, commit) { settings.touch.drag = v; if (commit) saveSettings(); });
      slider("즉시 낙하 스와이프 거리 (칸 너비 %)", settings.touch.swipe, TOUCH_RANGE.swipe[0], TOUCH_RANGE.swipe[1], "%",
        function (v, commit) { settings.touch.swipe = v; if (commit) saveSettings(); });
      button("터치 기본값으로", "초기화", function () {
        settings.touch = Object.assign({}, TOUCH_DEFAULT); saveSettings(); buildSettings();
      });
      toggle("👇 스와이프 즉시 낙하", function () { return settings.swipeHardDrop; }, function (v) { settings.swipeHardDrop = v; saveSettings(); });
      toggle("🛡 하드드롭 중복 터치 방지 (140ms)", function () { return settings.hardDropGuard; }, function (v) { settings.hardDropGuard = v; saveSettings(); });
      toggle("✋ 왼손잡이 화면 배치 (좌우 반전)", function () { return settings.leftHanded; }, function (v) { settings.leftHanded = v; applyLayoutPrefs(); saveSettings(); });
      toggle("📳 진동 피드백 (햅틱)", function () { return settings.haptic; }, function (v) { settings.haptic = v; if (v) haptic("clear"); saveSettings(); });
      toggle("☀ 화면 꺼짐 방지 (Wake Lock)", function () { return settings.wakeLock; }, function (v) { settings.wakeLock = v; if (!v) WakeLock.release(); saveSettings(); });
      note("보드: 좌우 드래그 = 이동 · 아래로 스와이프 = 즉시 낙하 · 탭 = 시계 회전");

      sec("🎮 게임");
      toggle("레벨업 모드 (일반 모드)", function () { return settings.level_mode; }, setLevelMode);
      button("스킨 및 테마", "🎨 " + settings.theme, function () { settingsFrom = "menu"; openThemes(null); });

      sec("🖼 배경화면");
      settings.bg_opts = c.sanitizeBgOpts(settings.bg_opts);
      var bgImg = c.getBgImg ? c.getBgImg() : null;
      button("배경 이미지 (보드 뒤)", "🖼 배경 변경", function () { el.bgFile.value = ""; el.bgFile.click(); });
      if (bgImg) {
        var pvWrap = mk("div", "bgPrevWrap", null, body);
        var pvCv = mk("canvas", null, null, pvWrap);
        pvCv.id = "bgPrevCv";
        mk("div", "note", "미리보기를 손가락으로 드래그해 초점을 이동하세요.", pvWrap);

        function pvDims() {
          return settings.bg_opts.scope === "screen" ? [240, 150] : [130, 260];
        }
        function drawBgPreview() {
          var dim = pvDims(), tw = dim[0], thh = dim[1];
          var dpr = c.getDpr();
          pvCv.style.width = tw + "px";
          pvCv.style.height = thh + "px";
          pvCv.width = Math.round(tw * dpr);
          pvCv.height = Math.round(thh * dpr);
          var g = pvCv.getContext("2d");
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          var curTh = c.getTheme ? c.getTheme() : { C_BG: "#0F1016", C_CYAN: "#00F5FF" };
          c.renderBgCanvas(g, bgImg, tw, thh, settings.bg_opts, curTh.C_BG);
          if (settings.bg_opts.scope === "screen") {
            var bh = Math.round(thh * 0.80), bw = Math.max(32, Math.round(bh / 2));
            var bx = Math.round((tw - bw) / 2 - tw * 0.12), by = Math.round((thh - bh) / 2);
            g.save();
            g.strokeStyle = curTh.C_CYAN;
            g.lineWidth = 1.5;
            g.setLineDash([4, 3]);
            g.strokeRect(bx, by, bw, bh);
            g.restore();
          }
        }
        var drag = null;
        pvCv.addEventListener("pointerdown", function (e) {
          e.preventDefault();
          drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
          if (pvCv.setPointerCapture) { try { pvCv.setPointerCapture(e.pointerId); } catch (er) {} }
        });
        pvCv.addEventListener("pointermove", function (e) {
          if (!drag || e.pointerId !== drag.id) return;
          e.preventDefault();
          var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
          drag.x = e.clientX; drag.y = e.clientY;
          var dim = pvDims();
          var iw = bgImg.naturalWidth || bgImg.width, ih = bgImg.naturalHeight || bgImg.height;
          c.applyBgDrag(settings.bg_opts, iw, ih, dim[0], dim[1], dx, dy);
          drawBgPreview();
        });
        function endDrag(e) {
          if (!drag || e.pointerId !== drag.id) return;
          drag = null;
          c.rebuildBackground();
          saveSettings();
        }
        pvCv.addEventListener("pointerup", endDrag);
        pvCv.addEventListener("pointercancel", endDrag);

        function segRow(label, key, choices) {
          var r = row(label);
          var box = mk("div", "segRow", null, r);
          var btns = {};
          function paint() {
            choices.forEach(function (ch) { btns[ch[0]].classList.toggle("on", settings.bg_opts[key] === ch[0]); });
          }
          choices.forEach(function (ch) {
            var b = mk("button", "btn", ch[1], box);
            b.addEventListener("click", function () {
              settings.bg_opts[key] = ch[0];
              paint();
              drawBgPreview();
              c.rebuildBackground();
              saveSettings();
            });
            btns[ch[0]] = b;
          });
          paint();
        }
        segRow("맞춤 방식", "fit", [["cover", "채우기"], ["contain", "전체 맞춤"]]);
        segRow("적용 범위", "scope", [["board", "보드만"], ["screen", "화면 전체"]]);
        slider("확대 (%)", Math.round(settings.bg_opts.zoom * 100), 100, 300, "%", function (v, commit) {
          settings.bg_opts.zoom = clamp(v / 100, 1, 3);
          drawBgPreview();
          if (commit) { c.rebuildBackground(); saveSettings(); }
        });
        slider("어두움 (%)", Math.round(settings.bg_opts.dim), 0, 80, "%", function (v, commit) {
          settings.bg_opts.dim = clamp(v, 0, 80);
          drawBgPreview();
          if (commit) { c.rebuildBackground(); saveSettings(); }
        });
        button("초점·확대 되돌리기", "↺ 중앙 초기화", function () {
          settings.bg_opts.pos_x = 0.5;
          settings.bg_opts.pos_y = 0.5;
          settings.bg_opts.zoom = 1.0;
          c.rebuildBackground();
          saveSettings();
          buildSettings();
        });
        toggle("🌐 내 배경 상대에게 공유", function () { return !!settings.bg_opts.share_bg; }, function (v) {
          settings.bg_opts.share_bg = !!v;
          c.syncShareBg();
          saveSettings();
        });
        drawBgPreview();
      }
      toggle("👁 관전 시 상대 배경 보기", function () { return !!settings.bg_opts.show_opp_bg; }, function (v) {
        settings.bg_opts.show_opp_bg = !!v;
        saveSettings();
      });
      button("기본 배경으로", "배경 초기화", function () {
        c.clearBg();
        bgNote = "기본 배경으로 되돌렸어요.";
        buildSettings();
      });
      if (bgNote) note(bgNote, "cyant");

      sec("⌨ 조작키 (키보드)");
      KEY_ACTIONS.forEach(function (act) {
        var b = button(act, keyLabel(settings.keys[act]), function () {
          waitingKey = act;
          buildSettings();
        });
        b.classList.add("keyBtn");
        if (waitingKey === act) { b.classList.add("wait"); b.textContent = "키 입력..."; }
      });
      button("기본 키로 복구", "초기화", function () {
        settings.keys = Object.assign({}, NT.DEFAULT_KEYS); waitingKey = null; saveSettings(); buildSettings();
      });
      note("Shift 키는 항상 홀드로 동작합니다. Esc = 일시정지 / 뒤로.");
      var v = note("NEON TETRIS v" + NT.VERSION + "-mobile (PC 크로스플레이 지원)");
      v.style.marginTop = "18px";
      el.pgSettings.scrollTop = keepScroll;
    }

    function onBgFile() {
      var f = el.bgFile.files && el.bgFile.files[0];
      if (!f) return;
      c.importBackground(f, function (ok, saved) {
        if (!ok) bgNote = "이미지를 불러올 수 없어요.";
        else if (saved === false) bgNote = "배경화면을 적용했어요. (저장 공간이 부족해 다음 실행 때는 기본 배경이에요)";
        else bgNote = "배경화면을 적용했어요.";
        if (c.getScreen() === "settings") buildSettings();
      });
    }

    return {
      openStats: openStats,
      showLastResults: showLastResults,
      openResults: openResults,
      playAgain: playAgain,
      openAchievements: openAchievements,
      openThemes: openThemes,
      setTheme: setTheme,
      openSettings: openSettings,
      closeSettings: closeSettings,
      buildSettings: buildSettings,
      onBgFile: onBgFile,
      handleKeyBind: handleKeyBind
    };
  };
})(window);
