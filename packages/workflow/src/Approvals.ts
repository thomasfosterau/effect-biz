/**
 * The approvals service: submitting a document, and answering for it.
 *
 * The module that owns the document calls {@link Service.request} in its own
 * command, with what its rules are about: it is not served over HTTP or RPC,
 * because whoever could name the amount could name one that needs nobody. The
 * module then waits for `./ApprovalEvent`'s `Approved` or `Rejected`.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its events in one unit of
 * work. Being allowed to `decide` is not enough to approve something: the
 * request has to wait for the caller, or for somebody who delegated to them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Account from "./Account.js";
import * as ApprovalEvent from "./ApprovalEvent.js";
import type * as ApprovalPolicies from "./ApprovalPolicies.js";
import * as ApprovalPolicy from "./ApprovalPolicy.js";
import * as ApprovalPolicyRepository from "./ApprovalPolicyRepository.js";
import * as ApprovalRequest from "./ApprovalRequest.js";
import * as ApprovalRequestRepository from "./ApprovalRequestRepository.js";
import * as DelegationRepository from "./DelegationRepository.js";
import * as Commands from "./internal/approvalRequests.js";
import { authorizing, caller, everyPage, refuse, validated } from "./internal/service.js";
import * as OrgChart from "./OrgChart.js";

/**
 * The verbs of {@link actions}. `request` and `decide` are for one's own part
 * in a request; `withdraw` and `reassign` are for anybody's.
 */
export type Verb = "request" | "read" | "list" | "decide" | "withdraw" | "reassign";

/** The actions this service authorises, on `ApprovalRequest::"<id>"` or `ApprovalRequest::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"approval-request", Verb> = Authorization.catalogue({
  resource: "approval-request",
  entityType: ApprovalRequest.ENTITY,
  verbs: ["request", "read", "list", "decide", "withdraw", "reassign"],
});

/** What a list fails with. */
type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** What changing a request gives. */
type Changed = Effect.Effect<
  ApprovalRequest.Request,
  ApprovalPolicies.CommandError,
  ApprovalPolicies.CallContext
>;

/** The approvals service's shape. */
export interface Service {
  /**
   * Submits a document of the current company's for approval, on the caller's
   * behalf. The first rule of its policy that fits says who has to approve;
   * one that asks for nobody approves it at once, so read the `status`.
   *
   * It is refused when no policy or no rule is for the document
   * (`approval.no-policy`, `approval.no-rule`), when it waits for approval
   * already (`approval.already-pending`), and when a step has nobody who may
   * approve it (`approval.no-approver`). Withdraw the request when the
   * document changes, and submit it again.
   */
  readonly request: (
    input: ApprovalRequest.RequestInput,
  ) => Effect.Effect<
    ApprovalRequest.Request,
    ApprovalPolicies.CreateError,
    ApprovalPolicies.CallContext | Tenancy.CompanyContext
  >;
  /** The request with this id. */
  readonly get: (
    id: ApprovalRequest.RequestId,
  ) => Effect.Effect<
    ApprovalRequest.Request,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    ApprovalPolicies.CallContext
  >;
  /** One page of the requests that match. `document` gives a document's, each with its `history`. */
  readonly find: (
    query: ApprovalRequestRepository.RequestQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<ApprovalRequest.Request>, FindError, ApprovalPolicies.CallContext>;
  /**
   * One page of the requests that wait for the caller, or for somebody who
   * has delegated to them, the oldest first. It takes `decide`.
   */
  readonly pending: (
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<ApprovalRequest.Request>, FindError, ApprovalPolicies.CallContext>;
  /**
   * Approves the caller's part of the current step, and that of everybody
   * who has delegated to them. It is refused to an account the step does not
   * wait for (`approval.not-approver`), and to whoever made the request,
   * unless the policy allows it (`approval.self-approval`).
   */
  readonly approve: (
    id: ApprovalRequest.RequestId,
    input?: ApprovalRequest.ApproveInput,
    version?: number,
  ) => Changed;
  /** Rejects the request, which ends it, whoever else it waits for. It is refused as `approve` is. */
  readonly reject: (
    id: ApprovalRequest.RequestId,
    input: ApprovalRequest.RejectInput,
    version?: number,
  ) => Changed;
  /** Takes a request back. It takes `request` for the caller's own, and `withdraw` for another's. */
  readonly withdraw: (id: ApprovalRequest.RequestId, version?: number) => Changed;
  /**
   * Gives an approver's part of the current step to somebody else, and keeps
   * whose it was. It takes `decide` for the caller's own part, and `reassign`
   * for another's. An escalation keeps the time it had.
   */
  readonly reassign: (
    id: ApprovalRequest.RequestId,
    input: ApprovalRequest.ReassignInput,
    version?: number,
  ) => Changed;
}

/**
 * The approvals service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Approvals extends Context.Service<Approvals, Service>()(
  "@effect-biz/workflow/Approvals",
) {}

const dependencies = Effect.all(
  {
    requests: Effect.service(ApprovalRequestRepository.ApprovalRequestRepository),
    policies: Effect.service(ApprovalPolicyRepository.ApprovalPolicyRepository),
    delegations: Effect.service(DelegationRepository.DelegationRepository),
    chart: Effect.service(OrgChart.OrgChart),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

/** What says who approves a step: the document, who asks, and whether they may answer themselves. */
interface Asked {
  readonly requester: Account.Account;
  readonly attributes: ApprovalPolicy.Attributes;
  readonly allowsSelfApproval: boolean;
}

/** Whether an account may not answer, as it is the one that asks. */
const isBarred = ({ requester, allowsSelfApproval }: Asked, account: Account.Account): boolean =>
  !allowsSelfApproval && Eq.equals(account, requester);

const serviceOf = ({
  requests,
  policies,
  delegations,
  chart,
  unitOfWork,
  recorder,
  ids,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  /** The head of the document's department, or who that is when the head asks. */
  const headFor = (asked: Asked) =>
    Option.match(Option.fromUndefinedOr(asked.attributes.department), {
      onNone: () => Effect.succeedNone,
      onSome: (department) =>
        Effect.filterOrElse(
          chart.headOf(department),
          (head) => !Option.exists(head, (each) => isBarred(asked, each)),
          () => chart.managerOf(asked.requester),
        ),
    });

  /** The accounts that a policy's approvers are now, whoever asks left out unless they may answer. */
  const approversOf = (approvers: ApprovalPolicy.Approvers, asked: Asked) =>
    Match.value(approvers).pipe(
      Match.discriminatorsExhaustive("kind")({
        accounts: ({ accounts }) => Effect.succeed<ReadonlyArray<Account.Account>>(accounts),
        manager: () => Effect.map(chart.managerOf(asked.requester), Option.toArray),
        "department-head": () => Effect.map(headFor(asked), Option.toArray),
      }),
      Effect.map(Arr.filter((account) => !isBarred(asked, account))),
    );

  /** A policy's step as a request keeps it, with everybody named. */
  const settle = Effect.fnUntraced(function* (step: ApprovalPolicy.Step, asked: Asked) {
    const approvers = yield* approversOf(step.approvers, asked);
    if (!Arr.isReadonlyArrayNonEmpty(approvers)) {
      return yield* refuse("approval.no-approver", `Nobody may approve the step ${step.name}`);
    }
    return {
      name: step.name,
      mode: step.approvers.kind === "accounts" ? step.approvers.mode : "any",
      assignments: Arr.map(approvers, (approver) => Commands.assign(approver)),
      escalation: Option.flatMap(Option.fromUndefinedOr(step.escalation), ({ after, to }) =>
        Option.map(
          Option.liftPredicate(
            Arr.filter(to, (each) => !isBarred(asked, each)),
            Arr.isArrayNonEmpty,
          ),
          (others) => ({ after, to: others }),
        ),
      ),
      isEscalated: false,
    } satisfies ApprovalRequest.Step;
  });

  /** The policy for a document, and the rule of it that fits. */
  const ruleOf = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    { document, attributes }: ApprovalRequest.RequestInput,
  ) {
    const documentType = document.entityKind;
    const { items } = yield* policies.find({ eq: { companyId, documentType } }, { limit: 1 });
    const policy = yield* Option.match(Arr.head(items), {
      onNone: () => refuse("approval.no-policy", `The company has no policy for ${documentType}`),
      onSome: Effect.succeed,
    });
    const rule = yield* Option.match(ApprovalPolicy.ruleFor(policy.rules, attributes), {
      onNone: () => refuse("approval.no-rule", "No rule of the policy is for this document"),
      onSome: Effect.succeed,
    });
    return { policy, rule };
  });

  /** Records that a request was made, and that it is approved when it needs nobody. */
  const recordRequested = Effect.fnUntraced(function* ({
    id,
    companyId,
    document,
    steps,
    status,
    audit,
  }: ApprovalRequest.Request) {
    const aggregate = { kind: ApprovalRequest.ENTITY, id, version: audit.version };
    const named = { requestId: id, companyId, document };
    const to = Arr.flatMap(Option.toArray(Arr.head(steps)), ({ assignments }) =>
      Arr.map(assignments, ({ approver }) => approver),
    );
    yield* recorder.record(
      ApprovalEvent.Requested.of({ aggregate, payload: { ...named, step: 0, to } }),
    );
    if (status === "approved") {
      yield* recorder.record(
        ApprovalEvent.Approved.of({ aggregate, payload: { ...named, step: Option.none() } }),
      );
    }
  });

  /** Those who have delegated to an account, now. */
  const delegatorsTo = (account: Account.Account, now: DateTime.Utc) =>
    Effect.map(
      everyPage((request) => delegations.find({ to: account, activeAt: now }, request)),
      Arr.map(({ from }) => from),
    );

  /** Runs a request's own command, which the caller has authorised. */
  const execute = (id: ApprovalRequest.RequestId, command: Commands.Command, version?: number) =>
    UnitOfWork.within(unitOfWork, requests.execute(Commands.aggregate, id, command, version)).pipe(
      Effect.provideService(EventRecorder.EventRecorder, recorder),
      Effect.catchTag("AlreadyExists", Effect.die),
    );

  const answer = Effect.fnUntraced(function* (
    id: ApprovalRequest.RequestId,
    given: Pick<Commands.Answer, "outcome" | "comment">,
    version?: number,
  ) {
    yield* authorize("decide", id);
    const by = yield* caller;
    const at = yield* DateTime.now;
    const delegators = yield* delegatorsTo(by, at);
    return yield* execute(id, new Commands.Answer({ ...given, by, at, delegators }), version);
  });

  return {
    request: Effect.fn("Approvals.request")(function* (raw) {
      const input = yield* validated(ApprovalRequest.RequestInput, raw);
      yield* authorize("request", "*");
      const { document, attributes } = input;
      const companyId = yield* Tenancy.currentCompany;
      const by = yield* caller;
      const at = yield* DateTime.now;
      const id = yield* Effect.provideService(
        Id.generate(ApprovalRequest.RequestId),
        Id.IdGenerator,
        ids,
      );
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const waiting = yield* requests.find(
            { document, eq: { status: "pending" } },
            { limit: 1 },
          );
          if (Arr.isReadonlyArrayNonEmpty(waiting.items)) {
            return yield* refuse(
              "approval.already-pending",
              "The document waits for approval already",
            );
          }
          const { policy, rule } = yield* ruleOf(companyId, input);
          const { allowsSelfApproval } = policy;
          const steps = yield* Effect.forEach(
            rule.steps,
            (step) => settle(step, { requester: by, attributes, allowsSelfApproval }),
            { concurrency: 1 },
          );
          const isApproved = !Arr.isReadonlyArrayNonEmpty(steps);
          const requested = Commands.entry(
            { action: "requested", at, by },
            { comment: Option.fromUndefinedOr(input.comment) },
          );
          const request = new ApprovalRequest.Request({
            id,
            companyId,
            document,
            attributes,
            requestedBy: by,
            requestedAt: at,
            policyId: policy.id,
            rule: rule.name,
            allowsSelfApproval,
            steps,
            currentStep: 0,
            status: isApproved ? "approved" : "pending",
            history: isApproved
              ? [
                  requested,
                  Commands.entry({ action: "approved-automatically", at, by: Commands.system }),
                ]
              : [requested],
            audit: yield* Audit.created,
          });
          yield* requests.insert(request).pipe(Effect.catchTag("AlreadyExists", Effect.die));
          yield* recordRequested(request);
          return request;
        }),
      );
    }),
    get: Effect.fn("Approvals.get")(function* (id) {
      yield* authorize("read", id);
      return yield* requests.get(id);
    }),
    find: Effect.fn("Approvals.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* requests.find(query, request);
    }),
    pending: Effect.fn("Approvals.pending")(function* (request) {
      yield* authorize("decide", "*");
      const account = yield* caller;
      const delegators = yield* delegatorsTo(account, yield* DateTime.now);
      return yield* requests.find(
        { waitingOn: [account, ...delegators], sort: [{ field: "requestedAt" }] },
        request,
      );
    }),
    approve: Effect.fn("Approvals.approve")(function* (id, raw = {}, version) {
      const input = yield* validated(ApprovalRequest.ApproveInput, raw);
      const comment = Option.fromUndefinedOr(input.comment);
      return yield* answer(id, { outcome: "approved", comment }, version);
    }),
    reject: Effect.fn("Approvals.reject")(function* (id, raw, version) {
      const { reason } = yield* validated(ApprovalRequest.RejectInput, raw);
      return yield* answer(id, { outcome: "rejected", comment: Option.some(reason) }, version);
    }),
    withdraw: Effect.fn("Approvals.withdraw")(function* (id, version) {
      const by = yield* caller;
      const { requestedBy } = yield* requests.get(id);
      yield* authorize(Eq.equals(requestedBy, by) ? "request" : "withdraw", id);
      return yield* execute(id, new Commands.Withdraw({ by, at: yield* DateTime.now }), version);
    }),
    reassign: Effect.fn("Approvals.reassign")(function* (id, raw, version) {
      const { from, to, comment } = yield* validated(ApprovalRequest.ReassignInput, raw);
      const by = yield* caller;
      yield* authorize(Eq.equals(from, by) ? "decide" : "reassign", id);
      const command = new Commands.Reassign({
        by,
        at: yield* DateTime.now,
        from,
        to,
        comment: Option.fromUndefinedOr(comment),
      });
      return yield* execute(id, command, version);
    }),
  };
};

/**
 * The {@link Approvals} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as ApprovalPolicies from "@thomasfosterau/effect-biz-workflow/ApprovalPolicies";
 * import * as ApprovalPolicyRepository from "@thomasfosterau/effect-biz-workflow/ApprovalPolicyRepository";
 * import * as ApprovalRequestRepository from "@thomasfosterau/effect-biz-workflow/ApprovalRequestRepository";
 * import * as Approvals from "@thomasfosterau/effect-biz-workflow/Approvals";
 * import * as DelegationRepository from "@thomasfosterau/effect-biz-workflow/DelegationRepository";
 * import * as OrgChart from "@thomasfosterau/effect-biz-workflow/OrgChart";
 *
 * const as = (user: string) => <A, E, R>(self: Effect.Effect<A, E, R>) =>
 *   self.pipe(
 *     Authorization.withActor(),
 *     Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
 *   );
 *
 * const program = Effect.gen(function* () {
 *   const policies = yield* ApprovalPolicies.ApprovalPolicies;
 *   const approvals = yield* Approvals.Approvals;
 *   yield* policies
 *     .create({
 *       documentType: "PurchaseOrder",
 *       rules: [{ name: "all", steps: [{ name: "Manager", approvers: { kind: "manager" } }] }],
 *     })
 *     .pipe(as("admin"));
 *   const { id } = yield* approvals
 *     .request({
 *       document: { entityKind: "PurchaseOrder", entityId: "PO-7" },
 *       attributes: { department: "sales" },
 *     })
 *     .pipe(as("sam"));
 *   const { items } = yield* approvals.pending().pipe(as("kim"));
 *   const { status } = yield* approvals.approve(id, { comment: "Go ahead." }).pipe(as("kim"));
 *   return [items.length, status];
 * });
 *
 * const [sam, kim] = [{ type: "User", id: "sam" }, { type: "User", id: "kim" }];
 *
 * const layer = Layer.merge(ApprovalPolicies.layer, Approvals.layer).pipe(
 *   Layer.provide([
 *     ApprovalPolicyRepository.layerMemory,
 *     ApprovalRequestRepository.layerMemory,
 *     DelegationRepository.layerMemory,
 *     OrgChart.layerStatic({ managers: [{ account: sam, manager: kim }], heads: {} }),
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then(console.log); // [ 1, "approved" ]
 * ```
 */
export const layer: Layer.Layer<
  Approvals,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Approvals, Effect.map(dependencies, serviceOf));
