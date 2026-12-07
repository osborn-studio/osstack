import { describe, expect, it, vi } from "vitest";
import { handleTaskCommand, TASK_HELP, type TaskCommandDeps } from "./task-command.js";

function commandDeps() {
  const rpc = vi.fn<TaskCommandDeps["rpc"]>(async () => ({
    ok: true,
    result: { state: "completed" },
  }));
  const submit = vi.fn<TaskCommandDeps["submit"]>(async () => 0);
  const observe = vi.fn<TaskCommandDeps["observe"]>(async () => 0);
  const stdout = vi.fn<(line: string) => void>();
  const stderr = vi.fn<(line: string, detail?: string) => void>();
  return { deps: { rpc, submit, observe, stdout, stderr }, rpc, submit, observe, stdout, stderr };
}

describe("task command module", () => {
  it("maps submit routing flags and context without changing the prompt", async () => {
    const { deps, submit } = commandDeps();

    expect(await handleTaskCommand([
      "submit",
      "continue", "the", "migration",
      "--kind", "code.typescript",
      "--agent", "codex-cli",
      "--tag", "relay",
      "--max-iter", "8",
      "--repo", "/repo",
    ], deps)).toBe(0);

    expect(submit).toHaveBeenCalledWith({
      prompt: "continue the migration",
      kind: "code.typescript",
      agent_id: "codex-cli",
      context: {
        tag: "relay",
        max_iterations: 8,
        repo_path: "/repo",
      },
    });
  });

  it("routes status through the run status RPC", async () => {
    const { deps, rpc, stdout } = commandDeps();

    expect(await handleTaskCommand(["status", "run_1"], deps)).toBe(0);

    expect(rpc).toHaveBeenCalledWith("run.status", { run_id: "run_1" });
    expect(stdout).toHaveBeenCalledWith(JSON.stringify({ state: "completed" }, null, 2));
  });

  it("routes cancel through the task cancellation RPC", async () => {
    const { deps, rpc } = commandDeps();

    expect(await handleTaskCommand(["cancel", "run_1"], deps)).toBe(0);

    expect(rpc).toHaveBeenCalledWith("task.cancel", { run_id: "run_1" });
  });

  it("passes the optional sequence cursor to the observe stream", async () => {
    const { deps, observe } = commandDeps();

    expect(await handleTaskCommand(["observe", "run_1", "17"], deps)).toBe(0);

    expect(observe).toHaveBeenCalledWith("run_1", 17);
  });

  // W17 class (task_96350375): a help flag was submitted as the prompt "--help".
  it.each([
    [["submit", "--help"]],
    [["submit", "-h"]],
    [["submit", "fix", "the", "bug", "--help"]],
    [["submit", "--agent", "codex-cli", "-h"]],
    [["status", "--help"]],
    [["cancel", "-h"]],
    [["observe", "run_1", "--help"]],
    [["--help"]],
    [["-h"]],
    [["help"]],
    [[]],
  ])("prints help without touching the daemon (%j)", async (args) => {
    const { deps, rpc, submit, observe, stdout, stderr } = commandDeps();

    expect(await handleTaskCommand(args, deps)).toBe(0);

    expect(stdout).toHaveBeenCalledWith(TASK_HELP);
    expect(stderr).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
  });

  it.each([
    [["submit", "fix", "--model", "gpt"], "unknown flag --model"],
    [["submit", "fix", "--kind"], "--kind requires a value"],
    [["submit", "fix", "--kind", "--agent", "codex-cli"], "--kind requires a value"],
    [["submit", "fix", "--tag", "a", "--tag", "b"], "repeated flag --tag"],
    [["submit", "fix", "--max-iter", "zero"], "--max-iter requires a positive integer"],
    [["status", "run_1", "--json"], "unexpected argument --json"],
    [["cancel", "run_1", "run_2"], "unexpected argument run_2"],
    [["observe", "run_1", "next"], "seq must be a non-negative integer"],
  ])("rejects %j with exit 2 and submits nothing", async (args, reason) => {
    const { deps, rpc, submit, observe, stderr } = commandDeps();

    expect(await handleTaskCommand(args, deps)).toBe(2);

    expect(stderr).toHaveBeenCalledWith(`osstack task: ${reason}\n${TASK_HELP}`);
    expect(submit).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
  });

  it("submits words after -- as prompt text", async () => {
    const { deps, submit } = commandDeps();

    expect(await handleTaskCommand(["submit", "--agent", "codex-cli", "--", "explain", "--help"], deps)).toBe(0);

    expect(submit).toHaveBeenCalledWith({ prompt: "explain --help", agent_id: "codex-cli" });
  });
});
