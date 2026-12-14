// Multi-device testing behind ONE address.
//
//   npm run dev:lan    https on your Wi-Fi IP with a self-signed certificate
//   npm run tunnel     plain http for a tunnel (ngrok / cloudflared) that adds
//                      real HTTPS; production build + game server included
//
// Phones only allow the camera on https pages, and an https page can only talk
// to an https game server, so everything is served from one origin:
//
//   <origin>/socket.io/*  ->  game server   (http://127.0.0.1:3001)
//   <origin>/*            ->  Next.js       (http://127.0.0.1:3002)
//
// The web app is built/started with NEXT_PUBLIC_SERVER_URL="/" (same origin).
//
// Flags:
//   --http          serve plain http (a tunnel in front provides https)
//   --prod          `next build` + `next start` instead of `next dev`
//                   (needed for the service worker / install-as-app)
//   --with-server   also start the game server (tsx, src/index.ts)
//   --port=N        front-door port (default: $PORT or 3000)

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];

const PLAIN_HTTP = flag("http");
const PROD = flag("prod");
const WITH_SERVER = flag("with-server");
const PORT = Number(option("port") || process.env.PORT || 3000);
const NEXT_PORT = Number(process.env.NEXT_DEV_PORT || 3002);
const GAME = new URL(process.env.GAME_SERVER || "http://127.0.0.1:3001");
const GAME_PORT = Number(GAME.port || 80);

const require = createRequire(import.meta.url);
const lanIps = Object.values(os.networkInterfaces())
  .flat()
  .filter((i) => i && i.family === "IPv4" && !i.internal)
  .map((i) => i.address);

// ---- TLS (only for the self-signed LAN mode) --------------------------------
let tls = null;
if (!PLAIN_HTTP) {
  const keyFile = path.resolve("certificates/dev-key.pem");
  const certFile = path.resolve("certificates/dev-cert.pem");
  if (!fs.existsSync(keyFile) || !fs.existsSync(certFile)) {
    const san = [...lanIps.map((ip) => `IP:${ip}`), "IP:127.0.0.1", "DNS:localhost"].join(",");
    console.error(`Missing ${keyFile} / ${certFile}. Create them with:\n
  mkdir certificates
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -keyout certificates/dev-key.pem -out certificates/dev-cert.pem -subj "/CN=D3ATHSYNC local dev" -addext "subjectAltName=${san}"\n
(or use \`npm run tunnel\` with ngrok, which needs no certificate)\n`);
    process.exit(1);
  }
  tls = { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
}

// ---- child processes ----------------------------------------------------------
const children = [];
const stopAll = (code = 0) => {
  for (const c of children) c.kill();
  process.exit(code);
};
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

function run(label, cmdArgs, opts = {}) {
  const child = spawn(process.execPath, cmdArgs, { stdio: "inherit", ...opts });
  children.push(child);
  return new Promise((resolve) => child.on("exit", (code) => resolve(code ?? 0)));
}

const webEnv = { ...process.env, NEXT_PUBLIC_SERVER_URL: "/" };
const nextBin = require.resolve("next/dist/bin/next");

if (WITH_SERVER) {
  const tsxCli = require.resolve("tsx/cli");
  const serverDir = path.resolve("../server");
  void run("game server", [tsxCli, "src/index.ts"], { cwd: serverDir, env: { ...process.env, PORT: String(GAME_PORT) } }).then((code) => {
    console.error(`game server exited (${code})`);
    stopAll(code || 1);
  });
}

if (PROD) {
  console.log("\n  Building the web app for production (same-origin game server)…\n");
  const code = await run("next build", [nextBin, "build"], { env: webEnv });
  if (code !== 0) stopAll(code);
}
void run("web app", [nextBin, PROD ? "start" : "dev", ...(PROD ? [] : ["--turbopack"]), "--hostname", "127.0.0.1", "--port", String(NEXT_PORT)], {
  env: webEnv,
}).then((code) => stopAll(code));

// ---- front door: route by path ------------------------------------------------
const route = (url = "") =>
  url.startsWith("/socket.io/") ? { host: GAME.hostname, port: GAME_PORT, name: "game server" } : { host: "127.0.0.1", port: NEXT_PORT, name: "web app" };

const handler = (req, res) => {
  const t = route(req.url);
  const upstream = http.request(
    { host: t.host, port: t.port, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-proto": "https" } },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    }
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
    res.end(
      t.name === "game server"
        ? `Game server not reachable at ${GAME.href}. Start it with \`npm run dev:server\` at the repo root.`
        : "Web app is still starting. Reload in a few seconds."
    );
  });
  req.pipe(upstream);
};
const server = tls ? https.createServer(tls, handler) : http.createServer(handler);

// WebSockets (socket.io + Next hot reload): replay the request head, then pipe raw bytes.
server.on("upgrade", (req, socket, head) => {
  const t = route(req.url);
  const upstream = net.connect(t.port, t.host, () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    upstream.write(raw + "\r\n");
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n  D3ATHSYNC ${PROD ? "production" : "dev"} front door on port ${PORT} (game server ${GAME.href})`);
  if (PLAIN_HTTP) {
    console.log(`  → now run:  ngrok http ${PORT}`);
    console.log("  → then open the https://….ngrok-free.app address on every device\n");
  } else {
    for (const ip of lanIps) console.log(`  → open https://${ip}:${PORT} on every device`);
    console.log("");
  }
});
