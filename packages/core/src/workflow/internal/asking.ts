/** Asks for a document of another module to be approved. */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as ApprovalPolicy from "../ApprovalPolicy.js";
import type * as ApprovalRequest from "../ApprovalRequest.js";
import * as Approvals from "../Approvals.js";

/** What asks for approvals. */
export const approving = Effect.map(Effect.service(Approvals.Approvals), (approvals) => ({
  /** Asks for a document to be approved: the approval it waits for, or `None` when it needs nobody. */
  ask: (
    entityKind: string,
    entityId: string,
    attributes: ApprovalPolicy.Attributes,
    comment?: string,
  ) =>
    Effect.map(
      approvals.request({
        document: { entityKind, entityId },
        attributes,
        ...(comment !== undefined && { comment }),
      }),
      ({ id, status, requestedAt, requestedBy }) =>
        status === "approved"
          ? Option.none()
          : Option.some({ requestId: id, at: requestedAt, by: requestedBy.id }),
    ),
  /** Takes back what waits for approval, if anything does. */
  withdraw: (submission: Option.Option<{ readonly requestId: ApprovalRequest.RequestId }>) =>
    Option.match(submission, {
      onNone: () => Effect.void,
      onSome: ({ requestId }) => Effect.asVoid(approvals.withdraw(requestId)),
    }),
}));
