import { z } from 'zod';
import sandbox from '#ci-repositories/osborn-studio__osstack-bridge-sandbox.json' with { type: 'json' };
import pilot from '#ci-repositories/osborn-studio__osstack.json' with { type: 'json' };
import alpha from '#ci-repositories/osborn-studio__osbornalpha.json' with { type: 'json' };
import { CONTAINED_MISSION_ORG } from './contained-mission-org.js';

export interface WorkflowBinding {
  readonly workflowId: number;
  readonly workflowPath: string;
  readonly workflowBlob: string;
}
type JobPolicy = { name: string; matrix: Readonly<Record<string, string>>; runnerLabels: readonly string[]; failureStep: string;
  workflow?: WorkflowBinding };
export interface GithubCiPolicy extends WorkflowBinding {
  readonly repository: string;
  readonly repositoryId: number;
  readonly publisherActorId: number;
  readonly actionsAppId: number;
  readonly jobs: readonly JobPolicy[];
}

const id = z.number().int().positive().safe();
const segment = /^[a-zA-Z0-9_-]+$/u;
const packageName = /^[a-z][a-z0-9-]*$/u;
const stem = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u;
const workflow = z.object({
  id, path: z.string().regex(/^\.github\/workflows\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.ya?ml$/u),
  blob: z.string().regex(/^[0-9a-f]{40}$/u),
}).strict();

// Prefix segments match literally. A whole "*" segment matches one package name.
// After the prefix, allow zero or more ASCII segment directories and a dotted stem.
// simple_leaf restricts the suffix to one undotted stem and its listed extension.
const pathRule = z.object({
  prefix: z.string().refine(prefix => prefix.split('/').every(part =>
    part === '*' || /^\.?[a-zA-Z0-9_-]+$/u.test(part))),
  extensions: z.array(z.string().regex(/^\.[a-zA-Z0-9]+$/u)).nonempty(),
  simple_leaf: z.literal(true).optional(),
}).strict();
const job = z.object({
  name: z.string().min(1), matrix: z.record(z.string()), runner_labels: z.array(z.string().min(1)).nonempty(),
  failure_step: z.string().min(1), workflow: workflow.optional(),
}).strict();
const common = z.object({
  repository: z.string().regex(/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u),
  repository_id: id,
  publisher_actor_id: z.literal(CONTAINED_MISSION_ORG.publisherActorId),
  actions_app_id: z.literal(CONTAINED_MISSION_ORG.actionsAppId),
  workflow, jobs: z.array(job).nonempty(),
}).strict();
const entry = z.discriminatedUnion('kind', [
  common.extend({ kind: z.literal('sandbox') }),
  common.extend({ kind: z.literal('production'), paths: z.array(pathRule).nonempty() }),
]);

export function parseCiRepository(filename: string, data: unknown) {
  const result = entry.safeParse(data);
  if (!result.success || filename !== result.data.repository.replace('/', '__') + '.json') {
    throw Error('CI_REPOSITORY_INVALID');
  }
  return result.data;
}

function binding(value: z.infer<typeof workflow>): WorkflowBinding {
  return { workflowId: value.id, workflowPath: value.path, workflowBlob: value.blob };
}

function register(filename: string, data: unknown) {
  const value = parseCiRepository(filename, data);
  const policy: GithubCiPolicy = {
    repository: value.repository, repositoryId: value.repository_id, publisherActorId: value.publisher_actor_id,
    actionsAppId: value.actions_app_id, ...binding(value.workflow),
    // Read jobs in file order. The pilot checks macOS before the dependent Ubuntu job.
    jobs: value.jobs.map(job => ({
      name: job.name, matrix: job.matrix, runnerLabels: job.runner_labels, failureStep: job.failure_step,
      ...(job.workflow && { workflow: binding(job.workflow) }),
    })),
  };
  return { policy, paths: value.kind === 'production' ? value.paths : undefined };
}

const sandboxEntry = register('osborn-studio__osstack-bridge-sandbox.json', sandbox);
const pilotEntry = register('osborn-studio__osstack.json', pilot);
const alphaEntry = register('osborn-studio__osbornalpha.json', alpha);
const entries = [sandboxEntry, pilotEntry, alphaEntry];

export const SANDBOX_CI_POLICY = sandboxEntry.policy;
export const PRODUCTION_CI_POLICY = pilotEntry.policy;
export const ALPHA_CI_POLICY = alphaEntry.policy;
export const GITHUB_CI_SANDBOX = SANDBOX_CI_POLICY.repository;
export const GITHUB_CI_SANDBOX_ID = SANDBOX_CI_POLICY.repositoryId;
export const GITHUB_CI_PILOT_REPOSITORY = PRODUCTION_CI_POLICY.repository;
export const GITHUB_CI_ALPHA_REPOSITORY = ALPHA_CI_POLICY.repository;

const production = new Map(entries.filter(entry => entry.paths).map(entry => [entry.policy.repository, entry]));
export const PRODUCTION_CI_REPOSITORIES: readonly string[] = [...production.keys()];

export function productionCiPolicy(repository: string): GithubCiPolicy | undefined {
  return production.get(repository)?.policy;
}

export function productionCiPath(repository: string, path: string): boolean {
  const parts = path.split('/');
  const file = parts.pop()!;
  return production.get(repository)?.paths?.some(rule => {
    const prefix = rule.prefix.split('/');
    if (!prefix.every((part, i) => part === '*' ? packageName.test(parts[i] ?? '') : part === parts[i])) return false;
    const directories = parts.slice(prefix.length);
    if ((rule.simple_leaf && directories.length) || !directories.every(part => segment.test(part))) return false;
    const filename = rule.simple_leaf ? segment : stem;
    return rule.extensions.some(ext => file.endsWith(ext) && filename.test(file.slice(0, -ext.length)));
  }) ?? false;
}
