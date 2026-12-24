# @thomasfosterau/effect-biz-workflow

Durable workflows: the engine on the host's database, workflows that run for a tenant, and the approvals engine. Guide: [`docs/workflow/`](../../docs/workflow/).

## Boundary

Imports only core, the SQL package (from `./Engine` and `./Sql` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (a required peer: the approvals authorise their own commands). Never the party package: an approver is an `./Account`. A module's own workflows live in that module, not here. The approvals know a document by its kind and id, and nothing of what it is; notifying people is the host's. A workflow for Cloudflare Workers needs Effect's Durable Object engine, which the host wires.

## Invariants

- **Private until the owner publishes it** (`"private": true`, no changesets). Never remove `private` in a feature PR ([PUBLISHING.md → A new package](../../docs/PUBLISHING.md#a-new-package)).
- **Only `./Engine` knows which engine it is.** Everything else needs the `WorkflowEngine` service, and `tests/engineSuite.ts` runs on each engine: a new behaviour joins it.
- **A payload carries ids**, and no name or other personal data: it is stored for as long as the engine keeps the execution.
- **An execution's id has the tenant in it** (`TenantWorkflow.make`), so two tenants never share one.
- **A workflow starts from an event**, through `WorkflowSubscriber.start`, never from an HTTP or RPC handler.
- **A subscriber gives the engine its construction's context, not the handler's.** The in-memory engine runs a workflow in the context of whoever starts or wakes it, and the handler's transaction is over by then: writes staged into it are lost.
- **`Step.once` commits its mark with its writes**, in one unit of work.
- **The engine's tables are Effect's**, with Effect's migrations: don't copy their DDL into a `Migrator` module.
- **A request is right without its workflow.** Every decision is a command on the request; the workflow only waits and escalates, and an `Escalate` that comes late changes nothing.
- **A document is never approved by default**: no policy, no rule that fits, or a step with nobody is refused.
- **Whoever asks never answers**, unless the policy says so: check it on every new way of becoming an approver (steps, escalations, delegates, reassignments).
- **`Approvals.request` is on no HTTP or RPC surface**, as its attributes decide who has to approve. Every other command added to a service is added to both `./HttpApi` and `./Rpc`, which stay out of the root.
- **A request keeps its steps**: a policy's change never reaches one that waits.
- **`waitingOn` decides the inbox.** `./Sql` writes it to `approval_waiting` in the request's own batch.
- **Events carry no comment**: it is personal data, and the outbox is stored elsewhere.

## Terms

- **Workflow** — a process that outlives the request and the server that started it.
- **Execution** — one run of a workflow, from start to end, however often it is resumed.
- **Scope** — the tenant, company, actor and event an execution runs for.
- **Step** — an activity whose writes commit once.
- **Signal** — an event's news for an execution that waits for it.
- **Policy** — who approves a company's documents of one type; its first rule that fits counts.
- **Request** — a document that waits for approval, or did.
- **Step** (of a request) — one of the approvals it needs, given by any or all of its approvers.
- **Escalation** — more approvers for a step that took too long.
- **Delegate** — somebody who answers for an approver who is away.
