// node tests/run.js  (no dependencies). Real servers on random ports, real HTTP and event streams.
// Keep adding checks here as your game grows: these cover the room machinery, so they should keep passing.
"use strict";
const { createServer } = require("../src/server.js"), game = require("../src/game.js"), fs = require("fs"), os = require("os"), path = require("path");
let n = 0, bad = 0; const t = (ok, name) => { n++; if (!ok) { bad++; console.log("FAIL " + name); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function boot(opt) { const a = createServer(game, Object.assign({ roundMs: 60000, dataDir: null }, opt)); await new Promise((r) => a.server.listen(0, r)); a.base = "http://localhost:" + a.server.address().port; a.P = (p, b, h) => fetch(a.base + p, { method: "POST", headers: h || {}, body: JSON.stringify(b) }).then((r) => r.json()); return a; }
function stream(a, room, token) { const ctl = new AbortController(), ev = []; fetch(a.base + "/api/events?room=" + room + "&token=" + token, { signal: ctl.signal }).then(async (x) => { const rd = x.body.getReader(), dec = new TextDecoder(); for (;;) { const { value, done } = await rd.read(); if (done) break; dec.decode(value).split("\n").forEach((l) => { if (l.startsWith("data: ")) ev.push(JSON.parse(l.slice(6))); }); } }).catch(() => {}); return { ctl, ev }; }
(async () => {
  let a = await boot({ adminToken: "k-admin" });
  let q = await (await fetch(a.base + "/api/info")).json(); t(q.version === game.VERSION, "info reports the game version");
  t((await fetch(a.base + "/health")).status === 200 && (await fetch(a.base + "/status")).status === 200, "health and status page respond");
  const h = await a.P("/api/create", { name: "Host" }), g = await a.P("/api/join", { room: h.room, name: "Guest" }); t(h.room.length === 4 && g.seat === 1 && h.token !== g.token, "create and join");
  q = await a.P("/api/start", { room: h.room, token: g.token }); t(q.error && /host/i.test(q.error), "only the host starts");
  q = await a.P("/api/act", { room: h.room, token: "nope", action: { type: "ready" } }); t(q.error && /Not in/.test(q.error), "a wrong token is refused");
  const sh = stream(a, h.room, h.token), sg = stream(a, h.room, g.token); await wait(150); t(sg.ev.some((e) => e.type === "lobby" && e.seat === 1), "each player is told their seat");
  await a.P("/api/lobby", { room: h.room, token: h.token, bots: ["greedy"] }); q = await a.P("/api/start", { room: h.room, token: h.token }); t(q.ok, "the game starts"); await wait(150);
  const last = () => sg.ev.filter((e) => e.type === "state").pop();
  t(last() && last().state.players.length === 3 && !("rngState" in last().state), "state is sent through view(): secrets are removed");
  await a.P("/api/act", { room: h.room, token: h.token, action: { type: "pick", n: 1 } }); await wait(100); t(last().state.players[0].pick === -1, "another player's pick is hidden");
  q = await a.P("/api/act", { room: h.room, token: h.token, action: { type: "ready" } }); t(q.ok && a.rooms.get(h.room).state.round === 1, "one ready does not end the round");
  await wait(100); t(last().state.players[0].ready === true && last().state.players[1].ready === false, "everyone sees who is ready");
  await a.P("/api/act", { room: h.room, token: g.token, action: { type: "pick", n: 2 } }); await a.P("/api/act", { room: h.room, token: g.token, action: { type: "ready" } }); await wait(100);
  t(a.rooms.get(h.room).state.round === 2, "the round resolves when everyone is ready");
  sg.ctl.abort(); await wait(200); q = await a.P("/api/join", { room: h.room, name: "Stranger" }); t(q.error && /started/.test(q.error), "a stranger cannot join a running game");
  q = await a.P("/api/join", { room: h.room, name: "guest" }); t(q.rejoined && q.seat === 1 && q.token !== g.token, "an away player rejoins with code and name, with a new token");
  q = await a.P("/api/act", { room: h.room, token: g.token, action: { type: "ready" } }); t(q.error, "the old token stops working");
  q = await a.P("/api/admin/close", { room: h.room }); t(q.error && /Admin/.test(q.error), "closing needs the admin key");
  q = await a.P("/api/admin/close", { room: h.room }, { authorization: "Bearer k-admin" }); await wait(150); t(q.ok && !a.rooms.has(h.room) && sh.ev.some((e) => e.type === "closed"), "the admin key closes a room and tells its players");
  sh.ctl.abort(); const c2 = await a.P("/api/create", { name: "Solo" }); q = await a.P("/api/close", { room: c2.room, token: c2.token }); t(q.ok && !a.rooms.has(c2.room), "the host closes their room");
  let st = await (await fetch(a.base + "/api/status")).json(); t(st.admin === false && !JSON.stringify(st).includes(h.token), "status shows no tokens");
  await a.close();

  // no time limit: the round ends when every ONLINE human is ready; an away friend never blocks it
  a = await boot({ roundMs: 0 }); const u = await a.P("/api/create", { name: "A" }), v = await a.P("/api/join", { room: u.room, name: "B" }); await a.P("/api/lobby", { room: u.room, token: u.token, roundSecs: 0 });
  const su = stream(a, u.room, u.token), sv = stream(a, u.room, v.token); await wait(120); await a.P("/api/start", { room: u.room, token: u.token });
  const R = () => a.rooms.get(u.room).state.round, go = async (tok, nn) => { await a.P("/api/act", { room: u.room, token: tok, action: { type: "pick", n: nn } }); return a.P("/api/act", { room: u.room, token: tok, action: { type: "ready" } }); };
  await go(u.token, 1); t(R() === 1 && a.rooms.get(u.room).timer === null, "untimed room: waits for the other human, no timer");
  await go(v.token, 2); t(R() === 2, "untimed room: resolves when both are ready");
  sv.ctl.abort(); await wait(200); await go(u.token, 3); await wait(100); t(R() === 3, "untimed room: an away player is passed so the game goes on");
  su.ctl.abort(); await a.close();

  // timed room: the timer readies the slow
  a = await boot({ roundMs: 400 }); const w = await a.P("/api/create", { name: "A" }); await a.P("/api/lobby", { room: w.room, token: w.token, bots: ["cautious"], roundSecs: 20 });
  a.rooms.get(w.room).roundMs = 300; await a.P("/api/start", { room: w.room, token: w.token }); await wait(700); t(a.rooms.get(w.room).state.round >= 2 || a.rooms.get(w.room).state.over, "timed room: the timer ends the round"); await a.close();

  // saved rooms survive a restart; a different rules version is ignored
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-")); a = await boot({ dataDir: dir }); const p = await a.P("/api/create", { name: "Keep" }); await a.close();
  a = await boot({ dataDir: dir }); q = await a.P("/api/join", { room: p.room, name: "Keep" }); t(q.rejoined === true, "rooms are saved and restored across a restart"); await a.close();
  t((fs.statSync(path.join(dir, "rooms.json")).mode & 0o077) === 0, "the save file is private (0600)");
  console.log(bad ? bad + " FAILED of " + n : "all " + n + " checks passed"); process.exit(bad ? 1 : 0);
})();
