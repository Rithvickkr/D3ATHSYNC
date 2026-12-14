"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeDamage,
  WEAPONS,
  type Ack,
  type PlayerView,
  type RoomView,
  type WeaponId,
  type Zone,
} from "@d3athsync/shared";

// Solo practice: a local stand-in for the game server. It produces the same
// RoomView shapes, so the waiting room, arena and results screens are reused
// as-is. The "opponent" is a training dummy that never shoots back; aim at
// anyone in view (or switch to the front camera and aim at yourself).

export const PRACTICE_CODE = "SOLO";
const YOU = "practice-you";
const DUMMY = "practice-dummy";
const COUNTDOWN_MS = 3000;

const emptyStats = () => ({ shots: 0, hits: 0, headshots: 0, damage: 0 });

function makePlayer(id: string, name: string, weapon: WeaponId, isHost: boolean): PlayerView {
  return {
    id,
    name,
    health: 100,
    ready: id === DUMMY,
    weapon,
    isHost,
    connected: true,
    reconnectMsLeft: null,
    roundWins: 0,
    stats: emptyStats(),
  };
}

export function usePracticeSession() {
  const [room, setRoom] = useState<RoomView | null>(null);
  const [roomReceivedAt, setRoomReceivedAt] = useState(0);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const roomRef = useRef<RoomView | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastShotAt = useRef(0);
  const startedAt = useRef(0);

  const commit = useCallback((next: RoomView | null) => {
    roomRef.current = next;
    setRoom(next);
    setRoomReceivedAt(Date.now());
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const withPlayers = (r: RoomView, fn: (p: PlayerView) => PlayerView): RoomView => ({ ...r, players: r.players.map(fn) });

  const start = useCallback(
    (name: string, weapon: WeaponId) => {
      clearTimeout(timer.current);
      setElapsedMs(null);
      commit({
        code: PRACTICE_CODE,
        phase: "waiting",
        isPublic: false,
        countdownMsLeft: null,
        bestOf: 1,
        round: 1,
        lastRoundWinnerId: null,
        winnerId: null,
        endReason: null,
        youId: YOU,
        players: [makePlayer(YOU, name.trim() || "You", weapon, true), makePlayer(DUMMY, "Training Dummy", "pistol", false)],
      });
    },
    [commit]
  );

  const setReady = useCallback(
    (ready: boolean) => {
      const r = roomRef.current;
      if (!r || (r.phase !== "waiting" && r.phase !== "countdown")) return;
      clearTimeout(timer.current);
      if (!ready) {
        commit({ ...withPlayers(r, (p) => (p.id === YOU ? { ...p, ready: false } : p)), phase: "waiting", countdownMsLeft: null });
        return;
      }
      commit({
        ...withPlayers(r, (p) => ({ ...p, health: 100, ...(p.id === YOU ? { ready: true, stats: emptyStats() } : {}) })),
        phase: "countdown",
        countdownMsLeft: COUNTDOWN_MS,
      });
      timer.current = setTimeout(() => {
        const cur = roomRef.current;
        if (cur?.phase !== "countdown") return;
        lastShotAt.current = 0;
        startedAt.current = Date.now();
        commit({ ...cur, phase: "playing", countdownMsLeft: null });
      }, COUNTDOWN_MS);
    },
    [commit]
  );

  const setWeapon = useCallback(
    (weapon: WeaponId) => {
      const r = roomRef.current;
      if (!r || (r.phase !== "waiting" && r.phase !== "ended")) return;
      commit(withPlayers(r, (p) => (p.id === YOU ? { ...p, weapon } : p)));
    },
    [commit]
  );

  const shoot = useCallback(
    async (zone: Zone | null, far: boolean): Promise<Ack> => {
      const r = roomRef.current;
      if (!r || r.phase !== "playing") return { ok: false, reason: "not_playing" };
      const me = r.players.find((p) => p.id === YOU)!;
      const now = Date.now();
      if (now - lastShotAt.current < WEAPONS[me.weapon].cooldownMs) return { ok: false, reason: "cooldown" };
      lastShotAt.current = now;

      if (!zone) {
        commit(withPlayers(r, (p) => (p.id === YOU ? { ...p, stats: { ...p.stats, shots: p.stats.shots + 1 } } : p)));
        return { ok: true, hit: false };
      }

      const damage = computeDamage(me.weapon, zone, far);
      const dummy = r.players.find((p) => p.id === DUMMY)!;
      const health = Math.max(0, dummy.health - damage);
      let next = withPlayers(r, (p) => {
        if (p.id === DUMMY) return { ...p, health };
        const s = p.stats;
        return {
          ...p,
          stats: { shots: s.shots + 1, hits: s.hits + 1, headshots: s.headshots + (zone === "head" ? 1 : 0), damage: s.damage + damage },
        };
      });
      if (health === 0) {
        next = { ...withPlayers(next, (p) => (p.id === YOU ? { ...p, ready: false, roundWins: 1 } : p)), phase: "ended", winnerId: YOU, endReason: "eliminated" };
        setElapsedMs(now - startedAt.current);
      }
      commit(next);
      return { ok: true, hit: true, zone, damage, targetHealth: health };
    },
    [commit]
  );

  const rematch = useCallback(() => {
    const r = roomRef.current;
    if (!r || r.phase !== "ended") return;
    setElapsedMs(null);
    commit({
      ...withPlayers(r, (p) => ({ ...p, health: 100, roundWins: 0, ready: p.id === DUMMY, stats: emptyStats() })),
      phase: "waiting",
      winnerId: null,
      endReason: null,
    });
  }, [commit]);

  const leaveRoom = useCallback(async (): Promise<Ack> => {
    clearTimeout(timer.current);
    commit(null);
    return { ok: true };
  }, [commit]);

  const setFormat = useCallback(() => {}, []); // always a single round

  return { room, roomReceivedAt, elapsedMs, start, setReady, setWeapon, shoot, rematch, leaveRoom, setFormat };
}
