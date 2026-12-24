/**
 * The port that says what a customer owes already. A credit check adds the
 * customer's open orders to it, which sales knows itself.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as BizError from "../BizError.js";
import type * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import type * as Party from "../party/Party.js";
import type * as Tenancy from "../Tenancy.js";

/** Whose debt to give. */
export interface Request {
  /** The company it is owed to. */
  readonly companyId: Tenancy.CompanyId;
  /** The customer. */
  readonly customerId: Party.PartyId;
  /** The currency to give it in: the company's base currency. */
  readonly currency: Currency.CurrencyCode;
}

/** The port that says what a customer owes. */
export class CreditExposure extends Context.Service<
  CreditExposure,
  {
    /** What the customer has been invoiced for and not paid, in the request's currency. */
    readonly receivable: (
      request: Request,
    ) => Effect.Effect<
      Money.Money,
      BizError.Unavailable | BizError.BusinessRuleViolation,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/sales/CreditExposure/CreditExposure") {}

/**
 * Nobody owes anything: a credit limit then covers open orders alone.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = CreditExposure.CreditExposure.use((exposure) =>
 *   exposure.receivable({
 *     companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
 *     customerId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d1"),
 *     currency: Currency.make("AUD"),
 *   }),
 * );
 * const owed = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(CreditExposure.layerNone),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * console.log(Money.isZero(owed)); // true
 * ```
 */
export const layerNone: Layer.Layer<CreditExposure> = Layer.succeed(
  CreditExposure,
  CreditExposure.of({ receivable: ({ currency }) => Effect.succeed(Money.zero(currency)) }),
);
