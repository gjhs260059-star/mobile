/*
 * NEON TETRIS v5.9.1-mobile — puyo_core_v5.9.js
 * ---------------------------------------------------------------
 * Pure JS Puyo Puyo engine + 4-tier PuyoAI + Canvas jelly renderer.
 * 100% rule/score/protocol parity with PC puyo.py v5.9.1:
 *   - 6x12 visible board + 13th ghost row (row 0 excluded from chains)
 *   - 4 colors (1..4) + Ojama (5), NEXT 2 pairs, classic scoring + ALL CLEAR (+2100)
 *   - Wall/floor kicks, 2-tap 180° quick-turn (450ms), chigiri gravity, 420ms lock delay (6 resets)
 *   - Versus incoming offset, 0-chain ojama drop (puyo_max_drop carry), 9-key boardSnapshot (k: "p")
 */
(function (global) {
  "use strict";

  var NT = global.NT || (global.NT = {});

  var PUYO_W = 6;
  var PUYO_VISIBLE_H = 12;
  var PUYO_TOTAL_H = 13;
  var SPAWN_X = 2;
  var DEAD_ROW = 1;
  var NUM_COLORS = 4;
  var OJAMA_COLOR = 5;

  var DIR_OFFSETS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  var CHAIN_POWER = [
    0, 0, 8, 16, 32, 64, 96, 128, 160, 192,
    224, 256, 288, 320, 352, 384, 416, 448, 480, 512
  ];
  var GROUP_BONUS = { 4: 0, 5: 2, 6: 3, 7: 4, 8: 5, 9: 6, 10: 7 };
  var COLOR_BONUS = { 1: 0, 2: 3, 3: 6, 4: 12, 5: 24 };
  var ALL_CLEAR_BONUS = 2100;

  var QUICK_TURN_WINDOW = 450;   // ms
  var LOCK_DELAY = 420;          // ms
  var MAX_LOCK_RESETS = 6;
  var SOFT_DROP_MS = 45;
  var MAX_LEVEL = 15;
  var COUNTDOWN_NUM_MS = 700;
  var COUNTDOWN_GO_MS = 500;

  // [base, highlight, dark]
  var PUYO_COLORS = {
    1: ["#FF3B6B", "#FF9BB3", "#8A1030"],
    2: ["#2BFF88", "#A8FFCE", "#0C7A3D"],
    3: ["#29C7FF", "#A8E8FF", "#0E5A8A"],
    4: ["#FFD93D", "#FFF2A8", "#8F6B00"],
    5: ["#9AA3B8", "#E6ECF8", "#4A5264"]
  };

  var AI_LEVELS = {
    "초급": { step_ms: 580, noise: 45.0 },
    "중급": { step_ms: 340, noise: 16.0 },
    "상급": { step_ms: 200, noise: 4.0 },
    "마스터": { step_ms: 115, noise: 0.0 }
  };

  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function mixHex(c1, c2, ratio) {
    c1 = String(c1 || "#000000").replace("#", "");
    c2 = String(c2 || "#000000").replace("#", "");
    var r = Math.floor(parseInt(c1.slice(0, 2), 16) * (1 - ratio) + parseInt(c2.slice(0, 2), 16) * ratio);
    var g = Math.floor(parseInt(c1.slice(2, 4), 16) * (1 - ratio) + parseInt(c2.slice(2, 4), 16) * ratio);
    var b = Math.floor(parseInt(c1.slice(4, 6), 16) * (1 - ratio) + parseInt(c2.slice(4, 6), 16) * ratio);
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  function levelGravityMs(level) {
    var lv = Math.max(1, Math.min(MAX_LEVEL, Math.trunc(level || 1)));
    return Math.max(110, Math.floor(760 * Math.pow(0.875, lv - 1)));
  }

  function calcScore(groups, chain) {
    if (!groups || !groups.length || chain <= 0) {
      return { gained: 0, totalPuyos: 0, mult: 1, bonuses: [0, 0, 0] };
    }
    var totalPuyos = 0, gb = 0, colorSet = {};
    for (var i = 0; i < groups.length; i++) {
      var col = groups[i][0], cells = groups[i][1];
      totalPuyos += cells.length;
      gb += (GROUP_BONUS[cells.length] !== undefined ? GROUP_BONUS[cells.length] : 10);
      colorSet[col] = true;
    }
    var cb = chain < CHAIN_POWER.length ? CHAIN_POWER[chain] : CHAIN_POWER[CHAIN_POWER.length - 1];
    var colors = Object.keys(colorSet).length;
    var colb = COLOR_BONUS[colors] !== undefined ? COLOR_BONUS[colors] : 24;
    var mult = Math.max(1, Math.min(999, cb + gb + colb));
    return { gained: totalPuyos * 10 * mult, totalPuyos: totalPuyos, mult: mult, bonuses: [cb, gb, colb] };
  }

  // ==========================================================
  // Canvas 2D Neon Jelly Renderer (single / versus / opponent)
  // ==========================================================
  function drawCell(g, x0, y0, size, colorId, opts) {
    opts = opts || {};
    var links = opts.links || 0;
    var flash = !!opts.flash;
    var isPivot = !!opts.isPivot;
    var dim = !!opts.dim;
    var bg = opts.bg || "#080814";

    var pal = PUYO_COLORS[colorId] || PUYO_COLORS[5];
    var base = pal[0], hi = pal[1], dark = pal[2];
    if (dim) {
      base = mixHex(base, bg, 0.58);
      hi = mixHex(hi, bg, 0.58);
      dark = mixHex(dark, bg, 0.58);
    }
    var fill = flash ? "#FFFFFF" : base;
    var pad = Math.max(1, Math.floor(size * 0.08));
    var cx = x0 + size * 0.5;
    var cy = y0 + size * 0.5;
    var half = size * 0.5 - pad;

    // Adjacent same-color jelly bridges (not for ojama)
    if (!flash && colorId !== OJAMA_COLOR && links) {
      g.fillStyle = fill;
      if (links & 1) g.fillRect(cx - half * 0.72, y0, half * 1.44, size * 0.5);
      if (links & 2) g.fillRect(cx, cy - half * 0.72, size * 0.5, half * 1.44);
      if (links & 4) g.fillRect(cx - half * 0.72, cy, half * 1.44, size * 0.5);
      if (links & 8) g.fillRect(x0, cy - half * 0.72, size * 0.5, half * 1.44);
    }

    // Main jelly circle
    var rad = Math.max(1.5, half);
    g.beginPath();
    g.arc(cx, cy, rad, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = isPivot ? 2 : 1;
    g.strokeStyle = isPivot ? hi : dark;
    g.stroke();

    if (flash || size < 10) return;

    // Gloss highlight
    g.beginPath();
    g.ellipse(x0 + size * 0.34, y0 + size * 0.30, size * 0.14, size * 0.10, -0.35, 0, Math.PI * 2);
    g.fillStyle = hi;
    g.fill();

    // Eyes (colored puyos only)
    if (colorId === OJAMA_COLOR) {
      g.beginPath();
      g.arc(cx, cy, Math.max(1.5, size * 0.14), 0, Math.PI * 2);
      g.strokeStyle = dark;
      g.lineWidth = 1.2;
      g.stroke();
      return;
    }
    var er = Math.max(1.6, size * 0.11);
    var ey = y0 + size * 0.50;
    var exL = x0 + size * 0.36;
    var exR = x0 + size * 0.64;
    g.fillStyle = "#FFFFFF";
    g.beginPath(); g.arc(exL, ey, er, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(exR, ey, er, 0, Math.PI * 2); g.fill();
    var pr = Math.max(1.0, er * 0.55);
    g.fillStyle = "#10121C";
    g.beginPath(); g.arc(exL + pr * 0.25, ey + pr * 0.15, pr, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(exR - pr * 0.25, ey + pr * 0.15, pr, 0, Math.PI * 2); g.fill();
  }

  // ==========================================================
  // PuyoCore
  // ==========================================================
  function PuyoCore(opts) {
    opts = opts || {};
    this.seed = (opts.seed !== undefined && opts.seed !== null)
      ? (opts.seed >>> 0)
      : ((Math.floor(Math.random() * 0xFFFFFFFF) >>> 0) || 1);
    this.puyo_div = Math.max(1, Math.trunc(opts.puyo_div || 70));
    this.puyo_max_drop = Math.max(1, Math.trunc(opts.puyo_max_drop || 30));
    this.reset();
  }

  var PP = PuyoCore.prototype;

  PP.reset = function () {
    this.rng = makeRng(this.seed);
    this.ojamaRng = makeRng((this.seed ^ 0x5A3C9E17) >>> 0);
    this.board = [];
    for (var y = 0; y < PUYO_TOTAL_H; y++) {
      var row = [];
      for (var x = 0; x < PUYO_W; x++) row.push(0);
      this.board.push(row);
    }
    this.queue = [];
    this.score = 0;
    this.cleared_puyos = 0;
    this.level = 1;
    this.chain = 0;
    this.max_chain = 0;
    this.all_clears = 0;
    this.pairs_placed = 0;
    this.incoming = 0;
    this.attack_carry = 0;
    this.game_over = false;
    this.active = false;

    this.px = SPAWN_X;
    this.py = DEAD_ROW;
    this.pdir = 0;
    this.p_color = 1;
    this.c_color = 1;
    this._lastBlockedRot = [0, 0];

    this._refillQueue();
    this.spawnPair();
  };

  PP._refillQueue = function () {
    while (this.queue.length < 4) {
      var c1 = 1 + Math.floor(this.rng() * NUM_COLORS);
      var c2 = 1 + Math.floor(this.rng() * NUM_COLORS);
      this.queue.push([c1, c2]);
    }
  };

  PP.nextPairs = function (count) {
    this._refillQueue();
    return this.queue.slice(0, count || 2);
  };

  PP.childPos = function (px, py, pdir) {
    var x = (px === undefined || px === null) ? this.px : px;
    var y = (py === undefined || py === null) ? this.py : py;
    var d = ((pdir === undefined || pdir === null) ? this.pdir : pdir) & 3;
    var off = DIR_OFFSETS[d];
    return [x + off[0], y + off[1]];
  };

  PP.pairCells = function (px, py, pdir) {
    var x = (px === undefined || px === null) ? this.px : px;
    var y = (py === undefined || py === null) ? this.py : py;
    var ch = this.childPos(x, y, pdir);
    return [[x, y], ch];
  };

  PP._cellFree = function (x, y) {
    if (x < 0 || x >= PUYO_W || y < 0 || y >= PUYO_TOTAL_H) return false;
    return this.board[y][x] === 0;
  };

  PP._pairFits = function (px, py, pdir) {
    var cells = this.pairCells(px, py, pdir);
    return this._cellFree(cells[0][0], cells[0][1]) && this._cellFree(cells[1][0], cells[1][1]);
  };

  PP.spawnPair = function () {
    if (this.board[DEAD_ROW][SPAWN_X] !== 0) {
      this.active = false;
      this.game_over = true;
      return false;
    }
    this._refillQueue();
    var pair = this.queue.shift();
    this._refillQueue();
    this.px = SPAWN_X;
    this.py = DEAD_ROW;
    this.pdir = 0;
    this.p_color = pair[0];
    this.c_color = pair[1];
    this.chain = 0;
    this._lastBlockedRot = [0, 0];
    this.active = true;
    return true;
  };

  PP.move = function (dx) {
    if (!this.active || this.game_over) return false;
    if (this._pairFits(this.px + dx, this.py, this.pdir)) {
      this.px += dx;
      this._lastBlockedRot = [0, 0];
      return true;
    }
    return false;
  };

  PP.rotate = function (delta, nowMs) {
    if (!this.active || this.game_over) return false;
    var now = (nowMs === undefined || nowMs === null) ? (global.performance ? global.performance.now() : Date.now()) : nowMs;
    var d = delta >= 0 ? 1 : -1;
    var nd = (this.pdir + d + 4) % 4;

    var kicks = [[0, 0]];
    if (nd === 1) kicks.push([-1, 0]);
    else if (nd === 3) kicks.push([1, 0]);
    else if (nd === 2) kicks.push([0, -1]);
    if (nd === 0 && this.py === 0) kicks.push([0, 1]);

    for (var i = 0; i < kicks.length; i++) {
      var kx = kicks[i][0], ky = kicks[i][1];
      if (this._pairFits(this.px + kx, this.py + ky, nd)) {
        this.px += kx;
        this.py += ky;
        this.pdir = nd;
        this._lastBlockedRot = [0, 0];
        return true;
      }
    }

    // 2-tap 180° quick-turn when wedged vertically
    if (this.pdir === 0 || this.pdir === 2) {
      var prevD = this._lastBlockedRot[0], prevT = this._lastBlockedRot[1];
      if (prevD === d && (now - prevT) <= QUICK_TURN_WINDOW) {
        var flipDir = (this.pdir + 2) % 4;
        var fk = flipDir === 2 ? [[0, 0], [0, -1], [0, 1]] : [[0, 0], [0, 1], [0, -1]];
        for (var j = 0; j < fk.length; j++) {
          if (this._pairFits(this.px + fk[j][0], this.py + fk[j][1], flipDir)) {
            this.px += fk[j][0];
            this.py += fk[j][1];
            this.pdir = flipDir;
            this._lastBlockedRot = [0, 0];
            return true;
          }
        }
      }
      this._lastBlockedRot = [d, now];
    }
    return false;
  };

  PP.isGrounded = function () {
    if (!this.active) return false;
    return !this._pairFits(this.px, this.py + 1, this.pdir);
  };

  PP.gravityStep = function () {
    if (!this.active || this.game_over) return false;
    if (this._pairFits(this.px, this.py + 1, this.pdir)) {
      this.py += 1;
      return true;
    }
    return false;
  };

  PP.softDrop = function () {
    if (!this.active || this.game_over) return false;
    if (this._pairFits(this.px, this.py + 1, this.pdir)) {
      this.py += 1;
      this.score += 1;
      return true;
    }
    return false;
  };

  PP.lockPair = function () {
    if (!this.active) return 0;
    var cells = this.pairCells();
    var x1 = cells[0][0], y1 = cells[0][1];
    var x2 = cells[1][0], y2 = cells[1][1];
    if (y1 >= 0 && y1 < PUYO_TOTAL_H && x1 >= 0 && x1 < PUYO_W) this.board[y1][x1] = this.p_color;
    if (y2 >= 0 && y2 < PUYO_TOTAL_H && x2 >= 0 && x2 < PUYO_W) this.board[y2][x2] = this.c_color;
    this.active = false;
    this.pairs_placed += 1;
    return this.applyGravity();
  };

  PP.applyGravity = function () {
    var moved = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var writeY = PUYO_TOTAL_H - 1;
      for (var y = PUYO_TOTAL_H - 1; y >= 0; y--) {
        var c = this.board[y][x];
        if (c !== 0) {
          if (y !== writeY) {
            this.board[writeY][x] = c;
            this.board[y][x] = 0;
            moved += 1;
          }
          writeY -= 1;
        }
      }
    }
    return moved;
  };

  PP.findGroups = function () {
    var visited = [];
    for (var vy = 0; vy < PUYO_TOTAL_H; vy++) {
      visited.push([false, false, false, false, false, false]);
    }
    var groups = [];
    for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
      for (var x = 0; x < PUYO_W; x++) {
        var col = this.board[y][x];
        if (col === 0 || col === OJAMA_COLOR || visited[y][x]) continue;
        var comp = [];
        var q = [[x, y]];
        var head = 0;
        visited[y][x] = true;
        while (head < q.length) {
          var cur = q[head++];
          var cx = cur[0], cy = cur[1];
          comp.push([cx, cy]);
          for (var d = 0; d < 4; d++) {
            var nx = cx + DIR_OFFSETS[d][0], ny = cy + DIR_OFFSETS[d][1];
            if (nx >= 0 && nx < PUYO_W && ny >= DEAD_ROW && ny < PUYO_TOTAL_H &&
                !visited[ny][nx] && this.board[ny][nx] === col) {
              visited[ny][nx] = true;
              q.push([nx, ny]);
            }
          }
        }
        if (comp.length >= 4) groups.push([col, comp]);
      }
    }
    return groups;
  };

  PP.clearGroups = function (groups, elapsedSec) {
    if (!groups || !groups.length) return null;
    this.chain += 1;
    if (this.chain > this.max_chain) this.max_chain = this.chain;
    var sc = calcScore(groups, this.chain);
    var cells = [], popped = {};
    for (var i = 0; i < groups.length; i++) {
      var col = groups[i][0], comp = groups[i][1];
      for (var j = 0; j < comp.length; j++) {
        var gx = comp[j][0], gy = comp[j][1];
        this.board[gy][gx] = 0;
        cells.push([gx, gy, col]);
        popped[gx + "," + gy] = [gx, gy];
      }
    }
    // Adjacent visible ojama removal
    var ojamaCells = [], seenOj = {};
    var keys = Object.keys(popped);
    for (var k = 0; k < keys.length; k++) {
      var px = popped[keys[k]][0], py = popped[keys[k]][1];
      for (var d = 0; d < 4; d++) {
        var nx = px + DIR_OFFSETS[d][0], ny = py + DIR_OFFSETS[d][1];
        var nk = nx + "," + ny;
        if (nx >= 0 && nx < PUYO_W && ny >= DEAD_ROW && ny < PUYO_TOTAL_H &&
            !seenOj[nk] && this.board[ny][nx] === OJAMA_COLOR) {
          this.board[ny][nx] = 0;
          seenOj[nk] = true;
          ojamaCells.push([nx, ny, OJAMA_COLOR]);
        }
      }
    }
    this.score += sc.gained;
    this.cleared_puyos += sc.totalPuyos;
    var levelUp = this.updateLevel(elapsedSec || 0);

    var totalPts = sc.gained + this.attack_carry;
    var rawAtk = Math.floor(totalPts / this.puyo_div);
    this.attack_carry = totalPts % this.puyo_div;
    var canceled = Math.min(this.incoming, rawAtk);
    this.incoming -= canceled;
    var attack = rawAtk - canceled;

    return {
      chain: this.chain,
      gained: sc.gained,
      puyos: sc.totalPuyos,
      mult: sc.mult,
      bonuses: sc.bonuses,
      level_up: levelUp,
      cells: cells,
      ojama_cells: ojamaCells,
      attack: attack,
      canceled: canceled
    };
  };

  PP.addIncoming = function (count) {
    var n = Math.max(0, Math.trunc(count || 0));
    if (n > 0) this.incoming += n;
  };

  PP.dropIncoming = function () {
    if (this.incoming <= 0) return 0;
    var dropN = Math.min(this.incoming, this.puyo_max_drop);
    this.incoming -= dropN;
    var fullRows = Math.floor(dropN / PUYO_W);
    var rem = dropN % PUYO_W;
    var colCounts = [fullRows, fullRows, fullRows, fullRows, fullRows, fullRows];
    if (rem > 0) {
      var cols = [0, 1, 2, 3, 4, 5];
      for (var i = cols.length - 1; i > 0; i--) {
        var j = Math.floor(this.ojamaRng() * (i + 1));
        var tmp = cols[i]; cols[i] = cols[j]; cols[j] = tmp;
      }
      for (var r = 0; r < rem; r++) colCounts[cols[r]] += 1;
    }
    var placed = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var need = colCounts[x];
      if (need <= 0) continue;
      for (var y = 0; y < PUYO_TOTAL_H && need > 0; y++) {
        if (this.board[y][x] === 0) {
          this.board[y][x] = OJAMA_COLOR;
          placed += 1;
          need -= 1;
        }
      }
    }
    if (placed > 0) this.applyGravity();
    return placed;
  };

  PP.boardSnapshot = function () {
    var b = "";
    for (var y = 0; y < PUYO_TOTAL_H; y++) {
      for (var x = 0; x < PUYO_W; x++) b += String(this.board[y][x]);
    }
    var pi = this.active ? (this.p_color * 10 + this.c_color) : -1;
    return {
      b: b, pi: pi, r: this.pdir, x: this.px, y: this.py,
      sc: this.score, ln: this.cleared_puyos, inc: this.incoming, k: "p"
    };
  };

  PP.isBoardEmpty = function () {
    for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
      for (var x = 0; x < PUYO_W; x++) {
        if (this.board[y][x] !== 0) return false;
      }
    }
    return true;
  };

  PP.finishChainCycle = function () {
    var allClear = false, acAttack = 0, acCanceled = 0;
    if (this.chain > 0 && this.isBoardEmpty()) {
      allClear = true;
      this.all_clears += 1;
      this.score += ALL_CLEAR_BONUS;
      var totalPts = ALL_CLEAR_BONUS + this.attack_carry;
      var rawAc = Math.floor(totalPts / this.puyo_div);
      this.attack_carry = totalPts % this.puyo_div;
      acCanceled = Math.min(this.incoming, rawAc);
      this.incoming -= acCanceled;
      acAttack = rawAc - acCanceled;
    }
    var droppedOjama = 0;
    if (this.chain === 0 && this.incoming > 0) {
      droppedOjama = this.dropIncoming();
    }
    if (this.board[DEAD_ROW][SPAWN_X] !== 0) {
      this.game_over = true;
      this.active = false;
      return {
        all_clear: allClear, game_over: true,
        dropped_ojama: droppedOjama, ac_attack: acAttack, ac_canceled: acCanceled
      };
    }
    var ok = this.spawnPair();
    return {
      all_clear: allClear, game_over: !ok,
      dropped_ojama: droppedOjama, ac_attack: acAttack, ac_canceled: acCanceled
    };
  };

  PP.updateLevel = function (elapsedSec) {
    var lvClear = Math.floor(this.cleared_puyos / 28) + 1;
    var lvTime = Math.floor(Math.max(0, elapsedSec || 0) / 45) + 1;
    var newLv = Math.max(1, Math.min(MAX_LEVEL, Math.max(this.level, lvClear, lvTime)));
    if (newLv > this.level) {
      this.level = newLv;
      return true;
    }
    return false;
  };

  // ==========================================================
  // PuyoAI (4 tiers matching PC PuyoAI)
  // ==========================================================
  function PuyoAI(level, seed) {
    this.level = AI_LEVELS[level] ? level : "중급";
    this.cfg = AI_LEVELS[this.level];
    this.rng = makeRng((seed || Date.now()) >>> 0);
  }

  var PA = PuyoAI.prototype;

  PA._clone = function (core) {
    var c = new PuyoCore({ seed: core.seed, puyo_div: core.puyo_div, puyo_max_drop: core.puyo_max_drop });
    c.board = core.board.map(function (r) { return r.slice(); });
    c.px = core.px; c.py = core.py; c.pdir = core.pdir;
    c.p_color = core.p_color; c.c_color = core.c_color;
    c.active = core.active;
    c.incoming = core.incoming;
    c.attack_carry = core.attack_carry;
    return c;
  };

  PA._evalBoard = function (board, chainScore, chains) {
    var heights = [], adjSame = 0;
    for (var x = 0; x < PUYO_W; x++) {
      var h = 0;
      for (var y = DEAD_ROW; y < PUYO_TOTAL_H; y++) {
        var col = board[y][x];
        if (col !== 0) {
          if (h === 0) h = PUYO_TOTAL_H - y;
          if (col !== OJAMA_COLOR) {
            if (x + 1 < PUYO_W && board[y][x + 1] === col) adjSame += 1;
            if (y + 1 < PUYO_TOTAL_H && board[y + 1][x] === col) adjSame += 1;
          }
        }
      }
      heights.push(h);
    }
    var maxH = 0, bump = 0;
    for (var i = 0; i < heights.length; i++) {
      if (heights[i] > maxH) maxH = heights[i];
      if (i + 1 < heights.length) bump += Math.abs(heights[i] - heights[i + 1]);
    }
    var col2H = heights[SPAWN_X] || 0;
    var deathPen = board[DEAD_ROW][SPAWN_X] !== 0 ? 500.0 : 0.0;
    return (chainScore * 0.25 + chains * 28.0 + adjSame * 11.0
            - maxH * 7.5 - col2H * 14.0 - bump * 2.5 - deathPen);
  };

  PA.choosePlacement = function (core) {
    if (!core.active || core.game_over) return [core.px, core.pdir];
    var best = null, bestSc = -1e18;
    var noise = this.cfg.noise;
    for (var d = 0; d < 4; d++) {
      for (var x = 0; x < PUYO_W; x++) {
        var sim = this._clone(core);
        if (!sim._pairFits(x, DEAD_ROW, d)) continue;
        sim.px = x; sim.py = DEAD_ROW; sim.pdir = d;
        while (sim.gravityStep()) {}
        sim.lockPair();
        var cScore = 0, chains = 0;
        while (true) {
          var gr = sim.findGroups();
          if (!gr.length) break;
          var r = sim.clearGroups(gr, 0);
          if (r) { cScore += r.gained; chains += 1; }
          sim.applyGravity();
        }
        var sc = this._evalBoard(sim.board, cScore, chains);
        if (noise > 0) sc += (this.rng() * 2 - 1) * noise;
        if (sc > bestSc) { bestSc = sc; best = [x, d]; }
      }
    }
    return best || [core.px, core.pdir];
  };

  PA.stepCore = function (core) {
    if (!core || core.game_over) return { attack: 0, game_over: true };
    var move = this.choosePlacement(core);
    var tx = move[0], td = move[1];
    if (core._pairFits(tx, DEAD_ROW, td)) {
      core.px = tx; core.py = DEAD_ROW; core.pdir = td;
    }
    while (core.gravityStep()) {}
    core.lockPair();
    var atk = 0;
    while (true) {
      var gr = core.findGroups();
      if (!gr.length) break;
      var r = core.clearGroups(gr, 0);
      if (r && r.attack > 0) atk += r.attack;
      core.applyGravity();
    }
    var fin = core.finishChainCycle();
    atk += (fin && fin.ac_attack) ? fin.ac_attack : 0;
    return { attack: atk, game_over: !!core.game_over };
  };

  NT.Puyo = {
    VERSION: "5.10.0",
    W: PUYO_W, VISIBLE_H: PUYO_VISIBLE_H, TOTAL_H: PUYO_TOTAL_H,
    SPAWN_X: SPAWN_X, DEAD_ROW: DEAD_ROW, NUM_COLORS: NUM_COLORS, OJAMA_COLOR: OJAMA_COLOR,
    DIR_OFFSETS: DIR_OFFSETS, ALL_CLEAR_BONUS: ALL_CLEAR_BONUS,
    QUICK_TURN_WINDOW: QUICK_TURN_WINDOW, LOCK_DELAY: LOCK_DELAY,
    MAX_LOCK_RESETS: MAX_LOCK_RESETS, SOFT_DROP_MS: SOFT_DROP_MS,
    MAX_LEVEL: MAX_LEVEL, COUNTDOWN_NUM_MS: COUNTDOWN_NUM_MS, COUNTDOWN_GO_MS: COUNTDOWN_GO_MS,
    COLORS: PUYO_COLORS, AI_LEVELS: AI_LEVELS,
    levelGravityMs: levelGravityMs,
    calcScore: calcScore,
    drawCell: drawCell,
    PuyoCore: PuyoCore,
    PuyoAI: PuyoAI
  };
})(window);
