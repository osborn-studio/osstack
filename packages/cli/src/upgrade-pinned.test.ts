import { EventEmitter } from "node:events";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  readlinkSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { detectPinnedRelease } from "./upgrade-pinned.js";
import { handleUpgradeCommand } from "./upgrade.js";

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), fetchRegistryVersion: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("./update-check.js", () => ({ fetchRegistryVersion: mocks.fetchRegistryVersion }));
vi.mock("./graph-upgrade-guard.js", () => ({ assertGraphUpgradeSafe: async () => {} }));

const current = "1.0.0";
const target = "1.2.0";
const allowScripts = "--allow-scripts=better-sqlite3,protobufjs";
const read = (path: string) => readFileSync(path, "utf8");
const pkg = (dir: string) => join(dir, "lib/node_modules/@osstack/cli");
function put(path: string, text: string, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode });
}
function snapshot(dir: string) {
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).sort().map(name => {
    const path = join(dir, name);
    const stat = lstatSync(path);
    return [name, stat.mode, stat.isSymbolicLink() ? readlinkSync(path) : stat.isFile() ? read(path) : ""];
  });
}
let tmp: string, releases: string, old: string, node: string, launcher: string, plist: string;
let home: string, db: string, globalRoot: string, oldPlist: string, next: string;
let events: string[], fail: string, running: string;
async function callRpc(method: string) {
  events.push(method);
  return { ok: true, result: { version: running } };
}
const rpc = vi.fn(callRpc);

beforeEach(() => {
  rpc.mockImplementation(callRpc);
  tmp = mkdtempSync(join(tmpdir(), "upgrade-pinned-"));
  releases = join(tmp, "releases");
  old = join(releases, "original");
  node = join(tmp, "runtime/bin/node");
  launcher = join(old, "launch-daemon.py");
  home = join(tmp, "served-home");
  db = join(home, "state.db");
  globalRoot = join(tmp, "global");
  plist = join(tmp, "LaunchAgents/ai.osstack.daemon.plist");
  oldPlist = `<plist><dict><key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string>
<string>-ims</string><string>/usr/bin/python3</string><string>${launcher}</string><string>serve</string></array>
<key>EnvironmentVariables</key><dict><key>OSSTACK_HOME</key><string>${home}</string></dict></dict></plist>\n`;
  vi.stubEnv("OSSTACK_LAUNCH_AGENTS_DIR", dirname(plist));
  vi.stubEnv("OSSTACK_HOME", join(tmp, "shell-home"));
  vi.stubEnv("OSSTACK_SOCKET", join(home, "daemon.sock"));
  put(plist, oldPlist, 0o640);
  put(node, "", 0o700);
  put(db, "original DB");
  put(join(pkg(old), "dist/bin.js"), "old binary");
  put(join(pkg(old), "package.json"), JSON.stringify({ version: current }));
  put(launcher, `node='${node}'\nbin='${pkg(old)}/dist/bin.js'\n`, 0o700);
  next = "";
  fail = "";
  events = [];
  running = current;
  mocks.fetchRegistryVersion.mockResolvedValue(target);
  mocks.spawn.mockImplementation((cmd: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
    queueMicrotask(() => {
      let op: string, out = "";
      if (cmd === "npm" && args.includes("--prefix")) {
        op = "install";
        next = args[args.indexOf("--prefix") + 1]!;
        expect(args).toEqual(["install", "--global", "--prefix", next, `@osstack/cli@${target}`, allowScripts, "--no-audit", "--no-fund"]);
        expect(options.env?.PATH?.split(":")[0]).toBe(dirname(node));
        put(join(pkg(next), "dist/bin.js"), "new binary");
      } else if (cmd === node || cmd === process.execPath) {
        if (args.includes("--version")) {
          op = "verify-version";
          expect(args[0]).toBe(join(pkg(next), "dist/bin.js"));
          out = fail === "mismatch" ? current : target;
        } else {
          const script = args[2]!;
          expect(args.slice(0, 2)).toEqual(["--input-type=module", "-e"]);
          expect(args[3]).toBe(join(cmd === node ? pkg(next) : join(globalRoot, "@osstack/cli"), "package.json"));
          if (script.includes("CURRENT_SCHEMA_VERSION")) {
            op = "schema";
            out = fail === "bad schema" ? "1.2" : "987";
          } else {
            op = "native";
            expect(script).toContain("better-sqlite3");
            expect(script).toContain(":memory:");
          }
        }
      } else if (cmd === "launchctl") {
        op = args[0]!;
        const deployed = read(plist) === oldPlist ? current : target;
        events.push(`${op}:${deployed}`);
        if (op === "bootstrap") {
          running = deployed;
          if (fail === "health" && deployed === target) {
            running = "unhealthy";
            put(db, "migrated DB");
            put(db + "-wal", "migrated WAL");
          }
        }
      } else if (cmd === "npm" && args[0] === "root") {
        op = "global root";
        out = globalRoot;
      } else {
        expect(cmd).toBe("npm");
        expect(args).toEqual(["install", "-g", `@osstack/cli@${target}`, allowScripts]);
        expect(options.env).toBeUndefined();
        op = "global install";
      }
      events.push(op);
      child.stdout.emit("data", out);
      child.emit("close", fail === op ? 1 : 0);
    });
    return child;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  rmSync(tmp, { recursive: true, force: true });
});

it("prepares, switches, and verifies the pinned deployment", async () => {
  const original = snapshot(old);
  const collision = join(releases, "npm-cli-" + target + "-" + new Date().toISOString().slice(0, 10).replaceAll("-", ""));
  put(join(collision, "keep"), "existing");
  expect(await handleUpgradeCommand([], rpc)).toBe(0);
  expect(next).toBe(collision + "-2");
  expect(read(join(collision, "keep"))).toBe("existing");
  expect(snapshot(old)).toEqual(original);
  const newLauncher = join(next, "launch-daemon.py");
  expect(read(newLauncher)).toBe(read(launcher).replace(old, next));
  expect(lstatSync(newLauncher).mode).toBe(lstatSync(launcher).mode);
  expect(read(plist)).toBe(oldPlist.replace(launcher, newLauncher));
  expect(lstatSync(plist).mode & 0o777).toBe(0o640);
  const backup = join(home, "backups/plist", basename(plist) + ".pre-" + basename(next));
  expect(read(backup)).toBe(oldPlist);
  expect(lstatSync(backup).mode & 0o777).toBe(0o600);
  const files = readdirSync(join(home, "backups"));
  expect(read(join(home, "backups", files.find(f => f.endsWith(".db"))!))).toBe("original DB");
  expect(JSON.parse(read(join(pkg(next), "dist/control-plane.json")))).toMatchObject({
    allowed_osstack_homes: [home], schema: { min: 987, max: 987 },
  });
  expect(events).toEqual(["install", "verify-version", "native", "schema", "daemon.drain",
    "bootout:" + current, "bootout", "bootstrap:" + target, "bootstrap", "version", "global root"]);
});

it.each(["install", "mismatch", "native", "bad schema"])("aborts preparation on %s", async reason => {
  fail = reason;
  const before = snapshot(tmp);
  expect(await handleUpgradeCommand([], rpc)).toBe(1);
  expect(snapshot(tmp)).toEqual(before);
  expect(rpc).not.toHaveBeenCalled();
  expect(mocks.spawn.mock.calls.some(([cmd]) => cmd === "launchctl")).toBe(false);
});

it.each([true, false])("rolls back after failed health (original DB present: %s)", async hadDb => {
  if (!hadDb) rmSync(db);
  else put(db + "-wal", "old WAL");
  fail = "health";
  vi.useFakeTimers();
  const result = handleUpgradeCommand([], rpc);
  await vi.runAllTimersAsync();
  expect(await result).toBe(1);
  expect(read(plist)).toBe(oldPlist);
  expect(existsSync(db)).toBe(hadDb);
  expect(existsSync(db + "-wal")).toBe(hadDb);
  if (hadDb) {
    expect(read(db)).toBe("original DB");
    expect(read(db + "-wal")).toBe("old WAL");
  }
  expect(running).toBe(current);
  expect(existsSync(next)).toBe(true);
  expect(events.filter(op => op === "bootstrap")).toHaveLength(2);
  expect(events.at(-1)).toBe("version");
});

it.each(["extra plist reference", "multiple launchers", "two nodes", "no node", "no bin", "extra launcher reference",
  "writable", "symlink", "missing launcher", "directory", "oversized", "missing node", "non-executable",
  "missing manifest", "invalid version", "wrong owner"])("refuses %s without writes", async reason => {
  switch (reason) {
    case "extra plist reference": put(plist, oldPlist + old + "/other"); break;
    case "multiple launchers": put(plist, oldPlist + `<string>${launcher}</string>`); break;
    case "two nodes": put(launcher, read(launcher) + "'/another/bin/node'"); break;
    case "no node": put(launcher, read(launcher).replace(node, "node")); break;
    case "no bin": put(launcher, `node='${node}'`); break;
    case "extra launcher reference": put(launcher, read(launcher) + old + "/other"); break;
    case "writable": chmodSync(launcher, 0o702); break;
    case "symlink": rmSync(launcher); symlinkSync(node, launcher); break;
    case "missing launcher": rmSync(launcher); break;
    case "directory": rmSync(launcher); mkdirSync(launcher); break;
    case "oversized": put(launcher, read(launcher).padEnd(65537)); break;
    case "missing node": rmSync(node); break;
    case "non-executable": chmodSync(node, 0o600); break;
    case "missing manifest": rmSync(join(pkg(old), "package.json")); break;
    case "invalid version": put(join(pkg(old), "package.json"), '{"version":"01.2.3"}'); break;
    case "wrong owner": vi.spyOn(process as { getuid(): number }, "getuid").mockReturnValue(-1); break;
  }
  expect(typeof detectPinnedRelease(read(plist), plist)).toBe("string");
  const before = snapshot(tmp);
  expect(await handleUpgradeCommand([], rpc)).toBe(1);
  expect(snapshot(tmp)).toEqual(before);
  expect(mocks.fetchRegistryVersion).not.toHaveBeenCalled();
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it.each(["dry-run", "up to date"])("leaves deployment intact for %s", async reason => {
  const before = snapshot(tmp);
  if (reason === "up to date") mocks.fetchRegistryVersion.mockResolvedValue(current);
  expect(await handleUpgradeCommand(reason === "dry-run" ? ["--dry-run"] : [], rpc)).toBe(0);
  expect(snapshot(tmp)).toEqual(before);
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it.each(["ok", "global install"])("aligns the global package best effort (%s)", async outcome => {
  const globalPkg = join(globalRoot, "@osstack/cli");
  put(join(globalPkg, "package.json"), JSON.stringify({ version: current }));
  put(join(globalPkg, "dist/bin.js"), "");
  const log = vi.spyOn(console, "log");
  fail = outcome;
  expect(await handleUpgradeCommand([], rpc)).toBe(0);
  expect(running).toBe(target);
  expect(events).toContain("global install");
  if (outcome === "ok") expect(JSON.parse(read(join(globalPkg, "dist/control-plane.json"))).schema.max).toBe(987);
  else expect(log).toHaveBeenCalledWith(expect.stringMatching(/WARN.*npm install -g/));
});


it("attempts bootstrap after a refused drain without killing a loaded job", async () => {
  rpc.mockResolvedValueOnce({ ok: false, result: { version: current } });
  fail = "bootstrap";
  expect(await handleUpgradeCommand([], rpc)).toBe(1);
  expect(read(plist)).toBe(oldPlist);
  expect(events.filter(op => op === "bootstrap")).toHaveLength(1);
  expect(events).not.toContain("kickstart");
  expect(events).not.toContain("bootout");
  expect(existsSync(join(home, "backups"))).toBe(false);
});

it("preserves the active plist and DB when rollback cannot quiesce", async () => {
  fail = "health";
  rpc.mockImplementation(async method => {
    events.push(method);
    return { ok: method !== "daemon.drain" || running !== "unhealthy", result: { version: running } };
  });
  vi.useFakeTimers();
  const result = handleUpgradeCommand([], rpc);
  await vi.runAllTimersAsync();
  expect(await result).toBe(1);
  expect(read(plist)).toContain(join(next, "launch-daemon.py"));
  expect(read(db)).toBe("migrated DB");
  expect(events.filter(op => op === "bootstrap")).toHaveLength(1);
});
