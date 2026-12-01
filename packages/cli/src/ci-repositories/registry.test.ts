import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALPHA_CI_POLICY, PRODUCTION_CI_POLICY, SANDBOX_CI_POLICY, PRODUCTION_CI_REPOSITORIES, productionCiPath, productionCiPolicy, parseCiRepository } from '../contained-mission-ci-policy.js';
import sandbox from './osborn-studio__osstack-bridge-sandbox.json';
import pilot from './osborn-studio__osstack.json';

// Frozen snapshots of the policies before the registry migration.
const expected = [
  {
    "repository": "osborn-studio/osstack-bridge-sandbox",
    "repositoryId": 1446327922,
    "publisherActorId": 352680398,
    "actionsAppId": 15368,
    "workflowId": 407532337,
    "workflowPath": ".github/workflows/ci.yml",
    "workflowBlob": "562d683c3e9ab500aea73f09278a00d4cc266db1",
    "jobs": [
      {
        "name": "check",
        "matrix": {},
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Run test ! -e PROBE_FAIL"
      },
      {
        "name": "graph-macos-fixtures (22)",
        "matrix": {
          "node": "22"
        },
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Run test ! -e PROBE_FAIL"
      },
      {
        "name": "graph-macos-fixtures (24)",
        "matrix": {
          "node": "24"
        },
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Run test ! -e PROBE_FAIL"
      },
      {
        "name": "graph-runtime-matrix (20.6.0)",
        "matrix": {
          "node": "20.6.0"
        },
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Run test ! -e PROBE_FAIL"
      },
      {
        "name": "graph-runtime-matrix (22.23.1)",
        "matrix": {
          "node": "22.23.1"
        },
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Run test ! -e PROBE_FAIL"
      }
    ]
  },
  {
    "repository": "osborn-studio/osstack",
    "repositoryId": 1255570742,
    "publisherActorId": 352680398,
    "actionsAppId": 15368,
    "workflowId": 294875045,
    "workflowPath": ".github/workflows/ci.yml",
    "workflowBlob": "ce71337221241b66f6f7caacd859c60bc48311ed",
    "jobs": [
      {
        "name": "graph-macos-fixtures (22)",
        "matrix": {
          "node": "22"
        },
        "runnerLabels": [
          "macos-15"
        ],
        "failureStep": "Graph fixtures through macOS temporary-path alias"
      },
      {
        "name": "graph-macos-fixtures (24)",
        "matrix": {
          "node": "24"
        },
        "runnerLabels": [
          "macos-15"
        ],
        "failureStep": "Graph fixtures through macOS temporary-path alias"
      },
      {
        "name": "check",
        "matrix": {},
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Test"
      },
      {
        "name": "graph-runtime-matrix (20.6.0)",
        "matrix": {
          "node": "20.6.0"
        },
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Graph worker and durable SQLite runtime"
      },
      {
        "name": "graph-runtime-matrix (22.23.1)",
        "matrix": {
          "node": "22.23.1"
        },
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Graph worker and durable SQLite runtime"
      },
      {
        "name": "bridge-offline-node-tests",
        "matrix": {},
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Bridge offline Node contracts"
      },
      {
        "name": "verify-portable-cli",
        "matrix": {},
        "runnerLabels": [
          "ubuntu-latest"
        ],
        "failureStep": "Portable CLI verification"
      }
    ]
  },
  {
    "repository": "osborn-studio/osbornalpha",
    "repositoryId": 1240386792,
    "publisherActorId": 352680398,
    "actionsAppId": 15368,
    "workflowId": 342738089,
    "workflowPath": ".github/workflows/ci.yml",
    "workflowBlob": "9fe8fccdc25d4dd746f88f482d206502cc0ff8c0",
    "jobs": [
      {
        "name": "test",
        "matrix": {},
        "runnerLabels": [
          "ubuntu-24.04"
        ],
        "failureStep": "Unit and real database tests (critical suites may not skip)"
      },
      {
        "name": "provider-date-ingress",
        "matrix": {},
        "runnerLabels": [
          "ubuntu-24.04"
        ],
        "failureStep": "Strict provider date ingress regressions",
        "workflow": {
          "workflowId": 410444879,
          "workflowPath": ".github/workflows/industry-release-audit.yml",
          "workflowBlob": "e1657f0d3616c71b80dc6a4eef89f23c8ccf379b"
        }
      },
      {
        "name": "source-fixtures",
        "matrix": {},
        "runnerLabels": [
          "ubuntu-24.04"
        ],
        "failureStep": "Actual handler contracts",
        "workflow": {
          "workflowId": 410445349,
          "workflowPath": ".github/workflows/macro-source-integration.yml",
          "workflowBlob": "25568f1a0b238f48d2b5bf5283f975f5f56c3e06"
        }
      }
    ]
  }
] as const;

const PILOT_PATH = /^(?:packages\/[a-z][a-z0-9-]*\/src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.tsx?|docs\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.md|\.changeset\/[a-zA-Z0-9_-]+\.md)$/u;
const ALPHA_PILOT_PATH = /^(?:src\/(?:app|components|i18n|lib)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.tsx?|docs\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.md)$/u;

const edgeCases = [
  '', '..', 'docs/../file.md', '/docs/readme.md', 'packages/Pkg/src/file.ts',
  'packages/1pkg/src/f.ts', 'packages/a_b/src/f.ts', 'packages/a-b0/src/a.d.ts',
  'packages/a/src/.d.ts', 'packages/a/src/a..ts', 'packages/a/src/d.ot/f.ts',
  '.changeset/a/b.md', '.changeset/a.b.md', '.changeset/ok_-.md',
  'docs/a.md/', 'docs//a.md', 'docs/a.md\n', 'docs/日本語.md', 'docs/a\\b.md',
  'docs/.md', 'docs/_-.md', 'docs/a...md', 'src/app/a.d.ts',
  'src/lib/f.tsx', 'src/components/A/_x.tsx', 'src/i18n/fr.ts', 'src/apps/f.ts',
  'docs/' + 'a'.repeat(256) + '.md', 'packages/a/src/' + 'a/'.repeat(130) + 'f.ts',
];

function samplePaths() {
  let state = 0x5eeda;
  function next(max: number) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * max);
  }
  const pick = (values: string[]) => values[next(values.length)]!;
  const samples = new Set(edgeCases);
  while (samples.size < 5028) {
    const prefix = pick(['packages/a/src', 'packages/pkg-2/src', 'packages/AB/src', 'docs',
      '.changeset', 'src/app', 'src/components', 'src/i18n', 'src/lib', 'src/', '/docs']);
    const parts = [prefix];
    for (let i = next(4); i > 0; i--) parts.push(pick(['a', '_-1', '..', '', 'A', 'a.b', 'é']));
    const stem = Array.from({ length: 1 + next(12) }, () => pick(['a', 'Z', '0', '-', '_', '.', 'é', ' '])).join('');
    parts.push(stem + pick(['.ts', '.tsx', '.md', '.TS', '.js', '.d.ts', '']));
    samples.add(parts.join('/'));
  }
  return [...samples];
}

describe('reviewed CI repositories', () => {
  it('registers every reviewed JSON file under its repository name', () => {
    const files = readdirSync(new URL('.', import.meta.url)).filter(name => name.endsWith('.json'));
    const repositories = [SANDBOX_CI_POLICY.repository, ...PRODUCTION_CI_REPOSITORIES];
    expect(files.sort()).toStrictEqual(repositories.map(repo => repo.replace('/', '__') + '.json').sort());
  });

  it('preserves every field and job order', () => {
    expect([SANDBOX_CI_POLICY, PRODUCTION_CI_POLICY, ALPHA_CI_POLICY]).toStrictEqual(expected);
    expect(PRODUCTION_CI_REPOSITORIES).toStrictEqual([expected[1].repository, expected[2].repository]);
    for (const policy of [PRODUCTION_CI_POLICY, ALPHA_CI_POLICY]) expect(productionCiPolicy(policy.repository)).toBe(policy);
    for (const repo of [SANDBOX_CI_POLICY.repository, 'unknown', '__proto__']) {
      expect(productionCiPolicy(repo)).toBeUndefined();
      expect(productionCiPath(repo, 'docs/a.md')).toBe(false);
    }
  });

  it('matches both legacy regexes on 5,028 distinct paths', () => {
    for (const path of samplePaths()) {
      expect(productionCiPath(expected[1].repository, path), path).toBe(PILOT_PATH.test(path));
      expect(productionCiPath(expected[2].repository, path), path).toBe(ALPHA_PILOT_PATH.test(path));
    }
  });

  const badEntries: [string, unknown][] = [
    ['wrong filename', { ...pilot, repository: 'other/repo' }],
    ['invalid repository slug', { ...pilot, repository: '../bad/repo' }],
    ['unknown kind', { ...pilot, kind: 'other' }],
    ['sandbox with paths', { ...sandbox, paths: [] }],
    ['missing production paths', { ...pilot, paths: undefined }],
    ['empty production paths', { ...pilot, paths: [] }],
    ['unknown root field', { ...pilot, repo: 'typo' }],
    ['unsafe ID', { ...pilot, repository_id: 2 ** 53 }],
    ['invalid actor', { ...pilot, publisher_actor_id: -1 }],
    ['invalid app', { ...pilot, actions_app_id: '15368' }],
    ['mismatched publisher actor', { ...pilot, publisher_actor_id: pilot.publisher_actor_id + 1 }],
    ['mismatched Actions app', { ...sandbox, actions_app_id: sandbox.actions_app_id + 1 }],
    ['invalid workflow path', { ...pilot, workflow: { ...pilot.workflow, path: '../ci.yml' } }],
    ['invalid workflow blob', { ...pilot, workflow: { ...pilot.workflow, blob: 'abc' } }],
    ['unknown workflow field', { ...pilot, workflow: { ...pilot.workflow, ref: 'HEAD' } }],
    ['empty jobs', { ...pilot, jobs: [] }],
    ['unknown job field', { ...pilot, jobs: [{ ...pilot.jobs[0], extra: true }] }],
    ['invalid matrix', { ...pilot, jobs: [{ ...pilot.jobs[0], matrix: { node: 22 } }] }],
    ['missing runner labels', { ...pilot, jobs: [{ ...pilot.jobs[0], runner_labels: [] }] }],
    ['empty step', { ...pilot, jobs: [{ ...pilot.jobs[0], failure_step: '' }] }],
    ['invalid job workflow', { ...pilot, jobs: [{ ...pilot.jobs[0], workflow: { ...pilot.workflow, id: 0 } }] }],
    ...['', '/docs', 'docs//a', '..', 'docs/**'].map(prefix =>
      [`invalid prefix "${prefix}"`, { ...pilot, paths: [{ prefix, extensions: ['.md'] }] }] as [string, unknown]),
    ['empty extensions', { ...pilot, paths: [{ prefix: 'docs', extensions: [] }] }],
    ['invalid extension', { ...pilot, paths: [{ prefix: 'docs', extensions: ['md'] }] }],
    ['invalid simple_leaf', { ...pilot, paths: [{ ...pilot.paths[0], simple_leaf: 'yes' }] }],
    ['unknown rule field', { ...pilot, paths: [{ ...pilot.paths[0], extra: true }] }],
  ];
  it.each(badEntries)('refuses %s', (_, data) => {
    const filename = (data as { kind: string }).kind === 'sandbox'
      ? 'osborn-studio__osstack-bridge-sandbox.json' : 'osborn-studio__osstack.json';
    expect(() => parseCiRepository(filename, data)).toThrow('CI_REPOSITORY_INVALID');
  });
});
