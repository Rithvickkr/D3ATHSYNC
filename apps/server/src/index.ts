import https from "node:https";
import { createGameServer } from "./server.js";

const { httpServer, close } = createGameServer();
const PORT = Number(process.env.PORT) || 3001;
const scheme = httpServer instanceof https.Server ? "https" : "http";

httpServer.listen(PORT, () => console.log(`D3ATHSYNC server running on ${scheme}://0.0.0.0:${PORT}`));

// Let hosting platforms stop us cleanly.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    console.log(`${signal} received, shutting down`);
    void close().then(() => process.exit(0));
  });
}
