"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PoseDetector } from "@tensorflow-models/pose-detection";
import { analyzeShot, type Keypoint, type ShotAnalysis } from "@d3athsync/shared";

// Owns the camera stream, a single <video> element and the MoveNet detector.
// Pose detection runs continuously (~15 fps) so the crosshair can show a
// live "target lock" and a shot resolves instantly from the latest pose.

export type TrackerStatus = "idle" | "starting" | "loading-model" | "ready" | "error";
export type Facing = "environment" | "user";
export type TfBackend = "webgl" | "wasm" | "cpu";

export interface TrackerPerf {
  /** Pose estimates per second (0 until measured). */
  fps: number;
  backend: TfBackend | null;
  /** Too slow to aim well (measured after a short warm-up). */
  slow: boolean;
}

const TARGET_FRAME_MS = 66;
/** Poses older than this are treated as "no target". */
const MAX_POSE_AGE_MS = 500;
/** Below this many estimates per second, aiming lags noticeably. */
const SLOW_FPS = 8;
const WARMUP_MS = 3000;
/** Self-hosted model (see public/models/movenet-lightning/README.md). */
const MODEL_URL = "/models/movenet-lightning/model.json";

/**
 * True when WebGL runs on the CPU (no GPU, or a blocklisted driver). Browsers
 * then fall back to SwiftShader/llvmpipe, where tfjs-webgl is far slower than
 * the WASM backend.
 */
function isSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    if (!gl) return true;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /swiftshader|llvmpipe|software|basic render/i.test(renderer);
  } catch {
    return false;
  }
}

let detectorPromise: Promise<PoseDetector> | null = null;
let activeBackend: TfBackend | null = null;

async function loadDetector(): Promise<PoseDetector> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const tf = await import("@tensorflow/tfjs");
      // WebAssembly fallback for devices without usable WebGL: far faster
      // than the plain-JS CPU backend. Binaries are copied to /tfjs-wasm/
      // by scripts/copy-tfjs-wasm.mjs.
      const wasm = await import("@tensorflow/tfjs-backend-wasm");
      wasm.setWasmPaths("/tfjs-wasm/");
      activeBackend = null;
      // Debug/testing: ?tfBackend=wasm (or webgl/cpu) forces one backend.
      const forced = new URLSearchParams(window.location.search).get("tfBackend");
      const order: TfBackend[] =
        forced === "webgl" || forced === "wasm" || forced === "cpu"
          ? [forced]
          : isSoftwareWebGL()
            ? ["wasm", "webgl", "cpu"] // software WebGL is several times slower than WASM
            : ["webgl", "wasm", "cpu"];
      for (const backend of order) {
        try {
          if (await tf.setBackend(backend)) {
            await tf.ready();
            activeBackend = backend;
            break;
          }
        } catch {
          // try the next one
        }
      }
      const poseDetection = await import("@tensorflow-models/pose-detection");
      return poseDetection.createDetector(poseDetection.SupportedModels.MoveNet, {
        modelType: poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING,
        modelUrl: MODEL_URL,
        enableSmoothing: true,
      });
    })().catch((err) => {
      detectorPromise = null; // allow a retry
      throw err;
    });
  }
  return detectorPromise;
}

function describeCameraError(err: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "The camera only works on a secure (https://) page. Open the game's https link instead.";
  }
  const name = err instanceof DOMException ? err.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera permission is blocked. Allow camera access for this site in your browser settings, then tap Retry.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera was found on this device.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is busy. Close other apps or tabs that use the camera, then tap Retry.";
    default:
      return `Couldn't start the camera${err instanceof Error && err.message ? ` (${err.message})` : ""}. Tap Retry.`;
  }
}

export function usePoseTracker(active: boolean) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<TrackerStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [facing, setFacing] = useState<Facing>("environment");
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [perf, setPerf] = useState<TrackerPerf>({ fps: 0, backend: null, slow: false });

  const detectorRef = useRef<PoseDetector | null>(null);
  const latestRef = useRef<{ keypoints: Keypoint[] | null; at: number }>({ keypoints: null, at: 0 });
  const viewRef = useRef({ width: 0, height: 0 });

  // Create the single video element once, on the client.
  useEffect(() => {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("muted", "");
    v.className = "absolute inset-0 h-full w-full object-cover";
    setVideo(v);
  }, []);

  // Camera + model lifecycle.
  useEffect(() => {
    if (!active || !video) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Performance tracking (exponential moving averages).
    let inferenceMs = 0;
    let frameMs = 0;
    let lastFrameAt = 0;
    let loopStartedAt = 0;
    let lastReportAt = 0;

    const loop = async () => {
      if (cancelled) return;
      const started = performance.now();
      if (!loopStartedAt) loopStartedAt = started;
      const detector = detectorRef.current;
      // Some browsers (iOS Safari) pause a video when it's moved in the DOM.
      if (video.paused && video.srcObject) void video.play().catch(() => {});
      if (detector && video.readyState >= 2 && video.videoWidth > 0) {
        // pose-detection sizes its input from the width/height *attributes*,
        // so keep them equal to the real frame size (changes on camera switch).
        // CSS (w-full/h-full/object-cover) still controls the displayed size.
        if (video.width !== video.videoWidth) video.width = video.videoWidth;
        if (video.height !== video.videoHeight) video.height = video.videoHeight;
        try {
          const poses = await detector.estimatePoses(video);
          const now = performance.now();
          latestRef.current = { keypoints: poses[0]?.keypoints ?? null, at: now };
          const took = now - started;
          inferenceMs = inferenceMs ? inferenceMs * 0.8 + took * 0.2 : took;
          if (lastFrameAt) frameMs = frameMs ? frameMs * 0.8 + (now - lastFrameAt) * 0.2 : now - lastFrameAt;
          lastFrameAt = now;
          if (now - lastReportAt > 1000 && frameMs) {
            lastReportAt = now;
            const fps = Math.round(1000 / frameMs);
            setPerf({ fps, backend: activeBackend, slow: now - loopStartedAt > WARMUP_MS && fps < SLOW_FPS });
          }
        } catch {
          // transient (e.g. video resizing); try again next frame
        }
      }
      if (cancelled) return;
      // On slow devices, leave the main thread some breathing room between
      // estimates so buttons and the crosshair stay responsive.
      const breathe = inferenceMs > 60 ? inferenceMs * 0.5 : 0;
      timer = setTimeout(
        () => requestAnimationFrame(loop),
        Math.max(breathe, TARGET_FRAME_MS - (performance.now() - started))
      );
    };

    (async () => {
      setError(null);
      setStatus("starting");
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(describeCameraError(new Error("Camera API unavailable")));
        setStatus("error");
        return;
      }
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === "OverconstrainedError") {
            stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
          } else {
            throw err;
          }
        }
        if (cancelled) {
          // The effect was torn down while we waited for permission: release the camera.
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (!cancelled) setCanSwitchCamera(devices.filter((d) => d.kind === "videoinput").length > 1);
      } catch (err) {
        if (!cancelled) {
          setError(describeCameraError(err));
          setStatus("error");
        }
        return;
      }

      if (cancelled) return;
      setStatus("loading-model");
      try {
        detectorRef.current = await loadDetector();
      } catch {
        if (!cancelled) {
          setError("Couldn't load the body-tracking model. Check your internet connection, then tap Retry.");
          setStatus("error");
        }
        return;
      }
      if (cancelled) return;
      setStatus("ready");
      void loop();
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      latestRef.current = { keypoints: null, at: 0 };
      setStatus("idle");
      setPerf((p) => ({ ...p, fps: 0, slow: false }));
    };
  }, [active, video, facing, attempt]);

  const setView = useCallback((width: number, height: number) => {
    viewRef.current = { width, height };
  }, []);

  /** Analyse the latest pose against the aim circle of the current view. */
  const analyze = useCallback(
    (aimRadiusFrac: number): ShotAnalysis | null => {
      if (!video || !video.videoWidth || !viewRef.current.width) return null;
      const { keypoints, at } = latestRef.current;
      const fresh = performance.now() - at < MAX_POSE_AGE_MS;
      return analyzeShot(
        fresh ? keypoints : null,
        {
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
          viewWidth: viewRef.current.width,
          viewHeight: viewRef.current.height,
        },
        aimRadiusFrac
      );
    },
    [video]
  );

  const switchCamera = useCallback(() => setFacing((f) => (f === "environment" ? "user" : "environment")), []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { video, status, error, facing, canSwitchCamera, switchCamera, retry, setView, analyze, perf };
}

export type PoseTracker = ReturnType<typeof usePoseTracker>;

/** Start downloading the model early (e.g. while players are in the lobby). */
export function preloadPoseModel() {
  void loadDetector().catch(() => {});
}
