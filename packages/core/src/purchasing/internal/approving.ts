/** What an approval's end does to a requisition or an order. Nothing here reads or writes. */

import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import type * as Company from "../../Company.js";
import type { Decided } from "../../internal/service.js";
import type * as ApprovalRequest from "../../workflow/ApprovalRequest.js";
import type * as Document from "../Document.js";
import type * as PurchaseOrder from "../PurchaseOrder.js";
import * as PurchaseOrderEvent from "../PurchaseOrderEvent.js";
import type * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseRequisitionEvent from "../PurchaseRequisitionEvent.js";
import * as Orders from "./orders.js";
import * as Requisitions from "./requisitions.js";

/** How an approval ended. */
export interface Verdict {
  readonly requestId: ApprovalRequest.RequestId;
  readonly outcome: "approved" | "rejected" | "withdrawn";
}

const isFor = (
  waiting: Option.Option<Pick<Document.Submission, "requestId">>,
  { requestId }: Verdict,
) => Option.exists(waiting, (each) => each.requestId === requestId);

/** A requisition once an approval ended, if it waits for that one. */
export const settleRequisition = (
  requisition: PurchaseRequisition.PurchaseRequisition,
  verdict: Verdict,
  stamp: Audit.Stamp,
): Decided<PurchaseRequisition.PurchaseRequisition> => {
  if (!isFor(requisition.submission, verdict)) return { next: requisition, events: [] };
  const submission = Option.none();
  const mark = Option.some({ ...stamp, reason: Option.none() });
  return Match.value(verdict.outcome).pipe(
    Match.when("approved", () =>
      Requisitions.changedRequisition(
        requisition,
        { submission, approved: mark },
        PurchaseRequisitionEvent.Approved,
      ),
    ),
    Match.when("rejected", () =>
      Requisitions.changedRequisition(
        requisition,
        { submission, rejected: mark },
        PurchaseRequisitionEvent.Rejected,
      ),
    ),
    Match.when("withdrawn", () =>
      Requisitions.changedRequisition(
        requisition,
        { submission },
        PurchaseRequisitionEvent.Updated,
      ),
    ),
    Match.exhaustive,
  );
};

/** An order with an amendment that needs no approval, or has it. */
export const applied = (
  order: PurchaseOrder.PurchaseOrder,
  amending: Orders.Amending,
  { rounding }: Company.Company,
  stamp: Audit.Stamp,
) =>
  Result.map(Orders.amendedOrder(order, amending, rounding.mode), (next) =>
    Orders.amended(
      order,
      Orders.settled(next, {
        proposal: Option.none(),
        // What was approved for more still is.
        approved: Option.map(order.approved, (approval) =>
          BigDecimal.isGreaterThan(next.totals.total.amount, approval.total.amount)
            ? { ...stamp, total: next.totals.total }
            : approval,
        ),
      }),
      stamp,
      amending.reason,
    ),
  );

/** An order once an approval ended, if it or an amendment to it waits for that one. */
export const settleOrder = (
  order: PurchaseOrder.PurchaseOrder,
  verdict: Verdict,
  stamp: Audit.Stamp,
  company: Company.Company,
): Decided<PurchaseOrder.PurchaseOrder> => {
  const rejected = Option.some({ ...stamp, reason: Option.none() });
  if (isFor(order.submission, verdict)) {
    const submission = Option.none();
    return Match.value(verdict.outcome).pipe(
      Match.when("approved", () =>
        Orders.named(
          order,
          { submission, approved: Option.some({ ...stamp, total: order.totals.total }) },
          PurchaseOrderEvent.Approved,
        ),
      ),
      Match.when("rejected", () =>
        Orders.named(order, { submission, rejected }, PurchaseOrderEvent.Rejected),
      ),
      Match.when("withdrawn", () =>
        Orders.named(order, { submission }, PurchaseOrderEvent.Updated),
      ),
      Match.exhaustive,
    );
  }
  if (Option.isNone(order.proposal) || !isFor(order.proposal, verdict)) {
    return { next: order, events: [] };
  }
  const dropped = { proposal: Option.none() };
  if (verdict.outcome === "withdrawn") {
    return Orders.named(order, dropped, PurchaseOrderEvent.Updated);
  }
  // Goods that came in the meantime may be more than the amendment leaves.
  const decided =
    verdict.outcome === "approved"
      ? Result.getSuccess(applied(order, order.proposal.value, company, stamp))
      : Option.none();
  return Option.getOrElse(decided, () => Orders.named(order, dropped, PurchaseOrderEvent.Rejected));
};
