/**
 * Root workspace config: the repo-wide format, lint and staged passes and the
 * aggregate tasks. Each package's own tasks come from ./vite.package.ts.
 */

import { defineConfig } from "vite-plus";
import { recommended } from "@effect/tsgo/oxlint-presets";
import effect from "@enfect/oxlint";
import * as Record from "effect/Record";

/**
 * `@effect/tsgo`'s `recommended` preset with no warn tier: every rule it turns
 * on is an error here, as every other rule in the family's standard set is.
 */
const effectTsgo: typeof recommended = {
  ...recommended,
  rules: Record.map(recommended.rules ?? {}, (level) => (level === "warn" ? "error" : level)),
};

/** Every published package, in dependency order. A new package adds itself here. */
const packages = [
  "@thomasfosterau/effect-biz",
  "@thomasfosterau/effect-biz-cloudflare",
  "@thomasfosterau/effect-biz-orm",
  "@thomasfosterau/effect-biz-stripe",
];

export default defineConfig({
  // Staged-file checks run by `vp staged` (pre-commit): format WITH fixes,
  // then lint WITHOUT them. Lint is type-aware, and `vp check --fix` would
  // silently apply type-aware autofixes (even of `warn` rules) at commit
  // time, so the commit would differ from the tree that was verified. The
  // lint step tolerates a commit that stages no lintable file (only `.md` /
  // `.json` / `.css`).
  staged: {
    "*.{js,ts,css,json,md}": [
      "vp check --fix --no-lint",
      "vp check --no-fmt --no-error-on-unmatched-pattern",
    ],
  },
  fmt: {
    // `**/generated/**`: reserved for machine-written code that is not
    // formatted (none today: the Stripe resource modules, written by
    // packages/stripe/scripts/generate-resources.ts, are formatted by
    // the generator itself, which `tests/resources.test.ts` checks).
    ignorePatterns: ["**/dist/**", "**/coverage/**", "**/generated/**", "pnpm-lock.yaml"],
    overrides: [
      {
        files: ["**/*.md"],
        options: {
          proseWrap: "never",
        },
      },
    ],
  },
  lint: {
    // `tests/dist-consumer`: a type-only fixture whose tsconfig resolves every
    // package to its EMITTED `dist/*.d.ts`, which do not exist before a build
    // (CI lints first). Its `Equals<…>` assertions are checked by
    // `vp run check`, which builds first; there is nothing else to lint.
    ignorePatterns: [
      "**/dist/**",
      "**/coverage/**",
      "**/generated/**",
      "**/node_modules/**",
      "tests/dist-consumer/**",
    ],
    // `@effect/tsgo`'s preset (the `effecttsgo/*` rules the patched oxlint
    // carries) and `@enfect/oxlint`'s `recommended` (every `effect/*` rule,
    // anti-slop included, at `error`; registered as a JS plugin).
    // Every rule is at `error`, with no warn tier and no inline disables; an override below turns a rule off only where it
    // cannot apply, with its reason. `pedantic`, `nursery`, `style` and
    // `restriction` stay off: many of their rules contradict the conventions.
    extends: [effectTsgo, effect.configs.recommended],
    // oxlint's default plugins plus `import`, `promise`, `vitest` and `jsdoc`,
    // each contributing its rules to the categories below.
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "promise", "vitest", "jsdoc"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    rules: {
      // `DomainEvent.make`, `Id.make`, `Money.make`, `Repository.make` and the
      // rest define schemas, values and the repositories that a module's own layer
      // assembles, not services to provide; the rule matches the `make` name
      // alone.
      "effect/no-service-constructor-imports": "off",
      // `Schema.Number` admits NaN and Infinity; use `Schema.Finite` / `Schema.Int`.
      "effecttsgo/schema-number": "error",
      // Entities and errors are nominal: `Schema.Class<Self, { readonly brand: unique symbol }>`.
      "effecttsgo/schema-class-missing-brand": "error",
      "eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "eslint/prefer-const": "error",
      // `@effect/tsgo` reads its own JSDoc tags: `@effect-leakable-service`
      // marks a request-scoped context (the tenant, the actor) that every
      // repository method is meant to require; `@effect-expect-leaking` allows
      // one service a context another package declares (effect-auth's principal).
      "jsdoc/check-tag-names": [
        "error",
        { definedTags: ["effect-leakable-service", "effect-expect-leaking"] },
      ],

      // Chained `Effect.provide(a), Effect.provide(b)` becomes one provide of a
      // composed layer (`Layer.provideMerge`, `Layer.mergeAll`).
      "effecttsgo/multiple-effect-provide": "error",

      // ---- `suspicious` / `perf` / plugin and type-aware rules ----
      // `_tag` is Effect's discriminant, read and written on every tagged
      // value; any other leading underscore is still a finding.
      "eslint/no-underscore-dangle": ["error", { allow: ["_tag"] }],
      // Every assertion that remains is allowed per file in the override below.
      "typescript/no-unsafe-type-assertion": "error",
      // `expect(value, message)`: vitest's second argument is the failure
      // message, which the jest-derived default (one argument) rejects.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      // The `Buffer` global is typed `any` wherever a consumer loads
      // @cloudflare/workers-types next to @types/node, so every call on it is
      // unchecked there. Use Uint8Array / TextEncoder / DataView instead.
      "eslint/no-restricted-globals": [
        "error",
        {
          name: "Buffer",
          message:
            "The `Buffer` global is typed `any` wherever @cloudflare/workers-types is loaded. Use Uint8Array / TextEncoder / DataView.",
        },
      ],
      // `@effect/tsgo` lint rules held at `error` with zero sites.
      "effecttsgo/run-of-exit-to-run-exit": "error",
      "effecttsgo/effect-fn-iife": "error",
      "effecttsgo/flat-map-conditional-to-filter-or-fail": "error",
      "effecttsgo/map-some-to-as-some": "error",
      "effecttsgo/effect-succeed-with-undefined": "error",
      "effecttsgo/prefer-typed-schema-decoder": "error",
      // Off: it fires on every `@stability unstable` API, and the architecture
      // mandates them (`effect/http`, `effect/sql`, `effect/FileSystem`, …).
      // The rule takes no config, so there is no allowlist.
      "effecttsgo/unstable-api-usage": "off",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      // Build/test configs are evaluated by Vite and Vitest in bare Node,
      // before any Effect runtime exists — there is no `Config` provider to
      // read from and no `FileSystem` service to call, so `process.env` and
      // `node:*` are the only things that work there. The root `scripts/` are
      // task-graph helpers of the same kind (a step of a package task, run by
      // bare `node`).
      {
        files: ["**/vite.config.ts", "**/vitest.config.ts", "vite.package.ts", "scripts/*.ts"],
        rules: {
          "effect/avoid-node-imports": "off",
          "effect/avoid-sync-fs": "off",
          "effect/avoid-process-env": "off",
          "effect/use-command-executor-service": "off",
          "effect/use-console-service": "off",
          "effect/use-filesystem-service": "off",
          "effect/use-path-service": "off",
          "effect/use-temp-file-scoped": "off",
        },
      },
      // Run by bare Node in the publish job, which installs nothing (it holds
      // `id-token: write`), so it cannot import Effect.
      {
        files: ["scripts/verify-release-artifact.ts"],
        rules: {
          "effect/avoid-direct-json": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/imperative-loops": "off",
          "effect/no-length-comparison": "off",
          "effect/no-runtime-typeof": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effect/prefer-array-match": "off",
          "effect/prefer-effect-is": "off",
        },
      },
      // Calls every operation of any module's API by its name, with whatever
      // its schema allows: the test is that no type is known here.
      {
        files: ["packages/core/tests/provider.fixtures.ts"],
        rules: {
          "effect/no-reflect-get": "off",
          "effect/no-unknown-parameters": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effecttsgo/any-unknown-in-error-context": "off",
        },
      },
      // The assertions no typing removes (7 sites, all in tests, each with a
      // `// SAFETY:` comment): a fixture that must hand a function a value its
      // type forbids (a non-string id, a malformed status, an unbranded key, a
      // partial SDK client) to exercise the runtime check for an untyped
      // caller; a decoder cannot build such a value. Listed file by file.
      {
        files: [
          // 1: `checkId` is given a non-string id on purpose.
          "packages/core/tests/PaymentsInternal.test.ts",
          // 1: `Schema.Top` (Distilled's schemas) needs `Codec<unknown, unknown>` to decode synchronously.
          "packages/stripe/tests/StripePayments.endive.test.ts",
          // 1: a wire status that is not a string.
          "packages/stripe/tests/StripePayments.enumerations.test.ts",
          // 1: a key the brand would have refused.
          "packages/stripe/tests/StripePayments.idempotency.test.ts",
          // 1: a missing path id.
          "packages/stripe/tests/StripeHttp.test.ts",
          // 1: an undefined path id.
          "packages/stripe/tests/StripePayments.wire.test.ts",
          // 1: a partial SDK client.
          "packages/stripe/tests/Webhook.test.ts",
        ],
        // `effect/casting-awareness` fires on every `as`: it is held at `error`
        // and these same files, each cast with its reason above, are exempt.
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "effect/casting-awareness": "off",
        },
      },
      // 3 sites, each with a `// SAFETY:` comment, where effect-orm's column
      // types say less than the code beside them knows: mapping a record of
      // builders keeps each field's type, and a table's rows are what the
      // entity's schema encodes to.
      {
        files: ["packages/orm/src/Tables.ts", "packages/orm/src/Repository.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "effect/casting-awareness": "off",
        },
      },
      // 1 site, with a `// SAFETY:` comment: `SqlClient.batch` gives a result
      // for each statement by its place, which a mapped array can't say.
      {
        files: ["packages/orm/src/sql/internal/tenantClient.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "effect/casting-awareness": "off",
        },
      },
      // 4 sites, each with a `// SAFETY:` comment: a report names its dimensions
      // and measures in its type, which a schema, a table or a row made by going
      // through them can't say.
      {
        files: ["packages/core/src/Report.ts", "packages/orm/src/Reports.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "effect/casting-awareness": "off",
        },
      },
      // Each provider of a ledger has errors and needs of its own. The public
      // signature adds them up; the body, over any registry, cannot name them.
      {
        files: ["packages/core/src/ledger/Providers.ts"],
        rules: {
          "effecttsgo/any-unknown-in-error-context": "off",
        },
      },
      // The SDK-based `Webhook.constructEvent*` wrappers take the SDK's own
      // `string | Buffer` payload, and their suite must hand them a `Buffer`
      // (2 sites); `node:buffer` is refused in tests too, so the global is the
      // only way to build one. The WebCrypto `verify` takes
      // `string | Uint8Array` and its suite keeps the rule.
      {
        files: ["packages/stripe/tests/Webhook.test.ts"],
        rules: {
          "eslint/no-restricted-globals": "off",
        },
      },
      // Type-level tests: every binding exists to be asserted against, never
      // to be read.
      {
        files: ["**/tests/**/*.types.ts"],
        rules: {
          "eslint/no-unused-vars": "off",
        },
      },
      // The generated plan names this file's cases, so it is read while Vitest
      // collects the file, before any test exists to run it in.
      {
        files: ["packages/stripe/tests/resources.wire.test.ts"],
        rules: {
          "effect/effect-run-in-body": "off",
        },
      },
      // Vendor wire schemas decode a provider's JSON under the provider's own
      // field names (`active`, `livemode`, `has_more`); renaming them to
      // `is*` would decode nothing. The neutral entities they map onto keep
      // the rule.
      {
        files: ["packages/*/src/internal/mapping.ts"],
        rules: {
          "effect/require-is-prefix-for-boolean-schema-field": "off",
        },
      },
      // The examples are runnable scripts: the process edge, where the
      // program is run, logs to the terminal and reads its key from the
      // environment.
      {
        files: ["**/examples/**/*.ts"],
        rules: {
          "effect/effect-run-in-body": "off",
          "effect/use-console-service": "off",
          "effect/avoid-process-env": "off",
        },
      },
      // The runnable examples and the Stripe package's resource generator are
      // entry points: the program is run there, so providing its layers at
      // that site is exactly where `Effect.provide` belongs.
      {
        files: ["**/examples/**/*.ts", "packages/*/scripts/*.ts"],
        rules: {
          "effecttsgo/strict-effect-provide": "off",
        },
      },
      // `NodeHttpServer` serves on the `createServer` it is given.
      {
        files: ["examples/host/src/main.ts"],
        rules: {
          "effect/use-http-client-service": "off",
        },
      },
      // Node.js looks up the names of hosts, and Effect's own resolver is
      // experimental, which lint refuses.
      {
        files: ["examples/host/src/Webhooks.ts"],
        rules: {
          "effect/avoid-node-imports": "off",
        },
      },
      // The webhook verifier's MAC runs on WebCrypto alone, with nothing to
      // configure or release, so it provides its own layer rather than make
      // every webhook handler require `Mac`.
      {
        files: [
          "packages/stripe/src/internal/signature.ts",
          "packages/core/src/WebhookSignature.ts",
        ],
        rules: {
          "effecttsgo/strict-effect-provide": "off",
        },
      },
      // Effect tests run through `@effect/vitest`'s `it.effect`, so no test
      // body runs an effect itself. A bare `new Error(…)` there is a fixture
      // standing for what `fetch` or the Stripe SDK throws, which the code
      // under test must map (7 sites).
      {
        files: ["**/tests/**/*.ts"],
        rules: {
          "effect/avoid-untagged-errors": "off",
          // `@effect/vitest`'s `it.effect` / `it.live` / `it.layer` bodies are
          // test blocks, but the rule only knows `it` and `test`.
          "vitest/no-standalone-expect": [
            "error",
            {
              additionalTestBlockFunctions: [
                "it.effect",
                "it.live",
                "it.effect.each",
                "it.live.each",
              ],
            },
          ],
          // `layer(L)(name, (it) => …)` hands its cases the layer-aware `it`,
          // which shadows the file's own (`@effect/vitest`'s documented form).
          "eslint/no-shadow": ["error", { allow: ["it"] }],
          // A helper declared inside the `it` that uses it keeps each case
          // self-contained; `src/` still hoists them.
          "unicorn/consistent-function-scoping": "off",
        },
      },
    ],
    // Type-aware linting through tsrs (bundled with Vite+, patched by
    // `effect-tsgo patch --tsrs`). tsrs reads each file's nearest
    // `tsconfig.json`; every package's covers `src` and `tests`. `typeCheck`
    // stays off: tsrs reports every Effect language-service warning as an
    // error, which `ignoreEffectWarningsInTscExitCode` can't relax and no
    // override can scope. `vp run check` (native, Effect-patched tsc) is the
    // type gate.
    options: {
      typeAware: true,
      typeCheck: false,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
  run: {
    tasks: {
      // Every CI gate in order, fail-fast; ci.yml runs exactly this.
      ci: {
        command:
          "vp check && vp run changesets:check && vp run --concurrency-limit 2 check && vp run --filter './packages/*' test:coverage && vp run --filter './examples/*' test:unit && vp run -r build && vp run docgen && vp run new-module:check && pnpm audit --audit-level high",
        cache: false,
      },
      // The `latest` CI leg: only what runs on Node, so the Node-independent
      // gates run once (create's docs/testing.md).
      "ci:node": {
        command: "vp run -r test:unit && vp run -r build",
        cache: false,
      },
      // The CI typecheck gate, as one task: every package's `check`, plus the
      // dist-consumer check that type-checks a consumer fixture against the
      // EMITTED declarations and the example host's, then the root configs (tsconfig.config.json), which
      // no package covers. The packages are named explicitly — a
      // `from: "dependencies"` edge does not traverse the workspace root's own
      // devDependencies.
      check: {
        command: "tsc -p tsconfig.config.json",
        dependsOn: [
          ...packages.map((name) => `${name}#check`),
          "@effect-biz/dist-consumer#check",
          "@effect-biz/example-host#check",
        ],
        cache: false,
      },
      // Every package's docgen: type-checks AND RUNS each JSDoc `@example`
      // and each `ts` / `typescript` block of the package README and its guides under the root `docs/` (and, in
      // the Stripe package's, of this root README) against the built `dist/`, then writes the API reference under that package's
      // (git-ignored) `docs/`.
      docgen: {
        command: "echo 'docgen: every example compiled and ran'",
        dependsOn: packages.map((name) => `${name}#docgen`),
        cache: false,
      },
      // Finds a changeset that would stop the Release workflow, before it is merged.
      "changesets:check": {
        command: "node scripts/changesets.check.ts",
        cache: false,
      },
      // Runs scripts/new-module.ts in a copy of the workspace and the gates
      // over what it makes. Uncached: it reads the whole workspace.
      "new-module:check": {
        command: "node scripts/new-module.check.ts",
        cache: false,
      },
      // Every package's unit suite under one Istanbul coverage map
      // (`coverage/coverage-final.json`), which fallow reads.
      "test:coverage": {
        command: "vp test run --coverage",
        dependsOn: packages.map((name) => `${name}#build`),
        cache: false,
      },
      // The owner's by-hand first publish of a package (docs/PUBLISHING.md);
      // release.yml publishes every later version itself. pnpm publishes each
      // public package whose version isn't on npm yet, in dependency order,
      // then `changeset git-tag` tags each untagged version. A failed publish
      // stops before tagging; a re-run publishes only what is missing.
      release: {
        command: [
          "vp pm publish -r --access public --no-git-checks -- --ignore-scripts",
          "changeset git-tag",
        ],
        dependsOn: packages.map((name) => `${name}#build`),
        cache: false,
      },
      // The tag job's script (.github/workflows/release.yml), after its publish
      // job: tags each untagged version and reports the tags to
      // `changesets/action` through `CHANGESETS_OUTPUT`, which pushes them and
      // creates the GitHub releases. Uncached, so it sees the job's environment.
      "release:tag": {
        command: "changeset git-tag",
        cache: false,
      },
      // What `release` would publish, without publishing or tagging.
      "release:dry-run": {
        command: "vp pm publish -r --access public --dry-run --no-git-checks -- --ignore-scripts",
        dependsOn: packages.map((name) => `${name}#build`),
        cache: false,
      },
      // The pre-commit gate: fails only on findings this change introduces.
      "fallow:audit": {
        command: "vp exec fallow audit --base origin/trunk --quiet",
        dependsOn: ["test:coverage"],
        cache: false,
      },
    },
  },
  test: {
    // One entry per package: each package's own vite.config.ts is a vitest
    // project, so the root run and the root coverage map cover them all.
    projects: ["packages/*/vite.config.ts"],
    coverage: {
      provider: "istanbul",
      reporter: ["text-summary", "json-summary", "json"],
      reportsDirectory: "./coverage",
      // `examples/`: the runnable examples a package's suite executes
      // (the Stripe package's `tests/examples.test.ts`) count too.
      include: ["packages/*/src/**/*.ts", "packages/*/examples/**/*.ts"],
      exclude: ["**/*.d.ts", "**/generated/**"],
    },
  },
});
