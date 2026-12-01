import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createScratchDirSync } from "@osstack/core";
import { afterEach, beforeEach, expect, it } from "vitest";

const cli = fileURLToPath(new URL("../", import.meta.url));
const installHint = "Run `osstack serve --install` once to set up the daemon for ~/.osstack (or `osstack serve --install --no-load` to only write the files).";
const upgradeHint = "The role file was removed by a package upgrade. Run `osstack serve --install` again (or use `osstack upgrade` next time).";
let root: string;
let home: string;
let dist: string;
let shim: string;

beforeEach(() => {
  root = createScratchDirSync("tests", "npm-first-run");
  home = join(root, "user");
  mkdirSync(home);
  const pkg = join(root, "prefix/lib/node_modules/@osstack/cli");
  dist = join(pkg, "dist");
  cpSync(join(cli, "dist"), dist, {
    recursive: true,
    filter: path => !path.endsWith(".map") && !path.endsWith("/control-plane.json"),
  });
  cpSync(join(cli, "package.json"), join(pkg, "package.json"));
  symlinkSync(join(cli, "node_modules"), join(pkg, "node_modules"), "dir");
  shim = join(root, "prefix/bin/osstack");
  mkdirSync(dirname(shim), { recursive: true });
  symlinkSync(join(dist, "bin.js"), shim);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(...args: string[]) {
  return spawnSync(process.execPath, [shim, ...args], {
    env: { HOME: home, PATH: process.env.PATH, OSSTACK_UPDATE_CHECK: "0" },
    cwd: root,
    encoding: "utf8",
    timeout: 5000,
  });
}

it("refuses serve and direct DB access with setup instructions before creating the default DB", () => {
  const serve = run("serve");
  expect(serve.status).toBe(78);
  expect(serve.stderr.trim().split("\n").at(-1)).toBe(installHint);
  const db = run("stack", "list");
  expect(db.status).toBe(1);
  expect(db.stderr).toContain("refusing to open the control-plane DB");
  expect(db.stderr.trim().split("\n").at(-1)).toBe(installHint);
  expect(existsSync(join(home, ".osstack/state.db"))).toBe(false);
});

it("provisions beside the real binary and explains recovery after package replacement", () => {
  const install = run("serve", "--install", "--no-load", "--json");
  expect(install.status, install.stderr).toBe(0);
  const osstackHome = join(home, ".osstack");
  expect(JSON.parse(install.stdout)).toMatchObject({ installed: true, load_skipped: true, home: osstackHome });
  const roleFile = join(dist, "control-plane.json");
  expect(JSON.parse(readFileSync(roleFile, "utf8")).role).toBe("stable-serving");
  // Stop at option validation immediately after the real serve guard succeeds.
  const serve = run("serve", "--write-concurrency", "invalid");
  expect(serve.stdout).toContain("role=stable-serving home=default-stable");
  expect(serve.status).toBe(1);

  rmSync(roleFile);
  const refused = run("serve");
  expect(refused.status).toBe(78);
  expect(refused.stderr.trim().split("\n").at(-1)).toBe(upgradeHint);
});
