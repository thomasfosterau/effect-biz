# AGENTS.md

Read [README.md](README.md) and [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) first; [docs/architecture.md](docs/architecture.md) records the owner's design decisions, and each package's and domain module's `AGENTS.md` its boundary and invariants.

- **Pull requests and issues.** You may open pull requests in this repository. Work you spot outside your change goes in an issue; file it and move on. Use the GitHub MCP tools or `gh`, whichever is available.
- **Effect idioms.** Prefer Effect v4's own modules to hand-rolled code; read `node_modules/effect/` rather than guessing an API.
- **Payments are security-sensitive.** No secret (an API key, a webhook signing secret) or personal data in an error message, a log line or a test fixture, and no test against a live vendor account.
- **Money is exact.** Never a JavaScript `number` for an amount, quantity, price or rate.
- **Don't hand-edit the Stripe resource modules** (`packages/stripe/src/<Resource>.ts`): they are generated, and a test fails when they differ from the generator's output.
- **`vp run docgen` runs every example**, in doc comments, READMEs and the guides in `docs/`, against `dist/`: each must be complete and hermetic.
- **A domain module is a directory of core**, not a package, and starts with `node scripts/new-module.ts` ([Adding a module](docs/CONTRIBUTING.md#adding-a-module)), never by hand or by copying another. Its boundary and invariants are in `packages/core/src/<module>/AGENTS.md`.
- **Publish only through the Release workflow** ([docs/PUBLISHING.md](docs/PUBLISHING.md)). Release-path registry calls go through `vp pm`, never `npm` / `pnpm` directly.
- **`"sideEffects": false`** is a claim about `dist/`: no top-level statements with effects.

## Git hooks

- **`VP_GIT_HOOKS=0` is the recommended way to skip Git hooks.** Use it only when a hook fails for a reason unrelated to the changes being made or committed, such as a sandbox or tooling failure. If a hook fails because of those changes, fix the changes and rerun the hook instead of skipping it.

## Tests

Follow the shared [testing policy](https://github.com/thomasfosterau/create/blob/trunk/docs/testing.md): lints and type checks first; unit tests only for what they can't check, and never trivial; integration tests with mocked collaborators before end-to-end tests. Say in the PR which level a new test belongs to.

## Pull requests

- **Write the PR body with the `pr` skill** from Matt Pocock's skills (`mattpocock-skills:pr`), filling in the repository's pull request template where there is one.
- **Size PRs by judgment, not rules.** Fewer PRs are better: each one costs a CI run and can conflict with others, so don't slice a change into many small PRs. But don't hold back work that's ready to merge while a small remaining piece is finished: open it, and follow up. Keep each PR reviewable. An issue or a thread can take one PR or several, and one PR can cover several issues; do what makes sense.
- **Resolve merge conflicts before you hand a PR over.** Rebase onto `origin/trunk` and push; a PR that conflicts with `trunk` isn't finished.
- **Mark the PR ready for review before CI runs.** As soon as the initial implementation is pushed, undraft the PR — do not wait for CI to finish, for reviews, or for the owner to do it.
- **Watch the PR through to merge.** Monitor CI runs and review activity without being prompted. Fix CI failures, resolve merge conflicts, and address review findings yourself. The task is not done until the PR is merged or explicitly closed; do not stop at "opened a draft and waited."
- **Identify yourself as an agent.** End every PR body and issue you open with a footer line: `— Opened by <agent name> (AI agent)`.

## Fallow

The `fallow` agent skill is linked into `.claude/skills/` and `.agents/skills/` from the installed `fallow` package after `vp install`; repository-specific rules (the pre-commit audit, tracing before deleting) are in docs/CONTRIBUTING.md.
