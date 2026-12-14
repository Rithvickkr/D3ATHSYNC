import type { ClientPayloads } from "./schemas.js";
import type { WeaponId, Zone } from "./weapons.js";

// Wire protocol between the web app and the game server (Socket.IO).

export const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** No 0/O, 1/I/L so codes are easy to read out loud. */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 5;

export type Phase = "waiting" | "countdown" | "playing" | "ended";

export interface PlayerStats {
  shots: number;
  hits: number;
  headshots: number;
  damage: number;
}

export interface PlayerView {
  /** Public id. The private playerId (reconnect credential) is never sent. */
  id: string;
  name: string;
  health: number;
  ready: boolean;
  weapon: WeaponId;
  isHost: boolean;
  connected: boolean;
  reconnectMsLeft: number | null;
  stats: PlayerStats;
}

export interface RoomView {
  code: string;
  phase: Phase;
  isPublic: boolean;
  countdownMsLeft: number | null;
  winnerId: string | null;
  endReason: "eliminated" | "forfeit" | null;
  /** Which entry in `players` is the receiving client. */
  youId: string;
  players: PlayerView[];
}

export interface HitEvent {
  by: string;
  target: string;
  weapon: WeaponId;
  zone: Zone;
  damage: number;
  targetHealth: number;
}

export interface ShotFiredEvent {
  by: string;
  weapon: WeaponId;
}

export type ShootRejectReason = "not_playing" | "no_opponent" | "opponent_offline" | "cooldown";

export interface Ack {
  ok: boolean;
  error?: string;
  reason?: ShootRejectReason | "invalid_payload";
  code?: string;
  created?: boolean;
  hit?: boolean;
  zone?: Zone;
  damage?: number;
  targetHealth?: number;
}

export type AckCallback = (res: Ack) => void;

export interface ClientToServerEvents {
  createRoom: (payload: ClientPayloads["createRoom"], ack: AckCallback) => void;
  joinRoom: (payload: ClientPayloads["joinRoom"], ack: AckCallback) => void;
  quickMatch: (payload: ClientPayloads["quickMatch"], ack: AckCallback) => void;
  leaveRoom: (payload: ClientPayloads["leaveRoom"], ack: AckCallback) => void;
  setReady: (payload: ClientPayloads["setReady"]) => void;
  setWeapon: (payload: ClientPayloads["setWeapon"]) => void;
  setName: (payload: ClientPayloads["setName"]) => void;
  shoot: (payload: ClientPayloads["shoot"], ack: AckCallback) => void;
  rematch: (payload: ClientPayloads["rematch"]) => void;
}

export interface ServerToClientEvents {
  room: (room: RoomView | null) => void;
  hit: (event: HitEvent) => void;
  shotFired: (event: ShotFiredEvent) => void;
  notice: (notice: { text: string }) => void;
}

/** Handshake auth payload: `io(url, { auth })`. */
export interface HandshakeAuth {
  playerId: string;
}
