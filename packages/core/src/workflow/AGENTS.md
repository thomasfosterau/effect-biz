# `@thomasfosterau/effect-biz/workflow`

Durable workflows that run for a tenant, process managers on them, and the approvals engine. Guide: [`docs/workflow/`](../../../../docs/workflow/). The engine on the host's database, and the approvals' storage and escalation, are in [`packages/orm`](../../../orm/AGENTS.md).

## Boundary

Imports only core, effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the approvals authorise their own commands). Never the party module: an approver is an `./Account`. A module's own workflows live in that module, not here; a process that spans modules lives in the host. The approvals know a document by its kind and id, and nothing of what it is; notifying people is the host's. A workflow for Cloudflare Workers needs Effect's Durable Object engine, which the host wires.

## Invariants

- **Nothing here knows which engine it is.** Everything needs the `WorkflowEngine` service, and `packages/core/tests/workflow/engineSuite.ts` runs on each engine: a new behaviour joins it.
- **A payload carries ids**, and no name or other personal data: it is stored for as long as the engine keeps the execution.
- **An execution's id has the tenant in it** (`TenantWorkflow.make`), so two tenants never share one.
- **A workflow starts from an event**, through `WorkflowSubscriber.start`, never from an HTTP or RPC handler.
- **A subscriber gives the engine its construction's context, not the handler's.** The in-memory engine runs a workflow in the context of whoever starts or wakes it, and the handler's transaction is over by then: writes staged into it are lost.
- **`Step.once` commits its mark with its writes**, in one unit of work.
- **A process's history commits with the step it tells of** (`ProcessManager`, over `ProcessLog`), and has ids, names and error tags only.
- **Only a failed or interrupted process is undone.** The engine also runs finalizers of a run it replaces, with a success: act on a failure alone in them, and record the good end in the body.
- **Every wait of a process has an end**: `waitFor` has no form without a time.
- **`processSuite.ts` runs on each engine**, over the order-to-cash process of `orderToCash.ts`.
- **A request is right without its workflow.** Every decision is a command on the request; the workflow only waits and escalates, and an `Escalate` that comes late changes nothing.
- **A document is never approved by default**: no policy, no rule that fits, or a step with nobody is refused.
- **Whoever asks never answers**, unless the policy says so: check it on every new way of becoming an approver (steps, escalations, delegates, reassignments).
- **`Approvals.request` is on no HTTP or RPC surface**, as its attributes decide who has to approve. Every other command added to a service is added to both `./HttpApi` and `./Rpc`, which stay out of the root.
- **A request keeps its steps**: a policy's change never reaches one that waits.
- **`waitingOn` decides the inbox**, whatever the provider keeps of it.
- **Events carry no comment**: it is personal data, and the outbox is stored elsewhere.

## Terms

- **Workflow** — a process that outlives the request and the server that started it.
- **Execution** — one run of a workflow, from start to end, however often it is resumed.
- **Scope** — the tenant, company, actor and event an execution runs for.
- **Step** — an activity whose writes commit once.
- **Signal** — an event's news for an execution that waits for it.
- **Process manager** — a declared process that spans modules: what starts it, what it awaits, its steps and what undoes them.
- **Process** — one run of a process manager, which is about one document.
- **Undo** (compensation) — what reverses a step that committed, once the process can't go on.
- **Policy** — who approves a company's documents of one type; its first rule that fits counts.
- **Request** — a document that waits for approval, or did.
- **Step** (of a request) — one of the approvals it needs, given by any or all of its approvers.
- **Escalation** — more approvers for a step that took too long.
- **Delegate** — somebody who answers for an approver who is away.
