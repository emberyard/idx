#!/bin/sh
# IDX-701 B1 (test container only): with gnome-keyring installed, start a D-Bus session and an unlocked keyring first, so
# `secret-tool` reaches a real Secret Service; otherwise run the host as is (it falls back to the key file, loudly).
set -e
if command -v gnome-keyring-daemon >/dev/null 2>&1; then
  # A fixed, test-only keyring password: this container exists only for the smoke run.
  exec dbus-run-session -- sh -c 'printf "idx-smoke" | gnome-keyring-daemon --unlock --components=secrets >/dev/null && exec "$@"' sh "$@"
fi
exec "$@"
