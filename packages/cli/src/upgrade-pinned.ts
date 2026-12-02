import { randomUUID } from "node:crypto";
import {
  accessSync, chmodSync, constants, lstatSync, mkdirSync, readFileSync, renameSync,
  rmSync, statSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, normalize } from "node:path";

export interface PinnedRelease {
  plistPath: string;
  launcherPath: string;
  releaseDir: string;
  releasesRoot: string;
  releaseId: string;
  nodePath: string;
  currentVersion: string;
  launcherText: string;
  launcherMode: number;
}

const releaseFiles = {
  stat: (path: string) => lstatSync(path),
  read: (path: string) => readFileSync(path, "utf8"),
  executable: (path: string) => {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  },
  uid: () => process.getuid?.(),
};

export function validVersion(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*))?(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/.exec(value);
  return match !== null && !match[1]?.split(".").some(id => /^0\d+$/.test(id));
}

// SemVer compares numeric identifiers numerically, and prereleases before stable.
export function compareReleaseVersions(left: string, right: string): number {
  const parts = (v: string) => v.split("+")[0]!.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.*))?$/)!;
  const a = parts(left);
  const b = parts(right);
  for (const i of [1, 2, 3]) {
    if (a[i] !== b[i]) return BigInt(a[i]!) < BigInt(b[i]!) ? -1 : 1;
  }
  if (a[4] === b[4]) return 0;
  if (!a[4] || !b[4]) return a[4] ? -1 : 1;
  const pre = a[4].split(".");
  const other = b[4].split(".");
  for (const [i, id] of pre.entries()) {
    const rhs = other[i];
    if (rhs === undefined) return 1;
    if (id === rhs) continue;
    const numeric = /^\d+$/.test(id);
    if (numeric !== /^\d+$/.test(rhs)) return numeric ? -1 : 1;
    if (numeric) return BigInt(id) < BigInt(rhs) ? -1 : 1;
    return id < rhs ? -1 : 1;
  }
  return pre.length - other.length;
}

export function detectPinnedRelease(plist: string, plistPath: string, fs = releaseFiles): PinnedRelease | string | null {
  const candidates = [...plist.matchAll(/<string>(\/(?:[^<\n]*\/)?releases\/([^/<\n]+)\/launch-daemon\.py)<\/string>/g)];
  if (!candidates.length) return null;
  const [, launcherPath, releaseId] = candidates[0]!;
  if (candidates.length !== 1 || !launcherPath || !releaseId) return "multiple pinned launchers in plist";
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(releaseId) || normalize(launcherPath) !== launcherPath) return "invalid release path";
  const releaseDir = dirname(launcherPath);
  const prefix = releaseDir + "/";
  if (plist.split(prefix).length !== 2) return "plist contains another release directory reference";
  try {
    const stat = fs.stat(launcherPath);
    if (!stat.isFile() || stat.isSymbolicLink()) return "launcher must be a regular file, not a symlink";
    if (stat.uid !== fs.uid()) return "launcher has a different owner";
    if (stat.mode & 0o022) return "launcher is group/world writable";
    if (stat.size > 65536) return "launcher exceeds 64 KiB";
    const launcherText = fs.read(launcherPath);
    const pkg = join(releaseDir, "lib/node_modules/@osstack/cli");
    if (!launcherText.includes(join(pkg, "dist/bin.js")) || launcherText.split(prefix).length !== 2) {
      return "launcher must reference the release exactly once at its CLI binary";
    }
    const nodes = new Set(Array.from(launcherText.matchAll(/['"](\/[^'"\n]+\/bin\/node)['"]/g), m => m[1]!));
    const [nodePath] = nodes;
    if (!nodePath || nodes.size !== 1) return "launcher must contain one distinct pinned Node path";
    if (!fs.executable(nodePath)) return "pinned Node is not an executable file";
    const currentVersion: unknown = JSON.parse(fs.read(join(pkg, "package.json"))).version;
    if (!validVersion(currentVersion)) return "invalid release package.json version";
    return { plistPath, launcherPath, releaseDir, releasesRoot: dirname(releaseDir), releaseId,
      nodePath, currentVersion, launcherText, launcherMode: stat.mode & 0o700 };
  } catch (error) {
    return `cannot inspect pinned release: ${String(error)}`;
  }
}

export function chooseReleaseDir(root: string, target: string, dryRun: boolean): string {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const base = join(root, `npm-cli-${target}-${date}`);
  for (let n = 1; ; n++) {
    const path = n === 1 ? base : `${base}-${n}`;
    if (dryRun) {
      if (!lstatSync(path, { throwIfNoEntry: false })) return path;
    } else {
      try { mkdirSync(path, { mode: 0o700 }); return path; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    }
  }
}

export function atomicWrite(path: string, text: string, mode: number): void {
  const tmp = join(dirname(path), `.${basename(path)}.${randomUUID()}`);
  writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
  try {
    chmodSync(tmp, mode);
    renameSync(tmp, path);
  } finally { rmSync(tmp, { force: true }); }
}
