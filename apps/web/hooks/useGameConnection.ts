"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { getPlayerId } from "@/lib/identity";
import type {
  Ack,
  BestOf,
  ClientPayloads,
  ClientToServerEvents,
  HandshakeAuth,
  HitEvent,
  RoomView,
  ServerToClientEvents,
  ShotFiredEvent,
  WeaponId,
  Zone,
} from "@d3athsync/shared";

type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
/** Events the server answers with an ack. */
type RequestEvent = "createRoom" | "joinRoom" | "quickMatch" | "leaveRoom" | "shoot" | "latency";
/** Fire-and-forget events. */
type SendEvent = "setReady" | "setWeapon" | "rematch" | "setFormat";

const CONFIGURED_SERVER_URL =
  process.env.NEXT_PUBLIC_SERVER_URL ||
  process.env.NEXT_PUBLIC_BACKEND_URL || // older name, still honoured
  "https://ar-game-server.onrender.com";

/** "/" means "same origin as the page" (used by `npm run dev:lan`). */
function serverUrl() {
  return CONFIGURED_SERVER_URL === "/" ? window.location.origin : CONFIGURED_SERVER_URL;
}

export type ConnectionStatus = "connecting" | "connected" | "reconnecting";

export interface GameEvents {
  onHit?: (e: HitEvent) => void;
  onShotFired?: (e: ShotFiredEvent) => void;
  onNotice?: (text: string) => void;
}

const ACK_TIMEOUT_MS = 10000;
const LATENCY_INTERVAL_MS = 5000;

export function useGameConnection(events: GameEvents) {
  const socketRef = useRef<GameSocket | null>(null);
  const eventsRef = useRef(events);
  eventsRef.current = events;

  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [connectingSince, setConnectingSince] = useState(() => Date.now());
  // undefined = server hasn't told us yet; null = not in a room.
  const [room, setRoom] = useState<RoomView | null | undefined>(undefined);
  const [roomReceivedAt, setRoomReceivedAt] = useState(0);
  /** Round-trip time to the game server, refreshed every few seconds. */
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    const auth: HandshakeAuth = { playerId: getPlayerId() };
    const socket: GameSocket = io(serverUrl(), {
      auth,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 4000,
      // Free hosting tiers can take ~50s to wake up; keep trying quietly.
      timeout: 60000,
    });
    socketRef.current = socket;

    socket.on("connect", () => setStatus("connected"));
    socket.on("disconnect", () => {
      setStatus("reconnecting");
      setConnectingSince(Date.now());
    });
    socket.on("connect_error", () => {
      // socket.io retries network errors itself; if the server refused us, retry later.
      if (!socket.active) setTimeout(() => socket.connect(), 3000);
    });
    socket.on("room", (r) => {
      setRoom(r);
      setRoomReceivedAt(Date.now());
    });
    socket.on("hit", (e) => eventsRef.current.onHit?.(e));
    socket.on("shotFired", (e) => eventsRef.current.onShotFired?.(e));
    socket.on("notice", ({ text }) => eventsRef.current.onNotice?.(text));

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  const request = useCallback(<E extends RequestEvent>(event: E, payload: ClientPayloads[E]): Promise<Ack> => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      return Promise.resolve({ ok: false, error: "Not connected to the game server yet." });
    }
    // Socket.IO's typings can't express "emit any of these events generically",
    // so narrow the signature here; payload types are still checked by callers.
    const timed = socket.timeout(ACK_TIMEOUT_MS) as unknown as {
      emit: (event: E, payload: ClientPayloads[E], cb: (err: Error | null, res: Ack) => void) => void;
    };
    return new Promise((resolve) => {
      timed.emit(event, payload, (err, res) => {
        resolve(err ? { ok: false, error: "The server didn't respond. Try again." } : res);
      });
    });
  }, []);

  const send = useCallback(<E extends SendEvent>(event: E, payload: ClientPayloads[E]) => {
    const socket = socketRef.current as unknown as { emit: (event: E, payload: ClientPayloads[E]) => void } | null;
    socket?.emit(event, payload);
  }, []);

  useEffect(() => {
    if (status !== "connected") {
      setLatencyMs(null);
      return;
    }
    const measure = async () => {
      const started = performance.now();
      const res = await request("latency", {});
      if (res.ok) setLatencyMs(Math.round(performance.now() - started));
    };
    void measure();
    const id = setInterval(measure, LATENCY_INTERVAL_MS);
    return () => clearInterval(id);
  }, [status, request]);

  const actions = {
    createRoom: useCallback((name: string, weapon: WeaponId) => request("createRoom", { name, weapon }), [request]),
    joinRoom: useCallback(
      (code: string, name: string, weapon: WeaponId) => request("joinRoom", { code, name, weapon }),
      [request]
    ),
    quickMatch: useCallback((name: string, weapon: WeaponId) => request("quickMatch", { name, weapon }), [request]),
    leaveRoom: useCallback(() => {
      setRoom(null);
      return request("leaveRoom", {});
    }, [request]),
    setReady: useCallback((ready: boolean) => send("setReady", { ready }), [send]),
    setWeapon: useCallback((weapon: WeaponId) => send("setWeapon", { weapon }), [send]),
    shoot: useCallback((zone: Zone | null, far: boolean) => request("shoot", { zone, far }), [request]),
    rematch: useCallback(() => send("rematch", {}), [send]),
    setFormat: useCallback((bestOf: BestOf) => send("setFormat", { bestOf }), [send]),
  };

  return { status, connectingSince, room, roomReceivedAt, latencyMs, ...actions };
}

export type GameConnection = ReturnType<typeof useGameConnection>;
