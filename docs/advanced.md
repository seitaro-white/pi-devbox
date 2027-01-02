# Advanced setup and technical details

Detailed configuration, operations and maintenance notes moved out of the [README](../README.md).

## Image guidance

The image includes `/AGENTS.md` and a `pi-box` skill with environment
and service instructions. Replacing the image updates these without changing
personal Pi settings; use `/reload` in existing Pi sessions. uv Python/tool
installs persist in `/state/uv`.

## Git setup

Configure your Git identity inside the container and clone projects into `/workspace`. Git settings and HTTPS credentials persist in `/state/git`; host Git configuration and SSH keys are not mounted automatically.

Use `gh` for GitHub PRs, issues and checks. Set `GH_TOKEN` (a GitHub personal
access token) in `.env`; Compose passes it into the container on `make up`, so it
is available in every session. Check with `gh auth status`. Run `gh auth setup-git`
once so `git push` over HTTPS uses the same token. The container has no `ssh`
client, so keep remotes on HTTPS. CLI config persists in `/state/git/gh`.

## Cloud tools

Google Cloud CLI and Terraform are image-owned; see [tool updates](#updating-tools-and-extensions).
Authenticate inside the container with `gcloud auth login --no-launch-browser` and, for Terraform's Google
provider, `gcloud auth application-default login --no-launch-browser`. Credentials
are never baked into the image. Keep Terraform projects and state in `/workspace`;
prefer a remote state backend for shared infrastructure.

## Storage

`STATE_DIR` defaults to `${HOME}/pi-box-data/state` on the host. Keep it private
(mode 0700 suggested): it contains login tokens and credentials. Create it before
starting Compose; on Linux, Docker otherwise creates it owned by root. Set
`PI_BOX_UID`/`PI_BOX_GID` to your host's `id -u`/`id -g` before building on Linux;
Docker Desktop does not need these overrides.

`/workspace` stays in a named volume unless `WORKSPACE_DIR` is set to a host
path. On macOS Docker Desktop, bind mounts can be 10–20× slower for metadata-heavy
operations, so the volume is the default. For GUI access, use VS Code's
"Attach to Running Container", or keep a separate host clone.

## Docker Sandboxes

An optional mountless micro-VM deployment (tested on Apple Silicon macOS) uses native
`sbx env` commands and [`sbxenv.yaml`](../sbxenv.yaml). See the
[sandbox guide](sandboxes.md) for setup, login and storage options.
Internal storage survives stop/start, but not sandbox deletion.

## Web development and browser access

Compose publishes ports **5173–5182** on host loopback. Check `ss -ltnp`, choose
a free port, and bind to **`0.0.0.0`** with automatic port fallback disabled.

For Vite, set the project's dev script (using 5173 as an example):

```json
{
  "scripts": {
    "dev": "vite --host 0.0.0.0 --port 5173 --strictPort"
  }
}
```

Run `npm run dev`. Pi's optional Browserless browser visits
**`http://pi-box:5173`**; your host browser needs no sidecar.

Use the selected port in both URLs. To remap the ten host ports, set
`DEV_PORTS=15173-15182` in `.env` and run `make up` (ends sessions if Pi is recreated).
Container ports stay 5173–5182.

For remote viewing, run on your client machine:

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:5173:127.0.0.1:5173 your-mac-ssh-alias
```

Visit `http://localhost:5173` while the tunnel is open. Repeat `-L` for additional
ports; use the mapped host port as the destination if you changed `DEV_PORTS`.

## Optional services: PostgreSQL

Optional services are added through Compose overlays. PostgreSQL is included as an example; select it in your private `.env`:

```dotenv
COMPOSE_FILE=compose.yaml:compose.postgres.yaml
POSTGRES_PASSWORD='your-private-password'
```

Run `make up` to build and start the selected services. Pi connects to `postgres:5432` using the supplied `PG*` environment variables; no database port is published to the host. It has database administrator access, so keep this separate from production data. PostgreSQL has its own persistent volume; changing `.env` does not rotate an existing database password.

Combine overlays by appending their filenames to `COMPOSE_FILE`. Stop a sidecar
before removing its overlay; deselecting it alone leaves the container running.

## Optional services: Browserless Chromium

Select the browser overlay in your private `.env`:

```dotenv
COMPOSE_FILE=compose.yaml:compose.browserless.yaml
BROWSER_TOKEN='your-own-strong-private-token'
```

Run `chmod 600 .env` and `make up`. Pi receives `BROWSER_CDP_URL` and
`BROWSER_TOKEN`. See the [Browserless guide](browserless.md) for a client
example and licensing/security details.

## Optional services: Phoenix tracing

Select Phoenix in your private `.env`:

```dotenv
COMPOSE_FILE=compose.yaml:compose.phoenix.yaml
```

Run `make up`, then follow the [Phoenix guide](phoenix.md) to install and
configure `pi-otel`. The UI is at `http://localhost:6006`; traces persist in SQLite.
**Full-content traces can retain prompts, code, tool results and secrets.**

## Tailscale

Tailscale can provide private access to the Docker host or VM. Run it on the host and client, SSH to the host over your tailnet, then run `docker compose exec -it pi-box bash -l` from the repository directory and manage sessions yourself.

The host must remain awake and online.

## Updating tools and extensions

Bundled Pi and extension versions are pinned in [`container/package.json`](container/package.json), except personal skills, which follow `main` at build time. `make versions` checks the npm pins against registry versions without changing anything, and labels Git commit pins without checking upstream. Update Git packages by replacing their full commit hashes in the manifest.

Ruff, ty, Herdr, Herdr Core, Hunk, gcloud and Terraform are pinned in
[`container/mise.toml`](../container/mise.toml). After editing a version, run the
following inside Pi-box (or on Linux x64/arm64) and commit the updated manifest and
lockfile (Linux amd64/arm64 URLs and checksums):

```sh
make lock-tools
```

The target runs `scripts/lock-tools.sh`, which downloads the build's pinned mise
release, verifies its SHA-256 checksum, and removes the download and temporary
state on exit. It needs no Docker socket or installed mise.

Bundled tools run directly from `/usr/local/bin`; mise is only in the tools build
stage, not the final images. Tool, npm and personal-skill installs have separate
build stages; the tools stage caches installed versions and downloads per architecture.

To change bundled packages, edit the manifest, regenerate the derived registrations with `container/prepare-runtime.mjs`, and refresh the npm lockfile. Commit those changes together, then rebuild and recreate the container (`make up`). Replacing the container ends running sessions, so finish active work first.

Rebuilds retain persistent Pi settings, credentials and user-installed packages. Image-managed extension registrations are reconciled at startup; rebuilding does not reset your personal configuration.

## Testing

`npm test` runs the small Docker-free suite for initialization and runtime-manifest consistency. `npm run test:integration` runs disposable Docker acceptance against prebuilt base, recommended and sandbox images, including Compose persistence, PostgreSQL and Browserless. Phoenix and live sandbox checks are explicitly opt-in.

See [the test guide](../tests/README.md) for image-build commands, suite selection and cleanup behaviour. CI uses the same acceptance runner on AMD64 and ARM64.

## Language servers

Pi and TTT use language servers for different jobs.

| Language | Pi (`pi-lsp`, diagnostics for the agent) | TTT (navigation, completion, hover) |
| --- | --- | --- |
| Python | Ruff (lint) and ty (types) | ty |
| JS/TS | Biome (lint) and `typescript-language-server` (types) | `typescript-language-server` |

- **Pi:** the image seeds `pi-lsp.json` into Pi's state directory on first start, only when it is absent. A custom `pi-lsp.json` replaces pi-lsp's built-in catalog, so the seeded file lists Ruff, ty, Biome and `typescript-language-server` explicitly; other built-in servers (Rust, Go and so on) are not included, and their toolchains are not in the image. Existing `pi-lsp.json` files are never modified: add `{"typescript":{"command":["typescript-language-server","--stdio"],"extensions":[".js",".jsx",".ts",".tsx"]}}` to yours to match. `/lsp` shows command availability.
- **TTT:** the image ships `~/.config/ttt/settings.json` with the One Dark theme, Nerd Font icons (needs a Nerd Font in your terminal) and `lsp.servers` for ty and `typescript-language-server`. TTT runs one server per language, so linting stays with Pi. An existing settings file is replaced when the container is rebuilt; copy the `lsp` block from `container/defaults/ttt-settings.json` if you keep your own.
- **Versions:** `typescript-language-server` and `typescript@6` are pinned in `container/package.json`. The server does not work with TypeScript 7.

## Bundled skills: build details

The personal skills are fetched from `main` on each recommended or sandbox image build, independently of npm and its lockfile. Docker's BuildKit Git `ADD` resolves the branch on each build and reuses the cached contents only when the commit is unchanged. Use `make up` to rebuild and replace the Compose container; restarting an existing container does not update its skills. No startup pulls or runtime GitHub access are needed.

The `pi-calm` repository remains pinned to a full Git commit. Both repositories must be public for credential-free builds. No GitHub token is baked into the image.

### Edit personal skills without rebuilding

In the deltabox `pi-devbox` checkout, add this to the host `.env` next to `compose.yaml`:

```dotenv
PI_BOX_PERSONAL_SKILLS_DIR=/workspace/personal-agent-skills
```

Use the checkout's **path inside the container**, not its host path. Make sure the checkout (including `package.json`) exists under `/workspace` before replacing the container. Run `make build` once to get an image with this option, then `make replace` to apply it. Replacement ends active Pi sessions.

Pi-box registers that checkout instead of the bundled copy; you don't need to add it to Pi's settings. Save local edits (or `git pull` in the checkout for remote changes), then run `/reload` in Pi. Changes to agent launch prompts apply when you launch a new agent session. Remove the setting from `.env` and run `make replace` to restore the bundled copy; that does not delete your checkout.
