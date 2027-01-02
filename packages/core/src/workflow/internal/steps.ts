/** Who has to approve a document: a policy's steps with everybody named. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Account from "../Account.js";
import type * as ApprovalPolicy from "../ApprovalPolicy.js";
import type * as ApprovalRequest from "../ApprovalRequest.js";
import type * as OrgChart from "../OrgChart.js";
import { assign } from "./approvalRequests.js";
import { refuse } from "./service.js";

/** What says who approves a step: the document, who asks, and whether they may answer themselves. */
interface Asked {
  readonly requester: Account.Account;
  readonly attributes: ApprovalPolicy.Attributes;
  readonly allowsSelfApproval: boolean;
}

/** Whether an account may not answer, as it is the one that asks. */
const isBarred = ({ requester, allowsSelfApproval }: Asked, account: Account.Account): boolean =>
  !allowsSelfApproval && Equal.equals(account, requester);

/** Names the approvers of a policy's steps, from the host's org chart as it is now. */
export const settling = (chart: OrgChart.OrgChart["Service"]) => {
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
      Effect.map(Array.filter((account) => !isBarred(asked, account))),
    );

  /** A policy's step as a request keeps it, with everybody named. */
  const settle = Effect.fnUntraced(function* (step: ApprovalPolicy.Step, asked: Asked) {
    const approvers = yield* approversOf(step.approvers, asked);
    if (!Array.isReadonlyArrayNonEmpty(approvers)) {
      return yield* refuse("approval.no-approver", `Nobody may approve the step ${step.name}`);
    }

    return {
      name: step.name,
      mode: step.approvers.kind === "accounts" ? step.approvers.mode : "any",
      assignments: Array.map(approvers, (approver) => assign(approver)),
      escalation: Option.flatMap(Option.fromUndefinedOr(step.escalation), ({ after, to }) =>
        Option.map(
          Option.liftPredicate(
            Array.filter(to, (each) => !isBarred(asked, each)),
            Array.isArrayNonEmpty,
          ),
          (others) => ({ after, to: others }),
        ),
      ),
      isEscalated: false,
    } satisfies ApprovalRequest.Step;
  });

  return settle;
};
