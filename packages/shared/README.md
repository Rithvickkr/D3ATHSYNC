# @d3athsync/shared

Code used by both the web app and the game server, so the two can't drift apart.

| File | What it holds |
|---|---|
| `src/weapons.ts` | Weapon balance (damage, reload, aim circle size) and hit zones |
| `src/protocol.ts` | Room/player/event types and the typed Socket.IO event maps |
| `src/schemas.ts` | zod schemas for every client → server message (import from `@d3athsync/shared/schemas`) |
| `src/hitDetection.ts` | Hit zones from body keypoints, and the aim-circle hit test |

The main entry has no runtime dependencies so it stays small in the browser bundle. zod is only pulled in through
the `/schemas` entry, which the server uses.

```bash
npm run build -w @d3athsync/shared   # compile to dist/ (the apps import the compiled output)
npm run dev -w @d3athsync/shared     # rebuild on save
npm test -w @d3athsync/shared        # hit-detection unit tests
```
