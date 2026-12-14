// Install-as-app support: service worker, full screen and orientation lock.

export function registerServiceWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (process.env.NODE_ENV !== "production") {
    // A worker left over from a production build would serve stale files in dev.
    void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => void r.unregister()));
    return;
  }
  navigator.serviceWorker.register("/sw.js").catch(() => {
    // Not fatal: the game works without it (e.g. on http or with a bad certificate).
  });
}

/** Running as an installed app (home-screen icon) rather than in a browser tab. */
export function isInstalled() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: fullscreen)").matches ||
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos() {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isTouchDevice() {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}

type LockableOrientation = ScreenOrientation & { lock?: (o: "portrait") => Promise<void>; unlock?: () => void };

/**
 * Go full screen and lock to portrait for a match. Must be called from a tap
 * (browsers only allow it during a user gesture). Silently does nothing where
 * unsupported (iPhone Safari can't do either; the arena shows a rotate hint).
 */
export async function enterGameMode() {
  if (typeof document === "undefined" || !isTouchDevice()) return;
  const root = document.documentElement;
  try {
    if (!document.fullscreenElement && !isInstalled() && root.requestFullscreen) {
      await root.requestFullscreen({ navigationUI: "hide" });
    }
  } catch {}
  try {
    await (screen.orientation as LockableOrientation | undefined)?.lock?.("portrait");
  } catch {}
}

export function exitGameMode() {
  if (typeof document === "undefined") return;
  try {
    (screen.orientation as LockableOrientation | undefined)?.unlock?.();
  } catch {}
  if (document.fullscreenElement && document.exitFullscreen) void document.exitFullscreen().catch(() => {});
}
