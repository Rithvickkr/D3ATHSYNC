# D3ATHSYNC 🎯

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-18+-green.svg)](https://nodejs.org/)
[![Next.js](https://img.shields.io/badge/Next.js-15-black.svg)](https://nextjs.org/)

![image](https://github.com/user-attachments/assets/37572752-c56c-4753-b801-279242409f0e)

**D3ATHSYNC** is a 1v1 augmented-reality shooter that runs in the browser. Each player points their phone camera at the
other; on-device body tracking (TensorFlow.js + MoveNet) works out whether your aim circle is on your opponent's head,
body or legs, and a real-time server keeps score.

## 🎮 How to play

1. Two players, two devices (phones work best). One player taps **Create Room** and shares the invite: QR code, link or
   5-letter code. The other scans, opens or types it. (Or both tap **Quick Match**.)
2. Allow camera access. Use the **back camera**, stand **2–6 m apart** in good light, with your opponent's upper body in view.
3. In the waiting room, pick a weapon and check that green outlines appear on your opponent. The host picks **best of 3**
   (default) or a single round. Then press **READY**.
4. After a 5-second countdown, put the aim circle on your opponent. It turns **red** and names the zone you'll hit. Tap
   **FIRE** (or press Space).
5. Bring your opponent to 0 HP to win the round; health resets between rounds. Win the match, then hit **Rematch** to go again.

**Practice Solo** lets you learn to aim against a training dummy that doesn't shoot back: no opponent or server needed,
and it works offline. Aim at anyone in view, or switch to the front camera and aim at yourself.

**Install it like an app:** on Android/desktop Chrome tap **Install app** in the lobby; on iPhone use Safari's
*Share → Add to Home Screen*. The installed app opens full screen, and repeat visits start instantly because the app
and the tracking model are cached on the device.

### Weapons

| Weapon | Head | Body | Legs | Reload | Aim circle |
|---|---|---|---|---|---|
| Tactical Pistol | 20 | 12 | 8 | 0.4 s | medium |
| Sniper Rifle | 60 | 35 | 20 | 1.5 s | small |
| Combat Shotgun | 40 | 30 | 20 | 1.0 s | large, half damage at long range |

## 🧠 How hits are decided

- The camera feed fills the screen and the crosshair sits at its centre. The aim circle you see is exactly the area that is
  tested; the same numbers drive both.
- MoveNet runs continuously (~15 fps) on the GPU (WebGL), or on WebAssembly on devices without a usable GPU; the waiting
  room shows the tracking speed and warns when a device is too slow. Hit zones are built from the opponent's own body: a head circle from the
  face keypoints, a torso from shoulders and hips, and capsules for arms and legs. They don't depend on where the person
  is in the frame.
- The device reports which zone (if any) was under the circle. The **server** checks the match is live, enforces the
  weapon's reload time, and computes the damage itself.

## 🧱 Repository layout

One repo, three npm workspaces:

| Path | Package | What it is |
|---|---|---|
| `apps/web/` | `@d3athsync/web` | Next.js app: camera, pose tracking, UI |
| `apps/server/` | `@d3athsync/server` | TypeScript Node.js + Socket.IO game server |
| `packages/shared/` | `@d3athsync/shared` | Weapons, message types, zod schemas and hit detection, used by both |

The web app and server used to live in separate repos ([Ar-deathmatch-frontend](https://github.com/Rithvickkr/Ar-deathmatch-frontend),
[Ar-Deathmatch-server](https://github.com/Rithvickkr/Ar-Deathmatch-server)); their full history was imported here.

## 🚀 Running locally

Requires Node.js 20.11 or newer.

```bash
npm install                 # installs every workspace
npm run dev:server          # game server on http://localhost:3001 (restarts on changes)

# in a second terminal
echo NEXT_PUBLIC_SERVER_URL=http://localhost:3001 > apps/web/.env.local
npm run dev:web             # web app on http://localhost:3000
```

Open two browser tabs to play against yourself (each tab is a separate player).

**Testing with phones (same Wi-Fi):** phones only allow the camera on `https://` pages, so use the LAN dev mode.
It serves the app *and* proxies the game server behind one https address, so there's only one certificate to accept:

```bash
cd apps/web
mkdir certificates   # one-time: self-signed cert for your laptop's Wi-Fi IP (replace 192.168.1.42)
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -keyout certificates/dev-key.pem -out certificates/dev-cert.pem \
  -subj "/CN=D3ATHSYNC local dev" -addext "subjectAltName=IP:192.168.1.42,IP:127.0.0.1,DNS:localhost"
cd ../..
npm run dev:lan      # prints the https://<ip>:3000 address to open on every device
```

(Keep `npm run dev:server` running too. Use `PORT=3443 npm run dev:lan` if port 3000 is taken.)

**Testing over the internet with ngrok (real HTTPS, works on any network):** this also lets phones install the app and use
the service worker, which a self-signed certificate blocks.

```bash
npm run tunnel        # production build + game server + one front door on port 3443
ngrok http 3443       # in a second terminal; open the https://….ngrok-free.app address on every device
```

### Checks

```bash
npm run typecheck    # all workspaces
npm run lint
npm test             # shared hit-detection tests + server integration tests
npm run build        # shared → server (dist/) → web (.next/)
```

CI (`.github/workflows/ci.yml`) runs the same four on every pull request and on pushes to `main`.

## ☁️ Deploying (later)

- **Server:** any always-on Node host. Build with `npm run build -w @d3athsync/server` (builds the shared package first),
  start with `npm start -w @d3athsync/server`, set `PORT` if needed and `ALLOWED_ORIGINS` to your web app's URL(s).
- **Web app:** Vercel with *Root Directory* `apps/web`. Set `NEXT_PUBLIC_SERVER_URL` to the server URL.
- Free hosting tiers sleep when idle. The app shows a "waking up the server" message and keeps retrying, so the first
  visitor may wait up to about a minute.

## 🛠️ Tech stack

- **Frontend:** Next.js 15, React 19, TypeScript, Tailwind CSS 4, TensorFlow.js + MoveNet (`@tensorflow-models/pose-detection`),
  Socket.IO client, Web Audio.
- **Backend:** TypeScript, Node.js, Express 5, Socket.IO 4, zod.
- **Tooling:** npm workspaces, tsx, node:test, GitHub Actions.

## 📋 Ideas for later

- [ ] More than two players / team modes
- [ ] Power-ups and pickups
- [ ] Spectator mode and replays

## 📜 License

MIT
