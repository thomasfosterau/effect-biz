/**
 * Fills the `TaxEstimates` port of sales, so that quotations and orders show
 * the tax that their invoice will have.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Profiles from "../party/Profiles.js";
import * as TaxEstimates from "../sales/TaxEstimates.js";
import * as Tenancy from "../Tenancy.js";
import * as Taxes from "./Taxes.js";

/** The name of the system principal that estimates tax. Allow it to read tax codes, tax settings and customer profiles. */
export const NAME = "tax.estimate";

/** What a company has not set up yet: a document has no estimate then, and can still be written. */
const isMissing = ({ code }: BizError.BusinessRuleViolation) =>
  code === "tax.no-code" || code === "tax.no-rate";

/**
 * Estimates of the tax on quotations and orders, by `./Taxes`. The customer's
 * tax treatment is the one in their profile with the company. A document has
 * no estimate while the company's rules give one of its lines no code, or its
 * code has no rate yet.
 *
 * It reads as the system principal {@link NAME}, since whoever writes a quote
 * may have nothing to do with the tax settings. One that the host's policies
 * don't allow is `Unavailable`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as SalesTax from "@thomasfosterau/effect-biz/tax/SalesTax";
 * import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
 *
 * // Provide it to the layers of sales, in place of `TaxEstimates.layerNone`.
 * export const estimates = SalesTax.layer.pipe(Layer.provide(Taxes.layer));
 *
 * console.log(SalesTax.NAME); // "tax.estimate"
 * ```
 */
export const layer: Layer.Layer<TaxEstimates.TaxEstimates, never, Taxes.Taxes | Profiles.Profiles> =
  Layer.effect(
    TaxEstimates.TaxEstimates,
    Effect.gen(function* () {
      const taxes = yield* Taxes.Taxes;
      const profiles = yield* Profiles.Profiles;

      const taxOn = Effect.fn("SalesTax.estimate")(function* ({
        companyId,
        customerId,
        currency,
        isTaxInclusive,
        on,
        lines,
      }: TaxEstimates.Request) {
        const profile = yield* profiles.getCustomerProfile(companyId, customerId).pipe(
          Effect.asSome,
          Effect.catchTag("NotFound", () => Effect.succeedNone),
        );
        const treatment = Option.flatMap(profile, ({ taxTreatment }) => taxTreatment);
        const calculated = yield* taxes.calculate({
          use: "sales",
          on,
          currency,
          isTaxInclusive,
          ...(Option.isSome(treatment) && { treatment: treatment.value }),
          lines: Array.map(lines, ({ id, amount, taxCategory }) => ({
            id,
            amount,
            ...(Option.isSome(taxCategory) && { category: taxCategory.value }),
          })),
        });

        return HashMap.fromIterable(
          Array.zipWith(lines, calculated.lines, ({ id }, { tax }) => [id, tax] as const),
        );
      });
      return {
        estimate: (request) =>
          taxOn(request).pipe(
            Effect.asSome,
            Effect.catchTags({
              BusinessRuleViolation: (violation) =>
                isMissing(violation) ? Effect.succeedNone : Effect.fail(violation),
              Forbidden: () => Effect.fail(new BizError.Unavailable({ service: "TaxEstimates" })),
              NotFound: Effect.die,
              ValidationError: Effect.die,
            }),
            Tenancy.withCompany(request.companyId),
            Authorization.withActor(),
            Auth.System.provide(NAME),
          ),
      };
    }),
  );
