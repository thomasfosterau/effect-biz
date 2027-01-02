/**
 * The one Vite+ configuration every package in this workspace shares: the
 * task graph (`check`, `build`, `test:unit`, `test:coverage`, `docgen`), the
 * `vp pack` (tsdown) settings and the vitest / coverage settings. Each
 * `packages/<name>/vite.config.ts` is a one-call instantiation of it.
 * Pack entries are derived from each package's `exports` (one flat module
 * per subpath), so the manifest is the single list of entry points.
 */
import { strictEqual } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { defineConfig } from "vite-plus";

/** What differs per package. */
export interface PackageConfigOptions {
  /** The package's `import.meta.url`, so paths resolve relative to it. */
  readonly url: string;
  /**
   * Also run the workspace root `README.md`'s TypeScript blocks in this
   * package's `docgen` task. Set on the one package whose dependencies
   * resolve every import those blocks make.
   */
  readonly rootReadme?: boolean;
  /**
   * The lowest coverage `test:coverage` accepts, in percent: a few points
   * below what the suite reaches, so coverage falls only on purpose.
   */
  readonly coverage: {
    readonly statements: number;
    readonly branches: number;
    readonly functions: number;
    readonly lines: number;
  };
}

/**
 * The directory name of the package at `url` (`core` for `packages/core`),
 * which names its guides directory, `docs/<name>/` at the workspace root.
 */
const packageDirName = (url: string): string => {
  const parts = new URL(".", url).pathname.split("/").filter((part) => part !== "");
  return parts[parts.length - 1] ?? "";
};

/**
 * Input fingerprint for a package's cached tasks: auto tracking minus
 * node_modules bookkeeping churn (pnpm rewrites `.modules.yaml` on every
 * install), with the lockfile back explicitly so a dependency upgrade still
 * invalidates a type-check or a test run.
 */
const cacheInputs = [
  { auto: true },
  "!node_modules/**",
  "!coverage/**",
  "!docs/**",
  { pattern: "!node_modules/**", base: "workspace" as const },
  { pattern: "pnpm-lock.yaml", base: "workspace" as const },
];

/**
 * A sibling package is consumed the way a consumer does — through its
 * `exports`, so its `dist/` — hence the build edge on every task that
 * resolves one. A package with no workspace dependency gets an empty edge.
 */
const siblingBuild = { task: "build", from: "dependencies" as const };

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The directories in `src/`, `internal/` aside: `payments`, `party`. */
const sourceDirectories = (url: string): ReadonlyArray<string> =>
  readdirSync(new URL("./src/", url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "internal")
    .map(({ name }) => name);

/** The modules in those directories: `payments/Customer`, `party/Party`. */
const namespaceModules = (url: string): ReadonlyArray<string> =>
  Array.flatMap(sourceDirectories(url), (directory) =>
    readdirSync(new URL(`./src/${directory}/`, url))
      .filter((file) => file.endsWith(".ts"))
      .map((file) => `${directory}/${file.replace(/\.ts$/, "")}`),
  );

/**
 * `pack.entry` from the manifest's `exports`: the `dist/<name>.js` each names
 * is built from `src/<name>.ts` (`"."` → `index`, `"./Money"` → `Money`,
 * `"./party"` → `party/index`, `"./party/Party"` → `party/Party`).
 *
 * A module of a namespace directory (`src/payments/Customer.ts`, reached only
 * as `Payments.Customer`) is an entry too, though not a subpath. Inlined into
 * the barrel's file, it would be kept whole by a consumer's bundler even when
 * the program never uses that namespace.
 */
const entriesOf = (url: string, exports: Manifest["exports"]): Record<string, string> => {
  const subpaths = Array.map(Record.values(exports), (entry) =>
    entry.default.replace(/^\.\/dist\/|\.js$/g, ""),
  );
  return Record.fromEntries(
    Array.map([...subpaths, ...namespaceModules(url)], (name): readonly [string, string] => [
      name,
      `src/${name}.ts`,
    ]),
  );
};

/**
 * What the configuration reads from a package manifest: every one in this
 * workspace carries `name` and an `exports` map (strict catalog + the release
 * script depend on both).
 */
const Manifest = Schema.Struct({
  name: Schema.String,
  exports: Schema.Record(
    Schema.String,
    Schema.Struct({ types: Schema.optionalKey(Schema.String), default: Schema.String }),
  ),
});

/** A decoded package manifest. */
type Manifest = typeof Manifest.Type;

/** Parse a `package.json`'s text as a {@link Manifest}, throwing when it is not one. */
const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));

/**
 * The tsconfig the `check` task type-checks. A package with a workspace
 * sibling carries a `tsconfig.check.json` that resolves the sibling through
 * `dist/` (its tsconfig.json maps it to `src/` for type-aware lint, which
 * runs before any build); one without uses tsconfig.json directly.
 */
const checkProjectOf = (url: string): string =>
  existsSync(new URL("./tsconfig.check.json", url)) ? "tsconfig.check.json" : "tsconfig.json";

/**
 * Fails a build that left out a file that `exports` names. The bundler reports
 * success without it, and a release would publish a module with no types.
 */
const checkExports = (url: string, exports: Manifest["exports"]) => (): void => {
  const missing = Array.filter(
    Array.flatMap(Record.values(exports), ({ types, default: module }) =>
      types === undefined ? [module] : [types, module],
    ),
    (file) => !existsSync(new URL(file, url)),
  );
  strictEqual(missing.join(", "), "", `The build left out ${missing.join(", ")}`);
};

/** Whether the package at `url` has Postgres suites (`tests/**\/*.postgres.test.ts`). */
const hasPostgresSuites = (url: string): boolean =>
  Array.some(readdirSync(new URL("./tests/", url), { recursive: true, encoding: "utf8" }), (name) =>
    name.endsWith(".postgres.test.ts"),
  );

/**
 * The guides' directories at the workspace root, committed: the package's own
 * (`docs/core`), and one for each module directory of `src/` that has guides
 * (`docs/party`).
 */
const guidesOf = (url: string): ReadonlyArray<string> =>
  [
    packageDirName(url),
    // A directory with no barrel is not a module: what a package of storage
    // has of one is in that package's own guides.
    ...sourceDirectories(url).filter((name) => existsSync(new URL(`./src/${name}/index.ts`, url))),
  ]
    .map((name) => `docs/${name}`)
    .filter((directory) => existsSync(new URL(`../../${directory}/`, url)));

export const packageConfig = ({ url, coverage, rootReadme = false }: PackageConfigOptions) => {
  const manifest = decodeManifest(readFileSync(new URL("./package.json", url), "utf8"));
  const srcDir = new URL("./src/", url).pathname;
  // The README, the root README where asked, and the package's guides.
  const guides = guidesOf(url);
  const readmes = [
    "README.md",
    ...(rootReadme ? ["../../README.md"] : []),
    ...guides.map((directory) => `../../${directory}`),
  ].join(" ");
  const checkProject = checkProjectOf(url);
  // The Postgres suites, on the scratch database EFFECT_BIZ_PG_URL names. They
  // skip themselves without it, so the task fails when it is unset rather than
  // pass on nothing. Uncached: the database's state is no input.
  const postgresTasks = hasPostgresSuites(url)
    ? {
        "test:pg": {
          command: `sh -c ': "\${EFFECT_BIZ_PG_URL:?set it to a scratch Postgres database}"' && vp test run .postgres.test.ts`,
          dependsOn: [siblingBuild],
          cache: false as const,
        },
      }
    : {};
  return defineConfig({
    run: {
      tasks: {
        // `src` and `tests` under the native, Effect-patched `tsc`
        // (`tsconfig.check.json` where the package has a sibling, see above).
        check: {
          command: `tsc -p ${checkProject}`,
          dependsOn: [siblingBuild],
          cache: {
            input: cacheInputs,
            output: [],
          },
        },
        // The published artifact: one ESM bundle + declaration file per entry
        // point (`vp pack` → tsdown, `platform: neutral`). `sideEffects:
        // false` is a claim about this output: no top-level statements. Bundling
        // core's declarations needs about the 2 GB that CI gives a process.
        build: {
          command: `NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=4096" vp pack`,
          dependsOn: [siblingBuild],
          cache: {
            input: cacheInputs,
            output: ["dist/**"],
          },
        },
        "test:unit": {
          command: "vp test run tests",
          dependsOn: [siblingBuild],
          cache: {
            env: ["VITEST_MAX_WORKERS", "NODE_OPTIONS"],
            input: cacheInputs,
            output: [],
          },
        },
        ...postgresTasks,
        "test:coverage": {
          command: "vp test run tests --coverage",
          dependsOn: [siblingBuild],
          cache: {
            env: ["VITEST_MAX_WORKERS", "NODE_OPTIONS"],
            input: cacheInputs,
            output: ["coverage/**"],
          },
        },
        // Type-checks AND RUNS every JSDoc `@example` (see the package's
        // docgen.json), then writes the git-ignored API reference to `docs/`.
        // An example imports packages by name exactly as a consumer does,
        // which resolves through `exports` to `dist/`: this package's own
        // build edge (which carries the sibling builds with it).
        //
        // Then the same for every `ts` / `typescript` block of the package's
        // README.md and of its guides (`docs/<directory>/*.md` at the
        // workspace root, see `guidesOf`): scripts/readme-examples.ts writes the blocks into
        // a generated module under `docs/readme/src/`, and a second docgen run
        // over it type-checks and runs them. A fragment opts out with docgen's
        // own fence marker, `ts skip-type-checking`. The second run takes its
        // directories from DOCGEN_SRC / DOCGEN_OUT, not `--src` / `--out`:
        // docgen resolves a flag to an absolute path, then joins it onto the
        // working directory. With `rootReadme`, the root README's blocks are
        // written alongside (a module of their own) and run in the same pass.
        // docgen runs examples with a `tsx` binary; `scripts/bin/tsx`, first on
        // PATH, hands them to vpx instead. It parses a package's every module into
        // one program, which for core needs more than the 2 GB that CI gives a process.
        docgen: {
          command: `NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=4096" PATH="$(cd ../../scripts/bin && pwd):$PATH" sh -c 'docgen && node ../../scripts/readme-examples.ts ${readmes} && DOCGEN_SRC=docs/readme/src DOCGEN_OUT=docs/readme docgen'`,
          dependsOn: ["build"],
          cache: {
            input: [
              ...cacheInputs,
              "README.md",
              ...guides.map((directory) => ({
                pattern: `${directory}/**`,
                base: "workspace" as const,
              })),
              ...(rootReadme ? [{ pattern: "README.md", base: "workspace" as const }] : []),
              { pattern: "scripts/readme-examples.ts", base: "workspace" as const },
            ],
            output: ["docs/**"],
          },
        },
      },
    },
    pack: {
      entry: entriesOf(url, manifest.exports),
      format: "esm",
      platform: "neutral",
      dts: true,
      outDir: "dist",
      clean: true,
      hooks: { "build:done": checkExports(url, manifest.exports) },
      // With it, rolldown now and then merges an entry's declarations into a
      // chunk that others share, and writes no `.d.ts` for the entry.
      inputOptions: { experimental: { chunkOptimization: { mergeCommonChunks: false } } },
    },
    resolve: {
      // A test that imports its OWN package by name (as a consumer would, and
      // as the `paths` in the package's tsconfig.json type-check it) resolves
      // to `src/` rather than to the `dist/` that `exports` points at, so a
      // unit run never needs this package's build first. Siblings still
      // resolve through `exports` → `dist/` (the `siblingBuild` edge).
      alias: [
        { find: new RegExp(`^${escapeRegExp(manifest.name)}$`), replacement: `${srcDir}index.ts` },
        {
          find: new RegExp(`^${escapeRegExp(manifest.name)}/([a-z-]+)$`),
          replacement: `${srcDir}$1/index.ts`,
        },
        {
          find: new RegExp(`^${escapeRegExp(manifest.name)}/((?:[a-z-]+/)?[A-Z][A-Za-z.]*)$`),
          replacement: `${srcDir}$1.ts`,
        },
      ],
    },
    test: {
      include: ["tests/**/*.test.ts"],
      testTimeout: 30_000,
      // `maxWorkers` is unset here: vitest reads `VITEST_MAX_WORKERS` (set in
      // CI) itself, and the tasks list it in their cache `env`.
      coverage: {
        provider: "istanbul",
        // `json` writes coverage-final.json, the per-file Istanbul map.
        reporter: ["text-summary", "json-summary", "json"],
        reportsDirectory: "./coverage",
        thresholds: coverage,
        // `examples/`: the runnable examples a package's suite executes
        // count too.
        include: ["src/**/*.ts", "examples/**/*.ts"],
        // `generated/`: machine-written code, exercised through the modules
        // that use it, not line by line.
        exclude: ["**/*.d.ts", "**/generated/**"],
      },
    },
  });
};
