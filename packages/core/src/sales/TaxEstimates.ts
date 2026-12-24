/**
 * The port that estimates the tax on a quotation or an order. An estimate is
 * for show: the invoice's tax is worked out by whoever raises it.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Address from "../Address.js";
import type * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import type * as Currency from "../Currency.js";
import type * as Money from "../Money.js";
import type * as Party from "../party/Party.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Line from "./Line.js";

/** What to estimate the tax on. */
export interface Request {
  /** The company that sells. */
  readonly companyId: Tenancy.CompanyId;
  /** The customer. */
  readonly customerId: Party.PartyId;
  /** Where it is shipped, when that is known. */
  readonly shipTo: Option.Option<Address.Address>;
  /** The currency of every amount. */
  readonly currency: Currency.CurrencyCode;
  /** Whether the amounts include the tax. */
  readonly isTaxInclusive: boolean;
  /** The document's date. */
  readonly on: CalendarDate.CalendarDate;
  /** What is sold. */
  readonly lines: ReadonlyArray<{
    /** The line. */
    readonly id: Line.LineId;
    /** Its tax category. */
    readonly taxCategory: Option.Option<string>;
    /** What it comes to. */
    readonly amount: Money.Money;
  }>;
}

/** The port that estimates tax. */
export class TaxEstimates extends Context.Service<
  TaxEstimates,
  {
    /** The tax on each line in the request's currency, or `None` when there is no estimate. */
    readonly estimate: (
      request: Request,
    ) => Effect.Effect<
      Option.Option<HashMap.HashMap<Line.LineId, Money.Money>>,
      BizError.Unavailable | BizError.BusinessRuleViolation,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/sales/TaxEstimates/TaxEstimates") {}

/**
 * No estimates: every document's tax is `None`.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as TaxEstimates from "@thomasfosterau/effect-biz/sales/TaxEstimates";
 *
 * const isProvided = Effect.map(Effect.serviceOption(TaxEstimates.TaxEstimates), Option.isSome);
 * console.log(Effect.runSync(isProvided.pipe(Effect.provide(TaxEstimates.layerNone)))); // true
 * ```
 */
export const layerNone: Layer.Layer<TaxEstimates> = Layer.succeed(
  TaxEstimates,
  TaxEstimates.of({ estimate: () => Effect.succeedNone }),
);
