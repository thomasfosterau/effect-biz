/**
 * What sales asks of receivables. It is in a file of its own so that a host
 * without the sales module need not load it.
 *
 * See {@link layerCreditExposure} for an example.
 *
 * @module
 */

import * as Money from "@thomasfosterau/effect-biz/Money";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ReceivableStore } from "./internal/stores.js";

/**
 * Fills sales' `CreditExposure` with what customers owe in the company's base
 * currency, less the credit that they have not used: a payment in advance
 * covers orders. It can be below zero.
 *
 * A credit check asks it for the company, not for whoever confirms the order,
 * who may not see what customers owe.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as SalesLink from "@thomasfosterau/effect-biz-orm/receivables/SalesLink";
 *
 * // Give it to the sales services in place of `CreditExposure.layerNone`.
 * console.log(Layer.isLayer(SalesLink.layerCreditExposure)); // true
 * ```
 */
export const layerCreditExposure: Layer.Layer<
  CreditExposure.CreditExposure,
  never,
  Layer.Services<typeof ReceivableStore.layer>
> = Layer.effect(
  CreditExposure.CreditExposure,
  Effect.map(ReceivableStore, ({ exposure }) => ({
    receivable: ({ companyId, customerId, currency }) =>
      Effect.map(exposure(companyId, customerId), (base) => Money.fromMinorUnits(base, currency)),
  })),
).pipe(Layer.provide(ReceivableStore.layer));
