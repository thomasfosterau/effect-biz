import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Account from "../../src/workflow/Account.ts";
import * as ApprovalEvent from "../../src/workflow/ApprovalEvent.ts";
import * as ApprovalPolicies from "../../src/workflow/ApprovalPolicies.ts";
import * as ApprovalPolicy from "../../src/workflow/ApprovalPolicy.ts";
import * as ApprovalPolicyRepository from "../../src/workflow/ApprovalPolicyRepository.ts";
import * as ApprovalRequest from "../../src/workflow/ApprovalRequest.ts";
import * as ApprovalRequestRepository from "../../src/workflow/ApprovalRequestRepository.ts";
import * as Approvals from "../../src/workflow/Approvals.ts";
import * as Delegation from "../../src/workflow/Delegation.ts";
import * as DelegationRepository from "../../src/workflow/DelegationRepository.ts";
import * as Delegations from "../../src/workflow/Delegations.ts";
import * as OrgChart from "../../src/workflow/OrgChart.ts";

export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
export const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");
export const company = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");

export const user = (id: string): Account.Account => ({ type: "User", id });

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
export type Stores =
  | ApprovalPolicyRepository.ApprovalPolicyRepository
  | ApprovalRequestRepository.ApprovalRequestRepository
  | DelegationRepository.DelegationRepository
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | Outbox.Outbox;

/** The approvals' services over `stores`, with everything beneath them exposed. */
export const servicesOver = <Beneath, E, R>(stores: Layer.Layer<Stores | Beneath, E, R>) =>
  Layer.mergeAll(ApprovalPolicies.layer, Approvals.layer, Delegations.layer).pipe(
    Layer.provideMerge(Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model }))),
    Layer.provideMerge(Layer.merge(EventRecorder.layer, chart)),
    Layer.provideMerge(stores),
    Layer.provideMerge(Id.layer),
  );

/** Everything in memory. */
export const storesMemory = Layer.mergeAll(
  ApprovalPolicyRepository.layerMemory,
  ApprovalRequestRepository.layerMemory,
  DelegationRepository.layerMemory,
  Subscriber.layerInboxMemory,
  UnitOfWork.layerMemory,
  Outbox.layerMemory,
);

/** Runs an effect as a user, for the company. */
export const as =
  (id: string, tenantId = tenant) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", id)),
      Tenancy.withCompany(company),
      Tenancy.withTenant(tenantId),
    );

export const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));

export const order = (entityId: string) => ({ entityKind: "PurchaseOrder", entityId });

export const step = (
  name: string,
  mode: ApprovalPolicy.Mode,
  ids: Array.NonEmptyReadonlyArray<string>,
): ApprovalPolicy.Step => ({
  name,
  approvers: { kind: "accounts", mode, accounts: Array.map(ids, user) },
});

export const managerStep: ApprovalPolicy.Step = {
  name: "Manager",
  approvers: { kind: "manager" },
};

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
