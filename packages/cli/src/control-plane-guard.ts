// control-plane-guard.ts — boot guard for `osstack serve` (Phase 2 closure
// G1.2; incident 2026-07-18: a development clone started with the DEFAULT
// OSSTACK_HOME, attached to the stable control plane's state.db, and migrated
// its schema forward, killing the stable daemon).
//
// Rule: serving the DEFAULT (stable) home requires an EXPLICIT, per-checkout,
// UNTRACKED role declaration (`control-plane.json` at the checkout root —
// gitignored, written by the deploy step, so a fresh/stray clone can never
// carry one). A checkout without a declaration may only serve a NON-default
// home it was pointed at explicitly (dev/test harnesses keep working).
//
// Log output reports only CATEGORIES (role, home-category, schema version) —
// never raw values beyond what the operator already passed on the command line.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { assertManagedHomeMarker } from "./managed-home-guard.js";
import { daemonPlistPath } from "./paths.js";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";

export function cliDistLayout(binPath: string): "development" | "package" | "other" {
  let resolved = resolve(binPath);
  try { resolved = realpathSync(binPath); } catch { /* --no-load accepts a future binary */ }
  if (resolved.endsWith(join("packages", "cli", "dist", "bin.js"))) return "development";
  if (resolved.endsWith(sep + join("node_modules", "@osstack", "cli", "dist", "bin.js"))) return "package";
  return "other";
}

export interface ControlPlaneRole {
  /** Declared role of this checkout. Only "stable-serving" may serve the default home. */
  role: "stable-serving" | "candidate" | "dev";
  /** Absolute or ~-prefixed OSSTACK_HOME paths this checkout may serve. */
  allowed_osstack_homes: string[];
  /** Inclusive schema range this deployment expects to encounter on disk. */
  schema?: { min: number; max: number };
}

export class ControlPlaneGuardError extends Error {
  readonly code: "undeclared_checkout_on_default_home" | "home_not_allowed" | "invalid_role_file";
  constructor(code: ControlPlaneGuardError["code"], msg: string) {
    super(msg);
    this.name = "ControlPlaneGuardError";
    this.code = code;
  }
}

const expand = (p: string): string => {
  const lexical = resolve(p.replace(/^~(?=$|\/)/, homedir()));
  // Canonicalize through symlinks so an alias to the stable home cannot be
  // classified as "custom" (review F2). Walk up to the nearest existing
  // ancestor for not-yet-created homes.
  let probe = lexical;
  const segments: string[] = [];
  while (!existsSync(probe)) {
    const parent = resolve(probe, "..");
    if (parent === probe) return lexical;
    segments.unshift(basename(probe));
    probe = parent;
  }
  try { return resolve(realpathSync(probe), ...segments); } catch { return lexical; }
};

export function defaultOsstackHome(): string {
  return resolve(homedir(), ".osstack");
}

export function loadRoleFile(checkoutRoot: string): ControlPlaneRole | null {
  // EXACTLY ONE authoritative location: control-plane.json in the running
  // module's own directory (round-3 F1/F2: no ancestor search — an unrelated
  // parent directory must never be able to grant stable authority, and the
  // provisioning path is computed identically via realpath of the binary).
  const file = resolve(checkoutRoot, "control-plane.json");
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new ControlPlaneGuardError("invalid_role_file", `control-plane.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const r = raw as Partial<ControlPlaneRole>;
  if (r === null || typeof r !== "object"
    || (r.role !== "stable-serving" && r.role !== "candidate" && r.role !== "dev")
    || !Array.isArray(r.allowed_osstack_homes)
    || r.allowed_osstack_homes.some((h) => typeof h !== "string" || h.length === 0)) {
    throw new ControlPlaneGuardError("invalid_role_file", "control-plane.json must declare role (stable-serving|candidate|dev) and allowed_osstack_homes (non-empty strings)");
  }
  if (r.schema !== undefined) {
    const s = r.schema as { min?: unknown; max?: unknown };
    if (!Number.isInteger(s.min) || !Number.isInteger(s.max) || (s.min as number) > (s.max as number)) {
      throw new ControlPlaneGuardError("invalid_role_file", "control-plane.json schema must be { min <= max } integers");
    }
  }
  return { role: r.role, allowed_osstack_homes: [...r.allowed_osstack_homes], ...(r.schema ? { schema: { min: r.schema.min, max: r.schema.max } } : {}) };
}

/** A home directory can carry its own reservation marker: any osstack code
 *  with this guard refuses to serve it unless a declared role file explicitly
 *  allows it (release-review F1: a MOVED stable home is no longer the default,
 *  so the default-home rule alone cannot protect it — the home itself must). */
export function homeIsReserved(home: string): boolean {
  return existsSync(resolve(expand(home), "control-plane-reserved.json"));
}

export function reserveHome(home: string): void {
  const h = expand(home);
  mkdirSync(h, { recursive: true });
  const f = resolve(h, "control-plane-reserved.json");
  if (!existsSync(f)) writeFileSync(f, `${JSON.stringify({ reserved: true, note: "serving this home requires a declared role file allowing it" }, null, 2)}\n`);
}

export interface GuardVerdict {
  role: ControlPlaneRole["role"] | "undeclared-dev";
  homeCategory: "default-stable" | "declared" | "custom";
  schema?: { min: number; max: number };
}

/**
 * Decide whether this checkout may serve `osstackHome`. Pure — throws
 * ControlPlaneGuardError on refusal, returns a category-only verdict on allow.
 */
export function assertServeAllowed(opts: {
  checkoutRoot: string;
  osstackHome: string;
  defaultHome?: string;
}): GuardVerdict {
  const defaultHome = expand(opts.defaultHome ?? defaultOsstackHome());
  const home = expand(opts.osstackHome);
  assertManagedHomeMarker(home);
  const declared = loadRoleFile(opts.checkoutRoot);

  if (declared === null) {
    if (home !== defaultHome && homeIsReserved(home)) {
      throw new ControlPlaneGuardError(
        "home_not_allowed",
        "the requested OSSTACK_HOME is RESERVED (control-plane-reserved.json present); serving it requires a declared role file that allows it",
      );
    }
    if (home === defaultHome) {
      let hint = "";
      if (cliDistLayout(resolve(opts.checkoutRoot, "bin.js")) === "package") {
        hint = existsSync(daemonPlistPath()) || existsSync(resolve(home, "managed-consumer.json"))
          ? "\nThe role file was removed by a package upgrade. Run `osstack serve --install` again (or use `osstack upgrade` next time)."
          : "\nRun `osstack serve --install` once to set up the daemon for ~/.osstack (or `osstack serve --install --no-load` to only write the files).";
      }
      throw new ControlPlaneGuardError(
        "undeclared_checkout_on_default_home",
        "this checkout has no control-plane.json role declaration and may NOT serve the default (stable) OSSTACK_HOME; point OSSTACK_HOME at a dev/test home, or deploy this checkout properly (the deploy step writes the untracked role file)" + hint,
      );
    }
    return { role: "undeclared-dev", homeCategory: "custom" };
  }

  const allowed = declared.allowed_osstack_homes.map(expand);
  if (!allowed.includes(home)) {
    throw new ControlPlaneGuardError(
      "home_not_allowed",
      `this checkout's control-plane.json (role=${declared.role}) does not allow the requested OSSTACK_HOME`,
    );
  }
  // The DEFAULT (stable) home is reserved for role stable-serving even when a
  // candidate/dev declaration lists it (review F3): the role IS the boundary.
  if (home === defaultHome && declared.role !== "stable-serving") {
    throw new ControlPlaneGuardError(
      "home_not_allowed",
      `role ${declared.role} may not serve the default (stable) OSSTACK_HOME; only stable-serving may`,
    );
  }
  return {
    role: declared.role,
    homeCategory: home === defaultHome ? "default-stable" : "declared",
    ...(declared.schema ? { schema: declared.schema } : {}),
  };
}

/**
 * Guard for ANY command that opens a control-plane DB directly (loop run,
 * daily, stats, kanban …) — the 2026-07-18/19 incidents were all direct-DB
 * opens that bypassed the serve guard and auto-migrated the stable DB
 * (Phase 2.1-B). Same rules as serving: an undeclared checkout may not touch
 * the default home or a reserved home; a declared checkout only its allowlist.
 */
export function assertDbAccessAllowed(opts: {
  checkoutRoot: string;
  osstackHome: string;
  defaultHome?: string;
}): GuardVerdict {
  try {
    return assertServeAllowed(opts);
  } catch (err) {
    if (err instanceof ControlPlaneGuardError) {
      throw new ControlPlaneGuardError(err.code, `refusing to open the control-plane DB — ${err.message}`);
    }
    throw err;
  }
}

/**
 * Provision (or verify) the stable-serving role declaration next to the REAL
 * binary, then PROVE the guard accepts the requested home. Used by
 * `serve --install` and the self-upgrade path (round-4 F1/F2): an install that
 * would produce a daemon the guard refuses must fail loudly, never silently.
 * Returns the role-file path. Throws ControlPlaneGuardError on any mismatch.
 */
export function provisionStableServing(
  binPath: string,
  osstackHome: string,
  schemaVersion: number,
  opts: { requireBinary?: boolean } = {},
): string {
  let realBin = binPath;
  try { realBin = realpathSync(binPath); } catch { /* not yet existing */ }
  if (opts.requireBinary !== false && !existsSync(realBin)) {
    // Never "verify" a phantom location (round-5 F3): callers that will LOAD
    // the daemon must provision against a real binary. Plist-only flows
    // (--no-load) may opt out.
    throw new ControlPlaneGuardError("invalid_role_file", "cannot provision: target binary does not exist");
  }
  const dir = dirname(realBin);
  const file = resolve(dir, "control-plane.json");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file)) {
    writeFileSync(file, `${JSON.stringify({
      role: "stable-serving",
      allowed_osstack_homes: [osstackHome],
      schema: { min: schemaVersion, max: schemaVersion },
    }, null, 2)}\n`);
  }
  // Verify: the guard MUST accept this exact deployment; otherwise the install
  // is broken (pre-existing mismatched declaration, write failure, etc.).
  assertServeAllowed({ checkoutRoot: dir, osstackHome });
  return file;
}
