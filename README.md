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
3. In the waiting room, pick a weapon and check that green outlines appear on your opponent. Then press **READY**.
4. After a 5-second countdown, put the aim circle on your opponent. It turns **red** and names the zone you'll hit. Tap
   **FIRE** (or press Space).
5. First to bring the other to 0 HP wins. Hit **Rematch** to go again.

### Weapons

| Weapon | Head | Body | Legs | Reload | Aim circle |
|---|---|---|---|---|---|
| Tactical Pistol | 20 | 12 | 8 | 0.4 s | medium |
| Sniper Rifle | 60 | 35 | 20 | 1.5 s | small |
| Combat Shotgun | 40 | 30 | 20 | 1.0 s | large, half damage at long range |

## 🧠 How hits are decided

- The camera feed fills the screen and the crosshair sits at its centre. The aim circle you see is exactly the area that is
  tested; the same numbers drive both.
- MoveNet runs continuously (~15 fps). Hit zones are built from the opponent's own body: a head circle from the
  face keypoints, a torso from shoulders and hips, and capsules for arms and legs. They don't depend on where the person
  is in the frame.
- The device reports which zone (if any) was under the circle. The **server** checks the match is live, enforces the
  weapon's reload time, and computes the damage itself.

## 🧱 Repository layout

This repo ties the two parts together as git submodules:

| Path | Repo | What it is |
|---|---|---|
| `frontend/` | [Ar-deathmatch-frontend](https://github.com/Rithvickkr/Ar-deathmatch-frontend) | Next.js app: camera, pose tracking, UI |
| `backend/` | [Ar-Deathmatch-server](https://github.com/Rithvickkr/Ar-Deathmatch-server) | Node.js + Socket.IO game server |

```bash
git clone --recurse-submodules https://github.com/Rithvickkr/D3ATHSYNC.git
```

## 🚀 Running locally

```bash
# 1. Game server (http://localhost:3001)
cd backend/ar-deathmatch-backend
npm install
npm start

# 2. Web app (http://localhost:3000)
cd frontend
npm install
echo NEXT_PUBLIC_SERVER_URL=http://localhost:3001 > .env.local
npm run dev
```

Open two browser tabs to play against yourself (each tab is a separate player).

**Testing with phones (same Wi-Fi):** phones only allow the camera on `https://` pages, so use the LAN dev mode.
It serves the app *and* proxies the game server behind one https address, so there's only one certificate to accept:

```bash
cd frontend
mkdir certificates   # one-time: self-signed cert for your laptop's Wi-Fi IP (replace 192.168.1.42)
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -keyout certificates/dev-key.pem -out certificates/dev-cert.pem \
  -subj "/CN=D3ATHSYNC local dev" -addext "subjectAltName=IP:192.168.1.42,IP:127.0.0.1,DNS:localhost"
npm run dev:lan      # prints the https://<ip>:3000 address to open on every device
```

(Keep the game server running with `npm start` in `backend/ar-deathmatch-backend`. Set `PORT=3443 npm run dev:lan` if 3000 is taken.)

## ☁️ Deploying

- **Server:** any Node host (Render, Railway, Fly…). Start command `npm start`, set `PORT` if needed. Set
  `ALLOWED_ORIGINS` to your web app's URL(s), comma-separated. `*.vercel.app` previews of this project, localhost and LAN
  addresses are allowed by default.
- **Web app:** Vercel/Netlify. Set `NEXT_PUBLIC_SERVER_URL` to the server URL.
- Free hosting tiers sleep when idle. The app shows a "waking up the server" message and keeps retrying, so the first
  visitor may wait up to about a minute.

## 🛠️ Tech stack

- **Frontend:** Next.js 15, React 19, TypeScript, Tailwind CSS 4, TensorFlow.js + MoveNet (`@tensorflow-models/pose-detection`),
  Socket.IO client, Web Audio.
- **Backend:** Node.js, Express 5, Socket.IO 4.

## 📋 Ideas for later

- [ ] More than two players / team modes
- [ ] Power-ups and pickups
- [ ] Spectator mode and replays

## 📜 License

MIT
