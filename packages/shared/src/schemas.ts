import { z } from "zod";
import { WEAPON_IDS, ZONES } from "./weapons.js";

// Runtime validation for every client → server message. The server parses
// each payload with these before touching game state; the inferred types
// are what the client is allowed to send.

export const WeaponIdSchema = z.enum(WEAPON_IDS);
export const ZoneSchema = z.enum(ZONES);

/** Raw display name; the server trims, filters and shortens it further. */
const NameSchema = z.string().max(64);

export const ClientPayloadSchemas = {
  createRoom: z.object({ name: NameSchema.optional(), weapon: WeaponIdSchema.optional() }),
  joinRoom: z.object({ code: z.string().max(16), name: NameSchema.optional(), weapon: WeaponIdSchema.optional() }),
  quickMatch: z.object({ name: NameSchema.optional(), weapon: WeaponIdSchema.optional() }),
  leaveRoom: z.object({}),
  setReady: z.object({ ready: z.boolean() }),
  setWeapon: z.object({ weapon: WeaponIdSchema }),
  setName: z.object({ name: NameSchema }),
  shoot: z.object({ zone: ZoneSchema.nullable(), far: z.boolean().optional() }),
  rematch: z.object({}),
  setFormat: z.object({ bestOf: z.union([z.literal(1), z.literal(3)]) }),
  latency: z.object({}),
} as const;

export type ClientEventName = keyof typeof ClientPayloadSchemas;
export type ClientPayloads = { [K in ClientEventName]: z.infer<(typeof ClientPayloadSchemas)[K]> };
