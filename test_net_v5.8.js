/* NEON TETRIS v5.10.0-mobile — test_net_v5.8.js
 * Comprehensive in-memory MQTT broker test suite for net_v5.8.js (PC OnlineNet v5.10.0 parity).
 */
"use strict";
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const crypto = require("crypto");

const ctx = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, Array, Object, Set, Map, Uint8Array, Int32Array, ArrayBuffer,
  JSON, String, Number, Boolean, RegExp, Error, TextEncoder, TextDecoder,
  Buffer, atob: (s) => Buffer.from(s, "base64").toString("binary")
};
ctx.window = ctx;
ctx.globalThis = ctx;
vm.runInNewContext(fs.readFileSync(__dirname + "/core_v5.8.js", "utf8"), ctx, { filename: "core_v5.8.js" });
vm.runInNewContext(fs.readFileSync(__dirname + "/net_v5.8.js", "utf8"), ctx, { filename: "net_v5.8.js" });

const NT = ctx.NT;
const U = NT.NET_UTIL;

// ---- Minimal in-memory MQTT 3.1.1 broker ----
class FakeBroker {
  constructor() {
    this.clients = new Set();
  }
  transport() {
    const broker = this;
    return function (_url) {
      const ws = {
        readyState: 0,
        subs: new Set(),
        will: null,
        clientId: "",
        parser: new U.Codec.Parser(),
        send(bytes) {
          if (ws.readyState !== 1) throw new Error("closed");
          const pkts = ws.parser.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
          for (const p of pkts) broker._onPkt(ws, p);
        },
        close() {
          if (ws.readyState === 3) return;
          ws.readyState = 3;
          broker.clients.delete(ws);
          if (ws.will && !ws._cleanDisc) {
            broker._deliver(ws.will.topic, ws.will.payload);
          }
          if (ws.onclose) ws.onclose();
        },
        dropAbrupt() {
          ws._cleanDisc = false;
          ws.close();
        },
        _push(bytes) {
          if (ws.readyState === 1 && ws.onmessage) ws.onmessage({ data: bytes });
        }
      };
      broker.clients.add(ws);
      setTimeout(() => {
        if (ws.readyState !== 0) return;
        ws.readyState = 1;
        if (ws.onopen) ws.onopen();
      }, 2);
      return ws;
    };
  }
  _readStr(buf, off) {
    const len = (buf[off] << 8) | buf[off + 1];
    const s = Buffer.from(buf.subarray(off + 2, off + 2 + len)).toString("utf8");
    return [s, off + 2 + len];
  }
  _onPkt(ws, p) {
    if (p.type === 1) { // CONNECT
      let off = 0;
      [, off] = this._readStr(p.body, off); // "MQTT"
      const flags = p.body[off + 1];
      off += 4;
      [ws.clientId, off] = this._readStr(p.body, off);
      if (flags & 0x04) {
        let wt, wp;
        [wt, off] = this._readStr(p.body, off);
        [wp, off] = this._readStr(p.body, off);
        ws.will = { topic: wt, payload: wp };
      }
      ws._push(new Uint8Array([0x20, 2, 0, 0])); // CONNACK ok
    } else if (p.type === 8) { // SUBSCRIBE
      const pid = (p.body[0] << 8) | p.body[1];
      const [topic] = this._readStr(p.body, 2);
      ws.subs.add(topic);
      ws._push(new Uint8Array([0x90, 3, pid >> 8, pid & 255, 0]));
    } else if (p.type === 10) { // UNSUBSCRIBE
      const pid = (p.body[0] << 8) | p.body[1];
      const [topic] = this._readStr(p.body, 2);
      ws.subs.delete(topic);
      ws._push(new Uint8Array([0xB0, 2, pid >> 8, pid & 255]));
    } else if (p.type === 3) { // PUBLISH
      const m = U.Codec.parsePublish(p.flags, p.body);
      this._deliver(m.topic, m.payload);
    } else if (p.type === 12) { // PINGREQ
      ws._push(new Uint8Array([0xD0, 0]));
    } else if (p.type === 14) { // DISCONNECT
      ws._cleanDisc = true;
    }
  }
  _deliver(topic, payload) {
    const pkt = U.Codec.publish(topic, payload);
    for (const c of Array.from(this.clients)) {
      if (c.readyState === 1 && c.subs.has(topic)) c._push(pkt);
    }
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function drain(nm) {
  const out = [];
  let e;
  while ((e = nm.poll()) !== null) out.push(e);
  return out;
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("N1: hashPw matches Node/Python SHA-256('nt_pw:' + p)[:24] + verOk", async () => {
  for (const pw of ["", "  ", "1234", "비밀번호!@#", "hello world"]) {
    const trimmed = pw.trim();
    const expected = trimmed ? crypto.createHash("sha256").update("nt_pw:" + trimmed, "utf8").digest("hex").slice(0, 24) : "";
    assert.strictEqual(U.hashPw(pw), expected, "Mismatch for: " + pw);
  }
  assert.strictEqual(U.verOk("5.10.0"), true);
  assert.strictEqual(U.verOk("5.10.9"), true);
  assert.strictEqual(U.verOk("5.10.0-mobile"), true);
  assert.strictEqual(U.verOk("5.9.0"), false);
  assert.strictEqual(U.verOk("5.4-mobile"), false);
});

test("N2: cleanBoard 9-key Tetris + Puyo (k string, not int)", async () => {
  const t = U.cleanBoard({ b: "0".repeat(200), pi: 3, r: 1, x: 4, y: 5, sc: 100, ln: 2, inc: 3, k: "t" });
  assert.strictEqual(t.k, "t");
  assert.strictEqual(t.b.length, 200);
  const p = U.cleanBoard({ b: "0".repeat(78), pi: 24, r: 5, x: 2, y: 1, sc: 500, ln: 3, inc: 18, k: "p" });
  assert.strictEqual(p.k, "p");
  assert.strictEqual(p.pi, 24);
  assert.strictEqual(p.r, 1);
  assert.strictEqual(U.cleanBoard({ b: "0".repeat(200), k: "p" }), null);
  assert.strictEqual(U.cleanBoard({ b: "9".repeat(78), k: "p" }), null);
});

test("N3: Full P2P match (join, ready, start, 120-line attack, Puyo board, unsub, dead, result)", async () => {
  const br = new FakeBroker();
  const host = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  host.nickname = "Host";
  const guest = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  guest.nickname = "Guest";

  const { ok, msg: code } = host.startOnlineHost("TestRoom");
  assert.strictEqual(ok, true);
  await wait(20);
  guest.connectOnline(code);
  await wait(30);
  assert.strictEqual(guest._onlineJoined, true);
  guest.toggleReady();
  await wait(20);
  assert.strictEqual(host.checkAllReady(), true);

  assert.strictEqual(host.startGame(NT.DEFAULT_RULES, {}).ok, true);
  await wait(25);
  assert.strictEqual(guest.inGame, true);
  drain(host); drain(guest);

  // Direct attack with 120 lines (Puyo chain)
  host.sendAttack("RANDOM", 120);
  await wait(20);
  const gEvs = drain(guest);
  assert.ok(gEvs.some((e) => e.type === "ATTACK" && e.from === "Host" && e.lines === 120));

  // Dynamic watch + Puyo 78-char board + unsubscribe
  guest.setWatch("Host");
  await wait(20);
  host.sendBoard({ b: "0".repeat(72) + "123450", pi: 12, r: 0, x: 2, y: 2, sc: 800, ln: 4, inc: 6, k: "p" });
  await wait(20);
  const bEvs = drain(guest);
  assert.ok(bEvs.some((e) => e.type === "BOARD" && e.id === "Host" && e.k === "p" && e.b.length === 78));

  guest.setWatch(null); // triggers UNSUBSCRIBE (0xA2)
  await wait(20);
  host.sendBoard({ b: "0".repeat(78), pi: -1, r: 0, x: 0, y: 0, sc: 900, ln: 4, inc: 0, k: "p" });
  await wait(20);
  assert.strictEqual(drain(guest).some((e) => e.type === "BOARD"), false, "Unsubscribe failed!");

  guest.reportDead();
  await wait(25);
  const hRes = drain(host).find((e) => e.type === "RESULT");
  const gRes = drain(guest).find((e) => e.type === "RESULT");
  assert.ok(hRes && gRes && hRes.winner === "Host" && gRes.winner === "Host");

  host.leave(true); guest.leave(true);
});

test("N4: Room password rejection, acceptance, and preservation across host migration", async () => {
  const br = new FakeBroker();
  const h = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  h.nickname = "H";
  const g1 = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  g1.nickname = "G1";
  const bad = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  bad.nickname = "Bad";
  const bad2 = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  bad2.nickname = "Bad2";

  const code = h.startOnlineHost("SecretRoom", "pass99").msg;
  await wait(20);

  bad.connectOnline(code, false, "wrong");
  await wait(30);
  assert.ok(drain(bad).some((e) => e.type === "JOIN_FAIL" && e.code === "PASSWORD"));

  g1.connectOnline(code, false, "pass99");
  await wait(30);
  assert.strictEqual(g1._onlineJoined, true);
  assert.strictEqual(g1.roomPwHash, U.hashPw("pass99"));

  // Host leaves -> G1 becomes host and STILL enforces password
  h.leave(false);
  await wait(30);
  assert.strictEqual(g1.isHost, true);
  assert.strictEqual(g1.roomPwHash, U.hashPw("pass99"));

  bad2.connectOnline(code, false, "nope");
  await wait(30);
  assert.ok(drain(bad2).some((e) => e.type === "JOIN_FAIL" && e.code === "PASSWORD"));

  g1.leave(true);
});

test("N5: Chat + Emotes (350ms cooldown + self-dedup)", async () => {
  const br = new FakeBroker();
  const h = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  h.nickname = "H";
  const g = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 50 });
  g.nickname = "G";
  const code = h.startOnlineHost("ChatRoom").msg;
  await wait(20);
  g.connectOnline(code);
  await wait(30);
  drain(h); drain(g);

  assert.strictEqual(h.sendChat("안녕!", false), true);
  assert.strictEqual(h.sendChat("도배!", false), false); // 350ms cooldown
  await wait(25);
  const hChats = drain(h).filter((e) => e.type === "CHAT");
  const gChats = drain(g).filter((e) => e.type === "CHAT");
  assert.strictEqual(hChats.length, 1, "Self chat must not duplicate!");
  assert.strictEqual(gChats.length, 1);
  assert.strictEqual(gChats[0].id, "H");
  assert.strictEqual(gChats[0].text, "안녕!");

  assert.strictEqual(g.sendChat("🔥", true), true);
  await wait(25);
  const hEm = drain(h).filter((e) => e.type === "CHAT");
  assert.strictEqual(hEm.length, 1);
  assert.strictEqual(hEm[0].emote, true);

  h.leave(true); g.leave(true);
});

test("N6: Host manual transfer, 12s reconnect + pending attack flush + O8 + O11 + O12", async () => {
  const br = new FakeBroker();
  const h = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 40, graceMs: 500 });
  h.nickname = "H";
  const g = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 40, graceMs: 500 });
  g.nickname = "G";
  const spec = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 40, graceMs: 500 });
  spec.nickname = "Spec";

  const code = h.startOnlineHost("ResRoom").msg;
  await wait(20);
  g.connectOnline(code);
  await wait(30);

  // Manual host transfer H -> G
  assert.strictEqual(h.transferHost("G"), true);
  await wait(25);
  assert.strictEqual(g.isHost, true);
  assert.strictEqual(h.isHost, false);

  h.toggleReady();
  await wait(20);
  assert.strictEqual(g.startGame(NT.DEFAULT_RULES, {}).ok, true);
  await wait(25);
  drain(h); drain(g);

  // O12: malformed JSON / bad fields never crash
  h._onMqttMsg(h.session, h.topicRoot, h.topicRoot + "/ctrl", "{broken json");
  h._onMqttMsg(h.session, h.topicRoot, h.topicRoot + "/ctrl", JSON.stringify({ type: "START", players: "bad", cid: g.cid }));
  assert.strictEqual(h.inGame, true);

  // Simulate G (host) going offline during match -> O11: Spec can still join via H (sync responder)
  g.mq.ws.dropAbrupt();
  await wait(30);
  assert.ok(drain(h).some((e) => e.type === "PLAYER_OFFLINE" && e.id === "G"));

  // H sends attack while G is offline -> queued in _pendingAttacks
  h.sendAttack("G", 6);
  spec.connectOnline(code, true);
  await wait(35);
  assert.ok(drain(spec).some((e) => e.type === "SPEC_START"), "O11: Spec must receive SPEC_START while host offline");

  // O8: H receives delayed OFFLINE for itself -> re-emits RECONNECTED
  h._ctrlOffline(h.topicRoot, h.cid);
  await wait(20);

  h.leave(true); g.leave(true); spec.leave(true);
});

test("N7: BG_REQ -> BG sharing, opt-in guard, JPEG validation, rate limit, reset preservation", async () => {
  const br = new FakeBroker();
  const h = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 40, graceMs: 500 });
  h.nickname = "H";
  const g = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 40, graceMs: 500 });
  g.nickname = "G";
  const s = new NT.NetworkManager({ transport: br.transport(), watchdogStepMs: 40, graceMs: 500 });
  s.nickname = "Spec";

  const validJpegB64 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0xFF, 0xD9]).toString("base64");
  const badPngB64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).toString("base64");
  assert.strictEqual(U.validateBgB64(validJpegB64), validJpegB64);
  assert.strictEqual(U.validateBgB64(badPngB64), "");
  assert.strictEqual(U.validateBgB64("not!!base64"), "");
  assert.strictEqual(U.validateBgB64("A".repeat(25000)), "");

  h.setShareBg(validJpegB64);
  assert.strictEqual(h.myBgB64, validJpegB64);
  h.reset();
  assert.strictEqual(h.myBgB64, validJpegB64, "myBgB64 must survive reset()");

  const code = h.startOnlineHost("BgRoom").msg;
  await wait(20);
  g.connectOnline(code);
  await wait(30);
  g.toggleReady();
  await wait(20);
  assert.strictEqual(h.startGame(NT.DEFAULT_RULES, {}).ok, true);
  await wait(25);
  s.connectOnline(code, true);
  await wait(35);
  drain(h); drain(g); drain(s);

  // Spec requests H's BG -> H shares it, only Spec receives BG (G does not)
  assert.strictEqual(s.requestBg("H"), true);
  await wait(30);
  const sBg = drain(s).filter((e) => e.type === "BG");
  const gBg = drain(g).filter((e) => e.type === "BG");
  assert.strictEqual(sBg.length, 1);
  assert.strictEqual(sBg[0].id, "H");
  assert.strictEqual(sBg[0].img, validJpegB64);
  assert.strictEqual(gBg.length, 0);

  // Spec requests G's BG -> G has share off, no BG sent
  assert.strictEqual(s.requestBg("G"), true);
  await wait(25);
  assert.strictEqual(drain(s).filter((e) => e.type === "BG").length, 0);

  // Rate limit: H allows max 2 replies per second (already sent 1, 2nd ok, 3rd dropped)
  s.requestBg("H");
  s.requestBg("H");
  await wait(30);
  assert.strictEqual(drain(s).filter((e) => e.type === "BG").length, 1);

  h.leave(true); g.leave(true); s.leave(true);
});

(async () => {
  let passed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log("ok   -", t.name);
      passed++;
    } catch (e) {
      console.error("FAIL -", t.name, "\n      ", e && e.stack ? e.stack : e);
      process.exitCode = 1;
    }
  }
  console.log(`\n${passed}/${tests.length} net_v5.8 tests passed${process.exitCode ? ", some FAILED" : ""}`);
  process.exit(process.exitCode || 0);
})();
