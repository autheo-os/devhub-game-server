# Autheo DevHub game server (template)

A small multiplayer game server you can copy, plug your rules into, and deploy on [Autheo DevHub](https://dev.autheo.com). No dependencies, no build step, no private information in this repository.

You get: rooms with 4-letter codes and invite links, humans and bots, **simultaneous rounds with a ready-up bar** (everyone acts, everyone presses Ready), an optional round timer or **no time limit** (the round ends when everyone online is ready), **rejoin by code and name**, host close, saved games that survive restarts, per-player secret tokens, hidden information, rate limits, CORS, a live **status page** of who is connected, and an admin key to close rooms.

It ships with a tiny demo game, "Race to 15", so it runs the moment you clone it.

```bash
node src/index.js                   # server + status page at http://localhost:8080/
SERVE_CLIENT=1 node src/index.js    # also serves the demo game at /
node tests/run.js                   # 25 checks against real servers
```

## Use it for your own game

1. Copy this folder or repository and name it `<your-game>-server`.
2. Replace `src/game.js` with your rules. The contract is documented at the top of that file: `newGame`, `apply`, `view`, `isOver`, `summary`, plus `VERSION`. Everything else in `src/server.js` stays as it is.
3. Replace `client/index.html` with your game (or host the client as its own site, see the deploy guide). The lobby, ready bar and rejoin pieces in the demo client are meant to be copied.
4. Add your own checks to `tests/run.js` and keep `node tests/run.js` green.
5. Deploy on DevHub: [docs/DEPLOY-DEVHUB.md](docs/DEPLOY-DEVHUB.md).
6. Set up the game repository around it: [docs/GAME-REPO-CHECKLIST.md](docs/GAME-REPO-CHECKLIST.md).

## Layout

```
src/game.js        YOUR RULES (the only file you must replace)
src/server.js      rooms, tokens, events, rounds, persistence, status, admin (generic)
src/index.js       reads environment variables and starts the server
public/            status page (and its icon)
client/            demo game client, served at / when SERVE_CLIENT=1
tests/run.js       room machinery checks, real HTTP and event streams
docs/              DevHub deploy guide, game repo checklist, wire protocol
Dockerfile         node:22-alpine, non-root, healthcheck
.env.example       every setting, no secrets
```

## Settings (environment variables, all optional)

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | listen port (set it to the port your DevHub project exposes) |
| `DATA_DIR` | `./data` | where `rooms.json` is saved; empty = no saving |
| `ROUND_SECS` | `90` | default round timer; `0` = no time limit |
| `ALLOWED_ORIGINS` | `*` | comma list of sites allowed to call the API from a browser |
| `SERVE_CLIENT` / `CLIENT_DIR` | off | serve a client folder at `/` (the status page moves to `/status`) |
| `ADMIN_TOKEN` | none | shows full room codes on `/status` and enables Close buttons |
| `SERVER_NAME` | `devhub-game-server` | title of the status page |
| `TRUST_PROXY` | off | `1` behind a proxy so rate limits use the real client address |
| `MAX_ROOMS` | `200` | refuse new rooms past this |

## Security notes

- Each seat has a secret bearer token. Only its SHA-256 is compared (constant time). The save file contains the tokens, so it is written `0600`: keep `DATA_DIR` private and never commit it.
- A player who is away can be replaced by anyone who knows the room code **and** the exact name. That is fine for friends; if you need stronger seat ownership, add a per-seat secret in `/api/rejoin`.
- The public status page masks room codes (`A••D`). Codes are invite secrets.
- Set `ALLOWED_ORIGINS` to your game's address in production.
- `ADMIN_TOKEN` goes in the project's environment settings on DevHub, never in git.

## Licence

Proprietary. Copyright (c) 2026 Autheo. All rights reserved. See [LICENSE](LICENSE).
