import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import cors from "cors";
import express from "express";
import { Server, type Socket } from "socket.io";
import { ClientPayloadSchemas } from "@d3athsync/shared/schemas";
import {
  computeDamage,
  DEFAULT_BEST_OF,
  DEFAULT_WEAPON,
  isWeaponId,
  PLAYER_ID_PATTERN,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  WEAPONS,
  roundsToWin,
  type Ack,
  type AckCallback,
  type BestOf,
  type ClientEventName,
  type ClientPayloads,
  type ClientToServerEvents,
  type Phase,
  type PlayerStats,
  type RoomView,
  type ServerToClientEvents,
  type WeaponId,
} from "@d3athsync/shared";

// ---------------------------------------------------------------------------
// Types & configuration
// ---------------------------------------------------------------------------

export interface GameServerOptions {
  /** "Get ready" countdown once both players are ready. */
  countdownMs: number;
  /** Break between rounds (shows who took the round, then counts down). */
  roundBreakMs: number;
  /** How long a player may drop mid-match before forfeiting. */
  reconnectGraceMs: number;
  /** How long a disconnected player keeps their seat outside a match. */
  lobbyGraceMs: number;
  /** Network jitter allowance for weapon cooldowns. */
  cooldownToleranceMs: number;
  maxHealth: number;
  /** Comma-separated extra CORS origins ("*" allows all). */
  allowedOrigins: string | undefined;
  /** Serve over HTTPS (for phone testing on a LAN). */
  https: { key: Buffer | string; cert: Buffer | string } | null;
}

interface SocketData {
  playerId: string;
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

interface Player {
  playerId: string; // private reconnect credential
  publicId: string; // what other clients see
  socketId: string | null;
  name: string;
  weapon: WeaponId;
  health: number;
  ready: boolean;
  isHost: boolean;
  connected: boolean;
  lastShotAt: number;
  roundWins: number;
  stats: PlayerStats;
  timer: NodeJS.Timeout | null;
  disconnectDeadline: number | null;
}

interface Room {
  code: string;
  isPublic: boolean;
  createdAt: number;
  // waiting -> countdown -> playing -(round won)-> countdown -> playing ... -> ended -> (rematch) waiting
  phase: Phase;
  bestOf: BestOf;
  round: number;
  lastRoundWinnerId: string | null;
  /** True from the first round starting until the match ends (incl. between-round countdowns). */
  matchActive: boolean;
  players: Map<string, Player>;
  countdownTimer: NodeJS.Timeout | null;
  countdownEndsAt: number | null;
  winnerId: string | null;
  endReason: RoomView["endReason"];
}

function tlsFromEnv(): GameServerOptions["https"] {
  const { SSL_KEY_FILE, SSL_CERT_FILE } = process.env;
  return SSL_KEY_FILE && SSL_CERT_FILE ? { key: fs.readFileSync(SSL_KEY_FILE), cert: fs.readFileSync(SSL_CERT_FILE) } : null;
}

const DEFAULT_ORIGIN_PATTERNS = [
  /^https:\/\/ar-deathmatch-frontend[\w-]*\.vercel\.app$/,
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  // Private LAN addresses, so phones on the same Wi-Fi can test a dev build.
  /^https?:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){2,3}(:\d+)?$/,
];

function buildOriginCheck(allowedOrigins: string | undefined) {
  const list = (allowedOrigins ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.includes("*")) return () => true;
  return (origin: string | undefined) =>
    !origin || list.includes(origin) || DEFAULT_ORIGIN_PATTERNS.some((re) => re.test(origin));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function randomCode(exists: (code: string) => boolean) {
  let code: string;
  do {
    code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[crypto.randomInt(ROOM_CODE_ALPHABET.length)];
  } while (exists(code));
  return code;
}

function cleanName(name: string | undefined) {
  const cleaned = String(name ?? "")
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .trim()
    .slice(0, 16);
  return cleaned || `Player-${crypto.randomInt(1000, 10000)}`;
}

function normalizeCode(code: string) {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const emptyStats = (): PlayerStats => ({ shots: 0, hits: 0, headshots: 0, damage: 0 });

/** Acks are optional for clients; never crash if one is missing. */
function safeAck(ack: unknown): AckCallback {
  return typeof ack === "function" ? (ack as AckCallback) : () => {};
}

/** Validate a client payload. Returns null if it doesn't match the schema. */
function parsePayload<K extends ClientEventName>(event: K, raw: unknown): ClientPayloads[K] | null {
  const result = ClientPayloadSchemas[event].safeParse(raw ?? {});
  return result.success ? (result.data as ClientPayloads[K]) : null;
}

const INVALID: Ack = { ok: false, reason: "invalid_payload", error: "Invalid request." };

// ---------------------------------------------------------------------------
// Game server
// ---------------------------------------------------------------------------

export function createGameServer(userOptions: Partial<GameServerOptions> = {}) {
  const opts: GameServerOptions = {
    countdownMs: 5000,
    roundBreakMs: 4000,
    reconnectGraceMs: 20000,
    lobbyGraceMs: 60000,
    cooldownToleranceMs: 80,
    maxHealth: 100,
    allowedOrigins: process.env.ALLOWED_ORIGINS,
    https: tlsFromEnv(),
    ...userOptions,
  };
  const originAllowed = buildOriginCheck(opts.allowedOrigins);
  const corsOrigin = (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) =>
    cb(null, originAllowed(origin));

  const app = express();
  app.use(cors({ origin: corsOrigin, methods: ["GET", "POST"] }));

  const httpServer = opts.https ? https.createServer(opts.https, app) : http.createServer(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
    cors: { origin: corsOrigin, methods: ["GET", "POST"] },
    pingInterval: 10000,
    pingTimeout: 8000,
  });

  const rooms = new Map<string, Room>(); // roomCode -> room
  const playerRoom = new Map<string, string>(); // playerId -> roomCode
  const socketOfPlayer = new Map<string, string>(); // playerId -> current socket id

  app.get("/", (_req, res) => {
    res.send("🟢 D3ATHSYNC backend is alive!");
  });
  app.get("/health", (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, players: playerRoom.size, uptime: process.uptime() });
  });

  // ---- room helpers -------------------------------------------------------

  function roomOf(playerId: string) {
    const code = playerRoom.get(playerId);
    return code ? rooms.get(code) : undefined;
  }

  function opponentOf(room: Room, playerId: string) {
    for (const p of room.players.values()) if (p.playerId !== playerId) return p;
    return undefined;
  }

  function socketFor(player: Player | undefined): GameSocket | undefined {
    return player?.socketId ? io.sockets.sockets.get(player.socketId) : undefined;
  }

  function snapshot(room: Room, viewer: Player): RoomView {
    const now = Date.now();
    return {
      code: room.code,
      phase: room.phase,
      isPublic: room.isPublic,
      countdownMsLeft: room.phase === "countdown" && room.countdownEndsAt ? Math.max(0, room.countdownEndsAt - now) : null,
      bestOf: room.bestOf,
      round: room.round,
      lastRoundWinnerId: room.lastRoundWinnerId,
      winnerId: room.winnerId,
      endReason: room.endReason,
      youId: viewer.publicId,
      players: [...room.players.values()].map((p) => ({
        id: p.publicId,
        name: p.name,
        health: p.health,
        ready: p.ready,
        weapon: p.weapon,
        isHost: p.isHost,
        connected: p.connected,
        reconnectMsLeft: p.disconnectDeadline ? Math.max(0, p.disconnectDeadline - now) : null,
        roundWins: p.roundWins,
        stats: p.stats,
      })),
    };
  }

  function broadcast(room: Room) {
    for (const p of room.players.values()) socketFor(p)?.emit("room", snapshot(room, p));
  }

  function notify(room: Room, exceptPlayerId: string, text: string) {
    for (const p of room.players.values()) {
      if (p.playerId !== exceptPlayerId) socketFor(p)?.emit("notice", { text });
    }
  }

  function clearPlayerTimer(p: Player) {
    if (p.timer) clearTimeout(p.timer);
    p.timer = null;
    p.disconnectDeadline = null;
  }

  function clearCountdown(room: Room) {
    if (room.countdownTimer) clearTimeout(room.countdownTimer);
    room.countdownTimer = null;
    room.countdownEndsAt = null;
  }

  function createRoom(isPublic: boolean): Room {
    const room: Room = {
      code: randomCode((c) => rooms.has(c)),
      isPublic,
      createdAt: Date.now(),
      phase: "waiting",
      bestOf: DEFAULT_BEST_OF,
      round: 1,
      lastRoundWinnerId: null,
      matchActive: false,
      players: new Map(),
      countdownTimer: null,
      countdownEndsAt: null,
      winnerId: null,
      endReason: null,
    };
    rooms.set(room.code, room);
    return room;
  }

  function deleteRoom(room: Room) {
    clearCountdown(room);
    for (const p of room.players.values()) {
      clearPlayerTimer(p);
      playerRoom.delete(p.playerId);
    }
    rooms.delete(room.code);
  }

  function addPlayer(room: Room, socket: GameSocket, { name, weapon }: { name?: string; weapon?: WeaponId }) {
    const player: Player = {
      playerId: socket.data.playerId,
      publicId: crypto.randomBytes(6).toString("hex"),
      socketId: socket.id,
      name: cleanName(name),
      weapon: weapon && isWeaponId(weapon) ? weapon : DEFAULT_WEAPON,
      health: opts.maxHealth,
      ready: false,
      isHost: room.players.size === 0,
      connected: true,
      lastShotAt: 0,
      roundWins: 0,
      stats: emptyStats(),
      timer: null,
      disconnectDeadline: null,
    };
    room.players.set(player.playerId, player);
    playerRoom.set(player.playerId, room.code);
    void socket.join(room.code);
    return player;
  }

  /** Back to the waiting room for a fresh match (rematch). */
  function resetForRematch(room: Room) {
    clearCountdown(room);
    room.phase = "waiting";
    room.matchActive = false;
    room.round = 1;
    room.lastRoundWinnerId = null;
    room.winnerId = null;
    room.endReason = null;
    for (const p of room.players.values()) {
      p.health = opts.maxHealth;
      p.ready = false;
      p.lastShotAt = 0;
      p.roundWins = 0;
      p.stats = emptyStats();
    }
  }

  function startCountdown(room: Room, ms: number) {
    room.phase = "countdown";
    room.countdownEndsAt = Date.now() + ms;
    room.countdownTimer = setTimeout(() => startRound(room), ms);
  }

  /** Both players ready in the waiting room: start a fresh match. */
  function maybeStartCountdown(room: Room) {
    if (room.phase !== "waiting" || room.players.size !== 2) return;
    if (![...room.players.values()].every((p) => p.ready && p.connected)) return;
    room.round = 1;
    room.lastRoundWinnerId = null;
    for (const p of room.players.values()) {
      p.roundWins = 0;
      p.stats = emptyStats();
    }
    startCountdown(room, opts.countdownMs);
  }

  /** Only the pre-match countdown can be cancelled (by un-readying or leaving). */
  function cancelCountdown(room: Room) {
    if (room.phase !== "countdown" || room.matchActive) return;
    clearCountdown(room);
    room.phase = "waiting";
  }

  function startRound(room: Room) {
    room.countdownTimer = null;
    room.countdownEndsAt = null;
    if (room.phase !== "countdown") return;
    room.phase = "playing";
    room.matchActive = true;
    for (const p of room.players.values()) {
      p.health = opts.maxHealth;
      p.lastShotAt = 0;
    }
    broadcast(room);
  }

  function endRound(room: Room, winner: Player) {
    winner.roundWins += 1;
    if (winner.roundWins >= roundsToWin(room.bestOf)) {
      endMatch(room, winner.playerId, "eliminated");
      return;
    }
    room.lastRoundWinnerId = winner.publicId;
    room.round += 1;
    startCountdown(room, opts.roundBreakMs);
  }

  function endMatch(room: Room, winnerPlayerId: string, reason: "eliminated" | "forfeit") {
    clearCountdown(room);
    room.phase = "ended";
    room.matchActive = false;
    room.winnerId = room.players.get(winnerPlayerId)?.publicId ?? null;
    room.endReason = reason;
    for (const p of room.players.values()) p.ready = false;
  }

  function removePlayer(room: Room, playerId: string) {
    const player = room.players.get(playerId);
    if (!player) return;
    const opponent = opponentOf(room, playerId);

    if (room.matchActive && opponent) endMatch(room, opponent.playerId, "forfeit");
    cancelCountdown(room);

    clearPlayerTimer(player);
    room.players.delete(playerId);
    playerRoom.delete(playerId);
    void socketFor(player)?.leave(room.code);

    if (room.players.size === 0) {
      deleteRoom(room);
      return;
    }
    for (const p of room.players.values()) p.isHost = true; // the one left hosts
    notify(room, playerId, `${player.name} left the room`);
    broadcast(room);
  }

  // ---- connection handling ----------------------------------------------

  io.use((socket, next) => {
    const auth = socket.handshake.auth as { playerId?: unknown } | undefined;
    const playerId = auth?.playerId;
    if (typeof playerId !== "string" || !PLAYER_ID_PATTERN.test(playerId)) return next(new Error("invalid_player_id"));
    socket.data.playerId = playerId;
    next();
  });

  io.on("connection", (socket) => {
    const playerId = socket.data.playerId;

    // Same player connecting again (reload, network blip, second tab):
    // the newest socket wins and the old one is dropped quietly.
    const previousSocketId = socketOfPlayer.get(playerId);
    socketOfPlayer.set(playerId, socket.id);
    if (previousSocketId && previousSocketId !== socket.id) io.sockets.sockets.get(previousSocketId)?.disconnect(true);

    const existingRoom = roomOf(playerId);
    const existingPlayer = existingRoom?.players.get(playerId);
    if (existingRoom && existingPlayer) {
      const wasDisconnected = !existingPlayer.connected;
      existingPlayer.socketId = socket.id;
      existingPlayer.connected = true;
      clearPlayerTimer(existingPlayer);
      void socket.join(existingRoom.code);
      if (wasDisconnected) notify(existingRoom, playerId, `${existingPlayer.name} reconnected`);
      broadcast(existingRoom);
    } else {
      socket.emit("room", null);
    }

    function current() {
      const room = roomOf(playerId);
      const player = room?.players.get(playerId);
      return room && player ? { room, player } : null;
    }

    function leaveCurrentRoom() {
      const room = roomOf(playerId);
      if (room) removePlayer(room, playerId);
    }

    socket.on("createRoom", (raw, ack) => {
      const reply = safeAck(ack);
      const payload = parsePayload("createRoom", raw);
      if (!payload) return reply(INVALID);
      leaveCurrentRoom();
      const room = createRoom(false);
      addPlayer(room, socket, payload);
      broadcast(room);
      reply({ ok: true, code: room.code });
    });

    socket.on("joinRoom", (raw, ack) => {
      const reply = safeAck(ack);
      const payload = parsePayload("joinRoom", raw);
      if (!payload) return reply(INVALID);
      const code = normalizeCode(payload.code);
      const currentRoom = roomOf(playerId);
      if (currentRoom && currentRoom.code === code) {
        broadcast(currentRoom);
        return reply({ ok: true, code });
      }
      const room = rooms.get(code);
      if (!room) return reply({ ok: false, error: "Room not found. Double-check the code with your friend." });
      if (room.players.size >= 2) return reply({ ok: false, error: "That room is already full." });

      leaveCurrentRoom();
      const player = addPlayer(room, socket, payload);
      notify(room, playerId, `${player.name} joined`);
      broadcast(room);
      reply({ ok: true, code });
    });

    socket.on("quickMatch", (raw, ack) => {
      const reply = safeAck(ack);
      const payload = parsePayload("quickMatch", raw);
      if (!payload) return reply(INVALID);
      leaveCurrentRoom();
      const open = [...rooms.values()]
        .filter((r) => r.isPublic && r.phase === "waiting" && r.players.size === 1 && [...r.players.values()].every((p) => p.connected))
        .sort((a, b) => a.createdAt - b.createdAt)[0];
      const room = open ?? createRoom(true);
      const player = addPlayer(room, socket, payload);
      if (open) notify(room, playerId, `${player.name} joined`);
      broadcast(room);
      reply({ ok: true, code: room.code, created: !open });
    });

    socket.on("leaveRoom", (_raw, ack) => {
      leaveCurrentRoom();
      socket.emit("room", null);
      safeAck(ack)({ ok: true });
    });

    socket.on("setReady", (raw) => {
      const payload = parsePayload("setReady", raw);
      const c = current();
      const pregame = c && (c.room.phase === "waiting" || (c.room.phase === "countdown" && !c.room.matchActive));
      if (!payload || !c || !pregame) return;
      c.player.ready = payload.ready;
      if (!c.player.ready) cancelCountdown(c.room);
      maybeStartCountdown(c.room);
      broadcast(c.room);
    });

    socket.on("setWeapon", (raw) => {
      const payload = parsePayload("setWeapon", raw);
      const c = current();
      if (!payload || !c || c.room.phase === "playing" || c.room.phase === "countdown") return;
      c.player.weapon = payload.weapon;
      broadcast(c.room);
    });

    socket.on("setName", (raw) => {
      const payload = parsePayload("setName", raw);
      const c = current();
      if (!payload || !c) return;
      c.player.name = cleanName(payload.name);
      broadcast(c.room);
    });

    // The client decides *where* it hit (pose detection runs on the device);
    // the server decides *whether* the shot is allowed and how much it hurts.
    socket.on("shoot", (raw, ack) => {
      const reply = safeAck(ack);
      const payload = parsePayload("shoot", raw);
      if (!payload) return reply(INVALID);
      const c = current();
      if (!c || c.room.phase !== "playing") return reply({ ok: false, reason: "not_playing" });
      const { room, player } = c;

      const target = opponentOf(room, playerId);
      if (!target) return reply({ ok: false, reason: "no_opponent" });
      if (!target.connected) return reply({ ok: false, reason: "opponent_offline" });

      const weapon = WEAPONS[player.weapon];
      const now = Date.now();
      if (now - player.lastShotAt < weapon.cooldownMs - opts.cooldownToleranceMs) {
        return reply({ ok: false, reason: "cooldown" });
      }
      player.lastShotAt = now;
      player.stats.shots += 1;

      const { zone } = payload;
      if (!zone) {
        socketFor(target)?.emit("shotFired", { by: player.publicId, weapon: player.weapon });
        return reply({ ok: true, hit: false });
      }

      const damage = computeDamage(player.weapon, zone, payload.far === true);
      target.health = Math.max(0, target.health - damage);
      player.stats.hits += 1;
      player.stats.damage += damage;
      if (zone === "head") player.stats.headshots += 1;

      io.to(room.code).emit("hit", {
        by: player.publicId,
        target: target.publicId,
        weapon: player.weapon,
        zone,
        damage,
        targetHealth: target.health,
      });
      if (target.health <= 0) endRound(room, player);
      broadcast(room);
      reply({ ok: true, hit: true, zone, damage, targetHealth: target.health });
    });

    socket.on("setFormat", (raw) => {
      const payload = parsePayload("setFormat", raw);
      const c = current();
      if (!payload || !c || !c.player.isHost || c.room.phase !== "waiting") return;
      if (c.room.bestOf === payload.bestOf) return;
      c.room.bestOf = payload.bestOf;
      // Make both players confirm the new format.
      for (const p of c.room.players.values()) p.ready = false;
      notify(c.room, playerId, `Match changed to best of ${payload.bestOf}`);
      broadcast(c.room);
    });

    socket.on("latency", (_raw, ack) => safeAck(ack)({ ok: true }));

    socket.on("rematch", () => {
      const c = current();
      if (!c || c.room.phase !== "ended") return;
      resetForRematch(c.room);
      notify(c.room, playerId, `${c.player.name} wants a rematch. Ready up!`);
      broadcast(c.room);
    });

    socket.on("disconnect", () => {
      // A newer socket already took over for this player: nothing to do.
      if (socketOfPlayer.get(playerId) !== socket.id) return;
      socketOfPlayer.delete(playerId);

      const c = current();
      if (!c) return;
      const { room, player } = c;
      player.connected = false;
      player.socketId = null;
      clearPlayerTimer(player);

      const scheduleRemoval = () => {
        player.disconnectDeadline = Date.now() + opts.lobbyGraceMs;
        player.timer = setTimeout(() => removePlayer(room, playerId), opts.lobbyGraceMs);
      };

      if (room.matchActive) {
        player.disconnectDeadline = Date.now() + opts.reconnectGraceMs;
        player.timer = setTimeout(() => {
          player.timer = null;
          const opponent = opponentOf(room, playerId);
          if (opponent && room.matchActive) endMatch(room, opponent.playerId, "forfeit");
          scheduleRemoval();
          broadcast(room);
        }, opts.reconnectGraceMs);
        notify(room, playerId, `${player.name} lost connection. Waiting for them to come back…`);
      } else {
        if (room.phase === "countdown") cancelCountdown(room);
        player.ready = false;
        scheduleRemoval();
      }
      broadcast(room);
    });
  });

  function close() {
    for (const room of [...rooms.values()]) deleteRoom(room);
    // io.close() also closes the underlying HTTP server.
    return new Promise<void>((resolve) => io.close(() => resolve()));
  }

  return { app, io, httpServer, rooms, close };
}

export type GameServer = ReturnType<typeof createGameServer>;
