// Single source of truth for weapon balance, used by both the game server
// (authoritative damage + cooldowns) and the web app (UI + aim circle size).

export const WEAPON_IDS = ["pistol", "sniper", "shotgun"] as const;
export type WeaponId = (typeof WEAPON_IDS)[number];

export const ZONES = ["head", "body", "legs"] as const;
export type Zone = (typeof ZONES)[number];

export const DEFAULT_WEAPON: WeaponId = "pistol";

export interface Weapon {
  id: WeaponId;
  name: string;
  short: string;
  blurb: string;
  cooldownMs: number;
  damage: Record<Zone, number>;
  /** Aim circle radius as a fraction of the shorter side of the camera view. */
  aimRadius: number;
  /** Damage multiplier when the target is far away (small on screen). */
  farMultiplier: number;
  color: string;
}

export const WEAPONS: Record<WeaponId, Weapon> = {
  pistol: {
    id: "pistol",
    name: "Tactical Pistol",
    short: "PST",
    blurb: "Fast and steady. Best all-rounder.",
    cooldownMs: 400,
    damage: { head: 20, body: 12, legs: 8 },
    aimRadius: 0.07,
    farMultiplier: 1,
    color: "#f87171",
  },
  sniper: {
    id: "sniper",
    name: "Sniper Rifle",
    short: "SNP",
    blurb: "Tiny aim circle, huge damage. Slow to reload.",
    cooldownMs: 1500,
    damage: { head: 60, body: 35, legs: 20 },
    aimRadius: 0.035,
    farMultiplier: 1,
    color: "#4ade80",
  },
  shotgun: {
    id: "shotgun",
    name: "Combat Shotgun",
    short: "SHG",
    blurb: "Big aim circle. Half damage at long range.",
    cooldownMs: 1000,
    damage: { head: 40, body: 30, legs: 20 },
    aimRadius: 0.12,
    farMultiplier: 0.5,
    color: "#facc15",
  },
};

export const WEAPON_ORDER: readonly WeaponId[] = WEAPON_IDS;

export const ZONE_LABEL: Record<Zone, string> = {
  head: "HEADSHOT",
  body: "BODY",
  legs: "LEGS",
};

/** Damage for a hit, as the server applies it (practice mode uses it too). */
export function computeDamage(weaponId: WeaponId, zone: Zone, far: boolean): number {
  const weapon = WEAPONS[weaponId];
  return Math.max(1, Math.round(weapon.damage[zone] * (far ? weapon.farMultiplier : 1)));
}

export function isWeaponId(value: unknown): value is WeaponId {
  return typeof value === "string" && (WEAPON_IDS as readonly string[]).includes(value);
}
