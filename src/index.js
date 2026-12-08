#!/usr/bin/env node
// Start the server. Configuration is by environment variable, all optional (see .env.example).
"use strict";
const { createServer } = require("./server.js"), game = require("./game.js"), e = process.env;
const log = (m) => console.log(JSON.stringify({ t: new Date().toISOString(), m }));
const app = createServer(game, {
  name: e.SERVER_NAME || "devhub-game-server", roundMs: (e.ROUND_SECS === "0" ? 0 : +e.ROUND_SECS || 90) * 1000, dataDir: e.DATA_DIR === "" ? null : e.DATA_DIR || "./data",
  allowedOrigins: e.ALLOWED_ORIGINS || "*", clientDir: e.CLIENT_DIR || (e.SERVE_CLIENT === "1" ? require("path").join(__dirname, "..", "client") : null),
  adminToken: e.ADMIN_TOKEN || "", trustProxy: e.TRUST_PROXY === "1", maxRooms: +e.MAX_ROOMS || 200, log });
const port = +e.PORT || 8080, host = e.HOST || "0.0.0.0";
app.server.listen(port, host, () => log(game.VERSION + " listening on " + host + ":" + port));
let closing = false;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { if (closing) return; closing = true; log(sig + ": saving rooms and shutting down"); app.close().then(() => process.exit(0)); });
