# @osstack/loop

## 0.24.1

### Patch Changes

- ee78e35: Point release commands and generated project instructions at the organization repository. Require an explicit command for enabled skill publishing and record a missing command in publish evidence.

## 0.24.0

### Minor Changes

- 382b4a4: Carry loop budget usage and the consecutive no-progress streak across restarts. A successful cycle resets the streak. Debit each admitted cycle before work and stop before discovery when a limit is already reached. Daemon sessions report cumulative loop usage. Use `osstack loop run --reset-budget` with a budget flag to reset usage while keeping lifetime metrics and task history.
- 4c55006: Warn once per loop, execution adapter, and configured token or cost cap when a task lacks the corresponding usage. Persist the warning in budget status and include it in loop reports and daemon sessions.

### Patch Changes

- 3f0335d: Preserve invalid implementation deviation declarations as a distinct verifier report issue. Keep valid entries, count invalid entries, and carry the report issue into iteration feedback without treating it as work failure.

  Do not change code-fence handling for echoed declaration examples (review item 6).
  Do not change mixed-kind problem merging or severity filtering (review item 8).

- 54242af: Add explicit foreground command-loop recovery with durable run and process receipts, preserved workspace evidence, and guarded exact-owner release. Allow contained descendants to drain before classifying a leader-exit failure. Recovery refuses absent or ambiguous producer evidence and does not use graph recovery authority.
- c92634e: Retry failed deterministic checks through normal loop iteration when the builder report is invalid.
- f82e9bb: Count forward clock steps toward each loop run's runtime budget. Clamp cycle and task durations to zero when the clock moves backwards.
- 7cb74a2: Derive git diff discovery IDs from the relative path, index blob, and worktree blob. Moving HEAD, changing diff settings, or moving the clone no longer changes an unchanged task ID. Queue items without an explicit ID now derive one from their relative file path and normalized content. Duplicate IDs within a cycle keep the first input task or source item and appear in discovery counts.

  Completed IDs, including escalated tasks, remain skipped while their content is unchanged. The discovery report counts skipped escalated IDs. Change the content or run with `skipCompletedTasks: false` to retry them. Stale `in_progress` entries no longer block discovery and are cleared after a cycle.

  Old random IDs do not match the new IDs, so currently dirty files are each discovered once after upgrading. Partial staging changes the unstaged content and creates a new ID. Fully staged changes remain outside `git_diff` discovery.

- f705734: Separate invalid reports from failed work. Repair builder and reviewer reports in the original adapter session up to twice, with budget accounting and repair events. Retain the candidate and deterministic evidence when a report cannot be repaired. Add report continuations for Claude Code and Codex CLI.
- Updated dependencies [fe93099]
- Updated dependencies [0f006ea]
- Updated dependencies [4b9bef0]
- Updated dependencies [4c1cd4f]
- Updated dependencies [4845be0]
- Updated dependencies [0329eb8]
- Updated dependencies [fb32543]
- Updated dependencies [8f5d406]
- Updated dependencies [21a14a2]
- Updated dependencies [e4c33d0]
- Updated dependencies [cafadc1]
- Updated dependencies [ccef9bb]
- Updated dependencies [64013bc]
- Updated dependencies [5ccc9a9]
- Updated dependencies [441d2a4]
- Updated dependencies [bb2b974]
- Updated dependencies [076159d]
- Updated dependencies [fb6a68d]
- Updated dependencies [cb88ea7]
- Updated dependencies [5872af0]
- Updated dependencies [e6989bd]
- Updated dependencies [3f0335d]
- Updated dependencies [56bbe00]
- Updated dependencies [2e1aafe]
- Updated dependencies [11de269]
- Updated dependencies [20054f1]
- Updated dependencies [bf56422]
- Updated dependencies [c6ca824]
- Updated dependencies [a51e4ab]
- Updated dependencies [739ec15]
- Updated dependencies [b25a3d1]
- Updated dependencies [02ca6fa]
- Updated dependencies [02c924c]
- Updated dependencies [0a33332]
- Updated dependencies [51fe843]
- Updated dependencies [18fe8b1]
- Updated dependencies [eb83ad2]
- Updated dependencies [f7300e2]
- Updated dependencies [51cb414]
- Updated dependencies [4e166b0]
- Updated dependencies [20b68a5]
- Updated dependencies [d8ed7e7]
- Updated dependencies [85320e6]
- Updated dependencies [54242af]
- Updated dependencies [f541605]
- Updated dependencies [32726b6]
- Updated dependencies [ffad736]
- Updated dependencies [05588bd]
- Updated dependencies [2f38dae]
- Updated dependencies [f705734]
- Updated dependencies [24db9db]
- Updated dependencies [f4bb7a8]
- Updated dependencies [d31adac]
- Updated dependencies [868c4a4]
- Updated dependencies [203df2d]
- Updated dependencies [4827af6]
- Updated dependencies [e77f4b6]
- Updated dependencies [1b768b8]
- Updated dependencies [8e8a8fc]
- Updated dependencies [fbabc02]
- Updated dependencies [1316b35]
- Updated dependencies [90130ea]
- Updated dependencies [32bd440]
- Updated dependencies [8dc4976]
- Updated dependencies [49d9a17]
- Updated dependencies [bf14202]
  - @osstack/core@0.24.0
  - @osstack/github@0.24.0
  - @osstack/protocol@0.24.0
  - @osstack/agents@0.24.0
  - @osstack/hermes-adapter@0.24.0
  - @osstack/autonomy@0.24.0

## 0.23.0

### Minor Changes

- f740da8: **Behavior change — Loop no longer lands isolated-worktree work locally by default (D7), and never loses executor-made commits (D6).**

  - `osstack loop run --worktree` and `osstack deliver --worktree` used to fast-forward whatever branch the main checkout had checked out after a successful task. They now commit the verified tree on the kept `osstack/loop/...` task branch and report it (`loop.worktree.preserved`, reason `local_landing_disabled`; `worktree_commit` and `worktree_branch_preserved: true` in the completed task). Nothing in the main checkout changes, which keeps unattended/factory runs on controlled PR delivery (humans merge main).
  - Local landing is an explicit, attended opt-in: `--land-branch <B>` (requires `--worktree`; `deliver` only with `--autonomy legacy`) or `LoopRunOptions.localLanding = { targetBranch }`. It lands only the accepted commit and is refused unless the main checkout has `<B>` checked out. Daemon-managed loops (`loop start`, `loop run --daemon`) do not offer it. A `CandidatePolicy` implies its own `branch` as the target. To keep the old behavior, add `--land-branch <current branch>`.
  - `--govern` combined with `--worktree` now requires `--land-branch`, because legacy governance scans the main checkout and would otherwise pass without seeing the candidate.
  - `mergeWorktree(handle, { expectedCommit, targetBranch })` now requires both options and also refuses when the accepted commit is not the single commit on top of the worktree's recorded start.
  - `createWorktree` records `startCommit`. When the executor ran `git commit` itself, `commitWorktreeChanges` reports `executorCommitted` (with the branch tip as `commit` on a clean tree); the Loop preserves that branch (reason `executor_commits`) and refuses to land it, because review evidence was collected against the worktree HEAD. `cleanupWorktree` returns `{ branchRemoved }` and never deletes a branch whose tip is not the start commit or already contained in HEAD or another ref, including during orphan cleanup.
  - Reports and proof packs accept the new `preserved` worktree status (a commit is required).
  - `--goal` combined with `--worktree` (and `LoopRunOptions.goalCommand` with `useWorktree`) now requires local landing (`WORKTREE_GOAL_REQUIRES_LOCAL_LANDING`), because the goal command runs in the main checkout and would never observe work kept on the task branch. Daemon-managed `loop start --worktree --goal` sessions are refused for the same reason.

### Patch Changes

- c310d51: Preserve exact file paths in Git diff discovery so long paths resolve to the changed file. Keep line-count priorities and skip binary records.
- 41a1b0a: Pin isolated-worktree landing to the accepted commit. `mergeWorktree` accepts `{ expectedCommit }` (a full commit id), refuses when the task branch no longer points at it, and fast-forwards that exact object instead of the movable branch name. The loop passes the commit it made from the verified tree, so commits added to the task branch after acceptance cannot land.
- e93d640: Keep an isolated loop worktree when Git cannot commit its verified changes. A Git error while staging or committing is now treated as an unavailable proof rather than "no changes": the run still fails, but cleanup no longer force-removes the only copy of the verified work.
- Updated dependencies [95534c7]
- Updated dependencies [12de1f7]
- Updated dependencies [1372ecd]
- Updated dependencies [85e19da]
- Updated dependencies [eb35fbb]
- Updated dependencies [9d54cfd]
- Updated dependencies [540cd7a]
- Updated dependencies [1e6eeb9]
- Updated dependencies [ca24452]
- Updated dependencies [d5eea3e]
- Updated dependencies [3a5d523]
- Updated dependencies [5b3400e]
- Updated dependencies [0d9dca7]
- Updated dependencies [6a3e760]
- Updated dependencies [b103f62]
- Updated dependencies [e6d316e]
- Updated dependencies [936aced]
- Updated dependencies [bda3942]
- Updated dependencies [f740da8]
- Updated dependencies [d26c920]
- Updated dependencies [41a1b0a]
- Updated dependencies [2f9d33a]
- Updated dependencies [13bfb45]
- Updated dependencies [b5f2f93]
- Updated dependencies [7939a10]
  - @osstack/core@0.23.0
  - @osstack/protocol@0.23.0
  - @osstack/github@0.23.0
  - @osstack/agents@0.23.0
  - @osstack/governance@0.23.0
  - @osstack/autonomy@0.23.0
  - @osstack/hermes-adapter@0.23.0

## 0.22.0

### Minor Changes

- c129a31: Bind explicitly requested V2 delivery to frozen scope, host verification receipts, and requested completion boundaries. Add pinned local prompt context with byte budgets and adapter-boundary receipts, evidence-backed investigation drafts, and explicit read-only local deployment identity inventory. Legacy execution remains available; these additions do not imply remote, publication or deployment qualification.

### Patch Changes

- 0a61d27: Add scoped read-only attention snapshots and opt-in persistent decision observation, guarded manual answers, delivery receipts, explicit foreground handoff, and local notification artifacts. Add bounded Loop/CI observation and offline planning helpers. The observer makes no model calls and confers no execution or approval authority.

  Daemon ownership now uses a fixed-file native exclusive lock before startup side effects. Interrupted Loop/daily sessions require explicit recovery; startup and loop cycles preserve unknown worktrees. Ambiguous or failed session instructions are no longer automatically replayed; an explicit, recorded owner disposition is available without claiming their effects succeeded. SQLite migrations 40–41 add the independent attention records.

- Updated dependencies [0a61d27]
- Updated dependencies [c8dc83f]
- Updated dependencies [c129a31]
- Updated dependencies [c48e29a]
- Updated dependencies [3d5fdc0]
- Updated dependencies [7e5a84d]
- Updated dependencies [63064cd]
- Updated dependencies [b185daa]
  - @osstack/core@0.22.0
  - @osstack/protocol@0.22.0
  - @osstack/github@0.22.0
  - @osstack/agents@0.22.0
  - @osstack/autonomy@0.22.0
  - @osstack/hermes-adapter@0.22.0

## 0.21.0

### Minor Changes

- 27c2148: Add opt-in bounded candidate validation stages with private persistent records and GitHub delivery evidence reuse that rechecks current remote commits, protection and mandatory checks. Default execution and delivery behavior remain unchanged.

### Patch Changes

- Updated dependencies [27c2148]
- Updated dependencies [1fa74af]
- Updated dependencies [e3c0989]
  - @osstack/github@0.21.0
  - @osstack/agents@0.21.0
  - @osstack/autonomy@0.21.0
  - @osstack/core@0.21.0
  - @osstack/hermes-adapter@0.21.0

## 0.20.0

### Minor Changes

- 071c1ff: Add versioned session continuation requests and durable waiting diagnostics.
  Parsing an agent-reported request does not authorize automatic continuation.
  Track resumed sessions during daemon drain and
  cancellation, and preserve uncertain delivery receipts in status output.

  Keep improvement proposal identities and reviewed history stable. Gate-only checks
  no longer claim that a candidate was applied. Migration 23 preserves legacy lesson
  counters and records explicit failure observations without claiming effectiveness.

- de4a3bb: Require valid adapter terminal events, propagate bounded cancellation with explicit stop evidence, and confirm owned command process-group exits. Add an authorized single-implementation entry point for future executable graph orchestration while retaining legacy Loop delivery behavior and preventing retries of unconfirmed executions.

### Patch Changes

- f4c55ec: Align npm package repository metadata and Trusted Publisher tooling with the transferred osborn-studio/osstack repository. Existing mismatched trust mappings still require explicit operator review.
- 1263519: Add trusted local `improve deliver`: one preview confirmation approves a draft proposal, builds and reviews a candidate, replays the saved patch in a clean checkout, verifies it again, and creates a draft GitHub PR. Persist delivery intents, exact commit bindings, cooperative stops and read-only reconciliation in schema 27. PR verification replaces ambient environment inheritance; existing verifier callers keep their defaults. Uncertain writes are never retried automatically. This does not enable daemon delegation, merge, release or hostile-worker isolation.
- 29a3a17: Execute digest-approved low-risk improvement proposals in a retained candidate worktree with independent structured review, exact file boundaries, replay-safe execution records, and hashed evidence. Candidate verification does not mark a proposal applied or prove effectiveness. Add strict Codex completion and per-run execution environment support.
- Updated dependencies [071c1ff]
- Updated dependencies [f4c55ec]
- Updated dependencies [1263519]
- Updated dependencies [de4a3bb]
- Updated dependencies [c1f4619]
- Updated dependencies [9f17623]
- Updated dependencies [9011913]
- Updated dependencies [29a3a17]
- Updated dependencies [5a82b1c]
- Updated dependencies [f4de18d]
- Updated dependencies [4a2646c]
  - @osstack/protocol@0.20.0
  - @osstack/agents@0.20.0
  - @osstack/core@0.20.0
  - @osstack/autonomy@0.20.0
  - @osstack/github@0.20.0
  - @osstack/governance@0.20.0
  - @osstack/hermes-adapter@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [db9b69d]
  - @osstack/agents@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [249554f]
  - @osstack/agents@0.18.0
  - @osstack/governance@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [a007f58]
  - @osstack/core@0.17.0
  - @osstack/agents@0.17.0
  - @osstack/autonomy@0.17.0
  - @osstack/hermes-adapter@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [9cc8a37]
- Updated dependencies [ad57096]
  - @osstack/governance@0.16.0
  - @osstack/agents@0.16.0
  - @osstack/core@0.16.0
  - @osstack/autonomy@0.16.0
  - @osstack/hermes-adapter@0.16.0

## 0.15.0

### Patch Changes

- 0743a2a: Exclude compiled test and spec artifacts from npm tarballs, scan every packed workspace package for leaks, and verify release candidates against the real npm dependency graph.
- Updated dependencies [0743a2a]
- Updated dependencies [35141a8]
- Updated dependencies [be6cc63]
  - @osstack/agents@0.15.0
  - @osstack/autonomy@0.15.0
  - @osstack/core@0.15.0
  - @osstack/github@0.15.0
  - @osstack/governance@0.15.0
  - @osstack/hermes-adapter@0.15.0
  - @osstack/protocol@0.15.0

## 0.14.0

### Patch Changes

- 619cd53: Run Codex adapters in each task's repository worktree, keep truncated verifier
  summaries Unicode-safe for strict JSON readers, and add workspace, changed, and
  Git-baseline scopes to Loop governance.
- Updated dependencies [619cd53]
  - @osstack/agents@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [733c82a]
  - @osstack/governance@0.13.1
  - @osstack/agents@0.13.1

## 0.13.0

### Minor Changes

- 16ec914: Add a first-class Kimi Code adapter and fail-closed structured reviewer verification.

### Patch Changes

- Updated dependencies [4fb11c0]
- Updated dependencies [b99bbfb]
- Updated dependencies [16ec914]
  - @osstack/protocol@0.13.0
  - @osstack/core@0.13.0
  - @osstack/autonomy@0.13.0
  - @osstack/agents@0.13.0
  - @osstack/github@0.13.0
  - @osstack/hermes-adapter@0.13.0

## Unreleased

### Minor Changes

- Add a bounded review-input boundary, reviewer workspace mutation detection,
  fail-closed structured Kimi judgments, and redacted review artifacts on loop
  events and completed tasks.

## 0.12.0

### Patch Changes

- Updated dependencies [4a3dffd]
  - @osstack/agents@0.12.0
  - @osstack/core@0.12.0
  - @osstack/hermes-adapter@0.12.0

## 0.11.0

### Minor Changes

- 9f1aa1b: Carry strict verifier-reported implementation deviations through Loop events and idempotently register evidence-bound `mid_build` probe items for linked tasks.

### Patch Changes

- Updated dependencies [f041063]
- Updated dependencies [a483f6e]
- Updated dependencies [4a6c00b]
- Updated dependencies [83aac82]
- Updated dependencies [223a240]
- Updated dependencies [ac50008]
- Updated dependencies [9f1aa1b]
  - @osstack/core@0.11.0
  - @osstack/agents@0.11.0
  - @osstack/hermes-adapter@0.11.0

## 0.10.0

### Minor Changes

- 1b48a7d: Merge-orchestration closed loop (S1). A new `osstack stack` command family turns a
  stack of GitHub PRs into a driveable, self-reflecting workflow — extension-only over
  the existing kanban/loop/github/cli primitives.

  - `@osstack/core`: additive migration #7 — typed kanban cards (`card_type`, `meta`)
    plus a `kanban_card_checks` table; repository gains typed-card + checklist ops
    (`putCheck`/`setCheckState`/`listChecks`), dependency links, and deterministic
    bottom-up `topoOrder` (cycle throws). Existing kanban/event/memory semantics are
    backward-compatible (new columns default; event `kind` stays free-form).
  - `@osstack/github`: `stack.ts` — `ingestStack` (read-only `gh pr view` → dependency
    DAG) and `detectDrift` (conflicting/ci_failing/ci_pending/not_mergeable/orphan_base).
  - `@osstack/loop`: pure `renderStackRetro` — a retrospective that cites which checks
    caught issues and derives missing-gate suggestions.
  - `@osstack/cli`: `stack ingest|board|move|check|timeline|runbook|recommend|retro`,
    memory-backed routing recommendation, and an offline dry-run fixture.

  S1 records and drives; humans still merge. No auto-merge, no auto-agent-dispatch, no
  CI webhook/daemon.

- 3223420: Adopt `@osstack/protocol` additively (R1.2). Both packages now re-export the
  kernel contracts under a `protocol` namespace (`export * as protocol`) and ship
  pure, tested mappers from their own shapes to the protocol shapes — no breaking
  changes, no consumer forced to switch. core adds `storedEventToEnvelope`,
  `runRowToRunSummary` (finalized rows only; `expired` -> `failed`), and
  `approvalRowToRequest`; loop adds `toProtocolTask` and
  `completedTaskToRunSummary` (`escalated` -> `cancelled`).
- 620cc4f: R2.2 — kernel-level policy gate. Closes the R1.3 debt where observe-mode
  enforcement was CLI-layer only: direct daemon RPC clients and the daemon's own
  scheduler bypassed it.

  - `@osstack/loop`: `LoopRunOptions` gains an optional injectable
    `policyGate?: (ctx: { workspacePath }) => Promise<PolicyGateDecision>` (new
    loop-local `PolicyGateDecision`/`PolicyGate`/`LoopPolicyStatus` structural
    types — the loop never couples to the policy loader/schema, which lives in
    the CLI product layer). The engine consults it once at
    `runOnce()`/`runCycles()` entry (refuse before ANY discovery/execution) and
    once per scheduled cycle tick inside `runCycles` (a mid-flight flip stops the
    loop cleanly with a `policy_denied` outcome — like a budget stop, never an
    exception). A denial surfaces `result.policy = { denied: true, reason }` and a
    `policy_denied` `loop.stopped` event. No gate injected ⇒ byte-identical prior
    behavior. A gate that throws is fail-closed (counts as deny with the error
    message), same discipline as the `assetize` self-improvement hook.
  - `@osstack/cli`: new shared `makePolicyGate(workspacePath)` (`policy-gate.ts`)
    backed by core's `loadPolicyProfile` — absent file ⇒ allow, `mode: observe` ⇒
    deny with the established wording, invalid file ⇒ deny with the loader error
    (fail-closed). The R1.3 `enforceObservePolicyGate` in bin.ts now delegates to
    it (exit codes 2/1 and stderr unchanged). The gate is injected into every
    daemon `LoopEngine` via `withLoopAdapters` (the `loop.run` RPC — which now
    returns a `policy_denied` error under observe — and the persisted session
    scheduler — whose next tick stops with a persisted `policy_denied`
    stop_reason), and into the direct-CLI `deliver` / `loop run` engines for
    defense-in-depth. The gate re-reads policy on every consult (no caching), so a
    mid-session flip of `.osstack/policy.yaml` is honored on the next tick.

  The only intentionally ungated daemon path remains the read-only `daily`
  composition (observe mode permits observation); that lands in R2.3.

### Patch Changes

- Updated dependencies [0355f62]
- Updated dependencies [1b48a7d]
- Updated dependencies [daeb3c4]
- Updated dependencies [7396e6f]
- Updated dependencies [6a4a9d4]
- Updated dependencies [3223420]
- Updated dependencies [12b6796]
- Updated dependencies [392f8b0]
- Updated dependencies [99ca3b4]
  - @osstack/github@0.10.0
  - @osstack/core@0.10.0
  - @osstack/protocol@0.10.0
  - @osstack/agents@0.10.0
  - @osstack/hermes-adapter@0.10.0

## 0.9.0

### Minor Changes

- a6f2075: Loop Engineering upgrade (Increments A–E): first-class evaluation specs with
  per-spec verifier results (`--verify` and artifact gates become implicit
  specs), feedback-carrying iteration with no-progress escalation, discovery
  governance (`--discovery-policy`), budget/stop controls
  (`--max-runtime-ms`/`--max-tokens`/`--max-cost-usd`/`--no-progress-limit`,
  exit code 2 on budget), and SOP lesson drafts with an
  `osstack loop lessons list|show|promote|discard` review workflow. DeepSeek
  ds-review/ds-verify now judge evaluation specs per-spec via
  `OSSTACK_EVALUATION_SPECS_FILE`/`OSSTACK_EVALUATIONS`. All additive and
  opt-in; existing CLI behavior is unchanged.
- 17312b5: Loop self-improvement hook (opt-in, injected). `@osstack/loop` gains a
  `selfImprovement` option on `LoopRunOptions`: when enabled, each finalized
  `CompletedTask` is handed to an injected `assetize` callback that turns it into
  a run trace, feedback assets, and optional improvement proposals, folding the
  resulting ids/summary/self-improvement level back onto the `CompletedTask`
  (new optional fields `trace_id`, `feedback_asset_ids`, `proposal_ids`,
  `assetization_summary`, `self_improvement_level`). The loop stays free of any
  `@osstack/supervisor` or SQLite dependency — the callback owns assetization and
  persistence — and the hook never fails a task (errors are swallowed and emitted
  as `loop.self_improvement.failed`). The CLI wires this via
  `osstack loop run --self-improvement --repo-id <id> [--propose-improvements]`,
  which records assets/proposals into the local control-plane state DB. Local-only
  (cannot combine with `--daemon`); when disabled, loop behavior is unchanged.

### Patch Changes

- 23fb3e7: Post-completion hardening of the loop-engineering line (four documented minor
  deferrals, all fail-closed):

  - Verifier fails closed on unknown evaluation-id judgments instead of dropping
    them: a verifier-adapter judgment whose id matches no requested spec now
    surfaces an issue (rule `verify.unknown_evaluation_id`) — failing orphan =
    error, passing orphan = warning. A real failure reported under a mismatched id
    can no longer let a run pass silently.
  - `osstack loop lessons promote --to-skill` refuses any target that is not a
    `SKILL.md` (external skill paths still allowed; arbitrary files are rejected).
  - `DiscoveryPolicy` rejects unknown `source_authorization` keys at parse time
    (e.g. a typo'd `task_quee`) instead of silently falling through to the default.
  - Scorecard scale (100 base, 110 with a budget dimension) is documented as an
    additive rubric with the denominator always rendered — never a bare percentage.

- Updated dependencies [a6f2075]
  - @osstack/agents@0.9.0

## 0.2.0

### Minor Changes

- Ship the osstack upgrade evidence, governance, compliance, Knowledge Cloud, cockpit, and product companion surfaces.

  - Add official Knowledge Cloud packs, indexing, ingest, cloud service, Docker/Fly/Render deployment assets, and smoke tests.
  - Add governed delivery, proof/report/scorecard/compliance evidence, PR bodies, and product companion specs.
  - Expand loop evidence, knowledge traces, cockpit reporting, checkpointing, and npm install smoke coverage.

### Patch Changes

- Updated dependencies
  - @osstack/core@0.2.0
  - @osstack/agents@0.2.0
  - @osstack/github@0.2.0
  - @osstack/hermes-adapter@0.2.0

## 0.1.0

### Patch Changes

- Updated dependencies [45b3b78]
  - @osstack/agents@0.1.0
  - @osstack/core@0.1.0
  - @osstack/hermes-adapter@0.1.0
