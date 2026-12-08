# Wire protocol (protocol 1)

JSON over HTTP, plus one server-sent-event stream per player. A client needs no library.

| Call | Body | Notes |
| --- | --- | --- |
| `GET /api/info` | | `{name, version, protocol, rooms, maxPlayers, bots}` |
| `GET /api/status` | | status data; send `Authorization: Bearer <ADMIN_TOKEN>` for real room codes |
| `POST /api/create` | `{name}` | `{room, token, seat:0}`; the creator is the host |
| `POST /api/join` | `{room, name}` | new seat in a lobby; in a running game, or if the name matches an away player, it is a rejoin (`rejoined:true`, fresh token, the old one stops working). `409` if that player is connected |
| `POST /api/rejoin` | `{room, name}` | rejoin only |
| `POST /api/lobby` | `{room, token, bots:[style], roundSecs, options}` | host only, before the start. `roundSecs: 0` = no time limit, otherwise 20 to 3600 |
| `POST /api/start` | `{room, token}` | host only |
| `POST /api/act` | `{room, token, action:{type,...}}` | goes to `game.apply`; returns its `{ok}` / `{ok:false,error}`. `{type:"ready"}` ends your part of the round |
| `POST /api/leave` | `{room, token}` | host closes the room; a guest leaves a lobby; in a running game a guest just disconnects and keeps the seat |
| `POST /api/close` | `{room, token}` | host only |
| `POST /api/admin/close` | `{room}` or `{all:"finished"}` with the admin bearer | operator closes rooms |
| `GET /api/events?room=&token=` | | event stream |

## Event stream messages

```
{type:"lobby", room, seat, host, humans:[{name,online}], bots:[style], botStyles, roundSecs, min, max, options}
{type:"state", room, seat, deadline, roundSecs, online:[bool], state:<game.view(state, seat)>}
{type:"closed", reason}      the room was closed; the stream ends
```

`deadline` is a millisecond timestamp for the end of the round, or `0` when the room has no time limit.

## Rounds

- Timed room: when the timer fires, every human who is not ready is readied (they pass) and the round resolves.
- No-time-limit room: the round resolves as soon as every **online** human is ready; humans who are away are readied for them, so one missing friend never blocks the game. At least one human must be online.
- A game ends when `game.isOver(state)` is true.
