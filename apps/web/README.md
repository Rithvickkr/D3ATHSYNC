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
| `app/page.tsx` | Picks the screen from the room phase: lobby → waiting room → arena → results. Online games and practice share the screens. |
| `app/manifest.ts`, `public/sw.js`, `lib/pwa.ts` | Install-as-app: manifest, service worker caching, full screen + portrait lock |
| `hooks/useGameConnection.ts` | Socket.IO connection, reconnects, room state, latency, actions |
| `hooks/usePracticeSession.ts` | Solo practice: a local stand-in for the server with a training dummy |
| `hooks/usePoseTracker.ts` | Camera stream, MoveNet detector (WebGL → WASM → CPU), adaptive pose loop, FPS stats |
| `hooks/useSettings.ts`, `hooks/useInstallPrompt.ts` | Sound/vibration settings; the Install button |
| `public/models/movenet-lightning/` | Self-hosted MoveNet weights (Apache 2.0) |
| `scripts/` | `lan-dev.mjs` (phone testing), `copy-tfjs-wasm.mjs` (runs before dev/build), `make-icons.mjs` (`npm run icons -w @d3athsync/web`) |
| `@d3athsync/shared` | Weapons, message types and hit detection, shared with the server ([`packages/shared`](../../packages/shared)) |
| `lib/sound.ts` | Web Audio sounds and vibration |
| `components/` | `Lobby`, `WaitingRoom`, `Arena`, `Results`, `CameraView` (video + overlay), `HowToPlay`, `SettingsToggles` |

**Debugging tracking:** add `?tfBackend=wasm` (or `webgl` / `cpu`) to the URL to force a TensorFlow.js backend. By
default the app uses WebGL, but switches to WASM first when WebGL is software-rendered (it's several times faster there).

The service worker only registers in production builds (`npm run build && npm start -w @d3athsync/web`); in dev it
unregisters itself so you never see stale files.

## Hit detection in one paragraph

The camera feed is shown with `object-fit: cover`, so the centre of the screen is always the centre of the video frame.
The aim circle's radius is a fraction of the shorter side of the visible view. That fraction is converted to video
pixels for the test and to screen pixels for drawing, so the circle you see is the circle that's tested. Zones come from
the target's own keypoints (confidence ≥ 0.3), and the zone closest to the aim point wins, with ties going to the head.
The server then validates the shot and applies damage.
