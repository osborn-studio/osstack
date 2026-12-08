import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Every daemon RPC opens a socket through node:net connect. Help must never get there.
const net = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("node:net", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:net")>()),
  connect: net.connect,
}));

import { main } from "./bin.js";

let root: string;
let logs: string[];
let errors: string[];
const saved = { cwd: process.cwd(), home: process.env["OSSTACK_HOME"], socket: process.env["OSSTACK_SOCKET"] };

function tree(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return [relative(root, path), ...(statSync(path).isDirectory() ? tree(path) : [])];
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bin-help-flags-"));
  // The home is not created: a help path that opens the DB or writes config creates it.
  process.env["OSSTACK_HOME"] = join(root, "home");
  process.env["OSSTACK_SOCKET"] = join(root, "daemon.sock");
  mkdirSync(join(root, "cwd"));
  process.chdir(join(root, "cwd"));
  net.connect.mockImplementation(() => {
    throw new Error("help must not connect to the daemon");
  });
  logs = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((...args) => { logs.push(args.map(String).join(" ")); });
  vi.spyOn(console, "error").mockImplementation((...args) => { errors.push(args.map(String).join(" ")); });
});

afterEach(() => {
  process.chdir(saved.cwd);
  for (const [name, value] of [["OSSTACK_HOME", saved.home], ["OSSTACK_SOCKET", saved.socket]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  vi.restoreAllMocks();
  net.connect.mockReset();
  rmSync(root, { recursive: true, force: true });
});

// Each row ran the command or used the help flag as data before this fix:
// daemon RPC (task.submit, task.cancel, kanban.create, loop.start, ...), a
// started daemon, a created state DB, or written files.
const helpCases: string[][] = [
  ["task", "submit", "--help"],
  ["task", "submit", "-h"],
  ["task", "submit", "fix", "the", "bug", "--help"],
  ["task", "cancel", "-h"],
  ["serve", "--help"],
  ["serve", "-h"],
  ["health", "--help"],
  ["status", "-h"],
  ["stats", "--no-github", "--help"],
  ["killswitch", "-h"],
  ["init", "--help"],
  ["init", "dir", "-h"],
  ["dashboard", "--help"],
  ["dashboard", "url", "-h"],
  ["cockpit", "open", "--help"],
  ["kanban", "--help"],
  ["kanban", "board", "-h"],
  ["kanban", "create", "-h"],
  ["kanban", "create", "card", "title", "--help"],
  ["kanban", "comment", "c1", "text", "-h"],
  ["kanban", "events", "--help"],
  ["loop", "run", "--help"],
  ["loop", "start", "-h"],
  ["loop", "enqueue", "do", "it", "--help"],
  ["loop", "stop", "-h"],
  ["daily", "--help"],
  ["daily", "sessions", "-h"],
  ["daily", "unschedule", "-h"],
  ["autonomy", "-h"],
  ["autonomy", "list", "--help"],
  ["stack", "board", "--help"],
  ["stack", "recommend", "-h"],
  ["config", "init", "--help"],
  ["config", "use", "-h"],
  ["skills", "remove", "--help"],
  ["skills", "bless", "-h"],
  ["hermes", "health", "--help"],
  ["hermes", "dashboard", "-h"],
  ["supervise", "register", "-h"],
  ["supervise", "scan", "--help"],
  ["feedback", "assets", "--help"],
  ["adversarial", "list", "-h"],
  ["meta", "eval", "--help"],
  ["evaluator", "list", "--help"],
  ["evaluator", "promote", "--repo", "r", "-h"],
  ["policy", "check", "--help"],
  ["steward", "scan", "-h"],
  ["improve", "propose", "--repo", "r", "--help"],
];

it.each(helpCases.map((argv) => [argv.join(" "), argv] as const))(
  "osstack %s prints help with no RPC, DB or file writes",
  async (_name, argv) => {
    expect(await main([...argv])).toBe(0);

    expect(net.connect).not.toHaveBeenCalled();
    expect(tree(root)).toEqual(["cwd"]);
    expect(errors).toEqual([]);
    expect(logs.join("\n")).toMatch(/usage|osstack [a-z]/i);
  },
);

it.each([
  [["init", "a", "b"], "osstack init: unexpected argument b"],
  [["init", "--force"], "osstack init: unexpected argument --force"],
  [["kanban", "create", "title", "--color", "red"], "osstack kanban: unknown flag --color"],
  [["kanban", "create", "title", "--priority", "high"], "osstack kanban: --priority requires an integer"],
  [["kanban", "create", "title", "--assignee"], "osstack kanban: --assignee requires a value"],
  [["task", "submit", "fix", "--model", "gpt"], "osstack task: unknown flag --model"],
] as const)("osstack %j exits 2 and changes nothing", async (argv, message) => {
  expect(await main([...argv])).toBe(2);

  expect(net.connect).not.toHaveBeenCalled();
  expect(tree(root)).toEqual(["cwd"]);
  expect(errors.join("\n")).toContain(message);
});
