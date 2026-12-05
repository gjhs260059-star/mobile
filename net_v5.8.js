/* NEON TETRIS v5.9.0-mobile — net_v5.8.js
 *
 * Online P2P multiplayer over MQTT 3.1.1 over WebSocket, 100% wire-compatible
 * with PC tetris_net.py (OnlineNet v5.9.0, topic root "neontetris_online_v2"):
 *   {root}/{code}/ctrl          room control (JOIN/JOIN_OK/JOIN_FAIL/STATE/SYNC/
 *                               READY/ROLE_REQ/ROLE_FAIL/KIND/RULES/START/DEAD/
 *                               HOST_TRANSFER/OFFLINE/RECONNECTED/LEAVE/CHAT)
 *   {root}/{code}/atk/{cid}     direct attacks (up to 500 for Puyo chains)
 *   {root}/{code}/b/{cid}       9-field board snapshots (k: "t" | "p")
 *
 * Includes: pure-JS sync SHA-256 room password hash, host auto/manual transfer,
 * 12s reconnect grace + SYNC + pending attack flush, O8/O11/O12 guards,
 * 350ms cooldown chat/emotes with self-dedup, and dynamic /b/{cid} subscribe/unsubscribe.
 */
(function (global) {
  "use strict";
  var NT = global.NT = global.NT || {};

  // ==========================================================
  // Constants (PC tetris_net.py v5.8.0 parity)
  // ==========================================================
  var MQTT_HOST = "broker.hivemq.com";
  var MQTT_WS_PORT = 8884;
  var MQTT_WS_PATH = "/mqtt";
  var MQTT_KEEPALIVE = 30;
  var MQTT_ROOT = "neontetris_online_v2";
  var VERSION = "5.10.0";
  var MAX_PLAYERS = 20;
  var CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var BOARD_KEYS = ["b", "pi", "r", "x", "y", "sc", "ln", "inc", "k"];
  var VALID_KINDS = { t: true, p: true };
  var MAX_ATTACK_LINES = 500;
  var MAX_BG_B64 = 24576;
  var B64_RE = /^[A-Za-z0-9+/=]+$/;
  var RECONNECT_GRACE = 12000;
  var CHAT_COOLDOWN_MS = 350;
  var SPEC_INTERVAL_MS = 500;
  var WATCHDOG_STEP = 1000;
  var JOIN_RETRY_MS = 2000;
  var JOIN_TIMEOUT_MS = 10000;

  var MQTT_MAX_PACKET = 256 * 1024;
  var BACKOFF = [1000, 2000, 4000, 8000, 15000];
  var CONNACK_TIMEOUT = 10000;
  var CHECK_TIMEOUT = 6000;

  // ==========================================================
  // Pure-JS synchronous SHA-256 (works on file://, http://, https://, Node)
  // ==========================================================
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  var te = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  var td = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
  function utf8(s) {
    if (te) return Array.prototype.slice.call(te.encode(s));
    var out = [], str = unescape(encodeURIComponent(s));
    for (var i = 0; i < str.length; i++) out.push(str.charCodeAt(i));
    return out;
  }
  function fromUtf8(bytes) {
    if (td) return td.decode(bytes);
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    try { return decodeURIComponent(escape(s)); } catch (e) { return ""; }
  }

  function sha256Hex(str) {
    var msg = utf8(String(str));
    var bitLen = msg.length * 8;
    msg.push(0x80);
    while ((msg.length % 64) !== 56) msg.push(0);
    var hi = Math.floor(bitLen / 0x100000000);
    var lo = bitLen >>> 0;
    msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    msg.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Int32Array(64);
    for (var i = 0; i < msg.length; i += 64) {
      for (var t = 0; t < 16; t++) {
        var j = i + t * 4;
        w[t] = (msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3];
      }
      for (t = 16; t < 64; t++) {
        var s0 = ((w[t - 15] >>> 7) | (w[t - 15] << 25)) ^ ((w[t - 15] >>> 18) | (w[t - 15] << 14)) ^ (w[t - 15] >>> 3);
        var s1 = ((w[t - 2] >>> 17) | (w[t - 2] << 15)) ^ ((w[t - 2] >>> 19) | (w[t - 2] << 13)) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ ((~e) & g);
        var t1 = (h + S1 + ch + SHA_K[t] + w[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    var hs = [h0, h1, h2, h3, h4, h5, h6, h7], hex = "";
    for (t = 0; t < 8; t++) hex += ("00000000" + (hs[t] >>> 0).toString(16)).slice(-8);
    return hex;
  }

  /** Matches PC tetris_net.py _hash_pw(pw) byte-for-byte */
  function hashPw(pw) {
    var p = String(pw || "").trim();
    if (!p) return "";
    return sha256Hex("nt_pw:" + p).slice(0, 24);
  }

  /** Matches PC tetris_net.py _ver_ok(other): MAJOR.MINOR equality */
  function verOk(other) {
    function mm(v) {
      var parts = String(v || "").split(".");
      return parts.length >= 2 ? parts[0] + "." + parts[1] : null;
    }
    var a = mm(other), b = mm(VERSION);
    return a !== null && a === b;
  }

  // ==========================================================
  // Sanitizers & Helpers
  // ==========================================================
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function normKind(k) { return (k === "p") ? "p" : "t"; }
  function normKindsMap(raw, ids) {
    var out = {};
    if (isObj(raw)) {
      Object.keys(raw).forEach(function (k) {
        var nk = cleanNick(k);
        if (nk) out[nk] = normKind(raw[k]);
      });
    }
    if (Array.isArray(ids)) {
      for (var i = 0; i < ids.length; i++) {
        var n = cleanNick(ids[i]);
        if (n && !hasOwn(out, n)) out[n] = "t";
      }
    }
    return out;
  }
  function cleanText(v, max) {
    var s = typeof v === "string" ? v.replace(/[\r\n\t\x00-\x1f]/g, " ").trim() : "";
    return Array.from(s).slice(0, max).join("");
  }
  function cleanNick(v) { return cleanText(v, 20); }
  function cleanCid(v) { return typeof v === "string" ? v.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) : ""; }
  function cleanCode(v) { return String(v || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10); }
  function cleanLines(v) {
    var n = typeof v === "number" ? Math.trunc(v) : parseInt(v, 10);
    return isNaN(n) ? 0 : clamp(n, 0, MAX_ATTACK_LINES);
  }
  function cleanInt(v, def) {
    var n = typeof v === "number" ? Math.trunc(v) : parseInt(v, 10);
    return isNaN(n) ? (def || 0) : n;
  }
  function cleanBoard(msg) {
    if (!isObj(msg)) return null;
    var k = normKind(msg.k);
    var b = msg.b;
    if (k === "p") {
      if (typeof b !== "string" || b.length !== 78 || !/^[0-5]+$/.test(b)) return null;
    } else {
      if (typeof b !== "string" || b.length !== 200 || !/^[0-8]+$/.test(b)) return null;
    }
    var out = { b: b, k: k };
    for (var i = 1; i < BOARD_KEYS.length; i++) {
      var key = BOARD_KEYS[i];
      if (key === "k") continue;
      if (hasOwn(msg, key)) {
        var v = typeof msg[key] === "number" ? Math.trunc(msg[key]) : parseInt(msg[key], 10);
        out[key] = isNaN(v) ? 0 : v;
      } else {
        out[key] = 0;
      }
    }
    if (k === "p") {
      if (!(out.pi === -1 || (out.pi >= 11 && out.pi <= 44))) out.pi = -1;
      out.r = ((out.r % 4) + 4) % 4;
    }
    return out;
  }
  function randBytes(n) {
    var a = new Uint8Array(n);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(a);
    else for (var i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
    return a;
  }
  function randHex(bytes) {
    var a = randBytes(bytes), s = "";
    for (var i = 0; i < a.length; i++) s += ("0" + a[i].toString(16)).slice(-2);
    return s;
  }
  function brokerUrl(override) {
    var u = override || "";
    if (!u && global.NT && global.NT.MQTT_URL) u = global.NT.MQTT_URL;
    return u || ("wss://" + MQTT_HOST + ":" + MQTT_WS_PORT + MQTT_WS_PATH);
  }

  // ==========================================================
  // Minimal MQTT 3.1.1 over WebSocket
  // ==========================================================
  function mqStr(s) {
    var b = utf8(s);
    return [(b.length >> 8) & 255, b.length & 255].concat(b);
  }
  function varLen(n) {
    var out = [];
    do {
      var d = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) d |= 128;
      out.push(d);
    } while (n > 0);
    return out;
  }
  function packet(first, body) {
    return new Uint8Array([first].concat(varLen(body.length), body));
  }
  var Codec = {
    connect: function (clientId, keepalive, will) {
      var flags = 0x02;
      if (will) flags |= 0x04;
      var body = mqStr("MQTT").concat([4, flags, (keepalive >> 8) & 255, keepalive & 255], mqStr(clientId));
      if (will) body = body.concat(mqStr(will.topic), mqStr(will.payload));
      return packet(0x10, body);
    },
    subscribe: function (pid, topic) {
      return packet(0x82, [(pid >> 8) & 255, pid & 255].concat(mqStr(topic), [0]));
    },
    unsubscribe: function (pid, topic) {
      return packet(0xA2, [(pid >> 8) & 255, pid & 255].concat(mqStr(topic)));
    },
    publish: function (topic, payload) {
      return packet(0x30, mqStr(topic).concat(utf8(payload)));
    },
    ack: function (first, pid) { return new Uint8Array([first, 2, (pid >> 8) & 255, pid & 255]); },
    pingreq: function () { return new Uint8Array([0xC0, 0]); },
    disconnect: function () { return new Uint8Array([0xE0, 0]); },
    Parser: function () {
      var buf = new Uint8Array(0);
      this.push = function (chunk) {
        if (!chunk || !chunk.length) return [];
        var merged = new Uint8Array(buf.length + chunk.length);
        merged.set(buf);
        merged.set(chunk, buf.length);
        buf = merged;
        var out = [], off = 0;
        while (off + 2 <= buf.length) {
          var first = buf[off], mul = 1, rem = 0, pos = off + 1, ok = false;
          for (var i = 0; i < 4 && pos < buf.length; i++) {
            var b = buf[pos++];
            rem += (b & 127) * mul;
            if ((b & 128) === 0) { ok = true; break; }
            mul *= 128;
          }
          if (!ok) {
            if (pos - (off + 1) >= 4) throw new Error("malformed remaining length");
            break;
          }
          if (rem > MQTT_MAX_PACKET) throw new Error("packet too large");
          if (pos + rem > buf.length) break;
          out.push({ type: first >> 4, flags: first & 15, body: buf.subarray(pos, pos + rem) });
          off = pos + rem;
        }
        buf = off ? buf.slice(off) : buf;
        return out;
      };
    },
    parsePublish: function (flags, body) {
      if (body.length < 2) throw new Error("short publish");
      var tlen = (body[0] << 8) | body[1], off = 2 + tlen;
      if (off > body.length) throw new Error("short topic");
      var topic = fromUtf8(body.subarray(2, off));
      var qos = (flags >> 1) & 3, pid = 0;
      if (qos) {
        if (off + 2 > body.length) throw new Error("short pid");
        pid = (body[off] << 8) | body[off + 1];
        off += 2;
      }
      return { topic: topic, payload: fromUtf8(body.subarray(off)), qos: qos, pid: pid };
    }
  };

  function defaultTransport(url) {
    var WS = global.WebSocket;
    if (!WS) throw new Error("WebSocket unavailable");
    var ws = new WS(url, ["mqtt"]);
    ws.binaryType = "arraybuffer";
    return ws;
  }

  function MiniMqtt(opts) {
    this.o = opts || {};
    this.transport = this.o.transport || defaultTransport;
    this.state = "idle";
    this.ws = null;
    this.parser = null;
    this.pid = 0;
    this.attempt = 0;
    this.lastSend = 0;
    this.lastRecv = 0;
    this.pingAt = 0;
    this.timers = {};
    this.everUp = false;
  }
  var MP = MiniMqtt.prototype;
  MP._call = function (name) {
    var fn = this.o[name];
    if (typeof fn === "function") {
      try { fn.apply(null, Array.prototype.slice.call(arguments, 1)); }
      catch (e) { /* listener errors must not kill the link */ }
    }
  };
  MP._clear = function (name) {
    if (name) {
      if (name === "ka") clearInterval(this.timers[name]);
      else clearTimeout(this.timers[name]);
      delete this.timers[name];
      return;
    }
    var self = this;
    Object.keys(this.timers).forEach(function (k) {
      if (k === "ka") clearInterval(self.timers[k]);
      else clearTimeout(self.timers[k]);
      delete self.timers[k];
    });
  };
  MP.isUp = function () { return this.state === "up"; };
  MP.start = function () {
    if (this.state === "closed") return;
    this._clear();
    var self = this, ws;
    this.state = "connecting";
    try { ws = this.transport(this.o.url); }
    catch (e) { this._drop("open_error", e); return; }
    this.ws = ws;
    this.parser = new Codec.Parser();
    this.pingAt = 0;
    this.timers.conn = setTimeout(function () { if (self.ws === ws) self._drop("timeout"); }, CONNACK_TIMEOUT);
    ws.onopen = function () {
      if (self.ws !== ws) return;
      self._send(Codec.connect(self.o.clientId, self.o.keepalive || MQTT_KEEPALIVE, self.o.will || null));
    };
    ws.onmessage = function (ev) {
      if (self.ws !== ws) return;
      var d = ev.data;
      if (d instanceof ArrayBuffer) self._feed(new Uint8Array(d));
      else if (typeof Uint8Array !== "undefined" && d instanceof Uint8Array) self._feed(d);
      else if (d && typeof d.arrayBuffer === "function") {
        d.arrayBuffer().then(function (ab) { if (self.ws === ws) self._feed(new Uint8Array(ab)); });
      }
    };
    ws.onerror = function () { if (self.ws === ws) self._drop("error"); };
    ws.onclose = function () { if (self.ws === ws) self._drop("close"); };
  };
  MP._send = function (bytes) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try { this.ws.send(bytes); this.lastSend = Date.now(); return true; }
    catch (e) { return false; }
  };
  MP._feed = function (chunk) {
    this.lastRecv = Date.now();
    var pkts;
    try { pkts = this.parser.push(chunk); } catch (e) { this._drop("protocol"); return; }
    for (var i = 0; i < pkts.length && this.state !== "closed"; i++) this._handle(pkts[i]);
  };
  MP._handle = function (p) {
    var self = this;
    if (p.type === 2) {
      if (this.state !== "connecting" || p.body.length < 2 || p.body[1] !== 0) {
        this._drop("connack"); return;
      }
      this._clear("conn");
      this.state = "up";
      this.attempt = 0;
      this.lastSend = this.lastRecv = Date.now();
      var ka = (this.o.keepalive || MQTT_KEEPALIVE) * 1000;
      this.timers.ka = setInterval(function () { self._keepalive(ka); }, Math.max(1000, Math.floor(ka / 3)));
      var re = this.everUp;
      this.everUp = true;
      this._call("onConnect", re);
    } else if (p.type === 3) {
      var m;
      try { m = Codec.parsePublish(p.flags, p.body); } catch (e) { return; }
      if (m.qos === 1) this._send(Codec.ack(0x40, m.pid));
      else if (m.qos === 2) this._send(Codec.ack(0x50, m.pid));
      this._call("onMessage", m.topic, m.payload);
    } else if (p.type === 6 && p.body.length >= 2) {
      this._send(Codec.ack(0x70, (p.body[0] << 8) | p.body[1]));
    } else if (p.type === 13) {
      this.pingAt = 0;
      this._clear("check");
    }
  };
  MP._keepalive = function (ka) {
    if (this.state !== "up") return;
    var now = Date.now();
    if (this.pingAt && now - this.pingAt > ka) { this._drop("ping_timeout"); return; }
    if (!this.pingAt && now - Math.max(this.lastSend, this.lastRecv) >= ka * 0.8) {
      if (this._send(Codec.pingreq())) this.pingAt = now;
    }
  };
  MP.publish = function (topic, payload) {
    if (this.state !== "up") return false;
    return this._send(Codec.publish(topic, payload));
  };
  MP.subscribe = function (topic) {
    if (this.state !== "up") return false;
    this.pid = (this.pid % 65535) + 1;
    return this._send(Codec.subscribe(this.pid, topic));
  };
  MP.unsubscribe = function (topic) {
    if (this.state !== "up") return false;
    this.pid = (this.pid % 65535) + 1;
    return this._send(Codec.unsubscribe(this.pid, topic));
  };
  MP.kick = function () {
    if (this.state === "closed") return;
    if (this.state === "wait") { this._clear("retry"); this.attempt = 0; this.start(); return; }
    if (this.state !== "up") return;
    if (!this._send(Codec.pingreq())) { this._drop("send"); return; }
    var self = this;
    this.pingAt = Date.now();
    this._clear("check");
    this.timers.check = setTimeout(function () {
      if (self.state === "up" && self.pingAt) self._drop("stale");
    }, CHECK_TIMEOUT);
  };
  MP._drop = function (reason) {
    if (this.state === "closed" || this.state === "wait") return;
    var wasUp = this.state === "up";
    this._clear();
    var ws = this.ws;
    this.ws = null;
    if (ws) { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; try { ws.close(); } catch (e) { /* ignore */ } }
    if (this.o.reconnect === false) {
      this.state = "closed";
      this._call("onDrop", reason, wasUp, false);
      return;
    }
    this.state = "wait";
    var delay = BACKOFF[Math.min(this.attempt++, BACKOFF.length - 1)];
    this._call("onDrop", reason, wasUp, true);
    var self = this;
    this.timers.retry = setTimeout(function () { if (self.state === "wait") self.start(); }, delay);
  };
  MP.end = function (immediate) {
    if (this.state === "closed") return;
    this.state = "closed";
    this._clear();
    var ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      if (!immediate && ws.readyState === 1) {
        try { ws.send(Codec.disconnect()); } catch (e) { /* ignore */ }
      }
      try { ws.close(); } catch (e) { /* ignore */ }
    }
  };

  function validateBgB64(img) {
    if (typeof img !== "string" || img.length < 4 || img.length > MAX_BG_B64) return "";
    if (!B64_RE.test(img)) return "";
    var dec = null;
    try {
      if (typeof global.atob === "function") {
        dec = global.atob(img);
        if (dec.length < 4 || dec.charCodeAt(0) !== 0xFF || dec.charCodeAt(1) !== 0xD8) return "";
      } else if (typeof Buffer === "function") {
        var buf = Buffer.from(img, "base64");
        if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return "";
      } else {
        return "";
      }
    } catch (e) {
      return "";
    }
    return img;
  }

  // ==========================================================
  // NetworkManager (PC OnlineNet v5.8.0 P2P parity)
  // ==========================================================
  function NetworkManager(opts) {
    opts = opts || {};
    this._transport = opts.transport || null;
    this._url = opts.url || "";
    this._watchdogStep = opts.watchdogStepMs || WATCHDOG_STEP;
    this._graceMs = opts.graceMs || RECONNECT_GRACE;
    this._joinRetryMs = opts.joinRetryMs || JOIN_RETRY_MS;
    this._joinTimeoutMs = opts.joinTimeoutMs || JOIN_TIMEOUT_MS;
    this.events = [];
    this._listeners = [];
    this.nickname = "Player_" + (100 + Math.floor(Math.random() * 900));
    this.myBgB64 = "";              // 공유용 보드 배경 JPEG Base64 (reset()에서 보존)
    this._bgRlTs = [];              // BG 응답 레이트 리밋 (1초 최대 2회)
    this.session = 0;
    this.reset();
  }
  var NP = NetworkManager.prototype;

  NP.reset = function () {
    this.isHost = false;
    this.connected = false;
    this.isReady = false;
    this.inGame = false;
    this.roomName = "";
    this.matchId = 0;
    this.lastResult = NoneToNull(null);

    this.online = false;
    this.code = "";
    this.cid = "";
    this.hostCid = "";
    this.topicRoot = "";
    this.mq = null;
    this._onlineJoined = false;
    this._reconnecting = false;

    this.members = {};              // {cid: {cid, id, order, ready, spec, offline, kind}}
    this.nextOrder = 0;
    this.offlineDeadlines = {};     // {cid: timestampMs}
    this._pendingAttacks = {};      // {targetCid: [{from, from_cid, lines, match_id}]}

    this.players = [];              // [{id, ready, is_host, spec, offline, kind}]
    this.matchIds = [];
    this.matchCids = {};            // {nick: cid}
    this.matchKinds = {};           // {nick: "t" | "p"}
    this.alive = new Set();
    this.deadOrder = [];

    this.hostSpec = false;
    this.wantSpec = false;
    this.rulesInfo = null;
    this.roomPwHash = "";
    this.joinPwHash = "";
    this._lastChatTs = 0;

    this.watchedCids = new Set();   // active /b/{cid} subscriptions
    this._watchNicks = [];
    this.lastBoard = {};
    this._rxSentAt = {};

    this._stopTimers();
  };

  function NoneToNull(v) { return v === undefined ? null : v; }

  NP._stopTimers = function () {
    if (this._wdTimer) { clearInterval(this._wdTimer); this._wdTimer = null; }
    if (this._joinTimer) { clearInterval(this._joinTimer); this._joinTimer = null; }
    if (this._joinFailTimer) { clearTimeout(this._joinFailTimer); this._joinFailTimer = null; }
  };

  NP.emit = function (kind, kw) {
    var ev = Object.assign({ type: kind }, kw || {});
    this.events.push(ev);
    if (this.events.length > 500) this.events.splice(0, this.events.length - 500);
    var ls = this._listeners.slice();
    for (var i = 0; i < ls.length; i++) {
      try { ls[i](ev); } catch (e) { /* listener errors must not break net */ }
    }
  };
  NP.poll = function () { return this.events.length ? this.events.shift() : null; };
  NP.flush = function () { this.events.length = 0; };
  NP.on = function (fn) { if (typeof fn === "function") this._listeners.push(fn); return fn; };
  NP.off = function (fn) { this._listeners = this._listeners.filter(function (f) { return f !== fn; }); };
  NP.aliveList = function () { return Array.from(this.alive); };

  NP._mqPublish = function (topic, data) {
    if (!this.mq || !this.mq.isUp()) return false;
    var payload = typeof data === "string" ? data : JSON.stringify(data);
    return this.mq.publish(topic, payload);
  };

  NP._orderedMembers = function () {
    var self = this;
    return Object.keys(this.members)
      .map(function (c) { return self.members[c]; })
      .sort(function (a, b) { return (a.order - b.order) || (a.cid < b.cid ? -1 : 1); });
  };

  NP.buildPlayers = function () {
    var hcid = this.hostCid;
    return this._orderedMembers().map(function (m) {
      return {
        id: m.id,
        ready: m.cid === hcid ? true : !!m.ready,
        is_host: m.cid === hcid,
        spec: !!m.spec,
        offline: !!m.offline,
        kind: normKind(m.kind)
      };
    });
  };

  NP._emitPlayers = function () {
    this.players = this.buildPlayers();
    this.emit("PLAYERS", { players: this.players.slice() });
  };

  NP._playerCount = function () {
    var n = 0;
    var keys = Object.keys(this.members);
    for (var i = 0; i < keys.length; i++) {
      if (!this.members[keys[i]].spec) n++;
    }
    return n;
  };

  NP._cidByNick = function (nick) {
    var keys = Object.keys(this.members);
    for (var i = 0; i < keys.length; i++) {
      if (this.members[keys[i]].id === nick) return keys[i];
    }
    if (hasOwn(this.matchCids, nick)) return this.matchCids[nick];
    return "";
  };

  NP._isSyncResponder = function () {
    var hostM = this.members[this.hostCid];
    if (hostM && !hostM.offline) return this.cid === this.hostCid;
    var ord = this._orderedMembers();
    for (var i = 0; i < ord.length; i++) {
      if (!ord[i].offline) return ord[i].cid === this.cid;
    }
    return false;
  };

  NP.stateSnapshot = function () {
    var ordered = this._orderedMembers();
    return {
      room_name: this.roomName,
      host_cid: this.hostCid,
      next_order: this.nextOrder,
      members: ordered.map(function (m) {
        return {
          cid: m.cid, id: m.id, order: m.order,
          ready: !!m.ready, spec: !!m.spec,
          offline: !!m.offline, kind: normKind(m.kind)
        };
      }),
      in_game: this.inGame,
      match_id: this.matchId,
      match_ids: this.matchIds.slice(),
      match_cids: Object.assign({}, this.matchCids),
      match_kinds: Object.assign({}, this.matchKinds),
      dead: this.deadOrder.slice(),
      rules_info: this.rulesInfo,
      pw_hash: this.roomPwHash,
      last_result: this.inGame ? null : this.lastResult
    };
  };

  NP.applyState = function (st) {
    if (!isObj(st)) return { hostChg: null, rulesChg: null };
    var oldHost = this.hostCid;
    if (typeof st.room_name === "string" && st.room_name) this.roomName = cleanText(st.room_name, 30);
    if (typeof st.next_order === "number" && Number.isInteger(st.next_order)) {
      this.nextOrder = Math.max(this.nextOrder, st.next_order);
    }
    if (Array.isArray(st.members)) {
      var nm = {};
      for (var i = 0; i < st.members.length && i < MAX_PLAYERS * 2; i++) {
        var m = st.members[i];
        if (!isObj(m)) continue;
        var c = cleanCid(m.cid), id = cleanNick(m.id);
        if (!c || !id) continue;
        var ord = cleanInt(m.order, -1);
        if (ord < 0) continue;
        nm[c] = {
          cid: c, id: id, order: ord,
          ready: !!m.ready, spec: !!m.spec,
          offline: !!m.offline, kind: normKind(m.kind)
        };
      }
      if (Object.keys(nm).length) {
        this.members = nm;
        var self = this;
        Object.keys(this.offlineDeadlines).forEach(function (c) {
          if (!hasOwn(self.members, c) || !self.members[c].offline) delete self.offlineDeadlines[c];
        });
        var now = Date.now();
        Object.keys(this.members).forEach(function (c) {
          if (self.members[c].offline && !hasOwn(self.offlineDeadlines, c) && c !== self.cid) {
            self.offlineDeadlines[c] = now + self._graceMs;
          }
        });
      }
    }
    var newHost = cleanCid(st.host_cid);
    var hostChg = null;
    if (newHost) {
      this.hostCid = newHost;
      this.isHost = (this.cid === newHost);
      if (hasOwn(this.members, this.cid)) {
        this.hostSpec = !!this.members[this.cid].spec;
        this.isReady = this.isHost || !!this.members[this.cid].ready;
      }
      if (oldHost && oldHost !== newHost) {
        var hnick = hasOwn(this.members, newHost) ? this.members[newHost].id : "";
        hostChg = { host: hnick, isMe: this.isHost };
      }
    }
    if (isObj(st.match_cids)) {
      var mc = {};
      Object.keys(st.match_cids).forEach(function (k) {
        var nk = cleanNick(k), cv = cleanCid(st.match_cids[k]);
        if (nk && cv) mc[nk] = cv;
      });
      this.matchCids = mc;
    }
    if (isObj(st.match_kinds)) {
      this.matchKinds = normKindsMap(st.match_kinds);
    }
    if (typeof st.pw_hash === "string") {
      this.roomPwHash = st.pw_hash.slice(0, 32);
    }
    var rulesChg = null;
    if (isObj(st.rules_info)) {
      var prev = JSON.stringify(this.rulesInfo);
      var next = JSON.stringify(st.rules_info);
      if (prev !== next) {
        this.rulesInfo = st.rules_info;
        rulesChg = st.rules_info;
      }
    }
    return { hostChg: hostChg, rulesChg: rulesChg };
  };

  NP._checkJoin = function (nick, ver, spec, pwHash) {
    if (!verOk(ver)) {
      return ["버전이 달라요 (방장 v" + VERSION + "). 같은 버전(MAJOR.MINOR)으로 맞춰 주세요", "VERSION"];
    }
    if (this.roomPwHash && String(pwHash || "") !== this.roomPwHash) {
      return ["방 비밀번호가 틀렸어요", "PASSWORD"];
    }
    if (!nick) return ["닉네임이 비어 있어요", "NICK"];
    var keys = Object.keys(this.members);
    for (var i = 0; i < keys.length; i++) {
      if (this.members[keys[i]].id === nick) return ["이미 같은 닉네임이 있어요", "NICK"];
    }
    if (!spec) {
      if (this.inGame) return ["이미 게임이 진행 중이에요", "IN_GAME"];
      if (this._playerCount() >= MAX_PLAYERS) return ["방이 가득 찼어요", "FULL"];
    }
    return ["", ""];
  };

  NP._electHost = function (reason) {
    if (this.inGame) return;
    if (hasOwn(this.members, this.hostCid) && !this.members[this.hostCid].offline) return;
    var ord = this._orderedMembers();
    var pick = null;
    for (var i = 0; i < ord.length; i++) {
      if (!ord[i].offline) { pick = ord[i]; break; }
    }
    if (!pick || pick.cid === this.hostCid) return;
    this.hostCid = pick.cid;
    this.isHost = (this.cid === pick.cid);
    pick.ready = true;
    this.isReady = this.isHost || !!(this.members[this.cid] && this.members[this.cid].ready);
    this.emit("HOST_CHANGED", { host: pick.id, is_me: this.isHost, reason: reason || "auto" });
    if (this.isHost) {
      this._mqPublish(this.topicRoot + "/ctrl", {
        type: "STATE", cid: this.cid, state: this.stateSnapshot()
      });
    }
    this._emitPlayers();
  };

  NP._startWatchdog = function (sid) {
    var self = this;
    if (this._wdTimer) clearInterval(this._wdTimer);
    this._wdTimer = setInterval(function () {
      if (self.session !== sid || !self.connected) return;
      var now = Date.now(), expired = [];
      Object.keys(self.offlineDeadlines).forEach(function (c) {
        if (now >= self.offlineDeadlines[c]) expired.push(c);
      });
      for (var i = 0; i < expired.length; i++) {
        var c = expired[i];
        delete self.offlineDeadlines[c];
        var m = self.members[c];
        if (!m || !m.offline) continue;
        var nick = m.id;
        delete self.members[c];
        delete self._pendingAttacks[c];
        if (self.inGame && self.alive.has(nick)) self.markDead(nick);
        if (!self.inGame) self._electHost("offline");
        self._emitPlayers();
      }
    }, this._watchdogStep);
  };

  NP.newCode = function () {
    var a = randBytes(6), s = "";
    for (var i = 0; i < 6; i++) s += CODE_CHARS[a[i] % CODE_CHARS.length];
    return s;
  };

  NP._makeMq = function (sid, root, cid, onConnect) {
    var self = this;
    var will = { topic: root + "/ctrl", payload: JSON.stringify({ type: "OFFLINE", cid: cid, id: self.nickname }) };
    return new MiniMqtt({
      url: brokerUrl(this._url),
      clientId: "nt_" + cid,
      keepalive: MQTT_KEEPALIVE,
      will: will,
      transport: this._transport,
      onConnect: function (re) {
        if (self.session !== sid) return;
        onConnect(re);
      },
      onMessage: function (topic, payload) {
        if (self.session !== sid) return;
        self._onMqttMsg(sid, root, topic, payload);
      },
      onDrop: function (reason, wasUp, willRetry) {
        if (self.session !== sid) return;
        if (willRetry) {
          if (self._onlineJoined) {
            self._reconnecting = true;
            self.emit("RECONNECTING", { reason: reason });
          }
          self.emit("STATUS", { text: "연결이 끊겨 재접속 시도 중..." });
        } else {
          self.connected = false;
          self.emit("DISCONNECTED", { reason: reason });
        }
      }
    });
  };

  // ---------------- Host: create room ----------------
  NP.startOnlineHost = function (roomName, password) {
    this.leave(true);
    var sid = ++this.session;
    this.reset();
    this.online = true;
    this.isHost = true;
    this.isReady = true;
    this.connected = true;
    this._onlineJoined = true;
    this.code = this.newCode();
    this.cid = randHex(4);
    this.hostCid = this.cid;
    this.roomName = cleanText(roomName, 30) || (this.nickname + "의 방");
    this.roomPwHash = hashPw(password);
    this.topicRoot = MQTT_ROOT + "/" + this.code;
    this.members[this.cid] = {
      cid: this.cid, id: this.nickname, order: 0,
      ready: true, spec: false, offline: false, kind: "t"
    };
    this.nextOrder = 1;

    var self = this, root = this.topicRoot, cid = this.cid;
    this.mq = this._makeMq(sid, root, cid, function (re) {
      self.mq.subscribe(root + "/ctrl");
      self.mq.subscribe(root + "/atk/" + cid);
      self.mq.subscribe(root + "/bg/" + cid);
      self.watchedCids.forEach(function (wc) { self.mq.subscribe(root + "/b/" + wc); });
      if (re) {
        self._reconnecting = false;
        self._mqPublish(root + "/ctrl", { type: "RECONNECTED", cid: cid, id: self.nickname });
        self.emit("RECONNECTED", {});
      } else {
        self.emit("STATUS", { text: "온라인 방 생성 완료! 방 코드: " + self.code });
        self._emitPlayers();
      }
    });
    this.mq.start();
    this._startWatchdog(sid);
    return { ok: true, msg: this.code };
  };
  NP.startHost = NP.startOnlineHost;

  // ---------------- Client: join room ----------------
  NP.connectOnline = function (code, spectator, password) {
    this.leave(true);
    var c = cleanCode(code);
    if (!c) {
      this.emit("JOIN_FAIL", { reason: "방 코드를 입력해 주세요", code: "CODE" });
      return;
    }
    var sid = ++this.session;
    this.reset();
    this.online = true;
    this.isHost = false;
    this.connected = true;
    this.code = c;
    this.cid = randHex(4);
    this.wantSpec = !!spectator;
    this.joinPwHash = hashPw(password);
    this.topicRoot = MQTT_ROOT + "/" + c;

    var self = this, root = this.topicRoot, cid = this.cid;
    function sendJoin() {
      if (self.session !== sid || self._onlineJoined) return;
      self._mqPublish(root + "/ctrl", {
        type: "JOIN", cid: cid, id: self.nickname, ver: VERSION,
        spec: self.wantSpec, pw: self.joinPwHash
      });
    }

    this.mq = this._makeMq(sid, root, cid, function (re) {
      self.mq.subscribe(root + "/ctrl");
      self.mq.subscribe(root + "/atk/" + cid);
      self.mq.subscribe(root + "/bg/" + cid);
      self.watchedCids.forEach(function (wc) { self.mq.subscribe(root + "/b/" + wc); });
      if (re && self._onlineJoined) {
        self._reconnecting = false;
        self._mqPublish(root + "/ctrl", { type: "RECONNECTED", cid: cid, id: self.nickname });
        self.emit("RECONNECTED", {});
      } else if (!self._onlineJoined) {
        if (self._joinTimer) clearInterval(self._joinTimer);
        self._joinTimer = setInterval(sendJoin, self._joinRetryMs);
        if (self._joinFailTimer) clearTimeout(self._joinFailTimer);
        self._joinFailTimer = setTimeout(function () {
          if (self.session === sid && !self._onlineJoined) {
            self.leave(true);
            self.emit("JOIN_FAIL", { reason: "방을 찾을 수 없거나 응답이 없어요", code: "TIMEOUT" });
          }
        }, self._joinTimeoutMs);
        sendJoin();
      }
    });
    this.mq.start();
    this._startWatchdog(sid);
  };
  NP.connect = NP.connectOnline;

  // ---------------- Incoming MQTT router (O12 try/catch guarded) ----------------
  NP._onMqttMsg = function (sid, root, topic, payload) {
    if (this.session !== sid) return;
    var msg;
    try { msg = JSON.parse(payload); } catch (e) { return; }
    if (!isObj(msg)) return;
    try {
      var bPrefix = root + "/b/";
      if (topic.indexOf(bPrefix) === 0) {
        this._onBoardMsg(topic.slice(bPrefix.length), msg);
      } else if (topic === root + "/atk/" + this.cid) {
        this._onAtkMsg(msg);
      } else if (topic === root + "/bg/" + this.cid) {
        this._onBgMsg(msg);
      } else if (topic === root + "/ctrl") {
        this._onCtrlMsg(root, msg);
      }
    } catch (e) { /* O12: malformed msg never crashes network loop */ }
  };

  NP._onBoardMsg = function (fromCid, msg) {
    if (!this.inGame || fromCid === this.cid) return;
    var d = cleanBoard(msg);
    if (!d) return;
    var m = this.members[fromCid];
    var nick = (m && m.id) || cleanNick(msg.id);
    if (!nick) return;
    this.lastBoard[nick] = d;
    if (!this.alive.has(this.nickname)) {
      var now = Date.now();
      if (now - (this._rxSentAt[nick] || 0) < SPEC_INTERVAL_MS) return;
      this._rxSentAt[nick] = now;
    }
    this.emit("BOARD", Object.assign({ id: nick }, d));
  };

  NP._onAtkMsg = function (msg) {
    if (!this.inGame) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId) return;
    var lines = cleanLines(msg.lines);
    if (lines <= 0) return;
    var fromNick = cleanNick(msg.from);
    this.emit("ATTACK", { from: fromNick, lines: lines });
  };

  NP._onBgMsg = function (msg) {
    if (!this.inGame || msg.type !== "BG") return;
    var scid = cleanCid(msg.cid);
    if (!scid || scid === this.cid) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId) return;
    var b64 = validateBgB64(msg.img);
    if (!b64) return;
    var m = this.members[scid];
    var nick = (m && m.id) || cleanNick(msg.id);
    if (nick) this.emit("BG", { id: nick, match_id: mid, img: b64 });
  };

  NP._allowBgReply = function () {
    var now = Date.now();
    this._bgRlTs = this._bgRlTs.filter(function (t) { return now - t < 1000; });
    if (this._bgRlTs.length >= 2) return false;
    this._bgRlTs.push(now);
    return true;
  };

  NP._ctrlBgReq = function (root, scid, msg) {
    if (!this.inGame || !scid || scid === this.cid) return;
    if (cleanCid(msg.target_cid) !== this.cid) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId || !this.myBgB64) return;
    if (!this._allowBgReply()) return;
    this._mqPublish(root + "/bg/" + scid, {
      type: "BG", cid: this.cid, id: this.nickname, match_id: mid, img: this.myBgB64
    });
  };

  NP._onCtrlMsg = function (root, msg) {
    var kind = msg.type;
    var scid = cleanCid(msg.cid);
    if (kind === "JOIN") { this._ctrlJoin(root, scid, msg); return; }
    if (kind === "JOIN_FAIL") { this._ctrlJoinFail(msg); return; }
    if (kind === "JOIN_OK") { this._ctrlJoinOk(scid, msg); return; }
    if (!this._onlineJoined) return;

    if (kind === "STATE") this._ctrlState(scid, msg);
    else if (kind === "SYNC") this._ctrlSync(scid, msg);
    else if (kind === "READY") this._ctrlReady(scid, msg);
    else if (kind === "KIND") this._ctrlKind(scid, msg);
    else if (kind === "CHAT") this._ctrlChat(scid, msg);
    else if (kind === "BG_REQ") this._ctrlBgReq(root, scid, msg);
    else if (kind === "ROLE_REQ") this._ctrlRoleReq(root, scid, msg);
    else if (kind === "ROLE_FAIL") this._ctrlRoleFail(msg);
    else if (kind === "RULES") this._ctrlRules(scid, msg);
    else if (kind === "START") this._ctrlStart(scid, msg);
    else if (kind === "DEAD") this._ctrlDead(scid, msg);
    else if (kind === "HOST_TRANSFER") this._ctrlHostTransfer(scid, msg);
    else if (kind === "OFFLINE") this._ctrlOffline(root, scid);
    else if (kind === "RECONNECTED") this._ctrlReconnected(root, scid);
    else if (kind === "LEAVE") this._ctrlLeave(scid);
  };

  NP._ctrlJoin = function (root, scid, msg) {
    // O11: sync responder answers JOIN even if host is temporarily offline during a match
    if (!this._onlineJoined || !scid || scid === this.cid || !this._isSyncResponder()) return;
    var nick = cleanNick(msg.id);
    var spec = !!msg.spec;
    var ver = String(msg.ver || "");
    var pw = typeof msg.pw === "string" ? msg.pw : "";
    var bad = "", code = "";
    if (!hasOwn(this.members, scid)) {
      var res = this._checkJoin(nick, ver, spec, pw);
      bad = res[0]; code = res[1];
      if (!bad) {
        this.members[scid] = {
          cid: scid, id: nick, order: this.nextOrder++,
          ready: false, spec: spec, offline: false, kind: "t"
        };
      }
    }
    if (bad) {
      this._mqPublish(root + "/ctrl", {
        type: "JOIN_FAIL", cid: this.cid, target_cid: scid, reason: bad, code: code
      });
      return;
    }
    this._mqPublish(root + "/ctrl", {
      type: "JOIN_OK", cid: this.cid, target_cid: scid, state: this.stateSnapshot()
    });
    this._emitPlayers();
  };

  NP._ctrlJoinFail = function (msg) {
    if (cleanCid(msg.target_cid) === this.cid && !this._onlineJoined) {
      this.leave(true);
      this.emit("JOIN_FAIL", { reason: cleanText(msg.reason, 120), code: cleanText(msg.code, 20) });
    }
  };

  NP._ctrlJoinOk = function (scid, msg) {
    if (!scid || scid === this.cid) return;
    var tcid = cleanCid(msg.target_cid);
    var st = msg.state;
    if (!isObj(st)) return;
    var isMeJoining = (tcid === this.cid && !this._onlineJoined);
    if (!isMeJoining && !this._onlineJoined) return;

    var applied = this.applyState(st);
    var specStart = null;
    if (isMeJoining) {
      this._onlineJoined = true;
      if (this._joinTimer) { clearInterval(this._joinTimer); this._joinTimer = null; }
      if (this._joinFailTimer) { clearTimeout(this._joinFailTimer); this._joinFailTimer = null; }
      if (st.in_game) {
        this.inGame = true;
        this.matchId = cleanInt(st.match_id, 0);
        this.matchIds = Array.isArray(st.match_ids) ? st.match_ids.map(cleanNick).filter(Boolean) : [];
        this.deadOrder = Array.isArray(st.dead) ? st.dead.map(cleanNick).filter(Boolean) : [];
        this.alive = new Set(this.matchIds.filter(function (n) { return this.deadOrder.indexOf(n) < 0; }, this));
        this.matchKinds = normKindsMap(st.match_kinds, this.matchIds);
        specStart = { players: this.matchIds.slice(), dead: this.deadOrder.slice(), kinds: Object.assign({}, this.matchKinds) };
      }
      this.emit("CONNECTED", { ip: this.code });
    }
    if (applied.rulesChg) {
      this.emit("RULES", { rules: applied.rulesChg.rules, limits: applied.rulesChg.limits });
    }
    if (applied.hostChg) {
      this.emit("HOST_CHANGED", { host: applied.hostChg.host, is_me: applied.hostChg.isMe, reason: "sync" });
    }
    this._emitPlayers();
    if (specStart) this.emit("SPEC_START", specStart);
  };

  NP._ctrlState = function (scid, msg) {
    if (!scid || scid === this.cid) return;
    var st = msg.state;
    if (!isObj(st)) return;
    // Sender authority check (allow post-election STATE from next online successor)
    if (this.hostCid && hasOwn(this.members, this.hostCid) && scid !== this.hostCid) {
      var allowed = false;
      if (cleanCid(st.host_cid) === scid && hasOwn(this.members, scid) && Array.isArray(st.members)) {
        var stCids = {};
        for (var i = 0; i < st.members.length; i++) {
          if (isObj(st.members[i]) && st.members[i].cid) stCids[cleanCid(st.members[i].cid)] = true;
        }
        if (!stCids[this.hostCid]) {
          var ord = this._orderedMembers();
          for (var j = 0; j < ord.length; j++) {
            if (ord[j].cid !== this.hostCid && !ord[j].offline) {
              allowed = (ord[j].cid === scid);
              break;
            }
          }
        }
      }
      if (!allowed) return;
    }
    var applied = this.applyState(st);
    if (applied.rulesChg) this.emit("RULES", { rules: applied.rulesChg.rules, limits: applied.rulesChg.limits });
    if (applied.hostChg) this.emit("HOST_CHANGED", { host: applied.hostChg.host, is_me: applied.hostChg.isMe, reason: "sync" });
    this._emitPlayers();
  };

  NP._ctrlSync = function (scid, msg) {
    if (cleanCid(msg.target_cid) !== this.cid || scid === this.cid) return;
    var st = msg.state;
    if (!isObj(st)) return;
    var applied = this.applyState(st);
    var deadDiff = [], syncResult = null;
    if (this.inGame && st.in_game && cleanInt(st.match_id, -1) === this.matchId) {
      var dids = Array.isArray(st.dead) ? st.dead : [];
      for (var i = 0; i < dids.length; i++) {
        var dn = cleanNick(dids[i]);
        if (dn && this.alive.has(dn)) deadDiff.push(dn);
      }
    } else if (this.inGame && !st.in_game) {
      this.inGame = false;
      this.isReady = this.isHost;
      if (isObj(st.last_result)) syncResult = st.last_result;
    }
    for (var j = 0; j < deadDiff.length; j++) this.markDead(deadDiff[j]);
    if (syncResult) this.emit("RESULT", syncResult);
    if (applied.rulesChg) this.emit("RULES", { rules: applied.rulesChg.rules, limits: applied.rulesChg.limits });
    if (applied.hostChg) this.emit("HOST_CHANGED", { host: applied.hostChg.host, is_me: applied.hostChg.isMe, reason: "sync" });
    this._emitPlayers();
  };

  NP._ctrlReady = function (scid, msg) {
    if (this.inGame || !hasOwn(this.members, scid)) return;
    this.members[scid].ready = !!msg.ready;
    this._emitPlayers();
  };

  NP._ctrlKind = function (scid, msg) {
    if (scid === this.cid || this.inGame || !hasOwn(this.members, scid)) return;
    var gk = msg.kind;
    if (!VALID_KINDS[gk]) return;
    this.members[scid].kind = gk;
    if (scid !== this.hostCid) this.members[scid].ready = false;
    this._emitPlayers();
  };

  NP._ctrlChat = function (scid, msg) {
    if (!scid || scid === this.cid) return;
    var txt = cleanText(msg.text, 120);
    if (!txt) return;
    var m = this.members[scid];
    if (!m) return;
    this.emit("CHAT", { id: m.id, text: txt, emote: !!msg.emote });
  };

  NP._ctrlRoleReq = function (root, scid, msg) {
    if (!this.isHost || !hasOwn(this.members, scid)) return;
    var wantSpec = !!msg.spec, bad = "";
    if (this.inGame) bad = "대전 중에는 역할을 바꿀 수 없어요";
    else if (!wantSpec && this.members[scid].spec && this._playerCount() >= MAX_PLAYERS) bad = "참가자 자리가 가득 찼어요";
    if (bad) {
      this._mqPublish(root + "/ctrl", { type: "ROLE_FAIL", cid: this.cid, target_cid: scid, reason: bad });
      return;
    }
    this.members[scid].spec = wantSpec;
    this.members[scid].ready = (scid === this.hostCid);
    this._mqPublish(root + "/ctrl", { type: "STATE", cid: this.cid, state: this.stateSnapshot() });
    this._emitPlayers();
  };

  NP._ctrlRoleFail = function (msg) {
    if (cleanCid(msg.target_cid) === this.cid) {
      this.emit("ROLE_FAIL", { reason: cleanText(msg.reason, 120) });
    }
  };

  NP._ctrlRules = function (scid, msg) {
    if (this.hostCid && hasOwn(this.members, this.hostCid) && scid !== this.hostCid) return;
    var rinfo = { rules: msg.rules || null, limits: msg.limits || null };
    this.rulesInfo = rinfo;
    this.emit("RULES", rinfo);
  };

  NP._ctrlStart = function (scid, msg) {
    if (this.hostCid && hasOwn(this.members, this.hostCid) && scid !== this.hostCid) return;
    var ids = Array.isArray(msg.players) ? msg.players.map(cleanNick).filter(Boolean) : [];
    if (!ids.length) return;
    var kinds = normKindsMap(msg.kinds, ids);
    var mcids = {}, rawCids = isObj(msg.cids) ? msg.cids : (isObj(msg.match_cids) ? msg.match_cids : null);
    if (rawCids) {
      Object.keys(rawCids).forEach(function (k) {
        var nk = cleanNick(k), cv = cleanCid(rawCids[k]);
        if (nk && cv) mcids[nk] = cv;
      });
    }
    this.inGame = true;
    this.matchId = cleanInt(msg.match_id, this.matchId + 1);
    this.matchIds = ids.slice();
    this.matchCids = mcids;
    this.matchKinds = Object.assign({}, kinds);
    this.alive = new Set(ids);
    this.deadOrder = [];
    this.lastResult = null;
    this.lastBoard = {};
    this._rxSentAt = {};
    this._pendingAttacks = {};
    this.emit("START", {
      seed: cleanInt(msg.seed, 0) >>> 0,
      players: ids,
      kinds: kinds,
      rules: msg.rules || null,
      limits: msg.limits || null
    });
  };

  NP._ctrlDead = function (scid, msg) {
    if (!this.inGame) return;
    var mid = cleanInt(msg.match_id, -1);
    if (mid !== this.matchId) return;
    var m = this.members[scid];
    var nick = (m && m.id) || cleanNick(msg.id);
    if (nick) this.markDead(nick);
  };

  NP._ctrlHostTransfer = function (scid, msg) {
    if (scid === this.cid) return;
    var toCid = cleanCid(msg.to_cid || msg.target_cid);
    if (scid !== this.hostCid || this.inGame || !hasOwn(this.members, toCid)) return;
    if (hasOwn(this.members, scid)) this.members[scid].ready = false;
    this.hostCid = toCid;
    this.isHost = (this.cid === toCid);
    this.members[toCid].ready = true;
    this.isReady = this.isHost || !!(this.members[this.cid] && this.members[this.cid].ready);
    this.emit("HOST_CHANGED", { host: this.members[toCid].id, is_me: this.isHost, reason: "manual" });
    this._emitPlayers();
  };

  NP._ctrlOffline = function (root, scid) {
    if (!scid) return;
    // O8: delayed LWT for ourselves after reconnect -> re-announce RECONNECTED
    if (scid === this.cid) {
      if (this.connected && this._onlineJoined && !this._reconnecting) {
        this._mqPublish(root + "/ctrl", { type: "RECONNECTED", cid: this.cid, id: this.nickname });
      }
      return;
    }
    var m = this.members[scid];
    if (!m || m.offline) return;
    m.offline = true;
    this.offlineDeadlines[scid] = Date.now() + this._graceMs;
    this.emit("PLAYER_OFFLINE", { id: m.id, grace: Math.round(this._graceMs / 1000) });
    this._emitPlayers();
  };

  NP._ctrlReconnected = function (root, scid) {
    if (!scid || scid === this.cid) return;
    var m = this.members[scid];
    if (!m) return;
    m.offline = false;
    delete this.offlineDeadlines[scid];
    // Flush queued attacks for this peer
    var q = this._pendingAttacks[scid];
    if (q && q.length && this.inGame) {
      delete this._pendingAttacks[scid];
      for (var i = 0; i < q.length; i++) {
        if (q[i].match_id === this.matchId) this._mqPublish(root + "/atk/" + scid, q[i]);
      }
    }
    this.emit("PLAYER_RECONNECTED", { id: m.id });
    this._emitPlayers();
    if (this._isSyncResponder()) {
      this._mqPublish(root + "/ctrl", {
        type: "SYNC", cid: this.cid, target_cid: scid, state: this.stateSnapshot()
      });
    }
  };

  NP._ctrlLeave = function (scid) {
    if (!scid || scid === this.cid || !hasOwn(this.members, scid)) return;
    var nick = this.members[scid].id;
    delete this.members[scid];
    delete this.offlineDeadlines[scid];
    delete this._pendingAttacks[scid];
    if (this.inGame && this.alive.has(nick)) this.markDead(nick);
    if (!this.inGame) this._electHost("leave");
    this._emitPlayers();
  };

  // ---------------- Public actions ----------------
  NP.markDead = function (nick) {
    if (!this.inGame || !this.alive.has(nick)) return;
    this.alive.delete(nick);
    this.deadOrder.push(nick);
    var aliveNow = this.alive.size;
    this.emit("ELIMINATED", { id: nick, alive: aliveNow });
    if (aliveNow <= 1) {
      var winner = aliveNow === 1 ? Array.from(this.alive)[0] : nick;
      var ranking = (aliveNow === 1 ? [winner] : []).concat(this.deadOrder.slice().reverse());
      this.inGame = false;
      this.isReady = this.isHost;
      var self = this;
      Object.keys(this.members).forEach(function (c) {
        self.members[c].ready = (c === self.hostCid);
      });
      this.lastResult = { winner: winner, ranking: ranking };
      this.emit("RESULT", this.lastResult);
      this._electHost("match_end");
      this._emitPlayers();
    }
  };

  NP.checkAllReady = function () {
    var keys = Object.keys(this.members), players = 0;
    for (var i = 0; i < keys.length; i++) {
      var m = this.members[keys[i]];
      if (m.spec || m.offline) continue;
      players++;
      if (m.cid !== this.hostCid && !m.ready) return false;
    }
    return players >= 2;
  };

  NP.setRulesInfo = function (rules, limits) {
    this.rulesInfo = { rules: rules || null, limits: limits || null };
    if (this.connected && this.isHost) {
      this._mqPublish(this.topicRoot + "/ctrl", {
        type: "RULES", cid: this.cid, rules: this.rulesInfo.rules, limits: this.rulesInfo.limits
      });
    }
  };

  NP.toggleReady = function () {
    if (!this.connected || this.inGame || this.isHost) return;
    var me = this.members[this.cid];
    if (!me || me.spec) return;
    me.ready = !me.ready;
    this.isReady = me.ready;
    this._mqPublish(this.topicRoot + "/ctrl", { type: "READY", cid: this.cid, ready: me.ready });
    this._emitPlayers();
  };

  NP.toggleRole = function () {
    if (!this.connected || this.inGame) return;
    var me = this.members[this.cid];
    if (!me) return;
    var wantSpec = !me.spec;
    if (this.isHost) {
      if (!wantSpec && this._playerCount() >= MAX_PLAYERS) {
        this.emit("ROLE_FAIL", { reason: "참가자 자리가 가득 찼어요" });
        return;
      }
      me.spec = wantSpec;
      this.hostSpec = wantSpec;
      this._mqPublish(this.topicRoot + "/ctrl", { type: "STATE", cid: this.cid, state: this.stateSnapshot() });
      this._emitPlayers();
    } else {
      this._mqPublish(this.topicRoot + "/ctrl", { type: "ROLE_REQ", cid: this.cid, spec: wantSpec });
    }
  };

  NP.setMyKind = function (kind) {
    if (!VALID_KINDS[kind]) return { ok: false, msg: "지원하지 않는 게임 종류예요" };
    if (!this.connected || this.inGame) return { ok: false, msg: "대기실에서만 바꿀 수 있어요" };
    var me = this.members[this.cid];
    if (!me) return { ok: false, msg: "" };
    me.kind = kind;
    if (!this.isHost) { me.ready = false; this.isReady = false; }
    this._mqPublish(this.topicRoot + "/ctrl", { type: "KIND", cid: this.cid, kind: kind });
    this._emitPlayers();
    return { ok: true, msg: "" };
  };

  NP.transferHost = function (targetNick) {
    if (!this.connected || !this.isHost || this.inGame) return false;
    var toCid = this._cidByNick(targetNick);
    if (!toCid || toCid === this.cid || !hasOwn(this.members, toCid) || this.members[toCid].offline) return false;
    this._mqPublish(this.topicRoot + "/ctrl", { type: "HOST_TRANSFER", cid: this.cid, to_cid: toCid });
    if (hasOwn(this.members, this.cid)) this.members[this.cid].ready = false;
    this.hostCid = toCid;
    this.isHost = false;
    this.members[toCid].ready = true;
    this.isReady = false;
    this.emit("HOST_CHANGED", { host: this.members[toCid].id, is_me: false, reason: "manual" });
    this._emitPlayers();
    return true;
  };

  NP.sendChat = function (text, emote) {
    var txt = cleanText(text, 120);
    if (!txt || !this.connected || !this._onlineJoined) return false;
    var now = Date.now();
    if (now - this._lastChatTs < CHAT_COOLDOWN_MS) return false;
    this._lastChatTs = now;
    var em = !!emote;
    this._mqPublish(this.topicRoot + "/ctrl", {
      type: "CHAT", cid: this.cid, id: this.nickname, text: txt, emote: em
    });
    this.emit("CHAT", { id: this.nickname, text: txt, emote: em });
    return true;
  };

  NP.startGame = function (rules, limits) {
    if (!this.connected || !this.isHost || this.inGame) {
      return { ok: false, err: "방장만 대기실에서 시작할 수 있어요" };
    }
    var ord = this._orderedMembers();
    var ids = [], mcids = {}, kinds = {};
    for (var i = 0; i < ord.length; i++) {
      if (ord[i].spec || ord[i].offline) continue;
      ids.push(ord[i].id);
      mcids[ord[i].id] = ord[i].cid;
      kinds[ord[i].id] = normKind(ord[i].kind);
    }
    if (ids.length < 2) return { ok: false, err: "참가자가 2명 이상 필요해요" };
    if (!this.checkAllReady()) return { ok: false, err: "모든 참가자가 준비 완료를 눌러야 해요" };
    var seed = NT.randomSeed ? NT.randomSeed() : (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    this.matchId += 1;
    this.inGame = true;
    this.matchIds = ids.slice();
    this.matchCids = mcids;
    this.matchKinds = Object.assign({}, kinds);
    this.alive = new Set(ids);
    this.deadOrder = [];
    this.lastResult = null;
    this.lastBoard = {};
    this._rxSentAt = {};
    this._pendingAttacks = {};
    var r = rules || (this.rulesInfo && this.rulesInfo.rules) || null;
    var lim = limits || (this.rulesInfo && this.rulesInfo.limits) || null;
    this.rulesInfo = { rules: r, limits: lim };

    this._mqPublish(this.topicRoot + "/ctrl", {
      type: "START", cid: this.cid, match_id: this.matchId, seed: seed,
      players: ids, cids: mcids, kinds: kinds, rules: r, limits: lim
    });
    this.emit("START", { seed: seed, players: ids, kinds: kinds, rules: r, limits: lim });
    return { ok: true, err: "" };
  };

  /** Accepts null, single nick string, or array of nicks */
  NP.setWatch = function (targets) {
    var list = [];
    if (typeof targets === "string" && targets) list = [targets];
    else if (Array.isArray(targets)) list = targets.filter(function (s) { return typeof s === "string" && s; });
    this._watchNicks = list;
    var want = new Set();
    for (var i = 0; i < list.length; i++) {
      var c = this._cidByNick(list[i]);
      if (c && c !== this.cid) want.add(c);
    }
    var self = this;
    this.watchedCids.forEach(function (oldC) {
      if (!want.has(oldC)) {
        if (self.mq && self.mq.isUp()) self.mq.unsubscribe(self.topicRoot + "/b/" + oldC);
        self.watchedCids.delete(oldC);
      }
    });
    want.forEach(function (newC) {
      if (!self.watchedCids.has(newC)) {
        self.watchedCids.add(newC);
        if (self.mq && self.mq.isUp()) self.mq.subscribe(self.topicRoot + "/b/" + newC);
      }
    });
  };

  NP.setShareBg = function (b64) {
    this.myBgB64 = b64 ? validateBgB64(b64) : "";
  };

  NP.requestBg = function (targetNick) {
    if (!this.connected || !this.inGame || !targetNick || targetNick === this.nickname) return;
    var tcid = this._cidByNick(targetNick);
    if (!tcid || tcid === this.cid) return;
    this._mqPublish(this.topicRoot + "/ctrl", {
      type: "BG_REQ", cid: this.cid, target_cid: tcid, match_id: this.matchId
    });
  };

  NP.sendBoard = function (snap) {
    if (!this.connected || !this.inGame || !snap) return;
    var data = { cid: this.cid, id: this.nickname };
    if (Array.isArray(snap)) {
      for (var i = 0; i < BOARD_KEYS.length && i < snap.length; i++) data[BOARD_KEYS[i]] = snap[i];
    } else if (isObj(snap)) {
      BOARD_KEYS.forEach(function (k) { if (hasOwn(snap, k)) data[k] = snap[k]; });
    }
    if (!hasOwn(data, "k")) data.k = "t";
    this._mqPublish(this.topicRoot + "/b/" + this.cid, data);
  };

  NP.sendAttack = function (target, lines) {
    var n = cleanLines(lines);
    if (!this.connected || !this.inGame || n <= 0) return;
    var tcid = "";
    if (!target || target === "RANDOM") {
      var cands = [];
      this.alive.forEach(function (nick) {
        if (nick !== this.nickname) {
          var c = this._cidByNick(nick);
          if (c && c !== this.cid) cands.push(c);
        }
      }, this);
      if (!cands.length) return;
      tcid = cands[Math.floor(Math.random() * cands.length)];
    } else {
      tcid = this._cidByNick(target);
    }
    if (!tcid || tcid === this.cid) return;
    var payload = { type: "ATTACK", from: this.nickname, from_cid: this.cid, lines: n, match_id: this.matchId };
    var m = this.members[tcid];
    if (m && m.offline) {
      if (!this._pendingAttacks[tcid]) this._pendingAttacks[tcid] = [];
      this._pendingAttacks[tcid].push(payload);
      return;
    }
    this._mqPublish(this.topicRoot + "/atk/" + tcid, payload);
  };

  NP.reportDead = function () {
    if (!this.connected || !this.inGame) return;
    this._mqPublish(this.topicRoot + "/ctrl", {
      type: "DEAD", cid: this.cid, id: this.nickname, match_id: this.matchId
    });
    this.markDead(this.nickname);
  };

  NP.leave = function (immediate) {
    var wasConnected = this.connected && this._onlineJoined;
    var mq = this.mq, root = this.topicRoot, cid = this.cid, nick = this.nickname;
    this.session += 1;
    this._stopTimers();
    if (wasConnected && mq && mq.isUp() && !immediate) {
      mq.publish(root + "/ctrl", JSON.stringify({ type: "LEAVE", cid: cid, id: nick }));
    }
    if (mq) mq.end(!!immediate);
    this.reset();
  };

  NP.searchRooms = function () { this.emit("ROOMS", { rooms: [] }); };
  NP.localIp = function () { return ""; };

  NP.wake = function () {
    if (this.mq) this.mq.kick();
  };

  NP.installLifecycle = function (win, doc) {
    var self = this;
    if (doc && doc.addEventListener) {
      doc.addEventListener("visibilitychange", function () {
        if (!doc.hidden) self.wake();
      });
    }
    if (win && win.addEventListener) {
      win.addEventListener("online", function () { self.wake(); });
      win.addEventListener("pagehide", function () { self.leave(true); });
    }
  };

  NT.NET_CONST = {
    MQTT_HOST: MQTT_HOST, MQTT_WS_PORT: MQTT_WS_PORT, MQTT_WS_PATH: MQTT_WS_PATH,
    MQTT_KEEPALIVE: MQTT_KEEPALIVE, MQTT_ROOT: MQTT_ROOT, VERSION: VERSION,
    MAX_PLAYERS: MAX_PLAYERS, CODE_CHARS: CODE_CHARS, BOARD_KEYS: BOARD_KEYS.slice(),
    MAX_ATTACK_LINES: MAX_ATTACK_LINES, RECONNECT_GRACE: RECONNECT_GRACE, url: brokerUrl
  };
  NT.NetConfig = NT.NET_CONST;
  NT.NET_VERSION = VERSION;
  NT.NET_UTIL = { sha256Hex: sha256Hex, hashPw: hashPw, verOk: verOk, cleanBoard: cleanBoard, validateBgB64: validateBgB64, Codec: Codec, MiniMqtt: MiniMqtt };
  NT.NetUtil = { cleanNick: cleanNick, cleanCode: cleanCode, cleanText: cleanText, hashPw: hashPw, verOk: verOk };
  NT.NetworkManager = NetworkManager;
  NT.Net = new NetworkManager();
})(typeof window !== "undefined" ? window : globalThis);
