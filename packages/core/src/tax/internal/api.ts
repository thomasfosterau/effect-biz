/**
 * What the HTTP and RPC surfaces share: the request of the list, and each
 * call of the services as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as TaxCode from "../TaxCode.js";
import * as TaxCodes from "../TaxCodes.js";
import * as Taxes from "../Taxes.js";
import * as TaxSettings from "../TaxSettings.js";

const { companyId, code, name, use, kind } = TaxCode.TaxCode.fields;

/** What a list of tax codes may be filtered and sorted by. */
export const ListTaxCodes = Api.listRequest({
  filter: { companyId, code, name, use, kind },
  range: {},
  sort: ["code", "name"],
});

/** Runs a call of `TaxCodes` as the caller. */
export const withTaxCodes = <A, E extends BizError.BizError, R>(
  call: (codes: TaxCodes.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(TaxCodes.TaxCodes.use(call));

/** Runs a list of tax codes. */
export const findTaxCodes = ({ query, page }: typeof ListTaxCodes.Type) =>
  withTaxCodes((codes) => codes.find(query, page));

/** Runs a call of `TaxSettings` as the caller. */
export const withTaxSettings = <A, E extends BizError.BizError, R>(
  call: (settings: TaxSettings.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(TaxSettings.TaxSettings.use(call));

/** Works out the tax on a document as the caller. */
export const calculate = (request: Taxes.Request) =>
  Authorization.withCallerPrincipal(Taxes.Taxes.use((taxes) => taxes.calculate(request)));
