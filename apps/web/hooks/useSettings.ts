"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from "@/lib/settings";
import { setVibrationEnabled, sounds, vibrate } from "@/lib/sound";

/** Sound / vibration preferences, applied to the sound board immediately. */
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);

  useEffect(() => setSettings(loadSettings()), []);

  useEffect(() => {
    sounds.enabled = settings.sound;
    setVibrationEnabled(settings.vibration);
  }, [settings]);

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
    // Instant feedback so players know the toggle worked.
    if (patch.vibration) setTimeout(() => vibrate(60), 0);
    if (patch.sound) setTimeout(() => sounds.beep(true), 0);
  }, []);

  return { settings, update };
}
