interface TaskCommandRpcResponse {
  ok: boolean;
  result?: unknown;
  error?: { message: string };
}

export interface TaskCommandDeps {
  rpc: (method: string, params?: unknown) => Promise<unknown>;
  submit: (params: Record<string, unknown>) => Promise<number>;
  observe: (runId: string, afterSeq?: number) => Promise<number>;
  stdout?: (line: string) => void;
  stderr?: (line: string, detail?: string) => void;
}

export const TASK_HELP = `Usage:
  osstack task submit <prompt> [--kind K] [--agent A] [--tag T] [--max-iter N] [--repo P]
  osstack task status <run_id>
  osstack task cancel <run_id>
  osstack task observe <run_id> [seq]
submit sends the prompt to the daemon and streams the run events.
--kind sets the routing hint (for example research.ml). --agent selects one adapter.
--tag, --max-iter and --repo set the autoresearch context.
Put -- before prompt words that start with "--".
status, cancel and observe read, abort or replay one run. The daemon must be running.
-h, --help prints this help.`;

const SUBMIT_FLAGS = new Set(["--kind", "--agent", "--tag", "--max-iter", "--repo"]);

/** Help flags count only before `--`: after it, every word is prompt text. */
function wantsHelp(args: readonly string[]): boolean {
  const end = args.indexOf("--");
  const options = end === -1 ? args : args.slice(0, end);
  return options.includes("--help") || options.includes("-h");
}

type SubmitParse = { params: Record<string, unknown> } | { invalid: string };

function parseSubmit(rest: readonly string[]): SubmitParse {
  const flags = new Map<string, string>();
  const promptParts: string[] = [];
  let literal = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (literal) {
      promptParts.push(arg);
    } else if (arg === "--") {
      literal = true;
    } else if (arg.startsWith("--")) {
      if (!SUBMIT_FLAGS.has(arg)) return { invalid: `unknown flag ${arg}` };
      if (flags.has(arg)) return { invalid: `repeated flag ${arg}` };
      const value = rest[++i];
      if (value === undefined || value.startsWith("--")) return { invalid: `${arg} requires a value` };
      flags.set(arg, value);
    } else {
      promptParts.push(arg);
    }
  }
  const prompt = promptParts.join(" ");
  if (!prompt) return { invalid: "task submit requires a prompt" };
  const maxIterations = flags.get("--max-iter");
  if (maxIterations !== undefined && !/^[1-9][0-9]*$/.test(maxIterations)) {
    return { invalid: "--max-iter requires a positive integer" };
  }
  const params: Record<string, unknown> = { prompt };
  const kind = flags.get("--kind");
  if (kind) params["kind"] = kind;
  const agent = flags.get("--agent");
  if (agent) params["agent_id"] = agent;
  const context: Record<string, unknown> = {};
  const tag = flags.get("--tag");
  if (tag) context["tag"] = tag;
  if (maxIterations !== undefined) context["max_iterations"] = Number(maxIterations);
  const repo = flags.get("--repo");
  if (repo) context["repo_path"] = repo;
  if (Object.keys(context).length > 0) params["context"] = context;
  return { params };
}

export async function handleTaskCommand(
  args: string[],
  deps: TaskCommandDeps,
): Promise<number> {
  const stdout = deps.stdout ?? console.log;
  const stderr = deps.stderr ?? console.error;
  const sub = args[0];
  // Arguments are checked before any RPC: a help flag must never become a
  // prompt or a run id (task_96350375 was submitted with the title "--help").
  if (sub === undefined || sub === "help" || wantsHelp(args)) {
    stdout(TASK_HELP);
    return 0;
  }
  const invalid = (reason: string) => {
    stderr(`osstack task: ${reason}\n${TASK_HELP}`);
    return 2;
  };
  if (sub === "submit") {
    const parsed = parseSubmit(args.slice(1));
    if ("invalid" in parsed) return invalid(parsed.invalid);
    return await deps.submit(parsed.params);
  }
  if (sub === "status" || sub === "cancel" || sub === "observe") {
    const runId = args[1];
    if (!runId) {
      stderr(`osstack: task ${sub} requires a run_id`);
      return 1;
    }
    const maxArgs = sub === "observe" ? 3 : 2;
    const extra = args.slice(1, maxArgs).find((arg) => arg.startsWith("-")) ?? args[maxArgs];
    if (extra !== undefined) return invalid(`unexpected argument ${extra}`);
    if (sub === "observe") {
      const seq = args[2];
      if (seq !== undefined && !/^[0-9]+$/.test(seq)) return invalid("seq must be a non-negative integer");
      return await deps.observe(runId, seq === undefined ? undefined : Number(seq));
    }
    const method = sub === "status" ? "run.status" : "task.cancel";
    const response = (await deps.rpc(method, { run_id: runId })) as TaskCommandRpcResponse;
    if (!response.ok) {
      stderr("osstack:", response.error?.message ?? `${sub} failed`);
      return 1;
    }
    stdout(JSON.stringify(response.result, null, 2));
    return 0;
  }
  stderr(`osstack: unknown task subcommand "${sub}"`);
  return 1;
}
