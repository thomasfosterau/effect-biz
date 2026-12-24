# @thomasfosterau/effect-biz-workflow

Durable workflows: the engine on the host's database, and workflows that run for a tenant. Guide: [`docs/workflow/`](../../docs/workflow/).

## Boundary

Imports only core and the SQL package (from `./Engine` alone). A module's own workflows live in that module, not here. A workflow for Cloudflare Workers needs Effect's Durable Object engine, which the host wires.

## Invariants

- **Private until the owner publishes it** (`"private": true`, no changesets). Never remove `private` in a feature PR ([PUBLISHING.md → A new package](../../docs/PUBLISHING.md#a-new-package)).
- **Only `./Engine` knows which engine it is.** Everything else needs the `WorkflowEngine` service, and `tests/engineSuite.ts` runs on each engine: a new behaviour joins it.
- **A payload carries ids**, and no name or other personal data: it is stored for as long as the engine keeps the execution.
- **An execution's id has the tenant in it** (`TenantWorkflow.make`), so two tenants never share one.
- **A workflow starts from an event**, through `WorkflowSubscriber.start`, never from an HTTP or RPC handler.
- **A subscriber gives the engine its construction's context, not the handler's.** The in-memory engine runs a workflow in the context of whoever starts or wakes it, and the handler's transaction is over by then: writes staged into it are lost.
- **`Step.once` commits its mark with its writes**, in one unit of work.
- **The engine's tables are Effect's**, with Effect's migrations: don't copy their DDL into a `Migrator` module.

## Terms

- **Workflow** — a process that outlives the request and the server that started it.
- **Execution** — one run of a workflow, from start to end, however often it is resumed.
- **Scope** — the tenant, company, actor and event an execution runs for.
- **Step** — an activity whose writes commit once.
- **Signal** — an event's news for an execution that waits for it.
