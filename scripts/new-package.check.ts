/**
 * Runs `new-package.ts` in a temporary copy of the workspace, then the gates
 * over the package it makes, so that a change to a gate or to a package's
 * layout fails here rather than for whoever adds the next package.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Arr from "effect/Array";

const root = fileURLToPath(new URL("..", import.meta.url));
const copy = mkdtempSync(join(tmpdir(), "effect-biz-new-package-"));

// `vp run` puts this workspace's own binaries first on PATH; the copy must use
// the ones it installs, or two copies of Vitest load.
const PATH = (process.env.PATH ?? "")
  .split(delimiter)
  .filter((directory) => !directory.startsWith(root))
  .join(delimiter);

/** Runs a command, its output shown; whether it succeeded. */
const run = (cwd: string, command: string, ...args: ReadonlyArray<string>): boolean => {
  console.log(`$ ${[command, ...args].join(" ")}`);
  return (
    spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, PATH } }).status === 0
  );
};

/** The files git tracks or would: neither `node_modules` nor a build. */
const files = spawnSync("git", ["ls-files", "-z", "-co", "--exclude-standard"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 2 ** 26,
}).stdout.split("\0");

// Two words in each name, so every way the script writes one is exercised.
const scaffold = [
  "scripts/new-package.ts",
  "field-service",
  "Field service: jobs done at a customer's site",
  "--entity",
  "WorkOrder",
];
const made = "./packages/field-service";

const steps: ReadonlyArray<readonly [string, ...ReadonlyArray<string>]> = [
  ["git", "init", "--quiet"],
  ["vp", "install"],
  ["node", ...scaffold],
  ["git", "add", "--all"],
  // A second run changes nothing.
  ["node", ...scaffold],
  ["git", "diff", "--exit-code"],
  ["vp", "install", "--no-frozen-lockfile"],
  ["vp", "check"],
  ["vp", "run", "check"],
  ["vp", "run", "--filter", made, "test:coverage"],
  ["vp", "run", "--filter", made, "docgen"],
  ["vp", "exec", "fallow", "dead-code", "--quiet"],
];

/** Copies the workspace and runs each step until one fails; whether all passed. */
const check = (): boolean => {
  Arr.forEach(
    files.filter((file) => file !== ""),
    (file) => cpSync(join(root, file), join(copy, file)),
  );
  return steps.every(([command, ...args]) => run(copy, command, ...args));
};

const passed = check();
rmSync(copy, { recursive: true, force: true });
console.log(passed ? "new-package: every gate passed" : "new-package: the step above failed");
process.exit(passed ? 0 : 1);
