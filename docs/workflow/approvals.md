# Approvals

A purchase order over a limit, a week of leave, a payment: somebody has to say yes first. This module keeps the rules for that, the requests that wait and who decided what, for a document of any module.

## The parts

- An **`ApprovalPolicy.Policy`** says who approves a company's documents of one type. `ApprovalPolicies` writes it.
- An **`ApprovalRequest.Request`** is one document that waits, with its steps and its history. `Approvals` submits it and answers it.
- A **`Delegation.Delegation`** lets somebody answer for an approver who is away. `Delegations` writes it.
- The **`OrgChart`** port says who manages whom.
- **`ApprovalWorkflow`** escalates a step that takes too long.

## An order that needs approval

```ts
import { Duration, Effect, Layer } from "effect";
import { WorkflowEngine } from "effect/workflow";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as ApprovalPolicyRepository from "@thomasfosterau/effect-biz/workflow/ApprovalPolicyRepository";
import * as ApprovalRequestRepository from "@thomasfosterau/effect-biz/workflow/ApprovalRequestRepository";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as ApprovalWorkflow from "@thomasfosterau/effect-biz/workflow/ApprovalWorkflow";
import * as DelegationRepository from "@thomasfosterau/effect-biz/workflow/DelegationRepository";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";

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
  yield* Effect.sleep("200 millis"); // Sam's manager does not answer
  yield* approvals.approve(id).pipe(as("cfo"));
  yield* approvals.approve(id).pipe(as("ana"));
  const { status, history } = yield* approvals.approve(id).pipe(as("lee"));
  return [status, ...history.map(({ action, by }) => `${action} by ${by.id}`)];
});

const services = Layer.mergeAll(ApprovalPolicies.layer, Approvals.layer).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      ApprovalPolicyRepository.layerMemory, // `Sql.layer` for all three in production
      ApprovalRequestRepository.layerMemory,
      DelegationRepository.layerMemory,
      OrgChart.layerStatic({
        managers: [{ account: user("sam"), manager: user("kim") }],
        heads: {},
      }),
      Authorization.layerPermissive, // allows everything: give your own policies instead
      EventRecorder.layer,
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      WorkflowEngine.layerMemory, // `Engine.layer()` in production
      Subscriber.layerInboxMemory,
      UnitOfWork.layerMemory,
      Outbox.layerMemory,
      Id.layer,
    ),
  ),
);

const layer = Layer.merge(
  ApprovalWorkflow.layer,
  Dispatcher.layerOnDemand(ApprovalWorkflow.subscribers),
).pipe(Layer.provideMerge(services));

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
  ),
).then(console.log); // [ "approved", "requested by sam", "escalated by approvals", "approved by cfo", "approved by ana", "approved by lee" ]
```

## Policies

A company has one policy for each type of document. Its rules are read in order, and **the first that fits is the only one that counts**. End with a rule without conditions, for what you did not think of: a document that no rule fits is refused (`approval.no-rule`), and so is one without a policy (`approval.no-policy`). Neither is ever approved by default.

A rule's `when` can ask for an amount, a department, a cost centre, a role of whoever asks, and a product category. All its conditions must hold, and any one value of a list will do.

- An amount fits from `from` up to, but not including, `below`. It is compared by its size, so a credit of 5,000 needs what an order of 5,000 does.
- Amounts are never converted. One in another currency fits no rule with an amount, and goes on to the rules after it.

A rule with no steps approves the document at once.

A change of a policy is for the requests made after it. Those that wait keep the steps they were made with.

## Steps

The steps of a rule follow each other. Each is given by:

- `accounts`, with `mode: "any"` when one of them is enough, or `"all"`;
- `manager`, whoever the requester reports to;
- `department-head`, the head of the document's department. When the head asks, it is the head's own manager.

Managers and heads are looked up in the `OrgChart` when the document is submitted. [HR](../orm/hr.md#approvals-by-manager) answers it from your employees. Otherwise, implement that port over your own directory, or use `OrgChart.layerStatic` or `OrgChart.layerEmpty`.

One rejection ends the request, whoever else it waits for.

## Who may answer

The `Authorizer` says who may `decide` at all. Beyond that, the request has to wait for the caller, or for somebody who has delegated to them. Being an administrator is not enough.

**Nobody approves what they asked for**, unless the policy sets `allowsSelfApproval`. The requester is left out of each step, and out of its escalation. A step that has nobody else is refused when the document is submitted (`approval.no-approver`). The requester can't get in as a delegate or by a reassignment either.

- **Delegate** when somebody is away: `Delegations.create({ to, startsAt, endsAt })`. The history says who answered and for whom. The approver may still answer too, and a delegate can't delegate on.
- **Reassign** one request: `Approvals.reassign(id, { from, to })`. An approver may give away their own part. Another's takes the `reassign` action.

## Escalation

A step's `escalation` adds approvers when it has waited `after` long. Any one of them is then enough, even for a step that needs all of its own approvers, who may still answer.

It needs the workflow: `ApprovalWorkflow.layer` on an [engine](workflows.md#engines), and `ApprovalWorkflow.subscribers` in the host's `Dispatcher.layer`. Everything else works without them. On Cloudflare D1, where the engine can't run, a step waits for its own approvers only.

## In the module that owns the document

Call `Approvals.request` in the command that submits the document, inside its unit of work, so that both are stored or neither is. It is on no HTTP or RPC surface: whoever could say what the amount is could say one that needs nobody.

Then subscribe to the answer (`./ApprovalEvent`), and read `document` for which one it is:

| Event                                       | When                                               |
| ------------------------------------------- | -------------------------------------------------- |
| `approval.requested`                        | The document was submitted. `to` is who to tell    |
| `approval.given`                            | An approver answered yes                           |
| `approval.step-approved`                    | A step is done. `to` is who the next one waits for |
| `approval.escalated`, `approval.reassigned` | Others may answer now. `to` is who                 |
| `approval.approved`                         | The document may go on                             |
| `approval.rejected`, `approval.withdrawn`   | It may not                                         |

An approval is of what the document was when it was submitted. When it changes, withdraw the request and submit the document again. While it waits it can't be submitted twice (`approval.already-pending`).

## History

A request's `history` has every answer, in order: who, when, at which step, for whom, and what they wrote. `Approvals.find({ document })` gives all of a document's requests. A comment is personal data, and stays out of the events.

## Storage and APIs

`./Sql` has the tables, as the module `approvals`, and the repositories over them for Postgres, SQLite and D1. Add `Sql.module` to `Migrator.run`, after `Foundation.module`.

`./HttpApi` (JSON:API, with the optional peer `@thomasfosterau/effect-jsonapi`) and `./Rpc` serve the policies, the caller's inbox (`pending`), the answers and the delegations.
