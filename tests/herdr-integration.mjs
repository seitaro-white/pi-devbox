// Persistent Herdr integration only: disposable project, no network/providers.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { waitFor } from "./helpers/acceptance.mjs";
import { composeSuite } from "./helpers/compose-project.mjs";

composeSuite("Herdr", { name: "herdr", settings: { PI_BOX_HERDR_CORE: "1" } }, (p, step) => {
  const compose = (args, options) => p.compose([
    "-f", "compose.yaml", "-f", "herdr-offline.yaml", ...args,
  ], options);
  const exec = (args, options) => compose(["exec", "-T", "pi-box", ...args], options);
  const shell = (command) => exec(["sh", "-ec", command]);
  const api = (...args) => JSON.parse(exec(["herdr", ...args])).result;
  const serverStatus = () => exec(["herdr", "status", "server"]);
  const startServer = () => {
    compose(["exec", "-d", "pi-box", "herdr", "server"]);
    // The socket may not exist yet, so status errors count as not ready.
    return waitFor(() => /status: running/.test(serverStatus()), {
      attempts: 100, intervalMs: 100, message: "Herdr did not become ready",
    });
  };
  const stopServer = () => {
    exec(["herdr", "server", "stop"]);
    // Shutdown writes session.json before returning, but allow process exit.
    return waitFor(() => /status: not running/.test(serverStatus()), {
      attempts: 50, intervalMs: 100, message: "Herdr did not stop",
    });
  };
  const recreate = () => compose([
    "up", "-d", "--no-build", "--pull", "never", "--force-recreate", "--wait", "--wait-timeout", "60",
  ]);
  const tmuxReady = () => exec(["tmux", "has-session", "-t", "=shell"]);
  const checkPiExtension = () => exec(["env", "PI_OFFLINE=1", "node", "--input-type=module"], {
    input: readFileSync(new URL("./fixtures/check-herdr-pi.mjs", import.meta.url), "utf8"),
  });
  // Exercise Desktop's stdio transport without letting a client auto-start Core.
  const coreId = () => {
    shell('test -S "$XDG_RUNTIME_DIR/herdr-core/default.sock"');
    const hello = exec(["herdr-core", "connect"], {
      input: '{"id":1,"method":"hello","params":{}}\n',
    });
    return JSON.parse(hello).result.core.id;
  };
  let savedCoreId;
  let savedConfig;

  step("starts offline with reduced privileges and host-backed Herdr state", () => {
    writeFileSync(join(p.directory, "herdr-offline.yaml"),
      "services:\n  pi-box:\n    network_mode: none\n");
    compose(["up", "-d", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "60"]);
    const container = p.inspect(p.settings.CONTAINER);
    assert.equal(container.Config.User, "node");
    assert.equal(container.HostConfig.NetworkMode, "none");
    assert.deepEqual(container.HostConfig.CapDrop, ["ALL"]);
    assert(container.HostConfig.SecurityOpt.includes("no-new-privileges:true"));
    assert.equal(container.Mounts.length, 2);
    const state = container.Mounts.find((mount) => mount.Destination === "/state");
    assert.equal(state?.Type, "bind");
    assert.equal(state.Source, p.settings.STATE_DIR);
    tmuxReady();
  });

  step("Desktop Core starts with the Compose environment and private local sockets", () => {
    savedCoreId = coreId();
    assert.ok(savedCoreId);
    exec(["hc", "run", "sh", "-ec", 'test "$PI_BOX_HERDR_CORE" = 1 && test -n "$HC_TERMINAL_ID"']);
    shell(`
      test -s /state/herdr-core/state/default/core.json
      test -z "$(find /state/herdr-core -type s -print -quit)"
      printf '# operator config\\n' > ~/.config/herdr-core/config.toml
    `);
  });

  step("startup installs the Pi reporter without starting the legacy TUI server", () => {
    assert.match(serverStatus(), /status: not running/);
    shell("test -s ~/.pi/agent/extensions/herdr-agent-state.ts");
    shell("test ! -e ~/.pi/agent/extensions/herdr-question-state.ts");
  });

  step("workspaces and worktrees are rooted in persistent storage", async () => {
    shell(`
      printf '\\n# operator canary\\n[update]\\nversion_check = false\\nmanifest_check = false\\n' >> ~/.config/herdr/config.toml
      printf durable-state > ~/.local/state/herdr/canary
      git init -b main /workspace/herdr-repo
      git -C /workspace/herdr-repo -c user.name=Smoke -c user.email=smoke@example.invalid commit --allow-empty -m initial
    `);
    savedConfig = shell("sha256sum ~/.config/herdr/config.toml");
    await startServer();
    shell(`
      test "$HERDR_SOCKET_PATH" = "$HOME/.local/run/herdr/herdr.sock"
      test -S "$HERDR_SOCKET_PATH"
      test -S "$HOME/.local/run/herdr/herdr-client.sock"
      test ! -e /state/herdr/config/herdr.sock
      test ! -e /state/herdr/config/herdr-client.sock
    `);
    const created = api("workspace", "create", "--cwd", "/workspace/herdr-repo", "--label", "persistent-check", "--no-focus");
    assert(created.root_pane.pane_id);
    assert.equal(created.root_pane.cwd, "/workspace/herdr-repo");
    const pane = created.root_pane.pane_id;
    exec(["herdr", "pane", "run", pane, 'echo "shell-version=$BASH_VERSION"']);
    api("pane", "wait-output", pane, "--regex", "shell-version=[0-9]+\\.", "--timeout", "5000");
    assert.equal(created.workspace.label, "persistent-check");
    assert(api("worktree", "create", "--cwd", "/workspace/herdr-repo", "--branch", "feature/smoke", "--no-focus"));
    const listing = exec(["git", "-C", "/workspace/herdr-repo", "worktree", "list", "--porcelain"]);
    assert.match(listing, /worktree \/workspace\/\.worktrees\//);
    // Find the workspace by its terminal cwd rather than predicting IDs.
    const worktreePane = api("pane", "list").panes
      .find((pane) => pane.cwd.startsWith("/workspace/.worktrees/"));
    assert(worktreePane, "new worktree workspace is rooted in persistent storage");
    api("worktree", "remove", "--workspace", worktreePane.workspace_id);
    assert.equal(shell("git -C /workspace/herdr-repo branch --list feature/smoke"), "feature/smoke");
  });

  step("Pi loads the Herdr extension offline", () => {
    checkPiExtension();
  });

  step("stopping the server saves the session alongside tmux", async () => {
    await stopServer();
    shell("test -s ~/.config/herdr/session.json");
    tmuxReady();
  });

  step("replacement refreshes the reporter and keeps config, state and layout", async () => {
    shell("printf ephemeral > ~/.local/run/herdr/replacement-canary");
    shell("printf stale > ~/.pi/agent/extensions/herdr-agent-state.ts");
    shell("printf stale > ~/.pi/agent/extensions/herdr-question-state.ts");
    shell("printf operator > ~/.pi/agent/extensions/operator-canary.ts");
    recreate();
    assert.equal(coreId(), savedCoreId);
    assert.equal(shell("cat /state/herdr-core/config/config.toml"), "# operator config");
    assert.match(shell("head -1 ~/.pi/agent/extensions/herdr-agent-state.ts"), /installed by herdr/);
    shell("test ! -e ~/.pi/agent/extensions/herdr-question-state.ts");
    assert.equal(shell("cat ~/.pi/agent/extensions/operator-canary.ts"), "operator");
    shell("rm ~/.pi/agent/extensions/operator-canary.ts");
    tmuxReady();
    assert.match(serverStatus(), /status: not running/);
    shell("test ! -e ~/.local/run/herdr/replacement-canary");
    assert.equal(shell("sha256sum ~/.config/herdr/config.toml"), savedConfig);
    assert.equal(shell("cat ~/.local/state/herdr/canary"), "durable-state");
    checkPiExtension();
    await startServer();
    assert(api("workspace", "list").workspaces.some((workspace) => workspace.label === "persistent-check"));
    tmuxReady();
    await stopServer();
  });

  step("startup does not reseed config deleted from a populated volume", () => {
    shell("rm ~/.config/herdr/config.toml");
    recreate();
    shell("test ! -e ~/.config/herdr/config.toml");
    tmuxReady();
  });
});
