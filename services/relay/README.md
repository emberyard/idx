# @idx/relay

The **Use anywhere** relay. A Cloudflare Worker holds one Durable Object per Mac (`MacRoom`) and speaks the WebSocket Hibernation API. The Mac and a phone both dial out. The relay forwards opaque frames. It does not read them.

This package is not deployed from CI. Nothing here talks to a Cloudflare account.

## What it can see

- The Mac id in the path (`/v1/mac/<macId>`, `/v1/dev/<macId>`).
- The client's IP (`CF-Connecting-IP`), kept for 7 days so the per-IP connect limit can be enforced, then deleted.
- A device id, and the SHA-256 of a relay token. The token itself is not stored.
- The Mac's Ed25519 public key, pinned on first use.
- When the Mac last authenticated, and when it went offline or said it was going to sleep.
- Frame sizes, counts and close codes.

## What it cannot see

- Message bodies. They are an opaque string copied from one socket to another. They are not decoded, stored or logged.
- Noise keys, chat text, commands, or approval decisions.
- The relay token, after the request that presented it. Logs do not contain tokens, token hashes, signatures or bodies.

A forged Mac signature is refused (401). An unknown relay token is refused (401). A device may address a frame only to `mac`. Anything else is dropped. Limits live in `src/limits.ts`.

Signed bytes are in `src/control-format.ts`. That file must match `packages/link` after that package's review. This relay does not import `packages/link`.

## Tests

From the repo root, with no Cloudflare login and no network call to Cloudflare:

```sh
pnpm --dir services/relay test
pnpm --dir services/relay typecheck
```

The tests run inside the local Workers runtime (`workerd` via `@cloudflare/vitest-plugin` and Miniflare). Two fake clients, a Mac and a phone, connect, authenticate, exchange frames, survive a hibernation eviction, reconnect, and hit each refusal and each limit.

## Deploy later

Do not run a real deploy until the owner has decided to put the relay on their own Cloudflare account. The steps, the cost, rollback, and rotation are in `DEPLOY.md`.

```sh
node services/relay/scripts/deploy.mjs --staging
node services/relay/scripts/deploy.mjs --yes
```

The script refuses a dirty tree. Production also requires a tagged commit and `--yes`. It runs the unit tests and `wrangler deploy --dry-run` before any upload. The Worker names are `idx-relay` and `idx-relay-staging`. The first deploy creates the SQLite-backed Durable Object class `MacRoom` (migration `v1`).
