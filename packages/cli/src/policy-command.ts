// `osstack policy check` — read-only validation of the workspace policy files
// (`.osstack/repo.yaml` + `.osstack/policy.yaml`). Prints mode/budgets/category
// lists or the precise fail-closed validation errors. Exit 0 = both valid (or
// both absent => legacy mode); exit 1 = any file present-but-invalid. This
// command never writes — it is the onboarding/inspection surface for the policy
// profile loader (POLICY_PROFILE_V1).

import { isAbsolute, join } from "node:path";
import {
  loadPolicyProfile,
  loadRepoConfig,
  type PolicyChangeCategory,
  type PolicyProfile,
  type RepoConfig,
} from "@osstack/core";
import { flag, hasFlag, printJson } from "./supervisor-cli-support.js";

export async function handlePolicyCommand(args: string[]): Promise<number> {
  const sub = args[0];
  const rest = args.slice(1);
  // A help flag anywhere prints help before any DB open, write or subprocess.
  if (sub === "help" || sub === undefined || args.includes("--help") || args.includes("-h")) {
    printPolicyHelp();
    return 0;
  }
  if (sub === "check") return await policyCheck(rest);
  console.error(`osstack: unknown policy subcommand "${sub}"`);
  return 1;
}

async function policyCheck(args: string[]): Promise<number> {
  const repoPathRaw = flag(args, "--repo-path") ?? process.cwd();
  const repoPath = isAbsolute(repoPathRaw) ? repoPathRaw : join(process.cwd(), repoPathRaw);
  const json = hasFlag(args, "--json");

  let repoConfig: RepoConfig | undefined;
  let policyProfile: PolicyProfile | undefined;
  let repoError: string | undefined;
  let policyError: string | undefined;
  try {
    repoConfig = await loadRepoConfig(repoPath);
  } catch (err) {
    repoError = errMessage(err);
  }
  try {
    policyProfile = await loadPolicyProfile(repoPath);
  } catch (err) {
    policyError = errMessage(err);
  }

  const valid = repoError === undefined && policyError === undefined;
  const legacyMode = valid && repoConfig === undefined && policyProfile === undefined;

  if (json) {
    printJson({
      repo_path: repoPath,
      valid,
      legacy_mode: legacyMode,
      repo_config: repoConfig ?? null,
      policy_profile: policyProfile ?? null,
      ...(repoError !== undefined ? { repo_error: repoError } : {}),
      ...(policyError !== undefined ? { policy_error: policyError } : {}),
    });
    return valid ? 0 : 1;
  }

  if (repoError !== undefined) console.error(`osstack: ${repoError}`);
  if (policyError !== undefined) console.error(`osstack: ${policyError}`);
  if (!valid) return 1;

  if (legacyMode) {
    console.log(`${repoPath}: no policy files (legacy mode)`);
    return 0;
  }

  if (repoConfig !== undefined) {
    console.log(
      `repo: product=${repoConfig.product} role=${repoConfig.role} default_branch=${repoConfig.default_branch}`,
    );
    console.log(`  verify_command: ${repoConfig.verify_command}`);
    if (repoConfig.schema_version === 2) {
      console.log(
        `  autonomy: max_auto_risk=${repoConfig.autonomy.max_auto_risk} require_independent_evaluator=${repoConfig.autonomy.require_independent_evaluator}`,
      );
      console.log(
        `  git: remote=${repoConfig.git.remote} branch_prefix=${repoConfig.git.branch_prefix} merge_strategy=${repoConfig.git.merge_strategy} auto_merge=${repoConfig.git.auto_merge} protected_branches=${repoConfig.git.protected_branches.join(",")}`,
      );
      console.log(
        `  verification: quick=${repoConfig.verification.quick.length} standard=${repoConfig.verification.standard.length} release=${repoConfig.verification.release.length}`,
      );
    }
  } else {
    console.log("repo: (no .osstack/repo.yaml)");
  }

  if (policyProfile !== undefined) {
    console.log(`policy: mode=${policyProfile.mode} auto_apply=${policyProfile.auto_apply}`);
    console.log(`  allowed_auto_changes: ${formatCategories(policyProfile.allowed_auto_changes)}`);
    console.log(`  requires_approval: ${formatCategories(policyProfile.requires_approval)}`);
    console.log(`  forbidden: ${formatCategories(policyProfile.forbidden)}`);
    if (policyProfile.budgets !== undefined) {
      const b = policyProfile.budgets;
      console.log(
        `  budgets: max_iterations=${b.max_iterations ?? "-"} max_runtime_minutes=${b.max_runtime_minutes ?? "-"} max_cost_usd=${b.max_cost_usd ?? "-"}`,
      );
    }
  } else {
    console.log("policy: (no .osstack/policy.yaml)");
  }
  return 0;
}

function formatCategories(categories: PolicyChangeCategory[] | undefined): string {
  return categories === undefined || categories.length === 0 ? "(none)" : categories.join(", ");
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function printPolicyHelp(): void {
  console.log(`osstack policy — inspect the workspace policy profile (read-only)

  policy check [--repo-path P] [--json]
      Validate .osstack/repo.yaml + .osstack/policy.yaml and print
      mode/budgets/category lists, or the precise validation errors.
      Exit 0 = both valid (or both absent => legacy mode); exit 1 = any invalid.
`);
}
