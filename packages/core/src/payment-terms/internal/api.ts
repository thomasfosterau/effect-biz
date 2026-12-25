/**
 * What the HTTP and RPC surfaces share: the request of the list, and each
 * call of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as PaymentTerm from "../PaymentTerm.js";
import * as PaymentTerms from "../PaymentTerms.js";

const { code, name } = PaymentTerm.PaymentTerm.fields;

/** What a list of payment terms may be filtered and sorted by. */
export const ListPaymentTerms = Api.listRequest({
  filter: { code, name },
  range: {},
  sort: ["code", "name"],
});

/** Runs a call of `PaymentTerms` as the caller. */
export const withPaymentTerms = <A, E extends BizError.BizError, R>(
  call: (terms: PaymentTerms.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PaymentTerms.PaymentTerms.use(call));

/** Runs a list of payment terms. */
export const findPaymentTerms = ({ query, page }: typeof ListPaymentTerms.Type) =>
  withPaymentTerms((terms) => terms.find(query, page));
