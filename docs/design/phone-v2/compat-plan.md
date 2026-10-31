# IDX-746 · Phone ↔ Mac version compatibility plan

Read from `origin/main` @ `7c441c6a` (v0.1.59), 31 Oct 2026. Design only. Nothing is built yet.

## 1. What the code does today

| Area | Today | Risk when versions differ | Source |
|---|---|---|---|
| Protocol version | `PROTOCOL_VERSION = 1`. It has never been bumped. | No signal for breaking changes. | `packages/protocol/src/config.ts:70` |
| `host.version` | Exists and returns `{version, protocol}`. The phone may call it. | The phone app never calls it. | `schemas/methods.ts:199`, `apps/host/src/router.ts:173` |
| Phone app version | `app.json` says `0.1.56` while the Mac is at 0.1.59. It is not sent on pair or connect. | The Mac cannot tell which phone build it is talking to. | `apps/mobile/app.json` |
| Pairing | `POST /api/pair {code, name, client:'native'}` | v0.1.57 (from before the native app) checks the browser Origin before it reads the body, so it answers `403 {error:'failed'}`. | `git show v0.1.57:apps/host/src/phone/gateway.ts:187` |
| Pair error mapping | phone-core maps `403 + 'failed'` to `outdated` ("Update IDX on your Mac"). | Rahul still saw "wrong code". See unknown U1. | `packages/phone-core/src/pairing.ts:69` |
| Method gate | The gateway allows only `PHONE_REMOTE.methods`. Anything else gets `Forbidden "This is not available from a phone."` | A new phone calling a method an old Mac lacks gets an error that looks like a policy refusal. | `apps/host/src/phone/guard.ts:84` |
| Result validation | The phone validates each result against its own zod schema with `safeParse`. On failure the call rejects with "Invalid result". | **Biggest risk.** The Mac adds one enum value (a new `SessionStatus`, CLI kind or mode) and an old phone's whole `session.list` fails, so Inbox is empty. | `rpc/client.ts:85-87`. Entities have 71 `z.enum` uses. |
| Event validation | An event that fails the phone's schema is dropped silently. | An old phone misses new `session.event` types and nobody sees it. | `rpc/client.ts:67-68` |
| Params | Six `context.*` / `outside.*` params are `.strict()`. The phone uses none of them today. | A new optional param sent to an old Mac on a strict method gets `InvalidParams`. | `schemas/methods.ts:492-508` |
| Home load | `loadHome` loads everything with `Promise.all`. Only `snooze.list` and `safety.get` have a catch. | One failing call blanks the whole Inbox. | `apps/mobile/src/net.ts` |
| Fallback client | The Mac also serves the web phone app at the same origin, and it always matches the Mac's version. | This is free graceful degradation that we don't offer today. | `gateway.ts serveStatic` |
| CI | Nothing tests across versions. | Breakage shows up first on Rahul's phone. | `.github/workflows/ci.yml` |

## 2. Handshake (both ways, at pair and at every connect)

| Step | Phone sends | Mac answers | An old peer does |
|---|---|---|---|
| 0. Probe (before pairing) | `GET /api/info`, with no auth | `{app:'idx', version, protocol:{current,min}, pairing:{native:true}, phone:{min}}` | A Mac before the hello release answers `401` with the pairing HTML. The phone marks it "legacy" and pairs the old way. If that pairing then returns `403 failed` (any IDX before 0.1.58, which had no native pairing), it shows "Update IDX on your Mac". |
| 1. Pair | Adds `appVersion`, `protocol` and `features[]` to the POST body | Adds `hostVersion`, `protocol` and `features[]` to the reply | An old Mac ignores the extra body fields (it reads only code, name and client). |
| 2. Connect | `host.hello {client:'native'\|'web', appVersion, build, protocol:{current,min}, features[]}` as the first call | `{hostVersion, protocol:{current,min}, features[], methods[], events[], deprecated[], phoneMin, phoneLatest}` | An old Mac returns `Forbidden`. The phone falls back to `host.version`, then to the frozen `LEGACY_FEATURES[hostVersion]` table in phone-core. |
| 3. Decide | `compatible = max(minA,minB) ≤ min(curA,curB)` | Same rule. The Mac stores the phone's version per device for Settings. | — |
| 4. Live | The UI reads `has(feature)`. A missing feature is hidden or greyed with "Needs IDX x.y on your Mac". | Never sends an event the phone did not list. It sends a downgraded shape or nothing. | — |

### Feature names (start set)

| Feature | Methods/events | Since |
|---|---|---|
| `chat.core` | ping, list, messages, send, interrupt, answerPermission, create | 0.1.4x (legacy table) |
| `alerts.webpush` | phone.alerts.* | IDX-624 S2 |
| `bypass.phone` | setMode, safety.get, confirmBypass | IDX-679 |
| `snooze.wake` | snooze.list/wake, snooze.changed | IDX-698 |
| `results.v1` | session.result/results/diff | IDX-674 P0 |
| `pair.native` | bearer token pairing | 0.1.58 |
| `hello.v1` | host.hello, /api/info | new |
| `search.v1`, `usage.v1`, `worktrees.v1`, `alerts.apns`, `multiagent.v1` | v2 screens | new |

### Ranges

| Rule | Value |
|---|---|
| `protocol.current` | An integer. Bump it only for a break that cannot be made additive (rare, maybe once a year). |
| `protocol.min` | The oldest peer protocol this build still speaks. Keep it at least 2 majors back. |
| Support window | Each side works with the **previous 10 releases** of the other side, or the last 30 days, whichever covers more. Releases are about 2 a day, so a count-only window would expire too fast. |
| `phoneMin` (from the Mac) | Raised only when a phone build is unsafe (security). Never raised to force new features. |

## 3. Wire rules (additive only)

| # | Rule | Enforced by |
|---|---|---|
| R1 | Add methods, events, fields and enum values. Never rename or remove any of them inside the window. | Schema-diff check (T6) |
| R2 | New fields are `.optional()` on both sides. No new `.strict()` on any phone-allowed method. | Schema-diff check |
| R3 | **Open enums on the phone.** The phone decodes enums as `known \| 'other'` and renders "other" in a neutral way. A list is parsed **per item**: a bad item is dropped and counted, and the list is kept. | `phoneSchema()` wrapper in phone-core (T3) |
| R4 | Unknown event `type`: skipped, counted and reported once in Settings ▸ About. | phone-core |
| R5 | Rename = add the new name, keep the old one, list the old one in `deprecated[]` with `removeAfter` (a release). Remove it only after the window and a green contract test. | `DEPRECATIONS` table in protocol |
| R6 | Change a meaning (units, semantics) = new field name. Never reuse a name. | Review checklist |
| R7 | The Mac never sends a phone something it did not advertise (`features[]` gate in the gateway). | Gateway |
| R8 | New error code `NotSupported -32030 {feature, since}`, kept distinct from `Forbidden` (policy). | rpc/wire |
| R9 | Home loads with `Promise.allSettled`. Each section shows its own error. | mobile |

## 4. Update-needed screens (exact copy)

| Where | When | Title | Body | Buttons |
|---|---|---|---|---|
| Phone, pairing | The probe returns 401 HTML, or the pair POST returns `403 failed` | Update IDX on your Mac | This app needs IDX 0.1.58 or later on your Mac. Your Mac has an older IDX. On the Mac, choose IDX ▸ Check for Updates, then scan the code again. | Try again · Use in Safari |
| Phone, connected | The Mac's protocol is below the phone's min | Your Mac needs an update | IDX {hostVersion} on your Mac is too old for this app. Update IDX on the Mac. Your chats are safe. | Try again · Use in Safari |
| Phone, connected | The phone is below the Mac's `phoneMin` or protocol min | Update this app | Your Mac runs IDX {hostVersion}, which needs a newer IDX Remote. Update it in TestFlight. | Open TestFlight · Use in Safari |
| Phone, inline | A single feature is missing | — | Needs IDX {since} on your Mac. | (row greyed, no tap) |
| Phone, Settings ▸ Macs | Always | — | "Mac IDX 0.1.59 · protocol 2 · up to date" or "update available" | Check again |
| Mac, Settings ▸ Phone row | The phone is older than the window | iPhone needs an update | This phone's app (0.1.56) is older than this Mac supports. Some actions are hidden on it. Update IDX Remote in TestFlight. | Show TestFlight link |
| Mac, Settings ▸ Phone row | The phone is newer than the Mac | Update IDX on this Mac | This phone expects a newer IDX. Some of its screens are hidden until you update. | Check for Updates |
| Mac, pairing card | A pair attempt came from an app below `phoneMin` | Phone app too old | The phone tried to pair with an old app. Update IDX Remote in TestFlight, then scan again. | — |

"Use in Safari" opens `<origin>/` in Safari. The web phone app always matches the Mac, so this always works.

## 5. The older-Mac pairing failure (v0.1.57, 403, shown as "wrong code")

| Fix | What | Where |
|---|---|---|
| F1 | Probe `/api/info` first. Once the hello release is the floor, a 401 HTML page means the Mac is too old, and the phone shows the first row of §4 before sending the code, so no wrong-try count is used. Until then, a 401 means "legacy", and F2 catches the case. | phone-core `probeHost()` |
| F2 | Keep the `403 + failed → outdated` mapping and add `403 + non-JSON body → outdated` (today that falls to `wrong`). | `pairOutcome` |
| F3 | Never show "Wrong code" unless the Mac's body literally says `wrong`. | `pairOutcome` + test |
| F4 | The QR adds `?v=<hostVersion>&p=<protocol>` **before** the `#`. Old phones still parse it (they check only the pathname and the fragment). New phones learn the version before any request. | Mac Settings ▸ Phone QR |
| F5 | The phone's About screen shows the app version and build. Today `app.json` is stuck at 0.1.56. Bump it in the release script. | `testflight.sh` |

## 6. Contract test (CI)

| Part | How |
|---|---|
| Fixtures | `release.yml` writes `packages/protocol/fixtures/host/<ver>.json` at each tag: `{protocol, features, phoneMethods, events, JSON Schema of each phone method's params+result+events}` (zod 4 `z.toJSONSchema`; check it in 4.6.5 first). It also records sample frames from the in-process host with fake CLIs. `testflight.sh` writes `fixtures/phone/<build>.json` with the request frames that build sends and the result schemas it parses. |
| Backfill | Script over tags v0.1.50..v0.1.59: `git show <tag>:packages/protocol/...`, then generate. |
| New phone × old Macs | For each of the last 10 host fixtures: phone-core `Connection` against a replay socket. It must reach `compatible` or the exact update screen, never call an unadvertised method, load Home with partial data, and survive the recorded samples. |
| Old phones × new Mac | For each of the last 10 phone fixtures: replay its frames through the current gateway, guard and host. No `MethodNotFound` or `InvalidParams`. Every result must validate (ajv) against **that phone's** recorded result schema, after open-enum normalising. |
| Schema diff | Current schemas against the previous release fixture. Fail on a removed or renamed method or field, a narrowed enum, a field that became required, or a new `.strict()`, unless it is listed in `DEPRECATIONS` past `removeAfter`. |
| Runtime | Pure Node, no simulator. Target under 20 s in `ci.yml`. |

## 7. Tasks (ticketable)

| # | Task | Est (min) |
|---|---|---|
| T1 | `host.hello` + `/api/info` + capability fields on pair (host + protocol schemas) | 60 |
| T2 | phone-core `negotiate()`: hello, `host.version` fallback, `LEGACY_FEATURES` table built from tags, `has()` | 60 |
| T3 | Open-enum + per-item list decoding (`phoneSchema()` wrapper) and unknown-event counter | 75 |
| T4 | Pairing fixes F1–F3 + tests | 30 |
| T5 | Update screens, phone (3 full + inline) + Mac Settings rows; copy into `PHONE_REMOTE.compat.copy` | 60 |
| T6 | Schema snapshot generator + diff check + `DEPRECATIONS` table | 60 |
| T7 | Backfill fixtures v0.1.50–0.1.59 | 30 |
| T8 | Contract tests both ways in CI | 75 |
| T9 | Release scripts write fixtures; `app.json` version bump; QR `?v=` (F4, F5) | 30 |
| T10 | `NotSupported` error code + gateway feature gate (R7, R8); `Promise.allSettled` home | 30 |
| | **Total agent time** | **~510 min (8.5 h)**. T1–T4 and T6–T7 can run in parallel, so it lands in about 4 h wall-clock. Rahul's time: about 15 min to review the copy. |

## 8. Unknowns

| # | Unknown | How to settle it |
|---|---|---|
| U1 | Why "wrong code" showed against v0.1.57 when the current code maps it to "Update IDX". It may have been an older TestFlight build, a typed address, or Tailscale Serve rewriting the body. | Check which build Rahul has (TestFlight) and the Mac log line `phone pairing refused (...)` |
| U2 | Whether `z.toJSONSchema` covers every schema in use (transforms, refinements) | A 10-minute spike on `methods.ts` |
| U3 | APNs native alerts will add a channel. Whether the push payload needs versioning too | Decide in the alerts.apns ticket |
| U4 | TestFlight build expiry (90 days) sets a hard upper age for phones. The window could lean on it. | Confirm in the App Store Connect docs when building T5 |
