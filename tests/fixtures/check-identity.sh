#!/bin/sh
# Check the image's user, pinned CLI and writable/private state directories.
set -eux

test "$(id -un)" = node
test "$EDITOR" = micro
test "$VISUAL" = micro
test "$PAGER" = batcat
test "$(pi --version)" = "$EXPECTED_PI_VERSION"
for tool in git ss make uv python tmux curl; do command -v "$tool" >/dev/null; done
for tool in gh nano micro ttt batcat rg fdfind psql; do "$tool" --version >/dev/null; done
test ! -w "$(command -v ttt)"
if command -v mise >/dev/null; then exit 1; fi
test "$(gcloud version --format=json | node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8"))["Google Cloud SDK"]')" = "$EXPECTED_GCLOUD_VERSION"
test "$(terraform version -json | node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8")).terraform_version')" = "$EXPECTED_TERRAFORM_VERSION"
test ! -w "$(command -v gcloud)"
test ! -w "$(command -v terraform)"
test "$CLOUDSDK_CONFIG" = /state/gcloud
test "$CLAUDE_CONFIG_DIR" = /state/claude
gcloud config set project pi-box-smoke-test
test "$(gcloud config get project)" = pi-box-smoke-test
test -d "$CLOUDSDK_CONFIG/configurations"
# Only the client is installed, never the PostgreSQL server.
if command -v postgres >/dev/null; then
    echo "PostgreSQL server must not be installed in the Pi image" >&2
    exit 1
fi
# Later uv installations still use persistent storage, unlike the sandbox home.
test "$(uv python dir)" = /state/uv/python
test "$(uv tool dir)" = /state/uv/tools
test "$(uv tool dir --bin)" = /state/uv/bin
test "$(herdr --version)" = "herdr $EXPECTED_HERDR_VERSION"
test "$(hc --version)" = "hc $EXPECTED_CORE_VERSION"
test "$(herdr-core --version)" = "hc $EXPECTED_CORE_VERSION"
test ! -w "$(command -v hc)"
# Core is opt-in. A status request would itself start the server.
test ! -e "$XDG_RUNTIME_DIR/herdr-core/default.sock"
test "$(hunk --version)" = "$EXPECTED_HUNK_VERSION"
test ! -w "$(command -v hunk)"
test -r /home/node/.agents/skills/hunk-review/SKILL.md
test ! -w /home/node/.agents/skills/hunk-review/SKILL.md
test -r /home/node/.agents/skills/herdr/SKILL.md
test ! -w /home/node/.agents/skills/herdr/SKILL.md
test -s /home/node/.pi/agent/extensions/herdr-agent-state.ts
test "$(stat -c %u /usr/local/bin/herdr)" = 0
test ! -w /usr/local/bin/herdr
test "$(readlink /home/node/.config/herdr)" = /state/herdr/config
test "$(readlink /home/node/.local/state/herdr)" = /state/herdr/state
test "$HERDR_SOCKET_PATH" = /home/node/.local/run/herdr/herdr.sock
test ! -L /home/node/.local/run/herdr
test "$(stat -c %u /home/node/.local/run/herdr)" = "$(id -u)"
test "$(stat -c %a /home/node/.local/run/herdr)" = 700
for path in /state /state/pi /state/git /state/herdr /state/herdr/config /state/herdr/state \
    /state/herdr-core /state/herdr-core/config /state/herdr-core/state "$XDG_RUNTIME_DIR"; do
    test "$(stat -c %a "$path")" = 700
    test "$(stat -c %u:%g "$path")" = "$(id -u):$(id -g)"
    test -w "$path"
    test -x "$path"
done
test "$(stat -c %a /home/node/.config/herdr/config.toml)" = 600
test ! -w /opt/pi
test "$(readlink -f /home/node/.pi/agent)" = /state/pi
test "$(stat -Lc %a /home/node/.pi/agent)" = 700
# Pi must discover settings through its default home path, without an override.
test -z "${PI_CODING_AGENT_DIR:-}"
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SettingsManager } from '/opt/pi/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const settings = SettingsManager.create('/workspace');
assert.deepEqual(settings.getPackages(), JSON.parse(readFileSync('/state/pi/settings.json', 'utf8')).packages);
JS
test "$(stat -c %a /home/node/.pi/agent/settings.json)" = 600
test "$(stat -c %a /home/node/.pi/agent/pi-box-packages.json)" = 600
test -w /workspace
test -w /home/node/.pi/agent
test -w /home/node/.local
test "$GH_CONFIG_DIR" = /state/git/gh
test "$GIT_CONFIG_GLOBAL" = /state/git/config
test "$(stat -c %a "$GIT_CONFIG_GLOBAL")" = 600
test "$(git config --get credential.https://github.com.useHttpPath)" = true
