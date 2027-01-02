/**
 * What the HTTP and RPC surfaces share: the request of the list, and each call
 * of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as NumberSequence from "../../NumberSequence.js";
import * as Invoice from "../Invoice.js";
import * as Invoices from "../Invoices.js";

const { fields } = Invoice.Invoice;

/** What a list of invoices may be filtered and sorted by. */
export const ListInvoices = Api.listRequest({
  filter: {
    companyId: fields.companyId,
    customerId: fields.customerId,
    currency: fields.currency,
    status: fields.status,
  },
  range: { date: fields.date, dueOn: fields.dueOn },
  sort: ["date", "dueOn"],
});

/** A list of invoices, with every condition a caller can write down. */
export const SearchInvoices = Schema.Struct({
  ...ListInvoices.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      numbers: Schema.optionalKey(Schema.Array(NumberSequence.DocumentNumber)),
      sourceIds: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
    }),
  ),
});

/** A list of invoices, as asked for. */
export type SearchInvoices = typeof SearchInvoices.Type;

/** Runs a call of the invoice service as the caller. */
export const withInvoices = <A, E extends BizError.BizError, R>(
  call: (invoices: Invoices.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Invoices.Invoices.use(call));

/** Runs a list of invoices. */
export const findInvoices = ({ query, page, holding }: SearchInvoices) =>
  withInvoices((invoices) => invoices.find({ ...query, ...holding }, page));
