import path from "node:path";
import type { NextConfig } from "next";

// NEXT_PUBLIC_SERVER_URL is read directly in hooks/useGameConnection.ts.
// Set it in .env.local (local dev) or in your hosting provider's settings.

const mediapipeStub = "./lib/mediapipe-pose-stub.ts";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // See lib/mediapipe-pose-stub.ts.
  turbopack: {
    resolveAlias: { "@mediapipe/pose": mediapipeStub },
  },
  async headers() {
    return [
      // The service worker must always be re-checked so updates roll out.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      // Model weights and wasm binaries never change at a given path.
      { source: "/models/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/tfjs-wasm/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
    ];
  },
  webpack(config) {
    config.resolve.alias = { ...config.resolve.alias, "@mediapipe/pose": path.resolve(__dirname, mediapipeStub) };
    return config;
  },
};

export default nextConfig;
