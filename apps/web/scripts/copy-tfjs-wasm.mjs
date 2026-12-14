// Copies TensorFlow.js WebAssembly binaries into public/tfjs-wasm/ so the
// WASM backend (fallback for devices without WebGL) loads from our own origin.
// Runs automatically before dev and build; the output is git-ignored.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve("@tensorflow/tfjs-backend-wasm/package.json"));
const src = path.join(pkgDir, "dist");
const out = path.resolve("public/tfjs-wasm");

fs.mkdirSync(out, { recursive: true });
const files = fs.readdirSync(src).filter((f) => f.endsWith(".wasm"));
for (const f of files) fs.copyFileSync(path.join(src, f), path.join(out, f));
console.log(`copied ${files.length} tfjs wasm files to public/tfjs-wasm/`);
