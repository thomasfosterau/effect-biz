import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Delegation from "@thomasfosterau/effect-biz/workflow/Delegation";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Workflow from "../../src/workflow/Workflow.ts";
import type { Database } from "../databases.ts";
import { as, order, user } from "../../../core/tests/workflow/fixtures.ts";

export {
  as,
  aud,
  company,
  managerStep,
  order,
  step,
  tenant,
  user,
} from "../../../core/tests/workflow/fixtures.ts";

export const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

/** Sam reports to Kim, who heads sales and reports to Max. */
const chart = OrgChart.layerStatic({
  managers: [
    { account: user("sam"), manager: user("kim") },
    { account: user("kim"), manager: user("max") },
  ],
  heads: { sales: user("kim") },
});

const { eq, isType } = Auth.Policy;

/** Ana does everything. Anybody asks, decides and delegates for themselves. */
const policies = [
  ...Array.map([ApprovalPolicy.ENTITY, ApprovalRequest.ENTITY, Delegation.ENTITY], (type) =>
    Auth.Policy.permit({
      id: `ana-manages-${type}`,
      principal: eq(Auth.Entity.ref("User", "ana")),
      resource: isType(type),
    }),
  ),
  ...Array.map(["request", "read", "list", "decide"] as const, (verb) =>
    Auth.Policy.permit({
      id: `anybody-${verb}`,
      principal: isType("User"),
      action: eq(Auth.Entity.ref("Action", Approvals.actions.action(verb))),
      resource: isType(ApprovalRequest.ENTITY),
    }),
  ),
  Auth.Policy.permit({
    id: "anybody-delegates",
    principal: isType("User"),
    action: eq(Auth.Entity.ref("Action", Delegations.actions.action("delegate"))),
    resource: isType(Delegation.ENTITY),
  }),
];

const model = Authorization.model({
  principals: ["User", "System"],
  catalogues: [ApprovalPolicies.actions, Approvals.actions, Delegations.actions],
});

/** Where a suite keeps its data. */
export type Stores = Database | Subscriber.Inbox | Outbox.Outbox;

/** The approvals' services over `stores`, with everything beneath them exposed. */
export const servicesOver = <Beneath, E, R>(stores: Layer.Layer<Stores | Beneath, E, R>) =>
  Workflow.layer.pipe(
    Layer.provideMerge(Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model }))),
    Layer.provideMerge(Layer.merge(EventRecorder.layer, chart)),
    Layer.provideMerge(stores),
    Layer.provideMerge(Id.layer),
  );

/** Sets the company's policy for purchase orders. */
export const policyOf = (
  rules: ApprovalPolicy.CreateInput["rules"],
  rest: Pick<ApprovalPolicy.CreateInput, "allowsSelfApproval"> = {},
) =>
  ApprovalPolicies.ApprovalPolicies.use((service) =>
    service.create({ documentType: "PurchaseOrder", rules, ...rest }),
  ).pipe(as("ana"));

/** A policy with one rule, which is for everything. */
export const stepsFor = (...steps: ReadonlyArray<ApprovalPolicy.Step>) =>
  policyOf([{ name: "all", steps }]);

/** Submits a purchase order as a user. */
export const submit = (by: string, entityId: string, attributes: ApprovalPolicy.Attributes = {}) =>
  Approvals.Approvals.use((service) =>
    service.request({ document: order(entityId), attributes }),
  ).pipe(as(by));

export const approve = (by: string, id: ApprovalRequest.RequestId, comment?: string) =>
  Approvals.Approvals.use((service) =>
    service.approve(id, comment === undefined ? {} : { comment }),
  ).pipe(as(by));

/** The documents that wait for a user. */
export const inbox = (id: string) =>
  Effect.map(
    Approvals.Approvals.use((service) => service.pending()),
    ({ items }) => Array.map(items, ({ document }) => document.entityId),
  ).pipe(as(id));

const isRule = Schema.is(BizError.BusinessRuleViolation);

/** The code of the rule a call breaks, or else what it is refused with. */
export const refusal = <A, R>(call: Effect.Effect<A, BizError.BizError, R>) =>
  Effect.match(call, {
    onSuccess: () => "Accepted",
    onFailure: (error) => (isRule(error) ? error.code : error._tag),
  });

/** What a request's history says: what was done, by whom, at which step and for whom. */
export const story = ({ history }: ApprovalRequest.Request) =>
  Array.map(history, ({ action, by, step: at, onBehalfOf, to }) =>
    Array.join(
      [
        action,
        `by ${by.id}`,
        ...Array.map(Option.toArray(at), (index) => `at ${index}`),
        ...Array.map(onBehalfOf, ({ id }) => `for ${id}`),
        ...Array.map(to, ({ id }) => `to ${id}`),
      ],
      " ",
    ),
  );

const eventTypes = Array.map(
  [
    ApprovalEvent.Requested,
    ApprovalEvent.Given,
    ApprovalEvent.StepApproved,
    ApprovalEvent.Approved,
    ApprovalEvent.Rejected,
    ApprovalEvent.Withdrawn,
    ApprovalEvent.Escalated,
    ApprovalEvent.Reassigned,
    ApprovalEvent.PolicyCreated,
    ApprovalEvent.PolicyUpdated,
    ApprovalEvent.PolicyArchived,
    ApprovalEvent.PolicyRestored,
    ApprovalEvent.Delegated,
    ApprovalEvent.DelegationEnded,
  ],
  ({ type }) => type,
);

/** Every event of the approvals recorded since the last call, an aggregate's next only once its last is dispatched. */
export const takeEvents = Effect.fn("takeEvents")(function* (): Effect.fn.Return<
  ReadonlyArray<DomainEvent.Envelope>,
  BizError.Unavailable,
  Outbox.Outbox
> {
  const outbox = yield* Outbox.Outbox;
  const claims = yield* outbox.claimBatch({
    owner: "test",
    subscriptions: [{ name: "test", types: eventTypes }],
    limit: 500,
    leaseFor: "1 minute",
  });
  if (!Array.isReadonlyArrayNonEmpty(claims)) return [];
  yield* Effect.forEach(claims, outbox.markDispatched, { concurrency: 1, discard: true });

  return Array.appendAll(
    Array.map(claims, ({ envelope }) => envelope),
    yield* takeEvents(),
  );
});
