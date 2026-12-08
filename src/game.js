"use strict";
// THE ONLY FILE YOU MUST REPLACE. The server knows nothing about your rules; it calls this module.
// Demo game: "Race to 15". Every round each player secretly picks 1, 2 or 3 and presses Ready.
// When everyone is ready the picks are revealed: players who picked a number nobody else picked score it; clashes score nothing.
// First to 15 wins. Bots pick for themselves. This shows simultaneous rounds, hidden information and bots in about 80 lines.
//
// Contract (all functions pure with respect to the state object you are given; never read the clock or Math.random here, take a seed):
//   VERSION      string, bump it whenever rules change: saved rooms and clients on another version are refused
//   MIN_PLAYERS / MAX_PLAYERS
//   BOTS         names of bot styles a host may add (shown in the lobby)
//   newGame({seed, players:[{name, ai, style}], options}) -> state (plain JSON, no functions)
//   apply(state, seat, action) -> {ok:true} | {ok:false, error:"text for the player"}
//        the action {type:"ready"} MUST be supported: it marks the seat ready, and when every seat is ready you resolve the round
//   view(state, seat) -> what that seat may see (hide secrets here). Optional, default: the whole state
//   isOver(state) -> boolean
//   summary(state) -> [{label}] one short string per seat for the status page. Optional
const VERSION = "race-demo/1.0", MIN_PLAYERS = 2, MAX_PLAYERS = 8, BOTS = ["cautious", "greedy"], TARGET = 15;

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function newGame({ seed = 1, players = [], options = {} } = {}) {
  return { version: VERSION, round: 1, over: false, winner: -1, rngState: seed, target: options.target || TARGET, log: [],
    players: players.map((p, i) => ({ id: i, name: p.name, ai: !!p.ai, style: p.style || "cautious", score: 0, pick: 0, ready: !!p.ai })) };
}

function apply(s, seat, a) {
  if (s.over) return { ok: false, error: "The game is over." };
  const me = s.players[seat]; if (!me) return { ok: false, error: "No such seat." };
  if (a.type === "pick") {
    if (me.ready) return { ok: false, error: "You are ready; the round is locked for you." };
    if (![1, 2, 3].includes(a.n)) return { ok: false, error: "Pick 1, 2 or 3." };
    me.pick = a.n; return { ok: true };
  }
  if (a.type === "ready") { me.ready = true; // no pick = a pass (this is also what the server does for a player who is away or out of time)
    if (s.players.every((p) => p.ready)) resolve(s); return { ok: true }; }
  return { ok: false, error: "Unknown action." };
}

function resolve(s) {
  const r = rng(s.rngState + s.round * 977);
  s.players.forEach((p) => { if (p.ai) p.pick = p.style === "greedy" ? 3 - Math.floor(r() * 2) : 1 + Math.floor(r() * 3); });
  const count = {}; s.players.forEach((p) => { count[p.pick] = (count[p.pick] || 0) + 1; });
  s.players.forEach((p) => { if (p.pick && count[p.pick] === 1) p.score += p.pick; });
  s.log.push({ round: s.round, picks: s.players.map((p) => p.pick), scores: s.players.map((p) => p.score) }); if (s.log.length > 50) s.log.shift();
  const best = Math.max(...s.players.map((p) => p.score));
  if (best >= s.target) { s.over = true; s.winner = s.players.findIndex((p) => p.score === best); }
  else { s.round++; s.players.forEach((p) => { p.pick = 0; p.ready = p.ai; }); }
}

// Hide other players' picks until the round resolves (they are zeroed in resolve once the next round starts, and visible in the log).
function view(s, seat) { const v = JSON.parse(JSON.stringify(s)); v.players.forEach((p, i) => { if (i !== seat) p.pick = p.pick ? -1 : 0; }); delete v.rngState; return v; }
const isOver = (s) => !!s.over;
const summary = (s) => s.players.map((p) => ({ label: p.score + " / " + s.target }));

module.exports = { VERSION, MIN_PLAYERS, MAX_PLAYERS, BOTS, newGame, apply, view, isOver, summary };
