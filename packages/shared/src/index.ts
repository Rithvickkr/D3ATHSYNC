// Main entry: safe for the browser bundle (no runtime dependencies).
// Runtime validation schemas (zod) live in "@d3athsync/shared/schemas" so the
// web app doesn't ship zod; only their inferred types are re-exported here.
export * from "./weapons.js";
export * from "./protocol.js";
export * from "./hitDetection.js";
export type { ClientEventName, ClientPayloads } from "./schemas.js";
