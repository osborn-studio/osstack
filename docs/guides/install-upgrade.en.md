# Install and upgrade OSStack

[中文](install-upgrade.md) · [Documentation index](../README.md) · [README](../../README.md)

## Release status

npm is the source of truth for the current version: `npm view @osstack/cli version`. The repository README's version is updated with every release. If you are starting from scratch, read the [getting-started guide for colleagues](team-onboarding.en.md) first.

## Install or update the CLI

On each target host (Node.js 22 or 24), run:

```sh
node --version
npm view @osstack/cli version --registry=https://registry.npmjs.org/
npm install -g @osstack/cli@latest --registry=https://registry.npmjs.org/
command -v osstack
osstack --version
osstack --help
```

Expected version: the one `npm view @osstack/cli version` prints. To pin a version, replace `@latest` with it. An npm installation updates only that npm prefix. Codex and Claude Code must resolve the updated executable through their own shell PATH. If they report an old version, check `command -v osstack` in their execution environment. Do not assume a CLI update restarted an existing daemon.

The first time this host uses the default home `~/.osstack`, run `osstack serve --install` once (add `--no-load` to skip launchd). It writes the role declaration the daemon needs to use the default home; plain `osstack serve` exits with code 78 and prints this command. Upgrading with `npm install -g` deletes the declaration, so run `osstack serve --install` again afterwards; `osstack upgrade` keeps it.

Check the commands you need:

```sh
osstack scout --help
osstack worker --help
osstack sources --help
osstack remote-home --help
osstack follow-up-delivery --help
osstack homes --help
```

If a just-published package returns 404, wait for registry metadata and tarballs to become available, then retry installation. Do not republish the same version to fix a read delay.

## Validate your environment

From the intended project, run `osstack doctor --workspace .` and review its findings. Run `osstack loop doctor --workspace . --json` for Loop prerequisites. A passing help command proves the CLI entry point exists; it does not prove host integration is configured.

Before replacing a production service, record its executable path, version, serving home and service manager configuration. Preserve a recoverable database backup. Use the deployment procedure for that host. Package downgrade alone does not reverse database migrations. The npm release did not upgrade remote servers.

For a development checkout or isolated experiment, create a separate home. Never point a development CLI at the production database:

```sh
export OSSTACK_SCRATCH_ROOT="${OSSTACK_SCRATCH_ROOT:-${TMPDIR:-/tmp}/osstack}"
mkdir -p "$OSSTACK_SCRATCH_ROOT/runtime"
export OSSTACK_HOME="$(mktemp -d "$OSSTACK_SCRATCH_ROOT/runtime/verify-home-XXXXXX")"
chmod 700 "$OSSTACK_HOME"
```

## Live qualification still required

| Integration | Check before production use |
|---|---|
| GitHub delivery | Use a sandbox repository to verify target/body normalization and delivery receipts. |
| Remote homes | Test both hosts, pinned SSH access, disconnects and unknown-result reconciliation. |
| Worker viewers | Test the configured tmux/cmux viewer and grant-bound output access. |
| Managed upgrades | Verify the launchd installation, artifact/plan digests and recovery after interruption or power loss. |
| Live models | Verify provider login, availability, holdout evaluation, billing and process termination. |
| External follow-up delivery | Verify the host transport, exact target and signed authorization. Reconcile unknown results before any resend. |

Graph delivery remains artifact-only. This release is available to install, but these unqualified integrations are not a blanket approval for production deployment. See the [Firstmate guide](firstmate-commands.en.md) for command boundaries and the [delivery ledger](../reports/2026-10-24-firstmate-capability-completion-ledger.md) for capability evidence.
