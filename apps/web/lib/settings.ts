// Player preferences, stored on the device.

export interface Settings {
  sound: boolean;
  vibration: boolean;
}

const KEY = "d3athsync.settings";
const TUTORIAL_KEY = "d3athsync.tutorialSeen";
export const DEFAULT_SETTINGS: Settings = { sound: true, vibration: true };

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    return {
      sound: typeof raw.sound === "boolean" ? raw.sound : DEFAULT_SETTINGS.sound,
      vibration: typeof raw.vibration === "boolean" ? raw.vibration : DEFAULT_SETTINGS.vibration,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {}
}

export function hasSeenTutorial(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) === "1";
  } catch {
    return true;
  }
}

export function markTutorialSeen() {
  try {
    localStorage.setItem(TUTORIAL_KEY, "1");
  } catch {}
}
