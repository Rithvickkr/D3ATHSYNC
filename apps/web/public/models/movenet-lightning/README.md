# MoveNet SinglePose Lightning (v4), TensorFlow.js format

Self-hosted copy of Google's MoveNet model so the game doesn't depend on
tfhub.dev / Kaggle at runtime and the service worker can cache it.

- Source: https://tfhub.dev/google/tfjs-model/movenet/singlepose/lightning/4
- License: Apache License 2.0 (Google)
- Files: `model.json` + `group1-shard1of2.bin` + `group1-shard2of2.bin` (~4.6 MB)

Loaded in `hooks/usePoseTracker.ts` via `modelUrl: "/models/movenet-lightning/model.json"`.
