import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, test } from "node:test";
import { WEAPONS, type Ack, type RoomView } from "@d3athsync/shared";
import { io as connect, type Socket } from "socket.io-client";
import { createGameServer, type GameServer } from "../src/server.js";

// Untyped client sockets on purpose: tests also send malformed payloads.
type TestClient = Socket & { latest: RoomView | null | undefined; playerId: string };

let game: GameServer;
let url: string;
const clients: TestClient[] = [];

async function listen(options: Parameters<typeof createGameServer>[0]) {
  game = createGameServer(options);
  await new Promise<void>((resolve) => game.httpServer.listen(0, resolve));
  url = `http://localhost:${(game.httpServer.address() as AddressInfo).port}`;
}

beforeEach(() =>
  listen({ countdownMs: 50, roundBreakMs: 50, reconnectGraceMs: 150, lobbyGraceMs: 150, cooldownToleranceMs: 0 })
);

afterEach(async () => {
  while (clients.length) clients.pop()!.disconnect();
  await game.close();
});

const newPlayerId = () => crypto.randomUUID();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function client(playerId: string = newPlayerId()): Promise<TestClient> {
  const socket = connect(url, { auth: { playerId }, transports: ["websocket"], reconnection: false }) as TestClient;
  clients.push(socket);
  socket.latest = undefined;
  socket.playerId = playerId;
  socket.on("room", (r: RoomView | null) => (socket.latest = r));
  await new Promise((resolve, reject) => {
    socket.once("connect", () => resolve(undefined));
    socket.once("connect_error", reject);
  });
  return socket;
}

/** The receiving player's own entry in a room snapshot. */
const self = (r: RoomView) => r.players.find((p) => p.id === r.youId)!;
/** Latest snapshot, asserting the client is in a room. */
const stateOf = (socket: TestClient) => {
  assert.ok(socket.latest, "client is not in a room");
  return socket.latest;
};

const call = (socket: TestClient, event: string, payload?: unknown) =>
  new Promise<Ack>((resolve) => socket.emit(event, payload, resolve));

async function until(socket: TestClient, predicate: (r: RoomView) => boolean, timeoutMs = 1000): Promise<RoomView> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (socket.latest && predicate(socket.latest)) return socket.latest;
    await wait(5);
  }
  throw new Error(`timed out; last state: ${JSON.stringify(socket.latest)}`);
}

async function startedMatch(weaponA = "pistol", weaponB = "pistol", bestOf: 1 | 3 = 1) {
  const a = await client();
  const b = await client();
  const { code } = await call(a, "createRoom", { name: "Alice", weapon: weaponA });
  const joined = await call(b, "joinRoom", { code: code!.toLowerCase(), name: "Bob", weapon: weaponB });
  assert.equal(joined.ok, true);
  a.emit("setFormat", { bestOf });
  await until(a, (r) => r.bestOf === bestOf);
  a.emit("setReady", { ready: true });
  b.emit("setReady", { ready: true });
  await until(a, (r) => r.phase === "playing");
  await until(b, (r) => r.phase === "playing");
  return { a, b, code: code! };
}

/** Pistol headshots until the opponent's health hits 0 (5 × 20). */
async function knockOut(shooter: TestClient) {
  for (let i = 0; i < 5; i++) {
    await call(shooter, "shoot", { zone: "head" });
    await wait(WEAPONS.pistol.cooldownMs);
  }
}

test("rejects connections without a valid player id", async () => {
  const socket = connect(url, { auth: { playerId: "x" }, transports: ["websocket"], reconnection: false }) as TestClient;
  clients.push(socket);
  const err = await new Promise<Error>((resolve) => socket.once("connect_error", resolve));
  assert.equal(err.message, "invalid_player_id");
});

test("create, join, ready → countdown → playing", async () => {
  const { a, b } = await startedMatch();
  const state = stateOf(a);
  assert.equal(state.players.length, 2);
  assert.ok(state.players.every((p) => p.health === 100));
  assert.notEqual(state.youId, stateOf(b).youId);
  // The reconnect credential must never be broadcast.
  assert.ok(!JSON.stringify(state).includes(b.playerId));
});

test("room codes avoid look-alike characters", async () => {
  const a = await client();
  const { code } = await call(a, "createRoom", {});
  assert.match(code ?? "", /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/);
});

test("join errors: missing room and full room", async () => {
  const a = await client();
  const b = await client();
  const c = await client();
  assert.equal((await call(a, "joinRoom", { code: "ZZZZZ" })).ok, false);
  const { code } = await call(a, "createRoom", {});
  assert.equal((await call(b, "joinRoom", { code })).ok, true);
  const full = await call(c, "joinRoom", { code });
  assert.equal(full.ok, false);
  assert.match(full.error ?? "", /full/);
});

test("server computes damage from weapon + zone and ignores client damage", async () => {
  const { a, b } = await startedMatch("sniper", "pistol");
  const res = await call(a, "shoot", { zone: "head", damage: 9999 });
  assert.deepEqual(
    { hit: res.hit, damage: res.damage, targetHealth: res.targetHealth },
    { hit: true, damage: WEAPONS.sniper.damage.head, targetHealth: 100 - WEAPONS.sniper.damage.head }
  );
  const bState = await until(b, (r) => self(r).health < 100);
  assert.equal(self(bState).health, 40);
});

test("cooldown is enforced server-side", async () => {
  const { a } = await startedMatch("sniper");
  assert.equal((await call(a, "shoot", { zone: "body" })).ok, true);
  const second = await call(a, "shoot", { zone: "body" });
  assert.deepEqual(second, { ok: false, reason: "cooldown" });
});

test("shotgun far-range multiplier and miss handling", async () => {
  const { a, b } = await startedMatch("shotgun");
  const missSeen = new Promise((resolve) => b.once("shotFired", resolve));
  assert.deepEqual(await call(a, "shoot", { zone: null }), { ok: true, hit: false });
  await missSeen;
  await wait(WEAPONS.shotgun.cooldownMs);
  const far = await call(a, "shoot", { zone: "body", far: true });
  assert.equal(far.damage, Math.round(WEAPONS.shotgun.damage.body * WEAPONS.shotgun.farMultiplier));
});

test("shots are rejected outside a match", async () => {
  const a = await client();
  await call(a, "createRoom", {});
  assert.deepEqual(await call(a, "shoot", { zone: "head" }), { ok: false, reason: "not_playing" });
});

test("eliminating the opponent ends the match; rematch resets", async () => {
  const { a, b } = await startedMatch("pistol");
  await knockOut(a);
  const ended = await until(a, (r) => r.phase === "ended");
  assert.equal(ended.winnerId, ended.youId);
  assert.equal(ended.endReason, "eliminated");
  const stats = self(ended).stats;
  assert.deepEqual(stats, { shots: 5, hits: 5, headshots: 5, damage: 100 });

  b.emit("rematch");
  const reset = await until(a, (r) => r.phase === "waiting");
  assert.ok(reset.players.every((p) => p.health === 100 && !p.ready && p.roundWins === 0));
});

test("a stranger connecting cannot take over a disconnected player's seat", async () => {
  const { a, b, code } = await startedMatch();
  b.disconnect();
  await until(a, (r) => r.players.some((p) => !p.connected));
  const stranger = await client();
  await wait(20);
  assert.equal(stranger.latest, null); // not placed in any room
  assert.equal((await call(stranger, "joinRoom", { code })).ok, false);
});

test("reconnecting with the same player id restores the seat mid-match", async () => {
  const { a, b } = await startedMatch();
  await call(a, "shoot", { zone: "body" });
  b.disconnect();
  await until(a, (r) => r.players.some((p) => !p.connected));
  const b2 = await client(b.playerId);
  const state = await until(b2, (r) => r.phase === "playing");
  assert.equal(self(state).health, 100 - WEAPONS.pistol.damage.body);
  await until(a, (r) => r.players.every((p) => p.connected));
});

test("dropping out mid-match for too long forfeits", async () => {
  const { a, b } = await startedMatch();
  b.disconnect();
  const ended = await until(a, (r) => r.phase === "ended", 2000);
  assert.equal(ended.winnerId, ended.youId);
  assert.equal(ended.endReason, "forfeit");
});

test("leaving mid-match forfeits and the other player becomes host", async () => {
  const { a, b } = await startedMatch();
  await call(a, "leaveRoom");
  const state = await until(b, (r) => r.players.length === 1);
  assert.equal(state.phase, "ended");
  assert.equal(state.winnerId, state.youId);
  assert.equal(state.players[0].isHost, true);
});

test("quick match pairs two players into the same public room", async () => {
  const a = await client();
  const b = await client();
  const first = await call(a, "quickMatch", { name: "A" });
  const second = await call(b, "quickMatch", { name: "B" });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(first.code, second.code);
  const state = await until(a, (r) => r.players.length === 2);
  assert.equal(state.isPublic, true);
});

test("unready during countdown cancels it", async () => {
  await game.close();
  await listen({ countdownMs: 300 });
  const a = await client();
  const b = await client();
  const { code } = await call(a, "createRoom", {});
  await call(b, "joinRoom", { code });
  a.emit("setReady", { ready: true });
  b.emit("setReady", { ready: true });
  await until(a, (r) => r.phase === "countdown");
  b.emit("setReady", { ready: false });
  await until(a, (r) => r.phase === "waiting");
  await wait(350);
  assert.equal(stateOf(a).phase, "waiting");
});

test("malformed payloads are rejected without touching game state", async () => {
  const { a } = await startedMatch();
  const before = JSON.stringify(a.latest);
  assert.deepEqual(await call(a, "shoot", { zone: "kneecap" }), { ok: false, reason: "invalid_payload", error: "Invalid request." });
  assert.deepEqual(await call(a, "shoot", "boom"), { ok: false, reason: "invalid_payload", error: "Invalid request." });
  assert.equal((await call(a, "createRoom", { weapon: "bazooka" })).reason, "invalid_payload");
  assert.equal((await call(a, "joinRoom", { code: 12345 })).reason, "invalid_payload");
  a.emit("setReady", { ready: "yes" });
  a.emit("setWeapon", { weapon: "laser" });
  await wait(30);
  assert.equal(JSON.stringify(stateOf(a)), before);
});

test("best of 3: rounds reset health, keep stats, and the match ends at 2 round wins", async () => {
  // Long enough break to observe the between-rounds countdown.
  await game.close();
  await listen({ countdownMs: 50, roundBreakMs: 800, cooldownToleranceMs: 0 });
  const { a, b } = await startedMatch("pistol", "pistol", 3);
  assert.equal(stateOf(a).round, 1);

  await knockOut(a);
  // Between rounds: countdown, round 2 announced, Alice credited.
  const brk = await until(b, (r) => r.round === 2);
  assert.equal(brk.phase, "countdown");
  assert.equal(brk.lastRoundWinnerId, stateOf(a).youId);
  assert.equal(brk.players.find((p) => p.id === stateOf(a).youId)!.roundWins, 1);
  // Shooting during the break is rejected; un-readying can't cancel it.
  assert.deepEqual(await call(a, "shoot", { zone: "head" }), { ok: false, reason: "not_playing" });
  b.emit("setReady", { ready: false });

  const r2 = await until(a, (r) => r.phase === "playing" && r.round === 2);
  assert.ok(r2.players.every((p) => p.health === 100), "health resets each round");

  await knockOut(a);
  const ended = await until(a, (r) => r.phase === "ended");
  assert.equal(ended.winnerId, ended.youId);
  assert.equal(self(ended).roundWins, 2);
  assert.equal(self(ended).stats.shots, 10, "stats accumulate across rounds");
});

test("only the host can change the format, and changing it un-readies both", async () => {
  const a = await client();
  const b = await client();
  const { code } = await call(a, "createRoom", {});
  await call(b, "joinRoom", { code });
  assert.equal(stateOf(a).bestOf, 3);

  b.emit("setFormat", { bestOf: 1 }); // guest: ignored
  await wait(30);
  assert.equal(stateOf(a).bestOf, 3);

  a.emit("setReady", { ready: true });
  await until(b, (r) => r.players.some((p) => p.ready));
  a.emit("setFormat", { bestOf: 1 });
  const changed = await until(b, (r) => r.bestOf === 1);
  assert.ok(changed.players.every((p) => !p.ready));
  b.emit("setFormat", { bestOf: 2 }); // invalid value
  await wait(30);
  assert.equal(stateOf(a).bestOf, 1);
});

test("dropping out between rounds still forfeits", async () => {
  const { a, b } = await startedMatch("pistol", "pistol", 3);
  await knockOut(a);
  await until(a, (r) => r.round === 2);
  b.disconnect();
  const ended = await until(a, (r) => r.phase === "ended", 2000);
  assert.equal(ended.endReason, "forfeit");
  assert.equal(ended.winnerId, ended.youId);
});

test("latency check is acknowledged", async () => {
  const a = await client();
  assert.deepEqual(await call(a, "latency", {}), { ok: true });
});
