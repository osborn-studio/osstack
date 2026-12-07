# Kanban board

The daemon keeps a kanban board that users drive from the CLI and that chat relays subscribe to. Cards move through `triage|todo|ready|running|blocked|done|archived`, and every change is an event a relay can drain.

## Sub-features

- `kanban-create` creates a card in `triage` with optional priority and assignee.
- `kanban-move` moves a card between statuses.
- `kanban-comment` adds a comment to a card.
- `kanban-board` shows columns and cards (`--archived` includes archived).
- `kanban-subscribe` records a chat subscription for a card.
- `kanban-events` drains card events since an id.
- `kanban-missing` rejects unknown card ids.
- `kanban-cockpit` the card shows in the cockpit `#board`.
- `kanban-help` `kanban --help` / `-h` (bare, or anywhere after a subcommand such as `kanban create <title> -h`) prints the kanban usage and exits `0` with no daemon call and no card (#601).
- `kanban-create-invalid` `kanban create` with an unknown or repeated flag, a flag missing its value, or a non-integer `--priority` exits `2`, prints `osstack kanban: <reason>` plus the usage on stderr, and creates no card (#601).

## How to get to it (user POV)

- Run `osstack kanban create|move|comment|board|subscribe|events ...` in a terminal (daemon required).
- Run `osstack kanban --help` (or `-h`) for the usage.
- Open the cockpit at `/dashboard` and look at `KANBAN BOARD`.

## Driving it with verify-osstack.sh

Preconditions:

- Doctor healthy; the board is empty (`kanban board` shows `0 cards`).

- **Create.** Run `$V cli create -- kanban create "Verify card" --priority 1 --assignee codex-cli`. Exit `0`; stdout `created card_<id>: Verify card`. Save the id as `C`.
- **Board.** Run `$V cli board-1 -- kanban board`. Stdout `Board: default  (1 cards, ...)` and `TRIAGE (1)` lists `C  Verify card  [P1 · codex-cli]`.
- **Move.** Run `$V cli move -- kanban move "$C" running`. Stdout `<C> → running`. `kanban board` now lists it under `RUNNING (1)`.
- **Comment.** Run `$V cli comment -- kanban comment "$C" "verification note"`. Stdout `commented on <C>`.
- **Subscribe.** Run `$V cli subscribe -- kanban subscribe "$C" telegram 12345`. Exit `0`; stdout `subscribed telegram:12345 to <C>`.
- **Events.** Run `$V cli events -- kanban events --since 0`. JSON `events[]` has, in order, `created` (`status: triage`), `moved` (`from: triage, to: running, actor: cli`), `commented` (`body: verification note`), all with `card_id == C`. Subscribing adds no event.
- **Missing card.** Run `$V cli move-missing -- kanban move card_nosuch done`. Exit `1`; stderr `Kanban card not found: card_nosuch`.
- **Help.** Run `$V cli kanban-help -- kanban --help` and `$V cli kanban-create-h -- kanban create "Help card" -h`. Each exits `0`, stderr is empty, and stdout is exactly the usage (`Usage:`, the six `osstack kanban board|create|move|comment|subscribe|events` lines, the status list, `events drains the pending card events. The daemon must be running.`, `-h, --help prints this help.`).
- **Invalid create flags.** Run `$V cli kanban-bad-flag -- kanban create "Bad card" --color red`, `$V cli kanban-bad-prio -- kanban create "Bad card" --priority high`, and `$V cli kanban-no-assignee -- kanban create "Bad card" --assignee`. Each exits `2`, stdout is empty, and stderr is `osstack kanban: unknown flag --color`, `osstack kanban: --priority requires an integer`, or `osstack kanban: --assignee requires a value`, then the same usage. `kanban board` afterwards still shows only `C` (`(1 cards`) and neither `Help card` nor `Bad card`.
- **Cockpit.** Run `$V screenshot kanban /dashboard "Verify card"`. Exit `0`; `ui/kanban.text.txt` contains `Verify card`; `ui/kanban.api-dashboard.json` `.board.columns[]` has the card under `running`.

## Gotchas

- Every kanban command except help needs the daemon; without it the CLI prints `daemon not running (socket: ...)` and exits `1`. This is a precondition failure, not a kanban bug.
- `--help`/`-h` anywhere in the arguments wins over the subcommand (since #601; before, `kanban --help` printed `unknown kanban subcommand`). Bare `kanban` and `kanban help` print the same usage.
- `kanban create` treats every word starting with `--` as a flag; only `--priority` and `--assignee` are accepted, so a title word like `--wip` is refused with exit `2`.
- Card ids are random (`card_<8 hex>`). Parse them from the `create` stdout; do not hard-code.
- `kanban events` payloads are JSON strings inside JSON; parse twice.
- `subscribe` records state only. No message is sent anywhere; there is no built-in Telegram/Feishu transport in this repo.
