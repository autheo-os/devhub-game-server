# Putting the server on DevHub

DevHub builds and runs a repository for you. A multiplayer game is **two deployments**: the game (a static page) and this server (a long-running Node process). Menu names on the DevHub dashboard can change; the steps below say what each setting is for, so you can find it under its current label.

> Status as of 8 December 2026: DevHub is live at [dev.autheo.com](https://dev.autheo.com) (also reachable at couchflare.com). Its game-server catalog is marked testing, and persistence, capacity and connectivity for custom servers are not verified here: follow the checks in step 4 and step 6 before you promise players anything.

## 1. Get the code into your own repository

Copy this repository so your server is its own repo, for example `my-game-server`. The template contains no secrets.

Before you deploy, run it locally:

```bash
node tests/run.js
SERVE_CLIENT=1 DATA_DIR= node src/index.js     # open http://localhost:8080/
```

## 2. Create the server project

1. On [dev.autheo.com](https://dev.autheo.com), create a new project and connect your server repository from GitHub. (You can also deploy with the DevHub API, `POST /v1/git/deploy`, or from an agent through the Autheo MCP.)
2. DevHub detects a Node project or runs the `Dockerfile`; this repository has one. There is nothing to install and nothing to build.
   - Start command, if asked: `npm start` (same as `node src/index.js`).
3. Make sure the project's exposed port matches `PORT` (default `8080`).
4. Open the project's address. Until you add your own domain, DevHub serves it on a `couchflare.app` subdomain named after the project. The root page is the **status page**. `/health` returns `{"ok":true}`, `/api/info` returns the server name and game version.

## 3. Environment variables (project settings)

| Variable | Set it to |
| --- | --- |
| `ADMIN_TOKEN` | a long random string. Generate one: `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`. It unlocks room codes and Close buttons on the status page. **Never put it in the repository.** |
| `ALLOWED_ORIGINS` | the address(es) of your game site, comma separated, e.g. `https://my-game.example`. `*` also works but lets any website call your API. |
| `SERVER_NAME` | a title for the status page |
| `TRUST_PROXY` | `1` |
| `ROUND_SECS` | your default timer (`0` = no time limit) |

Redeploy after changing variables.

## 4. Keep games across restarts

Rooms are saved to `DATA_DIR/rooms.json`. A server that runs all the time needs a place to keep its save: if your DevHub project offers persistent storage, mount it and set `DATA_DIR` to its path (the Dockerfile uses `/data`). Without it, rooms are lost when the server restarts: that is fine for testing, and players simply create a new room. The server writes the file atomically (`.tmp` then rename), so a crash never leaves a half-written save.

**Test it:** create a room, redeploy or restart the project, and check whether the room is still on the status page. If it is gone, storage is not persistent for your project yet.

## 5. Put the game on its own address

The game client is a separate project (a static site) so you can update it without touching the server. In your client, use the server's address by default when the page is on your game's domain, and let players override it. Example from the demo client: `?server=https://my-game-server.example&room=ABCD` is an invite link; the server box in the menu remembers a custom address in `localStorage`.

If you would rather have one project, set `SERVE_CLIENT=1` and put your client in `client/`; the game is then served from the server's address and the status page moves to `/status`.

To use your own domain, open the project's Domains page, enter the domain and pick the project; DevHub checks the domain's DNS and lists what to change at your registrar.

A static client repo uses the [devhub-format](https://github.com/autheo-os/devhub-format) layout, which you can check with its `tools/check_format.py`.

## 6. Check it works

```bash
curl https://YOUR-SERVER/api/info
curl https://YOUR-SERVER/health
```

Open the game, create a room, open the invite link in a second browser window, start, and press Ready in both. The status page should show the room and who is ready. With `ADMIN_TOKEN` entered in the status page's key box you will see real codes and a Close button. Then have a friend join from outside your network.

## 7. Updating

Push to your main branch and redeploy on DevHub. If you change rules, bump `VERSION` in `src/game.js`: saved rooms from another version are ignored and clients on a different version get a clear "versions differ" message instead of strange behaviour.

## Troubleshooting

- **404 on the game's address**: the client is not deployed, or the project is the server (its `/` is the status page unless `SERVE_CLIENT=1`).
- **Browser says CORS error**: add the game's exact address to `ALLOWED_ORIGINS`.
- **Event stream drops after about a minute**: a proxy is buffering or timing out. The server sends a keep-alive every 20 s and sets `x-accel-buffering: no`; check the host's idle timeout.
- **"Too many open connections"**: one network address has more than 20 open streams (raise `maxStreamsPerIp` in `src/server.js`), or many players share one address and `TRUST_PROXY` is not set.
- **Rooms vanish after a deploy**: no persistent storage (step 4).
- **Players cannot connect from outside**: this server speaks HTTP and event streams on one port. Raw TCP or UDP game servers (Minecraft, Valheim and similar) are a different kind of project: see the DevHub game-server catalog.
