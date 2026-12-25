# Contributing

The settled design decisions are in [architecture.md](architecture.md); each package's and domain module's boundary and invariants are in its `AGENTS.md` (`packages/core/src/<module>/AGENTS.md`).

## Workflow

The main branch is `trunk`. Branch off `trunk`, open a pull request into `trunk`, and squash-merge with a conventional prefix (`feat:`, `fix:`, `docs:`, `chore:`).

- **Open a draft PR early**, so others can see the work is taken.
- **Rebase, don't merge.** Rebase onto `origin/trunk`; never merge `trunk` into your branch.
- **File issues** for bugs or improvements outside your change rather than fixing them in passing or leaving a TODO. Keep issue bodies evergreen: edit the context, findings and chosen solution in place.
- **Dependabot** keeps dependencies current; update one by hand only when your work needs it or Dependabot can't (see [Dependencies](#dependencies)).

## Toolchain

[Vite+](https://viteplus.dev) (`vp`) manages Node and pnpm; use it rather than calling them directly (`vp exec <bin>`, not `npx`). The pre-commit hook ([.vite-hooks/pre-commit](../.vite-hooks/pre-commit)) runs `vp staged` (format with fixes, then lint) and `vp run fallow:audit`.

| Command | What it does |
| --- | --- |
| `vp install` | Dependencies, git hooks, and the Effect-patched `tsc` / `oxlint` (`prepare`) |
| `vp check` | Format and lint, type-aware |
| `vp run check` | The type gate: every package, plus the dist-consumer check of every `exports` entry's emitted declarations, under `bundler` and `nodenext` resolution |
| `vp run -r test:unit` | Unit tests (SQLite in-process; Postgres suites are opt-in) |
| `vp run --filter './packages/*' test:coverage` | The same with coverage, failing below the floors in each package's `vite.config.ts` |
| `vp run -r test:pg` | The Postgres suites (`tests/**/*.postgres.test.ts`), on the scratch database `EFFECT_BIZ_PG_URL` names |
| `vp run --filter ./examples/host dev` | Serves [the example host](../examples/host), which mounts every module, and its docs on port 3000 |
| `vp run -r build` | `vp pack` → each package's `dist/` |
| `vp run docgen` | Type-checks and runs every JSDoc example, README block and guide block in `docs/` against `dist/` |
| `vp run new-module:check` | Makes a domain module with `scripts/new-module.ts` in a copy of the workspace, and runs the gates on it |
| `vp run ci` | Everything CI runs, in order |
| `vp test run tests/x.test.ts` | One test file, from inside its package |

[Fallow](https://docs.fallow.tools) checks module boundaries (`.fallowrc.json`: core's foundation, `src/*.ts` and `src/payments/`, imports no domain module; `sql` imports only the foundation, `ledger`, `exchange-rates` and `payment-terms` too, `workflow` the SQL module as well, `party` that and `payment-terms`, `service` and `catalogue` both `party` and `sql`, `sales` the catalogue and `payment-terms` as well, `crm` the catalogue and sales as well, `purchasing` those of sales, sales itself and `workflow`, `inventory` the catalogue, `party`, `workflow` and the ledger, and `packages/orm` the foundation, `sql` and the modules it stores), complexity and duplication. Its findings are guidance, not dogma. The pre-commit `vp run fallow:audit` builds the coverage map and fails only on findings the change introduces against `origin/trunk`. Before deleting "unused" code, trace it: `vp exec fallow dead-code --trace <file>:<export>` (or `--trace-dependency <name>`).

## Coding guidelines

- **Effect.** Use Effect (v4) idioms throughout and prefer Effect's own modules (`Option`, `Array`, `Match`, `Schema`, `Config`, `effect/http`, `effect/sql`, …) to hand-rolled equivalents; convert existing code when you touch it, where practical. Exceptions: non-Effect APIs at the boundary (adapt them at the edge) and hot paths where measurement shows plain code is needed. Read the installed package rather than guessing an API (`node_modules/effect/`).
- **Services** are `Context.Service` classes; errors are `Schema.TaggedError` classes, yielded directly; entities are branded `Schema.Class`es; anything crossing a boundary is decoded with `Schema`.
- **Absence is `Option`**, never `T | null` / `T | undefined` (lint-enforced). An options-object member is `readonly x?: T`; an optional parameter `x?: T`. Vendor wire schemas keep native optionals and are mapped at the edge.
- **Money is exact.** Never a `number` for an amount, quantity, price or rate: use core's `Decimal`, `Quantity`, `Percentage`, `Rate` and `Money`, and round only with a `RoundingPolicy`. (The payments `Money` carries integer minor units, as provider wire formats do.)
- **Exports** follow Effect v4's layout: one PascalCase module per file (`src/Money.ts`), importable through its own subpath (`./Money`), and re-exported from `index.ts` as a namespace (`export * as Money from "./Money.js"`). A family of modules whose names would collide at the root (`src/payments/`) is one nested namespace instead, reached through its barrel (`Payments.Customer`, from `./Payments` or the root), with no subpath per module. A domain module is a directory (`src/party/`) with a barrel, `./party`, and a subpath for each of its files (`./party/Parties`); it is never re-exported from the root, so that a consumer loads, and installs the peers of, only the modules it uses. Files that need an optional peer the rest of their module does not (`./JsonApi`, `./party/HttpApi`), `./Testing`, `./PaymentsInternal`, `./ProviderInternal` and `./sql/StorageInternal` stay out of the barrels.
- **Imports**: Effect modules as namespaces by subpath, with the lint's aliases (`Arr`, `P`, `R`, `Str`, `Eq`, `Bool`). Relative imports in `src/` end in `.js`; inside core, one module imports another by relative path, never by the package's name.
- **Lint** findings are fixed in code. A rule is relaxed only in `vite.config.ts`, scoped and with its reason.
- **Comments.** A file-level comment only when it gives real context, in under 50 words. Doc comments where they help someone reading IntelliSense, adding to the signature rather than restating it (docgen requires them on exports, and runs every example: make it complete and hermetic). Inline comments only for what the code can't say. Don't reference issues, PRs or CI runs in comments.
- **Tests** follow the shared [testing policy](https://github.com/thomasfosterau/create/blob/trunk/docs/testing.md): they check logic (edge cases, regressions, complex behaviour), never what the type system or a lint enforces. Use `@effect/vitest` (`it.effect`, `layer(...)`) with `describe` / `expect` from `vite-plus/test`; never run an Effect in a test body. No test reaches a live vendor account.
- **Generated code**: the Stripe resource modules are written by `vp run --filter ./packages/stripe generate:resources`; never edit them by hand.

## Before pushing

Run `vp run ci`, or the gates one at a time:

1. `vp check`, and `vp run changesets:check`
2. `vp run check`
3. `vp run --filter './packages/*' test:coverage`, and `vp run --filter './examples/*' test:unit`
4. `vp run -r build`
5. `vp run docgen`
6. `vp run new-module:check`, when you change the scaffolding, a root config or a module's layout
7. `pnpm audit --audit-level high` (network)

Say in the PR body which gates couldn't run. CI ([ci.yml](../.github/workflows/ci.yml)) runs `vp run ci` on Node `lts` and `vp run ci:node` (tests and builds) on `latest`, with no secrets. Its `postgres` job runs `vp run -r test:pg` against a throwaway Postgres 18; run it locally when you change SQL, with `EFFECT_BIZ_PG_URL` set to a scratch database (the suites drop and recreate their tables). [devcontainer.yml](../.github/workflows/devcontainer.yml) builds the dev container when its inputs change. Workflows pin each action to a full commit SHA with its version in a comment (`uses: actions/checkout@<sha> # v7.0.1`); Dependabot updates both. `uvx zizmor --offline .github` audits the workflows.

## Changesets

Every change to a published package's behaviour carries a changeset (`vp exec changeset`); docs-, CI- and tooling-only changes need none. A doc-comment change that reaches the emitted `.d.ts` is a `patch`. Name only published packages: a private one, such as `effect-biz-orm`, carries no changeset, and `vp run changesets:check` fails on one that does. All packages version together (one `fixed` group). Never version or publish by hand: the Release workflow opens the "Version Packages" PR, the owner merges it, and the workflow builds, publishes and tags in separate jobs. `vp run release:dry-run` shows what it would publish ([PUBLISHING.md](PUBLISHING.md)).

## Dependencies

Dependabot ([dependabot.yml](../.github/dependabot.yml)) opens `@thomasfosterau/*` updates daily and every other update weekly, on Wednesday morning Melbourne time: the named runtime sets (`effect` and the like) each in one PR, and every other development dependency in the single `toolchain` group. Security updates skip the schedule and open as soon as an advisory lands, one PR each. Vite+ selects Node.js from `.node-version` (`lts/*`: Dependabot fails on a plain `lts`, and Vite+ ignores it) and pnpm from `packageManager`; pnpm's own switching is off (`runtimeOnFail` / `pmOnFail`), so one version of each is installed and used. `packageManager` also pins pnpm with the SHA-512 of its `pnpm` npm tarball, and Vite+ fails on a mismatch. From pnpm 12 the executable is in the `@pnpm/exe.*` platform package, which the pin does not cover: Vite+ checks that against the registry's `dist.integrity`. After changing the version, print the new pin with `vp pm view pnpm@<v> dist.integrity | cut -d- -f2 | base64 -d | od -An -v -tx1 | tr -d ' \n'` and write it as `pnpm@<v>+sha512.<hex>`.

Every external version is in the `pnpm-workspace.yaml` catalog. After editing it, run `vp install` and commit `pnpm-lock.yaml`. Dependabot groups the sets that must move together, but can't make these moves: make them in a PR from a new branch started from its PR's head (never push to a `dependabot/*` branch, which stops it rebasing), and Dependabot closes its own PR once yours merges.

- **Toolchain** (`vite-plus`): `vp dlx --package=vite-plus@<v> vp migrate --no-interactive` re-pins `vite` and `vitest`; drop any `minimumReleaseAgeExclude` entries it adds, and bump the Dev Container image tag. `typescript` / `@typescript/native` move only with an `@effect/tsgo` that supports them.
- **effect-orm** (`@thomasfosterau/effect-orm`, `-pg`, `-sqlite`): one exact version of the three. A migration's checksum is of the SQL they render, so an upgrade that changes the snapshots in `packages/orm/tests/Migrations.test.ts` would stop every migrated database from migrating: don't update the snapshots, keep the SQL.
- **Distilled**: regenerate the Stripe resource modules (`generate:resources`) and move `stripe` and `DISTILLED_API_VERSION` to the new Stripe API version; the tests fail until all three agree.

## Adding a module

```sh
node scripts/new-module.ts <name> "<description>" --entity <Entity>
```

Business features are directories of core, not packages, and core holds no state: what stores a module is a directory of `packages/orm`. The script creates `packages/core/src/<name>/` with one entity, its events and the service that providers implement, and `packages/orm/src/<name>/` with the provider that stores it, each with its test and its guide (`docs/<name>/`, `docs/orm/<name>.md`); adds the module to the READMEs' tables, both packages' `exports` and `.fallowrc.json` (a boundary zone and rules); and prints what is left to do. It is safe to run again. `vp run new-module:check` runs it in a copy of the workspace and the gates over the result: when a module needs a new file or list entry, add it to the script.

Mount a finished module in the [example host](../examples/host/README.md#adding-a-module).

A separate package is for what core must not depend on: a vendor's SDK, or storage. It is named for that (`@thomasfosterau/effect-biz-stripe`, in `packages/stripe`; `@thomasfosterau/effect-biz-orm`, in `packages/orm`). Adding one is the owner's decision. It joins the lists of packages in `vite.config.ts`, `tsconfig.json`, `tests/dist-consumer`, `.fallowrc.json` and the root README.
