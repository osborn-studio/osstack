# Getting started with osstack (for colleagues)

[中文](team-onboarding.md) · [Docs index](../README.md) · [Installation and upgrade](install-upgrade.en.md)

This guide is for colleagues in `osborn-studio`: install osstack on your own Mac, start the local daemon, use it day to day and upgrade it. The org self-loop, which opens and merges fix PRs on organization repositories, runs on the owner's serving host. You do not install it on your machine; see section 8.

## 1. What you need

| Tier | Requirement | Used for |
|---|---|---|
| Base (required) | macOS; Node.js 22 or 24 (`engines` minimum is 20; CI tests 22 and 24); npm; git | Installing the CLI and running the local daemon (registered with launchd) |
| GitHub | `gh` signed in: `gh auth status` | Commands that read PRs, CI status and other GitHub data |
| Agents (as needed) | Each agent you want to use, installed and signed in, e.g. Codex CLI, Claude Code, Kimi | `osstack` calls them; it does not store their credentials |

Not needed: Docker, any GitHub App private key, or access to the serving host.

## 2. Install

```bash
npm install -g @osstack/cli@latest
osstack --version
```

If npm mentions `allow-scripts` and `osstack` then fails to load `better-sqlite3`, npm skipped the native build. Reinstall:

```bash
npm install -g @osstack/cli@latest --allow-scripts=better-sqlite3,protobufjs
```

## 3. Start the daemon for the first time

```bash
osstack serve --install
osstack status
```

`serve --install` does two things. It writes a role declaration, `control-plane.json`, beside the installed CLI, which allows this installation to use the default home `~/.osstack`. Then it registers the daemon as the launchd service `ai.osstack.daemon`. After that, `osstack status` should show the daemon running.

Without launchd:

```bash
osstack serve --install --no-load
osstack serve
```

The first command only writes the role declaration and the plist; it does not call `launchctl`. The second runs the daemon in the foreground until you close the terminal.

**Why plain `osstack serve` is refused:** on 2026-07-18 a development build opened the serving database and migrated its schema. Since then, a program without a role declaration may not use the default home. Plain `osstack serve` exits with code 78 and prints the command above.

## 4. Check your setup

In your project directory:

```bash
osstack doctor --workspace .
osstack loop doctor --workspace . --json
```

Read each line. An agent you have not installed or signed in to shows as `[warn]`; ignore it if you do not use that agent. Working help commands only show that the CLI is installed, not that agents or GitHub are configured.

## 5. Everyday use

Start here:

- Choose a command by task: [Command reference](command-reference.en.md)
- Loop: `osstack loop enqueue "Run local checks" --capability code.test`, then `osstack loop run --source task_queue --auto-agent --verify "pnpm test"`
- Examples: `osstack examples`

Data and logs live in `~/.osstack` (logs in `~/.osstack/logs`). When you report a problem, include `osstack --version`, the output of `osstack doctor --workspace .` and the relevant logs.

## 6. Upgrade

Prefer osstack's own upgrade command. It keeps the role declaration and restarts the daemon:

```bash
osstack upgrade --dry-run
osstack upgrade
```

If you upgrade with `npm install -g @osstack/cli@latest` instead, npm replaces the whole installation directory and the role declaration goes with it. The daemon then refuses to start and says "The role file was removed by a package upgrade". Run once more:

```bash
osstack serve --install
```

## 7. Don't

- Don't use a development build from the osstack source repository (`packages/cli/dist/bin.js`) with the default home `~/.osstack`. When you work on osstack itself, give each workspace its own `OSSTACK_HOME`; see [Installation and upgrade](install-upgrade.en.md).
- Don't put tokens or private keys in a repository or a commit.
- `osstack mission`, `bridge` and the merge commands run only on the serving host. You do not need to configure them on your machine.

## 8. The org self-loop and your repository

The org self-loop runs on the owner's serving host. It finds CI failures, opens fix PRs, and after verification and approval the merge App merges them. Today it covers only `osstack`, `osbornalpha` and the sandbox repository.

To connect your repository, talk to the owner. After that, your part is to review fix PRs on your repository: request changes or approve. Once you are registered as a counted approver for that repository, your approval counts toward the merge. You never sign in to the serving host or receive any key. The design is in `docs/design/2026-11-30-team-org-self-loop.md`.

## 9. Uninstall

```bash
osstack serve --uninstall
npm uninstall -g @osstack/cli
```

`~/.osstack` holds your local data. Delete it by hand only when you are sure you no longer need it.
