/** What the commands on a requisition decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Money from "../../Money.js";
import * as Currency from "../../Currency.js";
import type * as DomainEvent from "../../DomainEvent.js";
import * as Rounding from "../../Rounding.js";
import type * as Document from "../Document.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseRequisitionEvent from "../PurchaseRequisitionEvent.js";

import { totalOf } from "./amounts.js";
import { fieldsOf } from "../../internal/copying.js";
import type { Wanted } from "./orders.js";
import { type Decided, happened } from "../../internal/service.js";
import { violation } from "./service.js";

type Requisition = PurchaseRequisition.PurchaseRequisition;

type Named = DomainEvent.DomainEvent<
  string,
  ReturnType<typeof PurchaseRequisitionEvent.payloadOf>,
  unknown
>;

/** What the estimates of some lines come to. */
export const estimateOf = (
  { currency, lines }: Pick<Requisition, "currency" | "lines">,
  mode: Rounding.RoundingMode,
): Money.Money =>
  totalOf(
    currency,
    Array.flatMap(lines, ({ quantity, estimatedPrice }) =>
      Array.map(Option.toArray(estimatedPrice), (price) =>
        Money.round(
          Money.multiply(price, quantity.amount),
          new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) }),
        ),
      ),
    ),
  );

/** A requisition with changes to it, and the status that follows from them. */
export const settledRequisition = (
  requisition: Requisition,
  changes: Partial<Requisition>,
): Requisition => {
  const next = { ...fieldsOf(requisition), ...changes };
  return new PurchaseRequisition.PurchaseRequisition({
    ...next,
    status: PurchaseRequisition.statusOf(next),
  });
};

/** A requisition after a change that an event only names. */
export const changedRequisition = (
  requisition: Requisition,
  changes: Partial<Requisition>,
  event: Named,
): Decided<Requisition> => {
  const next = settledRequisition(requisition, changes);
  return { next, events: [happened(event, PurchaseRequisitionEvent.payloadOf(next))] };
};

/** Whether nothing was done about a line yet. */
export const isLoose = ({ orderId, rfqId }: PurchaseRequisition.RequisitionLine) =>
  Option.isNone(orderId) && Option.isNone(rfqId);

/** The lines asked for, or all that nothing was done about; each must be loose. */
export const looseLines = (
  requisition: Requisition,
  lineIds?: ReadonlyArray<PurchaseRequisition.LineId>,
) => {
  const wanted =
    lineIds === undefined
      ? Array.filter(requisition.lines, isLoose)
      : Array.filter(requisition.lines, ({ id }) => Array.contains(lineIds, id));
  if (!Array.isReadonlyArrayNonEmpty(wanted) || !Array.every(wanted, isLoose)) {
    return Effect.fail(
      violation("already-sourced", "It is on an order or out for quotation already", {
        requisitionId: requisition.id,
      }),
    );
  }
  return lineIds !== undefined && wanted.length !== Array.dedupe(lineIds).length
    ? Effect.fail(
        violation("unknown-line", "The requisition has no such line", {
          requisitionId: requisition.id,
        }),
      )
    : Effect.succeed(wanted);
};

/** What becomes of some lines of a requisition: what they are on, or on no more. */
export type Linked = Partial<Pick<PurchaseRequisition.RequisitionLine, "orderId" | "rfqId">>;

/** A requisition with some of its lines linked to what they are on. */
export const linked = (
  requisition: Requisition,
  links: ReadonlyArray<Document.RequisitionLink>,
  to: Linked,
): Decided<Requisition> => {
  const isLinked = (id: PurchaseRequisition.LineId) =>
    Array.some(
      links,
      ({ requisitionId, lineId }) => requisitionId === requisition.id && lineId === id,
    );
  const next = settledRequisition(requisition, {
    lines: Array.map(requisition.lines, (line) => (isLinked(line.id) ? { ...line, ...to } : line)),
  });
  const isSourced = next.status === "sourced" && requisition.status !== "sourced";
  return {
    next,
    events: [
      happened(
        isSourced ? PurchaseRequisitionEvent.Sourced : PurchaseRequisitionEvent.Updated,
        PurchaseRequisitionEvent.payloadOf(next),
      ),
    ],
  };
};

/** What an order is to have for a line of a requisition: on the supplier's terms, or else at the estimate. */
export const wantedOf = (
  { id }: Requisition,
  line: PurchaseRequisition.RequisitionLine,
): Wanted => ({
  ...(Option.isSome(line.variantId)
    ? { variantId: line.variantId.value }
    : { description: line.description }),
  quantity: line.quantity,
  ...(Option.isSome(line.estimatedPrice) && { fallbackPrice: line.estimatedPrice.value }),
  ...(Option.isSome(line.note) && { note: line.note.value }),
  ...(Option.isSome(line.sales) && { sales: line.sales.value }),
  dimensions: line.dimensions,
  requisition: { requisitionId: id, lineId: line.id },
});
