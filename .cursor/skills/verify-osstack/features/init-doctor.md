# Project init and doctor

A new user scaffolds the OSBORN project layout with `osstack init` and asks `osstack doctor` whether the workspace, task queue, loop state, and agents are ready, with next steps. The same CLI prints `init` and `upgrade` help, and refuses unexpected `init` arguments and invalid upgrade flags, without writing anything or discovering a deployed home.

## Sub-features

- `init-scaffold` creates `.agent/PROJECT_CONTEXT.md`, `AGENTS.md`, `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/SPRINTS.md`, `tasks/`.
- `init-idempotent` a second `init` prints `skipped <path> (already exists)` and does not overwrite files.
- `init-help` `init --help` / `init <dir> -h` print the init usage and exit `0` without creating the directory (#601).
- `init-invalid` a flag (e.g. `--force`) or a second positional argument exits `2` with `osstack init: unexpected argument <arg>` plus the usage on stderr, and writes nothing (#601).
- `doctor-workspace` `doctor --workspace P --json` reports `ok` and per-check status (`workspace`, `task_queue`, `state_file`, ...).
- `doctor-daemon` `doctor --daemon` also checks the daemon over the socket.
- `config-doctor` `osstack config doctor` lists which agent CLIs are installed.
- `upgrade-help` `upgrade --help` and `upgrade -h` print the upgrade help and exit 0 with no writes. Arguments are parsed before any deployed-home discovery (#598).
- `upgrade-invalid` unknown or repeated flags, and a missing or invalid `--channel`, print the help on stderr and exit 2, also with no writes.

## How to get to it (user POV)

- Run `osstack init [dir]` in a terminal (`osstack init --help` for the usage).
- Run `osstack doctor [--workspace P] [--daemon] [--json]`.
- Run `osstack config doctor`.
- Run `osstack upgrade --help` or `osstack upgrade -h`. Never run a bare `osstack upgrade`, `--dry-run`, or `--auto` here (those discover the deployed home).

## Driving it with verify-osstack.sh

Preconditions:

- Doctor healthy (only needed for `--daemon`). A fresh directory: `D=/tmp/osstack-verify/$RUN_ID/workspaces/init; mkdir -p "$D"` (or `D=$($V workspace init)` for a git repo).

- **Init.** Run `$V cli init -- init "$D"`. Exit `0`; stdout lists `created  <D>/AGENTS.md` and the other scaffold files; `ls -a "$D"` shows `.agent AGENTS.md docs tasks`.
- **Init again.** Edit `$D/AGENTS.md` (append a line), run `$V cli init-2 -- init "$D"`. Stdout lists `skipped ... (already exists)` per file; the appended line is still present.
- **Init help.** With `D2=/tmp/osstack-verify/$RUN_ID/workspaces/init-help` (not created), run `$V cli init-help -- init --help` and `$V cli init-h -- init "$D2" -h`. Each exits `0`, stderr is empty, stdout is exactly `Usage: osstack init [dir]` / `Create the OSBORN project layout in dir (default: the current directory).` / `Existing files are kept. -h, --help prints this help.`, and `$D2` still does not exist.
- **Init unexpected args.** Run `$V cli init-extra -- init "$D2" extra` and `$V cli init-force -- init "$D2" --force`. Each exits `2`, stdout is empty, stderr is `osstack init: unexpected argument extra` (or `--force`) followed by the same usage, and `$D2` still does not exist.
- **Doctor.** Run `$V cli doctor -- doctor --workspace "$D" --json`. Exit `0`; JSON `ok: true`, `loop.daemon_checked: false`, `loop.checks[]` ids `workspace, task_queue, state_file, git, agent_instructions, protected_config`. On a fresh non-git dir observed `state_file`, `git`, `protected_config` = `warn` ("loop state file will be created after the first run", "workspace is not a git worktree", "could not check protected config file status"). Report warnings; do not edit files to make them pass.
- **Doctor with daemon.** Run `$V cli doctor-daemon -- doctor --workspace "$D" --daemon --json`. Exit `0`; `loop.daemon_checked` is `true` and `loop.socket_path` equals `$OSSTACK_SOCKET`.
- **Portable CI subset.** Run `OSSTACK_SCRATCH_ROOT=/tmp/osstack-verify/$RUN_ID/portable node scripts/verify-portable-cli.mjs` (create the dir first; no daemon needed). Exit `0`; the one-line JSON has `inputs` (`script_sha256`, `cli_sha256`) and a `checks[]` array whose ids `init_scaffold`, `init_idempotent`, `doctor_reports_ok` are all `pass: true`; the `warnings: ["state_file","git","protected_config"]` list sits on the `doctor_reports_ok` entry, not at the top level. This is the CI job `verify-portable-cli` (#460), a fixed subset of the Init / Init again / Doctor recipes above; it deletes its own scratch dir.
- **Agents.** Run `$V cli config-doctor -- config doctor`. Exit `0`; output starts `Osstack doctor — agent availability on this machine` and lists each adapter with `✓`/`✗`, a reason, and roles. On a box without agent CLIs or credentials they show `✗ ... unavailable`; that is the expected observation. It reads `~/.codex` and env vars but writes nothing.
- **Upgrade help.** Snapshot the scratch home file list, then run `$V cli upgrade-help -- upgrade --help` and `$V cli upgrade-h -- upgrade -h`. Each exits `0`, stdout is exactly the `UPGRADE_HELP` text from `packages/cli/src/upgrade.ts` (Usage / npm-global CLI / release-pinned launchd / `--channel` / `--dry-run` / `--auto` / `-h, --help`), and stderr is empty. The scratch home gains no new paths (existing files such as `state.db` may change size while the daemon is running).
- **Upgrade invalid args.** Run `$V cli upgrade-unknown -- upgrade --no-such`, `$V cli upgrade-repeat -- upgrade --dry-run --dry-run`, and `$V cli upgrade-channel -- upgrade --channel`. Each exits `2`, stdout is empty, and stderr starts with `osstack upgrade: unknown argument --no-such`, `osstack upgrade: repeated flag --dry-run`, or `osstack upgrade: --channel requires a valid tag` respectively, then the same help text. The scratch home still gains no new paths. Do not run `upgrade`, `upgrade --dry-run`, or `upgrade --auto` in this harness: after a valid parse they read the deployed plist and may contact the registry or touch the real home.

## Gotchas

- `config init`, `config use`, `config bind`, `config set` write `$OSSTACK_HOME/config.yaml`-style state; with the scratch home that is safe, with the default home it is not. Never run them without the helper env.
- `doctor` reads the workspace; a workspace that has already run `deliver` has `LOOP-STATE.json` and reports `state_file` ok, a fresh one may not.
- `scripts/verify-portable-cli.mjs` hard-codes the scaffold file list, the `created  `/`skipped  ` stdout prefixes and the doctor check ids/statuses from this file, and CI pins it as a repairable job. If those observations change, both this file and that script drift together; report the mismatch instead of editing the script (it is product CI, outside this skill).
- `init` targets the given dir; with no argument it scaffolds the current directory — never run it bare from the repo root. Since #601 any flag other than `-h`/`--help` and any second argument are refused (exit `2`) before writing, but a single stray word is still taken as the target dir.
- `upgrade --help`/`-h` and invalid flags return before any deployed-home discovery (#598). `upgrade`, `upgrade --dry-run`, and `upgrade --auto` read the launchd plist and may contact the npm registry or rewrite the installed CLI — never run them in this harness.
