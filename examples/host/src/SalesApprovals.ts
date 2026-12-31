/**
 * Sales asks its `ApprovalGate` whether a low price, a hold's release or a
 * return may go ahead. Here the workflow module answers, by the company's
 * approval policy for that kind of document: an example of filling one
 * module's port with another.
 */
import * as Auth from "@thomasfosterau/effect-auth";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import type * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

const answerOf = Effect.fnUntraced(function* ({ id, status }: ApprovalRequest.Request) {
  if (status === "approved" || status === "pending") return status;
  return yield* new BizError.BusinessRuleViolation({
    code: "host.approval-refused",
    reason: `Approval request ${id} was ${status}`,
  });
});

/** The request for this version of the document, made when nobody has asked yet. */
const requestFor = Effect.fnUntraced(function* (
  approvals: Approvals.Approvals["Service"],
  { entity, id, version, amount }: ApprovalGate.Request,
) {
  // The version is part of the name, so a document that changed is a new request.
  const document = { entityKind: entity, entityId: `${id}@${version}` };
  const { items } = yield* approvals.find({ document });
  return yield* Option.match(Array.head(items), {
    onNone: () => approvals.request({ document, attributes: { amount } }),
    onSome: Effect.succeed,
  });
});

/** The gate, over the approvals service. */
export const layer = Layer.effect(
  ApprovalGate.ApprovalGate,
  Effect.map(Approvals.Approvals, (approvals) =>
    ApprovalGate.ApprovalGate.of({
      check: Effect.fn("SalesApprovals.check")(
        function* (request) {
          // The port asks for no principal, but every sales command runs as one.
          const principal = yield* Effect.flatMap(
            Effect.serviceOption(Auth.Authorizer.CurrentPrincipal),
            Effect.fromOption,
          ).pipe(Effect.orDie);
          const asked = yield* requestFor(approvals, request).pipe(
            Tenancy.withCompany(request.companyId),
            Auth.Authorizer.CurrentPrincipal.provide(principal),
          );
          return yield* answerOf(asked);
        },
        // Neither can come of a request made here.
        Effect.catchTags({ ValidationError: Effect.die, ConcurrencyConflict: Effect.die }),
      ),
    }),
  ),
);
