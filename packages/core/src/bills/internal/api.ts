/**
 * What the HTTP and RPC surfaces share: the request of the list, and each
 * call of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Document from "../../purchasing/Document.js";
import * as PurchaseOrder from "../../purchasing/PurchaseOrder.js";
import * as Bill from "../Bill.js";
import * as Bills from "../Bills.js";
import * as BillSettings from "../BillSettings.js";

const { companyId, kind, number, supplierId, supplierNumber, currency, status } = Bill.Bill.fields;

/** What a list of bills may be filtered and sorted by. */
export const ListBills = Api.listRequest({
  filter: { companyId, kind, number, supplierId, supplierNumber, currency, status },
  range: { date: CalendarDate.CalendarDate, dueOn: CalendarDate.CalendarDate },
  sort: ["number", "date", "dueOn"],
});

/** A list of bills, with every condition a caller can write down. */
export const SearchBills = Schema.Struct({
  ...ListBills.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      orderIds: Schema.optionalKey(Schema.Array(PurchaseOrder.PurchaseOrderId)),
      returnIds: Schema.optionalKey(Schema.Array(Document.PurchaseReturnId)),
      isDisputed: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
/** A list of bills, as asked for. */
export type SearchBills = typeof SearchBills.Type;

/** Runs a call of `Bills` as the caller. */
export const withBills = <A, E extends BizError.BizError, R>(
  call: (bills: Bills.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Bills.Bills.use(call));

/** Runs a call of `BillSettings` as the caller. */
export const withBillSettings = <A, E extends BizError.BizError, R>(
  call: (settings: BillSettings.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(BillSettings.BillSettings.use(call));

/** Runs a list of bills. */
export const findBills = ({ query, page, holding }: SearchBills) =>
  withBills((bills) => bills.find({ ...query, ...holding }, page));
