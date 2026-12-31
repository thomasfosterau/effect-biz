/**
 * What works out the tax on a document, for whatever raises one: quotations,
 * orders, invoices and bills.
 *
 * {@link layer} does it from the company's `./TaxCodes` and `./TaxSettings`.
 * A host whose tax depends on more than that, such as where goods are shipped
 * to, provides {@link Taxes} itself, from a tax engine's API.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import * as Currency from "../Currency.js";
import type { CallContext } from "../internal/crud.js";
import { everyPage, validated } from "../internal/service.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";
import * as Calculation from "./Calculation.js";
import { violation } from "./internal/rules.js";
import * as Settings from "./Settings.js";
import * as TaxCode from "./TaxCode.js";
import * as TaxCodes from "./TaxCodes.js";
import * as TaxSettings from "./TaxSettings.js";

/** The most lines that a document has. */
const maxLines = 1000;

/** A document to work out the tax on. */
export const Request = Schema.Struct({
  /** Whether it is sold or bought. */
  use: TaxCode.Use,
  /** The document's day, whose rates apply. */
  on: CalendarDate.CalendarDate,
  /** The currency of every amount. */
  currency: Currency.CurrencyCode,
  /** Whether the amounts include the tax. */
  isTaxInclusive: Schema.Boolean,
  /** The tax treatment of the customer or supplier, from their profile. */
  treatment: Schema.optionalKey(Schema.String),
  /** What is sold or bought. */
  lines: Schema.Array(
    Schema.Struct({
      /** What tells it from the others. */
      id: Schema.NonEmptyString,
      /** What it comes to, in whole minor units. */
      amount: Money.Money,
      /** Its tax category, which the company's rules may give a code. */
      category: Schema.optionalKey(Schema.String),
      /** Its tax code, in place of what the rules give. */
      taxCodeId: Schema.optionalKey(TaxCode.TaxCodeId),
    }),
  ).check(Schema.isMaxLength(maxLines)),
});

/** A document to work out the tax on. */
export type Request = typeof Request.Type;

/** What works out the tax on a document. */
export interface Service {
  /**
   * The tax on a document of the current company. A line gets the code it
   * names, or the one that the company's rules give it (`tax.no-code`), at
   * its rate on the document's day (`tax.no-rate`). A named code is one of
   * the company's for the same use (`tax.unknown-code`).
   */
  readonly calculate: (
    request: Request,
  ) => Effect.Effect<
    Calculation.Calculation,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.NotFound
    | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link Taxes} service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Taxes extends Context.Service<Taxes, Service>()("@effect-biz/tax/Taxes/Taxes") {}

/** The code of a line, and its rate on the document's day. */
const codeOf = (
  { use, on, treatment }: Request,
  { category, taxCodeId }: Request["lines"][number],
  codes: ReadonlyArray<TaxCode.TaxCode>,
  rules: ReadonlyArray<Settings.Rule>,
) =>
  Result.gen(function* () {
    const facts = {
      use,
      category: Option.fromUndefinedOr(category),
      treatment: Option.fromUndefinedOr(treatment),
    };
    const wanted = yield* Result.fromOption(
      Option.orElse(Option.fromUndefinedOr(taxCodeId), () => Settings.codeFor(rules, facts)),
      () =>
        violation("no-code", `No rule of the company's gives a line a tax code`, {
          use,
          ...(category !== undefined && { category }),
          ...(treatment !== undefined && { treatment }),
        }),
    );
    const code = yield* Result.fromOption(
      Array.findFirst(codes, (each) => each.id === wanted && each.use === use),
      () =>
        violation("unknown-code", `The company has no such tax code for ${use}`, {
          use,
          taxCodeId: wanted,
        }),
    );

    return { code, percentage: yield* TaxCode.rateOn(code, on) };
  });

/**
 * Works out tax from the company's tax codes and settings, rounded in the
 * company's own mode. The caller has to be allowed to list the codes and read
 * the settings.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
 *
 * const aud = Currency.make("AUD");
 *
 * // The tax in $110.00, for a company whose rules give every sale a code.
 * export const taxOf = Taxes.Taxes.use((taxes) =>
 *   taxes.calculate({
 *     use: "sales",
 *     on: CalendarDate.CalendarDate.make("2026-06-30"),
 *     currency: aud,
 *     isTaxInclusive: true,
 *     lines: [{ id: "1", amount: Money.make(Decimal.make("110"), aud) }],
 *   }),
 * ).pipe(Effect.map(({ tax }) => tax));
 *
 * console.log(Effect.isEffect(taxOf)); // true
 * ```
 */
export const layer: Layer.Layer<
  Taxes,
  never,
  TaxCodes.TaxCodes | TaxSettings.TaxSettings | Company.CompanyRepository
> = Layer.effect(
  Taxes,
  Effect.gen(function* () {
    const taxCodes = yield* TaxCodes.TaxCodes;
    const taxSettings = yield* TaxSettings.TaxSettings;
    const companies = yield* Company.CompanyRepository;

    return {
      calculate: Effect.fn("Taxes.calculate")(function* (raw) {
        const request = yield* validated(Request, raw);
        const companyId = yield* Tenancy.currentCompany;
        const { rounding } = yield* companies.get(companyId);
        const { basis, rules } = Option.getOrElse(yield* taxSettings.get, () => Settings.unset);
        // A document of before a code was archived is still taxed by it.
        const codes = yield* everyPage((page) =>
          taxCodes.find({ eq: { companyId }, archived: "include" }, page),
        );
        const { currency, isTaxInclusive } = request;
        return yield* Effect.fromResult(
          Result.gen(function* () {
            const lines = yield* Result.all(
              Array.map(request.lines, (line) =>
                Result.map(codeOf(request, line, codes, rules), (coded) => ({ ...line, ...coded })),
              ),
            );
            const terms = { currency, isTaxInclusive, basis, mode: rounding.mode };
            return yield* Calculation.calculate(lines, terms);
          }),
        );
      }),
    };
  }),
);
