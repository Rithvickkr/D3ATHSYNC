# D3ATHSYNC web app

The browser client for [D3ATHSYNC](https://github.com/Rithvickkr/D3ATHSYNC), a 1v1 AR deathmatch. Next.js 15 + React 19,
with on-device body tracking via TensorFlow.js MoveNet.

## Run

From the repo root:

```bash
npm install
cp apps/web/.env.example apps/web/.env.local   # point NEXT_PUBLIC_SERVER_URL at your game server
npm run dev:web                                # http://localhost:3000
npm run dev:lan                                # https on your Wi-Fi IP for phone testing (see scripts/lan-dev.mjs)
```

Both dev scripts build `@d3athsync/shared` first. If you edit the shared package while the app is running, run
`npm run dev -w @d3athsync/shared` in another terminal to rebuild it on save.

`NEXT_PUBLIC_SERVER_URL` defaults to `https://ar-game-server.onrender.com`. The older name `NEXT_PUBLIC_BACKEND_URL`
is also accepted.

Each browser tab is its own player (the player id lives in `sessionStorage`), so two tabs can play each other.

## Structure

| Path | What it does |
|---|---|
| `app/page.tsx` | Picks the screen from the server's room phase: lobby → waiting room → arena → results |
| `hooks/useGameConnection.ts` | Socket.IO connection, reconnects, room state, actions |
| `hooks/usePoseTracker.ts` | Camera stream, MoveNet detector, continuous pose loop |
| `@d3athsync/shared` | Weapons, message types and hit detection, shared with the server ([`packages/shared`](../../packages/shared)) |
| `lib/sound.ts` | Web Audio sounds and vibration |
| `components/` | `Lobby`, `WaitingRoom`, `Arena`, `Results`, `CameraView` (video + overlay), `HowToPlay` |

## Hit detection in one paragraph

The camera feed is shown with `object-fit: cover`, so the centre of the screen is always the centre of the video frame.
The aim circle's radius is a fraction of the shorter side of the visible view. That fraction is converted to video
pixels for the test and to screen pixels for drawing, so the circle you see is the circle that's tested. Zones come from
the target's own keypoints (confidence ≥ 0.3), and the zone closest to the aim point wins, with ties going to the head.
The server then validates the shot and applies damage.
