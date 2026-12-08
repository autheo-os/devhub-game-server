# Notes for coding agents

- Your rules live in `src/game.js` and nowhere else; `src/server.js` is generic. Do not add game logic to the server.
- No dependencies. Keep it that way unless there is a strong reason.
- `node tests/run.js` must pass before every commit. Add checks for new rules to it.
- Never commit secrets: `ADMIN_TOKEN`, `.env`, `data/`. The save file holds player tokens.
- Rules code is deterministic: take a seed, never call `Math.random()` or the clock inside `game.js`.
- Bump `VERSION` in `game.js` whenever rules or the state shape change.
- This is the Autheo DevHub template. Deploy notes are in `docs/DEPLOY-DEVHUB.md`; keep them honest about what DevHub does and does not guarantee (persistence, ports).
- The repository is proprietary (see `LICENSE`); do not add open-source license text or headers.
