#!/bin/sh
set -eu
# Restrict newly created auth, history, and workspace files by default.
umask 077
# Defaults live outside mounted storage; existing operator config is retained.
mkdir -p /state/pi /state/herdr-core/config /state/herdr-core/state
if [ ! -d /state/herdr ]; then
    mkdir -p /state/herdr/config /state/herdr/state
    cp /opt/pi/defaults/herdr.toml /state/herdr/config/config.toml
fi
node /opt/pi/init-git.mjs
node /opt/pi/init-agent.mjs
# rpiv-ask-user-question now reports blocked state directly.
rm -f "$HOME/.pi/agent/extensions/herdr-question-state.ts"
# Install after persistent agent storage is mounted and initialized. Refresh
# Herdr's own managed reporter on replacement/restart, without starting Herdr.
if command -v herdr >/dev/null 2>&1; then
    herdr integration install pi
fi
# Explicit startup preserves Compose's environment in remote terminals (Core 0.1.23).
# Never launch a second server from a one-off Compose command sharing /state.
if [ "${PI_BOX_HERDR_CORE:-}" = 1 ] && [ "${1:-}" = tmux ] && [ "${2:-}" = -D ]; then
    hc server start >/dev/null
fi
exec "$@"
