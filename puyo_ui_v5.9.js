/*
 * NEON TETRIS v5.9.1-mobile — puyo_ui_v5.9.js
 * ---------------------------------------------------------------
 * Mobile fullscreen Puyo Puyo view (Single + Online/AI Versus):
 *   - 6x12 neon jelly board, NEXT 2 pairs, pop particles, chain/ALL CLEAR banners
 *   - 3-2-1-START! countdown (start / restart / pause-resume / versus sync)
 *   - Mobile touch controls (left/rot/right, soft drop, CCW, board drag/tap, left-handed)
 *   - External keyboard support synced with UI.settings.keys & DAS/ARR sensitivity
 *   - Versus opponent board renderer (both 6x12 Puyo and 10x20 Tetris), INCOMING HUD, surrender
 */
(function (global) {
  "use strict";

  var NT = global.NT || (global.NT = {});
  var doc = global.document;

  function nowMs() {
    return global.performance ? global.performance.now() : Date.now();
  }

  function initPuyoUI() {
    var P = NT.Puyo;
    var UI = NT.UI;
    if (!P || !UI) return;

    var root = null;
    var el = {};
    var isOpen = false;
    var isVersus = false;
    var vsHooks = {};
    var core = null;

    var phase = "idle";         // idle / countdown / play / fall / flash / paused / over
    var startTs = 0;
    var pauseTs = 0;
    var pausedTotal = 0;
    var lastGravTs = 0;
    var lockTs = null;
    var lockResets = 0;
    var phaseUntil = 0;
    var pendingGroups = [];
    var flashTick = 0;
    var countNum = 0;
    var countText = "";
    var countTimer = null;
    var resumePhase = "play";
    var countingFromPause = false;

    var particles = [];
    var banners = [];
    var rafId = null;
    var cell = 28;
    var dpr = 1;

    // Key/button repeat timers
    var moveTimer = null;
    var moveDir = 0;
    var softTimer = null;
    var heldKeys = {};
    var oppData = null;
    var oppNick = "";
    var oppDead = false;
    var oppBgImg = null;

    // Board touch gesture state
    var touch = null;

    function buildDom() {
      if (root) return;
      root = doc.createElement("div");
      root.id = "pgPuyo";
      root.className = "page puyoPage";
      root.innerHTML =
        '<div id="puyoTop">' +
          '<div id="puyoBoardWrap"><canvas id="puyoBoard"></canvas></div>' +
          '<div id="puyoSide">' +
            '<div id="puyoSpec" class="panel" style="display:none">' +
              '<canvas id="puyoOppCv"></canvas>' +
              '<div class="specNav">' +
                '<button id="puyoOppPrev" aria-label="이전 상대">◀</button>' +
                '<span id="puyoOppName">👁 상대 화면</span>' +
                '<button id="puyoOppNext" aria-label="다음 상대">▶</button>' +
              '</div>' +
            '</div>' +
            '<div class="panel cyan" id="puyoNextBox">' +
              '<div class="plabel cyan">NEXT</div>' +
              '<canvas id="puyoNextCv"></canvas>' +
            '</div>' +
            '<div class="panel" id="puyoStatsBox">' +
              '<div class="modeTitle" id="puyoMode">NEON PUYO</div>' +
              '<div class="stat big"><span class="k">SCORE</span><span class="v" id="puyoScore">0</span></div>' +
              '<div class="stat"><span class="k">LEVEL</span><span class="v" id="puyoLv">1</span></div>' +
              '<div class="stat"><span class="k">CHAIN</span><span class="v" id="puyoChain">0</span></div>' +
              '<div class="stat" id="puyoIncRow" style="display:none"><span class="k">INCOMING</span><span class="v pink" id="puyoInc">0</span></div>' +
            '</div>' +
            '<div id="puyoMini">' +
              '<button class="mbtn" id="puyoSoft">▼<small>소프트</small></button>' +
              '<button class="mbtn" id="puyoCcw">↺<small>반시계</small></button>' +
              '<button class="mbtn pink" id="puyoPause">Ⅱ<small>일시정지</small></button>' +
              '<button class="mbtn" id="puyoRestart">↻<small>재시작</small></button>' +
              '<button class="mbtn target" id="puyoTarget" style="display:none">🎯 무작위<small>공격 대상</small></button>' +
              '<button class="mbtn surrender" id="puyoSurrender" style="display:none">🏳 서렌<small>항복</small></button>' +
              '<button class="mbtn pink puyoMenuBtn" id="puyoMenu">☰ 메뉴</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div id="puyoStatus"></div>' +
        '<div id="puyoControls">' +
          '<button class="bigbtn" id="puyoLeft" aria-label="왼쪽 이동">◀</button>' +
          '<button class="bigbtn wide" id="puyoRot">회전</button>' +
          '<button class="bigbtn" id="puyoRight" aria-label="오른쪽 이동">▶</button>' +
        '</div>';
      doc.body.appendChild(root);

      var ids = [
        "puyoTop", "puyoBoardWrap", "puyoBoard", "puyoSide", "puyoSpec",
        "puyoOppCv", "puyoOppPrev", "puyoOppName", "puyoOppNext",
        "puyoNextCv", "puyoMode", "puyoScore", "puyoLv", "puyoChain",
        "puyoIncRow", "puyoInc", "puyoSoft", "puyoCcw", "puyoPause", "puyoRestart",
        "puyoTarget", "puyoSurrender", "puyoMenu", "puyoStatus", "puyoLeft", "puyoRot", "puyoRight"
      ];
      for (var i = 0; i < ids.length; i++) el[ids[i]] = doc.getElementById(ids[i]);

      bindButtons();
      bindBoardTouch();
      global.addEventListener("resize", function () { if (isOpen) layout(); });
      global.addEventListener("orientationchange", function () { if (isOpen) setTimeout(layout, 60); });
      global.addEventListener("keydown", onKeyDown, true);
      global.addEventListener("keyup", onKeyUp, true);
      global.addEventListener("blur", function () { if (isOpen) stopAllRepeats(); });
    }

    // ---------------- Timers & Countdown ----------------
    function cancelCountdown() {
      if (countTimer !== null) {
        clearTimeout(countTimer);
        countTimer = null;
      }
    }

    function stopMoveRep() {
      if (moveTimer !== null) { clearTimeout(moveTimer); moveTimer = null; }
      moveDir = 0;
    }

    function stopSoftRep() {
      if (softTimer !== null) { clearTimeout(softTimer); softTimer = null; }
    }

    function stopAllRepeats() {
      stopMoveRep();
      stopSoftRep();
      heldKeys = {};
    }

    function elapsedSec() {
      if (phase === "paused" || (phase === "countdown" && countingFromPause)) {
        return Math.max(0, (pauseTs - startTs - pausedTotal) / 1000);
      }
      if (phase === "countdown") return 0;
      return Math.max(0, (nowMs() - startTs - pausedTotal) / 1000);
    }

    function beginCountdown(targetPhase, fromPause) {
      stopAllRepeats();
      cancelCountdown();
      phase = "countdown";
      resumePhase = targetPhase || "play";
      countingFromPause = !!fromPause;
      countNum = 3;
      countText = "3";
      setStatus("게임 준비 중...");
      countdownStep();
    }

    function countdownStep() {
      countTimer = null;
      if (!isOpen || phase !== "countdown") return;
      countText = countNum > 0 ? String(countNum) : "START!";
      draw();
      if (countNum > 0) {
        countNum -= 1;
        countTimer = setTimeout(countdownStep, P.COUNTDOWN_NUM_MS);
      } else {
        countTimer = setTimeout(finishCountdown, P.COUNTDOWN_GO_MS);
      }
    }

    function finishCountdown() {
      countTimer = null;
      if (!isOpen || phase !== "countdown") return;
      var t = nowMs();
      if (countingFromPause) pausedTotal += (t - pauseTs);
      else startTs = t;
      countingFromPause = false;
      countText = "";
      phase = resumePhase;
      lastGravTs = t;
      if (lockTs !== null) lockTs = t;
      if (!isVersus) el.puyoPause.innerHTML = 'Ⅱ<small>일시정지</small>';
      setStatus(isVersus ? "대전 진행 중!" : "게임 진행 중");
      UI.setTrack("game");
      draw();
    }

    // ---------------- Controls & Actions ----------------
    function onPlayerAdjust() {
      if (!core) return;
      if (core.isGrounded()) {
        if (lockTs !== null && lockResets < P.MAX_LOCK_RESETS) {
          lockTs = nowMs();
          lockResets += 1;
        }
      } else {
        lockTs = null;
      }
    }

    function doMove(dx) {
      if (!isOpen || phase !== "play" || !core || !core.active) return;
      if (core.move(dx)) {
        onPlayerAdjust();
        draw();
      }
    }

    function startMoveRep(dx) {
      stopMoveRep();
      moveDir = dx;
      doMove(dx);
      var sens = (UI.settings && UI.settings.sensitivity) || {};
      var das = sens.das || 140;
      var arr = sens.arr || 35;
      moveTimer = setTimeout(function rep() {
        if (!isOpen || phase !== "play" || moveDir !== dx) { moveTimer = null; return; }
        doMove(dx);
        moveTimer = setTimeout(rep, arr);
      }, das);
    }

    function doSoftDrop() {
      if (!isOpen || phase !== "play" || !core || !core.active) return;
      if (core.softDrop()) {
        lastGravTs = nowMs();
        lockTs = null;
        updateHud();
        draw();
      } else {
        lockCurrent();
      }
    }

    function startSoftRep() {
      stopSoftRep();
      doSoftDrop();
      softTimer = setTimeout(function rep() {
        if (!isOpen || phase !== "play") { softTimer = null; return; }
        doSoftDrop();
        if (isOpen && phase === "play") softTimer = setTimeout(rep, P.SOFT_DROP_MS);
      }, P.SOFT_DROP_MS);
    }

    function doRotate(delta) {
      if (!isOpen || phase !== "play" || !core || !core.active) return;
      if (core.rotate(delta, nowMs())) {
        UI.play("rotate");
        onPlayerAdjust();
        draw();
      }
    }

    function bindHoldBtn(btnEl, onDown, onUp) {
      btnEl.addEventListener("pointerdown", function (e) {
        e.preventDefault();
        btnEl.classList.add("on");
        onDown();
      });
      var end = function () {
        btnEl.classList.remove("on");
        if (onUp) onUp();
      };
      btnEl.addEventListener("pointerup", end);
      btnEl.addEventListener("pointercancel", end);
      btnEl.addEventListener("pointerleave", end);
    }

    function bindButtons() {
      bindHoldBtn(el.puyoLeft, function () { startMoveRep(-1); }, stopMoveRep);
      bindHoldBtn(el.puyoRight, function () { startMoveRep(1); }, stopMoveRep);
      bindHoldBtn(el.puyoSoft, function () { startSoftRep(); }, stopSoftRep);
      bindHoldBtn(el.puyoRot, function () { doRotate(1); }, null);
      bindHoldBtn(el.puyoCcw, function () { doRotate(-1); }, null);

      el.puyoPause.addEventListener("click", function () { if (!isVersus) togglePause(); });
      el.puyoRestart.addEventListener("click", function () { if (!isVersus) restartSingle(); });
      el.puyoTarget.addEventListener("click", function () { if (vsHooks.onTarget) vsHooks.onTarget(); });
      el.puyoSurrender.addEventListener("click", function () { if (vsHooks.onSurrender) vsHooks.onSurrender(); });
      el.puyoOppPrev.addEventListener("click", function () { if (vsHooks.onSpecStep) vsHooks.onSpecStep(-1); });
      el.puyoOppNext.addEventListener("click", function () { if (vsHooks.onSpecStep) vsHooks.onSpecStep(1); });
      el.puyoMenu.addEventListener("click", function () {
        if (isVersus) {
          if (vsHooks.onLeave) vsHooks.onLeave();
        } else {
          close();
          UI.goMenu();
        }
      });
    }

    function bindBoardTouch() {
      el.puyoBoardWrap.addEventListener("pointerdown", function (e) {
        if (!isOpen) return;
        e.preventDefault();
        if (phase === "over" && !isVersus) { restartSingle(); return; }
        if (phase !== "play") return;
        touch = { id: e.pointerId, x0: e.clientX, y0: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
      });
      el.puyoBoardWrap.addEventListener("pointermove", function (e) {
        if (!touch || e.pointerId !== touch.id || phase !== "play") return;
        e.preventDefault();
        var pct = (UI.settings && UI.settings.touch && UI.settings.touch.drag) || 85;
        var stepX = Math.max(14, cell * pct / 100);
        var dx = e.clientX - touch.lastX;
        while (Math.abs(dx) >= stepX) {
          var dir = dx > 0 ? 1 : -1;
          doMove(dir);
          touch.lastX += dir * stepX;
          dx = e.clientX - touch.lastX;
          touch.moved = true;
        }
        var dy = e.clientY - touch.lastY;
        var stepY = Math.max(16, cell * 0.75);
        while (dy >= stepY) {
          doSoftDrop();
          touch.lastY += stepY;
          dy = e.clientY - touch.lastY;
          touch.moved = true;
        }
      });
      var up = function (e) {
        if (!touch || e.pointerId !== touch.id) return;
        if (!touch.moved && phase === "play") doRotate(1);
        touch = null;
      };
      el.puyoBoardWrap.addEventListener("pointerup", up);
      el.puyoBoardWrap.addEventListener("pointercancel", up);
    }

    function keysym(e) {
      var code = e.code || "";
      if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
      if (/^Digit[0-9]$/.test(code)) return code.slice(5);
      var map = { ArrowLeft: "left", ArrowRight: "right", ArrowDown: "down", ArrowUp: "up", Space: "space", Escape: "escape", Enter: "return", Tab: "tab" };
      if (map[code]) return map[code];
      return (e.key || "").toLowerCase();
    }

    function actionOf(key) {
      var keys = (UI.settings && UI.settings.keys) || NT.DEFAULT_KEYS || {};
      var acts = Object.keys(keys);
      for (var i = 0; i < acts.length; i++) {
        if (keys[acts[i]] === key) return acts[i];
      }
      return null;
    }

    function onKeyDown(e) {
      if (!isOpen) return;
      var ae = doc.activeElement;
      if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) return;
      var key = keysym(e);
      if (heldKeys[key]) return;
      heldKeys[key] = true;
      e.preventDefault();
      e.stopImmediatePropagation();

      if (key === "escape") {
        if (isVersus) { if (vsHooks.onLeave) vsHooks.onLeave(); }
        else if (phase === "play" || phase === "paused") togglePause();
        else { close(); UI.goMenu(); }
        return;
      }
      if (isVersus && key === "tab") { if (vsHooks.onTarget) vsHooks.onTarget(); return; }
      if (isVersus && key === "v") { if (vsHooks.onSpecStep) vsHooks.onSpecStep(1); return; }
      if (phase === "countdown") return;

      var act = actionOf(key);
      if (!isVersus && key === "r") { restartSingle(); return; }
      if (!isVersus && act === "일시정지") { togglePause(); return; }
      if (phase === "over") {
        if (!isVersus && (key === "space" || key === "return")) restartSingle();
        return;
      }
      if (phase !== "play" || !core || !core.active) return;

      if (act === "왼쪽 이동") startMoveRep(-1);
      else if (act === "오른쪽 이동") startMoveRep(1);
      else if (act === "아래 이동") startSoftRep();
      else if (act === "시계 회전") doRotate(1);
      else if (act === "반시계 회전") doRotate(-1);
    }

    function onKeyUp(e) {
      if (!isOpen) return;
      var key = keysym(e);
      delete heldKeys[key];
      var act = actionOf(key);
      if ((act === "왼쪽 이동" && moveDir === -1) || (act === "오른쪽 이동" && moveDir === 1)) stopMoveRep();
      if (act === "아래 이동") stopSoftRep();
    }

    // ---------------- Chain & Game Loop ----------------
    function addBanner(title, sub, color) {
      banners.push({ title: title, sub: sub, color: color, life: 28, maxLife: 28, yOff: 0 });
    }

    function lockCurrent() {
      stopSoftRep();
      lockTs = null;
      lockResets = 0;
      var dropped = core.lockPair();
      UI.play("lock");
      if (dropped > 0) {
        phase = "fall";
        phaseUntil = nowMs() + 140;
      } else {
        beginChainCheck();
      }
      draw();
    }

    function beginChainCheck() {
      var groups = core.findGroups();
      if (groups.length) {
        pendingGroups = groups;
        flashTick = 0;
        phase = "flash";
        phaseUntil = nowMs() + 280;
      } else {
        var res = core.finishChainCycle();
        if (res.all_clear) {
          UI.play("pc");
          if (UI.haptic) UI.haptic("tetris");
          addBanner("ALL CLEAR!", "+" + P.ALL_CLEAR_BONUS.toLocaleString("en-US"), "#FFE45E");
        }
        if (isVersus && res.ac_attack > 0 && vsHooks.onAttack) vsHooks.onAttack(res.ac_attack);
        if (res.dropped_ojama > 0) {
          UI.play("lock");
          if (UI.haptic) UI.haptic("garbage");
          addBanner("방해뿌요!", res.dropped_ojama + "개 낙하", UI.theme.C_PINK);
        }
        if (res.game_over) {
          phase = "over";
          stopAllRepeats();
          UI.setTrack(null);
          UI.play("gameover");
          if (UI.haptic) UI.haptic("gameover");
          if (isVersus && vsHooks.onDead) vsHooks.onDead();
        } else {
          phase = "play";
          lastGravTs = nowMs();
          lockTs = null;
          lockResets = 0;
        }
        updateHud();
      }
      draw();
    }

    function resolveFlash() {
      var res = core.clearGroups(pendingGroups, elapsedSec());
      pendingGroups = [];
      if (!res) { beginChainCheck(); return; }

      if (UI.settings && UI.settings.fx_particles !== false) {
        for (var i = 0; i < res.cells.length; i++) {
          var gx = res.cells[i][0], gy = res.cells[i][1], col = res.cells[i][2];
          var cx = gx * cell + cell * 0.5;
          var cy = (gy - P.DEAD_ROW) * cell + cell * 0.5;
          var bcol = P.COLORS[col][0];
          for (var k = 0; k < 5; k++) {
            var ang = Math.random() * Math.PI * 2;
            var spd = 1.6 + Math.random() * 3.6;
            particles.push({
              x: cx, y: cy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 1.2,
              col: bcol, life: 16, maxLife: 16, r: 2.5 + Math.random() * 2.3
            });
          }
        }
      }
      if (UI.settings && UI.settings.fx_combo !== false) {
        var title = res.chain >= 2 ? (res.chain + " CHAIN!") : "POP!";
        var sub = "+" + res.gained.toLocaleString("en-US") + " (×" + res.mult + ")";
        addBanner(title, sub, res.chain >= 3 ? UI.theme.C_PINK : UI.theme.C_CYAN);
      }
      if (res.chain >= 4) UI.play("tetris", res.chain);
      else UI.play("clear", res.chain);
      if (UI.haptic) UI.haptic(res.chain >= 3 ? "tetris" : "clear");
      if (res.level_up) UI.play("levelup");

      if (isVersus && res.attack > 0 && vsHooks.onAttack) vsHooks.onAttack(res.attack);

      var dropped = core.applyGravity();
      updateHud();
      if (dropped > 0) {
        phase = "fall";
        phaseUntil = nowMs() + 160;
      } else {
        beginChainCheck();
      }
      draw();
    }

    function frame() {
      if (!isOpen) { rafId = null; return; }
      var t = nowMs();
      var dirty = false;

      if (particles.length) {
        var nextP = [];
        for (var i = 0; i < particles.length; i++) {
          var p = particles[i];
          p.x += p.vx; p.y += p.vy; p.vy += 0.32; p.life -= 1;
          if (p.life > 0) nextP.push(p);
        }
        particles = nextP;
        dirty = true;
      }
      if (banners.length) {
        var nextB = [];
        for (var j = 0; j < banners.length; j++) {
          var b = banners[j];
          b.life -= 1; b.yOff -= 1.0;
          if (b.life > 0) nextB.push(b);
        }
        banners = nextB;
        dirty = true;
      }

      if (phase === "play" && core && core.active) {
        if (core.updateLevel(elapsedSec())) {
          UI.play("levelup");
          updateHud();
        }
        var gravMs = P.levelGravityMs(core.level);
        if (core.isGrounded()) {
          if (lockTs === null) lockTs = t;
          else if (t - lockTs >= P.LOCK_DELAY) { lockCurrent(); dirty = true; }
        } else {
          lockTs = null;
          if (t - lastGravTs >= gravMs) {
            lastGravTs = t;
            if (core.gravityStep()) dirty = true;
            else lockTs = t;
          }
        }
      } else if (phase === "fall") {
        if (t >= phaseUntil) { beginChainCheck(); dirty = true; }
      } else if (phase === "flash") {
        flashTick += 1;
        dirty = true;
        if (t >= phaseUntil) resolveFlash();
      }

      if (dirty) draw();
      rafId = global.requestAnimationFrame(frame);
    }

    // ---------------- Layout & Rendering ----------------
    function sizeCanvas(cv, w, h) {
      cv.style.width = w + "px";
      cv.style.height = h + "px";
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
    }

    function layout() {
      if (!root) return;
      dpr = Math.min(global.devicePixelRatio || 1, 2);
      var vw = root.clientWidth || global.innerWidth || 360;
      var vh = root.clientHeight || global.innerHeight || 640;
      var sideW = Math.max(118, Math.min(165, Math.floor(vw * 0.36)));
      var availW = Math.max(140, vw - sideW - 24);
      var availH = Math.max(220, vh - 118);
      cell = Math.max(18, Math.min(48, Math.floor(availW / P.W), Math.floor(availH / P.VISIBLE_H)));
      sizeCanvas(el.puyoBoard, P.W * cell, P.VISIBLE_H * cell);

      var nc = Math.max(16, Math.min(28, Math.floor((sideW - 18) / 4.2)));
      sizeCanvas(el.puyoNextCv, Math.round(nc * 4.2), Math.round(nc * 2.5));
      if (isVersus) {
        var oppW = Math.max(76, sideW - 16);
        var oppH = Math.min(156, Math.round(oppW * 1.7));
        sizeCanvas(el.puyoOppCv, oppW, oppH);
      }
      el.puyoTop.classList.toggle("left-handed", !!(UI.settings && UI.settings.leftHanded));
      draw();
      drawOpponent();
    }

    function updateHud() {
      if (!core) return;
      el.puyoScore.textContent = Number(core.score || 0).toLocaleString("en-US");
      el.puyoLv.textContent = String(core.level);
      el.puyoChain.textContent = String(core.max_chain);
      if (isVersus) {
        var inc = core.incoming || 0;
        el.puyoInc.textContent = inc > 0 ? ("⚠ " + inc + "개") : "0";
      }
    }

    function draw() {
      if (!isOpen || !core) return;
      var th = UI.theme;
      var cv = el.puyoBoard;
      var g = cv.getContext("2d");
      var cw = P.W * cell, ch = P.VISIBLE_H * cell;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      var screenBg = doc.body.classList.contains("bg-screen");
      if (screenBg) {
        g.clearRect(0, 0, cw, ch);
        g.fillStyle = "rgba(15,16,22,0.25)";
        g.fillRect(0, 0, cw, ch);
      } else {
        g.fillStyle = th.C_BG;
        g.fillRect(0, 0, cw, ch);
      }

      // Grid
      g.strokeStyle = screenBg ? (th.C_GRID_IMG || th.C_GRID) : th.C_GRID;
      g.lineWidth = 1;
      for (var x = 1; x < P.W; x++) {
        g.beginPath(); g.moveTo(x * cell + 0.5, 0); g.lineTo(x * cell + 0.5, ch); g.stroke();
      }
      for (var y = 1; y < P.VISIBLE_H; y++) {
        g.beginPath(); g.moveTo(0, y * cell + 0.5); g.lineTo(cw, y * cell + 0.5); g.stroke();
      }

      // Column 3 top X mark
      var x0 = P.SPAWN_X * cell, m = Math.floor(cell * 0.24);
      g.strokeStyle = th.C_PINK;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x0 + m, m); g.lineTo(x0 + cell - m, cell - m);
      g.moveTo(x0 + cell - m, m); g.lineTo(x0 + m, cell - m);
      g.stroke();

      // Flash mask
      var flashMap = {};
      var flashOn = (phase === "flash" && (flashTick % 6) < 3);
      if (phase === "flash") {
        for (var fi = 0; fi < pendingGroups.length; fi++) {
          var comp = pendingGroups[fi][1];
          for (var fj = 0; fj < comp.length; fj++) flashMap[comp[fj][0] + "," + comp[fj][1]] = true;
        }
      }

      // Locked board (rows 1..12)
      var board = core.board;
      for (var by = P.DEAD_ROW; by < P.TOTAL_H; by++) {
        var vy = by - P.DEAD_ROW;
        for (var bx = 0; bx < P.W; bx++) {
          var col = board[by][bx];
          if (!col) continue;
          var links = 0;
          if (col !== P.OJAMA_COLOR) {
            if (by > P.DEAD_ROW && board[by - 1][bx] === col) links |= 1;
            if (bx + 1 < P.W && board[by][bx + 1] === col) links |= 2;
            if (by + 1 < P.TOTAL_H && board[by + 1][bx] === col) links |= 4;
            if (bx > 0 && board[by][bx - 1] === col) links |= 8;
          }
          P.drawCell(g, bx * cell, vy * cell, cell, col, {
            links: links, flash: flashOn && !!flashMap[bx + "," + by], bg: th.C_BG
          });
        }
      }

      // Active pair (no ghost in classic Puyo)
      if (core.active && (phase === "play" || phase === "paused" || phase === "countdown")) {
        var cells = core.pairCells();
        var px = cells[0][0], py = cells[0][1], cx = cells[1][0], cy = cells[1][1];
        if (py >= P.DEAD_ROW) P.drawCell(g, px * cell, (py - P.DEAD_ROW) * cell, cell, core.p_color, { isPivot: true, bg: th.C_BG });
        if (cy >= P.DEAD_ROW) P.drawCell(g, cx * cell, (cy - P.DEAD_ROW) * cell, cell, core.c_color, { bg: th.C_BG });
      }

      // Particles
      for (var pi = 0; pi < particles.length; pi++) {
        var pt = particles[pi];
        var rr = Math.max(1, pt.r * (pt.life / pt.maxLife));
        g.beginPath(); g.arc(pt.x, pt.y, rr, 0, Math.PI * 2);
        g.fillStyle = pt.col; g.fill();
      }

      // Banners
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (var bi = 0; bi < banners.length; bi++) {
        var bn = banners[bi];
        var byp = ch * 0.42 + bn.yOff;
        g.font = "bold " + Math.max(18, Math.round(cell * 0.72)) + "px sans-serif";
        g.fillStyle = "#000000"; g.fillText(bn.title, cw / 2 + 2, byp + 2);
        g.fillStyle = bn.color; g.fillText(bn.title, cw / 2, byp);
        if (bn.sub) {
          g.font = "bold " + Math.max(11, Math.round(cell * 0.36)) + "px sans-serif";
          g.fillStyle = th.C_TEXT; g.fillText(bn.sub, cw / 2, byp + cell * 0.85);
        }
      }

      // Overlays
      if (phase === "countdown") {
        g.fillStyle = "rgba(8,8,20,0.58)";
        g.fillRect(0, 0, cw, ch);
        var ct = countText || "3";
        g.font = "bold " + Math.max(28, Math.round(cell * 1.4)) + "px sans-serif";
        g.fillStyle = "#000000"; g.fillText(ct, cw / 2 + 2, ch * 0.48 + 2);
        g.fillStyle = th.C_CYAN; g.fillText(ct, cw / 2, ch * 0.48);
      } else if (phase === "paused") {
        g.fillStyle = "rgba(8,8,20,0.68)";
        g.fillRect(0, 0, cw, ch);
        g.font = "bold " + Math.max(22, Math.round(cell * 0.9)) + "px sans-serif";
        g.fillStyle = th.C_CYAN; g.fillText("PAUSED", cw / 2, ch * 0.45);
        g.font = "bold 12px sans-serif";
        g.fillStyle = th.C_TEXT; g.fillText("일시정지 버튼으로 계속", cw / 2, ch * 0.56);
      } else if (phase === "over" && !isVersus) {
        g.fillStyle = "rgba(8,8,20,0.74)";
        g.fillRect(0, 0, cw, ch);
        g.font = "bold " + Math.max(20, Math.round(cell * 0.82)) + "px sans-serif";
        g.fillStyle = th.C_PINK; g.fillText("GAME OVER", cw / 2, ch * 0.36);
        g.font = "bold 13px sans-serif";
        g.fillStyle = th.C_TEXT;
        g.fillText("SCORE " + Number(core.score).toLocaleString("en-US"), cw / 2, ch * 0.48);
        g.fillText("MAX CHAIN " + core.max_chain + " · LV " + core.level, cw / 2, ch * 0.56);
        g.fillStyle = th.C_CYAN;
        g.fillText("보드 탭 / 재시작 버튼으로 다시 시작", cw / 2, ch * 0.67);
      }

      drawNext();
    }

    function drawNext() {
      var ncv = el.puyoNextCv;
      var w = parseFloat(ncv.style.width) || 96;
      var h = parseFloat(ncv.style.height) || 56;
      var g = ncv.getContext("2d");
      var th = UI.theme;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = th.C_BG;
      g.fillRect(0, 0, w, h);
      var pairs = core.nextPairs(2);
      var nc = Math.floor(Math.min(w / 4.2, h / 2.5));
      if (pairs.length >= 1) {
        P.drawCell(g, nc * 0.45, nc * 0.22, nc, pairs[0][1], { bg: th.C_BG });
        P.drawCell(g, nc * 0.45, nc * 1.25, nc, pairs[0][0], { isPivot: true, bg: th.C_BG });
      }
      if (pairs.length >= 2) {
        var snc = Math.floor(nc * 0.78);
        P.drawCell(g, nc * 2.25, nc * 0.48, snc, pairs[1][1], { bg: th.C_BG });
        P.drawCell(g, nc * 2.25, nc * 0.48 + snc * 1.04, snc, pairs[1][0], { isPivot: true, bg: th.C_BG });
      }
    }

    function drawOpponent() {
      if (!isOpen || !isVersus || !el.puyoOppCv) return;
      var cv = el.puyoOppCv;
      var w = parseFloat(cv.style.width) || 90;
      var h = parseFloat(cv.style.height) || 140;
      var g = cv.getContext("2d");
      var th = UI.theme;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = th.C_BG;
      g.fillRect(0, 0, w, h);
      el.puyoOppName.textContent = "👁 " + (oppNick || "상대 화면");
      var d = oppData;
      if (!d || typeof d.b !== "string") {
        g.fillStyle = th.C_CYAN;
        g.font = "bold 11px sans-serif";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("대기 중...", w / 2, h / 2);
        return;
      }
      var hasOppBg = !!(oppBgImg && oppBgImg.complete && oppBgImg.naturalWidth > 0);
      if (d.k === "p") {
        var c2 = Math.max(4, Math.floor(Math.min(w / P.W, h / P.VISIBLE_H)));
        var ox = Math.floor((w - c2 * P.W) / 2);
        var oy = Math.floor((h - c2 * P.VISIBLE_H) / 2);
        if (hasOppBg) g.drawImage(oppBgImg, ox, oy, c2 * P.W, c2 * P.VISIBLE_H);
        g.strokeStyle = th.C_CYAN; g.lineWidth = 1;
        g.strokeRect(ox - 0.5, oy - 0.5, c2 * P.W + 1, c2 * P.VISIBLE_H + 1);
        var vis = d.b.slice(P.W);
        for (var i = 0; i < vis.length; i++) {
          var v = parseInt(vis[i], 10);
          if (!v) continue;
          var vy = Math.floor(i / P.W), vx = i % P.W;
          P.drawCell(g, ox + vx * c2, oy + vy * c2, c2, v, { dim: oppDead, bg: th.C_BG });
        }
        if (d.pi >= 11 && d.pi <= 44 && !oppDead) {
          var pc = Math.floor(d.pi / 10), cc = d.pi % 10;
          var off = P.DIR_OFFSETS[(d.r || 0) & 3];
          var pts = [[d.x, d.y, pc, true], [d.x + off[0], d.y + off[1], cc, false]];
          for (var p = 0; p < pts.length; p++) {
            var pvy = pts[p][1] - P.DEAD_ROW;
            if (pts[p][0] >= 0 && pts[p][0] < P.W && pvy >= 0 && pvy < P.VISIBLE_H) {
              P.drawCell(g, ox + pts[p][0] * c2, oy + pvy * c2, c2, pts[p][2], { isPivot: pts[p][3], bg: th.C_BG });
            }
          }
        }
      } else {
        // Tetris opponent (10x20)
        var tc = Math.max(3, Math.floor(Math.min(w / NT.WIDTH, h / NT.HEIGHT)));
        var tox = Math.floor((w - tc * NT.WIDTH) / 2);
        var toy = Math.floor((h - tc * NT.HEIGHT) / 2);
        if (hasOppBg) g.drawImage(oppBgImg, tox, toy, tc * NT.WIDTH, tc * NT.HEIGHT);
        g.strokeStyle = th.C_CYAN; g.lineWidth = 1;
        g.strokeRect(tox - 0.5, toy - 0.5, tc * NT.WIDTH + 1, tc * NT.HEIGHT + 1);
        var colors = th.COLORS || [];
        for (var ti = 0; ti < d.b.length && ti < NT.WIDTH * NT.HEIGHT; ti++) {
          var tv = parseInt(d.b[ti], 10);
          if (!tv) continue;
          var ty = Math.floor(ti / NT.WIDTH), tx = ti % NT.WIDTH;
          g.fillStyle = tv === 8 ? "#6E7891" : (colors[tv - 1] || th.C_CYAN);
          g.fillRect(tox + tx * tc + 0.5, toy + ty * tc + 0.5, tc - 1, tc - 1);
        }
      }
      if (oppDead) {
        g.strokeStyle = "#FF3B3B"; g.lineWidth = 2;
        g.beginPath(); g.moveTo(4, 4); g.lineTo(w - 4, h - 4);
        g.moveTo(w - 4, 4); g.lineTo(4, h - 4); g.stroke();
      }
    }

    // ---------------- Public Lifecycle ----------------
    function openCommon(versusMode, seed, rules) {
      buildDom();
      stopAllRepeats();
      cancelCountdown();
      if (rafId !== null) { global.cancelAnimationFrame(rafId); rafId = null; }
      UI.hidePages();
      isVersus = !!versusMode;
      isOpen = true;
      oppData = null; oppNick = ""; oppDead = false; oppBgImg = null;
      particles = []; banners = [];
      pendingGroups = [];
      startTs = nowMs(); pauseTs = 0; pausedTotal = 0;
      lastGravTs = startTs; lockTs = null; lockResets = 0;

      var r = rules || NT.DEFAULT_RULES || {};
      core = new P.PuyoCore({
        seed: seed,
        puyo_div: r.puyo_div || 70,
        puyo_max_drop: r.puyo_max_drop || 30
      });

      el.puyoMode.textContent = isVersus ? "PUYO VERSUS" : "NEON PUYO";
      el.puyoSpec.style.display = isVersus ? "" : "none";
      el.puyoIncRow.style.display = isVersus ? "" : "none";
      el.puyoPause.style.display = isVersus ? "none" : "";
      el.puyoRestart.style.display = isVersus ? "none" : "";
      el.puyoTarget.style.display = isVersus ? "" : "none";
      el.puyoSurrender.style.display = isVersus ? "flex" : "none";
      el.puyoMenu.textContent = isVersus ? "☰ 나가기" : "☰ 메뉴";

      root.classList.add("show");
      doc.body.classList.add("puyo-open");
      if (UI.wakeLock && UI.settings && UI.settings.wakeLock) UI.wakeLock.acquire();
      updateHud();
      layout();
      UI.setTrack("game");
      beginCountdown("play", false);
      rafId = global.requestAnimationFrame(frame);
    }

    function startSingle() {
      vsHooks = {};
      openCommon(false, null, null);
    }

    function restartSingle() {
      if (isVersus) return;
      openCommon(false, null, null);
    }

    function togglePause() {
      if (isVersus || !isOpen || phase === "over" || phase === "countdown") return;
      if (phase === "paused") {
        var resume = (core && core.active) ? "play" : "fall";
        el.puyoPause.innerHTML = 'Ⅱ<small>일시정지</small>';
        beginCountdown(resume, true);
        return;
      }
      stopAllRepeats();
      pauseTs = nowMs();
      phase = "paused";
      el.puyoPause.innerHTML = '▶<small>계속</small>';
      setStatus("일시정지");
      UI.setTrack(null);
      draw();
    }

    function startVersus(opts) {
      opts = opts || {};
      vsHooks = opts;
      openCommon(true, opts.seed, opts.rules);
      if (opts.targetLabel) setTargetLabel(opts.targetLabel);
    }

    function receiveAttack(sender, count) {
      if (!isOpen || !isVersus || !core || phase === "over") return;
      core.addIncoming(count);
      setStatus("⚠ " + sender + " 에게 방해뿌요 " + count + "개 공격 받음!");
      if (UI.haptic) UI.haptic("garbage");
      updateHud();
      draw();
    }

    function setStatus(text) {
      if (el.puyoStatus) el.puyoStatus.textContent = text || "";
    }

    function setTargetLabel(text) {
      if (el.puyoTarget) el.puyoTarget.innerHTML = "🎯 " + (text || "무작위") + "<small>공격 대상</small>";
    }

    function refreshOpponent(snap, nick, dead, bgImg) {
      oppData = snap || null;
      oppNick = nick || "";
      oppDead = !!dead;
      oppBgImg = bgImg || null;
      drawOpponent();
    }

    function stopForResult(text) {
      cancelCountdown();
      stopAllRepeats();
      phase = "over";
      if (core) core.active = false;
      if (text) setStatus(text);
      draw();
    }

    function close() {
      isOpen = false;
      isVersus = false;
      phase = "idle";
      cancelCountdown();
      stopAllRepeats();
      if (rafId !== null) { global.cancelAnimationFrame(rafId); rafId = null; }
      if (root) root.classList.remove("show");
      doc.body.classList.remove("puyo-open");
      if (UI.wakeLock) UI.wakeLock.release();
    }

    NT.PuyoUI = {
      active: function () { return isOpen; },
      isVersus: function () { return isOpen && isVersus; },
      isCounting: function () { return isOpen && phase === "countdown"; },
      startSingle: startSingle,
      startVersus: startVersus,
      receiveAttack: receiveAttack,
      setStatus: setStatus,
      setTargetLabel: setTargetLabel,
      refreshOpponent: refreshOpponent,
      boardSnapshot: function () { return core ? core.boardSnapshot() : null; },
      lastStats: function () {
        return core ? { score: core.score, max_chain: core.max_chain, cleared_puyos: core.cleared_puyos } : { score: 0, max_chain: 0, cleared_puyos: 0 };
      },
      stopForResult: stopForResult,
      close: close
    };
  }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", initPuyoUI);
  else initPuyoUI();
})(window);
