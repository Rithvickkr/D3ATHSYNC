"use client";

import { useEffect, useState } from "react";
import type { Settings } from "@/lib/settings";

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  className?: string;
}

/** Sound and vibration switches. Vibration is hidden where unsupported (iPhone). */
export default function SettingsToggles({ settings, onChange, className = "" }: Props) {
  const [canVibrate, setCanVibrate] = useState(false);
  useEffect(() => setCanVibrate(typeof navigator !== "undefined" && "vibrate" in navigator), []);

  return (
    <div className={`flex justify-center gap-2 ${className}`}>
      <Toggle label="SOUND" on={settings.sound} onClick={() => onChange({ sound: !settings.sound })} />
      {canVibrate && <Toggle label="VIBRATION" on={settings.vibration} onClick={() => onChange({ vibration: !settings.vibration })} />}
    </div>
  );
}

function Toggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`font-orbitron rounded-full border px-3 py-1 text-[11px] tracking-widest transition ${
        on ? "border-green-400/60 text-green-300" : "border-white/20 text-gray-500 line-through"
      }`}
    >
      {label} {on ? "ON" : "OFF"}
    </button>
  );
}
