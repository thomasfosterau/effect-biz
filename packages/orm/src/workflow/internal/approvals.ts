/** What `Approvals` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import { everyPage, lifecycleTools } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Account from "@thomasfosterau/effect-biz/workflow/Account";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import {
  caller,
  refuse,
  Requests,
  settling,
} from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ApprovalStores } from "./stores.js";

const dependencies = Effect.all(
  {
    stores: Effect.service(ApprovalStores),
    chart: Effect.service(OrgChart.OrgChart),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  stores: { requests, policies, delegations },
  chart,
  tools: { unitOfWork, recorder, ids },
}: Effect.Success<typeof dependencies>): Approvals.Implementation => {
  const settle = settling(chart);

  /** The policy for a document, and the rule of it that fits. */
  const ruleOf = Effect.fnUntraced(function* (
    companyId: Tenancy.CompanyId,
    { document, attributes }: ApprovalRequest.RequestInput,
  ) {
    const documentType = document.entityKind;
    const { items } = yield* policies.find({ eq: { companyId, documentType } }, { limit: 1 });
    const policy = yield* Option.match(Array.head(items), {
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
    const to = Array.flatMap(Option.toArray(Array.head(steps)), ({ assignments }) =>
      Array.map(assignments, ({ approver }) => approver),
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
      Array.map(({ from }) => from),
    );

  /** Runs a request's own command, which the caller has authorised. */
  const execute = (id: ApprovalRequest.RequestId, command: Requests.Command, version?: number) =>
    UnitOfWork.within(unitOfWork, requests.execute(Requests.aggregate, id, command, version)).pipe(
      Effect.provideService(EventRecorder.EventRecorder, recorder),
      Effect.catchTag("AlreadyExists", Effect.die),
    );

  const answer = Effect.fnUntraced(function* (
    id: ApprovalRequest.RequestId,
    given: Pick<Requests.Answer, "outcome" | "comment">,
    version?: number,
  ) {
    const by = yield* caller;
    const at = yield* DateTime.now;
    const delegators = yield* delegatorsTo(by, at);
    return yield* execute(id, new Requests.Answer({ ...given, by, at, delegators }), version);
  });

  return {
    request: Effect.fnUntraced(function* (input) {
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
          if (Array.isReadonlyArrayNonEmpty(waiting.items)) {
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
          const isApproved = !Array.isReadonlyArrayNonEmpty(steps);
          const requested = Requests.entry(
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
                  Requests.entry({ action: "approved-automatically", at, by: Requests.system }),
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
    get: Effect.fnUntraced(function* (id) {
      return yield* requests.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* requests.find(query, request);
    }),
    pending: Effect.fnUntraced(function* (request) {
      const account = yield* caller;
      const delegators = yield* delegatorsTo(account, yield* DateTime.now);
      return yield* requests.find(
        { waitingOn: [account, ...delegators], sort: [{ field: "requestedAt" }] },
        request,
      );
    }),
    approve: Effect.fnUntraced(function* (id, input = {}, version) {
      const comment = Option.fromUndefinedOr(input.comment);
      return yield* answer(id, { outcome: "approved", comment }, version);
    }),
    reject: Effect.fnUntraced(function* (id, { reason }, version) {
      return yield* answer(id, { outcome: "rejected", comment: Option.some(reason) }, version);
    }),
    withdraw: Effect.fnUntraced(function* (id, version) {
      const by = yield* caller;
      return yield* execute(id, new Requests.Withdraw({ by, at: yield* DateTime.now }), version);
    }),
    reassign: Effect.fnUntraced(function* (id, { from, to, comment }, version) {
      const by = yield* caller;
      const command = new Requests.Reassign({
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

/** What `Approvals` calls. */
export const approvals = Effect.map(dependencies, serviceOf);
