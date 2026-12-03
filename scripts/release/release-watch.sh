#!/usr/bin/env bash
# IDX-535: one script instead of 5-9 minute sleep loops. Watches a release from the tag push to a verified feed and prints ONE PASS/FAIL table.
#   scripts/release/release-watch.sh <version> [--pr N] [--interval 15] [--max-min 60] [--no-download] [--parallel] [--skip-regression] [--feed-only] [--override-proof "<reason>"]
#   e.g.  scripts/release/release-watch.sh 0.1.42            (right after `git push origin v0.1.42`)
#         scripts/release/release-watch.sh 0.1.42 --pr 320   (also waits for the bump PR to merge and its CI `gate` to go green first)
# Read-only: it never pushes, tags, edits a release or touches the workflow. Polls GitHub every 15 s (a heartbeat line each time, so a stuck
# run is visible within a tick), caps at --max-min minutes, then checks what the update feed really serves:
#   run + signing/notarize/staple/upload steps green · regression status release/regression success (IDX-542: scripts/release/regression.sh runs at the
#   same time as the build) · release promoted to latest with all 5 assets (promote.yml, after both) · public feed latest-mac.yml version ·
#   DMG and ZIP sha512 + size against the feed · DMG stapled, Gatekeeper-accepted as Notarized Developer ID, signature intact (the DMG is downloaded
#   to a temp dir and deleted; it is never mounted or installed).
# IDX-1634: GitHub Actions is off, so there is no `gate` check and no Release run. The mode is read once (scripts/release/local-proof.mjs `mode`, IDX_RELEASE_GATE=local|github forces it):
#   local mode  the Release-run rows are left out (the build is local-release.sh), the commit is the tag's commit, regression is waited for as before, and the promote step needs the
#               LOCAL proof record (the pre-tag live run on exactly that sha, clean tree) instead of a GitHub gate. Not proven = nothing is published, one plain line says how to prove it.
#   --feed-only verify what is already published, read-only, no waiting and no promotion: feed version and notes, DMG and ZIP sha512 and size, staple, Gatekeeper, signature.
#               Needs no GitHub run at all. Use it after promote.sh, or on any version.
#   --override-proof "<reason>" is passed to the proof check: loud banner, written into the record.
# Exit 0 only when every row is PASS (WARN is not a failure); 1 on any FAIL or on timeout; 2 on bad usage.
set -uo pipefail
VERSION=""; PR=""; INTERVAL=15; MAX_MIN=60; DOWNLOAD=1; WAIT_GATE=0; SKIP_REG=0; FEED_ONLY=0; OVERRIDE=""
REPO="${IDX_REPO:-emberyard/idx}"; FEED_REPO="${IDX_FEED_REPO:-emberyard/idx-releases}"; TEAM="83QS27FD9B"
while [ $# -gt 0 ]; do
  case "$1" in
    --pr) PR="$2"; shift 2 ;;
    --interval) INTERVAL="$2"; shift 2 ;;
    --max-min) MAX_MIN="$2"; shift 2 ;;
    --no-download) DOWNLOAD=0; shift ;;
    --parallel) WAIT_GATE=1; shift ;;
    --skip-regression) SKIP_REG=1; shift ;;
    --feed-only) FEED_ONLY=1; shift ;;
    --override-proof) OVERRIDE="${2:-}"; [ -n "$OVERRIDE" ] || { echo "--override-proof needs a reason" >&2; exit 2; }; shift 2 ;;
    -h|--help) sed -n 2,22p "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) VERSION="${1#v}"; shift ;;
  esac
done
[ -n "$VERSION" ] || { echo "usage: release-watch.sh <version> [--pr N] [--interval 15] [--max-min 60] [--no-download] [--parallel] [--skip-regression] [--feed-only] [--override-proof \"<reason>\"]" >&2; exit 2; }
TAG="v$VERSION"; DMG="IDX-$VERSION-arm64.dmg"; ZIP="IDX-$VERSION-arm64-mac.zip"
FEED_URL="https://github.com/$FEED_REPO/releases/latest/download/latest-mac.yml"
ASSET_BASE="https://github.com/$FEED_REPO/releases/download/$TAG"
HERE="$(cd "$(dirname "$0")" && pwd)"
GATE_MODE=github
if [ "$FEED_ONLY" = 0 ]; then GATE_MODE="$(node "$HERE/local-proof.mjs" mode 2>/dev/null)"; GATE_MODE="${GATE_MODE:-local}"; fi
T0=$(date +%s); DEADLINE=$((T0 + MAX_MIN * 60))
WORK="$(mktemp -d "${TMPDIR:-/tmp}/idx-release-watch.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
ROWS=(); FAILS=0
now() { date +%H:%M:%S; }
el() { echo $(( $(date +%s) - T0 )); }
hb() { echo "[$(now) +$(el)s] $*"; }
row() { # status check detail
  ROWS+=("$1|$2|$3"); [ "$1" = FAIL ] && FAILS=$((FAILS + 1)); return 0
}
timeout_hit() { [ "$(date +%s)" -ge "$DEADLINE" ]; }
finish() {
  echo; printf '%-5s  %-42s  %s\n' RESULT CHECK DETAIL
  local r; for r in ${ROWS[@]+"${ROWS[@]}"}; do IFS='|' read -r s c d <<<"$r"; printf '%-5s  %-42s  %s\n' "$s" "$c" "$d"; done
  echo; if [ "$FAILS" -eq 0 ]; then echo "PASS: $TAG verified in $(el)s"; exit 0; else echo "FAIL: $TAG, $FAILS check(s) failed after $(el)s"; exit 1; fi
}

# 1. (optional) the bump PR: merged, then its CI gate green on the merge commit.
if [ -n "$PR" ]; then
  SHA=""
  while :; do
    st="$(gh pr view "$PR" --repo "$REPO" --json state,mergeCommit --jq '"\(.state) \(.mergeCommit.oid // "")"' 2>/dev/null)"
    hb "PR #$PR: ${st:-unreadable}"
    case "$st" in MERGED*) SHA="${st#MERGED }"; break ;; CLOSED*) row FAIL "bump PR #$PR merged" "closed without merging"; finish ;; esac
    timeout_hit && { row FAIL "bump PR #$PR merged" "not merged after ${MAX_MIN} min"; finish; }
    sleep "$INTERVAL"
  done
  row PASS "bump PR #$PR merged" "${SHA:0:8}"
  while [ "$GATE_MODE" = github ]; do
    g="$(gh api "repos/$REPO/commits/$SHA/check-runs?per_page=100" --jq '[.check_runs[] | select(.name == "gate")] | sort_by(.started_at) | last | "\(.status) \(.conclusion)"' 2>/dev/null)"
    hb "gate on ${SHA:0:8}: ${g:-none yet}"
    case "$g" in "completed success") row PASS "CI gate on merge commit" "success"; break ;; "completed "*) row FAIL "CI gate on merge commit" "$g"; finish ;; esac
    timeout_hit && { row FAIL "CI gate on merge commit" "still ${g:-missing} at timeout"; finish; }
    sleep "$INTERVAL"
  done
  [ "$GATE_MODE" = local ] && row WARN "CI gate on merge commit" "no GitHub gate (Actions off); the local proof is checked before promote"
fi

# 2. the Release run for the tag. IDX-1634: not in local mode (the build is local-release.sh) and not with --feed-only.
RUN=""
if [ "$GATE_MODE" = local ] || [ "$FEED_ONLY" = 1 ]; then RUN=skip; fi
while [ -z "$RUN" ]; do
  RUN="$(gh run list --repo "$REPO" --workflow Release --branch "$TAG" --limit 1 --json databaseId --jq '.[0].databaseId // empty' 2>/dev/null)"
  [ -n "$RUN" ] && break
  hb "no Release run for $TAG yet (is the tag pushed?)"
  timeout_hit && { row FAIL "Release run started" "no run for $TAG after ${MAX_MIN} min"; finish; }
  sleep "$INTERVAL"
done
if [ "$RUN" != skip ]; then hb "Release run $RUN: https://github.com/$REPO/actions/runs/$RUN"; fi

# 3. poll it to a terminal state; one heartbeat line per tick naming the current step.
LAST_STEP=""; STEP_SINCE=$(date +%s)
while [ "$RUN" != skip ]; do
  line="$(gh run view "$RUN" --repo "$REPO" --json status,conclusion,jobs --jq '"\(.status) \(.conclusion) | " + ([.jobs[].steps[] | select(.status == "in_progress") | .name] | first // "-")' 2>/dev/null)"
  status="${line%% *}"; step="${line#*| }"
  [ "$step" != "$LAST_STEP" ] && { LAST_STEP="$step"; STEP_SINCE=$(date +%s); }
  hb "run $RUN: ${line:-unreadable} (step for $(( $(date +%s) - STEP_SINCE ))s)"
  [ "$status" = completed ] && break
  timeout_hit && { row FAIL "Release run finished" "still ${status:-unknown} at step '$step' after ${MAX_MIN} min"; finish; }
  sleep "$INTERVAL"
done
if [ "$RUN" = skip ]; then
  CONCL=success; line=""; HEADSHA="$(gh api "repos/$REPO/commits/$TAG" --jq .sha 2>/dev/null)"
  if [ "$FEED_ONLY" = 1 ]; then row WARN "Release run" "not read (--feed-only)"; else row WARN "Release run" "none: Actions is off, the build is local-release.sh; commit ${HEADSHA:0:8} from tag $TAG"; fi
else
CONCL="$(echo "$line" | awk '{print $2}')"
HEADSHA="$(gh run view "$RUN" --repo "$REPO" --json headSha --jq .headSha 2>/dev/null)"
fi
if [ "$RUN" = skip ]; then :; elif [ "$CONCL" = success ]; then row PASS "Release run" "success, ${HEADSHA:0:8}, run $RUN"; else
  failed="$(gh run view "$RUN" --repo "$REPO" --json jobs --jq '[.jobs[].steps[] | select(.conclusion == "failure") | .name] | join("; ")' 2>/dev/null)"
  row FAIL "Release run" "$CONCL (failed step: ${failed:-unknown}); gh run view $RUN --log-failed"
fi

# 4. the steps that matter, with Apple's wait.
STEPS=""
[ "$RUN" != skip ] && STEPS="$(gh api "repos/$REPO/actions/runs/$RUN/jobs" --jq '.jobs[0].steps[] | "\(.conclusion // "none")|\(.name)|\(if .completed_at and .started_at then ((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601)) else 0 end)"' 2>/dev/null)"
for want in "Package, sign and notarize the app" "Notarize + staple the DMG" "Upload assets"; do
  [ "$RUN" = skip ] && break
  s="$(echo "$STEPS" | grep -F "|$want" | head -n1)"   # "Upload assets (draft only ...)" since IDX-542, "Upload assets and publish ..." before
  if [ -z "$s" ]; then row FAIL "step: $want" "not found in the run"; continue; fi
  c="${s%%|*}"; d="${s##*|}"
  if [ "$c" = success ]; then row PASS "step: $want" "success in ${d}s"; else row FAIL "step: $want" "$c"; fi
done

# 5. IDX-542 / IDX-1136: nothing makes the draft public until release/regression is success on this commit
#    AND the CI gate is green. Pending waits (heartbeat) for a fresh --max-min window, then stops WITHOUT publishing.
#    The "Ask promote.yml" step means parallel mode even when that step was skipped (gate not green yet). A missing
#    step is the legacy build, which still must not publish here until the regression is success.
CONTEXT="${IDX_REGRESSION_CONTEXT:-release/regression}"
BUILD_END=$(date +%s); REG_ST=""; REG_DESC=""
PARALLEL=0; echo "$STEPS" | grep -q '|Ask promote.yml' && PARALLEL=1
# IDX-1634: local mode publishes with promote.sh (the local proof is its gate); --feed-only never publishes.
if [ "$GATE_MODE" = local ] && [ "$FEED_ONLY" = 0 ]; then PARALLEL=1; WAIT_GATE=1; fi
REG_OK=0
# IDX-1638: with the live switch off there is no release/regression status; the watch does not wait for it and publishes on the other gates.
LIVE_REQ="$(node "$HERE/../live-switch.mjs" 2>/dev/null)"; LIVE_REQ="${LIVE_REQ:-true}"
if [ "$LIVE_REQ" != true ]; then
  echo "live suites are switched off (IDX-1638): not waiting for $CONTEXT"
  row WARN "regression gate ($CONTEXT)" "skipped: live suites are switched off (IDX-1638)"
  REG_OK=1
elif [ "$FEED_ONLY" = 1 ]; then
  row WARN "regression gate ($CONTEXT)" "not waited for (--feed-only: read-only verification of what is published)"
  REG_OK=1
elif [ "$SKIP_REG" = 1 ]; then
  echo "WAIVED: --skip-regression was typed. The watch will not wait for $CONTEXT. The coordinator never uses this flag."
  row WARN "regression gate ($CONTEXT)" "WAIVED by --skip-regression"
  REG_OK=1
elif [ "$CONCL" != success ]; then
  row WARN "regression gate ($CONTEXT)" "not waited for: the build failed"
else
  REG_DEADLINE=$(( $(date +%s) + MAX_MIN * 60 ))
  while :; do
    REG="$(gh api "repos/$REPO/commits/$HEADSHA/statuses?per_page=100" --jq "[.[] | select(.context == \"$CONTEXT\")] | first | \"\(.state // \"missing\")|\(.description // \"\")\"" 2>/dev/null)"
    REG_ST="${REG%%|*}"; REG_DESC="${REG#*|}"
    hb "regression: ${REG_ST:-unreadable} on ${HEADSHA:0:8} (waiting $(( $(date +%s) - BUILD_END ))s since the build ended; cap ${MAX_MIN} min)"
    case "$REG_ST" in success|failure|error) break ;; esac
    [ "$(date +%s)" -ge "$REG_DEADLINE" ] && break
    sleep "$INTERVAL"
  done
  case "$REG_ST" in
    success) row PASS "regression gate ($CONTEXT)" "success: ${REG_DESC:-no description}"; REG_OK=1 ;;
    failure|error)
      row FAIL "regression gate ($CONTEXT)" "NOT PUBLISHED. $REG_ST: ${REG_DESC}. The draft stays invisible; users never see $TAG"
      ;;
    *)
      row FAIL "regression gate ($CONTEXT)" "NOT PUBLISHED. '${REG_ST:-missing}' on ${HEADSHA:0:8} at the ${MAX_MIN} min cap. The draft was not published."
      ;;
  esac
fi
if [ "$REG_OK" != 1 ] && [ "$CONCL" = success ]; then
  FV="$(curl -fsSL "$FEED_URL" 2>/dev/null | awk '/^version:/ {print $2; exit}')"
  if [ "$FV" = "$VERSION" ]; then row FAIL "live feed untouched" "feed already serves $VERSION"; else row PASS "live feed untouched" "feed serves '${FV:-nothing}'"; fi
  finish
fi
# IDX-771: --parallel tagged before the post-merge CI gate. Publish only after that gate is green too.
if [ "$GATE_MODE" = local ] && [ "$FEED_ONLY" = 0 ] && [ "$REG_OK" = 1 ] && [ "$CONCL" = success ]; then
  NEED=full-gate; [ "$LIVE_REQ" = true ] && NEED=pretag   # IDX-1638: off = the full-gate record on the tagged commit; on = the pre-tag live run as before
  PARGS=(check "$HEADSHA" --need "$NEED"); [ -n "$OVERRIDE" ] && PARGS+=(--override "$OVERRIDE")
  PLINE="$(node "$HERE/local-proof.mjs" "${PARGS[@]}" 2>&1)"; PRC=$?
  echo "$PLINE"
  if [ "$PRC" -ne 0 ]; then
    row FAIL "local proof before promote" "NOT PUBLISHED. $(echo "$PLINE" | tail -n1)"
    FV="$(curl -fsSL "$FEED_URL" 2>/dev/null | awk '/^version:/ {print $2; exit}')"
    if [ "$FV" = "$VERSION" ]; then row FAIL "live feed untouched" "feed already serves $VERSION"; else row PASS "live feed untouched" "feed serves '${FV:-nothing}'"; fi
    finish
  fi
  row PASS "local proof before promote" "$(echo "$PLINE" | tail -n1 | cut -c1-120)"
  hb "local proof ok and release/regression success: running promote.sh"
  bash "$HERE/promote.sh" "$TAG" ${OVERRIDE:+--override-proof "$OVERRIDE"} || true
elif [ "$GATE_MODE" = github ] && [ "$FEED_ONLY" = 0 ] && [ "$WAIT_GATE" = 1 ] && [ "$REG_OK" = 1 ] && [ "$CONCL" = success ]; then
  hb "waiting for CI gate on ${HEADSHA:0:8} before any publish"
  DEADLINE=$(( $(date +%s) + MAX_MIN * 60 ))
  GATE_V=pending; GATE_LINE=""
  while :; do
    GATE_LINE="$(gh api "repos/$REPO/commits/$HEADSHA/check-runs?per_page=100" --jq '[.check_runs[] | select(.name == "gate")] | sort_by(.started_at) | last | "\(.status) \(.conclusion)"' 2>/dev/null)"
    hb "post-merge gate on ${HEADSHA:0:8}: ${GATE_LINE:-none yet}"
    case "$GATE_LINE" in
      "completed success") GATE_V=green; break ;;
      "completed "*) GATE_V=red; break ;;
    esac
    timeout_hit && break
    sleep "$INTERVAL"
  done
  if ! node "$HERE/parallel-policy.mjs" may-promote "$GATE_V" >/dev/null; then
    row FAIL "CI gate before promote" "NOT PUBLISHED. Gate is '${GATE_LINE:-missing}' on ${HEADSHA:0:8}. The draft stays invisible. The live feed was not changed."
    FV="$(curl -fsSL "$FEED_URL" 2>/dev/null | awk '/^version:/ {print $2; exit}')"
    if [ "$FV" = "$VERSION" ]; then row FAIL "live feed untouched" "feed already serves $VERSION"; else row PASS "live feed untouched" "feed serves '${FV:-nothing}'"; fi
    finish
  fi
  row PASS "CI gate before promote" "green on ${HEADSHA:0:8}"
  if [ "$SKIP_REG" = 1 ]; then
    hb "WAIVED: publishing with --skip-regression (promote.sh has no waiver; the coordinator never uses this flag)"
    bash "$HERE/publish-draft.sh" "$TAG" --skip-regression || true
  elif [ "$PARALLEL" = 1 ]; then
    # ticket 1386: promote.sh locally. promote.yml is manual and inert (confirm=run, dry run by default), so a dispatch would publish nothing.
    hb "gate green and release/regression success: running promote.sh"
    bash "$HERE/promote.sh" "$TAG" || true
  else
    hb "gate green and release/regression success: publishing the draft (the build left it as a draft)"
    bash "$HERE/publish-draft.sh" "$TAG" || true
  fi
fi
REL="$(gh api "repos/$FEED_REPO/releases/tags/$TAG" --jq '"\(.draft) \(.prerelease) \(.assets | length)"' 2>/dev/null)"
LATEST="$(gh api "repos/$FEED_REPO/releases/latest" --jq .tag_name 2>/dev/null)"
if [ "$REL" = "false false 5" ] && [ "$LATEST" = "$TAG" ]; then row PASS "release promoted to Latest" "$TAG, 5 assets, not draft, $(( $(date +%s) - BUILD_END ))s after the build ended"; else row FAIL "release promoted to Latest" "draft/prerelease/assets='${REL:-missing (still a draft)}', latest='${LATEST:-?}'; if regression is green run: scripts/release/promote.sh $TAG"; fi

# 5b. IDX-543: the rest of the full set keeps running after publish. Not waited for; a failure is a FAIL row (a hotfix ticket was opened by regression.sh).
if [ "$LIVE_REQ" != true ]; then
  row WARN "full regression (post-publish)" "skipped: live suites are switched off (IDX-1638)"
elif [ "$PARALLEL" = 1 ]; then
  FULLR="$(gh api "repos/$REPO/commits/$HEADSHA/statuses?per_page=100" --jq "[.[] | select(.context == \"${IDX_REGRESSION_FULL_CONTEXT:-release/regression-full}\")] | first | \"\(.state // \"missing\")|\(.description // \"\")\"" 2>/dev/null)"
  case "${FULLR%%|*}" in
    success) row PASS "full regression (post-publish)" "${FULLR#*|}" ;;
    failure|error) row FAIL "full regression (post-publish)" "${FULLR#*|}: a hotfix ticket should be open (regression.sh)" ;;
    pending) row WARN "full regression (post-publish)" "still running; check status release/regression-full later (${FULLR#*|})" ;;
    *) row WARN "full regression (post-publish)" "no release/regression-full status yet (regression.sh --tier both posts it after the gate)" ;;
  esac
fi

# 6. the feed as the installed apps read it (CDN may lag a few seconds: retry up to 2 min).
FEED=""; FV=""
for _ in 1 2 3 4 5 6 7 8; do
  FEED="$(curl -fsSL "$FEED_URL" 2>/dev/null)"; FV="$(echo "$FEED" | awk '/^version:/ {print $2; exit}')"
  [ "$FV" = "$VERSION" ] && break
  hb "feed says version '${FV:-unreadable}', waiting for $VERSION"; sleep "$INTERVAL"
done
if [ "$FV" = "$VERSION" ]; then row PASS "feed latest-mac.yml version" "$FV"; else row FAIL "feed latest-mac.yml version" "feed serves '${FV:-nothing}', expected $VERSION"; fi
echo "$FEED" | grep -q "What's new in IDX $VERSION" && row PASS "feed releaseNotes" "has What's new in IDX $VERSION" || row FAIL "feed releaseNotes" "no 'What's new in IDX $VERSION' block"
feed_field() { echo "$FEED" | awk -v f="$1" -v k="$2" '$0 ~ "url: " f "$" {on=1; next} on && $1 == k":" {print $2; exit} on && /^  - url:/ {exit}'; }

# 7. bytes: DMG and ZIP against the feed, then the DMG's notarization evidence.
if [ "$DOWNLOAD" -eq 1 ] && [ "$FV" = "$VERSION" ]; then
  hb "downloading $DMG and $ZIP"
  curl -fsSL -o "$WORK/$DMG" "$ASSET_BASE/$DMG" & P1=$!
  curl -fsSL -o "$WORK/$ZIP" "$ASSET_BASE/$ZIP" & P2=$!
  wait $P1 || row FAIL "download $DMG" "curl failed"; wait $P2 || row FAIL "download $ZIP" "curl failed"
  for f in "$DMG" "$ZIP"; do
    [ -s "$WORK/$f" ] || continue
    want_sha="$(feed_field "$f" sha512)"; want_size="$(feed_field "$f" size)"
    got_sha="$(openssl dgst -sha512 -binary "$WORK/$f" | openssl base64 -A)"; got_size="$(stat -f %z "$WORK/$f")"
    [ -n "$want_sha" ] && [ "$got_sha" = "$want_sha" ] && row PASS "sha512 $f" "${got_sha:0:16}... matches the feed" || row FAIL "sha512 $f" "feed ${want_sha:0:16}... vs file ${got_sha:0:16}..."
    [ -n "$want_size" ] && [ "$got_size" = "$want_size" ] && row PASS "size $f" "$got_size bytes" || row FAIL "size $f" "feed '${want_size:-none}' vs file $got_size"
  done
  if [ -s "$WORK/$DMG" ]; then
    out="$(xcrun stapler validate "$WORK/$DMG" 2>&1)"; rc=$?
    [ $rc -eq 0 ] && row PASS "DMG stapled" "stapler validate worked" || row FAIL "DMG stapled" "$(echo "$out" | tail -n1)"
    out="$(spctl -a -t open --context context:primary-signature -vv "$WORK/$DMG" 2>&1)"
    echo "$out" | grep -q "accepted" && echo "$out" | grep -q "Notarized Developer ID" && row PASS "DMG Gatekeeper" "accepted, Notarized Developer ID" || row FAIL "DMG Gatekeeper" "$(echo "$out" | tr '\n' ' ' | cut -c1-160)"
    out="$(codesign --verify --strict -vv "$WORK/$DMG" 2>&1)"; rc=$?
    team="$(codesign -dv "$WORK/$DMG" 2>&1 | sed -n 's/^TeamIdentifier=//p')"
    [ $rc -eq 0 ] && [ "$team" = "$TEAM" ] && row PASS "DMG signature" "valid, team $team" || row FAIL "DMG signature" "rc=$rc team='${team:-none}' $(echo "$out" | tail -n1 | cut -c1-100)"
  fi
else
  row WARN "bytes, staple, Gatekeeper" "skipped ($([ "$DOWNLOAD" -eq 0 ] && echo --no-download || echo 'feed version wrong'))"
fi
finish
