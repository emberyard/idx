# Deploy the IDX relay

This is preparation. Nothing in this repository deploys itself. A person with a Cloudflare account runs the command below, later.

The Worker name carries the project name: `idx-relay` (production) and `idx-relay-staging` (staging). There are no secrets in `wrangler.jsonc`.

## Docs this file follows

Fetched 2026-11-13.

| Topic | URL | What it fixed |
|---|---|---|
| Config format | https://developers.cloudflare.com/workers/wrangler/configuration/ | `wrangler.jsonc` is the recommended format (since Wrangler 3.91). `name`, `main`, and `compatibility_date` are required. `compatibility_date` is set to `2026-11-13`. |
| Environments | https://developers.cloudflare.com/durable-objects/reference/environments/ | Durable Object bindings are not inherited. `staging` and `production` each declare `MAC_ROOM` and the `v1` SQLite migration. |
| Migrations | https://developers.cloudflare.com/workers/wrangler/configuration/ | `migrations` with `new_sqlite_classes` is the legacy form the existing Worker already uses. `exports` is the newer form and must not be combined with `migrations`. |
| Observability | https://developers.cloudflare.com/workers/wrangler/configuration/ | `observability.enabled` persists logs. `observability.issues.enabled` needs Wrangler 4.134 or later (this package uses 4.160). |
| Limits | https://developers.cloudflare.com/workers/wrangler/configuration/ | The `limits` key is enforced only on the Standard (paid) usage model, so it is omitted. Free stays on the platform CPU default. |
| Local Durable Objects | https://developers.cloudflare.com/workers/local-development/ | `wrangler dev` runs the Worker in Miniflare on this machine. Durable Objects run locally. |
| Miniflare | https://developers.cloudflare.com/workers/testing/miniflare/ | Fully local. No Cloudflare account. |
| Workers pricing | https://developers.cloudflare.com/workers/platform/pricing/ | Free plan and the $5 Paid minimum. Page updated 2026-10-02. |
| Durable Objects pricing | https://developers.cloudflare.com/durable-objects/platform/pricing/ | Free daily caps. Page updated 2026-10-18. |
| Durable Objects limits | https://developers.cloudflare.com/durable-objects/platform/limits/ | SQLite size, WebSocket message size, CPU. Page updated 2026-11-07. |
| WebSocket hibernation | https://developers.cloudflare.com/durable-objects/best-practices/websockets/ | Idle hibernating sockets are not billed for duration. |

## What you run

From the repository root, on a clean tree:

```sh
# Staging, from any clean commit. Prints the plan, runs tests, dry-runs. Does not upload.
node services/relay/scripts/deploy.mjs --staging

# Staging, upload.
node services/relay/scripts/deploy.mjs --staging --yes

# Production. Refuses unless HEAD is an exact git tag, the tree is clean, and you pass --yes.
node services/relay/scripts/deploy.mjs --yes
```

The same entry point is `pnpm --dir services/relay deploy -- --staging`.

Before any upload the script:

1. Refuses if `git status --porcelain` is not empty.
2. Refuses a production deploy unless `git describe --exact-match --tags HEAD` succeeds. `--staging` is the only way to deploy an untagged commit, and it targets `idx-relay-staging`.
3. Runs `pnpm test` in `services/relay` (relay unit tests, then the guard tests).
4. Runs `wrangler deploy --dry-run --env <staging|production>`.
5. Prints the plan. Without `--yes` it stops here.
6. Runs `wrangler deploy --env <staging|production>`.
7. Smoke-checks the printed `*.workers.dev` origin: `GET /health` must return `{ "ok": true, "service": "idx-relay" }`, and a WebSocket to `/v1/dev/<macId>` with no bearer must be refused.

Log in once, yourself, before the first real deploy:

```sh
pnpm --dir services/relay exec wrangler login
```

Do not put the API token in the repo. Wrangler reads it from your own login or from `CLOUDFLARE_API_TOKEN` in the environment.

The first production deploy creates the SQLite-backed Durable Object class `MacRoom` (migration tag `v1`). Deploy that tag once. Do not edit the `v1` migration in place after it has been applied. A later class change needs a new migration tag.

## Local check, no account

Miniflare runs Durable Objects on this machine. No login.

```sh
pnpm --dir services/relay exec wrangler dev --port 8799 --ip 127.0.0.1 --local
```

In another shell:

```sh
node services/relay/scripts/local-e2e.mjs
```

That script starts its own `wrangler dev` on port 8799, so stop any server you already started on that port. It checks `/health`, refuses a device socket with no bearer, then has a Mac fake and a phone fake pair and exchange one opaque frame. It sets `CLOUDFLARE_CF_FETCH_ENABLED=0` so Miniflare does not call Cloudflare for `Request.cf` data.

The relay unit tests (`pnpm --dir services/relay test`) use the same Miniflare runtime through `@cloudflare/vitest-plugin` and do not need an account either.

## What it costs

Prices below are from the Workers pricing page (updated 2026-10-02) and the Durable Objects pricing page (updated 2026-10-18), as fetched on 2026-11-13. Free-plan limits reset at 00:00 UTC. Going past a free-tier limit fails that operation. It does not silently switch you to Paid.

| Meter | Workers Free | Workers Paid |
|---|---|---|
| Account minimum | $0 | $5 USD / month |
| Worker requests | 100,000 / day | 10 million included / month, then $0.30 / million |
| Worker CPU | 10 ms / invocation | Higher, on the Standard model |
| Durable Object requests | 100,000 / day | 1 million / month, then $0.15 / million |
| Durable Object duration | 13,000 GB-s / day | 400,000 GB-s / month, then $12.50 / million GB-s |
| SQLite rows read | 5 million / day | 25 billion / month included, then $0.001 / million |
| SQLite rows written | 100,000 / day | 50 million / month included, then $1.00 / million |
| SQLite stored | 5 GB total on Free | 5 GB-month included, then $0.20 / GB-month |
| Per-object SQLite | 1 GB on Free, 10 GB on Paid | same |

Incoming WebSocket messages count as Durable Object requests at a 20:1 ratio (twenty messages count as one request). Opening a socket counts as one request. Outgoing WebSocket messages are not charged. Protocol pings are not charged. A hibernating socket does not accrue duration. The Workers pricing page does not list a separate egress fee.

One person, one Mac and one phone, both connected and mostly idle:

- Two WebSockets. While they are quiet the Durable Object hibernates, so duration stays near zero apart from the moments a frame is handled.
- A 30-second application heartbeat on both sockets is about 5,760 incoming messages a day. At 20:1 that is under 300 billable requests, plus the two connection requests. That is far under 100,000 requests a day.
- Stored state is the Mac public key, up to 10 token hashes, a last-seen timestamp, and a short IP list (capped at 1,000 rows, dropped after 7 days). That is kilobytes, against a 5 GB Free cap, and a handful of writes a day against 100,000.
- Expected bill on Workers Free: $0. Move to Paid ($5 / month minimum) only if a limit above is too small or you want the Standard usage model.

## Roll back

List versions, then roll back that environment. This does not delete Durable Object storage.

```sh
pnpm --dir services/relay exec wrangler deployments list --env production
pnpm --dir services/relay exec wrangler rollback --env production
```

Use `--env staging` for the staging Worker. `wrangler rollback` with no version id returns to the previous deployment. Confirm the version id in the list before you run it if more than one deploy happened.

Rolling back code does not rotate keys and does not disconnect a hibernating socket until that object next wakes. Durable Objects may keep the previous code for up to 300 seconds while they wait to hibernate (default deferred code update).

## Rotate

The Worker has no secrets and no API keys in config. There is nothing to rotate in Cloudflare for the relay itself.

- A relay token is rotated by the Mac (the product rule is every 30 days, and immediately when you remove a device). The relay stores only the SHA-256.
- "Sign out everywhere" on the Mac rotates the Mac's keys, which changes `macId`. Devices must pair again. The old room stops being addressed.
- To stop using a Worker, delete it in the Cloudflare dashboard (Workers → `idx-relay` → Manage → Delete) or `wrangler delete --env production`. Deleting the script does not by itself wipe Durable Object storage until the class is deleted. Do that only when you mean to discard every room.

## What the relay can see

- The Mac id in the path (`/v1/mac/<macId>`, `/v1/dev/<macId>`).
- The client IP (`CF-Connecting-IP`), kept for 7 days for the per-IP connect limit, then deleted.
- A device id, and the SHA-256 of a relay token. The token itself is not stored.
- The Mac's Ed25519 public key, pinned on first use.
- When the Mac last authenticated, and when it went offline or said it was going to sleep.
- Frame sizes, counts, and close codes.
- With observability on, Cloudflare stores the Worker's log lines. Those lines are the events in `src/log.ts` (event, status, reason, role, op, socket count). They do not include bodies, tokens, token hashes, or signatures.

## What the relay cannot see

- Message bodies. They are an opaque string copied from one socket to another. They are not decoded, stored, or logged.
- Noise keys, chat text, commands, or approval decisions.
- The relay token, after the request that presented it.

A device socket with no bearer is refused (401). A bad Mac signature is refused (401). A device may address a frame only to `mac`.
