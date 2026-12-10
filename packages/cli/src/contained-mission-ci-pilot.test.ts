import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AttentionStore, ContainedMissionStore, HostProcessStore, createScratchDirSync, openDb } from '@osstack/core';
import { describe, expect, it, vi } from 'vitest';
import { createRig, oid } from './contained-mission-bridge-shadow.testkit.js';
import { reserveFixtureIntake } from './contained-mission-revision.testkit.js';
import { ProductionCiPilot } from './contained-mission-ci-pilot.js';
import { ALPHA_CI_POLICY, PRODUCTION_CI_POLICY as ciPolicy } from './contained-mission-ci-policy.js';
import { createSandboxCiObserver, type createSandboxCiReader, readSandboxCiJobs } from './contained-mission-github-ci.js';
import { publishSandboxCiRepair, type SandboxCiPushIntent } from './contained-mission-github-ci-publish.js';
import { readCiChain } from './contained-mission-ci-chain-read.js';
import { readCiScanHealth } from './contained-mission-ci-scan-health.js';
import { latestCiEvent } from './contained-mission-github-ci-approval.js';
import { remoteTargetOf } from './contained-mission-remote-writes.js';
import { SANDBOX_MERGER_POLICY, type CiMergerPolicy, type SandboxAppEPorts } from './contained-mission-sandbox-app-e.js';
import { createSandboxCiMerge } from './contained-mission-sandbox-ci-merge.js';
import { parseContainedMissionSpec, type ContainedMissionSpec } from './contained-mission-runner.js';

const [base, head, mergedHead] = ['a', 'b', 'c'].map(oid) as [string, string, string];
const branch = 'osstack/mission/pilot-test';
const target = { pr: 17, branch, base, head };
const allowed = 'packages/cli/src/example.ts';
const alphaAllowed = 'src/lib/example.ts';

function fixture(policy = ciPolicy) {
  const rig = createRig();
  const path = policy === ciPolicy ? allowed : alphaAllowed;
  const home = realpathSync(createScratchDirSync('tests', 'ci-pilot'));
  const bridge = join(home, 'bridge');
  mkdirSync(bridge, { mode: 0o700 });
  const key = join(bridge, 'fixture-key');
  writeFileSync(key, 'fixture', { mode: 0o600 });
  const profile = {
    version: 1, ...(policy === ciPolicy ? {} : { repository: policy.repository }), scope_id: rig.scope.scope_id, paths: [path],
    publisher_installation_id: 7001, merger_installation_id: 7002, merger_key_path: key,
    main_quality_ruleset_id: 31, main_update_ruleset_id: 32, mission_writers_ruleset_id: 33, mission_history_ruleset_id: 34,
  };
  const profilePath = join(bridge, 'ci-pilot.json');
  const releasePath = join(bridge, 'ci-pilot-release.json');
  const writeProfile = (over = {}) => writeFileSync(profilePath, JSON.stringify({ ...profile, ...over }), { mode: 0o600 });
  writeProfile();
  const pilot = new ProductionCiPilot(home, true, () => false);
  const actor = { ...rig.principal, operator_scopes: [rig.scope.scope_id] };
  const spec: ContainedMissionSpec = {
    goal: 'fixture', repo_path: rig.root, base_ref: 'main', start_commit: base, branch,
    worktree_path: join(rig.root, 'worktree'), allowed_paths: [path], verification_mode: 'github_actions',
    verify: { argv: [] }, max_repair_cycles: 0,
    publication: { remote: 'origin', repository: policy.repository, base: 'main', draft: false, preauthorized: true },
  };
  const writeRelease = (over = {}) => writeFileSync(releasePath, JSON.stringify({ version: 1, profile_sha256: pilot.profileDigest,
    issued_at: 1000, expires_at: 120_000, principal_id: actor.principal_id, client_session_id: actor.client_session_id, ...over }), { mode: 0o600 });
  const bind = () => pilot.bindNewRoot(rig.missions, actor, rig.scope.scope_id, spec, 2000);
  let reopened: ReturnType<typeof openDb> | undefined;
  const reopen = () => {
    rig.db.close();
    reopened = openDb({ path: rig.path });
    reopened.pragma('synchronous=FULL');
    const attention = new AttentionStore(reopened, rig.path);
    return new ContainedMissionStore(attention, attention.claimOwner('restarted'));
  };
  const close = () => {
    if (reopened) { reopened.close(); rmSync(rig.root, { recursive: true, force: true }); } else rig.close();
    rmSync(home, { recursive: true, force: true });
  };
  const seed = (beforeOpen?: (id: string) => void) => {
    const binding = bind();
    const id = rig.seedMission({ pr_number: target.pr, head, base_head: base, repository: policy.repository,
      spec: spec as unknown as Record<string, unknown>, ...(beforeOpen ? { beforeOpen } : {}) });
    rig.missions.record(id, 'ci_pilot_root_bound', binding, 2000);
    const digest = 'fixture';
    rig.missions.record(id, 'ci_delivery_evidence', { head, base_head: base, evidence_digest: digest }, 2100);
    rig.missions.record(id, 'pr_opened', { verification_kind: 'github_actions', evidence_digest: digest, pr: { number: target.pr } }, 2101);
    return rig.missions.get(id);
  };
  return { rig, home, pilot, actor, spec, releasePath, writeProfile, writeRelease, bind, reopen, close, seed };
}

describe('single-scope production CI pilot', () => {
  it('binds an Alpha release to the Alpha repository, paths, and scope', () => {
    const f = fixture(ALPHA_CI_POLICY);
    try {
      expect(f.pilot.policy).toBe(ALPHA_CI_POLICY);
      expect(parseContainedMissionSpec(JSON.stringify(f.spec))).toEqual(f.spec);
      f.writeRelease();
      expect(f.bind()).toMatchObject({ profile_digest: f.pilot.profileDigest });
      for (const publication of [{ ...f.spec.publication!, repository: ciPolicy.repository },
        { ...f.spec.publication!, repository: 'osborn-studio/unregistered' }, { ...f.spec.publication!, draft: true }]) {
        expect(() => parseContainedMissionSpec(JSON.stringify({ ...f.spec, publication }))).toThrow('CONTAINED_SPEC_INVALID');
      }
      const sameAllowedPath = { ...f.spec, publication: { ...f.spec.publication!, repository: ciPolicy.repository } };
      expect(() => f.pilot.bindNewRoot(f.rig.missions, f.actor, f.rig.scope.scope_id, sameAllowedPath, 2000)).toThrow('CI_PILOT_NOT_AUTHORIZED');
      expect(() => f.pilot.bindNewRoot(f.rig.missions, f.actor, 'f'.repeat(64), f.spec, 2000)).toThrow('CI_PILOT_NOT_AUTHORIZED');
      f.writeProfile({ paths: ['.github/workflows/ci.yml'] });
      expect(() => new ProductionCiPilot(f.home, true, () => false)).toThrow('CI_PILOT_NOT_AUTHORIZED');
    } finally { f.close(); }
  });

  it('defaults to no write authority and refuses out-of-scope paths, changed policy, expiry, and owner revocation', () => {
    const f = fixture();
    try {
      expect(f.bind).toThrow();
      f.writeRelease();
      expect(() => new ProductionCiPilot(f.home, false, () => false)
        .bindNewRoot(f.rig.missions, f.actor, f.rig.scope.scope_id, f.spec, 2000)).toThrow('CI_PILOT_NOT_AUTHORIZED');
      expect(() => f.pilot.bindNewRoot(f.rig.missions, f.actor, f.rig.scope.scope_id,
        { ...f.spec, allowed_paths: ['.github/workflows/ci.yml'] }, 2000)).toThrow('CI_PILOT_NOT_AUTHORIZED');
      const root = f.seed();
      const verify = (now = 2200) => f.pilot.assertWrite(f.rig.missions, root, () => f.actor, now);
      expect(verify().actor).toEqual(f.actor);
      expect(() => verify(120_000)).toThrow();
      expect(() => f.pilot.assertWrite(f.rig.missions, root, () => ({ ...f.actor, operator_scopes: [] }), 2200)).toThrow();
      f.writeRelease({ expires_at: 130_000 });
      expect(verify).toThrow();
      f.writeRelease();
      f.writeProfile({ paths: [allowed, 'docs/pilot.md'] });
      expect(verify).toThrow();
    } finally { f.close(); }
  });

  it('uses five durable root slots for the scope regardless of release-file rotation', () => {
    const f = fixture();
    try {
      f.writeRelease();
      for (let i = 0; i < 5; i++) f.seed();
      f.writeRelease({ expires_at: 130_000 });
      expect(f.bind).toThrow('CI_PILOT_NOT_AUTHORIZED');
    } finally { f.close(); }
  });

  it('keeps all five slots consumed after roots are abandoned before any write', () => {
    const f = fixture();
    try {
      f.writeRelease();
      const { missions, principal, scope } = f.rig;
      for (let n = 1; n <= 5; n++) {
        const binding = f.bind();
        const branch = `osstack/mission/abandoned-${n}`;
        const worktree = join(f.rig.root, `worktree-${n}`);
        const mission = missions.authorize(principal, { scope_id: scope.scope_id,
          spec: { ...f.spec, branch, worktree_path: worktree }, claim: { repo_identity: `repo${n}`, branch, worktree_identity: worktree } }, 2000);
        missions.record(mission.mission_id, 'ci_pilot_root_bound', binding, 2000);
        const halted = missions.transition(mission.mission_id, { if_revision: mission.revision, to: 'awaiting_decision',
          event: { kind: 'halted', payload: { reason: 'workspace_failed:HARDENED_GIT_OUTPUT_LIMIT' } } }, 2000);
        missions.transition(mission.mission_id, { if_revision: halted.revision, to: 'abandoned',
          event: { kind: 'decision_abandon', payload: {} } }, 2000);
      }
      expect(f.pilot.status(f.rig.missions, 2000)).toMatchObject({ roots_bound: 5, roots_open: 0 });
      expect(f.bind).toThrow('CI_PILOT_NOT_AUTHORIZED');
    } finally { f.close(); }
  });

  it.each([false, true])('fences the one repair push and only observes a lost reply after restart (released=%s)', async released => {
    const f = fixture();
    try {
      f.writeRelease();
      const root = f.seed();
      const spec: ContainedMissionSpec = { ...f.spec, start_commit: head, branch: 'osstack/mission/repair',
        worktree_path: join(f.rig.root, 'repair'), publication: { ...f.spec.publication!, preauthorized: false },
        ci_repair: { root: root.mission_id, pr: target.pr, branch, base, check_run_id: 19 } };
      const store = f.rig.missions;
      let child = store.authorize(f.actor, { scope_id: root.scope_id, spec: spec as unknown as Record<string, unknown>,
        claim: { repo_identity: 'repair', branch: spec.branch, worktree_identity: spec.worktree_path } }, 2200);
      const advance = (to: typeof child.state, extra = {}) => {
        child = store.transition(child.mission_id, { if_revision: child.revision, to, event: { kind: 'step', payload: {} }, ...extra }, 2210);
      };
      advance('workspace_ready');
      advance('executing', { expected_head: head });
      child = store.recordStopEvidence(child.mission_id, child.revision, { stop_proof: 'test' }, 2210);
      const repairedHead = oid('e');
      advance('candidate_ready', { candidate: { head: repairedHead, tree: oid('d'), diff_digest: 'd'.repeat(64) } });
      advance('verifying');
      child = store.recordStopEvidence(child.mission_id, child.revision, { stop_proof: 'test' }, 2210);
      advance('verified');
      advance('awaiting_decision');
      store.record(child.mission_id, 'halted', { reason: 'publication_pending' }, 2220);
      store.record(root.mission_id, 'ci_repair_dispatched', { child: child.mission_id }, 2220);
      child = f.pilot.approveRepair(store, child, () => f.actor, 2230);
      advance('delivering');
      const repo = { id: ciPolicy.repositoryId, full_name: ciPolicy.repository };
      let remote = head;
      const pr = () => ({ number: 17, state: 'open' as const, merged: false,
        head: { sha: remote, ref: branch, repo }, base: { sha: base, ref: 'main', repo }, user: { id: ciPolicy.publisherActorId, type: 'Bot' } });
      const app = { id: ciPolicy.actionsAppId };
      const failing = { id: 19, name: 'graph-macos-fixtures (22)', app, head_sha: head, check_suite: { id: 11 },
        status: 'completed', conclusion: 'failure' };
      const ci: ReturnType<typeof createSandboxCiReader> = {
        latestAttempt: async query => ({ ...query, complete: true, requests_used: 1, latest: { check_suite_id: 11, check_run_id: 19,
          status: 'completed', conclusion: 'failure' } }),
        observeLatestJob: async (q, job) => ({
          outcome: q.name === failing.name ? 'failure' : q.name === 'check' ? 'infrastructure_failure' : 'success',
          run_id: 1, workflow_id: job.workflowId, attempt: 1, check_run_id: q.name === failing.name ? 19 : 20,
          check_suite_id: 11, job_id: 12, job_name: q.name, runner_labels: job.runnerLabels,
          matrix: job.matrix, workflow_path: job.workflowPath, head, base, app_id: app.id,
        }),
        rest: async path => {
          if (path.endsWith('/pulls/17')) return { ok: true, body: pr() };
          if (path.includes('/contents/')) return { ok: true, body: { sha: ciPolicy.workflowBlob, type: 'file' } };
          if (path.includes('/check-suites?')) return { ok: true, body: { total_count: 1, check_suites: [{ id: 11, app, head_sha: head }] } };
          if (path.includes('/check-runs?')) return { ok: true, body: { total_count: 1, check_runs: [failing] } };
          if (path.endsWith(`/git/ref/heads/${branch}`)) return { ok: true, body: { ref: `refs/heads/${branch}`, object: { sha: remote } } };
          return { ok: false };
        },
      };
      const hp = new HostProcessStore(f.rig.attention, f.rig.owner, { clock: () => 2300 });
      const opId = `hp_${'3'.repeat(32)}`;
      let pushes = 0;
      await expect(publishSandboxCiRepair({
        mission: child, spec, body: '', signal: new AbortController().signal, beforeRemoteMutation: () => {},
        permit: { mission_id: child.mission_id, revision: child.revision, head: repairedHead, tree: child.candidate_tree!, spec_digest: child.spec_digest },
      }, {
        store, host: { recordForIntent: () => hp.get(opId) }, now: () => 2300, enabled: () => true, refresh: () => f.actor, ci, policy: ciPolicy,
        assertAutoGrant: mission => { f.pilot.assertWrite(store, mission, () => f.actor, 2300); },
        runner: { gated: true, run: async (_cmd, args, options) => {
          if (args.includes('remote')) return { stdout: `https://github.com/${ciPolicy.repository}.git\n`, stderr: '', exitCode: 0 };
          if (args.includes('ls-remote')) return { stdout: `${remote}\trefs/heads/${branch}\n`, stderr: '', exitCode: 0 };
          const gate = options.gate!;
          expect(args).toContain(`--force-with-lease=refs/heads/${branch}:${head}`);
          hp.launching({ op_id: opId, mission_id: child.mission_id, kind: 'git_push', remote_target: gate.remoteTarget,
            intent_id: gate.intentId!, local_target: '/isolated/repair', argv_digest: 'a'.repeat(64), boot_id: 'fixture',
            marker: { path: '/isolated/repair-marker', dev: '1', ino: '10' } });
          hp.registered(opId, { pid: 4242, pgid: 4242, leader_start: null });
          if (!released) rmSync(f.releasePath);
          try {
            hp.release(opId, gate.fence);
            pushes++; remote = repairedHead;
          } finally { hp.stopped(opId, { proof: 'group_empty+marker_unheld', detail: {} }); }
          throw Error('disconnect after push release');
        } },
      })).rejects.toThrow();
      expect(pushes).toBe(released ? 1 : 0);
      expect(hp.get(opId).released_at === null).toBe(!released);
      expect(latestCiEvent<SandboxCiPushIntent>(store, child.mission_id, 'ci_repair_push_intent')?.candidate).toBe(repairedHead);
      advance('awaiting_decision');
      if (released) rmSync(f.releasePath);
      const restarted = f.reopen();
      const observer = createSandboxCiObserver({ store: restarted, scopeId: root.scope_id, now: () => 2500,
        enabled: () => true, writeEnabled: () => false, ci, policy: ciPolicy, log: () => {} });
      try {
        await observer.scan();
        await observer.scan();
      } finally { await observer.stop(); }
      expect(restarted.events(child.mission_id).filter(event => event.kind === 'ci_repair_held_push_observed')).toHaveLength(released ? 1 : 0);
      expect(latestCiEvent(restarted, child.mission_id, 'ci_repair_push_confirmed')).toBeUndefined();
    } finally { f.close(); }
  });

  it.each([ciPolicy, ALPHA_CI_POLICY].flatMap(policy => [false, true].map(merged => ({ policy, merged }))))(
    'reconciles an ambiguous App E write without retry ($policy.repository, merged=$merged)', async ({ policy: ciPolicy, merged }) => {
    const f = fixture(ciPolicy);
    let active: ReturnType<typeof createSandboxCiObserver> | undefined;
    try {
      f.writeRelease();
      const root = f.seed(missionId => {
        const hp = new HostProcessStore(f.rig.attention, f.rig.owner, { clock: () => 2060 });
        for (const [index, kind] of (['git_push', 'gh_pr_create'] as const).entries()) {
          const opId = `hp_${String(index + 1).repeat(32)}`;
          hp.launching({ op_id: opId, mission_id: missionId, kind,
            remote_target: remoteTargetOf(ciPolicy.repository, branch), local_target: '/isolated/fixture',
            argv_digest: 'a'.repeat(64), boot_id: 'fixture', marker: { path: `/isolated/${index}`, dev: '1', ino: String(index + 1) } });
          hp.registered(opId, { pid: 4242, pgid: 4242, leader_start: null });
          hp.release(opId, () => {});
          hp.stopped(opId, { proof: 'group_empty+marker_unheld', detail: {}, exit_code: 0 });
        }
      });
      const policy: CiMergerPolicy = { ...SANDBOX_MERGER_POLICY, repository: ciPolicy.repository, repositoryId: ciPolicy.repositoryId,
        ci: ciPolicy, installationId: 7002, qualityRulesetId: 31, updateRulesetId: 32, missionRulesets: { writers: 33, history: 34 } };
      const binding = { ...target, repository: policy.repository, repositoryId: policy.repositoryId };
      let githubMerged = false;
      const repo = { id: policy.repositoryId, full_name: policy.repository };
      const comment = { id: 271, body: `osstack-ci-pilot-merge ${head} ${base}`, user: { id: policy.watcherId, type: 'User' },
        created_at: new Date(2500).toISOString(), updated_at: new Date(2500).toISOString(), author_association: 'MEMBER' };
      const ci: ReturnType<typeof createSandboxCiReader> = {
        latestAttempt: async () => { throw Error('no failure'); },
        observeLatestJob: async (q, job) => ({ outcome: 'success', run_id: job.workflowId, workflow_id: job.workflowId, attempt: 1,
          ...(job.workflowSet ? { runSnapshot: 'same-attempts' } : {}),
          check_run_id: 10, check_suite_id: 11, job_id: 12, job_name: q.name, runner_labels: job.runnerLabels,
          matrix: job.matrix, workflow_path: job.workflowPath, head, base, app_id: ciPolicy.actionsAppId }),
        rest: async path => {
          if (path.endsWith('/pulls/17')) return { ok: true, body: { number: 17, state: githubMerged ? 'closed' : 'open', merged: githubMerged,
            head: { sha: head, ref: branch, repo }, base: { sha: githubMerged ? mergedHead : base, ref: 'main', repo },
            user: { id: policy.publisherId, type: 'Bot' }, merge_commit_sha: githubMerged ? mergedHead : null,
            merged_by: githubMerged ? { id: policy.actorId, type: 'Bot' } : null } };
          if (path.includes('/contents/')) {
            const workflow = ciPolicy.jobs.map(job => job.workflow ?? ciPolicy).find(item => path.includes(`/${item.workflowPath}?`));
            return { ok: !!workflow, body: { sha: workflow?.workflowBlob, type: 'file' } };
          }
          if (path.includes('/check-suites?')) return { ok: true, body: { total_count: 0, check_suites: [] } };
          if (path.includes('/issues/17/comments?')) return { ok: true, body: [comment] };
          if (path.endsWith('/issues/comments/271')) return { ok: true, body: comment };
          if (path.endsWith(`/git/commits/${mergedHead}`)) return { ok: true, body: { sha: mergedHead, parents: [{ sha: base }] } };
          return { ok: false };
        },
      };
      const github = (): Pick<SandboxAppEPorts, 'observe' | 'merge' | 'readback'> => ({
        observe: async () => ({
          binding, complete: true, open: true, draft: false, publisherId: policy.publisherId, headRepositoryId: policy.repositoryId,
          baseRef: 'main', baseTip: base, mergeable: true, reviewDecision: 'APPROVED', labels: ['verified'], blockers: [], unresolvedThreads: 0,
          currentChangesRequested: false, watcher: { userId: policy.watcherId, type: 'User', state: 'APPROVED', head, counted: true },
          quality: { id: 31, active: true, appliesToMain: true, bypassActors: [], requiredChecksEnforced: true, approvalEnforced: true,
            threadsEnforced: true, lastPushApprovalEnforced: true },
          update: { id: 32, active: true, appliesToMain: true, restrictsUpdates: true,
            bypassActors: [{ actorId: policy.appId, actorType: 'Integration', mode: 'pull_request' }] },
        }),
        merge,
        readback: async () => { throw Error('reply was lost'); },
      });
      const merge = vi.fn<SandboxAppEPorts['merge']>(async (_request, beforeWrite) => {
        if (!merged) rmSync(f.releasePath); // Revoke after the token step, immediately before release.
        await beforeWrite();
        githubMerged = true;
        throw Error('disconnect after release');
      });
      const build = (store: ContainedMissionStore, pilot: ProductionCiPilot) => {
        const writeEnabled = () => {
          try { return !!pilot.assertWrite(store, store.get(root.mission_id), () => f.actor, 3000); } catch { return false; }
        };
        const integration = createSandboxCiMerge({ store, scopeId: root.scope_id, now: () => 3000, enabled: () => true,
          writeEnabled, github, ci, policy });
        return createSandboxCiObserver({ store, scopeId: root.scope_id, now: () => 3000, enabled: () => true,
          writeEnabled, ci, policy: ciPolicy, merge: integration, log: () => {} });
      };
      active = build(f.rig.missions, f.pilot);
      await active.scan();
      expect(merge).toHaveBeenCalledOnce();
      expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_app_e_merge_reserved')).toBeDefined();
      expect(!!latestCiEvent(f.rig.missions, root.mission_id, 'ci_app_e_merge_released')).toBe(merged);
      expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_pr_merged_observed')).toBeUndefined();
      await active.stop();
      if (merged) rmSync(f.releasePath);
      const restarted = f.reopen();
      active = build(restarted, new ProductionCiPilot(f.home, false, () => false));
      await active.scan();
      await active.scan();
      expect(merge).toHaveBeenCalledOnce();
      if (merged) expect(latestCiEvent(restarted, root.mission_id, 'ci_pr_merged_observed')).toMatchObject({ merge_commit_sha: mergedHead, app_id: policy.appId });
      else expect(latestCiEvent(restarted, root.mission_id, 'ci_pr_merged_observed')).toBeUndefined();
    } finally { await active?.stop(); f.close(); }
  });
});

describe('Alpha CI provenance', () => {
  it.each(['eligible', 'foreign PR', 'changed workflow', 'moved workflow attempts', 'wrong test step', 'verified failure'])(
    'binds every workflow to the exact head and base (%s)', async scenario => {
      const policy = ALPHA_CI_POLICY;
      const repo = { id: policy.repositoryId, full_name: policy.repository };
      const app = { id: policy.actionsAppId };
      const hasFailure = scenario === 'wrong test step' || scenario === 'verified failure';
      const failing = { id: 19, name: 'test', app, head_sha: head, check_suite: { id: 11 },
        status: 'completed', conclusion: 'failure' };
      const rest: ReturnType<typeof createSandboxCiReader>['rest'] = async path => {
        if (path.endsWith('/pulls/17')) return { ok: true, body: { number: 17, state: 'open', merged: false,
          head: { sha: head, ref: branch, repo: scenario === 'foreign PR' ? { ...repo, id: repo.id + 1 } : repo },
          base: { sha: base, ref: 'main', repo }, user: { id: policy.publisherActorId, type: 'Bot' } } };
        if (path.includes('/check-suites?')) return { ok: true, body: { total_count: hasFailure ? 1 : 0,
          check_suites: hasFailure ? [{ id: 11, app, head_sha: head }] : [] } };
        if (path.includes('/check-runs?')) return { ok: true, body: { total_count: 1, check_runs: [failing] } };
        const workflow = policy.jobs.map(job => job.workflow ?? policy).find(item => path.includes(`/${item.workflowPath}?`));
        if (!workflow) return { ok: false };
        const changed = scenario === 'changed workflow' && workflow.workflowId !== policy.workflowId && path.endsWith(head);
        return { ok: true, body: { sha: changed ? head : workflow.workflowBlob, type: 'file' } };
      };
      const observeLatestJob = vi.fn<ReturnType<typeof createSandboxCiReader>['observeLatestJob']>(async (q, job) => ({
        outcome: q.name !== failing.name || !hasFailure ? 'success' : scenario === 'wrong test step' ? 'infrastructure_failure' : 'failure',
        runSnapshot: scenario === 'moved workflow attempts' && job.workflowId !== policy.workflowId ? 'new-attempt' : 'same-attempts',
        run_id: job.workflowId + 100, workflow_id: job.workflowId, attempt: 1, check_run_id: q.name === failing.name ? 19 : 20,
        check_suite_id: 11, job_id: 12, job_name: q.name, runner_labels: job.runnerLabels, matrix: job.matrix,
        workflow_path: job.workflowPath, head, base, app_id: app.id,
      }));
      const result = await readSandboxCiJobs({ rest, observeLatestJob,
        latestAttempt: async query => ({ ...query, complete: true, requests_used: 1, latest: { check_suite_id: 11, check_run_id: 19,
          status: 'completed', conclusion: 'failure' } }) }, target, new AbortController().signal, undefined, policy);
      if (scenario === 'eligible') {
        expect(result.kind).toBe('success');
        expect(observeLatestJob.mock.calls.map(([, job]) => job.workflowId)).toEqual([342738089, 410444879, 410445349]);
      } else if (scenario === 'verified failure') {
        expect(result).toMatchObject({ kind: 'failure', job: { check_run_id: 19, workflow_id: 342738089 } });
      } else {
        const reason = scenario === 'foreign PR' ? 'pr_binding_unavailable'
          : scenario === 'changed workflow' ? 'workflow_binding_unavailable'
          : scenario === 'moved workflow attempts' ? 'workflow_attempts_moved' : 'job_infrastructure_failure';
        expect(result).toEqual({ kind: 'waiting', reason });
        if (scenario === 'foreign PR' || scenario === 'changed workflow') expect(observeLatestJob).not.toHaveBeenCalled();
      }
    });
});

describe('durable CI scan failures', () => {
  const pr = () => {
    const repo = { id: ciPolicy.repositoryId, full_name: ciPolicy.repository };
    return { number: 17, state: 'open', merged: false, head: { sha: head, ref: branch, repo },
      base: { sha: base, ref: 'main', repo }, user: { id: ciPolicy.publisherActorId, type: 'Bot' } };
  };
  it.each([false, true])('does not fail a scan when merge outlives the read timeout (open streak: %s)', async openStreak => {
    const f = fixture();
    let observer: ReturnType<typeof createSandboxCiObserver> | undefined;
    try {
      f.writeRelease(); const root = f.seed(); const store = f.rig.missions;
      const timeout = new AbortController();
      const mergeTimeout = new AbortController();
      vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 60_000 ? timeout.signal : mergeTimeout.signal);
      let failing = openStreak;
      const merge = { acceptsMerge: vi.fn(), request: vi.fn(async (_root, _child, _target, signal: AbortSignal) => {
        timeout.abort();
        await Promise.resolve();
        expect(signal.aborted).toBe(false);
      }) };
      observer = createSandboxCiObserver({ store, scopeId: root.scope_id, policy: ciPolicy,
        now: () => 8000, enabled: () => true, writeEnabled: () => true, log: () => {}, merge,
        ci: { rest: async path => {
          if (failing) return { ok: false, failure: 'network' };
          if (path.includes('/pulls/')) return { ok: true, body: pr() };
          if (path.includes('/contents/')) return { ok: true, body: { sha: ciPolicy.workflowBlob, type: 'file' } };
          return { ok: true, body: { total_count: 0, check_suites: [] } };
        }, latestAttempt: async () => ({}), observeLatestJob: async (query, job) => ({
          outcome: 'success', run_id: 10, workflow_id: job.workflowId, attempt: 1, check_run_id: 19,
          check_suite_id: 11, job_id: 12, job_name: query.name, runner_labels: job.runnerLabels, matrix: job.matrix,
          workflow_path: job.workflowPath, head, base, app_id: ciPolicy.actionsAppId,
        }) } });
      if (openStreak) {
        await observer.scan();
        expect(latestCiEvent(store, root.mission_id, 'ci_scan_failed')).toMatchObject({ consecutive: 1 });
      }
      failing = false;
      const before = store.events(root.mission_id).length;
      await observer.scan();
      expect(merge.request).toHaveBeenCalledOnce();
      expect(timeout.signal.aborted).toBe(true);
      const scanEvents = store.events(root.mission_id).slice(before).filter(e => e.kind.startsWith('ci_scan_'));
      expect(scanEvents.map(e => e.kind)).toEqual(openStreak ? ['ci_scan_recovered'] : []);
      if (openStreak) expect(JSON.parse(scanEvents[0]!.payload_json)).toMatchObject({ consecutive: 1, pr: 17, head });
    } finally { vi.restoreAllMocks(); await observer?.stop(); f.close(); }
  });
  it('records network at the read step when rest resolves without a failure after timeout', async () => {
    const f = fixture();
    let observer: ReturnType<typeof createSandboxCiObserver> | undefined;
    try {
      f.writeRelease(); const root = f.seed(); const store = f.rig.missions;
      const timeout = new AbortController();
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
      observer = createSandboxCiObserver({ store, scopeId: root.scope_id, policy: ciPolicy,
        now: () => 8000, enabled: () => true, log: () => {},
        ci: { rest: async path => {
          if (path.includes('/pulls/')) return { ok: true, body: pr() };
          timeout.abort();
          await Promise.resolve();
          return { ok: false };
        }, latestAttempt: async () => ({}), observeLatestJob: async () => null } });
      const before = store.events(root.mission_id).length;
      await observer.scan();
      const added = store.events(root.mission_id).slice(before);
      expect(added.map(e => e.kind)).toEqual(['ci_scan_failed']);
      expect(JSON.parse(added[0]!.payload_json)).toEqual({ reason: 'network', step: 'ci_jobs_read',
        consecutive: 1, since: 8000, pr: 17, head });
    } finally { vi.restoreAllMocks(); await observer?.stop(); f.close(); }
  });
  it.each(['network', 'malformed', 'jobs', 'incomplete', 'throw', 'internal', 'identity', 'disabled', 'shutdown', 'timeout', 'scan_throw'])(
    'records only the first read failure on the root: %s', async scenario => {
      const f = fixture();
      let observer: ReturnType<typeof createSandboxCiObserver> | undefined;
      try {
        f.writeRelease();
        const root = f.seed();
        const before = f.rig.missions.events(root.mission_id);
        const merge = { request: vi.fn(), acceptsMerge: vi.fn() };
        const rest: ReturnType<typeof createSandboxCiReader>['rest'] = async (path, { signal }) => {
          if (scenario === 'throw') throw Error('private detail');
          if (scenario === 'network') return { ok: false, failure: 'network' };
          if (scenario === 'malformed') return { ok: true, body: {} };
          if (scenario === 'shutdown' || scenario === 'timeout') {
            return new Promise(resolve => signal.addEventListener('abort', () => resolve({ ok: false }), { once: true }));
          }
          if (path.includes('/pulls/')) return { ok: true, body: { ...pr(), ...(scenario === 'identity' ? { number: 99 } : {}) } };
          if (scenario === 'jobs') return { ok: false, failure: 'auth' };
          if (path.includes('/contents/')) return { ok: true, body: { sha: ciPolicy.workflowBlob, type: 'file' } };
          return { ok: true, body: { total_count: scenario === 'incomplete' ? 1 : 0, check_suites: [] } };
        };
        let timeout: AbortController | undefined;
        if (scenario === 'timeout') {
          timeout = new AbortController();
          vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
        }
        if (scenario === 'scan_throw') vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => { throw Error('fixture'); });
        observer = createSandboxCiObserver({ store: f.rig.missions, scopeId: root.scope_id, policy: ciPolicy,
          now: () => 8000, enabled: () => scenario !== 'disabled', log: () => {}, merge,
          ci: { rest: async () => ({ ok: false }), latestAttempt: async () => ({}), observeLatestJob: async () => null },
          ciFactory: onReadFailure => ({ rest, latestAttempt: async () => ({}),
            observeLatestJob: async () => { if (scenario === 'internal') { onReadFailure('rate_limited'); onReadFailure('network'); throw Error('private'); } return null; } }) });
        const pending = observer.scan();
        if (scenario === 'shutdown') await observer.stop();
        if (scenario === 'timeout') timeout!.abort();
        await pending;
        const added = f.rig.missions.events(root.mission_id).slice(before.length);
        if (['identity', 'disabled', 'shutdown'].includes(scenario)) expect(added).toEqual([]);
        else {
          const reason = scenario === 'network' || scenario === 'timeout' ? 'network' : scenario === 'jobs' ? 'auth'
            : scenario === 'incomplete' ? 'incomplete_read' : scenario === 'internal' ? 'rate_limited' : 'unexpected_response';
          expect(added.map(e => e.kind)).toEqual(['ci_scan_failed']);
          expect(JSON.parse(added[0]!.payload_json)).toEqual({ reason, step: scenario === 'scan_throw' ? 'scan' : ['jobs','incomplete','internal'].includes(scenario) ? 'ci_jobs_read' : 'pr_read',
            consecutive: 1, since: 8000, pr: 17, head });
        }
        expect(f.rig.missions.get(root.mission_id)).toEqual(root);
        expect(merge.request).not.toHaveBeenCalled();
        expect(f.rig.db.prepare('SELECT count(*) AS n FROM engineering_contained_missions').get()).toEqual({ n: 1 });
      } finally { vi.restoreAllMocks(); await observer?.stop(); f.close(); }
    });
  it.each(['held_push_ref_read', 'merge_readback'])('records %s on the root without new write authority', async step => {
    const f = fixture();
    let observer: ReturnType<typeof createSandboxCiObserver> | undefined;
    try {
      f.writeRelease(); const root = f.seed(); const store = f.rig.missions;
      if (step === 'held_push_ref_read') {
        const child = store.authorize(f.actor, { scope_id: root.scope_id, spec: {},
          claim: { repo_identity: 'repair', branch: 'repair', worktree_identity: 'repair' } }, 2200);
        store.transition(child.mission_id, { if_revision: child.revision, to: 'awaiting_decision',
          event: { kind: 'halted', payload: {} } }, 2201);
        store.record(root.mission_id, 'ci_repair_dispatched', { child: child.mission_id }, 2202);
        const intent = { intent_id: 'fixture-intent', pr: 17, branch, base, previous: head, candidate: mergedHead };
        store.record(child.mission_id, 'ci_repair_push_intent', intent, 2203);
        const hp = new HostProcessStore(f.rig.attention, f.rig.owner, { clock: () => 2300 });
        const op_id = `hp_${'4'.repeat(32)}`;
        hp.launching({ op_id, mission_id: child.mission_id, kind: 'git_push', intent_id: intent.intent_id,
          remote_target: remoteTargetOf(ciPolicy.repository, branch), local_target: '/isolated/fixture',
          argv_digest: 'a'.repeat(64), boot_id: 'fixture', marker: { path: '/isolated/marker', dev: '1', ino: '1' } });
        hp.registered(op_id, { pid: 4242, pgid: 4242, leader_start: null });
        hp.release(op_id, () => {});
        hp.stopped(op_id, { proof: 'group_empty+marker_unheld', detail: {} });
      } else store.record(root.mission_id, 'ci_initial_verified', { head, jobs: [] }, 2200);
      const before = store.events(root.mission_id).length;
      const missions = store.db.prepare('SELECT * FROM engineering_contained_missions ORDER BY mission_id').all();
      const merge = { request: vi.fn(), acceptsMerge: vi.fn() };
      observer = createSandboxCiObserver({ store, scopeId: root.scope_id, policy: ciPolicy, enabled: () => true,
        now: () => 8000, log: () => {}, merge,
        ci: { latestAttempt: async () => ({}), observeLatestJob: async () => null, rest: async path => {
          if (path.includes('/pulls/')) return { ok: true, body: step === 'held_push_ref_read'
            ? { ...pr(), head: { ...pr().head, sha: mergedHead } }
            : { ...pr(), state: 'closed', merged: true, merge_commit_sha: mergedHead, merged_by: { id: 10, type: 'Bot' } } };
          return { ok: false, failure: step === 'held_push_ref_read' ? 'network' : 'rate_limited' };
        } } });
      await observer.scan();
      const added = store.events(root.mission_id).slice(before);
      // A failed merge readback retains the existing hold event before health recording.
      expect(added.map(e => e.kind)).toEqual(step === 'held_push_ref_read' ? ['ci_scan_failed'] : ['ci_pr_merge_unverified', 'ci_scan_failed']);
      expect(JSON.parse(added.at(-1)!.payload_json)).toEqual({ reason: step === 'held_push_ref_read' ? 'network' : 'rate_limited',
        step, consecutive: 1, since: 8000, pr: 17, head });
      expect(store.db.prepare('SELECT * FROM engineering_contained_missions ORDER BY mission_id').all()).toEqual(missions);
      expect(merge.request).not.toHaveBeenCalled();
    } finally { await observer?.stop(); f.close(); }
  });
  it('records five failures in twenty ticks then recovers after the closing event', async () => {
    const f = fixture();
    let observer: ReturnType<typeof createSandboxCiObserver> | undefined;
    try {
      f.writeRelease(); const root = f.seed();
      let failing = true;
      observer = createSandboxCiObserver({ store: f.rig.missions, scopeId: root.scope_id, policy: ciPolicy,
        now: () => 8000, enabled: () => true, log: () => {},
        ci: { rest: async () => failing ? { ok: false, failure: 'network' } : { ok: true, body: { ...pr(), state: 'closed' } },
          latestAttempt: async () => ({}), observeLatestJob: async () => null } });
      const before = f.rig.missions.events(root.mission_id).length;
      for (let i = 0; i < 20; i++) await observer.scan();
      expect(f.rig.missions.events(root.mission_id).slice(before).map(e => JSON.parse(e.payload_json).consecutive)).toEqual([1,2,4,8,16]);
      failing = false;
      await observer.scan();
      expect(f.rig.missions.events(root.mission_id).slice(before).map(e => e.kind)).toEqual([
        ...Array(5).fill('ci_scan_failed'), 'ci_closed_unmerged', 'ci_scan_recovered',
      ]);
      expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_scan_recovered')).toMatchObject({ consecutive: 20 });
    } finally { await observer?.stop(); f.close(); }
  });
  it('does not reject when health recording loses ownership', async () => {
    const f = fixture();
    let observer: ReturnType<typeof createSandboxCiObserver> | undefined;
    try {
      f.writeRelease(); const root = f.seed();
      const record = vi.spyOn(f.rig.missions, 'record').mockImplementation(() => { throw Error('ownership'); });
      const log = vi.fn();
      observer = createSandboxCiObserver({ store: f.rig.missions, scopeId: root.scope_id, policy: ciPolicy,
        now: () => 8000, enabled: () => true, log,
        ci: { rest: async () => ({ ok: false, failure: 'network' }), latestAttempt: async () => ({}), observeLatestJob: async () => null } });
      await expect(observer.scan()).resolves.toBeUndefined();
      expect(record).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith('osstack: GitHub CI observation deferred');
    } finally { vi.restoreAllMocks(); await observer?.stop(); f.close(); }
  });
});
describe('CI repair root writer exclusion', () => {
  function setup(f: ReturnType<typeof fixture>) {
    f.writeRelease();
    const root = f.seed();
    const app = { id: ciPolicy.actionsAppId };
    const repo = { id: ciPolicy.repositoryId, full_name: ciPolicy.repository };
    const failing = { id: 19, name: 'graph-macos-fixtures (22)', app, head_sha: head, check_suite: { id: 11 },
      status: 'completed', conclusion: 'failure' };
    const ci: ReturnType<typeof createSandboxCiReader> = {
      latestAttempt: async query => ({ ...query, complete: true, requests_used: 1,
        latest: { check_suite_id: 11, check_run_id: 19, status: 'completed', conclusion: 'failure' } }),
      observeLatestJob: async (q, job) => ({ outcome: q.name === failing.name ? 'failure' : 'success',
        run_id: job.workflowId, workflow_id: job.workflowId, attempt: 1, ...(job.workflowSet ? { runSnapshot: 'same' } : {}),
        check_run_id: q.name === failing.name ? 19 : 20, check_suite_id: 11, job_id: 12, job_name: q.name,
        runner_labels: job.runnerLabels, matrix: job.matrix, workflow_path: job.workflowPath, head, base, app_id: app.id }),
      rest: async path => {
        if (path.endsWith('/pulls/17')) return { ok: true, body: { number: 17, state: 'open', merged: false,
          head: { sha: head, ref: branch, repo }, base: { sha: base, ref: 'main', repo }, user: { id: ciPolicy.publisherActorId, type: 'Bot' } } };
        if (path.includes('/contents/')) {
          const workflow = ciPolicy.jobs.map(job => job.workflow ?? ciPolicy).find(item => path.includes(`/${item.workflowPath}?`));
          return { ok: !!workflow, body: { sha: workflow?.workflowBlob, type: 'file' } };
        }
        if (path.includes('/check-suites?')) return { ok: true, body: { total_count: 1, check_suites: [{ id: 11, app, head_sha: head }] } };
        if (path.includes('/check-runs?')) return { ok: true, body: { total_count: 1, check_runs: [failing] } };
        return { ok: false };
      },
    };
    const worktreesRoot = join(f.home, 'worktrees'); mkdirSync(worktreesRoot);
    const observer = createSandboxCiObserver({ store: f.rig.missions, scopeId: root.scope_id, enabled: () => true,
      now: () => 3000, log: () => {}, refresh: () => f.actor, ci, policy: ciPolicy, worktreesRoot,
      writeEnabled: mission => !!f.pilot.assertWrite(f.rig.missions, mission, () => f.actor, 3000) });
    const count = () => (f.rig.db.prepare("SELECT COUNT(*) n FROM engineering_contained_missions WHERE json_extract(spec_json,'$.ci_repair.root')=?").get(root.mission_id) as { n: number }).n;
    const refusals = () => f.rig.missions.events(root.mission_id).filter(event => event.kind === 'ci_repair_dispatch_refused')
      .map(event => JSON.parse(event.payload_json) as unknown);
    return { root, observer, count, refusals };
  }

  function hold(f: ReturnType<typeof fixture>, root: ReturnType<typeof setup>['root'], holder: 'local_failure' | 'review') {
    const chain = f.rig.chains.createLiveChain({ root_mission_id: root.mission_id, repository: ciPolicy.repository,
      pr_number: target.pr, branch, base_ref: 'main', published_head: head, published_base: base, trace_id: 'exclusive',
      grant: { kind: 'live', version: 1, grant_id: 'fixture', rounds: 1, expires_at: Number.MAX_SAFE_INTEGER,
        budget: { max_container_seconds: 100, max_executor_seconds: 100, max_wall_clock_hours: 1 } } }, 2200);
    if (holder === 'local_failure') {
      return reserveFixtureIntake(f.rig, chain.chain_id, 2300).settle;
    }
    const reserved = f.rig.chains.reserve(chain.chain_id, chain.revision, { head, review_ids: [1], feedback_digest: 'f'.repeat(64) }, 2300);
    return () => f.rig.chains.voidReservation(chain.chain_id, reserved.chain.revision, head, 'test_settled', 2400);
  }

  it.each(['local_failure', 'review'] as const)('records failure but waits for %s, then dispatches once', async holder => {
    const f = fixture();
    const { root, observer, count, refusals } = setup(f);
    try {
      const settle = hold(f, root, holder);
      await observer.scan();
      expect(f.rig.missions.events(root.mission_id).filter(event => event.kind.startsWith('ci_scan_'))).toEqual([]);
      expect(readCiScanHealth(f.rig.db, root.mission_id)).toBeNull();
      expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_failure_observed')).toBeDefined();
      expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_repair_dispatched')).toBeUndefined();
      expect(count()).toBe(0);
      const expected = { reason: 'verify_chain_busy', holder, pr: target.pr, head, check_run_id: 19 };
      expect(refusals()).toEqual([expected]);
      expect(readCiChain(f.rig.db, root)).toMatchObject({ state: 'repair_permission_waiting',
        repair_refused: { reason: 'verify_chain_busy', holder, since: 3000 } });
      await observer.scan();
      expect(refusals()).toEqual([expected]);
      settle();
      await observer.scan();
      expect(f.rig.missions.events(root.mission_id).filter(event => event.kind.startsWith('ci_scan_'))).toEqual([]);
      expect(readCiScanHealth(f.rig.db, root.mission_id)).toBeNull();
      expect(count()).toBe(1);
      expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_repair_dispatched')).toBeDefined();
      await observer.scan();
      expect(f.rig.missions.events(root.mission_id).filter(event => event.kind.startsWith('ci_scan_'))).toEqual([]);
      expect(readCiScanHealth(f.rig.db, root.mission_id)).toBeNull();
      expect(count()).toBe(1);
      expect(refusals()).toEqual([expected]);
      expect(readCiChain(f.rig.db, root)).not.toHaveProperty('repair_refused');
    } finally { await observer.stop(); f.close(); }
  });

  it('dispatches on first admission without a refusal', async () => {
    const f = fixture();
    const { observer, root, count, refusals } = setup(f);
    try {
      await observer.scan();
      expect(count()).toBe(1);
      expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_repair_dispatched')).toBeDefined();
      expect(refusals()).toEqual([]);
    } finally { await observer.stop(); f.close(); }
  });

  it('rolls back the failure observation when recording the refusal throws, then retries', async () => {
    const f = fixture();
    const { root, observer, count, refusals } = setup(f);
    try {
      hold(f, root, 'review');
      const record = f.rig.missions.record.bind(f.rig.missions);
      let fail = true;
      const spy = vi.spyOn(f.rig.missions, 'record').mockImplementation((...args) => {
        if (fail && args[1] === 'ci_repair_dispatch_refused') { fail = false; throw Error('refusal write failed'); }
        return record(...args);
      });
      try {
        await observer.scan();
        expect(fail).toBe(false);
        expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_failure_observed')).toBeUndefined();
        expect(refusals()).toEqual([]);
        expect(count()).toBe(0);
        await observer.scan();
        expect(latestCiEvent(f.rig.missions, root.mission_id, 'ci_failure_observed')).toBeDefined();
        expect(refusals()).toHaveLength(1);
      } finally { spy.mockRestore(); }
    } finally { await observer.stop(); f.close(); }
  });
});

describe('local-failure hold at the App E release boundary', () => {
  type Timing = 'before request' | 'before authentication' | 'before CI' | 'before reservation' | 'before release' | 'after release' | 'baseline';
  function setup(f: ReturnType<typeof fixture>, timing: Timing) {
    f.writeRelease();
    const root = f.seed(missionId => {
      const hp = new HostProcessStore(f.rig.attention, f.rig.owner, { clock: () => 2060 });
      for (const [index, kind] of (['git_push', 'gh_pr_create'] as const).entries()) {
        const opId = `hp_${String(index + 1).repeat(32)}`;
        hp.launching({ op_id: opId, mission_id: missionId, kind,
          remote_target: remoteTargetOf(ciPolicy.repository, branch), local_target: '/isolated/fixture',
          argv_digest: 'a'.repeat(64), boot_id: 'fixture', marker: { path: `/isolated/${index}`, dev: '1', ino: String(index + 1) } });
        hp.registered(opId, { pid: 4242, pgid: 4242, leader_start: null });
        hp.release(opId, () => {});
        hp.stopped(opId, { proof: 'group_empty+marker_unheld', detail: {}, exit_code: 0 });
      }
    });
    const policy: CiMergerPolicy = { ...SANDBOX_MERGER_POLICY, repository: ciPolicy.repository, repositoryId: ciPolicy.repositoryId,
      ci: ciPolicy, installationId: 7002, qualityRulesetId: 31, updateRulesetId: 32, missionRulesets: { writers: 33, history: 34 } };
    const binding = { ...target, repository: policy.repository, repositoryId: policy.repositoryId };
    const repo = { id: policy.repositoryId, full_name: policy.repository };
    const comment = { id: 271, body: `osstack-ci-pilot-merge ${head} ${base}`, user: { id: policy.watcherId, type: 'User' },
      created_at: new Date(2500).toISOString(), updated_at: new Date(2500).toISOString(), author_association: 'MEMBER' };
    const store = f.rig.missions;
    const chain = f.rig.chains.createLiveChain({ root_mission_id: root.mission_id, repository: policy.repository,
      pr_number: target.pr, branch, base_ref: 'main', published_head: head, published_base: base, trace_id: 'hold',
      grant: { kind: 'live', version: 1, rounds: 1 } }, 2200);
    // Install the direct fixture grant at the precise hand-off boundary being tested.
    store.db.exec('DROP TRIGGER engineering_local_failure_grant_monotonic');
    const optIn = () => store.db.prepare(`UPDATE engineering_revision_chains SET
      grant_json=json_set(grant_json,'$.version',2,'$.local_failure',json('{}')),revision=revision+1 WHERE chain_id=?`).run(chain.chain_id);
    const event = (kind: string) => latestCiEvent(store, root.mission_id, kind);
    let comments = 0, insideWrite = false;
    const rest = vi.fn<ReturnType<typeof createSandboxCiReader>['rest']>(async path => {
      if (path.endsWith('/pulls/17')) return { ok: true, body: { number: 17, state: 'open', merged: false,
        head: { sha: head, ref: branch, repo }, base: { sha: base, ref: 'main', repo }, user: { id: policy.publisherId, type: 'Bot' } } };
      if (path.includes('/contents/')) {
        const workflow = ciPolicy.jobs.map(job => job.workflow ?? ciPolicy).find(item => path.includes(`/${item.workflowPath}?`));
        return { ok: !!workflow, body: { sha: workflow?.workflowBlob, type: 'file' } };
      }
      if (path.includes('/check-suites?')) return { ok: true, body: { total_count: 0, check_suites: [] } };
      if (path.includes('/issues/17/comments?')) {
        if (timing === 'before authentication') optIn();
        return { ok: true, body: [comment] };
      }
      if (path.endsWith('/issues/comments/271')) {
        comments++;
        if ((timing === 'before reservation' && comments === 2) || (timing === 'before release' && insideWrite)) optIn();
        return { ok: true, body: comment };
      }
      return { ok: false };
    });
    const ci: ReturnType<typeof createSandboxCiReader> = {
      latestAttempt: async () => { throw Error('no failure'); },
      observeLatestJob: async (q, job) => ({ outcome: 'success', run_id: job.workflowId, workflow_id: job.workflowId, attempt: 1,
        ...(job.workflowSet ? { runSnapshot: 'same-attempts' } : {}),
        check_run_id: 10, check_suite_id: 11, job_id: 12, job_name: q.name, runner_labels: job.runnerLabels,
        matrix: job.matrix, workflow_path: job.workflowPath, head, base, app_id: ciPolicy.actionsAppId }),
      rest,
    };
    const observe = vi.fn<SandboxAppEPorts['observe']>(async () => {
      if (timing === 'before CI') optIn();
      return {
        binding, complete: true, open: true, draft: false, publisherId: policy.publisherId, headRepositoryId: policy.repositoryId,
        baseRef: 'main', baseTip: base, mergeable: true, reviewDecision: 'APPROVED', labels: ['verified'], blockers: [], unresolvedThreads: 0,
        currentChangesRequested: false, watcher: { userId: policy.watcherId, type: 'User', state: 'APPROVED', head, counted: true },
        quality: { id: 31, active: true, appliesToMain: true, bypassActors: [], requiredChecksEnforced: true, approvalEnforced: true,
          threadsEnforced: true, lastPushApprovalEnforced: true },
        update: { id: 32, active: true, appliesToMain: true, restrictsUpdates: true,
          bypassActors: [{ actorId: policy.appId, actorType: 'Integration', mode: 'pull_request' }] },
      };
    });
    const written = vi.fn();
    const merge = vi.fn<SandboxAppEPorts['merge']>(async (_request, beforeWrite) => {
      insideWrite = true;
      await beforeWrite();
      if (timing === 'after release') {
        expect(event('ci_app_e_merge_released')).toBeDefined();
        expect(store.db.inTransaction).toBe(false);
        optIn();
      }
      written();
      return { merged: true, sha: mergedHead };
    });
    const readback = vi.fn<SandboxAppEPorts['readback']>(async () => ({ binding, merged: true, actorVerified: true,
      actorType: 'Bot', actorUserId: policy.actorId, actorAppId: policy.appId, sha: mergedHead, parents: [base] }));
    const service = createSandboxCiMerge({ store, scopeId: root.scope_id, now: () => 3000, enabled: () => true,
      writeEnabled: () => true, ci, policy, github: () => ({ observe, merge, readback }) });
    if (timing === 'before request') optIn();
    const request = () => service.request(root, root, target, new AbortController().signal);
    const accepts = () => service.acceptsMerge(root, root, target, { id: policy.actorId, type: 'Bot' }, mergedHead);
    const events = () => store.events(root.mission_id);
    return { request, accepts, events, event, optIn, rest, observe, merge, readback, written, chain, policy };
  }

  it('sends the baseline merge and recognizes its released hand-off after opt-in', async () => {
    const f = fixture();
    try {
      const m = setup(f, 'baseline');
      await m.request();
      expect(m.written).toHaveBeenCalledOnce();
      expect(m.event('ci_app_e_merge_confirmed')).toBeDefined();
      const accepted = m.accepts();
      expect(accepted).toEqual({ handoff_comment_id: 271, app_id: m.policy.appId });
      m.optIn();
      expect(m.accepts()).toEqual(accepted);
    } finally { f.close(); }
  });

  it('records a held reason once per head and reason before any remote calls', async () => {
    const f = fixture();
    try {
      const m = setup(f, 'before request');
      const holds = () => m.events().filter(e => e.kind === 'local_failure_merge_held').map(e => JSON.parse(e.payload_json));
      const payload = { pr: target.pr, head, base, reason: 'verification_pending' };
      await m.request();
      await m.request();
      expect(holds()).toEqual([payload]);
      // Simulate an unreadable stored grant to exercise a reason change on the same head.
      f.rig.db.exec('DROP TRIGGER engineering_chain_grant_monotonic');
      f.rig.db.pragma('ignore_check_constraints=ON');
      f.rig.db.prepare("UPDATE engineering_revision_chains SET grant_json='{',revision=revision+1 WHERE chain_id=?").run(m.chain.chain_id);
      await m.request();
      expect(holds()).toEqual([payload, { ...payload, reason: 'verify_merge_unverified' }]);
      for (const port of [m.rest, m.observe, m.merge, m.readback]) expect(port).not.toHaveBeenCalled();
      expect(m.event('ci_app_e_merge_reserved')).toBeUndefined();
    } finally { f.close(); }
  });

  it.each(['before authentication', 'before CI'] as const)('stops remote reads on opt-in %s', async timing => {
    const f = fixture();
    try {
      const m = setup(f, timing);
      await m.request();
      const paths = m.rest.mock.calls.map(([path]) => path);
      const prefix = 'repos/' + ciPolicy.repository;
      expect(paths).toEqual([`${prefix}/issues/17/comments?per_page=100&page=1`,
        ...(timing === 'before CI' ? [`${prefix}/issues/comments/271`] : [])]);
      expect(m.observe).toHaveBeenCalledTimes(timing === 'before CI' ? 1 : 0);
      expect(m.event('local_failure_merge_held')).toBeUndefined();
      expect(m.event('ci_app_e_merge_reserved')).toBeUndefined();
      expect(m.merge).not.toHaveBeenCalled();
    } finally { f.close(); }
  });

  it.each(['before reservation', 'before release'] as const)('blocks opt-in committed %s', async timing => {
    const f = fixture();
    try {
      const m = setup(f, timing);
      await m.request();
      expect(JSON.parse(f.rig.chains.get(m.chain.chain_id).grant_json).version).toBe(2);
      expect(!!m.event('ci_app_e_merge_reserved')).toBe(timing === 'before release');
      expect(m.merge).toHaveBeenCalledTimes(timing === 'before release' ? 1 : 0);
      expect(m.event('local_failure_merge_held')).toBeUndefined();
      expect(m.event('ci_app_e_merge_released')).toBeUndefined();
      expect(m.written).not.toHaveBeenCalled();
      expect(m.readback).not.toHaveBeenCalled();
      expect(m.event('ci_app_e_merge_confirmed')).toBeUndefined();
    } finally { f.close(); }
  });

  it('completes a released write when opt-in commits after release and ignores the next request', async () => {
    const f = fixture();
    try {
      const m = setup(f, 'after release');
      await m.request();
      expect(m.event('ci_app_e_merge_confirmed')).toBeDefined();
      expect(JSON.parse(f.rig.chains.get(m.chain.chain_id).grant_json).version).toBe(2);
      const events = m.events(), reads = m.rest.mock.calls.length;
      await m.request();
      expect(m.events()).toEqual(events);
      expect(m.rest).toHaveBeenCalledTimes(reads);
      expect(m.merge).toHaveBeenCalledOnce();
      expect(m.written).toHaveBeenCalledOnce();
    } finally { f.close(); }
  });
});
