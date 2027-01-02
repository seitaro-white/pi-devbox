# Herdr in Pi-box

The `recommended` image includes [Herdr](https://herdr.dev/docs/) for interactive
agent panes. Start it in your project:

```sh
docker compose exec -w /workspace/my-project pi-box herdr
```

New workspaces, tabs and split panes start Bash (`SHELL=/bin/bash`).

## Desktop pilot

[Herdr Desktop](https://github.com/herdrdev/herdr-app) uses **Herdr Core** (`hc`),
not the `herdr` TUI server. Both ship in the recommended image. They can run
side by side, but don't share terminals. `pibox herdr` still opens the TUI.

On the Docker host, set `PI_BOX_HERDR_CORE=1` in `.env` before starting a new
Pi-box. For an existing installation, rebuild and replace only after finishing
live work. The entrypoint starts Core as `node` before tmux so terminals inherit
Compose variables. Don't rely on first-connection startup with Core 0.1.23:
[it drops environment variables](https://github.com/herdrdev/herdr-core/issues/714).
The flag controls startup, not access: `hc` commands can also start Core.

On each client, install Desktop and its local `hc`. With an SSH alias `my-host`
that can already run Docker without prompts, register the container once:

```sh
hc machine add --name pibox --via 'ssh -T -o BatchMode=yes my-host docker exec -i pi-box-main-container'
hc machine ls
```

Replace the SSH alias and container name as needed. [Core appends a shell
command](https://github.com/herdrdev/herdr-core/blob/master/docs/machines.md);
don't add a TTY, `hc connect` or any shell banners. No container SSH server,
Docker socket mount or published Core port is needed. A plain SSH connection to
`my-host` would target the host, not the container. Use only trusted clients:
Core grants shell access as `node`, and unrestricted Docker access on the host
is effectively root. Don't grant a new account Docker rights just for this.

In Desktop, create a space on **pibox** in `/workspace`, then run `pi` there.
Close the window, not the pane, to leave programs running. Other clients see
the same spaces and terminals. For Desktop-created worktrees, set
`worktrees.directory` to `/workspace/.worktrees` in the client's Herdr App
`settings.json`; the default under `~/.herdr` is not persistent in Pi-box.

Core's `~/.config/herdr-core` and `~/.local/state/herdr-core` link to
`/state/herdr-core/config` and `/state/herdr-core/state`. Keep this private:
it can contain terminal history. Sockets stay under `$XDG_RUNTIME_DIR/herdr-core`
inside the container. Replacement ends live processes even when Core recovers
kept terminals. Don't share one state directory between running containers.

Pi reports status directly to Core. Use `hc --skill` in Core terminals
(`HC_TERMINAL_ID`); the `herdr`, `hand-off` and `start-worker` skills below
still target the legacy TUI (`HERDR_ENV=1`). The pilot doesn't migrate them.

## Use with Pi in the TUI

Pi-box enables **Show link URLs** in Pi’s `/settings` unless you've already
set `markdown.showLinkUrls`. This prints the destination next to the link
so you can copy it even when clicks don't work over SSH.

Ask Pi to use Herdr or invoke `/skill:herdr` from a Herdr-managed pane.
The bundled skill teaches Pi the Herdr CLI; the startup-installed official
integration reports session identity and lifecycle state. The questionnaire
extension reports blocked status directly while Pi waits for answers.

Use Herdr for visible interactive sessions and project coordination;
`pi-subagents` handles structured subtasks and collected results. Use `subagent`
to launch children and the dedicated `subagent_status`, `subagent_wait`,
`subagent_steer`, `subagent_resume`, `subagent_stop`, `subagent_reply`,
`subagent_agents` and `subagent_workflow` tools to manage them. Rarer tools are
available through tool search; `subagent_project` opens a peer Pi session:

```js
subagent_project({ op: "open", cwd: "/workspace/another-project", message: "Review this project's test coverage." })
```

Inspector panes show subagent dashboards, not attached child terminals. Background
work is reported separately, so an idle parent pane can still have working children.
Use separate worktrees for concurrent edits.

## Agent launch profiles

The bundled `hand-off` and `start-worker` skills read image-owned Pi arguments
from `$PI_AGENT_PROFILES/orchestrator.args` and `worker.args`. Pi-box sets
`PI_AGENT_PROFILES=/opt/pi/agent-profiles` in both Pi images. The profiles disable
automatic extension loading and explicitly allow each role's extensions. Package
entry paths load only extensions, not package prompt templates.

Each role's model, thinking level and system prompt come from its role file in
personal-skills (`roles/orchestrator.md`, `roles/worker.md`), not from the profiles.

To customize launches, point `PI_AGENT_PROFILES` at a directory with your own
role files. Each file contains one literal Pi CLI argument per line, without
quoting, blank lines or comments; the skills read it with `mapfile -t` and pass
the arguments before the role file's arguments. A missing variable or role file
means no extra arguments.

## TUI storage and updates

Herdr uses `/state/herdr` in the host state directory (`STATE_DIR` overrides
`${HOME}/pi-box-data/state`):

- `~/.config/herdr` → `/state/herdr/config`
- `~/.local/state/herdr` → `/state/herdr/state`
- Worktrees: `/workspace/.worktrees`

Configuration, saved workspace/tab layout (`config/session.json`), and state
survive container replacement. Running pane processes do not; Herdr restores its
saved layout when the server next starts.

`HERDR_SOCKET_PATH` points to `~/.local/run/herdr/herdr.sock` inside the container;
Herdr derives `herdr-client.sock` beside it. These temporary sockets must stay off
the host bind mount because Docker Desktop does not support their socket
operations. Existing sockets/logs under `/state/herdr/config` can be left alone;
the socket override ignores the old sockets.

Herdr 0.9.5's explicit named sessions (`--session` / `session attach`) bypass the
socket override, and live server handoff also uses the config directory. Avoid
those features with Docker Desktop host-backed state; use the default session
with multiple workspaces, and stop/restart rather than live handoff.

Pi integrations refresh at startup; the skill lives at `~/.agents/skills/herdr`.
Use Pi's `/reload` after updates.

For version updates, see [Updating tools and extensions](../README.md#updating-tools-and-extensions).
