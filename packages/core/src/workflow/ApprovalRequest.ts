/**
 * The approval request model: a document that waits for approval, who has to
 * give it, and everything that was decided about it.
 *
 * A {@link Request} is written only through `./Approvals` and the escalations
 * of the provider that keeps it. It keeps the steps its policy asked for when it was
 * made, so a change of the policy is for later requests only.
 *
 * See {@link waitingOn} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Account from "./Account.js";
import * as ApprovalPolicy from "./ApprovalPolicy.js";

/** The kind of entity a request is: what errors and events name. */
export const ENTITY = "ApprovalRequest";

/** A request's id. */
export const RequestId = Id.make("ApprovalRequestId");

/** A request's id. */
export type RequestId = typeof RequestId.Type;

/** What somebody wrote beside a decision. */
export const Comment = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  PersonalData.annotate("contact"),
);

/** What somebody wrote beside a decision. */
export type Comment = typeof Comment.Type;

/** How far a request has got: only a pending one takes decisions. */
export const Status = Schema.Literals(["pending", "approved", "rejected", "withdrawn"]);

/** How far a request has got. */
export type Status = typeof Status.Type;

/** What an approver answered. */
export const Outcome = Schema.Literals(["approved", "rejected"]);

/** What an approver answered. */
export type Outcome = typeof Outcome.Type;

/** An answer to one assignment. */
export const Answer = Schema.Struct({
  outcome: Outcome,
  /** Who gave it: the approver, or their delegate. */
  by: Account.Account,
  at: Schema.DateTimeUtcFromString,
});

/** An answer to one assignment. */
export type Answer = typeof Answer.Type;

/** Somebody that a step waits for. */
export const Assignment = Schema.Struct({
  /** Who may answer. */
  approver: Account.Account,
  /** Who it was first given to, when it was reassigned. */
  original: Schema.OptionFromNullOr(Account.Account),
  /** Whether it was added because the step took too long. */
  isEscalation: Schema.Boolean,
  /** What they answered, once they have. */
  answer: Schema.OptionFromNullOr(Answer),
});

/** Somebody that a step waits for. */
export type Assignment = typeof Assignment.Type;

/** One of the approvals a request needs. */
export const Step = Schema.Struct({
  /** What its policy calls it. */
  name: Schema.NonEmptyString,
  /** Whether one approver is enough, escalations aside. */
  mode: ApprovalPolicy.Mode,
  /** Who it waits for, or waited for. */
  assignments: Schema.Array(Assignment),
  /** What happens when they take too long. */
  escalation: Schema.OptionFromNullOr(ApprovalPolicy.Escalation),
  /** Whether that has happened. */
  isEscalated: Schema.Boolean,
});

/** One of the approvals a request needs. */
export type Step = typeof Step.Type;

/** What an entry of a request's history records. */
export const Action = Schema.Literals([
  "requested",
  "approved",
  "approved-automatically",
  "rejected",
  "escalated",
  "reassigned",
  "withdrawn",
]);

/** What an entry of a request's history records. */
export type Action = typeof Action.Type;

/** Something that happened to a request. */
export const Entry = Schema.Struct({
  action: Action,
  at: Schema.DateTimeUtcFromString,
  /** Who did it. */
  by: Account.Account,
  /** The step it was about, counted from 0; `None` when it was about the whole request. */
  step: Schema.OptionFromNullOr(Schema.Int),
  /** The approvers it was done for, or taken from, when they are not the one who did it. */
  onBehalfOf: Schema.Array(Account.Account),
  /** Who may answer because of it. */
  to: Schema.Array(Account.Account),
  comment: Schema.OptionFromNullOr(Comment),
});

/** Something that happened to a request. */
export type Entry = typeof Entry.Type;

/** A document that was submitted for approval. */
export class Request extends Schema.Class<Request, { readonly brand: unique symbol }>(
  "@effect-biz/workflow/ApprovalRequest/Request",
)({
  /** Its id. */
  id: RequestId,
  /** The company whose document it is. */
  companyId: Tenancy.CompanyId,
  /** The document. */
  document: EntityRef.EntityRef,
  /** What its module said of it. */
  attributes: ApprovalPolicy.Attributes,
  /** Who asked. */
  requestedBy: Account.Account,
  /** When they asked. */
  requestedAt: Schema.DateTimeUtcFromString,
  /** The policy that said who has to approve it. */
  policyId: ApprovalPolicy.PolicyId,
  /** The name of the policy's rule that fitted. */
  rule: Schema.NonEmptyString,
  /** Whether whoever asked may also approve. */
  allowsSelfApproval: Schema.Boolean,
  /** The approvals it needs, first to last. */
  steps: Schema.Array(Step),
  /** The step it is at, counted from 0. */
  currentStep: Schema.Int,
  /** How far it has got. */
  status: Status,
  /** Everything that happened to it, first to last. */
  history: Schema.NonEmptyArray(Entry),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What submitting a document for approval takes. */
export const RequestInput = Schema.Struct({
  /** The document, whose kind is the policy's `documentType`. */
  document: EntityRef.EntityRef,
  /** What the policy's rules read. */
  attributes: ApprovalPolicy.Attributes,
  /** What the approvers should know. */
  comment: Schema.optionalKey(Comment),
});

/** What submitting a document for approval takes. */
export type RequestInput = typeof RequestInput.Type;

/** What approving takes. */
export const ApproveInput = Schema.Struct({
  /** What the approver has to say. */
  comment: Schema.optionalKey(Comment),
});

/** What approving takes. */
export type ApproveInput = typeof ApproveInput.Type;

/** What rejecting takes. */
export const RejectInput = Schema.Struct({
  /** Why. */
  reason: Comment,
});

/** What rejecting takes. */
export type RejectInput = typeof RejectInput.Type;

/** What giving an approver's part to somebody else takes. */
export const ReassignInput = Schema.Struct({
  /** Whose part it is. */
  from: Account.Account,
  /** Who is to have it. */
  to: Account.Account,
  /** Why. */
  comment: Schema.optionalKey(Comment),
});

/** What giving an approver's part to somebody else takes. */
export type ReassignInput = typeof ReassignInput.Type;

/**
 * Who a request waits for now: the approvers of its current step that have
 * not answered. Nobody, once it is decided.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
 *
 * const step: ApprovalRequest.Step = {
 *   name: "Manager",
 *   mode: "any",
 *   assignments: [
 *     {
 *       approver: { type: "User", id: "kim" },
 *       original: Option.none(),
 *       isEscalation: false,
 *       answer: Option.none(),
 *     },
 *   ],
 *   escalation: Option.none(),
 *   isEscalated: false,
 * };
 *
 * const request = { status: "pending", steps: [step], currentStep: 0 } as const;
 * console.log(ApprovalRequest.waitingOn(request)); // [ { type: "User", id: "kim" } ]
 * console.log(ApprovalRequest.waitingOn({ ...request, status: "withdrawn" })); // []
 * ```
 */
export const waitingOn = ({
  status,
  steps,
  currentStep,
}: Pick<Request, "status" | "steps" | "currentStep">): ReadonlyArray<Account.Account> =>
  status === "pending"
    ? Array.dedupe(
        Array.flatMap(Option.toArray(Array.get(steps, currentStep)), ({ assignments }) =>
          Array.map(
            Array.filter(assignments, ({ answer }) => Option.isNone(answer)),
            ({ approver }) => approver,
          ),
        ),
      )
    : [];

/**
 * A query over requests: core's `Query` (`eq: { status }`, `range` and `sort`
 * by `requestedAt`), and conditions of its own. All must hold.
 */
export interface RequestQuery extends Query.Query<Request> {
  /** Requests about this document. */
  readonly document?: EntityRef.EntityRef;
  /** Requests this account made. */
  readonly requestedBy?: Account.Account;
  /** Requests that wait for any of these accounts ({@link waitingOn}). */
  readonly waitingOn?: ReadonlyArray<Account.Account>;
}
