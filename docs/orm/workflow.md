# Approvals and durable workflows, in your database

`@thomasfosterau/effect-biz-orm/workflow/Workflow` is a provider of [approvals](../workflow/approvals.md): it keeps a company's policies, the requests that wait and the delegations in Postgres, SQLite or Cloudflare D1, and what each process of a [process manager](../workflow/processes.md) did. Beside it is the durable [engine](../workflow/workflows.md#engines), on Postgres and SQLite, which runs any [workflow](../workflow/workflows.md).

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that approvals need.

## Example

`Workflow.layer` provides every service, over the tables that `Workflow.module` makes. The program is the [guide to approvals](../workflow/approvals.md#an-order-that-needs-approval)'s own, which knows nothing of either:

```ts
import { Duration, Effect, Layer, Schedule } from "effect";
import { WorkflowEngine } from "effect/workflow";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as ApprovalWorkflow from "@thomasfosterau/effect-biz-orm/workflow/ApprovalWorkflow";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";

const user = (id: string) => ({ type: "User", id });
const AUD = Currency.make("AUD");

const as =
  (id: string) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", id)),
    );

const program = Effect.gen(function* () {
  const policies = yield* ApprovalPolicies.ApprovalPolicies;
  const approvals = yield* Approvals.Approvals;

  yield* policies
    .create({
      documentType: "PurchaseOrder",
      rules: [
        {
          name: "small",
          when: { amount: { currency: AUD, below: Decimal.make("1000") } },
          steps: [], // approved at once
        },
        {
          name: "the rest",
          steps: [
            {
              name: "Manager",
              approvers: { kind: "manager" },
              escalation: { after: Duration.millis(20), to: [user("cfo")] }, // days, in life
            },
            {
              name: "Board",
              approvers: { kind: "accounts", mode: "all", accounts: [user("ana"), user("lee")] },
            },
          ],
        },
      ],
    })
    .pipe(as("admin"));

  // The purchasing module does this in the command that submits the order.
  const { id } = yield* approvals
    .request({
      document: { entityKind: "PurchaseOrder", entityId: "PO-7" },
      attributes: { amount: Money.make(Decimal.make("2500"), AUD) },
    })
    .pipe(as("sam"));

  yield* Dispatcher.drain; // the relay of `Dispatcher.layer` does this in a host
  // Sam's manager does not answer, so the request reaches the CFO.
  yield* approvals.pending().pipe(
    as("cfo"),
    Effect.repeat({
      until: ({ items }) => items.length > 0,
      schedule: Schedule.spaced("20 millis"),
    }),
  );
  yield* approvals.approve(id).pipe(as("cfo"));
  yield* approvals.approve(id).pipe(as("ana"));
  const { status, history } = yield* approvals.approve(id).pipe(as("lee"));
  return [status, ...history.map(({ action, by }) => `${action} by ${by.id}`)];
});

// The tables, made before the relay below looks for events in them.
const tables = Layer.effectDiscard(Migrator.run([Foundation.module, Workflow.module]));

const services = Workflow.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      OrgChart.layerStatic({
        managers: [{ account: user("sam"), manager: user("kim") }],
        heads: {},
      }),
      Authorization.layerPermissive, // allows everything: give your own policies instead
      EventRecorder.layer,
    ),
  ),
  Layer.provideMerge(
    Layer.merge(
      SqlOutbox.layer(),
      WorkflowEngine.layerMemory, // `Engine.layer()` in production
    ),
  ),
  Layer.provideMerge(tables),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Id.layer),
);

const layer = Layer.merge(
  ApprovalWorkflow.layer,
  Dispatcher.layerOnDemand(ApprovalWorkflow.subscribers), // `Dispatcher.layer` in a host
).pipe(Layer.provideMerge(services));

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
  ),
).then(console.log); // [ "approved", "requested by sam", "escalated by approvals", "approved by cfo", "approved by ana", "approved by lee" ]
```

Run the migrations with those of the host's other modules, before anything asks for an approval ([Migrations](../sql/migrations.md)).

## Escalation

`./workflow/ApprovalWorkflow` adds approvers to a step that has waited too long. Give `ApprovalWorkflow.layer` an engine, which is `Engine.layer()` of `./workflow/Engine` in production, and `ApprovalWorkflow.subscribers` to the host's `Dispatcher.layer`. Without them a step waits for its own approvers only. That is so on Cloudflare D1, where `Engine.layer()` is refused.

## How it is kept

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `approval_policies` | One row for each company and type of document, with the rules as JSON. |
| `approval_requests` | One row for each request, with its steps and history as JSON. |
| `approval_waiting` | Who each request waits for, which the inbox is read from. |
| `approval_delegations` | One row for each delegation. |
| `workflow_processes` | One row for each process, with what it waits for and its history as JSON. |

A request and who it waits for are written in the same transaction, so an inbox never disagrees with a request. An index lets a document have one request that waits. What a process says it did commits with what it did. The engine's own tables, the others named `effect_biz_workflow_…`, are Effect's, and it [makes them as it starts](../workflow/workflows.md#engines).
