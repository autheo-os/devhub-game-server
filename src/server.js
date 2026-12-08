"use strict";
// Generic multiplayer room server. No dependencies. Rooms with 4-letter codes, per-seat secret tokens, server-sent events,
// simultaneous rounds (everyone acts, everyone presses Ready), optional round timer (0 = no time limit),
// bots, rejoin by code + name, host close, admin key, saved rooms, rate limits, CORS.
// Your rules live in ./game.js; nothing in this file should need editing for a new game.
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const PROTOCOL = 1, MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json", ".png": "image/png" };
const sha = (x) => crypto.createHash("sha256").update(String(x)).digest();
const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 16384) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch (e) { ok({}); } }); });
const mask = (c) => c[0] + "••" + c[3]; // room codes are invite secrets: the public status page hides the middle

function createServer(game, opt = {}) {
  const o = Object.assign({ roundMs: 90000, dataDir: null, allowedOrigins: "*", clientDir: null, adminToken: "", trustProxy: false, maxRooms: 200, rateWindowMs: 10000, rateMax: 120, maxStreamsPerIp: 20, log: () => {} }, opt);
  const rooms = new Map(), feed = [], hits = new Map(), streams = new Map(), started = Date.now(), stat = { created: 0, actions: 0, connects: 0, limited: 0 };
  const adminHash = o.adminToken ? sha(o.adminToken) : null, origins = o.allowedOrigins === "*" ? null : String(o.allowedOrigins).split(",").map((x) => x.trim()).filter(Boolean);
  const ev = (text) => { feed.push({ t: Date.now(), text }); if (feed.length > 60) feed.shift(); };

  // ---- static files: the status page at /status (and at / unless CLIENT_DIR serves your game there)
  const assets = new Map(), add = (url, file) => { try { assets.set(url, { buf: fs.readFileSync(file), type: MIME[path.extname(file)] || "application/octet-stream" }); } catch (e) {} };
  const PUB = path.join(__dirname, "..", "public"); add("/status", path.join(PUB, "status.html")); add("/favicon.svg", path.join(PUB, "favicon.svg"));
  if (o.clientDir) { const walk = (d, base) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(path.join(d, e.name), base + e.name + "/") : add("/" + base + e.name, path.join(d, e.name))); try { walk(o.clientDir, ""); assets.set("/", assets.get("/index.html")); } catch (e) {} }
  else assets.set("/", assets.get("/status"));

  // ---- persistence: one JSON file, written atomically and debounced. Tokens are secrets, so the file is 0600.
  const file = o.dataDir && path.join(o.dataDir, "rooms.json"); let dirty = null, lastSave = 0, savedBytes = 0;
  const flush = () => { clearTimeout(dirty); dirty = null; if (!file) return; try { fs.mkdirSync(o.dataDir, { recursive: true }); const txt = JSON.stringify({ version: game.VERSION, rooms: [...rooms.values()].map((r) => ({ code: r.code, humans: r.humans.map((h) => ({ token: h.token, name: h.name })), bots: r.bots, roundMs: r.roundMs, state: r.state, deadline: r.deadline, created: r.created, active: r.active, options: r.options })) }); fs.writeFileSync(file + ".tmp", txt, { mode: 0o600 }); fs.renameSync(file + ".tmp", file); lastSave = Date.now(); savedBytes = txt.length; } catch (e) { o.log("could not save: " + e.message); } };
  const save = () => { if (file && !dirty) dirty = setTimeout(flush, 400); };
  const load = () => { if (!file || !fs.existsSync(file)) return; try { const d = JSON.parse(fs.readFileSync(file, "utf8")); if (d.version !== game.VERSION) return o.log("saved rooms are from " + d.version + ", ignoring them");
    d.rooms.forEach((x) => { const r = Object.assign(x, { humans: x.humans.map((h) => ({ token: h.token, name: h.name, res: new Set() })), timer: null }); rooms.set(r.code, r); if (r.state && !game.isOver(r.state)) arm(r, true); }); o.log("restored " + rooms.size + " rooms"); } catch (e) { o.log("could not load saved rooms: " + e.message); } };

  // ---- helpers
  const code = () => { let c; do { c = Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[crypto.randomInt(24)]).join(""); } while (rooms.has(c)); return c; };
  const clean = (s, d) => String(s == null ? d : s).replace(/[^\w .'-]/g, "").slice(0, 16).trim() || d;
  const who = (r, token) => { if (!r || typeof token !== "string") return -1; const t = sha(token); return r.humans.findIndex((h) => crypto.timingSafeEqual(sha(h.token), t)); };
  const isAdmin = (req) => { if (!adminHash) return false; const m = /^Bearer (.+)$/.exec(String(req.headers.authorization || "")); return !!m && crypto.timingSafeEqual(sha(m[1]), adminHash); };
  const online = (r) => r.humans.map((h) => h.res.size > 0);
  const lobbyView = (r, seat) => ({ type: "lobby", room: r.code, seat, host: r.humans[0].name, humans: r.humans.map((h, i) => ({ name: h.name, online: h.res.size > 0 })), bots: r.bots, botStyles: game.BOTS || [], roundSecs: r.roundMs / 1000, min: game.MIN_PLAYERS || 2, max: game.MAX_PLAYERS || 8, options: r.options || {} });
  const stateView = (r, seat) => ({ type: "state", room: r.code, seat, deadline: r.deadline, roundSecs: r.roundMs / 1000, online: online(r), state: game.view ? game.view(r.state, seat) : r.state });
  const send = (res, d) => res.write("data: " + JSON.stringify(d) + "\n\n");
  const push = (r) => r.humans.forEach((h, i) => h.res.forEach((res) => send(res, r.state ? stateView(r, i) : lobbyView(r, i))));
  const touch = (r) => { r.active = Date.now(); save(); };
  const names = ["Marlowe", "Vance", "Okafor", "Lindqvist", "Reyes", "Tanaka", "Brandt"];

  // ---- rounds. With a timer, unready humans are readied (they pass) when it fires. With no timer (0) the round resolves
  // as soon as every ONLINE human is ready; humans who are away are readied for them, so one missing friend never blocks a game.
  function readyAll(r, onlyAway) { const round = r.state.round; r.state.players.forEach((p, i) => { if (game.isOver(r.state) || r.state.round !== round || p.ready) return; if (onlyAway && i < r.humans.length && r.humans[i].res.size) return; game.apply(r.state, i, { type: "ready" }); }); }
  function arm(r, restore) {
    clearTimeout(r.timer); r.timer = null; if (!r.state || game.isOver(r.state)) return;
    if (!r.roundMs) { r.deadline = 0; return; }
    if (!restore || !r.deadline) r.deadline = Date.now() + r.roundMs;
    r.timer = setTimeout(() => { if (!r.state || game.isOver(r.state)) return; const before = r.state.round; readyAll(r, false); done(r, before); }, Math.max(0, r.deadline - Date.now()));
  }
  function done(r, before) { if (r.state.round !== before || game.isOver(r.state)) { arm(r); ev("Room " + mask(r.code) + (game.isOver(r.state) ? ": game over" : ": round " + (r.state.round - 1) + " resolved")); } touch(r); push(r); }
  function sweepNoTimer(r) { // untimed room: resolve when everyone online is ready (and at least one human is online)
    if (!r.state || r.roundMs || game.isOver(r.state) || !r.humans.some((h) => h.res.size)) return; const before = r.state.round;
    const waiting = r.state.players.some((p, i) => !p.ready && i < r.humans.length && r.humans[i].res.size); if (waiting) return; readyAll(r, true); done(r, before); }
  function closeRoom(r, why) { clearTimeout(r.timer); r.humans.forEach((h) => h.res.forEach((res) => { try { send(res, { type: "closed", reason: why }); res.end(); } catch (e) {} })); rooms.delete(r.code); save(); ev("Room " + mask(r.code) + " closed (" + why + ")"); }

  // ---- the public status page: who is connected, what is running. Never tokens or addresses; room codes masked unless admin.
  function status(admin) {
    const now = Date.now(), list = [...rooms.values()].sort((a, b) => b.active - a.active); let humans = 0, bots = 0, lobby = 0, playing = 0, finished = 0, on = 0;
    rooms.forEach((r) => { humans += r.humans.length; bots += r.bots.length; on += r.humans.filter((h) => h.res.size).length; if (!r.state) lobby++; else if (game.isOver(r.state)) finished++; else playing++; });
    return { admin, server: { name: o.name || "game-server", version: game.VERSION, protocol: PROTOCOL, node: process.version, uptimeSec: Math.round((now - started) / 1000), rssMB: Math.round(process.memoryUsage().rss / 1048576), roundSecs: o.roundMs / 1000, maxRooms: o.maxRooms, persist: file ? { lastSavedSecAgo: lastSave ? Math.round((now - lastSave) / 1000) : null, bytes: savedBytes } : null },
      totals: { rooms: rooms.size, lobby, playing, finished, humans, bots, online: on, created: stat.created, actions: stat.actions, connects: stat.connects, rateLimited: stat.limited },
      rooms: list.slice(0, 100).map((r) => { const st = !r.state ? "lobby" : game.isOver(r.state) ? "finished" : "playing", sum = r.state && game.summary ? game.summary(r.state) : [];
        const seats = r.humans.map((h, i) => ({ name: h.name, type: "human", online: h.res.size > 0, ready: r.state ? !!r.state.players[i].ready : null, label: (sum[i] || {}).label || "" })).concat(r.bots.map((b, k) => { const i = r.humans.length + k; return { name: r.state ? r.state.players[i].name : "Bot", type: "bot", style: b, online: true, ready: r.state ? true : null, label: (sum[i] || {}).label || "" }; }));
        return { code: admin ? r.code : mask(r.code), state: st, round: r.state ? r.state.round : 0, roundSecs: r.roundMs / 1000, deadlineIn: r.state && r.deadline && st === "playing" ? Math.max(0, Math.round((r.deadline - now) / 1000)) : null, idleSec: Math.round((now - r.active) / 1000), seats }; }),
      events: feed.slice().reverse() };
  }

  // ---- http
  const ip = (req) => (o.trustProxy && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "?";
  const limited = (req) => { const k = ip(req), now = Date.now(); let b = hits.get(k); if (!b || now - b.t > o.rateWindowMs) b = { t: now, n: 0 }; b.n++; hits.set(k, b); if (b.n > o.rateMax) { stat.limited++; return true; } return false; };
  const cors = (req, res) => { const org = req.headers.origin; if (!org) return; if (!origins) res.setHeader("access-control-allow-origin", "*"); else if (origins.includes(org)) { res.setHeader("access-control-allow-origin", org); res.setHeader("vary", "origin"); } res.setHeader("access-control-allow-headers", "content-type, authorization"); res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS"); };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"); cors(req, res);
    try {
      if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
      if (u.pathname === "/health") return json(res, 200, { ok: true });
      if (u.pathname === "/api/info") return json(res, 200, { name: o.name || "game-server", version: game.VERSION, protocol: PROTOCOL, rooms: rooms.size, maxPlayers: game.MAX_PLAYERS || 8, bots: game.BOTS || [] });
      if (u.pathname === "/api/status") { if (limited(req)) return json(res, 429, { error: "Slow down." }); return json(res, 200, status(isAdmin(req))); }
      if (u.pathname === "/api/events") {
        const r = rooms.get(u.searchParams.get("room")), i = who(r, u.searchParams.get("token")); if (!r || i < 0) return json(res, 404, { error: "Unknown room or player." });
        const k = ip(req); if ((streams.get(k) || 0) >= o.maxStreamsPerIp) return json(res, 429, { error: "Too many open connections." }); streams.set(k, (streams.get(k) || 0) + 1);
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
        r.humans[i].res.add(res); stat.connects++; ev(r.humans[i].name + " connected to " + mask(r.code)); touch(r); push(r); sweepNoTimer(r);
        const ka = setInterval(() => res.write(": ka\n\n"), 20000);
        req.on("close", () => { clearInterval(ka); streams.set(k, Math.max(0, (streams.get(k) || 1) - 1)); r.humans[i].res.delete(res); if (rooms.get(r.code) === r) { if (!r.humans[i].res.size) ev(r.humans[i].name + " left " + mask(r.code)); push(r); sweepNoTimer(r); } }); return;
      }
      if (u.pathname.startsWith("/api/") && req.method === "POST") {
        if (limited(req)) return json(res, 429, { error: "Slow down." });
        const b = await body(req);
        if (u.pathname === "/api/admin/close") { if (!isAdmin(req)) return json(res, 403, { error: "Admin key required." });
          if (b.all === "finished") { let n = 0; [...rooms.values()].forEach((x) => { if (x.state && game.isOver(x.state)) { closeRoom(x, "closed by admin"); n++; } }); return json(res, 200, { ok: true, closed: n }); }
          const x = rooms.get(String(b.room || "").toUpperCase()); if (!x) return json(res, 404, { error: "No such room." }); closeRoom(x, "closed by admin"); return json(res, 200, { ok: true, closed: 1 }); }
        if (u.pathname === "/api/create") { if (rooms.size >= o.maxRooms) return json(res, 503, { error: "The server is full. Try again later." });
          stat.created++; const c = code(), token = crypto.randomUUID(), r = { code: c, humans: [{ token, name: clean(b.name, "Player"), res: new Set() }], bots: [], roundMs: o.roundMs, state: null, timer: null, deadline: 0, created: Date.now(), active: Date.now(), options: {} };
          rooms.set(c, r); save(); ev("Room " + mask(c) + " opened by " + r.humans[0].name); return json(res, 200, { room: c, token, seat: 0 }); }
        const r = rooms.get(String(b.room || "").toUpperCase()); if (!r) return json(res, 404, { error: "No such room." });
        if (u.pathname === "/api/join" || u.pathname === "/api/rejoin") { // an away seat is taken back with the code and the same name; the old token stops working
          const nm = clean(b.name, "").toLowerCase(), j = nm ? r.humans.findIndex((h) => h.name.toLowerCase() === nm) : -1;
          if (j >= 0) { if (r.humans[j].res.size) return json(res, 409, { error: "That player is connected right now. Use another name, or wait until they leave." }); r.humans[j].token = crypto.randomUUID(); touch(r); ev(r.humans[j].name + " rejoined " + mask(r.code)); return json(res, 200, { room: r.code, token: r.humans[j].token, seat: j, rejoined: true }); }
          if (u.pathname === "/api/rejoin") return json(res, 404, { error: "No seat with that name in this room." });
          if (r.state) return json(res, 400, { error: "The game has already started. To get your seat back, join with the same name you used." });
          if (r.humans.length + r.bots.length >= (game.MAX_PLAYERS || 8)) { if (r.bots.length) r.bots.pop(); else return json(res, 400, { error: "The room is full." }); }
          const token = crypto.randomUUID(); r.humans.push({ token, name: clean(b.name, "Player" + (r.humans.length + 1)), res: new Set() }); touch(r); push(r); ev(r.humans[r.humans.length - 1].name + " joined " + mask(r.code)); return json(res, 200, { room: r.code, token, seat: r.humans.length - 1 }); }
        const i = who(r, b.token); if (i < 0) return json(res, 403, { error: "Not in this room." });
        if (u.pathname === "/api/leave" || u.pathname === "/api/close") { // host closes; a guest leaves a lobby; in a running game a guest just goes away and can rejoin
          if (u.pathname === "/api/close" || i === 0) { if (i !== 0) return json(res, 403, { error: "Only the host can close the room." }); closeRoom(r, "closed by the host"); return json(res, 200, { ok: true }); }
          const mine = r.humans[i]; if (!r.state) { mine.res.forEach((x) => { try { x.end(); } catch (e) {} }); r.humans.splice(i, 1); touch(r); push(r); ev(mine.name + " left " + mask(r.code)); } else mine.res.forEach((x) => { try { x.end(); } catch (e) {} });
          return json(res, 200, { ok: true }); }
        if (u.pathname === "/api/lobby") { if (i !== 0 || r.state) return json(res, 403, { error: "Only the host can change the lobby before the game starts." });
          if (Array.isArray(b.bots)) r.bots = b.bots.filter((x) => (game.BOTS || []).includes(x)).slice(0, (game.MAX_PLAYERS || 8) - r.humans.length);
          if (b.roundSecs === 0 || (b.roundSecs >= 20 && b.roundSecs <= 3600)) r.roundMs = b.roundSecs * 1000; // 0 = no time limit
          if (b.options && typeof b.options === "object") r.options = Object.fromEntries(Object.entries(b.options).slice(0, 16).map(([k, v]) => [String(k).slice(0, 32), typeof v === "number" || typeof v === "boolean" ? v : String(v).slice(0, 64)])); // free-form game options, sanitised
          touch(r); push(r); return json(res, 200, { ok: true }); }
        if (u.pathname === "/api/start") { if (i !== 0) return json(res, 403, { error: "Only the host can start." }); if (r.state) return json(res, 400, { error: "Already started." });
          const players = r.humans.map((h) => ({ name: h.name, ai: false })).concat(r.bots.map((st, k) => ({ name: names[k % names.length], ai: true, style: st })));
          if (players.length < (game.MIN_PLAYERS || 2)) return json(res, 400, { error: "This game needs at least " + (game.MIN_PLAYERS || 2) + " players. Add a bot or invite someone." });
          r.state = game.newGame({ seed: crypto.randomInt(1, 1e9), players, options: r.options }); arm(r); touch(r); push(r); ev("Room " + mask(r.code) + " started with " + players.length + " players"); sweepNoTimer(r); return json(res, 200, { ok: true }); }
        if (u.pathname === "/api/act") { if (!r.state) return json(res, 400, { error: "The game has not started." }); const a = b.action; if (!a || typeof a !== "object" || typeof a.type !== "string") return json(res, 400, { error: "Bad action." });
          const before = r.state.round; stat.actions++; const out = game.apply(r.state, i, a); done(r, before); sweepNoTimer(r); return json(res, 200, out); }
        return json(res, 404, { error: "Unknown call." });
      }
      if (req.method === "GET" || req.method === "HEAD") { const a = assets.get(u.pathname); if (!a) return json(res, 404, { error: "Not found." }); res.writeHead(200, { "content-type": a.type, "cache-control": "no-cache" }); return res.end(req.method === "HEAD" ? undefined : a.buf); }
      json(res, 405, { error: "Method not allowed." });
    } catch (e) { o.log("error: " + e.message); try { json(res, 500, { error: "Server error." }); } catch (x) {} }
  });
  const sweep = setInterval(() => { const cut = Date.now() - 7 * 864e5; rooms.forEach((r) => { if (r.active < cut && ![...r.humans].some((h) => h.res.size)) closeRoom(r, "idle for a week"); }); hits.clear(); }, 60000); sweep.unref();
  load();
  return { server, rooms, close: () => new Promise((ok) => { clearInterval(sweep); flush(); rooms.forEach((r) => { clearTimeout(r.timer); r.humans.forEach((h) => h.res.forEach((x) => { try { x.end(); } catch (e) {} })); }); server.close(ok); server.closeAllConnections && server.closeAllConnections(); }) };
}
module.exports = { createServer };
