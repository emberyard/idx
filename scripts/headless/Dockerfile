# IDX-701 B1: the IDX host headless in a Linux container (local proof only; not a release artefact).
# Built by scripts/headless/docker-smoke.sh from the committed + new files of the worktree (never node_modules).
# Stage 1 compiles the native modules (better-sqlite3, node-pty) on Debian bookworm; stage 2 runs on the slim image.

FROM node:22-bookworm AS build
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@idx/host..." \
 && pnpm --filter "@idx/host..." build

FROM node:22-slim AS runtime
# keyring=1 adds libsecret's secret-tool + gnome-keyring, to prove the Secret Service path (test only).
ARG keyring=0
RUN if [ "$keyring" = "1" ]; then apt-get update && apt-get install -y --no-install-recommends libsecret-tools gnome-keyring dbus && rm -rf /var/lib/apt/lists/*; fi
COPY --from=build --chown=node:node /src /opt/idx
# A fake `claude` (scripts/live/fake-claude-sendnow.mjs) behind the REAL Claude driver: never signs in, never calls a model.
RUN mkdir -p /opt/fake/bin /data && chown node:node /data \
 && { echo '#!/usr/local/bin/node'; sed '1{/^#!/d}' /opt/idx/scripts/live/fake-claude-sendnow.mjs; } > /opt/fake/bin/claude \
 && chmod 755 /opt/fake/bin/claude
USER node
ENV HOME=/home/node SHELL=/bin/sh IDX_CLAUDE_PATH=/opt/fake/bin/claude FAKE_CLAUDE_LOG=/home/node/fake-claude.jsonl
VOLUME /data
COPY --chmod=755 scripts/headless/container-start.sh /opt/container-start.sh
ENTRYPOINT ["/opt/container-start.sh"]
CMD ["node", "/opt/idx/apps/host/dist/main.js", "--headless", "--data", "/data", "--bind", "127.0.0.1"]
