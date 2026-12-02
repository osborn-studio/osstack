import { randomUUID } from "node:crypto";
import { assertGraphUpgradeSafe } from "./graph-upgrade-guard.js";
import { atomicWrite, chooseReleaseDir, compareReleaseVersions, detectPinnedRelease, validVersion, type PinnedRelease } from "./upgrade-pinned.js";
import { spawn } from "node:child_process";
import { loadRoleFile, provisionStableServing } from "./control-plane-guard.js";
import { CURRENT_SCHEMA_VERSION } from "@osstack/core";
import { homedir } from "node:os";
import {
  copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { backupsDir, daemonPlistPath, logsDir, osstackHome, resolveSocketPath } from "./paths.js";
import { compareSemver, VERSION } from "./version.js";
import { fetchRegistryVersion } from "./update-check.js";

export const UPGRADE_HELP = `Usage: osstack upgrade [--channel <tag>] [--dry-run] [--auto]
Upgrade the npm-global CLI and restart its daemon.
For release-pinned launchd, prepare and verify a new release before switching the plist.
--channel selects the npm tag (default: latest). --dry-run prints the plan.
--auto exits successfully if the registry is unavailable. -h, --help prints this help.`;
const ALLOW_SCRIPTS = "--allow-scripts=better-sqlite3,protobufjs";
const PKG = "@osstack/cli";
const LAUNCHD_LABEL = "ai.osstack.daemon";
const BACKUPS_TO_KEEP = 5;

/**
 * Resolve the OSSTACK_HOME the DEPLOYED daemon actually serves.
 *
 * The caller's shell environment is the LAST resort: `osstack upgrade` run
 * from a terminal without the daemon's env used to re-provision the guard
 * for the wrong home, so the freshly installed daemon refused to serve and
 * every health check failed — and the rollback re-provisioned wrongly too
 * (incident 2026-08-12, 0.16.1 → 0.17.0). Priority: the launchd plist env
 * (how the daemon is actually started) → the role file provisioned next to
 * the current global binary (self-perpetuating; captured BEFORE npm wipes
 * it) → caller env / default.
 */
export function resolveDeployedHome(
  plistText: string | null,
  npmRoot: string | null,
): { home: string; source: "launchd plist" | "existing role file" | "environment" } {
  const fromPlist = plistText?.match(/<key>OSSTACK_HOME<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
  if (fromPlist !== undefined && fromPlist !== "") {
    return { home: fromPlist, source: "launchd plist" };
  }
  if (npmRoot !== null && npmRoot !== "") {
    try {
      const role = loadRoleFile(join(npmRoot, "@osstack", "cli", "dist"));
      const first = role?.allowed_osstack_homes[0];
      if (first !== undefined) return { home: first, source: "existing role file" };
    } catch { /* invalid role file — treat as absent */ }
  }
  return { home: process.env["OSSTACK_HOME"] ?? "~/.osstack", source: "environment" };
}

/**
 * Align this process with the deployed daemon's home BEFORE any path is
 * derived from it (backup, socket polling, log paths, and all four
 * provisionStableServing calls read OSSTACK_HOME/OSSTACK_SOCKET from env).
 *
 * Values are ~-expanded to absolute paths before assignment: role files may
 * legitimately carry "~/..." entries, but osstackHome()/resolveSocketPath()
 * do no expansion of their own — a literal "~" in env would silently derive
 * relative paths (and mkdir a literal ./~ directory).
 *
 * A served-home change must go through `serve --install`, which re-renders
 * the plist: when both exist, a (stale) plist intentionally wins over the
 * role file, because the incident this guards against is exactly a
 * wrongly-provisioned role file.
 */
export function alignEnvWithDeployment(plistText: string | null, npmRoot: string | null): void {
  const deployed = resolveDeployedHome(plistText, npmRoot);
  if (deployed.source === "environment") return;
  const expand = (p: string): string => resolve(p.replace(/^~(?=$|\/)/, homedir()));
  const envHome = process.env["OSSTACK_HOME"];
  if (envHome !== undefined && expand(envHome) !== expand(deployed.home)) {
    log(`note: OSSTACK_HOME in this shell (${envHome}) differs from the deployed daemon's home (${deployed.home}, from ${deployed.source}) — using the deployed home.`);
  }
  process.env["OSSTACK_HOME"] = expand(deployed.home);
  const sock = plistText?.match(/<key>OSSTACK_SOCKET<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
  if (sock !== undefined && sock !== "" && process.env["OSSTACK_SOCKET"] === undefined) {
    process.env["OSSTACK_SOCKET"] = expand(sock);
  }
}

export interface UpgradeOptions {
  channel: string;        // npm dist-tag: latest | canary
  dryRun: boolean;
  auto: boolean;
  /** Internal: RPC helper injected by bin.ts (avoids a circular import). */
  rpc: (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;
}

interface RpcResp { ok?: boolean; result?: unknown }

function log(msg: string): void {
  console.log(`osstack upgrade: ${msg}`);
}

function run(cmd: string, args: string[], timeoutMs = 300_000, env?: NodeJS.ProcessEnv): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env });
    let out = "";
    let stderr = "";
    let timedOut = false;
    const t = setTimeout(() => {
      timedOut = true;
      p.kill("SIGKILL");
    }, timeoutMs);
    p.stdout.on("data", (c) => { out += String(c); });
    p.stderr.on("data", (c) => { stderr += String(c); });
    p.on("error", (err) => { clearTimeout(t); resolve({ ok: false, output: err.message }); });
    p.on("close", (code) => {
      clearTimeout(t);
      const ok = !timedOut && code === 0;
      resolve({ ok, output: ok ? out : out + stderr + (timedOut ? "\n(timeout)" : "") });
    });
  });
}

async function daemonVersion(rpc: UpgradeOptions["rpc"]): Promise<string | null> {
  try {
    const resp = (await rpc("version", undefined, 3_000)) as RpcResp;
    const r = resp.result as { version?: string } | undefined;
    return resp.ok === true && typeof r?.version === "string" ? r.version : null;
  } catch {
    return null;
  }
}

async function launchdManaged(): Promise<boolean> {
  const r = await run("launchctl", ["list", LAUNCHD_LABEL], 5_000);
  return r.ok;
}

/** Copy state.db (+ -wal/-shm sidecars) into backups/, prune old snapshots. */
export function backupStateDb(fromVersion: string): string | null {
  const db = join(osstackHome(), "state.db");
  if (!existsSync(db)) return null;
  const dir = backupsDir();
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  let base = `state-v${fromVersion}-${stamp}`;
  if (existsSync(join(dir, base + ".db"))) base += "-" + randomUUID();
  copyFileSync(db, join(dir, `${base}.db`));
  for (const ext of ["-wal", "-shm"]) {
    if (existsSync(`${db}${ext}`)) copyFileSync(`${db}${ext}`, join(dir, `${base}.db${ext}`));
  }
  // Prune: keep the newest N snapshot groups (lexicographic == chronological).
  const groups = Array.from(new Set(
    readdirSync(dir).filter((f) => f.startsWith("state-v")).map((f) => f.replace(/\.db(-wal|-shm)?$/, "")),
  )).sort();
  for (const g of groups.filter(group => group !== base).slice(0, Math.max(0, groups.length - BACKUPS_TO_KEEP))) {
    for (const ext of [".db", ".db-wal", ".db-shm"]) {
      try { rmSync(join(dir, `${g}${ext}`), { force: true }); } catch { /* best effort */ }
    }
  }
  return join(dir, `${base}.db`);
}

async function stopDaemon(rpc: UpgradeOptions["rpc"], viaLaunchd = false): Promise<boolean> {
  log("draining daemon (waiting for active runs, max 60s)…");
  try {
    const response = await rpc("daemon.drain", { timeout_ms: 60_000 }, 70_000) as { ok?: boolean; result?: { drained?: boolean } };
    if (response.ok === false || response.result?.drained === false) { log("ABORT: daemon still has active runs or graph recovery holds"); return false; }
  } catch { /* daemon may be gone; durable graph inventory is checked below */ }
  try { await assertGraphUpgradeSafe(join(osstackHome(), "state.db")); }
  catch (error) { log(`ABORT: ${String(error)}`); return false; }
  if (viaLaunchd) {
    // KeepAlive quiescence (Phase 2.1-D/F2): a plain shutdown would be
    // RESPAWNED by launchd mid-swap — boot the job OUT for the upgrade window.
    // FAIL-CLOSED (review F3): a failed bootout or a still-present socket means
    // the daemon may still be running — the caller must ABORT, not swap.
    const uid = process.getuid?.() ?? 501;
    const out = await run("launchctl", ["bootout", `gui/${uid}/${LAUNCHD_LABEL}`], 15_000);
    if (!out.ok && !/no such process|not find/i.test(out.output)) {
      log(`launchctl bootout FAILED: ${out.output.slice(0, 120)}`);
      return false;
    }
  } else {
    try { await rpc("daemon.shutdown", undefined, 5_000); } catch { /* expected if it exits fast */ }
  }
  // Wait for the socket to disappear.
  const sock = resolveSocketPath();
  const deadline = Date.now() + 10_000;
  while (existsSync(sock) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
  }
  if (existsSync(sock)) { log("daemon socket still present after stop window"); return false; }
  return true;
}

async function startDaemonAgain(viaLaunchd: boolean, kickstartIfLoaded = true): Promise<void> {
  if (viaLaunchd) {
    // Counterpart of the bootout-based stop: re-bootstrap the plist (kickstart
    // as fallback when the job is still loaded).
    log("restarting via launchd bootstrap…");
    const uid = process.getuid?.() ?? 501;
    const plist = daemonPlistPath();
    const boot = await run("launchctl", ["bootstrap", `gui/${uid}`, plist], 15_000);
    if (!boot.ok && kickstartIfLoaded) await run("launchctl", ["kickstart", "-k", `gui/${uid}/${LAUNCHD_LABEL}`], 15_000);
    return;
  }
  log("starting daemon (detached `osstack serve`)…");
  mkdirSync(logsDir(), { recursive: true });
  const out = openSync(join(logsDir(), "daemon.log"), "a");
  const err = openSync(join(logsDir(), "daemon.error.log"), "a");
  const p = spawn("osstack", ["serve"], { detached: true, stdio: ["ignore", out, err] });
  p.unref();
}

async function waitForDaemon(rpc: UpgradeOptions["rpc"], expectVersion: string | null, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await daemonVersion(rpc);
    if (v !== null && (expectVersion === null || v === expectVersion)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

export async function handleUpgradeCommand(args: string[], rpcFn: UpgradeOptions["rpc"]): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(UPGRADE_HELP);
    return 0;
  }
  const seen = new Set<string>();
  let channel = "latest";
  const invalid = (reason: string) => {
    console.error(`osstack upgrade: ${reason}\n${UPGRADE_HELP}`);
    return 2;
  };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    if (seen.has(flag)) return invalid(`repeated flag ${flag}`);
    seen.add(flag);
    if (flag === "--channel") {
      const tag = args[++i];
      if (!tag || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(tag)) return invalid("--channel requires a valid tag");
      channel = tag;
    } else if (flag !== "--dry-run" && flag !== "--auto") return invalid(`unknown argument ${flag}`);
  }
  const opts = { channel, dryRun: seen.has("--dry-run"), auto: seen.has("--auto"), rpc: rpcFn };
  let plistText: string | null = null;
  const plistPath = daemonPlistPath();
  try { plistText = readFileSync(plistPath, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      log(`cannot read plist: ${String(error)}. Nothing was changed.`);
      return 1;
    }
  }
  const pinned = detectPinnedRelease(plistText ?? "", plistPath);
  if (typeof pinned === "string") {
    log(`${pinned}. Nothing was changed.`);
    return 1;
  }
  let npmRoot: string | null = null;
  if (!pinned) {
    const root = await run("npm", ["root", "-g"]);
    npmRoot = root.ok ? root.output.trim() : null;
  }
  if (!pinned && plistText !== null && plistText.includes("bin.js") && (npmRoot === null || npmRoot === "" || !plistText.includes(npmRoot))) {
    log("this deployment serves a CHECKOUT dist (not the npm-global package); `osstack upgrade` does not apply — use the checkout deploy flow in PHASE2-RUNBOOK.md");
    return 1;
  }
  // Incident 2026-08-12: provisioning/backup/health-checks must follow the
  // DEPLOYED home, not whatever this shell happens to export.
  alignEnvWithDeployment(plistText, pinned ? join(pinned.releaseDir, "lib/node_modules") : npmRoot);
  const current = pinned?.currentVersion ?? VERSION;
  log(`current version: ${current} (channel: ${opts.channel})`);
  const target = await fetchRegistryVersion(PKG, opts.channel);
  if (target === null) {
    log(`could not resolve ${PKG}@${opts.channel} from the npm registry (offline, or package not published yet).`);
    return opts.auto ? 0 : 1;
  }
  if (!validVersion(target)) { log("invalid registry version"); return 1; }
  if ((pinned ? compareReleaseVersions(target, current) : compareSemver(target, current)) <= 0) {
    log(`already up to date (registry has ${target}).`);
    return 0;
  }
  log(`update available: ${current} → ${target}`);
  if (pinned && plistText !== null) return upgradePinned(pinned, plistText, target, opts);
  if (opts.dryRun) {
    log("dry run — stopping here. Plan: drain daemon → backup state.db → npm i -g → restart → health check (rollback on failure).");
    return 0;
  }

  const wasRunning = (await daemonVersion(opts.rpc)) !== null;
  const viaLaunchd = await launchdManaged();
  if (wasRunning || viaLaunchd) {
    const stopped = await stopDaemon(opts.rpc, viaLaunchd);
    if (!stopped) { log("ABORT: could not quiesce the daemon — nothing was swapped."); return 1; }
  }

  try { await assertGraphUpgradeSafe(join(osstackHome(), "state.db")); }
  catch (error) { log(`ABORT: ${String(error)}`); return 1; }
  const backup = backupStateDb(VERSION);
  log(backup ? `state.db backed up → ${backup}` : "no state.db yet; skipping backup");

  log(`installing ${PKG}@${target}…`);
  const node = plistText?.match(/<key>ProgramArguments<\/key>\s*<array>\s*<string>(\/(?:[^<]*\/)?node)<\/string>/)?.[1] ?? process.execPath;
  let install = await run("npm", ["install", "-g", ALLOW_SCRIPTS, `${PKG}@${target}`]);
  if (install.ok) {
    try {
      npmRoot = await globalPackageRoot();
      await verifyNative(node, join(npmRoot, PKG, "package.json"));
    } catch (error) { install = { ok: false, output: String(error) }; }
  }
  if (!install.ok) {
    log(`install or native verification failed:\n${install.output}`);
    // npm may have left a PARTIAL swap (review F5): restore the known-good
    // version explicitly, re-verify provisioning, then restart and check.
    const restore = await run("npm", ["install", "-g", ALLOW_SCRIPTS, `${PKG}@${VERSION}`]);
    if (!restore.ok) {
      log(`restore install of ${VERSION} ALSO failed — daemon left STOPPED. Manual recovery: npm i -g ${PKG}@${VERSION} ${ALLOW_SCRIPTS}; backups in ${backupsDir()}`);
      return 1;
    }
    try {
      const rr = await run("npm", ["root", "-g"]);
      if (!rr.ok) throw new Error(`npm root -g failed: ${rr.output.slice(0, 120)}`);
      provisionStableServing(`${rr.output.trim()}/@osstack/cli/dist/bin.js`, process.env["OSSTACK_HOME"] ?? "~/.osstack", CURRENT_SCHEMA_VERSION, { requireBinary: true });
    } catch (err) {
      log(`re-provisioning after restore FAILED: ${err instanceof Error ? err.message : String(err)} — daemon left STOPPED (manual: osstack serve --install)`);
      return 1;
    }
    if (wasRunning || viaLaunchd) {
      await startDaemonAgain(viaLaunchd);
      const ok = await waitForDaemon(opts.rpc, VERSION);
      log(ok ? `previous daemon ${VERSION} healthy again.` : `previous daemon did NOT come back healthy — check ${join(logsDir(), "daemon.error.log")}`);
    }
    return 1;
  }

  // Re-provision the control-plane role next to the NEWLY installed binary
  // BEFORE restarting (round-4 F1; round-5: guard code is STATICALLY imported
  // so npm's replacement of this package's chunks cannot break the call, and
  // an npm-root failure or provisioning failure restores the previous daemon
  // instead of leaving it stopped).
  try {
    const pkg = join(npmRoot!, PKG);
    const schema = await targetSchema(node, join(pkg, "package.json"));
    provisionStableServing(join(pkg, "dist/bin.js"), osstackHome(), schema, { requireBinary: true });
  } catch (err) {
    log(`control-plane provisioning after upgrade FAILED: ${err instanceof Error ? err.message : String(err)}`);
    // npm has ALREADY replaced the global package — restarting now would launch
    // the new, unprovisioned binary (round-6). Roll back to the previous
    // version, re-provision it, then restart that.
    log(`ROLLING BACK to ${PKG}@${VERSION} before restart…`);
    const rb = await run("npm", ["install", "-g", ALLOW_SCRIPTS, `${PKG}@${VERSION}`]);
    if (!rb.ok) {
      log(`rollback install ALSO failed:\n${rb.output}`);
      log(`manual recovery: npm i -g ${PKG}@${VERSION} ${ALLOW_SCRIPTS}; backups in ${backupsDir()}`);
      return 1;
    }
    try {
      const rootResp = await run("npm", ["root", "-g"]);
      if (!rootResp.ok) throw new Error(`npm root -g failed: ${rootResp.output.slice(0, 120)}`);
      provisionStableServing(`${rootResp.output.trim()}/@osstack/cli/dist/bin.js`,
        process.env["OSSTACK_HOME"] ?? "~/.osstack", CURRENT_SCHEMA_VERSION, { requireBinary: true });
    } catch (provErr) {
      // Never restart into a binary the guard will refuse (round-7): stop here
      // with explicit manual recovery instead of a doomed kickstart.
      log(`re-provisioning the rolled-back binary FAILED: ${provErr instanceof Error ? provErr.message : String(provErr)}`);
      log(`daemon left STOPPED. Manual recovery: osstack serve --install (provisions + verifies), or fix the role file next to the global dist/bin.js; backups in ${backupsDir()}`);
      return 1;
    }
    if (wasRunning || viaLaunchd) await startDaemonAgain(viaLaunchd);
    return 1;
  }

  if (wasRunning || viaLaunchd) {
    await startDaemonAgain(viaLaunchd);
    const healthy = await waitForDaemon(opts.rpc, target);
    if (!healthy) {
      log(`daemon failed health check on ${target} — ROLLING BACK to ${VERSION}…`);
      // Quiesce before mutating package/DB (review F4): the unhealthy daemon
      // may still be flapping under KeepAlive. If it will NOT quiesce, do not
      // mutate anything under it — stop with manual recovery (round-3 #1).
      const quiesced = await stopDaemon(opts.rpc, viaLaunchd);
      if (!quiesced) {
        log("could not quiesce the unhealthy daemon — NOT touching package or DB while it may be live.");
        log(`Manual recovery — do NOT mutate anything until the daemon is VERIFIED stopped: ${viaLaunchd
          ? `launchctl bootout gui/$UID/${LAUNCHD_LABEL} (repeat until 'no such process')`
          : "stop the daemon process (kill the pid in daemon.pid)"}, confirm the daemon socket is gone AND lsof shows no state.db holders; ONLY THEN: npm i -g ${PKG}@${VERSION} ${ALLOW_SCRIPTS}; ${backup ? `restore the snapshot ${backup}` : "delete the newly created state.db(+wal/shm)"}; osstack serve --install.`);
        return 1;
      }
      const rollback = await run("npm", ["install", "-g", ALLOW_SCRIPTS, `${PKG}@${VERSION}`]);
      if (!rollback.ok) {
        log(`rollback install ALSO failed:\n${rollback.output}`);
        log(`manual recovery: npm i -g ${PKG}@${VERSION} ${ALLOW_SCRIPTS}; backups in ${backupsDir()}`);
        return 1;
      }
      // The NEW version may have MIGRATED the DB on its failed boot — the old
      // code would refuse it. Restore the pre-upgrade snapshot (F3).
      try { restoreStateDb(backup); } catch (error) {
        log(`DB restore failed: ${String(error)}. Daemon left stopped. Manual recovery from ${backupsDir()}`);
        return 1;
      }
      // The reinstalled package's tarball never contains the role file — the
      // restored binary must be re-provisioned or the guard refuses the boot
      // we are rolling back TO (round-5 F4; round-8: failure STOPS, never a
      // kickstart into a guard-refused binary).
      try {
        const rootResp = await run("npm", ["root", "-g"]);
        if (!rootResp.ok) throw new Error(`npm root -g failed: ${rootResp.output.slice(0, 120)}`);
        provisionStableServing(`${rootResp.output.trim()}/@osstack/cli/dist/bin.js`,
          process.env["OSSTACK_HOME"] ?? "~/.osstack", CURRENT_SCHEMA_VERSION, { requireBinary: true });
      } catch (err) {
        log(`re-provisioning the rolled-back binary FAILED: ${err instanceof Error ? err.message : String(err)}`);
        log(`daemon left STOPPED. Manual recovery: osstack serve --install (provisions + verifies); backups in ${backupsDir()}`);
        return 1;
      }
      await startDaemonAgain(viaLaunchd);
      const recovered = await waitForDaemon(opts.rpc, VERSION);
      log(recovered
        ? `rolled back to ${VERSION}; daemon healthy again. Investigate before retrying.`
        : `rolled back to ${VERSION} but daemon still not healthy — check ${join(logsDir(), "daemon.error.log")}`);
      return 1;
    }
    log(`daemon healthy on ${target}.`);
  } else {
    log("daemon was not running; skipped restart.");
  }

  log(`upgrade complete: ${VERSION} → ${target}`);
  return 0;
}

function restoreStateDb(backup: string | null): void {
  const db = join(osstackHome(), "state.db");
  for (const suffix of ["", "-wal", "-shm"]) {
    if (backup && existsSync(backup + suffix)) copyFileSync(backup + suffix, db + suffix);
    else if (backup && !suffix) throw new Error(`missing snapshot ${backup}`);
    else rmSync(db + suffix, { force: true });
  }
}

async function globalPackageRoot(): Promise<string> {
  const root = await run("npm", ["root", "-g"]);
  if (!root.ok || !root.output.trim().startsWith("/")) throw new Error("npm root -g failed");
  return root.output.trim();
}

async function verifyNative(node: string, manifest: string): Promise<void> {
  const script = 'import { createRequire } from "node:module"; const Database = createRequire(process.argv[1])("better-sqlite3"); new Database(":memory:").close();';
  const result = await run(node, ["--input-type=module", "-e", script, manifest]);
  if (!result.ok) throw new Error(`native SQLite check failed: ${result.output}`);
}

async function targetSchema(node: string, manifest: string): Promise<number> {
  const script = 'import { createRequire } from "node:module"; import { pathToFileURL } from "node:url"; const core = createRequire(process.argv[1]).resolve("@osstack/core"); console.log((await import(pathToFileURL(core))).CURRENT_SCHEMA_VERSION);';
  const result = await run(node, ["--input-type=module", "-e", script, manifest]);
  const schema = Number(result.output.trim());
  if (!result.ok || !/^[1-9]\d*$/.test(result.output.trim()) || !Number.isSafeInteger(schema)) {
    throw new Error(`invalid target schema: ${result.output}`);
  }
  return schema;
}

async function alignGlobal(target: string, schema: number, releaseRole: string): Promise<void> {
  const args = ["install", "-g", `${PKG}@${target}`, ALLOW_SCRIPTS];
  let manual = `npm ${args.join(" ")}`;
  try {
    const pkg = join(await globalPackageRoot(), PKG);
    if (!existsSync(pkg)) return;
    if (JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version !== target) {
      const install = await run("npm", args);
      if (!install.ok) throw new Error(install.output);
      await verifyNative(process.execPath, join(pkg, "package.json"));
    }
    const quote = (path: string) => "'" + path.replaceAll("'", "'\\''") + "'";
    manual = `install -m 600 ${quote(releaseRole)} ${quote(join(pkg, "dist/control-plane.json"))}`;
    provisionStableServing(join(pkg, "dist/bin.js"), osstackHome(), schema, { requireBinary: true });
  } catch (error) { log(`WARN: global CLI alignment failed: ${String(error)}. Manual command: ${manual}`); }
}

async function upgradePinned(pinned: PinnedRelease, plist: string, target: string, opts: UpgradeOptions): Promise<number> {
  let dir: string;
  try { dir = chooseReleaseDir(pinned.releasesRoot, target, opts.dryRun); }
  catch (error) { log(`cannot select release directory: ${String(error)}`); return 1; }
  const launcher = join(dir, "launch-daemon.py");
  const pkg = join(dir, "lib/node_modules", PKG);
  const bin = join(pkg, "dist/bin.js");
  const manifest = join(pkg, "package.json");
  if (opts.dryRun) {
    log(`dry run: install and verify ${dir} using ${pinned.nodePath}. Provision ${bin} and write ${launcher}. Drain, snapshot state.db, back up and switch ${pinned.plistPath}, bootstrap and check health. Restore plist and DB if unhealthy.`);
    return 0;
  }
  let schema: number;
  let role: string;
  try {
    const env = { ...process.env, PATH: dirname(pinned.nodePath) + ":" + (process.env.PATH ?? "") };
    const install = await run("npm", ["install", "--global", "--prefix", dir, `${PKG}@${target}`, ALLOW_SCRIPTS, "--no-audit", "--no-fund"], 600_000, env);
    if (!install.ok) throw new Error(`npm install failed: ${install.output}`);
    const version = await run(pinned.nodePath, [bin, "--version"]);
    if (!version.ok || !version.output.trim().split(/\s+/).includes(target)) throw new Error("installed CLI version mismatch");
    await verifyNative(pinned.nodePath, manifest);
    schema = await targetSchema(pinned.nodePath, manifest);
    role = provisionStableServing(bin, osstackHome(), schema, { requireBinary: true });
    atomicWrite(launcher, pinned.launcherText.replaceAll(pinned.releaseDir + "/", () => dir + "/"), pinned.launcherMode);
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    log(`${String(error)}. nothing was changed; the daemon was not stopped`);
    return 1;
  }

  if (!await stopDaemon(opts.rpc, true)) {
    log("Could not quiesce the daemon. If bootout succeeded, it may need launchctl bootstrap. Attempting restart.");
    // A refused drain can leave active runs in the loaded job. Never kickstart -k here.
    await startDaemonAgain(true, false);
    return 1;
  }
  let backup: string | null;
  let mode: number;
  const plistBackup = join(backupsDir(), "plist", `ai.osstack.daemon.plist.pre-${basename(dir)}`);
  try {
    await assertGraphUpgradeSafe(join(osstackHome(), "state.db"));
    if (readFileSync(pinned.plistPath, "utf8") !== plist) throw new Error("deployment plist changed during preparation");
    backup = backupStateDb(pinned.currentVersion);
    mkdirSync(dirname(plistBackup), { recursive: true, mode: 0o700 });
    writeFileSync(plistBackup, plist, { flag: "wx", mode: 0o600 });
    mode = statSync(pinned.plistPath).mode & 0o777;
    atomicWrite(pinned.plistPath, plist.replace(pinned.launcherPath, () => launcher), mode);
  } catch (error) {
    log(`Could not switch plist: ${String(error)}. Restarting deployed daemon.`);
    await startDaemonAgain(true);
    return 1;
  }
  await startDaemonAgain(true);
  if (!await waitForDaemon(opts.rpc, target, 120_000)) {
    log(`Health check failed. Rolling back. Release kept for inspection: ${dir}`);
    if (!await stopDaemon(opts.rpc, true)) {
      log(`Manual recovery: launchctl bootout gui/$UID/${LAUNCHD_LABEL}. Confirm the socket is gone and lsof shows no state.db holders before restoring ${plistBackup} and ${backup ?? "removing the new state.db and sidecars"}. Then bootstrap ${pinned.plistPath}.`);
      return 1;
    }
    try {
      atomicWrite(pinned.plistPath, readFileSync(plistBackup, "utf8"), mode);
      restoreStateDb(backup);
    } catch (error) {
      log(`Rollback failed: ${String(error)}. Daemon left stopped. Restore from ${backupsDir()} before bootstrap.`);
      return 1;
    }
    await startDaemonAgain(true);
    log(await waitForDaemon(opts.rpc, pinned.currentVersion, 120_000)
      ? `restored daemon healthy on ${pinned.currentVersion}` : "restored daemon failed health check");
    return 1;
  }
  await alignGlobal(target, schema, role);
  log(`upgrade complete: ${pinned.currentVersion} → ${target} (release ${basename(dir)})`);
  return 0;
}
