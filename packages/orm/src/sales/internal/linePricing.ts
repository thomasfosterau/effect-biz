/** Prices the lines of a quotation or an order from the catalogue. */

import { productsAs } from "../../catalogue/internal/reading.js";
import { salesLookUp } from "./lookUp.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import type * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import { Amounts, Drafting, violation } from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";
import * as TaxEstimates from "@thomasfosterau/effect-biz/sales/TaxEstimates";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";

const dependencies = Effect.all(
  {
    pricing: Effect.service(Pricing.Pricing),
    products: productsAs(salesLookUp),
    taxes: Effect.service(TaxEstimates.TaxEstimates),
    rates: Effect.service(ExchangeRate.ExchangeRates),
    settings: Effect.service(SalesSettings.SalesSettings),
  },
  { concurrency: 1 },
);

/** What a variant with no list price is refused with: a price set by hand stands without one. */
const unlisted = ["catalogue.no-price", "catalogue.unknown-configuration"];

/** What prices a document's lines, over the layer's services. */
export const linePricing = Effect.map(
  dependencies,
  ({ pricing, products, taxes, rates, settings }) => {
    const productsOf = (wanted: ReadonlyArray<Drafting.Wanted>) => {
      const variantIds = Array.dedupe(
        Array.getSomes(Array.map(wanted, ({ variantId }) => variantId)),
      );
      return Array.isReadonlyArrayNonEmpty(variantIds)
        ? everyPage((request) => products.find({ variantIds, archived: "include" }, request)).pipe(
            Effect.catchTag("ValidationError", Effect.die),
          )
        : Effect.succeed([]);
    };

    /** Estimates the tax on lines, and what they come to. */
    const settle = Effect.fnUntraced(function* (
      company: Company.Company,
      terms: Drafting.Terms,
      isTaxInclusive: boolean,
      lines: ReadonlyArray<Line.Line>,
      /** The rate of the document's date, once it has one. */
      known: Option.Option<ExchangeRate.ExchangeRate>,
    ) {
      const { currency } = terms;
      const estimated = yield* taxes.estimate({
        companyId: company.id,
        customerId: terms.customerId,
        shipTo: terms.shipTo,
        currency,
        isTaxInclusive,
        on: terms.pricedOn,
        lines: Array.map(lines, ({ id, taxCategory, total }) => ({
          id,
          taxCategory,
          amount: total,
        })),
      });
      const taxed = Array.map(
        lines,
        (line) =>
          new Line.Line({
            ...fieldsOf(line),
            tax: Option.flatMap(estimated, (each) => HashMap.get(each, line.id)),
          }),
      );
      const request = { from: currency, to: company.baseCurrency, on: terms.pricedOn };
      const exchangeRate = yield* Option.match(
        Option.orElse(known, () => ExchangeRate.resolve([], request)),
        { onNone: () => rates.rate(request), onSome: Effect.succeed },
      );

      return {
        lines: taxed,
        totals: Amounts.totalsOf(taxed, {
          currency,
          isTaxInclusive,
          exchangeRate,
          mode: company.rounding.mode,
        }),
      };
    });

    return {
      settle,
      productsOf,
      /** The lines priced at the terms, in the order they are given. */
      draft: Effect.fnUntraced(function* (
        company: Company.Company,
        terms: Drafting.Terms,
        wanted: ReadonlyArray<Drafting.Wanted>,
        agreedRate: Option.Option<ExchangeRate.ExchangeRate> = Option.none(),
      ) {
        if (wanted.length > Line.maxLines) {
          return yield* BizError.invalid(["lines"], `More than ${Line.maxLines} lines`);
        }
        const { currency } = terms;
        const { mode } = company.rounding;
        const open = Array.filter(wanted, ({ fixed }) => Option.isNone(fixed));
        const found = yield* productsOf(open);
        const productOf = (id: Product.VariantId) =>
          Effect.fromOption(
            Array.findFirst(found, ({ variants }) =>
              Array.some(variants, (each) => each.id === id),
            ),
            () => new BizError.NotFound({ entity: "Variant", id }),
          );
        const quote = (lines: Quote.Request["lines"], isTaxInclusive: Option.Option<boolean>) =>
          Tenancy.withCompany(
            pricing.quote({
              customerId: terms.customerId,
              currency,
              on: terms.pricedOn,
              lines,
              ...(Option.isSome(terms.channel) && { channel: terms.channel.value }),
              ...(Option.isSome(isTaxInclusive) && { isTaxInclusive: isTaxInclusive.value }),
            }),
            company.id,
          );
        const listed = Array.flatMap(open, ({ id, variantId, manual, quantity, selections }) =>
          Option.isSome(variantId) && Option.isNone(manual)
            ? [{ id, line: { variantId: variantId.value, quantity, selections } }]
            : [],
        );
        const quoted = Array.isReadonlyArrayNonEmpty(listed)
          ? Option.some(
              yield* quote(
                Array.map(listed, ({ line }) => line),
                terms.isTaxInclusive,
              ),
            )
          : Option.none();
        const isTaxInclusive = Option.getOrElse(
          Option.orElse(
            Option.map(quoted, (each) => each.isTaxInclusive),
            () => terms.isTaxInclusive,
          ),
          () => false,
        );
        const priced = HashMap.fromIterable(
          Array.zip(
            Array.map(listed, ({ id }) => id),
            Option.match(quoted, { onNone: () => [], onSome: ({ lines }) => lines }),
          ),
        );
        const lineOf = Effect.fnUntraced(function* (each: Drafting.Wanted) {
          const { id, note, requestedOn, dimensions, quantity, selections } = each;
          if (Option.isSome(each.fixed)) {
            const { value: fixed } = each.fixed;
            if (quantity.unit !== fixed.quantity.unit) {
              return yield* violation("price-fixed", "The price agreed on is for another unit", {
                lineId: id,
              });
            }
            return new Line.Line({
              ...fieldsOf(fixed),
              ...Amounts.rescaled(fixed, fixed.quantity.amount, quantity.amount, mode),
              note,
              requestedOn,
              dimensions,
              quantity,
            });
          }
          const zero = Money.zero(currency);
          const base = {
            id,
            note,
            requestedOn,
            dimensions,
            quantity,
            selections,
            tax: Option.none(),
            approval: "not-needed" as const,
            isFixed: false,
          };
          const product = yield* Effect.transposeOption(Option.map(each.variantId, productOf));
          if (each.isDropship && Option.exists(product, ({ kind }) => kind === "service")) {
            return yield* BizError.invalid(["isDropship"], "A service is not shipped");
          }
          const known = Option.match(product, {
            onNone: () => ({
              kind: "service" as const,
              productId: Option.none(),
              sku: Option.none(),
              description: each.description,
              taxCategory: each.taxCategory,
            }),
            onSome: (sold) => {
              const variant = Option.flatMap(each.variantId, (variantId) =>
                Product.variantOf(sold, variantId),
              );
              const configuration = Option.flatMap(variant, (one) => one.configuration);
              return {
                kind: Drafting.kindOf(sold, each.isDropship),
                productId: Option.some(sold.id),
                sku: Option.flatMap(variant, ({ sku }) => sku),
                description: [sold.name, ...Option.toArray(configuration)].join(": "),
                taxCategory: sold.taxCategory,
              };
            },
          });
          if (Option.isSome(each.manual)) {
            const { unitPrice, price } = each.manual.value;
            if (unitPrice.currency !== currency) {
              return yield* BizError.invalid(["unitPrice"], `Not in ${currency}`);
            }
            // Asked for alone, so that a line no list prices leaves the others be.
            const reference = yield* Effect.transposeOption(
              Option.map(each.variantId, (variantId) =>
                quote([{ variantId, quantity, selections }], Option.some(isTaxInclusive)).pipe(
                  Effect.map(({ lines }) => Option.map(Array.head(lines), ({ total }) => total)),
                  Effect.catchTag("BusinessRuleViolation", (refused) =>
                    Array.contains(unlisted, refused.code)
                      ? Effect.succeedNone
                      : Effect.fail(refused),
                  ),
                ),
              ),
            );
            const gross = Money.round(
              Money.multiply(unitPrice, quantity.amount),
              Amounts.policyFor(mode, currency),
            );
            return new Line.Line({
              ...base,
              ...known,
              variantId: each.variantId,
              unitPrice,
              gross,
              discounts: [],
              orderDiscount: zero,
              total: gross,
              listTotal: Option.flatten(reference),
              manualPrice: Option.some(price),
              steps: [],
            });
          }
          const line = yield* Effect.orDie(Effect.fromOption(HashMap.get(priced, id)));

          return new Line.Line({
            ...base,
            ...known,
            variantId: each.variantId,
            unitPrice: line.unitPrice,
            gross: line.gross,
            discounts: line.discounts,
            orderDiscount: line.orderDiscount,
            total: line.total,
            listTotal: Option.some(line.total),
            manualPrice: Option.none(),
            steps: line.steps,
          });
        });
        const isKept = ({ id }: Line.Line) =>
          Array.some(wanted, (each) => each.id === id && Option.isSome(each.fixed));
        const lines = Array.map(
          yield* Effect.fromResult(
            Drafting.discounted(
              yield* Effect.forEach(wanted, lineOf, { concurrency: 1 }),
              isKept,
              terms.discount,
              currency,
              mode,
            ),
          ),
          (line) =>
            isKept(line)
              ? line
              : new Line.Line({
                  ...fieldsOf(line),
                  approval: Drafting.approvalOf(line, settings.largestDiscount),
                }),
        );
        const settled = yield* settle(company, terms, isTaxInclusive, lines, agreedRate);

        const drafted: Drafting.Drafted = {
          ...settled,
          isTaxInclusive,
          steps: Option.match(quoted, { onNone: () => [], onSome: ({ steps }) => steps }),
        };
        return drafted;
      }),
    };
  },
);
